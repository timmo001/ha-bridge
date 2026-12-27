---
title: ha-bridge weather
description: Arguments and flags for every ha-bridge weather command.
sidebar:
  label: weather
---

<!-- Generated from src/index.ts by `mise run docs:gen`. Do not edit by hand. -->

Every `ha-bridge weather` command and its help, as `--help` prints it. Each also accepts the [global flags](/commands#global-flags).

## `ha-bridge weather`

```text
DESCRIPTION
  Weather actions

USAGE
  ha-bridge weather <subcommand> [flags]

INHERITED FLAGS
  --socket string    Path to the bridge socket (default: $HA_BRIDGE_SOCK, then $XDG_RUNTIME_DIR/ha-bridge/ha-bridge.sock)
```

## `ha-bridge weather forecast`

```text
DESCRIPTION
  Print the forecast as JSON

USAGE
  ha-bridge weather forecast [flags] [<entity_id...>]

ARGUMENTS
  entity_id... string    Entity ID, with or without the weather. prefix; repeat for more (optional)

FLAGS
  --type choice              Forecast type (choices: daily, hourly, twice_daily) (default: "daily")
  --entity string            Entity ID or name; repeat for more
  --device string            Device ID or name; repeat for more
  --area string              Area ID or name; repeat for more
  --floor string             Floor ID or name; repeat for more
  --label string             Label ID or name; repeat for more
  --exclude-entity string    Entity ID or name to leave out; repeat for more
  --exclude-device string    Device ID or name to leave out; repeat for more
  --exclude-area string      Area ID or name to leave out; repeat for more
  --exclude-floor string     Floor ID or name to leave out; repeat for more
  --exclude-label string     Label ID or name to leave out; repeat for more

INHERITED FLAGS
  --socket string    Path to the bridge socket (default: $HA_BRIDGE_SOCK, then $XDG_RUNTIME_DIR/ha-bridge/ha-bridge.sock)
```
