/**
 * `statLine` / `lineOf` (js/lib/stat-key.mjs), the key of every file-keyed memo. A key must change when
 * the file a memo read could have changed: its size, its mtime, its ctime, or the file itself
 * (a new inode, which is what a write-then-rename makes). The stats below are written out, not
 * taken: a real filesystem cannot give a same-size, same-times rewrite with a new inode on
 * demand, because a rename moves ctime. The last test ties the real `statLine` to the bigint
 * inode, which a Number stat would round above 2^53.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { lineOf, statLine } from '../../js/lib/stat-key.mjs';
import { makeSandbox } from '../helpers/sandbox.mjs';

const BASE = { size: 120n, mtimeNs: 1797844877482002800n, ctimeNs: 1797844877482002800n, ino: 17732923535768214n };

test('each stat field the key holds changes it, and nothing else does', () => {
  const key = lineOf('/a.json', BASE);
  const rows = [
    ['a new inode (same size and times)', { ...BASE, ino: 17732923535768215n }, true],
    ['another size', { ...BASE, size: 121n }, true],
    ['another mtime', { ...BASE, mtimeNs: BASE.mtimeNs + 1n }, true],
    ['another ctime', { ...BASE, ctimeNs: BASE.ctimeNs + 1n }, true],
    ['another atime', { ...BASE, atimeNs: 5n }, false],
  ];
  for (const [name, s, changes] of rows) assert.equal(lineOf('/a.json', s) !== key, changes, name);
});

test('an absent file is the path alone', () => {
  assert.equal(lineOf('/a.json', null), '/a.json|-');
  const sb = makeSandbox();
  try { assert.equal(statLine(path.join(sb.path, 'nope.json')), `${path.join(sb.path, 'nope.json')}|-`); } finally { sb.cleanup(); }
});

test('the real key is the line of a bigint stat', () => {
  const sb = makeSandbox();
  try {
    const p = path.join(sb.path, 'a.json');
    fs.writeFileSync(p, '{}');
    assert.equal(statLine(p), lineOf(p, fs.statSync(p, { bigint: true })));
  } finally { sb.cleanup(); }
});
