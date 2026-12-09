/**
 * The two Node entry points' own gates — `tests/test_hook_cli_parity.py`.
 *
 * WHY THERE ARE TWO ENTRIES. `bin/geneseed-hook.mjs` carries the four verbs an emitted
 * `settings.json` invokes and is kept minimal because the machine-wide shim execs it on every
 * tool call; `bin/geneseed-cli.mjs` carries the harness subcommands a hook never invokes. The
 * CLI matrix DECLARES which verb each cell exercised. It never could prove that those verbs are
 * the four an emitted settings.json actually invokes — a fifth hook wired in `js/hosts/settings-groups.mjs`
 * would simply have no row, and an absent row reads exactly like a forgotten one; since the
 * corpus was retired nothing replays the cells at all, so the declaration is the only thing the
 * matrix still says. That is load-bearing rather than tidy: the shim is machine-wide
 * (`~/.geneseed/bin/geneseed-hook[.cmd]`, no per-install component) and last-writer-wins.
 *
 * EVERY TABLE HERE IS READ FROM ITS SOURCE OF TRUTH, never listed. `js/hosts/settings-groups.mjs` is parsed
 * for what it wires, the two `VERBS` tables for what they carry, `js/cli-table.json` for what the
 * driver dispatches, and the exported matrices for what is recorded. A copy of any of them in
 * this file would drift alongside whatever it was supposed to catch.
 *
 * THE ONE EXCEPTION IS `NATIVE`, and it is exactly the thing that cannot be derived: the verbs
 * that never had a CPython original and so can never have a recorded cell. See its docblock — it
 * is listed on purpose, and and it is the only copy (the former recorded help corpus that held a sibling is retired).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkExpectations, repoint } from '../helpers/cli_golden.mjs';
import { cellEnv, makeSandbox, strippedEnv } from '../helpers/sandbox.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const read = (...p) => readFileSync(path.join(ROOT, ...p), 'utf8');

/** A named brace block out of a source file, with both ends asserted. */
function block(text, start, end, where) {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `${where} no longer contains ${JSON.stringify(start)}`);
  const rest = text.slice(from);
  const to = rest.indexOf(end);
  assert.ok(to > 0, `${where}'s ${JSON.stringify(start)} block has no ${JSON.stringify(end)}`);
  return rest.slice(0, to);
}

/**
 * The verbs `js/hosts/settings-groups.mjs` actually wires into an emitted settings.json — the contract the
 * hook entry has to satisfy, read out of the emitter.
 */
function wiredHookVerbs() {
  // One emitter for every hook host — Claude's matcher groups and Bob's all come out
  // of `hookGroups`, each baking `${run} <verb>`.
  const src = read('js', 'hosts', 'settings-groups.mjs');
  const body = block(src, 'export function hookGroups', '\n}\n', 'js/hosts/settings-groups.mjs');
  return new Set([...body.matchAll(/\$\{run\}\s+([a-z][a-z-]*)/g)].map((m) => m[1]));
}

/**
 * The verbs an entry point carries, read out of its own `VERBS` table.
 *
 * `:\s*\S` rather than `:\s*\{`: `bin/geneseed-hook.mjs`'s rows are still `name: { fn: … }`
 * objects, but Task 5 flattened `bin/geneseed-cli.mjs`'s to `name: cmdX` directly, so the
 * value is no longer always a brace. Any non-whitespace after the colon still means a real
 * row rather than a bare `name:` with nothing after it on the line.
 */
function verbsOf(rel) {
  const body = block(read(...rel.split('/')), 'const VERBS = {', '\n};', rel);
  const found = new Set([...body.matchAll(/^ {2}'?([a-z][a-z-]*)'?:\s*\S/gm)].map((m) => m[1]));
  assert.ok(found.size > 0, `${rel}'s VERBS table parsed as empty — every claim about it below `
    + 'would be vacuous');
  return found;
}

const HOOK = 'bin/geneseed-hook.mjs';
const CLI = 'bin/geneseed-cli.mjs';

/** Every name the driver's table dispatches — the table is the one source. */
function tableCommands() {
  const t = JSON.parse(read('js', 'cli-table.json'));
  assert.ok(Array.isArray(t.commands) && t.commands.length > 0, 'js/cli-table.json has no commands');
  return new Set(t.commands.map((c) => c.name));
}

const sorted = (s) => [...s].sort();

// ---------------------------------------------------------------------------------------------
// `TheVerbSetIsATable` — when a second instance of a hazard appears, the gate becomes a table
// cross-checked against the source of truth, because a hardcoded single value covers the new one
// with nothing at all.

test('the hook entry carries exactly the verbs the emitter wires', () => {
  const wired = wiredHookVerbs();
  assert.deepEqual(sorted(wired), ['activity', 'context', 'git-gate', 'learn', 'rule-gate', 'tool-gate'],
    'js/hosts/settings-groups.mjs wires a different set of hook commands than this gate was written for — '
    + 'read the new one before deciding what it needs');
  // `learn-worker` is the one verb the entry carries and no settings.json wires: `learn` starts it, detached.
  assert.deepEqual(sorted(verbsOf(HOOK)), sorted([...wired, 'learn-worker']),
    'bin/geneseed-hook.mjs and the emitted settings.json disagree about which verbs are hooks. A '
    + 'wired verb the entry does not carry is a dead hook the day the shim names this file; a '
    + 'verb it carries that nothing wires is unreachable code no cell can reach either.');
});

test('every entry verb is a command the driver table dispatches', () => {
  // WHAT THIS REPLACES, and it is stronger than what it replaces. The reference checked both
  // VERBS tables against `rituals/harness.py`'s argparse subparsers plus its ALIASES, because the
  // shim bakes one entry and a Node-emitted install had to be interchangeable with a
  // Python-emitted one. After the cut there is no Python-emitted install to be interchangeable
  // with, so that comparison genuinely stops meaning anything — but `js/cli-table.json` is the
  // declaration the driver dispatches from, and it outlives the reference.
  //
  // ASSERTED AS A PARTITION WITH NO SLACK IN EITHER DIRECTION: every verb either entry carries is
  // a command, and every command is carried by exactly one entry. The reference could only check
  // one of those two directions, because `harness.py` legitimately answered to names neither Node
  // entry carried. The alias relationship it had to read out of argparse (`upgrade` aliased
  // `update`) is two ordinary rows here, in both the table and the CLI entry.
  const table = tableCommands();
  const hook = verbsOf(HOOK);
  const cli = verbsOf(CLI);
  const union = new Set([...hook, ...cli]);
  assert.deepEqual(sorted(union), sorted(table),
    'the two entry points and js/cli-table.json disagree about the verb set. A verb in the table '
    + 'and in no entry is a command the driver advertises and nothing answers; a verb in an entry '
    + 'and not in the table is one no help text mentions and no doc gate can check.');
});

test('the two entry points carry disjoint verb sets', () => {
  // P5c split the Node side in two where the reference was one program, so a verb now belongs to
  // exactly one of them. A verb in BOTH tables would be two implementations of one command with
  // nothing saying which one a user reaches — the shim bakes the hook entry and a person types
  // the CLI one. It would also hollow out the equality above in the direction that matters: the
  // hook entry could grow `exclude` and stay "equal" to the wired set only by the CLI entry
  // dropping it.
  const both = sorted(new Set([...verbsOf(HOOK)].filter((v) => verbsOf(CLI).has(v))));
  assert.deepEqual(both, [], `${both} is carried by BOTH Node entry points`);
});

// ---------------------------------------------------------------------------------------------
// THE RECORDED MATRIX, as the two exported halves.
//
// The reference read `harness_golden.cells()` and called `_link_cells_win()` / `_link_cells_posix()`
// directly. Both die at the cut; what replaces them is already in the tree, and is in one respect
// better: `tests/helpers/matrix/cli.{win32,posix}.json` are the two arms ALREADY EVALUATED, one on
// each operating system, so "call both arms from one host" is a file read rather than a function
// call that has to be platform-honest.

function matrix(plat) {
  const doc = JSON.parse(read('tests', 'helpers', 'matrix', `cli.${plat}.json`));
  assert.equal(doc.platform, plat, `cli.${plat}.json declares platform ${doc.platform}`);
  assert.ok(doc.cells.length > 100, `cli.${plat}.json holds ${doc.cells.length} cells`);
  return doc;
}

const HERE = process.platform === 'win32' ? 'win32' : 'posix';
const OTHER = HERE === 'win32' ? 'posix' : 'win32';

/**
 * ⚠ THE VERBS NO CELL CAN EVER COVER — the second instance of the hazard the former recorded help corpus
 * named first, under the same name and for the same reason.
 *
 * A cell is a COMPARISON of two implementations. `catalog`, `mcp` and `memory` reached the product
 * through the web console and never had a subcommand, so `rituals/harness.py` has nothing to be
 * compared against and never will: the recorder is being deleted, and adding a subparser so a
 * corpus could be recorded would author the expected value in Python and record it back — a copy
 * of a value under test wearing a corpus's clothes.
 *
 * So the equality below becomes TWO NAMED POPULATIONS rather than a weakened one. Listing the
 * native population by name is what keeps this a gate: an unnamed verb with no cells falls into
 * neither population and fails loudly, where a `covered ⊆ carried` containment would have let it
 * through ungated. What they are held to instead lives in `tests/unit/text_layout.test.mjs` (help layout)
 * and in the absolute gates of their own units — nothing here claims to gate their behaviour.
 * `loop` joined the original three later, under the same rule below rather than a new one: it
 * is a state machine with no Python original, so it has no cell to be compared against either.
 *
 * ⚠ THE EXEMPTION APPLIES TO BOTH ENTRY POINTS, AND IT DID NOT USED TO. The hook half of the
 * equality below was a bare `covered.hook === verbsOf(HOOK)` with no exemption at all, which was
 * right while the recorder existed and became a DEAD END on 2026-08-17 when it did not: a fifth
 * hook verb would fail here with no green path, because the corpus cannot be re-made and the
 * failure message correctly forbids deleting cells to pass. The reason the three named above have
 * no cell — *the reference had nothing to compare against* — is exactly the reason a verb that
 * POSTDATES the reference has none, so it is the same exemption and not a second one. Widening
 * it is what keeps this file a gate rather than a wall; `docs/declined.md` carries the argument.
 *
 * The list may only grow. It stays a NAMED list with a two-way equality — the reverse check
 * below refuses an exemption for a verb neither entry point carries — so the next new verb still
 * has to be written down deliberately rather than slipping through a containment.
 */
// `tool-gate` is the hook side's one native verb: born for a matcherless host after the
// reference was gone, so no cell was ever recorded for it. Its absolute gate is tests/unit/hook_gates.test.mjs.
// `scorecard` is a port of a third-party Python tool, not of a Geneseed subparser; its absolute
// gate — parity with that tool, written out — is tests/unit/scorecard.test.mjs.
// `activity` is the second native hook verb, born for the activity view (UserPromptSubmit and
// SessionEnd) long after the reference: its absolute gate is tests/unit/activity_writer.test.mjs.
// `factory` is the loop engine one level up, with no Python original either: its absolute gate
// is tests/unit/factory_cli.test.mjs.
// `profile` saves an install profile from an install, or applies one globally or to a project,
// born with `setup --profile`: its absolute gates are tests/unit/profiles.test.mjs (save) and
// tests/unit/profile_apply.test.mjs (apply), the second with real builds in a sandboxed child.
// `learn-worker` is native too: the detached distil `learn` starts on PreCompact/SessionEnd (ADR 0002's second
// spawn), born with the learn model setting; its absolute gates are tests/unit/learn_worker.test.mjs.
const NATIVE = ['activity', 'backup', 'catalog', 'cost', 'export', 'factory', 'gates', 'learn-worker', 'loop', 'mcp', 'memory', 'profile', 'restore', 'scorecard', 'tool-gate'];

test('the matrix covers every verb each entry claims', () => {
  // PER BINARY, and that is the shape P5c forced. A cell declares which entry answers it, so the
  // partition has two sides and each is checked against the table it belongs to. Collapsing them
  // — asserting only that the union matches — would let a cell be filed under the wrong binary
  // and still pass.
  const covered = { hook: new Set(), cli: new Set() };
  for (const c of matrix(HERE).cells) covered[c.bin ?? 'hook'].add(c.id.split('/')[0]);
  const hook = verbsOf(HOOK);
  assert.deepEqual(sorted(covered.hook), sorted([...hook].filter((v) => !NATIVE.includes(v))),
    'the recorded hook cells and the hook entry point\'s verbs have diverged. If the verb is NEW '
    + 'there is no reference to record a cell against and never will be — name it in NATIVE and '
    + 'gate it absolutely. Do NOT delete cells to make this pass: the corpus can never be re-made');
  // THE RECORDED HALF, still an equality with no slack: every CLI verb that is not named native
  // must have cells, and every recorded verb must still be carried. A new verb that nobody adds
  // to `NATIVE` lands on the left of this and fails — which is the whole point of naming them.
  const cli = verbsOf(CLI);
  assert.deepEqual(sorted(covered.cli), sorted([...cli].filter((v) => !NATIVE.includes(v))),
    'the recorded cli cells and bin/geneseed-cli.mjs\'s verbs have diverged. If the verb is NEW '
    + 'and Node-native there is no reference to record a cell against — name it in NATIVE and '
    + 'gate it absolutely. Do NOT delete cells to make this pass: the corpus can never be re-made');
  // …and the other direction, so the list cannot rot into prose: a name in `NATIVE` that no entry
  // point carries is an exemption for a verb that no longer exists, silently excusing whatever
  // takes its place.
  assert.deepEqual(NATIVE.filter((v) => !hook.has(v) && !cli.has(v)), [],
    'NATIVE names a verb NEITHER Node entry point carries — an exemption with nothing behind it');
});

test('every cell declares a binary that exists', () => {
  // A typo'd `bin` used to send a cell to the REFERENCE on both sides, which always passes. With
  // the replayer gone nothing dispatches on this column any more, but it is the column the verb
  // partition below reads the cells through, and a cell filed under a binary that does not exist
  // is one neither side of that partition can account for.
  for (const plat of ['win32', 'posix']) {
    const bad = sorted(new Set(matrix(plat).cells
      .filter((c) => !['hook', 'cli'].includes(c.bin ?? 'hook')).map((c) => c.id)));
    assert.deepEqual(bad, [], `cli.${plat}.json has cells with an unknown bin: ${bad}`);
  }
});

// ---------------------------------------------------------------------------------------------
// `ThePlatformDeclaredCellsAreDeclared` — and the hole it closes has a ten-phase history.
//
// The `link` group returned nothing at all on any non-Windows host, and from Windows — the only
// machine that ever ran the harnesses — an empty group is indistinguishable from a group that was
// written and passes. Nothing failed; `docs/limits.md` row 5 said so in prose, and prose is
// not a gate. A gate that fires on the OTHER platform is not a gate the developer ever sees.
//
// THREE OF THE FIVE USED TO LIVE IN THE REPLAYER. `tests/cli_golden.mjs`'s
// `platformDeclarationProblems` asserted, on every replay and on both operating systems in CI,
// that every id declared for this platform is built, every id declared for the other is absent,
// and neither half is empty — but it deliberately loaded ONE file, so the two directions that
// need both halves were written here. The replayer went with the corpus, and those three claims
// did not have to move: they are the one-file shadow of what the two tests below already assert
// over BOTH exported halves at once. `the declaration is exactly the union of the two recorded
// halves` derives the platform-only set from the symmetric difference and demands equality with
// the declared table, which subsumes present-here and absent-there in both directions at the same
// time; `the declaration is not empty in either direction` is the emptiness half verbatim. What
// is genuinely gone is that they ran per-replay against the cells a host actually built, which is
// a claim about a replay and there is no replay.

test('the declaration is exactly the union of the two recorded halves', () => {
  // THE DIRECTION THAT ACTUALLY STOPS DRIFT, and the only one checkable from a single host.
  // Without it, adding a cell to the arm the developer is not on is invisible: the replayer's
  // three checks only ever compare the table against the half this host builds, so a Windows
  // session can add a POSIX cell, forget the table, and see green.
  const win = matrix('win32');
  const posix = matrix('posix');
  assert.deepEqual(win.platform_only, posix.platform_only,
    'the two exported halves carry different platform_only tables, so the union depends on which '
    + 'one a reader happens to open');
  const wid = new Set(win.cells.map((c) => c.id));
  const pid = new Set(posix.cells.map((c) => c.id));
  const built = {};
  for (const id of wid) if (!pid.has(id)) built[id] = 'win32';
  for (const id of pid) if (!wid.has(id)) built[id] = 'posix';
  assert.deepEqual(built, win.platform_only,
    'platform_only and the two recorded halves disagree — every cell one platform can run and the '
    + 'other cannot has to be in the table, under the platform that runs it');
  // A cell present in both halves is shared and must NOT be in the table; the check above already
  // rejects that, but only because `built` is derived from the difference. This says the halves
  // really do share most of their cells, so the derivation had something to subtract.
  assert.ok([...wid].filter((id) => pid.has(id)).length > 100,
    'the two halves share almost no cells, so they are not two arms of one matrix');
});

test('the declaration is not empty in either direction', () => {
  // The positive control. An empty table satisfies every test above it, and an empty table is
  // exactly the state this mechanism exists to make impossible.
  const byPlatform = {};
  for (const [id, plat] of Object.entries(matrix(HERE).platform_only)) {
    (byPlatform[plat] ??= []).push(id);
  }
  assert.deepEqual(sorted(new Set(Object.keys(byPlatform))), ['posix', 'win32'],
    'platform_only must name both halves — a table with one side is a declaration that one '
    + 'operating system has no cells of its own');
  for (const [plat, ids] of Object.entries(byPlatform)) {
    assert.ok(ids.length > 0, `the ${plat} half is empty`);
  }
  assert.ok(byPlatform[OTHER].length > 0,
    `this ${HERE} host claims to run every cell there is, which would mean the two link arms had `
    + 'become one program');
});

test('the verb-coverage gate is satisfied by both halves, not just this one', () => {
  // `the matrix covers every verb each entry claims` reads the verb before the `/`, so a platform
  // whose half covered only `link` would leave `unlink` uncovered — on that platform only, where
  // nobody is looking. Checked here for the union, from anywhere.
  const table = matrix(HERE).platform_only;
  for (const plat of ['win32', 'posix']) {
    const verbs = new Set(Object.entries(table).filter(([, p]) => p === plat)
      .map(([id]) => id.split('/')[0]));
    assert.deepEqual(sorted(verbs), ['link', 'unlink'],
      `the ${plat} half of the platform table covers ${sorted(verbs)}`);
  }
});

// ---------------------------------------------------------------------------------------------
// `TheAcceptanceHarnessIsNotVacuous` — the harness is code, its expectations are code, and five
// consecutive phases of this port ended with the gate's own body as the defect.
//
// The subject moved from `tests/harness_golden.py` to the replayer and its helper: the cells are
// the exported matrices, the vacuity checker is `checkExpectations`. The replayer has since been
// retired with the corpus, taking the two narrowing-flag claims with it (see the note above the
// allow-list). What is left is what never depended on a replay at all — the matrices are read as
// DATA and the checker is called directly — so every claim below is about a file and a function
// that are both still in the tree.

const EXPECT_KINDS = ['expect', 'expect_absent', 'expect_re', 'expect_silent', 'expect_files',
  'expect_absent_files'];

test('every cell states what the port must do', () => {
  // A cell with no absolute assertion is replayed and nothing more — and these verbs are SILENT
  // on almost every path by design, so a port that stopped working would still match a recorded
  // snapshot of it doing nothing.
  for (const plat of ['win32', 'posix']) {
    const naked = matrix(plat).cells
      .filter((c) => !EXPECT_KINDS.some((k) => (Array.isArray(c[k]) ? c[k].length : c[k])))
      .map((c) => c.id);
    assert.deepEqual(naked, [], `cli.${plat}.json holds cells with no expectation at all: ${naked}`);
  }
  // Second instance of this list, so it stops being prose: the checker must READ every kind the
  // cells are allowed to declare. A kind added to the matrix and forgotten in `checkExpectations`
  // would be a silently ignored assertion.
  const helper = read('tests', 'helpers', 'cli_golden.mjs');
  const checker = block(helper, 'export function checkExpectations', '\n}\n',
    'tests/helpers/cli_golden.mjs');
  for (const kind of EXPECT_KINDS) {
    // `cell.<kind>` with a word boundary, not a bare substring: `expect` is a prefix of four of
    // the other five, so `includes('expect')` is satisfied by a checker that reads only
    // `expect_absent` — which is the same class of false green this list exists to prevent.
    assert.match(checker, new RegExp(`cell\\.${kind}\\b`),
      `cells may declare ${kind} but the vacuity checker never reads it`);
  }
});

test('no cell hardcodes a source fingerprint', () => {
  // `sourceFingerprint` hashes the whole source tree, so it changes with every commit. A cell may
  // COMPARE it — both sides compute it from the same tree at the same instant — but a cell that
  // NAMES one is green until the next commit and then reports a port regression that is nothing
  // of the kind. The seeded stamps are 12 hex digits by design, so this refuses any other run of
  // twelve the harness did not itself write.
  const seeded = new Set(['deadbeef1234', '0123456789ab']);
  let scanned = 0;
  for (const plat of ['win32', 'posix']) {
    for (const c of matrix(plat).cells) {
      for (const field of ['expect', 'expect_absent', 'expect_re']) {
        for (const s of c[field] ?? []) {
          scanned += 1;
          const bad = [...new Set(s.match(/\b[0-9a-f]{12}\b/g) ?? [])]
            .filter((h) => !seeded.has(h));
          assert.deepEqual(bad, [],
            `${c.id} names ${bad}, which looks like a live source fingerprint`);
        }
      }
    }
  }
  assert.ok(scanned > 500, `only ${scanned} expectation strings were scanned`);
});

test('cell ids are unique within each half', () => {
  for (const plat of ['win32', 'posix']) {
    const ids = matrix(plat).cells.map((c) => c.id);
    assert.equal(ids.length, new Set(ids).size,
      `two cells in cli.${plat}.json share an id, so one of them is invisible in the report`);
  }
});

test('the vacuity check reports each kind of broken expectation', () => {
  // THE CHECKER IS THE GATE'S GATE and nothing else watches it. Deleting the `expect` loop leaves
  // the whole matrix green: every cell still replays, every replay still matches, and the one
  // thing that would have noticed a cell no longer exercising what it names is gone. Declaring an
  // expectation and RUNNING it are two properties, and the test above only covers the first.
  const snap = new Map([
    ['<stdout>', Buffer.from('hello world')], ['<stderr>', Buffer.alloc(0)],
    ['<exit>', Buffer.from('0')], ['made/it.md', Buffer.alloc(0)],
    ['<dirs>', Buffer.from('made\nmade/husk')],
  ]);
  assert.deepEqual(checkExpectations({
    expect: ['hello'], expect_absent: ['goodbye'], expect_re: ['hello \\w+'],
    expect_files: ['made/it.md'], expect_absent_files: ['made/gone.md', 'made/gone'],
  }, snap), [], 'a cell whose every expectation holds was reported as broken');
  for (const [kind, cell] of [
    ['expect', { expect: ['absent phrase'] }],
    ['expect_absent', { expect_absent: ['hello'] }],
    ['expect_re', { expect_re: ['hello \\d+ world'] }],
    ['expect_silent', { expect_silent: true }],
    ['expect_files', { expect_files: ['never/written.md'] }],
    // Both halves of the sixth kind: a surviving FILE and a surviving DIRECTORY. The second is
    // what the `<dirs>` column exists for — reading only the file map, an empty husk is invisible.
    ['expect_absent_files/file', { expect_absent_files: ['made/it.md'] }],
    ['expect_absent_files/dir', { expect_absent_files: ['made/husk'] }],
  ]) {
    assert.ok(checkExpectations(cell, snap).length > 0,
      `${kind} was violated and the checker said nothing`);
  }
  // And the column the directory half depends on must be REQUIRED. Without this, a fixture that
  // stopped recording directories leaves every husk assertion passing on an empty set — the cells
  // stay green and observe half of what they claim.
  for (const [label, dirs] of [['missing', null], ['empty', ''], ['blank', '   \n']]) {
    const broken = new Map(snap);
    broken.delete('<dirs>');
    if (dirs !== null) broken.set('<dirs>', Buffer.from(dirs));
    assert.ok(checkExpectations({ expect_absent_files: ['made/husk'] }, broken).length > 0,
      `a ${label} <dirs> column let a directory assertion pass unexamined`);
  }
});

// TWO TESTS RETIRED HERE WITH THE REPLAYER THEY WERE ABOUT, and the criterion was the SUBJECT,
// never redness. `both candidate binaries always resolve to a real script` asserted `parseArgs` +
// `resolveCli`, and `--only narrows the matrix, and an empty selection is refused` asserted
// `selectCells` plus the replayer's own empty-selection exit path. All three symbols were exported
// by `tests/cli_golden.mjs`; there is no replayer left to resolve a binary or refuse a selection,
// and neither claim has a subject to be made about anything that still runs. The one incidental
// property the first of them also happened to observe — that both `bin/*.mjs` entry points are
// real files — outlives it in `tests/unit/package_manifest.test.mjs`'s `each bin target exists and
// is a node script`, which reads the same two paths out of package.json's `bin` map and demands
// the shebang as well, and in every dynamic run below, each of which spawns one of them by
// absolute path and asserts an exit code a missing script could not produce.

// ---------------------------------------------------------------------------------------------
// THE PASSTHROUGH REFUTATIONS — `TheHookEntryIsNotAPassthrough` (3) and
// `TheHarnessCliIsNotAPassthrough` (6).
//
// A shell around `python rituals/harness.py` would pass every recorded cell perfectly, because it
// would BE the reference. So the refutation is two-sided and neither side is enough alone: a
// STATIC allow-list of what may start a process, and DYNAMIC runs of the verbs that must never
// start one with every Python stripped from PATH. Static alone cannot see an absolute-path
// `spawn('C:/Python313/python.exe')`; dynamic alone cannot see a spawn on a path no test reaches.
//
// EVERY MODULE ALLOWED TO START A PROCESS, with the exact thing it may start. The criterion for a
// row is NOT "this verb spawns" — `build` spawns on the reference and is refused here — it is that
// there is no in-process equivalent AND the spawned thing is not this program. `node --check`
// compiles ESM in a way `vm.Script` cannot; `java -version` asks a foreign toolchain a question
// about itself. `js/web/jobs.mjs` breaks the second half on purpose and its argument is isolation:
// the reference's daemon is THREADED and this one is not, so an in-process job would block the
// event loop that serves the progress poll watching it.
//
// ⚠ THE REFERENCE'S `entry` COLUMN IS DROPPED, MEASURED RATHER THAN ASSUMED. It existed to say
// which entry point's walk should expect a row, and all seven rows say `cli` — so the filter
// selected every row and filtered nothing, which is a partition with one side and the exact defect
// this file catches in three other places. Dropping it changes no assertion: the CLI walk already
// compared against all seven. The hook entry's own single spawn is gated by name below.
//
// ⚠ THE HOOK MODULE'S ROW IS GONE, AND THAT IS THE POINT. The hook module (since split into `js/hosts/hooks-*.mjs`) sat here because
// the CLI reached it — `js/web/api.mjs`, `js/web/actions.mjs`, `js/maintain/memory.mjs` and
// `js/loop/catalog.mjs` imported it for `frontmatter`/`memoryDropIndex` alone — not because the
// CLI ever spawned the model. Those helpers now live in `js/hosts/memory-files.mjs`, which does
// not spawn, and `learn`'s spawn lives in `js/hosts/hooks-learn.mjs`, which the CLI cannot reach;
// the equality below is what says so.
const ALLOWED_SPAWNS = {
  'inspect/checks-authoring.mjs': {
    binding: '{ spawnSync }',
    calls: 1,
    what: '`node --check <plugin>`',
    literals: ["spawnSync(node, ['--check', js]", "const node = which('node');"],
  },
  // ADDED 2026-10-17 (#290, `doctor --probe`): the one row that runs INSTALLED code rather than
  // the checkout's, which is why it is opt-in. Pinned to its three shells and to the shape
  // check: it runs a recorded gate command carrying `geneseed-hook`, never any other string.
  'inspect/checks-probe.mjs': {
    binding: '{ spawnSync }',
    calls: 1,
    what: '`sh -c` / Git Bash `-c` / `powershell -NoProfile -NonInteractive -Command` / '
      + '`cmd /d /s /c` over an install\'s own recorded gate command',
    literals: ['const r = spawnSync(shell.exe, shell.argv, {',
      "argv: ['-NoProfile', '-NonInteractive', '-Command', cmd]",
      "argv: ['-c', cmd]",
      "argv: ['/d', '/s', '/c', `\"${cmd}\"`]",
      'return command.includes(` ${verb} --root`) && command.includes(SHIM_MARK);',
      'if (!isOurGate(handler.command, verb)) {'],
  },
  'maintain/setup.mjs': {
    binding: '{ spawnSync }',
    calls: 1,
    what: '`java -version`',
    literals: ["spawnSync(java, ['-version']", "const java = which('java');"],
  },
  'hosts/link.mjs': {
    binding: '{ spawnSync }',
    calls: 1,
    what: '`powershell -NoProfile -Command <script>` — the persistent USER Path',
    literals: ["const r = spawnSync(ps,", "const ps = which('powershell');",
      "['-NoProfile', '-Command', winUserPathScript(action, directory)],"],
  },
  'maintain/update.mjs': {
    binding: '{ spawn, spawnSync }',
    calls: 6,
    spawnCalls: 1,
    what: '`git …` (the update transport), `taskkill /T` (a timed-out fetch\'s tree), and '
      + '`node bin/geneseed-{cli,}.mjs` re-executed over the PULLED source',
    literals: ["const exe = which('git');",
      "spawnSync(taskkill, ['/F', '/T', '/PID', String(child.pid)],", "const taskkill = which('taskkill');",
      "[path.join(String(cand), 'bin', 'geneseed-cli.mjs'), 'doctor', '--all', '--no-bundle'],",
      "[path.join(String(here), 'bin', 'build-driver.mjs'), ...buildArgs],",
      "[path.join(String(here), 'bin', 'geneseed-cli.mjs'), 'rebuild-all'],",
      "const r = spawnSync(argv[0], argv.slice(1), { stdio: 'inherit', ...NO_WINDOW });",
      'child = spawn(exe, args, {'],
  },
  // SPLIT FROM ONE ROW WHEN `web/server.mjs` WAS SPLIT, and the split made both halves
  // stricter: the union row allowed `{ spawn, spawnSync }` in one file, so either call could
  // have appeared beside the other. Now the daemon cannot reach `spawnSync` and the server
  // cannot reach `spawn`, and the binding assertion is what enforces it.
  'web/daemon.mjs': {
    binding: '{ spawn }',
    calls: 0,
    spawnCalls: 2,
    // AMENDED 2026-10-25: Reveal opens a folder with `explorer.exe <dir>` by absolute path, never
    // through `cmd start`, which expands a `%VAR%` in the path. Same call site, so the count holds.
    what: '`node bin/geneseed-cli.mjs web --daemon-internal …` (the detached daemon) and the '
      + "desktop's URL / folder opener",
    literals: ["const cmd = [process.execPath, join(ROOT, 'bin', 'geneseed-cli.mjs'), 'web',",
      "detached: true, windowsHide: true, stdio: ['ignore', out, out],",
      "return [process.env.COMSPEC || 'cmd.exe', ['/d', '/s', '/c', `start \"\" \"${target}\"`],",
      "if (folder) return [join(process.env.SystemRoot || 'C:\\\\Windows', 'explorer.exe'), [target], {}];",
      'const [file, args, extra] = openerCommand(url, folder);',
      "return process.platform === 'darwin' ? ['open', [target], {}] : ['xdg-open', [target], {}];"],
  },
  'web/server.mjs': {
    binding: '{ spawnSync }',
    calls: 1,
    spawnCalls: 0,
    what: '`npm install` / `npm run build`, and only when `web/dist` is missing',
    literals: ["const plan = buildPlan(dist, webDir, which('npm'), Boolean(process.stdin.isTTY));",
      'const r = spawnSync(win ? `"${npm}"` : npm, step, {'],
  },
  'web/jobs.mjs': {
    binding: '{ spawn, spawnSync }',
    calls: 1,
    spawnCalls: 1,
    // AMENDED 2026-10-23: the Update button on a global npm install runs `npm install -g
    // geneseed@latest` and then the new package's `rebuild-all` (`npmUpdateCommands`), through the
    // same call site. `npm` is `which('npm')`, and `npm.cmd` on Windows needs the shell — an
    // opt-in only that job sets (`winShell`), so body-derived argvs never reach cmd.exe.
    what: '`node bin/geneseed-cli.mjs <verb>` (the job), `npm install -g geneseed@latest` + '
      + '`node bin/geneseed-cli.mjs rebuild-all` (the npm update) and `taskkill /T` (its cancel)',
    literals: ["spawnSync(taskkill, ['/T', '/F', '/PID', String(child.pid)]", "const taskkill = which('taskkill');",
      'const NODE = () => process.execPath;',
      "const CLI = () => path.join(ROOT, 'bin', 'geneseed-cli.mjs');",
      "const GEN = () => path.join(ROOT, 'bin', 'build-driver.mjs');",
      "[npm, 'install', '-g', 'geneseed@latest'],",
      "[NODE(), CLI(), 'rebuild-all'],",
      "npm = () => which('npm')",
      'const shell = winShell && process.platform === \'win32\'',
      'p = spawn(shell ? `"${cmd[0]}"` : cmd[0], cmd.slice(1), {'],
  },
  // ADDED 2026-10-23: how this copy was installed, so the Update button runs the route that can
  // update it. Read-only — `npm root -g` prints a folder — and only when the package sits in a
  // `node_modules`, so a clone never spawns it.
  'web/update-check.mjs': {
    binding: '{ spawnSync }',
    calls: 1,
    spawnCalls: 0,
    what: '`npm root -g`',
    literals: ["const r = spawnSync(win ? `\"${npm}\"` : npm, ['root', '-g'], {",
      "const npm = which('npm');"],
  },
  // ADDED 2026-08-27: `/api/pick-folder`'s native dialog, a user override of the permanent
  // decline the port's `DECLINED_POST` set used to record (retired since; see git history).
  // ONE call site, reused for both platform branches, which is why `spawnCalls` is 1 rather
  // than 2 — `runPicker` is the only place `spawn(` appears in this file.
  'web/actions.mjs': {
    binding: '{ spawn }',
    calls: 0,
    spawnCalls: 1,
    what: '`powershell -NoProfile -STA -Command <script>` (Windows, `FolderBrowserDialog`) or '
      + '`osascript -e <script>` (macOS, `choose folder`, ported verbatim from the deleted '
      + 'Python) — never both, and never anything built from the request: the endpoint takes '
      + 'no client input at all',
    literals: ["return runPicker(powershell, ['-NoProfile', '-STA', '-Command', PICK_SCRIPT_WIN], done,", "const powershell = which('powershell');",
      "return runPicker('osascript', ['-e', PICK_SCRIPT_MAC], done, (code, out, err) => {",
      'child = spawn(cmd, args, { ...NO_WINDOW });'],
  },
};

/**
 * Every module a file reaches through relative imports, transitively, including itself.
 *
 * BOTH SPELLINGS, since the CLI entry went lazy: `bin/geneseed-cli.mjs`'s verb table now
 * reaches its command modules through `import('../js/…')` thunks, and a walk that only
 * followed `from '…'` would see almost nothing of the CLI's graph — the ALLOWED_SPAWNS
 * equality below would then be comparing an empty set against a real allow-list, which
 * fails loudly today but would fail SILENTLY the day the list is emptied. A dynamic
 * import is still a reachable module; laziness changes when it loads, not whether the
 * ban applies to it.
 */
function importClosure(entry) {
  const seen = new Set();
  const queue = [entry];
  while (queue.length) {
    const f = queue.pop();
    if (seen.has(f) || !existsSync(f) || !statSync(f).isFile()) continue;
    seen.add(f);
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(/from\s+'(\.[^']+)'|import\(\s*'(\.[^']+)'\s*\)/g)) {
      queue.push(path.resolve(path.dirname(f), m[1] ?? m[2]));
    }
  }
  return seen;
}

const importsChildProcess = (text) => /^\s*import\s.*'node:child_process'/m.test(text);

test('the generator driver still reaches no child-process module', () => {
  // `bin/build-driver.mjs` is banned from spawning AT ALL, and a source grep on the driver alone
  // cannot see an import one module deep: a single `import` of `js/hosts/hooks-learn.mjs` would put
  // child_process in the driver's process with its own source still clean. So the walk is
  // transitive, which is the same assertion one level out.
  const closure = importClosure(path.join(ROOT, 'bin', 'build-driver.mjs'));
  assert.ok(closure.size > 1, 'the import walk found no modules, so it proves nothing');
  for (const f of closure) {
    const text = readFileSync(f, 'utf8');
    for (const banned of ['node:child_process', "'child_process'", '"child_process"']) {
      assert.ok(!text.includes(banned),
        `bin/build-driver.mjs reaches ${banned} through ${path.relative(ROOT, f)} — the Node `
        + 'generator must not be able to spawn an interpreter');
    }
  }
});

test('the fold reaches neither js/maintain nor js/web', () => {
  // C20. The driver ban above sees these two only while the module reached also spawns, and the
  // fold runs inside every global emit, so the boundary is asserted by path.
  const closure = [...importClosure(path.join(ROOT, 'js', 'build', 'fold.mjs'))]
    .map((f) => path.relative(ROOT, f).split(path.sep).join('/'));
  assert.ok(closure.length > 1, 'the import walk found no modules, so it proves nothing');
  assert.deepEqual(closure.filter((f) => /^js\/(maintain|web)\//.test(f)), []);
});

test('the spawns in the hook entry are the model CLI and its one detached worker', () => {
  // STATIC, and narrower than the driver's ban because it has to be: `learn` genuinely spawns —
  // `$GENESEED_LLM` is the whole verb — so "imports no child-process module" is not the property.
  // The property is that there is exactly ONE spawn site and it is the model CLI, which is what
  // makes the dynamic half below meaningful: an absolute-path `spawn('C:/Python313/python.exe')`
  // never consults PATH and so would never notice that PATH lost anything.
  const text = read('js', 'hosts', 'hooks-learn.mjs');
  // THE IMPORT, not a scan for call sites. A `\bexec\s*\(` scan matches every `SOME_RE.exec(...)`
  // in the file — it fired on three of them — and would still miss `cp.exec()` behind a namespace
  // import. Naming the one binding that may be imported closes both.
  const imports = [...text.matchAll(/import\s+(.+?)\s+from\s+'node:child_process'/g)]
    .map((m) => m[1]);
  // ADR 0002, amended 2026-11-18: TWO bindings and two call sites. `spawnSync` runs the model CLI (and its
  // `--help` probe, through the same call); `spawn` starts the detached worker, in ONE fixed shape below.
  assert.deepEqual(imports, ['{ spawn, spawnSync }'],
    `js/hosts/hooks-learn.mjs imports ${imports} from child_process; exactly spawn and spawnSync are allowed`);
  assert.equal((text.match(/(?<![.\w])spawnSync\s*\(/g) ?? []).length, 1,
    'js/hosts/hooks-learn.mjs has more than one spawnSync call site');
  // F5: the one model spawn may run a Windows `.cmd` shim, and only as `cmd.exe /d /s /c "<quoted words>"` with the
  // prompt on stdin (`spawnPlan`; tests/unit/learn_cmd_shim.test.mjs states the rows). Never a shell option.
  assert.ok(!/shell\s*:\s*true/.test(text), 'js/hosts/hooks-learn.mjs asks spawnSync for a shell');
  assert.equal((text.match(/windowsVerbatimArguments/g) ?? []).length, 1, 'the verbatim flag is set from the plan alone');
  assert.ok(text.includes("args: ['/d', '/s', '/c',"), 'the cmd.exe form is no longer /d /s /c');
  const detached = [...text.matchAll(/(?<![.\w])spawn\s*\(/g)];
  assert.equal(detached.length, 1, 'js/hosts/hooks-learn.mjs has more than one spawn call site');
  // The exact shape, whitespace folded: this node, this checkout's hook entry, the one verb, the job's path,
  // detached with no window and no stdio. A wider call (a shell, another verb, inherited stdio) is a new row.
  const call = text.slice(detached[0].index).split(');')[0].replace(/\s+/g, ' ');
  assert.equal(call, "spawn(process.execPath, [path.join(ROOT, 'bin', 'geneseed-hook.mjs'), 'learn-worker', jobFile], "
    + "{ detached: true, windowsHide: true, stdio: 'ignore' }",
  'the detached worker spawn is no longer the one shape ADR 0002 allows');
  assert.ok(text.includes('const argv = splitWords(llm);'),
    'the one spawn no longer takes its command from $GENESEED_LLM');
  // The entry point must not spawn either — and again the check is the IMPORT, not the word: a
  // scan for the string fired on the module docblock, which explains at length why the DRIVER may
  // not have one.
  assert.ok(!importsChildProcess(read(...HOOK.split('/'))),
    `${HOOK} imports child_process; only js/hosts/hooks-learn.mjs's model CLI may`);
  // TRANSITIVE, because the verbs are dynamic imports one module deep: the per-file checks above
  // would not notice a gate or `context` module growing a spawn of its own. The walk follows the
  // entry's literal `import('…')` specifiers, so this is every module any hook verb can load.
  //
  // ONE OTHER SPAWNER, WITH A WRITTEN REASON (user decision, 2026-10-17): `js/hosts/loss.mjs`,
  // Law IV calibrated to real loss. Whether a tree is dirty, which files are untracked and
  // whether a branch's commits live elsewhere cannot be read off disk at a sane cost, so `git`
  // answers — but only after `LOSS_CANDIDATE_RE` matched a destructive-looking form, never on an
  // ordinary tool call. Pinned below the same way as learn's: one binding, one call site,
  // `shell: false`, and the prefilter guarding the call in `hooks-git.mjs`.
  const spawners = [...importClosure(path.join(ROOT, ...HOOK.split('/')))]
    .filter((f) => importsChildProcess(readFileSync(f, 'utf8')))
    .map((f) => path.relative(ROOT, f).replaceAll('\\', '/'))
    .sort();
  //
  // A THIRD, WITH A WRITTEN REASON (user decision, 2026-12-01): `js/hosts/risk-card.mjs`, direct
  // mode's re-score. It needs the diff since the card's base, which only git can give. It runs on
  // Stop alone, inside `learn` (never a gate's module), and only once a risk card exists. Pinned
  // like loss.mjs: one binding, one call site running git with `shell: false`, imported by learn.
  assert.deepEqual(spawners, ['js/hosts/hooks-learn.mjs', 'js/hosts/loss.mjs', 'js/hosts/risk-card.mjs'],
    'a hook verb other than learn, the Law IV state read and the risk re-score reaches child_process — the gates run on every tool call');
  const risk = read('js', 'hosts', 'risk-card.mjs');
  assert.deepEqual([...risk.matchAll(/import\s+(.+?)\s+from\s+'node:child_process'/g)].map((m) => m[1]),
    ['{ spawnSync }'], 'js/hosts/risk-card.mjs may import exactly one child_process binding');
  assert.equal((risk.match(/(?<![.\w])spawnSync\s*\(/g) ?? []).length, 1,
    'js/hosts/risk-card.mjs has more than one spawnSync call site');
  assert.match(risk, /spawnSync\('git', \[[^\]]*\], \{[^}]*shell: false/,
    'the risk re-score must run git itself, never through a shell');
  const importers = [...importClosure(path.join(ROOT, ...HOOK.split('/')))]
    .filter((f) => /from '\.\/risk-card\.mjs'/.test(readFileSync(f, 'utf8')))
    .map((f) => path.relative(ROOT, f).replaceAll('\\', '/'));
  assert.deepEqual(importers, ['js/hosts/hooks-learn.mjs'], 'the risk re-score must be reached from learn alone');
  const loss = read('js', 'hosts', 'loss.mjs');
  assert.deepEqual([...loss.matchAll(/import\s+(.+?)\s+from\s+'node:child_process'/g)].map((m) => m[1]),
    ['{ spawnSync }'], 'js/hosts/loss.mjs may import exactly one child_process binding');
  assert.equal((loss.match(/(?<![.\w])spawnSync\s*\(/g) ?? []).length, 1,
    'js/hosts/loss.mjs has more than one spawnSync call site');
  assert.match(loss, /spawnSync\('git', \[[^\]]*\], \{[^}]*shell: false/,
    'the Law IV spawn must run git itself, never through a shell');
  // The `--no-deletion-gate` switch may sit in FRONT of the prefilter (a conjunct that can only
  // skip the spawn), never replace it.
  assert.match(read('js', 'hosts', 'hooks-git.mjs'), /if \((?:!args\.noDeletionGate && )?LOSS_CANDIDATE_RE\.test\(command\)\) \{\s*(?:\/\/[^\n]*\s*)*const loss = lossReason\(/,
    'hooks-git.mjs must reach lossReason (and its spawn) only behind the LOSS_CANDIDATE_RE prefilter');
});

// THE TAP (js/hosts/hook-tap.mjs) is the one hook-path module no verb needs. THE RULE: the
// entry reaches it, by its single dynamic import; it imports exactly two modules of this repo,
// `../core/gitref.mjs` and `./hooks-prims.mjs`, both of which every gate already loads; and it brings
// nothing that can start a process. So a tapped hook parses one small file more, and an
// untapped one parses none (tests/unit/hook_tap.test.mjs holds the guard on the variable).
test('the hook tap is in the hook entry\'s closure, and brings two modules the gates already load', () => {
  const tap = path.join(ROOT, 'js', 'hosts', 'hook-tap.mjs');
  assert.ok(importClosure(path.join(ROOT, ...HOOK.split('/'))).has(tap), 'the hook entry no longer reaches the tap');
  const text = readFileSync(tap, 'utf8');
  assert.deepEqual([...text.matchAll(/from\s+'(\.[^']+)'/g)].map((m) => m[1]).sort(),
    ['../core/gitref.mjs', './hooks-prims.mjs']);
  assert.deepEqual([...text.matchAll(/import\(\s*'([^']+)'\s*\)/g)].map((m) => m[1]), [], 'the tap loads a module lazily');
  const gates = new Set(['hooks-gate', 'hooks-shell', 'hooks-git', 'hooks-rule', 'hooks-tool']
    .flatMap((m) => [...importClosure(path.join(ROOT, 'js', 'hosts', `${m}.mjs`))]));
  for (const f of importClosure(tap)) {
    if (f !== tap) assert.ok(gates.has(f), `${path.relative(ROOT, f)} is on the hook path only because of the tap`);
    assert.ok(!importsChildProcess(readFileSync(f, 'utf8')), `${path.relative(ROOT, f)} can start a process`);
  }
});

test('the CLI entry reaches child_process only where it is declared', () => {
  // STATIC and transitive, for the same reason the driver's is. The CLI reaches
  // `js/web/server.mjs` through its `web` row's lazy thunk, so this equality covers the daemon
  // launcher and the job runner as well as `node --check` and `java -version`.
  const closure = importClosure(path.join(ROOT, ...CLI.split('/')));
  assert.ok(closure.size > 2, 'the import walk found almost nothing, so it proves nothing');
  const importers = [];
  for (const f of closure) {
    const text = readFileSync(f, 'utf8');
    if (importsChildProcess(text)) importers.push(path.relative(path.join(ROOT, 'js'), f));
    for (const banned of ["'child_process'", '"child_process"']) {
      assert.ok(!text.includes(banned),
        `${CLI} reaches a bare ${banned} through ${path.relative(ROOT, f)} — the allow-list is `
        + 'the `node:` specifier only');
    }
  }
  assert.deepEqual(sorted(importers.map((p) => p.replaceAll('\\', '/'))),
    sorted(Object.keys(ALLOWED_SPAWNS)),
    'child_process is imported by a module with no row in the allow-list, or a row names a module '
    + 'that no longer imports it — each row is declared with the exact argv it may start');
});

test('the web module tree spawns only from the declared modules', () => {
  // A DIRECTORY SCAN keyed on the `web/` prefix — every spawning file under `js/web/` has a row.
  // It catches a spawner the daemon never reaches; the transitive walk below catches one it does.
  const dir = path.join(ROOT, 'js', 'web');
  const declared = new Set();
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.mjs'))) {
    const text = readFileSync(path.join(dir, name), 'utf8');
    if (importsChildProcess(text)) declared.add(`web/${name}`);
    for (const banned of ["'child_process'", '"child_process"']) {
      assert.ok(!text.includes(banned), `js/web/${name} reaches a bare ${banned}`);
    }
  }
  assert.ok(declared.size > 0,
    'the scan found no spawning module under js/web/, so this equality is vacuous');
  assert.deepEqual(sorted(declared),
    sorted(Object.keys(ALLOWED_SPAWNS).filter((r) => r.startsWith('web/'))),
    'a module under js/web/ starts a process without a row — the web daemon is the one place in '
    + 'this port allowed to spawn THIS PROGRAM, and the argument for each argv belongs in the row');
});

// THE ROWS THE WEB DAEMON MUST NOT REACH, EACH WITH ITS REASON. `ALLOWED_SPAWNS` is the CLI's
// allow-list; the daemon's is that list minus these two, so the decision is written once and the
// walk below derives its expectation from it (One Writer Per Value). Until the option tables and
// the profile build loop left `js/maintain/setup.mjs`, the daemon's graph reached BOTH through
// it, which is why this walk could not be written: it would have had to re-declare them.
const WEB_UNREACHABLE = {
  'maintain/setup.mjs': 'the install wizard — `java -version`; the daemon reads its option tables '
    + 'through js/maintain/setup-options.mjs and its profile loop through js/maintain/profile-apply.mjs',
  'hosts/link.mjs': 'the PATH launcher — a PowerShell write to the persistent USER Path; only `setup` '
    + 'and `link` start it, never a request',
};

/**
 * Every problem with the claim "the web daemon reaches child_process only where declared", for
 * the tree under `root` (the real one, or a temp copy a gate proof has seeded).
 * @param {string} root
 * @returns {string[]}
 */
function webTreeProblems(root) {
  const rel = (f) => path.relative(path.join(root, 'js'), f).replaceAll(path.sep, '/');
  const closure = importClosure(path.join(root, 'js', 'web', 'server.mjs'));
  const problems = [];
  if (closure.size < 20) problems.push(`the walk found ${closure.size} modules, so it proves nothing`);
  const spawners = [];
  for (const f of closure) {
    const text = readFileSync(f, 'utf8');
    if (importsChildProcess(text)) spawners.push(rel(f));
    for (const banned of ["'child_process'", '"child_process"']) {
      if (text.includes(banned)) problems.push(`js/${rel(f)} reaches a bare ${banned}`);
    }
  }
  const expected = Object.keys(ALLOWED_SPAWNS).filter((r) => !(r in WEB_UNREACHABLE));
  for (const r of sorted(spawners)) {
    if (!expected.includes(r)) problems.push(`the web daemon reaches ${r}, which imports child_process and has no row for the daemon`);
  }
  for (const r of expected) {
    if (!spawners.includes(r)) problems.push(`the declared row ${r} is no longer reached from the web daemon`);
  }
  return problems;
}

test('the web daemon reaches child_process only through declared rows, and never the wizard', () => {
  // TRANSITIVE, from the daemon's entry, over both import spellings — the same walk the CLI and
  // driver gates use. The DIRECTORY scan above sees only `js/web/`; this one sees what the
  // daemon pulls in from `js/maintain/`, `js/inspect/` and `js/hosts/`, which is where the wizard's
  // `java -version` once came in through an option-list import.
  assert.deepEqual(webTreeProblems(ROOT), []);
  for (const [row, why] of Object.entries(WEB_UNREACHABLE)) {
    assert.ok(Object.hasOwn(ALLOWED_SPAWNS, row), `WEB_UNREACHABLE names ${row}, which has no ALLOWED_SPAWNS row (${why})`);
  }
});

test('the web-tree walk goes red on a spawn seeded into a module the daemon reaches', () => {
  // THE GATE PROVEN: copy `js/`, give the option tables (which `js/web/api.mjs` imports) a
  // child_process import, and the same walk must name it. A second seed reconnects the wizard
  // to the daemon — the exact regression this split removed — and must name that too.
  const sb = makeSandbox('webtree-');
  const tmp = sb.path;
  try {
    cpSync(path.join(ROOT, 'js'), path.join(tmp, 'js'), { recursive: true });
    assert.deepEqual(webTreeProblems(tmp), [], 'the unseeded copy is already red, so the proof below proves nothing');
    const opts = path.join(tmp, 'js', 'maintain', 'setup-options.mjs');
    const clean = readFileSync(opts, 'utf8');
    writeFileSync(opts, `import { spawnSync } from 'node:child_process';
${clean}`);
    assert.ok(webTreeProblems(tmp).some((p) => p.includes('maintain/setup-options.mjs')),
      'a child_process import in the option tables did not turn the walk red');
    writeFileSync(opts, clean);
    const api = path.join(tmp, 'js', 'web', 'api.mjs');
    const apiClean = readFileSync(api, 'utf8');
    writeFileSync(api, apiClean.replace('../maintain/setup-options.mjs', '../maintain/setup.mjs'));
    assert.ok(webTreeProblems(tmp).some((p) => p.includes('maintain/setup.mjs')),
      'importing the wizard from the daemon did not turn the walk red');
  } finally {
    sb.cleanup();
  }
});

test('the modules that claim to start nothing reach no child_process', () => {
  // `js/maintain/backup.mjs` says it "starts nothing" and the CLI's allow-list only proves the
  // CLI as a whole; this is the per-module claim. `profiles-api` and `setup-options` are the two
  // the web console reads, `profile-apply` the build loop `restore` and the console share.
  const spawnFree = ['js/maintain/backup.mjs', 'js/maintain/profile-apply.mjs', 'js/maintain/profiles.mjs',
    'js/maintain/setup-options.mjs', 'js/web/profiles-api.mjs'];
  for (const entry of spawnFree) {
    const closure = importClosure(path.join(ROOT, ...entry.split('/')));
    assert.ok(closure.size > 1, `the walk from ${entry} found no modules`);
    for (const f of closure) {
      const text = readFileSync(f, 'utf8');
      assert.ok(!importsChildProcess(text) && !/'child_process'|"child_process"/.test(text),
        `${entry} reaches child_process through ${path.relative(ROOT, f)}`);
    }
  }
});

test('each declared module spawns only what its row declares', () => {
  // The half a module list cannot state: WHAT each one starts. The call-site scan is anchored on
  // the import BINDING rather than on the word, and the argv is asserted literally, because a
  // second call site reusing the binding to start an interpreter would satisfy a count alone.
  let checked = 0;
  for (const [rel, spec] of Object.entries(ALLOWED_SPAWNS)) {
    const text = read('js', ...rel.split('/'));
    const imports = [...text.matchAll(/import\s+(.+?)\s+from\s+'node:child_process'/g)]
      .map((m) => m[1]);
    assert.deepEqual(imports, [spec.binding],
      `js/${rel} imports ${imports}; exactly one binding is allowed and it is ${spec.binding}`);
    assert.equal((text.match(/(?<![.\w])spawnSync\s*\(/g) ?? []).length, spec.calls,
      `js/${rel} no longer has ${spec.calls} spawnSync call site(s); ${spec.what} is all it may `
      + 'start');
    // THE ASYNC FORM IS COUNTED SEPARATELY: a count that only knew `spawnSync` would let a second
    // `spawn(...)` naming an interpreter in. `spawnSync(` does not match this pattern, so the two
    // counts partition the call sites rather than overlapping.
    assert.equal((text.match(/(?<![.\w])spawn\s*\(/g) ?? []).length, spec.spawnCalls ?? 0,
      `js/${rel} no longer has ${spec.spawnCalls ?? 0} async spawn call site(s)`);
    for (const literal of spec.literals) {
      assert.ok(text.includes(literal),
        `js/${rel} no longer spawns ${spec.what} the declared way — a spawn taking its command `
        + 'from anywhere else would be the passthrough this entry exists not to be');
    }
    checked += 1;
  }
  assert.ok(checked >= 6, `only ${checked} rows were checked against their source`);
});

// ---------------------------------------------------------------------------------------------
// THE DYNAMIC HALF — the verbs run with every Python stripped from PATH.
//
// This is what makes the allow-list mean "does not shell back to Python" rather than merely
// "spawns little". `run(['python', 'harness.py', <verb>])` is byte-identical to a real port in
// every recorded cell, because the reference is what it would be running. With no python anywhere
// on PATH there is nothing for such a call to find, so an answer is proof the Node code produced
// it. `node` is invoked by absolute path, so stripping PATH cannot take the runtime out from under
// the test.

// `pathWithoutPython`/`strippedEnv` MOVED TO `tests/helpers/sandbox.mjs` in P3 T7, when
// `tests/unit/node_driver.test.mjs` became their second caller. The vacuity guard moved with
// them rather than staying at each call site, and the helper now also clears `$PYTHON` — the
// documented discovery override that `cellEnv` leaves alone, so that a green run here cannot be
// measuring a developer's exported shell.

const runEntry = (entry, argv, env, cwd, input = '') => spawnSync(process.execPath,
  [path.join(ROOT, ...entry.split('/')), ...argv],
  { cwd, env, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

test('the pure hook verbs run with no python on PATH', (t) => {
  // `context`, `git-gate` and `rule-gate` spawn nothing at all, so a passthrough's
  // `spawn('python', …)` dies with ENOENT where a real implementation never notices.
  const sb = makeSandbox('hookcli-pure-');
  try {
    const home = path.join(sb.path, 'home');
    mkdirSync(home, { recursive: true });
    writeFileSync(path.join(sb.path, 'README.md'), '# proof\n', 'utf8');
    const env = strippedEnv(t, home);

    const ctx = runEntry(HOOK, ['context'], env, sb.path);
    assert.equal(ctx.status, 0, `context failed: ${ctx.stderr.slice(0, 400)}`);
    assert.ok(ctx.stdout.includes('# proof'),
      'context produced nothing with python off PATH — it is driving the Python CLI rather than '
      + 'being a second implementation');

    const gate = runEntry(HOOK, ['git-gate'], env, sb.path,
      JSON.stringify({ tool_input: { command: 'git commit -m x' } }));
    assert.equal(gate.status, 0, gate.stderr.slice(0, 400));
    assert.ok(gate.stdout.includes('permissionDecision'),
      'git-gate stopped gating with python off PATH');
  } finally {
    sb.cleanup();
  }
});

test('exclude reads a real install with no python on PATH', (t) => {
  const sb = makeSandbox('hookcli-excl-');
  try {
    const home = path.join(sb.path, 'home');
    const repo = path.join(sb.path, 'repo');
    const cfg = path.join(home, '.claude');
    mkdirSync(cfg, { recursive: true });
    mkdirSync(repo, { recursive: true });
    writeFileSync(path.join(cfg, '.geneseed-manifest.json'), '{"owned": []}\n', 'utf8');
    writeFileSync(path.join(cfg, 'excludes.json'),
      JSON.stringify({ excludes: [{ path: repo.replaceAll('\\', '/') }] }), 'utf8');
    const r = runEntry(CLI, ['exclude', 'list'], strippedEnv(t, home), repo);
    assert.equal(r.status, 0, `exclude list failed: ${r.stderr.slice(0, 400)}`);
    assert.ok(r.stdout.includes('[claude]'),
      'exclude list produced no install row with python off PATH');
  } finally {
    sb.cleanup();
  }
});

test('doctor validates the build with no python on PATH', (t) => {
  // The verb the allow-list was opened for, refuted the same way. `doctor` is the most
  // spawn-shaped verb that has crossed — a full build, five emits and a `node --check` per plugin
  // — and the one where a passthrough would be least visible, since its output would be the
  // reference's own. `--no-bundle` and one theme, because this asserts the plumbing rather than
  // the checks; those are gated one planted fault at a time elsewhere.
  //
  // The sandboxed home matters more here than anywhere else: doctor EMITS, every emit rewrites the
  // machine-wide hook shim, and an unsandboxed run would repoint the developer's own installs at
  // this test's temp directory.
  //
  // ⚠ WHAT THIS DOES NOT SEE, measured by a mutation whose prediction was wrong. Pointing
  // `js/inspect/checks-authoring.mjs`'s lookup at `python` instead of `node` leaves this GREEN: the check is silent
  // on success, so a lookup that finds nothing skips its spawn and doctor still reports the theme
  // clean. Only the allow-list row above catches it, by the literal argv. So this test is the
  // passthrough refutation it was written to be — the verb completes with no interpreter anywhere
  // — and it is NOT evidence that the declared spawn happened. The two halves are not redundant
  // and this is the direction that cannot cover the other.
  const sb = makeSandbox('hookcli-doc-');
  try {
    const home = path.join(sb.path, 'home');
    mkdirSync(home, { recursive: true });
    const r = runEntry(CLI, ['doctor', '--theme', 'neutral', '--no-bundle'],
      strippedEnv(t, home), ROOT);
    assert.equal(r.status, 0, `doctor failed with python off PATH:\n${r.stdout.slice(-2000)}\n`
      + `${r.stderr.slice(-2000)}`);
    assert.ok(r.stdout.includes('[doctor] ok — 1 theme(s) clean'), r.stdout.slice(-1500));
  } finally {
    sb.cleanup();
  }
});

test('uninstall removes an install with no python on PATH', (t) => {
  // The first verb that DELETES, and the refutation matters more here than for any verb before it:
  // a passthrough that dies with ENOENT on a machine with no python leaves the install half
  // removed and the operator told it succeeded.
  //
  // ASSERTED ON THE FILESYSTEM rather than on stdout — the whole verb is what is left behind, and
  // a passthrough that printed the right words while deleting nothing is exactly what a recorded
  // cell cannot see either.
  const sb = makeSandbox('hookcli-unin-');
  try {
    const home = path.join(sb.path, 'home');
    const repo = path.join(sb.path, 'repo');
    const cfg = path.join(home, '.claude');
    mkdirSync(path.join(cfg, 'agents'), { recursive: true });
    mkdirSync(repo, { recursive: true });
    writeFileSync(path.join(cfg, '.geneseed-manifest.json'), JSON.stringify({
      owned: ['agents/advocate.md'], managed: { settings_file: 'settings.json' },
    }), 'utf8');
    writeFileSync(path.join(cfg, 'agents', 'advocate.md'), '# owned\n', 'utf8');
    writeFileSync(path.join(cfg, 'PROFILE.md'), '# mine\n', 'utf8');

    const r = runEntry(CLI, ['uninstall', '--yes', '--target', cfg], strippedEnv(t, home), repo);
    assert.equal(r.status, 0, `uninstall failed with python off PATH:\n${r.stdout.slice(-1500)}\n`
      + `${r.stderr.slice(-1500)}`);
    assert.ok(!existsSync(path.join(cfg, 'agents', 'advocate.md')),
      'the owned file survived with python off PATH — the verb is driving the Python CLI');
    assert.ok(!existsSync(path.join(cfg, '.geneseed-manifest.json')),
      'the manifest survived, so nothing completed');
    // The positive control, in the test that proves the deletion happened at all: an
    // implementation that met both assertions above with an `rmtree` would meet them and take the
    // user's own file with it.
    assert.ok(existsSync(path.join(cfg, 'PROFILE.md')),
      'an unowned file was deleted — this removed by directory, not by manifest');
  } finally {
    sb.cleanup();
  }
});

// ---------------------------------------------------------------------------------------------
// `ExcludeWiringIsOwnershipTracked` (2), `TheGateDocumentIsWhatAHostHonours` (2) and
// `TheEntryRefusesRatherThanNoOps` (9) — the last thirteen.
//
// Eleven of them were per-implementation LOOPS whose Node arm was already absolute, so each
// crosses by keeping that arm and dropping the Python one. What is asserted did not change; what
// went away is a second process per case.

const run = (entry, argv, env, cwd) => spawnSync(process.execPath,
  [path.isAbsolute(entry) ? entry : path.join(ROOT, ...entry.split('/')), ...argv],
  { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** home + repo, with a claude install the exclude verb can find. */
function excludeWorld(sb) {
  const home = path.join(sb.path, 'home');
  const repo = path.join(sb.path, 'repo');
  mkdirSync(path.join(home, '.claude'), { recursive: true });
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(home, '.claude', '.geneseed-manifest.json'), '{"owned": []}\n', 'utf8');
  return { home, repo };
}

const excludesOf = (repo) => {
  const p = path.join(repo, '.claude', 'settings.local.json');
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, 'utf8')).claudeMdExcludes ?? null;
};

test('exclude remove unwires what exclude add wired', () => {
  // The positive control, and it is not optional: without it the test below passes on an
  // implementation that never unwires anything at all.
  const sb = makeSandbox('hookcli-wire-');
  try {
    const { home, repo } = excludeWorld(sb);
    const env = cellEnv(home);
    assert.ok([0, 1].includes(run(CLI, ['exclude', 'add', repo], env, repo).status));
    assert.ok(excludesOf(repo), 'add wired nothing, so the removal below proves nothing');
    assert.ok([0, 1].includes(run(CLI, ['exclude', 'remove', repo], env, repo).status));
    assert.ok(!excludesOf(repo), 'remove left behind the claudeMdExcludes entry add wrote');
  } finally {
    sb.cleanup();
  }
});

test('exclude add does not claim wiring it found rather than created', () => {
  // The entry is present and OUR record of it is not — a project install's own wiring, or a hand
  // edit. Fabricating ownership there makes the next `remove` delete a line Geneseed never wrote.
  //
  // The precondition is reached BEHAVIOURALLY rather than by guessing the entry string: one `add`
  // creates both, then the install's `excludes.json` is deleted, which erases the record while
  // leaving the wiring in the repo exactly as another writer would have left it.
  const sb = makeSandbox('hookcli-own-');
  try {
    const { home, repo } = excludeWorld(sb);
    const env = cellEnv(home);
    run(CLI, ['exclude', 'add', repo], env, repo);
    const before = excludesOf(repo);
    assert.ok(before, 'add wired nothing, so this case has no precondition');
    rmSync(path.join(home, '.claude', 'excludes.json'));

    run(CLI, ['exclude', 'add', repo], env, repo);
    run(CLI, ['exclude', 'remove', repo], env, repo);
    assert.deepEqual(excludesOf(repo), before,
      'exclude add claimed ownership of a claudeMdExcludes entry it found rather than created, '
      + 'and the following remove deleted it');
  } finally {
    sb.cleanup();
  }
});

// `TheGateDocumentIsWhatAHostHonours` was ALREADY absolute against a literal, and that is its
// whole point: a cross-implementation comparison is structurally blind to a defect both sides
// share, so both could carry a typo'd `permissionDecison` key forever while every gate in every
// install silently stopped gating.
const GATE_DOCUMENT = {
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask' },
};

function decision(argv, payload) {
  const r = spawnSync(process.execPath, [path.join(ROOT, ...HOOK.split('/')), ...argv],
    { cwd: ROOT, input: JSON.stringify(payload), encoding: 'utf8' });
  assert.equal(r.status, 0, 'a PreToolUse hook must exit 0 on every path — a non-zero one breaks '
    + `the tool call it was watching. stderr: ${r.stderr.slice(0, 300)}`);
  return JSON.parse(r.stdout);
}

for (const [verb, payload, cite] of [
  // `cwd` outside any repository: from a Foreman worker's worktree (where this suite often runs)
  // a commit is a named batch and passes, so the hook's own cwd must not decide this row.
  ['git-gate', { tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: os.tmpdir() },
    'Consent Before Push'],
  ['rule-gate', { tool_name: 'Write', tool_input: { file_path: '/x/user-rules.md' } },
    'Persist Insight'],
]) {
  test(`${verb} emits the document the host reads`, () => {
    const got = decision([verb], payload);
    const { permissionDecisionReason, ...rest } = got.hookSpecificOutput;
    assert.deepEqual({ hookSpecificOutput: rest }, GATE_DOCUMENT);
    assert.ok(permissionDecisionReason.includes(cite),
      `the reason does not cite ${cite}: ${permissionDecisionReason}`);
  });
}

test('an unported verb refuses loudly', () => {
  // Every Geneseed hook returns 0 and signals through stdout, so a silent no-op and a success are
  // the SAME observation. The refusal is what makes the difference visible, and it names the
  // command that does work. `exclude` is the interesting one: a verb the SIBLING Node binary
  // answers, so "some Node entry handles it" is true while "this one does" must stay false — the
  // shim bakes exactly one of the two.
  //
  // Exit 1, not 2 (I3/B1): on Claude Code and Bob, exit 2 is the one code that BLOCKS a tool
  // call (or, on Stop/SubagentStop, keeps the turn going). The forward case is the one that
  // matters: settings emitted by a NEWER Geneseed name a verb this stale checkout — running from
  // the machine-wide, last-writer-wins shim — has never heard of, and that must not read as a
  // block. 1 still shows a `<hook name> hook error` notice; it just does not stop anything.
  for (const verb of ['doctor', 'build', 'status', 'uninstall', 'exclude']) {
    const r = run(HOOK, [verb], process.env, ROOT);
    assert.equal(r.status, 1, `${verb} must refuse with a non-blocking exit 1, got ${r.status}`);
    assert.ok(r.stderr.includes(`run \`geneseed ${verb}\``),
      `the refusal must name the command that does work, not merely repeat the verb: ${r.stderr}`);
    assert.equal(r.stdout, '',
      'a refusal must print nothing on stdout: that is the channel a host parses as a verdict');
  }
});

test('no verb at all refuses, non-blocking', () => {
  // Same rule as above: a bare invocation is not a gate decision, so exit 1 (never 2) — see
  // I3/B1.
  const r = run(HOOK, [], process.env, ROOT);
  assert.equal(r.status, 1, r.stderr.slice(0, 200));
  assert.equal(r.stdout, '');
});

// I3/B1: PreToolUse exit 2 BLOCKS the tool call. The machine-wide, last-writer-wins shim means a
// stale checkout can receive a flag it does not recognise (e.g. a newer install's
// `--no-consent`), and the old argv-error path answered that with exit 2 — turning a flag
// mismatch into every Bash/Write call being blocked. The path after it exited 0 with stdout
// empty, which Claude reads as "the gate deferred": every call ran unjudged and nobody was told.
// So a gate that cannot parse its argv asks, with the gate-error text naming the argv error: rc 0,
// and stdout is exactly the document written out below — the person can allow the call, so it is
// no lockout. On Bob, in either `--host` spelling and wherever it sits in the argv, stdout stays
// empty and the rc 0: Bob's PreToolUse runs for every tool, so exit 2 would refuse reads too, and
// gate-error is never a block there. Its stderr carries the warning after the argv line.
const ARGV_ERROR_ASK = '{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "ask", '
  + '"permissionDecisionReason": "Geneseed gate error: the check failed with '
  + '\\"unrecognized arguments: --frobnicate\\", so nothing judged this call.\\n'
  + 'Safe choice: Deny, then run geneseed doctor.\\n'
  + 'It asks because a gate that crashed cannot say this call is safe.\\n'
  + 'If you allow it, this call runs with no check at all."}}\n';
const ARGV_ERROR_LINE = 'geneseed-hook: error: unrecognized arguments: --frobnicate\n';
const ARGV_ERROR_BOB = `${ARGV_ERROR_LINE}[geneseed] Geneseed gate error: the check failed with `
  + '"unrecognized arguments: --frobnicate", so nothing judged this call.\n'
  + 'This ran without a prompt, because Bob has no approval step.\n';
const lf = (text) => text.replace(/\r\n/g, '\n');
for (const verb of ['git-gate', 'rule-gate', 'tool-gate']) {
  test(`${verb} asks on an unknown flag with rc 0; on Bob it warns on stderr and stdout stays empty`, () => {
    for (const [argv, out, err] of [
      [['--root', ROOT, '--frobnicate'], ARGV_ERROR_ASK, ARGV_ERROR_LINE],
      [['--host', 'openclaude', '--frobnicate'], ARGV_ERROR_ASK, ARGV_ERROR_LINE],
      [['--root', ROOT, '--host', 'bob', '--frobnicate'], '', ARGV_ERROR_BOB],
      [['--frobnicate', '--host=bob'], '', ARGV_ERROR_BOB],
    ]) {
      const r = run(HOOK, [verb, ...argv], process.env, ROOT);
      assert.equal(r.status, 0,
        `${argv}: an argv error on a gate verb must never exit 2 — that blocks the tool call it was `
        + `guarding. stderr: ${r.stderr.slice(0, 200)}`);
      assert.equal(lf(r.stdout), out, `${argv}`);
      assert.equal(lf(r.stderr), err, `${argv}`);
    }
  });
}

// `activity` decides nothing, and it runs on UserPromptSubmit, where exit 2 erases the user's
// prompt: its argv error is the stderr line alone, rc 0, stdout empty.
test('activity survives an unknown flag with rc 0 and empty stdout', () => {
  const r = run(HOOK, ['activity', '--frobnicate'], process.env, ROOT);
  assert.equal(r.status, 0, r.stderr.slice(0, 200));
  assert.equal(r.stdout, '');
  assert.equal(lf(r.stderr), ARGV_ERROR_LINE);
});

// A verb module that fails to load must not read as a defer. On 5.2.0, with `loss.mjs` gone (as
// it is for a moment mid-`git pull` under the shared shim), a gate exited 1 with empty stdout,
// and Claude let the call through. Now a gate verb gives `guardGate`'s gate-error verdict: an ask
// on Claude, a stderr warning with rc 0 on Bob (gate-error is never a block there). Every other
// verb exits 0 with nothing on stdout and one stderr line. The module is broken by a resolve
// hook, so no file in the checkout is touched.
const BREAK_HOOKS = 'export async function resolve(s, c, next) {'
  + ' if (new RegExp(process.env.GS_BREAK).test(s)) throw new Error("broken module path: " + s);'
  + ' return next(s, c); }';
const BREAK_LOADER = `data:text/javascript,${encodeURIComponent('import { register } from "node:module";'
  + ` register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(BREAK_HOOKS)}`)});`)}`;
function brokenRun(argv, broken, input) {
  const sb = makeSandbox('gs-broken-');
  try {
    return spawnSync(process.execPath, ['--import', BREAK_LOADER, path.join(ROOT, HOOK), ...argv, '--root', sb.path], {
      cwd: sb.path, input, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, GS_BREAK: broken, GENESEED_ACTIVITY: 'off' },
    });
  } finally { sb.cleanup(); }
}

// Each gate verb loads its own module (RF10), so a break is tried at each place it can land: the
// plumbing every gate loads, the module of each verb, and `loss.mjs`, which the git gate (and the
// tool gate through it) still loads. Every one of them must ask, never pass in silence.
const BROKEN_GATES = [
  ['git-gate', 'hooks-gate'], ['rule-gate', 'hooks-gate'], ['tool-gate', 'hooks-gate'],
  ['git-gate', 'hooks-git'], ['rule-gate', 'hooks-rule'], ['tool-gate', 'hooks-tool'],
  ['git-gate', 'loss'], ['tool-gate', 'loss'],
];
test('a gate whose module fails to load asks; any other verb exits 0 and says so on stderr', () => {
  const payload = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' } });
  for (const [verb, mod] of BROKEN_GATES) {
    const r = brokenRun([verb], `${mod}\\.mjs$`, payload);
    assert.equal(r.status, 0, `${verb}: ${r.stderr.slice(0, 300)}`);
    const dec = JSON.parse(r.stdout).hookSpecificOutput;
    assert.equal(dec.permissionDecision, 'ask', `${verb} / ${mod}`);
    assert.match(dec.permissionDecisionReason,
      new RegExp(`gate error: the check failed with "broken module path: .*${mod}\\.mjs"`), `${verb} / ${mod}`);
    const bob = brokenRun([verb, '--host', 'bob'], `${mod}\\.mjs$`, payload);
    assert.equal(bob.status, 0, `${verb} on bob`);
    assert.equal(bob.stdout, '', `${verb} on bob`);
    assert.match(bob.stderr, /\[geneseed\] Geneseed gate error/, `${verb} on bob`);
  }
  // A non-gate verb decides nothing, so stdout stays empty and the exit 0; one stderr line names
  // the failure, so a broken context hook shows in the host's hook log. Same on Bob.
  for (const host of [[], ['--host', 'bob']]) {
    const ctx = brokenRun(['context', ...host], 'hooks-context\\.mjs$', '{}');
    assert.equal(ctx.status, 0, `context ${host}: ${ctx.stderr.slice(0, 300)}`);
    assert.equal(ctx.stdout, '', `context ${host}`);
    assert.match(ctx.stderr, /^\[geneseed-hook\] context failed: broken module path: .*hooks-context\.mjs\r?\n$/, `context ${host}`);
  }
  // The control: without the broken path the same gate decides as usual, so the ask above is the
  // missing module's, not the loader's.
  const ok = brokenRun(['git-gate'], 'no-such-module$', payload);
  assert.equal(ok.status, 0);
  assert.doesNotMatch(ok.stdout, /gate error/);
});

test('two mutually exclusive theme flags are refused, and one of them is not', () => {
  // A mutually-exclusive group is BEHAVIOUR even though its wording is not reproduced, and the two
  // are separable — which is why this is a hand-written gate rather than a cell. A cell would
  // compare argparse's usage block against one line of the CLI entry and fail on text neither side
  // promises. What is promised is the refusal itself: both flavour flags together is an error, not
  // a silent pick of whichever the parser saw first.
  const sb = makeSandbox('hookcli-theme-');
  try {
    const env = cellEnv(path.join(sb.path, 'home'));
    const r = run(CLI, ['theme', 'mine', '--from', 'tokyonight', '--solid-only',
      '--transparent-only'], env, ROOT);
    assert.equal(r.status, 2, `both flavour flags were accepted: ${r.stdout.slice(0, 200)}`);
    assert.equal(r.stdout, '', 'it printed on stdout while refusing');
    // The positive control the reference got from its own second implementation: ONE of the flags
    // is accepted, so the refusal above is about the PAIR and not about the verb.
    const ok = run(CLI, ['theme', 'mine', '--from', 'tokyonight', '--solid-only',
      '--dir', sb.path], env, ROOT);
    assert.equal(ok.status, 0, ok.stderr.slice(0, 300));
    assert.ok(existsSync(path.join(sb.path, 'geneseed-mine.json')),
      'the accepted invocation wrote no theme, so the refusal is not about the pair');
  } finally {
    sb.cleanup();
  }
});

test('every newline the entry points write is the platform\'s', () => {
  // WHAT IS LEFT OF `test_the_two_entry_points_agree_on_stdout_BYTES`, and it is the one difference
  // the whole recorded matrix structurally cannot see: every cell reads stdout through a decoder
  // with universal newlines, so a hook printing CRLF and a hook printing LF are folded to the same
  // string before anything compares. That is not a gap in a cell — it is a property the harness's
  // own transport erases.
  //
  // The equality dies with the reference. The absolute residue is that the port writes the
  // PLATFORM's line ending, which is what the reference did through `sys.stdout` and what
  // the hook's translating funnels and `withPlatformNewlines` were added to reproduce.
  //
  // THE SAME THREE ROWS, for the reasons the reference's docstring gives. `context` covers the
  // hooks. `prompt` is ~400 KB of rendered tree through a CLI module that could reach
  // `process.stdout.write` directly and leave the hook row green. `build` covers the generator's
  // ~25 raw print sites, which nothing could see until `build` started calling the driver's main
  // in-process. Counted, never sampled: a containment check is satisfied by one translated line in
  // a stream of untranslated ones.
  const sb = makeSandbox('hookcli-nl-');
  try {
    const home = path.join(sb.path, 'home');
    mkdirSync(home, { recursive: true });
    writeFileSync(path.join(sb.path, 'README.md'), '# bytes\n', 'utf8');
    const env = { ...cellEnv(home), GENESEED_OUT: path.join(sb.path, 'bundle') };
    const win = process.platform === 'win32';
    let total = 0;
    for (const [entry, argv] of [[HOOK, ['context', '--root', sb.path]],
      [CLI, ['prompt']], [CLI, ['build']]]) {
      const r = spawnSync(process.execPath,
        [path.join(ROOT, ...entry.split('/')), ...argv],
        { cwd: sb.path, env, maxBuffer: 256 * 1024 * 1024 });
      const out = r.stdout;
      assert.ok(out.length > 0,
        `${entry} ${argv[0]} printed nothing, so this row would pass on a silent implementation`);
      const lf = out.filter((b) => b === 0x0a).length;
      const crlf = out.filter((b, i) => b === 0x0a && out[i - 1] === 0x0d).length;
      total += lf;
      if (win) {
        assert.equal(lf - crlf, 0, `${entry} ${argv[0]} wrote ${lf - crlf} BARE line feeds of `
          + `${lf} — its output no longer goes through the os.linesep translation the reference's `
          + 'text layer applies, and no recorded cell can see it');
      } else {
        assert.equal(out.filter((b) => b === 0x0d).length, 0,
          `${entry} ${argv[0]} wrote carriage returns on a POSIX host`);
      }
    }
    assert.ok(total > 500, `only ${total} newlines across the three rows, so the rule above was `
      + 'asserted against almost nothing');
  } finally {
    sb.cleanup();
  }
});

test('the improvements filename is stamped the declared way', () => {
  // THE ASSERTION THE CELL HARNESS GAVE UP TO STOP BEING FLAKY. `diff --out` names its file after
  // the clock to the second, and a cell ran two implementations back to back — so a second
  // boundary between them reported a difference that was only time passing. The harness normalises
  // the filename out of the comparison, which buys stability and costs exactly one thing: with the
  // digits gone, nothing can say the FORMAT is right. `improvements-2026-08-09.md` would normalise
  // to the same token. A comparison made tolerant of a value owes an absolute assertion about that
  // value somewhere else, and this is it.
  const sb = makeSandbox('hookcli-impr-');
  try {
    const home = path.join(sb.path, 'home');
    const cfg = path.join(home, '.config', 'opencode');
    mkdirSync(cfg, { recursive: true });
    writeFileSync(path.join(cfg, '.geneseed-manifest.json'),
      JSON.stringify({ owned: ['AGENT.md'] }), 'utf8');
    writeFileSync(path.join(cfg, '.geneseed-theme'), 'neutral\n', 'utf8');
    writeFileSync(path.join(cfg, 'AGENT.md'), '# local\n', 'utf8');
    const r = run(CLI, ['diff', '--out'], cellEnv(home), sb.path);
    assert.equal(r.status, 0, r.stderr.slice(0, 400));
    const written = readdirSync(path.join(cfg, 'improvements'));
    assert.equal(written.length, 1, `wrote ${written} instead of one report`);
    assert.match(written[0], /^improvements-\d{8}-\d{6}\.md$/,
      'the improvements filename is stamped a different way than declared');
  } finally {
    sb.cleanup();
  }
});

test('the link shim names this runtime\'s own entry point', {
  skip: process.platform === 'win32' ? false
    : 'the .cmd shim is the Windows arm of `link`; the POSIX arm is tests/unit/link_shim.test.mjs',
}, () => {
  // THE DEBT THE SHIM'S STAMP OWES. `link` writes a `.cmd` whose one real line is
  // `"<runner>" "<entry>" %*`, and the harness normalises it — a normalisation with no absolute
  // assertion beside it is a value nothing gates. The negative half is the point: a shim naming
  // the OTHER runtime's entry point puts the wrong program on the user's PATH, and after the cut
  // there is no other runtime to name.
  const sb = makeSandbox('hookcli-link-');
  try {
    const home = path.join(sb.path, 'home');
    const bindir = path.join(home, 'AppData', 'Local', 'Geneseed', 'bin');
    // PATH is that bin dir and nothing else, so `link` takes its already-on-PATH branch — without
    // it this test would spawn PowerShell against the real user registry.
    const env = { ...cellEnv(home), PATH: bindir };
    const r = run(CLI, ['link'], env, sb.path);
    assert.equal(r.status, 0, r.stderr.slice(0, 400));
    assert.ok(r.stdout.includes('is on your user PATH'),
      'link did not take the already-on-PATH branch — this test would have written to the '
      + 'developer\'s own environment');
    const shim = readFileSync(path.join(bindir, 'geneseed.cmd'), 'utf8');
    const line = shim.split('\n').find((ln) => ln.trim().endsWith('%*'));
    assert.ok(line, `link wrote no argv line into the shim:\n${shim}`);
    const posix = line.replaceAll('\\', '/');
    assert.ok(posix.includes('bin/geneseed-cli.mjs'),
      'the shim does not name this runtime\'s own entry point');
    assert.ok(!posix.includes('harness.py'), 'the shim names the Python entry point');
    // The runner, absolutely: the shim must name the RUNNING binary by absolute path, never a
    // bare `node` that PATH could re-resolve.
    const runner = line.split('"')[1];
    assert.ok(path.isAbsolute(runner), `a relative runner was baked into the shim: ${runner}`);
  } finally {
    sb.cleanup();
  }
});

/**
 * A git checkout holding only what the CLI loads (`bin/`, `js/`, the two manifests), committed
 * once, on `main` tracking `origin/main`, with `origin` at `url`. `dirty` edits a tracked file.
 *
 * NOT `cloneCheckout`: its template copies and commits the whole tree, then bare-clones it, for
 * ~20 s on Windows, and the two bootstrap tests below need none of that. One fails at the fetch
 * and the other at the argv, both before anything reads a file outside these four. The upgrade
 * itself, pull to rebuild, is the golden CLI matrix's `upgrade/*` cells, on the full template.
 */
function slimCheckout(dst, url, { dirty = false } = {}) {
  for (const rel of ['bin', 'js', 'package.json', 'harness.config.json']) {
    cpSync(path.join(ROOT, rel), path.join(dst, rel), { recursive: true });
  }
  // `nul`, not `os.devNull`: git rejects Node's spelling of the Windows null device
  // (`GIT_FIXTURE_ENV` in tests/helpers/cli_golden.mjs says why).
  const nul = process.platform === 'win32' ? 'nul' : '/dev/null';
  const env = { ...process.env, GIT_CONFIG_GLOBAL: nul, GIT_CONFIG_SYSTEM: nul,
    GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'fixture@geneseed.invalid',
    GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'fixture@geneseed.invalid' };
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: dst, env, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, `fixture: git ${args.join(' ')}: ${r.stderr}`);
  };
  git('init', '-q', '-b', 'main');
  // The same repo-own config `cloneCheckout` sets: no CRLF rewrite, no background maintenance.
  git('config', 'core.autocrlf', 'false');
  git('config', 'gc.auto', '0');
  git('config', 'maintenance.auto', 'false');
  git('add', '-A');
  git('commit', '-q', '-m', 'the slim fixture');
  git('remote', 'add', 'origin', url);
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('branch', '-q', '--set-upstream-to=origin/main');
  if (dirty) writeFileSync(path.join(dst, 'harness.config.json'), '{}\n');
}

test('the install log names this runtime\'s own command', () => {
  // THE SAME DEBT IN A FILE. `command: <argv>` is persisted into the install log so a user can
  // re-run the step that failed, and the harness normalises the line for the same reason. The
  // negative half is why this is not "the tails match": a log naming a Python entry point tells a
  // user of a no-Python install to run a command they have no interpreter for.
  //
  // The failure is provoked the way the cell provokes it — an origin nothing can reach, in a
  // checkout copy this run may write to and the developer's may not.
  const sb = makeSandbox('hookcli-log-');
  try {
    const ck = path.join(sb.path, 'checkout');
    slimCheckout(ck, 'https://127.0.0.1:1/owner/repo.git');
    const log = path.join(sb.path, 'install.log');
    const env = {
      ...cellEnv(path.join(sb.path, 'home')),
      // The harness's own no-network pair: git refuses any transport but a local path before a
      // socket is opened, and never prompts for credentials.
      GIT_ALLOW_PROTOCOL: 'file',
      GIT_TERMINAL_PROMPT: '0',
      GENESEED_LOG: log,
      GENESEED_OUT: path.join(sb.path, 'bundle'),
    };
    const argv = repoint([process.execPath, path.join(ROOT, ...CLI.split('/'))], ck);
    const r = spawnSync(argv[0], [...argv.slice(1), 'bootstrap', '--no-setup'],
      { cwd: ck, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    assert.equal(r.status, 1, 'the step was expected to FAIL — without a failed step nothing '
      + `writes a diagnosis at all\n${r.stdout.slice(-600)}`);
    // The failure is the fetch, as in the cell: a slim fixture that broke earlier would also fail.
    assert.match(r.stdout, /could not reach the remote/, r.stdout.slice(-600));
    const written = readFileSync(log, 'utf8');
    const line = written.split('\n').find((ln) => ln.startsWith('command: '));
    assert.ok(line, `no \`command:\` line in the install log:\n${written.slice(-600)}`);
    const posix = line.replaceAll('\\', '/');
    assert.ok(posix.includes('bin/geneseed-cli.mjs'),
      'the log does not name this runtime\'s own entry point');
    assert.ok(!posix.includes('harness.py'), 'the log names the Python entry point');
    assert.ok(line.trimEnd().endsWith(' upgrade'),
      `the recorded command does not end in the subcommand that ran: ${line}`);
  } finally {
    sb.cleanup();
  }
});

test('a mistyped flag on bootstrap is refused', () => {
  // `bootstrap` used to take a variadic positional (removed in 5.0.0, with `upgrade`'s `ref`), and
  // a sink that absorbed an unknown OPTION was the most dangerous parse bug in this entry point.
  // The sink is gone but the refusal still matters: `bootstrap
  // --no-setpu` would run an update AND a setup wizard while the user believes they asked for
  // neither.
  //
  // RUN INSIDE A `dirty` CLONE, belt and braces: the refusal must happen BEFORE anything
  // dispatches, and if it regressed the command it would run is an update — so it is pointed at a
  // throwaway checkout whose own preflight would refuse it anyway, never at the developer's.
  const sb = makeSandbox('hookcli-sink-');
  try {
    const ck = path.join(sb.path, 'checkout');
    slimCheckout(ck, 'https://127.0.0.1:1/owner/repo.git', { dirty: true });
    const env = {
      ...cellEnv(path.join(sb.path, 'home')),
      GIT_ALLOW_PROTOCOL: 'file',
      GIT_TERMINAL_PROMPT: '0',
    };
    const argv = repoint([process.execPath, path.join(ROOT, ...CLI.split('/'))], ck);
    const r = spawnSync(argv[0], [...argv.slice(1), 'bootstrap', '--no-setpu'],
      { cwd: ck, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    assert.equal(r.status, 2,
      `a mistyped flag was not refused (exit ${r.status})\n${r.stdout.slice(-500)}`);
    assert.ok(r.stderr.includes('--no-setpu'), `the refusal does not name it: ${r.stderr}`);
    assert.ok(!r.stdout.includes('step 1/1'), 'the update step started before refusing');
  } finally {
    sb.cleanup();
  }
});

test('an emitted hook command shape runs through the shell', () => {
  // END TO END, through the real shell, with the `|| exit 0` a real emitted command carries — the
  // one path that exercises the QUOTING rather than the argv list.
  //
  // cwd is the install and not a scratch dir: `context` stands down silently when cwd is not a
  // project with docs, which is the exact shape of the disabled hook this exists to detect.
  const sb = makeSandbox('hookcli-shell-');
  try {
    const home = path.join(sb.path, 'home');
    mkdirSync(home, { recursive: true });
    writeFileSync(path.join(sb.path, 'README.md'), '# through the shell\n', 'utf8');
    const command = `"${process.execPath}" "${path.join(ROOT, ...HOOK.split('/'))}" `
      + `context --root "${sb.path}" || exit 0`;
    const r = spawnSync(command, { shell: true, cwd: sb.path, env: cellEnv(home),
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    assert.equal(r.status, 0,
      `the emitted-shape command failed:\n  ${command}\n  stderr: ${r.stderr.slice(0, 300)}`);
    assert.ok(r.stdout.includes('# through the shell'),
      'the hook ran but injected nothing — these hooks signal through stdout, so a silent one is '
      + 'a disabled one');
  } finally {
    sb.cleanup();
  }
});

// ---------------------------------------------------------------------------------------------
// CITED BY PRINCIPLE, NEVER BY NUMBER (review 2026-12, HELP). The help a person reads names a rule
// as `ruleName` (js/inspect/gates.mjs) names it, as the doctor demands of every other citation:
// numbers move when a rule is added. Two tables are read, never copied:
//   - each hook verb's `--host` help names the rules Bob blocks: exactly the names of
//     `BLOCK_RULES` (js/hosts/hooks-gate.mjs), so a rule added there and not here, or named here and
//     not blocked there, is red;
//   - each law gate's build-flag help names its law (`GATE_SWITCHES`, js/build/source.mjs).
// Neither may hold a `Law I`, a `law-4` or a `rigor 5` spelling.
const NUMBERED = /\bLaws? [IVX]+\b|\b(?:law|rigor|process|ops|craft|comms)[- ]\d+\b/;
test('hook and build-flag help cite rules by principle name, never by number', async () => {
  const { BLOCK_RULES } = await import('../../js/hosts/hooks-gate.mjs');
  const { ruleName } = await import('../../js/inspect/gates.mjs');
  const { GATE_SWITCHES } = await import('../../js/build/source.mjs');
  const t = JSON.parse(read('js', 'cli-table.json'));
  const want = [...BLOCK_RULES].map((k) => ruleName(k)).sort();
  assert.ok(want.length >= 5 && want.every((n) => !/^[a-z]+-\d+$/.test(n)), `every key has a name: ${want}`);
  const hosts = t.commands.filter((c) => ['context', 'git-gate', 'rule-gate', 'tool-gate'].includes(c.name));
  assert.equal(hosts.length, 4);
  for (const c of hosts) {
    const help = c.options.find((o) => o.names.includes('--host')).help;
    const m = /'bob' has no ask tier, so (.+?) exit 2/.exec(help);
    assert.ok(m, `${c.name}: the --host help names what Bob blocks: ${help}`);
    assert.deepEqual(m[1].split(/, | and /).sort(), want, `${c.name}: the named rules are BLOCK_RULES'`);
    assert.doesNotMatch(help, NUMBERED, c.name);
  }
  const build = t.commands.find((c) => c.name === 'build');
  const roman = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9 };
  const laws = GATE_SWITCHES.filter((g) => g.law);
  assert.ok(laws.length >= 3);
  for (const g of laws) {
    const help = build.options.find((o) => o.names.includes(g.flag)).help;
    assert.ok(help.includes(ruleName(`law-${roman[g.law]}`)), `${g.flag} names its law: ${help}`);
    assert.doesNotMatch(help, NUMBERED, g.flag);
  }
  for (const o of build.options) assert.doesNotMatch(o.help || '', NUMBERED, o.names.join(' '));
});
