// `tests/mutate.mjs`'s selection half: which rows `--changed` runs, and what a gate may name.
//
// NOTHING HERE MUTATES OR SPAWNS. The matrix itself is minutes of edited product files; what
// can be decided from the table alone is decided here, on every push.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MUTATIONS, gateFiles, rowsTouchedBy } from '../mutate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const row = (id, file, gate) => ({ id, file, gate, find: '', replace: '' });
const ROWS = [
  row('A', 'js/fixture/a.mjs', ['--test', 'tests/unit/a.test.mjs']),
  row('B', 'js/fixture/b.mjs', ['--test', '--test-name-pattern=x', 'tests/unit/b.test.mjs']),
  row('C', 'js/fixture/c.mjs', null),
];

// Each row: the changed files, then the ids `--changed` must run, then why.
const CASES = [
  [['js/fixture/a.mjs'], ['A'], 'the mutated file changed'],
  [['tests/unit/b.test.mjs'], ['B'], 'the gate file changed: the gate may no longer kill'],
  [['js/fixture/c.mjs'], [], 'an ungated row has nothing to run'],
  [['README.md'], [], 'a change no row names runs nothing'],
  [['tests/mutate.mjs'], ['A', 'B'], 'the table itself changed: every gated row'],
  [[], [], 'an empty diff runs nothing'],
];

for (const [changed, want, why] of CASES) {
  test(`--changed selects ${JSON.stringify(want)} for ${JSON.stringify(changed)}: ${why}`, () => {
    assert.deepEqual(rowsTouchedBy(changed, ROWS).map((m) => m.id), want);
  });
}

test('a gate\'s files are its non-flag arguments', () => {
  assert.deepEqual(gateFiles(['--test', '--test-name-pattern=x', 'tests/unit/b.test.mjs']),
    ['tests/unit/b.test.mjs']);
  assert.deepEqual(gateFiles(['tests/golden.mjs', '--idempotent', '--only', 'neutral/claude']),
    ['tests/golden.mjs', 'neutral/claude']);
});

test('every gate names files that exist, and none is the whole unit suite', () => {
  // The whole-suite gate made `--all` ~90 min of saturated CPU (26 rows x one suite each); every
  // row now names the file measured to kill it. A glob here would quietly bring that back, and a
  // missing file would make its row unrunnable.
  for (const m of MUTATIONS.filter((x) => x.gate)) {
    assert.ok(!m.gate.some((a) => a.includes('*')), `${m.id} gates on a glob: ${m.gate.join(' ')}`);
    const files = gateFiles(m.gate).filter((f) => f.endsWith('.mjs'));
    assert.ok(files.length > 0, `${m.id} names no gate file`);
    for (const f of files) assert.ok(fs.existsSync(path.join(ROOT, f)), `${m.id}: ${f} is missing`);
  }
});
