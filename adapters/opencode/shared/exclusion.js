// SOURCE ONLY — never loaded, never installed. An OpenCode plugin is one self-contained file (V2
// loads every `.js` in `plugins/` as a plugin, which is why this folder is not under it), so each
// declaration below is COPIED, byte for byte with its `export ` dropped, into every plugin that
// needs it: `node tests/twins.mjs --write` writes the copies, `--check` and
// tests/plugins/helper_parity.test.mjs fail on one that drifted. Edit here, never in a plugin.
// The imports exist for the linter: a copy uses its plugin's own.
//
// Whether a global install stands down here: the sovereign-repo bypass and the machine tier it reads.

import { promises as fs } from "node:fs"
import * as path from "node:path"
import { homedir } from "node:os"
import { norm } from "./paths.js"

// Declared by each plugin that carries these: its own directory, and its host-config test.
/* global PLUGIN_DIR, isHostConfigDir */

// Sovereign-repo bypass — twin of the harness's own `sovereignBypass()`.
// <cfg>/excludes.json (user-owned, managed by `harness exclude`) lists folders where
// this GLOBAL install goes dormant. Any error degrades to "not excluded".
export async function sovereignBypass(cwd) {
  try {
    const cfg = path.dirname(PLUGIN_DIR)           // plugins/ sits directly in <cfg>
    const listOf = async (file) => {
      try { const l = JSON.parse(await fs.readFile(file, "utf8")).excludes; return Array.isArray(l) ? l : [] } catch { return [] }
    }
    const entries = await listOf(path.join(cfg, "excludes.json"))
    // Shared list (<machineDir>/excludes.json): a GLOBAL install adds it, a project install never does.
    const shared = await listOf(path.join(machineDir(), "excludes.json"))
    if (shared.length && await readsTier(cfg)) entries.push(...shared)
    const here = norm(cwd || process.cwd())
    const main = await mainWorktreeOf(cwd || process.cwd())
    const heres = main ? [here, norm(main)] : [here]
    for (const e of entries) {
      const p = typeof e === "string" ? e : e && e.path
      if (typeof p !== "string" || !p.trim()) continue
      const base = norm(p.trim()).replace(/[\\/]+$/, "")
      if (heres.some((h) => h === base || h.startsWith(base + path.sep))) return true
    }
  } catch { /* degrade to active */ }
  return false
}

// A linked git worktree of an excluded repo is excluded too, wherever it sits on disk — twin of
// js/core/gitref.mjs `mainWorktreeOf`: the worktree's `.git` FILE names its gitdir, whose
// `commondir` names the shared `.git`; that directory's parent is the main worktree. null for
// a main worktree, a submodule, a bare repo's worktree, or anything malformed.
export async function mainWorktreeOf(dir) {
  try {
    let root = path.resolve(dir)
    for (;;) {
      try { await fs.stat(path.join(root, ".git")); break } catch { /* walk up */ }
      const up = path.dirname(root)
      if (up === root) return null
      root = up
    }
    const dotgit = path.join(root, ".git")
    if (!(await fs.stat(dotgit)).isFile()) return null
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(await fs.readFile(dotgit, "utf8"))
    if (!m) return null
    const gitdir = path.resolve(root, m[1])
    const common = path.resolve(gitdir, (await fs.readFile(path.join(gitdir, "commondir"), "utf8")).trim())
    return path.basename(common) === ".git" ? path.dirname(common) : null
  } catch { return null }
}

// The machine tier: machineDir() in js/lib/machine-dir.mjs, which a plugin cannot import.
export function machineDir() {
  return path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "geneseed")
}

// Whether this install reads the machine tier: its .geneseed-emit names a -global emit, or it IS
// the host's own config dir (the two tests of the hook's isHostGlobalDir).
export async function readsTier(dir) {
  try { if ((await fs.readFile(path.join(dir, ".geneseed-emit"), "utf8")).trim().endsWith("-global")) return true } catch { /* no marker */ }
  return isHostConfigDir(dir)
}
