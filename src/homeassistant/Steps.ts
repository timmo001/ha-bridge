import { Clock, Context, Effect, Layer, Semaphore } from "effect";
import type { HomeAssistantError } from "@timmo001/effect-ha";
import {
  type StepRequest,
  type StepResult,
  TargetError,
} from "@timmo001/effect-ha-bridge";
import { HomeAssistant } from "./HomeAssistant.js";
import {
  nextValue,
  type Remembered,
  startValue,
  stepSpecs,
} from "./stepValue.js";

export interface StepsService {
  readonly step: (
    request: StepRequest,
  ) => Effect.Effect<
    ReadonlyArray<StepResult>,
    HomeAssistantError | TargetError
  >;
  // Drops what earlier steps set in the action's domain, then runs `call`.
  // Neither happens while a step in the same domain is in flight: that step
  // already chose its value, and sending it afterwards would undo this action
  // and be remembered. Unstepped domains run without locking.
  readonly perform: <A, E, R>(
    action: string,
    call: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
}

// Entities that can't report a value right now are skipped, so one offline
// light doesn't stop the rest of an area.
const offline = new Set(["unavailable", "unknown"]);

const domainOf = (name: string) => name.split(".")[0] ?? "";

const steppedDomains = Array.from(
  new Set(Object.keys(stepSpecs).map(domainOf)),
);

const memoryKey = (setting: string, entityId: string) =>
  `${setting} ${entityId}`;

// Raises and lowers numbers Home Assistant has no step action for, from the
// current value and the set action.
export class Steps extends Context.Service<Steps, StepsService>()("Steps") {
  static readonly layer = Layer.effect(
    Steps,
    Effect.gen(function* () {
      const homeAssistant = yield* HomeAssistant;
      const remembered = new Map<string, Remembered>();

      // One step or other action at a time per stepped domain. A step chooses
      // its value before Home Assistant answers, so an absolute set in that
      // domain has to wait for that send and then drop it; otherwise the step
      // is applied last and remembered. Unstepped domains never lock, so a
      // long-running script, backup or update can't stall unrelated actions or
      // its own cancellation.
      const locks = new Map(
        yield* Effect.forEach(steppedDomains, (domain) =>
          Effect.map(Semaphore.make(1), (lock) => [domain, lock] as const),
        ),
      );

      const temperatureStep = homeAssistant.getConfig.pipe(
        Effect.map(({ unit_system }) =>
          unit_system["temperature"] === "°F" ? 1 : 0.5,
        ),
      );

      const step = Effect.fn("Steps.step")(function* (request: StepRequest) {
        const spec = stepSpecs[request.setting];
        const domain = domainOf(request.setting);
        const lock = locks.get(domain);

        const run = Effect.gen(function* () {
          const updates = yield* homeAssistant.getEntities({
            target: request.target,
            domain,
          });

          const states = updates
            .map(({ state }) => state)
            .filter((state) => !offline.has(state.state));

          if (states.length === 0) {
            return yield* new TargetError({
              message:
                updates.length === 0
                  ? `The target matches no ${domain} entity`
                  : `Every ${domain} entity the target matches is unavailable`,
            });
          }

          const now = yield* Clock.currentTimeMillis;

          const planned = [];

          for (const state of states) {
            const key = memoryKey(request.setting, state.entity_id);

            const start = startValue(
              spec.current(state),
              remembered.get(key),
              now,
              spec.moving(state),
            );

            if (start === undefined) {
              return yield* new TargetError({
                message: `${state.entity_id} has no ${spec.label}`,
              });
            }

            const size =
              request.step ??
              spec.ownStep(state) ??
              (spec.defaultStep === "temperature"
                ? yield* temperatureStep
                : spec.defaultStep);

            planned.push({
              key,
              entity_id: state.entity_id,
              value: nextValue({
                start,
                step: size,
                direction: request.direction,
                range: spec.range(state),
                whole: spec.whole,
              }),
            });
          }

          return yield* Effect.forEach(
            planned,
            ({ key, entity_id, value }) =>
              homeAssistant.callAction(spec.toAction(entity_id, value)).pipe(
                Effect.andThen(Clock.currentTimeMillis),
                Effect.map((at) => {
                  remembered.set(key, { value, at });

                  return { entity_id, value } satisfies StepResult;
                }),
              ),
            { concurrency: "unbounded" },
          );
        });

        return yield* lock === undefined
          ? run
          : Semaphore.withPermit(lock)(run);
      });

      const clearMemory = (domain: string) =>
        Effect.sync(() => {
          for (const key of remembered.keys()) {
            if (key.startsWith(`${domain}.`)) {
              remembered.delete(key);
            }
          }
        });

      const perform = <A, E, R>(
        action: string,
        call: Effect.Effect<A, E, R>,
      ) => {
        const domain = domainOf(action);
        const lock = locks.get(domain);

        return lock === undefined
          ? call
          : clearMemory(domain).pipe(
              Effect.andThen(call),
              Semaphore.withPermit(lock),
            );
      };

      return Steps.of({ step, perform });
    }),
  );
}
