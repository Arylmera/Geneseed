// The context gate: Context Economy at the tool boundary, on Claude Code and OpenClaude.
// Written out, not recorded. What each half must do:
//   1. READ (js/hosts/read-size.mjs, through `tool-gate`): a Read with no offset, limit or pages,
//      of a regular text file over 20 KB (20 480 bytes), is DENIED with a reason that names the
//      file, its size and both ways on (grep then a range; or the same Read with limit set).
//      Everything else defers with no output: a range, a file at or under the limit, an image, a
//      PDF, a notebook, a missing path, a directory, `--no-context-gate`, and Bob's or
//      Antigravity's `tool-gate` (not their gate). A deny writes one ledger line, rule
//      `context-economy`.
//   2. SHELL (js/hosts/shell-floods.mjs, through `activity` on UserPromptSubmit): the turn before
//      the newest prompt is read from the transcript; each Bash or PowerShell result over 20 KB of
//      text is named by its command head and size in ONE `additionalContext` line. Both transcript
//      orders give the same answer (the new prompt written before the hook, or not yet). Nothing is
//      printed for a turn with no such result, for `--no-context-gate`, for `--host bob`, or for a
//      sub-agent's (sidechain) result. `GENESEED_NO_USAGE` silences the slash counter, never this.
// The settings half (matcher, flag placement) is in gate_switches.test.mjs and hook_form.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { READ_PAYLOAD_RE, READ_SIZE_LIMIT, readSizeVerdict, readSizeReason } from '../../js/hosts/read-size.mjs';
import { FLOOD_CHARS, commandHead, floodText, lastTurnFloods } from '../../js/hosts/shell-floods.mjs';
import { cellEnv, homeOverrides, makeSandbox } from '../helpers/sandbox.mjs';
import { spawnHook } from '../helpers/hook_run.mjs';

const KB20 = 20 * 1024;

test('the limit is 20 KB on both halves', () => {
  assert.equal(READ_SIZE_LIMIT, KB20);
  assert.equal(FLOOD_CHARS, KB20);
});

// ---- 1. the read verdict, as a table over a stubbed stat ------------------------------------

const file = (size) => () => ({ isFile: () => true, size });
const dir = () => ({ isFile: () => false, size: 99999 });
const missing = () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); };
const read = (input, extra = {}) => ({ tool_name: 'Read', tool_input: input, cwd: '/w', ...extra });

// [what, payload, stat, refused?]
const VERDICT_ROWS = [
  ['a whole read one byte over the limit is refused', read({ file_path: '/w/big.js' }), file(KB20 + 1), true],
  ['a whole read exactly at the limit passes (over, not at)', read({ file_path: '/w/big.js' }), file(KB20), false],
  ['a small file passes', read({ file_path: '/w/a.md' }), file(3000), false],
  ['an offset is a range', read({ file_path: '/w/big.js', offset: 100 }), file(90000), false],
  ['a limit is a range, the escape the reason names', read({ file_path: '/w/big.js', limit: 2000 }), file(90000), false],
  ['offset 0 is still a range (present, not truthy)', read({ file_path: '/w/big.js', offset: 0 }), file(90000), false],
  ['a PDF with pages is a range', read({ file_path: '/w/doc.pdf', pages: '1-3' }), file(900000), false],
  ['a PNG is an image block, never gated', read({ file_path: '/w/shot.PNG' }), file(900000), false],
  ['a PDF with no pages is a document block, never gated', read({ file_path: '/w/doc.pdf' }), file(900000), false],
  ['a notebook is never gated', read({ file_path: '/w/n.ipynb' }), file(900000), false],
  ['a directory passes: Read reports it', read({ file_path: '/w/src' }), dir, false],
  ['a missing path passes: Read reports it', read({ file_path: '/w/gone.js' }), missing, false],
  ['a tool that is not Read passes', { tool_name: 'Grep', tool_input: { file_path: '/w/big.js' } }, file(90000), false],
  ['no file_path passes', read({}), file(90000), false],
  ['no tool_input passes', { tool_name: 'Read' }, file(90000), false],
];

for (const [what, payload, stat, refused] of VERDICT_ROWS) {
  test(`read verdict: ${what}`, () => {
    const v = readSizeVerdict(payload, stat);
    assert.equal(v !== null, refused, JSON.stringify(v));
  });
}

test('read verdict: a relative path is stated against the payload cwd', () => {
  let seen = null;
  readSizeVerdict(read({ file_path: 'src/big.js' }, { cwd: path.resolve('/w') }), (p) => { seen = p; return file(10)(); });
  assert.equal(seen, path.resolve('/w', 'src/big.js'));
});

test('the reason names the file, its size, and both ways on', () => {
  const r = readSizeReason({ file: '/w/src/big.js', bytes: 61 * 1024 });
  assert.match(r, /^Geneseed \(Context Economy\): big\.js is 61 KB, and this Read has no offset or limit/);
  assert.match(r, /Grep for the lines you need, then Read that range with offset and limit\./);
  assert.match(r, /call Read again with limit set/);
});

// ---- 1b. the read half through the real hook --------------------------------------------------

function withInstall(fn) {
  const sb = makeSandbox('gs-ctxgate-');
  try {
    const root = path.join(sb.path, 'install');
    const work = path.join(sb.path, 'work');
    // A real install holds notebook/, where the gate ledger lives (GATE_LEDGER).
    fs.mkdirSync(path.join(root, 'notebook'), { recursive: true });
    fs.mkdirSync(work, { recursive: true });
    const env = { ...cellEnv(path.join(sb.path, 'home')), ...homeOverrides(path.join(sb.path, 'home')) };
    return fn({ root, work, env });
  } finally { sb.cleanup(); }
}

const hook = (args, stdin, { env, cwd }) => {
  const p = spawnHook(args, stdin, { env, cwd });
  return { rc: p.status, out: p.stdout, err: p.stderr };
};

test('tool-gate denies a whole Read of a big file, with the reason to the model and a ledger line', () => {
  withInstall(({ root, work, env }) => {
    const big = path.join(work, 'big.txt');
    fs.writeFileSync(big, 'x'.repeat(KB20 + 1));
    const stdin = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: work,
      tool_name: 'Read', tool_input: { file_path: big } });
    const r = hook(['tool-gate', '--root', root], stdin, { env, cwd: work });
    assert.equal(r.rc, 0, r.err);
    const dec = JSON.parse(r.out).hookSpecificOutput;
    assert.equal(dec.hookEventName, 'PreToolUse');
    assert.equal(dec.permissionDecision, 'deny');
    assert.match(dec.permissionDecisionReason, /^Geneseed \(Context Economy\): big\.txt is 20 KB/);
    const ledger = fs.readFileSync(path.join(root, 'notebook', 'gates.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].rule, 'context-economy');
    assert.equal(ledger[0].verb, 'tool-gate');
  });
});

// Each row defers: exit 0, nothing on stdout, nothing in the ledger.
const DEFER_ROWS = [
  ['a ranged Read', (big) => ({ file_path: big, limit: 2000 }), []],
  ['a small file', (_, small) => ({ file_path: small }), []],
  ['--no-context-gate', (big) => ({ file_path: big }), ['--no-context-gate']],
];
for (const [what, input, extra] of DEFER_ROWS) {
  test(`tool-gate defers: ${what}`, () => {
    withInstall(({ root, work, env }) => {
      const big = path.join(work, 'big.txt');
      const small = path.join(work, 'small.txt');
      fs.writeFileSync(big, 'x'.repeat(KB20 * 3));
      fs.writeFileSync(small, 'x');
      const stdin = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: work,
        tool_name: 'Read', tool_input: input(big, small) });
      const r = hook(['tool-gate', '--root', root, ...extra], stdin, { env, cwd: work });
      assert.equal(r.rc, 0, r.err);
      assert.equal(r.out, '');
      assert.equal(fs.existsSync(path.join(root, 'notebook', 'gates.jsonl')), false);
    });
  });
}

// Bob and Antigravity route every tool to the fused tool-gate. Each host's read, in its own payload
// shape (read in each host's bundle, js/hosts/read-size.mjs), against a big file: Bob refuses with
// exit 2 and its reason on stderr, Antigravity with a `deny` document the model reads verbatim. Each
// reason names that host's own range keys, so the way on is a call the host takes.
const bobCall = (tool, input) => JSON.stringify({ event: 'PreToolUse', session_id: 's1', tool, input });
const agyCall = (name, args, cwd) => JSON.stringify({ conversationId: 'c1', cwd, hookEventName: 'PreToolUse', stepIdx: 1,
  toolCall: { args, id: 'call_1', name }, workspacePaths: [cwd] });
const HOST_ROWS = [
  // [what, host, stdin(big, small, work), rc, stdout match, stderr match]
  ['Bob: a whole read_file of a big file is refused', 'bob', (big) => bobCall('read_file', { path: big }), 2,
    /^$/, /BLOCKED: Geneseed \(Context Economy\): big\.txt is 60 KB, and this read_file has no range,.*range set to "1-99999"\.\r?\n$/],
  ['Bob: a read_file with a range passes', 'bob', (big) => bobCall('read_file', { path: big, range: '1-80' }), 0, /^$/, /^$/],
  ['Bob: a small file passes', 'bob', (_, small) => bobCall('read_file', { path: small }), 0, /^$/, /^$/],
  ['Antigravity: a whole view_file of a big file is refused', 'antigravity', (big, _, w) => agyCall('view_file', { AbsolutePath: big }, w), 0,
    /"decision":\s*"deny".*no StartLine or EndLine/, /^$/],
  ['Antigravity: a read_file with StartLine passes', 'antigravity', (big, _, w) => agyCall('read_file', { Path: big, StartLine: 1, EndLine: 80 }, w), 0, /^$/, /^$/],
];
for (const [what, host, stdin, rc, out, err] of HOST_ROWS) {
  test(`the read half on ${what}`, () => {
    withInstall(({ root, work, env }) => {
      const big = path.join(work, 'big.txt');
      const small = path.join(work, 'small.txt');
      fs.writeFileSync(big, 'x'.repeat(KB20 * 3));
      fs.writeFileSync(small, 'x');
      const r = hook(['tool-gate', '--root', root, '--host', host], stdin(big, small, work), { env, cwd: work });
      assert.equal(r.rc, rc, r.err);
      assert.match(r.out, out);
      assert.match(r.err, err);
      // A refusal writes its ledger line; a pass writes none.
      assert.equal(fs.existsSync(path.join(root, 'notebook', 'gates.jsonl')), rc === 2 || /deny/.test(r.out));
    });
  });
}

test('the read half on Bob and Antigravity stands down under --no-context-gate', () => {
  withInstall(({ root, work, env }) => {
    const big = path.join(work, 'big.txt');
    fs.writeFileSync(big, 'x'.repeat(KB20 * 3));
    for (const [host, stdin] of [['bob', bobCall('read_file', { path: big })], ['antigravity', agyCall('view_file', { AbsolutePath: big }, work)]]) {
      const r = hook(['tool-gate', '--root', root, '--host', host, '--no-context-gate'], stdin, { env, cwd: work });
      assert.equal(r.rc, 0, `${host}: ${r.err}`);
      assert.equal(r.out, '', host);
    }
  });
});

// A gate that cannot run on a Read lets it through with a line on stderr, never an ask: the
// context gate is a size note, and an ask on every Read while a module is broken would stop the
// user on every file. Two failure paths: a payload that does not parse (inside `toolGate`) and an
// argv this hook refuses (the entry's `verbFailed`, the stale-shim case). A Skill call on the
// same paths still asks: only the Read is let through.
const FAIL_ROWS = [
  ['a Read payload that does not parse passes', [], '{"tool_name":"Read","tool_input":', false],
  ['a Skill payload that does not parse still asks', [], '{"tool_name":"Skill","tool_input":', true],
  ['a Read under a flag this hook refuses passes', ['--no-such-flag'], '{"tool_name":"Read","tool_input":{"file_path":"x"}}', false],
  ['a Skill under a flag this hook refuses still asks', ['--no-such-flag'], '{"tool_name":"Skill","tool_input":{}}', true],
];
for (const [what, extra, stdin, asks] of FAIL_ROWS) {
  test(`a failing tool-gate: ${what}`, () => {
    withInstall(({ root, work, env }) => {
      const r = hook(['tool-gate', '--root', root, ...extra], stdin, { env, cwd: work });
      assert.equal(r.rc, 0, r.err);
      if (asks) assert.match(r.out, /"permissionDecision":\s*"ask"/);
      else { assert.equal(r.out, ''); assert.match(r.err, /let through/); }
    });
  });
}

test('the entry tests a Read with the same pattern as READ_PAYLOAD_RE', () => {
  const entry = fs.readFileSync(new URL('../../bin/geneseed-hook.mjs', import.meta.url), 'utf8');
  assert.ok(entry.includes(`/${READ_PAYLOAD_RE.source}/`), 'bin/geneseed-hook.mjs drifted from READ_PAYLOAD_RE');
});

// ---- 2. the shell half -------------------------------------------------------------------------

const line = (o) => JSON.stringify(o);
const prompt = (text, uuid) => line({ type: 'user', uuid, message: { role: 'user', content: text } });
const call = (id, command, name = 'Bash') => line({ type: 'assistant', message: { role: 'assistant',
  content: [{ type: 'tool_use', id, name, input: { command } }] } });
const result = (id, chars, extra = {}) => line({ type: 'user', ...extra, message: { role: 'user',
  content: [{ type: 'tool_result', tool_use_id: id, content: 'y'.repeat(chars) }] } });
const said = (text) => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });

// Turn 1 floods once; turn 2 (the one judged) floods twice, plus one small result, one PowerShell.
const TURN1 = [prompt('first', 'p1'), call('a', 'cat old.log'), result('a', KB20 + 500), said('done')];
const TURN2 = [prompt('second', 'p2'), call('b', 'npm test --silent'), result('b', 25 * 1024),
  call('c', 'git status'), result('c', 300), call('d', 'Get-Content big.log', 'PowerShell'), result('d', 40 * 1024),
  said('done')];
const NEW = prompt('third', 'p3');

test('the judged turn is the one before the new prompt, in either transcript order', () => {
  const want = [{ head: 'npm test', chars: 25 * 1024 }, { head: 'Get-Content big.log', chars: 40 * 1024 }];
  // Not yet written: the last prompt (p2) opens the judged turn.
  assert.deepEqual(lastTurnFloods([...TURN1, ...TURN2].join('\n'), true), want);
  // Already written: p3 has no assistant line after it, so p2's turn is judged, not p3's empty one.
  assert.deepEqual(lastTurnFloods([...TURN1, ...TURN2, NEW].join('\n'), true, 'third'), want);
  // A last prompt that is not the new one opens the judged turn, even with no reply after it.
  assert.deepEqual(lastTurnFloods([...TURN1, ...TURN2, NEW].join('\n'), true, 'fourth'), []);
});

test('a turn the user interrupted is judged on its own, never sent back to the turn before it', () => {
  // p2 got no reply. Its prompt is not the new one, so its empty turn is judged: p1's flood,
  // which p2's own note already named, is not named again.
  const interrupted = [...TURN1, prompt('second', 'p2')];
  assert.deepEqual(lastTurnFloods(interrupted.join('\n'), true, 'third'), []);
  assert.deepEqual(lastTurnFloods([...interrupted, NEW].join('\n'), true, 'third'), []);
});

test('a window without the judged turn\'s prompt asks to read more; the whole file never does', () => {
  const tail = TURN2.slice(1).join('\n');
  assert.equal(lastTurnFloods(tail, false), null);
  assert.equal(lastTurnFloods(`${tail}\n${NEW}`, false, 'third'), null);
  assert.equal(lastTurnFloods(tail, true).length, 2);
});

test('a sub-agent\'s result and a result at the limit are not named', () => {
  const t = [prompt('go', 'p1'), call('a', 'ls'), result('a', KB20 + 1, { isSidechain: true }),
    call('b', 'ls'), result('b', KB20), said('ok')].join('\n');
  assert.deepEqual(lastTurnFloods(t, true), []);
});

test('command heads keep the program and a subcommand, never an argument', () => {
  assert.equal(commandHead('npm test --silent'), 'npm test');
  assert.equal(commandHead('/usr/bin/git log --oneline -n 500'), 'git log');
  assert.equal(commandHead('"C:\\Program Files\\nodejs\\node.exe" tests/heavy.mjs suite'), 'node.exe');
  assert.equal(commandHead('cat /etc/secret/path'), 'cat');
  assert.equal(commandHead(''), 'command');
});

test('the note names up to five results, the count beyond, and the total', () => {
  assert.equal(floodText([]), '');
  const one = floodText([{ head: 'npm test', chars: 25 * 1024 }]);
  assert.equal(one, 'Geneseed (Context Economy): in your last turn, 1 shell result was over 20 KB (npm test 25 KB), '
    + '25 KB that stays in the context for the rest of the session. Filter output in the command itself (grep, head, '
    + 'tail, a quiet flag), or write it to a file and read the part you need.');
  const seven = floodText(Array.from({ length: 7 }, (_, i) => ({ head: `c${i}`, chars: 30 * 1024 })));
  assert.match(seven, /7 shell results were over 20 KB \(c0 30 KB, c1 30 KB, c2 30 KB, c3 30 KB, c4 30 KB, and 2 more\), 210 KB/);
});

function activityRun({ root, work, env }, lines, extra = [], moreEnv = {}) {
  const transcript = path.join(work, 't.jsonl');
  fs.writeFileSync(transcript, `${lines.join('\n')}\n`);
  const stdin = JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: work,
    transcript_path: transcript, prompt: 'third' });
  return hook(['activity', '--root', root, ...extra], stdin, { env: { ...env, ...moreEnv }, cwd: work });
}

test('activity prints the note as UserPromptSubmit additionalContext, and a ledger line', () => {
  withInstall((box) => {
    const r = activityRun(box, [...TURN1, ...TURN2]);
    assert.equal(r.rc, 0, r.err);
    const o = JSON.parse(r.out).hookSpecificOutput;
    assert.equal(o.hookEventName, 'UserPromptSubmit');
    assert.match(o.additionalContext, /2 shell results were over 20 KB \(npm test 25 KB, Get-Content big\.log 40 KB\), 65 KB/);
    const ledger = fs.readFileSync(path.join(box.root, 'notebook', 'gates.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(ledger.map((x) => [x.verb, x.rule]), [['activity', 'context-economy']]);
  });
});

test('GENESEED_NO_USAGE silences the counter, never the note', () => {
  withInstall((box) => {
    const r = activityRun(box, [...TURN1, ...TURN2], [], { GENESEED_NO_USAGE: '1' });
    assert.match(r.out, /Context Economy/);
  });
});

const QUIET_ROWS = [
  ['a turn with no oversized result', [...TURN2.slice(0, 1), TURN2[3], TURN2[4], said('ok')], []],
  ['--no-context-gate', [...TURN1, ...TURN2], ['--no-context-gate']],
  ['Bob reads no UserPromptSubmit stdout', [...TURN1, ...TURN2], ['--host', 'bob']],
];
for (const [what, lines, extra] of QUIET_ROWS) {
  test(`activity prints nothing: ${what}`, () => {
    withInstall((box) => {
      const r = activityRun(box, lines, extra);
      assert.equal(r.rc, 0, r.err);
      assert.equal(r.out, '');
    });
  });
}

// cmdActivity was reordered so the note runs before the usage switch: the switch must still
// silence the slash counter. Both directions, so a gate that never counts cannot pass.
test('GENESEED_NO_USAGE still silences the typed /<skill> counter', () => {
  for (const [off, counted] of [[false, true], [true, false]]) {
    withInstall(({ root, work, env }) => {
      fs.mkdirSync(path.join(root, 'skills', 'develop'), { recursive: true });
      fs.writeFileSync(path.join(root, 'skills', 'develop', 'SKILL.md'), '---\nname: develop\n---\n');
      const stdin = JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: work, prompt: '/develop now' });
      const r = hook(['activity', '--root', root], stdin, { env: { ...env, ...(off ? { GENESEED_NO_USAGE: '1' } : {}) }, cwd: work });
      assert.equal(r.rc, 0, r.err);
      assert.equal(fs.existsSync(path.join(root, 'notebook', 'usage.jsonl')), counted, `GENESEED_NO_USAGE ${off ? 'set' : 'unset'}`);
    });
  }
});
