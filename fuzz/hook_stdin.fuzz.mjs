/**
 * Fuzz the hook gates' stdin: whatever a host pipes in, a gate exits 0 and prints either
 * nothing (defer) or one well-formed verdict.
 *
 * WHY THIS IS THE TARGET. `bin/geneseed-hook.mjs` runs on every tool call of every session, and
 * it signals through stdout JSON, not its exit code. A gate that crashes or prints a stray byte
 * does not fail loudly: a non-zero exit breaks the host's tool call, and garbage on stdout is a
 * verdict the host cannot read — either way a blocking gate turns silently permissive. The
 * written tests (`tests/unit/hook_gates.test.mjs`) pin the commands someone thought of; this
 * feeds the ones nobody did — raw bytes, truncated JSON, wrong types, and git commands with
 * random quoting and chaining — through the real entry point, as a real child process.
 *
 * Not in the unit glob on purpose: it spawns a process per case. CI runs it as its own step
 * (`node --test --test-reporter=tap "fuzz/*.fuzz.mjs"`). Each failure prints fast-check's seed
 * and the shrunk input, which is the row to add to the written table.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as fc from 'fast-check';
import { homeOverrides } from '../tests/helpers/sandbox.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = path.join(ROOT, 'bin', 'geneseed-hook.mjs');
const RUNS = Number(process.env.FUZZ_RUNS ?? 40);

/** Run one gate with `stdin` on fd 0 from a file — what a host does, and immune to pipe races. */
function gate(verb, stdin) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-fuzz-'));
  try {
    const inFile = path.join(dir, 'stdin');
    fs.writeFileSync(inFile, stdin);
    const fd = fs.openSync(inFile, 'r');
    try {
      const p = spawnSync(process.execPath, [HOOK, verb], {
        cwd: dir, encoding: 'utf8', windowsHide: true, stdio: [fd, 'pipe', 'pipe'],
      });
      return { rc: p.status, out: p.stdout, err: p.stderr };
    } finally { fs.closeSync(fd); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** The contract every gate keeps on every input. */
function assertWellFormed(verb, input, r) {
  const show = JSON.stringify(input).slice(0, 200);
  assert.equal(r.rc, 0, `${verb} exited ${r.rc} on ${show}\nstderr: ${r.err}`);
  if (r.out === '') return;
  let verdict;
  assert.doesNotThrow(() => { verdict = JSON.parse(r.out); },
    `${verb} printed non-JSON on ${show}: ${JSON.stringify(r.out.slice(0, 200))}`);
  assert.equal(typeof verdict, 'object', `${verb} printed a JSON non-object on ${show}`);
  assert.ok(verdict && !Array.isArray(verdict), `${verb} printed a JSON non-object on ${show}`);
}

// Shapes a host could send, from garbage to almost-right.
const fragment = fc.constantFrom('git', 'commit', 'push', '--force', '-C', '/repo', '&&', ';',
  '|', '-m', "'x'", '"y"', 'origin', 'main', 'reset', '--hard', 'rm', '-rf', '$(', ')', '`', '\\',
  '\n', ' ', '&', '2>&1', '(', '{', '}', 'then', 'sudo', '-u', 'timeout', 'Remove-Item', '-delete',
  '<<EOF');
const command = fc.array(fc.oneof(fragment, fc.string()), { maxLength: 12 }).map((a) => a.join(' '));
const payload = fc.oneof(
  fc.uint8Array({ maxLength: 256 }).map((b) => Buffer.from(b)),
  fc.string(),
  fc.jsonValue().map((v) => JSON.stringify(v)),
  fc.record({ tool_name: fc.oneof(fc.constant('Bash'), fc.string()), tool_input: fc.jsonValue() })
    .map((v) => JSON.stringify(v)),
  command.map((c) => JSON.stringify({ tool_name: 'Bash', tool_input: { command: c } })),
  command.map((c) => JSON.stringify({ tool_name: 'Bash', tool_input: { command: c } }).slice(0, -3)),
);

for (const verb of ['git-gate', 'rule-gate']) {
  test(`${verb} keeps its output contract on any stdin`, async () => {
    await fc.assert(fc.property(payload, (input) => {
      assertWellFormed(verb, input, gate(verb, input));
    }), { numRuns: RUNS });
  });
}

// A command past the gates' 64 KB bound, of a random shape, asks and never defers: on 5.2.0 a
// 270 KB `git -C x …` took 9.8 s, and a gate past the host's hook timeout lets the call run.
// The 200 ms timing is held in process (tests/unit/hook_gates.test.mjs); a spawn is not timed here.
test('git-gate and tool-gate ask on any command over 64 KB', async () => {
  await fc.assert(fc.property(fc.array(fragment, { minLength: 1, maxLength: 6 }), fc.constantFrom('git-gate', 'tool-gate'),
    (parts, verb) => {
      const unit = `${parts.join(' ')} `;
      const big = unit.repeat(Math.ceil((1024 * 1024) / unit.length));
      const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: big } });
      const r = gate(verb, input);
      assertWellFormed(verb, unit, r);
      assert.equal(JSON.parse(r.out || '{}').hookSpecificOutput?.permissionDecision, 'ask', `${verb} on ${JSON.stringify(unit)}`);
    }), { numRuns: Math.min(RUNS, 10) });
});

// The ownership first-write gate (js/hosts/ownership-gate.mjs) rides `rule-gate`, and fires only
// in an application repo, on a payload with a session and a path — so the cwd here IS one (a
// `.git` and a `package.json`, no AGENTS.md), and the payloads carry both, with random types.
// The temp dir is the sandbox too, so the per-session marker lands inside it. The verdict, when
// there is one, is a deny or an ask document, never anything else.
const sessionWrite = fc.record({
  session_id: fc.oneof(fc.string(), fc.constantFrom('../../x', 'a/b\\c', 'C:\\x', '..', ''), fc.jsonValue()),
  agent_id: fc.oneof(fc.constant(undefined), fc.string()),
  tool_name: fc.oneof(fc.constantFrom('Write', 'Edit', 'NotebookEdit', 'read_file'), fc.string()),
  tool_input: fc.oneof(fc.jsonValue(), fc.record({
    file_path: fc.oneof(fc.constantFrom('a.js', 'AGENTS.md', '.geneseed/x.md', '../out.js', 'C:\\x\\y.js'),
      fc.string(), fc.jsonValue()),
    content: fc.oneof(fc.string(), fc.jsonValue()),
  })),
  cwd: fc.oneof(fc.constant(undefined), fc.string(), fc.jsonValue()),
}).map((v) => JSON.stringify(v));
// Pinned as fast-check's first example, so every run reaches the deny branch at least once:
// random shapes alone rarely line up a string session, a write tool and a plain path.
const MUST_DENY = JSON.stringify({ session_id: 'fuzz-anchor', tool_name: 'Write',
  tool_input: { file_path: 'a.js', content: 'x' } });

test('rule-gate keeps its output contract in an application repo, on session-bearing writes', async () => {
  await fc.assert(fc.property(fc.oneof(payload, sessionWrite), (input) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-fuzz-'));
    try {
      fs.mkdirSync(path.join(dir, '.git'));
      fs.writeFileSync(path.join(dir, 'package.json'), '{}');
      const inFile = path.join(dir, 'stdin');
      fs.writeFileSync(inFile, input);
      const fd = fs.openSync(inFile, 'r');
      let p;
      try {
        p = spawnSync(process.execPath, [HOOK, 'rule-gate'], { cwd: dir, encoding: 'utf8', windowsHide: true,
          stdio: [fd, 'pipe', 'pipe'], env: { ...process.env, TMP: dir, TEMP: dir, TMPDIR: dir } });
      } finally { fs.closeSync(fd); }
      const r = { rc: p.status, out: p.stdout, err: p.stderr };
      assertWellFormed('rule-gate', input, r);
      if (r.out) {
        assert.ok(['ask', 'deny'].includes(JSON.parse(r.out).hookSpecificOutput?.permissionDecision),
          `rule-gate printed a verdict that is neither ask nor deny: ${r.out.slice(0, 200)}`);
      }
      if (input === MUST_DENY) {
        assert.equal(JSON.parse(r.out || '{}').hookSpecificOutput?.permissionDecision, 'deny',
          'the anchor write in an application repo was not refused');
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }), { numRuns: RUNS, examples: [[MUST_DENY]] });
});

// The done gate (#289) rides `learn` on Stop, where stdout is a verdict too: whatever the
// transcript holds — torn lines, wrong types, random tool calls — `learn` exits 0 and prints
// nothing, one `{"decision":"block"}`, or the cap's one `{"systemMessage"}` advisory. With
// `$GENESEED_LLM` unset nothing spawns. With it set to a stub that prints `reply` and exits `rc`, the model CLI's words and exit code are
// not the hook's either: `learn` still exits 0, and stdout is empty or one JSON document.
// Fast-check's shrunk counterexample from C2 (seed 1549828493): one edit of a.js, its result, a
// Stop after a block. Pinned so every run reaches the cap's advisory.
const CAP_ADVISORY = [
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tundefined', name: 'Edit', input: { file_path: 'a.js' } }] } }),
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tundefined' }] } }),
].join('\n');
const LLM_STUB = 'process.stdout.write(process.env.FUZZ_LLM_REPLY); process.exit(Number(process.env.FUZZ_LLM_RC));\n';
const toolLine = fc.record({
  name: fc.constantFrom('Edit', 'Write', 'Bash', 'PowerShell', 'Read', 'NotebookEdit'),
  input: fc.oneof(fc.jsonValue(), command.map((c) => ({ command: c })),
    fc.constantFrom({ file_path: 'a.js' }, { file_path: '../out.js' }, { file_path: 7 })),
  err: fc.oneof(fc.boolean(), fc.constant(undefined)),
}).map(({ name, input, err }, i) => [
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `t${i}`, name, input }] } }),
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${i}`, is_error: err }] } }),
].join('\n'));
const transcript = fc.array(fc.oneof(toolLine, fc.string(), fc.jsonValue().map((v) => JSON.stringify(v))),
  { maxLength: 12 }).map((lines) => lines.join('\n'));

test('learn keeps its Stop contract with the done gate armed, on any transcript', async () => {
  await fc.assert(fc.property(transcript, fc.boolean(), fc.option(fc.record({ reply: fc.oneof(fc.string(),
    fc.constantFrom('NOTHING', 'NOTHING\n', '{"decision":"block"}', '---\nname: x\n---\nbody\n')),
  rc: fc.constantFrom(0, 1, 2) })), (text, active, llm) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-fuzz-'));
    try {
      fs.mkdirSync(path.join(dir, '.git'));
      fs.mkdirSync(path.join(dir, '.geneseed'));
      fs.writeFileSync(path.join(dir, '.geneseed', 'done-checks.txt'), 'npm test\n');
      fs.writeFileSync(path.join(dir, 't.jsonl'), text);
      const inFile = path.join(dir, 'stdin');
      fs.writeFileSync(inFile, JSON.stringify({ hook_event_name: 'Stop', cwd: dir,
        transcript_path: path.join(dir, 't.jsonl'), stop_hook_active: active,
        // The host's copy of the final turn: with it the notes are never empty, so the stub runs.
        ...(llm ? { last_assistant_message: 'the turn is finished' } : {}) }));
      const env = { ...process.env };
      delete env.GENESEED_LLM;
      delete env.GENESEED_LEARN_CHILD;
      if (llm) {
        // A real store, so a reply that parses as a memory is written, and only under `dir`.
        fs.mkdirSync(path.join(dir, 'install', 'memory'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'llm.mjs'), LLM_STUB);
        Object.assign(env, homeOverrides(dir), { GENESEED_LLM: `node ${path.join(dir, 'llm.mjs')}`,
          FUZZ_LLM_REPLY: llm.reply, FUZZ_LLM_RC: String(llm.rc) });
      }
      const fd = fs.openSync(inFile, 'r');
      let p;
      try {
        p = spawnSync(process.execPath, [HOOK, 'learn', '--memory', path.join(dir, 'install', 'memory')],
          { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: [fd, 'pipe', 'pipe'], env });
      } finally { fs.closeSync(fd); }
      assert.equal(p.status, 0, `learn exited ${p.status}\nstderr: ${p.stderr}`);
      if (p.stdout === '') return;
      // `JSON.parse` refuses a second document, so this is "exactly one" as well as "JSON".
      const doc = JSON.parse(p.stdout);
      if (llm && doc.decision === undefined) {
        assert.equal(typeof doc.systemMessage, 'string', `stdout is no hook document: ${p.stdout}`);
        return;
      }
      // Since C2 (one bounce per turn) the cap ends the turn with an advisory that names what is
      // unproven, so a document is a block that no block preceded, or that advisory and nothing else.
      if (doc.decision === undefined) {
        assert.deepEqual(Object.keys(doc), ['systemMessage'], `stdout is neither a block nor the advisory: ${p.stdout}`);
        assert.ok(typeof doc.systemMessage === 'string' && doc.systemMessage.startsWith('Geneseed done gate (advisory) — '),
          `the advisory does not read as the done gate's: ${p.stdout}`);
        return;
      }
      assert.equal(active, false, 'a block after a block: the cap must let the turn end');
      assert.equal(doc.decision, 'block');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }), { numRuns: RUNS, examples: [[CAP_ADVISORY, true, null]] });
});

// The `activity` verb runs on UserPromptSubmit, where Claude injects stdout as context and exit 2
// erases the prompt — so on ANY payload it exits 0 and prints nothing on either stream, and the
// activity writer behind it (js/hosts/activity.mjs) writes only under `<root>/activity/`, whatever
// session id or transcript arrives. Tracking is on (no flag file), so the writer really runs.
const sid = fc.oneof(fc.string(), fc.constantFrom('../../x', 'a/b\\c', 'C:\\x', '..', '.', ''), fc.jsonValue());
const event = fc.constantFrom('SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop', 'SubagentStart', 'SubagentStop',
  'PreCompact', 'SessionEnd', 'Notification');
const activityPayload = fc.oneof(payload, fc.record({
  hook_event_name: event, session_id: sid, prompt: fc.oneof(fc.string(), fc.jsonValue()),
  tool_name: fc.oneof(fc.constantFrom('Edit', 'Write', 'TodoWrite', 'Bash'), fc.jsonValue()),
  tool_input: fc.jsonValue(), useTranscript: fc.boolean(), text: transcript,
}));

test('activity exits 0 silently and writes only under <root>/activity on any stdin', async () => {
  await fc.assert(fc.property(activityPayload, (input) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-fuzz-'));
    try {
      const root = path.join(dir, 'cfg');
      fs.mkdirSync(root);
      let stdin = input;
      const extra = [];
      if (input && typeof input === 'object' && !Buffer.isBuffer(input) && !(input instanceof Uint8Array)) {
        const { useTranscript, text, ...rest } = input;
        if (useTranscript) {
          fs.writeFileSync(path.join(dir, 't.jsonl'), text);
          rest.transcript_path = path.join(dir, 't.jsonl');
          extra.push('t.jsonl');
        }
        stdin = JSON.stringify(rest);
      }
      const inFile = path.join(dir, 'stdin');
      fs.writeFileSync(inFile, stdin);
      const env = { ...process.env };
      delete env.GENESEED_ACTIVITY;
      delete env.GENESEED_LEARN_CHILD;
      const fd = fs.openSync(inFile, 'r');
      let p;
      try {
        p = spawnSync(process.execPath, [HOOK, 'activity', '--root', root],
          { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: [fd, 'pipe', 'pipe'], env });
      } finally { fs.closeSync(fd); }
      const show = String(stdin).slice(0, 200);
      assert.deepEqual([p.status, p.stdout, p.stderr], [0, '', ''], `activity on ${show}`);
      assert.deepEqual(fs.readdirSync(root).filter((n) => n !== 'activity'), [],
        `wrote outside activity/ on ${show}`);
      assert.deepEqual(fs.readdirSync(dir).sort(), ['cfg', 'stdin', ...extra].sort(),
        `wrote outside the install on ${show}`);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }), { numRuns: RUNS });
});

// `context` on SubagentStart (spec 2026-11-08, agent loadout): whatever else the payload carries
// and whatever the user's rules say, it exits 0 and prints nothing or ONE JSON object naming the
// event, and that line stays under the 9 000-character hook budget once JSON escaping has doubled
// every quote and backslash. The home is sandboxed, so no machine tier is read.
const ruleText = fc.array(fc.oneof(fc.string(), fc.constantFrom('"', '\\', '\\\\', '\n', '\u2014', '## R1 \u2014 x')),
  { maxLength: 600 }).map((a) => a.join('').repeat(8));
const subagentPayload = fc.record({
  hook_event_name: fc.constant('SubagentStart'), session_id: sid, agent_id: fc.oneof(fc.string(), fc.jsonValue()),
  agent_type: fc.oneof(fc.string(), fc.jsonValue()), cwd: fc.oneof(fc.string(), fc.jsonValue()),
});

test('context on SubagentStart prints nothing or one JSON object, under budget, on any payload', async () => {
  await fc.assert(fc.property(subagentPayload, ruleText, (input, rules) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-fuzz-'));
    try {
      const repo = path.join(dir, 'repo');
      const root = path.join(repo, '.claude');
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(path.join(root, 'user-rules.md'), rules);
      const inFile = path.join(dir, 'stdin');
      fs.writeFileSync(inFile, JSON.stringify(input));
      const home = path.join(dir, 'home');
      const env = { ...process.env, HOME: home, USERPROFILE: home, GENESEED_HOME: path.join(home, '.geneseed'),
        GENESEED_ROOT: repo, GENESEED_ACTIVITY: 'off' };
      const fd = fs.openSync(inFile, 'r');
      let p;
      try {
        p = spawnSync(process.execPath, [HOOK, 'context', '--root', root],
          { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: [fd, 'pipe', 'pipe'], env });
      } finally { fs.closeSync(fd); }
      const show = JSON.stringify([input, rules.slice(0, 80)]).slice(0, 200);
      assert.equal(p.status, 0, `context exited ${p.status} on ${show}\nstderr: ${p.stderr}`);
      if (p.stdout === '') return;
      assert.ok(p.stdout.length <= 9000, `${p.stdout.length} stdout chars on ${show}`);
      const got = JSON.parse(p.stdout);
      assert.equal(got.hookSpecificOutput.hookEventName, 'SubagentStart', show);
      assert.equal(typeof got.hookSpecificOutput.additionalContext, 'string', show);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }), { numRuns: RUNS });
});

// ---------------------------------------------------------------------------------------------
// THE TAP (js/hosts/hook-tap.mjs, `GENESEED_HOOK_TAP=<dir>`) runs after the verdict, on the same
// stdin. Whatever arrives — raw bytes, torn JSON, a payload nested or typed any way — the gate's
// exit code and stdout are the ones it gives with the tap off, and what the tap wrote is JSON,
// under a name of its own form, inside its directory. The tap dir sits in the OS temp root,
// outside any repository, so the tap really writes.
const TAP_FILE_RE = /^[A-Za-z0-9_-]+-[A-Za-z0-9_-]+-\d+\.json$/;

test('the tap never changes a gate\'s exit code or stdout, and writes only JSON files, on any stdin', async () => {
  const variants = fc.constantFrom(['git-gate'], ['tool-gate', '--host', 'bob'], ['activity', '--host', 'bob']);
  await fc.assert(fc.property(fc.oneof(payload, sessionWrite), variants, (input, argv) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-fuzz-'));
    try {
      const work = path.join(dir, 'work');
      const tap = path.join(dir, 'tap');
      const home = path.join(dir, 'home');
      for (const d of [work, home]) fs.mkdirSync(d);
      const inFile = path.join(dir, 'stdin');
      fs.writeFileSync(inFile, input);
      const base = { ...process.env, HOME: home, USERPROFILE: home, GENESEED_HOME: path.join(home, '.geneseed'),
        GENESEED_ACTIVITY: 'off', GENESEED_GATE_PROBE: '1', TMP: dir, TEMP: dir, TMPDIR: dir };
      for (const k of ['GENESEED_HOOK_TAP', 'GENESEED_LEARN_CHILD', 'CLAUDE_PROJECT_DIR']) delete base[k];
      const once = (env) => {
        const fd = fs.openSync(inFile, 'r');
        try {
          const p = spawnSync(process.execPath, [HOOK, ...argv],
            { cwd: work, encoding: 'utf8', windowsHide: true, stdio: [fd, 'pipe', 'pipe'], env });
          return { rc: p.status, out: p.stdout, err: p.stderr };
        } finally { fs.closeSync(fd); }
      };
      const off = once(base);
      const on = once({ ...base, GENESEED_HOOK_TAP: tap });
      const show = JSON.stringify([argv, input]).slice(0, 200);
      assert.equal(on.rc, off.rc, `the tap changed the exit code on ${show}\nstderr: ${on.err}`);
      assert.equal(on.out, off.out, `the tap changed stdout on ${show}`);
      assert.ok(!/hook-tap/.test(on.err), `the tap wrote to stderr on ${show}: ${on.err.slice(0, 200)}`);
      const written = fs.existsSync(tap) ? fs.readdirSync(tap) : [];
      assert.ok(written.length <= 1, `one call wrote ${written.length} tap files on ${show}`);
      for (const name of written) {
        assert.match(name, TAP_FILE_RE, `a tap file of another form on ${show}`);
        const doc = JSON.parse(fs.readFileSync(path.join(tap, name), 'utf8'));
        assert.deepEqual(Object.keys(doc), ['tap', 'payload'], show);
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }), { numRuns: RUNS });
});

// `learn` on SubagentStop (the outcome ledger, js/hosts/agent-runs.mjs): whatever the payload's
// names and the sub-agent transcript hold, it exits 0, prints nothing (no project lists checks, so
// nothing blocks), writes at most one ledger line with exactly the ledger's keys, and writes
// nothing outside the install's notebook. The home is sandboxed and `$GENESEED_LLM` unset.
const RUN_KEYS = ['ts', 'agent', 'spec', 'done', 'blocks', 'tools', 'refused', 'feedback', 'report'];
const stopPayload = fc.record({
  agent_type: fc.oneof(fc.constantFrom('developer', 'tester', 'plug:rev', 'A', ''), fc.string(), fc.jsonValue()),
  session_id: sid, agent_id: fc.oneof(fc.string(), fc.jsonValue()), useTranscript: fc.boolean(), text: transcript,
  last_assistant_message: fc.oneof(fc.string(), fc.jsonValue(), fc.constant('spec-feedback: [agent] a fix — seen: x')),
});

test('learn on SubagentStop exits 0, prints nothing and writes at most one ledger line, on any payload', async () => {
  await fc.assert(fc.property(stopPayload, (input) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-fuzz-'));
    try {
      const cfg = path.join(dir, 'cfg');
      fs.mkdirSync(path.join(cfg, 'notebook'), { recursive: true });
      fs.mkdirSync(path.join(cfg, 'memory'));
      const { useTranscript, text, ...rest } = input;
      const payload = { hook_event_name: 'SubagentStop', cwd: dir, ...rest };
      if (useTranscript) {
        fs.writeFileSync(path.join(dir, 'agent.jsonl'), text);
        payload.agent_transcript_path = path.join(dir, 'agent.jsonl');
      }
      const inFile = path.join(dir, 'stdin');
      fs.writeFileSync(inFile, JSON.stringify(payload));
      // Activity tracking off: its own writes under `<root>/activity/` are the activity test's above.
      const env = { ...process.env, ...homeOverrides(path.join(dir, 'home')), GENESEED_ACTIVITY: 'off' };
      for (const k of ['GENESEED_LLM', 'GENESEED_LEARN_CHILD', 'GENESEED_NO_USAGE']) delete env[k];
      const fd = fs.openSync(inFile, 'r');
      let p;
      try {
        p = spawnSync(process.execPath, [HOOK, 'learn', '--memory', path.join(cfg, 'memory')],
          { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: [fd, 'pipe', 'pipe'], env });
      } finally { fs.closeSync(fd); }
      const show = JSON.stringify(payload).slice(0, 200);
      assert.deepEqual([p.status, p.stdout], [0, ''], `learn on ${show}\nstderr: ${p.stderr}`);
      let ledger = '';
      try { ledger = fs.readFileSync(path.join(cfg, 'notebook', 'agent-runs.jsonl'), 'utf8'); } catch { /* none */ }
      const lines = ledger.split('\n').filter(Boolean);
      assert.ok(lines.length <= 1, `${lines.length} ledger lines on ${show}`);
      for (const l of lines) assert.deepEqual(Object.keys(JSON.parse(l)), RUN_KEYS, show);
      assert.deepEqual(fs.readdirSync(cfg).sort(), ['memory', 'notebook'], `wrote outside the notebook on ${show}`);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }), { numRuns: RUNS });
});
