/**
 * `geneseed uninstall` — the first verb in this port that DELETES.
 *
 * Thirteen subcommands crossed before this one and every one of them either writes or
 * reports. `uninstall` removes a deployed install: the manifest's owned files, the empty
 * directories they leave behind, the settings-file wiring, the managed block in the
 * instruction carrier, the markers, and the registry row that the markers' absence prunes.
 * That changes what the GATE has to prove, in three ways, and all three were settled before
 * a line of this file was written.
 *
 * 1. THE GATE HAS TO PROVE WHAT SURVIVED, not only what went. `golden._snapshot` walks
 *    FILES, so a cell that seeds an install and uninstalls it reports the deletions
 *    perfectly — and says nothing at all about the user's own file in the same directory.
 *    P5c's rule applies directly: an ownership gate needs a positive control beside it. Every
 *    cell here that names a deleted path also seeds an UNOWNED neighbour and names it in
 *    `expect_files`, so a port that deleted by glob instead of by manifest fails.
 * 2. AN EMPTY DIRECTORY WAS INVISIBLE TO EVERY CELL. The ancestor-climb prune is a quarter of
 *    this verb and `_snapshot` could not see it: a port that unlinked the files and left
 *    `skills/<name>/` behind was byte-identical everywhere. Closed by a `<dirs>` column in
 *    the CLI matrix's snapshot (`tests/helpers/cli_golden.mjs`) rather than a per-cell
 *    expectation, because one entry closes it for all 219 cells written before it existed —
 *    `cmdTheme`'s statement order sat in the same hole. The ABSOLUTE half is a different axis and is the sixth
 *    expectation kind, `expect_absent_files`.
 * 3. `--archive-memory` TOUCHES THE MEMORY STORE, the one thing here a user cannot rebuild.
 *    It is why `_archive_store` MOVES and never deletes, and why the Python's `memory=delete`
 *    disposition has no flag reaching it from the CLI. This port keeps both properties.
 *
 * THE REVERSIBLE SIBLINGS LIVE NEXT DOOR, IN `js/maintain/deactivate.mjs`. `_install_deactivate` /
 * `_install_reactivate` (and their Claude-style twins) arrived here in P6i, beside the private
 * helpers they share (`pruneAncestors`, `claudeMdPath`, `managedOf`, `ownedOf`,
 * `installAgentEntry`, `unmergeOpencodeJson`, `rmtreeQuiet`, …), and RF9 moved them out
 * unchanged. Those helpers are exported for that one importer, never copied: deactivate is
 * `_uninstall_global` with `move` where it has `unlink`, plus an inverse, and a copy would
 * have duplicated the owned-file walk and the ancestor prune a fourth time. The import runs
 * one way only: this module imports nothing from `deactivate.mjs`.
 *
 * NO SPAWN. `ALLOWED_SPAWNS` in `tests/unit/hook_cli.test.mjs` is the table of every module
 * allowed to reach `child_process` and the argv each may use; this module has no row and
 * does not want one, because every operation here is a filesystem call. That matters more
 * than usual for this verb: shelling the uninstall out to an interpreter would have been
 * byte-identical in every cell of the matrix, so only the allow-list refutes it.
 */
import {
  existsSync, lstatSync, readdirSync, rmSync, rmdirSync,
  unlinkSync,
} from 'node:fs';
import path from 'node:path';

import { confirm } from '../lib/prompt.mjs';
import {
  claudeCfg, claudeReadManifest, EMIT_HOST_SCOPE, emitHostScopeOf,
  installKind, installState,
  registeredTargets,
} from '../hosts/installs.mjs';
import {
  CLAUDE_STYLE, DISABLED_STASH, GLOBAL_MANIFEST, HOSTS, VERSION_MARKER, expanduser, isHostGlobalDir, opencodeConfigDir,
  resolvePath, settingsFile,
} from '../hosts/hosts.mjs';
import { mcpLoad } from '../hosts/mcp.mjs';
import {
  SRC_DIRS_MARKER, bundleFiles, hashesOf, ownedState, ownedWithin, recordedDenies, recordedEdit,
  recordedGates,
} from '../hosts/owned.mjs';
import { atomicWriteJson, loadJsonObject, settingsIntegrityCheck } from '../hosts/settings-core.mjs';
import { opencodeTarget, OWNED_VERDICT } from '../hosts/settings-opencode.mjs';
import {
  unwireClaudeExcludes, unwireClaudeSettings, unwireClaudeEnv, unwireClaudeListing,
} from '../hosts/settings-claude.mjs';
import {
  OPENCODE_SENTINEL, managedBlockRemove,
} from '../lib/managed-block-file.mjs';
import { printOut, printErr, writeText, isFile, isDir } from '../lib/fs.mjs';
import { isDict, jsonDumps } from '../lib/json.mjs';
import { sharedPaths } from '../lib/machine-dir.mjs';
import { archiveStore } from '../hosts/memory-files.mjs';
import { hostGlobalInstalls } from '../hosts/excludes.mjs';
import { isAbsolutePath } from '../lib/paths.mjs';

const hostSpec = (host) => HOSTS.find((h) => h.host === host);

/**
 * `shutil.rmtree(p, ignore_errors=True)`.
 *
 * `force: true` already swallows ENOENT; the try/catch is for everything else, which is what
 * `ignore_errors` swallows and `rmSync` throws. The behaviour this preserves is the one
 * `_install_uninstall` step 3 was written around: an ignored error can leave the directory
 * standing while the call reports success, which is why the survivors sweep exists at all.
 *
 * THE DIRECTORY TEST IS THE PORT, NOT A PRECAUTION, and it was missing until P3's unit tier
 * asked for it. `shutil.rmtree` REFUSES anything that is not a real directory: handed a file it
 * raises `NotADirectoryError`, handed a symlink it raises outright ("Cannot call rmtree on a
 * symbolic link"), and `ignore_errors=True` turns both into a no-op that leaves the thing on
 * disk. `rmSync(recursive, force)` deletes all three without complaint. The gap is destructive
 * in exactly one direction — the port removes what the reference preserves — and it is
 * REACHABLE: `installDeactivate`'s rollback calls this on `root/.geneseed-disabled`, so a user
 * with a plain FILE of that name at their install root loses it on the port and keeps it on the
 * reference. No cell can see this; nothing plants a file where a stash directory belongs.
 *
 * `lstatSync`, not `statSync`, so a symlink to a directory is refused as the reference refuses
 * it rather than followed.
 */
export function rmtreeQuiet(p) {
  try {
    if (!lstatSync(p).isDirectory()) return;
    rmSync(p, { recursive: true, force: true });
  } catch { /* ignore_errors=True, and the missing-path case lands here too */ }
}

/** `Path.unlink()` inside a `try: ... except OSError: pass`. */
function unlinkQuiet(p) {
  try { unlinkSync(p); } catch { /* best effort */ }
}

/**
 * `Path.rmdir()` — only ever called on a directory this code has just found empty.
 *
 * `rmdirSync`, not `rmSync(p, { recursive: false })`: the latter throws EISDIR on a
 * DIRECTORY, which is the only thing either caller ever hands it. Caught by the first
 * cross-implementation run of the group — every prune reported the directory as an owned
 * file that could not be removed, and the whole matrix came back INCOMPLETE.
 */
export function rmdirQuiet(p) {
  try { rmdirSync(p); } catch { /* best effort */ }
}

/** `not any(d.iterdir())` — and False for a path that is not a readable directory. */
export function isEmptyDir(p) {
  try { return readdirSync(p).length === 0; } catch { return false; }
}

/**
 * The ancestor climb `_uninstall_global`, `_claude_uninstall` and
 * `_opencode_project_uninstall` each write out inline, in the same four lines.
 *
 * Walking UP rather than clearing the immediate parent is the behaviour: it clears the nested
 * layout of a vendored skill folder (`skills/<name>/references/…`, `…/.claude-plugin/…`) as
 * well as a flat native one. Written once here where the Python has three copies — the three
 * are identical, and this is the half of the verb no cell could see before the `<dirs>`
 * column existed.
 *
 * The Python's loop has NO try/except: an `OSError` from `rmdir` propagates to the caller's
 * per-file handler and lands the file in `failed`. Reproduced exactly, so `rmdirQuiet` is
 * deliberately NOT what this calls.
 */
export function pruneAncestors(start, stop) {
  let d = start;
  while (d !== stop && isDir(d) && isEmptyDir(d)) {
    rmdirSync(d);
    d = path.dirname(d);
  }
}

/**
 * The manifest's `owned` list, unlinked one by one with the ancestor prune, returning
 * `[removed, failed, kept]`.
 *
 * One function because three callers share this loop:
 * `_uninstall_global` (rooted at the target), `_claude_uninstall` (rooted at the cfg dir) and
 * `_opencode_project_uninstall` (rooted at `.opencode/`, and the only one that PREFIXES its
 * failure strings) differ in the root and in the label, which are the two arguments. The
 * `victim.is_file()` guard is load-bearing rather than defensive: a manifest entry naming a
 * directory is SKIPPED, not recursed into, and `removed` counts only what actually went.
 *
 * `ownedWithin` first, the same containment boundary deactivate draws: the manifest is a file
 * on disk, and without it an `owned` entry of `../../.bashrc` was unlinked — and the prune
 * then climbed from ITS parent, which never meets `base`, removing empty directories as it went.
 *
 * Task 5 (O-1's uninstall half): `hashes` is the manifest's recorded `hashes` map (`hashesOf`,
 * `{}` for an older manifest — the constraint that keeps a hash-less install's behaviour
 * unchanged). Unless `force`, a rel whose `ownedState` reads `'modified'` is left on disk rather
 * than unlinked and lands in `kept`, not `failed` — it is not an error, the file just is not
 * Geneseed's to delete any more once the user has edited it. `'unknown'` and `'missing'` are
 * NOT `'modified'` and are unlinked exactly as before, so an older, hash-less manifest's
 * uninstall is byte-identical to today's.
 * @returns {[number, string[], string[]]}
 */
function unlinkOwned(base, owned, label = '', hashes = {}, force = false) {
  let removed = 0;
  const failed = [];
  const kept = [];
  for (const rel of ownedWithin(base, owned)) {
    const victim = path.join(base, rel);
    try {
      if (isFile(victim)) {
        if (!force && ownedState(base, rel, hashes) === 'modified') {
          kept.push(`${label}${rel}`);
          continue;
        }
        unlinkSync(victim);
        removed += 1;
        pruneAncestors(path.dirname(victim), base);
      }
    } catch (e) {
      // `f"{rel} ({e})"`. `str(OSError)` and an `Error.message` word the same fault
      // differently, and no cell can reach this: it needs a file that exists, is a file, and
      // cannot be unlinked. Recorded rather than papered over — the same standing item
      // `js/hosts/excludes.mjs` carries for its `could not remove <stub>` branch.
      failed.push(`${label}${rel} (${e && e.message ? e.message : e})`);
    }
  }
  return [removed, failed, kept];
}

/** The two WARNs every reversal prints when an owned file survives. Identical in all three. */
function warnSurvivors(failed) {
  printErr('[uninstall] WARN: could not remove '
    + `${failed.length} owned file(s): ${failed.join(', ')}\n`);
}

/**
 * The message a reversal prints for every rel `unlinkOwned` left on disk because the user had
 * edited it and `--force` was not given. Separate from `warnSurvivors`: a kept file is not an
 * error (nothing failed) — it is the user's now, exactly like a refused claim on re-emit, and
 * the uninstall completes around it. So the hint is `--force` on the uninstall itself, not a
 * retry: once it completes there is no install left to rerun against.
 */
function warnKept(kept) {
  printErr(`[uninstall] kept ${kept.length} file(s) you edited: ${kept.join(', ')}`
    + ' — they are yours now (uninstall with --force to delete edited files too)\n');
}

/** Only a FAILED unlink keeps the manifest and markers — a kept edit never does. */
function warnMarkersKept() {
  printErr('[uninstall] WARN: the manifest and markers were KEPT so '
    + '`geneseed uninstall` can be retried once the file(s) are '
    + 'unlocked/removable.\n');
}

/** The markers a completed reversal drops, in the Python's order. */
const REVERSAL_MARKERS = [GLOBAL_MANIFEST, '.geneseed-theme', '.geneseed-emit',
  '.geneseed-footprint', VERSION_MARKER];

/**
 * Drop one `instructions` entry, leave every other
 * key intact.
 *
 * `denyNames`, Task 4 (O-1): the denies this install's manifest records writing
 * (`skill_denies`) — remove `permission.skill[name]` for each one, but ONLY where the value is
 * still exactly `"deny"`, and drop the `skill` object once it is empty. Ownership comes from the
 * record, not the value; the value check on top guards a user who re-scoped a recorded name to
 * their own `"allow"`/`"ask"`. A
 * caller passing `[]` (every non-uninstall unwire — `installDeactivate`, same as
 * `permission.bash`) leaves `permission.skill` untouched, so a paused install keeps the model
 * blind to its skills rather than re-exposing them until the next `geneseed build`.
 *
 * The sweep runs even when the `instructions` entry is already gone — an uninstall after a
 * deactivate, which removed the entry but kept the denies (PR #241 review) — so either half
 * alone is a change, and only "neither" declines.
 *
 * `gates` is the manifest's `bash_gates` — the `permission.bash` keys an emit itself ADDED,
 * because they were absent when it ran. Uninstall once left all of them (some 45 keys:
 * `"git commit*": "ask"` and the push chain) in a file whose harness was gone, although the
 * record of having written them was right there. A recorded key goes only while it still reads
 * the verdict Geneseed writes for it (`OWNED_VERDICT`): the same two conditions under which a
 * pack-off rebuild takes one back (`reconcileOpencodePermission`), so a key the user re-scoped,
 * and any key that is not in the record — theirs from the start, or from an install older than
 * 5.2.0 — stays. An emptied `bash` object is dropped, as an emptied `skill` is; `permission`
 * itself is left, empty or not, as those two sweeps leave it. `[]` (deactivate) sweeps nothing:
 * a paused install keeps its gates, which is the fail-closed direction.
 *
 * A COMMENTED file — `opencode.json` or `.jsonc`, the extension does not matter — is not
 * rewritten and the user is told to do it by hand — the entry, the recorded denies still set
 * to `"deny"` AND the recorded gates still at Geneseed's verdict, each named: rewriting it
 * would drop the comments. That branch returns False, so the caller's `unmerged` reports
 * REALITY rather than intent.
 */
export function unmergeOpencodeJson(p, entry, denyNames = [], edit = null, gates = []) {
  const target = opencodeTarget(p);
  // Absent, unreadable (the Python's `except OSError: return False`) or not an object: decline.
  const { state, data: cfg, hadComments } = loadJsonObject(target);
  if (state !== 'ok') return false;
  const instr = cfg.instructions;
  const hasEntry = Array.isArray(instr) && instr.includes(entry);
  // The deny sweep does NOT hang off the entry: `installDeactivate` already dropped the entry
  // (and kept the denies), so an uninstall after a deactivate finds no entry but still owns them.
  const skill = isDict(cfg.permission) && isDict(cfg.permission.skill) ? cfg.permission.skill : null;
  const denies = skill ? denyNames.filter((n) => skill[n] === 'deny') : [];
  // `edit` is the manifest's `edit_asks`/`edit_shorthand` record, swept like `denyNames`: a
  // recorded key goes only while it still reads `"ask"`, and the user's blanket `"allow"` comes
  // back only when nothing but its `"*"` is left — a key the user added since keeps the object.
  const editObj = edit && isDict(cfg.permission) && isDict(cfg.permission.edit) ? cfg.permission.edit : null;
  const asks = editObj ? edit.asks.filter((k) => editObj[k] === 'ask') : [];
  const bash = isDict(cfg.permission) && isDict(cfg.permission.bash) ? cfg.permission.bash : null;
  const ours = bash
    ? gates.filter((k) => OWNED_VERDICT.has(k) && bash[k] === OWNED_VERDICT.get(k))
    : [];
  if (!hasEntry && !denies.length && !asks.length && !ours.length) return false;
  if (hadComments) {
    printOut(`[uninstall] ${path.basename(target)} has comments — not rewriting it.`
      + (hasEntry ? ` Remove this from its "instructions" by hand: ${jsonDumps(entry)}` : '')
      + (denies.length ? ` Remove these from its "permission.skill" by hand: `
        + `${denies.map((n) => jsonDumps(n)).join(', ')}` : '')
      + (asks.length ? ` Remove these from its "permission.edit" by hand: `
        + `${asks.map((k) => jsonDumps(k)).join(', ')}` : '')
      + (ours.length ? ` Remove these from its "permission.bash" by hand: `
        + `${ours.map((k) => jsonDumps(k)).join(', ')}` : '')
      + '\n');
    return false;
  }
  if (hasEntry) cfg.instructions = instr.filter((i) => i !== entry);
  for (const name of denies) delete skill[name];
  if (skill && denies.length && !Object.keys(skill).length) delete cfg.permission.skill;
  for (const k of ours) delete bash[k];
  if (ours.length && !Object.keys(bash).length) delete cfg.permission.bash;
  for (const k of asks) delete editObj[k];
  if (asks.length) {
    const left = Object.keys(editObj);
    if (!left.length) delete cfg.permission.edit;
    else if (edit.shorthand && left.length === 1 && editObj['*'] === edit.shorthand) cfg.permission.edit = edit.shorthand;
  }
  atomicWriteJson(target, cfg);
  return true;
}

/** Where the manifest says the managed block lives. */
export function claudeMdPath(cfg, managed) {
  const rel = ((managed && managed.claude_md) || {}).rel || 'CLAUDE.md';
  return resolvePath(path.join(cfg, rel));
}

/** A manifest's `managed` map, or `{}` — the Python's `isinstance(..., dict)` guard. */
export function managedOf(man) {
  return isDict(man.managed) ? man.managed : {};
}

/** A manifest's `owned` list, or `[]`. */
export function ownedOf(man) {
  return Array.isArray(man.owned) ? man.owned : [];
}

/**
 * Reverse a Claude-style install at `cfg`.
 *
 * The survivors gate is the part worth reading twice. A locked owned file must NOT take the
 * manifest and markers with it: the manifest is this install's only qualifying signal
 * (`claudeState` keys on it), so deleting it while a file survives would report the install
 * 'absent' and the retry the WARN promises would bounce off `cmdUninstall`'s own gate,
 * stranding the leftovers forever.
 */
export function claudeUninstall(cfg, archiveMemory, force = false) {
  const man = claudeReadManifest(cfg);
  const managed = managedOf(man);
  const [removed, failed, kept] = unlinkOwned(cfg, ownedOf(man), '', hashesOf(man), force);
  if (failed.length) warnSurvivors(failed);
  if (kept.length) warnKept(kept);
  const hooks = managed.settings_hooks || [];
  const sf = settingsFile(cfg, managed);
  const unwired = unwireClaudeSettings(sf, hooks, cfg);
  unwireClaudeExcludes(sf, managed.settings_excludes || []);
  unwireClaudeEnv(sf, managed.settings_env);
  unwireClaudeListing(sf, managed.settings_listing);
  // `autoMemoryEnabled: false` goes while it holds our value, so Claude Code's own memory comes back on.
  unwireClaudeListing(sf, managed.settings_memory);
  // The unwire is VERIFIED, not assumed: a commented settings file is never rewritten, so a
  // supposedly-uninstalled repo could keep firing Geneseed's hooks. Loud, never fatal.
  settingsIntegrityCheck(sf, managed, 'absent');
  // Always EXCISE, never whole-file delete: even where Geneseed created CLAUDE.md the user
  // may have added prose since. The file goes only if the excision leaves it empty.
  managedBlockRemove(claudeMdPath(cfg, managed));
  if (failed.length) warnMarkersKept();
  else for (const m of REVERSAL_MARKERS) unlinkQuiet(path.join(cfg, m));
  let archived = null;
  if (archiveMemory && isDir(path.join(cfg, 'memory'))) {
    archived = archiveStore(path.join(cfg, 'memory'));
  }
  // `unmerged` reports REALITY: hooks were recorded AND the unwire actually rewrote the file.
  return { removed, unmerged: Boolean(hooks.length) && unwired, archived, failed, kept };
}

/**
 * Reverse a global install at `target` via its manifest.
 *
 * Host-aware at the top, and that dispatch is the whole reason a Claude/Bob/OpenClaude global
 * install and an OpenCode one can share one entry point: the Claude family has no
 * opencode.json to unmerge and a settings.json plus a managed block instead.
 */
export function uninstallGlobal(target, archiveMemory, host = 'opencode', force = false) {
  if (CLAUDE_STYLE.includes(host)) return claudeUninstall(target, archiveMemory, force);
  const man = claudeReadManifest(target);
  const [removed, failed, kept] = unlinkOwned(target, ownedOf(man), '', hashesOf(man), force);
  if (failed.length) warnSurvivors(failed);
  if (kept.length) warnKept(kept);
  for (const d of ['agents', 'skills', 'plugins']) {
    const p = path.join(target, d);
    if (isDir(p) && isEmptyDir(p)) rmdirQuiet(p);
  }
  const unmerged = unmergeOpencodeJson(path.join(target, 'opencode.json'),
    path.join(target, 'AGENT.md').split(path.sep).join('/'), recordedDenies(man), recordedEdit(man),
    recordedGates(man));
  managedBlockRemove(path.join(target, OPENCODE_SENTINEL));
  if (failed.length) warnMarkersKept();
  else for (const m of REVERSAL_MARKERS) unlinkQuiet(path.join(target, m));
  let archived = null;
  if (archiveMemory && isDir(path.join(target, 'memory'))) {
    archived = archiveStore(path.join(target, 'memory'));
  }
  return { removed, unmerged, archived, failed, kept };
}

/**
 * The `instructions` entry to drop.
 *
 * A global install wires the ABSOLUTE posix path; a project install wires the relative
 * `…/AGENT.md` the emit recorded, read back off the live config so a bundle sub-dir layout
 * round-trips. `isAbsolutePath` and not `path.isAbsolute`: they disagree on Windows for a
 * ROOTLESS `/repo/AGENT.md`, which Python keeps and `path.isAbsolute` would have skipped.
 */
export function installAgentEntry(root, kind) {
  if (kind === 'global') {
    return path.join(root, 'AGENT.md').split(path.sep).join('/');
  }
  const cfg = mcpLoad(opencodeTarget(path.join(root, 'opencode.json')));
  return installAgentEntryOf(cfg.instructions);
}

/**
 * The DECISION half of `installAgentEntry`, split out so the corpus can drive it.
 *
 * A cell can only ever observe the entries a seeded `opencode.json` holds, and the shape
 * that separates the two `is_absolute` rules is a Windows ROOTLESS path — which a cell CAN
 * seed but whose answer then only differs on one platform, in one branch, with no other
 * observable effect. The former Python corpus drove the list directly; nothing does now.
 */
export function installAgentEntryOf(instr) {
  if (Array.isArray(instr)) {
    for (const e of instr) {
      if (typeof e === 'string' && !isAbsolutePath(e) && path.basename(e) === 'AGENT.md') return e;
    }
  }
  return 'AGENT.md';
}

/**
 * Reverse a per-repo OpenCode emit.
 *
 * ONLY WHAT THE EMIT RECORDED IS REMOVED, in both halves. `.opencode/` is unlinked file by file
 * off its manifest, so a hand-added agent or plugin under it survives. The portable bundle
 * beside it is unlinked file by file off the bundle's own list (`bundleFiles`,
 * `js/build/bundle.mjs`), so the user's own `agents/`, `skills/`, `laws/` or `AGENT.md` at the
 * repository root survive too. Both halves used to delete by directory, and a repository that
 * had such folders before the install lost them.
 *
 * `userOnly` names the watched directories this reversal emptied of everything recorded and
 * that still exist: what is left in them is the user's. `installUninstall` does not count them
 * as survivors. Counting them reported INCOMPLETE and advised a retry, with the manifest already
 * unlinked, and the retry then read `.opencode/` as a pre-manifest install and removed it whole.
 *
 * WITHOUT A RECORD the old shape still runs, for an install an older build made: no manifest
 * means `.opencode/` goes whole, and no bundle list means `laws`/`agents`/`skills` and
 * `AGENT.md` go whole. Two conditions fence it. The root must carry a bundle's own marker
 * (`.geneseed-theme` or the version file), the test `build` uses: `installState` calls a bare
 * `.opencode/` directory an install, and without the marker this reversal took a repository
 * Geneseed had already left, or never entered, for a pre-manifest install. And a root that has
 * the bundle list was made by a build that also writes the manifest, so a missing manifest
 * there is not a pre-manifest install and `.opencode/` is left alone.
 *
 * The entry is read BEFORE AGENT.md is deleted. Reading it after would find the wire
 * describing a file that no longer exists, which the fallback would then paper over with the
 * canonical spelling — and a bundle sub-dir layout would be left wired.
 */
function opencodeProjectUninstall(root, force = false) {
  const entry = installAgentEntry(root, 'project');
  let removed = 0;
  let failed = [];
  let kept = [];
  let man = null;
  const userOnly = [];
  const oc = path.join(root, '.opencode');
  const manifestPath = path.join(oc, GLOBAL_MANIFEST);
  const listed = bundleFiles(root);
  const legacy = isFile(path.join(root, '.geneseed-theme')) || isFile(path.join(root, VERSION_MARKER));
  if (isFile(manifestPath)) {
    man = claudeReadManifest(oc);
    [removed, failed, kept] = unlinkOwned(oc, ownedOf(man), '.opencode/', hashesOf(man), force);
    if (failed.length) warnSurvivors(failed);
    if (kept.length) warnKept(kept);
    // Survivors gate, mirroring the other two reversals: `_project_qualifies` keys off the
    // manifest, so deleting it while an owned file survives makes the install unfindable.
    // A kept (edited) file is not a survivor: it is the user's now, not this install's.
    if (!failed.length) {
      unlinkQuiet(manifestPath);
      if (isDir(oc) && isEmptyDir(oc)) rmdirQuiet(oc);
      else if (isDir(oc)) userOnly.push(oc);
    } else {
      warnMarkersKept();
    }
  } else if (isDir(oc)) {
    if (listed || !legacy) userOnly.push(oc);
    else { rmtreeQuiet(oc); removed += 1; }
  }
  if (listed) {
    const [n, bundleFailed] = unlinkOwned(root, listed, '', {}, true);
    removed += n;
    if (bundleFailed.length) {
      warnSurvivors(bundleFailed);
      failed = failed.concat(bundleFailed);
    } else {
      unlinkQuiet(path.join(root, SRC_DIRS_MARKER));
      for (const d of ['laws', 'agents', 'skills']) {
        if (isDir(path.join(root, d))) userOnly.push(path.join(root, d));
      }
    }
  } else if (legacy) {
    for (const d of ['laws', 'agents', 'skills']) {
      const p = path.join(root, d);
      if (isDir(p)) { rmtreeQuiet(p); removed += 1; }
    }
    const am = path.join(root, 'AGENT.md');
    if (isFile(am)) { unlinkQuiet(am); removed += 1; }
  } else {
    for (const d of ['laws', 'agents', 'skills']) {
      if (isDir(path.join(root, d))) userOnly.push(path.join(root, d));
    }
  }
  const unmerged = unmergeOpencodeJson(path.join(root, 'opencode.json'), entry,
    man ? recordedDenies(man) : [], man ? recordedEdit(man) : null,
    man ? recordedGates(man) : []);
  const result = { removed, unmerged, archived: null, userOnly };
  if (failed.length) result.failed = failed;
  if (kept.length) result.kept = kept;
  return result;
}

/** Where the manifest and the runtime stores live. */
function installDataDir(root, host = 'opencode', scope = 'global') {
  if (scope === 'project' && CLAUDE_STYLE.includes(host)) {
    return path.join(root, hostSpec(host).projectMarker);
  }
  return root;
}

/**
 * The dirs the reversal was supposed to have emptied.
 *
 * EXISTENCE is the retry signal, not emptiness: the reversals only `rmdir` a directory they
 * found empty, so a survivor here means either a locked file inside it or the `rmdir` itself
 * failing, and both are retry-worthy.
 */
export function ownedDirsFor(root, host, scope, data) {
  const dirs = [path.join(data, 'agents'), path.join(data, 'skills')];
  if (host === 'opencode') {
    if (scope === 'project') {
      dirs.push(path.join(root, '.opencode'), path.join(root, 'laws'));
    } else {
      dirs.push(path.join(data, 'plugins'));
    }
  }
  return dirs;
}

/**
 * Permanently remove the install at `root`, then de-list
 * it. Every op is best-effort and idempotent, so a partly-removed install can be retried.
 *
 * STEP 3 IS THE ONE WITH THE ARGUMENT IN IT. The ROOT markers are what the registry
 * self-prunes a row by, and dropping them while anything survived would make the install
 * unfindable and therefore unretriable — an OpenCode PROJECT install in particular carries no
 * manifest at the root, so `.geneseed-emit` is its only qualifying signal. The directory
 * sweep alone is not enough either: `ownedDirsFor` watches agents/skills (+ .opencode/laws/
 * plugins), so a locked owned file OUTSIDE those (Bob's `rules/geneseed.md`) would slip the
 * gate while the reversal kept its manifest, and deleting the root markers here would then
 * contradict that "KEPT" promise. The reversal's own `failed` list closes that hole.
 *
 * A KEPT file (Task 5: the user edited it, no `--force`) is the opposite case: it is the
 * user's now, exactly like a refused claim on re-emit, so it must NOT hold the install open —
 * a manifest kept for it left the install 'active' and the next `rebuild-all`/`update`
 * re-wired hooks into a repo the user had uninstalled. So a watched directory whose only
 * remaining files are kept ones is not a survivor, and `kept` never gates the markers; it is
 * returned so a caller (the web's remove) can name the files and the `--force` way out.
 */
export function installUninstall(root, host = 'opencode', scope = 'global', memory = 'keep',
  force = false) {
  if (!['keep', 'archive', 'delete'].includes(memory)) memory = 'keep';
  if (installState(root, host, scope) === 'absent') {
    return { ok: false, error: 'nothing installed here' };
  }
  const data = installDataDir(root, host, scope);
  // 1. The matching per-host reversal, then the disabled-state stash — its bytes are this
  //    install's, and they go with it.
  let summary;
  if (CLAUDE_STYLE.includes(host)) {
    summary = claudeUninstall(data, false, force);
    rmtreeQuiet(path.join(data, DISABLED_STASH, host));
  } else if (installKind(root) === 'global') {
    summary = uninstallGlobal(root, false, 'opencode', force);
    rmtreeQuiet(path.join(root, DISABLED_STASH));
  } else {
    summary = opencodeProjectUninstall(root, force);
    rmtreeQuiet(path.join(root, DISABLED_STASH));
  }
  // 2. Memory + notebook, independent of the owned-file removal above.
  const archived = [];
  for (const name of ['memory', 'notebook']) {
    const store = path.join(data, name);
    if (!isDir(store)) continue;
    if (memory === 'archive') archived.push(archiveStore(store));
    else if (memory === 'delete') rmtreeQuiet(store);
  }
  // 3. The root markers, but only once the reversal's dirs are actually gone.
  const failed = summary.failed || [];
  const kept = summary.kept || [];
  // `kept` rels are spelled relative to the reversal's own base: the cfg dir for the Claude
  // family, the root for OpenCode (whose project reversal already prefixes `.opencode/`).
  const keptAbs = new Set(kept.map((r) => path.join(CLAUDE_STYLE.includes(host) ? data : root, r)));
  // `userOnly`: a reversal that removed by record names the watched dirs it left holding only
  // the user's files (`opencodeProjectUninstall`).
  const userOnly = new Set(summary.userOnly || []);
  const survivors = ownedDirsFor(root, host, scope, data).filter((d) => existsSync(d)
    && !userOnly.has(d)
    && !(keptAbs.size && readdirSync(d, { recursive: true, withFileTypes: true })
      .every((e) => e.isDirectory() || keptAbs.has(path.join(e.parentPath, e.name)))));
  const withKept = (o) => (kept.length ? { ...o, kept } : o);
  if (survivors.length || failed.length) {
    if (survivors.length && !failed.length) {
      // With `failed` set the reversal already warned twice — no third overlapping WARN.
      printErr('[uninstall] WARN: could not fully remove the install — still present: '
        + `${survivors.join(', ')}. The install marker was KEPT so you can retry `
        + '`geneseed uninstall` once the file(s) are unlocked/removable.\n');
    }
    // `incomplete` names every reason the root markers stayed — directory survivors and a
    // failed unlink — deduped.
    const named = survivors.concat(failed);
    const out = withKept({
      ok: true,
      removed: summary.removed ?? 0,
      memory,
      incomplete: named.filter((f, i) => named.indexOf(f) === i),
    });
    if (archived.length) out.archived = archived;
    return out;
  }
  reconcileRootMarkers(root, host, scope);
  // 4. Tidy an emptied marker dir (.claude/.bob/.openclaude) so no husk lingers in the repo.
  if (data !== root && isDir(data) && isEmptyDir(data)) rmdirQuiet(data);
  const out = withKept({ ok: true, removed: summary.removed ?? 0, memory });
  if (archived.length) out.archived = archived;
  return out;
}

/**
 * `installUninstall`'s step 3 once nothing of THIS host's install survived: drop, rewrite or
 * keep the root markers depending on whether another host is still installed at `root`. Its
 * own function because the survivor argument below is the whole of it, and the caller must
 * only reach it after the reversal (step 1) has unlinked this host's own manifest/markers.
 */
function reconcileRootMarkers(root, host, scope) {
  // The root markers are ONE PER ROOT (`generate.mjs`'s "THE MARKER IS TRUSTED ONLY FOR ITS
  // OWN HOST") and `registryRoots` keeps a row alive only while `.geneseed-emit` exists there
  // — so in a repo sharing two project installs (`.claude/` + `.opencode/` at the same cwd,
  // last deploy wins the marker), deleting it unconditionally because THIS host is being
  // uninstalled would silently deregister the OTHER host's still-live install, regardless of
  // which host's name the marker happened to carry.
  //
  // Delete every marker ONLY when nothing else is installed here. Otherwise:
  //   - `.geneseed-emit` carries HOST IDENTITY (`EMIT_HOST_SCOPE`'s key names a (host, scope)
  //     pair) and `installProfile`/`migrateSurvey` trust it only for the host it names
  //     (`generate.mjs`'s own docblock). If it currently names the host just removed, REWRITE
  //     it to the survivor's own emit name — the same string `writeMarkers` (`driver.mjs`)
  //     would have written for that survivor — rather than deleting it and leaving the
  //     registry row to self-prune a live install. If it already names a survivor, it is
  //     already correct; leave it untouched.
  //   - `.geneseed-theme` and `VERSION_MARKER` carry NO host identity — a bare theme name and
  //     a version/fingerprint string — so there is no survivor value to rewrite them TO; the
  //     only question is whether they are THIS host's own litter to clear. At PROJECT scope
  //     `.geneseed-theme` here is OpenCode's alone: `driver.mjs`'s own comment says the
  //     claude/bob/openclaude project emits never write it, and `themeOfDir`'s host-narrowing
  //     (host-compat B1 round 3, `js/hosts/installs.mjs`) means no Claude-style sibling ever
  //     reads it either — so delete it only when OpenCode is the host being removed, and
  //     leave it for a Claude-style uninstall (it belongs to a surviving or absent OpenCode
  //     install either way, never to the host that just left). `VERSION_MARKER` is written at
  //     `cfgDir`, never bare `root`, by every PROJECT emit (`js/build/version.mjs`'s callers),
  //     so a project root never actually carries this file regardless of host — deleting it
  //     here is always a no-op there. At GLOBAL scope neither file is ever shared (each host
  //     owns its own config dir), so both are always this host's own and always safe to drop.
  // PROJECT scope uses `projectQualifies` (the same predicate `uninstallResolve` already
  // trusts for exactly this question), never `installState`: `installState`'s OpenCode
  // branch answers 'active' off a bare `.opencode/` DIRECTORY's existence alone, with no
  // manifest or marker check, so an unrelated non-Geneseed `.opencode/` sitting next to a
  // real Claude install would read as a "surviving" OpenCode install and keep the marker
  // alive for a host that was never actually here.
  const survivor = HOSTS.find(({ host: h }) => h !== host && (
    scope === 'project'
      ? projectQualifies(root, h)
      // GLOBAL: each host owns a distinct config dir, so no two hosts' global installs ever
      // share a root — this can only match THIS host's own global install, and by the time
      // execution reaches here (step 3) step 1 has already unlinked THIS host's own
      // manifest/markers, so the lookback never mistakes its own just-removed install for a
      // surviving sibling.
      : installState(root, h, scope) !== 'absent'
  ));
  if (!survivor) {
    for (const m of ['.geneseed-emit', '.geneseed-theme', VERSION_MARKER]) {
      unlinkQuiet(path.join(root, m));
    }
  } else {
    const markerScope = emitHostScopeOf(root);
    if (markerScope !== null && markerScope[0] === host) {
      const survivorEmit = [...EMIT_HOST_SCOPE.entries()]
        .find(([, hs]) => hs[0] === survivor.host && hs[1] === scope)?.[0];
      if (survivorEmit) {
        writeText(path.join(root, '.geneseed-emit'), `${survivorEmit}\n`);
      } else {
        // Defensive: every (host, scope) pair in `HOSTS` has an `EMIT_HOST_SCOPE` entry, so
        // this should be unreachable — but silently leaving a marker naming the just-removed
        // host would deregister the survivor exactly as before, so it is loud instead of quiet.
        printErr(`[uninstall] WARN: could not resolve an emit name for the surviving `
          + `${survivor.host}:${scope} install here — the shared .geneseed-emit marker still `
          + `names ${host}, which was just removed. Re-run \`geneseed rebuild-all\` or `
          + `re-emit ${survivor.host} to refresh it.\n`);
      }
    }
    if (scope === 'global' || host === 'opencode') unlinkQuiet(path.join(root, '.geneseed-theme'));
    unlinkQuiet(path.join(root, VERSION_MARKER));
  }
}

/**
 * Does `root` carry a REAL Geneseed project install?
 *
 * The marker dir exists, is not the host's global seen from its parent (`isHostGlobalDir`, the
 * `installTargets` aliasing guard — the default `~/.claude` too, under `$CLAUDE_CONFIG_DIR`),
 * and shows Geneseed's own tracks: the manifest, or the
 * root `.geneseed-emit` naming this host's project emit for a pre-manifest legacy install.
 * A bare non-Geneseed `.claude/` is very common and must never hijack the resolve.
 */
export function projectQualifies(root, host) {
  const spec = hostSpec(host);
  const cfg = path.join(root, spec.projectMarker);
  if (!isDir(cfg)) return false;
  try {
    if (isHostGlobalDir(host, cfg)) return false;
  } catch { /* best effort */ }
  if (isFile(path.join(cfg, GLOBAL_MANIFEST))) return true;
  const hs = emitHostScopeOf(root);
  return Boolean(hs) && hs[0] === host && hs[1] === 'project';
}

/**
 * (host, scope, root), or null.
 *
 * Precedence, most-specific first, and the ORDER of the first two is the subtle one: `~/.claude`
 * is NAMED like a project marker and is the global install, never `claude:project` rooted at
 * `$HOME`, so the global-config-dir case is checked before the marker-name case.
 *
 *   1. `--target` IS a host's global (`isHostGlobalDir`: its env-resolved dir, its default
 *      `~/<marker>`, or a dir whose emit marker names that host's `-global` emit).
 *   2. `--target` IS a project marker dir itself (…/.claude) — root is its parent.
 *   3. `--target` (as a root) carries a Geneseed project install.
 *   4. `--target` given and unrecognised — null, and the caller reports it.
 *   5. No `--target`: the cwd, then the one global install on the machine, else the OpenCode
 *      global config dir (`cmdUninstall` refuses when there are several).
 */
export function uninstallResolve(targetArg) {
  const globalHit = (p) => {
    for (const spec of HOSTS) {
      try {
        if (isHostGlobalDir(spec.host, p)) return [spec.host, 'global', p];
      } catch { continue; }
    }
    return null;
  };
  const projectHit = (root) => {
    for (const spec of HOSTS) {
      if (projectQualifies(root, spec.host)) return [spec.host, 'project', root];
    }
    return null;
  };
  if (targetArg) {
    const p = resolvePath(expanduser(targetArg));
    const hit = globalHit(p);
    if (hit) return hit;
    for (const spec of HOSTS) {
      if (path.basename(p) === spec.projectMarker && isDir(p)
          && projectQualifies(path.dirname(p), spec.host)) {
        return [spec.host, 'project', path.dirname(p)];
      }
    }
    return projectHit(p);
  }
  // `.resolve()` so the cwd fallback matches every other branch and the registry, which
  // stores resolved paths — a short-form (8.3) cwd, as Windows CI hands back for %TEMP%,
  // would otherwise return a root that LOOKS different from the identical directory.
  const hit = projectHit(resolvePath(process.cwd()));
  if (hit) return hit;
  // The one global install on this machine, whatever its host: a Claude-only machine used to
  // resolve to the empty OpenCode dir. With none, or several, the OpenCode dir stays the
  // answer; `cmdUninstall` refuses the several case before it acts on it.
  const globals = globalInstalls();
  if (globals.length === 1) return [globals[0][0], 'global', globals[0][1]];
  return ['opencode', 'global', opencodeConfigDir()];
}

/**
 * `[host, configDir]` for each host's global dir that holds an install (`installState` not
 * absent) — the candidates a bare `uninstall` chooses from. The walk is `hostGlobalInstalls`
 * (`hosts/excludes.mjs`), its one owner; `version` and `diff` call it with their own marker.
 */
export function globalInstalls() {
  return hostGlobalInstalls((host, dir) => installState(dir, host, 'global') !== 'absent');
}

/**
 * The PROJECT installs still on record.
 *
 * A global uninstall never cascades: each project install is self-contained, its hook
 * commands invoke the shared checkout by absolute path rather than anything under the global
 * config dir. The registry is the only place a project install outside the cwd can be
 * rediscovered from, and the just-removed root is excluded.
 */
function survivingProjectInstalls(removedRoot) {
  const rroot = resolvePath(removedRoot);
  const out = [];
  for (const [host, scope, root] of registeredTargets()) {
    if (scope !== 'project') continue;
    try { if (resolvePath(root) === rroot) continue; } catch { /* best effort */ }
    out.push([host, scope, root]);
  }
  return out;
}

/** Informational, never a cascade. */
function printSurvivingProjectInventory(removedRoot) {
  const survivors = survivingProjectInstalls(removedRoot);
  if (!survivors.length) return;
  printOut(`[uninstall] ${survivors.length} project install(s) remain — the global removal `
    + 'does not affect them (each is self-contained):\n');
  for (const [host, scope, root] of survivors) {
    printOut(`  - ${root} (${host}:${scope}) — remove with: `
      + `geneseed uninstall --target "${root}" --yes\n`);
  }
}

/**
 * One message per ADDITIONAL host at the same root.
 *
 * A repo can carry `.opencode/`, `.claude/` and `.bob/` side by side and `uninstall` only ever
 * removes the one it resolved to, so a repeat run needs to know there is more to do.
 */
function printOtherHostHits(root, removedHost) {
  for (const spec of HOSTS) {
    if (spec.host !== removedHost && projectQualifies(root, spec.host)) {
      printOut(`[uninstall] also found ${spec.host}:project here — run \`geneseed `
        + 'uninstall` again to remove it.\n');
    }
  }
}

/** D8: where the tier lives, and that no uninstall touches it. Silent when there is none. */
function printSharedTier() {
  try {
    const { root } = sharedPaths();
    if (isDir(root)) {
      printOut(`[uninstall] the shared tier at ${root} is never touched, even by the last host; `
        + 'delete it by hand if you want it gone.\n');
    }
  } catch { /* no home directory: no tier to name */ }
}

/**
 * The printing is the loud half and the deletions are the quiet one; the cells gate both. The
 * inventory at the end is informational in the strict sense — a global uninstall never
 * touches a project install, and saying so is the only thing those two branches do.
 */
export function cmdUninstall(args) {
  const hit = uninstallResolve(args.target);
  if (hit === null) {
    // `uninstallResolve(null)` never returns null — it falls back to the OpenCode global
    // default — so reaching here means `--target` was given and was not recognised.
    const targetDesc = resolvePath(expanduser(args.target));
    printErr(`[uninstall] no Geneseed install detected at ${targetDesc}.\n`
      + '[uninstall] pass --target <repo> for a project install (.opencode/.claude/'
      + '.bob/.openclaude) or --target <config dir> for a global one.\n');
    return 1;
  }
  const [host, scope, root] = hit;
  // No `--target` and more than one global install: which one is meant is a guess, and this
  // verb deletes. Refused before anything is printed as a target, `--yes` or not.
  if (!args.target && scope === 'global') {
    const globals = globalInstalls();
    if (globals.length > 1) {
      printErr(`[uninstall] ${globals.length} global installs found, and no --target names one. `
        + 'Run one of:\n'
        + globals.map(([h, d]) => `  geneseed uninstall --target "${d}"   (${h}:global)\n`).join(''));
      return 2;
    }
  }
  if (installState(root, host, scope) === 'absent') {
    const where = scope === 'project' && host !== 'opencode'
      ? ` under ${hostSpec(host).projectMarker}/` : '';
    printErr(`[uninstall] no ${host}:${scope} Geneseed install at ${root} `
      + `(no ${GLOBAL_MANIFEST}${where}).\n`);
    return 1;
  }
  const data = installDataDir(root, host, scope);
  const stores = ['memory', 'notebook'].filter((n) => isDir(path.join(data, n)));
  printOut(`[uninstall] target: ${root} (${host}:${scope})\n`);
  // The file the summary names: the one the uninstall really rewrites (settings.local.json,
  // Antigravity's hooks.json), read before the manifest goes.
  let cfgfile = host === 'opencode' ? 'opencode.json' : 'settings.json';
  if (CLAUDE_STYLE.includes(host)) {
    // Not always settings.json: a Claude/OpenClaude PROJECT install wires settings.local.json
    // (host-compat B4) — read back from the manifest `settingsFile` already resolves, rather
    // than restate the rule here a second time.
    const cfgForSf = claudeCfg(root, scope, host);
    const sfName = path.basename(settingsFile(cfgForSf, managedOf(claudeReadManifest(cfgForSf))));
    cfgfile = sfName;
    printOut('[uninstall] removes: agents/, skills/, markers, the '
      + `${hostSpec(host).agentFile} managed block, and Geneseed's `
      + `${sfName} hooks/excludes (your own keys/hooks are kept).\n`);
  } else if (scope === 'global') {
    printOut('[uninstall] removes: AGENT.md, the AGENTS.md managed block, agents/, skills/, '
      + 'plugins/, markers, and the opencode.json instructions entry.\n');
  } else {
    printOut('[uninstall] removes: AGENT.md, .opencode/, laws/, agents/, skills/, and the '
      + 'opencode.json instructions entry.\n');
  }
  printOut('[uninstall] memory/ and notebook/ are kept in place (never deleted here)'
    + (stores.length ? ' — --archive-memory sets both aside.' : '.') + '\n');
  if (scope === 'global') printSharedTier();
  if (stores.length && args.archiveMemory) {
    printOut(`[uninstall] ${stores.join(' + ')}: will be ARCHIVED to a sibling `
      + 'archived-<name>/<timestamp>/ (never deleted)\n');
  }
  if (!args.yes) {
    if (!process.stdin.isTTY) {
      printErr('[uninstall] refusing to proceed without --yes (non-interactive).\n');
      return 1;
    }
    if (!confirm('Proceed with uninstall?', false)) {
      printOut('[uninstall] cancelled — nothing removed.\n');
      return 0;
    }
  }
  const memory = args.archiveMemory ? 'archive' : 'keep';
  const s = installUninstall(root, host, scope, memory, Boolean(args.force));
  if (!(s.ok ?? true)) {
    printErr(`[uninstall] failed: ${s.error || 'unknown error'}\n`);
    return 1;
  }
  const archived = s.archived || [];
  const mem = archived.length ? `archived -> ${archived.join(', ')}` : 'kept in place';
  if (s.incomplete && s.incomplete.length) {
    printOut(`[uninstall] INCOMPLETE — removed ${s.removed} file(s), but `
      + `${s.incomplete.length} item(s) survived (see the WARN above); `
      + 'the install marker was kept — retry `geneseed uninstall` once they\'re '
      + `removable. ${cfgfile} updated where needed; memory/notebook ${mem}.\n`);
  } else {
    const keptNote = s.kept ? `, kept ${s.kept.length} you edited` : '';
    printOut(`[uninstall] done — removed ${s.removed} file(s)${keptNote}; ${cfgfile} updated where `
      + `needed; memory/notebook ${mem}. Start a new session to apply.\n`);
  }
  if (scope === 'global') printSurvivingProjectInventory(root);
  else if (scope === 'project') printOtherHostHits(root, host);
  return 0;
}
