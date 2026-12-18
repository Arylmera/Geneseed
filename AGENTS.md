# Geneseed — working in this repo

Geneseed generates agent-harness configuration — laws, doctrines, skills, agents — from `src/` and
`themes/`, and installs it into host tools (Claude Code, OpenCode, Bob, OpenClaude). It ships as an
npm package and as a plain git clone that self-updates with `git pull`.

**Start with [`js/README.md`](js/README.md)** — the module map, and the "where do I add X" table.
For what an addition *costs*, [`docs/extending.md`](docs/extending.md) is the standing answer.

---

## The three binaries, and how to tell them apart

| | |
|---|---|
| `bin/geneseed-cli.mjs` | `geneseed` — the user-facing CLI. 20+ verbs, parsed from `js/cli-table.json`. **May not spawn** (transitive `child_process` ban; doctor's `node --check` is the one allow-listed exception) |
| `bin/geneseed-hook.mjs` | `geneseed-hook` — what the emitted `settings.json` invokes **on every tool call**. Six verbs wired in settings, plus `learn-worker`, which no settings file wires; refuses everything else by name. Paid on every tool call: see "The hook path is paid on every tool call" for the probe |
| `bin/build-driver.mjs` | `geneseed-build` — the generator. Render flags (`--emit`/`--theme`/`--footprint`/`--out`/`--sync-themes`) and the emit targets. Also under a hard `child_process` ban |

## Proving a change

There is no `npm test`. Run these by hand.

```bash
npm run lint
npm run typecheck
```

`typecheck` is `tsc --noEmit` with `checkJs` over `js/` and `bin/`: nothing is emitted, a fix is a
JSDoc annotation, and `strict` is off (`tsconfig.json` says why).

```bash
npm run docs:api
```

Builds the `js/` API reference into `api-docs/` (ignored) with typedoc. Any warning is an error:
run it after you change a doc comment's `{@link}` or rename a symbol that one points to.

```bash
node tests/heavy.mjs suite
```

**One heavy proof per machine.** The suite, the fuzz run, `host_canary.mjs`, `golden.mjs` and
`mutate.mjs --all` each go through `tests/heavy.mjs`, which holds a machine-wide lock
(`~/.cache/geneseed/heavy.lock`) while it runs them. Several agents once ran three suites and an
eight-shard `golden.mjs --cli` at once: the PC stopped answering, and a suite went red on load
timeouts. A second heavy proof now waits its turn and then runs, printing the holder as it waits.
After 30 minutes (`GENESEED_HEAVY_WAIT_S`) it gives up with exit **75** and `QUEUE TIMEOUT — not a
test failure`: nothing ran, so nothing is red. A lock it cannot make (an unwritable `~/.cache`)
exits **71** with `SETUP ERROR — not a test failure`. Because it may queue, launch a heavy proof with
`run_in_background` (it counts for the done gate once its notification says it finished) or with
a long timeout. `-- <node args…>` passes any other command through verbatim. CI keeps the raw
commands below: it runs one job per machine.

`suite` runs `node --test --test-concurrency=8 --test-reporter=tap "tests/**/*.test.mjs"`.
**Quote the glob** — node expands it, not the shell — and keep `--test-reporter=tap`: CI gates on
the reported *count*, not the exit code, because `node --test` over a glob that matches nothing
prints `# tests 0` and exits 0. A gate that fails open. `--test-concurrency=8` because the suite
mostly waits on child processes: the default (cores − 1) took 151 s on 4 cores, 8 took 100 s. On
Windows it buys nothing (spawning is CPU-bound there), so CI and `suite` leave Windows at the default.

```bash
node tests/shim_intact.mjs
```

Right after the suite: the only check that no test touched the machine tier (`~/.config/geneseed`) or left the machine-wide hook shim pointing at a
deleted temp directory (which silently kills every hook on the machine). It reads the tier's change
report (no fixture or temp path) and, behind CI's `.suite-fence`, any file in the tier. Run
`node tests/shim_intact.mjs --start` before the suite to add a third check: the next plain run
compares against that baseline and fails on any new memory fact file or new `.gate-log.jsonl` line
in the tier. A live session that learns during the window trips it too, so read what it names. `tests/skill_triggers.mjs` runs the same comparison over its own run.

```bash
node tests/heavy.mjs -- --test --test-reporter=tap "fuzz/*.fuzz.mjs"
```

Fuzzes the hook gates' stdin through the real entry point (a process per case, so it is outside
the unit glob). Run it after touching anything under `js/hosts/hooks*` or `bin/geneseed-hook.mjs`;
`FUZZ_RUNS=500` for a longer search. Coverage runs in CI (`c8`, informational).

```bash
node tests/heavy.mjs -- tests/host_canary.mjs
```

Installs the real hosts from npm (~600 MB): OpenCode V1 and V2, Claude Code, and OpenClaude. It
points each at a throwaway home holding what this checkout installs, and fails on the host's own
verdict:
- npm marks a host package deprecated (the host moved to a new name), or a Node-script host's
  `engines.node` floor is above the Node running the canary. Both are read before the host starts.
- OpenCode logs `failed to load plugin` for one of ours.
- OpenCode writes a key file the guard must refuse. A scripted model on loopback
  (`tests/helpers/fake_model.mjs`) asks `opencode run` for `.ssh/id_rsa` and then `allowed.txt`:
  the first must be absent, the second must hold `ok`, and the model must be sent the refusal.
  `--no-guard` is the mutation proof.
- `claude doctor` lists an invalid setting in our `settings.json`. Claude otherwise ignores a bad
  hook entry silently.
- A logged-out `-p` run shows no SessionStart running our context hook.

Run it after touching an OpenCode plugin, a host emitter or the hook binary; `--only <host>`
narrows it. It is the only check that meets the hosts themselves: every other gate compares the
code with itself or with a mock, which is why OpenCode 2 refusing all seven plugins survived a
whole-repo refactor pass. CI runs it weekly against `latest` (`.github/workflows/host-canary.yml`).

No real model is ever called, and there are no credentials in the sandbox. On OpenCode the only
provider is that loopback stub, so the guard's deny runs for real on V1 (a thrown error) and on V2
(a renamed tool call, which depends on the host). On Claude Code and OpenClaude every provider URL
points at a closed port: the canary proves what *loads* there, and no gate verdict that needs a
model turn is exercised. Bob is not covered, because IBM does not publish Bob Shell on npm.

```bash
node bin/geneseed-cli.mjs doctor --all
```

```bash
node tests/heavy.mjs -- tests/golden.mjs
```

Runs all 331 emit configurations and requires each to render without crashing. Run it after
anything that touches the emit path. Its `--idempotent` mode re-emits into the same tree and
requires the second pass to change nothing; `--deletion` covers the prune phase. All three are
self-comparisons — nothing is measured against a stored answer. `--cli` runs the ~280-cell
CLI/hook matrix against the expectations written in each cell; run it after changing anything a
verb prints. `--jobs N` (default: min(8, cores)) fans the cells out across processes.

```bash
node tests/mutate.mjs --verify
```

Answers only "does every mutation anchor still resolve", writes nothing, takes ~50 ms. **Run it
after any refactor that moves code** — a moved anchor makes a row unappliable, which the matrix
scores as a SURVIVOR. `--all` runs the real 44-row matrix, editing product files as it goes: run it
as `node tests/heavy.mjs -- tests/mutate.mjs --all`. Each row's gate is the one unit file measured
to kill it, so the whole matrix takes ~5 min on 4 cores; M1 and M11 can only die on Windows and
survive elsewhere. Day to day, `node tests/mutate.mjs --changed` runs only the rows whose mutated
file or gate file differs from `origin/main` (working tree included) — usually none. PRs run
`--changed` in CI and Mondays run `--all` (`.github/workflows/mutate.yml`). A mode is required
(`--verify`, `--list`, `--all`, `--changed [<base>]`, `--only <id>`); anything else is refused.
An interrupted run leaves one file **mutated**: the next start of the script, in any mode, restores
it from its journal and says so. Check `git status` all the same before doing anything else.

## What bites

**Expected values are written out, not recorded.** Every table in `tests/` states its answers in
the file — `tests/unit/text_layout.test.mjs` and `tests/unit/settings_jsonc.test.mjs` are the
pattern. There is no snapshot directory and no `--record`: if a change makes a row wrong, change
the row *and* the sentence above it explaining the rule, in the same commit, and say why in the
message. A test whose expectation nobody can defend in words is a test nobody can maintain.

**`web/dist/` is tracked, and must be rebuilt and committed whenever `web/src/` changes.** It ships
in `files[]` so an install never has to build the UI. `git diff` alone is not enough to check —
vite content-hashes every chunk, so a new lazy chunk is an *untracked* file `git diff` cannot see.
After a rebuild, `geneseed web restart`, not a browser refresh: the daemon serves the `index.html`
it launched with.

**Runtime dependencies must be vendored, never installed.** `js/vendor/<name>/`, tracked source,
relative import. `tests/unit/dependency_policy.test.mjs` gates it and `docs/extending.md` §4bis says
why — the short version is that fixtures run from the OS temp root and cannot resolve a bare
specifier, and neither can a fresh `git clone`. devDependencies are fine.

**The hook path is paid on every tool call.** Anything `bin/geneseed-hook.mjs` imports is paid on
every tool call of every session. This is the one home of its cost figure; every other page points
here. Measure it from the repo root, with a throwaway root and home, against a bare `node` start:

```bash
node -e '
const { spawnSync } = require("node:child_process"); const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const box = fs.mkdtempSync(path.join(os.tmpdir(), "gs-hookcost-"));
const env = { ...process.env, HOME: box, USERPROFILE: box, GENESEED_HOME: box, XDG_CONFIG_HOME: box };
const call = JSON.stringify({ hook_event_name: "PreToolUse", session_id: "probe", cwd: box, tool_name: "Bash", tool_input: { command: "ls" } });
const median = (args, input) => { const t = []; for (let i = 0; i < 31; i++) { const a = process.hrtime.bigint(); spawnSync(process.execPath, args, { input, env, cwd: box }); t.push(Number(process.hrtime.bigint() - a) / 1e6); } return t.sort((x, y) => x - y)[15]; };
const hook = median([path.resolve("bin/geneseed-hook.mjs"), "git-gate", "--root", box], call), bare = median(["-e", ""], "");
console.log(`git-gate ${hook.toFixed(0)} ms, bare node ${bare.toFixed(0)} ms, the hook alone ${(hook - bare).toFixed(0)} ms`);
fs.rmSync(box, { recursive: true, force: true });'
```

"The hook alone" is the part an import can change; the bare start is the host's. Observed, as
examples and not a budget: on a calm 4-core Windows machine (2026-12), 58 ms against 29 ms for bare
`node`, so ~29 ms for the hook alone; on the same machine under load from other agents
(2026-12-08), 61 to 93 ms for the hook alone. Re-run the probe before quoting a figure. And a stray `console.log` there does not warn you — the hooks
signal through stdout JSON and return 0 on every path, so a printed byte turns a blocking gate
silently permissive.

**A hook's stdout is capped by the host, not by us.** Claude Code caps a hook's plain stdout,
and each `additionalContext`, `systemMessage` or `initialUserMessage` string, at 10 000
characters. Past that it saves the output to a file and hands the model the path and a preview
of the first 2 000 characters. It does not ask the model to read the file, so everything after
the cut is gone, with no warning. The cap is documented in the [hooks
reference](https://code.claude.com/docs/en/hooks#json-output) (read 2026-12-18), and was first
seen 2026-10 on 16.5 KB and 25.6 KB SessionStart outputs. So `cmdContext` keeps its *whole* payload under its host's budget,
counting each line at +2 because stdout is `\r\n` on Windows — a line-per-entry listing overran by
its line count before that. `HOOK_BUDGET` (`js/hosts/hooks-context.mjs`) is the one table of
budgets per host: 9 000 for Claude Code, Bob and Antigravity, 20 000 for OpenClaude, whose 0.39.0
source keeps a SessionStart and SubagentStart output whole. `GENESEED_CONTEXT_BUDGET` can only
lower it. Measure a hook change with `node bin/geneseed-hook.mjs
context --root <install> | wc -c`. The OpenCode plugin injects a synthetic *user* message on
every request (`experimental.chat.messages.transform` on V1, with a visible fallback for the first
turn; `session.hook("context")` on V2), never the system prompt, and has no stdout-style cap at all, which is why its budget
stays 48 KB. The Claude hook renders the wiki as the OpenCode plugin does, with the same header
lines, inside its own budget: its lazy listing folds and cuts with a count, and it reads no note
headings.

**Gate logic is copied into the OpenCode plugins by a tool.** A plugin is one self-contained
file and cannot import `js/` or a sibling, so whatever can be byte-identical to its original is
a row of `TWINS` in `tests/twins.mjs` — that table is the list, do not restate it. Three kinds:
a block between marker comments (the loss gate, the gate texts, the shell-write reader with
`shellReading`, the test-weakening rules, the done-check tables, the ownership manifests and
refusal texts), one named declaration (`runsUnpiped`, the fs-only git readers of
`js/core/gitref.mjs`) and a one-line constant (`.geneseed/.gitignore`'s text, `WIKI_NAMES`).
The original is in `js/`, except for the helpers the plugins share among themselves
(`resolvePath`, `sovereignBypass`, `readsTier`, …), whose home is a source file under
`adapters/opencode/shared/`: never loaded, never installed, and every plugin, guard included,
carries a copy. After
changing an original, `node tests/twins.mjs --write`; `--check` names a copy that drifted, and
`tests/plugins/helper_parity.test.mjs` fails on it. A copy carries its source's house style, so
semicolons inside a plugin mark tool-kept text: edit the original, never the copy. What cannot
be byte-identical stays a hand twin that names its original in a comment — another payload
shape, async where the hook is sync, or deliberately narrower (`ownershipBlock`, `gateConfig`,
`protectedCheck`, `inferDoneChecks`, `usageOf`) — and a behaviour table in `tests/plugins/`
holds it.

**Every OpenCode plugin serves two plugin APIs from one file.** OpenCode 2 loads only
`export default { id, setup }`; V1 (>= 1.3.4) loads `{ id, server }`; each ignores the other's
key. So each `adapters/opencode/plugins/*.js` exports `{ id: <file stem>, server, setup }`, and
`tests/plugins/helper_parity.test.mjs` pins that shape. Nothing can be shared through an extra
file: V2 loads every `.js` in `plugins/` as a plugin. And a V2 hook or tool `execute` that
throws is a *defect* that fails the whole agent step, so every V2 callback swallows its own
errors (the guard blocks by renaming the call, not by throwing).
`adapters/opencode/HOW-OPENCODE-LOADS.md` maps each V1 hook to its V2 counterpart.

**Uninstall never needs a backup, by construction.** A user's root file gets a delimited
`<!-- BEGIN/END GENESEED -->` block (`managedBlockWrite`/`managedBlockRemove`,
`js/lib/managed-block-file.mjs`); settings and `opencode.json(c)` are merged key by key and refused when
commented; skills, agents and `.gitignore` are claim-on-create (`claimer`, `js/hosts/native.mjs`)
and uninstall deletes only manifest-owned paths. The user decided (2026-10) that this is enough —
do not add a snapshot/restore layer.

**`--force` reaches only a path Geneseed ships.** It is one build's instruction, never recorded.
It turns `claimer`'s two refusals into overwrites and removes retired leftovers, each named. A file
under a name Geneseed does not ship is the user's and no forced path may write or remove it (the
user decided, 2026-11). An emit records what it kept (`kept` in the manifest, `kept`/`stale` in a
bundle's marker); `leftoversOf` reads that for the console's notice and its forced rebuild.

**`--exclude-skills` filters in ONE place: `renderAll`** (`js/build/render.mjs`). Every host's
emit, the command layer and the plain bundle read the filtered `items`, so a new host gets the
exclusion for free — do not add a second filter in an emitter. The marker line
(`Excluded skills:`) is written only when something is excluded, so default builds stay
byte-identical; `excludedSkillsOfDir` reads it back and `setupBuildArgs` elides an empty list.
Protected skills are *scanned*, not listed: `linkedSkillIds` (`js/build/source.mjs`) finds every
`{{DIR_SKILLS}}/<name>` link outside the §4 catalogue table, so writing a new link protects its
target automatically.

**A PR never edits `CHANGELOG.md`; it adds a fragment.** A `feat`, `fix` or `perf` PR, and any
breaking PR, adds `changes/<slug>.<type>.md`. The `pr-title` check fails without one, unless the PR
has the `no-changelog` label. `## [Unreleased]` stays empty, and a suite test fails if it is not.
At release, `node tests/changelog.mjs --fold <version>` seals the fragments as the version's
section and deletes them. Commit that with the version bump. Format: `changes/README.md`.

**Adding any tracked file fails the packaging suite** until it has a row, with a written reason, in
the SHIPS or WITHHELD partition of `tests/unit/package_manifest.test.mjs`.

**Rule ids are permanent; numbers are positional.** Every law and doctrine rule is declared
`### {{LAW:<id>}} <Principle>` / `### {{DOCTRINE:<id>}} <Principle>` and cited `{{LAW:<id>}}` /
`{{DOCTRINE:<id>}}` — never by number, which the doctor refuses. The render computes the number
from position and renders a citation as the principle's name, so removing a rule rewires nothing.
Never rename an id; a removed one goes into `RETIRED_RULE_IDS` (`js/build/source.mjs`) so it is
never reused. Append anyway where you can: `LAW_CLASS`, exclusions
and the hook ledger keys are still number-keyed (doctor-pinned) — `docs/extending.md` §2e.

**`--footprint` defaults to `lean`.** A law's lean text is the authored `LEAN:else` half of its
block in `src/laws/universal.md` — amend both halves, or the amendment does not exist for most
installs. A doctrine rule carries the same block in `src/doctrines/<pack>.md` — amend both
halves there too, or the amendment does not exist for most installs either.

**Counts are computed — never type one.** `{N_*}` tokens substitute at request time, and only on
`kind: "concept"` pages. README badges and `SHIPPED.md` are the hand-written exceptions, each with
its own doctor arm.

**Nothing propagates by itself.** Editing `src/` changes nothing on any machine until something
re-emits, and `geneseed rebuild-all` is best-effort by contract.

**Text adapted from outside is credited, or it is invisible.** `src/upstreams.json` is the one
home of each upstream's repo, pinned commit, author, licence and `licenseFile`. A ported skill or
agent carries `{{CREDIT:<key>:<upstream path>}}` under its purpose line, and the render turns it
into an "Adapted from … modified." line in every install. A credited skill also ships
`skills/<stem>/LICENSE-<key>.txt`, a copy of the entry's `licenseFile`; an agent gets the line
only. A vendored folder ships its upstream's own LICENSE and names its key in `VENDOR.md`
(`**Upstream key:**`). `creditProblems` (`js/inspect/checks-repo.mjs`) gates keys both ways, plus
the commit and the licence file, and the README `## 🙏 Credits` list must name exactly the keys.
None of that sees a port nobody marked: unmarked, it is indistinguishable from first-party text.
So the token and the entry go in the same commit as the ported text — `docs/extending.md` §3.

## Conventions

Docs format: markdown

ESM only, `.mjs`, zero runtime dependencies. Docblocks in this repo carry *why*, not *what* — they
are the reason a maintainer can still understand a decision, and they are worth reading before
editing the code under them. When one contradicts the code, the code wins and the docblock is a bug.

**Sharpen before you add.** Skills rot really fast; keep them lean and sharp. Before adding a skill
or an agent, merge, refine or delete one; prefer a lever that already exists (`<!-- invocation:
user -->`, `--exclude-skills`, `--doctrines`) to a new mechanism; measure the gain before designing
for it. Fewer skills means a shorter always-on list, clearer routing and less to rot.

## Ownership

mode: off                # Geneseed develops its own ownership Rite; its sessions opt out
