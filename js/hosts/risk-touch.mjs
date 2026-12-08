/**
 * The write record behind direct mode's re-score (./risk-card.mjs): which files THIS session
 * wrote, so the Stop-side gate judges the session's own change and never another agent's.
 *
 * WHY A RECORD. Several sessions can share one working tree (a vault, a repo where agents work on
 * `main` side by side). `git diff <base>` shows every change in the tree — other sessions' dirty
 * files, their commits after `base`, their fresh untracked files — and the gate used to charge
 * all of it to whichever session stopped next. The card itself sits at the git root, one per repo,
 * and names no session: the agent that writes it cannot know its own session id.
 *
 * WHERE IT IS WRITTEN. `rule-gate`, on PreToolUse for Write/Edit/NotebookEdit, already holds the
 * session id and the target path, and already runs on every write: one append there costs no new
 * hook, no new spawn. PreToolUse fires before the write, so a write the user then refuses is
 * recorded too: that only makes the gate stricter, never blinder. A file the session changes
 * through a shell (Bash, PowerShell) is NOT recorded, and the gate does not see it.
 *
 * WHAT A LINE HOLDS. `{"t": <ms>, "f": <absolute path>, "h": <content key | null | "?">, "m": <ms>}`:
 * when, which file, the file's content just before this write (`contentKey`), `null` when it did
 * not exist, `"?"` when it was too large or unreadable, and its mtime just before this write (`m`,
 * absent when the file could not be stat'ed). `m` comes from the stat the key needs anyway: no
 * new syscall on the hot path. The Stop side compares the first `h` with the file at the card's
 * base, and the first `m` with the session's start: a different content last changed before the
 * session started means another agent had already changed that file (./risk-card.mjs, `touchedSince`).
 * A whole-file write to the risk card adds `"w"`, the key of the card it leaves, so a card on disk
 * with other content is known to be another writer's.
 *
 * WHERE IT LIVES. Under the install's `notebook/done-gate/` beside the gate's once-per-card
 * flags, never in the project: a record in the tree would show up in other sessions' diffs as a
 * fresh untracked file, the very fault this fixes. Spawn-free and never throws: a record that
 * cannot be written leaves the gate blind to that write, never blocks the write.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { writeGeneseedGitignore } from './geneseed-dir.mjs';
import { DONE_GATE_DIR } from './hosts.mjs';

/** A file larger than this is recorded as `"?"`: its content is not read on the hot path. */
const MAX_KEYED_BYTES = 2 * 1024 * 1024;
/** Another session's record untouched this long is deleted when a Stop reads the folder. */
const PRUNE_MS = 30 * 24 * 60 * 60 * 1000;

/** The session id as a file-name part; '' for none. */
export function sidKey(sid) {
  return typeof sid === 'string' ? sid.replace(/[^\w.-]/g, '_').slice(0, 120) : '';
}

const touchPrefix = 'touched-';

/** The session's record file, or null without an install or a session. */
export function touchFile(install, sid) {
  const key = sidKey(sid);
  return install && key ? path.join(install, DONE_GATE_DIR, `${touchPrefix}${key}.jsonl`) : null;
}

/**
 * A file's content as a comparable key: sha256 of the text with every CR removed, so a CRLF
 * checkout (core.autocrlf) and its LF blob give one key. The OpenCode context plugin carries a
 * copy (`node tests/twins.mjs --write`).
 */
export function contentKey(text) {
  return createHash('sha256').update(String(text).replaceAll('\r', '')).digest('hex');
}

/** Two absolute paths name one file: resolved, and case-folded on Windows. */
export function samePath(a, b) {
  const n = (p) => { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
  return n(a) === n(b);
}

/** `{ h }` as a line holds it, plus `m`, the file's mtime (ms), whenever the stat succeeded. */
function keyOf(file) {
  let m;
  try {
    const st = statSync(file);
    m = st.mtimeMs;
    if (st.size > MAX_KEYED_BYTES) return { h: '?', m };
    return { h: contentKey(readFileSync(file, 'utf8')), m };
  } catch (e) {
    return { h: e && (e.code === 'ENOENT' || e.code === 'ENOTDIR') ? null : '?', ...(m === undefined ? {} : { m }) };
  }
}

/**
 * Append one line per target to the session's record. `files` are the paths the tool call names,
 * relative ones resolved against the payload's `cwd`. A write to a risk card first gives its
 * `.geneseed/` the personal `.gitignore`, so the card never shows as untracked.
 */
export function recordTouch(install, payload, files) {
  try {
    const out = touchFile(install, payload && payload.session_id);
    if (!out) return;
    const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : process.cwd();
    const t = Date.now();
    const ti = (payload.tool_input && typeof payload.tool_input === 'object') ? payload.tool_input : {};
    const lines = files.map((p) => {
      const f = path.resolve(cwd, p);
      /** @type {{ t: number, f: string, h: string | null, m?: number, w?: string }} */
      const row = { t, f, ...keyOf(f) };
      if (path.basename(f) === 'risk-card.json' && path.basename(path.dirname(f)) === '.geneseed') {
        try {
          mkdirSync(path.dirname(f), { recursive: true });
          writeGeneseedGitignore(path.join(path.dirname(f), '.gitignore'));
        } catch { /* hygiene only */ }
        // A whole-file write names the card it leaves: the Stop side then knows a card on disk
        // with other content is someone else's, even one no gate saw written.
        if (typeof ti.content === 'string') row.w = contentKey(ti.content);
      }
      return `${JSON.stringify(row)}\n`;
    });
    mkdirSync(path.dirname(out), { recursive: true });
    appendFileSync(out, lines.join(''));
  } catch { /* the gate goes blind to this write; the write itself is never refused here */ }
}

function parseLines(text) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    try {
      const r = JSON.parse(line);
      if (r && typeof r.f === 'string' && typeof r.t === 'number') rows.push(r);
    } catch { /* a torn or blank line */ }
  }
  return rows;
}

/** The session's record, oldest first; [] when there is none. */
export function readTouches(install, sid) {
  const file = touchFile(install, sid);
  if (!file) return [];
  try { return parseLines(readFileSync(file, 'utf8')); } catch { return []; }
}

/**
 * Whether ANOTHER session wrote `file` after `since` (ms): then the card at that path is no
 * longer the one this session wrote. Only records touched after `since` are read.
 */
export function writtenSinceByOther(install, sid, file, since) {
  const own = touchFile(install, sid);
  if (!own) return false;
  const dir = path.dirname(own);
  let names;
  try { names = readdirSync(dir); } catch { return false; }
  const stale = Date.now() - PRUNE_MS;
  for (const name of names) {
    if (!name.startsWith(touchPrefix) || !name.endsWith('.jsonl')) continue;
    const p = path.join(dir, name);
    if (samePath(p, own)) continue;
    try {
      const { mtimeMs } = statSync(p);
      // A record nobody wrote to for a month belongs to a session long ended: pruned on this pass.
      if (mtimeMs < stale) { rmSync(p, { force: true }); continue; }
      if (mtimeMs < since) continue;
      if (parseLines(readFileSync(p, 'utf8')).some((r) => r.t > since && samePath(r.f, file))) return true;
    } catch { /* unreadable: not evidence */ }
  }
  return false;
}
