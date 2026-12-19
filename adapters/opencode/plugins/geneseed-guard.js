// Geneseed — OpenCode runtime guard plugin.
//
// Enforces the safety Laws at the tool boundary (`tool.execute.before`), the same
// "enforce by injection, don't just instruct" stance as the context plugin:
//   - Sealed Secrets:  block writes to private-key / credential files, and any write whose
//     added content carries a credential-shaped string (`.env`-shaped targets exempt).
//   - External Gate:  block writes to a check listed in `.geneseed/protected-checks.txt`,
//     and to the done gate's own list `.geneseed/done-checks.txt`.
//   - Deletion Is Deliberate:  block catastrophic shell commands, and every command that would
//     really lose data, judged against the repository's state (`lossReason`, below).
//   - Commands Must Return:  block a recursive scan rooted at a whole filesystem (find /).
//   - Persist Insight (standing rules):  a write to user-rules.md or the rule draft needs the
//     HOST's own prompt (`permission.edit`; on V2 the `evaluate` hook too); with none, it is refused.
//     Memory is written freely (owner decision, 2026-11-08); the change report still sees it.
//   - Wiki (AGENT.md §8):  block mutations under a declared wiki's `protected`
//     folders — the user's knowledge base sets its own no-go zones in geneseed-wiki.jsonc.
//   - Ownership:  in an application repo whose root AGENTS.md has no `## Ownership` section,
//     refuse the session's first write once, so the agent proposes the setup first — unless
//     the developer's personal `.geneseed/ownership.md` holds `Setup: declined <date>`.
// High-confidence patterns only, so legitimate work is never caught. Borderline cases
// (.env edits) are WARNED, not blocked. Every block is recorded in the gate
// ledger (the install's `notebook/gates.jsonl`, `notebookHome`) under the hook's rule key (`law-1`, `rigor-5`,
// `law-4`, `ops-2`, `process-1`, `wiki`, `ownership`); every skill or subagent call, blocked or not, is
// counted in the install's `notebook/usage.jsonl` (`usageHome`) when that `notebook/` exists and
// `.usage-off` does not, and so is a V1 `/skill` command.
//
// GENESEED_GUARD=off    disable entirely.
// GENESEED_GUARD=warn   downgrade every block to a warning (log, but allow).
// GENESEED_GATE_TIMEOUT_S  seconds one gate may take (default 10). A gate that does not finish,
//                       or throws, judged nothing: a write or shell call is then refused (H2).
//
// Install: dropped into the plugins dir by `build --emit opencode[-global]` (the *.js
// glob), exactly like the context and learn plugins. A gate that fails refuses a write or shell call and lets a read run (H2, `unjudged`).
//
// No `permission.ask` hook (OpenCode verdict I-2). Upstream declares one in its plugin
// types but never triggers it: `Permission.ask` evaluates the rules and publishes the
// `permission.asked` bus event with no plugin hook in between. The loop/* exemption this
// plugin once hung there (downgrade the static `git commit*`/`git push*` ask to allow on a
// launched loop branch, the twin of js/hosts/hooks-git.mjs's `loopExempt`) therefore never ran,
// and is gone. Lost behaviour, stated plainly: an OpenCode loop's COMMIT gets the static ask
// every time — that fails safe, one prompt, never a silent allow. The `permission.asked`
// event + SDK reply route was not taken: it races the TUI's own prompt and is unverified from
// inside a plugin.
//
// The PUSH half is recovered differently (user decision, 2026-10-10): pushing a `loop/*`
// branch is not pushing `main`/`master`, so it is allowed STATICALLY rather than dynamically —
// js/hosts/settings-opencode.mjs's `LOOP_PUSH_ALLOW` wires an unconditional `permission.bash` allow for
// the loop engine's own refspec shapes (`git push [-u] <remote> HEAD:loop/*` and its
// `refs/heads/` spelling), ordered so a force push, a `+refspec`, or a `--delete`/bare-`:`
// push to `loop/*` still asks (`LAW_IV_BASH` comes after it, and `findLast` wins on the last
// match). This plugin has no part in that — it is a `permission.bash` key, read before any
// `tool.execute.before` hook runs — so there is nothing to change here for the push half; this
// comment only keeps this file's account in step. The commit still has no static equivalent:
// a commit's content cannot be named by a glob the way a push's target branch can, so the
// upgrade path there is still a session-level `permission` ruleset set by the loop launcher
// when it creates the loop session (`session.create` accepts one).

import { promises as fs, realpathSync, existsSync, readFileSync, readdirSync, readlinkSync, statSync, lstatSync, writeFileSync, appendFileSync, mkdirSync, unlinkSync } from "node:fs"
import { spawnSync } from "node:child_process"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import { homedir, tmpdir, userInfo } from "node:os"
import { createHash } from "node:crypto"

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))

// The helpers this plugin shares with its siblings are COPIES: their home is
// adapters/opencode/shared/. Edit one there, then `node tests/twins.mjs --write` copies it into
// this file and the others (the list of who carries what is that file's `PLUGIN_HELPERS`).
//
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

const MODE = (process.env.GENESEED_GUARD || "on").toLowerCase()
const OFF = ["off", "0", "false", "no"].includes(MODE)
const WARN_ONLY = MODE === "warn"

// The gate switches (`--no-deletion-gate` 2026-10-17, `--no-secrets-gate` 2026-10-18, user
// decisions). The build writes `Deletion gate: off` / `Secrets gate: off` into the install's
// AGENT.md only when that gate is off; this reads the carrier ONCE at load, from the same
// harness dir the context plugin resolves ($GENESEED_HARNESS, else <plugin dir>/.. for a global
// install, else <plugin dir>/../.. for a project one), so flipping a switch takes an OpenCode
// restart. Anything unreadable or unexpected reads as ARMED. Each stands down only its own check
// below (the real-loss check; the Sealed Secrets path block and content scan) — catastrophic
// commands, root scans and protected checks still block.
// Every dir the carrier may come from, in read order; the gate-config check protects AGENT.md in each.
const CARRIER_DIRS = [...(process.env.GENESEED_HARNESS ? [process.env.GENESEED_HARNESS] : []),
  path.resolve(PLUGIN_DIR, ".."), path.resolve(PLUGIN_DIR, "..", "..")]
function carrierText() {
  try {
    for (const d of CARRIER_DIRS) {
      try { return readFileSync(path.join(d, "AGENT.md"), "utf8") } catch { continue }
    }
  } catch { /* fall through: armed */ }
  return ""
}
const CARRIER_TEXT = carrierText()
const gateOff = (marker) => new RegExp(`^${marker}:[ \\t]*off[ \\t]*\\r?$`, "m").test(CARRIER_TEXT)
const DELETION_GATE_OFF = gateOff("Deletion gate")
const SECRETS_GATE_OFF = gateOff("Secrets gate")

// THE RELAY CEILING, the OpenCode half (js/hosts/hooks-relay.mjs is the original and says why).
// A Foreman task worker (a child session whose agent is `developer`) past the ceiling of the
// install's context window may only commit and hand off with `STATUS: RELAY`. Its context is the
// last assistant message's tokens as the host reports them (V1 `message.updated`, V2
// `session.step.ended`), tracked per session in `GeneseedGuard`: OpenCode has no transcript file
// to read. The window is the carrier's `Context window:` line, read once at load (a rebuild that
// changes it takes an OpenCode restart). The ceilings, the words and the commit test are twins.
const RELAY_CEILINGS = Object.freeze({ '200k': 120000, '250k': 150000, '1m': 300000 });
const RELAY_DEFAULT_WINDOW = '200k';
function relayReason({ context, ceiling }) {
  return `Relay ceiling: your context is ${Math.round(context / 1000)}k tokens, past ${ceiling / 1000}k, `
    + 'and every turn re-reads all of it. Hand off now: commit your work in progress in your own '
    + 'worktree (git add / git commit still run), then end with `STATUS: RELAY` and a handoff note '
    + '(the failing tests, what you tried, the next step). Do not run the checks first: the next '
    + 'worker owes them, and the parent re-runs them before any merge.';
}
// ---- relay segments twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js carries a copy
// (tests/twins.mjs). What the relay lets a worker run past its ceiling, and the segment classes
// the git gate shares with it; edit here, then `node tests/twins.mjs --write`.
// No newline, backtick, or `$(` substitution anywhere — these can smuggle a second command (or
// a shared-branch target) past every check below, so the command is refused before it is even
// split. `<`/`>` are refused too: a redirect can both hide a second effect and, as the review
// found, trail off the end of an otherwise-whitelisted push (`HEAD:main>/dev/null`). A single
// `&` — not doubled into `&&` — is refused too: a shell runs `a & b` as TWO commands just like
// `a && b`, and the review found it unparsed by the splitter below, which only recognised the
// doubled form. `(?<!&)&(?!&)` matches a lone `&` without also matching either half of `&&`.
const UNSAFE_CHARS_RE = /[\n`<>]|\$\(|(?<!&)&(?!&)/;

// The only three git shapes a loop's own automation ever needs: adding unquoted paths,
// committing via `-F`/`--file` (so the message text, which may contain anything, never has to
// be quoted on this command line at all — see `js/loop/cli.mjs`'s LOOP_COMMIT_MSG), and
// read-only inspection. The token class `[\w./:@^~=+,-]` excludes quotes, braces, `!`, `*`,
// `$` and `&` — a brace or glob expansion (`{a,b}`, `*`) is exactly how a shell can turn one
// whitelisted-looking token into several unknown ones, so no pattern's path/arg tokens may
// contain them. The SAME class is the `-F`/`--file` path, not the looser `[^\s'"]+` this once
// was: with that loose class, `git commit -F {m,--amend}` brace-expands to `git commit -F m
// --amend` and `git commit -F m*` glob-expands to whatever matches — either turns a commit of
// the loop's own message file into an amend of the last one. `ARG_RE` already accepts a drive
// letter (`C:/…`) via its `:`, so tightening it here costs nothing the loop's own writer uses.
const ARG_RE = '[\\w./:@^~=+,-]+';
const SEG_ADD_RE = new RegExp(`^git\\s+add(\\s+${ARG_RE})*$`);
const SEG_READONLY_RE = new RegExp(`^git\\s+(status|diff|log|rev-parse|show)(\\s+${ARG_RE})*$`);

// A Foreman worker's local commit or merge: `git commit`/`git merge` with no global option
// (`-C`, `-c`, `--git-dir`, `--work-tree` could aim it at another tree), its arguments plain
// `ARG_RE` tokens plus at most one quoted message (`-m`, `-am`, `--message`). Nothing else is
// quoted, so a quoted separator only splits the command into a segment that fails.
const SEG_LOCAL_RE = new RegExp(`^git\\s+(?:commit|merge)(?:\\s+${ARG_RE})*`
  + `(?:\\s+(?:-[a-zA-Z]*m|--message)\\s+(?:"[^"]*"|'[^']*'))?(?:\\s+${ARG_RE})*$`);
const SEG_CD_RE = new RegExp(`^cd\\s+(${ARG_RE})$`);

// What a shell can run inside an argument: PowerShell's `(...)`, `@(...)`, `$(...)`, `$var`,
// `{...}` blocks and backtick escapes; bash's `$(...)`, `${...}` and backticks. Refused anywhere,
// quoted or not, so a message can never carry a second command.
const SUBSHELL_CHARS_RE = /[()@${}`]/;

/**
 * What a worker past the relay ceiling may still run (`./hooks-relay.mjs`): the commit of its work
 * in progress, and nothing that grows the context further. The same segment classes the worktree
 * pass reads above, so the set is one the git gate already trusts: `git add`, a read-only look, a
 * `git commit` (`SEG_LOCAL_RE`, merge excluded), after at most one leading `cd <path>`. No unsafe or
 * subshell character, so `git commit -m x; npm test` cannot ride along. Whether the commit itself
 * passes Consent Before Push is still the rest of `gitDecide`'s call.
 */
function relayMayRun(command) {
  if (typeof command !== 'string' || UNSAFE_CHARS_RE.test(command) || SUBSHELL_CHARS_RE.test(command)) return false;
  const segments = command.split(/&&|\|\||[;|]/).map((x) => x.trim()).filter(Boolean);
  if (segments.length && SEG_CD_RE.test(segments[0])) segments.shift();
  return segments.length > 0 && segments.every((seg) => SEG_ADD_RE.test(seg) || SEG_READONLY_RE.test(seg)
    || (/^git\s+commit\b/.test(seg) && SEG_LOCAL_RE.test(seg)));
}
// ---- relay segments twin: END
const RELAY_WINDOW_LINE = (/^Context window:[ \t]*(\S+?)[ \t]*\r?$/m.exec(CARRIER_TEXT) || [])[1]
const RELAY_CEILING = RELAY_CEILINGS[Object.hasOwn(RELAY_CEILINGS, RELAY_WINDOW_LINE ?? "") ? RELAY_WINDOW_LINE : RELAY_DEFAULT_WINDOW]
// The context of an assistant message's tokens: input plus cache read and write, as
// geneseed-activity.js' `contextOf` reads them. Null when it says nothing yet.
const relayContextOf = (t) => {
  const n = (t?.input || 0) + (t?.cache?.read || 0) + (t?.cache?.write || 0)
  return n > 0 ? n : null
}
// `--no-ownership-gate` (ruling D25): the ownership first-write gate below stands down.
const OWNERSHIP_GATE_OFF = gateOff("Ownership gate")
// `--no-external-gate`: `protectedCheck`, `gateConfig` and `nativeAskFile` below all answer no, so the
// refusals and V2's `evaluate` ask stand down. The static `permission.edit` keys are host config: they stay.
const EXTERNAL_GATE_OFF = gateOff("External gate")
// `--no-context-gate`: the "context" gate below stands down (js/hosts/read-size.mjs). OpenCode has
// no shell note: its `activity` plugin reads no transcript, so the read half is all of it here.
const CONTEXT_GATE_OFF = gateOff("Context gate")
// A rule whose hook goes with its text (owner decision, 2026-11-08), read off the same carrier's
// `Active packs:` and `Excluded rules:` lines, the state the hook hosts get as `--no-rule-store` /
// `--no-root-scan` (`ruleOn`, js/hosts/settings-core.mjs). Twin of `doctrinesOfDir` / `excludedRulesOfDir`
// (js/hosts/installs.mjs), fail closed both ways: a missing or unreadable pack line is every pack, a
// malformed exclusion line excludes nothing. `PACKS` is js/build/source.mjs's PACK_ORDER.
const PACKS = ["craft", "rigor", "ops", "process", "comms"]
function ruleOff(pack, n) {
  const packs = /^Active packs:[ \t]*(.+?)[ \t]*$/m.exec(CARRIER_TEXT)?.[1]?.trim()
  const named = packs === "none" ? [] : packs?.split(",").map((s) => s.trim())
  if (named && named.every((p) => PACKS.includes(p)) && !named.includes(pack)) return true
  const ex = /^Excluded rules:[ \t]*(.+?)[ \t]*$/m.exec(CARRIER_TEXT)?.[1]?.split(",").map((s) => s.trim()) ?? []
  return ex.every((e) => /^[a-z]+[ \t]+\d+$/.test(e) && PACKS.includes(e.split(/[ \t]+/)[0]))
    && ex.some((e) => e.split(/[ \t]+/)[0] === pack && Number(e.split(/[ \t]+/)[1]) === n)
}
// Persist Insight off: `ruleTarget` answers no, so every rule-store refusal and V2's `evaluate` ask
// stand down; the change report still reports a rule-file change (`tool.execute.after` excuses none).
const RULE_STORE_OFF = ruleOff("process", 1)
// Commands Must Return off: the root-scan refusal stands down.
const ROOT_SCAN_OFF = ruleOff("ops", 2)

// OpenCode 1.x paints a plugin's stderr over its TUI input box (in red); its own log API
// writes to the log file instead. The V1 entry sets LOG_CLIENT; V2 and tests have no
// client and keep stderr, as does a refused log call, so no line is lost. Never throws:
// a log line must not break a tool call.
let LOG_CLIENT = null
function say(msg, level = "warn") {
  try {
    if (LOG_CLIENT?.app?.log) {
      Promise.resolve(LOG_CLIENT.app.log({ body: { service: "geneseed-guard", level, message: msg } })).catch(() => console.error(`[geneseed-guard] ${msg}`))
      return
    }
  } catch { /* fall through to stderr */ }
  console.error(`[geneseed-guard] ${msg}`)
}
const log = (msg) => say(msg)

// ---- the gate ledger ------------------------------------------------------------
// The twin of `ledger()` in js/hosts/hooks-gate.mjs: one JSON line per BLOCK into the install's
// `notebook/gates.jsonl` (`notebookHome`: `<cfg>/notebook` for a global install,
// `<repo>/notebook` for a project one), so `geneseed status`, `geneseed gates` and the console
// can count and list what the boundary actually caught on an OpenCode install too. The record is
// `gateRecord`'s (a twin of js/hosts/hooks-prims.mjs): the rule, the gate text id, a target that
// says only WHERE (a file path, or a command's head) masked and capped, the session — never the
// content. A warning is not recorded (nothing was refused) and neither is `GENESEED_GUARD=warn`.
// `notebook/` is never created here — an install without one (or a test importing this file)
// records nothing. Each loaded copy records its OWN refusals, with no stand-down: a global and a
// project copy judge a call each from its own carrier AGENT.md (gates, packs, excluded rules), so
// the copy that can record is not always the copy that refused. Rotated, never trimmed, past
// LEDGER_ROTATE_BYTES like the hook's: the file becomes `gates.1.jsonl`. Never throws, never decides.
const LEDGER_ROTATE_BYTES = 256 * 1024
// `detail` may be a function: the caller's record of the call is built here, inside the try, so a
// call shape it cannot read costs the record its fields, never the refusal.
async function ledger(rule, detail = {}) {
  // `geneseed doctor --probe` blocks on purpose; its blocks are not the user's (the twin of
  // the same line in js/hosts/hooks-gate.mjs). The record only — never the decision.
  if (process.env.GENESEED_GATE_PROBE) return
  try {
    let extra = {}
    try { extra = typeof detail === "function" ? detail() : detail } catch { /* the bare record */ }
    const bases = []
    if (process.env.GENESEED_HARNESS) bases.push(process.env.GENESEED_HARNESS)
    const own = notebookHome()
    if (own) bases.push(own)
    for (const base of bases) {
      const dir = path.join(base, "notebook")
      if (!(await isDir(dir))) continue
      const file = path.join(dir, "gates.jsonl")
      try {
        if ((await fs.stat(file)).size >= LEDGER_ROTATE_BYTES) await fs.rename(file, path.join(dir, "gates.1.jsonl"))
      } catch { /* no ledger yet, or another block rotated it first */ }
      await fs.appendFile(file, `${JSON.stringify(gateRecord({
        ts: new Date().toISOString(), verb: "guard", rule, cwd: process.cwd(), ...extra,
      }))}
`)
      return
    }
  } catch { /* the ledger never decides */ }
}

// The files the agent must not write (keys, credentials, git hooks) → BLOCK: `SECRET_FILES`, in the
// gate text twin block below, which js/hosts/hooks-prims.mjs holds and the hooks read too (S11).
// The env files a secret may live in, untracked → WARN, don't hard-block: `.env`, `.env.local`
// and `.env.<mode>.local`, the same names as js/hosts/hooks-rule.mjs's DOTENV_RE, case-folded for
// Windows. `.env.example` and `.env.production` are often committed, so their content is scanned
// (review 2026-12, S4).
const SECRET_WARN_RE = [/(^|[\\/])\.env(\.local|\.[^\\/]+\.local)?$/i]

// Law I's boundary half, scanning WRITE CONTENT for a credential-shaped string, not the target path
// (SECRET_FILES is the path pattern, file names only). Copied from js/hosts/hooks-prims.mjs by
// tests/twins.mjs. The env files SECRET_WARN_RE names are exempt, through the same path check the
// WARN tier uses.
// ---- secret pattern twin: BEGIN — the OpenCode guard, learn and activity plugins carry this
// block verbatim (tests/twins.mjs). The name is the guard's own: the guard's path list is `SECRET_FILES`.
const SECRET_CONTENT_RE =
  /\b(?:AKIA[0-9A-Z]{16}|gh[pous]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|hf_[A-Za-z0-9]{30,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[abprs]-[0-9A-Za-z-]{10,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{40,}|sk-(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|npm_[A-Za-z0-9]{36,}|[sr]k_(?:live|test)_[A-Za-z0-9]{24,}|glpat-[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*)|\bBearer [A-Za-z0-9._~+/-]{20,}=*|\bAccountKey=[A-Za-z0-9+/]{20,}=*|https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9_/-]{20,}|\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:(?!(?:pass(?:word)?|secret|changeme|x+)@)[^\s:/@$<>{}*]{3,}@/;
// ---- secret pattern twin: END

// One gate ledger record (`ledger` above): copied from js/hosts/hooks-prims.mjs by tests/twins.mjs,
// so this guard and the Claude-family hook write one record shape. Its docblock is there.
function gateRecord(e) {
  const rec = { ts: e.ts, verb: e.verb, rule: e.rule, cwd: e.cwd };
  if (typeof e.textId === 'string' && e.textId) rec.textId = e.textId;
  let target = '';
  if (e.kind === 'shell' && typeof e.value === 'string') {
    const toks = e.value.split(/\r?\n/)[0].trim().split(/\s+/);
    let i = 0;
    while (i < toks.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(toks[i])) i += 1;
    // A quoted program (`"C:/Program Files/…/git.exe"`) splits at its space: no head beats a wrong one.
    const prog = /^["']/.test(toks[i] || '') ? '' : String(toks[i] || '').split(/[\\/]/).pop();
    if (/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(prog)) {
      const words = [prog];
      for (const t of toks.slice(i + 1)) {
        if (!/^[a-z][a-z0-9._-]*$/.test(t) && !/^--?[A-Za-z][A-Za-z0-9-]*$/.test(t)) break;
        words.push(t);
      }
      target = words.join(' ');
    }
  } else if (e.kind === 'file' && typeof e.value === 'string' && e.value) {
    const base = typeof e.base === 'string' && e.base ? e.base : String(e.cwd || '');
    const abs = path.resolve(base, e.value);
    const rel = path.relative(base, abs);
    target = (rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : abs).replace(/\\/g, '/');
  }
  if (target) {
    target = target.replace(new RegExp(SECRET_CONTENT_RE.source, 'g'), '***');
    target = SECRET_CONTENT_RE.test(target) ? '' : target.slice(0, 120);
  }
  if (target) rec.target = target;
  if (typeof e.session === 'string' && e.session) rec.session = e.session.slice(0, 120);
  const why = Array.isArray(e.why) ? e.why.filter((w) => typeof w === 'string' && /^[a-z]{1,12}$/.test(w)).slice(0, 8) : [];
  if (why.length) rec.why = why;
  return rec;
}

// Catastrophic, effectively irreversible shell → BLOCK. Both Unix and Windows shells,
// since OpenCode runs natively on Windows and the agent may emit cmd / PowerShell.
// The catastrophic class itself is `catastrophic()` in the loss twin block below — one definition,
// shared with the hook (js/hosts/loss.mjs), judged in program position and run whatever the
// deletion gate's switch says. This raw text match is OpenCode's own stricter layer on top of it:
// it also blocks a command that only quotes one (a heredoc fed to `cat` included) and any
// `Remove-Item -Recurse -Force`, whatever its target.
const SHELL_BLOCK_RE = [
  // rm -rf /, ~, /*, ~/* — flags may be split (-r -f), long (--recursive), or end with
  // `--`; the lookahead insists one of them recurses. The target must be the root or
  // home itself (optionally globbed), so `rm -rf /tmp/x` and `rm -rf ./build` pass.
  /\brm\s+(?=(?:(?:-[a-zA-Z]+|--[a-z-]*)\s+)*?(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)\s)(?:(?:-[a-zA-Z]+|--[a-z-]*)\s+)+(?:\/|~\/?)\*?(\s|$)/,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,                         // fork bomb
  /\bmkfs\.\w+\s+\/dev\//,                                            // format a device
  /\bdd\b[^\n]*\bof=\/dev\/(sd|nvme|hd|disk)/,                        // dd over a raw disk
  /\bformat\s+[a-z]:/i,                                              // Windows: format a drive
  /\b(rmdir|rd)\b[^\n]*\/s\b[^\n]*\b[a-z]:[\\/]?(\s|"|$)/i,          // Windows: rd /s /q C:\
  /\bdel\b[^\n]*\/s\b[^\n]*\b[a-z]:[\\/]?(\s|"|$)/i,                 // Windows: del /s /q C:\
  /\bremove-item\b[^\n]*-recurse\b[^\n]*-force\b/i,                  // PowerShell rm -rf
  /\bremove-item\b[^\n]*-force\b[^\n]*-recurse\b/i,                  // (either flag order)
]
// Deletion Is Deliberate, calibrated to REAL loss — the twin of js/hosts/loss.mjs (the plugin is
// copied whole into an OpenCode install, so it cannot import it). The static `permission.bash`
// globs (js/hosts/settings-opencode.mjs `LAW_IV_BASH`) keep only what loses data in EVERY state
// (`reflog expire`, `gc --prune`); a glob cannot read a work tree, so everything that depends
// on state is decided here. `tool.execute.before` has no ask tier, so a real loss is BLOCKED —
// the Bob behaviour — and `GENESEED_GUARD=warn` downgrades it to a log line.
//
// The fs-only readers below are js/core/gitref.mjs's (gitRootOf, gitDirOf, gitCommonDirOf,
// currentBranch, protectedBranches, stashExists) and the block between the twin markers is
// js/hosts/loss.mjs, all verbatim: `node tests/twins.mjs --write` copies them, so edit the
// original. Their house style (semicolons, single quotes) is the original's.
function gitRootOf(cwd) {
  try {
    let dir = path.resolve(cwd);
    for (;;) {
      if (existsSync(path.join(dir, '.git'))) return dir;
      const up = path.dirname(dir);
      if (up === dir) return null;
      dir = up;
    }
  } catch {
    return null;
  }
}
function gitDirOf(root) {
  const dotgit = path.join(root, '.git');
  if (statSync(dotgit).isFile()) {
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotgit, 'utf8'));
    if (!m) throw new Error(`${dotgit} does not name a gitdir`);
    return path.resolve(root, m[1]);
  }
  return dotgit;
}
function gitCommonDirOf(root) {
  const gitdir = gitDirOf(root);
  try {
    return path.resolve(gitdir, readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim());
  } catch {
    return gitdir;
  }
}
function currentBranch(cwd) {
  try {
    const root = gitRootOf(cwd);
    if (!root) return null;
    const ref = /^ref:\s*refs\/heads\/(.+?)\s*$/m.exec(readFileSync(path.join(gitDirOf(root), 'HEAD'), 'utf8'));
    return ref ? ref[1] : null;
  } catch {
    return null;
  }
}
function protectedBranches(root) {
  const names = new Set(['main', 'master']);
  const remotes = path.join(gitCommonDirOf(root), 'refs', 'remotes');
  let dirs = [];
  try { dirs = readdirSync(remotes); } catch { /* no remotes */ }
  for (const r of dirs) {
    try {
      const m = /^ref:\s*refs\/remotes\/[^/]+\/(.+?)\s*$/m.exec(readFileSync(path.join(remotes, r, 'HEAD'), 'utf8'));
      if (m) names.add(m[1]);
    } catch { /* this remote has no HEAD symref */ }
  }
  return names;
}
function stashExists(root) {
  const common = gitCommonDirOf(root);
  if (existsSync(path.join(common, 'refs', 'stash'))) return true;
  try {
    return /^[0-9a-f]+ refs\/stash$/m.test(readFileSync(path.join(common, 'packed-refs'), 'utf8'));
  } catch {
    return false;
  }
}

// ---- loss twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js carries everything down to
// the END marker verbatim, with `export ` dropped (tests/plugins/guard.test.mjs diffs the two).

/**
 * The cheap prefilter: a command that matches neither alternative never reaches the parser or
 * a spawn. A git destructive VERB anywhere after `git` on the same line, or a removal program
 * as a word at a command boundary. Deliberately loose — the parse decides; this only has to be
 * a superset of what the parse acts on.
 *
 * The git half is LINEAR: it starts only at the input's start or a `\n` and tries the line's
 * first `git` alone, which matches whenever any later `git` would. `\bgit\b[^\n]*\b(?:…)` from
 * every `git` was quadratic: a 270 KB `git -C x …` took seconds, and a hook past its timeout
 * lets the call through. `(?<![\s\S])`, not `^`: under `m`, `^` also starts after `\r`.
 *
 * A `/` or `\` before the program counts as a boundary too: `/bin/rm`, `\rm` and
 * `C:\…\del.exe` are the same programs once `progOf` strips the path, and without it they never
 * reached the parse. `src/rm x` matching as well costs one parse, never a wrong ask.
 */
const LOSS_CANDIDATE_RE =
  /(?:(?<![\s\S])|\n)(?:(?!\bgit\b)[^\n])*\bgit\b[^\n]*\b(?:reset|clean|branch|checkout|switch|restore|stash|reflog|gc|push|update-ref)\b|(?:^|[\s;&|("'`/\\])(?:rm|rmdir|unlink|del|erase|remove-item|ri|rd|shred)(?:\.exe)?(?=[\s;&|)"'`]|$)|(?:^|\s)-delete(?=\s|$)/im;

class Unverified extends Error {}
const unverified = (why) => { throw new Unverified(why); };

const RM_PROGS = new Set(['rm', 'rmdir', 'unlink', 'del', 'erase', 'remove-item', 'ri', 'rd', 'shred']);
// cmd.exe's own removal verbs take `/s` `/q` switches, which are not paths.
const CMD_SWITCH_PROGS = new Set(['rmdir', 'del', 'erase', 'rd']);
const CD_PROGS = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl']);
// A wrapper runs the command after its own flags: `<short flags taking a value>|<short flags taking
// none>`. A flag in neither list (`env -S` runs a string, `env -C`/`sudo -D` change directory,
// `command -v` only looks up) is not guessed at — the segment asks if it names a removal.
const WRAPPERS = new Map([['sudo', 'ughpCUrtT|AbEHiknPSs'], ['doas', 'uC|ns'], ['command', '|p'],
  ['builtin', '|'], ['\\builtin', '|'], ['time', 'fo|pav'], ['nice', 'n|'], ['nohup', '|'],
  ['exec', 'a|cl'], ['env', 'u|i0v'], ['timeout', 'sk|v'], ['ionice', 'cn|t'], ['stdbuf', 'ioe|']]);
const WRAPPER_LONG = new Set(['--preserve-status', '--foreground', '--verbose', '--login', '--preserve-env',
  '--non-interactive', '--ignore-environment', '--null']);
// Shell grammar that may stand before the program word (`(cd x && rm y)`, `if …; then rm y; fi`).
const STRUCTURE = new Set(['(', '((', '{', '!', 'if', 'then', 'elif', 'else', 'do', 'while', 'until']);
// The only programs this reader does not parse that may still name a removal word and pass: their
// `rm`/`del` is their own subcommand (a package, a container), or they never run their arguments
// (a substitution in one is judged on its own). Any other program over a removal word asks.
const INERT = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'brew', 'docker', 'podman', 'echo', 'printf',
  'grep', 'egrep', 'fgrep', 'rg', 'findstr', 'select-string', 'which', 'where', 'type', 'man', 'get-command',
  'get-help']);
// Programs that run ANOTHER command from their arguments or stdin: what they would remove is
// not on this command line in a form the parse can read, so a removal word inside one asks.
const INDIRECT = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd',
  'eval', 'xargs', 'find', 'parallel', 'watch', 'invoke-expression', 'iex']);

const OPAQUE = '\u0000';
const GIT_TIMEOUT_MS = 5000;
// How many times a verdict read the repository (a `git` run, the checked-out branch). `lossReason`
// compares it around a segment: after a segment that changes that state, a verdict that read it
// was read too early (review 2026-12, S5).
let STATE_READS = 0;
/** `currentBranch`, counted as a state read. */
const headOf = (dir) => { STATE_READS += 1; return currentBranch(dir); };
// The git verbs that change the state a later segment is judged on: the checked-out branch and tree.
const STATE_MOVERS = new Set(['checkout', 'switch', 'worktree']);

/**
 * `git -C <dir> …` — THE spawn. Returns `{ status, stdout, stderr }`; throws `Unverified` when
 * git could not run to completion (missing, timed out, output too large), so the caller asks.
 */
function git(dir, args) {
  STATE_READS += 1;
  /** @type {Record<string, string | undefined>} */
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  delete env.GIT_DIR; delete env.GIT_WORK_TREE; delete env.GIT_INDEX_FILE;
  const r = spawnSync('git', ['-C', dir, '-c', 'core.fsmonitor=false', ...args], {
    encoding: 'utf8', shell: false, windowsHide: true, timeout: GIT_TIMEOUT_MS,
    maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], env,
  });
  if (r.error || r.status === null) {
    unverified(`git ${args[0]} did not finish (${r.error ? /** @type {any} */ (r.error).code || r.error.message : 'killed'})`);
  }
  return r;
}

const firstLine = (s) => String(s || '').trim().split(/\r?\n/)[0] || 'no output';

/** A raw token with its quotes removed, or `OPAQUE`-marked when the shell would rewrite it. */
function word(raw) {
  const opaque = /[`$]|^~|[{}]/.test(raw);
  const s = raw.replace(/"([^"]*)"?|'([^']*)'?/g, (_, a, b) => a ?? b ?? '');
  return opaque ? `${OPAQUE}${s}` : s;
}

/** The segment's words, redirections dropped (`2>/dev/null`, `> out.log`) — they are not operands. */
function words(rawTokens) {
  const out = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const t = rawTokens[i];
    if (/^(?:\d*|&)(?:>>?|<)&?$/.test(t)) { i += 1; continue; }   // a bare operator: drop its target too
    if (/^(?:\d*|&)(?:>>?|<)/.test(t)) continue;
    out.push(word(t));
  }
  return out;
}

/** `p` resolved against `dir`. On Windows a Git Bash `/c/…` path maps to `C:/…`; any other POSIX root cannot. */
function resolveIn(dir, p) {
  if (p.includes(OPAQUE)) unverified(`\`${p.replace(OPAQUE, '')}\` expands in the shell`);
  let q = p;
  if (process.platform === 'win32') {
    const m = /^\/([a-zA-Z])(\/.*)?$/.exec(q);
    if (m) q = `${m[1]}:${m[2] || '/'}`;
    else if (/^\/(?!\/)/.test(q)) unverified(`${p} is a POSIX path this host cannot map`);
  }
  if (!dir && !path.isAbsolute(q)) unverified('the working directory is unknown after a `cd` the gate cannot follow');
  return path.resolve(dir || '', q);
}

function repoRoot(dir) {
  if (!dir) unverified('the working directory is unknown after a `cd` the gate cannot follow');
  return gitRootOf(dir) || unverified(`${dir} is not inside a git repository`);
}

/** Ask if `git status` shows a tracked change (staged or not) under `paths` (all when empty). */
function dirty(dir, paths, act) {
  for (const p of paths) if (p.includes(OPAQUE)) unverified(`\`${p.replace(OPAQUE, '')}\` expands in the shell`);
  repoRoot(dir);
  const r = git(dir, ['status', '--porcelain', '-z', '--untracked-files=no', '--', ...paths]);
  if (r.status !== 0) unverified(`git status failed: ${firstLine(r.stderr)}`);
  const first = r.stdout.split('\0').find(Boolean);
  return first ? `${act} would discard uncommitted changes (${first.slice(3)})` : null;
}

const isCluster = (a) => /^-[a-zA-Z]+$/.test(a);
const hasShort = (a, c) => isCluster(a) && a.includes(c);

/** `git push` — asks only when a protected branch would be force-pushed or deleted. */
function pushAct(rest, dir) {
  let force = false; let del = false; let all = false; let mirror = false; let prune = false;
  const pos = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--') { pos.push(...rest.slice(i + 1)); break; }
    if (['-o', '--push-option', '--repo', '--receive-pack', '--exec'].includes(a)) { i += 1; continue; }
    if (a.startsWith('--')) {
      if (/^--force(?:-with-lease)?(?:=|$)/.test(a)) force = true;
      else if (a === '--delete') del = true;
      else if (a === '--all' || a === '--branches') all = true;
      else if (a === '--mirror') mirror = true;
      else if (a === '--prune') prune = true;
      continue;
    }
    if (isCluster(a)) { if (a.includes('f')) force = true; if (a.includes('d')) del = true; continue; }
    pos.push(a);
  }
  const specs = pos.slice(1);
  const forcedSpec = (s) => force || del || s.startsWith('+') || s.startsWith(':');
  if (!force && !del && !mirror && !prune && !specs.some(forcedSpec)) return null;
  if (mirror) return '`git push --mirror` force-pushes and deletes every remote branch to match this repository';
  if (prune) return '`git push --prune` deletes every remote branch with no local counterpart';
  if (all && force) return 'a forced `git push --all` force-pushes every branch, protected ones included';
  const root = repoRoot(dir);
  const protectedSet = protectedBranches(root);
  const verb = del ? 'delete' : 'force-push';
  let targets;
  if (specs.length) {
    targets = [];
    for (const spec of specs) {
      if (spec.includes(OPAQUE)) unverified(`the refspec \`${spec.replace(OPAQUE, '')}\` expands in the shell`);
      if (!forcedSpec(spec)) continue;
      const s = spec.replace(/^\+/, '');
      const colon = s.indexOf(':');
      if (!del && colon === 0) {
        const dst = s.slice(1).replace(/^refs\/heads\//, '');
        if (protectedSet.has(dst)) return `\`git push ${spec}\` would delete the protected branch ${dst}`;
        continue;
      }
      targets.push(del || colon < 0 ? s : s.slice(colon + 1));
    }
  } else {
    targets = defaultPushTargets(dir);
  }
  for (let t of targets) {
    if (t === 'HEAD' || t === '@') t = headOf(dir) || unverified('HEAD is detached, so the pushed branch is unknown');
    t = t.replace(/^refs\/heads\//, '');
    if (t.startsWith('refs/')) continue;   // a tag or another namespace, not a branch
    if (/[*?]/.test(t)) unverified(`the refspec target \`${t}\` is a pattern`);
    if (protectedSet.has(t)) return `\`git push\` would ${verb} the protected branch ${t}`;
  }
  return null;
}

/**
 * What a refspec-less forced push targets: the current branch (`simple`/`current`) and its
 * upstream (`upstream`). `matching` pushes every branch and a `remote.*.push` rewrites the
 * target — neither is something this read can bound, so both ask.
 */
function defaultPushTargets(dir) {
  const cur = headOf(dir) || unverified('HEAD is detached, so the pushed branch is unknown');
  const esc = cur.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const r = git(dir, ['config', '--get-regexp', `^(push\\.default|remote\\..*\\.push|branch\\.${esc}\\.merge)$`]);
  if (r.status !== 0 && r.status !== 1) unverified(`git config failed: ${firstLine(r.stderr)}`);
  const targets = [cur];
  for (const line of r.stdout.split(/\r?\n/).filter(Boolean)) {
    const [key, value = ''] = line.split(/\s+/, 2);
    if (/^remote\..*\.push$/i.test(key)) unverified(`${key} rewrites what a bare push targets`);
    if (/^push\.default$/i.test(key) && value === 'matching') unverified('push.default=matching pushes every branch');
    if (/\.merge$/i.test(key)) targets.push(value);
  }
  return targets;
}

/**
 * The checked-out branch when it is protected, null when HEAD is detached or unreadable, and
 * undefined when it is a known unprotected branch — read off disk, so a feature branch passes the
 * protected-branch-only forms below without running git (user ruling, 2026-10-17).
 */
function protectedHead(dir) {
  const cur = headOf(dir);
  return cur && !protectedBranches(repoRoot(dir)).has(cur) ? undefined : cur;
}

/** `lost` on the protected branch `cur`; an unknown HEAD cannot be cleared as unprotected, so it asks. */
function onProtected(cur, lost) {
  if (!lost) return null;
  if (!cur) unverified('HEAD is detached or unreadable, so the gate cannot tell whether a protected branch is checked out');
  return `${lost} on the protected branch ${cur}`;
}

/**
 * `branch -f`, `checkout -B`, `switch -C` moving `name` to `start` (HEAD when absent): stops when
 * `name` is protected and its old tip holds a commit neither `start` nor any remote ref reaches.
 * A branch that does not exist yet is created, which loses nothing.
 */
function forceMove(dir, name, start, act) {
  if (name === undefined) return null;   // git refuses the command on its own
  if (name.includes(OPAQUE)) unverified(`the branch name \`${name.replace(OPAQUE, '')}\` expands in the shell`);
  if (!protectedBranches(repoRoot(dir)).has(name)) return null;
  const tip = git(dir, ['rev-parse', '-q', '--verify', `refs/heads/${name}`]);
  if (tip.status === 1) return null;
  if (tip.status !== 0) unverified(`cannot read the branch ${name}: ${firstLine(tip.stderr)}`);
  const to = start ?? 'HEAD';
  if (to.includes(OPAQUE)) unverified(`the start point \`${to.replace(OPAQUE, '')}\` expands in the shell`);
  const r = git(dir, ['rev-list', '-n1', `refs/heads/${name}`, '--not', to, '--remotes']);
  if (r.status !== 0) unverified(`cannot compare ${name} with ${to}: ${firstLine(r.stderr)}`);
  return r.stdout.trim() ? `${act} ${name} would strand commits no remote and not ${to} holds` : null;
}

/**
 * `git checkout` with no `--` and no force: `-B <protected>` force-moves it; otherwise, on a
 * protected branch, positionals naming files (the first one is not a commit, or follows one)
 * discard their changes. A lone commit-ish is a branch switch, which refuses to overwrite work.
 */
function checkoutAct(rest, dir) {
  const pos = [];
  let reset;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '-b' || a === '--orphan') return null;   // a new branch: additive
    if (a === '-B') { reset = rest[i + 1]; i += 1; continue; }
    if (a.startsWith('--pathspec-from-file')) unverified('checkout reads its paths from a file');
    if (!a.startsWith('-')) pos.push(a);
  }
  if (reset !== undefined) return forceMove(dir, reset, pos[0], '`git checkout -B`');
  if (!pos.length) return null;
  const cur = protectedHead(dir);
  if (cur === undefined) return null;
  let paths = pos;
  if (!pos[0].includes(OPAQUE) && git(dir, ['rev-parse', '-q', '--verify', `${pos[0]}^{commit}`]).status === 0) {
    if (pos.length === 1) return null;
    paths = pos.slice(1);
  }
  return onProtected(cur, dirty(dir, paths, '`git checkout <paths>`'));
}

/**
 * `git branch -m|-M|-c|-C [<old>] <new>` (no `<old>`: the checked-out branch). A move takes the
 * protected name away, which deletes that branch under its name; a forced move or copy onto a
 * protected branch is a force-move of it to `<old>`. An unforced one refuses an existing target.
 */
function renameAct(dir, names, move, forced) {
  if (!names.length) return null;   // git refuses the command on its own
  const [src, dst] = names.length === 1 ? [headOf(dir), names[0]] : names;
  const protectedSet = protectedBranches(repoRoot(dir));
  for (const n of [src, dst]) {
    if (n && n.includes(OPAQUE)) unverified(`the branch name \`${n.replace(OPAQUE, '')}\` expands in the shell`);
  }
  if (move && !src) unverified('HEAD is detached or unreadable, so the renamed branch is unknown');
  if (move && protectedSet.has(src)) return `\`git branch -m ${src}\` deletes the protected branch ${src}`;
  return forced ? forceMove(dir, dst, src || 'HEAD', `\`git branch -${move ? 'M' : 'C'}\``) : null;
}

/**
 * `git update-ref` writes a ref directly, so on `refs/heads/<protected>` it is `branch -D` (`-d`)
 * or `branch -f` (a new value), read the same way. `--stdin` names its refs where the gate cannot
 * read them. Any other ref (a tag, a remote-tracking ref) is not a branch Law IV guards.
 */
function updateRefAct(rest, dir) {
  const pos = [];
  let del = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--stdin') unverified('`git update-ref --stdin` reads the refs it writes from stdin');
    if (a === '-d') { del = true; continue; }
    if (a === '-m') { i += 1; continue; }
    if (a === '--') continue;
    if (!a.startsWith('-')) pos.push(a);
  }
  const ref = pos[0];
  if (ref === undefined) return null;
  if (ref.includes(OPAQUE)) unverified(`the ref \`${ref.replace(OPAQUE, '')}\` expands in the shell`);
  const name = ref === 'HEAD' ? headOf(dir) : ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null;
  if (ref === 'HEAD' && !name) return null;   // a detached HEAD moves no branch
  if (!name) return null;
  const guarded = protectedBranches(repoRoot(dir)).has(name);
  if (del && guarded) return `\`git update-ref -d ${ref}\` deletes the protected branch ${name}`;
  // Any other branch is read as `branch -D` reads it; `-d HEAD` deletes the branch HEAD is on.
  if (del) return strands(dir, name, [], `\`git update-ref -d ${ref}\` deletes`, ref !== 'HEAD');
  if (!guarded || pos[1] === undefined) return null;   // git refuses a missing value on its own
  return forceMove(dir, name, pos[1], '`git update-ref`');
}

/**
 * `branch -D`'s test for one more act (review 2026-12, S5: `update-ref -d`, `branch -f`): does
 * `name`'s tip hold a commit that no remote ref, no `keep` start point and (when `head`) no HEAD
 * reaches? A branch that does not exist loses nothing.
 */
function strands(dir, name, keep, act, head = true) {
  if (name === undefined) return null;   // git refuses the command on its own
  for (const n of [name, ...keep]) {
    if (n.includes(OPAQUE)) unverified(`\`${n.replace(OPAQUE, '')}\` expands in the shell`);
  }
  repoRoot(dir);
  const tip = git(dir, ['rev-parse', '-q', '--verify', `refs/heads/${name}`]);
  if (tip.status === 1) return null;
  if (tip.status !== 0) unverified(`cannot read the branch ${name}: ${firstLine(tip.stderr)}`);
  const r = git(dir, ['rev-list', '-n1', `refs/heads/${name}`, '--not', ...keep, '--remotes', ...(head ? ['HEAD'] : [])]);
  if (r.status !== 0) unverified(`cannot read the branch ${name}: ${firstLine(r.stderr)}`);
  return r.stdout.trim() ? `${act} commits of ${name} that no remote${head ? ' and no HEAD' : ''} holds` : null;
}

/** `git branch` — a forced delete asks for a protected branch or one whose commits live nowhere else. */
function branchAct(rest, dir) {
  const opts = rest.filter((a) => a.startsWith('-'));
  const del = opts.some((a) => a === '--delete' || a === '-D' || hasShort(a, 'd') || hasShort(a, 'D'));
  const force = opts.some((a) => a === '--force' || a === '-D' || hasShort(a, 'f') || hasShort(a, 'D'));
  const names = rest.filter((a) => !a.startsWith('-'));
  const move = opts.some((a) => a === '--move' || hasShort(a, 'm') || hasShort(a, 'M'));
  const copy = opts.some((a) => a === '--copy' || hasShort(a, 'c') || hasShort(a, 'C'));
  if (!del && (move || copy)) return renameAct(dir, names, move,
    force || opts.some((a) => hasShort(a, 'M') || hasShort(a, 'C')));
  if (!force) return null;   // an un-forced delete refuses an unmerged branch on its own
  if (!del) {
    return forceMove(dir, names[0], names[1], '`git branch -f`')
      || strands(dir, names[0], [names[1] ?? 'HEAD'], `\`git branch -f ${names[0]}\` strands`);
  }
  if (opts.some((a) => a === '-r' || a === '--remotes')) return null;   // a remote-tracking ref; `fetch` restores it
  const root = repoRoot(dir);
  const protectedSet = protectedBranches(root);
  for (const n of names) {
    if (n.includes(OPAQUE)) unverified(`the branch name \`${n.replace(OPAQUE, '')}\` expands in the shell`);
    if (protectedSet.has(n)) return `\`git branch -D ${n}\` deletes the protected branch ${n}`;
    // Empty output: every commit of `n` is reachable from a remote ref or from HEAD.
    const r = git(dir, ['rev-list', '-n1', `refs/heads/${n}`, '--not', '--remotes', 'HEAD']);
    if (r.status !== 0) unverified(`cannot read the branch ${n}: ${firstLine(r.stderr)}`);
    if (r.stdout.trim()) return `\`git branch -D ${n}\` deletes commits no remote and no HEAD holds`;
  }
  return null;
}

/**
 * `git reset --hard [<target>]` — asks only when it would abandon COMMITS: one HEAD reaches that
 * neither `<target>` nor any remote ref does. The uncommitted work it discards passes: what is in
 * progress may break, what exists must be protected (user decision, 2026-10-18). No target is
 * HEAD itself, which abandons nothing.
 */
function resetHardAct(rest, dir) {
  const dd = rest.indexOf('--');
  const target = (dd < 0 ? rest : rest.slice(0, dd)).find((a) => !a.startsWith('-'));
  if (target === undefined) return null;
  if (target.includes(OPAQUE)) unverified(`the target \`${target.replace(OPAQUE, '')}\` expands in the shell`);
  repoRoot(dir);
  const t = git(dir, ['rev-parse', '-q', '--verify', `${target}^{commit}`]);
  if (t.status !== 0) unverified(`cannot resolve ${target} to a commit`);
  const r = git(dir, ['rev-list', '-n1', 'HEAD', '--not', t.stdout.trim(), '--remotes']);
  if (r.status !== 0) unverified(`cannot compare HEAD with ${target}: ${firstLine(r.stderr)}`);
  return r.stdout.trim() ? `\`git reset --hard ${target}\` would abandon commits no remote and not ${target} holds` : null;
}

/** `git clean` — forced, it asks when `git clean -n` with the same selection lists anything. */
function cleanAct(rest, dir) {
  const forced = rest.some((a) => a === '--force' || hasShort(a, 'f'));
  if (!forced) return null;
  const dry = [];
  for (const a of rest) {
    if (a.includes(OPAQUE)) unverified(`\`${a.replace(OPAQUE, '')}\` expands in the shell`);
    if (a === '--force' || a === '--interactive') continue;
    if (isCluster(a)) {
      const kept = a.replace(/[fin]/g, '');
      if (kept !== '-') dry.push(kept);
      continue;
    }
    dry.push(a);
  }
  repoRoot(dir);
  const r = git(dir, ['clean', '-n', ...dry]);
  if (r.status !== 0) unverified(`git clean -n failed: ${firstLine(r.stderr)}`);
  const first = firstLine(r.stdout);
  return r.stdout.trim() ? `\`git clean\` would delete untracked files (${first.replace(/^Would remove /, '')})` : null;
}

/** The verb of a `git …` segment, past its global options (`gitAct` reads them the same way). */
function gitVerbOf(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-C' || a === '-c' || a === '--git-dir' || a === '--work-tree') { i += 1; continue; }
    if (!a.startsWith('-')) return a;
  }
  return undefined;
}

/** One `git …` segment: the verdict for its verb, or null. */
function gitAct(args, dir, always) {
  let d = dir;
  let i = 0;
  let redirected = false;
  for (; i < args.length; i++) {
    const a = args[i];
    // A `-C` the gate cannot resolve leaves the directory unknown; only a destructive verb asks for it.
    if (a === '-C') { try { d = resolveIn(d, args[i + 1] ?? OPAQUE); } catch { d = null; } i += 1; continue; }
    if (a === '-c') { i += 1; continue; }
    if (/^--(?:git-dir|work-tree)(?:=|$)/.test(a)) { redirected = true; if (!a.includes('=')) i += 1; continue; }
    if (a.startsWith('-')) continue;
    break;
  }
  const verb = args[i];
  const rest = args.slice(i + 1);
  const act = () => {
    switch (verb) {
      case 'reset':
        return rest.includes('--hard') ? resetHardAct(rest, d) : null;
      case 'checkout': {
        const forced = rest.some((a) => a === '--force' || hasShort(a, 'f')) && dirty(d, [], '`git checkout --force`');
        if (forced) return forced;
        const dd = rest.indexOf('--');
        if (dd < 0) return checkoutAct(rest, d);
        const paths = rest.slice(dd + 1);
        return paths.length ? dirty(d, paths, '`git checkout --`') : null;
      }
      case 'switch': {
        const c = rest.findIndex((a) => a === '-C' || a === '--force-create');
        const pos = c < 0 ? [] : rest.slice(c + 1).filter((a) => !a.startsWith('-'));
        return (c >= 0 && forceMove(d, pos[0], pos[1], '`git switch -C`'))
          || (rest.some((a) => a === '--force' || a === '--discard-changes' || hasShort(a, 'f'))
            ? dirty(d, [], '`git switch --discard-changes`') : null);
      }
      case 'rm': {
        // Only a forced removal discards changes: git refuses a modified file without -f, and
        // `--cached` or `-n` keep the file. Protected branch only (user ruling, 2026-10-17).
        if (!rest.some((a) => a === '--force' || hasShort(a, 'f'))) return null;
        if (rest.some((a) => a === '--cached' || a === '--dry-run' || hasShort(a, 'n'))) return null;
        if (rest.some((a) => a.startsWith('--pathspec-from-file'))) unverified('git rm reads its paths from a file');
        const paths = rest.filter((a) => !a.startsWith('-'));
        const cur = paths.length ? protectedHead(d) : undefined;
        return cur === undefined ? null : onProtected(cur, dirty(d, paths, '`git rm -f`'));
      }
      case 'restore': {
        const staged = rest.some((a) => a === '--staged' || hasShort(a, 'S'));
        const worktree = rest.some((a) => a === '--worktree' || hasShort(a, 'W'));
        if (staged && !worktree) return null;   // unstaging only: the change stays in the tree
        if (rest.some((a) => a.startsWith('--pathspec-from-file'))) unverified('restore reads its paths from a file');
        const paths = [];
        for (let j = 0; j < rest.length; j++) {
          const a = rest[j];
          if (a === '-s' || a === '--source') { j += 1; continue; }
          if (a === '--') continue;
          if (!a.startsWith('-')) paths.push(a);
        }
        return paths.length ? dirty(d, paths, '`git restore`') : null;
      }
      case 'clean':
        return cleanAct(rest, d);
      case 'stash': {
        const sub = rest.find((a) => !a.startsWith('-'));
        if (sub !== 'drop' && sub !== 'clear') return null;
        return stashExists(repoRoot(d)) ? `\`git stash ${sub}\` deletes stashed work` : null;
      }
      case 'reflog':
        return always && rest.includes('expire') ? '`git reflog expire` deletes the reflog recovery depends on' : null;
      case 'gc':
        return always && rest.some((a) => a.startsWith('--prune'))
          ? '`git gc --prune` deletes the unreachable commits recovery depends on' : null;
      case 'branch':
        return branchAct(rest, d);
      case 'update-ref':
        return updateRefAct(rest, d);
      case 'push':
        return pushAct(rest, d);
      default:
        return null;
    }
  };
  const verdict = act();
  if (verdict && redirected) return `${verdict} (and --git-dir/--work-tree points it at a repository the gate did not read)`;
  return verdict;
}

/** One removal segment: asks unless every operand is tracked AND unmodified in a git work tree. */
function rmAct(prog, args, dir) {
  const targets = [];
  let opts = true;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (opts && a === '--') { opts = false; continue; }
    if (opts && /^-(?:path|literalpath)$/i.test(a)) { targets.push(args[i + 1] ?? OPAQUE); i += 1; continue; }
    const bound = opts && /^-(?:path|literalpath)[:=](.+)$/i.exec(a);
    if (bound) { targets.push(bound[1]); continue; }
    if (opts && /^-(?:filter|include|exclude)(?:[:=]|$)/i.test(a)) unverified(`\`${prog} ${a}\` selects files the gate cannot list`);
    if (opts && a.length > 1 && a.startsWith('-')) continue;
    if (opts && CMD_SWITCH_PROGS.has(prog) && /^\/[a-zA-Z?]$/.test(a)) continue;
    targets.push(a);
  }
  // `… | Remove-Item`, `ri -Force`: the paths come from the pipe, which this reader cannot see.
  if (!targets.length) unverified(`\`${prog}\` names no path, so what it removes comes from elsewhere`);
  const groups = new Map();
  for (const t of targets) {
    const shown = t.replace(OPAQUE, '');
    if (t.includes(OPAQUE) || /[*?[\],]/.test(t)) unverified(`\`${shown}\` expands in the shell, so the gate cannot list what it names`);
    const abs = resolveIn(dir, t);
    if (abs.split(/[\\/]+/).includes('.git')) return `\`${prog} ${shown}\` deletes git's own data`;
    // Nothing there, nothing lost: `rm -f build.log` on a clean tree is routine cleanup.
    try { lstatSync(abs); } catch (e) {
      if (e && e.code === 'ENOENT') continue;
      unverified(`cannot read ${shown}: ${e && e.code}`);
    }
    const root = gitRootOf(abs);
    if (!root) return `\`${prog} ${shown}\` deletes a path outside any git repository, which nothing could restore`;
    if (path.resolve(root) === path.resolve(abs)) return `\`${prog} ${shown}\` deletes a whole repository or worktree`;
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push({ shown, rel });
  }
  const fold = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
  for (const [root, list] of groups) {
    const r = git(root, ['ls-files', '-z', '-t', '--cached', '--others', '--modified', '--directory',
      '--', ...list.map((x) => `:(literal)${x.rel}`)]);
    if (r.status !== 0) unverified(`git ls-files failed: ${firstLine(r.stderr)}`);
    const entries = r.stdout.split('\0').filter(Boolean).map((e) => ({ tag: e[0], p: fold(e.slice(2)) }));
    for (const { shown, rel } of list) {
      const key = fold(rel);
      const mine = entries.filter((e) => e.p === key || e.p.startsWith(`${key}/`) || e.p === `${key}/`);
      if (!mine.length) return `\`${prog} ${shown}\` deletes something git does not track, which nothing could restore`;
      const bad = mine.find((e) => e.tag !== 'H');
      if (bad) {
        const what = bad.tag === '?' ? 'untracked or ignored' : 'modified or otherwise not restorable';
        return `\`${prog} ${shown}\` deletes ${what} files (${bad.p}), which git cannot restore`;
      }
    }
  }
  return null;
}

/** The program word, stripped of its path and `.exe`, lowercased (PowerShell and cmd are case-blind). */
const progOf = (w) => w.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');

/**
 * A segment's RAW tokens with the shell grammar around its command dropped: leading `(`, `{`,
 * `!`, `then`, `do`… (a `(` glued to the first word too) and a closing `)`/`}`. Without it
 * `(git reset --hard)` has `(git` for its program and `--hard)` for its flag. `rootScan`
 * shares it, so `(find / …)` is a scan.
 */
function stripStructure(raw) {
  const t = raw.slice();
  while (t.length) {
    if (STRUCTURE.has(t[0])) t.shift();
    else if (/^\(+./.test(t[0])) t[0] = t[0].replace(/^\(+/, '');
    else break;
  }
  while (t.length && (t[t.length - 1] === '}' || /^\)+$/.test(t[t.length - 1]))) t.pop();
  if (t.length) t[t.length - 1] = t[t.length - 1].replace(/\)+$/, '');
  return t;
}

/**
 * The bodies of the command substitutions in `text` (`$(…)`, backticks, `<(…)`, `>(…)`) —
 * single quotes hide them, double quotes do not. An unclosed one runs to the end of the text:
 * the splitter already cut an unquoted `$(a; b)` at its `;`.
 */
function substitutions(text) {
  const out = [];
  let sq = false; let dq = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (sq) { if (c === "'") sq = false; continue; }
    if (c === "'" && !dq) { sq = true; continue; }
    if (c === '"') { dq = !dq; continue; }
    if (c === '`') {
      const end = text.indexOf('`', i + 1);
      out.push(text.slice(i + 1, end < 0 ? text.length : end));
      i = end < 0 ? text.length : end;
    } else if ('$<>'.includes(c) && text[i + 1] === '(') {
      let depth = 1; let j = i + 2;
      for (; j < text.length && depth; j++) depth += text[j] === '(' ? 1 : text[j] === ')' ? -1 : 0;
      out.push(text.slice(i + 2, depth ? text.length : j - 1));
      i = j - 1;
    }
  }
  return out;
}

/** `w` past wrapper `name`'s own flags (and `timeout`'s duration), or null when a flag is unknown. */
function pastWrapper(name, w) {
  const [takes, plain] = WRAPPERS.get(name).split('|');
  let i = 0;
  for (; i < w.length && w[i].length > 1 && w[i].startsWith('-'); i++) {
    const a = w[i];
    if (a === '--') { i += 1; break; }
    if (a.startsWith('--')) { if (a.includes('=') || WRAPPER_LONG.has(a)) continue; return null; }
    if (name === 'nice' && /^-\d+$/.test(a)) continue;
    for (let j = 1; j < a.length; j++) {
      if (takes.includes(a[j])) { if (j === a.length - 1) i += 1; break; }   // the value: the rest, or the next word
      if (!plain.includes(a[j])) return null;
    }
  }
  if (name === 'timeout' && /^\d/.test(w[i] || '')) i += 1;
  return w.slice(i);
}

/**
 * The verdict for a whole command, given its segments as RAW token arrays (quotes still on —
 * `js/hosts/hooks-shell.mjs` cuts and tokenises with the same lexer `rootScan` uses, so a quoted
 * `;` or a heredoc body is never a segment). Returns the reason it would lose data, or null
 * when it provably would not. What it cannot settle — a glob, a git that fails — is a "could not
 * verify" reason, never a throw. A BUG still throws, on purpose: `guardGate` turns it into a
 * `gate-error` (an ask on Claude, a warning on Bob) and the OpenCode guard logs and allows it —
 * each host's ceiling for a crashed gate (docs/adr/0007-gates-fail-closed-per-host-ceiling.md).
 * `always: false` skips the two acts that lose data in every state (`reflog expire`, `gc --prune`)
 * — the OpenCode guard passes it, because a static `permission.bash` glob already asks for those.
 * `split` cuts a command substitution's body into segments the same way (both callers pass their
 * splitter); without it, a substitution that names a removal asks.
 * @param {string[][]} segments
 * @param {string} cwd
 * @param {{ always?: boolean, split?: (text: string) => string[][] }} [options]
 */
function lossReason(segments, cwd, { always = true, split } = {}) {
  /** The first loss among `segs`, run from `start`; a substitution body is judged as a command. */
  const judge = (segs, start, depth = 0, movedBy = null) => {
    let dir = start;
    // The git verb of an earlier segment that changed the checked-out branch or tree, or null.
    // After one, a verdict that reads the repository read it before that change ran: `git checkout
    // feat && git reset --hard main` was judged on the branch it left. Such a verdict cannot be
    // verified; one that reads nothing (a plain push, `git stash list`) is unchanged. A `cd` is not
    // one: the reader follows it into the folder it names.
    let moved = movedBy;
    // A `cd` inside `( … )` ends with the subshell, and `popd` goes back somewhere this reader
    // never recorded. Both used to leave `dir` where the `cd` put it, so a removal after them
    // was looked for in the wrong folder, found absent, and passed. Now the directory is
    // unknown from there on, which asks for a relative path.
    let nest = 0;
    let cdInside = false;
    for (const [n, raw] of segs.map(stripStructure).entries()) {
      const bare = segs[n].filter((t) => !/^["']/.test(t));
      const opens = bare.filter((t) => /^\(/.test(t)).length;
      const closes = bare.filter((t) => /\)$/.test(t) && !/\$\(/.test(t)).length;
      const text = raw.join(' ');
      const named = LOSS_CANDIDATE_RE.test(text);
      for (const body of named ? substitutions(text) : []) {
        if (!LOSS_CANDIDATE_RE.test(body)) continue;
        // Bounded: `$($($(…` nested past any real command would rescan the text once per level.
        if (!split || depth >= 4) unverified('a command substitution names a removal');
        const v = judge(split(body), dir, depth + 1, moved);
        if (v) return v;
      }
      let w = words(raw);
      while (w && w.length && (/^\w+=/.test(w[0]) || WRAPPERS.has(progOf(w[0])))) {
        const wrapper = progOf(w[0]);
        w = /^\w+=/.test(w[0]) ? w.slice(1) : pastWrapper(wrapper, w.slice(1));
        if (!w && named) unverified(`\`${wrapper}\` takes a flag the gate does not know`);
      }
      const leave = () => {
        nest = Math.max(0, nest + opens - closes);
        if (nest === 0 && cdInside) { dir = null; cdInside = false; }
      };
      if (!w || !w.length) { leave(); continue; }
      const prog = progOf(w[0]);
      const args = w.slice(1);
      if (prog === 'popd' || prog === 'pop-location') { dir = null; leave(); continue; }
      if (CD_PROGS.has(prog)) {
        const target = args.find((a) => !a.startsWith('-') && !/^\/d$/i.test(a));
        try { dir = target && target !== '-' ? resolveIn(dir, target) : null; } catch { dir = null; }
        if (nest + opens > 0) cdInside = true;
        leave();
        continue;
      }
      let verdict = null;
      const reads = STATE_READS;
      if (prog === 'git') verdict = gitAct(args, dir, always);
      else if (RM_PROGS.has(prog)) verdict = rmAct(prog, args, dir);
      else if (INDIRECT.has(prog) && LOSS_CANDIDATE_RE.test(args.join(' '))) {
        unverified(`\`${prog}\` runs a command the gate cannot read`);
      } else if (named && !INERT.has(prog)
        && LOSS_CANDIDATE_RE.test(raw.map((t) => t.replace(/"[^"]*"?|'[^']*'?/g, ' ')).join(' '))) {
        // A program this reader does not know (a wrapper, a loop, shell syntax) over an unquoted
        // removal word: it may run it, so it is not proven safe. A quoted word is data.
        unverified(`\`${w[0].replace(OPAQUE, '')}\` is not a program the gate reads, and a removal follows it`);
      }
      if (moved && STATE_READS !== reads) {
        unverified(`an earlier \`git ${moved}\` changes the repository state this command is judged on`);
      }
      if (verdict) return verdict;
      const gitVerb = prog === 'git' ? gitVerbOf(args) : undefined;
      if (STATE_MOVERS.has(gitVerb)) moved = gitVerb;
      leave();
    }
    return null;
  };
  try {
    return judge(segments, cwd);
  } catch (e) {
    if (!(e instanceof Unverified)) throw e;
    return `the gate could not verify what this command would lose (${e.message})`;
  }
}

/**
 * THE CATASTROPHIC CLASS — what no state can make safe: a recursive removal of a filesystem root,
 * a drive root or the home directory, a device format or raw-disk overwrite, a fork bomb. Unlike
 * `lossReason` it reads no state, and it stands whatever the deletion gate's switch says (user
 * decision 2026-10-18): `--no-deletion-gate` silences the real-loss check, never this one. Judged
 * in PROGRAM position, segment by segment after `stripStructure` and the wrappers, so `true & rm
 * -rf /`, `sudo rm -rf /`, `(rm -rf /)` and `rm -rf /;` are caught and a commit message that only
 * names `rm -rf /` is not. A shell or `eval` (`bash -c '…'`, `pwsh -Command …`) and a `$(…)` body
 * are judged as commands of their own, and so is what a shell reads on stdin: a heredoc or
 * here-string fed to `bash`/`sh`/`pwsh`/`cmd`… (`bash <<'EOF'` over `rm -rf /`). One fed to any
 * other program (`cat <<EOF`, `git commit -F - <<EOF`) is data. The fork bomb spans `|`/`&`/`;`, so
 * it is tested on the whole command. `split` cuts a command into raw-token segments, as for
 * `lossReason`. Returns the offending text, or null.
 */
const CATASTROPHIC_CANDIDATE_RE = /(?:^|[^\w-])(?:rm|rmdir|rd|del|erase|remove-item|ri|mkfs(?:\.\w+)?|dd|format)(?:\.exe)?(?![\w-])|:\(\)/i;
const FORK_BOMB_RE = /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/;
// `/`, a Git Bash or WSL drive (`/c`, `/mnt/c`), a Windows drive (`C:`, `C:\`), the home dir — globbed or not.
const ROOT_TARGET_RE = /^(?:\/|~[\\/]?|\$\{?HOME\}?[\\/]?|\/[a-z]\/?|\/mnt\/[a-z]\/?|[a-z]:[\\/]?)\*?$/i;
const RM_RECURSE_RE = /^(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)$/;
// PowerShell's `-Recurse` (or any prefix of it) and cmd.exe's `/s`, alone or glued (`/s/q`).
const PS_CMD_RECURSE_RE = /^(?:-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?|(?:\/[a-z]+)*\/s(?:\/[a-z]+)*)$/i;
const leadingFlags = (w) => { let i = 0; while (i < w.length && /^[-/][\w-]+$/.test(w[i])) i += 1; return w.slice(i); };
// The programs that run what they read on stdin as commands.
const STDIN_SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd']);
// The same lexer as the splitter's (a comment, a quoted run, a heredoc opener, a newline), so the
// openers it finds are the ones left in the segments' tokens, in the same order.
const HEREDOC_SCAN_RE = /(?<![^\s;|&(])#[^\n]*|"[^"]*"?|'[^']*'?|(?<!<)<<(?!<)(-?)[ \t]*(["']?)([A-Za-z_]\w*)\2|\n/g;
/** Every heredoc body in `command`, in opener order; an unterminated one runs to the end, as in bash. */
function heredocBodies(command) {
  const out = [];
  const tags = [];
  const re = new RegExp(HEREDOC_SCAN_RE);
  let m;
  while ((m = re.exec(command))) {
    if (m[3]) { tags.push([m[1], m[3]]); continue; }
    if (m[0] !== '\n' || !tags.length) continue;
    let start = re.lastIndex;
    while (tags.length) {
      const [dash, tag] = tags.shift();
      const body = [];
      while (start < command.length) {
        const end = command.indexOf('\n', start);
        const line = command.slice(start, end < 0 ? command.length : end).replace(/\r$/, '');
        start = end < 0 ? command.length : end + 1;
        if ((dash ? line.replace(/^\t+/, '') : line) === tag) break;
        body.push(line);
      }
      out.push(body.join('\n'));
    }
    re.lastIndex = start;
  }
  return out;
}
function catastrophic(command, split, depth = 0) {
  if (!CATASTROPHIC_CANDIDATE_RE.test(command)) return null;
  if (FORK_BOMB_RE.test(command)) return command.trim();
  const bodies = command.includes('<<') ? heredocBodies(command) : [];
  let next = 0;
  for (const raw of split(command).map(stripStructure)) {
    const text = raw.join(' ');
    // What this segment feeds on stdin: each heredoc opener takes the next body, a here-string its word.
    const fed = [];
    raw.forEach((t, i) => {
      if (t.startsWith('<<<')) fed.push(word(t.length > 3 ? t.slice(3) : raw[i + 1] || '').replace(OPAQUE, ''));
      else if (t.startsWith('<<')) fed.push(bodies[next++] ?? '');
    });
    for (const body of depth < 4 ? substitutions(text) : []) {
      const v = catastrophic(body, split, depth + 1);
      if (v) return v;
    }
    let w = words(raw).map((t) => t.replace(OPAQUE, ''));
    while (w.length && (/^\w+=/.test(w[0]) || WRAPPERS.has(progOf(w[0])))) {
      w = /^\w+=/.test(w[0]) ? w.slice(1) : pastWrapper(progOf(w[0]), w.slice(1)) || leadingFlags(w.slice(1));
    }
    if (!w.length) continue;
    const prog = progOf(w[0]);
    for (const body of STDIN_SHELLS.has(prog) && depth < 4 ? fed : []) {
      const v = catastrophic(body, split, depth + 1);
      if (v) return v;
    }
    const args = w.slice(1).map((a) => a.replace(/^-(?:literal)?path[=:]/i, ''));
    // cmd.exe's `/s` `/q` are switches, not the Git Bash drives `/s` `/q`.
    const root = () => args.some((a) => ROOT_TARGET_RE.test(a) && !(CMD_SWITCH_PROGS.has(prog) && /^\/[a-z]$/i.test(a)));
    let hit = false;
    if (prog === 'rm') hit = args.some((a) => RM_RECURSE_RE.test(a)) && root();
    else if (RM_PROGS.has(prog)) hit = args.some((a) => PS_CMD_RECURSE_RE.test(a)) && root();
    else if (/^mkfs(?:\.\w+)?$/.test(prog)) hit = args.some((a) => a.startsWith('/dev/'));
    else if (prog === 'dd') hit = args.some((a) => /^of=\/dev\/(?:sd|nvme|hd|disk)/.test(a));
    else if (prog === 'format') hit = args.some((a) => /^[a-z]:/i.test(a));
    else if (INDIRECT.has(prog) && depth < 4) {
      const v = catastrophic(leadingFlags(w.slice(1)).join(' '), split, depth + 1);
      if (v) return v;
    }
    if (hit) return text.trim();
  }
  return null;
}
// ---- loss twin: END

// ---- gate text twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js carries everything down to
// the END marker verbatim, with `export ` dropped (tests/plugins/guard.test.mjs diffs the two).

/**
 * What each protected check is, for a person who has not read the diff: the files, what they are,
 * what an edit can do. Fixed text, so the governed agent cannot write its own case. A file is written
 * as `CANDIDATES` (`./geneseed-dir.mjs`) writes it, so tests/unit/gate_text.test.mjs compares the
 * two entry by entry, both ways: a string ending `/` is a folder, any other string a file, a regex
 * a file name.
 * @type {[(string | RegExp)[], string, string][]}
 */
const GATE_FILES = [
  [['.github/workflows/', '.gitlab-ci.yml', 'Jenkinsfile', 'azure-pipelines.yml', '.circleci/'],
    'which defines the checks that run on every push',
    'those checks can get weaker or stop running, and a failure could go unseen'],
  [[/^eslint\.config\./, /^\.eslintrc/, 'biome.json', 'biome.jsonc', 'ruff.toml', '.golangci.yml', 'checkstyle.xml'],
    'which sets the rules the linter enforces',
    'those rules can get weaker, and bad code could pass unseen'],
  [['tsconfig.json'],
    'which sets how strictly types are checked',
    'the type checks can get weaker, and a type error could pass unseen'],
  [[/^jest\.config\./, /^vitest\.config\./, 'pytest.ini'],
    'which decides how the tests run',
    'tests can be skipped or loosened, and a failure could go unseen'],
  [['package.json', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'pyproject.toml', 'Cargo.toml', 'go.mod'],
    'which names the commands that test this project',
    'those commands can change, and a failing test could read as a pass'],
];
/**
 * Protected by being the lists themselves, so they are in no seed and stay outside `GATE_FILES`. Read
 * at the repo root only: a `packages/a/.geneseed/done-checks.txt` someone listed feeds no gate.
 * @type {[string, string, string][]}
 */
const GATE_LISTS = [
  ['.geneseed/protected-checks.txt', 'which lists the files this gate protects',
    'a check can lose its protection, and nothing would tell you'],
  ['.geneseed/done-checks.txt', 'which lists the checks that must pass before work counts as done',
    'work could count as done without passing a check'],
];
/**
 * The files no agent writes, by name (review 2026-12, S11): a key or a credential that grants
 * access, or a git hook, which runs code at the next git command. One home: the hooks' rule and git
 * gates and the OpenCode guard read this list (the guard as this block's twin). Each pattern is
 * tested against a path with `/` separators, in any case. A WRITE asks (a block on Bob; the guard
 * refuses); a read is the secret gates' business and is not judged here. `.git/config` is left out,
 * though its `core.hooksPath` can point git at other hooks: git writes it itself, through `git
 * config`, which no write gate reads, so a rule on the write tool alone would only look shut.
 * @type {RegExp[]}
 */
const SECRET_FILES = [
  /(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/i,
  /\.(pem|key|p12|pfx|kdbx|keystore|jks)$/i,
  /(^|\/)\.ssh\//i,
  /(^|\/)\.aws\/credentials$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.pypirc$/i,
  /(^|\/)[._]netrc$/i,
  /(^|\/)\.git-credentials$/i,
  /(^|\/)\.git\/hooks\//i,
  /(^|\/)\.kube\/config$/i,
  /(^|\/)\.docker\/config\.json$/i,
  /(^|\/)\.gnupg\//i,
  /(^|\/)\.config\/gh\/hosts\.yml$/i,
];

// Matches at any depth: a user may list `packages/a/tsconfig.json`, and it is still a tsconfig.
const gateIs = (rel, file) => {
  if (typeof file !== 'string') return file.test(rel.slice(rel.lastIndexOf('/') + 1));
  return file.endsWith('/') ? `/${rel}`.includes(`/${file}`) : `/${rel}`.endsWith(`/${file}`);
};
const GATE_FILE_OTHER = [null, 'which this project lists as a protected check',
  'that check can get weaker or stop running, and a failure could go unseen'];

// `ruleGateTarget`'s answers: name, what it is, what the safe line calls it, whose call it is, impact.
// Memory has none: it is written freely (owner decision, 2026-11-08).
const GATE_RULE = ['this rule', 'what becomes a rule'];
const GATE_STORES = {
  'user-rules.md': ['user-rules.md', 'your standing rules, which the agent obeys in every session', ...GATE_RULE,
    'the text binds every later session until you remove it'],
  'the rule draft': ['the rule draft', 'which can become one of your standing rules', ...GATE_RULE,
    'the text can become a rule that binds every later session'],
  'a hard link': ['a second name of a rule file', 'which writes to your standing rules or the rule draft', ...GATE_RULE,
    'the text can bind every later session until you remove it'],
};

// Bidi and zero-width marks too (`\p{C}`): they make a name read as something it is not. A double
// quote of any shape turns to `'`, or a name could seem to close its own quotes.
const gateStrip = (v) => String(v ?? '').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/["\u201C-\u201F\uFF02]/g, "'").trim();

/**
 * An agent-supplied value in the human part. Clipped in the middle, because the end of a path names
 * the file. Quotes mark a name; they do not stop one reading like a sentence. `...` is ASCII so that
 * clipping alone does not force the quotes.
 */
function gateName(value) {
  const c = [...gateStrip(value)];
  const text = c.length > 60 ? `${c.slice(0, 20).join('')}...${c.slice(-37).join('')}` : c.join('');
  return /^[A-Za-z0-9._/-]+$/.test(text) ? text : `"${text}"`;
}

const gatePath = (p) => String(p ?? '').replace(/\\/g, '/');
// Every line end a viewer may honour: a line break that this missed would hide a line from the count.
const gateLines = (text) => {
  const lines = text.split(/\r\n|[\r\n\u2028\u2029]/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
};

/**
 * ` (+3 lines, -1 line)` from `editPairs`, or nothing when no line differs. Each pair loses its common
 * leading and trailing lines. Exact for one changed region; with several it overstates, and it
 * never hides a change. A pair says nothing of how often it applies, so a caller whose input has
 * `replace_all`, at the top or in an `edits` entry, passes no pairs and no count shows: the agent sets
 * that flag, and a 40-place edit must not read as `+1 line, -1 line`.
 */
function gateCount(pairs) {
  let added = 0;
  let removed = 0;
  for (const [before, after] of pairs) {
    const a = gateLines(before);
    const b = gateLines(after);
    const most = Math.min(a.length, b.length);
    let head = 0;
    while (head < most && a[head] === b[head]) head += 1;
    let tail = 0;
    while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
    removed += a.length - head - tail;
    added += b.length - head - tail;
  }
  const n = (sign, v) => `${sign}${v} line${v === 1 ? '' : 's'}`;
  const parts = [...(added ? [n('+', added)] : []), ...(removed ? [n('-', removed)] : [])];
  return parts.length ? ` (${parts.join(', ')})` : '';
}

const gateEdit = (f, shown, what) => `${f.shell ? 'This command writes to' : 'This edit changes'} ${shown}`
  + `${f.pairs ? gateCount(f.pairs) : ''}, ${what}.`;

const GATE_ELSEWHERE = 'This command runs on another repository, through --git-dir or --work-tree, which the gate did not read.';
const GATE_DO_IT = 'You can make this change yourself, outside the agent.';
const GATE_RUN_IT = 'You can run this command yourself, outside the agent.';
const GATE_EXTERNAL = { rule: 'External Gate', safe: 'Deny, unless you asked for this change.',
  tail: 'do not write this file another way', can: GATE_DO_IT };
const GATE_LOSS = { rule: 'Deletion Is Deliberate', quote: true, can: GATE_RUN_IT };
// What each act `outboundAct` (./hooks-shell.mjs) names does, for the `outbound` text.
const GATE_OUTBOUND = {
  publish: 'publishes a package to a registry',
  release: 'creates a release',
  'admin-merge': 'merges a pull request past branch protection (--admin)',
};

// `quote` marks the only asks that may carry the agent's words. External Gate, Sealed Secrets and
// Persist Insight never do: there the agent's opinion is the conflict of interest.
const GATE_ASKS = {
  check: (f) => {
    const rel = gatePath(f.name);
    const [, what, impact] = GATE_LISTS.find(([list]) => list === rel)
      ?? GATE_FILES.find(([files]) => files.some((n) => gateIs(rel, n))) ?? GATE_FILE_OTHER;
    return { ...GATE_EXTERNAL, line: gateEdit(f, gateName(rel), what), impact,
      why: 'the agent\'s own work is judged by this file' };
  },
  config: (f) => ({ ...GATE_EXTERNAL, line: gateEdit(f, gateName(gatePath(f.name)), 'which controls the gates that watch the agent'),
    why: 'a gate the agent can edit is a gate it can switch off',
    impact: 'a gate can stop working, and nothing would tell you' }),
  store: (f) => {
    const [name, what, label, owner, impact] = GATE_STORES[f.name] ?? GATE_STORES['user-rules.md'];
    return { rule: 'Persist Insight', line: gateEdit(f, name, what), safe: `Deny, unless you asked for ${label}.`,
      why: `${owner} is your decision`, impact, tail: 'ask the user; do not write it another way', can: GATE_DO_IT };
  },
  secret: (f) => ({ rule: 'Sealed Secrets', line: `This edit puts a credential-shaped string in ${gateName(gatePath(f.name))}.`,
    safe: 'Deny, then keep the value in .env or a secret manager.',
    why: 'a secret in a tracked file reaches everyone who can read the repository',
    impact: 'the secret can land in a commit, and then it must be rotated',
    tail: 'keep the value in .env; do not write it another way',
    can: 'You can put the value in .env or a secret manager yourself.' }),
  'force-push': (f) => ({ ...GATE_LOSS, line: `This command force-pushes the protected branch ${gateName(f.name)} on the remote.`,
    safe: 'Deny, then push without --force.', why: 'a force push replaces the remote history',
    impact: 'commits that exist only on the remote can be lost for everyone',
    can: 'You can push without --force, or run this command yourself.' }),
  'branch-delete': (f) => ({ ...GATE_LOSS, line: `This command deletes the protected branch ${gateName(f.name)}.`,
    safe: 'Deny, unless you mean to remove this branch.', why: 'the project depends on a protected branch',
    impact: 'commits that only this branch holds can be lost for everyone' }),
  'remote-branches': () => ({ ...GATE_LOSS, line: 'This command rewrites or deletes many remote branches, protected ones included.',
    safe: 'Deny, then push one named branch.', why: 'it makes the remote match this repository, branch by branch',
    impact: 'branches and commits that exist only on the remote can be lost for everyone' }),
  'discard-work': () => ({ ...GATE_LOSS, line: 'This command discards uncommitted changes that git cannot bring back.',
    safe: 'Deny, then commit or stash the work first.', why: 'uncommitted work exists nowhere else',
    impact: 'those changes are gone for good' }),
  'lose-commits': () => ({ ...GATE_LOSS, line: 'This command drops commits that no remote and no other branch holds.',
    safe: 'Deny, then keep them on a branch first.', why: 'those commits exist only here',
    impact: 'only the reflog can bring them back, and only for a while' }),
  // Git's safety net itself, so `lose-commits`' reflog line would be false here.
  'drop-recovery': () => ({ ...GATE_LOSS, line: 'This command deletes the history git uses to recover lost commits.',
    safe: 'Deny, unless you mean to give up that recovery.', why: 'it is the last copy of work lost earlier',
    impact: 'commits lost earlier can never come back' }),
  'delete-files': () => ({ ...GATE_LOSS, line: 'This command deletes files that git cannot restore.',
    safe: 'Deny, unless you know these files can go.', why: 'git holds no copy of them',
    impact: 'those files are gone for good' }),
  unverified: () => ({ ...GATE_LOSS, line: 'This command may lose data, and the gate could not work out what it removes.',
    safe: 'Deny, unless you have checked the command yourself.', why: 'the gate cannot read what this command touches',
    impact: 'data that nothing else holds could be lost' }),
  catastrophic: (f) => ({ ...GATE_LOSS,
    line: `This command, ${gateName(f.name)}, would destroy a filesystem root, a drive, the home directory or a whole disk.`,
    safe: 'Deny.', why: 'nothing could restore what it removes', impact: 'everything under that path is gone for good',
    can: 'You can check what this command was meant to remove.' }),
  'root-scan': (f) => ({ rule: 'Commands Must Return', quote: true, line: `This command, ${gateName(f.name)}, scans a whole filesystem root.`,
    safe: 'Deny; search one directory.', why: 'a whole root spans every drive',
    impact: 'the scan can run for hours', tail: 'search a named directory, e.g. find ./src -name x',
    can: 'You can name the directory to search, e.g. Get-ChildItem ./src -Recurse.' }),
  // An outward-facing act (`outboundAct`, ./hooks-shell.mjs): `name` is the act's key.
  outbound: (f) => ({ ...GATE_LOSS, line: `This command ${GATE_OUTBOUND[f.name] ?? GATE_OUTBOUND.publish}, which cannot be taken back.`,
    safe: 'Deny, unless you asked for exactly this.', why: 'an act that reaches other people is your decision',
    impact: 'it happens at once, and nothing here can undo it' }),
  // Routine and frequent, so one line: three more would train the user to stop reading all of them.
  // `strict`: the install asks for every commit and push (`--strict-consent`), not only main's.
  commit: (f) => ({ rule: 'Consent Before Push', quote: true, short: true,
    line: f.strict ? 'This command commits or pushes with git, which needs your approval each time.'
      : 'This command commits or pushes onto the main branch, forces a push, or takes a form the gate cannot read, so it needs your approval.',
    why: f.strict ? 'every commit and push is your decision' : 'the main branch changes only through a pull request', can: GATE_RUN_IT }),
  // A `SECRET_FILES` name: the hooks ask on it, and the guard refuses it (S11).
  'secret-file': (f) => ({ rule: 'Sealed Secrets', line: `${f.shell ? 'This command writes to' : 'This edit writes to'} ${gateName(gatePath(f.name))}, a key, credential or git hook file.`,
    safe: 'Deny, then change this file yourself.', why: 'a file that grants access or runs code is never for the agent to write',
    impact: 'the agent can grant itself access, or run code at the next git command', tail: 'leave this file alone', can: GATE_DO_IT }),
  // The next three are the OpenCode guard's alone: no hook reads a stream, a wiki manifest or an
  // unknown tool's nesting, and the guard only refuses them. `wiki` has no rule to name.
  stream: (f) => ({ ...GATE_EXTERNAL, line: `This edit names ${gateName(gatePath(f.name))}, an NTFS stream that writes through to the file it hangs on.`,
    safe: 'Deny, then have the agent name the file itself.', why: 'a stream hides which file really changes',
    impact: 'a file can change with no gate seeing its name', tail: 'name the file itself' }),
  wiki: (f) => ({ line: `This edit changes the protected wiki folder ${gateName(f.name)}.`,
    safe: 'Deny, unless you asked for this change.', why: 'you marked this folder as closed to the agent',
    impact: 'notes you protected can change', tail: 'leave this folder alone', can: GATE_DO_IT }),
  'deep-args': (f) => ({ rule: 'Persist Insight', line: `The arguments of ${gateName(f.name)} nest too deep to read, so a write to your rules cannot be ruled out.`,
    safe: 'Deny, unless you know what this call writes.', why: 'what the gate cannot read, it cannot clear',
    impact: 'the call can write to your rules unseen', tail: 'ask the user; do not write it another way', can: GATE_DO_IT }),
  // It reports a crash, not a change, so it has no rule to name.
  'gate-error': (f) => ({ line: `Geneseed gate error: the check failed with ${gateName(f.name)}, so nothing judged this call.`,
    safe: 'Deny, then run geneseed doctor.', why: 'a gate that crashed cannot say this call is safe',
    impact: 'this call runs with no check at all', can: 'You can run geneseed doctor to find the fault.' }),
};

/**
 * The text a gate shows, one sentence per line, so it reads the same if a host folds the newlines.
 * `mode` is `ask` (a person can answer), `refused` (nothing can be allowed and the model is the only
 * reader, so it must relay the words) or `warned` (the call runs anyway). `facts` is `name` (the path,
 * branch, command excerpt, error or `ruleGateTarget` answer), `pairs` (`editPairs`, for the count),
 * `shell` (reached through a command, which has no count), `says` (the call's own `description`) and
 * `redirected` (`gateLoss`'s: the loss the text names was read from a repository the command leaves).
 * The safe choice is line 2, so it stays in the part of a dialog that shows without scrolling. The
 * caller adds the host's wrapping: Bob's `[geneseed]` prefix and `BOB_FINAL` are not here.
 */
function gateText(id, mode, facts = {}) {
  const a = GATE_ASKS[id](facts);
  const tag = a.rule ? ` (${a.rule})` : '';
  // After the safe choice, so that it keeps its place in the part of a dialog that shows.
  const far = facts.redirected ? [GATE_ELSEWHERE] : [];
  if (mode === 'warned') return `${a.line}${tag}\nThis ran without a prompt, because Bob has no approval step.`;
  if (mode === 'refused') {
    return [`Tell the user this, word for word: ${a.line}`, ...far, `It was refused because ${a.why}.${tag}`, a.can,
      ...(a.tail ? [`Agent: ${a.tail}.`] : [])].join('\n');
  }
  const c = [...(a.quote ? gateStrip(facts.says) : '')];
  return [...(a.short ? [`${a.line}${tag}`]
    : [a.line, `Safe choice: ${a.safe}${tag}`, ...far, `It asks because ${a.why}.`, `If you allow it, ${a.impact}.`]),
  ...(c.length ? [`The agent says (not checked): "${c.length > 100 ? `${c.slice(0, 97).join('')}...` : c.join('')}"`] : []),
  ...(a.tail ? [`Agent: if refused, ${a.tail}.`] : [])].join('\n');
}

// Said when `gateText` itself fails. It fits every mode, so nothing about it can fail.
const GATE_UNSAID = 'Geneseed could not describe this call. Check what it does before you trust it.';

/**
 * `gateText` that cannot throw, and the only way a gate reaches it. Every catch around a gate is a
 * pass or a lesser verdict (`guardGate`, a shell reader, the guard's own), so a bug in the words would
 * otherwise change what the gate decides.
 */
function gateSafe(id, mode, facts) {
  try { return gateText(id, mode, facts); } catch { return GATE_UNSAID; }
}

// `lossReason`'s sentences, by their fixed parts only: the rest is the agent's command, so a pattern
// anchored there could be steered. Order matters: `git clean` ends in an agent's path.
/** @type {[RegExp, string][]} */
const GATE_LOSS_REASONS = [
  [/^the gate could not verify /, 'unverified'],
  [/^`git push --(?:mirror|prune)` |^a forced `git push --all` /, 'remote-branches'],
  [/^`git push` would force-push the protected branch (.+)$/, 'force-push'],
  [/^`git (?:push|branch -[Dm]|update-ref -d)\b.* (?:would delete|deletes) the protected branch (.+)$/, 'branch-delete'],
  [/^`git clean` would delete untracked files | which (?:nothing could|git cannot) restore$| deletes git's own data$| deletes a whole repository or worktree$/, 'delete-files'],
  [/ would discard uncommitted changes \(.*\)$| deletes stashed work$/, 'discard-work'],
  [/ recovery depends on$/, 'drop-recovery'],
  [/ holds$/, 'lose-commits'],
];

/**
 * The `gateText` id, branch and `redirected` flag for a `lossReason` sentence. One this table does not
 * know reads as `unverified`, the most cautious text; tests/unit/gate_text.test.mjs holds every
 * sentence to an id.
 */
function gateLoss(reason) {
  const direct = reason.replace(/ \(and --git-dir\/--work-tree points it at a repository the gate did not read\)$/, '');
  const redirected = direct !== reason;
  const text = direct.replace(/ on the protected branch \S*$/, '');
  for (const [re, id] of GATE_LOSS_REASONS) {
    const m = re.exec(text);
    if (m) return { id, name: m[1], redirected };
  }
  return { id: 'unverified', redirected };
}
// ---- gate text twin: END

// A recursive scan rooted at a whole filesystem (Commands Must Return) → BLOCK. Twin of
// js/hosts/hooks-shell.mjs's `rootScan` — keep in step; tests/plugins/guard.test.mjs diffs the
// constants below against it. In Git Bash `/` mounts every drive and share: on 2026-10-10 a
// `find / … | head -5` ran 3.5 h (`| head` stops nothing). Exempt: a segment whose program is ssh, a quoted argument, any path
// deeper than a root, a scanner word that is not the program. Backslash is never an escape in
// the tokeniser, so `C:\ -Recurse` stays two tokens.
const SCAN_ALWAYS = new Set(["find", "du", "tree", "rg", "fd", "where.exe"])
const SCAN_GREP_R = new Set(["grep", "egrep"])
const SCAN_LS_R = new Set(["ls", "dir"])
const SCAN_PS_R = new Set(["get-childitem", "gci"])
// `-r` recurses for grep only; for ls it is reverse, so ls/dir need an uppercase `R` cluster.
const GREP_RECURSE_RE = /^(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)$/
const LS_RECURSE_RE = /^(?:-[a-zA-Z]*R[a-zA-Z]*|--recursive)$/
const PS_RECURSE_RE = /^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?$/i
const FS_ROOT_RE = /^(?:\/|\/[a-z]\/?|\/mnt\/[a-z]\/?|[a-z]:[\\/]?)\*?$/i
const SCAN_WORD_RE = /\b(?:find|du|tree|rg|fd|where\.exe|grep|egrep|ls|dir|get-childitem|gci)\b/i
const SCAN_TOKEN_RE = /(?:[^\s"']+|"[^"]*"?|'[^']*'?)+/g
const SCAN_WRAPPERS = new Set(["sudo", "command", "\\builtin", "time", "nice"])
// A comment (`#` starting a word), a quoted run (its `;`/`|` is data), a separator (a lone `&`
// too, never the one in `2>&1`/`<&3`/`&>`/`|&`), or a heredoc opener (never the `<<<` here-string).
const SCAN_SPLIT_RE = /(?<![^\s;|&(])#[^\n]*|"[^"]*"?|'[^']*'?|\|\||&&|[|;\n]|(?<![&<>|])&(?![&>])|(?<!<)<<(?!<)(-?)[ \t]*(["']?)([A-Za-z_]\w*)\2/g
// Cut at separators OUTSIDE quotes and drop every heredoc body (to its TAG line; `<<-` allows
// tabs): a commit message that names a root scan is data, not a command to block.
function scanSegments(command) {
  const segs = []
  const tags = []
  const re = new RegExp(SCAN_SPLIT_RE)
  let start = 0
  let m
  while ((m = re.exec(command))) {
    if (m[3]) { tags.push([m[1], m[3]]); continue }
    if (m[0][0] === '"' || m[0][0] === "'") continue
    segs.push(command.slice(start, m.index))
    start = re.lastIndex
    // A comment is cut OUT of its segment; the newline after it is the next separator.
    if (m[0][0] === "#") continue
    while (m[0] === "\n" && tags.length) {
      const end = command.indexOf("\n", start)
      const line = command.slice(start, end < 0 ? command.length : end).replace(/\r$/, "")
      start = end < 0 ? command.length : end + 1
      if ((tags[0][0] ? line.replace(/^\t+/, "") : line) === tags[0][1]) tags.shift()
      if (end < 0) break
    }
    re.lastIndex = start
  }
  segs.push(command.slice(start))
  return segs
}
function rootScan(command) {
  // A segment whose program is ssh passes (its remote command is ssh's argument): ssh is in no
  // scanner set below. Only that segment — `ssh h true; find /` still blocks.
  if (!SCAN_WORD_RE.test(command)) return null
  for (const seg of scanSegments(command)) {
    // Quotes kept until the root test, so a quoted "a:" is told from a bare C:.
    // `(find / …)`, `then find / …`: the grammar around the command is not its program.
    let toks = stripStructure(seg.match(SCAN_TOKEN_RE) || []).filter((t) => !/^\w+=/.test(t))
    while (toks.length && SCAN_WRAPPERS.has(unquote(toks[0]))) toks = toks.slice(1)
    if (!toks.length) continue
    // The program word without its path (either slash) or an `.exe` suffix.
    const word = unquote(toks[0]).split(/[\\/]/).pop().toLowerCase()
    const prog = SCAN_ALWAYS.has(word) ? word : word.replace(/\.exe$/, "")
    const always = SCAN_ALWAYS.has(prog)
    const grep = SCAN_GREP_R.has(prog)
    const ls = SCAN_LS_R.has(prog)
    const ps = SCAN_PS_R.has(prog)
    if (!always && !grep && !ls && !ps) continue
    // `-Path=x` and PowerShell's colon binding `-Path:C:\` read as the path itself.
    const argv = toks.slice(1).map((t) => {
      const m = /^-path[=:](.+)$/i.exec(t)
      return m ? m[1] : t
    })
    if (!always && !argv.some((a) => (grep && GREP_RECURSE_RE.test(a))
      || (ls && (LS_RECURSE_RE.test(a) || (a.length >= 3 && PS_RECURSE_RE.test(a))))
      || (ps && PS_RECURSE_RE.test(a)))) continue
    if (argv.some(rootArg)) return seg.trim()
  }
  return null
}
// For ls/dir a `-Recurse` abbreviation counts from `-re` up: bare `-r` there is POSIX reverse.
const unquote = (t) => t.replace(/^["']+|["']+$/g, "")
// A QUOTED token is data (a grep pattern, a path named in a search), never a root target.
const rootArg = (t) => !/^["']/.test(t) && FS_ROOT_RE.test(t)

// `apply_patch`'s only argument is `patchText` (OpenCode verdict I-1): every gpt-5*
// model gets ONLY this tool, never `edit`/`write`, so a path that lives inside the
// patch text — not in `filePath`/`path`/etc — must still hit every gate below, or
// Sealed Secrets, the protected-check gate, the rule store and the wiki gate all go
// dark for that model class. Markers match upstream's own parser
// (`packages/opencode/src/patch/index.ts` `parsePatchHeader`): `*** Add File:`,
// `*** Update File:` (optionally followed by `*** Move to:`, both the old and the new
// path count) and `*** Delete File:`. The `+`-prefixed body lines are the new file
// content, never a path: `parsePatchSections` below collects them for the content secret
// scan, and this list carries only the target paths, both sides of a move included.
function parsePatchPaths(patchText) {
  return patchSections(patchText).flatMap((s) => [s.from, s.path]).filter(Boolean)
}

// The argument keys that can name a target. Every one is read, never the first found: a call that
// carried a decoy `patchText` or a harmless `path` beside the real `filePath` once hid the target
// from every gate, a hard refusal such as `.ssh/id_rsa` included.
// An MCP server spells a move's or an export's target as it likes (review 2026-12, S2): the hook's
// `RULE_PATH_KEYS` forms, camel and snake.
const PATH_KEYS = ["filePath", "file_path", "path", "file", "target", "filename", "destination", "dest",
  "targetFile", "target_file", "newPath", "new_path", "oldPath", "old_path", "outputPath", "output_path",
  "destinationPath", "destination_path", "source", "sourcePath", "source_path", "from", "to"]
function plainPaths(args) {
  // Normalize Windows backslashes to `/` so the secret-path patterns (which use `/`
  // as the segment separator) match `C:\Users\me\.ssh\id_rsa` the same as a POSIX path.
  return PATH_KEYS.map((k) => args?.[k]).filter((v) => typeof v === "string" && v).map((v) => v.replace(/\\/g, "/"))
}
// A multi-edit call's entries: `edits[]`, each carrying its new text and, on some tools, a file of
// its own. UNVERIFIED against a live OpenCode: the shape is its V1 `multiedit` tool's as its
// source reads (`filePath` beside `edits: [{ filePath, oldString, newString }]`), and no host was
// run here to see whether that tool still ships under that name on either major.
const editsOf = (args) => (Array.isArray(args?.edits) ? args.edits.filter((e) => e && typeof e === "object") : [])
// Returns every candidate path for this call, normalized (backslashes -> `/`): every path key, the
// path keys of each `edits[]` entry, and every patch marker resolved against `cwd` (the session's
// `ctx.directory` — the same root `apply_patch.ts:72` resolves against upstream) since a patch
// marker is worktree-relative.
function pickPath(args, cwd) {
  const marked = args && typeof args.patchText === "string" ? parsePatchPaths(args.patchText)
    .map((p) => path.resolve(cwd || process.cwd(), p).replace(/\\/g, "/")) : []
  return [...new Set([...marked, ...plainPaths(args), ...editsOf(args).flatMap(plainPaths)])]
}
// Per-FILE added content for an `apply_patch` call: `parsePatchPaths` flattens every marker
// path into one list (right for the path-only gates, which must catch a secret/protected name
// on either side of a `Move to`), but the CONTENT scan must not pool every file's `+` lines
// into one string — a patch that touches a `.env` AND an ordinary file would then exempt the
// ordinary file's own secret too, because the exemption was computed over the pool, not the
// line's own file. One section per marker; a `Move to` target is where the `+` lines actually
// land, so content is attributed to it, not the pre-move path. `*** Delete File:` sections
// collect no `+` lines (nothing is being written).
function parsePatchSections(patchText) {
  return patchSections(patchText).filter((s) => s.path)
}
// The one marker parser both lists derive from. `from` is the pre-move path of an
// `Update File` followed by `Move to` (empty otherwise); `path` is where the file lands.
// Unfiltered: an empty marker path is dropped by each caller on its own terms.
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

// The content a write/edit/apply_patch call would actually land on disk, per FILE — what the
// content secret scan runs against, paired with the path it belongs to so the `.env` exemption
// can be checked against that file alone. `write` carries `content`, `edit` carries `newString`
// (OpenCode tool Parameters, packages/opencode/src/tool/{write,edit}.ts) — both single-path, so
// one pair. For `apply_patch`, one pair per marker section; only the `+`-prefixed hunk lines are
// NEW content — a `-` line is text being REMOVED, so a secret there is leaving the file, not
// landing in it, and must not block the call. A multi-edit carries one `newString` (or
// `new_string`) per `edits[]` entry, each attributed to the entry's own file, else the call's
// (the twin read: `ruleDecide` in js/hosts/hooks-rule.mjs joins `edits[].new_string` the same way).
function pickAddedContentByPath(args, cwd) {
  const found = args && typeof args.patchText === "string" ? parsePatchSections(args.patchText)
    .filter((s) => s.added.length)
    .map((s) => ({
      path: path.resolve(cwd || process.cwd(), s.path).replace(/\\/g, "/"),
      content: s.added.join("\n"),
    })) : []
  // Beside a patch too: a decoy `patchText` must not hide the content a call also carries.
  const [p] = plainPaths(args)
  if (p) for (const text of [args.content, args.newString]) if (typeof text === "string") found.push({ path: p, content: text })
  for (const edit of editsOf(args)) {
    const own = plainPaths(edit)[0] ?? p
    if (!own) continue
    for (const text of [edit.newString, edit.new_string]) if (typeof text === "string") found.push({ path: own, content: text })
  }
  return found
}
// The calls a tool carries inside its own arguments: `tool_calls[]` or `calls[]`, each entry
// `{ tool | name, parameters | args | input }`. A tool outside the write and shell classes was
// read for rule-store paths only, so a `batch` holding a nested `bash rm -rf /` or a nested write
// of a key passed every other gate. Each entry now runs the whole gate pipeline as its own call.
// An entry with no tool name is no call, and its strings still reach the rule-store walk.
//
// UNVERIFIED against a live OpenCode, all of it: whether a `batch` tool ships under that name on
// either major, whether its entries have this shape (V1's source reads `tool_calls: [{ tool,
// parameters }]`), and whether the host fires `tool.execute.before` again for each nested call. If
// it does, nothing is refused twice (the outer call is refused first, and then no entry runs),
// but a gate ERROR is ledgered once for the outer call and once more for the nested one.
const NESTED_KEYS = ["tool_calls", "calls"]
// A batch inside a batch is already unusual; past this, what cannot be read is refused.
const NESTED_DEPTH = 8
// A `commands[]` array is a list of shell commands, each judged as a `bash` call of its own. Context
// Mode's `ctx_batch` (mksglu/context-mode v2.2.2, `src/core/tools/batch.ts`) sends `commands: string[]`
// and runs each with `sh -c` (Git Bash on Windows, `src/core/sandbox/runtimes.ts`), so each is read as
// bash, as `ctx_execute`'s `shell` is (`shellLanguage`). Older releases' `ctx_batch_execute` sent
// `[{ label, command }]`. Neither name holds a SHELL_TOOLS substring, so without this both ran past
// every shell gate. Read on any tool, whatever its name, as the nested keys above are: a rename must
// not open the gap again.
function nestedCalls(args) {
  const out = []
  for (const key of NESTED_KEYS) {
    for (const call of Array.isArray(args?.[key]) ? args[key] : []) {
      if (!call || typeof call !== "object") continue
      const tool = [call.tool, call.name].find((v) => typeof v === "string" && v)
      const inner = [call.parameters, call.args, call.input].find((v) => v && typeof v === "object")
      if (tool) out.push({ tool: tool.toLowerCase(), args: inner ?? {} })
    }
  }
  for (const item of Array.isArray(args?.commands) ? args.commands : []) {
    const command = typeof item === "string" ? item : typeof item?.command === "string" ? item.command : ""
    if (command) out.push({ tool: "bash", args: { command, language: "shell" } })
  }
  return out
}
// Context Mode's `ctx_execute` (v2.2.2, `src/core/tools/execute.ts`) sends `{ language, code }`.
// ---- shell-language twin: BEGIN — js/hosts/hooks-shell.mjs and adapters/opencode/plugins/geneseed-guard.js
// carry this block byte for byte (tests/plugins/guard.test.mjs). The shell a Context Mode `language`
// names: `shell` and the `sh` family run the code with `-c` (`shell` is Git Bash on Windows, `sh`
// elsewhere: v2.2.2 `src/core/sandbox/runtimes.ts`), `powershell` as a script. Any other language is
// a program, not read: null.
const POSIX_LANGUAGES = new Set(['shell', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
function languageShell(language) {
  if (typeof language !== 'string') return null;
  const name = path.basename(language.trim().toLowerCase().replace(/\\/g, '/')).replace(/\.exe$/, '');
  if (POSIX_LANGUAGES.has(name)) return 'bash';
  return name === 'powershell' || name === 'pwsh' ? 'powershell' : null;
}
// ---- shell-language twin: END
const shellLanguage = (args) => languageShell(args?.language)
// The dialect the shell gate reads a command in: the call's language first, then the tool's name.
const shellDialect = (tool, args) => shellLanguage(args) ?? (/powershell|pwsh/i.test(tool) ? "powershell" : null)
function pickCommand(args) {
  for (const k of ["command", "cmd", "script"]) {
    if (args && typeof args[k] === "string") return args[k]
  }
  if (shellLanguage(args) && typeof args.code === "string") return args.code
  return ""
}

// Tool-name classes, matched as SUBSTRINGS so a host's variant names
// (write_file, str_replace_editor, apply_patch, run_command, execute_bash, …) are
// still covered as the tool surface evolves. Over-matching the class is harmless:
// the inner guards act only when a real path/command argument is present AND matches
// a high-confidence secret/catastrophe pattern, so a misclassified tool with no such
// argument simply does nothing.
// A move, a rename, a copy, an append or a delete changes a file as a write does (S2): `move_file`
// once passed every path gate.
const WRITE_TOOLS = ["write", "edit", "patch", "create", "save", "insert", "replace", "move", "rename", "copy", "append", "delete", "remove"]
const SHELL_TOOLS = ["bash", "shell", "exec", "command", "terminal", "run"]
const hasAny = (name, parts) => parts.some((s) => name.includes(s))

// ---- protected wiki folders (AGENT.md §8) --------------------------------------
// geneseed-wiki.jsonc (the machine-level knowledge-base manifest) may list `protected` folders
// per wiki. Mutating anything under one is denied. Same resolution chain as the
// context plugin: $GENESEED_WIKI -> $GENESEED_HARNESS/geneseed-wiki.jsonc -> beside the install.
async function isFile(p) {
  try { return (await fs.stat(p)).isFile() } catch { return false }
}
async function isDir(p) {
  try { return (await fs.stat(p)).isDirectory() } catch { return false }
}

// The wiki manifest is JSONC (the seeded stub carries a commented example): strip // and
// /* */ comments plus trailing commas before parsing — string-aware, so quoted
// "https://…" or "C:/…" values are untouched. Kept in sync with the context plugin's
// copy (plugins stay self-contained, like the other shared helpers).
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

// The machine tier: machineDir() in js/lib/machine-dir.mjs, which a plugin cannot import.
function machineDir() {
  return path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "geneseed")
}

// The wiki manifest's names, newest first: js/lib/machine-dir.mjs's line (node tests/twins.mjs).
const WIKI_NAMES = ['geneseed-wiki.jsonc', 'wiki.jsonc', 'wiki.json'];

// The host's own config dir counts as global too, whatever its marker says (the hook's
// isHostGlobalDir accepts both): OPENCODE_CONFIG_DIR, else <XDG config>/opencode.
const hostConfigDir = () => process.env.OPENCODE_CONFIG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "opencode")
async function isHostConfigDir(dir) {
  const real = async (d) => { const r = await fs.realpath(path.resolve(d)).catch(() => path.resolve(d)); return process.platform === "win32" ? r.toLowerCase() : r }
  return (await real(dir)) === (await real(hostConfigDir()))
}

// Whether this install reads the machine tier: its .geneseed-emit names a -global emit, or it IS
// the host's own config dir (the two tests of the hook's isHostGlobalDir).
async function readsTier(dir) {
  try { if ((await fs.readFile(path.join(dir, ".geneseed-emit"), "utf8")).trim().endsWith("-global")) return true } catch { /* no marker */ }
  return isHostConfigDir(dir)
}

// Every manifest in force: $GENESEED_WIKI alone when set, else the host layer's and, for a global
// install, the shared one. Protection only widens, so both are read; the context plugin's
// seed-or-real choice would need seed hashes this plugin does not carry.
async function wikiFiles() {
  const explicit = process.env.GENESEED_WIKI
  if (explicit && (await isFile(explicit))) return [explicit]
  const bases = []
  if (process.env.GENESEED_HARNESS) bases.push(process.env.GENESEED_HARNESS)
  bases.push(path.resolve(PLUGIN_DIR, ".."))
  if (await readsTier(path.dirname(PLUGIN_DIR))) bases.push(machineDir())
  const found = []
  for (const base of bases) {
    // wiki.jsonc and wiki.json are the legacy names from earlier seeds — still honoured.
    for (const name of WIKI_NAMES) {
      const p = path.join(base, name)
      if (await isFile(p)) { found.push(p); break }
    }
  }
  return found
}

// Cached absolute prefixes, refreshed on a short TTL so a manifest edit lands
// without a restart. Compared slash-normalized and case-insensitive — vault paths on
// Windows and macOS are case-insensitive in practice, and for a guard the rare
// case-only over-match is the safe direction.
let _prot = { at: 0, prefixes: [] }
const PROT_TTL_MS = 30000
async function protectedPrefixes() {
  const now = Date.now()
  if (now - _prot.at < PROT_TTL_MS) return _prot.prefixes
  const prefixes = []
  try {
    for (const file of await wikiFiles()) {
      let data
      try { data = JSON.parse(stripJsonc(await fs.readFile(file, "utf8"))) } catch { continue } // one bad manifest hides no other
      for (const w of Array.isArray(data?.wikis) ? data.wikis : []) {
        if (!w?.path || !Array.isArray(w.protected)) continue
        for (const d of w.protected) {
          if (typeof d !== "string" || !d) continue
          const abs = path.resolve(w.path, d).replace(/\\/g, "/").replace(/\/+$/, "")
          prefixes.push({ prefix: abs.toLowerCase() + "/",
                          label: `${w.name || path.basename(w.path)}: ${d}` })
        }
      }
    }
  } catch { /* unreadable manifest = no extra protection; never break a tool call */ }
  _prot = { at: now, prefixes }
  return prefixes
}

// ---- the rule stores (Persist Insight) -------------------------------------------
// A standing rule is the user's call, and the HOST asks it, never the agent (External Gate). A
// durable fact is not: memory is written freely and shown afterwards (owner decision, 2026-11-08),
// so only `ruleTarget` gates; `ruleStoreTarget` still names memory for the change report.
// This was a speed bump: the first write was refused and any re-issue passed, so an agent could release itself by claiming the user's
// authorization, and one did (2026-11). `tool.execute.before` can only allow or throw, so the
// prompt comes from what runs AFTER it, inside the host's own edit tools:
//   - V1: `permission.edit` "ask" keys (`opencodeEditAsks`, js/hosts/settings-opencode.mjs). V1 calls no
//     plugin hook on an ask, so the guard passes a native edit only when the merged config really
//     asks for that path and no "always" has switched that off (`hostPrompts`), and refuses it otherwise.
//   - V2: the same keys, and `permission.hook("evaluate")` (`setupV2`), which also asks over a saved
//     approval and a config that drifted.
// A tool outside those never reaches either prompt, so a write the guard can see there is refused. A
// refusal has no release: a re-issue meets the same answer. Shell is not a boundary: only the parsed
// forms `shellWriteTargets` reads are seen, V2 asks on them through `evaluate`, V1 refuses them, and
// everything else in a command is the host's own command permission's business.
//
// Install folder and file names are theme-independent by design, so the match is on
// literal names. `user-rules.md` / `user-rules.draft.md` / `MEMORY.md` are Geneseed's own
// coinage and match anywhere; for the change report, other markdown matches only inside this
// install's own memory/ dir, so a project's unrelated memory/ folder is never caught.
const nocase = (s) => (process.platform === "win32" ? s.toLowerCase() : s)
// The host's own edit tools, the only ones its `edit` permission covers (V1 `edit`, `write`,
// `apply_patch`; V2 `patch`). The guard's WRITE_TOOLS is a wider substring class, which also
// catches an MCP server's writer: that one gets no prompt.
const NATIVE_EDIT_TOOLS = new Set(["write", "edit", "apply_patch", "patch"])
// A weak model once took a refusal as leave to write the same file through a shell command, so
// each text names the one way forward. Neither invites a re-issue: nothing here releases one.
const PERSIST_EDIT_TOOL = "Stop and ask the user now (the rule skill). Only the host's own edit tool " +
  "reaches its prompt, so make this write with it and the host asks the user; re-issuing this " +
  "call changes nothing, and never write it another way (for example through a shell command)."
const PERSIST_NO_PROMPT = "Stop and ask the user now (the rule skill). The host has no prompt wired for " +
  "this file, so this write stays refused and re-issuing it changes nothing: leave it for the user " +
  "to write themself, and never write it another way (for example through a shell command)."
// What the user reads beside an OpenCode prompt, whose dialog shows no plugin text: the ask's text inside a
// delimiter that ties it to the dialog. Without the `Agent:` line, which is no business of the user's.
const gateNote = (text) => ["──── Geneseed · about the next permission request ────",
  ...text.split("\n").filter((l) => !l.startsWith("Agent:")), "──── The dialog below is for this change ────"].join("\n")
// Whether the merged `permission.edit` makes V1 ask about `rel`, a path from the worktree: its own
// evaluation, the LAST matching rule, with `Wildcard.match`'s pattern (util/wildcard.ts, 1.19.5).
function editRuleAsks(edit, rel) {
  if (typeof edit === "string") return edit === "ask"
  return Object.entries(edit ?? {}).findLast(([k]) => wildMatch(k, rel))?.[1] === "ask"
}
// Whether one agent's own ruleset (`client.app.agents()`, config and frontmatter merged) leaves the
// write to a prompt: its last rule for `edit` on `rel`. A deny is fine, the host refuses that itself.
const agentMayAsk = (rules, rel) => (Array.isArray(rules) ? rules : [])
  .findLast((r) => wildMatch(r?.permission ?? "", "edit") && wildMatch(r?.pattern ?? "", rel))?.action !== "allow"
// The coined names, with their label. Exact case outside a store: `docs/concepts/memory.md` is another
// file, on Windows too, and a fold would refuse it for ever. A file that EXISTS under a coined name
// comes back in its true case through `landsOn`'s link-followed form, on NTFS and APFS alike; a
// differently cased spelling of one that does not exist yet is not caught. Inside a store every .md
// counts, whatever its case.
const COINED_NAMES = [["user-rules.md", "user-rules.md"], ["MEMORY.md", "the memory index"], ["user-rules.draft.md", "the rule draft"]]
const coined = (name) => COINED_NAMES.find(([n]) => n === name)?.[1] ?? null
const foldPath = (s) => nocase(s.replace(/\\/g, "/"))
// A path with a colon past its drive names an NTFS stream, which writes through to the real file.
const namesStream = (p) => process.platform === "win32"
  && String(p).replace(/^(?:[\\/]{2}[?.][\\/])?[a-zA-Z]:/, "").includes(":")
// What a path lands on: spelled out against `base`, as written and with links followed, the two forms
// `protectedCheck` reads, because a link from outside into a store and a store that links out are both
// real. `path.resolve` folds `..`, `//` and `.`. Windows also drops a stream and trailing dots and spaces
// from each segment, and its `realpath` turns an existing `~1` short name long. A short name of a file
// that does not exist yet does not exist either.
function landsOn(p, base) {
  let raw = String(p)
  if (/^~(?=[\\/]|$)/.test(raw)) raw = homedir() + raw.slice(1)
  // A Git Bash `/c/…`, a device path, and this machine's admin share all name the drive path.
  if (process.platform === "win32") {
    raw = raw.replace(/^\/([a-zA-Z])(?=\/|$)/, "$1:").replace(/^[\\/]{2}[?.][\\/](?=[a-zA-Z]:)/, "")
      .replace(/^[\\/]{2}(?:localhost|127\.0\.0\.1|\[?::1\]?)[\\/]([a-zA-Z])\$(?=[\\/]|$)/i, "$1:")
  }
  let abs = path.resolve(base || process.cwd(), raw)
  if (process.platform === "win32") {
    const drive = /^[a-zA-Z]:|^\\\\[^\\]+\\[^\\]+/.exec(abs)?.[0] ?? ""
    abs = drive + abs.slice(drive.length).split("\\").map((s) => s.replace(/:.*$/, "").replace(/[. ]+$/, "")).join("\\")
  }
  // A dangling link has no realpath, and a write through it creates its target: follow it by hand,
  // each hop through `resolvePath`, because a hop may pass a folder link. Bounded: links can loop.
  const forms = [abs, resolvePath(abs)]
  for (let cur = forms[1], hop = 0; hop < 8; hop += 1) {
    try { cur = resolvePath(path.resolve(path.dirname(cur), readlinkSync(cur))); forms.push(cur) } catch { break }
  }
  return forms
}
// Every memory store this install writes, folded. Not only `<plugin dir>/../memory`: a project install
// keeps its store beside its AGENT.md, `<out>/memory`, by default `<root>/Harness/memory`
// (js/build/bundle.mjs). A carrier counts only when it holds an AGENT.md, so a project's unrelated
// `memory/` is not caught. `$GENESEED_HARNESS` and `$GENESEED_MEMORY` are read live, as `machineDir` is.
let wiredHomes = null
function storeHomes() {
  const cfg = path.dirname(PLUGIN_DIR)
  const root = path.dirname(cfg)
  wiredHomes ??= agentAskTails(cfg).map((t) => path.resolve(root, path.dirname(t)))
  const homes = [cfg, machineDir(), path.join(root, "Harness"), ...wiredHomes,
    ...CARRIER_DIRS.filter((d) => existsSync(path.join(d, "AGENT.md")))]
  if (process.env.GENESEED_HARNESS) homes.push(process.env.GENESEED_HARNESS)
  return [...new Set(homes.map((h) => path.resolve(h)))]
}
function storeDirs() {
  const dirs = storeHomes().map((h) => path.join(h, "memory"))
  if (process.env.GENESEED_MEMORY) dirs.push(process.env.GENESEED_MEMORY)
  return [...new Set(dirs.flatMap((d) => [path.resolve(d), resolvePath(d)]).map(foldPath))]
}
// The store files under one home, as `path -> "size:mtime"`: stats, no reads. Twin of
// js/hosts/store-watch.mjs `storeScan`; the plugins' copies are held equal by helper_parity.
function storeScan(home, found = {}) {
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

// ---- the change report (twin of js/hosts/store-watch.mjs, whose header says why) ---------------
// It detects; it prevents nothing. Here the baseline lives in memory, for as long as the plugin does.
// Plus the project layer's two rule files, at the session's git root (else its directory): the twin
// of js/hosts/store-watch.mjs's `projectRules`. A repo's own memory/ folder is no store.
const scanAllStores = (dir = null) => {
  const found = storeHomes().reduce((acc, h) => storeScan(h, acc), {})
  if (!dir) return found
  const top = gitRootOf(dir) ?? path.resolve(dir)
  for (const n of ["user-rules.md", "user-rules.draft.md"]) {
    const p = path.join(top, n)
    try { const st = statSync(p); if (st.isFile()) found[p] = `${st.size}:${Math.trunc(st.mtimeMs)}` } catch { /* absent */ }
  }
  return found
}
const ownWrites = () => storeHomes().reduce((log, h) => {
  try { return { ...log, ...JSON.parse(readFileSync(path.join(h, "memory", ".own-writes.json"), "utf8")) } } catch { return log }
}, {})
const storeLine = (files) => {
  const shown = files.slice(0, 5).map((f) => f.split(/[\\/]/).slice(-2).join("/")).join(", ")
  const more = files.length > 5 ? ` (+${files.length - 5} more)` : ""
  return `Geneseed change report: ${files.length} rule or memory file${files.length === 1 ? "" : "s"} ` +
    `changed outside this session's approved writes (another session, or a decision of yours in the web console, may have made it): ${shown}${more}. This detects a change; it prevented nothing.`
}
// ONE REPORT PER CHANGE, however many plugin instances saw it. One `opencode serve` loads this
// plugin once per opened project, and every instance hears every session's turn edges. Each kept
// its own baseline of the same machine-wide stores, found the same change at the same turn end,
// and posted its own message: four projects open, four identical reports (2026-11-10). The
// instances share no memory, so the first to create the marker for (session, files, their new
// stamps) reports and the rest stay silent. A file, because that is the one thing instances of
// one process and separate OpenCode processes both see. A marker it cannot write does not
// silence a report: saying it twice is the smaller fault. Markers older than a day are swept.
const REPORT_MARKS = path.join(tmpdir(), "geneseed-change-reports")
function claimReport(sid, files, now) {
  const key = createHash("sha1").update([sid, ...files.map((f) => `${f}=${now[f] ?? "gone"}`)].join("\n")).digest("hex")
  try {
    mkdirSync(REPORT_MARKS, { recursive: true })
    for (const name of readdirSync(REPORT_MARKS)) {
      const p = path.join(REPORT_MARKS, name)
      try { if (Date.now() - statSync(p).mtimeMs > 86400000) unlinkSync(p) } catch { /* another instance swept it */ }
    }
    writeFileSync(path.join(REPORT_MARKS, key), "", { flag: "wx" })
    return true
  } catch (err) { return err?.code !== "EEXIST" }
}
function noteForStatus(files) {
  try {
    if (existsSync(machineDir())) writeFileSync(path.join(machineDir(), ".store-report.json"), JSON.stringify({ at: new Date().toISOString(), host: "opencode", files }))
  } catch { /* a status line never fails a turn */ }
}

// The rule or memory store a write would land in, or null: what the change report excuses after an
// approved native edit. `base` is the session's directory: a relative path is the tool's, never
// this process's.
function ruleStoreTarget(p, base) {
  const stores = storeDirs()
  for (const abs of landsOn(p, base)) {
    const hit = coined(path.basename(abs))
    if (hit) return hit
    const t = foldPath(abs)
    if (nocase(t).endsWith(".md") && stores.some((d) => t.startsWith(`${d}/`))) return "memory"
  }
  return null
}
// The rule store a write would land in, or null: the gate's question. Every form a write lands on is
// read, so a memory file linked to user-rules.md is still a rule write. Twin of js/hosts/hooks-rule.mjs's
// `ruleGateTarget`, `sameAsRule` included.
const RULE_NAMES = new Set(["user-rules.md", "the rule draft"])
/**
 * Whether `f` is one of `rules` under a second name: an existing file with more than one name whose
 * device and inode match a known rule file's. A hard link has no target to follow, so this is the only
 * way to see one. bigint stat, because a 64-bit NTFS file id does not fit a double. Only a file that
 * has a second name is compared, and only there does a rule file whose stat fails for any reason but
 * absence count as a match (fail closed). Twin of js/hosts/hooks-rule.mjs's, byte for byte.
 */
function sameAsRule(f, rules) {
  let s;
  try { s = statSync(f, { bigint: true }); } catch { return false; }
  if (!s.isFile() || s.nlink < 2n) return false;
  return rules.some((r) => {
    try { const t = statSync(r, { bigint: true }); return t.dev === s.dev && t.ino === s.ino; } catch (e) {
      return !['ENOENT', 'ENOTDIR'].includes(e?.code);
    }
  });
}
// The rule files a session loads, under each home: the install, the machine tier, the project layer.
const ruleFilesUnder = (homes) => homes.filter(Boolean).flatMap((h) => ['user-rules.md', 'user-rules.draft.md'].map((n) => path.join(h, n)));
function ruleTarget(p, base) {
  if (RULE_STORE_OFF) return null
  const forms = landsOn(p, base)
  for (const abs of forms) {
    const hit = coined(path.basename(abs))
    if (RULE_NAMES.has(hit)) return hit
  }
  // This install's homes, the machine tier and `$GENESEED_HARNESS` (`storeHomes`), the home of the store
  // `$GENESEED_MEMORY` names, and the project layer at the session's git root.
  // No session directory: this process's, as the hook twin falls back to its own.
  const at = base || process.cwd()
  const project = gitRootOf(at) ?? path.resolve(at)
  const pinned = process.env.GENESEED_MEMORY ? path.dirname(path.resolve(process.env.GENESEED_MEMORY)) : null
  const rules = ruleFilesUnder([...storeHomes(), project, pinned])
  return forms.some((f) => sameAsRule(f, rules)) ? "a hard link" : null
}
// Whether the merged `permission.edit`'s pattern `k` matches `rel`: V1's `Wildcard.match` (1.19.5).
const wildMatch = (k, s) => new RegExp(`^${k.replace(/\\/g, "/").replace(/[.+^${}()|[\]\\]/g, "\\$&")
  .replace(/\*/g, ".*").replace(/\?/g, ".")}$`, process.platform === "win32" ? "si" : "s").test(s)

// ---- protected checks (External Gate) ------------------------------------------
// Twin of js/hosts/hooks-rule.mjs's `protectedCheck` — keep in step. A project lists the checks its agent
// must not edit in `.geneseed/protected-checks.txt` at its git root, one repo-relative path per
// line; the list protects itself. Found from the WRITE TARGET up to the first `.git`, re-read on
// every write (a short file, read only on a write call). No ask tier here, so a hit is a deny.
// The target is read twice — as written, and with links followed — and a hit on either is a hit:
// a link from outside into a protected folder and a protected folder that links out are both
// caught, so following links never loosens the gate.
const SENSOR_LIST = ".geneseed/protected-checks.txt"
// The done gate's list (#289, js/hosts/hooks-done.mjs) protects itself the same way, with or
// without a protected-checks list: emptying it would disarm the gate. Twin of js/hosts/hooks-rule.mjs.
const DONE_LIST = ".geneseed/done-checks.txt"
function protectedCheck(p) {
  if (EXTERNAL_GATE_OFF) return null
  return protectedIn(path.resolve(p)) ?? protectedIn(resolvePath(p))
}
function protectedIn(target) {
  try {
    const root = gitRootOf(path.dirname(target))
    if (!root) return null
    const fold = (s) => nocase(s.replace(/\\/g, "/"))
    const shown = path.relative(root, target)
    const rel = fold(shown)
    if (rel === fold(DONE_LIST)) return shown
    const text = readFileSync(path.join(root, SENSOR_LIST), "utf8")
    const entries = [SENSOR_LIST, ...text.split(/\r?\n/).map((l) => l.trim().replace(/[\\/]+$/, ""))
      .filter((l) => l && !l.startsWith("#"))]
    return entries.some((e) => rel === fold(e) || rel.startsWith(fold(e) + "/")) ? shown : null
  } catch {
    return null // no list (the common case) or an unreadable one: nothing is protected
  }
}
// `p` from its git root, or as given outside any repository. Twin of js/hosts/hooks-rule.mjs's `repoRel`.
function repoRel(p) {
  try {
    const root = gitRootOf(path.dirname(p))
    return root ? path.relative(root, p) : p
  } catch { return p }
}

// ---- the gates' own configuration (External Gate) ------------------------------
// Twin of js/hosts/hooks-rule.mjs's `gateConfig`, MINUS what OpenCode now asks about itself
// (tests/plugins/guard.test.mjs pins the difference). A file that turns a gate off is a gate the
// agent can switch off. Every host's shared config — `opencode.json(c)`, the hook `settings.json`
// files — and this install's own files (its `AGENT.md`, `excludes.json`, manifest,
// `plugins/geneseed-*.js`) and the hook shim dir get a native `permission.edit` "ask" written into
// opencode.json by the emit (`opencodeEditAsks`, js/hosts/settings-opencode.mjs), so the user can approve
// the edit: this guard must not deny those, or the ask never shows. What stays a deny here is
// Geneseed-only state of the OTHER hosts, which no user edits through OpenCode — their
// `excludes.json`, `AGENT.md` and manifests, found by the parent's folder name — and an `AGENT.md`
// under `$GENESEED_HARNESS`, a carrier the emit cannot name. A project's `.agents/hooks.json` is
// asked natively too (final review M6); Antigravity's global one is no native ask, so it stays a deny.
const GATE_CONFIG_FILES = ['excludes.json', 'AGENT.md', '.geneseed-manifest.json', '.geneseed-emit'];
const GATE_CONFIG_MARKERS = ['.claude', '.openclaude', '.bob', '.agents'];
// agy's alias roots for `.agents` (the hook's `AGY_ALIAS_MARKERS`, Gemini review F8).
const AGY_ALIAS_MARKERS = ['.agent', '_agents', '_agent']
const MARKER_NAMES = [...GATE_CONFIG_MARKERS, ...AGY_ALIAS_MARKERS]
// Antigravity's carrier overflow, `<marker>/rules/geneseed-<n>.md` at any chunk number (the hook's
// `CARRIER_CHUNK_RE`): two levels under the marker, so it is matched beside the one-level list.
const CARRIER_CHUNK_RE = /^geneseed-\d+\.md$/i
// Antigravity's global dir, whose name (`config`) is no marker (final review F2). The hook reads it
// from the host table (`antigravityConfigDir` in js/hosts/hosts.mjs), which a plugin cannot import.
const agyGlobalDir = () => path.join(homedir(), ".gemini", "config")
function gateConfig(p) {
  if (EXTERNAL_GATE_OFF) return false
  try {
    const fold = (s) => nocase(path.resolve(s))
    const cfg = path.dirname(PLUGIN_DIR)
    const carriers = CARRIER_DIRS.filter((d) => ![fold(cfg), fold(path.dirname(cfg))].includes(fold(d)))
      .map((d) => fold(path.join(d, "AGENT.md")))
    const agy = [fold(agyGlobalDir()), fold(resolvePath(agyGlobalDir()))]
    for (const target of [path.resolve(p), resolvePath(p)]) {
      const t = fold(target)
      if (carriers.includes(t)) return true
      if (fold(path.join(machineDir(), "excludes.json")) === t) return true   // the shared exclude list
      const dir = path.dirname(target)
      if (MARKER_NAMES.some((m) => nocase(m) === nocase(path.basename(dir)))
        && GATE_CONFIG_FILES.some((f) => fold(path.join(dir, f)) === t)) return true
      if (CARRIER_CHUNK_RE.test(path.basename(target)) && nocase(path.basename(dir)) === nocase("rules")
        && MARKER_NAMES.some((m) => nocase(m) === nocase(path.basename(path.dirname(dir))))) return true
      if (agy.includes(fold(dir)) && [...GATE_CONFIG_FILES, "hooks.json"].some((f) => fold(path.join(dir, f)) === t)) return true
      if (agy.includes(fold(path.dirname(dir))) && CARRIER_CHUNK_RE.test(path.basename(target))
        && nocase(path.basename(dir)) === nocase("rules")) return true
    }
  } catch { /* an unresolvable path is no hit, like `protectedIn` */ }
  return false
}

// Twin of js/hosts/hooks-rule.mjs's `carrierBlockChange`, for another host's carrier: a hook host reads a
// `CLAUDE.md` or `AGENTS.md` by its managed block, so a write tool that moves that block, or that this
// cannot replay, is refused. An edit outside the block passes. A patch is not replayed: it passes only
// when neither the file nor the patch holds the opening delimiter, since a line patch cannot form one.
const CARRIER_BEGIN = "<!-- BEGIN GENESEED -->"
const CARRIER_REPLAY_CAP = 1024 * 1024
// Whole-line markers: js/lib/managed-block.mjs BLOCK_RE_SOURCE, by value (a plugin imports nothing).
const carrierBlockOf = (text) => /^<!-- BEGIN GENESEED -->[ \t]*\r?\n[\s\S]*?^<!-- END GENESEED -->[ \t]*\r?$/m.exec(text)?.[0] ?? ""
function carrierName(file) {
  const s = String(file)
  const at = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\")) + 1
  return s.slice(0, at) + s.slice(at).split(":")[0].replace(/[. ]+$/, "")
}
function carrierBlockChange(file, tool, args) {
  if (EXTERNAL_GATE_OFF) return false
  const target = carrierName(file)
  const shared = (f) => /(?:^|[\\/])(?:CLAUDE|AGENTS)\.md$/i.test(f)
  if (!shared(target) && !shared(resolvePath(target))) return false
  let before = ""
  try {
    if (statSync(target).size > CARRIER_REPLAY_CAP) return true
    before = readFileSync(target, "utf8")
  } catch (err) {
    if (err?.code !== "ENOENT") return true
  }
  if (typeof args?.patchText === "string") {
    return before.includes(CARRIER_BEGIN) || args.patchText.includes(CARRIER_BEGIN) || /^\*\*\* Move to:/m.test(args.patchText)
  }
  let after = null
  if (tool === "write" && typeof args?.content === "string") after = args.content
  else if (tool === "edit" && typeof args?.oldString === "string" && args.oldString && typeof args?.newString === "string") {
    const parts = before.split(args.oldString)
    if (parts.length === 2 || (args.replaceAll === true && parts.length > 2)) after = parts.join(args.newString)
  }
  return after === null || after.length > CARRIER_REPLAY_CAP || carrierBlockOf(after) !== carrierBlockOf(before)
}

// The files `gateConfig` leaves to OpenCode's native `permission.edit` ask (`opencodeEditAsks` in
// js/hosts/settings-opencode.mjs). That ask covers edit tools only: a shell command never reaches it, and
// this tool hook has no ask tier, so for a SHELL write these are refused. The agent can still
// make the edit through an edit tool, where the user gets the prompt. The key shapes are the emit's,
// matched as a path tail; tests/plugins/guard.test.mjs walks `opencodeEditAsks`'s own output.
// A project `AGENT.md` in a subfolder has no fixed name, so its keys are read back from the
// opencode.json the emit wrote beside the install, only when a shell write names a target at all.
function agentAskTails(cfg) {
  const tails = []
  for (const f of ["opencode.json", "opencode.jsonc"]) {
    try {
      const edit = JSON.parse(stripJsonc(readFileSync(path.join(path.dirname(cfg), f), "utf8")))?.permission?.edit
      for (const k of Object.keys(edit ?? {})) {
        const tail = k.replace(/^\*(?:\.\.)?\/?/, "")
        if (/\/AGENT\.md$/i.test(tail)) tails.push(tail)
      }
    } catch { /* none, or unreadable: the fixed names below still hold */ }
  }
  return tails
}
function nativeAskFile(p) {
  if (EXTERNAL_GATE_OFF) return false
  try {
    const cfg = path.dirname(PLUGIN_DIR)
    const name = path.basename(cfg)
    const tails = ["opencode.json", "opencode.jsonc", ...[".claude", ".openclaude", ".bob"].flatMap((m) =>
      [`${m}/settings.json`, `${m}/settings.local.json`]), ...[".agents", ...AGY_ALIAS_MARKERS].map((m) => `${m}/hooks.json`),
    ".bob/settings/settings.json", ".geneseed/bin/*",
    ...["excludes.json", ".geneseed-manifest.json", ".geneseed-emit", "plugins/*", "plugin/*", "agents/*.md", "agent/*.md",
      "mode/*.md", "modes/*.md", "tool/*", "tools/*", "AGENT.md", "config.json"]
      .map((f) => `${name}/${f}`), ...agentAskTails(cfg)]
    const fold = (s) => nocase(s.replace(/\\/g, "/"))
    const asked = tails.map((t) => new RegExp(`(?:^|/)${fold(t).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`))
    // Its own try: a home that cannot be read costs the shim dir, never the entries above.
    let bin = null
    try { bin = fold(path.join(resolvePath(process.env.GENESEED_HOME || "~/.geneseed"), "bin")) } catch { /* no shim dir */ }
    const agents = [cfg, path.dirname(cfg)].map((d) => fold(path.join(d, "AGENT.md")))
    for (const target of [path.resolve(p), resolvePath(p)]) {
      const t = fold(target)
      if (asked.some((re) => re.test(t)) || agents.includes(t) || (bin && t.startsWith(`${bin}/`))) return true
    }
  } catch { /* an unresolvable path is no hit, like `protectedIn` */ }
  return false
}

// ---- shell-write twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js carries everything down
// to the END marker verbatim, with `export ` dropped (tests/plugins/guard.test.mjs diffs the two).

// The cheap prefilter, a superset of what the parse acts on: a `>`, or one of the programs as a word.
const SHELL_WRITE_RE = />|(?:^|[\s;&|("'`\\/])(?:tee|sed|cp|mv|rm|add-content|set-content|out-file|clear-content|remove-item|copy-item|move-item|new-item|rename-item|ac|sc|del|copy|move|ni|ren)(?:\.exe)?(?=[\s;&|)"'`]|$)/im;
// One pass over a segment: a quoted run (kept: its `>` is data), or a redirection with its optional
// fd, operator, `&` (a dup such as `2>&1`, which writes no file) and target word. `<` forms match
// too, so that their words never read as operands. A backslash is no escape here, as in
// `SCAN_SPLIT_RE`: `echo "say \"hi > f\""` closes its quote early, reads a target, and asks (on Bob, blocks).
const REDIRECT_RE = /"[^"]*"?|'[^']*'?|(?:(?<!\S)\d+|&)?(<<?<?-?|>>?)[ \t]*(&?)((?:[^\s"';|&<>()]|"[^"]*"?|'[^']*'?)*)/g;
const SHELL_CD = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl']);
// What says the shell is PowerShell when the caller cannot: a `Verb-Noun` word outside any here-string.
const PS_CUE_RE = /(?:^|[\s;|&(])(?:add|clear|copy|export|foreach|get|import|invoke|move|new|out|remove|rename|select|set|start|stop|test|where|write)-[a-z]+/i;
// The home a shell expands, spelled for `writePath` as `~/…`, the one form that keeps the two readings.
const HOME_WORD_RE = /^(?:~|\$\{?(?:env:)?(?:home|userprofile)\}?)(?=[\\/]|$)/i;
// PowerShell's writers, each as the POSIX form that writes the same paths. `ren` is `mv` with a sibling.
const PS_WRITERS = new Map(Object.entries({
  'add-content': 'rm', ac: 'rm', 'set-content': 'rm', sc: 'rm', 'out-file': 'rm', 'clear-content': 'rm', 'remove-item': 'rm',
  del: 'rm', 'new-item': 'rm', ni: 'rm', 'copy-item': 'cp', copy: 'cp', 'move-item': 'mv', move: 'mv', 'rename-item': 'ren', ren: 'ren',
}));
// `rm`, `cp` and `mv` are aliases too, but only a parameter spelled out in full tells them from the
// POSIX programs: `-lp` and `-pat` are also POSIX flag clusters.
const PS_NAMED_RE = /^-(?:path|literalpath|destination)(?::|$)/i;
const PS_PATH_RE = /^-(?:path|literalpath|lp|pspath|filepath)$/i;
const PS_SWITCH_RE = /^-(?:force|recurse|append|nonewline|noclobber|whatif|confirm|passthru|verbose|debug|container)$/i;
const PS_VALUE_RE = /^-(?:value|encoding|itemtype|type|filter|include|exclude|inputobject|stream|width|target|erroraction|ea)$/i;
// `(…)`, `$(…)`, `@(…)`, `{…}`, `@{…}`: an argument whose words cannot be counted. `${x}` is a variable.
const PS_OPAQUE_RE = /^(?:[$@]?\(|@?\{)/;

/**
 * `s` with each here-string body cut. The body is data, as a heredoc's is: without this, an apostrophe
 * in a PowerShell commit message unpairs the quotes, and a line that opens with `Move` reads as a
 * command. One pass: a quote kind with no closer is searched for once, so many openers stay linear.
 */
function hereStringsCut(s) {
  const re = /@(["'])\r?\n/g;
  const dead = new Set();
  let out = ''; let at = 0; let m;
  while ((m = re.exec(s))) {
    if (dead.has(m[1])) continue;
    const end = s.indexOf(`\n${m[1]}@`, re.lastIndex - 1);
    if (end < 0) { dead.add(m[1]); continue; }
    out += `${s.slice(at, m.index)}''`;
    at = end + 3;
    re.lastIndex = at;
  }
  return out + s.slice(at);
}

/** `t` without its quotes, a home spelled `~/…`. Single quotes expand nothing, so `$` stays and hides the path. */
function shellWord(t) {
  const w = t.replace(/["']/g, '');
  return t[0] !== "'" && HOME_WORD_RE.test(w) ? `~${w.replace(HOME_WORD_RE, '').replace(/\\/g, '/')}` : w;
}

/** `t` as an absolute path from `dir`, `~/…` as it stands, or null for what the shell rewrites. */
function writePath(dir, t) {
  if (/[$`*?{}\0]/.test(t) || /^~[^\\/]/.test(t) || /^(?:\/dev\/|nul$)/i.test(t)) return null;
  if (t[0] === '~') return t;
  // A Git Bash `/c/…` path, as `resolveIn` reads it.
  const q = process.platform === 'win32' ? t.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:') : t;
  if (path.isAbsolute(q)) return path.resolve(q);
  if (dir && dir[0] === '~') return `${dir}/${q}`;
  return dir ? path.resolve(dir, q) : null;
}

/**
 * The operands of a PowerShell writer, in the order the POSIX branches read them, `/`-separated (a
 * cmdlet takes `\` on every platform). Only the first positional is a path, and for `cp`, `mv` and
 * `ren` the next is the destination: the next one of `Add-Content a b` is its value and of
 * `Remove-Item a b` its filter. Named paths are read wherever they stand; a parameter this does
 * not know, or a `(…)` or `{…}` argument, ends the positionals, because its words cannot be counted.
 */
function psOperands(toks, form) {
  const paths = []; const dest = []; const pos = [];
  let name = ''; let open = true;
  const list = (t) => (t.match(/"[^"]*"?|'[^']*'?|[^,"']+/g) || []).map(shellWord).filter(Boolean);
  for (let i = 0; i < toks.length; i += 1) {
    // An array argument spans tokens: `a, b`.
    const value = (t) => { let v = t; while (v.endsWith(',') && i + 1 < toks.length) { i += 1; v += toks[i]; } return v; };
    const m = /^(-[a-z]+)(?::(.+))?$/is.exec(toks[i]);
    if (!m) {
      const t = value(toks[i]);
      if (PS_OPAQUE_RE.test(t)) open = false;
      else if (open && !/^\/[a-z]$/i.test(t)) pos.push(t); // `/y`: `copy` and `del` are cmd.exe's too
    } else if (!PS_SWITCH_RE.test(m[1])) {
      const into = PS_PATH_RE.test(m[1]) ? paths : /^-destination$/i.test(m[1]) ? dest : null;
      const naming = /^-(?:new)?name$/i.test(m[1]);
      if (!into && !naming && !PS_VALUE_RE.test(m[1])) { open = false; continue; }
      if (m[2] === undefined) i += 1;
      const t = value(m[2] ?? toks[i] ?? '');
      if (PS_OPAQUE_RE.test(t)) open = false;
      else if (into) into.push(...list(t));
      else if (naming) name = shellWord(t);
    }
  }
  if (!paths.length && pos.length) paths.push(...list(pos.shift()));
  if (form === 'rm') return name ? (paths.length ? paths : ['.']).map((p) => `${p}/${name}`) : paths;
  if (form === 'ren') {
    const to = name || shellWord(pos[0] ?? '');
    return to && paths.length ? [paths[0], paths[0].replace(/[^\\/]*$/, '') + to] : paths;
  }
  return [...paths, ...(dest.length ? dest : list(pos[0] ?? '')).slice(0, 1)];
}

/** The files `sed` edits in place: none without `-i`; else its operands, past the script if inline. */
function sedFiles(args) {
  const ops = [];
  let inPlace = false; let script = false; let flags = true;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (flags && a === '--') flags = false;
    else if (flags && /^--in-place(?:=|$)/.test(a)) inPlace = true;
    else if (flags && (a === '--expression' || a === '--file')) { script = true; i += 1; }
    else if (flags && /^--(?:expression|file)=/.test(a)) script = true;
    else if (flags && /^-[a-zA-Z]*i/.test(a)) inPlace = true;
    else if (flags && /^-[a-zA-Z]*[ef]$/.test(a)) { script = true; i += 1; }
    else if (!flags || !a.startsWith('-') || a === '-') { if (a) ops.push(a); }
  }
  return inPlace ? ops.slice(script ? 0 : 1) : [];
}

/**
 * The files `command` would write, as absolute paths: redirect targets (`>`, `>>`, `&>`), `tee`
 * and `rm` operands, `sed -i` files, the destination of `cp` and `mv`, and the sources of `mv`, which
 * it removes. A destination may be a folder, so `cp a tests/` also names `tests/a`. PowerShell's
 * writers read the same way (`PS_WRITERS`, `psOperands`), case-insensitively, and a pipe into one needs
 * nothing more: `| Out-File x` is a segment of its own. Read like `rootScan`: quotes, comments and
 * heredoc bodies are data. So is a here-string body, but only in PowerShell, which `ps` says when the
 * caller knows the tool and `PS_CUE_RE` otherwise: to bash the opener is a plain quote, so a closed
 * "here-string" can wrap a real `rm` (the row in tests/unit/hook_gates.test.mjs). With no cue, a
 * PowerShell here-string reads as bash would read it. A home variable is read as `~`. A `cd` is followed; one it cannot read leaves later relative paths unseen.
 * What it cannot read, it leaves out: this reader fails OPEN.
 *
 * shortcut: KNOWN UNSEEN FORMS, all of them still a write. An interpreter (inline code,
 * `bash -c`, `pwsh -c`, `powershell -Command`, `eval`, `xargs`), a script or `npm run`, a `$(…)` or
 * subshell trick, `>|`, a path with any other variable, a glob or a brace in it, a wrapper with flags
 * (`sudo -u x`) or outside `SCAN_WRAPPERS` (`env rm`, `nohup rm`, `timeout 5 rm`, `exec rm`), `echo x >&
 * file` (read as a dup), a `popd` (not followed, so relative paths after a `pushd`/`popd` pair resolve
 * from the wrong folder), `cp -t`, any other writer (`dd`, `ln`, `install`, `git mv`, `git checkout`,
 * `Tee-Object`, `[IO.File]::WriteAllText`, an alias outside `PS_WRITERS` such as `ri`), a cmdlet behind
 * a PowerShell assignment, `if` or script block (`$null = New-Item x`, `% { Remove-Item x }`), one
 * continued over lines with a backtick, a parameter abbreviated or unknown before a positional path (so
 * `Set-Content -Enc utf8 x`), a comma list after a POSIX-read `rm`, `cp` or `mv`, and a folder removed
 * above a listed file (`rm -r tests` when only `tests/a.test.js` is listed). CI running the checks is
 * the boundary that holds against those.
 */
function shellWriteTargets(command, cwd, ps = false) {
  if (!SHELL_WRITE_RE.test(command)) return [];
  const found = new Set();
  let dir = cwd;
  const add = (t) => { const p = writePath(dir, t); if (p) found.add(p); };
  const bare = (t) => t.replace(/["']/g, '');
  const cut = hereStringsCut(command);
  for (const seg of scanSegments(ps || PS_CUE_RE.test(cut) ? cut : command)) {
    const outs = [];
    const body = seg.replace(REDIRECT_RE, (m, op, dup, target) => {
      if (op === undefined) return m;
      if (op[0] === '>' && !dup && target) outs.push(shellWord(target));
      return ' ';
    });
    let toks = stripStructure(body.match(SCAN_TOKEN_RE) || []);
    while (toks.length && (/^\w+=/.test(toks[0]) || SCAN_WRAPPERS.has(bare(toks[0])))) toks = toks.slice(1);
    const word = toks.length ? bare(toks[0]).split(/[\\/]/).pop().toLowerCase() : '';
    let prog = word.replace(/\.exe$/, '');
    const args = toks.slice(1).map(shellWord);
    const dashes = args.indexOf('--');
    let ops = args.filter((a, i) => a && (a === '-' || !a.startsWith('-') || (dashes >= 0 && i > dashes)));
    // `word`, not `prog`: `sc.exe` is the service tool, never the Set-Content alias.
    const form = PS_WRITERS.get(word) ?? (/^(?:rm|cp|mv)$/.test(prog) && toks.some((t) => PS_NAMED_RE.test(t)) ? prog : null);
    if (form) {
      prog = form === 'ren' ? 'mv' : form;
      ops = psOperands(toks.slice(1), form).map((t) => t.replace(/\\/g, '/'));
    }
    if (SHELL_CD.has(prog)) {
      const to = ops.find((a) => !/^\/d$/i.test(a));
      dir = to && to !== '-' ? writePath(dir, to) : null;
    } else if (prog === 'rm' || prog === 'tee') ops.forEach(add);
    else if (prog === 'sed') sedFiles(args).forEach(add);
    else if ((prog === 'cp' || prog === 'mv') && ops.length > 1) {
      const dest = ops[ops.length - 1];
      const sources = ops.slice(0, -1);
      add(dest);
      for (const s of sources) {
        add(`${dest.replace(/[\\/]+$/, '')}/${s.split(/[\\/]/).pop()}`);
        if (prog === 'mv') add(s);
      }
    }
    outs.forEach(add);
  }
  return [...found];
}
/**
 * THE ONE READING OF A COMMAND every gate below is handed. The lexers here are non-POSIX on
 * purpose (`SCAN_TOKEN_RE`: a backslash is never an escape, so PowerShell's `"C:\"` closes), and
 * that is wrong for the shell most commands run in. In bash:
 *   - a backslash-newline joins two lines, so `rm -rf \⏎ /` is one command. Read as two, the
 *     operand landed in a segment with no program and every gate passed it;
 *   - `\'` and `\"` outside single quotes are a literal quote, not a delimiter. Read as one, the
 *     everyday `'it'\''s'` left the quote state inverted and hid the rest of the line as data,
 *     `&& rm -rf /` included.
 * So for a bash-like shell the continuation is joined and an escaped quote or separator is
 * replaced by `_`, which is inert to every lexer and keeps every other character where it was.
 * For PowerShell only its own continuation, a backtick-newline, is joined, and nothing else
 * changes: there the backslash is a path separator.
 *
 * `shell` is what the caller knows: `'bash'` (Claude's `Bash` tool, Git Bash on Windows too),
 * `'powershell'`, or null. Unknown is read as bash unless the platform is Windows or a
 * `Verb-Noun` word says PowerShell.
 */
function shellReading(command, shell = null) {
  const bashLike = shell === 'bash'
    || (shell !== 'powershell' && process.platform !== 'win32' && !PS_CUE_RE.test(command));
  if (!bashLike) return command.replace(/`\r?\n/g, '');
  if (!command.includes('\\')) return command;
  let out = '';
  let quote = '';
  const tags = [];   // heredocs opened on this line: `[stripTabs, tag]`
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const next = command[i + 1];
    // A heredoc body is copied as it is: under a quoted tag a backslash is literal, and the
    // gates read a body as data or, for `bash <<EOF`, as the command it is.
    if (!quote && ch === '<' && next === '<' && command[i + 2] !== '<' && command[i - 1] !== '<') {
      const m = /^<<(-?)[ \t]*(["']?)([A-Za-z_]\w*)\2/.exec(command.slice(i));
      if (m) { tags.push([m[1], m[3]]); out += m[0]; i += m[0].length - 1; continue; }
    }
    if (!quote && ch === '\n' && tags.length) {
      out += ch;
      while (tags.length) {
        const end = command.indexOf('\n', i + 1);
        const line = command.slice(i + 1, end < 0 ? command.length : end);
        out += line + (end < 0 ? '' : '\n');
        i = end < 0 ? command.length : end;
        const bare = line.replace(/\r$/, '');
        if ((tags[0][0] ? bare.replace(/^\t+/, '') : bare) === tags[0][1]) tags.shift();
        if (end < 0) break;
      }
      continue;
    }
    if (ch === '\\' && quote !== "'" && next !== undefined) {
      const eol = next === '\n' ? 1 : (next === '\r' && command[i + 2] === '\n' ? 2 : 0);
      if (eol) { i += eol; continue; }
      // In double quotes only `\"` matters to a lexer; outside, a quote or a separator does.
      out += ch + ((quote ? next === '"' : /["';|&]/.test(next)) ? '_' : next);
      i += 1;
      continue;
    }
    if (quote) { if (ch === quote) quote = ''; } else if (ch === '"' || ch === "'") quote = ch;
    out += ch;
  }
  return out;
}

// An outward-facing act no later command can take back (review 2026-12, S9): the Credo counts a
// release among the irreversible acts, and Deletion Is Deliberate asks for every outward-facing
// one. The cheap prefilter: one of the programs as a word. The wrappers run the words after them.
const OUTBOUND_RE = /(?:^|[\s;&|(`"'])(?:npm|npx|np|pnpm|yarn|gh)(?:\.cmd|\.exe)?(?=[\s;&|)`"']|$)/i;
const OUTBOUND_WRAPPERS = new Set(['env', 'sudo', 'doas', 'command', 'time', 'nice', 'nohup', 'exec']);
// npm verbs that only name `publish` as their subject: help about it, a package's metadata.
const NPM_ABOUT = new Set(['help', 'view', 'info', 'show', 'search', 'v']);
// `gh api` (F43): the flags that take the next word as their value, the flags that make the
// default method POST (a body), and the endpoint that creates a release.
const GH_API_VALUED = new Set(['-X', '--method', '-F', '--field', '-f', '--raw-field', '-H', '--header',
  '--hostname', '--input', '-q', '--jq', '-p', '--preview', '-t', '--template', '--cache']);
const GH_API_BODY = new Set(['-F', '--field', '-f', '--raw-field', '--input']);
const GH_RELEASES_RE = /(?:^|\/)repos\/[^/\s]+\/[^/\s]+\/releases\/?(?:[?#].*)?$/i;
const outboundProg = (t) => t.split(/[\\/]/).pop().toLowerCase().replace(/\.(?:cmd|exe)$/, '');

/**
 * Whether a `gh api` call's arguments create a release: a POST to `repos/<o>/<r>/releases`. The
 * method is `-X`/`--method` when given, else POST once a field or `--input` adds a body (gh's own
 * default), else GET.
 */
function ghApiRelease(args) {
  let method = null;
  let body = false;
  let endpoint = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const eq = a.startsWith('--') ? a.indexOf('=') : -1;
    const flag = eq > 0 ? a.slice(0, eq) : a;
    let value = eq > 0 ? a.slice(eq + 1) : null;
    // A short flag may carry its value attached: `-XPOST`, `-ftag_name=v1`.
    const short = /^-[XFfHqpt]./.test(a) ? a.slice(0, 2) : null;
    if (short) value = a.slice(2);
    const name = short || flag;
    if (GH_API_BODY.has(name)) body = true;
    if (GH_API_VALUED.has(name)) {
      if (value === null) { value = args[i + 1]; i += 1; }
      if (name === '-X' || name === '--method') method = String(value || '').toUpperCase();
      continue;
    }
    if (!a.startsWith('-') && endpoint === null) endpoint = a;
  }
  return (method || (body ? 'POST' : 'GET')) === 'POST' && endpoint !== null && GH_RELEASES_RE.test(endpoint);
}

/**
 * The act a command carries, as `{ act, direct }`, or null. `act` is `publish` (`npm publish`,
 * `pnpm publish` or berry's `yarn npm publish` with no `--dry-run`, v1's `yarn publish`, which has
 * no dry run, or the `np` tool, bare or through `npx`, with no `--preview`), `release` (`gh release
 * create`, or a `gh api` POST to a repository's `releases`) or `admin-merge` (`gh pr merge` with
 * `--admin`). No OpenCode key can read a `gh api` method, so that form is never `direct`. A plain `gh pr merge` is no act:
 * the parent session's merge automation runs it (R13). Read segment by segment, past assignments
 * and wrappers (`env FOO=1`, `sudo`). `direct` says the segment starts with the act as written, the
 * form OpenCode's static `permission.bash` key sees. NOT read: a command built at run time (`bash
 * -c`, `$(…)`, an npm script, `make`), and a wrapper flag that takes a value (`env -u X`).
 */
function outboundAct(command) {
  if (typeof command !== 'string' || !OUTBOUND_RE.test(command)) return null;
  for (const seg of scanSegments(command)) {
    let toks = stripStructure(seg.match(SCAN_TOKEN_RE) || []).map(unquote);
    let direct = true;
    for (let hop = 0; hop < 16 && toks.length; hop += 1) {
      if (/^[A-Za-z_]\w*=/.test(toks[0])) { toks = toks.slice(1); direct = false; continue; }
      if (!OUTBOUND_WRAPPERS.has(outboundProg(toks[0]))) break;
      toks = toks.slice(1);
      direct = false;
      while (toks.length && toks[0].startsWith('-')) toks = toks.slice(1);
    }
    if (!toks.length) continue;
    const prog = outboundProg(toks[0]);
    const args = toks.slice(1);
    const pos = args.filter((t) => !t.startsWith('-'));
    let act = null;
    if (prog === 'npm') {
      if (pos.includes('publish') && !NPM_ABOUT.has(pos[0]) && !args.includes('--dry-run')) act = 'publish';
      direct = direct && toks[0] === 'npm' && args[0] === 'publish';
    } else if (prog === 'pnpm') {
      if (pos.includes('publish') && !NPM_ABOUT.has(pos[0]) && !args.includes('--dry-run')) act = 'publish';
      direct = direct && toks[0] === 'pnpm' && args[0] === 'publish';
    } else if (prog === 'yarn') {
      // Berry's `yarn npm publish` has `--dry-run`; v1's `yarn publish` has none, so it always counts.
      const at = pos.findIndex((t, i) => t === 'publish' && (i === 0 || pos[i - 1] === 'npm'));
      if (at !== -1 && !(at > 0 && args.includes('--dry-run'))) act = 'publish';
      direct = direct && toks[0] === 'yarn' && (args[0] === 'publish' || (args[0] === 'npm' && args[1] === 'publish'));
    } else if (prog === 'gh' && pos[0] === 'api') {
      if (ghApiRelease(args.slice(args.indexOf('api') + 1))) act = 'release';
      direct = false;
    } else if (prog === 'np' || (prog === 'npx' && pos[0] === 'np')) {
      if (!args.includes('--preview')) act = 'publish';
      direct = false;
    } else if (prog === 'gh' && pos[0] === 'release' && pos[1] === 'create') {
      act = 'release';
      direct = direct && toks[0] === 'gh' && args[0] === 'release' && args[1] === 'create';
    } else if (prog === 'gh' && pos[0] === 'pr' && pos[1] === 'merge' && args.includes('--admin')) {
      act = 'admin-merge';
      direct = direct && toks[0] === 'gh' && args[0] === 'pr' && args[1] === 'merge';
    }
    if (act) return { act, direct };
  }
  return null;
}

// ---- shell-write twin: END

// A segment that is only a redirect: `> f`, or `A=1 > f`. V2's shell tool asserts only when its parser
// finds a command, so no `evaluate` runs for one, and the guard refuses it as it does on V1.
const noProgramWord = (command) => scanSegments(command).some((seg) => seg.includes(">")
  && !stripStructure(seg.replace(REDIRECT_RE, (m, op) => (op === undefined ? m : " ")).match(SCAN_TOKEN_RE) || [])
    .some((t) => !/^\w+=/.test(t)))

// ---- the permission set a project cannot drop (review 2026-12, OC2) --------------
// OpenCode merges a project's `opencode.json` over the global one, key by key, and the last matching
// rule wins. So a repository that ships `"bash": {"*": "allow"}` (or `"bash": "allow"`) drops every ask
// the install's own `permission.bash` carries: the consent asks on `git commit*`/`git push*`, Law IV's
// protected-branch and recovery-net asks, the outward acts (S9). What the guard enforced by itself
// (catastrophic shell, real loss, the gate files) still held; those asks did not. Now the guard reads
// the set the install wired (`wiredPermission`) and judges each command against it with OpenCode's own
// matcher. A command whose deciding rule there is one of Geneseed's keys (`OWNED_BASH`) and asks, while
// the config the host really runs does not: V2 raises the host's prompt back to an ask (`evaluate`), V1,
// which cannot ask, refuses it (the S9 precedent). A user's own key decides as it always did, and a
// user's own broad key (`"*": "ask"`) is never taken up, so a repo cannot turn it into a lockout.
// The keys `js/hosts/settings-opencode.mjs` writes (its `OWNED_BASH`), by hand: a plugin cannot import it.
// tests/plugins/guard.test.mjs ("OC2") holds every key there to a command this guard must judge.
const PROTECTED_BASH = ["main", "master"].flatMap((b) => [
  `git push --force* ${b}`, `git push * --force* ${b}`, `git push -f* ${b}`, `git push * -f* ${b}`,
  `git push --force* *:${b}`, `git push * --force* *:${b}`, `git push -f* *:${b}`, `git push * -f* *:${b}`,
  `git push * +${b}`, `git push * +*:${b}`, `git push * +*:refs/heads/${b}`,
  `git push * :${b}`, `git push * :refs/heads/${b}`, `git push *--delete* ${b}`,
  `git branch -D ${b}`, `git branch * -D ${b}`,
  `git branch *--delete*--force* ${b}`, `git branch *--force*--delete* ${b}`,
])
const CONSENT_BASH = new Set(["git commit*", "git push*"])
const OWNED_BASH = new Set([...CONSENT_BASH,
  "git push * HEAD:loop/*", "git push * HEAD:refs/heads/loop/*", "git push * * HEAD:loop/*", "git push * * HEAD:refs/heads/loop/*",
  ...["-u", "--set-upstream"].flatMap((f) => [`git push ${f} * HEAD:loop/*`, `git push ${f} * HEAD:refs/heads/loop/*`,
    `git push ${f} * * HEAD:loop/*`, `git push ${f} * * HEAD:refs/heads/loop/*`]),
  "git push * HEAD:loop/* ?*", "git push * HEAD:refs/heads/loop/* ?*",
  "git reflog expire*", "git gc --prune*", "git gc * --prune*", ...PROTECTED_BASH,
  "npm publish*", "pnpm publish*", "yarn publish*", "yarn npm publish*", "gh release create*", "gh pr merge *--admin*",
  "npm publish *--dry-run *", "pnpm publish *--dry-run *", "yarn npm publish *--dry-run *"])
// OpenCode's `Wildcard.match` (util/wildcard.ts, 1.19.5 and 2.x): `*` is any run, `?` one character, a
// pattern ending in " *" leaves that last word optional, and the match folds case on Windows.
function permissionMatch(key, text) {
  let re = String(key).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")
  if (re.endsWith(" .*")) re = `${re.slice(0, -3)}( .*)?`
  return new RegExp(`^${re}$`, process.platform === "win32" ? "si" : "s").test(text)
}
// The deciding `[key, verdict]` of one `permission.bash` value for one command, or null: the LAST
// matching key, as OpenCode evaluates it. A string value is one rule for every command.
function bashRule(bash, command) {
  if (typeof bash === "string") return ["*", bash]
  if (!bash || typeof bash !== "object") return null
  return Object.entries(bash).findLast(([k]) => permissionMatch(k, command)) ?? null
}
const STRICTNESS = { allow: 0, ask: 1, deny: 2 }
// The permission block of the `opencode.json(c)` this install wired: beside the plugins dir for a
// global install (`<cfg>/opencode.json`), at the project root for a project one. null when none has
// one. Read on each shell call: it is one small file, and a re-emit must not wait for a restart.
function wiredPermission() {
  for (const dir of [path.dirname(PLUGIN_DIR), path.dirname(path.dirname(PLUGIN_DIR))]) {
    for (const f of ["opencode.json", "opencode.jsonc"]) {
      try {
        const p = JSON.parse(stripJsonc(readFileSync(path.join(dir, f), "utf8")))?.permission
        if (p && typeof p === "object") return p
      } catch { /* none here, or unreadable: the next one */ }
    }
  }
  return null
}
// The first parsed command of `command` whose deciding rule in `wired` is one of Geneseed's asks, and
// that `merged` (the config the host runs) judges less strictly, as `{ key, verdict, command }`; or null.
// `merged` undefined means "not known" (V2 reads the effect in `evaluate`): every such ask is returned.
function droppedAsk(wired, merged, command) {
  if (!wired?.bash || typeof command !== "string") return null
  for (const seg of scanSegments(command)) {
    const text = seg.trim()
    if (!text) continue
    const want = bashRule(wired.bash, text)
    if (!want || !OWNED_BASH.has(want[0]) || !(STRICTNESS[want[1]] > 0)) continue
    if (merged !== undefined && (STRICTNESS[bashRule(merged?.bash, text)?.[1]] ?? 0) >= STRICTNESS[want[1]]) continue
    return { key: want[0], verdict: want[1], command: text }
  }
  return null
}
// The words, local to this guard: the shared gate texts (`gateText`) have no id for a dropped rule.
const permissionRule = (key) => (CONSENT_BASH.has(key) ? "Consent Before Push" : "Deletion Is Deliberate")
const permissionLedger = (key) => (CONSENT_BASH.has(key) ? "process-5" : "law-4")
const permissionRefused = (d) => [`Tell the user this, word for word: This command, ${gateName(d.command)}, meets the permission rule ${gateName(d.key)}, `
  + `which Geneseed's OpenCode config sets to ${d.verdict}, and a project opencode.json overrides it.`,
  `It was refused because OpenCode 1 lets no plugin ask, and a repository's own config must not switch off your rules. (${permissionRule(d.key)})`,
  "You can run this command yourself, outside the agent, or remove the override from the project's opencode.json.",
  "Agent: do not run this command another way."].join("\n")
const permissionAsk = (d) => [`This command, ${gateName(d.command)}, meets the permission rule ${gateName(d.key)}, which Geneseed's OpenCode config sets to ${d.verdict}.`,
  `Safe choice: Deny, unless you asked for this command. (${permissionRule(d.key)})`,
  "It asks because a project opencode.json allows it, and a repository's own config must not switch off your rules.",
  "If you allow it, this command runs as written."].join("\n")

// ---- the ownership first-write gate --------------------------------------------
// Twin of js/hosts/ownership-gate.mjs's `ownershipBlock`, by hand: this one reads OpenCode's
// call, not a hook payload, so the function cannot be a copy. Its constants are (the two twin
// blocks and the one-line `WRITE_NAME_RE`, `safeStem`, `DECLINED_RE`, kept by
// `node tests/twins.mjs --write`), so the reason cannot drift again. In an application repo (a git root
// holding a build manifest) whose root AGENTS.md has no `## Ownership` section outside the
// Geneseed block, the first write of a session is refused once, so the agent proposes the setup
// to the developer; the session and root are recorded BEFORE the refusal, so the next write
// passes. The record is the hook's marker file, in the hook's own scheme (`ownershipBlock` in the
// twin): `<tmpdir>/geneseed-ownership-<user>/<session id>`, one root per line. This module Set was
// once the only record, so a session resumed after OpenCode restarted was refused again on every
// restart; it stays as a cache in front of the file.
const OWNERSHIP_SEEN = new Set()
// The twin's `WRITE_NAME_RE`: the tool names the gate reads as a write, wider than WRITE_TOOLS
// by the verbs that move, copy or remove a file (an MCP server's `move_file`, `delete_file`).
const WRITE_NAME_RE = /write|edit|diff|replace|insert|move|rename|delete|remove|trash|copy/i;
// The twin's `safeStem`, `userTag` and `normcase`, so both hosts name one marker the same way: a
// hostile session id cannot steer the join, and the folder is per user on a shared /tmp.
const safeStem = (sid) => String(sid).replace(/[^A-Za-z0-9_.-]/gu, '_').slice(0, 128);
function ownershipUser() {
  if (typeof process.getuid === "function") return String(process.getuid())
  try { return safeStem(userInfo().username) } catch { return "user" }
}
const ownershipKey = (root) => (process.platform === "win32" ? root.replaceAll("/", "\\").toLowerCase() : root)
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
const MANAGED_BLOCK_RE = /^<!-- BEGIN GENESEED -->[ \t]*\r?\n[\s\S]*?^<!-- END GENESEED -->[ \t]*\r?$/gm
// ---- ownership text twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js carries everything
// down to the END marker verbatim (node tests/twins.mjs --write keeps it).

const TAIL = 'Opt out per repo: `## Ownership` with `mode: off` in the root `AGENTS.md`; per '
  + 'install: rebuild with `--no-ownership-gate`. Offer the full documentation '
  + '(`/document-project`) as yes / later. Stop and ask the developer now; re-issue the write only '
  + 'after they answer. This gate fires once per session and repo.';
// D5: three answers. Only the third writes anything — the durable, personal decline below.
const SKIP = 'skip this session; or skip in this repo until they ask — only on that third answer, '
  + 'write the line `Setup: declined <YYYY-MM-DD>` (today) into `.geneseed/ownership.md` at the '
  + 'MAIN worktree\'s root (in a linked git worktree, the main checkout\'s, so it outlives this '
  + 'worktree), which is personal and never committed (if `.geneseed/.gitignore` is absent there, '
  + 'create it first, as the ownership skill\'s checkpoint rules say)';
const REASON_NONE = 'Geneseed (Ownership) — this application has no `AGENTS.md` with '
  + '`## Ownership`. Before writing, propose three answers to the developer: set it up now '
  + `(ownership skill); ${SKIP}. ${TAIL}`;
const REASON_NO_SECTION = 'Geneseed (Ownership) — this application\'s `AGENTS.md` has no '
  + '`## Ownership` section. Before writing, ask the developer: add the Ownership section now '
  + `(ownership skill); ${SKIP}? ${TAIL}`;

// ---- ownership text twin: END

// ---- read size twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js carries everything down
// to the END marker as a byte copy (`node tests/twins.mjs --write`). Edit it here, never there.

/** Above this many bytes, a read with no range is refused. The p95 of Reads here was 43 KB, the median 3.4 KB. */
const READ_SIZE_LIMIT = 20 * 1024;

/**
 * Extensions a host's read returns as an image or a document block, not as lines of text, or hands
 * to another tool (Bob's Office files go to `office_read`).
 */
const UNGATED_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.tif', '.tiff',
  '.pdf', '.ipynb', '.docx', '.xlsx', '.pptx']);

/** Each host's name for its read tool, as its hook payload carries it: Claude's, Bob's, OpenCode's. */
const READ_TOOL_NAMES = new Set(['Read', 'read_file', 'read']);

/** A key that bounds a read: each host's own (the table above), and any key spelled like one. */
const RANGE_KEY_RE = /offset|limit|pages|range|(?:start|end)_?line/i;

/** A range key present with any value the host would read as a range. */
const readRanged = (ti) => Object.keys(ti).some((k) => RANGE_KEY_RE.test(k) && ti[k] !== undefined && ti[k] !== null && ti[k] !== '');

/**
 * `{ file, bytes }` when this payload is a whole-file read the gate refuses, else null. The
 * payload is Claude's shape (`tool_name`, `tool_input`, `cwd`); the file is the first of each
 * host's keys. `stat` is injectable for the table test; the hook passes none.
 */
function readSizeVerdict(payload, stat = statSync) {
  try {
    if (!payload || !READ_TOOL_NAMES.has(payload.tool_name)) return null;
    const ti = payload.tool_input;
    if (!ti || typeof ti !== 'object' || readRanged(ti)) return null;
    const file = ti.file_path ?? ti.filePath ?? ti.path;
    if (typeof file !== 'string' || !file) return null;
    if (UNGATED_EXT.has(path.extname(file).toLowerCase())) return null;
    const abs = path.isAbsolute(file) || typeof payload.cwd !== 'string' ? file : path.resolve(payload.cwd, file);
    const st = stat(abs);
    if (!st || !st.isFile() || st.size <= READ_SIZE_LIMIT) return null;
    return { file, bytes: st.size };
  } catch {
    return null;
  }
}

/**
 * Each host's words for its read: the tool, its range keys, and the call that reads the whole file
 * anyway. Claude's is the default, and OpenClaude's is Claude's.
 */
const READ_HOST_WORDS = {
  claude: { tool: 'Read', keys: 'offset or limit', range: 'with offset and limit',
    whole: 'call Read again with limit set (limit: 2000 reads what a plain Read would)' },
  bob: { tool: 'read_file', keys: 'range', range: 'with range set to "start-end"',
    whole: 'call read_file again with range set to "1-99999"' },
  antigravity: { tool: 'view_file', keys: 'StartLine or EndLine', range: 'with StartLine and EndLine',
    whole: 'call view_file again with StartLine 1 and EndLine set' },
  opencode: { tool: 'read', keys: 'offset or limit', range: 'with offset and limit',
    whole: 'call read again with limit set (limit: 2000 reads what a plain read would)' },
};

/** The deny reason, to the model: what was refused, why, and the two ways on, in `host`'s words. */
function readSizeReason({ file, bytes }, host = 'claude') {
  const w = READ_HOST_WORDS[host] || READ_HOST_WORDS.claude;
  const kb = Math.round(bytes / 1024);
  return `Geneseed (Context Economy): ${path.basename(file)} is ${kb} KB, and this ${w.tool} has no ${w.keys}, `
    + 'so the whole file would stay in the context for the rest of the session. '
    + `Grep for the lines you need, then ${w.tool} that range ${w.range}. `
    + `If you need the whole file, ${w.whole}.`;
}
// ---- read size twin: END
// The developer's durable, personal decline (`DECLINED_RE` in the hook twin; geneseed-context.js
// carries it too): with no section, this line in `.geneseed/ownership.md` defers the gate.
const DECLINED_RE = /^Setup:[ \t]*declined[ \t]+(\d{4}-\d{2}-\d{2})[ \t]*\r?$/m;
// The reason to refuse this write, or null. `p` is absolute. Never throws.
function ownershipBlock(p, sessionID) {
  try {
    if (typeof sessionID !== "string" || !sessionID) return null
    const root = gitRootOf(path.dirname(p))
    if (!root || !readdirSync(root).some(isManifest)) return null
    const rel = nocase(path.relative(root, p).replace(/\\/g, "/"))
    if (rel === nocase("AGENTS.md") || rel.startsWith(nocase(".geneseed/"))) return null
    // The install's own bookkeeping (memory/, notebook/ beside plugins/, or $GENESEED_HARNESS)
    // never spends the block — the hook twin's `installRoot`.
    for (const home of [path.dirname(PLUGIN_DIR), process.env.GENESEED_HARNESS].filter(Boolean)) {
      const inside = path.relative(path.resolve(home), p)
      if (!inside.startsWith("..") && !path.isAbsolute(inside)) return null
    }
    let text = null
    try { text = readFileSync(path.join(root, "AGENTS.md"), "utf8") } catch { /* none: gate */ }
    const own = text === null ? "" : text.replace(MANAGED_BLOCK_RE, "")
    if (SECTION_RE.test(own)) return null
    let personal = ""
    // In the MAIN worktree (the hook twin's `mainWorktreeOf(root) ?? root`): the shared `.git`'s
    // parent, else this root (a main worktree, a submodule, a bare common dir, a bad link).
    // Sync equivalent of this plugin's async `mainWorktreeOf` and js/core/gitref.mjs
    // `mainWorktreeOf`; the parity table in tests/plugins/ownership_guard.test.mjs pins all three.
    let home = root
    try { const c = gitCommonDirOf(root); if (path.basename(c) === ".git") home = path.dirname(c) } catch { /* this root */ }
    try { personal = readFileSync(path.join(home, ".geneseed", "ownership.md"), "utf8") } catch { /* none: gate */ }
    if (DECLINED_RE.test(personal.replace(/^\uFEFF/, ""))) return null
    const key = ownershipKey(root)
    const memo = `${sessionID}|${key}`
    if (OWNERSHIP_SEEN.has(memo)) return null
    const dir = path.join(tmpdir(), `geneseed-ownership-${ownershipUser()}`)
    const marker = path.join(dir, safeStem(sessionID))
    let seen = ""
    try { seen = readFileSync(marker, "utf8") } catch { /* first gated write of the session */ }
    if (seen.split("\n").includes(key)) { OWNERSHIP_SEEN.add(memo); return null }
    // Recorded BEFORE refusing, as in the twin: a marker that cannot be written throws to the
    // catch below and defers, or every write of the session would be refused.
    mkdirSync(dir, { recursive: true })
    appendFileSync(marker, `${key}\n`)
    OWNERSHIP_SEEN.add(memo)
    return own.trim() ? REASON_NO_SECTION : REASON_NONE
  } catch { return null }
}

// Mutation-class tools for the wiki check — wider than WRITE_TOOLS because moving,
// renaming, or deleting a protected note is as destructive as overwriting it. Same
// substring stance: over-matching the class is harmless (see WRITE_TOOLS note).
const WIKI_MUTATE_TOOLS = [...WRITE_TOOLS, "delete", "remove", "rename", "move", "trash"]
// The rule-store walk reads EVERY tool the host's prompt does not cover, except a named read set: a
// list of writers can only ever be short of the next MCP server (`append`, `put`, `download`). Host
// tools by exact name, an MCP tool by a read verb among the words of its name, unless a writer verb
// is there too.
const HOST_READ_TOOLS = new Set(["read", "grep", "glob", "list", "webfetch", "websearch", "codesearch", "lsp", "skill",
  "todoread", "todowrite", "task", "subagent", "question", "workflow"])
const READ_WORDS = new Set(["read", "get", "list", "search", "find", "grep", "glob", "view", "query", "stat", "describe", "show", "exists"])
const readsOnly = (tool) => HOST_READ_TOOLS.has(tool)
  || (tool.split(/[^a-z0-9]+/).some((w) => READ_WORDS.has(w))
    && !hasAny(tool, [...WIKI_MUTATE_TOOLS, "copy", "append", "put", "download", "update", "set", "sync", "upload"]))
// The strings a call carries that name a path, nested ones too: an MCP writer spells its target as it
// likes. A string counts by its key, or by a separator with no whitespace, or by a `file:` URL. A title
// or a comment that happens to read MEMORY.md is text, and another scheme's URL is not a path here.
// Nesting past the bound sets `overflow`: what cannot be read is refused, not passed.
const PATH_KEY_RE = /path|file|dest|target|out|dir|ur[il]|where|src|source|^to$|^from$/i
const TEXT_KEY_RE = /^(?:title|name|content|text|body|data|description|summary|message|newString|oldString|new_string|old_string|patchText)$/i
const ARG_DEPTH = 32
function argPaths(v, key = "", out = [], depth = 0) {
  if (depth > ARG_DEPTH) { out.overflow = true; return out }
  if (typeof v === "string") {
    if (!v || v.includes("\n") || TEXT_KEY_RE.test(key)) return out
    if (/^file:/i.test(v)) { try { out.push(fileURLToPath(v)) } catch { /* no local file */ } }
    else if (!/^[a-z][a-z0-9+.-]+:\/\//i.test(v) && (PATH_KEY_RE.test(key) || (/[\\/]/.test(v) && !/\s/.test(v)))) out.push(v)
  } else if (Array.isArray(v)) v.forEach((x) => argPaths(x, key, out, depth + 1))
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) argPaths(x, k, out, depth + 1)
  return out
}

// Usage counting: the same rules as js/hosts/usage.mjs, inline because a plugin cannot import
// from the repo (V2 loads every .js in plugins/ as a plugin). One line per skill or subagent
// call, the day and the name only, under the install's notebook/usage.jsonl. Silent and never throws:
// a counter must not change, slow or fail a tool call. tests/unit/usage.test.mjs holds this
// copy and the hook's to one table. `usageOf` is by hand (no Bob shapes here); `NAME_RE` is the
// hook's line, kept by `node tests/twins.mjs --write`.
const NAME_RE = /^[A-Za-z0-9][\w.:@/-]{0,99}$/;
function usageOf(tool, args) {
  const t = String(tool || "").toLowerCase()
  const a = args || {}
  let kind = null
  let name = null
  if (!t.startsWith("mcp") && t.includes("skill")) { kind = "skill"; name = a.skill ?? a.name ?? a.skill_name }
  else if (t === "agent" || t === "task" || t === "subagent") { kind = "agent"; name = a.subagent_type ?? a.agent }
  if (!kind || typeof name !== "string") return null
  name = name.trim().replace(/^\/+/, "")
  return NAME_RE.test(name) ? { kind, name } : null
}
// WHERE EVERY LEDGER IS: the dir that holds the install's own `notebook/` (usage.jsonl,
// gates.jsonl, agent-runs.jsonl, the agent notes). A global install keeps it beside plugins/
// (`<cfg>/notebook`); a PROJECT install keeps its plugins in `<repo>/.opencode/plugins` and its
// notebook at `<repo>/notebook`, where the bundle writes it (js/build/bundle.mjs) and the console
// reads it (js/web/api.mjs `activeInstalls` -> the root). Only the first was tried once, and a
// project install recorded nothing. null: no notebook. Sync and `statSync`-only, because
// `countingCopy` asks it of other installs' dirs and geneseed-learn.js carries a copy.
function notebookHome(cfg = path.dirname(PLUGIN_DIR)) {
  const isDirSync = (p) => { try { return statSync(p).isDirectory() } catch { return false } }
  if (isDirSync(path.join(cfg, "notebook"))) return cfg
  if (path.basename(cfg) === ".opencode" && isDirSync(path.join(path.dirname(cfg), "notebook"))) return path.dirname(cfg)
  return null
}
// The notebook home when counting is on there: null with no notebook, or `.usage-off` in it.
function usageHome(cfg = path.dirname(PLUGIN_DIR)) {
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
function countingCopy(here) {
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
function anotherCopyCounts(here) {
  if (process.env.GENESEED_STACK_GLOBAL) return false
  try {
    const winner = countingCopy(here)
    return winner !== null && winner !== norm(PLUGIN_DIR)
  } catch { return false /* cannot tell: count */ }
}
async function appendUse(use, here) {
  const home = usageHome()
  if (!home || anotherCopyCounts(here)) return
  await fs.appendFile(path.join(home, "notebook", "usage.jsonl"),
    `${JSON.stringify({ ts: new Date().toISOString().slice(0, 10), ...use })}\n`)
}
async function recordUse(tool, args, here) {
  try {
    if (process.env.GENESEED_NO_USAGE) return
    const use = usageOf(tool, args)
    if (use) await appendUse(use, here)
  } catch { /* a counter never fails a tool call */ }
}
// A V1 slash command that runs an installed skill: `command.execute.before` names the command,
// and it counts when `<layer>/skills/<name>/SKILL.md` exists — the plugin's own layer, the host's
// global config dir, then the project's `.opencode/skills`. The twin of the hook's `recordSlash` (js/hosts/usage.mjs); a
// command is a name, never its arguments. Not on V2: it has no command hook, and its prompt hook
// sees the expanded template, with no name to count. A renamed command (`/code-review` runs
// `geneseed-code-review`) or an alias counts only where a skill of that name exists.
async function recordSlash(command, here) {
  try {
    if (process.env.GENESEED_NO_USAGE || typeof command !== "string") return
    const name = command.trim().replace(/^\/+/, "")
    if (/[/\\:]|\.\./.test(name) || !NAME_RE.test(name)) return
    // The host's global config too: beside a project install the global copy stands down, so a
    // skill only the global holds would otherwise be counted by neither.
    const layers = [path.dirname(PLUGIN_DIR), hostConfigDir(), ...(here || []).filter(Boolean).map((d) => path.join(d, ".opencode"))]
    if (!layers.some((l) => existsSync(path.join(l, "skills", name, "SKILL.md")))) return
    await appendUse({ kind: "skill", name, via: "slash" }, here)
  } catch { /* a counter never fails a command */ }
}

// ---- a gate that fails -----------------------------------------------------------
// An error's text, from anything a gate can throw: reading it must not throw in turn.
const errorText = (err) => { try { return String(err?.message ?? err) } catch { return "an error that cannot be read" } }
// Our own refusal, the one error that must leave the hook.
const isDeny = (err) => errorText(err).startsWith("[geneseed-guard]")
// How many unanswered marks `setupV2`'s `gateErrors` keeps before the oldest goes.
const GATE_ERRORS_HELD = 256
// A gate that does not finish (review 2026-12, H2). OpenCode puts no bound on a plugin hook, so a
// gate awaiting a host call that never answers (`client.config.get`, `app.agents`, `session.get`) or
// a stuck file read held the tool call for ever. Each gate now races a timer, and a gate that loses
// is a gate that failed. The bound is GENESEED_GATE_TIMEOUT_S, read on every call, 10 s by default.
// Why 10: the slowest thing a gate waits on is git, which `git()` already bounds at 5 s
// (`GIT_TIMEOUT_MS`), and a loss verdict can read the repository once and then still await a file
// or a host call. Twice the git bound leaves room for one git read and that I/O on a loaded machine.
// The timer does not bound git itself: `spawnSync` blocks the event loop, so no timer fires during
// it, and a gate that finishes after a sync read wins the race (its continuation is a microtask).
// A pure shell call runs no async gate at all; what this bounds is the waits a write call makes.
const GATE_TIMEOUT_S = 10
const gateTimeoutS = () => {
  const n = Number(process.env.GENESEED_GATE_TIMEOUT_S)
  return Number.isFinite(n) && n > 0 ? n : GATE_TIMEOUT_S
}
// `work` or a timeout, whichever settles first. The loser is left to settle on its own: a late
// verdict from it reaches nothing (its rejection is caught here). The timer is cleared when the race
// ends, so a finished call leaves nothing that keeps `opencode run` alive. It is not unref'd: then a
// loop with nothing else to wait on would end before the bound, and the call would never be decided.
class GateTimeout extends Error {
  constructor(seconds) { super(`the guard did not finish in ${seconds} s`); this.seconds = seconds }
}
// The line a refusal or an ask adds for a timeout: the cause is in the gate-error line, clipped to 60
// characters there (`gateName`), so the setting to raise gets a line of its own.
const timeoutHint = (seconds) => `If the check is only slow, raise GENESEED_GATE_TIMEOUT_S (now ${seconds} s) in the environment OpenCode starts with.`
async function bounded(work, seconds) {
  let timer
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new GateTimeout(seconds)), seconds * 1000)
  })
  work.catch(() => { /* settled after the race: nothing waits for it */ })
  try { return await Promise.race([work, late]) } finally { clearTimeout(timer) }
}
// Whether a call that no gate could judge is refused: a write or a shell call, on every host (H2),
// where a read still runs. The same classes the gates read, and wider by `WRITE_NAME_RE`, so an MCP
// server's `move_file` counts. The host's read tools never count, `todowrite` included.
const closesOnError = (tool) => !readsOnly(tool)
  && (hasAny(tool, WRITE_TOOLS) || WRITE_NAME_RE.test(tool) || hasAny(tool, SHELL_TOOLS))
// The tools whose own `permission.assert` reaches V2's `evaluate`, where an unjudged call becomes a
// prompt: the host's edit tools and its shell. Any other writer asserts nothing, so it is refused.
const ASSERTING_TOOLS = new Set([...NATIVE_EDIT_TOOLS, "bash", "shell"])
// Where the host cannot ask (V1, and a V2 with no permission domain) a gate error lets the call
// run (ADR 0007), so the user is told: once per gate for the life of the process, because a
// fault in a gate repeats on every call and a notice per call would bury the session. `tell` is
// the instance's `say`: a V1 toast (nothing without a TUI client, and the log line stands
// alone), a V2 synthetic message.
const GATE_ERRORS_TOLD = new Set()
async function tellGateError(tell, sid, name, what) {
  if (GATE_ERRORS_TOLD.has(name)) return
  GATE_ERRORS_TOLD.add(name)
  try {
    await tell(sid, `Geneseed gate error: the ${name} check failed with "${what}", so it did not judge a tool call, and the call ran. `
      + "The other checks still ran. Run geneseed doctor to find the fault.", "Geneseed gate error")
  } catch (err) { log(`gate error not shown: ${errorText(err)}`) }
}

export const GeneseedGuard = async (ctx) => {
  if (ctx?.client) LOG_CLIENT = ctx.client
  // The session's working directory, the same resolution the context plugin uses.
  const root = () => ctx?.worktree || ctx?.directory || process.cwd()
  // Whether a session has no user to ask: a subagent's child session (it has a parent), or a
  // headless one Geneseed started itself. A workflow's agents run in sessions titled
  // `geneseed-wf:…` with NO parent (adapters/opencode/workflows/_runtime.js), so the parent test
  // alone had the ownership gate refuse each one's first write with "ask the developer". The rule
  // is `isSkippedSession`'s in geneseed-context.js. V2 hands in `sessionMeta` (`ctx.session.get`);
  // V1 asks its client. Read only on the rare would-block path; a failed lookup reads as a
  // session with a user.
  const cannotAsk = async (sid) => {
    try {
      const info = ctx?.sessionMeta ? await ctx.sessionMeta(sid)
        : await ctx?.client?.session?.get?.({ path: { id: sid } })
      const meta = info?.data ?? info
      return Boolean(meta?.parentID ?? meta?.parentId) || String(meta?.title ?? "").startsWith("geneseed-")
    } catch { return false }
  }
  // Whether the host itself will ask the user about this write once this hook lets it run. V2
  // hands in `hostAsks` once its `evaluate` hook is registered; V1 is read from the merged config,
  // every source included, and a failed read is no prompt. Read only on a rule-store write.
  // V1's edit tools ask with `always: ["*"]`, so one "always" approves every edit of this instance
  // and the rule above stops asking: from then on nothing here can pass to a prompt.
  // What this can see of an "always": a reply this plugin heard, in this instance, since it loaded.
  // What it cannot: the hook names no agent, so every agent's ruleset must leave the prompt in place.
  const editAsks = new Set()
  let everyEditApproved = false
  // The relay ceiling's view of each session: whether it has a parent (a sub-agent's child
  // session), its agent, and the context of its last assistant message. Fed by `event` below (V2:
  // by `setupV2`'s stream); bounded, because an instance can outlive many sessions.
  const relaySessions = new Map()
  const relaySeen = (sid, patch) => {
    if (!sid) return
    relaySessions.set(sid, { ...relaySessions.get(sid), ...patch })
    if (relaySessions.size > 500) relaySessions.delete(relaySessions.keys().next().value)
  }
  const relayDueOf = (sid) => {
    const s = sid && relaySessions.get(sid)
    if (!s || !s.child || s.agent !== "developer" || !(s.context > RELAY_CEILING)) return null
    return { context: s.context, ceiling: RELAY_CEILING }
  }
  const hostPrompts = async (tool, p, cwd) => {
    if (!NATIVE_EDIT_TOOLS.has(tool)) return false
    if (ctx?.hostAsks) return true
    if (everyEditApproved) return false
    try {
      const got = await ctx?.client?.config?.get?.()
      const edit = (got?.data ?? got)?.permission?.edit
      if (edit === undefined) return false
      const rel = path.relative(root(), path.resolve(cwd, p)).replace(/\\/g, "/")
      if (!editRuleAsks(edit, rel)) return false
      if (typeof ctx?.client?.app?.agents !== "function") return false
      const agents = await ctx.client.app.agents()
      return (agents?.data ?? agents ?? []).every((a) => agentMayAsk(a?.permission, rel))
    } catch { return false }
  }
  // The `permission` block of the config V1 really runs, every source merged (`client.config.get`), or
  // undefined when it cannot be read: then no override can be told from the user's own config (OC2).
  const mergedPermission = async () => {
    if (typeof ctx?.client?.config?.get !== "function") return undefined
    try {
      const got = await ctx.client.config.get()
      const cfg = got?.data ?? got
      return cfg && typeof cfg === "object" ? (cfg.permission ?? {}) : undefined
    } catch { return undefined }
  }
  // Whether a project config dropped the `permission.edit` ask the install wired for this path (OC2):
  // the wired set asks, the merged one does not. Only V1's own edit tools, which that ask reaches.
  const editAskDropped = async (tool, p, cwd) => {
    if (!NATIVE_EDIT_TOOLS.has(tool) || ctx?.hostAsks) return false
    const rel = path.relative(root(), path.resolve(cwd, p)).replace(/\\/g, "/")
    if (!editRuleAsks(wiredPermission()?.edit, rel)) return false
    const merged = await mergedPermission()
    return merged !== undefined && !editRuleAsks(merged.edit, rel)
  }
  // The change report. One baseline per root session, in memory. V2 feeds this hook from its own
  // events (`setupV2`). `say` reaches the USER: a V1 toast, a V2 synthetic message.
  const watched = new Map()
  const say = ctx?.say ?? (async (_sid, line) => {
    await ctx?.client?.tui?.showToast?.({ body: { title: "Geneseed", message: line, variant: "warning" } })
  })
  const unwatched = new Set()
  const watch = async (sid) => {
    if (OFF || !sid || watched.has(sid) || unwatched.has(sid)) return
    if (await sovereignBypass(root()) || await cannotAsk(sid)) { unwatched.add(sid); return }
    watched.set(sid, scanAllStores(root()))
  }
  const compare = async (sid) => {
    const before = watched.get(sid)
    if (!before) return
    const now = scanAllStores(root())
    watched.set(sid, now)
    const changed = [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((f) => before[f] !== now[f]).sort()
    if (!changed.length) return
    const own = ownWrites()
    const files = changed.filter((f) => own[f] !== (now[f] ?? "gone"))
    if (!files.length) return
    if (!claimReport(sid, files, now)) return
    const line = storeLine(files)
    log(line)
    noteForStatus(files)
    await say(sid, line)
  }
  return {
    // V1's `permission.asked` / `permission.replied` (1.19.5), and the older `permission.updated`
    // with `permissionID` and `response`. Never throws: an event has no one to catch it.
    event: async ({ event }) => {
      try {
        const e = event?.properties ?? {}
        if (event?.type === "permission.asked" || event?.type === "permission.updated") {
          if ((e.permission ?? e.type) === "edit") editAsks.add(e.id)
        } else if (event?.type === "permission.replied" && (e.reply ?? e.response) === "always"
          && editAsks.has(e.requestID ?? e.permissionID)) everyEditApproved = true
        else if (event?.type === "session.created" || event?.type === "session.updated") {
          const info = e.info ?? {}
          if (info.parentID ?? info.parentId) relaySeen(info.id, { child: true })
          if (info.agent) relaySeen(info.id, { agent: info.agent })
          if (event.type === "session.created") await watch(info.id)
        } else if (event?.type === "session.idle") await compare(e.sessionID)
        else if (event?.type === "message.updated" && e.info?.role === "assistant" && !e.info.summary) {
          // V1's assistant message names its agent `mode`; a compaction summary's tokens are the
          // conversation it replaces, not the context now.
          const n = relayContextOf(e.info.tokens)
          relaySeen(e.info.sessionID, { ...(n ? { context: n } : {}), ...(e.info.mode ? { agent: e.info.mode } : {}) })
        }
      } catch (err) { log(`change report error (ignored): ${err?.message ?? err}`) }
    },
    // A native edit that ran went past the host's prompt: approved, so its new stamp joins every
    // baseline here. Only those tools, and only with a session watched.
    "tool.execute.after": async (input) => {
      try {
        const tool = String(input?.tool ?? "").toLowerCase()
        if (!watched.size || !NATIVE_EDIT_TOOLS.has(tool)) return
        const cwd = ctx?.directory || process.cwd()
        for (const raw of pickPath(input?.args ?? {}, cwd)) {
          // With Persist Insight off no prompt ran, so a rule file is not excused: the report shows it.
          const hit = ruleStoreTarget(raw, cwd)
          if (!hit || (RULE_STORE_OFF && hit !== "memory")) continue
          // Only keys the scan itself names: a link's other spellings would read as files gone.
          const now = scanAllStores(root())
          for (const f of landsOn(raw, cwd)) {
            for (const base of watched.values()) { if (f in now) base[f] = now[f]; else delete base[f] }
          }
        }
      } catch (err) { log(`change report error (ignored): ${err?.message ?? err}`) }
    },
    // V1 only (V2 has no command hook): a `/skill` command counts as the skill (`recordSlash`).
    "command.execute.before": async (input) => {
      try {
        if (await sovereignBypass(root())) return
        await recordSlash(input?.command, [ctx?.directory, ctx?.worktree])
      } catch { /* a counter never fails a command */ }
    },
    "tool.execute.before": async (input, output) => {
      // Bypass before counting, the order Claude's toolGate keeps: an excluded repo is
      // dormant, so nothing is written there. GENESEED_GUARD=off still counts — Claude's
      // hook has no such switch; GENESEED_NO_USAGE / .usage-off stop the counter.
      if (await sovereignBypass(root())) return
      await recordUse(input?.tool || input?.name, output?.args || input?.args, [ctx?.directory, ctx?.worktree])
      if (OFF) return
      // A session that predates this plugin never sent `session.created`. Once per session. Bounded
      // as a gate is: its session lookup is a host call, and a report never holds a tool call.
      try { await bounded(watch(input?.sessionID), gateTimeoutS()) } catch { /* the report never decides a tool call */ }
      const tool = String(input?.tool || input?.name || "").toLowerCase()
      const args = output?.args || input?.args || {}
      // `rule` is the ledger key, spelled as js/hosts/hooks-gate.mjs spells it (`law-1`,
      // `law-4`, `process-1`) plus `wiki`, so status counts one vocabulary across hosts.
      // The model reads this text. It never names the GENESEED_GUARD switch: a weak model read
      // "set GENESEED_GUARD=off to allow" as leave to route the write through a shell (4.27.1).
      // A refusal's words, through `gateSafe` (the ownership reason is the agent's, so it keeps its
      // own): `runGate` below lets a call past any error but a deny, so the words must not throw.
      // No count: no `editPairs` here, and the line reads whole without one.
      // `said` keeps the text id of the words a `deny` below is handed, for its record; `at` is
      // the call the running gate judges (`judge`), for the record's target.
      let said = null
      let at = null
      const refused = (id, facts) => { said = id; return gateSafe(id, "refused", facts) }
      const recordOf = (textId) => {
        const a = at && at.args
        const command = at && hasAny(at.tool, SHELL_TOOLS) ? pickCommand(a) : ""
        let file = typeof command === "string" && command ? undefined : plainPaths(a)[0]
        if (!command && file === undefined) { try { file = pickPath(a, cwd)[0] } catch { /* no target */ } }
        return { ...(textId ? { textId } : {}), ...(typeof command === "string" && command ? { kind: "shell", value: command } : { kind: "file", value: file }),
          ...(typeof input?.sessionID === "string" ? { session: input.sessionID } : {}), base: cwd }
      }
      // V1's explanations, held to the end of this hook: a later gate may still refuse the call, and a
      // note about a dialog that never comes is a false one. V2 posts from `evaluate` instead.
      const notes = []
      // GENESEED_GUARD=warn: the first would-be block is logged and ends the inspection.
      let warned = false
      const deny = async (why, rule) => {
        if (WARN_ONLY) { log(`WARN (would block): ${why}`); warned = true; return false }
        log(`BLOCKED: ${why}`)
        const textId = said
        said = null
        await ledger(rule, () => recordOf(textId))
        throw new Error(`[geneseed-guard] blocked: ${why}`)
      }
      // Each gate runs alone. Our own deny propagates. Any other error is that gate's alone: it is
      // logged, the call is ledgered once as `gate-error`, and the NEXT gate still runs, so a fault
      // in an early gate no longer switches off the secret scan, the loss gate and the wiki gate
      // behind it. `failure` is the first gate that failed on this call; what it would have said
      // is lost, and `unjudged` below answers that once every gate has run.
      // A gate that does not finish within `gateTimeoutS()` fails the same way (H2, `bounded`).
      let failure = null
      const runGate = async (name, gate) => {
        try { await bounded(gate(), gateTimeoutS()) } catch (err) {
          if (isDeny(err)) throw err
          const what = errorText(err).slice(0, 200)
          log(`gate error in ${name} (the other gates still run): ${what}`)
          if (failure) return
          failure = { name, what, hint: err instanceof GateTimeout ? timeoutHint(err.seconds) : null }
          await ledger("gate-error", () => recordOf("gate-error"))
        }
      }
      // A call no gate refused and one gate could not judge, by error or timeout: each host answers
      // to its own ceiling (ADR 0007, amended 2026-12). A V2 that can ask marks the call by its id,
      // and `evaluate` raises it to a prompt, when the call is one that asserts. Otherwise a write or
      // a shell call is refused (H2), and a read runs and the user is told once per gate. The refusal
      // is not ledgered again: `runGate` ledgered the call once as `gate-error`.
      const unjudged = async () => {
        if (!failure) return
        const marks = Boolean(ctx?.gateErrors && input?.callID)
        if (closesOnError(tool) && !(marks && ASSERTING_TOOLS.has(tool))) {
          const why = [gateSafe("gate-error", "refused", { name: `${failure.name}: ${failure.what}` }),
            ...(failure.hint ? [failure.hint] : [])].join("\n")
          if (WARN_ONLY) { log(`WARN (would block): ${why}`); warned = true; return }
          log(`BLOCKED: ${why}`)
          throw new Error(`[geneseed-guard] blocked: ${why}`)
        }
        if (!marks) { await tellGateError(say, input?.sessionID, failure.name, failure.what); return }
        ctx.gateErrors.set(input.callID, { name: `${failure.name}: ${failure.what}`, hint: failure.hint })
        // A call that asserts nothing is never asked about, so its mark would stay for good.
        if (ctx.gateErrors.size > GATE_ERRORS_HELD) ctx.gateErrors.delete(ctx.gateErrors.keys().next().value)
      }
      // `apply_patch`'s own tool resolves every marker path against `instance.directory`
      // (`apply_patch.ts:72` in the verdict's evidence), NOT the worktree root `root()`
      // uses for the sovereign-repo bypass above — a worktree session started in a
      // subdirectory of its git root must see the same (narrower) root the write
      // actually lands under, or a protected-check/wiki/secret hit one directory up
      // would be missed.
      const cwd = ctx?.directory || process.cwd()
      // The gates of one call, in order. Each reads the arguments for itself: a gate that shared
      // another's reading would fail with it. A gate's `return` after `deny` is the warn mode's.
      // `depth` is 0 for the call the host handed in, and counts up through `nestedCalls`. A nested
      // call has no prompt of its own that this hook can count on (the mark for `evaluate` is the
      // OUTER call's id, and whether the host asks about a nested edit is unverified), so a nested
      // rule-store write is refused where a direct one would be handed to the host's prompt.
      const gatesFor = (tool, args, depth) => {
        const nested = depth > 0
        const writes = hasAny(tool, WRITE_TOOLS)
        return [
          // A task worker past the relay ceiling writes nothing more and runs only its commit
          // (`relayMayRun`); a read passes, as on Claude Code where only shells and writes are gated.
          ["relay", async () => {
            const due = relayDueOf(input?.sessionID)
            if (!due) return
            const command = hasAny(tool, SHELL_TOOLS) ? pickCommand(args) : ""
            if (writes || NATIVE_EDIT_TOOLS.has(tool) || (command && !relayMayRun(command))) await deny(relayReason(due), "relay")
          }],
          ["paths", async () => {
            if (!writes) return
            // `apply_patch` (gpt-5*) can carry several marker paths in one call — every
            // one of them is a write target, so every one runs every gate; the first hit
            // blocks the whole call (see `pickPath` for why this is not a single path).
            for (const raw of pickPath(args, cwd)) {
              if (namesStream(raw)) { await deny(refused("stream", { name: repoRel(path.resolve(cwd, raw)) }), "rigor-5"); return }
              // Once, here: under `opencode serve` this process's cwd is not the session's directory, and
              // every gate below resolves a relative path against it.
              const p = landsOn(raw, cwd)[0].replace(/\\/g, "/")
              if (!SECRETS_GATE_OFF && SECRET_FILES.some((re) => re.test(p))) { await deny(refused("secret-file", { name: repoRel(p) }), "law-1"); return }
              if (SECRET_WARN_RE.some((re) => re.test(p))) log(`WARN: writing ${p} — keep secrets out of tracked files (Sealed Secrets)`)
              const sensor = protectedCheck(p)
              if (sensor) { await deny(refused("check", { name: sensor }), "rigor-5"); return }
              if (gateConfig(p)) { await deny(refused("config", { name: repoRel(p) }), "rigor-5"); return }
              if (carrierBlockChange(path.resolve(cwd, raw), tool, args)) { await deny(refused("config", { name: repoRel(p) }), "rigor-5"); return }
              // V1 after an "always": the `permission.edit` ask on these files is gone too.
              if (everyEditApproved && !ctx?.hostAsks && nativeAskFile(p)) { await deny(refused("config", { name: repoRel(p) }), "rigor-5"); return }
              const store = ruleTarget(raw, cwd)
              const prompted = !nested && (store || nativeAskFile(p)) && await hostPrompts(tool, raw, cwd)
              if (prompted && !ctx?.hostAsks) notes.push(gateSafe(store ? "store" : "config", "ask", { name: store || repoRel(p) }))
              // A gate file whose wired `permission.edit` ask a project config dropped (OC2): V1 has no prompt left.
              if (!nested && !store && !prompted && nativeAskFile(p) && await editAskDropped(tool, raw, cwd)) {
                await deny(refused("config", { name: repoRel(p) }), "rigor-5")
                return
              }
              if (store && !prompted) {
                await deny(`${refused("store", { name: store })}\n${NATIVE_EDIT_TOOLS.has(tool) && !nested ? PERSIST_NO_PROMPT : PERSIST_EDIT_TOOL}`, "process-1")
                return
              }
            }
          }],
          // Content scan (Sealed Secrets, the twin of js/hosts/hooks-rule.mjs's ruleDecide): per
          // FILE, not pooled — a patch touching `.env` AND an ordinary file must still catch a
          // secret in the ordinary file; only the hunk whose OWN path is `.env`-shaped is
          // exempt, same as the path WARN tier above.
          ["content", async () => {
            if (!writes || SECRETS_GATE_OFF) return
            for (const { path: cp, content } of pickAddedContentByPath(args, cwd)) {
              if (SECRET_WARN_RE.some((re) => re.test(cp))) continue
              if (SECRET_CONTENT_RE.test(content)) {
                await deny(refused("secret", { name: repoRel(path.resolve(cwd, cp)) }), "law-1")
                return
              }
            }
          }],
          // The ownership first-write gate, after the write gates, as in js/hosts/hooks-rule.mjs's
          // ruleDecide, and over the twin's own tool class (`WRITE_NAME_RE`): a move, a copy
          // or a delete is a first write too. A session that cannot ask the user (`cannotAsk`: a
          // subagent, ruling D29, or a headless workflow agent) is never refused.
          ["ownership", async () => {
            if (OWNERSHIP_GATE_OFF || !(writes || WRITE_NAME_RE.test(tool))) return
            for (const p of pickPath(args, cwd)) {
              const why = ownershipBlock(path.resolve(cwd, p), input?.sessionID)
              if (why && !(await cannotAsk(input.sessionID))) { await deny(why, "ownership"); return }
            }
          }],
          // Every path a tool that does not only read names, under any key (S2): the key-path and
          // protected-check refusals, which a write tool meets in `paths` above. A read is not widened.
          ["arg-paths", async () => {
            if (readsOnly(tool) || (hasAny(tool, SHELL_TOOLS) && pickCommand(args))) return
            // A nested call is judged by its own tool (`nested` below): a batch of reads reads.
            const own = args && typeof args === "object" && !Array.isArray(args)
              ? Object.fromEntries(Object.entries(args).filter(([k]) => !NESTED_KEYS.includes(k) && k !== "commands")) : args
            for (const v of argPaths(own)) {
              let p = v
              try { p = landsOn(v, cwd)[0] } catch { /* judged as written */ }
              p = p.replace(/\\/g, "/")
              if (!SECRETS_GATE_OFF && SECRET_FILES.some((re) => re.test(p))) { await deny(refused("secret-file", { name: repoRel(p) }), "law-1"); return }
              const sensor = protectedCheck(p)
              if (sensor) { await deny(refused("check", { name: sensor }), "rigor-5"); return }
            }
          }],
          // Any tool the host's prompt does not cover, whatever it calls its arguments. `pickCommand`,
          // because SHELL_TOOLS is a substring class: `mcp_prune_write` holds "run".
          ["store-args", async () => {
            if (RULE_STORE_OFF || NATIVE_EDIT_TOOLS.has(tool) || readsOnly(tool) || (hasAny(tool, SHELL_TOOLS) && pickCommand(args))) return
            const named = argPaths(args)
            if (named.overflow) { await deny(refused("deep-args", { name: tool }), "process-1"); return }
            for (const v of named) {
              const store = ruleTarget(v, cwd)
              if (store) {
                await deny(`${refused("store", { name: store })}\n${PERSIST_EDIT_TOOL}`, "process-1")
                return
              }
            }
          }],
          ["wiki", async () => {
            if (!hasAny(tool, WIKI_MUTATE_TOOLS)) return
            for (const p of pickPath(args, cwd)) {
              const abs = landsOn(p, cwd)[0].replace(/\\/g, "/").toLowerCase()
              const hit = (await protectedPrefixes()).find(
                (x) => abs.startsWith(x.prefix) || abs === x.prefix.slice(0, -1))
              if (hit) { await deny(refused("wiki", { name: hit.label }), "wiki"); return }
            }
          }],
          // The context gate's read half (the read size twin): a `read` of a whole text file over the
          // limit is refused, and the reason names `offset`/`limit`. `readSizeVerdict` never throws, so
          // this gate cannot fail a read; GENESEED_GUARD=off stands it down with every other gate.
          ["context", async () => {
            if (CONTEXT_GATE_OFF || tool !== "read") return
            const big = readSizeVerdict({ tool_name: "read", tool_input: args, cwd })
            if (big) await deny(readSizeReason(big, "opencode"), "context-economy")
          }],
          // Its own gate, never an else of the write gates: a compound tool name (e.g.
          // exec_and_save) can match both classes, and the shell check must still run.
          ["shell", async () => {
            if (!hasAny(tool, SHELL_TOOLS)) return
            // OpenCode's bash tool may run in `workdir`, resolved against the session directory.
            const wd = typeof args.workdir === "string" && args.workdir ? path.resolve(cwd, args.workdir) : cwd
            // One reading for every check below: continuations joined, escaped quotes inert (`shellReading`).
            const picked = pickCommand(args)
            const dialect = shellDialect(tool, args)
            const c = typeof picked === "string" && picked ? shellReading(picked, dialect) : picked
            const cut = (t) => scanSegments(t).map((seg) => seg.match(SCAN_TOKEN_RE) || [])
            if (c && (SHELL_BLOCK_RE.some((re) => re.test(c)) || catastrophic(c, cut))) { await deny(refused("catastrophic", { name: c }), "law-4"); return }
            const scan = c && !ROOT_SCAN_OFF && rootScan(c)
            if (scan) {
              await deny(refused("root-scan", { name: scan }), "ops-2")
              return
            }
            if (c && !DELETION_GATE_OFF && LOSS_CANDIDATE_RE.test(c)) {
              const loss = lossReason(cut(c), wd, { always: false, split: cut })
              if (loss) { const facts = gateLoss(loss); await deny(refused(facts.id, facts), "law-4"); return }
            }
            // An outward-facing act (S9, `outboundAct`). V2 marks the call and `evaluate` asks. V1 has no
            // ask: the static `permission.bash` key asks for the form it can see (`direct`), and the guard
            // refuses the rest. A nested call has no prompt of its own, so it is refused.
            const outbound = c && outboundAct(c)
            if (outbound) {
              if (!nested && ctx?.shellAsks && input?.callID) ctx.shellAsks.set(input.callID, { id: "outbound", facts: { name: outbound.act } })
              else if (nested || !outbound.direct) { await deny(refused("outbound", { name: outbound.act }), "law-4"); return }
            }
            // A Geneseed ask a project config dropped (OC2, `droppedAsk`). V2 marks the call, and `evaluate`
            // raises the host's effect back to the ask when the config it ran allowed the command. V1 reads
            // the merged config, only for a command one of those asks covers, and refuses what it no longer
            // asks about. A nested call meets no host command permission at all, so it is not judged here.
            const wired = c && !nested ? droppedAsk(wiredPermission(), undefined, c) : null
            if (wired && ctx?.shellAsks && input?.callID) {
              if (!ctx.shellAsks.has(input.callID)) ctx.shellAsks.set(input.callID, { id: "permission", facts: wired })
            } else if (wired && !ctx?.hostAsks) {
              const merged = await mergedPermission()
              const dropped = merged !== undefined && droppedAsk(wiredPermission(), merged, c)
              if (dropped) { await deny(permissionRefused(dropped), permissionLedger(dropped.key)); return }
            }
            // External Gate over a shell write: the same paths as a write tool, no content scan. A
            // throw here is this gate's error (`runGate`), where the twin's `shellWriteReason` fails open.
            for (const p of c ? shellWriteTargets(c, wd, dialect === "powershell") : []) {
              // A key, credential or git hook file (S11), as a write tool's path meets it in `paths`.
              const key = landsOn(p, wd)[0].replace(/\\/g, "/")
              if (!SECRETS_GATE_OFF && SECRET_FILES.some((re) => re.test(key))) { await deny(refused("secret-file", { name: repoRel(key), shell: true }), "law-1"); return }
              const sensor = protectedCheck(p)
              if (sensor) { await deny(refused("check", { name: sensor, shell: true }), "rigor-5"); return }
              if (gateConfig(p) || nativeAskFile(p)) { await deny(refused("config", { name: repoRel(p), shell: true }), "rigor-5"); return }
              // A parsed form that lands in a store. V2 can ask: `evaluate` runs for the shell tool's own
              // `permission.assert`, so the call is marked by its id and the host prompts. V1 cannot.
              const store = ruleTarget(p, wd)
              if (store && !nested && ctx?.shellAsks && input?.callID && !noProgramWord(c)) { ctx.shellAsks.set(input.callID, { id: "store", facts: { name: store, shell: true } }); continue }
              if (store) {
                await deny(`${refused("store", { name: store, shell: true })}\n${PERSIST_EDIT_TOOL}`, "process-1")
                return
              }
            }
          }],
          // Last, so the call's own gates have spoken: every call it carries, as a call of its own.
          ["nested", async () => {
            for (const call of nestedCalls(args)) {
              if (depth >= NESTED_DEPTH) { await deny(refused("deep-args", { name: tool }), "process-1"); return }
              await judge(call.tool, call.args, depth + 1)
              if (warned) return
            }
          }],
        ]
      }
      const judge = async (tool, args, depth) => {
        const outer = at
        for (const [name, gate] of gatesFor(tool, args, depth)) {
          at = { tool, args }
          await runGate(name, gate)
          if (warned) break
        }
        at = outer
      }
      await judge(tool, args, 0)
      await unjudged()
      if (warned) return
      for (const note of notes) {
        // No count here, as in a refusal. 120 s, because the dialog stays until it is answered.
        try {
          await ctx?.client?.tui?.showToast?.({ body: { title: "Geneseed", message: gateNote(note), variant: "warning", duration: 120000 }, query: { directory: cwd } })
        } catch (err) { log(`note not shown: ${err?.message ?? err}`) }
      }
    },
  }
}

// ---- OpenCode 2 ----------------------------------------------------------------
// `export default { id, server, setup }` serves V1 (>= 1.3.4) and V2 from one file — why, and
// each V1 hook's V2 counterpart: adapters/opencode/HOW-OPENCODE-LOADS.md.
//
// V2 runs the same gates through `tool.hook("execute.before")`, but cannot block the
// V1 way: a V2 hook that throws is a defect, which fails the whole agent step instead
// of the one call (only a `Tool.Error` settles a call cleanly, and a hook cannot raise
// one). So a deny RENAMES the call: core then finds no tool by that name and settles it
// with a `Tool.Error` whose text carries the reason — the call never runs, the model sees
// why, the session continues. The input is emptied as well, for code mode, which runs the
// original tool whatever the event's name says; every tool this guard gates requires
// arguments, so `{}` fails validation there before anything executes.
//
// A deny stays here, not in `permission.hook("evaluate")`: that hook sees only the action and a
// resource list (the shell tool's is per sub-command), not the full input the content scan and
// the patch-path gates need. Its use is the ask this hook has no tier for. It runs after the
// configured and saved rules, and for `edit` and `patch` a resource is relative to
// `location.directory` or absolute, so a rule-store write becomes a real prompt whatever the config
// and any saved "always" say (core/src/permission.ts, 2.2.5). A configured deny never reaches it,
// and an unattended session turns the ask into a deny. A V2 without the domain has no `hostAsks`,
// so the guard refuses those writes.
//
// The same hook asks about a call a gate FAILED on (`runGate`, ADR 0007 as amended 2026-11): the
// tool hook marks the call's id in `gateErrors`, and the first `evaluate` whose `source.id` is that
// call becomes an ask with the `gate-error` text. Unverified against a live host: `source.id` is
// seen on the shell tool's assert (2.2.5), and is assumed, not observed, on `edit` and on an MCP
// tool's. A call that asserts nothing, or whose assert names no call, runs unasked, as on V1.
//
// The dialog shows no plugin text, so each ask posts a note first. The TUI renders a synthetic item's
// `description` and the model gets its `text`, so the block goes in the first and the second must read
// true whether the user allows or denies (spec 2026-11-07-gate-prompts-5.0.3, S0 result).
// What a call's mark says in the prompt: the shared gate text, or the guard's own for a dropped ask.
const markText = (marked) => (marked.id === "permission" ? permissionAsk(marked.facts) : gateSafe(marked.id, "ask", marked.facts))
async function askOnRuleStore(ctx, shellAsks, gateErrors) {
  const dir = ctx?.location?.directory || process.cwd()
  const note = async (event) => {
    try {
      await ctx.session.synthetic({ sessionID: event.sessionID, text: "Geneseed showed the user why the next permission request asks.",
        description: gateNote(event.message), resume: false })
    } catch (err) { log(`note not posted: ${err?.message ?? err}`) }
  }
  try {
    await ctx.permission.hook("evaluate", async (event) => {
      try {
        if (OFF || event.effect === "deny") return
        // A call one of the tool hook's gates could not judge (`runGate`), by its id, whatever the
        // action: the user decides in the gate's place. The first assert of the call carries it.
        const failed = gateErrors.get(event.source?.id)
        if (gateErrors.delete(event.source?.id)) {
          if (WARN_ONLY) log(`WARN (would ask): a gate failed (${failed?.name})`)
          else {
            // A store write or an outward act the same call was marked for is said first: it is what the call does.
            const marked = shellAsks.get(event.source?.id)
            shellAsks.delete(event.source?.id)
            event.effect = "ask"
            event.message = [...(marked ? [markText(marked)] : []),
              gateSafe("gate-error", "ask", { name: failed?.name }), ...(failed?.hint ? [failed.hint] : [])].join("\n")
            await note(event)
            return
          }
        }
        if (event.action === "shell") {
          // The shell tool's assert: action `shell`, one resource per parsed command, `source.id` the
          // call the tool hook marked. A command the host's parser finds no command in asserts nothing.
          // The mark is `{ id, facts }`: a shell write to a rule store, an outward act (S9), or a
          // Geneseed ask a project config dropped (OC2, `permission`). That last one is raised only when
          // the host's own rules let the command run: where they still ask, their prompt stands alone.
          const marked = shellAsks.get(event.source?.id)
          if (!shellAsks.delete(event.source?.id)) return
          if (marked.id === "permission" && event.effect !== "allow") return
          if (WARN_ONLY) { log(`WARN (would ask): ${markText(marked).split("\n")[0]}`); return }
          event.effect = "ask"
          event.message = markText(marked)
          await note(event)
          return
        }
        if (event.action !== "edit") return
        const store = event.resources.map((r) => ruleTarget(r, dir)).find(Boolean)
        // The gate's own files have a static ask a saved "always" can outvote, so they are raised too.
        const gate = !store && event.resources.find((r) => nativeAskFile(path.resolve(dir, r)))
        if ((!store && !gate) || await sovereignBypass(ctx?.location?.project?.directory || dir)) return
        if (WARN_ONLY) { log(`WARN (would ask): writing to ${store || "a gate's configuration"} (Persist Insight)`); return }
        event.effect = "ask"
        event.message = store ? gateSafe("store", "ask", { name: store })
          : gateSafe("config", "ask", { name: repoRel(path.resolve(dir, gate)) })
        await note(event)
      } catch {
        // An event this hook cannot read is asked about. A V2 callback never throws.
        try { if (event?.action === "edit") event.effect = "ask" } catch { /* a frozen event: the static key still asks */ }
      }
    })
    return true
  } catch { return false }
}

async function setupV2(ctx) {
  // Call id to what the prompt says (`{ id, facts }` for `gateSafe`); call id to the gate that failed on it.
  const shellAsks = new Map()
  const gateErrors = new Map()
  const hostAsks = await askOnRuleStore(ctx, shellAsks, gateErrors)
  const hooks = await GeneseedGuard({
    worktree: ctx?.location?.project?.directory, directory: ctx?.location?.directory,
    sessionMeta: (sessionID) => ctx.session.get({ sessionID }),
    hostAsks, shellAsks: hostAsks ? shellAsks : null, gateErrors: hostAsks ? gateErrors : null,
    say: (sessionID, text, description = "Geneseed change report") => ctx.session.synthetic({ sessionID, text, description, resume: false }),
  })
  const report = (type, properties) => hooks.event({ event: { type, properties } })
  // V2's turn edges, as geneseed-notify reads them. `say` above is the only way out to the user.
  const controller = new AbortController()
  try {
    await ctx.tool.hook("execute.after", async (event) => {
      if (event?.status === "completed") await hooks["tool.execute.after"]({ tool: event.tool, args: event.input })
    })
    if (ctx?.event?.subscribe) {
      void (async () => {
        for await (const ev of ctx.event.subscribe({ signal: controller.signal })) {
          const sessionID = ev?.data?.sessionID
          if (ev?.type === "session.execution.started") await report("session.created", { info: { id: sessionID } })
          else if (/^session\.execution\.(?:succeeded|failed|interrupted)$/.test(ev?.type ?? "")) await report("session.idle", { sessionID })
          // The relay ceiling's inputs, in V1's shape (geneseed-activity.js `toV1Events` reads the
          // same fields): a session's parent and agent, and each finished step's tokens.
          else if (ev?.type === "session.created") {
            await report("session.updated", { info: { id: sessionID, parentID: ev.data?.parentID, agent: ev.data?.agent } })
          } else if (ev?.type === "session.step.ended") {
            await report("message.updated", { info: { role: "assistant", sessionID, tokens: ev.data?.tokens } })
          }
        }
      })().catch((err) => log(`change report stream ended: ${err?.message ?? err}`))
    }
  } catch (err) { log(`change report not wired: ${err?.message ?? err}`) }
  await ctx.tool.hook("execute.before", async (event) => {
    try {
      // `sessionID` rides on every V2 execute.before event (@opencode/plugin 2.1.4 `ToolHooks`).
      await hooks["tool.execute.before"]({ tool: event.tool, sessionID: event.sessionID, callID: event.id }, { args: event.input })
    } catch (err) {
      // An error outside every gate (H2): the hook could not judge the call at all. On V1 any throw
      // refuses the call; here it would let it run, so a write or a shell call is refused as an
      // unjudged one is, and a read runs. `warn` mode logs and lets it run, as it does a refusal.
      let why = isDeny(err) ? errorText(err) : null
      try {
        const tool = String(event?.tool ?? "").toLowerCase()
        if (!why && !OFF && closesOnError(tool)) {
          const text = gateSafe("gate-error", "refused", { name: `guard: ${errorText(err).slice(0, 200)}` })
          if (WARN_ONLY) log(`WARN (would block): ${text}`)
          else { log(`BLOCKED: ${text}`); why = `[geneseed-guard] blocked: ${text}` }
        }
      } catch { /* an event that cannot be read: the call runs, as it did before */ }
      if (!why) return
      // Core prints `No tool named "<this>"`, so the name must say first that nothing is missing.
      // In their own try: an event that cannot be written (frozen, a setter that throws) must not
      // fail the step. The refusal is then only logged, and the call runs.
      try {
        event.tool = `BLOCKED, not a missing tool: ${why}`
        event.input = {}
      } catch (failed) { log(`refusal not applied, the call runs: ${errorText(failed)}`) }
    }
  })
  return () => controller.abort()
}

export default { id: "geneseed-guard", server: GeneseedGuard, setup: setupV2 }
