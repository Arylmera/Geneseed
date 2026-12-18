/**
 * `harness status` and `harness version`, and the parts of four other modules those two
 * reach.
 *
 * The panel consumes only a fraction of what the modules it calls compute:
 *
 *   * `tuiInventory` returns every agent and skill with its purpose, rendered body, source
 *     path and lifecycle badge, and every law with its title, body and governance class.
 *     The panel reads three `length`s off it, and `inventoryCounts` is that counting half.
 *   * `installedDefaults` detects theme, emit, posture, mode and footprint. The panel
 *     prints theme and emit, and `status/posture-and-mode-in-the-carrier-change-nothing` is
 *     the cell that says the omission is invisible rather than assuming it.
 *   * `footprintOfDir` is reached from here though the panel does not consume its return
 *     value: an unrecognised marker makes it WARN on stderr, and stderr is a compared
 *     column. Pruning by what the caller consumes would drop a function whose whole
 *     contribution is a side effect.
 *   * `factCount` counts the memory facts; `frontmatter` stays where it is.
 *
 * `themeOfDir`, `footprintOfDir`, `installedDefaults`, `manifestIsClaude` and the configured
 * defaults live in `js/hosts/installs.mjs`, shared with `diff` and `rebuild-all`.
 *
 * WHAT NO CELL CAN REACH, and where it is gated instead. ROOT is not redirectable across a
 * process boundary, so three things here are unreachable from any cell: `versionVerdict`'s
 * "in sync" (needs a marker holding a fingerprint no cell can know), `accentFor`'s cyan
 * fallback (an unknown theme is refused upstream by `effectiveTheme`), and the whole ANSI
 * half of `statusLines` (`colorEnabled` reads `process.stdout.isTTY`, and every harness
 * captures stdout through a pipe). All three are PURE FUNCTIONS of their arguments:
 * `tests/unit/lifecycle.test.mjs` calls `versionVerdict` and both halves of `statusLines`
 * directly, and nothing pins `accentFor`'s fallback.
 *
 * `manifestIsClaude` is only reached for a candidate with no known host, and the only such
 * candidate is `cwd/"Harness"`, which is inside the sandbox. No cell seeds a manifest
 * without an emit marker, so it is gated only by the direct calls in
 * `tests/unit/claude.test.mjs`, and that is a gap rather than a wall.
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_CONTEXT_WINDOW, DEFAULT_LEARN, GATE_SWITCHES, THEMES, ROOT, loadKits, makeCfg, upgradeCommand,
} from '../build/source.mjs';
import { tuiInventory } from './inventory.mjs';
import { sourceGeneration } from '../build/render.mjs';
import { readVersion, sourceFingerprint } from '../build/version.mjs';
import {
  claudeConfigDir, bobConfigDir, openclaudeConfigDir, antigravityConfigDir, opencodeConfigDir, opencodeShadowedInstall,
  isHostGlobalDir, resolvePath, resolveMemoryDir, sovereignBypass, CLAUDE_STYLE, HOSTS,
} from '../hosts/hosts.mjs';
// The install DETECTORS live in `js/hosts/installs.mjs` — `diff` renders its expected copy in
// the deployed theme and footprint, and `rebuild-all` re-emits in the deployed everything, so
// three verbs read them.
import {
  claudeCfg, claudeReadManifest, defaultTheme, hookShellProblems, installedDefaults, installState, installTargets,
  installsReferencingShim, learnOfDir, openclaudeDualHarnessRoots, themeOfDir, readJsonMaybe, readMaybe,
} from '../hosts/installs.mjs';
import { installProfile, rebuildCommand } from '../build/generate.mjs';
import { providerWarning } from '../maintain/kit-migration.mjs';
import { isDoctorNote } from './scan.mjs';
import { pendingDrafts, sessionStartSize } from '../hosts/hooks-context.mjs';
import { factCount, learnState, readLearnLast } from '../hosts/memory-files.mjs';
import { lastStoreReport } from '../hosts/store-watch.mjs';
import { hookShimPath, shimDead } from '../hosts/shim.mjs';
import { GATE_CLASSES, gateClass, ledgerEntries, ruleName, zeroClasses } from './gates.mjs';
import { printErr, printOut } from '../lib/fs.mjs';
import { hostGlobalInstalls as globalInstalls } from '../hosts/excludes.mjs';
import { readDefaultInstall, sharedPaths } from '../lib/machine-dir.mjs';
import { normcase } from '../lib/paths.mjs';
import { renamedFilesIn } from '../build/stubs.mjs';
import { codePointLength, padEndToWidth } from '../lib/text.mjs';

// ---- version ---------------------------------------------------------------------------

export function versionVerdict(installed, current) {
  if (installed === null || installed === undefined) {
    return 'no Geneseed install detected to compare';
  }
  if (installed === current) return 'in sync with this source';
  return `installed build differs from the current source — run ${upgradeCommand()} to apply it`;
}

export function cmdVersion(args) {
  const cfg = makeCfg();
  const current = sourceFingerprint(cfg);
  // `Path(args.target).expanduser().resolve()` — `resolvePath` already expands, so the tilde
  // is handled once rather than twice.
  let target = args.target ? resolvePath(args.target) : null;
  // No `--target`: the global install the user picked as the default leads, as it leads
  // `status`'s version row (`statusData`), so the two verbs name the same install.
  if (!target) {
    const picked = pickedInstall();
    if (picked && picked[1] === 'global' && readVersion(picked[2]) !== null) target = picked[2];
  }
  target ??= opencodeConfigDir();
  let installed = readVersion(target);
  if (installed === null) {
    // A claude/bob/openclaude-only machine must not report "no install detected". The bundle
    // candidates are cwd-relative only: a ROOT-relative one would sit outside the sandbox.
    for (const base of [claudeConfigDir(), bobConfigDir(), openclaudeConfigDir(), antigravityConfigDir(),
      path.join(process.cwd(), 'Harness'), process.cwd()]) {
      const v = readVersion(base);
      if (v) { installed = v; target = base; break; }
    }
  }
  // The walk above already finds a Claude-only machine's install; with several, it shows the
  // first, and says so rather than letting the reader take it for the only one.
  if (!args.target) {
    const globals = globalInstalls((_h, d) => readVersion(d) !== null);
    if (globals.length > 1) {
      printErr(`[version] ${globals.length} global installs found; showing ${target}. `
        + 'Pass --target for another.\n');
    }
  }
  printOut(`[version] source:    ${current}   (${ROOT})\n`);
  printOut(`[version] installed: ${installed || '(none found)'}`
    + (installed ? `   (${target})` : '') + '\n');
  printOut(`[version] ${versionVerdict(installed, current)}\n`);
  return 0;
}

// ---- what the panel counts ---------------------------------------------------------------

/**
 * `tuiInventory`, reduced to the three counts `statusData` reads off it.
 *
 * THREE `length`s OFF THE REAL WALK, so there are not two classifiers: the catalog consumes
 * exactly the fields the count throws away. `tuiInventory` in `js/inspect/inventory.mjs` is
 * the one walk, and the eleven `status` cells and the catalog cells gate the same classifier
 * from opposite ends.
 */
export function inventoryCounts(themeName, doctrines = null, cfg = makeCfg()) {
  // Counted once per source generation (render.mjs says how the stamp sees an edit), because the
  // console's `/api/setup` asks after every page load. The key is every other input of the count;
  // `harness.config.json` is rendered from and sits outside the stamp.
  const generation = sourceGeneration(cfg);
  generation.counts ??= new Map();
  const key = JSON.stringify([themeName, doctrines, readMaybe(cfg.config)]);
  const known = generation.counts.get(key);
  if (known) return known;
  const inv = tuiInventory(themeName, doctrines, [], cfg);
  const on = inv.doctrines.filter((p) => p.active);
  const counts = {
    agents: inv.agents.length,
    skills: inv.skills.length,
    laws: inv.laws.length,
    ontology: inv.ontology.length,
    // ⚠ THREE NUMBERS AND NOT ONE, because a pack-off install is a real configuration and
    // "23 rules" would be a lie in it. `packs`/`packsTotal` is the fraction the console and
    // the panel both print; `doctrineRules` counts only the ACTIVE packs' rules — what this
    // install is actually bound by, not what its bundle happens to carry. The catalogue is
    // always whole (every pack file ships), so the total is recoverable from `tuiInventory`
    // by anything that needs it and is not duplicated here.
    packs: on.length,
    packsTotal: inv.doctrines.length,
    doctrineRules: on.reduce((n, p) => n + p.rules.length, 0),
  };
  generation.counts.set(key, counts);
  return counts;
}

/**
 * The themed `anamnesis/` stores an older install left behind: a non-empty one in a host config
 * dir, `./Harness` or the machine dir. No resolver reads one any more (M1), so its facts are
 * invisible until copied into `memory/`. Never looks at cwd itself: Terra's `Anamnesis/` vault
 * is not a store.
 */
export function anamnesisLeftovers(dirs) {
  return dirs.map((d) => path.join(d, 'anamnesis')).filter((p) => {
    try { return readdirSync(p).length > 0; } catch { return false; }
  });
}

/** The ACCENT a theme declares, default cyan. */
export function accentFor(theme) {
  const doc = readJsonMaybe(path.join(THEMES, `${theme}.json`));
  if (!doc || typeof doc !== 'object') return 'cyan';
  return doc.ACCENT ?? 'cyan';
}

// ---- the panel ----------------------------------------------------------------------------

/**
 * The gates, as seen from THIS cwd across every install on the machine.
 *
 * Two facts the panel could not show before. `standing_down` names each install whose
 * `excludes.json` silences all three gates for the current directory — a bypass that until
 * now had no visible surface anywhere, so a user could not tell an armed gate from one they
 * had switched off months ago. `asks` counts the gate ledger (`notebook/gates.jsonl`, written
 * by `js/hosts/hooks-gate.mjs` on every ask) by rule; it is the only evidence of whether the gates
 * do anything, and the input to the decision of whether to build more of them. Unreadable
 * ledgers and malformed lines are skipped, not reported: this is a display read.
 *
 * `classes` splits the same records by what happened (`./gates.mjs`): asked the user, sent the
 * agent back, blocked, ended the turn unproven. `asks` and `total` keep their old meaning —
 * every record but the advisory — so a `--json` reader keeps its numbers; the row reads
 * `classes`, because "781 asks" of which 670 asked nobody was the defect. `asked` is the
 * by-rule count of the `asked` class alone. A Bob global's records are classed as Bob's.
 * `by_class` is every rule's count per class and `class_labels` the words for each class, for
 * the console's Laws page; the labels come from `GATE_CLASSES`, their one home.
 */
export function gateSummary(cfgDirs, platform = process.platform) {
  const isGlobal = (host, c) => { try { return isHostGlobalDir(host, c); } catch { return false; } };
  const standingDown = [];
  const asks = {};
  const asked = {};
  const classes = zeroClasses();
  const byClass = {};
  let total = 0;
  for (const cfg of cfgDirs) {
    if (sovereignBypass(cfg)) standingDown.push(String(cfg));
    const host = isGlobal('bob', cfg) ? 'bob' : null;
    for (const entry of ledgerEntries(cfg)) {
      const cls = gateClass(entry, host);
      if (cls === null) continue;
      const rule = typeof entry.rule === 'string' ? entry.rule : 'unknown';
      asks[rule] = (asks[rule] || 0) + 1;
      if (cls === 'asked') asked[rule] = (asked[rule] || 0) + 1;
      (byClass[rule] ??= zeroClasses())[cls] += 1;
      classes[cls] += 1;
      total += 1;
    }
  }
  // `dead` is the machine shim's missing targets: every gate below is armed on paper and never
  // runs, so it outranks `armed` in the row. A shim that exists but names a moved checkout
  // (`shimDead`) and a shim that is simply GONE while a live install still names it
  // (`installsReferencingShim` — `onFailure: "block"` makes a dead gate block instead of
  // silently passing, so a missing shim is no longer a quiet failure) are the same row here:
  // both mean "every hook of every install naming this shim cannot run".
  // `fail_open`: Claude installs whose bash-form hooks now run under PowerShell, where a gate
  // fails open. Only present when non-empty, so every recorded `--json` panel keeps its shape.
  // Only the dirs it was handed, and only those that are a host's global (`isHostGlobalDir`,
  // which throws when a host's `configDir()` cannot resolve — read here as "not that host's");
  // `platform` is injectable so a test on Linux still exercises the win32 branch.
  const claude = cfgDirs.filter((c) => isGlobal('claude', c)).map((c) => ['claude', 'global', c]);
  const failOpen = hookShellProblems(claude, platform).filter((p) => !isDoctorNote(p));
  // Same `cfgDirs`, widened to every Claude-STYLE host (`CLAUDE_STYLE`: claude, bob,
  // openclaude — all three share this one machine-wide shim), for `installsReferencingShim`.
  const styleTargets = cfgDirs.flatMap((c) => CLAUDE_STYLE
    .filter((host) => isGlobal(host, c))
    .map((host) => [host, 'global', c]));
  const shimPath = hookShimPath();
  const dead = shimDead();
  const missing = !dead.length && !existsSync(shimPath)
    && installsReferencingShim(shimPath, styleTargets).length ? [shimPath] : dead;
  return {
    standing_down: standingDown, asks, asked, classes, total, dead: missing,
    by_class: byClass, class_labels: Object.fromEntries(GATE_CLASSES),
    ...(failOpen.length ? { fail_open: failOpen } : {}),
  };
}

/**
 * Spec R6: the member files of every kit NOT on in this install that are still on disk — the ones
 * `pruneOwned` kept because their owner edited them — as `{ kit: [rel, ...] }`, or `null` when
 * there are none. No new state: the kit manifests say which rels a member owns (`skills/<m>.md`,
 * `skills/<m>/...`, `agents/<m>.md`), the install's layer dir says where to look.
 */
export function keptKitFiles(host, scope, root, active) {
  const marker = HOSTS.find((h) => h.host === host)?.projectMarker;
  const dir = scope === 'global' || !marker ? root : path.join(root, marker);
  const walk = (rel) => {
    const abs = path.join(dir, rel);
    let entries;
    try { entries = readdirSync(abs, { withFileTypes: true }); } catch { return []; }
    return entries.flatMap((e) => (e.isDirectory() ? walk(`${rel}/${e.name}`)
      : e.isFile() ? [`${rel}/${e.name}`] : []));
  };
  const kept = {};
  let kits;
  try { kits = loadKits(); } catch (e) {
    process.stderr.write(`warning: kit rows skipped — ${e.message}\n`);
    return null;
  }
  for (const [kit, m] of kits) {
    if (active.includes(kit)) continue;
    const rels = [
      ...(m.skills ?? []).flatMap((n) => [`skills/${n}.md`].filter((r) => existsSync(path.join(dir, r)))
        .concat(walk(`skills/${n}`))),
      ...(m.agents ?? []).map((n) => `agents/${n}.md`).filter((r) => existsSync(path.join(dir, r))),
    ].sort();
    if (rels.length) kept[kit] = rels;
  }
  return Object.keys(kept).length ? kept : null;
}

/**
 * The installs present, each with the settings `"env"` objects its hook runs under, for
 * `learnState` (D12). A Claude-shaped hook gets its env from the shell and from the settings
 * files: the host's user settings always, plus the project's two for a project install. Not on
 * the hook path; an unreadable file is simply no env.
 */
export function learnInstalls(targets = installTargets()) {
  const envOf = (file) => readJsonMaybe(file)?.env ?? null;
  const out = [];
  for (const [host, scope, root] of targets) {
    let state;
    try { state = installState(root, host, scope); } catch { continue; }
    if (state !== 'active') continue;
    // Antigravity reads no settings `env` (its hooks run under the shell's), so it takes the env-only path too.
    if (!CLAUDE_STYLE.includes(host) || host === 'bob' || host === 'antigravity') { out.push({ host }); continue; }
    const spec = HOSTS.find((h) => h.host === host);
    const files = [];
    try { files.push(path.join(spec.configDir(), 'settings.json')); } catch { /* no host dir */ }
    if (scope !== 'global') {
      const dir = path.join(root, spec.projectMarker);
      files.push(path.join(dir, 'settings.json'), path.join(dir, 'settings.local.json'));
    }
    // `baked`: the command the learn hook derives from its `--learn-model` (O13), as the emit recorded it — what the
    // hook runs with no `$GENESEED_LLM`. `recorded`: the value that is Geneseed's, that command, or on an install no
    // build has reached since O13 the older `settings_env` record (which the hook only runs while it is in `env`).
    const cfg = claudeCfg(root, scope, host);
    const managed = claudeReadManifest(cfg).managed;
    const baked = typeof managed?.learn_command === 'string' ? managed.learn_command : null;
    const recorded = baked ?? managed?.settings_env?.GENESEED_LLM;
    let learn = null;
    try { learn = learnOfDir(cfg, host); } catch { /* no carrier: the default */ }
    out.push({ host, settingsEnv: files.map(envOf), recorded: typeof recorded === 'string' ? recorded : null, baked, learn });
  }
  return out;
}

/**
 * The `[host, scope, root]` of `targets` the user chose as the default, or null: no pick, or a pick
 * that no longer names an ACTIVE install (removed, disabled, or not seen from here). A stale pick
 * stays on disk and works again if that install comes back.
 *
 * Here and not in `js/web/state.mjs`, whose `defaultView` is the other reader: `status` may not
 * load the web tree. `targets` is scanned only when a pick exists.
 */
export function pickedInstall(targets = null) {
  const want = readDefaultInstall();
  if (want === null) return null;
  const folded = normcase(resolvePath(want.path));
  return (targets ?? installTargets()).find(([host, scope, root]) => {
    try {
      return host === want.host && normcase(resolvePath(root)) === folded
        && installState(root, host, scope) === 'active';
    } catch { return false; }
  }) ?? null;
}

/** The emit name of a `[host, scope]`, the inverse of `EMIT_HOST_SCOPE`. */
export const emitOf = (host, scope) => (scope === 'global' ? `${host}-global` : host);

/** A picked install's own voice. OpenClaude keeps a project's sigil in its data dir alone. */
function pickedTheme([host, scope, root]) {
  return themeOfDir(root, host)
    || (CLAUDE_STYLE.includes(host) ? themeOfDir(claudeCfg(root, scope, host), host) : null);
}

/**
 * A warning when the session-start hook of a GLOBAL Claude-shaped install cuts the user's session
 * files at its budget (review F2), else null. Read through `sessionStartSize`, the payload the hook
 * prints, so the layers the host loads another way (Claude's imports, the Bob and Antigravity rules
 * copy) are already out of it: a cut here is text the session does not get at its start. Project
 * installs are not measured: their payload depends on the repo a session opens. Reads, never writes.
 */
export function sessionBudgetWarning(host, scope, root) {
  if (scope !== 'global' || !CLAUDE_STYLE.includes(host)) return null;
  let size;
  try { size = sessionStartSize(root, host); } catch { return null; }
  if (!size.cut) return null;
  return `WARN: the session start cuts your session files at its ${size.budget}-character budget `
    + '(user-rules.md, PROFILE.md, the memory map or the wiki); the agent reads the rest on demand. '
    + 'Shorten them, or rebuild if your rules changed since the last build';
}

export function statusData() {
  const inst = installedDefaults();
  // The `install` and `theme` lines name the install the console defaults to, when one was chosen.
  // Nothing else does: `agent_md` below is a health row, and a preference must not hide it.
  const picked = pickedInstall();
  const emit = picked ? emitOf(picked[0], picked[1]) : inst.emit;
  const theme = (picked && pickedTheme(picked)) || inst.theme || defaultTheme();
  const mdir = resolveMemoryDir(null);
  // `inst.doctrines` is what the machine's carriers say — `null` when none of them does, which
  // `tuiInventory` reads as every pack, the same resolution `doctrinesForBuild` gives unknown.
  // This is a DISPLAY read: nothing here decides what a build emits.
  const cfg = makeCfg();
  const inv = inventoryCounts(theme, inst.doctrines, cfg);
  let cfgDir = null;
  try { cfgDir = opencodeConfigDir(); } catch { cfgDir = null; }
  const sourceFp = sourceFingerprint(cfg);
  let installedFp = null;
  let verTarget = null;
  const otherCfg = [];
  for (const fn of [claudeConfigDir, bobConfigDir, openclaudeConfigDir, antigravityConfigDir]) {
    try { otherCfg.push(fn()); } catch { /* a missing host dir must not sink status */ }
  }
  const hostDirs = [...(cfgDir ? [cfgDir] : []), ...otherCfg, path.join(process.cwd(), 'Harness')];
  // Same walk as `cmdVersion`'s fallback, and cwd-relative for the same reason — led by the
  // global install the `install` row names, so the `version` row describes that install.
  const lead = picked && picked[1] === 'global' ? [picked[2]] : [];
  for (const base of [...lead, ...hostDirs, process.cwd()]) {
    const v = readVersion(base);
    if (v) { installedFp = v; verTarget = base; break; }
  }
  const scanned = [...hostDirs];
  try { scanned.push(sharedPaths().root); } catch { /* no home dir: no tier to scan */ }
  const leftover = anamnesisLeftovers(scanned);
  const renamed = renamedFilesIn(scanned);
  const agentMd = (inst.emit === 'opencode-global' && cfgDir)
    ? path.join(cfgDir, 'AGENT.md') : null;
  return {
    theme,
    accent: accentFor(theme),
    emit: emit || '—',
    agents: inv.agents,
    skills: inv.skills,
    laws: inv.laws,
    // ⚠ NAMED ONE BY ONE, AND THAT IS THE TRAP THIS FUNCTION SETS TWICE. `inv` is already
    // `inventoryCounts`' reduction, and this literal names its keys again — so a count added
    // to the inventory and not to BOTH places is dropped here in silence, with nothing to
    // fail. There is deliberately no spread: the panel's payload is a stated contract, and
    // `js/web/api.mjs` spreads THIS, so anything reaching that endpoint passes through here.
    ontology: inv.ontology,
    packs: inv.packs,
    packs_total: inv.packsTotal,
    doctrine_rules: inv.doctrineRules,
    memory_dir: mdir ? String(mdir) : null,
    facts: mdir ? factCount(mdir) ?? 0 : 0,
    ...(leftover.length ? { anamnesis_leftover: leftover } : {}),
    ...(renamed.length ? { renamed_files: renamed } : {}),
    source_fp: sourceFp,
    installed_fp: installedFp,
    version_target: verTarget ? String(verTarget) : null,
    version_verdict: versionVerdict(installedFp, sourceFp),
    agent_md: agentMd ? String(agentMd) : null,
    agent_md_present: Boolean(agentMd && existsSync(agentMd)),
    gates: gateSummary([...(cfgDir ? [cfgDir] : []), ...otherCfg]),
    drafts_pending: pendingDrafts(),
    learn: learnState(process.env, learnInstalls(), readLearnLast()),
    store_report: lastStoreReport(),
    opencode_shadow: opencodeShadowedInstall(),
    openclaude_dual_harness: openclaudeDualHarnessRoots(),
    // EVERY install, not just the one `installedDefaults` settles on — and read through the
    // same `installProfile` `rebuild-all` uses, so the settings shown are the ones a rebuild
    // keeps. `rebuild` is the pasteable command an agent edits one flag of. A broken install must not
    // sink the panel, so it is reported rather than thrown. `absent` slots are filtered out
    // here: an absent slot has no settings, so a row of defaults for it reads as an install that
    // does not exist — noise in the panel and misinformation in `--json`.
    installs: installTargets().map(([host, scope, root]) => {
      try {
        const p = installProfile(host, scope, root);
        // Only when something is kept, so `--json` without kits stays the bytes it was.
        const kept = keptKitFiles(host, scope, root, p.kits);
        const rebuild = rebuildCommand(p.argv);
        const warn = providerWarning({ host, scope, root, kits: p.kits });
        const budget = sessionBudgetWarning(host, scope, root);
        return { ...p, ...(kept ? { keptKitFiles: kept } : {}), ...(warn ? { providerWarning: warn } : {}),
          ...(budget ? { sessionBudgetWarning: budget } : {}), rebuild };
      } catch (e) {
        return { host, scope, root, state: 'unreadable', error: String(e?.message ?? e) };
      }
    }).filter((p) => p.state !== 'absent'),
  };
}

const ANSI_CODES = {
  red: '31', green: '32', yellow: '33', blue: '34', magenta: '35', cyan: '36', white: '37',
};

/**
 * Whether to colour the panel.
 *
 * `process.stdout.isTTY` is `undefined` rather than `false` off a terminal, so the Boolean
 * is not optional. Because `&&` short-circuits on the first term, NO_COLOR and TERM are
 * never read through a pipe, which is
 * why `golden.cell_env` clearing them is insurance rather than a fix.
 */
function colorEnabled() {
  return Boolean(process.stdout.isTTY) && process.env.NO_COLOR === undefined
    && process.env.TERM !== 'dumb';
}

/**
 * Pure, returns the lines.
 *
 * `_TUI_ASCII` is read from the environment at CALL time, not import time. Same value for a
 * process that runs one verb and exits; spelled this way because a module-level constant in
 * a file the tests import would freeze at whatever the test runner's environment was.
 *
 * `boxed` false is the face off a terminal: the title, the rows and the verdict, with no frame
 * and no padding to the widest row. A long `installs` row made every boxed line ~210 columns,
 * which a pipe, a log or an agent reads as 4–5 kB of spaces.
 */
export function statusLines(d, color = false, boxed = true) {
  const asc = Boolean(process.env.GENESEED_TUI_ASCII);
  const [H, V] = asc ? ['-', '|'] : ['─', '│'];
  const [TL, TR, BL, BR, LT, RT] = asc
    ? ['+', '+', '+', '+', '+', '+'] : ['┌', '┐', '└', '┘', '├', '┤'];
  const DOT = asc ? '-' : '·';
  const badge = asc ? '*' : '◆';
  const emdash = asc ? '-' : '—';

  const up = d.version_verdict.includes('in sync');
  const noneInst = d.installed_fp === null || d.installed_fp === undefined;
  const mark = up ? (asc ? 'OK' : '✓') : (noneInst ? (asc ? '-' : '·') : '!');
  const vcode = up ? '32' : (noneInst ? '2' : '33');

  const rows = [
    ['theme', `${d.theme}  (accent: ${d.accent})`],
    ['install', d.emit],
    ['components', `${d.agents} agents ${DOT} ${d.skills} skills ${DOT} ${d.laws} laws`],
    ['memory', `${d.memory_dir || '(not found)'}  `
      + `(${d.facts} fact${d.facts === 1 ? '' : 's'})`],
    ...(d.renamed_files ? d.renamed_files.map((r) => ['renamed', `${r.file}  ${DOT}  old name still read: it is ${r.now} now; a rebuild renames it`]) : []),
    ...(d.anamnesis_leftover ? [['leftover', `${d.anamnesis_leftover.join(', ')}  ${DOT}  no longer read: copy its facts into memory/`]] : []),
    ['version', `${d.installed_fp || '(none)'}  ${DOT}  source ${d.source_fp}`],
  ];
  // ⚠ A ROW, NOT A WIDER `components` LINE. Touching `components` would move every box's
  // exact bytes; adding a row would too, since the box width
  // is measured over `rows`. So the row is CONDITIONAL on a key some arguments do not carry,
  // exactly as `agent_md` below already is. A caller without the key still
  // gets the box it got before.
  //
  // It carries the two tiers `components` cannot: `components` counts the invariants as
  // `laws`, which is still true, and says nothing about the ontology or the packs.
  if (d.packs_total !== undefined) {
    rows.push(['constitution', `${d.ontology} ontology sections ${DOT} ${d.doctrine_rules} `
      + `doctrine rules in ${d.packs}/${d.packs_total} packs`]);
  }
  if (d.agent_md) {
    // The row is the OpenCode global's health, shown whichever install the `install` row names;
    // under another host's install it says whose AGENT.md it is, so the two rows cannot be read
    // as one install.
    rows.push([d.emit === 'opencode-global' ? 'AGENT.md' : 'opencode AGENT.md',
      `${d.agent_md}  (${d.agent_md_present ? 'present' : 'MISSING'})`]);
  }
  // Conditional for the same recording reason as `constitution` above: the 30 recorded
  // panels carry no `gates` key and must render unchanged.
  if (d.gates) {
    const g = d.gates;
    const armed = g.dead?.length
      ? `DEAD — hook shim points at ${g.dead.join(', ')}; run: geneseed rebuild-all`
      : g.fail_open?.length
      ? `FAIL OPEN — ${g.fail_open.length} Claude install(s) emitted for Git Bash, now absent; `
        + 'run: geneseed rebuild-all'
      : g.standing_down.length
      ? `STANDING DOWN for this cwd (excludes.json in ${g.standing_down.join(', ')})`
      : 'armed';
    // By class (`./gates.mjs`), never one "asks" total: most records ask the user nothing. The
    // rules behind "asked you" are named by principle; `geneseed gates` lists every event. A
    // payload from before the split (no `classes`) counts every record as asked, as it did.
    const cls = g.classes ?? { ...zeroClasses(), asked: g.total };
    const byRule = Object.entries(g.classes ? g.asked ?? {} : g.asks)
      .map(([k, v]) => [ruleName(k), v])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k} ${v}`).join(', ');
    const split = GATE_CLASSES.filter(([k]) => k !== 'unknown' || cls.unknown)
      .map(([k, label]) => `${label} ${cls[k]}${k === 'asked' && byRule ? ` (${byRule})` : ''}`)
      .join(`  ${DOT}  `);
    rows.push(['gates', `${armed}  ${DOT}  ${split}`]);
  }
  // Conditional for the recording reason again; says why no fact is ever distilled on a machine without a model (D12).
  if (d.learn) rows.push(['learn', d.learn]);
  if (d.drafts_pending) {
    rows.push(['drafts', `${d.drafts_pending} in user-rules.draft.md wait${d.drafts_pending === 1 ? 's' : ''} for your decision`]);
  }
  if (d.store_report) {
    rows.push(['changes', `${d.store_report.files.length} rule or memory file(s) changed outside a session's approved writes, `
      + `last on ${String(d.store_report.at).slice(0, 10)}`]);
  }
  // Conditional: null on every machine that has not set `OPENCODE_CONFIG_DIR` over an old install.
  if (d.opencode_shadow) {
    rows.push(['opencode', `ALSO LOADED: a second Geneseed install in ${d.opencode_shadow} (OpenCode `
      + 'reads it beside OPENCODE_CONFIG_DIR, so every plugin runs twice) - uninstall one']);
  }
  // Conditional: empty on every machine without a claude/bob AND openclaude project install
  // sharing one repo. There is no clean exclusion (see `openclaudeDualHarnessRoot`), so this
  // only names the roots where it is happening.
  for (const root of d.openclaude_dual_harness ?? []) {
    rows.push(['openclaude', `ALSO LOADED: ${root} also carries a claude/bob per-repo install — `
      + 'OpenClaude reads its own .openclaude/CLAUDE.md AND that root CLAUDE.md/AGENTS.md '
      + '(every always-on doc doubles) - no clean exclusion, uninstall one']);
  }
  // Conditional for the recording reason again: no recorded panel carries `installs`.
  for (const p of d.installs ?? []) {
    const where = p.scope === 'project' ? `  (${p.root})` : '';
    if (p.state === 'unreadable') {
      rows.push([`${p.host}:${p.scope}`, `unreadable: ${p.error}${where}`]);
      continue;
    }
    const packs = p.doctrines.length ? p.doctrines.join(',') : 'no packs';
    const excl = p.excludeRules?.length ? `excluding ${p.excludeRules.join(',')}` : 'no rules excluded';
    rows.push([`${p.host}:${p.scope}`, [p.state, p.theme, p.footprint, `${p.posture}/${p.mode}/${p.trust}`,
      packs, excl, ...(p.excludeSkills?.length ? [`skills off: ${p.excludeSkills.join(',')}`] : []),
      ...(p.kits?.length ? [`kits: ${p.kits.join(',')}`] : []),
      ...(p.sharedTier ? ['shared tier: on'] : []),
      // Elided at the default, like the shared tier, so a default row prints what it did.
      ...(p.contextWindow && p.contextWindow !== DEFAULT_CONTEXT_WINDOW ? [`context window: ${p.contextWindow}`] : []),
      ...(p.tiers && p.tiers !== 'off' ? [`model tiers: ${p.tiers}`] : []),
      // The learn model, elided at its default (`light`) like the tiers: a default row prints what it did.
      ...(p.learn && p.learn !== DEFAULT_LEARN ? [`learn model: ${p.learn}`] : []),
      // Each elided when armed. The law's text still binds; only its tool-boundary gate is off.
      ...GATE_SWITCHES.filter((g) => p[g.key] === false)
        .map((g) => `${g.marker.toLowerCase()}: off${g.law ? ` (Law ${g.law} text still binds)` : ''}`)]
      .join(` ${DOT} `) + where]);
    if (p.providerWarning) rows.push([`${p.host}:${p.scope}`, `${p.providerWarning}${where}`]);
    if (p.sessionBudgetWarning) rows.push([`${p.host}:${p.scope}`, `${p.sessionBudgetWarning}${where}`]);
    // R6: a member its owner edited outlives its kit; name it, so turning the kit off is visible.
    for (const [kit, rels] of Object.entries(p.keptKitFiles ?? {})) {
      rows.push([`${p.host}:${p.scope}`, `kept from inactive kit ${kit}: ${rels.join(', ')}${where}`]);
    }
  }

  const labelW = Math.max(...rows.map(([k]) => codePointLength(k)));
  const body = rows.map(([k, v]) => `  ${padEndToWidth(k, labelW)}   ${v}`);
  const verdict = `  ${mark} ${d.version_verdict}`;
  const title = ` ${badge} Geneseed ${emdash} status `;
  if (!boxed) return [title.trim(), ...body, verdict];
  const width = Math.max(...body.map(codePointLength), codePointLength(verdict), codePointLength(title) + 2);

  const ac = ANSI_CODES[d.accent] ?? '36';
  const c = (s, code) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);

  const top = color
    ? c(TL + H, ac) + c(title, `${ac};1`) + c(H.repeat(width - codePointLength(title) - 1) + TR, ac)
    : TL + H + title + H.repeat(width - codePointLength(title) - 1) + TR;
  const edge = c(V, ac);
  const lines = [top];
  for (const b of body) lines.push(edge + padEndToWidth(b, width) + edge);
  lines.push(c(LT + H.repeat(width) + RT, ac));
  lines.push(edge + c(padEndToWidth(verdict, width), vcode) + edge);
  lines.push(c(BL + H.repeat(width) + BR, ac));
  return lines;
}

/**
 * And `--json`, the machine face of the same payload. An agent
 * reading the panel had to scrape box-drawing; the object below is what the panel is drawn
 * FROM, so the two cannot disagree.
 */
export function cmdStatus(args) {
  const d = statusData();
  if (args?.json) {
    printOut(`${JSON.stringify(d, null, 2)}\n`);
    return 0;
  }
  // The box only on a terminal; NO_COLOR on a terminal still gets it, so this is not `color`.
  for (const line of statusLines(d, colorEnabled(), Boolean(process.stdout.isTTY))) printOut(`${line}\n`);
  return 0;
}
