import { describe, expect, test } from "bun:test";
import { Effect, Option, Redacted, Schema } from "effect";
import { Socket } from "effect/socket";
import { connect, websocketUrl } from "./Connection.js";

describe("websocketUrl", () => {
  test("uses the host's WebSocket API", () => {
    expect(websocketUrl("http://homeassistant.local:8123")).toBe(
      "ws://homeassistant.local:8123/api/websocket",
    );

    expect(websocketUrl("https://ha.example.com/")).toBe(
      "wss://ha.example.com/api/websocket",
    );
  });

  test("keeps the path, as the Supervisor's proxy for apps needs", () => {
    expect(websocketUrl("http://supervisor/core")).toBe(
      "ws://supervisor/core/api/websocket",
    );

    expect(websocketUrl("https://example.com/home-assistant/")).toBe(
      "wss://example.com/home-assistant/api/websocket",
    );
  });
});

const Outgoing = Schema.Struct({
  id: Schema.optionalKey(Schema.Finite),
  type: Schema.String,
});

const decodeOutgoing = Schema.decodeUnknownSync(
  Schema.fromJsonString(Outgoing),
);

class FakeWebSocket implements Socket.WebSocketLike {
  readyState = 0;

  private readonly listeners = new Map<
    string,
    Set<(event: Socket.WebSocketEvent) => void>
  >();

  constructor(private readonly results: Array<Schema.Json>) {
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
    const message = decodeOutgoing(text);

    if (message.type === "auth") {
      this.emit("message", { data: JSON.stringify({ type: "auth_ok" }) });

      return;
    }

    if (message.type === "call_service") {
      this.emit("message", {
        data: JSON.stringify({
          id: message.id,
          type: "result",
          success: true,
          result: this.results.shift() ?? {},
        }),
      });
    }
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

describe("connect callActionInContext", () => {
  test("decodes WebSocket context.id and tolerates missing or null context", async () => {
    const results: Array<Schema.Json> = [
      { context: { id: "ctx-1" }, response: { ok: true } },
      { context: null, response: { ok: true } },
      { context: { id: null } },
      {},
      { context: { id: "ctx-2" }, response: { value: 42 } },
    ];

    const outcomes = await Effect.runPromise(
      Effect.gen(function* () {
        const session = yield* connect({
          url: "http://homeassistant.local:8123",
          token: Redacted.make("token"),
        });

        const action = { action: "light.turn_on" };

        return {
          withContext: yield* session.callActionInContext(action),
          nullContext: yield* session.callActionInContext(action),
          nullContextId: yield* session.callActionInContext(action),
          missingContext: yield* session.callActionInContext(action),
          plainCallAction: yield* session.callAction(action),
        };
      }).pipe(
        Effect.scoped,
        Effect.provideService(
          Socket.WebSocketConstructor,
          () => new FakeWebSocket(results),
        ),
      ),
    );

    expect(outcomes).toEqual({
      withContext: { response: { ok: true }, contextId: "ctx-1" },
      nullContext: { response: { ok: true }, contextId: undefined },
      nullContextId: { response: null, contextId: undefined },
      missingContext: { response: null, contextId: undefined },
      plainCallAction: { value: 42 },
    });
  });
});
