/**
 * Callers and an agent use the real bridge at once while Home Assistant takes
 * its time and the bridge comes and goes.
 */
import {
  assert,
  choice,
  type Choice,
  expect,
  host,
  test,
} from "@anomaly/tear/mbt";
import { type Act, BridgeApp, namesDown, type Snapshot } from "./bridge.js";
import { doings, movable, nestings } from "./homeAssistant.js";

const bridge = host<BridgeApp, Act, null, Snapshot>({
  open: () => BridgeApp.open(),
  act: (app, act) => {
    app.act(act);

    return null;
  },
  settle: (app) => app.settle(),
  observe: (app) => app.snapshot(),
  close: (app) => app.close(),
});

// Each one runs the CLI a few times, which takes most of a run.
const agentCallsPerTrial = 2;

const vias = ["direct", "turn-on", "own-name", "generic"] as const;

const agentActs = doings.flatMap((doing) =>
  vias.flatMap((via) =>
    nestings.map((nesting): Act => ({ op: "agent", doing, via, nesting })),
  ),
);

const moves = movable.flatMap((entity): ReadonlyArray<Act> => [
  { op: "step", entity, up: true },
  { op: "step", entity, up: false },
  { op: "set", entity, value: 0 },
  { op: "set", entity, value: 80 },
]);

const domainOf = (action: string) => action.split(".", 1)[0];

export default test<Act, undefined, { bridge: typeof bridge }>({
  id: "bridge-actions",
  maxSteps: 12,
  concurrency: 3,
  hosts: { bridge },
  choices(w): Choice<Act>[] {
    const { up, running, calls } = w.snapshots.bridge;

    const agent =
      calls.filter(({ from }) => from === "agent").length < agentCallsPerTrial
        ? [
            ...agentActs.map((act) => choice(act)),
            choice<Act>({ op: "long", from: "agent" }, 20),
          ]
        : [];

    const notify = choice<Act>({ op: "notify", reply: "sent" }, 20);

    if (!up) return [choice<Act>({ op: "start" }, 120), notify, ...agent];

    return [
      ...moves.map((act) => choice(act, 20)),
      ...running.map(({ id }) =>
        choice<Act>({ op: "finish", running: id }, 80),
      ),
      notify,
      choice<Act>({ op: "notify", reply: "refused" }, 10),
      choice<Act>({ op: "notify", reply: "garbled" }, 10),
      choice<Act>({ op: "long", from: "client" }, 10),
      choice<Act>({ op: "stop" }, 10),
      choice<Act>({ op: "cut" }, 10),
      ...agent,
    ];
  },
  act(w, action) {
    w.hosts.bridge.send(action);
  },
  check(w) {
    const {
      up,
      clientLost,
      newClientLost,
      running,
      calls,
      takenDownBy,
      values,
      expected,
    } = w.snapshots.bridge;

    expect(takenDownBy, "asks-before-home-assistant-goes-down").toEqual([]);
    assert(newClientLost === null, "new-client-works", newClientLost ?? "");
    assert(clientLost === null, "client-still-works", clientLost ?? "");

    for (const call of calls) {
      const { act, from, state, message, asked, resources, readable } = call;
      const what = `${from} ${JSON.stringify(act)}: ${message}`;

      // A reply that isn't valid may end its own call any way but that.
      assert(
        state !== "interrupted" &&
          (state !== "died" ||
            (act.op === "notify" && act.reply === "garbled")),
        "fails-cleanly",
        `${what} (${state})`,
      );

      assert(up || state !== "waiting", "none-left-waiting", what);

      const named = resources.join(", ");
      const down = resources.some(namesDown);
      const unsure = resources.some((name) => name.endsWith(" unchecked"));

      if (act.op === "agent" && resources.length > 0) {
        const lights = act.doing === "lights";

        assert(
          lights || down || unsure,
          "never-a-lesser-name",
          `${what} asked for ${named}`,
        );

        // `unchecked` is for what can't be read.
        assert(
          !readable || (!unsure && down !== lights),
          "named-for-what-it-does",
          `${what} asked for ${named}`,
        );
      }

      if (act.op !== "notify" && act.op !== "long") continue;

      assert(asked <= 1 && (state !== "ok" || asked === 1), "runs-once", what);

      if (from === "client" && message.includes("SocketOpenError")) {
        assert(asked === 0, "never-asked-if-not-reached", what);
      }

      if (from === "agent" && state === "failed" && asked === 1) {
        assert(
          message.includes("may or may not have run"),
          "says-it-may-have-run",
          what,
        );
      }
    }

    // Only an action in the same domain can wait for another to finish.
    const waiting = calls.filter(({ state }) => state === "waiting");

    for (const { act, from } of waiting) {
      const domain =
        act.op === "step" || act.op === "set"
          ? domainOf(act.entity)
          : act.op === "long"
            ? "script"
            : undefined;

      assert(
        running.some(({ action }) => domainOf(action) === domain),
        "never-blocked",
        `${from} ${JSON.stringify(act)} waits for another domain`,
      );
    }

    expect(
      running.filter(({ action }) => action === "script.long").length,
      "long-scripts-overlap",
    ).toEqual(waiting.filter(({ act }) => act.op === "long").length);

    if (expected !== null) expect(values, "never-undone").toEqual(expected);
  },
});
