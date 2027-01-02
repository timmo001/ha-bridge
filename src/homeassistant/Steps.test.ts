import { describe, expect, test } from "bun:test";
import {
  Deferred,
  type Duration,
  Effect,
  Fiber,
  Layer,
  Predicate,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import type { Action, EntityState } from "@timmo001/effect-ha";
import type { EntityUpdate, StepResult } from "@timmo001/effect-ha-bridge";
import { HomeAssistant, type HomeAssistantService } from "./HomeAssistant.js";
import { Steps } from "./Steps.js";
import { movingMemoryMillis, stepMemoryMillis } from "./stepValue.js";

type EntityContext = NonNullable<EntityState["context"]>;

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

const stubHomeAssistant = (
  overrides: Partial<HomeAssistantService> = {},
): HomeAssistantService => ({
  getEntities: () => Effect.succeed([cover]),
  callAction: () => Effect.succeed(null),
  callActionInContext: (action) =>
    Effect.map(
      (overrides.callAction ?? (() => Effect.succeed(null)))(action),
      (response) => ({ response, contextId: undefined }),
    ),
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
  ...overrides,
});

// What the cover reports before each step up by 10, and the position each of
// them sets. The steps' own contexts are step-1, step-2 and so on.
const stepUpAfter = async (
  reports: ReadonlyArray<{
    readonly position: number;
    readonly state?: string;
    readonly context: EntityContext;
    readonly after?: Duration.Input;
    readonly step?: number;
  }>,
) => {
  const sent: Array<number | undefined> = [];
  let reported: EntityUpdate = cover;

  const service = stubHomeAssistant({
    getEntities: () => Effect.succeed([reported]),
    callActionInContext: (action) =>
      Effect.sync(() => {
        sent.push(positionOf(action));

        return { response: null, contextId: `step-${sent.length}` };
      }),
  });

  await Effect.runPromise(
    Effect.gen(function* () {
      const steps = yield* Steps;

      for (const {
        position,
        state = "open",
        context,
        after,
        step,
      } of reports) {
        if (after !== undefined) {
          yield* TestClock.adjust(after);
        }

        reported = {
          ...cover,
          state: {
            ...cover.state,
            state,
            attributes: { current_position: position },
            context,
          },
        };

        const request =
          step === undefined
            ? {
                target: { entity_id: "cover.kitchen" },
                setting: "cover.position" as const,
                direction: "increase" as const,
              }
            : {
                target: { entity_id: "cover.kitchen" },
                setting: "cover.position" as const,
                direction: "increase" as const,
                step,
              };

        yield* steps.step(request);
      }
    }).pipe(
      Effect.provide(
        Steps.layer.pipe(Layer.provide(Layer.succeed(HomeAssistant, service))),
      ),
      Effect.provide(TestClock.layer()),
    ),
  );

  return sent;
};

describe("Steps.step", () => {
  const before = { id: "before", parent_id: null, user_id: null };
  const scene = { id: "scene", parent_id: null, user_id: "user" };

  const step = (count: number) => ({
    id: `step-${count}`,
    parent_id: null,
    user_id: "user",
  });

  // Home Assistant gives reports a context of their own, with no user or
  // parent, once the step's is 5 seconds old.
  const unattributed = (id: string) => ({ id, parent_id: null, user_id: null });

  test("counts from what a scene set just after a step", async () => {
    expect(
      await stepUpAfter([
        { position: 30, context: before },
        { position: 80, context: scene },
      ]),
    ).toEqual([40, 90]);
  });

  test("counts from a scene still passing the step's own values", async () => {
    expect(
      await stepUpAfter([
        { position: 30, context: before },
        { position: 36, state: "opening", context: scene },
      ]),
    ).toEqual([40, 46]);
  });

  test("adds up quick steps before and while the cover reports them", async () => {
    expect(
      await stepUpAfter([
        { position: 30, context: before },
        { position: 30, context: before },
        { position: 34, state: "opening", context: step(1) },
        { position: 38, state: "opening", context: step(2) },
      ]),
    ).toEqual([40, 50, 60, 70]);
  });

  test("adds up steps while a slow cover reports without their context", async () => {
    expect(
      await stepUpAfter([
        { position: 30, context: before },
        { position: 33, state: "opening", context: unattributed("a") },
        { position: 45, state: "opening", context: unattributed("b") },
      ]),
    ).toEqual([40, 50, 60]);
  });

  test("counts from a value off the steps' way that nobody is named for", async () => {
    expect(
      await stepUpAfter([
        { position: 30, context: before },
        { position: 80, context: unattributed("a") },
      ]),
    ).toEqual([40, 90]);
  });

  test("keeps chaining when a report's parent context is one of the steps", async () => {
    expect(
      await stepUpAfter([
        { position: 30, context: before },
        {
          position: 35,
          state: "opening",
          context: { id: "child", parent_id: "step-1", user_id: "user" },
        },
      ]),
    ).toEqual([40, 50]);
  });

  test("counts from a report whose parent context belongs to another call", async () => {
    expect(
      await stepUpAfter([
        { position: 30, context: before },
        {
          position: 35,
          state: "opening",
          context: { id: "child", parent_id: "automation-1", user_id: null },
        },
      ]),
    ).toEqual([40, 45]);
  });

  test("expires step memory at 5 seconds when idle and 60 seconds while moving", async () => {
    expect(
      await stepUpAfter([
        { position: 30, context: before },
        { position: 30, context: before, after: stepMemoryMillis - 1 },
      ]),
    ).toEqual([40, 50]);

    expect(
      await stepUpAfter([
        { position: 30, context: before },
        { position: 30, context: before, after: stepMemoryMillis },
      ]),
    ).toEqual([40, 40]);

    expect(
      await stepUpAfter([
        { position: 30, context: before },
        {
          position: 35,
          state: "opening",
          context: unattributed("a"),
          after: movingMemoryMillis - 1,
        },
      ]),
    ).toEqual([40, 50]);

    expect(
      await stepUpAfter([
        { position: 30, context: before },
        {
          position: 35,
          state: "opening",
          context: unattributed("a"),
          after: movingMemoryMillis,
        },
      ]),
    ).toEqual([40, 45]);
  });

  test("drops expired path and contexts even when the cover rests at the previous target", async () => {
    expect(
      await stepUpAfter([
        { position: 0, context: before, step: 50 },
        { position: 50, context: step(1), after: "1 hour" },
        { position: 10, context: unattributed("wall"), after: "1 second" },
      ]),
    ).toEqual([50, 60, 20]);

    expect(
      await stepUpAfter([
        { position: 0, context: before, step: 50 },
        { position: 50, context: step(1), after: "1 hour" },
        {
          position: 55,
          context: { id: "child-of-1", parent_id: "step-1", user_id: null },
          after: "1 second",
        },
      ]),
    ).toEqual([50, 60, 65]);

    expect(
      await stepUpAfter([
        { position: 0, context: before, step: 50 },
        { position: 50, context: unattributed("rest"), after: "1 hour" },
        { position: 55, context: step(1), after: "1 second" },
      ]),
    ).toEqual([50, 60, 65]);
  });
});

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

    const service = stubHomeAssistant({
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
    });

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

  test("doesn't block cancelling an unstepped action or running other domains", async () => {
    const service = stubHomeAssistant();

    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const steps = yield* Steps;
        const scriptStarted = yield* Deferred.make<void>();
        const releaseScript = yield* Deferred.make<void>();

        const runningScript = yield* Effect.forkScoped(
          steps.perform(
            "script.bedtime",
            Deferred.succeed(scriptStarted, undefined).pipe(
              Effect.andThen(Deferred.await(releaseScript)),
            ),
          ),
        );

        yield* Deferred.await(scriptStarted);

        const stepped = yield* steps
          .step({
            target: { entity_id: "cover.kitchen" },
            setting: "cover.position",
            direction: "increase",
          })
          .pipe(
            Effect.timeoutOrElse({
              duration: "1 second",
              orElse: () =>
                Effect.succeed([] satisfies ReadonlyArray<StepResult>),
            }),
          );

        const cancelled = yield* steps
          .perform(
            "script.turn_off",
            Deferred.succeed(releaseScript, undefined),
          )
          .pipe(
            Effect.as(true),
            Effect.timeoutOrElse({
              duration: "1 second",
              orElse: () => Effect.succeed(false),
            }),
          );

        // Never released if the cancel was held up, so joining would hang.
        if (cancelled) {
          yield* Fiber.join(runningScript);
        }

        return { cancelled, stepped };
      }).pipe(
        Effect.provide(
          Steps.layer.pipe(
            Layer.provide(Layer.succeed(HomeAssistant, service)),
          ),
        ),
        Effect.scoped,
      ),
    );

    expect(outcome.cancelled).toBe(true);
    expect(outcome.stepped).toEqual([
      { entity_id: "cover.kitchen", value: 40 },
    ] satisfies ReadonlyArray<StepResult>);
  });

  test("doesn't block one stepped domain while another stepped domain is in flight", async () => {
    const service = stubHomeAssistant();

    const stepped = await Effect.runPromise(
      Effect.gen(function* () {
        const steps = yield* Steps;
        const mediaStarted = yield* Deferred.make<void>();
        const releaseMedia = yield* Deferred.make<void>();

        const playingMedia = yield* Effect.forkScoped(
          steps.perform(
            "media_player.play_media",
            Deferred.succeed(mediaStarted, undefined).pipe(
              Effect.andThen(Deferred.await(releaseMedia)),
            ),
          ),
        );

        yield* Deferred.await(mediaStarted);

        const coverStep = yield* steps
          .step({
            target: { entity_id: "cover.kitchen" },
            setting: "cover.position",
            direction: "increase",
          })
          .pipe(
            Effect.timeoutOrElse({
              duration: "1 second",
              orElse: () =>
                Effect.succeed([] satisfies ReadonlyArray<StepResult>),
            }),
          );

        yield* Deferred.succeed(releaseMedia, undefined);
        yield* Fiber.join(playingMedia);

        return coverStep;
      }).pipe(
        Effect.provide(
          Steps.layer.pipe(
            Layer.provide(Layer.succeed(HomeAssistant, service)),
          ),
        ),
        Effect.scoped,
      ),
    );

    expect(stepped).toEqual([
      { entity_id: "cover.kitchen", value: 40 },
    ] satisfies ReadonlyArray<StepResult>);
  });
});
