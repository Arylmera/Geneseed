/**
 * `token_report.mjs --baseline`: the exact first-turn context of every session in one project.
 *
 * The fixture is a project folder of hand-written transcripts, one per rule, in a sandboxed
 * CLAUDE_CONFIG_DIR. Every expected figure is the sum of the usage fields written in that
 * session (input + cache read + cache creation of its FIRST main-thread request), so each row
 * below can be checked by hand against the fixture.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { cellEnv, homeOverrides, makeSandbox } from '../helpers/sandbox.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const SCRIPT = path.join(ROOT, 'src', 'skills', 'token-report', 'scripts', 'token_report.mjs');

const line = (o) => JSON.stringify(o);
const meta = (ts, entrypoint, version) => ({ timestamp: ts, entrypoint, version });
const user = (m, text) => line({ type: 'user', ...m, message: { role: 'user', content: text } });
const reply = (m, model, usage, id, extra = {}) => line({ type: 'assistant', ...m, requestId: `req_${id}`, ...extra,
  message: { role: 'assistant', id: `msg_${id}`, model, usage, content: [{ type: 'text', text: 'ok' }] } });
const use = (input, read, create) => ({ input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: create, output_tokens: 9 });

const OPUS = 'claude-opus-5-5';
const M1 = meta('2026-12-01T10:00:00Z', 'cli', '1.0.0');
const M2 = meta('2026-12-02T10:00:00Z', 'cli', '1.0.1');
const M4 = meta('2026-12-04T10:00:00Z', 'sdk-cli', '1.0.1');
const M7 = meta('2026-12-03T10:00:00Z', 'cli', '1.0.1');

// The tools a request carried whole, as the host records them (`api-request-shape`), and the
// deferred list (`deferred_tools_delta`). A tool definition `{"name": "T", "description": "<d>"}`
// is 32 characters plus its description, written as Python's json.dumps spaces it: a 3 968-char
// description makes it 4 000 characters, 1 000 tokens. `nestedTool` carries, inside its schema, an
// object that also has a `name` and a `description` (62 more characters:
// `, "input_schema": {"inner": {"name": "n", "description": "d"}}`), which is part of the tool and
// must not be counted again as a tool of its own: its description is 62 shorter, so it is 4 000 too.
const tool = (name) => ({ name, description: 'x'.repeat(3968 + 1 - name.length) });
const nestedTool = (name) => ({ name, description: 'x'.repeat(3968 + 1 - name.length - 62),
  input_schema: { inner: { name: 'n', description: 'd' } } });
const shape = (m, tools) => line({ type: 'api-request-shape', ...m, shape: { system: [{ text: 's' }], tools } });
const deferred = (m, addedNames, pendingMcpServers = []) => line({ type: 'attachment', ...m,
  attachment: { type: 'deferred_tools_delta', addedNames, pendingMcpServers } });

// file -> lines. Each comment says the rule the session holds.
const SESSIONS = {
  // The plain session: 10 + 50 000 + 1 000 = 51 010, the cli·opus floor. "hello" is 5 chars, 1 token.
  // Two tools loaded whole (2 000 tokens), one an MCP server's (`ctx`); `lin` deferred; one
  // server still connecting. `Monitor` is no MCP tool and names no server.
  's1.jsonl': [deferred(M1, ['Monitor', 'mcp__lin__a', 'mcp__lin__b'], ['claude.ai X']),
    shape(M1, [nestedTool('T'), tool('mcp__ctx__q')]), user(M1, 'hello'), reply(M1, OPUS, use(10, 50000, 1000), 'a')],
  // Two queued prompts before the first request: both are in it, 800 chars = 200 tokens. One MCP
  // server, deferred; no shape line, so its schemas read `?`.
  's2.jsonl': [deferred(M2, ['mcp__lin__a']), user(M2, 'p'.repeat(400)), user(M2, 'q'.repeat(400)),
    reply(M2, OPUS, use(0, 52000, 0), 'b')],
  // A fork of s2: the same first request, counted once.
  's3.jsonl': [deferred(M2, ['mcp__lin__a']), user(M2, 'p'.repeat(400)), user(M2, 'q'.repeat(400)),
    reply(M2, OPUS, use(0, 52000, 0), 'b')],
  // Another entry point and model: its own group.
  's4.jsonl': [user(M4, 'x'), reply(M4, 'claude-sonnet-5-5', use(0, 25000, 0), 'd')],
  // No request at all.
  's5.jsonl': [line({ type: 'attachment', ...M1, attachment: { type: 'x' } })],
  // The host's own error reply: no context.
  's6.jsonl': [user(M1, 'hi'), reply(M1, '<synthetic>', use(0, 0, 0), 'f')],
  // A sub-agent's request comes first and is bigger: only the main thread's counts (53 000).
  's7.jsonl': [user(M7, 'go'), reply(M7, OPUS, use(0, 90000, 0), 'g0', { isSidechain: true }),
    reply(M7, OPUS, use(0, 53000, 0), 'g')],
};

function runBaseline(extra = []) {
  const sb = makeSandbox('tokbase-');
  try {
    const work = path.join(sb.path, 'work');
    fs.mkdirSync(work, { recursive: true });
    const config = path.join(sb.path, 'claude');
    // The project folder the report picks for this cwd, as Claude Code names it.
    const project = path.join(config, 'projects', fs.realpathSync(work).replace(/[^A-Za-z0-9]/g, '-'));
    fs.mkdirSync(project, { recursive: true });
    for (const [name, lines] of Object.entries(SESSIONS)) fs.writeFileSync(path.join(project, name), `${lines.join('\n')}\n`);
    // A sub-agent's transcript in a subfolder is never a session of its own.
    fs.mkdirSync(path.join(project, 's1', 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(project, 's1', 'subagents', 'agent-x.jsonl'), `${reply(M1, OPUS, use(0, 1, 0), 'z')}\n`);
    const home = path.join(sb.path, 'home');
    const env = { ...cellEnv(home), ...homeOverrides(home), CLAUDE_CONFIG_DIR: config };
    const r = spawnSync(process.execPath, [SCRIPT, '--baseline', '--host', 'claude', ...extra],
      { cwd: work, env, encoding: 'utf8', windowsHide: true });
    return { rc: r.status, out: r.stdout.replace(/\r\n/g, '\n'), err: r.stderr };
  } finally {
    sb.cleanup();
  }
}

test('--baseline groups the first requests by entry point and model, with floor, lower median and max', () => {
  const r = runBaseline();
  assert.equal(r.rc, 0, r.err);
  assert.match(r.out, /— 7 session\(s\), 4 with a first request\.\n/);
  // cli·opus is s1, s2 and s7 (s3 is s2's copy): 51 010, 52 000, 53 000.
  assert.ok(r.out.includes('| cli · claude-opus-5-5 | 3 | 51,010 | 52,000 | 53,000 | `s1.jsonl` |'), r.out);
  assert.ok(r.out.includes('| sdk-cli · claude-sonnet-5-5 | 1 | 25,000 | 25,000 | 25,000 | `s4.jsonl` |'), r.out);
});

test('--baseline lists the newest sessions first, the typed messages taken away as the harness estimate', () => {
  const r = runBaseline(['--limit', '100000']);
  assert.equal(r.rc, 0, r.err);
  const rows = r.out.split('\n').filter((l) => /^\| 2026-12-0\d /.test(l));
  // MCP sets lettered as the table meets them, newest first: s4 and s7 carry none (A), s2 `lin` (B),
  // s1 `ctx` loaded and `lin` deferred (C).
  assert.deepEqual(rows, [
    '| 2026-12-04 10:00 | 1.0.1 | sdk-cli | claude-sonnet-5-5 | A | 25,000 | 25.0% | ? | 25,000 |',
    // "go" is 2 chars, half a token, which rounds half to even: 0.
    '| 2026-12-03 10:00 | 1.0.1 | cli | claude-opus-5-5 | A | 53,000 | 53.0% | ? | 53,000 |',
    '| 2026-12-02 10:00 | 1.0.1 | cli | claude-opus-5-5 | B | 52,000 | 52.0% | ? | 51,800 |',
    '| 2026-12-01 10:00 | 1.0.0 | cli | claude-opus-5-5 | C | 51,010 | 51.0% | 2,000 | 51,009 |',
  ]);
});

test('--baseline lists each MCP set: the servers the first request carried, and those still connecting', () => {
  const r = runBaseline();
  assert.equal(r.rc, 0, r.err);
  const sets = r.out.split('\n').filter((l) => /^- \*\*[A-Z]\*\* — /.test(l));
  assert.deepEqual(sets, [
    '- **A** — none',
    '- **B** — lin',
    '- **C** — ctx, lin; connecting: claude.ai X',
  ]);
});

test('--baseline names each skipped session and why', () => {
  const r = runBaseline();
  assert.equal(r.rc, 0, r.err);
  assert.ok(r.out.includes("> Skipped 1 session(s): a copy of another session's first request (a fork)."), r.out);
  assert.ok(r.out.includes('> Skipped 1 session(s): no main-thread request.'), r.out);
  assert.ok(r.out.includes('> Skipped 1 session(s): first reply had no context (a host error).'), r.out);
});

test('--baseline refuses OpenCode by name, and --help lists the flag', () => {
  const sb = makeSandbox('tokbase-');
  try {
    const env = { ...cellEnv(sb.path), ...homeOverrides(sb.path) };
    const oc = spawnSync(process.execPath, [SCRIPT, '--baseline', '--host', 'opencode'], { cwd: sb.path, env, encoding: 'utf8', windowsHide: true });
    assert.equal(oc.status, 1);
    assert.match(oc.stderr, /--baseline reads Claude-shaped transcripts/);
    const help = spawnSync(process.execPath, [SCRIPT, '--help'], { cwd: sb.path, env, encoding: 'utf8', windowsHide: true });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /\[--limit LIMIT\] \[--top TOP\] \[--baseline\]/);
    assert.match(help.stdout, /\n {2}--baseline {12}the first-turn context of every session in this project/);
  } finally {
    sb.cleanup();
  }
});
