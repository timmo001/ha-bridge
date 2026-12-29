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
import { namespace, writePermission } from "./permission";

const decodeJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown),
);

/** What `get_entity_config` prints, as far as permissions read it. */
const decodeEntityConfig = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({ config: Schema.Record(Schema.String, Schema.Json) }),
  ),
);

/** Tool input as JSON; each tool's own schema has already checked it. */
const Input = Schema.Record(Schema.String, Schema.Json);

const decodeInput = Schema.decodeUnknownEffect(Input);

export default Plugin.define({
  id: "ha-bridge",
  effect: (context) =>
    Effect.gen(function* () {
      if (Bun.which("ha-bridge") === null) return;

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

      const configTool = manifest.success.tools.find(
        (tool) => tool.name === "get_entity_config" && tool.access === "read",
      );

      const readConfig = (call: Tool.Context) => (entityId: string) =>
        Effect.gen(function* () {
          if (configTool === undefined) {
            return yield* new Tool.Error({
              message: "ha-bridge has no get_entity_config tool",
            });
          }

          const stdout = yield* runHaBridge(configTool.argv, {
            cwd: yield* sessionDirectory(call),
            stdin: JSON.stringify({
              domain: entityId.split(".", 1)[0],
              entity_id: entityId,
            }),
            // The prompt waits for this, and a config that can't be read has a name too.
            timeout: "5 seconds",
            env: { OPENCODE_SESSION_ID: call.sessionID },
          });

          return (yield* decodeEntityConfig(stdout)).config;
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
            ...(yield* writePermission(tool, input, readConfig(call))),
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
