// `diff` on a Bob or Antigravity GLOBAL install's rules copy (`rules/geneseed-user-rules.md`,
// `RULES_COPY_FILE`; Antigravity's chunk 1, which every copy of these sizes fits in).
//
// The rule these tests hold, stated once: the copy is rendered from the user-rules layers the
// install reads, so the `expected` side must render it from the DEPLOYED host layer
// (`<cfgDir>/user-rules.md`), as a rebuild would. A host layer the user edited is copied into the
// expected render before the emit runs; with none deployed, the emit seeds its stub on both
// sides. Either way, a fresh rebuild leaves the copy with no drift: neither `edited` nor
// `behind source`. The shared tier's layer is in the copy too, and the expected render reads it
// where the install does, so the same holds for it. Before this, the expected side always rendered the stub, so an edited host
// layer read as `behind source` forever and no rebuild could clear it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { diffCollect } from '../../js/inspect/diff.mjs';
import { antigravityConfigDir, bobConfigDir } from '../../js/hosts/hosts.mjs';
import { RULES_COPY_FILE } from '../../js/hosts/hooks-context.mjs';
import { ROOT } from '../../js/build/source.mjs';
import { sharedPaths } from '../../js/lib/machine-dir.mjs';
import { sandboxProcessHome, restoreProcessHome } from '../helpers/sandbox.mjs';

sandboxProcessHome();
test.after(() => { restoreProcessHome(); });

for (const [host, configDir] of [['bob', bobConfigDir], ['antigravity', antigravityConfigDir]]) {
  const emit = () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'build-driver.mjs'),
      '--emit', `${host}-global`, '--theme', 'neutral'], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26, windowsHide: true,
    });
    if (r.status !== 0) throw new Error(`emit ${host}-global (${r.status}): ${(r.stderr || r.stdout).slice(-1200)}`);
  };

  const cfg = configDir();
  const hostRules = path.join(cfg, 'user-rules.md');
  const copy = path.join(cfg, RULES_COPY_FILE);
  /** The diff record for the rules copy; `undefined` means no drift on it. */
  const record = () => diffCollect({ target: cfg }).files.find((f) => f.rel === RULES_COPY_FILE);

  test(`${host}-global: a fresh install, host layer still the stub -> no drift on the rules copy`, () => {
    emit();
    assert.ok(fs.existsSync(hostRules), 'the emit seeded the host layer');
    assert.equal(record(), undefined);
  });

  test(`${host}-global: host layer edited, then rebuilt -> the copy holds the rule, and no drift`, () => {
    fs.appendFileSync(hostRules, '\n- Always answer in haiku.\n');
    emit();
    assert.ok(fs.readFileSync(copy, 'utf8').includes('Always answer in haiku.'),
      'the rebuild copied the edited host layer');
    assert.equal(record(), undefined);
  });

  test(`${host}-global: host layer edited AFTER the rebuild -> the copy reads behind source`, () => {
    fs.appendFileSync(hostRules, '- And never in prose.\n');
    assert.equal(record()?.status, 'stale');
    emit();
    assert.equal(record(), undefined);
  });

  // The shared tier's layer (a global install always has one): read in place by both renders, never
  // seeded, so an edit to it after the rebuild reads as behind source and the next rebuild clears
  // it, as for the host layer.
  test(`${host}-global: shared tier layer edited, then rebuilt -> the copy holds it, and no drift`, () => {
    fs.appendFileSync(sharedPaths().rules, '\n## R90 — Tier rule\nAlways cite the file.\n');
    emit();
    assert.ok(fs.readFileSync(copy, 'utf8').includes('Always cite the file.'), 'the rebuild copied the tier layer');
    assert.equal(record(), undefined);
  });

  test(`${host}-global: shared tier layer edited AFTER the rebuild -> the copy reads behind source`, () => {
    fs.appendFileSync(sharedPaths().rules, '\n## R91 — Another tier rule\nNever guess a path.\n');
    assert.equal(record()?.status, 'stale');
    emit();
    assert.equal(record(), undefined);
  });
}
