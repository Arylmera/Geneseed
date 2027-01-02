# `js/` — the module map

Every module under `js/`, in ten folders. For how to prove a change, read the repo guide, [`AGENTS.md`](../AGENTS.md), first. This page is the address book: **what each one owns**, and
**which file to open first** for a given task. It is not documentation of behaviour — every module
has a docblock for that, and the docblock is the thing to read before editing.

`tests/unit/module_map.test.mjs` keeps this page honest: a module with no row here, or a row naming
a module that does not exist, is a test failure. `geneseed doctor` reports the same thing.

---

## The shape

```
bin/geneseed-cli.mjs     the `geneseed` CLI — 20+ verbs, may NOT spawn
bin/geneseed-hook.mjs    the hook entry — 6 verbs, loads on EVERY tool call (cost: AGENTS.md)
bin/build-driver.mjs     `geneseed-build` — a thin entry over js/build/driver.mjs

js/build/     src/ + themes/  →  rendered text  →  a bundle  →  a per-host install
js/hosts/     where it stops being a renderer and touches the machine
js/inspect/   the read-only half: doctor, status, diff, validate, catalog
js/lib/       primitives, every one a deliberate divergence from the Node default
js/core/      shared leaves that are not primitives: builtins only, read from several domains
js/loop/      `geneseed loop` — the state machine over LOOP.md, and what it steps through
js/factory/   `geneseed factory` — the state machine over FACTORY.md, one level above loops
js/maintain/  lifecycle verbs that change an install that already exists
js/ui/        what it prints at a terminal
js/web/       the `geneseed web` console
```

**Dependency direction is only partly one-way, and no test or doctor arm enforces any of it.**
`lib/` and `core/` are the true leaves: each imports only Node builtins and itself, and other
folders import them. A few modules sit just above them and are read from almost everywhere:
`build/source.mjs` (the source paths, the rule canon, `aliasesOf`) and `hosts/hosts.mjs` (the host
config dirs). Above those, the folders are domains, not
layers. These pairs import each other (relative import statements between folders, counted
2026-12-09 after the `core/` and RF3 moves):

| pair | edges A→B / B→A | the smaller direction |
|---|---|---|
| build ↔ hosts | 52 / 6 | hosts reads `build/source.mjs` (`installs`, `link`, `native`, `opencode`), `build/version.mjs` (`opencode`) and `build/stubs.mjs`'s excludes shape (`excludes`) |
| build ↔ maintain | 3 / 23 | `build/driver.mjs` and `build/profile.mjs` run `maintain/kit-migration.mjs`; `build/generate.mjs` reads `maintain/update.mjs` |
| build ↔ web | 1 / 22 | `build/generate.mjs` lazily imports `web/daemon.mjs` to restart a stale console after `rebuild-all` |
| inspect ↔ maintain | 4 / 6 | `inspect/diff.mjs` and `inspect/status.mjs` read `maintain/kit-migration.mjs`; `inspect/doctor.mjs` reads `kit-migration.mjs` and `maintain/profiles.mjs`. The other way, `maintain/setup.mjs`, `update.mjs`, `profile-apply.mjs` and `profiles.mjs` read `inspect/` |
| ui ↔ web | 1 / 1 | `ui/menu.mjs` starts the daemon; `web/docs.mjs` renders `ui/cli.mjs`'s CLI reference |
| maintain ↔ web | 3 / 15 | `maintain/update.mjs` lazily imports `web/daemon.mjs` for the same restart; `maintain/setup.mjs` reads `web/state.mjs` |

The only gates over the import graph are the transitive closure walks in
`tests/unit/hook_cli.test.mjs`. They pin which modules the generator and CLI entries may pull
`child_process` into, not which folder imports which. Adding a cross-folder import is therefore a
review question, not a test failure.

---

## `js/build/` — the generator

Turns the checkout's `src/` + `themes/` into rendered text, writes that into a bundle, and emits it
as a per-host install at project or global scope.

| module | owns |
|---|---|
| `source.mjs` | Where the SOURCE is: `ROOT`/`SRC`/`THEMES`/`CONFIG`, `PACK_ORDER`, the rule canon (stable ids → positional numbers, citations → names), the cfg object |
| `render.mjs` | The pure text pipeline: theme load, `INCLUDE` inlining, CATALOG blocks, `{{TOKENS}}`, dest paths |
| `bundle.mjs` | `build` — render a theme into a bundle dir, claim-on-create per file (an existing file it did not write is the user's), plus the source-completeness refusal. Sits UNDER both emits |
| `carrier-split.mjs` | `splitCarrier`: cuts a rendered carrier at `## ` headings into chunks that each fit a host's per-file read cap (Antigravity truncates at 24 000 bytes, silently). `chunks.join('')` is the input |
| `emit-claude.mjs` | The Claude/Bob/OpenClaude/Antigravity emit — the render half plus the settings + CLAUDE.md managed-block wire |
| `emit-opencode.mjs` | The OpenCode emits — a project's `.opencode/` and the global config dir. Deliberate twin of the above |
| `emit-common.mjs` | Constants, tree walkers, and the three writers BOTH global emits share. Decides no host |
| `fold.mjs` | The fold: moves a global install's stores into the shared tier, in the emit. Moves aside, never deletes; a second run writes nothing |
| `notes-migrate.mjs` | A project install's spec-feedback notes, once kept in its host layer's notebook (`.claude/notebook`, …), merged into `<project>/notebook` on its next emit. No cap, read back, then set aside, never deleted |
| `retired-skills.mjs` | Skill folders an old build rendered under a name that no longer ships: the canonical global emit moves a plain, fingerprinted, unowned one to `archived-skills/`; `migrate --dry-run` reads the same split |
| `rule-decide.mjs` | The decisions on the draft: the approval flow of `src/skills/rule/approve.md`, as the console applies it. Write order: target, ledger, draft |
| `stubs.mjs` | Write-once seed files: context, wiki, rules, excludes, profile, `.gitignore`, memory/notebook indexes |
| `version.mjs` | The release marker: fingerprint the sources, read/compare/write an install's version, refuse a downgrade |
| `driver.mjs` | The generator driver: the emit targets (`EMITS`), per-host emit orchestration, the prune and the manifest. `bin/build-driver.mjs` is only its entry |
| `args.mjs` | The generator's flag surface: `harness.config.json` defaults, the `--emit`/`--theme`/`--footprint` parse tables and choices, `-h`, and `die` (a throw, so `rebuild-all` survives one bad install) |
| `generate.mjs` | CLI verbs `build`, `prompt`, `theme`, `rebuild-all` — the thin face over `driver.mjs` |
| `profile.mjs` | An install's profile (`installProfile`, `setupBuildArgs`, `rebuildCommand`: every setting read back, and the argv that re-emits it) and the preserve guard: a build over an existing install refuses to change a setting it was not given, unless `--reset`. A leaf the driver may import; `generate.mjs` re-exports the three. `installProfile` is memoised on the stat of every file it reads (`profileStamp`), so a console poll with nothing changed reads no carrier |
| `export.mjs` | `geneseed export` — skills, agents and the constitution as catalogue entities for a shared library (`SKILL.md`/`AGENT.md` + `metadata.yaml`), shaped by a profile kept outside the repo. One way, claim-on-create, not an install |
| `themes.mjs` | Maintainer-only `--sync-themes`: inserts `_TEMPLATE.json`'s missing keys into the committed themes |

**Before editing:** `render.mjs` writes nothing, and its output is what every emit target
serialises — a change there is visible in all 14 themes at once. `emit-claude.mjs`'s
wire half edits files the **user** co-owns — get its prior-claim pruning wrong and you delete
someone's own settings keys. `emit-opencode.mjs` is shaped as a twin on purpose: a change that
lands on one host and not the other is the historical defect here, so edit both or neither.
`stubs.mjs` bodies are compared byte-for-byte by a recording — editing prose in one is a product
change. `themes.mjs` rewrites hand-written files in the repo, and `git diff` is where you would
find out about a slip.

## `js/hosts/` — touching the machine

Resolving each host tool's config directories, writing host-native agents and skills into files the
user co-owns, and the hook verbs those emitted configs then run.

| module | owns |
|---|---|
| `hosts.mjs` | The five host config dirs (opencode/claude/bob/openclaude/antigravity), their `family` (`CLAUDE_STYLE`), plus `resolvePath`/`expanduser` |
| `hooks-gate.mjs` | What the gate verbs share: `ask`/`deny`, the gate ledger (`recordGate`), `guardGate`, `BLOCK_RULES`, the payload read, and the ONE home of the process state (`HOST`, `PRINTED`, the judged call, the Antigravity lift). `--host` picks the verdict dialect. Its docblock holds the contract every hook verb holds |
| `hooks-git.mjs` | The `git-gate` verb: Law IV, the relay ceiling, the root scan, the shell-write checks and Consent Before Push with its exemptions (`ownBranchExempt`, `loopExempt`, `worktreeExempt`); holds the `relay segments` twin region |
| `hooks-rule.mjs` | The `rule-gate` verb: Law I's secret scan, External Gate (protected checks, the gates' own config), the rule store, the ownership first-write gate, the test-weakening note |
| `hooks-shell.mjs` | The shell-command readers the gates share: `rootScan`, `shellWriteTargets`, `shellReading`, `outboundAct`, `shellCallsOf`. Pure; holds the `shell-write` and `shell-language` twin regions |
| `hooks-tool.mjs` | The `tool-gate` verb: `git-gate` and `rule-gate` fused, dispatched on the payload, for a host with one command per event (Bob, Antigravity); counts skill and subagent calls; on Claude and OpenClaude, judges a `Read` for the context gate and nothing else |
| `read-size.mjs` | The context gate's read half (Context Economy): a Claude or OpenClaude `Read` with no range, of a text file over 20 KB, is denied with the way to read a range. Hook path: builtins only, one `statSync`, never throws |
| `shell-floods.mjs` | The context gate's shell half: on UserPromptSubmit, inside `activity`, names the last turn's Bash and PowerShell results over 20 KB in one `additionalContext` line. Loaded by `activity` alone, never by a gate |
| `hooks-context.mjs` | The `context` verb — SessionStart: session files (shared tier first on a global install, wiki rendered) plus the repo's context docs; `sessionStartSize`, the console's read of the same payload |
| `ownership-gate.mjs` | The ownership first-write gate, last in `rule-gate`: in an application repo (git root + build manifest) whose root `AGENTS.md` has no `## Ownership` section, denies the session's first write once (a tmpdir marker per session). Builtins + `gitRootOf` only. Twin: the OpenCode guard plugin |
| `hooks-done.mjs` | The done gate (#289): on Stop and SubagentStop, inside `learn` and before its spawn, judges a turn (a sub-agent's own, at SubagentStop, against each git root it wrote under) that edited files against the project's checks — blocks until `.geneseed/done-checks.txt`'s checks passed after the last edit; without that file, the inferred checks are advisory (a `systemMessage`, never a block) |
| `done-checks.mjs` | Where the done gate's checks come from: `.geneseed/done-checks.txt`, else inferred from the git root's manifests (package.json scripts, pom.xml, Gradle, pyproject.toml, Cargo.toml, go.mod), each a group of accepted command forms; plus `doneLine`, the SessionStart line `context` prints. Spawn-free: `context` is in the CLI's closure. Twin: the OpenCode context plugin |
| `hooks-learn.mjs` | The `learn` verb — Stop/SubagentStop/PreCompact distiller; the hook path's ONE spawn (`$GENESEED_LLM`, else the command of its `--learn-model`) |
| `risk-card.mjs` | Direct mode's re-score: on Stop, inside `learn` and before the done gate, scores the real diff with the loop's arithmetic (`js/core/score.mjs`). With no card (the mode text asks for none), it scores the files the session wrote against HEAD, in Direct mode under the install's preset, and blocks once per commit and kind of reason when that is blocking. With a `.geneseed/risk-card.json`, it scores the diff since the card's base and blocks once per card when the diff makes a non-blocking declaration blocking. Judges only a card the stopping session wrote last, and only the files it wrote (`risk-touch.mjs`); a file another agent changed first is asked about. Its verdict, its ownership read and its words are twinned into the OpenCode context plugin |
| `risk-touch.mjs` | The risk re-score's write record: `rule-gate` appends each write target, with its content key before the write, to `<install>/notebook/done-gate/touched-<session>.jsonl`; a risk card write first gives `.geneseed/` its `.gitignore`. Another session's record untouched for 30 days is pruned when a Stop reads the folder. Spawn-free, never throws |
| `opencode-run.mjs` | The learn model on OpenCode: `opencode run` isolated as a plain model call (an empty config and working folder, the user's providers and a tool-less agent passed in `OPENCODE_CONFIG_CONTENT`, `--title`, `--agent`, `--standalone` on V2), and the model an OpenCode install's config names (`small_model`, else `model`). Pure but for reading that config; `hooks-learn.mjs` makes the call |
| `learn-command.mjs` | Pure, import-free: the learn hook's model command from `--host` and the `--learn-model` the emit bakes into its argv (`<cli> -p [--model <m>]`), and the model-id rule that keeps a shell character out of that command line |
| `spec-feedback.mjs` | On SubagentStop, inside `learn` and with no model: copies the `spec-feedback:` lines of a sub-agent's final report into `agent-notes/<name>.md` (and `_general.md`). On Stop, the `[skill:<name>]` lines of the main reply into `skill-notes/<name>.md` (and `_general.md`). Each line picks its scope: the machine notes (the tier's `notes/`) or, tagged `:project`, the project's `<project>/notebook/`. Its pure part (parser, routing table, merge) is a twin in the OpenCode learn plugin |
| `antigravity-payload.mjs` | Google Antigravity's hook payload (`toolCall` with PascalCase args, `conversationId`) lifted into Claude's shape (`fromAntigravity`, `toolOf`), read by the gates at `readPayload` on `--host antigravity`. A PreToolUse it cannot read throws, so the gate asks. Imports nothing |
| `transcript-antigravity.mjs` | Google Antigravity's `transcript_full.jsonl` read for the done gate (`antigravityTurn`): the turn from the last `USER_INPUT` step, each call paired with the GENERIC step after it, names mapped by `toolOf`; a shell call passes only on a clean exit-0 result (`runPassed`). Loaded by `bin/geneseed-hook.mjs` for `learn --host antigravity` only |
| `hooks-relay.mjs` | The relay ceiling (Foreman): reads a `developer` sub-agent's context from the tail of its own transcript, so `git-gate` and `rule-gate` can refuse it everything but a commit past the ceiling. Never throws, never prints; an unreadable transcript is no ceiling |
| `hooks-prims.mjs` | The Python path/text primitives the hook verbs share (`splitLines`, `readStdin`, a never-throwing `isFile`), plus the activity off switch (`activityOn`) and the do-nothing `activity` verb |
| `store-watch.mjs` | The change report: a session's baseline of the rule and memory files (`writeBaseline`, from the hook entry after `context`), the compare at Stop (`storeReport`, from `learn`), and `recordOwnWrites`, around Geneseed's own writers. It detects; it prevents nothing. The OpenCode guard holds the twin |
| `activity.mjs` | The hook-side activity writer and the owner of snapshot liveness: `recordActivity` (one payload into `<root>/activity/`), `readTranscriptDelta`, `sweepActivity` (archive, newest 50, 7 days). Loaded only when tracking is on; never prints |
| `hook-tap.mjs` | The opt-in tap: with `GENESEED_HOOK_TAP=<dir>` set, one file per hook call recording the payload's SHAPE (keys kept, every string replaced by its type and length), for fixtures from a host the canary cannot run. Refuses a directory inside a git worktree. Imported only when the variable is set; never prints, never throws |
| `agent-runs.mjs` | The agent outcome ledger: on SubagentStop, inside `learn` and with no model, one line per finished named sub-agent into `notebook/agent-runs.jsonl` (spec hash, done-gate end and blocks, tool and refused calls, feedback lines, report). Its marker table, hash and line are a twin in the OpenCode learn plugin |
| `usage.mjs` | The usage counter `tool-gate` runs: one `{day, kind, name}` line per Skill or subagent call into `notebook/usage.jsonl`; `activity` adds a `via: "slash"` line for a typed `/<skill>`. A global install stands down beside a wired project install. Hook path: builtins only, silent, never throws |
| `memory-files.mjs` | The memory store's file format — `frontmatter`, `MEMORY.md` index writes, agent lessons, consolidate — the `user-rules.md` parser, the draft's format and the fold's ledger reader. No spawn: the CLI, web console and fold import it |
| `memory-consolidate.mjs` | The store's cleanup: the batches of facts the learn model judges, its prompt, the reply parsed into merge, archive and re-topic actions, the plan (`memory/.consolidate-plan.json`: what was judged, what waits for the user), the backup inside the store, the apply through `writeMemories`, `restoreFact`, and when the automatic pass is due. No spawn: `hooks-learn.mjs` makes the model call, `geneseed memory` decides what waits |
| `memory-search.mjs` | Pure, dependency-free BM25 over the stored facts: `learn`'s ALREADY STORED list (newest ten, then the best matches for the notes) and its near-duplicate guard on a create. Its block is a twin in the OpenCode learn plugin |
| `geneseed-dir.mjs` | The Node writers into a project's `<git root>/.geneseed/`: the personal-by-default `.gitignore` (`GENESEED_GITIGNORE`, pinned to the two OpenCode copies), and the protected-checks seed every project emit runs (`seedProtectedChecks`: seed once when absent, then the user's — never recorded, rewritten or uninstalled). Never throws, never writes through a link. Spawn-free |
| `loss.mjs` | Law IV calibrated to real loss: `lossReason` decides whether a command would really lose data (protected branch, unpushed branch, dirty tree, stash, reflog, files git cannot restore) and fails closed. The gate path's one `git` spawn, reached only after `LOSS_CANDIDATE_RE` matched. Twin: the OpenCode guard plugin |
| `settings-core.mjs` | The WIRING layer's shared half: one `loadJsonObject` reader for every config, `atomicWriteJson`, `readSettingsForMerge`, the doctrine-rule tests (`consentRuleOn`, `ruleOn`, `ruleFlags`), handler ownership (`ownHandler`) and `settingsIntegrityCheck`. Imports no sibling; its docblock holds the stdout rule |
| `settings-opencode.mjs` | `opencode.json`: the `permission.bash` gates and their `findLast` order, the skill denies and edit asks, their reconcile, `mergeOpencodeJson`, `prunableGates`, `opencodeTarget` |
| `settings-groups.mjs` | The hook groups every hook host is wired with (`hookGroups`: Claude Code, OpenClaude, Bob, Antigravity), `GATE_DOWN`, the shell and write matchers, the PowerShell form. Pure: writes nothing |
| `settings-claude.mjs` | The Claude-family `settings.json`: the hooks merge and unwire, `claudeMdExcludes`, `env`, the skill-listing keys and `autoMemoryEnabled`. Routes an Antigravity carrier to `settings-antigravity.mjs` |
| `settings-antigravity.mjs` | Antigravity's `hooks.json`: the groups in its form (`toAntigravityHooks`), the merge and unwire of Geneseed's one entry |
| `shim.mjs` | The machine-wide hook shim: its path, body, liveness (`shimDead`, read on every CLI run), `hookPrefix`/`hookRunnerEntry`; and the web console's login launcher (`autostartState`/`autostartInstall`/`autostartRemove`). Kept cheap to import |
| `native.mjs` | Capability specs → host-native subagents and skills. The impure half of the emit. `claimer`: claim-on-create, what an emit kept (`claim.kept`), and `--force` |
| `opencode.mjs` | OpenCode-only extras: colour themes, primary agent, `/commands`, plugins, overrides stub |
| `reserved-names.mjs` | `RESERVED_SKILL_NAMES`: per host, the skill names the host keeps for itself, each with its source and read date; `reservedOn`, `ALIAS_HOSTS`. Data only, read by the doctor's `reservedNameProblems` |
| `installs.mjs` | Detects deployed installs and reads back their theme, footprint, posture, mode and loop trust preset; `leftoversOf`, the files an install keeps that are not Geneseed's copy, read off the emit's record for the console |
| `registry.mjs` | `installs.json` under XDG — the persistent deploy-root list `rebuild-all` re-emits into |
| `excludes.mjs` | `geneseed exclude add|remove|list` — the WRITER for `excludes.json` and the shared list in the machine tier; `hosts.mjs` `sovereignBypass` reads both |
| `mcp.mjs` | Reads each host's MCP config (`mcpServers`, or OpenCode's `mcp`) and where it lives — read-only since 2026-10: the user edits the file, Geneseed only shows it |
| `link.mjs` | `geneseed link`/`unlink` — the PATH shim, and the only Windows USER-Path registry edit |
| `owned.mjs` | Manifest rel -> path on disk decisions: `ownedWithin`, the containment boundary `uninstall.mjs` and the driver's prune both go through before acting on an `owned` list entry; and `bundleFiles`, the list a bundle keeps of the files it wrote (in `.geneseed-srcdirs.json`), which the build's prune and the OpenCode project uninstall remove by |

**Before editing:** `hooks*.mjs` **are the hook path** — the verdict travels as JSON on stdout and
every arm exits 0, so one stray printed byte turns a blocking gate silently permissive, and anything
`hooks-gate.mjs`, a gate module or `hooks-prims.mjs` imports is paid on every tool call. `bin/geneseed-hook.mjs` loads
one verb's module per process, so keep context and learn code out of the gate modules. `hosts.mjs` is shared by the generator, the CLI and the
hook path, so it must stay free of `child_process`. `installs.mjs` reads through `readMaybe`, which
folds CRLF — a bare `readFileSync` here is a bug. `registry.mjs` swallows its own errors on purpose: a registry
hiccup must never fail a build.

## `js/inspect/` — the read-only half

Everything that inspects an already-built or already-deployed harness and reports on it.

| module | owns |
|---|---|
| `doctor.mjs` | The `geneseed doctor` **driver** only: picks themes, runs the checks, prints the verdict |
| `checks-build.mjs` | Gates over what the build PRODUCED: links, tokens, theme parity, OpenCode colours, bundle drift |
| `checks-repo.mjs` | Gates over the repo's own records: `registry.json`, committed secrets, the hook shim, vendored pins and folder skills, skill aliases and side files, this module map, the host tables, the scorecard ratchet |
| `checks-authoring.mjs` | `authoringProblems`, the aggregate self-consistency gate: spec purpose lines, the learn-prompt literal, `node --check` over the plugins (the doctor's one default spawn), then the groups below |
| `checks-probe.mjs` | `doctor --probe` (opt-in): runs each live install's own gate command through the host's shell on a must-refuse and a must-pass payload — the doctor's second spawn; the OpenCode guard plugin is imported and called in-process instead, through both plugin APIs |
| `checks-constitution.mjs` | The constitution: rule declarations and citations, LEAN blocks, `HOOK_PINNED`, theme vocabulary, the per-rule summaries (`ruleSummaryProblems`) |
| `checks-rules.mjs` | The user's rules on this machine against `RULE_BUDGET` (per rule, per file, lapsed trials, rules that look alike, a stale sweep), as doctor notes that never fail it |
| `checks-counts.mjs` | The hand-written counts: AGENT.md tables, README badges and prose, `SHIPPED.md`, held against `src/` |
| `scan.mjs` | The shared walk/sort/strip/test primitives every `checks-*` uses. Owns no judgement itself |
| `validate.mjs` | The `validate` verb (the generator's old `--validate-only`): renders a sandbox, scans it for tokens and dead links, own exit contract |
| `inventory.mjs` | The one catalog walk and its taxonomy tables, read by status, the TUI and the web console |
| `catalog.mjs` | `geneseed catalog` — prints the shipped roster. Classifies nothing itself |
| `agent-scores.mjs` | `geneseed catalog agents --scores`: the outcome ledger read back, one row per agent and spec hash per active install. Read-only |
| `status.mjs` | `geneseed status` and `version` — the panel data, counts, accent colour, version verdict |
| `cost.mjs` | What one install injects every session, by part (root file, skill and agent lists, session files), in characters; owns `CARRIER_CEILING`, which the smoke test gates and the console draws, and `SKILL_LISTING_CEILING`, which the smoke test gates and the console draws on a Claude Code install |
| `diff.mjs` | `geneseed diff` — what a deployed install has that a fresh render of `src/` does not |
| `gates.mjs` | The gate ledger's read side: reads `notebook/gates.jsonl` and its rotated `gates.1.jsonl`, classes each record (asked you, sent the agent back, blocked, turn ended unproven, noted to the agent), names its rule by principle, and is `geneseed gates`; `status` and `/api/gates` read through it |
| `scorecard.mjs` | `geneseed scorecard` — a port of the AI Harness Scorecard (upstream pinned in its docblock): the repo walk, the CI-YAML parsing, `assessRepo`, the text/JSON renderers. Pure: no spawn, no network |
| `scorecard-yaml.mjs` | The YAML 1.1 subset the scorecard reads CI configs with, plus Python's `str()`/`bool()` over its values; `scorecard.mjs` re-exports it. Its ceiling is in its `ponytail:` note |
| `scorecard-svg.mjs` | The scorecard as an SVG card for a README (`geneseed scorecard --svg`): grade plus one bar per pillar, deterministic so doctor can compare the committed card byte for byte |
| `scorecard-grade.mjs` | The two number rules the reporters and the SVG card share: the grade thresholds (`computeGrade`) and Python's `round(x, 1)` (`round1`). A leaf, so the card no longer imports `scorecard.mjs`, which imports it; `scorecard.mjs` re-exports both |
| `scorecard-checks.mjs` | The scorecard's 32 checks in five pillars, ported line for line — ids, points, partial scores, evidence and fixes as upstream writes them |

**Before editing:** every check returns an array of problem strings, empty when clean — and since
deleting any check leaves a clean run **byte-identical**, each one is gated by a PLANTED FAULT, not
by a comparison. `scan.mjs`'s `TOKEN_RE` must stay in step with `render.mjs`'s.

## `js/lib/` — the primitives

Zero dependencies. **Every function here exists because the Node default is wrong for this tool** —
each one's docblock says which default, and why. Change a rule and you change what the tool writes
into files users have committed, so change the test that states it in the same commit.

| module | owns |
|---|---|
| `fs.mjs` | All disk and stdout/stderr writes. The single owner of the `\n` → `os.linesep` translation. Also the null-on-failure JSON file readers, `readJsonMaybe` and `readJsonObject` |
| `json.mjs` | The int/float-preserving parser (`JsonNumber`) plus every dumps/repr renderer, and `dget` (`dict.get`) |
| `paths.mjs` | Case folding, ordering, containment, spelling, PATH lookup — the platform-shaped rules |
| `stat-key.mjs` | `statLine` and `lineOf`, the one stat key every file-keyed memo uses (the web memos, `installProfile`'s): size, mtime, ctime and a bigint inode, so a memo is tied to the files a read depends on, never to the clock alone. Imports `node:fs` only, so `profiles-api.mjs` stays spawn-free |
| `text.mjs` | String primitives: `codePointLength`, `WHITESPACE`, `parseIntStrict`, `percentDecode` |
| `udiff.mjs` | `geneseed diff`'s own difflib clone — the alignment IS the printed hunks — plus `splitLines` |
| `zip.mjs` | The pure zip writer and reader behind `backup`/`restore`: store or deflate, UTF-8 names, no zip64, no encryption. The reader trusts only the central directory and refuses an entry name unsafe to join onto a directory |
| `proc.mjs` | One constant: the `windowsHide` flag every spawn in `js/` must reuse |
| `prompt.mjs` | The line-mode stdin readers — `ask`, `promptLine`, `confirm`, `askChoice` — read a byte at a time so they stop where Enter stops. Shared by `setup`, `uninstall` and `web` without dragging in the wizard |
| `managed-block.mjs` | Where the `<!-- BEGIN/END GENESEED -->` block is in a co-owned file: whole-line markers, the first END with the last BEGIN above it. One definition for the writer (`managed-block-file.mjs`) and the hook-side readers; no imports, so the hook path may load it. The OpenCode plugins carry `BLOCK_RE_SOURCE` by value |
| `managed-block-file.mjs` | The managed block on disk: `managedBlockWrite`/`managedBlockRemove`/`managedBlockRead`, the OpenCode `AGENTS.md` sentinel, and `lstripNewlines`. Imports `fs.mjs`/`text.mjs`, so it stays off the hook path (`managed-block.mjs` has no imports for that reason); no `child_process` |
| `machine-dir.mjs` | `machineDir()`, `sharedPaths()`, `readDefaultInstall()` and `WIKI_NAMES`: the one home of `$XDG_CONFIG_HOME/geneseed`, the names beneath it, the reader of the chosen default install, and the wiki manifest's names. Spawn-free, so the hook and driver may import it |
| `node-floor.mjs` | The first import of all three binaries: below Node 22.7, one sentence on stderr and exit 1 (0 in the hook, where a gate verb also asks) instead of a stack trace |

**Before editing:** parse with `parseJson`, never `JSON.parse` — the latter collapses int `1` and
float `1.0` into one double, and that value gets written into a user's file. Do not swap in a diff
library for `udiff.mjs`: it is not Myers, ties resolve to the earliest match. Every function in
`paths.mjs` branches on `process.platform`, so green on one OS proves nothing about the other.

## `js/core/` — the shared leaves

Modules several domains read that are not `js/lib/` primitives: no Node default is wrong here, the
code is the tool's own logic. Each imports node builtins and nothing else, so the hook path, the
build driver and the CLI may all load it without pulling a domain in.

| module | owns |
|---|---|
| `score.mjs` | The risk arithmetic: `WEIGHTS`, `PRESETS`, `declaredRisk`/`actualRisk`/`decide`, `parseNumstat`. Pure — no import but node builtins |
| `gitref.mjs` | fs/path-only: `gitRootOf`, `gitDirOf`, `gitCommonDirOf`, `currentBranch`, `protectedBranches`, `stashExists`, `loopLaunched`, `headCommit` — read straight off `.git`, never spawn git. Shared by `hooks-git.mjs`'s git-gate, `loss.mjs` and `js/loop/cli.mjs`'s commit-message writer; `headCommit` by `js/factory/cli.mjs` (R2) |

**Before editing:** `score.mjs` is imported by the build driver (the `--trust` choices), so it must
stay free of every import but node builtins. `gitref.mjs` is on the hook path (the gate modules,
`loss.mjs`, `hook-tap.mjs`) and its readers are copied into two OpenCode plugins by
`tests/twins.mjs`: after an edit, `node tests/twins.mjs --write`.

## `js/loop/` — the loop engine

`geneseed loop` — a state machine over a brick graph, persisted as a JSON block in `LOOP.md` at
the git root. The model only ever runs the node it is handed and reports an outcome; every
transition, score and stop is computed here.

| module | owns |
|---|---|
| `graph.mjs` | `checkGraph` — the rules a loop graph must satisfy before a node runs: nodes name real bricks, edges cover every outcome, `$close` is reachable, every cycle is inside a declared loop |
| `catalog.mjs` | `loadCatalog` — bricks, loop templates and factories from shipped/global/project origins, later overrides earlier BY NAME |
| `state.mjs` | The engine itself: `initState`, `nextStep`, `scoreDeclared`/`scoreDiff`, `recordOutcome`, `decideAwaiting`, `renderLoopFile`/`parseLoopFile` |
| `cli.mjs` | `geneseed loop check\|init\|next\|score\|record\|decide` — the only face either a model or a human reaches this engine through |
| `registry.mjs` | `loops.json` under XDG — the launched-loop identity list `loop init` records into and the Active tab's `activeLoops`/`setLoopPreset` read and rewrite |

**Before editing:** the risk arithmetic is `js/core/score.mjs`, not a module here. `state.mjs` excludes `LOOP.md` itself
(and its own atomic-write sibling, `LOOP.md.tmp`) from every score and every read-brick porcelain
check — it is the engine's own bookkeeping, never part of the work being scored. Every LOOP.md
write goes through `state.mjs`'s `writeLoopFile`, never a bare `writeText`, so a killed process
cannot leave a torn file. `cli.mjs` may not spawn: git output is piped in on stdin by the model,
never read by this entry. `registry.mjs` swallows its own errors on `recordLoop`/`activeLoops` on
purpose, like `js/hosts/registry.mjs` — a registry hiccup must never fail `loop init` or a
read — but `setLoopPreset` does not: a preset change the caller asked for must be reported when it
fails. `activeLoops` saves the registry back only when the kept set actually changed (a pruned
root, a loop newly seen finished or seen running again) — a routine poll from the Active tab must
never be a write.

## `js/factory/` — the factory engine

`geneseed factory` — the loop engine one level up: a state machine over a graph of stages (a
brick or a whole loop; a fork's named outcomes pick its lane), persisted as a JSON block in
`FACTORY.md` beside `LOOP.md`. A child loop runs through `js/loop/` unchanged.

| module | owns |
|---|---|
| `graph.mjs` | `checkFactory` — the rules a factory must satisfy before a stage runs: stages exist, edges cover every outcome, `$close` is reachable, every cycle is declared (the loop engine's `undeclaredCycles`), `$lane` only behind a fork, `protected` a list of paths, and every `review.seats` entry a shipped agent. Also the fork helpers the engine shares: `isFork`, `lanesOf`, `laneTargets`, `spentCycle` |
| `state.mjs` | The engine itself: `initFactory`, `nextStage`, `recordStage`, `decideFactory`, `renderFactoryFile`/`parseFactoryFile`, `validateFactoryState`, `countSpecTasks` |
| `metrics.mjs` | `runMetrics(state, { now })` — pure: per stage its runs, reworks, work time and tokens, and per run its work time, waiting time, the wait still open at a held gate (to `now`, which the caller reads), tokens and transitions, from the history's `at` stamps. Unknown is `null`, never 0. The one writer of those numbers: `factory report` prints it, and the console reads it through `registry.mjs` |
| `cli.mjs` | `geneseed factory check\|list\|init\|next\|record\|decide\|report` — the only face of this engine. It reads the clock; the engine stays pure |
| `registry.mjs` | `factories.json` beside `loops.json`: `recordFactory` (called by `factory init`, and the one place the registry is swept and pruned), `listFactories` (the console's read-only rows, each live row with its `metrics`), on the loop registry's own `loadRows`/`saveRows`/`sweepRows`. A run and its child loop share a root, which is how a reader groups them |

**Before editing:** `FACTORY.md` is in `js/loop/state.mjs`'s `ENGINE_FILES`, so a child loop never
scores it; the clean-tree check after a stage outside a loop filters with that same list. `cli.mjs`
may not spawn, and refuses `next`/`record` while a `LOOP.md` exists at the root.

## `js/maintain/` — lifecycle

Verbs that change an install that already exists, as opposed to rendering one.

| module | owns |
|---|---|
| `update.mjs` | `upgrade`/`bootstrap` — git pull, doctor gate, rebuild, each via a respawn |
| `setup.mjs` | The install wizard. Its prompts go through `js/lib/prompt.mjs`'s stdin readers. `setup --profile` installs a profile with no prompt. It spawns (`java -version`), so what the web console and `backup` need lives in the two modules below and `setup.mjs` re-exports it |
| `setup-options.mjs` | The wizard's option tables and their blurbs (`themeOptions`, `doctrineOptions`, `EMIT_OPTIONS`). Spawn-free: `js/web/api.mjs` reads them |
| `profile-apply.mjs` | Which AI coding tools this machine has (`hostTools`), the per-host build loop `setup --profile` and `profile apply` share, and `cmdProfileApply`. Spawn-free: `backup` and `js/web/profiles-api.mjs` import it, and a test walks their imports to prove it |
| `profiles.mjs` | Install profiles from two sources, Shipped (`profiles/*.json`) and Personal (`<machine tier>/profiles/`): load and validate against the generator's own sources, the per-host argv (global or project), `profile save` |
| `profile-scope.mjs` | The scope half of `profile apply`: the project folder check (shared with the console's deploy) and what a global install still runs inside a project (`globalLayering`) |
| `plugin-detect.mjs` | Is the official superpowers plugin installed? File reads only (the CLI may not spawn), every root a parameter, and never on the hook path. Its answer always names the file |
| `kit-migration.mjs` | The one-time `superpowers` kit for an install built before the kit existed (`installProfile` calls it), and the `doctor`/`status` provider WARN |
| `uninstall.mjs` | Removes an install: manifest-driven reversal. Exports the owned-file helpers `deactivate.mjs` shares |
| `deactivate.mjs` | Disables and re-enables an install (`installDeactivate`/`installReactivate`): every owned file moves into a stash and back, all or nothing. Imports its helpers from `uninstall.mjs`, one way only |
| `migrate.mjs` | `geneseed migrate` — all-or-nothing re-emit moving installs onto the npm install shape |
| `memory.mjs` | `geneseed memory list|rm|consolidate` — CLI-side fact removal (archive by default, `--purge` deletes), twin of the web delete endpoint; `consolidate` rebuilds the index by hand, twin of the hook's `learn --consolidate` |
| `backup.mjs` | `geneseed backup`/`restore` — one plain `.zip` of the personal tier, the user's own (or edited) skills, agents and filled-in host files of every host, and each global install as a profile; restore merges by the fold's rules and replays the installs. What travels is read from its owners (`TIER_IN`), never typed |

**Before editing:** `update.mjs` is the one module that MUST spawn rather than import — the code on
disk is replaced mid-run, so an in-process call would validate the *old* source and then render it.
The stdin readers are not here: they live in `js/lib/prompt.mjs`, shared by `setup.mjs`,
`uninstall.mjs` and `js/web/server.mjs`. `memory.mjs` deletes user facts: `rm` moves a fact into
`archive/` by default, but `--purge` unlinks it and nothing can bring it back.

## `js/ui/` — the terminal

| module | owns |
|---|---|
| `cli.mjs` | The whole CLI surface as data (`js/cli-table.json`) plus `--help` rendering and text wrapping |
| `menu.mjs` | Entry points for a bare `geneseed` and for `menu` — the web-vs-terminal fork |
| `tui.mjs` | The `tui` verb plus the panel's pure layout half: display width, glyphs, fit/truncate, rows |
| `anim.mjs` | Per-theme install ASCII art and its line animation — the only ANSI-emitting file here |
| `color.mjs` | `colorEnabled()`, the one colour switch (`NO_COLOR`, `FORCE_COLOR`, TTY, `TERM=dumb`) for `status` and the animation |

**Before editing:** there is no argument-parser *definition* in the code — every verb, flag, default
and help string lives in `js/cli-table.json`, and the table IS the parser. Most of `tui.mjs`'s
exports have no caller inside it: they are the curses-free half of a panel that does not exist.

## `js/web/` — the console

A dependency-free localhost HTTP daemon that serves the built React UI from `web/dist` and exposes
the deployed harness as JSON.

| module | owns |
|---|---|
| `server.mjs` | `serve()`/`cmdWeb`: UI-build precheck, socket bind, token mint, daemon record wiring |
| `routes.mjs` | The route tables — `STATE_ROUTES`, `PREFIX_ROUTES`, `POST_ROUTES` (+ its 409 column) — and the inline lists |
| `handler.mjs` | One function per request: per-request install (`?host=&path=` on every read but `MACHINE_GETS`, or the body on `VIEW_POSTS`), dispatch, gzip, `requestGuard` (Host+port, Origin/Sec-Fetch-Site on `/api`, constant-time CSRF token) and body cap (before the body is read), `securityHeaders` (CSP nonce, framing), static SPA fallback |
| `doctor-worker.mjs` | The warm-up doctor's thread: one `doctorCollect`, one message back (`warmDoctor` in `state.mjs`) |
| `state.mjs` | `webState` — the resolved install view every endpoint reads, with its cached inventory and doctor, `defaultView` (the install a request naming none reads) and `fleetSort` (the one install order); per-install views (`installView` in `actions.mjs`) hang off it, pinned, refreshed with it |
| `catalog.mjs` | The Library read model: inventory, constitution tiers, memory/notebook/wiki/config items, `apiCatalog`/`apiItem`, `NotFound`. Skills and agents are listed across every active install (`FLEET_SECTIONS`; `routes.mjs` builds the fleet), each item served from one install's copy |
| `api.mjs` | The dashboard and settings reads: overview, recent, themes, setup, doctor, diff, installs, excludes, loops |
| `update-check.mjs` | Is a newer release on npm? Answers from memory, refreshes in the background (a day when it got an answer, an hour when it did not), `null` on any failure, never asked under `node --test` |
| `gates-api.mjs` | `GET /api/gates`: gate asks per rule per day over 30 days, read off every installed harness's `notebook/gates.jsonl` (the Overview's sparklines) |
| `agent-models-api.mjs` | `GET`/`POST /api/agent-models`: one install's (Claude Code, OpenCode, OpenClaude or Antigravity) `tiers` map and per-agent model pins in `agent-overrides.json` (merged key by key, a file that does not parse is refused), with each agent's tier and the model it resolves to (`agentModel`, the emit's own precedence) and the install's model list |
| `model-catalog.mjs` | The models one install can run, per host: Claude aliases, OpenCode custom providers then the models.dev cache then loopback Ollama/LM Studio probes, OpenClaude's profile, same-endpoint OpenCode providers and routes. Files and loopback only; never a key value (a test pins it) |
| `usage-api.mjs` | `GET /api/usage`: the 30-day skill and agent call counts across every installed harness, the never-fired list, a fleet-wide `names` list (per-name 30-day counts, installs, daily series, last day seen), and skips lines older than 90 days in each `notebook/usage.jsonl` |
| `profiles-api.mjs` | The Profiles tab: `GET /api/profiles` (both sources, the installs that follow each, an apply preview) and the `profile-apply` / `profile-save` jobs, which run the CLI's own verb. Its profile loads and host-tool lookup are memoised on the stat of what they read |
| `stat-key.mjs` | Re-exports `statLine` and `lineOf` from `js/lib/stat-key.mjs` for the web memos (`/api/fleet`'s drift counts, the profile loads, the host tools, the activity files) |
| `memory-api.mjs` | The Memory page: `GET /api/memory` (counts, topic file sizes, the gate log, the cleanup's plan, the archive), `POST /api/memory/decide` and `/api/memory/restore`, and the `memory-clean` job's argv, the hook binary's `learn --consolidate --merge` on the install's own learn model. No memory logic of its own: it calls `js/hosts/memory-consolidate.mjs` |
| `backup-api.mjs` | Settings › Backup & restore: `POST /api/backups/list` (the backups in a folder on this machine) and the `backup` / `backup-restore` jobs, which run the CLI's own verb. Nothing is uploaded |
| `user-files.mjs` | The fingerprint-guarded editors for `user-rules.md` (incl. memory promotion) and `PROFILE.md`, read and write |
| `actions.mjs` | The other mutating endpoints — memory delete, MCP, excludes, installs, view, restore — plus install/deploy argv, and `installView`, the per-request install behind the one (host, path) allowlist |
| `daemon.mjs` | Detached web start/stop/status/restart, the `.geneseed-web.json` record, and `openUrl` |
| `jobs.mjs` | `JobManager` and the action→argv table. The only module here that spawns job children |
| `docs.mjs` | The Docs tab: the `docs/<folder>/` page registry, `?harness=` filtering, link rewriting, the six page kinds |
| `activity.mjs` | The `activity/` session files of every active install: one merged list (`activitySummary`), the per-install detail and on/off flag, and the daemon's sweep over all installs (`sweepInstalls`) |

**Before editing:** `makeHandler(state, jm, token, dist, holder)`'s arity is load-bearing — three
test call sites construct one directly and drive it without a socket. `routes.mjs`'s tables
and inline lists are held against a surface list written out in
`tests/unit/web_server.test.mjs` — growing or shrinking the API edits both, in one commit.

---

## Where do I add…

| I want to | open first | then |
|---|---|---|
| a doctrine rule | `src/doctrines/<pack>.md` — `### {{DOCTRINE:<id>}} <Principle>`; the number is its position | `docs/extending.md` §2a — five files, `--sync-themes`, restyle 14 voices by hand. Author BOTH LEAN halves |
| a law (invariant) | `src/laws/universal.md` — `### {{LAW:<id>}} <Principle>`; cite by id, never by number | `docs/extending.md` §2c. Author both LEAN halves: the lean footprint ships nothing else |
| to remove or retire a rule | `docs/extending.md` §2e | `RETIRED_RULE_IDS` in `js/build/source.mjs` — a retired id is never reused |
| text only one host acts on | wrap it `<!-- HOST:begin <host> -->…<!-- HOST:end -->` in `src/` — `resolveHostBlocks` in `js/build/render.mjs` | `docs/extending.md` §3ter. Dropped from other hosts, kept in the plain bundle; doctor checks the marker |
| a skill or an agent | `src/skills/<name>.md` or `src/agents/<name>.md` | `docs/extending.md` §3 — eight steps. Write the FILE before the table row or the build aborts |
| a doctor check | `js/inspect/checks-{build,repo,authoring,constitution,counts}.mjs`; `checks-probe.mjs` for a check that runs a live install's gates | wire it in one of two ways. Give it its own `ran(...)` group in `doctor.mjs`, as the module map and the host tables have. Or append it to `authoringProblems`, which is how the constitution and count checks run. Then add a PLANTED FAULT in `tests/unit/harness.test.mjs` (`tests/unit/doctor_probe.test.mjs` for the probe) |
| a web endpoint | GET → `js/web/api.mjs`; POST → `js/web/actions.mjs` | declare it in `js/web/routes.mjs`; the partition test probes the real handler |
| a CLI verb | `js/cli-table.json` — the table IS the parser | the `VERBS` row in `bin/geneseed-cli.mjs`, the row count in `cli_table.test.mjs`, and, for a Node-native verb with no recorded cell, `NATIVE` in `tests/unit/hook_cli.test.mjs` |
| a hook verb | its own `js/hosts/hooks-<verb>.mjs` (a gate: `hooks-git`, `hooks-rule`, `hooks-tool`; their shared plumbing in `hooks-gate.mjs`) | `hookGroups` in `settings-groups.mjs`, the `VERBS` row (with its `load`) in `bin/geneseed-hook.mjs`. Keep the import graph tiny |
| a console doc page | `docs/<understand|guides|concepts|reference>/<id>.md` — the stem is the id | `docs/extending.md` §4c. Only `kind: "concept"` gets `{N_*}` substitution |
| an OpenCode plugin | `adapters/opencode/plugins/geneseed-<name>.js` | `docs/extending.md` §4a — the `geneseed-` prefix is mechanically load-bearing |
| to change a `js/lib/` primitive | `tests/unit/lib_primitives.test.mjs` **first** | the docblock says which Node default it deliberately departs from — change that sentence too, or the next reader restores the default |
