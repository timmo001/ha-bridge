---
title: ha-bridge watch
description: Arguments and flags for every ha-bridge watch command.
sidebar:
  label: watch
---

<!-- Generated from src/index.ts by `mise run docs:gen`. Do not edit by hand. -->

Every `ha-bridge watch` command and its help, as `--help` prints it. Each also accepts the [global flags](/commands#global-flags).

## `ha-bridge watch`

Alias: `ha-bridge w`

```text
DESCRIPTION
  Print the state of every entity a target matches now and on every change

USAGE
  ha-bridge watch [flags] [<entity_id...>]

ARGUMENTS
  entity_id... string    Entity ID, such as light.desk; repeat for more (optional)

FLAGS
  --domain string            Only entities in this domain, such as light
  --device-class string      Only entities with this device class, such as temperature
  --json                     Print the full entity update as JSON
  --field string             Print only this field, such as state or attributes.brightness; repeat for more
  --bar-json                 Print one bar JSON object per state
  --icon string              Same as --text (default: "")
  --text string              Text template shown instead of the state, such as {attributes.brightness} (default: "")
  --text-on string           Text appended when the entity is on (default: "")
  --text-off string          Text appended when the entity is off (default: "")
  --tooltip string           Tooltip template when no on or off tooltip applies (default: "")
  --tooltip-on string        Tooltip when the entity is on (default: "")
  --tooltip-off string       Tooltip when the entity is off (default: "")
  --class string             Class template when no on or off class applies (default: "")
  --class-on string          Class when the entity is on (default: "")
  --class-off string         Class when the entity is off (default: "")
  --on-state string          State that counts as on; repeat for more (default: on)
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
