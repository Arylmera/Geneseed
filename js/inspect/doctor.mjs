/**
 * `geneseed doctor` — validate the build.
 *
 * Sixteen `*Problems` checks over one theme (or every theme) — and `[doctor] ok — …` when all
 * sixteen find nothing. The checks themselves live beside this file, in `checks-build.mjs`,
 * `checks-repo.mjs` and `checks-authoring.mjs`, over the primitives in `scan.mjs`; what is left
 * here is the driver that chooses the themes, runs the checks and prints the verdict.
 *
 * WHY THE GATE LOOKS THE WAY IT DOES, and it is worth stating here rather than only in the
 * spec: **delete any single check and a clean run is byte-identical**, so a comparison of two
 * runs cannot tell a full doctor from a stub that prints the OK line.
 * `tests/unit/harness.test.mjs` and `tests/unit/authoring_gates.test.mjs` therefore plant ONE
 * FAULT PER CHECK, in a private copy of the checkout — see `copyCheckout` in
 * `tests/helpers/cli_golden.mjs` for why a verb that reads `ROOT` needed a fixture kind that
 * did not exist until the port.
 *
 * WHY THIS IS THE VERB THAT SPAWNS. `bin/geneseed-cli.mjs` is under a blanket transitive
 * `child_process` ban, and its own docblock predicted the day a verb that genuinely spawns
 * would land: this is it. `authoringProblems` runs `node --check` over the OpenCode plugins,
 * and there is no in-process equivalent — `vm.Script` compiles as a SCRIPT and every plugin is
 * ESM (`import { promises as fs } from "node:fs"`), which `node --check` accepts through
 * module-syntax detection and `vm.Script` rejects with a SyntaxError of its own. So the ban is
 * an ALLOW-LIST of exactly the shape the hook entry carries for `$GENESEED_LLM` (and, since ADR 0002's 2026-11-18 amendment, for its detached `learn-worker`): one
 * binding, one call site, and a test that names the argv. What the ban actually protects —
 * that this tool never shells back to the generator — is asserted directly instead.
 *
 * WHAT `doctorCollect` DOES NOT REACH, MEASURED RATHER THAN ASSUMED. It takes `groups` and
 * `cmdDoctor` does not pass it: that parameter is the WEB's, and `runDoctor` in
 * `js/web/state.mjs` (the cache `apiDoctor` serves) is its only caller. `ran` exists for it —
 * four lines of accumulator that keep the Doctor page's per-check cards a parameter rather
 * than a rewrite.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { emitGlobalInto, emitProjectInto, main as driverMain } from '../build/driver.mjs';
import { renderAll } from '../build/render.mjs';
import { ROOT, makeCfg, upgradeCommand } from '../build/source.mjs';
import {
  CLAUDE_STYLE, HOSTS, hostCatalogsNatively, opencodeShadowedInstall, resolvePath,
} from '../hosts/hosts.mjs';
import {
  antigravityHookPathProblems, hookShellProblems, installTargets, installedDefaults, openclaudeDualHarnessRoots, themeFiles,
} from '../hosts/installs.mjs';
import { installProfile } from '../build/profile.mjs';
import { providerWarning } from '../maintain/kit-migration.mjs';
import { validateIsVendored } from '../hosts/native.mjs';
import { learnState, readLearnLast } from '../hosts/memory-files.mjs';
import { learnInstalls } from './status.mjs';
import { printErr, printOut } from '../lib/fs.mjs';
import { renderedSharedRoot } from '../lib/machine-dir.mjs';
import { resolveCommand } from '../lib/proc.mjs';
import { authoringProblems, factoryProblems, loopProblems } from './checks-authoring.mjs';
import { gateProbe, guardProbe } from './checks-probe.mjs';
import { userRulesNotes } from './checks-rules.mjs';
import {
  checkBuild, checkRendered, colorThemeProblems, fileSetOf, renderedPathNotes, renderedProblems, themeParityProblems, tierEnvNotes,
} from './checks-build.mjs';
import {
  bobBlockProblems, hostMatrixProblems, localNoteProblems, moduleMapProblems, scorecardProblems,
  shimProblems, strayClaimProblems,
} from './checks-repo.mjs';
import { NOTE, isDoctorNote, sortedProblems, sortedUnique, stemOf, withTempDir } from './scan.mjs';
import { profileSetProblems } from '../maintain/profiles.mjs';

/**
 * Which themes doctor validates.
 *
 * An explicit `--theme` wins. Otherwise, unless `--all` forces the maintainer sweep, scope to
 * the theme THIS host installed so a one-theme user is not buried under the same problem
 * echoed across all fourteen. Falls back to the full sweep when nothing is installed (a fresh
 * clone) or the detected theme is unknown, so a maintainer in a clean checkout still gets
 * full coverage. Pure, and gated as such: `--all` is a 14-theme sweep no cell can afford.
 */
export function themesToCheck(theme, allThemes, detected, available) {
  if (theme) return [theme];
  if (!allThemes && detected && available.includes(detected)) return [detected];
  return [...available].sort();
}

/**
 * Whether `word` (a command's first word) is something `learn`'s spawn can run (`resolveCommand`).
 * Pure over `exists`, so a test names every row.
 */
export function commandOnPath(word, env = process.env, exists = existsSync, platform = process.platform) {
  // The spawn's own resolver (`resolveCommand`, F5): on Windows a `claude.cmd` shim counts, a `.ps1` does not.
  return resolveCommand(word, env, exists, platform) !== null;
}

/**
 * D9: the one case where `active` would lie. An install whose learn command (`$GENESEED_LLM`, from its
 * settings or the shell, else the recorded command of its `--learn-model`) names a first word the hook's PATH
 * does not hold learns nothing. A NOTE and never a
 * problem: doctor runs in a terminal whose PATH may differ from the one the host app hands its hooks.
 */
export function learnCommandNotes(installs, env = process.env, onPath = commandOnPath) {
  const seen = new Set();
  const notes = [];
  for (const { host, settingsEnv = [], baked = null } of installs) {
    // Antigravity is checked: it learns through `$GENESEED_LLM` or the baked `agy` command like Claude.
    if (host === 'opencode' || host === 'bob') continue;
    // The user's `$GENESEED_LLM` wins in the hook; else the command its `--learn-model` gives, as recorded (O13).
    const llm = [...settingsEnv].reverse().find((e) => e && typeof e === 'object' && e.GENESEED_LLM)?.GENESEED_LLM
      || env.GENESEED_LLM || baked || '';
    const word = String(llm).trim().split(/\s+/)[0];
    if (!word || seen.has(`${host} ${word}`) || onPath(word, env)) continue;
    seen.add(`${host} ${word}`);
    notes.push(`${NOTE}learn: ${host}'s model command '${word}' is not on PATH here, so its hook may learn `
      + 'nothing. Install it, or put it on the PATH the host app starts hooks with.');
  }
  return notes;
}

/**
 * Host-compat I1: one `[note]`-prefixed line per root `openclaudeDualHarnessRoots` finds —
 * extracted to its own function (rather than inlined in `doctorCollect`) so a test can pin the
 * exact text without running a full doctor sweep.
 */
export function openclaudeDualHarnessNotes() {
  return openclaudeDualHarnessRoots().map((root) => `${NOTE}[openclaude] ${root} also carries `
    + 'a claude/bob per-repo install — OpenClaude loads its own .openclaude/CLAUDE.md AND that '
    + 'root CLAUDE.md/AGENTS.md (every always-on doc doubles) — uninstall the one you no '
    + 'longer use if this was not intended');
}

/**
 * The workflow-provider WARN per install (`providerWarning`): the superpowers kit and the official
 * plugin both on, or neither. A NOTE, never a problem: either is a legal configuration its owner
 * may have chosen, and doctor must not fail on it. Read from files only, and never on the hook path.
 */
export function providerNotes() {
  const out = [];
  for (const [host, scope, root] of installTargets()) {
    let p;
    try { p = installProfile(host, scope, root); } catch { continue; }
    if (p.state === 'absent') continue;
    const w = providerWarning({ host, scope, root, kits: p.kits });
    if (w) out.push(`${NOTE}[superpowers] ${host}:${scope} — ${w}`);
  }
  return out;
}

/**
 * `swallowStdout` and `captureBoth` below are the same operation over a different stream
 * list: replace each stream's `write` with a no-op for the duration of `fn`, then restore
 * every original in `finally` regardless of how `fn` exits.
 */
function withSwallowed(streams, fn) {
  const saved = streams.map((s) => [s, s.write.bind(s)]);
  for (const [s] of saved) s.write = () => true;
  try { return fn(); } finally { for (const [s, w] of saved) s.write = w; }
}

/**
 * Swallow an emit's log, and ONLY stdout.
 *
 * Stderr is left alone, so a WARN from the emit still reaches
 * the user. That is the point: swallowing both would hide
 * `warnBobGlobalOverProject` and swallowing neither would put ~200 lines of emit summary into
 * doctor's output. `withPlatformNewlines` inside `emitGlobalInto` wraps whatever `write` is
 * installed at call time, so it translates into this buffer and the bytes never leave.
 */
function swallowStdout(fn) {
  return withSwallowed([process.stdout], fn);
}

/**
 * The loop `globalEmitProblems`/`claudeBobEmitProblems` each wrote out: render one item into
 * its own fresh temp dir with stdout swallowed, then `checkBuild` the result — a build
 * failure and a check finding both prefixed with the SAME per-cell label. `makeCell(tmp,
 * item)` returns `{ label, dir, run, vendored }`; `vendored` is passed straight through to
 * `checkBuild`, which defaults it exactly as an omitted third argument always did.
 */
function emitProblemsOver(items, makeCell) {
  const problems = [];
  for (const item of items) {
    withTempDir((tmp) => {
      const { label, dir, run, vendored } = makeCell(tmp, item);
      try {
        swallowStdout(run);
      } catch (e) {
        if (e && e.exitCode !== undefined) {
          problems.push(`[${label}] build failed`);
          return;
        }
        throw e;
      }
      problems.push(...checkBuild(label, dir, vendored));
    });
  }
  return problems;
}

/**
 * Validate the opencode-global emit, in BOTH
 * footprints.
 *
 * The RECOMMENDED install, and otherwise a doctor blind spot: the files build and ./Harness
 * were checked and the global layout never was. The two footprints produce genuinely
 * different AGENT.md bodies — lean swaps the inlined laws for a digest plus a pointer and
 * ships a standalone laws file the full emit does not write — so checking one leaves the
 * other's links and tokens unvalidated, and lean being the default made that the shape most
 * installs actually run.
 */
export function globalEmitProblems(themeName) {
  return emitProblemsOver(['lean', 'full'], (tmp, footprint) => {
    const cfgDir = path.join(tmp, 'cfg');
    return {
      label: `${themeName} global/${footprint}`,
      dir: cfgDir,
      run: () => emitGlobalInto('opencode', {
        theme: themeName, out: path.join(tmp, 'bundle'), cfgDir, footprint,
      }),
    };
  });
}

/**
 * Validate the claude/bob/openclaude PER-REPO
 * emits, which were never checked before.
 *
 * That is exactly why the CLAUDE.md/AGENTS.md skill-table dead links shipped unnoticed: the
 * emits that render straight into a repo were outside doctor's sweep. Scanned with
 * `validateIsVendored` rather than `isVendoredPath`, because the native per-repo layer nests
 * skills one level deeper than a bundle does.
 */
export function claudeBobEmitProblems(themeName) {
  return emitProblemsOver(CLAUDE_STYLE, (tmp, label) => {
    const root = path.join(tmp, 'root');
    return {
      label: `${themeName} ${label}`,
      dir: root,
      run: () => emitProjectInto(label, {
        // `seed: false`: a sandbox emit must not seed the git root its temp dir may sit in.
        theme: themeName, out: path.join(root, 'bundle'), root, seed: false,
      }),
      vendored: validateIsVendored,
    };
  });
}

/**
 * THE RENDER ROWS of the in-memory sweep: one per `renderAll` call the full sweep's emits make,
 * with that call's options, so a theme rendered here meets the same text it would on disk.
 * `check` and `label` are the full sweep's, so a red lands in the same group under the same name.
 * Each row names the call it copies; change both together.
 * - `build`: the `files` bundle `driverMain(['--theme', t, '--out', out])` writes —
 *   `bundle.mjs` `build`, at `args.mjs`'s default footprint `lean`, `nativeCatalog: false`.
 * - `global`: `emitOpencodeGlobalRender` (`emit-opencode.mjs`), both footprints. Its `sharedRoot`
 *   is `sharedRootFor` of a temp dir, never canonical, so `renderedSharedRoot()`.
 * - `claude_bob`: `emitClaudeRender` (`emit-claude.mjs`) at project scope, footprint `full` (the
 *   `emitProjectInto` default). `lawsPrefix` is the layer's folder unless the carrier sits in the
 *   layer (OpenClaude); Antigravity's prose keeps `.agents/` though its carrier is in the layer.
 * Only the bundle row checks links: see `checkRendered`.
 */
export function renderRows() {
  const sharedRoot = renderedSharedRoot();
  return [
    { check: 'build', label: '', links: true, opts: { footprint: 'lean', nativeCatalog: false } },
    ...['lean', 'full'].map((footprint) => ({
      check: 'global', label: ` global/${footprint}`, links: false,
      opts: { footprint, nativeCatalog: hostCatalogsNatively('opencode'), sharedRoot, pluginHost: 'opencode', host: 'opencode' },
    })),
    ...CLAUDE_STYLE.map((host) => {
      const { projectMarker, carrierInLayer } = HOSTS.find((h) => h.host === host);
      return {
        check: 'claude_bob', label: ` ${host}`, links: false,
        opts: {
          footprint: 'full', lawsPrefix: host === 'antigravity' || !carrierInLayer ? `${projectMarker}/` : '',
          nativeCatalog: hostCatalogsNatively(host), pluginHost: host === 'claude' ? 'claude' : '', host,
        },
      };
    }),
  ];
}

/**
 * One theme of the sweep IN MEMORY (P3): every render row through `checkRendered`, no file
 * written. `files` is the bundle file set of a theme the sweep emitted to disk. A refused theme
 * is `[<theme>] build failed`, as on the full path. Returns `{ check, problems }` per group.
 */
export function inMemoryThemeProblems(themeName, files, cfg = makeCfg()) {
  const groups = new Map();
  for (const row of renderRows()) {
    const label = `${themeName}${row.label}`;
    let items;
    try {
      ({ items } = swallowStdout(() => renderAll(cfg, themeName, row.opts)));
    } catch (e) {
      if (e && e.exitCode !== undefined) {
        groups.set(row.check, [...(groups.get(row.check) ?? []), `[${label}] build failed`]);
        continue;
      }
      throw e;
    }
    const probs = checkRendered(label, items, { src: cfg.src, files: row.links ? files : null });
    groups.set(row.check, [...(groups.get(row.check) ?? []), ...probs]);
  }
  return groups;
}

/**
 * Run every check; return `[themes, problems]`.
 *
 * There is no `on_progress` parameter: nothing in this tree can supply one.
 * `groups` is the structured
 * `{check, label, problems}` view the Doctor page renders, and `js/web/api.mjs`'s `apiDoctor`
 * passes an array. `cmdDoctor` passes nothing and gets the flat list, so the return contract
 * is the same either way.
 *
 * THE PER-THEME BUILD IS THE DRIVER, IN-PROCESS: `driverMain`, the only route the
 * `child_process` allow-list leaves. A working directory does not travel in-process and does not have
 * to: `--out` is an absolute path, which is the one input `resolveOut` would have read the
 * working directory for.
 */
export function doctorCollect({
  theme = null, allThemes = false, bundle = null, noBundle = false, groups = null,
  probe = false, probed = null, extraProbeProblems = [], onTheme = null,
} = {}) {
  const available = themeFiles().map(stemOf);
  if (!available.length) return [[], ['[doctor] no themes found']];

  // The label is the one place each check is NAMED, and a caller can
  // pass an array to collect them. `/api/doctor` renders one card per entry, which is the
  // only reason the structured view exists; `cmdDoctor` passes nothing and gets the flat
  // list, so the return contract is unchanged either way.
  const ran = (check, label, probs) => {
    if (groups !== null) groups.push({ check, label, problems: sortedProblems(probs) });
    return probs;
  };

  // Only probe the deployed install when we actually need it (no theme / not --all).
  const detected = (theme || allThemes) ? null : (installedDefaults().theme ?? null);
  const themes = themesToCheck(theme, allThemes, detected, available);
  // Sampled HERE, before the emit loop below — every emit rewrites the hook shim, so a check
  // placed after them could only ever observe the freshly repaired file and would be dead
  // code that always reports clean. Reported in its usual slot further down.
  const shimProbs = shimProblems();
  // `--probe` (js/inspect/checks-probe.mjs) runs the installed gates THROUGH the shim, so it is
  // sampled here for the same reason: after the emits it could only meet a repaired shim.
  // `probed` collects the gates that behaved, for `cmdDoctor`'s summary line.
  const probeRun = probe ? gateProbe() : null;
  if (probeRun && probed) probed.push(...probeRun.probed);
  let problems = [];
  // P3: the first theme is emitted to disk on every shape; each later one is rendered in memory
  // (`inMemoryThemeProblems`), its links read against the bundle file set the emitted theme left.
  // Until one theme has built, there is no file set, so a failed first build hands the full path on.
  let files = null;
  withTempDir((tmp) => {
    for (const [i, themeName] of themes.entries()) {
      // A sweep of several themes takes a while, even in memory; the caller may say where it is.
      if (onTheme && themes.length > 1) onTheme(i + 1, themes.length, themeName);
      if (files) {
        const groupsOf = inMemoryThemeProblems(themeName, files);
        problems = problems.concat(ran('build', `Build scan (${themeName})`, groupsOf.get('build') ?? []));
        problems = problems.concat(ran('global', `Global install (${themeName})`, groupsOf.get('global') ?? []));
        problems = problems.concat(ran('claude_bob',
          `Claude/Bob/OpenClaude per-repo emit (${themeName})`, groupsOf.get('claude_bob') ?? []));
        continue;
      }
      const out = path.join(tmp, themeName);
      // capture_output=True: BOTH streams, unlike the emits below, which redirect stdout
      // only. A failing build's stderr is not doctor's output either — the return code is.
      const rc = captureBoth(() => driverMain(['--theme', themeName, '--out', out]));
      if (rc !== 0) {
        problems = problems.concat(ran('build', `Build scan (${themeName})`,
          [`[${themeName}] build failed`]));
        continue;
      }
      problems = problems.concat(ran('build', `Build scan (${themeName})`,
        checkBuild(themeName, out)));
      files = fileSetOf(out);
      problems = problems.concat(ran('global', `Global install (${themeName})`,
        globalEmitProblems(themeName)));
      problems = problems.concat(ran('claude_bob',
        `Claude/Bob/OpenClaude per-repo emit (${themeName})`, claudeBobEmitProblems(themeName)));
    }
  });
  problems = problems.concat(ran('parity', 'Theme parity', themeParityProblems()));
  problems = problems.concat(ran('colors', 'Colour themes', colorThemeProblems()));
  problems = problems.concat(ran('authoring', 'Authoring gates', authoringProblems()));
  problems = problems.concat(ran('loops', 'Loop catalogue', loopProblems()));
  problems = problems.concat(ran('factories', 'Factory catalogue', factoryProblems()));
  // Every profile, Shipped and Personal, through the loader `setup --profile` uses, and every
  // Personal file a Shipped name shadows (install profiles, D10, D36).
  problems = problems.concat(ran('profiles', 'Install profiles', profileSetProblems()));
  problems = problems.concat(ran('shim', 'Hook shim', shimProbs));
  // Windows: a Claude install's hooks emitted for Git Bash on a machine that no longer has it
  // misbehave under PowerShell — context/learn fail open, and the two gates fail CLOSED
  // instead (`onFailure: "block"`). The reverse direction is a note.
  problems = problems.concat(ran('hook_shell', 'Hook shell', hookShellProblems()));
  // Antigravity runs a hook that cannot start as if it said nothing, so a gone shim or node in an
  // installed `hooks.json` leaves its gate denying every call (or, on an older install, passing
  // every one). A stat of the baked paths: the CLI may not spawn.
  problems = problems.concat(ran('agy_hook_paths', 'Antigravity hook paths', antigravityHookPathProblems()));
  if (probeRun) {
    problems = problems.concat(ran('probe', 'Gate probe', [...probeRun.problems, ...extraProbeProblems]));
  }
  // A machine check like the shim's: OPENCODE_CONFIG_DIR adds a dir, it does not replace one.
  const shadow = opencodeShadowedInstall();
  problems = problems.concat(ran('opencode_dirs', 'OpenCode config dirs', shadow
    ? [`[opencode] ${shadow} holds a Geneseed install beside $OPENCODE_CONFIG_DIR's, and OpenCode `
      + 'loads both (every plugin runs twice) — uninstall the one you no longer use'] : []));
  // Host-compat I1: OpenClaude's project carrier is additive, not exclusive — there is no
  // clean exclusion, so unlike `opencode_dirs` above (an accident of an env var) this is a
  // NOTE, not a problem: a repo that deliberately runs claude/bob AND openclaude is a legal
  // configuration its owner chose, and doctor must not fail a legal configuration.
  problems = problems.concat(ran('openclaude_dual', 'OpenClaude dual harness',
    openclaudeDualHarnessNotes()));
  problems = problems.concat(ran('shared_paths', 'Rendered shared paths', renderedPathNotes()));
  problems = problems.concat(ran('providers', 'Workflow provider', providerNotes()));
  problems = problems.concat(ran('tier_env', 'Model tier aliases', tierEnvNotes()));
  const learning = learnInstalls();
  problems = problems.concat(ran('learn', 'Memory learning',
    [`${NOTE}learn: ${learnState(process.env, learning, readLearnLast())}`, ...learnCommandNotes(learning)]));
  // The user's own rules against their budgets: notes, never problems (js/inspect/checks-rules.mjs).
  problems = problems.concat(ran('user_rules', 'User rules budget', userRulesNotes()));
  problems = problems.concat(ran('map', 'Module map', moduleMapProblems()));
  problems = problems.concat(ran('host_matrix', 'Host tables', hostMatrixProblems()));
  problems = problems.concat(ran('host_claims', 'Host claims',
    [...bobBlockProblems(), ...strayClaimProblems(), ...localNoteProblems()]));
  problems = problems.concat(ran('scorecard', 'Scorecard floor', scorecardProblems()));
  // There is no `cli` check: the table is the OWNED document (`js/cli-table.json`), so
  // there is no generator to fall behind and no second file to hash. What gates it is
  // `tests/unit/cli_table.test.mjs`, which holds the owned table against the two entry points
  // that dispatch from it.
  if (!noBundle) {
    // `resolvePath` expands and resolves — the default is deliberately NOT resolved, because
    // the resolved spelling is what the messages print.
    const b = bundle ? resolvePath(bundle) : path.join(ROOT, 'Harness');
    problems = problems.concat(ran('bundle', 'Committed bundle drift', renderedProblems(b)));
  }
  return [themes, sortedUnique(problems)];
}

/** `run(..., capture_output=True)` — both streams into the void, the return code out. */
function captureBoth(fn) {
  return withSwallowed([process.stdout, process.stderr], fn);
}

/**
 * The CLI face.
 *
 * With `--theme`, one theme. With none it scopes to the INSTALLED theme, so a one-theme
 * install is not buried under the same issue repeated across every theme; `--all` is the full
 * maintainer sweep. The cross-theme parity check runs in every mode.
 */
/** Doctor's tip under a dead link: the absolute `upgrade` command (`upgradeCommand`'s one home). */
export function deadLinkTip() {
  return '  tip: dead links to skills mean your source is incomplete — run '
    + `${upgradeCommand()} (or re-sync src/), then re-check.\n`;
}

export function cmdDoctor(args) {
  // `--probe` alone is asynchronous: the OpenCode guard is probed by importing the installed
  // plugin (`guardProbe`), and `import()` has no synchronous form. Every other path stays
  // synchronous, because `validate` and `setup` call this and read its number directly.
  if (args.probe) return guardProbe().then((guard) => doctorReport(args, guard));
  return doctorReport(args, null);
}

function doctorReport(args, guard) {
  const probed = guard ? [...guard.probed] : [];
  const [themes, collected] = doctorCollect({
    theme: args.theme, allThemes: Boolean(args.all), bundle: args.bundle,
    noBundle: Boolean(args.noBundle), probe: Boolean(args.probe), probed,
    extraProbeProblems: guard ? guard.problems : [],
    // stderr, so the verdict on stdout is the bytes it was; `--all` took ~2 min 40 s in silence.
    onTheme: (n, total, name) => printErr(`[doctor] theme ${n}/${total}: ${name}\n`),
  });
  if (!themes.length) {
    printOut(`${collected.length ? collected[0] : '[doctor] no themes found'}\n`);
    return 1;
  }
  // ⚠ NOTES ARE PRINTED AND NOT COUNTED. Two producers: the pack-off citation report in
  // `constitutionProblems` (a build that leaves body prose citing a pack it did not render),
  // and `openclaudeDualHarnessRoots` above (a repo deliberately running claude/bob AND
  // openclaude). Both describe a state the install's owner chose — silence is how prose and
  // boundary drift apart unnoticed, or how a dual-harness repo stays a surprise, but a
  // non-zero exit for either would be doctor failing a legal configuration. Nothing in the
  // recorded CLI corpus produces either — the checkout's own `harness.config.json` names no
  // packs, and it carries no dual-harness install — so the byte-compared output is unmoved.
  const notes = collected.filter(isDoctorNote);
  const problems = collected.filter((p) => !isDoctorNote(p));
  const scoped = !args.theme && !args.all && themes.length === 1;
  const note = scoped
    ? `  (scoped to installed theme '${themes[0]}'; run with --all to sweep every theme)` : '';
  for (const n of notes) printOut(`${n}\n`);
  // The probe's line on success, and the limit it cannot see past, said every time.
  if (args.probe) {
    printOut(`[probe] ${probed.length} gate(s) refused a destructive call and let a safe one `
      + `through${probed.length ? `: ${probed.join(', ')}` : ''} — under this terminal's `
      + 'environment, not the host app\'s\n');
  }
  if (problems.length) {
    printOut(`[doctor] ${problems.length} problem(s) across ${themes.length} theme(s):\n`);
    for (const p of problems) printOut(`  - ${p}\n`);
    if (problems.some((p) => p.includes('dead link'))) {
      printOut(deadLinkTip());
    }
    if (problems.some((p) => p.startsWith('[themes]') && p.includes('missing key'))) {
      // ⚠ THE TIP USED TO NAME `./geneseed build --sync-themes`, AND THAT COMMAND ERRORS.
      // It was argued here on the premise that "`build` forwards its extra arguments to the
      // generator" — which is not true of `cmdBuild`
      // (`js/build/generate.mjs`), which forwards `--theme` and nothing else. So the front door
      // answered `unrecognized arguments: --sync-themes` to anyone who followed doctor's own
      // advice, for as long as the premise went unchecked. The flag belongs to the GENERATOR,
      // whose binary is `geneseed-build` — which is what `README.md` and the install guide have said
      // all along. A hint is a command; if it is not runnable it is decoration.
      printOut('  tip: a theme is missing a key another theme defines — run '
        + '`geneseed-build --sync-themes` to fill it from _TEMPLATE.json, '
        + 'then restyle the added key(s) and re-check.\n');
    }
    if (note) printOut(`${note}\n`);
    return 1;
  }
  printOut('[doctor] ok — ' + `${themes.length} theme(s) clean: no unresolved tokens, no dead `
    + 'links, nothing escapes the bundle; themes in parity; specs carry purpose '
    + 'lines; rendered bundle in sync\n');
  if (note) printOut(`${note}\n`);
  return 0;
}

