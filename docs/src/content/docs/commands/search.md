---
title: ha-bridge search
description: Arguments and flags for every ha-bridge search command.
sidebar:
  label: search
---

<!-- Generated from src/index.ts by `mise run docs:gen`. Do not edit by hand. -->

Every `ha-bridge search` command and its help, as `--help` prints it. Each also accepts the [global flags](/commands#global-flags).

## `ha-bridge search`

```text
DESCRIPTION
  Search Home Assistant entities, devices and areas, and ha-bridge commands

USAGE
  ha-bridge search [flags] [<query...>]

ARGUMENTS
  query... string    Words to search for, such as kitchen lamp; leave out to list everything the target and filters match (optional)

FLAGS
  --kind choice              Only return this kind; repeat for more (default: all) (choices: entity, device, area, command)
  --domain string            Only entities in this domain, such as light, and the devices, areas and commands for it
  --device-class string      Only entities with this device class, such as temperature, and their devices and areas
  --limit integer            Most results to show (default: 20)
  --page integer             Show this page of --limit results, starting at 1
  --json                     Print the results as JSON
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
