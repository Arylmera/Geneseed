# Extending — what it costs to change this tool

This file is its companion: **"what does it cost to add one thing?"** — one invariant, one
doctrine rule, one skill, one plugin, one hook verb, one doc page, one theme, one screen.

It exists because the answer is never one file. Every user-visible noun in Geneseed has
*satellites* — a themed title in fourteen voices, a class in a hand-written map, a count in a
badge, a row in a ledger, a page in the console — and the gates that keep them in step are spread
across `doctor`, the Node suite and the CI jobs (§1). A contributor who knows the satellites ships in
one pass; one who does not discovers them one red gate at a time.

The governance surface is three tiers and they cost very different amounts. **Adding a doctrine
rule is the cheap, common case** (§2a); **amending an invariant** is next (§2b); **adding an
invariant** is the most expensive single edit in the repo after the CLI surface (§2c); **adding a
whole pack** is rare and mechanical (§2d).

Written after the Python migration completed (2026-08-18), against `main`. Verified: every
file:line below was opened, and the commands were run.

---

## 0 — The frame

Three seams, and almost every question about "where do I edit?" resolves to one of them.

| Seam | Source of truth | How it reaches a user | Rebuild needed |
|---|---|---|---|
| **Harness content** | `src/` (laws, agents, skills, memory/notebook conventions, `AGENT.md.tmpl`) + `themes/*.json` for voice | rendered into a bundle by `geneseed build` / `update` / `rebuild-all` | yes — every active install must be re-emitted |
| **Docs** | `docs/{understand,guides,concepts,reference}/*.md` + `docs/_groups.json` | read on GitHub as plain markdown, and off disk at request time by `js/web/docs.mjs` | no — not even a daemon restart for content |
| **Console app** | `web/src/**` | built by vite into the **tracked** `web/dist/` | yes — rebuild *and commit* dist, then `geneseed web restart` |

Two rules follow from the table and they cause most of the surprises:

- **Nothing propagates by itself.** A bundle is a *render*. Editing `src/` changes nothing on any
  machine until something re-emits (`sourceFingerprint` in `js/build/version.mjs` re-fingerprints, `js/inspect/status.mjs`
  reports the drift).
- **`docs/` is data, `web/src/` is code.** A new documentation page is one file and no
  rebuild. A new screen is a new hashed chunk and a mandatory `web/dist` commit.

### Counts are computed — never type one

Eight tokens are substituted at request time from the live inventory, by `docCounts` in
`js/web/docs.mjs`: `{N_LAWS}` `{N_AGENTS}` `{N_SKILLS}` `{N_PLUGINS}`, plus the four the
three-tier split added — `{N_ONTOLOGY}` (the ontology's sections), `{N_PACKS}` (packs that exist),
`{N_PACKS_ACTIVE}` (packs this install built in) and `{N_DOCTRINE_RULES}` (rules inside the active
packs). `{N_LAWS}` is the **invariant** count and nothing else; there is deliberately no token
meaning "the whole constitution", because `proseMirrorProblems` holds README and `SHIPPED.md`
prose to that same number and a token that quietly meant something wider would put the docs and
the gate at odds.

⚠ **Only a `kind: "concept"` page is substituted.** A `markdown`-kind page renders `{N_PACKS}`
literally, on the screen, as those nine characters.

Typing a literal number into a `docs/web` page is caught by `proseMirrorProblems`. The README
badges and prose, and the `N laws, N agents, N skills` line in `SHIPPED.md`, are the hand-written
exceptions — and each has its own arm in `js/inspect/checks-counts.mjs` (`countTableProblems` walks
the six badge keys `agents`/`skills`/`laws`/`doctrines`/`themes`/`plugins`, `doctrines` riding the
laws badge as `+ N doctrines`; `proseMirrorProblems` holds the prose).

---

## 1 — The baseline, and the commands that reproduce CI

The baseline is whatever these commands report on your checkout — run them; no count is
written here, because a typed count is stale by the next commit.

CI (`.github/workflows/ci.yml`) runs `validate` on Linux (Node 22 under c8, and Node 24) and on
Windows (the suite in shards, which `suite-count` sums), `node-cells` on Linux *and* Windows, and
`package-no-python`, `web`, `audit` and `links` on Linux; `ci-ok` is the one required check. From
the repo root — never from a worktree, see §5.3:

```bash
npm run lint
```

```bash
npm run typecheck
```

```bash
node bin/geneseed-cli.mjs doctor --all
```

```bash
node --test --test-reporter=tap "tests/**/*.test.mjs"
```

```bash
node tests/shim_intact.mjs
```

```bash
node --test --test-reporter=tap "fuzz/*.fuzz.mjs"
```

```bash
node tests/golden.mjs --idempotent
```

```bash
node tests/golden.mjs --deletion
```

```bash
node tests/golden.mjs --cli
```

```bash
node tests/mutate.mjs --verify
```

```bash
cd web && npm ci && npm run lint && npm run format:check && npm test && npm run build
```

Notes that matter:

- The root `package.json` has two scripts, `lint` and `typecheck`, and no pre-commit hook, Makefile or
  justfile exists. `npm test` at the root exits 1 with *Missing script: "test"*; the suite is run
  by hand with the glob above. `npm ci` once per clone installs the devDependencies `lint` needs
  — it pulls no runtime dependency, because there are none.
- `--test-reporter=tap` is not decoration. Both workflows gate on the *count* (`# tests N`, at
  least 90 % of the `test(`/`it(` calls written in the tracked test files; the Windows shards are
  held to it as a sum) because `node --test` over a glob that matches nothing prints `# tests 0`
  and **exits 0**. Node's default reporter changed between majors, which is how a green 1043-test
  suite once reported zero.
- `--cli` runs the ~280-cell CLI/hook matrix against the expectations written in each cell —
  the only end-to-end gate on what a verb prints. CI runs it in `node-cells` on both platforms.
  A cell that needs a broken checkout plants its fault as an **edit of the real file**
  (`{ "edit": [[find, replace]] }` in `tests/helpers/matrix/cli.*.json`), never as a copy of it;
  a `find` that stops matching exactly once fails the cell loudly.
- `--deletion` is the only thing that exercises the write-before-delete prune. Anyone renaming or
  removing a plugin, a skill or an emitted file needs it.
- **A local pass is weaker than CI.** The tests in `tests/unit/package_manifest.test.mjs` that carry
  `{ skip: NO_NPM }` are every tarball, install and rename gate. On a machine without `npm`
  on PATH they report *skipped* and the run is green.
- CI additionally re-runs the packaging suite under `npm@11`, the release's npm (Linux, last in the job), and
  packs the tarball into a `node:22-slim` container with no interpreter. Neither is reproducible
  from the commands above; the container one is reachable locally through
  `tests/helpers/no-python-container.sh` with a docker daemon.
- **Two assertions in `tests/unit/claude.test.mjs` silently stand down** on any machine where an
  ancestor of the temp sandbox is a `.claude`/`.bob`/`.openclaude` install — which is every developer machine
  with Claude Code installed under `~`. They are replaced by a `t.diagnostic`, so the TAP
  `# skipped` count does **not** move, and a local run shows no sign of it.

### The gates CI does not run

- **The mutation matrix itself.** `tests/mutate.mjs` — a table of rows (`--list` prints them), each a
  one-string edit to a product file with a written argument for which gate should catch it. The
  full run is **in no workflow** and should not be: it mutates the product tree once per row and
  runs a gate per edit.
  Run `node tests/mutate.mjs --all` (or `--only M7`) by hand when you change something a gate is
  supposed to be watching. ⚠ An interrupted run leaves the **product tree mutated** — check
  `git status` before doing anything else.
  Its *anchors* are now in CI (`--verify`, above): a row whose anchor a refactor has moved counts
  as a **survivor**, not a skip, and until 2026-08-19 that only showed up for whoever ran the
  matrix by hand — which nothing did.
- **`tests/golden.mjs`** is absent from the publish path entirely.

### Gates that fire on changes you would not expect to be gated

- **A new subprocess anywhere in `js/` or `bin/`** — `tests/unit/spawn_hygiene.test.mjs` requires
  capturing spawns to set `windowsHide` and inheriting spawns not to. (`adapters/` is *not*
  scanned, so a plugin that spawns is on its own.)
- **Editing `.github/workflows/*.yml`** — structural assertions in `tests/unit/docs.test.mjs`
  gate `publish.yml`'s shape (found by `publishWorkflow`), and the test *every workflow that
  count-gates `node --test` pins the TAP reporter* discovers every workflow with a test-count gate
  and pins `--test-reporter=tap` on each `node --test` line. A unit test gates the CI files.
- **Adding any tracked file** — `tests/unit/package_manifest.test.mjs` (*every tracked file matches
  exactly one side of the partition*) demands every tracked
  path fall on exactly one side of a declared partition, *with a written reason*. Adding this very
  document required a `SHIPS` row; without one the tarball test fails, and it fails **before** the
  file is committed too, because npm packs by glob while the partition reads `git ls-files`.

---

## 2 — Changing the constitution

Three tiers, four different costs. Every law and doctrine rule has a **permanent id** — kebab-case,
derived from its English principle when it is created (`verify-before-asserting`,
`consent-before-push`) — declared by its heading, `### {{LAW:<id>}} <Principle Name>` or
`### {{DOCTRINE:<id>}} <Principle Name>`, and cited by it: `{{LAW:<id>}}`, `{{DOCTRINE:<id>}}`.
**The number is not stored anywhere.** `ruleCanon` in `js/build/source.mjs` computes it from the
rule's position (Roman in `laws/universal.md`, Arabic within its pack) at render time; the heading
renders `Rule III — <themed title>` and a citation renders as the principle's name, in italics,
identical in every voice — the same string an agent is told to write into its memory. So adding,
removing or reordering a rule rewires nothing. `constitutionProblems` refuses a citation by number,
an unknown id, a duplicate id, a heading with no id, and a retired id declared again. The ontology is
cited by section name, and adding a section to it is not a checklist, it is a design change.

To count the cross-references either tier already carries, from the repo root:

```bash
grep -rhoE "\{\{LAW:[a-z0-9-]+\}\}" src/ | wc -l
grep -rhoE "\{\{DOCTRINE:[a-z0-9-]+\}\}" src/ | wc -l
```

Both numbers move on every wave of editing, which is why the commands are here and the answers are
not.

### 2a — Adding a DOCTRINE RULE (the common case)

Five steps, plus the written-out rule totals in the test files named below. This is the slot most new
material belongs in, and it is cheap on purpose so that the invariant slot stays scarce.

1. `src/doctrines/<pack>.md` — add `### {{DOCTRINE:<new-id>}} <Principle Name>` plus the body,
   wrapped in a `LEAN` block with **both halves authored** — the heading stays outside the block,
   the full text goes in `LEAN:begin`, and the lean half is the rule *and its mechanism*, no maxims
   (the style rule is in `src/doctrines/README.md`, and `leanBlockProblems` refuses a rule with no
   block or an empty half). The id is kebab-case, unique across laws **and** doctrines, and never
   one listed in `RETIRED_RULE_IDS` (`js/build/source.mjs`). Where it goes in the file decides its
   number; appending is still the kind move, because `excludeRules` and the hook-gated addresses
   are keyed `<pack>.<n>` (see §2e). On the line directly under the heading, above `LEAN:begin`,
   add `<!-- note: summary: <one line> -->` — the one-line Principle the console prints under the
   rule's name. **That copy exists nowhere else**, and `ruleSummaryProblems` refuses a rule with
   none, two, an empty one or one off its line. Being an author note, it never reaches an emit.
2. `themes/_TEMPLATE.json` — add `DOC_<ID>` (`consent-before-push` → `DOC_CONSENT_BEFORE_PUSH`).
   ⚠ **This file *is* gated for this key family.**
   `themeFiles()` filters `_`-prefixed names and theme parity never sees the template, but
   `constitutionProblems` reads it alongside the fourteen voices for `DOC_*` and `LEX_*`
   specifically — because it is what `--sync-themes` seeds the *next* voice from. Every other key
   family in that file is still ungated.
3. Seed the fourteen themes:

   ```bash
   node bin/build-driver.mjs --sync-themes
   ```

   ⚠ `geneseed-build --sync-themes` is the same command; `geneseed build --sync-themes` is not —
   `cmdBuild` (`BUILD_FORWARD`) does not forward `--sync-themes`. Then restyle all
   fourteen by hand: `--sync-themes` writes the template's placeholder and only *prints*
   `RESTYLE these`; a shipped placeholder passes every gate.
4. `README.md` — the `+ N doctrines` half of the laws badge (`badge/laws-N%20%2B%20N%20doctrines`).
   `countTableProblems` holds it to the rule count across every pack, so `doctor` is red until it
   is bumped.
5. `CHANGELOG.md`.

**What a doctrine rule does *not* cost**, and each of these is a deliberate asymmetry:

- **No class entry.** There is no `LAW_CLASS` analogue: a doctrine rule's class *is* its pack, and
  there is no second taxonomy over it.
- **One count in the product, and only one.** The README laws badge (step 4); no `SHIPPED.md`
  triple, no prose mirror. The console spends
  `{N_PACKS}` / `{N_PACKS_ACTIVE}` / `{N_DOCTRINE_RULES}`, all computed at request time.
- **No citation to rewire.** But there *are* written-out rule totals to bump — expected values are
  written out, never recorded — in `tests/unit/emit_smoke.test.mjs`, `harness.test.mjs`,
  `setup.test.mjs` and the `web_api*.test.mjs` files. Each fails loudly with the new count; change the
  number *and* the comment that explains it. A rule in **craft** moves more: `setup` and
  `web_api*` also pin the craft-only narrowed counts, `generate.test.mjs` excludes every craft
  rule by address to empty the pack. Grep `tests/` for the previous
  rule's address before trusting this list. A rule long enough to matter can also breach the
  `full` carrier ceiling in `emit_smoke` — raise it with a dated note there, as every earlier
  move did.

⚠ **A doctrine citation in carrier text stands alone in its parentheses.** In
`src/AGENT.md.tmpl`, `src/modes/`, `src/postures/`, `src/doctrines/` and a kit's `rules.md`, write `… so X
({{DOCTRINE:<id>}})`, never `({{DOCTRINE:<id>}} says X)`. `dropExcludedCitations`
(`js/build/render.mjs`) removes an excluded rule's citation from the carrier only when its group
holds citations alone; `citationGroupProblems` (`js/inspect/checks-constitution.mjs`) refuses
anything else. A prose mention outside parentheses is fine.

⚠ **Cite only downward.** An always-on tier may never reference a toggleable one:
`constitutionProblems` refuses a `{{DOCTRINE:…}}` token anywhere under `src/ontology/` or
`src/laws/`, because a `--doctrines craft` build would then ship an invariant pointing at text its
`AGENT.md` does not contain. Doctrine→doctrine citations are fine and stay — every pack file ships
on disk whether or not it was built in. If the build's own default is narrowed,
`constitutionProblems` emits a `[note]` naming every citation that points at a shelved pack; notes
are printed and **not** counted, because a narrowed build is a configuration its owner chose, not
a defect.

### 2b — Amending an INVARIANT

Steps 1 and 8 of §2c, plus the rule's `<!-- note: summary: … -->` line if the Principle moved. Two cautions:

- `--footprint` defaults to **lean**, and a law's lean text is the authored `LEAN:else` half of
  its block in `src/laws/universal.md` (`resolveLean` in `js/build/render.mjs`). Amend **both**
  halves, or the amendment does not exist for most installs — and a doctrine rule is no different,
  since its rules got the same block. The on-disk `laws/`, `ontology/` and `doctrines/` copies
  always render at full, whatever the footprint.

### 2c — Adding an INVARIANT

Eight steps, and only the first is the rule itself. This is the expensive one, and it should be:
the bar is in `DESIGN.md` Decision 7, and most candidates belong in a doctrine pack instead.

1. `src/laws/universal.md` — add `### {{LAW:<new-id>}} <Principle Name>` plus the body. Citations
   are by id and resolve against the canon, so position is safe to choose — but append unless the
   order is the point: `LAW_CLASS` is keyed by the rendered number (see §2e). On the line directly
   under the heading, add the rule's `<!-- note: summary: <one line> -->`, as in §2a step 1 — the
   console's one-line Principle, gated by `ruleSummaryProblems`.
2. `themes/_TEMPLATE.json` — add `LEX_<ID>` in template order. Gated, as in §2a step 2:
   `constitutionProblems` holds the `LEX_*` keys as an **equality** with the declared law ids across
   all fifteen files (the fourteen voices and the template), so both a missing key *and* a leftover
   one are reported. That arm exists because an old renumber left `LEX_XXII`, `LEX_XXIII`,
   `LEX_XXIV` and `LEX_XXXVI` behind in every file and parity was silent.
3. `--sync-themes`, then restyle all fourteen by hand (§2a step 3).
4. `LAW_CLASS` in `js/inspect/inventory.mjs` — one of the six in `LAW_CLASSES` beside it.
5. `README.md` — badge `badge/laws-N` and the `N universal laws` sentence.
6. `SHIPPED.md` — the `N laws, N agents, N skills` triple.
7. `tests/unit/harness.test.mjs` — the negative fixture for the `LAW_CLASS` gate appends a law and
   expects the next numeral (`X` while there are nine), and `ROMANS` in `emit_smoke` lists the
   numerals written out. Bump both.
8. `CHANGELOG.md`.

⚠ While restyling, `{{LAW}}` must stay a **single word** in every theme (and so must
`{{DOCTRINE}}`). Both heading parsers match the tier noun with `\S+`, so a two-word value does not
error — the heading simply stops matching and the whole tier parses to nothing, in silence.
`constitutionProblems` refuses one, which is the only reason it is visible at all.

The carrier itself is gated: `tests/unit/emit_smoke.test.mjs` checks every rule reaches every one
of nine emit modes in order and themed, under both footprints, with a `CEILING` **and** a floor
(half the ceiling) on the rendered size. Its docblock carries the current measurement against
the largest carrier — the host-agnostic `files` bundle; no figure is repeated here, because a
typed headroom is stale by the next rule. Read that docblock before adding text to any tier; it is
re-measured, never nudged, and the ceiling is measured **with all five packs active**, which is
the only configuration it can speak for.

### 2d — Adding a whole PACK

Rare, and mechanical. On top of §2a for each rule the pack carries:

1. `src/doctrines/<pack>.md`, opening with its lead line — `**{{PACK_<NAME>}}** — how … .` A pack
   file `PACK_ORDER` names but cannot read, or one declaring no `### {{DOCTRINE:<id>}}` rule at
   all, is a refusal.
2. `PACK_ORDER` in `js/build/source.mjs` — the registration, and the render order. It is **narrative,
   not alphabetical** (craft → rigor → ops → process → comms); discovery sorts alphabetically and the
   renderer refuses a `.md` under `src/doctrines/` that `PACK_ORDER` does not name, rather than
   skipping it.
3. `PACK_<NAME>` in `themes/_TEMPLATE.json` and all fourteen voices. Unlike `DOC_*`, this family is
   held only by `themeParityProblems` — presence, across the voices, template excluded.
4. `DOCTRINE_BLURBS` in `js/maintain/setup-options.mjs` — the one-line description an installer sees in the wizard,
   and the only place a pack is ever explained to them. Missing entries fall back to the bare name.
5. `harness.config.json` only if this checkout's default must be *narrower* than every pack. The
   shipped file carries no `doctrines` key, and an absent key means all of `PACK_ORDER`, so
   step 2 already makes a new pack default-on. `constitutionProblems` refuses a `doctrines`
   array naming a pack this checkout does not ship.
6. The written-out **pack lists** in `tests/` — not only the rule totals of §2a. The full set is
   spelled out, in `PACK_ORDER`, in `emit_smoke`, `generate`, `harness`, `setup`, `web_api*`,
   `web_jobs` and `wizard`, and the wizard cells also feed one y/n answer per pack on stdin.
   Grep `tests/` for `'process']` and `ops,process` before trusting this list.
7. **Existing installs.** An install's pack set is read back off its carrier's `Active packs:`
   marker (§9), which names only the packs that existed when it was built, so a new pack reaches
   an existing install only if that install is re-emitted *and* the reader adds it. A pack that
   merely adds rules can stay off for old installs. A pack that *moves* a rule out of another
   pack cannot, or the moved rule disappears on the next rebuild — `comms` (2026-09-27) is the
   worked example. Through 3.x this was auto-migrated on sight; 4.0.0 retired that (CHANGELOG
   "Removed") because the detector it relied on breaks the day the donor pack regains a rule at
   the same old count. 5.0.0 removed the leftover warning and the `rebuild-all`/`upgrade`/`migrate`
   skip that went with it: an install older than the comms pack is rebuilt as it reads (see the
   upgrade guide for the floor).

---

### 2e — Removing, retiring or reordering a rule

Delete the rule's heading and both LEAN halves, and every rule after it renumbers on the next
render — no citation moves, because none names a number. Then:

1. `RETIRED_RULE_IDS` in `js/build/source.mjs` — add the id with what it was and where its text
   went. `constitutionProblems` refuses a retired id declared again, so an id that meant one rule in
   someone's notes can never come back meaning another. `liveAs` names the one tier that may still
   declare it (Law IX's `external-gate` lives on as a rigor rule). For a doctrine rule, write `was`
   as its address, `<pack> <n>` (`mark-the-ask` was `comms 5`): `retiredRuleAddresses` reads it, so
   an install that still excludes that address gets a WARN and a rebuild, not a refusal.
2. Every citation of the removed id — the doctor names each one; point it at the rule that now
   carries the text.
3. Its `LEX_<ID>`/`DOC_<ID>` key in all fifteen theme files (the equality arm names each).
4. The number-keyed tables, which the doctor checks against the canon: `LAW_CLASS`
   (`js/inspect/inventory.mjs`), and — only if a hook-gated rule moved — `HOOK_PINNED` in `checks-constitution.mjs` names the
   ledger keys, `CONSENT_RULE` and `HOOK_GATED` to move with it. `--exclude-rules` addresses are
   `<pack>.<n>` too (the flag also takes an id, but stores the address), and an install that excluded a shifted doctrine rule excludes its neighbour
   after a re-emit: prefer appending in a pack, and say so in the CHANGELOG when you cannot.
5. The count mirrors: README badge and prose, `SHIPPED.md`, and the written-out totals in tests.

Laws IX (External Gate) and XI (Absence Is a Claim) were removed this way on 2026-09-30; Echo the
Intent became IX.

---

## 3 — Adding a SKILL or an AGENT

**First, try not to.** Skills rot really fast. Can an existing skill absorb this, or can one be
merged or deleted to make room? Every skill adds a description to the always-on list and one more
candidate for routing to choose between, so add only what no sharpened existing skill covers.

**Order matters at the first two steps.** `missingReferencedSpecs` (in `js/build/bundle.mjs`) *aborts the
build* when `AGENT.md.tmpl` names a spec with no file — so the file comes before the table row, or
nothing builds at all. The refusal is clean: `tests/unit/emit_gates.test.mjs` (*a missing agent aborts a
global emit and leaves the install intact*) proves a refused emit leaves the prior install intact.

1. `src/skills/<name>.md` or `src/agents/<name>.md`. The shape is load-bearing: `# {{SKILL}}: <name>`,
   a blank line, then a `>` blockquote holding `{{DESC_<NAME>}}` — title, blockquote, nothing
   between. `doctor` checks both the presence of the purpose line and that the blockquote is the
   *first* block (`authoringProblems`, via `firstBlockquote` and `descBlockProblem`).
   **Agents only:** decide the model tier. No marker is `standard`; a read-only, read-and-summarise
   seat adds `<!-- tier: light -->`, and a judgement seat that must run on the session model adds
   `<!-- tier: strong -->`, on a line of its own directly above `## When to dispatch` (the build
   strips it; `--tiers auto` reads it). A seat that writes code is never `light`. Then the
   effort: no marker inherits the session's; a seat that only reads, argues or writes prose may
   step down with `<!-- effort: low|medium -->` directly above the tier line (or the heading).
   A seat that verifies work or writes code stays unmarked.
2. One row in the hand-authored table in `src/AGENT.md.tmpl` (the `## 3.` table for agents, the `## 4.` one for skills).
   Gated both ways: a row with no file, and a file with no row.
3. `DESC_<NAME>` in **all fourteen** themes. Theme parity catches a missing one; nothing catches
   an unstyled placeholder. That themed purpose opens the skill's body. **Skills only**, and
   kit and vendored skills too: one line in `src/skill-descriptions.json`, purpose and trigger
   in at most 80 characters, theme-neutral and in the third person. It is the emitted
   `description:` on every host, the only text the model routes on, and a vendored skill's
   upstream description moves to the first body line. 80 because the host lists skills under
   a budget (about 6 000 characters on a 200k model) and drops the descriptions of the
   least-used skills when the listing overruns it, which on a fresh install is any of them.
   `catalogueLineProblems` refuses a missing, stale, empty or over-long line, and
   `descriptionProblems` holds every emitted `SKILL.md` to the same limit. (This reverses the
   2026-11-11 themed-catalogue decision for the frontmatter line only, 2026-11-15.)
4. **Skills only** — `SKILL_CLASS` in `js/inspect/inventory.mjs`. Gated both ways, inside
   `countTableProblems`, which matters because the runtime fallback is silent: an unclassified
   skill renders as `build`.
5. `registry.json` — a row keyed `skills/<name>` or `agents/<name>` with `status` ∈
   {`experimental`, `approved`, `deprecated`}, a semver `version`, a non-blank `owner`, an ISO
   `added`, and `last_verified: ""`. **This is the most forgettable step**: four hand-typed fields,
   and the gate fires in both directions (`registryProblems`, `js/inspect/checks-repo.mjs`).
6. `README.md` — the badge, the `**🤖 Agents** (N)` / `**🛠 Skills** (N)` count, and for a skill the
   `·`-separated name in the 🛠 row (that enumeration is gated two ways, unlike the laws' one).
7. `SHIPPED.md` — the `N laws, N agents, N skills` triple.
8. `doctor --all`, then the suite.
9. **Skills only, and optional** — cases in `tests/fixtures/skill_triggers.json` (positives *and*
   near-miss negatives), then `node tests/skill_triggers.mjs --only <name>`. It is the one check
   that asks a real model whether the description routes: every gate above passes a skill that
   never fires. Hand-run, spends model calls on your own login, not part of the suite. Its
   sessions run with learn off and the tier in the sandbox (`tests/helpers/probe_fence.mjs`), and
   it fails if the real tier gained a fact or a gate-log line during the run. `--ambient` runs on
   Claude only.

**A vendored skill folder** (`src/skills/<name>/SKILL.md`) is a different shape: add it to
`VENDORED_SKILL_DIRS` (`js/hosts/native.mjs` — the literal is frozen in
`tests/unit/authoring_gates.test.mjs`), add a `src/upstreams.json` entry (`repo`, `commit` —
a 40-hex commit, never a moving branch — `author`, `license`, and `licenseFile`, a path under
`src/` or `null`; an optional `"frozen": true` marks text left at its pin on purpose: the weekly drift job skips it, `creditProblems` still validates it), write a `VENDOR.md` carrying `**Upstream key:** <that key>` and a
`{{CREDIT:<key>:<upstream path>}}` line, which renders the attribution into every install (the
folder ships its upstream's own LICENSE, so it gets no `LICENSE-<key>.txt` copy; a first-party
folder writes `**Upstream:** this repository` and a `**License:**` instead, and has no entry),
add the registry row — and **skip steps 2, 4, 6, 7**: the flat-spec globs only see `*.md` at the
top level. The doctor (`vendorPinProblems`, `creditProblems`) refuses a key with no entry, an
entry nothing credits, an entry missing `repo`/`author`/`license`, a bad commit, and a licence
file that is missing or outside `src/`.

**Porting a flat skill or an agent from another repository** is steps 1–9 plus a
`{{CREDIT:}}` token. Only an upstream not yet in `src/upstreams.json` needs a new entry, as
above, with the upstream's licence text at `src/licenses/<key>.txt` as its `licenseFile` (never
`null` here; two keys from one repo may share a file); a port from a listed upstream reuses its
key. Put
`{{CREDIT:<key>:<upstream path>}}` on its own line under the purpose blockquote; the render turns
it into `` *Adapted from [repo](url) (`path`) by author — license, modified.* ``, and for a skill the
emit adds `skills/<name>/LICENSE-<key>.txt` (an agent is one file, so it gets the line only). A
skill drawn from two upstreams carries two tokens, as `debug` does. A new entry also needs a
`` `<key>` `` bullet under README `## 🙏 Credits` — `proseMirrorProblems` gates that list both
ways. Do it in
the commit that brings the text in: no gate can find an unmarked port afterwards, because nothing
distinguishes it from first-party text.

Two traps worth knowing before you write the spec:

- **The word "Read-only" anywhere in an agent spec locks its emit.** It is a bare substring test
  (`isReadonly` in `js/hosts/native.mjs`). The escape hatches are explicit markers: `<!-- bash: allow -->`
  re-opens bash on every host (OpenCode gates it to `ask`), and `<!-- webfetch: allow -->`
  re-opens web fetch — the researcher is the one spec that carries it.
- **The console has a fourth, ungated copy of the skill taxonomy.** `SKILL_CATS` in
  `web/src/lib/lawCats.js` mirrors `SKILL_CLASS` with nothing comparing them (contrast the
  rules' classes, which the server sends from `LAW_CLASS`). Inventing a new *category* means editing that file —
  which drags in the `web/dist` rebuild — and an unknown category lands under Personal in the
  Library (`splitSkills` in `web/src/pages/Library.jsx`) with no warning.

**Merging or removing a skill keeps its old name working.** When a skill absorbs another, put
`<!-- aliases: old-name, other-old-name; removed in X.Y.Z -->` on its own line under the surviving
skill's purpose blockquote. `X.Y.Z` is the release that removes the old names: the minor after the
release that ships the alias, so a name lives at least one full minor as an alias. Claude Code
and OpenClaude then answer `/old-name` with the merged skill's body through a user-only
`skills/<alias>/SKILL.md`; OpenCode and Bob get a `command/<alias>.md`. Antigravity gets
neither: it has no user-only skill and no slash command. No form is counted as a skill, and each
says in its description when the name goes. When that release comes, delete the names from the
marker and add them to `RETIRED_ALIASES` in `js/build/source.mjs`, so an old `--exclude-skills`
still maps to the merged skill. An install that excluded the old name
now excludes the merged skill (`resolveSkillNames` in `js/build/source.mjs`), so a rebuild still
works. A skill removed with no successor goes into `RETIRED_SKILL_IDS` in the same file: its
exclusion is dropped with a notice instead of failing the rebuild, and the name can never be
used for a new skill. The one exception is a skill that comes back for the same tool, where an
old exclusion keeps its meaning: `herdr` left the list when the terminal-tools kit brought it
back. Such a name moves to `REVIVED_SKILL_IDS`, so an older build's unowned render under it is
still moved aside on a canonical global emit, with the kit on or off. The doctor (`aliasProblems`) refuses an alias that is malformed, duplicated,
already a skill, retired, or the name of an OpenCode command, a marker with no removal version,
and an alias whose removal version the package has reached.

**A skill or alias name must not be one a host keeps for itself.** Claude Code reserves `ship`,
`ship-local`, `steward`, `synced` (any capitalisation) and `anthropic-skills`; Antigravity reserves
`plugin`. A skill under such a name does not answer `/<name>` there, because the host's own copy
wins. The table is `RESERVED_SKILL_NAMES` in `js/hosts/reserved-names.mjs`, one row per host with
the page it was read from and the date. A host's built-in that a user skill of the same name
*replaces* (Claude Code's `/debug`, `/loop`, `/plan`) is not listed: shipping a replacement is
allowed. The doctor (`reservedNameProblems`) checks every skill on every host, and every alias on
the hosts that write aliases. Before you name a new skill, check the row of every host; when a host
ships a new release, re-read its page and update the row and its date. An alias under a reserved
name is not refused: the emit skips it on that host and writes it everywhere else (`writesAlias`),
which is how `ship` stayed an alias of `land` off Claude Code until 6.10.0. A renamed skill goes into
`RENAMED_SKILLS` too, so a rebuild carries its notes (`skill-notes/<old>.md`) to the new id.

**A rarely-needed half goes in a side file.** A skill body is paid in full every time the skill
loads. A branch only some runs need, or a big reference, can move into
`src/skills/<name>/<file>.md` beside the flat spec. The body keeps one pointer line, such as debug's
`**CI run red** → read [debug/ci.md](debug/ci.md) and follow it.` The side file costs nothing
until the agent follows that pointer, and then it costs its own size. So move a half only when
most runs skip it. The flat spec stays the source, so steps 1–9 are unchanged. The side file is
themed like a spec, and `{{LAW:id}}` citations resolve in it and are gated. Every emit writes it
next to the skill: `skills/<name>/<file>.md` in the flat bundle, and beside `SKILL.md` on every
native host, through `claim()`. Native hosts get a code-span path instead of the link:
`<this-skill-directory>` where the host announces the skill's directory, and the resolved
directory on Bob and in OpenCode commands, aliases included (`pointSideFiles` in
`js/hosts/native.mjs`). The doctor (`sideFileProblems`) requires a flat spec for the folder, `.md`
files one level down, no `SKILL.md`, and a link to every side file from the body.
`tests/unit/side_files.test.mjs` resolves every emitted pointer. The dead-link scan cannot,
because a code span is not a link. Measured on 2026-10-08, with the neutral theme at the lean
footprint: debug's SKILL.md went from 1.64k to 1.18k tokens and rule's from 2.33k to 1.83k
(chars/4).

### 3ter — Text for one host: a HOST block

Text that only one host acts on is dead weight in every other host's install, and a shared include
renders into ~60 files. Wrap it:

```
…do not write the notes file yourself.<!-- HOST:begin bob --> On Bob, append it yourself.<!-- HOST:end -->
```

The block is **kept** in a render for its host (`bob`, `claude`, `openclaude`, `opencode`), **dropped**
from a render for any other, and **kept** with no host at all (the plain `files` bundle, a bare
`renderAll`), so the bundle's bytes do not move. It is inline, so it can close a sentence the other
hosts still read whole, and it works inside either LEAN half. It does not nest. `resolveHostBlocks`
in `js/build/render.mjs` runs before CATALOG and LEAN; the host arrives as `renderAll`'s `host`
option, which each emitter sets. Doctor refuses an unknown host id, an unclosed block and a nested
one (`authorNoteProblems`). Before marking text as one host's, confirm that every other host's hook
or plugin really does what the text asks of the model: the first use is the self-improvement
include's Bob clause, because Claude Code and OpenClaude copy a `spec-feedback:` line in the
`learn` hook and OpenCode in `geneseed-learn.js`, while Bob's hook never sees the reply.

---

## 3bis — Adding a KIT

A kit is an opt-in bundle of skills, agents and rules for one stack, off unless an install names
it with `--kits` ([Kits](concepts/kits.md)). Nothing in the mechanism is specific to one stack.

**The manifest is the sole writer of membership.** `src/kits/<kit>.json`:

```json
{
  "description": "One line: what the kit is for.",
  "skills": ["<skill>"],
  "agents": ["<agent>"],
  "rules": "kits/<kit>/rules.md",
  "rulesWordBudget": 300,
  "catalogue": {
    "skills": ["| [<skill>]({{DIR_SKILLS}}/<skill>.md) | when to reach for it |"],
    "agents": ["| [<agent>]({{DIR_AGENTS}}/<agent>.md) | when to delegate to it |"]
  }
}
```

- `replacedBy` (optional, for a kit that a plugin can stand in for): `{ upstream, provider, missing, hosts, skills }`. `skills` maps each member to the plugin's skill and is complete (one per member, none extra); `hosts` spells a plugin skill per host with `{name}`; `upstream` is a key of `src/upstreams.json`; `provider` and `missing` are the two Workflow provider blocks the render leaves with the kit off (a host with a plugin, a host without), each inside `rulesWordBudget`. `kitProblems` checks all of it. It is the one case where a core file may link to a member: the render rewrites those links when the kit is off (`rewriteOffKitLinks`, `js/build/render.mjs`, in the one `renderAll` pass, never in an emitter). A new core mention of a member must therefore be a link, because `kitProblems` refuses a bare one (`<member> {{SKILL}}`).
- `workflows` (optional): OpenCode workflow names, each a shipped `adapters/opencode/workflows/<name>.js` that seats the kit's agents. `copyWorkflows` (`js/hosts/opencode.mjs`) copies one only with its kit on, so a kit-off install has no script that dispatches absent agents. `kitProblems` checks that each file exists and that no workflow is in two kits.
- `banned` (optional): strings no member file may contain, in the skill and agent specs, a skill's side files (flat, `skills/<m>/*.md`) and the kit's `rules.md`; `doctor` refuses each hit, naming file and line. A line carrying `<!-- banned: ok -->` is exempt (a rule that names the construct in order to forbid it).

`loadKits` (`js/build/source.mjs`) reads every `src/kits/*.json`; `src/kits/` itself never ships
(`NOT_BUNDLED` in `js/build/render.mjs`). The members stay **flat** in `src/skills/` and
`src/agents/`, never in a `src/kits/<kit>/skills/` folder: every host's native layer accepts only
`skills/<x>.md` and `agents/<x>.md` and would drop a nested file silently, and every check that
enumerates skills would miss it. `src/kits/<kit>/` holds only `rules.md`.

A skill member may also be a **folder skill**, `src/skills/<m>/SKILL.md` with no flat spec (a
vendored one, such as `diagram-design`). The render drops it by its stem with the kit off, as it
drops a flat one. Its catalogue row links the folder, `| [<m>]({{DIR_SKILLS}}/<m>/SKILL.md) | … |`,
and a flat member's row links `<m>.md`; `kitProblems` refuses the other spelling. A folder skill
listed in the template's folder-skills list is core, as a table row is.

**Per-kit cost:**

1. **Each member is a skill or an agent first.** §3 applies to it, with these differences:
   - **No row in `AGENT.md.tmpl`.** Its catalogue row, a table row of the same shape, goes in
     the manifest's `catalogue`. With the kit on, the render inserts the skill rows as the last
     rows of the §4 skills table (before the folder-skills list) and the agent rows at the end of
     the §3 agents table, on a host that does not catalogue that kind natively.
     `countTableProblems` checks the template's links and the kits' catalogue rows together
     against the flat specs, and `kitProblems` refuses a catalogue row for a non-member.
   - **No README badge and no `SHIPPED.md` count.** Core counts exclude kit members, so
     skip §3 steps 6 and 7.
   - **Still** a `DESC_<NAME>` in every theme, a `SKILL_CLASS` entry for a skill (the members are
     flat, so `srcStems('skills')` sees them), and a `registry.json` row.
   - **An agent's web glyph, required:** an entry in `GLYPHS`
     (`web/src/components/AgentGlyph.jsx`), then rebuild and commit `web/dist`.
     `web/src/__tests__/agentGlyph.test.jsx` gates every `src/agents/*.md`, kit members included.
2. **The manifest**, above.
3. **`src/kits/<kit>/rules.md`**, the kit's rules. The render puts it in the carrier's Kits block,
   after §2, only while the kit is on. It is plain text, not doctrine machinery: no rule ids, no
   per-rule exclusion, no hook-ledger row, and the same text at either footprint.
   `doctor` holds it to the manifest's `rulesWordBudget` (300 when unset).
4. **Membership and links.** `doctor` (`kitProblems`) refuses a member listed in two kits, a
   core skill listed in a kit, a member with no file or no registry row, a core file that links
   to a kit member (it would dangle in an install without the kit; a kit with `replacedBy` is the exception, above), and a kit file that links to
   another kit's member. Links run kit → core only. A kit's links to its own members do not
   protect them from `--exclude-skills`; its link to a core skill still protects that skill.
5. **The setup wizard.** It asks one yes/no per kit, after the install mode, and only when at least one kit exists. A kit with `replacedBy` defaults by detection (`superpowersKitDefault`, `js/maintain/plugin-detect.mjs`) and the question names what was read. Each
   shipped kit therefore adds one answer line to the stdin strings in `tests/unit/wizard.test.mjs`,
   and the `wizard-no-kit` job holds that the questions are skipped on a tree with no kit.
6. **Golden cells**: the matrix (`tests/helpers/matrix/emit.*.json`) carries kit on for `claude` and
   `opencode`, the kit-off baseline (`kits: []`, spelled `--kits none`), and three deletion cells
   (kit on to off). One deletion cell sets `edit` (a map of sandbox path to appended text) so a member
   is the user's own before the kit goes off, and `sovereign` excuses it: the prune keeps it (R6). A kit with `replacedBy` also gets a Bob cell for each state (no plugin there). A deletion cell must remove something, so there is no off-to-on cell: that direction is a unit test.

**What a kit costs an install** — what to weigh before adding one:

- **Hooks: zero.** The hook binary never reads a kit, so a kit adds no time to any tool call.
- **The carrier:** the Kits block. Each kit is measured against its own
  `rulesWordBudget`, not the core carrier ceiling, which stays measured on core alone.
- **The skill listing:** one description per kit skill, every session, while the kit is on.
- **An install without the kit: nothing.** Its members are not written, and a default build
  has no `Active kits:` line. The one exception is a kit with `replacedBy`: with it off, the Kits
  block carries its Workflow provider block (the `superpowers` kit's, today), so a default build is
  no longer byte-identical to one made before that kit.

**Retiring a kit** puts its id in `RETIRED_KIT_IDS` (`js/build/source.mjs`), with the reason
beside it. An install whose `Active kits:` line names it drops it wherever that line is read back
(`rebuild-all`, `update`, `migrate`, `diff`, the web console), without failing; `rebuild-all`, `update` and `migrate` print a notice. `doctor` refuses a retired id on a new kit. `none` is
already there: `--kits none` means no kits.

**Moving a core member into a kit** takes a row in `MOVED_INTO_KITS`
(`js/maintain/kit-migration.mjs`), or every install that has it loses it on its next rebuild without
a word. `action: 'on'` turns the kit on while the install's manifest still owns a member (the
members were core, so the install never chose to drop them); `action: 'notice'` leaves it off and
prints one line that names `--kits <kit>`, for a kit whose other members the install never had.
`moved` narrows what counts to the skills that moved. The read is off `owned`, never a release
number: a build with the kit off prunes the members, so the next read owns none and says nothing.

**Kits are not packs.** Never add a kit to `PACK_ORDER`. A missing `Active packs:` line reads as
every pack, so a kit there would switch itself on in every install built before it existed.


---

## 4 — Adding a PLUGIN, a HOOK verb, a doc page, or a HOST

### 4a — An OpenCode plugin

The `geneseed-` prefix and the `.js` suffix are mechanically load-bearing: the badge count, the
`{N_PLUGINS}` substitution and the four-way gate all key off that glob.

1. `adapters/opencode/plugins/geneseed-<name>.js` — ESM, zero dependencies. The factory-export
   convention is real (OpenCode requires it) but **ungated**; the only generic gate on plugin
   source is `node --check` (the one spawn in `authoringProblems`).
2. `docs/reference/plugin-<name>.md` — one page titled `geneseed-<name>`, `section: "OpenCode plugins"`,
   linked from the list in `docs/reference/opencode-plugins.md` (gated: every plugin file needs
   both). The count in the overview's intro renders from `{N_PLUGINS}`.
3. `docs/understand/machine-opencode.md` — a row in the OpenCode map table (Piece · What it does
   for you · Kind · Cost · Turn it off). **Hand-written and ungated** beyond the table parsing.
4. `docs/concepts/host-matrix.md` — check the capability matrix still tells the truth.
5. `README.md` — **three** sites: the badge, the `N plugins` prose, and the 🔌 Plugins row.
6. `SHIPPED.md` — the bare name inside `plugins (…)`; that list must equal the directory exactly,
   in both directions (`tests/unit/web_api_docs.test.mjs`, *every plugin ships a reference page and
   its README/SHIPPED rows*).
7. `adapters/opencode/README.md` and `docs/opencode-plugin-setup.md` — spelled-out counts, in
   **word form** ("seven" → "eight"), the second file twice.
8. `tests/plugins/<name>.test.mjs`. Auto-discovered; no workflow edit.

No `registry.json` row, no `package.json` edit — `files[]` ships `adapters/` whole.

A plugin cannot import a sibling, so a helper it shares with another plugin is a copy. Its home
is a source file under `adapters/opencode/shared/` (never loaded, never installed: the emitters
read only `plugins/` and `workflows/`), and its row goes in `PLUGIN_HELPERS` in `tests/twins.mjs`.
Put a new shared helper there, not in a plugin, then run `node tests/twins.mjs --write`.

### 4b — A hook verb (claude + bob)

The mechanical part: implement `cmd<Verb>` in its own `js/hosts/hooks-<verb>.mjs` (a gate shares `js/hosts/hooks-gate.mjs`); wire the command string in
`hookGroups` (`js/hosts/settings-groups.mjs`, spelled `` `${run} <verb> …` `` — the gate scrapes that
shape); add the entry to `VERBS` in `bin/geneseed-hook.mjs` with **exactly two-space indent**; add
a row to `js/cli-table.json` with a help string over 20 characters. Then give the verb an absolute
unit gate, or name it in `NATIVE` (`tests/unit/hook_cli.test.mjs`), which holds a verb to the
structural rules instead; the reverse check refuses a `NATIVE` name no entry point carries.

### 4c — A documentation page

**One file, no rebuild, no server change.** `docs/<folder>/<id>.md` — folder ∈ understand,
guides, concepts, reference; the stem is the id and must be unique across folders (a duplicate
throws). The same file is what GitHub shows, so write for both
(`tests/unit/docs_tree.test.mjs` gates it). Frontmatter is JSON-per-value, not YAML
(`docFrontmatter` in `js/web/docs.mjs`):

- `group` must match an id in `docs/_groups.json` — gated by `docs_tree.test.mjs`.
- `section` (optional, a non-empty string — gated by `docs_tree.test.mjs`) files the page under
  a sub-part of its folder in the console's list, breadcrumb and Previous / Next; without one it
  sits under **General**. Sections order by the smallest `order` among their pages, pages within
  a section by `order` (`bySection` in `js/web/docs.mjs`). `description` (optional) is the
  list row's second line. Keep a page to about 700 words: a longer one becomes a section of
  short pages, each standing alone (its own intro line, links to its siblings).
- `kind` ∈ `markdown | concept | map | glossary | about | cli`; anything else 404s. `map` is a
  concept page whose Piece/Kind/Cost table the console turns into the clickable map.
- `harness: "opencode"|"claude"|"openclaude"|"bob"` hides the page from the other hosts — keep it
  for how-tos that cannot run elsewhere; a reference page says its host in its title instead.
  `claude` is the Claude-engine family: it shows to Claude Code, OpenClaude, Bob and Antigravity alike.
  To name several hosts, give a JSON list: `harness: ["claude", "openclaude"]` shows to exactly
  those hosts — inside a list `claude` is Claude Code alone, never the family — so that page
  is hidden from Bob and Antigravity. The value is JSON like every frontmatter value; `[claude, openclaude]`
  unquoted is refused by `tests/unit/docs_tree.test.mjs`.
- Link pages with relative `.md` links; the console rewrites them to `#/docs/<id>`. A host-only
  passage is `<!--harness:x-->` + a visible `*(OpenCode only)*` / `*(Claude Code only)*` /
  `*(OpenClaude only)*` / `*(IBM Bob only)*` line, with the same family rule as pages. A
  passage for several hosts lists them, `<!--harness:claude,openclaude-->`, labelled
  `*(Claude Code and OpenClaude only)*` (names in the marker's order, joined by *and*).
- No `{N_*}` token in `understand/` or `guides/` — GitHub would show it raw.
- `kind: "markdown"` pulls from a repo file via `source:`, traversal-guarded.

Inline `<!-- harness:claude -->` blocks strip per host and **fail open** on an unbalanced marker —
the page renders, wrong, with nothing red.

---

### 4d — A host

**A host is not one row.** `HOSTS` (`js/hosts/hosts.mjs`) is the table two maps are derived
from (`EMIT_HOST_SCOPE` and `EMIT_FOR` in `js/hosts/installs.mjs`, and `CLAUDE_STYLE`). Every
other site below is typed by hand. `tests/unit/host_tables.test.mjs` fails for the tables marked
*(pinned)*; the rest have no gate, which is why this list exists.

Decide first: is the host **Claude-shaped** (a settings file that runs hook commands, a root
instruction file, `SKILL.md` skills) or does it need its own engine, as OpenCode does? A
Claude-shaped host rides `js/build/emit-claude.mjs`; anything else is a new emitter and a much
larger change than this list.

1. `HOSTS` in `js/hosts/hosts.mjs`: the row (`host`, `family`, `configDir`, `projectMarker`,
   `agentFile`, `catalog`), a `<host>ConfigDir()` beside the others, and `CARRIERS` /
   `carriersFor` if the root file sits somewhere new. Set `catalog.agents` only for what you
   have seen the host list to the model by itself.
2. `EMITS` in `js/build/args.mjs` *(pinned)*: `<host>` and `<host>-global`.
3. `CLAUDE_SHAPED` and the two dispatch tables under it in `js/build/driver.mjs`: one row per
   scope, with the summary line the emit prints. Name the settings file by its real path.
4. `hookGroups` in `js/hosts/settings-groups.mjs`: the hook groups in the host's own events and
   verdict dialect, and `--host <id>` on each command. A host that cannot ask (Bob) needs its
   block set decided in `BLOCK_RULES` (`js/hosts/hooks-gate.mjs`).
5. `js/hosts/native.mjs`: the agent and skill frontmatter dialect, and how a user-only skill
   is hidden from the model.
6. The gate-config markers: `GATE_CONFIG_MARKERS` in `js/hosts/hooks-rule.mjs` *(pinned)* and its
   hand copy in `adapters/opencode/plugins/geneseed-guard.js`, which leaves out `.opencode`.
   A write under the new host's project layer can switch a gate off.
7. `NATIVE_ROOT` in `js/hosts/hooks-context.mjs` *(pinned)*: the root file the host loads by
   itself, so the context hook does not inject it a second time.
8. `mcpConfigFor` in `js/hosts/mcp.mjs` *(pinned)*: where the host reads MCP servers from.
9. `PROBED_VERB` and `probeShell` in `js/inspect/checks-probe.mjs` *(pinned)*: which verb
   refuses on this host, under which shell, and `probesFor` if the host sends its own payload
   shapes.
10. `HOST_LABELS` in `js/inspect/checks-repo.mjs` *(pinned)*, then a column in
    `docs/concepts/host-matrix.md` and `docs/concepts/enforcement-table.md` (`geneseed doctor`
    fails without them), and a row in `## What is verified` saying how the host was checked.
11. `DOC_HOSTS` in `js/web/docs.mjs` *(pinned)*: the Docs selector's entry and family.
12. The setup menu, `js/maintain/setup-options.mjs`: `EMIT_OPTIONS` *(pinned)*, appended after the
    last entry because the menu is answered by number; the host's display name, and its row in
    the "is it installed" detection table (`HOST_TOOLS` in `js/maintain/profile-apply.mjs`).
13. `js/inspect/cost.mjs` (`userOnlyTest`, `catalogueChars`), `js/hosts/excludes.mjs` and
    `js/inspect/status.mjs`: each branches on the host id. So do `js/lib/node-floor.mjs` (the
    ask a gate prints below the Node floor, in the host's own verdict dialect), `js/inspect/doctor.mjs`
    (`learnCommandNotes`), `js/hosts/activity.mjs` (Bob's path and SessionStart special cases),
    `js/hosts/installs.mjs` (`openclaudeDualHarnessRoot`, which asks whether a host shares the root
    file OpenClaude reads), `js/maintain/setup.mjs` (the project-emit list that asks for a repo
    root, and `TOOL_NAME`) and `js/hosts/memory-files.mjs` (`learnState`). Decide each, and when
    the host is left out, say why in a comment.
    A host whose project carrier sits inside its own layer (`carrierInLayer` on its `HOSTS` row,
    as OpenClaude and Antigravity have it) never touches a root file, so the shared-carrier code
    (the managed block, the dual-harness note) does not apply to it.
14. `tests/host_canary.mjs`: a `HOSTS` entry if the host is on npm. If it is not, say so in
    the docblock and in `## What is verified`, and write the by-hand steps into
    `docs/guides/verify.md`. `GENESEED_HOOK_TAP` records what the host really sends.
15. `tests/golden.mjs`: the emit cells. `adapters/<host>/README.md`, a
    `docs/guides/install-<host>.md`, and the README's matrix.

## 4bis — Adding a RUNTIME DEPENDENCY

**Short answer: you vendor it, or you do not add it.** A dependency arrives as tracked source under
`js/vendor/<name>/`, imported by relative path, landing in the same `git merge --ff-only` as the
code that imports it. It never comes from a registry at install time. `tests/unit/dependency_policy.test.mjs`
gates this, and its header carries the long form.

This is not conservatism. The npm route is *unbuildable* here, for three reasons that were measured
rather than assumed:

1. **Every fixture would die at module load.** `copyCheckout` lists the tree with
   `git ls-files --cached --others --exclude-standard`, which honours `.gitignore`, and
   `.gitignore` ignores `/node_modules/`. The copy is written outside the repository, under the OS
   temp root, and the product is run out of it as a real child process — so Node's upward resolver
   walk starts in temp and finds nothing. Every test file that calls `copyCheckout` builds such a
   copy. And this is not a
   fixture defect to work around: a user's fresh `git clone` has no `node_modules` either. **The
   fixture is that clone.** Giving the fixture something the real install lacks makes it stop
   reproducing the failure it exists to catch.

2. **The clone channel cannot install, and it is the only channel that would need to.** `geneseed
   update` is `git pull` + rebuild. `npm ci` deletes `node_modules` before refetching, so a blocked
   download leaves an install whose CLI cannot start — the one outcome the update must never
   produce. `npm install` writes the tracked `package-lock.json`, so `preflight()`'s
   `git status --porcelain` then reports a dirty tree and the *next* update refuses with "You have
   local changes": a self-poisoning update. Meanwhile npm/npx installs already resolve
   `dependencies` at install time and need nothing from us. There is no overlap between the channel
   that would need a sync step and the channel where one could work.

3. **The hook path pays per tool call.** `bin/geneseed-hook.mjs` loads on every tool call of every
   agent session (`AGENTS.md` has the probe and the current figure). A relative import costs no
   resolver walk; a bare one does.

What vendoring costs, by contrast, is almost nothing: `files[]` already carries `js/` and the
manifest partition already carries the `js/` prefix row, so a vendored subtree costs **zero**
manifest lines and zero partition lines. The existing doctor gate already covers a bad drop, because
`runDoctor` validates the pulled tree in a fresh interpreter before the rebuild.

**The one exception, and it is not a loophole.** `adapters/` does not run in this tool's process — it
ships into OpenCode's. A module the *host* provides is resolvable there and nowhere else, so
reaching for one is legitimate. But it must be a **guarded dynamic import with a working degraded
path**, never a static one: an older host that lacks it would otherwise fail the whole plugin at
load instead of losing one capability. `geneseed-workflow.js`'s `@opencode-ai/plugin` is the shape
to copy. The allow-list in the gate is two-sided — an entry nothing imports fails as loudly as an
import nothing declares.

**Before proposing one at all, price it.** At the time this was written there were 463 import
specifiers under `js/`, `bin/` and `adapters/` and exactly one was bare — the host-provided
exception above. The invariant already held; it had simply never been written down. A library that
would delete fewer lines than its vendored source adds is not a saving.

## 5 — Rules that cost something to learn

These are not checklist items. The numbers are kept because code cites §5.3; §5.1 (the hook-verb
gate, now in §4b) was settled, and the history of all four is in [design history](design-history.md).

### 5.2 Theme text is free to edit

Theme text is held only by `doctor --all` — key presence, cross-theme parity, and no unresolved
tokens — which is a claim about structure, not wording. Restyle freely. What still bites is
`LOADED_SIGIL` uniqueness (§6): it is load-bearing for theme detection and nothing checks it.

### 5.3 ⚠ The hook shim is machine-wide and last-writer-wins

`~/.geneseed/bin/geneseed-hook[.cmd]` has no per-install component. The last checkout to emit
anything owns **every** install's hooks. Emitting from a git worktree or a temp copy used to
repoint the shim at that disposable path; removing the worktree then killed hooks for every
install on the machine.

**`hookPrefix` now refuses the claim** (`js/hosts/shim.mjs`, `ephemeralCheckout`): an emit whose
checkout is under the OS temp root, or is a linked git worktree (`.git` is a *file*), leaves a
shim that still resolves exactly as it is and wires the emitted hooks to it anyway. The bundle it
writes is byte-identical to a normal emit — the install simply keeps running the durable
checkout's entry, which is what last-writer-wins already handed every other install. A shim that
is **absent or already dead** is still written from anywhere, so a first emit on a fresh machine
works and the suite's own sandboxed emits are unchanged.

Two gates hold it: `tests/unit/hook_form.test.mjs` pins the rule (including the worktree arm,
reachable because `ephemeralCheckout` takes the temp root as a parameter), and
`tests/shim_intact.mjs` — a step in `ci.yml` and `publish.yml`, *after* `node --test`, because
each test file runs in its own process and the file that causes this is not the file that would
notice — fails if the suite left the shim naming anything that is not there. The same step fails
if a test touched the machine tier: a change report naming test fixtures or the temp root, or, behind
CI's `.suite-fence`, any file in the tier. After `node tests/shim_intact.mjs --start`, the next run
also fails on any memory fact file or `.gate-log.jsonl` line the tier gained since.

This is not hypothetical — it happened while this file was being written. Several agents were
verifying gates out of copied checkouts (the `copyCheckout` fixture pattern
`tests/unit/harness.test.mjs` uses), one of them emitted, and the shim ended up pointing at
`…/Temp/gs-fix-8DYuJP/bin/geneseed-hook.mjs` — a directory that no longer existed. Every hook in
every install on the machine was dead and nothing said so.

The recovery is free, which is the part worth remembering: **`doctor` detects it and the run's own
emit repairs it**, reporting *"the checkout most likely moved … no further action needed"*. That
is still the answer for the case the guard cannot cover — a real checkout that genuinely moved —
so after any session that emitted from somewhere unusual, `doctor --all` from the real checkout
remains the cheapest thing to run.

Related: a stray `console.log` on a hook path silently disables a gate. Hooks signal through
stdout JSON and return 0 on every path — a printed byte is not a warning, it is a disabled gate.

### 5.4 Expected values are written out

Every expected value lives in the test file that asserts it, above a sentence saying which
decision it pins. There is no snapshot directory and no `--record`, so a red test is a step:

> **Change the expectation and the sentence that explains it in the same commit, and say why in
> the message.**

The CLI surface is no longer the most expensive thing in the repo to change. Editing a verb's help
text or flags is now an ordinary edit: `js/cli-table.json` is the owned document, and
`tests/unit/text_layout.test.mjs` renders every verb through `formatHelp` to check the layout
holds. Three hand-written equalities still converge on it and are cheap to keep in step — the
command count and the hidden-argument rule (`tests/unit/cli_table.test.mjs`), and
`tests/unit/docs.test.mjs`, which validates every fenced `geneseed <verb> <flags>` line in
`README.md`, `SHIPPED.md` and every page under `docs/{understand,guides,concepts,reference}/` against the table.

---

## 6 — Hand-maintained, therefore rotting

Each of these is a copy of a decision that lives somewhere else, with no gate on its *accuracy* —
only, at best, on its presence.

| What | Where | Gated on |
|---|---|---|
| `§N` cross-references into `AGENT.md`'s anatomy | `src/skills/*`, `src/agents/*`, `adapters/**` | **range only.** `constitutionProblems` refuses a `§N` the template declares no section for — which catches a pointer past the end, the shape *removing* a section leaves. It cannot catch one that still resolves and now means something else, which is the shape *inserting* a section leaves, and is what actually happened when `## 2. Doctrines` pushed every later section down one. **Renumbering the anatomy means `grep -rn '§' src/ adapters/` and reading every hit.** Four satellites and a live OpenCode deny message shipped stale because the sweep stopped at `AGENT.md.tmpl` |
| Per-rule Principle lines | the `<!-- note: summary: … -->` line under each rule heading in `src/laws/universal.md` and `src/doctrines/*.md` | presence and placement only (`ruleSummaryProblems`), never accuracy |
| The themed constitution titles, one key per rule and per pack in each of the 14 voices — `LEX_<ID>` (one per law), `DOC_<ID>` (one per doctrine rule), `PACK_<NAME>` | `themes/*.json` | key presence only — a shipped placeholder is green. `LEX_*` and `DOC_*` are held across the template too, and in both directions; `PACK_*` only across the voices |
| The README keyword enumerations | `README.md`, `docs/concepts/rules.md` | nothing |
| The per-host map of what lands on a machine | `docs/understand/machine-opencode.md`, `docs/understand/machine-claude.md` | table shape only, never accuracy |
| Section labels and page subtitles | `web/src/lib/sections.js`, `web/src/pages/Docs/index.jsx` | nothing |
| `THEME_BLURBS` (8 of 14), `ART` (8 of 14) | `js/maintain/setup-options.mjs`, `js/ui/anim.mjs` | nothing — missing entries fall back silently |
| `LOADED_SIGIL` uniqueness | `themes/*.json` | nothing, and it is load-bearing for theme detection |
| The emit-size `CEILING` | `tests/unit/emit_smoke.test.mjs` (`const CEILING`) | a hand-transcribed measurement |

---

## 7 — Still open

Each is small, and each costs a contributor a wrong turn until it is done. What was found and
fixed here before is recorded in [design history](design-history.md).

- **`AGENT_LESSON_PROMPT` has no drift gate.** Its sibling `LEARN_PROMPT_HEAD` is checked for
  extractability; this one's parity test was retired. Reformat the declaration in
  `geneseed-learn.js` and the per-agent lesson prompt silently degrades to a two-line fallback.
- **The fenced-command gate skips the maintainer docs.** `tests/unit/docs.test.mjs` validates
  every `geneseed <verb> <flags>` line against `js/cli-table.json` in `README.md`, `SHIPPED.md`
  and the user docs tree — not in `DESIGN.md` or the `docs/*.md` maintainer pages.
- **No `verify` script.** The root `package.json` has `lint` and `typecheck`; the rest of what CI
  runs is still reassembled by hand from §1. A script chaining lint, typecheck, the suite and
  doctor would make §1 executable rather than descriptive.

---

## 8 — Release

Version lives in **`harness.config.json`** (the owner) and is mirrored into `package.json` — both
gated. Every other appearance is derived at runtime (`.geneseed-version` markers,
`agent-overrides.json` `_version`), and gated as a *relationship* rather than a literal, which is
why no test pins a version string and none should.

Do not run `npm version`. Bump the two files by hand, add the `CHANGELOG` section, update
`SHIPPED.md`, rebuild `web/dist` if `web/src` moved, run the commands from §1, and merge to
`main`. **The bump is the release** (since 2026-10-23): when CI finishes green on that push,
`publish.yml` sees a version npm does not have, re-runs its gates, publishes it, and creates the
`v<version>` tag and the GitHub release from the version's CHANGELOG section. A push that does not
change the version stops at the `release-check` job. A manual rehearsal still works:

```bash
gh workflow run publish.yml -f dry_run=true
```

Two structural facts worth carrying:

- **`publish.yml` runs Node 24 and `npm@11`**, because trusted publishing requires them. Toolchain
  defaults that differ from Node 22's broke the release twice: `npm pack --json` changed its
  container between majors, and Node 24's default test reporter made the count gate read zero on
  a green suite. `ci.yml` now meets both before a release does — a `validate` leg on Node 24, the
  packaging suite re-run under `npm@11`, and the TAP reporter pinned in both workflows.
- **Renaming `publish.yml` breaks publishing silently** — npm keys the trusted publisher on the
  filename.

`publish.yml` never runs `tests/golden.mjs`, so the two self-comparisons are absent from the
release path; they run only in `ci.yml`'s `node-cells`.

A sweep-and-replace version bump must not touch `registry.json`'s per-entity `"version": "1.0.0"`
rows, nor `web/package.json`.

---

## 9 — How an existing install picks up a change

| Install shape | Command | What it refreshes |
|---|---|---|
| git checkout | `geneseed upgrade` | export improvements → preflight → ff-only pull → `doctor` on the pulled tree → re-emit this bundle → bounce the web daemon → `rebuild-all` |
| npm | `npm install -g geneseed@latest`, then `geneseed rebuild-all` | there is no `postinstall`; the two steps are manual |
| any | `geneseed rebuild-all` | every **active** install, each re-read in its own values: theme, emit, footprint, posture, mode, and the two doctrine axes (`Active packs:` and `Excluded rules:`, read back by `doctrinesForBuild` and `excludedRulesOfDir`) |

**Which installs get missed:** project installs that were never registered; installs disabled via
the `.geneseed-disabled` stash; registry rows whose directory is gone; and everything after the
point where a `rebuild-all` fails mid-loop — it is best-effort by contract and leaves a mixed
machine. Autostart entries are surveyed and reported, never rewritten. An install whose carrier
predates the comms pack (§2d item 7) is no longer skipped: it is rebuilt as it reads.

**A global emit also folds.** In a host's own config directory it moves that host's stores into the
shared tier (`foldOnEmit`, `js/build/fold.mjs`), so a rebuild is not only a re-render there. Nothing
moves on a project install, in `geneseed diff`, or under a `--config-dir` that is not the host's own.

**The web daemon serves the code it launched with**, plus an in-memory cache of every dist file.
After a `web/dist` rebuild the correct move is `geneseed web restart`, not a hard refresh —
otherwise the daemon serves an `index.html` naming assets that `emptyOutDir` deleted, the static
handler falls back to `index.html` at 200 with `text/html`, and the browser reports a MIME error.

⚠ A bare `geneseed web` runs in the **foreground and writes no record**, so `web stop` reports
"no running server recorded" and exits 0, and `web restart` starts a *second* daemon. Recovery is
to kill every pid on the port, then `geneseed web start`.

`--port N` on `web stop|restart|status` names *which* daemon: the verb acts only if the record is
on N, and refuses (exit 1, nothing sent) when it names another port. A test instance on another
port is therefore stopped with `--port`, never with a bare `web stop` — that one stops whatever
the record names, usually the live console on 4747.

When the preferred port is taken, `clearPort` (`js/web/daemon.mjs`) asks `/api/ping` who holds it. The ping carries `rootId()`, a hash of the checkout root. A holder with our root is asked for a nonce (`/api/ping?shutdown=1`), then asked to shut down on `/api/shutdown` with `X-Geneseed-Nonce` and `X-Geneseed-Secret`: a MAC of the port and the nonce under the install secret in `.geneseed-web-secret` (32 random bytes, created once next to the daemon record; mode 0600 on POSIX, the folder's inherited ACL on Windows). The console accepts each nonce it minted once, within 30 seconds, so a proof that an impostor collects is good nowhere later. The secret itself is never sent, and no pid is ever signalled, so a listener that only claims our root cannot cause harm. A holder of our root that answers `nonce: null` holds no secret (a foreground console, or a daemon that could not read its secret), and one that answers no `nonce` predates the handshake; both are named and left alone. Any other answer is left alone and named. A console older than the field has no root, so it is never assumed to be ours.
