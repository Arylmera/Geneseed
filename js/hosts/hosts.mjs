/**
 * The five host config dirs, and the two path primitives they are built on.
 *
 * EXTRACTED IN P5c, and the reason is arithmetic rather than taste. `bin/build-driver.mjs`
 * owned these; `bin/geneseed-cli.mjs` needs the same four to find a global install, and a
 * resolver that decides WHERE a driver writes is the last thing that should exist twice.
 * The unsplit hook module USED to carry a third copy of `opencodeConfigDir`, on the rule that the
 * hook path stays dependency-free; P5d deleted it when `resolveMemoryDir` moved here and the
 * hook became an importer instead. This module is now the single owner for both drivers AND
 * for the hook.
 *
 * The move is a pure one. What holds it is no longer a byte corpus — `tests/golden.mjs`'s two
 * modes compare a run against another run of the SAME generator, so they would follow a
 * changed resolver rather than catch it — but `tests/unit/node_driver.test.mjs`'s relocation
 * table, which asserts each host's global target absolutely.
 */
import { readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { printErr, withDiscardableStderr, isDir, isFile, readJsonMaybe, readText } from '../lib/fs.mjs';
import { toPlatformPath, normcase } from '../lib/paths.mjs';
import { sharedPaths, machineDir } from '../lib/machine-dir.mjs';
import { blockOf } from '../lib/managed-block.mjs';
import { gitRootOf, mainWorktreeOf, trackedFiles } from '../core/gitref.mjs';

/** The marker a project built `--shared-tier on` carries, and its one reader. The OpenCode context plugin holds a copy. */
export const SHARED_TIER_LINE = 'Shared tier: on';
export const SHARED_TIER_RE = /^Shared tier:[ \t]*on[ \t]*\r?$/m;

/** `_build_global.GLOBAL_MANIFEST` — the file whose presence means "a global install". */
export const GLOBAL_MANIFEST = '.geneseed-manifest.json';

/** The user's own per-install exclusion list; `js/build/stubs.mjs` seeds it, this file reads it. */
export const EXCLUDES_FILE = 'excludes.json';

/** The gate ledger inside an install: the hooks append to it, `status` counts it. */
export const GATE_LEDGER = path.join('notebook', 'gates.jsonl');
/** The rotated ledger beside it (`notebook/gates.1.jsonl`): the hooks rename `GATE_LEDGER` to it past its size cap. */
export const GATE_LEDGER_ROTATED = path.join('notebook', 'gates.1.jsonl');

/** The done gate's per-session state, under an install. Here, spawn-free, so the backup can name it. */
export const DONE_GATE_DIR = path.join('notebook', 'done-gate');
/**
 * The ledger verb of the done gate's ADVISORY (inferred checks, `hooks-done.mjs`): recorded so
 * it can be found, but it asked nothing of anyone, so the ask counts (`status`, `/api/gates`)
 * skip it — an advisory fires on almost every editing turn and would drown the real asks.
 */
export const ADVISORY_VERB = 'done-gate-advisory';

/**
 * `sovereign_bypass` — the user's own excludes.json, read on EVERY hook call so an edit
 * takes effect without a re-emit. Every failure mode degrades to false: a hook must never
 * fail or block on a file the user owns.
 *
 * LIVES HERE, NOT IN a hook module, because two readers need it and only one of them may pay
 * for the other: the hook (hot path, already imports this module) and `status` (the CLI,
 * under the transitive `child_process` ban that the `learn` verb (`hooks-learn.mjs`) breaks). A
 * second copy in `js/inspect/` was the alternative, and a copy is what let the `~user`
 * refusal diverge between the two CLIs once already (see `hooks-gate.mjs`'s header).
 *
 * SHARED LIST: a global install also honours `excludes.json` in the machine tier (B8: the lists
 * drifted across hosts). The OpenCode plugins carry the same union in their twins.
 *
 * A LINKED GIT WORKTREE OF AN EXCLUDED REPO IS EXCLUDED TOO, wherever it sits on disk: the
 * cwd matches, or the main worktree `mainWorktreeOf` reads off the `.git` file does. An
 * exclusion names a repository the user keeps sovereign, not a folder; a worktree elsewhere
 * (Orca's workspaces) otherwise woke the full global harness inside it.
 *
 * `cwd` is the session's folder, the process cwd by default. A host whose hooks run elsewhere
 * passes it: Antigravity runs a hook in the folder of its `hooks.json` (`~/.gemini/config` for a
 * global install), so its gates pass the payload's workspace `cwd` (`sessionDir` in ./hooks-gate.mjs).
 */
export function sovereignBypass(root, cwd = process.cwd()) {
  if (!root) return false;
  const listOf = (file) => {
    try {
      const data = JSON.parse(readText(file));
      return Array.isArray(data && data.excludes) ? data.excludes : [];
    } catch {
      return [];
    }
  };
  const entries = listOf(path.join(root, EXCLUDES_FILE));
  // The shared list (`<machineDir>/excludes.json`) adds to a GLOBAL install's own, never to a
  // project install's: a folder excluded for the global harness must not silence a project
  // install that lives inside it. The tier test runs only when the shared list has entries.
  try {
    const shared = listOf(path.join(machineDir(), EXCLUDES_FILE));
    if (shared.length && isGlobalInstall(null, root)) entries.push(...shared);
  } catch { /* no home dir, or an unresolvable config dir: the host list alone */ }
  // Nothing to match, so no reason to pay for the cwd and `.git` reads below on every hook call.
  if (!entries.length) return false;
  let heres;
  try {
    heres = [normcase(resolvePath(cwd))];
  } catch {
    return false;
  }
  try {
    const main = mainWorktreeOf(cwd);
    if (main) heres.push(normcase(resolvePath(main)));
  } catch { /* an unresolvable main worktree degrades to the cwd test alone */ }
  for (const entry of entries) {
    const raw = (entry && typeof entry === 'object' ? entry.path : entry) || '';
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let base;
    try {
      // `.rstrip("\\/")` AFTER normcase, so the separator
      // test below cannot be fooled by a trailing slash in the user's file.
      //
      // `withDiscardableStderr` because `expanduser` writes its refusal at the RAISE SITE
      // and this caller catches: nothing should print here, so replaying the
      // message would be a stderr divergence on every hook call for one bad entry.
      //
      // `resolvePath`, the same resolution as `heres` above: symlinks and junctions are followed on
      // BOTH sides, so an entry spelled through a link matches the real directory the session
      // stands in (and the OpenCode plugins' `norm` applies the identical rule).
      base = withDiscardableStderr(
        () => normcase(resolvePath(raw.trim())).replace(/[\\/]+$/, ''));
    } catch {
      // PER ENTRY, and the loop continues. One unusable line in a file the USER hand-edits
      // must not decide the whole function — `expanduser` refuses a `~user` form, and the
      // reference's `Path.expanduser()` raises RuntimeError on the same input on POSIX.
      // Skipping errs toward the gate staying ACTIVE, which is the safe direction.
      continue;
    }
    if (heres.some((h) => h === base || h.startsWith(base + path.sep))) return true;
  }
  return false;
}

/**
 * `_global_hook_standing_down` — project-bypasses-global, for `context`, `git-gate` and `learn`.
 *
 * A GLOBAL install's hook knows its own dir (`--root`, or `learn`'s `--memory` parent); when a
 * Geneseed PROJECT install of the SAME host sits IN the session's project dir, that project's
 * hook runs too,
 * and Claude runs every matching hook with the strictest verdict winning — so the global's
 * second injection, its process-5 ask over a project built `--no-consent`, and its second LLM
 * call are all doubles (host-compat Claude B4). `$GENESEED_STACK_GLOBAL` stacks them on purpose.
 *
 * THE MARKER COMES FROM `host`, NOT THE FOLDER NAME. It once came from `basename(hookRoot)`,
 * so a global moved by `$CLAUDE_CONFIG_DIR`/`$BOB_CONFIG_DIR`/`$OPENCLAUDE_CONFIG_DIR` matched
 * no marker and never stood down (Claude B9, OpenClaude I2, Bob B4). With no `host` (Claude's
 * commands, and any emitted before the gates carried one), a folder named like a marker is that
 * marker, else the root's own `.geneseed-emit` names it; neither = never stand down.
 *
 * `<projectDir>/<marker>` ONLY — NO WALK UP. Claude reads a project's `.claude/settings.json`
 * from the session's primary working directory (`settings.md`), not from its ancestors, so an
 * install above the project dir proves no project gate fired (round 3 of the Task 11 review:
 * `~/mono/.claude` silenced the global gate for a session in `~/mono/pkg`). One known
 * consequence is DELIBERATE: outside Windows Claude may also read `settings.local.json` at the
 * git repo root when started in a subdirectory, so that case asks twice. A doubled ask is
 * safe; a silenced gate is not. Bob's own project-hook lookup is undocumented, so its cwd
 * fallback does not walk either. `projectDir` is `hookProjectDir()`: the cwd follows the
 * agent's `cd` into repos whose hooks were never loaded.
 *
 * ONLY A PROJECT INSTALL SILENCES, NEVER ANOTHER GLOBAL. With `CLAUDE_CONFIG_DIR=~/.claude-work`
 * (the docs' multi-account example) a session in `~` finds the OTHER global `~/.claude`, whose
 * hooks this session never loads. `isHostGlobalDir` (below) decides, the same predicate the
 * lifecycle verbs use: a candidate that is any host's global is never a project install.
 *   * M-3, DELIBERATE: a hand-written `-global` marker in a PROJECT's `.claude/` therefore reads
 *     as a global, and the gate asks twice. Never "fix" that into silence — it would turn a
 *     user-editable file into a switch that turns a gate off.
 *   * M-2: a `configDir()` that throws (a `~user` relocation variable `resolvePath` refuses)
 *     lands in the catch below, which is false: the gate stays loud.
 *
 * ONLY A LIVE, WIRED PROJECT INSTALL SILENCES (final review C1). A manifest alone proves no
 * project gate fires: `deactivate` unwires every hook and keeps the manifest, and a project
 * emit beside a commented `settings.local.json` writes a manifest but refuses to wire. So the
 * candidate must carry no `.geneseed-disabled/<host>` stash (the test `claudeState` uses) and
 * its manifest's `managed.settings_hooks` must record a group running `verb`, still present in
 * the settings file the manifest names (`projectWiresVerb`). A manifest or settings file that
 * does not parse, or carries no such group, is false: the gate stays loud.
 *
 * ONLY AN INSTALL THIS MACHINE MADE SILENCES (review 2026-12, S1). A cloned repo can track a forged
 * manifest and settings file, so the settings file must be untracked (every emit git-ignores it),
 * and the recorded command must start with this machine's shim and carry the candidate's own
 * `--root` (`emittedFor`). Even then the git-gate skips only its process-5 ask (`gitGate`).
 *
 * LIVES HERE, beside `sovereignBypass`, for the same reason: the gates must not import
 * `hooks-context.mjs`. Any failure (a `~user` root `resolvePath` refuses) is false: a gate that
 * cannot tell keeps gating.
 */
export function globalHookStandingDown(hookRoot, projectDir, host, verb) {
  if (!hookRoot || process.env.GENESEED_STACK_GLOBAL) return false;
  const markers = STAND_DOWN_MARKERS;
  const own = path.basename(hookRoot);
  try {
    return withDiscardableStderr(() => {
      let marker = markers[host] || (Object.values(markers).includes(own) ? own : null);
      if (!marker) {
        // A relocated root with no `--host`: its own `.geneseed-emit` (`claude-global`, …) names
        // the host. Absent or unknown = false — guessing Claude would silence a pre-`--host`
        // OpenClaude gate beside a project `.claude`, and OpenClaude loads no `.claude` hooks.
        const emit = emitMarkerOf(hookRoot);
        marker = emit.endsWith('-global') ? markers[emit.slice(0, -'-global'.length)] : null;
        if (!marker) return false;
      }
      const markerHost = Object.keys(markers).find((h) => markers[h] === marker);
      const cand = path.join(resolvePath(projectDir), marker);
      // Path equality, case-folded on Windows — `~/.claude` and `~/.Claude` are the same
      // install there and two different ones on Linux.
      if (normcase(resolvePath(cand)) === normcase(resolvePath(hookRoot))) return false;
      if (isHostGlobalDir(null, cand)) return false;
      if (isDir(path.join(cand, DISABLED_STASH, markerHost))) return false;
      if (markerHost === 'bob' && bobWorkspaceHooksOff(cand)) return false;
      return projectWiresVerb(cand, verb, path.join(projectDir, marker));
    });
  } catch {
    return false;
  }
}

/**
 * The usage counter's stand-down (js/hosts/usage.mjs): the same test, for the COUNT only. The context
 * gate's shell note (js/hosts/shell-floods.mjs) stands down through it too, for the NOTE only. Not a
 * `globalHookStandingDown` call with a literal verb, so `STAND_DOWN_VERBS`
 * (js/maintain/profile-scope.mjs) stays the verbs whose whole hook stands down: `tool-gate` still
 * judges every call on Bob beside a project install, and `activity` still records the turn.
 */
export function usageStandingDown(hookRoot, projectDir, host, verb) {
  return globalHookStandingDown(hookRoot, projectDir, host, verb);
}

/**
 * The project flags that switch off a check no stand-down may lose: Law I's secret scan, Law IV's
 * loss check, the root scan (ops 2) and External Gate's shell-write check (rigor 5). The
 * catastrophic class runs whatever any flag says. The one home of the list:
 * `js/maintain/profile-scope.mjs` derives from it which gate switches still run in a project beside
 * an Antigravity global (`gateRunsInProject`).
 */
export const AGY_MUST_KEEP_FLAGS = ['--no-secrets-gate', '--no-deletion-gate', '--no-root-scan', '--no-external-gate'];
const MUST_KEEP_OFF = new RegExp(` (?:${AGY_MUST_KEEP_FLAGS.join('|')})(?=[\\s"';]|$)`);

/**
 * Does the GLOBAL Antigravity tool-gate at `hookRoot` leave this call to the project install's
 * (review 2026-12, AGY1)? agy runs the global `hooks.json` and the project's both, so the user got
 * two prompts for one call. Exactly one judges, and the project's is the one, only when:
 *   - S1's test holds (`globalHookStandingDown`): `<projectDir>/.agents/hooks.json` is untracked or
 *     ignored, and its recorded tool-gate command starts with this machine's hook runner and
 *     carries the project's own `--root`;
 *   - that command switches none of the must-keep checks off (`MUST_KEEP_OFF`), so the project
 *     instance, the same binary, runs the catastrophic, loss, root-scan, shell-write and secret
 *     checks the global would have (tests/unit/antigravity_review_gates.test.mjs proves each);
 *   - the project's own `excludes.json` does not bypass the workspace, which would leave no judge.
 * Anything else, or any failure, is false: the global judges, and two prompts beat none. The
 * project's consent, store and ownership choices then hold alone, as S1 lets them on Claude.
 */
export function agyProjectJudges(hookRoot, projectDir) {
  if (!projectDir || !globalHookStandingDown(hookRoot, projectDir, 'antigravity', 'tool-gate')) return false;
  try {
    const cand = path.join(resolvePath(projectDir), '.agents');
    if (sovereignBypass(cand, projectDir)) return false;
    const mine = liveRecordedHooks(cand).map(([, h]) => h.command)
      .filter((c) => emittedFor(c, 'tool-gate', [cand, path.join(projectDir, '.agents')]));
    return mine.length > 0 && mine.every((c) => !MUST_KEEP_OFF.test(c));
  } catch {
    return false;
  }
}

// The marker lives in the shim's FILENAME, not its directory: GENESEED_HOME relocates the dir,
// and a relocated install's hooks must stay recognisable to `GENESEED_HOOK_SNIFF`. Declared here
// rather than in ./shim.mjs because `ownHookVerb` below reads it, and shim.mjs imports this module.
export const SHIM_MARK = 'geneseed-hook';

/** The verbs `bin/geneseed-hook.mjs` answers (its `VERBS` table). */
const HOOK_VERBS = 'context|git-gate|rule-gate|tool-gate|learn|activity';
/** A command that runs one of them: every emitted form is `<runner> <verb> --root|--memory …`. */
const RUNS_HOOK_VERB = new RegExp(` (?:${HOOK_VERBS}) --`);
/** The verb token after the shim's name: the rest of its path, a closing quote, then the verb. */
const VERB_AFTER_SHIM = new RegExp(`^[^"]*"? (${HOOK_VERBS})(?= |$)`);

/**
 * The hook verb `command` runs FOR THE INSTALL AT `cfg`, or null when the handler is not that
 * install's. The one test of "is this handler Geneseed's", shared by the settings merge, the
 * unwire and the integrity check (`js/hosts/settings-claude.mjs`, `js/hosts/settings-core.mjs`).
 *
 * A SIGNATURE, not deep equality with what this build would emit. Equality broke four ways: a
 * re-emit with other gate flags and no manifest stacked a second group beside the first; a group
 * already on file was never claimed, so uninstall left it running; a user's own `"timeout": 30`
 * on our handler made it a stranger; and the integrity check then reported that handler missing.
 * So a handler is ours when its command names the shim (`SHIM_MARK`), then a hook verb, and
 * carries exactly `--root "<cfg>"` or `--memory "<cfg>/memory"`. Flags, `--host` and every other
 * field are free to differ. The closing quote makes the root exact: `<cfg>-old` is another
 * install, and a global and a project install differ by root, so neither claims the other's.
 *
 * A hand-written hook that runs our binary with our root therefore counts as ours (the maintainer
 * accepted that, 2026-11): a re-emit replaces it and uninstall removes it.
 *
 * The PowerShell form backtick-escapes `$` and a backtick inside the path (`powershellForm`), so
 * the command is read both as written and with those undone; Windows compares paths case-folded.
 */
export function ownHookVerb(command, cfg) {
  if (typeof command !== 'string' || typeof cfg !== 'string' || !cfg) return null;
  const at = command.indexOf(SHIM_MARK);
  if (at < 0) return null;
  const verb = VERB_AFTER_SHIM.exec(command.slice(at + SHIM_MARK.length))?.[1];
  if (!verb) return null;
  const fold = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
  const wanted = [` --root "${cfg}"`, ` --memory "${path.join(cfg, 'memory')}"`].map(fold);
  const readings = [command, command.replace(/`([`$])/g, '$1')].map(fold);
  return readings.some((c) => wanted.some((w) => c.includes(w))) ? verb : null;
}

/**
 * The hook handlers the install at `cfg` both RECORDS and still RUNS: `[event, handler]` pairs
 * from its manifest's `managed.settings_hooks` whose command the settings file that manifest
 * names still carries under the same event — the manifest is a claim, the settings file is what
 * the host runs. A user who deletes `hooks` by hand keeps the manifest (re-review, Important).
 * Antigravity's `hooks.json` is read through `hooksOnFile`, its named-entry shape.
 * Absent, unparseable or COMMENTED settings fail `JSON.parse` and answer `[]`. Shared by
 * `projectWiresVerb` and the hook-shell drift check (`hookShellProblems`).
 *
 * Only a recorded handler that runs a hook verb: a claim is the whole group as it sat on file,
 * so it can hold a hook the user added to our group, and that one is not this install's. The
 * shim is NOT required here, unlike `ownHookVerb`: doctor's probe must still be handed a
 * recorded gate that names another binary, to report it. Liveness compares the command alone,
 * so a field the user set on our handler (`timeout`) does not make it read as gone.
 */
export function liveRecordedHooks(cfg) {
  const managed = readJsonMaybe(path.join(cfg, GLOBAL_MANIFEST))?.managed;
  const recorded = Array.isArray(managed?.settings_hooks) ? managed.settings_hooks : [];
  const wanted = recorded.flatMap((r) => (Array.isArray(r?.group?.hooks) ? r.group.hooks : [])
    .filter((h) => typeof h?.command === 'string' && RUNS_HOOK_VERB.test(h.command))
    .map((h) => [r.event, h]));
  if (!wanted.length) return [];
  const file = settingsFile(cfg, managed);
  const hooks = hooksOnFile(file, readJsonMaybe(file));
  const live = (event, command) => Array.isArray(hooks?.[event]) && hooks[event]
    .some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => h?.command === command));
  return wanted.filter(([event, h]) => live(event, h.command));
}

/** Antigravity's hook carrier, `<cfg>/hooks.json`, and the one top-level entry Geneseed writes there. */
export const ANTIGRAVITY_HOOKS_FILE = 'hooks.json';
export const ANTIGRAVITY_HOOK_ENTRY = 'geneseed';

/**
 * The hooks a parsed settings file carries, in Claude's grouped form `{event: [{matcher?, hooks}]}`,
 * or undefined. A Claude-shaped file answers its `hooks` key. Antigravity's `hooks.json` has no such
 * key: its top level is named entries (`{"<name>": {"enabled"?, "<event>": [...]}}`), a tool event
 * holds groups and every other event a flat handler list. Every entry that runs is read, so a copy of
 * our command under another name still shows; an entry set `"enabled": false` runs nothing and is
 * skipped. A flat handler comes back wrapped as `{hooks: [h]}`, the form its claim is recorded in.
 */
export function hooksOnFile(file, loaded) {
  if (path.basename(String(file)) !== ANTIGRAVITY_HOOKS_FILE) return loaded?.hooks;
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) return undefined;
  /** @type {Record<string, object[]>} */
  const out = {};
  for (const entry of Object.values(loaded)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || entry.enabled === false) continue;
    for (const [event, list] of Object.entries(entry)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        (out[event] ??= []).push(Array.isArray(item.hooks) ? item : { hooks: [item] });
      }
    }
  }
  return out;
}

/**
 * Does the project install at `cand` really run `verb`? A live recorded handler
 * (`liveRecordedHooks`) must run it; what cannot be verified does not silence a gate.
 */
function projectWiresVerb(cand, verb, spelled = cand) {
  // A FORGED INSTALL MUST NOT SILENCE A GATE (review 2026-12, S1). A cloned repo can track a
  // manifest and a settings file that "record" a wired project gate; every emit git-ignores the
  // hook settings file, so a tracked one is not an install this machine made.
  // The index read is last: it parses the whole index, and the command test settles most cases.
  if (!liveRecordedHooks(cand).some(([, h]) => emittedFor(h.command, verb, [cand, spelled]))) return false;
  let managed;
  try { managed = JSON.parse(readText(path.join(cand, GLOBAL_MANIFEST)))?.managed; } catch { return false; }
  return untrackedByGit(settingsFile(cand, managed));
}

/**
 * Has the user switched Bob's workspace hooks off for the project at `cand` (`<repo>/.bob`)?
 * Bob's own test, read (not run) in bob-code 2.2.3 `dist/extension.js` (review 2026-12, BOB3):
 * `getWorkspaceHooksEnabled` reads `<workspace>/.bob/settings.json` and runs the workspace hooks
 * only when `disableWorkspaceHooks !== true`, while the global hooks keep running. Standing down
 * there would leave the session with no Geneseed hook at all, so a `true` here keeps the global.
 * Any read or parse failure is false: the other checks decide, as before.
 *
 * NOT FOLDER TRUST. An untrusted workspace is not observable without a process (Bob takes it from
 * VS Code's workspace trust, kept in a SQLite store), and it needs no test: there Bob replaces its
 * whole config with the defaults, whose hooks are all empty, so the global hooks do not run
 * either and nothing here is reached. Bob Shell's trust handling is not verified.
 */
function bobWorkspaceHooksOff(cand) {
  try {
    return JSON.parse(readText(path.join(cand, 'settings.json')))?.disableWorkspaceHooks === true;
  } catch {
    return false;
  }
}

/**
 * Is `file` absent from its repository's index — untracked, or git-ignored and never added? No
 * repository at all is untracked. An index that cannot be read whole (`trackedFiles` null) is
 * "cannot tell", which is false here: the gate keeps gating. fs only, never `git`: the hook path
 * may not start a process (ADR 0002). Windows compares case-folded, as git does there by default.
 */
function untrackedByGit(file) {
  const root = gitRootOf(path.dirname(file));
  if (!root) return true;
  const tracked = trackedFiles(root);
  if (!tracked) return false;
  const rel = path.relative(root, file).split(path.sep).join('/');
  if (process.platform !== 'win32') return !tracked.has(rel);
  const want = rel.toLowerCase();
  for (const t of tracked) if (t.toLowerCase() === want) return false;
  return true;
}

/**
 * The machine's hook shim, `$GENESEED_HOME/bin/geneseed-hook[.cmd]` — `hookShimPath` in
 * `./shim.mjs`, inlined because that module imports this one (tests/unit/stand_down_forgery.test.mjs
 * pins the two equal).
 */
function machineHookShim() {
  const home = process.env.GENESEED_HOME ? expanduser(process.env.GENESEED_HOME) : path.join(os.homedir(), '.geneseed');
  return path.join(home, 'bin', SHIM_MARK + (process.platform === 'win32' ? '.cmd' : ''));
}

/**
 * Does `command` run `verb` the way an emit of THIS machine writes it, for the install at one of
 * `roots`? It must START with the machine's shim, or with the direct form `hookPrefix` falls back
 * to (this node, this checkout's `bin/geneseed-hook.mjs`), behind the PowerShell form's `& `; and
 * it must carry that install's own `--root` (or `--memory <root>/memory`, `ownHookVerb`). A
 * command that merely contains ` <verb> --` is anyone's. On Windows `/` and `\` name the same
 * file, so the command is read with every `/` as `\` there, and case-folded.
 */
function emittedFor(command, verb, roots) {
  const win = process.platform === 'win32';
  const spelled = win ? command.replace(/\//g, '\\') : command;
  const fold = (s) => (win ? s.toLowerCase() : s);
  const heads = [`"${machineHookShim()}"`, `"${process.execPath}" "${HOOK_ENTRY}"`].map(fold);
  const readings = [spelled, spelled.replace(/`([`$])/g, '$1')].map((c) => fold(c.replace(/^& /, '')));
  if (!readings.some((c) => heads.some((h) => c.startsWith(`${h} `)))) return false;
  return roots.some((r) => ownHookVerb(spelled, r) === verb);
}
const HOOK_ENTRY = path.resolve(import.meta.dirname, '..', '..', 'bin', 'geneseed-hook.mjs');

/**
 * The file this install's hooks were actually wired into.
 *
 * `settings.local.json` for a Claude or OpenClaude PROJECT install (personal, untracked),
 * `hooks.json` for Antigravity, which keeps its hooks in no settings file (`ANTIGRAVITY_HOOKS_FILE`),
 * `settings.json` everywhere else (including Bob's, which documents no local variant), and
 * the manifest is the authority — this reads `managed.settings_file`, it does not re-derive
 * the rule. Every lifecycle path must target the file the EMIT wrote, or the hooks linger in
 * one file while the claims chase another.
 *
 * EXPORTED for `migrate` (host-compat B1 round, `js/maintain/migrate.mjs`'s `hookSettingsFile`):
 * reading a pre-migration install's CURRENT wiring is the same question this answers, and a
 * fresh install with no `managed.settings_file` yet recorded (no manifest, or a manifest from
 * before this field existed) must fall back to the bare, pre-nesting `settings.json` — the
 * shape a legacy `bob-global` install actually carries — not to wherever the NEXT emit would
 * write. `claudeWire`'s own `get(old, 'settings_file') || 'settings.json'` (`emit-claude.mjs`)
 * makes the same choice for the same reason.
 */
export function settingsFile(cfg, managed) {
  return path.join(cfg, (managed && managed.settings_file) || 'settings.json');
}

/** A dir's own `.geneseed-emit`, trimmed, or `''`. */
function emitMarkerOf(dir) {
  try { return readText(path.join(dir, '.geneseed-emit')).trim(); } catch { return ''; }
}

/** A sibling dir whose presence means "disabled". */
export const DISABLED_STASH = '.geneseed-disabled';

/**
 * Is `dir` a GLOBAL install of `host` (any host when `null`), never a project's marker dir?
 *
 * THE ONE ANSWER (final review C2), used by `installTargets`, `projectQualifies`,
 * `uninstallResolve`, `themeOfDir` and `globalHookStandingDown`. Three ways to be one:
 *   * it is the env-resolved `configDir()`;
 *   * it is the DEFAULT `~/<projectMarker>` of a Claude-family host. Under
 *     `CLAUDE_CONFIG_DIR=~/.claude-work` the old `~/.claude` is still a global — comparing
 *     only against `configDir()` made `rebuild-all` re-emit it as a PROJECT rooted at `$HOME`;
 *   * its own `.geneseed-emit` names a `-global` emit (`<host>-global` when `host` is given).
 * Case-folded on Windows. A `configDir()` that throws propagates: each caller already has the
 * catch that says what "cannot tell" means for it (`isGlobalInstall` is the one most share).
 */
export function isHostGlobalDir(host, dir) {
  const emit = emitMarkerOf(dir);
  if (host === null ? emit.endsWith('-global') : emit === `${host}-global`) return true;
  const c = normcase(resolvePath(dir));
  return HOSTS.some((h) => (host === null || h.host === host)
    && (normcase(h.configDir()) === c || (h.family === 'claude'
      && normcase(resolvePath(path.join(os.homedir(), h.projectMarker))) === c)));
}

/**
 * `isHostGlobalDir` for the callers that read "cannot tell" as "not global": whatever reads the
 * machine tier stays on its own layer then, and no refusal printed on the way reaches stderr. A
 * caller whose "cannot tell" must fail the other way (`holdsInstall`'s) keeps its own catch.
 */
export function isGlobalInstall(host, dir) {
  try { return withDiscardableStderr(() => isHostGlobalDir(host, dir)); } catch { return false; }
}

/**
 * Is `cfgDir` the one directory `host`'s `configDir()` resolves to? Only such an install creates
 * and folds the shared tier. Stricter than `isHostGlobalDir` on purpose: `diff` renders a global
 * emit into a temp dir and `rebuild-all` passes `--config-dir` for every row, so neither a
 * `-global` marker, the flag nor a default `~/.claude` proves this is the live install.
 */
export function isCanonical(cfgDir, host) {
  const row = HOSTS.find((h) => h.host === host);
  try {
    return !!row && normcase(resolvePath(cfgDir)) === normcase(resolvePath(row.configDir()));
  } catch { return false; }
}

/**
 * The project root a hook judges against: `$CLAUDE_PROJECT_DIR` (Claude Code and OpenClaude set
 * it for every hook — the session's root, where its project hooks were loaded from), else the
 * payload's `cwd` when the caller has one, else the process cwd.
 *
 * Bob documents no such variable, but its payload carries `cwd`, the root workspace (2.2.3
 * bundle read; docs/concepts/host-matrix.md, "What is verified"). `payloadCwd` is optional and
 * only a caller that ALREADY holds the parsed payload passes it: `context` does, through the
 * hook entry, and so do the gates on Antigravity, whose hook's own cwd is the config dir, so they
 * read stdin before standing down. The other hosts' gate verbs do not: their stand-down runs
 * before they read stdin, and a second read on every tool call is not worth a fallback. A value that is not an absolute
 * path is ignored: the payload is the host's text, and a relative one would resolve against
 * the very cwd it was meant to replace.
 */
export function hookProjectDir(payloadCwd) {
  if (process.env.CLAUDE_PROJECT_DIR) return process.env.CLAUDE_PROJECT_DIR;
  if (typeof payloadCwd === 'string' && path.isAbsolute(payloadCwd)) return payloadCwd;
  return process.cwd();
}

/**
 * `_build_core.VERSION_MARKER`. Third caller, so it moves here — `js/build/version.mjs` and
 * `js/inspect/diff.mjs` each had a private const of their own and `js/maintain/uninstall.mjs` would have made
 * a third copy of a value whose whole job is being the same string everywhere. Same
 * arithmetic that put `GLOBAL_MANIFEST` above it.
 */
export const VERSION_MARKER = '.geneseed-version';

/**
 * `Path.expanduser()` — a LEADING `~` only, and `~` alone counts.
 *
 * `ntpath.expanduser('~someuser/x')` swaps the last component of `%USERPROFILE%`, expanding a
 * name that may not be a real account. `Path.expanduser` on POSIX raises when the account is
 * unknown. The two disagree, so the divergence is WINDOWS-ONLY.
 *
 * This port deliberately does NEITHER. What matters is that a `~user` form never resolves
 * SILENTLY to the wrong place: the old code below returned it untouched, so
 * `--target ~someone/x` created a literal `~someone` directory in whatever cwd the user ran
 * from. It now REFUSES the form outright. This is the single primitive every config-dir env
 * var and every `--target`/`--dir`/`--bundle`/`--out` argument passes through on the way to
 * becoming a filesystem path, so refusing here — rather than at each of those call sites —
 * is one guard instead of several, and none of the paths that already exist there. `~` alone
 * and `~/…`/`~\…` are unaffected; only a name after the tilde is rejected.
 */
export function expanduser(p) {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  if (p.startsWith('~')) {
    const msg = `refusing '${p}': a '~user' path is not expanded by this port (Python's `
      + "ntpath/posixpath would guess a home directory for 'user' — this port does not); "
      + 'pass an absolute path, or "~" / "~/…" for your own home directory';
    printErr(`${msg}\n`);
    throw Object.assign(new Error(msg), { exitCode: 1 });
  }
  return p;
}

/**
 * `Path.resolve()` — absolute, symlinks followed, and the filesystem's OWN casing.
 *
 * `path.resolve` does none of the last two and `realpathSync` THROWS on a path that does not
 * exist yet, which is the normal case here: the first `--emit opencode-global` on a machine
 * resolves a config dir nobody has created. Python's `resolve(strict=False)` canonicalises
 * the part that exists and appends the rest verbatim, so that is what this reproduces.
 * It matters because the resolved directory is printed on stdout and compared byte-for-byte.
 */
export function resolvePath(p) {
  let cur = path.resolve(expanduser(p));
  const tail = [];
  for (;;) {
    try {
      return tail.length ? path.join(realpathSync.native(cur), ...tail) : realpathSync.native(cur);
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return path.resolve(expanduser(p));  // nothing on this path exists
      tail.unshift(path.basename(cur));
      cur = parent;
    }
  }
}

/**
 * `_build_core._opencode_config_dir` — and the four resolvers like it are the reason
 * `bin/build-driver.mjs` exists rather than a child doing the work.
 *
 * P3c's rule was "the child must never resolve this": a render child that did would write
 * 135 files into the developer's real `~/.config/opencode`. A driver is the PARENT, so the
 * rule inverts — resolving it there is exactly the job. Precedence is the env var, then
 * `$XDG_CONFIG_HOME/opencode`, then `~/.config/opencode`.
 *
 * The env var does NOT relocate the whole dir upstream, it ADDS one: agents, commands,
 * plugins, skills and `opencode.json` still load from the xdg dir as well, and only the global
 * `AGENTS.md` and the skills home follow the env var alone (`Global.Service.config`). Emitting
 * into the env-var dir is still right — it is the one both lists include — but an older
 * install left in the xdg dir keeps loading beside it; `opencodeShadowedInstall` reports that.
 */
export function opencodeConfigDir() {
  const env = process.env.OPENCODE_CONFIG_DIR;
  if (env) return resolvePath(env);
  return opencodeXdgDir();
}

/** The dir OpenCode ALWAYS loads, `OPENCODE_CONFIG_DIR` or not (`Global.Path.config`). */
function opencodeXdgDir() {
  const xdg = process.env.XDG_CONFIG_HOME;
  const base = xdg ? expanduser(xdg) : path.join(os.homedir(), '.config');
  return resolvePath(path.join(base, 'opencode'));
}

/**
 * The xdg dir when it holds a Geneseed install BESIDE the one at `$OPENCODE_CONFIG_DIR` —
 * both load, so every plugin (learn, activity, notify, ponytail) runs twice — else null.
 */
export function opencodeShadowedInstall() {
  if (!process.env.OPENCODE_CONFIG_DIR) return null;
  const env = opencodeConfigDir();
  const xdg = opencodeXdgDir();
  if (env === xdg) return null;
  const both = [env, xdg].every((d) => isFile(path.join(d, GLOBAL_MANIFEST)));
  return both ? xdg : null;
}

/**
 * `_build_core._claude_config_dir` — `~/.claude`, relocatable via `$CLAUDE_CONFIG_DIR`.
 *
 * Claude Code's own documented variable (`env-vars.md`; `claude-directory.md`: "every
 * `~/.claude` path … lives under that directory instead"), so it moves CLAUDE.md, skills,
 * agents, rules and settings together. This once had NO env branch, on the false premise that
 * Claude documents none — and a user who set it got a global install their Claude never read
 * (host-compat Claude B9). `~/.claude.json` is NOT moved here: `mcpConfigFor` keeps its own rule.
 */
export function claudeConfigDir() {
  const env = process.env.CLAUDE_CONFIG_DIR;
  if (env) return resolvePath(env);
  return resolvePath(path.join(os.homedir(), '.claude'));
}

/** `_build_core._bob_config_dir` — `~/.bob`, relocatable via `$BOB_CONFIG_DIR`. */
export function bobConfigDir() {
  const env = process.env.BOB_CONFIG_DIR;
  if (env) return resolvePath(env);
  return resolvePath(path.join(os.homedir(), '.bob'));
}

/** Google Antigravity (`agy`) — `~/.gemini/config`. No env override: nothing documents one. */
export function antigravityConfigDir() {
  return resolvePath(path.join(os.homedir(), '.gemini', 'config'));
}

/**
 * OpenClaude (`@twigpine/openclaude`) — `~/.openclaude`, relocatable via `$OPENCLAUDE_CONFIG_DIR`.
 *
 * Unlike Claude's, this env branch is the HOST'S OWN documented variable, not a Geneseed knob:
 * OpenClaude reads it in `src/utils/envUtils.ts` and never falls back to `~/.claude` or
 * `$CLAUDE_CONFIG_DIR`, so honouring it is what keeps the two CLIs agreeing on the target.
 */
export function openclaudeConfigDir() {
  const env = process.env.OPENCLAUDE_CONFIG_DIR;
  if (env) return resolvePath(env);
  return resolvePath(path.join(os.homedir(), '.openclaude'));
}

/**
 * `_build_global.HOSTS` — one row per host, IN ITS ORDER: opencode, claude, bob, openclaude, antigravity.
 * `EMIT_HOST_SCOPE` and `EMIT_FOR` (`js/hosts/installs.mjs`) and `CLAUDE_STYLE` below are
 * derived from it, but A NEW HOST IS NOT ONE ROW HERE: a dozen hand tables name the hosts
 * too. `docs/extending.md` §4d is the checklist, and `tests/unit/host_tables.test.mjs` fails
 * for each table that falls behind this one.
 *
 * An array rather than an object because the order is observable output, not an
 * implementation detail: `harness exclude add` walks it and prints one message per host, so
 * a reordering is a diff in stderr.
 *
 * `projectMarker` joined in P5f. `_install_targets` asks "does this cwd carry a project
 * install of host H", and `_claude_cfg` asks "which subdir holds a project install's
 * manifest" — both are the same `.opencode`/`.claude`/`.bob`/`.openclaude` value as
 * `build.HOSTS[host]["project_marker"]`, so it belongs beside the config dir rather
 * than in a second table in `js/hosts/installs.mjs`.
 *
 * `agentFile` joined in P5h, and for one caller: `cmd_uninstall` names the managed block's
 * carrier in its "removes:" preamble (`the CLAUDE.md managed block`, `the AGENTS.md managed
 * block`). It is a column and not a literal in the message for the reason every other column
 * here is one — Bob answers `AGENTS.md` while Claude answers `CLAUDE.md`, and
 * a host added later must not need the message edited to stay true.
 *
 * `family` joined in 2026-10: `'claude'` for every host emitted through the Claude-shaped
 * engine — one manifest shape, one `settings.json` hook wiring, one strict-JSON `mcpServers`
 * config, one reversal. The list had been spelled out by hand in ten places, one of which
 * ignored the named constant right above it.
 *
 * `catalog` — does the host list every skill and agent to the model by itself? See
 * `hostCatalogsNatively` below for what it decides and why it is split per kind.
 *
 * `carrierInLayer` joined for host-compat B1 (2026-10) — THE ONE SOURCE for whether a host's
 * PROJECT carrier sits at `<repo>/<projectMarker>/<agentFile>` rather than
 * `<repo>/<agentFile>`. OpenClaude has it: its root `CLAUDE.md` is deliberately left
 * unwritten so a Claude Code install can share the repo. Antigravity has it too (D14, measured:
 * `agy` 1.5.20 loads `<ws>/.agents/AGENTS.md`), so the root `AGENTS.md` stays Bob's or the user's. Two readers, both DERIVED rather than
 * restated: `js/build/driver.mjs`'s `CLAUDE_SHAPED.openclaude.carrierInLayer` reads this
 * column (not a second literal `true`), and `installs.mjs`'s `carriersFor` reads it too — if a
 * future host also nests its carrier, this is the one place that has to say so.
 */
export const HOSTS = [
  { host: 'opencode', family: 'opencode', configDir: opencodeConfigDir, projectMarker: '.opencode', agentFile: 'AGENT.md', catalog: { skills: true, agents: true } },
  { host: 'claude', family: 'claude', configDir: claudeConfigDir, projectMarker: '.claude', agentFile: 'CLAUDE.md', catalog: { skills: true, agents: true } },
  { host: 'bob', family: 'claude', configDir: bobConfigDir, projectMarker: '.bob', agentFile: 'AGENTS.md', catalog: { skills: true, agents: false } },
  { host: 'openclaude', family: 'claude', configDir: openclaudeConfigDir, projectMarker: '.openclaude', agentFile: 'CLAUDE.md', catalog: { skills: true, agents: true }, carrierInLayer: true },
  // `agents: true` (D16): an isolated probe (agy 1.5.20, 2026-11-29) showed a folder holding only
  // `.agents/agents/zebra-auditor.md` (no carrier, rules or hooks), and with no tool call the model listed
  // `zebra-auditor` among its `invoke_subagent` types. So the project listing is native, and the carrier's §3
  // Agents table would be a second copy. The global dir (`~/.gemini/config/agents/`) is the documented one and
  // has not been checked live; if agy does not list it, setting this flag back restores the table.
  { host: 'antigravity', family: 'claude', configDir: antigravityConfigDir, projectMarker: '.agents', agentFile: 'AGENTS.md', catalog: { skills: true, agents: true }, carrierInLayer: true },
];

/**
 * The four root-level carriers, plus one more.
 *
 * A shared table rather than three copies of the same list: `_theme_of_dir`,
 * `_posture_of_dir` and `_mode_of_dir` each walk it, and the order is observable (the first
 * carrier that answers wins). `rules/geneseed.md` is spelled with `path.join` at each use.
 *
 * `.openclaude/CLAUDE.md` is half
 * of the fix for host-compat verdict B1 (the other half is `carriersFor`, below).
 * OpenClaude's own per-repo carrier is `carrierInLayer` (see `CLAUDE_SHAPED.openclaude` in
 * `js/build/driver.mjs`, and the `HOSTS` column of the same name): it sits at
 * `<repo>/.openclaude/CLAUDE.md`, and the root `CLAUDE.md` is deliberately left untouched so a
 * Claude Code install can share the repo.
 *
 * ⚠ THIS LIST STAYS HOST-AGNOSTIC ON PURPOSE — it is only `firstCarrier`'s FALLBACK for a
 * caller with no host to narrow by (none of this module's exported `*OfDir` readers is one;
 * see `carriersFor`). A caller that DOES have a host must pass it, or in a repo sharing two
 * carriers that answer the same probe — only root `CLAUDE.md` today, between `claude` and
 * `openclaude`'s global scope — this host-agnostic order decides for both of them, which was
 * exactly B1's failure mode reversed: reading `.openclaude/CLAUDE.md` unconditionally made
 * `claude`'s OWN read-back answer OpenClaude's settings in a shared repo.
 */
export const CARRIERS = [
  'AGENT.md', path.join('.openclaude', 'CLAUDE.md'), 'CLAUDE.md',
  path.join('rules', 'geneseed.md'), 'AGENTS.md',
];

const SHARED_CARRIER_RE = /(?:^|[\\/])(?:CLAUDE|AGENTS)\.md$/i;
/** The managed block as a reader sees it, `''` with none. */
export const carrierBlock = (text) => blockOf(text);
/** The file a Windows write lands on: `CLAUDE.md::$DATA` and `CLAUDE.md.` both write `CLAUDE.md`. */
export function carrierName(file) {
  const s = String(file);
  const at = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1;
  return s.slice(0, at) + s.slice(at).split(':')[0].replace(/[. ]+$/, '');
}
/** `file` is a carrier the user shares with Geneseed: only its managed block is Geneseed's. */
export const isSharedCarrier = (file) => SHARED_CARRIER_RE.test(file);

/**
 * The part of a carrier a gate switch may be read from. `CLAUDE.md` and `AGENTS.md` are the user's
 * files and no gate-config name, so a line there outside the block is prose and can disarm nothing:
 * with no block, nothing counts. A generated `AGENT.md` or `rules/geneseed.md` stays whole.
 */
export const gateCarrierText = (file, text) => (isSharedCarrier(file) ? carrierBlock(text) : text);

/**
 * `host`'s own carrier path(s), narrowed off the single `HOSTS` table — `carrierInLayer` and
 * `projectMarker`/`agentFile` — rather than a second hand-rolled host→carrier map.
 *
 * ONE HOST, ONE ANSWER, EXCEPT BOB. `carrierInLayer` true (OpenClaude, Antigravity) tries the nested
 * per-repo path FIRST and the bare `agentFile` SECOND, because the same column name means two
 * different locations depending on scope: `<repo>/.openclaude/CLAUDE.md` for a project
 * install, `<cfgDir>/CLAUDE.md` for a global one (see `CLAUDE_SHAPED.openclaude-global`,
 * which has no `carrierInLayer`). Bob is the one host with a second, differently-NAMED
 * carrier — `rules/geneseed.md` at global scope, because Bob never auto-loads a global
 * `AGENTS.md` (`CLAUDE_SHAPED['bob-global']`'s summary says so) — which `HOSTS` has no column
 * for and this hard-codes, same as the un-narrowed `CARRIERS` above always did.
 */
/**
 * The other names agy reads its workspace customizations from, besides `.agents` (its own
 * agy-customizations skill: "`.agents/` (or `.agent/`, `_agents/`, `_agent/`)"). No host's project
 * dir, so not in the host table. The gates treat each as a host marker for gate config (`gateConfig`
 * in ./hooks-rule.mjs), the OpenCode emit asks natively on each one's `hooks.json` (`opencodeEditAsks`),
 * and the OpenCode guard holds the same list (Gemini review F8).
 */
export const AGY_ALIAS_MARKERS = ['.agent', '_agents', '_agent'];

/** Antigravity's carrier overflow chunk, `rules/geneseed-<n>.md` (js/build/emit-claude.mjs writes them). */
export const AGY_CHUNK_RE = /^geneseed-(\d+)\.md$/i;

/**
 * What an Antigravity rules file carries before its text: the frontmatter without which the host
 * drops the file (`trigger: always_on`). The emit writes it on each carrier chunk and on each file
 * of the user-rules copy; the context hook reads it back on the copy (`RULES_COPY`).
 */
export const AGY_RULES_HEADER = '---\ntrigger: always_on\n---\n';

/**
 * The overflow chunks of the Antigravity carrier `file`, as absolute paths in chunk order (2, 3, …, 10:
 * by number, never by name), listed on disk, never a typed count. `file` is chunk 1 (`AGENTS.md`, whose
 * chunks are in `rules/` beside it) or a chunk itself (then every chunk of its folder but `file`). Every
 * build so far put the install markers past chunk 1, so a reader of `AGENTS.md` alone saw none of them
 * (Gemini review F8): the context hook and the rebuild read-back read these too. `windowOfRoot`
 * (js/hosts/hooks-relay.mjs) reads them as well, but no Antigravity payload reaches it: the relay
 * needs a `developer` agent type, which Antigravity's hook payload never names.
 */
export function agyChunkFiles(file) {
  const own = AGY_CHUNK_RE.test(path.basename(file));
  const dir = own ? path.dirname(file) : path.join(path.dirname(file), 'rules');
  let names = [];
  try { names = readdirSync(dir); } catch { return []; }
  return names.filter((n) => AGY_CHUNK_RE.test(n))
    .sort((a, b) => Number(AGY_CHUNK_RE.exec(a)[1]) - Number(AGY_CHUNK_RE.exec(b)[1]))
    .map((n) => path.join(dir, n))
    .filter((f) => !own || normcase(f) !== normcase(file));
}

export function carriersFor(host) {
  const row = HOSTS.find((h) => h.host === host);
  if (!row) return CARRIERS;
  if (host === 'bob') return [path.join('rules', 'geneseed.md'), row.agentFile];
  // Chunk 1 of the carrier is AGENTS.md; chunks 2..n are `rules/geneseed-<n>.md`. Both nested
  // first (a project install, read from the repo root), then bare (a global one, or the layer).
  if (host === 'antigravity') {
    const chunk2 = path.join('rules', 'geneseed-2.md');
    return [path.join(row.projectMarker, row.agentFile), row.agentFile, path.join(row.projectMarker, chunk2), chunk2];
  }
  return row.carrierInLayer
    ? [path.join(row.projectMarker, row.agentFile), row.agentFile]
    : [row.agentFile];
}

/** Each Claude-family host's project marker, keyed by host — `globalHookStandingDown`'s table. */
const STAND_DOWN_MARKERS = Object.fromEntries(HOSTS.filter((h) => h.family === 'claude')
  .map((h) => [h.host, h.projectMarker]));

/** The Claude-STYLE hosts (`family: 'claude'`), in `HOSTS` order. Test with `.includes(host)`. */
export const CLAUDE_STYLE = HOSTS.filter((h) => h.family === 'claude').map((h) => h.host);

/**
 * `_build_global.host_catalogs_natively` — does `host` list every skill and agent to the
 * model by itself?
 *
 * `HOSTS`' `catalog` column. `doctor`'s `_rendered_problems` has to know, because a host
 * that catalogues natively gets AGENT.md's tables collapsed to a pointer and comparing the
 * portable shape against its bundle reports AGENT.md stale on every run forever. It is a
 * column and not a set literal so that the capability is declared in exactly one place
 * The driver reads it through this function too.
 *
 * Unknown host -> false, which is the shape that KEEPS the tables. The value arrives from a
 * user-editable `.geneseed-emit` marker, so an unrecognised one must degrade to the portable
 * bundle rather than raise.
 *
 * SPLIT PER KIND (2026-09): Bob reads `.bob/skills/<name>/SKILL.md` natively (its skills
 * docs), so a single boolean was wrong both ways: `false` shipped the §4 Skills table on top
 * of a catalogue Bob already had (~1.7k tokens twice), `true` would have stripped the §3
 * Agents table. Each CATALOG block in AGENT.md names its kind and resolves against its own flag.
 *
 * BOB'S `agents: false` IS NOT "Bob has no agents directory". The emit writes native
 * `agents/<name>.md` in Bob's dialect (`bobAgentFrontmatter`, `js/hosts/native.mjs`), and Bob
 * 2.2.3 reads them. What is NOT verified is whether Bob lists those agents to the model by
 * itself, so the §3 Agents table stays in Bob's carrier and the flag stays false until someone
 * sees Bob's own listing. Flipping it on a guess would remove the only agent catalogue the
 * model is known to get.
 *
 * Returns `{ skills, agents }` for a known host, `false` for an unknown one.
 */
export function hostCatalogsNatively(host) {
  return HOSTS.find((h) => h.host === host)?.catalog || false;
}

/** Did an emit make `base`? Every one leaves the version marker there and the index in `memory/`. */
function holdsInstall(base) {
  if (!isFile(path.join(base, VERSION_MARKER)) || !isFile(path.join(base, 'memory', 'MEMORY.md'))) return false;
  try { return !withDiscardableStderr(() => isHostGlobalDir(null, base)); } catch { return false; /* no home: cannot tell, so a destructive path fails closed */ }
}

/**
 * The stores of the project install or bundle rooted at `root`, the marker's own first, so a repo
 * that two hosts share answers with the host that emitted last. A Claude-family project keeps its
 * data under its layer; OpenCode and the bundle at the root. A marker is only a claim: a stale or
 * hand-written one over a repo's own folder must not make that folder deletable (I4).
 */
function projectStores(root) {
  const emit = emitMarkerOf(root);
  if (emit !== 'files' && !HOSTS.some((h) => h.host === emit)) return [];
  const layers = HOSTS.filter((h) => h.family === 'claude').map((h) => h.projectMarker);
  const own = HOSTS.find((h) => h.host === emit && h.family === 'claude')?.projectMarker ?? '';
  return [...new Set([own, ...layers, ''])].map((l) => path.join(root, l)).filter(holdsInstall)
    .map((base) => path.join(base, 'memory'));
}

/**
 * Where `learn` dedups and indexes, and what
 * `status` reports on its memory row.
 *
 * Precedence: `--memory` > `$GENESEED_MEMORY` > `$GENESEED_HARNESS/memory` > the store of a project
 * install in the cwd or `./Harness` > the shared store (`<machine dir>/memory`) > the OpenCode
 * GLOBAL config dir's store. Each counts only when it exists, so a machine without the shared
 * tier falls through. null => stdout-only. The learn plugin knows its own install and ends in a
 * bare `./memory`: it only ever writes. This resolver also serves `memory rm --purge`.
 *
 * A FOLDER NAMED `memory` IS NOT A STORE (I4). `memory rm --purge` deleted a repo's own
 * `memory/design-notes.md` when the mere name was enough, so only an install makes the folder
 * count (`projectStores`). Without one it is reached through `--memory`.
 *
 * ONLY `memory` NAMES A STORE. The imperial theme's `anamnesis` alias matched Terra's
 * `Anamnesis/` vault by Windows case folding (B3) and `learn` wrote facts into it. The alias is
 * read only where it is copied forward (`globalMemory`, `migrateStrayBundle`).
 *
 * HERE rather than in the hook module, where it was written, because P5d gave it a second
 * caller that cannot import that file: `bin/geneseed-cli.mjs` is under a transitive
 * `child_process` ban and `learn` spawns the model CLI. This module is the one both can
 * reach, and it already owns the `opencodeConfigDir` the last fallback needs — so the move
 * DELETED a duplicate resolver rather than adding a shared one.
 */
export function resolveMemoryDir(explicit) {
  if (explicit) {
    const p = toPlatformPath(explicit);
    return isDir(p) ? p : null;
  }
  const env = process.env.GENESEED_MEMORY;
  if (env && isDir(env)) return toPlatformPath(env);
  const stores = [];
  const gh = process.env.GENESEED_HARNESS;
  if (gh) {
    // PER BASE, and the walk continues. `$GENESEED_HARNESS` is the FOURTH user-controlled
    // tilde input and the one the `~user` refusal was never swept onto: `expanduser` throws
    // on `~someone/x`, and this resolver is reached by `geneseed status` (js/inspect/status.mjs's
    // `resolveMemoryDir(null)`) and by the `learn` hook, whose entry point
    // (`bin/geneseed-hook.mjs`) has NO top-level try — so an unguarded throw here is a stack
    // trace on a hook path and a non-zero exit, the exact failure the other three guards
    // exist to prevent. Skipping the base degrades to "no memory store from $GENESEED_HARNESS",
    // which is what an unset variable already does. `withDiscardableStderr` because the
    // refusal prints at the RAISE SITE and both callers byte-compare stderr, and nothing
    // may print here.
    try { stores.push(path.join(withDiscardableStderr(() => expanduser(gh)), 'memory')); } catch { /* skip it */ }
  }
  const cwd = process.cwd();
  stores.push(...[cwd, path.join(cwd, 'Harness')].flatMap(projectStores));
  try { stores.push(sharedPaths().memory); } catch { /* no home dir: no shared store */ }
  try { stores.push(path.join(opencodeConfigDir(), 'memory')); } catch { /* best-effort */ }
  return stores.find(isDir) ?? null;
}
