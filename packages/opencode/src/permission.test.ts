import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import type { Schema } from "effect";
import {
  type EntityFacts,
  type HomeAssistantReads,
  writePermission,
} from "./permission";

type JsonObject = Readonly<Record<string, Schema.Json>>;

const restart = { actions: [{ action: "homeassistant.restart" }] };

const press = (entity_id: string) => ({
  sequence: [{ action: "button.press", target: { entity_id } }],
});

const configs = new Map<string, JsonObject>([
  ["script.reboot", restart],
  ["automation.nightly", restart],
  ["script.lamp", { sequence: [{ action: "light.turn_on" }] }],
  ["automation.shared", { use_blueprint: { path: "a/b.yaml", input: {} } }],
  ["script.press_restart", press("button.homeassistant_restart")],
  ["script.press_device", press("button.home_assistant_restart")],
  ["script.press_templated", press("{{ found }}")],
  ["script.evening_lights", { sequence: [{ action: "light.turn_on" }] }],
  ["script.new_name", restart],
  ["script.taken", { sequence: [{ action: "light.turn_on" }] }],
  ["script.moved_away", restart],
]);

/** Scripts whose entity was renamed, by entity ID. */
const renamed = new Map([
  ["script.evening_lights", "evening"],
  ["script.new_name", "nightly_restart"],
  // The action script.taken runs script.moved_away.
  ["script.taken", "other"],
  ["script.moved_away", "taken"],
]);

const ownId = (entityId: string) =>
  renamed.get(entityId) ?? entityId.slice(entityId.indexOf(".") + 1);

const facts = (
  entity_id: string,
  integration: string | null,
  device_class: string | null = null,
  ...identifiers: ReadonlyArray<ReadonlyArray<string>>
): EntityFacts => ({ entity_id, integration, device_class, identifiers });

// The IDs say nothing about what each one is, as the user can rename them.
const entities = [
  facts("update.lamp", "esphome"),
  facts("update.plug", "zha", "firmware", ["zha", "00:11"]),
  facts("update.app", "hassio", null, ["hassio", "core_mosquitto"]),
  facts("update.first", "hassio", null, ["hassio", "core"]),
  facts("update.second", "hassio", null, ["hassio", "supervisor"]),
  facts("update.third", "hassio", null, ["hassio", "OS"]),
  facts("update.gone", null),
  facts("button.home_assistant_restart", "esphome", "restart"),
  facts("button.big_red", "spook", "restart", ["spook", "homeassistant"]),
  facts("button.homeassistant_restart", "spook", "restart", [
    "spook",
    "homeassistant",
  ]),
  facts("button.reload", "spook", null, ["spook", "homeassistant"]),
  facts("button.custom", "template", "restart"),
];

const reads: HomeAssistantReads = {
  config: (entityId) => {
    const config = configs.get(entityId);

    return config === undefined
      ? Effect.fail(`no ${entityId}`)
      : Effect.succeed({ id: ownId(entityId), config });
  },
  scripts: Effect.succeed(
    Array.from(configs.keys())
      .filter((id) => id.startsWith("script."))
      .map((id) => ({ id, unique_id: ownId(id) })),
  ),
  entities: (entityIds) =>
    Effect.succeed(
      entities.filter(({ entity_id }) => entityIds.includes(entity_id)),
    ),
};

const permission = (
  name: string,
  resource: string,
  input: JsonObject,
  read = reads,
) =>
  Effect.runSync(
    writePermission({ name, resource, alwaysAsk: false }, input, read),
  );

const call = (action: string, input: JsonObject = {}) =>
  permission("call_action", "action", { action, ...input });

const save = (config: JsonObject, read = reads) =>
  permission(
    "update_entity_config",
    "domain",
    { domain: "script", entity_id: "script.lamp", config },
    read,
  ).resources;

const saved = "ha-bridge_update_entity_config script";

describe("a config tool without its domain", () => {
  for (const name of ["update_entity_config", "delete_entity_config"]) {
    for (const domain of ["automation", "script"]) {
      test(`asks ${name} for the same ${domain} permission`, () => {
        const input = { entity_id: `${domain}.lamp`, config: {} };
        const explicit = permission(name, "domain", { domain, ...input });

        expect(explicit).toEqual({
          action: `ha-bridge.write ${name} ${domain}`,
          resources: [`ha-bridge_${name} ${domain}`],
          save: [`ha-bridge_${name} ${domain}`],
        });
        expect(permission(name, "domain", input)).toEqual(explicit);
      });
    }
  }
});

describe("actions", () => {
  test("lower-cases and trims the action everywhere", () => {
    const base = "ha-bridge_call_action homeassistant.restart";

    expect(call(" HomeAssistant.Restart ")).toEqual({
      action: "ha-bridge.write call_action homeassistant.restart",
      resources: [base],
      save: [base],
    });
  });

  test("leaves other actions' targets out, and other tools' case alone", () => {
    expect(
      call("light.turn_on", { target: { area_id: "kitchen" } }).resources,
    ).toEqual(["ha-bridge_call_action light.turn_on"]);

    expect(
      permission("fire_event", "event_type", { event_type: "My_Event" })
        .resources,
    ).toEqual(["ha-bridge_fire_event My_Event"]);
  });

  test("never saves an action that would work as a wildcard", () => {
    expect(call("light.*").save).toEqual([]);
    expect(call("button.pres?").save).toEqual([]);
  });
});

describe("update.install and button.press targets", () => {
  const cases: ReadonlyArray<[string, JsonObject, ReadonlyArray<string>]> = [
    [
      "a list, in any case",
      { target: { entity_id: ["Update.Lamp", "update.plug", "update.lamp"] } },
      ["update.lamp", "update.plug"],
    ],
    [
      "comma-separated IDs in data, beside the target",
      {
        target: { entity_id: "update.lamp" },
        data: { entity_id: "update.plug, update.app" },
      },
      ["update.lamp", "update.plug", "update.app"],
    ],
    [
      "an object's keys",
      { data: { entity_id: { "update.lamp": null, "Update.Plug": {} } } },
      ["update.lamp", "update.plug"],
    ],
    [
      "every other kind",
      {
        target: { area_id: "kitchen", device_id: ["abc"], floor_id: "ground" },
        data: { label_id: "slow" },
      },
      [
        "device:abc unchecked",
        "area:kitchen unchecked",
        "floor:ground unchecked",
        "label:slow unchecked",
      ],
    ],
    [
      "names, all and groups",
      { target: { entity_id: ["Core Update", "all", "group.updates"] } },
      [
        "name:core update unchecked",
        "name:all unchecked",
        "group:updates unchecked",
      ],
    ],
  ];

  test.each(cases)("%s", (_, input, names) => {
    const resources = names.map(
      (name) => `ha-bridge_call_action update.install ${name}`,
    );

    expect(call("update.install", input)).toEqual({
      action: "ha-bridge.write call_action update.install",
      resources,
      save: resources.filter((resource) => !resource.endsWith(" unchecked")),
    });
  });

  const unsaved: ReadonlyArray<[string, JsonObject, string]> = [
    ["no target", {}, "none"],
    ["an empty list", { target: { entity_id: [] } }, "none"],
    [
      "unexpected shapes",
      { target: "update.lamp", data: { entity_id: [1, null] } },
      "unknown",
    ],
  ];

  test.each(unsaved)("never saves %s", (_, input, name) => {
    expect(call("update.install", input)).toMatchObject({
      resources: [`ha-bridge_call_action update.install ${name} unchecked`],
      save: [],
    });
  });

  test("saves only the targets without an ending", () => {
    expect(
      call("update.install", {
        target: { entity_id: ["update.lamp", "update.first", "update.gone"] },
      }).save,
    ).toEqual(["ha-bridge_call_action update.install update.lamp"]);
  });

  test.each([
    ["update.install", "update.first", " takes-home-assistant-down"],
    ["update.install", "update.second", " takes-home-assistant-down"],
    ["update.install", "update.third", " takes-home-assistant-down"],
    ["update.install", "update.app", ""],
    ["update.install", "update.gone", " unchecked"],
    ["update.install", "update.missing", " unchecked"],
    ["button.press", "button.big_red", " takes-home-assistant-down"],
    ["button.press", "button.home_assistant_restart", ""],
    ["button.press", "button.reload", " unchecked"],
    ["button.press", "button.custom", " unchecked"],
    ["button.press", "update.lamp", " unchecked"],
  ])("%s tells what %s is, whatever its ID", (action, entityId, ending) => {
    expect(call(action, { target: { entity_id: entityId } }).resources).toEqual(
      [`ha-bridge_call_action ${action} ${entityId}${ending}`],
    );
  });

  test("says when the entities can't be read", () => {
    expect(
      permission(
        "call_action",
        "action",
        { action: "update.install", target: { entity_id: "update.lamp" } },
        { ...reads, entities: () => Effect.fail("no socket") },
      ).resources,
    ).toEqual(["ha-bridge_call_action update.install update.lamp unchecked"]);
  });
});

describe("saving a config", () => {
  const down = [saved, `${saved} takes-home-assistant-down`];

  const update = (step: JsonObject) => ({
    sequence: [{ action: "update.install", ...step }],
  });

  test("finds what takes Home Assistant down at any depth", () => {
    expect(
      save({
        sequence: [
          { choose: [{ sequence: [{ if: [], else: restart.actions }] }] },
        ],
      }),
    ).toEqual(down);

    expect(save({ sequence: [{ service: "Hassio.Host_Reboot" }] })).toEqual(
      down,
    );
  });

  const unchecked = [saved, `${saved} unchecked`];

  test("judges what it installs or presses as a call is judged", () => {
    expect(save(update({ target: { entity_id: "update.first" } }))).toEqual(
      down,
    );
    expect(save(update({ entity_id: "update.first" }))).toEqual(down);
    expect(save(update({ target: { entity_id: "update.lamp" } }))).toEqual([
      saved,
    ]);
    expect(save(update({ target: { area_id: "hall" } }))).toEqual(unchecked);
    expect(save(update({ target: "{{ found }}" }))).toEqual(unchecked);

    expect(save(press("button.homeassistant_restart"))).toEqual(down);
    expect(save(press("button.home_assistant_restart"))).toEqual([saved]);
    expect(save(press("{{ found }}"))).toEqual(unchecked);
    expect(
      save(press("button.home_assistant_restart"), {
        ...reads,
        entities: () => Effect.fail("no socket"),
      }),
    ).toEqual(unchecked);
  });

  test("reads every target at once, and only when that can matter", () => {
    const asked: Array<ReadonlyArray<string>> = [];

    const read: HomeAssistantReads = {
      ...reads,
      entities: (entityIds) => {
        asked.push(entityIds);

        return reads.entities(entityIds);
      },
    };

    const both = {
      sequence: [
        ...update({ target: { entity_id: "update.lamp" } }).sequence,
        { if: [], else: press("button.big_red").sequence },
      ],
    };

    expect(save({ sequence: [{ action: "light.turn_on" }] }, read)).toEqual([
      saved,
    ]);
    expect(save({ ...both, ...restart }, read)).toEqual(down);
    expect(asked).toEqual([]);

    expect(save(both, read)).toEqual(down);
    expect(asked).toEqual([["update.lamp", "button.big_red"]]);
  });

  test("says when the config can't tell", () => {
    for (const action of [
      "{{ next }}",
      "hassio.{{ next }}",
      "button.{{ next }}",
      "h{{ next }}",
    ]) {
      expect(save({ sequence: [{ action }] })).toEqual(unchecked);
    }

    expect(save({ sequence: [{ action: "notify.{{ who }}" }] })).toEqual([
      saved,
    ]);
  });

  test("looks through a blueprint's inputs", () => {
    const blueprint = (input: JsonObject) =>
      save({ use_blueprint: { path: "a/b.yaml", input } });

    expect(blueprint({ light: "light.hall" })).toEqual([
      saved,
      `${saved} blueprint`,
    ]);
    // An input can have any name, a key without steps elsewhere included.
    expect(blueprint({ data: restart.actions })).toEqual(down);
    expect(
      blueprint({ tap: press("button.homeassistant_restart").sequence }),
    ).toEqual(down);
    expect(
      blueprint({ tap: press("button.home_assistant_restart").sequence }),
    ).toEqual([saved, `${saved} blueprint`]);
  });

  test("counts any text in a blueprint's inputs, with one read", () => {
    const asked: Array<ReadonlyArray<string>> = [];

    const blueprint = (input: JsonObject) =>
      save(
        { use_blueprint: { path: "a/b.yaml", input } },
        {
          ...reads,
          entities: (entityIds) => {
            asked.push(entityIds);

            return reads.entities(entityIds);
          },
        },
      );

    const everyday = [saved, `${saved} blueprint`];

    expect(blueprint({ what: " Homeassistant.Restart" })).toEqual(down);
    expect(blueprint({ light: { entity_id: "light.hall" } })).toEqual(everyday);
    expect(asked).toEqual([]);

    expect(
      blueprint({
        button: { entity_id: "button.home_assistant_restart" },
        firmware: ["update.lamp, update.plug"],
      }),
    ).toEqual(everyday);
    expect(asked).toEqual([
      ["button.home_assistant_restart", "update.lamp", "update.plug"],
    ]);

    expect(blueprint({ a: { b: ["button.big_red"] } })).toEqual(down);
    expect(blueprint({ button: "button.missing" })).toEqual(unchecked);
  });

  test("reads actions on steps only", () => {
    const named = { action: "{{ next }}", service: "homeassistant.restart" };

    expect(
      save({
        triggers: [{ trigger: "event", event_data: named }],
        conditions: [named],
        variables: named,
        sequence: [
          { action: "notify.phone", data: { actions: [named] } },
          { wait_for_trigger: [named] },
          { if: [named], else: [] },
          { event: "custom", event_data: named },
        ],
      }),
    ).toEqual([saved]);

    expect(save({ sequence: [{ some_day: restart.actions }] })).toEqual(down);
  });
});

describe("running automations and scripts", () => {
  const cases: ReadonlyArray<[string, JsonObject, string | undefined]> = [
    ["script.reboot", {}, "takes-home-assistant-down"],
    [
      "script.turn_on",
      { target: { entity_id: ["script.gone", "script.reboot"] } },
      "takes-home-assistant-down",
    ],
    [
      "automation.trigger",
      { data: { entity_id: "automation.nightly" } },
      "takes-home-assistant-down",
    ],
    [
      "homeassistant.toggle",
      { target: { entity_id: ["light.hall", "script.reboot"] } },
      "takes-home-assistant-down",
    ],
    ["script.turn_on", { target: { entity_id: "script.gone" } }, "unchecked"],
    ["script.toggle", { target: { label_id: "night" } }, "unchecked"],
    [
      "automation.trigger",
      { target: { entity_id: "automation.shared" } },
      "blueprint",
    ],
    [
      "homeassistant.turn_on",
      { target: { area_id: "living_room" }, data: { entity_id: "all" } },
      "unchecked",
    ],
    [
      "homeassistant.toggle",
      { target: { entity_id: ["light.hall", "Reboot"] } },
      "unchecked",
    ],
    [
      "homeassistant.turn_on",
      { target: { entity_id: "group.scripts" } },
      "unchecked",
    ],
    [
      "homeassistant.turn_on",
      { target: { area_id: "living_room", device_id: "abc" } },
      undefined,
    ],
    [
      "homeassistant.turn_on",
      { target: { area_id: "living_room", entity_id: "script.reboot" } },
      "takes-home-assistant-down",
    ],
    ["script.press_restart", {}, "takes-home-assistant-down"],
    ["script.press_device", {}, undefined],
    ["script.press_templated", {}, "unchecked"],
    ["script.lamp", {}, undefined],
    ["script.evening", {}, undefined],
    ["script.nightly_restart", {}, "takes-home-assistant-down"],
    ["script.taken", {}, "takes-home-assistant-down"],
    // No script has these IDs, though the second is an entity's.
    ["script.gone", {}, "unchecked"],
    ["script.evening_lights", {}, "unchecked"],
    [
      "script.turn_on",
      { target: { entity_id: "script.new_name" } },
      "takes-home-assistant-down",
    ],
    ["script.turn_on", { target: { entity_id: "script.taken" } }, undefined],
    [
      "script.turn_on",
      { target: { entity_id: "script.nightly_restart" } },
      "unchecked",
    ],
    ["script.turn_off", { target: { entity_id: "script.reboot" } }, undefined],
    [
      "homeassistant.turn_on",
      { target: { entity_id: "light.hall" } },
      undefined,
    ],
  ];

  test.each(cases)("%s %j", (action, input, ending) => {
    const base = `ha-bridge_call_action ${action}`;

    const resources =
      ending === undefined ? [base] : [base, `${base} ${ending}`];

    expect(call(action, input)).toEqual({
      action: `ha-bridge.write call_action ${action}`,
      resources,
      save: ending === "blueprint" ? resources : [base],
    });
  });

  const evening = (read: HomeAssistantReads) =>
    permission("call_action", "action", { action: "script.evening" }, read)
      .resources;

  const unchecked = [
    "ha-bridge_call_action script.evening",
    "ha-bridge_call_action script.evening unchecked",
  ];

  test("says when a renamed script can't be found or read", () => {
    expect(evening({ ...reads, scripts: Effect.fail("offline") })).toEqual(
      unchecked,
    );
    expect(evening({ ...reads, config: () => Effect.fail("offline") })).toEqual(
      unchecked,
    );
  });

  test("says when the script found turns out to be another", () => {
    expect(
      evening({
        ...reads,
        scripts: Effect.succeed([{ id: "script.lamp", unique_id: "evening" }]),
      }),
    ).toEqual(unchecked);
  });
});
