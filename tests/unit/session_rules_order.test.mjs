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

import { OUTPUT_BUDGET, claudeImports, cmdContext } from '../../js/hosts/hooks-context.mjs';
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
 *   - SubagentStart still prints every layer: Explore, Plan and web-fetch agents load no CLAUDE.md
 *     (Claude Code docs, /en/sub-agents).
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

      const [, sub] = run({ root: cfg, event: 'SubagentStart' });
      const ctx = JSON.parse(sub).hookSpecificOutput.additionalContext;
      for (const name of [...row.skipped, ...row.kept]) {
        assert.ok(ctx.includes(layers[name].text), `SubagentStart lost the ${name} layer:\n${ctx}`);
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
 * The rules spend before PROFILE.md and MEMORY.md (review B1, the rules' share): at the budget
 * edge the profile and the memory map are the files left out, never a rules line. Here the three
 * rules layers fill the budget with the shared tail cut, so both are named on `not injected`
 * lines, the memory map first. When the rules travel by import instead (Claude), the same two
 * files and the repo's docs get the room back: the profile and the map print whole, and the
 * eager README with them.
 */
test('at the budget edge, PROFILE and MEMORY are left out before any rules line', () => {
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
    assert.ok(!edge.includes('PROFILE rule') && !edge.includes('MEMORY rule'), `PROFILE or MEMORY took rules room:\n${edge}`);
    const map = edge.indexOf('[context] memory/MEMORY.md not injected (session budget)');
    const profile = edge.indexOf('[context] PROFILE.md not injected (session budget)');
    assert.ok(map >= 0 && profile > map, `the left-out lines are missing or out of order:\n${edge}`);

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
