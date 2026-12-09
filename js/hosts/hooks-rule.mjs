/**
 * `rule-gate` — the write-tool gate: Law I's secret scan, External Gate (the protected checks and
 * the gates' own configuration), Doctrine process 1's rule store, the ownership first-write gate and
 * Cure the Cause's test note. `./hooks-git.mjs` reads a shell command's write targets through
 * `externalGate`, `secretFile` and `ruleGateTarget`, and `./hooks-tool.mjs` reads Bob's MCP
 * arguments through `bobMcpArguments`. The shared plumbing is `./hooks-gate.mjs`.
 */
import { readFileSync, readlinkSync, statSync } from 'node:fs';
import path from 'node:path';
import { printErr as err, withDiscardableStderr } from '../lib/fs.mjs';
import { normcase } from '../lib/paths.mjs';
import { machineDir } from '../lib/machine-dir.mjs';
import { markerLines } from '../lib/managed-block.mjs';
import { isDict, isTruthy, parseJson, readJsonc } from '../lib/json.mjs';
import {
  AGY_ALIAS_MARKERS, HOSTS, carrierBlock, carrierName, isSharedCarrier, resolvePath,
} from './hosts.mjs';
import { gitRootOf } from '../core/gitref.mjs';
import {
  SECRET_RE, SECRET_FILES, DONE_LIST, diffBlocks, isTestPath, weakenedBy, editPairs,
} from './hooks-prims.mjs';
import { WRITE_NAME_RE, ownershipBlock } from './ownership-gate.mjs';
import { relayDue, relayReason } from './hooks-relay.mjs';
import { recordTouch } from './risk-touch.mjs';
import {
  HOST, out, noteCall, ask, deny, contextNote, guardGate, payloadUnlessBypassed, MAX_COMMAND_CHARS, RULE_PATH_KEYS,
} from './hooks-gate.mjs';

// `bin/geneseed-hook.mjs` hands the Antigravity payload reader to the verb's module.
export { liftAntigravityWith } from './hooks-gate.mjs';

// ======================================================================================
// rule-gate — Doctrine process 1's tool-boundary backstop
// ======================================================================================
/**
 * What `p` lands on, as `ruleGateTarget`'s docblock says: as spelled from `base`, then with links
 * followed, so the last form is the file a write reaches. May throw on a form the home cannot read.
 */
function landsOn(p, base) {
  const win = process.platform === 'win32';
  const forms = [];
  if (p.startsWith('~')) forms.push(resolvePath(p));
  else {
    const spelled = !win ? p : p.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:').replace(/^[\\/]{2}[?.][\\/](?=[a-zA-Z]:)/, '')
      .replace(/^[\\/]{2}(?:localhost|127\.0\.0\.1|\[?::1\]?)[\\/]([a-zA-Z])\$(?=[\\/]|$)/i, '$1:');
    let abs = path.resolve(base || process.cwd(), spelled);
    if (win) {
      const drive = /^[a-zA-Z]:|^\\\\[^\\]+\\[^\\]+/.exec(abs)?.[0] ?? '';
      abs = drive + abs.slice(drive.length).split('\\').map((s) => s.replace(/:.*$/, '').replace(/[. ]+$/, '')).join('\\');
    }
    forms.push(abs, resolvePath(abs));
    // A dangling link has no realpath, and a write through it creates its target: follow it by
    // hand, each hop through `resolvePath`, because a hop may pass a folder link. Links can loop.
    for (let cur = forms[1], hop = 0; hop < 8; hop += 1) {
      try { cur = resolvePath(path.resolve(path.dirname(cur), readlinkSync(cur))); forms.push(cur); } catch { break; }
    }
  }
  return forms;
}

/**
 * `_rule_gate_target` — name the rule store a write would land in, or null for ordinary work.
 *
 * Only the user's standing rules are gated: `user-rules.md` and the rule draft
 * `user-rules.draft.md`, Geneseed's own coinage, matched anywhere by literal name (a deployed
 * install's file names are theme-INDEPENDENT by design, so this needs no install lookup). Memory
 * is written freely, with no prompt (owner decision, 2026-11-08): the change report
 * (`./store-watch.mjs`) and the web console show it afterwards. Twin of the OpenCode guard's
 * `ruleTarget`.
 *
 * The test is on what the write LANDS on: as spelled, `..` and `//` folded, and with links followed,
 * since a link from a memory file or any other path to a rule store is a write to that store. On
 * Windows a stream (`user-rules.md::$DATA`), trailing dots and spaces, a device path and this
 * machine's admin share name the same file. A coined name matches by exact case: `User-Rules.md` is
 * another file, on Windows too, and on Bob this is a hard block. A file that EXISTS under a coined
 * name comes back in its true case through the link-followed form; a differently cased spelling
 * of one that does not exist yet is not caught. A hard link has no target to follow, so a file that is
 * a known rule file under a second name answers `a hard link` (`sameAsRule`): this install's, the
 * machine tier's, or the project layer's at the session's git root. `base` is the session's directory.
 */
function ruleGateTarget(p, root = null, base = null) {
  if (typeof p !== 'string') return null;
  // Split on BOTH separators rather than taking a basename: a payload carrying a Windows
  // path reaches a POSIX host with its backslashes intact, and `path.basename` there
  // returns the whole string — so the coined names would go unrecognised exactly
  // where they are meant to match on whichever host reads them.
  const coined = (f) => {
    const name = f.split(/[\\/]/).pop();
    if (name === 'user-rules.md') return 'user-rules.md';
    if (name === 'user-rules.draft.md') return 'the rule draft';
    return null;
  };
  const named = coined(p);
  if (named) return named;
  try {
    const forms = landsOn(p, base);
    const hit = forms.map(coined).find(Boolean);
    if (hit) return hit;
    // No `cwd` in the payload: the hook runs in the session's directory, so that is the project.
    const at = base || process.cwd();
    const project = gitRootOf(at) ?? path.resolve(at);
    // The install, the machine tier, the project layer, and the homes the two variables name.
    const pinned = process.env.GENESEED_MEMORY ? path.dirname(path.resolve(process.env.GENESEED_MEMORY)) : null;
    const rules = ruleFilesUnder([root, machineDir(), project, process.env.GENESEED_HARNESS, pinned]);
    return forms.some((f) => sameAsRule(f, rules)) ? 'a hard link' : null;
  } catch {
    return null;
  }
}

/**
 * Whether `f` is one of `rules` under a second name: an existing file with more than one name whose
 * device and inode match a known rule file's. A hard link has no target to follow, so this is the only
 * way to see one. bigint stat, because a 64-bit NTFS file id does not fit a double. Only a file that
 * has a second name is compared, and only there does a rule file whose stat fails for any reason but
 * absence count as a match (fail closed). Twin of the guard's, byte for byte.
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

// Law I's boundary half is `SECRET_RE` (`./hooks-prims.mjs`, where the activity writer reads it
// too). `.env`, `.env.local` and `.env.<mode>.local` are exempt: Law I names them as the place a
// secret may live, untracked. `.env.example` and `.env.production` are often committed, so they are
// scanned (review 2026-12, S4; tests/unit/secret_pattern.test.mjs).
const DOTENV_RE = /(^|[\\/])\.env(\.local|\.[^\\/]+\.local)?$/;

export const SENSOR_LIST = '.geneseed/protected-checks.txt';
// The done gate's list (`DONE_LIST`, `./hooks-prims.mjs`; #289) protects itself too, with or
// without a protected-checks list: emptying it would disarm the gate it feeds.
/**
 * External Gate's boundary half: the checks an agent is judged by must sit outside what it can
 * edit, or a failing check is one edit away from a passing one. A project opts in by listing
 * them, one repo-relative path per line (`#` comments), in `.geneseed/protected-checks.txt` at
 * its git root — found by walking up from the WRITE TARGET, not the cwd, so a session in one repo
 * writing into another reads that other repo's list. The list protects itself. Returns the path from
 * its git root, as a person reads it, or null. A write tool's path reaches this through `ruleDecide`, a shell
 * command's write targets through `shellWriteTargets`, whose docblock names what stays unseen.
 */
function protectedCheck(p) {
  return protectedIn(path.resolve(p)) ?? protectedIn(resolvePath(p));
}
// One reading of the target. `protectedCheck` takes two — the path as written and the path with
// links followed — so a link from outside into a protected folder and a protected folder that
// links out of the repo are both caught: following links never loosens the gate.
function protectedIn(target) {
  try {
    const root = gitRootOf(path.dirname(target));
    if (!root) return null;
    const shown = path.relative(root, target);
    if (normcase(shown) === normcase(DONE_LIST)) return shown;
    const text = readFileSync(path.join(root, SENSOR_LIST), 'utf8');
    // `normcase` folds case AND slashes on Windows, so both sides go through it, the trailing
    // separator of the prefix included.
    const rel = normcase(shown);
    const entries = [SENSOR_LIST, ...text.split(/\r?\n/).map((l) => l.trim().replace(/[\\/]+$/, ''))
      .filter((l) => l && !l.startsWith('#'))];
    return entries.some((e) => rel === normcase(e) || rel.startsWith(normcase(`${e}/`))) ? shown : null;
  } catch {
    return null;   // no list (the common case) or an unreadable one: nothing is protected
  }
}

/**
 * External Gate's other half: the GATES' OWN configuration. A file the agent can edit that turns
 * a gate off is a gate the agent can switch off, so a write to one asks like a protected check
 * (audit 2026-10-28, R4/C5). Four anchors, each matched by exact name, never by folder prefix:
 *   * the install root (`--root`): the hook wiring (`settings.json`, `settings.local.json`, Bob
 *     global's `settings/settings.json` — `claudeWire`), `excludes.json` (`sovereignBypass`), the
 *     `AGENT.md` gate markers (`Done gate: off`, read by `cmdContext`; every marker is read back
 *     by a rebuild; in a `CLAUDE.md` or `AGENTS.md` only the managed block counts, those two are the
 *     user's and are not listed here, and `carrierBlockChange` covers a write tool there), Bob global's
 *     `rules/geneseed.md` (its whole carrier), Antigravity's `hooks.json` (its hook wiring) and
 *     `rules/geneseed-<n>.md` (its carrier's overflow chunks, any `n`), and `.geneseed-manifest.json` /
 *     `.geneseed-emit` (`globalHookStandingDown`);
 *   * any host project dir the target sits in (`<dir>/.claude/settings.json` and kin, found by
 *     the folder name; agy's alias roots `.agent`, `_agents`, `_agent` count as one,
 *     the parent's — or for `settings/settings.json` the grandparent's — folder name, so a
 *     monorepo subpackage or a dir with no `.git` is covered): Claude reads project settings
 *     from the session's own dir (`globalHookStandingDown`), the team file can set
 *     `disableAllHooks`, which Claude applies live, and a forged project manifest + settings makes
 *     a global gate stand down; and any `opencode.json(c)`, a name only OpenCode's config wears
 *     (OpenCode reads it from every dir up to the git root);
 *   * the homes no marker names, read as the install root is: the machine tier (`machineDir()`)
 *     and Antigravity's global dir (`~/.gemini/config`, from the host table's `configDir`, whose
 *     name is `config`: final review F2), so its `hooks.json`, `excludes.json` and carrier chunks
 *     are gate config from every host's session, as `~/.claude/settings.json` is;
 *   * the machine-wide hook shim dir (`$GENESEED_HOME/bin`, `shimHome` in `./shim.mjs`, inlined
 *     because that module is not on this path) — every Claude/Bob hook command runs through it.
 * Read twice like `protectedCheck`, so a link into one of these never loosens the gate. On Bob
 * the ask is a block, except for a hook-settings file (`bobSettingsChange` below). The OpenCode
 * guard holds these lists minus the hook settings and OpenCode's own files, which OpenCode asks about natively
 * (`opencodeEditAsks` in ./settings-opencode.mjs; tests/plugins/guard.test.mjs pins the difference). The CLI
 * (`geneseed exclude`, an emit) writes these with `fs`, never through a write tool, so it is
 * not gated. Reached from a shell command too, with the same limit as `protectedCheck`.
 */
const GATE_CONFIG_FILES = ['settings.json', 'settings.local.json', 'settings/settings.json', 'rules/geneseed.md', 'excludes.json', 'AGENT.md', '.geneseed-manifest.json', '.geneseed-emit', 'opencode.json', 'opencode.jsonc', 'hooks.json'];
// `hooks.json` is Antigravity's hook wiring; like every name here it is matched in every host's
// homes, `.claude/` and the install root included, which only widens the gate.
// Antigravity's carrier overflow, `rules/geneseed-<n>.md` under a home, at any chunk number: a
// chunk holds Laws and gate markers like the managed block does. Matched by name beside the list.
const CARRIER_CHUNK_RE = /^geneseed-\d+\.md$/i;
// Every host's project dir, read from the host table so a new host's settings are gate
// configuration the day it gets a row. Exported for the tests that write the list out.
export const GATE_CONFIG_MARKERS = HOSTS.map((h) => h.projectMarker);
// agy's alias roots for `.agents` (`AGY_ALIAS_MARKERS`, ./hosts.mjs): a `hooks.json` or a carrier
// chunk under one is as much the gates' config (Gemini review F8).
const MARKER_NAMES = [...GATE_CONFIG_MARKERS, ...AGY_ALIAS_MARKERS];
// Antigravity's global dir, `~/.gemini/config`, is a home whose name is no marker (`config`), so it
// is anchored by the host table's own resolver (final review F2). Resolved once per home, not per
// call: a call can carry up to `MAX_STRINGS` candidates. A resolver that throws anchors nothing.
const AGY_ROW = HOSTS.find((h) => h.host === 'antigravity');
let agyGlobal = { key: null, dir: null };
function agyGlobalDir() {
  const key = `${process.env.HOME}|${process.env.USERPROFILE}`;
  if (agyGlobal.key !== key) {
    let dir = null;
    try { dir = AGY_ROW.configDir(); } catch { /* no home to anchor */ }
    agyGlobal = { key, dir };
  }
  return agyGlobal.dir;
}
function gateConfig(p, root) {
  let bin = null;
  try {
    bin = normcase(path.join(withDiscardableStderr(() => resolvePath(process.env.GENESEED_HOME || '~/.geneseed')), 'bin'));
  } catch { /* a `~user` GENESEED_HOME: no shim dir to compare, the other anchors still run */ }
  try {
    const roots = root ? [path.resolve(root), resolvePath(root)] : [];
    for (const target of [path.resolve(p), resolvePath(p)]) {
      const t = normcase(target);
      if (bin && t.startsWith(bin + path.sep)) return true;
      if (/^opencode\.jsonc?$/.test(path.basename(t))) return true;
      const up = [path.dirname(target), path.dirname(path.dirname(target))];
      // The machine tier is a home too, so the shared `excludes.json` is gated like a host's (a home, not a `.claude`-style marker),
      // and so is Antigravity's global dir.
      const agy = agyGlobalDir();
      const homes = [...roots, machineDir(), ...(agy ? [agy] : []), ...up.filter((d) => MARKER_NAMES.some((m) => normcase(m) === normcase(path.basename(d))))];
      if (homes.some((h) => GATE_CONFIG_FILES.some((f) => normcase(path.join(h, f)) === t))) return true;
      if (CARRIER_CHUNK_RE.test(path.basename(target)) && normcase(path.basename(up[0])) === 'rules'
        && homes.some((h) => normcase(h) === normcase(up[1]))) return true;
    }
  } catch { /* an unresolvable path is no hit, like `protectedIn` */ }
  return false;
}

/**
 * Bob's half of External Gate on its own settings (A2 L2). Bob has no ask tier and no native
 * per-path approval (bob.ibm.com approval settings work per tool group), so an ask there is a
 * block — and blocking every edit of the user's shared `settings.json` was rejected. So on Bob a
 * hook-settings file passes unless the write CHANGES Geneseed's own wiring: the after-text is
 * rebuilt from the tool call, both sides are parsed, and the write is blocked when the set of
 * `event|matcher|hook` entries whose command names `geneseed-hook` differs, `disableAllHooks`
 * turns on, or an env value the hook reads changes (`GENESEED_*`, `*_CONFIG_DIR`, `NODE_OPTIONS`).
 * Fail closed: a tool we cannot replay (a regex, case-folded or line-ranged search, a diff of more
 * than one block), a search not found exactly once, or an after-text Bob might not parse (JSONC
 * where the file was strict JSON) returns a reason, never a pass.
 * @returns {string | null} why the write is refused, or null when Geneseed's wiring is untouched
 */
const SETTINGS_RE = /(^|[\\/])(settings\.json|settings\.local\.json)$/i;
const replaceOnce = (text, search, replace) => (typeof search === 'string' && search && typeof replace === 'string'
  && text.split(search).length === 2 ? text.replace(search, () => replace) : null);
function settingsAfter(before, payload) {
  const ti = payload.tool_input || {};
  const tool = payload.tool_name;
  if (tool === 'write_file' || tool === 'write_to_file' || tool === 'Write') {
    return typeof ti.content === 'string' ? ti.content : null;
  }
  const line = Number(ti.line);   // Roo-lineage tools may send it as a string
  if (tool === 'insert_content' && typeof ti.content === 'string' && Number.isInteger(line) && line >= 0) {
    const lines = before.split('\n');
    lines.splice(line === 0 ? lines.length : line - 1, 0, ...ti.content.split('\n'));
    return lines.join('\n');
  }
  if (tool === 'search_and_replace') {
    const ranged = ti.use_regex || ti.ignore_case || ti.start_line != null || ti.end_line != null;
    return ranged ? null : replaceOnce(before, ti.search, ti.replace);
  }
  if (tool === 'apply_diff' && typeof ti.diff === 'string') {
    const blocks = diffBlocks(ti.diff);
    let text = before;
    for (const [search, replace] of blocks) if ((text = replaceOnce(text, search, replace)) === null) return null;
    // One block only: with several, Bob may apply some and refuse others (its start-line window).
    return blocks.length === 1 ? text : null;
  }
  return null;
}
function geneseedWiring(data) {
  const keys = [];
  const hooks = isDict(data.hooks) ? data.hooks : {};
  for (const [event, groups] of Object.entries(hooks)) {
    for (const g of Array.isArray(groups) ? groups : []) {
      for (const h of (g && Array.isArray(g.hooks)) ? g.hooks : []) {
        if (h && typeof h.command === 'string' && h.command.includes('geneseed-hook')) {
          keys.push(JSON.stringify([event, g.matcher ?? null, h]));
        }
      }
    }
  }
  const env = isDict(data.env) ? data.env : {};
  for (const [k, v] of Object.entries(env)) {
    if (/^GENESEED_|_CONFIG_DIR$|^NODE_OPTIONS$/i.test(k)) keys.push(JSON.stringify(['env', k, v]));
  }
  return keys.sort().join('\n');
}
function bobSettingsChange(p, payload) {
  let before = '';
  const file = path.resolve(typeof payload.cwd === 'string' ? payload.cwd : '.', p);
  try { before = readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') return 'it could not be read'; }
  const after = settingsAfter(before, payload);
  if (after === null) return 'the edit could not be replayed to check it';
  const [a] = readJsonc(before.trim() ? before : '{}');
  const [b] = readJsonc(after.trim() ? after : '{}');
  if (!isDict(a) || !isDict(b)) return 'a side of the edit is not a JSON object';
  const strict = (t) => { try { parseJson(t.trim() ? t : '{}'); return true; } catch { return false; } };
  if (strict(before) && !strict(after)) return 'it turns strict JSON into JSONC, which Bob may refuse to read';
  if (isTruthy(b.disableAllHooks) && !isTruthy(a.disableAllHooks)) return 'it turns on disableAllHooks';
  return geneseedWiring(a) === geneseedWiring(b) ? null : 'it changes Geneseed\'s own hook entries';
}

/** `p` from its git root, or as written outside any repository. Fails to `p`: it only names the file. */
function repoRel(p, payload) {
  try {
    const abs = path.resolve(typeof payload?.cwd === 'string' ? payload.cwd : '.', p);
    const root = gitRootOf(path.dirname(abs));
    return root ? path.relative(root, abs) : p;
  } catch { return p; }
}

// The largest text a line count reads. This is a blocking path, and the count is only a courtesy.
const ASK_COUNT_MAX = 1024 * 1024;

/**
 * The `editPairs` of a write the gate will ask about, for the line count, or undefined for none. Run
 * only then, because `Write`'s old text is a file read. A pair says nothing of how often it applies,
 * so a `replace_all` and a `search_and_replace` count nothing, and a notebook cell names no old text.
 * A `diff` counts nothing either: the agent writes it, and the regex `diffBlocks` replaced took 20 s
 * on 80 KB of opened blocks. A count must cost no verdict, so whatever is not a small regular file, or cannot be
 * read, counts nothing. Only a file that is truly absent is a new file.
 */
function askPairs(payload, p) {
  const ti = payload.tool_input;
  const many = Array.isArray(ti.edits) && ti.edits.some((e) => e && e.replace_all);
  if (many || ti.replace_all || ti.diff !== undefined || typeof ti.search === 'string'
    || typeof ti.new_source === 'string') return undefined;
  try {
    let whole = '';
    if (/write/i.test(String(payload.tool_name))) {
      const file = landsOn(p, typeof payload.cwd === 'string' ? payload.cwd : null).at(-1);
      const stat = statSync(file, { throwIfNoEntry: false });
      if (stat && (!stat.isFile() || stat.size > ASK_COUNT_MAX)) return undefined;
      if (stat) whole = readFileSync(file, 'utf8');
    }
    const pairs = editPairs(ti, whole);
    return pairs.flat().some((t) => t.length > ASK_COUNT_MAX) ? undefined : pairs;
  } catch { return undefined; }
}

/** Past this a carrier is not replayed: it asks. */
const CARRIER_REPLAY_CAP = 1024 * 1024;
/** The file after a write tool's call, as `settingsAfter` rebuilds it, plus Claude's Edit. */
function carrierAfter(before, payload) {
  const ti = payload.tool_input || {};
  if (payload.tool_name !== 'Edit') return settingsAfter(before, payload);
  if (ti.replace_all !== true) return replaceOnce(before, ti.old_string, ti.new_string);
  const { old_string: old, new_string: now } = ti;
  return typeof old === 'string' && old && typeof now === 'string' && before.includes(old)
    ? before.split(old).join(now) : null;
}

/**
 * External Gate on a write tool aimed at a shared carrier: true when the call changes the managed
 * block as `gateCarrierText` reads it, or cannot be shown not to. Structural, not a match on marker
 * lines, which a two-step edit, a lone CR or a fake block all beat. An edit outside the block
 * is the user's own and stays silent. shortcut: a shell write has no replay here, so a shell edit
 * inside or before the block passes; docs/concepts/exclusions.md states the limit.
 */
function carrierBlockChange(p, payload) {
  const abs = path.resolve(typeof payload.cwd === 'string' ? payload.cwd : '.', carrierName(p));
  if (!isSharedCarrier(abs) && !isSharedCarrier(resolvePath(abs))) return false;
  let before = '';
  try {
    if (statSync(abs).size > CARRIER_REPLAY_CAP) return true;
    before = readFileSync(abs, 'utf8');
  } catch (e) {
    if (e?.code !== 'ENOENT') return true;
  }
  const after = carrierAfter(before, payload);
  return after === null || after.length > CARRIER_REPLAY_CAP || carrierBlock(after) !== carrierBlock(before)
    || markerLines(after) !== markerLines(before);
}

/**
 * External Gate on one write target, by tool or by shell: the `gateText` id and facts to ask with, or null.
 * On Bob a hook-settings file is the user's shared host config, refused only when the write
 * touches Geneseed's wiring (`bobSettingsChange`), and it never reads `opencode.json(c)`.
 */
function externalGate(args, p, payload) {
  // `--no-external-gate`: the install switched this hook off. Both callers end here, so the write
  // tools, the shell path and Bob stand down at once; the store, secret and loss checks do not.
  if (args.noExternalGate) return null;
  const sensor = protectedCheck(p);
  if (sensor) return { id: 'check', name: sensor };
  if (HOST === 'bob' && /^opencode\.jsonc?$/i.test(path.basename(p))) return null;
  if (!gateConfig(p, args.root)) return null;
  const why = HOST === 'bob' && SETTINGS_RE.test(p) ? bobSettingsChange(p, payload) : '';
  if (why === null) return null;
  return { id: 'config', name: repoRel(p, payload), bobWhy: why };
}

/**
 * Cure the Cause's edit-time half, ADVISORY: tells the agent that this write weakens a test (a skip
 * marker added, an assertion dropped). The turn-end line is `doneGate`'s, read from the transcript.
 * It only speaks, and it must not fail a write, so every error is silence. On Bob stdout is not
 * read on PreToolUse, and on Antigravity a note-only document is no valid output, so on both the
 * note is a stderr line, which also serves as its log line.
 */
function testWeakenedNote(p, payload) {
  try {
    if (!isTestPath(p)) return;
    const abs = path.resolve(typeof payload.cwd === 'string' ? payload.cwd : '.', p);
    const root = gitRootOf(path.dirname(abs));
    if (root && !isTestPath(path.relative(root, abs))) return;
    let whole = '';
    if (/write/i.test(String(payload.tool_name))) {
      try { whole = readFileSync(abs, 'utf8'); } catch { /* a new file: nothing to weaken */ }
    }
    const hits = weakenedBy(editPairs(payload.tool_input, whole));
    if (!hits.length) return;
    const note = `Geneseed (Cure the Cause) — this edit weakens a test: ${p} (${hits.join(', ')}). `
      + 'Fix the code, not the test. State this in your closing summary, with the reason.';
    // Antigravity's PreToolUse schema takes no `additionalContext` either (protojson).
    if (HOST === 'bob' || HOST === 'antigravity') err(`[geneseed] ${note}\n`);
    else out(contextNote(note));
  } catch { /* see above */ }
}

function ruleGate(args) {
  const payload = payloadUnlessBypassed(args);
  return payload === false ? 0 : ruleDecide(args, payload);
}

// The REPLACE halves of a Roo-style `apply_diff` (`<<<<<<< SEARCH … ======= <new> >>>>>>> REPLACE`).
// A diff without those markers is a shape we do not know, so it is returned whole: fail closed.
// One pass: each half runs from a separator line to the FIRST closing line after it, as the lazy
// `/^=======\r?\n([\s\S]*?)^>>>>>>> REPLACE/gm` did, and a separator with no closing after it ends
// the scan, where that regex rescanned the rest of the diff once per separator.
function diffReplaced(diff) {
  if (typeof diff !== 'string') return diff;
  const SEP = /^=======\r?\n/gm;
  const CLOSE = /^>>>>>>> REPLACE/gm;
  const halves = [];
  for (let sep; (sep = SEP.exec(diff));) {
    CLOSE.lastIndex = sep.index + sep[0].length;
    const close = CLOSE.exec(diff);
    if (!close) break;
    halves.push(diff.slice(sep.index + sep[0].length, close.index));
    SEP.lastIndex = CLOSE.lastIndex;
  }
  return halves.length ? halves.join('\n') : diff;
}

/**
 * Whether `p` is a `SECRET_FILES` name, as written or as it lands (`landsOn`: `..` folded, links
 * followed), so a link into `~/.ssh` is the folder it reaches. Never throws.
 */
function secretFile(p, base) {
  if (typeof p !== 'string' || !p) return false;
  let forms = [p];
  try { forms = [p, ...landsOn(p, typeof base === 'string' ? base : null)]; } catch { /* as written */ }
  return forms.some((f) => { const g = String(f).replace(/\\/g, '/'); return SECRET_FILES.some((re) => re.test(g)); });
}

// Exported for the in-process timing rows, as `gitDecide` is.
export function ruleDecide(args, payload) {
  const ti = (payload && payload.tool_input) || {};
  // The record's target: the first path the call names, the file it writes (`ledger`).
  noteCall('file', RULE_PATH_KEYS.map((k) => ti[k]).find((v) => typeof v === 'string' && v), payload);
  // NotebookEdit names its target `notebook_path`; the settings matcher routes it here too. Every
  // key is read, never the first found: Bob's move and rename tools carry two, and a harmless
  // `path` beside the real target must not hide it from any gate below.
  // `agy_paths`: the further path-like keys of an Antigravity tool the payload lift does not know.
  const paths = [...new Set([...RULE_PATH_KEYS.map((k) => ti[k]), ...(Array.isArray(ti.agy_paths) ? ti.agy_paths : [])]
    .filter((v) => typeof v === 'string' && v))];
  // An Antigravity tool its payload lift does not know (`agy_unknown`) is read whole: every string
  // of its call is a candidate for the gate-config, External Gate and rule-store checks (review
  // round 4, ruling R2). `paths`, the files it NAMES, alone feed the ownership and test-note checks.
  const agyUnknown = HOST === 'antigravity' && Boolean(payload && payload.agy_unknown === true);
  // A Bob tool its hook does not know is read whole too (S2): `bobUnknownCall`.
  const bobUnknown = HOST === 'bob' ? bobUnknownCall(ti, String((payload && payload.tool_name) || '')) : null;
  const candidates = agyUnknown ? (Array.isArray(ti.agy_candidates) ? ti.agy_candidates : []) : bobUnknown ? bobUnknown.candidates : [];
  const targets = agyUnknown || bobUnknown ? [...new Set([...paths, ...candidates
    .filter((v) => typeof v === 'string' && v && nameable(v, payload.cwd))])] : paths;
  if (!paths.length) {
    if (agyUnknown) return agyPathless(args, ti, payload, targets);
    return bobUnknown ? agyPathless(args, { content: bobUnknown.text }, payload, targets) : 0;
  }
  // Direct mode's re-score judges a session on the files it wrote (./risk-touch.mjs): recorded
  // before any verdict below, on the hosts whose Stop runs that re-score.
  if (HOST !== 'bob' && HOST !== 'antigravity') recordTouch(args.root, payload, paths);
  // A task worker past the relay ceiling writes nothing more: it commits and hands off.
  const relay = relayDue(payload, args.root);
  if (relay !== null) return deny(args, 'rule-gate', 'relay', relayReason(relay));
  // A diff past the command bound is not read, for `MAX_COMMAND_CHARS`' reason: on Bob a scan past
  // the hook timeout lets the write through with no secrets check. Same `unverified` ask, law-4.
  if (typeof ti.diff === 'string' && ti.diff.length > MAX_COMMAND_CHARS) {
    return ask(args, 'rule-gate', 'law-4', 'unverified', {});
  }
  // Write carries `content`, Edit `new_string`, NotebookEdit `new_source`, MultiEdit an
  // `edits[]` of `new_string`s — every one can plant a credential, so every one is scanned.
  // MultiEdit is no longer in Claude Code's own tool table (tools-reference.md) or the
  // settings matcher that routes here (Claude verdict R2); the `edits[]` read stays as a
  // cheap, harmless guard in case that ever changes.
  // `diff` (Bob's `apply_diff`) and `replace`/`search` (`search_and_replace`) are Roo-lineage
  // field names the Bob docs never confirm — accepted when present, never
  // required, same as every field above. Only WRITTEN text is scanned: `search` and a diff's
  // SEARCH halves are text leaving the file (like Claude's `old_string`), so a secret there is
  // being removed — blocking it would stop the agent cleaning up a leak.
  // An MCP edit tool writes `newText`/`newString` (the filesystem server's `edit_file`: S2).
  const edits = Array.isArray(ti.edits) ? ti.edits.flatMap((e) => (e ? [e.new_string, e.newText, e.newString] : [])) : [];
  const body = [ti.content, ti.new_string, ti.new_source, diffReplaced(ti.diff), ti.replace, ti.newText, ti.newString, ...edits,
    ...(bobUnknown ? [bobUnknown.text] : [])].filter((v) => typeof v === 'string').join('\n');
  // `--no-secrets-gate`: the install switched Law I's scan off (user decision 2026-10-18). Only
  // this check stands down; the protected checks and process 1 below still run.
  // An unknown tool's carrier is any candidate: a `.env` it names does not show where the rest goes.
  const carrier = targets.find((p) => !DOTENV_RE.test(p));
  if (!args.noSecretsGate && body && carrier && SECRET_RE.test(body)) {
    // The file the call names, never a candidate that is only text; else the tool (`agyUnechoed`).
    const named = paths.find((p) => !DOTENV_RE.test(p));
    return ask(args, 'rule-gate', 'law-1', 'secret', { name: named === undefined ? String(payload.tool_name) : repoRel(named, payload),
      tool: String(payload && payload.tool_name) });
  }
  // Bob routes reads here too (`read_file` carries a path): only a write is External Gate's business.
  // A call that carries text to write is a write whatever its tool is called (`create_file`,
  // `append_to_file`, `apply_patch`, `save_file`): Bob's tool names are undocumented, so the name
  // alone let those past the store and gate-config checks. `ownershipBlock` reads a write the same way.
  // shortcut: a write that carries no text under a name outside WRITE_NAME_RE still reads as a
  // read; switch to an allowlist of Bob's read tools if Bob adds one.
  // Antigravity's hook runs on every tool (matcher "*"), so its reads arrive here as well, but by
  // an ALLOWLIST (`agy_read`, set by its payload lift from `READ_TOOLS`): every other name, known or
  // not, is judged as a write, never read off its name as Bob's are.
  const bobRead = HOST === 'antigravity' ? Boolean(payload && payload.agy_read === true && !body)
    : HOST === 'bob' && !bobUnknown && !body && !WRITE_NAME_RE.test(String((payload && payload.tool_name) || ''));
  // A key, credential or git hook file the call NAMES (S11), under Law I's switch as the guard's is.
  // Not a candidate an unknown tool only carries as text: an `ssh_connect` naming its key reads it.
  const keyFile = bobRead || args.noSecretsGate ? undefined : paths.find((q) => secretFile(q, payload && payload.cwd));
  if (keyFile !== undefined) {
    return ask(args, 'rule-gate', 'law-1', 'secret-file', { name: repoRel(keyFile, payload), tool: String(payload && payload.tool_name) });
  }
  const gated = bobRead ? null : gateTargets(args, payload, targets);
  if (gated !== null) return gated;
  // A read on Bob names the store too, and that is no write to refuse. `--no-rule-store`: process 1
  // is excluded (or its pack off), so a rule write is ordinary work and the gates below still judge it.
  const stored = bobRead || args.noRuleStore ? null : targets.find((q) => ruleGateTarget(q, args.root, payload && payload.cwd));
  const p = paths[0];
  if (!stored) {
    // The ownership first-write gate (./ownership-gate.mjs), last: every rule above outranks it.
    // `--no-ownership-gate`: the install switched it off (D25).
    const why = args.noOwnershipGate ? null : ownershipBlock(p, payload, body, args.root);
    if (why) return deny(args, 'rule-gate', 'ownership', why);
    // Only here: stdout carries one document, and an ask or a deny above already holds it.
    if (!bobRead && !args.noTestNote) testWeakenedNote(p, payload);
    return 0;
  }
  return ask(args, 'rule-gate', 'process-1', 'store',
    { name: ruleGateTarget(stored, args.root, payload && payload.cwd), pairs: askPairs(payload, stored) });
}
export const cmdRuleGate = guardGate(ruleGate, 'rule-gate');

/**
 * Whether `s`, one string of an unknown Antigravity tool, can name a file at all. Each candidate costs
 * a resolve on disk (about 1 ms, more with every part), so a body that cannot be a path is not paid
 * for: a 30 000-character `a/a/…` took 24 s, past any hook timeout. Judged on the form resolved
 * against the session folder, the form a host's own path cleaning reaches, never on the raw length:
 * `'./'.repeat(17000) + '.agents/hooks.json'` is that file. A name has no part past 255 characters
 * (NAME_MAX, NTFS's and ext4's limit) and at most `MAX_NAME_PARTS` parts: a deeper chain lands on a
 * gated file only through more symlink hops than any OS follows (40 on Linux, 63 on Windows).
 */
const MAX_NAME_PARTS = 256;
function nameable(s, base) {
  if (s.includes('\0')) return false;
  let abs;
  try { abs = path.resolve(typeof base === 'string' ? base : '.', s); } catch { return true; }
  const parts = abs.split(process.platform === 'win32' ? /[\\/]+/ : /\/+/).filter(Boolean);
  return parts.length <= MAX_NAME_PARTS && parts.every((p) => p.length <= 255);
}

/** External Gate on each of `targets`, by tool: the ask's exit code, or null when none is hit. */
function gateTargets(args, payload, targets) {
  for (const q of targets) {
    // The carrier rule is a write tool's alone: a shell call reaches `externalGate` with nothing to replay.
    const hit = externalGate(args, q, payload)
      ?? (!args.noExternalGate && carrierBlockChange(q, payload) ? { id: 'config', name: repoRel(q, payload), bobWhy: '' } : null);
    if (hit) return ask(args, 'rule-gate', 'rigor-5', hit.id, { ...hit, pairs: askPairs(payload, q), tool: String(payload.tool_name) });
  }
  return null;
}

// Bob's tools by the names its payload carries (Roo lineage; Bob 2.2.3's bundle, docs/concepts/
// host-matrix.md). A name outside this set is a tool the hook does not know: an MCP server's, or one
// Bob added since. Bob's MCP call is `use_mcp_tool`, whose own arguments ride as a JSON string.
const BOB_TOOLS = new Set(['read_file', 'write_to_file', 'apply_diff', 'insert_content', 'search_and_replace',
  'execute_command', 'list_files', 'search_files', 'list_code_definition_names', 'codebase_search',
  'ask_followup_question', 'attempt_completion', 'switch_mode', 'new_task', 'start_subtask', 'spawn_subagent',
  'fetch_instructions', 'update_todo_list', 'web_fetch', 'browser_action', 'access_mcp_resource']);
// A name that only reads, as the OpenCode guard's `readsOnly` reads an MCP tool's: a read verb as a
// word, and no write verb (`WRITE_NAME_RE`) anywhere in it.
const READ_NAME_RE = /(?:^|[^a-z])(?:read|get|list|search|find|grep|glob|view|query|stat|describe|show|fetch)(?:[^a-z]|$)/i;
// A key that names a file, or a string shaped like a path, as the guard's `argPaths` takes one.
const PATH_KEY_RE = /path|file|dest|target|out|dir|where|src|source|^to$|^from$/i;
const BOB_STRINGS_MAX = 4096;
// The JSON arguments of a `use_mcp_tool` call, or null when it carries none that parse to an object.
function bobMcpArguments(ti) {
  if (ti && ti.arguments && typeof ti.arguments === 'object') return ti.arguments;
  if (!ti || typeof ti.arguments !== 'string') return null;
  try { const v = JSON.parse(ti.arguments); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

/**
 * A Bob tool the hook does not know, read whole (review 2026-12, S2), as the Antigravity lift reads
 * an `agy_unknown` one: `text`, every string of the call (`use_mcp_tool`'s JSON arguments parsed),
 * for the secret scan, and `candidates`, the path-shaped strings among them (a path-like key, or a
 * separator and no blank), for the gate-config, External Gate and rule-store checks. Only the
 * path-shaped ones: on Bob every hit is a hard block, and a title that mentions `settings.json` is
 * no write to it. Null for a known tool, and for one whose name only reads (`READ_NAME_RE`; for
 * `use_mcp_tool`, the MCP tool's own `tool_name`). A call past the bounds THROWS (`guardGate`).
 */
function bobUnknownCall(ti, name) {
  const inner = name === 'use_mcp_tool' && typeof ti.tool_name === 'string' ? ti.tool_name : null;
  if (BOB_TOOLS.has(name) && inner === null) return null;
  const shown = inner ?? name;
  if (READ_NAME_RE.test(shown) && !WRITE_NAME_RE.test(shown)) return null;
  const texts = [];
  const candidates = [];
  const walk = (v, key, depth) => {
    if (depth > 32 || texts.length > BOB_STRINGS_MAX) throw new Error('the Bob tool call nests too deep or carries too many strings to read');
    if (typeof v === 'string') {
      texts.push(v);
      if (v && !/[\n\r]/.test(v) && (PATH_KEY_RE.test(key) || (/[\\/]/.test(v) && !/\s/.test(v)))) candidates.push(v);
    } else if (Array.isArray(v)) for (const x of v) walk(x, key, depth + 1);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k, depth + 1);
  };
  const mcp = inner === null ? null : bobMcpArguments(ti);
  walk(mcp ? { ...ti, arguments: mcp } : ti, '', 0);
  return { text: texts.join('\n'), candidates };
}

/**
 * A tool its host's hook does not know that NAMES no file: Antigravity's (`agy_unknown`, its payload
 * lift) and Bob's (`bobUnknownCall`, whose text arrives as `content`).
 * Its arguments are unknown, so a credential anywhere in its call may well be written somewhere, and
 * Law I asks for it whatever the path (review round 2, C2b). Every string of the call is still a
 * candidate for External Gate and the rule store (round 4, ruling R2: `{Uri: '.agents/hooks.json'}`).
 * The ownership and test-note checks need a file the call names, so they stay out.
 */
function agyPathless(args, ti, payload, targets) {
  const body = [ti.content, ti.new_string].filter((v) => typeof v === 'string').join('\n');
  if (!args.noSecretsGate && body && SECRET_RE.test(body)) {
    return ask(args, 'rule-gate', 'law-1', 'secret', { name: String(payload.tool_name), tool: String(payload.tool_name) });
  }
  const gated = gateTargets(args, payload, targets);
  if (gated !== null) return gated;
  const stored = args.noRuleStore ? null : targets.find((q) => ruleGateTarget(q, args.root, payload && payload.cwd));
  if (!stored) return 0;
  return ask(args, 'rule-gate', 'process-1', 'store',
    { name: ruleGateTarget(stored, args.root, payload && payload.cwd), pairs: askPairs(payload, stored) });
}

// For the git gate (a shell command's write targets) and the tool gate (Bob's MCP arguments).
export { externalGate, secretFile, ruleGateTarget, bobMcpArguments };
