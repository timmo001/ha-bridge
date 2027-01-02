import { describe, expect, test } from "bun:test";
import { BridgeClient, BridgeRpcs } from "@timmo001/effect-ha-bridge";
import { Effect, Layer, type Schema } from "effect";
import { RpcGroup, RpcTest } from "effect/rpc";
import { callAgentTool } from "./tools.js";

const get = BridgeRpcs.requests.get("GetEntityConfig");

const update = BridgeRpcs.requests.get("UpdateEntityConfig");

const remove = BridgeRpcs.requests.get("DeleteEntityConfig");

if (
  get?._tag !== "GetEntityConfig" ||
  update?._tag !== "UpdateEntityConfig" ||
  remove?._tag !== "DeleteEntityConfig"
) {
  throw new Error("BridgeRpcs is missing a call these tests use");
}

const Rpcs = RpcGroup.make(get, update, remove);

const config = { alias: "Morning" };

// Calls a tool against a bridge that records the request it receives.
const call = (name: string, input: Record<string, Schema.Json>) => {
  const requests: Array<unknown> = [];
  const saved = { domain: "automation", id: "1" } as const;

  const handlers = Rpcs.toLayer({
    GetEntityConfig: (request) => {
      requests.push(request);

      return Effect.succeed({ ...request, id: "1", config });
    },
    UpdateEntityConfig: (request) => {
      requests.push(request);

      return Effect.succeed(saved);
    },
    DeleteEntityConfig: (request) => {
      requests.push(request);

      return Effect.succeed(saved);
    },
  });

  return Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(Rpcs);

    const error = yield* callAgentTool(name, JSON.stringify(input)).pipe(
      Effect.provide(Layer.mock(BridgeClient)(client)),
      Effect.as(undefined),
      Effect.catch((failure) => Effect.succeed(failure.message)),
    );

    return { requests, error };
  }).pipe(Effect.provide(handlers), Effect.scoped, Effect.runPromise);
};

const tools = [
  ["get_entity_config", {}],
  ["update_entity_config", { config }],
  ["delete_entity_config", {}],
] as const;

describe.each(tools)("%s", (name, rest) => {
  test.each(["automation", "script"])(
    "takes the %s domain from entity_id, or as given",
    async (domain) => {
      const input = { entity_id: `${domain}.morning`, ...rest };
      const derived = await call(name, input);
      const explicit = await call(name, { domain, ...input });

      expect(derived.error).toBeUndefined();
      expect(derived.requests).toMatchObject([{ domain, ...input }]);
      expect(explicit).toEqual(derived);
    },
  );

  test.each(["morning", "light.kitchen", "Automation.morning"])(
    "needs a domain for %s",
    async (entity_id) => {
      const { requests, error } = await call(name, { entity_id, ...rest });

      expect(error).toContain("automation. or script.");
      expect(requests).toEqual([]);
    },
  );

  test("rejects a domain that disagrees with entity_id", async () => {
    const { requests, error } = await call(name, {
      domain: "script",
      entity_id: "automation.morning",
      ...rest,
    });

    expect(error).toContain("doesn't match");
    expect(requests).toEqual([]);
  });
});

describe("get_entity_config", () => {
  test("leaves editable false unless asked", async () => {
    const entity_id = "automation.morning";

    expect(
      (await call("get_entity_config", { entity_id })).requests,
    ).toMatchObject([{ editable: false }]);
    expect(
      (await call("get_entity_config", { entity_id, editable: true })).requests,
    ).toMatchObject([{ editable: true }]);
  });
});
