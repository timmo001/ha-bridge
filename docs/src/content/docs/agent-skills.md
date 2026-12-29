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

When an agent also has Home Assistant's own tools, through its [MCP server](https://www.home-assistant.io/integrations/mcp_server/), the skill has it use those first and ha-bridge for what they don't cover, such as state history, the logbook and waiting for a change. Actions still go through ha-bridge, because its permission names each action.

## home-assistant

`home-assistant` teaches an agent where to look up how Home Assistant behaves, in its docs at home-assistant.io and contributors.home-assistant.io and in Core's source, and to write automations and scripts the current way, preferring purpose-specific triggers and conditions such as `light.turned_on` and `light.is_on`. It also covers explaining why an automation ran when it did, such as reading sun event times from the `sensor.sun_next_*` history rather than `sun.sun`.

It's the reference half of the pair: `ha-bridge-cli` does the reading, testing and saving. It needs search or fetch tools for the docs.

## The docs skill

This site serves a skill that points agents at these docs rather than what they remember, at [/.well-known/agent-skills/home-assistant-bridge/SKILL.md](https://ha-bridge.timmo.dev/.well-known/agent-skills/home-assistant-bridge/SKILL.md). It lists every page and the ways to read them: any page as Markdown by adding `.md` to its URL, [llms.txt](https://ha-bridge.timmo.dev/llms.txt), and the MCP server at `https://ha-bridge.timmo.dev/mcp`, with `search_docs` and `get_page`.

## OpenCode plugin

The OpenCode plugin in `packages/opencode` adds an `ha-bridge` Code Mode namespace: typed tools for reading entities, history, logs and configs, rendering templates, testing conditions, searching, calling actions, and managing labels, categories and device and entity areas. Load it from the repository in your OpenCode config:

```json
{
  "plugins": ["github:timmo001/ha-bridge#main::path:packages/opencode"]
}
```

It reads its tools from `ha-bridge agent tools --json` and runs each with `ha-bridge agent call`, so they always match the `ha-bridge` on your `PATH`. It needs a [running bridge](/running), and leaves the namespace out when the bridge's socket isn't there. Writes, such as `call_action`, ask first, and "always allow" covers one action, event type, config domain or category scope.

Your permission rules can match what a write acts on. The permission's action is `ha-bridge.write` and the tool, and its resources are named like this:

| Call | Resource |
| --- | --- |
| Any action | `ha-bridge_call_action light.turn_on` |
| `update.install` and `button.press`, once for each target | `ha-bridge_call_action update.install update.lamp_firmware` |
| An automation or script that takes Home Assistant down, when run | `ha-bridge_call_action script.turn_on takes-home-assistant-down` |
| The same, when saved | `ha-bridge_update_entity_config script takes-home-assistant-down` |

- Actions, entity IDs and other targets are in lower case, however they were typed.
- A target that isn't one entity ID keeps its kind: `area:kitchen`, `device:<id>`, `floor:<id>`, `label:<id>`, `group:<name>` for a `group` entity, `name:<text>` for an entity given by name, `none` without a target, and `unknown` for anything else. "Always allow" saves only the targets named.
- An automation or script takes Home Assistant down when its config restarts or stops Home Assistant, reboots or shuts down its host, restores a backup, or installs an update for Home Assistant or for anything that isn't one entity ID. The name is added to the usual one, and OpenCode needs both allowed.
- It ends in `unchecked` instead when the config can't tell: it can't be read, comes from a blueprint, or names an action with a template, or the call doesn't name one entity ID. Scripts that a config runs aren't looked into.

For example, this always asks before Home Assistant's own updates, and leaves other updates to your other rules:

```json
{
  "permissions": [
    {
      "action": "ha-bridge.write *",
      "resource": "ha-bridge_call_action update.install update.home_assistant_*",
      "effect": "ask"
    }
  ]
}
```

## Working on ha-bridge

The repository has its own skills for changing ha-bridge, in `.agents/skills`: adding commands and RPCs, the docs, the `@timmo001/effect-ha` library, releases and reviews. Agents working in a checkout pick them up from there.
