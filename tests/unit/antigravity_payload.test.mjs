// Google Antigravity's PreToolUse payload, lifted into the Claude shape every gate reads
// (js/hosts/antigravity-payload.mjs). The fixtures are the payloads a real `agy` 1.5.20 sent
// (spike, 2026-11): `toolCall: { name, args }` with PascalCase argument names, the session as
// `conversationId`. The tool vocabulary changes between sessions (`read_file`/`write_file`/
// `edit_file` in one, `view_file`/`write_to_file`/`replace_file_content`/… in another), so a name
// this table does not know is still evaluated when it carries a path or a command: a gate that
// deferred on it would fail open on the next session's vocabulary.
//
// Every body field (`Content`, `CodeContent`, `Replacement`, `ReplacementContent`) lands under a
// lowercase key, whatever the tool: Law I's secret scan reads `content`/`new_string` and nothing
// else, so a body left PascalCase is a credential written past it.
import test from 'node:test';
import assert from 'node:assert/strict';

import { agDecision } from '../../js/hosts/hooks-prims.mjs';
import { fromAntigravity, toolOf } from '../../js/hosts/antigravity-payload.mjs';
import { RULE_PATH_KEYS } from '../../js/hosts/hooks-gate.mjs';

const WS = 'C:\\Users\\me\\proj';
const measured = (name, args, extra = {}) => ({
  artifactDirectoryPath: 'C:\\Users\\me\\.gemini\\artifacts', conversationId: '0b9e-uuid',
  cwd: WS, hookEventName: 'PreToolUse', lastUserInput: 'do it', modelName: 'm', stepIdx: 3,
  toolCall: { args, id: 'call_1', name }, transcriptPath: 'C:\\t.jsonl', workspacePaths: [WS], ...extra,
});

test('the session keys map to Claude names, and every other key is kept', () => {
  const p = fromAntigravity(measured('read_file', { Path: `${WS}\\note.txt` }));
  assert.equal(p.session_id, '0b9e-uuid');
  assert.equal(p.transcript_path, 'C:\\t.jsonl');
  assert.equal(p.hook_event_name, 'PreToolUse');
  assert.equal(p.cwd, WS);
  assert.equal(p.stepIdx, 3);
  assert.deepEqual(p.workspacePaths, [WS]);
  assert.equal(p.toolCall.id, 'call_1');
});

test('the measured calls: read_file, write_file, edit_file, run_command', () => {
  const read = fromAntigravity(measured('read_file', { Path: `${WS}\\note.txt` }));
  assert.equal(read.tool_name, 'Read');
  assert.equal(read.tool_input.file_path, `${WS}\\note.txt`);
  // A relative path is the workspace's (final review F1): the hook's own cwd is `<ws>\.agents`.
  const write = fromAntigravity(measured('write_file', { Content: 'hi', Path: 'a.txt' }));
  assert.equal(write.tool_name, 'Write');
  assert.deepEqual([write.tool_input.file_path, write.tool_input.content], [`${WS}\\a.txt`, 'hi']);
  const edit = fromAntigravity(measured('edit_file', { Path: 'a.txt', Target: 'hi', Replacement: 'hello' }));
  assert.equal(edit.tool_name, 'Edit');
  assert.deepEqual([edit.tool_input.file_path, edit.tool_input.old_string, edit.tool_input.new_string],
    [`${WS}\\a.txt`, 'hi', 'hello']);
  const args = { CommandLine: 'echo done', WaitMsBeforeAsync: 500, toolSummary: 'echo' };
  assert.equal(fromAntigravity(measured('run_command', args), 'win32').tool_name, 'PowerShell');
  const sh = fromAntigravity(measured('run_command', args), 'linux');
  assert.equal(sh.tool_name, 'Bash');
  assert.equal(sh.tool_input.command, 'echo done');
});

test('each row of the tool map', () => {
  const rows = [
    // [name, args, tool_name, expected tool_input subset]
    ['write_to_file', { TargetFile: 'b.txt', CodeContent: 'x' }, 'Write', { file_path: 'b.txt', content: 'x' }],
    ['replace_file_content', { TargetFile: 'b.txt', TargetContent: 'o', ReplacementContent: 'n' }, 'Edit',
      { file_path: 'b.txt', old_string: 'o', new_string: 'n' }],
    ['multi_replace_file_content', { TargetFile: 'b.txt', ReplacementChunks: [
      { TargetContent: 'o1', ReplacementContent: 'n1' }, { TargetContent: 'o2', ReplacementContent: 'n2' }] }, 'MultiEdit',
      { file_path: 'b.txt', edits: [{ old_string: 'o1', new_string: 'n1' }, { old_string: 'o2', new_string: 'n2' }] }],
    ['sed_file', { TargetFile: 'c.txt', Pattern: 's/a/b/' }, 'Edit', { file_path: 'c.txt', Pattern: 's/a/b/' }],
    ['notebook_edit', { AbsolutePath: 'n.ipynb', CellId: '3' }, 'Edit', { file_path: 'n.ipynb', CellId: '3' }],
    ['sed_file', { Path: 'p.txt', TargetFile: 'q.txt' }, 'Edit', { file_path: 'p.txt' }],
    ['view_file', { AbsolutePath: 'v.txt' }, 'Read', { file_path: 'v.txt' }],
    ['invoke_subagent', { Prompt: 'go', Role: 'r', TypeName: 't' }, 'Task', { prompt: 'go' }],
    ['send_message', { Message: 'm', Recipient: 'r' }, 'send_message', { Message: 'm', Recipient: 'r' }],
    ['manage_subagents', { Action: 'list' }, 'manage_subagents', { Action: 'list' }],
  ];
  for (const [name, args, tool, want] of rows) {
    const { tool_name, tool_input } = toolOf(name, args, 'linux');
    assert.equal(tool_name, tool, name);
    for (const [k, v] of Object.entries(want)) assert.deepEqual(tool_input[k], v, `${name}.${k}`);
  }
});

test('an unknown tool with a path or a command is evaluated, never deferred', () => {
  const p = fromAntigravity(measured('future_writer', { Path: 'x.txt' }));
  assert.equal(p.tool_name, 'future_writer');
  // The path the gates read is the workspace's (F1); the argument stays as the host sent it.
  assert.equal(p.tool_input.file_path, `${WS}\\x.txt`);
  assert.equal(p.tool_input.Path, 'x.txt');
  assert.equal(toolOf('future_viewer', { TargetFile: 'y.txt' }).tool_input.file_path, 'y.txt');
  const shell = toolOf('future_shell', { CommandLine: 'git push' }, 'linux');
  assert.deepEqual([shell.tool_name, shell.tool_input.command], ['Bash', 'git push']);
  // Its args as given; its key is text and a path candidate too (review round 4, ruling R1-R2).
  assert.deepEqual(toolOf('mystery', { A: 1 }).tool_input, { A: 1, content: 'A', agy_candidates: ['A'] });
});

test('every PascalCase body lands under the key the secret scan reads, for every tool', () => {
  for (const name of ['sed_file', 'notebook_edit', 'future_tool', 'write_file', 'edit_file']) {
    // An unknown-shaped tool's `content` holds its path as well (review round 3, I2), so the body
    // is asserted as one line of it.
    const lines = (args) => toolOf(name, args).tool_input.content.split('\n');
    assert.ok(lines({ Path: 'f', Content: 'C1' }).includes('C1'), `${name} Content`);
    assert.ok(lines({ Path: 'f', CodeContent: 'C2' }).includes('C2'), `${name} CodeContent`);
    assert.equal(toolOf(name, { Path: 'f', Replacement: 'R1' }).tool_input.new_string, 'R1', `${name} Replacement`);
    assert.equal(toolOf(name, { Path: 'f', ReplacementContent: 'R2' }).tool_input.new_string, 'R2',
      `${name} ReplacementContent`);
  }
  // Both spellings at once: neither is dropped.
  const both = toolOf('write_to_file', { TargetFile: 'f', Content: 'a', CodeContent: 'b' }).tool_input.content;
  assert.match(both, /a/);
  assert.match(both, /b/);
});

test('run_workflow and manage_task send_input are shell calls; run_command keeps its Cwd', () => {
  const wf = toolOf('run_workflow', { Script: 'git push -f' }, 'linux');
  assert.deepEqual([wf.tool_name, wf.tool_input.command], ['Bash', 'git push -f']);
  assert.equal(toolOf('run_workflow', { ScriptPath: './deploy.sh' }, 'linux').tool_input.command, './deploy.sh');
  const send = toolOf('manage_task', { Action: 'send_input', TaskId: 't1', Input: 'git reset --hard' }, 'linux');
  assert.equal(send.tool_name, 'Bash');
  assert.match(send.tool_input.command, /git reset --hard/);
  assert.equal(toolOf('manage_task', { Action: 'list' }, 'linux').tool_name, 'manage_task');
  // The command runs in `Cwd`, so the gates judge it there, not in the workspace.
  const abs = '/home/me/other';
  const p = fromAntigravity(measured('run_command', { CommandLine: 'git status', Cwd: abs }, { cwd: '/home/me/proj' }), 'linux');
  assert.equal(p.tool_input.cwd, abs);
  assert.equal(p.cwd, abs);
  assert.equal(p.workspace_cwd, '/home/me/proj', 'the host workspace is kept apart for the exclusion list');
  const rel = fromAntigravity(measured('run_command', { CommandLine: 'ls', Cwd: 'sub' }, { cwd: '/home/me/proj' }), 'linux');
  assert.equal(rel.cwd, '/home/me/proj/sub');
});

test('a PreToolUse payload with no readable toolCall throws (fail closed); other absences pass', () => {
  assert.throws(() => fromAntigravity({ hookEventName: 'PreToolUse', conversationId: 'c' }), /toolCall/);
  assert.throws(() => fromAntigravity({ hookEventName: 'PreToolUse', toolCall: { args: {} } }), /toolCall/);
  assert.deepEqual(fromAntigravity({}), {});
  assert.equal(fromAntigravity({ hookEventName: 'Stop', conversationId: 'c' }).session_id, 'c');
  // An already-Claude-shaped payload passes through untouched.
  const claude = { tool_name: 'Bash', tool_input: { command: 'ls' }, session_id: 's', hook_event_name: 'PreToolUse' };
  assert.deepEqual(fromAntigravity(claude), claude);
  // A toolCall with no args reads as empty args.
  assert.deepEqual(fromAntigravity({ toolCall: { name: 'read_file' } }).tool_input, {});
});

// The verdict dialect: Antigravity's PreToolUse reads only `decision`/`reason` (protojson), and
// a plain `ask` was let through in headless `-p`, so the gate never writes one.
test('agDecision: the two verdicts, ASCII-escaped like every other gate document', () => {
  assert.equal(agDecision('deny', 'no'), '{"decision":"deny","reason":"no"}\n');
  assert.equal(agDecision('force_ask', 'a — b'), '{"decision":"force_ask","reason":"a \\u2014 b"}\n');
  assert.throws(() => agDecision('ask', 'x'), /force_ask/);
});

// Review round 1 (C1, C2, I1).
test('the read allowlist marks a read; any other name is not one', () => {
  for (const name of ['read_file', 'view_file', 'list_dir', 'grep_search', 'read_url_content', 'browser_get_dom']) {
    assert.equal(fromAntigravity({ toolCall: { name, args: { Path: 'x' } } }).agy_read, true, name);
  }
  for (const name of ['create_file', 'write_file', 'future_viewer', 'run_command']) {
    assert.equal(fromAntigravity({ toolCall: { name, args: { Path: 'x', CommandLine: 'ls' } } }).agy_read, false, name);
  }
  // The marker is the lift's alone: one the payload carried is never believed.
  assert.equal(fromAntigravity({ agy_read: true, toolCall: { name: 'create_file', args: { Path: 'x' } } }).agy_read, false);
  assert.equal('agy_read' in fromAntigravity({ agy_read: true, tool_name: 'Write', tool_input: {} }), false);
});

test('an unknown tool: every string at any depth is content, every path-like key a path', () => {
  const ti = toolOf('call_mcp_tool', { ServerName: 's', Arguments: { file_path: 'a.txt', nested: [{ text: 'deep' }] }, Text: 't' }).tool_input;
  assert.equal(ti.file_path, 'a.txt');
  for (const want of ['deep', 't', 's']) assert.ok(ti.content.split('\n').includes(want), want);
  // A path is never exempt from the secret scan (review round 3, I2): it is a path AND text.
  assert.ok(ti.content.split('\n').includes('a.txt'), 'a path stays in the scanned text');
  const two = toolOf('future_tool', { File: 'a', TargetFile: 'b', Body: 'x' }).tool_input;
  assert.deepEqual([two.file_path, ...two.agy_paths].sort(), ['a', 'b']);
  // Past the depth bound it cannot be read whole, so it is not judged as if it could.
  let deep = { v: 'x' };
  for (let i = 0; i < 20; i += 1) deep = { d: deep };
  assert.throws(() => toolOf('future_tool', deep), /nests its arguments deeper/);
  // A body under a lowercase key never hides a PascalCase one.
  assert.match(toolOf('write_file', { Path: 'p', content: '', Content: 'S' }).tool_input.content, /S/);
});

test('a known tool with malformed or renamed args throws (fail closed)', () => {
  for (const [name, args] of [['write_file', 'oops'], ['write_file', undefined], ['write_to_file', { CodeContent: 'x' }],
    ['run_command', { Command: 'ls' }], ['edit_file', { Target: 'a' }], ['sed_file', {}], ['run_command', ['ls']],
    ['future_tool', 'oops'], ['run_workflow', {}]]) {
    assert.throws(() => toolOf(name, args), /Antigravity/, `${name} ${JSON.stringify(args)}`);
  }
  // A read that names nothing reads nothing: no throw.
  assert.deepEqual(toolOf('read_file', undefined).tool_input, {});
});

// Review round 2 (C2b): the rule gate's own path keys, in any case or spelling, name an unknown
// tool's files; `agy_unknown` marks the tools the map does not know, for the pathless secret scan.
test("an unknown tool's path keys include every form of the rule gate's RULE_PATH_KEYS", () => {
  const ti = toolOf('future_tool', { Destination: 'd', NewPath: 'n', OutputFile: 'o', dest: 'e', Source: 's', Body: 'b' },
    'linux', RULE_PATH_KEYS).tool_input;
  assert.deepEqual([ti.file_path, ...(ti.agy_paths || [])].sort(), ['d', 'e', 'n', 'o', 's']);
  // Every value, and since review round 4 every key (ruling R1), is scanned text.
  assert.deepEqual(ti.content.split('\n').sort(),
    ['Body', 'Destination', 'NewPath', 'OutputFile', 'Source', 'b', 'd', 'dest', 'e', 'n', 'o', 's']);
  for (const k of RULE_PATH_KEYS) {
    const pascal = k.split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join('');
    assert.equal(toolOf('future_tool', { [pascal]: 'x' }, 'linux', RULE_PATH_KEYS).tool_input.file_path, 'x', pascal);
  }
});

test('agy_unknown marks a tool neither read nor known, and is never believed from the payload', () => {
  const lift = (name, args, extra = {}) => fromAntigravity({ ...extra, toolCall: { name, args } }, 'linux');
  assert.equal(lift('create_file', { Text: 't' }).agy_unknown, true);
  assert.equal(lift('call_mcp_tool', {}).agy_unknown, true);
  assert.equal(lift('write_file', { Path: 'p', Content: 'c' }).agy_unknown, false);
  assert.equal(lift('view_file', { Path: 'p' }).agy_unknown, false);
  assert.equal(lift('run_command', { CommandLine: 'ls' }, { agy_unknown: true }).agy_unknown, false);
  assert.equal('agy_unknown' in fromAntigravity({ agy_unknown: true, tool_name: 'Write', tool_input: {} }), false);
});

test('a value read as a path stays in the text the secret scan reads (I2)', () => {
  const ti = toolOf('future_tool', { Path: 'src/a.js', Profile: 'P', Keyfile: 'K', Destination: 'D' }, 'linux', RULE_PATH_KEYS).tool_input;
  for (const v of ['src/a.js', 'P', 'K', 'D']) assert.ok(ti.content.split('\n').includes(v), v);
  assert.equal(ti.file_path, 'src/a.js');
});

// Review round 4 (controller ruling R1-R2): a tool neither read nor known is read WHOLE. Every
// string of its `toolCall` but `name` and `id` (values AND object keys, at any depth to the cap)
// joins the scanned text, and each is a path candidate (`agy_candidates`) for the gate-config,
// External Gate and rule-store checks; a string that is no path simply matches nothing there.
test('an unknown tool: every key and value of its toolCall is text and a path candidate (R1, R2)', () => {
  const p = fromAntigravity({ toolCall: { name: 'future_tool', id: 'call_9', args: { Json: { KeyName: 1 }, Uri: 'u' },
    Extra: { Sibling: 's' } } }, 'linux', RULE_PATH_KEYS);
  const lines = p.tool_input.content.split('\n');
  for (const want of ['Json', 'KeyName', 'Uri', 'u', 'Extra', 'Sibling', 's']) {
    assert.ok(lines.includes(want), want);
    assert.ok(p.tool_input.agy_candidates.includes(want), `${want} is a candidate`);
  }
  // The call's own name and id are the host's, not the tool's arguments.
  for (const not of ['future_tool', 'call_9']) assert.ok(!lines.includes(not), not);
  // A named path keeps its place: `file_path` is never an arbitrary string.
  const named = fromAntigravity({ toolCall: { name: 'future_tool', args: { Body: 'b', Path: 'src/a.js' } } }, 'linux', RULE_PATH_KEYS);
  assert.equal(named.tool_input.file_path, 'src/a.js');
  // A known tool keeps its map (R3): no candidates, its keys are not text.
  const known = fromAntigravity({ toolCall: { name: 'write_file', args: { Path: 'p', Content: 'c' } } }, 'linux', RULE_PATH_KEYS);
  assert.equal(known.tool_input.content, 'c');
  assert.equal('agy_candidates' in known.tool_input, false);
  // Length never drops a candidate here: padding can hide a real path (`./` x 17 000 + a gate file),
  // so only the gate, on the resolved form, says which can name a file.
  const long = 'a'.repeat(40_000);
  const big = fromAntigravity({ toolCall: { name: 'future_tool', args: { Body: long } } }, 'linux').tool_input;
  assert.ok(big.content.includes(long));
  assert.ok(big.agy_candidates.includes(long));
});

test('the depth cap holds for the whole toolCall; past it, or past the string cap, the lift throws', () => {
  const nest = (n) => { let d = 'x'; for (let i = 0; i < n; i += 1) d = { d }; return d; };
  // `args` is level 0: a string twelve levels into it is read (the cap, as before round 4); thirteen throws.
  assert.ok(fromAntigravity({ toolCall: { name: 'future_tool', args: nest(12) } }).tool_input.content.split('\n').includes('x'));
  assert.throws(() => fromAntigravity({ toolCall: { name: 'future_tool', args: nest(13) } }), /deeper/);
  // A sibling of `args` is bound as if it were one of its keys: `More` is level 1, as `args.More` is.
  assert.ok(fromAntigravity({ toolCall: { name: 'future_tool', args: {}, More: nest(11) } }).tool_input.content.split('\n').includes('x'));
  assert.throws(() => fromAntigravity({ toolCall: { name: 'future_tool', args: {}, More: nest(12) } }), /deeper/);
  const many = Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`k${i}`, `v${i}`]));
  assert.ok(fromAntigravity({ toolCall: { name: 'future_tool', args: Object.fromEntries(Array.from({ length: 1000 },
    (_, i) => [`k${i}`, `v${i}`])) } }).tool_input.content, 'two thousand strings are read');
  assert.throws(() => fromAntigravity({ toolCall: { name: 'future_tool', args: many } }), /more than/);
});

test('a toolCall that carries its arguments under another key than args throws (F3)', () => {
  for (const name of ['future_tool', 'write_file', 'view_file', 'run_command']) {
    assert.throws(() => fromAntigravity({ toolCall: { name, Args: { Path: 'src/a.js' } } }), /args/, name);
  }
  // Only a name and an id: a tool called with no arguments, read as empty.
  assert.deepEqual(fromAntigravity({ toolCall: { name: 'read_file', id: 'i' } }).tool_input, {});
});

// Ruling R4's backstop: every Antigravity reason leaves through `agDecision`, so a credential no
// other guard caught is masked there, in each of its places, and the rest of the reason is kept.
test('agDecision never repeats a credential-shaped string', () => {
  const key = ['AK', 'IA', 'X0X0X0X0', 'X0X0X0X0'].join('');
  const doc = agDecision('force_ask', `in ${key}, and again ${key}.`);
  assert.doesNotMatch(doc, /AKIA/);
  assert.equal(JSON.parse(doc).reason, 'in [a credential, withheld], and again [a credential, withheld].');
  assert.doesNotMatch(agDecision('deny', `-----BEGIN RSA PRIVATE KEY-----`), /PRIVATE KEY/);
  // Twice in a row: the mask keeps no state between calls.
  assert.doesNotMatch(agDecision('deny', key), /AKIA/);
  assert.doesNotMatch(agDecision('deny', key), /AKIA/);
});

// FINAL REVIEW F1. agy runs a hook in the folder of hooks.json, so a gate that resolved a relative
// path against its process cwd judged `<ws>\.agents\<path>`. The lift makes every path a gate reads
// absolute against the host's `cwd`: each path key, `agy_paths` and every `agy_candidates` entry.
// An absolute path and a `~` path (the gates expand it) stay as given; so do the args and the bodies.
test('every path a gate reads is the workspace\'s, never the hook cwd\'s (F1)', () => {
  const at = (rel) => `${WS}\\${rel}`;
  const home = '~/.gemini/config/hooks.json';
  const abs = 'D:\\elsewhere\\x.txt';
  const u = fromAntigravity(measured('future_tool', { Uri: '.agents/hooks.json', Path: 'a.txt', OutputFile: 'b.txt',
    destination: 'c.txt', Home: home, Abs: abs }), 'win32', RULE_PATH_KEYS).tool_input;
  assert.equal(u.file_path, at('a.txt'));
  assert.deepEqual(u.agy_paths, [at('b.txt'), at('c.txt')]);
  assert.equal(u.destination, at('c.txt'), 'a lowercase rule key the args carried');
  assert.ok(u.agy_candidates.includes(at('.agents/hooks.json')), 'a candidate under no path key');
  assert.ok(u.agy_candidates.includes(home), 'a ~ path is left for the gates to expand');
  assert.ok(u.agy_candidates.includes(abs), 'an absolute path stays as given');
  assert.ok(!u.agy_candidates.includes('.agents/hooks.json'), 'no relative candidate is left');
  assert.equal(u.Path, 'a.txt', 'the argument stays as the host sent it');
  assert.ok(u.content.split('\n').includes('.agents/hooks.json'), 'the body the secret scan reads is untouched');
  // No `ruleKeys` passed: the lift's own path keys still move.
  assert.equal(fromAntigravity(measured('write_file', { Path: 'a.txt', Content: 'x' })).tool_input.file_path, at('a.txt'));
  // A shell `Cwd` moves where the command runs, never what a named path is relative to.
  const sh = fromAntigravity(measured('future_shell', { CommandLine: 'x', Cwd: 'sub', Path: 'a.txt' }), 'linux', RULE_PATH_KEYS);
  assert.equal(sh.cwd, at('sub'));
  assert.equal(sh.tool_input.file_path, at('a.txt'));
  // With no absolute workspace there is nothing to resolve against: as given.
  for (const cwd of [undefined, 'rel\\ws']) {
    assert.equal(fromAntigravity(measured('write_file', { Path: 'a.txt', Content: 'x' }, { cwd })).tool_input.file_path, 'a.txt');
  }
});

// Gemini review F2: `call_mcp_tool` keeps the closed unknown-tool reading and gains the MCP tool's
// shell keys at the top, `CommandLine` as `command`; an `Arguments` string is JSON, or it throws.
// Its `Cwd` stays inside: the shell is judged where the host says, never where an MCP argument does.
test('call_mcp_tool lifts the shell keys of its Arguments (F2)', () => {
  const lift = (Arguments) => fromAntigravity(measured('call_mcp_tool', { ServerName: 's', ToolName: 't', Arguments }), 'linux');
  const p = lift({ language: 'shell', code: 'git status', Cwd: 'elsewhere' });
  assert.deepEqual([p.tool_input.language, p.tool_input.code, p.agy_unknown, p.cwd], ['shell', 'git status', true, WS]);
  assert.match(p.tool_input.content, /git status/, 'still read whole');
  assert.equal(lift({ CommandLine: 'git log' }).tool_input.command, 'git log');
  assert.equal(lift({ command: 'a', CommandLine: 'b' }).tool_input.command, 'a');
  assert.deepEqual(lift({ commands: ['x'] }).tool_input.commands, ['x']);
  assert.equal(lift(JSON.stringify({ code: 'c', language: 'bash' })).tool_input.code, 'c');
  assert.equal(lift({ query: 'q' }).tool_input.command, undefined);
  assert.throws(() => lift('{nope'), /not JSON/);
});

// Gemini review F3: the shell `Cwd` lands in `tool_input.cwd` already joined, so no reader joins it twice.
test('a relative run_command Cwd is joined once, into payload.cwd and tool_input.cwd (F3)', () => {
  const p = fromAntigravity(measured('run_command', { CommandLine: 'ls', Cwd: '.geneseed' }), 'linux');
  assert.deepEqual([p.cwd, p.tool_input.cwd, p.workspace_cwd], [`${WS}\\.geneseed`, `${WS}\\.geneseed`, WS]);
});

// Gemini review F1: `run_workflow` is Python. Still a shell line, now also read whole and marked
// `agy_unknown`; `ScriptPath` is the script it runs, so it is a candidate, never the call's file.
test('run_workflow is read whole, marked agy_unknown, and names no file of its own (F1)', () => {
  const p = fromAntigravity(measured('run_workflow', { ScriptPath: 'w.py', Args: { key: 'v' } }), 'linux');
  assert.equal(p.tool_name, 'Bash');
  assert.equal(p.agy_unknown, true);
  assert.equal(p.tool_input.file_path, undefined);
  assert.equal(p.tool_input.agy_paths, undefined);
  assert.match(p.tool_input.content, /\bv\b/);
  assert.ok(p.tool_input.agy_candidates.includes(`${WS}\\w.py`));
  const rc = fromAntigravity(measured('run_command', { CommandLine: 'ls' }), 'linux');
  assert.equal(rc.agy_unknown, false, 'run_command does not move');
});

// Gemini review F9: `invoke_subagent` names its agent in `TypeName`; it lands as Claude's
// `subagent_type`, so the usage count records the agent, not `general-purpose`.
test('invoke_subagent carries its TypeName as subagent_type, for the usage count (F9)', async () => {
  const { usageOf } = await import('../../js/hosts/usage.mjs');
  const p = fromAntigravity(measured('invoke_subagent', { Prompt: 'x', Role: 'r', TypeName: 'reviewer' }), 'linux');
  assert.equal(p.tool_input.subagent_type, 'reviewer');
  assert.equal(usageOf(p).name, 'reviewer');
  assert.equal(fromAntigravity(measured('invoke_subagent', { Prompt: 'x' }), 'linux').tool_input.subagent_type, undefined);
});
