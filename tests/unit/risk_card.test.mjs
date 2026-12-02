// Direct mode's re-score (`js/hosts/risk-card.mjs`): the risk the session declared in
// `.geneseed/risk-card.json`, scored again on the real diff at Stop.
//
// The verdict is a table with its answers written out; the wiring runs through the real hook
// binary on a real git repo, in both directions: a change that stays inside what it declared
// prints NOTHING on stdout, and one that the diff makes blocking prints one block, once per card.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { cardVerdict, RISK_CARD } from '../../js/hosts/risk-card.mjs';
import { homeOverrides, makeSandbox } from '../helpers/sandbox.mjs';
import { spawnHook } from '../helpers/hook_run.mjs';

const row = (file, added = 1, deleted = 0) => ({ file, added, deleted });

test('cardVerdict: a block only when the diff makes a non-blocking declaration blocking', () => {
  const card = (over = {}) => ({ actions: ['logic'], writeSet: ['src/a.js'], ...over });
  // Each row: what it shows, the card, the diff rows, then the score it blocks at (null: no block).
  const rows = [
    ['a change inside its write set stays at what it declared', card(), [row('src/a.js')], null],
    ['a file outside the write set raises it to 0.8, blocking under balanced', card(), [row('src/b.js')], 0.8],
    ['a write-set glob covers the files under it', card({ writeSet: ['src/**'] }), [row('src/x/y.js')], null],
    ['more than 20 deleted lines count as a deletion', card(), [row('src/a.js', 0, 21)], 0.8],
    ['20 deleted lines are not yet one', card(), [row('src/a.js', 0, 20)], null],
    ['a contracts file counts as an api change', card({ writeSet: ['api.d.ts'], contracts: ['api.d.ts'] }),
      [row('api.d.ts')], 0.8],
    // The session owed the user an approval already; the gate does not police it.
    ['a declaration that was already blocking is not the gate\'s', card({ actions: ['api'] }), [row('src/b.js')], null],
    ['aggressive keeps 0.8 soft', card({ preset: 'aggressive' }), [row('src/b.js')], null],
    ['prudent makes a declared logic change blocking already', card({ preset: 'prudent' }), [row('src/b.js')], null],
    ['an unknown preset reads as balanced', card({ preset: 'yolo' }), [row('src/b.js')], 0.8],
    ['the card itself is never part of the change', card(), [row(RISK_CARD)], null],
    ['an unknown action is no card', card({ actions: ['refactor'] }), [row('src/b.js')], null],
    ['a card without a write set is no card', { actions: ['logic'] }, [row('src/b.js')], null],
    ['no card is no card', null, [row('src/b.js')], null],
  ];
  for (const [what, c, diff, want] of rows) {
    const v = cardVerdict(c, diff);
    assert.equal(v ? v.score : null, want, what);
  }
});

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });

/** A committed repo with `src/a.js`, an install root, and a Stop runner over the real hook. */
function repo() {
  const sb = makeSandbox();
  const proj = path.join(sb.path, 'proj');
  fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
  git(proj, 'init', '-q');
  git(proj, 'config', 'user.email', 't@example.invalid');
  git(proj, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(proj, 'src', 'a.js'), 'a\n');
  git(proj, 'add', '.');
  git(proj, 'commit', '-qm', 'base');
  const base = git(proj, 'rev-parse', 'HEAD').trim();
  const install = path.join(sb.path, 'install');
  fs.mkdirSync(path.join(install, 'notebook'), { recursive: true });
  const env = { ...process.env, ...homeOverrides(path.join(sb.path, 'home')) };
  delete env.GENESEED_LLM;
  delete env.GENESEED_LEARN_CHILD;
  const writeCard = (card) => {
    fs.mkdirSync(path.join(proj, '.geneseed'), { recursive: true });
    fs.writeFileSync(path.join(proj, RISK_CARD), JSON.stringify({ base, ...card }));
  };
  const stop = (extra = {}) => {
    const payload = { hook_event_name: 'Stop', session_id: 's', cwd: proj, stop_hook_active: false, ...extra };
    const p = spawnHook(['learn', '--memory', path.join(install, 'memory')], JSON.stringify(payload), { cwd: proj, env });
    return { rc: p.status, out: p.stdout, err: p.stderr };
  };
  return { sb, proj, writeCard, stop, write: (rel, text) => fs.writeFileSync(path.join(proj, rel), text) };
}

test('learn on Stop: a diff that leaves its write set is sent back once per card', () => {
  const r = repo();
  try {
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
    r.write('src/a.js', 'b\n');
    const inside = r.stop();
    assert.equal(inside.rc, 0, inside.err);
    assert.equal(inside.out, '', 'a change inside what it declared prints nothing');

    r.write('src/new.js', 'x\n');
    const outside = r.stop();
    assert.equal(outside.rc, 0, outside.err);
    const v = JSON.parse(outside.out);
    assert.equal(v.decision, 'block');
    assert.match(v.reason, /^Geneseed \(direct mode risk\) — the diff since [0-9a-f]+ scores 0\.8, blocking under the balanced preset, above the 0\.4 declared in \.geneseed\/risk-card\.json: outside the write set: src\/new\.js\. Stop and get the user's approval/);

    assert.equal(r.stop().out, '', 'the same card never blocks twice');
    // The session rewrites the card to what the change is: judged afresh, and now within it.
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js', 'src/new.js'] });
    assert.equal(r.stop().out, '');
  } finally { r.sb.cleanup(); }
});

test('learn on Stop: no card, a loop, or a base git cannot read is never judged', () => {
  const r = repo();
  try {
    r.write('src/new.js', 'x\n');
    assert.equal(r.stop().out, '', 'no card: Foreman, a loop, or a session that declared nothing');
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'], base: 'no-such-ref' });
    const bad = r.stop();
    assert.equal(bad.out, '');
    assert.match(bad.err, /\[risk-gate\] git diff against no-such-ref failed — not judged\./);
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'], base: '--output=evil' });
    assert.equal(r.stop().out, '', 'a leading dash in base is rejected before spawning git');
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
    r.write('LOOP.md', '# loop\n');
    assert.equal(r.stop().out, '', 'a loop scores its own iterations');
  } finally { r.sb.cleanup(); }
});

test('learn on Stop: an untracked file older than the card is not the change\'s', () => {
  const r = repo();
  try {
    r.write('scratch.txt', 'old\n');
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(r.proj, 'scratch.txt'), past, past);
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
    r.write('src/a.js', 'b\n');
    assert.equal(r.stop().out, '');
  } finally { r.sb.cleanup(); }
});
