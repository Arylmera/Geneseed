// SOURCE ONLY — never loaded, never installed. An OpenCode plugin is one self-contained file (V2
// loads every `.js` in `plugins/` as a plugin, which is why this folder is not under it), so each
// declaration below is COPIED, byte for byte with its `export ` dropped, into every plugin that
// needs it: `node tests/twins.mjs --write` writes the copies, `--check` and
// tests/plugins/helper_parity.test.mjs fail on one that drifted. Edit here, never in a plugin.
// The imports exist for the linter: a copy uses its plugin's own.
//
// Path primitives: a path resolved the way the hook resolves one, folded for matching, probed.

import { promises as fs, realpathSync } from "node:fs"
import * as path from "node:path"
import { homedir } from "node:os"

// Twin of js/hosts/hosts.mjs `resolvePath`: the absolute path with symlinks and junctions
// followed, the way the Claude/Bob hook resolves one. `norm` folds its case for matching.
export function resolvePath(p) {
  // Expand a leading "~" / "~/…" to the home dir — a hand-edited excludes.json entry
  // like "~/vault" must resolve the same way here as it does for the Claude/Bob
  // hook guard.
  let raw = String(p)
  if (raw === "~" || raw.startsWith("~/") || raw.startsWith("~\\")) {
    raw = raw === "~" ? homedir() : path.join(homedir(), raw.slice(2))
  }
  let s = path.resolve(raw)
  // Symlinks and junctions followed through the deepest existing ancestor (the rest appended),
  // the rule js/hosts/hosts.mjs resolvePath applies: an exclude spelled through a link matches
  // on every host, not only on Claude/Bob.
  for (let cur = s, tail = []; ;) {
    try { s = path.join(realpathSync.native(cur), ...tail); break } catch { /* walk up */ }
    const up = path.dirname(cur)
    if (up === cur) break
    tail.unshift(path.basename(cur))
    cur = up
  }
  return s
}

export const norm = (p) => {
  const s = resolvePath(p)
  return process.platform === "win32" ? s.toLowerCase() : s
}

export async function isFile(p) {
  try { return (await fs.stat(p)).isFile() } catch { return false }
}

export async function isDir(p) {
  try { return (await fs.stat(p)).isDirectory() } catch { return false }
}
