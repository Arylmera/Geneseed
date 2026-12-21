// THE SANDBOX KNOWLEDGE, ported so it does not die with `tests/golden.py`.
//
// Every property in this file was found by a CI run rather than by review, and none of them is
// reachable from a developer's own machine. That is the whole reason it exists as a module with
// its own gate instead of three lines of `mkdtemp` at each call site: the failure mode is not
// "the sandbox is untidy", it is "the suite wrote into the developer's real install and passed".
//
// ASSERT ON THE ENVIRONMENT, NEVER BY OBSERVING THE LEAK. `OPENCODE_CONFIG_DIR` routed 135
// files per cell into the real target and was byte-identical in all 259 cells, because the
// comparison sees what both implementations wrote and not where. `tests/unit/sandbox.test.mjs`
// therefore checks the env a child is handed, not the tree it produced.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Host relocation knobs. Each resolver checks its OWN variable first and returns before ever
// consulting HOME/XDG, so redirecting HOME alone does not sandbox the `*-global` emits.
// Measured, not theorised: with `OPENCODE_CONFIG_DIR` exported, one opencode-global cell wrote
// 135 files straight into the real target.
export const RELOCATION_VARS = ['OPENCODE_CONFIG_DIR', 'BOB_CONFIG_DIR', 'OPENCLAUDE_CONFIG_DIR',
  'CLAUDE_CONFIG_DIR'];

// Every variable that decides where "home" is, in the order a resolver reaches for one.
// `GENESEED_HOME` is last because it is the STRONGEST: the shim-home resolver prefers it over
// the OS home, so an ambient `GENESEED_HOME` overrides a module's own HOME/USERPROFILE sandbox
// — which is how the first measurement of that defect reported three well-behaved modules as
// polluters. `CLAUDE_CODE_GIT_BASH_PATH` is the one row that is not a home: it points at
// `STUB_GIT_BASH` (see `homeOverrides`) and is listed so `restoreProcessHome` puts it back.
export const HOME_VARS = ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'APPDATA', 'LOCALAPPDATA',
  'GENESEED_HOME', 'CLAUDE_CODE_GIT_BASH_PATH'];

/**
 * The assignments that move "home" into `home`. ONE definition, because a child's env and
 * this process's env have to agree on what the word covers — a sandbox missing one row is a
 * sandbox with a hole in it.
 *
 * `CLAUDE_CODE_GIT_BASH_PATH` is not a home, but it rides here for the same reason: it pins
 * Claude's hook shell to bash (`claudeHookShell`), so emitted hook bytes and every expectation
 * over them are the same on a Windows machine with or without Git Bash. The PowerShell branch
 * is covered by `withHookShell`'s forced rows in `tests/unit/hook_form.test.mjs`.
 */
export function homeOverrides(home) {
  return {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    APPDATA: path.join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
    GENESEED_HOME: path.join(home, '.geneseed'),
    CLAUDE_CODE_GIT_BASH_PATH: STUB_GIT_BASH,
  };
}

// CANONICAL TEMP ROOT, resolved ONCE at import — the counterpart of the reference's
// `tempfile.tempdir = realpath(...)`. GitHub's Windows runner spells `TEMP` as the 8.3 alias
// `C:\Users\RUNNER~1\…`; a child's `Path.resolve()` / `resolvePath` expands it to the long form
// before printing, so a root handed out short appears NOWHERE in the bytes it is meant to
// normalise. That was 49 byte comparisons on the first Windows CI run, all one bug, and it
// also broke a CELL rather than a comparison: `git-gate/sovereign-bypass` seeds `excludes.json`
// with the sandbox path and the hook matches it against a resolved cwd, so the bypass missed
// and the cell that exists to prove the gate stays silent watched it speak.
//
// `realpath` rather than a Windows branch, because POSIX reaches the same duality through
// symlinks (`/tmp -> /private/tmp` on macOS).
//
// `.native`, AND THAT SUFFIX IS THE WHOLE BUG. Node's `fs.realpathSync` resolves symlinks and
// junctions but LEAVES AN 8.3 SHORT NAME ALONE; only `fs.realpathSync.native` goes through
// `GetFinalPathNameByHandle` and expands it, which is what Python's `os.path.realpath` has done
// since 3.8. Measured: `realpathSync('…\\GEE1E8~1')` returns the short spelling unchanged,
// `.native` returns `…\\geneseed short name probe`.
//
// Without it this replayer reproduced the exact defect the reference recorded — all 259 emit
// cells failed on `windows-latest` with the raw sandbox root leaking into every `<stdout>`,
// because the root handed out was short and the child's own resolve expanded it, so the tag
// matched nothing. The developer's machine cannot produce a short `TEMP`; GitHub's runner
// spells it `C:\Users\RUNNER~1\…`.
export const TMP_ROOT = fs.realpathSync.native(os.tmpdir());

// One empty `bash.exe` beside the temp root, for `homeOverrides`' CLAUDE_CODE_GIT_BASH_PATH:
// `claudeHookShell` only checks that it exists and is named bash.exe. Never executed.
export const STUB_GIT_BASH = path.join(TMP_ROOT, 'geneseed-stub-git-bash', 'bash.exe');
fs.mkdirSync(path.dirname(STUB_GIT_BASH), { recursive: true });
if (!fs.existsSync(STUB_GIT_BASH)) fs.writeFileSync(STUB_GIT_BASH, '');

/**
 * One cell's temp dir: canonical, and with a teardown that cannot raise.
 *
 * The Linux `cells` job once died with `Directory not empty` out of the cleanup at cell ~270 of
 * 318 — a cell's own checkout copy being written to while the removal walked it — and took the
 * whole harness with it. The same commit passed on re-run, which is the definition of a flake,
 * and losing 318 green cells to a temp entry nobody reads is the wrong trade. At most one temp
 * tree is left behind on a race.
 */
/**
 * THE DEFAULT PREFIX IS FIVE CHARACTERS, AND THAT IS A BYTE-FIDELITY CONSTRAINT, not a style.
 *
 * `mkdtempSync` appends exactly six random characters, so a five-character prefix produces an
 * 11-character directory name — the same length CPython's `tempfile.mkdtemp()` produces with
 * its default `tmp` prefix and eight random characters. The name itself is irrelevant: every
 * sandbox path is normalised to `<SB>`/`<HOME>` before comparison.
 *
 * THE LENGTH IS NOT. `status` renders a box panel and pads each row out to the widest one, and
 * the padding is computed BEFORE the path is normalised — so the recorded panel width is a
 * direct readout of the recording harness's sandbox path length. Measured: a `gs-cli-` prefix
 * (13 characters) made every `status` cell replay two columns wider than the corpus, in the box
 * borders that carry no path tag and are therefore compared in full.
 *
 * `docs/limits.md` already names this class — "a LENGTH, not a value" — and states that a
 * different Windows username reddens it and that after the reference is deleted a red padding
 * run is unanswerable. This is the same hazard reached from the other side: the corpus cannot
 * be re-recorded, so the replayer reproduces the recorder's conditions, exactly as it already
 * reproduces `text=True` newline translation and `write_text`'s line-separator rule.
 */
export const CPYTHON_MKDTEMP_PREFIX = 'tmpgs';

export function makeSandbox(prefix = CPYTHON_MKDTEMP_PREFIX) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(TMP_ROOT, prefix)));
  return {
    path: dir,
    cleanup() {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } catch {
        // Deliberate. A teardown that can raise is not a teardown.
      }
    },
  };
}

/** `makeSandbox` with the cleanup attached to the callback's lifetime, sync or async. */
export async function withSandbox(prefix, fn) {
  const sb = makeSandbox(prefix);
  try {
    return await fn(sb.path);
  } finally {
    sb.cleanup();
  }
}

/**
 * Run `fn(sandbox)` with `GENESEED_HOME` pointed at a fresh sandbox, or at `at`: a path (then no
 * sandbox is made and `fn` gets `undefined`), or a function of the sandbox path. The variable is
 * restored — deleted when it was unset — whatever `fn` does, because every later test in the
 * process resolves the machine-wide shim through it.
 */
export function withGeneseedHome(fn, at = null) {
  const sb = typeof at === 'string' ? null : makeSandbox('gshome-');
  const saved = process.env.GENESEED_HOME;
  process.env.GENESEED_HOME = typeof at === 'string' ? at : at === null ? sb.path : at(sb.path);
  try {
    return fn(sb?.path);
  } finally {
    if (saved === undefined) delete process.env.GENESEED_HOME;
    else process.env.GENESEED_HOME = saved;
    sb?.cleanup();
  }
}

// The stack of live process-home sandboxes — a stack rather than a flag so a nested call (the
// positive control in the sandbox test runs one inside a suite that may already have one)
// restores to what it displaced.
const PROCESS_HOMES = [];

/**
 * Move THIS PROCESS's home into a fresh temp dir, and return it.
 *
 * WHY A CHILD'S `cellEnv` IS NOT ENOUGH. The hook-shim writer runs on EVERY emit and writes
 * `<home>/.geneseed/bin/geneseed-hook[.cmd]` — the machine-wide shim every installed hook execs
 * — at a path that comes from the ENVIRONMENT and not from the emit's own `--out`. A test that
 * calls into `js/build/generate.mjs` in process therefore rewrites the DEVELOPER'S live shim on every
 * run of the suite.
 *
 * AND IT LEAVES NO TRACE, which is why it survived ten phases: an emit reproduces the body the
 * shim already had, so the unchanged-content fast path takes and not even the mtime moves. Only
 * an emit that bakes a DIFFERENT runner makes the damage visible, and by then the machine's
 * shim is wrong.
 */
export function sandboxProcessHome() {
  const sb = makeSandbox('gs-home-');
  const saved = {};
  for (const v of HOME_VARS) saved[v] = envGet(v);
  Object.assign(process.env, homeOverrides(sb.path));
  // ponytail: Claude's dir alone, because every in-process Claude test rides the sandboxed HOME
  // to `~/.claude`; an ambient `$CLAUDE_CONFIG_DIR` would send it to the real one instead. The
  // other three relocation vars are set explicitly by the tests that use them.
  saved.CLAUDE_CONFIG_DIR = envGet('CLAUDE_CONFIG_DIR');
  envDelete('CLAUDE_CONFIG_DIR');
  // Claude Code's version as it tells its hooks: a suite run from inside it would drop AGENTS.md.
  saved.AI_AGENT = envGet('AI_AGENT');
  envDelete('AI_AGENT');
  // The session's own variables, which the Claude emit reads in process: `CLAUDECODE` (set in every
  // Claude Code session) and `GENESEED_LLM` (6.0.4 writes it into a learning install's settings
  // `env`, and Claude Code exports it to the shell). Inherited, they made a run from a session take
  // a branch CI never takes. A test that wants them sets them itself (`withShellLlm`).
  for (const v of ['CLAUDECODE', 'GENESEED_LLM']) {
    saved[v] = envGet(v);
    envDelete(v);
  }
  PROCESS_HOMES.push([sb, saved]);
  return sb.path;
}

/**
 * Undo the innermost `sandboxProcessHome()`. Restores ABSENCE as absence — putting an empty
 * string back where nothing was set would leave the home resolver reading `''`.
 */
export function restoreProcessHome() {
  const [sb, saved] = PROCESS_HOMES.pop();
  for (const [v, val] of Object.entries(saved)) {
    if (val === undefined) envDelete(v);
    else process.env[v] = val;
  }
  sb.cleanup();
}

/**
 * The environment one cell runs in: every path the generator resolves redirected into `home`,
 * and every knob that could redirect or alter output cleared.
 *
 * TWO DISTINCT REASONS TO CLEAR. The relocation vars are a SAFETY matter — leaving one set
 * renders into the developer's real install, ~126 global cells per run, and it is a documented
 * knob people really do export. The remaining `GENESEED_*` knobs are a MEANING matter: several
 * change what gets emitted (`GENESEED_PRIMARY` and `GENESEED_COMMANDS` add files,
 * `GENESEED_STACK_GLOBAL` takes a different excludes branch), so inheriting them makes the same
 * matrix mean something different on each machine. Cleared by PREFIX, not by name, so a knob
 * added later is neutralised by default rather than quietly joining the inherited set.
 *
 * `DISPLAY_VARS` are cleared for a THIRD reason: each one changes what the CLI prints, and a
 * developer's shell or terminal sets them. `colorEnabled` (`js/ui/color.mjs`) reads `NO_COLOR`,
 * `FORCE_COLOR` and `TERM`, and `FORCE_COLOR` colours and boxes `status` even through the pipe
 * every cell captures. `js/ui/tui.mjs` reads `WT_SESSION` to pick the emoji or the symbol tier
 * on Windows, so a run from Windows Terminal and one from any other console would print
 * different glyphs. Cleared, every cell sees a plain pipe on a legacy console, whatever shell
 * started the run. `tests/unit/sandbox.test.mjs` sets each one and requires it gone.
 *
 * `PYTHONUTF8` is kept even though no child of this replayer is a Python process: the recorded
 * corpus was produced under it, and a replay whose environment differs from the recording's is
 * asking a different question.
 */
/** The variables that change what the CLI prints; `cellEnv` clears them. */
export const DISPLAY_VARS = ['NO_COLOR', 'FORCE_COLOR', 'TERM', 'WT_SESSION'];

export function cellEnv(home) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) env[k] = v;
  }
  // CASE-INSENSITIVELY, and this is the one place the port cannot copy the reference's shape.
  // `os.environ` upper-cases its keys on Windows, so the reference's `env.pop("TERM")` cannot
  // miss; `process.env` preserves whatever case the parent used, so a plain `delete env.TERM`
  // leaves a `Term` behind and the knob this function exists to clear survives into the child.
  const drop = (name) => {
    for (const k of Object.keys(env)) {
      if (k.toLowerCase() === name.toLowerCase()) delete env[k];
    }
  };
  // `CLAUDE_PROJECT_DIR`: the hooks' stand-down judges against it, and a suite run from inside
  // Claude Code inherits the developer's own project root. `AI_AGENT`: the context hook reads
  // Claude Code's version from it, so the same run would inject a different set of docs.
  for (const v of [...RELOCATION_VARS, ...DISPLAY_VARS, 'CLAUDE_PROJECT_DIR', 'AI_AGENT']) drop(v);
  for (const k of Object.keys(env)) {
    if (k.toUpperCase().startsWith('GENESEED_') && k.toUpperCase() !== 'GENESEED_HOME') {
      delete env[k];
    }
  }
  Object.assign(env, homeOverrides(home), { PYTHONUTF8: '1' });
  return env;
}

/**
 * PATH with every directory holding an interpreter removed, and what was removed.
 *
 * THE DYNAMIC HALF OF THE PASSTHROUGH REFUTATION, and it lives here rather than in either of its
 * two callers because it is a claim about the MACHINE, not about a verb. `run(['python',
 * 'harness.py', <verb>])` is byte-identical to a real port in every recorded cell — the reference
 * is what it would be running. With no python anywhere on PATH there is nothing for such a call
 * to find, so an answer is proof the Node code produced it.
 *
 * REMOVAL, NOT A SHADOWING STUB, and that is a correction rather than a preference. The first
 * version of this dropped a `python.cmd` sentinel at the front of PATH and asserted it was never
 * written. It was VACUOUS on Windows: since the batch-file argument-injection fix (CVE-2024-27980)
 * Node refuses to run a `.cmd` through `spawn` without `shell: true`, so a passthrough spawning a
 * bare `python` never reached the trap and the gate passed a mutation built to break it. An absent
 * interpreter is absent to every spawn mechanism.
 *
 * Returning `dropped` is what lets `strippedEnv` say which experiment it just ran.
 */
export function pathWithoutPython() {
  const names = process.platform === 'win32'
    ? ['python.exe', 'python3.exe', 'py.exe'] : ['python', 'python3'];
  const kept = [];
  const dropped = [];
  for (const entry of (process.env.PATH ?? '').split(path.delimiter)) {
    if (entry && names.some((n) => fs.existsSync(path.join(entry, n)))) dropped.push(entry);
    else kept.push(entry);
  }
  return { stripped: kept.join(path.delimiter), dropped };
}

/**
 * A sandbox home plus the stripped PATH.
 *
 * `$PYTHON` is dropped too. It was the documented discovery override and `cellEnv` does not clear
 * it; nothing reads it any more, and clearing it here is what says so. Without that, a green run
 * could be measuring the developer's exported shell rather than the port.
 *
 * `t` is a `node:test` context, used only for the diagnostic line — a run that removed four PATH
 * entries and one that removed none are different experiments and the log has to say which.
 *
 * ⚠ AN EMPTY PATH IS NOW A VALID STATE, AND IT USED TO THROW. The old guard raised "PATH held no
 * python at all, so this run proves nothing … the gate needs a python to remove", which was
 * exactly right while Python was a real dependency of this repository and is exactly wrong now,
 * for two independent reasons:
 *
 *   * the package's own acceptance gate is "install it in a container with NO PYTHON AT ALL and
 *     run it". In that container every one of this function's nine call sites raised, and the
 *     suite failed with a message about the gate instead of a verdict about the product — the
 *     gate refusing to run in the one environment it was written to certify;
 *   * the reference's removal takes `actions/setup-python` out of CI with it, so the same throw
 *     silently became a dependency on what the runner image happens to ship.
 *
 * WHAT THE GUARD WAS PROTECTING IS KEPT, and it is not "there must be a python". It is that a
 * caller must never BELIEVE it removed one when it did not: on a machine that has an
 * interpreter, "it ran without python" is strong evidence, and on a machine that never had one
 * the same green is true and says nothing at all. Those are two different experiments wearing
 * one result, and conflating them is the failure. So the removal-of-nothing case passes — and
 * announces itself, in the same channel the removal case already used. A skip nobody can see in
 * the log is the thing actually worth refusing.
 */
export function strippedEnv(t, home) {
  const { stripped, dropped } = pathWithoutPython();
  if (dropped.length === 0) {
    t.diagnostic('NO PYTHON WAS REMOVED — this PATH held none to begin with. The run below is '
      + 'VACUOUS rather than failing: its result is true and is not evidence that the entry '
      + 'point would have declined to find an interpreter, because there was none to find. '
      + 'This is the EXPECTED state in a no-python install container and on a runner that no '
      + 'longer sets an interpreter up.');
  } else {
    t.diagnostic(`${dropped.length} PATH entries held an interpreter and were removed`);
  }
  const env = { ...cellEnv(home), PATH: stripped };
  delete env.PYTHON;
  return env;
}

function envGet(name) {
  for (const [k, v] of Object.entries(process.env)) {
    if (k.toLowerCase() === name.toLowerCase()) return v;
  }
  return undefined;
}

function envDelete(name) {
  for (const k of Object.keys(process.env)) {
    if (k.toLowerCase() === name.toLowerCase()) delete process.env[k];
  }
}
