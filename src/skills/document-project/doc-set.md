# {{SKILL}}: document-project — the doc set

The template for each doc-set member that step 5 selected. Write or refresh each one under the
rules of *Re-runs* in the {{SKILL}} body, and follow the page conventions of its step 7.

## `docs/PRD.md` — `type: prd`
One product PRD for the whole project — the intent reconstructed from the code and the user.
1. **Problem** — 2–4 sentences.
2. **Users** — the roles, inferred from auth, permissions, and screens.
3. **Goals**, then 4. **Non-goals** — the least code-derivable sections; expect most `⚠` here.
5. **User journeys** — the top 3–5, as "As a … I want … so that …"; add a Mermaid sequence
   diagram when more than two actors take part.
6. **Functional requirements** — a table `ID | Requirement | Acceptance criteria | Status | Code`.
   IDs run `FR-001`, `FR-002`, …; the requirement is one present-tense sentence; the acceptance
   criteria a checklist; the status ✅ implemented, ◐ partial, ✗ absent, or `retired`; the code
   the implementing path. Source them from routes, commands, screens, and tests.
7. **Non-functional requirements** — the same table plus a `Threshold` column, IDs `NFR-001`, ….
   The threshold is the measurable value the code or config fixes (timeout, rate limit, size
   budget), else `⚠`.

## `docs/DESIGN.md` — `type: design-system`
Only when a UI exists.
1. **Principles** — 3–5 lines on the visual character the code shows.
2. **Tokens** — one table per family (colour, typography, spacing, radius, shadow, motion):
   `Name | Value | Role | Source`. Colours add their semantic role and their WCAG 2.x contrast
   ratio (relative luminance) against the reference background; flag every pair below WCAG AA.
   A family the code has no scale for keeps its heading and one line: `⚠ no <family> scale
   found`. List **hard-coded values** found outside the token system separately, as drift —
   never legitimise them as tokens.
3. **Components** — each reusable component: role, variants, states, key props, path.
4. **Usage rules** — do / don't for layout, accessibility, and UI copy tone. Only rules the code
   actually follows — never generic best practice.

## `docs/architecture.md` — `type: architecture`
The detailed architecture. Open with a link to the root `ARCHITECTURE.md` (this skill's short
map, step 4) and make sure the map links back — one fenced `geneseed:doc` line at its top,
nothing else in that file touched; repeat nothing between the two.
1. **Context (C4 L1)** — the system, its actors, and the external systems (APIs, SSO, shared
   databases).
2. **Containers (C4 L2)** — the deployable units and the protocols between them.
3. **Components (C4 L3)** — only for the containers the user called complex in the interview
   (on a re-run, the ones already drawn), one diagram each. On a monorepo, work one container
   or package at a time. Never draw L4 (code) — the code is its own diagram.
4. **Decisions** — lightweight inline ADRs, `ADR-001`, …, four lines each: *context · decision ·
   consequences · evidence*. Structural choices only (framework, storage, architectural style,
   decomposition) — not details.

**C4 notation.** Every diagram is a Mermaid `flowchart` styled as C4 — not the `C4Context` /
`C4Container` diagram types, which Mermaid still marks experimental and lays out by hand. Each
node reads `name [type · technology]` (type: person, software system, container, component,
database), each edge `intent · protocol`, and each diagram carries a `title:` and a `Legend`
subgraph keying its shapes (c4model.com notation). Each diagram sits inside its section's
`geneseed:doc` fences, so a re-run redraws it there and nowhere else.

```mermaid
---
title: Containers (C4 L2) — shop
---
flowchart LR
  user(["Customer [person]"]) -->|"browses · HTTPS"| web["web [container · React SPA]"]
  web -->|"reads orders · HTTPS/JSON"| api["api [container · Node/Express]"]
  api -->|"reads/writes · SQL"| db[("orders [database · PostgreSQL]")]
  subgraph Legend
    l1(["person"]) ~~~ l2["container"] ~~~ l3[("database")]
  end
```

## `AGENTS.md` — repo root, at most ~60 lines
The short manual an agent reads before touching the repo.
1. **Commands** — build, test, lint, run: exact, and verified by running each one.
2. **Non-obvious conventions** — first, the `Docs format:` line from step 2.
3. **Do not touch** — generated files, vendored code, applied migrations.
4. **Before you change…** — targeted pointers: a UI → `docs/DESIGN.md`; a change that crosses
   containers → read the L2 diagram in `docs/architecture.md` first; a new flow or container →
   `docs/architecture.md`; a feature → `docs/PRD.md` (its FR ID) — with the extension the docs
   format gives them.

Geneseed may own a block in this file, between `<!-- BEGIN GENESEED -->` and
`<!-- END GENESEED -->` — never write inside it. Create the file if it is absent; if it holds
only that block, add the project sections below it. The `## Ownership` section is written by the
[ownership {{SKILL}}](../ownership.md); it too sits outside the Geneseed block.
