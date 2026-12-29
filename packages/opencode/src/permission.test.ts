import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import type { Schema } from "effect";
import { writePermission } from "./permission";

type JsonObject = Readonly<Record<string, Schema.Json>>;

const restart = { actions: [{ action: "homeassistant.restart" }] };

const configs = new Map<string, JsonObject>([
  ["script.reboot", restart],
  ["automation.nightly", restart],
  ["script.lamp", { sequence: [{ action: "light.turn_on" }] }],
  ["automation.shared", { use_blueprint: { path: "a/b.yaml", input: {} } }],
]);

const readConfig = (entityId: string) => {
  const config = configs.get(entityId);

  return config === undefined
    ? Effect.fail(`no ${entityId}`)
    : Effect.succeed(config);
};

const permission = (name: string, resource: string, input: JsonObject) =>
  Effect.runSync(
    writePermission({ name, resource, alwaysAsk: false }, input, readConfig),
  );

const call = (action: string, input: JsonObject = {}) =>
  permission("call_action", "action", { action, ...input });

const save = (config: JsonObject) =>
  permission("update_entity_config", "domain", {
    domain: "script",
    entity_id: "script.lamp",
    config,
  }).resources;

const saved = "ha-bridge_update_entity_config script";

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
        data: { entity_id: "update.plug, update.home_assistant_core_update" },
      },
      ["update.lamp", "update.plug", "update.home_assistant_core_update"],
    ],
    [
      "every other kind",
      {
        target: { area_id: "kitchen", device_id: ["abc"], floor_id: "ground" },
        data: { label_id: "slow" },
      },
      ["device:abc", "area:kitchen", "floor:ground", "label:slow"],
    ],
    [
      "names, all and groups",
      { target: { entity_id: ["Core Update", "all", "group.updates"] } },
      ["name:core update", "name:all", "group:updates"],
    ],
    ["no target", {}, ["none"]],
    ["an empty list", { target: { entity_id: [] } }, ["none"]],
    [
      "unexpected shapes",
      { target: "update.lamp", data: { entity_id: [1, null] } },
      ["unknown"],
    ],
  ];

  test.each(cases)("%s", (_, input, names) => {
    for (const action of ["update.install", "button.press"]) {
      const resources = names.map(
        (name) => `ha-bridge_call_action ${action} ${name}`,
      );

      expect(call(action, input)).toEqual({
        action: `ha-bridge.write call_action ${action}`,
        resources,
        save: resources,
      });
    }
  });

  test("never saves a target that would work as a wildcard", () => {
    expect(
      call("update.install", { target: { area_id: ["*", "hall"] } }).save,
    ).toEqual(["ha-bridge_call_action update.install area:hall"]);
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

  test("tells Home Assistant's updates from a device's", () => {
    const core = "update.home_assistant_core_update";

    expect(save(update({ target: { entity_id: core } }))).toEqual(down);
    expect(save(update({ entity_id: core }))).toEqual(down);
    expect(save(update({ target: { area_id: "hall" } }))).toEqual(down);
    expect(save(update({ target: "{{ found }}" }))).toEqual(down);
    expect(save(update({ target: { entity_id: "update.lamp" } }))).toEqual([
      saved,
    ]);
  });

  test("says when the config can't tell", () => {
    expect(save({ sequence: [{ action: "{{ next }}" }] })).toEqual([
      saved,
      `${saved} unchecked`,
    ]);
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
      "unchecked",
    ],
    ["script.lamp", {}, undefined],
    ["script.turn_off", { target: { entity_id: "script.reboot" } }, undefined],
    [
      "homeassistant.turn_on",
      { target: { entity_id: "light.hall" } },
      undefined,
    ],
  ];

  test.each(cases)("%s %j", (action, input, ending) => {
    const base = `ha-bridge_call_action ${action}`;

    expect(call(action, input)).toEqual({
      action: `ha-bridge.write call_action ${action}`,
      resources: ending === undefined ? [base] : [base, `${base} ${ending}`],
      save: [base],
    });
  });
});
