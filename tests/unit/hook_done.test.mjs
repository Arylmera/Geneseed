// The done gate (#289, `js/hosts/hooks-done.mjs`): Verify Before Asserting at Stop.
//
// Asserted in BOTH directions, because a gate that never blocks passes every "allows" row and
// a gate that always blocks passes every "blocks" row. The decision is driven over transcript
// TEXT here (each row writes its expected answer out); the wiring is driven through the real
// hook binary as a child process, where the one property that matters most is visible: an
// allow prints NOTHING on stdout, and a block prints exactly one JSON verdict with exit 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { doneDecide, doneReasons, groupPasses, nextBlock, projectDir, runLine, runsUnpiped, weakenedIn } from '../../js/hosts/hooks-done.mjs';
import { doneLine, inferDoneChecks, parseDoneList } from '../../js/hosts/done-checks.mjs';
import { isTestPath, tailReader, weakenedBy } from '../../js/hosts/hooks-prims.mjs';
import { readTail } from '../../js/lib/fs.mjs';
import { homeOverrides, makeSandbox } from '../helpers/sandbox.mjs';
import { spawnHook } from '../helpers/hook_run.mjs';

const R = path.resolve('/proj');
const CHECKS = ['npm run lint', 'node --test'];

// One transcript line per call, in Claude Code's JSONL shape.
const prompt = (text = 'go') => ({ type: 'user', message: { role: 'user', content: text } });
let n = 0;
function call(name, input, isError = false) {
  n += 1;
  const id = `t${n}`;
  return [
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }] } },
  ];
}
const edit = (p = path.join(R, 'a.js'), err = false) => call('Edit', { file_path: p }, err);
const bash = (command, err = false) => call('Bash', { command }, err);
const jsonl = (...rows) => rows.flat().map((o) => JSON.stringify(o)).join('\n');

test('doneDecide: which checks are still owed when the turn ends', () => {
  // Each row: the turn, then the checks it still owes.
  const rows = [
    ['no edit in the turn owes nothing', [prompt(), bash('ls')], []],
    ['an edit with no proof owes every check', [prompt(), edit()], CHECKS],
    ['both checks passing after the edit owe nothing',
      [prompt(), edit(), bash('npm run lint'), bash('node --test "tests/**"')], []],
    ['a check run BEFORE the edit does not count',
      [prompt(), bash('npm run lint && node --test'), edit()], CHECKS],
    ['a failed check (is_error) does not count',
      [prompt(), edit(), bash('npm run lint', true), bash('node --test')], ['npm run lint']],
    ['a piped check does not count: a pipe exits with its last stage',
      [prompt(), edit(), bash('npm run lint | tail -5'), bash('node --test')], ['npm run lint']],
    // `||` is not a pipe, but it masks the exit code: `|| true` exits 0 on a red lint.
    ['a check masked by `|| true` does not count',
      [prompt(), edit(), bash('npm run lint || true; node --test')], ['npm run lint']],
    ['a denied edit changed nothing', [prompt(), edit(undefined, true)], []],
    ['an edit outside the project root is not this project\'s', [prompt(), edit(path.resolve('/elsewhere/x.js'))], []],
    ['a relative edit path resolves against the project', [prompt(), call('Write', { file_path: 'src/b.js' })], CHECKS],
    ['the previous turn\'s edit is not this turn\'s',
      [prompt('one'), edit(), prompt('two'), bash('ls')], []],
    ['a tool_result line does not open a turn',
      [prompt(), edit(), bash('ls'), bash('npm run lint')], ['node --test']],
  ];
  for (const [what, turn, owed] of rows) {
    assert.deepEqual(doneDecide(jsonl(...turn), CHECKS, R), owed, what);
  }
});

test('doneDecide: a call with no result yet is not a pass', () => {
  const [use] = bash('npm run lint');
  assert.deepEqual(doneDecide(jsonl(prompt(), edit(), use, bash('node --test')), CHECKS, R),
    ['npm run lint']);
});

// A `run_in_background` Bash call as Claude Code records it: the result comes at once, not an
// error, with `toolUseResult.backgroundTaskId` set. The completion is a later notification,
// written as a `queued_command` attachment AND as a user line holding the same text.
function bgBash(command) {
  const [use, result] = bash(command);
  use.message.content[0].input.run_in_background = true;
  return [use, { ...result, toolUseResult: { backgroundTaskId: 'b1' } }];
}
// A `run_in_background` call the host refused: its input asks for the background, its result is an error.
function deniedBg(command) {
  const [use, result] = bash(command, true);
  use.message.content[0].input.run_in_background = true;
  return [use, result];
}
const lastId = () => `t${n}`;
const noteText = (id, status, summary) => `<task-notification>\n<task-id>b1</task-id>\n`
  + `<tool-use-id>${id}</tool-use-id>\n<output-file>x.output</output-file>\n<status>${status}</status>\n`
  + `<summary>${summary}</summary>\n</task-notification>`;
const noteAttachment = (id, status, summary) => ({ type: 'attachment',
  attachment: { type: 'queued_command', prompt: noteText(id, status, summary), commandMode: 'task-notification' } });
const noteUserLine = (id, status, summary) => ({ type: 'user',
  message: { role: 'user', content: noteText(id, status, summary) } });
// The same notification as Claude Code writes it into a SUB-AGENT's transcript (2.1.292 to 2.1.328,
// 615 such lines here, 2026-11): a user line, `isMeta`, `origin.kind: "task-notification"`, its text
// opening on this preamble — and on several versions no `queued_command` copy beside it.
const HOST_PREAMBLE = '[SYSTEM NOTIFICATION - NOT USER INPUT]\n'
  + 'This is an automated background-task event, NOT a message from the user.\n\n';
const notePreambleLine = (id, status, summary, { preamble = HOST_PREAMBLE, origin = true, meta = true } = {}) => ({
  type: 'user', ...(meta ? { isMeta: true } : {}),
  ...(origin ? { origin: { kind: 'task-notification', producer: 'session-task' } } : {}),
  message: { role: 'user', content: preamble + noteText(id, status, summary) } });

// F6 (review 2026-12-18): the one bounce ended unproven in 18 of 21 cases, because the block said
// only THAT a check was owed. `doneReasons` names WHY each owed check did not count, read from the
// same turn: the LAST call after the edit that runs one of its forms decides (a later attempt
// replaces an earlier one), and with none there, a run before that edit is `stale`, else `never`.
// Only a form at a segment start counts as an attempt, so `echo "npm run lint"` is `never`.
test('doneReasons: why each owed check did not count', () => {
  const G = { label: 'mvn test', forms: ['mvn test', 'mvn install'], refuse: /-DskipTests/ };
  const rows = [
    ['no call at all is never', [prompt(), edit()], ['npm run lint'], { 'npm run lint': 'never' }],
    ['a quoted mention is no attempt', [prompt(), edit(), bash('echo "npm run lint"')], ['npm run lint'], { 'npm run lint': 'never' }],
    ['a run before the edit is stale', [prompt(), bash('npm run lint'), edit()], ['npm run lint'], { 'npm run lint': 'stale' }],
    ['`; echo EXIT=$?` masks', [prompt(), edit(), bash('npm run lint; echo EXIT=$?')], ['npm run lint'], { 'npm run lint': 'masked' }],
    ['`|| true` masks', [prompt(), edit(), bash('npm run lint || true')], ['npm run lint'], { 'npm run lint': 'masked' }],
    ['`2>&1 | tail -5` pipes', [prompt(), edit(), bash('npm run lint 2>&1 | tail -5')], ['npm run lint'], { 'npm run lint': 'piped' }],
    ['a red foreground run failed', [prompt(), edit(), bash('npm run lint', true)], ['npm run lint'], { 'npm run lint': 'failed' }],
    ['a background launch with no completion is pending', [prompt(), edit(), bgBash('npm run lint')], ['npm run lint'], { 'npm run lint': 'pending' }],
    // A launch the host refused (`is_error`) never started: no notification will come, so it is
    // `failed`, as a refused foreground run is, never `pending`.
    ['a refused background launch failed', [prompt(), edit(), deniedBg('npm run lint')], ['npm run lint'], { 'npm run lint': 'failed' }],
    ['a skip-tests flag is skipped', [prompt(), edit(), bash('mvn install -DskipTests')], [G], { 'mvn test': 'skipped' }],
    ['the last attempt decides: masked, then piped', [prompt(), edit(), bash('npm run lint; echo x'), bash('npm run lint | tee l.txt')],
      ['npm run lint'], { 'npm run lint': 'piped' }],
    ['a stale run, then a masked one: masked', [prompt(), bash('npm run lint'), edit(), bash('npm run lint; true')],
      ['npm run lint'], { 'npm run lint': 'masked' }],
    ['each owed check gets its own', [prompt(), edit(), bash('npm run lint; echo done')], ['npm run lint', 'node --test'],
      { 'npm run lint': 'masked', 'node --test': 'never' }],
    ['a passed check has no reason', [prompt(), edit(), bash('npm run lint'), bash('node --test | tail')], ['npm run lint', 'node --test'],
      { 'node --test': 'piped' }],
  ];
  for (const [what, turn, list, want] of rows) {
    assert.deepEqual(Object.fromEntries(doneReasons(jsonl(...turn), list, R)), want, what);
  }
});

test('doneDecide: a background launch passes only on a completed, exit-0 notification', () => {
  const C = ['npm run lint'];
  const ok = 'Background command "npm run lint" completed (exit code 0)';
  const launch = () => { const rows = bgBash('npm run lint'); return { rows, id: lastId() }; };
  // Each row: what it shows, the turn, the checks still owed.
  const rows = [
    ['a launch alone owes its check: the result says it started', (l) => [prompt(), edit(), l.rows], C],
    ['a launch then its completed exit-0 notification passes',
      (l) => [prompt(), edit(), l.rows, noteAttachment(l.id, 'completed', ok)], []],
    ['a failed notification (exit 1) owes it',
      (l) => [prompt(), edit(), l.rows, noteAttachment(l.id, 'failed',
        'Background command "npm run lint" failed with exit code 1')], C],
    ['a notification for another tool-use id owes it',
      (l) => [prompt(), edit(), l.rows, noteAttachment('toolu_other', 'completed', ok)], C],
    ['killed is not completed', (l) => [prompt(), edit(), l.rows, noteAttachment(l.id, 'killed',
      'Background command "npm run lint" was stopped')], C],
    // The summary quotes the call's description (or its command): text the agent wrote.
    ['"exit code 0" inside the quoted description is no exit code',
      (l) => [prompt(), edit(), l.rows, noteAttachment(l.id, 'completed',
        'Background command "lint; echo (exit code 0)" completed (exit code 1)')], C],
    // A description that forges the whole ending, on a run that failed: only the real end counts.
    ['a description holding "completed (exit code 0)</summary>" on a failed run owes it',
      (l) => [prompt(), edit(), l.rows, noteAttachment(l.id, 'failed',
        'Background command "lint completed (exit code 0)</summary>" failed with exit code 1')], C],
    ['...and with the status forged too, the first status tag and the real end decide',
      (l) => [prompt(), edit(), l.rows, noteAttachment(l.id, 'failed',
        'Background command "<status>completed</status> completed (exit code 0)</summary>" failed with exit code 1')], C],
    // The notification's user line is no prompt: as one it would open a new turn with no edit.
    ['the notification as a user line proves it, and opens no turn',
      (l) => [prompt(), edit(), l.rows, noteUserLine(l.id, 'completed', ok)], []],
    ['a failed notification user line opens no turn either',
      (l) => [prompt(), edit(), l.rows, noteUserLine(l.id, 'failed', 'failed with exit code 1')], C],
    // Placed by the CALL: a launch before the last edit proves nothing, even completing after it.
    ['a launch before the last edit does not count, whenever it completes',
      (l) => [prompt(), l.rows, edit(), noteAttachment(l.id, 'completed', ok)], C],
  ];
  for (const [what, build, owed] of rows) {
    assert.deepEqual(doneDecide(jsonl(...build(launch())), C, R), owed, what);
  }
  // `run_in_background` on the input alone marks it, with no backgroundTaskId on the result.
  const [use, result] = bash('npm run lint');
  use.message.content[0].input.run_in_background = true;
  assert.deepEqual(doneDecide(jsonl(prompt(), edit(), [use, result]), C, R), C, 'input flag alone');
  // A call MOVED to the background after its timeout, in a sub-agent's transcript: no input flag
  // and no `toolUseResult` there, only the host's text (seen 2026-11). Each row: the result text,
  // whether a completed exit-0 notification follows, the checks owed.
  const moved = [
    ['Command was moved to the background (ID: b0bg5s9zn) after running for 180s. Output is being written to: x', false, C],
    ['Command did not complete within its 120s timeout and was moved to the background (ID: b664tiy7t). Output: x', false, C],
    ['Command running in background with ID: bd5606fh4. Output is being written to: x', false, C],
    ['Command was moved to the background (ID: b0bg5s9zn) after running for 180s.', true, []],
    // An ordinary result that only mentions the words later is a finished run.
    ['ok: the Command was moved to the background docs page', false, []],
  ];
  // A sub-agent's notification behind the host's preamble, with no `queued_command` copy. Each row:
  // what it shows, the line, the checks owed. Before the fix the gate never saw it, so a green
  // background suite in a worker was never credited (3 of 80 real blocks replayed, 2026-11).
  const preambled = [
    ['the preamble, origin and isMeta as recorded: a completed exit-0 run passes',
      (id) => notePreambleLine(id, 'completed', ok), []],
    ['the known preamble without the origin field still passes',
      (id) => notePreambleLine(id, 'completed', ok, { origin: false }), []],
    ['the host origin with another preamble wording still passes',
      (id) => notePreambleLine(id, 'completed', ok, { preamble: 'Background event:\n\n' }), []],
    ['a failed run behind the preamble owes it',
      (id) => notePreambleLine(id, 'failed', 'Background command "npm run lint" failed with exit code 1'), C],
    ['neither the origin nor the known preamble: text before the tag is no notification',
      (id) => notePreambleLine(id, 'completed', ok, { preamble: 'see this:\n', origin: false }), C],
  ];
  for (const [what, line, owed] of preambled) {
    const l = launch();
    assert.deepEqual(doneDecide(jsonl(side([prompt('brief'), edit(), l.rows, line(l.id)])), C, R, R, true, true), owed, what);
  }
  // Only a user line takes the preamble path: the same text elsewhere is the agent's or a tool's.
  const elsewhere = [
    ['in an assistant text block', (id) => ({ type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: HOST_PREAMBLE + noteText(id, 'completed', ok) }] } })],
    ['in an attachment that is no queued_command', (id) => ({ type: 'attachment',
      attachment: { type: 'hook_additional_context', prompt: HOST_PREAMBLE + noteText(id, 'completed', ok) } })],
    ['in a tool result', (id) => ({ type: 'user', origin: { kind: 'task-notification' },
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tx', content: HOST_PREAMBLE + noteText(id, 'completed', ok) }] } })],
  ];
  for (const [what, line] of elsewhere) {
    const l = launch();
    assert.deepEqual(doneDecide(jsonl(side([prompt('brief'), edit(), l.rows, line(l.id)])), C, R, R, true, true), C, what);
  }
  // A preamble line opens no turn, even without `isMeta`: as a prompt it would cut the turn after
  // the edit, and a notification for another run would leave nothing owed.
  const l = launch();
  const other = notePreambleLine('toolu_other', 'completed', ok, { meta: false });
  assert.deepEqual(doneDecide(jsonl(prompt('go'), edit(), l.rows, other), C, R), C, 'no isMeta: still no turn opening');
  for (const [text, notified, owed] of moved) {
    const [u, r] = bash('npm run lint');
    const id = lastId();
    r.message.content[0].content = [{ type: 'text', text }];
    const rows = side([prompt('brief'), edit(), [u, r], ...(notified ? [noteAttachment(id, 'completed', ok)] : [])]);
    assert.deepEqual(doneDecide(jsonl(rows), C, R, R, true, true), owed, text);
  }
});

test('runsUnpiped: the segment rule, written out', () => {
  const rows = [
    ['npm test', 'npm test', true],
    ['npm test 2>&1', 'npm test', true],
    ['npm test > out.log 2>&1', 'npm test', true],        // a redirect keeps the exit code: quiet proofs count
    ['npm test | tail', 'npm test', false],
    ['npm test |tail', 'npm test', false],
    ['npm test && echo ok | cat', 'npm test', true],      // the pipe is in the NEXT segment
    ['npm test | tail; npm test', 'npm test', true],        // one unpiped run is enough
    // A masked exit code is not a run: each of these exits 0 on a red suite.
    ['npm test || true', 'npm test', false],
    ['npm test || exit 1', 'npm test', false],              // any `||`, even an honest one
    ['npm test; true', 'npm test', false],
    ['npm test ;true', 'npm test', false],
    ['npm test; :', 'npm test', false],
    ['npm test; exit 0', 'npm test', false],
    ['npm test; exit', 'npm test', false],
    ['npm test\ntrue', 'npm test', false],
    ['npm test && echo ok; true', 'npm test', false],       // the mask ends the whole line
    // `echo` and `printf` always succeed too, and reporting the code this way is common.
    ['npm test; echo "exit: $?"', 'npm test', false],
    ['npm test 2>&1; echo done', 'npm test', false],
    ['npm test\nprintf ok', 'npm test', false],
    // Backgrounded, the check's status is never the line's. `2>&1` is no background.
    ['npm test &', 'npm test', false],
    // After `||` the check may never run.
    ['true || npm test', 'npm test', false],
    // ...but `&&` masks nothing, and a real next command is not a mask.
    ['npm test && echo ok', 'npm test', true],
    ['npm test; npm run lint', 'npm test', true],
    ['npm test; npm run lint', 'npm run lint', true],
    ['npm test; exit $LASTEXITCODE', 'npm test', true],     // passes the code on
    ['npm test; truecolor', 'npm test', true],              // a longer word is not `true`
    ['cd web &&  npm   test', 'npm test', true],              // whitespace collapsed
    ['npm run build', 'npm test', false],
    // A whole command only: at a segment start, ended by whitespace, a separator or the end.
    ['npm run lint:fix', 'npm run lint', false],             // a longer command is not the check
    ['npm testing', 'npm test', false],
    ['git commit -m "ran npm test"', 'npm test', false],    // a mention in a message
    ['git commit -m "x; npm test"', 'npm test', false],     // a separator inside quotes is text
    ['echo npm test', 'npm test', false],                   // an argument, not a command
    ['echo "a\\"; npm test"', 'npm test', false],           // an escaped quote keeps the string open
    ['npm test -- --watch=false', 'npm test', true],        // arguments are allowed
    ['cd x && npm test', 'npm test', true],
    ['cd x; npm test', 'npm test', true],
    ['cd x\nnpm test', 'npm test', true],
    ['npm test&& echo ok', 'npm test', true],
  ];
  for (const [cmd, line, want] of rows) assert.equal(runsUnpiped(cmd, line), want, cmd);
});

// ---- through the real hook binary ------------------------------------------------------

/** A git project with a done list, an install root, and a Stop payload runner. */
function project({
  checks = 'npm run lint\n', transcriptRows = [], host = null, active = false, extra = [],
  files = {}, llm = null, llmExit = 0, sessions = ['s'],
} = {}) {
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
  const transcript = path.join(sb.path, 't.jsonl');
  fs.writeFileSync(transcript, jsonl(...transcriptRows.map((r) => (typeof r === 'function' ? r(proj) : r))));
  // One Stop per entry of `sessions`, in order, in the same install; `null` sends no session id.
  const payloadOf = (sid) => {
    const id = sid === null ? {} : { session_id: sid };
    return host === 'bob' ? { event: 'Stop', ...id }
      : { hook_event_name: 'Stop', ...id, cwd: proj, transcript_path: transcript, stop_hook_active: active };
  };
  const env = { ...process.env, ...homeOverrides(path.join(sb.path, 'home')) };
  delete env.GENESEED_LLM;
  delete env.GENESEED_LEARN_CHILD;
  if (llm) {
    // A model CLI that answers NOTHING — the learn path that used to print its answer on stdout.
    const stub = path.join(sb.path, 'llm.mjs');
    fs.writeFileSync(stub, `process.stdout.write(${JSON.stringify(llm)}); process.exitCode = ${llmExit};\n`);
    // `node` from PATH: `$GENESEED_LLM` is split on whitespace, and execPath may hold a space.
    env.GENESEED_LLM = `node ${stub}`;
  }
  try {
    const argv = ['learn', '--memory', path.join(install, 'memory'), ...(host ? ['--host', host] : []),
      ...extra];
    const runs = sessions.map((sid) => spawnHook(argv, JSON.stringify(payloadOf(sid)), { cwd: proj, env }))
      .map((p) => ({ rc: p.status, out: p.stdout, err: p.stderr }));
    let ledger = '';
    try { ledger = fs.readFileSync(path.join(install, 'notebook', 'gates.jsonl'), 'utf8'); } catch { /* none */ }
    return { ...runs[0], ledger, runs };
  } finally {
    sb.cleanup();
  }
}
const editIn = (proj) => edit(path.join(proj, 'a.js'));

test('learn on Stop: a turn that edited without its proof is blocked, once', () => {
  const r = project({ transcriptRows: [prompt(), editIn] });
  assert.equal(r.rc, 0, r.err);
  const verdict = JSON.parse(r.out);
  assert.equal(verdict.decision, 'block');
  assert.match(verdict.reason, /Verify Before Asserting/);
  // F6: each owed check carries why it did not count; this one never ran.
  assert.match(verdict.reason, /have not passed since the last edit: npm run lint \(never ran\)\. /);
  assert.match(r.ledger, /"verb":"done-gate","rule":"law-3"/);
  // The ledger line carries the reason class, never the label (F6).
  assert.deepEqual(JSON.parse(r.ledger.trim().split('\n').at(-1)).why, ['never'], r.ledger);
  // The line names the session the Stop ended (the payload's `session_id`, here `s`).
  assert.equal(JSON.parse(r.ledger.trim().split('\n').at(-1)).session, 's', r.ledger);

  // The bounce names the owed checks as one command line, ready for one shell call.
  assert.match(verdict.reason, /Run them in one call, unpiped: `npm run lint` \(the whole line may run in the background; it counts once it completes with exit 0\), or say plainly that they were not run and why\. This is the turn's one reminder: a later stop ends it\.$/);

  // The same turn after one block: the cap lets it end, tells the user what is unproven, and
  // leaves a trace. The advisory is the one JSON document on stdout, never a block.
  const again = project({ transcriptRows: [prompt(), editIn], active: true });
  assert.equal(again.rc, 0);
  assert.deepEqual(JSON.parse(again.out), { systemMessage: 'Geneseed done gate (advisory) — this turn ends with these '
    + 'checks from .geneseed/done-checks.txt unproven since the last edit: npm run lint (never ran).' });
  assert.match(again.err, /cap reached/);
  assert.match(again.ledger, /"verb":"done-gate-cap","rule":"law-3"/);
});

test('learn on Stop: every allow path prints nothing on stdout', () => {
  const rows = [
    ['the proof passed after the edit', { transcriptRows: [prompt(), editIn, bash('npm run lint')] }],
    ['no done list: the gate is off', { checks: null, transcriptRows: [prompt(), editIn] }],
    ['an empty done list: the gate is off', { checks: '# nothing yet\n', transcriptRows: [prompt(), editIn] }],
    ['no edit this turn', { transcriptRows: [prompt(), bash('ls')] }],
  ];
  for (const [what, opts] of rows) {
    const r = project(opts);
    assert.equal(r.rc, 0, `${what}: ${r.err}`);
    assert.equal(r.out, '', `${what}: stdout must stay empty, got ${JSON.stringify(r.out)}`);
    assert.equal(r.ledger, '', `${what}: an allow records nothing`);
  }
});

// `--no-done-gate` (user decision 2026-10-18): the install switched Law III's gate off. The same
// unproven turn that blocks above ends silently, with nothing in the ledger — and Bob's
// "not judged" line goes quiet, while learn's own I2 line still runs (learning is not skipped).
test('learn --no-done-gate: the unproven turn ends, and learning still runs', () => {
  const r = project({ transcriptRows: [prompt(), editIn], extra: ['--no-done-gate'] });
  assert.equal(r.rc, 0, r.err);
  assert.equal(r.out, '', 'a disarmed done gate printed a verdict');
  assert.equal(r.ledger, '', 'a disarmed done gate recorded an ask');
  const bob = project({ host: 'bob', extra: ['--no-done-gate'] });
  assert.equal(bob.rc, 0);
  assert.equal(bob.err.includes('[done-gate]'), false, bob.err);
  assert.match(bob.err, /no transcript available \(bob\)/);
});

test('learn on Stop, Bob: not judged, and says so on stderr only', () => {
  const r = project({ host: 'bob' });
  assert.equal(r.rc, 0);
  assert.equal(r.out, '');
  assert.match(r.err, /\[done-gate\] no transcript \(bob\) — turn not judged\./);
  // Without a done list, Bob's Stop is exactly what it was: learn's own I2 line and nothing else.
  const off = project({ host: 'bob', checks: null });
  assert.equal(off.err.includes('[done-gate]'), false);
  assert.match(off.err, /no transcript available \(bob\)/);
});

test('rule-gate: the done list protects itself, its neighbours do not', () => {
  const sb = makeSandbox();
  try {
    const proj = path.join(sb.path, 'proj');
    fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    const write = (rel) => spawnHook(['rule-gate'],
      JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Write',
        tool_input: { file_path: path.join(proj, rel), content: 'npm test\n' } }),
      { cwd: proj, env: { ...process.env, ...homeOverrides(path.join(sb.path, 'home')) } });
    const guarded = write('.geneseed/done-checks.txt');
    assert.equal(guarded.status, 0, guarded.stderr);
    const dec = JSON.parse(guarded.stdout).hookSpecificOutput;
    assert.equal(dec.permissionDecision, 'ask');
    assert.match(dec.permissionDecisionReason, /^This edit changes \.geneseed\/done-checks\.txt.*, which lists the checks that must pass[\s\S]*\(External Gate\)/);
    const free = write('.geneseed/notes.txt');
    assert.equal(free.status, 0);
    assert.equal(free.stdout, '', 'a neighbour of the done list must pass untouched');
  } finally { sb.cleanup(); }
});

// READ FROM THE END (constant-cost Stop). `readTail` is the byte window, `tailReader` the
// growing loop both Stop readers share. Small windows over small files stand in for the 2 MB
// window over a 50 MB transcript: the loop is the same, only `bytes` differs.
test('readTail: the window, its partial first line, and the decoding readText would do', () => {
  const sb = makeSandbox();
  try {
    const f = path.join(sb.path, 't.txt');
    const tailOf = (content, bytes) => { fs.writeFileSync(f, content); return readTail(f, bytes); };
    // Each row: the file, the window, then the text and start offset expected.
    const rows = [
      ['a file shorter than the window is read whole', 'one\ntwo\n', 100, 'one\ntwo\n', 0],
      ['a window cut mid-line drops the partial line', 'aaaa\nbbbb\ncc\n', 7, 'cc\n', 6],
      ['a window that starts exactly on a line keeps it', 'aaaa\nbbbb\n', 5, 'bbbb\n', 5],
      ['a window with no line end keeps nothing', 'aaaaaaaa', 4, '', 4],
      ['CRLF normalises like readText', 'a\r\nb\r\n', 100, 'a\nb\n', 0],
      ['a window split between \r and \n leaves only an empty line', 'aa\r\nbb\r\n', 5, '\nbb\n', 3],
      // 'é' is two bytes (0xC3 0xA9); a 5-byte window over the 7-byte file starts on its second byte.
      ['a multibyte character split by the window falls in the dropped part', 'xé\nyz\n', 5, 'yz\n', 2],
    ];
    for (const [what, content, bytes, text, start] of rows) {
      assert.deepEqual(tailOf(content, bytes), { text, start }, what);
    }
    assert.throws(() => readTail(path.join(sb.path, 'missing.jsonl'), 10), /ENOENT/);
    assert.throws(() => readTail(sb.path, 10), /EISDIR/, 'a directory must throw, never read as empty');
  } finally { sb.cleanup(); }
});

/** A transcript file: `head` rows, then filler lines worth `pad` bytes, then `tail` rows. */
function bigTranscript(dir, { head = [], pad = 0, tail = [] }) {
  const f = path.join(dir, 't.jsonl');
  const filler = JSON.stringify({ type: 'assistant', message: { role: 'assistant',
    content: [{ type: 'text', text: 'x'.repeat(1000) }] } });
  const lines = Math.ceil(pad / (filler.length + 1));
  fs.writeFileSync(f, `${[jsonl(...head), ...Array(lines).fill(filler), jsonl(...tail)]
    .filter(Boolean).join('\n')}\n`);
  return f;
}

test('tailReader: a small last turn is judged from the first window alone', () => {
  const sb = makeSandbox();
  try {
    const f = bigTranscript(sb.path, { head: [prompt('old'), edit()], pad: 200_000,
      tail: [prompt(), edit(), bash('npm run lint')] });
    const windows = [];
    const owed = tailReader(4096)(f, (text, whole) => {
      windows.push({ length: text.length, whole });
      return doneDecide(text, CHECKS, R, R, whole);
    });
    assert.deepEqual(owed, ['node --test']);
    assert.equal(windows.length, 1, 'read more than one window for a small turn');
    assert.ok(windows[0].length <= 4096 && !windows[0].whole, JSON.stringify(windows));
  } finally { sb.cleanup(); }
});

test('tailReader: a turn longer than the window still owes its checks', () => {
  // The edit sits 200 KB before the end; a judgement on the 4 KB tail would see no edit and allow.
  const sb = makeSandbox();
  try {
    const f = bigTranscript(sb.path, { head: [prompt(), edit()], pad: 200_000, tail: [bash('ls')] });
    const wholeFile = fs.readFileSync(f, 'utf8');
    assert.deepEqual(doneDecide(wholeFile, CHECKS, R), CHECKS, 'the fixture must owe both checks');
    assert.equal(doneDecide(wholeFile.slice(-4000), CHECKS, R, R, false), null,
      'a tail without a prompt must ask for more, not judge');
    assert.deepEqual(tailReader(4096)(f, (text, whole) => doneDecide(text, CHECKS, R, R, whole)),
      CHECKS);
  } finally { sb.cleanup(); }
});

test('learn on Stop: a turn longer than the 2 MB window is still blocked', () => {
  const pad = { type: 'assistant', message: { role: 'assistant',
    content: [{ type: 'text', text: 'y'.repeat(100_000) }] } };
  const r = project({ transcriptRows: [prompt(), editIn, ...Array(25).fill(pad), bash('ls')] });
  assert.equal(r.rc, 0, r.err);
  assert.equal(JSON.parse(r.out).decision, 'block');
});

// One Stop reads the transcript once: `cmdLearn` hands the same reader to the done gate and to
// `readNotes`, so the second caller must get the first one's window back, not a fresh read.
// Proven by changing the file between the two calls: a re-read would see the new line.
test('tailReader: one reader reads each window once, so two callers share it', () => {
  const sb = makeSandbox();
  try {
    const f = path.join(sb.path, 't.jsonl');
    fs.writeFileSync(f, `${jsonl(prompt('first'))}\n`);
    const read = tailReader(4096);
    const seenByGate = read(f, (text) => text);
    fs.appendFileSync(f, `${jsonl(prompt('appended after the gate read'))}\n`);
    assert.equal(read(f, (text) => text), seenByGate, 'the second caller re-read the file');
    assert.match(tailReader(4096)(f, (text) => text), /appended/, 'a new reader must see the append');
  } finally { sb.cleanup(); }
});

// ---- inferred checks (user decision 2026-10-29: the harness maintains the proof) ----------
// With no `.geneseed/done-checks.txt`, the root manifests imply the checks, each a GROUP of
// accepted forms. An inferred check never blocks: it is advisory (a `systemMessage`).

/** `inferDoneChecks` / `doneLine` over a throwaway root holding `files`. */
function inferIn(files) {
  const sb = makeSandbox();
  try {
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(sb.path, rel)), { recursive: true });
      fs.writeFileSync(path.join(sb.path, rel), text);
    }
    const { sources, checks } = inferDoneChecks(sb.path);
    return { sources, labels: checks.map((c) => c.label), checks, line: doneLine(sb.path) };
  } finally { sb.cleanup(); }
}
const pkg = (scripts) => JSON.stringify({ scripts });

test('inferDoneChecks: which checks each root manifest implies', () => {
  // Each row: the root's files, then the sources and the check labels expected, in order.
  const rows = [
    ['no manifest implies nothing', { 'README.md': '# x\n' }, [], []],
    ['package.json: test, lint and typecheck, in that order, npm without a lockfile',
      { 'package.json': pkg({ typecheck: 'tsc', lint: 'eslint .', test: 'node --test', build: 'vite' }) },
      ['package.json'], ['npm test', 'npm run lint', 'npm run typecheck']],
    ['npm\'s default test script fails by design: it is no check',
      { 'package.json': pkg({ test: 'echo "Error: no test specified" && exit 1', lint: 'eslint .' }) },
      ['package.json'], ['npm run lint']],
    ['a package.json with no usable script implies nothing', { 'package.json': pkg({ build: 'vite' }) }, [], []],
    ['an unparseable package.json implies nothing', { 'package.json': '{oops' }, [], []],
    ['pnpm-lock.yaml names pnpm', { 'package.json': pkg({ test: 'vitest' }), 'pnpm-lock.yaml': '' },
      ['package.json'], ['pnpm test']],
    ['yarn.lock names yarn', { 'package.json': pkg({ lint: 'eslint' }), 'yarn.lock': '' },
      ['package.json'], ['yarn lint']],
    ['bun.lockb names bun, and only `bun run` runs the script', { 'package.json': pkg({ test: 'x' }), 'bun.lockb': '' },
      ['package.json'], ['bun run test']],
    ['pom.xml', { 'pom.xml': '<project/>' }, ['pom.xml'], ['mvn test']],
    ['build.gradle', { 'build.gradle': '' }, ['build.gradle'], ['gradle test']],
    ['build.gradle.kts', { 'build.gradle.kts': '' }, ['build.gradle.kts'], ['gradle test']],
    // pytest only where it shows: a unittest-only or test-less repo could never clear it.
    ['a bare pyproject.toml implies nothing', { 'pyproject.toml': '[project]\nname = "x"\n' }, [], []],
    ['pyproject.toml with [tool.pytest.ini_options]',
      { 'pyproject.toml': '[tool.pytest.ini_options]\naddopts = "-q"\n' }, ['pyproject.toml'], ['pytest']],
    ['pyproject.toml beside pytest.ini', { 'pyproject.toml': '', 'pytest.ini': '' }, ['pyproject.toml'], ['pytest']],
    ['pyproject.toml beside conftest.py', { 'pyproject.toml': '', 'conftest.py': '' }, ['pyproject.toml'], ['pytest']],
    ['pyproject.toml beside a tests/ dir', { 'pyproject.toml': '', 'tests/test_a.py': '' }, ['pyproject.toml'], ['pytest']],
    ['Cargo.toml', { 'Cargo.toml': '' }, ['Cargo.toml'], ['cargo test']],
    ['go.mod', { 'go.mod': '' }, ['go.mod'], ['go test']],
    ['several manifests: each one infers', { 'package.json': pkg({ lint: 'eslint' }), 'go.mod': '' },
      ['package.json', 'go.mod'], ['npm run lint', 'go test']],
  ];
  for (const [what, files, sources, labels] of rows) {
    const got = inferIn(files);
    assert.deepEqual(got.sources, sources, `${what}: sources`);
    assert.deepEqual(got.labels, labels, `${what}: labels`);
  }
});

test('doneLine: the SessionStart line, for each source', () => {
  const rows = [
    [{ 'package.json': pkg({ test: 'x', lint: 'y' }) },
      'Done gate: inferred from package.json — npm test, npm run lint (advisory)'],
    [{ 'README.md': '' }, 'Done gate: no checks could be inferred'],
  ];
  for (const [files, line] of rows) assert.equal(inferIn(files).line, line);
  const sb = makeSandbox();
  try {
    fs.writeFileSync(path.join(sb.path, 'package.json'), pkg({ test: 'x' }));
    fs.mkdirSync(path.join(sb.path, '.geneseed'));
    fs.writeFileSync(path.join(sb.path, '.geneseed', 'done-checks.txt'), 'make check\n');
    // The file wins over the manifest, and blocks.
    assert.equal(doneLine(sb.path), 'Done gate: from .geneseed/done-checks.txt — make check (blocking)');
    fs.writeFileSync(path.join(sb.path, '.geneseed', 'done-checks.txt'), '# opted out\n');
    assert.equal(doneLine(sb.path), 'Done gate: off — .geneseed/done-checks.txt lists no checks');
  } finally { sb.cleanup(); }
});

// A `[glob …]` line opens a section: an edit whose path (relative to the git root) matches one of
// its globs owes the checks under it INSTEAD of the ones above every section, and an empty section
// owes nothing. The first section that matches wins. `**` crosses folders, `*` stays in one, and a
// glob is anchored at the root, so `*.md` is a root file only.
test('parseDoneList: the default checks, then each section, in file order', () => {
  const rows = [
    ['plain lines are the defaults', 'npm run lint\n# a note\n\nnode --test\n',
      { checks: ['npm run lint', 'node --test'], sections: [] }],
    ['a header opens a section; an empty one owes nothing', 'make\n[docs/** *.md]\nmake docs\n[notebook/**]\n',
      { checks: ['make'], sections: [{ globs: ['docs/**', '*.md'], checks: ['make docs'] }, { globs: ['notebook/**'], checks: [] }] }],
    ['spaces fold and CRLF splits', '  npm   test \r\n[ docs/** ]\r\nmake  docs\r\n',
      { checks: ['npm test'], sections: [{ globs: ['docs/**'], checks: ['make docs'] }] }],
  ];
  for (const [what, text, parsed] of rows) assert.deepEqual(parseDoneList(text), parsed, what);
});

test('doneDecide: a section scopes what an edit owes', () => {
  const LIST = { checks: ['npm run lint', 'node --test'],
    sections: [{ globs: ['docs/**', '*.md'], checks: ['make docs'] }, { globs: ['notebook/**'], checks: [] }] };
  const at = (rel) => edit(path.join(R, ...rel.split('/')));
  const rows = [
    ['an edit in an empty section owes nothing', [prompt(), at('notebook/n.md')], []],
    ['an edit in a section owes its checks, not the defaults', [prompt(), at('docs/a/b.md')], ['make docs']],
    ['a root glob matches a root file', [prompt(), at('README.md')], ['make docs']],
    ['a root glob does not match deeper: the defaults', [prompt(), at('src/README.md')], ['npm run lint', 'node --test']],
    ['an edit in no section owes the defaults', [prompt(), at('js/a.js')], ['npm run lint', 'node --test']],
    ['edits on both sides owe both, defaults first', [prompt(), at('docs/a.md'), at('js/a.js')],
      ['npm run lint', 'node --test', 'make docs']],
    ['a check is owed only after the last edit that owes it',
      [prompt(), at('js/a.js'), bash('npm run lint'), bash('node --test'), at('docs/a.md')], ['make docs']],
    ['an edit in an empty section re-arms nothing',
      [prompt(), at('js/a.js'), bash('npm run lint'), bash('node --test'), at('notebook/n.md')], []],
    ['a section check passes like any other', [prompt(), at('docs/a.md'), bash('make docs')], []],
  ];
  for (const [what, turn, owed] of rows) assert.deepEqual(doneDecide(jsonl(...turn), LIST, R), owed, what);
  // A plain list is the list with no sections: every edit owes all of it, as before.
  assert.deepEqual(doneDecide(jsonl(prompt(), at('notebook/n.md')), CHECKS, R), CHECKS, 'no sections');
});

test('doneLine: a listed file names its sections after the defaults', () => {
  const sb = makeSandbox();
  try {
    fs.mkdirSync(path.join(sb.path, '.geneseed'));
    const list = path.join(sb.path, '.geneseed', 'done-checks.txt');
    fs.writeFileSync(list, 'make check\n[docs/** *.md]\nmake docs\n[notebook/**]\n');
    assert.equal(doneLine(sb.path), 'Done gate: from .geneseed/done-checks.txt — make check (blocking); '
      + 'docs/** *.md owes: make docs; notebook/** owes nothing');
    // Sections with no check anywhere: nothing can block, so the gate is off, as for an empty list.
    fs.writeFileSync(list, '[notebook/**]\n');
    assert.equal(doneLine(sb.path), 'Done gate: off — .geneseed/done-checks.txt lists no checks');
    // Only a section's checks: the defaults are none, and the line says so.
    fs.writeFileSync(list, '[docs/**]\nmake docs\n');
    assert.equal(doneLine(sb.path), 'Done gate: from .geneseed/done-checks.txt — none by default (blocking); '
      + 'docs/** owes: make docs');
  } finally { sb.cleanup(); }
});

test('learn on Stop: an edit only in an empty section ends the turn, a default edit still blocks', () => {
  const checks = 'npm run lint\n[notebook/**]\n';
  const skipped = project({ checks, transcriptRows: [prompt(), (proj) => edit(path.join(proj, 'notebook', 'n.md'))] });
  assert.equal(skipped.rc, 0, skipped.err);
  assert.equal(skipped.out, '', 'a skipped edit must allow with nothing on stdout');
  assert.doesNotMatch(skipped.ledger, /done-gate/);
  const owed = project({ checks, transcriptRows: [prompt(), editIn] });
  assert.equal(JSON.parse(owed.out).decision, 'block', 'the control: a default edit blocks');
});

test('doneDecide: a group passes on any one of its forms, and owes its label', () => {
  const { checks } = inferIn({ 'package.json': pkg({ test: 'x', lint: 'y' }), 'pom.xml': '' });
  // Each row: the proof run after the edit, then the labels still owed.
  const rows = [
    ['nothing run', [], ['npm test', 'npm run lint', 'mvn test']],
    ['`npm run test` proves `npm test`', [bash('npm run test')], ['npm run lint', 'mvn test']],
    ['`npm t` proves `npm test`', [bash('npm t')], ['npm run lint', 'mvn test']],
    ['extra arguments still count', [bash('npm test -- --watch=false')], ['npm run lint', 'mvn test']],
    ['`./mvnw clean verify` proves `mvn test`', [bash('./mvnw clean verify')], ['npm test', 'npm run lint']],
    ['PowerShell spelling `.\\mvnw test`', [call('PowerShell', { command: '.\\mvnw test' })], ['npm test', 'npm run lint']],
    ['a piped form still proves nothing', [bash('npm run test | tail')], ['npm test', 'npm run lint', 'mvn test']],
    ['`npm run lint:fix` is not `npm run lint`', [bash('npm run lint:fix')], ['npm test', 'npm run lint', 'mvn test']],
    ['`mvn package` is not one of the accepted tasks', [bash('mvn package')], ['npm test', 'npm run lint', 'mvn test']],
  ];
  for (const [what, proof, owed] of rows) {
    assert.deepEqual(doneDecide(jsonl(prompt(), edit(), ...proof), checks, R), owed, what);
  }
});

test('groupPasses: a flag that skips the tests refuses the pass', () => {
  const { checks } = inferIn({ 'pom.xml': '', 'build.gradle': '', 'Cargo.toml': '' });
  const [mvn, gradle, cargo] = checks;
  // Each row: the group, the command, then whether it proves the group.
  const rows = [
    [mvn, 'mvn clean install', true],
    [mvn, 'mvn clean install -DskipTests', false],
    [mvn, './mvnw verify -Dmaven.test.skip=true', false],
    [mvn, 'mvn test -DskipTests=false', false],          // shortcut: any skipTests spelling refuses
    [mvn, 'mvn install -DskipTests; mvn test', true],      // the second segment is a clean run
    [mvn, 'mvn install -DskipTests && mvn test | tail', false],
    [mvn, 'cd core && mvn verify', true],
    [gradle, './gradlew build', true],
    [gradle, './gradlew build -x test', false],
    [gradle, 'gradle check -x=test', false],
    [gradle, 'gradle build --exclude-task :app:test', false],
    [gradle, 'gradle build -x javadoc', true],
    [cargo, 'cargo test', true],
    [cargo, 'cargo test --no-run', false],
    [cargo, 'cargo test --release', true],
  ];
  for (const [g, command, want] of rows) assert.equal(groupPasses(command, g), want, command);
});

// The match normalizes both sides (`normalizeRun`, user decision 2026-11-14): `npm --prefix
// <dir>`, `git -C <dir>` and `node --test --test-concurrency N` name where a check runs, or how
// many workers run it, not what it tests. A `<dir>` counts only when it is the judged root ITSELF
// (user ruling 2026-11-14): a sibling worktree or the main checkout never saw this tree's edits.
// Built off disk with plain files, no git: a main worktree (`.git/` dir), two linked ones (`.git`
// FILE -> `<main>/.git/worktrees/<n>`, `commondir` `../..`), a forged dir whose `.git` names wt's
// private gitdir, an unrelated repository, and a subfolder of the main one.
function worktreeFixture() {
  const sb = makeSandbox();
  const main = path.join(sb.path, 'main');
  const other = path.join(sb.path, 'other');
  fs.mkdirSync(path.join(main, 'sub'), { recursive: true });
  const linked = (name, gitdirOf = name) => {
    const priv = path.join(main, '.git', 'worktrees', gitdirOf);
    fs.mkdirSync(priv, { recursive: true });
    fs.writeFileSync(path.join(priv, 'commondir'), '../..\n');
    const dir = path.join(sb.path, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.git'), `gitdir: ${priv}\n`);
    return dir;
  };
  const wt = linked('wt');
  const sibling = linked('wt2');
  const forged = linked('forged', 'wt');
  fs.mkdirSync(path.join(other, '.git'), { recursive: true });
  return { sb, main, wt, sibling, forged, other };
}

test('groupPasses: --prefix, -C and --test-concurrency are normalized away, nothing else', () => {
  const { sb, main, wt, sibling, forged, other } = worktreeFixture();
  try {
    const SUITE = 'node --test --test-concurrency=8 --test-reporter=tap "tests/**/*.test.mjs"';
    // Each row: the check line, the command, then whether it proves the check (judged at `wt`).
    const rows = [
      // The forms seen from worktree workers, all green, all blocked before the fix.
      ['npm run lint', `npm --prefix ${wt} run lint`, true],
      ['npm run lint', `npm --prefix=${wt} run lint`, true],
      ['npm run lint', `npm --prefix "${wt}" run lint`, true],
      ['npm run lint', `npm run lint --prefix ${wt}`, true],
      ['npm run lint', 'npm --prefix . run lint', true],                     // relative, resolved at cwd
      ['git status', `git -C ${wt} status`, true],
      [SUITE, 'node --test --test-reporter=tap "tests/**/*.test.mjs"', true],
      [SUITE, 'node --test --test-concurrency=1 --test-reporter=tap "tests/**/*.test.mjs"', true],
      [SUITE, 'node --test --test-concurrency 4 --test-reporter=tap "tests/**/*.test.mjs"', true],
      ['node --test --test-reporter=tap "tests/**/*.test.mjs"', SUITE, true],  // the line is normalized too
      [SUITE, `npm --prefix ${wt} run lint && node --test --test-reporter=tap "tests/**/*.test.mjs"`, true],
      // A dir that is not the judged root itself: the run never saw this tree's edits.
      ['npm run typecheck', `npm --prefix ${main} run typecheck`, false],   // the main checkout
      ['npm run lint', `npm --prefix ${sibling} run lint`, false],           // a sibling worktree
      ['npm run lint', `npm --prefix ${forged} run lint`, false],            // a .git forged to name wt's gitdir
      ['git status', `git -C ${main} status`, false],
      ['npm run lint', `npm --prefix ${other} run lint`, false],
      ['npm run lint', `npm --prefix ${path.join(main, 'sub')} run lint`, false],
      ['npm run lint', `npm --prefix ${path.join(sb.path, 'missing')} run lint`, false],
      ['git status', `git -C ${other} status`, false],
      // Nothing else is loosened.
      ['npm run lint', `npm --prefix ${wt} run lint:fix`, false],
      ['npm run lint', `npm --prefix ${wt} run lint | tail`, false],
      ['npm run lint', `npm --prefix ${wt} run lint || true`, false],
      // After `--` a flag is an argument of the script or the tests, not npm's or node's own:
      // kept, so it must match the line as written.
      ['npm run lint -- --fix', `npm run lint -- --prefix ${wt} --fix`, false],
      ['npm run lint', `npm -- --prefix ${wt} run lint`, false],
      ['node --test -- x', 'node --test -- --test-concurrency=1 x', false],
      ['npm run lint', `npm --verbose run lint`, false],                      // any other flag stays
      ['make test', `make -C ${wt} test`, false],                             // `-C` only on git
      [SUITE, 'node --test --test-reporter=tap tests/unit/a.test.mjs', false],  // the glob changed
      [SUITE, 'node --test "tests/**/*.test.mjs"', false],                    // the reporter dropped
      [SUITE, 'node --test --test-reporter=spec "tests/**/*.test.mjs"', false],  // the reporter changed
      [SUITE, 'node --test --test-concurrency=x --test-reporter=tap "tests/**/*.test.mjs"', false],
      [SUITE, 'node --test-concurrency=8 --test-reporter=tap "tests/**/*.test.mjs"', false],  // no --test
    ];
    const same = projectDir(wt, wt);
    for (const [line, command, want] of rows) {
      assert.equal(groupPasses(command, { label: line, forms: [line] }, same), want, `${line} <- ${command}`);
    }
    // With no project to compare against (the default), no dir counts: only the concurrency goes.
    assert.equal(groupPasses(`npm --prefix ${wt} run lint`, { label: 'l', forms: ['npm run lint'] }), false);
    assert.equal(groupPasses('node --test --test-reporter=tap "t"', { label: 's', forms: ['node --test --test-concurrency=8 --test-reporter=tap "t"'] }), true);
    // A junction to the root is the root (real paths); Windows junctions need no privilege.
    const link = path.join(sb.path, 'wt-link');
    fs.symlinkSync(wt, link, 'junction');
    assert.equal(groupPasses(`npm --prefix ${link} run lint`, { label: 'l', forms: ['npm run lint'] }, same), true, 'junction');
    // Through the decision: a sub-agent's prefixed run in its worktree proves the worktree's check.
    const turn = jsonl(prompt(), edit(path.join(wt, 'a.js')), bash(`npm --prefix ${wt} run lint`));
    assert.deepEqual(doneDecide(turn, ['npm run lint'], wt, wt), []);
    const elsewhere = jsonl(prompt(), edit(path.join(wt, 'a.js')), bash(`npm --prefix ${other} run lint`));
    assert.deepEqual(doneDecide(elsewhere, ['npm run lint'], wt, wt), ['npm run lint']);
  } finally {
    sb.cleanup();
  }
});

test('learn on Stop: a pending background run spelled with --prefix is read as pending', () => {
  // `backgroundOwed` reads the same normalized match: without it, the run would read as never run,
  // and the stop would be blocked instead of ending as pending.
  const r = project({ transcriptRows: [prompt(), editIn, (proj) => bgBash(`npm --prefix ${proj} run lint`)] });
  assert.equal(r.rc, 0, r.err);
  assert.doesNotMatch(r.out, /"decision"/);
  assert.match(r.ledger, /"verb":"done-gate-pending","rule":"law-3"/);
  assert.match(r.err, /\[done-gate\] pending — the turn ends while its proof still runs in the background: npm run lint;/);
});

// A stop whose every owed check is a background run still pending cannot be helped by a block:
// the agent can only wait by ending its turn, so the next stop hit the cap (230 blocks against 237
// caps in a month of this machine's ledger, 2026-11). It ends, and the run's notification starts
// the continuation where the proof is judged. The user still hears of it on a main Stop.
test('learn on Stop: only pending background proof ends the turn, says so, and blocks nothing', () => {
  const r = project({ transcriptRows: [prompt(), editIn, bgBash('npm run lint')] });
  assert.equal(r.rc, 0, r.err);
  const said = JSON.parse(r.out);
  assert.equal(said.decision, undefined, 'no block');
  assert.equal(said.systemMessage, 'Geneseed done gate — this turn ends while these checks from '
    + '.geneseed/done-checks.txt still run in the background: npm run lint. They are judged when the run completes.');
  assert.doesNotMatch(r.ledger, /"verb":"done-gate"[,}]/);
  // F6 (review 2026-12-18): one pending check is enough. A check never run beside it no longer
  // bounces the turn: the agent can only wait, and the continuation the run's notification starts
  // judges both. The message names the pending check apart from the other, with its reason.
  const mixed = project({ checks: 'npm run lint\nnode --test\n', transcriptRows: [prompt(), editIn, bgBash('npm run lint')] });
  const told = JSON.parse(mixed.out);
  assert.equal(told.decision, undefined, 'one pending check: no block');
  assert.equal(told.systemMessage, 'Geneseed done gate — this turn ends while these checks from '
    + '.geneseed/done-checks.txt still run in the background: npm run lint. They are judged when the run completes. '
    + 'These have not passed since the last edit either: node --test (never ran).');
  assert.match(mixed.ledger, /"verb":"done-gate-pending","rule":"law-3"/);
  assert.deepEqual(JSON.parse(mixed.ledger.trim().split('\n').at(-1)).why, ['never', 'pending'], mixed.ledger);
});

// A background launch the host refused started nothing, so no notification will judge it: the
// stop blocks, and the reason says the run failed. Read as pending, it would end the turn unbounced.
test('learn on Stop: a refused background launch blocks, and is not pending', () => {
  const r = project({ transcriptRows: [prompt(), editIn, deniedBg('npm run lint')] });
  assert.equal(r.rc, 0, r.err);
  const verdict = JSON.parse(r.out);
  assert.equal(verdict.decision, 'block');
  assert.match(verdict.reason, /npm run lint \(ran and failed\)/);
  assert.doesNotMatch(r.ledger, /done-gate-pending/);
});

test('learn on Stop: inferred checks are advisory — a systemMessage, never a block', () => {
  const files = { 'package.json': pkg({ test: 'node --test' }) };
  const r = project({ checks: null, files, transcriptRows: [prompt(), editIn] });
  assert.equal(r.rc, 0, r.err);
  const verdict = JSON.parse(r.out);
  assert.deepEqual(Object.keys(verdict), ['systemMessage'], 'an advisory must carry no decision');
  assert.match(verdict.systemMessage, /inferred from package\.json.*npm test/);
  assert.match(r.ledger, /"verb":"done-gate-advisory","rule":"law-3"/);
  assert.match(r.err, /\[done-gate\] advisory/);
  // With a model CLI set, learning runs after the advisory, and its answer stays off stdout:
  // a second write there would turn the JSON into text the host cannot parse.
  const learned = project({ checks: null, files, transcriptRows: [prompt(), editIn], llm: 'NOTHING' });
  assert.equal(learned.rc, 0, learned.err);
  assert.deepEqual(Object.keys(JSON.parse(learned.out)), ['systemMessage']);
  // A model CLI that fails after the advisory: its code is not the hook's. Exit 2 on Stop would
  // turn the advisory into a block, and any non-zero code drops the JSON.
  const failed = project({ checks: null, files, transcriptRows: [prompt(), editIn], llm: 'NOTHING', llmExit: 2 });
  assert.equal(failed.rc, 0, failed.err);
  assert.deepEqual(Object.keys(JSON.parse(failed.out)), ['systemMessage']);
  // The stop hook re-entry flag changes nothing for an advisory: it never blocked.
  const again = project({ checks: null, files, transcriptRows: [prompt(), editIn], active: true });
  assert.equal(JSON.parse(again.out).decision, undefined);
});

// ONCE PER SESSION (review 2026-12, C3b): the inferred-checks advisory was said at every Stop. Its
// `systemMessage` and its ledger line now come at the session's first Stop that owes inferred
// checks; the per-session record of the done gate (`notebook/done-gate/<session>.json`) keeps the
// flag. The stderr line stays at every Stop. A new session hears it again; a payload with no
// session id has nowhere to keep the flag, so it hears it every time, as before. A project
// `done-checks.txt` is a blocking list, untouched by this: its bounce test is above.
test('learn on Stop: the inferred-checks advisory is said once per session', () => {
  const files = { 'package.json': pkg({ test: 'node --test' }) };
  const said = (run) => (run.out.trim() ? JSON.parse(run.out).systemMessage ?? '' : '');
  const r = project({ checks: null, files, transcriptRows: [prompt(), editIn], sessions: ['s', 's', 't'] });
  assert.deepEqual(r.runs.map((x) => x.rc), [0, 0, 0]);
  assert.deepEqual(r.runs.map((x) => /inferred from package\.json/.test(said(x))), [true, false, true]);
  for (const x of r.runs) assert.match(x.err, /\[done-gate\] advisory — unproven since the last edit: npm test/);
  assert.equal(r.ledger.match(/"verb":"done-gate-advisory"/g).length, 2, r.ledger);
  const bare = project({ checks: null, files, transcriptRows: [prompt(), editIn], sessions: [null, null] });
  assert.deepEqual(bare.runs.map((x) => /inferred from package\.json/.test(said(x))), [true, true]);
});

test('learn on Stop: inferred checks print nothing when proven, opted out, or not judged', () => {
  const files = { 'package.json': pkg({ test: 'node --test' }) };
  const rows = [
    ['the inferred check passed after the edit', { checks: null, files, transcriptRows: [prompt(), editIn, bash('npm run test')] }],
    ['the default npm test script is no check', { checks: null, files: { 'package.json': pkg({ test: 'echo "Error: no test specified" && exit 1' }) }, transcriptRows: [prompt(), editIn] }],
    ['an empty done list opts the project out of inference', { checks: '# none\n', files, transcriptRows: [prompt(), editIn] }],
    ['--no-done-gate skips inference too', { checks: null, files, transcriptRows: [prompt(), editIn], extra: ['--no-done-gate'] }],
  ];
  for (const [what, opts] of rows) {
    const r = project(opts);
    assert.equal(r.rc, 0, `${what}: ${r.err}`);
    assert.equal(r.out, '', `${what}: stdout must stay empty, got ${JSON.stringify(r.out)}`);
    assert.equal(r.ledger, '', `${what}: records nothing`);
  }
  // Bob never judges, and an inferred gate does not say so: every repo with a manifest would.
  const bob = project({ host: 'bob', checks: null, files });
  assert.equal(bob.out, '');
  assert.equal(bob.err.includes('[done-gate]'), false, bob.err);
});

test('learn on Stop: the listed file wins over the manifest, and blocks', () => {
  const r = project({ checks: 'make check\n', files: { 'package.json': pkg({ test: 'x' }) },
    transcriptRows: [prompt(), editIn, bash('npm test')] });
  const verdict = JSON.parse(r.out);
  assert.equal(verdict.decision, 'block');
  assert.match(verdict.reason, /make check/);
  assert.doesNotMatch(verdict.reason, /npm test/);
});

test('context: the done gate line reaches SessionStart, even with nothing else to load', () => {
  const sb = makeSandbox();
  try {
    const proj = path.join(sb.path, 'proj');
    fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    fs.writeFileSync(path.join(proj, 'package.json'), pkg({ lint: 'eslint .' }));
    const env = { ...process.env, ...homeOverrides(path.join(sb.path, 'home')), GENESEED_ROOT: proj };
    const bare = spawnHook(['context'], '', { cwd: proj, env });
    assert.equal(bare.status, 0, bare.stderr);
    // This package.json has no `engines`, so the runtime floor line follows, on this path too.
    assert.deepEqual(bare.stdout.trim().split(/\r?\n/), ['Done gate: inferred from package.json — npm run lint (advisory)',
      'Runtime floor: package.json declares no engines — name the supported runtime before you add a dependency or a language feature.']);
    assert.match(bare.stderr, /nothing to load/);
    fs.writeFileSync(path.join(proj, 'README.md'), '# P\n\nThe readme.\n');
    const full = spawnHook(['context'], '', { cwd: proj, env });
    assert.match(full.stdout, /^Done gate: inferred from package\.json — npm run lint \(advisory\)\r?\n/);
    assert.match(full.stdout, /The readme\./);
    // The verdict word follows the host: OpenClaude judges like Claude Code; Bob's Stop carries
    // no transcript, so the line names the checks and claims no verdict.
    const first = (host) => spawnHook(['context', '--host', host], '', { cwd: proj, env })
      .stdout.split(/\r?\n/)[0];
    assert.equal(first('openclaude'), 'Done gate: inferred from package.json — npm run lint (advisory)');
    assert.equal(first('bob'), 'Done gate: inferred from package.json — npm run lint (not judged on this host)');
    fs.mkdirSync(path.join(proj, '.geneseed'));
    fs.writeFileSync(path.join(proj, '.geneseed', 'done-checks.txt'), 'make check\n');
    assert.equal(first('openclaude'), 'Done gate: from .geneseed/done-checks.txt — make check (blocking)');
    assert.equal(first('bob'), 'Done gate: from .geneseed/done-checks.txt — make check (not judged on this host)');
  } finally { sb.cleanup(); }
});

// ---- C3: a weakened test (Cure the Cause), ADVISORY ------------------------------------

test('isTestPath: test folders and test names, and nothing near them', () => {
  const rows = [
    ['tests/a.js', true], ['test/a.js', true], ['src/__tests__/a.js', true], ['spec/a.rb', true],
    ['src\\tests\\a.js', true], ['a.test.js', true], ['src/a.spec.ts', true], ['pkg/a_test.go', true],
    ['test_a.py', true], ['pkg/test_a.py', true],
    ['src/a.js', false], ['testsuite/a.js', false], ['src/latest.js', false], ['contest_a.py', false],
    ['spec.md', false], ['src/spectacle/a.js', false], ['docs/testing.md', false],
  ];
  for (const [p, want] of rows) assert.equal(isTestPath(p), want, p);
});

test('weakenedBy: what an old and a new text do to a test', () => {
  // Each row: old text, new text, the labels. A marker counts when the new text has MORE of it. An
  // assertion counts when a line is gone and no new assertion line came in.
  const rows = [
    ["it('a', f)", "it.skip('a', f)", ['.skip added']],
    ["it('a', f)", "xit('a', f)", ['xit added']],
    ['def t(): pass', '@pytest.mark.xfail\ndef t(): pass', ['xfail added']],
    ['void t() {}', '@Disabled\nvoid t() {}', ['@Disabled added']],
    ['void t() {}', '@Ignore\nvoid t() {}', ['@Ignore added']],
    ['def t(): pass', '@pytest.mark.skip(reason="x")\ndef t(): pass', ['pytest.mark.skip added']],
    ['func T(t *testing.T) {', 'func T(t *testing.T) {\n  t.Skip("x")', ['t.Skip added']],
    // Not added: already there, moved, or a word that merely holds the letters.
    ["it.skip('a', f)", "it.skip('b', f)", []],
    ['a()', 'process.exit(1)', []],
    ['a', 'stream.Skip(1)', []],
    // A whole comment line is no marker: not added, and not lost when it is uncommented.
    ["it('a', f)", "// it.skip('a', f)\nit('a', f)", []],
    ['def t(): pass', '# @pytest.mark.skip\ndef t(): pass', []],
    [' * @Disabled', ' * @Disabled\n * xit(', []],
    ["// it.skip('a', f)", "it.skip('a', f)", ['.skip added']],
    // Known limit, the shortcut in hooks-prims.mjs: a string and any other `.skip(` still count.
    ['a', "log('it.skip(')", ['.skip added']],
    ['a', 'list.stream().skip(1)', ['.skip added']],
    // Assertions, in each spelling.
    ['a()\nexpect(a).toBe(1)\n', 'a()\n', ['assertion removed']],
    ['assert.equal(a, 1)', '', ['assertion removed']],
    ['assertEquals(a, 1);', '', ['assertion removed']],
    ['self.assertTrue(a)', '', ['assertion removed']],
    ['    assert a == 1', '', ['assertion removed']],
    ['assert_eq!(a, 1);', '', ['assertion removed']],
    ['expect(a).toBe(1)', '// expect(a).toBe(1)', ['assertion removed']],
    ['expect(a).toBe(1)\nexpect(b).toBe(2)', 'expect(a).toBe(1)', ['assertion removed']],
    // Replaced, or never one.
    ['expect(a).toBe(1)', 'expect(a).toBe(2)', []],
    ['assert a == 1', 'assert a == 2', []],
    ['expect(a).toBe(1)\nb()', 'expect(a).toBe(1)\nc()', []],
    ['// expect(a).toBe(1)', '', []],
    ['a()', 'b()', []],
  ];
  for (const [was, now, want] of rows) assert.deepEqual(weakenedBy([[was, now]]), want, `${was} -> ${now}`);
});

test('weakenedIn: which files of the turn were weakened', () => {
  const T = path.join(R, 'tests', 'a.test.js');
  const skip = (p, err = false) => call('Edit', { file_path: p, old_string: "it('a'", new_string: "it.skip('a'" }, err);
  // A Write's old text is on the result line, as the host records it (null on a create).
  const write = (p, content, originalFile) => {
    const [use, res] = call('Write', { file_path: p, content });
    return [use, { ...res, toolUseResult: { type: 'update', filePath: p, content, originalFile } }];
  };
  const rows = [
    ['a skip added to a test file', [prompt(), skip(T)], ['tests/a.test.js (.skip added)']],
    ['the same edit outside a test path', [prompt(), skip(path.join(R, 'src', 'a.js'))], []],
    ['a test file outside the project', [prompt(), skip(path.resolve('/elsewhere/tests/a.js'))], []],
    ['a denied edit changed nothing', [prompt(), skip(T, true)], []],
    ['the previous turn is not this turn', [prompt('one'), skip(T), prompt('two'), bash('ls')], []],
    ['a removed assertion', [prompt(), call('Edit', { file_path: T, old_string: 'expect(a).toBe(1)\n', new_string: '' })],
      ['tests/a.test.js (assertion removed)']],
    ['a replaced assertion', [prompt(), call('Edit', { file_path: T, old_string: 'expect(a).toBe(1)', new_string: 'expect(a).toBe(2)' })], []],
    ['two labels on one file, said once', [prompt(), skip(T), call('Edit', { file_path: T, old_string: 'assert.ok(a)', new_string: '' })],
      ['tests/a.test.js (.skip added, assertion removed)']],
    ['a Write over an old marker adds none', [prompt(), write(T, "it.skip('a')\nit('b')", "it.skip('a')")], []],
    ['a Write dropping an assertion', [prompt(), write(T, 'a()', 'a()\nexpect(a).toBe(1)')], ['tests/a.test.js (assertion removed)']],
    ['a Write creating a skipped test', [prompt(), write(T, "it.skip('a')", null)], ['tests/a.test.js (.skip added)']],
  ];
  for (const [what, turn, want] of rows) assert.deepEqual(weakenedIn(jsonl(...turn), R), want, what);
});

const weakenIn = (proj) => call('Edit', { file_path: path.join(proj, 'tests', 'a.test.js'), old_string: "it('a'", new_string: "it.skip('a'" });
const LINE = '[done-gate] advisory — test weakened this turn: tests/a.test.js (.skip added)';

test('learn on Stop: a weakened test is one advisory line, with or without checks', () => {
  // No done list and no manifest: no checks at all, the case the gate used to leave at once.
  const r = project({ checks: null, transcriptRows: [prompt(), weakenIn] });
  assert.equal(r.rc, 0, r.err);
  const doc = JSON.parse(r.out);
  assert.deepEqual(Object.keys(doc), ['systemMessage']);
  assert.ok(doc.systemMessage.startsWith(LINE), doc.systemMessage);
  assert.match(doc.systemMessage, /Cure the Cause/);
  assert.ok(r.err.includes(LINE), r.err);
  assert.match(r.ledger, /"verb":"done-gate-advisory","rule":"cure-the-cause"/);
  // A present list that lists nothing switches the checks off, not this line.
  assert.ok(JSON.parse(project({ checks: '# none\n', transcriptRows: [prompt(), weakenIn] }).out).systemMessage.startsWith(LINE));
});

test('learn on Stop: the weakened-test line shares the one JSON document with what else is said', () => {
  // Inferred checks unproven: both advisories in one systemMessage, one line of stdout.
  const inferred = project({ checks: null, files: { 'package.json': '{"scripts":{"test":"x"}}' }, transcriptRows: [prompt(), weakenIn] });
  const doc = JSON.parse(inferred.out);
  assert.match(doc.systemMessage, /inferred from package\.json/);
  assert.ok(doc.systemMessage.includes(LINE), doc.systemMessage);
  // A block: the turn goes on, so only the block is printed, and the next Stop says the line.
  const blocked = JSON.parse(project({ transcriptRows: [prompt(), weakenIn] }).out);
  assert.equal(blocked.decision, 'block');
  assert.equal(blocked.systemMessage, undefined);
  // The cap: the turn really ends here, so the unproven checks and the line are said, in that
  // order, and nothing blocks.
  const capped = project({ active: true, transcriptRows: [prompt(), weakenIn] });
  const last = JSON.parse(capped.out);
  assert.equal(last.decision, undefined);
  assert.ok(last.systemMessage.startsWith('Geneseed done gate (advisory) — this turn ends with these checks'), last.systemMessage);
  assert.ok(last.systemMessage.includes(` ${LINE}`), last.systemMessage);
  assert.match(capped.err, /cap reached/);
});

// `--no-test-note` takes the line and nothing else: `--no-done-gate` takes the checks and, with them, the line.
test('learn --no-test-note: the line goes, the done checks stay', () => {
  const extra = ['--no-test-note'];
  const quiet = project({ checks: null, extra, transcriptRows: [prompt(), weakenIn] });
  assert.equal(quiet.out, '', 'the line outlived the switch');
  assert.doesNotMatch(quiet.err, /test weakened/);
  assert.doesNotMatch(quiet.ledger, /cure-the-cause/);
  // A listed check still blocks, and the cap still ends the turn, naming only the unproven checks.
  assert.equal(JSON.parse(project({ extra, transcriptRows: [prompt(), weakenIn] }).out).decision, 'block');
  const capped = JSON.parse(project({ active: true, extra, transcriptRows: [prompt(), weakenIn] }).out);
  assert.ok(!capped.systemMessage.includes(LINE), capped.systemMessage);
  // An inferred check still advises, without the line.
  const inferred = JSON.parse(project({ checks: null, extra, files: { 'package.json': '{"scripts":{"test":"x"}}' },
    transcriptRows: [prompt(), weakenIn] }).out);
  assert.match(inferred.systemMessage, /inferred from package\.json/);
  assert.ok(!inferred.systemMessage.includes(LINE), inferred.systemMessage);
});

test('learn on Stop: no weakened test prints nothing; --no-done-gate and Bob say nothing either', () => {
  assert.equal(project({ checks: null, transcriptRows: [prompt(), editIn] }).out, '', 'an ordinary edit');
  assert.equal(project({ checks: null, extra: ['--no-done-gate'], transcriptRows: [prompt(), weakenIn] }).out, '');
  assert.equal(project({ checks: null, host: 'bob', transcriptRows: [prompt(), weakenIn] }).out, '', 'Bob has no transcript');
});

// ---- SubagentStop: the sub-agent's own turn ----------------------------------------------
// A sub-agent's transcript (`agent_transcript_path`) marks every message line `isSidechain: true`
// — the Agent call's prompt included — so it is read in sidechain mode, and the projects judged
// are the git roots of the files it wrote, not the parent's cwd.

/** Transcript rows as a sub-agent's transcript holds them: the same lines, `isSidechain: true`. */
const side = (rows) => rows.flat().map((o) => ({ ...o, isSidechain: true }));

test('doneDecide: a sub-agent transcript is judged only in sidechain mode', () => {
  const reminder = { type: 'user', isMeta: true, isSidechain: true,
    message: { role: 'user', content: '<system-reminder>report through SubagentHandback</system-reminder>' } };
  const t = jsonl(side([prompt('the brief'), reminder, edit(), bash('npm run lint')]));
  assert.deepEqual(doneDecide(t, CHECKS, R, R, true, false), [], 'main mode reads no line of it: nothing judged');
  assert.deepEqual(doneDecide(t, CHECKS, R, R, true, true), ['node --test'],
    'sidechain mode: the brief opens the turn, the isMeta reminder does not, lint passed after the edit');
  // A main transcript is unchanged: its sidechain lines are still not its own.
  assert.deepEqual(doneDecide(jsonl(prompt(), edit(), side([bash('npm run lint')])), CHECKS, R), CHECKS);
});

/**
 * One SubagentStop through the real binary. The parent sits in `parent/` (a git root); the worker
 * in `parent/.claude/worktrees/w`, its own git root (a `.git` FILE, as a worktree has), with
 * `workerChecks` as its list (null: none) and `workerFiles` beside it. `stops` is a list of
 * `{ rows, active }`: each stop rewrites the transcript, all share one install (S5's state).
 */
function subagentStops({ stops, workerChecks = 'npm run lint\n', workerFiles = {}, parentChecks = null,
  withPath = true, llm = false, event = 'SubagentStop', before = null }) {
  const sb = makeSandbox();
  try {
    const parent = path.join(sb.path, 'parent');
    const worker = path.join(parent, '.claude', 'worktrees', 'w');
    fs.mkdirSync(path.join(parent, '.git'), { recursive: true });
    fs.mkdirSync(worker, { recursive: true });
    fs.writeFileSync(path.join(worker, '.git'), 'gitdir: ../../../.git/worktrees/w\n');
    for (const [rel, text] of Object.entries(workerFiles)) fs.writeFileSync(path.join(worker, rel), text);
    const list = (dir, text) => {
      if (text === null) return;
      fs.mkdirSync(path.join(dir, '.geneseed'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.geneseed', 'done-checks.txt'), text);
    };
    list(worker, workerChecks);
    list(parent, parentChecks);
    const install = path.join(sb.path, 'install');
    fs.mkdirSync(path.join(install, 'notebook'), { recursive: true });
    fs.mkdirSync(path.join(install, 'memory'), { recursive: true });   // where an agent lesson lands
    fs.mkdirSync(path.join(sb.path, 'home', '.config', 'geneseed'), { recursive: true });   // the machine folder
    if (before) before(install);
    const transcript = path.join(sb.path, 'agent-w.jsonl');
    const env = { ...process.env, ...homeOverrides(path.join(sb.path, 'home')) };
    delete env.GENESEED_LLM;
    delete env.GENESEED_LEARN_CHILD;
    if (llm) {
      const stub = path.join(sb.path, 'llm.mjs');
      fs.writeFileSync(stub, 'process.stdout.write("Always run the listed checks before handing back.");\n');
      env.GENESEED_LLM = `node ${stub}`;
    }
    const ledgerFile = path.join(install, 'notebook', 'gates.jsonl');
    return stops.map(({ rows, active = false }) => {
      const resolved = rows.map((r) => (typeof r === 'function' ? r(worker) : r));
      fs.writeFileSync(transcript, jsonl(...(event === 'Stop' ? resolved : side(resolved))));
      const payload = event === 'Stop'
        ? { hook_event_name: 'Stop', session_id: 's', cwd: worker, transcript_path: transcript, stop_hook_active: active }
        : { hook_event_name: 'SubagentStop', session_id: 's', agent_id: 'w', agent_type: 'developer',
        cwd: parent, transcript_path: path.join(sb.path, 'parent.jsonl'), stop_hook_active: active,
        ...(withPath ? { agent_transcript_path: transcript } : {}) };
      const p = spawnHook(['learn', '--memory', path.join(install, 'memory')], JSON.stringify(payload), { cwd: parent, env });
      const ledger = fs.existsSync(ledgerFile) ? fs.readFileSync(ledgerFile, 'utf8') : '';
      if (fs.existsSync(ledgerFile)) fs.unlinkSync(ledgerFile);
      const lesson = fs.existsSync(path.join(install, 'memory', 'agents', 'developer.md'));
      // An `[agent]` line is a machine note: the tier's, whatever the install kind.
      const noteFile = path.join(sb.path, 'home', '.config', 'geneseed', 'notes', 'agent-notes', 'developer.md');
      const note = fs.existsSync(noteFile) ? fs.readFileSync(noteFile, 'utf8') : null;
      return { rc: p.status, out: p.stdout, err: p.stderr, ledger, lesson, note };
    });
  } finally {
    sb.cleanup();
  }
}
const subagentStop = ({ rows = [], active = false, ...opts } = {}) => subagentStops({ ...opts, stops: [{ rows, active }] })[0];
const editWorker = (w) => edit(path.join(w, 'a.js'));

test('learn on SubagentStop: the worker\'s own root and list judge its turn', () => {
  const r = subagentStop({ rows: [prompt('brief'), editWorker] });
  assert.equal(r.rc, 0, r.err);
  const verdict = JSON.parse(r.out);
  assert.equal(verdict.decision, 'block');
  assert.match(verdict.reason, /this sub-agent edited files/);
  assert.match(verdict.reason, /npm run lint/);
  assert.match(r.ledger, /"verb":"done-gate","rule":"law-3"/);

  // Proven after the edit: nothing on stdout, nothing in the ledger.
  const ok = subagentStop({ rows: [prompt('brief'), editWorker, bash('npm run lint')] });
  assert.equal(ok.out, '', ok.err);
  assert.equal(ok.ledger, '');

  // The parent's list is not the worker's: the worker's write owes the parent's check nothing.
  const parentOnly = subagentStop({ workerChecks: null, parentChecks: 'npm run typecheck\n',
    rows: [prompt('brief'), editWorker] });
  assert.equal(parentOnly.out, '', parentOnly.err);
  assert.equal(parentOnly.ledger, '');
});

// A relay hand-off is not judged. The relay gate (js/hosts/hooks-relay.mjs) stops a task worker past
// its context ceiling and tells it to commit and end with `STATUS: RELAY`; blocking that stop for the
// checks would cost one more turn at the ceiling, and the next worker owes them. Only a report that
// OPENS with the status counts: the word anywhere else is no hand-off.
test('learn on SubagentStop: a report that opens with STATUS: RELAY is not judged', () => {
  const said = (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
  const relay = subagentStop({ rows: [prompt('brief'), editWorker, said('STATUS: RELAY\nHandoff: a.test.mjs red; next step x.')] });
  assert.equal(relay.out, '', relay.err);
  assert.equal(relay.ledger, '');
  assert.match(relay.err, /\[done-gate\] STATUS: RELAY — sub-agent turn not judged/);
  // The same edit with any other report still owes its checks.
  const ok = subagentStop({ rows: [prompt('brief'), editWorker, said('STATUS: OK\nI did not need a RELAY.')] });
  assert.equal(JSON.parse(ok.out).decision, 'block');
});

// Spec 2026-11-18-learn-model-row, D8: a sub-agent's stop calls no model, blocked or allowed. Its lesson is
// queued (an allowed stop only) and distilled by the session's one run, which tests/unit/learn_worker.test.mjs drives.
test('learn on SubagentStop: no model runs at the stop, blocked or allowed', () => {
  const blocked = subagentStop({ rows: [prompt('brief'), editWorker], llm: true });
  assert.equal(JSON.parse(blocked.out).decision, 'block');
  assert.equal(blocked.lesson, false, 'a blocked sub-agent got a lesson written');
  const proven = subagentStop({ rows: [prompt('brief'), editWorker, bash('npm run lint')], llm: true });
  assert.equal(proven.lesson, false, `the allowed sub-agent called the model at its stop: ${proven.err}`);
});

test('learn on SubagentStop: an inferred check is a stderr line and a ledger entry, never stdout', () => {
  const r = subagentStop({ workerChecks: null, workerFiles: { 'package.json': '{"scripts":{"test":"x"}}' },
    rows: [prompt('brief'), editWorker] });
  assert.equal(r.rc, 0);
  assert.equal(r.out, '', 'nobody reads a sub-agent\'s systemMessage: stdout must stay empty');
  assert.match(r.err, /\[done-gate\] advisory \(sub-agent\) — unproven since the last edit: npm test/);
  assert.match(r.ledger, /"rule":"law-3"/);
});

// The spec-feedback capture (js/hosts/spec-feedback.mjs) through the real stdin entry, with
// `$GENESEED_LLM` unset: it writes the note and prints NOTHING on stdout, whether the turn passed or
// drew an advisory (a sub-agent's advisory is stderr only). A blocked turn keeps its line as well
// (the blocked report carries it), and its one JSON verdict stays the only stdout document.
const report = { type: 'assistant', message: { id: 'fin', role: 'assistant',
  content: [{ type: 'text', text: 'STATUS: OK\nspec-feedback: [agent] name the base ref in the brief — seen: a guess' }] } };
const NOTE = /^- \[agent\] name the base ref in the brief — seen: a guess \(developer, \d{4}-\d{2}-\d{2}\)\n$/;
test('learn on SubagentStop: spec-feedback is captured with no model, and stdout stays the verdict alone', () => {
  const passed = subagentStop({ rows: [prompt('brief'), editWorker, bash('npm run lint'), report] });
  assert.equal(passed.rc, 0);
  assert.equal(passed.out, '', passed.err);
  assert.match(passed.note ?? '', NOTE, passed.err);

  const advisory = subagentStop({ workerChecks: null, workerFiles: { 'package.json': '{"scripts":{"test":"x"}}' },
    rows: [prompt('brief'), editWorker, report] });
  assert.equal(advisory.rc, 0);
  assert.equal(advisory.out, '');
  assert.match(advisory.err, /\[done-gate\] advisory \(sub-agent\)/);
  assert.match(advisory.note ?? '', NOTE);

  // A blocked stop keeps the line too: the report that draws the block carries it, and the report
  // that finally passes need not repeat it. The verdict stays the one document on stdout.
  const blocked = subagentStop({ rows: [prompt('brief'), editWorker, report] });
  assert.equal(blocked.rc, 0);
  assert.deepEqual(Object.keys(JSON.parse(blocked.out)).sort(), ['decision', 'reason']);
  assert.match(blocked.note ?? '', NOTE, 'a blocked sub-agent\'s report line was lost');
});

test('learn on SubagentStop: no agent transcript is not judged, said only where a list exists', () => {
  const listed = subagentStop({ withPath: false, parentChecks: 'npm run lint\n', rows: [prompt(), editWorker] });
  assert.equal(listed.out, '');
  assert.match(listed.err, /\[done-gate\] no agent transcript — sub-agent turn not judged\./);
  const quiet = subagentStop({ withPath: false, rows: [prompt(), editWorker] });
  assert.equal(quiet.err.includes('[done-gate]'), false, quiet.err);
});

// ---- the block cap: a repeat block needs a new edit, and stops at 3 per turn -----------------

test('nextBlock: the cap, written out', () => {
  const T = 'turn-1';
  // A record and a Stop, in full: `notes` is the turn's count of distinct notifications, `verdict`
  // the owed checks' background states (`label=pending|failed`, '' when none ran in the background),
  // `blocks` the count in this continuation, `total` the count over the whole human turn.
  const rec = (lastEdit, blocks, { notes = 0, verdict = '', opening = T, total = blocks } = {}) =>
    ({ opening, lastEdit, notes, verdict, blocks, total });
  const stop = (active, lastEdit, { notes = 0, verdict = '', opening = T } = {}) => ({ active, opening, lastEdit, notes, verdict });
  // Each row: the saved state, the Stop, then the state saved with a block (null: the turn ends).
  const rows = [
    ['first stop, no record: block, count 1', null, stop(false, 'e1'), rec('e1', 1)],
    ['a stop after a block we have no record of: ends, as before the cap', null, stop(true, 'e1'), null],
    ['second stop, no new edit: ends', rec('e1', 1), stop(true, 'e1'), null],
    ['second stop, a new edit: blocks again, count 2', rec('e1', 1), stop(true, 'e2'), rec('e2', 2)],
    ['third stop, a new edit: blocks, count 3', rec('e2', 2), stop(true, 'e3'), rec('e3', 3)],
    ['fourth stop, even with a new edit: ends', rec('e3', 3), stop(true, 'e4'), null],
    // The record decides once it exists, whatever the flag says.
    ['a record with the flag cleared and no new edit: ends', rec('e1', 1), stop(false, 'e1'), null],
    // Another opening prompt is another turn: the old record counts as none, its total included.
    ['a new turn after a capped one: block, count 1, total 1',
      rec('e3', 3, { total: 10 }), stop(false, 'e9', { opening: 'turn-2' }), rec('e9', 1, { opening: 'turn-2' })],
    ['a new turn with the flag set and no record of it: ends', rec('e1', 1), stop(true, 'e9', { opening: 'turn-2' }), null],
    // PER CONTINUATION: a notification since the last block starts a new count, even at the cap
    // and with no new edit; the same count of notifications does not. The total keeps counting.
    ['capped, then a notification drives a new continuation: block, count 1, total 4',
      rec('e3', 3, { notes: 2 }), stop(false, 'e3', { notes: 3 }), rec('e3', 1, { notes: 3, total: 4 })],
    ['...and with the flag still set: block, count 1, total 4',
      rec('e3', 3, { notes: 2 }), stop(true, 'e3', { notes: 3 }), rec('e3', 1, { notes: 3, total: 4 })],
    ['no notification since the cap: ends', rec('e3', 3, { notes: 2 }), stop(false, 'e3', { notes: 2 }), null],
    // A changed background verdict re-arms the block like a new edit, inside the bound.
    ['the owed suite went from pending to failed, no new edit: blocks, count 2',
      rec('e1', 1, { verdict: 'suite=pending' }), stop(true, 'e1', { verdict: 'suite=failed' }),
      rec('e1', 2, { verdict: 'suite=failed' })],
    ['the same verdict and no new edit: ends',
      rec('e1', 1, { verdict: 'suite=failed' }), stop(true, 'e1', { verdict: 'suite=failed' }), null],
    ['a changed verdict at the cap: ends',
      rec('e1', 3, { verdict: 'suite=pending' }), stop(true, 'e1', { verdict: 'suite=failed' }), null],
    // THE TURN CEILING: 10 blocks over the whole human turn. Below it, a notification and a changed
    // verdict still block; at it, neither does, nor a new edit.
    ['total 9, a notification: block, count 1, total 10',
      rec('e1', 2, { notes: 4, total: 9 }), stop(true, 'e1', { notes: 5 }), rec('e1', 1, { notes: 5, total: 10 })],
    ['total 9, a changed verdict: block, count 2, total 10',
      rec('e1', 1, { verdict: 'suite=failed', total: 9 }), stop(true, 'e1', { verdict: 'suite=pending' }),
      rec('e1', 2, { verdict: 'suite=pending', total: 10 })],
    ['total 10, a notification: ends', rec('e1', 1, { notes: 5, total: 10 }), stop(false, 'e1', { notes: 6 }), null],
    ['total 10, a changed verdict: ends',
      rec('e1', 1, { verdict: 'suite=pending', total: 10 }), stop(true, 'e1', { verdict: 'suite=failed' }), null],
    ['total 10, a new edit: ends', rec('e1', 1, { total: 10 }), stop(true, 'e2'), null],
    // A record saved before these fields existed reads as no notifications, no verdict, total 0.
    ['an old record with no notes, verdict or total: a new edit blocks, count 2, total 1',
      { opening: T, lastEdit: 'e1', blocks: 1 }, stop(true, 'e2'), rec('e2', 2, { total: 1 })],
  ];
  for (const [what, state, s, want] of rows) assert.deepEqual(nextBlock(state, s), want, what);
});

/** A row factory that builds its rows once, so every Stop of a sequence sees the same tool ids. */
const once = (f) => { let v; return (w) => (v ??= f(w)); };

test('learn on Stop: the cap across real Stops of one session', () => {
  const ed = [once(editWorker), once(editWorker), once(editWorker), once(editWorker)];
  const p1 = { uuid: 'p1', ...prompt('one') };
  const verdicts = (stops) => subagentStops({ event: 'Stop', stops }).map((r) => {
    assert.equal(r.rc, 0, r.err);
    // A capped Stop prints the advisory `systemMessage`, which has no decision.
    return (r.out && JSON.parse(r.out).decision) || (/"verb":"done-gate-cap"/.test(r.ledger) ? 'cap' : `none: ${r.err}`);
  });
  // Second stop with no new edit ends the turn, with the cap's ledger line.
  assert.deepEqual(verdicts([
    { rows: [p1, ed[0]] },
    { rows: [p1, ed[0], bash('ls')], active: true },
  ]), ['block', 'cap']);
  // ONE BOUNCE PER TURN (review 2026-12, C2): a new edit before each later stop blocks no more.
  // A new prompt is a new turn, and blocks again.
  const e = [once(editWorker), once(editWorker), once(editWorker), once(editWorker), once(editWorker)];
  const p2 = { uuid: 'p2', ...prompt('two') };
  assert.deepEqual(verdicts([
    { rows: [p1, e[0]] },
    { rows: [p1, e[0], e[1]], active: true },
    { rows: [p1, e[0], e[1], e[2]], active: true },
    { rows: [p1, e[0], e[1], e[2], e[3]], active: true },
    { rows: [p1, e[0], e[1], e[2], e[3], p2, e[4]] },
  ]), ['block', 'cap', 'cap', 'cap', 'block']);
});

// The host may write a block's feedback back as a user line (unverified: no blocked Stop exists in
// a transcript here). As a prompt it would change the turn's opening, the record would count as
// none, and the second Stop would bounce the turn a second time after the new edit.
test('learn on Stop: a block\'s feedback line opens no turn, so the turn bounces once', () => {
  const lines = [
    'Stop hook feedback:\nGeneseed (Verify Before Asserting) — this turn edited files, and these checks ...',
    'Geneseed (Verify Before Asserting) — this turn edited files, and these checks ...',
  ];
  for (const text of lines) {
    const e = [once(editWorker), once(editWorker)];
    const p1 = { uuid: 'p1', ...prompt('one') };
    const feedback = { type: 'user', message: { role: 'user', content: text } };
    const runs = subagentStops({ event: 'Stop', stops: [
      { rows: [p1, e[0]] },
      { rows: [p1, e[0], feedback, e[1]] },
    ] });
    assert.deepEqual(runs.map((r) => (JSON.parse(r.out).decision ?? (r.ledger.includes('done-gate-cap') ? 'cap' : r.err))),
      ['block', 'cap'], text);
  }
});

// The stale sweep cannot cost the save: an old entry it fails to remove (here a FOLDER, which
// `unlinkSync` refuses) must leave the record written, so the next Stop knows the turn bounced.
// That Stop carries no `stop_hook_active`: without the record it would bounce the turn again.
test('learn on Stop: a stale entry the sweep cannot remove does not lose the cap record', () => {
  const e = [once(editWorker), once(editWorker)];
  const p1 = { uuid: 'p1', ...prompt('one') };
  const runs = subagentStops({ event: 'Stop',
    before: (install) => {
      const stale = path.join(install, 'notebook', 'done-gate', 'old-session');
      fs.mkdirSync(stale, { recursive: true });
      const long = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      fs.utimesSync(stale, long, long);
    },
    stops: [{ rows: [p1, e[0]] }, { rows: [p1, e[0], e[1]] }] });
  assert.deepEqual(runs.map((r) => (JSON.parse(r.out).decision ?? (r.ledger.includes('done-gate-cap') ? 'cap' : r.err))),
    ['block', 'cap']);
});

/** What each Stop of a sequence did: the block's reason, 'cap', or the stderr when neither. */
const outcomes = (runs) => runs.map((r) => (r.out && JSON.parse(r.out).reason ? JSON.parse(r.out).reason
  : r.ledger.includes('done-gate-cap') ? 'cap' : r.ledger.includes('done-gate-pending') ? 'pending' : `none: ${r.err}`));

// An unattended session: notifications drive continuations of one human turn. On Claude Code the
// turn bounces once in all (review 2026-12, C2): a notification since the block starts no new one.
// (`nextBlock`'s per-continuation count still serves Antigravity; its table above pins it.)
test('learn on Stop: a notification after the bounce bounces the turn no more', () => {
  const e = [once(editWorker), once(editWorker), once(editWorker)];
  const p1 = { uuid: 'p1', ...prompt('one') };
  const note = noteAttachment('toolu_elsewhere', 'completed', 'Background command "build" completed (exit code 0)');
  const got = outcomes(subagentStops({ event: 'Stop', stops: [
    { rows: [p1, e[0]] },
    { rows: [p1, e[0], e[1]], active: true },
    { rows: [p1, e[0], e[1], e[2]], active: true },
    { rows: [p1, e[0], e[1], e[2], note], active: true },
    { rows: [p1, e[0], e[1], e[2], note], active: true },
  ] })).map((o) => (o.startsWith('Geneseed') ? 'block' : o));
  assert.deepEqual(got, ['block', 'cap', 'cap', 'cap', 'cap']);
});

// A background proof that changes verdict with no new edit: pending at the first stop, failed
// later. Pending ends the stop with no block; the failure, seen in the continuation its
// notification starts, blocks, and its reason says what the background run did.
test('learn on Stop: a pending background run ends the stop, and its failure blocks later', () => {
  const e0 = once(editWorker);
  const launch = once(() => bgBash('npm run lint'));
  const failed = once((w) => noteAttachment(launch(w)[0].message.content[0].id, 'failed',
    'Background command "lint" failed with exit code 1'));
  const passed = once((w) => noteAttachment(launch(w)[0].message.content[0].id, 'completed',
    'Background command "lint" completed (exit code 0)'));
  const p1 = { uuid: 'p1', ...prompt('one') };
  const [first, second, third] = outcomes(subagentStops({ event: 'Stop', stops: [
    { rows: [p1, e0, launch] },
    { rows: [p1, e0, launch] },
    { rows: [p1, e0, launch, failed] },
  ] }));
  assert.equal(first, 'pending');
  assert.equal(second, 'pending', 'still pending: still no block, with no cap spent');
  // F6: the failed background run is named by its reason, in place of a separate sentence.
  assert.match(third, /have not passed since the last edit: npm run lint \(ran and failed\)\. /);
  assert.doesNotMatch(third, /no completion seen/);
  // The same run completing green ends the continuation with nothing owed and nothing said.
  const [green] = subagentStops({ event: 'Stop', stops: [{ rows: [p1, e0, launch, passed] }] });
  assert.equal(green.out, '');
  assert.doesNotMatch(green.ledger, /done-gate/);
});

// The loop the turn ceiling ended: a red suite relaunched in the background with no edit. Each
// failure is a notification; a relaunch's stop is pending and blocks nothing. On Claude Code the
// first failure bounces the turn and every later one ends it (review 2026-12, C2), where it was
// ten bounces before.
test('learn on Stop: a relaunched red suite bounces the turn once', () => {
  const e0 = once(editWorker);
  const p1 = { uuid: 'p1', ...prompt('one') };
  const launches = Array.from({ length: 11 }, () => once(() => bgBash('npm run lint')));
  const fails = launches.map((l) => once((w) => noteAttachment(l(w)[0].message.content[0].id, 'failed',
    'Background command "lint" failed with exit code 1')));
  // Stop k sees: the edit, then launch 1, fail 1, ..., launch k, fail k — and, after fail k, the
  // stop of launch k+1, still pending.
  const upTo = (k) => launches.slice(0, k).flatMap((l, i) => [l, fails[i]]);
  const stops = Array.from({ length: 11 }, (_, i) => [
    { rows: [p1, e0, ...upTo(i + 1)], active: i > 0 },
    { rows: [p1, e0, ...upTo(i + 1), ...(launches[i + 1] ? [launches[i + 1]] : [])] },
  ]).flat().slice(0, 21);
  const runs = subagentStops({ event: 'Stop', stops });
  const got = outcomes(runs).map((o) => (o.startsWith('Geneseed') ? 'block' : o));
  assert.deepEqual(got, ['block', 'pending', ...Array(9).fill(['cap', 'pending']).flat(), 'cap']);
  assert.match(runs[20].err, /\[done-gate\] the turn's one bounce is spent — turn ends with unproven checks: npm run lint/);
});

// The case the replay of 80 real worker blocks found most (2026-11): a worker launches its suite in
// the background, as the repo asks, and stops to wait for it. Nobody sees a sub-agent's
// systemMessage, so the pending stop is a stderr line and a ledger entry, and stdout stays empty.
test('learn on SubagentStop: a worker waiting on its background suite is not blocked', () => {
  const launch = once(() => bgBash('npm run lint'));
  const [r] = subagentStops({ stops: [{ rows: [prompt('brief'), editWorker, launch] }] });
  assert.equal(r.rc, 0, r.err);
  assert.equal(r.out, '');
  assert.match(r.ledger, /"verb":"done-gate-pending","rule":"law-3"/);
  assert.match(r.err, /\[done-gate\] pending — the turn ends while its proof still runs in the background: npm run lint;/);
});

// A worker that writes in two projects (its worktree and the parent) owes both lists. Pending when
// one owed check in either root is a pending run (F6, review 2026-12-18): a never-run check in the
// other root no longer blocks, and the stderr line names it with its reason. With nothing pending,
// that never-run check blocks.
test('learn on SubagentStop: pending across two roots, and a never-run check that blocks only with nothing pending', () => {
  const launch = once(() => bgBash('npm run lint'));
  const editParent = (w) => edit(path.join(w, '..', '..', '..', 'p.js'));
  const run = (parentChecks, rows = [prompt('brief'), editWorker, editParent, launch]) =>
    subagentStops({ parentChecks, stops: [{ rows }] })[0];
  const both = run('npm run lint\n');
  assert.equal(both.out, '', 'both roots pending: no block');
  assert.match(both.ledger, /"verb":"done-gate-pending"/);
  const mixed = run('make check\n');
  assert.equal(mixed.out, '', 'one root pending: no block');
  assert.match(mixed.ledger, /"verb":"done-gate-pending"/);
  assert.match(mixed.err, /Not counted either: [^\n]*: make check \(never ran\)\./);
  const idle = run('make check\n', [prompt('brief'), editWorker, editParent]);
  const verdict = JSON.parse(idle.out);
  assert.equal(verdict.decision, 'block');
  assert.match(verdict.reason, /: make check \(never ran\)/);
});

// A sub-agent's turn bounces once too: a new edit after the bounce ends it, and nobody sees a
// sub-agent's systemMessage, so stdout stays empty and the stderr line says what is unproven.
test('learn on SubagentStop: the cap counts per sub-agent', () => {
  const e = [once(editWorker), once(editWorker)];
  const runs = subagentStops({ stops: [
    { rows: [prompt('brief'), e[0]] },
    { rows: [prompt('brief'), e[0]], active: true },
    { rows: [prompt('brief'), e[0], e[1]], active: true },
  ] });
  assert.deepEqual(runs.map((r) => (r.out ? JSON.parse(r.out).decision : r.ledger.includes('done-gate-cap') ? 'cap' : '?')),
    ['block', 'cap', 'cap']);
  assert.match(runs[2].err, /\[done-gate\] the turn's one bounce is spent — turn ends with unproven checks: npm run lint/);
});

// ---- the bounce's one command line (review 2026-12, C2) ---------------------------------------
// The bounce names every owed check as one line, ready for one shell call: the checks in the list's
// order, joined by `&&`, so a red check stops the chain and the line exits with every check's code.

test('runLine: one `&&` line per project, in the list\'s order', () => {
  const rows = [
    ['one project, three checks', [{ root: null, missing: ['npm run lint', 'npm run typecheck', 'node tests/heavy.mjs suite'] }],
      '`npm run lint && npm run typecheck && node tests/heavy.mjs suite`'],
    ['one check', [{ root: null, missing: ['make check'] }], '`make check`'],
    ['two projects: each line says where it runs', [{ root: '/w', missing: ['npm run lint'] }, { root: '/p', missing: ['make check'] }],
      'in /w: `npm run lint`; in /p: `make check`'],
    ['a project that owes nothing is left out', [{ root: '/w', missing: [] }, { root: '/p', missing: ['make check'] }], 'in /p: `make check`'],
  ];
  for (const [what, rs, want] of rows) assert.equal(runLine(rs), want, what);
});

test('learn on Stop: the bounce\'s line, run as printed, clears the gate, in the foreground or the background', () => {
  const checks = 'npm run lint\nnpm run typecheck\nnode tests/heavy.mjs suite\n';
  // `editIn`, not `once`: each project is its own sandbox, so each edit must name its own root.
  const e0 = editIn;
  const p1 = { uuid: 'p1', ...prompt('one') };
  const reason = JSON.parse(project({ checks, transcriptRows: [p1, e0] }).out).reason;
  const cmd = /Run them in one call, unpiped: `([^`]+)`/.exec(reason)?.[1];
  assert.equal(cmd, 'npm run lint && npm run typecheck && node tests/heavy.mjs suite');
  const fg = project({ checks, transcriptRows: [p1, e0, bash(cmd)] });
  assert.equal(fg.out, '', `the line, run once in the foreground, proves every check: ${fg.err}`);
  const launch = once(() => bgBash(cmd));
  const done = once((w) => noteAttachment(launch(w)[0].message.content[0].id, 'completed', 'Background command "proof" completed (exit code 0)'));
  const bg = project({ checks, transcriptRows: [p1, e0, launch, done] });
  assert.equal(bg.out, '', `the line, run once in the background and completed, proves every check: ${bg.err}`);
  // Control: the line with one check dropped still owes it.
  const short = project({ checks, transcriptRows: [p1, e0, bash('npm run lint && npm run typecheck')] });
  assert.match(JSON.parse(short.out).reason, /: `node tests\/heavy\.mjs suite`/);
});
