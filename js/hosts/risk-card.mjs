/**
 * Direct mode's re-score: at a turn's end, the risk the session DECLARED for its change, scored
 * again on the real diff. Wired into `learn` on Stop (Claude Code, OpenClaude); the OpenCode twin
 * runs at the turn's end too (V1 `session.idle`, V2 `session.execution.succeeded`) and says it on
 * the next request. Bob and Antigravity: the declaration in the mode's text only.
 *
 * THE CARD. Direct mode tells the session to write `.geneseed/risk-card.json` at the git root
 * before an edit: `{ "actions": [...], "writeSet": [...], "base": "<HEAD sha>", "preset": "..." }`,
 * `contracts` optional. `.geneseed/` is ignored by its own `.gitignore` (rule-gate writes it before
 * the card's first write), so the card is never committed. No card, no re-score: Foreman and a loop never write one, which is how "only in direct
 * mode" holds without reading the install's mode. A repo with a `LOOP.md` at its root is skipped
 * all the same — a loop scores its own iterations.
 *
 * WHY ONLY ON STOP. The hook path costs ~14 ms per tool call; a turn ends once. Spawning git there
 * costs one diff per turn, and only when a card exists.
 *
 * THE SCORE CAN ONLY RISE (`actualRisk`, js/loop/score.mjs): a file outside the write set, more
 * than 20 deleted lines, a `contracts` file. The gate speaks only when that rise makes the change
 * BLOCKING under the card's preset while the declaration was not: the session then owes the user
 * an approval. A declaration that was already blocking was the session's to get approved, and is
 * not policed here.
 *
 * ONE SESSION'S CHANGE. Several sessions can share one working tree, and the diff holds all of
 * their work. The gate judges a card only when the stopping session wrote it last, and scores only
 * the rows of the files that session wrote (`ownOf`, from the record ./risk-touch.mjs keeps). A
 * file another agent had changed before the session's first write after the card is a reason of
 * its own. Files changed through a shell are not recorded, so the gate does not see them.
 *
 * ONCE PER CARD. The block is recorded with the card's text; the same card never blocks twice.
 * After the user approves, the session rewrites the card to what the change really is, and the
 * next Stop judges that.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { printOut as out, printErr as err } from '../lib/fs.mjs';
import { NO_WINDOW } from '../lib/proc.mjs';
import { actualRisk, declaredRisk, decide, DEFAULT_PRESET, parseNumstat, PRESETS } from '../loop/score.mjs';
import { gitRootOf } from './gitref.mjs';
import { recordGate } from './hooks.mjs';
import { DONE_GATE_DIR } from './hosts.mjs';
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

/** What the session is told, on every host. */
function riskReason(v, base) {
  const head = v.escalated === false
    ? `Geneseed (direct mode risk) — this session shares files with another agent's change since ${base}: `
    : `Geneseed (direct mode risk) — the diff since ${base} scores ${v.score}, blocking under the `
      + `${v.preset} preset, above the ${v.declared} declared in ${RISK_CARD}: `;
  return `${head}${v.reasons.join('; ')}. `
    + 'Stop and get the user\'s approval before you go on, then rewrite the card to what the change '
    + 'really is.';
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
function ownOf(touches, root, text, otherWrote, keysOf) {
  const cardAbs = path.join(root, RISK_CARD);
  const last = touches.filter((r) => samePath(r.f, cardAbs)).at(-1);
  if (!last) return null;
  if (typeof last.w === 'string' && last.w !== contentKey(text)) return null;
  if (otherWrote(cardAbs, last.t)) return null;
  const first = new Map();
  for (const r of touches) {
    const rel = path.relative(root, path.resolve(r.f));
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    const key = rel.replaceAll('\\', '/');
    if (key !== RISK_CARD && !first.has(key)) first.set(key, r);
  }
  // Shared: a file this session first wrote after the card, whose content just before that write
  // was not the base's. A file it wrote before the card is its own earlier work, not judged here.
  const fresh = [...first].filter(([, r]) => r.t >= last.t && r.h !== '?').map(([rel]) => rel)
    .filter((rel) => !/[\r\n]/.test(rel));
  const keys = fresh.length ? keysOf(fresh) : new Map();
  const shared = keys ? fresh.filter((rel) => keys.has(rel) && keys.get(rel) !== (first.get(rel).h ?? null)) : [];
  return { touched: [...first.keys()], shared, fold: process.platform === 'win32' };
}
// ---- risk card twin: END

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
    try { text = readFileSync(path.join(root, RISK_CARD), 'utf8'); } catch { return null; }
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
    const own = ownOf(readTouches(install, meta.session_id), root, text,
      (card, t) => writtenSinceByOther(install, meta.session_id, card, t), (rels) => baseKeys(root, base, rels));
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

export { cardVerdict, riskReason, RISK_CARD };
