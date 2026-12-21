---
group: reference
order: 3
title: "Environment variables"
kind: "concept"
section: "CLI & environment"
description: "Where Geneseed installs, how the CLI and console behave, and where the other variables are listed."
---
The environment variables Geneseed reads, grouped by what they change. None is required: an install works with all of them unset. Set one in your shell profile (or your tool's environment) when you need to move a default.

"Plugin" means one of the OpenCode plugins — see [OpenCode plugins](opencode-plugins.md). "Hook" means `geneseed-hook`, the small binary your tool's settings call on Claude Code, Bob, OpenClaude and Antigravity (see the [glossary](glossary.md)).

The variables that steer context injection and memory are on [Context and memory variables](env-context.md).

## Where things install

Where Geneseed writes an install, and what an upgrade re-renders.

| Variable | Read by | Effect |
| --- | --- | --- |
| `GENESEED_HOME` | build / hooks | Directory holding the hook shim `bin/geneseed-hook` (default `~/.geneseed`). Change it, then rebuild, so the emitted hooks point at the new location. |
| `GENESEED_ACTIVITY` | hooks, OpenCode plugin | `off` (or `0`, `false`, `no`) stops the activity writer; the hooks then load none of its code. Absent means on. See [geneseed-activity](plugin-activity.md). |
| `GENESEED_NO_USAGE` | hooks, OpenCode guard and learn plugins, web console | Any value stops the usage counter: no skill or subagent call, and no typed `/<skill>`, is appended to `notebook/usage.jsonl`, no finished subagent to `notebook/agent-runs.jsonl`, and the console reports the counter as off. |
| `GENESEED_LLM_TIMEOUT` | `learn` hook | Seconds the `learn` hook waits for the model CLI before it stops it and drops the partial reply (default 120; anything but a positive number means the default). |
| `GENESEED_HOOK_TAP` | hooks | An absolute directory outside any repository. Every hook call then writes one file there, `<host>-<event>-<n>.json`, holding the payload's shape: keys kept, every string replaced by its type and length. For recording what a host really sends; unset, nothing is written. A directory inside a git worktree is refused. See [Verify it works](../guides/verify.md#bob-by-hand). |
| `GENESEED_NO_SHIM_CHECK` | CLI | `1` silences the warning every `geneseed` command prints when the hook shim points at a path that no longer exists. For scripted callers; the `status` gates row still says `DEAD`. |
| `OPENCODE_CONFIG_DIR` | OpenCode emits, `diff`, plugins | OpenCode's config dir — where the global install is written. OpenCode still loads `$XDG_CONFIG_HOME/opencode` beside it, so `status` and `doctor` warn when both hold a Geneseed install. |
| `XDG_CONFIG_HOME` | every emit, hooks, plugins, web console | The base of the [shared tier](../concepts/shared-tier.md), `$XDG_CONFIG_HOME/geneseed` (default `~/.config/geneseed`), on every host. Also used when `OPENCODE_CONFIG_DIR` is unset: the install goes to `$XDG_CONFIG_HOME/opencode` (default `~/.config/opencode`). |
| `CLAUDE_CONFIG_DIR` | Claude Code emits, hooks, lifecycle verbs | Claude Code's config dir (default `~/.claude`) — where the global install is written. A Geneseed install left in `~/.claude` is still treated as a global, never as a project at your home folder. |
| `BOB_CONFIG_DIR` | Bob emits | Bob's config dir (default `~/.bob`). |
| `OPENCLAUDE_CONFIG_DIR` | OpenClaude emits | OpenClaude's own config-dir variable (default `~/.openclaude`); also moves `.openclaude.json`. |
| `GENESEED_EMIT` | `geneseed upgrade` | Which emit target to re-render (e.g. `opencode-global`). Unset, it is read from the install's `.geneseed-emit` marker, else the plain bundle. |
| `GENESEED_OUT` | `geneseed upgrade` | Bundle location for a plain-bundle install (default `Harness/` beside the checkout). |
| `GENESEED_ROOT` | `geneseed upgrade` | Project root for that bundle (default: the bundle's parent). |
| `GENESEED_PRIMARY` | `geneseed build` | `1` also emits the primary orchestrator agent (OpenCode). |
| `GENESEED_COMMANDS` | `geneseed build` | `1` also emits the `/slash` command layer (OpenCode). |
| `GENESEED_NO_SEED` | `geneseed build` | `1` skips seeding `<git root>/.geneseed/protected-checks.txt` on a project emit. For sandbox emits (the golden test matrix); `validate` and `doctor` never seed. |

## OpenCode plugin variables

Each OpenCode plugin's page lists its own switches: [guard](plugin-guard.md) (`GENESEED_GUARD`, `GENESEED_GATE_TIMEOUT_S`), [notify](plugin-notify.md) (`GENESEED_NOTIFY`, `GENESEED_NOTIFY_MIN_SECONDS`, `GENESEED_NOTIFY_TITLE`), [ponytail](plugin-ponytail.md) (`GENESEED_PONYTAIL`), [workflow](plugin-workflow.md) (`GENESEED_WORKFLOWS_DIR`) and [activity](plugin-activity.md) (`GENESEED_ACTIVITY`). `GENESEED_DEBUG=1` makes every plugin but guard and learn (which always log) say what it decided. Context, notify, ponytail and activity write to stderr; guard, learn and workflow write to OpenCode's own log on OpenCode 1 (service `geneseed-<name>`) and to stderr on OpenCode 2. `OPENCODE_DISABLE_LSP_DOWNLOAD` belongs to OpenCode itself: see [Language servers](../concepts/lsp.md).

## Web console and CLI

How the `geneseed` command behaves and prints.

| Variable | Read by | Effect |
| --- | --- | --- |
| `GENESEED_NO_WEB` | `geneseed` (bare) | Any value stops bare `geneseed` opening the web console; it prints the command list instead. |
| `GENESEED_NODE` | `./geneseed`, `geneseed.cmd`, `install` scripts | Node interpreter to run (default `node` on PATH). |
| `GENESEED_TUI_ASCII` | CLI output | Pure-ASCII output: no box-drawing or emoji. |
| `GENESEED_TUI_PLAIN` | CLI output | Drop emoji and animation. |
| `WT_SESSION`, `TERM_PROGRAM`, `ConEmuANSI`, `COLORTERM`, `TERM` | CLI output | Windows only: the terminal is modern, and the CLI prints emoji, when `WT_SESSION`, `TERM_PROGRAM` or `COLORTERM` is set, `ConEmuANSI` is `ON`, or `TERM` contains `xterm` or `mintty`. With none of them, the CLI takes the console for plain conhost and prints symbols. Other platforms always get emoji. |
| `GENESEED_NO_ANIM` | install animation | Disable the themed install animation. |
| `NO_COLOR` | `geneseed status`, install animation | Any non-empty value disables colour and the animation. It wins over `FORCE_COLOR`. |
| `FORCE_COLOR` | `geneseed status` | Any value but `0` or `false` colours the status panel and draws its box, even through a pipe. It never turns on the animation off a terminal. |
| `TERM` | `geneseed status`, install animation | `dumb` turns colour off, except on Windows, where `TERM` does not configure the console. On a terminal other than Windows, an unset or `dumb` `TERM` also turns the animation off. |
| `GENESEED_LOG` | `geneseed upgrade` | Install/upgrade log path (default `~/.geneseed-install.log`). |
| `GENESEED_NET_TIMEOUT` | `geneseed upgrade` | Seconds before the network fetch gives up (default 120, minimum 30). |
