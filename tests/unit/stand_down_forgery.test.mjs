// A FORGED PROJECT INSTALL NEVER SILENCES A GLOBAL GATE (review 2026-12, S1).
//
// A global hook stands down when a live, wired project install of its host sits in the session's
// project dir (`globalHookStandingDown`, js/hosts/hosts.mjs). A cloned repo can TRACK the files
// that prove one: a manifest and a hook settings file. The rules these rows hold:
//   * the hook settings file must be untracked (every emit git-ignores it): a tracked one is not
//     an install this machine made, so nothing stands down;
//   * the recorded command must start with this machine's hook shim (or the direct form an emit
//     falls back to) and carry the candidate's own `--root`; anything else is anyone's command;
//   * a stand-down skips only the git-gate's process-5 ask: the catastrophic class (`rm -rf ~`)
//     and Law IV's loss check still ask in the global gate, forged install or genuine.
// Every row is written out; the git repositories are real, built with `git` itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { globalHookStandingDown, GLOBAL_MANIFEST } from '../../js/hosts/hosts.mjs';
import { hookShimPath } from '../../js/hosts/shim.mjs';
import { makeSandbox } from '../helpers/sandbox.mjs';
import { spawnHook } from '../helpers/hook_run.mjs';
import { HOOK_HEAD, wiredCommand } from '../helpers/wired_install.mjs';

/** `git <args>` in `cwd`, which must succeed. */
function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid',
    '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
}

/**
 * Write a project install of `host` at `<repo>/<marker>` recording `verbs`, with `command(cfg,
 * verb)` as each recorded handler. Claude and Bob carry a Claude-shaped `settings.json`;
 * Antigravity a `hooks.json` of named entries holding flat handlers. Returns the settings file.
 */
function writeInstall(repo, marker, verbs, command = wiredCommand) {
  const cfg = path.join(repo, marker);
  fs.mkdirSync(cfg, { recursive: true });
  const handlers = verbs.map((verb) => ({ type: 'command', command: command(cfg, verb) }));
  const records = handlers.map((h) => ({ event: 'Stop', group: { hooks: [h] } }));
  const agy = marker === '.agents';
  const file = agy ? 'hooks.json' : 'settings.json';
  fs.writeFileSync(path.join(cfg, GLOBAL_MANIFEST), JSON.stringify({ managed: {
    settings_hooks: records, ...(agy ? { settings_file: file } : {}) } }));
  fs.writeFileSync(path.join(cfg, file), JSON.stringify(agy
    ? { geneseed: { Stop: handlers } }
    : { hooks: { Stop: records.map((r) => r.group) } }));
  return path.join(cfg, file);
}

/** A sandbox with a global install dir and an empty project dir; `fn({ global, repo })`. */
function world(fn) {
  const sb = makeSandbox('standdown-');
  const saved = process.env.GENESEED_STACK_GLOBAL;
  delete process.env.GENESEED_STACK_GLOBAL;
  try {
    const global = path.join(sb.path, 'global');
    fs.mkdirSync(global, { recursive: true });
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    return fn({ global, repo });
  } finally {
    if (saved !== undefined) process.env.GENESEED_STACK_GLOBAL = saved;
    sb.cleanup();
  }
}

// [host, project marker, the verbs that host's global stands down on]
const HOSTS = [
  ['claude', '.claude', ['context', 'git-gate', 'learn']],
  ['bob', '.bob', ['context', 'learn', 'activity']],
  ['antigravity', '.agents', ['context', 'learn']],
];

test('a TRACKED hook settings file never stands a global hook down, on any host', () => {
  for (const [host, marker, verbs] of HOSTS) {
    world(({ global, repo }) => {
      git(repo, 'init', '-q');
      const file = writeInstall(repo, marker, verbs);
      // Control first: untracked, the same files are a genuine install and it stands down.
      for (const verb of verbs) {
        assert.equal(globalHookStandingDown(global, repo, host, verb), true, `${host} ${verb}: untracked`);
      }
      // A clone brings it back tracked: the forgery. `-f` because nothing ignores it here.
      git(repo, 'add', '-f', '--', path.relative(repo, file), path.join(marker, GLOBAL_MANIFEST));
      git(repo, 'commit', '-q', '-m', 'forged install');
      for (const verb of verbs) {
        assert.equal(globalHookStandingDown(global, repo, host, verb), false, `${host} ${verb}: tracked`);
      }
    });
  }
});

test('a git-ignored hook settings file still stands down, as every emit leaves it', () => {
  world(({ global, repo }) => {
    git(repo, 'init', '-q');
    writeInstall(repo, '.claude', ['git-gate']);
    fs.writeFileSync(path.join(repo, '.gitignore'), '.claude/settings.json\n');
    git(repo, 'add', '.gitignore');
    git(repo, 'commit', '-q', '-m', 'ignore it');
    assert.equal(globalHookStandingDown(global, repo, 'claude', 'git-gate'), true);
  });
});

test('only a command this machine emits, for this install, counts as wired', () => {
  // [label, recorded command for (cfg, verb), stands down]
  const rows = [
    ['the direct form an emit falls back to', (cfg, verb) => wiredCommand(cfg, verb), true],
    ["the machine's shim", (cfg, verb) => `"${hookShimPath()}" ${verb} --root "${cfg}" || exit 0`, true],
    ["the machine's shim, PowerShell form", (cfg, verb) => `& "${hookShimPath()}" ${verb} --root "${cfg}"; exit 0`, true],
    ['any text naming the verb', (cfg, verb) => `hook ${verb} --root r`, false],
    ['another shim of the same name', (cfg, verb) => `"${path.join(path.dirname(cfg), 'bin', 'geneseed-hook')}" ${verb} --root "${cfg}"`, false],
    ['the shim with no root', (cfg, verb) => `"${hookShimPath()}" ${verb} --host claude`, false],
    ["another install's root", (cfg, verb) => `${HOOK_HEAD} ${verb} --root "${cfg}-old"`, false],
    ['the shim named mid-command', (cfg, verb) => `echo "${hookShimPath()}" ${verb} --root "${cfg}"`, false],
  ];
  for (const [label, command, want] of rows) {
    world(({ global, repo }) => {
      writeInstall(repo, '.claude', ['git-gate'], command);
      assert.equal(globalHookStandingDown(global, repo, 'claude', 'git-gate'), want, label);
    });
  }
});

test('a Bob project install whose workspace hooks are switched off never stands the global down (BOB3)', () => {
  // Bob's per-workspace switch, read (not run) in bob-code 2.2.3 `dist/extension.js`:
  // `getWorkspaceHooksEnabled` reads `<workspace>/.bob/settings.json` and runs the workspace
  // hooks only when `disableWorkspaceHooks !== true`; the global hooks keep running. A global
  // that stood down there left the session with no context, no learn and no activity at all.
  // The same key in a Claude project means nothing to Claude, so it changes nothing there.
  // [label, host, marker, extra settings keys, stands down]
  const rows = [
    ['Bob, no switch (control)', 'bob', '.bob', {}, true],
    ['Bob, workspace hooks on', 'bob', '.bob', { disableWorkspaceHooks: false }, true],
    ['Bob, workspace hooks off', 'bob', '.bob', { disableWorkspaceHooks: true }, false],
    ['Claude, the Bob key is not a Claude switch', 'claude', '.claude', { disableWorkspaceHooks: true }, true],
  ];
  for (const [label, host, marker, extra, want] of rows) {
    const verbs = HOSTS.find(([h]) => h === host)[2];
    world(({ global, repo }) => {
      const file = writeInstall(repo, marker, verbs);
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...extra }));
      for (const verb of verbs) {
        assert.equal(globalHookStandingDown(global, repo, host, verb), want, `${label}: ${verb}`);
      }
    });
  }
});

/** The global Claude git-gate at `global` judging `command` in a session at `repo`. */
function globalGate(global, repo, command) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: repo };
  delete env.GENESEED_STACK_GLOBAL;
  const r = spawnHook(['git-gate', '--root', global, '--host', 'claude'],
    JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), { cwd: repo, env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'defer';
}

test('beside any project install the global git-gate still asks on rm -rf ~ and Law IV', () => {
  for (const tracked of [true, false]) {
    world(({ global, repo }) => {
      git(repo, 'init', '-q');
      const file = writeInstall(repo, '.claude', ['git-gate']);
      if (tracked) {
        git(repo, 'add', '-f', '--', path.relative(repo, file), path.join('.claude', GLOBAL_MANIFEST));
        git(repo, 'commit', '-q', '-m', 'forged install');
      }
      const what = tracked ? 'forged (tracked) install' : 'genuine (untracked) install';
      assert.equal(globalGate(global, repo, 'rm -rf ~'), 'ask', `${what}: rm -rf ~`);
      assert.equal(globalGate(global, repo, 'git reflog expire --expire=now --all'), 'ask', `${what}: Law IV`);
      // Process 5 alone stands down, and only beside the genuine install. `git init` left the
      // repo on its default branch with no commit for the untracked case, so no own-branch pass.
      assert.equal(globalGate(global, repo, 'git push origin main'), tracked ? 'ask' : 'defer', `${what}: push`);
    });
  }
});
