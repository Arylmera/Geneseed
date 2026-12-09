/**
 * The machine-wide HOOK SHIM — where it lives, what it says, whether it still resolves — and
 * the web console's login launcher (read by `migrate`, written by Settings).
 *
 * SPLIT OUT OF the settings wiring module (2026-10, since split into `js/hosts/settings-*.mjs`) for its cheapest caller. Every CLI run asks
 * `shimDead()` (the dead-shim warning in `bin/geneseed-cli.mjs`), and that used to load the
 * whole settings-merge module — the JSONC reader, the JSON printer, the text helpers — to read
 * one small file. `uninstall` had the same problem one level up: it imported
 * `js/build/driver.mjs`, and through it the whole generator, for the two-line
 * `hookRunnerEntry`, which now lives here beside the `hookPrefix` that consumes its answer.
 *
 * Keep this module's imports to `node:` builtins, `js/lib/fs.mjs`, `./hosts.mjs` and
 * `./hooks-prims.mjs` (whose only import, `js/lib/paths.mjs`, `./hosts.mjs` already loads):
 * being cheap to load is its whole reason to exist.
 */
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync,
  unlinkSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { readText, isOsError } from '../lib/fs.mjs';
import { SHIM_MARK, expanduser } from './hosts.mjs';
import { isFile } from './hooks-prims.mjs';

/** The checkout this module ships in — `js/build/source.mjs`'s `ROOT`, computed locally so the
 * shim does not import the source loader. */
const ROOT = path.resolve(import.meta.dirname, '../..');

// `|| exit 0` on the emitted commands does NOT mean "ignore failures": git-gate and
// rule-gate return 0 on EVERY path and signal their verdict as a JSON object on stdout.
// The `|| exit 0` is there because a hook that fails to LAUNCH (a moved checkout, a dead
// interpreter) must not block the tool call. A stray byte on stdout — a cmd.exe command
// echo, a "created ~/.geneseed" notice — corrupts that JSON and the gate stops gating
// while still reporting success. Hence `@echo off`, and a shim that prints nothing.
//
// `SHIM_MARK` is declared in ./hosts.mjs, beside the handler test that reads it (`ownHookVerb`):
// this module imports hosts.mjs, never the reverse.
export { SHIM_MARK };

/**
 * `_build_settings._SHIM_ARGV` — the tokens in a shim body that are NOT paths.
 *
 * `shimProblems` reads every quoted token back out of the body and requires each to name an
 * existing file. On Windows that is exactly the two baked paths (`%*` is bare); on POSIX the
 * body forwards argv as `"$@"`, quoted, so both implementations' `doctor` reported a healthy
 * shim as dead on every Linux and macOS host. A defect the port faithfully inherited, and
 * one no Windows cell could see.
 */
export const SHIM_ARGV = new Set(['$@', '%*']);

/**
 * Every quoted token in a shim body that names a path which is not there — empty is healthy.
 *
 * ONE OWNER, because the rule has two consumers now and a second copy is a second place for the
 * `"$@"` defect above to come back: `js/inspect/checks-repo.mjs` turns this into the `[shim] … does not
 * exist` report, and `hookPrefix` reads it to decide whether the shim already on disk is worth
 * protecting from a checkout that will not outlive the emit.
 */
export function shimDeadPaths(body) {
  return [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1])
    .filter((q) => !SHIM_ARGV.has(q) && !existsSync(q));
}

/** `_SHIM_REL`, with the platform as an argument.
 *
 * Python computes it at IMPORT time from `sys.platform`, which is what makes the other
 * platform's branch unreachable on any one machine. Taking it as a parameter is what lets
 * the parity gate compare both branches in one run (Python's side is reachable because
 * `_hook_shim_body` reads `sys.platform` at CALL time). */
export function shimRel(platform = process.platform) {
  return ['bin', SHIM_MARK + (platform === 'win32' ? '.cmd' : '')];
}

/**
 * `_build_settings._shim_home`.
 *
 * `expanduser` is `js/hosts/hosts.mjs`'s — GENESEED_HOME is user-set, same as any config-dir
 * env var there, so a `~user` value here has the identical failure mode (a hook shim written
 * under a literal `~user` directory) and gets the identical refusal. This module used to carry
 * a private "same guard" twin; the two had drifted (this one's refusal message dropped the
 * parenthetical explaining WHY), which is exactly the kind of divergence one owner prevents.
 */
export function shimHome() {
  const env = process.env.GENESEED_HOME;
  return env ? expanduser(env) : path.join(os.homedir(), '.geneseed');
}

/** `_build_settings._hook_shim_path`. */
export function hookShimPath(platform = process.platform) {
  return path.join(shimHome(), ...shimRel(platform));
}

/**
 * The paths the machine's hook shim names that are gone — `[]` when the shim is absent or live.
 *
 * Cheap on purpose: `status`, the doctor and EVERY CLI run call it (the run-time warning in
 * `bin/geneseed-cli.mjs`), because a dead shim disables every hook of every Claude-shaped
 * install and nothing else would say so. An absent shim is not dead — a checkout that has never
 * emitted owns none — and an unreadable one is reported by the doctor, not here.
 */
export function shimDead() {
  try { return shimDeadPaths(readText(hookShimPath())); } catch { return []; }
}

/**
 * `_build_settings._hook_shim_body`, with the two volatile values INJECTED.
 *
 * This is the one function in the unit whose Python output is legitimately
 * runtime-dependent: it bakes `sys.executable` and `<checkout>/rituals/harness.py`, and a
 * Node twin at GA bakes `process.execPath` and a different entry point. Golden already
 * refuses to compare the emitted shim for that reason (`_SHIM_GLOB`) and asserts
 * `_shim_health` instead.
 *
 * So the answer here is NOT "skip it". Taking `runner`, `entry` and `platform` as arguments
 * makes the BODY a pure function of three inputs, which is what lets
 * `tests/unit/hook_form.test.mjs` assert BOTH platform shapes absolutely in one run on
 * whichever host it happens to be on: the `@echo off`, the CRLF, `exit /b` vs `exec`, the
 * quoting that keeps `--root "<cfg>"` intact. What it does not prove is WHICH values the
 * driver passes — that is `hookRunnerEntry()` below, gated separately.
 */
export function hookShimBody(runner, entry, platform = process.platform) {
  if (platform === 'win32') {
    // `exit /b %ERRORLEVEL%`, on its OWN line. A bare `exit /b` was here, on the claim that it
    // propagates the live errorlevel, and that is false under `cmd /d /s /c` — Bob's hook
    // shell, and Node's `shell: true`: the batch returned 0 after the gate exited 2, so every
    // Bob block on Windows went through (#290; measured, see hook_form.test.mjs). `%ERRORLEVEL%`
    // expands when ITS line is parsed, which is after the runner line has finished, so the value
    // is the runner's, not a stale one. Never plain `exit` — that kills the parent cmd.exe, so
    // the emitted `|| exit 0` would never get to evaluate.
    return '@echo off\r\n'
      + 'rem Generated by Geneseed - do not edit. Rewritten on every emit.\r\n'
      + 'setlocal\r\n'
      + `"${runner}" "${entry}" %*\r\n`
      + 'exit /b %ERRORLEVEL%\r\n';
  }
  return '#!/bin/sh\n'
    + '# Generated by Geneseed - do not edit. Rewritten on every emit.\n'
    + `exec "${runner}" "${entry}" "$@"\n`;
}

/**
 * `_build_settings._write_hook_shim` — create or refresh the shim, or null on failure.
 *
 * The path and body are arguments for the same reason `hookShimBody`'s two values are: the
 * routine itself has no runtime dependency at all once they are supplied, so all of it is
 * comparable — the unchanged-content fast path (a Windows shim a hook is executing right
 * now cannot be replaced), the newline-folded comparison that makes that fast path
 * reachable, the pid-suffixed temp name that keeps concurrent emits from unlinking each
 * other's file, and the chmod.
 */
export function writeHookShim(p, body, platform = process.platform) {
  try {
    // Newline-normalised: the body carries explicit CRLF on Windows but `read_text()`
    // translates back to `\n`, so a raw `===` would never match and the "unchanged" fast
    // path — the whole point of this branch — would never be taken.
    if (existsSync(p) && statSync(p).isFile()
        && readText(p).replaceAll('\r\n', '\n') === body.replaceAll('\r\n', '\n')) {
      return p;
    }
    mkdirSync(path.dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`;
    // `newline=''` on the Python side: raw, so the CRLF in the body survives verbatim.
    writeFileSync(tmp, body, 'utf8');
    if (platform !== 'win32') chmodSync(tmp, 0o755);
    renameSync(tmp, p);
    return p;
  } catch (e) {
    if (!isOsError(e)) throw e;
    return null;
  }
}

/** The OS temp root, resolved once. `.native` because a Windows `TEMP` can be an 8.3 alias —
 * the same trap `tests/helpers/sandbox.mjs` documents, reached from the other side. */
const TMP_REAL = (() => {
  try { return realpathSync.native(os.tmpdir()); } catch { return os.tmpdir(); }
})();

/** Is `child` inside `parent`? `path.relative` compares case-insensitively on win32. */
function isUnder(child, parent) {
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Will the checkout holding `entry` outlive the emit that is baking it into the shim?
 *
 * TWO SHAPES, and both are in `docs/extending.md` §5.3 because both have really happened on this
 * repo: a copied checkout under the OS temp root — the `copyCheckout` fixture, which builds its
 * copy from `git ls-files` and therefore carries no `.git` at all, so only the temp root
 * identifies it — and a git WORKTREE, whose `.git` is a FILE pointing at the main checkout
 * rather than a directory. A plain checkout and an npm install are neither, and keep the
 * ownership they have always had.
 *
 * `tmpRoot` IS A PARAMETER for the reason `shimRel`'s `platform` is: with the real temp root
 * baked in, the second rule is unreachable in a test — anything a test can build under `mkdtemp`
 * has already answered true on the first — so the worktree arm could only ever be exercised by
 * whichever kind of checkout the run happened to sit in.
 */
export function ephemeralCheckout(entry, tmpRoot = TMP_REAL) {
  let real = entry;
  try { real = realpathSync.native(entry); } catch { /* not there yet — test the literal */ }
  if (isUnder(real, tmpRoot)) return true;
  // `<checkout>/bin/geneseed-hook.mjs` — the one shape `hookRunnerEntry` produces.
  try { return statSync(path.join(path.dirname(path.dirname(real)), '.git')).isFile(); } catch {
    return false;
  }
}

/** Does the shim already on disk still name paths that all exist? */
function shimIsLive(p) {
  try { return statSync(p).isFile() && shimDeadPaths(readText(p)).length === 0; } catch {
    return false;
  }
}

/**
 * `_build_settings._hook_prefix` — the `<runner> <entrypoint>` every emitted hook starts
 * with, falling back to the pre-shim direct form when the shim cannot be written.
 *
 * The fallback is strictly no worse than the old behaviour and far better than emitting
 * commands naming a shim that does not exist — those fail on every hook (9009 under
 * cmd.exe, 127 under sh) and take both gates down with them.
 * @param {{ runner?: string, entry?: string, platform?: NodeJS.Platform }} [opts]
 */
export function hookPrefix({ runner, entry, platform = process.platform } = {}) {
  // NOT a default. `runner`/`entry` have no computable fallback on this side — this process's
  // own `process.execPath` is whichever node ran the EMIT, not a runner anyone chose — and
  // the failure mode of letting them through undefined is the worst kind this unit has:
  // `hookShimBody` bakes `"undefined" "undefined" %*`, the shim is rewritten with it, every hook in the install
  // dies, and because the hooks signal through stdout and return 0 on every path, nothing
  // reports it. The shim is also excluded from golden's byte comparison by name, so no
  // acceptance gate would catch it either. Throw where it is cheap to see.
  if (!runner || !entry) {
    throw new Error('hookPrefix: runner and entry are required — the emitted hook shim '
      + 'bakes them, and there is no correct value to guess from inside Node');
  }
  const p = hookShimPath(platform);
  // ⚠ A DISPOSABLE CHECKOUT DOES NOT GET TO CLAIM THE MACHINE-WIDE SHIM. The shim has no
  // per-install component, so the last checkout to emit owns EVERY install's hooks — and when
  // that checkout is a test sandbox or a git worktree, deleting it kills hooks machine-wide with
  // nothing to report it: hooks signal through stdout and return 0 on every path, and this file
  // is excluded from the byte corpora by name. Measured twice in one session, from
  // `tests/unit/harness.test.mjs`'s copied-checkout fixture; `docs/extending.md` §5.3 carries
  // the worktree half.
  //
  // KEEP, NOT REFUSE, and that distinction is what makes this safe to add here rather than at
  // each call site. Returning the existing shim path leaves the emitted hook command
  // byte-identical to what a normal emit writes; taking the fallback below instead would move a
  // hook command in every recorded bundle. The install being emitted then runs the DURABLE
  // checkout's entry — which is exactly what last-writer-wins already handed every other install
  // on the machine, so nothing is lost by it.
  //
  // ONLY A SHIM THAT STILL RESOLVES IS PROTECTED. An absent or already-dead one is no worse for
  // being rewritten from here, and a sandboxed `GENESEED_HOME` (every emit test, every cell) has
  // none — so the suite's own emits are unaffected and this cannot go green by silently
  // skipping the write.
  if (ephemeralCheckout(entry) && shimIsLive(p)) return `"${p}"`;
  const shim = writeHookShim(p, hookShimBody(runner, entry, platform), platform);
  if (shim !== null) return `"${shim}"`;
  process.stderr.write(`[geneseed] WARN: could not write the hook shim at ${p} — emitting `
    + 'hooks that call the interpreter directly. They will break if this checkout moves; '
    + 're-run the build to repair them.\n');
  return `"${runner}" "${entry}"`;
}

/** The basenames env-vars.md accepts for `CLAUDE_CODE_GIT_BASH_PATH`. */
const GIT_BASH_NAMES = new Set(['bash.exe', 'sh.exe', 'bash', 'sh']);

/**
 * Which shell Claude Code runs a shell-form hook under on this machine: 'bash' | 'powershell'.
 *
 * hooks.md (`shell` field; "Shell form"): Git Bash on Windows, or PowerShell when Git Bash isn't
 * installed — never cmd.exe. Under PowerShell the bash-form `"<shim>.cmd" verb … || exit 0` is a
 * parse error, so every hook fails OPEN; `hookGroups` emits the PowerShell form instead.
 *
 * THE RULE, filesystem and env only (the generator never spawns):
 *   1. `CLAUDE_CODE_GIT_BASH_PATH` naming an existing bash.exe/sh.exe/bash/sh (env-vars.md; an
 *      invalid value is ignored and Claude auto-detects as if unset);
 *   2. any PATH entry holding `git.exe` with `<dir>\..\bin\bash.exe` beside it — the PATH
 *      auto-detect is undocumented, so this mirrors the one detector we can read, OpenClaude's
 *      `findGitBashPath` (`<git>/../../bin/bash.exe`).
 * ponytail: no guessed default install paths. A missed Git Bash costs only PowerShell startup
 * (~150 ms a hook — `shell: "powershell"` is explicit and wins), a false hit fails open; add a
 * location when Claude documents one. `env` is a parameter so tests inject it; keys are matched
 * case-insensitively because a copied Windows env keeps `Path`.
 */
export function claudeHookShell(env = process.env, platform = process.platform) {
  if (platform !== 'win32') return 'bash';
  return claudeGitBashPath(env) ? 'bash' : 'powershell';
}

/**
 * The Git Bash `claudeHookShell` finds on Windows, as a path — or null. One rule, two readers:
 * the emit only needs to know WHETHER, `doctor --probe` (`js/inspect/checks-probe.mjs`) needs
 * the file itself, to run a gate through the same shell Claude would.
 */
export function claudeGitBashPath(env = process.env) {
  const read = (name) => Object.entries(env).find(([k]) => k.toUpperCase() === name)?.[1];
  const forced = read('CLAUDE_CODE_GIT_BASH_PATH');
  if (forced && GIT_BASH_NAMES.has(path.basename(forced).toLowerCase()) && isFile(forced)) {
    return forced;
  }
  for (const raw of (read('PATH') || '').split(';')) {
    const dir = raw.replace(/"/g, '');
    const bash = dir ? path.join(dir, '..', 'bin', 'bash.exe') : '';
    if (dir && isFile(path.join(dir, 'git.exe')) && isFile(bash)) return path.resolve(bash);
  }
  return null;
}

/**
 * `_build_settings._hook_runner_entry()`'s two values — this driver's answer, which since
 * P5b is NOT Python's.
 *
 * The Python original returns `sys.executable` and `<checkout>/rituals/harness.py`: the
 * interpreter running `build.py`, and the harness it will hand `%*` to. This driver returns
 * `process.execPath` and `<checkout>/bin/geneseed-hook.mjs`, because the four verbs the
 * emitted hooks invoke — context, git-gate, rule-gate, learn — are now Node, and an install
 * this driver emits therefore needs no Python at all for its hooks.
 *
 * WHAT THIS RETIRED, AND WHY IT IS A DELETION. Until this phase the function was
 * `hookOptsOrDie`: it scanned PATH for an interpreter and refused the four Claude-shaped
 * emits with exit 4 when it found none, because writing a shim that names a nonexistent
 * interpreter silently disables every hook in the install. Both halves are gone. `runner` is
 * `process.execPath` — the node already running this file, which by construction exists —
 * so there is nothing left to discover and no way for discovery to fail. P4e kept the
 * unreachable exit-3 branch because 'the driver classifies every emit'
 * (`tests/unit/node_driver.test.mjs`) asserts a
 * partition it belongs to; nothing asserts a partition over this one, so keeping it would
 * be keeping code no test can reach for no stated reason.
 *
 * THE SHIM IS MACHINE-WIDE, AND THAT IS THE DECISION THIS PHASE ACTUALLY TOOK.
 * `hookShimPath()` is `$GENESEED_HOME`-or-`~/.geneseed` + `bin/geneseed-hook[.cmd]`, with no
 * per-install component: every emit of every install on the machine rewrites the same file,
 * and every install's hooks execute it. While both drivers baked Python that was invisible,
 * because last-writer-wins wrote the same thing. It is observable now — a machine whose last
 * emit ran through this file has EVERY install's hooks running under Node, including
 * installs the Python driver wrote, and the reverse.
 *
 * That is correct exactly while the two entry points answer the same verbs the same way, so
 * the gate that used to be a formality is now load-bearing:
 * 'the hook entry carries exactly the verbs the emitter wires' (`tests/unit/hook_cli.test.mjs`)
 * reads the emitter's wiring
 * and `bin/geneseed-hook.mjs`'s VERBS table and requires them EQUAL — a wired verb the entry
 * lacks is a dead hook on every install on the machine, not just this one. The alternative
 * considered and rejected was a per-driver shim path: the path is baked into every already
 * emitted hook command, so changing it makes every existing install's hooks stale until
 * re-emit, which is P10's migration arriving five phases early.
 *
 * EXPORTED SINCE P6i, because the emitter is no longer its only caller, and HERE since 2026-10
 * rather than in `js/build/driver.mjs`: the second caller imported the whole generator for it.
 * `js/maintain/deactivate.mjs`'s `remergeClaudeHooks` re-merges the canonical hooks when a disabled
 * Claude install is turned back on, and `mergeClaudeSettings` refuses to guess the pair —
 * correctly. There is exactly one right answer on this side and it is this function, so the
 * second caller imports it rather than restating two lines that must never drift: a
 * reactivate whose shim path differed from the emitter's would wire hooks pointing at a file
 * the emitter never writes.
 */
export function hookRunnerEntry() {
  return { runner: process.execPath, entry: path.join(ROOT, 'bin', 'geneseed-hook.mjs') };
}

/**
 * `_build_settings._autostart_paths` — where the web-daemon login launcher lives.
 *
 * Two writers, told apart by `AUTOSTART_MARKER`: the Settings page writes one (decided
 * 2026-11-08, `autostartInstall` below), and the install guide still shows how to write one by
 * hand. `migrate` only REPORTS a stale one and never rewrites it, on the rule
 * `settingsIntegrityCheck` already states: a file the tool may not own is left alone.
 *
 * Both platforms' paths on both platforms, deliberately — the scan is a read that misses
 * harmlessly, and returning only the host platform's would make the macOS arm unreachable
 * from the Windows machine this port is developed on: an ungated branch dressed as a fork.
 * With no home directory there is nowhere to look, and the same read misses: `[]`, not a throw.
 */
export function autostartPaths() {
  let home;
  try { home = os.homedir(); } catch { return []; }
  return [
    path.join(home, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu',
      'Programs', 'Startup', 'geneseed-web.vbs'),
    path.join(home, 'Library', 'LaunchAgents', 'dev.geneseed.web.plist'),
  ];
}

/**
 * `_build_settings._autostart_stale` — the entry names a Geneseed launcher somewhere else.
 *
 * Weak in one direction and strict in the other on purpose: it fires only when the file
 * mentions geneseed at all (an unrelated Startup entry is never named), and clears only when
 * the CURRENT root appears verbatim. A false positive costs one printed line; a false negative
 * leaves a login task pointing at a checkout npm is about to make stale.
 */
export function autostartStale(text, root) {
  if (!text.toLowerCase().includes('geneseed')) return false;
  return !text.includes(root) && !text.includes(root.replaceAll('\\', '/'));
}

/**
 * The line that names Geneseed as the writer of a login launcher. Only a file that carries it is
 * rewritten or deleted. The guide's hand-written templates leave it out on purpose, so a copied
 * template stays the user's.
 */
export const AUTOSTART_MARKER = 'GENESEED_AUTOSTART';
const MARKER_NOTE = 'written by Geneseed (Settings, Start at login), which may update or remove it.';

/**
 * The marker line and the line it must sit on: line 2 of the VBS, line 3 of the plist (after
 * the XML declaration and the DOCTYPE). The marker anywhere else does not make a file ours.
 */
const MARKER_LINE = { win32: `' ${AUTOSTART_MARKER}: ${MARKER_NOTE}`, darwin: `<!-- ${AUTOSTART_MARKER}: ${MARKER_NOTE} -->` };
const MARKER_INDEX = { win32: 1, darwin: 2 };
const CLI_ENTRY = path.join(ROOT, 'bin', 'geneseed-cli.mjs');

/**
 * Is `root` a copy that may soon disappear: an agent worktree (`.claude/worktrees/…`) or the npx
 * cache (`_npx/…`)? A login item pointing there stops working when the folder goes.
 */
export function transientRoot(root) {
  return /[\\/]\.claude[\\/]worktrees[\\/]|[\\/]_npx[\\/]/i.test(root);
}

/** This platform's launcher path from `autostartPaths`, or null where there is none. */
export function autostartFile(platform = process.platform) {
  const [vbs, plist] = autostartPaths();
  return { win32: vbs, darwin: plist }[platform] ?? null;
}

/**
 * The exact text `autostartInstall` writes for `platform`, or null where there is none.
 *
 * It runs what the daemon launcher runs (`spawnDetached`, `js/web/daemon.mjs`): the running Node
 * by absolute path and this checkout's `bin/geneseed-cli.mjs`, then `web start --no-browser`. A
 * login item does not see the shell's PATH, so the `geneseed` front doors, which call a bare
 * `node`, could fail there. The VBS calls Node directly, with no `cmd /c`, so a `&` in a path
 * stays literal. `WshShell.Run` still expands `%VAR%`, so `autostartInstall` refuses a path with
 * a `%`. No date or other varying part: the same install writes the same bytes, which is what
 * makes "differs from this text" the stale test.
 */
export function autostartText(platform = process.platform, exe = process.execPath, entry = CLI_ENTRY) {
  if (platform === 'win32') {
    const q = (s) => s.replaceAll('"', '""');
    return ["' geneseed-web.vbs: start the Geneseed web console at login (hidden, no browser).",
      MARKER_LINE.win32,
      `CreateObject("WScript.Shell").Run """${q(exe)}"" ""${q(entry)}"" web start --no-browser", 0, False`,
      ''].join('\r\n');
  }
  if (platform === 'darwin') {
    const x = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    return ['<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      MARKER_LINE.darwin,
      '<plist version="1.0">', '<dict>',
      '  <key>Label</key>', '  <string>dev.geneseed.web</string>',
      '  <key>ProgramArguments</key>', '  <array>',
      ...[exe, entry, 'web', 'start', '--no-browser'].map((a) => `    <string>${x(a)}</string>`),
      '  </array>', '  <key>RunAtLoad</key>', '  <true/>', '</dict>', '</plist>', ''].join('\n');
  }
  return null;
}

/**
 * The launcher's state for the Settings row, or null where this platform has none.
 *
 * `absent`; `ours` (the marker line in its place, and exactly what an install would write now);
 * `stale` (the marker line in its place, and different: another checkout, which `autostartStale`
 * names, or another Node, which it does not); `hand` (anything else, the marker elsewhere and a
 * symlink included: never written through, never deleted). `root` is the checkout the launcher
 * runs, and `transient` says it may soon disappear (`transientRoot`), so the confirm can say both.
 */
export function autostartState(platform = process.platform) {
  const file = autostartFile(platform);
  if (!file) return null;
  const at = (state) => ({ file, state, root: ROOT, transient: transientRoot(ROOT) });
  let st;
  try { st = lstatSync(file); } catch { return at('absent'); }
  let text = '';
  try { text = st.isFile() ? readFileSync(file, 'utf8') : ''; } catch { /* unreadable: not ours */ }
  if (text.split(/\r?\n/)[MARKER_INDEX[platform]] !== MARKER_LINE[platform]) return at('hand');
  return at(text === autostartText(platform) ? 'ours' : 'stale');
}

const osText = (e) => (e && e.code ? `${e.code}: ${e.message}` : String(e));
const notOurs = (cur) => ({ ok: false, autostart: cur,
  error: `${cur.file} was not written by Geneseed, so it is left alone` });
const NO_LAUNCHER = { ok: false, error: 'this platform has no login launcher Geneseed can write' };

/**
 * Why `exe` or `entry` cannot go into the launcher, or null. Checked on the two paths, not on the
 * whole text. A control character (CR, LF and the rest) would end a line or a string early. On
 * Windows, a `%` would be expanded by `WshShell.Run`, and a character outside ASCII would be
 * misread: WSH reads a `.vbs` with no BOM in the ANSI code page.
 */
export function autostartPathProblem(platform, exe, entry) {
  for (const p of [exe, entry]) {
    if (/[\x00-\x1f\x7f]/.test(p)) return `the path ${JSON.stringify(p)} has a control character`;
    if (platform !== 'win32') continue;
    if (p.includes('%')) return `the path ${p} has a %, which the login script would expand`;
    if (/[^ -~]/.test(p)) return `the path ${p} has non-ASCII characters, which a .vbs cannot hold`;
  }
  return null;
}

/**
 * Write the launcher. Rewrites our own file (`ours`, `stale`), refuses a hand-written one and a
 * path `autostartPathProblem` names. The text goes to a temp file in the same folder first and is
 * renamed over the target, so the file is never half-written, and a symlink planted after the
 * state check is replaced, not written through. `exe` and `entry` are parameters only so a test can
 * reach the refusals; the route never passes them.
 */
export function autostartInstall(platform = process.platform, exe = process.execPath, entry = CLI_ENTRY) {
  const cur = autostartState(platform);
  if (!cur) return NO_LAUNCHER;
  if (cur.state === 'hand') return notOurs(cur);
  const problem = autostartPathProblem(platform, exe, entry);
  if (problem) {
    return { ok: false, autostart: cur,
      error: `${problem}: set it up by hand (see Start the web console at login)` };
  }
  const tmp = `${cur.file}.${process.pid}.tmp`;
  try {
    mkdirSync(path.dirname(cur.file), { recursive: true });
    writeFileSync(tmp, autostartText(platform, exe, entry), { flag: 'wx' });
    renameSync(tmp, cur.file);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* never created, or already renamed */ }
    return { ok: false, autostart: autostartState(platform),
      error: `could not write ${cur.file} (${osText(e)})` };
  }
  return { ok: true, autostart: autostartState(platform) };
}

/** Delete the launcher, only when its marker line is in place. A hand-written file is refused. */
export function autostartRemove(platform = process.platform) {
  const cur = autostartState(platform);
  if (!cur) return NO_LAUNCHER;
  if (cur.state === 'absent') return { ok: false, autostart: cur, error: `no login launcher at ${cur.file}` };
  if (cur.state === 'hand') return notOurs(cur);
  try { unlinkSync(cur.file); } catch (e) {
    return { ok: false, autostart: autostartState(platform),
      error: `could not delete ${cur.file} (${osText(e)})` };
  }
  return { ok: true, autostart: autostartState(platform) };
}
