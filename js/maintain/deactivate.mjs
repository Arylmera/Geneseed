/**
 * Activation — the reversible half of an uninstall: `installDeactivate` / `installReactivate`
 * and their Claude-style twins, which `js/web/actions.mjs`'s `apiInstallToggle` drives.
 *
 * MOVED OUT OF `js/maintain/uninstall.mjs` (RF9), code unchanged. Deactivate is
 * `_uninstall_global` with `move` where it has `unlink`, plus an inverse, so it shares that
 * module's private helpers (`pruneAncestors`, `claudeMdPath`, `managedOf`, `ownedOf`,
 * `installAgentEntry`, `unmergeOpencodeJson`, `rmtreeQuiet`, …). It IMPORTS them rather than
 * copying them, so the owned-file walk and the ancestor prune still have one home. The edge
 * runs one way only: this module imports `uninstall.mjs`, which imports nothing back.
 *
 * NO SPAWN, for the reason `uninstall.mjs` gives: every operation here is a filesystem call,
 * and `ALLOWED_SPAWNS` in `tests/unit/hook_cli.test.mjs` has no row for this module.
 */
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import path from 'node:path';

import { hookRunnerEntry } from '../hosts/shim.mjs';
import {
  claudeCfg, claudeReadManifest, doctrinesOfDir, excludedRulesOfDir, gatesOfDir, installKind,
  installState,
} from '../hosts/installs.mjs';
import {
  CLAUDE_STYLE, DISABLED_STASH, GLOBAL_MANIFEST, VERSION_MARKER, settingsFile,
} from '../hosts/hosts.mjs';
import { ownedWithin } from '../hosts/owned.mjs';
import { atomicWriteJson, loadJsonObject, settingsIntegrityCheck } from '../hosts/settings-core.mjs';
import {
  mergeClaudeSettings, wireClaudeExcludes, unwireClaudeExcludes, unwireClaudeSettings,
  wireClaudeEnv, unwireClaudeEnv, wireClaudeListing, unwireClaudeListing,
} from '../hosts/settings-claude.mjs';
import { opencodeTarget } from '../hosts/settings-opencode.mjs';
import {
  OPENCODE_SENTINEL, managedBlockRead, managedBlockRemove, managedBlockWrite, opencodeSentinelWrite,
} from '../lib/managed-block-file.mjs';
import { printOut, readText, writeText, isFile, isDir, isOsError } from '../lib/fs.mjs';
import { indexOfDeepEqual, isDict, jsonDumps, deepEquals } from '../lib/json.mjs';
import { comparePaths } from '../lib/paths.mjs';
import {
  claudeMdPath, installAgentEntry, isEmptyDir, managedOf, ownedOf, pruneAncestors, rmdirQuiet,
  rmtreeQuiet, unmergeOpencodeJson,
} from './uninstall.mjs';

// ---- P6i: ACTIVATION — the reversible half ---------------------------------------------
//
// Deactivate turns an install OFF without deleting a byte: every owned artifact MOVES into a
// sibling stash and the wiring is dropped. Reactivate moves the same bytes back. The stash
// dir's PRESENCE is the disabled flag and its CONTENTS are the restore source — there is no
// recorded JSON state that could drift from the filesystem, which is the design decision the
// whole port has to preserve rather than improve on.
//
// ALL-OR-NOTHING IS THE PROPERTY, and it is the one a port breaks silently. A move that fails
// puts every earlier move back and reports, leaving the install fully `active`; a port that
// merely stopped on the failure would leave a half-gutted config dir that neither state
// answers for. `tests/unit/web_api.test.mjs`'s `deactivate rolls back on a failed move`
// drives it with a file planted where the stash dir belongs, which fails the FIRST move; the
// former web matrix's SECOND-move collision (a manifest naming a file AND its parent
// directory) has no successor.

/**
 * Move a file or dir, refusing an existing destination.
 *
 * THE REFUSAL IS THE CONTRACT, not a safety net: the stash is what a reactivate restores
 * FROM, so silently overwriting a destination would destroy the only copy of whatever was
 * already there. The caller catches and rolls back.
 *
 * `raise FileExistsError(dst)` is a SINGLE-ARGUMENT OSError, whose `str()` is just the path,
 * and the caller interpolates it into the `failed` list a cell compares byte for byte — so
 * the message is reproduced exactly here. Node's own fs errors word themselves completely
 * differently (`EEXIST: file already exists, rename 'a' -> 'b'` against Python's
 * `[Errno 17] File exists: 'b'`); that divergence is real, declared, and unreachable from
 * any cell, exactly as `unlinkOwned`'s is — the only arm a seeded world can reach is this
 * one, which is why this one is exact.
 *
 * `renameSync`, not a copy-then-delete: `shutil.move` falls back to a copy across
 * filesystems, and the stash is a SIBLING inside the same root, so there is no device to
 * cross by construction.
 */
function moveTree(src, dst) {
  if (existsSync(dst)) {
    throw Object.assign(new Error(String(dst)), { code: 'EEXIST' });
  }
  mkdirSync(path.dirname(dst), { recursive: true });
  renameSync(src, dst);
}

/**
 * Which kind of install a stash holds, from its CONTENTS.
 *
 * There is no recorded tag, on purpose. A project stash carries `.opencode/`; a global one
 * carries the moved owned files. `null` for an empty or missing stash.
 */
function stashedKind(root) {
  const stash = path.join(root, DISABLED_STASH);
  if (isDir(path.join(stash, '.opencode'))) return 'project';
  if (isDir(stash) && !isEmptyDir(stash)) return 'global';
  return null;
}

/**
 * The disabled install's CONTENT was re-created live.
 *
 * The user ran `build`/`upgrade` while disabled. The live signal is KIND-SPECIFIC and the
 * stashed kind is what picks it: a global deactivate moves AGENT.md aside (leaving the
 * manifest marker, so `installKind` still answers 'global' and would false-positive on its
 * own), a project deactivate leaves AGENT.md alone and moves `.opencode/`.
 */
function installRelive(root) {
  if (stashedKind(root) === 'project') return isDir(path.join(root, '.opencode'));
  return isFile(path.join(root, 'AGENT.md'));
}

/** The rels to move aside, `ownedWithin`-guarded. */
function installMoveList(root, kind) {
  let rels;
  if (kind === 'project') {
    rels = ['.opencode'];
  } else {
    rels = ownedOf(claudeReadManifest(root)).filter((r) => r !== VERSION_MARKER);
  }
  return ownedWithin(root, rels);
}

/**
 * Put back JUST the AGENT.md `instructions` entry.
 *
 * Deliberately a minimal inline re-add rather than the emit's own merge, whose side effects
 * (adding `permission` and `lsp: true` when absent) would clobber values the user may have
 * set since the install was disabled. A commented file is not rewritten — the same
 * refusal `unmergeOpencodeJson` makes — but here the files have ALREADY been restored, so it
 * tells the operator what to add rather than failing the whole reactivate. That asymmetry is
 * the reference's and is gated per side.
 */
function installReaddEntry(target, entry) {
  if (!existsSync(target)) {
    atomicWriteJson(target, { $schema: 'https://opencode.ai/config.json', instructions: [entry] });
    return true;
  }
  const { state, data: cfg, hadComments } = loadJsonObject(target);
  if (state !== 'ok') return false;            // unreadable (except OSError), or not an object
  const instr = Array.isArray(cfg.instructions) ? cfg.instructions : [];
  if (indexOfDeepEqual(instr, entry) >= 0) return false;
  if (hadComments) {
    printOut(`[activate] ${path.basename(target)} has comments — not rewriting it. Add this `
      + `to its "instructions" by hand: ${jsonDumps(entry)}\n`);
    return false;
  }
  cfg.instructions = [...instr, entry];
  atomicWriteJson(target, cfg);
  return true;
}

/**
 * `sorted(stash.rglob('*'))` with the directories dropped.
 *
 * `comparePaths`, not a bare sort: Windows compares paths case-folded and POSIX does not, and
 * the order here decides which collision is reported first in `failed`. Sorting the files
 * alone is the same order as sorting everything and skipping dirs afterwards, which is what
 * the Python does. `isDir` rather than the dirent flag, so a symlinked directory is recursed
 * into exactly as `is_dir()` follows it.
 */
function stashFiles(stash) {
  const out = [];
  const walk = (d) => {
    let ents;
    try { ents = readdirSync(d); } catch { return; }
    for (const name of ents) {
      const full = path.join(d, name);
      if (isDir(full)) walk(full);
      else out.push(full);
    }
  };
  walk(stash);
  return out.sort(comparePaths);
}

/** `rel.as_posix()` for a path already known to be relative. */
const asPosix = (rel) => rel.split(path.sep).join('/');

/**
 * The move-with-rollback loop `installDeactivate` and `claudeDeactivate` each wrote out
 * inline: move every `rel` from `srcBase` to `dstBase`, and on the first failure put every
 * earlier move back onto `srcBase` before reporting it. All-or-nothing is the property
 * (see the P6i note above `moveTree`), so a caught failure never leaves a partial move
 * standing even though this function itself takes no side action on failure beyond the
 * rollback — cleaning up the now-empty stash is the caller's, because the two hosts name
 * their stash differently (`rmtreeQuiet(stash)` plain, `cleanHostStash(cfg, host)` tagged).
 *
 * Returns `{ done }` on a clean run, or `{ done, failed }` once a move has failed and been
 * rolled back — `done` stays the moved-so-far list either way, which is what `rolled_back:
 * done.length` in both callers reports.
 */
function moveAll(srcBase, dstBase, rels) {
  const done = [];
  for (const rel of rels) {
    const src = path.join(srcBase, rel);
    if (!existsSync(src)) continue;   // a manifest entry already gone — nothing to move
    try {
      moveTree(src, path.join(dstBase, rel));
      done.push(rel);
    } catch (e) {
      if (!isOsError(e)) throw e;
      for (const r of [...done].reverse()) {
        try { renameSync(path.join(dstBase, r), path.join(srcBase, r)); } catch { /* OSError */ }
      }
      return { done, failed: [`${rel} (${e.message})`] };
    }
  }
  return { done };
}

/**
 * The stash-restore loop `installReactivate` and `claudeReactivate` each wrote out inline:
 * move every file under `stash` back onto `base`, by its relative path. `skip`, when given,
 * is one relative-posix path to leave untouched — `claudeReactivate`'s
 * `_claude_md_block.txt`, which holds the managed block's TEXT and is restored separately by
 * `managedBlockWrite` rather than a raw file move, because it is not a file that belongs
 * verbatim at that relative path.
 *
 * NEVER deletes the stash while anything is unrestored: a destination collision is a
 * leftover, reported rather than clobbered, so a retry has something left to restore from.
 */
function restoreAll(stash, base, skip = null) {
  const leftovers = [];
  let moved = 0;
  for (const src of stashFiles(stash)) {
    const rel = path.relative(stash, src);
    if (skip && asPosix(rel) === skip) continue;
    const dst = path.join(base, rel);
    if (existsSync(dst)) {
      // NEVER delete the stash while anything is unrestored — skip, keep, report.
      leftovers.push(asPosix(rel));
      continue;
    }
    mkdirSync(path.dirname(dst), { recursive: true });
    renameSync(src, dst);
    moved += 1;
  }
  return { leftovers, moved };
}

/**
 * Turn an OpenCode install off without deleting a byte.
 *
 * The config edit is the LAST step and the only non-move mutation, so a move failure rolls
 * back cleanly with the `instructions` entry still intact. The prune climbs from each moved
 * file's PARENT so a `skills/<name>/` husk goes too — the half of this function no file
 * snapshot can see, and the reason the former web matrix grew a `<dirs>` column in P6i.
 */
export function installDeactivate(root, host = 'opencode', scope = 'global') {
  if (CLAUDE_STYLE.includes(host)) return claudeDeactivate(root, scope, host);
  if (installState(root) !== 'active') {
    return { ok: false, error: `install is not active (${installState(root)})` };
  }
  const kind = installKind(root);
  const target = opencodeTarget(path.join(root, 'opencode.json'));
  // Caught UP FRONT, before any file moves: a commented file cannot be rewritten without
  // dropping the user's comments, so refuse and move NOTHING. By comments, not by extension:
  // the unmerge below refuses a commented `opencode.json` too, and a guard that let one
  // through would move every file and leave the `instructions` entry pointing at nothing.
  if (loadJsonObject(target).hadComments) {
    return { ok: false,
      error: `${path.basename(target)} has comments — refusing to rewrite it. `
        + 'Disable by hand or remove the comments first.' };
  }
  const stash = path.join(root, DISABLED_STASH);
  const { done, failed } = moveAll(root, stash, installMoveList(root, kind));
  if (failed) {
    rmtreeQuiet(stash);
    return { ok: false, failed, rolled_back: done.length };
  }
  unmergeOpencodeJson(path.join(root, 'opencode.json'), installAgentEntry(root, kind));
  // The sentinel goes too, or a disabled install keeps the user's ~/.claude/CLAUDE.md from loading.
  if (kind === 'global') managedBlockRemove(path.join(root, OPENCODE_SENTINEL));
  for (const rel of done) pruneAncestors(path.dirname(path.join(root, rel)), root);
  return { ok: true, kind, moved: done.length };
}

/** The inverse. */
export function installReactivate(root, host = 'opencode', scope = 'global') {
  if (CLAUDE_STYLE.includes(host)) return claudeReactivate(root, scope, host);
  if (installState(root) !== 'disabled') {
    return { ok: false, error: `install is not disabled (${installState(root)})` };
  }
  const stash = path.join(root, DISABLED_STASH);
  const target = opencodeTarget(path.join(root, 'opencode.json'));
  // The re-emit-while-disabled guard: discard the now-stale snapshot rather than clobber the
  // fresh files, ensure the entry is present, and SAY SO. `installRelive`, not `installKind`
  // — a global deactivate leaves the manifest marker behind, so the kind test would lie here.
  if (installRelive(root)) {
    const kind = installKind(root) || 'global';
    rmtreeQuiet(stash);
    installReaddEntry(target, installAgentEntry(root, kind));
    return { ok: true,
      note: 'install was re-created while disabled; discarded the stashed snapshot' };
  }
  const { leftovers, moved } = restoreAll(stash, root);
  if (leftovers.length) return { ok: false, failed: leftovers, moved };
  const kind = installKind(root) || 'global';
  installReaddEntry(target, installAgentEntry(root, kind));
  if (kind === 'global') opencodeSentinelWrite(root);
  rmtreeQuiet(stash);
  return { ok: true, kind, moved };
}

// ---- the Claude-style fork (Claude · IBM Bob · OpenClaude) ---------------------------
//
// A Claude-style install has NO `instructions` array — the harness reaches the host through
// the CLAUDE.md managed block and the settings.json hooks. So the reversal is three moving
// parts instead of one: stash the owned agents/skills, EXCISE the managed block (stashing its
// content for an exact restore), and unwire the recorded hook groups. The stash lives under a
// host-TAGGED subdir so one root carrying both an OpenCode and a Claude install can disable
// each independently.

/**
 * Drop this host's stash and the parent if it empties.
 *
 * So 'disabled' never lingers as an empty marker, and a same-root other-host stash is left
 * standing.
 */
function cleanHostStash(cfg, host = 'claude') {
  rmtreeQuiet(path.join(cfg, DISABLED_STASH, host));
  const parent = path.join(cfg, DISABLED_STASH);
  if (isDir(parent) && isEmptyDir(parent)) rmdirQuiet(parent);
}

/**
 * Re-merge the canonical hooks and RECORD the claims.
 *
 * Threading the manifest's recorded claims through is what prunes stale groups; writing the
 * resulting set back is what keeps a group re-added after an interpreter or checkout move
 * from being orphaned at uninstall. The manifest rewrite is atomic through a sibling temp
 * file and swallows its own OSError, exactly as the reference does — a failed bookkeeping
 * write must not fail the reactivate that has already moved every file back.
 */
function remergeClaudeHooks(cfg, root = cfg, host = 'claude') {
  const data = claudeReadManifest(cfg);
  const managed = managedOf(data);
  // `hookOpts` is the one argument `mergeClaudeSettings` will not default, and it is right
  // not to: there is no computable fallback for the runner/entry the shim bakes. The
  // emitter's own originator is imported rather than restated — a reactivate that wired a
  // different shim path would point every re-added hook at a file the emitter never writes.
  // The pack selection is read back off the reactivated carrier, not defaulted: a reactivate
  // that re-wired the git-gate into an install whose owner had turned the process pack off
  // would put the boundary back at odds with the prompt. `null` (no marker) keeps the gate.
  //
  // ⚠ THE CARRIER IS NOT ALWAYS UNDER `cfg`, WHICH IS WHY `root` IS A SECOND PARAMETER. On a
  // PROJECT install `cfg` is `<repo>/.claude` and the carrier is `<repo>/CLAUDE.md`, so
  // reading `cfg` alone answered `null` for every project reactivate and re-wired the gate
  // unconditionally (fail-closed, so not a hole — but wrong, and it made the toggle one-way
  // for project installs). `root` first, `cfg` second: on a global install the two are the
  // same directory anyway. Both silent ⇒ `null` ⇒ the gate stays.
  // Both reads are narrowed to `host`'s OWN carrier (host-compat B1): in a repo shared with
  // another Claude-style host, an un-narrowed scan can answer with a SIBLING host's carrier —
  // the same failure `installProfile` had, reached here because `root` is the shared repo.
  const doctrines = doctrinesOfDir(root, host) ?? doctrinesOfDir(cfg, host);
  // Same two-carrier read for the second axis, and its own default: an absent line means
  // NOTHING excluded, so a reactivate can only ever restore a gate, never remove one.
  const excluded = excludedRulesOfDir(root, host).length ? excludedRulesOfDir(root, host)
    : excludedRulesOfDir(cfg, host);
  // `host` reaches the group builder: a Bob reactivate must re-wire Gemini-named groups.
  // The gate switches, the same two-carrier read: a gate is off only when a carrier says so,
  // so a reactivate never disarms an install that did not ask for it.
  const [atRoot, atCfg] = [gatesOfDir(root, host), gatesOfDir(cfg, host)];
  const gates = Object.fromEntries(Object.keys(atRoot).map((k) => [k, atRoot[k] && atCfg[k]]));
  const [, claims] = mergeClaudeSettings(settingsFile(cfg, managed),
    managed.settings_hooks ?? null, hookRunnerEntry(), doctrines, excluded, host, cfg,
    gates);
  // `and data` — a manifest that did not parse is not one to write back.
  if (!deepEquals(claims, managed.settings_hooks ?? null) && Object.keys(data).length > 0) {
    managed.settings_hooks = claims;
    data.managed = managed;
    try {
      atomicWriteJson(path.join(cfg, GLOBAL_MANIFEST), data);
    } catch { /* except OSError: pass */ }
  }
}

function claudeDeactivate(root, scope = 'global', host = 'claude') {
  const cfg = claudeCfg(root, scope, host);
  // `installState` dispatches Claude-style hosts to `claudeState(root, scope, host)`, which
  // is the call the Python makes directly. Same answer, one exported name.
  if (installState(root, host, scope) !== 'active') {
    return { ok: false,
      error: `install is not active (${installState(root, host, scope)})` };
  }
  const man = claudeReadManifest(cfg);
  const managed = managedOf(man);
  const stash = path.join(cfg, DISABLED_STASH, host);
  const rels = ownedWithin(cfg, ownedOf(man).filter((r) => r !== VERSION_MARKER));
  const { done, failed } = moveAll(cfg, stash, rels);
  if (failed) {
    cleanHostStash(cfg, host);
    return { ok: false, failed, rolled_back: done.length };
  }
  unwireClaudeSettings(settingsFile(cfg, managed), managed.settings_hooks || [], cfg);
  unwireClaudeExcludes(settingsFile(cfg, managed), managed.settings_excludes || []);
  unwireClaudeEnv(settingsFile(cfg, managed), managed.settings_env);
  unwireClaudeListing(settingsFile(cfg, managed), managed.settings_listing);
  unwireClaudeListing(settingsFile(cfg, managed), managed.settings_memory);
  // The same integrity check the uninstall path runs: a deactivate that silently failed to
  // unwire would leave hooks firing in a repo the user believes is off.
  settingsIntegrityCheck(settingsFile(cfg, managed), managed, 'absent');
  const cm = claudeMdPath(cfg, managed);
  const block = managedBlockRead(cm);
  mkdirSync(stash, { recursive: true });   // presence == disabled, even if nothing moved
  if (block !== null) {
    writeText(path.join(stash, '_claude_md_block.txt'), block);
    // ALWAYS EXCISE, never whole-file delete: prose the user added around the block must
    // survive a disable. The file goes only if nothing else remains.
    managedBlockRemove(cm);
  }
  for (const rel of done) pruneAncestors(path.dirname(path.join(cfg, rel)), cfg);
  return { ok: true, kind: host, moved: done.length };
}

function claudeReactivate(root, scope = 'global', host = 'claude') {
  const cfg = claudeCfg(root, scope, host);
  if (installState(root, host, scope) !== 'disabled') {
    return { ok: false,
      error: `install is not disabled (${installState(root, host, scope)})` };
  }
  const stash = path.join(cfg, DISABLED_STASH, host);
  const blockFile = path.join(stash, '_claude_md_block.txt');
  const reliveManifest = claudeReadManifest(cfg);
  const reliveManaged = managedOf(reliveManifest);
  let relive = managedBlockRead(claudeMdPath(cfg, reliveManaged)) !== null;
  // Bob GLOBAL writes no managed AGENTS.md block — its preamble carrier is the owned
  // `rules/geneseed.md`, so a live copy of THAT is the relive signal there. Without this arm
  // the guard never fires for bob-global and every stashed file collides with the fresh emit,
  // stranding the install 'disabled' until the stash is deleted by hand.
  if (!relive && !reliveManaged.claude_md) {
    relive = Object.keys(reliveManifest).length > 0
      && isFile(path.join(cfg, 'rules', 'geneseed.md'));
  }
  if (relive) {
    remergeClaudeHooks(cfg, root, host);   // ensure the hooks are present (and the claims exact)
    cleanHostStash(cfg, host);
    return { ok: true,
      note: 'install was re-created while disabled; discarded the stashed snapshot' };
  }
  const { leftovers, moved } = restoreAll(stash, cfg, '_claude_md_block.txt');
  if (leftovers.length) return { ok: false, failed: leftovers, moved };
  const managed = managedOf(claudeReadManifest(cfg));
  // ⚠ THE CARRIER IS RESTORED BEFORE THE HOOKS ARE RE-MERGED, AND THE ORDER IS LOAD-BEARING.
  // `remergeClaudeHooks` reads the install's pack selection back off the carrier, and on a
  // Claude-style host that selection lives inside the MANAGED BLOCK — which the deactivate
  // stashed. Re-merging first therefore asked a CLAUDE.md with its block cut out, got `null`
  // ("unknown"), and fail-closed straight back to the consent gate: every reactivate re-wired a
  // git-gate the owner had turned off, in both scopes. The two writes touch different files
  // (`CLAUDE.md` vs `settings*.json`), so nothing else depends on which goes first.
  if (existsSync(blockFile)) {
    managedBlockWrite(claudeMdPath(cfg, managed), readText(blockFile));
  }
  remergeClaudeHooks(cfg, root, host);
  wireClaudeExcludes(settingsFile(cfg, managed), managed.settings_excludes || []);
  // Only what the manifest records: a reactivate restores this install's own keys, never new ones.
  if (isDict(managed.settings_env)) wireClaudeEnv(settingsFile(cfg, managed), managed.settings_env);
  if (isDict(managed.settings_listing)) wireClaudeListing(settingsFile(cfg, managed), managed.settings_listing);
  if (isDict(managed.settings_memory)) {
    wireClaudeListing(settingsFile(cfg, managed), managed.settings_memory, {}, 'native-memory');
  }
  cleanHostStash(cfg, host);
  return { ok: true, kind: host, moved };
}
