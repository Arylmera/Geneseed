// The downgrade guard (js/build/version.mjs `downgradeRefusal`): a copy of Geneseed never rebuilds
// over an install that a NEWER release built, unless the caller says `--allow-downgrade`.
// Reported 2026-12: a global npm copy at 6.11.0 ran `rebuild-all` and put four 7.0.0 hosts back to
// 6.11.0, dropping the kits that release did not ship; the only trace was a WARN.
// The newer install is a real emit whose version marker is restamped 999.0.0. Each cell states a rule:
//   1. every emit refuses (exit 1) and writes nothing; the message names both releases, the install
//      and the folder of the copy being run
//   2. `--reset` and `--force` are other consents: the console passes them on its own, so neither
//      lets a downgrade through
//   3. `--allow-downgrade` is the consent: the build runs, says so, and stamps this release
//   4. an equal, older, unparseable or absent release is no downgrade
//   5. in a dual-host repo each install is judged by its OWN marker, not the one beside it
//   6. `rebuild-all` refuses the newer install, still rebuilds the others, and exits 1; it does not
//      restart a running console on the older code; its own `--allow-downgrade` reaches every install
//   7. `migrate` is all or nothing: one newer install refuses the run before anything is written
//   8. the console: an install's Build job refuses, and Restore copies nothing
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { main as driverMain } from '../../js/build/driver.mjs';
import { installProfile } from '../../js/build/profile.mjs';
import { CONFIG, ROOT } from '../../js/build/source.mjs';
import { VERSION_MARKER } from '../../js/hosts/hosts.mjs';
import { cmdMigrate } from '../../js/maintain/migrate.mjs';
import { apiInstallCmd, apiRestore } from '../../js/web/actions.mjs';
import { webState } from '../../js/web/state.mjs';
import { cellEnv, makeSandbox, restoreProcessHome, sandboxProcessHome } from '../helpers/sandbox.mjs';

sandboxProcessHome();
const boxes = [];
after(() => {
  for (const b of boxes) b.cleanup();
  restoreProcessHome();
});
function sandbox(prefix = 'gs-down-') {
  const sb = makeSandbox(prefix);
  boxes.push(sb);
  return sb.path;
}

const HERE = JSON.parse(fs.readFileSync(CONFIG, 'utf8')).version;
const NEWER = '999.0.0';

/** Run `fn` with both streams captured. */
function capture(fn) {
  const o = process.stdout.write; const e = process.stderr.write;
  let out = ''; let err = '';
  process.stdout.write = (s) => { out += String(s); return true; };
  process.stderr.write = (s) => { err += String(s); return true; };
  try { return { value: fn(), out, err }; } finally { process.stdout.write = o; process.stderr.write = e; }
}
const build = (argv) => capture(() => driverMain(argv));

/** Every file under `dir` with its bytes, so "writes nothing" is a comparison of two maps. */
function snapshot(dir) {
  const out = {};
  for (const ent of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!ent.isFile()) continue;
    const p = path.join(ent.parentPath, ent.name);
    out[path.relative(dir, p)] = fs.readFileSync(p, 'latin1');
  }
  return out;
}

const stamp = (dir, tail) => fs.writeFileSync(path.join(dir, VERSION_MARKER), `abc123 (built 2026-12-28)${tail}\n`);
const releaseIn = (dir) => /\[release ([^\]]+)\]/.exec(fs.readFileSync(path.join(dir, VERSION_MARKER), 'utf8'))?.[1];

/** A fresh install of `emit`; `{ dir, argv, marker }` with `marker` the folder its version sits in. */
function install(emit, dir = sandbox()) {
  const argv = emit.endsWith('-global') ? ['--emit', emit, '--config-dir', dir] : ['--emit', emit, '--out', dir];
  const r = build(argv);
  assert.equal(r.value, 0, `fixture: ${emit} did not build\n${r.err}`);
  const layer = { claude: '.claude', openclaude: '.openclaude', bob: '.bob', antigravity: '.agents' }[emit] ?? '';
  return { dir, argv, marker: path.join(dir, layer) };
}

for (const emit of ['files', 'opencode', 'claude', 'antigravity', 'opencode-global', 'claude-global']) {
  test(`1. ${emit}: an older copy refuses over a newer install and writes nothing`, () => {
    const { dir, argv, marker } = install(emit);
    stamp(marker, ` [release ${NEWER}]`);
    const before = snapshot(dir);
    const r = build(argv);
    assert.equal(r.value, 1, 'the downgrade ran');
    assert.deepEqual(snapshot(dir), before, 'a refused build wrote into the install');
    for (const part of [HERE, NEWER, ROOT, dir, '--allow-downgrade']) {
      assert.ok(r.err.includes(part), `the refusal does not name ${part}:\n${r.err}`);
    }
  });
}

test('2. --reset and --force do not let a downgrade through', () => {
  const { argv, marker } = install('claude');
  stamp(marker, ` [release ${NEWER}]`);
  assert.equal(build([...argv, '--reset', '--force']).value, 1);
  assert.equal(releaseIn(marker), NEWER);
});

test('3. --allow-downgrade runs the build, says what it did, and stamps this release', () => {
  const { argv, marker } = install('claude');
  stamp(marker, ` [release ${NEWER}]`);
  const r = build([...argv, '--allow-downgrade']);
  assert.equal(r.value, 0, r.err);
  assert.ok(r.out.includes(`WARN: installing older Geneseed ${HERE} over newer ${NEWER}`), r.out);
  assert.equal(releaseIn(marker), HERE);
  // Now the releases are equal, so the plain build runs again and has nothing to warn about.
  const again = build(argv);
  assert.equal(again.value, 0, again.err);
  assert.ok(!/older Geneseed/.test(again.out + again.err));
});

test('4. an older, unparseable or unstamped release is no downgrade, and nothing is said', () => {
  const { argv, marker } = install('files');
  // No bracket at all is the legacy marker, written before the `[release X]` stamp existed.
  for (const tail of [' [release 0.0.1]', ' [release rc-weird]', '']) {
    stamp(marker, tail);
    const r = build(argv);
    assert.equal(r.value, 0, `${tail || '(legacy marker)'}: ${r.err}`);
    assert.ok(!/older Geneseed/.test(r.out + r.err), tail);
  }
});

test('5. a dual-host repo judges each install by its own marker', () => {
  const repo = sandbox();
  const oc = install('opencode', repo);
  const claude = install('claude', repo);
  stamp(claude.marker, ` [release ${NEWER}]`);
  assert.equal(build(oc.argv).value, 0, 'OpenCode was refused for the Claude install beside it');
  assert.equal(build(claude.argv).value, 1, 'the OpenCode marker at the root hid the newer Claude install');
});

/** A home of its own with a Claude and an OpenCode global install, and a CLI runner inside it. */
function machine() {
  const home = sandbox();
  const env = { ...cellEnv(home), GENESEED_WEB_JOB: '1' };
  const cli = (...args) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'geneseed-cli.mjs'), ...args],
      { cwd: home, env, encoding: 'utf8', windowsHide: true });
    return { rc: r.status, text: `${r.stdout}${r.stderr}` };
  };
  const claude = path.join(home, '.claude');
  const opencode = path.join(home, '.config', 'opencode');
  for (const emit of ['claude-global', 'opencode-global']) {
    const r = cli('build', '--emit', emit);
    assert.equal(r.rc, 0, r.text);
  }
  return { cli, claude, opencode };
}

test('6. rebuild-all refuses the newer install, rebuilds the rest, and leaves the console alone', () => {
  const { cli, claude, opencode } = machine();
  stamp(claude, ` [release ${NEWER}]`);
  stamp(opencode, ' [release 0.0.1]');
  // A running console started from other code: what `rebuild-all` would call stale and restart.
  // Under GENESEED_WEB_JOB the restart is a line instead, which is what this reads.
  for (const d of [claude, opencode]) {
    fs.writeFileSync(path.join(d, '.geneseed-web.json'), JSON.stringify({ pid: process.pid, port: 1, code: 'other' }));
  }
  const before = snapshot(claude);
  const r = cli('rebuild-all');
  assert.equal(r.rc, 1, r.text);
  assert.deepEqual(snapshot(claude), before, 'rebuild-all wrote into the newer install');
  assert.equal(releaseIn(opencode), HERE, 'the install it may rebuild was not rebuilt');
  for (const part of [HERE, NEWER, ROOT]) assert.ok(r.text.includes(part), r.text);
  assert.ok(!r.text.includes('the web console is running old code'), r.text);

  const ok = cli('rebuild-all', '--allow-downgrade');
  assert.equal(ok.rc, 0, ok.text);
  assert.equal(releaseIn(claude), HERE);
  // The positive control for the silence above: the same record is a stale console once nothing refuses.
  assert.ok(ok.text.includes('the web console is running old code'), ok.text);
});

test('6b. geneseed build forwards --allow-downgrade to the generator', () => {
  const { cli, claude } = machine();
  stamp(claude, ` [release ${NEWER}]`);
  assert.equal(cli('build', '--emit', 'claude-global').rc, 1);
  const r = cli('build', '--emit', 'claude-global', '--allow-downgrade');
  assert.equal(r.rc, 0, r.text);
  assert.equal(releaseIn(claude), HERE);
});

/** Point the Claude global at `dir` for the length of `fn`. */
function withClaudeGlobal(dir, fn) {
  const saved = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  try { return fn(); } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  }
}

test('7. migrate refuses the whole run over one newer install, before it writes', () => {
  const { dir, marker } = install('claude-global');
  stamp(marker, ` [release ${NEWER}]`);
  const before = snapshot(dir);
  const pkg = path.join(sandbox(), 'node_modules', 'geneseed');
  const [real, dry] = withClaudeGlobal(dir, () => [
    capture(() => cmdMigrate({}, { root: pkg })), capture(() => cmdMigrate({ dryRun: true }, { root: pkg }))]);
  assert.equal(real.value, 3, real.err);
  assert.deepEqual(snapshot(dir), before);
  assert.ok(real.err.includes(NEWER) && real.err.includes('Nothing was changed'), real.err);
  assert.ok(!real.out.includes('re-emitting'), 'a row was re-emitted before the refusal');
  // The preview says what the real run would do.
  assert.ok(dry.out.includes('a real run would refuse') && !dry.out.includes('would re-emit'), dry.out);
});

test('8. the console: a Build job refuses, and Restore copies nothing over a newer install', () => {
  const { dir, marker } = install('claude-global');
  fs.appendFileSync(path.join(dir, 'agents', 'memory-curator.md'), '\nFROM A NEWER RELEASE\n');
  stamp(marker, ` [release ${NEWER}]`);
  const before = snapshot(dir);
  withClaudeGlobal(dir, () => {
    const job = apiInstallCmd(webState('neutral'), { host: 'claude', path: dir });
    assert.ok(job.cmd, JSON.stringify(job));
    const r = spawnSync(job.cmd[0], job.cmd.slice(1), { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 1, r.stdout);
    assert.ok(r.stderr.includes(NEWER), r.stderr);
    const res = apiRestore(webState('neutral', dir), ['agents/memory-curator.md']);
    assert.deepEqual([res.restored, res.deleted], [[], []]);
    assert.ok(res.errors.length === 1 && res.errors[0].includes(NEWER), JSON.stringify(res.errors));
  });
  assert.deepEqual(snapshot(dir), before);
  // A replay argv never carries the consent, whatever built the install.
  assert.ok(!installProfile('claude', 'global', dir).argv.includes('--allow-downgrade'));
});
