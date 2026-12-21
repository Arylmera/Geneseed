/**
 * Antigravity emit: the whole carrier file stays under the cap whatever the user wrote around the
 * block, and a carrier that shrinks prunes the rules file it no longer needs.
 *
 * The project carrier is `.agents/AGENTS.md`, in the layer (`carrierInLayer`, like OpenClaude's
 * `.openclaude/CLAUDE.md`; real `agy` 1.5.20 loads it). The root `AGENTS.md` is Bob's or the user's:
 * a project emit never writes it, so the user's text there no longer counts against the cap, and an
 * earlier emit's block there is taken back on the next one, unless Bob still claims the file.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { cellEnv, makeSandbox } from '../helpers/sandbox.mjs';
import { managedBlockRead, managedBlockWrite } from '../../js/lib/managed-block-file.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const DRIVER = path.join(ROOT, 'bin', 'build-driver.mjs');
const sb = makeSandbox('agy-emit-');
after(() => sb.cleanup());

const lf = (p) => readFileSync(p, 'utf8').split('\r\n').join('\n');
// The cap is on the file as written: CRLF line endings count on Windows.
const size = (p) => readFileSync(p).length;
const MANIFEST = '.geneseed-manifest.json';

function emitAs(host, out) {
  const home = path.join(sb.path, 'home');
  mkdirSync(home, { recursive: true });
  const r = spawnSync(process.execPath, [DRIVER, '--emit', host, '--theme', 'neutral', '--out', out],
    { cwd: ROOT, env: cellEnv(home), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  return r;
}
const emit = (out) => emitAs('antigravity', out);

test('the user prose around the block counts against .agents/AGENTS.md, and a shrink prunes the old chunk', () => {
  const out = path.join(sb.path, 'repo');
  const layer = path.join(out, '.agents');
  mkdirSync(layer, { recursive: true });
  const agents = path.join(layer, 'AGENTS.md');
  // ~19 200 bytes: with the lean carrier at ~28 KB, AGENTS.md keeps ~3 KB of it under its cap and
  // the rest overflows one 22 KB rules file, so the carrier needs a third file.
  const prose = `# My own notes\n${'my own line of notes that stays\n'.repeat(600)}`;
  writeFileSync(agents, prose);
  emit(out);

  const first = lf(agents);
  assert.ok(first.startsWith(prose), 'the user text must survive in front of the block');
  assert.ok(size(agents) <= 22_000, `AGENTS.md is ${size(agents)} bytes`);
  const rules = path.join(layer, 'rules');
  assert.ok(existsSync(path.join(rules, 'geneseed-2.md')) && existsSync(path.join(rules, 'geneseed-3.md')),
    'with 19 200 bytes of user prose the carrier needs three files');
  for (const n of ['geneseed-2.md', 'geneseed-3.md']) {
    assert.ok(size(path.join(rules, n)) <= 22_000, `${n} is ${size(path.join(rules, n))} bytes`);
  }

  // The user clears their prose: the carrier fits in two files, and the third is retired.
  writeFileSync(agents, first.slice(prose.length));
  emit(out);
  assert.ok(existsSync(path.join(rules, 'geneseed-2.md')));
  assert.ok(!existsSync(path.join(rules, 'geneseed-3.md')), 'a retired chunk file must be pruned');
});

test('a .agents/AGENTS.md already past the cap leaves the block empty and says so on stderr', () => {
  const out = path.join(sb.path, 'oversize');
  mkdirSync(path.join(out, '.agents'), { recursive: true });
  const agents = path.join(out, '.agents', 'AGENTS.md');
  writeFileSync(agents, 'a line the user wrote and keeps\n'.repeat(900)); // ~28 800 bytes
  const r = emit(out);
  assert.ok(r.stderr.includes('outside the Geneseed block') && r.stderr.includes(agents), r.stderr);
  assert.ok(!lf(agents).includes('## 1. '), 'chunk 1 must be empty, not one stray character of the carrier');
  assert.ok(existsSync(path.join(out, '.agents', 'rules', 'geneseed-2.md')));
});

test('the root AGENTS.md is the user\'s: never written, and its size does not shrink chunk 1', () => {
  const out = path.join(sb.path, 'root-prose');
  mkdirSync(out, { recursive: true });
  const root = path.join(out, 'AGENTS.md');
  const prose = 'a line the user wrote and keeps\n'.repeat(900); // past the cap on its own
  writeFileSync(root, prose);
  const r = emit(out);
  assert.equal(readFileSync(root, 'utf8'), prose, 'the root AGENTS.md changed');
  assert.ok(!r.stderr.includes('outside the Geneseed block'), r.stderr);
  assert.ok(lf(path.join(out, '.agents', 'AGENTS.md')).includes('## 1. '), 'chunk 1 lost room to a file it is not in');
});

test('an earlier emit\'s block in the root AGENTS.md is taken back on re-emit, the user text kept', () => {
  const out = path.join(sb.path, 'migrate');
  mkdirSync(out, { recursive: true });
  emit(out);
  // The layout before the carrier moved: the block at the root, recorded as `../AGENTS.md`.
  const root = path.join(out, 'AGENTS.md');
  writeFileSync(root, 'my own root notes\n');
  managedBlockWrite(root, 'the block an earlier emit wrote\n');
  const man = path.join(out, '.agents', MANIFEST);
  const data = JSON.parse(readFileSync(man, 'utf8'));
  data.managed.claude_md = { rel: '../AGENTS.md' };
  writeFileSync(man, JSON.stringify(data, null, 2));
  emit(out);
  assert.equal(managedBlockRead(root), null, 'the old root block was left behind');
  assert.ok(lf(root).includes('my own root notes'), 'the user text around the old block went with it');
  assert.notEqual(managedBlockRead(path.join(out, '.agents', 'AGENTS.md')), null);
  assert.equal(JSON.parse(readFileSync(man, 'utf8')).managed.claude_md.rel, 'AGENTS.md');
});

test('the old root block stays while a Bob install still claims the root AGENTS.md', () => {
  const out = path.join(sb.path, 'migrate-bob');
  mkdirSync(out, { recursive: true });
  emitAs('bob', out);
  emit(out);
  const root = path.join(out, 'AGENTS.md');
  const bob = readFileSync(root, 'utf8');
  const man = path.join(out, '.agents', MANIFEST);
  const data = JSON.parse(readFileSync(man, 'utf8'));
  data.managed.claude_md = { rel: '../AGENTS.md' };
  writeFileSync(man, JSON.stringify(data, null, 2));
  emit(out);
  assert.equal(readFileSync(root, 'utf8'), bob, 'Bob\'s block went with the antigravity re-emit');
});

// Gemini review F4: agy's agent frontmatter takes `tools`, a native ALLOWLIST (an agent without one
// gets a small read-only default: agy's own migrate-agent-settings skill); `disallowedTools` is
// Claude's and undocumented there. So each agent's allowlist is DERIVED from its Claude restrictions,
// each Claude tool to ONE canonical agy name per tool (agy's `init` list; two names for one tool stop
// the agent from starting, measured 2026-11-30): a writer gets the file tools,
// the shell, the web and sub-agents; a `Read-only` agent the reads and web search (`claudeDenied`
// denies it WebFetch, never WebSearch; Claude's own allowlist for it is `claudeAllowed`, which agy
// does not read), plus the shell or a page fetch only where its spec opts in
// (`<!-- bash: allow -->`, `<!-- webfetch: allow -->`).
const READS = ['view_file', 'list_dir', 'find_by_name', 'grep_search'];
const WRITES = ['write_to_file', 'replace_file_content', 'multi_replace_file_content'];
const SHELL = ['run_command', 'manage_task'];
const FETCH = ['read_url_content'];
const SEARCH = ['search_web'];
const SUB = ['invoke_subagent'];
test('agy agents carry a tools allowlist derived from their Claude restrictions, and no disallowedTools (F4)', () => {
  const out = path.join(sb.path, 'agents');
  mkdirSync(out, { recursive: true });
  emit(out);
  const fm = (stem) => lf(path.join(out, '.agents', 'agents', `${stem}.md`)).split('\n---\n')[0];
  for (const [stem, tools] of [
    ['developer', [...READS, ...WRITES, ...SHELL, ...FETCH, ...SEARCH, ...SUB]],
    ['reviewer', [...READS, ...SHELL, ...SEARCH]],
    ['researcher', [...READS, ...FETCH, ...SEARCH]],
    // A seat with no marker. Claude now gives read-only seats a `tools:` allowlist of its own
    // (`claudeAllowed`); agy's list still derives from `claudeDenied`, so this row pins that the
    // switch left agy alone: reads and web search, and never `call_mcp_tool`.
    ['skeptic', [...READS, ...SEARCH]],
  ]) {
    const head = fm(stem);
    assert.ok(head.split('\n').includes(`tools: [${tools.join(', ')}]`), `${stem}: ${head}`);
    assert.doesNotMatch(head, /disallowedTools/, stem);
  }
});

// The names agy 1.5.20 listed in its stream-json `init` event (2026-11-30, no model call). Every name the
// table grants is one of them, and none appears twice: an agent naming a tool twice never starts.
const AGY_INIT_TOOLS = ['ask_custom_permission', 'ask_permission', 'ask_question', 'call_mcp_tool', 'command_status',
  'define_subagent', 'find_by_name', 'finish', 'generate_image', 'grep_search', 'invoke_subagent', 'list_dir',
  'list_permissions', 'list_resources', 'manage_inbox', 'manage_subagents', 'manage_task', 'multi_replace_file_content',
  'notebook_edit', 'notebook_execution', 'read_resource', 'read_url_content', 'replace_file_content', 'run_command',
  'run_workflow', 'schedule', 'search_web', 'sed_file', 'send_command_input', 'send_message', 'view_file', 'wait',
  'write_to_file'];
test('the agy tool table names each tool once, by a name agy lists (F4)', async () => {
  const { AGY_TOOL_GROUPS } = await import('../../js/hosts/native.mjs');
  const names = AGY_TOOL_GROUPS.flatMap(([, agy]) => agy);
  assert.equal(new Set(names).size, names.length, 'a name in two groups');
  for (const n of names) assert.ok(AGY_INIT_TOOLS.includes(n), `${n} is not in agy's init list`);
});
