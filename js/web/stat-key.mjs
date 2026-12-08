/**
 * The stat line every web memo keys on (`fleetDrift` in `api.mjs`, the profile loads and the host
 * tools in `profiles-api.mjs`): tied to the files a read depends on, never to the clock alone, so
 * no memo serves a read that the user's own edit has made stale.
 *
 * Its own module, importing `node:fs` only: `profiles-api.mjs` claims to start no process
 * (`tests/unit/hook_cli.test.mjs`), and `state.mjs`, the other home it could have had, reaches
 * `daemon.mjs` and with it `child_process`.
 */
import { statSync } from 'node:fs';

/**
 * One file's stat as a memo key line: size, mtime and ctime (as `sourceStamp` takes them), or the
 * path alone for an absent one, so a file appearing or going changes the key.
 */
export function statLine(p) {
  let s = null;
  try { s = statSync(p, { throwIfNoEntry: false }) ?? null; } catch { /* unreadable: as absent */ }
  return s ? `${p}|${s.size}|${s.mtimeMs}|${s.ctimeMs}` : `${p}|-`;
}
