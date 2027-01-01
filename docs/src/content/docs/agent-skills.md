---
title: Agent skills
description: Teach coding agents to use ha-bridge, and to read these docs, with Agent Skills.
---

[Agent Skills](https://agentskills.io) give coding agents, such as Claude Code, OpenCode and Codex, instructions they load when a task needs them. ha-bridge has three for using it.

Install the two for working with Home Assistant with the [Skills CLI](https://skills.sh):

```bash
npx skills add timmo001/ha-bridge --skill ha-bridge-cli --skill home-assistant
```

Or in Claude Code, which installs both:

```text
/plugin install ha-bridge --marketplace timmo001/ha-bridge
```

The release tarballs also carry both skills beside the binary, in `skills/ha-bridge-cli` and `skills/home-assistant`, so they always match the version you installed. With [mise](https://mise.jdx.dev), point your agent at the `skills` folder in `mise where github:timmo001/ha-bridge`.

## ha-bridge-cli

`ha-bridge-cli` teaches an agent to use the CLI: finding the right command and flags, calling actions, reading and watching state, feeding bars and scripts, reading and changing [automation](/actions/automations#reading-and-changing-configs) and [script](/actions/scripts#reading-and-changing-configs) configs, [labels, categories and areas](/using/registries), and reading, watching and searching [logs](/using/logs) to diagnose a problem or confirm a fix. It also sets rules, such as asking before actions with real-world effects and redacting logs before they leave the machine.

The skill needs the `ha-bridge` CLI and a [running bridge](/running). It points agents at these docs, through the docs MCP server when it's connected. It also covers running [inside a Home Assistant app](/configuration#inside-a-home-assistant-app), where the app runs the bridge and there's no systemd.

When an agent also has Home Assistant's own tools, through its [MCP server](https://www.home-assistant.io/integrations/mcp_server/), the skill has it use those first: for automations, scripts, scenes and dashboards, for traces, logs and the logbook, and for updates and backups. ha-bridge does what they don't cover, such as state history, waiting for a change and testing a trigger. Actions still go through ha-bridge, because its permission names each action. Saving a config that takes Home Assistant down (one that restarts or stops it, reboots its host, restores a backup, or installs an update or presses a button that does one of those) goes through ha-bridge, whichever tools there are. ha-bridge's save names that in its permission; Home Assistant's tools have one permission for every config.

## home-assistant

`home-assistant` teaches an agent where to look up how Home Assistant behaves, in its docs at home-assistant.io and contributors.home-assistant.io and in Core's source, and to write automations and scripts the current way, preferring purpose-specific triggers and conditions such as `light.turned_on` and `light.is_on`. It also covers explaining why an automation ran when it did, such as reading sun event times from the `sensor.sun_next_*` history rather than `sun.sun`.

It's the reference half of the pair: `ha-bridge-cli` covers reading, testing and saving on a live home, with Home Assistant's own tools or ha-bridge. It needs search or fetch tools for the docs.

## The docs skill

This site serves a skill that points agents at these docs rather than what they remember, at [/.well-known/agent-skills/home-assistant-bridge/SKILL.md](https://ha-bridge.timmo.dev/.well-known/agent-skills/home-assistant-bridge/SKILL.md). It lists every page and the ways to read them: any page as Markdown by adding `.md` to its URL, [llms.txt](https://ha-bridge.timmo.dev/llms.txt), and the MCP server at `https://ha-bridge.timmo.dev/mcp`, with `search_docs` and `get_page`.

## OpenCode plugin

The OpenCode plugin in `packages/opencode` adds an `ha-bridge` Code Mode namespace: typed tools for reading entities, history, logs and configs, rendering templates, testing conditions, searching, calling actions, and managing labels, categories and device and entity areas. Load it from the repository in your OpenCode config:

```json
{
  "plugins": ["github:timmo001/ha-bridge#main::path:packages/opencode"]
}
```

It reads its tools from `ha-bridge agent tools --json` and runs each with `ha-bridge agent call`, so they always match the `ha-bridge` on your `PATH`. It needs a [running bridge](/running), and leaves the namespace out when the bridge's socket isn't there. Each write, such as `call_action`, checks a permission, so your rules can ask about it or deny it. OpenCode allows it unless a rule says otherwise. "Always allow" covers one action, event type, config domain or category scope.

Your permission rules can match what a write acts on. The permission's action is `ha-bridge.write` and the tool, and its resources are named like this:

| Call | Resource |
| --- | --- |
| Any action | `ha-bridge_call_action light.turn_on` |
| `update.install` and `button.press`, once for each target | `ha-bridge_call_action update.install update.lamp_firmware` |
| The same, for Home Assistant's own updates and restart buttons | `ha-bridge_call_action update.install update.home_assistant_core_update takes-home-assistant-down` |
| The same, for an area or anything else that can't be checked | `ha-bridge_call_action update.install area:kitchen unchecked` |
| An automation or script that takes Home Assistant down, when run | `ha-bridge_call_action script.turn_on takes-home-assistant-down` |
| The same, when saved | `ha-bridge_update_entity_config script takes-home-assistant-down` |
| An automation or script from a blueprint, when run or saved | `ha-bridge_call_action automation.trigger blueprint` |

Actions, entity IDs and other targets are in lower case, however they were typed.

**Check your older rules for `update.install` and `button.press`.** Their resources used to end at the action, and now name the target too. A rule for exactly `ha-bridge_call_action update.install` or `ha-bridge_call_action button.press` no longer matches anything, so your other rules decide instead. A `deny` no longer blocks: the call runs unless another rule asks or denies, because OpenCode's agents allow by default. An `allow`, or an "always allow" you gave before, no longer applies. End the resource in a space and `*` to cover every target, and put a `deny` after any broader `allow`, because the last matching rule wins:

```json
{
  "permissions": [
    {
      "action": "ha-bridge.write *",
      "resource": "ha-bridge_call_action update.install *",
      "effect": "deny"
    },
    {
      "action": "ha-bridge.write *",
      "resource": "ha-bridge_call_action button.press *",
      "effect": "deny"
    }
  ]
}
```

An `allow` written this way covers Home Assistant's own updates and restart buttons as well.

For `update.install` and `button.press`:

- Home Assistant's own are the Core, Supervisor and operating system updates, and restart buttons for Home Assistant or its host. They're told apart by integration and device, so renaming an entity doesn't matter. A device's own restart button isn't one, and neither is one from another integration for the machine Home Assistant runs on, such as Proxmox VE's.
- A target that isn't one entity ID keeps its kind and ends in `unchecked`: `area:kitchen`, `device:<id>`, `floor:<id>`, `label:<id>`, `group:<name>` for a `group` entity, `name:<text>` for an entity given by name, `none` without a target, and `unknown` for anything else.
- An entity ends in `unchecked` too when it can't be read, is a template entity, isn't an update for `update.install` or a button for `button.press`, or is another button of Home Assistant's own, such as Spook's reload button.
- "Always allow" saves only the targets without an ending.

For automations and scripts:

- One takes Home Assistant down when its config restarts or stops Home Assistant, reboots or shuts down its host, or restores a backup. What it installs with `update.install` or presses with `button.press` is told apart as above.
- It ends in `blueprint` when it comes from a blueprint and nothing in the blueprint's inputs takes Home Assistant down. The blueprint itself isn't read, so an input that's only the name of such an action counts as running it, and an update or button entity as installing or pressing it.
- It ends in `unchecked` when its config can't be read, has a templated action that could be one of these, or installs or presses something that ends in `unchecked` above, or when `script.turn_on`, `script.toggle` or `automation.trigger` doesn't name one entity ID.
- The ending is a second resource beside the usual one, and OpenCode needs both allowed.
- `script.<name>` is read as the script with that ID. If you've changed a script's entity ID, its action keeps the old name, so the script is looked up in the entity registry. It ends in `unchecked` when that fails, and another script with that entity ID is never read in its place.
- `homeassistant.turn_on` and `homeassistant.toggle` check scripts named by entity ID, and end in `unchecked` for a `group` entity, `all` or an entity given by name, which could be a script. Scripts in an area, device, floor or label aren't checked.
- Scripts that a config runs aren't looked into, and neither are device actions, such as a button pressed with `type: press` instead of `button.press`.

To be asked every time, use `policies` rather than an `ask` permission: `ask` stops asking after "always allow", and a terminal set to accept permissions by itself accepts it. A denied `experimental.tool.auto` always waits for your answer. This asks before anything that takes Home Assistant down, and before installing or pressing anything that isn't one readable entity:

```json
{
  "policies": [
    {
      "action": "experimental.tool.auto",
      "resource": "ha-bridge.*:ha-bridge_call_action homeassistant.restart",
      "effect": "deny"
    },
    {
      "action": "experimental.tool.auto",
      "resource": "ha-bridge.*:ha-bridge_call_action homeassistant.stop",
      "effect": "deny"
    },
    {
      "action": "experimental.tool.auto",
      "resource": "ha-bridge.*:ha-bridge_call_action hassio.host_*",
      "effect": "deny"
    },
    {
      "action": "experimental.tool.auto",
      "resource": "ha-bridge.*:ha-bridge_call_action hassio.restore_*",
      "effect": "deny"
    },
    {
      "action": "experimental.tool.auto",
      "resource": "ha-bridge.*:ha-bridge_* takes-home-assistant-down",
      "effect": "deny"
    },
    {
      "action": "experimental.tool.auto",
      "resource": "ha-bridge.*:ha-bridge_* unchecked",
      "effect": "deny"
    }
  ]
}
```

The last one covers areas, devices, floors, labels, groups, names, and automations and scripts that can't be checked. To pick some of them, name the kind, such as `ha-bridge.*:ha-bridge_call_action update.install area:*`.

## Working on ha-bridge

The repository has its own skills for changing ha-bridge, in `.agents/skills`: adding commands and RPCs, the docs, the `@timmo001/effect-ha` library, releases and reviews. Agents working in a checkout pick them up from there.
