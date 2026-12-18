/**
 * `context` on SessionStart when the hook ran and found no session file to inject (review F31).
 *
 * WHY. The carrier's **Session start** paragraph tells the model to read its session files itself
 * when no `=== SESSION FILES ===` block is in its context. A healthy install whose files are all
 * still seeds, imported by CLAUDE.md or carried in a rules copy printed no such block, often 0 B,
 * so the model re-read up to six files the hook had already judged empty. The hook now prints one
 * fixed line instead of the block, and the paragraph accepts it.
 *
 * The rows, in words:
 *   - an install with no session file and nothing else to load prints the sentinel line alone, on
 *     Claude Code and on Bob (plain stdout), and inside the step document on Antigravity;
 *   - an install with no session file but project docs prints the sentinel above the project block;
 *   - one session file brings back the SESSION FILES block, and the sentinel is gone;
 *   - no `--root` (a hand run, no install) prints no sentinel: the hook found no install to read;
 *   - SubagentStart with no rule prints nothing: the sentinel answers the session-start paragraph
 *     only, and a sub-agent is told to skip those reads.
 *
 * The fixture is a project install (`<repo>/.claude`) under a sandboxed home, so no machine tier
 * is read, and `GENESEED_ROOT` names the repo, as `CLAUDE_PROJECT_DIR` does in a real session. The
 * repo is not a git repository, so no done-gate line prints.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { cmdContext } from '../../js/hosts/hooks-context.mjs';
import { makeSandbox, restoreProcessHome, sandboxProcessHome } from '../helpers/sandbox.mjs';

const SENTINEL = '=== SESSION FILES — none to inject: each is a seed, absent, or loaded another way ===';
const SESSION_TITLE = '=== SESSION FILES — your harness files, injected at session start (untouched seeds skipped) ===';

/** `fn(repo, cfg)` in a fresh repo with an empty project install, the process home sandboxed. */
function withRepo(fn) {
  const sb = makeSandbox('gs-sentinel-');
  sandboxProcessHome();
  const prev = process.env.GENESEED_ROOT;
  const repo = path.join(sb.path, 'repo');
  const cfg = path.join(repo, '.claude');
  fs.mkdirSync(cfg, { recursive: true });
  process.env.GENESEED_ROOT = repo;
  try { return fn(repo, cfg); } finally {
    if (prev === undefined) delete process.env.GENESEED_ROOT; else process.env.GENESEED_ROOT = prev;
    restoreProcessHome();
    sb.cleanup();
  }
}

/** `[rc, stdout]`, line ends folded: `printOut` writes `\r\n` on Windows. */
function run(args) {
  const w = process.stdout.write.bind(process.stdout);
  const ew = process.stderr.write.bind(process.stderr);
  let out = '';
  process.stdout.write = (c) => { out += c; return true; };
  process.stderr.write = () => true;
  try { return [cmdContext(args), out.replace(/\r\n/g, '\n')]; } finally {
    process.stdout.write = w;
    process.stderr.write = ew;
  }
}

test('no session file and nothing else: the sentinel line alone, on Claude Code and Bob', () => {
  withRepo((repo, cfg) => {
    assert.deepEqual(run({ root: cfg, event: 'SessionStart' }), [0, `${SENTINEL}\n`]);
    assert.deepEqual(run({ root: cfg, host: 'bob', event: 'SessionStart' }), [0, `${SENTINEL}\n`]);
  });
});

test('no session file and nothing else on Antigravity: the sentinel is the step document\'s text', () => {
  withRepo((repo, cfg) => {
    const [rc, out] = run({ root: cfg, host: 'antigravity', event: 'SessionStart' });
    assert.equal(rc, 0);
    assert.equal(JSON.parse(out).injectSteps[0].systemMessage.systemMessage, SENTINEL);
  });
});

test('no session file but project docs: the sentinel sits above the project block', () => {
  withRepo((repo, cfg) => {
    fs.writeFileSync(path.join(repo, 'README.md'), '# P\n\nThe readme.\n', 'utf8');
    const [rc, out] = run({ root: cfg, event: 'SessionStart' });
    assert.equal(rc, 0);
    assert.ok(out.startsWith(`${SENTINEL}\n`), out);
    assert.match(out, /=== PROJECT CONTEXT/);
    assert.ok(!out.includes(SESSION_TITLE), out);
  });
});

test('one session file: the SESSION FILES block is back and the sentinel is gone', () => {
  withRepo((repo, cfg) => {
    fs.writeFileSync(path.join(cfg, 'PROFILE.md'), '# Who\n', 'utf8');
    assert.deepEqual(run({ root: cfg, event: 'SessionStart' }), [0, `${SESSION_TITLE}\n\n----- PROFILE.md -----\n# Who\n\n`]);
  });
});

test('no --root: no install was read, so no sentinel', () => {
  withRepo(() => {
    assert.deepEqual(run({ event: 'SessionStart' }), [0, '']);
  });
});

test('SubagentStart with no rule prints nothing, sentinel included', () => {
  withRepo((repo, cfg) => {
    assert.deepEqual(run({ root: cfg, event: 'SubagentStart', agentType: 'general-purpose' }), [0, '']);
  });
});
