/**
 * What `js/cli-table.json` claims ABOUT THE PORT, after argparse stops being able to check it.
 *
 * SUCCESSOR TO the surviving half of `tests/test_cli_reference.py`, and the split is the point.
 * That file's strongest gate walks `build_argparser()` and asserts the committed table equals it
 * field for field — 25 subparsers, 46 `add_argument` calls. It dies with argparse and NOTHING
 * replaces it: P4 is where the table stops having an oracle, and the honest record of that is
 * the former Python suite's recorded help corpus (retired with the parser) plus this file,
 * which checks every claim the table makes about the program that reads it.
 *
 * ⚠ THE ONE STATE WHERE THE TWO IMPLEMENTATIONS ANSWER DIFFERENTLY ON PURPOSE. The reference
 * compiles its parser in; this entry READS it. So a tree with no `js/cli-table.json` is a state
 * no cell may compare — a `cli_golden` cell would report the difference as a failure. What must
 * hold is that the Node side REFUSES, loudly, with the fix in the message, rather than parsing
 * with an empty spec: an empty spec accepts every token and binds none, so
 * `uninstall --target X` would run against the DEFAULT target while the operator believes they
 * named one.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { choicesFor } from '../../js/build/args.mjs';
import { cliCommand, cliReference, cliSpec, helpWidth } from '../../js/ui/cli.mjs';
import { copyCheckout } from '../helpers/cli_golden.mjs';
import { makeSandbox, cellEnv } from '../helpers/sandbox.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const TABLE = path.join(ROOT, 'js', 'cli-table.json');
const ENTRY = 'bin/geneseed-cli.mjs';

/** The verbs `bin/geneseed-cli.mjs` dispatches on, scraped from its own VERBS table. */
function entryVerbs() {
  const src = readFileSync(path.join(ROOT, ENTRY), 'utf8');
  const at = src.indexOf('const VERBS = {');
  assert.notEqual(at, -1, `${ENTRY} has no VERBS table — the scrape has gone stale`);
  const body = src.slice(at, at + src.slice(at).indexOf('\n};'));
  // ⚠ TWO-SPACE INDENT EXACTLY. Rows are `name: cmdX` since Task 5 flattened the table (they
  // were `name: { fn: cmdX }` before, at which point this same anchor was what kept a `\s*`
  // prefix from also matching the nested `fn:` line — the first draft reported `fn` as an
  // undescribed verb). The anchor still matters for any row a future edit re-nests.
  const names = [...body.matchAll(/^ {2}'?([a-z][a-z-]*)'?:/gm)].map((m) => m[1]);
  assert.ok(names.length > 15, `the VERBS scrape found only ${names.length} rows`);
  return [...new Set(names)];
}

test('every verb the entry dispatches has a spec', () => {
  // A verb the table does not describe would reach `parse` with NO RULES — which accepts every
  // token and binds none — so the entry refuses it. This says the refusal is never the normal
  // path: it is what an out-of-date install gets, not what a shipped verb gets.
  const missing = entryVerbs().filter((v) => cliSpec(v) === null);
  assert.deepEqual(missing, [],
    `js/cli-table.json describes no subcommand for ${missing.join(', ')}`);
});

test('the table is the document the entry reads, and the page is derived from it', () => {
  // THE ASSERTION A PAYLOAD EQUALITY CANNOT MAKE: that the reader is looking at the file this
  // test is about. The reference stated it by comparing two paths across implementations; with
  // one implementation left, what says it is that the live reader's answer tracks the FILE.
  const onDisk = JSON.parse(readFileSync(TABLE, 'utf8'));
  // 36 = the 25 names argparse answered to (24 subparsers plus the `update` alias; `sync-self` went in 5.0.0) plus the
  // eleven verbs that never had a subparser: `learn-worker`, the detached distil `learn` starts (ADR 0002); `profile`, which saves a global install as an install
  // profile; `catalog`, `mcp` and `memory`, each a terminal
  // face on a capability that had reached the product only through the web console;
  // `tool-gate`, the hook verb Bob's one-command-per-event settings need; `loop`, the
  // Task 5 state-machine verb with no Python original at all; `scorecard`, a port of the
  // third-party AI Harness Scorecard rather than of any subparser; and `activity`, the hook verb
  // the web console's Activity view runs on UserPromptSubmit and SessionEnd, born long after the
  // reference; `factory`, the loop engine one level up; and `export`, the render for a shared
  // library that is not an install; and `backup` and `restore`, the personal state carried in one
  // .zip to another machine; and `gates`, the gate ledger listed event by event, born with the
  // 2026-12 review's class split. The split is owned by `NATIVE`
  // in tests/unit/hook_cli.test.mjs, which names the native population and fails a verb that
  // has neither a recorded cell nor a place there; this line is the count that says the table
  // did not quietly grow past it.
  assert.equal(onDisk.commands.length, 40,
    'the table is no longer the 40-row document — 25 recorded names plus fifteen Node-native '
    + 'verbs. A new row needs a place in NATIVE (tests/unit/hook_cli.test.mjs) before it needs '
    + 'a number here');
  assert.equal(cliReference().commands.length, onDisk.commands.length,
    'cliReference() and js/cli-table.json disagree on how many commands exist, so the reader is '
    + 'not reading this file');
  // …and the ROWS, not just the count: a reader pointed at a stale copy of the same size would
  // satisfy the line above.
  assert.deepEqual(cliReference().commands.map((c) => c.name).sort(),
    onDisk.commands.map((c) => c.name).sort());
  // The page is the file MINUS what argparse hides — the one transformation between them.
  // ⚠ PER COMMAND, NOT GLOBALLY BY DEST. `ref` is hidden on `upgrade` and VISIBLE on
  // `bootstrap`, so a global dest set reports the visible one as a leak — which is what the
  // first draft did. The filter is a property of an ARGUMENT of a COMMAND.
  const page = Object.fromEntries(cliReference().commands.map((c) => [c.name, c]));
  let checked = 0;
  for (const c of onDisk.commands) {
    const shown = new Set([...(page[c.name]?.positionals ?? []),
      ...(page[c.name]?.options ?? [])].map((a) => a.dest));
    for (const a of [...c.positionals, ...c.options]) {
      if (!a.hidden) continue;
      checked += 1;
      assert.ok(!shown.has(a.dest),
        `${c.name}'s ${a.dest} is marked hidden in the table but reaches the rendered page`);
    }
  }
  // 5 until 5.0.0 removed four of the hidden ones (the `ref` of upgrade, update and sync-self, and
  // bootstrap `extra`);
  // the floor is what the table still holds, so a filter that stopped looking still reads as red.
  assert.ok(checked >= 1, `only ${checked} hidden arguments were checked`);
});

test("an option's description reaches the docs page payload", () => {
  // The web console's CLI page renders an argument's `description` when the payload carries it.
  // No shipped option has one yet, so a COPY plants one and reads `cliReference()` from it; the
  // live table then shows the key present and null on every argument the page receives.
  const sb = makeSandbox('clitable-desc-');
  try {
    const co = path.join(sb.path, 'checkout');
    const table = JSON.parse(readFileSync(TABLE, 'utf8'));
    table.commands.find((c) => c.name === 'version').options[0].description = 'PLANTED paragraph';
    copyCheckout(co, { 'js/cli-table.json': `${JSON.stringify(table, null, 2)}\n` });
    const r = spawnSync(process.execPath, ['--input-type=module', '-e',
      "const { cliReference } = await import('file://' + process.argv[1]);"
      + "const v = cliReference().commands.find((c) => c.name === 'version');"
      + 'process.stdout.write(JSON.stringify(v.options[0]));',
    '--', path.join(co, 'js', 'ui', 'cli.mjs')], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).description, 'PLANTED paragraph');
  } finally {
    sb.cleanup();
  }
  for (const c of cliReference().commands) {
    for (const a of [...c.positionals, ...c.options]) {
      assert.ok('description' in a, `${c.name} ${a.dest}: the page payload has no description key`);
    }
  }
});

test('the help width is the terminal width less two, and COLUMNS wins', () => {
  // `helpWidth()` against `shutil.get_terminal_size().columns - 2`. THE THIRD CALLER `parseIntStrict`'s
  // docblock did not have: `$COLUMNS` arrives however the shell set it, so this one strips
  // first — and the port had reached for `parseInt` in a tree that already owned `parseIntStrict` for
  // exactly this. Every help assertion in the former recorded help corpus ran at `COLUMNS=80`, so
  // both the env-parse branch and the fallback were exercised at one value each.
  const saved = process.env.COLUMNS;
  try {
    for (const [set, want] of [['100', 98], [' 100 ', 98], ['80', 78], ['3', 1]]) {
      process.env.COLUMNS = set;
      assert.equal(helpWidth(), want, `COLUMNS=${JSON.stringify(set)}`);
    }
    // ⚠ THE JUNK VALUES ARE ASSERTED TO BE IGNORED, not to produce some other number, and the
    // first draft got that wrong: it required `80x` not to yield 78, which conflates "parsed as
    // 80" with "fell back to a terminal that happens to be 80 columns wide". The deterministic
    // claim is that a value `int()` refuses gives the SAME answer as no value at all.
    delete process.env.COLUMNS;
    const fallback = helpWidth();
    for (const junk of ['80x', 'abc', '', '   ', '0', '-5', '3.5', '+', '0x50']) {
      process.env.COLUMNS = junk;
      assert.equal(helpWidth(), fallback,
        `COLUMNS=${JSON.stringify(junk)} changed the width — int() refuses it, and `
        + 'Number.parseInt would read the leading digits of half of these');
    }
  } finally {
    if (saved === undefined) delete process.env.COLUMNS; else process.env.COLUMNS = saved;
  }
});

test('the entry refuses when the parser metadata is absent', () => {
  // ⚠ THE DIVERGENCE THE PORT BOUGHT, gated where no cell can reach it. Deleting the table from
  // a COPY is the whole fixture; the refusal must name the verb, name the fix, and — the
  // absolute half — must not have proceeded.
  const sb = makeSandbox('clitable-');
  try {
    const co = path.join(sb.path, 'checkout');
    copyCheckout(co, { 'js/cli-table.json': null });
    assert.ok(!existsSync(path.join(co, 'js', 'cli-table.json')), 'the fault did not take');
    const home = path.join(sb.path, 'home');
    const r = spawnSync(process.execPath,
      [path.join(co, ...ENTRY.split('/')), 'uninstall', '--target', 'X'],
      { cwd: co, encoding: 'utf8', windowsHide: true, env: cellEnv(home) });
    assert.equal(r.status, 2,
      `expected a refusal, got ${r.status}: ${r.stdout.slice(-400)}${r.stderr.slice(-400)}`);
    assert.match(r.stderr, /js\/cli-table\.json describes no subcommand 'uninstall'/);
    assert.match(r.stderr, /npm i -g geneseed@latest/,
      'the refusal does not tell the operator how to fix it');
    assert.ok(!r.stdout.includes('[uninstall]'),
      'the verb ran with an EMPTY spec — which accepts every token and binds none, so '
      + '--target X was silently ignored and the default target was used');
  } finally {
    sb.cleanup();
  }
});

test('the same copy with the table present runs', () => {
  // THE CONTROL THE REFUSAL NEEDS: a copy that could not run ANY verb produces the same exit
  // code for a reason that has nothing to do with the table.
  //
  // ⚠ `version`, NOT `exclude list`, AND P7a IS WHY. `exclude list` exits 0 when a global
  // install exists and 1 when none does, so that control passed on a laptop with Geneseed
  // installed and failed everywhere else — including under this suite's own home sandbox. A
  // control whose answer depends on the machine is not a control. `version` reads the COPY.
  const sb = makeSandbox('clitable-ok-');
  try {
    const co = path.join(sb.path, 'checkout');
    copyCheckout(co, {});
    assert.ok(existsSync(path.join(co, 'js', 'cli-table.json')));
    const r = spawnSync(process.execPath, [path.join(co, ...ENTRY.split('/')), 'version'],
      { cwd: co, encoding: 'utf8', windowsHide: true, env: cellEnv(path.join(sb.path, 'home')) });
    assert.equal(r.status, 0,
      `the untouched copy could not run a verb at all: ${r.stdout.slice(-400)}${r.stderr.slice(-400)}`);
  } finally {
    sb.cleanup();
  }
});

test('a hidden argument is hidden from help but still binds a value', () => {
  // ⚠ HIDDEN IS A DISPLAY PROPERTY, NEVER A PARSING ONE. An argument left out of `--help` must
  // still be declared, still have a destination, and still take its value — the daemon passes
  // `--daemon-internal` on every launch, and an option that is hidden AND inert would send the
  // web daemon down the interactive path instead.
  const hidden = [];
  for (const cmd of JSON.parse(readFileSync(TABLE, 'utf8')).commands) {
    for (const opt of cmd.options ?? []) {
      if (!opt.hidden) continue;
      hidden.push(`${cmd.name} ${opt.names?.[0] ?? opt.dest}`);
      assert.ok(opt.dest, `${cmd.name}: a hidden option with no dest binds nothing`);
      assert.ok((opt.names ?? []).length > 0,
        `${cmd.name}: a hidden option with no flag cannot be passed at all`);
    }
  }
  // The positive control: an equality between two empty sets is not a claim.
  assert.ok(hidden.length > 0, 'no command declares a hidden option — either they were deleted '
    + 'or `hidden` stopped being read, and `--daemon-internal` is the one that matters');
  assert.ok(cliCommand('web').options.some((a) => a.hidden),
    '`web` has no hidden option — `--daemon-internal` is how a launch says it is the daemon');
});

test('`geneseed --help` lists every verb the entry dispatches, and exits 0', () => {
  // README promised this and the entry died with "arguments are required". The list is
  // scraped from the entry's own VERBS table, so a verb added there without appearing here
  // fails — and so does a listing that names a verb the entry would refuse.
  const r = spawnSync(process.execPath, [path.join(ROOT, ...ENTRY.split('/')), '--help'],
    { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const listed = [...r.stdout.matchAll(/^ {2}([a-z][a-z-]*) /gm)].map((m) => m[1]);
  // `validate` and `help` are the two names `main` answers before the VERBS lookup. A row the
  // table marks `retired` still dispatches but is not listed: today `bootstrap`, `tui` and
  // `update` (an alias of `upgrade`), named here so a lost flag cannot hide a fourth.
  const retired = JSON.parse(readFileSync(TABLE, 'utf8')).commands.filter((c) => c.retired === true).map((c) => c.name).sort();
  assert.deepEqual(retired, ['bootstrap', 'tui', 'update']);
  for (const v of retired) assert.ok(entryVerbs().includes(v), `${v} no longer dispatches`);
  assert.deepEqual(listed.sort(),
    [...entryVerbs().filter((v) => !retired.includes(v)), 'validate', 'help'].sort());
  // Grouped, in this order, and no listed verb falls into `other`: each names its group.
  const heads = [...r.stdout.matchAll(/^([a-z][a-z ]*):\r?$/gm)].map((m) => m[1]);
  assert.deepEqual(heads, ['daily', 'install and update', 'maintenance', 'advanced']);
  const under = (head) => {
    const block = r.stdout.split(/\r?\n\r?\n/).find((b) => b.startsWith(`${head}:`)) ?? '';
    return [...block.matchAll(/^ {2}([a-z][a-z-]*) /gm)].map((m) => m[1]);
  };
  assert.deepEqual(under('daily'), ['catalog', 'cost', 'gates', 'help', 'home', 'mcp', 'memory',
    'menu', 'status', 'web']);
  // One short line per verb: a paragraph belongs in the verb's own `--help` (the row's
  // `description`), not in a listing of 30 verbs. 100 columns is the line the listing may use.
  const long = r.stdout.split(/\r?\n/).filter((l) => l.length > 100);
  assert.deepEqual(long, [], 'a verb carries paragraph help at top level');
});

test("every `geneseed build` option has help, and its choices are the generator's", () => {
  // The choices are NOT in the table: `js/ui/cli.mjs` lays `choicesFor` over the rows, so a
  // posture added to `src/postures/` appears in `build --help` with no edit here.
  const build = cliCommand('build');
  const empty = build.options.filter((o) => !o.hidden && !o.help).map((o) => o.names[0]);
  assert.deepEqual(empty, [], 'a build option prints a bare flag with no help');
  const choices = choicesFor();
  for (const [flag, list] of Object.entries(choices)) {
    assert.deepEqual(build.options.find((o) => o.names[0] === flag)?.choices, list, flag);
  }
  const onDisk = JSON.parse(readFileSync(TABLE, 'utf8')).commands.find((c) => c.name === 'build');
  assert.ok(onDisk.options.every((o) => o.choices === null),
    'the table holds a copy of a generator choice list; derive it instead');
});

test('the front door answers --version, help and a mistyped verb', () => {
  const run = (...argv) => spawnSync(process.execPath, [path.join(ROOT, ...ENTRY.split('/')), ...argv],
    { cwd: ROOT, encoding: 'utf8', windowsHide: true, env: { ...process.env, GENESEED_NO_SHIM_CHECK: '1' } });
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  // `--version` and `-V` print the package version and exit 0. `version` is a different verb:
  // it compares build fingerprints, so it is not what a script asks for with `--version`.
  for (const flag of ['--version', '-V']) {
    const r = run(flag);
    assert.equal(r.status, 0, `${flag}: ${r.stderr}`);
    assert.equal(r.stdout.trim(), `geneseed ${pkg.version}`);
  }
  // `help <verb>` is `<verb> --help`, byte for byte; bare `help` is `--help`.
  assert.equal(run('help', 'version').stdout, run('version', '--help').stdout);
  assert.equal(run('help').stdout, run('--help').stdout);
  // `help help` is the listing as well, never "unknown command 'help'. Did you mean 'help'?".
  const helpHelp = run('help', 'help');
  assert.equal(helpHelp.status, 0, helpHelp.stderr);
  assert.equal(helpHelp.stdout, run('--help').stdout);
  // A near miss is named, a far one is not, and both exit 2 and point at --help.
  const near = run('stauts');
  assert.equal(near.status, 2);
  assert.match(near.stderr, /unknown command 'stauts'\. Did you mean 'status'\? See geneseed --help\./);
  const far = run('frobnicate');
  assert.equal(far.status, 2);
  assert.match(far.stderr, /unknown command 'frobnicate'\. See geneseed --help\./);
  // A hook verb is in the table but not on this entry: it is named as one, not as unknown.
  const hook = run('context');
  assert.equal(hook.status, 2);
  assert.match(hook.stderr, /'context' is a hook verb/);
  // Its help is answered, not refused: one line naming the binary that runs it, then that
  // binary's own help for the verb, exit 0. `help context` is `context --help`, byte for byte.
  const hookHelp = run('help', 'context');
  assert.equal(hookHelp.status, 0, hookHelp.stderr);
  assert.match(hookHelp.stdout, /^'context' is a hook verb: the host runs it as `geneseed-hook context`/);
  assert.match(hookHelp.stdout, /usage: geneseed-hook context /);
  assert.equal(hookHelp.stdout, run('context', '--help').stdout);
});

test('a bare `geneseed` runs `home`, as both launchers do', () => {
  // The npm `bin` names the entry directly, so the launchers' `set -- home` never ran for an
  // `npm i -g` install. Off a TTY with the web disabled, `home` prints the menu's help.
  const sb = makeSandbox('clitable-');
  try {
    const r = spawnSync(process.execPath, [path.join(ROOT, ...ENTRY.split('/'))],
      { cwd: ROOT, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...cellEnv(path.join(sb.path, 'home')), GENESEED_NO_WEB: '1' } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /geneseed setup/);
  } finally {
    sb.cleanup();
  }
});

test('every option `geneseed build` declares is a flag the generator accepts', () => {
  // `setup` tells an off-TTY caller to run `geneseed build --emit … --theme …`, and the skill
  // tells an agent to rebuild with one flag changed. Both need the generator's axes on the
  // front door; this pins that they are there and that none is invented.
  const table = JSON.parse(readFileSync(TABLE, 'utf8'));
  const declared = table.commands.find((c) => c.name === 'build').options.flatMap((o) => o.names);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'build-driver.mjs'), '--help'],
    { encoding: 'utf8', windowsHide: true });
  const driverFlags = new Set(r.stdout.match(/--[a-z-]+/g));
  assert.deepEqual(declared.filter((f) => !driverFlags.has(f)), [],
    'geneseed build declares a flag geneseed-build does not have');
  for (const f of ['--emit', '--footprint', '--posture', '--mode', '--trust', '--doctrines',
    '--exclude-rules', '--exclude-skills', '--out', '--root', '--config-dir', '--legacy-bundle']) {
    assert.ok(declared.includes(f), `geneseed build does not forward ${f}`);
  }
});

test("setup's off-TTY hint is a command that parses", () => {
  const sb = makeSandbox();
  try {
    const out = path.join(sb.path, 'out');
    const r = spawnSync(process.execPath, [path.join(ROOT, ...ENTRY.split('/')), 'build',
      '--emit', 'files', '--theme', 'neutral', '--out', out],
    { encoding: 'utf8', env: cellEnv(sb.path), windowsHide: true, maxBuffer: 1 << 26 });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(out), 'geneseed build wrote nothing into the sandbox');
  } finally {
    sb.cleanup();
  }
});

test('the geneseed skill names only verbs the CLI entry dispatches', () => {
  // The skill once told agents to run `geneseed learn` and `geneseed context` — both hook
  // verbs, both `invalid choice` on this entry. Every `geneseed <verb>` it names must be a key
  // of the entry's VERBS table; hook verbs are written `geneseed-hook <verb>` and are not read.
  const entry = readFileSync(path.join(ROOT, ...ENTRY.split('/')), 'utf8');
  const block = entry.slice(entry.indexOf('const VERBS = {'));
  const verbs = new Set([...block.matchAll(/^ {2}'?([a-z-]+)'?: \(\) => import/gm)].map((m) => m[1]));
  // `validate` is a real CLI verb but is dispatched as a special case OUTSIDE the VERBS table
  // (bin/geneseed-cli.mjs, `if (verb === 'validate')`), so it is never a VERBS key and must be
  // added to the allowed set by hand.
  verbs.add('validate');
  const skill = readFileSync(path.join(ROOT, 'src', 'skills', 'geneseed.md'), 'utf8');
  const named = [...skill.matchAll(/`geneseed ([a-z-]+)/g)].map((m) => m[1]);
  assert.ok(named.length >= 8, `only ${named.length} verbs named — the regex found nothing`);
  assert.deepEqual(named.filter((v) => !verbs.has(v)), [],
    'the geneseed skill names a verb the CLI refuses');
});
