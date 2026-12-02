# {{SKILL}}: document-project — the HTML pages

What each offline page of step 9 carries. Both stay under step 9's rules: offline, one file,
project-facing, footered with the commit they mirror.

**`overview.html`** (always) must:
- **Carry the digest** — hero (project name + one-line purpose), a quick-facts strip
  (language, entry point, build/test/run, license), an architecture section (component
  cards and an inline-SVG or CSS directory tree), and links out to the doc pages for
  depth.
- **Go deep on the hard parts** — identify the few subsystems that carry the project's
  essential complexity (the core engine, the load-bearing algorithms, the non-obvious
  control or data flow) and render *those* in depth: a plain-language explanation, the
  key code excerpt(s) in a styled monospace block, and the flow as inline SVG. Leave
  peripheral code at digest level.
- **Present the doc set** that exists — *Product*: the one-line problem, FR and NFR counts
  per status as ✅ ◐ ✗ pills, journeys as cards, a link to `PRD.md`. *Architecture*: C4 L1
  and L2 as inline SVG, the ADR list (ID, title, one-line decision), a link to
  `architecture.md` for L3. *Design*: the main palette as a strip and a link to
  `design.html`.

**`design.html`** (only when `DESIGN.md` exists) renders the design system as seen, not
read: colour swatches with role and a computed AA/AAA contrast badge; the type scale at real
sizes and weights; spacing, radius and shadow on sample squares; components as cards
(variants, states, path) — no live rendering, which would need the project's framework; and
the hard-coded-value drift in a separate callout.
