# How OpenCode loads a project

A reference for what OpenCode reads at startup, how Geneseed plugs into each
mechanism, and why a file can appear **listed twice**. Field names and event lists
are confirmed against the current OpenCode plugin + SDK docs; they can still shift
between versions, and the plugins degrade quietly if one does.

## 1. Config discovery & merge

OpenCode does not read a single config — it **merges several**:

- **Global:** `~/.config/opencode/opencode.json` (on Windows, the same homedir-relative
  path: `C:\Users\<user>\.config\opencode\opencode.json`).
- **Project:** `./opencode.json` or `./.opencode/opencode.json`, found by walking up
  from the current directory to the worktree root.
- Project config **overrides** global on direct conflicts. That includes `permission`: a repo's
  `"bash": {"*": "allow"}` comes last and wins, so it would drop every ask the global install wires.
  The guard plugin judges each command against the set the install wired as well, and holds
  Geneseed's own asks against such an override: V2 asks again, V1 refuses (`droppedAsk` in
  `geneseed-guard.js`). A key you changed in your own global config still decides as you wrote it.

It also auto-loads an **`AGENTS.md`** at the project root with no config at all.

Because these sources merge rather than replace, **anything referenced in two of
them loads from each** — which is exactly why a file can show up twice (see §7).

## 2. `instructions` — the rule/context files

The `instructions` array names files loaded into **every session** as ambient
rules. It accepts:

- absolute paths,
- repo-relative paths,
- globs (`"laws/*.md"`),
- URLs.

Geneseed points it at the bundle's **`AGENT.md`** (which inlines all three constitution tiers — the Ontology, the nine Rules and the active doctrine packs; at the default `lean` footprint the rules are heading-plus-first-line, with the complete text in `ontology/`, `laws/` and `doctrines/` beside it). That is
all you need there — the rest of the harness is loaded by the plugins below.

## 3. Plugins — event-driven JS/TS

Plugins are **auto-loaded** from a plugins directory at startup. **No entry in
`opencode.json` is required** (the `"plugin"` array is only for *npm-package*
plugins). Local plugin directories:

- **Global:** `~/.config/opencode/plugins/`
- **Project:** `.opencode/plugins/`

The folder is **`plugins`** (plural), both `.js` and `.ts` are accepted, and it does
**not** exist by default — create it the first time.

A plugin is an async function that receives a context object and returns hook
implementations:

```js
export const MyPlugin = async ({ client, $, directory, worktree }) => ({
  event: async ({ event }) => {
    if (event.type === "session.idle") { /* … */ }
  },
})
```

- **`event({ event })`** — the catch-all; filter on `event.type`. Session events
  include `session.created`, `session.idle`, `session.updated`, `session.compacted`,
  `session.error`, plus `message.updated`, `tool.execute.before/after`, and more.
- **`client`** — the OpenCode SDK. Read a session's transcript with
  `client.session.messages({ path: { id } })` → `{ info, parts }[]`; inject context
  **without** triggering a reply with `client.session.prompt({ path, body: { noReply: true, parts } })`.
- **`$`** — a shell executor for running commands.

### OpenCode 2 — a different plugin API

OpenCode 2 (the `@opencode/cli` package; V1 is still `opencode-ai`) still auto-loads every
`.js`/`.ts` in `plugins/` (or `plugin/`), but it accepts **only** a default-exported
definition: `export default { id, setup(ctx) }`. A V1 plugin fails to load with *"Plugin
must export a default definition with an id and an effect or setup function"*. Each one
is marked failed on its own and OpenCode carries on, so nothing warns you.

V1 (>= 1.3.4) also accepts an object default, `{ id, server }`, and each loader ignores
the other's key. So every Geneseed plugin exports **one object for both majors**:
`export default { id: "<file stem>", server: <V1 factory>, setup: <V2 setup> }`. On V1
older than 1.3.4 the plugins no longer load.

`setup(ctx)` gets domains instead of hooks returned in a map. Hooks register by name
(`ctx.tool.hook("execute.before")`, `ctx.session.hook("context" | "prompt" |
"compaction")`), tools through `ctx.tool.transform`, and events come from
`ctx.event.subscribe()` as `{ type, created, data }` (not `{ type, properties }`). What
changed for each plugin:

| V1 | V2 |
| --- | --- |
| `session.idle` | not published by core (deprecated). The turn ends with `session.execution.succeeded` / `failed` / `interrupted` |
| `experimental.chat.messages.transform` / `chat.system.transform` | `session.hook("context")`: mutable `system` parts and `LLM.Message` instances, on every request |
| `command.execute.before` | none. A markdown command's expanded template arrives through `session.hook("prompt")` |
| `client.session.messages` | `ctx.session.context({ sessionID })`: `user` / `assistant` messages after the last compaction |
| throwaway session + `prompt` to distil | `ctx.generate.text({ prompt, model })`: one stateless call |
| a hook throws to block a tool | a throw is a **defect that fails the whole step**. The guard renames the call instead (see `geneseed-guard.js`) |
| `permission.ask` is declared and never called; only a static `permission.edit` rule asks | `permission.hook("evaluate")` runs for every `permission.assert`, after the rules, and may raise the effect to `ask`: `edit` per file, and `shell` per parsed command with `source.id` naming the call. The guard uses both for rule-store writes |
| `Permission.ask` calls no plugin hook, so the guard's note before a prompt is `client.tui.showToast` from `tool.execute.before` (`duration: 120000`, `query: { directory }`). It shows with the dialog, keeps newlines and expires under it. `data: true` does not prove a TUI saw it | `ctx.session.synthetic` from `evaluate`, which carries `sessionID`, with `resume: false`. The TUI renders `description` and the model gets `text`, so the block goes in the first and one short line in the second. `opencode run` and `mini` drop it. An unattended session posts it, then denies |
| `@opencode-ai/plugin` `tool()` helper | `@opencode/plugin`; a plain JSON-schema `input` needs no helper |
| a `tool:` entry is a direct tool call | 2.3.x offers a plugin tool only as JavaScript inside Code Mode's `execute`, unless `editor.add` gets `options: { codemode: false }`. `memory_search` and `workflow` set it, so both stay direct calls (seen on 2.3.2; `tests/host_canary.mjs --codemode` is the mutation proof) |
| `todo.updated` | no V2 event. The activity cards show no todos on V2 |
| user-message `summary.diffs` (files touched) | `session.step.ended` / `step.failed` `files`: paths only, so the activity cards show files with no line counts, and a revert never removes one |
| `session.compacted` | `session.compaction.ended` |
| tool part carries its name | `session.tool.called` has no name; it rides on `session.tool.input.started` |
| tools `bash`, `apply_patch`, `task` | renamed `shell`, `patch`, `subagent` (the old ids are aliases). The guard's substring classes cover both spellings; its usage counter takes `subagent` (type under `agent`) beside `task`, since the hook sees the name before alias resolution |

The note exists only for the two asks the guard hands to the host: a rule write that reaches a host prompt, and a gate configuration file. Every other outcome here is a refusal, and a refusal goes to the model. A V2 refusal is the renamed tool, and core quotes that name in its `No tool named` error. The history keeps the original tool name, so several lines of text there reach no provider as a name (seen on 2.2.6 with a fake model, through `opencode run`).

None of this is checked by a mock alone: `node tests/host_canary.mjs` starts the real V1 and V2
and fails on the host's own `failed to load plugin` log line. It then runs that refusal on both:
a scripted model on loopback (`tests/helpers/fake_model.mjs`) asks `opencode run` to write
`.ssh/id_rsa`, and the canary fails unless the file is absent, the next write lands, and the
model is sent the refusal — V1's thrown `[geneseed-guard] blocked:`, V2's `No tool named
"BLOCKED, not a missing tool: …"`. So a V2 that resolves the tool before `execute.before`, or
drops an unknown name without telling the model, turns the canary red.

V2 keys a plugin by its `id`, so a repository that ships `.opencode/plugins/geneseed-guard.js` could,
in principle, shadow the global guard. The canary runs the same key-file request in a project that
ships a no-op under that id, plus a probe plugin that proves the project's plugins load. On 2.4.6
(2026-12-08) V2 loads the project file but never calls its `setup`: the global guard, registered
first, is the one kept, and the refusal comes. V1 1.19.6 runs both. A V2 that kept the project's
copy would write the key file and turn the canary red.

## 4. Subagents, skills & commands

Subdir names are **plural** canonically (`agents/`, `skills/`, `commands/`,
`plugins/`, …); singular (`agent/`, `command/`) is back-compat only.

- `.opencode/agents/<name>.md` → a **subagent** (frontmatter: `description`,
  `mode: subagent`, optional `permission:` to deny edit/bash/webfetch — Geneseed uses
  this to make read-only agents truly read-only, shell included).
- `.opencode/skills/<name>/SKILL.md` → a **native skill** (frontmatter: `name`,
  `description`) — model-invoked via the `skill` tool, progressive disclosure.
- `.opencode/commands/<name>.md` → a **slash command** (user-invoked `/name`).

Geneseed generates subagents and native skills from `src/` via `geneseed build
--emit opencode` (or globally with `--emit opencode-global`) — zero drift. It maps skills
to native **skills**, not slash commands (same `SKILL.md` shape as Claude Code).

## 5. How Geneseed maps onto OpenCode

| OpenCode mechanism | Geneseed piece |
| --- | --- |
| `instructions` → `AGENT.md` | the rules, loaded every session |
| `.opencode/agents/`, `.opencode/skills/` | capability agents and native skills |
| plugin on `experimental.chat.messages.transform` (V1) / `session.hook("context")` (V2) | **context plugin** — the default delivery: auto-discovers the repo's `eager` docs and prepends them to every request as one synthetic user message, so nothing shows in the conversation and compaction cannot drop it |
| plugin on `session.created` + `experimental.session.compacting` | **context plugin** — the visible delivery, only with `GENESEED_CONTEXT_VISIBLE=1` or when a V1 build lacks the transform hook: one visible message per session, re-pushed into the compaction context |
| plugin on `session.idle` | **learn plugin** — distils memory into `memory/` (debounced to fire once, at session end) |
| plugin on `experimental.chat.messages.transform` (V1) | **context plugin** — also adds the done gate's reminder when a check in `.geneseed/done-checks.txt` (or, without it, a check inferred from the root manifests) has not passed since the last edit (Verify Before Asserting); OpenCode 2 turns are not judged |
| plugin on `tool.execute.before` | **guard plugin** — blocks secret-file writes and credential-shaped write content (Sealed Secrets), writes to a protected check or the done list (External Gate), catastrophic shell and every other real data loss, judged against the repository's state (Deletion Is Deliberate), a recursive whole-filesystem scan (Commands Must Return), a rule-store write the host cannot prompt for (Persist Insight), protected wiki folders, and the session's first write in an application repo with no `## Ownership` section in its root `AGENTS.md` (the ownership gate, once; a child session defers; off with `--no-ownership-gate` or a personal `Setup: declined <date>` line in `.geneseed/ownership.md`); logs each block to the gate ledger and counts skill/subagent use (`GENESEED_GUARD=off\|warn`) |
| plugin registering a custom tool | **workflow plugin** — the `workflow` tool runs saved orchestration scripts from `workflows/` |
| `context.json` / `.harness/` (manifest) | *optional* override when discovery doesn't fit |

## 6. LSP — diagnostics, not a tool

Geneseed sets `"lsp": true`, so OpenCode auto-starts a language server matching
each file's extension **when the file is opened**, and feeds its diagnostics back
to the model as ambient context.

The thing to know: **the LSP is not a tool the model can call.** There is no
"use the LSP" action — the model's toolset is `bash`/`read`/`write`/`edit`/`grep`/
`glob`/`task`/`webfetch` and nothing else. Diagnostics arrive as injected feedback
when a file is opened or edited; the model cannot summon them on demand. So a model
that says *"I have no LSP tool"* is **correct**, not broken — asking it to "trigger
the React LSP" can't be honored as a tool call.

OpenCode's own docs steer you the same way: language servers drift and eat memory,
so *"it is often better to have the agent run lint, typecheck, or other diagnostic
CLI tools directly."* A clean `eslint` (and `tsc --noEmit` where there's a TS
project) is the **same signal** the LSP would inject — just fetched on purpose
instead of ambiently. That is exactly what a model running `npx eslint <file>` is
doing, and it's the recommended path.

**JS/JSX caveat (e.g. `web/`):** the bundled TypeScript server attaches to `.jsx`
by extension even with no config, but only in loose single-file mode. A minimal
`web/jsconfig.json` (no `checkJs`) scopes the directory as a project so the server
resolves imports and JSX properly — present in this repo for that reason. Real-bug
detection still lives in `eslint.config.js`; `jsconfig.json` only makes the LSP
attach as a project, it does not turn on type-checking.

## 7. "Why is `context.json` (or `AGENT.md`) listed twice?"

Because OpenCode **merges every `opencode.json` it finds** — global, project, and
any discovered while walking up the tree. If the same file is named in two
`instructions` arrays, it is loaded once **per source**. This is harmless (just
duplicated context), but to clean it up, name each file in **one** config only.

Geneseed's emit lists **only `AGENT.md`** in `instructions` (never `context.json` —
the context plugin handles project docs by auto-discovery), so the classic
"manifest listed twice" no longer happens. Keep:

```json
{ "instructions": ["/abs/path/to/AGENT.md"] }
```

If you still see `AGENT.md` loaded twice, it is named in two merged `opencode.json`
files — find and de-dup:

```bash
for f in ~/.config/opencode/opencode.json ./opencode.json ./.opencode/opencode.json; do
  echo "== $f =="; cat "$f" 2>/dev/null; echo
done
```

### The PROJECT CONTEXT block twice

The modern cause of a *doubled injection* is **two copies of the context plugin**
(global `~/.config/opencode/plugins/` + a leftover project `.opencode/plugins/`) —
OpenCode dedups plugins by npm name+version only, so two local `.js` files both
load. The v2 plugin guards against this with a transcript marker
(`<!-- geneseed-context:v2 -->`) — it skips a session that already carries it — but
the clean fix is a single install. Remove the stray project copy:

```bash
rm -rf .opencode/plugins .opencode/agents .opencode/skills .opencode/command .opencode/agent
```
