---
group: concepts
order: 7
title: "Hook gates, settings and the shim"
kind: "concept"
section: "Harness"
description: "Gates fail closed, the settings files hooks are written to, Bob, OpenClaude and Antigravity, and the hook shim."
---
How Geneseed's [hooks](hooks.md) behave when something goes wrong, where they are written on each host, and the one file they all run through.

## Gates fail closed, and leave a trace

If a gate cannot evaluate a call — an unreadable payload, a bug — it asks, with the error as its reason, rather than silently letting the call through. Every prompt a gate raises adds one line to `notebook/gates.jsonl` in the install: the time, the verb, the rule, the working directory, the gate text id (`discard-work`, `outbound`), the session id, and a target that says only where — a file gate's path, or a shell gate's command head (`git reset --hard`, `npm publish`) — masked for credentials and capped at 120 characters. It never holds the rest of the command or the content. Past 256 KiB the file is renamed to `notebook/gates.1.jsonl` and a new one starts. The done gate and the risk card add a line when they send the agent back, and the OpenCode guard when it blocks. `geneseed status` counts the lines by what happened: *asked you* (a prompt to you), *sent the agent back* (the done gate or the risk card kept the turn going), *blocked* (the call was refused: the OpenCode guard, every gate on Bob, the relay and ownership refusals), and *turn ended unproven* (the done gate let the turn end with its proof unjudged). `geneseed gates [--since 7d] [--json]` lists each event, newest first, with the rule's principle name. Both read `notebook/gates.1.jsonl` too, when it exists.

```bash
geneseed status
```

In an [excluded folder](exclusions.md), every hook of a global install exits silently. And a global install's `context`, `git-gate` and `learn` hooks stand down when the session's project folder (the one the session started in, not a parent of it) has its own live per-repo install of the same host that wires the same hook, so nothing is injected, asked or learned twice. The usage count of `tool-gate` and `activity` stands down in the same case, so a call is counted once ([What the usage count records](hooks.md#what-the-usage-count-records)); those two hooks still do the rest of their work. A per-repo install that is deactivated, or whose hooks were never wired, does not count: the global hook keeps running. Neither does one whose hook settings file git tracks (every install git-ignores it, so a tracked one came with a clone), or whose recorded hooks do not run this machine's hook shim with that install's own `--root`. Beside a per-repo install, the global `git-gate` skips only its commit and push ask: the catastrophic, real-loss, root-scan, outward-facing-act, key-file and shell-write checks still ask. On Antigravity, which runs a global and a project `hooks.json` both, the global `tool-gate` leaves the whole call to the project's, so you get one prompt and not two, but only when that project install passes the same tests and its `tool-gate` switches none of the secrets, deletion, root-scan and External Gate checks off. The project's gate is the same binary, so it runs every check the global would have. Otherwise the global keeps judging, and a call can ask twice. `GENESEED_STACK_GLOBAL=1` keeps both.

## Where they are written

| Host | Global | Per repo |
| --- | --- | --- |
| Claude Code | `~/.claude/settings.json` | `.claude/settings.local.json` |
| OpenClaude | `~/.openclaude/settings.json` | `.openclaude/settings.local.json` |
| Bob | `~/.bob/settings/settings.json` | `.bob/settings.json` |
| Antigravity | `~/.gemini/config/hooks.json` | `.agents/hooks.json` |

Per repo, Claude Code and OpenClaude hooks go into the **local**, untracked settings file: the hook commands contain paths on your machine, and the team-shared `settings.json` would hand every teammate broken hooks. Antigravity's project `hooks.json` holds the same paths, so the install git-ignores it.

The merge is surgical. Every other key and every hook of your own survive, and the install manifest records exactly which hook groups are Geneseed's, so an upgrade replaces and an uninstall removes only those.

## Bob and OpenClaude

**OpenClaude** is a Claude Code fork: it gets the same hooks and the same prompts, unchanged.

**Bob** has its own contract. It uses Claude's event names but ignores a hook's output before a tool call — the only way to refuse is exit code 2 — and it has no `SubagentStop`. Bob does document a regex matcher on the tool name, but Geneseed wires none: Bob's tool list and regex dialect are unverified, and a wrong matcher would silence the gate. Bob 2.2.3 does have `PreCompact` and `PostCompact`, but Geneseed does not wire them yet. So Bob gets four hooks:

- `SessionStart` → `geneseed-hook context`.
- `PreToolUse` → `geneseed-hook tool-gate`, the git gate and the rule gate fused into one command that decides from the shape of the call. (On Claude Code and OpenClaude the same verb only counts skill and subagent calls: see [Hooks](hooks.md).) It **blocks** (exit 2) exactly the rules whose Bob cell says *block* in [Rule enforcement, by host](enforcement-table.md). The commit/push check and a shell write to a rule store become a warning line, because a hard block would leave Bob unable to commit at all; an admin merge (`gh pr merge --admin`) warns too, while a publish or a release is blocked, to be done outside Bob. A tool the hook does not know, an MCP tool called through `use_mcp_tool` included, is read whole: every string of the call for a credential, every path-shaped string for the gated files, and a `command` among its arguments as a shell command. The [ownership](ownership.md) gate also exits 2, but only once per session and repo: the same write passes after the developer answers.
- `Stop` → `geneseed-hook learn`. Bob's `Stop` carries no transcript, so nothing is learned there; the [change report](hooks.md#the-change-report) still runs.
- `UserPromptSubmit` → `geneseed-hook activity`, which records the turn for the Activity view.

What was checked against each host itself is in [What is verified](host-matrix.md#what-is-verified). If a hook does not fire, the same rules still reach the agent through the instructions file.

## Antigravity

**Antigravity** answers in its own JSON: `{"decision": "force_ask"}` prompts you in an interactive session and is refused automatically in a headless `agy -p` run, and `{"decision": "deny"}` blocks. Its hooks are one `"geneseed"` entry in `hooks.json`, merged by value, so your own hooks stay:

- `SessionStart` → `geneseed-hook context`.
- `PreToolUse`, matcher `*` → `geneseed-hook tool-gate`, the same fused gate as Bob's, reading Antigravity's payload. Every ask is a `force_ask`, and the [ownership](ownership.md) gate is a `deny`, once.
- `Stop` → `geneseed-hook learn`: the done gate (a `continue`, only when the turn ended with `terminationReason` `NO_TOOL_CALL`), the [change report](hooks.md#the-change-report) and the distil.

Antigravity lets a tool call through when a hook cannot run, so the gate's command ends in a shell tail that prints a `deny` when the gate does not start: it fails closed rather than open. A gate that hangs past its `timeout` still lets the call through. See [Install for Google Antigravity](../guides/install-antigravity.md).

## The hook shim

Hooks run with your project as the working directory, so each command needs an absolute path. Rather than write the Node path and the Geneseed checkout path into every settings file, every hook points at one stable file, the **hook shim**: `~/.geneseed/bin/geneseed-hook` (`geneseed-hook.cmd` on Windows). The shim holds those two paths; your settings hold none. Set `GENESEED_HOME` to keep it somewhere other than `~/.geneseed`.

Every build rewrites the shim, so moving the checkout and running one build repairs every install at once.

**A stale shim fails silently.** Hooks report through their output and exit 0 on every path — that is what keeps a broken hook from breaking your tool calls. The flip side: if the shim points at a checkout that no longer exists, every hook on the machine stops working and nothing tells you. The agent simply stops getting project context and the gates stop asking. Antigravity is the exception for the gate: its `PreToolUse` command fails, so every tool call fails until a build repairs the shim. `geneseed doctor` checks the shim; a build repairs it.

```bash
geneseed doctor
```

See [Hook, context and memory problems](../reference/troubleshoot-hooks.md).

## Cost

The hook program is small on purpose: it runs on every tool call. `AGENTS.md` in the repository, under "The hook path is paid on every tool call", gives the command that measures what it adds and the current figure.
