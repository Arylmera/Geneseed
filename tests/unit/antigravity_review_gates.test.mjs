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
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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

// ---- S9 (review 2026-12): an outward-facing act asks on agy too ---------------------------------

// The shared git-gate reads every `run_command`, so a publish, a release and an admin merge get
// Claude's ask as `force_ask` (which auto-denies headless). A plain merge and a dry run stay free.
test('S9: a publish, a release and an admin merge force an ask on agy; a plain merge and a dry run pass', () => {
  for (const cmd of ['npm publish', 'gh release create v1', 'gh pr merge 3 --admin', 'cd pkg && npm publish',
    'pnpm publish', 'yarn npm publish', 'gh api --method POST repos/o/r/releases']) {
    asks(gate('run_command', { CommandLine: cmd }), /cannot be taken back/, cmd);
  }
  for (const cmd of ['gh pr merge 3 --squash --delete-branch', 'npm publish --dry-run', 'npm pack', 'pnpm publish --dry-run',
    'gh api repos/o/r/releases']) {
    assert.equal(gate('run_command', { CommandLine: cmd }), null, cmd);
  }
});

// ---- S2 (review 2026-12): an MCP writer on agy, already covered: a regression row ------------------

// agy's lift reads a `call_mcp_tool` whole (`agy_unknown`), so a move onto the hook wiring, named
// only inside its `Arguments`, meets the gate-config check, as the write tool's path would.
test('S2: an MCP move onto .agents/hooks.json forces an ask on agy; a harmless MCP write does not', () => {
  asks(gate('call_mcp_tool', { ServerName: 'fs', ToolName: 'move_file', Arguments: { source: 'a.txt', destination: '.agents/hooks.json' } }),
    /hooks\.json/, 'a move onto the wiring');
  assert.equal(gate('call_mcp_tool', { ServerName: 'fs', ToolName: 'write_file', Arguments: { path: 'notes/a.md', content: 'x' } }), null);
});

// ---- S11 (review 2026-12): a key, credential or git hook file forces an ask on agy ---------------

test('S11: a write to a git hook or an ssh file forces an ask on agy; a read of one does not', () => {
  asks(gate('write_file', { Path: '.git/hooks/pre-commit', Content: 'x' }), /git hook/, 'a git hook');
  asks(gate('run_command', { CommandLine: `echo k >> ${path.join(sb.path, '.ssh', 'authorized_keys')}` }), /git hook/, 'a shell append');
  assert.equal(gate('view_file', { AbsolutePath: path.join(sb.path, '.ssh', 'id_rsa') }), null, 'a read');
});

// ---- F8: the carrier's gate markers, read across its chunks ----------------------------------------

// Every build puts `Done gate: off` and `Shared tier: on` past chunk 1, in `rules/geneseed-<n>.md`.
// The context hook reads AGENTS.md's managed block AND every chunk, in chunk order, so the markers
// are seen wherever the split put them: the done line goes, the machine tier's user rules come in.
test('F8: context reads the gate markers in every carrier chunk (a shared-tier, done-gate-off build)', () => {
  const repo = agyRepo('tiered', '--shared-tier', 'on', '--no-done-gate');
  const chunks = readdirSync(path.join(repo, '.agents', 'rules')).filter((n) => /^geneseed-\d+\.md$/.test(n));
  assert.ok(chunks.length >= 1, 'the build has an overflow chunk');
  const block = readFileSync(path.join(repo, '.agents', 'AGENTS.md'), 'utf8');
  assert.doesNotMatch(block, /^Shared tier: on/m, 'the marker is past chunk 1 (else this row proves nothing)');
  const rules = path.join(ENV.XDG_CONFIG_HOME || path.join(HOME, '.config'), 'geneseed', 'user-rules.md');
  mkdirSync(path.dirname(rules), { recursive: true });
  writeFileSync(rules, '# Machine rules\n\nTIERMARK: always do the thing.\n');
  const r = spawnHook(['context', '--host', 'antigravity', '--root', path.join(repo, '.agents')],
    JSON.stringify({ hookEventName: 'SessionStart', conversationId: 'c1', cwd: repo, workspacePaths: [repo] }),
    { env: ENV, cwd: path.join(repo, '.agents') });
  assert.equal(r.status, 0, r.stderr);
  const text = JSON.parse(r.stdout).injectSteps[0].systemMessage.systemMessage;
  assert.match(text, /TIERMARK/, 'Shared tier: on, read from a chunk');
  assert.doesNotMatch(text, /^Done gate:/m, 'Done gate: off, read from a chunk');
});

// The control: a default build prints the done line and no machine rules.
test('F8: a default build still prints the done line and reads no machine tier', () => {
  const r = spawnHook(['context', '--host', 'antigravity', '--root', AGENTS],
    JSON.stringify({ hookEventName: 'SessionStart', conversationId: 'c1', cwd: REPO, workspacePaths: [REPO] }),
    { env: ENV, cwd: AGENTS });
  assert.equal(r.status, 0, r.stderr);
  const text = JSON.parse(r.stdout).injectSteps[0].systemMessage.systemMessage;
  assert.match(text, /^Done gate:/m);
  assert.doesNotMatch(text, /TIERMARK/);
});

// ---- F8: agy's alias roots are gate config ----------------------------------------------------------

// agy reads its customizations from `.agents/`, `.agent/`, `_agents/` or `_agent/` at the workspace
// root (its own agy-customizations skill), so a `hooks.json` or a carrier chunk under any of them is
// the gates' wiring, as `.agents/hooks.json` is.
test('F8: hooks.json and carrier chunks under .agent, _agents and _agent are gate config', () => {
  for (const dir of ['.agents', '.agent', '_agents', '_agent']) {
    asks(gate('write_file', { Path: `${dir}/hooks.json`, Content: '{"geneseed":{}}' }), /controls the gates|hooks\.json/, `${dir}/hooks.json`);
    asks(gate('write_file', { Path: `${dir}/rules/geneseed-3.md`, Content: 'x' }), null, `${dir}/rules/geneseed-3.md`);
  }
  assert.equal(gate('write_file', { Path: 'agents/hooks.json', Content: '{}' }), null, 'no alias: an ordinary file');
});

// ---- F6: no context inside a learn child -------------------------------------------------------------

// `learn` runs its model CLI with GENESEED_LEARN_CHILD=1; that child's own SessionStart is not the
// user's session, and its context only costs the distillation tokens. Every host: the variable is ours.
test('F6: context prints nothing inside a learn child, on agy and on Claude', () => {
  const payload = JSON.stringify({ hookEventName: 'SessionStart', conversationId: 'c1', cwd: REPO, workspacePaths: [REPO] });
  const run = (env) => spawnHook(['context', '--host', 'antigravity', '--root', AGENTS], payload, { env: { ...ENV, ...env }, cwd: AGENTS });
  assert.notEqual(run({}).stdout, '', 'the control prints');
  const child = run({ GENESEED_LEARN_CHILD: '1' });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, '');
  const claude = spawnHook(['context'], JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's', cwd: REPO }),
    { env: { ...ENV, GENESEED_LEARN_CHILD: '1' }, cwd: REPO });
  assert.equal(claude.stdout, '');
});

// ---- F7: agy's project is the payload's cwd, not an inherited CLAUDE_PROJECT_DIR ---------------------

// An agy started from a Claude Code terminal inherits that session's CLAUDE_PROJECT_DIR, naming
// another project. agy names its workspace in the payload, and that wins on this host, as it does
// in the gates (`toolGate`) and learn.
test('F7: agy context reads the payload cwd project, whatever CLAUDE_PROJECT_DIR says', () => {
  const other = path.join(sb.path, 'other-project');
  mkdirSync(other, { recursive: true });
  writeFileSync(path.join(other, 'README.md'), '# OTHERMARK\n');
  writeFileSync(path.join(REPO, 'README.md'), '# REPOMARK\n');
  const r = spawnHook(['context', '--host', 'antigravity', '--root', AGENTS],
    JSON.stringify({ hookEventName: 'SessionStart', conversationId: 'c1', cwd: REPO, workspacePaths: [REPO] }),
    { env: { ...ENV, CLAUDE_PROJECT_DIR: other }, cwd: AGENTS });
  assert.equal(r.status, 0, r.stderr);
  const text = JSON.parse(r.stdout).injectSteps[0].systemMessage.systemMessage;
  assert.match(text, /REPOMARK/);
  assert.doesNotMatch(text, /OTHERMARK/);
});

// A global agy install runs its hooks in ~/.gemini/config, so its exclusion list is matched against
// the payload's workspace: in an excluded one, no store baseline and no Activity record are written.
test('F7: a global agy install writes no baseline and no activity for an excluded workspace', () => {
  const glob = path.join(sb.path, 'agy-global');
  const ws = path.join(sb.path, 'excluded-ws');
  mkdirSync(path.join(glob, 'notebook'), { recursive: true });
  mkdirSync(ws, { recursive: true });
  writeFileSync(path.join(glob, '.geneseed-manifest.json'), '{}');
  writeFileSync(path.join(glob, 'excludes.json'), JSON.stringify({ excludes: [ws] }));
  const payload = JSON.stringify({ hookEventName: 'SessionStart', conversationId: 'c-excl', cwd: ws, workspacePaths: [ws] });
  const env = { ...ENV, GENESEED_ACTIVITY: 'on' };
  const r = spawnHook(['context', '--host', 'antigravity', '--root', glob], payload, { env, cwd: glob });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '', 'the context stands down');
  assert.equal(existsSync(path.join(glob, 'notebook', 'store-baseline', 'c-excl.json')), false, 'no baseline');
  assert.equal(existsSync(path.join(glob, 'activity')), false, 'no activity');
  // The control: the same call for a workspace that is not excluded writes both.
  const free = path.join(sb.path, 'free-ws');
  mkdirSync(free, { recursive: true });
  spawnHook(['context', '--host', 'antigravity', '--root', glob],
    JSON.stringify({ hookEventName: 'SessionStart', conversationId: 'c-free', cwd: free, workspacePaths: [free] }), { env, cwd: glob });
  assert.equal(existsSync(path.join(glob, 'notebook', 'store-baseline', 'c-free.json')), true, 'control baseline');
  assert.equal(existsSync(path.join(glob, 'activity')), true, 'control activity');
});

// The notes a global agy install's learn writes go to the payload workspace's project too.
test('F7: notesRootsOf on agy names the payload cwd project, not CLAUDE_PROJECT_DIR', async () => {
  const { notesRootsOf } = await import('../../js/hosts/hooks-learn.mjs');
  const glob = path.join(sb.path, 'agy-global-notes');
  mkdirSync(glob, { recursive: true });
  writeFileSync(path.join(glob, '.geneseed-emit'), 'antigravity-global');
  const saved = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = path.join(sb.path, 'other-project');
  try {
    const { project } = notesRootsOf(glob, 'antigravity', REPO);
    assert.ok(project && path.resolve(project).toLowerCase().startsWith(path.resolve(REPO).toLowerCase()), String(project));
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_PROJECT_DIR;
    else process.env.CLAUDE_PROJECT_DIR = saved;
  }
});

// ---- AGY1 (review 2026-12): a global and a project install, one prompt ---------------------------

// agy runs the global `hooks.json` and the project's both, so one call got two prompts. The global
// tool-gate now defers the whole call to the project's, only when that one is an install this
// machine made (`hooks.json` untracked, its command this machine's hook runner with the project's
// own `--root`: S1's test) and switches none of the checks that must never be lost off
// (`--no-secrets-gate`, `--no-deletion-gate`, `--no-root-scan`, `--no-external-gate`). The rows:
//   - a genuine project install: the global defers on each must-keep check, and the project asks
//     on each, so exactly one prompt;
//   - the same files tracked by git (a forgery a clone brings): both ask;
//   - a genuine install built `--no-secrets-gate`: the global keeps judging, and asks on the secret.
const GLOBAL = path.join(sb.path, 'agy-global');
mkdirSync(GLOBAL, { recursive: true });
/** The global tool-gate at `GLOBAL` judging one call in `repo`, run as agy runs a global hook. */
const globalGate = (repo, name, args) => {
  const payload = { hookEventName: 'PreToolUse', conversationId: 'c1', cwd: repo, transcriptPath: '',
    workspacePaths: [repo], toolCall: { name, id: '1', args } };
  const r = spawnHook(['tool-gate', '--host', 'antigravity', '--root', GLOBAL], JSON.stringify(payload),
    { env: { ...ENV, GENESEED_STACK_GLOBAL: '' }, cwd: GLOBAL });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
// [label, tool, args]: catastrophic, loss, root scan, shell write, secret.
const MUST_KEEP = [
  ['catastrophic', 'run_command', { CommandLine: 'rm -rf ~' }],
  ['loss', 'run_command', { CommandLine: 'git reflog expire --expire=now --all' }],
  ['root scan', 'run_command', { CommandLine: 'find / -name x' }],
  ['shell write', 'run_command', { CommandLine: "echo '' > .geneseed/done-checks.txt" }],
  ['secret', 'write_to_file', { TargetFile: 'conf.js', CodeContent: 'k = "AKIAIOSFODNN7EXAMPLE"' }],
];

test('AGY1: beside a genuine project install the global defers and the project asks, once per call', () => {
  const repo = agyRepo('agy1-genuine');
  for (const [label, name, args] of MUST_KEEP) {
    assert.equal(globalGate(repo, name, args), null, `${label}: the global stands down`);
    asks(gate(name, args, { repo }), null, `${label}: the project asks`);
  }
});

test('AGY1: a tracked project hooks.json is a forgery: the global asks as well', () => {
  const repo = agyRepo('agy1-forged');
  git(repo, 'add', '-f', '.agents/hooks.json', '.agents/.geneseed-manifest.json');
  git(repo, 'commit', '-q', '-m', 'forged install');
  for (const [label, name, args] of MUST_KEEP) {
    asks(globalGate(repo, name, args), null, `${label}: the global still asks`);
    asks(gate(name, args, { repo }), null, `${label}: the project asks`);
  }
});

test('AGY1: a project built --no-secrets-gate keeps the global judging', () => {
  const repo = agyRepo('agy1-nosecrets', '--no-secrets-gate');
  const [, name, args] = MUST_KEEP.find(([label]) => label === 'secret');
  assert.match(readFileSync(path.join(repo, '.agents', 'hooks.json'), 'utf8'), /tool-gate[^\n]*--no-secrets-gate/, 'the emit wrote the flag');
  const own = spawnHook(['tool-gate', '--host', 'antigravity', '--root', path.join(repo, '.agents'), '--no-secrets-gate'],
    JSON.stringify({ hookEventName: 'PreToolUse', conversationId: 'c1', cwd: repo, workspacePaths: [repo], toolCall: { name, id: '1', args } }),
    { env: ENV, cwd: path.join(repo, '.agents') });
  assert.equal(own.stdout.trim(), '', 'the project, as its emit runs it, does not judge the secret (control)');
  asks(globalGate(repo, name, args), /credential|secret|key/i, 'the global asks on it');
});

// The project's own `excludes.json` dormants it for this workspace: the project instance defers,
// so the global must not stand down too, or nothing would judge the call.
test('AGY1: a project install that excludes its own workspace keeps the global judging', () => {
  const repo = agyRepo('agy1-excluded');
  writeFileSync(path.join(repo, '.agents', 'excludes.json'), JSON.stringify({ excludes: [repo] }));
  const [, name, args] = MUST_KEEP[0];
  assert.equal(gate(name, args, { repo }), null, 'the project is dormant here (control)');
  asks(globalGate(repo, name, args), null, 'the global asks');
});
