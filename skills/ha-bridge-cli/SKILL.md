---
name: ha-bridge-cli
description: Control and read Home Assistant from the shell, scripts and status bars with the ha-bridge CLI. Use for calling actions, reading or watching state and events, --bar-json output, templates, searching entities, automation and script configs, labels, categories and areas, listing and checking updates, reading Home Assistant's logs to diagnose or confirm a fix, or connecting an app to a bridge. Not for changing ha-bridge itself.
license: Apache-2.0
compatibility: Requires the ha-bridge CLI and a running bridge (ha-bridge serve, normally the ha-bridge.service user unit on a desktop, or started by the app inside a Home Assistant app). The docs-ha-bridge MCP server is optional.
---

# ha-bridge CLI

`ha-bridge` keeps one Home Assistant connection per machine and serves it on a Unix socket. Every command except `serve` and `setup` is a small client of that socket. When the agent has an `ha-bridge` Code Mode namespace, prefer its tools to the CLI for the operations it covers (reading state, search, templates, history, logs, configs, labels and categories, calling actions); the rules below still apply.

## Home Assistant's own tools first

Home Assistant has tools of its own for agents, through its [MCP server](https://www.home-assistant.io/integrations/mcp_server/). When you have them (names such as `automation__get_config`, `search__search` and `system_log__get_entries`), use one of those first where it does the job, and ha-bridge for the rest. Go by the tools you can see, since each Home Assistant release adds more, and its docs [list them](https://www.home-assistant.io/integrations/llm/#list-of-home-assistant-ai-tools), though that list can be a release behind. Without them, use ha-bridge; don't set the MCP server up unless the user asks.

Seeing them doesn't mean you can use them. The [OpenCode integration](https://github.com/timmo001/ha-integration-opencode) shows its `homeassistant` tools to every session in its folder, but answers only the ones Home Assistant started. If one says "Only sessions Home Assistant started can use Home Assistant's tools", they all will: use another connection's tools, such as a `home-assistant` namespace, or ha-bridge.

What to reach for, as of Home Assistant 2027.1:

| Job | Home Assistant's tools |
| --- | --- |
| Find something, or what uses it | `search__search`, `search__get_related` |
| Read, create, change or delete automations, scripts and scenes | `automation__*`, `script__*`, `scene__*`, `blueprint__*` |
| Find out why something ran, or didn't | `trace__list_traces`, `trace__get_trace`, `logbook__get_events` |
| Find a fault | `system_log__get_entries`, `hassio__get_logs` (`system_log__get_logs` without a Supervisor), `config__get_entity_details`, `repairs__get_issues`, `diagnostics__get_diagnostics`, `logger__set_log_level` |
| See whether a device is on the network or plugged in | `zeroconf__list_services`, `ssdp__list_devices`, `dhcp__list_devices`, `usb__list_serial_ports` |
| See updates and their release notes, or make a backup | `update__get_updates`, `update__get_release_notes`, `backup__*`, `marketplace__*` |
| Change dashboards and their views | `lovelace__*` |
| Organise areas, floors, labels, devices and entities, and set up integrations and helpers | `config__*` |
| Energy settings and long-term statistics | `energy__*`, `history__*`, `recorder__*` |

They change things without asking the user first, so take care:

- Changing or deleting an automation, script, scene or dashboard view takes the `config_version` you got when you read it. When it's refused, someone else changed the item: read it again and make your change to what's there now. The other tools have no such check, so the last write wins.
- `automation__update_automation`, `script__update_script`, `scene__update_scene` and `lovelace__save_dashboard_view` replace the whole thing, so send back everything you read with your change in it. `energy__update_preferences` replaces each list it's given, and `vacuum__set_area_mapping` the whole mapping.
- `config__update_entity_settings`, `config__update_device_settings` and `config__update_area_settings` replace all of an item's labels, and all of its aliases, with the list you send. Read the settings first and send the whole list, or use `ha-bridge label add` and `label remove`, which keep the others.
- `search__search` looks for your text as one piece of a name, so search for one distinctive word.
- `search__get_related` skips dashboards, template helpers and automations disabled in the entity registry (ones that are only turned off are listed), so an empty answer doesn't mean nothing uses it.
- Ask right before what can't be undone, such as deleting a dashboard or a view, correcting or clearing statistics, or signing sessions out.
- Read a log level with `logger__get_log_levels` before you change it, and put it back, or set `notset`, once you have what you need.

Use ha-bridge even when you have them for:

- Calling actions. The `ha-bridge` namespace's `call_action` asks for permission by action, so a rule can allow lights and still ask before a restart. Home Assistant's `homeassistant__call_action` has one permission for every action. Installing an update is an action too.
- State history. `history__get_history` reads long-term statistics, not each state change, and `logbook__get_events` leaves out numeric sensors.
- What they don't cover, such as waiting for states or events, testing a trigger or condition, setting categories, asking for a fresh look for updates, and checking a config for entities that don't exist before saving it.

Saving a config that takes Home Assistant down (one that restarts or stops it, reboots its host, restores a backup, or installs an update or presses a button that does one of those) goes through ha-bridge, whichever tools there are. ha-bridge's save names that in its permission; Home Assistant's tools have one permission for every config.

The rules below about asking first apply whichever tools you use. The sections after them are about ha-bridge's own commands: where the table has a tool, use that one and keep the section's advice.

## Rules

- Go through the bridge. Don't open your own Home Assistant WebSocket or REST connection, or read the token from `~/.config/ha-bridge/config.yml`, to do something a command or the bridge protocol already does.
- Use Home Assistant's current names: actions, not services. Commands are named after the domain (`light`, `media_player`, `alarm_control_panel`), each with action subcommands.
- Look up commands and flags before using them; there are over 90 domains and flags change. Don't guess from memory or from Go Automate, which this replaced.
- Subcommands drop the domain from Home Assistant's action names and use hyphens: `cover.close_cover` is `cover close`, `light.turn_on` is `light turn-on` and `media_player.volume_set` is `media_player volume-set`. Check `ha-bridge <domain> --help` for the list.
- To raise or lower a number by a step, use the step commands, such as `cover increase-position --step 5` or `climate decrease-temperature`, rather than reading the value and setting a new one. They stay in the entity's range and add up quick steps; see `/actions#stepping-a-value`.
- Never run `ha-bridge setup` for the user. It prompts for a token; ask them to run it.
- Ask before actions with real-world effects the user didn't request, such as unlocking, opening covers or garage doors, disarming alarms or running scripts.
- Always ask right before anything that takes Home Assistant down, and say why and roughly how long it will be away. That covers restarting or stopping it, updates to Core, the Supervisor or the operating system that restart it, and rebooting the machine it runs on. A yes to the work, a release or an install doesn't cover the restart.
- Ask before `system_log clear` or changing log levels with `logger`. Clearing throws away the evidence a diagnosis needs, and debug levels flood the log.
- Ask before creating, updating or deleting an automation, script, scene or dashboard the user didn't ask you to change.
- Ask before deleting a label, category, area or floor, or changing an entity ID: it comes off everything that has it, and automations that target it stop working. Adding and removing labels, setting categories and moving devices only change what you name.
- Ask before `update install` on anything the user didn't name, and every time when it restarts Home Assistant. `update list`, `update get` and `update check` only read or refresh, so use them freely; `update check` can take up to two minutes with a Supervisor.
- For how Home Assistant itself behaves, and for writing automations and scripts the current way, use the `home-assistant` skill alongside this one.

## Find the command

1. `ha-bridge search <words>` finds entities, devices, areas and matching ha-bridge commands from the bridge's cache. Use it to turn a name into an entity ID.
2. `ha-bridge <command> --help`, and `--help` on each subcommand, is the reference for the installed version.
3. The docs, through the `docs-ha-bridge` MCP server when it's available (`search_docs`, then `get_page`), or <https://ha-bridge.timmo.dev>.

| Task                                                 | Docs route                                     |
| ---------------------------------------------------- | ---------------------------------------------- |
| Targets, exit codes and the domain list for actions  | `/actions`                                     |
| One domain's actions                                 | `/actions/<domain>`, such as `/actions/lights` |
| Automation and script configs                        | `/actions/automations`, `/actions/scripts`     |
| Every command, argument and flag                     | `/commands`, `/commands/<command>`             |
| Read or watch state, targets, `--json` and `--field` | `/using/reading`                               |
| Status bar or script output                          | `/using/bar-json`                              |
| Templates                                            | `/using/templates`                             |
| Events, triggers and conditions                      | `/using/events`                                |
| History and logbook                                  | `/using/history`                               |
| Logs, Core's errors and log search                   | `/using/logs`                                  |
| Updates: list, check, release notes, install         | `/actions/updates`                             |
| Searching                                            | `/using/search`                                |
| Labels, categories and areas                         | `/using/registries`                            |
| Connecting an app or another language                | `/libraries`, `/using/protocol`                |
| Socket path, config and the user service             | `/configuration`, `/running`                   |

## Targets

- Action commands take entity IDs last, with or without the domain (`ha-bridge light turn-on desk`), or `--entity`, `--device`, `--area`, `--floor` and `--label` with an ID or name.
- `get`, `watch` and `homeassistant turn-on`/`turn-off`/`toggle` take full entity IDs, since they cover every domain.
- A name has to match exactly one item, ignoring case, or the command fails and lists the matches. Pick from that list rather than retrying variations.

## Output for scripts and bars

- Never parse the plain output of `get` or `watch`. Use `--json`, `--field <path>`, or `--bar-json`.
- `--field` paths start from the state object: `attributes.current_position`, not `state.attributes.current_position`. A path that finds nothing prints an empty line, with a warning on stderr.
- `--bar-json` prints one JSON object per line (`text`, `tooltip`, `class`, `name`) for one entity, and fails when the target matches more than one. It can't be combined with `--json` or `--field`.
- Watchers exit with status 1 when the bridge restarts or can't be reached. Run them under something that restarts them, such as a bar's restart interval or a systemd unit with `Restart=on-failure`.
- For output the flags can't express, use `template watch --bar-json`.

## Templates

Home Assistant renders templates on its main thread. While one runs, nothing else in Home Assistant does, and a long enough stall makes the Supervisor's watchdog restart it.

- Keep templates small. Never look something up for every entity in a loop over `states`, such as `device_id`, `integration_entities`, `area_name` or `labels` called once per entity. Answer those questions with `search` (it reads the bridge's cache, not Home Assistant) or `registry get` instead.
- The bridge sends every template with a timeout, 5 seconds unless `--timeout` (or the tool's `timeout`) asks for more, and never more than 30. Home Assistant refuses one that runs over with "Exceeded maximum execution time". Treat that as "narrow the template", not "raise the timeout".
- After a template times out, don't send another heavy one straight after: check Home Assistant is still answering (a quick `get` of one entity) first.

## Automation and script configs

`ha-bridge automation config` and `ha-bridge script config` read and write them as Home Assistant's editors do, and need an admin token.

- To find out why an automation ran when it did, start with `automation config get <automation>`. It prints the exact triggers, offsets, conditions and actions as YAML. `--json` adds its `id`. Add `--editable` only to learn whether it can be changed here: Home Assistant parses the whole YAML file to answer, and `update` and `delete` check anyway.
- `create -f <file>` and `update <automation> -f <file>` take YAML or JSON, or `-f -` for stdin. Home Assistant validates the config and refuses mistakes, saying why. `update` replaces the whole config, so start from `config get` and keep its `id` and `alias`.
- Before saving, run `validate -f <file>`. Saving only catches what Home Assistant's schema rejects; `validate` also lists the entities, actions, devices, areas, floors and labels the config names that don't exist. It exits 1 on any problem, and doesn't need an admin token.
- Try triggers and conditions before saving: `trigger watch '<trigger>'` and `condition test '<condition>'`.
- Only automations in `automations.yaml` and scripts in `scripts.yaml` can be changed. Others exit 1 saying so; edit them where they're defined.

## Labels, categories and areas

`ha-bridge label`, `category`, `device` and `registry` organise Home Assistant through its registries, without Spook. Changes need an admin token.

- `registry get --entity <entity_id> --device <device> --area <area> --json` shows what an item has: its labels, area, and an entity's device and categories, with names.
- `label add <label...>` and `label remove <label...>` take `--entity`, `--device` and `--area`, repeated, and keep every other label the items have. Don't build the full list yourself.
- `category set <category> <entity_id...>` and `category clear <entity_id...>` work out the scope from automations, scripts and scenes; helpers need `--scope helpers`.
- `device set-area <area> <device...>` and `device clear-area <device...>` move devices; their entities without their own area follow.
- `entity set-area <area> <entity_id...>` gives entities, automations, scripts and helpers an area of their own; `entity clear-area <entity_id...>` takes it away, so a device entity follows its device again.
- Labels, categories, devices and areas take an ID or a unique name; entities take entity IDs. Find them with `label list`, `category list <scope>` and `search`.
- Organise what you create in the same change, as the `home-assistant` skill describes. `automation config create` prints the config's ID, not the entity ID, so find the entity with `search <a distinctive word from its alias> --domain automation`, then run `label add <label...> --entity automation.<object_id>`, `category set <category> automation.<object_id>` and `entity set-area <area> automation.<object_id>`. Scripts work the same way.
- To find entities missing a label, compare a search for what they are with a search for the label, such as `search --kind entity --device-class power --json` (and `--device-class energy`) against `search --kind entity --label energy --json`. A label search also matches labels an entity gets from its device, so anything only in the first list has the label neither way. `--exclude-label` needs a target to exclude from, so it can't do this alone.

## Logs for diagnosing and fixing

`ha-bridge logs` reads Home Assistant's logs through the bridge. Areas and aliases follow the Home Assistant CLI: `core` (`ha`), `supervisor` (`su`), `host` (`ho`), `apps` (`addons`), `audio`, `cli`, `dns`, `multicast` and `observer`, each with `get` and `watch`. Check `ha-bridge logs <area> <command> --help` for the flags.

To diagnose:

1. Start with `logs core errors get --json`. It's Core's own deduplicated list, the one Settings > System > Logs shows: logger, `source` file and line, messages, traceback, `count`, `first_occurred` and `timestamp`. The logger names the integration, as `homeassistant.components.<domain>` or `custom_components.<domain>`.
2. Widen with `logs search <words> --json`, which ranks matches across Core's errors and Core's log; add `--source` for the Supervisor, the host or an app's slug. Every word has to match, so search for one distinctive term first, then narrow.
3. For context around an error, read the log itself: `logs core get -n 200 --json`, or `logs core get --integration <domain>` for one integration and its libraries (Home Assistant 2026.11 or newer). Core's records keep their tracebacks, and `-n` counts records, not lines.
4. For a crash or restart, read the boot before: `logs host boots`, then `logs host get --boot -1` or `logs core get --boot -1`. `logs apps list` gives the slugs for app logs.

To confirm a fix, note the error's `count` and `timestamp` before, then `logs core errors watch --json --search <term>`. It prints each new error and each repeat, so silence after the change is the evidence. `logs <area> watch` follows a log the same way.

- Parse `--json`, never the plain text. `get` prints one JSON list of records; `watch` prints each record as a JSON string per line.
- Logs need a token that belongs to an admin, and every log but Core's needs a Supervisor. When one can't be read, the command exits 1 with a message saying why: no admin rights, no Supervisor, or a Home Assistant too old for it, such as `logs core watch` before 2026.11. Treat that as "this log isn't available" and carry on with the others; retrying won't change it.
- Logs hold IP and MAC addresses, hostnames, device and person names, and sometimes URLs with credentials. Redact them before anything leaves the machine: issues, pull requests, chats, or a model or service elsewhere.

## Inside a Home Assistant app

You're inside a Home Assistant app when `SUPERVISOR_TOKEN` is set. The bridge then connects through the Supervisor with the app's token, so there's no config file and nothing to set up.

- The app starts `ha-bridge serve` itself. Don't run `serve` or `setup`.
- There's no systemd. When the bridge can't be reached or isn't connected, ask the user to check the app's log in Home Assistant (Settings > Apps > the app > Log).
- What the bridge can read depends on the app's own permissions. A log command that says a setting such as `hassio_api` is missing means the app doesn't have it; only the app can change that, so carry on with the logs you can read.

## When it fails

- "could not reach the bridge": the bridge isn't running. Check the `ha-bridge.service` user unit's status (the `systemd` Code Mode namespace, or `systemctl --user status ha-bridge.service`), or the app's log inside an app; don't start a second `serve` alongside it.
- "the bridge is not connected to Home Assistant": the bridge is reconnecting, every 5 seconds. Check the unit's journal (the `systemd` namespace's logs, or `journalctl --user -u ha-bridge.service`), or the app's log inside an app.
- Commands find the socket from `--socket`, then `$HA_BRIDGE_SOCK`, then `$XDG_RUNTIME_DIR/ha-bridge/ha-bridge.sock`. Set `HA_BRIDGE_SOCK` only to target a different bridge, such as a development one.
