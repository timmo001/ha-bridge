import { BunFileSystem, BunSocketServer } from "@effect/platform-bun";
import { HomeAssistantError } from "@timmo001/effect-ha";
import { describe, expect, test } from "bun:test";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Predicate,
  Scope,
  Stream,
} from "effect";
import { RpcGroup, RpcSerialization, RpcServer } from "effect/rpc";
import { RpcClientError } from "effect/rpc/RpcClientError";
import type { FromClientEncoded } from "effect/rpc/RpcMessage";
import { BridgeClient } from "./BridgeClient.js";
import { BridgeRpcs } from "./Rpcs.js";

const callAction = BridgeRpcs.requests.get("CallAction");

const watchTemplate = BridgeRpcs.requests.get("WatchTemplate");

if (
  callAction?._tag !== "CallAction" ||
  watchTemplate?._tag !== "WatchTemplate"
) {
  throw new Error("BridgeRpcs is missing a call these tests use");
}

const Rpcs = RpcGroup.make(callAction, watchTemplate);

// A bridge whose `test.hang` action and template watch run until they're
// interrupted, on its own socket.
const withBridge = <A, E>(
  use: (bridge: {
    readonly client: BridgeClient["Service"];
    readonly started: Effect.Effect<void>;
    readonly interrupted: Effect.Effect<void>;
    readonly stop: Effect.Effect<void>;
  }) => Effect.Effect<A, E>,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      const directory = yield* fs.makeTempDirectoryScoped({
        prefix: "ha-bridge-client-",
      });

      const path = `${directory}/bridge.sock`;
      const started = yield* Deferred.make<void>();
      const interrupted = yield* Deferred.make<void>();

      const markInterrupted = Effect.onInterrupt(() =>
        Deferred.succeed(interrupted, undefined),
      );

      const handlers = Rpcs.toLayer({
        CallAction: ({ action }) => {
          if (action === "test.fail") {
            return Effect.fail(new HomeAssistantError({ message: "refused" }));
          }

          return action === "test.hang"
            ? Deferred.succeed(started, undefined).pipe(
                Effect.andThen(Effect.never),
                markInterrupted,
              )
            : Effect.succeed("done");
        },
        WatchTemplate: () =>
          Stream.make({ result: "first" }).pipe(
            Stream.concat(Stream.fromEffect(markInterrupted(Effect.never))),
          ),
      });

      const server = yield* Scope.fork(yield* Effect.scope);

      yield* RpcServer.layer(Rpcs).pipe(
        Layer.provide(handlers),
        Layer.provide(RpcServer.layerProtocolSocketServer),
        Layer.provide(RpcSerialization.layerNdjson),
        Layer.provide(BunSocketServer.layer({ path })),
        Layer.buildWithScope(server),
      );

      return yield* Effect.flatMap(Effect.service(BridgeClient), (client) =>
        use({
          client,
          started: Deferred.await(started),
          interrupted: Deferred.await(interrupted),
          stop: Scope.close(server, Exit.void),
        }),
      ).pipe(Effect.provide(BridgeClient.layer(path)));
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

// Loses a bridge while it's running a call, makes another call, and returns how
// each failed and how many the bridge got.
const callAfterLosing = (
  lose: (
    socket: { readonly write: (data: string) => number },
    server: { readonly stop: (closeConnections: boolean) => void },
  ) => void,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      const directory = yield* fs.makeTempDirectoryScoped({
        prefix: "ha-bridge-client-",
      });

      const path = `${directory}/bridge.sock`;
      let got = 0;

      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.listen({
            unix: path,
            socket: {
              data: (socket, data) => {
                if (!data.toString().includes('"Request"')) return;

                got += 1;
                lose(socket, server);
              },
            },
          }),
        ),
        (listener) => Effect.sync(() => listener.stop(true)),
      );

      return yield* Effect.flatMap(Effect.service(BridgeClient), (client) =>
        Effect.gen(function* () {
          const call = Effect.flip(client.CallAction({ action: "test.ok" }));

          return { running: yield* call, next: yield* call, got };
        }),
      ).pipe(Effect.provide(BridgeClient.layer(path)));
    }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

const expectStopped = (error: Error) => {
  expect(error).toBeInstanceOf(RpcClientError);
  expect(error.message).toContain(
    "The bridge stopped before the call finished",
  );
};

describe("BridgeClient", () => {
  test("a call fails when the bridge stops", async () => {
    const error = await withBridge(({ client, started, stop }) =>
      Effect.gen(function* () {
        const call = yield* Effect.forkChild(
          Effect.flip(client.CallAction({ action: "test.hang" })),
        );

        yield* started;
        yield* stop;

        return yield* Fiber.join(call);
      }),
    );

    expectStopped(error);
  });

  test("a stream that has sent items fails when the bridge stops", async () => {
    const seen: Array<unknown> = [];

    const error = await withBridge(({ client, stop }) =>
      client.WatchTemplate({ template: "{{ 1 }}" }).pipe(
        Stream.runForEach((item) => {
          seen.push(item);

          return Effect.forkDetach(stop);
        }),
        Effect.flip,
      ),
    );

    expect(seen).toEqual([{ result: "first" }]);
    expectStopped(error);
  });

  test("a caller's interruption stays one and stops the call", async () => {
    const exit = await withBridge(({ client, started, interrupted }) =>
      Effect.gen(function* () {
        const call = yield* Effect.forkChild(
          client.CallAction({ action: "test.hang" }),
        );

        yield* started;
        yield* Fiber.interrupt(call);
        yield* interrupted;

        return yield* Fiber.await(call);
      }),
    );

    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
  });

  test("results and errors pass through", async () => {
    const [result, error] = await withBridge(({ client }) =>
      Effect.all([
        client.CallAction({ action: "test.ok" }),
        Effect.flip(client.CallAction({ action: "test.fail" })),
      ]),
    );

    expect(result).toBe("done");
    expect(error).toEqual(new HomeAssistantError({ message: "refused" }));
  });

  test("a failure reply without a cause fails only its own call", async () => {
    const [malformed, next] = await Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;

        const directory = yield* fs.makeTempDirectoryScoped({
          prefix: "ha-bridge-client-",
        });

        const path = `${directory}/bridge.sock`;

        yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.listen({
              unix: path,
              socket: {
                data: (socket, data) => {
                  for (const line of data.toString().trim().split("\n")) {
                    const message: FromClientEncoded = JSON.parse(line);

                    if (!Predicate.isTagged(message, "Request")) continue;

                    const exit = line.includes("test.malformed")
                      ? '{"_tag":"Failure"}'
                      : '{"_tag":"Success","value":"done"}';

                    socket.write(
                      `{"_tag":"Exit","requestId":${JSON.stringify(message.id)},"exit":${exit}}\n`,
                    );
                  }
                },
              },
            }),
          ),
          (server) => Effect.sync(() => server.stop(true)),
        );

        return yield* Effect.flatMap(Effect.service(BridgeClient), (client) =>
          Effect.all([
            Effect.exit(client.CallAction({ action: "test.malformed" })),
            client.CallAction({ action: "test.ok" }),
          ]),
        ).pipe(Effect.provide(BridgeClient.layer(path)));
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    );

    expect(Exit.isFailure(malformed)).toBe(true);
    expect(next).toBe("done");
  });

  test("a call made while the bridge is away fails as never sent", async () => {
    const { running, next, got } = await callAfterLosing((_, server) =>
      server.stop(true),
    );

    expect(running.message).not.toContain("SocketOpenError");
    expect(next.message).toContain("SocketOpenError");
    expect(got).toBe(1);
  });

  test("a call doesn't wait forever once the client stops reconnecting", async () => {
    const { next, got } = await callAfterLosing((socket) =>
      socket.write("null\n"),
    );

    expect(next.message).toContain("SocketOpenError");
    expect(got).toBe(1);
  });
});
