import { NodeSocket } from "@effect/platform-node-shared";
import { Context, Effect, Layer, Predicate } from "effect";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";
import type { FromServerEncoded } from "effect/rpc/RpcMessage";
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

const stoppedCallsFail = Layer.effect(
  RpcClient.Protocol,
  Effect.map(Effect.service(RpcClient.Protocol), (protocol) =>
    RpcClient.Protocol.of({
      ...protocol,
      run: (clientId, f) =>
        protocol.run(clientId, (response) => f(failStoppedCall(response))),
    }),
  ),
);

export class BridgeClient extends Context.Service<
  BridgeClient,
  RpcClient.FromGroup<typeof BridgeRpcs, RpcClientError>
>()("BridgeClient") {
  // Calls fail when the bridge is unreachable or stops instead of waiting for
  // it, so watchers exit and their supervisor restarts them, as with Go
  // Automate.
  static readonly layer = (socketPath: string) =>
    Layer.effect(BridgeClient, RpcClient.make(BridgeRpcs)).pipe(
      Layer.provide(stoppedCallsFail),
      Layer.provide(
        // The first ping goes out when the timeout is first checked, so with
        // the default timeout of one interval, a watch that hears nothing
        // for 5 seconds, such as a trigger that hasn't fired, can time out
        // before the pong arrives.
        RpcClient.layerProtocolSocket({
          pingInterval: "5 seconds",
          pingTimeout: "15 seconds",
        }),
      ),
      Layer.provide(RpcSerialization.layerNdjson),
      Layer.provide(NodeSocket.layerNet({ path: socketPath })),
    );
}
