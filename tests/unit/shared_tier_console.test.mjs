// S5: the web console reads and writes the shared tier on a global install, and uninstall never
// reaches it. Every test here populates the tier first: an assertion that "the tier survived"
// over an empty one passes by describing an absence nobody created (D8, B5).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { foldHost } from '../../js/build/fold.mjs';
import { ROOT } from '../../js/build/source.mjs';
import { sharedPaths } from '../../js/lib/machine-dir.mjs';
import { cmdUninstall, installUninstall } from '../../js/maintain/uninstall.mjs';
import { apiMemoryDelete } from '../../js/web/actions.mjs';
import { VERSION_MARKER } from '../../js/hosts/hosts.mjs';
import { apiFleet, apiOverview } from '../../js/web/api.mjs';
import { BadRequest, NotFound, apiCatalog, apiItem, configItems, memoryDir, memoryItems, tierOf } from '../../js/web/catalog.mjs';
import { draftChoiceHead, draftRuleHead, parseDraft } from '../../js/hosts/memory-files.mjs';
import { apiDocsPage } from '../../js/web/docs.mjs';
import { webState } from '../../js/web/state.mjs';
import { STATE_ROUTES } from '../../js/web/routes.mjs';
import { apiProfile, apiProfileSave, apiRules, apiRulesDecide, apiRulesMutate } from '../../js/web/user-files.mjs';
import { homeOverrides, makeSandbox } from '../helpers/sandbox.mjs';

const ENV_KEYS = ['OPENCODE_CONFIG_DIR', 'BOB_CONFIG_DIR', 'OPENCLAUDE_CONFIG_DIR', 'CLAUDE_CONFIG_DIR',
  'GENESEED_MEMORY', 'GENESEED_HARNESS', 'GENESEED_WIKI'];

// ONE EMIT PER FILE, A FRESH COPY PER TEST. The emit took most of each test's time, and every test
// got the same tree. An install writes its own home's absolute path into what it emits (settings,
// manifests, the registry), so a copy is only the same install at the SAME path: `HOME` is one
// fixed directory, the emit runs there once, the tree is kept aside as `TEMPLATE`, and each test
// starts by replacing `HOME` with a copy of it. The tests stay independent: nothing one of them
// writes survives into the next.
const FILE_SB = makeSandbox('s5-');
const HOME = path.join(FILE_SB.path, 'home');
const TEMPLATE = path.join(FILE_SB.path, 'template');
after(() => FILE_SB.cleanup());

/** The process env a test runs under: `home` as every home variable, no relocation variable. */
function tierEnv(home) {
  const env = { ...homeOverrides(home) };
  for (const k of ENV_KEYS) env[k] = undefined;
  return env;
}

function withEnv(env, fn) {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  };
  let result;
  try { result = fn(); } catch (e) { restore(); throw e; }
  if (result && typeof result.then === 'function') return result.finally(restore);
  restore();
  return result;
}

/** The real claude-global emit into `HOME`, once, kept aside as `TEMPLATE`. */
function template() {
  if (fs.existsSync(TEMPLATE)) return;
  fs.mkdirSync(HOME);
  withEnv(tierEnv(HOME), () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'build-driver.mjs'), '--emit',
      'claude-global', '--theme', 'neutral', '--footprint', 'lean', '--legacy-bundle', path.join(HOME, 'bundle')],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env }, windowsHide: true, maxBuffer: 1 << 26 });
    assert.equal(r.status, 0, r.stderr);
  });
  fs.cpSync(HOME, TEMPLATE, { recursive: true, verbatimSymlinks: true });
}

/** Run `fn` with a sandboxed home, a real claude-global install in it, and the tier populated. */
async function withTier(fn) {
  template();
  fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  fs.cpSync(TEMPLATE, HOME, { recursive: true, verbatimSymlinks: true });
  const home = HOME;
  return withEnv(tierEnv(home), async () => {
    const cfg = path.join(home, '.claude');
    const tier = path.join(home, '.config', 'geneseed');
    fs.writeFileSync(path.join(tier, 'user-rules.md'), '# User rules\n\n## R1 — Shared rule\n(scope: global)\nBe terse.\n');
    fs.writeFileSync(path.join(tier, 'PROFILE.md'), 'I am the shared profile.\n');
    fs.rmSync(path.join(tier, 'geneseed-wiki.jsonc'));       // the seed would win over a legacy name
    fs.writeFileSync(path.join(tier, 'wiki.json'), '{"wikis": [{"name": "legacy"}]}\n');
    fs.writeFileSync(path.join(tier, 'memory', 'shared-fact.md'), '---\nname: shared-fact\ndescription: kept\n---\nbody\n');
    fs.writeFileSync(path.join(tier, 'notes', 'skill-notes', 'n.md'), 'a note\n');
    fs.writeFileSync(path.join(cfg, 'memory', 'host-fact.md'), '---\nname: host-fact\ndescription: h\n---\nh\n');
    return await fn({ home, cfg, tier });
  });
}

/** Every file under `dir` with its bytes: a before/after of this must be equal. */
function snapshot(dir) {
  const out = {};
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) {
      const p = path.join(e.parentPath, e.name);
      out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
    }
  }
  return out;
}

const quiet = (fn) => {
  const ow = process.stdout.write.bind(process.stdout);
  const ew = process.stderr.write.bind(process.stderr);
  let out = '';
  process.stdout.write = (c) => { out += c; return true; };
  process.stderr.write = () => true;
  try { return [fn(), out]; } finally { process.stdout.write = ow; process.stderr.write = ew; }
};

test('a global install reads the tier: rules, profile, memory and wiki (legacy name too)', async () => {
  await withTier(({ cfg }) => {
    const state = { target: cfg, refresh() {} };
    const rules = apiRules(state);
    assert.deepEqual(rules.rules.map((r) => r.title), ['Shared rule']);
    assert.equal(rules.shared, true);
    assert.match(apiProfile(state).text, /shared profile/);
    assert.deepEqual(memoryItems(state).map((m) => m.name).filter((n) => n.endsWith('fact')), ['shared-fact']);
    assert.ok(configItems(state).some((c) => c.name === 'wiki.json'), 'B5: the console must find wiki.json');
  });
});

// The draft as the fold writes it (fold.test.mjs pins those bytes): a header, then blocks. The
// rule Rite's record in `## Renumbered` is no draft, and a `Choose` block is a question, not a rule.
const DRAFT = '# User rules — draft\n\nNot active. The rule Rite or the console applies decisions.\n\n'
  + '## Rule from claude: Mine\n(source: /h/user-rules.md | old: R2 | sha256: aa)\n'
  + '(scope: global | trial until: 2026-12-01)\nBe terse.\nAlways.\n\n'
  + '## Renumbered\n- bob R3 -> R4: Done\n\n'
  + '## Choose: PROFILE.md\n(hosts: shared, bob | paths: /t/PROFILE.md, /b/PROFILE.md | sha256: bb)\n'
  + 'Which one becomes the shared file?\n\n'
  + '## Rule from bob: Theirs: with a colon\n(source: /b/user-rules.md | old: R1 | sha256: cc)\nStay.\n';

// Each block also says what may decide it. These keys are written by hand and no ledger holds
// them, so nothing may decide them: rule_decide.test.mjs has the blocks a real fold wrote.
test('apiRules lists the draft blocks: rule text, a Choose with its files, and no Renumbered record', async () => {
  await withTier(({ cfg, tier }) => {
    const state = { target: cfg, refresh() {} };
    assert.deepEqual(apiRules(state).drafts, [], 'no draft file is no drafts');
    fs.writeFileSync(path.join(tier, 'user-rules.draft.md'), DRAFT);
    assert.deepEqual(apiRules(state).drafts, [
      { title: 'Mine', host: 'claude', body: '(scope: global | trial until: 2026-12-01)\nBe terse.\nAlways.', key: 'aa', decisions: [] },
      { title: 'Choose: PROFILE.md', host: null, body: '', key: 'bb', decisions: [] },
      { title: 'Theirs: with a colon', host: 'bob', body: 'Stay.', key: 'cc', decisions: [] },
    ]);
    fs.rmSync(path.join(tier, 'user-rules.md'));
    assert.equal(apiRules(state).drafts.length, 3, 'a draft outlives a missing rule file');
  });
});

// A block the ledger holds as decided is what a stopped Rite write leaves: not pending. A block
// with no row is shown, and so is every block when the ledger does not parse.
test('apiRules leaves out a draft block the ledger already decided', async () => {
  await withTier(({ cfg, tier }) => {
    const state = { target: cfg, refresh() {} };
    const titles = () => apiRules(state).drafts.map((d) => d.title);
    fs.writeFileSync(path.join(tier, 'user-rules.draft.md'), DRAFT);
    const ledger = path.join(tier, '.fold-state.json');
    fs.writeFileSync(ledger, JSON.stringify({ version: 1, items: {
      aa: { kind: 'rule', host: 'claude', state: 'approved' },
      bb: { kind: 'profile', host: 'bob', state: 'pending' } } }));
    assert.deepEqual(titles(), ['Choose: PROFILE.md', 'Theirs: with a colon']);
    fs.writeFileSync(ledger, JSON.stringify({ version: 1, items: {
      bb: { kind: 'profile', host: 'bob', state: 'rejected' } } }));
    assert.deepEqual(titles(), ['Mine', 'Theirs: with a colon']);
    fs.writeFileSync(ledger, 'not json');
    assert.deepEqual(titles(), ['Mine', 'Choose: PROFILE.md', 'Theirs: with a colon']);
    // Parsed but no ledger: the fold's reader refuses it, and the console shows every block.
    fs.writeFileSync(ledger, '{"items": "x"}');
    assert.deepEqual(titles(), ['Mine', 'Choose: PROFILE.md', 'Theirs: with a colon']);
  });
});

// The writer's headings and the reader share one home, so what the fold writes is what reads back.
test('parseDraft reads the headings the fold writes', () => {
  const text = `${draftRuleHead('bob', 'A: b')}\n(sha256: aa)\nStay.\n\n${draftChoiceHead('PROFILE.md')}\n(sha256: bb)\nWhich?\n`;
  assert.deepEqual(parseDraft(text), [
    { title: 'A: b', host: 'bob', key: 'aa', body: 'Stay.' },
    { title: 'Choose: PROFILE.md', host: null, key: 'bb', body: '' },
  ]);
});

// Each rule's cost is its own block, code points / 4; the file's total also holds the header. The
// emoji is one code point and two UTF-16 units, so `String.length` would put the second row at 12.
test('apiRules prices each rule on its own block, and the file total holds the header', async () => {
  await withTier(({ cfg, tier }) => {
    fs.writeFileSync(path.join(tier, 'user-rules.md'),
      '# User rules\n\n## R1 — Shared rule\n(scope: global)\nBe terse.\n\n## R2 — Emoji\n🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉🎉\n');
    const { rules, stats } = apiRules({ target: cfg, refresh() {} });
    // '## R1 — Shared rule\n(scope: global)\nBe terse.' is 44 code points;
    // '## R2 — Emoji\n' is 14, and the 30 emoji make it 44 too.
    assert.deepEqual(rules.map((r) => r.tokens), [11, 11]);
    // 106 code points: the two blocks, their blank separator, the 14 of '# User rules\n\n', the
    // final newline. Eight lines, the blank ones counted. A session loads 105: the final newline
    // trimmed (`loaded_chars`, held against `RULE_BUDGET`'s file total). The fixture's global Claude
    // Code install imports the tier file, so that is the raw file (`loaded_whole`), which here holds no
    // `source:` to make it longer.
    assert.deepEqual(stats, { rules: 2, lines: 8, tokens: 26, loaded_chars: 105, loaded_whole: true,
      budget: { ruleChars: 400, fileChars: 8000, sweepDays: 30, alike: 0.4, alikeRules: 100, alikeWords: 5 } });
  });
});

test('apiProfile says whether it answers with the shared file', async () => {
  await withTier(({ home, cfg }) => {
    assert.equal(apiProfile({ target: cfg, refresh() {} }).shared, true);
    const repo = path.join(home, 'repo');
    fs.mkdirSync(repo);
    assert.equal(apiProfile({ target: repo, refresh() {} }).shared, false);
  });
});

// Two global installs read one store: one row, under the first, and a project install's own store
// beside it. The list says which installs share, so the console can name none of them.
test('a machine dir with no tier in it leaves the console on the host files', async () => {
  // I3: a 4.x machine already has this folder, for what is no tier at all. `default-install.json`
  // is the one console write that can make it. Neither is a tier: the hook reads the host files
  // there, and the console must edit what the hook reads.
  await withTier(async ({ cfg, tier }) => {
    fs.rmSync(tier, { recursive: true });
    fs.mkdirSync(path.join(tier, 'bricks'), { recursive: true });
    fs.mkdirSync(path.join(tier, 'loops'));
    fs.writeFileSync(path.join(tier, 'installs.json'), '{"roots": []}\n');
    const state = webState('neutral', cfg);
    assert.equal(tierOf(state), null, 'installs.json made a tier');
    assert.equal(memoryDir(state), path.join(cfg, 'memory'));
    assert.ok(memoryItems(state).some((i) => i.name === 'host-fact'), 'the host fact is not listed');
    assert.equal(apiProfileSave(state, { text: 'host self', fingerprint: apiProfile(state).fingerprint }).ok, true);
    assert.match(fs.readFileSync(path.join(cfg, 'PROFILE.md'), 'utf8'), /^host self/);
    assert.ok(!fs.existsSync(path.join(tier, 'PROFILE.md')), 'the console wrote into the machine dir');
    fs.writeFileSync(path.join(tier, 'default-install.json'), '{"host": "claude", "path": "x"}\n');
    assert.equal(tierOf(state), null, 'default-install.json made a tier');
    fs.mkdirSync(path.join(tier, 'memory'));
    assert.equal(tierOf(state)?.root, tier, 'the tier itself no longer counts');
  });
});

test('the memory list folds the installs that read the tier into one', async () => {
  await withTier(({ home, cfg, tier }) => {
    const bob = path.join(home, '.bob');
    fs.mkdirSync(path.join(bob, 'memory'), { recursive: true });
    const repo = path.join(home, 'repo');
    fs.mkdirSync(path.join(repo, 'memory'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'memory', 'local-fact.md'), '---\nname: local-fact\n---\nbody\n');
    const fleet = [
      { install: 'claude:global:c', state: webState('neutral', cfg) },
      { install: 'bob:global:b', state: webState('neutral', bob) },
      { install: 'bob:project:r', state: webState('neutral', repo) },
    ];
    const list = apiCatalog(fleet[0].state, 'memory', fleet);
    assert.deepEqual(list.sharedInstalls, ['claude:global:c', 'bob:global:b']);
    const installsOf = (name) => list.items.find((i) => i.name === name).installs;
    assert.deepEqual(installsOf('shared-fact'), ['claude:global:c']);
    assert.deepEqual(installsOf('local-fact'), ['bob:project:r']);
    fs.writeFileSync(path.join(repo, 'memory', 'shared-fact.md'), '---\nname: shared-fact\n---\nmine\n');
    const item = apiItem(fleet[1].state, 'memory', 'shared-fact', fleet);
    assert.deepEqual([item.install, item.installs, item.shared],
      ['bob:global:b', ['claude:global:c', 'bob:project:r'], true]);
    assert.equal(apiItem(fleet[2].state, 'memory', 'shared-fact', fleet).shared, false);
    assert.ok(fs.existsSync(path.join(tier, 'memory', 'shared-fact.md')));
  });
});

test('the wiki list says when its manifest is the shared one', async () => {
  await withTier(({ home, cfg }) => {
    const shared = (target) => {
      const state = { target, refresh() {} };
      return apiCatalog(state, 'wiki', [{ install: 'k', state }]).sharedInstalls;
    };
    assert.deepEqual(shared(cfg), ['k']);
    assert.deepEqual(shared(path.join(home, 'repo')), []);
  });
});

// The console's Memory page renders src/memory/README.md, and the emit's note for a shared store
// must reach it, or the page describes a per-host folder the install no longer writes to.
test('the Memory docs page names the shared store on a tier install, and only there', async () => {
  await withTier(({ home, cfg, tier }) => {
    const page = (target) => apiDocsPage(Object.create(webState('neutral'), { target: { value: target } }), 'memory').body;
    assert.match(page(cfg), /On this install the store is shared/);
    assert.ok(page(cfg).includes(`${tier.split(path.sep).join('/')}/memory/`), 'the note names the tier');
    assert.doesNotMatch(page(path.join(home, 'repo')), /store is shared/);
  });
});

test('the Overview counts the facts the tier holds, not the host store', async () => {
  // Two in the tier and one in the host store, so the two stores cannot give the same figure.
  await withTier(({ tier }) => {
    fs.writeFileSync(path.join(tier, 'memory', 'second-fact.md'), '---\nname: second-fact\ndescription: k\n---\nb\n');
    const row = apiFleet(webState()).installs.find((i) => i.host === 'claude' && i.scope === 'global');
    assert.equal(row?.facts, 2);
    assert.equal(row?.shared, true, 'the row must say its facts are the shared store');
  });
});

// A Claude-family install has no root `AGENT.md`: the sidebar said "built never" over a live one.
// The marker's mtime, pinned so the expected value is written here, is what both reads must answer.
test('the Overview and the fleet read one built time, off the version marker', async () => {
  await withTier(({ cfg }) => {
    assert.ok(!fs.existsSync(path.join(cfg, 'AGENT.md')), 'the fixture must lack what the old read stat-ed');
    fs.utimesSync(path.join(cfg, VERSION_MARKER), 1_700_000_000, 1_700_000_000);
    const overview = apiOverview(webState('neutral', cfg));
    assert.equal(overview.build_epoch, 1_700_000_000);
    assert.ok(overview.build_time);
    const row = apiFleet(webState()).installs.find((i) => i.host === 'claude' && i.scope === 'global');
    assert.equal(row.built_epoch, 1_700_000_000);
  });
});

// The fixture holds one of each thing a fold acts on, and a dead registry row, because that row is
// what an ordinary read of the install list prunes: without it "wrote nothing" would pass on any read.
test('the migration preview answers what the next rebuild does, and writes nothing', async () => {
  await withTier(({ home, cfg, tier }) => {
    fs.writeFileSync(path.join(cfg, 'user-rules.md'), '# User rules\n\n## R2 — Host rule\n(scope: global)\nStay.\n');
    fs.writeFileSync(path.join(cfg, 'PROFILE.md'), 'a host profile\n');
    fs.writeFileSync(path.join(cfg, 'AGENT.md'), 'an old carrier\n');
    fs.writeFileSync(path.join(tier, 'installs.json'), `${JSON.stringify([path.join(home, 'gone')])}\n`);
    const before = snapshot(home);
    assert.deepEqual(STATE_ROUTES['/api/migrate/preview'](), {
      folds: [{ host: 'claude', summary: '1 fact folded, 1 rule to approve, 1 to approve, old store moved aside', failed: [] }],
      // `prunes`: retired skill folders the next emit moves aside; this fixture has none.
      prunes: [],
      orphans: [path.join(cfg, 'AGENT.md')],
    });
    assert.deepEqual(snapshot(home), before);
  });
});

// The fingerprint covers what the page showed. A stale one writes nothing, and the page reloads.
test('apiRulesDecide decides on a fresh fingerprint and refuses a stale one', async () => {
  await withTier(({ cfg, tier }) => {
    const state = { target: cfg, refresh() {} };
    fs.writeFileSync(path.join(cfg, 'user-rules.md'), '# User rules\n\n## R2 — Mine\n(scope: global)\nBe terse.\n');
    foldHost({ host: 'claude', cfgDir: cfg, shared: sharedPaths() });
    const { key } = apiRules(state).drafts[0];
    const fp = apiRules(state).draft_fingerprint;
    assert.match(fp, /^[0-9a-f]{16}$/);
    const before = snapshot(tier);
    assert.deepEqual(apiRulesDecide(state, { key, decision: 'reject', fingerprint: 'stale' }),
      { ok: false, error: 'conflict', detail: 'The draft changed since you loaded it.' });
    assert.deepEqual(apiRulesDecide(state, { key, decision: 'reject', fingerprint: 0 }).ok, false);
    assert.deepEqual(snapshot(tier), before);
    assert.throws(() => apiRulesDecide(state, { key, decision: 'maybe', fingerprint: fp }), BadRequest);
    // An edit of the shared rules moves the fingerprint too: the number was read from them.
    fs.appendFileSync(path.join(tier, 'user-rules.md'), '\n## R5 — Later\nNew.\n');
    assert.equal(apiRulesDecide(state, { key, decision: 'reject', fingerprint: fp }).ok, false);
    const fresh = apiRules(state).draft_fingerprint;
    const res = apiRulesDecide(state, { key, decision: 'approve', fingerprint: fresh });
    assert.deepEqual([res.ok, res.id, res.rebuild], [true, 6, true]);
    assert.deepEqual(apiRules(state).drafts, []);
  });
});

// `constructor` is an own-property trap for any plain-object lookup: the page must still answer.
test('a draft block with a hostile name leaves GET /api/rules working', async () => {
  await withTier(({ cfg, tier }) => {
    const state = { target: cfg, refresh() {} };
    fs.writeFileSync(path.join(tier, 'user-rules.draft.md'),
      '# d\n\n## Choose: constructor\n(hosts: shared, claude | paths: a, b | sha256: constructor)\nq\n');
    const res = apiRules(state);
    assert.deepEqual(res.drafts, [{ title: 'Choose: constructor', host: null, body: '', key: 'constructor', decisions: [] }]);
    assert.deepEqual(res.rules.map((r) => r.title), ['Shared rule']);
  });
});

test('apiRulesDecide has nothing to decide on a project install', async () => {
  await withTier(({ home }) => {
    assert.throws(() => apiRulesDecide({ target: path.join(home, 'repo'), refresh() {} }, { decision: 'reject' }), NotFound);
  });
});

test('a global install writes the tier, never the host seed', async () => {
  await withTier(({ cfg, tier }) => {
    const state = { target: cfg, refresh() {} };
    const hostRules = fs.readFileSync(path.join(cfg, 'user-rules.md'), 'utf8');
    const hostProfile = fs.readFileSync(path.join(cfg, 'PROFILE.md'), 'utf8');
    const res = apiRulesMutate(state, { op: 'add', fingerprint: apiRules(state).fingerprint,
      title: 'Second', body: 'Be brief.', scope: 'project' });
    assert.equal(res.ok, true);
    assert.match(fs.readFileSync(path.join(tier, 'user-rules.md'), 'utf8'), /Second/);
    const p = apiProfileSave(state, { fingerprint: apiProfile(state).fingerprint, text: 'new profile' });
    assert.equal(p.ok, true);
    assert.match(fs.readFileSync(path.join(tier, 'PROFILE.md'), 'utf8'), /new profile/);
    assert.equal(fs.readFileSync(path.join(cfg, 'user-rules.md'), 'utf8'), hostRules);
    assert.equal(fs.readFileSync(path.join(cfg, 'PROFILE.md'), 'utf8'), hostProfile);
    assert.equal(apiMemoryDelete(state, 'shared-fact').archived, 'shared-fact');
    assert.ok(!fs.existsSync(path.join(tier, 'memory', 'shared-fact.md')));
    assert.ok(fs.existsSync(path.join(cfg, 'memory', 'host-fact.md')), 'the host store is not the console\'s target');
  });
});

test('a project install keeps its own files and reports no drafts', async () => {
  await withTier(({ home, tier }) => {
    const repo = path.join(home, 'repo');
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(repo, 'user-rules.md'), '# User rules\n\n## R1 — Local\n(scope: project)\nLocal only.\n');
    const state = { target: repo, refresh() {} };
    const rules = apiRules(state);
    assert.deepEqual(rules.rules.map((r) => r.title), ['Local']);
    assert.equal(rules.shared, false);
    assert.deepEqual(rules.drafts, []);
    assert.deepEqual(memoryItems(state), []);
    assert.ok(fs.existsSync(path.join(tier, 'user-rules.md')));
  });
});

for (const memory of ['keep', 'archive', 'delete']) {
  test(`installUninstall with memory=${memory} leaves a populated tier byte for byte`, async () => {
    await withTier(({ cfg, tier }) => {
      const before = snapshot(tier);
      assert.ok(Object.keys(before).length >= 6, 'sanity: the tier is populated');
      const res = installUninstall(cfg, 'claude', 'global', memory, true);
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.deepEqual(snapshot(tier), before);
      assert.equal(fs.existsSync(path.join(cfg, 'memory', 'host-fact.md')), memory === 'keep',
        'the host store follows the flag; only the tier is exempt');
    });
  });
}

test('geneseed uninstall names where the tier lives and says it stays', async () => {
  await withTier(({ cfg, tier }) => {
    const [rc, out] = quiet(() => cmdUninstall({ target: cfg, yes: true, archiveMemory: true, force: true }));
    assert.equal(rc, 0);
    assert.ok(out.includes(`the shared tier at ${tier} is never touched`), out);
    assert.ok(fs.existsSync(path.join(tier, 'memory', 'shared-fact.md')));
  });
});
