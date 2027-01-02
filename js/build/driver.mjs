/**
 * The generator driver — the emit targets (`EMITS`) and the per-host emit orchestration (flag parsing
 * is `args.mjs`).
 * `bin/build-driver.mjs` (`geneseed-build`) is only its entry; this module is what the CLI verbs
 * (`build`, `setup`, `migrate`, `doctor`, `diff`, `validate`, the web console) import. It lived in
 * `bin/` until 2026-09, which made nine `js/` modules import upward from a binary.
 *
 * WHAT THIS FILE ORIGINATES, AND WHY THAT IS THE PHASE'S WHOLE POINT.
 * Every phase since P2d has asked one question at the process boundary: which values does
 * the CHILD resolve, and which does the parent decide and send? P3c's answer for `cfgDir`
 * was "the child must never resolve it — a child that did would render 135 files into the
 * developer's real ~/.config/opencode". P4 inverts that rule rather than repeating it:
 * this file IS the parent now, so the values a child must never resolve are exactly the
 * values this file must originate. `ROOT` and the seven paths under it come from this
 * script's own location, not from an inherited `cfg`.
 *
 * A KEY IS DELIBERATELY ABSENT FROM `cfg`, and its absence is load-bearing.
 * The former Python driver always sent `structure` and `capabilityLinkRe`, because
 * those were module-level names that TESTS MUTATE. This driver has no such module to
 * mutate, so it sends neither;
 * `js/build/render.mjs:215`'s `cfg.structure ?? STRUCTURE` takes its right-hand branch for
 * that reason — a fallback that was dead code until P4, always overridden by the driver
 * that always supplies it. `capabilityLinkRe`'s equivalent fallback in
 * `js/build/emit-common.mjs`'s `stripCapabilityLinks` was P4's other one made live, and the
 * over-engineering cleanup then deleted the override branch outright: nothing had ever
 * supplied one, so there was no longer a `cfg` left to be absent from.
 *
 * THE FOOTPRINT DEFAULT IS THE FLAG'S, NOT THE FUNCTION'S. `--footprint` defaults to
 * `lean`; every `emit_*`/`build` SIGNATURE defaults to `full`. A driver
 * that reproduced the signature default would emit a different harness in every cell while
 * every gate that calls the functions directly stayed green.
 */
import {
  existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync,
  unlinkSync,
} from 'node:fs';
import path from 'node:path';
import { build, phaseLog } from './bundle.mjs';
import { emitClaudeRender } from './emit-claude.mjs';
import { emitOpencodeRender, emitOpencodeGlobalRender } from './emit-opencode.mjs';
import { loadJsonObject, settingsIntegrityCheck } from '../hosts/settings-core.mjs';
import { hookRunnerEntry } from '../hosts/shim.mjs';
import { writeText, writeTextAtomic, withPlatformNewlines, isFile, withWriteRecord } from '../lib/fs.mjs';
import { parseJson, jsonDumpsIndent } from '../lib/json.mjs';
import { relPosix } from '../lib/text.mjs';
// P5c moved these out of this file: `bin/geneseed-cli.mjs` needs the same four resolvers to
// find a global install, and a resolver that decides WHERE a driver writes is the last thing
// that should exist twice.
import {
  GLOBAL_MANIFEST, HOSTS, resolvePath, opencodeConfigDir, claudeConfigDir, bobConfigDir, antigravityConfigDir,
  openclaudeConfigDir, hostCatalogsNatively,
} from '../hosts/hosts.mjs';
import {
  hashesOf, ownedHashes, ownedState, ownedWithin, recordedDenies, recordedEdit, recordedGates, editRecordKeys,
} from '../hosts/owned.mjs';
import { seedProtectedChecks } from '../hosts/geneseed-dir.mjs';

// P5d moved these out of this file for the reason P5c moved the host resolvers: `harness
// status` renders to count, so `bin/geneseed-cli.mjs` needs the same checkout paths and the
// same cfg.
import {
  CONTEXT_WINDOWS, GATE_SWITCHES, ROOT, loadKits, makeCfg,
} from './source.mjs';

// P5f moved these, for the same arithmetic a third time: `harness rebuild-all` reads the
// registry to find every install it must re-emit, and a CLI verb may not reach into a driver
// for a reader. See js/hosts/registry.mjs.
import { registryRecord, registryRoots } from '../hosts/registry.mjs';
import { installedDefaults, kitsOfDir } from '../hosts/installs.mjs';
import { MOVED_INTO_KITS, migrateCouncilKit } from '../maintain/kit-migration.mjs';

// P2. `--sync-themes` crossed into its own module rather than into this file: it is 90 lines
// of textual surgery over committed files with a corpus of its own, and it is the half of the
// maintainer pair that needs nothing this driver is banned from having.
import { syncThemes } from './themes.mjs';
import { configDefaults, die, parseArgs } from './args.mjs';
import { guardTarget, installProfile, preserveRefusal, preserveRefusalText } from './profile.mjs';
import { downgradeOf, downgradeRefusal } from './version.mjs';

export { parseDriverArgs } from './args.mjs';


/**
 * `_build_emit.PRIMARY_AGENT_SRC`. Exported for `diffCollect`'s render memo: a render input
 * `sourceFingerprint` does not hash, so the memo keys on its bytes itself.
 */
export const PRIMARY_AGENT_SRC = path.join(ROOT, 'adapters', 'opencode', 'agents', 'orchestrator.md');

/** `_build_render.resolve_out` — absolute, or relative to the CURRENT WORKING DIRECTORY
 *  (not to ROOT), so the harness renders straight into any repository.
 *
 *  EXPORTED IN P5i because `js/maintain/setup.mjs` became its second caller: `_setup_summary_lines`
 *  names the AGENT.md a bundle emit just wrote, and it names it by the same resolution the
 *  emit used. Copying the one line would be a second owner of the rule that a bare `Harness`
 *  follows the invocation and not the checkout — which is what
 *  `build/the-bundle-follows-cwd-not-the-checkout` exists to gate.
 *
 *  `resolvePath` AND NOT `path.resolve`, and the difference is the whole reason `resolvePath`
 *  exists: the reference ends in `.resolve()`, which canonicalises — 8.3 short names expanded
 *  on Windows, symlinks followed on POSIX, the filesystem's own casing — where `path.resolve`
 *  only normalises `.`/`..`. Nine `resolvePath` call sites had the rule and this one did not.
 *  It is invisible on a machine whose paths are already canonical, which is every machine
 *  this ran on until GitHub's Windows runner handed it a `C:\\Users\\RUNNER~1\\...` and the
 *  two CLIs printed the same directory under two different names — a 70-byte difference in a
 *  line that was once compared BYTE for byte; `tests/unit/resolve_out.test.mjs` pins
 *  it now. The
 *  argument to `resolvePath` is made absolute first so its `expanduser` cannot fire: the
 *  reference does not expand `~` here, and a bare `~` is a legal directory name. */
export function resolveOut(raw) {
  return resolvePath(path.resolve(process.cwd(), raw));
}

/**
 * `_build_global._preamble_exclude` — the `claudeMdExcludes` entry a PROJECT install writes
 * to suppress the GLOBAL preamble of the same host, or null for a host that gets none.
 *
 * Only a `CLAUDE.md` carrier resolves to a value — Bob's `AGENTS.md` gets null. The function
 * branches on `host` to pick between Claude's and OpenClaude's own global config dir, so "one
 * key" no longer describes what resolves the directory; the carrier-name rule still holds.
 *
 * Computed HERE and not in the render child, and that is the inverted boundary rule doing
 * real work rather than being restated. A redirect that stops at a subprocess half-works
 * in silence, and the suite redirects the config dir at a sandbox. The child must
 * therefore never derive it — but this file is the PARENT, so
 * deriving it is exactly this file's job, and `the host emit` receives the answer.
 *
 * POSIX spelling, per the original: `claudeMdExcludes` entries are glob patterns, where a
 * backslash is an escape, so the Windows-native form risks never matching.
 */
function preambleExclude(claudeMd, host) {
  if (path.basename(claudeMd) !== 'CLAUDE.md') return null;
  // OpenClaude inherited `claudeMdExcludes` from Claude Code; its global preamble is its own.
  let globalDir;
  try {
    globalDir = host === 'openclaude' ? openclaudeConfigDir() : claudeConfigDir();
  } catch { return null; }   // no home: no global preamble to exclude, and a prior claim is kept
  return resolvePath(path.join(globalDir, 'CLAUDE.md')).split(path.sep).join('/');
}

/**
 * The skill-listing keys (`CONTEXT_WINDOWS`) the USER-level Claude Code settings file already
 * sets, for a Claude Code PROJECT emit — `[]` for every other emit. Project-local settings
 * outrank `~/.claude/settings.json`, so a project value would silently undercut a global `1m`
 * install or a value the user set there by hand; the project emit leaves those keys to the user
 * level. Resolved here, in the driver, for `preambleExclude`'s reason: the render half must never
 * resolve a config dir. An unreadable file sets nothing.
 */
function userListingKeys(host, scope) {
  if (host !== 'claude' || scope !== 'project') return [];
  let file;
  try { file = path.join(claudeConfigDir(), 'settings.json'); } catch { return []; }
  const { state, data } = loadJsonObject(file);
  if (state !== 'ok') return [];
  const keys = new Set(Object.values(CONTEXT_WINDOWS).flatMap((w) => Object.keys(w)));
  return [...keys].filter((k) => Object.hasOwn(data, k));
}

/**
 * `_build_global._warn_bob_global_over_project` — informational, never auto-removes.
 *
 * No hedge any more (review 2026-12, BOB1): Bob loads the global rules beside the workspace ones
 * with no filename dedup (bob-code 2.2.3 `dist/extension.js`, read not run), so in those repos
 * both preambles DO load. The project stub only tells the model which copy applies.
 */
function warnBobGlobalOverProject() {
  const survivors = projectSurvivors('bob');
  if (!survivors.length) return;
  process.stderr.write(
    `[geneseed] WARN: ${survivors.length} project Bob install(s) already exist — `
    + 'emitting GLOBAL now means Bob loads BOTH preambles in those repos '
    + '(doubled context): a project rules stub cannot stop the global one loading, '
    + "it only says the project's copy applies. Review and remove what you don't want:\n");
  for (const root of survivors) {
    process.stderr.write(`  - ${root}  ->  geneseed uninstall --target "${root}"\n`);
  }
}

/**
 * `_build_render._rel_under` — POSIX path of `out` relative to `root`, or '' when they are
 * the same directory OR when `out` is not under `root` at all.
 *
 * `Path.relative_to` RAISES for a non-descendant; `path.relative` happily walks up with
 * `..`. Reproducing the raise is the whole content of this function: a `..` prefix here
 * would be written into `opencode.json`'s instruction path.
 */
function relUnder(out, root) {
  const rel = relPosix(root, out);
  if (rel === '' || rel === '.') return '';
  if (rel.startsWith('..') || path.isAbsolute(rel)) return '';
  return rel;
}

/**
 * `_build_global._write_manifest_atomic` — temp + rename, so a torn manifest can never make
 * the next emit treat every owned file as the user's own.
 *
 * `writeTextAtomic` (js/lib/fs.mjs: the one atomic writer, with a pid-tagged temp, the Windows
 * rename retry, and the temp removed on failure), not `writeFileSync`: the whole document is CRLF
 * on Windows, as it always was.
 *
 * `jsonDumpsIndent`, not `JSON.stringify`: `json.dumps` defaults to `ensure_ascii=True` and
 * escapes every non-ASCII character, where `JSON.stringify` emits it raw. This was
 * `JSON.stringify` for a whole phase and nothing caught it, because the only manifest being
 * written was the per-repo OpenCode one and its `_comment` is pure ASCII. The
 * `opencode-global` comment contains an em dash, and that is the character that finally
 * made the difference observable — a helper that is wrong everywhere but tellable in only
 * one place.
 */
function writeManifestAtomic(file, data) {
  writeTextAtomic(file, `${jsonDumpsIndent(data)}\n`);
}

/**
 * Write-before-delete: remove only what this layer owned before and no longer produces.
 *
 * Runs AFTER the whole current set is on disk, so a live file is never momentarily absent
 * part-way through an emit. A pre-existing file that was never in the manifest is the
 * user's and is not reachable from here at all.
 *
 * `ownedWithin` filters the stale rels before this ever joins one with `oc` — F3
 * (`docs/specs/2026-10-13-borrowed-hardening.md`): this loop used to `path.join` a manifest
 * rel straight in, with no containment check, so a crafted per-repo manifest entry of
 * `../victim.txt` deleted a file outside the install the moment a re-emit called it stale.
 * `uninstall.mjs`'s owned-file walk already drew this boundary; the prune now goes through it.
 *
 * `oldHashes` (Task 4): a stale rel the user has EDITED is kept rather than deleted — the
 * same "never clobber an edit" rule `claimer` enforces on the write side, applied to the
 * delete side. `'unknown'`/`'unmodified'` fall straight through to the ordinary delete below,
 * which is what keeps a pre-Task-3 manifest (no `hashes` at all) behaving exactly as before.
 *
 * `editRefused` (Task 4, fix round 1): the rels `claimer` already refused to (over)write this
 * SAME emit because the user had edited them. Such a rel drops out of `owned` (never written),
 * which makes it look exactly like `stale` — a rel this build stopped shipping — and without
 * this exclusion `pruneOwned` would independently re-run `ownedState`, see `'modified'` again,
 * and print its OWN "kept your edited... (no longer shipped)" right under `claimer`'s "kept
 * your edited... delete it to get Geneseed's copy back": two warnings about one rel that is in
 * fact still shipped. Excluded from `stale` before anything is checked or printed — silently,
 * because `claimer` already said everything there is to say about it.
 *
 * `force` (`--force`): an edited stale rel is removed too, and named. It was Geneseed's file and
 * Geneseed no longer ships it, which is the leftover the flag exists to clear.
 */
function pruneOwned(oc, oldOwned, owned, oldHashes = {}, editRefused = [], force = false) {
  const now = new Set(owned);
  const alreadyWarned = new Set(editRefused);
  const stale = [...new Set(oldOwned)]
    .filter((r) => !now.has(r) && !alreadyWarned.has(r)).sort();
  const failed = [];
  for (const rel of ownedWithin(oc, stale)) {
    if (ownedState(oc, rel, oldHashes) === 'modified') {
      if (!force) {
        process.stderr.write(`[geneseed] kept your edited ${rel} (no longer shipped)\n`);
        continue;
      }
      process.stderr.write(`[geneseed] --force: removed your edited ${rel} (no longer shipped)\n`);
    }
    const victim = path.join(oc, rel);
    try {
      if (isFile(victim)) {
        unlinkSync(victim);
        // Walk up while the directory is empty: a stale `skills/<n>/references/x.md` empties
        // `references/` and then `<n>/`. It stops at the first non-empty one and never removes
        // `oc` (`victim` is `oc` + a contained rel, so the walk reaches `oc` before any root).
        for (let parent = path.dirname(victim);
          parent !== oc && parent !== path.dirname(parent) && readdirSync(parent).length === 0;
          parent = path.dirname(parent)) rmdirSync(parent);
      }
    } catch (e) {
      // Deliberately divergent and deliberately unreachable in the gates: `str(OSError)`
      // ("[Errno 13] Permission denied: ...") and a Node error message ("EACCES: ...") can
      // never agree, and no cell drives a real filesystem failure through this text.
      failed.push(`${rel} (${e.message})`);
    }
  }
  if (failed.length) {
    process.stderr.write('[geneseed] WARN: could not remove stale owned file(s): '
      + `${failed.join(', ')}\n`);
  }
}

/**
 * The manifest's `kept` key: the rels this emit left to the user where it ships a file of its
 * own (`claim.kept`). Written only when there is one, so a clean install's manifest is unchanged.
 * `keptFilesOf` (js/hosts/installs.mjs) is the reader, for the console.
 */
const keptKey = (kept) => (kept && kept.length ? { kept: [...kept].sort() } : {});

/**
 * The manifest's `kept_hashes` (spec 2026-11-13 §1): for each rel an emit left to the user after
 * an edit, the hash the last emit that WROTE it recorded — the base `diffCollect` needs to tell a
 * kept edit from a diverged one after the rel has left `owned`. Read with `hashesOf`, so a
 * malformed map empties as `hashes` does; written only when non-empty, so a clean manifest is
 * byte-identical (`golden.mjs --idempotent`). Keys sorted, like `hashes`.
 */
const keptHashesOf = (doc) => hashesOf({ hashes: doc && doc.kept_hashes });
const keptHashesKey = (h) => (h && Object.keys(h).length
  ? { kept_hashes: Object.fromEntries(Object.entries(h).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) }
  : {});

/**
 * Whether this PROJECT emit seeds `<git root>/.geneseed/protected-checks.txt`. A real emit does;
 * a sandbox emit must not, because the seed walks UP to the git root and a sandbox under a temp
 * dir that sits inside a repo would write into that repo. In-process sandbox callers
 * (`validate`, `doctor`) pass `seed: false` through `emitProjectInto`; a spawned one (the golden
 * matrix) sets `GENESEED_NO_SEED`, the same env channel `GENESEED_STACK_GLOBAL` uses.
 */
const seeds = (args) => args.seed !== false && !process.env.GENESEED_NO_SEED;

/**
 * The manifest PRE-read all three emit bodies performed inline: does a manifest already
 * exist at `manifestPath`, and if so, what does it parse to. `existed` is what
 * `emitOpencode` alone needs (as `manifestExisted`, threaded into the render job); every
 * caller reads `doc.owned`, and `emitClaudeCore` also reads `doc.managed` — `doc` is `null`
 * on a missing OR a corrupt manifest, so `(doc && doc.owned) || []` covers both the same way
 * the three inline try/catches did.
 */
function readManifest(manifestPath) {
  const existed = existsSync(manifestPath);
  let doc = null;
  if (existed) {
    try { doc = parseJson(readFileSync(manifestPath, 'utf8')); } catch { doc = null; }
  }
  return { existed, doc };
}

/** The "+ primary agent, N command(s)" tail both OpenCode summary lines share. */
function extrasTail(stats) {
  const extras = [...(stats.primary ? ['primary agent'] : []),
    ...(stats.nCommands ? [`${stats.nCommands} command(s)`] : [])];
  return extras.length ? ` + ${extras.join(', ')}` : '';
}

/**
 * `_build_global._project_survivors` — registered per-repo PROJECT installs of `emitName`.
 *
 * Each candidate root's own `.geneseed-emit` marker is read and compared to the literal
 * emit name; an unreadable marker is skipped, never raised.
 */
function projectSurvivors(emitName) {
  const out = [];
  for (const root of registryRoots()) {
    let marker;
    try {
      marker = readFileSync(path.join(root, '.geneseed-emit'), 'utf8').trim();
    } catch { continue; }
    if (marker === emitName) out.push(root);
  }
  return out;
}

/**
 * `_build_emit.emit_opencode` — the driver body.
 *
 * The stage either side of RENDER and WIRE: reading the previous manifest (PRE),
 * pruning what this layer no longer owns, writing the manifest atomically, and the
 * summary line. All five stages run in one process, in the order
 * `tests/unit/emit_phase_order.test.mjs` pins:
 * RENDER -> WIRE -> PRUNE -> MANIFEST -> VERIFY (opencode has no VERIFY; it writes no
 * settings file of its own).
 */
function emitOpencode(cfg, args, out) {
  const root = args.root ? resolveOut(args.root) : out;
  const oc = path.join(root, '.opencode');
  const manifestPath = path.join(oc, GLOBAL_MANIFEST);

  // PRE. A missing manifest reads as "owned nothing before", which is what makes the first
  // re-emit after an upgrade treat already-existing files as the user's (claim-on-create)
  // rather than deleting them. The prune set is then empty by construction.
  const { existed: manifestExisted, doc } = readManifest(manifestPath);
  const oldOwned = (doc && doc.owned) || [];
  const oldDenies = recordedDenies(doc);
  const oldEdit = recordedEdit(doc);
  const oldGates = recordedGates(doc);
  const oldHashes = hashesOf(doc);
  const oldKeptHashes = keptHashesOf(doc);

  const agentPathRel = relUnder(out, root);
  const agentPath = agentPathRel ? `${agentPathRel}/AGENT.md` : 'AGENT.md';

  // RENDER + WIRE, one call. `primaryAgentSrc` lives in `_build_emit` and only this job
  // needs it, so the caller adds it rather than `makeCfg` reaching across.
  const rendered = emitOpencodeRender(
    { ...cfg, primaryAgentSrc: PRIMARY_AGENT_SRC },
    {
      theme: args.theme, out, root, footprint: args.footprint,
      nativeCatalog: hostCatalogsNatively('opencode'), oldOwned, manifestExisted, agentPath,
      oldDenies, oldEdit, oldHashes, oldGates, oldKeptHashes,
    });
  const { owned, stats, cfgName, skillDenies, editRecord, editRefused, bashGates, kept, keptHashes } = rendered;
  // Seed once: absent -> created, then the user's (never recorded, rewritten or removed).
  if (seeds(args)) seedProtectedChecks(root);

  phaseLog('PRUNE');
  pruneOwned(oc, oldOwned, owned, oldHashes, editRefused, cfg.force);

  phaseLog('MANIFEST');
  writeManifestAtomic(manifestPath, {
    _comment: 'Files owned by Geneseed\'s per-repo OpenCode emit (--emit opencode). '
      + 'Do not edit; removed on re-emit. A pre-existing file not in this '
      + 'list is yours and is never touched.',
    owned: [...owned].sort(),
    hashes: ownedHashes(oc, owned),
    ...keptKey(kept),
    ...keptHashesKey(keptHashes),
    scope: 'project',
    ...(skillDenies.length ? { skill_denies: skillDenies } : {}),
    ...editRecordKeys(editRecord),
    ...(bashGates.length ? { bash_gates: bashGates } : {}),
  });

  const extra = extrasTail(stats);
  process.stdout.write(`[geneseed] opencode layer: ${stats.nAgents} subagents, `
    + `${stats.nSkills} skills, ${stats.nPlugins} plugin(s), `
    + `${stats.nWorkflows} workflow file(s), ${cfgName} (instructions: ${agentPath})`
    + `${extra}\n`);
}

/**
 * `_build_global.emit_opencode_global` — the driver body for the "everything global, zero
 * per-repo" deployment.
 *
 * Shaped like `emitOpencode` and differing in four measured ways, each of which is a value
 * this driver decides rather than the child re-deriving it:
 *   - the target is the RESOLVED config dir, not `--out`;
 *   - `out` is passed through unchanged and is the LEGACY BUNDLE a memory store is migrated
 *     from — not the target, not the config dir's parent, not derivable from anything the
 *     child holds;
 *   - `agentPath` is ABSOLUTE here (`<cfg>/AGENT.md` as POSIX), where the per-repo emit
 *     sends a path relative to the project root;
 *   - the manifest carries no `scope` and no `managed` claim set, because the one file this
 *     emit wires is never unwired by any teardown — so there is nothing to record and no
 *     VERIFY stage to re-read it. It does carry `skill_denies`, as the per-repo one does: the
 *     `permission.skill` denies an uninstall takes back.
 */
function emitOpencodeGlobal(cfg, args, out) {
  const cfgDir = args.cfgDir ?? opencodeConfigDir();
  const manifestPath = path.join(cfgDir, GLOBAL_MANIFEST);

  const { doc } = readManifest(manifestPath);
  const oldOwned = (doc && doc.owned) || [];
  const oldDenies = recordedDenies(doc);
  const oldEdit = recordedEdit(doc);
  const oldGates = recordedGates(doc);
  const oldHashes = hashesOf(doc);
  const oldKeptHashes = keptHashesOf(doc);

  const agentPath = path.join(cfgDir, 'AGENT.md').split(path.sep).join('/');

  const rendered = emitOpencodeGlobalRender(
    { ...cfg, primaryAgentSrc: PRIMARY_AGENT_SRC },
    {
      theme: args.theme, cfgDir, out, sharedRoot: args.sharedRoot,
      footprint: args.footprint, nativeCatalog: hostCatalogsNatively('opencode'),
      oldOwned, agentPath, oldDenies, oldEdit, oldHashes, oldGates, oldKeptHashes,
    });
  const { owned, stats, memStatus, nbStatus, cfgName, skillDenies, editRecord, editRefused, bashGates, kept, keptHashes } = rendered;

  phaseLog('PRUNE');
  pruneOwned(cfgDir, oldOwned, owned, oldHashes, editRefused, cfg.force);

  phaseLog('MANIFEST');
  writeManifestAtomic(manifestPath, {
    _comment: 'Files owned by Geneseed\'s --emit opencode-global. '
      + 'Do not edit; removed on re-emit. The memory and notebook '
      + 'stores are NOT listed — they are never deleted.',
    owned: [...owned].sort(),
    hashes: ownedHashes(cfgDir, owned),
    ...keptKey(kept),
    ...keptHashesKey(keptHashes),
    ...(skillDenies.length ? { skill_denies: skillDenies } : {}),
    ...editRecordKeys(editRecord),
    ...(bashGates.length ? { bash_gates: bashGates } : {}),
  });

  const extra = extrasTail(stats);
  process.stdout.write(`[geneseed] opencode-global -> ${cfgDir}: ${stats.nAgents} subagents, `
    + `${stats.nSkills} skills, ${stats.nPlugins} plugin(s), `
    + `${stats.nWorkflows} workflow file(s), AGENT.md, ${memStatus}, ${nbStatus}, `
    + `${cfgName} (no context.json)${extra}. `
    + 'Facts live in the shared tier, and the learn plugin finds it by itself.\n');
  return cfgDir;
}

/**
 * `_build_global._emit_claude_core` — the shared engine behind six emits (Claude, Bob and
 * OpenClaude, each per-repo and global).
 *
 * Every caller passes a real `hookOpts` pair from `hookRunnerEntry()`, which cannot fail to
 * produce one — `process.execPath` is the node already running. Were it ever omitted,
 * `hookPrefix()` would receive `undefined`, hit its own default and throw the error it was
 * built to throw — where `null` would raise an unrelated TypeError and `{}` would bake the
 * literal string `"undefined"` into the shim and silently kill every hook in the install.
 */
function emitClaudeCore(cfg, args, { cfgDir, claudeMd, scope, host, out, hookOpts, root }) {
  const manifestPath = path.join(cfgDir, GLOBAL_MANIFEST);
  const { doc } = readManifest(manifestPath);
  const oldOwned = (doc && doc.owned) || [];
  const oldManaged = (doc && doc.managed && typeof doc.managed === 'object'
    && !Array.isArray(doc.managed)) ? doc.managed : {};
  const oldHashes = hashesOf(doc);
  const oldKeptHashes = keptHashesOf(doc);

  // RENDER + WIRE in one child's worth of work. `preambleExclude` is null for every
  // carrier but `CLAUDE.md`, so Bob's `AGENTS.md` does not resolve to one; for a `CLAUDE.md`
  // carrier it branches on `host` to pick Claude's or OpenClaude's own global config dir (see
  // `preambleExclude`'s own docblock). Spelling it as a call rather than a literal is what
  // makes that a measured `null` instead of an assumed one.
  const rendered = emitClaudeRender(cfg, {
    theme: args.theme, cfgDir, claudeMd, scope, host, sharedRoot: args.sharedRoot,
    out,
    footprint: args.footprint, nativeCatalog: hostCatalogsNatively(host),
    oldOwned, oldManaged, preambleExclude: preambleExclude(claudeMd, host),
    userListing: userListingKeys(host, scope),
    hookOpts, oldHashes, oldKeptHashes,
  });
  const { owned, stats, memStatus, nbStatus, managed, editRefused, kept, keptHashes } = rendered;
  // `root` is null on a global emit: it has no project to seed.
  if (root && seeds(args)) seedProtectedChecks(root);

  phaseLog('PRUNE');
  pruneOwned(cfgDir, oldOwned, owned, oldHashes, editRefused, cfg.force);

  phaseLog('MANIFEST');
  writeManifestAtomic(manifestPath, {
    _comment: "Files owned by Geneseed's Claude/Bob/OpenClaude emit. Do not edit; removed on "
      + 're-emit. The memory and notebook stores are NOT listed — never '
      + 'deleted. `managed` records the CLAUDE.md/AGENTS.md block + settings file '
      + '(settings.json, or settings.local.json at PROJECT scope on Claude/OpenClaude) '
      + 'hooks so uninstall removes exactly those.',
    owned: [...owned].sort(),
    hashes: ownedHashes(cfgDir, owned),
    ...keptKey(kept),
    ...keptHashesKey(keptHashes),
    managed,
    scope,
  });

  // VERIFY — re-read the settings file just written and match it against the claims just
  // recorded, so a merge that silently did not stick (a commented file, a mid-flight
  // external edit, a bug in the merge) is loud now instead of surfacing as hooks that
  // quietly never fire.
  //
  // Both halves are Node, so this proves only the emit against itself — worth stating,
  // because it is a limit on what a Claude emit proves about itself; the acceptance matrix
  // covers the rest, not anything at runtime.
  //
  // SILENT ON SUCCESS, which is its own coverage hazard: a clean emit prints nothing, so
  // deleting this call is byte-identical in all 259 cells. `test_verify_reports_an_orphaned
  // _geneseed_hook` plants the fault that makes it speak.
  phaseLog('VERIFY');
  // Antigravity records `hooks.json` here, its hook carrier (`mergeAntigravityHooks`), and the
  // check reads that file's shape (`hooksOnFile`). An install with nothing recorded is skipped.
  if (managed.settings_file) {
    settingsIntegrityCheck(path.join(cfgDir, managed.settings_file), managed, 'present');
  }
  return {
    nAgents: stats.nAgents,
    nSkills: stats.nSkills,
    nHooks: (managed.settings_hooks || []).length,
    memStatus,
    nbStatus,
  };
}

/**
 * The six Claude-shaped emits — Claude, Bob and OpenClaude, each per-repo and global — as one
 * body and a table. They differ only in where the config dir is, what the instruction carrier
 * is called and where it sits, and the one summary line each prints; everything else is
 * `emitClaudeCore`.
 *
 * `configDir` set = a GLOBAL emit: the target is `args.cfgDir` (the `--config-dir` / `diff`
 * override) or the host's resolved dir, the carrier lives inside it, and the dir is returned
 * for the caller to record. Unset = PER-REPO: the target is `<root>/<layer>`, and the carrier
 * sits at the root unless `carrierInLayer` says otherwise.
 *
 * `hookRunnerEntry()` is still called BEFORE the engine, though it can no longer refuse: the
 * shape stayed after P5b deleted the refusal so that a future value which CAN fail is decided
 * while nothing has been written, rather than behind a half-rendered config dir. `before` runs
 * after it and before the emit — Bob's global warning is about a state this emit is at the
 * point of creating, so printing it afterwards would describe it as already chosen.
 */
const CLAUDE_SHAPED = {
  'claude-global': {
    host: 'claude', configDir: claudeConfigDir, carrier: 'CLAUDE.md',
    // "Hooks call the harness by absolute path": the hooks bake `<node> bin/geneseed-hook.mjs`.
    summary: (at, r) => `[geneseed] claude-global -> ${at}: ${r.nAgents} subagents, `
      + `${r.nSkills} skills, CLAUDE.md, ${r.nHooks} hook group(s), settings.json, `
      + `${r.memStatus}, ${r.nbStatus}. No plugins/workflows/themes (no Claude analogue); `
      + '~/.claude/plugins is never touched. Hooks call the harness by absolute path. '
      + 'Facts live in the shared tier.\n',
  },
  // Per-repo: CLAUDE.md at the root + a `.claude/` layer.
  claude: {
    host: 'claude', layer: '.claude', carrier: 'CLAUDE.md',
    summary: (at, r) => `[geneseed] claude (folder) -> ${at}: CLAUDE.md + .claude/ `
      + `(${r.nAgents} subagents, ${r.nSkills} skills, ${r.nHooks} hook group(s), `
      + `settings.json), ${r.memStatus}, ${r.nbStatus}.\n`,
  },
  // `~/.openclaude` (or `$OPENCLAUDE_CONFIG_DIR`). OpenClaude is a Claude Code fork that reads
  // neither `~/.claude` nor `CLAUDE_CONFIG_DIR`, so a Claude install is invisible to it.
  'openclaude-global': {
    host: 'openclaude', configDir: openclaudeConfigDir, carrier: 'CLAUDE.md',
    summary: (at, r) => `[geneseed] openclaude-global -> ${at}: ${r.nAgents} subagents, `
      + `${r.nSkills} skills, CLAUDE.md, ${r.nHooks} hook group(s), settings.json, `
      + `${r.memStatus}, ${r.nbStatus}. MCP servers go in .openclaude.json.\n`,
  },
  // Everything under `.openclaude/`, the preamble included. OpenClaude reads the root CLAUDE.md
  // only when the repo has no AGENTS.md, but `.openclaude/CLAUDE.md` always; keeping the root
  // untouched also lets a Claude Code install share the repo.
  //
  // `carrierInLayer` reads off `HOSTS`' own column of the same name (`js/hosts/hosts.mjs`)
  // rather than restating the literal here — `installs.mjs`'s `carriersFor` reads the SAME
  // column to know where the deployed carrier is, and two booleans naming one fact is exactly
  // the kind of drift this repo's docblocks keep warning about.
  openclaude: {
    host: 'openclaude', layer: '.openclaude', carrier: 'CLAUDE.md',
    carrierInLayer: HOSTS.find((h) => h.host === 'openclaude').carrierInLayer,
    summary: (at, r) => `[geneseed] openclaude (folder) -> ${at}: .openclaude/ `
      + `(CLAUDE.md, ${r.nAgents} subagents, ${r.nSkills} skills, ${r.nHooks} hook group(s), `
      + `settings.local.json), ${r.memStatus}, ${r.nbStatus}.\n`,
  },
  'bob-global': {
    host: 'bob', configDir: bobConfigDir, carrier: 'AGENTS.md', before: warnBobGlobalOverProject,
    summary: (at, r) => `[geneseed] bob-global -> ${at}: ${r.nAgents} subagents, `
      + `${r.nSkills} skills, rules/geneseed.md (Bob's always-injected channel; a global `
      + 'AGENTS.md is not auto-loaded, so none is written), '
      + `${r.nHooks} hook group(s), settings/settings.json, ${r.memStatus}, ${r.nbStatus}.\n`,
  },
  // Per-repo: AGENTS.md at the root + a `.bob/` layer.
  bob: {
    host: 'bob', layer: '.bob', carrier: 'AGENTS.md',
    summary: (at, r) => `[geneseed] bob (folder) -> ${at}: AGENTS.md + .bob/ `
      + `(${r.nAgents} subagents, ${r.nSkills} skills, rules/geneseed.md precedence stub,`
      + `${r.nHooks} hook group(s), settings.json), ${r.memStatus}, ${r.nbStatus}.\n`,
  },
  // Antigravity (`agy`), `~/.gemini/config`. The host reads `AGENTS.md` and every `rules/*.md` but
  // cuts each file at 24 000 bytes without a word, so the carrier is split (js/build/carrier-split.mjs):
  // chunk 1 in the `AGENTS.md` block, the rest in `rules/geneseed-N.md`. Hooks go in `hooks.json`
  // (`mergeAntigravityHooks`), never a settings file.
  'antigravity-global': {
    host: 'antigravity', configDir: antigravityConfigDir, carrier: 'AGENTS.md',
    summary: (at, r) => `[geneseed] antigravity-global -> ${at}: ${r.nAgents} subagents, `
      + `${r.nSkills} skills, AGENTS.md, rules/geneseed-N.md (the carrier's overflow, each file under `
      + `the host's 24 000-byte read cap), hooks.json, ${r.memStatus}, ${r.nbStatus}.\n`,
  },
  // Everything under `.agents/`, the carrier included (D14: `agy` 1.5.20 loads `.agents/AGENTS.md`).
  // The root AGENTS.md stays Bob's or the user's, so the two hosts never share one block.
  // `carrierInLayer` reads off `HOSTS`, as OpenClaude's row does.
  antigravity: {
    host: 'antigravity', layer: '.agents', carrier: 'AGENTS.md',
    carrierInLayer: HOSTS.find((h) => h.host === 'antigravity').carrierInLayer,
    summary: (at, r) => `[geneseed] antigravity (folder) -> ${at}: .agents/ `
      + `(AGENTS.md, ${r.nAgents} subagents, ${r.nSkills} skills, rules/geneseed-N.md, hooks.json), `
      + `${r.memStatus}, ${r.nbStatus}.\n`,
  },
};

/** One row of `CLAUDE_SHAPED` as an emit — the `(cfg, args, out)` shape every dispatch takes. */
const claudeShaped = (name) => (cfg, args, out) => {
  const { host, configDir, layer, carrier, carrierInLayer, before, summary } = CLAUDE_SHAPED[name];
  const root = configDir ? null : (args.root ? resolveOut(args.root) : out);
  const cfgDir = configDir ? (args.cfgDir ?? configDir()) : path.join(root, layer);
  const claudeMd = path.join(configDir || carrierInLayer ? cfgDir : root, carrier);
  const hookOpts = hookRunnerEntry();
  before?.();
  const r = withWriteRecord(() => emitClaudeCore(cfg, args, {
    cfgDir, claudeMd, scope: configDir ? 'global' : 'project', host, out, hookOpts, root,
  }));
  process.stdout.write(summary(root ?? cfgDir, r));
  return configDir ? cfgDir : undefined;
};

/**
 * The POST stage, which writes markers and records the install and
 * wires NOTHING. `tests/unit/emit_phase_order.test.mjs`'s 'the post-emit marker stage wires
 * nothing' classifies it, and that is why it stays after the dispatch.
 *
 * `writeText`, never `writeFileSync`: it translates the trailing newline to CRLF on Windows,
 * and a marker written with a bare LF differs from every other emitted file there.
 */
function writeMarkers(markerDir, emit, footprint) {
  try {
    mkdirSync(markerDir, { recursive: true });
    writeText(path.join(markerDir, '.geneseed-emit'), `${emit}\n`);
    // Written for EVERY emit (unconditional), unlike the theme marker:
    // the claude/bob/openclaude PROJECT installs never call build(), so this is their only
    // footprint record. Read by harness._footprint_of_dir, which defaults to 'full'.
    writeText(path.join(markerDir, '.geneseed-footprint'), `${footprint}\n`);
  } catch { /* best-effort: a marker hiccup never fails a build */ }
}

/**
 * `_build_global.HOSTS[host]['emit_global']` — the one column a CALLER outside the dispatch
 * needs, and the reason it is a named export rather than a fifth branch in `main`.
 *
 * `harness diff` renders an 'expected' copy of a deployed install into a temp dir and
 * compares it file by file. `cfg` overrides the target the emit would otherwise resolve;
 * the override is threaded as `args.cfgDir` through
 * the `emit*Global` bodies. The same key is also `--config-dir` on the command line: a global
 * emit never writes to `--out` (there `out` is the legacy bundle a memory store migrates FROM,
 * and `update` passes it for exactly that), so without the flag there was no way to preview a
 * global install anywhere but over the live one.
 *
 * WHICH SIDE OF THE BOUNDARY THIS SITS ON. P3c's rule was that a render CHILD must never
 * resolve a config dir, because a child that did would write 135 files into the developer's
 * real `~/.config/opencode`; P4a inverted it for the driver, which is the parent and must
 * ORIGINATE what the child may not resolve. `diff` is a third position: it is a parent that
 * needs the target to be somewhere other than where the resolver would put it, so it sends
 * the value and the resolver is skipped entirely. An emit whose `cfgDir` came from anywhere
 * but this argument would overwrite the live install `diff` is only reading.
 */
const GLOBAL_EMITS = {
  opencode: (...a) => withWriteRecord(() => emitOpencodeGlobal(...a)),
  claude: claudeShaped('claude-global'),
  bob: claudeShaped('bob-global'),
  openclaude: claudeShaped('openclaude-global'),
  antigravity: claudeShaped('antigravity-global'),
};

/**
 * The user's own files in a global config dir that the host's global emit renders an OWNED file
 * from, by name relative to that dir. The one list of them: `diff` seeds each into the temp dir
 * its `expected` render runs in, and keys the console's render memo on their bytes, because a
 * render without them reads every install whose user edited one as behind source, and no rebuild
 * can clear it (Bob's rules copy did, from `user-rules.md`, until 6.8.x).
 *
 * A file goes here only for the hosts that render from it: seeding one elsewhere hides a manifest
 * that claims a seed-once file, which restore refuses. A new read of a user file from the config
 * dir fails `tests/unit/render_inputs.test.mjs` until it is listed here or there, with a reason.
 */
export const RENDER_INPUTS = Object.freeze({
  // `agent-overrides.json` everywhere: the user's per-agent pins and `tiers` map write each agent's
  // `model:` line, so without it every pinned or mapped agent reads as drift, and a restore would
  // write the default over the user's choice.
  opencode: ['agent-overrides.json'],
  claude: ['agent-overrides.json'],
  // Its global emit copies the user-rules layers into `rules/geneseed-user-rules.md` (`RULES_COPY_FILE`).
  bob: ['agent-overrides.json', 'user-rules.md'],
  openclaude: ['agent-overrides.json'],
  // The same copy as Bob's, split into `rules/geneseed-user-rules*.md` (`RULES_COPY`).
  antigravity: ['agent-overrides.json', 'user-rules.md'],
});

/** `RENDER_INPUTS` for `host`, falling back as `emitGlobalInto` does for an unknown one. */
export const renderInputsOf = (host) => RENDER_INPUTS[host] ?? RENDER_INPUTS.opencode;

/**
 * The PER-REPO half of the same idea, and `doctor` is its only caller.
 *
 * `_claude_bob_emit_problems` renders `emit_claude`, `emit_bob` and `emit_openclaude` into
 * throwaway sandboxes and scans each — the three emits that write CLAUDE.md/AGENTS.md
 * straight into a repo, and the ones outside doctor's sweep when the skill-table dead links
 * shipped.
 *
 * IT CALLS THE EMIT, NOT `main`, AND THAT IS THE WHOLE POINT OF THE EXPORT. Routing this
 * through `driverMain(['--emit', 'claude', …])` would look like less code and would run two
 * stages a direct call never reaches: `writeMarkers` drops `.geneseed-emit` and
 * `.geneseed-footprint` into the sandbox, and `registryRecord` writes a row into the USER'S
 * install registry for a temp directory that is deleted a millisecond later. A validation
 * pass must not register an install.
 *
 * `footprint: 'full'` is the signature default that `_claude_bob_emit_problems`'s
 * three-positional call leaves in place, inherited here rather than re-decided.
 */
const PROJECT_EMITS = {
  claude: claudeShaped('claude'), bob: claudeShaped('bob'), openclaude: claudeShaped('openclaude'),
  antigravity: claudeShaped('antigravity'),
  // P2. `opencode` joins the three for `cmdValidate`, which has to be able to render EVERY
  // `--emit` choice into its sandbox and not only the three doctor already scans. Its call
  // shape is the Claude-shaped emits' exactly — `(cfg, args, out)` — so the row is the whole change.
  opencode: (...a) => withWriteRecord(() => emitOpencode(...a)),
};

/**
 * The five render axes every `*Into` takes, folded into one `cfg` — the drift readers pass what
 * the deployment says, `validate` passes its flags.
 *
 * EACH IS OMITTED WHEN NULL, never passed through, because `null` is "no opinion" and only
 * `makeCfg`'s own defaults are the fail-closed answers: `peer`/`direct`/the default preset, ALL
 * packs (`doctrinesOfDir` answers `null` for "no marker", which must not render as `[]`), and
 * NO exclusions (a list of rules taken away defaults to taking nothing away). The posture and
 * mode readers return `null` for "undetectable" too, which an explicit `posture: null` would
 * carry straight past the parameter default.
 */
function axesCfg({
  posture, mode, trust, doctrines, excludeRules, excludeSkills, kits, sharedTier, contextWindow, tiers, learn, ...gates
}) {
  return makeCfg({
    ...(posture ? { posture } : {}), ...(mode ? { mode } : {}), ...(trust ? { trust } : {}),
    ...(doctrines ? { doctrines } : {}), ...(excludeRules ? { excludeRules } : {}),
    ...(excludeSkills ? { excludeSkills } : {}), ...(kits ? { kits } : {}), ...(sharedTier ? { sharedTier } : {}),
    ...(contextWindow ? { contextWindow } : {}), ...(tiers ? { tiers } : {}), ...(learn ? { learn } : {}),
    // The gate switches (`GATE_SWITCHES` keys): only an explicit `false` disarms; `null` (no
    // opinion) keeps the gate.
    ...Object.fromEntries(GATE_SWITCHES.filter((g) => gates[g.key] === false).map((g) => [g.arg, true])),
  });
}

export function emitProjectInto(host, {
  theme, out, root, footprint = 'full', posture = null, mode = null, trust = null,
  doctrines = null, excludeRules = null, excludeSkills = null, kits = null, sharedTier = false, contextWindow = null, tiers = null, learn = null, seed = true, ...gates
}) {
  const emit = PROJECT_EMITS[host];
  // The axes ride the same rail into every `*Into`, and for the same reason: a drift reader
  // that renders `expected` at the DEFAULT pack set reports the whole doctrines section as
  // edited on every narrowed install, and `validate --doctrines craft` that ignored its flag
  // checked an all-packs render nobody asked for.
  // `seed: false` — a SANDBOX emit (`validate`, `doctor`): the protected-checks seed walks UP to
  // the git root, which for a temp dir inside a repo is that repo, outside the sandbox.
  return withPlatformNewlines(() => emit(
    axesCfg({
      posture, mode, trust, doctrines, excludeRules, excludeSkills, kits, sharedTier, contextWindow, tiers, learn, ...gates }),
    { theme, footprint, root, seed }, out,
  ));
}

/**
 * The ninth `--emit` choice — a plain `files` bundle — for the same caller and the same
 * reason: `_validate_only`'s `else` branch is `build(args.theme, sandbox, args.footprint)`,
 * a DIRECT call that reaches neither `writeMarkers` nor `registryRecord`.
 *
 * `nativeCatalog: false` is that three-positional call's signature default, inherited here
 * exactly as `run` inherits it below.
 */
export function buildInto({
  theme, out, footprint = 'lean', posture = null, mode = null, trust = null, doctrines = null,
  excludeRules = null, excludeSkills = null, kits = null, sharedTier = false, contextWindow = null, tiers = null, learn = null, ...gates
}) {
  return withPlatformNewlines(() => build(axesCfg({
    posture, mode, trust, doctrines, excludeRules, excludeSkills, kits, sharedTier, contextWindow, tiers, learn, ...gates }),
    theme, out, { footprint, nativeCatalog: false }));
}

export function emitGlobalInto(host, {
  theme, out, cfgDir, footprint, posture = null, mode = null, doctrines = null, trust = null,
  excludeRules = null, excludeSkills = null, kits = null, sharedTier = false, contextWindow = null, tiers = null, learn = null,
  sharedRoot = undefined, ...gates
}) {
  // `build.HOSTS.get(host, build.HOSTS["opencode"])` — an unknown host falls back rather than
  // raising, because the host comes from a marker file a user can edit.
  const emit = GLOBAL_EMITS[host] ?? GLOBAL_EMITS.opencode;
  // The same funnel `main` installs, for the same reason and not because `diff` asked: this
  // runs the whole render tree, whose ~25 print sites write raw `\n`. `diff` swallows the
  // emit's STDOUT and lets its stderr through, so an untranslated WARN from
  // `warnBobGlobalOverProject` would reach the user's
  // terminal with the wrong bytes on the one stream the caller deliberately does not hide.
  // ALL FIVE AXES TRAVEL WITH THE RENDER (see `axesCfg`). Callers that pass nothing keep the
  // reference's behaviour of rendering at `peer`/`direct`; the drift readers pass what the
  // deployment actually says, because rendering `expected` at the defaults reports AGENT.md as
  // edited on every install that chose a register, narrowed its packs or excluded a rule —
  // the same scar the footprint left in `diffCollect`, one axis over each time.
  return withPlatformNewlines(() => emit(
    axesCfg({
      posture, mode, trust, doctrines, excludeRules, excludeSkills, kits, sharedTier, contextWindow, tiers, learn, ...gates }),
    { theme, footprint, root: null, cfgDir, sharedRoot }, out,
  ));
}

/**
 * EXPORTED because `harness build` is a passthrough to this program.
 *
 * The generator is a module in the same process, and `bin/geneseed-cli.mjs` is under a
 * transitive `child_process` ban, so
 * `js/build/generate.mjs` calls this directly. The export is what makes the auto-run below need a
 * guard: without one, importing this file to reach `main` would RUN the generator with the
 * CLI's argv.
 */
export function main(argv) {
  // `withPlatformNewlines` makes this driver's bytes match the platform's text mode on
  // Windows, for every
  // print site in the whole render tree at once — see its docblock for why a funnel and not
  // 25 calls to `printOut`. It wraps the `catch` as well as `run`, because `die` writes its
  // line on the way out.
  return withPlatformNewlines(() => {
    try {
      return run(argv);
    } catch (e) {
      // Every DELIBERATE refusal becomes this process's exit code — `die`'s, and equally
      // `assertSourceComplete`'s and `effectiveTheme`'s, which have already explained
      // themselves on stderr. An unmarked throw is a crash and keeps its stack, because
      // dressing it as a tidy refusal would hide a bug.
      if (e && e.exitCode !== undefined) return e.exitCode;
      throw e;
    }
  });
}

/** The install a build's kits and release are compared with: the config dir for a `-global` emit, `out` otherwise. */
function kitTarget(args, out) {
  const global = args.emit.endsWith('-global');
  const host = global ? args.emit.slice(0, -'-global'.length) : (args.emit === 'files' ? null : args.emit);
  const root = global ? (args.cfgDir ?? HOSTS.find((h) => h.host === host).configDir()) : out;
  return { host, scope: global ? 'global' : 'project', root };
}

/**
 * `kitTarget` as the downgrade guard needs it: a per-repo host emit renders its layer under
 * `--root` when one is given (`claudeShaped`), except OpenCode's, whose release marker is its
 * bundle's, in `--out`. Null when the config dir cannot be resolved: the emit then fails itself.
 */
function downgradeTarget(args, out) {
  let t;
  try { t = kitTarget(args, out); } catch { return null; }
  return t.scope === 'project' && args.root && t.host && t.host !== 'opencode'
    ? { ...t, root: resolveOut(args.root) } : t;
}

/**
 * Turn on the kits this install's own core skills moved into, whatever `--kits` says about others.
 *
 * WHY HERE. `geneseed upgrade` reads an install's settings BEFORE the pull, with code that has never
 * heard of the kit, and replays them into this generator. Without `--kits` the preserve guard then
 * refused the rebuild; with `--kits docker` the members were pruned, and the next rebuild found none
 * to keep. Only the pulled side can know better. An install that still owns the members and does not
 * name the kit was built before it, so its owner never turned it off: keeping is safe, and one line
 * says so. After this build the install names the kit, so the next `--kits` is obeyed.
 *
 * `--reset` and an explicit `--kits none` are whole choices and are left alone. Best-effort.
 */
function adoptMovedKits(args, out) {
  if (args.reset || (args.given.has('kits') && !args.kits.length)) return;
  try {
    const { host, scope, root } = kitTarget(args, out);
    const known = [...new Set([...kitsOfDir(root, host), ...args.kits])];
    const all = migrateCouncilKit({ host: host ?? '', scope, root, kits: known, knownKits: [...loadKits().keys()],
      table: MOVED_INTO_KITS.filter((r) => r.action === 'on'),
      notify: (n) => process.stderr.write(`[geneseed] ${n}\n`) });
    const moved = all.filter((k) => !known.includes(k));
    if (moved.length) args.kits = [...args.kits, ...moved].sort();
  } catch { /* cannot read the install: the guard and the warning below still speak */ }
}

/**
 * Spec B3: a build does what its flags say, so one without `--kits` turns off a kit the target
 * install has on. Said BEFORE the emit rewrites the marker. The target is the emit's own: the
 * config dir for a `-global` emit, `out` otherwise. `kitsOfDir` has already dropped a kit this
 * checkout no longer ships, so the advice never names one `--kits` would refuse. Best-effort.
 */
function warnDroppedKits(args, out) {
  try {
    const { host, scope, root: target } = kitTarget(args, out);
    // An install built before the council kit has it on in effect (`migrateCouncilKit`), so a build
    // without `--kits council` would drop the council: warn as for a kit its line names.
    const had = migrateCouncilKit({ host: host ?? '', scope, root: target,
      kits: kitsOfDir(target, host), knownKits: [...loadKits().keys()] });
    for (const k of had.filter((x) => !args.kits.includes(x))) {
      process.stderr.write(`[geneseed] WARN: this install has kit ${k}; this build turns it off — `
        + `pass --kits ${k} to keep it
`);
    }
  } catch { /* a warning never fails a build */ }
}

function run(argv) {
  const args = parseArgs(argv, configDefaults());

  // P2 crossed both of the flags this branch used to refuse, and they landed in two
  // different places because the transitive `child_process` ban splits them.
  //
  // `--sync-themes` is HERE, because it needs nothing this driver may not have: it reads
  // `themes/`, rewrites the files textually, and prints. `js/build/themes.mjs` carries it.
  // Non-zero when files were CHANGED (0 == already in sync), so CI can run it as a drift
  // check — and a refusal (exit 2) if the template is unreadable.
  if (args.syncThemes) return syncThemes() ? 1 : 0;
  // `--validate-only` is NOT, and cannot be: its source-tree half is the doctor, and
  // `js/inspect/checks-authoring.mjs` starts a process (`node --check` over the OpenCode plugins). This driver
  // is under a transitive ban on reaching any such module, gated by an import walk in
  // `tests/unit/hook_cli.test.mjs` ("the generator driver still reaches no child-process module").
  // So the tool crossed onto the CLI binary, which already carries the doctor, and this flag
  // points at it rather than silently building for real into the caller's `--out`.
  if (args.validateOnly) {
    die(2, '--validate-only lives on the CLI entry point, because it runs the doctor and '
      + 'this generator may not start a process. Run: geneseed validate '
      + '[--theme T] [--emit E] [--out O] [--root R] [--footprint F] [-v]');
  }

  // F44: a -global emit writes into the host's config dir and never into `--out`, so a given
  // `--out` (or `--target`) is refused before anything is resolved or written. Accepted, it
  // read as a redirect and was not one: an agent's `--emit openclaude-global --out <tmp>`
  // rewrote the real `~/.openclaude`. Keyed on `given`, never the value: the default `Harness`
  // stays the legacy source a bare global emit has always read. Its one real use on a global
  // emit, naming that legacy bundle, is `--legacy-bundle` now.
  if (args.emit.endsWith('-global') && args.given.has('out')) {
    die(2, `argument --out/--target: a -global emit never writes into --out (got --emit ${args.emit}); `
      + 'name the dir it writes with --config-dir <dir>, and a legacy bundle to migrate memory/ and '
      + 'notebook/ from with --legacy-bundle <dir>');
  }
  if (args.legacyBundle !== undefined && !args.emit.endsWith('-global')) {
    die(2, `argument --legacy-bundle: only applies to a -global emit (got --emit ${args.emit}); `
      + 'a per-repo emit keeps its stores in place');
  }
  const out = resolveOut(args.out);
  // Refused rather than ignored on a per-repo emit: an ignored target flag is how a preview
  // lands on a live install, which is the bug this flag exists to close.
  if (args.cfgDir !== undefined) {
    if (!args.emit.endsWith('-global')) {
      die(2, `argument --config-dir: only applies to a -global emit (got --emit ${args.emit}); `
        + 'a per-repo emit writes under --out/--root');
    }
    args.cfgDir = resolveOut(args.cfgDir);
  }
  // D11: the option belongs to a project install. A global install owns the tier, and a plain
  // bundle has no host to read it with, so either would write a marker nothing honours.
  if (args.sharedTier === 'on' && (args.emit === 'files' || args.emit.endsWith('-global'))) {
    die(2, `argument --shared-tier: only applies to a per-repo host emit (got --emit ${args.emit}); `
      + 'a global install already owns the shared tier');
  }
  // The downgrade guard, before anything is read off the install or written to it: every rebuild
  // (`build`, `rebuild-all`, `upgrade`, `setup`, a profile, the console's jobs) comes through here.
  // See `downgradeRefusal` (js/build/version.mjs).
  const target = downgradeTarget(args, out);
  if (target && !args.allowDowngrade) {
    const older = downgradeRefusal(target);
    if (older) die(1, older);
  } else if (target) {
    const d = downgradeOf(target);
    if (d) {
      process.stdout.write(`[geneseed] WARN: installing older Geneseed ${d.to} over newer ${d.from} `
        + `at ${target.root} (--allow-downgrade)\n`);
    }
  }
  // A NEW project install takes the machine's context window when none is given: the window is
  // the model's, so a project on a machine whose global install says `1m` is a 1m project too. An
  // existing install keeps the default rule, and the preserve guard below holds it to its own.
  // NOT UNDER `--reset`: a replay (profile apply, the console, the wizard) is a whole selection
  // that has already resolved the window, and `setupBuildArgs` elides `200k` as the default, so
  // its silence there means 200k, not "no opinion".
  //
  // An existing install that holds the machine's window took it this way, so the same bare
  // build takes it again: re-running the command is how an install is updated, and without this
  // the second run fell back to 200k and the guard refused a change nobody asked for. One whose
  // window differs from the machine's (set by hand, or older than the machine's) still keeps the
  // default rule.
  if (!args.reset && !args.given.has('contextWindow') && args.emit !== 'files' && !args.emit.endsWith('-global')) {
    try {
      const machine = installedDefaults().contextWindow;
      const target = guardTarget(args, out);
      if (!target || installProfile(target.host, target.scope, target.root).contextWindow === machine) {
        args.contextWindow = machine;
      }
    } catch { /* default */ }
  }
  adoptMovedKits(args, out);
  // The preserve guard, before anything is written: a build over an existing install that would
  // change a setting it was not given refuses, naming each change and the command that keeps
  // them. `--reset` is the caller's consent. See `preserveRefusal` (js/build/profile.mjs).
  const refusal = preserveRefusal(args, args.given, out, args.root ? resolveOut(args.root) : null);
  if (refusal) {
    process.stderr.write(preserveRefusalText(refusal));
    throw Object.assign(new Error('preserve guard'), { exitCode: 1 });
  }
  const cfg = makeCfg(args);
  warnDroppedKits(args, out);

  // The marker directory is the emit's TARGET, which for a global emit is the config dir it
  // just rendered into and not `--out` at all — so the emit returns it rather than the
  // caller guessing (returning it keeps one resolution).
  //
  // ONE ARM PER EMIT, TWO TABLES ALREADY ON FILE: `GLOBAL_EMITS` and `PROJECT_EMITS` above are
  // exactly this dispatch's `-global` and per-repo halves, keyed by host rather than by
  // `--emit` name, so splitting the suffix reaches both without a third map.
  let markerDir = out;
  if (args.emit.endsWith('-global')) {
    // `out` is ONLY the legacy bundle on this path (the emit writes nothing there), so the
    // explicit `--legacy-bundle` replaces it; absent, the default `Harness` is read as before.
    const legacy = args.legacyBundle !== undefined ? resolveOut(args.legacyBundle) : out;
    markerDir = GLOBAL_EMITS[args.emit.slice(0, -'-global'.length)](cfg, args, legacy);
  } else if (args.emit !== 'files') {
    // The PROJECT emits keep their markers in `out`, not in the host config dir the emit
    // wrote to — `.claude/` is the layer, `out` is the install.
    PROJECT_EMITS[args.emit](cfg, args, out);
  } else {
    // The ninth choice, a plain bundle: `nativeCatalog: false` leaves
    // `native_catalog` at its signature default, as `build(args.theme, out, args.footprint)`
    // does. It is the one signature default this driver DOES inherit.
    build(cfg, args.theme, out, { footprint: args.footprint, nativeCatalog: false });
  }

  writeMarkers(markerDir, args.emit, args.footprint);
  // build() drops a .geneseed-theme in `out` for the emits that call it; the global emits
  // render into the config dir WITHOUT calling build(), so the theme is recorded here.
  // Deliberately not written for the claude/bob/openclaude PROJECT emits — they carry none.
  // Claude and Bob fall back to a sigil scan of their ROOT carrier instead
  // (`_harness_setup._installed_defaults`); OpenClaude has no root carrier to scan, so its
  // project theme is read off `.openclaude/CLAUDE.md` (host-narrowed `firstCarrier`, host-compat
  // B1). Writing one for them would change the emitted tree.
  if (args.emit.endsWith('-global')) {
    try {
      writeText(path.join(markerDir, '.geneseed-theme'), `${args.theme}\n`);
    } catch { /* best-effort */ }
  }
  // An ALLOW-LIST, not "everything that is not global": a plain `--emit files` dev build —
  // the default — must never pollute the registry, and only the four per-repo host emits
  // are ones `_EMIT_HOST_SCOPE` can map back to a row. Records `out`, where the marker is.
  if (['opencode', 'claude', 'bob', 'openclaude', 'antigravity'].includes(args.emit)) {
    registryRecord(markerDir);
  }
  return 0;
}
