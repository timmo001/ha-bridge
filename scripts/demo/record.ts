// Records one take of the demo inside the namespace make.sh makes: starts a
// throwaway Home Assistant and a bridge to it, puts a real shell beside the
// house on one screen, types the commands, and fails unless each one had its
// effect in Home Assistant and in the picture.
import { BunRuntime, BunServices } from "@effect/platform-bun";
import {
  Config,
  Console,
  Data,
  Effect,
  FileSystem,
  Path,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { areas, filmedRoom, houseFiles } from "./house";

class DemoError extends Data.TaggedError("DemoError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const housePort = 8123;
const houseUrl = `http://127.0.0.1:${housePort}`;
const stagePort = 7000;
const display = ":77";

interface Command {
  readonly id: string;
  readonly run: string;
  // The light afterwards, and how long to look at it
  readonly expect: { readonly state: string; readonly hue?: number };
  readonly hold: number;
}

interface Framing {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly layout: "wide" | "tall";
  // Wide enough that the longest command breaks between words
  readonly cols: number;
  readonly rows: number;
  readonly font: number;
  // A spot on the filmed room's wall, in the picture's pixels
  readonly wall: { readonly x: number; readonly y: number };
  readonly commands: ReadonlyArray<Command>;
}

const ask: Command = {
  id: "ask",
  run: `ha-bridge get --area ${filmedRoom.name}`,
  expect: { state: "off" },
  hold: 2,
};

const on: Command = {
  id: "on",
  run: `ha-bridge light turn-on --area ${filmedRoom.name}`,
  expect: { state: "on" },
  hold: 2.4,
};

const colour: Command = {
  id: "colour",
  run: `ha-bridge light turn-on --area ${filmedRoom.name} --color-name purple`,
  expect: { state: "on", hue: 300 },
  hold: 2.6,
};

const framings = {
  clip: {
    width: 1760,
    height: 840,
    scale: 1.6,
    layout: "wide",
    cols: 40,
    rows: 17,
    font: 20.5,
    wall: { x: 1100, y: 480 },
    commands: [ask, on, colour],
  },
  wide: {
    width: 1920,
    height: 1080,
    scale: 1.9,
    layout: "wide",
    cols: 40,
    rows: 22,
    font: 17,
    wall: { x: 1100, y: 600 },
    commands: [on, colour],
  },
  tall: {
    width: 1080,
    height: 1350,
    scale: 1080 / 390,
    layout: "tall",
    cols: 40,
    rows: 8,
    font: 15,
    wall: { x: 250, y: 580 },
    commands: [on, colour],
  },
} satisfies Record<string, Framing>;

const FramingName = Schema.Literals(["clip", "wide", "tall"]);

const attempt = <A>(what: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new DemoError({ message: `${what}: ${String(cause)}`, cause }),
  });

const LightState = Schema.Struct({
  state: Schema.String,
  attributes: Schema.Struct({
    hs_color: Schema.optional(
      Schema.NullOr(Schema.Tuple([Schema.Finite, Schema.Finite])),
    ),
  }),
});

const AuthCode = Schema.Struct({ auth_code: Schema.String });
const Token = Schema.Struct({ access_token: Schema.String });
const Areas = Schema.Array(Schema.Struct({ area_id: Schema.String }));
const Area = Schema.Struct({ area_id: Schema.String });

const Reply = Schema.Struct({
  type: Schema.String,
  id: Schema.optional(Schema.Finite),
  success: Schema.optional(Schema.Boolean),
  result: Schema.optional(Schema.Unknown),
});

const decodeReply = Schema.decodeUnknownSync(Schema.fromJsonString(Reply));

const request = <A>(
  path: string,
  schema: Schema.Decoder<A>,
  options: { readonly token?: string; readonly body?: BodyInit } = {},
) =>
  attempt(path, async () => {
    const init: RequestInit = { method: "GET" };

    if (options.token !== undefined) {
      init.headers = { authorization: `Bearer ${options.token}` };
    }

    if (options.body !== undefined) {
      init.method = "POST";
      init.body = options.body;
    }

    const response = await fetch(`${houseUrl}${path}`, init);

    if (!response.ok) {
      throw new Error(`${response.status} ${await response.text()}`);
    }

    return response.json();
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    Effect.mapError(
      (cause) => new DemoError({ message: String(cause), cause }),
    ),
  );

// Home Assistant's own commands for its areas, which have no web address
const houseCommand = <A>(
  token: string,
  command: { readonly type: string } & Readonly<Record<string, Schema.Json>>,
  schema: Schema.Decoder<A>,
) =>
  Effect.callback<unknown, DemoError>((resume) => {
    const socket = new WebSocket(`${houseUrl}/api/websocket`);

    socket.addEventListener("message", ({ data }) => {
      const reply = decodeReply(data);

      if (reply.type === "auth_required") {
        socket.send(JSON.stringify({ type: "auth", access_token: token }));
      } else if (reply.type === "auth_ok") {
        socket.send(JSON.stringify({ id: 1, ...command }));
      } else {
        resume(
          reply.success === true
            ? Effect.succeed(reply.result)
            : Effect.fail(
                new DemoError({ message: `${command.type}: ${data}` }),
              ),
        );
      }
    });

    return Effect.sync(() => {
      socket.close();
    });
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    Effect.mapError(
      (cause) => new DemoError({ message: String(cause), cause }),
    ),
  );

const waitFor = <A, E, R>(
  what: string,
  seconds: number,
  check: Effect.Effect<A, E, R>,
) =>
  check.pipe(
    Effect.retry(Schedule.spaced("200 millis")),
    Effect.timeout(`${seconds} seconds`),
    Effect.mapError(
      (cause) =>
        new DemoError({
          message: `gave up after ${seconds} s: ${what}`,
          cause,
        }),
    ),
  );

// Makes the made-up user and puts the lights in their rooms
const prepareHouse = Effect.gen(function* () {
  yield* waitFor(
    "Home Assistant starts",
    120,
    request("/api/onboarding", Schema.Unknown),
  );

  const clientId = `${houseUrl}/`;

  const { auth_code } = yield* request("/api/onboarding/users", AuthCode, {
    body: JSON.stringify({
      client_id: clientId,
      name: "Demo",
      username: "demo",
      password: "made-up-demo-password",
      language: "en",
    }),
  });

  const { access_token: token } = yield* request("/auth/token", Token, {
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: auth_code,
      client_id: clientId,
    }),
  });

  for (const [step, body] of [
    ["core_config", {}],
    ["analytics", {}],
    ["integration", { client_id: clientId, redirect_uri: clientId }],
  ] as const) {
    yield* request(`/api/onboarding/${step}`, Schema.Unknown, {
      token,
      body: JSON.stringify(body),
    });
  }

  const existing = yield* houseCommand(
    token,
    { type: "config/area_registry/list" },
    Areas,
  );

  for (const { area_id } of existing) {
    yield* houseCommand(
      token,
      { type: "config/area_registry/delete", area_id },
      Schema.Unknown,
    );
  }

  for (const { name, entities } of areas) {
    const { area_id } = yield* houseCommand(
      token,
      { type: "config/area_registry/create", name },
      Area,
    );

    for (const entity_id of entities) {
      yield* waitFor(
        `${entity_id} exists`,
        30,
        houseCommand(
          token,
          { type: "config/entity_registry/update", entity_id, area_id },
          Schema.Unknown,
        ),
      );
    }

    yield* request(
      `/api/services/light/turn_${name === filmedRoom.name ? "off" : "on"}`,
      Schema.Unknown,
      { token, body: JSON.stringify({ area_id }) },
    );
  }

  return token;
});

// A real shell, with its output sent on to the stage's terminal
const startStage = Effect.fn("startStage")(function* (
  framing: Framing,
  files: {
    readonly work: string;
    readonly xterm: string;
    readonly font: string;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const page = yield* fs.readFileString("scripts/demo/stage.html");
  const script = yield* fs.readFileString(`${files.xterm}/lib/xterm.mjs`);
  const styles = yield* fs.readFileString(`${files.xterm}/css/xterm.css`);
  const font = new Uint8Array(yield* fs.readFile(files.font));
  const written: Array<Uint8Array> = [];

  const serve = (body: BodyInit, type: string) => () =>
    new Response(body, { headers: { "content-type": type } });

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: stagePort,
    routes: {
      "/": serve(page, "text/html"),
      "/xterm.mjs": serve(script, "text/javascript"),
      "/xterm.css": serve(styles, "text/css"),
      "/mono.ttf": serve(font, "font/ttf"),
      "/shell": (upgrade, self) =>
        self.upgrade(upgrade) ? undefined : new Response("", { status: 400 }),
    },
    websocket: {
      open: (socket) => {
        for (const data of written) {
          socket.send(data);
        }

        socket.subscribe("shell");
      },
      message: () => {},
    },
  });

  // Effect's own processes have no terminal to run a shell in
  // oxlint-disable-next-line timmo-effect/prefer-platform-services
  const shell = Bun.spawn(["bash", "--noprofile", "--norc"], {
    cwd: `${files.work}/home`,
    env: {
      HOME: `${files.work}/home`,
      PATH: `${files.work}/bin:/usr/bin`,
      XDG_RUNTIME_DIR: `${files.work}/run`,
      HA_BRIDGE_SOCK: `${files.work}/run/ha-bridge.sock`,
      TERM: "xterm-256color",
      LANG: "C.UTF-8",
      PS1: "$ ",
    },
    terminal: {
      cols: framing.cols,
      rows: framing.rows,
      data: (_terminal, data) => {
        written.push(data);
        server.publish("shell", data);
      },
    },
  });

  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      shell.kill();
      await server.stop(true);
    }),
  );

  return (text: string) =>
    Effect.sync(() => {
      shell.terminal?.write(text);
    });
});

const seconds = () => performance.timeOrigin / 1000 + performance.now() / 1000;

const record = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const work = yield* Config.String("DEMO_WORK");
  const take = yield* Config.String("DEMO_TAKE");

  const framing: Framing =
    framings[yield* Config.schema(FramingName, "DEMO_FRAMING")];

  const quiet = {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    extendEnv: true,
  } as const;

  const house = path.join(work, "house");
  const houseLog = path.join(house, "home-assistant.log");

  for (const [name, content] of houseFiles(housePort)) {
    const file = path.join(house, name);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, content);
  }

  yield* spawner.spawn(
    ChildProcess.make(
      yield* Config.String("DEMO_HASS"),
      ["-c", house, "--log-file", houseLog, "--skip-pip"],
      { ...quiet, env: { HOME: path.join(work, "home") } },
    ),
  );

  const token = yield* prepareHouse.pipe(
    Effect.tapError(() =>
      fs
        .readFileString(houseLog)
        .pipe(Effect.flatMap(Console.error), Effect.ignore),
    ),
  );

  const config = path.join(work, "home", ".config", "ha-bridge");
  yield* fs.makeDirectory(config, { recursive: true });

  yield* fs.writeFileString(
    path.join(config, "config.yml"),
    JSON.stringify({ homeassistant: { url: houseUrl, token } }),
    { mode: 0o600 },
  );

  const bridgeEnv = {
    HOME: path.join(work, "home"),
    XDG_CONFIG_HOME: path.join(work, "home", ".config"),
    XDG_RUNTIME_DIR: path.join(work, "run"),
    HA_BRIDGE_SOCK: path.join(work, "run", "ha-bridge.sock"),
  };

  const bridge = path.join(work, "bin", "ha-bridge");

  yield* spawner.spawn(
    ChildProcess.make(bridge, ["serve"], { ...quiet, env: bridgeEnv }),
  );

  // The bridge answers with this house's own sensor, so it's the right one
  yield* waitFor(
    "the bridge answers from the made-up house",
    20,
    spawner
      .string(
        ChildProcess.make(
          bridge,
          ["get", "sensor.lounge_temperature", "--field", "state"],
          { env: bridgeEnv, extendEnv: true },
        ),
      )
      .pipe(
        Effect.filterOrFail(
          (state) => state.trim() === "19.5",
          (state) => new DemoError({ message: state }),
        ),
      ),
  );

  const type = yield* startStage(framing, {
    work,
    xterm: yield* Config.String("DEMO_XTERM"),
    font: yield* Config.String("DEMO_FONT"),
  });

  yield* spawner.spawn(
    ChildProcess.make(
      "Xvfb",
      [
        display,
        "-screen",
        "0",
        `${framing.width}x${framing.height}x24`,
        "-nolisten",
        "tcp",
      ],
      quiet,
    ),
  );

  const stage = new URLSearchParams({
    layout: framing.layout,
    cols: String(framing.cols),
    rows: String(framing.rows),
    font: String(framing.font),
    house: `${houseUrl}/pebble-house/house`,
  });

  yield* Effect.sleep("1 second");

  yield* spawner.spawn(
    ChildProcess.make(
      "chromium",
      [
        "--no-sandbox",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--test-type",
        "--password-store=basic",
        "--force-dark-mode",
        "--hide-scrollbars",
        "--ozone-platform=x11",
        "--lang=en-GB",
        `--user-data-dir=${path.join(work, "browser")}`,
        `--force-device-scale-factor=${framing.scale}`,
        "--window-position=0,0",
        `--window-size=${Math.ceil(framing.width / framing.scale)},${Math.ceil(framing.height / framing.scale)}`,
        `--app=http://127.0.0.1:${stagePort}/?${stage}`,
      ],
      {
        ...quiet,
        env: { DISPLAY: display, HOME: path.join(work, "home") },
      },
    ),
  );

  const grab = [
    "-f",
    "x11grab",
    "-draw_mouse",
    "0",
    "-framerate",
    "30",
    "-video_size",
    `${framing.width}x${framing.height}`,
    "-i",
    display,
  ];

  // The colour of the filmed room's wall on the screen right now
  const wall = Effect.gen(function* () {
    const shot = yield* spawner.spawn(
      ChildProcess.make(
        "ffmpeg",
        [
          "-v",
          "error",
          ...grab,
          "-frames:v",
          "1",
          "-vf",
          `crop=8:8:${framing.wall.x}:${framing.wall.y},scale=1:1`,
          "-f",
          "rawvideo",
          "-pix_fmt",
          "rgb24",
          "-",
        ],
        { ...quiet, stdout: "pipe" },
      ),
    );

    const [red = 0, green = 0, blue = 0] = yield* Stream.mkUint8Array(
      shot.stdout,
    );

    return { red, green, blue };
  }).pipe(Effect.scoped);

  const wallLooks = (command: Command) =>
    wall.pipe(
      Effect.filterOrFail(
        ({ red, green, blue }) =>
          command.expect.state === "off"
            ? red > 20 && red < 60 && blue > red * 1.4
            : command.expect.hue === undefined
              ? red > 180 && green > 130
              : red > 130 && blue > green * 1.3,
        (seen) => new DemoError({ message: JSON.stringify(seen) }),
      ),
    );

  const screenshot = (name: string) =>
    spawner
      .exitCode(
        ChildProcess.make(
          "ffmpeg",
          [
            "-v",
            "error",
            "-y",
            ...grab,
            "-frames:v",
            "1",
            path.join(take, name),
          ],
          quiet,
        ),
      )
      .pipe(Effect.ignore);

  yield* waitFor("the dark room is on the screen", 60, wallLooks(ask)).pipe(
    Effect.tapError(() => screenshot("failed.png")),
  );

  yield* Effect.sleep("4 seconds");

  // Its times are the clock's, so the marks below can use the same clock
  const raw = path.join(work, "take.mkv");

  const camera = yield* spawner.spawn(
    ChildProcess.make(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-copyts",
        ...grab,
        "-c:v",
        "libx264rgb",
        "-preset",
        "ultrafast",
        "-qp",
        "0",
        raw,
      ],
      { ...quiet, stderr: "inherit" },
    ),
  );

  yield* Effect.sleep("1500 millis");

  const marks: Array<{
    id: string;
    start: number;
    entered: number;
    end: number;
  }> = [];

  for (const command of framing.commands) {
    const start = seconds();

    for (const letter of command.run) {
      yield* type(letter);
      yield* Effect.sleep(letter === " " ? "60 millis" : "42 millis");
    }

    yield* Effect.sleep("350 millis");
    yield* type("\r");
    const entered = seconds();

    yield* waitFor(
      `${command.id}: the light is ${JSON.stringify(command.expect)}`,
      3,
      request(`/api/states/${filmedRoom.light}`, LightState, { token }).pipe(
        Effect.filterOrFail(
          ({ state, attributes }) =>
            state === command.expect.state &&
            (command.expect.hue === undefined ||
              attributes.hs_color?.[0] === command.expect.hue),
          (light) => new DemoError({ message: JSON.stringify(light) }),
        ),
      ),
    );

    yield* waitFor(
      `${command.id}: the room shows it`,
      3,
      wallLooks(command),
    ).pipe(Effect.tapError(() => screenshot("failed.png")));

    yield* Console.log(
      `${command.id}: seen ${(seconds() - entered).toFixed(2)} s after Enter`,
    );

    yield* Effect.sleep(
      `${Math.max(0, command.hold - (seconds() - entered))} seconds`,
    );

    marks.push({ id: command.id, start, entered, end: seconds() });
  }

  yield* Effect.sleep("500 millis");
  // SIGINT makes ffmpeg finish the file properly
  yield* camera.kill({ killSignal: "SIGINT" }).pipe(Effect.ignore);

  const began = Number(
    yield* spawner.string(
      ChildProcess.make("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "format=start_time",
        "-of",
        "csv=p=0",
        raw,
      ]),
    ),
  );

  const first = marks[0]?.start ?? 0;

  if (Math.abs(first - began) > 30) {
    return yield* new DemoError({
      message: `the footage's clock says ${began}, this one ${first}`,
    });
  }

  // Half a second before the first key, whatever the camera took to start
  const from = first - 0.5;
  const inFootage = (time: number) => Number((time - from).toFixed(3));

  const cut = yield* spawner.exitCode(
    ChildProcess.make(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-i",
        raw,
        "-vf",
        `trim=start=${(from - began).toFixed(3)},setpts=PTS-STARTPTS,fps=30`,
        "-c:v",
        "libx264",
        "-preset",
        "slow",
        "-crf",
        "12",
        "-pix_fmt",
        "yuv420p",
        path.join(take, "clip.mp4"),
      ],
      { ...quiet, stderr: "inherit" },
    ),
  );

  if (cut !== 0) {
    return yield* new DemoError({ message: "ffmpeg couldn't cut the take" });
  }

  yield* fs.writeFileString(
    path.join(take, "marks.json"),
    JSON.stringify(
      {
        version: 1,
        steps: marks.map(({ id, start, end }) => ({
          id,
          start: inFootage(start),
          end: inFootage(end),
        })),
        keys: marks.map(({ entered }) => ({
          t: inFootage(entered),
          key: "Enter",
        })),
      },
      undefined,
      2,
    ),
  );
});

record.pipe(
  Effect.scoped,
  Effect.provide(BunServices.layer),
  BunRuntime.runMain,
);
