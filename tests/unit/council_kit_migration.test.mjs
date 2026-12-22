// The one-time move of an install built before the `council` kit existed.
//
// Written out, not recorded. The rules this file holds, each with its sentence:
//   1. AN INSTALL THAT STILL OWNS A COUNCIL MEMBER (the skill, one of the seven kit seats, or the
//      OpenCode workflow, as its manifest's `owned` lists it) and whose `Active kits:` line does not
//      name the kit gets the kit on at its next rebuild, with one notice line naming the member.
//   2. ANY MEMBER COUNTS: an install that excluded the council skill alone still keeps its seats.
//   3. AN INSTALL THAT OWNS NO MEMBER keeps what its line says. That is a build made after the kit
//      with the kit off: it pruned the members, so a kit turned off on purpose stays off, whatever
//      release number the marker carries.
//   4. A CORE SEAT IS NOT A MEMBER: `skeptic`, `steward` and `user-advocate` ship in every install,
//      so owning one says nothing about the kit.
//   5. THE READERS THAT BYPASS installProfile (`migratedKitsOfDir`) give the same answer.
//   9. THE GENERATOR ADOPTS THE KIT ITSELF. `geneseed upgrade` reads an install's settings with the OLD
//      code, before the pull, and hands them to the new generator, which is the first code that knows
//      the kit. So a build whose `--kits` is absent, or names other kits only, keeps the members and
//      says so in one line. `--reset` and an explicit `--kits none` are the caller's own choice: off.
//      The next `--kits` build is obeyed, because the install then names the kit.
//  10. A PLAIN BUNDLE HAS NO MANIFEST: the spec files it holds stand for what it owns.
// Fixture homes only: every root is a sandbox path, and the process home is the sandbox's.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { ROOT } from '../../js/build/source.mjs';
import { homeOverrides, restoreProcessHome, sandboxProcessHome, withSandbox } from '../helpers/sandbox.mjs';

sandboxProcessHome();
test.after(() => { restoreProcessHome(); });

const { MOVED_INTO_KITS, migrateCouncilKit, migratedKitsOfDir } = await import('../../js/maintain/kit-migration.mjs');
const { installProfile } = await import('../../js/build/generate.mjs');
const { claudeConfigDir } = await import('../../js/hosts/hosts.mjs');
const { emitGlobalInto, emitProjectInto } = await import('../../js/build/driver.mjs');

/**
 * The sandbox's global Claude install, built with `kits`. With `preKit`, its carrier's kit line
 * drops `council` (or the kit `preKit` names), as a build made before the kit wrote it: the members
 * are owned, the line is silent.
 */
function install(home, kits, preKit) {
  const cfgDir = claudeConfigDir();
  fs.rmSync(cfgDir, { recursive: true, force: true });
  const w = process.stdout.write;
  const e = process.stderr.write;
  process.stdout.write = () => true;
  process.stderr.write = () => true;
  try {
    emitGlobalInto('claude', { theme: 'neutral', out: path.join(home, 'bundle'), cfgDir, footprint: 'full', kits });
  } finally { process.stdout.write = w; process.stderr.write = e; }
  if (preKit) {
    const carrier = path.join(cfgDir, 'CLAUDE.md');
    const gone = preKit === true ? 'council' : preKit;
    const rest = kits.filter((k) => k !== gone);
    fs.writeFileSync(carrier, fs.readFileSync(carrier, 'utf8').replace(/^Active kits:.*$/m, () => (rest.length ? `Active kits: ${rest.join(', ')}` : '')));
  }
  return cfgDir;
}

/** Keep only the `owned` entries `keep` accepts, as an install that excluded the rest would record. */
function ownOnly(cfgDir, keep) {
  const p = path.join(cfgDir, '.geneseed-manifest.json');
  const m = JSON.parse(fs.readFileSync(p, 'utf8'));
  m.owned = m.owned.filter(keep);
  fs.writeFileSync(p, JSON.stringify(m));
}

const MEMBER = /^(skills\/council\/|agents\/(advocate|pragmatist|visionary|framer|empiricist|operator|historian)\.md$)/;

test('rule 1: an install that owns council members and does not name the kit gets it on, one line says so', async () => {
  await withSandbox('gs-council-', (d) => {
    const cfg = install(d, ['council'], true);
    const notes = [];
    assert.deepEqual(installProfile('claude', 'global', cfg, (n) => notes.push(n)).kits, ['council']);
    assert.equal(notes.length, 1);
    assert.match(notes[0], /^council kit: on — this install still holds (skills|agents)\/\S+ from before the kit existed, so it keeps the council$/);
    // Another kit on stays on; the council is added beside it.
    const both = install(d, ['council', 'docker'], true);
    assert.deepEqual(installProfile('claude', 'global', both).kits, ['council', 'docker']);
  });
});

test('rule 2: one seat owned is enough, with the skill excluded', async () => {
  await withSandbox('gs-council-seat-', (d) => {
    const cfg = install(d, ['council'], true);
    ownOnly(cfg, (r) => !MEMBER.test(r) || r === 'agents/historian.md');
    assert.deepEqual(installProfile('claude', 'global', cfg).kits, ['council']);
  });
});

test('rule 3: an install built with the kit off owns no member and stays off', async () => {
  await withSandbox('gs-council-off-', (d) => {
    const cfg = install(d, [], false);
    const owned = JSON.parse(fs.readFileSync(path.join(cfg, '.geneseed-manifest.json'), 'utf8')).owned;
    assert.equal(owned.some((r) => MEMBER.test(r)), false, 'a kit-off build wrote a council member');
    const notes = [];
    assert.deepEqual(installProfile('claude', 'global', cfg, (n) => notes.push(n)).kits, []);
    assert.deepEqual(notes, []);
    // A line that names the kit is left as it is.
    const on = install(d, ['council'], false);
    assert.deepEqual(installProfile('claude', 'global', on).kits, ['council']);
  });
});

test('rule 4: owning only the core seats says nothing about the kit', async () => {
  await withSandbox('gs-council-core-', (d) => {
    const cfg = install(d, ['council'], true);
    ownOnly(cfg, (r) => !MEMBER.test(r));
    const owned = JSON.parse(fs.readFileSync(path.join(cfg, '.geneseed-manifest.json'), 'utf8')).owned;
    assert.ok(owned.includes('agents/skeptic.md') && owned.includes('agents/steward.md') && owned.includes('agents/user-advocate.md'));
    assert.deepEqual(migrateCouncilKit({ host: 'claude', scope: 'global', root: cfg, kits: [], knownKits: ['council'] }), []);
    // A checkout that does not ship the kit adds nothing, members owned or not.
    const pre = install(d, ['council'], true);
    assert.deepEqual(migrateCouncilKit({ host: 'claude', scope: 'global', root: pre, kits: [], knownKits: [] }), []);
  });
});

test('rule 5: migratedKitsOfDir reads the same kits as installProfile', async () => {
  await withSandbox('gs-council-readers-', (d) => {
    const cfg = install(d, ['council'], true);
    assert.deepEqual(migratedKitsOfDir(cfg, 'claude'), ['council']);
    assert.deepEqual(migratedKitsOfDir(cfg, 'claude'), installProfile('claude', 'global', cfg).kits, 'two readers, two answers');
  });
});

// Rule 1 holds for a PROJECT install too: its manifest sits in the host's layer folder
// (`<repo>/.opencode`, `<repo>/.claude`), which `claudeCfg` names for every host.
test('rule 1, project scope: an OpenCode and a Claude project install that own members get the kit on', async () => {
  await withSandbox('gs-council-proj-', (d) => {
    for (const [host, layer] of [['opencode', '.opencode'], ['claude', '.claude']]) {
      const repo = path.join(d, `repo-${host}`);
      fs.mkdirSync(repo, { recursive: true });
      const w = process.stdout.write;
      const e = process.stderr.write;
      process.stdout.write = () => true;
      process.stderr.write = () => true;
      try { emitProjectInto(host, { theme: 'neutral', out: repo, root: repo, footprint: 'full', kits: ['council'], seed: false }); }
      finally { process.stdout.write = w; process.stderr.write = e; }
      const carrier = [path.join(repo, layer, 'AGENT.md'), path.join(repo, layer, 'CLAUDE.md'), path.join(repo, 'AGENT.md'), path.join(repo, 'CLAUDE.md')]
        .filter((c) => fs.existsSync(c) && /^Active kits:/m.test(fs.readFileSync(c, 'utf8')));
      assert.ok(carrier.length, `${host}: no carrier names the kit`);
      for (const c of carrier) fs.writeFileSync(c, fs.readFileSync(c, 'utf8').replace(/^Active kits:.*$/m, ''));
      assert.deepEqual(installProfile(host, 'project', repo).kits, ['council'], `${host} project`);
      assert.deepEqual(migratedKitsOfDir(repo, host), ['council'], `${host} project, migratedKitsOfDir`);
    }
  });
});

// THE TABLE (`MOVED_INTO_KITS`). Each row names a kit whose members once shipped in every install:
//   6. `action: 'on'` is rule 1 above; `action: 'notice'` leaves the kit off and prints one line
//      naming the kit and the `--kits` flag that keeps it, because turning it on would add members
//      the install never had.
//   7. `moved` narrows what counts to the skills that were core before: owning any other member
//      says nothing. Absent, every member counts (rule 2).
test('rule 6: a notice row leaves the kit off and names it in one line', async () => {
  await withSandbox('gs-moved-notice-', (d) => {
    const cfg = install(d, ['council'], true);
    const notes = [];
    const table = [{ kit: 'council', action: 'notice' }];
    assert.deepEqual(migrateCouncilKit({ host: 'claude', scope: 'global', root: cfg, kits: [], knownKits: ['council'], table, notify: (n) => notes.push(n) }), []);
    assert.equal(notes.length, 1);
    assert.match(notes[0], /^council kit: off — this install holds (skills|agents)\/\S+ from before it moved into the kit; a rebuild removes it — pass --kits council to keep it$/);
  });
});

test('rule 7: moved narrows the members that count', async () => {
  await withSandbox('gs-moved-narrow-', (d) => {
    const cfg = install(d, ['council'], true);
    const run = (moved) => migrateCouncilKit({ host: 'claude', scope: 'global', root: cfg, kits: [], knownKits: ['council'],
      table: [{ kit: 'council', action: 'on', moved, keeps: 'it' }] });
    assert.deepEqual(run(['council']), ['council'], 'the council skill is owned, so it counts');
    // Only the seats are owned now: a row whose moved list is the skill alone sees nothing.
    ownOnly(cfg, (r) => !r.startsWith('skills/council'));
    assert.deepEqual(run(['council']), []);
    assert.deepEqual(run(undefined), ['council'], 'absent, a seat counts');
  });
});

// 8. EACH SHIPPED MOVE, by kit: the action, and the one line an install built before the move gets
//    from `installProfile` (the read-back rebuild-all, update and migrate share), with the kits it
//    rebuilds with. A build with the kit off owns no moved member and gets no line.
const MOVES = [
  ['council', 'on', ['council'], /^council kit: on — this install still holds (skills|agents)\/\S+ from before the kit existed, so it keeps the council$/],
  ['react', 'notice', [], /^react kit: off — this install holds skills\/react-view-transitions\/\S+ from before it moved into the kit; a rebuild removes it — pass --kits react to keep it$/],
  ['bruno', 'on', ['bruno'], /^bruno kit: on — this install still holds skills\/bruno\/\S+ from before the kit existed, so it keeps bruno$/],
  ['factories', 'on', ['factories'], /^factories kit: on — this install still holds skills\/(loop|factory|brick-forge|factory-forge)\/\S+ from before the kit existed, so it keeps its loops and factories$/],
  ['forge-mcp', 'on', ['forge-mcp'], /^forge-mcp kit: on — this install still holds skills\/forge-mcp\/\S+ from before the kit existed, so it keeps forge-mcp$/],
  ['visuals', 'on', ['visuals'], /^visuals kit: on — this install still holds skills\/(deck|diagram-design)\/\S+ from before the kit existed, so it keeps deck and diagram-design$/],
  ['wiki', 'on', ['wiki'], /^wiki kit: on — this install still holds skills\/daydream\/\S+ from before the kit existed, so it keeps daydream$/],
];

test('rule 8: the table holds exactly the shipped moves', () => {
  assert.deepEqual(MOVED_INTO_KITS.map((r) => [r.kit, r.action]), MOVES.map(([k, a]) => [k, a]));
});

for (const [kit, action, kits, line] of MOVES) {
  test(`rule 8: ${kit} (${action}) — an install built before the move`, async () => {
    await withSandbox(`gs-moved-${kit}-`, (d) => {
      const cfg = install(d, [kit], kit);
      const notes = [];
      assert.deepEqual(installProfile('claude', 'global', cfg, (n) => notes.push(n)).kits, kits);
      assert.equal(notes.length, 1, notes.join(' | '));
      assert.match(notes[0], line);
      const off = install(d, [], false);
      const quiet = [];
      assert.deepEqual(installProfile('claude', 'global', off, (n) => quiet.push(n)).kits, []);
      assert.deepEqual(quiet, []);
    });
  });
}

/** The generator as `upgrade` runs it: a new process, in the sandbox home. */
function drive(home, args) {
  const env = { ...process.env, ...homeOverrides(home) };
  for (const v of ['OPENCODE_CONFIG_DIR', 'CLAUDE_CONFIG_DIR']) delete env[v];
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'build-driver.mjs'), '--theme', 'neutral', ...args],
    { cwd: home, env, encoding: 'utf8', windowsHide: true });
  return { code: r.status, err: r.stderr ?? '' };
}
const KEPT = /factories kit: on — this install still holds \S+ from before the kit existed, so it keeps its loops and factories/g;
const silence = (carrier, line) => fs.writeFileSync(carrier, fs.readFileSync(carrier, 'utf8').replace(/^Active kits:.*$/m, () => line));

test('rule 9: the settings an older upgrade replays keep a moved kit, and only the caller turns it off', async () => {
  await withSandbox('gs-moved-', (d) => {
    const cfg = path.join(d, 'oc');
    const emit = ['--emit', 'opencode-global', '--config-dir', cfg, '--legacy-bundle', path.join(d, 'Harness')];
    const loop = path.join(cfg, 'skills', 'loop', 'SKILL.md');
    // [the pre-kit install's own line, the replayed flags, kept?, notice lines]
    for (const [line, flags, kept] of [
      ['', [], true],
      ['Active kits: docker', ['--kits', 'docker'], true],
      ['', ['--kits', 'none'], false],
      ['', ['--reset'], false],
    ]) {
      fs.rmSync(cfg, { recursive: true, force: true });
      assert.equal(drive(d, [...emit, '--kits', line ? 'docker,factories' : 'factories']).code, 0);
      silence(path.join(cfg, 'AGENT.md'), line);
      const r = drive(d, [...emit, ...flags]);
      assert.equal(r.code, 0, `${flags}: ${r.err}`);
      assert.equal(fs.existsSync(loop), kept, `${flags}: ${r.err}`);
      assert.equal((r.err.match(KEPT) ?? []).length, kept ? 1 : 0, r.err);
    }
    // Kept once, the install names the kit, so the user's next `--kits` is obeyed.
    fs.rmSync(cfg, { recursive: true, force: true });
    assert.equal(drive(d, [...emit, '--kits', 'factories']).code, 0);
    silence(path.join(cfg, 'AGENT.md'), '');
    assert.equal(drive(d, [...emit, '--kits', 'docker']).code, 0);
    assert.ok(fs.existsSync(loop));
    const off = drive(d, [...emit, '--kits', 'docker']);
    assert.match(off.err, /WARN: this install has kit factories; this build turns it off/);
    assert.ok(!fs.existsSync(loop));
  });
});

test('rule 10: a plain bundle keeps a moved kit too, read off its spec files', async () => {
  await withSandbox('gs-moved-', (d) => {
    const out = path.join(d, 'Harness');
    const loop = path.join(out, 'skills', 'loop.md');
    assert.equal(drive(d, ['--emit', 'files', '--out', out, '--kits', 'factories']).code, 0);
    assert.ok(fs.existsSync(loop));
    silence(path.join(out, 'AGENT.md'), '');
    const r = drive(d, ['--emit', 'files', '--out', out]);
    assert.equal(r.code, 0, r.err);
    assert.ok(fs.existsSync(loop), r.err);
    assert.equal((r.err.match(KEPT) ?? []).length, 1, r.err);
    // A first build finds no bundle, so nothing turns on.
    const fresh = path.join(d, 'fresh');
    assert.equal(drive(d, ['--emit', 'files', '--out', fresh]).code, 0);
    assert.ok(!fs.existsSync(path.join(fresh, 'skills', 'loop.md')));
  });
});
