/**
 * The ha-bridge OpenCode plugin: Home Assistant through the bridge socket as
 * the `ha-bridge` Code Mode namespace. It reads the tools from
 * `ha-bridge agent tools --json` and runs each with `ha-bridge agent call`,
 * so they always match the binary on the PATH. Modelled on upkeep's plugin.
 */
import { Plugin } from "@opencode/plugin/effect";
import { Tool } from "@opencode/schema/tool";
import { Effect, Result, Schema } from "effect";
import { loadManifest, type ManifestTool, runHaBridge } from "./haBridge";
import { strictInput } from "./input";
import {
  EntityFacts,
  type HomeAssistantReads,
  namespace,
  writePermission,
} from "./permission";

const decodeJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown),
);

/** What `get_entity_config` prints, as far as permissions read it. */
const decodeEntityConfig = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.NullOr(Schema.String),
      config: Schema.Record(Schema.String, Schema.Json),
    }),
  ),
);

const scriptsTemplate = `{{ states.script | map(attribute='entity_id') | list }}`;

/** What `render_template` prints for that template. */
const decodeScriptIds = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ result: Schema.Array(Schema.String) })),
);

/** What `get_registry_entries` prints for scripts, as far as it's read. */
const decodeScripts = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        unique_id: Schema.NullOr(Schema.String),
      }),
    ),
  ),
);

/**
 * Reads what tells Home Assistant's own updates and buttons apart, for every
 * entity at once. No other read tool gives a button's integration.
 */
const entityFactsTemplate = `
{%- set ns = namespace(found=[]) -%}
{%- for id in entity_ids -%}
  {%- set entry = config_entry_id(id) -%}
  {%- set ns.found = ns.found + [{
    'entity_id': id,
    'integration': config_entry_attr(entry, 'domain') if entry else none,
    'device_class': state_attr(id, 'device_class'),
    'identifiers': (device_attr(id, 'identifiers') or []) | map('list') | list,
  }] -%}
{%- endfor -%}
{{ ns.found }}`;

/** What `render_template` prints for that template. */
const decodeEntityFacts = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ result: Schema.Array(EntityFacts) })),
);

/** Tool input as JSON; each tool's own schema has already checked it. */
const Input = Schema.Record(Schema.String, Schema.Json);

const decodeInput = Schema.decodeUnknownEffect(Input);

export default Plugin.define({
  id: "ha-bridge",
  effect: (context) =>
    Effect.gen(function* () {
      // The PATH haBridge.ts starts it with.
      const PATH = process.env["PATH"] ?? "";

      if (Bun.which("ha-bridge", { PATH }) === null) return;

      const manifest = yield* loadManifest.pipe(Effect.result);

      if (Result.isFailure(manifest)) {
        return yield* Effect.logWarning(
          `ha-bridge: no Code Mode tools: ${manifest.failure.message}`,
        );
      }

      // No socket means no bridge on this machine, so leave the namespace out.
      if (!manifest.success.available) return;

      const sessionDirectory = (call: Tool.Context) =>
        context.session.get({ sessionID: call.sessionID }).pipe(
          Effect.map((session) => session.location.directory),
          Effect.mapError(
            (error) =>
              new Tool.Error({
                message: "Could not read the session's directory",
                error,
              }),
          ),
        );

      const readTools = manifest.success.tools.filter(
        (tool) => tool.access === "read",
      );

      const runRead = Effect.fnUntraced(function* (
        name: string,
        call: Tool.Context,
        input: typeof Input.Type,
      ) {
        const tool = readTools.find((candidate) => candidate.name === name);

        if (tool === undefined) {
          return yield* new Tool.Error({
            message: `ha-bridge has no ${name} tool`,
          });
        }

        return yield* runHaBridge(tool.argv, {
          cwd: yield* sessionDirectory(call),
          stdin: JSON.stringify(input),
          // The prompt waits for this, and what can't be read has a name too.
          timeout: "5 seconds",
          env: { OPENCODE_SESSION_ID: call.sessionID },
        });
      });

      const reads = (call: Tool.Context): HomeAssistantReads => ({
        config: (entityId) =>
          runRead("get_entity_config", call, {
            domain: entityId.split(".", 1)[0] ?? "",
            entity_id: entityId,
          }).pipe(Effect.flatMap(decodeEntityConfig)),
        scripts: runRead("render_template", call, {
          template: scriptsTemplate,
        }).pipe(
          Effect.flatMap(decodeScriptIds),
          Effect.flatMap(({ result }) =>
            runRead("get_registry_entries", call, { entity_id: result }),
          ),
          Effect.flatMap(decodeScripts),
          Effect.map((scripts) =>
            scripts.flatMap(({ id, unique_id }) =>
              unique_id === null ? [] : [{ id, unique_id }],
            ),
          ),
        ),
        entities: (entityIds) =>
          runRead("render_template", call, {
            template: entityFactsTemplate,
            variables: { entity_ids: entityIds },
          }).pipe(
            Effect.flatMap(decodeEntityFacts),
            Effect.map(({ result }) => result),
          ),
      });

      // OpenCode's prompt only shows the action for plugin permissions, so
      // the action names the tool and what it acts on; rules match it with
      // `ha-bridge.write *`.
      const assertWrite = (
        tool: ManifestTool,
        call: Tool.Context,
        input: typeof Input.Type,
        stdin: string,
      ) =>
        Effect.gen(function* () {
          if (tool.access !== "write") return;

          yield* context.permission.assert({
            sessionID: call.sessionID,
            agent: call.agent,
            ...(yield* writePermission(tool, input, reads(call))),
            metadata: { command: `ha-bridge ${tool.argv.join(" ")} ${stdin}` },
            source: { type: "tool", messageID: call.messageID, id: call.id },
          });
        });

      const execute =
        (tool: ManifestTool) =>
        (input: typeof Input.Type, call: Tool.Context) =>
          Effect.gen(function* () {
            const stdin = JSON.stringify(input);

            yield* assertWrite(tool, call, input, stdin);

            const stdout = yield* runHaBridge(tool.argv, {
              cwd: yield* sessionDirectory(call),
              stdin: tool.stdin ? stdin : undefined,
              timeout: tool.timeoutMillis,
              env: { OPENCODE_SESSION_ID: call.sessionID },
            });

            if (!tool.json) return { output: stdout.trimEnd() };

            return {
              output: yield* decodeJson(stdout).pipe(
                Effect.mapError(
                  (error) =>
                    new Tool.Error({
                      message: `ha-bridge ${tool.name} did not print JSON: ${error.message}`,
                    }),
                ),
              ),
            };
          });

      yield* context.tool.transform((draft) => {
        draft.namespace({
          name: namespace,
          description:
            "Home Assistant through the ha-bridge socket: read entities, history, logbook, logs, updates and automation or script configs, render templates, test conditions, search, check for updates, call actions or fire events, and manage labels, categories and device and entity areas. Targets take entity_id, device_id, area_id, floor_id or label_id. When Home Assistant's own MCP tools are connected too, with names such as automation__get_config and search__search, use those first where one does the job and these for the rest, but call actions with call_action here, since its permission names the action. If one of them says only sessions Home Assistant started can use it, use these instead of that whole namespace.",
        });

        for (const tool of manifest.success.tools) {
          const run = execute(tool);

          draft.add({
            name: tool.name,
            description: tool.description,
            input: strictInput(tool.input),
            output: tool.json ? Schema.Unknown : Schema.String,
            options:
              tool.access === "write"
                ? {
                    namespace,
                    codemode: true,
                    pinned: tool.pinned,
                    permission: `${namespace}.write`,
                  }
                : { namespace, codemode: true, pinned: tool.pinned },
            execute: (input, call) =>
              decodeInput(input).pipe(
                Effect.mapError(
                  (error) =>
                    new Tool.Error({
                      message: `Invalid input: ${error.message}`,
                    }),
                ),
                Effect.flatMap((decoded) => run(decoded, call)),
              ),
          });
        }
      });
    }),
});
