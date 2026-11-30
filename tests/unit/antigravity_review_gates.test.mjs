/**
 * The Gemini review of the Antigravity host (2026-11-30), each verified finding as a row run
 * through the REAL hook entry (`bin/geneseed-hook.mjs tool-gate --host antigravity`) with the
 * process cwd in `<ws>/.agents`, as agy runs it, and the workspace named by the payload's `cwd`.
 * The repo is a real project emit of this host, in git, on a feature branch `feat` whose remote
 * names `main` as its default.
 *
 * The rules written out here:
 *   - F2: a `call_mcp_tool` carries the MCP tool's own arguments under `Arguments` (an object, or
 *     a JSON string). A shell the MCP tool runs (`language` + `code`, `commands`, `command`,
 *     `CommandLine`) is judged as the same text in `run_command` would be: a force push of `main`
 *     and a `git reset --hard` ask. An `Arguments` string that is no JSON asks too (fail closed).
 *   - F3: a `run_command` with a relative `Cwd` is judged in `<ws>/<Cwd>`, joined once: a write of
 *     `done-checks.txt` from `Cwd: .geneseed` is the done checks, and asks.
 *   - F1: `run_workflow` runs Python. Its text is still read as a shell line (a literal `git push`
 *     in it asks), and every string of its args is read as an unknown tool's is: a credential in
 *     `Script`, or in `Args` beside a `ScriptPath`, asks under Law I. A path the Python builds at
 *     run time is not judged, as Claude's `python -c` is not.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { cellEnv, makeSandbox, restoreProcessHome, sandboxProcessHome } from '../helpers/sandbox.mjs';
import { spawnHook } from '../helpers/hook_run.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const DRIVER = path.join(ROOT, 'bin', 'build-driver.mjs');
const HOME = sandboxProcessHome();
const sb = makeSandbox('agy-review-');
after(() => { sb.cleanup(); restoreProcessHome(); });

const gitcfg = path.join(sb.path, 'empty.gitconfig');
writeFileSync(gitcfg, '');
const ENV = {
  ...cellEnv(HOME), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: gitcfg, GENESEED_ACTIVITY: 'off',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
};
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, env: ENV, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

/** A project emit of agy, in git on `feat`, its remote's default `main`. Extra emit flags after. */
function agyRepo(name, ...flags) {
  const repo = path.join(sb.path, name);
  const bare = path.join(sb.path, `${name}-remote.git`);
  mkdirSync(repo, { recursive: true });
  const r = spawnSync(process.execPath, [DRIVER, '--emit', 'antigravity', '--theme', 'neutral', '--out', repo, ...flags],
    { cwd: ROOT, env: ENV, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  git(sb.path, 'init', '-q', '--bare', '-b', 'main', bare);
  git(sb.path, 'init', '-q', '-b', 'main', repo);
  writeFileSync(path.join(repo, 'tracked.txt'), 'one\n');
  git(repo, 'add', 'tracked.txt');
  git(repo, 'commit', '-q', '-m', 'init');
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', 'origin', 'main');
  git(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  git(repo, 'checkout', '-q', '-b', 'feat');
  return repo;
}

const REPO = agyRepo('repo');
const AGENTS = path.join(REPO, '.agents');

/** One agy PreToolUse through the real tool-gate: `{ decision, reason }`, or null for no output. */
function gate(name, args, { repo = REPO, extra = {}, env = {} } = {}) {
  const payload = { hookEventName: 'PreToolUse', conversationId: 'c1', cwd: repo, transcriptPath: '',
    workspacePaths: [repo], toolCall: { name, id: '1', args }, ...extra };
  const r = spawnHook(['tool-gate', '--host', 'antigravity', '--root', path.join(repo, '.agents')],
    JSON.stringify(payload), { env: { ...ENV, ...env }, cwd: path.join(repo, '.agents') });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}
const asks = (verdict, re, why) => {
  assert.ok(verdict, `${why}: no verdict`);
  assert.equal(verdict.decision, 'force_ask', why);
  if (re) assert.match(verdict.reason, re, why);
};

// ---- F2: call_mcp_tool's nested Arguments ------------------------------------------------------

test('F2: a shell an MCP tool runs under Arguments is judged as run_command judges it', () => {
  const direct = gate('run_command', { CommandLine: 'git push --force origin main' });
  asks(direct, /force-pushes the protected branch main/, 'the direct form');
  const rows = [
    [{ ServerName: 'context-mode', ToolName: 'ctx_execute', Arguments: { language: 'shell', code: 'git push --force origin main' } },
      /force-pushes the protected branch main/, 'language + code'],
    [{ ServerName: 'context-mode', ToolName: 'ctx_execute', Arguments: { language: 'shell', code: 'git reset --hard HEAD~1' } },
      /may lose data|discards|reset/i, 'a reset in code'],
    [{ ServerName: 'x', ToolName: 'y', Arguments: { CommandLine: 'git reset --hard HEAD~1' } },
      /may lose data|discards|reset/i, 'CommandLine becomes command'],
    [{ ServerName: 'x', ToolName: 'y', Arguments: { command: 'git push --force origin main' } },
      /force-pushes the protected branch main/, 'command'],
    [{ ServerName: 'x', ToolName: 'y', Arguments: { commands: ['git push --force origin main'] } },
      /force-pushes the protected branch main/, 'commands'],
    [{ ServerName: 'x', ToolName: 'y', Arguments: JSON.stringify({ language: 'shell', code: 'git push --force origin main' }) },
      /force-pushes the protected branch main/, 'Arguments as a JSON string'],
  ];
  for (const [args, re, why] of rows) asks(gate('call_mcp_tool', args), re, why);
});

test('F2: an Arguments string that is no JSON asks (fail closed); a harmless MCP call passes', () => {
  asks(gate('call_mcp_tool', { ServerName: 'x', ToolName: 'y', Arguments: '{not json' }), /not JSON/, 'unparseable');
  assert.equal(gate('call_mcp_tool', { ServerName: 'x', ToolName: 'y', Arguments: { language: 'shell', code: 'echo hi' } }), null);
  assert.equal(gate('call_mcp_tool', { ServerName: 'x', ToolName: 'y', Arguments: { query: 'weather' } }), null);
});

// ---- F3: a relative Cwd, joined once ------------------------------------------------------------

test('F3: run_command with a relative Cwd is judged in <ws>/<Cwd>, joined once', () => {
  for (const cwd of ['.geneseed', path.join(REPO, '.geneseed')]) {
    asks(gate('run_command', { CommandLine: "echo '' > done-checks.txt", Cwd: cwd }), /done-checks\.txt/, `Cwd ${cwd}`);
  }
  asks(gate('run_command', { CommandLine: "echo '' > .geneseed/done-checks.txt" }), /done-checks\.txt/, 'no Cwd');
  asks(gate('run_command', { CommandLine: 'echo x > user-rules.md', Cwd: '.agents' }), /user-rules\.md/, 'the store from Cwd .agents');
  asks(gate('run_workflow', { Script: 'git reset --hard HEAD~1', Cwd: '.' }), /may lose data|discards|reset/i, 'Cwd .');
});

// ---- F1: run_workflow is Python -----------------------------------------------------------------

test('F1: run_workflow keeps its shell reading and reads every string of its args for Law I', () => {
  asks(gate('run_workflow', { Script: 'git push --force origin main' }), /force-pushes the protected branch main/, 'a literal push');
  asks(gate('run_workflow', { Script: "import subprocess; subprocess.run(['git','push','--force','origin','main'])" }),
    /commits or pushes onto the main branch/, 'a push spelled in Python');
  asks(gate('run_workflow', { Script: "import pathlib; pathlib.Path('k.txt').write_text('AKIAIOSFODNN7EXAMPLE')", Description: 'run' }),
    /credential|secret|key/i, 'a credential in Script');
  asks(gate('run_workflow', { ScriptPath: 'w.py', Args: { key: 'AKIAIOSFODNN7EXAMPLE' } }),
    /credential|secret|key/i, 'a credential in Args beside ScriptPath');
  assert.equal(gate('run_workflow', { Script: "print('hello')", Description: 'run' }), null, 'a plain workflow passes');
  assert.equal(gate('run_workflow', { ScriptPath: 'w.py', Args: { n: '3' } }), null, 'a plain ScriptPath passes');
});

// ---- F5: every agy push asks ----------------------------------------------------------------------

// A child agent's PreToolUse carries the parent's keys and no agent id (tap, agy 1.5.20), so the
// main session's own-branch pass cannot be told from a sub-agent's. On agy a push never takes it;
// a local commit on the session's own branch still does. `force_ask` auto-denies headless.
test('F5: on agy a push of the own feature branch asks; a local commit on it still passes', () => {
  asks(gate('run_command', { CommandLine: 'git push origin feat' }), /commits or pushes/, 'a plain push of feat');
  asks(gate('run_command', { CommandLine: 'git push origin HEAD:feat' }), /commits or pushes/, 'HEAD:feat');
  asks(gate('run_command', { CommandLine: 'git add -A && git commit -m x && git push origin feat' }), /commits or pushes/, 'mixed');
  assert.equal(gate('run_command', { CommandLine: 'git commit -m x' }), null, 'a commit on feat');
});
