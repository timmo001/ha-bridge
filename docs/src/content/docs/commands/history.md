---
title: ha-bridge history
description: Arguments and flags for every ha-bridge history command.
sidebar:
  label: history
---

<!-- Generated from src/index.ts by `mise run docs:gen`. Do not edit by hand. -->

Every `ha-bridge history` command and its help, as `--help` prints it. Each also accepts the [global flags](/commands#global-flags).

## `ha-bridge history`

```text
DESCRIPTION
  Read recorded entity history

USAGE
  ha-bridge history <subcommand> [flags]

INHERITED FLAGS
  --socket string    Path to the bridge socket (default: $HA_BRIDGE_SOCK, then $XDG_RUNTIME_DIR/ha-bridge/ha-bridge.sock)
```

## `ha-bridge history get`

```text
DESCRIPTION
  Print the target's states, one line per change: time, entity ID and state

USAGE
  ha-bridge history get [flags] [<entity_id...>]

ARGUMENTS
  entity_id... string    Entity ID, such as light.desk; repeat for more (optional)

FLAGS
  --start string             Start, as an ISO time or a duration before now, such as "2 hours" (default: "1 day")
  --end string               End, as an ISO time or a duration before now; now when left out
  --json                     Print JSON
  --domain string            Only entities in this domain, such as light
  --limit integer            Most states to print for each entity, newest kept (default: 1000)
  --attributes               Include attributes in --json
  --all-changes              Include changes to attributes only, for entities that leave them out by default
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
