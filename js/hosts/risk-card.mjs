/**
 * Direct mode's re-score: at a turn's end, the session's change scored on the real diff, against
 * what it declared when it wrote a card. Wired into `learn` on Stop (Claude Code, OpenClaude); the OpenCode twin
 * runs at the turn's end too (V1 `session.idle`, V2 `session.execution.succeeded`) and says it on
 * the next request. Bob and Antigravity: the scoring in the mode's text only.
 *
 * NO CARD, THE DEFAULT (review 2026-12, C1). Writing a card before each edit cost one tool call
 * per edit, a silent one too, so the mode text no longer asks for one: the session scores in its
 * head, and `diffGate` scores the files it wrote against HEAD. Nothing is declared, so the score
 * starts at 0 and the write set is those files: only more than 20 deleted lines, or a file another
 * agent changed first, can speak. Only in direct mode, read back off the install's carrier
 * (`installMode`), under its trust preset (`installPreset`), since nothing else marks the mode now.
 *
 * THE CARD, STILL READ. A session may write `.geneseed/risk-card.json` at the git root:
 * `{ "actions": [...], "writeSet": [...], "base": "<HEAD sha>", "preset": "..." }`, `contracts`
 * optional. `.geneseed/` is ignored by its own `.gitignore` (rule-gate writes it before the card's
 * first write), so the card is never committed. A card on disk takes the card path below, whatever
 * the mode. A repo with a `LOOP.md` at its root is skipped either way — a loop scores its own
 * iterations.
 *
 * WHY ONLY ON STOP. The hook path is paid on every tool call (AGENTS.md); a turn ends once. Spawning git there
 * costs one diff per turn, and only when the session wrote a file in the repository.
 *
 * THE SCORE CAN ONLY RISE (`actualRisk`, js/core/score.mjs): a file outside the write set, more
 * than 20 deleted lines, a `contracts` file. The gate speaks only when that rise makes the change
 * BLOCKING under the card's preset while the declaration was not: the session then owes the user
 * an approval. A declaration that was already blocking was the session's to get approved, and is
 * not policed here.
 *
 * ONE SESSION'S CHANGE. Several sessions can share one working tree, and the diff holds all of
 * their work. The gate judges a card only when the stopping session wrote it last, and scores only
 * the rows of the files that session wrote (`ownOf`, from the record ./risk-touch.mjs keeps). A
 * file another agent had changed before the session's first write after the card is a reason of
 * its own. Files changed through a shell are not recorded, so the gate does not see them; one the
 * session changed through its shell after it started, then wrote, is its own (`touchedSince`).
 * Accepted false negative: a file another agent changes after the session started reads as the
 * session's own. With no start known (no transcript line of its own in the head), the content
 * alone decides, as before.
 *
 * ONCE PER CARD. The block is recorded with the card's text; the same card never blocks twice.
 * After the user approves, the session rewrites the card to what the change really is, and the
 * next Stop judges that. With no card, once per base and kind of reason (`diffLatch`): a commit,
 * or a new shared file, asks again; one more deleted line does not.
 *
 * WITH NO CARD, WHOSE FILE. A file counts as shared only when the session first wrote it after
 * HEAD last moved (the reflog's last entry, `headMovedAt`, read off disk at Stop): an earlier first
 * write may be the session's own work, committed since. Without a reflog none is judged shared.
 * Recording HEAD on each write instead cost rule-gate's hot path up to 4 ms a write (2026-12-08).
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { printOut as out, printErr as err } from '../lib/fs.mjs';
import { NO_WINDOW } from '../lib/proc.mjs';
import { actualRisk, declaredRisk, decide, DEFAULT_PRESET, parseNumstat, PRESETS } from '../core/score.mjs';
import { gitDirOf, gitRootOf, headCommit } from '../core/gitref.mjs';
import { recordGate } from './hooks-gate.mjs';
import { carriersFor, CARRIERS, DONE_GATE_DIR, HOSTS } from './hosts.mjs';
import { contentKey, readTouches, samePath, sidKey, writtenSinceByOther } from './risk-touch.mjs';

// ---- risk card twin: BEGIN
const RISK_CARD = '.geneseed/risk-card.json';
const strings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');

/** A repo-relative path as a comparison key: forward slashes, case-folded when `fold`. */
const pathKey = (p, fold) => { const s = String(p).replaceAll('\\', '/'); return fold ? s.toLowerCase() : s; };

/**
 * The card's escalation, or null. `card` is the parsed JSON; `rows` the diff's numstat rows plus
 * one 0/0 row per untracked file. A card that does not parse as one (a missing list, an unknown
 * action) is no card: null.
 *
 * `own`, when given, is what THIS session wrote: `touched`, its repo-relative paths, and
 * `shared`, those of them another agent had already changed before the session's first write
 * (`fold`: compare case-insensitively, as on Windows). Only the touched rows are scored: the rest
 * of the tree is other agents' work. A shared file is a reason of its own, whatever the score:
 * two agents in one file is the user's call.
 */
function cardVerdict(card, rows, own = null) {
  if (!card || typeof card !== 'object' || !strings(card.actions) || !strings(card.writeSet)) return null;
  if (card.contracts !== undefined && !strings(card.contracts)) return null;
  const preset = Object.hasOwn(PRESETS, card.preset) ? card.preset : DEFAULT_PRESET;
  let declared;
  try { declared = declaredRisk(card.actions); } catch { return null; }
  const fold = Boolean(own && own.fold);
  const mine = own ? new Set(own.touched.map((f) => pathKey(f, fold))) : null;
  const files = rows.filter((r) => r.file !== RISK_CARD && (!mine || mine.has(pathKey(r.file, fold))));
  const { score, reasons } = actualRisk(declared, files, { writeSet: card.writeSet, contracts: card.contracts ?? [] });
  const escalated = decide(score, preset) === 'blocking' && decide(declared, preset) !== 'blocking';
  const shared = own && Array.isArray(own.shared) ? own.shared : [];
  if (!escalated && !shared.length) return null;
  const why = escalated ? [...reasons] : [];
  if (shared.length) why.push(`files another agent had changed before this session wrote it: ${shared.join(', ')}`);
  return { declared, score, preset, reasons: why, escalated };
}

/**
 * With no card: the verdict on this session's own uncommitted change, `rows` being the diff since
 * HEAD. Nothing was declared, so the score starts at 0 and the write set is the files themselves:
 * only the diff's own escalations (more than 20 deleted lines) and a shared file can speak.
 */
function diffVerdict(rows, own, preset) {
  const mine = new Set(own.touched.map((f) => pathKey(f, own.fold)));
  const files = rows.filter((r) => r.file !== RISK_CARD && mine.has(pathKey(r.file, own.fold)));
  const v = cardVerdict({ actions: [], writeSet: files.map((r) => r.file), preset }, files, own);
  return v && { ...v, card: false };
}

/**
 * The no-card verdict's once-only key: the base and the KINDS of reason, never their counts, so
 * one more deleted line does not ask again; a new shared file, or a commit (a new base), does.
 */
const diffLatch = (base, v) => `${base}\n${v.reasons.map((r) => r.replace(/\d+/g, 'N')).join('\n')}`;

/**
 * When HEAD last moved (ms), from the text of `<gitdir>/logs/HEAD` (its tail is enough): the
 * last entry's time, rounded up to the next second, so a write in the second of the commit counts
 * as before it. null when the last entry does not name `head` (no reflog, or a stale one).
 */
function reflogMovedAt(text, head) {
  const last = String(text).split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? '';
  const m = /^[0-9a-f]+ ([0-9a-f]+) .*> (\d+) [+-]\d{4}\t/.exec(last);
  return m && m[1] === head ? (Number(m[2]) + 1) * 1000 : null;
}

/** What the session is told, on every host. */
function riskReason(v, base) {
  const head = v.escalated === false
    ? `Geneseed (direct mode risk) — this session shares files with another agent's change since ${base}: `
    : v.card === false
      ? `Geneseed (direct mode risk) — this session's uncommitted change since ${base} scores ${v.score}, `
        + `blocking under the ${v.preset} preset: `
      : `Geneseed (direct mode risk) — the diff since ${base} scores ${v.score}, blocking under the `
        + `${v.preset} preset, above the ${v.declared} declared in ${RISK_CARD}: `;
  return `${head}${v.reasons.join('; ')}. `
    + 'Stop and get the user\'s approval before you go on'
    + (v.card === false ? '.' : ', then rewrite the card to what the change really is.');
}

/**
 * `git cat-file --batch`'s answer for `rels` (asked in that order, as `<base>:<path>` lines): a
 * Map from path to its `contentKey`, null where the base has no such file; null on a malformed
 * answer, and then there is no shared check.
 */
function parseCatFile(buf, rels) {
  const keys = new Map();
  let at = 0;
  for (const rel of rels) {
    const nl = buf.indexOf(10, at);
    if (nl < 0) return null;
    const head = buf.subarray(at, nl).toString('utf8');
    at = nl + 1;
    if (head.endsWith(' missing')) { keys.set(rel, null); continue; }
    const [, type, bytes] = head.split(' ');
    const size = Number.parseInt(bytes, 10);
    if (!Number.isFinite(size)) return null;
    // A tree or a submodule commit at that path is no file content to compare: not keyed.
    if (type === 'blob') keys.set(rel, contentKey(buf.subarray(at, at + size).toString('utf8')));
    at += size + 1;
  }
  return keys;
}

/**
 * What this session wrote, for `cardVerdict`'s `own`, or null when the card on disk (`text`) is
 * not this session's: it never wrote it, its last Write left other content (`w`), or another
 * session wrote it after (`otherWrote(cardAbs, t)`). `touches` is the session's write record
 * (js/hosts/risk-touch.mjs), oldest first; `keysOf(rels)` reads those paths at the card's base.
 */
function ownOf(touches, root, text, otherWrote, keysOf, started) {
  const cardAbs = path.join(root, RISK_CARD);
  const last = touches.filter((r) => samePath(r.f, cardAbs)).at(-1);
  if (!last) return null;
  if (typeof last.w === 'string' && last.w !== contentKey(text)) return null;
  if (otherWrote(cardAbs, last.t)) return null;
  return touchedSince(touches, root, last.t, keysOf, started);
}

/**
 * The `own` of `diffVerdict`, with no card: every file this session wrote, and as shared those it
 * first wrote since HEAD last moved (`movedAt`, ms; null: none is judged shared) whose content
 * just before that write was not HEAD's and dates from before the session's start (`started`, as
 * `touchedSince` reads it). A file first written before HEAD moved may be the session's own
 * committed work. null when the session wrote nothing under `root`.
 */
function ownSince(touches, root, movedAt, keysOf, started) {
  const own = touchedSince(touches, root, movedAt ?? Infinity, keysOf, started);
  return own.touched.length ? own : null;
}

/**
 * `ownOf` and `ownSince`'s common half: the files touched, and the shared ones first written at or
 * after `since`. Shared means BOTH: the content just before the session's first write there (`h`)
 * was not the base's, AND that content was last changed before the session started (its mtime
 * then, `m`, below `started`, ms). A file changed at or after the start was changed during this
 * session, by its own shell (`sed -i`, a script, a codegen, a build), which the write record
 * never sees (review 2026-12, C1/Q20). Accepted false negatives: another agent that changes the
 * file after the start, and one that left it changed before the start which the session's own
 * shell then rewrote, both read as the session's. With no start (`started` not a number), or no
 * `m` (a record written before `m` existed, a file that did not exist), the content alone
 * decides, as it did before: stricter, never blinder. A file the session deleted through the
 * shell and then wrote again is still shared.
 */
function touchedSince(touches, root, since, keysOf, started) {
  const first = new Map();
  for (const r of touches) {
    const rel = path.relative(root, path.resolve(r.f));
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    const key = rel.replaceAll('\\', '/');
    if (key !== RISK_CARD && !first.has(key)) first.set(key, r);
  }
  // Shared: a file this session first wrote after the card (or HEAD's last move), whose content
  // just before that write was not the base's. A file it wrote before is its own earlier work.
  const fresh = [...first].filter(([, r]) => r.t >= since && r.h !== '?').map(([rel]) => rel)
    .filter((rel) => !/[\r\n]/.test(rel));
  const keys = fresh.length ? keysOf(fresh) : new Map();
  const ownChange = (r) => typeof started === 'number' && Number.isFinite(started) && typeof r.m === 'number' && r.m >= started;
  const shared = keys ? fresh.filter((rel) => keys.has(rel) && keys.get(rel) !== (first.get(rel).h ?? null)
    && !ownChange(first.get(rel))) : [];
  return { touched: [...first.keys()], shared, fold: process.platform === 'win32' };
}
// ---- risk card twin: END

/** How much of a transcript's head `sessionStartOf` reads: never the whole file, which can be many MB. */
const START_HEAD_BYTES = 64 * 1024;

/**
 * When the stopping session started (ms), or null: the first `timestamp` in the head of its
 * transcript (`transcript_path`) on a line that carries its own `sessionId`. Claude Code writes a
 * `queue-operation` line with both before anything else; a SessionStart hook's output line can be
 * some 10 KB, so the head is 64 KB, never the whole file. A line that carries another session id
 * (a resume can copy another session's lines in) is passed over. No transcript, no such line in
 * the head, or an unreadable file: null, and `touchedSince` keeps the content-only rule. Read on
 * Stop only, once, and only when the session wrote a file.
 */
function sessionStartOf(meta) {
  const file = meta && meta.transcript_path;
  const sid = meta && meta.session_id;
  if (typeof file !== 'string' || !file || typeof sid !== 'string' || !sid) return null;
  let fd;
  try {
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(START_HEAD_BYTES);
    const n = readSync(fd, buf, 0, START_HEAD_BYTES, 0);
    const lines = buf.subarray(0, n).toString('utf8').split('\n');
    if (n === START_HEAD_BYTES) lines.pop(); // the last line may be cut: not read
    for (const line of lines) {
      let r;
      try { r = JSON.parse(line); } catch { continue; }
      if (!r || r.sessionId !== sid || typeof r.timestamp !== 'string') continue;
      const t = Date.parse(r.timestamp);
      if (Number.isFinite(t)) return t;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch { /* closed */ }
  }
}

/**
 * `git -C <root> …`, hardened as js/hosts/loss.mjs's is: the repo is not trusted, and its own
 * config can name a program (`core.fsmonitor`) that `diff` and `ls-files` would run. No optional
 * locks, no terminal prompt, no inherited GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE.
 */
function git(root, args, opts = {}) {
  /** @type {Record<string, string | undefined>} */
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  delete env.GIT_DIR; delete env.GIT_WORK_TREE; delete env.GIT_INDEX_FILE;
  return spawnSync('git', ['-C', root, '-c', 'core.fsmonitor=false', ...args], { encoding: 'utf8', shell: false, ...NO_WINDOW, timeout: 10_000, env, ...opts });
}

/** The once-per-card record, under the install's notebook beside the done gate's cap files. */
function flagFile(install, meta) {
  const sid = sidKey(meta.session_id);
  return install && sid ? path.join(install, DONE_GATE_DIR, `risk-${sid}.json`) : null;
}

/** `<base>:<path>` for each of `rels`, in one `git cat-file --batch` (`parseCatFile`). */
function baseKeys(root, base, rels) {
  // `maxBuffer`: the default 1 MiB fails (ENOBUFS) on a few large blobs, and the shared check with it.
  const p = git(root, ['cat-file', '--batch'], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, input: Buffer.from(rels.map((r) => `${base}:${r}\n`).join(''), 'utf8') });
  return p.status === 0 && Buffer.isBuffer(p.stdout) ? parseCatFile(p.stdout, rels) : null;
}

/**
 * The Stop-side gate `cmdLearn` calls before the done gate. Returns 'block' when it printed a
 * block (the turn goes on, and the done gate judges the next Stop), null otherwise, with nothing
 * on stdout. Fails open on every error.
 */
export function riskGate(meta, args, install) {
  try {
    if (meta.hook_event_name !== 'Stop' || args.host === 'bob' || args.host === 'antigravity') return null;
    const cwd = typeof meta.cwd === 'string' && meta.cwd ? meta.cwd : process.cwd();
    const root = gitRootOf(cwd);
    if (!root || existsSync(path.join(root, 'LOOP.md'))) return null;
    let text;
    try { text = readFileSync(path.join(root, RISK_CARD), 'utf8'); } catch { return diffGate(meta, args, install, root); }
    let card;
    try { card = JSON.parse(text); } catch {
      err(`[risk-gate] ${RISK_CARD} is not JSON — not judged.\n`);
      return null;
    }
    const base = card && typeof card.base === 'string' && /^(?!-)[\w./~^-]+$/.test(card.base) ? card.base : null;
    if (!base) return null;
    const hash = createHash('sha256').update(text).digest('hex');
    const flag = flagFile(install, meta);
    try { if (flag && JSON.parse(readFileSync(flag, 'utf8')).card === hash) return null; } catch { /* none yet */ }
    // Another session's card, or one no gate saw written: not this session's to answer for.
    const touches = readTouches(install, meta.session_id);
    const own = touches.length ? ownOf(touches, root, text,
      (card, t) => writtenSinceByOther(install, meta.session_id, card, t), (rels) => baseKeys(root, base, rels),
      sessionStartOf(meta)) : null;
    if (!own) return null;
    const diff = git(root, ['diff', '--numstat', base, '--']);
    if (diff.status !== 0) {
      err(`[risk-gate] git diff against ${base} failed — not judged.\n`);
      return null;
    }
    // Untracked files count as 0/0 rows; `own` keeps only those this session wrote.
    const others = git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
    const untracked = others.status === 0 ? others.stdout.split('\0').filter(Boolean) : [];
    const rows = [...parseNumstat(diff.stdout), ...untracked.map((file) => ({ file, added: 0, deleted: 0 }))];
    const v = cardVerdict(card, rows, own);
    if (!v) return null;
    if (flag) {
      try {
        mkdirSync(path.dirname(flag), { recursive: true });
        writeFileSync(flag, JSON.stringify({ card: hash }));
      } catch { /* unrecorded: the same card may block once more, never forever (stop_hook_active) */ }
    }
    if (!flag && meta.stop_hook_active === true) return null;
    recordGate(install, 'risk-gate', 'echo-the-intent');
    out(`${JSON.stringify({ decision: 'block', reason: riskReason(v, base) })}\n`);
    return 'block';
  } catch (e) {
    err(`[risk-gate] skipped: ${e && e.message}\n`);
    return null;
  }
}

/**
 * The install's mode and trust preset, read as `modeOfDir` and `trustOfDir` (./installs.mjs) read
 * them: hand twins, because importing that module costs every Stop some 50 ms (measured
 * 2026-12-08), and this path reads two short files. The mode is a mode's bold lead in a carrier
 * (`**Direct**` first, as `discoverNames` orders them): with a host, the first of its carriers that
 * exists decides; with none, the first carrier holding a lead. Antigravity's chunk files are not
 * read: `riskGate` never runs there. The preset is the loop skill's `Default trust preset` line,
 * at the install root, then under each host's project marker (the host's own, with a host); with no
 * loop skill (the factories kit is off), the `Trust preset:` line of the same carriers.
 * tests/unit/risk_card.test.mjs holds both against the originals, row by row.
 */
function installMode(install, host) {
  for (const c of host ? carriersFor(host) : CARRIERS) {
    let text;
    try { text = readFileSync(path.join(install, c), 'utf8'); } catch { continue; }
    if (text.includes('**Direct**')) return 'direct';
    if (text.includes('**Foreman**')) return 'foreman';
    if (host) return null;
  }
  return null;
}
const TRUST_RE = /^Default trust preset: \*\*(Prudent|Balanced|Aggressive)\*\*/m;
const TRUST_LINE_RE = /^Trust preset:[ \t]*(prudent|balanced|aggressive)[ \t]*\r?$/m;
function installPreset(install, host) {
  const rows = host ? HOSTS.filter((h) => h.host === host) : HOSTS;
  for (const base of ['', ...rows.map((h) => h.projectMarker)]) {
    for (const rel of [['skills', 'loop', 'SKILL.md'], ['skills', 'loop.md']]) {
      try {
        const m = TRUST_RE.exec(readFileSync(path.join(install, base, ...rel), 'utf8'));
        if (m) return m[1].toLowerCase();
      } catch { /* not deployed here */ }
    }
  }
  for (const c of host ? carriersFor(host) : CARRIERS) {
    try {
      const m = TRUST_LINE_RE.exec(readFileSync(path.join(install, c), 'utf8'));
      if (m) return m[1];
    } catch { /* not deployed here */ }
  }
  return null;
}

/** When HEAD last moved in `root` (`reflogMovedAt`), off the reflog's last 4 KiB; null when unreadable. */
function headMovedAt(root, head) {
  let fd;
  try {
    const file = path.join(gitDirOf(root), 'logs', 'HEAD');
    const size = statSync(file).size;
    const len = Math.min(size, 4096);
    const buf = Buffer.alloc(len);
    fd = openSync(file, 'r');
    readSync(fd, buf, 0, len, size - len);
    return reflogMovedAt(buf.toString('utf8'), head);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch { /* closed */ }
  }
}

/**
 * The gate with no card (review 2026-12, C1): the mode text no longer asks for one, so the Stop
 * scores the real diff of the files this session wrote against HEAD. Direct mode only (the
 * install's mode, read back off its carrier; an unreadable one is the default, direct), under the
 * install's trust preset, else `balanced`. Spawns nothing when the session wrote nothing in this
 * repository. A block is recorded with its `diffLatch`: the same reasons on the same base never
 * block twice.
 */
function diffGate(meta, args, install, root) {
  const host = args.host || null;
  const mode = install ? installMode(install, host) : null;
  if (mode && mode !== 'direct') return null;
  const touches = readTouches(install, meta.session_id);
  if (!touches.length) return null;
  const base = headCommit(root);
  if (!base) return null;
  const own = ownSince(touches, root, headMovedAt(root, base), (rels) => baseKeys(root, base, rels), sessionStartOf(meta));
  if (!own) return null;
  const diff = git(root, ['diff', '--numstat', base, '--']);
  if (diff.status !== 0) {
    err(`[risk-gate] git diff against ${base} failed — not judged.\n`);
    return null;
  }
  const preset = (install && installPreset(install, host)) || DEFAULT_PRESET;
  const v = diffVerdict(parseNumstat(diff.stdout), own, preset);
  if (!v) return null;
  const latch = diffLatch(base, v);
  const flag = flagFile(install, meta);
  let seen = {};
  try { seen = flag ? JSON.parse(readFileSync(flag, 'utf8')) : {}; } catch { /* none yet */ }
  if (seen && seen.diff === latch) return null;
  if (flag) {
    try {
      mkdirSync(path.dirname(flag), { recursive: true });
      writeFileSync(flag, JSON.stringify({ ...(seen && typeof seen === 'object' ? seen : {}), diff: latch }));
    } catch { /* unrecorded: may block once more, never forever (stop_hook_active) */ }
  }
  if (!flag && meta.stop_hook_active === true) return null;
  recordGate(install, 'risk-gate', 'echo-the-intent');
  out(`${JSON.stringify({ decision: 'block', reason: riskReason(v, base) })}\n`);
  return 'block';
}

export { cardVerdict, diffLatch, diffVerdict, installMode, installPreset, reflogMovedAt, riskReason, RISK_CARD };
