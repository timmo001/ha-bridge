/**
 * Names what a write acts on for OpenCode's permissions, so rules can ask for
 * exactly the calls that take Home Assistant down. A name that's wrong or
 * missing silently drops an ask, so anything unclear gets a name of its own.
 */
import { Effect, Predicate, Schema } from "effect";
import type { ManifestTool } from "./haBridge";

export const namespace = "ha-bridge";

type JsonObject = Readonly<Record<string, Schema.Json>>;

/** What tells Home Assistant's own updates and buttons from a device's. */
export const EntityFacts = Schema.Struct({
  entity_id: Schema.String,
  integration: Schema.NullOr(Schema.String),
  device_class: Schema.NullOr(Schema.String),
  /** Its device's identifiers, such as `["hassio", "core"]`. */
  identifiers: Schema.Array(Schema.Array(Schema.Json)),
});

export interface EntityFacts extends Schema.Schema.Type<typeof EntityFacts> {}

/** What naming a write reads from Home Assistant first. */
export interface HomeAssistantReads {
  /** An automation's or script's config, by its entity ID. */
  readonly config: (entityId: string) => Effect.Effect<JsonObject, unknown>;
  readonly entities: (
    entityIds: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<EntityFacts>, unknown>;
}

/** Whether running something takes Home Assistant down, worst last. */
type Verdict =
  "stays-up" | "blueprint" | "unchecked" | "takes-home-assistant-down";

const severity: Record<Verdict, number> = {
  "stays-up": 0,
  blueprint: 1,
  unchecked: 2,
  "takes-home-assistant-down": 3,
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

/**
 * Home Assistant's own devices, by integration and identifier. The Supervisor
 * integration also has a device for each app, which isn't one of these.
 */
const homeAssistantDevices = new Set([
  "hassio:core",
  "hassio:supervisor",
  "hassio:OS",
  "hassio:host",
  "spook:homeassistant",
]);

/** Keys that hold no steps: an action's data, triggers and conditions. */
const stepFreeKeys = new Set([
  "data",
  "data_template",
  "target",
  "trigger",
  "triggers",
  "wait_for_trigger",
  "condition",
  "conditions",
  "if",
  "while",
  "until",
]);

/** Keys whose object has names of its own, so an `action` in it isn't a step's. */
const ownNameKeys = new Set([
  "input",
  "variables",
  "trigger_variables",
  "fields",
  "event_data",
  "event_data_template",
]);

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

  if (field === "entity_id" && isObject(value)) return Object.keys(value);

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

/** The domains of the actions a step's verdict looks for. */
const checkedDomains = new Set(
  [...downActions, "update.install"].map((action) => action.split(".", 1)[0]),
);

/** `notify.{{ who }}` can only be a notify action, whatever it renders to. */
const isOtherDomain = (action: string) => {
  const domain = /^([a-z0-9_]+)\./.exec(action)?.[1];

  return domain !== undefined && !checkedDomains.has(domain);
};

const stepVerdict = (
  action: Schema.Json | undefined,
  step: JsonObject,
): Verdict => {
  if (!Predicate.isString(action)) return "stays-up";

  const name = normalize(action);

  if (isTemplate(name)) return isOtherDomain(name) ? "stays-up" : "unchecked";

  if (downActions.has(name)) return "takes-home-assistant-down";

  return name === "update.install" &&
    targetNames(step).some(
      (target) =>
        !isEntityId(target) || target.startsWith("update.home_assistant_"),
    )
    ? "takes-home-assistant-down"
    : "stays-up";
};

/**
 * Looks through a config at any depth, but not into scripts it runs. Only the
 * keys known to hold no steps are left out, so new kinds of nesting count.
 */
const configVerdict = (value: Schema.Json): Verdict => {
  if (Array.isArray(value)) return worst(value.map(configVerdict));

  if (!isObject(value)) return "stays-up";

  return worst([
    stepVerdict(value["action"], value),
    // Older names for a step's action, which Home Assistant still takes.
    stepVerdict(value["service"], value),
    stepVerdict(value["service_template"], value),
    // A blueprint's own steps aren't in the config, only its inputs are.
    "use_blueprint" in value ? "blueprint" : "stays-up",
    ...Object.entries(value).map(([key, child]) => {
      if (stepFreeKeys.has(key)) return "stays-up";

      return ownNameKeys.has(key) && isObject(child)
        ? worst(Object.values(child).map(configVerdict))
        : configVerdict(child);
    }),
  ]);
};

/** Whether installing or pressing an entity takes Home Assistant down. */
const entityVerdict = (
  action: string,
  facts: EntityFacts | undefined,
): Verdict => {
  // A template entity runs steps of its own, which can't be read.
  if (
    facts === undefined ||
    facts.integration === null ||
    facts.integration === "template"
  ) {
    return "unchecked";
  }

  if (
    !facts.identifiers.some(
      ([domain, id]) =>
        Predicate.isString(domain) &&
        Predicate.isString(id) &&
        homeAssistantDevices.has(`${domain}:${id}`),
    )
  ) {
    return "stays-up";
  }

  // Home Assistant has no device class for shutting down, so its other
  // buttons can't be told apart.
  return action === "update.install" || facts.device_class === "restart"
    ? "takes-home-assistant-down"
    : "unchecked";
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
      // Areas and the like aren't checked: turning on a room is everyday.
      return targetNames(input).filter(
        (name) => isEntityId(name) && name.startsWith("script."),
      );
    default:
      return action.startsWith("script.") && !idleScriptActions.has(action)
        ? [action]
        : [];
  }
};

const runVerdict = (names: ReadonlyArray<string>, read: HomeAssistantReads) =>
  Effect.forEach(
    names,
    (name) =>
      isEntityId(name)
        ? read.config(name).pipe(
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
  read: HomeAssistantReads,
) => {
  switch (tool) {
    case "call_action":
      return runVerdict(runNames(action, input), read);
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

/** A resource, ending in its verdict unless Home Assistant stays up. */
const withVerdict = (resource: string, verdict: Verdict) =>
  verdict === "stays-up" ? resource : `${resource} ${verdict}`;

/** Each target of an action whose permission names them, with its resource. */
const targetResources = Effect.fnUntraced(function* (
  action: string,
  base: string,
  input: JsonObject,
  read: HomeAssistantReads,
) {
  const names = targetNames(input);
  const entityIds = names.filter(isEntityId);

  const found =
    entityIds.length === 0
      ? []
      : yield* read
          .entities(entityIds)
          .pipe(Effect.orElseSucceed((): ReadonlyArray<EntityFacts> => []));

  return names.map((name) => ({
    name,
    resource: withVerdict(
      `${base} ${name}`,
      // What an area or a group holds isn't looked up, so it's never matched.
      entityVerdict(
        action,
        found.find((facts) => facts.entity_id === name),
      ),
    ),
  }));
});

/**
 * The permission a write asks for: the tool, narrowed by its resource input
 * when it names one, so "always allow" on call_action covers one action.
 * OpenCode judges each resource by itself and needs all of them allowed.
 */
export const writePermission = Effect.fnUntraced(function* (
  tool: Pick<ManifestTool, "name" | "resource" | "alwaysAsk">,
  input: JsonObject,
  read: HomeAssistantReads,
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

  // An empty save list keeps "always" from being stored, so the next call asks again.
  const save = (resources: ReadonlyArray<string>) =>
    tool.alwaysAsk
      ? []
      : // Saved names are patterns, so one with a wildcard would cover others.
        resources.filter((resource) => !/[*?]/.test(resource));

  if (isAction && targetedActions.has(narrowed)) {
    const targets = yield* targetResources(narrowed, base, input, read);

    return {
      action,
      resources: targets.map(({ resource }) => resource),
      // These two would cover calls that have nothing else in common.
      save: save(
        targets
          .filter(({ name }) => name !== "unknown" && name !== "none")
          .map(({ resource }) => resource),
      ),
    };
  }

  const verdict = yield* toolVerdict(tool.name, narrowed, input, read);

  const resources =
    verdict === "stays-up" ? [base] : [base, withVerdict(base, verdict)];

  return {
    action,
    resources,
    // Blueprints are everyday, so unlike the other endings theirs is saved.
    save: save(verdict === "blueprint" ? resources : [base]),
  };
});
