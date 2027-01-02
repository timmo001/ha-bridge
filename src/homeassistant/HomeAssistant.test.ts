import { describe, expect, test } from "bun:test";
import {
  Effect,
  Layer,
  Match,
  Option,
  Predicate,
  Queue,
  Redacted,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { FetchHttpClient } from "effect/http";
import { Socket } from "effect/socket";
import type { HomeAssistantError } from "@timmo001/effect-ha";
import type { TargetError } from "@timmo001/effect-ha-bridge";
import { BridgeConfig } from "../config/Config.js";
import { HomeAssistant, templateTimeout } from "./HomeAssistant.js";
import { HomeAssistantLogs } from "./Logs.js";

describe("templateTimeout", () => {
  test("defaults to 5 seconds when none is asked for", () => {
    expect(templateTimeout(undefined)).toBe(5);
  });

  test("can't be turned off", () => {
    expect(templateTimeout(0)).toBe(5);
    expect(templateTimeout(-1)).toBe(5);
    expect(templateTimeout(Number.NaN)).toBe(5);
  });

  test("keeps a timeout up to 30 seconds and caps longer ones", () => {
    expect(templateTimeout(12)).toBe(12);
    expect(templateTimeout(120)).toBe(30);
  });
});

// Past the sliding state pubsub's 4096 slots, so a full snapshot cannot be
// delivered to a watcher that is already subscribed.
const snapshotSize = 5000;

const kitchenIndex = 4500;

const fillerSnapshot = (kitchenState: string) =>
  Array.from({ length: snapshotSize }, (_, index) => ({
    entity_id:
      index === kitchenIndex ? "light.kitchen" : `sensor.filler_${index}`,
    state: index === kitchenIndex ? kitchenState : "0",
  }));

const Command = Schema.Struct({
  id: Schema.optionalKey(Schema.Finite),
  type: Schema.String,
  start_time: Schema.optionalKey(Schema.String),
  end_time: Schema.optionalKey(Schema.String),
  entity_ids: Schema.optionalKey(Schema.Array(Schema.String)),
  no_attributes: Schema.optionalKey(Schema.Boolean),
});

const decodeCommand = Schema.decodeUnknownSync(Schema.fromJsonString(Command));

type Command = typeof Command.Type;

const configResult = {
  location_name: "Home",
  time_zone: "UTC",
  language: "en",
  country: null,
  currency: "USD",
  version: "2026.10.0",
  unit_system: { temperature: "°C" },
};

type HomeAssistantFrame = {
  readonly id?: number;
  readonly type: string;
  readonly success?: boolean;
  readonly result?: Schema.Json;
};

const resultFrame = (
  message: Command,
  result: Schema.Json,
): HomeAssistantFrame => ({
  id: message.id,
  type: "result",
  success: true,
  result,
});

// What the fake recorder holds for light.kitchen, oldest first, with a null
// state from when it was removed, and the history and logbook requests it was
// sent.
let recorded: ReadonlyArray<{
  readonly at: string;
  readonly state: string | null;
}> = [];

let recorderRequests: Array<Command> = [];

// Keeps the digits below a millisecond, which `Date.parse` drops.
const epochSeconds = (time: string) =>
  Date.parse(`${time.slice(0, 19)}Z`) / 1000 + Number(`0${time.slice(19, -1)}`);

// Like Home Assistant, leaves out rows at either end of the range.
const recordedBetween = ({ start_time = "", end_time = "" }: Command) =>
  recorded.filter(
    ({ at }) =>
      epochSeconds(at) > epochSeconds(start_time) &&
      epochSeconds(at) < epochSeconds(end_time),
  );

const historyReply = (message: Command): Schema.Json => {
  const start = epochSeconds(message.start_time ?? "");

  const attributes: Schema.Json =
    message.no_attributes === true ? {} : { brightness: 5 };

  const before = recorded.filter(({ at }) => epochSeconds(at) < start).at(-1);

  const states = [
    ...(before === undefined ? [] : [{ s: before.state, lu: start }]),
    ...recordedBetween(message).map(({ at, state }) => ({
      s: state,
      lu: epochSeconds(at),
    })),
  ].map((state) => ({ ...state, a: attributes }));

  return states.length === 0 ? {} : { "light.kitchen": states };
};

const logbookReply = (message: Command): Schema.Json =>
  recordedBetween(message).map(({ at, state }) => ({
    when: epochSeconds(at),
    entity_id: "light.kitchen",
    state,
  }));

class FakeWebSocket implements Socket.WebSocketLike {
  readyState = 0;

  private readonly listeners = new Map<
    string,
    Set<(event: Socket.WebSocketEvent) => void>
  >();

  constructor(private readonly generation: number) {
    queueMicrotask(() => {
      this.readyState = 1;
      this.emit("open", {});
      this.emit("message", { data: JSON.stringify({ type: "auth_required" }) });
    });
  }

  addEventListener(
    type: "open" | "message" | "error" | "close",
    listener: (event: Socket.WebSocketEvent) => void,
    options?: { readonly once?: boolean },
  ) {
    const current = options?.once
      ? (event: Socket.WebSocketEvent) => {
          this.removeEventListener(type, current);
          listener(event);
        }
      : listener;

    const group = this.listeners.get(type) ?? new Set();

    group.add(current);
    this.listeners.set(type, group);
  }

  removeEventListener(
    type: "open" | "message" | "error" | "close",
    listener: (event: Socket.WebSocketEvent) => void,
  ) {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string | Uint8Array<ArrayBuffer>) {
    const asText = Schema.decodeUnknownOption(Schema.String)(data);

    if (Option.isSome(asText)) {
      this.respond(asText.value);

      return;
    }

    this.respond(
      new TextDecoder().decode(
        Schema.decodeUnknownSync(Schema.Uint8Array)(data),
      ),
    );
  }

  private respond(text: string) {
    const message = decodeCommand(text);

    if (message.type === "auth") {
      this.emit("message", { data: JSON.stringify({ type: "auth_ok" }) });

      return;
    }

    if (message.type === "get_states") {
      const states =
        this.generation === 1 ? initialStates : fillerSnapshot("on");

      this.emit("message", {
        data: JSON.stringify(resultFrame(message, states)),
      });

      return;
    }

    // Historical chunk, then a newer live entry, then the recorder catch-up
    // for an older entry that was not committed in time for the first chunk.
    if (message.type === "logbook/event_stream") {
      const event = (payload: Schema.Json) =>
        this.emit("message", {
          data: JSON.stringify({
            id: message.id,
            type: "event",
            event: payload,
          }),
        });

      this.emit("message", {
        data: JSON.stringify(resultFrame(message, null)),
      });
      event({ events: [], start_time: 1, end_time: 2, partial: true });
      event({
        events: [
          {
            when: 1_893_456_002,
            entity_id: "light.kitchen",
            state: "on",
          },
        ],
      });
      event({
        events: [
          {
            when: 1_893_456_001,
            entity_id: "binary_sensor.door",
            state: "on",
          },
        ],
        start_time: 1,
        end_time: 2,
      });

      return;
    }

    if (
      message.type === "history/history_during_period" ||
      message.type === "logbook/get_events"
    ) {
      recorderRequests.push(message);
    }

    const result = Match.value(message.type).pipe(
      Match.when("history/history_during_period", () => historyReply(message)),
      Match.when("logbook/get_events", () => logbookReply(message)),
      Match.when("config/entity_registry/list_for_display", () => ({
        entities: [],
      })),
      Match.when("config/device_registry/list", () => []),
      Match.when("config/area_registry/list", () => []),
      Match.when("config/floor_registry/list", () => []),
      Match.when("config/label_registry/list", () => []),
      Match.when("extract_from_target", () => ({
        referenced_entities: extractedEntities,
        referenced_devices: [],
        referenced_areas: [],
        missing_devices: [],
        missing_areas: [],
        missing_floors: [],
        missing_labels: [],
      })),
      Match.when("get_config", () => configResult),
      Match.when("auth/current_user", () => ({
        id: "user",
        name: "Bridge",
        is_owner: false,
        is_admin: tokenIsAdmin,
      })),
      Match.when("system_log/list", () => []),
      Match.orElse(() => null),
    );

    this.emit("message", {
      data: JSON.stringify(resultFrame(message, result)),
    });
  }

  close() {
    this.readyState = 3;
    this.emit("close", { code: 1006 });
  }

  private emit(
    type: "open" | "message" | "error" | "close",
    event: Socket.WebSocketEvent,
  ) {
    const group = this.listeners.get(type);

    if (group === undefined) {
      return;
    }

    for (const listener of group) {
      listener(event);
    }
  }
}

let generation = 0;

let current: FakeWebSocket | undefined;

let tokenIsAdmin = true;

let initialStates: ReadonlyArray<{
  readonly entity_id: string;
  readonly state: string;
}> = [{ entity_id: "light.kitchen", state: "off" }];

let extractedEntities: ReadonlyArray<string> = ["light.kitchen"];

const configLayer = Layer.succeed(
  BridgeConfig,
  BridgeConfig.of({
    path: "/tmp/ha-bridge-test-config.yml",
    load: Effect.succeed({
      url: "http://homeassistant.local:8123",
      token: Redacted.make("token"),
    }),
    setup: Effect.die("unused"),
  }),
);

const webSocketLayer = Layer.succeed(Socket.WebSocketConstructor, () => {
  generation += 1;
  current = new FakeWebSocket(generation);

  return current;
});

describe("HomeAssistant state cache", () => {
  test("watchers see state that changed across a reconnect when the snapshot is large", async () => {
    generation = 0;

    const states = await Effect.runPromise(
      Effect.gen(function* () {
        const homeAssistant = yield* HomeAssistant;
        const seen = yield* Queue.unbounded<string>();

        yield* homeAssistant
          .watchEntities({ target: { entity_id: "light.kitchen" } })
          .pipe(
            Stream.runForEach((update) =>
              Queue.offer(seen, update.state.state),
            ),
            Effect.forkScoped,
          );

        const first = yield* Queue.take(seen).pipe(Effect.timeout("2 seconds"));
        current?.close();

        let next = first;

        while (next === first) {
          next = yield* Queue.take(seen).pipe(Effect.timeout("8 seconds"));
        }

        return [first, next];
      }).pipe(
        Effect.provide(
          HomeAssistant.layer.pipe(
            Layer.provide(configLayer),
            Layer.provide(FetchHttpClient.layer),
            Layer.provide(webSocketLayer),
          ),
        ),
        Effect.scoped,
      ),
    );

    expect(states).toEqual(["off", "on"]);
  }, 15_000);
});

describe("HomeAssistantLogs admin gate", () => {
  // The bridge connects in the background, so retry until it has.
  const readSystemLog = (isAdmin: boolean) => {
    generation = 0;
    tokenIsAdmin = isAdmin;

    return Effect.runPromise(
      Effect.gen(function* () {
        const logs = yield* HomeAssistantLogs;

        return yield* logs.getSystemLog({}).pipe(
          Effect.retry({
            while: (error) => Predicate.isTagged(error, "HomeAssistantError"),
            schedule: Schedule.spaced("50 millis"),
            times: 40,
          }),
          Effect.map((entries) => ({ entries })),
          Effect.catchTag("LogUnavailable", (error) =>
            Effect.succeed({ reason: error.reason }),
          ),
        );
      }).pipe(
        Effect.provide(
          HomeAssistantLogs.layer.pipe(
            Layer.provide(HomeAssistant.layer),
            Layer.provide(configLayer),
            Layer.provide(FetchHttpClient.layer),
            Layer.provide(webSocketLayer),
          ),
        ),
        Effect.scoped,
      ),
    );
  };

  test("refuses a token without admin rights before asking Home Assistant", async () => {
    expect(await readSystemLog(false)).toEqual({ reason: "admin" });
  }, 15_000);

  test("reads the system log with an admin token", async () => {
    expect(await readSystemLog(true)).toEqual({ entries: [] });
  }, 15_000);
});

describe("HomeAssistant logbook watch", () => {
  test("keeps a recorder catch-up entry that arrives after a newer live one", async () => {
    generation = 0;

    const entities = await Effect.runPromise(
      Effect.gen(function* () {
        const homeAssistant = yield* HomeAssistant;
        const seen = yield* Queue.unbounded<string>();

        yield* homeAssistant.watchLogbook({}).pipe(
          Stream.runForEach((entry) =>
            Queue.offer(seen, entry.entity_id ?? ""),
          ),
          Effect.forkScoped,
        );

        const first = yield* Queue.take(seen).pipe(Effect.timeout("2 seconds"));

        const second = yield* Queue.take(seen).pipe(
          Effect.timeout("2 seconds"),
        );

        return [first, second];
      }).pipe(
        Effect.provide(
          HomeAssistant.layer.pipe(
            Layer.provide(configLayer),
            Layer.provide(FetchHttpClient.layer),
            Layer.provide(webSocketLayer),
          ),
        ),
        Effect.scoped,
      ),
    );

    expect(entities).toEqual(["binary_sensor.door", "light.kitchen"]);
  }, 15_000);
});

describe("HomeAssistant history and logbook pieces", () => {
  const read = <A>(
    rows: typeof recorded,
    use: (
      homeAssistant: HomeAssistant["Service"],
    ) => Effect.Effect<A, HomeAssistantError | TargetError>,
  ) => {
    generation = 0;
    recorded = rows;
    recorderRequests = [];

    return Effect.runPromise(
      HomeAssistant.pipe(
        Effect.flatMap(use),
        // Until the bridge has connected.
        Effect.retry({ schedule: Schedule.spaced("10 millis"), times: 200 }),
        Effect.provide(
          HomeAssistant.layer.pipe(
            Layer.provide(configLayer),
            Layer.provide(FetchHttpClient.layer),
            Layer.provide(webSocketLayer),
          ),
        ),
      ),
    );
  };

  const target = { entity_id: "light.kitchen" };

  const range = {
    start_time: "2026-01-01T00:00:00Z",
    end_time: "2026-01-05T00:00:00Z",
  };

  // The newest history piece starts at 18:00 on the 4th, the next one at 06:00
  // and the one after at 06:00 on the 3rd. The logbook's start at 23:00, 21:00
  // and 17:00 on the 4th, and so on.
  const rows = [
    { at: "2025-12-20T00:00:00.000Z", state: "before" },
    { at: "2026-01-03T05:59:59.9997Z", state: "just before a join" },
    { at: "2026-01-03T06:00:00.000Z", state: "on a join" },
    { at: "2026-01-04T16:55:00.000Z", state: "in a logbook lead" },
    { at: "2026-01-04T17:00:00.000Z", state: "on a logbook join" },
    { at: "2026-01-04T17:00:00.000Z", state: "at the same time" },
    { at: "2026-01-04T18:00:00.000Z", state: "on another join" },
    { at: "2026-01-04T21:00:00.000Z", state: "on another logbook join" },
    { at: "2026-01-05T00:00:00.000Z", state: "at the end" },
  ];

  // Times are cut to the millisecond, never rounded up onto a join.
  const inRange = rows
    .slice(1, -1)
    .map(({ at, state }) => ({ at: `${at.slice(0, 23)}Z`, state }));

  test("puts history together with nothing lost, doubled or added at the joins", async () => {
    const { states, truncated } = await read(rows, (homeAssistant) =>
      homeAssistant.getHistory({ target, ...range }),
    );

    expect(recorderRequests.length).toBeGreaterThan(3);
    expect(truncated).toBeUndefined();

    expect(states["light.kitchen"]).toEqual(
      [{ at: "2026-01-01T00:00:00.000Z", state: "before" }, ...inRange].map(
        ({ at, state }) => ({ state, last_changed: at, last_updated: at }),
      ),
    );
  });

  test("puts the logbook together with nothing lost or doubled at the joins", async () => {
    const { entries } = await read(rows, (homeAssistant) =>
      homeAssistant.getLogbook(range),
    );

    expect(recorderRequests.length).toBeGreaterThan(3);

    expect(entries.map(({ when, state }) => [when, state])).toEqual(
      inRange.map(({ at, state }) => [at, state]),
    );
  });

  test("keeps the newest at the limit, says from when, and asks for nothing older", async () => {
    const [history, logbook] = await read(rows, (homeAssistant) =>
      Effect.all([
        homeAssistant.getHistory({ target, ...range, limit: 3 }),
        homeAssistant.getLogbook({ ...range, limit: 3 }),
      ]),
    );

    // The third newest shares its time with the fourth, so both are kept.
    const kept = inRange.slice(-4).map(({ state }) => state);
    const complete_from = "2026-01-04T17:00:00.000Z";

    expect(history.truncated).toEqual({
      limit: 3,
      complete_from: { "light.kitchen": complete_from },
    });

    expect(history.states["light.kitchen"].map(({ state }) => state)).toEqual(
      kept,
    );

    expect(logbook.truncated).toEqual({ limit: 3, complete_from });
    expect(logbook.entries.map(({ state }) => state)).toEqual(kept);

    expect(
      recorderRequests.every(
        ({ start_time = "" }) => start_time > "2026-01-04T00:00:00.000Z",
      ),
    ).toBe(true);
  });

  test("reads a start decades ago in few pieces, each a day at most after one with rows", async () => {
    const { entries } = await read(
      [{ at: "2000-01-01T00:00:00.000Z", state: "on" }],
      (homeAssistant) =>
        homeAssistant.getLogbook({
          start_time: "1970-01-01T00:00:00Z",
          end_time: range.end_time,
        }),
    );

    const days = recorderRequests.map(
      ({ start_time = "", end_time = "" }) =>
        (epochSeconds(end_time) - epochSeconds(start_time)) / 86_400,
    );

    const withRow = recorderRequests.findIndex(
      (request) => recordedBetween(request).length > 0,
    );

    expect(entries).toHaveLength(1);
    expect(recorderRequests.length).toBeLessThan(800);
    // Each also reads the 10 minutes before it.
    expect(Math.max(...days)).toBeLessThan(30.01);
    expect(days[withRow]).toBeGreaterThan(29);
    expect(days[withRow + 1]).toBeLessThan(1.01);
  });

  test("leaves out the time an entity was removed for, and keeps what came before", async () => {
    const histories = await read(
      [
        { at: "2025-12-20T00:00:00.000Z", state: "first" },
        { at: "2026-01-01T12:00:00.000Z", state: "second" },
        { at: "2026-01-01T18:00:00.000Z", state: null },
        { at: "2026-01-04T12:00:00.000Z", state: "back" },
      ],
      (homeAssistant) =>
        Effect.forEach(
          [range.start_time, "2026-01-02T12:00:00Z", "2026-01-04T13:00:00Z"],
          (start_time) =>
            homeAssistant.getHistory({ target, ...range, start_time }),
        ),
    );

    expect(
      histories.map(({ states }) =>
        states["light.kitchen"].map(({ state }) => state),
      ),
    ).toEqual([["first", "second", "back"], ["back"], ["back"]]);
  });

  test("doesn't say an answer that just fits the limit was cut", async () => {
    const { entries, truncated } = await read(rows, (homeAssistant) =>
      homeAssistant.getLogbook({ ...range, limit: inRange.length }),
    );

    expect(entries).toHaveLength(inRange.length);
    expect(truncated).toBeUndefined();
  });

  test("asks for a domain without a target by its entities, never for everything", async () => {
    const [light, vacuum] = await read(rows, (homeAssistant) =>
      Effect.all([
        homeAssistant.getLogbook({ ...range, domain: "light" }),
        homeAssistant.getLogbook({ ...range, domain: "vacuum" }),
      ]),
    );

    expect(light.entries).toHaveLength(inRange.length);
    expect(vacuum.entries).toEqual([]);

    expect(
      recorderRequests.every(
        ({ entity_ids }) => entity_ids?.join() === "light.kitchen",
      ),
    ).toBe(true);
  });

  test("includes attributes only when asked", async () => {
    const [without, withAttributes] = await read(rows, (homeAssistant) =>
      Effect.all([
        homeAssistant.getHistory({ target, ...range }),
        homeAssistant.getHistory({ target, ...range, attributes: true }),
      ]),
    );

    const pieces = recorderRequests.length / 2;

    expect(recorderRequests.map(({ no_attributes }) => no_attributes)).toEqual([
      ...Array.from({ length: pieces }, () => true),
      ...Array.from({ length: pieces }, () => false),
    ]);

    expect(without.states["light.kitchen"][0]).not.toHaveProperty("attributes");

    expect(withAttributes.states["light.kitchen"][0].attributes).toEqual({
      brightness: 5,
    });
  });
});

describe("HomeAssistant.getEntities", () => {
  test("returns matched entities sorted by entity ID regardless of Home Assistant order", async () => {
    generation = 0;
    const previousStates = initialStates;
    const previousExtracted = extractedEntities;

    initialStates = [
      { entity_id: "light.kitchen", state: "on" },
      { entity_id: "cover.attic", state: "open" },
      { entity_id: "binary_sensor.door", state: "off" },
    ];
    extractedEntities = ["light.kitchen", "cover.attic", "binary_sensor.door"];

    try {
      const updates = await Effect.runPromise(
        HomeAssistant.pipe(
          Effect.flatMap((homeAssistant) =>
            homeAssistant.getEntities({
              target: {
                entity_id: [
                  "light.kitchen",
                  "cover.attic",
                  "binary_sensor.door",
                ],
              },
            }),
          ),
          // Until the bridge has connected.
          Effect.retry({ schedule: Schedule.spaced("10 millis"), times: 200 }),
          Effect.provide(
            HomeAssistant.layer.pipe(
              Layer.provide(configLayer),
              Layer.provide(FetchHttpClient.layer),
              Layer.provide(webSocketLayer),
            ),
          ),
        ),
      );

      expect(updates.map(({ state }) => state.entity_id)).toEqual([
        "binary_sensor.door",
        "cover.attic",
        "light.kitchen",
      ]);
    } finally {
      initialStates = previousStates;
      extractedEntities = previousExtracted;
    }
  });
});
