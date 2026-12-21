/**
 * The user rules' budgets (`RULE_BUDGET`, js/hosts/hooks-context.mjs): the per-rule and per-file
 * figures `geneseed doctor` warns on, and the session's one `[rules-sweep]` line (user decisions G1, G3,
 * G10, 2026-12-21). Dates are passed in, never read from the clock, and the home is a sandbox: the
 * sweep record is read from the machine tier.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  RULE_BUDGET, RULE_SWEEP_FILE, cmdContext, lastRuleSweep, localDay, ruleBlocks, ruleLikeness, rulesFindings, rulesNudge,
} from '../../js/hosts/hooks-context.mjs';
import { parseRules } from '../../js/hosts/memory-files.mjs';
import { sharedPaths } from '../../js/lib/machine-dir.mjs';
import { makeSandbox, restoreProcessHome, sandboxProcessHome } from '../helpers/sandbox.mjs';

before(() => { sandboxProcessHome(); });

/** What `fn` wrote to stdout, with its return value (the hook prints its payload). */
function capturedOut(fn) {
  const write = process.stdout.write.bind(process.stdout);
  let out = '';
  process.stdout.write = (c) => { out += c; return true; };
  try { return [fn(), out]; } finally { process.stdout.write = write; }
}
after(() => { restoreProcessHome(); });

const rule = (id, title, body, meta = '(scope: global | source: user 2026-12-01 "said so")') =>
  `## R${id} — ${title}\n${meta ? `${meta}\n` : ''}${body}\n`;
const body = (n) => 'x'.repeat(n);

// The figures the user approved, written out: a change to one is a change to this sentence too.
// `alikeRules` (100) bounds the pair check, which is quadratic in the rule count; `alikeWords` (5)
// keeps short rules out of it.
test('the budgets are the approved figures', () => {
  assert.deepEqual({ ...RULE_BUDGET }, { ruleChars: 400, fileChars: 8000, sweepDays: 30, alike: 0.4, alikeRules: 100, alikeWords: 5 });
  assert.equal(RULE_SWEEP_FILE, 'notes/rule-sweep.json');
});

// `ruleBlocks` is the plugin-safe copy of `parseRules`' body: the two must agree on every shape the
// metadata line takes — present, absent, trial only, and a parenthesised body line that is no metadata.
test('ruleBlocks reads the same bodies as parseRules', () => {
  const text = [
    '# User rules', '', 'Prose the owner wrote.', '',
    rule(1, 'With metadata', 'Body one.\n\nSecond paragraph.'),
    rule(2, 'No metadata', 'Body two.', ''),
    rule(3, 'Trial only', 'Body three.', '(trial until: 2026-12-01)'),
    rule(4, 'Parenthesis body', '(this is the body, not metadata)', ''),
    '## Notes', 'Not a rule.',
  ].join('\n');
  const ours = ruleBlocks(text).map(({ id, title, body: b }) => ({ id, title, body: b }));
  const theirs = parseRules(text)[0].map(({ id, title, body: b }) => ({ id, title, body: b }));
  assert.equal(ours.length, 4, 'the fixture lost a rule — the comparison is vacuous');
  assert.deepEqual(ours, theirs);
  assert.deepEqual(ruleBlocks(text).map((r) => r.trial), ['', '', '2026-12-01', '']);
});

// A rule's budget counts its body only, in code points: 400 is in, 401 is over, and an emoji is one.
test('a rule is over its budget past 400 body characters', () => {
  const at = rulesFindings([{ label: 'shared', text: rule(1, 'At', body(400)) + rule(2, 'Over', body(401)) }]);
  assert.deepEqual(at.over.map((r) => r.id), [2]);
  const emoji = rulesFindings([{ label: '', text: rule(1, 'Emoji', '\u{1F600}'.repeat(400)) }]);
  assert.deepEqual(emoji.over, [], 'an emoji counted as two characters');
});

// A layer's budget counts the text as loaded: 8 000 is in, 8 001 is over, layer by layer.
test('a layer is over its total past 8 000 characters', () => {
  const pad = (n) => 'y'.repeat(n);
  const found = rulesFindings([{ label: 'shared', text: pad(8000) }, { label: 'host', text: pad(8001) }]);
  assert.deepEqual(found.files, [{ label: 'host', chars: 8001 }]);
});

// A trial lapses the day after its date, not on it; with no `today`, no date is checked.
test('a trial lapses after its date', () => {
  const text = rule(1, 'Probation', 'Body.', '(scope: global | trial until: 2026-12-20)');
  assert.equal(rulesFindings([{ label: '', text }], { today: '2026-12-20' }).lapsed.length, 0);
  assert.equal(rulesFindings([{ label: '', text }], { today: '2026-12-21' }).lapsed.length, 1);
  assert.equal(rulesFindings([{ label: '', text }]).lapsed.length, 0);
});

// Two rules saying the same thing in other words score at least 0.4; two rules on different topics
// that share a few words score under it. The user's 15 real rules peaked at 0.22 (2026-12-21).
test('two reworded rules look alike, two different rules do not', () => {
  const push = { title: 'Never push without green tests',
    body: 'Never push a branch while the test suite is red: run the whole suite first, push once every test passes.' };
  const again = { title: 'Run the suite before a push',
    body: 'Before you push a branch, run the whole test suite; while it is red, do not push.' };
  const branch = { title: 'Delete a branch once its pull request merges',
    body: 'When a pull request merges, delete its head branch and remove its worktree.' };
  assert.ok(ruleLikeness(push, again) >= RULE_BUDGET.alike, `reworded pair scored ${ruleLikeness(push, again)}`);
  assert.ok(ruleLikeness(push, branch) < RULE_BUDGET.alike, `different pair scored ${ruleLikeness(push, branch)}`);
  assert.equal(ruleLikeness(push, push), 1);
  // Across layers too: a host rule that repeats a shared one is the case the line is for.
  const found = rulesFindings([
    { label: 'shared', text: rule(1, push.title, push.body) },
    { label: 'host', text: rule(1, again.title, again.body) + rule(2, branch.title, branch.body) },
  ]);
  assert.deepEqual(found.alike.map((p) => [p.a.label, p.b.label]), [['shared', 'host']]);
});

// Two short rules that say opposite things share every content word, so Jaccard alone scored each
// pair 1.0 (measured 2026-12-21). Under 5 content words a rule is not scored, so neither pair is alike.
test('short opposite rules do not look alike', () => {
  const pairs = [
    [{ title: 'Tabs', body: 'Use tabs always' }, { title: 'Tabs', body: 'Never tabs' }],
    [{ title: 'Semicolons', body: 'Use semicolons' }, { title: 'Semicolons', body: 'No semicolons' }],
  ];
  for (const [a, b] of pairs) assert.equal(ruleLikeness(a, b), 0, `${a.body} / ${b.body}`);
  const text = pairs.flat().map((r, i) => rule(i + 1, r.title, r.body)).join('');
  assert.deepEqual(rulesFindings([{ label: '', text }]).alike, []);
});

// The pair check is quadratic and runs at SessionStart over a project's rules too, which the user
// does not keep short. At 100 rules it still runs and finds a pair; at 101 it is skipped and says
// so, and 1 000 rules return well inside one second (7.6 s before the skip, 2026-12-21).
test('the look-alike check runs up to 100 rules and is skipped past them', () => {
  const topics = (n) => Array.from({ length: n }, (_, i) => rule(i + 1, `Topic ${i}`,
    `Alpha${i} bravo${i} charlie${i} delta${i} echo${i} foxtrot${i} golf${i}.`, '')).join('');
  const dup = (n) => rule(n, 'Topic 0', 'Alpha0 bravo0 charlie0 delta0 echo0 foxtrot0 golf0.', '');
  const at = rulesFindings([{ label: '', text: topics(99) + dup(100) }]);
  assert.equal(at.alikeSkipped, 0);
  assert.deepEqual(at.alike.map((p) => [p.a.id, p.b.id]), [[1, 100]]);
  const past = rulesFindings([{ label: '', text: topics(100) + dup(101) }]);
  assert.equal(past.alikeSkipped, 101);
  assert.deepEqual(past.alike, []);
  const started = performance.now();
  const big = rulesFindings([{ label: '', text: topics(1000) }]);
  const ms = performance.now() - started;
  assert.equal(big.alikeSkipped, 1000);
  assert.ok(ms < 1000, `1 000 rules took ${ms.toFixed(0)} ms`);
});

// A sweep is due past 30 days; with none recorded nothing is due, so a fresh install is not nagged.
test('a sweep is stale past 30 days, and never when none is recorded', () => {
  const at = (swept) => rulesFindings([], { today: '2026-12-21', swept }).stale;
  assert.equal(at('2026-11-21'), false);
  assert.equal(at('2026-11-20'), true);
  assert.equal(at(null), false);
});

test('the nudge names its reasons and the rule-curator, at most four', () => {
  assert.equal(rulesNudge(rulesFindings([])), '');
  // A rule over its own budget alone does not fire the line: doctor and the console name those.
  assert.equal(rulesNudge(rulesFindings([{ label: '', text: rule(1, 'Long', body(900)) }])), '');
  // Five lapsed trials and a stale sweep: six reasons, four shown. Each rule speaks of its own topic,
  // so no pair looks alike (rules titled "Probation 1" to "5" did, and filled the line).
  const topics = ['', 'Ledger audits', 'Kitchen lights', 'Printer filament', 'Garden irrigation', 'Mailbox quotas'];
  const lapsed = (id) => rule(id, topics[id], `${topics[id]} body.`, '(scope: global | trial until: 2026-01-01)');
  const line = rulesNudge(rulesFindings([{ label: 'shared', text: [1, 2, 3, 4, 5].map(lapsed).join('') }],
    { today: '2026-12-21', swept: '2026-01-01' }));
  assert.equal(line, "[rules-sweep] R1 (shared)'s trial ended 2026-01-01; R2 (shared)'s trial ended 2026-01-01; "
    + "R3 (shared)'s trial ended 2026-01-01; R4 (shared)'s trial ended 2026-01-01; 2 more: "
    + 'offer the user to dispatch the rule-curator agent to sweep the user rules.');
});

// A sweep within 30 days silences the file total and the look-alike pairs: the user saw them and
// kept the set (user decision Q2, 2026-12-21). On day 31 they come back, with the stale sweep; with
// no sweep recorded they fire. A lapsed trial is a date, and fires through a recent sweep. Doctor
// is not a nag and still notes all of them (the doctor test below).
test('a recent sweep silences the total and the look-alike pairs, never a lapsed trial', () => {
  const push = rule(1, 'Never push without green tests',
    'Never push a branch while the test suite is red: run the whole suite first, push once every test passes.');
  const again = rule(2, 'Run the suite before a push',
    'Before you push a branch, run the whole test suite; while it is red, do not push.');
  const text = `${push}${again}${'z'.repeat(8000)}\n`;
  const at = (swept, extra = '') => rulesNudge(rulesFindings([{ label: 'shared', text: text + extra }],
    { today: '2026-12-21', swept }));
  assert.equal(at('2026-11-21'), '', 'day 30: seen, silent');
  assert.equal(at('2026-12-21'), '', 'swept today: silent');
  const due = at('2026-11-20');
  assert.ok(due.includes('over 8000') && due.includes('look alike') && due.includes('last rule sweep was 2026-11-20'), due);
  const none = at(null);
  assert.ok(none.includes('over 8000') && none.includes('look alike'), none);
  const trial = at('2026-12-20', rule(3, 'Probation', 'Ledger audits.', '(scope: global | trial until: 2026-12-01)'));
  assert.equal(trial, "[rules-sweep] R3 (shared)'s trial ended 2026-12-01: "
    + 'offer the user to dispatch the rule-curator agent to sweep the user rules.');
  // With no `today` nothing is dated, so nothing is recent either.
  assert.equal(rulesFindings([{ label: '', text }], { swept: '2026-12-21' }).recent, false);
});

// The silence covers the files as the sweep saw them (user review, 2026-12-21): a recent sweep keeps
// the total and the pairs quiet while each layer is no larger than its recorded size, so the
// compressions applied after the sweep stay quiet, and a rule added after it, or a layer the sweep
// never saw, speaks again. A record without sizes (written by hand) is judged by its date alone.
test('a recent sweep stays silent only while no rules file grew past it', () => {
  const push = rule(1, 'Never push without green tests',
    'Never push a branch while the test suite is red: run the whole suite first, push once every test passes.');
  const again = rule(2, 'Run the suite before a push',
    'Before you push a branch, run the whole test suite; while it is red, do not push.');
  const text = `${push}${again}${'z'.repeat(8000)}\n`;
  const at = (bytes, sizes, key = 'k') => rulesNudge(rulesFindings([{ label: 'shared', text, key, bytes }],
    { today: '2026-12-21', swept: '2026-12-20', sizes }));
  assert.equal(at(9000, { k: 9000 }), '', 'unchanged since the sweep: silent');
  assert.equal(at(8500, { k: 9000 }), '', 'shrunk by the applied proposals: silent');
  const grown = at(9001, { k: 9000 });
  assert.ok(grown.includes('over 8000') && grown.includes('look alike'), `grown by one byte: ${grown}`);
  const unseen = at(100, { other: 9000 });
  assert.ok(unseen.includes('look alike'), `a layer the sweep never saw: ${unseen}`);
  assert.equal(at(99999, null), '', 'no sizes recorded: the date alone');
});

// End to end through the hook's own writer and reader: the stamp records the root layer's size,
// SessionStart stays silent; a rule appended after the sweep brings the line back.
test('SessionStart speaks again once a rule is added after the sweep', async () => {
  const { stampRuleSweep } = await import('../../js/hosts/spec-feedback.mjs');
  const sb = makeSandbox('rules-grow-');
  const d = sb.path;
  const prev = process.env.GENESEED_ROOT;
  process.env.GENESEED_ROOT = d;
  const record = path.join(sharedPaths().root, RULE_SWEEP_FILE);
  try {
    const file = path.join(d, 'user-rules.md');
    fs.writeFileSync(file, `# User rules\n\n${rule(1, 'Never push without green tests', 'Never push a branch while the test suite is red.')}`
      + rule(2, 'Never push with red tests', 'Never push a branch while the test suite is red; wait.'));
    assert.ok(stampRuleSweep('rule-curator', 'Swept: 2026-12-21', sharedPaths().notes, localDay(), [file]));
    let [, out] = capturedOut(() => cmdContext({ root: d }));
    assert.ok(out.includes('R1 — Never push'), `the rules did not load — the absence below is vacuous:\n${out}`);
    assert.equal(out.includes('[rules-sweep]'), false, out);
    fs.appendFileSync(file, rule(3, 'Never push on red tests', 'Never push a branch while the test suite is red; stop.'));
    [, out] = capturedOut(() => cmdContext({ root: d }));
    assert.ok(out.includes('[rules-sweep]') && out.includes('look alike'), out);
  } finally {
    fs.rmSync(record, { force: true });
    if (prev === undefined) delete process.env.GENESEED_ROOT; else process.env.GENESEED_ROOT = prev;
    sb.cleanup();
  }
});

test('the sweep date is read from the tier, and a bad record reads as none', () => {
  const file = path.join(sharedPaths().root, RULE_SWEEP_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    assert.equal(lastRuleSweep(), null);
    fs.writeFileSync(file, '{"swept": "2026-11-01"}');
    assert.equal(lastRuleSweep(), '2026-11-01');
    fs.writeFileSync(file, '{"swept": "last week"}');
    assert.equal(lastRuleSweep(), null);
  } finally { fs.rmSync(file, { force: true }); }
});

// End to end through the SessionStart hook: the line rides in the payload's head when two rules look
// alike, and is absent when they do not.
test('SessionStart carries the [rules-sweep] line only when a finding fires', () => {
  const sb = makeSandbox('rules-ctx-');
  const d = sb.path;
  const prev = process.env.GENESEED_ROOT;
  process.env.GENESEED_ROOT = d;
  try {
    const write = (text) => fs.writeFileSync(path.join(d, 'user-rules.md'), `# User rules\n\n${text}`);
    write(rule(1, 'Never push without green tests', 'Never push a branch while the test suite is red.')
      + rule(2, 'Delete a merged branch', 'When a pull request merges, delete its head branch.'));
    let [rc, out] = capturedOut(() => cmdContext({ root: d }));
    assert.equal(rc, 0);
    assert.ok(out.includes('R1 — Never push'), `the rules did not load — the absence below is vacuous:\n${out}`);
    assert.equal(out.includes('[rules-sweep]'), false, out);
    write(rule(1, 'Never push without green tests', 'Never push a branch while the test suite is red.')
      + rule(2, 'Never push with red tests', 'Never push a branch while the test suite is red; wait.'));
    [rc, out] = capturedOut(() => cmdContext({ root: d }));
    assert.ok(out.includes('[rules-sweep] R1 (user-rules.md) and R2 (user-rules.md) look alike: offer the user to '
      + 'dispatch the rule-curator agent'), out);
  } finally {
    if (prev === undefined) delete process.env.GENESEED_ROOT; else process.env.GENESEED_ROOT = prev;
    sb.cleanup();
  }
});

// ---- geneseed doctor (js/inspect/checks-rules.mjs) ------------------------------------------

// The files: the tier's, a global install's own, and a project install's harness file then root file,
// each once however the targets repeat it.
test('doctor reads every user-rules layer once', async () => {
  const { userRuleFiles } = await import('../../js/inspect/checks-rules.mjs');
  const tier = path.join('T', 'user-rules.md');
  const files = userRuleFiles([['claude', 'global', 'G'], ['claude', 'project', 'P'], ['bob', 'project', 'P'],
    ['claude', 'global', 'G']], tier);
  assert.deepEqual(files, [tier, path.join('G', 'user-rules.md'), path.join('P', '.claude', 'user-rules.md'),
    path.join('P', 'user-rules.md'), path.join('P', '.bob', 'user-rules.md')]);
});

// Every finding is a NOTE (printed, never counted): the user's file never fails the doctor. A clean
// file yields none, a missing one is skipped, and the figures are the file as the context hook injects it:
// 8 551 = the header (14) + R7 (13 + `(scope: global)` 16 + 402) + R8, whose metadata names no
// source and stays whole (18 + 42 + 15) + R9 (15 + 16 + 8 000, the trailing line break trimmed).
test('doctor names each finding as a note, and a clean file as nothing', async () => {
  const { userRulesNotes } = await import('../../js/inspect/checks-rules.mjs');
  const { isDoctorNote } = await import('../../js/inspect/scan.mjs');
  const sb = makeSandbox('rules-doc-');
  const d = sb.path;
  try {
    // Named user-rules.md, as a session's sources are dropped only from a file of that name.
    const clean = path.join(d, 'clean', 'user-rules.md');
    const busy = path.join(d, 'busy', 'user-rules.md');
    for (const f of [clean, busy]) fs.mkdirSync(path.dirname(f));
    fs.writeFileSync(clean, `# User rules\n\n${rule(1, 'Short', 'Body.')}`);
    fs.writeFileSync(busy, `# User rules\n\n${rule(7, 'Long', body(401))}`
      + rule(8, 'Probation', 'Ledger audits.', '(scope: global | trial until: 2026-12-01)')
      + rule(9, 'Filler', 'z '.repeat(4000)));
    const at = { today: '2026-12-21', swept: '2026-11-01' };
    assert.deepEqual(userRulesNotes([clean, path.join(d, 'missing.md')], { today: '2026-12-21', swept: null }), []);
    const notes = userRulesNotes([clean, busy], at);
    assert.ok(notes.length && notes.every(isDoctorNote), notes.join('\n'));
    assert.deepEqual(notes.map((n) => n.replace(busy, 'BUSY')), [
      '[note] [rules] BUSY loads 8551 characters, over its 8000: merge, move or prune rules (the rule skill, or the rule-curator agent for a sweep)',
      '[note] [rules] R7 in BUSY has 401 characters, over its 400: move its detail into the skill or note that uses it',
      '[note] [rules] R9 in BUSY has 7999 characters, over its 400: move its detail into the skill or note that uses it',
      '[note] [rules] R8 in BUSY: its trial ended 2026-12-01; graduate, demote or delete it',
      '[note] [rules] the last rule sweep was 2026-11-01, over 30 days ago: dispatch the rule-curator agent',
    ]);
  } finally { sb.cleanup(); }
});

// A file a Claude Code install imports is totalled raw, sources in (user decision Q3, 2026-12-21);
// the same file unimported is totalled as injected. `claudeImportedRules` reads each Claude Code
// target's CLAUDE.md as the hook does, and only Claude Code's: an OpenClaude target importing the
// same file adds nothing, since that host's handling of an import is unverified.
test('doctor totals a file Claude Code imports as the raw file', async () => {
  const { claudeImportedRules, userRulesNotes } = await import('../../js/inspect/checks-rules.mjs');
  const { normcase } = await import('../../js/lib/paths.mjs');
  const sb = makeSandbox('rules-raw-');
  try {
    const cfg = path.join(sb.path, 'cfg');
    fs.mkdirSync(cfg);
    const f = path.join(cfg, 'user-rules.md');
    const said = 'q'.repeat(3000);
    const text = [1, 2, 3].map((n) => rule(n, `Topic ${n}`, `Rule ${n} keeps its own subject apart.`,
      `(scope: global | source: user 2026-12-01 "${said}")`)).join('\n');
    fs.writeFileSync(f, text);
    // A global install reads its carrier from its own folder (`readsTier`), as the emit marks it.
    fs.writeFileSync(path.join(cfg, '.geneseed-emit'), 'claude-global\n');
    fs.writeFileSync(path.join(cfg, 'CLAUDE.md'), '# harness\n\n@user-rules.md\n');
    const key = normcase(path.resolve(f));
    assert.ok(claudeImportedRules([['claude', 'global', cfg]]).has(key));
    assert.equal(claudeImportedRules([['openclaude', 'global', cfg]]).size, 0);
    const raw = [...text.replace(/\n+$/, '')].length;
    const at = { today: '', swept: null };
    assert.deepEqual(userRulesNotes([f], { ...at, imported: new Set([key]) }).map((n) => n.replace(f, 'F')), [
      `[note] [rules] F loads ${raw} characters (imported whole by Claude Code), over its 8000: `
        + 'merge, move or prune rules (the rule skill, or the rule-curator agent for a sweep)',
    ]);
    assert.deepEqual(userRulesNotes([f], { ...at, imported: new Set() }), []);
  } finally { sb.cleanup(); }
});

// Only Claude Code loads an imported layer raw (`emit-claude.mjs` writes the imports for that host
// alone): OpenClaude and every other host keep the injected text, even under a carrier that
// imports the file. `host` null is the hook's spelling of Claude Code.
test('loadedLayers sets the raw text on Claude Code only', async () => {
  const { loadedLayers } = await import('../../js/hosts/hooks-context.mjs');
  const sb = makeSandbox('rules-loaded-');
  try {
    const f = path.join(sb.path, 'user-rules.md');
    fs.writeFileSync(f, '# User rules\r\n\r\nraw text\r\n');
    const carrier = path.join(sb.path, 'CLAUDE.md');
    const layers = [{ abs: f, text: 'injected' }];
    for (const host of [null, 'claude']) {
      assert.equal(loadedLayers(layers, host, carrier, '@user-rules.md')[0].loaded, '# User rules\n\nraw text', String(host));
    }
    for (const host of ['openclaude', 'opencode', 'bob', 'antigravity']) {
      assert.equal(loadedLayers(layers, host, carrier, '@user-rules.md')[0].loaded, undefined, host);
    }
    assert.equal(loadedLayers(layers, 'claude', carrier, 'no import')[0].loaded, undefined);
  } finally { sb.cleanup(); }
});

// Past 100 rules the doctor says the look-alike check did not run, instead of reporting no pair.
test('doctor says when it skipped the look-alike check', async () => {
  const { userRulesNotes } = await import('../../js/inspect/checks-rules.mjs');
  const sb = makeSandbox('rules-skip-');
  try {
    const f = path.join(sb.path, 'user-rules.md');
    fs.writeFileSync(f, Array.from({ length: 101 }, (_, i) => rule(i + 1, `T${i}`, 'B.', '')).join(''));
    assert.deepEqual(userRulesNotes([f], { today: '', swept: null }).map((n) => n.replace(f, 'F')), [
      '[note] [rules] 101 rules across the layers, over 100: the look-alike check is skipped; a rule-curator sweep reads them all',
    ]);
  } finally { sb.cleanup(); }
});
