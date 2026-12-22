// Geneseed — OpenCode project-context plugin (v2, convention-glob).
//
// Enforces the project-context rule ("Load the Project Context") by INJECTION, not instruction:
// on `session.created` it puts the repo's documentation in context before your
// first turn, rather than trusting the agent to read it. v2 removes the need for a
// committed `context.json` — it AUTO-DISCOVERS the current repo's docs by
// convention (so the harness can live entirely in the global config dir, with zero
// per-repo files), while still honouring an explicit manifest when one exists.
//
// Source resolution (first match wins):
//   1. $GENESEED_CONTEXT                explicit manifest path  -> declarative mode
//   2. <repo>/.harness/context.json     per-repo override       -> declarative mode
//   3. <repo>/context.json              legacy per-repo manifest -> declarative mode
//   4. (none)                           -> AUTO-DISCOVERY (convention glob)
// A manifest may set "extend": true to run auto-discovery first, then add/override.
//
// Eager docs are injected in full (budget-capped, oversized ones demoted to lazy);
// lazy docs are only listed (path + first heading) to be read on demand. Output
// mirrors the harness's own `context` verb. Every error is swallowed — it never blocks
// a session. See adapters/opencode/GLOBAL-HARNESS-SPEC.md.
//
// The block also carries two best-effort self-orientation lines:
//   - COMMANDS: the repo's runnable targets (Makefile / package.json scripts /
//     justfile / Taskfile), so the agent invokes real entry points, not guesses.
//   - MODEL: the model the session is using (read from the transcript, else
//     $GENESEED_MODEL), so the agent reasons within its real limits. The model line
//     is added per request, outside the cached block; unknown -> omitted.
//
// MACHINE WIKI (AGENT.md §8): the same block also carries the user's own knowledge
// base(s) — typically an Obsidian vault — declared once per machine in `geneseed-wiki.jsonc`
// ($GENESEED_WIKI -> $GENESEED_HARNESS/geneseed-wiki.jsonc -> beside this plugin's install ->
// the machine tier).
// Each wiki's eager entries inject in full and lazy entries list, drawing on the
// SAME budgets as the project context; its conventions/inbox/protected metadata is
// surfaced so the agent knows the house rules before writing. No wiki manifest, or an
// empty `wikis` list, costs nothing.
//
// DELIVERY (invisible by default): the context rides into each request's message
// array via `experimental.chat.messages.transform` — nothing shows in the
// conversation, and it survives compaction inherently (re-sent per request). The
// hook is experimental; on a build that lacks it the plugin notices (a request
// completes without the hook ever firing) and FALLS BACK to the classic visible
// delivery — a `session.created` noReply message — so no build is left without
// context. GENESEED_CONTEXT_VISIBLE=1 forces the visible block up front (legacy
// GENESEED_CONTEXT_TRANSFORM=0/off does the same; =1 matches the default).
//
// Quiet: by default it logs NOTHING (OpenCode shows a plugin's stderr as red text).
// GENESEED_DEBUG=1 re-enables discovery/inject logs. GENESEED_CONTEXT_INJECT=off
// disables injection entirely — no PROJECT CONTEXT in any form — leaving project
// context to the AGENT.md Law (soft, agent-discipline) instead of injection.
//
// Install: copy into ~/.config/opencode/plugins/ (global) — `build --emit
// opencode-global` and `--emit opencode` both place it for you. Keep ONE copy:
// OpenCode dedups plugins by npm name+version only, so two local copies both load.

import { promises as fs, realpathSync } from "node:fs"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import { homedir } from "node:os"
import { createHash } from "node:crypto"
import { Buffer } from "node:buffer"
import { spawnSync } from "node:child_process"

const MARKER = "<!-- geneseed-context:v2 -->"
const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))

// Sovereign-repo bypass — twin of the harness's own `sovereignBypass()`.
// <cfg>/excludes.json (user-owned, managed by `harness exclude`) lists folders where
// this GLOBAL install goes dormant. Any error degrades to "not excluded".
// Twin of js/hosts/hosts.mjs `resolvePath`: the absolute path with symlinks and junctions
// followed, the way the Claude/Bob hook resolves one. `norm` folds its case for matching.
function resolvePath(p) {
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
const norm = (p) => {
  const s = resolvePath(p)
  return process.platform === "win32" ? s.toLowerCase() : s
}
// A linked git worktree of an excluded repo is excluded too, wherever it sits on disk — twin of
// js/core/gitref.mjs `mainWorktreeOf`: the worktree's `.git` FILE names its gitdir, whose
// `commondir` names the shared `.git`; that directory's parent is the main worktree. null for
// a main worktree, a submodule, a bare repo's worktree, or anything malformed.
async function mainWorktreeOf(dir) {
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
async function sovereignBypass(cwd) {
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

// ---- tunable budgets (env-overridable) -------------------------------------
// Garbage in the env var must fall back to the default, not poison the budget as
// NaN — every `>` comparison against NaN is false, which silently DISABLES the
// demotion checks and injects oversized docs unbounded on every request.
const envNum = (name, dflt) => {
  const n = Number(process.env[name])
  return Number.isFinite(n) && n > 0 ? n : dflt
}
const EAGER_FILE_KB = envNum("GENESEED_EAGER_FILE_KB", 16)
const EAGER_TOTAL_KB = envNum("GENESEED_EAGER_TOTAL_KB", 48)
const MAX_FILES_SCANNED = 2000
const MAX_DEPTH = 6
// Bounds on lazy-listing cost: read at most this many headings per session, and only
// the head of each file (enough for an H1) rather than the whole thing — a large
// docs/ tree must not cost one full-file read per entry on every session start.
const LAZY_HEADING_LIMIT = envNum("GENESEED_LAZY_HEADINGS", 64)
// Same threshold as the Claude hook's LAZY_FOLD_AT.
const LAZY_FOLD_AT = 3
const HEADING_SLICE_BYTES = 4096

// Quiet by default — OpenCode surfaces a plugin's stderr in the UI (red text). Set
// GENESEED_DEBUG=1 to see discovery/inject logs. Set GENESEED_CONTEXT_INJECT=off to
// disable injection entirely and lean on the AGENT.md project-context Law instead
// (no PROJECT CONTEXT delivered at all; enforcement becomes soft/agent-discipline).
const DEBUG = !!process.env.GENESEED_DEBUG
const INJECT_OFF = ["off", "0", "false", "no"].includes(
  (process.env.GENESEED_CONTEXT_INJECT || "on").toLowerCase())
// Delivery — INVISIBLE by default: the context is prepended to each request's message
// array via `experimental.chat.messages.transform`, so no PROJECT CONTEXT block shows
// in the conversation and compaction survival is inherent (re-sent per request).
// GENESEED_CONTEXT_VISIBLE=1 forces the classic visible session.created message
// instead; legacy GENESEED_CONTEXT_TRANSFORM=0/off is honoured the same way (=1, the
// old opt-in, now matches the default). The transform hook is experimental — when a
// build lacks it the event handler detects that and engages the visible fallback, so
// no build is left without context.
const VISIBLE =
  ["1", "on", "true", "yes"].includes(
    (process.env.GENESEED_CONTEXT_VISIBLE || "").toLowerCase()) ||
  ["0", "off", "false", "no"].includes(
    (process.env.GENESEED_CONTEXT_TRANSFORM || "").toLowerCase())
const TRANSFORM = !VISIBLE
// Fallback state (module-level — OpenCode keeps ONE copy of the plugin loaded):
// `transformSeen` flips the first time the experimental hook fires; if a MODEL REQUEST
// completes (session.idle, with an assistant message in that session's transcript) while
// it is still false, the build lacks the hook and `fallbackVisible` switches delivery to
// the classic visible injection. The latch is not for life: the hook firing later clears
// it, because that is the proof the build has the hook after all. It once latched on any
// idle seen before the first transform call — an idle with no request behind it was
// enough — and stayed latched for the whole process, visible delivery in every session.
let transformSeen = false
let fallbackVisible = false
function log(msg) { if (DEBUG) console.error(`[geneseed-context] ${msg}`) }

// ---- convention --------------------------------------------------------------
// Root-level files injected in full. Canonical entry docs + agent-directed rules OpenCode
// does not read by itself. AGENT.md (opencode.json `instructions`), AGENTS.md and CLAUDE.md
// (OpenCode's own native roots) are deliberately absent: OpenCode already has them, and
// injecting them again re-sent the whole harness on every request until 2026-09.
const EAGER_ROOT = new Set([
  ".cursorrules", "README.md", "README.adoc", "CONTRIBUTING.md", "CONTRIBUTING.adoc",
  "user-rules.md", "PROFILE.md",
])
// Project docs are Markdown or AsciiDoc (document-project writes AsciiDoc when the user asks
// for it). Same set as js/hosts/hooks-context.mjs DOC_EXT.
const isDoc = (name) => /\.(md|adoc)$/i.test(name)
// Doc trees walked recursively; everything found is lazy (listed, not injected).
const LAZY_DIRS = ["docs", "doc", "documentation", "architecture", "adr", "ADR"]
// Never descend into these.
const EXCLUDE_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "vendor", ".next", "target",
  ".venv", "__pycache__", ".opencode", ".harness",
])

async function isFile(p) {
  try { return (await fs.stat(p)).isFile() } catch { return false }
}
async function isDir(p) {
  try { return (await fs.stat(p)).isDirectory() } catch { return false }
}

// ---- session files (the harness's own) --------------------------------------
// The files AGENT.md names for session start, relative to the HARNESS dir — the dir that
// holds the installed AGENT.md: the repo root for a project install, the config dir for a
// global one. Same list and seed hashes as SESSION_FILES/SEED_SHA256 in js/hosts/hooks-context.mjs;
// tests/unit/claude.test.mjs gates both copies against SESSION_SEEDS in js/build/stubs.mjs.
// context.json is not here: it is a manifest, honoured by resolveSource. geneseed-wiki.jsonc
// is not here either: the MACHINE WIKI block below already renders it in full.
const SESSION_FILES = ["user-rules.md", "PROFILE.md", "memory/MEMORY.md", "notebook/NOTEBOOK.md"]
// The wiki manifest's names, newest first: js/lib/machine-dir.mjs's line (node tests/twins.mjs).
const WIKI_NAMES = ['geneseed-wiki.jsonc', 'wiki.jsonc', 'wiki.json'];
// The line in place of the session block when a harness dir was read and gave no session file
// (review F31): js/hosts/hooks-context.mjs's line (node tests/twins.mjs).
const SESSION_NONE = '=== SESSION FILES — none to inject: each is a seed, absent, or loaded another way ===';
const SEED_SHA256 = new Set([
  "5c2e92fb1acde041e02d9ebf158460d8ff7a07cbc2b447859631604610130721", // user-rules.md
  "29e012c3c4349ea62a9082cbd04bb25599a0ec280d62c33f6e10742809471816", // PROFILE.md
  "3a82c78ccc5d745033c16c354f5eda9d79350c704e9da8d605d380fb1e108d7a", // geneseed-wiki.jsonc
  // The wiki seed before the rename: the build renames an untouched one byte for byte.
  "cccc917c34e6b990e821620bdb4739090151885ab71b6e85046f30a3b71fa5e8", // wiki.jsonc (legacy)
  "99c786049c260f6baf7aec68a5c0f59907861afe9b867da009440613bdddb907", // MEMORY.md
  "9acb5c9d9cb5dac572104480f05b48cc144e676869bd60e86d8a15b1f6308184", // NOTEBOOK.md
])

// $GENESEED_HARNESS when set, else the first of <plugin dir>/.. (global: the config dir) and
// <plugin dir>/../.. (project: .opencode/plugins -> the repo root) that holds AGENT.md.
async function harnessDir() {
  if (process.env.GENESEED_HARNESS && (await isDir(process.env.GENESEED_HARNESS))) {
    return process.env.GENESEED_HARNESS
  }
  for (const d of [path.resolve(PLUGIN_DIR, ".."), path.resolve(PLUGIN_DIR, "..", "..")]) {
    if (await isFile(path.join(d, "AGENT.md"))) return d
  }
  return null
}

// The machine tier: machineDir() in js/lib/machine-dir.mjs, which a plugin cannot import.
function machineDir() {
  return path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "geneseed")
}

// Only a global install reads the tier: its .geneseed-emit names a -global emit, or it is the host's config dir.
// The host's own config dir counts as global too, whatever its marker says (the hook's
// isHostGlobalDir accepts both): OPENCODE_CONFIG_DIR, else <XDG config>/opencode.
const hostConfigDir = () => process.env.OPENCODE_CONFIG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "opencode")
async function isHostConfigDir(dir) {
  const real = async (d) => { const r = await fs.realpath(path.resolve(d)).catch(() => path.resolve(d)); return process.platform === "win32" ? r.toLowerCase() : r }
  return (await real(dir)) === (await real(hostConfigDir()))
}

async function readsTier(dir) {
  try { if ((await fs.readFile(path.join(dir, ".geneseed-emit"), "utf8")).trim().endsWith("-global")) return true } catch { /* no marker */ }
  return isHostConfigDir(dir)
}

// A PROJECT install with `Shared tier: on` in its AGENT.md reads the tier too (the hook's projectReadsTier),
// unless a global OpenCode install exists: its plugin loads beside this one and already injects it, so a
// second tier here would be a double. The global install's marker is <config dir>/.geneseed-emit.
async function projectReadsTier(dir) {
  try {
    if (!/^Shared tier:[ \t]*on[ \t]*\r?$/m.test(await fs.readFile(path.join(dir, "AGENT.md"), "utf8"))) return false
    return !(await isFile(path.join(hostConfigDir(), ".geneseed-emit")))
  } catch { return false }
}
async function tierFor(dir) { return (await readsTier(dir)) || (await projectReadsTier(dir)) }

// The fold's pending items, the twin of js/hosts/hooks-context.mjs `draftLine`: same line, same count.
async function draftLine() {
  try {
    const { items } = JSON.parse(await fs.readFile(path.join(machineDir(), ".fold-state.json"), "utf8"))
    const n = Object.values(items ?? {}).filter((i) => i?.state === "pending").length
    return n ? `[drafts] ${n} drafted item${n === 1 ? "" : "s"} in user-rules.draft.md wait${n === 1 ? "s" : ""} for the user's decision (the rule skill or the web console).` : null
  } catch { return null }
}

// The session's [rules-sweep] line, the twin of js/hosts/hooks-context.mjs `rulesLine`: the same layers
// (the tier's and this install's user-rules.md, then the project root's), the same findings and
// text, the sweep record read from the tier (its date, and the size of each file it covered, which
// `rulesFindings` holds each layer's current size against). Best-effort: a throw costs the line,
// never the block.
async function rulesLine(root, session) {
  try {
    const layers = session.filter((s) => s.rel === "user-rules.md")
      .map((s) => ({ label: s.label ? `${s.rel}, ${s.label}` : s.rel, text: s.text, abs: path.resolve(s.abs) }))
    const own = root ? path.resolve(root, "user-rules.md") : null
    if (own && !layers.some((l) => l.abs === own)) {
      const text = await sessionText(own)
      if (text !== null) layers.push({ label: "user-rules.md", text, abs: own })
    }
    for (const l of layers) {
      l.key = ruleFileKey(l.abs)
      l.bytes = await fs.stat(l.abs).then((st) => st.size, () => 0)
    }
    let swept = null
    let sizes = null
    try {
      const rec = JSON.parse(await fs.readFile(path.join(machineDir(), RULE_SWEEP_FILE), "utf8"))
      if (typeof rec.swept === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rec.swept)) swept = rec.swept
      if (swept && rec.sizes && typeof rec.sizes === "object" && !Array.isArray(rec.sizes)) sizes = rec.sizes
    } catch { /* none recorded */ }
    const d = new Date()
    const p2 = (n) => String(n).padStart(2, "0")
    const today = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
    return rulesNudge(rulesFindings(layers, { today, swept, sizes })) || null
  } catch { return null }
}

// ---- rules preamble twin: BEGIN — adapters/opencode/plugins/geneseed-context.js carries everything
// down to the END marker verbatim, with `export ` dropped (node tests/twins.mjs --write keeps it).

/**
 * SHA-256 of the `user-rules.md` seed with its trailing newlines trimmed: the explanation every
 * rules file starts with, until its owner edits it. Hashed, not imported, for `SEED_SHA256`'s
 * reason; tests/unit/claude.test.mjs derives it from `SESSION_SEEDS`.
 */
const RULES_PREAMBLE_SHA256 = 'd6973e837c9bf25b50ce068832ceef0a5e5ed2b5931c2c488428ad68aad758c3';
// A rule's heading, at column 0: the seed's own example (`    ## R1 — …`) is indented.
const RULE_HEADING_RE = /^## R\d+\b/m;

/**
 * `text` from its first rule on, when the text above that rule is still the seed's, byte for byte
 * once CRLF is folded: the seed explains the file to its owner, and it cost 1 331 of 4 474
 * characters at every session and sub-agent start. Any prose the owner wrote above the rules stays.
 */
function withoutRulesPreamble(text) {
  const rule = RULE_HEADING_RE.exec(text);
  const head = rule ? text.slice(0, rule.index).replace(/\n+$/, '') : null;
  return head !== null && createHash('sha256').update(head).digest('hex') === RULES_PREAMBLE_SHA256
    ? text.slice(rule.index) : text;
}

// A rule's metadata line, at column 0: `(scope: … | source: … [| trial until: DATE])`. Lazy `.*?`
// then an optional trial tail then `)` at line end, so a `)` or `|` inside the quoted words of a
// source cannot end the match early.
const RULE_META_RE = /^\(scope: ([^|\n]*?) \| source: .*?( \| trial until: [^|)\n]*)?\)$/gm;

/**
 * `text` with each rule's `source: …` dropped from its metadata line. `scope:` decides which
 * repositories the rule binds and `trial until:` when it lapses, so both change how the rule
 * applies and stay. `source:` is audit metadata (who said it, when, in their words) that the user's
 * file keeps and the model does not need to obey the rule: it was 12% of a real rules file.
 * Only the injected rendering is shortened, never the file.
 */
function withoutRuleSources(text) {
  return text.replace(RULE_META_RE, (_, scope, trial) => `(scope: ${scope}${trial ?? ''})`);
}

/**
 * The user rules' budgets, the one home of each figure (user decisions G1, G3, G10, 2026-12-21):
 * `geneseed doctor`, the session's `[rules-sweep]` line and the console's Rules page read them here, and
 * the rule Rite names them in words. `ruleChars`: a rule's body, heading and metadata line off, in
 * code points; past it, the detail belongs in the skill that uses it. `fileChars`: one layer as a
 * session loads it: as injected (seed preamble and sources dropped), or the raw file where Claude
 * Code imports it (`loadedLayers`). `sweepDays`: a rule-curator sweep older than
 * this is due. `alike`: two rules whose content words overlap this much (Jaccard) look alike. 0.4
 * because the user's 15 real rules peak at 0.22 (two worktree rules that cite each other), and a
 * reworded duplicate scores 0.5 or more (tests/unit/rule_budget.test.mjs holds both cases).
 * `alikeRules`: past this many rules across the layers the pair check is skipped and said so, since
 * it compares every pair at SessionStart and a project's `user-rules.md` is not the user's to keep
 * short (1 000 rules took 7.6 s before each rule was tokenised once). `alikeWords`: a rule with fewer
 * content words is never scored, since two short opposites share all of theirs ("Tabs: use tabs
 * always" against "Tabs: never tabs" scored 1.0). 5, not 6: a reworded duplicate of a one-line rule
 * ("Run the suite before a push", in the test) has 5.
 */
const RULE_BUDGET = Object.freeze({ ruleChars: 400, fileChars: 8000, sweepDays: 30, alike: 0.4, alikeRules: 100, alikeWords: 5 });
// Where the last rule-curator sweep is dated, under the machine tier: `{ "swept": "YYYY-MM-DD" }`.
const RULE_SWEEP_FILE = 'notes/rule-sweep.json';
// A rules file's key in that record's `sizes`: resolved, and on Windows `\`-separated and lower-cased,
// as `normcase` (js/lib/paths.mjs) spells it, which the stamp's writer uses.
const ruleFileKey = (p) => {
  const s = path.resolve(p);
  return process.platform === 'win32' ? s.replaceAll('/', '\\').toLowerCase() : s;
};
const RULE_BLOCK_RE = /^## R(\d+)[ \t]*[—–-]+[ \t]*(.*?)[ \t]*$/;
// `parseRules`' metadata line (js/hosts/memory-files.mjs): parentheses holding a known key.
const RULE_KEYS_RE = /^\((?:[^|]*\|)*?[ \t]*(?:scope|source|trial until)[ \t]*:.*\)[ \t]*$/i;
const RULE_TRIAL_RE = /\btrial until:[ \t]*(\d{4}-\d{2}-\d{2})/i;

/**
 * Each `## R<n> — Title` block of a rules text: `{ id, title, body, chars, trial }`. The body is
 * what follows the heading and its metadata line, trimmed, as `parseRules` reads it; this copy
 * exists because the OpenCode plugin cannot import that file.
 */
function ruleBlocks(text) {
  const out = [];
  let cur = null;
  for (const line of String(text).replace(/\r\n/g, '\n').split('\n')) {
    const head = RULE_BLOCK_RE.exec(line);
    if (head || line.startsWith('## ')) {
      cur = head ? { id: Number(head[1]), title: head[2], meta: '', lines: [] } : null;
      if (cur) out.push(cur);
    } else if (cur && !cur.meta && !cur.lines.some((l) => l.trim()) && RULE_KEYS_RE.test(line.trim())) {
      cur.meta = line.trim();
    } else if (cur) cur.lines.push(line);
  }
  return out.map(({ id, title, meta, lines }) => {
    const body = lines.join('\n').trim();
    return { id, title, body, chars: [...body].length, trial: RULE_TRIAL_RE.exec(meta)?.[1] ?? '' };
  });
}

// Words of four letters or more that say what a rule is about: the glue every rule shares is out.
const RULE_STOP_WORDS = new Set(('that this with from when then than into only their them they what which '
  + 'before after never each every rule rules user your must does have been will there where also same '
  + 'other about over under while once more most some such both just like make made gives keep keeps '
  + 'says said always unless until here').split(' '));
const ruleWords = (s) => new Set((s.toLowerCase().match(/\p{L}[\p{L}\p{N}-]{3,}/gu) || [])
  .filter((w) => !RULE_STOP_WORDS.has(w)));

const wordsOf = (r) => ruleWords(`${r.title} ${r.body}`);
function jaccard(x, y) {
  if (x.size < RULE_BUDGET.alikeWords || y.size < RULE_BUDGET.alikeWords) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  const union = x.size + y.size - shared;
  return union ? shared / union : 0;
}

/**
 * What the budgets find in the rules layers `[{ label, text, loaded }]`: `text` as the context hook injects
 * it, which the rules are read from; `loaded`, when given, is what the host loads of the file (the raw
 * file, on Claude Code, for a layer its CLAUDE.md imports), which the file total counts.
 * `today` and `swept` are `YYYY-MM-DD` dates, passed in so a test pins them; an empty `today`
 * checks no date, and no `swept` (no sweep recorded) is never stale, so a fresh install is not
 * told to sweep two rules. `alikeSkipped` is the rule count when it is past `alikeRules`, else 0.
 * `sizes` is the sweep record's byte size of each file it covered (`ruleFileKey` to bytes), and a
 * layer may carry its `key` and current `bytes`: the sweep is `recent` only while no layer grew past
 * its recorded size and none is new since (user review, 2026-12-21), so a rule added after the sweep
 * asks again, while the compressions it proposed, applied after it, do not. A record with no `sizes`
 * (written by hand where no hook stamps it) is judged by its date alone.
 */
function rulesFindings(layers, { today = '', swept = null, sizes = null } = {}) {
  const files = [];
  const over = [];
  const lapsed = [];
  const all = [];
  for (const { label, text, loaded } of layers) {
    const chars = [...String(loaded ?? text)].length;
    if (chars > RULE_BUDGET.fileChars) files.push({ label, chars });
    for (const r of ruleBlocks(text)) {
      const rule = { ...r, label };
      all.push(rule);
      if (r.chars > RULE_BUDGET.ruleChars) over.push(rule);
      if (today && r.trial && r.trial < today) lapsed.push(rule);
    }
  }
  const alike = [];
  const alikeSkipped = all.length > RULE_BUDGET.alikeRules ? all.length : 0;
  const words = alikeSkipped ? [] : all.map(wordsOf);
  for (let i = 0; i < words.length; i += 1) {
    for (let j = i + 1; j < words.length; j += 1) {
      const score = jaccard(words[i], words[j]);
      if (score >= RULE_BUDGET.alike) alike.push({ a: all[i], b: all[j], score });
    }
  }
  const age = today && swept ? (Date.parse(today) - Date.parse(swept)) / 86400000 : 0;
  const covered = !sizes || layers.every((l) => l.key === undefined
    || (Number.isFinite(sizes[l.key]) && Number(l.bytes) <= sizes[l.key]));
  const recent = Boolean(today && swept) && age <= RULE_BUDGET.sweepDays && covered;
  return { files, over, lapsed, alike, alikeSkipped, stale: age > RULE_BUDGET.sweepDays, recent, swept };
}

/**
 * The session's one `[rules-sweep]` line, or '': a layer over its total, a lapsed trial, two rules that
 * look alike, or a stale sweep. A rule over its own budget does not fire it: `geneseed doctor` and
 * the console name those, and most sets hold a few. A sweep within `sweepDays` (`recent`) silences
 * the total and the look-alike pairs too: the user has seen them and kept the set, so asking every
 * session is a nag (as D23 stopped the memory line for a topic's size, user decision Q2,
 * 2026-12-21); a lapsed trial is a date, new since that sweep, and still fires. At most four
 * reasons, then a count.
 */
function rulesNudge(found) {
  const tag = (r) => `R${r.id}${r.label ? ` (${r.label})` : ''}`;
  const seen = found.recent === true;
  const why = [
    ...(seen ? [] : found.files.map((f) => `${f.label || 'user-rules.md'} loads ${f.chars} characters, over ${RULE_BUDGET.fileChars}`)),
    ...found.lapsed.map((r) => `${tag(r)}'s trial ended ${r.trial}`),
    ...(seen ? [] : found.alike.map((p) => `${tag(p.a)} and ${tag(p.b)} look alike`)),
    ...(found.stale ? [`the last rule sweep was ${found.swept}`] : []),
  ];
  if (!why.length) return '';
  const shown = why.slice(0, 4).join('; ') + (why.length > 4 ? `; ${why.length - 4} more` : '');
  return `[rules-sweep] ${shown}: offer the user to dispatch the rule-curator agent to sweep the user rules.`;
}
// ---- rules preamble twin: END

// A session file's text, CRLF-folded and trimmed; null when missing, unreadable or still its seed.
// A rules file's seed explanation above its first rule is dropped, as on the hook.
async function sessionText(abs) {
  let text
  try { text = (await fs.readFile(abs, "utf8")).replace(/\r\n/g, "\n") } catch { return null }
  if (SEED_SHA256.has(createHash("sha256").update(text).digest("hex"))) return null
  const body = withoutRulesPreamble(text)
  return (path.basename(abs) === "user-rules.md" ? withoutRuleSources(body) : body).replace(/\n+$/, "")
}

// Session files in force for the harness dir, changed from their seed: [{ rel, abs, text, label }],
// one per layer. A global install reads the tier first, then its own host layer; the notebook stays
// per host. PROFILE.md is whole, so a non-seed host copy replaces the shared one. The others
// concatenate. The (shared) and (host: …) labels appear only when the tier has a say in that file.
async function sessionFiles(dir) {
  const found = []
  if (!dir) return found
  const tier = await tierFor(dir)
  const entry = (rel, abs, text, label, slot = "") => {
    const extra = rel === "memory/MEMORY.md" ? [memoryNudge(text), slot].filter(Boolean) : []
    found.push({ rel, abs, label, text: [text, ...extra].join("\n") })
  }
  for (const rel of SESSION_FILES) {
    const abs = path.join(dir, rel)
    const host = await sessionText(abs)
    const sharedAbs = tier && rel !== "notebook/NOTEBOOK.md" ? path.join(machineDir(), rel) : null
    const shared = sharedAbs ? await sessionText(sharedAbs) : null
    if (shared !== null && !(host !== null && rel === "PROFILE.md")) {
      entry(rel, sharedAbs, shared, "shared")
    }
    if (host !== null) entry(rel, abs, host, shared === null ? "" : "host: opencode")
  }
  return found
}

// The memory map's curation nudge: same rule and text as memoryNudge in
// js/hosts/hooks-context.mjs (tests/unit/claude.test.mjs gates the copy). Read off the map's
// own counts; only a fact filed under misc fires it, never the size of a topic (D23).
const MAP_COUNT_RE = /^- \[([^\]]*)\]\(topics\/[^)]+\.md\) — (\d+) facts?$/
const CURATE_NUDGE = "[memory] Facts sit in misc: offer the user to dispatch the memory-curator agent "
  + "to re-topic and archive them."
function memoryNudge(map) {
  for (const line of map.split("\n")) {
    const m = MAP_COUNT_RE.exec(line.trim())
    if (m && m[1] === "misc") return CURATE_NUDGE
  }
  return ""
}

async function readJson(p) {
  try { return JSON.parse(await fs.readFile(p, "utf8")) } catch { return null }
}

// Strip JSONC niceties — // and /* */ comments plus trailing commas — string-aware,
// so a "https://…" or "C:/Users/…" inside quotes is untouched. the wiki manifest is
// seeded with a commented example, so its readers must tolerate comments.
function stripJsonc(text) {
  let out = "", inStr = false, esc = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      out += c
      if (esc) esc = false
      else if (c === "\\") esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; out += c; continue }
    if (c === "/" && text[i + 1] === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; continue }
    if (c === "/" && text[i + 1] === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++; i++; continue }
    out += c
  }
  let res = ""
  inStr = false; esc = false
  for (let i = 0; i < out.length; i++) {
    const c = out[i]
    if (inStr) {
      res += c
      if (esc) esc = false
      else if (c === "\\") esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') { inStr = true; res += c; continue }
    if (c === ",") {
      let j = i + 1
      while (j < out.length && /\s/.test(out[j])) j++
      if (out[j] === "]" || out[j] === "}") continue
    }
    res += c
  }
  return res
}

async function readJsonc(p) {
  try { return JSON.parse(stripJsonc(await fs.readFile(p, "utf8"))) } catch { return null }
}

// Minimal glob -> RegExp: ** spans path separators, * does not.
function globToRegExp(glob) {
  let re = ""
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === "*") {
      if (glob[i + 1] === "*") { re += ".*"; i++ } else { re += "[^/]*" }
    } else if ("\\^$+?.()|[]{}".includes(c)) {
      re += "\\" + c
    } else {
      re += c
    }
  }
  return new RegExp("^" + re + "$")
}

// First heading line of a markdown or AsciiDoc file, for the lazy listing. An AsciiDoc
// title is "= Title"; the space is required so a setext "====" underline never matches.
function firstHeading(text) {
  for (const line of text.split("\n")) {
    const s = line.trim()
    if (s.startsWith("#")) return s.replace(/^#+\s*/, "").trim()
    if (/^=+\s/.test(s)) return s.replace(/^=+\s*/, "").trim()
  }
  return ""
}

// Read only the head of a file (enough to find an H1) instead of the whole thing —
// bounds per-file cost when listing a large docs/ tree.
async function readHeadSlice(p, max = HEADING_SLICE_BYTES) {
  let fh
  try {
    fh = await fs.open(p, "r")
    const buf = Buffer.alloc(max)
    const { bytesRead } = await fh.read(buf, 0, max, 0)
    return buf.subarray(0, bytesRead).toString("utf8")
  } catch {
    return ""
  } finally {
    if (fh) await fh.close().catch(() => {})
  }
}

function kb(bytes) { return (bytes / 1024).toFixed(0) }

function repoRoot(ctx) {
  return ctx?.worktree || ctx?.directory || process.cwd()
}

// ---- model self-awareness (best-effort) --------------------------------------
// Surface the model the session is actually using so the agent reasons within its
// real limits (awesome-opencode "Model Announcer"). Sources, first hit wins: the outgoing
// transcript — an assistant message's info.providerID/modelID (the fields the learn plugin
// reads) or a user message's info.model.{providerID,modelID} — then $GENESEED_MODEL
// ("provider/model"). Unknown -> no line. It is added per request, OUTSIDE the cached
// block, so one cache serves every model.
//
// THE DECISION IS PINNED PER SESSION (`pinnedModel`), "no line" included. The block is the
// first message of every request, so it is the head of the provider's prompt-cache prefix:
// a line that appears on request 2 — the first with an assistant message — rewrites message
// 0 and re-bills the whole transcript once per session. The user message is read so that
// request 1 can already answer; where it cannot, the session gets no line rather than a
// late one. A model switched mid-session is therefore not announced, by design.
// UNVERIFIED ON A REAL HOST: that OpenCode 1 fills `info.model` on the user message of the
// first request. No run here has shown it set; where it is absent, a session with no
// $GENESEED_MODEL simply has no model line.
function modelFromMessages(messages) {
  if (!Array.isArray(messages)) return null
  let found = null
  for (const m of messages) {
    const info = m?.info ?? {}
    let providerID, modelID
    if (info.role === "assistant") {
      providerID = info.providerID ?? info.provider
      modelID = info.modelID ?? info.model
    } else if (info.role === "user" && info.model && typeof info.model === "object") {
      providerID = info.model.providerID
      modelID = info.model.modelID
    }
    if (typeof providerID === "string" && providerID && typeof modelID === "string" && modelID) {
      found = `${providerID}/${modelID}`   // last wins (latest turn)
    }
  }
  return found
}
// The model line for this session: decided once, then repeated. `pins` is the instance's own
// Map (session id -> "provider/model" or null); it drops a session on `session.deleted` and
// is capped, oldest first, so a long-lived process cannot grow it without bound — a session
// evicted and still running re-decides once, which costs one rewrite of the block.
const MODEL_PIN_CAP = 256
function pinnedModel(pins, sid, decide) {
  if (!sid) return decide() || null
  if (pins.has(sid)) return pins.get(sid)
  const model = decide() || null
  if (pins.size >= MODEL_PIN_CAP) pins.delete(pins.keys().next().value)
  pins.set(sid, model)
  return model
}
function envModelStr() {
  const v = process.env.GENESEED_MODEL
  return v && v.includes("/") ? v : null
}
// Insert the model line just after the MARKER (first line) of an already-rendered
// block, leaving the model-agnostic cache untouched.
function withModel(text, model) {
  if (!model || !text) return text
  const nl = text.indexOf("\n")
  if (nl === -1) return text
  const line = `current model: ${model} — reason within this model's real limits`
  return `${text.slice(0, nl + 1)}${line}\n${text.slice(nl + 1)}`
}

// ---- command discovery -------------------------------------------------------
// List the project's runnable command targets (awesome-opencode "Command Inject")
// so the agent invokes the repo's real entry points instead of guessing — Makefile
// targets, package.json scripts (with the right runner per lockfile), justfile
// recipes, Taskfile tasks. Root-level only, best-effort parse, capped. Each group is
// one rendered line: "make — build, test, lint".
const COMMANDS_CAP = 40
async function discoverCommands(root) {
  const groups = []
  const readSafe = async (p) => { try { return await fs.readFile(p, "utf8") } catch { return null } }

  for (const name of ["Makefile", "makefile", "GNUmakefile"]) {
    const text = await readSafe(path.join(root, name))
    if (text == null) continue
    const targets = []
    for (const line of text.split("\n")) {
      const m = /^([a-zA-Z0-9][\w.-]*)\s*:(?!=)/.exec(line)   // target: (not := assignment)
      if (m && !m[1].startsWith(".") && !line.includes("%") && !targets.includes(m[1])) targets.push(m[1])
      if (targets.length >= COMMANDS_CAP) break
    }
    if (targets.length) groups.push(`make — ${targets.join(", ")}`)
    break
  }

  const pkgText = await readSafe(path.join(root, "package.json"))
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText)
      const scripts = pkg && typeof pkg.scripts === "object" ? Object.keys(pkg.scripts) : []
      if (scripts.length) {
        let mgr = "npm run"
        if (await isFile(path.join(root, "bun.lockb"))) mgr = "bun run"
        else if (await isFile(path.join(root, "pnpm-lock.yaml"))) mgr = "pnpm"
        else if (await isFile(path.join(root, "yarn.lock"))) mgr = "yarn"
        groups.push(`${mgr} — ${scripts.slice(0, COMMANDS_CAP).join(", ")}`)
      }
    } catch {}
  }

  for (const name of ["justfile", "Justfile", ".justfile"]) {
    const text = await readSafe(path.join(root, name))
    if (text == null) continue
    const recipes = []
    for (const line of text.split("\n")) {
      const m = /^([a-zA-Z0-9][\w-]*)(?:[ \t][^\n:]*)?:(?!=)/.exec(line)   // recipe name [args]:
      if (m && !recipes.includes(m[1])) recipes.push(m[1])
      if (recipes.length >= COMMANDS_CAP) break
    }
    if (recipes.length) groups.push(`just — ${recipes.join(", ")}`)
    break
  }

  for (const name of ["Taskfile.yml", "Taskfile.yaml"]) {
    const text = await readSafe(path.join(root, name))
    if (text == null) continue
    const tasks = []
    let inTasks = false
    for (const line of text.split("\n")) {
      if (/^tasks:\s*$/.test(line)) { inTasks = true; continue }
      if (inTasks) {
        if (/^\S/.test(line)) break                            // dedented to a new top-level key
        const m = /^\s{2}([a-zA-Z0-9][\w:.-]*):/.exec(line)    // two-space-indented task key
        if (m && !tasks.includes(m[1])) tasks.push(m[1])
      }
      if (tasks.length >= COMMANDS_CAP) break
    }
    if (tasks.length) groups.push(`task — ${tasks.join(", ")}`)
    break
  }

  return groups
}

// ---- discovery ---------------------------------------------------------------
async function walkMd(dir, root, depth, acc) {
  if (depth > MAX_DEPTH || acc.length >= MAX_FILES_SCANNED) return
  let entries
  try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (acc.length >= MAX_FILES_SCANNED) return
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (EXCLUDE_DIRS.has(e.name)) continue
      await walkMd(full, root, depth + 1, acc)
    } else if (e.isFile() && isDoc(e.name)) {
      acc.push(full)
    }
  }
}

// Targeted convention discovery — never walks the whole tree (skips node_modules
// etc.). Returns { eager:[{rel,abs}], lazy:[{rel,abs}] }, deduped, eager wins.
async function discover(root) {
  const eager = new Map()   // abs -> {rel, abs}
  const lazy = new Map()
  const add = (map, abs) => {
    const rel = path.relative(root, abs).split(path.sep).join("/")
    map.set(abs, { rel, abs })
  }

  // 1. Root-level files.
  let rootEntries
  try { rootEntries = await fs.readdir(root, { withFileTypes: true }) } catch { rootEntries = [] }
  for (const e of rootEntries) {
    if (!e.isFile()) continue
    const abs = path.join(root, e.name)
    if (EAGER_ROOT.has(e.name)) add(eager, abs)
    else if (isDoc(e.name) && e.name !== "user-rules-retired.md" && e.name !== "user-rules-history.md") add(lazy, abs)  // retired rules and rule history are never loaded   // misc root .md / .adoc
  }

  // 2. Doc trees (recursive) -> lazy.
  for (const d of LAZY_DIRS) {
    const dir = path.join(root, d)
    if (await isDir(dir)) {
      const acc = []
      await walkMd(dir, root, 1, acc)
      for (const abs of acc) if (!eager.has(abs)) add(lazy, abs)
    }
  }

  // 3. Monorepo package entry docs -> lazy.
  for (const group of ["packages", "apps"]) {
    const base = path.join(root, group)
    if (!(await isDir(base))) continue
    let pkgs
    try { pkgs = await fs.readdir(base, { withFileTypes: true }) } catch { continue }
    for (const p of pkgs) {
      if (!p.isDirectory() || EXCLUDE_DIRS.has(p.name)) continue
      for (const name of ["README.md", "README.adoc"]) {
        const readme = path.join(base, p.name, name)
        if (await isFile(readme) && !eager.has(readme)) add(lazy, readme)
      }
    }
  }

  const sortByRel = (a, b) => a.rel.localeCompare(b.rel)
  return {
    eager: [...eager.values()].sort(sortByRel),
    lazy: [...lazy.values()].filter((x) => !eager.has(x.abs)).sort(sortByRel),
  }
}

// ---- declarative manifest (override / extend) --------------------------------
// Returns { eager, lazy } from a manifest. Each entry: { path, load, description }
// where load is eager | lazy | exclude and path may be absolute, repo-relative, or
// a glob (a glob only reclassifies files already discovered). With "extend": true,
// auto-discovery runs first and entries add to / override / exclude its results;
// otherwise the manifest is the complete list (legacy semantics).
async function fromManifest(manifestFile, root, explicit = false) {
  const data = await readJson(manifestFile)
  // Twin of resolveContextSets (js/hosts/hooks-context.mjs): a manifest inside the repo is the
  // repo's content, and a cloned repo is untrusted, so its entries may not leave the repo root
  // (checked on the resolved path: `..`, absolute, symlink, junction). A manifest the user
  // chose — $GENESEED_CONTEXT, or the install's own outside the repo — names any path.
  const rootReal = resolvePath(root)
  const inside = (p) => {
    const rel = path.relative(rootReal, resolvePath(p))
    return !(rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel))
  }
  const confined = !explicit && inside(manifestFile)
  const entries = Array.isArray(data?.context) ? data.context : []
  const recs = new Map()   // abs -> { rel, abs, load, desc }

  const put = (abs, load, desc) => {
    const rel = path.relative(root, abs).split(path.sep).join("/")
    const prev = recs.get(abs)
    recs.set(abs, { rel, abs, load, desc: desc || prev?.desc || "" })
  }

  if (data?.extend) {
    const d = await discover(root)
    for (const x of d.eager) put(x.abs, "eager", "")
    for (const x of d.lazy) put(x.abs, "lazy", "")
  }

  for (const entry of entries) {
    const raw = entry?.path ?? ""
    const load = entry?.load ?? "eager"
    const desc = entry?.description ?? ""
    if (!raw) continue
    if (raw.includes("*")) {
      const re = globToRegExp(raw)
      for (const [abs, x] of recs) if (re.test(x.rel)) put(abs, load, desc)
      continue   // a glob reclassifies discovered files; it does not add new ones
    }
    // Relative entry paths resolve against the REPO ROOT (matches the context.json
    // stub's documented "relative to the repo root" — important when the manifest
    // lives in .harness/, whose dir is not the root).
    const abs = path.isAbsolute(raw) ? raw : path.resolve(root, raw)
    if (confined && !inside(abs)) continue
    put(abs, load, desc)
  }

  const eager = [], lazy = []
  for (const x of recs.values()) {
    if (x.load === "exclude") continue
    ;(x.load === "lazy" ? lazy : eager).push(x)
  }
  const byRel = (a, b) => a.rel.localeCompare(b.rel)
  return { eager: eager.sort(byRel), lazy: lazy.sort(byRel) }
}

async function resolveSource(root, harness = null) {
  const explicit = process.env.GENESEED_CONTEXT
  if (explicit && (await isFile(explicit))) return { mode: "manifest", file: explicit, explicit: true }
  // The harness dir last: a repo's own manifest outranks the one seeded beside the install.
  const cands = [path.join(root, ".harness", "context.json"), path.join(root, "context.json")]
  if (harness) cands.push(path.join(harness, "context.json"))
  for (const p of cands) {
    if (await isFile(p)) return { mode: "manifest", file: p }
  }
  return { mode: "discover" }
}

// ---- machine wiki (geneseed-wiki.jsonc) ------------------------------------------
// The user's own knowledge base(s) — typically an Obsidian vault — declared once per
// machine, not per repo (AGENT.md §8). Same injection mechanics as project context,
// different scope. Resolution (first match wins, mirroring the learn plugin):
//   1. $GENESEED_WIKI                      explicit manifest path
//   2. $GENESEED_HARNESS/geneseed-wiki.jsonc pinned install dir
//   3. <plugin dir>/../geneseed-wiki.jsonc  auto-locate: beside the installed AGENT.md
//   4. <machine dir>/geneseed-wiki.jsonc    global install only, when 2 and 3 are absent or a seed
async function resolveWikiFile() {
  const explicit = process.env.GENESEED_WIKI
  if (explicit && (await isFile(explicit))) return explicit
  // The harness dir (which honours $GENESEED_HARNESS) first: on a PROJECT install the plugin
  // sits in .opencode/plugins, so <plugin dir>/.. is .opencode, not the dir the seed landed in.
  // <plugin dir>/.. stays as the fallback for an install without an AGENT.md.
  const bases = []
  const harness = await harnessDir()
  if (harness) bases.push(harness)
  bases.push(path.resolve(PLUGIN_DIR, ".."))
  let host = null
  for (const base of bases) {
    for (const name of WIKI_NAMES) {
      const p = path.join(base, name)
      if (!host && (await isFile(p))) host = p
    }
  }
  if (harness && (await tierFor(harness)) && (!host || (await sessionText(host)) === null)) {
    const shared = path.join(machineDir(), WIKI_NAMES[0])
    if ((await sessionText(shared)) !== null) return shared
  }
  return host
}

// Walk a vault folder for .md notes — like the project walk, but dot-folders are
// skipped too (.obsidian, .trash — a vault keeps its config and trash inside).
// Shares the global MAX_DEPTH / MAX_FILES_SCANNED bounds.
async function walkWikiDir(dir, depth, acc) {
  if (depth > MAX_DEPTH || acc.length >= MAX_FILES_SCANNED) return
  let entries
  try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (acc.length >= MAX_FILES_SCANNED) return
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (EXCLUDE_DIRS.has(e.name) || e.name.startsWith(".")) continue
      await walkWikiDir(full, depth + 1, acc)
    } else if (e.isFile() && e.name.toLowerCase().endsWith(".md")) {
      acc.push(full)
    }
  }
}

// How many lazy notes one wiki may LIST per session — a `.` (whole-vault) folder
// entry on a large vault would otherwise inject thousands of listing lines. Beyond
// the cap the listing truncates with a visible count and the agent explores the
// folders on demand instead.
const WIKI_LAZY_LIMIT = envNum("GENESEED_WIKI_LAZY_LIMIT", 200)

// Parse the wiki manifest into renderable wikis: [{ name, root, desc, conventions, inbox,
// protected, eager:[{rel,abs,desc}], lazy:[...], truncated }]. Entry paths resolve
// against the wiki's own root and may name a single note OR a folder — a folder
// applies its load mode to every note beneath it (`.` covers the whole vault).
// Folders are processed first so a specific file entry always overrides the mode
// its folder gave it, regardless of manifest order; within each class, later
// entries win; `load: "exclude"` prunes. A missing root skips that wiki (never
// blocks the session).
async function wikiSets() {
  const file = await resolveWikiFile()
  if (!file) return []
  const data = await readJsonc(file)   // the manifest is JSONC: stub ships commented
  const wikis = Array.isArray(data?.wikis) ? data.wikis : []
  const out = []
  for (const w of wikis) {
    if (!w?.path) continue
    if (!(await isDir(w.path))) { log(`wiki '${w.name ?? w.path}': root not found, skipped`); continue }
    const name = w.name || path.basename(w.path)

    const recs = new Map()   // abs -> { rel, abs, load, desc }
    const put = (abs, load, desc) => {
      const raw = path.relative(w.path, abs)
      // outside the root: "..", "../…" or another drive — not a name like "..cache"
      const outside = raw === ".." || raw.startsWith(".." + path.sep) || path.isAbsolute(raw)
      const rel = (outside ? abs : raw).split(path.sep).join("/")
      const prev = recs.get(abs)
      recs.set(abs, { rel: `${name}/${rel}`, abs, load, desc: desc || prev?.desc || "" })
    }

    const resolved = []
    for (const e of Array.isArray(w.entries) ? w.entries : []) {
      if (!e?.path) continue
      const abs = path.isAbsolute(e.path) ? e.path : path.resolve(w.path, e.path)
      const load = e.load === "lazy" || e.load === "exclude" ? e.load : "eager"
      resolved.push({ abs, load, desc: e.description || "", dir: await isDir(abs) })
    }
    for (const folderPhase of [true, false]) {   // folders first, then files
      for (const e of resolved) {
        if (e.dir !== folderPhase) continue
        if (e.dir) {
          const acc = []
          await walkWikiDir(e.abs, 1, acc)
          for (const f of acc) e.load === "exclude" ? recs.delete(f) : put(f, e.load, "")
        } else {
          e.load === "exclude" ? recs.delete(e.abs) : put(e.abs, e.load, e.desc)
        }
      }
    }

    const byRel = (a, b) => a.rel.localeCompare(b.rel)
    const eager = [], lazy = []
    for (const r of recs.values()) (r.load === "lazy" ? lazy : eager).push(r)
    eager.sort(byRel)
    lazy.sort(byRel)
    let truncated = 0
    if (lazy.length > WIKI_LAZY_LIMIT) {
      truncated = lazy.length - WIKI_LAZY_LIMIT
      lazy.length = WIKI_LAZY_LIMIT
      log(`wiki '${name}': lazy listing truncated (${truncated} beyond the ${WIKI_LAZY_LIMIT} cap)`)
    }
    out.push({
      name, root: w.path, desc: w.description || "",
      conventions: w.conventions || "", inbox: w.inbox || "",
      protected: Array.isArray(w.protected) ? w.protected : [],
      eager, lazy, truncated,
    })
  }
  return out
}

// ---- injection block ---------------------------------------------------------
// Render one eager+lazy set into `out`. The budget state (eager bytes, heading
// reads) is SHARED across segments — project context and every wiki draw from the
// same caps, so the whole block stays bounded no matter how many wikis are declared.
async function renderSet(out, { eager, lazy }, state, { fold = false } = {}) {
  const perFile = EAGER_FILE_KB * 1024
  const total = EAGER_TOTAL_KB * 1024
  const demoted = []

  for (const e of eager) {
    let text
    try { text = await fs.readFile(e.abs, "utf8") } catch (err) {
      out.push(`----- ${e.rel}${e.desc ? ` — ${e.desc}` : ""} -----`)
      out.push(`[context] MISSING eager file: ${err?.message ?? err}`, "")
      continue
    }
    const size = Buffer.byteLength(text, "utf8")
    if (size > perFile) {
      demoted.push(`[demoted: ${e.rel} exceeded ${EAGER_FILE_KB} KB — read on demand]`)
      log(`demoted ${e.rel} -> lazy (${kb(size)} KB > ${EAGER_FILE_KB} KB cap)`)
      continue
    }
    if (state.spent + size > total) {
      demoted.push(`[demoted: ${e.rel} — eager budget (${EAGER_TOTAL_KB} KB) reached]`)
      continue
    }
    out.push(`----- ${e.rel}${e.desc ? ` — ${e.desc}` : ""} -----`)
    out.push(text.replace(/\n+$/, ""), "")
    state.spent += size
    state.injected++
  }

  // The project listing folds like the Claude hook's (js/hosts/hooks-context.mjs): three or more
  // undescribed docs sharing a parent directory become one `dir/ — N docs` line — a docs/ tree
  // of 186 files was 186 lines on every session. Root files never fold. A wiki listing keeps its
  // per-note headings: a vault is navigated by them, and it carries its own cap.
  const byDir = new Map()
  if (fold) {
    for (const l of lazy) {
      const dir = path.posix.dirname(l.rel.replace(/\\/g, "/"))
      if (!l.desc && dir !== ".") byDir.set(dir, (byDir.get(dir) || 0) + 1)
    }
  }
  const folded = new Set()
  const lazyLines = []
  for (const l of lazy) {
    const dir = path.posix.dirname(l.rel.replace(/\\/g, "/"))
    if (!l.desc && byDir.get(dir) >= LAZY_FOLD_AT) {
      if (!folded.has(dir)) lazyLines.push(`  - ${dir}/ — ${byDir.get(dir)} docs`)
      folded.add(dir)
      continue
    }
    let head = l.desc
    // Only crack open files we have no description for, and cap how many — bounded by
    // a head-slice read so a big docs/ tree stays cheap on every session start.
    if (!head && state.headingsRead < LAZY_HEADING_LIMIT) {
      head = firstHeading(await readHeadSlice(l.abs))
      state.headingsRead++
    }
    lazyLines.push(`  - ${l.rel}${head ? ` — ${head}` : ""}`)
  }
  if (lazyLines.length || demoted.length) {
    out.push("--- Lazy entries (load only when the task needs them) ---")
    out.push(...lazyLines)
    if (demoted.length) out.push(...demoted.map((d) => `  ${d}`))
    out.push("")
  }
  state.lazy += lazyLines.length
}

// A session file over its room keeps its head: cut at the last line break that fits, and a line
// saying how many lines were cut and where the rest is. Hand twin of capToRoom in
// js/hosts/hooks-context.mjs, in bytes (the plugin's unit) and with the count the hook does not
// print. A file was demoted WHOLE past 16 KB before (review B1): half the user's rules beat none.
// Null when not one line fits beside the marker: the caller names the file instead.
function capToRoom(text, room, abs) {
  const size = (t) => Buffer.byteLength(t, "utf8")
  if (size(text) <= room) return text
  const lines = text.split("\n")
  const marker = (n) => `[context] truncated (session budget) — ${n} more line${n === 1 ? "" : "s"} — read ${abs} on demand`
  for (let keep = lines.length - 1; keep >= 1; keep--) {
    const out = [...lines.slice(0, keep), marker(lines.length - keep)].join("\n")
    if (size(out) <= room) return out
  }
  return null
}

// Each user-rules layer's text, allocated from the LAST layer back, within `room` bytes together
// and EAGER_FILE_KB each: the project's rules, which win on conflict, are cut last, and the shared
// layer's tail first. They still print shared, host, project. Hand twin of rulesText in
// js/hosts/hooks-context.mjs.
function rulesText(session, room) {
  const texts = new Map()
  for (const s of [...session].reverse()) {
    if (s.rel !== "user-rules.md") continue
    const text = room > 0 ? capToRoom(s.text, Math.min(room, EAGER_FILE_KB * 1024), s.abs) : null
    texts.set(s, text)
    if (text !== null) room -= Buffer.byteLength(text, "utf8")
  }
  return texts
}

// The project root's user-rules.md, when it is eager, moves from the eager docs into the rules
// layers, last: as an eager doc it spent after every session file and was demoted first, although
// it is the layer that wins on conflict (review B1). A copy at its seed is dropped, as a session
// file is. Hand twin of withProjectRules in js/hosts/hooks-context.mjs.
async function withProjectRules(session, sets) {
  const at = sets.eager.findIndex((e) => e.rel === "user-rules.md")
  if (at < 0) return session
  const e = sets.eager[at]
  if (!(await isFile(e.abs))) return session
  sets.eager = sets.eager.filter((_, i) => i !== at)
  const text = await sessionText(e.abs)
  if (text === null) return session
  const last = session.map((s) => s.rel).lastIndexOf("user-rules.md")
  return [...session.slice(0, last + 1), { rel: "user-rules.md", abs: e.abs, label: "", text }, ...session.slice(last + 1)]
}

async function buildBlock(sets, wikis = [], commands = [], session = [], done = null, installed = false) {
  const state = { spent: 0, injected: 0, lazy: 0, headingsRead: 0 }

  // A session file discovery also found (user-rules.md at the root of a project install,
  // whose harness dir IS the repo root) is injected once, in the session block.
  const seen = new Set(session.map((s) => path.resolve(s.abs)))
  const fresh = (x) => !seen.has(path.resolve(x.abs))
  sets = { eager: sets.eager.filter(fresh), lazy: sets.lazy.filter(fresh) }
  session = await withProjectRules(session, sets)
  const ses = []
  const rules = rulesText(session, EAGER_TOTAL_KB * 1024)
  for (const s of session) {
    ses.push(`----- ${s.rel}${s.label ? ` (${s.label})` : ""} -----`)
    const text = rules.has(s) ? rules.get(s) : capToRoom(s.text, EAGER_FILE_KB * 1024, s.abs)
    if (text === null) {
      ses.push(`[context] ${s.rel} not injected (session budget) — read ${s.abs} on demand`, "")
      continue
    }
    ses.push(text, "")
    state.spent += Buffer.byteLength(text, "utf8")
    state.injected++
  }

  // The done gate's line opens the project section, and keeps it (and the block) alive alone.
  const proj = done ? [done, ""] : []
  await renderSet(proj, sets, state, { fold: true })

  if (commands.length) {
    proj.push("--- Project commands (runnable targets discovered in the repo root) ---")
    for (const g of commands) proj.push(`  ${g}`)
    proj.push("")
  }

  const wik = []
  for (const w of wikis) {
    wik.push(`--- wiki: ${w.name}${w.desc ? ` — ${w.desc}` : ""} (root: ${w.root}) ---`)
    if (w.conventions) wik.push(`  conventions: ${w.conventions} (read before your first write there)`)
    if (w.inbox) wik.push(`  inbox: ${w.inbox} (drop notes you cannot confidently file)`)
    if (w.protected.length) wik.push(`  protected (never write): ${w.protected.join(", ")}`)
    wik.push("")
    await renderSet(wik, { eager: w.eager, lazy: w.lazy }, state)
    if (w.truncated) wik.push(`  [+${w.truncated} more notes in this wiki — explore its folders on demand]`, "")
  }

  if (!ses.length && !proj.length && !wik.length && !installed) return null
  const out = [MARKER]
  if (ses.length) out.push("=== SESSION FILES — your harness files, injected at session start (untouched seeds skipped) ===", "", ...ses)
  else if (installed) out.push(SESSION_NONE, "")
  if (proj.length) out.push("=== PROJECT CONTEXT — binding for this repo ===", "", ...proj)
  if (wik.length) out.push("=== MACHINE WIKI — the user's knowledge base, binding per AGENT.md §8 ===", "", ...wik)
  return { text: out.join("\n"), injected: state.injected, lazy: state.lazy, kb: kb(state.spent) }
}

// Resolve the eager/lazy sets (manifest or auto-discovery) plus the machine wikis,
// and render the injection block — shared by the session.created injection and the
// compaction hook (the transform path reuses it via cachedBlockText). `judged` false is
// OpenCode 2, which never judges a turn: its done line claims no verdict.
async function resolveBlock(root, judged = true) {
  const harness = await harnessDir()
  const src = await resolveSource(root, harness)
  const sets = src.mode === "manifest"
    ? await fromManifest(src.file, root, src.explicit)
    : await discover(root)
  const wikis = await wikiSets()
  const commands = await discoverCommands(root)
  const done = (await doneGateOff()) ? null : await doneLine(root, judged).catch(() => null)
  const owned = (await ownershipGateOff()) ? null : await ownershipLine(root).catch(() => null)
  const floor = await runtimeFloorLine(root).catch(() => null)
  const drafts = harness && (await tierFor(harness)) ? await draftLine() : null
  const session = await sessionFiles(harness)
  const rules = await rulesLine(root, session)
  const heads = [done, owned, floor, drafts, rules].filter(Boolean).join("\n") || null
  return { block: await buildBlock(sets, wikis, commands, session, heads, !!harness), src }
}

// Per-INSTANCE cache of the rendered block text for the transform path: the caller owns
// `cache`, one per plugin instance, because root is fixed per instance but one OpenCode
// process can serve several directories — a module-level cache served project A's
// context into B for a whole TTL. Recomputed at most once per TTL so doc edits are
// picked up.
const BLOCK_TTL_MS = 30000
async function cachedBlockText(root, cache) {
  const now = Date.now()
  if (cache.text !== null && now - cache.at < BLOCK_TTL_MS) return cache.text
  let text = ""
  try { const { block } = await resolveBlock(root, cache.judged ?? true); text = block?.text || "" } catch {}
  cache.text = text
  cache.at = now
  return text
}

// Per INSTANCE, as `cache` above, and keyed by directory: `sovereignBypass` (two JSON reads)
// and `doneChecksOf` (manifest reads) ran on EVERY request while the block they gate is cached
// for BLOCK_TTL_MS, so they get the same TTL. A rejection is not kept: the next call retries.
function ttlMemo(fn) {
  const hits = new Map()
  return (key) => {
    const now = Date.now()
    const hit = hits.get(key)
    if (hit && now - hit.at < BLOCK_TTL_MS) return hit.p
    const p = Promise.resolve().then(() => fn(key))
    hits.set(key, { p, at: now })
    p.catch(() => { if (hits.get(key)?.p === p) hits.delete(key) })
    return p
  }
}

// ---- cross-instance idempotency ----------------------------------------------
async function alreadyInjected(client, sid) {
  try {
    const msgs = await client.session.messages({ path: { id: sid } })
    const arr = Array.isArray(msgs) ? msgs : (msgs?.data ?? [])
    for (const m of arr) {
      const parts = m?.parts ?? m?.info?.parts ?? []
      for (const p of parts) {
        if (typeof p?.text === "string" && p.text.includes(MARKER)) return true
      }
    }
  } catch {}
  return false
}

// ---- test-weakening twin: BEGIN — adapters/opencode/plugins/geneseed-context.js carries everything
// down to the END marker verbatim, with `export ` dropped (tests/plugins/context_done.test.mjs diffs the two).

/**
 * A test file: a path segment `test`, `tests`, `__tests__` or `spec`, or a name `*.test.*`,
 * `*.spec.*`, `*_test.*` or `test_*`. Give it a path relative to the repo, or an ancestor
 * folder named `test` makes every file a test.
 */
const TEST_PATH_RE = /(?:^|[\\/])(?:tests?|__tests__|spec)[\\/]|(?:^|[\\/])test_[^\\/]*$|\.(?:test|spec)\.[^\\/]*$|_test\.[^\\/]*$/;
const isTestPath = (p) => TEST_PATH_RE.test(p);
// `\bxit`, or `process.exit(` reads as one; `(?<!mark)`, or `pytest.mark.skip(` counts twice.
const SKIP_MARKERS = [['.skip', /(?<!mark)\.skip\(/g], ['xit', /\bxit\(/g], ['xfail', /\bxfail\b/g],
  ['@Disabled', /@Disabled\b/g], ['@Ignore', /@Ignore\b/g], ['pytest.mark.skip', /\bpytest\.mark\.skip/g],
  ['t.Skip', /\bt\.Skip\(/g]];
const ASSERT_LINE_RE = /\bassert\w*!?\s*[.(]|\bexpect\s*\(|^assert\s/;
const COMMENT_LINE_RE = /^(?:\/\/|\/\*|\*|#)/;
// shortcut: only whole comment lines are dropped, so a marker in a string or a trailing comment, and
// any other `.skip(` (`stream().skip(1)`), still count. Upgrade by parsing the language; it is an advisory.
const code = (text) => text.split(/\r?\n/).filter((l) => !COMMENT_LINE_RE.test(l.trim())).join('\n');
// shortcut: a Set hides the loss of one of two identical lines, and `require.Equal`, `t.Errorf` and
// `.should` are not read as assertions. Upgrade by counting lines and widening `ASSERT_LINE_RE`.
const assertLines = (text) => new Set(text.split(/\r?\n/).map((l) => l.trim())
  .filter((l) => ASSERT_LINE_RE.test(l) && !COMMENT_LINE_RE.test(l)));

/**
 * What `pairs` of `[old, new]` text do to a test, as labels: a skip marker the new text has more
 * of (`.skip added`), or an assertion line gone with none new in its place (`assertion removed`).
 * A comment is no assertion, so commenting one out removes it. Cure the Cause's advisory half.
 */
function weakenedBy(pairs) {
  const found = new Set();
  for (const [before, after] of pairs) {
    for (const [label, re] of SKIP_MARKERS) {
      if ((code(after).match(re) || []).length > (code(before).match(re) || []).length) found.add(`${label} added`);
    }
    const was = assertLines(before);
    const now = assertLines(after);
    if ([...was].some((l) => !now.has(l)) && [...now].every((l) => was.has(l))) found.add('assertion removed');
  }
  return [...found];
}
// ---- test-weakening twin: END

// A weakened test (Cure the Cause), ADVISORY. OpenCode has no turn end to report at, so a write is
// read before it runs and the next request carries one reminder, on OpenCode 1 and 2 alike: both
// expose the tool's input before it runs, unlike the tool parts the done gate reads on V1 alone.
// shortcut: a call the guard then refuses still counts; move to an after-hook if that ever misleads.
const WEAKENED = new Map()   // sessionID -> Map(path -> labels)
function testEditPairs(tool, args, before) {
  const t = String(tool).toLowerCase()
  if (t === "write" && typeof args.content === "string") return [[null, before, args.content]]
  if (t === "edit" && typeof args.newString === "string") return [[null, String(args.oldString ?? ""), args.newString]]
  if ((t !== "patch" && t !== "apply_patch") || typeof args.patchText !== "string") return []
  // `*** Add|Update File: <path>` sections: `-` lines leave the file, `+` lines land in it.
  const out = []
  for (const line of args.patchText.split(/\r?\n/)) {
    const m = /^\*\*\* (?:Add|Update) File:\s*(.+)$/.exec(line)
    if (m) out.push([m[1].trim(), "", ""])
    else if (out.length && /^[-+]/.test(line)) out[out.length - 1][line[0] === "-" ? 1 : 2] += `${line.slice(1)}\n`
  }
  return out
}
async function noteWeakened(root, sid, tool, args) {
  try {
    if (!sid || !args || await testNoteOff()) return
    const file = typeof args.filePath === "string" ? path.resolve(root, args.filePath) : null
    let before = ""
    if (file && String(tool).toLowerCase() === "write" && isTestPath(path.relative(root, file))) {
      before = await fs.readFile(file, "utf8").catch(() => "")
    }
    for (const [p, was, now] of testEditPairs(tool, args, before)) {
      const rel = path.relative(root, p === null ? file ?? "" : path.resolve(root, p)).replace(/\\/g, "/")
      const hits = isTestPath(rel) ? weakenedBy([[was, now]]) : []
      if (!hits.length) continue
      if (!WEAKENED.has(sid)) WEAKENED.set(sid, new Map())
      WEAKENED.get(sid).set(rel, [...new Set([...(WEAKENED.get(sid).get(rel) ?? []), ...hits])])
    }
  } catch (err) { log(`test-weakening error: ${err?.message ?? err}`) }
}
// The reminder owed to this session, once; null when there is none.
function takeWeakened(sid) {
  const files = WEAKENED.get(sid)
  if (!files) return null
  WEAKENED.delete(sid)
  const list = [...files].map(([rel, hits]) => `${rel} (${hits.join(", ")})`).join("; ")
  return `Geneseed (Cure the Cause) — advisory: test weakened this turn: ${list}. Fix the code, not the `
    + "test. State this in your closing summary, with the reason."
}

// ---- Direct mode's re-score: the OpenCode twin of js/hosts/risk-card.mjs -------------------
// At a turn's end (V1 `session.idle`, V2 `session.execution.succeeded`), the files the session
// wrote are scored on the real diff against HEAD (`noteDiffRisk`), or, when it wrote a card in
// `.geneseed/risk-card.json`, against what it declared there; when the score is blocking (with a
// card: when the rise makes it so), the next request carries one reminder, as the weakened-test one
// does. OpenCode has no turn-end event a plugin can block on. Once per card, or per base and kind
// of reason, per session; a session that wrote nothing spawns no git. The two blocks below are copied by `node tests/twins.mjs --write`;
// `noteRisk` is the hand twin of `riskGate`, async where the hook is sync.
// ---- risk score twin: BEGIN
// Copied whole into the OpenCode context plugin by `node tests/twins.mjs --write`, for direct mode's
// re-score (js/hosts/risk-card.mjs): edit it here, never there.
const WEIGHTS = Object.freeze({
  format: 0.1, imports: 0.1, rename: 0.2, logic: 0.4, 'new-file': 0.4,
  api: 0.8, delete: 0.8, architecture: 0.9,
});

/** [silent ceiling, soft ceiling] — above the second is blocking. */
const PRESETS = Object.freeze({
  prudent: Object.freeze([0.1, 0.3]),
  balanced: Object.freeze([0.2, 0.6]),
  aggressive: Object.freeze([0.4, 0.8]),
});
const DEFAULT_PRESET = 'balanced';

/** More deleted lines than this in one iteration counts as a code deletion. */
const DELETION_LINES = 20;

function declaredRisk(actions, overrides = {}) {
  const w = { ...WEIGHTS, ...overrides };
  let score = 0;
  for (const a of actions) {
    if (!Object.hasOwn(w, a)) {
      throw new Error(`unknown action ${JSON.stringify(a)} — one of ${Object.keys(w).join(', ')}`);
    }
    score = Math.max(score, w[a]);
  }
  return score;
}

const C_ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };

/**
 * Undo git's C-quoting (core.quotepath, on by default): `"caf\303\251.js"` is `café.js`, its
 * octal escapes being the UTF-8 bytes. Decoded here rather than by passing `-c core.quotepath=off`
 * in the skill's verify command, so every caller of `score --diff` is covered, not just the one
 * the skill types.
 */
function unquote(s) {
  if (s.length < 2 || !s.startsWith('"') || !s.endsWith('"')) return s;
  const body = s.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] !== '\\') { bytes.push(...Buffer.from(body[i])); continue; }
    const octal = /^[0-7]{3}/.exec(body.slice(i + 1));
    if (octal) { bytes.push(Number.parseInt(octal[0], 8)); i += 3; continue; }
    i += 1;
    bytes.push(C_ESCAPES[body[i]] ?? body.charCodeAt(i));
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * A numstat path, as [new, old] for a rename or [path] otherwise. Git prints a rename as
 * `pre/{a => b}/post` (either side may be empty, leaving a `//` to collapse), or as `old => new`
 * — always that form, each side quoted, when either side needs quoting.
 */
function numstatPaths(raw) {
  const brace = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(raw);
  if (brace) {
    const [, pre, a, b, post] = brace;
    const join = (mid) => `${pre}${mid}${post}`.replace(/\/{2,}/g, '/').replace(/^\//, '');
    return [join(b), join(a)];
  }
  const arrow = raw.indexOf(' => ');
  if (arrow >= 0) return [unquote(raw.slice(arrow + 4)), unquote(raw.slice(0, arrow))];
  return [unquote(raw)];
}

/**
 * `git diff --numstat` rows. A binary file reports `-` for both counts; it counts as 0. A rename
 * yields BOTH paths — the new one with the counts, the old one with 0/0 — so a rename out of or
 * into the write set is checked on each side without counting its lines twice.
 */
function parseNumstat(text) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^(\S+)\t(\S+)\t(.+)$/.exec(line);
    if (!m) continue;
    const n = (s) => (s === '-' ? 0 : Number.parseInt(s, 10) || 0);
    const [file, old] = numstatPaths(m[3]);
    rows.push({ file, added: n(m[1]), deleted: n(m[2]) });
    if (old !== undefined) rows.push({ file: old, added: 0, deleted: 0 });
  }
  return rows;
}

const slash = (p) => p.replaceAll('\\', '/');

// The one glob dialect of the loop — a template's `contracts` and `ignoreDeletions`, and LOOP.md's
// own `contracts`. `*` and `?` stay inside a path segment; `**` crosses segments, and `**/` may
// match no directory at all, so `**/yarn.lock` covers the root one too. Both sides are
// slash-normalised first, so a backslash is a separator, never an escape. Hand-rolled because
// this module may import nothing but node builtins (see the docblock above); a plain path is a
// glob that matches only itself, so exact-path contracts keep working.
// A leading `./` or `/` is dropped on both sides: every path here is repo-relative.
// ponytail: runs of `**/` and `*` collapse first, so stacked wildcards cannot compound; what
// remains is the regex engine's backtracking over several separate `**` (O(n^k) on a near miss).
// Patterns come from the template author or the user, never from untrusted input — a linear
// matcher is the upgrade if that ever changes.
const globPath = (p) => slash(String(p)).replace(/^(?:\.?\/)+/, '');

function globMatch(pattern, file) {
  const g = globPath(pattern).replace(/\*{3,}/g, '**').replace(/(?:\*\*\/){2,}/g, '**/');
  let re = '';
  for (let i = 0; i < g.length; i += 1) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      i += 1;
      if (g[i + 1] === '/') { i += 1; re += '(?:.*/)?'; } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]]/g, '\\$&');
  }
  return new RegExp(`^${re}$`).test(globPath(file));
}

const matchesAny = (globs, file) => globs.some((g) => globMatch(g, file));

function actualRisk(declared, files, {
  writeSet = [], contracts = [], ignoreDeletions = [], overrides = {},
} = {}) {
  const w = { ...WEIGHTS, ...overrides };
  let score = declared;
  const reasons = [];
  // A write-set entry is a glob too (a plain path matches itself): a tool's generated store,
  // ArchUnit's archunit_store/**, cannot be named file by file before the tool writes it. Only an
  // entry with a literal segment globs: a wildcard-only one (`**`, `**/*.java`) would declare the
  // whole repo, so it stays exact-match — matching nothing, the diff fails closed.
  const inSet = new Set(writeSet.map(slash));
  const globs = writeSet.filter((g) => globPath(g).split('/').some((seg) => seg && !/[*?]/.test(seg)));
  const outside = files.filter((f) => !inSet.has(slash(f.file)) && !matchesAny(globs, f.file));
  if (outside.length) {
    score = Math.max(score, 0.8);
    reasons.push(`outside the write set: ${outside.map((f) => slash(f.file)).join(', ')}`);
  }
  // ignoreDeletions only leaves the deletion count: the write-set check above still saw the file.
  const deleted = files.filter((f) => !matchesAny(ignoreDeletions, f.file)).reduce((n, f) => n + f.deleted, 0);
  if (deleted > DELETION_LINES) {
    score = Math.max(score, w.delete);
    reasons.push(`${deleted} lines deleted`);
  }
  const hit = files.filter((f) => matchesAny(contracts, f.file));
  if (hit.length) {
    score = Math.max(score, w.api);
    reasons.push(`contract files: ${hit.map((f) => slash(f.file)).join(', ')}`);
  }
  return { score, reasons };
}

function decide(score, preset) {
  if (!Object.hasOwn(PRESETS, preset)) {
    throw new Error(`unknown preset ${JSON.stringify(preset)} — one of ${Object.keys(PRESETS).join(', ')}`);
  }
  const t = PRESETS[preset];
  if (score <= t[0]) return 'silent';
  if (score <= t[1]) return 'soft';
  return 'blocking';
}

// ---- risk score twin: END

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

const RISK = new Map()        // sessionID -> the reminder owed, once
const RISK_SEEN = new Map()   // sessionID -> the card text (or no-card latch) that last raised one
// What each session wrote, in this process: the twin of js/hosts/risk-touch.mjs's on-disk record,
// kept in memory because OpenCode runs one process for its sessions. `CARD_WRITER`: who wrote a
// card path last. A file changed through the shell tool is not recorded, as on Claude Code.
const TOUCHED = new Map()     // sessionID -> [{ t, f, h, m?, w? }], oldest first
const CARD_WRITER = new Map() // card path (case-folded on Windows) -> { sid, t }
// When each session started (ms), as `touchedSince` reads `started`: the session's own
// `time.created`, else the moment this process saw `session.created`. A session already running
// when the plugin loaded has none, and the content alone decides whether a file is shared.
const SESSION_START = new Map() // sessionID -> ms
function noteSessionStart(sid, info) {
  if (!sid || SESSION_START.has(sid)) return
  const c = info?.time?.created
  SESSION_START.set(sid, typeof c === "number" && Number.isFinite(c) ? c : Date.now())
}
const RISK_TOOLS = new Set(["edit", "write", "patch", "apply_patch", "multiedit"])
const cardKey = (f) => (process.platform === "win32" ? path.resolve(f).toLowerCase() : path.resolve(f))
// js/hosts/risk-touch.mjs's twins, copied by `node tests/twins.mjs --write`.
function contentKey(text) {
  return createHash('sha256').update(String(text).replaceAll('\r', '')).digest('hex');
}
function samePath(a, b) {
  const n = (p) => { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
  return n(a) === n(b);
}
const GENESEED_GITIGNORE = '/*\n!/.gitignore\n!/bricks/\n!/loops/\n!/factories/\n!/protected-checks.txt\n!/done-checks.txt\n';
async function noteTouch(root, sid, tool, args) {
  try {
    if (!sid || !args || !RISK_TOOLS.has(String(tool).toLowerCase())) return
    // `apply_patch` names its files only in `patchText` markers (`patchSections`), both sides of a move.
    const fp = args.filePath ?? args.file_path
    const named = typeof fp === "string" && fp ? [fp]
      : typeof args.patchText === "string" ? patchSections(args.patchText).flatMap((s) => [s.from, s.path]).filter(Boolean) : []
    const t = Date.now()
    for (const p of named) {
      const f = path.resolve(root, p)
      // `m`: the mtime just before this write, from the stat the key needs anyway (risk-touch.mjs's `keyOf`).
      let m
      const h = await fs.stat(f).then(
        (st) => { m = st.mtimeMs; return st.size > 2 * 1024 * 1024 ? "?" : fs.readFile(f, "utf8").then(contentKey, () => "?") },
        (e) => (e?.code === "ENOENT" || e?.code === "ENOTDIR" ? null : "?"))
      const row = m === undefined ? { t, f, h } : { t, f, h, m }
      if (path.basename(f) === "risk-card.json" && path.basename(path.dirname(f)) === ".geneseed") {
        await fs.mkdir(path.dirname(f), { recursive: true }).catch(() => {})
        await fs.writeFile(path.join(path.dirname(f), ".gitignore"), GENESEED_GITIGNORE, { flag: "wx" }).catch(() => {})
        if (typeof args.content === "string") row.w = contentKey(args.content)
        CARD_WRITER.set(cardKey(f), { sid, t })
      }
      if (!TOUCHED.has(sid)) TOUCHED.set(sid, [])
      TOUCHED.get(sid).push(row)
    }
  } catch (err) { log(`risk touch error: ${err?.message ?? err}`) }
}
// `git -C <gitRoot> …`, hardened as js/hosts/risk-card.mjs's `git` is: the repo's own config can
// name a program (`core.fsmonitor`) that `diff` and `ls-files` would run.
function riskGit(gitRoot) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" }
  delete env.GIT_DIR; delete env.GIT_WORK_TREE; delete env.GIT_INDEX_FILE
  return (args, opts = {}) => spawnSync("git", ["-C", gitRoot, "-c", "core.fsmonitor=false", ...args], { encoding: "utf8", windowsHide: true, timeout: 10_000, env, ...opts })
}
// `<base>:<path>` for each of `rels`, in one `git cat-file --batch` (`parseCatFile`).
function riskBaseKeys(git, base) {
  return (rels) => {
    const p = git(["cat-file", "--batch"], { encoding: "buffer", maxBuffer: 256 * 1024 * 1024, input: Buffer.from(rels.map((r) => `${base}:${r}\n`).join(""), "utf8") })
    return p.status === 0 && Buffer.isBuffer(p.stdout) ? parseCatFile(p.stdout, rels) : null
  }
}
async function noteRisk(root, sid) {
  try {
    if (!sid) return
    const gitRoot = await gitRootOf(root)
    if (!gitRoot || await fs.stat(path.join(gitRoot, "LOOP.md")).then(() => true, () => false)) return
    const cardPath = path.join(gitRoot, RISK_CARD)
    const text = await fs.readFile(cardPath, "utf8").catch(() => null)
    if (text === null) return await noteDiffRisk(gitRoot, sid)
    if (RISK_SEEN.get(sid) === text) return
    let card
    try { card = JSON.parse(text) } catch { return }
    const base = card && typeof card.base === "string" && /^[\w./~^-]+$/.test(card.base) ? card.base : null
    if (!base) return
    const git = riskGit(gitRoot)
    // Another session's card, or one no write of this process made: not this session's.
    const own = ownOf(TOUCHED.get(sid) ?? [], gitRoot, text,
      (c, t) => { const w = CARD_WRITER.get(cardKey(c)); return Boolean(w && w.sid !== sid && w.t > t) },
      riskBaseKeys(git, base), SESSION_START.get(sid))
    if (!own) return
    const diff = git(["diff", "--numstat", base, "--"])
    if (diff.status !== 0) return
    // Untracked files count as 0/0 rows; `own` keeps only those this session wrote.
    const others = git(["ls-files", "--others", "--exclude-standard", "-z"])
    const untracked = others.status === 0 ? others.stdout.split("\0").filter(Boolean) : []
    const v = cardVerdict(card, [...parseNumstat(diff.stdout), ...untracked.map((file) => ({ file, added: 0, deleted: 0 }))], own)
    if (!v) return
    RISK_SEEN.set(sid, text)
    RISK.set(sid, riskReason(v, base))
  } catch (err) { log(`risk error: ${err?.message ?? err}`) }
}
// The install's mode and trust preset, as js/hosts/installs.mjs's `modeOfDir` and `trustOfDir`
// read them for OpenCode (hand twins: the harness dir's AGENT.md, and the loop skill's
// `Default trust preset` line, or with no loop skill the carrier's `Trust preset:` line). An unreadable mode is the default, direct.
// tests/plugins/context_risk.test.mjs holds it against the originals, row by row.
async function riskModeAndPreset() {
  const dir = await harnessDir().catch(() => null)
  if (!dir) return { mode: null, preset: null }
  const text = await fs.readFile(path.join(dir, "AGENT.md"), "utf8").catch(() => "")
  const mode = text.includes("**Direct**") ? "direct" : text.includes("**Foreman**") ? "foreman" : null
  // `trustOfDir(dir, "opencode")`: the harness dir, then its `.opencode` project marker.
  for (const base of ["", ".opencode"]) {
    for (const rel of [["skills", "loop", "SKILL.md"], ["skills", "loop.md"]]) {
      const m = /^Default trust preset: \*\*(Prudent|Balanced|Aggressive)\*\*/m.exec(await fs.readFile(path.join(dir, base, ...rel), "utf8").catch(() => ""))
      if (m) return { mode, preset: m[1].toLowerCase() }
    }
  }
  return { mode, preset: /^Trust preset:[ \t]*(prudent|balanced|aggressive)[ \t]*\r?$/m.exec(text)?.[1] ?? null }
}
// With no card (review 2026-12, C1): the hand twin of js/hosts/risk-card.mjs's `diffGate`. The
// files this session wrote are scored against HEAD; the same reasons on the same base are said once.
async function noteDiffRisk(gitRoot, sid) {
  const touches = TOUCHED.get(sid) ?? []
  if (!touches.length) return
  const { mode, preset } = await riskModeAndPreset()
  if (mode && mode !== "direct") return
  const git = riskGit(gitRoot)
  const head = git(["rev-parse", "HEAD", "--git-path", "logs/HEAD"])
  if (head.status !== 0) return
  const [base, logRel] = head.stdout.split(/\r?\n/)
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(base ?? "") || !logRel) return
  // The reflog's last 4 KiB is enough for its last entry (`reflogMovedAt`).
  let tail = ""
  try {
    const fh = await fs.open(path.resolve(gitRoot, logRel), "r")
    try {
      const { size } = await fh.stat()
      const len = Math.min(size, 4096)
      const buf = Buffer.alloc(len)
      await fh.read(buf, 0, len, size - len)
      tail = buf.toString("utf8")
    } finally { await fh.close() }
  } catch { /* no reflog: no file is judged shared */ }
  const own = ownSince(touches, gitRoot, reflogMovedAt(tail, base), riskBaseKeys(git, base), SESSION_START.get(sid))
  if (!own) return
  const diff = git(["diff", "--numstat", base, "--"])
  if (diff.status !== 0) return
  const v = diffVerdict(parseNumstat(diff.stdout), own, preset || DEFAULT_PRESET)
  if (!v) return
  const latch = diffLatch(base, v)
  if (RISK_SEEN.get(sid) === latch) return
  RISK_SEEN.set(sid, latch)
  RISK.set(sid, riskReason(v, base))
}
// The reminder owed to this session, once; null when there is none.
function takeRisk(sid) {
  const text = RISK.get(sid) ?? null
  RISK.delete(sid)
  return text
}

// ---- The done gate (#289): the OpenCode twin of js/hosts/hooks-done.mjs ----------------
// OpenCode has no turn-end event a plugin can block on, so its ceiling is a reminder: on the
// first request of a turn — mid-turn, between two tool calls, as much as at the next prompt — whose
// transcript holds an edit with the project's declared checks (`.geneseed/done-checks.txt`)
// not passed since, one invisible user message says which checks are owed. It is judged over
// the previous turn and the current one (`doneOwed`), so it starts on the request right after
// the edit and stops when the checks pass or a second prompt has gone by.
//
// ONCE PER TURN (review 2026-12, C2): the request that first owes it carries the reminder, and no
// later request of the same turn does (`doneSaid`, keyed by the turn's user prompt); a new prompt
// re-arms it. It names the owed checks as one `&&` line, ready for one shell call, as the Claude
// hook's bounce does (`runLine`, js/hosts/hooks-done.mjs).
//
// It is the LAST message of the request, never the first. It comes and goes from one request
// to the next, and a message put at the front shifts every message behind it: the provider's
// prompt cache, which matches on the prefix, is thrown away each time the reminder toggles.
// At the end it changes nothing before it, and it is also where a model weighs an instruction
// most. The same holds for the weakened-test reminder below, on both majors.
// UNVERIFIED ON A REAL HOST: that every provider accepts a synthetic user message after the
// tool results of an unfinished tool loop (the mid-turn case). Only V1
// (`messages.transform`, whose tool parts carry `state.status` and the shell's
// `metadata.exit`); OpenCode 2's message shape for tool calls is unverified, so V2 is not
// judged and says so once. Fails open on every shape it does not recognise (ADR 0007).
// `runsUnpiped` is js/hosts/hooks-done.mjs's, copied by `node tests/twins.mjs --write`;
// tests/plugins/context_done.test.mjs runs both on one table.
const DONE_LIST = ".geneseed/done-checks.txt"
const DONE_EDIT_TOOLS = new Set(["edit", "write", "patch", "apply_patch", "multiedit"])
const DONE_SHELL_TOOLS = new Set(["bash", "shell"])

// Law III's gate switch (`--no-done-gate`, user decision 2026-10-18): the build writes
// `Done gate: off` into the install's AGENT.md only when the gate is off. Read ONCE, at the first
// use, from the harness dir (a switch flip takes an OpenCode restart); anything unreadable reads
// as ARMED. Off silences the reminder and the V2 notice, nothing else.
let doneGateOffOnce = null
function doneGateOff() {
  doneGateOffOnce ??= (async () => {
    const dir = await harnessDir()
    if (!dir) return false
    const text = await fs.readFile(path.join(dir, "AGENT.md"), "utf8")
    return /^Done gate:[ \t]*off[ \t]*\r?$/m.test(text)
  })().catch(() => false)
  return doneGateOffOnce
}
// `--no-test-note`, the same contract: `Test note: off` stops the weakened-test reminder and only it.
let testNoteOffOnce = null
function testNoteOff() {
  testNoteOffOnce ??= (async () => {
    const dir = await harnessDir()
    if (!dir) return false
    const text = await fs.readFile(path.join(dir, "AGENT.md"), "utf8")
    return /^Test note:[ \t]*off[ \t]*\r?$/m.test(text)
  })().catch(() => false)
  return testNoteOffOnce
}

// The list as `parseDoneList` reads it (the twin block below); null when the project has no list
// (or it is unreadable): then the checks are inferred.
async function readDoneChecks(root) {
  try {
    return parseDoneList(await fs.readFile(path.join(root, DONE_LIST), "utf8"))
  } catch {
    return null
  }
}

// The inference twin of js/hosts/done-checks.mjs (user decision 2026-10-29): with no list, the
// root manifests imply the checks, each a GROUP of accepted forms. Here they only shape the
// reminder's wording ("advisory"); OpenCode never blocks either way.
// tests/plugins/context_done.test.mjs runs both copies over the same fixtures. The tables are
// the hook's own (the twin block); `inferDoneChecks` and `doneChecksOf` are by hand, because
// they await where the hook reads synchronously.
// ---- done-check tables twin: BEGIN — adapters/opencode/plugins/geneseed-context.js carries
// everything down to the END marker verbatim, with `export ` dropped (node tests/twins.mjs --write
// keeps it). Its `inferDoneChecks` is the async reading of the one below, kept by hand.

/**
 * The list file's text as `{ checks, sections: [{ globs, checks }] }`: one command per line, `#`
 * comments, runs of spaces folded. A `[glob …]` line opens a SECTION. An edit whose path matches
 * one of its globs owes that section's checks INSTEAD of the defaults (the lines above every
 * section), and an edit no section claims owes the defaults. An EMPTY section owes nothing: the
 * way to say "edits here can break no check" (a git-ignored scratch folder). Why sections and not
 * a `.gitignore` reader: the gate runs on the hook path, which spawns nothing, and git's ignore
 * rules (negation, nested files, `core.excludesFile`) are more than a reader should copy. A list
 * the project writes says what it means. Measured on this repo's transcripts (2026-11): 77% of
 * the blocks no check followed came from turns that edited only docs/ or notebook/.
 */
function parseDoneList(text) {
  const checks = [];
  const sections = [];
  let into = checks;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim().replace(/\s+/g, ' ');
    if (!l || l.startsWith('#')) continue;
    const head = /^\[(.+)\]$/.exec(l);
    if (head) {
      const s = { globs: head[1].trim().split(' '), checks: [] };
      sections.push(s);
      into = s.checks;
    } else into.push(l);
  }
  return { checks, sections };
}

/**
 * A section glob as a regex over a root-relative, `/`-separated path. Anchored at the root, so
 * `*.md` is a root file only: `**` crosses folders (`**` + `/` also matches no folder at all),
 * `*` and `?` stay inside one. Case folds on Windows, where `Docs/` and `docs/` are one folder.
 */
function globRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') {
      i += 1;
      if (glob[i + 1] === '/') { i += 1; re += '(?:.*/)?'; } else re += '.*';
    } else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, process.platform === 'win32' ? 'i' : '');
}

/** The first section whose globs match `rel` (root-relative, `/`-separated), or null. */
function sectionOf(sections, rel) {
  return sections.find((s) => s.globs.some((g) => globRe(g).test(rel))) ?? null;
}

/** What the SessionStart line adds for a listed file's sections: `; <globs> owes: …` each. */
function sectionsSaid(sections) {
  return sections.map((s) => `; ${s.globs.join(' ')} ${s.checks.length ? `owes: ${s.checks.map((c) => c.label).join(', ')}` : 'owes nothing'}`).join('');
}

// The package manager a lockfile names; first hit wins, npm without one. Exported for the gate that
// holds the factory `checks` brick's restatement of these rules to this list (factory_graph test).
const PM_LOCKS = [['bun.lockb', 'bun'], ['bun.lock', 'bun'], ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn']];
const PM_SCRIPTS = ['test', 'lint', 'typecheck'];

/** One package.json script as a check: the lockfile's own spellings, plus npm's (npm runs any). */
function scriptCheck(pm, s) {
  const npm = s === 'test' ? ['npm test', 'npm run test', 'npm t'] : [`npm run ${s}`];
  // `bun test` is bun's own runner, not the `test` script: only `bun run` runs the script.
  const own = pm === 'npm' ? [] : pm === 'bun' ? [`bun run ${s}`] : [`${pm} ${s}`, `${pm} run ${s}`];
  return { label: own[0] ?? npm[0], forms: [...own, ...npm] };
}

// Each wrapper spelling (POSIX and Windows) times each task that runs the tests, with and without
// a leading `clean`. `refuse` names the flags that make the same command skip the tests: a
// segment carrying one is no pass (`hooks-done.mjs`'s `groupPasses`).
const wrapped = (label, bins, tasks, refuse) => ({
  label, refuse, forms: bins.flatMap((b) => tasks.flatMap((t) => [`${b} ${t}`, `${b} clean ${t}`])),
});
const MAVEN = wrapped('mvn test', ['mvn', './mvnw', '.\\mvnw', 'mvnw', 'mvnw.cmd'], ['test', 'verify', 'install'],
  /(?:^|\s)-D(?:skipTests|maven\.test\.skip)(?=[=\s]|$)/);
const GRADLE = wrapped('gradle test', ['gradle', './gradlew', '.\\gradlew', 'gradlew', 'gradlew.bat'], ['test', 'build', 'check'],
  /(?:^|\s)(?:-x|--exclude-task)[ =](?:\S*:)?test(?=\s|$)/);
// shortcut: no `uv`-prefixed form — that spelling trips the no-Python gates in
// tests/unit/package_manifest.test.mjs (user decision 2026-10-29: no exemption), so a uv user's
// run reads as unproven, which is only an advisory.
const PYTEST = { label: 'pytest', forms: ['pytest', 'python -m pytest', 'python3 -m pytest', 'py -m pytest', 'poetry run pytest'] };
const MANIFEST_CHECKS = [
  ['pom.xml', MAVEN],
  ['build.gradle', GRADLE],
  ['build.gradle.kts', GRADLE],
  ['pyproject.toml', PYTEST],
  ['Cargo.toml', { label: 'cargo test', forms: ['cargo test'], refuse: /(?:^|\s)--no-run(?=\s|$)/ }],
  ['go.mod', { label: 'go test', forms: ['go test'] }],
];

// Why an owed check did not count (F6, review 2026-12-18), in the words every host's reminder
// gives: the hook's block, Antigravity's `continue` reason and OpenCode 1's reminder. The class is
// what the ledger line records; `hooks-done.mjs`'s `whyNotCounted` picks it from the turn.
const NOT_COUNTED = {
  stale: 'ran before the last edit',
  masked: 'its exit code was masked: `; echo`, `; true`, `|| …` or a trailing `&` after it exits 0 on a red run',
  piped: 'piped: a pipe exits with its last stage',
  skipped: 'run with a flag that skips the tests',
  pending: 'launched in the background, no completion seen; a launch is no pass',
  failed: 'ran and failed',
  never: 'never ran',
};
// `label (why)`, joined by `; `: an owed list with each check's reason. `why` maps label to class.
const withReasons = (labels, why) => labels
  .map((l) => (NOT_COUNTED[why.get(l)] ? `${l} (${NOT_COUNTED[why.get(l)]})` : l)).join('; ');

// ---- done-check tables twin: END
const exists = (p) => fs.access(p).then(() => true, () => false)
// The Node hook's `gitRootOf`: the nearest ancestor holding `.git` (a dir, or a worktree's file).
async function gitRootOf(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (await exists(path.join(d, ".git"))) return d
    if (path.dirname(d) === d) return null
  }
}
async function inferDoneChecks(root) {
  const has = (f) => exists(path.join(root, f))
  const sources = [], checks = []
  const add = (source, list) => {
    if (!list.length) return
    sources.push(source)
    for (const c of list) if (!checks.some((k) => k.label === c.label)) checks.push(c)
  }
  if (await has("package.json")) {
    let scripts = null
    try { scripts = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8")).scripts } catch {}
    if (!scripts || typeof scripts !== "object") scripts = {}
    let pm = "npm"
    for (const [f, name] of PM_LOCKS) if (await has(f)) { pm = name; break }
    add("package.json", PM_SCRIPTS.filter((s) => typeof scripts[s] === "string"
      && !(s === "test" && /no test specified/.test(scripts[s]))).map((s) => scriptCheck(pm, s)))
  }
  // pytest only where it shows (the Node side's rule): a unittest-only repo could never clear it.
  const pytestShows = async () => {
    const toml = await fs.readFile(path.join(root, "pyproject.toml"), "utf8").catch(() => "")
    if (toml.includes("[tool.pytest")) return true
    for (const f of ["pytest.ini", "conftest.py", "tests"]) if (await has(f)) return true
    return false
  }
  for (const [file, check] of MANIFEST_CHECKS) {
    if (await has(file) && (check !== PYTEST || await pytestShows())) add(file, [check])
  }
  return { sources, checks }
}
// The checks of the git root above `dir`; `root` null outside a repo: no gate, as on the Node side.
async function doneChecksOf(dir) {
  const root = await gitRootOf(dir)
  if (!root) return { root, source: "", blocking: false, checks: [], sections: [] }
  const listed = await readDoneChecks(root)
  const group = (l) => ({ label: l, forms: [l] })
  if (listed) {
    return { root, source: DONE_LIST, blocking: true, checks: listed.checks.map(group),
      sections: listed.sections.map((s) => ({ globs: s.globs, checks: s.checks.map(group) })) }
  }
  const { sources, checks } = await inferDoneChecks(root)
  return { root, source: sources.join(", "), blocking: false, checks, sections: [] }
}
// The context block's one line on the done gate. "reminder", not "blocking": nothing blocks here.
// `judged` false (OpenCode 2, whose turns are never judged) claims no verdict at all. A list with
// a check in no place, defaults or sections, is off: the hand twin of `listsAny` in done-checks.mjs.
async function doneLine(dir, judged = true) {
  const { root, source, blocking, checks, sections } = await doneChecksOf(dir)
  if (!root) return null
  const names = checks.map((c) => c.label).join(", ")
  const how = (verdict) => (judged ? verdict : "not judged on this host")
  const any = checks.length > 0 || sections.some((s) => s.checks.length > 0)
  if (blocking) return any ? `Done gate: from ${source} — ${names || "none by default"} (${how("reminder")})${sectionsSaid(sections)}` : `Done gate: off — ${source} lists no checks`
  return checks.length ? `Done gate: inferred from ${source} — ${names} (${how("advisory")})` : "Done gate: no checks could be inferred"
}

// ---- The ownership decline reminder: the twin of js/hosts/ownership-gate.mjs `ownershipLine` ----
// In an application repo (a git root holding a build manifest) whose root AGENTS.md has no
// `## Ownership` section outside the Geneseed block, the developer's `Setup: declined <date>`
// line in `.geneseed/ownership.md` gets one context line, so the decline stays visible. Same
// manifests, section and decline patterns as the hook (and geneseed-guard.js, whose gate defers
// on that line): they are its own lines, kept by `node tests/twins.mjs --write`. `--no-ownership-gate` (`Ownership gate: off` in AGENT.md) prints nothing.
// ---- ownership shape twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js and
// geneseed-context.js carry everything down to the END marker verbatim (node tests/twins.mjs
// --write keeps it), and the one-line `WRITE_NAME_RE`, `safeStem` and `DECLINED_RE` below too.

// D5: the build manifests that make a git root an "application". Exact names, plus two families.
const MANIFESTS = new Set(['package.json', 'pom.xml', 'pyproject.toml', 'go.mod', 'Cargo.toml',
  'composer.json', 'Gemfile']);
const isManifest = (n) => MANIFESTS.has(n) || n.startsWith('build.gradle') || n.endsWith('.csproj');

// On a Bob project install the managed block holds the whole carrier, `#### Ownership` included —
// hence the strip (`withoutBlocks`) and the exact `##` heading match. `\r?`: a CRLF file's `$`
// sits after the `\r`.
const SECTION_RE = /^## Ownership[ \t]*\r?$/m;

// ---- ownership shape twin: END
// Whole-line markers: js/lib/managed-block.mjs BLOCK_RE_SOURCE, by value (a plugin imports nothing).
const OWN_BLOCK_RE = /^<!-- BEGIN GENESEED -->[ \t]*\r?\n[\s\S]*?^<!-- END GENESEED -->[ \t]*\r?$/gm
const DECLINED_RE = /^Setup:[ \t]*declined[ \t]+(\d{4}-\d{2}-\d{2})[ \t]*\r?$/m;
let ownershipGateOffOnce = null
function ownershipGateOff() {
  ownershipGateOffOnce ??= (async () => {
    const dir = await harnessDir()
    if (!dir) return false
    const text = await fs.readFile(path.join(dir, "AGENT.md"), "utf8")
    return /^Ownership gate:[ \t]*off[ \t]*\r?$/m.test(text)
  })().catch(() => false)
  return ownershipGateOffOnce
}
async function ownershipLine(dir) {
  const root = await gitRootOf(dir)
  if (!root || !(await fs.readdir(root)).some(isManifest)) return null
  const agents = await fs.readFile(path.join(root, "AGENTS.md"), "utf8").catch(() => "")
  if (SECTION_RE.test(agents.replace(OWN_BLOCK_RE, ""))) return null
  // The decline lives in the MAIN worktree (a fresh linked worktree per session must not lose it).
  const home = (await mainWorktreeOf(root)) ?? root
  const personal = await fs.readFile(path.join(home, ".geneseed", "ownership.md"), "utf8").catch(() => "")
  const since = DECLINED_RE.exec(personal.replace(/^\uFEFF/, ""))?.[1]
  return since ? `Ownership: setup declined since ${since} — not set up; say "set up ownership" to run it` : null
}

// ---- The runtime floor: the twin of js/hosts/hooks-context.mjs `runtimeFloorLine` ----
// One line when the git root's package.json is a JSON object with no `engines` field; the hook's
// shortcut comment names the manifests not read. No done-gate or ownership switch silences it.
const FLOOR_LINE = "Runtime floor: package.json declares no engines — name the supported runtime before you "
  + "add a dependency or a language feature."
async function runtimeFloorLine(dir) {
  const root = await gitRootOf(dir)
  if (!root) return null
  const pkg = await readJson(path.join(root, "package.json"))
  return pkg && typeof pkg === "object" && !Array.isArray(pkg) && pkg.engines === undefined ? FLOOR_LINE : null
}

function runsUnpiped(command, line) {
  return runForm(command, line) === 'run';
}

// `runForm` and `groupWhy` are js/hosts/hooks-done.mjs's too (F6): why an attempt did not count.
function runForm(command, line) {
  const cmd = String(command).replace(/[ \t]+/g, ' ');
  let seen = null;
  for (let i = cmd.indexOf(line); i !== -1; i = cmd.indexOf(line, i + 1)) {
    const next = cmd[i + line.length];
    if (next !== undefined && !/[\s;&|]/.test(next)) continue;
    const head = cmd.slice(0, i);
    // Not after `||`: `true || npm test` never runs the check.
    if (!/(^|&&|(?<!\|)\|(?!\|)|;|\n) ?$/.test(head.replace(/\|\| ?$/, '\u0000'))) continue;
    let quote = '', esc = false;
    for (const ch of head) {
      if (esc) esc = false;
      else if (ch === '\\' && quote !== "'") esc = true;
      else if (quote) { if (ch === quote) quote = ''; }
      else if (ch === '"' || ch === "'") quote = ch;
    }
    if (quote) continue;
    const rest = cmd.slice(i + line.length);
    let piped = false;
    for (let j = 0; j < rest.length; j += 1) {
      const two = rest.slice(j, j + 2);
      if (two === '&&' || two === '||' || rest[j] === ';' || rest[j] === '\n') break;
      if (rest[j] === '|') { piped = true; break; }
    }
    // MASKED when the line's exit status is not the check's: a `||` after it; behind `;` or a
    // newline, a command that always succeeds (`true`, `:`, `exit`, and `echo`/`printf`, as in
    // the common `npm test; echo "exit: $?"`, which exits 0 on a red suite); or a trailing lone
    // `&`, which backgrounds the check. A real next command is not a mask, and `&&` keeps the status.
    const masked = /\|\||[;\n] ?(?:true|:|exit(?: 0)?|(?:echo|printf)(?: [^;&|\n]*)?)(?= ?(?:$|[;&|\n]))|(?<!&)& ?$/.test(rest);
    if (!piped && !masked) return 'run';
    seen = piped ? 'piped' : seen || 'masked';
  }
  return seen;
}

function groupWhy(command, g, sameProject = () => false) {
  if (groupPasses(command, g, sameProject)) return 'run';
  const run = normalizeRun(command, sameProject);
  const why = g.forms.map((f) => runForm(run, normalizeRun(f, sameProject)));
  if (why.includes('run')) return 'skipped';
  return why.includes('piped') ? 'piped' : why.includes('masked') ? 'masked' : null;
}

// `normalizeRun` is js/hosts/hooks-done.mjs's, copied by `node tests/twins.mjs --write`.
function normalizeRun(command, sameProject) {
  const cmd = String(command).replace(/[ \t]+/g, ' ');
  return cmd.split(/(&&|\|\||[|;\n])/).map((seg, k) => {
    if (k % 2) return seg;
    const toks = seg.trim().match(/(?:"[^"]*"|'[^']*'|[^ "']|["'])+/g);
    if (!toks) return seg;
    const [tool] = toks;
    const test = tool === 'node' && toks.includes('--test');
    const out = [tool];
    let opts = true;
    for (let i = 1; i < toks.length; i += 1) {
      const t = toks[i];
      if (t === '--') opts = false;
      if (opts && tool === 'npm') {
        if (t === '--prefix' && i + 1 < toks.length && sameProject(toks[i + 1])) { i += 1; continue; }
        if (t.startsWith('--prefix=') && sameProject(t.slice(9))) continue;
      }
      if (tool === 'git' && out.length === 1 && t === '-C' && i + 1 < toks.length && sameProject(toks[i + 1])) { i += 1; continue; }
      if (opts && test) {
        if (/^--test-concurrency=\d+$/.test(t)) continue;
        if (t === '--test-concurrency' && /^\d+$/.test(toks[i + 1] ?? '')) { i += 1; continue; }
      }
      out.push(t);
    }
    if (out.length === toks.length) return seg;
    return `${seg.startsWith(' ') ? ' ' : ''}${out.join(' ')}${seg.endsWith(' ') ? ' ' : ''}`;
  }).join('');
}

// The twin of hooks-done.mjs's `groupPasses`: both sides normalized (`normalizeRun`), a form
// runs unpiped, and no flag in `refuse` skips the tests in the segment that ran it. Held equal
// by tests/plugins/context_done.test.mjs.
function groupPasses(command, g, sameProject = () => false) {
  const run = normalizeRun(command, sameProject)
  const forms = g.forms.map((f) => normalizeRun(f, sameProject))
  if (!forms.some((f) => runsUnpiped(run, f))) return false
  if (!g.refuse) return true
  return run.split(/&&|\|\||;|\n/).map((s) => s.trim())
    .some((s) => !s.includes("|") && !g.refuse.test(s)
      && forms.some((f) => s === f || s.startsWith(`${f} `)))
}

// The twin of hooks-done.mjs's `projectDir`, async and over a known list: the `dirs` (as
// `normalizeRun` hands them, quotes and all) that are the judged `root` ITSELF, by real path
// (case-blind on Windows); a sibling worktree or the main checkout is not. A Set, so the sync
// `normalizeRun` can ask it; a Git Bash `/c/...` path is not one. ONE DIFFERENCE FROM THE HOOK, in
// the closed direction: a relative dir resolves against the git root here (the transform sees no
// session cwd), against the session's cwd there, so `--prefix .` from a subfolder counts only in
// the hook. The caller's probe answers true, so every dir `normalizeRun` could ask is collected,
// a second `git -C` included.
async function projectDirs(dirs, root, cwd) {
  const key = (p) => (process.platform === "win32" ? p.toLowerCase() : p)
  const ok = new Set()
  let me
  try { me = key(await fs.realpath(root)) } catch { return ok }
  for (const dir of new Set(dirs)) {
    const bare = /^(["'])(.*)\1$/.exec(dir)?.[2] ?? dir
    if (!bare) continue
    try { if (key(await fs.realpath(path.resolve(cwd, bare))) === me) ok.add(dir) } catch { /* not one */ }
  }
  return ok
}

// An `apply_patch` call names its targets only in `patchText` markers. Copied from
// adapters/opencode/shared/text.js (tests/plugins/helper_parity.test.mjs holds the copies equal); `from` is
// the pre-move path of an `Update File` + `Move to`, `path` where the file lands.
function patchSections(patchText) {
  const out = []
  let current = null
  const flush = () => { if (current) out.push(current) }
  const lines = String(patchText).split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let m = /^\*\*\* (?:Add|Delete) File:\s*(.+)$/.exec(line)
    if (m) { flush(); current = { from: "", path: m[1].trim(), added: [] }; continue }
    m = /^\*\*\* Update File:\s*(.+)$/.exec(line)
    if (m) {
      flush()
      let from = "", p = m[1].trim()
      const mv = /^\*\*\* Move to:\s*(.+)$/.exec(lines[i + 1] || "")
      if (mv) { from = p; p = mv[1].trim(); i++ }
      current = { from, path: p, added: [] }
      continue
    }
    if (current && line.startsWith("+") && !line.startsWith("+++")) current.added.push(line.slice(1))
  }
  flush()
  return out
}

// The checks still owed, judged over the previous turn and the current one: a reminder lasts
// one turn, not the whole session. Our own injected messages (`geneseed-*` ids) open no turn.
// BACKGROUND RUNS: js/hosts/hooks-done.mjs holds a Claude Code `run_in_background` launch as
// pending until its notification says exit 0. Nothing here does. OpenCode 2's bash tool takes
// `background: true` ("Background commands return immediately", seen in the @opencode/cli 2.2.5
// binary, 2026-11), but V2 is not judged. Whether V1's bash tool has a background mode is
// UNVERIFIED (no V1 binary was inspected); if it has one, a launch would pass here, since only a
// numeric non-zero `metadata.exit` refuses a completed call.
// SECTIONS: `list` is an array of checks or `{ checks, sections }`, and an edit owes its section's
// checks, else the defaults, each after the last edit that owes it: the hand twin of `owedSince`
// and `missingOf` in js/hosts/hooks-done.mjs (tests/plugins/context_done.test.mjs runs both). A
// patch with several targets owes what each target owes; one with no derivable target, the defaults.
// REASONS (F6): `{ owed, why }`, `why` the label -> class map of the hand twin of `whyNotCounted`:
// the last attempt after the edit decides (`failed` on a numeric non-zero exit or an error,
// `piped`, `masked` or `skipped` by `groupWhy`); none there, an attempt before it is `stale`, else
// `never`. No background run is known here, so nothing is `pending`.
async function doneOwed(messages, list, root) {
  const { checks, sections } = Array.isArray(list) ? { checks: list, sections: [] } : list
  const asGroup = (c) => (typeof c === "string" ? { label: c, forms: [c] } : c)
  const defaults = checks.map(asGroup)
  const scoped = (sections || []).map((s) => ({ globs: s.globs, checks: s.checks.map(asGroup) }))
  const prompts = []
  messages.forEach((m, i) => {
    if (m?.info?.role === "user" && !String(m.info.id ?? "").startsWith("geneseed-")) prompts.push(i)
  })
  const from = prompts.length >= 2 ? prompts[prompts.length - 2] : 0
  const tools = []
  for (const m of messages.slice(from)) {
    for (const p of m?.parts ?? []) if (p?.type === "tool" && p.state) tools.push(p)
  }
  // The Node hook's `within()`: `..cache/x` is inside the root, `../x` is not.
  const inside = (fp) => {
    const rel = path.relative(root, path.resolve(root, fp))
    return !(rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel))
  }
  const at = new Map()
  tools.forEach((p, i) => {
    if (!DONE_EDIT_TOOLS.has(String(p.tool).toLowerCase()) || p.state.status === "error") return
    const input = p.state.input ?? {}
    const fp = input.filePath ?? input.file_path
    const targets = typeof fp === "string" && fp ? [fp]
      : typeof input.patchText === "string" ? patchSections(input.patchText).flatMap((s) => [s.from, s.path]).filter(Boolean)
      : []
    // No derivable target: counted — the reminder is fail-open, a missed one is the worse error.
    if (targets.length && !targets.some(inside)) return
    const mine = targets.filter(inside)
    const owes = mine.length && scoped.length
      ? mine.map((t) => sectionOf(scoped, path.relative(root, path.resolve(root, t)).split(path.sep).join("/"))?.checks ?? defaults)
      : [defaults]
    for (const l of owes) for (const g of l) at.set(g.label, { group: g, at: i })
  })
  const owed = new Map()
  for (const g of [...defaults, ...scoped.flatMap((s) => s.checks)]) {
    if (at.has(g.label) && !owed.has(g.label)) owed.set(g.label, at.get(g.label))
  }
  if (!owed.size) return { owed: [], why: new Map() }
  const runs = []
  tools.forEach((p, i) => {
    const command = DONE_SHELL_TOOLS.has(String(p.tool).toLowerCase()) && p.state.input?.command
    if (typeof command !== "string" || (p.state.status !== "completed" && p.state.status !== "error")) return
    const exit = p.state.metadata?.exit
    runs.push({ command, i, ok: p.state.status === "completed" && !(typeof exit === "number" && exit !== 0) })
  })
  // The dirs `normalizeRun` would ask about, resolved once off disk (it is sync, this reads async).
  const asked = []
  for (const c of [...runs.map((r) => r.command), ...[...owed.values()].flatMap((o) => o.group.forms)]) {
    normalizeRun(c, (d) => { asked.push(d); return true })
  }
  const ok = await projectDirs(asked, root, root)
  const same = (d) => ok.has(d)
  const passed = new Set()
  for (const { command, i, ok } of runs) {
    for (const [label, o] of owed) if (ok && i > o.at && groupPasses(command, o.group, same)) passed.add(label)
  }
  const missing = [...owed.keys()].filter((l) => !passed.has(l))
  const why = new Map()
  for (const label of missing) {
    const { group, at } = owed.get(label)
    let after = null, before = false
    for (const { command, i, ok } of runs) {
      const form = groupWhy(command, group, same)
      if (!form) continue
      if (i <= at) { before = true; continue }
      if (form !== "run") after = form
      else if (!ok) after = "failed"
    }
    why.set(label, after || (before ? "stale" : "never"))
  }
  return { owed: missing, why }
}

// The session-scope rule, once for both majors and both deliveries: a child/subagent session
// inherits its parent's context, and a geneseed-* session (learn distils, geneseed-wf:*
// children) must stay clean.
const isSkippedSession = (meta) =>
  Boolean(meta?.parentID ?? meta?.parentId) || String(meta?.title ?? "").startsWith("geneseed-")

// The rule as a per-sid cached filter over `getMeta(sid)` (each major's own session.get shape).
// Cached because the transform runs on EVERY request; a failed lookup is NOT cached, so the
// next request re-checks.
function sessionSkipper(getMeta) {
  const cache = new Map()
  return async (sid) => {
    if (!sid) return false
    const hit = cache.get(sid)
    if (hit !== undefined) return hit
    try {
      const skip = isSkippedSession(await getMeta(sid))
      cache.set(sid, skip)
      return skip
    } catch {
      return false
    }
  }
}

export const GeneseedContext = async (ctx) => {
  const { client } = ctx
  const done = new Set()
  const root = repoRoot(ctx)
  const blockCache = { text: null, at: 0 }
  // The done gate's per-turn latch (review 2026-12, C2): session id -> the id of the user prompt
  // whose turn already carried the reminder. One reminder per turn; a new prompt re-arms it.
  const doneSaid = new Map()
  const bypassed = ttlMemo(sovereignBypass)
  const doneChecks = ttlMemo(doneChecksOf)
  const modelPins = new Map()

  // Did a model request really run in this session? An assistant message in its transcript
  // is the evidence; an unreadable transcript is not, and the next idle asks again.
  async function sawModelRequest(sid) {
    try {
      const msgs = await client.session.messages({ path: { id: sid } })
      const list = Array.isArray(msgs) ? msgs : (msgs?.data ?? [])
      return list.some((m) => m?.info?.role === "assistant")
    } catch {
      return false
    }
  }

  // Visible delivery — post the block as a noReply session message. Used when
  // GENESEED_CONTEXT_VISIBLE forces it, and by the transform fallback below.
  async function injectVisible(sid) {
    if (!sid || done.has(sid)) return
    try {
      // Don't pollute the learn plugin's throwaway distil sessions, and don't
      // re-inject into native subagent child sessions (they inherit the parent's
      // context). The sid is only marked done AFTER the guards pass — marking it
      // earlier would permanently skip a session when a transient session.get
      // failure let it through the title check.
      let meta
      try {
        const info = await client.session.get({ path: { id: sid } })
        meta = info?.data ?? info
      } catch {}
      if (isSkippedSession(meta)) { log("skipped: child/subagent or geneseed-* session"); return }

      if (await alreadyInjected(client, sid)) { log("skipped: already injected (marker present)"); return }
      done.add(sid)

      const { block, src } = await resolveBlock(root)
      if (!block) { log(`no docs discovered in ${root}`); return }

      // Best-effort model line: read the session transcript, else $GENESEED_MODEL.
      let model = null
      try {
        const msgs = await client.session.messages({ path: { id: sid } })
        model = modelFromMessages(Array.isArray(msgs) ? msgs : (msgs?.data ?? []))
      } catch {}
      const text = withModel(block.text, model || envModelStr())

      await client.session.prompt({
        path: { id: sid },
        body: { noReply: true, parts: [{ type: "text", text }] },
      })
      const via = src.mode === "manifest" ? `manifest ${src.file}` : `auto-discovery [${root}]`
      log(`injected: ${block.injected} eager (${block.kb} KB), ${block.lazy} lazy listed — via ${via}`)
    } catch (err) {
      log(`error: ${err?.message ?? err}`)
    }
  }

  // Session-scope filter for the INVISIBLE delivery, the same rule as injectVisible's
  // guards — without it the transform prepends the full context block to every request of
  // every session in-process.
  const skipSession = sessionSkipper(async (sid) => {
    const info = await client.session.get({ path: { id: sid } })
    return info?.data ?? info
  })

  return {
    "tool.execute.before": async (input, output) => {
      await noteWeakened(root, input?.sessionID, input?.tool, output?.args)
      await noteTouch(root, input?.sessionID, input?.tool, output?.args)
    },

    event: async ({ event }) => {
      if (!event) return
      const sid =
        event.properties?.sessionID ?? event.payload?.sessionID ??
        event.properties?.info?.id ?? event.payload?.info?.id
      if (event.type === "session.deleted") { modelPins.delete(sid); RISK.delete(sid); RISK_SEEN.delete(sid); TOUCHED.delete(sid); SESSION_START.delete(sid); return }
      // Before the early returns below: an install with injection off still re-scores its risk.
      if (event.type === "session.created") noteSessionStart(sid, event.properties?.info ?? event.payload?.info)
      if (event.type === "session.idle" && !(await bypassed(root))) await noteRisk(root, sid)
      if (INJECT_OFF) return
      if (await bypassed(root)) return
      if (event.type === "session.created") {
        if (TRANSFORM && !fallbackVisible) return   // invisible delivery handles it
        await injectVisible(sid)
        return
      }
      // Transform fallback: the session went idle after a model request (its transcript
      // holds an assistant message) yet the experimental hook never fired in this
      // process — this build lacks it. Engage the visible delivery so context still
      // arrives, injecting into THIS session right away (one turn late) rather than
      // waiting for the next session. An idle with no request behind it proves nothing
      // about the hook and latches nothing.
      if (event.type === "session.idle" && TRANSFORM && !transformSeen && !fallbackVisible) {
        if (!(await sawModelRequest(sid)) || transformSeen) return
        fallbackVisible = true
        log("transform hook absent on this build — falling back to visible injection")
        await injectVisible(sid)
      }
    },

    // Survive compaction. The visible injection above is a conversation message, so
    // OpenCode summarises it away when a long session compacts (the AGENT.md rules
    // persist — they load via opencode.json `instructions`, not the conversation).
    // Re-push the eager docs into the compaction context so the project context
    // outlives the summary. Only needed when delivery is visible
    // (forced or fallback); the transform re-sends per request. Experimental
    // OpenCode hook; if it is absent in a build this key is simply never called.
    "experimental.session.compacting": async (_input, output) => {
      if (INJECT_OFF || (TRANSFORM && !fallbackVisible)) return
      if (await bypassed(root)) return
      try {
        const { block } = await resolveBlock(root)
        if (block && output && Array.isArray(output.context)) {
          output.context.push(block.text)
          log(`compaction: re-pushed ${block.injected} eager doc(s)`)
        }
      } catch (err) {
        log(`compaction error: ${err?.message ?? err}`)
      }
    },

    // Invisible delivery (the default). Prepend the context to each request's
    // outgoing message array — no persisted/visible session message, and it survives
    // compaction because it is re-sent every request. Experimental OpenCode hook;
    // never called on a build that lacks it — the session.idle fallback above
    // detects that and takes over with the visible delivery.
    "experimental.chat.messages.transform": async (_input, output) => {
      transformSeen = true                  // the hook exists on this build
      // …so a fallback latched before it first fired was a wrong guess: back to invisible.
      // A session that already got the visible block keeps it; the MARKER check below is
      // what stops a second one.
      fallbackVisible = false
      // One scope decision per request, shared by the done gate and the context block:
      // both end on an empty request, an excluded repo, or a skipped session.
      if (!output || !Array.isArray(output.messages) || !output.messages.length) return
      const sid = output.messages[0]?.info?.sessionID
      if (await bypassed(root) || await skipSession(sid)) return
      // The done gate's reminder: decided FIRST, and independent of the context block:
      // INJECT_OFF and the visible delivery leave it on, and no early return below can skip it.
      // Its own function, so its early returns end the reminder, never the context injection.
      // Both reminders are PUSHED — the last messages of the request — and the context block
      // alone is unshifted, so message 0 is the same on every request (see the done gate's
      // docblock for why).
      await (async () => {
        if (await doneGateOff()) return
        const { root: gitRoot, source, blocking, checks, sections } = await doneChecks(root)
        if (!checks.length && !sections.some((s) => s.checks.length)) return
        const { owed, why } = await doneOwed(output.messages, { checks, sections }, gitRoot)
        if (!owed.length) return
        const turn = output.messages.findLast((m) => m?.info?.role === "user" && !String(m.info.id ?? "").startsWith("geneseed-"))?.info?.id ?? null
        if (doneSaid.get(sid) === turn) return
        doneSaid.set(sid, turn)
        const stamp = Date.now()
        output.messages.push({
          info: { id: `geneseed-done-${stamp}`, role: "user", sessionID: sid, time: { created: stamp } },
          parts: [{ id: `geneseed-done-part-${stamp}`, type: "text", text:
            `Geneseed (Verify Before Asserting) — files were edited, and these checks ${blocking ? "from" : "(advisory) inferred from"} `
            + `${source} have not passed since the last edit: ${withReasons(owed, why)}. Run them in one call, unpiped: `
            + `\`${owed.join(" && ")}\`, before reporting the work done, or say plainly that they were not run and why. `
            + "This is the turn's one reminder." }],
        })
        log("transform: done-gate reminder injected")
      })().catch((err) => log(`done-gate error: ${err?.message ?? err}`))
      // Direct mode's re-score, owed since the last turn's end: no switch silences it but bypass.
      const risk = takeRisk(sid)
      if (risk) {
        const stamp = Date.now()
        output.messages.push({
          info: { id: `geneseed-risk-${stamp}`, role: "user", sessionID: sid, time: { created: stamp } },
          parts: [{ id: `geneseed-risk-part-${stamp}`, type: "text", text: risk }],
        })
        log("transform: risk reminder injected")
      }
      // The weakened-test reminder, on the same switch: it needs no checks, so not inside the above.
      const weakened = !(await doneGateOff()) && takeWeakened(sid)
      if (weakened) {
        const stamp = Date.now()
        output.messages.push({
          info: { id: `geneseed-weakened-${stamp}`, role: "user", sessionID: sid, time: { created: stamp } },
          parts: [{ id: `geneseed-weakened-part-${stamp}`, type: "text", text: weakened }],
        })
        log("transform: test-weakening reminder injected")
      }
      if (INJECT_OFF || !TRANSFORM || fallbackVisible) return
      try {
        // Already present this request? (idempotent across plugin copies / retries.)
        const present = output.messages.some((m) =>
          (m?.parts ?? []).some((p) => typeof p?.text === "string" && p.text.includes(MARKER)))
        if (present) return
        const cached = await cachedBlockText(root, blockCache)
        if (!cached) return
        // The model line is kept out of the cache and decided ONCE per session — the live
        // transcript of the session's first request, else $GENESEED_MODEL, else no line —
        // so no later request rewrites the block.
        const text = withModel(cached,
          pinnedModel(modelPins, sid, () => modelFromMessages(output.messages) || envModelStr()))
        const stamp = Date.now()
        output.messages.unshift({
          info: { id: `geneseed-context-${stamp}`, role: "user", sessionID: sid, time: { created: stamp } },
          parts: [{ id: `geneseed-context-part-${stamp}`, type: "text", text }],
        })
        log("transform: injected context invisibly")
      } catch (err) {
        log(`transform error: ${err?.message ?? err}`)
      }
    },
  }
}

// ---- OpenCode 2 ----------------------------------------------------------------
// `export default { id, server, setup }` serves V1 (>= 1.3.4) and V2 from one file — why, and
// each V1 hook's V2 counterpart: adapters/opencode/HOW-OPENCODE-LOADS.md.
//
// V2 has no `messages.transform`: `session.hook("context")` is its stable per-request
// equivalent (the outgoing system + messages, mutable), so the invisible delivery needs
// no fallback detection there. Messages are `LLM.Message` class instances, not V1's
// `{info, parts}`. A V2 hook that throws is a defect that fails the whole request,
// so every callback below swallows its own errors.

// Build a user message the request will accept: reuse the class of a message already in
// it (LLM.Message validates on construction), else a plain object of the same shape.
function v2UserMessage(messages, text) {
  const content = [{ type: "text", text }]
  const Ctor = messages.find((m) => m && m.constructor && m.constructor !== Object)?.constructor
  if (Ctor) { try { return new Ctor({ role: "user", content }) } catch {} }
  return { role: "user", content }
}
const v2HasMarker = (messages) => messages.some((m) =>
  (m?.content ?? []).some((p) => typeof p?.text === "string" && p.text.includes(MARKER)))
const v2Model = (ref) => (ref?.providerID && ref?.id ? `${ref.providerID}/${ref.id}` : null)

async function setupV2(ctx) {
  const root = repoRoot({ worktree: ctx?.location?.project?.directory, directory: ctx?.location?.directory })
  // `judged: false`: OpenCode 2 never judges a turn, so the done line claims no verdict.
  const blockCache = { text: null, at: 0, judged: false }
  const bypassed = ttlMemo(sovereignBypass)
  const doneChecks = ttlMemo(doneChecksOf)
  const modelPins = new Map()
  // Same scope rule as V1's skipSession. V2's info names the parent `parentID` only, so only
  // that and the title are passed on.
  const skipSession = sessionSkipper(async (sid) => {
    const info = await ctx.session.get({ sessionID: sid })
    return { parentID: info?.parentID, title: info?.title }
  })

  // The done gate is not judged on OpenCode 2 (see `doneOwed`): said once, where its log goes.
  // The listed gate only: an inferred one would log in every repo with a manifest.
  if (!(await doneGateOff()) && await doneChecks(root).then((d) => d.blocking && (d.checks.length || d.sections.some((s) => s.checks.length)), () => false)) {
    console.error(`[geneseed-context] done gate: ${DONE_LIST} found, but OpenCode 2 turns are not judged.`)
  }

  // The weakened-test reminder, which INJECT_OFF and visible delivery leave on, as on V1 —
  // and, as on V1, the LAST message of the request, so the context block stays message 0. A V2
  // callback that throws fails the agent step, so both swallow their errors. `noteTouch` records the
  // session's write before it runs, as on V1: direct mode's re-score judges those files only.
  await ctx.tool?.hook?.("execute.before", async (event) => {
    await noteWeakened(root, event?.sessionID, event?.tool, event?.input)
    await noteTouch(root, event?.sessionID, event?.tool, event?.input)
  })
  const remindWeakened = async (event) => {
    try {
      if (!Array.isArray(event?.messages) || await bypassed(root)) return
      if (await skipSession(event.sessionID)) return
      const risk = takeRisk(event.sessionID)
      if (risk) event.messages.push(v2UserMessage(event.messages, risk))
      if (await doneGateOff()) return
      const weakened = takeWeakened(event.sessionID)
      if (weakened) event.messages.push(v2UserMessage(event.messages, weakened))
    } catch (err) {
      log(`test-weakening error: ${err?.message ?? err}`)
    }
  }

  // The event stream, in both deliveries: the turn's end re-scores direct mode's risk (the reminder
  // rides the next request's `context` hook), and in visible delivery a new session gets the block.
  const controller = new AbortController()
  void (async () => {
    for await (const ev of ctx.event.subscribe({ signal: controller.signal })) {
      // The turn's end: direct mode's re-score, said on the next request (`remindWeakened`).
      if (ev?.type === "session.execution.succeeded") {
        const sid = ev.data?.sessionID ?? ev.properties?.sessionID
        if (!(await bypassed(root).catch(() => true))) await noteRisk(root, sid)
        continue
      }
      // The session's start, whatever the delivery (`noteSessionStart`). V2's `session.created`
      // shape is unverified past `sessionID`: without a `time.created` the start is this moment.
      if (ev?.type === "session.created") noteSessionStart(ev.data?.sessionID ?? ev.properties?.sessionID, ev.data?.info ?? ev.data)
      if (ev?.type !== "session.created" || !VISIBLE || INJECT_OFF) continue
      const d = ev.data ?? {}
      try {
        if (isSkippedSession({ parentID: d.parentID, title: d.title })) continue
        if (await bypassed(root)) continue
        const { block } = await resolveBlock(root, false)
        if (!block) continue
        await ctx.session.synthetic({
          sessionID: d.sessionID, text: withModel(block.text, v2Model(d.model) || envModelStr()),
          description: "Geneseed project context", resume: false,
        })
      } catch (err) {
        log(`visible injection error: ${err?.message ?? err}`)
      }
    }
  })().catch((err) => log(`event stream ended: ${err?.message ?? err}`))

  // One `context` hook either way: only `remindWeakened` in visible delivery.
  if (VISIBLE) await ctx.session.hook("context", remindWeakened)
  if (!VISIBLE) {
    await ctx.session.hook("context", async (event) => {
      await remindWeakened(event)
      if (INJECT_OFF) return
      try {
        if (await bypassed(root)) return
        if (!Array.isArray(event?.messages) || v2HasMarker(event.messages)) return
        if (await skipSession(event.sessionID)) return
        const cached = await cachedBlockText(root, blockCache)
        if (!cached) return
        const model = pinnedModel(modelPins, event.sessionID, () => v2Model(event.model) || envModelStr())
        event.messages.unshift(v2UserMessage(event.messages, withModel(cached, model)))
        log("context hook: injected context invisibly")
      } catch (err) {
        log(`context hook error: ${err?.message ?? err}`)
      }
    })
    return () => controller.abort()
  }

  // Visible delivery (GENESEED_CONTEXT_VISIBLE): one synthetic message when a session is
  // created, re-pushed into the compaction request so it outlives the summary.
  await ctx.session.hook("compaction", async (event) => {
    if (INJECT_OFF) return
    try {
      if (await bypassed(root)) return
      if (!Array.isArray(event?.messages) || await skipSession(event.sessionID)) return
      const { block } = await resolveBlock(root, false)
      if (block) event.messages.unshift(v2UserMessage(event.messages, block.text))
    } catch (err) {
      log(`compaction error: ${err?.message ?? err}`)
    }
  })
  return () => controller.abort()
}

export default { id: "geneseed-context", server: GeneseedContext, setup: setupV2 }
