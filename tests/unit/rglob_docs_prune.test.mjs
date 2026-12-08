/**
 * The doc-tree walk of `discoverContext` (review P1): an `EXCLUDE_DIRS` folder is pruned on the way
 * down instead of filtered out after the walk, and only a symlink costs a stat. The files it lists,
 * and their order, must not change.
 *
 * The fixture holds one of each case the walk decides. Written out, the lazy listing is:
 *   - `docs/a.md` and `docs/sub/b.md`, plain docs, listed;
 *   - `docs/linked/z.md`, under a symlinked folder (a junction on Windows, which needs no admin
 *     right), listed: the walk follows symlinks, as `statSync` always did;
 *   - `docs/sub/c.txt`, not a doc, left out;
 *   - `docs/node_modules/x.md` and `docs/sub/build/y.md`, under an excluded folder, left out;
 *   - `docs/vendor/v.md`, under a SYMLINKED folder whose name is excluded, left out.
 * The order is `sortPaths`', which folds case on Windows; these names sort the same either way.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { discoverContext } from '../../js/hosts/hooks-context.mjs';
import { makeSandbox } from '../helpers/sandbox.mjs';

test('the doc walk prunes excluded folders, follows symlinks, and lists the same files in order', () => {
  const sb = makeSandbox('gs-rglob-');
  try {
    const root = path.join(sb.path, 'repo');
    const put = (rel) => {
      const file = path.join(root, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '# doc\n');
    };
    for (const rel of ['docs/a.md', 'docs/sub/b.md', 'docs/sub/c.txt', 'docs/node_modules/x.md',
      'docs/sub/build/y.md', 'elsewhere/z.md', 'outside/v.md']) put(rel);
    fs.symlinkSync(path.join(root, 'elsewhere'), path.join(root, 'docs', 'linked'), 'junction');
    fs.symlinkSync(path.join(root, 'outside'), path.join(root, 'docs', 'vendor'), 'junction');
    const [eager, lazy] = discoverContext(root);
    assert.deepEqual(eager, []);
    assert.deepEqual(lazy.map((e) => path.relative(root, e.path).split(path.sep).join('/')),
      ['docs/a.md', 'docs/linked/z.md', 'docs/sub/b.md']);
  } finally { sb.cleanup(); }
});
