/**
 * Antigravity's carrier is split: chunk 1 is the managed block of `.agents/AGENTS.md`, the rest are
 * `.agents/rules/geneseed-<n>.md`, and every build so far puts the install markers (`Active packs`,
 * `Done gate: off`, `Shared tier: on`, `Context window`) past chunk 1. Every reader of those markers
 * on this host reads the whole carrier, in chunk order (Gemini review F8):
 *   - the rebuild read-back (js/hosts/installs.mjs: packs, gates, shared tier, context window), so a
 *     rebuild or an upgrade re-renders the install as it was built;
 *   - the relay ceiling (`windowOfRoot`, js/hosts/hooks-relay.mjs), read from the install root.
 * A default build reads back the defaults, so the rows below cannot pass on a reader that answers
 * the default whatever the carrier says.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { cellEnv, makeSandbox, restoreProcessHome, sandboxProcessHome } from '../helpers/sandbox.mjs';
import { contextWindowOfDir, doctrinesOfDir, gatesOfDir, sharedTierOfDir } from '../../js/hosts/installs.mjs';
import { windowOfRoot } from '../../js/hosts/hooks-relay.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const DRIVER = path.join(ROOT, 'bin', 'build-driver.mjs');
const HOME = sandboxProcessHome();
const sb = makeSandbox('agy-markers-');
after(() => { sb.cleanup(); restoreProcessHome(); });

function emit(name, ...flags) {
  const repo = path.join(sb.path, name);
  mkdirSync(repo, { recursive: true });
  const r = spawnSync(process.execPath, [DRIVER, '--emit', 'antigravity', '--theme', 'neutral', '--out', repo, ...flags],
    { cwd: ROOT, env: cellEnv(HOME), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return repo;
}

const built = emit('built', '--shared-tier', 'on', '--no-done-gate', '--context-window', '1m');
const plain = emit('plain');

test('the markers of this build sit past chunk 1 (else the rows below prove nothing)', () => {
  const block = readFileSync(path.join(built, '.agents', 'AGENTS.md'), 'utf8');
  for (const re of [/^Active packs:/m, /^Done gate: off/m, /^Shared tier: on/m, /^Context window: 1m/m]) {
    assert.doesNotMatch(block, re, String(re));
  }
});

test('the rebuild read-back reads the markers across the chunks (F8)', () => {
  assert.equal(sharedTierOfDir(built, 'antigravity'), true);
  assert.equal(gatesOfDir(built, 'antigravity').doneGate, false);
  // Unread, the pack list is null ("unknown"), never the packs this build has.
  assert.deepEqual(doctrinesOfDir(built, 'antigravity'), ['craft', 'rigor', 'ops', 'process', 'comms']);
  assert.equal(contextWindowOfDir(built, 'antigravity'), '1m');
  // The control: a default build reads back the defaults.
  assert.equal(sharedTierOfDir(plain, 'antigravity'), false);
  assert.equal(gatesOfDir(plain, 'antigravity').doneGate, true);
});

test('the relay ceiling reads the context window across the chunks (F8)', () => {
  assert.equal(windowOfRoot(path.join(built, '.agents')), '1m');
  assert.equal(windowOfRoot(path.join(plain, '.agents')), '200k');
});
