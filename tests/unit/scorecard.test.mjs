/**
 * `geneseed scorecard` — a port held to the tool it ports.
 *
 * THE ORACLE IS UPSTREAM'S PYTHON, and it is not run here: the suite must pass where Python is
 * absent (`ci.yml`'s `package-no-python`). So every expected value below was produced by
 * markmishaev76/ai-harness-scorecard at f0f684845c3e237346061247bbc9482c1dd93c93
 * (`ai-harness-scorecard assess <dir> --format json`) and is WRITTEN OUT, with the rule beside
 * it. If a row goes red, re-run that tool on the same fixture before touching the number.
 *
 * The fixtures are one JSON file each under `tests/fixtures/scorecard/` — a `files` map
 * materialised into a temp dir — and NOT a tree of real files, because a real `pom.xml` or
 * `pyproject.toml` anywhere in this checkout would be scored as THIS repo's (upstream's `*`
 * crosses `/`, so `*` + `/pom.xml` matches at any depth) and flip its own `type_safety`.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  FlowMap, RepoContext, assessRepo, parseCiConfigs, parseYamlSubset, pyStr, pyTruthy, round1,
} from '../../js/inspect/scorecard.mjs';
import { scorecardProblems } from '../../js/inspect/checks-repo.mjs';
import { renderSvg } from '../../js/inspect/scorecard-svg.mjs';
import { readText } from '../../js/lib/fs.mjs';
import { cellEnv, makeSandbox } from '../helpers/sandbox.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const FIXTURES = path.join(ROOT, 'tests', 'fixtures', 'scorecard');
const ENTRY = path.join(ROOT, 'bin', 'geneseed-cli.mjs');

const SB = makeSandbox('gs-scorecard-');
after(() => SB.cleanup());

function materialise(name) {
  const dir = path.join(SB.path, name);
  const { files } = JSON.parse(readFileSync(path.join(FIXTURES, `${name}.json`), 'utf8'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text, 'utf8');
  }
  return dir;
}

const flat = (a) => a.categories.flatMap((c) => c.checks);

// ---------------------------------------------------------------------------------------------
// The YAML subset — PyYAML's `safe_load` answers, written out
// ---------------------------------------------------------------------------------------------

/** Maps → plain objects with their key order, so `deepEqual` sees structure and order both. */
const plain = (v) => (v instanceof Map ? [...v].map(([k, x]) => [k, plain(x)])
  : Array.isArray(v) ? v.map(plain) : v);

test('the YAML subset reads the block shapes CI files are written in', () => {
  const doc = parseYamlSubset([
    '---',
    '# a comment line',
    'key: value # trailing comment',
    "quoted: 'it''s'",
    'dq: "a\\tb \\"c\\""',
    'multi: this is',
    '  a continued plain',
    'lit: |-',
    '  line1',
    '',
    '  line3',
    'fold: >',
    '  a',
    '  b',
    '',
    '    indented',
    '  c',
    'flow: [1, "x", true, null]',
    'steps:',
    '- uses: a@v1',
    '- name: n',
    '  run: |',
    '    echo a',
    '    echo b # not a comment',
    'on:',
    '  schedule:',
    '    - cron: "0 3 * * *"',
    'empty:',
    'anchored: &anc',
    '  k: v',
  ].join('\n'));
  // Each value is what `yaml.safe_load` returned for the same text: `|-` strips the final
  // newline, `>` folds single breaks to spaces but keeps the more-indented line, `on` is the
  // boolean True (YAML 1.1), `empty:` is None, and the sequence at its key's own indent is the
  // key's value.
  assert.deepEqual(plain(doc), [
    ['key', 'value'],
    ['quoted', "it's"],
    ['dq', 'a\tb "c"'],
    ['multi', 'this is a continued plain'],
    ['lit', 'line1\n\nline3'],
    ['fold', 'a b\n\n  indented\nc\n'],
    ['flow', [1, 'x', true, null]],
    ['steps', [[['uses', 'a@v1']], [['name', 'n'], ['run', 'echo a\necho b # not a comment\n']]]],
    [true, [['schedule', [[['cron', '0 3 * * *']]]]]],
    ['empty', null],
    ['anchored', [['k', 'v']]],
  ]);
});

test('the YAML subset refuses what safe_load refuses — upstream then drops the file', () => {
  // `_load_yaml` catches YAMLError and answers None, so the whole config vanishes. Each of these
  // raised under PyYAML: a second document, GitLab's `!reference` (a tag safe_load does not
  // know), a plain value holding `: `, and a tab used as indentation.
  for (const text of ['a: 1\n---\nb: 2\n', 'job:\n  script:\n    - !reference [.setup, script]\n',
    'job:\n  script: echo a: b\n', 'key:\n\ttab: 1\n', 'a:\n  - 1\n - 2\n']) {
    assert.equal(parseYamlSubset(text), undefined, `accepted what safe_load refuses: ${JSON.stringify(text)}`);
  }
});

test('str() and bool() follow Python, which is what the checks match against', () => {
  // `- echo "a: b"` is a MAPPING to YAML; upstream str()s it into the command list.
  const m = parseYamlSubset('- echo "starting: tests"\n')[0];
  assert.equal(pyStr(m), `{'echo "starting': 'tests"'}`);
  assert.equal(pyStr(null), 'None');
  assert.equal(pyStr(true), 'True');
  // bool(): quoted "false" and a `${{ }}` expression are TRUE; a flow mapping is truthy unless {}.
  assert.equal(pyTruthy(false), false);
  assert.equal(pyTruthy(0), false);
  assert.equal(pyTruthy(''), false);
  assert.equal(pyTruthy('false'), true);
  assert.equal(pyTruthy('${{ matrix.experimental }}'), true);
  assert.equal(pyTruthy(new FlowMap('{exit_codes: [137]}')), true);
  assert.equal(pyTruthy(new FlowMap('{ }')), false);
});

test("this repo's own workflows parse, with their schedules and jobs", () => {
  // Every workflow must survive the subset: one that fails to parse is dropped, as upstream
  // drops it, and this repo's score would quietly fall.
  const wf = path.join(ROOT, '.github', 'workflows');
  for (const n of readdirSync(wf).filter((x) => x.endsWith('.yml'))) {
    assert.ok(parseYamlSubset(readFileSync(wf + path.sep + n, 'utf8').replace(/\r\n?/g, '\n')) instanceof Map,
      `${n} no longer parses`);
  }
  // The seven files sorted by name; host-canary, mutate, scorecard and upstream-drift run on
  // `schedule:`, ci, pr-title and publish do not. upstream-drift is one job, `drift` (weekly issue sync).
  // ci's audit job came with #211 and the link check after it, in file order; #213's coverage job
  // folded into validate's node-22 leg (c8 wraps its suite step), and suite-count, right after
  // validate, sums the Windows shards' test counts against the whole-suite floor. windows-checks,
  // after it, runs lint, typecheck, doctor, fuzz and the mutation anchors on Windows: they left
  // shard 2/3, which they had made the slowest job of the run, for a job of their own.
  // pr-title, also from #211, left ci for its own file in #455 so that editing a PR title re-runs
  // it (`types: [... edited ...]`) without re-running ci's whole matrix.
  // ci-ok, last, needs every other ci job and fails unless each succeeded: one stable name for
  // the ruleset to require.
  // publish gained `release-check` ahead of `publish` on 2026-10-23, when a version bump on main
  // began to release itself: the cheap "is this version on npm yet?" job gates the expensive one.
  // mutate gained `changed` between its two weekly jobs on 2026-12-16: on a pull request it runs
  // only the mutation rows the PR touched (`--changed`), the weekly jobs skip pull requests.
  const configs = parseCiConfigs(ROOT);
  assert.deepEqual(configs.map((c) => [c.ciType, c.hasSchedule, c.jobs.map((j) => j.name)]), [
    ['github', false, ['validate', 'suite-count', 'windows-checks', 'node-cells', 'package-no-python',
      'web', 'audit', 'links', 'ci-ok']],
    ['github', true, ['canary']],
    ['github', true, ['mutate', 'changed', 'stryker']],
    ['github', false, ['pr-title']],
    ['github', false, ['release-check', 'publish']],
    ['github', true, ['scorecard']],
    ['github', true, ['drift']],
  ]);
  // `npm run lint` resolves through package.json to eslint — the whole of this repo's
  // linter_enforcement pass.
  const ctx = new RepoContext(ROOT);
  assert.ok(configs[0].jobs[0].commands.includes('npm run lint'));
  assert.match(ctx.resolveScript('npm run lint'), /^eslint /);
  assert.equal(ctx.ciHasBlockingCommand('eslint'), true);
});

// ---------------------------------------------------------------------------------------------
// Matching, scripts, rounding
// ---------------------------------------------------------------------------------------------

test('file patterns are fnmatch: anchored, case-insensitive, and `*` crosses `/`', () => {
  const ctx = new RepoContext(materialise('java-gitlab'));
  // `*` + `/pom.xml` matches the nested module, and `pom.xml` alone only the root one.
  assert.deepEqual(ctx.findFiles('*/pom.xml'), ['service/pom.xml']);
  assert.equal(ctx.hasFile('POM.XML'), 'pom.xml');
  assert.equal(ctx.hasFile('*apptest.java'), 'src/test/java/AppTest.java');
  assert.equal(ctx.hasFile('test/*'), null);
});

test('package.json scripts resolve for npm run / yarn / pnpm / bun, as upstream resolves them', () => {
  const ctx = new RepoContext(materialise('node-scripts'));
  assert.equal(ctx.resolveScript('npm run lint'), 'eslint . --max-warnings 0');
  assert.equal(ctx.resolveScript('yarn test'), 'vitest run');
  assert.equal(ctx.resolveScript('pnpm run fmt'), 'prettier --check .');
  assert.equal(ctx.resolveScript('bun fmt'), 'prettier --check .');
  // `npm <name>` without `run` is npm's own subcommand, never a script; unknown names resolve to nothing.
  assert.equal(ctx.resolveScript('npm test'), null);
  assert.equal(ctx.resolveScript('yarn nope'), null);
  assert.equal(ctx.resolveScript(''), null);
});

test("round1 is Python's round(x, 1): exact ties to even, everything else to nearest", () => {
  assert.equal(round1(0.25), 0.2);
  assert.equal(round1(0.75), 0.8);
  assert.equal(round1(0.35), 0.3); // 0.35 is 0.34999… as a double: not a tie
  assert.equal(round1(50.95454545454545), 51);
  assert.equal(round1(31.818181818181817), 31.8);
});

// ---------------------------------------------------------------------------------------------
// Parity on the fixtures — Python's numbers, written out
// ---------------------------------------------------------------------------------------------

/**
 * Per fixture: upstream's unrounded overall (the same double, since the sums run in its order),
 * its grade, the rounded category percentages its JSON reporter printed, and every check it
 * passed with that check's score. Everything not listed failed with 0.
 *
 * Since f0f6848 every fixture also passes `testing.code_duplication` at 3: none holds 10
 * eligible source lines (`src/test/` and the rest are not production source), and below that the
 * check does not apply. It is the whole of `empty`'s 2.7.
 */
const EXPECTED = {
  'java-gitlab': {
    overall: 32.52435064935065,
    grade: 'F',
    pct: { documentation: 20, constraints: 45.5, testing: 44.6, review: 20, ai_safeguards: 20 },
    // `mvn -B test` does not match upstream's `mvn\s+test`, so the suite is a 1.5 partial;
    // `allow_failure: {exit_codes: [137]}` is truthy, so tests_blocking_ci is the 1.0 partial;
    // the schedule comes from `workflow: rules:`, a RESERVED key upstream still scans.
    passed: {
      'documentation.module_boundary_docs': 4, 'constraints.ci_pipeline_exists': 3,
      'constraints.linter_enforcement': 2, 'constraints.formatter_enforcement': 2, 'constraints.type_safety': 3,
      'testing.test_suite_exists': 1.5, 'testing.coverage_measurement': 4, 'testing.code_duplication': 3,
      'testing.property_based_testing': 3, 'testing.tests_blocking_ci': 1, 'review.scheduled_ci': 3,
      'ai_safeguards.small_batch_enforcement': 3,
    },
  },
  'python-gha': {
    overall: 40.66233766233766,
    grade: 'D',
    pct: { documentation: 25, constraints: 36.4, testing: 64.3, review: 33.3, ai_safeguards: 36.7 },
    // `on:` is the boolean key, found by upstream's `data.get(True)`; the lint job's
    // continue-on-error makes ruff a 2.0 partial.
    passed: {
      'documentation.agent_instructions': 5, 'constraints.ci_pipeline_exists': 3,
      'constraints.linter_enforcement': 2, 'constraints.type_safety': 3, 'testing.test_suite_exists': 3,
      'testing.feature_matrix_testing': 3, 'testing.coverage_measurement': 4, 'testing.code_duplication': 3,
      'testing.property_based_testing': 3, 'testing.tests_blocking_ci': 2, 'review.scheduled_ci': 3,
      'review.mr_template': 2, 'ai_safeguards.ai_usage_norms': 4, 'ai_safeguards.small_batch_enforcement': 1.5,
    },
  },
  'node-scripts': {
    overall: 31.915584415584416,
    grade: 'F',
    pct: { documentation: 25, constraints: 59.1, testing: 28.6, review: 0, ai_safeguards: 33.3 },
    // linter (eslint) and formatter (prettier --check) pass ONLY through script resolution:
    // CI says `npm run lint` and `pnpm fmt`. `on: [push, pull_request]` is a list: no schedule.
    passed: {
      'documentation.agent_instructions': 5, 'constraints.ci_pipeline_exists': 3,
      'constraints.linter_enforcement': 4, 'constraints.formatter_enforcement': 3, 'constraints.type_safety': 3,
      'testing.test_suite_exists': 3, 'testing.code_duplication': 3, 'testing.tests_blocking_ci': 2,
      'ai_safeguards.ai_usage_norms': 2, 'ai_safeguards.multiple_approach_culture': 3,
    },
  },
  empty: {
    overall: 2.6785714285714284,
    grade: 'F',
    pct: { documentation: 0, constraints: 0, testing: 10.7, review: 0, ai_safeguards: 0 },
    passed: { 'testing.code_duplication': 3 },
  },
};

for (const [name, want] of Object.entries(EXPECTED)) {
  test(`parity with upstream on the ${name} fixture`, () => {
    const a = assessRepo(materialise(name));
    assert.equal(a.overallScore, want.overall);
    assert.equal(a.grade, want.grade);
    assert.deepEqual(Object.fromEntries(a.categories.map((c) => [c.id, round1(c.percentage)])), want.pct);
    const checks = flat(a);
    assert.equal(checks.length, 32);
    assert.deepEqual(Object.fromEntries(checks.filter((k) => k.passed).map((k) => [k.id, k.score])), want.passed);
    for (const k of checks.filter((x) => !x.passed)) assert.equal(k.score, 0, `${k.id} failed but scored`);
  });
}

test('the five pillars carry upstream weights and point totals', () => {
  // 20/25/25/15/15, over 20/22/28/15/15 points: 32 checks, 100 points in all. Every id is
  // `<pillar>.<check>` since f0f6848, which is what scorecard.yml's parity step joins on.
  const a = assessRepo(materialise('empty'));
  assert.deepEqual(a.categories.map((c) => [c.id, c.weight, c.maxScore, c.checks.length]), [
    ['documentation', 0.2, 20, 5],
    ['constraints', 0.25, 22, 7],
    ['testing', 0.25, 28, 9],
    ['review', 0.15, 15, 6],
    ['ai_safeguards', 0.15, 15, 5],
  ]);
  for (const c of a.categories) for (const k of c.checks) assert.ok(k.id.startsWith(`${c.id}.`), k.id);
});

// ---------------------------------------------------------------------------------------------
// The verb
// ---------------------------------------------------------------------------------------------

function run(...argv) {
  return spawnSync(process.execPath, [ENTRY, 'scorecard', ...argv],
    { cwd: SB.path, encoding: 'utf8', windowsHide: true, env: cellEnv(SB.path) });
}

test('the verb prints the grade, the pillars and the fixes, and exits 0 on an F', () => {
  const r = run(materialise('empty'));
  assert.equal(r.status, 0, 'a reading, not a gate: an F still exits 0');
  // The one pass is `testing.code_duplication`, which does not apply to an empty tree.
  assert.match(r.stdout, /^Grade F — 2\.7\/100 \(1\/32 checks passing\)$/m);
  assert.match(r.stdout, /Mechanical Constraints\s+0%\s+\(weight 25%\)/);
  assert.match(r.stdout, /fix: Add \.gitlab-ci\.yml or \.github\/workflows\//);
  assert.match(r.stdout, /not the harness files/);
});

test('--json is the whole assessment, parseable, rounded as upstream reports it', () => {
  const r = run(materialise('node-scripts'), '--json');
  assert.equal(r.status, 0);
  const j = JSON.parse(r.stdout);
  assert.equal(j.overallScore, 31.9);
  assert.equal(j.grade, 'F');
  assert.equal(j.totalChecks, 32);
  assert.equal(j.passedChecks, 10);
  assert.deepEqual(Object.keys(j.categories[0].checks[0]).sort(),
    ['evidence', 'id', 'maxPoints', 'name', 'passed', 'remediation', 'score', 'source']);
});

test('a path that is not a directory is refused with exit 1', () => {
  const r = run(path.join(SB.path, 'no-such-dir'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not a directory/);
});

// ---------------------------------------------------------------------------------------------
// The committed repository: doctor's ratchet and the README card score what git tracks
// ---------------------------------------------------------------------------------------------

/**
 * A checkout with one tracked source file and, under a git-ignored `notebook/`, two identical
 * ones: the shape of a developer's scratch folder. Each line holds well over 10 tokens, so every
 * 5-line window clears the 50-token floor. A git-ignored `.github/workflows/local.yml` runs a
 * blocking jscpd: a CI config only the disk has. Only the index is written (`git add`): the
 * tracked set is read off it, and no commit is needed.
 *
 * git runs with no `GIT_*` variable from the parent (a suite launched from a git hook carries
 * `GIT_DIR` and `GIT_INDEX_FILE`, which would aim it at this checkout), no system or global
 * config, and no split index — which `trackedFiles` refuses, and which a config could turn on.
 */
const codeLine = (tag, i) => `export const ${tag}${i} = compute(${i}, '${tag}', [1, 2, 3, 4], { key: ${i} });`;
const lines = (tag) => `${Array.from({ length: 12 }, (_, i) => codeLine(tag, i)).join('\n')}\n`;

/** `git` in `dir`, isolated as the docblock below says; identity set for the one commit a submodule needs. */
function gitIn(dir) {
  const env = Object.fromEntries(Object.entries(cellEnv(SB.path)).filter(([k]) => !/^GIT_/i.test(k)));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(SB.path, 'no-gitconfig') });
  return (...args) => spawnSync('git', ['-c', 'core.splitIndex=false', '-c', 'user.name=t', '-c', 'user.email=t@t',
    '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args],
  { cwd: dir, encoding: 'utf8', windowsHide: true, env });
}

function writeTree(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text, 'utf8');
  }
}

function checkoutWithIgnoredCopies(name) {
  const dir = path.join(SB.path, name);
  for (const [rel, text] of Object.entries({
    '.gitignore': '/notebook/\n/.github/workflows/local.yml\n',
    '.github/workflows/local.yml': 'on: push\njobs:\n  d:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npx jscpd --threshold 5 src\n',
    '.github/workflows/ci.yml': 'on: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n',
    'src/a.mjs': lines('alpha'),
    'notebook/one.mjs': lines('copy'),
    'notebook/two.mjs': lines('copy'),
  })) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text, 'utf8');
  }
  const git = gitIn(dir);
  assert.equal(git('init', '-q').status, 0, 'git init failed');
  assert.equal(git('add', '.').status, 0, 'git add failed');
  assert.equal(git('ls-files', 'notebook', '.github/workflows/local.yml').stdout, '',
    'the fixture tracks an ignored path — the fault is not planted');
  return dir;
}

const duplicationOf = (a) => a.categories.flatMap((c) => c.checks).find((k) => k.id === 'testing.code_duplication');

test("doctor's scorecard ratchet ignores git-ignored files; the plain reading still walks them", () => {
  const dir = checkoutWithIgnoredCopies('ignored-copies');
  // THE CONTROL: the upstream walk sees both ignored inputs — the copies (24 of 36 lines
  // duplicated) and the ignored workflow's blocking jscpd. Without it, the assertions below
  // would pass on a fixture that plants nothing.
  const walked = duplicationOf(assessRepo(dir));
  assert.match(walked.evidence, /^Code duplication: 66\.67% \(24\/36 lines\); CI control: blocking duplication limit found$/);
  // Scored as a clone would be: the 12 tracked lines, none repeated, and no CI control.
  const tracked = duplicationOf(assessRepo(dir, { trackedOnly: true }));
  assert.match(tracked.evidence, /^Code duplication: 0\.00% \(0\/12 lines\); CI control: no duplication control found$/);
  const problems = scorecardProblems(dir);
  // The arm ran: this bare fixture fails other floor checks. An early return would pass below.
  assert.ok(problems.some((p) => p.startsWith('[scorecard] documentation.architecture_doc no longer passes')),
    `the ratchet did not run on the fixture: ${JSON.stringify(problems)}`);
  assert.ok(!problems.some((p) => p.includes('testing.code_duplication')),
    `doctor scored the git-ignored notebook/: ${JSON.stringify(problems)}`);
});

test('tracked-only, every disk read skips what git ignores: directories, files, CI configs', () => {
  const dir = checkoutWithIgnoredCopies('ignored-reads');
  const walk = new RepoContext(dir);
  const clone = new RepoContext(dir, { trackedOnly: true });
  // Each pair is control, then subject: the walk sees the ignored path, the tracked set must not.
  assert.equal(walk.hasDir('notebook'), 'notebook');
  assert.equal(clone.hasDir('notebook'), null, 'a directory holding only ignored files counted');
  assert.equal(clone.hasDir('src'), 'src', 'a directory holding a tracked file stopped counting');
  assert.notEqual(walk.readFile('notebook/one.mjs'), null);
  assert.equal(clone.readFile('notebook/one.mjs'), null, 'an ignored file was read');
  assert.equal(walk.ciConfigs.length, 2);
  assert.equal(clone.ciConfigs.length, 1, 'the ignored workflow was parsed');
  assert.ok(walk.ciHasBlockingCommand(String.raw`\bjscpd\b`), 'the control workflow plants nothing');
  assert.ok(!clone.ciHasBlockingCommand(String.raw`\bjscpd\b`), 'the ignored workflow scored');
});

test('on Windows a tracked file whose case differs on disk still counts, as git sees it', {
  skip: process.platform !== 'win32' && 'git folds case only where the file system does',
}, () => {
  const dir = checkoutWithIgnoredCopies('case-folded');
  renameSync(path.join(dir, 'src', 'a.mjs'), path.join(dir, 'src', 'A.mjs'));
  const clone = new RepoContext(dir, { trackedOnly: true });
  assert.ok(clone.fileTree.includes('src/A.mjs'), `the re-cased file was dropped: ${clone.fileTree.join(', ')}`);
});

test('--svg renders the card from the tracked files, as doctor compares it', () => {
  const dir = checkoutWithIgnoredCopies('ignored-copies-svg');
  const card = path.join(dir, 'card.svg');
  const r = run(dir, '--svg', card);
  assert.equal(r.status, 0, r.stderr);
  // Read back as doctor reads it (`readText`): `writeText` writes the OS's line endings.
  assert.equal(readText(card), renderSvg(assessRepo(dir, { trackedOnly: true })));
  assert.notEqual(renderSvg(assessRepo(dir)), renderSvg(assessRepo(dir, { trackedOnly: true })),
    'the walk and the tracked set score the same here, so the card proves nothing');
});

test('a subfolder of a checkout is scored from the tracked files under it', () => {
  // The scored folder has no `.git` of its own: the index is the repository root's.
  const dir = checkoutWithIgnoredCopies('sub-root');
  const pkg = path.join(dir, 'pkg');
  writeTree(pkg, { 'a.mjs': lines('beta'), 'notebook/one.mjs': lines('copy'), 'notebook/two.mjs': lines('copy') });
  const git = gitIn(dir);
  assert.equal(git('add', 'pkg/a.mjs').status, 0);
  // CONTROL: the walk sees pkg/notebook/'s copies.
  assert.match(duplicationOf(assessRepo(pkg)).evidence, /^Code duplication: 66\.67% \(24\/36 lines\)/);
  const clone = new RepoContext(pkg, { trackedOnly: true });
  assert.deepEqual(clone.fileTree, ['a.mjs'], 'the subfolder was not scored from its tracked files');
  assert.equal(clone.scope.why, null);
});

test('a submodule is scored from its own index, as a recursive clone would bring it', () => {
  const dir = checkoutWithIgnoredCopies('with-submodule');
  const lib = path.join(SB.path, 'lib-upstream');
  writeTree(lib, { '.gitignore': '/scratch/\n', 'core.mjs': lines('gamma') });
  const g = gitIn(lib);
  for (const args of [['init', '-q'], ['add', '.'], ['commit', '-q', '-m', 'core']]) {
    assert.equal(g(...args).status, 0, `lib: git ${args.join(' ')} failed`);
  }
  const git = gitIn(dir);
  const added = git('submodule', 'add', '-q', lib, 'libs/core');
  assert.equal(added.status, 0, `git submodule add failed: ${added.stderr}`);
  writeTree(path.join(dir, 'libs', 'core'), { 'scratch/junk.mjs': lines('junk') });
  const clone = new RepoContext(dir, { trackedOnly: true });
  assert.ok(clone.fileTree.includes('libs/core/core.mjs'), `the submodule's tracked file was dropped: ${clone.fileTree.join(', ')}`);
  assert.ok(!clone.fileTree.includes('libs/core/scratch/junk.mjs'), "the submodule's ignored file counted");
  assert.ok(!clone.fileTree.includes('libs/core'), 'the gitlink itself was listed as a file');
});

test('when the tracked set cannot be had, the walk is used and every reader is told why', () => {
  // A folder in no repository: --svg still writes the card, from the walk, and says so.
  const loose = path.join(SB.path, 'loose');
  writeTree(loose, { 'src/a.mjs': lines('delta') });
  const card = path.join(loose, 'card.svg');
  const r = run(loose, '--svg', card);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /^\[scorecard\] note: scored every file on disk — not inside a git repository$/m);
  assert.equal(new RepoContext(loose, { trackedOnly: true }).scope.why, 'not inside a git repository');
  // Doctor: a worktree-shaped `.git` naming a missing gitdir, so no index can be read. Each floor
  // failure carries the reason, so the reader knows the score is not the committed one.
  const fake = path.join(SB.path, 'fake-worktree');
  writeTree(fake, { '.git': 'gitdir: elsewhere\n', '.github/workflows/ci.yml': 'on: push\n' });
  const problems = scorecardProblems(fake);
  const arch = problems.find((p) => p.startsWith('[scorecard] documentation.architecture_doc no longer passes'));
  assert.ok(arch, `the ratchet did not run: ${JSON.stringify(problems)}`);
  assert.match(arch, / \(scored every file on disk — git tracks no file yet\)$/);
  // The plain reading asked for nothing tracked, so it has nothing to say.
  assert.equal(run(loose).stderr, '');
});

test('--tracked gives the text and --json readings the tracked set doctor scores', () => {
  const dir = checkoutWithIgnoredCopies('tracked-flag');
  const json = (...a) => duplicationOf(JSON.parse(run(dir, '--json', ...a).stdout)).evidence;
  assert.match(json(), /^Code duplication: 66\.67% \(24\/36 lines\)/, 'the control walk lost the copies');
  assert.match(json('--tracked'), /^Code duplication: 0\.00% \(0\/12 lines\)/);
  assert.match(run(dir, '--tracked').stdout, /Code Duplication/);
  // The scope is not part of the JSON: upstream's shape stays byte for byte.
  assert.ok(!('scope' in JSON.parse(run(dir, '--json', '--tracked').stdout)));
});
