/**
 * The shared half of the host-config WIRING layer (`js/hosts/settings*.mjs`, split out of
 * `settings.mjs` in RF8): the one JSON-object reader every merge, unwire and console view goes
 * through (`loadJsonObject`), the one atomic writer (`atomicWriteJson`), the read-for-merge
 * refusal (`readSettingsForMerge`), the doctrine-rule tests that decide which gates a build
 * wires (`consentRuleOn`, `ruleOn`, `ruleFlags`), the handler-ownership predicates the Claude
 * and Antigravity merges share (`ownHandler`, `shimMarked`, `handlersOf`), and the settings
 * integrity check. It imports none of its siblings, so every sibling can import it.
 *
 * THE STDOUT RULE BINDS HARDEST HERE. The hooks this layer writes signal their verdict as
 * a JSON object on stdout and return 0 on EVERY path (`|| exit 0`, or `; exit 0` in the
 * PowerShell form, is not what it looks like — see the shim comment in `./settings-groups.mjs`),
 * so a stray byte printed on a hook path does not make noise, it silently disables a gate.
 * Everything printed in this layer is a generator-time message; the split between them is
 * asserted absolutely by `tests/unit/settings_jsonc.test.mjs` and
 * `tests/unit/settings_integrity.test.mjs`. The asymmetry (`_warn_commented_jsonc` prints to
 * STDOUT, every other message to stderr) is inherited from `_build_settings.py` and kept
 * deliberately rather than tidied.
 *
 * ONE KNOWN DIVERGENCE, recorded rather than reproduced. JS objects order integer-like
 * keys first, so a settings.json carrying a `"1"` or `"2"` at any level comes back from
 * `JSON.parse` reordered and this layer writes it back reordered — Python preserves the
 * file's order. Measured (`{"b":1,"2":2,"a":3}` → `{"2":2,"b":1,"a":3}`); no key any
 * writer here produces is numeric, and no data is lost, but a user's own numeric key moves.
 * Fixing it means parsing into a Map and threading that through every accessor, which is a
 * much larger change than the defect.
 */
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { readText, writeTextAtomic, isOsError } from '../lib/fs.mjs';
import {
  jsonDumpsCompact, jsonDumpsIndent, parseJson, deepEquals, formatRepr, indexOfDeepEqual, get, isDict, readJsonc,
} from '../lib/json.mjs';
import { SHIM_MARK } from './shim.mjs';
import { hooksOnFile, ownHookVerb } from './hosts.mjs';

/**
 * Is the `process` doctrine pack active for the install being emitted?
 *
 * ⚠ FAIL CLOSED, and the shape of the test is the whole point. Anything that is not an
 * explicit array — `null`, `undefined`, a caller that never learned about packs — means
 * "unknown", and unknown keeps the consent gate wired. `doctrinesOfDir` returns exactly that
 * `null` for a pre-migration install, and `d?.includes('process')` would read it as "off" and
 * silently unwire the gate from every carrier on disk. An empty array is NOT unknown: it is a
 * deliberate `--doctrines none`, and it turns the gate off.
 */
const processPackOn = (d) => !Array.isArray(d) || d.includes('process');

/**
 * The address of the rule the git gate IS. Not a pack any more — a rule.
 *
 * ⚠ THE GATE MOVED FROM THE PACK TO THE RULE, and the reason is that the pack stopped being
 * the unit a user toggles. With per-rule exclusion an install can keep every other `process`
 * rule and drop this one; keying the boundary on `d.includes('process')` would then leave the
 * hook wired for a rule the carrier no longer states — prompt and boundary disagreeing, which
 * is the single thing this design forbids in either direction.
 *
 * `excluded` defaults to `[]` for the same fail-closed reason `excludedRulesOfDir` does: a
 * caller that has not learned about the second axis excludes nothing, so the gate stays. Every
 * pre-existing call site keeps its exact behaviour without being touched.
 */
const CONSENT_RULE = 'process.5';
export const consentRuleOn = (d, excluded = []) =>
  processPackOn(d) && !(Array.isArray(excluded) && excluded.includes(CONSENT_RULE));

/**
 * The same test for any rule whose hook goes with its text (owner decision, 2026-11-08): the rule's
 * pack is on (unknown counts as on, like `processPackOn`) and the rule is not excluded. So excluding
 * the rule, or its whole pack, drops its hook, as it drops process 5's. Process 1 (Persist Insight)
 * is the rule-store ask; ops 2 (Commands Must Return) the root-scan check. Each flag is emitted only
 * when its rule is off, so a build that keeps both is byte-identical to one from before.
 */
export const STORE_RULE = 'process.1';
const ROOT_SCAN_RULE = 'ops.2';
export const ruleOn = (id, d, excluded = []) => (!Array.isArray(d) || d.includes(id.split('.')[0]))
  && !(Array.isArray(excluded) && excluded.includes(id));
/** The derived hook flags of `ruleOn`, in emit order. `verb` keeps each flag to the verbs that read it. */
export function ruleFlags(verb, d, excluded) {
  const store = ['git-gate', 'rule-gate', 'tool-gate', 'learn'].includes(verb) && !ruleOn(STORE_RULE, d, excluded);
  const scan = ['git-gate', 'tool-gate'].includes(verb) && !ruleOn(ROOT_SCAN_RULE, d, excluded);
  return `${store ? ' --no-rule-store' : ''}${scan ? ' --no-root-scan' : ''}`;
}

/**
 * A config file read as a JSON OBJECT, classified rather than decided:
 * `{ state, data, hadComments }`, `state` one of
 * - `'absent'`     — no file at `p`
 * - `'unreadable'` — it exists and the read threw (`error` carries why)
 * - `'invalid'`    — it does not parse (`data` null)
 * - `'notObject'`  — it parses, to something that is not an object (`[]`, `3`)
 * - `'ok'`         — `data` is the object.
 *
 * ONE READER, MANY POLICIES. Ten call sites had each restated read → `readJsonc` → `isDict`, and
 * their refusal rules had drifted: some warned, some returned `false`, some swallowed a
 * non-OS throw. The reading is the same everywhere and lives here; what a state MEANS stays at
 * the caller, because it really does differ — a merge must refuse to rewrite a file it could
 * not read, an unwire just declines, an integrity check reports. `hadComments` is reported in
 * every state that got as far as the text, since `mcpCommented` asks it of files that do not
 * parse.
 *
 * `strict` reads plain JSON (`parseJson`) — comments and trailing commas are then `'invalid'`.
 * The Claude-style MCP configs are strict by contract (see `mcpLoad`).
 */
export function loadJsonObject(p, { strict = false } = {}) {
  if (!existsSync(p)) return { state: 'absent', data: null, hadComments: false };
  let text;
  try {
    text = readText(p);
  } catch (e) {
    if (!isOsError(e)) throw e;
    return { state: 'unreadable', data: null, hadComments: false, error: e };
  }
  // A leading UTF-8 BOM is not content: Windows PowerShell 5 `Set-Content -Encoding UTF8` writes
  // one, `readText` keeps it (a Python-port decode with no BOM rule), and neither JSON parser
  // accepts it — a valid file read `invalid`, so the emit refused to rewrite it and wired no hooks.
  // Stripped HERE, where user JSON is parsed, not in `readText`, which every text reader shares.
  // The merge writes back through `jsonDumps` without a BOM, so a rewrite drops it; the file stays valid.
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  let data;
  let hadComments = false;
  if (strict) {
    try { data = parseJson(text); } catch { data = null; }
  } else {
    [data, hadComments] = readJsonc(text);
  }
  if (data === null) return { state: 'invalid', data, hadComments };
  return { state: isDict(data) ? 'ok' : 'notObject', data, hadComments };
}

/**
 * `_build_settings._atomic_write_json` — pretty JSON, parent directory created first, written
 * through `writeTextAtomic` (js/lib/fs.mjs), which is the ONE atomic writer: a pid-tagged
 * sibling temp file and a rename that Windows retries for about 2 s. Throws on failure, as the
 * Python does, and never leaves the temp file behind.
 *
 * The user-owned configs this codebase rewrites go through it — settings, `opencode.json`, MCP
 * configs, the global install manifest at uninstall — because a plain write that dies half-way
 * through leaves a truncated file where the user's config was. The build driver's manifest
 * writes use `writeTextAtomic` with the same `jsonDumpsIndent` text.
 */
export function atomicWriteJson(p, config) {
  mkdirSync(path.dirname(p), { recursive: true });
  writeTextAtomic(p, `${jsonDumpsIndent(config)}\n`);
}

/**
 * An existing settings file read for a read-modify-write: `[config, hadComments]`, or `null`
 * after saying on stderr why the file must NOT be rewritten.
 *
 * Every refusal is the same refusal `mergeOpencodeJson` makes, for the same reason: the merge
 * starts from `{}` when it has nothing to start from, and `atomicWriteJson` would then
 * replace the user's file with Geneseed's keys alone. A syntax error, valid JSON that is not
 * an object (`[]`), and a file that exists but cannot be read are all "nothing to start
 * from", and none of them is the user's consent to be overwritten. An ABSENT file is the one
 * real empty start: `[{}, false]`.
 */
export function readSettingsForMerge(p, consequence) {
  const { state, data, hadComments, error } = loadJsonObject(p);
  if (state === 'absent') return [{}, false];
  if (state === 'unreadable') {
    process.stderr.write(`[geneseed] WARN: could not read ${p} (${error.message}) — NOT `
      + `touching it. ${consequence}\n`);
    return null;
  }
  if (state === 'invalid') {
    process.stderr.write(`[geneseed] ${path.basename(p)} is not valid JSON — NOT `
      + `rewriting it (fix the syntax, then re-run). ${consequence}\n`);
    return null;
  }
  if (state === 'notObject') {
    process.stderr.write(`[geneseed] ${path.basename(p)} is not a JSON object — NOT `
      + `rewriting it (fix the file, then re-run). ${consequence}\n`);
    return null;
  }
  return [data, hadComments];
}

/** Is this handler Geneseed's, for the install at `cfg`? `ownHookVerb` (./hosts.mjs) says how. */
export function ownHandler(h, cfg) {
  return isDict(h) && ownHookVerb(get(h, 'command'), cfg) !== null;
}

/** A handler whose command names the shim, whatever root it carries. */
export const shimMarked = (h) => isDict(h) && typeof get(h, 'command') === 'string'
  && h.command.includes(SHIM_MARK);

/** A group's handler list, or null for a value that is not a group. */
export const handlersOf = (g) => (isDict(g) && Array.isArray(get(g, 'hooks')) ? g.hooks : null);

// ---- Settings integrity check -----------------------------------------------------
// Substrings that mark a hook command as Geneseed's. Every install since the shim names it; the
// floor is stated, not guessed at: a 1.x install, wired to an interpreter and a checkout, must
// rebuild first, or its hooks read as the user's own.
export const GENESEED_HOOK_SNIFF = [SHIM_MARK];

/**
 * `_build_settings._settings_hook_groups` — flatten the file's hooks to [event, group] pairs.
 * `hooksOnFile` (./hosts.mjs) reads a Claude `hooks` key or Antigravity's `hooks.json` entries.
 */
function settingsHookGroups(p, loaded) {
  const hooks = hooksOnFile(p, loaded);
  if (!isDict(hooks)) return [];
  const out = [];
  for (const [event, groups] of Object.entries(hooks)) {
    if (Array.isArray(groups)) {
      for (const g of groups) if (isDict(g)) out.push([event, g]);
    }
  }
  return out;
}

/**
 * `_build_settings._settings_integrity_check` — does the file match what the manifest
 * claims was wired (`expect='present'`) or unwired (`expect='absent'`)?
 *
 * Returns the problems and ALSO prints them; never raises. A COMMENTED file IS still
 * checked: emit and unwire both refuse to touch one, which is exactly how hooks linger
 * after an uninstall, so the one state they will not write is the one that must not escape
 * verification.
 */
export function settingsIntegrityCheck(p, managed, expect = 'present') {
  const problems = [];
  const flush = () => {
    for (const x of problems) process.stderr.write(`[geneseed] WARN: ${x}\n`);
    return problems;
  };
  const m = isDict(managed) ? managed : {};
  const { state, data: loaded, error } = loadJsonObject(p);
  if (state === 'absent') {
    if (expect === 'present') {
      problems.push(`${p}: file does not exist, but hooks/excludes were supposed to be `
        + 'wired into it');
    }
    return flush();
  }
  if (state === 'unreadable') {
    problems.push(`${p}: could not read the file (${error.message})`);
    return flush();
  }
  if (state !== 'ok') {
    problems.push(`${p}: not a JSON object — cannot verify hooks/excludes`);
    return flush();
  }

  const presentGroups = settingsHookGroups(p, loaded);
  const recordedHooks = (get(m, 'settings_hooks') || []).filter(isDict);
  // BY HANDLER, not by group: a recorded group is on file when each of its Geneseed handlers'
  // commands still runs under that event, whatever else the user did to the group (a `timeout`
  // on our handler, a hook of their own beside it). A recorded group naming no shim — an older
  // form — keeps the whole-group comparison.
  const key = (event, h) => `${formatRepr(event ?? null)}\u0000${h.command}`;
  const onFile = new Set(presentGroups.flatMap(([event, g]) => (handlersOf(g) || [])
    .filter((h) => isDict(h) && typeof get(h, 'command') === 'string').map((h) => key(event, h))));
  const recordedCommands = new Set();
  for (const rec of recordedHooks) {
    const event = get(rec, 'event');
    const group = get(rec, 'group');
    const ours = (handlersOf(group) || []).filter(shimMarked);
    for (const h of ours) recordedCommands.add(key(event, h));
    const whole = () => presentGroups.some(([e, g]) => deepEquals(e, event) && deepEquals(g, group));
    const live = ours.filter((h) => onFile.has(key(event, h))).length;
    if (expect === 'present' && !(ours.length ? live === ours.length : whole())) {
      problems.push(`${p}: recorded hook group missing — event=${formatRepr(event ?? null)} `
        + `group=${jsonDumpsCompact(group ?? null, { bareInts: true })}`);
    } else if (expect === 'absent' && (ours.length ? live > 0 : whole())) {
      problems.push(`${p}: recorded hook group still present after unwire — `
        + `event=${formatRepr(event ?? null)} group=${jsonDumpsCompact(group ?? null, { bareInts: true })}`);
    }
  }

  let exclCur = get(loaded, 'claudeMdExcludes');
  exclCur = Array.isArray(exclCur) ? exclCur : [];
  for (const entry of (get(m, 'settings_excludes') || [])) {
    const hit = indexOfDeepEqual(exclCur, entry) >= 0;
    if (expect === 'present' && !hit) {
      problems.push(`${p}: recorded claudeMdExcludes entry missing: ${formatRepr(entry)}`);
    } else if (expect === 'absent' && hit) {
      problems.push(`${p}: recorded claudeMdExcludes entry still present after unwire: `
        + `${formatRepr(entry)}`);
    }
  }

  // Geneseed-PATTERN handlers present but not among the recorded commands — warn only, never
  // auto-delete (they may be user-authored, or a claim this run legitimately did not
  // inherit).
  for (const [event, group] of presentGroups) {
    if ((handlersOf(group) || []).some((h) => isDict(h) && typeof get(h, 'command') === 'string'
      && GENESEED_HOOK_SNIFF.some((mk) => h.command.includes(mk))
      && !recordedCommands.has(key(event, h)))) {
      problems.push(`${p}: Geneseed-pattern hook present but NOT recorded in the manifest `
        + `(event=${formatRepr(event)}) — possibly user-authored; left alone`);
    }
  }

  return flush();
}
