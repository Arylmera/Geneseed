---
name: token-report
description: "Session token usage report — markdown tables of the context window: start-up baseline (harness, tools, skills), growth since, per-tool attribution, heaviest items. Use when the user asks about token or context usage, size or cost, 'how full is the context', 'what is eating my context' — even without the word 'token'."
---

# Token usage report

<!-- context: fork -->

> Generate the session's token usage breakdown — exact recorded totals, context
> window occupancy, and an estimated attribution of what filled it — as markdown
> tables, on any supported host.

Produce a token usage report for the current session by running the bundled
script, then present its markdown output to the user.

## How to run

Run the script that sits next to this SKILL.md:

```bash
node <this-skill-directory>/scripts/token_report.mjs
```

It auto-detects the host you are running on by locating session data and
picking the most recently active source:

| Host | Session data | Fidelity |
|---|---|---|
| Claude Code | `~/.claude/projects/<slug>/*.jsonl` | exact usage per request |
| IBM Bob | `~/.bob/projects/<slug>/*.jsonl` (Claude-shaped, `$BOB_CONFIG_DIR` honoured) | exact usage per request |
| OpenCode | `~/.local/share/opencode/opencode.db` (SQLite, v1.2+; pre-1.2 falls back to `storage/` JSON files) | exact `tokens` per request; child sessions attributed as subagents |
| OpenClaude | `~/.openclaude/projects/<slug>/*.jsonl` (Claude-shaped, `$OPENCLAUDE_CONFIG_DIR` honoured) | exact usage per request |

Useful flags: `--host claude|bob|openclaude|opencode` to force a host,
`--transcript <path>` / `--session <id>` for a specific session,
`--limit <tokens>` for the context-window limit used in the % columns
(default 200000), `--top <n>` for the heaviest-items list.

`--baseline` reports a different thing: the exact first-turn context of every
session in this project (Claude Code, Bob, OpenClaude), grouped by entry point
and model, with the floor and the median, and the newest sessions with their
host version, their MCP set (lettered, listed below the table) and the tool
schemas the host loaded whole. Use it when the user asks what the harness
weighs, or whether an update made it heavier. Relay its tables, and say which
group moved. Before you call a jump the harness's, check that the MCP set and
the tool schemas stayed the same across it: a host tool or a server coming and
going moves the first request as much as the harness does.

## What the report contains, and where the numbers come from

Two kinds of numbers — keep the distinction explicit when presenting:

1. **Exact numbers** come from the usage the host records with every request:
   session totals (output tokens, fresh input, cache reads/writes), the
   session-start baseline, and the current/peak context size. These are ground
   truth — never contradict them.
2. **Estimated attribution** (~4 characters per token) explains *what* fills
   the context: user messages, assistant replies, thinking, tool calls, and
   tool results grouped per tool. These are labeled estimates; keep them
   labeled that way.

The session-start baseline is the input-side token count of the very first
request — that is the harness (system prompt, tool schemas, skill/agent
listings, memory files) plus the user's first message. At the start of a
fresh session that is the whole story; later, the delta between current and
start context is the work processed since.

## Presenting the result

Relay the script's markdown tables directly — they are the deliverable.
After the tables, add a short interpretation in your own words: what is
consuming the most context, and one concrete suggestion if something stands
out (e.g. a single huge file read dominating, or heavy tool results that a
subagent could have absorbed instead). Do not pad the report with generic
advice when nothing stands out.

If the script errors or reports degraded fidelity (a host that stores its
sessions elsewhere, or records no usage), say so plainly and fall back to
reporting what you know: rough context size from any usage information
available to you, and a qualitative breakdown of what has happened this
session. Do not invent exact numbers.

## Self-improvement

If the script failed to find this host's session data, or a host changed its
storage schema, note the observed layout and fix `scripts/token_report.mjs`
(or record the finding in memory for the next run) before closing out.
