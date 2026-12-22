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

import { cardVerdict, diffLatch, diffVerdict, reflogMovedAt, RISK_CARD } from '../../js/hosts/risk-card.mjs';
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
  // A session's write goes through the real rule-gate first, as Claude Code's PreToolUse does:
  // that is what records the file as the session's (js/hosts/risk-touch.mjs). `as` is the path
  // the tool call names, the absolute one by default.
  // `tool: 'Edit'` names no whole content, as Claude Code's Edit does.
  const touch = (rel, text, { sid = 's', as = path.join(proj, rel), tool = 'Write' } = {}) => {
    const payload = { hook_event_name: 'PreToolUse', session_id: sid, cwd: proj, tool_name: tool,
      tool_input: tool === 'Edit' ? { file_path: as, old_string: '', new_string: text } : { file_path: as, content: text } };
    const p = spawnHook(['rule-gate', '--root', install], JSON.stringify(payload), { cwd: proj, env });
    assert.equal(p.status, 0, p.stderr);
    fs.mkdirSync(path.dirname(path.join(proj, rel)), { recursive: true });
    fs.writeFileSync(path.join(proj, rel), text);
  };
  // `sid: null`: another agent's card, written where no gate of this install saw it.
  const writeCard = (card, { sid = 's', tool = 'Write' } = {}) => {
    const text = JSON.stringify({ base, ...card });
    if (sid === null) {
      fs.mkdirSync(path.join(proj, '.geneseed'), { recursive: true });
      fs.writeFileSync(path.join(proj, RISK_CARD), text);
    } else touch(RISK_CARD, text, { sid, tool });
  };
  const stop = (extra = {}) => {
    const payload = { hook_event_name: 'Stop', session_id: 's', cwd: proj, stop_hook_active: false, ...extra };
    const p = spawnHook(['learn', '--memory', path.join(install, 'memory')], JSON.stringify(payload), { cwd: proj, env });
    return { rc: p.status, out: p.stdout, err: p.stderr };
  };
  // `write`: another agent's change, made where no gate of this session saw it.
  return { sb, proj, base, writeCard, stop, touch, write: (rel, text) => fs.writeFileSync(path.join(proj, rel), text) };
}

test('learn on Stop: a diff that leaves its write set is sent back once per card', () => {
  const r = repo();
  try {
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
    r.touch('src/a.js', 'b\n');
    const inside = r.stop();
    assert.equal(inside.rc, 0, inside.err);
    assert.equal(inside.out, '', 'a change inside what it declared prints nothing');

    r.touch('src/new.js', 'x\n');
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
    r.touch('src/a.js', 'b\n');
    assert.equal(r.stop().out, '');
  } finally { r.sb.cleanup(); }
});

// ---- other sessions in the same tree (Terra R3) -------------------------------------------------
// Several agents can work on one checkout. The gate judges the session that stops, on the files that
// session wrote, against the card that session wrote; the rest of the tree is other agents' work.

const outsideBlock = /outside the write set: src\/new\.js\./;

test('learn on Stop: a card another session wrote is not this session\'s to answer for', () => {
  const r = repo();
  try {
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] }, { sid: 'a' });
    r.touch('src/new.js', 'x\n', { sid: 'a' });
    assert.equal(r.stop({ session_id: 'b' }).out, '', 'session b wrote nothing: never blocked by a\'s card');
    // Control: the session that wrote the card is still judged by it.
    assert.match(JSON.parse(r.stop({ session_id: 'a' }).out).reason, outsideBlock);
    // A card no gate saw written (another install, a hand edit) belongs to no session here.
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'], preset: 'balanced' }, { sid: null });
    assert.equal(r.stop({ session_id: 'a' }).out, '', 'a overwritten by an unrecorded writer');
  } finally { r.sb.cleanup(); }
});

test('learn on Stop: a card another session rewrote after this one is no longer this session\'s', () => {
  const r = repo();
  try {
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] }, { sid: 'a' });
    r.touch('src/new.js', 'x\n', { sid: 'a' });
    // b's card would block a's change all the same: only its writer makes it not a's.
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'], preset: 'balanced' }, { sid: 'b' });
    assert.equal(r.stop({ session_id: 'a' }).out, '', 'the card on disk is b\'s now');
    // a's own last card write an Edit (no whole content to compare): b's later write still tells.
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'], preset: 'aggressive' }, { sid: 'a', tool: 'Edit' });
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'], preset: 'prudent' }, { sid: 'b', tool: 'Edit' });
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'], contracts: [] }, { sid: null });
    assert.equal(r.stop({ session_id: 'a' }).out, '', 'b wrote the card after a\'s Edit');
  } finally { r.sb.cleanup(); }
});

test('learn on Stop: only the files this session wrote are judged', () => {
  const r = repo();
  try {
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
    r.touch('src/a.js', 'b\n');
    // Another agent's work: a new file, a large deletion, and a commit after the card's base.
    r.write('src/other.js', 'o\n');
    r.write('big.txt', `${'l\n'.repeat(40)}`);
    git(r.proj, 'add', 'big.txt');
    git(r.proj, 'commit', '-qm', 'other agent');
    r.write('big.txt', '');
    assert.equal(r.stop().out, '', 'other agents\' files, commits and deletions are not this change');
    // The session's own file outside its write set still blocks: the gate keeps its teeth.
    r.touch('src/new.js', 'x\n');
    const v = JSON.parse(r.stop().out);
    assert.match(v.reason, outsideBlock);
    assert.doesNotMatch(v.reason, /other\.js|big\.txt|lines deleted/, 'only the session\'s own rows are scored');
  } finally { r.sb.cleanup(); }
});

test('learn on Stop: a recorded path in another case or a relative form still matches', () => {
  const r = repo();
  try {
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
    // Claude Code on Windows can name the file with a different drive-letter case; a relative path
    // resolves against the session's cwd.
    const abs = path.join(r.proj, 'src', 'new.js');
    const as = process.platform === 'win32' ? abs[0].toLowerCase() === abs[0] ? abs[0].toUpperCase() + abs.slice(1)
      : abs[0].toLowerCase() + abs.slice(1) : abs;
    r.touch('src/new.js', 'x\n', { as });
    assert.match(JSON.parse(r.stop().out).reason, outsideBlock);
    // A new card (the one above blocked once already), still without the new files.
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'], preset: 'balanced' });
    r.touch('src/rel.js', 'x\n', { as: path.join('src', 'rel.js') });
    assert.match(JSON.parse(r.stop().out).reason, /outside the write set: src\/new\.js, src\/rel\.js\./);
  } finally { r.sb.cleanup(); }
});

test('learn on Stop: a file another agent had changed before this session wrote it is asked about', () => {
  const r = repo();
  try {
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
    r.write('src/a.js', 'other agent\n');
    r.touch('src/a.js', 'mine\n');
    const v = JSON.parse(r.stop().out);
    assert.equal(v.decision, 'block');
    assert.match(v.reason, /another agent had changed before this session wrote it: src\/a\.js/);
    assert.doesNotMatch(v.reason, /scores/, 'no score rise to report: the shared file is the reason');
    // Control: a file the session alone changed is not shared, CRLF on disk or not.
    const r2 = repo();
    try {
      r2.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
      r2.write('src/a.js', 'a\r\n');
      r2.touch('src/a.js', 'mine\n');
      assert.equal(r2.stop().out, '', 'a CRLF copy of the base is the base');
    } finally { r2.sb.cleanup(); }
  } finally { r.sb.cleanup(); }
});

test('learn on Stop: a large file beside a shared one does not switch the shared check off', () => {
  const r = repo();
  try {
    // Base blobs past spawnSync's default 1 MiB stdout once silenced the check for every file.
    r.write('big.txt', `${'x'.repeat(1023)}\n`.repeat(1500));
    git(r.proj, 'add', 'big.txt');
    git(r.proj, 'commit', '-qm', 'big');
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js', 'big.txt'], base: git(r.proj, 'rev-parse', 'HEAD').trim() });
    r.touch('big.txt', 'small now\n');
    r.write('src/a.js', 'other agent\n');
    r.touch('src/a.js', 'mine\n');
    const out = r.stop().out;
    assert.notEqual(out, '', 'the shared file is still reported');
    assert.match(JSON.parse(out).reason, /another agent had changed before this session wrote it: src\/a\.js/);
    assert.doesNotMatch(JSON.parse(out).reason, /big\.txt/, 'big.txt was the base');
  } finally { r.sb.cleanup(); }
});

test('learn on Stop: write records older than 30 days are pruned', () => {
  const r = repo();
  try {
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
    const dir = path.join(r.sb.path, 'install', 'notebook', 'done-gate');
    const old = path.join(dir, 'touched-gone.jsonl');
    const recent = path.join(dir, 'touched-kept.jsonl');
    fs.writeFileSync(old, '');
    fs.writeFileSync(recent, '');
    const past = new Date(Date.now() - 31 * 86_400_000);
    fs.utimesSync(old, past, past);
    r.stop();
    assert.equal(fs.existsSync(old), false, 'a month-old record is gone');
    assert.equal(fs.existsSync(recent), true, 'a recent one stays');
    assert.equal(fs.existsSync(path.join(dir, 'touched-s.jsonl')), true, 'the session\'s own stays');
  } finally { r.sb.cleanup(); }
});

test('rule-gate: a risk card write gives .geneseed/ its personal .gitignore first', () => {
  const r = repo();
  try {
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
    assert.ok(fs.readFileSync(path.join(r.proj, '.geneseed', '.gitignore'), 'utf8').startsWith('/*\n'));
    assert.equal(git(r.proj, 'status', '--porcelain', '--untracked-files=all').split('\n')
      .filter((l) => l.includes('risk-card')).length, 0, 'the card never shows as untracked');
  } finally { r.sb.cleanup(); }
});

// ---- git hardening (review 2026-12, S10) ----------------------------------------------------------
// A repo's own config can name `core.fsmonitor` as a program, which `git diff` and `git ls-files`
// then run. The gate reads a repo it does not trust, so every git call it makes switches fsmonitor
// off, as js/hosts/loss.mjs does. The control proves the fixture fires: plain git runs the script.
test('learn on Stop: a repo-configured fsmonitor program never runs', () => {
  const r = repo();
  try {
    const marker = path.join(r.sb.path, 'fsmonitor-ran');
    const script = path.join(r.sb.path, 'fsmonitor.sh');
    fs.writeFileSync(script, `#!/bin/sh\necho ran >> "${marker.replaceAll('\\', '/')}"\n`, { mode: 0o755 });
    git(r.proj, 'config', 'core.fsmonitor', script.replaceAll('\\', '/'));
    r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
    r.touch('src/new.js', 'x\n');
    execFileSync('git', ['-C', r.proj, 'diff', '--numstat', 'HEAD', '--'], { stdio: 'ignore' });
    assert.equal(fs.existsSync(marker), true, 'control: plain git runs the repo\'s fsmonitor');
    fs.rmSync(marker);
    const v = r.stop();
    assert.match(JSON.parse(v.out).reason, outsideBlock, 'the gate reached its diff');
    assert.equal(fs.existsSync(marker), false, 'the gate ran the repo\'s fsmonitor program');
  } finally { r.sb.cleanup(); }
});

// ---- no card: the Stop scores the real diff (review 2026-12, C1) ----------------------------------
// The mode text no longer asks for a card before an edit. With none, the Stop scores the files this
// session wrote against HEAD: nothing is declared, so the score starts at 0 and the write set is
// those files, and only the diff's own escalation (more than 20 deleted lines, 0.8) or a file
// another agent changed first can speak. Direct mode only, under the install's trust preset.

const lines = (n, tag = 'l') => Array.from({ length: n }, (_, i) => `${tag}${i}`).join('\n') + '\n';
const commitAll = (r, msg) => { git(r.proj, 'add', '-A'); git(r.proj, '-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-qm', msg); };
const noCardBlock = (n) => new RegExp(`^Geneseed \\(direct mode risk\\) — this session's uncommitted change since [0-9a-f]{40} scores 0\\.8, blocking under the balanced preset: ${n} lines deleted\\. Stop and get the user's approval before you go on\\.$`);

test('reflogMovedAt: the last entry\'s time, rounded up, only when it names HEAD', () => {
  const sha = 'a'.repeat(40);
  const entry = (to, secs) => `${'0'.repeat(40)} ${to} t <t@example.invalid> ${secs} +0100\tcommit: x`;
  const rows = [
    ['the last entry names HEAD', `${entry('b'.repeat(40), 5)}\n${entry(sha, 1000)}\n`, 1_001_000],
    ['a stale log, HEAD moved without it', `${entry(sha, 5)}\n${entry('b'.repeat(40), 1000)}\n`, null],
    ['no log at all', '', null],
    ['a torn last line', `${entry(sha, 1000)}\n${sha} ${sha} t <t`, null],
  ];
  for (const [what, text, want] of rows) assert.equal(reflogMovedAt(text, sha), want, what);
});

test('diffLatch: the base and the kinds of reason, never their counts', () => {
  const v = (...reasons) => ({ reasons });
  assert.equal(diffLatch('b1', v('25 lines deleted')), diffLatch('b1', v('31 lines deleted')), 'one more deleted line is the same ask');
  assert.notEqual(diffLatch('b1', v('25 lines deleted')), diffLatch('b2', v('25 lines deleted')), 'a commit is a new base');
  assert.notEqual(diffLatch('b1', v('25 lines deleted')),
    diffLatch('b1', v('25 lines deleted', 'files another agent had changed before this session wrote it: src/a.js')), 'a shared file is a new reason');
});

test('diffVerdict: no write set to leave, so only deletions and shared files speak', () => {
  const own = { touched: ['src/a.js', 'src/new.js'], shared: [], fold: false };
  assert.equal(diffVerdict([row('src/a.js', 50, 3), row('src/new.js', 9)], own, 'balanced'), null, 'additions alone: silent');
  assert.equal(diffVerdict([row('src/other.js', 0, 90)], own, 'balanced'), null, 'another agent\'s deletions are not this change');
  const v = diffVerdict([row('src/a.js', 0, 21)], own, 'balanced');
  assert.deepEqual([v.score, v.declared, v.reasons, v.card], [0.8, 0, ['21 lines deleted'], false]);
  assert.equal(diffVerdict([row('src/a.js', 0, 20)], own, 'balanced'), null, 'twenty lines is not more than twenty');
  assert.equal(diffVerdict([row('src/a.js', 0, 21)], own, 'aggressive'), null, '0.8 is soft under aggressive');
  assert.deepEqual(diffVerdict([], { ...own, shared: ['src/a.js'] }, 'balanced').reasons,
    ['files another agent had changed before this session wrote it: src/a.js']);
});

test('learn on Stop, no card: this session\'s deletions block once per base and kind', () => {
  const r = repo();
  try {
    r.write('src/big.js', lines(40));
    commitAll(r, 'big');
    r.touch('src/a.js', 'b\n');
    assert.equal(r.stop().out, '', 'a small change with no card prints nothing');
    r.touch('src/big.js', lines(10));
    const v = JSON.parse(r.stop().out);
    assert.equal(v.decision, 'block');
    assert.match(v.reason, noCardBlock(31), 'every file it wrote: 30 lines in big.js, the one replaced in a.js');
    assert.equal(r.stop().out, '', 'the same ask never twice');
    r.touch('src/big.js', lines(4));
    assert.equal(r.stop().out, '', 'more deleted lines is the same kind of reason');
    commitAll(r, 'approved');
    r.write('src/big2.js', lines(30));
    commitAll(r, 'big2');
    r.touch('src/big2.js', lines(5));
    assert.match(JSON.parse(r.stop().out).reason, noCardBlock(25), 'a new base asks afresh');
  } finally { r.sb.cleanup(); }
});

test('learn on Stop, no card: another agent\'s deletions, and a session that wrote nothing, are not judged', () => {
  const r = repo();
  try {
    r.write('src/big.js', lines(40));
    commitAll(r, 'big');
    r.write('src/big.js', '');
    assert.equal(r.stop().out, '', 'this session wrote nothing');
    r.touch('src/a.js', 'b\n');
    assert.equal(r.stop().out, '', 'its one-line change is all it is judged on');
  } finally { r.sb.cleanup(); }
});

test('learn on Stop, no card: Direct mode only, under the install\'s trust preset', () => {
  const run = (setup, want) => {
    const r = repo();
    try {
      r.write('src/big.js', lines(40));
      commitAll(r, 'big');
      setup(path.join(r.sb.path, 'install'));
      r.touch('src/big.js', '');
      const { out } = r.stop();
      if (want) assert.match(JSON.parse(out).reason, want);
      else assert.equal(out, '');
    } finally { r.sb.cleanup(); }
  };
  const carrier = (lead) => (install) => fs.writeFileSync(path.join(install, 'CLAUDE.md'), `## Mode\n\n${lead} — the mode.\n`);
  const loop = (label) => (install) => {
    fs.mkdirSync(path.join(install, 'skills', 'loop'), { recursive: true });
    fs.writeFileSync(path.join(install, 'skills', 'loop', 'SKILL.md'), `# loop\n\nDefault trust preset: **${label}**\n`);
  };
  run(carrier('**Foreman**'), null);
  run(carrier('**Direct**'), /scores 0\.8, blocking under the balanced preset: 40 lines deleted/);
  run(() => {}, /blocking under the balanced preset/);
  run(loop('Aggressive'), null);
  run(loop('Prudent'), /blocking under the prudent preset: 40 lines deleted/);
  // No loop skill (the factories kit is off): the carrier's `Trust preset:` line names it.
  const direct = (p) => (install) => fs.writeFileSync(path.join(install, 'CLAUDE.md'), `## Mode\n\n**Direct** — the mode.\n\nTrust preset: ${p}\n`);
  run(direct('prudent'), /blocking under the prudent preset: 40 lines deleted/);
  run(direct('aggressive'), null);
});

test('learn on Stop, no card: a file another agent changed first is asked about, a file the session committed is not', () => {
  const r = repo();
  try {
    // HEAD moved a minute ago: the session's writes below all come after it.
    const log = path.join(r.proj, '.git', 'logs', 'HEAD');
    fs.writeFileSync(log, fs.readFileSync(log, 'utf8').replace(/> (\d+) /g, (_, s) => `> ${Number(s) - 60} `));
    r.write('src/a.js', 'other agent\n');
    r.touch('src/a.js', 'mine\n');
    const v = JSON.parse(r.stop().out);
    assert.match(v.reason, /^Geneseed \(direct mode risk\) — this session shares files with another agent's change since [0-9a-f]{40}: files another agent had changed before this session wrote it: src\/a\.js\. Stop and get the user's approval before you go on\.$/);

    const q = repo();
    try {
      q.touch('src/a.js', 'mine\n');
      commitAll(q, 'mine');
      q.touch('src/a.js', 'mine again\n');
      assert.equal(q.stop().out, '', 'its first write came before HEAD moved: its own committed work');
    } finally { q.sb.cleanup(); }
  } finally { r.sb.cleanup(); }
});

// The session's start (review 2026-12, C1/Q20) is the first timestamp of its transcript that
// carries its own session id. A file whose content before the session's first recorded write was
// not HEAD's is shared only when that content dates from BEFORE the start (its mtime then): one
// changed at or after the start is the session's own shell work (`sed -i`, a codegen, a build).
// Each case pins the mtime by hand (`fs.utimesSync`), so no clock decides the answer.
const START = Date.parse('2026-12-08T10:00:00.000Z');
function transcript(r, { sid = 's', at = START } = {}) {
  const file = path.join(r.sb.path, `transcript-${sid}.jsonl`);
  // The lines a Claude Code transcript opens with: an owner line with no time, then the session's.
  fs.writeFileSync(file, [
    JSON.stringify({ type: 'session-owner', sessionId: sid }),
    JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date(at).toISOString(), sessionId: sid }),
    JSON.stringify({ type: 'user', timestamp: new Date(at + 5000).toISOString(), sessionId: sid, message: { content: 'go' } }),
  ].map((l) => `${l}\n`).join(''));
  return file;
}
const mtime = (r, rel, ms) => fs.utimesSync(path.join(r.proj, rel), ms / 1000, ms / 1000);
/** `repo()` whose HEAD moved a minute ago: with no card, the session's writes all come after it. */
function startedRepo() {
  const r = repo();
  const log = path.join(r.proj, '.git', 'logs', 'HEAD');
  fs.writeFileSync(log, fs.readFileSync(log, 'utf8').replace(/> (\d+) /g, (_, s) => `> ${Number(s) - 60} `));
  return r;
}

test('learn on Stop: a file the session changed through the shell, then edited, is not shared', () => {
  for (const withCard of [false, true]) {
    const r = startedRepo();
    try {
      if (withCard) r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
      r.write('src/a.js', 'sed -i made this\n');
      mtime(r, 'src/a.js', START + 1000);
      r.touch('src/a.js', 'mine\n');
      assert.equal(r.stop({ transcript_path: transcript(r) }).out, '',
        `${withCard ? 'card' : 'no card'}: changed after the session started, so by the session itself`);
    } finally { r.sb.cleanup(); }
  }
});

test('learn on Stop: a file changed before the session started, then edited by it, is still shared', () => {
  for (const withCard of [false, true]) {
    const r = startedRepo();
    try {
      if (withCard) r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
      r.write('src/a.js', 'other agent\n');
      mtime(r, 'src/a.js', START - 1000);
      r.touch('src/a.js', 'mine\n');
      const out = r.stop({ transcript_path: transcript(r) }).out;
      assert.notEqual(out, '', `${withCard ? 'card' : 'no card'}: the other agent's change is asked about`);
      assert.match(JSON.parse(out).reason, /another agent had changed before this session wrote it: src\/a\.js/);
    } finally { r.sb.cleanup(); }
  }
});

test('learn on Stop: no start in the transcript\'s head keeps the content-only rule', () => {
  // Each row: what it shows, then the transcript (a path; null: none in the payload).
  const rows = [
    ['no transcript_path', () => null],
    ['a transcript that does not exist', (r) => path.join(r.sb.path, 'gone.jsonl')],
    ['another session\'s lines only', (r) => transcript(r, { sid: 'other' })],
    // A head is all that is read: a start past it is no start.
    ['a start past the bounded head', (r) => {
      const f = path.join(r.sb.path, 'long.jsonl');
      fs.writeFileSync(f, `${JSON.stringify({ type: 'x', sessionId: 's', pad: 'p'.repeat(256 * 1024) })}\n`
        + `${JSON.stringify({ type: 'user', timestamp: new Date(START).toISOString(), sessionId: 's' })}\n`);
      return f;
    }],
  ];
  for (const [what, make] of rows) {
    const r = repo();
    try {
      r.writeCard({ actions: ['logic'], writeSet: ['src/a.js'] });
      r.write('src/a.js', 'sed -i made this\n');
      mtime(r, 'src/a.js', START + 1000);
      r.touch('src/a.js', 'mine\n');
      const tp = make(r);
      const out = r.stop(tp ? { transcript_path: tp } : {}).out;
      assert.notEqual(out, '', `${what}: the start is unknown, so a changed file is shared as before`);
      assert.match(JSON.parse(out).reason, /another agent had changed before this session wrote it: src\/a\.js/, what);
    } finally { r.sb.cleanup(); }
  }
});

// `installMode` and `installPreset` are hand copies of ./installs.mjs's `modeOfDir` and `trustOfDir`
// (importing that module costs every Stop some 50 ms). Each row is an install layout; for every host
// the no-card gate runs on, and for no host, the copy must read what the original reads. The
// original is the reference, read at test time, never a stored answer. The copies name the two modes
// and the three presets by hand, so a new mode or preset fails the first two assertions: give
// `installMode` and the context plugin's `riskModeAndPreset` a branch for it, then extend them.
test('installMode and installPreset read what modeOfDir and trustOfDir read', async () => {
  const { modeOfDir, trustOfDir } = await import('../../js/hosts/installs.mjs');
  const { discoverNames } = await import('../../js/build/source.mjs');
  const { PRESETS } = await import('../../js/core/score.mjs');
  const { installMode, installPreset } = await import('../../js/hosts/risk-card.mjs');
  assert.deepEqual(discoverNames('modes', 'direct'), ['direct', 'foreman'], 'a new mode: teach the hand copies to read it');
  assert.deepEqual(Object.keys(PRESETS).sort(), ['aggressive', 'balanced', 'prudent'], 'a new preset: teach the hand copies to read it');
  const lead = (l) => `## Mode\n\n**${l}** — the mode.\n`;
  const trust = (l) => `# loop\n\nDefault trust preset: **${l}**\n`;
  const LAYOUTS = [
    {},
    { 'AGENT.md': lead('Direct') },
    { 'AGENT.md': lead('Foreman') },
    { 'AGENT.md': `${lead('Foreman')}${lead('Direct')}` },
    { 'AGENT.md': '# no mode here\n', 'CLAUDE.md': lead('Foreman') },
    { '.openclaude/CLAUDE.md': lead('Direct'), 'CLAUDE.md': lead('Foreman') },
    { 'CLAUDE.md': '# no mode here\n', 'rules/geneseed.md': lead('Foreman') },
    { 'AGENTS.md': lead('Foreman') },
    { 'skills/loop/SKILL.md': trust('Aggressive') },
    { 'skills/loop.md': trust('Prudent') },
    { 'skills/loop/SKILL.md': '# loop\n', 'skills/loop.md': trust('Balanced') },
    { '.claude/skills/loop/SKILL.md': trust('Aggressive') },
    { '.opencode/skills/loop.md': trust('Prudent') },
    { 'CLAUDE.md': '**Direct**\nTrust preset: prudent\n' },
    { 'AGENT.md': '**Direct**\nTrust preset: aggressive\n' },
    { 'CLAUDE.md': '**Direct**\nTrust preset: prudent\n', 'skills/loop.md': trust('Aggressive') },
    { '.openclaude/skills/loop/SKILL.md': trust('Prudent'), '.claude/skills/loop.md': trust('Aggressive') },
  ];
  const HOSTS_JUDGED = [null, 'claude', 'openclaude', 'opencode'];
  const sb = makeSandbox('rc-parity-');
  const seen = { mode: new Set(), preset: new Set() };
  try {
    LAYOUTS.forEach((files, i) => {
      const d = path.join(sb.path, `i${i}`);
      fs.mkdirSync(d, { recursive: true });
      for (const [rel, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
        fs.writeFileSync(path.join(d, rel), text);
      }
      for (const host of HOSTS_JUDGED) {
        const what = `${JSON.stringify(Object.keys(files))} host=${host}`;
        assert.equal(installMode(d, host), modeOfDir(d, host), `mode: ${what}`);
        assert.equal(installPreset(d, host), trustOfDir(d, host), `preset: ${what}`);
        seen.mode.add(modeOfDir(d, host));
        seen.preset.add(trustOfDir(d, host));
      }
    });
  } finally { sb.cleanup(); }
  // The table reaches every answer, so no row agrees vacuously.
  assert.deepEqual([...seen.mode].sort(), [null, 'direct', 'foreman'].sort());
  assert.deepEqual([...seen.preset].sort(), [null, 'aggressive', 'balanced', 'prudent'].sort());
});
