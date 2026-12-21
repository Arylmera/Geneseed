/**
 * An agent's lessons file must be the file the learn hook writes (review 2026-12-18, F5).
 *
 * Every agent's step 0 reads `{{PATH_MEMORY}}/agents/<your-name>.md`. The learn hook appends a
 * lesson to `<--memory>/agents/<name>.md` (`appendAgentLesson`, js/hosts/memory-files.mjs). On a
 * project emit an agent opens a path from the project root, so the rendered path, resolved there,
 * must be the hook's `--memory` plus `/agents`. Before the fix a project emit rendered the bare
 * `memory/agents/…`: the lessons went into `.claude/memory/agents/` and nothing read them.
 *
 * The rule skill names the same store (`{{PATH_MEMORY}}/archive/`), so it is checked here too.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { cellEnv, makeSandbox } from '../helpers/sandbox.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const DRIVER = path.join(ROOT, 'bin', 'build-driver.mjs');
const sb = makeSandbox('agent-lessons-');
after(() => sb.cleanup());
const home = path.join(sb.path, 'home');
mkdirSync(home, { recursive: true });

function emit(args) {
  const r = spawnSync(process.execPath, [DRIVER, '--theme', 'neutral', '--learn', 'standard', ...args],
    { cwd: ROOT, env: cellEnv(home), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
}

const LESSON = /`([^`\n]*)\/agents\/<your-name>\.md`/g;

/** Every lessons path the agents of `layer` render, as a set: one value means they agree. */
function lessonStores(layer) {
  const dir = path.join(layer, 'agents');
  const found = new Set();
  let files = 0;
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.md'))) {
    const hits = [...readFileSync(path.join(dir, name), 'utf8').matchAll(LESSON)].map((m) => m[1]);
    if (hits.length) files += 1;
    for (const h of hits) found.add(h);
  }
  // Fails closed: a renamed step 0 would leave nothing to compare.
  assert.ok(files >= 10, `only ${files} agent(s) under ${dir} name a lessons file`);
  return [...found];
}

/** The `--memory` argument of the learn hook wired in a settings or hooks file. */
function hookMemory(file) {
  const text = readFileSync(file, 'utf8');
  const args = new Set([...text.matchAll(/learn --memory \\"([^"\\]*(?:\\\\[^"\\]*)*)\\"/g)]
    .map((m) => m[1].replace(/\\\\/g, '\\')));
  assert.equal(args.size, 1, `expected one learn --memory in ${file}, got ${[...args].join(' | ')}`);
  return [...args][0];
}

// Project scope. The store is the host's layer folder in the project root, so each agent must read
// `<layer>/memory/agents/<your-name>.md`, and that path must be where the hook's `--memory` points.
const PROJECT = [
  // host,        layer,          rendered store,        file that wires the learn hook
  ['claude',      '.claude',      '.claude/memory',      'settings.local.json'],
  ['openclaude',  '.openclaude',  '.openclaude/memory',  'settings.local.json'],
  ['bob',         '.bob',         '.bob/memory',         'settings.json'],
  ['antigravity', '.agents',      '.agents/memory',      'hooks.json'],
];

for (const [host, layer, store, wired] of PROJECT) {
  test(`${host} project: agents read the lessons dir the learn hook writes`, () => {
    const repo = path.join(sb.path, `project-${host}`);
    mkdirSync(repo, { recursive: true });
    emit(['--emit', host, '--out', repo]);
    assert.deepEqual(lessonStores(path.join(repo, layer)), [store]);
    assert.equal(path.resolve(repo, store, 'agents'),
      path.join(hookMemory(path.join(repo, layer, wired)), 'agents'));
    // The consolidation flow lives in the memory-curator since the rule skill shed it (P2, 2026-12-21).
    const curator = readFileSync(path.join(repo, layer, 'agents', 'memory-curator.md'), 'utf8');
    assert.ok(curator.includes(`\`${store}/archive/\``), 'the memory-curator must name the same store');
  });
}

// OpenCode has no `--memory`: its learn plugin finds the store itself (`resolveMemoryDir`,
// adapters/opencode/plugins/geneseed-learn.js), from the session's cwd, the project root:
// `./memory` when the bundle sits in the root, `./Harness/memory` when it sits in `Harness/`. The
// native agents in `.opencode/agents/` must name that same store, relative to the root.
for (const [label, sub, store] of [['bundle in the root', '', 'memory'], ['bundle in Harness/', 'Harness', 'Harness/memory']]) {
  test(`opencode project, ${label}: .opencode agents read the store the learn plugin writes`, () => {
    const repo = path.join(sb.path, `project-opencode-${sub || 'root'}`);
    mkdirSync(repo, { recursive: true });
    emit(['--emit', 'opencode', '--root', repo, '--out', path.join(repo, sub)]);
    assert.deepEqual(lessonStores(path.join(repo, '.opencode')), [store]);
  });
}

// Global scope. Every host's agents read the shared tier's store: the hook's `--memory` names the
// host's own `memory/`, and the hook swaps it for the tier's when the tier exists
// (`sharedStoreFor`, js/hosts/hooks-learn.mjs). In this sandbox the tier is `<home>/.config/geneseed`.
for (const host of ['claude', 'openclaude', 'bob', 'antigravity', 'opencode']) {
  test(`${host} global: agents read the shared tier's lessons dir`, () => {
    const cfgDir = path.join(sb.path, `global-${host}`);
    emit(['--emit', `${host}-global`, '--config-dir', cfgDir, '--legacy-bundle', path.join(sb.path, 'unused-out')]);
    const tier = path.join(home, '.config', 'geneseed').split(path.sep).join('/');
    assert.deepEqual(lessonStores(cfgDir), [`${tier}/memory`]);
  });
}
