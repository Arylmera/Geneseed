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
//   7. an install written in the last 3 s (the racy window) is read again, never stored
//   8. a stored profile is read again once 60 s have passed (the backstop for unnamed reads)
//   9. a file written beside the markers moves only its folder's mtime, and keeps the stored
//      profile: a folder counts by presence, or every host write would evict the entry
//  10. a `src/` file written in the last 3 s keeps the profile from being stored, as a fresh
//      marker does
//  11. the console's Build and Rebuild take the install as it is now, never the memo's copy
// Rows 1 to 6 pin each install a minute into the past first, so the memo STORES the first read:
// a memo that never stores would keep them green whatever its key said. Rows 7 to 11 watch a
// read the stamp does not name (the superpowers plugin check of a pre-kit install), which only a
// fresh read sees. Each rule has its perturbation: a constant key reddens rows 1 to 4; no racy
// guard, 7 and 10; no 60 s sweep, 8; folders by mtime, 9; the src/ mtime left out, 10; the
// console reading the memo, 11. If a rule below is wrong, change the row AND the sentence above it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { main as driverMain } from '../../js/build/driver.mjs';
import { installProfile } from '../../js/build/profile.mjs';
import { WORKFLOW_PROVIDER_HEADING } from '../../js/build/source.mjs';
import { claudeConfigDir } from '../../js/hosts/hosts.mjs';
import { buildActionCmds, rebuildCmds } from '../../js/web/actions.mjs';
import { webState } from '../../js/web/state.mjs';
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

/**
 * A private checkout, its modules imported from there so their ROOT (and `src/`) is it, with the
 * trees the source stamp walks pinned into the past: a fresh copy is inside the racy window, and
 * the memo stores nothing then. Shared by rows 4 and 10, made once.
 */
let checkoutOnce = null;
async function checkout() {
  if (checkoutOnce) return checkoutOnce;
  const co = path.join(sandbox('gsmemo-co-'), 'checkout');
  copyCheckout(co, {});
  for (const t of ['src', 'themes', 'adapters']) pinPast(path.join(co, t));
  const at = (rel) => pathToFileURL(path.join(co, rel)).href;
  checkoutOnce = { co, driver: await import(at('js/build/driver.mjs')), profile: await import(at('js/build/profile.mjs')) };
  return checkoutOnce;
}

test('4: a kit manifest added under src/kits shows on the next macrotask', async () => {
  // The shipped tree has no `fx` kit, so this row runs in a private checkout.
  const { co, driver: fxDriver, profile: fxProfile } = await checkout();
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

// ---- rows 7 to 11: what the stamp does NOT name -------------------------------------------
// An install built before the superpowers kit (release 5.4.0, a carrier with no Workflow provider
// block) turns the kit on unless the plugin is seen, and the plugin is read from settings files
// the stamp does not name. So planting the plugin is a change only a FRESH read sees: kits go
// from `['superpowers']` to `[]`. Each row below uses it to tell a memo hit from a fresh read.

/** Makes the install at `d` (carrier `carrier`, version marker in `layer`) one built before the kit. */
function preKit(carrier, layer) {
  fs.writeFileSync(carrier, fs.readFileSync(carrier, 'utf8').replace(WORKFLOW_PROVIDER_HEADING, '### Something else'));
  const v = path.join(layer, '.geneseed-version');
  fs.writeFileSync(v, fs.readFileSync(v, 'utf8').replace(/\[release [^\]]+\]/, '[release 5.4.0]'));
}

/** Enables the superpowers plugin in the Claude settings file at `dir`. */
function plantPlugin(dir) {
  const p = path.join(dir, 'settings.json');
  const was = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : {};
  fs.writeFileSync(p, JSON.stringify({ ...was, enabledPlugins: { 'superpowers@m': true } }));
}

/** A copy of the Claude project template made pre-kit; pinned into the past unless `pin` is false. */
function preKitProject(pin = true) {
  const d = sandbox('gsmemo-prekit-');
  fs.cpSync(templates.claude, d, { recursive: true });
  preKit(path.join(d, 'CLAUDE.md'), path.join(d, '.claude'));
  if (pin) pinPast(d);
  return d;
}

test('7: an install written in the last 3 s is read again, never stored', () => {
  const d = preKitProject(false);
  assert.deepEqual(installProfile('claude', 'project', d).kits, ['superpowers']);
  plantPlugin(path.join(d, '.claude'));
  assert.deepEqual(installProfile('claude', 'project', d).kits, [], 'a read inside the racy window was stored');
});

test('8: a stored profile is read again once 60 s have passed', (t) => {
  const d = preKitProject();
  assert.deepEqual(installProfile('claude', 'project', d).kits, ['superpowers']);
  plantPlugin(path.join(d, '.claude'));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61_000 });
  assert.deepEqual(installProfile('claude', 'project', d).kits, [], 'the 60 s backstop did not expire the entry');
});

test('9: a file written beside the markers, not one the read-back opens, keeps the stored profile', () => {
  const d = preKitProject();
  assert.deepEqual(installProfile('claude', 'project', d).kits, ['superpowers']);
  plantPlugin(path.join(d, '.claude'));
  // Both folders' mtimes move, as a host writing its own files moves them all day.
  fs.writeFileSync(path.join(d, 'host-notes.txt'), 'x');
  fs.writeFileSync(path.join(d, '.claude', 'host-notes.txt'), 'x');
  // Still the stored kits: the plugin read is the one the stamp does not name, so this is a hit.
  assert.deepEqual(installProfile('claude', 'project', d).kits, ['superpowers'], 'a folder mtime evicted the entry');
});

test('10: a src/ file written in the last 3 s keeps the profile from being stored', async () => {
  const { co, driver: fxDriver, profile: fxProfile } = await checkout();
  const d = sandbox('gsmemo-srcnew-');
  assert.equal(quiet(() => fxDriver.main(['--emit', 'claude', '--out', d, '--root', d])), 0);
  preKit(path.join(d, 'CLAUDE.md'), path.join(d, '.claude'));
  pinPast(d);
  await nextTick();
  const now = new Date();
  fs.utimesSync(path.join(co, 'src', 'kits', 'docker.json'), now, now);
  await nextTick();
  assert.deepEqual(fxProfile.installProfile('claude', 'project', d).kits, ['superpowers']);
  plantPlugin(path.join(d, '.claude'));
  assert.deepEqual(fxProfile.installProfile('claude', 'project', d).kits, [], 'a read with a fresh src/ file was stored');
});

test('11: the console\'s Build and Rebuild read the install fresh, never from the memo', () => {
  const cfgDir = claudeConfigDir();
  assert.equal(quiet(() => driverMain(['--emit', 'claude-global', '--config-dir', cfgDir])), 0);
  preKit(path.join(cfgDir, 'CLAUDE.md'), cfgDir);
  pinPast(cfgDir);
  assert.deepEqual(installProfile('claude', 'global', cfgDir).kits, ['superpowers'], 'the memo holds the kit');
  plantPlugin(cfgDir);
  const kitsOf = (argv) => (argv.includes('--kits') ? argv[argv.indexOf('--kits') + 1] : 'none');
  const st = webState(null, cfgDir);
  st.selectView(cfgDir);
  const [build] = buildActionCmds(st, { theme: 'neutral', emit: 'claude-global' });
  assert.equal(kitsOf(build), 'none', `Build took the memo's kits: ${build.join(' ')}`);
  const { cmds } = rebuildCmds({ installs: [{ host: 'claude', path: String(cfgDir) }] });
  assert.ok(Array.isArray(cmds), 'the sandbox Claude dir is an active install');
  assert.equal(kitsOf(cmds[0]), 'none', `Rebuild took the memo's kits: ${cmds[0].join(' ')}`);
});
