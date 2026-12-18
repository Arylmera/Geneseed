/**
 * `validate` — the generator's old `--validate-only`, on this binary because it runs the
 * doctor's scans over a sandbox it renders first.
 *
 * Split out of `doctor.mjs`, where it already sat behind a banner of its own. It is a
 * separate VERB with a separate exit contract, and it is the one verb no recorded cell ever
 * reached — see its row in `tests/ported.json`.
 */
import path from 'node:path';
import { FLAGS, VALUED } from '../build/args.mjs';
import { buildInto, emitGlobalInto, emitProjectInto } from '../build/driver.mjs';
import { GATE_SWITCHES } from '../build/source.mjs';
import { resolvePath } from '../hosts/hosts.mjs';
import {
  EMIT_HOST_SCOPE, doctrinesOfDir, excludedRulesOfDir, gatesOfDir, modeOfDir, postureOfDir,
} from '../hosts/installs.mjs';
import { validateIsVendored } from '../hosts/native.mjs';
import { printOut, printErr } from '../lib/fs.mjs';
import { comparePaths } from '../lib/paths.mjs';
import { stripWhitespace } from '../lib/text.mjs';
import { cliCommand, formatHelp, helpWidth } from '../ui/cli.mjs';
import { checkBuild } from './checks-build.mjs';
import { cmdDoctor } from './doctor.mjs';
import { isDir, isFile, rglob, withTempDir, within } from './scan.mjs';

// --------------------------------------------------------------------------------------
// validate  —  the generator's `--validate-only`, on this binary because it runs the doctor
// --------------------------------------------------------------------------------------

/** The generator flags `validate` refuses (`cmdValidate`) or has no use for. */
const NOT_VALIDATE = ['--sync-themes', '--config-dir', '--legacy-bundle', '--validate-only'];

/**
 * `validate --help`. Not the borrowed parser's own `-h`, which prints `usage: geneseed-build …`
 * under a program name the user did not type.
 *
 * DERIVED FROM THE GENERATOR'S FLAG TABLES (`VALUED`, `FLAGS`), never typed out: the hand-kept
 * copy it replaces had already lost `--no-ownership-gate`, `--prune-gates` and `--force`. Each
 * flag's help and choices are `geneseed build`'s (`cliCommand`), so the two verbs say one thing.
 */
export function validateUsage(width = helpWidth()) {
  const build = new Map(cliCommand('build').options.map((o) => [o.names[0], o]));
  const byDest = new Map();
  for (const [table, isFlag] of [[VALUED, false], [FLAGS, true]]) {
    for (const [flag, dest] of Object.entries(table)) {
      if (NOT_VALIDATE.includes(flag)) continue;
      if (byDest.has(dest)) { byDest.get(dest).names.push(flag); continue; }
      const row = build.get(flag);
      const choices = row?.choices ?? null;
      // argparse's metavar is the dest upper-cased; the driver's dests are camelCase, so the
      // flag spells it (`EXCLUDE_RULES`, as `build --help` shows), unless choices stand in.
      const metavar = row?.metavar ?? (isFlag || choices ? null
        : flag.slice(2).toUpperCase().replace(/-/g, '_'));
      byDest.set(dest, {
        names: [flag], dest, metavar, help: row?.help ?? '',
        choices, required: false, nargs: isFlag ? '0' : null, is_flag: isFlag,
      });
    }
  }
  // `-v`/`--verbose` is the one flag `build` does not forward, so the table has no help for it.
  const verbose = byDest.get('verbose');
  if (verbose && !verbose.help) verbose.help = 'list every file the dry run would write';
  return formatHelp({
    options: [...byDest.values()],
    description: "Render and emit into a throwaway sandbox, run the doctor's checks, and write "
      + `nothing real. Takes the generator's render flags except ${NOT_VALIDATE.slice(0, 3).join(', ')}.`,
  }, 'geneseed validate', width);
}

/**
 * Capture the streams of an IN-PROCESS call.
 *
 * This calls `cmdDoctor` directly rather than a child, and the
 * difference has to be undone in one place: a child's captured output is
 * UNIVERSAL-NEWLINE text, holding `\n` on Windows even though the child wrote
 * `\r\n`. `printOut` inside `cmdDoctor` writes `\r\n`. Without the fold, the `.strip()` below
 * would leave every interior line CRLF and the re-print would double the translation.
 */
function captureStreams(fn) {
  const chunks = { out: [], err: [] };
  const realOut = process.stdout.write.bind(process.stdout);
  const realErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = (c) => { chunks.out.push(String(c)); return true; };
  process.stderr.write = (c) => { chunks.err.push(String(c)); return true; };
  let code;
  try {
    code = fn();
  } finally {
    process.stdout.write = realOut;
    process.stderr.write = realErr;
  }
  const decode = (xs) => xs.join('').replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  return { code, out: decode(chunks.out), err: decode(chunks.err) };
}

/**
 * `build._validate_only` — render + emit the requested target into a throwaway sandbox, run
 * every validation a real build would gate on, print what WOULD have been written, and return
 * the exit code. Nothing under the sandbox survives, and no marker, manifest or registry row
 * is ever written for real.
 *
 * WHY IT IS HERE AND NOT ON THE GENERATOR DRIVER, which is where its flag lives. The
 * source-tree half of the check IS the doctor, and this module starts a process (`node --check`
 * over the OpenCode plugins). `bin/build-driver.mjs` is under a transitive ban on reaching any
 * module that can, gated by `tests/unit/hook_cli.test.mjs`, which walks the driver's TRANSITIVE
 * imports rather than grepping its own source — a source grep walks straight past an
 * `import … from './x.mjs'` that reaches child_process. Siting the tool on the CLI
 * binary, which already carries the doctor, crosses it with neither gate amended and without
 * the dynamic `import()` that would evade the walk.
 *
 * THE MARKER GUARANTEE COMES FREE, and that is why `emitProjectInto`/`emitGlobalInto`/
 * `buildInto` are used rather than `driverMain(['--emit', …])`: the driver writes
 * `.geneseed-emit`/`.geneseed-footprint` and records an install-registry row AFTER the
 * dispatch, so routing through it would register a temp directory that is deleted a
 * millisecond later.
 *
 * THE EMIT'S OWN STDOUT IS NOT SWALLOWED. `globalEmitProblems` above wraps its call in
 * `swallowStdout` and this deliberately does not: `_validate_only` has no `redirect_stdout`,
 * so the ~200 lines of emit summary ARE part of what a dry run shows the operator.
 *
 * NO CELL REACHES THIS. The recorded corpus's argv never emitted `--validate-only`, so the
 * flag was ungated across implementations for the whole port. What holds it now is
 * `tests/unit/generate.test.mjs`, which drives `cmdValidate` directly and asserts its exit
 * contract absolutely — this verb is deliberately outside the verb table, so nothing else does.
 */
export function cmdValidate(args) {
  // Two generator flags with no meaning in a dry run, refused rather than silently ignored:
  // `--sync-themes` WRITES into the live themes dir, and `--config-dir` names a real install dir
  // while every render here goes to a sandbox — accepting either would claim a check of
  // something this verb never touches. `--legacy-bundle` names a real dir the same way: the
  // sandbox render would copy from it, and the verdict would not depend on it.
  for (const [flag, set] of [['--sync-themes', args.syncThemes], ['--config-dir', args.cfgDir],
    ['--legacy-bundle', args.legacyBundle]]) {
    if (set) {
      printErr(`geneseed: error: validate does not take ${flag} — it renders into a sandbox `
        + 'and writes nothing real; run `geneseed validate --help` for what it takes\n');
      return 2;
    }
  }
  const problems = [];
  const scan = withTempDir((tmpRaw) => {
    // `.resolve()` mirrors `_check_build`'s: on Windows a temp dir can come back in 8.3
    // short form (`RUNNER~1`) while every link TARGET below is resolved long-form, and
    // `within` then rejects every relative link rather than only the escaping ones.
    const tmp = resolvePath(tmpRaw);
    // With a distinct `--root` the per-repo emits split their output — the bundle under
    // `out`, the native layer under `root` — so the sandbox bundle nests INSIDE the sandbox
    // root and the scan covers both layers.
    const root = args.root ? path.join(tmp, 'root') : path.join(tmp, 'out');
    const sandbox = args.root ? path.join(root, 'bundle') : root;
    const cfgDir = path.join(tmp, 'cfg');
    const emit = args.emit;
    // THE FIVE RENDER AXES TRAVEL WITH THE DRY RUN. They were parsed and then dropped, so
    // `validate --doctrines craft` checked an all-packs render — a pass that said nothing
    // about the build the operator was about to run.
    const opts = {
      theme: args.theme, footprint: args.footprint, posture: args.posture, mode: args.mode,
      trust: args.trust, doctrines: args.doctrines, excludeRules: args.excludeRules,
      excludeSkills: args.excludeSkills, kits: args.kits, sharedTier: args.sharedTier === 'on',
      contextWindow: args.contextWindow, tiers: args.tiers, learn: args.learn,
      ...Object.fromEntries(GATE_SWITCHES.map((g) => [g.key, args[g.arg] ? false : null])),
    };
    let scanDirs;
    try {
      if (emit.endsWith('-global')) {
        emitGlobalInto(emit.slice(0, -'-global'.length), { ...opts, out: sandbox, cfgDir });
        scanDirs = [cfgDir];
      } else if (emit === 'files') {
        buildInto({ ...opts, out: sandbox });
        scanDirs = [sandbox];
      } else {
        // `seed: false`: a dry run writes nothing, and the seed would land at the git root above.
        emitProjectInto(emit, { ...opts, out: sandbox, root, seed: false });
        scanDirs = [root];
      }
    } catch (e) {
      // A DELIBERATE refusal from the render (an unknown theme, an incomplete source).
      //
      // The refusal already explained itself on stderr (`loadTheme`'s sentence) on the way out;
      // what crosses the seam is only its exit code. So this line names what failed and adds
      // nothing after it: it used to end in that bare code (`: 1`), which read as a message
      // cut short. The code is the process's exit status, where it belongs.
      if (e && e.exitCode !== undefined) {
        printOut(`[validate-only] render/emit FAILED for theme '${args.theme}' emit '${emit}'\n`);
        return null;
      }
      throw e;
    }

    const written = scanDirs.filter(isDir).flatMap((d) => rglob(d)).filter(isFile)
      .sort(comparePaths);
    printOut(`[validate-only] theme=${args.theme} emit=${emit} `
      + `footprint=${args.footprint}\n`);
    // READ BACK OFF THE RENDER, not echoed from `args`: this line is the proof the axes reached
    // the sandbox, which an echo of the flags would print just as happily if they had not.
    const at = scanDirs[0];
    // The emit names the host whose carrier carries these lines; `files` has none to name.
    const host = EMIT_HOST_SCOPE.get(emit)?.[0] ?? null;
    const packs = doctrinesOfDir(at, host);
    const excluded = excludedRulesOfDir(at, host);
    const gates = gatesOfDir(at, host);
    printOut(`[validate-only] rendered at posture=${postureOfDir(at, host) ?? '?'} `
      + `mode=${modeOfDir(at, host) ?? '?'} packs=${packs ? packs.join(',') || 'none' : '?'} `
      + `excluded=${excluded.map((id) => id.replace('.', ' ')).join(', ') || 'none'}`
      // Each elided when armed, so an armed dry run prints the line it always did.
      + `${GATE_SWITCHES.filter((g) => gates[g.key] === false)
        .map((g) => ` ${g.marker.toLowerCase().replace(' ', '-')}=off`).join('')}\n`);
    printOut(`[validate-only] would write ${written.length} file(s) under ${args.out}`
      + (args.root ? ` (root ${args.root})` : '')
      + ' — nothing was actually written (sandboxed).\n');
    if (args.verbose) {
      let base = scanDirs[0];
      for (const p of written) {
        for (const d of scanDirs) {
          if (within(p, d)) { base = d; break; }
        }
        printOut(`  would write: ${path.relative(base, p)}\n`);
      }
    }
    // The doctor's own per-tree scan, prefixed with the emit instead of a theme, and with the
    // vendored shape every host depth can produce — a sandbox may hold a per-repo native layer.
    for (const d of scanDirs) problems.push(...checkBuild(emit, d, validateIsVendored));
    return scanDirs;
  }, 'geneseed-validate-');
  if (scan === null) return 1;

  // The source-tree-wide checks (theme parity, authoring gates, AGENT.md table parity,
  // colour themes) do not depend on --out/--root/--emit at all and already live fully tested
  // in the doctor, so they run through it rather than being re-derived. One process: the
  // doctor runs in-process with the theme and no bundle.
  const doctor = captureStreams(() => cmdDoctor({ theme: args.theme, noBundle: true }));
  if (stripWhitespace(doctor.out)) printOut(`${stripWhitespace(doctor.out)}\n`);
  if (stripWhitespace(doctor.err)) printErr(`${stripWhitespace(doctor.err)}\n`);
  if (doctor.code !== 0) {
    problems.push(`[doctor] source-tree validation failed for theme '${args.theme}' `
      + '(see output above)');
  }

  if (problems.length) {
    printOut(`[validate-only] ${problems.length} problem(s):\n`);
    for (const p of problems) printOut(`  - ${p}\n`);
    return 1;
  }
  printOut('[validate-only] ok — would render and emit cleanly, no problems found.\n');
  return 0;
}
