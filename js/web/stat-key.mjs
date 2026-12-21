/**
 * The stat line every web memo keys on (`fleetDrift` in `api.mjs`, the profile loads and the host
 * tools in `profiles-api.mjs`, the parsed activity files in `activity.mjs`): tied to the files a
 * read depends on, never to the clock alone, so no memo serves a read that the user's own edit
 * has made stale.
 *
 * Its own module, importing `node:fs` only: `profiles-api.mjs` claims to start no process
 * (`tests/unit/hook_cli.test.mjs`), and `state.mjs`, the other home it could have had, reaches
 * `daemon.mjs` and with it `child_process`.
 */
import { statSync } from 'node:fs';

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
