/**
 * An OpenCode for the model test: it loads the plugin as OpenCode does and
 * runs its `call_action`, asking `decide` for each permission.
 */
import { Tool } from "@opencode/schema/tool";
import { Cause, Effect, Exit, Predicate, Schema } from "effect";
import plugin from "../index";

export type Decide = (resources: ReadonlyArray<string>) => boolean;

export const Outcome = Schema.Struct({
  state: Schema.Literals(["ok", "refused", "failed", "died"]),
  message: Schema.String,
});

export type Outcome = typeof Outcome.Type;

export type ActionInput = Readonly<Record<string, Schema.Json>>;

const Call = Schema.Struct({
  sessionID: Schema.String,
  agent: Schema.String,
  messageID: Schema.String,
  id: Schema.String,
});

type Call = typeof Call.Type;

// A schema can only check that a value is a function, not what it takes or
// returns.
const func = <F>() =>
  Schema.declare((value): value is F => Predicate.isFunction(value));

const Registered = Schema.Struct({
  name: Schema.String,
  execute:
    func<
      (input: ActionInput, call: Call) => Effect.Effect<unknown, Tool.Error>
    >(),
});

type Registered = typeof Registered.Type;

type Change = (draft: {
  readonly namespace: () => void;
  readonly add: (tool: Registered) => void;
}) => void;

/** The parts of OpenCode's plugin context the plugin uses. */
const Context = Schema.Struct({
  session: Schema.Struct({
    get: func<
      () => Effect.Effect<{
        readonly location: { readonly directory: string };
      }>
    >(),
  }),
  permission: Schema.Struct({
    assert:
      func<
        (request: {
          readonly sessionID: string;
          readonly resources: ReadonlyArray<string>;
        }) => Effect.Effect<void, Tool.Error>
      >(),
  }),
  tool: Schema.Struct({
    transform: func<(change: Change) => Effect.Effect<void>>(),
  }),
});

type Context = typeof Context.Type;

const refusal = "The user's rules refuse this";

export const loadPlugin = async () => {
  const tools = new Map<string, Registered>();
  const deciders = new Map<string, Decide>();

  const context: Context = {
    session: {
      get: () => Effect.succeed({ location: { directory: process.cwd() } }),
    },
    permission: {
      assert: ({ sessionID, resources }) =>
        deciders.get(sessionID)?.(resources) === true
          ? Effect.void
          : Effect.fail(new Tool.Error({ message: refusal })),
    },
    tool: {
      transform: (change) =>
        Effect.sync(() => {
          change({
            namespace: () => undefined,
            add: (tool) => tools.set(tool.name, tool),
          });
        }),
    },
  };

  const load = plugin.effect as unknown as (
    context: Context,
  ) => Effect.Effect<void>;

  await Effect.runPromise(load(context));

  const callAction = tools.get("call_action");

  if (callAction === undefined) {
    throw new Error("The plugin registered no call_action");
  }

  let calls = 0;

  return async (input: ActionInput, decide: Decide): Promise<Outcome> => {
    calls += 1;

    const id = `call-${calls}`;

    deciders.set(id, decide);

    const exit = await Effect.runPromiseExit(
      callAction.execute(input, {
        sessionID: id,
        agent: "build",
        messageID: id,
        id,
      }),
    );

    deciders.delete(id);

    if (Exit.isSuccess(exit)) return { state: "ok", message: "" };

    const error = Cause.squash(exit.cause);

    if (!(error instanceof Tool.Error)) {
      return { state: "died", message: Cause.pretty(exit.cause) };
    }

    return {
      state: error.message === refusal ? "refused" : "failed",
      message: error.message,
    };
  };
};
