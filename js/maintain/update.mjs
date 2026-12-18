/**
 * Self-update: `git pull` the install's own origin, validate, rebuild.
 *
 * The one operation a user MUST always be able to run: every other verb can be broken by a bad
 * release, and this is the verb that fetches the fix.
 *
 * WHY THIS MODULE SPAWNS, AND WHY THE ARGUMENT IS NOT THE JOB RUNNER'S. `js/web/jobs.mjs`
 * re-executes this program for ISOLATION — a synchronous verb in the daemon's event loop
 * would freeze the poll that watches it. Here the reason is different and, for once,
 * unarguable: **the code on disk changes halfway through.** `_pull_and_validate`
 * fast-forwards the working tree and then has to ask the PULLED source whether it is sound;
 * `_rebuild_bundle` has to render with the PULLED generator. An in-process call answers with
 * the modules this process loaded before the merge — it would validate the old source, pass,
 * and then render the old source into the bundle, reporting success. That is not a slower
 * version of the right answer, it is the wrong one. So `runDoctor`, `rebuildBundle` and
 * `rebuildInstalls` each start a fresh interpreter over the tree as it now is, and
 * `ALLOWED_SPAWNS` in `tests/unit/hook_cli.test.mjs` carries the argv. The same reason is why
 * the two modules this file reaches lazily (`js/build/generate.mjs`, `js/web/daemon.mjs`) are
 * loaded BEFORE the pull and not at their call sites: an `import()` after the merge would mix
 * pulled files with the ones already cached, and a renamed export kills the upgrade mid-way.
 *
 * `git` is the fourth spawn and the plainest: there is no git library in the Node stdlib,
 * and the port will not vendor one. Every git call goes through the `gitRun` seam —
 * which-guarded, credential-redacted, and it never throws.
 *
 * WHAT THE GATE CANNOT SEE, stated rather than implied. `tests/unit/update_git.test.mjs` and
 * `tests/unit/update_flow.test.mjs` run each arm against a private clone of a bare origin the
 * fixture builds, so no test can reach a network — which is a safety property and a blind
 * spot at once: `git fetch --progress` over a local path prints NOTHING, so
 * `fetchStreaming`'s reader, its phase filter and its 15s heartbeat are reachable in every
 * run and varied in none. The phase filter is gated over a recorded transcript in
 * `tests/unit/update_git.test.mjs`; the heartbeat and the hard deadline are gated by nothing.
 *
 * ALSO HERE, SINCE P8b: the bootstrap step runner
 * (`cmdBootstrap`, `bootstrapPlain`) at the bottom of this file. Still NOT here: `main`, the
 * launchers' self-heal entry. Every web action row crosses — see `js/web/jobs.mjs`.
 * `parseOrigin` is ported in full here even though only `upgrade`
 * needs its fallback, because P8c's docs `about` kind needs the slug half and splitting one
 * pure function across two phases is how a second classifier gets written.
 */
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ROOT } from '../build/source.mjs';
import { exportImprovements, flushExportNotes } from '../inspect/diff.mjs';
import { opencodeConfigDir } from '../hosts/hosts.mjs';
import { appendText, copyFile, printOut, printErr, readText, writeText } from '../lib/fs.mjs';
import { comparePaths, toPlatformPath, which } from '../lib/paths.mjs';
import { WHITESPACE, parseIntStrict, stripWhitespace } from '../lib/text.mjs';
import { NO_WINDOW } from '../lib/proc.mjs';

/**
 * `_CREDS_RE` / `_redact_url_creds` — strip a `user[:token]@` userinfo out of any URL in
 * `text` so a tokened remote never reaches a log line or an HTTP response.
 *
 * `WHITESPACE` rather than `\s`: the class is NEGATED, so the two definitions disagree about
 * whether a `\uFEFF` or a `\u001c` ends the userinfo. Unreachable through a git remote and
 * spelled correctly anyway, for the reason `js/lib/fs.mjs` gives — an approximated
 * primitive is the one that is wrong the day something reaches it.
 */
const CREDS_RE = new RegExp(`(://)[^/@${WHITESPACE}]+@`, 'g');

export function redactUrlCreds(text) {
  return (text || '').replace(CREDS_RE, '$1');
}

// `_NO_WINDOW` was defined here and PRIVATE to this module, which is how `js/inspect/doctor.mjs`
// and the hook module came to spawn without it — see `js/lib/proc.mjs` for the flag, the
// capturing-only rule behind it, and why a miss here is invisible to every byte gate.

/** `subprocess.run(..., capture_output=True, encoding="utf-8")` reads in UNIVERSAL NEWLINES. */
function universal(s) {
  return (s || '').replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

export const DEFAULT_ORIGIN = { url: 'https://github.com/Arylmera/Geneseed',
  githubSlug: 'Arylmera/Geneseed' };

/**
 * `_git(*args, timeout=10, network=False)` — `git -C ROOT <args>` per the shared contract:
 * which-guarded, no-window, stripped + credential-redacted, NEVER raises. Returns
 * `[rc, out, err]`; `rc` is null when git is absent or the spawn failed.
 *
 * `which` and not a bare `'git'`: the reference answers `(None, "", "")` — which
 * `preflight` reports as "git is not installed or not on PATH" — when the lookup misses,
 * and a port that let the OS resolve the name would get an ENOENT instead and have to guess
 * which of the two it was.
 *
 * `maxBuffer` is raised because Python has no such limit; the default 1 MB is reachable by
 * `git status --porcelain` in a large dirty tree and a truncated read there is silently
 * "clean enough".
 */
export function gitRun(args, { timeout = 10, network = false } = {}) {
  const exe = which('git');
  if (!exe) return [null, '', ''];
  const cmd = ['-C', String(ROOT)];
  let env;
  if (network) {
    env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
    cmd.push('-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=15');
  }
  cmd.push(...args.map(String));
  const r = spawnSync(exe, cmd, {
    encoding: 'utf8', timeout: timeout * 1000, env, maxBuffer: 64 * 1024 * 1024, ...NO_WINDOW,
  });
  // A spawn error, an OS error or a timeout. A signal-killed git has `status === null` too;
  // no call site distinguishes the two, so both mean "git did not answer".
  if (r.error || r.status === null) return [null, '', ''];
  return [r.status,
    redactUrlCreds(stripWhitespace(universal(r.stdout))),
    redactUrlCreds(stripWhitespace(universal(r.stderr)))];
}

/**
 * `urlsplit(o)`, reduced to the two fields `parseOrigin` reads.
 *
 * `new URL()` is NOT this: it throws on `C:\Users\me\origin.git` (a fixture's remote, and a
 * plain relative remote on any machine) where `urlsplit` answers with a scheme of `c` and no
 * host at all, which is what sends `parseOrigin` to its DEFAULT_ORIGIN fallback. Reproduced
 * rather than approximated because the fallback is the arm every local checkout takes.
 */
function urlsplitHostPath(o) {
  let rest = o.split('#', 1)[0];
  rest = rest.split('?', 1)[0];
  // A scheme is `[A-Za-z][A-Za-z0-9+.-]*` before the first `:` — and only then. `urlsplit`
  // leaves `foo:bar` alone when `foo` is not a legal scheme, which is what keeps an scp-form
  // remote out of this branch (the caller checks for that shape first anyway).
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):(.*)$/s.exec(rest);
  if (m) rest = m[2];
  let netloc = '';
  if (rest.startsWith('//')) {
    const after = rest.slice(2);
    const cut = after.search(/[/?#]/);
    netloc = cut === -1 ? after : after.slice(0, cut);
    rest = cut === -1 ? '' : after.slice(cut);
  }
  // `.hostname`: userinfo dropped at the LAST `@`, port dropped at the last `:` outside
  // brackets, IPv6 brackets stripped, lowercased.
  let host = netloc.includes('@') ? netloc.slice(netloc.lastIndexOf('@') + 1) : netloc;
  if (host.startsWith('[')) host = host.slice(1, host.indexOf(']') === -1 ? undefined
    : host.indexOf(']'));
  else if (host.includes(':')) host = host.slice(0, host.indexOf(':'));
  return { host: host.toLowerCase(), path: rest };
}

/**
 * `_parse_origin(origin)` — `(browser url, github_slug)` from a git remote URL of any scheme.
 * Userinfo and port dropped from the url; slug set only for a two-segment github.com path.
 */
export function parseOrigin(origin) {
  const o = stripWhitespace(origin || '');
  let host = '';
  let p = '';
  if (!o.includes('://') && o.includes('@') && o.split('@').slice(1).join('@').includes(':')) {
    // scp-form `git@host:owner/repo`. `split("@", 1)[1]` keeps everything after the FIRST
    // `@`, and `split(":", 1)` everything after the first colon.
    const afterAt = o.slice(o.indexOf('@') + 1);
    host = afterAt.slice(0, afterAt.indexOf(':'));
    p = afterAt.slice(afterAt.indexOf(':') + 1);
  } else {
    const u = urlsplitHostPath(o);
    host = u.host;
    p = u.path;
  }
  host = host.toLowerCase();
  p = p.replace(/^\/+/, '').replace(/\/+$/, '');
  if (p.toLowerCase().endsWith('.git')) p = p.slice(0, -4);
  if (!(host && p)) return DEFAULT_ORIGIN;
  const url = `https://${host}/${p}`;
  let slug = null;
  if (host === 'github.com') {
    const segs = p.split('/').filter(Boolean);
    if (segs.length === 2) slug = segs.join('/');
  }
  return { url, githubSlug: slug };
}

/** `_origin_display()` — the install's origin as a display record, or DEFAULT_ORIGIN. */
export function originDisplay() {
  const [rc, out] = gitRun(['remote', 'get-url', 'origin']);
  if (rc !== 0 || !out) return DEFAULT_ORIGIN;
  return parseOrigin(out);
}

const PRE_MSG = {
  no_git_exe: ['info', 'git is not installed or not on PATH — install git to enable updates.'],
  // Names BOTH routes rather than detecting which one this is. Since the npm package, the
  // commonest way to reach this arm is an `npm i -g geneseed` install, for which "re-clone
  // it with git" was exactly the wrong instruction.
  not_git: ['info', "This Geneseed install isn't a git checkout — update it with `npm install -g geneseed@latest`, or re-clone it with git."],
  detached: ['info', 'HEAD is detached (a tag/commit is checked out). Run `git checkout <branch>` to re-enable updates.'],
  no_upstream: ['info', 'Your branch has no upstream — set one with `git branch --set-upstream-to`.'],
  dirty: ['info', 'You have local changes in the Geneseed folder. Commit or stash them, then update.'],
  ready: ['info', ''],
};

function pre(code) {
  const [kind, message] = PRE_MSG[code];
  return { ok: code === 'ready', code, kind, message };
}

/**
 * Is ROOT itself a git checkout, even one whose git cannot answer? An npm install under a
 * project's `node_modules` is INSIDE someone else's work tree and is not a checkout: only ROOT's
 * own top level, or its own `.git` entry (a damaged repository or a missing binary), says so.
 */
function isGitCheckout() {
  if (existsSync(path.join(String(ROOT), '.git'))) return true;
  const [rc, top] = gitRun(['rev-parse', '--show-toplevel']);
  if (rc !== 0 || !top) return false;
  try { return realpathSync(top) === realpathSync(String(ROOT)); } catch { return false; }
}

/** `_preflight()` — Phase A, local only, no network. Never raises. */
export function preflight() {
  let [rc, out] = gitRun(['rev-parse', '--is-inside-work-tree']);
  if (rc === null) return pre('no_git_exe');
  if (rc !== 0 || out !== 'true') return pre('not_git');
  [rc, out] = gitRun(['symbolic-ref', '-q', 'HEAD']);
  if (rc !== 0 || !out) return pre('detached');
  [rc] = gitRun(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  if (rc !== 0) return pre('no_upstream');
  [rc, out] = gitRun(['-c', 'core.fileMode=false', '-c', 'core.autocrlf=false',
    'status', '--porcelain', '--untracked-files=no']);
  if (rc !== 0) return pre('not_git');
  if (out) return pre('dirty');
  return pre('ready');
}

/** `_fetch_timeout()`. `parseIntStrict` is null where `int()` raises, which is the `except` arm. */
export function fetchTimeout() {
  const n = parseIntStrict(process.env.GENESEED_NET_TIMEOUT ?? '120');
  if (n === null) return 120;
  return Math.max(30, n);
}

/**
 * `_count(s)` — `int(s) if s.isdigit() else 0`.
 *
 * ASCII-only on purpose. `str.isdigit()` is true for `'٣'` and `'²'`, on which `int()` then
 * RAISES — a reference crash no caller could survive, and one no git output can produce
 * (`rev-list --count` prints ASCII). Reproducing the crash would be reproducing a bug; the
 * divergence is confined to input git cannot emit and is recorded rather than matched.
 */
function countOccurrences(s) {
  const t = stripWhitespace(s || '');
  return /^[0-9]+$/.test(t) ? Number(t) : 0;
}

/**
 * `_kill_tree(p)` — kill a fetch AND its helpers (git-remote-https). Killing only `git`
 * leaves the helper holding the output pipe (and `.git` lock files on Windows), which is
 * how a timed-out fetch used to hang the updater forever.
 */
export function killTree(child) {
  try {
    if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
    else {
      // `which`, never a bare name (a bare name resolves against the cwd first on Windows);
      // no taskkill on PATH falls through to the `child.kill()` below.
      const taskkill = which('taskkill');
      if (!taskkill) throw new Error('taskkill not on PATH');
      spawnSync(taskkill, ['/F', '/T', '/PID', String(child.pid)],
        { encoding: 'utf8', timeout: 15000, ...NO_WINDOW });
    }
  } catch {
    try { child.kill(); } catch { /* already gone */ }
  }
}

/**
 * `_reader`'s phase filter — log a progress line only when its PHASE changes.
 *
 * Pure, and exported for the corpus: git repaints `Receiving objects:  43%` hundreds of
 * times and universal-newline decoding turns every `\r` repaint into its own line, so
 * without this a 30-second fetch writes a thousand lines into the install log. No cell can
 * reach it — a local-path fetch prints nothing at all — so
 * `tests/unit/update_git.test.mjs` runs it over a recorded fetch transcript instead.
 *
 * Returns `[linesToLog, lastPhase]`, splitting the reference's loop from its side effects.
 * @returns {[string[], string]}
 */
export function fetchPhases(rawLines, last = '') {
  const out = [];
  for (const raw of rawLines) {
    const line = redactUrlCreds(stripWhitespace(raw));
    if (!line) continue;
    const phase = line.split(':')[0];
    if (phase !== last) {
      out.push(line);
      last = phase;
    }
  }
  return [out, last];
}

/**
 * `_fetch_streaming(log)` — `git fetch --progress` with live output, a heartbeat, and a HARD
 * deadline. Returns `[rc, tail]`; `rc` null on spawn failure or timeout.
 *
 * ASYNCHRONOUS where the reference is a thread plus a poll loop, and that is the honest
 * translation rather than a shortcut: Python needs the reader thread because `for raw in
 * p.stdout` blocks, and the 0.25s poll exists to give the deadline somewhere to live. Node's
 * stream is already event-driven, so the same three behaviours — stream, beat, deadline —
 * are a `data` handler and two timers, and `bin/geneseed-cli.mjs` has awaited its verbs
 * since P6h.
 */
export async function fetchStreaming(log = null) {
  const exe = which('git');
  if (!exe) return [null, 'git is not installed or not on PATH'];
  const timeout = fetchTimeout();
  const args = ['-C', String(ROOT),
    '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=15',
    'fetch', '--progress'];
  let child;
  try {
    child = spawn(exe, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      // `start_new_session=True` on POSIX — the process GROUP `killTree` signals.
      detached: process.platform !== 'win32',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      ...NO_WINDOW,
    });
  } catch (e) {
    return [null, String(e && e.message ? e.message : e)];
  }
  const lines = [];
  let last = '';
  let pending = '';
  const feed = (chunk) => {
    // Python reads this pipe in TEXT mode, so `\r` — git's progress repaint — is a line
    // break as much as `\n` is. A port that split on `\n` alone would hand one enormous
    // line to the phase filter and log the whole fetch as a single entry.
    pending += chunk;
    const parts = pending.split(/\r\n|\n|\r/);
    pending = parts.pop();
    const [emit, next] = fetchPhases(parts, last);
    last = next;
    for (const p of parts) {
      const s = redactUrlCreds(stripWhitespace(p));
      if (s) lines.push(s);
    }
    if (log) for (const l of emit) log(`[geneseed]   ${l}`);
  };
  // `stderr=subprocess.STDOUT`: git writes its progress to stderr and the reference merges
  // the two into one ordered stream before reading.
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', feed);
  child.stderr.on('data', feed);

  const start = Date.now();
  let nextBeat = 15000;
  let timedOut = false;
  const beat = setInterval(() => {
    const elapsed = Date.now() - start;
    if (elapsed >= timeout * 1000) {
      timedOut = true;
      killTree(child);
      return;
    }
    if (log && elapsed >= nextBeat) {
      log(`[geneseed]   ... still fetching (${Math.floor(elapsed / 1000)}s elapsed)`);
      nextBeat += 15000;
    }
  }, 250);
  const status = await new Promise((resolve) => {
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code));
  });
  clearInterval(beat);
  if (pending) feed('\n');
  const tail = lines.slice(-5).join('\n');
  if (timedOut) {
    if (log) log(`[geneseed] ✗ fetch produced nothing for ${timeout}s — killed it.`);
    return [null, tail];
  }
  return [status, tail];
}

/**
 * `_measure_upstream(log)` — Phase B: fetch (streamed), then classify. Returns
 * `[code, behind, err]` with `code` ∈ {ready, fetch_failed, no_upstream, unrelated, diverged,
 * uptodate}.
 *
 * `no_upstream` HERE, AFTER PREFLIGHT SAID THERE WAS ONE: the fetch itself can take it away.
 * An upstream branch deleted on the remote, fetched with `fetch.prune`, leaves `@{u}` naming
 * nothing — both counts then fail, and read as two zeros they said "already up to date".
 */
export async function measureUpstream(log = null) {
  const [rc, err] = await fetchStreaming(log);
  if (rc !== 0) return ['fetch_failed', 0, err];
  const [arc, aheadRaw] = gitRun(['rev-list', '--count', '@{u}..HEAD']);
  const [brc, behindRaw] = gitRun(['rev-list', '--count', 'HEAD..@{u}']);
  if (arc !== 0 || brc !== 0) return ['no_upstream', 0, ''];
  const ahead = countOccurrences(aheadRaw);
  const behind = countOccurrences(behindRaw);
  if (ahead > 0) {
    const [mrc] = gitRun(['merge-base', 'HEAD', '@{u}']);
    return [mrc === 0 ? 'diverged' : 'unrelated', 0, ''];
  }
  if (behind === 0) return ['uptodate', 0, ''];
  return ['ready', behind, ''];
}

const DOCTOR_TIMEOUT_MS = 300 * 1000;

const DOCTOR_LEGEND = [
  '[geneseed] doctor problem legend — what the lines above mean / how to fix:',
  "  • 'dead link'          → a skill/agent body links a sibling as <dir>/<name>.md; use the BARE <name>.md (source bug)",
  "  • 'unresolved token'   → a {{TOKEN}} is missing from a theme; add it to ALL theme JSONs",
  "  • 'incomplete source'  → AGENT.md lists a skill whose file isn't in this snapshot (usually a mid-publish cache — retry)",
  "  • 'stale' / 'missing'  → the rendered Harness/ is out of sync (rebuild locally; harmless on a fresh clone)",
  "  • 'parity'             → the themes disagree on which tokens exist",
  "  • 'escapes the bundle' → an absolute or ../ path leaked into a rendered file",
];

/**
 * `_run_doctor(cand)` — validate a source tree with its OWN `doctor --all --no-bundle`.
 * Returns `[passed, output]`. A nonzero exit is a failure. `passed` is `null` when the doctor
 * gave no verdict at all (timeout, kill or spawn error): a busy machine can outrun the deadline,
 * and that says nothing about the pulled source. The deadline is judged by this process's clock
 * too, since a kill can read as exit 1 on Windows. A kill from outside, inside the deadline,
 * cannot be told from a real exit 1.
 *
 * THE SPAWN THAT CANNOT BE AN IMPORT. `cand` is the tree as it exists AFTER the merge, and
 * this process's module graph was loaded before it. `cmdDoctor` in-process would validate the
 * source this program started with and pass, which is the one answer that must never be
 * given here — the gate exists to catch a bad upstream commit.
 */
export function runDoctor(cand, timeoutMs = DOCTOR_TIMEOUT_MS) {
  const started = Date.now();
  const r = spawnSync(process.execPath,
    [path.join(String(cand), 'bin', 'geneseed-cli.mjs'), 'doctor', '--all', '--no-bundle'],
    { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024, ...NO_WINDOW });
  if (r.error || r.status === null) {
    return [null, `[geneseed] doctor gate could not run: ${r.error || 'no exit status'}`];
  }
  if (r.status !== 0 && Date.now() - started >= timeoutMs) {
    return [null, `[geneseed] doctor gate could not run: stopped at its ${timeoutMs} ms deadline`];
  }
  // `stderr=subprocess.STDOUT` — the reference gives the child ONE handle, so its two
  // streams are interleaved in write order and arrive as `proc.stdout`. `spawnSync` has no
  // way to hand two descriptors the same pipe, so the two are concatenated instead: equal
  // whenever the child writes to only one of them, which `doctor` does (`js/inspect/doctor.mjs`
  // reports every problem through `printOut`), and the reason the two doctor cells below are
  // the gate on this rather than a comment. If a future check reports on stderr the
  // ORDERING here is what would differ, not the content.
  return [r.status === 0, universal(r.stdout) + universal(r.stderr)];
}

/**
 * `_pull_and_validate(log)` — fast-forward to `@{u}`, then doctor-gate with exact rollback.
 *
 * `collision` ONLY WHEN GIT SAYS SO. A fast-forward can fail for other reasons — a lock file, a
 * permission, a merge refused outright — and calling every one an untracked-file collision
 * sent the user hunting for a file that is not there, with an info exit (3) over an error.
 *
 * THE ROLLBACK IS `reset --keep`, NEVER `--hard`. The doctor window lasts up to 300 s, and an
 * edit made in the checkout meanwhile is a tracked edit `--hard` would destroy without a word.
 * `--keep` refuses instead when such an edit touches a file the rollback must change; that
 * refusal is reported as itself — the user is left on the pulled commit, with the command to
 * finish the rollback — rather than as a rollback that did not happen.
 *
 * The doctor and what follows it are `gatePulled`. A new pull over an unchecked one takes its
 * rollback point from `pendingGate`, since HEAD is then a commit no verdict covers.
 *
 * THE RECORD GOES DOWN BEFORE THE MERGE, so an update killed during the doctor leaves one too. A
 * record that cannot be written stops the pull: nothing could hold a later rebuild back. A merge
 * that then fails leaves it naming HEAD, which `pendingGate` drops.
 */
export function pullAndValidate(log, doctorTimeoutMs = DOCTOR_TIMEOUT_MS) {
  const [rc0, old] = gitRun(['rev-parse', 'HEAD']);
  if (rc0 !== 0 || !old) return [false, 'not_git', 'could not read HEAD'];
  const pending = pendingGate();
  if (pending?.blocked) return [false, 'gate_unknown', pending.blocked];
  const verified = pending?.verified ?? old;
  if (!setPendingGate(verified)) {
    return [false, 'gate_unrecorded',
      'Update stopped before the pull: it could not write its record under .git, so an '
      + 'unfinished doctor could not hold the rebuild back. Nothing changed.'];
  }
  log('[geneseed] fast-forwarding to upstream ...');
  const [rc1, , err] = gitRun(['merge', '--ff-only', '@{u}'], { timeout: 60 });
  if (rc1 !== 0) {
    if (/would be overwritten/.test(err)) {
      return [false, 'collision',
        'Update blocked — a new upstream file collides with a local untracked '
        + 'file. Move or remove it, then update.\n' + err];
    }
    return [false, 'merge_failed', `Update failed — could not fast-forward to upstream.\n${err}`];
  }
  const [rc2, pulled] = gitRun(['log', '--oneline', '--no-decorate', '-20', `${old}..HEAD`]);
  if (rc2 === 0 && pulled) {
    log('[geneseed] pulled:');
    for (const line of pulled.split('\n')) log(`  ${line}`);
  }
  return gatePulled(verified, log, doctorTimeoutMs);
}

/**
 * Where the unchecked state lives: under `.git`, so it dirties nothing. One record per branch, so
 * a rollback can only ever move the branch the pull landed on. Null when git cannot say.
 *
 * KNOWN GAP, STATED RATHER THAN CLOSED: a record belongs to a branch NAME, so a branch the user
 * creates (and sets to track) at a commit that an unfinished doctor never judged starts with no
 * record, and nothing holds its rebuild back. Closing it means keying the record by commit, and a
 * pull would then need a record per ancestor; the doctor gate is a guard for the pull `update`
 * itself made, not an audit of every tree a user checks out.
 */
function pendingGateFile() {
  const [rc0, branch] = gitRun(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (rc0 !== 0 || !branch) return null;
  const name = `geneseed-doctor-pending-${encodeURIComponent(branch)}`;
  const [rc1, rel] = gitRun(['rev-parse', '--git-path', name]);
  return rc1 === 0 && rel ? path.resolve(String(ROOT), rel) : null;
}

function setPendingGate(verified) {
  const file = pendingGateFile();
  if (!file) return false;
  try {
    writeText(file, `${verified}\n`);
    return true;
  } catch { return false; }
}

/** Failing here is safe: a record left behind only asks the doctor once more. */
function clearPendingGate() {
  const file = pendingGateFile();
  try { if (file) rmSync(file, { force: true }); } catch { /* the next update asks again */ }
}

/**
 * `null` when this branch has nothing unchecked, `{ verified }` with the last commit a verdict
 * covers while HEAD is ahead of it, `{ blocked }` with a message when nobody can tell.
 *
 * ONLY TWO ANSWERS DROP A RECORD: git saying the commit is not an ancestor (rc 1), and HEAD back
 * on it. Both mean the user moved on. A timeout, an empty record or any other failure says
 * nothing about the tree, so it refuses the rebuild and the record stays.
 */
export function pendingGate() {
  // A repository with no commits has no pull to have left a record on: nothing to honour.
  const [rcHead, , errHead] = gitRun(['rev-parse', '--verify', '-q', 'HEAD']);
  if (rcHead === 1 && !errHead) return null;
  const blocked = (why) => ({
    blocked: `Update stopped: the record of an unfinished doctor cannot be trusted (${why}), so this `
      + 'source may be unchecked. Run `geneseed doctor --all`. If it is clean, delete the '
      + 'geneseed-doctor-pending-* file under .git, then update.',
  });
  const file = pendingGateFile();
  if (!file) return blocked('git did not answer');
  let verified;
  try {
    if (!existsSync(file)) return null;
    verified = stripWhitespace(readText(file));
  } catch (e) { return blocked(e.message); }
  if (!verified) return blocked('it is empty');
  const [rc0, head] = gitRun(['rev-parse', 'HEAD']);
  const [rc1] = gitRun(['merge-base', '--is-ancestor', verified, 'HEAD']);
  if (rc0 !== 0 || (rc1 !== 0 && rc1 !== 1)) return blocked(`git cannot place ${verified}`);
  if (rc1 === 1 || head === verified) {
    clearPendingGate();
    return null;
  }
  return { verified };
}

/**
 * Why a direct `setup` or `rebuild-all` must not run now, or null. Both render this source, and an
 * unfinished doctor (a record under `.git`) means nothing has judged it: `upgrade` and `bootstrap`
 * hold back for the record, and a direct call used to walk around it. An npm install has no record.
 */
export function gateRefusal() {
  if (!isGitCheckout()) return null;
  const g = pendingGate();
  if (!g) return null;
  return g.blocked ?? 'the source has no doctor verdict yet. Run `geneseed update` (it runs the '
    + 'doctor first), then retry.';
}

/**
 * The doctor gate over HEAD, with `verified` as the commit to roll back to.
 *
 * `doctor_unfinished` IS NOT A FAILED GATE, AND NOT A PASS. With no verdict the pull stays, because
 * rolling back called a healthy pull bad. But the record under `.git` holds the rebuild back: the
 * next update finds nothing to pull, and without it would rebuild from a tree nothing has judged.
 * It asks here again, and only a verdict clears the record. A refused rollback keeps it too. The
 * caller wrote the record, or found it, so nothing here needs to.
 */
export function gatePulled(verified, log, doctorTimeoutMs = DOCTOR_TIMEOUT_MS) {
  log('[geneseed] validating the pulled source (doctor — can take a minute) ...');
  const [passed, output] = runDoctor(ROOT, doctorTimeoutMs);
  log(output.replace(/\n+$/, ''));
  if (passed === null) {
    return [false, 'doctor_unfinished',
      'the doctor did not finish, so the pulled source is UNCHECKED: nothing says it is bad. '
      + 'You stay on the pulled commit and nothing was rebuilt. Run `geneseed update` again when '
      + 'the machine is quieter: it runs the doctor first and rebuilds only on a pass.'];
  }
  if (!passed) {
    const [rc3, , rerr] = gitRun(['reset', '--keep', verified], { timeout: 60 });
    for (const line of DOCTOR_LEGEND) log(line);
    if (rc3 !== 0) {
      return [false, 'doctor_fail',
        'the pulled source FAILS validation, and the rollback was REFUSED — a file it must '
        + 'restore was edited while the doctor ran, and those edits were kept. You are still '
        + `on the pulled commit; save your edits, then roll back with: git reset --keep ${verified}\n`
        + rerr];
    }
    clearPendingGate();
    return [false, 'doctor_fail',
      'the pulled source FAILS validation — rolled back to the previous commit. '
      + 'Fix the problems listed above.'];
  }
  clearPendingGate();
  return [true, 'ready', ''];
}

/** `_logfile()` — persistent install log, overridable with `$GENESEED_LOG`. */
export function logfile() {
  const env = process.env.GENESEED_LOG;
  // `Path(env)`, stringified with the platform separator when `upgrade` prints it — the same
  // rule `GENESEED_OUT` needed. No cell can set this (`cell_env` clears every `GENESEED_*`
  // and no upgrade cell re-adds it), so it is spelled from the rule rather than from a gate.
  if (env) return toPlatformPath(env);
  return path.join(os.homedir(), '.geneseed-install.log');
}

/** `_Log` — print (flushed) and append, with a temp-dir fallback when `$HOME` is read-only. */
export class Log {
  constructor() {
    this.path = logfile();
    try {
      writeText(this.path, '');                       // truncate
    } catch {
      this.path = path.join(os.tmpdir(), 'geneseed-install.log');
      try { writeText(this.path, ''); } catch { this.path = null; }
    }
  }

  call(msg) {
    printOut(`${msg}\n`);
    if (this.path !== null) {
      try { appendText(this.path, `${msg}\n`); } catch { /* OSError: pass */ }
    }
  }
}

/** `_resolve_emit` — `$GENESEED_EMIT` > global-config marker > bundle marker > files. */
export function resolveEmit(cfg, out) {
  const env = process.env.GENESEED_EMIT;
  if (env) return env;
  for (const marker of [path.join(String(cfg), '.geneseed-emit'),
    path.join(String(out), '.geneseed-emit')]) {
    try {
      const val = stripWhitespace(readText(marker));
      if (val) return val;
    } catch { /* OSError: pass */ }
  }
  return 'files';
}

/** `_marker_theme` — global-config marker > bundle marker > "" (none). */
export function markerTheme(cfg, out) {
  for (const marker of [path.join(String(cfg), '.geneseed-theme'),
    path.join(String(out), '.geneseed-theme')]) {
    try {
      const val = stripWhitespace(readText(marker));
      if (val) return val;
    } catch { /* OSError: pass */ }
  }
  return '';
}

/**
 * `_config_theme(here)` — the theme the checkout's `harness.config.json` asks for. Fallback
 * only; a bundle marker still wins. Read before the pull, but nothing local is at stake: the
 * file is tracked and `preflight` refuses a dirty tree, so the value read is the committed one.
 */
export function configTheme(here) {
  try {
    const data = JSON.parse(readText(path.join(String(here), 'harness.config.json')));
    return String(data.theme || '');
  } catch { return ''; }
}

/**
 * `_migrate_stray_bundle` — copy host state (context.json, memory/) from an OLD in-folder
 * bundle to the canonical sibling `out` BEFORE rebuilding, then set the stray ASIDE.
 *
 * THE STRAY IS RENAMED, NEVER DELETED (B9). The rescue covers context.json and memory/ only, and
 * memory/ only when `out` has none; the old `rmSync` took everything else with it (user-rules.md,
 * PROFILE.md, notebook/, a wiki manifest) from a folder `.gitignore` hides, so git could not
 * bring it back. It now moves whole to `archived-Harness/<stamp>` beside it, also git-ignored.
 * With the stray gone the next run returns at the stat, which is what makes this idempotent.
 *
 * "IS `out` THE STRAY ITSELF?" IS A PATH COMPARISON, NOT A STRING ONE. `GENESEED_OUT` is typed
 * by a user, so on Windows `c:\x\Geneseed\harness` is the same directory as the stray and was a
 * different string: the rescue was skipped as "nothing to move into", and the `rmSync` at the
 * bottom then deleted the LIVE bundle — memory/ and context.json with it.
 */
export function migrateStrayBundle(here, out, log, now = new Date()) {
  const stray = path.join(String(here), 'Harness');
  const outStr = String(out);
  if (comparePaths(path.resolve(outStr), path.resolve(stray)) === 0) return;
  try { if (!statSync(stray).isDirectory()) return; } catch { return; }
  mkdirSync(outStr, { recursive: true });
  const ctx = path.join(stray, 'context.json');
  if (existsSync(ctx) && statSync(ctx).isFile() && !existsSync(path.join(outStr, 'context.json'))) {
    copyFile(ctx, path.join(outStr, 'context.json'));
    log(`[geneseed] rescued context.json from ${stray} -> ${outStr}`);
  }
  for (const mem of ['memory', 'anamnesis']) {
    const src = path.join(stray, mem);
    if (existsSync(src) && statSync(src).isDirectory() && !existsSync(path.join(outStr, mem))) {
      // `shutil.copytree`, which copies with `copy2` semantics — `preserveTimestamps` is
      // the half that matters (the permission bits are the deliberate deviation
      // `js/lib/fs.mjs`'s `copyFile` already documents for the same reason).
      cpSync(src, path.join(outStr, mem), { recursive: true, preserveTimestamps: true });
      log(`[geneseed] rescued ${mem}/ from ${stray} -> ${outStr}`);
    }
  }
  const archive = path.join(String(here), 'archived-Harness');
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  let dest = path.join(archive, stamp);
  for (let n = 2; existsSync(dest); n += 1) dest = path.join(archive, `${stamp}-${n}`);
  mkdirSync(archive, { recursive: true });
  renameSync(stray, dest);
  log(`[geneseed] stray in-folder bundle ${stray} set aside in ${dest} (canonical: ${outStr}); delete it when you are done with it`);
}

/**
 * `sys.stdout.flush()` before an INHERITING spawn — `_harness_core.run`'s second half (P5f),
 * which this module needs for the same reason and by a different mechanism.
 *
 * Python block-buffers a redirected stdout, so a parent that prints and then spawns a child
 * sharing the handle has its own line arrive last. Node's `process.stdout` is asynchronous
 * for a PIPE on macOS (synchronous on Windows and Linux), so the same reordering is a
 * platform-specific bug here — invisible to every cell on this machine, which is exactly the
 * kind of thing that ships. Awaiting the drain costs one tick and closes it everywhere.
 */
async function drainStdout() {
  if (process.stdout.writableLength === 0) return;
  await new Promise((resolve) => { process.stdout.write('', resolve); });
}

/**
 * The flags that re-emit the install at `dir` on its OWN axes — footprint, posture, mode,
 * trust, doctrine packs, excluded rules, excluded skills, gates, kits, shared tier — or `[]`
 * when no build ever wrote a marker there. Every axis the preserve guard compares
 * (js/build/profile.mjs) has to be here, or `upgrade` is refused on the one it left out.
 *
 * WITHOUT THEM THE REBUILD RESETS THE INSTALL. The generator's defaults are not the install's:
 * a missing `--footprint` is `lean`, and posture, mode, packs and excluded rules come from
 * `harness.config.json`. So a `full`, mentor, narrowed or rule-excluded install was re-emitted
 * as the config default — markers included — and `rebuild-all` right after reads those
 * rewritten markers back through `installProfile`, so the loss stuck. `installProfile` is the
 * one reader of an install's axes; this takes its answer rather than growing a second one.
 *
 * `notify` hears the one-line notice for an excluded skill since merged or retired, as
 * `rebuild-all` prints it. `upgrade` reads it BEFORE the pull, so it reflects the pre-pull
 * alias table: a skill merged by the very commits being pulled is not named until the next run.
 *
 * Only the TAIL of the argv is kept: theme and emit are `upgrade`'s to decide (a theme argument
 * may override the marker), and `setupBuildArgs` opens with exactly those four tokens when it
 * is given no out and no root.
 */
export async function installAxes(dir, { installProfile, setupBuildArgs }, notify = null) {
  if (!existsSync(path.join(String(dir), '.geneseed-emit'))) return [];
  const p = installProfile('opencode', 'global', String(dir), notify);
  return setupBuildArgs('', 'files', null, null, p.footprint, p.posture, p.mode, p.doctrines,
    undefined, p.excludeRules, p.trust, p.excludeSkills, p, p.kits, p.sharedTier, p.contextWindow, p.tiers, p.learn).slice(4);
}

/**
 * `_rebuild_bundle` — render the bundle from the (already-updated) source and bounce a
 * running web daemon. Returns the build subprocess returncode (0 = ok). `axes` is
 * `installAxes` of the target, read before the pull; `bounce` is the daemon module's
 * `bounceDaemonIfRunning`, loaded before the pull for the reason the file header gives.
 */
export async function rebuildBundle(here, out, theme, emit, rootDir, log, axes, bounce) {
  // A -global emit refuses `--out` (it never writes there): the bundle is only the legacy source
  // its empty stores migrate from, which is `--legacy-bundle`'s to name.
  const buildArgs = [emit === 'opencode-global' ? '--legacy-bundle' : '--out', String(out)];
  if (theme) buildArgs.push('--theme', theme);
  if (emit === 'opencode') buildArgs.push('--emit', 'opencode', '--root', String(rootDir));
  else if (emit === 'opencode-global') buildArgs.push('--emit', 'opencode-global');
  buildArgs.push(...axes);
  log(`[geneseed] rebuilding bundle -> ${out} (theme: ${theme || 'config default'}, emit: ${emit}) ...`);
  await drainStdout();
  // THE GENERATOR, RE-EXECUTED. `js/build/generate.mjs`'s `cmdBuild` calls `driverMain` in-process
  // and is right to — nothing has changed under it. Here the source on disk was replaced
  // three statements ago, so this must be a new process reading the new files.
  const proc = spawnSync(process.execPath,
    [path.join(String(here), 'bin', 'build-driver.mjs'), ...buildArgs],
    { cwd: String(here), stdio: 'inherit' });
  if (proc.status !== 0) return proc.status === null ? 1 : proc.status;
  // If a web daemon is running, bounce it so the new source and the freshly rebuilt web/dist
  // take effect — otherwise the open PWA keeps hitting the old code. The web-job exception
  // (`upgrade/the-web-job-marker-...` gates it) lives with the helper.
  await bounce(theme, log);
  return 0;
}

/**
 * `_rebuild_installs` — refresh every registered ACTIVE install via `rebuild-all`. The
 * emit-marker rebuild only covers THIS checkout's own bundle; without this pass a
 * claude-global or bob install keeps serving the OLD render after every upgrade, silently.
 */
async function rebuildInstalls(here, log) {
  log('[geneseed] refreshing every active install (rebuild-all) ...');
  await drainStdout();
  const proc = spawnSync(process.execPath,
    [path.join(String(here), 'bin', 'geneseed-cli.mjs'), 'rebuild-all'],
    { cwd: String(here), stdio: 'inherit' });
  return proc.status === null ? 1 : proc.status;
}

/**
 * `upgrade(themeArg)` — update from the install's own git origin
 * (fast-forward only), doctor-gate, and rebuild the bundle plus every registered install.
 * Returns a process exit code: 0 ok/up-to-date, 3 info precondition, 1 error.
 */
export async function upgrade(themeArg = null) {
  const logger = new Log();
  const log = (m) => logger.call(m);
  const here = String(ROOT);
  // `Path(os.environ.get(...) or ...)`, and `toPlatformPath` is the `Path(str)` half of it: the
  // reference stringifies with the PLATFORM separator, so a `GENESEED_OUT` spelled
  // `C:/x/bundle` — which is how a JSON config, a shell script and this harness's own
  // `{sb/}` placeholder all spell it — reaches the log as `C:\x\bundle`. Six cells differed
  // on exactly that and nothing else.
  const out = toPlatformPath(process.env.GENESEED_OUT || path.join(path.dirname(here), 'Harness'));
  const rootDir = toPlatformPath(process.env.GENESEED_ROOT || path.dirname(out));
  const cfg = opencodeConfigDir();
  const emit = resolveEmit(cfg, out);

  // The LOCAL theme, before the pull overwrites harness.config.json.
  const cfgTheme = configTheme(here);

  const origin = originDisplay();
  const [, branch] = gitRun(['rev-parse', '--abbrev-ref', 'HEAD']);
  log(`[geneseed] update source: ${origin.url}${branch ? ` (branch: ${branch})` : ''}`);

  log('[geneseed] preflight: checking the local checkout ...');
  const p = preflight();
  if (!p.ok) {
    log(`[geneseed] ${p.message}`);
    return p.kind === 'info' ? 3 : 1;
  }

  // Loaded and read BEFORE the pull — see the file header for why the imports cannot wait, and
  // `installAxes` for why the target's own axes must be carried into the rebuild.
  const [generate, { bounceDaemonIfRunning }] = await Promise.all([
    import('../build/generate.mjs'), import('../web/daemon.mjs')]);
  const axes = await installAxes(emit === 'opencode-global' ? cfg : out, generate,
    (n) => log(`[upgrade] ${n}`));

  log(`[geneseed] fetching from origin (git: ${which('git') || 'git'}, `
    + `timeout: ${fetchTimeout()}s) ...`);
  const [code, behind, err] = await measureUpstream(log);
  if (code === 'fetch_failed') {
    log('[geneseed] ✗ could not reach the remote: '
      + `${err || 'git fetch hung without any output.'}`);
    log('[geneseed]   If `git pull` works in your terminal but not here, this '
      + 'daemon likely lacks your shell\'s environment (VPN/proxy vars, SSO or '
      + 'Kerberos credentials). Restart it from that terminal: `geneseed web restart`.');
    return 1;
  }
  if (code === 'no_upstream') {
    log(`[geneseed] ${PRE_MSG.no_upstream[1]}`);
    return 3;
  }
  if (code === 'unrelated') {
    log('[geneseed] Upstream history was rewritten; back up local work, then re-clone '
      + 'or `git reset --hard @{u}`.');
    return 3;
  }
  if (code === 'diverged') {
    log("[geneseed] Your branch has local commits and can't fast-forward — push/rebase "
      + 'or reset first.');
    return 3;
  }
  if (code === 'ready') {
    log(`[geneseed] ${behind} new commit(s) upstream — updating ...`);
    const [ok, fcode, msg] = pullAndValidate(log);
    if (!ok) {
      log(`[geneseed] ${msg}`);
      return fcode === 'collision' ? 3 : 1;
    }
  } else {                                     // uptodate
    log('[geneseed] already up to date.');
    const pending = pendingGate();
    if (pending?.blocked) {
      log(`[geneseed] ${pending.blocked}`);
      return 1;
    }
    if (pending) {
      log('[geneseed] the last doctor did not finish — this source has no verdict yet.');
      const [ok, , msg] = gatePulled(pending.verified, log);
      if (!ok) {
        log(`[geneseed] ${msg}`);
        return 1;
      }
    }
  }

  const theme = themeArg || markerTheme(cfg, out) || cfgTheme;
  // Best-effort rescue, never a gate: a locked file in the stray bundle must not abort the
  // upgrade AFTER the pull has already been applied.
  try {
    migrateStrayBundle(here, out, log);
  } catch (e) {
    log(`[geneseed] ⚠️  could not migrate the old in-folder bundle (${e && e.message ? e.message : e}) — continuing.`);
  }
  let rc = await rebuildBundle(here, out, theme, emit, rootDir, log, axes, bounceDaemonIfRunning);
  if (rc !== 0) {
    log(`[geneseed][E-BUILD] ✗ the bundle build FAILED (theme: ${theme || 'default'}, emit: ${emit}).`);
    return 1;
  }
  rc = await rebuildInstalls(here, log);
  if (rc !== 0) {
    log('[geneseed][E-BUILD] ✗ one or more installs failed to rebuild — '
      + 'run `geneseed rebuild-all` to retry (details above).');
    return 1;
  }
  log(`[geneseed] ✓ upgrade complete.${logger.path ? ` (full log: ${logger.path})` : ''}`);
  return 0;
}

/**
 * The harness verb, which is `export_improvements()` and
 * then `upgrade()`.
 *
 * THE EXPORT RUNS FIRST AND MUST NEVER BLOCK. A deployed harness can carry in-place edits (by
 * hand, or by a harness older than the notebook notes) and the rebuild is about to overwrite them, so the drift has to be
 * captured against the PRE-refresh source. Anything it throws is a warning on stderr and the
 * upgrade continues — a failed export is a lost note, a blocked upgrade is a broken install.
 */
export async function cmdUpgrade(args, { handoff = reexec } = {}) {
  // `--theme NAME` is the positional `[theme]` spelled as every other verb spells it; both kept.
  // Two different answers on one line is a typo, not a choice, so it is refused before anything runs.
  if (args.theme && args.themeOpt && args.theme !== args.themeOpt) {
    printErr(`geneseed: error: argument --theme: '${args.themeOpt}' contradicts the theme `
      + `argument '${args.theme}' — give one.\n`);
    return 2;
  }
  const theme = args.themeOpt || args.theme || null;
  // `--setup`: the update with its step banner, then a FRESH `setup` — what `bootstrap` was.
  if (args.setup) return updateThenSetup(theme, { handoff });
  try {
    const [ipath] = exportImprovements();
    if (ipath) {
      printOut(`[upgrade] deployed harness carries local edits — saved to ${ipath}\n`);
      printOut('[upgrade] hand that file to your agent to back-port them into src/.\n');
    }
  } catch (e) {
    printErr(`[upgrade] ⚠️  could not export local edits (${e && e.message ? e.message : e}) — `
      + 'run `geneseed diff --out FILE` before upgrading to keep them.\n');
  }
  return upgrade(theme);
}

// ---------------------------------------------------------------------------------------
// bootstrap — the update STEP RUNNER
// ---------------------------------------------------------------------------------------
//
// WHAT CROSSES AND WHAT DOES NOT, measured rather than assumed (`rituals/_harness_lifecycle.py`
// `cmd_bootstrap` and its closure, ~284 lines over eleven functions):
//
//   * `_bootstrap_plain` and everything under it CROSS — the step banner, the 0/3/other exit
//     rule, `_diagnose_failed_step`'s persistence to the install log, `_flush_export_notes`
//     and `_reexec`.
//   * `_bootstrap_progress` / `_run_steps` / `_run_logged` / `_bootstrap_draw` / `_clean_line`
//     / `_pipe_select_ok` — 141 lines of CURSES progress UI — do NOT. P5i ported `cmd_setup`'s
//     LINE wizard and declared its curses arm on exactly these terms; this is the same arm of
//     the same fork (`sys.stdin.isatty()`), and it belongs with P7's panel. The consequence is
//     stated plainly: an interactive `geneseed bootstrap` shows a progress screen under Python
//     and plain lines under Node, and every non-interactive invocation — which is every cell,
//     every script and every CI run — is identical.
//   * `_harness_supports` and `_stale_factory_hint` do not cross either, and for a reason that
//     is not "unreachable from a cell". They exist because a PARTIAL update can leave a new
//     launcher over a `harness.py` that has never heard of `upgrade`, so `_update_step_cmd`
//     probes the subcommand with a `--help` spawn and falls back to `rituals/_update.py`. The
//     Node twin's step is a function it statically imported: there is no version of this
//     program in which `upgrade` is missing and no argparse `invalid choice` to detect. A twin
//     that spawned a `--help` probe to answer a question it already knows would be ceremony.
//
// THE STEP IS AN IMPORT, NOT A SPAWN, and this is the one place in this module where that is
// the right answer. `_ALLOWED_SPAWNS`' argument for the other re-executions is that THE CODE ON
// DISK CHANGES HALFWAY THROUGH — `pullAndValidate` must ask the PULLED source, `rebuildBundle`
// must render with the PULLED generator. Nothing has changed when the update step STARTS, so
// `upgrade()` here is the same program either way, and the reference's own spawn is an artifact
// of the progress UI needing a pipe to stream. What is kept is the ARGV, because the install
// log promises the user a command they can re-run.

/**
 * `_update_step_cmd(here, sub)`, reduced to what survives the paragraph above: the command that
 * reproduces this step, for the log and the diagnosis.
 *
 * The stale-factory fallback is not reproduced (see the block comment). This names the running
 * interpreter by absolute path and this repo's own CLI — the same spelling every other argv in
 * this port uses, and no spelling of `python` can reach it.
 */
function updateStepCmd(sub) {
  return [process.execPath, path.join(String(ROOT), 'bin', 'geneseed-cli.mjs'), sub];
}

/**
 * The diagnosis for a failed update step, PERSISTED
 * before it is printed.
 *
 * The persistence is the point rather than a nicety: the curses log pane is ephemeral and the
 * plain path's child output scrolls past, so without the file the only trace of WHY a step
 * failed is gone the moment the screen tears down — and the error two frames up tells the user
 * to look for details.
 *
 * `output` reaches the reference as a captured re-probe used to recognise argparse's
 * `invalid choice`; the twin has no such probe and passes `''`, so the stale-factory lines
 * cannot appear here. The branch that writes it to the log is kept because it is the
 * reference's, and the cell that reaches this function proves the two agree with it empty.
 */
export function diagnoseFailedStep(n, total, title, cmd, rc, output) {
  const lines = [`[geneseed] ✗ step ${n}/${total} FAILED (exit ${rc}): ${title}`];
  // `_install_logfile()` in the reference is `_update._logfile()` behind an import guard that
  // cannot fail here, and its fallback is the same path `logfile()` already returns.
  const logpath = logfile();
  if (logpath !== null) {
    try {
      let body = `\n==== geneseed update: step ${n}/${total} '${title}' `
        + `FAILED (exit ${rc}) ====\n`;
      body += `command: ${cmd.map(String).join(' ')}\n`;
      if (output.trim()) body += `${output.replace(/\n+$/, '')}\n`;
      appendText(logpath, body);
      lines.push(`[geneseed] ── full install log: ${logpath}`);
    } catch { /* OSError: pass */ }
  }
  return lines;
}

/**
 * Run the update step with plain output, never fatally.
 *
 * EXIT 3 IS NOT A FAILURE. `upgrade` returns 3 for an info precondition — a dirty tree, no
 * upstream, already up to date — and a bootstrap that reported those as failures would tell
 * every user with local changes that their install broke. `rc not in (0, 3)`, spelled here as
 * two comparisons, is the whole rule; `rc !== 0` is the plausible wrong version of it.
 *
 * Returns true when a step FAILED, so scripted callers get a real exit code.
 */
async function bootstrapPlain(theme = null) {
  // One `git pull` refreshes launchers + factory together, then rebuilds — a single step.
  //
  // `cmdUpgrade`, NOT `upgrade`. The step the reference runs is the SUBCOMMAND — its argv is
  // `harness.py upgrade` — and `cmd_upgrade` is where `export_improvements()` lives, ahead of
  // the update it must run before. A step wired at the module function skips it, and the
  // deployed harness's local edits are overwritten by the rebuild with nothing recorded.
  // Caught by `bootstrap/an-improvements-file-the-step-exported-is-re-announced-afterwards`,
  // which was written for `_flush_export_notes` and found this instead.
  /** @type {Array<[string, string[], () => Promise<number>]>} */
  const steps = [['Update & rebuild', updateStepCmd('upgrade'),
    () => cmdUpgrade({ theme })]];
  let failed = false;
  for (let i = 0; i < steps.length; i += 1) {
    const [title, cmd, step] = steps[i];
    printOut(`[geneseed] step ${i + 1}/${steps.length}: ${title} ...\n`);
     
    const rc = await step();
    if (rc !== 0 && rc !== 3) {
      failed = true;
      for (const ln of diagnoseFailedStep(i + 1, steps.length, title, cmd, rc, '')) {
        printOut(`${ln}\n`);
      }
    }
  }
  if (!failed) printOut('[geneseed] ✓ update complete.\n');
  return failed;
}

/**
 * Hand off to a FRESH process so the just-updated code on disk
 * runs, not the modules this one loaded before the pull.
 *
 * Node has no `execv`, so this is always the reference's WINDOWS branch: run the child normally
 * and exit with its status. That branch exists in the reference for its own reason (`os.execv`
 * on Windows spawns and kills the parent, handing the console back to the launcher's cmd.exe
 * mid-run so the two then fight over input), and on POSIX the only difference here is that a
 * process id survives the handoff. Nothing observes it.
 */
function reexec(argv) {
  const r = spawnSync(argv[0], argv.slice(1), { stdio: 'inherit', ...NO_WINDOW });
  return r.status === null ? 1 : r.status;
}

/**
 * Update everything, then hand off to a fresh `setup`.
 *
 * `flushExportNotes()` runs BEFORE the handoff, deliberately: the re-exec replaces this process
 * and the update step's own improvements notice has scrolled past (or, under the reference's
 * curses arm, died with the alternate screen).
 *
 * A FAILED UPDATE STILL EXITS 1 AFTER THE HANDOFF. `setup` still runs — the user asked for it,
 * and it can repair what the update could not — but its exit code used to become bootstrap's,
 * so a script saw 0 over an update that never happened. `handoff` is the seam a test needs:
 * the real `setup` exits 1 off a terminal, which would make the two answers indistinguishable.
 *
 * AN UNCHECKED SOURCE IS THE EXCEPTION: `setup` renders, and no doctor has judged this tree.
 * An npm install has no record to hold, so it is not asked.
 *
 * `upgrade --setup` since `bootstrap` was folded into it; `setup: false` is what
 * `bootstrap --no-setup` still reaches for the one release it stays.
 */
async function updateThenSetup(theme, { handoff = reexec, setup = true } = {}) {
  const failed = await bootstrapPlain(theme);
  flushExportNotes();
  if (isGitCheckout() && pendingGate()) {
    printOut('[geneseed] setup not started: the source has no doctor verdict yet. '
      + 'Run `geneseed update`, then `geneseed setup`.\n');
    return 1;
  }
  if (setup) {
    const rc = handoff([process.execPath,
      path.join(String(ROOT), 'bin', 'geneseed-cli.mjs'), 'setup']);
    return failed ? 1 : rc;
  }
  // Scripted `bootstrap --no-setup` must not exit 0 over a failed update.
  return failed ? 1 : 0;
}

/**
 * `bootstrap`, DEPRECATED: folded into `upgrade --setup`. Kept one release as an alias that
 * says so on stderr and then does exactly what it did; its `--no-setup` is a plain `upgrade`
 * with the step banner.
 */
export async function cmdBootstrap(args, { handoff = reexec } = {}) {
  printErr('[geneseed] bootstrap is deprecated: run `geneseed upgrade --setup` '
    + '(or `geneseed upgrade` for --no-setup).\n');
  return updateThenSetup(null, { handoff, setup: !args.noSetup });
}
