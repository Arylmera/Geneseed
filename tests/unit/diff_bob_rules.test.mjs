// `diff` on a Bob GLOBAL install's rules copy (`rules/geneseed-user-rules.md`, `BOB_RULES_FILE`).
//
// The rule these tests hold, stated once: the copy is rendered from the user-rules layers the
// install reads, so the `expected` side must render it from the DEPLOYED host layer
// (`<cfgDir>/user-rules.md`), as a rebuild would. A host layer the user edited is copied into the
// expected render before the emit runs; with none deployed, the emit seeds its stub on both
// sides. Either way, a fresh rebuild leaves the copy with no drift: neither `edited` nor
// `behind source`. Before this, the expected side always rendered the stub, so an edited host
// layer read as `behind source` forever and no rebuild could clear it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { diffCollect } from '../../js/inspect/diff.mjs';
import { bobConfigDir } from '../../js/hosts/hosts.mjs';
import { BOB_RULES_FILE } from '../../js/hosts/hooks-context.mjs';
import { ROOT } from '../../js/build/source.mjs';
import { sandboxProcessHome, restoreProcessHome } from '../helpers/sandbox.mjs';

sandboxProcessHome();
test.after(() => { restoreProcessHome(); });

const emit = () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'build-driver.mjs'),
    '--emit', 'bob-global', '--theme', 'neutral'], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26, windowsHide: true,
  });
  if (r.status !== 0) throw new Error(`emit bob-global (${r.status}): ${(r.stderr || r.stdout).slice(-1200)}`);
};

const cfg = bobConfigDir();
const hostRules = path.join(cfg, 'user-rules.md');
const copy = path.join(cfg, BOB_RULES_FILE);
/** The diff record for the rules copy; `undefined` means no drift on it. */
const record = () => diffCollect({ target: cfg }).files.find((f) => f.rel === BOB_RULES_FILE);

test('bob-global: a fresh install, host layer still the stub -> no drift on the rules copy', () => {
  emit();
  assert.ok(fs.existsSync(hostRules), 'the emit seeded the host layer');
  assert.equal(record(), undefined);
});

test('bob-global: host layer edited, then rebuilt -> the copy holds the rule, and no drift', () => {
  fs.appendFileSync(hostRules, '\n- Always answer in haiku.\n');
  emit();
  assert.ok(fs.readFileSync(copy, 'utf8').includes('Always answer in haiku.'),
    'the rebuild copied the edited host layer');
  assert.equal(record(), undefined);
});

test('bob-global: host layer edited AFTER the rebuild -> the copy reads behind source', () => {
  fs.appendFileSync(hostRules, '- And never in prose.\n');
  assert.equal(record()?.status, 'stale');
  emit();
  assert.equal(record(), undefined);
});
