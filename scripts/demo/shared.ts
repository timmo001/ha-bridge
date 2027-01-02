// What both the recording and its camera need.
import { Data, Effect, Schedule } from "effect";

export class DemoError extends Data.TaggedError("DemoError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export const attempt = <A>(what: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new DemoError({ message: `${what}: ${String(cause)}`, cause }),
  });

export const waitFor = <A, E, R>(
  what: string,
  seconds: number,
  check: Effect.Effect<A, E, R>,
) =>
  check.pipe(
    Effect.retry(Schedule.spaced("100 millis")),
    Effect.timeout(`${seconds} seconds`),
    Effect.mapError(
      (cause) =>
        new DemoError({
          message: `gave up after ${seconds} s: ${what}`,
          cause,
        }),
    ),
  );
