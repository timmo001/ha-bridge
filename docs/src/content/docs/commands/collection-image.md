---
title: ha-bridge collection_image
description: Arguments and flags for every ha-bridge collection_image command.
sidebar:
  label: collection_image
---

<!-- Generated from src/index.ts by `mise run docs:gen`. Do not edit by hand. -->

Every `ha-bridge collection_image` command and its help, as `--help` prints it. Each also accepts the [global flags](/commands#global-flags).

## `ha-bridge collection_image`

```text
DESCRIPTION
  Image Collection actions. Needs Home Assistant 2027.1 or newer

USAGE
  ha-bridge collection_image <subcommand> [flags]

INHERITED FLAGS
  --socket string    Path to the bridge socket (default: $HA_BRIDGE_SOCK, then $XDG_RUNTIME_DIR/ha-bridge/ha-bridge.sock)
```

## `ha-bridge collection_image select-image`

```text
DESCRIPTION
  Show an image, which doesn't have to be in the collection

USAGE
  ha-bridge collection_image select-image [flags] <content_id> [<entity_id...>]

ARGUMENTS
  content_id string      Media source ID of the image, such as media-source://media_source/local/beach.jpg
  entity_id... string    Entity ID, with or without the image. prefix; repeat for more (optional)

FLAGS
  --content-type string      Content type to send; Home Assistant works the real one out itself (default: "image/jpeg")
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

## `ha-bridge collection_image select-first`

```text
DESCRIPTION
  Show the first image

USAGE
  ha-bridge collection_image select-first [flags] [<entity_id...>]

ARGUMENTS
  entity_id... string    Entity ID, with or without the image. prefix; repeat for more (optional)

FLAGS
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

## `ha-bridge collection_image select-last`

```text
DESCRIPTION
  Show the last image

USAGE
  ha-bridge collection_image select-last [flags] [<entity_id...>]

ARGUMENTS
  entity_id... string    Entity ID, with or without the image. prefix; repeat for more (optional)

FLAGS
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

## `ha-bridge collection_image select-next`

```text
DESCRIPTION
  Show the next image

USAGE
  ha-bridge collection_image select-next [flags] [<entity_id...>]

ARGUMENTS
  entity_id... string    Entity ID, with or without the image. prefix; repeat for more (optional)

FLAGS
  --wrap                     Wrap round at the end (default: stops there)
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

## `ha-bridge collection_image select-previous`

```text
DESCRIPTION
  Show the previous image

USAGE
  ha-bridge collection_image select-previous [flags] [<entity_id...>]

ARGUMENTS
  entity_id... string    Entity ID, with or without the image. prefix; repeat for more (optional)

FLAGS
  --wrap                     Wrap round at the end (default: stops there)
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

## `ha-bridge collection_image shuffle`

```text
DESCRIPTION
  Show a random image

USAGE
  ha-bridge collection_image shuffle [flags] [<entity_id...>]

ARGUMENTS
  entity_id... string    Entity ID, with or without the image. prefix; repeat for more (optional)

FLAGS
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
