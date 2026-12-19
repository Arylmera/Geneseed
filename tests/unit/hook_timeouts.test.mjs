/**
 * Every emitted hook states its own time bound, and every gate whose failure must not let a call
 * through also says so (`onFailure: "block"`, Claude Code only). Written out per host, one row per
 * handler: the event, the matcher, the verb, then `timeout` and `onFailure` as emitted.
 *
 * WHY EACH VALUE (seconds, the unit of both hosts' `timeout`):
 *   Claude Code / OpenClaude. A command hook's default is 600 s, and a PreToolUse hook that times
 *   out does NOT block unless it carries `onFailure: "block"` (code.claude.com/docs/en/hooks,
 *   "Timeouts"). So `git-gate` and `rule-gate` get 15 and `onFailure: "block"` (Claude only:
 *   OpenClaude predates the field). `tool-gate` on `Skill|Agent|Task|Read` gets 15 and NO onFailure:
 *   it is the usage counter and the context gate's Read size check, so a counter or a size check
 *   that cannot answer must not stop a skill or a read.
 *   `context` and `activity` get 5. `learn` on Stop, SubagentStop and PreCompact gets 60: Stop runs
 *   the risk re-score's git calls (each capped at 10 s, js/hosts/risk-card.mjs) and then the done
 *   gate's transcript read; the model itself runs in a detached worker, never on the hook path.
 *   `learn` on SessionEnd gets 5: there it only writes a job file and starts that worker, and a
 *   SessionEnd `timeout` RAISES the host's shared 1.5 s exit budget to match (up to 60 s), so a
 *   large value would let a hung hook hold the session's exit that long.
 *   Bob. Its schema's `timeout` defaults to 10: the gate and `learn` state 10, `context` and
 *   `activity` 5. Bob has no `onFailure`; a timeout there fails open, a host limit.
 *   Antigravity. Its hooks page documents `timeout` in seconds, default 30 (read 2026-12-18), and
 *   says a hook that times out is ignored and the call runs, PreToolUse included. Claude Code's
 *   values, for Claude Code's reasons: 15 on the gate, 5 on `context`, 60 on `learn` (Stop runs
 *   the same risk re-score). No `onFailure`: the host has no such field; a gate that cannot start
 *   prints a deny through its shell tail instead (tests/unit/hook_form.test.mjs).
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';

import { hookGroups } from '../../js/hosts/settings-groups.mjs';
import { mergeClaudeSettings } from '../../js/hosts/settings-claude.mjs';
import { toAntigravityHooks } from '../../js/hosts/settings-antigravity.mjs';
import { hookRunnerEntry } from '../../js/hosts/shim.mjs';
import { restoreProcessHome, sandboxProcessHome, withGeneseedHome } from '../helpers/sandbox.mjs';

// `hookPrefix` writes the machine-wide shim at a path read from the environment: sandbox first.
sandboxProcessHome();
after(restoreProcessHome);

const SHELL = 'Bash|PowerShell|Monitor|mcp__.*__ctx_(execute|batch).*|^mcp__.+__.*(?:[Ee]xec|[Rr]un|[Ss]hell|[Cc]ommand)';

/** `[event, matcher, verb, timeout, onFailure]`, one per emitted handler, in emit order. */
const CLAUDE = [
  ['PreToolUse', SHELL, 'git-gate', 15, 'block'],
  ['PreToolUse', '^(?:Write|Edit|NotebookEdit)$|^mcp__.+__.*(?:[Ww]rite|[Ee]dit|[Cc]reate|[Dd]elete|[Mm]ove|[Rr]ename|[Cc]opy)', 'rule-gate', 15, 'block'],
  ['PreToolUse', 'Skill|Agent|Task|Read', 'tool-gate', 15, undefined],
  ['SessionStart', undefined, 'context', 5, undefined],
  ['Stop', undefined, 'learn', 60, undefined],
  ['SubagentStop', undefined, 'learn', 60, undefined],
  ['PreCompact', undefined, 'learn', 60, undefined],
  ['UserPromptSubmit', undefined, 'activity', 5, undefined],
  ['SessionEnd', undefined, 'learn', 5, undefined],
  ['SubagentStart', undefined, 'context', 5, undefined],
];
/** OpenClaude: Claude's bounds, never `onFailure` (a 2.1.88-era fork predates the field). */
const OPENCLAUDE = CLAUDE.map(([e, m, v, t]) => [e, m, v, t, undefined]);
const BOB = [
  ['SessionStart', undefined, 'context', 5, undefined],
  ['PreToolUse', undefined, 'tool-gate', 10, undefined],
  ['Stop', undefined, 'learn', 10, undefined],
  ['UserPromptSubmit', undefined, 'activity', 5, undefined],
];
const ANTIGRAVITY = [
  ['SessionStart', undefined, 'context', 5, undefined],
  ['PreToolUse', '*', 'tool-gate', 15, undefined],
  ['Stop', undefined, 'learn', 60, undefined],
];

const verbOf = (command) => /" (context|git-gate|rule-gate|tool-gate|learn|activity) /.exec(command)?.[1];

/** The rows a group set yields; a flat handler (Antigravity) has no matcher. */
function rowsOf(groups) {
  return Object.entries(groups).flatMap(([event, items]) => items.flatMap((g) => (g.hooks ?? [g])
    .map((h) => [event, g.hooks ? g.matcher : undefined, verbOf(h.command), h.timeout, h.onFailure])));
}

for (const [host, rows] of [['claude', CLAUDE], ['openclaude', OPENCLAUDE], ['bob', BOB]]) {
  test(`${host}: every hook's timeout and onFailure, as emitted`, () => {
    withGeneseedHome((home) => {
      const groups = hookGroups(path.join(home, 'cfg'), hookRunnerEntry(), null, [], host);
      assert.deepEqual(rowsOf(groups), rows);
    });
  });
}

test('antigravity: every hook timeout in hooks.json, and no onFailure', () => {
  withGeneseedHome((home) => {
    const groups = hookGroups(path.join(home, 'cfg'), hookRunnerEntry(), null, [], 'antigravity');
    assert.deepEqual(rowsOf(toAntigravityHooks(groups)), ANTIGRAVITY);
  });
});

// The PowerShell form (a Claude install on Windows without Git Bash) rewrites each command, and
// must carry the bound with it: the same rows, whatever the shell.
test('claude, PowerShell form: the same timeouts and onFailure', () => {
  withGeneseedHome((home) => {
    // No Git Bash to find: no forced path, and a PATH holding nothing (`claudeHookShell`).
    const saved = { PATH: process.env.PATH, CLAUDE_CODE_GIT_BASH_PATH: process.env.CLAUDE_CODE_GIT_BASH_PATH };
    let groups;
    try {
      delete process.env.CLAUDE_CODE_GIT_BASH_PATH;
      process.env.PATH = path.join(home, 'empty');
      groups = hookGroups(path.join(home, 'cfg'), { ...hookRunnerEntry(), platform: 'win32' },
        null, [], 'claude');
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    const handlers = Object.values(groups).flat().flatMap((g) => g.hooks);
    // Not vacuous: every handler really is the PowerShell form (its command starts `& `).
    assert.ok(handlers.every((h) => h.shell === 'powershell'), JSON.stringify(handlers));
    const rows = rowsOf(groups).map(([e, m, , t, f]) => [e, m, t, f]);
    assert.deepEqual(rows, CLAUDE.map(([e, m, , t, f]) => [e, m, t, f]));
  });
});

// AN INSTALL EMITTED BEFORE THE BOUNDS EXISTED. Its manifest claims every group without a
// `timeout`, so no claim is canonical any more: the re-emit must replace each handler where it
// sits, never stack the new one beside the old (the old one would run on with the 600 s default).
// And a second emit over that output, with its own claims, must change nothing.
for (const host of ['claude', 'openclaude', 'bob']) {
  test(`${host}: a pre-timeout install gains the bounds on re-emit, one handler per slot`, () => {
    withGeneseedHome((home) => {
      const cfg = path.join(home, 'cfg');
      mkdirSync(cfg, { recursive: true });
      const settings = path.join(cfg, 'settings.json');
      const opts = hookRunnerEntry();
      const current = hookGroups(cfg, opts, null, [], host);
      const old = Object.fromEntries(Object.entries(current).map(([event, gs]) => [event,
        gs.map((g) => ({ ...g, hooks: g.hooks.map(({ timeout, ...rest }) => rest) }))]));
      const claimsOf = (groups) => Object.entries(groups).flatMap(([event, gs]) => gs.map((group) => ({ event, group })));
      writeFileSync(settings, JSON.stringify({ hooks: old }));
      const [, claims] = mergeClaudeSettings(settings, claimsOf(old), opts, null, [], host, cfg);
      assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')).hooks, current);
      const settled = readFileSync(settings, 'utf8');
      mergeClaudeSettings(settings, JSON.parse(JSON.stringify(claims)), opts, null, [], host, cfg);
      assert.equal(readFileSync(settings, 'utf8'), settled, 'the second emit rewrote the file');
    });
  });
}
