/**
 * The daemon's start-up warm-up (js/web/server.mjs): `warmSteps` lists the slow first reads,
 * `warmRoutes` runs them. What a caller can see: every step runs once, in order; a step that
 * throws or rejects does not stop the next; each step runs on its own macrotask, so a request
 * that arrives meanwhile is served between two steps; and no step starts while `quiet()` says a
 * page load is still going, which `warmQuiet` decides. Fake steps stand in for the real reads: what each one memoises is
 * its own module's business. The last test runs `warmSteps` over an empty fixture machine.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { warmQuiet, warmRoutes, warmSteps } from '../../js/web/server.mjs';
import { webState } from '../../js/web/state.mjs';
import { restoreProcessHome, sandboxProcessHome } from '../helpers/sandbox.mjs';

test('each step runs once, in order', async () => {
  const calls = [];
  await warmRoutes([() => { calls.push('a'); }, async () => { calls.push('b'); }]);
  assert.deepEqual(calls, ['a', 'b']);
});

test('a step that throws or rejects does not stop the next one', async () => {
  const calls = [];
  await warmRoutes([
    () => { calls.push('throws'); throw new Error('boom'); },
    async () => { calls.push('rejects'); throw new Error('boom'); },
    () => { calls.push('after'); },
  ]);
  assert.deepEqual(calls, ['throws', 'rejects', 'after']);
});

test('work queued while the warm-up runs is served between two steps', async () => {
  const order = [];
  await warmRoutes([
    // The first step queues a "request" as the next macrotask: it must run before step two.
    () => { order.push('one'); setImmediate(() => order.push('request')); },
    () => { order.push('two'); },
  ]);
  assert.deepEqual(order, ['one', 'request', 'two']);
});

test('no step starts until the server is quiet', async () => {
  const order = [];
  let checks = 0;
  // Busy for the first three checks, then quiet: the step must wait for the fourth.
  const quiet = () => { checks += 1; order.push(`check ${checks}`); return checks > 3; };
  await warmRoutes([() => { order.push('step'); }], quiet, 1);
  assert.deepEqual(order, ['check 1', 'check 2', 'check 3', 'check 4', 'step']);
});

test('on a machine with no install, the steps are the four routes and they run', async () => {
  const home = sandboxProcessHome();
  try {
    const st = webState(null);
    const steps = warmSteps(st);
    // agent-models, setup, profiles, then fleet: no active install, so no per-install step.
    assert.equal(steps.length, 4);
    const failed = [];
    await warmRoutes(steps.map((s, i) => async () => { try { await s(); } catch (e) { failed.push([i, e.message]); } }));
    assert.deepEqual(failed, []);
    assert.ok(home);
  } finally { restoreProcessHome(); }
});

// `warmQuiet(holder, listenedAt, now)`: with no request heard, quiet only 3000 ms after the
// listen (a launched browser's shell comes first); once one is heard, quiet 300 ms after the
// last. The clock is pinned: each row is [lastRequestAt, now, expected], listening at 1000.
test('the gate waits for the first page load, then for each burst to end', () => {
  const rows = [
    [undefined, 1000, false],
    [undefined, 3999, false],
    [undefined, 4000, true],
    [4500, 4500, false],
    [4500, 4799, false],
    [4500, 4800, true],
    [1200, 1500, true], // a request heard early: no 3 s wait, only the burst's 300 ms
  ];
  for (const [last, at, want] of rows) {
    const holder = last === undefined ? {} : { lastRequestAt: last };
    assert.equal(warmQuiet(holder, 1000, () => at)(), want, `last ${last}, now ${at}`);
  }
});
