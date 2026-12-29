/**
 * Names what a write acts on for OpenCode's permissions, so rules can ask for
 * exactly the calls that take Home Assistant down. A name that's wrong or
 * missing silently drops an ask, so anything unclear gets a name of its own.
 */
import { Effect, Predicate, Schema } from "effect";
import type { ManifestTool } from "./haBridge";

export const namespace = "ha-bridge";

type JsonObject = Readonly<Record<string, Schema.Json>>;

/** Reads an automation's or script's config by its entity ID. */
export type ReadConfig = (
  entityId: string,
) => Effect.Effect<JsonObject, unknown>;

/** Whether running something takes Home Assistant down, worst last. */
type Verdict = "stays-up" | "unchecked" | "takes-home-assistant-down";

const severity: Record<Verdict, number> = {
  "stays-up": 0,
  unchecked: 1,
  "takes-home-assistant-down": 2,
};

const worst = (verdicts: ReadonlyArray<Verdict>) =>
  verdicts.reduce<Verdict>(
    (found, next) => (severity[next] > severity[found] ? next : found),
    "stays-up",
  );

const downActions = new Set([
  "homeassistant.restart",
  "homeassistant.stop",
  "hassio.host_reboot",
  "hassio.host_shutdown",
  "hassio.restore_full",
  "hassio.restore_partial",
]);

/** Actions whose permission names each target as well. */
const targetedActions = new Set(["update.install", "button.press"]);

/** Script actions that don't run one; every other one is a script's own. */
const idleScriptActions = new Set(["script.turn_off", "script.reload"]);

/** Each target field, and what its items are called when not an entity ID. */
const targetKinds = {
  entity_id: "name",
  device_id: "device",
  area_id: "area",
  floor_id: "floor",
  label_id: "label",
};

const isObject = Schema.is(Schema.Record(Schema.String, Schema.Json));

const isEntityId = (name: string) => /^[a-z0-9_]+\.[a-z0-9_]+$/.test(name);

/** Home Assistant ignores case in an action's name. */
const normalize = (value: string) => value.trim().toLowerCase();

const itemName = (field: string, kind: string, value: Schema.Json) => {
  if (!Predicate.isString(value)) return "unknown";

  const item = normalize(value);

  if (item === "") return "unknown";

  if (field !== "entity_id" || !isEntityId(item)) return `${kind}:${item}`;

  // Home Assistant acts on a group's members, which its ID doesn't show.
  return item.startsWith("group.") ? item.replace(".", ":") : item;
};

const itemsOf = (field: string, value: Schema.Json) => {
  // Home Assistant also takes entity IDs as one comma-separated string.
  if (field === "entity_id" && Predicate.isString(value)) {
    return value.split(",");
  }

  return Array.isArray(value) ? value : [value];
};

/**
 * Every item an action call or a config's action step names. Home Assistant
 * merges the target into the data, so both count.
 */
const targetNames = (call: JsonObject) => {
  const names = [
    call["target"],
    call["data"],
    call["data_template"],
    // A step can also have the entity ID beside its action.
    call["entity_id"] === undefined
      ? undefined
      : { entity_id: call["entity_id"] },
  ].flatMap((source) => {
    if (source === undefined) return [];

    if (!isObject(source)) return ["unknown"];

    return Object.entries(targetKinds).flatMap(([field, kind]) => {
      const value = source[field];

      return value === undefined
        ? []
        : itemsOf(field, value).map((item) => itemName(field, kind, item));
    });
  });

  return names.length === 0 ? ["none"] : Array.from(new Set(names));
};

const isTemplate = (value: string) => /\{[{%#]/.test(value);

const stepVerdict = (
  action: Schema.Json | undefined,
  step: JsonObject,
): Verdict => {
  if (!Predicate.isString(action)) return "stays-up";

  if (isTemplate(action)) return "unchecked";

  const name = normalize(action);

  if (downActions.has(name)) return "takes-home-assistant-down";

  return name === "update.install" &&
    targetNames(step).some(
      (target) =>
        !isEntityId(target) || target.startsWith("update.home_assistant_"),
    )
    ? "takes-home-assistant-down"
    : "stays-up";
};

/** Looks through a config at any depth, but not into scripts it runs. */
const configVerdict = (value: Schema.Json): Verdict => {
  if (Array.isArray(value)) return worst(value.map(configVerdict));

  if (!isObject(value)) return "stays-up";

  return worst([
    stepVerdict(value["action"], value),
    // Older names for a step's action, which Home Assistant still takes.
    stepVerdict(value["service"], value),
    stepVerdict(value["service_template"], value),
    // A blueprint's own steps aren't in the config.
    "use_blueprint" in value ? "unchecked" : "stays-up",
    ...Object.values(value).map(configVerdict),
  ]);
};

/** The scripts and automations a call runs, by the names of its targets. */
const runNames = (action: string, input: JsonObject) => {
  switch (action) {
    case "script.turn_on":
    case "script.toggle":
    case "automation.trigger":
      return targetNames(input);
    case "homeassistant.turn_on":
    case "homeassistant.toggle":
      return targetNames(input).filter(
        (name) => !isEntityId(name) || name.startsWith("script."),
      );
    default:
      return action.startsWith("script.") && !idleScriptActions.has(action)
        ? [action]
        : [];
  }
};

const runVerdict = (names: ReadonlyArray<string>, readConfig: ReadConfig) =>
  Effect.forEach(
    names,
    (name) =>
      isEntityId(name)
        ? readConfig(name).pipe(
            Effect.map(configVerdict),
            Effect.orElseSucceed((): Verdict => "unchecked"),
          )
        : Effect.succeed<Verdict>("unchecked"),
    { concurrency: 5 },
  ).pipe(Effect.map(worst));

const toolVerdict = (
  tool: string,
  action: string,
  input: JsonObject,
  readConfig: ReadConfig,
) => {
  switch (tool) {
    case "call_action":
      return runVerdict(runNames(action, input), readConfig);
    case "create_entity_config":
    case "update_entity_config":
      return Effect.succeed(
        isObject(input["config"])
          ? configVerdict(input["config"])
          : "unchecked",
      );
    default:
      return Effect.succeed<Verdict>("stays-up");
  }
};

/**
 * The permission a write asks for: the tool, narrowed by its resource input
 * when it names one, so "always allow" on call_action covers one action.
 * OpenCode judges each resource by itself and needs all of them allowed.
 */
export const writePermission = Effect.fnUntraced(function* (
  tool: Pick<ManifestTool, "name" | "resource" | "alwaysAsk">,
  input: JsonObject,
  readConfig: ReadConfig,
) {
  const value = tool.resource === undefined ? undefined : input[tool.resource];
  const isAction = tool.name === "call_action";

  const narrowed = Predicate.isString(value)
    ? isAction
      ? normalize(value)
      : value
    : "";

  const target = narrowed === "" ? tool.name : `${tool.name} ${narrowed}`;
  const base = `${namespace}_${target}`;
  const action = `${namespace}.write ${target}`;

  if (isAction && targetedActions.has(narrowed)) {
    const resources = targetNames(input).map((name) => `${base} ${name}`);

    return {
      action,
      resources,
      // Saved names are patterns, so one with a wildcard would cover others.
      save: tool.alwaysAsk
        ? []
        : resources.filter((resource) => !/[*?]/.test(resource)),
    };
  }

  const verdict = yield* toolVerdict(tool.name, narrowed, input, readConfig);

  return {
    action,
    resources: verdict === "stays-up" ? [base] : [base, `${base} ${verdict}`],
    // An empty save list keeps "always" from being stored, so the next call asks again.
    save: tool.alwaysAsk ? [] : [base],
  };
});
