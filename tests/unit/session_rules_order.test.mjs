/**
 * The user-rules layers under the session budget (review B1): the project layer, which wins on
 * conflict, is kept whole first, then the host layer, and the SHARED layer's tail is cut first.
 *
 * WHY. `renderPayload` concatenated the layers shared → host → project and capped from the tail,
 * so the project layer was cut first: on a sub-agent only its title survived, and on SessionStart
 * it was an eager doc, listed lazy whenever the session files filled the budget. The lazy listing
 * also held back a fixed 1 500 characters while the real listing used about 230.
 *
 * Each row writes a global Claude install (`.geneseed-emit` says `claude-global`, so the machine
 * tier is read), the tier's rules, the install's rules and the repo root's rules, then runs
 * `context` in process for one event. The expectations, in words:
 *   - the layers print in the order shared, host, project (a narrower rule reads after the rule
 *     it narrows);
 *   - `whole` names the layers printed in full;
 *   - `cutAt` names the one layer whose tail is cut: it keeps its first line and loses its last,
 *     and the cut line names that layer's file to read on demand;
 *   - `left` names the layers printed not at all, each named by a `not injected` line;
 *   - the payload, line ends as written, stays within OUTPUT_BUDGET; on Antigravity the JSON
 *     line does, plus its line end counted as two.
 * `minChars` is a floor on the rendered text: a sub-agent gets no project docs, so the listing
 * needs nothing and the rules get the 1 500 characters a fixed reserve used to hold back. The old
 * reserve capped that text's cost at 9 000 - 1 500 = 7 500, so its length stayed under 7 500.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { HOOK_BUDGET, OUTPUT_BUDGET, claudeImports, cmdContext, rulesCopyText } from '../../js/hosts/hooks-context.mjs';
import { ruleImports } from '../../js/build/emit-claude.mjs';
import { emitGlobalInto, emitProjectInto } from '../../js/build/driver.mjs';
import { normcase } from '../../js/lib/paths.mjs';
import { sharedPaths } from '../../js/lib/machine-dir.mjs';
import { makeSandbox, restoreProcessHome, sandboxProcessHome } from '../helpers/sandbox.mjs';

/** `n` distinct lines of about 70 characters, tagged so a line names its layer and position. */
const body = (tag, n) => Array.from({ length: n }, (_, i) => `- ${tag} rule ${String(i + 1).padStart(3, '0')}: keep this line, it is a standing rule.`).join('\n');
// Two quotes and two backslashes: four characters JSON escapes, in every line that carries it.
const ESC = '"Q\\\\"';
const first = (text) => text.split('\n')[0];
const last = (text) => text.split('\n').at(-1);

const ROWS = [
  { name: 'SessionStart: three layers over budget, the shared tail is cut',
    event: 'SessionStart', shared: body('SHARED', 200), hostRules: body('HOST', 20), project: body('PROJECT', 40),
    whole: ['host', 'project'], cutAt: 'shared', left: [] },
  { name: 'SubagentStart: three layers over budget, the shared tail is cut',
    event: 'SubagentStart', shared: body('SHARED', 200), hostRules: body('HOST', 20), project: body('PROJECT', 40),
    whole: ['host', 'project'], cutAt: 'shared', left: [], minChars: OUTPUT_BUDGET - 1500 },
  { name: 'Antigravity SessionStart: the same order inside the JSON document',
    event: 'SessionStart', on: 'antigravity', shared: body('"SHARED"', 200), hostRules: body('HOST', 20), project: body('PROJECT', 40),
    whole: ['host', 'project'], cutAt: 'shared', left: [] },
  { name: 'SubagentStart: the project layer alone over budget keeps its head, the others are left out',
    event: 'SubagentStart', shared: body('SHARED', 20), hostRules: body('HOST', 20), project: body('PROJECT', 200),
    whole: [], cutAt: 'project', left: ['shared', 'host'] },
];

/** `fn(t)` with a sandboxed home, a global install `cfg`, the tier moved into the sandbox, and a repo. */
function withInstall(emit, fn) {
  const sb = makeSandbox('gs-rules-order-');
  sandboxProcessHome();
  const prev = ['GENESEED_ROOT', 'GENESEED_WIKI', 'GENESEED_CONTEXT'].map((v) => [v, process.env[v]]);
  const cfg = path.join(sb.path, 'cfg');
  const repo = path.join(sb.path, 'repo');
  for (const dir of [cfg, repo]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(cfg, '.geneseed-emit'), `${emit}\n`);
  process.env.GENESEED_ROOT = repo;
  delete process.env.GENESEED_WIKI;
  delete process.env.GENESEED_CONTEXT;
  try { return fn({ cfg, repo, tierRules: sharedPaths().rules }); } finally {
    for (const [v, val] of prev) { if (val === undefined) delete process.env[v]; else process.env[v] = val; }
    restoreProcessHome();
    sb.cleanup();
  }
}

/** `[raw stdout, stdout with line ends folded]`. */
function run(args) {
  const w = process.stdout.write.bind(process.stdout);
  const ew = process.stderr.write.bind(process.stderr);
  let out = '';
  process.stdout.write = (c) => { out += c; return true; };
  process.stderr.write = () => true;
  try {
    assert.equal(cmdContext(args), 0);
    return [out, out.replace(/\r\n/g, '\n')];
  } finally {
    process.stdout.write = w;
    process.stderr.write = ew;
  }
}

for (const row of ROWS) {
  test(row.name, () => {
    const host = row.on || null;
    withInstall(host ? 'antigravity-global' : 'claude-global', ({ cfg, repo, tierRules }) => {
      const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${text}\n`); };
      const hostText = row.hostRules;
      put(tierRules, row.shared);
      put(path.join(cfg, 'user-rules.md'), hostText);
      put(path.join(repo, 'user-rules.md'), row.project);
      put(path.join(repo, 'docs', 'guide.md'), '# Guide\n');
      const [raw, folded] = run({ root: cfg, event: row.event, ...(host ? { host, cwd: repo } : {}) });
      let text = folded;
      if (host) {
        assert.ok(raw.length + 1 <= OUTPUT_BUDGET, `the JSON line is ${raw.length} chars`);
        text = JSON.parse(folded).injectSteps[0].systemMessage.systemMessage;
      } else if (row.event === 'SubagentStart') {
        assert.ok(raw.length + 1 <= OUTPUT_BUDGET, `the JSON line is ${raw.length} chars`);
        text = JSON.parse(folded).hookSpecificOutput.additionalContext;
      } else {
        assert.ok(raw.length <= OUTPUT_BUDGET, `the payload is ${raw.length} chars`);
      }
      if (row.minChars) assert.ok(text.length > row.minChars, `the text is ${text.length} chars, the reserve was not given back`);

      const layers = {
        shared: { head: '----- user-rules.md (shared) -----', text: row.shared, abs: tierRules },
        host: { head: `----- user-rules.md (host: ${host || 'claude'}) -----`, text: hostText, abs: path.join(cfg, 'user-rules.md') },
        project: { head: '----- user-rules.md -----', text: row.project, abs: path.join(repo, 'user-rules.md') },
      };
      for (const name of row.whole) {
        assert.ok(text.includes(`${layers[name].head}\n${layers[name].text}\n\n`), `${name} is not whole:\n${text}`);
      }
      const cut = layers[row.cutAt];
      assert.ok(text.includes(`${cut.head}\n${first(cut.text)}\n`), `${row.cutAt} lost its head:\n${text}`);
      assert.ok(!text.includes(last(cut.text)), `${row.cutAt} kept its tail`);
      assert.ok(text.includes(`\n[context] truncated (session budget) — read ${cut.abs} on demand\n`), `no cut line names ${cut.abs}:\n${text}`);
      for (const name of row.left) {
        assert.ok(!text.includes(layers[name].head), `${name} was printed`);
        assert.ok(text.includes(`[context] user-rules.md not injected (session budget) — read ${layers[name].abs} on demand`), `${name} is not named:\n${text}`);
      }
      const printed = ['shared', 'host', 'project'].filter((n) => !row.left.includes(n)).map((n) => text.indexOf(`${layers[n].head}\n`));
      assert.deepEqual(printed, [...printed].sort((a, b) => a - b), 'the layers print out of order');
      // The project file is a rules layer now, never an eager doc or a lazy entry as well.
      assert.ok(!text.includes('  - user-rules.md'), `the project rules are listed lazy too:\n${text}`);
    });
  });
}

/**
 * Claude Code loads each user-rules layer the CLAUDE.md block imports (review B1(b)), so the hook
 * leaves that layer out, and only that one. Read off the CLAUDE.md the install's hook loads, at
 * session start: a layer no `@` line names (a code span, a fenced block or an HTML comment imports
 * nothing, as in Claude Code) stays on the hook path. In words, per row:
 *   - `skipped` names the layers absent from the SessionStart payload, `kept` those printed whole;
 *   - PROFILE.md is never imported and stays in the payload;
 *   - SubagentStart leaves out the `skipped` layers only for an agent type on `CLAUDE_MD_AGENTS`
 *     (`general-purpose` here), whose initial context holds CLAUDE.md and its imports; it prints
 *     every layer for Explore, which loads no CLAUDE.md, for a custom type (`developer`), which may
 *     set `omitClaudeMd`, and for a payload with no `agent_type` (Claude Code docs, /en/sub-agents,
 *     read 2026-12-18). An unknown type carries the rules: a copy too many costs tokens, a copy
 *     missing costs the rules.
 * `scope: 'project'` is a project install: the hook root is `<repo>/.claude`, CLAUDE.md is at the
 * repo root, and its imports are relative to it.
 */
const IMPORT_ROWS = [
  { name: 'a global CLAUDE.md importing the tier and host layers: the hook skips both, keeps the repo layer',
    scope: 'global', imports: (t) => [`@${t.tierRules.split(path.sep).join('/')}`, '@user-rules.md'],
    skipped: ['shared', 'host'], kept: ['project'] },
  { name: 'a global CLAUDE.md naming the layers only in a code span, a fence and a comment: every layer stays',
    scope: 'global', imports: () => ['`see @user-rules.md here`', '```', '@user-rules.md', '```', '<!-- @user-rules.md -->'],
    skipped: [], kept: ['shared', 'host', 'project'] },
  { name: 'a global CLAUDE.md importing the host layer by `~/`: only the host layer is skipped',
    scope: 'global', imports: (t) => [`@~/${path.relative(t.home, path.join(t.cfg, 'user-rules.md')).split(path.sep).join('/')}`],
    skipped: ['host'], kept: ['shared', 'project'] },
  { name: 'a project CLAUDE.md importing `.claude/user-rules.md` and `user-rules.md`: both skipped',
    scope: 'project', imports: () => ['@.claude/user-rules.md', '@user-rules.md'],
    skipped: ['host', 'project'], kept: [] },
];

for (const row of IMPORT_ROWS) {
  test(`Claude imports: ${row.name}`, () => {
    withInstall(row.scope === 'global' ? 'claude-global' : 'claude', ({ cfg: globalCfg, repo, tierRules }) => {
      const cfg = row.scope === 'global' ? globalCfg : path.join(repo, '.claude');
      fs.mkdirSync(cfg, { recursive: true });
      if (row.scope === 'project') fs.writeFileSync(path.join(cfg, '.geneseed-emit'), 'claude\n');
      const home = process.env.USERPROFILE || process.env.HOME;
      const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${text}\n`); };
      const layers = {
        shared: { head: '----- user-rules.md (shared) -----', text: body('SHARED', 3) },
        host: { head: `----- user-rules.md${row.scope === 'global' ? ' (host: claude)' : ''} -----`, text: body('HOST', 3) },
        project: { head: '----- user-rules.md -----', text: body('PROJECT', 3) },
      };
      if (row.scope === 'global') put(tierRules, layers.shared.text);
      put(path.join(cfg, 'user-rules.md'), layers.host.text);
      put(path.join(repo, 'user-rules.md'), layers.project.text);
      put(path.join(cfg, 'PROFILE.md'), 'I am the profile.');
      const claudeMd = path.join(row.scope === 'global' ? cfg : repo, 'CLAUDE.md');
      put(claudeMd, ['<!-- BEGIN GENESEED -->', '# harness', '', ...row.imports({ tierRules, cfg, home }), '<!-- END GENESEED -->'].join('\n'));

      const [, text] = run({ root: cfg, event: 'SessionStart' });
      for (const name of row.skipped) assert.ok(!text.includes(layers[name].text.split('\n')[0]), `${name} was printed:\n${text}`);
      for (const name of row.kept) assert.ok(text.includes(`\n${layers[name].text}\n`), `${name} is not whole:\n${text}`);
      assert.ok(text.includes('----- PROFILE.md -----\nI am the profile.\n'), `the profile left the payload:\n${text}`);
      assert.ok(!text.includes('  - user-rules.md'), `the repo rules are listed lazy:\n${text}`);

      for (const agentType of ['general-purpose', 'Explore', 'developer', null]) {
        const [, sub] = run({ root: cfg, event: 'SubagentStart', agentType });
        const loadsClaudeMd = agentType === 'general-purpose';
        const ctx = sub ? JSON.parse(sub).hookSpecificOutput.additionalContext : '';
        for (const name of row.skipped) {
          assert.equal(ctx.includes(layers[name].text.split('\n')[0]), !loadsClaudeMd,
            `SubagentStart (${agentType}) ${loadsClaudeMd ? 'printed the imported' : 'lost the'} ${name} layer:\n${ctx}`);
        }
        for (const name of row.kept) {
          assert.ok(ctx.includes(layers[name].text), `SubagentStart (${agentType}) lost the ${name} layer:\n${ctx}`);
        }
      }
    });
  });
}

/**
 * The emit's import lines, `ruleImports`, spelled per scope, and read back by the hook's parser
 * (`claudeImports`) as exactly the files they name: the two halves of B1(b) must agree, or a
 * layer is imported and printed again, or skipped and never loaded.
 *   - global: the tier (when the install reads it) by `~/` under the home dir, else absolute and
 *     `/`-separated; the host layer relative to CLAUDE.md;
 *   - project: `.claude/user-rules.md`, then the repo's `user-rules.md` only when it exists; never
 *     the tier, which would be this machine's path in a committed file;
 *   - a path with whitespace gets no line.
 */
test('Claude imports: the emitted lines name each layer, and the hook reads back the same files', () => {
  const sb = makeSandbox('gs-rule-imports-');
  sandboxProcessHome();
  try {
    const home = os.homedir();
    const cfg = path.join(home, '.claude');
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    const posix = (p) => p.split(path.sep).join('/');
    const tierHome = posix(path.join(home, '.config', 'geneseed'));
    const tierAway = posix(path.join(sb.path, 'xdg', 'geneseed'));
    const rows = [
      { at: path.join(cfg, 'CLAUDE.md'), cfg, scope: 'global', shared: tierHome,
        lines: ['@~/.config/geneseed/user-rules.md', '@user-rules.md'],
        files: [path.join(home, '.config', 'geneseed', 'user-rules.md'), path.join(cfg, 'user-rules.md')] },
      { at: path.join(cfg, 'CLAUDE.md'), cfg, scope: 'global', shared: tierAway,
        lines: [`@${tierAway}/user-rules.md`, '@user-rules.md'],
        files: [path.join(sb.path, 'xdg', 'geneseed', 'user-rules.md'), path.join(cfg, 'user-rules.md')] },
      { at: path.join(cfg, 'CLAUDE.md'), cfg, scope: 'global', shared: null,
        lines: ['@user-rules.md'], files: [path.join(cfg, 'user-rules.md')] },
      { at: path.join(cfg, 'CLAUDE.md'), cfg, scope: 'global', shared: posix(path.join(sb.path, 'my tier')),
        lines: ['@user-rules.md'], files: [path.join(cfg, 'user-rules.md')] },
      { at: path.join(repo, 'CLAUDE.md'), cfg: path.join(repo, '.claude'), scope: 'project', shared: null,
        lines: ['@.claude/user-rules.md'], files: [path.join(repo, '.claude', 'user-rules.md')] },
      { at: path.join(repo, 'CLAUDE.md'), cfg: path.join(repo, '.claude'), scope: 'project', shared: null, repoRules: true,
        lines: ['@.claude/user-rules.md', '@user-rules.md'],
        files: [path.join(repo, '.claude', 'user-rules.md'), path.join(repo, 'user-rules.md')] },
    ];
    for (const row of rows) {
      if (row.repoRules) fs.writeFileSync(path.join(repo, 'user-rules.md'), 'rules\n');
      const block = ruleImports(row.at, row.cfg, row.scope, row.shared);
      const lines = block.split('\n').filter((l) => l.startsWith('@'));
      assert.deepEqual(lines, row.lines, `${row.scope} ${row.shared}`);
      assert.deepEqual([...claudeImports(row.at, block)].sort(),
        row.files.map((f) => normcase(path.resolve(f))).sort(), `${row.scope} ${row.shared}: read back`);
    }
  } finally {
    restoreProcessHome();
    sb.cleanup();
  }
});

/**
 * PROFILE.md and MEMORY.md keep a floor at the budget edge (review F2, which reverses the B1 row
 * that left them out whole): each holds back what it needs, up to 1 000 characters per layer, from
 * the rules. The rules still spend before everything else, so the shared tail is still the cut, and
 * the host and project layers stay whole. Before, the three rules layers filled the budget and the
 * profile and the memory map were both left out, so a session lost the user's identity and the
 * index of what it had learnt. In words:
 *   - edge (10 lines each, about 650 characters, under the floor): the profile and the map print
 *     whole; the shared layer keeps its first rule and loses its last; host and project whole;
 *   - over (40 lines each, about 2 600 characters): each keeps its first line and is cut with a line
 *     naming its file; the notebook index, which has no floor, is the file left out;
 * When the rules travel by import instead (Claude), the same two files and the repo's docs get the
 * room back: the profile and the map print whole, and the eager README with them.
 */
test('at the budget edge, PROFILE and MEMORY keep a floor, and the shared rules tail is still the cut', () => {
  withInstall('claude-global', ({ cfg, repo, tierRules }) => {
    const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${text}\n`); };
    put(tierRules, body('SHARED', 200));
    put(path.join(cfg, 'user-rules.md'), body('HOST', 20));
    put(path.join(repo, 'user-rules.md'), body('PROJECT', 40));
    put(path.join(cfg, 'PROFILE.md'), body('PROFILE', 10));
    put(path.join(cfg, 'memory', 'MEMORY.md'), body('MEMORY', 10));
    put(path.join(repo, 'README.md'), '# Readme');
    const [, edge] = run({ root: cfg, event: 'SessionStart' });
    assert.ok(edge.includes(`\n${body('PROJECT', 40)}\n`) && edge.includes(`\n${body('HOST', 20)}\n`), edge);
    assert.ok(edge.includes(`----- PROFILE.md -----\n${body('PROFILE', 10)}\n\n`), `the profile is not whole:\n${edge}`);
    assert.ok(edge.includes(`----- memory/MEMORY.md -----\n${body('MEMORY', 10)}\n\n`), `the memory map is not whole:\n${edge}`);
    const shared = body('SHARED', 200);
    assert.ok(edge.includes(first(shared)) && !edge.includes(last(shared)), `the shared layer is not cut at its tail:\n${edge}`);
    assert.ok(edge.length <= OUTPUT_BUDGET, `the payload is ${edge.length} chars`);

    put(path.join(cfg, 'PROFILE.md'), body('PROFILE', 40));
    put(path.join(cfg, 'memory', 'MEMORY.md'), body('MEMORY', 40));
    put(path.join(cfg, 'notebook', 'NOTEBOOK.md'), body('NOTEBOOK', 3));
    const [, over] = run({ root: cfg, event: 'SessionStart' });
    for (const [rel, tag] of [['PROFILE.md', 'PROFILE'], ['memory/MEMORY.md', 'MEMORY']]) {
      const text = body(tag, 40);
      assert.ok(over.includes(`----- ${rel} -----\n${first(text)}\n`) && !over.includes(last(text)), `${rel} is not cut at its tail:\n${over}`);
      assert.ok(over.includes(`[context] truncated (session budget) — read ${path.join(cfg, rel)} on demand`), `no cut line names ${rel}:\n${over}`);
    }
    assert.ok(over.includes('[context] notebook/NOTEBOOK.md not injected (session budget)'), `the notebook was not the file left out:\n${over}`);
    assert.ok(over.includes(`\n${body('PROJECT', 40)}\n`) && over.includes(`\n${body('HOST', 20)}\n`), over);
    put(path.join(cfg, 'PROFILE.md'), body('PROFILE', 10));
    put(path.join(cfg, 'memory', 'MEMORY.md'), body('MEMORY', 10));
    fs.rmSync(path.join(cfg, 'notebook', 'NOTEBOOK.md'));

    put(path.join(cfg, 'CLAUDE.md'), `@${tierRules.split(path.sep).join('/')}\n@user-rules.md\n@${path.join(repo, 'user-rules.md').split(path.sep).join('/')}\n`);
    const [, freed] = run({ root: cfg, event: 'SessionStart' });
    for (const tag of ['SHARED', 'HOST', 'PROJECT']) assert.ok(!freed.includes(`${tag} rule`), `${tag} was printed:\n${freed}`);
    assert.ok(freed.includes(`\n${body('PROFILE', 10)}\n`) && freed.includes(`\n${body('MEMORY', 10)}\n`), freed);
    assert.ok(freed.includes('----- README.md -----\n# Readme\n'), `the README did not get the room back:\n${freed}`);
  });
});

/** `fn()` with stdout and stderr swallowed: an emit prints its summary. */
function quiet(fn) {
  const w = process.stdout.write.bind(process.stdout);
  const ew = process.stderr.write.bind(process.stderr);
  process.stdout.write = () => true;
  process.stderr.write = () => true;
  try { return fn(); } finally { process.stdout.write = w; process.stderr.write = ew; }
}

/**
 * Bob loads every file of `~/.bob/rules/` whole into each task, with no cap (bob-code 2.2.3
 * `dist/extension.js`, read not run), so a GLOBAL Bob emit writes the user-rules layers to
 * `rules/geneseed-user-rules.md`, and the hook leaves them out of its capped payload. Only while
 * that copy still holds what the layers read now: a rule added after the emit makes the hook carry
 * the layers again, with a line naming the copy as out of date. In words:
 *   - the copy holds the tier's 200 rules and the host's 20, all of them, the last line included
 *     (the hook's 9 000 characters cut the tier near its middle);
 *   - with the copy current, the SessionStart payload holds no tier or host rule and no `[rules]`
 *     line, and the repo's own `user-rules.md`, which the copy cannot hold, is printed whole;
 *   - after a rule is appended to the tier, the payload holds the host layer whole and the tier's
 *     first rule, and the `[rules]` line names the copy;
 *   - a PROJECT Bob emit writes no copy: its `.bob/` is committed.
 * Bob sorts that folder with `localeCompare`, so the copy loads before `geneseed.md`.
 */
test('Bob: a global emit copies the rules into rules/, and the hook skips them only while the copy is current', () => {
  const sb = makeSandbox('gs-bob-rules-');
  sandboxProcessHome();
  const prev = ['GENESEED_ROOT', 'GENESEED_WIKI', 'GENESEED_CONTEXT'].map((v) => [v, process.env[v]]);
  try {
    delete process.env.GENESEED_WIKI;
    delete process.env.GENESEED_CONTEXT;
    const cfg = path.join(os.homedir(), '.bob');
    const repo = path.join(sb.path, 'repo');
    const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${text}\n`); };
    put(sharedPaths().rules, body('SHARED', 200));
    put(path.join(cfg, 'user-rules.md'), body('HOST', 20));
    put(path.join(repo, 'user-rules.md'), body('PROJECT', 5));
    quiet(() => emitGlobalInto('bob', { theme: 'neutral', out: path.join(sb.path, 'b'), cfgDir: cfg, footprint: 'lean' }));
    fs.writeFileSync(path.join(cfg, '.geneseed-emit'), 'bob-global\n');

    const copy = fs.readFileSync(path.join(cfg, 'rules', 'geneseed-user-rules.md'), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(copy.includes(`----- user-rules.md (shared) -----\n${body('SHARED', 200)}\n\n`), 'the copy lost tier rules');
    assert.ok(copy.includes(`----- user-rules.md (host: bob) -----\n${body('HOST', 20)}\n`), 'the copy lost host rules');
    assert.deepEqual(['geneseed.md', 'geneseed-user-rules.md'].sort((a, b) => a.localeCompare(b)),
      ['geneseed-user-rules.md', 'geneseed.md']);

    process.env.GENESEED_ROOT = repo;
    const [, current] = run({ root: cfg, host: 'bob', cwd: repo });
    assert.ok(!current.includes('SHARED rule') && !current.includes('HOST rule'), `the copied layers were printed:\n${current}`);
    assert.ok(!current.includes('[rules]'), current);
    assert.ok(current.includes(`----- user-rules.md -----\n${body('PROJECT', 5)}\n`), `the repo layer is missing:\n${current}`);

    fs.appendFileSync(sharedPaths().rules, '- SHARED rule 201: added after the emit.\n');
    const [, stale] = run({ root: cfg, host: 'bob', cwd: repo });
    assert.ok(stale.includes(`[rules] ${path.join(cfg, 'rules', 'geneseed-user-rules.md')} is out of date`), `no stale line:\n${stale}`);
    assert.ok(stale.includes(`\n${body('HOST', 20)}\n`) && stale.includes(first(body('SHARED', 1))), `the layers are not back:\n${stale}`);

    const prj = path.join(sb.path, 'prj');
    put(path.join(prj, '.bob', 'user-rules.md'), body('TEAM', 3));
    quiet(() => emitProjectInto('bob', { theme: 'neutral', out: path.join(sb.path, 'pb'), root: prj, footprint: 'lean' }));
    assert.ok(fs.existsSync(path.join(prj, '.bob', 'rules', 'geneseed.md')), 'the project emit wrote no rules folder');
    assert.ok(!fs.existsSync(path.join(prj, '.bob', 'rules', 'geneseed-user-rules.md')), 'a project emit wrote a rules copy');
  } finally {
    for (const [v, val] of prev) { if (val === undefined) delete process.env[v]; else process.env[v] = val; }
    restoreProcessHome();
    sb.cleanup();
  }
});

/**
 * Antigravity loads every `trigger: always_on` file of its global `rules/` whole into each session,
 * as Bob loads `~/.bob/rules/` (review F2: the hook's 9 000 characters cut the shared rules after
 * about 7 000 and left the memory map and the wiki out). So a GLOBAL Antigravity emit copies the
 * user-rules layers into `rules/geneseed-user-rules.md`, split as the carrier is, because the host
 * cuts a rules file at 24 000 bytes. In words:
 *   - the tier's 400 rules (about 27 000 characters) need two files: `geneseed-user-rules.md` and
 *     `geneseed-user-rules-2.md`; each starts with the `trigger: always_on` frontmatter and weighs
 *     at most 22 000 bytes;
 *   - the two files, frontmatter dropped and joined, hold every tier rule, the last included, and
 *     the host layer;
 *   - with the copy current, the SessionStart payload holds no tier or host rule and no `[rules]`
 *     line; the repo's own rules, the profile and the memory map print whole;
 *   - a chunk without its frontmatter is a file Antigravity drops, so the copy is not current and the
 *     hook carries the layers again, with the `[rules]` line;
 *   - after a rule is appended to the tier, the same: the layers are back, the `[rules]` line names
 *     the copy;
 *   - a rebuild after the tier shrinks to 20 rules writes one file and removes `-2` (the manifest prunes it);
 *   - a PROJECT emit writes no copy: `.agents/` is committed.
 */
test('Antigravity: a global emit copies the rules into always-on rules files, split under the byte cap', () => {
  const sb = makeSandbox('gs-agy-rules-');
  sandboxProcessHome();
  const prev = ['GENESEED_ROOT', 'GENESEED_WIKI', 'GENESEED_CONTEXT'].map((v) => [v, process.env[v]]);
  try {
    delete process.env.GENESEED_WIKI;
    delete process.env.GENESEED_CONTEXT;
    const cfg = path.join(os.homedir(), '.gemini', 'config');
    const repo = path.join(sb.path, 'repo');
    const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${text}\n`); };
    const emit = () => quiet(() => emitGlobalInto('antigravity', { theme: 'neutral', out: path.join(sb.path, 'a'), cfgDir: cfg, footprint: 'lean' }));
    put(sharedPaths().rules, body('SHARED', 400));
    put(path.join(cfg, 'user-rules.md'), body('HOST', 20));
    put(path.join(repo, 'user-rules.md'), body('PROJECT', 5));
    emit();
    fs.writeFileSync(path.join(cfg, '.geneseed-emit'), 'antigravity-global\n');
    put(sharedPaths().profile, body('PROFILE', 8));
    put(path.join(sharedPaths().memory, 'MEMORY.md'), body('MEMORY', 8));

    const header = '---\ntrigger: always_on\n---\n';
    const files = ['geneseed-user-rules.md', 'geneseed-user-rules-2.md'].map((n) => path.join(cfg, 'rules', n));
    assert.ok(!fs.existsSync(path.join(cfg, 'rules', 'geneseed-user-rules-3.md')), 'a third copy file was written');
    const texts = files.map((f) => {
      assert.ok(fs.statSync(f).size <= 22_000, `${f} is ${fs.statSync(f).size} bytes`);
      const t = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
      assert.ok(t.startsWith(header), `${f} has no always_on frontmatter`);
      return t.slice(header.length);
    });
    const copy = texts.join('');
    assert.ok(copy.includes(`----- user-rules.md (shared) -----\n${body('SHARED', 400)}\n\n`), 'the copy lost tier rules');
    assert.ok(copy.includes(`----- user-rules.md (host: antigravity) -----\n${body('HOST', 20)}\n`), 'the copy lost host rules');

    process.env.GENESEED_ROOT = repo;
    const ctx = () => JSON.parse(run({ root: cfg, host: 'antigravity', cwd: repo, event: 'SessionStart' })[1]).injectSteps[0].systemMessage.systemMessage;
    const current = ctx();
    assert.ok(!current.includes('SHARED rule') && !current.includes('HOST rule'), `the copied layers were printed:\n${current}`);
    assert.ok(!current.includes('[rules]'), current);
    for (const [head, text] of [['user-rules.md', body('PROJECT', 5)], ['PROFILE.md (shared)', body('PROFILE', 8)], ['memory/MEMORY.md (shared)', body('MEMORY', 8)]]) {
      assert.ok(current.includes(`----- ${head} -----\n${text}\n`), `${head} is not whole:\n${current}`);
    }

    const second = fs.readFileSync(files[1], 'utf8');
    fs.writeFileSync(files[1], second.replace(/^---\r?\ntrigger: always_on\r?\n---\r?\n/, ''));
    const dropped = ctx();
    assert.ok(dropped.includes(`[rules] ${path.join(cfg, 'rules', 'geneseed-user-rules.md')} is out of date`), `no stale line:\n${dropped}`);
    fs.writeFileSync(files[1], second);

    fs.appendFileSync(sharedPaths().rules, '- SHARED rule 401: added after the emit.\n');
    const stale = ctx();
    assert.ok(stale.includes(`[rules] ${path.join(cfg, 'rules', 'geneseed-user-rules.md')} is out of date`), `no stale line:\n${stale}`);
    assert.ok(stale.includes(`\n${body('HOST', 20)}\n`) && stale.includes(first(body('SHARED', 1))), `the layers are not back:\n${stale}`);

    put(sharedPaths().rules, body('SHARED', 20));
    emit();
    assert.ok(fs.existsSync(files[0]) && !fs.existsSync(files[1]), 'the shrunk copy is not one file');
    assert.ok(!ctx().includes('SHARED rule'), 'the rebuilt copy is not current');

    const prj = path.join(sb.path, 'prj');
    put(path.join(prj, '.agents', 'user-rules.md'), body('TEAM', 3));
    quiet(() => emitProjectInto('antigravity', { theme: 'neutral', out: path.join(sb.path, 'pa'), root: prj, footprint: 'lean' }));
    assert.ok(fs.existsSync(path.join(prj, '.agents', 'AGENTS.md')), 'the project emit wrote no carrier');
    assert.ok(!fs.existsSync(path.join(prj, '.agents', 'rules', 'geneseed-user-rules.md')), 'a project emit wrote a rules copy');
  } finally {
    for (const [v, val] of prev) { if (val === undefined) delete process.env[v]; else process.env[v] = val; }
    restoreProcessHome();
    sb.cleanup();
  }
});

/**
 * The JSON-wrapped payloads at the budget edge (Y2): Antigravity's SessionStart document and a
 * sub-agent's SubagentStart line. Every rules line carries two quotes and two backslashes, which
 * JSON escapes, so the first render runs a few characters over. Each pass then shrank the budget
 * by about that overrun (7 characters) while a cut moves a whole line (about 90 escaped
 * characters), so six passes never crossed one, and the hook printed NOTHING: no rules at all.
 * Measured with this fixture: Antigravity at 86 to 95 project lines, a sub-agent at 89 to 91. Where
 * the edge falls moves with the sandbox's path length (a cut line names its file), so the test
 * sweeps 70 to 110 project lines, which covers both bands. For every size, in words:
 *   - the hook prints one JSON line, within OUTPUT_BUDGET with its line end counted as two;
 *   - the project layer, which wins on conflict, arrives whole, and the host layer with it;
 *   - the shared layer keeps its first line and loses its tail.
 */
for (const on of ['antigravity', null]) {
  test(`${on ? 'Antigravity SessionStart' : 'SubagentStart'}: escape-heavy layers at the budget edge, the project layer whole at every size`, () => {
    const failed = [];
    for (let n = 70; n <= 110; n += 1) {
      withInstall(on ? 'antigravity-global' : 'claude-global', ({ cfg, repo, tierRules }) => {
        const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${text}\n`); };
        const shared = body(`${ESC}SHARED`, 200);
        const hostRules = body(`${ESC}HOST`, 5);
        const project = body(`${ESC}PROJECT`, n);
        put(tierRules, shared);
        put(path.join(cfg, 'user-rules.md'), hostRules);
        put(path.join(repo, 'user-rules.md'), project);
        put(path.join(repo, 'docs', 'guide.md'), '# Guide\n');
        const [raw, folded] = on
          ? run({ root: cfg, event: 'SessionStart', host: on, cwd: repo })
          : run({ root: cfg, event: 'SubagentStart' });
        if (!raw) { failed.push(`${n}: nothing printed`); return; }
        const line = raw.replace(/\r?\n$/, ''); // the line end, which the hook counts as two
        if (line.length + 2 > OUTPUT_BUDGET) failed.push(`${n}: the JSON line is ${line.length} chars`);
        const doc = JSON.parse(folded);
        const text = on ? doc.injectSteps[0].systemMessage.systemMessage : doc.hookSpecificOutput.additionalContext;
        if (!text.includes(`----- user-rules.md -----\n${project}\n\n`)) failed.push(`${n}: the project layer is not whole`);
        if (!text.includes(`\n${hostRules}\n\n`)) failed.push(`${n}: the host layer is not whole`);
        if (!text.includes(first(shared)) || text.includes(last(shared))) failed.push(`${n}: the shared layer is not cut at its tail`);
      });
    }
    assert.deepEqual(failed, []);
  });
}

/**
 * One machine tier, every host's GLOBAL install, the SessionStart payload each one's hook prints
 * (review F2). The tier holds 150 shared rules (about 10 000 characters, past the 9 000 budget on
 * its own), a profile and a memory map of 8 lines each; the host layers are seeds. In words, per row:
 *   - `rules: 'out'`: no shared rule is printed, because the host loads them outside the hook:
 *     Claude Code by the `@` imports in CLAUDE.md, Bob and Antigravity by the rules copy;
 *   - `rules: 'whole'`: the shared layer prints whole on the hook path (OpenClaude, which has
 *     neither an import the hook can see nor a copy, but a 20 000-character budget: `HOOK_BUDGET`);
 *   - every row prints the profile and the memory map whole, and its payload stays within its budget
 *     (for Antigravity, the JSON line with its line end counted as two).
 * OpenCode is not a row: its context plugin injects the session files on every request with no
 * stdout cap, under a 48 KB budget of its own, so this budget never cut them there.
 */
const HOST_ROWS = [
  { host: 'claude', rules: 'out' },
  { host: 'bob', rules: 'out' },
  { host: 'antigravity', rules: 'out' },
  { host: 'openclaude', rules: 'whole' },
];
for (const row of HOST_ROWS) {
  test(`per host: ${row.host} global, a tier past the budget -> rules ${row.rules}, profile and memory map whole`, () => {
    const sb = makeSandbox(`gs-host-budget-${row.host}-`);
    sandboxProcessHome();
    const prev = ['GENESEED_ROOT', 'GENESEED_WIKI', 'GENESEED_CONTEXT'].map((v) => [v, process.env[v]]);
    try {
      delete process.env.GENESEED_WIKI;
      delete process.env.GENESEED_CONTEXT;
      const cfg = path.join(sb.path, 'cfg');
      const repo = path.join(sb.path, 'repo');
      fs.mkdirSync(repo, { recursive: true });
      const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${text}\n`); };
      const shared = body('SHARED', 150);
      put(sharedPaths().rules, shared);
      quiet(() => emitGlobalInto(row.host, { theme: 'neutral', out: path.join(sb.path, 'o'), cfgDir: cfg, footprint: 'lean' }));
      fs.writeFileSync(path.join(cfg, '.geneseed-emit'), `${row.host}-global\n`);
      put(sharedPaths().profile, body('PROFILE', 8));
      put(path.join(sharedPaths().memory, 'MEMORY.md'), body('MEMORY', 8));
      process.env.GENESEED_ROOT = repo;
      const host = row.host === 'claude' ? {} : { host: row.host, cwd: repo };
      const [raw, folded] = run({ root: cfg, event: 'SessionStart', ...host });
      let text = folded;
      if (row.host === 'antigravity') {
        assert.ok(raw.replace(/\r?\n$/, '').length + 2 <= HOOK_BUDGET.antigravity, `the JSON line is ${raw.length} chars`);
        text = JSON.parse(folded).injectSteps[0].systemMessage.systemMessage;
      } else {
        assert.ok(raw.length <= HOOK_BUDGET[row.host], `the payload is ${raw.length} chars`);
      }
      if (row.rules === 'out') assert.ok(!text.includes('SHARED rule'), `shared rules were printed:\n${text}`);
      else assert.ok(text.includes(`----- user-rules.md (shared) -----\n${shared}\n\n`), `the shared layer is not whole:\n${text}`);
      assert.ok(!text.includes('[rules]'), `the copy reads out of date:\n${text}`);
      assert.ok(text.includes(`----- PROFILE.md (shared) -----\n${body('PROFILE', 8)}\n\n`), `the profile is not whole:\n${text}`);
      assert.ok(text.includes(`----- memory/MEMORY.md (shared) -----\n${body('MEMORY', 8)}\n\n`), `the memory map is not whole:\n${text}`);
    } finally {
      for (const [v, val] of prev) { if (val === undefined) delete process.env[v]; else process.env[v] = val; }
      restoreProcessHome();
      sb.cleanup();
    }
  });
}

/**
 * `geneseed status` warns when a global install's session start cuts the session files (review F2):
 * read off the payload the hook prints (`sessionStartSize`), so a host that loads the rules another
 * way warns only when what is left still does not fit. In words, with a 400-rule tier (about 27 000
 * characters), installs written by hand (a `.geneseed-emit` marker and the session files):
 *   - OpenClaude, which carries every layer on the hook path, warns at its 20 000 budget, and the status row says so;
 *   - Antigravity with a current rules copy does not;
 *   - with the tier back to 5 rules, OpenClaude does not;
 *   - a project install is never measured: its payload depends on the repo a session opens.
 */
test('status: a global install whose session start cuts the session files gets a warning row', async () => {
  const { sessionBudgetWarning, statusLines } = await import('../../js/inspect/status.mjs');
  withInstall('openclaude-global', ({ cfg, tierRules }) => {
    const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${text}\n`); };
    put(tierRules, body('SHARED', 400));
    const warn = sessionBudgetWarning('openclaude', 'global', cfg);
    assert.equal(warn, 'WARN: the session start cuts your session files at its 20000-character budget '
      + '(user-rules.md, PROFILE.md, the memory map or the wiki); the agent reads the rest on demand. '
      + 'Shorten them, or rebuild if your rules changed since the last build');
    const lines = statusLines({ theme: 't', accent: 'cyan', emit: '-', agents: 0, skills: 0, laws: 0, memory_dir: null, facts: 0,
      installed_fp: null, source_fp: 's', version_verdict: 'v',
      installs: [{ host: 'openclaude', scope: 'global', root: cfg, state: 'active', theme: 't', footprint: 'lean', posture: 'p', mode: 'm',
        trust: 't', doctrines: [], sessionBudgetWarning: warn }] }, false, false);
    assert.ok(lines.some((l) => /^\s+openclaude:global\s+WARN: the session start cuts/.test(l)), lines.join('\n'));
    assert.equal(sessionBudgetWarning('openclaude', 'project', cfg), null);

    fs.writeFileSync(path.join(cfg, '.geneseed-emit'), 'antigravity-global\n');
    const layers = [{ rel: 'user-rules.md', abs: tierRules, label: 'shared', text: body('SHARED', 400) }];
    put(path.join(cfg, 'rules', 'geneseed-user-rules.md'), `---\ntrigger: always_on\n---\n${rulesCopyText(layers)}`);
    assert.equal(sessionBudgetWarning('antigravity', 'global', cfg), null);

    fs.writeFileSync(path.join(cfg, '.geneseed-emit'), 'openclaude-global\n');
    put(tierRules, body('SHARED', 5));
    assert.equal(sessionBudgetWarning('openclaude', 'global', cfg), null);
  });
});

/**
 * The budget is per host (`HOOK_BUDGET`): 9 000 characters where the host cuts a longer hook output
 * (Claude Code's ~10k), 20 000 on OpenClaude, whose SessionStart and SubagentStart keep a hook's
 * output whole (0.39.0 `dist/cli.mjs`, read not run: plain stdout becomes one system reminder, and
 * the only 10 000 cut is on UserPromptSubmit). The real tier measured 13 151 characters
 * untruncated; 20 000 leaves room for its growth and the repo's docs. `GENESEED_CONTEXT_BUDGET` can
 * only lower a host's budget: a value above the table is clamped to it, and a value that is not a
 * positive whole number is ignored. In words, per row, a global install with a tier of `rules` lines
 * (about 67 characters each):
 *   - `whole`: the shared layer prints whole; `cut`: it keeps its first line and loses its last;
 *   - the payload stays within `max` characters.
 */
const BUDGET_ROWS = [
  { name: 'OpenClaude: 150 rules (about 10 000 characters) fit its 20 000', host: 'openclaude', rules: 150, env: undefined, whole: true, max: 20000 },
  { name: 'OpenClaude: 400 rules (about 27 000 characters) are cut at 20 000', host: 'openclaude', rules: 400, env: undefined, whole: false, max: 20000 },
  { name: 'OpenClaude, GENESEED_CONTEXT_BUDGET=9000: 150 rules are cut at 9 000', host: 'openclaude', rules: 150, env: '9000', whole: false, max: 9000 },
  { name: 'OpenClaude, GENESEED_CONTEXT_BUDGET=99999: clamped to 20 000, 400 rules still cut', host: 'openclaude', rules: 400, env: '99999', whole: false, max: 20000 },
  { name: 'OpenClaude, GENESEED_CONTEXT_BUDGET=abc: ignored', host: 'openclaude', rules: 150, env: 'abc', whole: true, max: 20000 },
  { name: 'OpenClaude, GENESEED_CONTEXT_BUDGET=0: ignored', host: 'openclaude', rules: 150, env: '0', whole: true, max: 20000 },
  { name: 'OpenClaude, GENESEED_CONTEXT_BUDGET=-5: ignored', host: 'openclaude', rules: 150, env: '-5', whole: true, max: 20000 },
  { name: 'OpenClaude, GENESEED_CONTEXT_BUDGET=12.5: ignored', host: 'openclaude', rules: 150, env: '12.5', whole: true, max: 20000 },
  { name: 'Claude, GENESEED_CONTEXT_BUDGET=99999: the Claude cap is never raised', host: null, rules: 150, env: '99999', whole: false, max: 9000 },
];
for (const row of BUDGET_ROWS) {
  test(`budget: ${row.name}`, () => {
    withInstall(row.host ? `${row.host}-global` : 'claude-global', ({ cfg, repo, tierRules }) => {
      const prev = process.env.GENESEED_CONTEXT_BUDGET;
      if (row.env === undefined) delete process.env.GENESEED_CONTEXT_BUDGET; else process.env.GENESEED_CONTEXT_BUDGET = row.env;
      try {
        const shared = body('SHARED', row.rules);
        fs.mkdirSync(path.dirname(tierRules), { recursive: true });
        fs.writeFileSync(tierRules, `${shared}\n`);
        const [raw, text] = run({ root: cfg, event: 'SessionStart', ...(row.host ? { host: row.host, cwd: repo } : {}) });
        assert.ok(raw.length <= row.max, `the payload is ${raw.length} chars, over ${row.max}`);
        if (row.whole) assert.ok(text.includes(`${shared}\n\n`), `the shared layer is not whole:\n${text.slice(-600)}`);
        else assert.ok(text.includes(first(shared)) && !text.includes(last(shared)), `the shared layer is not cut at its tail:\n${text.slice(-600)}`);
      } finally {
        if (prev === undefined) delete process.env.GENESEED_CONTEXT_BUDGET; else process.env.GENESEED_CONTEXT_BUDGET = prev;
      }
    });
  });
}

/**
 * A sub-agent on OpenClaude gets the same budget: its SubagentStart `additionalContext` is pushed
 * whole too (0.39.0, read not run). With 150 rules the JSON line is about 11 000 characters, over
 * Claude's 9 000, and every rule arrives; on Claude the same rules are cut and the line stays
 * within 9 000 with its line end counted as two.
 */
test('budget: SubagentStart on OpenClaude carries 150 rules whole, Claude cuts them at 9 000', () => {
  for (const host of ['openclaude', null]) {
    withInstall(host ? `${host}-global` : 'claude-global', ({ cfg, tierRules }) => {
      const shared = body('SHARED', 150);
      fs.mkdirSync(path.dirname(tierRules), { recursive: true });
      fs.writeFileSync(tierRules, `${shared}\n`);
      const [raw, folded] = run({ root: cfg, event: 'SubagentStart', ...(host ? { host } : {}) });
      const ctx = JSON.parse(folded).hookSpecificOutput.additionalContext;
      if (host) {
        assert.ok(ctx.includes(shared), 'the OpenClaude sub-agent lost rules');
        assert.ok(raw.length > 9000 && raw.length + 1 <= 20000, `the JSON line is ${raw.length} chars`);
      } else {
        assert.ok(!ctx.includes(last(shared)), 'the Claude sub-agent kept every rule');
        assert.ok(raw.length + 1 <= 9000, `the JSON line is ${raw.length} chars`);
      }
    });
  }
});

/**
 * The rules budget counts what the host loads (user decision Q3, 2026-12-21). Claude Code loads a
 * layer its CLAUDE.md imports as the raw file, each rule's `source:` quote included, so the file
 * total counts that; the hook's own copy drops the sources. Here the host layer holds three rules
 * whose quotes run 3 000 characters each: 9 000-odd characters raw, a few hundred injected. Imported,
 * the session's `[rules-sweep]` line names the raw size; not imported, nothing is over and no line.
 */
test('Claude imports: the rules budget counts an imported layer as the raw file', () => {
  withInstall('claude-global', ({ cfg }) => {
    const said = 'q'.repeat(3000);
    const text = ['# User rules', '', ...[1, 2, 3].flatMap((n) => [`## R${n} — Topic ${n}`,
      `(scope: global | source: user 2026-12-01 "${said}")`, `Rule ${n} keeps its own subject apart.`, ''])].join('\n');
    fs.writeFileSync(path.join(cfg, 'user-rules.md'), text);
    const raw = [...text.replace(/\n+$/, '')].length;
    assert.ok(raw > 8000, `the fixture is not over the total raw (${raw})`);
    const carrier = (lines) => fs.writeFileSync(path.join(cfg, 'CLAUDE.md'),
      ['<!-- BEGIN GENESEED -->', '# harness', '', ...lines, '<!-- END GENESEED -->', ''].join('\n'));

    carrier(['@user-rules.md']);
    const [, imported] = run({ root: cfg, event: 'SessionStart' });
    assert.ok(imported.includes(`loads ${raw} characters, over 8000`), `no raw total in:\n${imported}`);

    carrier(['no import here']);
    const [, injected] = run({ root: cfg, event: 'SessionStart' });
    assert.ok(injected.includes('Rule 1 keeps its own subject apart.'), `the layer did not load — the absence below is vacuous:\n${injected}`);
    assert.ok(!injected.includes('[rules-sweep]'), `an injected layer was counted raw:\n${injected}`);
  });
});
