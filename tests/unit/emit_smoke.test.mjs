/**
 * The smoke matrix: every `--emit` mode, in every footprint, builds clean into a sandboxed home
 * AND produces the right shape.
 *
 * SUCCESSOR TO `tests/test_emit_smoke.py`, and the one row in this wave that really is a change
 * of runner: every assertion is already absolute and about the emitted tree. What it catches are
 * per-host emit regressions the mode-specific suites do not reach, in three classes of
 * increasing strength — the build exits 0 and writes something; the carrier lands where that
 * host reads it, carries the Rules section, and carries the capability tables IFF the host is
 * not declared `native_catalog`; and the carrier stays under a per-footprint size ceiling.
 *
 * THE CEILING IS THE ANTI-BLOAT GUARD and it is the reason this file is not redundant with the
 * emit corpus. The corpus proves the bytes are UNCHANGED; it says nothing about whether they
 * were too many all along, and a change that legitimately moves every cell moves the recording
 * with it. The harness is paid for in context tokens on every single session, so "the
 * instructions file must not silently regrow" is an invariant worth a failing test rather than
 * an intention. Measured in CHARACTERS, newline-normalised, never in bytes: on Windows CRLF
 * inflates the count by ~3% and would make the ceiling platform-dependent.
 *
 * EIGHTEEN BUILDS, NOT SEVENTY-TWO. The reference re-emitted inside every one of its six
 * methods, four of which want the same (mode, footprint) tree. Here one memoised build per pair
 * serves all of them, which is the same coverage at a quarter of the wall clock — and no claim
 * depends on a build being fresh, because nothing in this file writes into the tree it reads.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { hostCatalogsNatively } from '../../js/hosts/hosts.mjs';
import { VENDORED_SKILL_DIRS } from '../../js/hosts/native.mjs';
// The ontology's four section names are theme-INDEPENDENT, so the expected heading comes from
// the same table the renderer substitutes from rather than from a theme file or a literal.
import { STRUCTURE } from '../../js/build/render.mjs';
import { walkFiles } from '../helpers/golden.mjs';
import { cellEnv, makeSandbox } from '../helpers/sandbox.mjs';
import { CARRIER_CEILING, SKILL_LISTING_CEILING, alwaysOnCost } from '../../js/inspect/cost.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const DRIVER = path.join(ROOT, 'bin', 'build-driver.mjs');

const FOOTPRINTS = ['full', 'lean'];

/**
 * Per-footprint ceiling on the carrier file, in characters. Tightened whenever a change
 * legitimately shrinks the harness — never loosened without a reason stated in the commit
 * message. Headroom is deliberately small (~4%): the point is to fail on the next silent
 * regrowth, not to leave room for one.
 *
 * Largest carrier at each footprint is the host-agnostic `files` bundle, which keeps the
 * capability tables no host will catalogue for it: full 30_593, lean 25_875.
 *
 * RAISED ONCE, for laws XXXIX and XL: two rules added to `src/laws/universal.md` grow every
 * carrier at both footprints by design, which is the one kind of growth this ceiling is not
 * meant to forbid. Re-measured rather than nudged, and the ~4% headroom kept identical.
 *
 * LOWERED ONCE, for the three-tier split: forty laws became nine invariants plus an ontology
 * and four doctrine packs, and the full carrier lost ~21_000 characters. Re-measured across
 * every mode at both footprints rather than scaled — the largest carrier is still `files`,
 * the smallest is `opencode` at 23_038 / 18_320, and BOTH matter, because the floor below is
 * half the ceiling and a ceiling lowered without checking it would redden the smallest emit.
 * Headroom is +2_000 absolute (6.6% / 7.7%), wider in percentage terms than the 4% above only
 * because the same absolute slack now sits on a much smaller carrier.
 *
 * RAISED AGAIN, when the doctrines axis was WIRED — and that pair of edits is one lesson, not
 * two. The lower above was measured while `src/doctrines/` existed but nothing rendered it, so
 * it recorded a carrier carrying nine invariants and no practice rules at all. Inlining the
 * four active packs puts that text back: full returns to roughly the pre-split figure (52_714
 * against the old 51_600), and LEAN grows past its own pre-split figure — 35_493 against
 * 25_875 — because lean terses the invariants and each pack but deliberately ships the
 * ontology whole, so the third tier is added text a lean build does not shrink away.
 * Re-measured over all nine modes at both footprints; largest is still `files`, smallest is
 * `opencode` at 45_159 / 27_938, both comfortably above the half-ceiling floor. Headroom is
 * the same +2_000 absolute (4.0% / 5.7%).
 *
 * ⚠ THE CEILING IS MEASURED AT ALL FOUR PACKS ACTIVE, which is the default and therefore the
 * only configuration this guard can speak for. `--doctrines` can only make a carrier smaller,
 * so a narrowed build cannot breach it — but it can drop under the half-ceiling floor, which
 * is why every build in this file leaves `--doctrines` at its default.
 *
 * RE-MEASURED AND DELIBERATELY NOT MOVED, once. The eighteen builds then read: full largest
 * `files` 53_278, smallest `opencode-global` 45_723; lean largest `files` 35_706, smallest
 * `opencode-global` 28_151. Every one of those four was stale by the time it was written down —
 * the paragraphs above describe headroom of +2_000 that two content waves had already spent —
 * which is the standing argument for re-measuring all eighteen rather than scaling one.
 *
 * LEAN RAISED, FULL UNTOUCHED — 2026-09-09, when the doctrine packs stopped being machine-cut.
 * Each of the 24 rules now inlines an authored `LEAN:else` half instead of its heading plus
 * first sentence, because for eleven of them that sentence was a maxim with no verb an agent
 * could act on (`Make actions safe to run twice.`, `Change as little as the task requires.`).
 * THIS CHANGE DELIBERATELY BUYS TEXT AT LEAN: the Doctrines section grows 4_096 → 9_635
 * characters on neutral, and the lean carrier grows with it. All eighteen builds, measured
 * today: full largest `files` 54_685, smallest `opencode` / `opencode-global` 46_207; lean
 * largest `files` 39_800, smallest `opencode` / `opencode-global` 31_322.
 *
 * So `lean` moves 37_500 → 41_300, which is the measured maximum plus ~1_500 of headroom, and
 * `full` does not move at all: not one full half was edited, and the measured full maximum is
 * the same 54_685 it was before. That equality is the load-bearing part of this note — it is
 * what says the growth is confined to the half this change was allowed to touch. It held only
 * on the second measurement: the first shipped a three-line `Amend BOTH` authoring comment at
 * the top of each pack file, and NOTHING STRIPS AN HTML COMMENT ON THE WAY TO `AGENT.md`, so
 * four notes to maintainers were riding into every reader's context at both footprints, +1_112
 * characters, breaching a full ceiling that had 115 characters of room. The comments were
 * dropped and the instruction lives in `src/doctrines/README.md`, which ships to nobody's
 * context. (`src/laws/universal.md` still carries its own copy, ~278 characters, and that is
 * pre-existing — worth a separate look, not worth widening this change for.)
 */
/*
 * LOWERED 2026-09 (footprint pass): §5–§10 and the preamble gained authored LEAN halves and
 * the lean `files` carrier fell 40_460 → 37_410 characters. Re-measured, ~4% headroom kept;
 * full untouched — its LEAN:begin halves did not change.
 *
 * FULL RAISED 2026-09, for the ontology's coding rewrite: the graded Evidence ladder
 * (f9c4913) spent what was left of the old headroom without breaching it, and the named
 * irreversible set added to Decisions is the edit that crossed the line, so `full` moves
 * 54_800 → 55_500 — the measured `files` carrier of 55_103 rounded up to the next 500. Lean
 * untouched: the lean halves were re-cut to the 275-word budget (7ddca47) and the lean
 * carrier stayed under 38_900.
 *
 * FULL RAISED 2026-09, for process 8 (one writer per file) — a new doctrine rule, not a
 * rewrite, so the growth is the rule itself: the measured `files` carrier went from under 55_500 to
 * 56_453, and `full` moves 55_500 → 57_000, the next 500 up. Lean untouched: its half was
 * cut to five lines and the lean carrier stayed under 38_900.
 *
 * FULL RAISED AGAIN 2026-09-23, for craft 1's vessel rule: the doctrine now says HOW to pick the
 * automation vessel (throwaway script / markdown rule in a skill or agent spec / kept code),
 * not only THAT repetition must be automated. Its full half grew by ~620 characters; with
 * process 8 already in, the measured `files` carrier is 57_090, so `full` moves
 * 57_000 → 57_500, the next 500 up. Lean untouched: the lean half grew too and still sits
 * under 38_900.
 *
 * BOTH RAISED 2026-09-23, for craft 7 (one writer per value) and ops 7 (serialize against a
 * rationed resource) — two new doctrine rules, so the growth is the rules themselves, headings
 * and themed titles included. Measured `files` carrier before: full 57_090, lean 38_234
 * (headroom 410 / 666). After: full 59_001, lean 39_121 — the lean halves are rule and
 * mechanism only, yet two headings plus ~330 characters each still outrun 666, so lean breaches
 * too. `full` moves 57_500 → 59_500 and `lean` 38_900 → 39_500, each the next 500 up
 * (headroom 499 / 379).
 *
 * BOTH RAISED 2026-09-27, for the comms pack: process 7 (reference codes) MOVED into it as
 * comms 1, and comms 2 (structure beside prose) is new — so the growth is one new rule plus a
 * pack header, a lead line and the fifth name on the `Active packs:` marker. Measured `files`
 * carrier before, on origin/main at 29a260d: full 59_494, lean 39_486 (headroom 6 / 14 — the
 * 3.6.0 routing work had already spent what the note above left). After: full 60_782, lean
 * 40_146. `full` moves 59_500 → 61_000 and `lean` 39_500 → 40_500, each the next 500 up
 * (headroom 218 / 354).
 *
 * LEAN LOWERED 2026-10-01, the footprint round: lean-only halves for the restated intros (laws,
 * ontology, §2, posture, mode), §3's dispatch and council prose moved into the parallel-agents
 * and council Skills (one sentence kept: dispatched agents never commit or push), §10 dropped
 * from lean, and the folder-Skill list moved under CATALOG so native hosts stop carrying it
 * twice. Measured `files` carrier after: full 60_847 (unchanged — every cut is a lean half),
 * lean 37_894. `lean` moves 40_500 → 38_500, the next 500 up with real headroom (606).
 *
 * FULL RAISED 2026-10-02, for the learn-mode Skill: one catalogue row plus the two-line Mode
 * anchor that tells every session to read `.geneseed/learn.md` — the anchor is the point, since
 * it is what lets the mode survive a restart or a compaction without a hook. Measured `files`
 * carrier before: full 60_938, lean 38_191. After: full 61_229, lean 38_482. `full` moves
 * 61_000 → 61_500, the next 500 up (headroom 271); lean still fits, with 18 to spare.
 *
 * LEAN RAISED, 2026-10-03, for the loop/* consent amendment (Consent Before Push —
 * Task 7 of the loop-engineering plan): the LEAN:else half gained one sentence naming
 * the `loop/*` exemption. The sentence was already cut to the shortest form that still
 * states the exemption and its shared-branch limit (`Loop batches cover `loop/*` only,
 * never a shared merge.`); with lean headroom at only 18 characters, even that minimum
 * overflows by 38. Measured `files` carrier: lean 38_538. Raised by exactly that overrun,
 * not rounded, per the amendment's own instruction to measure rather than guess.
 *
 * NOT RAISED AGAIN, Task 7 fix round 1: the adversarial review replaced the blacklist
 * exemption with a whitelist gated on a LAUNCHED loop, and the doctrine sentence grew
 * to say so ("A launched loop's batch covers commit and push on its own `loop/*`
 * branch only; merging it never.") — the rest of the LEAN:else half was trimmed instead
 * (tighter wording, same meaning) so the carrier stayed inside this same 38_538 ceiling.
 *
 * LEAN RAISED 2026-10-03, for the loop and brick-forge Skills (Task 9 of the loop-engineering
 * plan): two catalogue rows, already cut to the shortest trigger that still routes (`the user
 * asks to run a loop`, `a new or adapted loop brick`) — the full trigger lives in each Skill's
 * own description. Even those two rows overflow lean by 118. Measured `files` carrier after:
 * full 61_480 (inside 61_500, headroom 20), lean 38_656. `lean` raised by exactly that
 * overrun, 38_538 → 38_656, not rounded.
 *
 * BOTH RAISED 2026-10-07, for the verification bundle (arXiv 2607.24604, via Devoxx 2026):
 * Bound the Loop gained one repair per check-and-repair loop and a verdict only on the final
 * artifact, in both halves — an amendment, not a new rule; the engine half lives in
 * `js/loop/state.mjs`. Both ceilings were already full (headroom 20 / 0). Measured `files`
 * carrier after: full 61_715, lean 38_854 — each raised by exactly that, not rounded.
 *
 * FULL RAISED 2026-10-09, for comms 3 (Declare the Judgment Calls), a new rule. Its full half
 * was cut once to fit, but main grew meanwhile (#228-#233). Measured `files` carrier before,
 * on origin/main at a1acfd9e: full 61_169, lean 38_277. After: full 61_920, lean 38_802.
 * `full` raised by exactly the overrun, 61_715 -> 61_920, not rounded; lean still fits (52).
 *
 * BOTH RAISED 2026-10-10, for the root-scan amendment to ops 2 (Commands Must Return): one
 * sentence in each half — search a named directory, never a recursive scan rooted at a whole
 * filesystem — after a `find /` in Git Bash walked every drive for 3.5 h. An amendment, not a
 * new rule; the boundary half is `rootScan` in js/hosts/hooks-shell.mjs. The full sentence was cut
 * once (the PowerShell example and the "visits every directory" clause went), the lean one to
 * its shortest form. Measured `files` carrier after: full 62_076, lean 38_890 — each raised by
 * exactly the overrun (61_920 -> 62_076, 38_854 -> 38_890), not rounded.
 *
 * BOTH RAISED 2026-10-16, for the memory-curator agent: its row in the §3 agent table, which a
 * gate requires for every agent file and which both footprints render. The row was cut once to
 * its shortest form. Measured `files` carrier after: full 62_107, lean 38_976 — each raised by
 * exactly the overrun (62_076 -> 62_107, 38_890 -> 38_976), not rounded.
 *
 * BOTH RAISED 2026-10-16, for the deck skill: one new row in the section 4 catalogue table, which
 * every carrier carries. Rebased onto the memory-curator raise above. Measured `files` carrier
 * after: full 62_219, lean 39_088 — each raised by exactly the overrun (62_107 -> 62_219,
 * 38_976 -> 39_088), not rounded.
 *
 * LEAN RAISED 2026-10-18, FULL UNTOUCHED, for the `reset --hard` carve-out to Deletion Is
 * Deliberate (user decision: what is in progress may break, what exists must be protected). The
 * lean half had to name the exception or the agent would keep asking out of respect for the law;
 * "(except `reset --hard`)" is its shortest form. The full half was reworded to fit its ceiling
 * unchanged. Measured `files` carrier after: lean 39_111 — raised by exactly the overrun
 * (39_088 -> 39_111), not rounded.
 *
 * BOTH RAISED 2026-10-21 for the self-improvement sidecar (user decision: the
 * loops write to notebook notes instead of the rendered skill/agent file, which the doctor
 * reported as drift and the next rebuild erased). AGENT.md has to name the agent-notes path the
 * caller writes and hands to later dispatches, or the agent loop keeps editing the spec. Trimmed
 * to its shortest form first; both paragraphs sit outside the LEAN blocks, so both footprints
 * pay it. Measured `files` carrier after: full 62_263, lean 39_156 — each raised by exactly the
 * overrun (62_219 -> 62_263, 39_111 -> 39_156), not rounded.
 *
 * BOTH RAISED 2026-10-22, for comms 4 (Simplified Technical English), a new rule (user
 * decision: every generated agent writes its prose in ASD-STE100). Both halves were cut once
 * to fit — the first draft cost 1_606 full and 670 lean. Measured `files` carrier before, on
 * main at 3cbde0f: full 62_263, lean 39_156 (headroom 0 / 0). After: full 63_266, lean 39_628
 * — each raised by exactly the overrun, not rounded.
 *
 * BOTH RAISED 2026-10-23, for the mode precedence row (user decision: the mode binds how work
 * runs, so it leaves the "inform only" row of PROFILE/posture/theme). A mode that only informed
 * lost to the host's "when in doubt, don't spawn", and foreman never delegated. Trimmed from 86
 * to 37 chars first; the table sits outside the LEAN blocks, so both footprints pay it. After:
 * full 63_299, lean 39_661 — each raised by exactly the overrun (33), not rounded.
 *
 * BOTH RAISED 2026-10-23, for comms 5 (mark the ask), a new rule (user decision: an ask that
 * waits on the user carries an emoji marker and arrows, so it stands apart from the work).
 * Measured `files` carrier before: full 63_299, lean 39_661 (headroom 0 / 0). After: full
 * 64_413, lean 40_173 — each raised by exactly the overrun (1_114 / 512), not rounded.
 *
 * BOTH RAISED 2026-10-26, Credo Ownership (user decision D21: a fifth ontology section, between
 * Decisions and Conduct — the code belongs to whoever answers for it, and work is handed over
 * only when the developer can say what changed, where and why). Both halves are the validated
 * spec text. Measured `files` carrier before, on main at ced43f39: full 64_409, lean 40_169
 * (headroom 4 / 4 — another mode is the largest). After: full 65_193, lean 40_563. Each
 * ceiling raised by exactly the overrun (784 / 394), not rounded: full 65_197, lean 40_567.
 *
 * BOTH RAISED 2026-10-26, for the ownership skill (user decisions D22 and S4): one row in the
 * section 4 catalogue and a three-line pointer beside the learn-mode line, which also carries the
 * read-only `/document-project` nudge because no hook runs on reads. Both sit outside the LEAN
 * blocks, so both footprints pay the same 522. The review's fixes put a concrete "application
 * repo" and the delegation rule (workers get only approved decisions) into the pointer, trimmed to
 * a single manifest example. Measured `files` carrier before, at 68d2e8c1: full 65_193, lean
 * 40_563 (headroom 4 / 4). After: full 65_715, lean 41_085. Each ceiling raised by exactly the
 * overrun (518 / 518), not rounded.
 *
 * BOTH RAISED 2026-10-28, for comms 5 (mark the ask), amended, not added (user decision: an ask
 * that is not clear by itself carries one or two plain lines on what it does, why now and what
 * it changes or risks; a clear ask stays bare). Both halves carry the amendment. Measured `files`
 * carrier before: full 65_715, lean 41_085. After: full 66_096, lean 41_276. Each ceiling raised
 * by exactly the overrun (381 / 191), not rounded.
 *
 * BOTH RAISED 2026-10-29, for the adhd skill (a user-only mode ported from ayghri/i-have-adhd):
 * one row in the section 4 catalogue, outside the LEAN blocks, so both footprints pay the same
 * 109. The row was cut to its trigger and three effects before measuring. Measured `files`
 * carrier before: full 66_096, lean 41_276. After: full 66_205, lean 41_385. Each ceiling raised
 * by exactly the overrun (109 / 109), not rounded.
 * BOTH RAISED 2026-10-29, for the personal ownership decline (rulings D4/D5): the pointer's
 * proposal now names its three answers (set it up now, skip this session, skip in this repo
 * until asked) and tells the agent to repeat the `Ownership: setup declined …` context line once.
 * The sentence sits outside any LEAN block, so both footprints pay the same 227; the how lives in
 * the ownership skill, not here. An install built `--no-ownership-gate` drops the whole sentence
 * (D6), and is 128 chars lighter than before. Measured `files` carrier before (after the adhd
 * raise): full 66_205, lean 41_385. After: full 66_432, lean 41_612. Each ceiling raised by
 * exactly the overrun (227 / 227), not rounded.
 *
 * NOT LOWERED 2026-11-08, O1 (doctrine merges): comms 5 (mark the ask) merged into comms 1
 * (Codes and Markers) and its id retired; craft 1 and craft 4 lost the sentences that repeated
 * each other; section 5 points to Persist Insight instead of restating it. Measured `files`
 * carrier before, at 04b3b435: full 66_356, lean 41_591. After: full 65_741, lean 40_663. Both
 * ceilings stay where they are until O2 (one-line lean halves) lands, then lean is re-measured.
 *
 * LEAN LOWERED 2026-11-08, FULL UNTOUCHED, O2 (situational rules): ops 3, ops 5, ops 6, ops 7
 * and rigor 5 keep one trigger sentence in their LEAN:else half; the full halves did not change.
 * Measured over all nine modes: lean largest `files` 39_521, smallest `opencode` 30_316 (above
 * the half-ceiling floor); full largest `files` 65_818, smallest `opencode` 56_595. `lean`
 * moves 41_612 -> 40_312, the measured maximum plus 2 % (user decision C2), rounded up. The
 * figures include the review fixes (section 5 keeps one clause on how memory is written).
 *
 * LEAN LOWERED 2026-12-09, FULL UNTOUCHED, after B3 (#776: the root file's contradictions and
 * duplicates settled). Measured over all nine modes at neutral, CRLF folded: lean largest
 * `files` 37_832, smallest `opencode` 29_305; full largest `files` 66_230, smallest `opencode`
 * 57_320. `lean` moves 40_312 -> 38_589, the measured maximum plus 2 % (user decision C2),
 * rounded up. `full` stays 66_432: the same rule would give 67_555, a raise, and this ceiling
 * only ratchets down (coordinator decision, wave 3b). Full headroom is 202.
 */
// The constant itself lives in js/inspect/cost.mjs, where the console reads it for the cost
// chart; the history above stays here, beside the gate that enforces it.
const CEILING = CARRIER_CEILING;

/**
 * mode -> { host, base, rel, native }. `base` is `out` (the `--out` bundle) or `home` (the
 * sandboxed config dir). `native` is the directory holding the host's agents/ + skills/ layer,
 * or null for the host-agnostic `files` bundle — whose agents/ and skills/ ARE the bundle.
 */
const EXPECTED = {
  files: { host: null, base: 'out', rel: 'AGENT.md', native: null },
  opencode: { host: 'opencode', base: 'out', rel: 'AGENT.md', native: ['out', '.opencode'] },
  'opencode-global': { host: 'opencode', base: 'home', rel: '.config/opencode/AGENT.md',
    native: ['home', '.config/opencode'] },
  claude: { host: 'claude', base: 'out', rel: 'CLAUDE.md', native: ['out', '.claude'] },
  'claude-global': { host: 'claude', base: 'home', rel: '.claude/CLAUDE.md',
    native: ['home', '.claude'] },
  bob: { host: 'bob', base: 'out', rel: 'AGENTS.md', native: ['out', '.bob'] },
  'bob-global': { host: 'bob', base: 'home', rel: '.bob/rules/geneseed.md',
    native: ['home', '.bob'] },
  // The preamble sits INSIDE `.openclaude/`: OpenClaude skips a root CLAUDE.md whenever the repo
  // carries an AGENTS.md, and reads `.openclaude/CLAUDE.md` unconditionally.
  openclaude: { host: 'openclaude', base: 'out', rel: '.openclaude/CLAUDE.md',
    native: ['out', '.openclaude'] },
  'openclaude-global': { host: 'openclaude', base: 'home', rel: '.openclaude/CLAUDE.md',
    native: ['home', '.openclaude'] },
};

// The native layer is generated from the same source tree for every host, so the counts are
// host-independent. A mismatch means the emit dropped or duplicated specs — the failure mode a
// bare "exit 0" smoke test cannot see. Skills are the flat specs under `src/skills/` plus the
// four vendored folders, so the count moves with `SKILL_CLASS` and `VENDORED_SKILL_DIRS`.
// 18 specs. `agents/_template.md` does NOT ship: every host loads each `.md` in its agents dir
// as an agent, so it would register a phantom `_template` agent.
// Aliases (an old skill name kept answering `/name`, one per name in a skill's `aliases:`
// marker; the 2026 merges' names retired at 6.9.0 into `RETIRED_ALIASES`, and `ship` at 6.10.0) are
// extra `skills/<alias>/SKILL.md` folders on Claude Code and OpenClaude, and command files on
// OpenCode AND Bob (host-compat O2/R1: Bob's skills page has no model-invocation key, so an
// alias skill there would be a visible duplicate — it gets `.bob/commands/<alias>.md`
// instead, same as OpenCode's `command/<alias>.md`), so they are counted apart: N_SKILLS real
// skills on every host, N_ALIASES alias folders on OpenClaude (Claude Code skips an alias it reserves).
//
// A genuinely user-only skill (not an alias, `<!-- invocation: user -->` on its own target
// — 3: learn-mode, teach, adhd) is the same story one level up: Bob gets NO
// SKILL.md for it at all (host-compat R1), only a `.bob/commands/<name>.md`, so Bob's own
// skills count is N_SKILLS minus N_USER_ONLY and every other host's is the full N_SKILLS.
const N_AGENTS = 15;   // core only: the seven council-kit seats (advocate, pragmatist, visionary, framer, empiricist, operator, historian) are off in a default build
const N_SKILLS = 32;   // pipeline and workflow folded into parallel-agents (now aliases); kit skills are off in a default build: council, react-view-transitions (react kit), deck and diagram-design (visuals kit), daydream (wiki kit), loop, factory, brick-forge and factory-forge (factories kit), bruno and forge-mcp (a kit each)
// `ship`, the old name of `land` and the last alias, reached its marker's release, 6.10.0, and is in
// RETIRED_ALIASES now, so no live alias is left.
const N_ALIASES = 0;
const N_USER_ONLY = 4;

// `Path.read_text` collapses CRLF before the reference ever counts a character, and `writeText`
// translates `\n` to `os.linesep`, so on Windows the file really is CRLF on disk (gated as M1).
// Same one-liner, same reason, as `tests/unit/claude.test.mjs` and `tests/unit/generate.test.mjs`
// — reproducing the decode is what keeps the CEILING platform-independent instead of ~3% tighter
// on Windows for a reason that is not the harness's size.
const readTextPy = (p) => readFileSync(p, 'utf8').split('\r\n').join('\n');

const sandboxes = [];
after(() => { for (const sb of sandboxes) sb.cleanup(); });

const built = new Map();

/** One emit per (mode, footprint), memoised for the file. Nothing here writes into the tree. */
function build(mode, footprint) {
  const key = `${mode} ${footprint}`;
  if (built.has(key)) return built.get(key);
  const sb = makeSandbox('smoke-');
  sandboxes.push(sb);
  const home = path.join(sb.path, 'home');
  const out = path.join(sb.path, 'out');
  mkdirSync(home, { recursive: true });
  // `--theme neutral` pins the themed nouns the content assertions match on; without it the
  // repo's configured theme would leak into the test.
  const argv = ['--emit', mode, '--theme', 'neutral', '--footprint', footprint];
  // The reference redirected the five home variables by hand and popped `GENESEED_HARNESS`.
  // `cellEnv` is the superset and the safer one: it also clears every `*_CONFIG_DIR` relocation
  // knob, which a developer who keeps a harness in a git-tracked folder really does export, and
  // which would otherwise send the four `-global` modes into their real install.
  if (!mode.endsWith('-global')) argv.push('--out', out);
  const r = spawnSync(process.execPath, [DRIVER, ...argv],
    { cwd: ROOT, env: cellEnv(home), encoding: 'utf8', windowsHide: true,
      maxBuffer: 64 * 1024 * 1024 });
  const result = { r, sb: sb.path, bases: { out, home } };
  built.set(key, result);
  return result;
}

/** The build, with a green exit already asserted — every assertion below reads from one. */
function ok(mode, footprint) {
  const b = build(mode, footprint);
  assert.equal(b.r.status, 0,
    `--emit ${mode} --footprint ${footprint} failed:\nSTDOUT:\n${b.r.stdout}\n`
    + `STDERR:\n${b.r.stderr}`);
  return b;
}

const carrierOf = (b, spec) => path.join(b.bases[spec.base], ...spec.rel.split('/'));

test('every emit mode builds clean', () => {
  for (const footprint of FOOTPRINTS) {
    for (const mode of Object.keys(EXPECTED)) {
      const b = ok(mode, footprint);
      const emitted = walkFiles(b.sb).filter((p) => {
        const n = path.basename(p);
        return (n.startsWith('AGENT') && n.endsWith('.md')) || n === '.geneseed-manifest.json';
      });
      assert.ok(emitted.length > 0,
        `--emit ${mode} wrote nothing inside the sandbox ${b.sb}`);
    }
  }
});

test('the carrier lands where the host reads it', () => {
  for (const footprint of FOOTPRINTS) {
    for (const [mode, spec] of Object.entries(EXPECTED)) {
      const carrier = carrierOf(ok(mode, footprint), spec);
      assert.ok(existsSync(carrier) && statSync(carrier).isFile(),
        `--emit ${mode}: no carrier at ${spec.base}/${spec.rel}`);
      assert.ok(readTextPy(carrier).includes('## 1. '),
        `--emit ${mode}: carrier carries no Rules section`);
    }
  }
});

test('the capability tables match the declared host capability', () => {
  // Present exactly where the host does NOT catalogue skills natively. A host declared
  // `native_catalog` that still ships the tables is paying ~2.7k tokens twice; a host not
  // declared that loses them has lost its only discovery mechanism. Read from the HOSTS registry
  // rather than hardcoded, so the test follows the declared capability instead of carrying a
  // second, driftable copy of it.
  // PER KIND since 2026-09: Bob catalogues skills natively and agents not at all, so the two
  // tables are gated separately and a split host must land on both sides in one carrier.
  const TABLES = { skills: '| Skill | Trigger |', agents: '| Agent | Use it when' };
  let natively = 0;
  let split = 0;
  for (const [mode, spec] of Object.entries(EXPECTED)) {
    const text = readTextPy(carrierOf(ok(mode, 'full'), spec));
    const nat = spec.host === null ? false : hostCatalogsNatively(spec.host);
    if (nat && nat.skills !== nat.agents) split += 1;
    for (const [kind, marker] of Object.entries(TABLES)) {
      const hasTable = text.includes(marker);
      if (nat && nat[kind]) {
        natively += 1;
        assert.ok(!hasTable, `--emit ${mode}: host '${spec.host}' catalogues ${kind} natively `
          + `but the carrier still ships the ${kind} table`);
      } else {
        assert.ok(hasTable, `--emit ${mode}: host '${spec.host}' does not catalogue ${kind} `
          + `natively, so the ${kind} table is its only discovery path — it must not be stripped`);
      }
    }
  }
  // BOTH SIDES OF THE PARTITION HAVE TO BE EXERCISED, which the reference left to chance: with
  // no host declaring `native_catalog`, every row takes the else branch and the whole strip is
  // untested while the test stays green. And the split itself: one host keeping one table and
  // losing the other is the case a single boolean could never express.
  assert.ok(natively > 0,
    'no host in the table declares native_catalog, so the strip half of this partition ran zero '
    + 'times and only the keep half is gated');
  assert.ok(split > 0, 'no host splits skills from agents, so the per-kind gate is untested');
});

/**
 * THE ONLY GATE LEFT ON THE CARRIER'S LAW LIST, now that the recorded corpora are retired.
 *
 * The emit corpus used to hold a sha256 of every carrier, so a law that failed to render moved a
 * recorded byte. What that said was "these bytes, once" — and it is gone. This says what survives
 * an amendment instead: every rule in `src/laws/universal.md` reaches the carrier, in SOURCE
 * ORDER, with no placeholder left unsubstituted. A carrier that dropped the last rule, or
 * rendered the heading shape wrongly, reddens here.
 *
 * WHAT IT DELIBERATELY DOES NOT CLAIM: that the titles are the right ones. The expected heading is
 * composed from the same `themes/*.json` the render reads, so mutating a title moves both sides
 * together — MEASURED, by planting `Codes That Persist MUTATED` in themes/neutral.json and
 * watching this test stay green. Those values are owned by the `sync_themes` snapshot and the
 * theme-parity arm of `doctor`; the one theme claim left here is non-tautological because its
 * source is a DIFFERENT theme file than the one being rendered: a `--theme neutral` carrier must
 * not carry imperial's titles.
 *
 * Both footprints, because they render the law list by different halves of each LEAN block:
 * `full` inlines the rationale half, `lean` the authored brief plus `briefPointer`.
 *
 * PROVEN, and the proof named its own blind spot. Dropping one law's LEAN block from the source
 * render (a broken `LEAN:end` marker) reddens this row alone, naming the rule and the footprint, with every
 * neighbouring row green. Deleting the same rule from `src/laws/universal.md` reddens NOTHING
 * here — `romans` is parsed from the file the render reads, so a source deletion moves both sides
 * together. This gates the RENDER, never the corpus; `doctor`'s LAW_CLASS and rule-summary arms are
 * what notice a rule leaving the source.
 */
// The numeral a law renders with is its POSITION in the file — written out here rather than
// imported from `js/build/source.mjs`, so a render that numbered by anything else would disagree.
const ROMANS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];
const idKey = (prefix, id) => `${prefix}_${id.toUpperCase().replaceAll('-', '_')}`;

test('the carrier still carries every law, themed and in order', () => {
  const source = readTextPy(path.join(ROOT, 'src', 'laws', 'universal.md'));
  const ids = [...source.matchAll(/^### \{\{LAW:([a-z0-9-]+)\}\} /gm)].map((m) => m[1]);
  assert.equal(ids.length, 9,
    `${ids.length} rules parsed out of src/laws/universal.md — expected the nine invariants (IX `
    + 'and XI were removed 2026-09-30; Echo the Intent is IX now); either the declaration shape '
    + 'moved and this test would assert almost nothing, or the corpus grew a tenth invariant '
    + 'without the rest of the tree being told');
  const romans = ids.map((id, i) => ({ roman: ROMANS[i], key: idKey('LEX', id) }));
  const theme = JSON.parse(readTextPy(path.join(ROOT, 'themes', 'neutral.json')));
  // A second theme, read only to be asserted ABSENT — the one claim here that does not share a
  // source with the render.
  const other = JSON.parse(readTextPy(path.join(ROOT, 'themes', 'imperial.json')));

  for (const footprint of FOOTPRINTS) {
    for (const [mode, spec] of Object.entries(EXPECTED)) {
      const text = readTextPy(carrierOf(ok(mode, footprint), spec));
      let at = -1;
      for (const { roman, key } of romans) {
        const heading = `### ${theme.LAW} ${roman} — ${theme[key]}`;
        const found = text.indexOf(heading);
        assert.ok(found !== -1,
          `--emit ${mode} --footprint ${footprint}: the carrier is missing rule ${roman} as `
          + `'${heading}' — no corpus compares this file, so this is the only gate`);
        assert.ok(found > at,
          `--emit ${mode} --footprint ${footprint}: rule ${roman} renders out of source order`);
        at = found;
      }
      assert.ok(!/\{\{LEX_[A-Z_]+\}\}/.test(text),
        `--emit ${mode} --footprint ${footprint}: the carrier ships an unsubstituted {{LEX_*}} — a `
        + 'theme is missing a law title');
      for (const { roman, key } of romans) {
        const foreign = other[key];
        if (!foreign || foreign === theme[key]) continue;
        assert.ok(!text.includes(foreign),
          `--emit ${mode} --footprint ${footprint}: built with --theme neutral, yet the carrier `
          + `carries imperial's title for rule ${roman} ('${foreign}')`);
      }
    }
  }
});

/**
 * The same claim for the other two tiers, and it is not a duplicate of the loop above.
 *
 * ⚠ THE `DOC_*` FAMILY IS 27 KEYS IN 15 FILES AND HAS NO CORPUS BEHIND IT. `doctor` checks that
 * every key a pack file names EXISTS in every theme, and `emit_smoke` above checks that the
 * INVARIANT titles survive the emit — but between those two there is a hole exactly the shape of
 * a doctrine title: present in the theme, named by the source, and never once observed coming out
 * of a real build. A `{{DOC_*}}` that failed to substitute would ship the raw token to a reader
 * on every host, and nothing in the tree would have said so.
 *
 * The ontology is here for the opposite reason: its four section names are NOT theme keys, they
 * are `STRUCTURE` in `js/build/render.mjs`, so this is the only place that proves the theme-independent
 * half of the constitution renders at all.
 *
 * Every build in this file leaves `--doctrines` at its default, so all four packs are active and
 * every rule must appear. The pack-OFF direction is proved in `tests/unit/generate.test.mjs`,
 * against the bundle rather than against nine emit modes.
 *
 * The leaked-marker assertion rides along here because this is the only loop that opens every
 * carrier at both footprints — see its own comment for why no doctor arm can replace it.
 */
test('the carrier carries every doctrine rule and every ontology section', () => {
  const theme = JSON.parse(readTextPy(path.join(ROOT, 'themes', 'neutral.json')));
  const other = JSON.parse(readTextPy(path.join(ROOT, 'themes', 'imperial.json')));
  // Derived from the source, never transcribed — the same rule the law loop above follows.
  const rules = [];
  for (const pack of ['craft', 'rigor', 'ops', 'process', 'comms']) {
    const src = readTextPy(path.join(ROOT, 'src', 'doctrines', `${pack}.md`));
    // A rule's number is its position within its pack, counted here, not read.
    [...src.matchAll(/^### \{\{DOCTRINE:([a-z0-9-]+)\}\} /gm)].forEach((m, i) => {
      rules.push({ pack, n: String(i + 1), key: idKey('DOC', m[1]) });
    });
  }
  assert.equal(rules.length, 30,
    `${rules.length} doctrine rules parsed out of src/doctrines/ — expected 30 (rigor 5 is retired Law IX; one writer per file joined process 2026-09; craft 7 and ops 7 joined 2026-09-23; the comms pack took process 7 as comms 1 and added comms 2 on 2026-09-27; comms 3 joined 2026-10-09; comms 4 joined 2026-10-22; comms 5 joined 2026-10-23 and merged into comms 1 on 2026-11-08); either the `
    + 'declaration shape moved and this test asserts almost nothing, or a pack changed size without '
    + 'the rest of the tree being told');
  // The ontology source carries every heading TWICE since the LEAN block landed — once in
  // the full text, once in the hand-written condensation — so the parse counts occurrences
  // and the set counts sections. Both counts are asserted: 5 distinct names (Ownership joined
  // 2026-10-26) proves neither variant dropped a section, 10 occurrences proves both variants
  // still carry all five (a condensation missing one would leave 9, and the distinct count alone
  // would not say so).
  const occurrences = [...readTextPy(path.join(ROOT, 'src', 'ontology', 'universal.md'))
    .matchAll(/^#### \{\{(ONT_[A-Z]+)\}\}\s*$/gm)].map((m) => m[1]);
  const sections = [...new Set(occurrences)];
  assert.equal(sections.length, 5, `${sections.length} distinct ontology sections parsed — expected 5`);
  assert.equal(occurrences.length, 10,
    `${occurrences.length} ontology headings parsed — expected 10 (each section once per LEAN variant)`);

  for (const footprint of FOOTPRINTS) {
    for (const [mode, spec] of Object.entries(EXPECTED)) {
      const text = readTextPy(carrierOf(ok(mode, footprint), spec));
      // D3 — AND `doctor` STRUCTURALLY CANNOT MAKE THIS CLAIM. `js/inspect/scan.mjs` strips HTML
      // comments before its unresolved-token sweep, so a LEAN marker that survived the render
      // reaches AGENT.md invisible to every build check. One `includes` here is the whole guard,
      // and it covers the laws and the ontology as much as the doctrine rules.
      assert.ok(!text.includes('<!-- LEAN:'),
        `--emit ${mode} --footprint ${footprint}: a LEAN marker leaked into the carrier — the `
        + 'block was not resolved, and the reader is handed the authoring scaffold');
      let at = -1;
      for (const r of rules) {
        const heading = `### ${theme.DOCTRINE} ${r.pack} ${r.n} — ${theme[r.key]}`;
        const found = text.indexOf(heading);
        assert.ok(found !== -1,
          `--emit ${mode} --footprint ${footprint}: the carrier is missing ${r.pack} ${r.n} as `
          + `'${heading}' — no corpus compares this file, so this is the only gate`);
        assert.ok(found > at,
          `--emit ${mode} --footprint ${footprint}: ${r.pack} ${r.n} renders out of source order`);
        at = found;
      }
      // PACK_ORDER is narrative, not alphabetical, so "in source order" above is also the claim
      // that `ops` renders THIRD and not second. Stated once, absolutely, so the loop's ordering
      // assertion cannot be satisfied by an accidental alphabetical sort.
      const packAt = ['craft', 'rigor', 'ops', 'process', 'comms']
        .map((p) => text.indexOf(`${theme.DOCTRINE} ${p} 1 —`));
      assert.deepEqual(packAt, [...packAt].sort((a, b) => a - b),
        `--emit ${mode} --footprint ${footprint}: the packs render out of PACK_ORDER`);
      for (const key of sections) {
        assert.ok(text.includes(`#### ${STRUCTURE[key]}`),
          `--emit ${mode} --footprint ${footprint}: the carrier is missing ontology section `
          + `'${STRUCTURE[key]}' — its name is theme-INDEPENDENT, so nothing else gates it`);
      }
      // Ownership's two halves differ: this sentence is in the full half only. The lean carrier
      // must hold the section without it, the full carrier must hold it — so a footprint that
      // rendered the wrong half fails in either direction.
      assert.ok(text.includes('#### Ownership'),
        `--emit ${mode} --footprint ${footprint}: the carrier is missing '#### Ownership'`);
      // Whitespace folded: the source wraps the sentence across a line break.
      assert.equal(text.replace(/\s+/g, ' ').includes('Approval without understanding is not ownership'),
        footprint === 'full',
        `--emit ${mode} --footprint ${footprint}: the Ownership section rendered the wrong LEAN half`);
      assert.ok(!/\{\{(DOC_[A-Z0-9_]+|ONT_[A-Z]+|PACK_[A-Z]+)\}\}/.test(text),
        `--emit ${mode} --footprint ${footprint}: the carrier ships an unsubstituted doctrine or `
        + 'ontology token — a theme is missing a key, or a STRUCTURE name was renamed');
      for (const r of rules) {
        const foreign = other[r.key];
        if (!foreign || foreign === theme[r.key]) continue;
        assert.ok(!text.includes(foreign),
          `--emit ${mode} --footprint ${footprint}: built with --theme neutral, yet the carrier `
          + `carries imperial's title for ${r.pack} ${r.n} ('${foreign}')`);
      }
    }
  }
});

test('the carrier stays under the footprint ceiling', () => {
  for (const footprint of FOOTPRINTS) {
    for (const [mode, spec] of Object.entries(EXPECTED)) {
      const n = readTextPy(carrierOf(ok(mode, footprint), spec)).length;
      assert.ok(n <= CEILING[footprint],
        `--emit ${mode} --footprint ${footprint}: carrier is ${n} chars, over the `
        + `${CEILING[footprint]} ceiling — the harness is paid for on every session`);
      // THE OTHER DIRECTION, and the reference had none: a ceiling alone is satisfied by an
      // emit that wrote almost nothing, which is exactly what a broken render produces. Half
      // the ceiling (33_216 / 19_294.5) is below the SMALLEST measured carrier (`opencode`,
      // 57_320 / 29_305 on 2026-12-09) and far above any plausible stub.
      //
      // ⚠ BOTH PARENTHETICALS HAVE BEEN STALE TWICE. They carried 16_300 / 13_950, then
      // 23_038 / 18_320, then 27_400 / 18_750 beside a smallest carrier of 45_723 / 28_151 —
      // each set describing a corpus that had already moved. The arithmetic held every time, so
      // nothing was ever red, and a comment that is only wrong never announces itself.
      // Re-derive both whenever the constant above moves; lean moved on 2026-12-09 and these
      // figures are that re-derivation.
      assert.ok(n > CEILING[footprint] / 2,
        `--emit ${mode} --footprint ${footprint}: carrier is only ${n} chars — the ceiling is `
        + 'satisfied by a render that collapsed, so the floor is what says it did not');
    }
  }
});

// THE SKILL LISTING HAS A CEILING TOO (`SKILL_LISTING_CEILING`, js/inspect/cost.mjs, which
// carries the reason and the measurement). THE RULE: on a Claude Code emit with every skill
// on, the names plus descriptions of the skills the model lists weigh at most 4 051 characters
// — the 3 971 measured on 2026-11-15, plus 2 %, rounded up — and more than half of that. The
// listing does not depend on the footprint, so one footprint per scope is measured. Aliases and
// user-only skills are hidden from the model by `disable-model-invocation` and count 0, which
// is why this is far below the folder count times the description cap.
test('the skill listing stays under its ceiling on a full Claude emit', () => {
  assert.equal(SKILL_LISTING_CEILING, 4_051);
  for (const mode of ['claude', 'claude-global']) {
    const spec = EXPECTED[mode];
    const b = ok(mode, 'full');
    const dir = path.join(b.bases[spec.native[0]], ...spec.native[1].split('/'));
    const root = mode === 'claude' ? b.bases.out : dir;
    // `asWritten`: the emitted settings cap each description at 80, and the project row would read the
    // developer's own `~/.claude/settings.json`. Measured through either, a description could grow unseen.
    const cost = alwaysOnCost({ host: 'claude', root, dir, footprint: 'full', asWritten: true });
    assert.ok(cost, `--emit ${mode}: the carrier was not found, so nothing was measured`);
    // The emit's own manifest claims every skill it wrote, so the ceiling judges all of them.
    assert.equal(cost.otherSkills, 0, `--emit ${mode}: a shipped skill is not in the manifest`);
    assert.ok(cost.skills <= SKILL_LISTING_CEILING,
      `--emit ${mode}: the skill listing is ${cost.skills} chars, over the ${SKILL_LISTING_CEILING} `
      + 'ceiling — every session carries it, and the host trims descriptions past its own budget. '
      + 'Shorten a description before raising the ceiling');
    // The other direction, as for the carrier: an emit that listed almost nothing passes a
    // ceiling. Half of it (2 025) is far below the measured 3 971.
    assert.ok(cost.skills > SKILL_LISTING_CEILING / 2,
      `--emit ${mode}: the skill listing is only ${cost.skills} chars — the emit dropped skills`);
  }
});

test('the native layer is complete', () => {
  for (const [mode, spec] of Object.entries(EXPECTED)) {
    if (spec.native === null) continue;
    const b = ok(mode, 'full');
    const cfg = path.join(b.bases[spec.native[0]], ...spec.native[1].split('/'));
    const specs = dirs(path.join(cfg, 'skills'))
      .map((d) => path.join(cfg, 'skills', d, 'SKILL.md')).filter((p) => existsSync(p));
    const isAlias = (p) => readFileSync(p, 'utf8').includes('\ndescription: "Alias of ');
    const skills = specs.filter((p) => !isAlias(p)).length;
    const aliases = specs.filter(isAlias).length;
    assert.equal(aliases, spec.host === 'openclaude' ? N_ALIASES : 0,
      `--emit ${mode}: ${aliases} alias folders`);
    const agents = (existsSync(path.join(cfg, 'agents'))
      ? readdirSync(path.join(cfg, 'agents')) : []).filter((n) => n.endsWith('.md')).length;
    assert.equal(skills, spec.host === 'bob' ? N_SKILLS - N_USER_ONLY : N_SKILLS,
      `--emit ${mode}: ${skills} native skills`);
    assert.equal(agents, N_AGENTS, `--emit ${mode}: ${agents} native agents`);
  }
});

const dirs = (p) => (existsSync(p)
  ? readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  : []);

test('the Bob project rules stub stays a stub', () => {
  // Bob PROJECT scope: the repo-root AGENTS.md is the preamble, and `.bob/rules/geneseed.md`
  // only says which copy applies (Bob loads the global one beside it). If it ever grows into a
  // second full preamble, Bob loads the harness a third time.
  const b = ok('bob', 'full');
  const stub = path.join(b.bases.out, '.bob', 'rules', 'geneseed.md');
  assert.ok(existsSync(stub) && statSync(stub).isFile());
  assert.ok(readTextPy(stub).length < 1000,
    'the Bob project rules stub has grown into a full preamble');
});

// ANTIGRAVITY. Not a row of `EXPECTED`: its carrier is deliberately split across files, each under
// the host's 24 000-byte read cap (it truncates silently), so the per-carrier floor and ceiling
// above (whole-carrier size) do not describe it. Its own shape is asserted here instead.
const AGY_CAP = 22_000;
// The cap is on the bytes the host reads: the file as written, CRLF line endings included on Windows.
const lfBytes = (p) => statSync(p).size;
const AGY = {
  // The project carrier sits in the layer (`carrierInLayer`); the root AGENTS.md is never written.
  antigravity: (b) => ({ carrier: path.join(b.bases.out, '.agents', 'AGENTS.md'), layer: path.join(b.bases.out, '.agents') }),
  'antigravity-global': (b) => ({
    carrier: path.join(b.bases.home, '.gemini', 'config', 'AGENTS.md'),
    layer: path.join(b.bases.home, '.gemini', 'config'),
  }),
};

test('the Antigravity emit splits the carrier under the per-file cap and writes no settings file', () => {
  for (const mode of Object.keys(AGY)) {
    const { carrier, layer } = AGY[mode](ok(mode, 'full'));
    assert.ok(existsSync(carrier), `--emit ${mode}: no AGENTS.md`);
    assert.ok(lfBytes(carrier) <= AGY_CAP, `--emit ${mode}: AGENTS.md is ${lfBytes(carrier)} bytes`);
    const rules = readdirSync(path.join(layer, 'rules')).filter((n) => /^geneseed-\d+\.md$/.test(n)).sort();
    assert.ok(rules.length >= 1, `--emit ${mode}: the carrier did not overflow into any rules file`);
    assert.equal(rules[0], 'geneseed-2.md', `--emit ${mode}: chunk numbering starts at 2`);
    for (const n of rules) {
      const p = path.join(layer, 'rules', n);
      assert.ok(readTextPy(p).startsWith('---\ntrigger: always_on\n---\n'), `${mode} ${n}: no always_on frontmatter`);
      assert.ok(lfBytes(p) <= AGY_CAP, `--emit ${mode} ${n}: ${lfBytes(p)} bytes`);
    }
    for (const f of ['settings.json', 'settings.local.json', 'settings']) {
      assert.ok(!existsSync(path.join(layer, f)), `--emit ${mode}: wrote ${f}, which this host has none of`);
    }
    // Chunk 1 + the rules files are the whole carrier: nothing lost to the split.
    const whole = readTextPy(carrier) + rules.map((n) => readTextPy(path.join(layer, 'rules', n))).join('');
    assert.ok(whole.includes('## 1. ') && whole.includes('## 3. '), `--emit ${mode}: a section is missing`);
  }
});

test('the Antigravity native layer: skills and agents, no hidden skill, no alias folder, no model', () => {
  for (const mode of Object.keys(AGY)) {
    const { layer } = AGY[mode](ok(mode, 'full'));
    assert.ok(existsSync(path.join(layer, 'skills', 'develop', 'SKILL.md')));
    assert.ok(existsSync(path.join(layer, 'agents', 'reviewer.md')));
    // teach and adhd are user-only; the host has no flag to hide them, so neither is emitted.
    for (const s of ['teach', 'adhd']) {
      assert.ok(!existsSync(path.join(layer, 'skills', s, 'SKILL.md')), `${mode}: user-only skill ${s} was emitted`);
    }
    // learn-mode and wayfinder are user-only too, but the two exceptions: the carrier tells the model to
    // follow learn-mode while `.geneseed/learn.md` is active (decision Q4), and three skills send the user
    // to wayfinder. Both are emitted as ordinary skills. Hence the count: every skill, minus the user-only
    // ones, plus those two back.
    for (const s of ['learn-mode', 'wayfinder']) {
      assert.ok(existsSync(path.join(layer, 'skills', s, 'SKILL.md')), `${mode}: ${s} was not emitted`);
    }
    const skills = dirs(path.join(layer, 'skills')).filter((d) => existsSync(path.join(layer, 'skills', d, 'SKILL.md')));
    assert.equal(skills.length, N_SKILLS - N_USER_ONLY + 2, `${mode}: ${skills.length} skill folders`);
    // Vendored third-party folders ride along verbatim, their own frontmatter included.
    for (const d of skills.filter((x) => !VENDORED_SKILL_DIRS.has(x))) {
      const t = readTextPy(path.join(layer, 'skills', d, 'SKILL.md'));
      assert.ok(!t.includes('disable-model-invocation'), `${mode} ${d}: carries a key this host has no use for`);
      assert.ok(!t.includes('\ndescription: "Alias of '), `${mode} ${d}: an alias folder is a visible duplicate here`);
    }
    const agents = readdirSync(path.join(layer, 'agents')).filter((n) => n.endsWith('.md'));
    assert.equal(agents.length, N_AGENTS);
    for (const a of agents) assert.ok(!/^model:/m.test(readTextPy(path.join(layer, 'agents', a))), `${mode} ${a}: has a model`);
  }
});

test('the Antigravity carrier keeps every heading once, and its rules files name paths from the workspace root', () => {
  const headings = (t) => t.split('\n').filter((l) => l.startsWith('## ')).sort();
  for (const mode of Object.keys(AGY)) {
    const b = ok(mode, 'full');
    const { carrier, layer } = AGY[mode](b);
    const rules = readdirSync(path.join(layer, 'rules')).filter((n) => /^geneseed-\d+\.md$/.test(n)).sort();
    const bodies = rules.map((n) => readTextPy(path.join(layer, 'rules', n)));
    // The unsplit carrier is the Claude one for the same footprint: same template, same sections.
    const whole = readTextPy(path.join(ok('claude', 'full').bases.out, 'CLAUDE.md'));
    assert.deepEqual(headings([readTextPy(carrier), ...bodies].join('\n')), headings(whole),
      `--emit ${mode}: a section heading was lost or doubled by the split`);
    if (mode === 'antigravity') {
      // A project's rules files are read from the workspace root: a backticked path climbing out of
      // the repo (`../context.json`) points at nothing. Only link targets, which resolve from the
      // file itself, may start with `../`.
      for (const [i, body] of bodies.entries()) {
        assert.ok(!/`\.\.\//.test(body), `${rules[i]}: a backticked path starts with ../`);
        assert.ok(body.includes('`.agents/'), `${rules[i]}: names no .agents/ path at all`);
      }
      // `.agents/AGENTS.md` sits beside the stores: its prose names them from the workspace root
      // (`.agents/...`), its link targets from the file itself, so no target climbs out or names
      // the layer a second time. The root AGENTS.md belongs to Bob or the user, and is not written.
      const top = readTextPy(carrier);
      assert.ok(top.includes('`.agents/'), 'the carrier names no .agents/ path in its prose');
      assert.ok(!/`\.\.\//.test(top), 'the carrier has a backticked path starting with ../');
      assert.ok(!/\]\((?:\.\.\/|\.agents\/)/.test(top), 'a carrier link target climbs out or repeats .agents/');
      assert.ok(!existsSync(path.join(b.bases.out, 'AGENTS.md')), 'the project emit wrote the root AGENTS.md');
    }
  }
});
