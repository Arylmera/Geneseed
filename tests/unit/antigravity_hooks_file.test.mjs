/**
 * Antigravity's hook carrier, `<cfg>/hooks.json`: one top-level entry, `"geneseed"`, beside the
 * user's own named entries. The rules written out here:
 *
 *   - The merge adds or replaces `"geneseed"` and nothing else. The file is merged BY VALUE, as
 *     the Claude settings merge is (AGENTS.md, "merged key by key"): a sibling entry keeps its
 *     parsed value and its key order, not its bytes, since the whole file is re-serialised. A
 *     second merge with nothing new writes nothing.
 *   - A handler or group the user put inside `"geneseed"` (no Geneseed shim in it) is kept by the
 *     merge and by the unwire, and so is any non-event key on the entry, such as `enabled`.
 *   - The unwire takes this install's handlers out of `"geneseed"`, drops the entry once no
 *     event is left in it, and leaves the rest of the file as it was, by value.
 *   - A file with comments is refused, with the same message the Claude settings merge prints.
 *   - Tool events are grouped (`matcher: "*"`), every other event is a flat handler list, and
 *     SubagentStop and PreCompact are dropped: a subagent fires its own Stop, and Antigravity
 *     has no compaction event.
 *   - A gate verb runs on PreToolUse alone. On any other event the payload carries no tool call,
 *     and the gate asks on every one (task 3 review, M1).
 *   - The manifest names `hooks.json` as the settings file, so uninstall, deactivate and
 *     reactivate all go to it, and no `.agents/settings.json` is ever created.
 *   - Bob and Antigravity in one repo do not share a carrier: Bob's is the root AGENTS.md,
 *     Antigravity's `.agents/AGENTS.md`. Either one off or removed leaves the other's carrier as
 *     its own emit wrote it.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  cellEnv, homeOverrides, makeSandbox, restoreProcessHome, sandboxProcessHome,
} from '../helpers/sandbox.mjs';
import { hookGroups } from '../../js/hosts/settings-groups.mjs';
import {
  mergeAntigravityHooks, toAntigravityHooks, unwireAntigravityHooks,
} from '../../js/hosts/settings-antigravity.mjs';
import { settingsIntegrityCheck } from '../../js/hosts/settings-core.mjs';
import { GLOBAL_MANIFEST, liveRecordedHooks } from '../../js/hosts/hosts.mjs';
import { antigravityHookPathProblems, installState } from '../../js/hosts/installs.mjs';
import { hookRunnerEntry } from '../../js/hosts/shim.mjs';
import { installDeactivate, installReactivate } from '../../js/maintain/deactivate.mjs';
import { managedBlockRead } from '../../js/lib/managed-block-file.mjs';
import { FAKE_LLM } from '../helpers/cli_golden.mjs';
import { spawnHook } from '../helpers/hook_run.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const DRIVER = path.join(ROOT, 'bin', 'build-driver.mjs');
const CLI = path.join(ROOT, 'bin', 'geneseed-cli.mjs');
const HOME = sandboxProcessHome();
const sb = makeSandbox('agy-hooks-');
after(() => { sb.cleanup(); restoreProcessHome(); });

const GATE_VERBS = ['tool-gate', 'git-gate', 'rule-gate'];
let n = 0;
const fresh = (name) => {
  const d = path.join(sb.path, `${name}-${(n += 1)}`);
  mkdirSync(d, { recursive: true });
  return d;
};
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const deepEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const groupsFor = (cfg) => hookGroups(cfg, hookRunnerEntry(), null, [], 'antigravity');

/** `fn()` with stderr captured: `[result, text]`. */
function captureErr(fn) {
  const write = process.stderr.write;
  let text = '';
  process.stderr.write = (s) => { text += String(s); return true; };
  try { return [fn(), text]; } finally { process.stderr.write = write; }
}

function run(args, cwd = ROOT) {
  const r = spawnSync(process.execPath, args, { cwd, env: cellEnv(HOME), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `${args.join(' ')}\n${r.stdout}\n${r.stderr}`);
  return r;
}
const emit = (host, out) => run([DRIVER, '--emit', host, '--theme', 'neutral', '--out', out]);

// ---- the shape ------------------------------------------------------------------------------

test('the antigravity groups: SessionStart, one fused PreToolUse tool-gate and Stop, each naming the host', () => {
  const cfg = path.join(fresh('groups'), '.agents');
  const groups = groupsFor(cfg);
  assert.deepEqual(Object.keys(groups).sort(), ['PreToolUse', 'SessionStart', 'Stop']);
  assert.equal(groups.PreToolUse.length, 1);
  assert.equal(groups.PreToolUse[0].hooks.length, 1);
  assert.match(groups.PreToolUse[0].hooks[0].command, / tool-gate --root "/);
  assert.equal(groups.PreToolUse[0].matcher, undefined, 'the fused gate reads the payload, it takes no matcher');
  for (const [event, gs] of Object.entries(groups)) {
    for (const h of gs.flatMap((g) => g.hooks)) {
      assert.match(h.command, / --host antigravity(?:\s|$)/, `${event}: ${h.command}`);
      // M1: a gate verb anywhere but PreToolUse asks on every call, since that payload has no tool call.
      if (event !== 'PreToolUse') {
        for (const v of GATE_VERBS) assert.ok(!h.command.includes(` ${v} `), `${v} on ${event}`);
      }
    }
  }
});

test('toAntigravityHooks groups the tool events, flattens the rest and drops SubagentStop and PreCompact', () => {
  // Claude's whole set, so the dropping is tested on events the antigravity branch never emits.
  const claude = hookGroups(path.join(fresh('conv'), '.claude'), hookRunnerEntry());
  const agy = toAntigravityHooks(claude);
  assert.deepEqual(Object.keys(agy).sort(), ['PreToolUse', 'SessionStart', 'Stop']);
  for (const g of agy.PreToolUse) {
    assert.equal(g.matcher, '*');
    assert.ok(Array.isArray(g.hooks) && g.hooks.length > 0);
  }
  for (const event of ['SessionStart', 'Stop']) {
    for (const h of agy[event]) {
      assert.equal(h.hooks, undefined, `${event} must be a flat handler list`);
      assert.equal(h.type, 'command');
      assert.equal(typeof h.command, 'string');
    }
  }
  assert.equal(agy.SubagentStop, undefined);
  assert.equal(agy.PreCompact, undefined);
  // A PostToolUse group, had one been emitted, is grouped like PreToolUse.
  const post = toAntigravityHooks({ PostToolUse: [{ hooks: [{ type: 'command', command: 'x' }] }] });
  assert.deepEqual(post, { PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'x' }] }] });
});

// ---- merge and unwire, on the file ------------------------------------------------------------

test('the merge keeps a sibling entry by value, adds "geneseed", and a second merge changes nothing', () => {
  const cfg = path.join(fresh('merge'), '.agents');
  mkdirSync(cfg, { recursive: true });
  const p = path.join(cfg, 'hooks.json');
  const mine = { Stop: [{ command: 'x' }] };
  const before = `${JSON.stringify({ mine }, null, 2)}\n`;
  writeFileSync(p, before);
  mergeAntigravityHooks(p, groupsFor(cfg));
  const text = readFileSync(p, 'utf8');
  const got = JSON.parse(text);
  assert.deepEqual(Object.keys(got), ['mine', 'geneseed'], 'the user entry stays first, ours is appended');
  assert.deepEqual(got.mine, mine);
  for (const event of ['SessionStart', 'Stop']) {
    assert.ok(got.geneseed[event].every((h) => h.hooks === undefined && h.type === 'command'), event);
  }
  assert.equal(got.geneseed.PreToolUse.length, 1);
  assert.equal(got.geneseed.PreToolUse[0].matcher, '*');
  const all = Object.values(got.geneseed).flat().flatMap((e) => e.hooks ?? [e]);
  assert.ok(all.length >= 3 && all.every((h) => h.command.includes(' --host antigravity')), JSON.stringify(all));

  mergeAntigravityHooks(p, groupsFor(cfg));
  assert.equal(readFileSync(p, 'utf8'), text, 'a second merge must write the same bytes');

  assert.equal(unwireAntigravityHooks(p, cfg), true);
  assert.deepEqual(readJson(p), { mine });
  assert.equal(unwireAntigravityHooks(p, cfg), false, 'nothing of ours is left to unwire');
});

// The file is written back in Geneseed's own form (2-space indent, the platform's line ending, a
// number as JSON.stringify spells it), so a sibling in another form keeps its value, not its bytes.
test('a sibling entry in a non-canonical format keeps its parsed value through a merge and an unwire', () => {
  const cfg = path.join(fresh('format'), '.agents');
  mkdirSync(cfg, { recursive: true });
  const p = path.join(cfg, 'hooks.json');
  const text = '{\n\t"mine":    {"enabled":true,\n    "Stop": [ {"type":"command","command":"echo x","timeout":1.50} ],\n'
    + '\t\t"PreToolUse":[{"matcher":"run_command","hooks":[{"type":"command","command":"echo y"}]}]}\n}';
  writeFileSync(p, text);
  const value = JSON.parse(text).mine;
  mergeAntigravityHooks(p, groupsFor(cfg));
  assert.deepEqual(readJson(p).mine, value);
  assert.equal(unwireAntigravityHooks(p, cfg), true);
  assert.deepEqual(readJson(p), { mine: value });
});

test('a handler the user put inside our entry survives the merge and the unwire', () => {
  const cfg = path.join(fresh('inside'), '.agents');
  mkdirSync(cfg, { recursive: true });
  const p = path.join(cfg, 'hooks.json');
  const own = { type: 'command', command: 'echo my own stop' };
  const group = { matcher: 'run_command', hooks: [{ type: 'command', command: 'echo my own gate' }] };
  writeFileSync(p, `${JSON.stringify({ geneseed: { Stop: [own], PreToolUse: [group], PreInvocation: [own] } }, null, 2)}\n`);
  mergeAntigravityHooks(p, groupsFor(cfg));
  const got = readJson(p).geneseed;
  assert.ok(got.Stop.some((h) => deepEq(h, own)) && got.Stop.some((h) => / learn /.test(h.command ?? '')), JSON.stringify(got.Stop));
  assert.ok(got.PreToolUse.some((g) => deepEq(g, group)) && got.PreToolUse.some((g) => g.matcher === '*'), JSON.stringify(got.PreToolUse));
  assert.deepEqual(got.PreInvocation, [own]);
  const again = readFileSync(p, 'utf8');
  mergeAntigravityHooks(p, groupsFor(cfg));
  assert.equal(readFileSync(p, 'utf8'), again, 'the user items made the merge write again');
  assert.equal(unwireAntigravityHooks(p, cfg), true);
  assert.deepEqual(readJson(p), { geneseed: { Stop: [own], PreToolUse: [group], PreInvocation: [own] } });
});

test('a hooks.json with comments is refused with the settings message, and left as it was', () => {
  const cfg = path.join(fresh('comments'), '.agents');
  mkdirSync(cfg, { recursive: true });
  const p = path.join(cfg, 'hooks.json');
  const commented = '// my hooks\n{ "mine": { "Stop": [ { "command": "x" } ] } }\n';
  writeFileSync(p, commented);
  const [, said] = captureErr(() => mergeAntigravityHooks(p, groupsFor(cfg)));
  assert.match(said, /hooks\.json has comments — not rewriting it \(your edits are kept\)\. Merge this into it by hand:/);
  assert.ok(said.includes('"geneseed"'), said);
  assert.equal(readFileSync(p, 'utf8'), commented);
  assert.equal(unwireAntigravityHooks(p, cfg), false);
  assert.equal(readFileSync(p, 'utf8'), commented);
});

test('the unwire leaves a "geneseed" entry that names another root alone', () => {
  const cfg = path.join(fresh('other'), '.agents');
  mkdirSync(cfg, { recursive: true });
  const p = path.join(cfg, 'hooks.json');
  mergeAntigravityHooks(p, groupsFor(path.join(sb.path, 'elsewhere', '.agents')));
  const text = readFileSync(p, 'utf8');
  assert.equal(unwireAntigravityHooks(p, cfg), false);
  assert.equal(readFileSync(p, 'utf8'), text);
});

test('an "enabled": false the user set on our entry survives a re-merge', () => {
  const cfg = path.join(fresh('enabled'), '.agents');
  mkdirSync(cfg, { recursive: true });
  const p = path.join(cfg, 'hooks.json');
  mergeAntigravityHooks(p, groupsFor(cfg));
  const off = readJson(p);
  off.geneseed = { enabled: false, ...off.geneseed };
  writeFileSync(p, `${JSON.stringify(off, null, 2)}\n`);
  mergeAntigravityHooks(p, groupsFor(cfg));
  assert.equal(readJson(p).geneseed.enabled, false);
});

// ---- the install's lifecycle ------------------------------------------------------------------

test('a project emit wires .agents/hooks.json, records it, and never writes .agents/settings.json', () => {
  const repo = fresh('emit');
  const cfg = path.join(repo, '.agents');
  mkdirSync(cfg, { recursive: true });
  const mine = { mine: { Stop: [{ type: 'command', command: 'echo mine' }] } };
  writeFileSync(path.join(cfg, 'hooks.json'), `${JSON.stringify(mine, null, 2)}\n`);
  emit('antigravity', repo);
  emit('antigravity', repo);
  const hooks = readJson(path.join(cfg, 'hooks.json'));
  assert.deepEqual(Object.keys(hooks), ['mine', 'geneseed']);
  assert.deepEqual(hooks.mine, mine.mine);
  assert.ok(!existsSync(path.join(cfg, 'settings.json')), '.agents/settings.json must never exist');
  const managed = readJson(path.join(cfg, GLOBAL_MANIFEST)).managed;
  assert.equal(managed.settings_file, 'hooks.json');
  assert.ok(Array.isArray(managed.settings_hooks) && managed.settings_hooks.length === 3, JSON.stringify(managed.settings_hooks));
  assert.ok(!readJson(path.join(cfg, GLOBAL_MANIFEST)).owned.includes('hooks.json'),
    'hooks.json is the user\'s file too: never an owned file uninstall would delete');
  // G7: it bakes this machine's absolute paths.
  assert.ok(readFileSync(path.join(cfg, '.gitignore'), 'utf8').split(/\r?\n/).includes('hooks.json'));
  // G4: the readers know the hooks.json shape.
  const live = liveRecordedHooks(cfg);
  assert.ok(live.some(([event, h]) => event === 'PreToolUse' && h.command.includes(' tool-gate --root')), JSON.stringify(live));
  assert.ok(live.some(([event]) => event === 'Stop'));
  const [problems] = captureErr(() => settingsIntegrityCheck(path.join(cfg, 'hooks.json'), managed, 'present'));
  assert.deepEqual(problems, []);
  // A disabled entry is not run: the readers say so.
  const off = { ...hooks, geneseed: { ...hooks.geneseed, enabled: false } };
  writeFileSync(path.join(cfg, 'hooks.json'), `${JSON.stringify(off, null, 2)}\n`);
  assert.deepEqual(liveRecordedHooks(cfg), []);
  const [offProblems] = captureErr(() => settingsIntegrityCheck(path.join(cfg, 'hooks.json'), managed, 'present'));
  assert.ok(offProblems.length > 0, 'a disabled geneseed entry must read as missing');
  writeFileSync(path.join(cfg, 'hooks.json'), `${JSON.stringify(hooks, null, 2)}\n`);

  const gone1 = run([CLI, 'uninstall', '--target', repo, '--yes']);
  // M4: the summary names the file it really changed.
  assert.match(gone1.stdout, /hooks\.json updated where needed/);
  assert.doesNotMatch(gone1.stdout, /settings\.json/);
  assert.deepEqual(readJson(path.join(cfg, 'hooks.json')), mine, 'uninstall takes "geneseed" and nothing else');
  assert.ok(!existsSync(path.join(cfg, 'settings.json')));
  const [gone] = captureErr(() => settingsIntegrityCheck(path.join(cfg, 'hooks.json'), managed, 'absent'));
  assert.deepEqual(gone, []);
});

// DOCTOR'S STAT OF THE BAKED PATHS. agy runs a hook that cannot start as if it said nothing, so a
// gone shim, or a gone node the shim names, leaves the gate denying every call through its tail.
// The doctor arm reads the paths the live `hooks.json` commands bake and stats each: silent on a
// healthy install, one line naming the node when the shim's runner is gone, one naming the shim
// when the shim is gone. The shim is this file's shared one, so it is put back in `finally`.
test('doctor names a gone shim or node baked into a live Antigravity hooks.json, and nothing on a healthy one', () => {
  const repo = fresh('paths');
  emit('antigravity', repo);
  const targets = [['antigravity', 'project', repo]];
  const cfg = path.join(repo, '.agents');
  assert.deepEqual(antigravityHookPathProblems(targets), []);
  const gate = liveRecordedHooks(cfg).find(([event]) => event === 'PreToolUse')[1].command;
  const shim = /^"([^"]+)" tool-gate /.exec(gate)?.[1];
  assert.ok(shim && existsSync(shim), gate);
  const body = readFileSync(shim, 'utf8');
  const deadNode = path.join(sb.path, 'no-such-node');
  try {
    writeFileSync(shim, body.replace(`"${hookRunnerEntry().runner}"`, `"${deadNode}"`));
    const noNode = antigravityHookPathProblems(targets);
    assert.equal(noNode.length, 1, noNode.join('\n'));
    assert.ok(noNode[0].startsWith(`[hooks] ${cfg}: hooks.json runs its hooks through ${deadNode}, which does not exist`), noNode[0]);
    writeFileSync(shim, body);
    renameSync(shim, `${shim}.away`);
    const noShim = antigravityHookPathProblems(targets);
    assert.equal(noShim.length, 1, noShim.join('\n'));
    assert.ok(noShim[0].startsWith(`[hooks] ${cfg}: hooks.json runs its hooks through ${shim}, which does not exist`), noShim[0]);
  } finally {
    if (existsSync(`${shim}.away`)) renameSync(`${shim}.away`, shim);
    writeFileSync(shim, body);
  }
  // Another host's install is not this arm's: the same repo read as Bob says nothing.
  assert.deepEqual(antigravityHookPathProblems([['bob', 'project', repo]]), []);
});

test('deactivate unwires hooks.json, reactivate wires it again, and neither creates settings.json', () => {
  const repo = fresh('toggle');
  const cfg = path.join(repo, '.agents');
  emit('antigravity', repo);
  const p = path.join(cfg, 'hooks.json');
  const mine = { Stop: [{ type: 'command', command: 'echo mine' }] };
  writeFileSync(p, `${JSON.stringify({ mine, ...readJson(p) }, null, 2)}\n`);

  const [off] = captureErr(() => installDeactivate(repo, 'antigravity', 'project'));
  assert.ok(off.ok, JSON.stringify(off));
  assert.deepEqual(readJson(p), { mine });
  assert.equal(installState(repo, 'antigravity', 'project'), 'disabled');

  const [on] = captureErr(() => installReactivate(repo, 'antigravity', 'project'));
  assert.ok(on.ok, JSON.stringify(on));
  const back = readJson(p);
  assert.deepEqual(Object.keys(back), ['mine', 'geneseed']);
  assert.ok(back.geneseed.PreToolUse[0].hooks[0].command.includes(' tool-gate --root '));
  assert.ok(!existsSync(path.join(cfg, 'settings.json')), 'reactivate must not create .agents/settings.json');
  assert.ok(liveRecordedHooks(cfg).some(([event]) => event === 'PreToolUse'));
});

// ---- Q-e: Bob and Antigravity in one repo ------------------------------------------------------
// Each keeps its own carrier: Bob the root AGENTS.md, Antigravity `.agents/AGENTS.md` (D14). So
// the root AGENTS.md holds Bob's block alone, and turning either install off or removing it leaves
// the other's carrier byte for byte as its own emit wrote it.

const CARRIER = { bob: (repo) => path.join(repo, 'AGENTS.md'), antigravity: (repo) => path.join(repo, '.agents', 'AGENTS.md') };
const MARKER = { bob: '.bob', antigravity: '.agents' };

for (const [first, second] of [['bob', 'antigravity'], ['antigravity', 'bob']]) {
  test(`with ${second} beside it, ${first} off or removed leaves ${second}'s carrier as it was`, () => {
    const repo = fresh(`shared-${first}`);
    emit(second, repo);
    const theirs = readFileSync(CARRIER[second](repo));
    emit(first, repo);
    assert.deepEqual(readFileSync(CARRIER[second](repo)), theirs, `${first}'s emit changed ${second}'s carrier`);
    // The root AGENTS.md is Bob's alone: no Antigravity text in it.
    assert.ok(!readFileSync(CARRIER.bob(repo), 'utf8').includes('.agents/'), 'the root AGENTS.md carries Antigravity paths');
    const mine = readFileSync(CARRIER[first](repo));

    const [off] = captureErr(() => installDeactivate(repo, first, 'project'));
    assert.ok(off.ok, JSON.stringify(off));
    assert.deepEqual(readFileSync(CARRIER[second](repo)), theirs, `deactivating ${first} changed ${second}'s carrier`);
    const [on] = captureErr(() => installReactivate(repo, first, 'project'));
    assert.ok(on.ok, JSON.stringify(on));
    assert.deepEqual(readFileSync(CARRIER[first](repo)), mine, `${first}'s carrier did not come back as it was`);

    // A marker dir as the target names the host (`uninstallResolve`).
    run([CLI, 'uninstall', '--target', path.join(repo, MARKER[first]), '--yes']);
    assert.equal(installState(repo, first, 'project'), 'absent');
    assert.equal(installState(repo, second, 'project'), 'active');
    assert.deepEqual(readFileSync(CARRIER[second](repo)), theirs, `uninstalling ${first} changed ${second}'s carrier`);
    assert.equal(managedBlockRead(CARRIER[first](repo)), null, `${first}'s block outlived its uninstall`);
    // The other install still validates: its hooks are live and on file as recorded.
    const cfg = path.join(repo, MARKER[second]);
    assert.ok(liveRecordedHooks(cfg).length > 0);
    const managed = readJson(path.join(cfg, GLOBAL_MANIFEST)).managed;
    const [problems] = captureErr(() => settingsIntegrityCheck(path.join(cfg, managed.settings_file), managed, 'present'));
    assert.deepEqual(problems, []);
  });
}

// ---- Task 7 (G2): learn on agy --------------------------------------------------------------------------------

test('the agy Stop carries --learn-model when one is set, and none when learning is off', () => {
  const cfg = path.join(fresh('lm'), '.agents');
  const stop = (gates) => hookGroups(cfg, hookRunnerEntry(), null, [], 'antigravity', gates).Stop[0].hooks[0].command;
  assert.match(stop({ learnModel: 'gemini-4-neon-high' }), / learn --memory "[^"]+" --host antigravity --learn-model gemini-4-neon-high /);
  assert.match(stop({ learnModel: 'session' }), / --learn-model session /);
  assert.doesNotMatch(stop({}), /--learn-model/);
  assert.doesNotMatch(stop({ learnModel: 'x$(id)' }), /--learn-model/, 'an unsafe id never rides in the command');
});

test('a project emit bakes the learn model into the agy Stop and records the agy command', () => {
  const repo = fresh('emit-lm');
  emit('antigravity', repo);
  const cfg = path.join(repo, '.agents');
  const stop = readJson(path.join(cfg, 'hooks.json')).geneseed.Stop;
  assert.ok(JSON.stringify(stop).includes('--learn-model session'), JSON.stringify(stop));
  assert.equal(readJson(path.join(cfg, GLOBAL_MANIFEST)).managed.learn_command, 'agy --input-format stream-json --output-format stream-json --disable-slash-commands --mode plan --print-timeout 115s -p ""');
});

test('a global agy learn stands down on the PAYLOAD cwd project install, not the hook process cwd (T6 c4)', () => {
  const repo = fresh('standdown');
  emit('antigravity', repo);
  const glob = fresh('global-inst');
  mkdirSync(path.join(glob, 'memory'), { recursive: true });
  writeFileSync(path.join(glob, GLOBAL_MANIFEST), '{}');
  const elsewhere = fresh('elsewhere');
  const t = path.join(elsewhere, 'transcript_full.jsonl');
  writeFileSync(t, `${JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', content: 'why '.repeat(80) })}\n`
    + `${JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', status: 'DONE', content: 'because '.repeat(30) })}\n`);
  const log = path.join(elsewhere, 'calls.log');
  // The emit's GENESEED_HOME: the hook runs on the machine that emitted, through its shim (S1).
  const env = { ...process.env, ...homeOverrides(path.join(elsewhere, 'home')), GENESEED_LLM: `node ${FAKE_LLM}`,
    FAKE_LLM_LOG: log, GENESEED_LEARN_INLINE: '1', GENESEED_HOME: cellEnv(HOME).GENESEED_HOME };
  delete env.GENESEED_LEARN_CHILD;
  // I1: an agy started from a Claude Code terminal inherits CLAUDE_PROJECT_DIR; on agy the payload cwd wins.
  env.CLAUDE_PROJECT_DIR = fresh('unrelated');
  delete env.GENESEED_STACK_GLOBAL;
  const stop = (cwd, id) => spawnHook(['learn', '--memory', path.join(glob, 'memory'), '--host', 'antigravity', '--no-done-gate'],
    JSON.stringify({ hookEventName: 'Stop', conversationId: id, transcriptPath: t, cwd }), { env, cwd: elsewhere });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).length : 0);
  assert.equal(stop(repo, 'c-in-repo').status, 0);
  assert.equal(calls(), 0, 'the project install in the payload cwd learns on its own Stop');
  assert.equal(stop(elsewhere, 'c-elsewhere').status, 0);
  assert.equal(calls(), 1, 'outside that project the global install learns');
});

// Final review M5: the usage COUNT's stand-down reads the same project as learn's (T6 c4, I1), the
// payload's `cwd` first. An agy started from a Claude Code terminal inherits that session's
// CLAUDE_PROJECT_DIR, which names another project: read first, it made a global install count a
// call the workspace's own project install counts too, and stand down for a project it is not in.
test("a global agy tool-gate's usage count stands down on the PAYLOAD cwd project install, not CLAUDE_PROJECT_DIR (M5)", () => {
  const repo = fresh('usage-standdown');
  emit('antigravity', repo);
  const glob = fresh('usage-global');
  mkdirSync(path.join(glob, 'notebook'), { recursive: true });
  writeFileSync(path.join(glob, GLOBAL_MANIFEST), '{}');
  const elsewhere = fresh('usage-elsewhere');
  const ledger = path.join(glob, 'notebook', 'usage.jsonl');
  const count = () => (existsSync(ledger) ? readFileSync(ledger, 'utf8').trim().split('\n').filter(Boolean).length : 0);
  // The emit's GENESEED_HOME: the hook runs on the machine that emitted, through its shim (S1).
  const base = { ...process.env, ...homeOverrides(path.join(elsewhere, 'home')), GENESEED_HOME: cellEnv(HOME).GENESEED_HOME };
  for (const k of ['GENESEED_NO_USAGE', 'GENESEED_STACK_GLOBAL', 'GENESEED_LEARN_CHILD', 'CLAUDE_PROJECT_DIR']) delete base[k];
  const call = (cwd, claudeDir) => {
    const env = { ...base, ...(claudeDir ? { CLAUDE_PROJECT_DIR: claudeDir } : {}) };
    const r = spawnHook(['tool-gate', '--root', glob, '--host', 'antigravity', '--no-ownership-gate'],
      JSON.stringify({ hookEventName: 'PreToolUse', conversationId: 'c-usage', cwd,
        toolCall: { name: 'invoke_subagent', args: { Prompt: 'look around' }, id: 'i' } }), { env, cwd: elsewhere });
    assert.equal(r.status, 0, r.stderr);
  };
  // [payload cwd, CLAUDE_PROJECT_DIR, does the global count it]
  for (const [cwd, claudeDir, counts, what] of [
    [repo, null, false, 'in the project, no CLAUDE_PROJECT_DIR'],
    [elsewhere, null, true, 'outside it, no CLAUDE_PROJECT_DIR'],
    [repo, elsewhere, false, 'in the project, CLAUDE_PROJECT_DIR elsewhere'],
    [elsewhere, repo, true, 'outside it, CLAUDE_PROJECT_DIR naming the project'],
  ]) {
    const before = count();
    call(cwd, claudeDir);
    assert.equal(count() - before, counts ? 1 : 0, what);
  }
});
