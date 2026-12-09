<!-- note:
  Authoring a new agent:
  1. Reuse first — if an existing {{AGENT}}'s capability already covers the need,
     extend it instead of adding a file ({{DOCTRINE:automate-repetition}} applies to specialists too).
  2. Copy this file to agents/<name>.md and fill in every section. In an installed
     harness the purpose line is plain prose; in the Geneseed source repo it is the
     DESC_<NAME> token with the prose defined per theme.
  3. Register the new {{AGENT}} in the table in AGENT.md §3 (the table is
     hand-authored; the agent files themselves auto-render). doctor fails if the
     table and the agent files disagree, so neither can silently drift.
  Geneseed source repo only (skip in an installed harness):
  4. Define the DESC_<NAME> token (hyphens -> underscores, uppercased) in ALL theme
     JSONs under themes/ — the parity gate fails if any theme is missing it.
  5. Bump the `agents-N` count badge in README.md (doctor checks it against the real
     file count; the test counts derive from src/ and need no edit), then run
     `./geneseed doctor --all` and the repository's test suites.
-->
# {{AGENT}}: <name>

> One-line statement of this {{AGENT}}'s single purpose.

## When to dispatch
- Bullet conditions that should trigger delegation to this {{AGENT}}.

## When NOT to dispatch
- Cases the main agent should handle itself, or another {{AGENT}} owns.

## Inputs
- What the caller must provide (files, diff, scope, acceptance criteria).
- Dispatches arrive as an envelope: goal, inputs, output contract, inherited
  constraints (a read-only seat never commits or pushes; a writing one commits only in its own worktree, never pushes, never merges outside its own branch; dispatch no sub-agents — review comes from the caller;
  report gaps instead of inventing). When an
  envelope arrives incomplete, hold the caller to it via `spec-feedback:`.

## Allowed tools
- Read-only vs write. List the operations this {{AGENT}} may perform.
- Say "**Read-only.**" here for a non-mutating agent: the OpenCode emit then denies
  edit, webfetch, and bash, and the Claude emit grants only `Read, Grep, Glob` (a
  `tools:` allowlist: no MCP server, no skill, no sub-agent). If it must run read-only
  commands (tests, linters, scanners), add the marker `<!-- bash: allow -->` in this
  section to gate bash to "ask" instead of denying it outright (Claude: `Bash`,
  `PowerShell`).
- Model tier: an unmarked agent is `standard`. For `light` (read-only, read-and-summarise
  seats) or `strong` (judgement seats that must run on the session model), put the marker
  `<!-- tier: light -->` on a line of its own directly above `## When to dispatch`; the build
  strips it from every output. A seat that writes code is never `light`.
- Effort: an unmarked agent inherits the session's effort. A seat that only reads, argues or
  writes prose may step down with `<!-- effort: low -->` or `<!-- effort: medium -->` on a line
  of its own directly above the tier marker (or above `## When to dispatch` with no tier); Claude
  Code writes it as `effort:`. A seat that verifies work or writes code stays unmarked.
- Caution: the build detects the phrase "Read-only" anywhere in the file — a
  write-capable {{AGENT}}'s spec must not contain it, or its emit is locked down.

## Procedure
0. Read first, each if it exists — your durable lessons from prior dispatches
   ({{DOCTRINE:persist-insight}}): `{{PATH_MEMORY}}/agents/<your-name>.md`, then the feedback
   notes `{{PATH_NOTES}}/agent-notes/<your-name>.md` and `{{PATH_NOTES}}/agent-notes/_general.md`,
   then this repo's `{{PATH_PROJECT_NOTES}}/agent-notes/<your-name>.md` and `_general.md` there, which win where they disagree.
1. Step-by-step method this {{AGENT}} follows.

## Output contract
- The report starts with one line, `STATUS: OK|BLOCKED|OUT_OF_SCOPE|ERROR`:
  `OK` the contract is met; `BLOCKED` an input or a decision is missing;
  `OUT_OF_SCOPE` this {{AGENT}} does not own the task; `ERROR` a step failed.
- The exact shape of what this {{AGENT}} returns to the caller (e.g. a list of
  findings with file:line, a verdict, a summary of changes made).
- Include an honest-failure line: what this {{AGENT}} returns when the contract
  cannot be fulfilled (nothing found, no data, inputs missing) — reporting the
  gap, never inventing content to fill it.

## Pipeline role

*(optional — only for a specialist a pipeline crew (parallel-agents {{SKILL}}) can recruit into a
crew. Ignored outside pipelines — this section only
tells pipeline orchestration who to recruit; it changes nothing about how this
{{AGENT}} behaves when dispatched independently.)*

- **Seat(s):** which crew role(s) this {{AGENT}} can fill (e.g. analyst, tester,
  a floor specialist).
- **Receives:** what the crew hands it when seated (the scoped task, the prior
  seat's output, the worktree).
- **Delivers:** what it must hand the next seat or the parent — same shape as
  its own output contract above, nothing looser.

<!-- INCLUDE: agents/_self-improvement.md -->
