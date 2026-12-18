// The done gate on Google Antigravity (`agy`): its transcript reader
// (`js/hosts/transcript-antigravity.mjs`) and the gate driven through the real hook binary.
//
// Every fixture is HAND-WRITTEN in the shape measured on agy 1.5.20 (2026-11): one JSON step per
// line, `step_index`, `source`, `type`, `status`, `content`, and `tool_calls: [{ name, args }]` on a
// PLANNER_RESPONSE. The `run_command` result text is the host's own wording, copied from real
// results: `Command exited with code N.`, a blank line, `Command output:`, then the output, which on
// Windows opens with PowerShell's provider line (`AGY_SHELL_NOISE`) on every run, green or red.
//
// Fix round 1 rulings (controller, binding): a run passes on agy's own header exit code 0 and no
// TAP failure, TAP fail summary or npm error line (I2/I3); a sub-agent's stop is judged on its own
// transcript (I4); a block only on `terminationReason: "NO_TOOL_CALL"`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { antigravityMessages, antigravityTurn, runPassed } from '../../js/hosts/transcript-antigravity.mjs';
import { homeOverrides, makeSandbox } from '../helpers/sandbox.mjs';
import { spawnHook } from '../helpers/hook_run.mjs';

// PowerShell's line on every real Windows `run_command` (echo done, echo third, exit 0 and exit 1 alike).
const AGY_SHELL_NOISE = "Attempting to perform the InitializeDefaultDrives operation on the 'FileSystem' provider failed.";
const HEAD = 'Created At: 2026-11-29T11:51:16+01:00\nCompleted At: 2026-11-29T11:51:19+01:00\n'
  + 'Created At: 2026-11-29T11:51:16+01:00\nCompleted At: 2026-11-29T11:51:19+01:00\n';
/** A `run_command` result as agy writes it. */
const ran = (code, ...out) => `${HEAD}Command exited with code ${code}.\n\nCommand output:\n`
  + `${[AGY_SHELL_NOISE, ...out].join('\r\n')}\r\n`;

const step = (i, source, type, extra = {}) => ({ step_index: i, source, type, status: 'DONE',
  created_at: '2026-11-29T10:51:00Z', ...extra });
const userInput = (i, text) => step(i, 'USER_EXPLICIT', 'USER_INPUT', { content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>` });
const planner = (i, calls, content = '') => step(i, 'MODEL', 'PLANNER_RESPONSE',
  calls.length ? { content, tool_calls: calls } : { content });
const generic = (i, content, status = 'DONE') => step(i, 'MODEL', 'GENERIC', { content, status });
const jsonl = (...steps) => steps.map((s) => JSON.stringify(s)).join('\n');

const writeCall = (p) => ({ name: 'write_file', args: { Path: p, Content: 'hi' } });
const runCall = (cmd) => ({ name: 'run_command', args: { CommandLine: cmd, WaitMsBeforeAsync: 5000, toolSummary: 'run' } });

// ---- the reader ----------------------------------------------------------------------------

test('antigravityTurn: a 6-step turn holds 2 calls, each paired with the GENERIC step after it', () => {
  const file = 'C:\\proj\\a.js';
  const text = jsonl(
    userInput(0, 'edit a.js then lint'),
    step(1, 'SYSTEM_SDK', 'SYSTEM_MESSAGE', { content: 'injected by a SessionStart hook' }),
    planner(2, [writeCall(file), runCall('npm run lint')]),
    generic(3, `${HEAD}Created file.`),
    generic(4, ran(0, 'lint clean')),
    planner(5, [], 'Done.'),
  );
  const turn = antigravityTurn(text, 'win32');
  assert.match(turn.prompt, /edit a\.js then lint/);
  assert.equal(turn.calls.length, 2);
  assert.deepEqual(turn.calls.map((c) => c.name), ['Write', 'PowerShell']);
  assert.equal(turn.calls[0].args.file_path, file);
  assert.equal(turn.calls[1].args.command, 'npm run lint');
  assert.match(turn.calls[0].result, /Created file\.$/);
  assert.equal(turn.calls[1].result, ran(0, 'lint clean'));
  assert.equal(turn.calls[1].status, 'DONE');
  // The map is the payload lift's: off Windows the same call is Bash.
  assert.equal(antigravityTurn(text, 'linux').calls[1].name, 'Bash');
});

test('antigravityTurn: the last USER_INPUT opens the turn; a tail without one says read more', () => {
  const text = jsonl(
    userInput(0, 'one'), planner(1, [writeCall('/p/a.js')]), generic(2, 'Created file.'),
    userInput(3, 'two'), planner(4, [runCall('ls')]), generic(5, ran(0, 'a.js')),
    // A Stop hook's continuation is a SYSTEM_MESSAGE: it opens nothing.
    step(6, 'SYSTEM', 'SYSTEM_MESSAGE', { content: 'Stop hook blocked termination: run the checks' }),
    planner(7, [runCall('npm test')]),
  );
  const turn = antigravityTurn(text, 'linux');
  assert.match(turn.prompt, /two/);
  assert.equal(turn.promptStep, 3);
  assert.deepEqual(turn.calls.map((c) => [c.name, c.args.command]), [['Bash', 'ls'], ['Bash', 'npm test']]);
  // `npm test` has no result step yet.
  assert.equal(turn.calls[1].result, null);
  // A sub-agent's transcript opens on a SYSTEM_MESSAGE: whole, it is one turn; a tail is not enough.
  const child = jsonl(step(0, 'SYSTEM', 'SYSTEM_MESSAGE', { content: '[Message] sender=parent' }),
    planner(1, [writeCall('/p/b.js')]), generic(2, 'Created file.'));
  assert.equal(antigravityTurn(child, 'linux').calls.length, 1);
  assert.equal(antigravityTurn(child, 'linux', false), null);
});

// I1 (real: 2 of 34 transcripts on this machine have a call with no GENERIC step). A result
// never answers a call of an earlier planner step: the next planner step closes the queue.
test('antigravityTurn: a call left with no result is not paired with a later call\'s result', () => {
  const text = jsonl(
    userInput(0, 'go'),
    planner(1, [writeCall('/p/a.js')]), generic(2, 'Created file.'),
    planner(3, [runCall('npm test')]),
    planner(4, [runCall('echo ok')]), generic(5, ran(0, 'ok')),
  );
  const turn = antigravityTurn(text, 'linux');
  assert.deepEqual(turn.calls.map((c) => [c.args.command ?? c.name, c.result === null, c.ok]),
    [['Write', false, true], ['npm test', true, false], ['echo ok', false, true]]);
});

test('antigravityTurn: a malformed call or a torn line hides nothing else', () => {
  const text = `${jsonl(
    userInput(0, 'go'),
    // `run_command` with no CommandLine: `toolOf` refuses it; it is kept under its own name.
    planner(1, [{ name: 'run_command', args: {} }, writeCall('/p/a.js')]),
    generic(2, 'Encountered error in step execution: bad args', 'ERROR'),
    generic(3, 'Created file.'),
  )}\n{"step_index":4,"type":"PLANN`;
  const turn = antigravityTurn(text, 'linux');
  assert.deepEqual(turn.calls.map((c) => c.name), ['run_command', 'Write']);
  assert.equal(turn.calls[0].status, 'ERROR');
});

test('runPassed: the header exit code decides, and only a TAP or npm failure line overrides it', () => {
  const pass = [
    ['exit 0 with output, the PowerShell provider line included', ran(0, 'lint clean')],
    ['exit 0 with only the provider line', ran(0)],
    ...['ok 1 - handles error', 'ok 4 - a failed check blocks the stop', 'ok 5 - refuses with exit code 2',
      '\u2714 handles error (1.2ms)', 'ok 7 - error-path stays quiet', 'ok 8 - onError hook', '# fail 0',
      'ok 6 - reports errors', 'npm warn deprecated glob@7.2.3', 'TypeError: expected in a passing test log']
      .map((line) => [`exit 0 and \`${line}\``, ran(0, line)]),
    ['exit 0 and no output section', `${HEAD}Command exited with code 0.`],
  ];
  const fail = [
    ['`not ok 2 - x`', ran(0, 'ok 1 - y', 'not ok 2 - x'), 'DONE'],
    ['an indented `not ok`', ran(0, '    not ok 3 - nested'), 'DONE'],
    ['`# fail 1`', ran(0, '# pass 11', '# fail 1'), 'DONE'],
    ['`npm ERR! code 1`', ran(0, 'npm ERR! code 1'), 'DONE'],
    ['`npm error` (npm 10)', ran(0, 'npm error Missing script: "lint"'), 'DONE'],
    ['header exit 1 (real: `cmd /c exit 3` reads code 1)', ran(1), 'DONE'],
    ['a negative exit', ran(-1), 'DONE'],
    ['no header exit code (a run moved to the background, or a refusal)', `${HEAD}Command is running in the background.`, 'DONE'],
    ['an exit code only inside the output', `${HEAD}Command output:\nCommand exited with code 0.`, 'DONE'],
    ['a refused step', `${HEAD}Encountered error in step execution: tool call denied by pre-tool hook: no`, 'ERROR'],
    ['an ERROR step even with an exit-0 header', ran(0, 'ok'), 'ERROR'],
    ['no result yet', null, ''],
  ];
  for (const [what, result] of pass) assert.equal(runPassed(result, 'DONE'), true, what);
  for (const [what, result, status] of fail) assert.equal(runPassed(result, status), false, what);
});

// ---- the gate, through the real hook binary ------------------------------------------------

/**
 * A git project with a done list, an install, and `stop(payloadExtra)` that runs one agy Stop
 * through `learn --host antigravity` with a camelCase payload. One sandbox for every stop, so the
 * cap's record carries over from one stop to the next, as it does for a real conversation.
 */
function agyProject({ checks = 'npm run lint\n', files = {} } = {}) {
  const sb = makeSandbox();
  const proj = path.join(sb.path, 'proj');
  fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
  for (const [rel, text] of Object.entries(files)) fs.writeFileSync(path.join(proj, rel), text);
  if (checks !== null) {
    fs.mkdirSync(path.join(proj, '.geneseed'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.geneseed', 'done-checks.txt'), checks);
  }
  const install = path.join(sb.path, 'install');
  fs.mkdirSync(path.join(install, 'notebook'), { recursive: true });
  const transcript = path.join(sb.path, 'brain', 'c1', '.system_generated', 'logs', 'transcript_full.jsonl');
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  const env = { ...process.env, ...homeOverrides(path.join(sb.path, 'home')) };
  delete env.GENESEED_LLM;
  delete env.GENESEED_LEARN_CHILD;
  const ledger = () => {
    try { return fs.readFileSync(path.join(install, 'notebook', 'gates.jsonl'), 'utf8'); } catch { return ''; }
  };
  return {
    proj,
    install,
    cleanup: () => sb.cleanup(),
    /** One Stop over `steps` (functions get the project dir); `extra` overrides payload fields. */
    stop(steps, extra = {}) {
      fs.writeFileSync(transcript, jsonl(...steps.map((s) => (typeof s === 'function' ? s(proj) : s))));
      const payload = { conversationId: 'c1', cwd: proj, hookEventName: 'Stop', executionNum: 0,
        terminationReason: 'NO_TOOL_CALL', fullyIdle: true, continuationActive: false, error: '',
        transcriptPath: transcript, lastUserInput: 'edit a.js then lint', modelName: 'gemini-4-neon-high',
        workspacePaths: [proj], artifactDirectoryPath: path.dirname(path.dirname(path.dirname(transcript))), ...extra };
      const p = spawnHook(['learn', '--memory', path.join(install, 'memory'), '--host', 'antigravity'],
        JSON.stringify(payload), { cwd: proj, env });
      return { rc: p.status, out: p.stdout, err: p.stderr, ledger: ledger() };
    },
  };
}

const editTurn = (...after) => [
  userInput(0, 'edit a.js then lint'),
  (proj) => planner(1, [writeCall(path.join(proj, 'a.js'))]),
  generic(2, `${HEAD}Created file.`),
  ...after,
];
const lint = (i, result, status = 'DONE') => [planner(i, [runCall('npm run lint')]), generic(i + 1, result, status)];

test('agy done gate: executionNum 0 with a missing check prints one `continue` verdict', () => {
  const p = agyProject();
  try {
    const r = p.stop(editTurn(planner(3, [], 'Done.')));
    assert.equal(r.rc, 0, r.err);
    const verdict = JSON.parse(r.out);
    // Protojson: `decision` and `reason`, nothing else.
    assert.deepEqual(Object.keys(verdict).sort(), ['decision', 'reason']);
    assert.equal(verdict.decision, 'continue');
    assert.match(verdict.reason, /Verify Before Asserting/);
    // F6: the `continue` reason names why the check did not count, in the hook's words.
    assert.match(verdict.reason, /have not passed since the last edit: npm run lint \(never ran\)\. /);
    assert.match(r.ledger, /"why":\["never"\]/);
    // The pass the reason describes is `runPassed`'s (final review M1): an exit 0 in the header and
    // none of `FAILURE_LINES`. A line that merely says "error" or "failed" overrules nothing.
    assert.match(verdict.reason, /`Command exited with code 0\.` in its header/);
    assert.match(verdict.reason, /no TAP `not ok`, no `# fail` with a non-zero count and no `npm ERR!` or `npm error` line/);
    assert.doesNotMatch(verdict.reason, /says error or failed/);
    assert.match(r.ledger, /"verb":"done-gate","rule":"law-3"/);
  } finally { p.cleanup(); }
});

test('agy done gate: executionNum 1 with no block on record prints nothing', () => {
  const p = agyProject();
  try {
    const r = p.stop(editTurn(planner(3, [], 'Done.')), { executionNum: 1 });
    assert.equal(r.rc, 0, r.err);
    assert.equal(r.out, '', 'a stop inside the host\'s continuation loop with no record must not block');
    assert.match(r.err, /cap reached/);
  } finally { p.cleanup(); }
});

test('agy done gate: a check that passed after the edit lets the turn end; a red one does not', () => {
  const rows = [
    ['exit 0, the provider line included', ran(0, 'lint clean'), 'DONE', false],
    ['exit 1', ran(1, 'src/a.js: 1 problem'), 'DONE', true],
    ['exit 0 and a passing test named for an error', ran(0, 'ok 1 - handles error'), 'DONE', false],
    ['exit 0 but a TAP failure', ran(0, 'not ok 1 - lint rule'), 'DONE', true],
    ['refused by a pre-tool hook', `${HEAD}Encountered error in step execution: tool call denied by pre-tool hook: x`, 'ERROR', true],
  ];
  for (const [what, result, status, blocks] of rows) {
    const p = agyProject();
    try {
      const r = p.stop(editTurn(...lint(3, result, status), planner(5, [], 'Done.')));
      assert.equal(r.rc, 0, `${what}: ${r.err}`);
      if (blocks) assert.equal(JSON.parse(r.out).decision, 'continue', what);
      else assert.equal(r.out, '', `${what}: stdout must stay empty`);
      // F6: a red or refused run is named as one that ran and failed, not as never run.
      if (blocks) assert.match(JSON.parse(r.out).reason, /npm run lint \(ran and failed\)/, what);
    } finally { p.cleanup(); }
  }
});

test('agy done gate: a refused write changed nothing, so nothing is owed', () => {
  const p = agyProject();
  try {
    const r = p.stop([userInput(0, 'go'), (proj) => planner(1, [writeCall(path.join(proj, 'a.js'))]),
      generic(2, `${HEAD}Encountered error in step execution: tool call denied by pre-tool hook: no`, 'ERROR'),
      planner(3, [], 'Refused.')]);
    assert.equal(r.out, '', r.err);
  } finally { p.cleanup(); }
});

// Measured (agy 1.5.20, two real runs): when a sub-agent's message wakes the parent, the parent's
// `executionNum` starts again at 0 under the same `lastUserInput`. The record decides then: no new
// edit, no new block, so the gate cannot loop on the host's restarts.
test('agy done gate: the cap holds when executionNum restarts at 0 in the same turn', () => {
  const p = agyProject();
  try {
    const steps = editTurn(planner(3, [], 'Done.'));
    assert.equal(JSON.parse(p.stop(steps).out).decision, 'continue', 'the first stop blocks');
    const again = p.stop(steps, { executionNum: 1 });
    assert.equal(again.out, '', 'the continuation that ran nothing ends');
    const woken = p.stop(steps, { executionNum: 0 });
    assert.equal(woken.out, '', 'a restart at 0 with no new edit must not block again');
    assert.match(woken.err, /cap reached/);
    assert.match(woken.ledger, /"verb":"done-gate-cap","rule":"law-3"/);
    // A NEW edit in the woken continuation owes the proof again: one more block.
    const edited = p.stop([...steps, (proj) => planner(4, [writeCall(path.join(proj, 'b.js'))]),
      generic(5, `${HEAD}Created file.`)], { executionNum: 0 });
    assert.equal(JSON.parse(edited.out).decision, 'continue');
    // Another prompt is another turn: its own count.
    const next = p.stop(steps, { lastUserInput: 'something else' });
    assert.equal(JSON.parse(next.out).decision, 'continue');
  } finally { p.cleanup(); }
});

// I4 (controller ruling, replacing the skip): a sub-agent runs as its own conversation with its own
// Stop and an empty `lastUserInput` (measured, agy 1.5.20), and is judged on its own transcript.
test('agy done gate: a sub-agent\'s stop is judged on its own transcript', () => {
  const opening = step(0, 'SYSTEM', 'SYSTEM_MESSAGE', { content: '[Message] sender=parent content=edit a.js' });
  const childEdit = (proj) => planner(1, [writeCall(path.join(proj, 'a.js'))]);
  const child = { conversationId: 'child', lastUserInput: '' };
  const rows = [
    ['an edit and no check', [opening, childEdit, generic(2, `${HEAD}Created file.`), planner(3, [], 'Done.')], true],
    ['an edit and a passing check', [opening, childEdit, generic(2, `${HEAD}Created file.`), ...lint(3, ran(0, 'clean')),
      planner(5, [], 'Done.')], false],
    ['no edit', [opening, planner(1, [{ name: 'read_file', args: { Path: 'a.js' } }]), generic(2, '1: seed'),
      planner(3, [], 'Done.')], false],
  ];
  for (const [what, steps, blocks] of rows) {
    const p = agyProject();
    try {
      const r = p.stop(steps, child);
      assert.equal(r.rc, 0, `${what}: ${r.err}`);
      if (blocks) assert.equal(JSON.parse(r.out).decision, 'continue', what);
      else assert.equal(r.out, '', `${what}: stdout must stay empty`);
      assert.doesNotMatch(r.err, /parent owes/, what);
    } finally { p.cleanup(); }
  }
});

// I1 through the gate: `npm run lint` with no result, then an exit-0 `echo ok`, owes the lint.
test('agy done gate: a check with no result is owed even when a later call passed', () => {
  const p = agyProject();
  try {
    const r = p.stop(editTurn(planner(3, [runCall('npm run lint')]), planner(4, [runCall('echo ok')]),
      generic(5, ran(0, 'ok')), planner(6, [], 'Done.')));
    assert.equal(JSON.parse(r.out).decision, 'continue');
  } finally { p.cleanup(); }
});

// Measured Stops all carry `terminationReason: "NO_TOOL_CALL"`; any other (a cancel, an error) is
// unmeasured, and `continue` must not answer it.
test('agy done gate: a stop that is not NO_TOOL_CALL is never answered with continue', () => {
  for (const reason of ['USER_CANCELLED', 'ERROR', undefined]) {
    const p = agyProject();
    try {
      const r = p.stop(editTurn(planner(3, [], 'Done.')), { terminationReason: reason });
      assert.equal(r.rc, 0, r.err);
      assert.equal(r.out, '', `terminationReason ${reason}: stdout must stay empty`);
      assert.match(r.err, /terminationReason/);
    } finally { p.cleanup(); }
  }
});

// M4: the same words sent again later in one conversation are another turn (the USER_INPUT step).
test('agy done gate: the same prompt sent again is a new turn for the cap', () => {
  const p = agyProject();
  try {
    // Spend the turn's cap: a block per new edit, CAP_BLOCKS (3) of them, then a fourth edit is capped.
    let steps = editTurn();
    const more = (i, f) => [(proj) => planner(i, [writeCall(path.join(proj, f))]), generic(i + 1, `${HEAD}Created file.`)];
    assert.equal(JSON.parse(p.stop(steps).out).decision, 'continue');
    steps = [...steps, ...more(3, 'b.js')];
    assert.equal(JSON.parse(p.stop(steps).out).decision, 'continue');
    steps = [...steps, ...more(5, 'c.js')];
    assert.equal(JSON.parse(p.stop(steps).out).decision, 'continue');
    steps = [...steps, ...more(7, 'd.js')];
    assert.equal(p.stop(steps).out, '', 'a fourth block in one turn: capped');
    // The same words again, as a new USER_INPUT step: a new turn, with a cap of its own.
    const again = [...steps, userInput(9, 'edit a.js then lint'), ...more(10, 'e.js')];
    assert.equal(JSON.parse(p.stop(again).out).decision, 'continue', 'a new USER_INPUT step is a new turn');
  } finally { p.cleanup(); }
});

// M3: the change report is no `systemMessage` on agy (protojson): it goes to stderr.
test('agy learn: the store change report goes to stderr, never stdout', () => {
  const p = agyProject({ checks: null });
  try {
    fs.writeFileSync(path.join(p.install, 'user-rules.md'), 'rules');
    const quiet = [userInput(0, 'hi'), planner(1, [], 'Hello.')];
    assert.equal(p.stop(quiet).out, '', 'the first stop writes the baseline');
    fs.appendFileSync(path.join(p.install, 'user-rules.md'), ' changed');
    const r = p.stop(quiet);
    assert.equal(r.rc, 0, r.err);
    assert.equal(r.out, '', `stdout must stay empty, got ${JSON.stringify(r.out)}`);
    assert.match(r.err, /Geneseed change report: 1 rule or memory file/);
  } finally { p.cleanup(); }
});

// G6: an inferred check is advisory, and on this host the advisory goes to stderr, never stdout:
// agy's Stop reads `{decision, reason}` alone.
test('agy done gate: the inferred advisory goes to stderr and stdout stays empty', () => {
  const p = agyProject({ checks: null, files: { 'package.json': JSON.stringify({ scripts: { lint: 'eslint .' } }) } });
  try {
    const r = p.stop(editTurn(planner(3, [], 'Done.')));
    assert.equal(r.rc, 0, r.err);
    assert.equal(r.out, '', `stdout must stay empty, got ${JSON.stringify(r.out)}`);
    assert.match(r.err, /\[done-gate\] advisory/);
  } finally { p.cleanup(); }
});

// ---- antigravityMessages: the whole session as the distil's notes (Task 7, amended G8) ---------------------------

test('antigravityMessages: USER, MODEL and TOOL by name only, in file order; SYSTEM_MESSAGE and output never', () => {
  const text = jsonl(
    userInput(0, 'why does it fail'),
    planner(1, [runCall('npm test'), writeCall('a.txt')], 'let me look'),
    generic(2, ran(1, 'not ok 1 - x')),
    generic(3, 'secret output ghp_0123456789abcdefghij0123456789abcdef'),
    step(4, 'SYSTEM_SDK', 'SYSTEM_MESSAGE', { content: 'a hook continuation' }),
    planner(5, [], 'it was the locale'),
    generic(6, 'an orphan result no call asked for'),
    userInput(7, 'thanks'),
  );
  assert.deepEqual(antigravityMessages(text), [
    'USER: why does it fail',
    'MODEL: let me look',
    'TOOL: run_command',
    'TOOL: write_file',
    'MODEL: it was the locale',
    'USER: thanks',
  ]);
  // The list for a longer file starts with the list for a shorter one: the cursor counts across turns.
  const more = `${text}\n${jsonl(planner(8, [], 'you are welcome'))}`;
  assert.deepEqual(antigravityMessages(more).slice(0, 6), antigravityMessages(text));
  assert.equal(antigravityMessages(`${text}\n{torn`).length, 6, 'a torn line is skipped');
});

// Gemini review F5: the turn's last model text, which a relay's report opens with `STATUS: RELAY`.
test('antigravityTurn: lastText is the content of the last PLANNER_RESPONSE that says anything', () => {
  const t = antigravityTurn(jsonl(userInput(0, 'go'), planner(1, [runCall('ls')], 'first'), generic(2, ran(0)),
    planner(3, [], 'STATUS: RELAY\nhandoff'), planner(4, [runCall('ls')])), 'linux');
  assert.equal(t.lastText, 'STATUS: RELAY\nhandoff');
  assert.equal(antigravityTurn(jsonl(userInput(0, 'go')), 'linux').lastText, '');
});

// The relay exemption is keyed on SubagentStop, an event agy never sends: an agy child ends on a
// plain Stop with the parent's keys. So a `STATUS: RELAY` reply is still judged on agy, main or child.
// Pinned so a change to that is a decision, not an accident (Gemini review F5, reported as open).
test('agy done gate: a STATUS: RELAY reply is still judged, main session or child', () => {
  for (const extra of [{}, { conversationId: 'child', lastUserInput: '' }]) {
    const p = agyProject();
    try {
      const r = p.stop(editTurn(planner(3, [], 'STATUS: RELAY\nhanded off')), extra);
      assert.equal(r.rc, 0, r.err);
      assert.equal(JSON.parse(r.out).decision, 'continue', JSON.stringify(extra));
    } finally { p.cleanup(); }
  }
});
