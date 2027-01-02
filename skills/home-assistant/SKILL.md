---
name: home-assistant
description: Look up how Home Assistant behaves in its docs and source, write automations and scripts the current way, preferring purpose-specific triggers, conditions and actions such as light.turned_on over templates, and organise what you add with labels, categories and areas. Use when explaining why an automation ran, how an integration, trigger, condition, action or entity state works, when writing or changing an automation, script or helper, or when adding or organising devices and entities.
license: Apache-2.0
compatibility: Needs search or fetch tools for the docs. Reading and changing a live Home Assistant needs the ha-bridge-cli skill, and a running bridge for what Home Assistant's own MCP tools don't do.
---

# Home Assistant

This skill is the reference half: how Home Assistant works and how to write for it. The `ha-bridge-cli` skill is the hands: it reads configs, state, history and logs, tests triggers and conditions, and saves automations and scripts. Load both when you diagnose or change a real home. When you have Home Assistant's own MCP tools and they answer you, use those first where one does the same as an `ha-bridge` command below; calling actions and reading state history stay with ha-bridge, and `ha-bridge-cli` says why and what else does. For the rest, use the `ha-bridge` Code Mode namespace's tools when there is one.

## Rules

- Check behaviour in the docs or Core's source, not memory. Home Assistant renames things and adds features every month: services became actions, `platform:` became `trigger:`, and triggers and conditions gained purpose-specific forms.
- Use current names and syntax: actions, not services, and `triggers`, `conditions` and `actions` keys with `trigger:` and `action:` in each item.
- Use what Home Assistant provides before a template. Prefer purpose-specific triggers, conditions and actions, then the general ones, and write a template only when none of them can express it (see below).
- Say which source you used, and say when the docs and the installed version may differ.

## Where to look

Use the search and fetch tools you have against the sites below, for example a web search limited to `site:home-assistant.io`, then fetch the page. Use the best way in that you find for each site.

| What | Where |
| --- | --- |
| An integration: its entities, actions, triggers, options and known limits | `https://www.home-assistant.io/integrations/<domain>/` |
| Triggers, conditions, actions, modes and templating in automations | `https://www.home-assistant.io/docs/automation/` (`trigger/`, `condition/`, `action/`, `modes/`, `templating/`) |
| Scripts and their actions | `https://www.home-assistant.io/docs/scripts/` |
| Templates | `https://www.home-assistant.io/docs/configuration/templating/` |
| Release notes, for when something changed | `https://www.home-assistant.io/blog/categories/release-notes/` |
| APIs, integration internals, architecture and frontend | `https://contributors.home-assistant.io/` (start at `llms.txt`; `/core/`, `/frontend/`, `/apps/`, `/architecture/`) |
| Current and former names of a term (service to action, add-on to app) | `https://contributors.home-assistant.io/glossary/` |
| Developer-facing changes to APIs and behaviour | `https://contributors.home-assistant.io/blog/` |

contributors.home-assistant.io replaced developers.home-assistant.io, whose links redirect there. Add `index.md` to any of its page URLs for Markdown, or read its source in the `home-assistant/contributors.home-assistant.io` repository on GitHub (`src/content/docs/<area>/`, blog posts in `src/content/blog/`) when you have a GitHub tool.

The docs' sources are in the `home-assistant/home-assistant.io` repository on GitHub (`source/_integrations/<domain>.markdown`, `source/_docs/...`), which are easier to read than the HTML when you have a GitHub tool.

The docs can lag behind Core. For what the installed version accepts, Core's source in `home-assistant/core` is the authority:

- `homeassistant/components/<domain>/triggers.yaml` and `conditions.yaml`: the purpose-specific triggers and conditions and their options.
- `homeassistant/components/<domain>/services.yaml`: each action's fields.
- `homeassistant/components/<domain>/strings.json`: the names the UI shows for all of them.

Read the tag for the installed version, such as `2026.10.0`, rather than `dev`. On installs with a Supervisor, `ha-bridge get update.home_assistant_core_update --field attributes.installed_version` gives it.

## Purpose-specific triggers and conditions

Home Assistant has triggers and conditions named for what they mean, such as `light.turned_on`, `door.opened`, `sun.sunrise` and `light.is_on`, alongside the general `state`, `numeric_state`, `sun` and `template` ones. They read better, take targets (entities, devices, areas, floors and labels) and cover cases that need several general triggers. Use the general ones only when none fits or the installed version doesn't have it.

They take a `target` and their settings under `options`:

```yaml
triggers:
  - trigger: light.turned_on
    target:
      area_id: office
    options:
      behavior: each # each, first or all lights in the target
      for: "00:01:00"
  - trigger: sun.sunrise
    options:
      offset:
        minutes: 30
      offset_type: after
conditions:
  - condition: light.is_on
    target:
      area_id: office
    options:
      behavior: any # any or all lights in the target
  - condition: sun.is_up
```

- Find what exists for a domain in its `triggers.yaml` and `conditions.yaml`, such as `light`: `turned_on`, `turned_off`, `brightness_changed`, `brightness_crossed_threshold`, and the conditions `is_on`, `is_off` and `is_brightness`. Many are named for device classes rather than domains: `door`, `window`, `garage_door`, `motion`, `occupancy`, `temperature`, `humidity`, `illuminance`, `power` and `battery`.
- They often handle edge cases a template would otherwise patch. Entity triggers such as `power.crossed_threshold` ignore changes from `unavailable` or `unknown`, so a device coming back online doesn't fire them; a `numeric_state` trigger needs a template condition on `trigger.from_state` for the same result. Check the trigger's code in `homeassistant/helpers/trigger/` when it matters.
- Before reaching for a template trigger, condition, value or action, look for a built-in that does the job: a purpose-specific trigger or condition, `numeric_state` or `state` with `attribute`, `for`, `not_from` or `not_to`, a domain's own action rather than a generic one, or a helper entity (such as a threshold, derivative or group). Keep templates for what genuinely needs one, such as message text built from several states.
- A trigger's `behavior` is `each` (fire for every target entity), `first` (when the first one changes) or `all` (when the last one does). A condition's is `any` or `all`.
- Before saving, try them on the live home: `ha-bridge condition test '<condition>'` checks a condition now, and `ha-bridge trigger watch '<trigger>'` prints each time a trigger fires. Then check the whole config with `ha-bridge automation config validate -f <file>` (or `script config validate`), which also catches entities and actions that don't exist. Save it with Home Assistant's own `automation__create_automation` or `automation__update_automation` (or the `script__` ones) when you have them, and with `ha-bridge automation config create` or `update` when you don't. Saving a config that takes Home Assistant down (one that restarts or stops it, reboots its host, restores a backup, or installs an update or presses a button that does one of those) goes through ha-bridge, whichever tools there are. ha-bridge's save names that in its permission; Home Assistant's tools have one permission for every config.

## Ask little of it

Home Assistant often runs on small hardware, such as a Raspberry Pi, and large answers cost it time and memory. In [home-assistant/core#188852](https://github.com/home-assistant/core/pull/188852), loading a day of history for 299 entities took 792 ms and 112 MB at its peak on the test machine, and still 654 ms and 46 MB with that change.

- Read only the configs the question needs, not every automation, script or dashboard. Find them with a search first.
- Ask for the history of the few entities and hours in question.
- Send one request after another, not many at once.
- Make several changes to one dashboard in one save, as each save writes the whole dashboard.

## Explaining what happened

- Start from the automation's own config (`automation__get_config`, or `ha-bridge automation config get <automation>`), which has the exact triggers, offsets and conditions. Don't infer an offset from timings.
- For one that didn't run, check it's on: `automation__list_automations` (or `ha-bridge get automation.<name>`) shows `off` for one that ignores its triggers and `unavailable` for one with an error in its config. A trace marked `not_triggered` is a trigger that noticed a change and didn't fire.
- Then its traces, when you have Home Assistant's own tools: `trace__list_traces` lists the last runs with what triggered each one and how it ended, and `trace__get_trace` shows each step, so you see the condition that stopped it. Only a few runs are kept, 5 for each way a run can end, and the list can be empty after a restart, so an empty list doesn't mean it never ran.
- Then the logbook (`logbook__get_events`, or `ha-bridge logbook get`) for what changed and what caused it: a person, an automation or an action. It covers the last 24 hours unless you give a `start_time`. For a numeric sensor, or for every change of a state, read `ha-bridge history get`.
- `sun.sun`'s state follows the sun's elevation, which Core only recalculates every few minutes (every 2 near the horizon), so its `last_changed` can be minutes after the real sunrise or sunset. For an event's exact time, read the history of `sensor.sun_next_rising`, `sensor.sun_next_setting`, `sensor.sun_next_dawn` or `sensor.sun_next_dusk`: the value before it moved on to the next day is when the event happened. Sun triggers fire at the calculated time plus any offset, not when `sun.sun` changes.
- Odd entity states, such as a cover reporting `closing` while its position rises or positions arriving late, come from the integration or the device, not from ha-bridge or the automation. Check the integration's docs page for known limits, and its issues on GitHub.

## Writing for a real home

- Ask before saving, changing or deleting an automation or script the user didn't ask for, and before running one with real-world effects.
- Updating an automation or script replaces the whole config, with Home Assistant's own tools and with ha-bridge. Start from what you read, change what's needed, and keep the `id` and `alias`.
- Only automations in `automations.yaml` and scripts in `scripts.yaml` can be changed this way. Ones in `configuration.yaml` or packages have to be edited in their files.
- When an automation picks between two sets of actions, use `if`, `then` and `else` rather than `choose`, as it's easier to read. Keep `choose` for three or more.

## Check what a change touches

Homes with the Spook integration can offer its tools over MCP (a `spook` Code Mode namespace, with names such as `spook__find_usages`). When you have them, check every change to a home with them, small ones included. They know what else depends on a thing, which one config on its own doesn't show.

1. **Before proposing,** find what depends on each thing the change alters: `find_usages` for an entity, script, helper, label or area, `xray_impact` for a device or for removing a device or entity, and `rename_impact` for a rename. Read the automations and scripts it lists that the change could affect, and run `list_ghosts` for a baseline.
2. **On the draft,** run `check_draft` with the whole new automation, script, scene or card, beside ha-bridge's validate. It finds entities that don't exist, states an entity is never in and outdated syntax. Fix what it finds in the parts you wrote, and mention the rest rather than changing it.
3. **After applying,** run `list_ghosts` again and compare it with the baseline. A new entry that names something you changed is a reference the change broke. `diagnose_automation` explains an automation that doesn't run when it should; stopping at its conditions is normal for one waiting for a date or time.

Say in the proposal what depends on the change and what the checks found, in a line or two. Spook's tools that save, replace or delete don't stand in for the user's approval: propose the change first, the same as with ha-bridge.

Without Spook, Home Assistant's own `search__get_related` lists the automations, scripts, scenes and groups that use an entity, device, area, floor or label. It skips dashboards, template helpers and automations disabled in the entity registry, so read those yourself. Without either, read the automations, scripts and dashboards likely to use it yourself, one at a time. Say what you couldn't check.

## Labels, categories and areas

An automation, script, helper or device you add or change isn't finished until it's organised: labels and areas make it something triggers, actions, dashboards and searches can target, and categories keep the settings lists readable. The `ha-bridge-cli` skill has the commands.

- Areas say where something is. A device has one and its entities follow it unless given their own. Automations, scripts and helpers take one too, for the room or machine they're about.
- Labels say what something is for, across rooms. Devices, entities, areas, automations, scripts and helpers can each have several.
- Categories group automations, scripts, scenes and helpers in their settings lists, one category per item. Each of those has its own set, so the automations' `Lighting` and the scripts' `Lighting` are different categories.

Follow the home's own scheme:

- Before picking, list the labels and the categories for the item's kind, and read how a similar item is organised. Reuse what's there. When nothing fits, propose a new label or category and ask before creating it.
- Put a label on the device when it fits the whole device. Its entities get the device's labels in targets and searches, so don't copy it onto each one. A smart plug for a lamp has `Lighting` and `Energy` on the device.
- Label an entity on its own when it belongs somewhere its device doesn't. A printer's device is labelled `Office equipment`, and its power and energy sensors also get `Energy`, so they sit with the home's other electricity sensors without the whole printer counting as energy. The same goes for a power or energy sensor in any large integration whose device is about something else, such as a computer, a server or a TV.
- Judge by what the entity measures, not its device class alone. A `power` binary sensor says whether something is on, and a phone's battery power or calories burned aren't the home's electricity.
- Give every automation and script a category, the labels for what it touches and why, and an area when it's about one place. An automation that turns on the hall light when the front door opens has the area `Hall`, the category `Lighting` and the labels `Lighting` and `Doors`; one that warns about low batteries anywhere has no area, the category `Maintenance` and the labels `Battery` and `Notification`.
- Helpers get an area and labels like any entity, and a category when the home uses helper categories.
- When a new device or integration appears, go through its entities: give the device its area and labels, and label the entities that belong elsewhere, such as its power and energy sensors.
- Show the area, labels and category in the change you put up for approval, alongside the config, and apply them in the same change. Offer to organise other items you find unlabelled rather than relabelling the home unasked.
- Target by label where a set of things shares a purpose: `target: label_id: energy` covers everything with that label, including what's added later, where a list of entities goes stale.
