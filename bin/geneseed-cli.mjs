#!/usr/bin/env node
/**
 * The harness CLI entry — a Node twin of `rituals/harness.py` for the verbs a HOOK never
 * invokes. `bin/geneseed-hook.mjs` is the twin of the four it does.
 *
 * WHY A THIRD BINARY. P5c's whole question, and the three candidates were: grow the hook
 * entry, put verbs in `bin/build-driver.mjs`, or this. Each of the other two costs something
 * specific.
 *
 *   * GROWING `bin/geneseed-hook.mjs` weakens the gate the design now rests on.
 *     'the hook entry carries exactly the verbs the emitter wires' (`tests/unit/hook_cli.test.mjs`)
 *     asserts EQUALITY between
 *     that file's table and the hooks `js/hosts/settings-groups.mjs` wires, and P5b made it load-bearing:
 *     the shim is machine-wide (`~/.geneseed/bin/geneseed-hook[.cmd]`, no per-install
 *     component) and last-writer-wins, so a Node emit owns the hooks of installs Python
 *     wrote, and the verb sets matching is what makes that safe. Relaxing it to a subset
 *     relation to admit `exclude` would be the single most damaging edit available here.
 *     Two more reasons point the same way, and the second is not in that file's own
 *     argument: `exclude`'s writer imports the `js/hosts/settings-*.mjs` modules and `the emit modules`, ~2,100 lines
 *     that would then load on EVERY PreToolUse call — the spec's hook-latency budget says
 *     the shim must exec a minimal entry, not the CLI. And the entry's refusal list, which
 *     names every verb it does not carry, is what makes "silently accepted `doctor` and did
 *     nothing" impossible; every Geneseed hook exits 0 and signals through stdout, so a
 *     no-op and a success are one observation.
 *   * `bin/build-driver.mjs` is the generator, not a different half of this CLI. It parses generator FLAGS
 *     with a partition asserted over them ('the driver classifies every emit',
 *     `tests/unit/node_driver.test.mjs`),
 *     `tests/golden.mjs` drives it over every emit configuration, and it is under a hard `child_process`
 *     ban that is half the proof it is not a passthrough. `exclude` spawns nothing and would
 *     not have broken that ban — but `web`, `upgrade` and `setup` will, and the ban should
 *     outlive them rather than be dismantled by the first verb that does not need it.
 *
 * What this costs is what the P5b handoff predicted: a second acceptance matrix. It is paid
 * in `tests/golden.mjs --cli` (`tests/helpers/matrix/cli.<platform>.json`), which carries a
 * `bin` per cell — and it would have been paid identically by the `bin/build-driver.mjs` option,
 * so it is not a discriminator between the two.
 *
 * THE VERB SET REFUSES THE REST BY NAME, exactly as the hook entry does. The four hook verbs live in the
 * hook entry, and the last rows of the table below are native verbs. 'the two entry points carry disjoint verb sets'
 * (`tests/unit/hook_cli.test.mjs`) keeps the two tables from ever answering the same verb
 * twice, since the shim bakes only one of them.
 *
 * P6h MADE THE DISPATCH ASYNCHRONOUS and put `js/web/` on this entry's import graph — LAZILY,
 * since the slim pass: every command module loads through its verb's thunk, so the graph is
 * reached per verb rather than per invocation. The modules that spawn are still declared argv
 * by argv in `ALLOWED_SPAWNS` (`tests/unit/hook_cli.test.mjs`), whose closure walk follows
 * the dynamic spelling too.
 */
// THE FOUR EAGER IMPORTS ARE THE PARSER'S OWN, AND NOTHING ELSE LOADS BEFORE DISPATCH.
// The twenty command modules used to be static imports, which made every invocation pay for
// all of them: `geneseed status` loaded the web daemon, the TUI, the updater and the whole
// build driver — 57 modules, ~1 MB, ~40-55 ms — before a byte of its own work. The verb
// table below now holds one LOADER per row (`() => import(…).then(m => m.cmdX)`), so a verb
// loads its slice of the tree and no other verb's. The spawn allow-list gate still sees the
// whole graph: `tests/unit/hook_cli.test.mjs`'s `importClosure` follows both import spellings.
// FIRST, before anything it could fail to run: an old Node gets one sentence, not a stack trace.
import '../js/lib/node-floor.mjs';
import { readFileSync } from 'node:fs';
import { cliCommand, cliSpec, printHelp, printVerbList } from '../js/ui/cli.mjs';
import { parseIntStrict } from '../js/lib/text.mjs';
import { printErr, printOut } from '../js/lib/fs.mjs';

/**
 * The verbs this entry answers — and, since P10c, NOTHING ELSE ABOUT THEM.
 *
 * Every row used to carry its own `positionals` / `options` / `flags` / `optValue` / `ints` /
 * `mutex` / `variadic`, transcribed by hand from `rituals/harness.py`: 18 rows describing 43
 * `add_argument` calls, gated against the subparsers by NAME only. When
 * `_web_docs._cli_reference` stopped walking the parser and started reading the CLI table,
 * keeping that would have made THREE transcriptions of one parser — the parser, the file, and
 * here. So the argument surface comes from `js/ui/cli.mjs`'s `cliSpec()`, derived from the same
 * file the docs page serves, and what is left in a row is the one thing a data file cannot
 * hold: the FUNCTION.
 *
 * IT IS STILL A TABLE and still the DISPATCH rather than a declaration beside one.
 * `tests/unit/hook_cli.test.mjs` scrapes `const VERBS = {` for its matrix gates, and
 * `main`'s unknown-verb refusal draws its nearest-match suggestion from `Object.keys(VERBS)`
 * (it no longer prints the list) — the order is the old table's and is not alphabetical.
 *
 * FLATTENED TO `verb: fn` since Task 5, AND TO `verb: loader` since the lazy pass: every row
 * is now a thunk that imports the command's module and resolves to its function, so the one
 * field a row holds is still the one thing a data file cannot — where the FUNCTION lives.
 * `main` awaits `VERBS[verb]()` after the parse succeeds; the scraping regexes in
 * `tests/unit/{cli_table,hook_cli,docs}.test.mjs` match on the KEY and the colon only; the
 * literal string `const VERBS = {` and the key order neither changed.
 */
const VERBS = {
  exclude: () => import('../js/hosts/excludes.mjs').then((m) => m.cmdExclude),
  status: () => import('../js/inspect/status.mjs').then((m) => m.cmdStatus),
  version: () => import('../js/inspect/status.mjs').then((m) => m.cmdVersion),
  build: () => import('../js/build/generate.mjs').then((m) => m.cmdBuild),
  prompt: () => import('../js/build/generate.mjs').then((m) => m.cmdPrompt),
  theme: () => import('../js/build/generate.mjs').then((m) => m.cmdTheme),
  diff: () => import('../js/inspect/diff.mjs').then((m) => m.cmdDiff),
  'rebuild-all': () => import('../js/build/generate.mjs').then((m) => m.cmdRebuildAll),
  migrate: () => import('../js/maintain/migrate.mjs').then((m) => m.cmdMigrate),
  doctor: () => import('../js/inspect/doctor.mjs').then((m) => m.cmdDoctor),
  uninstall: () => import('../js/maintain/uninstall.mjs').then((m) => m.cmdUninstall),
  link: () => import('../js/hosts/link.mjs').then((m) => m.cmdLink),
  unlink: () => import('../js/hosts/link.mjs').then((m) => m.cmdUnlink),
  setup: () => import('../js/maintain/setup.mjs').then((m) => m.cmdSetup),
  web: () => import('../js/web/server.mjs').then((m) => m.cmdWeb),
  upgrade: () => import('../js/maintain/update.mjs').then((m) => m.cmdUpgrade),
  // `up.add_parser(..., aliases=["update"])`, reproduced in P8c as a ROW OF ITS OWN rather than
  // as an `aliases` field on the row above — because a field would be a DECLARATION and the
  // three matrix gates read this table as the DISPATCH (rule 7, and M23 is where it was
  // learned). As a key it is a real verb: `tests/unit/hook_cli.test.mjs`'s 'every entry verb
  // is a command the driver table dispatches' finds it in `js/cli-table.json`.
  //
  // It is NOT what the web console's `update` ACTION needs: that row's argv names `upgrade`,
  // the subparser, and always did. The two were coupled only in a handoff's note.
  update: () => import('../js/maintain/update.mjs').then((m) => m.cmdUpgrade),
  bootstrap: () => import('../js/maintain/update.mjs').then((m) => m.cmdBootstrap),
  // P7a. Both are DISPATCHERS whose off-TTY arm is the whole of what a cell can reach, and
  // `menu`'s on-TTY arm falls back rather than opening a panel — `js/ui/menu.mjs`'s header
  // argues both.
  menu: () => import('../js/ui/menu.mjs').then((m) => m.cmdMenu),
  home: () => import('../js/ui/menu.mjs').then((m) => m.cmdHome),
  // RETIRED: there was never a panel behind it, so it refused on every terminal. Kept one
  // release as an alias that prints one line pointing at `menu` and exits 0, as `menu` does off
  // a terminal; `tests/unit/no_panel.test.mjs` asserts the module still paints nothing.
  tui: () => import('../js/ui/tui.mjs').then((m) => m.cmdTui),
  // THE THREE THAT NEVER HAD A PYTHON ORIGINAL, and they are last for that reason rather
  // than by alphabet: every row above is the twin of a subparser, and these three are not.
  // The information behind them existed only behind the web console — the catalog endpoint,
  // the MCP read endpoint, the memory-delete endpoint — so the one way to reach any of it
  // from a shell was to start a server. Each verb calls the module the console already calls;
  // none of the three re-derives anything.
  //
  // ⚠ THEY CANNOT BE COMPARED AGAINST ANYTHING, and that is the whole reason they landed in
  // this change rather than after it. The recorded help corpus was rendered from a live
  // argparse object, and there was no subparser to render these from; the acceptance matrix
  // is a comparison of two implementations, and there is only one. So their gates are
  // ABSOLUTE — `tests/unit/hook_cli.test.mjs`'s `NATIVE` list splits the two populations by
  // name and refuses a verb that falls into neither, and each has its own unit gate stating
  // what it does rather than that it agrees.
  catalog: () => import('../js/inspect/catalog.mjs').then((m) => m.cmdCatalog),
  cost: () => import('../js/inspect/cost.mjs').then((m) => m.cmdCost),
  mcp: () => import('../js/hosts/mcp.mjs').then((m) => m.cmdMcp),
  memory: () => import('../js/maintain/memory.mjs').then((m) => m.cmdMemory),
  // Task 5. A fourth native verb: a state machine with
  // no recorded cell to compare against, only the absolute gates named beside it in `NATIVE`.
  loop: () => import('../js/loop/cli.mjs').then((m) => m.cmdLoop),
  // The factory engine, the loop engine one level up: native like `loop`, gated absolutely by
  // tests/unit/factory_cli.test.mjs.
  factory: () => import('../js/factory/cli.mjs').then((m) => m.cmdFactory),
  // Native too: a render for a library that is not an install. Its absolute gate is
  // tests/unit/export.test.mjs.
  export: () => import('../js/build/export.mjs').then((m) => m.cmdExport),
  // Native: the personal state in one .zip for another machine. Its absolute gate is
  // tests/unit/backup_cli.test.mjs.
  backup: () => import('../js/maintain/backup.mjs').then((m) => m.cmdBackup),
  // Its other half: the archive put back on another machine. Absolute gates:
  // tests/unit/restore_tier.test.mjs and tests/unit/restore_cli.test.mjs.
  restore: () => import('../js/maintain/backup.mjs').then((m) => m.cmdRestore),
  // A fifth native verb, and a port rather than an invention: the AI Harness Scorecard
  // (upstream Python, pinned in the module's docblock). There is no recorded cell — its absolute gate is
  // tests/unit/scorecard.test.mjs. Lazy like every row: the checks load only when asked.
  scorecard: () => import('../js/inspect/scorecard.mjs').then((m) => m.cmdScorecard),
  // Native: writes an install profile from a global install (`setup --profile` installs one).
  // Its absolute gate is tests/unit/profiles.test.mjs.
  profile: () => import('../js/maintain/profiles.mjs').then((m) => m.cmdProfile),
  // Native: the gate ledger as a list of events, classed (asked you, sent the agent back,
  // blocked). Read-only. Its absolute gate is tests/unit/gates_api.test.mjs.
  gates: () => import('../js/inspect/gates.mjs').then((m) => m.cmdGates),
};

/** Levenshtein distance, for the one "did you mean" an unknown verb gets. */
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * The closest verb to a mistyped one, or null when nothing is close. Close is at most a third
 * of the typed word's length (and at least 1), so `stauts` finds `status` and `frobnicate`
 * finds nothing: a suggestion for every typo is noise, not help.
 */
function nearestVerb(typed, verbs) {
  let best = null;
  let bestD = Math.max(1, Math.floor(typed.length / 3)) + 1;
  for (const v of verbs) {
    const d = editDistance(typed, v);
    if (d < bestD) { best = v; bestD = d; }
  }
  return best;
}

function die(code, msg) {
  // CRLF on Windows, for the same reason `js/hosts/hooks.mjs`'s funnels translate: argparse writes
  // this line through `sys.stderr`, which does. `printErr` owns the `\n`-to-`os.linesep` rule.
  printErr(`geneseed: error: ${msg}\n`);
  return code;
}

/**
 * `argparse`'s surface for the verbs here, and only theirs: ordered positionals, some
 * optional, some with `choices`.
 *
 * `spec` comes from `js/ui/cli.mjs`'s `cliSpec()` since P10c — derived from `js/cli-table.json`,
 * which P2 made the owned document. This function's rules are unchanged; what
 * changed is that the table they run over is no longer written out by hand beside them. Every
 * argparse feature named below is a row of that derivation.
 *
 * The WORDING of an argparse failure is deliberately not reproduced — argparse prints a
 * usage block computed from the whole parser tree, and P5a set the precedent for the hook
 * entry: state the fault plainly, gate it absolutely in `tests/unit/hook_cli.test.mjs`, and keep
 * it out of the compared matrix. What IS compared is every error the command's own body
 * raises, `exclude`'s missing-path refusal among them.
 */
function parse(spec, argv) {
  const args = {};
  for (const p of spec.positionals) args[p.name] = null;
  for (const name of Object.values(spec.options ?? {})) args[name] = null;
  // `nargs="?"` with `default=None` — the same default as a plain option, and a different
  // value when the flag is present with nothing after it (`const=True`).
  for (const name of Object.values(spec.optValue ?? {})) args[name] = null;
  // `action="store_true"` defaults to False, not None — the difference matters because
  // `cmd_theme` branches on truthiness and `_resolve_themes_dir` reads `--global` with a
  // `getattr(args, "global_dir", False)`.
  for (const name of Object.values(spec.flags ?? {})) args[name] = false;

  // Options first, in one pass, so an interleaved `version --target X` leaves only
  // positionals behind — argparse does not care about the order and neither may this.
  const rest = [];
  const seen = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    const eq = tok.indexOf('=');
    const flag = eq > 0 ? tok.slice(0, eq) : tok;
    const switchDest = (spec.flags ?? {})[flag];
    if (switchDest !== undefined) {
      // A store_true takes no value, so `--global=x` is an error rather than a truthy set.
      if (eq > 0) return { error: `argument ${flag}: ignored explicit argument '${tok.slice(eq + 1)}'` };
      args[switchDest] = true;
      seen.add(flag);
      continue;
    }
    const optDest = (spec.optValue ?? {})[flag];
    if (optDest !== undefined) {
      seen.add(flag);
      if (eq > 0) { args[optDest] = tok.slice(eq + 1); continue; }
      // argparse consumes the next token for a `nargs="?"` only if it does not LOOK like an
      // option — so `diff --out --full` is a bare `--out` followed by `--full`, not an
      // improvements file named `--full`. A lone `-` is a value in argparse and is treated
      // as one here, matching the positional rule below.
      const next = argv[i + 1];
      if (next === undefined || (next.startsWith('-') && next !== '-')) {
        args[optDest] = true;
        continue;
      }
      args[optDest] = next;
      i += 1;
      continue;
    }
    const dest = (spec.options ?? {})[flag];
    if (dest === undefined) { rest.push(tok); continue; }
    const value = eq > 0 ? tok.slice(eq + 1) : argv[i += 1];
    if (value === undefined) return { error: `argument ${flag}: expected one argument` };
    // `type=int`. argparse's own wording, minus the usage block it prints around it — the
    // same rule the rest of this parser follows. The VALUE stays a string in `args`; the
    // command converts, and this is what guarantees the conversion cannot fail there.
    if ((spec.ints ?? []).includes(flag) && parseIntStrict(value) === null) {
      return { error: `argument ${flag}: invalid int value: '${value}'` };
    }
    args[dest] = value;
    seen.add(flag);
  }

  // `add_mutually_exclusive_group()`. Reproduced as a REFUSAL rather than left out: the
  // wording is not argparse's (see the docblock above), but "refuses" and "silently takes
  // the first one" are different behaviours and only the wording is out of scope.
  for (const group of spec.mutex ?? []) {
    const given = group.filter((f) => seen.has(f));
    if (given.length > 1) {
      return { error: `argument ${given[1]}: not allowed with argument ${given[0]}` };
    }
  }

  for (const p of spec.positionals) {
    const tok = rest.shift();
    if (tok === undefined) {
      if (p.optional) break;
      return { error: `the following arguments are required: ${p.name}` };
    }
    if (tok.startsWith('-') && tok !== '-') {
      return { error: `unrecognized arguments: ${tok}` };
    }
    if (p.choices && !p.choices.includes(tok)) {
      return { error: `argument ${p.name}: invalid choice: '${tok}' (choose from `
        + `${p.choices.map((c) => `'${c}'`).join(', ')})` };
    }
    args[p.name] = tok;
  }
  // `nargs="*"` — a trailing sink that absorbs whatever the named positionals did not take.
  // It runs AFTER them, which is argparse's order too: `bootstrap main imperial` binds `main`
  // to `ref` and leaves `imperial` here.
  //
  // IT ABSORBS POSITIONALS, NOT OPTIONS, and the distinction is the whole safety of it.
  // argparse fails an unknown `--flag` with `unrecognized arguments` however many `nargs="*"`
  // positionals a subparser has; a sink that swallowed it would make `geneseed bootstrap
  // --no-setpu` run the FULL bootstrap — an update and a setup wizard — while the user
  // believes they asked for neither. The same rule as the named positionals above.
  if (spec.variadic !== undefined) {
    const flagLike = rest.filter((t) => t.startsWith('-') && t !== '-');
    if (flagLike.length) return { error: `unrecognized arguments: ${flagLike.join(' ')}` };
    args[spec.variadic] = rest.splice(0, rest.length);
  }
  if (rest.length) return { error: `unrecognized arguments: ${rest.join(' ')}` };
  return { args };
}

async function main(argv) {
  // One line on stderr, here and never in the hook: its stdout is its verdict.
  const deprecated = ['GENESEED_MEMORY', 'GENESEED_HARNESS'].filter((v) => process.env[v]);
  if (deprecated.length) {
    printErr(`[geneseed] ${deprecated.map((v) => `$${v}`).join(' and ')}: deprecated, removal planned for 6.0. `
      + 'A global install finds the shared store by itself; pass --memory <dir> to pin one.\n');
  }
  // `geneseed exclude list | head` closes stdout early. That is an EPIPE that would otherwise be an unhandled
  // 'error' event and a stack trace.
  process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); });

  // Bare = `home`, as both launchers (`geneseed`, `geneseed.cmd`) already did — but the npm
  // `bin` names THIS file, so a bare `geneseed` off PATH used to die asking for a verb.
  if (!argv.length) argv = ['home'];
  // The package version, which `geneseed version` does NOT print: that verb compares the
  // install's build fingerprint with this source's. Read off the package.json beside this file,
  // so it is the version npm installed, and answered before the shim check.
  if (argv[0] === '--version' || argv[0] === '-V') {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    printOut(`geneseed ${pkg.version}\n`);
    return 0;
  }
  // `help` and `help <verb>` are spellings of `--help` and `<verb> --help`, and nothing more:
  // a rewrite here rather than a VERBS row, because a row would owe the table a subcommand.
  // `help help` is the listing too: `help` is not a VERBS row, so it has no help of its own.
  if (argv[0] === 'help') argv = argv.length > 1 && argv[1] !== 'help' ? [argv[1], '--help'] : ['--help'];
  const verb = argv[0];
  if (verb === '-h' || verb === '--help') {
    // `update`, `bootstrap` and `tui` are retired rows of the table: they still run, unlisted.
    return printVerbList('geneseed', [...Object.keys(VERBS), 'validate', 'help'], {
      validate: { help: "check the source tree without emitting (the generator's --validate-only)",
        group: 'maintenance' },
      help: { help: "this list; help <command> prints that command's help", group: 'daily' },
    });
  }
  // A DEAD HOOK SHIM, SAID ON EVERY RUN. The shim is machine-wide, so one stale write turns off
  // every hook of every Claude-shaped install, and the hooks fail into a channel nobody reads —
  // `doctor` was the only thing that looked. stderr, so no verb's stdout moves; skipped for help
  // and for scripted callers that opt out. Not in `bin/geneseed-hook.mjs`: a dead shim means
  // that binary is never reached, and its import graph is paid on every tool call.
  if (process.env.GENESEED_NO_SHIM_CHECK !== '1' && verb !== 'help'
    && !argv.some((t) => t === '-h' || t === '--help')) {
    const { shimDead } = await import('../js/hosts/shim.mjs');
    const dead = shimDead();
    if (dead.length) {
      printErr(`[geneseed] ⚠ hooks are off on this machine: the hook shim points at `
        + `${dead.join(', ')}, which no longer exists. Fix: geneseed rebuild-all
`);
    }
  }
  // `validate` — the generator's `--validate-only`, and the one verb this entry answers that is NOT
  // in the table above. It is dispatched here, before the lookup, because its flags are the
  // GENERATOR's, not a table row's: it takes the generator's own parser (see `parseDriverArgs`),
  // and it is on THIS binary — not on `bin/build-driver.mjs` — because it runs the doctor, which
  // starts a process the driver is banned from reaching.
  if (verb === 'validate') {
    // Lazy for the same reason the table rows are — `parseDriverArgs` alone drags the whole
    // generator driver in, and every OTHER verb was paying for it.
    const [{ cmdValidate, validateUsage }, { parseDriverArgs }] = await Promise.all([
      import('../js/inspect/validate.mjs'), import('../js/build/driver.mjs'),
    ]);
    // Before the borrowed parser, whose own `-h` prints the GENERATOR's usage.
    if (argv.slice(1).some((t) => t === '-h' || t === '--help')) {
      printOut(validateUsage());
      return 0;
    }
    try {
      return cmdValidate(parseDriverArgs(argv.slice(1)));
    } catch (e) {
      if (e && e.exitCode !== undefined) return e.exitCode;
      throw e;
    }
  }
  const load = VERBS[verb];
  if (!load) {
    // "and every other harness subcommand is still Python — run the interpreter against the
    // old harness script" is GONE, and its removal is not cosmetic: with the four hook verbs
    // named, the two entry points now cover every subcommand there is, so the clause was not
    // just about to become false — it was already claiming a third place for verbs that do
    // not exist.
    //
    // A hook verb (`context`, `tool-gate`, …) is in the table but not here: the emitted
    // settings call it through `geneseed-hook`, and saying so beats "unknown command".
    if (cliCommand(verb) !== null) {
      // Its help is a fair question, and `help context` arrives here as `context --help`: answer
      // it with the hook binary's own help, under a line naming the binary that runs it.
      if (argv.slice(1).some((t) => t === '-h' || t === '--help')) {
        printOut(`'${verb}' is a hook verb: the host runs it as \`geneseed-hook ${verb}\` `
          + '(bin/geneseed-hook.mjs), not through this command.\n\n');
        return printHelp('geneseed-hook', verb);
      }
      return die(2, `'${verb}' is a hook verb: the host runs it through geneseed-hook `
        + '(bin/geneseed-hook.mjs), not this command. See geneseed --help.');
    }
    const near = nearestVerb(verb, [...Object.keys(VERBS), 'validate', 'help']);
    return die(2, `unknown command '${verb}'.${near ? ` Did you mean '${near}'?` : ''} `
      + 'See geneseed --help.');
  }
  // `js/cli-table.json`, the CLI as data. A verb this table dispatches and the file does not
  // describe is a REFUSAL and not a parse with no rules: an empty spec would accept every
  // token and bind none of them, so `geneseed uninstall --target X` would run against the
  // default target while the operator believes they named one.
  const argSpec = cliSpec(verb);
  if (argSpec === null) {
    return die(2, `js/cli-table.json describes no subcommand '${verb}' — this install's CLI `
      + 'table is missing or damaged. Reinstall with `npm i -g geneseed@latest`, or restore '
      + 'the file from a checkout.');
  }
  // BEFORE `parse`, because `-h`/`--help` is not in any subcommand's spec and never can be:
  // argparse owned it at the parser, not in the argument table the walk produced — so `parse`
  // answers `unrecognized arguments: --help`, which is what this entry did on all 26 verbs
  // until Task 10 compared the two implementations' help for the first time. AFTER the spec
  // lookup, so a damaged table still refuses with the sentence that names the fix rather
  // than printing half a help text. Anything else on the line is ignored, which is argparse's
  // own rule: `harness diff --nope --help` prints the help.
  if (argv.slice(1).some((t) => t === '-h' || t === '--help')) return printHelp('geneseed', verb);
  const parsed = parse(argSpec, argv.slice(1));
  if (parsed.error) return die(2, parsed.error);
  try {
    // `await`, since P6h. `cmdWeb` is the first verb whose body is asynchronous — Node has
    // no synchronous HTTP client, so `_probe` and `_post_shutdown` cannot be — and without
    // it `process.exitCode` would be assigned a PENDING PROMISE, which Node coerces to 0
    // and prints nothing about. `web status` would then report "not running" and exit 0.
    // Awaiting a number is a no-op for the ten synchronous verbs.
    //
    // The load happens HERE, after the parse succeeded: a bad argument line refuses in a
    // few milliseconds without touching the command's module tree, which is also why the
    // parse errors above cannot depend on anything a loader would have brought in.
    return await (await load())(parsed.args);
  } catch (e) {
    // `e.exitCode` is the generator's existing marker for a DELIBERATE refusal that has
    // already explained itself on stderr — `js/build/emit-claude.mjs` reads the same flag.
    // Anything without it is a crash and keeps its
    // stack: turning one into a
    // tidy one-liner here would hide a bug behind a refusal's clothing.
    //
    // No verb needed this until `status`, which renders — and renders at a theme read out
    // of a marker file rather than off a validated flag.
    if (e && e.exitCode) return e.exitCode;
    throw e;
  }
}

process.exitCode = await main(process.argv.slice(2));
