// `tests/test_harness.py`'s LIFECYCLE tier — what an install says about itself: the source
// fingerprint, the release stamp, the downgrade guard, and the status panel that renders them.
//
// A SECOND FILE RATHER THAN MORE OF `harness.test.mjs`, at the seam the ledger row already
// names. The split is by SUBJECT and not by line count: everything here is about an install's
// own identity over time, and every test below either runs the generator or reads what the
// generator wrote.
//
// THE RULE THIS FILE FOLLOWS is `harness.test.mjs`'s, and the interesting half is which way
// each property went:
//
//   * `write_version`, `read_release_version` and `_warn_if_downgrade` are PRIVATE in the port
//     and the reference calls all three directly. They did not need exporting: `writeVersion`
//     runs on EVERY emit, so a real `--emit files` exercises the marker, the `[release X]`
//     stamp and the downgrade warning through the public face — which gates the wiring too.
//   * `version_is_newer` DID need exporting, and the argument for it is written at the export
//     site in `js/build/version.mjs` rather than here. Its only caller warns or stays silent, so
//     `false` and `null` are the same observation through an emit and six of its nine claims
//     are invisible from outside.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { sourceFingerprint, readVersion, versionIsNewer } from '../../js/build/version.mjs';
import { sourceReleaseVersion } from '../../js/hosts/opencode.mjs';
import { versionVerdict, statusData, statusLines, gateSummary } from '../../js/inspect/status.mjs';
import { deadLinkTip, openclaudeDualHarnessNotes } from '../../js/inspect/doctor.mjs';
import { assertSourceComplete } from '../../js/build/bundle.mjs';
import { NOTE, isDoctorNote } from '../../js/inspect/scan.mjs';
import {
  uninstallGlobal, unmergeOpencodeJson, uninstallResolve, cmdUninstall,
  projectQualifies, installUninstall,
} from '../../js/maintain/uninstall.mjs';
import { installDeactivate, installReactivate } from '../../js/maintain/deactivate.mjs';
import { archiveStore } from '../../js/hosts/memory-files.mjs';
import {
  emitHostScopeOf, installState, installTargets, openclaudeDualHarnessRoot,
} from '../../js/hosts/installs.mjs';
import { isScratchRoot, registryRecord, registryRoots } from '../../js/hosts/registry.mjs';
import {
  VERSION_MARKER, GLOBAL_MANIFEST, opencodeConfigDir, opencodeShadowedInstall,
} from '../../js/hosts/hosts.mjs';
import { installProfile, rebuildAll, rebuildCommand } from '../../js/build/generate.mjs';
import { RENAMED_FILES } from '../../js/build/stubs.mjs';
import { aliasedTemp, ALIAS_SKIP } from '../helpers/alias.mjs';
import { CONFIG, ROOT, SRC, kitMembers, loadKits, makeCfg, upgradeCommand } from '../../js/build/source.mjs';
import {
  makeSandbox, homeOverrides, sandboxProcessHome, restoreProcessHome,
} from '../helpers/sandbox.mjs';

// `setUpModule`/`tearDownModule`, ported. THIS FILE CALLS INTO THE PRODUCT IN PROCESS —
// `cmdUninstall` and `uninstallGlobal` both run here rather than in a child — and the emit
// path's hook-shim writer targets the ENVIRONMENT's home rather than any `--out`. Without
// this, running the suite rewrites the developer's own machine-wide shim. The reference says
// the same thing in `tests/test_home_sandbox.py`.
sandboxProcessHome();
after(() => { restoreProcessHome(); });

const cfg = () => makeCfg();

function withDir(fn) {
  const sb = makeSandbox('gs-life-');
  try { return fn(sb.path); } finally { sb.cleanup(); }
}

/**
 * Run the generator, capturing stdout — which is where the downgrade warning goes.
 *
 * IN A CHILD, not through `driverMain` in process, and the warning is the reason: it is
 * written straight to `process.stdout`, so reading it in process means monkey-patching the
 * stream and hoping nothing else in the emit writes to it. A child's stdout is the whole
 * answer with no interception.
 */
function emit(out, home, extraArgs = []) {
  const r = spawnSync(process.execPath,
    [path.join(ROOT, 'bin', 'build-driver.mjs'), '--emit', 'files', '--theme', 'neutral',
      '--out', out, ...extraArgs],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, ...homeOverrides(home) },
      maxBuffer: 1 << 26,
      windowsHide: true,
    });
  if (r.status !== 0) {
    throw new Error(`emit failed (${r.status}): ${(r.stderr || r.stdout || '').slice(-1500)}`);
  }
  return `${r.stdout || ''}${r.stderr || ''}`;
}

const markerText = (d) => fs.readFileSync(path.join(d, VERSION_MARKER), 'utf8');

// ---------------------------------------------------------------------------------------------
// The source fingerprint.

test('the source fingerprint is deterministic and short', () => {
  const fp = sourceFingerprint(cfg());
  assert.equal(fp, sourceFingerprint(cfg()), 'the fingerprint moved between two calls');
  assert.match(fp, /^[0-9a-f]{12}$/);
});

test('an emit writes a marker the reader reads back', () => {
  withDir((d) => {
    const out = path.join(d, 'bundle');
    emit(out, path.join(d, 'home'));
    assert.equal(readVersion(out), sourceFingerprint(cfg()));
    assert.ok(markerText(out).includes('built'), markerText(out));
  });
});

test('reading a version where there is no marker is null', () => {
  withDir((d) => {
    assert.equal(readVersion(d), null);
  });
});

test('the marker carries the release and the fingerprint as DIFFERENT values', () => {
  // `readVersion` is the FINGERPRINT token and the `[release X]` bracket is a different name
  // and a different value — the port's own docblock says so, and a marker that conflated them
  // would satisfy every other assertion in this file. Name both, from one real emit.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    emit(out, path.join(d, 'home'));
    const text = markerText(out);
    const release = sourceReleaseVersion(cfg());
    assert.ok(text.includes(`[release ${release}]`), text);
    assert.equal(readVersion(out), sourceFingerprint(cfg()));
    assert.notEqual(readVersion(out), release,
      'the fingerprint and the release version are the same string — one of the two readers '
      + 'is answering for the other');
  });
});

test('the release version is read from the config, not restated', () => {
  assert.equal(sourceReleaseVersion(cfg()),
    JSON.parse(fs.readFileSync(CONFIG, 'utf8')).version);
});

// ---------------------------------------------------------------------------------------------
// The version verdict and the comparator underneath it.

test('the version verdict names all three states', () => {
  assert.match(versionVerdict(null, 'abc'), /no Geneseed install/);
  assert.match(versionVerdict('abc', 'abc'), /in sync/);
  assert.match(versionVerdict('old', 'new'), /differs/);
});

// The fix it names runs from any folder: the absolute node and the absolute entry of THIS
// checkout, both quoted (a Windows path holds spaces), and the `upgrade` verb, never the relative
// `./geneseed update` alias it used to print.
test('the "differs" verdict prints an absolute upgrade command', () => {
  const v = versionVerdict('old', 'new');
  const cmd = `"${process.execPath}" "${path.join(ROOT, 'bin', 'geneseed-cli.mjs')}" upgrade`;
  assert.ok(path.isAbsolute(ROOT));
  assert.equal(v, `installed build differs from the current source — run ${cmd} to apply it`);
  assert.doesNotMatch(v, /\.\/geneseed|update/);
});

// The same command, from its one home (`upgradeCommand`, js/build/source.mjs), in the two other
// places that told the user to run `./geneseed update`: the emit's incomplete-source refusal and
// doctor's dead-link tip. Both are written out, so a drift from the shared text fails here.
test('the incomplete-source refusal and the dead-link tip name the absolute upgrade command', () => {
  const cmd = `"${process.execPath}" "${path.join(ROOT, 'bin', 'geneseed-cli.mjs')}" upgrade`;
  assert.equal(upgradeCommand(), cmd);
  assert.equal(deadLinkTip(), '  tip: dead links to skills mean your source is incomplete — run '
    + `${cmd} (or re-sync src/), then re-check.\n`);
  const sb = makeSandbox();
  try {
    fs.writeFileSync(path.join(sb.path, 'AGENT.md.tmpl'), 'See {{DIR_SKILLS}}/nowhere.md\n');
    const lines = [];
    const write = process.stderr.write;
    process.stderr.write = (s) => { lines.push(String(s)); return true; };
    let thrown;
    try { assertSourceComplete({ src: sb.path }); } catch (e) { thrown = e; } finally {
      process.stderr.write = write;
    }
    assert.equal(thrown?.exitCode, 1, 'the incomplete source did not refuse');
    const said = lines.join('');
    assert.ok(said.includes(`[geneseed] ✗ Re-sync the source (run ${cmd}, or re-run the upgrade) `
      + 'and try again.\n'), said);
    assert.doesNotMatch(said, /\.\/geneseed/);
  } finally {
    sb.cleanup();
  }
});

test('version comparison is numeric, right-padded and strict', () => {
  assert.equal(versionIsNewer('1.2.0', '1.1.9'), true);
  assert.equal(versionIsNewer('1.1.0', '1.2.0'), false);
  assert.equal(versionIsNewer('1.2.0', '1.2.0'), false, 'equal must not be newer');
  assert.equal(versionIsNewer('1.10.0', '1.9.0'), true, 'numeric, not lexical');
  assert.equal(versionIsNewer('1.2', '1.1.9'), true, 'a short tuple is zero-padded');
  assert.equal(versionIsNewer('1.2.0', '1.2'), false, '1.2 == 1.2.0');
});

test('an unparseable version compares to null, not to false', () => {
  // THE DISTINCTION THE EMIT FACE CANNOT SEE, and the reason this function is exported at
  // all: `warnIfDowngrade` stays silent on both, so only a direct call can tell "older" from
  // "I could not tell".
  assert.equal(versionIsNewer('1.2.0-rc1', '1.1.0'), null);
  assert.equal(versionIsNewer('1.1.0', 'not-a-version'), null);
  assert.equal(versionIsNewer('abc', 'def'), null);
});

// ---------------------------------------------------------------------------------------------
// The downgrade guard — driven through a real emit, because that is its only caller.

test('installing over a NEWER deployed release warns, and re-stamping does not', () => {
  withDir((d) => {
    const out = path.join(d, 'bundle');
    const home = path.join(d, 'home');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, VERSION_MARKER),
      'abc123 (built 2026-01-01) [release 999.0.0]\n', 'utf8');
    const current = sourceReleaseVersion(cfg());
    const first = emit(out, home);
    assert.match(first, /older Geneseed/, first);
    assert.ok(first.includes(current), first);
    assert.ok(first.includes('999.0.0'), first);
    assert.match(first, /did you forget git pull/, first);
    // The emit just re-stamped the marker with the current release, so a second run compares
    // equal versions and must NOT warn. This half is what makes the warning a downgrade
    // guard rather than a banner.
    assert.ok(!/older Geneseed/.test(emit(out, home)), 'the warning fired on an equal release');
  });
});

test('an OLDER or unparseable deployed release does not warn', () => {
  for (const stamp of ['[release 0.0.1]', '[release rc-weird]', '']) {
    withDir((d) => {
      const out = path.join(d, 'bundle');
      fs.mkdirSync(out, { recursive: true });
      // The empty case is the LEGACY marker: written before the `[release X]` stamp existed,
      // so the reader finds no bracket at all. It is here rather than in its own test because
      // the reference's `read_release_version(...) is None` claim is only ever observable as
      // this silence.
      fs.writeFileSync(path.join(out, VERSION_MARKER),
        `abc123 (built 2026-01-01) ${stamp}\n`.replace(/ \n$/, '\n'), 'utf8');
      const said = emit(out, path.join(d, 'home'));
      assert.ok(!/older Geneseed/.test(said), `${stamp || '(legacy marker)'}: ${said}`);
    });
  }
});

test('a first write with no prior marker does not warn', () => {
  withDir((d) => {
    const said = emit(path.join(d, 'bundle'), path.join(d, 'home'));
    assert.ok(!/older Geneseed/.test(said), said);
  });
});

test('the downgrade warning can actually be produced', () => {
  // The positive control for the three silences above. Three tests asserting "no warning" are
  // all satisfied by a guard that never warns at all, and the reference has no such control —
  // its downgrade test happens to carry one only because it checks both directions in one
  // method. Named here so the silences cannot go quietly vacuous.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, VERSION_MARKER),
      'abc123 (built 2026-01-01) [release 999.0.0]\n', 'utf8');
    assert.match(emit(out, path.join(d, 'home')), /older Geneseed/);
  });
});

// ---------------------------------------------------------------------------------------------
// The status panel.

/** `src/<folder>/*.md` minus `_`-scaffolds, derived HERE rather than borrowed from the port. */
// Kit members are off in a default build, so they are not part of the counts under test.
const KIT = kitMembers(loadKits());
function specStems(folder) {
  return fs.readdirSync(path.join(SRC, folder))
    .filter((n) => n.endsWith('.md') && !n.startsWith('_') && !KIT[folder].has(n.slice(0, -3)));
}

test('status reports derived counts, a well-formed version and every structural key', () => {
  const d = statusData();
  // DERIVED INDEPENDENTLY, not with the port's own `srcStems`. The reference asserts
  // `d["agents"] == len(harness._src_stems("agents"))` — the same function on both sides of
  // the equals, which is satisfied by any function at all as long as it is used twice. A
  // plain directory listing is a second opinion.
  assert.equal(d.agents, specStems('agents').length);
  assert.equal(d.skills, specStems('skills').length);
  // AND THE LAW COUNT IS DERIVED TOO, where the reference transcribes `37`. A hard-coded
  // count is a second copy of a value under test: add a law and the test fails for being
  // out of date rather than because anything is wrong.
  const laws = [...fs.readFileSync(path.join(SRC, 'laws', 'universal.md'), 'utf8')
    .matchAll(/^### \{\{LAW:[a-z0-9-]+\}\} /gm)].length;
  assert.equal(d.laws, laws);
  // AN EQUALITY, NOT A FLOOR — see the same guard in `tests/unit/setup.test.mjs`. `> 30`
  // existed so a regex that matched nothing could not make the line above vacuously true;
  // the three-tier split fixed the corpus at nine invariants, the Law III split (X and XI
  // appended) took it to eleven, and removing the two retired laws (IX and XI, 2026-09-30) brought
  // it back to NINE — so it is stated exactly.
  assert.equal(laws, 9, `${laws} laws parsed — expected the nine invariants`);

  assert.match(d.source_fp, /^[0-9a-f]{12}$/);
  assert.equal(typeof d.version_verdict, 'string');
  assert.ok(d.version_verdict);
  for (const k of ['theme', 'accent', 'emit', 'memory_dir', 'facts', 'installed_fp',
    'agent_md', 'agent_md_present']) {
    assert.ok(k in d, `the status payload has no '${k}' — the panel reads it`);
  }
});

test('status carries the gates: bypass visibility and the ledger counted by rule', () => {
  // `gates` is the one panel key that did not exist before the 2026-09 harness review, and
  // the two things it shows had no surface at all: an `excludes.json` entry silencing every
  // gate for this cwd, and whether the gates have ever fired. Exercised on a made-up install
  // dir so the machine's real installs do not decide the answer.
  const d = statusData();
  for (const k of ['standing_down', 'asks', 'total']) assert.ok(k in d.gates, k);

  const sb = makeSandbox();
  const dir = sb.path;
  try {
    fs.mkdirSync(path.join(dir, 'notebook'));
    fs.writeFileSync(path.join(dir, 'notebook', 'gates.jsonl'), [
      JSON.stringify({ ts: 't', verb: 'git-gate', rule: 'process-5', cwd: 'x' }),
      JSON.stringify({ ts: 't', verb: 'git-gate', rule: 'law-4', cwd: 'x' }),
      JSON.stringify({ ts: 't', verb: 'git-gate', rule: 'process-5', cwd: 'x' }),
      'not json — skipped, not reported: this is a display read',
      '',
    ].join('\n'));
    // All three are git-gate asks on a host that is not Bob, so all three asked the user:
    // `classes` says so, `asked` holds them by rule, and `asks`/`total` keep their old meaning.
    let g = gateSummary([dir]);
    assert.deepEqual(g, {
      standing_down: [], asks: { 'law-4': 1, 'process-5': 2 },
      asked: { 'law-4': 1, 'process-5': 2 },
      classes: { asked: 3, 'sent-back': 0, blocked: 0, ended: 0, noted: 0, unknown: 0 }, total: 3, dead: [],
      // Per rule and class, for the console's Laws page, and the words for each class.
      by_class: {
        'law-4': { asked: 1, 'sent-back': 0, blocked: 0, ended: 0, noted: 0, unknown: 0 },
        'process-5': { asked: 2, 'sent-back': 0, blocked: 0, ended: 0, noted: 0, unknown: 0 },
      },
      class_labels: {
        asked: 'asked you', 'sent-back': 'sent the agent back', blocked: 'blocked',
        ended: 'turn ended unproven', noted: 'noted to the agent', unknown: 'unknown',
      },
    });

    // The bypass: an excludes entry covering cwd names the install as standing down.
    fs.writeFileSync(path.join(dir, 'excludes.json'),
      JSON.stringify({ excludes: [process.cwd()] }));
    g = gateSummary([dir]);
    assert.deepEqual(g.standing_down, [dir]);

    // And the row renders both, without disturbing the frame.
    const lines = statusLines({ ...d, gates: g }, false);
    const row = lines.find((l) => l.includes('gates'));
    assert.ok(row, 'no gates row');
    assert.match(row, /STANDING DOWN for this cwd/);
    // By class, the asked rules named by principle (never `law-4`), and no "asks" total.
    assert.ok(row.includes('asked you 3 (Consent Before Push 2, Deletion Is Deliberate 1)  ·  '
      + 'sent the agent back 0  ·  blocked 0  ·  turn ended unproven 0  ·  noted to the agent 0'), row);
    assert.equal(new Set(lines.map((l) => l.length)).size, 1, 'the gates row broke the frame');
    // A recorded-shape payload (no `gates`) renders no row — the 30 recordings stay valid.
    const { gates: _omit, ...legacy } = d;
    assert.ok(!statusLines(legacy, false).some((l) => l.includes('gates')));
  } finally {
    sb.cleanup();
  }
});

test('the status box is a uniform-width frame', () => {
  const lines = statusLines(statusData(), false);
  assert.ok(lines.length >= 7, `only ${lines.length} lines`);
  assert.equal(new Set(lines.map((l) => l.length)).size, 1,
    'the box rows are not all the same width');
  assert.ok('┌+'.includes(lines[0][0]), JSON.stringify(lines[0][0]));
  assert.ok('└+'.includes(lines.at(-1)[0]), JSON.stringify(lines.at(-1)[0]));
  const blob = lines.join('\n');
  for (const token of ['Geneseed', 'theme', 'components', 'version', 'source']) {
    assert.ok(blob.includes(token), `the panel never says '${token}'`);
  }
});

// ---------------------------------------------------------------------------------------------
// UNINSTALL — the other end of the lifecycle, and the one where a mistake costs a user data.

/**
 * A real `opencode-global` install in `cfg`, via the relocation variable the product reads.
 *
 * The reference calls `build.emit_opencode_global(..., cfg=cfg)` and passes the target as an
 * argument. Here the target is DISCOVERED from `OPENCODE_CONFIG_DIR` — the same substitution
 * `test_web.py` established, and the one that makes these tests gate the resolver too.
 */
function globalInstall(d) {
  const cfg = path.join(d, 'cfg');
  fs.mkdirSync(cfg, { recursive: true });
  const r = spawnSync(process.execPath,
    [path.join(ROOT, 'bin', 'build-driver.mjs'), '--emit', 'opencode-global', '--theme', 'neutral'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env, ...homeOverrides(path.join(d, 'home')), OPENCODE_CONFIG_DIR: cfg,
      },
      maxBuffer: 1 << 26,
      windowsHide: true,
    });
  if (r.status !== 0) {
    throw new Error(`opencode-global emit failed (${r.status}): `
      + `${(r.stderr || r.stdout || '').slice(-1500)}`);
  }
  return cfg;
}

/**
 * A second (or third…) pass over an EXISTING `globalInstall(d)` target, same `d` so the home
 * override and the manifest's `oldOwned` both carry over — the shape a re-emit with a changed
 * `--exclude-skills` selection actually runs under.
 */
function globalReemit(d, cfg, extraArgs = []) {
  const r = spawnSync(process.execPath,
    [path.join(ROOT, 'bin', 'build-driver.mjs'), '--emit', 'opencode-global', '--theme', 'neutral',
      ...extraArgs],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env, ...homeOverrides(path.join(d, 'home')), OPENCODE_CONFIG_DIR: cfg,
      },
      maxBuffer: 1 << 26,
      windowsHide: true,
    });
  if (r.status !== 0) {
    throw new Error(`opencode-global re-emit failed (${r.status}): `
      + `${(r.stderr || r.stdout || '').slice(-1500)}`);
  }
  return r;
}

/**
 * `contextlib.redirect_stdout` / `redirect_stderr`, and BOTH are needed here: the unmerge
 * warning goes to stdout while every refusal `cmdUninstall` makes goes to stderr. Returned
 * separately rather than joined, because "which stream said it" is part of the claim — a
 * refusal on stdout would be invisible to a caller checking for errors.
 */
// The CLI's line writer ends a line with the platform EOL (`\r\n` on Windows). A row that states a
// whole message compares it after this fold, so the same written-out text holds on every OS.
const lf = (s) => String(s).replace(/\r\n/g, '\n');

function captured(fn) {
  const outw = process.stdout.write.bind(process.stdout);
  const errw = process.stderr.write.bind(process.stderr);
  let out = '';
  let err = '';
  process.stdout.write = (chunk) => { out += chunk; return true; };
  process.stderr.write = (chunk) => { err += chunk; return true; };
  try {
    return [fn(), out, err];
  } finally {
    process.stdout.write = outw;
    process.stderr.write = errw;
  }
}

const instructionsOf = (cfg, name = 'opencode.json') =>
  JSON.parse(fs.readFileSync(path.join(cfg, name), 'utf8')).instructions;

test('a global uninstall removes what it owns and keeps the memory store', () => {
  withDir((d) => {
    const cfg = globalInstall(d);
    // Sanity FIRST: a removal test against a tree that was never installed passes by
    // describing an absence nobody created.
    assert.ok(fs.statSync(path.join(cfg, 'AGENT.md')).isFile());
    assert.ok(fs.statSync(path.join(cfg, 'skills', 'land', 'SKILL.md')).isFile());
    assert.ok(fs.statSync(path.join(cfg, 'memory')).isDirectory());
    const agentMd = path.join(cfg, 'AGENT.md').split(path.sep).join('/');
    assert.ok(instructionsOf(cfg).includes(agentMd), JSON.stringify(instructionsOf(cfg)));

    const summary = uninstallGlobal(cfg, false);

    for (const gone of ['AGENT.md', 'skills', 'agents', GLOBAL_MANIFEST, VERSION_MARKER]) {
      assert.ok(!fs.existsSync(path.join(cfg, gone)), `${gone} survived the uninstall`);
    }
    assert.ok(fs.statSync(path.join(cfg, 'memory')).isDirectory(),
      'the memory store was removed — it is the user\'s, not the install\'s');
    assert.ok(summary.unmerged);
    assert.ok(!instructionsOf(cfg).includes(agentMd),
      'opencode.json still points at an AGENT.md that no longer exists');
  });
});

test('a real global uninstall takes back only the skill denies it owns', () => {
  withDir((d) => {
    const cfg = globalInstall(d);
    const target = path.join(cfg, 'opencode.json');
    const before = JSON.parse(fs.readFileSync(target, 'utf8'));
    assert.equal(before.permission.skill.adhd, 'deny',
      'adhd carries `<!-- invocation: user -->` and must start denied');
    // A user's own policy for an unrelated name — Geneseed's manifest does not own `mine`.
    before.permission.skill.mine = 'deny';
    fs.writeFileSync(target, JSON.stringify(before));

    uninstallGlobal(cfg, false);

    const after = JSON.parse(fs.readFileSync(target, 'utf8'));
    assert.ok(!('adhd' in after.permission.skill), 'an owned deny survived a real uninstall');
    assert.equal(after.permission.skill.mine, 'deny',
      "a name Geneseed's manifest never owned was removed by uninstall");
  });
});

// Fix round (controller review): a re-emit must sweep a stale deny too, not only an uninstall.
test('a real re-emit sweeps a stale skill deny once --exclude-skills drops it', () => {
  withDir((d) => {
    const cfg = globalInstall(d);
    const target = path.join(cfg, 'opencode.json');
    let perm = JSON.parse(fs.readFileSync(target, 'utf8')).permission;
    assert.equal(perm.skill.adhd, 'deny', 'adhd did not start denied');

    globalReemit(d, cfg, ['--exclude-skills', 'adhd']);

    perm = JSON.parse(fs.readFileSync(target, 'utf8')).permission;
    assert.ok(!('adhd' in perm.skill), 'an excluded skill kept a stale deny after a re-emit');
    // A still-wanted deny rides along unaffected.
    assert.equal(perm.skill['learn-mode'], 'deny', 'a still-wanted deny was swept along with the stale one');
  });
});

// Final review: owning `skills/<name>/SKILL.md` is not owning a deny for that name — a user may
// hide a Geneseed skill from the model on their own. So the manifest records the names Geneseed
// itself WROTE a deny for (`skill_denies`), and only those are ever swept or uninstalled.
const editJson = (p, fn) => {
  const data = JSON.parse(fs.readFileSync(p, 'utf8'));
  fn(data);
  fs.writeFileSync(p, JSON.stringify(data));
};

test("a user's own deny on a Geneseed skill survives a re-emit and an uninstall", () => {
  withDir((d) => {
    const cfg = globalInstall(d);
    const target = path.join(cfg, 'opencode.json');
    const man = JSON.parse(fs.readFileSync(path.join(cfg, GLOBAL_MANIFEST), 'utf8'));
    assert.ok(man.skill_denies.includes('adhd') && !man.skill_denies.includes('brainstorm'),
      `the manifest does not record exactly the denies Geneseed wrote: ${man.skill_denies}`);
    // brainstorm is model-invocable, so Geneseed never denies it: this one is the user's.
    editJson(target, (c) => { c.permission.skill.brainstorm = 'deny'; });

    globalReemit(d, cfg, ['--exclude-skills', 'adhd']);
    let skill = JSON.parse(fs.readFileSync(target, 'utf8')).permission.skill;
    assert.equal(skill.brainstorm, 'deny', "a re-emit swept the user's own deny on a Geneseed skill");
    assert.ok(!('adhd' in skill), "Geneseed's own stale deny survived the re-emit");

    uninstallGlobal(cfg, false);
    skill = JSON.parse(fs.readFileSync(target, 'utf8')).permission.skill;
    assert.deepEqual(skill, { brainstorm: 'deny' }, 'uninstall took more, or less, than its own denies');
  });
});

test('a deny the user wrote before the first emit is never recorded as Geneseed\'s', () => {
  withDir((d) => {
    const cfg = path.join(d, 'cfg');
    fs.mkdirSync(cfg, { recursive: true });
    fs.writeFileSync(path.join(cfg, 'opencode.json'),
      JSON.stringify({ permission: { bash: {}, skill: { adhd: 'deny' } } }));
    globalReemit(d, cfg);
    const man = JSON.parse(fs.readFileSync(path.join(cfg, GLOBAL_MANIFEST), 'utf8'));
    assert.ok(!man.skill_denies.includes('adhd'), 'a pre-existing user deny was claimed');
    assert.ok(man.skill_denies.includes('learn-mode'), 'a deny Geneseed did write went unrecorded');
    uninstallGlobal(cfg, false);
    const skill = JSON.parse(fs.readFileSync(path.join(cfg, 'opencode.json'), 'utf8')).permission.skill;
    assert.deepEqual(skill, { adhd: 'deny' });
  });
});

test('an uninstall that takes back every deny drops the emptied permission.skill object', () => {
  withDir((d) => {
    const cfg = globalInstall(d);
    uninstallGlobal(cfg, false);
    const perm = JSON.parse(fs.readFileSync(path.join(cfg, 'opencode.json'), 'utf8')).permission;
    assert.ok(!('skill' in perm), `an empty skill object was left behind: ${JSON.stringify(perm)}`);
  });
});

// A2 L1, end to end: the emit records the gate-config ask keys it wrote (`edit_asks`) and the
// user's blanket "allow" it widened (`edit_shorthand`); a re-emit keeps the record; uninstall
// puts the user's "allow" back exactly.
test('the gate-config edit asks are recorded, survive a re-emit, and uninstall restores "allow"', () => {
  withDir((d) => {
    const cfg = path.join(d, 'cfg');
    fs.mkdirSync(cfg, { recursive: true });
    const target = path.join(cfg, 'opencode.json');
    fs.writeFileSync(target, JSON.stringify({ permission: { bash: {}, edit: 'allow' } }));
    globalReemit(d, cfg);
    const edit = () => JSON.parse(fs.readFileSync(target, 'utf8')).permission.edit;
    const man = () => JSON.parse(fs.readFileSync(path.join(cfg, GLOBAL_MANIFEST), 'utf8'));
    const ask = `${path.basename(cfg)}/excludes.json`;
    assert.equal(edit()[ask], 'ask', JSON.stringify(edit()));
    assert.equal(edit()['*'], 'allow');
    assert.ok(man().edit_asks.includes(ask) && man().edit_shorthand === 'allow', JSON.stringify(man()));
    globalReemit(d, cfg);
    assert.ok(man().edit_asks.includes(ask) && man().edit_shorthand === 'allow', 'a re-emit lost the record');
    uninstallGlobal(cfg, false);
    assert.equal(edit(), 'allow', 'uninstall did not restore the user\'s blanket "allow"');
  });
});

// Process 1 excluded drops its hook (owner decision, 2026-11-08), OpenCode's own rule-file asks
// included: the re-emit sweeps the keys it recorded, bare and `*/`, and including the rule again
// brings them back, recorded.
test('excluding process 1 sweeps the rule-file edit asks; including it again restores them', () => {
  withDir((d) => {
    const cfg = path.join(d, 'cfg');
    fs.mkdirSync(cfg, { recursive: true });
    const target = path.join(cfg, 'opencode.json');
    const edit = () => JSON.parse(fs.readFileSync(target, 'utf8')).permission.edit;
    const man = () => JSON.parse(fs.readFileSync(path.join(cfg, GLOBAL_MANIFEST), 'utf8'));
    const RULE_KEYS = ['user-rules.md', '*/user-rules.md', 'user-rules.draft.md', '*/user-rules.draft.md'];
    globalReemit(d, cfg);
    for (const k of RULE_KEYS) assert.ok(edit()[k] === 'ask' && man().edit_asks.includes(k), `armed: ${k}`);
    globalReemit(d, cfg, ['--exclude-rules', 'process.1']);
    for (const k of RULE_KEYS) assert.ok(!(k in edit()) && !man().edit_asks.includes(k), `excluded: ${k} stayed`);
    assert.equal(edit()[`${path.basename(cfg)}/excludes.json`], 'ask', 'the other asks stay');
    // `none` said out loud: a re-emit that omitted the flag would now be refused by the preserve
    // guard (js/build/profile.mjs), because it would hand the rule back without being asked to.
    globalReemit(d, cfg, ['--exclude-rules', 'none']);
    for (const k of RULE_KEYS) assert.ok(edit()[k] === 'ask' && man().edit_asks.includes(k), `re-included: ${k}`);
  });
});

test('a manifest with no skill_denies record sweeps nothing on re-emit', () => {
  // The safe reading of an older manifest: no record of what Geneseed wrote means no licence
  // to take anything away.
  withDir((d) => {
    const cfg = globalInstall(d);
    editJson(path.join(cfg, GLOBAL_MANIFEST), (m) => { delete m.skill_denies; });
    globalReemit(d, cfg, ['--exclude-skills', 'adhd']);
    const skill = JSON.parse(fs.readFileSync(path.join(cfg, 'opencode.json'), 'utf8')).permission.skill;
    assert.equal(skill.adhd, 'deny', 'a deny with no recorded provenance was swept');
  });
});

// OpenCode reads `<cfg>/AGENTS.md` and, ONLY when that file is absent, falls back to
// `~/.claude/CLAUDE.md` — which a Claude-global install fills with the whole harness. So the
// global emit makes sure an AGENTS.md exists: a GENESEED managed block when the file is
// absent (or already ours), and NOTHING when the user has their own, which suppresses the
// fallback by itself. Uninstall and deactivate take the block away; a file that held only
// the block goes with it.
const BEGIN = '<!-- BEGIN GENESEED -->';

test('a global OpenCode install claims AGENTS.md so the CLAUDE.md fallback cannot fire', () => {
  withDir((d) => {
    const cfg = globalInstall(d);
    const agents = path.join(cfg, 'AGENTS.md');
    assert.ok(fs.readFileSync(agents, 'utf8').startsWith(BEGIN),
      'no GENESEED block in AGENTS.md: OpenCode would load ~/.claude/CLAUDE.md beside AGENT.md');
    // NOT owned: a user may add their own rules around the block, and uninstall deletes owned files.
    const man = JSON.parse(fs.readFileSync(path.join(cfg, GLOBAL_MANIFEST), 'utf8'));
    assert.ok(!man.owned.includes('AGENTS.md'), 'AGENTS.md is in the manifest: uninstall would delete it');

    const off = installDeactivate(cfg, 'opencode', 'global');
    assert.ok(off.ok, JSON.stringify(off));
    assert.ok(!fs.existsSync(agents), 'a disabled install still suppresses the CLAUDE.md fallback');
    const on = installReactivate(cfg, 'opencode', 'global');
    assert.ok(on.ok, JSON.stringify(on));
    assert.ok(fs.readFileSync(agents, 'utf8').startsWith(BEGIN), 'reactivate did not restore the block');

    uninstallGlobal(cfg, false);
    assert.ok(!fs.existsSync(agents), 'an AGENTS.md holding only our block survived the uninstall');
  });
});

test('a user\'s own global AGENTS.md is never touched by the emit or the uninstall', () => {
  withDir((d) => {
    const cfg = path.join(d, 'cfg');
    fs.mkdirSync(cfg, { recursive: true });
    const mine = '# my rules\r\nbe terse\r\n';
    fs.writeFileSync(path.join(cfg, 'AGENTS.md'), mine, 'utf8');
    globalInstall(d);
    assert.equal(fs.readFileSync(path.join(cfg, 'AGENTS.md'), 'utf8'), mine,
      'the emit edited a user-owned AGENTS.md (it already suppresses the fallback)');
    uninstallGlobal(cfg, false);
    assert.equal(fs.readFileSync(path.join(cfg, 'AGENTS.md'), 'utf8'), mine,
      'the uninstall edited a user-owned AGENTS.md');
  });
});

// `OPENCODE_CONFIG_DIR` is ADDITIVE upstream: agents, plugins, skills and opencode.json still
// load from `$XDG_CONFIG_HOME/opencode` too. So a Geneseed manifest in BOTH means every plugin
// runs twice — the answer names the xdg dir, and is null in every other layout.
test('a Geneseed install left in the xdg dir beside OPENCODE_CONFIG_DIR is reported', () => {
  withDir((d) => {
    const saved = { env: process.env.OPENCODE_CONFIG_DIR, xdg: process.env.XDG_CONFIG_HOME };
    const relocated = path.join(d, 'relocated');
    const xdgDir = path.join(d, 'xdg', 'opencode');
    fs.mkdirSync(relocated, { recursive: true });
    fs.mkdirSync(xdgDir, { recursive: true });
    try {
      process.env.XDG_CONFIG_HOME = path.join(d, 'xdg');
      delete process.env.OPENCODE_CONFIG_DIR;
      fs.writeFileSync(path.join(xdgDir, GLOBAL_MANIFEST), '{"owned":[]}', 'utf8');
      assert.equal(opencodeShadowedInstall(), null, 'no env var: one dir, nothing shadowed');
      process.env.OPENCODE_CONFIG_DIR = relocated;
      assert.equal(opencodeShadowedInstall(), null, 'only the xdg dir holds a manifest');
      fs.writeFileSync(path.join(relocated, GLOBAL_MANIFEST), '{"owned":[]}', 'utf8');
      assert.equal(opencodeShadowedInstall(), fs.realpathSync.native(xdgDir));
      process.env.OPENCODE_CONFIG_DIR = xdgDir;
      assert.equal(opencodeShadowedInstall(), null, 'the env var names the xdg dir itself');
      assert.ok(statusLines({ ...statusData(), opencode_shadow: xdgDir })
        .some((l) => l.includes(xdgDir) && l.includes('OPENCODE_CONFIG_DIR')),
        'status does not warn about the second install');
    } finally {
      if (saved.env === undefined) delete process.env.OPENCODE_CONFIG_DIR;
      else process.env.OPENCODE_CONFIG_DIR = saved.env;
      process.env.XDG_CONFIG_HOME = saved.xdg;
    }
  });
});

// Host-compat verdict I1: OpenClaude's project carrier is additive (`.openclaude/CLAUDE.md`),
// so a repo that also has a claude or bob project install loads BOTH harnesses — there is no
// clean exclusion, only the warning `openclaudeDualHarnessRoot` feeds to status/doctor.
test('openclaudeDualHarnessRoot fires only when openclaude shares a root with claude or bob', () => {
  withDir((d) => {
    const mark = (host) => {
      const dir = path.join(d, `.${host}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, GLOBAL_MANIFEST), '{"owned":[]}', 'utf8');
    };
    assert.equal(openclaudeDualHarnessRoot(d), false, 'nothing installed yet');
    mark('openclaude');
    assert.equal(openclaudeDualHarnessRoot(d), false, 'openclaude alone shares nothing');
    mark('claude');
    assert.equal(openclaudeDualHarnessRoot(d), true, 'claude + openclaude share the root');
    assert.ok(statusLines({ ...statusData(), openclaude_dual_harness: [d] })
      .some((l) => l.includes(d) && l.includes('openclaude')),
      'status does not warn about the dual harness');
  });
  withDir((d) => {
    const mark = (host) => {
      const dir = path.join(d, `.${host}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, GLOBAL_MANIFEST), '{"owned":[]}', 'utf8');
    };
    mark('openclaude');
    mark('bob');
    assert.equal(openclaudeDualHarnessRoot(d), true, 'bob + openclaude share the root too');
  });
});

// Controller fix round: the dual-harness finding is a NOTE (a legal, deliberate configuration),
// not a problem — `cmdDoctor` must not exit 1 over it, the way it already does not for D5's
// pack-off citation note (`harness.test.mjs`'s "the gate flags an unknown pack..." test).
test('openclaudeDualHarnessNotes pins NOTE-prefixed text doctor will not count as a problem', () => {
  withDir((d) => {
    const mark = (host) => {
      const dir = path.join(d, `.${host}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, GLOBAL_MANIFEST), '{"owned":[]}', 'utf8');
    };
    mark('openclaude');
    mark('claude');
    const cwd0 = process.cwd();
    process.chdir(d);
    try {
      const notes = openclaudeDualHarnessNotes();
      const real = fs.realpathSync.native(d);
      assert.ok(notes.some((n) => n.startsWith(NOTE)
        && n.includes('[openclaude]') && n.includes(real)
        && n.includes('also carries a claude/bob per-repo install')
        && n.includes('uninstall the one you no longer use if this was not intended')),
        `note text did not match the pinned shape: ${JSON.stringify(notes)}`);
      for (const n of notes) {
        assert.ok(isDoctorNote(n), `a dual-harness line did not read as a note: ${n}`);
      }
    } finally { process.chdir(cwd0); }
  });
});

test('an owned entry that climbs out of the install is never unlinked', () => {
  // THE MANIFEST IS A FILE ON DISK, not a promise, and uninstall is the verb that DELETES what
  // it lists. Deactivate already refused an `owned` entry resolving outside its root; uninstall
  // did not, so `../outside/victim.md` was unlinked and the ancestor prune then climbed from
  // `outside/` — a walk that never meets the install dir — removing the emptied `outside/` too.
  // The in-root entry beside it is the positive control: the guard filters, it does not stop.
  withDir((d) => {
    const cfg = path.join(d, 'cfg');
    const outside = path.join(d, 'outside');
    fs.mkdirSync(cfg);
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'victim.md'), 'not geneseed\'s', 'utf8');
    fs.writeFileSync(path.join(cfg, 'mine.md'), 'geneseed\'s', 'utf8');
    fs.writeFileSync(path.join(cfg, GLOBAL_MANIFEST),
      JSON.stringify({ owned: ['../outside/victim.md', 'mine.md'] }), 'utf8');

    const summary = uninstallGlobal(cfg, false);

    assert.equal(fs.readFileSync(path.join(outside, 'victim.md'), 'utf8'), 'not geneseed\'s',
      'uninstall unlinked a file outside the install because the manifest named it');
    assert.ok(!fs.existsSync(path.join(cfg, 'mine.md')), 'the in-root owned file survived');
    assert.equal(summary.removed, 1);
    assert.deepEqual(summary.failed, []);
  });
});

test('archiving memory MOVES the store and never deletes a fact', () => {
  withDir((d) => {
    const cfg = globalInstall(d);
    fs.writeFileSync(path.join(cfg, 'memory', 'fact.md'), 'a learned fact', 'utf8');
    const summary = uninstallGlobal(cfg, true);
    assert.ok(!fs.existsSync(path.join(cfg, 'memory')), 'the store was left behind, not moved');
    assert.ok(fs.statSync(path.join(cfg, 'archived-memory')).isDirectory());
    assert.notEqual(summary.archived, null);
    const fact = path.join(summary.archived, 'fact.md');
    assert.ok(fs.statSync(fact).isFile(), 'the fact did not survive the archive');
    assert.equal(fs.readFileSync(fact, 'utf8'), 'a learned fact',
      'the fact survived by name but not by content');
  });
});

test('the unmerge warns and skips a JSONC file carrying comments', () => {
  withDir((d) => {
    const jc = path.join(d, 'opencode.jsonc');
    const original = '// keep my notes\n{\n  "instructions": ["AGENT.md", "other.md"]\n}\n';
    fs.writeFileSync(jc, original, 'utf8');
    const [changed, said] = captured(
      () => unmergeOpencodeJson(path.join(d, 'opencode.json'), 'AGENT.md'));
    assert.equal(changed, false, 'a skipped file was reported as changed');
    assert.ok(said.includes('has comments'), said);
    assert.equal(fs.readFileSync(jc, 'utf8'), original,
      'the user\'s comments were rewritten away');
  });
});

// THE RULE IS "COMMENTED", NOT ".jsonc". OpenCode parses `opencode.json` as JSONC too, so a
// user may keep notes in the plain-named file, and a rewrite drops them whatever the name is.
// All three opencode writers on the reversal side therefore refuse on `hadComments` alone:
// the unmerge leaves the bytes and names what to remove, a deactivate refuses before it moves
// a single file, and the reactivate re-add leaves the bytes and names what to add. `// mine`
// above an otherwise plain object is the smallest file that says so.
test('a commented opencode.json is refused by the unmerge exactly as a .jsonc is', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    const original = '// mine\n{\n  "instructions": ["AGENT.md", "other.md"]\n}\n';
    fs.writeFileSync(p, original, 'utf8');
    const [changed, said] = captured(() => unmergeOpencodeJson(p, 'AGENT.md'));
    assert.equal(changed, false, 'a refused file was reported as changed');
    assert.equal(lf(said), '[uninstall] opencode.json has comments — not rewriting it. '
      + 'Remove this from its "instructions" by hand: "AGENT.md"\n');
    assert.equal(fs.readFileSync(p, 'utf8'), original, 'the comments were rewritten away');
  });
});

test('a commented opencode.json stops a deactivate before any move, and a reactivate re-add', () => {
  withDir((d) => {
    const cfg = globalInstall(d);
    const p = path.join(cfg, 'opencode.json');
    const plain = fs.readFileSync(p, 'utf8');
    const commented = `// mine\n${plain}`;
    fs.writeFileSync(p, commented, 'utf8');
    const off = installDeactivate(cfg, 'opencode', 'global');
    assert.equal(off.ok, false, JSON.stringify(off));
    assert.equal(off.error, 'opencode.json has comments — refusing to rewrite it. '
      + 'Disable by hand or remove the comments first.');
    assert.ok(fs.existsSync(path.join(cfg, 'AGENT.md')), 'a refused deactivate moved files');
    assert.equal(fs.readFileSync(p, 'utf8'), commented);

    // The re-add: deactivate for real on the plain file, then the user adds a comment while
    // the install is off. Reactivate restores the files and must only SAY what to add.
    fs.writeFileSync(p, plain, 'utf8');
    assert.ok(installDeactivate(cfg, 'opencode', 'global').ok);
    const disabled = `// mine\n${fs.readFileSync(p, 'utf8')}`;
    fs.writeFileSync(p, disabled, 'utf8');
    const [on, said] = captured(() => installReactivate(cfg, 'opencode', 'global'));
    assert.ok(on.ok, JSON.stringify(on));
    const entry = path.join(cfg, 'AGENT.md').split(path.sep).join('/');
    assert.equal(lf(said), '[activate] opencode.json has comments — not rewriting it. Add this '
      + `to its "instructions" by hand: ${JSON.stringify(entry)}\n`);
    assert.equal(fs.readFileSync(p, 'utf8'), disabled, 'the re-add rewrote a commented file');
  });
});

test('the unmerge edits a comment-free JSONC file', () => {
  // The other half, and the reason the test above is not just "never touch .jsonc": the
  // refusal is about COMMENTS, not about the extension.
  withDir((d) => {
    const jc = path.join(d, 'opencode.jsonc');
    fs.writeFileSync(jc, '{"instructions": ["AGENT.md", "other.md"]}', 'utf8');
    const changed = unmergeOpencodeJson(path.join(d, 'opencode.json'), 'AGENT.md');
    assert.equal(changed, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(jc, 'utf8')).instructions, ['other.md']);
  });
});

// Task 4 / O-1: `permission.skill` denies are reversible — a
// true uninstall takes back the ones it owns. `denyNames` is `unmergeOpencodeJson`'s 3rd,
// optional argument; ownership is by NAME (the manifest's `skill_denies` record), the
// value check on top guards a user's own unrelated policy for a colliding name.
test('the unmerge strips the skill denies it owns, by name AND value, nothing else', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({
      instructions: ['AGENT.md'],
      permission: { skill: { herdr: 'deny', mine: 'deny', quiz: 'allow' } },
    }));
    const changed = unmergeOpencodeJson(path.join(d, 'opencode.json'), 'AGENT.md', ['herdr', 'quiz']);
    assert.equal(changed, true);
    const skill = JSON.parse(fs.readFileSync(p, 'utf8')).permission.skill;
    assert.ok(!('herdr' in skill), 'an owned deny survived uninstall');
    assert.equal(skill.mine, 'deny', "a name not in denyNames (not this install's) was removed");
    assert.equal(skill.quiz, 'allow',
      "a non-'deny' value for an owned name was deleted — ownership is not a licence to overwrite");
  });
});

test('deactivate then uninstall: the recorded denies go even though the instructions entry is gone', () => {
  // PR #241 review: `installDeactivate` drops the `instructions` entry and keeps the denies (no
  // denyNames); a later uninstall then finds no entry. The deny sweep must not hang off it.
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({
      instructions: ['AGENT.md'],
      permission: { skill: { herdr: 'deny', mine: 'deny' } },
    }));
    assert.equal(unmergeOpencodeJson(p, 'AGENT.md'), true, 'the deactivate half');
    assert.equal(unmergeOpencodeJson(p, 'AGENT.md', ['herdr']), true, 'the uninstall half');
    const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.deepEqual(cfg.permission.skill, { mine: 'deny' });
    assert.equal(unmergeOpencodeJson(p, 'AGENT.md', ['herdr']), false, 'nothing left is not a change');
  });
});

test('a commented opencode.jsonc is refused, and the message names the recorded denies too', () => {
  withDir((d) => {
    const jc = path.join(d, 'opencode.jsonc');
    const original = '// mine\n{\n  "instructions": ["AGENT.md"],\n'
      + '  "permission": { "skill": { "herdr": "deny", "quiz": "allow" } }\n}\n';
    fs.writeFileSync(jc, original, 'utf8');
    const [changed, said] = captured(
      () => unmergeOpencodeJson(path.join(d, 'opencode.json'), 'AGENT.md', ['herdr', 'quiz']));
    assert.equal(changed, false);
    assert.ok(said.includes('"instructions"') && said.includes('"herdr"'), said);
    assert.ok(!said.includes('"quiz"'), `a non-deny value is not ours to remove: ${said}`);
    assert.equal(fs.readFileSync(jc, 'utf8'), original);
  });
});

// THE BASH GATES GO BY THE SAME RULE AS A PACK-OFF REBUILD: RECORDED, AND STILL AS WRITTEN.
// `gates` is `unmergeOpencodeJson`'s 5th argument, the manifest's `bash_gates` — the keys an
// emit added because they were absent. Three rows, one per way a key can stand:
//   recorded, value unchanged ("git commit*": "ask", Geneseed's own verdict)  → removed
//   recorded, value the user changed ("git push*": "allow")                    → kept
//   not recorded ("npm publish*", and a "git push --force*" the record omits)  → kept
// The third row is two keys on purpose: a key Geneseed never writes, and one it does write but
// did not write HERE (the user's own, or an install older than the record) — the value alone
// is never the ownership record.
test('the unmerge takes back a recorded bash gate still as written, and nothing else', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({
      instructions: ['AGENT.md'],
      permission: { bash: {
        'git commit*': 'ask', 'git push*': 'allow', 'git push --force*': 'deny', 'npm publish*': 'ask',
      } },
    }));
    const changed = unmergeOpencodeJson(p, 'AGENT.md', [], null, ['git commit*', 'git push*']);
    assert.equal(changed, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(p, 'utf8')).permission.bash,
      { 'git push*': 'allow', 'git push --force*': 'deny', 'npm publish*': 'ask' });
  });
});

test('the unmerge drops an emptied permission.bash, and a deactivate sweeps no gate', () => {
  // An emptied `bash` object goes, as an emptied `skill` does; `permission` stays, as those
  // sweeps leave it. No 5th argument is `installDeactivate`'s call: a paused install keeps
  // every gate, the fail-closed direction.
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    const seed = { instructions: ['AGENT.md', 'other.md'], permission: { bash: { 'git commit*': 'ask' } } };
    fs.writeFileSync(p, JSON.stringify(seed));
    assert.equal(unmergeOpencodeJson(p, 'AGENT.md'), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(p, 'utf8')).permission, seed.permission);
    assert.equal(unmergeOpencodeJson(p, 'AGENT.md', [], null, ['git commit*']), true,
      'the gate sweep hangs off the instructions entry, which a deactivate already removed');
    assert.deepEqual(JSON.parse(fs.readFileSync(p, 'utf8')),
      { instructions: ['other.md'], permission: {} });
  });
});

test('a commented file names the recorded gates still as written, and only those', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    const original = '// mine\n{\n  "instructions": [],\n'
      + '  "permission": { "bash": { "git commit*": "ask", "git push*": "allow" } }\n}\n';
    fs.writeFileSync(p, original, 'utf8');
    const [changed, said] = captured(
      () => unmergeOpencodeJson(p, 'AGENT.md', [], null, ['git commit*', 'git push*']));
    assert.equal(changed, false);
    assert.equal(lf(said), '[uninstall] opencode.json has comments — not rewriting it. '
      + 'Remove these from its "permission.bash" by hand: "git commit*"\n');
    assert.equal(fs.readFileSync(p, 'utf8'), original);
  });
});

test('a real global uninstall removes every bash gate its manifest recorded', () => {
  // End to end, so the record and the sweep are the emit's own: a fresh install writes the
  // whole block and records every key of it, the user re-scopes one and adds one, and what is
  // left after the uninstall is exactly those two. The added key must be one Geneseed does not
  // ship: `npm publish*` was, until the emit began to ask on it (S9), and then it was swept.
  withDir((d) => {
    const cfg = globalInstall(d);
    const target = path.join(cfg, 'opencode.json');
    const before = JSON.parse(fs.readFileSync(target, 'utf8'));
    const man = JSON.parse(fs.readFileSync(path.join(cfg, GLOBAL_MANIFEST), 'utf8'));
    assert.deepEqual([...man.bash_gates].sort(), Object.keys(before.permission.bash).sort(),
      'a fresh install must record every gate it wrote');
    assert.equal(before.permission.bash['git commit*'], 'ask');
    before.permission.bash['git commit*'] = 'allow';
    before.permission.bash['cargo publish*'] = 'ask';
    fs.writeFileSync(target, JSON.stringify(before));

    uninstallGlobal(cfg, false);

    assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')).permission.bash,
      { 'git commit*': 'allow', 'cargo publish*': 'ask' });
  });
});

test('the unmerge touches permission.skill not at all when no denyNames are given', () => {
  // `installDeactivate` calls with no 3rd argument — same contract as the Law IV bash gates,
  // which never come back out on a pause. The denies must survive untouched.
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({
      instructions: ['AGENT.md'],
      permission: { skill: { herdr: 'deny' } },
    }));
    unmergeOpencodeJson(path.join(d, 'opencode.json'), 'AGENT.md');
    assert.equal(JSON.parse(fs.readFileSync(p, 'utf8')).permission.skill.herdr, 'deny');
  });
});

// ---------------------------------------------------------------------------------------------
// `uninstallResolve` — a bare `--target` (or the cwd) into [host, scope, root], for BOTH global
// and project installs.

/** `--emit <kind> --out <repo> --root <repo>` — a project install, made by the public entry. */
function projectInstall(repo, kind, home) {
  fs.mkdirSync(repo, { recursive: true });
  const r = spawnSync(process.execPath,
    [path.join(ROOT, 'bin', 'build-driver.mjs'), '--emit', kind, '--theme', 'neutral',
      '--out', repo, '--root', repo],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, ...homeOverrides(home) },
      maxBuffer: 1 << 26,
      windowsHide: true,
    });
  if (r.status !== 0) {
    throw new Error(`emit ${kind} failed (${r.status}): `
      + `${(r.stderr || r.stdout || '').slice(-1500)}`);
  }
  return repo;
}

/** `os.chdir` with a restoring tearDown, which every one of these tests needs. */
function inCwd(dir, fn) {
  const saved = process.cwd();
  process.chdir(dir);
  try { return fn(); } finally { process.chdir(saved); }
}

// `resolvePath(repo)` is what every branch of the resolver returns, so the expectation is the
// resolved spelling — not the one the fixture happened to hand out.
const resolved = (p) => fs.realpathSync.native(p);

test('an explicit repo target resolves to that project', () => {
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'claude', path.join(d, 'home'));
    assert.deepEqual(uninstallResolve(repo), ['claude', 'project', resolved(repo)]);
  });
});

test('an explicit marker-dir target resolves to its parent', () => {
  // The pre-existing single-target convention: point straight at `.claude/` itself.
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'claude', path.join(d, 'home'));
    assert.deepEqual(uninstallResolve(path.join(repo, '.claude')),
      ['claude', 'project', resolved(repo)]);
  });
});

test('with no target the cwd is what qualifies', () => {
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'opencode', path.join(d, 'home'));
    // An OpenCode project install carries no manifest — the emit marker is what qualifies
    // the root.
    fs.writeFileSync(path.join(repo, '.geneseed-emit'), 'opencode\n', 'utf8');
    inCwd(repo, () => {
      assert.deepEqual(uninstallResolve(null), ['opencode', 'project', resolved(repo)]);
    });
  });
});

test('a cwd reached under a SECOND SPELLING still resolves to the same root', (t) => {
  // THE REFERENCE SKIPS THIS EVERYWHERE BUT WINDOWS, and it does not have to. Its version
  // calls GetShortPathNameW, so 8.3 is the only alias it knows and every POSIX run reports
  // the test as skipped — the property (the cwd fallback CANONICALISES rather than returning
  // `cwd()` verbatim) is platform-independent and was simply ungated off Windows.
  // `tests/helpers/alias.mjs` produces an 8.3 name where one exists and a junction/symlink
  // where one does not, so this now runs on both.
  //
  // The bug it reproduces was real and came from CI: chdir-ing into the short form returned a
  // root that compared UNEQUAL to the same directory's resolved path.
  const alias = aliasedTemp();
  // A LOUD skip, not a silent return. A test that quietly passes when its fixture could not
  // be built reports coverage it does not have — which is the same failure as the reference's
  // POSIX skip, only harder to see.
  if (alias === null) { t.skip(ALIAS_SKIP); return; }
  try {
    const repo = projectInstall(path.join(alias.real, 'repo'), 'opencode',
      path.join(alias.real, 'home'));
    fs.writeFileSync(path.join(repo, '.geneseed-emit'), 'opencode\n', 'utf8');
    const viaAlias = path.join(alias.alias, 'repo');
    assert.notEqual(viaAlias, repo, `${ALIAS_SKIP} (${alias.kind})`);
    inCwd(viaAlias, () => {
      assert.deepEqual(uninstallResolve(null), ['opencode', 'project', resolved(repo)]);
    });
  } finally {
    alias.done();
  }
});

test('no target and no project marker falls back to the OpenCode global default', () => {
  withDir((d) => {
    inCwd(d, () => {
      const hit = uninstallResolve(null);
      // The host and the scope are the claim; the path is compared last because comparing
      // `opencodeConfigDir()` with itself is only a statement about which BRANCH was taken.
      assert.equal(hit[0], 'opencode');
      assert.equal(hit[1], 'global');
      assert.equal(hit[2], opencodeConfigDir());
    });
  });
});

test('a bare uninstall takes the one global install, and refuses with exit 2 when there are two', () => {
  // The cells see the words; this sees the exit code, which no cell compares. 2 is the usage
  // refusal, as for any unparsed line: the command was incomplete, nothing was attempted.
  withDir((d) => {
    const home = path.join(d, 'home');
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    const plant = (dir, emitName) => {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, '.geneseed-emit'), `${emitName}\n`);
      fs.writeFileSync(path.join(dir, GLOBAL_MANIFEST), '{"owned": [], "scope": "global"}\n');
    };
    withHome(home, () => inCwd(repo, () => {
      const claudeDir = path.join(home, '.claude');
      plant(claudeDir, 'claude-global');
      // One install: the bare resolve names it, though it is not OpenCode's.
      assert.deepEqual(uninstallResolve(null).slice(0, 2), ['claude', 'global']);
      plant(opencodeConfigDir(), 'opencode-global');
      const [rc, out, err] = captured(() => cmdUninstall({ target: null, yes: true }));
      assert.equal(rc, 2, `two installs and no --target exited ${rc}: ${out}${err}`);
      assert.equal(out, '', 'the refusal printed a target line, as if it had chosen one');
      assert.match(err, /2 global installs found/);
      assert.ok(fs.existsSync(path.join(claudeDir, GLOBAL_MANIFEST)), 'the refusal removed something');
      assert.ok(fs.existsSync(path.join(opencodeConfigDir(), GLOBAL_MANIFEST)), 'the refusal removed something');
    }), { CLAUDE_CONFIG_DIR: '' });
  });
});

test('someone else\'s plain .claude/ does not hijack the default', () => {
  // A repo with the user's OWN `.claude/` — no Geneseed manifest, no emit marker — is NOT a
  // Geneseed project install. Bare `uninstall` must keep the legacy global default, and an
  // explicit `--target` at the repo must find NOTHING rather than offering to delete it.
  withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), '{}', 'utf8');
    inCwd(repo, () => {
      const hit = uninstallResolve(null);
      assert.equal(hit[0], 'opencode');
      assert.equal(hit[1], 'global');
    });
    assert.equal(uninstallResolve(repo), null);
    assert.equal(uninstallResolve(path.join(repo, '.claude')), null);
  });
});

test('a global config dir target is classified global, not project', () => {
  // `--target <global cfg dir>` must resolve global even though the directory is NAMED like a
  // project marker (`~/.claude`, `~/.bob`) — never `<host>:project` rooted at its parent,
  // which would offer to uninstall the user's HOME. Driven through $BOB_CONFIG_DIR so no real
  // home is touched, which is also the only way the port can reach it at all.
  withDir((d) => {
    const gdir = path.join(d, '.bob');
    fs.mkdirSync(gdir, { recursive: true });
    const saved = process.env.BOB_CONFIG_DIR;
    process.env.BOB_CONFIG_DIR = gdir;
    try {
      assert.deepEqual(uninstallResolve(gdir), ['bob', 'global', resolved(gdir)]);
    } finally {
      if (saved === undefined) delete process.env.BOB_CONFIG_DIR;
      else process.env.BOB_CONFIG_DIR = saved;
    }
  });
});

test('an unknown target resolves to nothing', () => {
  withDir((d) => {
    const empty = path.join(d, 'nothing-here');
    fs.mkdirSync(empty);
    assert.equal(uninstallResolve(empty), null);
  });
});

// ---------------------------------------------------------------------------------------------
// `cmdUninstall` — the full CLI path: resolve -> summary -> confirm -> remove -> print.
//
// This is the verb that used to tell per-repo users to `rm -rf` by hand, so every test below is
// really about the same question: does it delete EXACTLY what Geneseed wrote, and nothing the
// user did.

const uninstallArgs = (target, { yes = true, archiveMemory = false, force = false } = {}) =>
  ({ target, yes, archiveMemory, force });

test('a Claude project uninstall unwires hooks and keeps the user\'s prose', () => {
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'claude', path.join(d, 'home'));
    const claude = path.join(repo, '.claude');
    // User prose AROUND the managed CLAUDE.md block must survive — the managed block is
    // Geneseed's, the file is not.
    const original = fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8');
    fs.writeFileSync(path.join(repo, 'CLAUDE.md'),
      `# my own project notes\n\n${original}\nmy own trailing note\n`, 'utf8');
    const settings = JSON.parse(
      fs.readFileSync(path.join(claude, 'settings.local.json'), 'utf8'));
    assert.ok(settings.hooks && Object.keys(settings.hooks).length,
      'sanity: the emit did not wire any hooks, so unwiring them proves nothing');

    const [rc] = captured(() => cmdUninstall(uninstallArgs(repo)));
    assert.equal(rc, 0);

    for (const gone of ['skills', 'agents', GLOBAL_MANIFEST]) {
      assert.ok(!fs.existsSync(path.join(claude, gone)), `${gone} survived`);
    }
    assert.ok(fs.statSync(path.join(claude, 'memory')).isDirectory(), 'the memory store went');
    assert.ok(fs.existsSync(path.join(repo, 'CLAUDE.md')),
      'CLAUDE.md was deleted even though the user had written in it');
    const remaining = fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8');
    assert.ok(remaining.includes('my own project notes'), remaining);
    assert.ok(remaining.includes('my own trailing note'), remaining);
    const after2 = JSON.parse(fs.readFileSync(path.join(claude, 'settings.local.json'), 'utf8'));
    assert.deepEqual(after2.hooks ?? {}, {}, 'Geneseed\'s hook groups were left wired');
  });
});

test('an OpenCode project uninstall removes the files and the instructions entry', () => {
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'opencode', path.join(d, 'home'));
    fs.writeFileSync(path.join(repo, '.geneseed-emit'), 'opencode\n', 'utf8');
    assert.ok(instructionsOf(repo).includes('AGENT.md'),
      'sanity: the emit never wired an instructions entry');

    const [rc] = captured(() => cmdUninstall(uninstallArgs(repo)));
    assert.equal(rc, 0);

    assert.ok(!fs.existsSync(path.join(repo, '.opencode')));
    assert.ok(!fs.existsSync(path.join(repo, 'AGENT.md')));
    assert.ok(fs.statSync(path.join(repo, 'memory')).isDirectory(), 'the memory store went');
    assert.ok(!(instructionsOf(repo) ?? []).includes('AGENT.md'),
      'opencode.json still points at a deleted AGENT.md');
  });
});

test('an OpenCode uninstall goes by the manifest and leaves a hand-authored file', () => {
  // The manifest is preferred over the old whole-tree rmtree, which ate everything under
  // `.opencode/` indiscriminately. This is the test that says the difference is real.
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'opencode', path.join(d, 'home'));
    fs.writeFileSync(path.join(repo, '.geneseed-emit'), 'opencode\n', 'utf8');
    const manifest = path.join(repo, '.opencode', GLOBAL_MANIFEST);
    assert.ok(fs.statSync(manifest).isFile(),
      'the opencode emit wrote no ownership manifest, so this test would pass by rmtree');
    const mine = path.join(repo, '.opencode', 'agents', 'my-own-agent.md');
    fs.writeFileSync(mine, "hand authored, not Geneseed's", 'utf8');

    const [rc] = captured(() => cmdUninstall(uninstallArgs(repo)));
    assert.equal(rc, 0);

    // Everything Geneseed owned is gone…
    assert.ok(!fs.existsSync(path.join(repo, '.opencode', 'agents', 'reviewer.md')));
    assert.ok(!fs.existsSync(manifest));
    assert.ok(!fs.existsSync(path.join(repo, 'AGENT.md')));
    // …and the user's own file, in the very directory being cleaned, survived.
    assert.ok(fs.statSync(mine).isFile(), 'the hand-authored agent was deleted');
    assert.equal(fs.readFileSync(mine, 'utf8'), "hand authored, not Geneseed's");
  });
});

// Task 5, as amended by the PR B final review: an owned file the user edited since install is
// the USER's now — exactly like a refused claim on re-emit — so an uninstall leaves it on disk
// and still COMPLETES. Keeping the manifest for it (Task 5's first shape) left the install
// 'active', and the next `rebuild-all`/`update` re-wired hooks into a repo the user had just
// uninstalled. `agents/reviewer.md` is an owned file the opencode emit writes and hashes, and it
// sits under `.opencode/` — inside `ownedDirsFor`'s watch list, so this also proves a kept file
// does not count as a directory survivor.
const editOwned = (p) => fs.writeFileSync(p, `${fs.readFileSync(p, 'utf8')}\nmine`, 'utf8');

test('uninstall keeps an edited owned file as the user\'s and completes', () => {
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'opencode', path.join(d, 'home'));
    fs.writeFileSync(path.join(repo, '.geneseed-emit'), 'opencode\n', 'utf8');
    const manifest = path.join(repo, '.opencode', GLOBAL_MANIFEST);
    const edited = path.join(repo, '.opencode', 'agents', 'reviewer.md');
    assert.ok(fs.statSync(edited).isFile(), 'the fixture assumption — reviewer.md ships — is wrong');
    editOwned(edited);
    registryRecord(repo);

    const [rc, out, err] = captured(() => cmdUninstall(uninstallArgs(repo)));
    assert.equal(rc, 0);
    assert.ok(fs.readFileSync(edited, 'utf8').endsWith('mine'), 'an edited owned file was deleted without --force');
    assert.match(err, /\[uninstall\] kept 1 file\(s\) you edited: \.opencode\/agents\/reviewer\.md — they are yours now .*--force/);
    assert.doesNotMatch(err, /KEPT/, 'a kept edit is not a failure: no "markers were KEPT" warning');
    assert.doesNotMatch(out, /INCOMPLETE/);
    assert.match(out, /\[uninstall\] done — removed \d+ file\(s\), kept 1 you edited;/);
    assert.ok(!fs.existsSync(manifest), 'the manifest survived, so the install still reads as installed');
    assert.ok(!fs.existsSync(path.join(repo, '.geneseed-emit')), 'the root marker survived');
    // Not `installState`: for OpenCode it reads 'active' off any leftover `.opencode/` dir, the
    // same answer a clean uninstall with a hand-authored file there gives (the test above). The
    // signals a rebuild-all walks are the registry row and `projectQualifies`.
    assert.equal(projectQualifies(repo, 'opencode'), false,
      'a rebuild-all would re-wire this repo: the uninstall did not complete');
    assert.deepEqual(registryRoots(), [], 'the registry still lists the uninstalled root');
  });
});

test('uninstall --force deletes an edited owned file in the same run', () => {
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'opencode', path.join(d, 'home'));
    fs.writeFileSync(path.join(repo, '.geneseed-emit'), 'opencode\n', 'utf8');
    const edited = path.join(repo, '.opencode', 'agents', 'reviewer.md');
    editOwned(edited);

    const [rc, , err] = captured(() => cmdUninstall(uninstallArgs(repo, { force: true })));
    assert.equal(rc, 0);
    assert.ok(!fs.existsSync(edited), '--force did not delete the edited owned file');
    assert.doesNotMatch(err, /kept \d+ file\(s\) you edited/);
    assert.equal(projectQualifies(repo, 'opencode'), false);
  });
});

// `.gitignore` is a real Claude-family owned file that lives DIRECTLY under the cfg dir, outside
// `ownedDirsFor`'s watch list. Kept, it must neither strand the install half-removed nor be
// deleted: the manifest, markers and registry row all go, the file stays, and the web/API caller
// gets its name back in `kept` so it can say so.
test('a kept file outside ownedDirsFor: the install is removed, the file stays, kept is reported', () => {
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'claude', path.join(d, 'home'));
    const cfg = path.join(repo, '.claude');
    const edited = path.join(cfg, '.gitignore');
    assert.ok(fs.statSync(edited).isFile(), 'the fixture assumption — .gitignore ships — is wrong');
    editOwned(edited);
    registryRecord(repo);

    const [s] = captured(() => installUninstall(repo, 'claude', 'project', 'keep', false));
    assert.equal(s.ok, true);
    assert.deepEqual(s.kept, ['.gitignore'], 'the caller must learn which files were kept');
    assert.equal(s.incomplete, undefined, 'a kept edit alone is not an incomplete uninstall');
    assert.ok(fs.readFileSync(edited, 'utf8').endsWith('mine'));
    assert.ok(!fs.existsSync(path.join(cfg, GLOBAL_MANIFEST)), 'the manifest survived');
    assert.ok(!fs.existsSync(path.join(repo, '.geneseed-emit')), 'the root marker survived');
    assert.equal(installState(repo, 'claude', 'project'), 'absent');
    assert.deepEqual(registryRoots(), [], 'the registry still lists the uninstalled root');
  });
});

test('a project uninstall deregisters the root from the install registry', () => {
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'claude', path.join(d, 'home'));
    fs.writeFileSync(path.join(repo, '.geneseed-emit'), 'claude\n', 'utf8');
    registryRecord(repo);
    assert.ok(registryRoots().map((r) => resolved(r)).includes(resolved(repo)),
      'the record did not take, so the deregistration below proves nothing');

    const [rc] = captured(() => cmdUninstall(uninstallArgs(repo)));
    assert.equal(rc, 0);
    assert.deepEqual(registryRoots(), [],
      'the registry still lists a root whose install has been removed — `upgrade` would '
      + 'rebuild into it');
  });
});

test('a root under the OS temp dir is scratch only when the registry is not', () => {
  // Agent sessions emit into scratchpads under %TEMP%; a real registry (~/.config) must not
  // keep them, while a sandboxed registry — itself under the temp dir — keeps its temp roots,
  // which is what every test and golden cell relies on.
  const tmp = os.tmpdir();
  const outside = path.join(ROOT, 'no-such-config', 'geneseed', 'installs.json');
  const insideReg = path.join(tmp, 'sb', '.config', 'geneseed', 'installs.json');
  const cases = [
    [path.join(tmp, 'scratchpad', 'proj'), outside, true],
    [path.join(tmp, 'scratchpad', 'proj'), insideReg, false],
    [path.join(ROOT, 'proj'), outside, false],
    [path.join(ROOT, 'proj'), insideReg, false],
  ];
  if (process.platform === 'win32') {
    // One directory, two spellings: the temp dir upper- and lower-cased.
    cases.push([path.join(tmp.toLowerCase(), 'scratchpad'), outside, true]);
    cases.push([path.join(tmp.toUpperCase(), 'scratchpad'), outside, true]);
  }
  for (const [root, reg, want] of cases) {
    assert.equal(isScratchRoot(root, reg), want, `${root} with registry ${reg}`);
  }
});

test('a real registry never records a temp root, and prunes one it already holds', () => {
  // The registry file OUTSIDE the temp dir, as on a real machine: a directory in the checkout,
  // removed afterwards.
  const cfgHome = fs.realpathSync(fs.mkdtempSync(path.join(ROOT, '.registry-test-')));
  const saved = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = cfgHome;
  try {
    withDir((d) => {
      const scratch = path.join(d, 'scratch');
      fs.mkdirSync(scratch);
      fs.writeFileSync(path.join(scratch, '.geneseed-emit'), 'claude\n', 'utf8');
      registryRecord(scratch);
      const file = path.join(cfgHome, 'geneseed', 'installs.json');
      assert.ok(!fs.existsSync(file), 'a temp root was recorded in a real registry');

      // A row written before this rule existed is dropped on the next read, and the file
      // rewritten without it.
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify([scratch])}\n`, 'utf8');
      assert.deepEqual(registryRoots(), []);
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), []);
    });
  } finally {
    if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = saved;
    fs.rmSync(cfgHome, { recursive: true, force: true });
  }
});

/** Refuse the next `times` renames, as a scanner holding the target does on Windows. */
function withRefusedRename(times, fn) {
  const real = fs.renameSync;
  let left = times;
  fs.renameSync = (...args) => {
    if (left-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    return real(...args);
  };
  syncBuiltinESMExports();
  try { return fn(); } finally {
    fs.renameSync = real;
    syncBuiltinESMExports();
  }
}

function withRegistryIn(d, fn) {
  const saved = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = path.join(d, 'config');
  const root = path.join(d, 'install');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, '.geneseed-emit'), 'claude\n', 'utf8');
  try { return fn(root, path.join(d, 'config', 'geneseed', 'installs.json')); } finally {
    if (saved === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = saved;
  }
}

test('a registry write survives a rename the scanner refuses for a moment', () => {
  // Measured on Windows: about 1 rename in 500 over a just-written file failed with EPERM under
  // load, and the row was lost without a word. That was the flake in the prune test above.
  withDir((d) => withRegistryIn(d, (root, file) => {
    withRefusedRename(2, () => registryRecord(root));
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).length, 1, 'a refused rename lost the row');
    assert.ok(!fs.existsSync(`${file}.tmp`), 'the temp file was left behind');
  }));
});

test('a registry write that stays refused is reported, and never breaks the build', () => {
  withDir((d) => withRegistryIn(d, (root, file) => {
    const write = process.stderr.write;
    let said = '';
    process.stderr.write = (s) => { said += s; return true; };
    try {
      withRefusedRename(1000, () => registryRecord(root));
    } finally { process.stderr.write = write; }
    assert.match(said, /could not update the install registry/);
    assert.ok(said.includes(file), `the report names no file: ${said}`);
    assert.match(said, /EPERM/);
    assert.ok(!fs.existsSync(`${file}.tmp`), 'the temp file was left behind');
  }));
});

test('a registry that cannot be read is never overwritten', () => {
  // Read as empty, a refused read made the next write save only its own root over every install.
  withDir((d) => withRegistryIn(d, (root, file) => {
    const other = path.join(d, 'other');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, '.geneseed-emit'), 'claude\n', 'utf8');
    const rows = `${JSON.stringify([other])}\n`;
    fs.writeFileSync(file, rows, 'utf8');

    const stderr = process.stderr.write;
    const read = fs.readFileSync;
    let said = '';
    process.stderr.write = (s) => { said += s; return true; };
    fs.readFileSync = (p, ...rest) => {
      if (p === file) throw Object.assign(new Error('EPERM: operation not permitted, open'), { code: 'EPERM' });
      return read(p, ...rest);
    };
    syncBuiltinESMExports();
    try {
      registryRecord(root);
      assert.deepEqual(registryRoots(), []);
    } finally {
      process.stderr.write = stderr;
      fs.readFileSync = read;
      syncBuiltinESMExports();
    }
    assert.equal(fs.readFileSync(file, 'utf8'), rows, 'a refused read dropped the rows');
    assert.match(said, /could not read the install registry/);

    fs.writeFileSync(file, 'not json', 'utf8');
    process.stderr.write = () => true;
    try { registryRecord(root); } finally { process.stderr.write = stderr; }
    assert.equal(fs.readFileSync(file, 'utf8'), 'not json', 'a damaged registry was overwritten');
  }));
});

test('a missing registry is an empty one', () => {
  withDir((d) => withRegistryIn(d, (root, file) => {
    registryRecord(root);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).length, 1);
  }));
});

test('--archive-memory archives a project store', () => {
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'claude', path.join(d, 'home'));
    const claude = path.join(repo, '.claude');
    fs.writeFileSync(path.join(claude, 'memory', 'learned.md'), 'a fact', 'utf8');

    const [rc] = captured(() => cmdUninstall(uninstallArgs(repo, { archiveMemory: true })));
    assert.equal(rc, 0);
    assert.ok(!fs.existsSync(path.join(claude, 'memory')));
    const stampDirs = fs.readdirSync(path.join(claude, 'archived-memory'));
    const hits = stampDirs
      .map((s) => path.join(claude, 'archived-memory', s, 'learned.md'))
      .filter((p) => fs.existsSync(p));
    assert.equal(hits.length, 1, `expected exactly one archived copy, got ${hits.length}`);
    assert.equal(fs.readFileSync(hits[0], 'utf8'), 'a fact');
  });
});

test('no install at the target errors without raising', () => {
  withDir((d) => {
    const empty = path.join(d, 'empty');
    fs.mkdirSync(empty);
    const [rc, , err] = captured(() => cmdUninstall(uninstallArgs(empty)));
    assert.equal(rc, 1);
    assert.ok(err.includes('no Geneseed install detected'), err);
  });
});

test('without --yes it refuses when non-interactive, and touches nothing', () => {
  withDir((d) => {
    const repo = projectInstall(path.join(d, 'repo'), 'claude', path.join(d, 'home'));
    // Force the non-interactive branch regardless of how the runner's stdin is attached,
    // mirroring exactly what the verb checks. The reference replaces `sys.stdin.isatty`; here
    // `isTTY` is a plain property, so it is set and restored the same way.
    //
    // FORCED RATHER THAN ASSUMED, and that matters on this platform: a redirected stdin still
    // reads as a TTY to Python on Windows, so "the runner happens to be non-interactive" is
    // not a safe premise for either implementation.
    const saved = process.stdin.isTTY;
    let rc;
    let err;
    try {
      process.stdin.isTTY = false;
      [rc, , err] = captured(() => cmdUninstall(uninstallArgs(repo, { yes: false })));
    } finally {
      process.stdin.isTTY = saved;
    }
    assert.equal(rc, 1);
    assert.ok(err.includes('refusing to proceed without --yes'), err);
    // Refusing must not PARTIALLY uninstall — the manifest is still there.
    assert.ok(fs.existsSync(path.join(repo, '.claude', GLOBAL_MANIFEST)),
      'the refusal removed something on its way out');
  });
});

test('archiving a store moves it into a timestamped sibling', () => {
  withDir((base) => {
    const mem = path.join(base, 'memory');
    fs.mkdirSync(mem, { recursive: true });
    fs.writeFileSync(path.join(mem, 'MEMORY.md'), '# Memory Index\n- [x](x.md)\n', 'utf8');
    const dest = archiveStore(mem);
    assert.ok(!fs.existsSync(mem), 'the original was copied, not moved');
    assert.equal(path.dirname(dest), path.join(base, 'archived-memory'));
    assert.ok(fs.statSync(path.join(dest, 'MEMORY.md')).isFile(), 'the contents did not travel');
  });
});

// ---------------------------------------------------------------------------------------------
// What a global uninstall says about the installs it did NOT touch, and the double-injection
// warning a global Bob emit owes a surviving project Bob.
//
// BOTH NEED THE REGISTRY AND A CHILD EMIT TO SHARE ONE HOME, which the helpers above do not
// give: `registryRecord` runs in THIS process and reads the process environment, while an emit
// runs in a child that `homeOverrides` points at a different directory. So each test below
// moves the PROCESS's home for its own duration and hands the child the same environment —
// otherwise the child writes into one registry and the assertion reads another, and every one
// of these tests passes for the wrong reason.

/**
 * Move this process's home (and any relocation var) for the duration of `fn`.
 *
 * THE RELOCATION VAR HAS TO BE ON THIS PROCESS, NOT ONLY ON THE CHILD, and the reference says
 * why in its own fixture: `uninstallResolve`'s global arm only recognises a `--target` that IS
 * the host's own `configDir()`. Set it for the child alone and the emit lands in the right
 * place while the resolver — running here — still looks at the real one, so the uninstall
 * reports "no install" and every assertion after it is about the wrong directory.
 */
function withHome(dir, fn, extra = {}) {
  const vars = { ...homeOverrides(dir), ...extra };
  const saved = {};
  for (const k of Object.keys(vars)) saved[k] = process.env[k];
  Object.assign(process.env, vars);
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** An emit in a child that INHERITS this process's (already redirected) environment. */
function emitInherited(argv, extraEnv = {}) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'build-driver.mjs'), ...argv], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...extraEnv },
    maxBuffer: 1 << 26,
    windowsHide: true,
  });
  return { rc: r.status, out: r.stdout || '', err: r.stderr || '' };
}

test('a global uninstall reports the project installs it did not touch', () => {
  // A global uninstall never touches a project install — project hooks call the shared
  // checkout by absolute path, not the config dir being removed — but the operator should
  // still be told what else is out there, and told how to remove it.
  withDir((d) => {
    const gcfg = path.join(d, 'gcfg');
    withHome(path.join(d, 'home'), () => {
      const proj = path.join(d, 'proj');
      fs.mkdirSync(gcfg, { recursive: true });
      fs.mkdirSync(proj, { recursive: true });
      const r1 = emitInherited(['--emit', 'claude', '--theme', 'neutral',
        '--out', proj, '--root', proj]);
      assert.equal(r1.rc, 0, r1.err.slice(-800));
      fs.writeFileSync(path.join(proj, '.geneseed-emit'), 'claude\n', 'utf8');
      registryRecord(proj);
      const r2 = emitInherited(['--emit', 'opencode-global', '--theme', 'neutral'],
        { OPENCODE_CONFIG_DIR: gcfg });
      assert.equal(r2.rc, 0, r2.err.slice(-800));

      const [rc, out] = captured(() => cmdUninstall(uninstallArgs(gcfg)));
      assert.equal(rc, 0, out);
      assert.ok(out.includes(resolved(proj)), out);
      assert.ok(out.includes('claude:project'), out);
      // THE COMMAND IS THE POINT. Naming a surviving install without saying how to remove it
      // leaves the operator to guess the exact `--target` spelling the resolver accepts.
      assert.ok(out.includes(`--target "${resolved(proj)}"`), out);
    }, { OPENCODE_CONFIG_DIR: gcfg });
  });
});

test('a global uninstall with no survivors prints no inventory', () => {
  withDir((d) => {
    const gcfg = path.join(d, 'gcfg');
    withHome(path.join(d, 'home'), () => {
      fs.mkdirSync(gcfg, { recursive: true });
      const r = emitInherited(['--emit', 'opencode-global', '--theme', 'neutral'],
        { OPENCODE_CONFIG_DIR: gcfg });
      assert.equal(r.rc, 0, r.err.slice(-800));
      const [rc, out] = captured(() => cmdUninstall(uninstallArgs(gcfg)));
      assert.equal(rc, 0, out);
      assert.ok(!out.includes('project install(s) remain'), out);
    }, { OPENCODE_CONFIG_DIR: gcfg });
  });
});

test('a global Bob emit warns when a project Bob install survives', () => {
  // A PROJECT Bob install writes the full preamble into the repo-root AGENTS.md; a GLOBAL one
  // writes it into `<cfg>/rules/geneseed.md`. With both present for the same repo, Bob may
  // auto-load BOTH — the agent then reads its whole harness twice. The emit warns rather than
  // removing anything, because which of the two the user wants is not the emit's call.
  withDir((d) => {
    const gcfg = path.join(d, 'gcfg');
    withHome(path.join(d, 'home'), () => {
      const proj = path.join(d, 'proj');
      fs.mkdirSync(proj, { recursive: true });
      const r1 = emitInherited(['--emit', 'bob', '--theme', 'neutral',
        '--out', proj, '--root', proj]);
      assert.equal(r1.rc, 0, r1.err.slice(-800));
      fs.writeFileSync(path.join(proj, '.geneseed-emit'), 'bob\n', 'utf8');
      registryRecord(proj);

      const r2 = emitInherited(['--emit', 'bob-global', '--theme', 'neutral'],
        { BOB_CONFIG_DIR: gcfg });
      assert.ok(r2.err.includes(resolved(proj)), r2.err);
      assert.ok(r2.err.includes(`--target "${resolved(proj)}"`), r2.err);
      assert.ok(r2.err.includes('uninstall'), r2.err);
      // NON-BLOCKING. A warning that aborted the emit would make the safe thing (installing
      // globally) impossible for anyone who already has a project install.
      assert.equal(r2.rc, 0, r2.err.slice(-800));
      assert.ok(fs.statSync(path.join(gcfg, 'rules', 'geneseed.md')).isFile(),
        'the warning stopped the global emit from completing');
    }, { BOB_CONFIG_DIR: gcfg });
  });
});

test('a global Bob emit is silent with no project survivors', () => {
  withDir((d) => {
    const gcfg = path.join(d, 'gcfg');
    withHome(path.join(d, 'home'), () => {
      const r = emitInherited(['--emit', 'bob-global', '--theme', 'neutral'],
        { BOB_CONFIG_DIR: gcfg });
      assert.equal(r.rc, 0, r.err.slice(-800));
      assert.equal(r.err, '', `a clean machine was warned anyway:\n${r.err}`);
    }, { BOB_CONFIG_DIR: gcfg });
  });
});

test('a global Bob emit ignores a project install for another host', () => {
  // Only a `bob` project marker qualifies. A registered claude or opencode project install is
  // not a double injection, and warning about it would train the user to ignore the warning.
  withDir((d) => {
    const gcfg = path.join(d, 'gcfg');
    withHome(path.join(d, 'home'), () => {
      const proj = path.join(d, 'proj');
      fs.mkdirSync(proj, { recursive: true });
      const r1 = emitInherited(['--emit', 'claude', '--theme', 'neutral',
        '--out', proj, '--root', proj]);
      assert.equal(r1.rc, 0, r1.err.slice(-800));
      fs.writeFileSync(path.join(proj, '.geneseed-emit'), 'claude\n', 'utf8');
      registryRecord(proj);

      const r2 = emitInherited(['--emit', 'bob-global', '--theme', 'neutral'],
        { BOB_CONFIG_DIR: gcfg });
      assert.equal(r2.rc, 0, r2.err.slice(-800));
      assert.equal(r2.err, '', `a claude project install tripped the Bob warning:\n${r2.err}`);
    }, { BOB_CONFIG_DIR: gcfg });
  });
});

// ---------------------------------------------------------------------------------------------
// Two hosts at one project root, and the shared helper both call sites read.

test('uninstalling one host reports the other still installed here', () => {
  // Two hosts at the same repo root is an ordinary state — `claude` and `bob` write into
  // different marker dirs — and removing one leaves the other silently in place. The operator
  // is told, because nothing else will tell them.
  withDir((d) => {
    const repo = path.join(d, 'repo');
    const home = path.join(d, 'home');
    fs.mkdirSync(repo, { recursive: true });
    projectInstall(repo, 'claude', home);
    projectInstall(repo, 'bob', home);
    const [rc, out] = captured(() => cmdUninstall(uninstallArgs(repo)));
    assert.equal(rc, 0, out);
    assert.ok(out.includes('also found bob:project here'), out);
  });
});

test('uninstalling one host does not erase the shared root marker a sibling install still '
  + 'needs (host-compat B2)', () => {
  // `registryRoots` (`js/hosts/registry.mjs`) keeps a registered root only while
  // `.geneseed-emit` exists there — ONE marker per shared project root, last deploy wins
  // (`profile.mjs`'s "THE MARKER IS TRUSTED ONLY FOR ITS OWN HOST"). Installing opencode then
  // claude leaves the marker naming claude; uninstalling opencode (which qualifies through its
  // OWN `.opencode/` manifest, not the marker) must leave that marker alone, because claude's
  // install is still live and the registry's self-prune does not know the difference between
  // "root abandoned" and "root's marker belongs to a surviving sibling".
  withDir((d) => {
    const repo = path.join(d, 'repo');
    const home = path.join(d, 'home');
    fs.mkdirSync(repo, { recursive: true });
    projectInstall(repo, 'opencode', home);
    projectInstall(repo, 'claude', home);
    assert.deepEqual(emitHostScopeOf(repo), ['claude', 'project'],
      'sanity: the shared marker now names claude (last deploy wins)');
    // The CLI child emits register into ITS OWN sandboxed home (`homeOverrides(home)`); the
    // registry read below runs in-process under `sandboxProcessHome()`'s home instead, so the
    // row is recorded here the same way every other in-process registry test in this file does.
    registryRecord(repo);

    const [rc] = captured(() => cmdUninstall(uninstallArgs(repo)));
    assert.equal(rc, 0);
    // opencode resolves first in HOSTS order and qualifies via its own manifest regardless of
    // the marker — confirming the uninstall really did remove opencode, not claude.
    assert.equal(installState(resolved(repo), 'opencode', 'project'), 'absent');

    assert.equal(installState(resolved(repo), 'claude', 'project'), 'active',
      "claude's own install was untouched by the opencode uninstall");
    assert.deepEqual(emitHostScopeOf(repo), ['claude', 'project'],
      "the opencode uninstall deleted claude's shared root marker");
    assert.ok(registryRoots().some((r) => {
      try { return fs.realpathSync.native(r) === resolved(repo); } catch { return false; }
    }), 'the registry silently dropped a root that still carries a live claude install');
  });
});

test('the mirror ordering: the marker names the host being removed, and must be REWRITTEN to '
  + 'the survivor rather than deleted (host-compat B2, fix round 2)', () => {
  // The previous round only guarded against deleting a marker that already named a survivor.
  // Installing claude FIRST then opencode leaves the marker naming opencode (last deploy
  // wins); opencode still resolves first in HOSTS order and is uninstalled. This time the
  // marker DOES name the host being removed, so the old guard's `marksThisHost` branch fired
  // and deleted it anyway — deregistering claude's still-live install exactly as before, just
  // from the other direction. The fix rewrites `.geneseed-emit` to the survivor's own emit
  // name instead of deleting it.
  withDir((d) => {
    const repo = path.join(d, 'repo');
    const home = path.join(d, 'home');
    fs.mkdirSync(repo, { recursive: true });
    projectInstall(repo, 'claude', home);
    projectInstall(repo, 'opencode', home);
    assert.deepEqual(emitHostScopeOf(repo), ['opencode', 'project'],
      'sanity: the shared marker now names opencode (last deploy wins)');
    registryRecord(repo);

    const [rc] = captured(() => cmdUninstall(uninstallArgs(repo)));
    assert.equal(rc, 0);
    assert.equal(installState(resolved(repo), 'opencode', 'project'), 'absent');

    assert.equal(installState(resolved(repo), 'claude', 'project'), 'active',
      "claude's own install was untouched by the opencode uninstall");
    assert.deepEqual(emitHostScopeOf(repo), ['claude', 'project'],
      "the marker still names the removed host (opencode) instead of being rewritten to "
      + 'the surviving claude install');
    assert.ok(registryRoots().some((r) => {
      try { return fs.realpathSync.native(r) === resolved(repo); } catch { return false; }
    }), 'the registry silently dropped a root that still carries a live claude install');
  });
});

test('an unrelated bare .opencode/ dir is not a surviving install (host-compat B2, fix '
  + 'round 3)', () => {
  // `installState`'s OpenCode branch answers 'active' off a bare `.opencode/` DIRECTORY's
  // existence alone (`installKind`), with no manifest or marker check — so a repo with a
  // real Claude install and an unrelated, never-emitted `.opencode/` folder (any tool can
  // make one) must not read that folder as a surviving OpenCode install. The survivor scan
  // uses `projectQualifies` (the same predicate `uninstallResolve` already trusts) instead,
  // so uninstalling Claude here finds no real survivor and the shared root markers are
  // deleted outright rather than kept or rewritten for a phantom OpenCode install.
  withDir((d) => {
    const repo = path.join(d, 'repo');
    const home = path.join(d, 'home');
    projectInstall(repo, 'claude', home);
    fs.mkdirSync(path.join(repo, '.opencode'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.opencode', 'not-geneseed.txt'), 'hello\n');
    assert.equal(projectQualifies(repo, 'opencode'), false,
      'sanity: a bare, never-emitted .opencode/ must not qualify as an OpenCode install');

    const [rc] = captured(() => cmdUninstall(uninstallArgs(repo)));
    assert.equal(rc, 0);

    assert.equal(installState(resolved(repo), 'claude', 'project'), 'absent',
      "claude's own install was not actually removed");
    assert.equal(emitHostScopeOf(repo), null,
      'the shared marker was kept or rewritten for a phantom OpenCode survivor instead of '
      + 'being deleted outright');
    assert.ok(!fs.existsSync(path.join(repo, '.geneseed-theme')), '.geneseed-theme was kept');
    // The unrelated directory itself is untouched — uninstall only ever claims what it owns.
    assert.ok(fs.existsSync(path.join(repo, '.opencode', 'not-geneseed.txt')),
      'uninstall touched a directory it does not own');
  });
});

test('a single host reports nothing extra', () => {
  // The control: "also found" must be about a real second install, not a line printed always.
  withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    projectInstall(repo, 'claude', path.join(d, 'home'));
    const [rc, out] = captured(() => cmdUninstall(uninstallArgs(repo)));
    assert.equal(rc, 0, out);
    assert.ok(!out.includes('also found'), out);
  });
});

test('the emit marker is read into a host and a scope', () => {
  withDir((d) => {
    fs.writeFileSync(path.join(d, '.geneseed-emit'), 'bob-global\n', 'utf8');
    assert.deepEqual(emitHostScopeOf(d), ['bob', 'global']);
  });
});

test('no emit marker reads as nothing, not as a default', () => {
  // `null`, never a guessed host. A default here would make `projectQualifies` answer true for
  // any directory at all, and the uninstall resolver would offer to remove strangers' folders.
  withDir((d) => {
    assert.equal(emitHostScopeOf(d), null);
  });
});

test('an opencode project qualifies through the shared helper', () => {
  // OpenCode is the host with no project manifest, so `projectQualifies` falls through to the
  // emit marker — which is the branch `emitHostScopeOf` exists to serve, and the reason both
  // call sites read one helper instead of parsing the marker twice.
  withDir((d) => {
    const repo = path.join(d, 'repo');
    projectInstall(repo, 'opencode', path.join(d, 'home'));
    fs.writeFileSync(path.join(repo, '.geneseed-emit'), 'opencode\n', 'utf8');
    assert.equal(projectQualifies(repo, 'opencode'), true);
  });
});

test('an unrecognised target is described by the target, not by a default', () => {
  // Reaching the error branch always means `--target` was GIVEN — the no-target path falls
  // back to the OpenCode global default and never returns null — so the message must name
  // what the user typed. Falling back to the default path here would tell someone their
  // OpenCode config is missing when they asked about a directory somewhere else entirely.
  withDir((d) => {
    const empty = path.join(d, 'nothing');
    fs.mkdirSync(empty, { recursive: true });
    const [rc, , err] = captured(() => cmdUninstall(uninstallArgs(empty)));
    assert.equal(rc, 1);
    assert.ok(err.includes(resolved(empty)), err);
  });
});

test('colour adds ANSI without changing the line count', () => {
  const d = statusData();
  const plain = statusLines(d, false);
  const colored = statusLines(d, true);
  assert.equal(plain.length, colored.length);
  assert.ok(!plain.join('').includes('['), 'the plain panel carries ANSI');
  assert.ok(colored.join('').includes('['), 'the coloured panel carries no ANSI');
});

// ---------------------------------------------------------------------------------------------
// The install profile: what `rebuild-all` reads back, and what `status` now shows.

test('an install profile reads back every setting it was built with, and its argv reproduces them', () => {
  // THE ROUND TRIP IS THE CLAIM. `status` promises an agent that the `rebuild` command it
  // prints re-emits the install unchanged; the only way to say that without recording anything
  // is to build with that argv into a second tree and read the same seven settings back.
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(repo);
    const r = emitInherited(['--emit', 'opencode', '--theme', 'imperial', '--out', repo,
      '--root', repo, '--footprint', 'full', '--posture', 'mentor', '--mode', 'foreman',
      '--doctrines', 'craft,rigor', '--exclude-rules', 'craft 1']);
    assert.equal(r.rc, 0, r.err);

    const p = installProfile('opencode', 'project', repo);
    assert.equal(p.state, 'active');
    assert.equal(p.emit, 'opencode');
    assert.equal(p.theme, 'imperial');
    assert.equal(p.footprint, 'full');
    assert.equal(p.posture, 'mentor');
    assert.equal(p.mode, 'foreman');
    assert.deepEqual(p.doctrines, ['craft', 'rigor']);
    assert.equal(p.excludeRules.length, 1, JSON.stringify(p.excludeRules));

    const repo2 = path.join(sb.path, 'repo2');
    fs.mkdirSync(repo2);
    const r2 = emitInherited(p.argv.map((a) => (a === repo ? repo2 : a)));
    assert.equal(r2.rc, 0, r2.err);
    const p2 = installProfile('opencode', 'project', repo2);
    for (const k of ['emit', 'theme', 'footprint', 'posture', 'mode', 'doctrines', 'excludeRules']) {
      assert.deepEqual(p2[k], p[k], `${k} did not survive its own rebuild argv`);
    }
  } finally {
    sb.cleanup();
  }
});

test('a global install profile names its own config dir, and its argv rebuilds exactly there', () => {
  // A global root is wherever the host's resolver pointed — env overrides included — so the
  // argv must carry it: run from a shell without that override it would otherwise re-emit into
  // the host's DEFAULT dir. The round trip is into a second dir, which it can only reach by the
  // flag.
  const sb = makeSandbox();
  try {
    const g1 = path.join(sb.path, 'g1');
    const r = emitInherited(['--emit', 'opencode-global', '--theme', 'imperial',
      '--config-dir', g1, '--mode', 'foreman']);
    assert.equal(r.rc, 0, r.err);

    const p = installProfile('opencode', 'global', g1);
    assert.deepEqual(p.argv.slice(-2), ['--config-dir', g1]);
    assert.equal(p.theme, 'imperial');
    assert.equal(p.mode, 'foreman');

    const g2 = path.join(sb.path, 'g2');
    const r2 = emitInherited(p.argv.map((a) => (a === g1 ? g2 : a)));
    assert.equal(r2.rc, 0, r2.err);
    const p2 = installProfile('opencode', 'global', g2);
    for (const k of ['emit', 'theme', 'footprint', 'posture', 'mode', 'doctrines', 'excludeRules']) {
      assert.deepEqual(p2[k], p[k], `${k} did not survive its own rebuild argv`);
    }
  } finally {
    sb.cleanup();
  }
});

/**
 * Builds `host` into `repo` and returns `installProfile(host, 'project', repo)`'s seven
 * read-back axes relevant here (theme/posture/mode/doctrines/excludeRules/excludeSkills/trust)
 * — a shared helper so the shared-repo tests below assert the same shape for every host
 * without three copies of the same seven-line struct literal.
 */
function emitAndProfile(host, repo, { theme, posture, mode, doctrines, excludeRules, excludeSkills }) {
  const argv = ['--emit', host, '--theme', theme, '--out', repo, '--root', repo,
    '--posture', posture, '--mode', mode, '--doctrines', doctrines];
  if (excludeRules) argv.push('--exclude-rules', excludeRules);
  if (excludeSkills) argv.push('--exclude-skills', excludeSkills);
  const r = emitInherited(argv);
  assert.equal(r.rc, 0, r.err);
  return installProfile(host, 'project', repo);
}

test('an openclaude per-repo install profile reads its own carrier, not a sibling root file, '
  + 'on every axis (host-compat B1, both fix rounds)', () => {
  // OpenClaude's project carrier is `<repo>/.openclaude/CLAUDE.md`, not `<repo>/CLAUDE.md`
  // (`carrierInLayer` in `js/build/driver.mjs`'s `CLAUDE_SHAPED.openclaude`). ROUND 1's bug:
  // `installProfile` read theme/posture/mode/doctrines off `firstCarrier`'s root-only
  // `CARRIERS` list, which never looked inside `.openclaude/`, so an openclaude per-repo
  // install always read back as the defaults regardless of what it was built with. ROUND 2's
  // bug, introduced by round 1's own fix: once `host`-narrowing tried OpenClaude's own carrier
  // FIRST and fell through to the root `CLAUDE.md` whenever that carrier's probe answered
  // `undefined`, excludeRules/excludeSkills — whose marker line is written ONLY when something
  // is excluded, so "nothing excluded" is the common, undefined-returning case — silently
  // picked up a SIBLING Claude install's exclusions instead of staying `[]`.
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(repo);
    const oc = emitAndProfile('openclaude', repo,
      { theme: 'imperial', posture: 'mentor', mode: 'foreman', doctrines: 'craft' });
    assert.equal(oc.state, 'active');
    assert.equal(oc.theme, 'imperial');
    assert.equal(oc.posture, 'mentor');
    assert.equal(oc.mode, 'foreman');
    assert.deepEqual(oc.doctrines, ['craft']);
    assert.deepEqual(oc.excludeRules, []);
    assert.deepEqual(oc.excludeSkills, []);

    // Sharing the repo with a Claude Code install that EXCLUDES something must not leak either
    // Claude's settings OR Claude's exclusions into OpenClaude's own read-back.
    const claude = emitAndProfile('claude', repo, {
      theme: 'cyberpunk', posture: 'peer', mode: 'direct', doctrines: 'craft',
      excludeRules: 'craft 1', excludeSkills: 'bruno',
    });
    assert.equal(claude.theme, 'cyberpunk');
    assert.equal(claude.posture, 'peer');
    assert.equal(claude.mode, 'direct');
    assert.deepEqual(claude.doctrines, ['craft']);
    assert.deepEqual(claude.excludeRules, ['craft.1']);
    assert.deepEqual(claude.excludeSkills, ['bruno']);

    const ocAfter = installProfile('openclaude', 'project', repo);
    assert.equal(ocAfter.theme, 'imperial', 'the shared root CLAUDE.md shadowed .openclaude/CLAUDE.md');
    assert.equal(ocAfter.posture, 'mentor');
    assert.equal(ocAfter.mode, 'foreman');
    assert.deepEqual(ocAfter.doctrines, ['craft']);
    assert.deepEqual(ocAfter.excludeRules, [],
      "round 2's bug: fell through its own silent carrier to claude's 'craft 1'");
    assert.deepEqual(ocAfter.excludeSkills, [],
      "round 2's bug: fell through its own silent carrier to claude's 'bruno'");

    // THE REVERSE DIRECTION, which a host-agnostic carrier scan gets backwards: reading
    // `.openclaude/CLAUDE.md` unconditionally for ANY host would make CLAUDE's own read-back
    // answer OpenClaude's settings in this same shared repo. OpenClaude here is the one with
    // NO exclusions, so this is also the 'nothing excluded, sibling has something' row for
    // Claude's read of ITS OWN exclusions — they must stay exactly as built, not cleared by
    // OpenClaude's silent carrier.
    const claudeAfter = installProfile('claude', 'project', repo);
    assert.equal(claudeAfter.theme, 'cyberpunk', "claude's own read-back picked up openclaude's carrier");
    assert.equal(claudeAfter.posture, 'peer');
    assert.equal(claudeAfter.mode, 'direct');
    assert.deepEqual(claudeAfter.doctrines, ['craft']);
    assert.deepEqual(claudeAfter.excludeRules, ['craft.1']);
    assert.deepEqual(claudeAfter.excludeSkills, ['bruno']);
  } finally {
    sb.cleanup();
  }
});

test('the same shared repo with the exclusions on the OTHER host (host-compat B1 round 2)', () => {
  // The mirror of the test above: OPENCLAUDE excludes something and Claude excludes nothing,
  // so the 'nothing excluded' vs 'sibling excludes something' row is covered for BOTH hosts,
  // not just one of them.
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(repo);
    const oc = emitAndProfile('openclaude', repo, {
      theme: 'imperial', posture: 'mentor', mode: 'foreman', doctrines: 'craft',
      excludeRules: 'craft 1', excludeSkills: 'bruno',
    });
    assert.deepEqual(oc.excludeRules, ['craft.1']);
    assert.deepEqual(oc.excludeSkills, ['bruno']);

    const claude = emitAndProfile('claude', repo,
      { theme: 'cyberpunk', posture: 'peer', mode: 'direct', doctrines: 'craft' });
    assert.deepEqual(claude.excludeRules, []);
    assert.deepEqual(claude.excludeSkills, []);

    const ocAfter = installProfile('openclaude', 'project', repo);
    assert.deepEqual(ocAfter.excludeRules, ['craft.1'], "openclaude's own exclusion was cleared");
    assert.deepEqual(ocAfter.excludeSkills, ['bruno'], "openclaude's own exclusion was cleared");

    const claudeAfter = installProfile('claude', 'project', repo);
    assert.deepEqual(claudeAfter.excludeRules, [],
      "claude's own 'nothing excluded' picked up openclaude's 'craft 1'");
    assert.deepEqual(claudeAfter.excludeSkills, [],
      "claude's own 'nothing excluded' picked up openclaude's 'bruno'");
  } finally {
    sb.cleanup();
  }
});

test('a bob per-repo install in the same shared repo also reads its own carrier, including its '
  + 'own exclusions (host-compat B1, both fix rounds)', () => {
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(repo);
    const oc = emitAndProfile('openclaude', repo,
      { theme: 'imperial', posture: 'mentor', mode: 'foreman', doctrines: 'craft' });
    assert.deepEqual(oc.excludeRules, []);
    assert.deepEqual(oc.excludeSkills, []);

    const bob = emitAndProfile('bob', repo, {
      theme: 'cyberpunk', posture: 'peer', mode: 'direct', doctrines: 'craft',
      excludeRules: 'craft 1', excludeSkills: 'bruno',
    });
    assert.equal(bob.theme, 'cyberpunk');
    assert.equal(bob.posture, 'peer');
    assert.equal(bob.mode, 'direct');
    assert.deepEqual(bob.doctrines, ['craft']);
    assert.deepEqual(bob.excludeRules, ['craft.1']);
    assert.deepEqual(bob.excludeSkills, ['bruno']);

    const ocAfter = installProfile('openclaude', 'project', repo);
    assert.equal(ocAfter.theme, 'imperial');
    assert.equal(ocAfter.posture, 'mentor');
    assert.equal(ocAfter.mode, 'foreman');
    assert.deepEqual(ocAfter.doctrines, ['craft']);
    assert.deepEqual(ocAfter.excludeRules, [], "openclaude's own read-back picked up bob's 'craft 1'");
    assert.deepEqual(ocAfter.excludeSkills, [], "openclaude's own read-back picked up bob's 'bruno'");
  } finally {
    sb.cleanup();
  }
});

test('an opencode + bob shared repo: the root .geneseed-theme marker is OpenCode\'s own, not '
  + "bob's (host-compat B1, round 3)", () => {
  // `.geneseed-theme` at a PROJECT root is written only by a host whose emit calls `build()`
  // directly — today, OpenCode alone (`emitOpencode` -> `emitOpencodeRender` -> `build()` in
  // `js/build/bundle.mjs`). The claude-style per-repo emits (claude/bob/openclaude, dispatched
  // through `claudeShaped` in `js/build/driver.mjs`) never call `build()` and so never write
  // this marker at their own project root — `themeOfDir` read it UNCONDITIONALLY, before
  // `firstCarrier` and without `host`, so in a repo shared with an OpenCode install, asking for
  // BOB's own theme answered OpenCode's.
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(repo);
    const oc = emitAndProfile('opencode', repo,
      { theme: 'imperial', posture: 'mentor', mode: 'foreman', doctrines: 'craft' });
    assert.equal(oc.theme, 'imperial');

    const bob = emitAndProfile('bob', repo,
      { theme: 'cyberpunk', posture: 'peer', mode: 'direct', doctrines: 'craft' });
    assert.equal(bob.theme, 'cyberpunk');

    // Re-read both, now that the shared root carries OpenCode's `.geneseed-theme` marker.
    const ocAfter = installProfile('opencode', 'project', repo);
    assert.equal(ocAfter.theme, 'imperial', "opencode's own theme, off its own marker");
    const bobAfter = installProfile('bob', 'project', repo);
    assert.equal(bobAfter.theme, 'cyberpunk',
      "bob's own read-back picked up opencode's root .geneseed-theme marker");
  } finally {
    sb.cleanup();
  }
});

test('a rebuild command quotes only the arguments a shell would split', () => {
  assert.equal(rebuildCommand(['--theme', 'imperial', '--out', 'C:\\My Repo']),
    'geneseed build --theme imperial --out "C:\\My Repo"');
  assert.equal(rebuildCommand([]), 'geneseed build');
});

test('status renders one row per install with the settings a rebuild would reproduce', () => {
  const d = statusData();
  assert.ok(Array.isArray(d.installs), 'the status payload has no installs array');
  const p = {
    host: 'opencode', scope: 'project', root: 'R', state: 'active', emit: 'opencode',
    theme: 'imperial', footprint: 'full', posture: 'mentor', mode: 'foreman',
    trust: 'prudent', doctrines: ['craft', 'rigor'], excludeRules: ['craft.1'], argv: [], rebuild: 'geneseed-build',
  };
  const lines = statusLines({ ...d, installs: [p] }, false);
  const row = lines.find((l) => l.includes('opencode:project'));
  assert.ok(row, 'no install row');
  // Posture, mode and the loop trust preset share one slash-joined slot.
  assert.match(row, /active · imperial · full · mentor\/foreman\/prudent · craft,rigor · excluding craft\.1 {2}\(R\)/);
  assert.equal(new Set(lines.map((l) => l.length)).size, 1, 'the install row broke the frame');

  // A global install names no path, an empty pack list says so, and no marker reads "none".
  const g = { ...p, scope: 'global', doctrines: [], excludeRules: null };
  const grow = statusLines({ ...d, installs: [g] }, false).find((l) => l.includes('opencode:global'));
  assert.match(grow, /· no packs · no rules excluded *│$/);

  // A recorded-shape payload (no `installs`) renders no row — the 30 recordings stay valid.
  const { installs: _omit, ...legacy } = d;
  assert.ok(!statusLines(legacy, false).some((l) => /\w+:(global|project)/.test(l)));
});

test('status lists only installs that exist — an absent slot has no settings to show', () => {
  const d = statusData();
  // Without this, `every` over an empty list would pass vacuously and hide a walk that found
  // nothing at all.
  assert.ok(installTargets().length > 0, 'installTargets() found no hosts to check');
  assert.ok(d.installs.every((p) => p.state !== 'absent'), 'an absent slot leaked into installs');
});

// ---------------------------------------------------------------------------------------------
// THE BINDING RULE, through real installs (final review C1): a global gate goes quiet ONLY where
// an equivalent project gate fires. "A project manifest exists" is not that proof — a
// deactivated project install keeps its manifest with every hook unwired, and a project emit
// into a commented `settings.local.json` writes a manifest but refuses to wire any hook. So the
// stand-down needs the install LIVE (no `.geneseed-disabled/<host>` stash) and its manifest's
// `managed.settings_hooks` recording a group that runs THIS verb. Rows:
//   * a live project install                    -> the global gate defers (the project's asks);
//   * the same install, deactivated             -> the global gate asks;
//   * a project emit beside commented settings  -> the global gate asks;
//   * hooks hand-deleted from the settings file, manifest kept -> asks (the settings file the
//     manifest names must still carry the recorded command; commented/unparseable -> asks).
// The command is a commit, process 5's ask: a stand-down skips that ask alone, and Law IV's
// loss check still runs in the global gate whatever the project carries (review 2026-12, S1).

/** The global `git-gate` at `gcfg` judging `git commit -m x` in a session at `repo`. */
function globalGateIn(gcfg, repo, home) {
  const r = spawnSync(process.execPath,
    [path.join(ROOT, 'bin', 'geneseed-hook.mjs'), 'git-gate', '--root', gcfg], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git commit -m x' } }),
      cwd: repo, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, ...homeOverrides(home), CLAUDE_PROJECT_DIR: repo,
        GENESEED_STACK_GLOBAL: '' },
    });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : 'defer';
}

test('a global gate stands down only for a LIVE, WIRED project install', () => {
  withDir((d) => {
    const home = path.join(d, 'home');
    const gcfg = path.join(d, 'claude-work');
    fs.mkdirSync(gcfg, { recursive: true });
    fs.writeFileSync(path.join(gcfg, '.geneseed-emit'), 'claude-global\n');
    fs.writeFileSync(path.join(gcfg, GLOBAL_MANIFEST), '{}');

    const live = projectInstall(path.join(d, 'live'), 'claude', home);
    assert.equal(globalGateIn(gcfg, live, home), 'defer', 'a live project install did not silence '
      + 'the global gate (its own gate is about to ask)');
    // The user strips the hooks from the settings file by hand; the manifest still records them.
    // The manifest is a claim, the settings file is what Claude runs: nothing fires, so ask.
    const sf = path.join(live, '.claude', 'settings.local.json');
    const kept = fs.readFileSync(sf, 'utf8');
    fs.writeFileSync(sf, JSON.stringify({ ...JSON.parse(kept), hooks: {} }));
    assert.equal(globalGateIn(gcfg, live, home), 'ask',
      'hooks deleted from settings.local.json, manifest kept: the global gate went silent');
    fs.writeFileSync(sf, `// mine
${kept}`);
    assert.equal(globalGateIn(gcfg, live, home), 'ask',
      'a commented settings file cannot be verified, so the global gate must not stand down');
    fs.writeFileSync(sf, kept);
    assert.equal(globalGateIn(gcfg, live, home), 'defer', 'sanity: restoring the settings re-arms the stand-down');
    const off = installDeactivate(live, 'claude', 'project');
    assert.ok(off.ok, JSON.stringify(off));
    assert.equal(globalGateIn(gcfg, live, home), 'ask',
      'a DEACTIVATED project install silenced the global gate — nothing asks');

    const commented = path.join(d, 'commented');
    fs.mkdirSync(path.join(commented, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(commented, '.claude', 'settings.local.json'), '{\n  // mine\n}\n');
    projectInstall(commented, 'claude', home);
    assert.ok(fs.existsSync(path.join(commented, '.claude', GLOBAL_MANIFEST)),
      'sanity: the commented-settings emit wrote no manifest, so the row proves nothing');
    assert.equal(globalGateIn(gcfg, commented, home), 'ask',
      'a project install whose hooks were never wired silenced the global gate');
  });
});

// ---------------------------------------------------------------------------------------------
// ONE ANSWER TO "IS THIS A HOST'S GLOBAL" (final review C2). Under `$CLAUDE_CONFIG_DIR` (the
// docs' multi-account example) the default `~/.claude` is still a Claude GLOBAL — never a
// `claude:project` rooted at `$HOME`. Comparing only against the env-resolved `configDir()`
// made `status` list it as a project, `rebuild-all` re-emit it as one (writing `$HOME/CLAUDE.md`
// and a second hook set), and `uninstall` offer to remove "the project at $HOME".

test('a relocated CLAUDE_CONFIG_DIR never turns the default ~/.claude into a project at $HOME', () => {
  withDir((d) => {
    const home = path.join(d, 'home');
    fs.mkdirSync(home, { recursive: true });
    withHome(home, () => {
      const r = emitInherited(['--emit', 'claude-global', '--theme', 'neutral'], { CLAUDE_CONFIG_DIR: '' });
      assert.equal(r.rc, 0, r.err);
      const dotClaude = path.join(home, '.claude');
      assert.ok(fs.existsSync(path.join(dotClaude, GLOBAL_MANIFEST)), 'sanity: no ~/.claude global');
      const work = process.env.CLAUDE_CONFIG_DIR;
      assert.equal(emitInherited(['--emit', 'claude-global', '--theme', 'neutral']).rc, 0);
      inCwd(home, () => {
        const isHomeProject = (t) => t && t[0] === 'claude' && t[1] === 'project';
        assert.ok(!installTargets().some(isHomeProject),
          `installTargets listed claude:project at $HOME: ${JSON.stringify(installTargets())}`);
        assert.ok(!isHomeProject(uninstallResolve(null)), 'bare uninstall resolved claude:project $HOME');
        assert.deepEqual(uninstallResolve(dotClaude), ['claude', 'global', resolved(dotClaude)],
          'uninstall --target ~/.claude is not the Claude global');
        assert.equal(projectQualifies(home, 'claude'), false, '$HOME qualified as a claude project');
        captured(() => rebuildAll());
        assert.ok(!fs.existsSync(path.join(home, 'CLAUDE.md')),
          'rebuild-all re-emitted ~/.claude as a PROJECT and wrote $HOME/CLAUDE.md');
        // Uninstalling the old global acts on THAT root, never on the active relocated one, and
        // leaves the machine-wide hook shim the active account still runs through.
        const shimDir = path.join(process.env.GENESEED_HOME, 'bin');
        const shims = fs.readdirSync(shimDir).filter((f) => f.startsWith('geneseed-hook'));
        assert.ok(shims.length, 'sanity: the emit wrote no hook shim');
        const [rc] = captured(() => cmdUninstall(uninstallArgs(dotClaude)));
        assert.equal(rc, 0);
        assert.ok(!fs.existsSync(path.join(dotClaude, GLOBAL_MANIFEST)), 'the ~/.claude global survived');
        assert.equal(installState(work, 'claude', 'global'), 'active',
          'uninstalling ~/.claude removed the ACTIVE relocated global');
        for (const f of shims) assert.ok(fs.existsSync(path.join(shimDir, f)), `${f} was removed`);
      });
    }, {
      CLAUDE_CONFIG_DIR: path.join(home, '.claude-work'),
      OPENCODE_CONFIG_DIR: path.join(d, 'oc-none'),
      BOB_CONFIG_DIR: path.join(d, 'bob-none'),
      OPENCLAUDE_CONFIG_DIR: path.join(d, 'openclaude-none'),
    });
  });
});

// `rebuild-all` names a wiki manifest still on its old name (M3), once, whatever else it says.
test('rebuild-all warns about a wiki manifest still on its old name', () => {
  withDir((d) => {
    const home = path.join(d, 'home');
    const repo = projectInstall(path.join(d, 'repo'), 'claude', home);
    const [now, olds] = Object.entries(RENAMED_FILES)[0];
    const old = path.join(repo, olds[0]);
    fs.writeFileSync(old, '{}');
    withHome(home, () => {
      inCwd(repo, () => {
        const [rc, out] = captured(() => rebuildAll());
        assert.equal(rc, 0);
        assert.ok(out.includes(`[rebuild-all] WARN ${old} is still read under its old name; rename it to ${now}.`),
          `no old-name warning in:
${out}`);
      });
    }, {
      OPENCODE_CONFIG_DIR: path.join(d, 'oc-none'),
      BOB_CONFIG_DIR: path.join(d, 'bob-none'),
      OPENCLAUDE_CONFIG_DIR: path.join(d, 'openclaude-none'),
    });
  });
});
