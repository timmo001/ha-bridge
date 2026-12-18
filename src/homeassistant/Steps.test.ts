import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Fiber, Layer, Predicate, Stream } from "effect";
import type { Action } from "@timmo001/effect-ha";
import type { StepResult } from "@timmo001/effect-ha-bridge";
import { HomeAssistant, type HomeAssistantService } from "./HomeAssistant.js";
import { Steps } from "./Steps.js";

const cover = {
  state: {
    entity_id: "cover.kitchen",
    state: "open",
    attributes: { current_position: 30 },
  },
  name: "Kitchen",
};

const positionOf = (action: Action) => {
  const position = action.data?.["position"];

  return Predicate.isNumber(position) ? position : undefined;
};

// A step reads the position and decides the next one before Home Assistant
// has applied it. An absolute set that overlaps that step must be sent
// afterwards, and the following step must not build on the value that set
// replaced.
describe("Steps.perform", () => {
  test("sends an absolute position after an in-flight step and forgets that step", async () => {
    const calls: Array<number> = [];
    let entitiesGate: Deferred.Deferred<void> | undefined;
    let releaseGate: Deferred.Deferred<void> | undefined;
    let setSent: Deferred.Deferred<void> | undefined;

    const homeAssistant = (): HomeAssistantService => ({
      getEntities: () =>
        Effect.gen(function* () {
          if (entitiesGate !== undefined && releaseGate !== undefined) {
            const entities = entitiesGate;
            const release = releaseGate;

            entitiesGate = undefined;
            releaseGate = undefined;
            yield* Deferred.succeed(entities, undefined);
            yield* Deferred.await(release);
          }

          return [cover];
        }),
      callAction: (action) =>
        Effect.gen(function* () {
          const position = positionOf(action);

          if (position !== undefined) {
            calls.push(position);
          }

          if (position === 0 && setSent !== undefined) {
            yield* Deferred.succeed(setSent, undefined);
          }

          return null;
        }),
      watchEntities: () => Stream.die("unused"),
      domainEntities: () => Effect.die("unused"),
      getConfig: Effect.die("unused"),
      cameraSnapshot: () => Effect.die("unused"),
      renderTemplate: () => Effect.die("unused"),
      watchTemplate: () => Stream.die("unused"),
      watchEvents: () => Stream.die("unused"),
      fireEvent: () => Effect.die("unused"),
      getHistory: () => Effect.die("unused"),
      getLogbook: () => Effect.die("unused"),
      watchLogbook: () => Stream.die("unused"),
      watchTrigger: () => Stream.die("unused"),
      testCondition: () => Effect.die("unused"),
      watchCondition: () => Stream.die("unused"),
      validateConfig: () => Effect.die("unused"),
      search: () => Effect.die("unused"),
      session: Effect.die("unused"),
      sessions: Stream.die("unused"),
      currentUser: Effect.die("unused"),
    });

    const service = homeAssistant();

    const positions = await Effect.runPromise(
      Effect.gen(function* () {
        entitiesGate = yield* Deferred.make<void>();
        releaseGate = yield* Deferred.make<void>();
        setSent = yield* Deferred.make<void>();
        const entities = entitiesGate;
        const release = releaseGate;
        const sent = setSent;
        const steps = yield* Steps;

        const stepping = yield* Effect.forkScoped(
          steps.step({
            target: { entity_id: "cover.kitchen" },
            setting: "cover.position",
            direction: "increase",
          }),
        );

        yield* Deferred.await(entities);

        const setting = yield* Effect.forkScoped(
          steps.perform(
            "cover.set_cover_position",
            service.callAction({
              action: "cover.set_cover_position",
              target: { entity_id: "cover.kitchen" },
              data: { position: 0 },
            }),
          ),
        );

        const sentDuringStep = yield* Deferred.await(sent).pipe(
          Effect.as(true),
          Effect.timeoutOrElse({
            duration: "100 millis",
            orElse: () => Effect.succeed(false),
          }),
        );

        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(stepping);
        yield* Fiber.join(setting);

        const again = yield* steps.step({
          target: { entity_id: "cover.kitchen" },
          setting: "cover.position",
          direction: "increase",
        });

        return { sentDuringStep, again };
      }).pipe(
        Effect.provide(
          Steps.layer.pipe(
            Layer.provide(Layer.succeed(HomeAssistant, service)),
          ),
        ),
        Effect.scoped,
      ),
    );

    expect(positions.sentDuringStep).toBe(false);
    expect(calls).toEqual([40, 0, 40]);
    expect(positions.again).toEqual([
      { entity_id: "cover.kitchen", value: 40 },
    ] satisfies ReadonlyArray<StepResult>);
  });
});
