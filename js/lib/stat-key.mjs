/**
 * The stat line every file-keyed memo keys on: the web memos (`fleetDrift` in `js/web/api.mjs`,
 * the profile loads and the host tools in `js/web/profiles-api.mjs`, the parsed activity files in
 * `js/web/activity.mjs`) and `installProfile`'s memo (`js/build/profile.mjs`). Tied to the files a
 * read depends on, never to the clock alone, so no memo serves a read that the user's own edit
 * has made stale. One home for the line's format, so two memos cannot disagree on what a change is.
 *
 * In `js/lib`, importing `node:fs` only: the build layer reads it as well as the console, and
 * `profiles-api.mjs` claims to start no process (`tests/unit/hook_cli.test.mjs`).
 * `js/web/stat-key.mjs` re-exports it for the web modules.
 */
import { statSync } from 'node:fs';

/**
 * The racy window every stat-keyed memo shares: a file modified in the last 3 s is never stored,
 * because a same-length rewrite inside one timestamp tick (2 s on FAT) can leave its stat line as
 * it was, the way git distrusts a racy index entry.
 */
export const SETTLE_MS = 3_000;

/**
 * One file's stat as a memo key line: size, mtime, ctime and inode, or the path alone for an
 * absent one, so a file appearing or going changes the key.
 *
 * THE INODE is for a file REPLACED by write-then-rename, which is how the activity writers write
 * (`writeAtomic` in `js/hosts/activity.mjs`, the OpenCode activity plugin): a rewrite of the same
 * length inside one timestamp tick keeps size and times, but is a new file. A BIGINT stat,
 * because a Windows file id is above 2^53 (17732923535768214 seen on this machine) and a Number
 * stat rounds it, so two files could share one. Every reader is an in-memory memo: a stricter
 * key only costs a miss when a file was replaced.
 */
export function statLine(p) {
  let s = null;
  try { s = statSync(p, { bigint: true, throwIfNoEntry: false }) ?? null; } catch { /* unreadable: as absent */ }
  return lineOf(p, s);
}

/** `statLine`'s line from a stat already taken (bigint or not), or null for an absent file. */
export function lineOf(p, s) {
  return s ? `${p}|${s.size}|${s.mtimeNs ?? s.mtimeMs}|${s.ctimeNs ?? s.ctimeMs}|${s.ino}` : `${p}|-`;
}
