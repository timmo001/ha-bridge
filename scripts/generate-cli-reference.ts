// Writes the docs command reference from the CLI's own help output, so the
// page always matches the command tree in src/index.ts. With --check it only
// reads, and fails when the files on disk don't match the help.
import { BunRuntime, BunServices } from "@effect/platform-bun";
import {
  Console,
  Effect,
  FileSystem,
  Option,
  Path,
  Predicate,
  Schema,
} from "effect";
import { CliError, CliOutput, Command, Flag } from "effect/cli";
import type { PlatformError } from "effect/PlatformError";
import { cli } from "../src/index.js";

const outDir = "docs/src/content/docs/commands";

// Imported by docs/blume.config.ts for the Commands sidebar group.
const sidebarFile = "docs/commands-sidebar.json";

const Subcommand = Schema.Struct({
  name: Schema.String,
  alias: Schema.UndefinedOr(Schema.String),
});

type Subcommand = typeof Subcommand.Type;

const GeneratedFile = Schema.Struct({
  file: Schema.String,
  content: Schema.String,
});

type GeneratedFile = typeof GeneratedFile.Type;

const sections = (help: string) => {
  const result = new Map<string, Array<string>>();
  let current: Array<string> | undefined;

  for (const line of help.split("\n")) {
    if (/^[A-Z][A-Z ]+$/.test(line)) {
      current = [];
      result.set(line, current);
    } else if (current !== undefined && line.trim() !== "") {
      current.push(line);
    }
  }

  return result;
};

const subcommandsOf = (help: string): ReadonlyArray<Subcommand> =>
  (sections(help).get("SUBCOMMANDS") ?? []).flatMap((line) => {
    const [, name, alias] = /^\s+([\w-]+)(?:, ([\w-]+))?\s/.exec(line) ?? [];

    return name === undefined ? [] : [{ name, alias }];
  });

const withoutGlobalFlags = (help: string) =>
  (help.split("\nGLOBAL FLAGS\n")[0] ?? help).trimEnd();

const runCli = Command.runWith(cli, { version: "0.0.0" });

// Without colours, as --help prints when stdout isn't a terminal.
const formatter = CliOutput.defaultFormatter({ colors: false });

const helpFor = Effect.fnUntraced(function* (
  commandPath: ReadonlyArray<string>,
) {
  let help = "";

  yield* runCli([...commandPath, "--help"]).pipe(
    Effect.provideService(CliOutput.Presenter, {
      present: (event) =>
        Predicate.isTagged(event, "Help")
          ? Effect.sync(() => {
              help = formatter.formatHelpDoc(event.helpDoc);
            })
          : CliOutput.defaultPresenter.present(event),
    }),
    Effect.andThen(() =>
      help === "" ? Effect.fail("it printed no help") : Effect.void,
    ),
    Effect.mapError(
      (cause) =>
        new CliError.UserError({
          cause,
          userMessage: `${["ha-bridge", ...commandPath, "--help"].join(" ")} failed: ${String(cause)}`,
        }),
    ),
  );

  return help;
});

const render = Effect.fnUntraced(function* (
  commandPath: ReadonlyArray<string>,
  alias: string | undefined,
): Effect.fn.Return<
  ReadonlyArray<string>,
  CliError.UserError,
  Command.Environment
> {
  const help = yield* helpFor(commandPath);

  const nested = yield* Effect.forEach(subcommandsOf(help), (subcommand) =>
    render([...commandPath, subcommand.name], subcommand.alias),
  );

  return [
    `## \`${["ha-bridge", ...commandPath].join(" ")}\``,
    "",
    ...(alias === undefined
      ? []
      : [
          `Alias: \`${["ha-bridge", ...commandPath.slice(0, -1), alias].join(" ")}\``,
          "",
        ]),
    "```text",
    withoutGlobalFlags(help),
    "```",
    "",
    ...nested.flat(),
  ];
});

const page = (
  title: string,
  description: string,
  body: ReadonlyArray<string>,
  sidebarLabel?: string,
) =>
  [
    "---",
    `title: ${title}`,
    `description: ${description}`,
    ...(sidebarLabel === undefined
      ? []
      : ["sidebar:", `  label: ${sidebarLabel}`]),
    "---",
    "",
    "<!-- Generated from src/index.ts by `mise run docs:gen`. Do not edit by hand. -->",
    "",
    ...body,
  ]
    .join("\n")
    .trimEnd() + "\n";

const slug = (name: string) => name.replaceAll("_", "-");

// Every generated file and its content, without touching the disk.
const renderFiles = Effect.gen(function* () {
  const path = yield* Path.Path;
  const rootHelp = yield* helpFor([]);
  const commands = subcommandsOf(rootHelp);

  const commandPages = yield* Effect.forEach(commands, (command) =>
    render([command.name], command.alias).pipe(
      Effect.map((lines): GeneratedFile => ({
        file: path.join(outDir, `${slug(command.name)}.md`),
        content: page(
          `ha-bridge ${command.name}`,
          `Arguments and flags for every ha-bridge ${command.name} command.`,
          [
            `Every \`ha-bridge ${command.name}\` command and its help, as \`--help\` prints it. Each also accepts the [global flags](/commands#global-flags).`,
            "",
            ...lines,
          ],
          command.name,
        ),
      })),
    ),
  );

  const indexPage: GeneratedFile = {
    file: path.join(outDir, "index.md"),
    content: page(
      "Commands",
      "Every Home Assistant Bridge command, alias, argument and flag, generated from the CLI's help.",
      [
        "Each command has its own page with its help, as `ha-bridge <command> --help` prints it.",
        "",
        "| Command | Alias |",
        "| --- | --- |",
        ...commands.map(
          (command) =>
            `| [\`${command.name}\`](/commands/${slug(command.name)}) | ${command.alias === undefined ? "None" : `\`${command.alias}\``} |`,
        ),
        "",
        "## Global flags",
        "",
        "```text",
        rootHelp.trimEnd(),
        "```",
      ],
    ),
  };

  const sidebar: GeneratedFile = {
    file: sidebarFile,
    content: `${JSON.stringify(
      [
        "/commands",
        ...commands.map((command) => `/commands/${slug(command.name)}`),
      ],
      null,
      2,
    )}\n`,
  };

  return { pages: [...commandPages, indexPage], sidebar };
});

const write = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { pages, sidebar } = yield* renderFiles;

  yield* fs.remove(outDir, { recursive: true, force: true });
  yield* fs.makeDirectory(outDir, { recursive: true });

  yield* Effect.forEach(
    [...pages, sidebar],
    ({ file, content }) => fs.writeFileString(file, content),
    { discard: true },
  );

  yield* Effect.log(`Wrote ${pages.length} pages to ${outDir}`);
});

const check = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { pages, sidebar } = yield* renderFiles;

  const noneIfMissing = <A>(effect: Effect.Effect<A, PlatformError>) =>
    effect.pipe(
      Effect.asSome,
      Effect.catchReason("PlatformError", "NotFound", () =>
        Effect.succeed(Option.none<A>()),
      ),
    );

  const outOfDate = yield* Effect.forEach(
    [...pages, sidebar],
    ({ file, content }) =>
      noneIfMissing(fs.readFileString(file)).pipe(
        Effect.map(
          Option.match({
            onNone: () => [`${file} (missing)`],
            onSome: (current) =>
              current === content ? [] : [`${file} (out of date)`],
          }),
        ),
      ),
  );

  const expected = new Set(pages.map(({ file }) => file));

  const leftOver = Option.getOrElse(
    yield* noneIfMissing(fs.readDirectory(outDir)),
    () => [],
  )
    .map((name) => path.join(outDir, name))
    .filter((file) => !expected.has(file))
    .map((file) => `${file} (no such command)`);

  const stale = [...outOfDate.flat(), ...leftOver].toSorted();

  if (stale.length > 0) {
    return yield* new CliError.UserError({
      cause: [
        "The command reference doesn't match the CLI's help:",
        ...stale.map((line) => `  ${line}`),
        "Run `mise run docs:gen` and commit the result",
      ].join("\n  "), // The CLI indents an error's first line by two.
    });
  }

  yield* Console.log(`${pages.length} pages in ${outDir} match the CLI's help`);
});

Command.make(
  "generate-cli-reference",
  {
    check: Flag.Boolean("check").pipe(
      Flag.withDescription(
        "Fail if the files don't match the CLI's help, without writing",
      ),
      Flag.withDefault(false),
    ),
  },
  (input) => (input.check ? check : write),
).pipe(
  Command.run({ version: "0.0.0" }),
  Effect.provide(BunServices.layer),
  BunRuntime.runMain,
);
