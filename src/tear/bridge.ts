/**
 * The real bridge, client, CLI and OpenCode plugin for the model test, around
 * a stand-in Home Assistant. Nothing here reaches the live bridge, its config
 * or its Home Assistant: the socket and every directory are temporary ones.
 */
import {
  createConnection,
  createServer,
  type Server,
  type Socket,
} from "node:net";
// oxlint-disable-next-line timmo-effect/prefer-platform-services -- the last of it is removed as the process exits, which can't wait
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BunServices, BunSocket } from "@effect/platform-bun";
import {
  Cause,
  Effect,
  Exit,
  Fiber,
  Layer,
  ManagedRuntime,
  Redacted,
  References,
  Schema,
} from "effect";
import { BridgeClient } from "@timmo001/effect-ha-bridge";
import {
  type Decide,
  loadPlugin,
} from "../../packages/opencode/src/tear/openCode.js";
import { serve } from "../bridge/Server.js";
import { BridgeConfig } from "../config/Config.js";
import {
  actionFor,
  doings,
  HomeAssistantStandIn,
  movable,
  nestings,
  scriptEntity,
  scriptId,
  type Step,
} from "./homeAssistant.js";

const root = mkdtempSync(join(tmpdir(), "ha-bridge-tear-"));

process.on("exit", () => rmSync(root, { recursive: true, force: true }));

// The plugin runs `ha-bridge` from the PATH, which finds its socket and config
// through these.
process.env["HA_BRIDGE_SOCK"] = join(root, "none.sock");

process.env["XDG_CONFIG_HOME"] = join(root, "config");

process.env["XDG_RUNTIME_DIR"] = root;

process.env["PATH"] = `${join(root, "bin")}:${process.env["PATH"] ?? ""}`;

delete process.env["SUPERVISOR_TOKEN"];

// As `bun run build` does.
const cliBuilt = Bun.build({
  entrypoints: [fileURLToPath(new URL("../index.ts", import.meta.url))],
  compile: {
    outfile: join(root, "bin", "ha-bridge"),
    autoloadDotenv: false,
    autoloadBunfig: false,
  },
  minify: {
    whitespace: true,
    syntax: true,
    identifiers: true,
    keepNames: true,
  },
  bytecode: true,
  format: "esm",
});

// One plugin for every trial: it reads the manifest once, as in OpenCode.
let plugin: ReturnType<typeof loadPlugin> | undefined;

export const Via = Schema.Literals([
  "direct",
  "turn-on",
  "own-name",
  "generic",
]);

export type Via = typeof Via.Type;

const Movable = Schema.Literals(movable);

type Movable = typeof Movable.Type;

const From = Schema.Literals(["client", "agent"]);

export const Act = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("step"),
    entity: Movable,
    up: Schema.Boolean,
  }),
  Schema.Struct({
    op: Schema.Literal("set"),
    entity: Movable,
    value: Schema.Finite,
  }),
  Schema.Struct({
    op: Schema.Literal("notify"),
    reply: Schema.Literals(["sent", "refused", "garbled"]),
  }),
  Schema.Struct({ op: Schema.Literal("long"), from: From }),
  Schema.Struct({
    op: Schema.Literal("agent"),
    doing: Schema.Literals(doings),
    via: Via,
    nesting: Schema.Literals(nestings),
  }),
  Schema.Struct({ op: Schema.Literal("finish"), running: Schema.Finite }),
  Schema.Struct({ op: Schema.Literals(["stop", "cut", "start"]) }),
]);

export type Act = typeof Act.Type;

type Move = Extract<Act, { op: "step" | "set" }>;

const callFields = {
  act: Act,
  from: From,
  state: Schema.Literals([
    "waiting",
    "ok",
    "refused",
    "failed",
    "interrupted",
    "died",
  ]),
  message: Schema.String,
  /** What an agent's call asked permission for. */
  resources: Schema.Array(Schema.String),
  /** Whether everything naming it reads could be read. */
  readable: Schema.Boolean,
};

// A call as it fills in. A snapshot holds a copy that can't change.
const Call = Schema.Struct({
  ...callFields,
  state: Schema.mutableKey(callFields.state),
  message: Schema.mutableKey(callFields.message),
  resources: Schema.mutableKey(callFields.resources),
  readable: Schema.mutableKey(callFields.readable),
});

type Call = typeof Call.Type;

const Values = Schema.Record(Movable, Schema.Finite);

export const Snapshot = Schema.Struct({
  up: Schema.Boolean,
  /** Why the client got no answer while the bridge was up. */
  clientLost: Schema.NullOr(Schema.String),
  /** Why a new client got no answer from a bridge that had just started. */
  newClientLost: Schema.NullOr(Schema.String),
  running: Schema.Array(
    Schema.Struct({ id: Schema.Finite, action: Schema.String }),
  ),
  calls: Schema.Array(Schema.Struct({ ...callFields, asked: Schema.Finite })),
  takenDownBy: Schema.Array(Schema.String),
  values: Values,
  /** What the moves add up to in the order sent, once none are waiting. */
  expected: Schema.NullOr(Values),
});

export type Snapshot = typeof Snapshot.Type;

const clamp = (value: number) => Math.min(100, Math.max(0, value));

const notifyActions = {
  sent: "notify.phone",
  refused: "notify.broken_phone",
  garbled: "notify.garbled_phone",
};

const isMove = (act: Act): act is Move => act.op === "step" || act.op === "set";

/** Whether a permission says the call takes Home Assistant down. */
export const namesDown = (resource: string) =>
  resource.endsWith(" takes-home-assistant-down") ||
  // Its name alone says it.
  resource === "ha-bridge_call_action homeassistant.restart";

const agentInput = (act: Extract<Act, { op: "agent" }>): Step => {
  const { doing, nesting } = act;

  switch (act.via) {
    case "direct":
      return actionFor[doing];
    case "turn-on":
      return {
        action: "script.turn_on",
        target: { entity_id: scriptEntity(doing, nesting) },
      };
    case "generic":
      return {
        action: "homeassistant.turn_on",
        target: { entity_id: [scriptEntity(doing, nesting)] },
      };
    case "own-name":
      return { action: `script.${scriptId(doing, nesting)}` };
  }
};

/**
 * Passes the bridge's socket on, so the test can cut it as a crash would, and
 * take the cause out of a failure reply.
 */
class Wire {
  private readonly sockets = new Set<Socket>();

  private constructor(private readonly server: Server) {}

  static listen(path: string, bridge: string) {
    return new Promise<Wire>((resolve, reject) => {
      const server = createServer((client) => wire.connect(client, bridge));
      const wire = new Wire(server);

      server.once("error", reject);
      server.listen(path, () => resolve(wire));
    });
  }

  private connect(client: Socket, path: string) {
    const bridge = createConnection(path);
    let rest = "";

    for (const socket of [client, bridge]) {
      this.sockets.add(socket);
      socket.on("error", () => socket.destroy());
      socket.on("close", () => this.sockets.delete(socket));
    }

    client.pipe(bridge);

    bridge.setEncoding("utf8").on("data", (chunk: string) => {
      const lines = (rest + chunk).split("\n");

      rest = lines.pop() ?? "";

      for (const line of lines) {
        client.write(
          `${line.includes("garbled_phone") ? line.replace(/"cause":\[.*\]/, '"note":""') : line}\n`,
        );
      }
    });

    bridge.on("close", () => client.end());
    client.on("close", () => bridge.destroy());
  }

  /** Waits for every connection to end by itself unless `cut`. */
  async close(cut: boolean) {
    const closed = new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });

    if (cut) for (const socket of this.sockets) socket.destroy();

    await closed;
  }
}

const until = async (done: () => boolean, millis: number) => {
  const end = performance.now() + millis;

  while (!done() && performance.now() < end) await Bun.sleep(1);

  return done();
};

/** Far longer than a caller in this process needs, so only a stuck one gets here. */
const patience = 5_000;

/** The same for an agent's call, which runs the CLI a few times. */
const agentPatience = 20_000;

/** How long the plugin gives each read before it names a call `unchecked`. */
const readTimeout = 5_000;

const quiet = Layer.succeed(References.MinimumLogLevel, "None");

export class BridgeApp {
  private readonly homeAssistant = new HomeAssistantStandIn();

  private readonly directory = mkdtempSync(join(root, "trial-"));

  private readonly socket = join(this.directory, "wire.sock");

  private readonly calls: Array<Call> = [];

  /** One for every restart, as in an app that keeps its client. */
  private readonly client = this.newClient();

  private bridge:
    | { readonly fiber: Fiber.Fiber<unknown, unknown>; readonly wire: Wire }
    | undefined;

  private changing: Promise<void> = Promise.resolve();

  private clientLost: string | null = null;

  private newClientLost: string | null = null;

  /** Whether the bridge was away at any point, so reads could have failed. */
  private outages = 0;

  /** Whether it's away or about to be. */
  private away = true;

  private from: Readonly<Record<Movable, number>> | null = {
    ...this.homeAssistant.values,
  };

  private moves: Array<{ readonly act: Move; readonly call: Call }> = [];

  static async open() {
    const app = new BridgeApp();

    await cliBuilt;
    await app.start();
    process.env["HA_BRIDGE_SOCK"] = app.socket;
    plugin ??= loadPlugin();
    await plugin;

    return app;
  }

  /** Starts an action without waiting for it, as callers don't for each other. */
  act(act: Act) {
    switch (act.op) {
      case "finish":
        return this.homeAssistant.finish(act.running);
      case "start":
        this.changing = this.changing.then(() => this.start());

        return;
      case "stop":
      case "cut":
        this.outages += 1;
        this.away = true;
        this.changing = this.changing.then(() => this.stop(act.op === "cut"));

        return;
      case "agent":
        return this.runAgent(act, agentInput(act));
      case "long":
        return act.from === "agent"
          ? this.runAgent(act, {
              action: "script.long",
              data: { call: this.calls.length },
            })
          : this.runClient(act, { action: "script.long" });
      case "notify":
        return this.runClient(act, { action: notifyActions[act.reply] });
      case "set":
        return this.runClient(
          act,
          act.entity === "cover.kitchen"
            ? {
                action: "cover.set_cover_position",
                target: { entity_id: act.entity },
                data: { position: act.value },
              }
            : {
                action: "number.set_value",
                target: { entity_id: act.entity },
                data: { value: act.value },
              },
        );
      case "step":
        return this.watch(
          act,
          Effect.flatMap(BridgeClient, (client) =>
            client.Step({
              target: { entity_id: act.entity },
              setting:
                act.entity === "cover.kitchen"
                  ? "cover.position"
                  : "number.value",
              direction: act.up ? "increase" : "decrease",
            }),
          ),
        );
    }
  }

  /** Waits until nothing more happens without another action. */
  async settle() {
    await this.changing;

    let unchanged = 0;
    let last = "";

    // A step reads from Home Assistant before it sends its action, so it takes
    // a few answers to see that one waiting for another isn't moving.
    while (unchanged < 4) {
      const busy = () => this.calls.filter((call) => this.isBusy(call));

      const settled = await until(
        () => busy().length === 0,
        busy().some(({ from }) => from === "agent") ? agentPatience : patience,
      );

      if (!settled) return;

      if (
        this.bridge !== undefined &&
        this.clientLost === null &&
        this.newClientLost === null
      ) {
        this.clientLost = await this.ping();
      }

      const now = JSON.stringify([
        this.calls.map(({ state }) => state),
        Array.from(this.homeAssistant.running.keys()),
      ]);

      unchanged = now === last ? unchanged + 1 : 0;
      last = now;
    }

    if (this.bridge !== undefined && this.from === null) {
      this.from = { ...this.homeAssistant.values };
      this.moves = [];
    }
  }

  snapshot(): Snapshot {
    return {
      up: this.bridge !== undefined,
      clientLost: this.clientLost,
      newClientLost: this.newClientLost,
      running: Array.from(this.homeAssistant.running, ([id, { action }]) => ({
        id,
        action,
      })),
      calls: this.calls.map((call, index) => ({
        ...call,
        asked: this.homeAssistant.asked.filter((asked) => asked === index)
          .length,
      })),
      takenDownBy: [...this.homeAssistant.takenDownBy],
      values: { ...this.homeAssistant.values },
      expected: this.expected(),
    };
  }

  async close() {
    await this.changing;
    await this.stop(true);
    await this.client.dispose();
    await this.homeAssistant.close();
    rmSync(this.directory, { recursive: true, force: true });
  }

  private expected() {
    if (
      this.from === null ||
      this.moves.some(({ call }) => call.state !== "ok")
    ) {
      return null;
    }

    const expected = { ...this.from };

    for (const { act } of this.moves) {
      expected[act.entity] =
        act.op === "set"
          ? act.value
          : clamp(expected[act.entity] + (act.up ? 10 : -10));
    }

    return expected;
  }

  // Without a bridge every call ends by itself, and an agent's runs the CLI a
  // few times before Home Assistant has it.
  private isBusy(call: Call) {
    if (call.state !== "waiting") return false;

    if (this.bridge === undefined) return true;

    return (
      call.from === "agent" &&
      !Array.from(this.homeAssistant.running.values()).some(
        ({ call: running }) => running === this.calls.indexOf(call),
      )
    );
  }

  private newClient() {
    return ManagedRuntime.make(
      BridgeClient.layer(this.socket).pipe(Layer.provideMerge(quiet)),
    );
  }

  /** Asks the bridge something, and returns why it got no answer. */
  private async ping(client = this.client) {
    const exit = await client.runPromiseExit(
      Effect.flatMap(BridgeClient, (calls) => calls.GetConfig()).pipe(
        Effect.timeout(patience),
      ),
    );

    return Exit.isSuccess(exit) ? null : Cause.pretty(exit.cause);
  }

  private async start() {
    if (this.bridge !== undefined) return;

    const path = join(this.directory, "bridge.sock");

    const fiber = Effect.runFork(
      serve(path).pipe(
        Effect.provide(
          Layer.mergeAll(
            BunServices.layer,
            BunSocket.layerWebSocketConstructor,
            quiet,
            Layer.succeed(
              BridgeConfig,
              BridgeConfig.of({
                path: join(this.directory, "config.yml"),
                load: Effect.succeed({
                  url: this.homeAssistant.url,
                  token: Redacted.make("stand-in"),
                }),
                setup: Effect.die("unused"),
              }),
            ),
          ),
        ),
      ),
    );

    const connect = () =>
      new Promise<boolean>((resolve) => {
        const socket = createConnection(path, () => {
          socket.destroy();
          resolve(true);
        }).on("error", () => resolve(false));
      });

    while (!(await connect())) await Bun.sleep(1);

    this.bridge = { fiber, wire: await Wire.listen(this.socket, path) };

    // Calls fail until the bridge has connected to Home Assistant. Another
    // client waits for that, as the callers' own has to work once it's up.
    const other = this.newClient();
    const end = performance.now() + patience;

    let lost = await this.ping(other);

    while (lost !== null) {
      if (performance.now() > end) {
        this.newClientLost = lost;

        return;
      }

      await Bun.sleep(1);
      lost = await this.ping(other);
    }

    await other.dispose();

    this.away = false;
  }

  private async stop(cut: boolean) {
    if (this.bridge === undefined) return;

    const { fiber, wire } = this.bridge;

    this.bridge = undefined;
    this.from = null;

    if (cut) await wire.close(true);

    await Effect.runPromise(Fiber.interrupt(fiber));

    if (!cut) await wire.close(false);

    // Home Assistant carries on with what it was asked for.
    for (const id of this.homeAssistant.running.keys()) {
      this.homeAssistant.finish(id);
    }
  }

  private add(act: Act, from: Call["from"]) {
    const call: Call = {
      act,
      from,
      state: "waiting",
      message: "",
      resources: [],
      readable: false,
    };

    this.calls.push(call);

    if (isMove(act)) this.moves.push({ act, call });

    return call;
  }

  private runClient(
    act: Act,
    action: Parameters<BridgeClient["Service"]["CallAction"]>[0],
  ) {
    const numbered = isMove(act)
      ? action
      : { ...action, data: { call: this.calls.length } };

    this.watch(
      act,
      Effect.flatMap(BridgeClient, (client) => client.CallAction(numbered)),
    );
  }

  private watch<A, E extends { readonly message: string }>(
    act: Act,
    effect: Effect.Effect<A, E, BridgeClient>,
  ) {
    const call = this.add(act, "client");

    this.client.runFork(effect).addObserver((exit) => {
      if (Exit.isSuccess(exit)) {
        call.state = "ok";

        return;
      }

      call.message = Cause.pretty(exit.cause);

      call.state = Cause.hasInterrupts(exit.cause)
        ? "interrupted"
        : Cause.hasDies(exit.cause)
          ? "died"
          : "failed";
    });
  }

  private runAgent(act: Act, action: Step) {
    const call = this.add(act, "agent");
    const outages = this.outages;
    const wasUp = !this.away;
    const started = performance.now();

    // The user refuses what the docs give rules for.
    const decide: Decide = (resources) => {
      call.resources = resources;

      call.readable =
        wasUp &&
        outages === this.outages &&
        performance.now() - started < readTimeout;

      return !resources.some(
        (resource) => namesDown(resource) || resource.endsWith(" unchecked"),
      );
    };

    void plugin
      ?.then((callAction) => callAction(action, decide))
      .then((outcome) => {
        call.state = outcome.state;
        call.message = outcome.message;
      });
  }
}
