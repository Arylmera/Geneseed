# {{SKILL}}: document-project

> {{DESC_DOCUMENT_PROJECT}}
<!-- aliases: repo-map; removed in 6.9.0 -->

**Trigger:** the project's docs are missing or have drifted from the code, or it needs a PRD, a design system, an architecture document or an AGENTS.md. Existing codebases only — every document is extracted from the code, never written ahead of it. Also when orienting in an unfamiliar repo, or refreshing `ARCHITECTURE.md` after a structural change — then step 4 alone is the whole run.

**Argument:** `[prd|design|architecture|agents|all]` — optional. It names the doc-set members to
write; with none, step 5 proposes them.

## Procedure
1. **Find the doc home.** Look for an existing `docs/`, `doc/`, `documentation/`, or
   `wiki/` folder at the project root, or a `context.json` pointer to one (the same
   convention the context loader uses). Reuse the one that exists — never create a
   second. If none exists, create `docs/` at the root.
2. **Pick the docs format** — Markdown unless the user asks for AsciiDoc, once per project.
   A `Docs format: markdown|asciidoc` line in the root `AGENTS.md` decides; never re-decide
   it. Otherwise: the user asked for AsciiDoc → AsciiDoc; the project's existing docs (the
   doc home and the root `README`, ignoring the agent-runtime files below) are only `.adoc`
   → AsciiDoc; anything else, no docs yet included → Markdown. Never propose AsciiDoc
   unprompted. Record the result as that line under *Non-obvious conventions* in `AGENTS.md`.
   - **Agent-runtime files stay Markdown whatever the format:** `AGENTS.md`, `CLAUDE.md`,
     `SKILL.md`, and the specs and ADR files that loops read — the tools need them so.
   - **In AsciiDoc,** read [document-project/asciidoc.md](document-project/asciidoc.md) and apply it
     wherever this skill shows Markdown.
3. **Interview first when the project has no docs yet** — before writing anything. The code
   gives the *what*; only the user gives the *why*. Ask one question at a time, offering
   options where you can: the audience and what they need to do — which also sets the C4
   levels: L1 and L2 always, L3 only for the containers the user calls complex; the project's purpose;
   goals and non-goals; the key decisions and the reason for each; constraints; what is out
   of scope. Read any spec, ADRs or design notes that exist, for facts. When an answer
   explains a decision, offer to record it as an ADR (in `architecture`'s *Decisions*) —
   accept or skip. Draft only once the user says the interview is done. Skip this step on a
   re-run or when docs exist: their prose already carries the intent.
4. **Survey the code, not the intent, and keep the root map current.** If `ARCHITECTURE.md`
   exists, read it first — the cheapest orientation ({{DOCTRINE:context-economy}}). Then map
   entry points, the public API / modules, commands, config, and key directories — read the
   actual behaviour ({{LAW:verify-before-asserting}}, {{DOCTRINE:read-the-docs-first}}). If
   `ARCHITECTURE.md` is absent or stale, build or refresh it from this survey — entry points,
   key directories and what each holds, how to build / test / run, external services, and the
   one or two non-obvious conventions a newcomer must know. Keep it short, a map not
   documentation, and link out for detail; update it in the same change whenever structure
   shifts ({{DOCTRINE:documentation-in-step}}).
5. **Select the doc set.** When only the map was asked for, step 4 alone was the run — no
   format pick, no interview, no proposal, no wait; stop there. Unless the argument names the targets, propose which of the four
   documents apply and wait for the user's go-ahead — e.g. "no UI detected (no stylesheet,
   theme, or component tree) — skipping `DESIGN.md`". `AGENTS.md`, `PRD.md` and
   `architecture.md` apply to every project; `DESIGN.md` only when a UI exists.
   `all` still skips `DESIGN.md` when no UI exists, and says so in one line.
6. **Write or refresh each selected document** from its template in
   [document-project/doc-set.md](document-project/doc-set.md) (read it first),
   under the rules in *Re-runs*. **Invent nothing**: every claim cites `path:line`, or carries
   the marker `⚠ to confirm` (in the user's language). When drafting is done, put every `⚠` to
   the user as **one** batch of questions — not one at a time — and fold the answers in as plain
   text. A command you could not run is recorded as `⚠ fails: <error>`, never as working.
   Every document follows the three page conventions in step 7.
7. **Reconcile the docs (whole tree).** Check every existing page against the current
   implementation — renamed or removed APIs, changed flags, dead examples — and fix the
   drift. Add pages for significant undocumented surfaces; remove docs for features that no
   longer exist ({{LAW:deletion-is-deliberate}}). For substantial writing, dispatch
   the [docs {{AGENT}}](../{{DIR_AGENTS}}/docs.md). Keep examples runnable — run them.
   Every generated page follows three conventions (in AsciiDoc mode, their forms in
   `asciidoc.md`):
   - **Typed frontmatter.** Open each page with YAML frontmatter carrying `type:` (one of
     `overview`, `module`, `api`, `flow`, `how-to`, `prd`, `design-system`, `architecture`),
     `mirrors-commit: <sha>`, and `generated: <date>` — so drift is auditable per page, not only
     in the HTML footer. The doc-home `index.md` is reserved and carries no frontmatter, and
     neither does the root `AGENTS.md` (agents read it raw) — though it still takes the
     fences below.
   - **Fenced generated regions.** Wrap each generated **section** between
     `<!-- geneseed:doc:start -->` and `<!-- geneseed:doc:end -->` markers — one pair per
     section, so prose a reader adds between sections survives — and on re-runs rewrite *only*
     inside them; hand-authored prose outside the markers is never touched.
   - **Diagrams as Mermaid, keyed by purpose.** In the doc pages, render diagrams as fenced
     `mermaid` code blocks — they render natively on GitHub, Obsidian, and VS Code with no
     dependency. Pick the kind by what you are showing: sequence for runtime/request flows,
     ER for data models, state for lifecycles, flowchart for control flow and C4 views. Reserve
     hand-authored inline SVG for the offline HTML only (step 9).
8. **Keep an index.** Ensure the doc home has an index/README linking every page, the doc-set
   members included, current with the set you just reconciled.
9. **Regenerate the HTML** — self-contained files at the doc home, a visual parallel to the
   doc pages and never a source of truth: regenerate them whole from the pages each run
   ({{DOCTRINE:edit-the-source-not-the-surface}}).
   Overwrite the previous ones, but confirm each is the generated artifact before clobbering
   ({{LAW:verify-before-asserting}}, {{LAW:deletion-is-deliberate}}). Both files:
   - **Stand alone, fully offline** — a single file, content pre-rendered to semantic HTML,
     all styling in one inline `<style>`, at most minimal vanilla JS (light/dark toggle, TOC
     scroll). No CDN, no external assets, no web fonts (use a system-font stack). Render any
     diagram as inline SVG or CSS — never a CDN library. When the `diagram-design` {{SKILL}} is
     installed, draw each diagram (C4 views, flows, data models) through it and paste its SVG
     inline: skip its first-run style-guide gate and keep this page's project-facing palette.
     Without it, hand-author the SVG.
   - **Stay project-facing** — clean and professional styling, never the harness voice; and
     footer it with `mirrors commit <sha> · generated <date>` so the sync is auditable.

   **What each page carries** → read [document-project/html.md](document-project/html.md) and
   follow it: `overview.html` always, `design.html` only when `DESIGN.md` exists.
10. **Do not auto-publish.** Commit on your own branch via the [commit {{SKILL}}](commit.md)
   and leave the change for the user to review before it reaches the main branch
   ({{DOCTRINE:consent-before-push}}).

## Re-runs
- **Reader prose is sacred.** Rewrite only inside a section's `geneseed:doc` fences. A
  document that already exists **without** fences (a hand-written `PRD.md`, say) is never
  rewritten: offer to fence the sections you recognise, or to leave it and report its drift —
  the user chooses.
- **IDs are stable.** Before rewriting, read the existing FR, NFR and ADR tables. Keep every
  ID and any wording the user corrected; update only *Status*, *Code*, *Threshold*, and
  *Evidence*; append new rows with the next free number. A requirement that disappears becomes
  `retired` — never deleted, never renumbered. An ADR the code no longer bears is marked
  `superseded`, never deleted.
- **`mirrors-commit` moves only with a rewrite.** A document outside this run's target keeps
  its old value, so its staleness stays visible.
- **An answered `⚠` stays answered** — it is plain text now, not re-asked unless the code
  contradicts it.

## Done when
- For a map-only run: the root `ARCHITECTURE.md` reflects the step-4 survey; nothing below
  applies.
- For a doc-set run: every selected doc-set member exists, follows its template, and cites its evidence or
  carries `⚠`; the batch of `⚠` questions has been put to the user.
- The doc home mirrors the current implementation: every page carries typed frontmatter
  (header attributes in AsciiDoc mode), wraps its generated sections in `geneseed:doc` markers, and is verified against
  the code or flagged; examples run, Mermaid fences are well-formed, and the index links
  them all.
- `overview.html` opens offline and shows the digest, the complex-core deep-dives, and the
  doc set; `design.html` does too wherever `DESIGN.md` exists; and any surface left
  undocumented is named explicitly.
- `AGENTS.md` records the `Docs format:` line.
- In AsciiDoc mode, every page written passes `asciidoctor --failure-level=WARN -o - <page>`
  (output discarded) when `asciidoctor` is on PATH. Without it, the report says
  `asciidoctor lint: SKIPPED — not installed` — never silently passed over, never installed
  for the user.

<!-- INCLUDE: skills/_self-improvement.md -->
