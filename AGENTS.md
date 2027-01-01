# ha-bridge agents

`ha-bridge` keeps one Home Assistant WebSocket connection per machine and serves every operation (actions, reads and watches) to local clients over a single Unix socket. It replaces Go Automate.

## Stack

- Runtime, package manager and compiler: Bun.
- Language: TypeScript with Effect v4. Read `node_modules/effect/ai-docs` and the Effect source before writing Effect code.
- Prefer Effect platform services (`FileSystem`, `Path`, `ChildProcessSpawner`, `Socket`, `SocketServer`, `effect/cli`) from `@effect/platform-bun` over hand-written Node or Bun wrappers.
- Task runner: mise.

## Rules

- Keep source under `src/`. Keep the CLI tree in `src/index.ts` so help and completions come from one place.
- Every operation goes through the bridge socket. CLI commands are thin socket clients; they never open their own Home Assistant connection.
- Pin dependencies to exact versions (`bun add -E`).
- Run project tasks through mise. Scripts complex enough to need logic are written in Effect and exposed as mise tasks.
- `tooling.yml` records the Home Assistant Core release the bridge was last reviewed against; Upkeep's [`drift` job](https://upkeep.timmo.dev/running#drift) checks it for a newer release. Record a review by setting `reviewed` in `tooling.yml` and pushing.
- Public names follow current Home Assistant terms (actions, not services). Never use `hass` in names; use `ha` or `HomeAssistant`.

## Background Dev Servers

- Start the docs dev server with `mise run serve:docs`, which runs it through Pitchfork in the background and restarts it if it exits or stops responding. Do not run `mise run docs:dev` or `blume dev` in the foreground from an agent.
- Use `mise run serve:docs:status`, `mise run serve:docs:logs`, `mise run serve:docs:restart` and `mise run serve:docs:stop` to manage it.
- The daemon is configured in `pitchfork.toml`. It serves `http://127.0.0.1:7290/`, or the next free port, and is always at `https://docs.ha-bridge.localhost` through the Pitchfork proxy.
- Test through that HTTPS address, in the browser, with curl and anywhere else. Never add the proxy's own port, such as `:8443`, even if Pitchfork prints one: that means the 443 redirect is missing (it's lost on reboot), so run `pitchfork proxy doctor`, then `pitchfork proxy setup -y` to restore it. Use the `127.0.0.1` port only when the proxy isn't running.
- Run a local bridge from source with `mise run serve:bridge`, managed the same way with `serve:bridge:status`, `serve:bridge:logs`, `serve:bridge:restart` and `serve:bridge:stop`. It runs `serve` in watch mode on `$XDG_RUNTIME_DIR/ha-bridge/dev.sock`, so the installed service keeps its socket. Point clients at it with `HA_BRIDGE_SOCK`.

## Validation

Run these after source changes:

```bash
mise run check ::: test ::: build
```

After changing the bridge, its client, `ha-bridge agent` or the OpenCode plugin, also run `mise run test:tear`. It's a [tear](https://github.com/anomalyco/tear) model test in `src/tear/` that runs all of them at once against a stand-in Home Assistant, never the real one. Replay a failure with the command it prints, with `TEAR_CALL_TIMEOUT_MS=60000` in front.

Run `mise run docs:gen` after changing commands, flags, arguments or their descriptions. It regenerates the command reference from the CLI's help. `mise run check` fails and names the files when the reference is out of date, which an Effect update can cause too.
