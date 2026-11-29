/**
 * Antigravity emit: the whole `AGENTS.md` stays under the cap whatever the user wrote around the
 * block, and a carrier that shrinks prunes the rules file it no longer needs.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { cellEnv, makeSandbox } from '../helpers/sandbox.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const DRIVER = path.join(ROOT, 'bin', 'build-driver.mjs');
const sb = makeSandbox('agy-emit-');
after(() => sb.cleanup());

const lf = (p) => readFileSync(p, 'utf8').split('\r\n').join('\n');

function emit(out) {
  const home = path.join(sb.path, 'home');
  mkdirSync(home, { recursive: true });
  const r = spawnSync(process.execPath, [DRIVER, '--emit', 'antigravity', '--theme', 'neutral', '--out', out],
    { cwd: ROOT, env: cellEnv(home), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
}

test('the user prose around the block counts against AGENTS.md, and a shrink prunes the old chunk', () => {
  const out = path.join(sb.path, 'repo');
  mkdirSync(out, { recursive: true });
  const agents = path.join(out, 'AGENTS.md');
  const prose = `# My own notes\n${'my own line of notes that stays\n'.repeat(400)}`; // ~12 800 bytes
  writeFileSync(agents, prose);
  emit(out);

  const first = lf(agents);
  assert.ok(first.startsWith(prose), 'the user text must survive in front of the block');
  assert.ok(Buffer.byteLength(first, 'utf8') <= 22_000, `AGENTS.md is ${Buffer.byteLength(first, 'utf8')} bytes`);
  const rules = path.join(out, '.agents', 'rules');
  assert.ok(existsSync(path.join(rules, 'geneseed-2.md')) && existsSync(path.join(rules, 'geneseed-3.md')),
    'with 12 800 bytes of user prose the carrier needs three files');
  for (const n of ['geneseed-2.md', 'geneseed-3.md']) {
    assert.ok(Buffer.byteLength(lf(path.join(rules, n)), 'utf8') <= 22_000, n);
  }

  // The user clears their prose: the carrier fits in two files, and the third is retired.
  writeFileSync(agents, first.slice(prose.length));
  emit(out);
  assert.ok(existsSync(path.join(rules, 'geneseed-2.md')));
  assert.ok(!existsSync(path.join(rules, 'geneseed-3.md')), 'a retired chunk file must be pruned');
});
