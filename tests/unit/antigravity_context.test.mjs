// `context --host antigravity`: the SessionStart output is Antigravity's protojson step document,
// never Claude's plain stdout or `hookSpecificOutput`. The project root is the payload's `cwd`
// (the hook's process cwd is the folder of hooks.json). Run through the real entry.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { ROOT } from '../../js/build/source.mjs';
import { OUTPUT_BUDGET } from '../../js/hosts/hooks-context.mjs';
import { homeOverrides, withSandbox } from '../helpers/sandbox.mjs';

const HOOK = path.join(ROOT, 'bin', 'geneseed-hook.mjs');

function context(tmp, payload, cwd = tmp, extra = []) {
  const home = path.join(tmp, 'home');
  mkdirSync(home, { recursive: true });
  const env = { ...process.env, ...homeOverrides(home), GENESEED_ACTIVITY: 'off' };
  for (const k of ['GENESEED_ROOT', 'GENESEED_LEARN_CHILD', 'GENESEED_HOOK_TAP', 'CLAUDE_PROJECT_DIR']) delete env[k];
  const r = spawnSync(process.execPath, [HOOK, 'context', '--host', 'antigravity', ...extra], {
    cwd, env, input: JSON.stringify(payload), encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return r;
}

const fixture = (tmp, readme) => {
  const proj = path.join(tmp, 'proj');
  mkdirSync(proj, { recursive: true });
  writeFileSync(path.join(proj, 'README.md'), readme);
  writeFileSync(path.join(proj, 'AGENTS.md'), '# NATIVEMARK\n');
  return proj;
};
const start = (cwd) => ({ conversationId: 'c1', hookEventName: 'SessionStart', cwd, workspacePaths: [cwd] });

test('SessionStart prints one injectSteps document holding the project context', async () => {
  await withSandbox('ag-context-', (tmp) => {
    const proj = fixture(tmp, '# EAGERMARK\n\nThe "quoted" project.\n');
    const elsewhere = path.join(tmp, 'hooks-dir');
    mkdirSync(elsewhere);
    const { stdout } = context(tmp, start(proj), elsewhere);
    const doc = JSON.parse(stdout);
    assert.deepEqual(Object.keys(doc), ['injectSteps']);
    assert.equal(doc.injectSteps.length, 1);
    const text = doc.injectSteps[0].systemMessage.systemMessage;
    assert.match(text, /EAGERMARK/);
    assert.doesNotMatch(text, /NATIVEMARK/, 'the host loads AGENTS.md itself');
    assert.ok(stdout.length + 2 <= OUTPUT_BUDGET, `${stdout.length} bytes`);
  });
});

test('an oversized context still fits the budget once JSON-escaped', async () => {
  await withSandbox('ag-context-big-', (tmp) => {
    const proj = fixture(tmp, `# EAGERMARK\n${'a "quoted" line\n'.repeat(2000)}`);
    const { stdout } = context(tmp, start(proj));
    JSON.parse(stdout);
    assert.ok(stdout.length + 2 <= OUTPUT_BUDGET, `${stdout.length} bytes`);
  });
});

test('nothing but the document reaches stdout: a SubagentStart prints nothing there', async () => {
  await withSandbox('ag-context-sub-', (tmp) => {
    const proj = fixture(tmp, '# EAGERMARK\n');
    const install = path.join(tmp, 'install');
    mkdirSync(install);
    writeFileSync(path.join(install, 'user-rules.md'), '## R1 — RULEMARK\nBe kind.\n');
    const sub = { ...start(proj), hookEventName: 'SubagentStart' };
    assert.equal(context(tmp, sub, tmp, ['--root', install]).stdout, '');
    // ... while the same install does inject its rules at SessionStart, inside the document.
    const doc = JSON.parse(context(tmp, start(proj), tmp, ['--root', install]).stdout);
    assert.match(doc.injectSteps[0].systemMessage.systemMessage, /RULEMARK/);
  });
});

test('a repo with no docs still prints one injectSteps document (the heads-only path)', async () => {
  await withSandbox('ag-context-heads-', (tmp) => {
    const proj = path.join(tmp, 'docless');
    mkdirSync(proj, { recursive: true });
    writeFileSync(path.join(proj, 'package.json'), '{"name":"x","scripts":{"test":"node --test"}}\n');
    const git = spawnSync('git', ['init', '-q', proj], { encoding: 'utf8' });
    assert.equal(git.status, 0, git.stderr);
    const { stdout } = context(tmp, start(proj));
    const doc = JSON.parse(stdout);
    assert.deepEqual(Object.keys(doc), ['injectSteps']);
    assert.match(doc.injectSteps[0].systemMessage.systemMessage, /Done gate|Runtime floor/);
  });
});

test('only SessionStart injects: other events print nothing, a missing event still does', async () => {
  await withSandbox('ag-context-events-', (tmp) => {
    const proj = fixture(tmp, '# EAGERMARK\n');
    for (const hookEventName of ['PreCompact', 'UserPromptSubmit', 'PreInvocation', 'Stop']) {
      assert.equal(context(tmp, { ...start(proj), hookEventName }).stdout, '', hookEventName);
    }
    // No event (a person running the hook by hand, or a payload that does not parse): output kept.
    const { hookEventName: _drop, ...bare } = start(proj);
    assert.match(JSON.parse(context(tmp, bare).stdout).injectSteps[0].systemMessage.systemMessage, /EAGERMARK/);
  });
});

test('the budget is counted in characters: a CJK context stays within it', async () => {
  await withSandbox('ag-context-cjk-', (tmp) => {
    const proj = fixture(tmp, `# EAGERMARK\n${'\u6f22\u5b57 "text"\n'.repeat(3000)}`);
    const { stdout } = context(tmp, start(proj));
    JSON.parse(stdout);
    assert.ok(stdout.length + 2 <= OUTPUT_BUDGET, `${stdout.length} characters`);
  });
});

test('a global install stands down in an excluded repo by the payload cwd, not the hook process cwd', async () => {
  await withSandbox('ag-context-excl-', (tmp) => {
    const proj = fixture(tmp, '# EAGERMARK\n');
    const install = path.join(tmp, 'install');
    const elsewhere = path.join(tmp, 'hooks-dir');
    mkdirSync(install);
    mkdirSync(elsewhere);
    writeFileSync(path.join(install, 'excludes.json'), JSON.stringify({ excludes: [proj] }));
    assert.equal(context(tmp, start(proj), elsewhere, ['--root', install]).stdout, '', 'excluded: nothing injected');
    writeFileSync(path.join(install, 'excludes.json'), JSON.stringify({ excludes: [] }));
    assert.match(context(tmp, start(proj), elsewhere, ['--root', install]).stdout, /EAGERMARK/);
  });
});
