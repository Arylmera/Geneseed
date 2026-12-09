// SOURCE ONLY — never loaded, never installed. An OpenCode plugin is one self-contained file (V2
// loads every `.js` in `plugins/` as a plugin, which is why this folder is not under it), so each
// declaration below is COPIED, byte for byte with its `export ` dropped, into every plugin that
// needs it: `node tests/twins.mjs --write` writes the copies, `--check` and
// tests/plugins/helper_parity.test.mjs fail on one that drifted. Edit here, never in a plugin.
// The imports exist for the linter: a copy uses its plugin's own.
//
// The install's stores and ledgers: what the change report scans, where the notebook is, which copy counts.

import { existsSync, readdirSync, statSync } from "node:fs"
import * as path from "node:path"
import { norm } from "./paths.js"

// Declared by each plugin that carries these: its own directory.
/* global PLUGIN_DIR */

// The store files under one home, as `path -> "size:mtime"`: stats, no reads. Twin of
// js/hosts/store-watch.mjs `storeScan`; the plugins' copies are held equal by helper_parity.
export function storeScan(home, found = {}) {
  const stamp = (f) => {
    try { const s = statSync(f); if (s.isFile()) found[f] = `${s.size}:${Math.trunc(s.mtimeMs)}` } catch { /* absent */ }
  }
  for (const n of ["user-rules.md", "user-rules.draft.md", "PROFILE.md", "geneseed-wiki.jsonc", "wiki.jsonc", "wiki.json"]) stamp(path.join(home, n))
  const walk = (dir) => {
    let items = []
    try { items = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of items) {
      if (e.isDirectory()) { if (e.name !== "archive" && !e.name.startsWith("archived-")) walk(path.join(dir, e.name)) }
      else if (e.name.endsWith(".md")) stamp(path.join(dir, e.name))
    }
  }
  walk(path.join(home, "memory"))
  return found
}

// WHERE EVERY LEDGER IS: the dir that holds the install's own `notebook/` (usage.jsonl,
// gates.jsonl, agent-runs.jsonl, the agent notes). A global install keeps it beside plugins/
// (`<cfg>/notebook`); a PROJECT install keeps its plugins in `<repo>/.opencode/plugins` and its
// notebook at `<repo>/notebook`, where the bundle writes it (js/build/bundle.mjs) and the console
// reads it (js/web/api.mjs `activeInstalls` -> the root). Only the first was tried once, and a
// project install recorded nothing. null: no notebook. Sync and `statSync`-only, because
// `countingCopy` asks it of other installs' dirs and geneseed-learn.js carries a copy.
export function notebookHome(cfg = path.dirname(PLUGIN_DIR)) {
  const isDirSync = (p) => { try { return statSync(p).isDirectory() } catch { return false } }
  if (isDirSync(path.join(cfg, "notebook"))) return cfg
  if (path.basename(cfg) === ".opencode" && isDirSync(path.join(path.dirname(cfg), "notebook"))) return path.dirname(cfg)
  return null
}

// The notebook home when counting is on there: null with no notebook, or `.usage-off` in it.
export function usageHome(cfg = path.dirname(PLUGIN_DIR)) {
  const home = notebookHome(cfg)
  return home && !existsSync(path.join(home, ".usage-off")) ? home : null
}

// The twin of `globalHookStandingDown` for the counter only. OpenCode loads the global plugins/
// AND every project `.opencode/plugins/` from the session's directory up to its worktree (it
// dedups npm plugins, not local files), so beside a project install several guards see each call,
// and the console, which sums every install, would read it several times. ONE copy counts: the
// guard of the NEAREST project dir, from `directory` up to `worktree`, that can count (a guard
// file and a live `usageHome`). With none, every copy counts as before — the global alone, in the
// usual case. Nearest, not "any other guard exists": with `repo/` and `repo/pkg/` both installed
// and a session in pkg, that rule had every copy stand down and nothing counted. A project guard
// that cannot count (no notebook, `.usage-off`) silences nothing, as a hook a project does not
// wire silences nothing on the Claude side. `GENESEED_STACK_GLOBAL` stacks them, as for the hooks.
export function countingCopy(here) {
  const [directory, worktree] = here || []
  if (!directory) return null
  const start = path.resolve(directory)
  const top = worktree ? path.resolve(worktree) : start
  const rel = path.relative(top, start)
  // Nearest first. `directory` not under `worktree`: test the two and walk nothing.
  const dirs = [start]
  if (rel.startsWith("..") || path.isAbsolute(rel)) dirs.push(top)
  else for (let d = start; norm(d) !== norm(top) && path.dirname(d) !== d;) { d = path.dirname(d); dirs.push(d) }
  for (const dir of dirs) {
    const plugins = path.join(dir, ".opencode", "plugins")
    if (existsSync(path.join(plugins, "geneseed-guard.js")) && usageHome(path.join(dir, ".opencode"))) return norm(plugins)
  }
  return null
}

export function anotherCopyCounts(here) {
  if (process.env.GENESEED_STACK_GLOBAL) return false
  try {
    const winner = countingCopy(here)
    return winner !== null && winner !== norm(PLUGIN_DIR)
  } catch { return false /* cannot tell: count */ }
}
