import { describe, expect, test } from "bun:test";
import { Effect, Layer, Predicate, Redacted } from "effect";
import {
  HttpClient,
  HttpClientResponse,
  type HttpClientRequest,
} from "effect/http";
import type { HomeAssistantSession } from "@timmo001/effect-ha";
import { GetEntityConfigRequest } from "@timmo001/effect-ha-bridge";
import { BridgeConfig } from "../config/Config.js";
import { EntityConfigs } from "./EntityConfigs.js";
import { HomeAssistant } from "./HomeAssistant.js";

const loaded = { alias: "Morning", triggers: [], actions: [] };

const session: HomeAssistantSession = {
  // Answers both the loaded config and the registry entry.
  request: () => Effect.succeed({ config: loaded, unique_id: "morning" }),
  callAction: () => Effect.die("unused"),
  callActionInContext: () => Effect.die("unused"),
  getConfig: Effect.die("unused"),
  extractTarget: () => Effect.die("unused"),
  subscribe: () => Effect.die("unused"),
  closed: Effect.die("unused"),
};

const read = async (request: GetEntityConfigRequest) => {
  const fetched: Array<string> = [];

  const http = HttpClient.make((sent: HttpClientRequest.HttpClientRequest) => {
    fetched.push(`${sent.method} ${sent.url}`);

    return Effect.succeed(
      HttpClientResponse.fromWeb(sent, Response.json(loaded)),
    );
  });

  const layer = EntityConfigs.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(HomeAssistant, {
          currentUser: Effect.succeed({
            id: "admin",
            name: "Admin",
            is_admin: true,
            is_owner: false,
          }),
          session: Effect.succeed(session),
        }),
        Layer.mock(BridgeConfig, {
          path: "unused",
          load: Effect.succeed({
            url: "http://ha.test",
            token: Redacted.make("token"),
          }),
        }),
        Layer.succeed(HttpClient.HttpClient, http),
      ),
    ),
  );

  const result = await Effect.runPromise(
    EntityConfigs.use((configs) => configs.get(request)).pipe(
      Effect.provide(layer),
    ),
  );

  return { result, fetched };
};

// Home Assistant parses all of automations.yaml for each REST config request,
// so reading many configs froze it.
describe("EntityConfigs.get", () => {
  const request = {
    domain: "automation",
    entity_id: "automation.morning",
  } as const;

  test("reads a config without the REST config API", async () => {
    const { result, fetched } = await read({ ...request, editable: false });

    expect(fetched).toEqual([]);
    expect(result.config).toEqual(loaded);
    expect(Predicate.hasProperty(result, "editable")).toBe(false);
  });

  // Clients up to 1.13.0 don't send the field and can't read an answer
  // without it.
  test.each([request, { ...request, editable: true }])(
    "says whether it's editable for %j",
    async (asked) => {
      const { result, fetched } = await read(asked);

      expect(fetched).toEqual([
        "GET http://ha.test/api/config/automation/config/morning",
      ]);
      expect(result.editable).toBe(true);
    },
  );

  test("isn't asked by a client that leaves editable out", () => {
    expect(GetEntityConfigRequest.make(request).editable).toBe(false);
  });
});
