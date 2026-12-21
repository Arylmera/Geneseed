// The gate ledger's read side (`js/inspect/gates.mjs`): the Overview's sparklines (`gateDays`),
// the status panel's counts (`gateSummary`), and `geneseed gates` (`gateEvents`, `gateLines`).
// Every expected value is written out; the ledgers are made up on 2026-10-13.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { gateDays } from '../../js/web/gates-api.mjs';
import { gateSummary } from '../../js/inspect/status.mjs';
import {
  DONE_WHY, GATE_CLASSES, gateClass, gateEvents, gateLines, ledgerEntries, parseSince, ruleName,
} from '../../js/inspect/gates.mjs';
import { NOT_COUNTED } from '../../js/hosts/done-checks.mjs';
import { makeSandbox } from '../helpers/sandbox.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const rec = (ts, verb, rule, more = {}) => JSON.stringify({ ts, verb, rule, cwd: '/x', ...more });

/** A made-up active global install of `host` with these ledger lines (and rotated lines). */
function install(sb, name, lines, rotated = null) {
  const root = path.join(sb.path, name);
  fs.mkdirSync(path.join(root, 'notebook'), { recursive: true });
  fs.writeFileSync(path.join(root, '.geneseed-manifest.json'), '{"owned": []}');
  fs.writeFileSync(path.join(root, 'notebook', 'gates.jsonl'), lines.join('\n'));
  if (rotated) fs.writeFileSync(path.join(root, 'notebook', 'gates.1.jsonl'), rotated.join('\n'));
  return root;
}

// Written out: law-1 asked twice (1 Oct and today) outranks process-1 asked once (12 Oct); an
// ask 31 days ago is outside the 30-day window and a garbage line is skipped, so neither counts;
// nor does today's done-gate ADVISORY (`law-3`): it is recorded, but it asked nothing. Today's
// done-gate block is a rule row too, but its class is "sent the agent back", not an ask.
// Days are UTC dates, the same slice of the ISO stamp the writers record.
test('gate events are counted per rule and per class per day over the last 30 days', () => {
  const sb = makeSandbox('gates-');
  try {
    const root = install(sb, 'oc', [
      rec('2026-09-12T10:00:00.000Z', 'git-gate', 'law-1'), rec('2026-10-01T09:00:00.000Z', 'git-gate', 'law-1'),
      rec('2026-10-12T23:59:00.000Z', 'git-gate', 'process-1'), rec('2026-10-13T08:00:00.000Z', 'git-gate', 'law-1'), 'not json',
      rec('2026-10-13T09:00:00.000Z', 'done-gate-advisory', 'law-3'),
      rec('2026-10-13T09:30:00.000Z', 'done-gate', 'law-3'),
    ]);
    const got = gateDays({ now: Date.parse('2026-10-13T12:00:00Z'), targets: [['opencode', 'global', root]] });
    assert.equal(got.days.length, 30);
    assert.equal(got.days[0], '2026-09-14');
    assert.equal(got.days[29], '2026-10-13');
    assert.deepEqual(got.rules.map((r) => [r.rule, r.n]), [['law-1', 2], ['law-3', 1], ['process-1', 1]]);
    assert.equal(got.rules[0].per_day[17], 1, '1 Oct');
    assert.equal(got.rules[0].per_day[29], 1, 'today');
    assert.equal(got.rules[2].per_day[28], 1, '12 Oct');
    assert.deepEqual(got.rules[0].by_class, { asked: 2, 'sent-back': 0, blocked: 0, ended: 0, noted: 0, unknown: 0 });
    assert.deepEqual(got.rules[1].by_class, { asked: 0, 'sent-back': 1, blocked: 0, ended: 0, noted: 0, unknown: 0 });
    assert.deepEqual(got.classes.map((c) => [c.class, c.n]),
      [['asked', 3], ['sent-back', 1], ['blocked', 0], ['ended', 0], ['noted', 0], ['unknown', 0]]);
    assert.equal(got.classes[1].per_day[29], 1, 'the send-back is today');
  } finally { sb.cleanup(); }
});

// WHY THE DONE GATE'S CHECKS DID NOT COUNT, per day. Since 6.9.0 a `done-gate`, `done-gate-pending`
// or `done-gate-cap` line carries `why`: the sorted, de-duplicated classes of every check it owed.
// `done.per_day` counts the day's done-gate events that carry a `why`; each reason counts the
// events whose `why` names it, so a stop owing a stale check and a never-run one adds 1 to each,
// and the reasons can sum past the events (today: 4 events, 5 reasons). Not counted: an older line
// with no `why` (it renders as before), the advisory (no event), another verb's stray `why`, and a
// hand-edited `why` that is not a list. A class the table does not know is kept under its own key.
// Reasons come in DONE_WHY's order, then unknown keys, each with its label.
test("the done gate's reasons are counted per class per day, and an older line adds none", () => {
  const sb = makeSandbox('gatewhy-');
  try {
    const today = (verb, more) => rec('2026-10-13T09:00:00.000Z', verb, 'law-3', more);
    const root = install(sb, 'cc', [
      today('done-gate', { why: ['stale'] }),
      today('done-gate', { why: ['never', 'stale'] }),
      today('done-gate-pending', { why: ['pending'] }),
      today('done-gate-cap', { why: ['frob'] }),
      today('done-gate'),
      today('done-gate-advisory', { why: ['never'] }),
      rec('2026-10-13T09:00:00.000Z', 'git-gate', 'law-1', { why: ['never'] }),
      rec('2026-10-12T09:00:00.000Z', 'done-gate', 'law-3'),
      rec('2026-10-12T09:00:00.000Z', 'done-gate-cap', 'law-3', { why: 'never' }),
    ]);
    const got = gateDays({ now: Date.parse('2026-10-13T12:00:00Z'), targets: [['claude', 'global', root]] });
    assert.equal(got.done.per_day[29], 4, 'today');
    assert.equal(got.done.per_day[28], 0, '12 Oct: no line carries a list of reasons');
    assert.deepEqual(got.done.why.map((w) => [w.why, w.label, w.n, w.per_day[29]]), [
      ['stale', 'ran before the last edit', 2, 2],
      ['pending', 'still running in the background', 1, 1],
      ['never', 'never ran', 1, 1],
      ['frob', 'frob', 1, 1],
    ]);
  } finally { sb.cleanup(); }
});

// The console's short labels and the hook's reasons (`NOT_COUNTED`, the words the agent reads)
// name the same classes: a class added to one and not the other fails here, either way round.
test('every class the done gate records has a console label, and no label is orphaned', () => {
  assert.deepEqual(DONE_WHY.map(([k]) => k).sort(), Object.keys(NOT_COUNTED).sort());
});

// The CLI's half: `status` counts the same ledger. A done-gate block sent the agent back and
// asked nobody, so `asked` is empty while `asks`/`total` keep their old meaning (every record but
// the advisory); the advisory is skipped the same way.
test('status splits the ledger by class, and a done-gate advisory is no event', () => {
  const sb = makeSandbox('gatesum-');
  try {
    fs.mkdirSync(path.join(sb.path, 'notebook'));
    const line = (verb) => rec('2026-10-13T08:00:00.000Z', verb, 'law-3');
    fs.writeFileSync(path.join(sb.path, 'notebook', 'gates.jsonl'),
      [line('done-gate'), line('done-gate-advisory'), line('done-gate-advisory')].join('\n'));
    const g = gateSummary([sb.path]);
    assert.deepEqual(g.asks, { 'law-3': 1 });
    assert.deepEqual(g.asked, {});
    assert.deepEqual(g.classes, { asked: 0, 'sent-back': 1, blocked: 0, ended: 0, noted: 0, unknown: 0 });
    assert.deepEqual(g.by_class, { 'law-3': { asked: 0, 'sent-back': 1, blocked: 0, ended: 0, noted: 0, unknown: 0 } });
    assert.equal(g.total, 1);
  } finally { sb.cleanup(); }
});

// The class table, row by row, from the writers' own verbs: `ask()` asks the user except on Bob
// (no ask tier: the same record is a block there) and except `deny()`'s two rules; the done gate
// and the risk card send the agent back; the guard blocks; the cap and the pending stop end the
// turn unjudged; `activity` adds a note to the agent's context (nothing asked, nothing refused); a verb
// nobody wrote is unknown, never "asked".
test('each ledger record is classed by its verb, its rule and its host', () => {
  const cases = [
    [{ verb: 'git-gate', rule: 'law-4' }, null, 'asked'],
    [{ verb: 'rule-gate', rule: 'law-1' }, 'antigravity', 'asked'],
    [{ verb: 'tool-gate', rule: 'rigor-5' }, 'claude', 'asked'],
    [{ verb: 'git-gate', rule: 'gate-error' }, 'openclaude', 'asked'],
    [{ verb: 'git-gate', rule: 'law-4' }, 'bob', 'blocked'],
    [{ verb: 'rule-gate', rule: 'ownership' }, 'claude', 'blocked'],
    [{ verb: 'git-gate', rule: 'relay' }, 'claude', 'blocked'],
    [{ verb: 'guard', rule: 'law-4' }, 'opencode', 'blocked'],
    [{ verb: 'done-gate', rule: 'law-3' }, 'claude', 'sent-back'],
    [{ verb: 'risk-gate', rule: 'echo-the-intent' }, 'claude', 'sent-back'],
    [{ verb: 'done-gate-cap', rule: 'law-3' }, 'claude', 'ended'],
    [{ verb: 'done-gate-pending', rule: 'law-3' }, 'claude', 'ended'],
    [{ verb: 'activity', rule: 'context-economy' }, 'claude', 'noted'],
    [{ verb: 'frobnicate', rule: 'law-4' }, 'claude', 'unknown'],
    [{ verb: 'done-gate-advisory', rule: 'law-3' }, 'claude', null],
    [null, 'claude', null],
  ];
  for (const [entry, host, want] of cases) {
    assert.equal(gateClass(entry, host), want, `${JSON.stringify(entry)} on ${host}`);
  }
  assert.deepEqual(GATE_CLASSES.map(([k]) => k), ['asked', 'sent-back', 'blocked', 'ended', 'noted', 'unknown']);
});

// THE CLASS TABLE MUST KNOW EVERY VERB A WRITER RECORDS. The writers are files this module does
// not import (the hook path, and a plugin that cannot be imported), so the gate reads them: every
// literal verb handed to `recordGate`, `ask`, `deny` or the guard's record, and each must class as
// something other than `unknown`. At least the eight known today (`git-gate`, `rule-gate`, `done-gate`,
// `done-gate-cap`, `done-gate-pending`, `risk-gate`, `activity`, `guard`), so a scrape that matches nothing
// cannot pass.
test('every verb the ledger writers record has a class', () => {
  const src = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
  const verbs = new Set();
  const add = (text, re) => { for (const m of text.matchAll(re)) verbs.add(m[1]); };
  // Every module of the folder, not a list: `shell-floods.mjs` was on no list, and its verb read `unknown`.
  for (const f of fs.readdirSync(path.join(REPO, 'js/hosts')).filter((n) => n.endsWith('.mjs'))) {
    const text = src(`js/hosts/${f}`);
    add(text, /recordGate\(\s*[\w.]+\s*,\s*'([\w-]+)'/g);
    add(text, /\b(?:ask|deny)\(\s*args\s*,\s*'([\w-]+)'/g);
  }
  add(src('adapters/opencode/plugins/geneseed-guard.js'), /verb:\s*"([\w-]+)"/g);
  assert.ok(verbs.size >= 8, `the scrape found only ${[...verbs].join(', ')}`);
  for (const verb of verbs) {
    assert.notEqual(gateClass({ verb, rule: 'law-4' }, 'claude'), 'unknown', `verb ${verb} has no class`);
  }
});

// Principle names, never numbers: a `law-N` key is the Nth law, a `pack-N` key the Nth rule of
// the pack, an id key is looked up by id, the non-rule keys have fixed names, and a key nothing
// names comes back as itself.
test('a ledger rule key reads as its principle name', () => {
  const want = {
    'law-1': 'Sealed Secrets', 'law-3': 'Verify Before Asserting', 'process-1': 'Persist Insight',
    'ops-2': 'Commands Must Return', 'echo-the-intent': 'Echo the Intent', 'cure-the-cause': 'Cure the Cause',
    relay: 'Relay hand-off', ownership: 'Ownership', 'gate-error': 'Gate error', wiki: 'Wiki guard',
    'law-99': 'law-99', zzz: 'zzz',
  };
  for (const [k, v] of Object.entries(want)) assert.equal(ruleName(k), v, k);
});

// `--since`: a count of minutes, hours or days back from now, or a date; nothing else.
test('--since takes a duration or a date and refuses the rest', () => {
  const now = Date.parse('2026-10-13T12:00:00Z');
  assert.equal(parseSince('30m', now), Date.parse('2026-10-13T11:30:00Z'));
  assert.equal(parseSince('12h', now), Date.parse('2026-10-13T00:00:00Z'));
  assert.equal(parseSince('7d', now), Date.parse('2026-10-06T12:00:00Z'));
  assert.equal(parseSince('2026-10-01', now), Date.parse('2026-10-01'));
  assert.equal(parseSince('2026-10-01T09:00:00Z', now), Date.parse('2026-10-01T09:00:00Z'));
  for (const bad of ['7', '7w', 'yesterday', '', '2026-13-45']) assert.equal(parseSince(bad, now), null, bad);
});

// The rotated ledger is read FIRST, so one install's records stay oldest to newest.
test('the rotated ledger is read before the live one', () => {
  const sb = makeSandbox('gaterot-');
  try {
    const root = install(sb, 'c', [rec('2026-10-13T08:00:00.000Z', 'git-gate', 'law-4')],
      [rec('2026-10-01T08:00:00.000Z', 'git-gate', 'law-1')]);
    assert.deepEqual(ledgerEntries(root).map((e) => e.rule), ['law-1', 'law-4']);
    assert.equal(gateSummary([root]).total, 2);
  } finally { sb.cleanup(); }
});

// `geneseed gates`: newest first across installs, Bob's asks as blocks, the new writer fields
// (`textId`, `target`, `session`) passed through when present and absent when not, and `since`
// dropping the older ones. The text face prints the totals, then one line per event.
test('gate events list newest first, classed per host, with the later fields when present', () => {
  const sb = makeSandbox('gatev-');
  const tz = process.env.TZ;
  process.env.TZ = 'UTC';
  try {
    const claude = install(sb, 'claude', [
      rec('2026-10-13T08:00:00.000Z', 'done-gate', 'law-3'),
      rec('2026-10-13T10:02:00.000Z', 'git-gate', 'law-4',
        { textId: 'discard-work', target: 'src/a.js', session: 's-1' }),
    ]);
    const bob = install(sb, 'bob', [rec('2026-10-12T09:00:00.000Z', 'git-gate', 'law-4')]);
    const targets = [['claude', 'global', claude], ['bob', 'global', bob]];
    const all = gateEvents({ targets });
    assert.deepEqual(all.map((e) => [e.ts, e.class, e.principle, e.host]), [
      ['2026-10-13T10:02:00.000Z', 'asked', 'Deletion Is Deliberate', 'claude'],
      ['2026-10-13T08:00:00.000Z', 'sent-back', 'Verify Before Asserting', 'claude'],
      ['2026-10-12T09:00:00.000Z', 'blocked', 'Deletion Is Deliberate', 'bob'],
    ]);
    assert.deepEqual([all[0].textId, all[0].target, all[0].session], ['discard-work', 'src/a.js', 's-1']);
    assert.ok(!('textId' in all[1]) && !('target' in all[1]) && !('session' in all[1]));
    assert.equal(gateEvents({ targets, since: Date.parse('2026-10-13T00:00:00Z') }).length, 2);
    assert.deepEqual(gateLines(all), [
      'asked you: 1  ·  sent the agent back: 1  ·  blocked: 1  ·  turn ended unproven: 0  ·  noted to the agent: 0',
      '',
      '2026-10-13 10:02  asked you            Deletion Is Deliberate   /x  [discard-work] src/a.js session s-1',
      '2026-10-13 08:00  sent the agent back  Verify Before Asserting  /x',
      '2026-10-12 09:00  blocked              Deletion Is Deliberate   /x',
    ]);
    assert.deepEqual(gateLines([]), [
      'asked you: 0  ·  sent the agent back: 0  ·  blocked: 0  ·  turn ended unproven: 0  ·  noted to the agent: 0', '',
      'No gate event recorded.',
    ]);
  } finally {
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
    sb.cleanup();
  }
});
