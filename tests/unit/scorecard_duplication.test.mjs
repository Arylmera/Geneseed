/**
 * `testing.code_duplication` and the GitHub step parsing it reads — upstream's own tests, ported.
 *
 * THE ORACLE IS UPSTREAM'S TEST SUITE at markmishaev76/ai-harness-scorecard
 * f0f684845c3e237346061247bbc9482c1dd93c93: `tests/test_code_duplication.py` and the two
 * `blocking_commands` tests of `tests/test_ci_parser.py`. Each expected value below is the one
 * those tests assert, written out with its rule. The trees are built in a sandbox from strings,
 * never committed as source files: a real `src/first.py` in this checkout would be scored as
 * THIS repo's own source.
 *
 * Python's `hypothesis` property becomes a fast-check one over the same two integer ranges.
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';

import * as fc from 'fast-check';

import {
  analyzeDuplication, isProductionSource, markDuplicateOccurrences, ALL_CHECKS,
} from '../../js/inspect/scorecard-checks.mjs';
import { RepoContext, parseCiConfigs } from '../../js/inspect/scorecard.mjs';
import { makeSandbox } from '../helpers/sandbox.mjs';

const SB = makeSandbox('gs-scorecard-dup-');
after(() => SB.cleanup());

const CHECK = ALL_CHECKS.testing.find((c) => c.id === 'testing.code_duplication');
let n = 0;

/** `_build_context`: write the files into a fresh tree and scan it. */
function tree(files) {
  const dir = path.join(SB.path, `t${n++}`);
  mkdirSync(dir, { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text, 'utf8');
  }
  return dir;
}
const context = (files) => new RepoContext(tree(files));
const runOn = (files) => CHECK.run(context(files));

const uniqueSource = (prefix, count) => Array.from({ length: count }, (_, i) => `${prefix}_${i} = ${i}`).join('\n');

/** Five lines of 60+ tokens together: one window that counts. */
const duplicateBlock = () => Array.from({ length: 5 },
  (_, i) => `shared_${i} = build_value(input_${i}, config_${i}, options_${i}, metadata_${i}, retries_${i})`);

/** Two files of `total / 2` lines each, sharing their first five. */
function duplicateFiles(total) {
  const per = total / 2;
  const tail = (p) => Array.from({ length: per - 5 }, (_, i) => `${p}_${i} = ${i}`);
  return {
    'src/first.py': [...duplicateBlock(), ...tail('first')].join('\n'),
    'src/second.py': [...duplicateBlock(), ...tail('second')].join('\n'),
  };
}

const githubJob = (command, continueOnError = false) => [
  'name: CI', 'on: push', 'jobs:', '  duplication:', '    runs-on: ubuntu-latest',
  `    continue-on-error: ${continueOnError}`, '    steps:', `      - run: ${command}`, '',
].join('\n');

const withCi = (workflow) => ({ 'src/app.py': uniqueSource('value', 10), '.github/workflows/ci.yml': workflow });

// ---------------------------------------------------------------------------------------------
// ci_parser: blocking_commands
// ---------------------------------------------------------------------------------------------

test('a GitHub job lists its blocking steps, a `uses` step with its sorted `with:` inputs', () => {
  const dir = tree({ '.github/workflows/ci.yml': [
    'name: CI', 'jobs:', '  duplication:', '    runs-on: ubuntu-latest', '    steps:',
    '      - uses: kucherenko/jscpd@v5', '        with:', '          threshold: 5',
    '      - run: echo advisory', '        continue-on-error: true', '',
  ].join('\n') });
  const [job] = parseCiConfigs(dir)[0].jobs;
  // The advisory step is left out; `commands` still has both.
  assert.deepEqual(job.blockingCommands, ['uses: kucherenko/jscpd@v5\nwith.threshold: 5']);
  assert.deepEqual(job.commands, ['uses: kucherenko/jscpd@v5', 'echo advisory']);
});

test('continue-on-error allows failure only as true or "true" — not "false", not an expression', () => {
  const dir = tree({ '.github/workflows/ci.yml': [
    'name: CI', 'jobs:',
    '  quoted-false:', '    continue-on-error: "false"', '    steps:', '      - run: ruff check .',
    '        continue-on-error: "false"',
    '  expression:', "    continue-on-error: ${{ github.event_name == 'schedule' }}", '    steps:',
    '      - run: pip-audit', "        continue-on-error: ${{ github.event_name == 'schedule' }}",
    '  explicit-true:', '    continue-on-error: true', '    steps:', '      - run: pytest',
    '  true-step:', '    steps:', '      - run: jscpd --threshold 5 src', '        continue-on-error: true', '',
  ].join('\n') });
  const jobs = new Map(parseCiConfigs(dir)[0].jobs.map((j) => [j.name, j]));
  assert.equal(jobs.get('quoted-false').allowFailure, false);
  assert.deepEqual(jobs.get('quoted-false').blockingCommands, ['ruff check .']);
  assert.equal(jobs.get('expression').allowFailure, false);
  assert.deepEqual(jobs.get('expression').blockingCommands, ['pip-audit']);
  assert.equal(jobs.get('explicit-true').allowFailure, true);
  assert.deepEqual(jobs.get('true-step').blockingCommands, []);
});

test('GitLab jobs carry no blockingCommands, so a blocking match falls back to commands', () => {
  const ctx = context({ '.gitlab-ci.yml': 'lint:\n  script:\n    - jscpd --threshold 5 src\n' });
  assert.equal(ctx.ciConfigs[0].jobs[0].blockingCommands, null);
  assert.equal(ctx.ciHasBlockingCommand('jscpd'), true);
});

// ---------------------------------------------------------------------------------------------
// CodeDuplicationCheck
// ---------------------------------------------------------------------------------------------

test('no duplication and a blocking jscpd threshold: full marks', () => {
  const r = runOn(withCi(githubJob('jscpd --threshold 5 src')));
  assert.equal(r.passed, true);
  assert.equal(r.score, 3);
  assert.match(r.evidence, /0\.00% \(0\/10 lines\)/);
  assert.match(r.evidence, /blocking duplication limit found/);
});

test('a 5-line block shared by two 30-line files and no CI control: 0 of 3, and the block is named', () => {
  // 10 of 60 lines duplicated is 16.67 %, past the 10 % line, and no tool runs: 0 + 0.
  const r = runOn(duplicateFiles(60));
  assert.equal(r.passed, false);
  assert.equal(r.score, 0);
  assert.match(r.evidence, /16\.67% \(10\/60 lines\)/);
  assert.match(r.remediation, /src\/first\.py:1-5/);
});

for (const [total, score, pct] of [[210, 2, '4.76%'], [120, 1, '8.33%'], [60, 0, '16.67%']]) {
  test(`duplication thresholds: ${pct} of ${total} lines scores ${score} (2 up to 5 %, 1 up to 10 %)`, () => {
    const r = runOn(duplicateFiles(total));
    assert.equal(r.score, score);
    assert.ok(r.evidence.includes(pct), r.evidence);
  });
}

test('a block repeated in one file counts, once a line apart', () => {
  const source = [...duplicateBlock(), 'separator = 1', ...duplicateBlock()].join('\n');
  assert.match(runOn({ 'src/app.py': source }).evidence, /\(10\/11 lines\)/);
});

test('a block in two files counts in both', () => {
  const common = duplicateBlock().join('\n');
  assert.match(runOn({ 'src/first.py': common, 'src/second.py': common }).evidence, /100\.00% \(10\/10 lines\)/);
});

test('a 6-line shared run is reported as one range on each side', () => {
  const common = [...duplicateBlock(), 'shared_final = build_value(final, config, options, meta, retries)'].join('\n');
  const r = runOn({ 'src/first.py': common, 'src/second.py': common });
  assert.ok(r.remediation.includes('src/first.py:1-6 ↔ src/second.py:1-6'), r.remediation);
});

test('back-to-back repeats in one file count each line once', () => {
  const source = [...duplicateBlock(), ...duplicateBlock()].join('\n');
  assert.match(runOn({ 'src/app.py': source }).evidence, /100\.00% \(10\/10 lines\)/);
});

test('overlapping windows in one file: only the non-overlapping chain counts', () => {
  // Starts 0, 5, 6: 0 and 5 chain (5 apart), 6 overlaps 5 and is dropped — lines 0-9.
  const idx = new Map();
  markDuplicateOccurrences([['src/app.py', 0], ['src/app.py', 5], ['src/app.py', 6]], idx);
  assert.deepEqual([...idx.get('src/app.py')].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('whitespace runs and comment lines do not hide a duplicate', () => {
  const first = ['# comment', '', ...duplicateBlock()].join('\n');
  const second = ['# another comment', ...duplicateBlock().map((l) => l.replaceAll(' ', '   '))].join('\n');
  assert.match(runOn({ 'src/first.py': first, 'src/second.py': second }).evidence, /100\.00% \(10\/10 lines\)/);
});

test('each source file is read once', () => {
  const ctx = context({ 'src/app.py': uniqueSource('value', 10) });
  let reads = 0;
  const readFile = ctx.readFile.bind(ctx);
  ctx.readFile = (rel) => { reads += 1; return readFile(rel); };
  analyzeDuplication(ctx);
  assert.equal(reads, 1);
});

test('tests, generated code and agent directories are not production source', () => {
  const dup = duplicateBlock().join('\n');
  const r = runOn({
    'src/app.py': uniqueSource('value', 10),
    'tests/first.py': dup, 'tests/second.py': dup,
    'src/generated/first.py': dup, 'src/generated/second.py': dup,
    'src/tool.py': `# Code generated by a tool. DO NOT EDIT.\n${dup}`,
    '.agents/skills/first.py': dup, '.agents/skills/second.py': dup,
    '.claude/skills/first.py': dup, '.claude/skills/second.py': dup,
    '.codex/skills/first.py': dup, '.codex/skills/second.py': dup,
  });
  assert.match(r.evidence, /0\.00% \(0\/10 lines\)/);
});

test('Java test classes go by name: TestX and XTest, not Contest or Testament', () => {
  for (const [p, want] of [
    ['src/main/java/TestMatch.java', false], ['src/main/java/MatchTest.java', false],
    ['src/main/java/Contest.java', true], ['src/main/java/Testament.java', true], ['src/main/java/Match.java', true],
  ]) assert.equal(isProductionSource(p), want, p);
});

for (const command of [
  'jscpd --threshold=5 src', 'jscpd --threshold 0.5 src', 'pylint --enable=R0801 src',
  'pylint --enable=duplicate-code src', 'sonar-scanner -Dsonar.qualitygate.wait=true', 'mvn pmd:cpd-check',
  './mvnw verify -Dcpd.failOnViolation=true',
]) {
  test(`a blocking duplication control: ${command}`, () => {
    const r = runOn(withCi(githubJob(command)));
    assert.equal(r.score, 3);
    assert.match(r.evidence, /blocking duplication limit found/);
  });
}

for (const [command, score, evidence] of [
  ['jscpd --threshold 0 src', 2.5, 'without a blocking limit'],
  ['pylint --disable=duplicate-code src', 2, 'no duplication control found'],
  ['pylint --enable=duplicate-code --disable=duplicate-code src', 2, 'no duplication control found'],
  ['sonar-scanner -Dsonar.qualitygate.wait=false', 2.5, 'without a blocking limit'],
  ['sonar-scanner -Dsonar.qualitygate.wait=trueish', 2.5, 'without a blocking limit'],
]) {
  test(`a zero, disabled or non-gating control is not a limit: ${command}`, () => {
    const r = runOn(withCi(githubJob(command)));
    assert.equal(r.score, score);
    assert.ok(r.evidence.includes(evidence), r.evidence);
  });
}

test('PMD CPD without a failing flag earns the tool half point', () => {
  const r = runOn(withCi(githubJob('pmd cpd --minimum-tokens 50')));
  assert.equal(r.score, 2.5);
  assert.match(r.evidence, /without a blocking limit/);
});

test('a jscpd threshold in a continue-on-error job is no limit', () => {
  const r = runOn(withCi(githubJob('jscpd --threshold 5 src', true)));
  assert.equal(r.score, 2.5);
  assert.match(r.evidence, /without a blocking limit/);
});

const jscpdWorkflow = (...jobLines) => ['name: CI', 'on: push', 'jobs:', ...jobLines, ''].join('\n');

test('the jscpd action with a threshold input is a limit; with threshold 0 it is not', () => {
  const action = (t) => jscpdWorkflow('  duplication:', '    runs-on: ubuntu-latest', '    steps:',
    '      - uses: kucherenko/jscpd@v5', '        with:', `          threshold: ${t}`);
  assert.equal(runOn(withCi(action(5))).score, 3);
  const zero = runOn(withCi(action(0)));
  assert.equal(zero.score, 2.5);
  assert.match(zero.evidence, /without a blocking limit/);
});

test('an action threshold counts only in the step that carries it, blocking', () => {
  // The blocking step has no threshold; the step with one is continue-on-error.
  const r = runOn(withCi(jscpdWorkflow('  duplication:', '    runs-on: ubuntu-latest', '    steps:',
    '      - uses: kucherenko/jscpd@v5', '      - uses: kucherenko/jscpd@v5', '        continue-on-error: true',
    '        with:', '          threshold: 5')));
  assert.equal(r.score, 2.5);
  assert.match(r.evidence, /without a blocking limit/);
});

test('an action threshold counts only in a blocking job', () => {
  const r = runOn(withCi(jscpdWorkflow('  blocking:', '    runs-on: ubuntu-latest', '    steps:',
    '      - uses: kucherenko/jscpd@v5', '  advisory:', '    continue-on-error: true', '    runs-on: ubuntu-latest',
    '    steps:', '      - uses: kucherenko/jscpd@v5', '        with:', '          threshold: 5')));
  assert.equal(r.score, 2.5);
  assert.match(r.evidence, /without a blocking limit/);
});

test('a .jscpd.json alone earns no CI credit, and says so', () => {
  const r = runOn({ 'src/app.py': uniqueSource('value', 10), '.jscpd.json': '{"threshold": 5}' });
  assert.equal(r.score, 2);
  assert.match(r.evidence, /configuration found/);
});

test('under 10 eligible lines the check does not apply, and passes', () => {
  const r = runOn({ 'README.md': '# Small repository' });
  assert.equal(r.score, 3);
  assert.match(r.evidence, /does not apply/);
});

test('the result is deterministic', () => {
  const ctx = context(duplicateFiles(60));
  assert.deepEqual(CHECK.run(ctx), CHECK.run(ctx));
});

test('a window under 50 tokens is not a duplicate', () => {
  const imports = Array.from({ length: 5 }, (_, i) => `import module_${i}`).join('\n');
  assert.equal(analyzeDuplication(context({ 'src/first.py': imports, 'src/second.py': imports })).duplicatedLines, 0);
});

test('the token floor is exactly 50: a 49-token window is not a duplicate, a 50-token one is', () => {
  // Not an upstream test; the expected counts are upstream's own on these two trees.
  const block = (last) => [...Array.from({ length: 4 }, (_, l) => Array.from({ length: 10 }, (_, w) => `w${l}_${w}`)),
    Array.from({ length: last }, (_, w) => `w4_${w}`)].map((ws) => ws.join(' ')).join('\n');
  for (const [last, dup] of [[9, 0], [10, 10]]) {
    const a = analyzeDuplication(context({ 'src/a.py': block(last), 'src/b.py': block(last) }));
    assert.equal(a.duplicatedLines, dup, `${40 + last} tokens`);
  }
});

test('duplicated lines never exceed the total, and the percentage stays in [0, 100]', async () => {
  await fc.assert(fc.property(fc.integer({ min: 0, max: 80 }), fc.integer({ min: 0, max: 12 }), (unique, copies) => {
    const lines = [...Array.from({ length: unique }, (_, i) => `unique_${i} = ${i}`),
      ...Array.from({ length: copies }, duplicateBlock).flat()];
    const a = analyzeDuplication(context({ 'src/property.py': lines.join('\n') }));
    return a.duplicatedLines >= 0 && a.duplicatedLines <= a.totalLines && a.percentage >= 0 && a.percentage <= 100;
  }), { numRuns: 50 });
});

// ---------------------------------------------------------------------------------------------
// Beyond upstream's tests: the Python text primitives the analysis leans on
// ---------------------------------------------------------------------------------------------

test("Python's whitespace and line breaks: a BOM is text, \\x1c ends a line, \\x85 is blank", () => {
  // A BOM-led `//` line is NOT a comment to Python (`strip()` keeps U+FEFF), so it counts;
  // `\x1c` splits a line as `splitlines()` does. Expected: 10 lines, as upstream counts them.
  const bom = String.fromCharCode(0xfeff);
  const sep = String.fromCharCode(0x1c);
  const lines = Array.from({ length: 9 }, (_, i) => `v_${i} = ${i}`);
  const text = `${bom}// not a comment\n${lines.slice(0, 4).join(sep)}\n${lines.slice(4).join('\n')}\n${String.fromCharCode(0x85)}\n`;
  assert.equal(analyzeDuplication(context({ 'src/a.js': text })).totalLines, 10);
});

test("tokens use Python's Unicode \\w: `aé0` is one token, so 25 per window is under 50", () => {
  // Upstream: five words a line is 25 tokens a window (not a duplicate); ten words is 50 (one).
  // ASCII `\w` would read `aé0` as three tokens and call the first case a duplicate too.
  const e = String.fromCharCode(0xe9);
  const words = (k) => Array.from({ length: 5 }, (_, i) => Array(k).fill(`a${e}${i}`).join(' ')).join('\n');
  for (const [k, dup] of [[5, 0], [10, 10]]) {
    const a = analyzeDuplication(context({ 'src/a.py': words(k), 'src/b.py': words(k) }));
    assert.equal(a.duplicatedLines, dup, `${k} words a line`);
  }
});
