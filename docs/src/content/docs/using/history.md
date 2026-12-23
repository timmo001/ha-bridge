---
title: History and logbook
description: Read recorded entity history and logbook entries, and watch new logbook entries.
---

## History

`history get` prints the recorded states of the target's entities, one line per change, with the time, entity ID and state:

```bash
ha-bridge history get sun.sun --start "2 days"
ha-bridge history get --area office --start 2026-10-01T00:00:00Z --end 2026-10-02T00:00:00Z
```

`--start` and `--end` take an ISO time or a duration before now, such as `2 hours` or `3 days`. `--start` defaults to `1 day` and `--end` to now. Times are printed in UTC.

`history get` prints up to 1,000 states for each entity and keeps the newest. When it leaves out older ones, it says so on standard error, with the time each entity is complete from. Use `--limit` for another number.

The time an entity was gone from Home Assistant isn't shown: its last state before it was removed is followed by the first one after it came back.

`--json` prints the history as one JSON object, keyed by entity ID, with each state's `state`, `last_changed` and `last_updated`. The JSON doesn't say when older states were left out, so a script has to read standard error for that. `--attributes` adds each state's `attributes`, which makes long histories much larger. `--all-changes` also includes changes to attributes alone, for entities whose attribute changes Home Assistant leaves out by default, such as climate entities.

## Logbook

`logbook get` prints logbook entries, one per line, with the time and the entry. Give a target to see only its entities and devices; without one, it prints every entry:

```bash
ha-bridge logbook get --start "1 hour"
ha-bridge logbook get --device "Front door" --start "1 week" --json
```

It takes the same `--start`, `--end` and `--json` flags as `history get`, and keeps the newest 1,000 entries unless `--limit` says otherwise. When it leaves out older ones, it says so on standard error, with the time the entries are complete from. As with history, the JSON doesn't say it.

`--domain` prints only entries about that domain's entities. Entries that aren't about an entity, such as Home Assistant starting, are left out, even when they belong to the domain. With `--domain` and no target, entries about entities Home Assistant no longer has are left out too.

## Large ranges

The bridge reads history one entity at a time and at most a day at a time, and the logbook an hour at a time at first, with longer pieces when little happened. It starts with the newest and stops at the limit, so a long range doesn't make Home Assistant build one large reply.

## Watch the logbook

`logbook watch` prints new entries as they happen, for a target or for everything. After the bridge reconnects, it carries on from that moment, so it doesn't repeat entries:

```bash
ha-bridge logbook watch --area kitchen
```

`logbook log` adds an entry; see [System](/actions/system#logbook-and-system-log).
