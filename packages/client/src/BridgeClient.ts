import { NodeSocket } from "@effect/platform-node-shared";
import { Context, Deferred, Effect, Layer, Predicate, Schedule } from "effect";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";
import type { FromServerEncoded } from "effect/rpc/RpcMessage";
import { SocketOpenError } from "effect/socket/Socket";
import { BridgeRpcs } from "./Rpcs.js";

// A stopping bridge interrupts the calls it's running and sends that as their
// exit. Left alone, it would interrupt the caller, which error handling doesn't
// catch. The caller's own interruptions never get here: the client has dropped
// the call by the time the bridge answers. The reply hasn't been decoded yet,
// and throwing here would end the client rather than fail the call.
const failStoppedCall = (response: FromServerEncoded): FromServerEncoded =>
  Predicate.isTagged(response, "Exit") &&
  Predicate.isTagged(response.exit, "Failure") &&
  Array.isArray(response.exit.cause) &&
  response.exit.cause.length > 0 &&
  response.exit.cause.every(Predicate.isTagged("Interrupt"))
    ? {
        // oxlint-disable-next-line anti-slop-effect/no-manual-tagged-construction -- Effect has no constructor for this message
        _tag: "ClientProtocolError",
        requestIds: [response.requestId],
        error: new RpcClientError({
          reason: new RpcClientDefect({
            message: "The bridge stopped before the call finished",
            cause: response.exit.cause,
          }),
        }),
      }
    : response;

// After losing the bridge, Effect's client fails every call until it has
// reconnected by itself, even once the bridge is back. A call made meanwhile
// waits for the next attempt instead, and fails unsent if the bridge is still
// away. The wait has a limit, as Effect stops trying after a reply it can't
// handle. A call already sent is never sent again, as it may have run.
const bridgeProtocol = Layer.effect(
  RpcClient.Protocol,
  Effect.gen(function* () {
    let lost = false;
    let attempt = Deferred.makeUnsafe<void>();

    const attempted = (failed: boolean) =>
      Effect.suspend(() => {
        const ended = attempt;

        lost = failed;
        attempt = Deferred.makeUnsafe<void>();

        return Effect.asVoid(Deferred.succeed(ended, undefined));
      });

    const protocol = yield* RpcClient.makeProtocolSocket({
      // The first ping goes out when the timeout is first checked, so with
      // the default timeout of one interval, a watch that hears nothing
      // for 5 seconds, such as a trigger that hasn't fired, can time out
      // before the pong arrives.
      pingInterval: "5 seconds",
      pingTimeout: "15 seconds",
      // Calls wait for these, so they don't back off.
      retryPolicy: Schedule.spaced("500 millis"),
    }).pipe(
      Effect.provideService(RpcClient.ConnectionHooks, {
        onConnect: attempted(false),
        onDisconnect: attempted(true),
      }),
    );

    return RpcClient.Protocol.of({
      ...protocol,
      run: (clientId, f) =>
        protocol.run(clientId, (response) => f(failStoppedCall(response))),
      send: (clientId, request, transferables) => {
        const send = Effect.suspend(() =>
          protocol.send(clientId, request, transferables),
        );

        // Effect still has the error from before the attempt here, which would
        // say the call may have run.
        const sendIfBack = Effect.suspend(() =>
          lost
            ? Effect.fail(
                new RpcClientError({
                  reason: new SocketOpenError({
                    kind: "Unknown",
                    cause: new Error("The bridge is away"),
                  }),
                }),
              )
            : send,
        );

        return Effect.suspend(() =>
          lost && Predicate.isTagged(request, "Request")
            ? Deferred.await(attempt).pipe(
                Effect.timeoutOption("2 seconds"),
                Effect.andThen(sendIfBack),
              )
            : send,
        );
      },
    });
  }),
);

/**
 * Service for calling the bridge's RPCs over its socket. Calls fail when the
 * bridge is unreachable or stops, instead of waiting for it to come back, so
 * watchers exit and their supervisor can restart them.
 */
export class BridgeClient extends Context.Service<
  BridgeClient,
  RpcClient.FromGroup<typeof BridgeRpcs, RpcClientError>
>()("BridgeClient") {
  // Calls fail when the bridge is unreachable or stops instead of waiting for
  // it to come back, so watchers exit and their supervisor restarts them, as
  // with Go Automate.
  static readonly layer = (socketPath: string) =>
    Layer.effect(BridgeClient, RpcClient.make(BridgeRpcs)).pipe(
      Layer.provide(bridgeProtocol),
      Layer.provide(RpcSerialization.layerNdjson),
      Layer.provide(NodeSocket.layerNet({ path: socketPath })),
    );
}
