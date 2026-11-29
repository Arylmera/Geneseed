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
  const write = fromAntigravity(measured('write_file', { Content: 'hi', Path: 'a.txt' }));
  assert.equal(write.tool_name, 'Write');
  assert.deepEqual([write.tool_input.file_path, write.tool_input.content], ['a.txt', 'hi']);
  const edit = fromAntigravity(measured('edit_file', { Path: 'a.txt', Target: 'hi', Replacement: 'hello' }));
  assert.equal(edit.tool_name, 'Edit');
  assert.deepEqual([edit.tool_input.file_path, edit.tool_input.old_string, edit.tool_input.new_string],
    ['a.txt', 'hi', 'hello']);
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
  assert.equal(p.tool_input.file_path, 'x.txt');
  assert.equal(p.tool_input.Path, 'x.txt');
  assert.equal(toolOf('future_viewer', { TargetFile: 'y.txt' }).tool_input.file_path, 'y.txt');
  const shell = toolOf('future_shell', { CommandLine: 'git push' }, 'linux');
  assert.deepEqual([shell.tool_name, shell.tool_input.command], ['Bash', 'git push']);
  assert.deepEqual(toolOf('mystery', { A: 1 }).tool_input, { A: 1 });
});

test('every PascalCase body lands under the key the secret scan reads, for every tool', () => {
  for (const name of ['sed_file', 'notebook_edit', 'future_tool', 'write_file', 'edit_file']) {
    const c = toolOf(name, { Path: 'f', Content: 'C1' }).tool_input;
    assert.equal(c.content, 'C1', `${name} Content`);
    assert.equal(toolOf(name, { Path: 'f', CodeContent: 'C2' }).tool_input.content, 'C2', `${name} CodeContent`);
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
