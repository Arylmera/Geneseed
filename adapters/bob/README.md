# 🤖 IBM Bob adapter

> [← Back to README](../../README.md) · [Install guide](../../docs/guides/install-bob.md) · [Claude Code adapter](../claude-code/README.md) · [OpenCode adapter](../opencode/README.md)

[IBM Bob](https://bob.ibm.com) is **Claude-Code-shaped**: a project `.bob/`
layer, an `AGENTS.md` instructions file, `SKILL.md` skills, subagents, and a
`settings.json` for hooks. So the Bob emit **reuses the
Claude engine** verbatim — only the marker dir (`.bob`) and the instructions
filename (`AGENTS.md`) change. There is nothing to install by hand: `geneseed
setup` (or `geneseed build --emit bob` / `--emit bob-global`) writes everything.

This page documents the **Bob-isms** the engine handles, and one
limitation to be aware of on a shared repo.

## What the emit writes

### Per-repo (`--emit bob`)

- **`AGENTS.md`** at the repo root — auto-loaded by Bob, carries the harness
  preamble as a delimited **managed block** (your prose around it survives a
  re-emit; the block is replaced, never stacked).
- **`.bob/`** layer:
  - `agents/<name>.md` — **Bob's agent dialect**: `name` + `description`, and for a
    read-only agent a `groups:` list of `read` (plus `execute` when the spec opts into
    bash). An editing agent states no groups and keeps Bob's default `read, edit, execute`.
    Bob ignores Claude's `disallowedTools`, and an `agent-overrides.json` value is not
    applied (Bob refuses a `model:` key).
  - `skills/<name>/SKILL.md` — **byte-identical** to every other host; skills
    are model-invoked via the `skill` tool. The one exception is the folder skills'
    own directory — see *Bob-ism 3*.
  - `rules/geneseed.md` — a **slim precedence stub** (see *Bob-ism 1* below).
  - `settings.json` — Geneseed's lifecycle hooks (gitignored by the emit's
    `.bob/.gitignore`, see the caveat below).
  - `mcp.json` — yours: Geneseed lists the servers in it (`geneseed mcp`, the web console) and never writes it.
  - `memory/`, `notebook/` stores + their indices.

### Global (`--emit bob-global` → `~/.bob`, or `$BOB_CONFIG_DIR`)

Under `~/.bob`: agents, skills, `settings.json`, a seeded memory folder and the
notebook. Rules, profile, facts and notes live in the shared tier,
`~/.config/geneseed/`, which every global install on the machine reads. **No `AGENTS.md` is written** — a global `~/.bob/AGENTS.md` is *not*
auto-loaded by Bob, so the preamble rides `rules/geneseed.md` instead (Bob's
always-injected channel). An `AGENTS.md` left by an older install is removed on
re-emit.

## Bob-ism 1 — the preamble rides `rules/geneseed.md`

Only a **project-root `AGENTS.md`** is auto-loaded; a global one is not. So:

- at **global** scope the *full* preamble is written to
  `~/.bob/rules/geneseed.md`, with **absolute** pointers to the `laws/`/`memory/`
  stores (forward slashes, as code spans). Bob gives the model a rule file's name and
  content, not its folder, so a `../` pointer was resolved from the workspace and
  reached nothing (bob-code 2.2.3 `dist/extension.js`, read, not run);
- at **project** scope the root `AGENTS.md` already carries the preamble, so
  `.bob/rules/geneseed.md` is a **slim stub** that tells the model to ignore the
  global rules file and follow the root `AGENTS.md`.

**The stub does not shadow the global file.** Bob's rule loader (read, not run, in
bob-code 2.2.3 `dist/extension.js`) reads `~/.bob/rules/` and `.bob/rules/` as two
separate lists and puts both in the prompt, in this order: workspace rules, the root
`AGENTS.md`, global rules. It drops no file because another file has the same name.
So with a global and a project install, **both preambles load** (about 35 KB twice),
and no file the project install writes can stop the global one: the global file
serves every workspace, and the committed `AGENTS.md` serves teammates who have no
global install. The stub comes first and says which copy applies; the token cost of
the second copy is a limit of the host. A **global** emit warns, non-blocking, when
project Bob installs already exist, for this reason.

## Bob-ism 2 — no `claudeMdExcludes`

`claudeMdExcludes` is a Claude-Code-only knob with unknown Bob semantics, so Bob
never gets one; the `rules/geneseed.md` precedence stub above is the nearest
Bob has to that project-bypasses-global need, and it hides no tokens. An older Bob install that wrote a stale exclude is
**self-healed** (the entry is removed) on the next emit.

## Bob-ism 3 — a folder skill is told where it lives

A folder skill (`explain-changes`, `token-report`, `daydream`, …) ships scripts or
prompts beside its `SKILL.md` and names them `<this-skill-directory>/…`. Claude Code
answers that placeholder itself — it gives the model each skill's base directory on load.
Bob gives the skill's text only, so the model was left with a path it could not resolve
and fell back to searching the filesystem. The Bob emit therefore writes the directory in:

- per repo, relative to the workspace root — `node .bob/skills/token-report/scripts/…` —
  which is where Bob runs commands, and stays valid in a teammate's checkout;
- globally, the absolute path under `~/.bob/skills/`.

`doctor` also requires every folder skill's `SKILL.md` to open with a frontmatter whose
`name` is the folder's and which has a `description` — what any host registers a skill from.

## Hooks — Bob's own protocol

Bob documents lifecycle hooks (its hooks page and the 2.0.2 changelog): **five events** —
`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop` — with Claude's
names but **not Claude's protocol**, and the global file at the **nested**
`~/.bob/settings/settings.json`. Two differences decide the emit:

- **stdout is read as context on `SessionStart` only.** On `PreToolUse` it is ignored
  and the one way to refuse a call is **exit code 2**. Claude's `permissionDecision:
  "ask"` on stdout is therefore invisible to Bob — the groups earlier versions wrote were
  permissive on every call.
- **`SubagentStop` is not a Bob event**, so it is not written. Bob 2.2.3 does have
  `PreCompact` and `PostCompact` (its bundle's event list and schema); Geneseed does not wire
  them yet, so `learn` still runs on `Stop` only.

What the global emit writes into `~/.bob/settings/settings.json`:

| event | verb | how the verdict travels |
| --- | --- | --- |
| `SessionStart` | `context --host bob` | plain stdout, as on Claude |
| `PreToolUse` | `tool-gate --host bob` — one group, no matcher | the rules whose Bob cell says *block* in the [enforcement table](../../docs/concepts/enforcement-table.md): **exit 2**, reason on stderr — it says no chat confirmation lifts the block, since Bob has no ask tier; the commit/push consent (process 5) and a parsed shell write to a rule store: a stderr line, exit 0; the ownership gate (the session's first write in an application repo with no `## Ownership` section in its root `AGENTS.md`): **exit 2 once**, the same write then passes — off with `--no-ownership-gate`, `mode: off`, or a personal `Setup: declined <YYYY-MM-DD>` line in `.geneseed/ownership.md`; a `read_file` with no `range`, of a text file over 20 KB: **exit 2**, the reason tells the agent to read a range (the context gate, off with `--no-context-gate`) |
| `Stop` | `learn` | never a verdict. **Wired but inert:** Bob's `Stop` carries no transcript, so nothing is distilled; only the [change report](../../docs/concepts/hooks.md#the-change-report) runs (on stderr). The group is kept so that learning starts if Bob ever sends a transcript |
| `UserPromptSubmit` | `activity --host bob` | never a verdict; records the turn for the web console's Activity view |

Every hook also feeds the Activity view after it decides (off with `GENESEED_ACTIVITY=off`).
Bob sends no transcript, so a Bob session shows only the calls `tool-gate` sees; see
`docs/reference/plugin-activity.md`.

**The payload Bob actually sends.** Bob 2.2.3's hook runner (read in its shipped bundle,
`resources/app/extensions/bob-code/dist/extension.js`) writes the payload to stdin and closes
it, for every event. The keys are Claude's: `hook_event_name`, `session_id` (the root task's
id), `cwd` (the root workspace, with a lower-case drive letter on Windows), and on tool events
`tool_name`, `tool_input` (the model's raw arguments) and `tool_use_id`. Older notes describe
`{event, session_id, tool, input, output}`; the activity writer reads both shapes.
- The edit tools are `write_file`, `apply_diff`, `insert_content` and `search_and_replace`,
  each with a `path` that Bob resolves against the workspace and expands a leading `~` in. The
  writer does the same, then stores the path relative to the git root.
- `spawn_subagent` and `start_subtask` run their own task, but its tool calls fire the
  parent's hooks with the parent's `session_id` and no sub-agent id. Activity therefore shows
  such a sub-agent as a branch with no id, which the next `Stop` closes, and marks the session
  `attribution: false`: its files cannot be told from the parent's.
- `spawn_subagent` is registered only when `session.subagents` is on (the default), and only
  for a mode whose groups hold `subagent`: `agent` and `plan` get every subagent, `ask` only
  `explore`. A subagent can never spawn another (`SUBAGENT_FORBIDDEN_TOOLS` holds
  `spawn_subagent`, and `start_subtask` too), so the depth is one level. Bob Shell, which reads the same `~/.bob`
  install, reports that it has no subagents at all (reported by Bob Shell itself, not read in
  code). So Foreman mode on Bob runs as direct wherever the tool is absent.
- After a compaction, Bob fires `SessionStart` with `source: "compact"`. The writer counts a
  compaction there; any other Bob `SessionStart` is not recorded, because the first prompt's
  `UserPromptSubmit` records the session right after it.
- Bob has no `SessionEnd`, `SubagentStart` or `SubagentStop`. Its settings schema is strict:
  one unknown event key drops the whole hooks block, so none of those is ever written.

No matcher on `PreToolUse`, deliberately: Bob's tools page already drifts from its own
changelog (`web_fetch`, the 2.1.0 Office/IBM-docs tools are undocumented there), so an
allow-list built from it would fail open on the next tool Bob adds, and a deny-list needs a
regex dialect (lookahead) the docs never confirm — and the matcher's own upside is low,
performance only, not worth either risk. `tool-gate` reads the payload's shape
instead — a `command` field gets the git checks, a path gets the rule checks, and a Context Mode
shell call (`code` beside a shell `language`, or a `commands` list) gets the git checks, then the
rule checks — and defers on
anything it does not recognise. Bob has **no "ask the user" tier**, so the rules
that admit no judgement call are refused outright, and the commit/push consent becomes a
warning. Which rules those are is written in one place, the Bob column of the
[enforcement table](../../docs/concepts/enforcement-table.md); `geneseed doctor` holds that
column to `BLOCK_RULES` in `js/hosts/hooks-gate.mjs`. A build without the `process` pack carries
`--no-rule-store`, which drops the standing-rule block, and `--no-consent` (also when process 5
alone is excluded): the commit/push warning stops, as Claude's ask does. Nothing else in the
group changes.

**Beside a project install, the global hooks stand down** for `context`, `learn` and
`activity`, so one session does not get two. They do not stand down when the project's
`.bob/settings.json` has `"disableWorkspaceHooks": true`: Bob then runs only the global hooks
(bob-code 2.2.3 `dist/extension.js`, read, not run), and a stand-down would leave the session
with no context. Folder trust needs no such test: in a folder you have not trusted, Bob runs no
hooks and loads no rules at all, global ones included. Bob Shell's trust handling is not verified.

**When the hook cannot start** (the shim is gone, node will not load), Bob sees a non-zero
exit that is not 2 and lets the call through; nothing is added to the command to change that.
The two ways a command could answer are both wrong here: Bob ignores a `PreToolUse` hook's
stdout, so a printed ask says nothing, and a tail that exits 2 would refuse every tool call
with no prompt through which you could lift it. `geneseed doctor --probe` runs the gate and
reports one that does not start.

**Each handler states its `timeout`** (seconds): 10 on `tool-gate` and `learn`, which is Bob's
own default written out, and 5 on `context` and `activity`. Bob has no field that makes a
failure block, and it refuses only on exit 2, so **a gate that times out or crashes fails
open**: the call goes through unjudged. That is a limit of the host, not something the emit
can change. See [Hook time bounds](../../docs/concepts/host-matrix.md#hook-time-bounds).

**What fires.** `tool-gate` also counts skill and sub-agent calls for the web console's
Overview: `spawn_subagent` by its `name`, `start_subtask` by its `mode`. A subtask's `title` is
never recorded: it is free text, and the count keeps no prompt. A message typed as `/<skill>`
is counted on `UserPromptSubmit` when that skill is installed, from the payload's `prompt` field
as Claude Code sends it; that field is not verified on a live Bob session. Beside a Bob project
install the global install's count stands down, and it finds the project folder from the payload's
`cwd`. If that `cwd` follows a `cd` into another repo with a Bob project install that Bob never
loaded, the call is counted by neither install. This is not verified on a live Bob session either.

**Migration.** A re-emit over an older install unwires Geneseed's groups from the flat
`~/.bob/settings.json` (your own keys there are kept) and writes the new set to the
nested file.

**What is verified** about Bob — the bundle read, the two live sessions, and what neither
covers — is in one place:
[What is verified](../../docs/concepts/host-matrix.md#what-is-verified). To check your own
install by hand, and to record what your Bob really sends (`GENESEED_HOOK_TAP`), see
[Verify it works](../../docs/guides/verify.md). If a field
name differs the gate defers rather than misfires, and the harness still holds through
the `rules/geneseed.md` preamble — the same behaviour-contract parity every
non-OpenCode host gets. `/hooks` in Bob Shell 2.0.2+ lists the hooks it loaded and
from which file; if Geneseed's are absent there, the path is wrong.

### ⚠️ Shared-repo caveat

At **project** scope the hooks land in `.bob/settings.json`, and Bob documents no
personal `settings.local.json` variant (Claude uses one precisely to keep this
out of shared git). Those hook commands name the **per-user hook shim**
(`~/.geneseed/bin/geneseed-hook`) — no longer this machine's interpreter and
checkout, but still a path under *your* home, and now also OS-specific (`.cmd` on
Windows, extensionless elsewhere). If you commit `.bob/settings.json`, a teammate
still inherits hooks pointing at a path they do not have. A fresh emit writes
`.bob/.gitignore` listing `settings.json`; if you already had a `.bob/.gitignore`,
add the line yourself.

## MCP

You add MCP servers yourself, and `geneseed mcp` and the web console list them read-only. They
go in the `mcpServers` key of Bob's own MCP file — `.bob/mcp.json` per-repo,
`~/.bob/settings/mcp.json` global — never `settings.json`, which Bob does not read
servers from ([Bob docs](https://bob.ibm.com/docs/ide/configuration/mcp/mcp-in-bob)).

## Slash commands

Bob documents `.bob/commands/*.md` (project) and `~/.bob/commands/*.md` (global), with
`description` frontmatter (Bob's slash-commands docs page — no use for `argument-hint` yet: no Geneseed
skill takes positional arguments). Geneseed writes one command per merged skill's OLD name
(`/old-name`, the same alias problem OpenCode's `command/` layer solves) and one per
genuinely user-only skill (host-compat O2/R1): Bob's skills page documents only
`name`/`description`, no model-invocation key, so a user-only skill gets **no** SKILL.md on
Bob at all — `/its-name` is the only way to run it, and the model never sees it in its
`use_skill` catalogue. Claim-on-create and manifest-owned like every other native file;
uninstall removes them the same way.

## What Bob does not get

Bob rides the Claude engine, so — like Claude — it has no OpenCode-only extras:
colour themes, JS plugins, the saved-workflow runner, the primary-agent orchestrator,
LSP enablement, or OpenCode's full `/`-command layer (`COMMAND_SET`, `/ponytail`) — only
the narrow alias/user-only-skill commands above. Those capabilities have no analogue on a
Claude-shaped host; the harness discipline is carried by the preamble and skills instead.
See the [host matrix](../../README.md#-supported-harnesses).
