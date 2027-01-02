// Films a web page in a headless Chromium, with no screen, window or sound. It
// hands over a lossless picture each time the page changes, up to 60 a second,
// with the time it was drawn on this computer's clock.
import { Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { attempt, DemoError, waitFor } from "./shared";

const debugPort = 9222;
export const framesPerSecond = 60;

const Picture = Schema.Struct({
  time: Schema.Finite,
  png: Schema.Uint8Array,
});

type Picture = typeof Picture.Type;

const Targets = Schema.Array(
  Schema.Struct({
    type: Schema.String,
    webSocketDebuggerUrl: Schema.String,
  }),
);

const Message = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.optional(Schema.String),
    params: Schema.optional(Schema.Unknown),
    error: Schema.optional(Schema.Unknown),
  }),
);

const decodeMessage = Schema.decodeUnknownSync(Message);

const decodeFrame = Schema.decodeUnknownSync(
  Schema.Struct({
    data: Schema.String,
    sessionId: Schema.Finite,
    metadata: Schema.Struct({ timestamp: Schema.Finite }),
  }),
);

export const openCamera = Effect.fn("openCamera")(function* (options: {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly home: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // The browser only takes whole numbers
  const width = Math.round(options.width / options.scale);
  const height = Math.round(options.height / options.scale);

  yield* spawner.spawn(
    ChildProcess.make(
      "/usr/lib/chromium/chromium",
      [
        "--headless",
        "--no-sandbox",
        "--no-first-run",
        "--mute-audio",
        "--hide-scrollbars",
        "--force-dark-mode",
        "--lang=en-GB",
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
        "--enable-gpu-rasterization",
        `--remote-debugging-port=${debugPort}`,
        "--remote-allow-origins=*",
        `--user-data-dir=${path.join(options.home, "browser")}`,
        `--force-device-scale-factor=${options.scale}`,
        // Room for the page below the window's own bars, which aren't filmed
        `--window-size=${width},${height + 300}`,
        "about:blank",
      ],
      {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        extendEnv: false,
        env: {
          PATH: "/usr/bin",
          HOME: options.home,
          XDG_RUNTIME_DIR: options.home,
          LANG: "C.UTF-8",
        },
      },
    ),
  );

  const target = yield* waitFor(
    "the browser starts",
    20,
    attempt("the browser's pages", async () => {
      const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);

      return response.json();
    }).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Targets)),
      Effect.flatMap((targets) =>
        Effect.fromNullishOr(targets.find(({ type }) => type === "page")),
      ),
    ),
  );

  const pictures: Array<Picture> = [];

  const socket = yield* Effect.acquireRelease(
    Effect.callback<WebSocket, DemoError>((resume) => {
      const opening = new WebSocket(target.webSocketDebuggerUrl);

      opening.addEventListener("open", () => {
        resume(Effect.succeed(opening));
      });

      opening.addEventListener("error", () => {
        resume(Effect.fail(new DemoError({ message: "no way to the page" })));
      });
    }),
    (open) =>
      Effect.sync(() => {
        open.close();
      }),
  );

  let commands = 0;
  const failures: Array<string> = [];

  const send = (
    method: string,
    params: Readonly<Record<string, Schema.Json>>,
  ) => {
    commands += 1;
    socket.send(JSON.stringify({ id: commands, method, params }));
  };

  socket.addEventListener("message", ({ data }) => {
    const message = decodeMessage(data);

    if (message.error !== undefined) {
      failures.push(JSON.stringify(message.error));
    }

    if (message.method === "Page.screencastFrame") {
      const frame = decodeFrame(message.params);
      send("Page.screencastFrameAck", { sessionId: frame.sessionId });

      pictures.push({
        time: frame.metadata.timestamp,
        png: Uint8Array.fromBase64(frame.data),
      });
    }
  });

  send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: options.scale,
    mobile: false,
  });

  // The terminal draws its cursor only once its page has had focus
  send("Emulation.setFocusEmulationEnabled", { enabled: true });
  send("Page.navigate", { url: options.url });
  send("Page.startScreencast", { format: "png", everyNthFrame: 1 });

  const latest = Effect.suspend(() => {
    const picture = pictures.at(-1);

    return failures.length > 0
      ? // Trying again won't help
        Effect.die(new DemoError({ message: failures.join("\n") }))
      : picture === undefined
        ? Effect.fail(new DemoError({ message: "no picture yet" }))
        : Effect.succeed(picture);
  });

  // Every picture as it was on show at each sixtieth of a second, as numbered
  // files ffmpeg can read
  const develop = Effect.fn("develop")(function* (
    folder: string,
    from: number,
    to: number,
  ) {
    yield* fs.makeDirectory(folder, { recursive: true });
    const length = Math.round((to - from) * framesPerSecond);
    let current = 0;
    let saved = -1;

    for (let index = 0; index < length; index += 1) {
      const time = from + index / framesPerSecond;

      while ((pictures[current + 1]?.time ?? Infinity) <= time) {
        current += 1;
      }

      const picture = pictures[current];

      if (picture === undefined) {
        return yield* new DemoError({ message: "nothing was filmed" });
      }

      const original = path.join(folder, `picture-${current}.png`);

      if (saved !== current) {
        yield* fs.writeFile(original, picture.png);
        saved = current;
      }

      yield* fs.symlink(
        original,
        path.join(folder, `${String(index).padStart(6, "0")}.png`),
      );
    }
  });

  return {
    latest,
    develop,
    times: (from: number, to: number) =>
      pictures.flatMap(({ time }) =>
        time >= from && time <= to ? [time] : [],
      ),
  };
});
