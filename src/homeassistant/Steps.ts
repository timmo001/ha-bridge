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
  setElsewhere,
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

      // One step or other action at a time in each domain that has steps, for
      // the reason on `perform`. Other domains take no lock, so an action that
      // runs for minutes, such as a script, holds up nothing else.
      const locks = new Map(
        yield* Effect.forEach(
          new Set(Object.keys(stepSpecs).map(domainOf)),
          (domain) =>
            Effect.map(Semaphore.make(1), (lock) => [domain, lock] as const),
        ),
      );

      const withLock =
        (name: string) =>
        <A, E, R>(effect: Effect.Effect<A, E, R>) => {
          const lock = locks.get(domainOf(name));

          return lock === undefined
            ? effect
            : Semaphore.withPermit(lock)(effect);
        };

      const lockSetting = <A, E, R>(
        effect: Effect.Effect<A, E, R>,
        request: StepRequest,
      ) => withLock(request.setting)(effect);

      const temperatureStep = homeAssistant.getConfig.pipe(
        Effect.map(({ unit_system }) =>
          unit_system["temperature"] === "°F" ? 1 : 0.5,
        ),
      );

      const step = Effect.fn("Steps.step")(function* (request: StepRequest) {
        const spec = stepSpecs[request.setting];
        const [domain = ""] = request.setting.split(".");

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

          const reported = spec.current(state);
          const last = remembered.get(key);

          const earlier =
            last === undefined || setElsewhere(state, reported, last)
              ? undefined
              : last;

          const start = startValue(reported, earlier, now, spec.moving(state));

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

          const value = nextValue({
            start,
            step: size,
            direction: request.direction,
            range: spec.range(state),
            whole: spec.whole,
          });

          // Only steps that built on each other share a path.
          const chain = start === earlier?.value ? earlier : undefined;
          const passed = [start, value, reported ?? start];

          planned.push({
            key,
            entity_id: state.entity_id,
            value,
            contexts: chain?.contexts ?? new Set<string>(),
            before: state.context?.id,
            path: {
              min: Math.min(...passed, chain?.path.min ?? start),
              max: Math.max(...passed, chain?.path.max ?? start),
            },
          });
        }

        return yield* Effect.forEach(
          planned,
          ({ key, entity_id, value, contexts, before, path }) =>
            Effect.gen(function* () {
              const { contextId } = yield* homeAssistant.callActionInContext(
                spec.toAction(entity_id, value),
              );

              remembered.set(key, {
                value,
                at: yield* Clock.currentTimeMillis,
                path,
                contexts:
                  contextId === undefined
                    ? contexts
                    : new Set([...contexts, contextId]),
                before,
              });

              return { entity_id, value } satisfies StepResult;
            }),
          { concurrency: "unbounded" },
        );
      }, lockSetting);

      const clearMemory = (action: string) =>
        Effect.sync(() => {
          const [domain = ""] = action.split(".");

          for (const key of remembered.keys()) {
            if (key.startsWith(`${domain}.`)) {
              remembered.delete(key);
            }
          }
        });

      const perform = <A, E, R>(action: string, call: Effect.Effect<A, E, R>) =>
        clearMemory(action).pipe(Effect.andThen(call), withLock(action));

      return Steps.of({ step, perform });
    }),
  );
}
