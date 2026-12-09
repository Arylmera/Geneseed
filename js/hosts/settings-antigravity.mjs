/**
 * Antigravity's carrier (split out of `settings.mjs` in RF8): not a settings file but
 * `hooks.json`, of which Geneseed owns one top-level entry. The Claude-shaped groups of
 * `./settings-groups.mjs` converted to its form, merged into that entry, and taken back out.
 * `./settings-claude.mjs` routes an Antigravity merge or unwire here.
 */
import path from 'node:path';
import { isOsError } from '../lib/fs.mjs';
import { deepEquals, get, isDict } from '../lib/json.mjs';
import { ANTIGRAVITY_HOOK_ENTRY } from './hosts.mjs';
import {
  atomicWriteJson, handlersOf, loadJsonObject, ownHandler, readSettingsForMerge, shimMarked,
} from './settings-core.mjs';

/** Antigravity's events and their form: a tool event holds groups, every other event flat handlers. */
const ANTIGRAVITY_EVENTS = Object.freeze({ PreToolUse: 'grouped', PostToolUse: 'grouped', SessionStart: 'flat', Stop: 'flat' });

/**
 * Claude-shaped hook groups (`claudeHookGroups`) in Antigravity's `hooks.json` form. A tool event
 * becomes `{matcher: "*", hooks}`, every other event a flat handler list. An event outside
 * `ANTIGRAVITY_EVENTS` is dropped: SubagentStop (a subagent fires its own Stop), PreCompact (there
 * is no compaction event), and any event Antigravity was not measured to fire.
 */
export function toAntigravityHooks(groups) {
  /** @type {Record<string, object[]>} */
  const out = {};
  for (const [event, gs] of Object.entries(groups || {})) {
    const form = ANTIGRAVITY_EVENTS[event];
    if (!form || !Array.isArray(gs)) continue;
    out[event] = gs.flatMap((g) => {
      const hs = handlersOf(g) || [];
      return form === 'grouped' ? [{ matcher: '*', hooks: hs }] : hs;
    });
  }
  return out;
}

/**
 * The claims of an Antigravity merge, in the manifest's `{event, group}` form, as `hooksOnFile`
 * (./hosts.mjs) reads them back: a group as written, a flat handler wrapped as `{hooks: [h]}`.
 * One form for every host is what lets `liveRecordedHooks` and `settingsIntegrityCheck` read them.
 */
export function antigravityClaims(groups) {
  return Object.entries(toAntigravityHooks(groups)).flatMap(([event, items]) => items
    .map((item) => ({ event, group: Array.isArray(get(item, 'hooks')) ? item : { hooks: [item] } })));
}

/**
 * An item of an Antigravity event list with Geneseed's handlers taken out: the item itself when it
 * names no shim, a group cut down to the handlers that do not, or null when nothing of it is left.
 * `drop` says which handlers go.
 */
function withoutOurs(item, drop) {
  const hs = handlersOf(item);
  if (!hs) return drop(item) ? null : item;
  const left = hs.filter((h) => !drop(h));
  if (left.length === hs.length) return item;
  return left.length ? { ...item, hooks: left } : null;
}

/**
 * Our `"geneseed"` entry as it should be: `want`'s events first, each followed by the items the
 * user put in it (no Geneseed shim in them, `withoutOurs`), then any other event the user added,
 * and every non-event key of the entry kept as it was (`enabled` among them). A handler that names
 * our shim is ours whatever root it carries, and is replaced by `want`'s.
 */
function antigravityEntry(prior, want) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [k, v] of Object.entries(prior)) if (!Array.isArray(v)) out[k] = v;
  const userEvents = Object.keys(prior).filter((k) => Array.isArray(prior[k]));
  for (const event of [...new Set([...Object.keys(want), ...userEvents])]) {
    const kept = Array.isArray(prior[event]) ? prior[event].map((i) => withoutOurs(i, shimMarked)).filter(Boolean) : [];
    const items = [...(want[event] || []), ...kept];
    if (items.length) out[event] = items;
  }
  return out;
}

/**
 * Write Geneseed's hooks into Antigravity's `hooks.json`, as its one top-level entry `"geneseed"`.
 * True when that entry is on file as wanted, false when the file was refused.
 *
 * MERGED BY VALUE, as the Claude settings merge is: the file is parsed and written back whole in
 * Geneseed's form (2-space indent, the platform's line ending), so every other top-level key keeps
 * its value and its order, never read past its name, but not its bytes. Inside our entry, our
 * handlers are replaced and what the user put there is kept (`antigravityEntry`): their own
 * handlers and groups, and a key such as `enabled`, so a user who turned the entry off keeps it off
 * across a rebuild, and doctor's integrity check names it. When nothing changes, nothing is
 * written, so a second merge leaves the bytes as they were. Refused, never overwritten: whatever
 * `readSettingsForMerge` refuses, and a file with comments, which gets the Claude settings merge's
 * message and the entry to paste.
 *
 * `hooks.json` is never an owned file: the global one, `~/.gemini/config/hooks.json`, exists on a
 * machine before any install, and uninstall takes our handlers out rather than the file.
 */
export function mergeAntigravityHooks(p, groups) {
  const loaded = readSettingsForMerge(p, 'Hooks were not wired.');
  if (!loaded) return false;
  const [config, hadComments] = loaded;
  const prior = get(config, ANTIGRAVITY_HOOK_ENTRY);
  const want = toAntigravityHooks(groups);
  const entry = antigravityEntry(isDict(prior) ? prior : {}, want);
  if (deepEquals(prior, entry)) return true;
  if (hadComments) {
    process.stderr.write(`[geneseed] ${path.basename(p)} has comments — not rewriting it `
      + '(your edits are kept). Merge this into it by hand:\n'
      + `${JSON.stringify({ [ANTIGRAVITY_HOOK_ENTRY]: want }, null, 2)}\n`);
    return false;
  }
  config[ANTIGRAVITY_HOOK_ENTRY] = entry;
  atomicWriteJson(p, config);
  return true;
}

/**
 * Take the install at `cfg`'s handlers (`ownHandler`) out of Antigravity's `hooks.json` entry
 * `"geneseed"`: a handler naming another root is another install's and stays. What the user put in
 * the entry stays too; the entry goes once no event is left in it. The rest of the file keeps its
 * value, and an emptied file stays as `{}`, since the global one existed before Geneseed did. A
 * commented or unreadable file is never rewritten. True when the file was rewritten.
 */
export function unwireAntigravityHooks(p, cfg) {
  const { state, data: loaded, hadComments } = loadJsonObject(p);
  if (state !== 'ok' || hadComments) return false;
  const entry = get(loaded, ANTIGRAVITY_HOOK_ENTRY);
  if (!isDict(entry)) return false;
  let changed = false;
  /** @type {Record<string, unknown>} */
  const next = {};
  for (const [k, v] of Object.entries(entry)) {
    if (!Array.isArray(v)) { next[k] = v; continue; }
    const items = v.map((i) => withoutOurs(i, (h) => ownHandler(h, cfg)));
    if (items.some((i, at) => i !== v[at])) changed = true;
    const left = items.filter(Boolean);
    if (left.length) next[k] = left;
  }
  if (!changed) return false;
  if (Object.values(next).some(Array.isArray)) loaded[ANTIGRAVITY_HOOK_ENTRY] = next;
  else delete loaded[ANTIGRAVITY_HOOK_ENTRY];
  try {
    atomicWriteJson(p, loaded);
  } catch (e) {
    if (!isOsError(e)) throw e;
    return false;
  }
  return true;
}
