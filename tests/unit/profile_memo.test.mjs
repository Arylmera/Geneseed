// `installProfile`'s memo (js/build/profile.mjs) never answers with a profile a file it reads has
// since moved past. Written out, not recorded. The properties this file holds:
//   1. a same-size edit of a marker (`.geneseed-footprint`, `lean` -> `full`) shows on the next call
//   2. an edit that changes the carrier's size (an `Active kits: docker` line added) shows on the
//      next call, for each of the five project emits, in the carrier file that host reads
//   3. the disabled stash appearing (`.claude/.geneseed-disabled/claude`) turns `state` to `disabled`
//   4. a kit manifest added under `src/kits/` shows on the next macrotask: a carrier naming kit `fx`
//      reads back `[]` while the checkout ships no `fx`, and `['fx']` once it does
//   5. a call with `notify` after a stored call still gets its notices (the replays need them)
//   6. a caller that mutates the profile it got does not change the next caller's
// Each install is pinned a minute into the past first, so the memo STORES the first read: a file
// written in the last 3 s is never stored (the racy window), and a memo that never stores would
// keep every row above green whatever its key said. The mutation proof is a constant key: rows
// 1 to 4 must go red. If a rule below is wrong, change the row AND the sentence above it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { main as driverMain } from '../../js/build/driver.mjs';
import { installProfile } from '../../js/build/profile.mjs';
import { copyCheckout } from '../helpers/cli_golden.mjs';
import { makeSandbox, restoreProcessHome, sandboxProcessHome } from '../helpers/sandbox.mjs';

// FIRST: a project build writes the hook shim and the registry into the environment's home.
sandboxProcessHome();
const sandboxes = [];
after(() => { for (const sb of sandboxes) sb.cleanup(); restoreProcessHome(); });

function sandbox(prefix) {
  const sb = makeSandbox(prefix);
  sandboxes.push(sb);
  return sb.path;
}

/** Runs `fn` with stdout and stderr swallowed, returning its value. */
function quiet(fn) {
  const o = process.stdout.write; const e = process.stderr.write;
  process.stdout.write = () => true;
  process.stderr.write = () => true;
  try { return fn(); } finally { process.stdout.write = o; process.stderr.write = e; }
}

/** Sets every file and folder under `dir` a minute into the past, out of the memo's racy window. */
function pinPast(dir) {
  const t = new Date(Date.now() - 60_000);
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    fs.utimesSync(path.join(e.parentPath, e.name), t, t);
  }
}

const nextTick = () => new Promise((r) => { setImmediate(r); });

// Each project emit, and the carrier file its read-back takes the `Active kits:` line from:
// Bob's root `AGENTS.md` (its `rules/geneseed.md` is under `.bob/`, not the root), OpenClaude's
// nested `CLAUDE.md`, and Antigravity's second chunk, which `agyChunkFiles` finds by listing.
const CARRIER_OF = {
  claude: 'CLAUDE.md',
  opencode: 'AGENT.md',
  bob: 'AGENTS.md',
  openclaude: path.join('.openclaude', 'CLAUDE.md'),
  antigravity: path.join('.agents', 'rules', 'geneseed-2.md'),
};
const templates = {};
before(() => {
  for (const host of Object.keys(CARRIER_OF)) {
    const t = sandbox(`gsmemo-tpl-${host}-`);
    assert.equal(quiet(() => driverMain(['--emit', host, '--out', t, '--root', t])), 0, host);
    templates[host] = t;
  }
});

/** A copy of `host`'s template install, pinned into the past, with its first profile read (and stored). */
function stored(host = 'claude') {
  const d = sandbox('gsmemo-');
  fs.cpSync(templates[host], d, { recursive: true });
  pinPast(d);
  return { d, first: installProfile(host, 'project', d) };
}

test('1: a same-size edit of a marker shows on the next call', () => {
  const { d, first } = stored();
  assert.equal(first.footprint, 'lean');
  assert.deepEqual(installProfile('claude', 'project', d), first, 'a repeat read with nothing changed');
  fs.writeFileSync(path.join(d, '.geneseed-footprint'), 'full');
  assert.equal(installProfile('claude', 'project', d).footprint, 'full');
});

for (const [host, carrier] of Object.entries(CARRIER_OF)) {
  test(`2: an edit that changes the carrier's size shows on the next call (${host})`, () => {
    const { d, first } = stored(host);
    assert.deepEqual(first.kits, []);
    assert.deepEqual(installProfile(host, 'project', d), first, 'a repeat read with nothing changed');
    fs.appendFileSync(path.join(d, carrier), '\nActive kits: docker\n');
    assert.deepEqual(installProfile(host, 'project', d).kits, ['docker']);
  });
}

test('3: the disabled stash appearing turns the state to disabled', () => {
  const { d, first } = stored();
  assert.equal(first.state, 'active');
  fs.mkdirSync(path.join(d, '.claude', '.geneseed-disabled', 'claude'), { recursive: true });
  assert.equal(installProfile('claude', 'project', d).state, 'disabled');
});

test('5: a call with notify after a stored call still gets its notices', () => {
  const { d } = stored();
  const carrier = path.join(d, 'CLAUDE.md');
  fs.appendFileSync(carrier, '\nActive kits: ghost\n');
  pinPast(d);
  assert.deepEqual(installProfile('claude', 'project', d).kits, []);
  const notices = [];
  assert.deepEqual(installProfile('claude', 'project', d, (n) => notices.push(n)).kits, []);
  assert.deepEqual(notices, ["kit 'ghost' is not shipped by this Geneseed — dropped"]);
});

test('6: a caller that mutates its profile does not change the next caller\'s', () => {
  const { d, first } = stored();
  const argv = [...first.argv];
  first.argv.push('--poisoned');
  installProfile('claude', 'project', d).argv.push('--poisoned');
  assert.deepEqual(installProfile('claude', 'project', d).argv, argv);
});

test('4: a kit manifest added under src/kits shows on the next macrotask', async () => {
  // The shipped tree has no `fx` kit, so this row runs in a private checkout, its modules imported
  // from there so their ROOT (and `src/`) is it.
  const co = path.join(sandbox('gsmemo-co-'), 'checkout');
  copyCheckout(co, {});
  const at = (rel) => pathToFileURL(path.join(co, rel)).href;
  const fxDriver = await import(at('js/build/driver.mjs'));
  const fxProfile = await import(at('js/build/profile.mjs'));
  const d = sandbox('gsmemo-src-');
  assert.equal(quiet(() => fxDriver.main(['--emit', 'claude', '--out', d, '--root', d])), 0);
  const carrier = path.join(d, 'CLAUDE.md');
  fs.appendFileSync(carrier, '\nActive kits: fx\n');
  pinPast(d);
  assert.deepEqual(fxProfile.installProfile('claude', 'project', d).kits, []);
  await nextTick();
  fs.writeFileSync(path.join(co, 'src', 'kits', 'fx.json'),
    JSON.stringify({ description: 'Fixture kit', skills: [], agents: [], rules: 'kits/fx/rules.md' }));
  await nextTick();
  assert.deepEqual(fxProfile.installProfile('claude', 'project', d).kits, ['fx']);
});
