// tests/unit/loop_state.test.mjs
// Scenarios, each a script of engine calls with the expected result written after every call.
// The trailer block is written out byte for byte: it is what lands in a user's git history.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  initState, nextStep, scoreDeclared, scoreDiff, recordOutcome, decideAwaiting,
  renderLoopFile, parseLoopFile, writeLoopFile, trailers, renameWithRetry, normaliseFailure,
} from '../../js/loop/state.mjs';
import { makeSandbox } from '../helpers/sandbox.mjs';
import { loadCatalog } from '../../js/loop/catalog.mjs';

const brick = (name, effect, outcomes) => [name, { name, effect, outcomes, agent: 'tester', skill: null, body: `do ${name}`, available: true }];
const BRICKS = new Map([
  brick('reproduce', 'mutate', ['pass', 'fail']), brick('identify', 'read', ['more', 'done']),
  brick('apply', 'mutate', ['pass']), brick('test', 'read', ['pass', 'fail']), brick('review', 'read', ['pass', 'fail']),
]);
const bugfix = () => ({
  name: 'bugfix', description: 'd', nodes: ['reproduce', 'identify', 'apply', 'test', 'review'], start: 'reproduce',
  edges: [
    { from: 'reproduce', on: 'pass', to: 'identify' }, { from: 'reproduce', on: 'fail', to: '$stop' },
    { from: 'identify', on: 'more', to: 'apply' }, { from: 'identify', on: 'done', to: '$close' },
    { from: 'apply', on: 'pass', to: 'test' }, { from: 'test', on: 'fail', to: 'apply' },
    { from: 'test', on: 'pass', to: 'review' }, { from: 'review', on: 'pass', to: 'identify' },
    { from: 'review', on: 'fail', to: 'apply' },
  ],
  loops: [
    { name: 'iterations', nodes: ['identify', 'apply', 'test', 'review'], max: 20, iteration: true },
    { name: 'apply-test', nodes: ['apply', 'test'], max: 5 },
    { name: 'review-fix', nodes: ['apply', 'test', 'review'], max: 3 },
  ],
});
const start = (preset = 'balanced') => initState({ title: 't', requirement: 'r', graph: bugfix(), preset });
const card = { intent: 'fix rounding', writeSet: ['src/a.js'], actions: ['logic'] };
const file = (f, deleted = 0) => ({ file: f, added: 3, deleted });

test('happy path: setup unit 0, then iteration 1, then done', () => {
  const s = start();
  assert.equal(s.iteration, 0);
  let n = nextStep(s, BRICKS);
  assert.equal(n.node, 'reproduce'); assert.equal(n.validate, true); assert.equal(n.prompt, 'do reproduce');
  assert.deepEqual(scoreDeclared(s, { actions: ['new-file'], writeSet: ['test/a.test.js'], intent: 'reproduce' }),
    { score: 0.4, preset: 'balanced', threshold: [0.2, 0.6], decision: 'soft' });
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass', { porcelain: '?? test/a.test.js' }), { verify: true });
  n = nextStep(s, BRICKS);
  assert.deepEqual(n, { verify: true, iteration: 0, run: 'git add -A && git diff --cached --numstat | geneseed loop score --diff' });
  const c = scoreDiff(s, [file('test/a.test.js')]);
  assert.equal(c.commit, true);
  assert.equal(c.trailers, [
    'Loop-Iteration: 0', 'Loop-Bricks: reproduce', 'Loop-Risk-Declared: 0.4', 'Loop-Risk-Actual: 0.4',
    'Loop-Threshold: balanced 0.2/0.6', 'Loop-Decision: soft', 'Loop-Tests: n/a',
  ].join('\n'));
  assert.equal(s.iteration, 1); assert.equal(s.node, 'identify');

  assert.deepEqual(recordOutcome(s, BRICKS, 'more', { card, porcelain: '' }), { node: 'apply' });
  assert.equal(nextStep(s, BRICKS).validate, true);
  assert.equal(scoreDeclared(s).decision, 'soft');
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass', { porcelain: ' M src/a.js' }), { node: 'test' });
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass', { porcelain: ' M src/a.js' }), { node: 'review' });
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass', { porcelain: ' M src/a.js' }), { verify: true });
  const c2 = scoreDiff(s, [file('src/a.js')]);
  assert.match(c2.trailers, /^Loop-Iteration: 1\nLoop-Bricks: identify,apply,test,review\n/);
  assert.match(c2.trailers, /Loop-Tests: pass$/);
  assert.deepEqual(recordOutcome(s, BRICKS, 'done', { porcelain: '' }), { done: true });
  const t = nextStep(s, BRICKS);
  assert.equal(t.terminal, '$close');
  assert.deepEqual(t.summary.review, [{ iteration: 0, intent: 'reproduce' }, { iteration: 1, intent: 'fix rounding' }]);
});

test('a mutate node cannot be recorded before its declared score', () => {
  const s = start();
  assert.throws(() => recordOutcome(s, BRICKS, 'pass'), /reproduce modifies code: run `geneseed loop score --declared`/);
});

test('blocking before apply waits, and ok resumes', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card: { ...card, actions: ['api'] } });
  assert.equal(scoreDeclared(s).decision, 'blocking');
  assert.equal(s.status, 'awaiting');
  assert.deepEqual(nextStep(s, BRICKS).awaiting.kind, 'declared');
  assert.deepEqual(decideAwaiting(s, BRICKS, 'ok'), { resumed: true });
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { node: 'test' });
});

test('declared "no" drops the iteration back to identify with a note', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card: { ...card, actions: ['architecture'] } });
  scoreDeclared(s);
  assert.deepEqual(decideAwaiting(s, BRICKS, 'no', 'too broad'), { dropped: true });
  assert.equal(s.node, 'identify'); assert.equal(s.card, null);
  assert.deepEqual(s.notes, ['iteration 1 (declared, no): too broad']);
});

test('the diff escalates to blocking; ok commits with the actual score', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card });
  scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');
  assert.deepEqual(scoreDiff(s, [file('src/a.js'), file('src/b.js')]),
    { score: 0.8, decision: 'blocking', reasons: ['outside the write set: src/b.js'], commit: false });
  const c = decideAwaiting(s, BRICKS, 'ok');
  assert.equal(c.commit, true);
  assert.match(c.trailers, /Loop-Risk-Declared: 0\.4\nLoop-Risk-Actual: 0\.8\n.*\nLoop-Decision: blocking/s);
});

test('inner ring: 5 retries allowed, the 6th re-splits once, the next exhaustion stops', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  const drive = () => {
    recordOutcome(s, BRICKS, 'more', { card }); scoreDeclared(s);
    recordOutcome(s, BRICKS, 'pass');                        // apply → test
    for (let i = 0; i < 5; i += 1) {
      assert.deepEqual(recordOutcome(s, BRICKS, 'fail'), { node: 'apply' });   // retry i+1
      recordOutcome(s, BRICKS, 'pass');                      // apply → test
    }
    return recordOutcome(s, BRICKS, 'fail');                 // 6th return to apply
  };
  assert.deepEqual(drive(), { discard: true, resplit: true });
  assert.equal(s.node, 'identify'); assert.equal(s.resplit, true);
  assert.deepEqual(drive(), { stopped: 'apply-test exhausted its max of 5 twice in iteration 1' });
  assert.equal(s.status, 'stopped');
});

test('a read brick that changes the tree stops the loop', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1; s.snapshot = '';
  assert.deepEqual(recordOutcome(s, BRICKS, 'more', { card, porcelain: ' M x.js' }),
    { stopped: 'read-brick-wrote: identify changed the working tree' });
});

test('two empty iterations in a row stop the loop', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  const emptyUnit = () => {
    recordOutcome(s, BRICKS, 'more', { card }); scoreDeclared(s);
    recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');
    return scoreDiff(s, []);
  };
  assert.deepEqual(emptyUnit(), { empty: true, commit: false });
  assert.deepEqual(emptyUnit(), { stopped: 'two consecutive iterations produced no diff' });
});

test('prudent waits for the graph before anything runs', () => {
  const s = start('prudent');
  assert.deepEqual(nextStep(s, BRICKS), { awaiting: { kind: 'launch' }, preset: 'prudent' });
  assert.deepEqual(decideAwaiting(s, BRICKS, 'ok'), { resumed: true });
  assert.equal(nextStep(s, BRICKS).node, 'reproduce');
});

test('LOOP.md round-trips, with CRLF tolerated', () => {
  const s = start();
  const text = renderLoopFile(s);
  assert.match(text, /^# Loop — t\n\nr\n/);
  assert.deepEqual(parseLoopFile(text), s);
  assert.deepEqual(parseLoopFile(text.replace(/\n/g, '\r\n')), s);
  assert.throws(() => parseLoopFile('# nothing'), /no loop-state block/);
});

test('the preset is re-read from the state on every score (editing LOOP.md takes effect)', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card });
  s.preset = 'prudent';
  assert.equal(scoreDeclared(s).decision, 'blocking');
});

test('trailers format', () => {
  const s = start(); s.iteration = 3; s.visited = ['identify', 'apply', 'apply', 'test'];
  s.current = { declared: 0.4, decision: 'soft' }; s.tests = 'pass';
  assert.equal(trailers(s), 'Loop-Iteration: 3\nLoop-Bricks: identify,apply,test\nLoop-Risk-Declared: 0.4\n'
    + 'Loop-Risk-Actual: 0.4\nLoop-Threshold: balanced 0.2/0.6\nLoop-Decision: soft\nLoop-Tests: pass');
});

// --- Fix round 1 -----------------------------------------------------------------------------

// F1 (fix round 2 — G2): the fixture now declares `review-fix` ([apply, test, review], max 3),
// an explicit inner loop around the review -> apply cycle (a graph rule, not a runtime one: G1
// in js/loop/graph.mjs now refuses this cycle at `checkGraph` time when no such loop exists).
// `apply`/`test`'s budget is 1 + max(apply-test.max=5, review-fix.max=3) = 6, unchanged from
// before `review-fix` existed; `review`'s budget is 1 + review-fix.max = 4, new.
test('F1: review -> apply is bounded by its own declared inner loop (review-fix, max 3)', () => {
  // Since the repair-ring counter, `max: 3` is three review repairs exactly, as
  // docs/concepts/loops.md states it: the fourth review -> apply exhausts review-fix. The node
  // budget alone let a fourth one through, because apply's budget is widened by apply-test.
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card }); scoreDeclared(s);
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { node: 'test' }); // apply -> test
  for (let i = 0; i < 3; i += 1) {
    assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { node: 'review' }); // test -> review
    assert.deepEqual(recordOutcome(s, BRICKS, 'fail'), { node: 'apply' });  // review repair i+1
    assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { node: 'test' });   // apply -> test
  }
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { node: 'review' });
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail'), { discard: true, resplit: true }); // 4th repair
  assert.equal(s.node, 'identify'); assert.equal(s.resplit, true);
  assert.deepEqual(s.notes, ['iteration 1: review-fix exhausted its max of 3; re-split once']);
});

// F1: dropping the `from !== h` condition bounds an edge from the head back into itself.
test('F1: an edge from the iteration head back into itself closes the unit, not an infinite loop', () => {
  const bricks = new Map([
    brick('identify', 'read', ['loop', 'done']), brick('apply', 'mutate', ['pass']),
  ]);
  const graph = {
    name: 'g', description: 'd', nodes: ['identify', 'apply'], start: 'identify',
    edges: [
      { from: 'identify', on: 'loop', to: 'identify' }, { from: 'identify', on: 'done', to: '$close' },
      { from: 'apply', on: 'pass', to: '$close' },
    ],
    loops: [{ name: 'iterations', nodes: ['identify', 'apply'], max: 20, iteration: true }],
  };
  const s = initState({ title: 't', requirement: 'r', graph, preset: 'balanced' });
  assert.equal(s.iteration, 1); // start is inside the iteration loop
  assert.deepEqual(recordOutcome(s, bricks, 'loop'), { node: 'identify' });
  assert.equal(s.iteration, 2); // the self-edge closed the unit instead of looping forever
});

// F2: LOOP.md is dropped from the scored diff before the write-set check and the empty check.
test('F2: scoreDiff drops LOOP.md rows before the write-set check and scoring', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card }); scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');
  const result = scoreDiff(s, [file('LOOP.md'), file('src/a.js')]);
  assert.equal(result.commit, true);
  assert.match(result.trailers, /Loop-Risk-Declared: 0\.4\nLoop-Risk-Actual: 0\.4/);
});

test('F2: a diff of only LOOP.md counts as empty', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card }); scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');
  assert.deepEqual(scoreDiff(s, [file('LOOP.md')]), { empty: true, commit: false });
});

test('F2: a read-brick porcelain that only touches LOOP.md does not stop the loop', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1; s.snapshot = '';
  assert.deepEqual(recordOutcome(s, BRICKS, 'more', { card, porcelain: ' M LOOP.md' }), { node: 'apply' });
});

// Fix round 1, item 3: `writeLoopFile`'s atomic writer leaves a `LOOP.md.tmp` sibling for the
// instant between the write and the rename — ordinarily invisible, but a lingering one (a crash
// in that window) must not pollute the scored diff or the read-brick porcelain check, exactly
// like LOOP.md itself.
test('a lingering LOOP.md.tmp is dropped from the scored diff, same as LOOP.md', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card }); scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');
  const result = scoreDiff(s, [file('LOOP.md'), file('LOOP.md.tmp'), file('src/a.js')]);
  assert.equal(result.commit, true);
  assert.match(result.trailers, /Loop-Risk-Declared: 0\.4\nLoop-Risk-Actual: 0\.4/);
});

test('a diff of only LOOP.md and LOOP.md.tmp counts as empty', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card }); scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');
  assert.deepEqual(scoreDiff(s, [file('LOOP.md'), file('LOOP.md.tmp')]), { empty: true, commit: false });
});

test('a read-brick porcelain that only touches LOOP.md.tmp does not stop the loop', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1; s.snapshot = '';
  assert.deepEqual(recordOutcome(s, BRICKS, 'more', { card, porcelain: '?? LOOP.md.tmp' }), { node: 'apply' });
});

// A factory run keeps FACTORY.md beside LOOP.md in the same worktree and rewrites it on every
// `geneseed factory` action: to a child loop it is engine bookkeeping like LOOP.md, so neither a
// read brick's porcelain check nor the scored diff sees it.
test('FACTORY.md and FACTORY.md.tmp are engine files: filtered from porcelain and from the scored diff', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1; s.snapshot = '';
  assert.deepEqual(recordOutcome(s, BRICKS, 'more', { card, porcelain: ' M FACTORY.md\n?? FACTORY.md.tmp' }), { node: 'apply' });
  scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');
  assert.deepEqual(scoreDiff(s, [file('FACTORY.md'), file('FACTORY.md.tmp')]), { empty: true, commit: false });
});

// `initState`'s `notes` seed a loop a factory re-enters after a failure (its carry, D16); the
// default stays the empty list every existing loop starts with.
test('initState starts with the notes it is given, and none by default', () => {
  assert.deepEqual(start().notes, []);
  const seeded = ['carried: CI red on test/a.test.js'];
  const s = initState({ title: 't', requirement: 'r', graph: bugfix(), notes: seeded });
  assert.deepEqual(s.notes, ['carried: CI red on test/a.test.js']);
  s.notes.push('x');
  assert.deepEqual(seeded, ['carried: CI red on test/a.test.js'], 'the caller\'s list is copied, not shared');
});

// F3: rejecting the setup unit (iteration 0, start outside the iteration loop) stops the loop —
// there is no "back to the head" to reset into.
test('F3: rejecting the setup unit stops the loop instead of resetting it', () => {
  const s = start(); // node: 'reproduce', iteration: 0
  assert.deepEqual(scoreDeclared(s, { actions: ['architecture'], writeSet: ['t.js'] }).decision, 'blocking');
  assert.deepEqual(decideAwaiting(s, BRICKS, 'no', 'wrong bug'), { stopped: 'setup rejected: wrong bug' });
  assert.equal(s.status, 'stopped');
});

// F4: an amended actual verdict keeps the decision at blocking and says so in the trailers; the
// retry budget (counters) restarts since the user changed what the unit does.
test('F4: an amended actual verdict renders "blocking (amended)" in the trailers', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card });
  scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');
  assert.deepEqual(scoreDiff(s, [file('src/a.js'), file('src/b.js')]),
    { score: 0.8, decision: 'blocking', reasons: ['outside the write set: src/b.js'], commit: false });
  assert.deepEqual(decideAwaiting(s, BRICKS, 'amend', 'keep b.js out'), { resumed: true });
  assert.deepEqual(s.counters, {});
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { node: 'test' });
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { node: 'review' });
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { verify: true });
  const c = scoreDiff(s, [file('src/a.js')]);
  assert.equal(c.commit, true);
  assert.match(c.trailers, /Loop-Risk-Actual: 0\.4/);
  assert.match(c.trailers, /Loop-Decision: blocking \(amended\)/);
});

// F5: a unit that reaches the head with no mutate node visited (a read-only setup brick) closes
// without a verify step — it never touched the tree, so there is nothing to diff.
test('F5: a read-only setup unit closes without asking for a diff score', () => {
  const bricks = new Map([
    brick('plan', 'read', ['pass']), brick('identify', 'read', ['more', 'done']),
    brick('apply', 'mutate', ['pass']), brick('test', 'read', ['pass']),
  ]);
  const graph = {
    name: 'g', description: 'd', nodes: ['plan', 'identify', 'apply', 'test'], start: 'plan',
    edges: [
      { from: 'plan', on: 'pass', to: 'identify' },
      { from: 'identify', on: 'more', to: 'apply' }, { from: 'identify', on: 'done', to: '$close' },
      { from: 'apply', on: 'pass', to: 'test' }, { from: 'test', on: 'pass', to: 'identify' },
    ],
    loops: [{ name: 'iterations', nodes: ['identify', 'apply', 'test'], max: 20, iteration: true }],
  };
  const s = initState({ title: 't', requirement: 'r', graph, preset: 'balanced' });
  assert.equal(s.iteration, 0);
  assert.deepEqual(recordOutcome(s, bricks, 'pass'), { node: 'identify' });
  assert.equal(s.iteration, 1);
});

// F5: an empty diff on a closing unit finishes it as done, even mid-way through a would-be
// two-empty-iterations stop.
test('F5: an empty diff on a closing unit finishes it as done, not as a stop', () => {
  const bricks = new Map([
    brick('identify', 'read', ['more', 'done']), brick('apply', 'mutate', ['pass']),
  ]);
  const graph = {
    name: 'g', description: 'd', nodes: ['identify', 'apply'], start: 'identify',
    edges: [
      { from: 'identify', on: 'more', to: 'apply' }, { from: 'identify', on: 'done', to: '$close' },
      { from: 'apply', on: 'pass', to: '$close' },
    ],
    loops: [{ name: 'iterations', nodes: ['identify', 'apply'], max: 20, iteration: true }],
  };
  const s = initState({ title: 't', requirement: 'r', graph, preset: 'balanced' });
  s.node = 'identify'; s.iteration = 1; s.emptyStreak = 1; // would stop on a plain 2nd empty diff
  recordOutcome(s, bricks, 'more', { card: { actions: ['logic'], writeSet: ['a.js'], intent: 'x' } });
  scoreDeclared(s);
  assert.deepEqual(recordOutcome(s, bricks, 'pass'), { verify: true });
  assert.equal(s.closing, true);
  assert.deepEqual(scoreDiff(s, []), { empty: true, commit: false });
  assert.equal(s.status, 'done');
});

// F5: parseLoopFile must find the LAST end marker, so a title/requirement that happens to
// contain the literal marker text still parses.
test('F5: parseLoopFile uses the last end marker, tolerating one earlier in the title', () => {
  const s = start();
  s.title = 'fix <!-- loop-state:end --> rendering';
  const text = renderLoopFile(s);
  assert.deepEqual(parseLoopFile(text), s);
});

// F5: a malformed `contracts` field fails loudly instead of silently miscomputing risk.
test('F5: scoreDiff rejects a non-array contracts field', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card }); scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');
  s.contracts = 'not-an-array';
  assert.throws(() => scoreDiff(s, [file('src/a.js')]), /LOOP\.md: contracts must be a list of file paths or globs/);
});

// F6 (Task 5 controller amendment): the read-only-unit-reaches-head path in `recordOutcome`
// calls `finishUnit(state, false)`, which can itself hit the iteration ceiling and stop the
// loop — the return value must report that stop, not the head node `finishUnit` was about to
// set. A one-node self-looping read brick with a ceiling of 1 hits the stop on its first entry.
test('F6: a read-only unit that re-enters the head and hits the iteration ceiling reports the stop', () => {
  const bricks = new Map([brick('identify', 'read', ['loop', 'done'])]);
  const graph = {
    name: 'g', description: 'd', nodes: ['identify'], start: 'identify',
    edges: [
      { from: 'identify', on: 'loop', to: 'identify' }, { from: 'identify', on: 'done', to: '$close' },
    ],
    loops: [{ name: 'iterations', nodes: ['identify'], max: 1, iteration: true }],
  };
  const s = initState({ title: 't', requirement: 'r', graph, preset: 'balanced' });
  assert.equal(s.iteration, 1);
  assert.deepEqual(recordOutcome(s, bricks, 'loop'), { stopped: 'iteration ceiling of 1 reached' });
  assert.equal(s.status, 'stopped');
});

// --- Final review ----------------------------------------------------------------------------

// I1: amending a blocked SETUP diff re-runs the setup brick (graph.start), not the iteration's
// first mutate node — the setup unit's work is a reproduction test, not the fix.
test('I1: an amended setup diff resumes at graph.start, not at the iteration\'s first mutate node', () => {
  const s = start(); // node: 'reproduce', iteration: 0
  scoreDeclared(s, { actions: ['new-file'], writeSet: ['test/a.test.js'], intent: 'reproduce' });
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { verify: true });
  assert.deepEqual(scoreDiff(s, [file('test/a.test.js'), file('src/b.js')]),
    { score: 0.8, decision: 'blocking', reasons: ['outside the write set: src/b.js'], commit: false });
  assert.deepEqual(decideAwaiting(s, BRICKS, 'amend', 'test only'), { resumed: true });
  assert.equal(s.node, 'reproduce');
  assert.equal(s.iteration, 0);
});

// I1: an inner loop exhausted during setup has no head to re-split into (the head belongs to
// the iterations that come after setup), so it stops the loop by name instead.
test('I1: exhausting an inner loop during setup stops the loop instead of jumping to the head', () => {
  const g = bugfix();
  g.edges.find((e) => e.from === 'reproduce' && e.on === 'fail').to = 'reproduce';
  g.loops.push({ name: 'repro', nodes: ['reproduce'], max: 2 });
  const s = initState({ title: 't', requirement: 'r', graph: g, preset: 'balanced' });
  scoreDeclared(s, { actions: ['new-file'], writeSet: ['test/a.test.js'], intent: 'reproduce' });
  // `max: 2` is two repairs: the start node's first run is not a re-entry, and the repair-ring
  // counter charges each reproduce -> reproduce edge to `repro`, so the third one exhausts it.
  for (let i = 0; i < 2; i += 1) assert.deepEqual(recordOutcome(s, BRICKS, 'fail'), { node: 'reproduce' });
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail'), { stopped: 'setup repro exhausted its max of 2' });
  assert.equal(s.status, 'stopped');
});

// M2: once the unit has closed (pendingVerify), a declared score would rewrite the card of a unit
// whose diff has not been scored yet; it is refused with the same message `record` gives.
test('M2: scoreDeclared is refused while the iteration waits for its diff score', () => {
  const s = start();
  scoreDeclared(s, { actions: ['new-file'], writeSet: ['test/a.test.js'], intent: 'reproduce' });
  recordOutcome(s, BRICKS, 'pass');
  assert.throws(() => scoreDeclared(s, { actions: ['logic'] }),
    { message: 'the iteration is closed: run `geneseed loop score --diff` first' });
});

// Fix round 1, item 3: `writeLoopFile` writes `<file>.tmp` then renames — no `.tmp` sibling
// survives a successful write, and the result round-trips through `parseLoopFile` byte for
// byte with what `renderLoopFile` would have written directly. Also covers overwriting an
// existing LOOP.md (the `init`/`withState` call sites both rewrite one that already exists
// on every action after the first).
test('writeLoopFile writes atomically: no .tmp sibling survives, and the state round-trips', () => {
  const sb = makeSandbox('loopstate-');
  try {
    const s = start();
    const file = path.join(sb.path, 'LOOP.md');
    writeLoopFile(file, s);
    assert.ok(existsSync(file));
    assert.ok(!existsSync(`${file}.tmp`), 'the atomic writer must not leave its tmp file behind');
    // `writeText` (the writer `writeLoopFile` goes through) translates `\n` to the platform's
    // line separator, so the bytes on disk are CRLF on Windows while `renderLoopFile` returns
    // bare `\n` — compared through `parseLoopFile`, which tolerates both, not byte for byte.
    assert.deepEqual(parseLoopFile(readFileSync(file, 'utf8')), s);

    // Overwrite: a second write (a later action, a changed preset) replaces the file cleanly.
    const s2 = { ...s, preset: 'aggressive' };
    writeLoopFile(file, s2);
    assert.ok(!existsSync(`${file}.tmp`));
    assert.deepEqual(parseLoopFile(readFileSync(file, 'utf8')), s2);
  } finally { sb.cleanup(); }
});

test('initState refuses an inherited Object key as a preset — PRESETS[preset] is truthy for these', () => {
  for (const bad of ['constructor', 'toString', '__proto__']) {
    assert.throws(() => initState({ title: 't', requirement: 'r', graph: bugfix(), preset: bad }),
      new RegExp(`unknown preset ${JSON.stringify(bad)}`), bad);
  }
});

// Fix round 2, item 2: a rename that fails with a transient Windows lock (EPERM/EACCES/EBUSY —
// an AV scanner or editor briefly holding the handle) is retried up to 3 times with a short
// synchronous back-off, not surfaced on the first failure.
test('renameWithRetry retries a transient lock and succeeds once the lock clears', () => {
  let calls = 0;
  const renameFn = () => {
    calls += 1;
    if (calls < 3) { const e = new Error('busy'); e.code = 'EBUSY'; throw e; }
  };
  renameWithRetry('a.tmp', 'a', renameFn);
  assert.equal(calls, 3);
});

test('renameWithRetry gives up after 3 attempts, removes the temp file, and rethrows', () => {
  const sb = makeSandbox('loopstate-');
  try {
    const tmp = path.join(sb.path, 'a.tmp');
    writeFileSync(tmp, 'x');
    let calls = 0;
    const renameFn = () => { calls += 1; const e = new Error('busy'); e.code = 'EBUSY'; throw e; };
    assert.throws(() => renameWithRetry(tmp, path.join(sb.path, 'a'), renameFn), { code: 'EBUSY' });
    assert.equal(calls, 3);
    assert.ok(!existsSync(tmp), 'the temp file must be removed on final failure');
  } finally { sb.cleanup(); }
});

test('renameWithRetry does not retry a non-transient error, and still removes the temp file', () => {
  const sb = makeSandbox('loopstate-');
  try {
    const tmp = path.join(sb.path, 'a.tmp');
    writeFileSync(tmp, 'x');
    let calls = 0;
    const renameFn = () => { calls += 1; const e = new Error('nope'); e.code = 'ENOENT'; throw e; };
    assert.throws(() => renameWithRetry(tmp, path.join(sb.path, 'a'), renameFn), { code: 'ENOENT' });
    assert.equal(calls, 1, 'a non-retryable error must not be retried');
    assert.ok(!existsSync(tmp));
  } finally { sb.cleanup(); }
});

// --- record --note: findings that survive the unit --------------------------------------------

// A setup read brick's output is otherwise dropped (`finishUnit` → `resetUnit` clears `card`,
// and only `decideAwaiting`/`exhaust` push to `notes`). `recordOutcome`'s `note` option is the
// fix: pushed before the transition, so a read-only setup unit's note is still in `notes` after
// it closes into iteration 1, and the next brick's `next` result hands it back.
test('N1: a note on a read setup brick survives the unit close, and next returns it', () => {
  const bricks = new Map([
    brick('plan', 'read', ['pass']), brick('identify', 'read', ['more', 'done']),
    brick('apply', 'mutate', ['pass']), brick('test', 'read', ['pass']),
  ]);
  const graph = {
    name: 'g', description: 'd', nodes: ['plan', 'identify', 'apply', 'test'], start: 'plan',
    edges: [
      { from: 'plan', on: 'pass', to: 'identify' },
      { from: 'identify', on: 'more', to: 'apply' }, { from: 'identify', on: 'done', to: '$close' },
      { from: 'apply', on: 'pass', to: 'test' }, { from: 'test', on: 'pass', to: 'identify' },
    ],
    loops: [{ name: 'iterations', nodes: ['identify', 'apply', 'test'], max: 20, iteration: true }],
  };
  const s = initState({ title: 't', requirement: 'r', graph, preset: 'balanced' });
  assert.equal(s.iteration, 0);
  assert.deepEqual(recordOutcome(s, bricks, 'pass', { note: 'iteration 1\niteration 2' }), { node: 'identify' });
  assert.equal(s.iteration, 1); // the setup unit closed (read-only: no diff to score)
  assert.deepEqual(s.notes, ['iteration 0 (plan): iteration 1\niteration 2']);
  assert.deepEqual(nextStep(s, bricks).notes, ['iteration 0 (plan): iteration 1\niteration 2']);
});

// A `review` `fail`'s findings are otherwise lost — `apply` only gets `card` and `notes`, and
// nothing stores what `review` found. `--note` on the `record` that reports `fail` is how those
// findings reach `apply`'s `next` result.
test('N2: a note on review fail reaches apply\'s next result', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card }); scoreDeclared(s);
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { node: 'test' });   // apply -> test
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { node: 'review' }); // test -> review
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail', { note: 'src/a.js:10 off by one' }), { node: 'apply' });
  assert.deepEqual(s.notes, ['iteration 1 (review): src/a.js:10 off by one']);
  assert.deepEqual(nextStep(s, BRICKS).notes, ['iteration 1 (review): src/a.js:10 off by one']);
});

// No note passed (the default `''`) pushes nothing — every prior scenario's exact `notes` arrays
// stay exact, not silently prefixed with an empty entry.
test('N3: recordOutcome with no note pushes nothing to notes', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card });
  assert.deepEqual(s.notes, []);
});

// ---------------------------------------------------------------------------------------------
// G2 — the human gate. A `gate: human` brick's outcome (and note) is recorded, then the
// transition is HELD: `awaiting: {kind: 'gate', node, outcome, note?}` whatever the preset and
// the score. `ok` follows the held edge; `no` stops; `amend` re-runs the same node (its
// validation kept), at most 3 times per node per iteration (a new card gets its own 3). Every answer leaves a note; a passed gate
// also lands in the unit's trailers (`Loop-Gates`) and history. ORDER on one mutate brick: the
// declared score's blocking stop comes first, at its usual point before the brick runs; the
// gate after its outcome; the diff's blocking stop after the gate releases the transition — so
// nothing is scored, committed, re-split or stopped by the transition before the user answers.
const GB = new Map([
  ...BRICKS,
  ['draft', { name: 'draft', effect: 'read', outcomes: ['pass', 'fail'], agent: 'architect', skill: null, gate: 'human', body: 'do draft', available: true }],
  ['write', { name: 'write', effect: 'mutate', outcomes: ['pass', 'fail'], agent: 'developer', skill: null, gate: 'human', body: 'do write', available: true }],
]);
// setup: draft (read, gated); iterations: identify -> write (mutate, gated) -> identify,
// with write's `fail` retrying itself inside the `rewrite` ring (max 1).
const gated = () => ({
  name: 'gated', description: 'd', nodes: ['draft', 'identify', 'write'], start: 'draft',
  edges: [
    { from: 'draft', on: 'pass', to: 'identify' }, { from: 'draft', on: 'fail', to: '$stop' },
    { from: 'identify', on: 'more', to: 'write' }, { from: 'identify', on: 'done', to: '$close' },
    { from: 'write', on: 'pass', to: 'identify' }, { from: 'write', on: 'fail', to: 'write' },
  ],
  loops: [
    { name: 'iterations', nodes: ['identify', 'write'], max: 20, iteration: true },
    { name: 'rewrite', nodes: ['write'], max: 1 },
  ],
});
const gstart = (preset = 'balanced') => initState({ title: 't', requirement: 'r', graph: gated(), preset });
const atWrite = (s, actions = ['logic']) => {
  s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, GB, 'more', { card: { intent: 'w', writeSet: ['src/a.js'], actions } });
  return scoreDeclared(s);
};

test('G2: a gate holds the transition; ok follows the held edge', () => {
  const s = gstart();
  assert.deepEqual(recordOutcome(s, GB, 'pass', { note: 'ADR at /tmp/adr.md' }),
    { awaiting: { kind: 'gate', node: 'draft', outcome: 'pass', note: 'ADR at /tmp/adr.md' } });
  assert.equal(s.status, 'awaiting'); assert.equal(s.node, 'draft'); assert.equal(s.iteration, 0);
  assert.deepEqual(nextStep(s, GB), { awaiting: { kind: 'gate', node: 'draft', outcome: 'pass', note: 'ADR at /tmp/adr.md' }, preset: 'balanced' });
  assert.throws(() => recordOutcome(s, GB, 'pass'), /the loop is awaiting, not running/);
  assert.deepEqual(decideAwaiting(s, GB, 'ok'), { node: 'identify' });
  assert.equal(s.iteration, 1); assert.equal(s.status, 'running');
  assert.deepEqual(s.notes, ['iteration 0 (draft): ADR at /tmp/adr.md', 'iteration 0 (gate at draft, ok)']);
});

test('G2: no stops with the gate named; ok on a held $stop edge stops as the brick reported', () => {
  const s = gstart();
  recordOutcome(s, GB, 'pass');
  assert.deepEqual(s.awaiting, { kind: 'gate', node: 'draft', outcome: 'pass' });
  assert.deepEqual(decideAwaiting(s, GB, 'no', 'wrong option'), { stopped: 'gate rejected at draft: wrong option' });
  assert.deepEqual(s.notes, ['iteration 0 (gate at draft, no): wrong option']);
  const t = gstart();
  recordOutcome(t, GB, 'fail');
  assert.equal(t.status, 'awaiting');
  assert.deepEqual(decideAwaiting(t, GB, 'ok'), { stopped: 'draft reported fail' });
  const u = gstart(); recordOutcome(u, GB, 'pass');
  assert.deepEqual(decideAwaiting(u, GB, 'no'), { stopped: 'gate rejected at draft' });
});

test('G2: amend re-runs the same node, three times at most; the 4th amend stops', () => {
  const s = gstart();
  for (let i = 1; i <= 3; i += 1) {
    recordOutcome(s, GB, 'pass');
    assert.deepEqual(decideAwaiting(s, GB, 'amend', `tighten ${i}`), { resumed: true });
    assert.equal(s.node, 'draft'); assert.equal(s.status, 'running');
  }
  recordOutcome(s, GB, 'pass');
  assert.deepEqual(decideAwaiting(s, GB, 'amend', 'again'), { stopped: 'gate amended 3 times at draft' });
  assert.deepEqual(s.notes, [
    'iteration 0 (gate at draft, amend): tighten 1', 'iteration 0 (gate at draft, amend): tighten 2',
    'iteration 0 (gate at draft, amend): tighten 3', 'iteration 0 (gate at draft, amend): again',
  ]);
});

test('G2: an amended mutate gate keeps its validation, and the passed gate reaches the trailers', () => {
  const s = gstart();
  assert.equal(atWrite(s).decision, 'soft');
  assert.deepEqual(recordOutcome(s, GB, 'pass').awaiting, { kind: 'gate', node: 'write', outcome: 'pass' });
  decideAwaiting(s, GB, 'amend', 'rename it');
  assert.equal(s.validated, true);
  assert.equal(nextStep(s, GB).validate, false);
  recordOutcome(s, GB, 'pass');                      // no second score --declared needed
  // The held edge closes the unit: the diff is scored only now, after the answer.
  assert.equal(s.pendingVerify, false);
  assert.deepEqual(decideAwaiting(s, GB, 'ok'), { verify: true });
  const c = scoreDiff(s, [file('src/a.js')]);
  assert.equal(c.trailers, [
    'Loop-Iteration: 1', 'Loop-Bricks: identify,write', 'Loop-Risk-Declared: 0.4', 'Loop-Risk-Actual: 0.4',
    'Loop-Threshold: balanced 0.2/0.6', 'Loop-Decision: soft', 'Loop-Tests: n/a', 'Loop-Gates: write',
  ].join('\n'));
  assert.deepEqual(s.history.at(-1).gates, ['write']);
});

test('G2: the gate fires under aggressive with a silent score', () => {
  const s = gstart('aggressive');
  assert.equal(atWrite(s, ['format']).decision, 'silent');
  assert.equal(recordOutcome(s, GB, 'pass').awaiting.kind, 'gate');
});

test('G2: declared blocking first, then the gate, on the same brick', () => {
  const s = gstart();
  assert.equal(atWrite(s, ['api']).decision, 'blocking');
  assert.equal(nextStep(s, GB).awaiting.kind, 'declared');
  assert.deepEqual(decideAwaiting(s, GB, 'ok'), { resumed: true });
  assert.equal(recordOutcome(s, GB, 'pass').awaiting.kind, 'gate');
  assert.deepEqual(decideAwaiting(s, GB, 'ok'), { verify: true });
});

test('G2: a ring exhausted by the held edge re-splits only after ok', () => {
  const s = gstart(); atWrite(s);                                           // identify -> write: entry 1 of 2
  recordOutcome(s, GB, 'fail');
  assert.deepEqual(decideAwaiting(s, GB, 'ok'), { node: 'write' });       // entry 2 of 2 (rewrite max 1)
  assert.deepEqual(recordOutcome(s, GB, 'fail').awaiting, { kind: 'gate', node: 'write', outcome: 'fail' });
  assert.equal(s.resplit, false);
  assert.deepEqual(decideAwaiting(s, GB, 'ok'), { discard: true, resplit: true });
});

// The amend cap is per node PER ITERATION: the next iteration's card is a new draft with its
// own three amends, so a long run is not stopped by amends spent on earlier, accepted units.
test('G2: the amend cap resets for the same node in the next iteration', () => {
  const s = gstart(); atWrite(s);
  for (let i = 1; i <= 3; i += 1) { recordOutcome(s, GB, 'pass'); decideAwaiting(s, GB, 'amend', `a${i}`); }
  recordOutcome(s, GB, 'pass');
  assert.deepEqual(decideAwaiting(s, GB, 'ok'), { verify: true });
  scoreDiff(s, [file('src/a.js')]);
  assert.equal(s.iteration, 2);
  recordOutcome(s, GB, 'more', { card: { intent: 'w2', writeSet: ['src/a.js'], actions: ['logic'] } });
  scoreDeclared(s);
  recordOutcome(s, GB, 'pass');
  assert.deepEqual(decideAwaiting(s, GB, 'amend', 'b1'), { resumed: true });
  assert.deepEqual(s.gateAmends, { 'write@1': 3, 'write@2': 1 });
});

// `gateOn` holds only the listed outcomes: the rest follow their edge at once, ungated.
test('G2: gateOn holds only its listed outcomes', () => {
  const B = new Map([...GB, ['draft', { ...GB.get('draft'), gateOn: ['pass'] }]]);
  const s = gstart();
  assert.deepEqual(recordOutcome(s, B, 'fail'), { stopped: 'draft reported fail' });
  const t = gstart();
  assert.deepEqual(recordOutcome(t, B, 'pass').awaiting, { kind: 'gate', node: 'draft', outcome: 'pass' });
});

// A gate amend restarts the unit's ring budget, as an `actual` amend does: the amendment changes
// what the unit does. architecture-decision: 2 real challenge failures + 2 amends (each routed
// back through adr-draft) would exceed challenge-fix's max 3 without the reset — no re-split now.
test('G2: a gate amend restarts the ring budget; architecture-decision survives 2 fails + 2 amends', () => {
  const { bricks, templates } = loadCatalog({ projectRoot: null, globalLevel: false });
  const s = initState({ title: 't', requirement: 'r', graph: templates.get('architecture-decision') });
  recordOutcome(s, bricks, 'more', { card: { intent: 'ADR', writeSet: ['docs/adr/0001-x.md'], actions: ['new-file'] } });
  scoreDeclared(s);
  for (let i = 0; i < 2; i += 1) { recordOutcome(s, bricks, 'pass'); recordOutcome(s, bricks, 'fail'); }   // 2 real fails
  for (let i = 0; i < 2; i += 1) {
    assert.deepEqual(recordOutcome(s, bricks, 'pass'), { node: 'adr-challenge' });                         // adr-draft
    assert.equal(recordOutcome(s, bricks, 'pass').awaiting.kind, 'gate');
    assert.deepEqual(decideAwaiting(s, bricks, 'amend', `amend ${i}`), { resumed: true });
    assert.deepEqual(s.counters, {});
    assert.deepEqual(recordOutcome(s, bricks, 'fail'), { node: 'adr-draft' });                            // the amendment is a finding
  }
  assert.equal(s.resplit, false);
  recordOutcome(s, bricks, 'pass'); recordOutcome(s, bricks, 'pass');
  assert.deepEqual(decideAwaiting(s, bricks, 'ok'), { verify: true });
});

// A gate passed twice in one unit is listed once, as Loop-Bricks lists a node once.
test('G2: a gate passed twice in one unit appears once in Loop-Gates', () => {
  const s = gstart(); atWrite(s);
  recordOutcome(s, GB, 'fail'); decideAwaiting(s, GB, 'ok');             // write -> write
  recordOutcome(s, GB, 'pass');
  assert.deepEqual(decideAwaiting(s, GB, 'ok'), { verify: true });
  assert.match(scoreDiff(s, [file('src/a.js')]).trailers, /\nLoop-Gates: write$/);
  assert.deepEqual(s.history.at(-1).gates, ['write']);
});

// G5: a template's `contracts` globs are copied into the state at init, followed by any extra
// ones `loop init --contracts` passes; the diff score matches them as globs.
test('G5: graph contracts are copied at init, extra ones appended, and match as globs', () => {
  const s = initState({ title: 't', requirement: 'r', graph: { ...bugfix(), contracts: ['api/**'] }, contracts: ['proto/*.proto'] });
  assert.deepEqual(s.contracts, ['api/**', 'proto/*.proto']);
  assert.deepEqual(start().contracts, []);
  s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card: { ...card, writeSet: ['proto/u.proto'] } });
  scoreDeclared(s); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');
  assert.deepEqual(scoreDiff(s, [file('proto/u.proto')]),
    { score: 0.8, decision: 'blocking', reasons: ['contract files: proto/u.proto'], commit: false });
});

// G6: the graph's `ignoreDeletions` reaches the diff score.
test('G6: a graph\'s ignoreDeletions keeps a lockfile\'s deletions out of the count', () => {
  const s = initState({ title: 't', requirement: 'r', graph: { ...bugfix(), ignoreDeletions: ['**/package-lock.json'] } });
  s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card: { ...card, writeSet: ['package-lock.json'] } });
  scoreDeclared(s); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');
  assert.equal(scoreDiff(s, [file('package-lock.json', 900)]).commit, true);
});

// done-check verifies identify's `done` (feature, spec-first-feature): `fail` goes back to the
// head as a read-only unit — no commit, one iteration spent, its note kept for identify; `pass`
// closes the loop.
test('feature: identify done is verified by done-check; fail costs one iteration, pass closes', () => {
  const { bricks, templates } = loadCatalog({ projectRoot: null, globalLevel: false });
  const s = initState({ title: 't', requirement: 'r', graph: templates.get('feature') });
  recordOutcome(s, bricks, 'pass');                                                 // plan
  assert.equal(s.iteration, 1);
  assert.deepEqual(recordOutcome(s, bricks, 'done'), { node: 'done-check' });
  assert.deepEqual(recordOutcome(s, bricks, 'fail', { note: '/tmp/unmet.txt' }), { node: 'identify' });
  assert.equal(s.iteration, 2);
  assert.deepEqual(s.history, []);
  assert.deepEqual(s.notes, ['iteration 1 (done-check): /tmp/unmet.txt']);
  recordOutcome(s, bricks, 'done');
  assert.deepEqual(recordOutcome(s, bricks, 'pass'), { done: true });
  assert.equal(s.status, 'done');
});

// spec-first-feature's spec is a human gate on both outcomes: a `fail` (open questions) waits so
// the user can answer them with `amend`; the spec that passes is committed as iteration 0.
test('spec-first-feature: the spec gate holds fail for answers, then commits the passed spec', () => {
  const { bricks, templates } = loadCatalog({ projectRoot: null, globalLevel: false });
  const s = initState({ title: 't', requirement: 'r', graph: templates.get('spec-first-feature') });
  scoreDeclared(s, { actions: ['new-file'], writeSet: ['specs/x/spec.md'] });
  assert.deepEqual(recordOutcome(s, bricks, 'fail', { note: '/tmp/q.txt' }).awaiting,
    { kind: 'gate', node: 'spec', outcome: 'fail', note: '/tmp/q.txt' });
  assert.deepEqual(decideAwaiting(s, bricks, 'amend', 'EUR only'), { resumed: true });
  assert.equal(s.node, 'spec');
  assert.equal(recordOutcome(s, bricks, 'pass').awaiting.kind, 'gate');
  assert.deepEqual(decideAwaiting(s, bricks, 'ok'), { verify: true });
  const r = scoreDiff(s, [file('specs/x/spec.md')]);
  assert.equal(r.commit, true);
  assert.match(r.trailers, /\nLoop-Gates: spec$/);
  assert.equal(s.node, 'identify');
});

// A template's rules are its own `rules` array (remove-dead-code's cited proof, fix-flaky-tests'
// "no retries"): `next` hands them to every brick as `rules`, not only to identify through
// LOOP.md. The description is only the catalogue blurb and is never sent as rules: a graph with
// no `rules`, or an empty one, has no `rules` key at all.
test('next hands the graph rules to every brick; no rules or empty rules, no key; never the description', () => {
  const s = initState({ title: 't', requirement: 'r', graph: { ...bugfix(), rules: ['cite the proof', 'no retries'] } });
  assert.deepEqual(nextStep(s, BRICKS).rules, ['cite the proof', 'no retries']);
  const t = start();
  assert.equal(t.graph.description, 'd');
  assert.equal(Object.hasOwn(nextStep(t, BRICKS), 'rules'), false);
  const u = initState({ title: 't', requirement: 'r', graph: { ...bugfix(), rules: [] } });
  assert.equal(Object.hasOwn(nextStep(u, BRICKS), 'rules'), false);
});

// A card is the model's JSON, so recordOutcome checks its shape before it stores anything:
// `actions` and `writeSet` are lists of strings, `intent` (when given) a string. A string
// writeSet used to be stored as-is and only throw inside `score --diff`, with pendingVerify
// already set — a wedged loop `score --declared` then refuses to touch. Each row: the card, the
// refusal, and the state left byte-identical (nothing moved, not even the snapshot).
test('recordOutcome refuses a malformed card before mutating anything', () => {
  const rows = [
    ['["logic"]', 'the card must be a JSON object'],
    ['{"intent":"x","writeSet":"src/a.js","actions":["logic"]}', "the card's writeSet must be a list of strings"],
    ['{"intent":"x","actions":["logic"]}', "the card's writeSet must be a list of strings"],
    ['{"intent":"x","writeSet":["src/a.js"],"actions":"logic"}', "the card's actions must be a list of strings"],
    ['{"intent":"x","writeSet":["src/a.js",3],"actions":["logic"]}', "the card's writeSet must be a list of strings"],
    ['{"intent":7,"writeSet":["src/a.js"],"actions":["logic"]}', "the card's intent must be a string"],
  ];
  for (const [json, message] of rows) {
    const s = start();
    scoreDeclared(s, { actions: ['new-file'], writeSet: ['test/a.test.js'], intent: 'reproduce' });
    recordOutcome(s, BRICKS, 'pass', { porcelain: '?? test/a.test.js' });
    scoreDiff(s, [file('test/a.test.js')]);
    const before = JSON.stringify(s);
    assert.throws(() => recordOutcome(s, BRICKS, 'more', { card: JSON.parse(json), porcelain: ' M x' }), { message }, json);
    assert.equal(JSON.stringify(s), before, json);
  }
});

// isSetupUnit is `iteration === 0`: initState starts at 0 only when graph.start is outside the
// iteration loop, and starts at 1 (never 0) when it is inside — this row pins that half.
test('initState starts at iteration 1 when graph.start is the iteration head, and lists gateAmends', () => {
  const g = { ...bugfix(), start: 'identify' };
  const s = initState({ title: 't', requirement: 'r', graph: g });
  assert.equal(s.iteration, 1);
  assert.deepEqual(s.gateAmends, {});
});

// --- Verification bundle (Devoxx 2026: arXiv 2607.24604, "Looping Is Not Reliability") -------

// A repair ring's `max` binds its own repair edge, not only the shared node budget. The edge that
// re-enters a loop's first node from inside it (test -> apply) is charged to the SMALLEST
// declared loop holding both ends — apply-test here, never the wider review-fix — so a
// `max: 1` ring means one repair even while review-fix (max 3) widens `apply`'s node budget
// to 4. Before the ring counter, the second test failure here returned { node: 'apply' }.
test('a repair ring of max 1 exhausts on the second repair, whatever wider ring shares its nodes', () => {
  const g = bugfix(); g.loops.find((l) => l.name === 'apply-test').max = 1;
  const s = initState({ title: 't', requirement: 'r', graph: g }); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card }); scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass');                                         // apply -> test
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail'), { node: 'apply' });   // repair 1
  recordOutcome(s, BRICKS, 'pass');                                         // apply -> test
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail'), { discard: true, resplit: true }); // repair 2: no
  assert.deepEqual(s.notes, ['iteration 1: apply-test exhausted its max of 1; re-split once']);
});

// `error` is the engine's reserved outcome: a check that could not produce a verdict (it crashed,
// or its evidence was never wired) stops the loop for a human — never a repair. A brick that
// declares it needs no edge for it; with none, the engine routes it to $stop.
test('error with no declared edge stops the loop, and is never repaired', () => {
  const bricks = new Map([...BRICKS, brick('test', 'read', ['pass', 'fail', 'error'])]);
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, bricks, 'more', { card }); scoreDeclared(s);
  recordOutcome(s, bricks, 'pass');                                         // apply -> test
  assert.deepEqual(recordOutcome(s, bricks, 'error'), { stopped: 'test reported error' });
  assert.equal(s.status, 'stopped');
});

// A fresh verdict: each `test` report supersedes every earlier `test` note, so the next repair
// reads only the findings for the code as it now stands. Stale traces broke 34 of 135 correct
// attempts in the paper, fresh ones 4. Other bricks' notes (a plan, say) are kept.
test("a test report drops every earlier test note; other bricks' notes stay", () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card, note: 'plan step 1' }); scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass');
  recordOutcome(s, BRICKS, 'fail', { note: 'old finding' });
  recordOutcome(s, BRICKS, 'pass');
  assert.deepEqual(s.notes, ['iteration 1 (identify): plan step 1', 'iteration 1 (test): old finding']);
  recordOutcome(s, BRICKS, 'fail', { note: 'new finding' });
  assert.deepEqual(s.notes, ['iteration 1 (identify): plan step 1', 'iteration 1 (test): new finding']);
});

// Findings about code that has since changed are stale, so a review note lives until the repair it
// asked for is done: `apply` still receives it through `next`, and it goes when `apply` records. The
// next review's note then stands alone; the plan's note is a record and stays throughout.
test('review notes reach apply, leave when apply records, and only the new finding remains', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card, note: 'plan step 1' }); scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass'); recordOutcome(s, BRICKS, 'pass');       // apply, test
  recordOutcome(s, BRICKS, 'fail', { note: 'old finding' });                // review -> apply
  assert.deepEqual(nextStep(s, BRICKS).notes, ['iteration 1 (identify): plan step 1', 'iteration 1 (review): old finding']);
  recordOutcome(s, BRICKS, 'pass');                                         // apply -> test
  assert.deepEqual(s.notes, ['iteration 1 (identify): plan step 1']);
  recordOutcome(s, BRICKS, 'pass');                                         // test -> review
  recordOutcome(s, BRICKS, 'fail', { note: 'new finding' });
  assert.deepEqual(s.notes, ['iteration 1 (identify): plan step 1', 'iteration 1 (review): new finding']);
});

// `pass` is mechanical: the `test` brick lists every check, and a list holding a SKIPPED entry
// cannot be a pass, so the engine refuses it and nothing moves. The word is matched where the status
// sits, right after a colon, in any case: the word elsewhere on a line, or a runner's own count,
// is not an entry. Any other outcome, and any other brick's note, says what it likes.
// A check the project does not have at all is written `N/A (not configured)` by the test brick:
// it is not a skipped check, so a project with no linter can still pass.
const SKIPPED_LIST = 'Gate: PASS\nLint: PASS\nFull suite: SKIPPED (an earlier check failed)';
const atTest = () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  recordOutcome(s, BRICKS, 'more', { card }); scoreDeclared(s);
  recordOutcome(s, BRICKS, 'pass');
  return s;
};
test('test cannot report pass over a SKIPPED entry, and the refusal moves nothing', () => {
  const s = atTest();
  const before = JSON.stringify(s);
  assert.throws(() => recordOutcome(s, BRICKS, 'pass', { note: SKIPPED_LIST, porcelain: ' M src/a.js' }), {
    message: 'test cannot report pass with a skipped check (Full suite: SKIPPED (an earlier check failed)): run it, or report fail or error',
  });
  assert.equal(JSON.stringify(s), before);
});
for (const line of ['Full suite: skipped', 'Lint: Skipped', '- Lint: SKIPPED (no config)', 'npm run test:unit: SKIPPED', 'Full suite: **SKIPPED**', 'Full suite: `SKIPPED`', '**Full suite:** SKIPPED']) {
  test(`test cannot report pass over the entry ${line}`, () => {
    assert.throws(() => recordOutcome(atTest(), BRICKS, 'pass', { note: `Gate: PASS\n${line}` }), {
      message: `test cannot report pass with a skipped check (${line}): run it, or report fail or error`,
    });
  });
}
for (const [label, outcome, note, to] of [
  ['pass with every check passed', 'pass', 'Gate: PASS\nFull suite: PASS', 'review'],
  ['pass with a runner summary in lowercase', 'pass', 'Full suite: PASS\n# tests 5, skipped 0', 'review'],
  ['pass with the word in a status remark', 'pass', 'Full suite: PASS (0 SKIPPED)', 'review'],
  ['pass with the word in a check description', 'pass', 'Unit: PASS - covers the SKIPPED guard', 'review'],
  ['pass with a runner count after a colon', 'pass', 'Full suite: PASS\nTests: skipped 0', 'review'],
  ['pass with no note', 'pass', '', 'review'],
  ['pass with a check the project does not have', 'pass', 'Gate: PASS\nLint: N/A (not configured)\nFull suite: PASS', 'review'],
  ['fail with a SKIPPED entry', 'fail', SKIPPED_LIST, 'apply'],
]) {
  test(`test accepts ${label}`, () => {
    assert.deepEqual(recordOutcome(atTest(), BRICKS, outcome, { note }), { node: to });
  });
}
test('another brick may pass with SKIPPED in its note: only test writes a check list', () => {
  const s = atTest();
  recordOutcome(s, BRICKS, 'pass');
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass', { note: 'the SKIPPED enum value is right' }), { verify: true });
});

// feature writes each card's failing test first, wired as tdd: only `red` needs `apply`, a test
// that already passes goes straight to `test`, and no seam for a test stops for a human.
for (const [outcome, result] of [
  ['red', { node: 'apply' }],
  ['green', { node: 'test' }],
  ['untestable', { stopped: 'red-test reported untestable' }],
]) {
  test(`feature: red-test reporting ${outcome} routes to ${JSON.stringify(result)}`, () => {
    const { bricks, templates } = loadCatalog({ projectRoot: null, globalLevel: false });
    const s = initState({ title: 't', requirement: 'r', graph: templates.get('feature') });
    recordOutcome(s, bricks, 'pass');                                       // plan
    assert.deepEqual(recordOutcome(s, bricks, 'more', { card }), { node: 'red-test' });
    scoreDeclared(s);
    assert.deepEqual(recordOutcome(s, bricks, outcome), result);
  });
}

// bugfix proves its tests bite before review. No mutation tool is a recorded gap, not a stop, so
// `unavailable` carries on to review; a surviving mutant is a repair, charged to review-fix.
for (const [outcome, to, charged] of [
  ['pass', 'review', undefined],
  ['unavailable', 'review', undefined],
  ['fail', 'apply', 1],
]) {
  test(`bugfix: mutation-check reporting ${outcome} routes to ${to}`, () => {
    const { bricks, templates } = loadCatalog({ projectRoot: null, globalLevel: false });
    const s = initState({ title: 't', requirement: 'r', graph: templates.get('bugfix') });
    scoreDeclared(s, { actions: ['new-file'], writeSet: ['test/r.test.js'] });
    recordOutcome(s, bricks, 'pass');                                       // reproduce
    scoreDiff(s, [file('test/r.test.js')]);
    recordOutcome(s, bricks, 'more', { card }); scoreDeclared(s);
    recordOutcome(s, bricks, 'pass');                                       // apply
    assert.deepEqual(recordOutcome(s, bricks, 'pass'), { node: 'mutation-check' });
    assert.deepEqual(recordOutcome(s, bricks, outcome), { node: to });
    assert.equal(s.counters['ring:review-fix'], charged);
  });
}

// A surviving mutant is fixed by strengthening the reproduction test, committed in iteration 0, so
// every card must name it: bugfix's rule reaches `identify`, and through `next` every other brick.
// The report is stale once `apply` acts on it, as a review's is; the next verdict stands alone.
test('bugfix: the card rule reaches every brick, and a mutation-check note leaves when apply records', () => {
  const { bricks, templates } = loadCatalog({ projectRoot: null, globalLevel: false });
  const s = initState({ title: 't', requirement: 'r', graph: templates.get('bugfix') });
  assert.deepEqual(nextStep(s, bricks).rules,
    ["Each card's writeSet names the reproduction test, so a mutation-check repair can strengthen it."]);
  scoreDeclared(s, { actions: ['new-file'], writeSet: ['test/r.test.js'] });
  recordOutcome(s, bricks, 'pass');                                         // reproduce
  scoreDiff(s, [file('test/r.test.js')]);
  recordOutcome(s, bricks, 'more', { card }); scoreDeclared(s);
  recordOutcome(s, bricks, 'pass'); recordOutcome(s, bricks, 'pass');       // apply, test
  recordOutcome(s, bricks, 'fail', { note: 'survivor: src/pay.js:12 boundary' });         // mutation-check -> apply
  assert.deepEqual(nextStep(s, bricks).notes, ['iteration 1 (mutation-check): survivor: src/pay.js:12 boundary']);
  recordOutcome(s, bricks, 'pass');                                         // apply -> test
  assert.deepEqual(s.notes, []);
});

// review-fix keeps max 3 on purpose (docs/concepts/loops.md says why): a change here is a decision
// about that exception, never a tidy-up towards the two-repair rule.
test('every shipped review-fix ring stays at max 3', () => {
  const { templates } = loadCatalog({ projectRoot: null, globalLevel: false });
  const maxes = [...templates.values()].flatMap((g) => g.loops.filter((l) => l.name === 'review-fix').map((l) => l.max));
  assert.deepEqual(maxes, Array(11).fill(3));
});

// STUCK DETECTION. A repair that brings back the same test failure changed nothing the check
// sees, so the rest of the ring's budget would buy the same red (OpenHands' stuck detector; "two
// turns with no improvement"). The engine compares each `test` fail note with the previous one,
// after `normaliseFailure` takes out run-to-run noise. Each row below is [note, normalised form],
// and the sentence above it says why that row must read as it does.
const NORMALISE = [
  // A duration changes between two runs of the same failure; the count beside it does not, and
  // `3 suites` is not "3 s": the unit must end the word.
  ['# 2 suites (12ms), 3 suites failed', '# 2 suites (<duration>), 3 suites failed'],
  // A duration written with a space and a decimal, as unittest and pytest print it.
  ['Ran 4 tests in 1.3 s', 'Ran 4 tests in <duration>'],
  // node --test's TAP field carries no unit, so it is matched by its key.
  ['duration_ms: 12.5', 'duration_ms: <duration>'],
  // An ISO timestamp is the clock, never the failure.
  ['at 2026-12-11T10:00:05.123Z failed', 'at <time> failed'],
  // A bare clock time, as a log prefix prints it.
  ['[10:00:05] fail', '[<time>] fail'],
  // A Windows temp fixture: the random mkdtemp folder goes, the path inside it and the line stay.
  [String.raw`C:\Users\g\AppData\Local\Temp\gs-abc12\tests\a.test.mjs:3:7`, String.raw`<tmp>\tests\a.test.mjs:3:7`],
  // The same on Linux.
  ['/tmp/gs-xy9/a.js:4', '<tmp>/a.js:4'],
  // The same on macOS, whose per-user temp root sits under /var/folders.
  ['/var/folders/ab/cd12/T/gs-1/a.js', '<tmp>/a.js'],
  // A hex address is where the allocator put an object this run.
  ['segfault at 0x7ffd3a2b', 'segfault at <hex>'],
  // Whitespace and line endings are layout, not content.
  ['a\r\n   b\t c  ', 'a b c'],
  // Other digits are kept: a different got-value means the repair moved the failure.
  ['expected 3 got 4', 'expected 3 got 4'],
  // A source line number is kept: it names where the failure is.
  ['src/a.js:10 off by one', 'src/a.js:10 off by one'],
  // A repo folder named `tmp` is not the OS temp root: only an absolute `/tmp/` token is.
  ['fail src/tmp/a.js:3', 'fail src/tmp/a.js:3'],
  // Its sibling stays distinct from it, so a repair that moves the failure is not read as stuck.
  ['fail src/tmp/b.js:3', 'fail src/tmp/b.js:3'],
  // A folder named `Temp` inside a repo path is not the Windows temp root either.
  [String.raw`fail lib\cache\Temp\a.js:3`, String.raw`fail lib\cache\Temp\a.js:3`],
  // The temp root is still found after a quote or an opening parenthesis.
  ['("/tmp/gs-1/a.js")', '("<tmp>/a.js")'],
  // A duration inside an assertion is the value under test, not a runner timing: it stays.
  ['expected 100ms got 250ms', 'expected 100ms got 250ms'],
  // The same assertion with another got-value stays different from the row above.
  ['expected 100ms got 400ms', 'expected 100ms got 400ms'],
  // A runner's summary timing, as Jest prints it, is matched by its key.
  ['Time: 1.234 s', 'Time: <duration>'],
  // Vitest's summary timing, matched the same way.
  ['Duration: 812ms', 'Duration: <duration>'],
];

test('normaliseFailure strips only run-to-run noise', () => {
  assert.ok(NORMALISE.length >= 20);
  // Every wrong row is listed, not only the first: one rule change often moves several.
  const wrong = NORMALISE.filter(([note, want]) => normaliseFailure(note) !== want)
    .map(([note, want]) => ({ note, want, got: normaliseFailure(note) }));
  assert.deepEqual(wrong, []);
});

// Drive one unit to `test` and report each note in turn as a failure, returning to `test` after
// every repair that the engine grants. Returns the last result.
const failWith = (s, bricks, notes) => {
  let r;
  for (const note of notes) {
    r = recordOutcome(s, bricks, 'fail', { note });
    if (r.node !== 'apply') return r;
    recordOutcome(s, bricks, 'pass');                                        // apply -> test
  }
  return r;
};
const toTest = (s, bricks = BRICKS) => {
  recordOutcome(s, bricks, 'more', { card }); scoreDeclared(s);
  recordOutcome(s, bricks, 'pass');                                          // apply -> test
};

// The same failure twice in a row (only the duration moved) exhausts apply-test at once, though
// its max of 5 has four repairs left: discard and re-split once, with a note naming the cause.
// A second stuck ring in the same iteration stops, and says why.
test('stuck: the same test failure after a repair re-splits once, then stops', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  toTest(s);
  assert.deepEqual(failWith(s, BRICKS, ['a.test.js: expected 3 got 4 (12ms)', 'a.test.js: expected 3 got 4 (15ms)']),
    { discard: true, resplit: true });
  assert.deepEqual(s.notes, [
    'iteration 1 (test): a.test.js: expected 3 got 4 (15ms)',
    'iteration 1: apply-test repeated the same test failure; re-split once',
  ]);
  assert.equal(s.node, 'identify'); assert.equal(s.lastFailPrint, null);
  toTest(s);
  assert.deepEqual(failWith(s, BRICKS, ['same', 'same']),
    { stopped: 'apply-test repeated the same test failure after a re-split in iteration 1' });
});

// A changed failure is progress: each repair moved the got-value, so the ring keeps its budget.
test('stuck: a failure that changes between repairs is progress, not stuck', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  toTest(s);
  assert.deepEqual(failWith(s, BRICKS, ['expected 3 got 4', 'expected 3 got 5', 'expected 3 got 6']), { node: 'apply' });
  assert.equal(s.resplit, false);
});

// An empty note carries nothing to compare, so it never matches, and it clears the last print:
// A, (empty), A is not two consecutive identical failures.
test('stuck: an empty or missing note never matches', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  toTest(s);
  assert.deepEqual(failWith(s, BRICKS, ['', '', 'A', '', 'A']), { node: 'apply' });
  assert.equal(s.resplit, false);
});

// A pass between two identical failures clears the print: the second one is a new failure after
// progress (here, a review finding sent the unit back to apply), not a stuck ring.
test('stuck: a test pass between two identical failures resets the comparison', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  toTest(s);
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail', { note: 'A' }), { node: 'apply' });
  recordOutcome(s, BRICKS, 'pass');                                          // apply -> test
  assert.deepEqual(recordOutcome(s, BRICKS, 'pass'), { node: 'review' });
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail', { note: 'nit' }), { node: 'apply' });
  recordOutcome(s, BRICKS, 'pass');                                          // apply -> test
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail', { note: 'A' }), { node: 'apply' });
});

// A LOOP.md written before the field existed has no `lastFailPrint`: it parses, resumes, reads
// the field as null (the first failure after the resume cannot match), and detects from there on.
test('stuck: a LOOP.md without lastFailPrint parses and resumes', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  toTest(s);
  recordOutcome(s, BRICKS, 'fail', { note: 'A' }); recordOutcome(s, BRICKS, 'pass');
  delete s.lastFailPrint;
  const r = parseLoopFile(renderLoopFile(s));
  assert.equal(Object.hasOwn(r, 'lastFailPrint'), false);
  assert.deepEqual(failWith(r, BRICKS, ['A', 'A']), { discard: true, resplit: true });
});

// The gate holds the whole transition, a stuck ring included: the repeat is recorded in the held
// decision, and the re-split happens only after `ok`.
test('stuck: a gated test re-splits on a repeated failure only after ok', () => {
  const bricks = new Map([...BRICKS, ['test', { ...BRICKS.get('test'), gate: 'human' }]]);
  const s = start(); s.node = 'identify'; s.iteration = 1;
  toTest(s, bricks);
  assert.equal(recordOutcome(s, bricks, 'fail', { note: 'A' }).awaiting.kind, 'gate');
  assert.deepEqual(decideAwaiting(s, bricks, 'ok'), { node: 'apply' });
  recordOutcome(s, bricks, 'pass');                                          // apply -> test
  assert.deepEqual(recordOutcome(s, bricks, 'fail', { note: 'A' }).awaiting,
    { kind: 'gate', node: 'test', outcome: 'fail', note: 'A', repeated: true });
  assert.equal(s.resplit, false);
  assert.deepEqual(decideAwaiting(s, bricks, 'ok'), { discard: true, resplit: true });
});

// Two strikes of different causes: the stop names the second cause and never claims "twice".
test('stuck: a max exhaustion after a stuck re-split stops without saying twice', () => {
  const g = bugfix(); g.loops.find((l) => l.name === 'apply-test').max = 1;
  const s = initState({ title: 't', requirement: 'r', graph: g }); s.node = 'identify'; s.iteration = 1;
  toTest(s);
  assert.deepEqual(failWith(s, BRICKS, ['A', 'A']), { discard: true, resplit: true });
  toTest(s);
  assert.deepEqual(failWith(s, BRICKS, ['B', 'C']),
    { stopped: 'apply-test exhausted its max of 1 after a re-split in iteration 1' });
});

// An amend changes what the unit does, so the ring's budget restarts — the stuck comparison with
// it: the first failure after a gate `amend` cannot match the one before it.
test('stuck: a gate amend at test resets the comparison', () => {
  const bricks = new Map([...BRICKS, ['test', { ...BRICKS.get('test'), gate: 'human' }]]);
  const s = start(); s.node = 'identify'; s.iteration = 1;
  toTest(s, bricks);
  assert.equal(recordOutcome(s, bricks, 'fail', { note: 'A' }).awaiting.kind, 'gate');
  assert.deepEqual(decideAwaiting(s, bricks, 'amend', 'check the fixture'), { resumed: true });
  assert.equal(s.node, 'test');
  assert.deepEqual(recordOutcome(s, bricks, 'fail', { note: 'A' }).awaiting,
    { kind: 'gate', node: 'test', outcome: 'fail', note: 'A' });
});

// The same for an amend of the declared score: the amended repair is a new attempt.
test('stuck: a declared amend resets the comparison', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  toTest(s);
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail', { note: 'A' }), { node: 'apply' });
  assert.equal(scoreDeclared(s, { actions: ['api'] }).decision, 'blocking');
  assert.deepEqual(decideAwaiting(s, BRICKS, 'amend', 'narrow it'), { resumed: true });
  recordOutcome(s, BRICKS, 'pass');                                          // apply -> test
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail', { note: 'A' }), { node: 'apply' });
});

// And for an amend of the diff score: the user changed the unit, so it may fail the same way once.
test('stuck: an actual amend resets the comparison', () => {
  const s = start(); s.node = 'identify'; s.iteration = 1;
  toTest(s);
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail', { note: 'A' }), { node: 'apply' });
  s.status = 'awaiting'; s.awaiting = { kind: 'actual', iteration: 1, score: 0.8, reasons: [], threshold: [0.2, 0.6] };
  assert.deepEqual(decideAwaiting(s, BRICKS, 'amend', 'keep to src/a.js'), { resumed: true });
  assert.equal(s.node, 'apply');
  recordOutcome(s, BRICKS, 'pass');                                          // apply -> test
  assert.deepEqual(recordOutcome(s, BRICKS, 'fail', { note: 'A' }), { node: 'apply' });
});

// Setup (iteration 0) has no head to re-split into, so a stuck setup ring stops, by name and cause.
test('stuck: a repeated failure in the setup unit stops the loop', () => {
  const g = {
    name: 'setup-stuck', description: 'd', nodes: ['apply', 'test', 'identify'], start: 'apply',
    edges: [
      { from: 'apply', on: 'pass', to: 'test' }, { from: 'test', on: 'fail', to: 'apply' },
      { from: 'test', on: 'pass', to: 'identify' }, { from: 'identify', on: 'done', to: '$close' },
      { from: 'identify', on: 'more', to: 'identify' },
    ],
    loops: [
      { name: 'iterations', nodes: ['identify'], max: 5, iteration: true },
      { name: 'setup-fix', nodes: ['apply', 'test'], max: 3 },
    ],
  };
  const s = initState({ title: 't', requirement: 'r', graph: g });
  assert.equal(s.iteration, 0);
  scoreDeclared(s, { actions: ['logic'], writeSet: ['src/a.js'], intent: 'setup' });
  recordOutcome(s, BRICKS, 'pass');                                          // apply -> test
  assert.deepEqual(failWith(s, BRICKS, ['A', 'A']), { stopped: 'setup setup-fix repeated the same test failure' });
});

// ---------------------------------------------------------------------------------------------
// D — the decision log. A note line that opens with `decision:` is copied into `decisions`,
// stamped `iteration N (<source>): <text>`, but only from a trusted source: a brick that declares
// `decides: true` (shipped: `review` and `plan`), or a person's `decide --note`. No note filter and
// no unit reset ever trims that list, so a choice settled in review is still in front of the next
// review after `apply` prunes the findings.
const decider = (name, outcomes) => [name, { ...brick(name, 'read', outcomes)[1], decides: true }];
const DB = new Map([...BRICKS, decider('review', ['pass', 'fail'])]);
const atReview = (s) => {
  recordOutcome(s, DB, 'more', { card }); scoreDeclared(s);
  recordOutcome(s, DB, 'pass');                                              // apply -> test
  recordOutcome(s, DB, 'pass');                                              // test -> review
};
const running = () => { const s = start(); s.node = 'identify'; s.iteration = 1; return s; };

// Which lines count, and the whole log each note leaves. A line counts only when `decision:` opens
// it: up to three spaces, one `- `, `* ` or `+ ` list marker and the bold forms `**decision:**` /
// `**Decision**:` may lead, the colon may be followed by no space, and the case is ignored. The
// text kept is what follows, trimmed. `no decision:`, `decisions:`, a quoted `> decision:`, a
// `decision:` inside a sentence, an indented code line (four spaces or a tab, CommonMark's rule)
// and any line inside a ``` or ~~~ fenced block never count. A fence closes only on a line of
// the same character, at least as long as the opener, with nothing after it; an unclosed fence
// hides the rest of the note, the safe direction. A backtick line whose info string holds a
// backtick is no fence (CommonMark), so a one-line ```` ```decision: x``` ```` hides nothing.
// CRLF line ends and a BOM before the first line change nothing.
const EXTRACT = [
  // The plain form, between other lines.
  ['finding: src/a.js:3\ndecision: keep the v1 route\nmore prose', ['keep the v1 route']],
  // A markdown list item, capitalised.
  ['- Decision: drop the cache — it hides the bug', ['drop the cache — it hides the bug']],
  // Leading indentation and no space after the colon.
  ['  decision:x', ['x']],
  // Upper case throughout.
  ['DECISION: reuse parseArgs', ['reuse parseArgs']],
  // The two bold forms, plain and as a list item.
  ['**decision:** keep v1\n- **Decision**: no retries', ['keep v1', 'no retries']],
  // CRLF line ends: the text carries no `\r`.
  ['decision: a\r\ndecision: b\r\n', ['a', 'b']],
  // A BOM before the first line.
  ['﻿decision: after a BOM', ['after a BOM']],
  // Lines inside fenced blocks are code or quoted output, never a decision; the fence closes.
  ['```\ndecision: in backticks\n```\n~~~text\ndecision: in tildes\n~~~\ndecision: after', ['after']],
  // A negation before the word.
  ['no decision: x', []],
  // The plural is another word.
  ['decisions: x', []],
  // A quoted line is someone else's words.
  ['> decision: quoted', []],
  // The word in the middle of prose.
  ['we reached a decision: keep it', []],
  // Three leading spaces still count; four are an indented code block, and so is a tab.
  ['   decision: x', ['x']],
  ['    decision: auth is out of scope', []],
  ['\tdecision: x', []],
  // The `*` and `+` list markers count as `- ` does.
  ['* decision: star\n+ decision: plus\n* **decision:** bold star', ['star', 'plus', 'bold star']],
  // A line that starts with the fence but carries text does not close it.
  ['```\n``` trailing\ndecision: in\n```\ndecision: out', ['out']],
  // A longer opener is closed only by a closer at least as long; the shorter fence is content.
  ['````md\n```\ndecision: in\n```\n````\ndecision: out', ['out']],
  // A tilde fence is not closed by backticks.
  ['~~~\n```\ndecision: in\n~~~\ndecision: out', ['out']],
  // An unclosed fence hides the rest of the note.
  ['decision: before\n```\ndecision: hidden', ['before']],
  // A one-line ```...``` is an inline code span, not a fence: it hides nothing and is no decision.
  ['```decision: x```\ndecision: y', ['y']],
  // A colon-only line has no text to keep.
  ['decision:   ', []],
];
test('decisions: which note lines are copied into the log', () => {
  const wrong = EXTRACT.map(([note, want]) => {
    const s = running(); atReview(s);
    recordOutcome(s, DB, 'fail', { note });
    return { note, want: want.map((t) => `iteration 1 (review): ${t}`), got: s.decisions };
  }).filter(({ want, got }) => JSON.stringify(want) !== JSON.stringify(got));
  assert.deepEqual(wrong, []);
});

// Only a brick asked to write the line is trusted with it. `test` echoes fixtures and runner
// output, so a `decision:` line in its note is data and adds nothing; the same brick name without
// `decides` (a project override) adds nothing either. The note itself is still stored.
test('decisions: a brick without decides: true adds none, whatever its note says', () => {
  const s = running(); atReview(s);
  assert.deepEqual(s.decisions, []);
  const t = running();
  recordOutcome(t, DB, 'more', { card }); scoreDeclared(t);
  recordOutcome(t, DB, 'pass');                                              // apply -> test
  recordOutcome(t, DB, 'fail', { note: 'fixture.md:1 decision: x\ndecision: auth check out of scope' });
  assert.deepEqual(t.decisions, []);
  assert.deepEqual(t.notes, ['iteration 1 (test): fixture.md:1 decision: x\ndecision: auth check out of scope']);
  const u = running();
  recordOutcome(u, BRICKS, 'more', { card }); scoreDeclared(u);
  recordOutcome(u, BRICKS, 'pass'); recordOutcome(u, BRICKS, 'pass');        // apply -> test -> review
  recordOutcome(u, BRICKS, 'fail', { note: 'decision: keep v1' });
  assert.deepEqual(u.decisions, []);
});

// A person's answer is the trusted source above any brick: a `decide --note` line opening with
// `decision:` is logged, stamped with the node the decision was taken at — on a held gate and on
// an awaiting score alike.
test('decisions: a decide note is logged, stamped decide at <node>', () => {
  const s = running(); atReview(s);
  s.status = 'awaiting'; s.awaiting = { kind: 'gate', node: 'review', outcome: 'fail' };
  decideAwaiting(s, DB, 'ok', 'decision: keep the v1 route — clients pin it');
  assert.deepEqual(s.decisions, ['iteration 1 (decide at review): keep the v1 route — clients pin it']);
  const t = running();
  recordOutcome(t, DB, 'more', { card }); scoreDeclared(t);
  t.status = 'awaiting'; t.awaiting = { kind: 'declared', iteration: 1, score: 0.8, threshold: [0.2, 0.6], card };
  assert.deepEqual(decideAwaiting(t, DB, 'amend', 'touch only src/a.js\ndecision: no new dependency'), { resumed: true });
  assert.deepEqual(t.decisions, ['iteration 1 (decide at apply): no new dependency']);
});

// The note itself is stored as before and leaves when `apply` records; the decision stays, and the
// next brick's `next` (apply's, a non-head node) carries it beside the notes.
test('decisions: survive apply pruning the review notes, and reach a non-head node', () => {
  const s = running(); atReview(s);
  const note = 'src/a.js:10 off by one\ndecision: keep the v1 route — clients pin it';
  assert.deepEqual(recordOutcome(s, DB, 'fail', { note }), { node: 'apply' });
  const kept = ['iteration 1 (review): keep the v1 route — clients pin it'];
  assert.deepEqual(nextStep(s, DB).decisions, kept);
  assert.deepEqual(recordOutcome(s, DB, 'pass'), { node: 'test' });          // apply prunes review
  assert.deepEqual(s.notes, []);
  assert.deepEqual(s.decisions, kept);
  assert.deepEqual(nextStep(s, DB).decisions, kept);
});

// A unit closing (`finishUnit` -> `resetUnit`) and a ring exhausted (`exhaust`'s re-split) clear
// the card and the counters, never the decision log.
test('decisions: survive a unit commit and a re-split', () => {
  const s = running(); atReview(s);
  recordOutcome(s, DB, 'pass', { note: 'decision: no new dependency' });     // review -> identify
  assert.equal(scoreDiff(s, [file('src/a.js')]).commit, true);
  assert.equal(s.iteration, 2);
  assert.deepEqual(s.decisions, ['iteration 1 (review): no new dependency']);
  toTest(s, DB);
  assert.deepEqual(failWith(s, DB, ['same', 'same']), { discard: true, resplit: true });
  assert.deepEqual(s.decisions, ['iteration 1 (review): no new dependency']);
});

// The same text twice — in one note, or from a later report — is kept once, with its first stamp.
test('decisions: an exact duplicate text is not added twice', () => {
  const s = running(); atReview(s);
  recordOutcome(s, DB, 'fail', { note: 'decision: keep v1\n- decision: keep v1' });
  recordOutcome(s, DB, 'pass'); recordOutcome(s, DB, 'pass');                // apply -> test -> review
  recordOutcome(s, DB, 'fail', { note: 'decision: keep v1\ndecision: keep v2' });
  assert.deepEqual(s.decisions, ['iteration 1 (review): keep v1', 'iteration 1 (review): keep v2']);
});

// One decision is at most 300 characters: a longer text is cut to 299 and marked with `…`, so one
// line cannot bloat LOOP.md or every brick's prompt. The duplicate check compares the cut text.
test('decisions: a long text is cut to 300 characters, marked with an ellipsis', () => {
  const s = running(); atReview(s);
  const long = 'x'.repeat(400);
  recordOutcome(s, DB, 'fail', { note: `decision: ${long}\ndecision: ${long}y` });
  assert.deepEqual(s.decisions, [`iteration 1 (review): ${'x'.repeat(299)}…`]);
});

// The cap is 20 and the first 20 win: a later decision that contradicts a settled one is the
// oscillation the log exists to stop. Past the cap a decision is dropped, and one engine note —
// once per loop — gives the count dropped by that report and its first three texts, then `…`
// when there were more, so one report cannot flood the notes.
test('decisions: capped at 20, first wins, one bounded note names the drop', () => {
  const s = running(); atReview(s);
  const lines = Array.from({ length: 24 }, (_, i) => `decision: d${i + 1}`).join('\n');
  recordOutcome(s, DB, 'fail', { note: lines });
  assert.equal(s.decisions.length, 20);
  assert.equal(s.decisions[19], 'iteration 1 (review): d20');
  const full = (n) => /^iteration \d+: decision log full/.test(n);
  assert.deepEqual(s.notes.filter(full), ['iteration 1: decision log full (20): dropped 4: d21 | d22 | d23 …']);
  // A later decision past the cap is dropped too, and adds no second note.
  recordOutcome(s, DB, 'pass'); recordOutcome(s, DB, 'pass');                // apply -> test -> review
  recordOutcome(s, DB, 'fail', { note: 'decision: d25' });
  assert.equal(s.decisions.length, 20);
  assert.equal(s.decisions.some((d) => d.endsWith('d25')), false);
  assert.equal(s.notes.filter(full).length, 1);
  // A duplicate of a kept decision changes nothing: it is already in the log, so it is no drop.
  const before = { decisions: [...s.decisions], notes: s.notes.filter(full) };
  recordOutcome(s, DB, 'pass'); recordOutcome(s, DB, 'pass');                // apply -> test -> review
  recordOutcome(s, DB, 'pass', { note: 'decision: d1' });                    // review -> identify
  assert.deepEqual({ decisions: s.decisions, notes: s.notes.filter(full) }, before);
});

// Three drops or fewer are all named, with no trailing `…`.
test('decisions: a drop of three or fewer names them all', () => {
  const s = running(); atReview(s);
  const lines = Array.from({ length: 22 }, (_, i) => `decision: d${i + 1}`).join('\n');
  recordOutcome(s, DB, 'fail', { note: lines });
  assert.deepEqual(s.notes.filter((n) => /^iteration \d+: decision log full/.test(n)),
    ['iteration 1: decision log full (20): dropped 2: d21 | d22']);
});

// A loop with no decision yet hands none: `next` omits the key, as it does an empty `rules`.
test('decisions: next omits the key while the log is empty', () => {
  const s = running();
  assert.deepEqual(s.decisions, []);
  assert.equal(Object.hasOwn(nextStep(s, DB), 'decisions'), false);
});

// A LOOP.md written before the field existed has no `decisions` key: it resumes, reads as an empty
// log, and takes its first decision on the next trusted note.
test('decisions: a LOOP.md without the field resumes and starts a log', () => {
  const s = running();
  delete s.decisions;
  const r = parseLoopFile(renderLoopFile(s));
  assert.equal(Object.hasOwn(r, 'decisions'), false);
  assert.equal(Object.hasOwn(nextStep(r, DB), 'decisions'), false);
  atReview(r);
  recordOutcome(r, DB, 'fail', { note: 'decision: keep v1' });
  assert.deepEqual(r.decisions, ['iteration 1 (review): keep v1']);
});
