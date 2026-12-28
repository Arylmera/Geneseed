# Vendored skill — diagram-design

This folder is a third-party skill vendored into Geneseed, not a Geneseed-authored skill. It
rides along in the rendered bundle and is exempt from Geneseed's authoring gates (token,
dead-link, hermeticity, skill counts) — it is listed in the generator's `VENDORED_SKILL_DIRS`.

- **Upstream key:** diagram-design (repo, pinned commit, author and licence: `src/upstreams.json`)
- **Credit:** {{CREDIT:diagram-design:skills/diagram-design}}

The licence (MIT) is in `LICENSE`, copied from upstream's root `LICENSE` at the pinned commit.
`THIRD_PARTY_LICENSES.md` is upstream's notice file. `references/primitive-icons.md` embeds Tabler
(MIT), Simple Icons (CC0), log-z/logos (MIT) and Devicon (MIT: `spss-plain`, `rstudio-plain`)
artwork, and that file names each source and its licence. Geneseed appended one section to it: the
full MIT texts, with their copyright lines, of Tabler, log-z/logos and Devicon, fetched from each
repository's `LICENSE` on its default branch on 2026-10-29 (upstream only linked to them). Some paths
the notice names (`scripts/vendor/`, `assets/logo.svg`, `assets/icons.html`) are not vendored, and
its "one-off sourced icons" (SAS, Stata) were removed, see below.

The skill follows the [Agent Skills](https://agentskills.io/) format (`SKILL.md` + `references/`
+ `assets/`). The first-run style-guide gate (SKILL.md §0) is upstream's and is kept as is.

## What was trimmed

Upstream's `skills/diagram-design/` is about 6.1 MB. This copy keeps about 1.1 MB:

- **Kept:** `SKILL.md`; every `references/*.md` except the seven below (so the three type
  references added upstream after the first pin, `type-git-graph.md`, `type-packet-structure.md` and
  `type-procedure-chart.md`, are kept) and the three
  shipped presets in `references/presets/`; the six `assets/template*.html` files (§10 tells the agent to
  copy them); two examples,
  `assets/example-venn.html` and `assets/example-architecture.html`.
- **Dropped:** `scripts/` (twelve Python helpers — Geneseed carries no Python at runtime); the other
  ~240 `assets/example-*.html` files, `assets/index.html` (the example gallery) and
  `assets/icons.html` (a gallery of the icons `references/primitive-icons.md` already holds);
  `references/export.md` and `references/export-registry.md` (the Python/Playwright export
  helpers); `references/doctor.md` (Python and host-plugin diagnostics);
  `references/import-drawio.md`, `references/import-mermaid.md`, `references/import-excalidraw.md`
  and `references/import-plantuml.md` (built around the Python extractors). Upstream's
  repository files (plugin manifests, `commands/`, `prompts/`, `docs/`, the repository-level
  `scripts/verify-*.py`) were never part of the skill folder.

SKILL.md §10 and some references still name `example-<type>.html` files and `assets/icons.html` in
code spans; those files are not shipped. Many type references name upstream's repository-level
verifiers (`scripts/verify-*.py`) in prose; those are not shipped either.

## Modifications

Each one removes a dependency on a dropped file. Re-apply them on update.

- `SKILL.md`, after the opening line: a "Geneseed rules" paragraph (offline output with system
  fonts, a requested output format this skill does not write goes to its own tool, draw only what the source says, change in
  place). It was the Visuals kit's always-on text before it moved into the skills it governs.
- `references/drawing-checklist.md` §6: the icon bullet no longer links the `assets/icons.html`
  gallery. `SKILL.md` §6: rule 6 no longer tells the agent to run the geometry verifier.
- `references/drawing-checklist.md` §9: the geometry-verifier and motion-verifier runs are cut; the `self_check.py` item
  is now a check by hand of the same five properties, and the §6 connector rules are checked on the
  render-and-look view.
- `SKILL.md` §10 step 5 (render and look): upstream renders the preview with
  `scripts/export_png.py`; this copy takes a browser screenshot at 100% instead, measures with
  `getBBox()` where upstream runs the geometry verifier, and reports "checked by hand; not visually
  reviewed" when no browser is available.
- `SKILL.md` §11: the route-by-source links to the four import references are replaced by the
  list of source formats (PlantUML included), and step 1 reads the source file as text instead of
  running an extractor.
- `SKILL.md` §12: the "Exporting to PNG / SVG" body is replaced by one paragraph: this copy ships no
  export helpers, so an `.svg` is the `<svg>` node copied out of the `.html`, and a `.png` cannot be
  made.
- `SKILL.md` frontmatter: the description is cut from upstream's ~850-character list of diagram
  types to a short summary plus a "Use when" trigger, because it is loaded in every session's
  skill catalogue. It says "HTML/SVG" where upstream says "HTML/SVG/PNG".
- At emit time, not in this folder: the `description:` of `SKILL.md` is replaced with the skill's
  line in `src/skill-descriptions.json` (at most 80 characters: the host's skill listing has a
  budget), and the description written here is kept as the first body line, a blockquote
  (`vendoredWithCatalogueLine`, `js/hosts/native.mjs`). Nothing to re-apply on update.
- `SKILL.md` §10: the Consultant-special row points at `type-quadrant.md` instead of the dropped
  `example-quadrant-consultant.html`.
- `SKILL.md` §11: the Format dial marks `png` and `html+png` as not available.
- `references/primitive-icons.md`: five marks are removed — `hop`, `pentaho`, `dagster`, `sas`,
  `stata`. Upstream sourced them by direct fetch and marked each "verify license before use".
- `references/output-spec.md`: the format table, the destination table and the checklist mark
  `png` / `html+png` as not available; the label-width check measures in the browser instead of
  running upstream's geometry verifier.
- `references/onboarding.md`: the `/regenerate-examples` flow is marked as not shipped.
- `THIRD_PARTY_LICENSES.md`: the licence-text section is appended (see above).
- `references/animation.md`: the three-command verifier block is replaced by "check these by hand".
- `references/output-spec.md`: two links to `export.md` are removed; the render-linter
  command is named as upstream's and not shipped.
- `references/primitives-core.md`: three geometry-verifier commands are cut, and the font
  substitution paragraph says to check masks by hand instead of naming `self_check.py`; the
  accessible-name rule names `scripts/self_check.py` as upstream's and not shipped.
- `references/style-guide.md`: the export/self-check commands become "check that the Google Fonts
  link is no longer present"; the width-budget paragraph names `scripts/self_check.py` as
  upstream's and not shipped, and makes its 0.3em label check one to hold by hand.
- `references/type-architecture-delta.md`: the verifier commands are named as upstream's and not
  shipped.
- `references/type-treemap.md`: the render-linter command is named as upstream's and not shipped.
- `references/type-schedule-network.md`: the two `verify-schedule-network.py` mentions are named as
  upstream's and not shipped, and the float values are recomputed by hand.
- `SKILL.md` §11 step 1 keeps upstream's Mermaid `quadrantChart` routing sentence, worded for a
  read by hand; §12 keeps upstream's note that the render-and-look preview is not an export.
- `references/drawing-checklist.md` §9: the connector-rules item keeps upstream's "no box overlaps another" check, but
  checks it on the render-and-look view instead of running the geometry verifier.
- `SKILL.md` §10: upstream's step 5 "Check, then fix from the messages" (it runs `self_check.py`
  and `verify_geometry.py`) is left out, so render-and-look stays step 5 and the taste gate step 6.
- `SKILL.md` §12: the heading names PDF too, and the paragraph says this copy cannot produce a
  `.pdf` (upstream's `export_pdf.py` is not shipped).
- `SKILL.md` §13 and `references/reporting.md` (reporting a problem): upstream runs `scripts/report_issue.py`, which can submit
  the issue itself (`--submit`). This copy drafts
  the issue by hand, scrubs it, shows it to the user and never submits it; the security-advisory
  sentence is kept.
- `references/output-spec.md`: the format table marks `pdf` as not available.
- `references/onboarding.md`: the after-onboarding check opens `assets/example-architecture.html`
  instead of the unshipped `assets/example-flowchart.html`, and names the gallery as not shipped.
- `references/type-git-graph.md`, `references/type-packet-structure.md`,
  `references/type-procedure-chart.md`: each verifier or generator command is named as upstream's
  and not shipped, to be checked by hand; the procedure chart's link to the dropped
  `export-registry.md` becomes a code span.

- `SKILL.md`: upstream's "Two script locations" paragraph is left out, since this copy ships no script.
- `SKILL.md` §11 step 1: upstream's extractor notes for Mermaid `sankey-beta`, `classDiagram` and
  `gitGraph` are kept as routing rules for a read by hand. `references/type-git-graph.md` § From
  Mermaid says the same, without the link to the dropped `import-mermaid.md`.
- `assets/template-explore.html`: the Google Fonts `<link>` is removed; the font stacks fall through to
  system faces.
- `references/presets/*.md`: each is a full style guide, so each takes the `references/style-guide.md`
  modifications above. `blueprint.md` no longer names `lint-skin.py`'s allowed families. Their Font
  source section keeps upstream's Google Fonts `<link>` as text, as `style-guide.md` does; the Geneseed
  rules in `SKILL.md` require the system-font route.
- `references/profiles.md`: the contrast step of "Make your own preset" is a check by hand, and
  `lint-skin.py` is no longer named there.
- `references/semantic-patterns.md` §10: the `verify_problem_investigation.py` contract is replaced by
  a check by hand, and the export formats it names are cut to SVG.
- `references/semantic-patterns.md` §11: `verify-route-strip.py` is named as upstream's and not shipped,
  and the contract is checked by hand.
- `references/type-dependency.md`: the line for the unshipped `example-problem-investigation.html` is
  left out.

Every Markdown link left in the folder resolves inside it. No Python invocation remains (the
repository's no-Python gates scan `src/`).

To update, re-copy the kept files from upstream's `skills/diagram-design/`, re-apply the
modifications above, give any new kept file the same scrub (no script invocation unless named as
upstream's and not shipped, no link to a dropped file), check that no new file needs a script, and bump the entry's `commit` in
`src/upstreams.json`.
