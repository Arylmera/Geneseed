/**
 * The daemon's start-up warm-up (js/web/server.mjs): `warmSteps` lists the slow first reads,
 * `warmRoutes` runs them. What a caller can see: every step runs once, in order; a step that
 * throws or rejects does not stop the next; each step runs on its own macrotask, so a request
 * that arrives meanwhile is served between two steps; and no step starts while `quiet()` says a
 * page load is still going, which `warmQuiet` decides. Fake steps stand in for the real reads: what each one memoises is
 * its own module's business. The last test runs `warmSteps` over an empty fixture machine.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import { warmQuiet, warmRoutes, warmSteps, warmWhileOpen } from '../../js/web/server.mjs';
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

// The stop: once the signal is aborted no step starts, and a wait for quiet ends at once rather
// than polling on. `warmWhileOpen` aborts it when the server closes.
test('no step starts after the signal is aborted', async () => {
  const stop = new AbortController();
  const calls = [];
  await warmRoutes([() => { calls.push('one'); stop.abort(); }, () => { calls.push('two'); }], () => true, 1, stop.signal);
  assert.deepEqual(calls, ['one']);
});

test('an abort during the wait for quiet ends the warm-up at once', async () => {
  const stop = new AbortController();
  const calls = [];
  let checks = 0;
  // Never quiet; the abort comes just after the first check, inside a 10 s pause it must cut.
  const quiet = () => { checks += 1; if (checks === 1) setImmediate(() => stop.abort()); return false; };
  const t0 = Date.now();
  await warmRoutes([() => { calls.push('step'); }], quiet, 10_000, stop.signal);
  assert.deepEqual(calls, []);
  assert.ok(Date.now() - t0 < 5_000, 'the pause was cut, not waited out');
});

test('closing the server mid warm-up stops it', async () => {
  const srv = http.createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const calls = [];
  await warmWhileOpen(srv, [
    () => { calls.push('one'); srv.close(); },
    () => { calls.push('two'); },
  ], () => true);
  assert.deepEqual(calls, ['one']);
});
