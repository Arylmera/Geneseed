---
group: reference
order: 4
title: "Context and memory variables"
kind: "concept"
section: "CLI & environment"
description: "The variables that steer what loads at session start and where memory is written."
---
The environment variables that steer context injection and memory. None is required. The rest are on [Environment variables](environment.md).

"Plugin" means one of the OpenCode plugins — see [OpenCode plugins](opencode-plugins.md). "Hook" means `geneseed-hook`, the small binary your tool's settings call on Claude Code, Bob, OpenClaude and Antigravity (see the [glossary](glossary.md)).

## Context injection

What gets loaded into the agent's context at session start — your project's docs and your machine wiki. See [Project context](../guides/project-context.md).

| Variable | Read by | Effect |
| --- | --- | --- |
| `GENESEED_CONTEXT` | context plugin, context hook | Explicit `context.json` manifest path; overrides discovery. |
| `GENESEED_ROOT` | context hook | Repo root to discover docs from (default: the current directory). |
| `GENESEED_WIKI` | context + guard plugins, context hook, web console | Explicit `geneseed-wiki.jsonc` path (default `$GENESEED_HARNESS/geneseed-wiki.jsonc`, else beside the install, else the [shared tier](../concepts/shared-tier.md) on a global install). |
| `GENESEED_STACK_GLOBAL` | context, git-gate and learn hooks, Claude Code project build | `1` lets a global and a project install of the same host both run. By default a live project install in the session's project folder (not a parent of it) that wires the same hook makes the global one stand down. Rebuild the project install after changing it. |
| `GENESEED_CONTEXT_BUDGET` | context hook | Lowers the session-start and sub-agent payload budget, in characters. It can only lower the host's own budget (9 000 on Claude Code, Bob and Antigravity, 20 000 on OpenClaude), never raise it. A value that is not a positive whole number is ignored. |
| `GENESEED_CONTEXT_INJECT` | context plugin | `off` disables injection; the agent is only *asked* to read the docs. |
| `GENESEED_CONTEXT_VISIBLE` | context plugin | `1` shows the visible `PROJECT CONTEXT` block instead of the invisible per-request delivery. |
| `GENESEED_CONTEXT_TRANSFORM` | context plugin | Legacy. `0`/`off` = same as `GENESEED_CONTEXT_VISIBLE=1`; `1` matches the default. |
| `GENESEED_EAGER_FILE_KB` / `GENESEED_EAGER_TOTAL_KB` | context plugin | Per-file / total budget for docs injected in full (default 16 / 48). An oversized file is listed instead, never truncated. |
| `GENESEED_LAZY_HEADINGS` | context plugin | Cap on headings read for listed docs per session (default 64). |
| `GENESEED_WIKI_LAZY_LIMIT` | context plugin | Cap on wiki notes listed per wiki per session (default 200; beyond it the listing ends with a count). |

## Memory and learn

Where distilled memories land at session end, and which model distils them. See [Memory](../concepts/memory.md).

`GENESEED_MEMORY` and `GENESEED_HARNESS` are deprecated as of 5.0.0, with removal planned for 6.0. They keep working, and the CLI prints one warning on stderr when one is set. A global install finds the shared store by itself; to pin a store for one command, pass `--memory <dir>`.

| Variable | Read by | Effect |
| --- | --- | --- |
| `GENESEED_HARNESS` | learn, context, guard plugins; CLI | Base whose `memory/` is written (and where `geneseed-wiki.jsonc` is looked up). Optional — a global install finds the shared store by itself. Set it only to pin another store: it wins over the shared one, so a value such as `~/.config/opencode` keeps facts out of the tier. |
| `GENESEED_MEMORY` | learn plugin, CLI, hand-run `learn` | Explicit memory dir; wins over `GENESEED_HARNESS` and the shared store. It moves what the OpenCode learn plugin, `geneseed memory` and a hand-run `learn` use. It does not move the `learn` hook, which is told its store by `--memory`, or what a session loads and the console shows: those read the tier. Without either variable, `geneseed memory`, `status` and a hand-run `learn` use a project install in the cwd or `./Harness`, then the shared store, then the OpenCode config store. A `memory/` folder counts only when an emit made it: a known `.geneseed-emit`, `.geneseed-version` beside the folder and `MEMORY.md` in it. Any other is not a store: name it with `--memory`. Two host installs in one repo keep two stores, and these commands use the one the marker names: name the other with `--memory`. |
| `GENESEED_MODEL` | learn + context plugins | `provider/model` fallback when the session's model can't be read from the transcript. |
| `GENESEED_LLM` | learn hook (Claude Code, OpenClaude, Antigravity) | Optional: a model CLI of your own to distil with, e.g. `ollama run x` or `claude -p --model sonnet`. Set, it wins. Unset, the hook builds the command from the `--learn-model` the build bakes into it (`--learn light`: `claude -p --model haiku`; `openclaude -p …` on OpenClaude; on Antigravity `agy`, which takes the prompt over stdin and distils at each `Stop`, one claim per session); no build writes this variable any more, and a rebuild removes the one an older build wrote into the settings `env`. The distil runs at each PreCompact and at SessionEnd (a session with n compactions makes n + 1 calls), in a detached worker. With neither (`--learn off` and the variable unset), a real PreCompact/SessionEnd call distils nothing and returns without reading the transcript for it — nothing reads its stdout there. The SubagentStop copy of `spec-feedback:` lines into `agent-notes/`, and the Stop copy of a skill's `[skill:<name>]` lines into `skill-notes/`, run either way; a manual `learn` run (notes piped or given as a file) still prints the prompt instead of distilling. |
| `GENESEED_LEARN_INLINE` | learn hook | Set to any value, `learn` runs the PreCompact/SessionEnd distil inside the hook process and waits for the model, instead of starting the detached worker. For tests and for debugging the distil; a real session should not set it. Without it a hook event never runs the model inline: with no install or machine folder to name, it skips and records the skip in `cache/learn-last.json`. |
| `GENESEED_LEARN_CHILD` | learn hook | Set by `learn` itself on the model CLI it spawns; a nested session's own Stop hook sees it and returns immediately, which stops `GENESEED_LLM="claude -p"` (hooks not disabled) from recursing. Not meant to be set by hand. |
| `GENESEED_LEARN_DEBOUNCE_MS` | learn plugin | Quiet period before distilling, in ms (default 60000). |
