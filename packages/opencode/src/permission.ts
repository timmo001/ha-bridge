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

export type EntityFacts = typeof EntityFacts.Type;

/** What `get_entity_config` prints, as far as permissions read it. */
const decodeEntityConfig = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.NullOr(Schema.String),
      config: Schema.Record(Schema.String, Schema.Json),
    }),
  ),
);

const scriptsTemplate = `{{ states.script | map(attribute='entity_id') | list }}`;

/** What `render_template` prints for that template. */
const decodeScriptIds = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ result: Schema.Array(Schema.String) })),
);

/** What `get_registry_entries` prints for scripts, as far as it's read. */
const decodeScripts = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        unique_id: Schema.NullOr(Schema.String),
      }),
    ),
  ),
);

/**
 * Reads what tells Home Assistant's own updates and buttons apart, for every
 * entity at once. No other read tool gives a button's integration.
 */
const entityFactsTemplate = `
{%- set ns = namespace(found=[]) -%}
{%- for id in entity_ids -%}
  {%- set entry = config_entry_id(id) -%}
  {%- set ns.found = ns.found + [{
    'entity_id': id,
    'integration': config_entry_attr(entry, 'domain') if entry else none,
    'device_class': state_attr(id, 'device_class'),
    'identifiers': (device_attr(id, 'identifiers') or []) | map('list') | list,
  }] -%}
{%- endfor -%}
{{ ns.found }}`;

/** What `render_template` prints for that template. */
const decodeEntityFacts = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ result: Schema.Array(EntityFacts) })),
);

/**
 * What naming a write reads from Home Assistant first. `read` runs a read tool
 * and gives what it prints.
 */
export const homeAssistantReads = (
  read: (tool: string, input: JsonObject) => Effect.Effect<string, unknown>,
) =>
  ({
    /** An automation's or script's own ID and config, by its entity ID. */
    config: (entityId: string) =>
      read("get_entity_config", {
        domain: entityId.split(".", 1)[0] ?? "",
        entity_id: entityId,
      }).pipe(Effect.flatMap(decodeEntityConfig)),
    /** Every script's entity ID and own ID. Fails when any can't be read. */
    scripts: read("render_template", {
      template: scriptsTemplate,
    }).pipe(
      Effect.flatMap(decodeScriptIds),
      Effect.flatMap(({ result }) =>
        read("get_registry_entries", { entity_id: result }),
      ),
      Effect.flatMap(decodeScripts),
      Effect.map(
        (
          scripts,
        ): ReadonlyArray<{
          readonly id: string;
          readonly unique_id: string;
        }> =>
          scripts.flatMap(({ id, unique_id }) =>
            unique_id === null ? [] : [{ id, unique_id }],
          ),
      ),
    ),
    entities: (entityIds: ReadonlyArray<string>) =>
      read("render_template", {
        template: entityFactsTemplate,
        variables: { entity_ids: entityIds },
      }).pipe(
        Effect.flatMap(decodeEntityFacts),
        Effect.map(({ result }) => result),
      ),
  }) as const;

export type HomeAssistantReads = ReturnType<typeof homeAssistantReads>;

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

/** Home Assistant's own script actions; every other one is a script's. */
const sharedScriptActions = new Set([
  "script.turn_on",
  "script.toggle",
  "script.turn_off",
  "script.reload",
]);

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

const domainOf = (name: string) => name.split(".", 1)[0];

/** The domains of the actions a step's verdict looks for. */
const checkedDomains = new Set(
  [...downActions, ...targetedActions].map(domainOf),
);

/** `notify.{{ who }}` can only be a notify action, whatever it renders to. */
const isOtherDomain = (action: string) => {
  const domain = /^([a-z0-9_]+)\./.exec(action)?.[1];

  return domain !== undefined && !checkedDomains.has(domain);
};

/** Something installed or pressed, by the name of its target. */
const Target = Schema.Struct({
  action: Schema.String,
  name: Schema.String,
});

type Target = typeof Target.Type;

/** What a config shows by itself, and the targets that still need a read. */
type Finding = Verdict | Target;

const isTarget = (finding: Finding): finding is Target =>
  !Predicate.isString(finding);

const stepFindings = (
  action: Schema.Json | undefined,
  step: JsonObject,
): ReadonlyArray<Finding> => {
  if (!Predicate.isString(action)) return [];

  const name = normalize(action);

  if (isTemplate(name)) return isOtherDomain(name) ? [] : ["unchecked"];

  if (downActions.has(name)) return ["takes-home-assistant-down"];

  return targetedActions.has(name)
    ? targetNames(step).map((target) => ({ action: name, name: target }))
    : [];
};

/**
 * A blueprint's own steps can run or press whatever its inputs name, so every
 * string in them counts, at any depth.
 */
const inputFindings = (
  value: Schema.Json | undefined,
): ReadonlyArray<Finding> => {
  if (Array.isArray(value)) return value.flatMap(inputFindings);

  if (isObject(value)) return Object.values(value).flatMap(inputFindings);

  if (!Predicate.isString(value)) return [];

  return value.split(",").flatMap((item): ReadonlyArray<Finding> => {
    const name = normalize(item);

    if (downActions.has(name)) return ["takes-home-assistant-down"];

    // A step's own `button.press` looks like an entity ID too.
    if (!isEntityId(name) || targetedActions.has(name)) return [];

    return Array.from(targetedActions)
      .filter((action) => domainOf(action) === domainOf(name))
      .map((action) => ({ action, name }));
  });
};

/**
 * Looks through a config at any depth, but not into scripts it runs. Only the
 * keys known to hold no steps are left out, so new kinds of nesting count.
 */
const configFindings = (value: Schema.Json): ReadonlyArray<Finding> => {
  if (Array.isArray(value)) return value.flatMap(configFindings);

  if (!isObject(value)) return [];

  const blueprint = value["use_blueprint"];

  return [
    ...stepFindings(value["action"], value),
    // Older names for a step's action, which Home Assistant still takes.
    ...stepFindings(value["service"], value),
    ...stepFindings(value["service_template"], value),
    // A blueprint's own steps aren't in the config, only its inputs are.
    ...(blueprint === undefined ? [] : (["blueprint"] as const)),
    ...(isObject(blueprint) ? inputFindings(blueprint["input"]) : []),
    ...Object.entries(value).flatMap(([key, child]) => {
      if (stepFreeKeys.has(key)) return [];

      return ownNameKeys.has(key) && isObject(child)
        ? Object.values(child).flatMap(configFindings)
        : configFindings(child);
    }),
  ];
};

/** Whether installing or pressing an entity takes Home Assistant down. */
const entityVerdict = (
  action: string,
  facts: EntityFacts | undefined,
): Verdict => {
  // A template entity runs steps of its own, which can't be read, and an
  // action shouldn't be given another domain's entity.
  if (
    facts === undefined ||
    domainOf(facts.entity_id) !== domainOf(action) ||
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

/** Adds each target's verdict, with one read for all of them. */
const judgeTargets = Effect.fnUntraced(function* (
  targets: ReadonlyArray<Target>,
  read: HomeAssistantReads,
) {
  const entityIds = new Set(
    targets.flatMap(({ name }) => (isEntityId(name) ? [name] : [])),
  );

  const found =
    entityIds.size === 0
      ? []
      : yield* read
          .entities(Array.from(entityIds))
          .pipe(Effect.orElseSucceed((): ReadonlyArray<EntityFacts> => []));

  return targets.map(({ action, name }) => ({
    name,
    verdict: entityVerdict(
      action,
      // What an area or a group holds isn't looked up, so it's never found.
      found.find((facts) => facts.entity_id === name),
    ),
  }));
});

/** The worst of what configs hold, reading targets only when that can matter. */
const findingsVerdict = Effect.fnUntraced(function* (
  findings: ReadonlyArray<Finding>,
  read: HomeAssistantReads,
) {
  const shown = worst(
    findings.filter((finding) => Predicate.isString(finding)),
  );

  if (shown === "takes-home-assistant-down") return shown;

  const judged = yield* judgeTargets(findings.filter(isTarget), read);

  return worst([shown, ...judged.map(({ verdict }) => verdict)]);
});

/** The scripts and automations a call runs, by the names of its targets. */
const runNames = (action: string, input: JsonObject) => {
  switch (action) {
    case "script.turn_on":
    case "script.toggle":
    case "automation.trigger":
      return targetNames(input);
    case "homeassistant.turn_on":
    case "homeassistant.toggle":
      // Areas and the like aren't checked: turning on a room is everyday. A
      // name is, as ha-bridge looks for it in every domain, scripts included.
      return targetNames(input).filter((name) =>
        /^(script\.|name:|group:|unknown$)/.test(name),
      );
    default:
      return [];
  }
};

/**
 * The config of the script an action like `script.morning` runs. The action
 * keeps the script's own ID when its entity is renamed, and another script's
 * entity can take the name, so only a config with that ID counts.
 */
const calledScriptConfig = Effect.fnUntraced(function* (
  action: string,
  read: HomeAssistantReads,
) {
  const scriptId = action.slice("script.".length);

  const readCalled = (entityId: string) =>
    read.config(entityId).pipe(
      Effect.filterOrFail(({ id }) => id === scriptId),
      Effect.map(({ config }) => config),
    );

  const findRenamed = read.scripts.pipe(
    Effect.map((scripts) =>
      scripts.find(({ unique_id }) => unique_id === scriptId),
    ),
    Effect.filterOrFail(Predicate.isNotUndefined),
    Effect.flatMap(({ id }) => readCalled(id)),
  );

  // Most scripts keep their name, which saves listing them all.
  return yield* readCalled(action).pipe(Effect.catch(() => findRenamed));
});

const runVerdict = (
  names: ReadonlyArray<string>,
  configOf: (name: string) => Effect.Effect<JsonObject, unknown>,
  read: HomeAssistantReads,
) =>
  Effect.forEach(
    names,
    (name) =>
      isEntityId(name)
        ? configOf(name).pipe(
            Effect.map(configFindings),
            Effect.orElseSucceed((): ReadonlyArray<Finding> => ["unchecked"]),
          )
        : Effect.succeed<ReadonlyArray<Finding>>(["unchecked"]),
    { concurrency: 5 },
  ).pipe(Effect.flatMap((found) => findingsVerdict(found.flat(), read)));

const toolVerdict = (
  tool: string,
  action: string,
  input: JsonObject,
  read: HomeAssistantReads,
) => {
  switch (tool) {
    case "call_action":
      return action.startsWith("script.") && !sharedScriptActions.has(action)
        ? runVerdict([action], (name) => calledScriptConfig(name, read), read)
        : runVerdict(
            runNames(action, input),
            (name) =>
              read.config(name).pipe(Effect.map(({ config }) => config)),
            read,
          );
    case "create_entity_config":
    case "update_entity_config":
      return isObject(input["config"])
        ? findingsVerdict(configFindings(input["config"]), read)
        : Effect.succeed<Verdict>("unchecked");
    default:
      return Effect.succeed<Verdict>("stays-up");
  }
};

/** A resource, ending in its verdict unless Home Assistant stays up. */
const withVerdict = (resource: string, verdict: Verdict) =>
  verdict === "stays-up" ? resource : `${resource} ${verdict}`;

/**
 * A tool's resource input. A config tool's domain may be left out, and then
 * its entity ID names it, so both ways ask for the same permission.
 */
const resourceValue = (resource: string, input: JsonObject) => {
  const value = input[resource];
  const entityId = input["entity_id"];

  if (
    resource !== "domain" ||
    Predicate.isString(value) ||
    !Predicate.isString(entityId)
  ) {
    return value;
  }

  return /^(automation|script)(?=\.)/.exec(entityId)?.[0];
};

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
  const value =
    tool.resource === undefined
      ? undefined
      : resourceValue(tool.resource, input);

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
    const judged = yield* judgeTargets(
      targetNames(input).map((name) => ({ action: narrowed, name })),
      read,
    );

    return {
      action,
      resources: judged.map(({ name, verdict }) =>
        withVerdict(`${base} ${name}`, verdict),
      ),
      // One with an ending is asked about every time.
      save: save(
        judged
          .filter(({ verdict }) => verdict === "stays-up")
          .map(({ name }) => `${base} ${name}`),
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
