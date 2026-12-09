/**
 * The Claude-family settings file (split out of `settings.mjs` in RF8): the hooks merge and
 * unwire Claude Code, OpenClaude and Bob share, and the other keys a Claude Code install sets
 * (`claudeMdExcludes`, `env`, the skill-listing keys and `autoMemoryEnabled`). Driven by
 * `js/build/emit-claude.mjs`, uninstall and deactivate.
 *
 * ONLY GENESEED'S OWN HANDLERS ARE EVER REWRITTEN. `mergeClaudeSettings` and
 * `unwireClaudeSettings` know one by its signature (`ownHandler`: the shim, a hook verb, this
 * install's root), replace or remove exactly those, and leave every other handler as found,
 * even inside a group Geneseed wrote. `GENESEED_HOOK_SNIFF` recognises the shim form for the
 * integrity check's warning. A 1.x install, wired before the shim, must rebuild first.
 */
import path from 'node:path';
import { isOsError } from '../lib/fs.mjs';
import { jsonDumpsCompact, parseJson, deepEquals, indexOfDeepEqual, get, has, isDict } from '../lib/json.mjs';
import { ANTIGRAVITY_HOOKS_FILE, ownHookVerb } from './hosts.mjs';
import {
  atomicWriteJson, handlersOf, loadJsonObject, ownHandler, readSettingsForMerge, shimMarked,
} from './settings-core.mjs';
import { claudeHookGroups } from './settings-groups.mjs';
import { antigravityClaims, mergeAntigravityHooks, unwireAntigravityHooks } from './settings-antigravity.mjs';

/**
 * Take one RECORDED group out of `hooks`, found as the manifest recorded it. True when something
 * went.
 *
 * A claim is the group as it sat on file, so it can hold a handler the user put inside our
 * group. That one stays: only the handlers naming the shim go (minus those `keep` spares), and
 * the group goes when nothing is left. A recorded group with no shim handler at all is an older
 * form (a 1.x interpreter command) and goes whole, as the manifest says.
 */
function dropRecorded(hooks, rec, keep) {
  const event = get(rec, 'event');
  const arr = get(hooks, event);
  if (!Array.isArray(arr)) return false;
  const at = indexOfDeepEqual(arr, get(rec, 'group'));
  if (at < 0) return false;
  const hs = handlersOf(arr[at]);
  const left = hs && hs.some(shimMarked) ? hs.filter((h) => !shimMarked(h) || keep(h)) : [];
  if (left.length && left.length === hs.length) return false;
  if (left.length) arr[at].hooks = left;
  else arr.splice(at, 1);
  if (!arr.length) delete hooks[event];
  return true;
}

/**
 * Walk every handler of the install at `cfg` (`ownHandler`) and put `decide(event, group, h)` in
 * its place: the handler itself (unchanged), a replacement, or null to remove it. A group goes
 * only when this emptied it, an event only when its last group went. No other handler is read
 * past the ownership test, in our group or out of it. True when anything changed.
 */
function rewriteOwn(hooks, cfg, decide) {
  let changed = false;
  for (const [event, arr] of Object.entries(hooks)) {
    if (!Array.isArray(arr)) continue;
    const emptied = new Set();
    for (const g of arr) {
      const hs = handlersOf(g);
      if (!hs) continue;
      const next = [];
      for (const h of hs) {
        const to = ownHandler(h, cfg) ? decide(event, g, h) : h;
        if (to) next.push(to);
        if (to !== h) changed = true;
      }
      if (next.length === hs.length && next.every((h, i) => h === hs[i])) continue;
      g.hooks = next;
      if (!next.length) emptied.add(g);
    }
    if (!emptied.size) continue;
    const kept = arr.filter((g) => !emptied.has(g));
    if (kept.length) hooks[event] = kept;
    else delete hooks[event];
  }
  return changed;
}

/**
 * `_build_settings._merge_claude_settings` — returns `[target, managed]`.
 *
 * Surgical, and PER HANDLER: every other key, the user's own groups and a user's handler inside
 * one of our groups survive. Each canonical group is one slot (event, matcher, verb). The
 * handler of this install that fills a slot (`ownHandler`) is replaced where it sits, as
 * `{...existing, ...canonical}`, so a field the user added to it stays; `shell` and
 * `onFailure` are ours and go when the canonical handler has none. `timeout` is ours too (every
 * canonical handler states one), but a value already on file wins over it: a user's own bound
 * stays. The cost: an install keeps the bound an earlier emit wrote, so changing a default here
 * reaches new handlers only. A handler of ours that fills
 * no slot, or a slot already filled, is removed: that is what stops a re-emit with other gate
 * flags, a retired event or a widened matcher from leaving the old handler beside the new one,
 * with or without a manifest. A slot nothing fills is appended as the canonical group.
 *
 * `managed` is the claim set: every group that now holds one of our handlers, AS IT SITS ON FILE
 * after the merge, so a group that was already there is claimed too and unwire removes it.
 *
 * `priorHooks` is the manifest's previously-recorded groups. One no longer canonical and still
 * on file loses its shim handlers that are not this root's — a moved `--root`, which the
 * signature cannot see, since another root reads as another install.
 *
 * REFUSED, NEVER OVERWRITTEN: a `hooks` that is not an object, or a canonical event whose value
 * is not an array (`"Stop": {}`). Both are the user's, however wrong, and writing our groups
 * there would replace them — `readSettingsForMerge`'s rule, one level down.
 *
 * `cfgDir` is the install's own dir — what the hooks carry as `--root` and under which
 * `memory/` lives. It is NOT always `dirname(p)`: Bob's global settings file is nested
 * (`~/.bob/settings/settings.json`), and deriving the root from it pointed every global Bob
 * hook at `~/.bob/settings` — memory learned where nothing reads it, excludes missed, and a
 * global that never stood down for a project install.
 */
export function mergeClaudeSettings(p, priorHooks = null, hookOpts = {},
  doctrines = null, excluded = [], host = 'claude', cfgDir = path.dirname(p), gates = {}) {
  const prior = (priorHooks || []).filter(isDict);
  // Antigravity's carrier is not a settings file: `mergeAntigravityHooks` owns one entry of it.
  // Routed here so reactivate, which re-merges through this function, reaches it too.
  if (host === 'antigravity' || path.basename(p) === ANTIGRAVITY_HOOKS_FILE) {
    const canonical = claudeHookGroups(cfgDir, hookOpts, doctrines, excluded, 'antigravity', gates);
    return [p, mergeAntigravityHooks(p, canonical) ? antigravityClaims(canonical) : prior];
  }
  const loaded = readSettingsForMerge(p, 'Hooks were not wired.');
  if (!loaded) return [p, prior];
  const [config, hadComments] = loaded;
  const canonical = claudeHookGroups(cfgDir, hookOpts, doctrines, excluded, host, gates);
  const refuse = (what) => {
    process.stderr.write(`[geneseed] ${what} in ${path.basename(p)} — NOT rewriting it `
      + '(fix the file, then re-run). Hooks were not wired.\n');
    return [p, prior];
  };
  if (has(config, 'hooks') && !isDict(config.hooks)) return refuse('"hooks" is not an object');
  const hooks = has(config, 'hooks') ? config.hooks : {};
  const bad = Object.keys(canonical).find((e) => has(hooks, e) && !Array.isArray(hooks[e]));
  if (bad) return refuse(`"hooks.${bad}" is not an array`);

  // One slot per canonical group: `claudeHookGroups` puts exactly one handler in each.
  const slots = [];
  const canonFlat = [];
  for (const [event, groups] of Object.entries(canonical)) {
    for (const g of groups) {
      canonFlat.push({ event, group: g });
      slots.push({ event, canon: g, matcher: get(g, 'matcher'), handler: g.hooks[0],
        verb: ownHookVerb(g.hooks[0].command, cfgDir), group: null });
    }
  }
  let changed = false;
  for (const rec of prior) {
    if (indexOfDeepEqual(canonFlat, rec) >= 0) continue;
    if (dropRecorded(hooks, rec, (h) => ownHandler(h, cfgDir))) changed = true;
  }
  if (rewriteOwn(hooks, cfgDir, (event, g, h) => {
    const verb = ownHookVerb(h.command, cfgDir);
    const slot = slots.find((s) => !s.group && s.event === event && s.verb === verb
      && s.matcher === get(g, 'matcher'));
    if (!slot) return null;
    slot.group = g;
    const merged = { ...h, ...slot.handler };
    for (const k of ['shell', 'onFailure']) if (!has(slot.handler, k)) delete merged[k];
    // The canonical handler states a `timeout` too: one already on file wins, so a user's own
    // bound is never replaced by ours.
    if (has(h, 'timeout')) merged.timeout = h.timeout;
    return deepEquals(merged, h) ? h : merged;
  })) changed = true;
  for (const s of slots) {
    if (s.group) continue;
    let arr = get(hooks, s.event);
    if (!Array.isArray(arr)) arr = hooks[s.event] = [];
    // A command the signature cannot read (no shim could be written and the fallback entry is
    // not named after it) is still found by equality, the old test.
    const at = s.verb ? -1 : indexOfDeepEqual(arr, s.canon);
    if (at < 0) {
      arr.push(s.canon);
      changed = true;
    }
    s.group = at < 0 ? s.canon : arr[at];
  }
  const claimed = [...new Set(slots.map((s) => s.group))];
  const managedNow = claimed.map((group) => ({
    event: slots.find((s) => s.group === group).event, group }));
  if (!changed) return [p, managedNow];
  if (hadComments) {
    // The exact groups, not a pointer to a sample: a sample cannot carry this install's shim
    // path, root or gate flags, and the one that shipped had drifted from the emitter.
    process.stderr.write(`[geneseed] ${path.basename(p)} has comments — not rewriting it `
      + '(your edits are kept). Merge this into it by hand:\n'
      + `${JSON.stringify({ hooks: canonical }, null, 2)}\n`);
    return [p, prior];
  }
  config.hooks = hooks;
  atomicWriteJson(p, config);
  return [p, managedNow];
}

/**
 * `_build_settings._unwire_claude_settings` — remove the recorded groups (`dropRecorded`), then,
 * given the install's `cfg`, every handler of that install still on file (`ownHandler`).
 *
 * The second pass is what a manifest alone could not do: a handler the user gave a `timeout`
 * after the emit no longer equals its claim, and one wired by an emit whose manifest was lost
 * was never claimed. Both would keep running after an uninstall. A handler that is not ours
 * stays, in our group or out of it; a hook naming our shim with another root is another
 * install's. With nothing recorded and nothing of ours on file, the file is not rewritten.
 *
 * Returns true when the file was actually rewritten, false when it bailed, so uninstall
 * can report reality instead of assuming success.
 */
export function unwireClaudeSettings(p, added, cfg = null) {
  // Antigravity's `hooks.json` has its own unwire, which finds our entry by the install's root.
  if (path.basename(p) === ANTIGRAVITY_HOOKS_FILE) return cfg ? unwireAntigravityHooks(p, cfg) : false;
  const recs = (added || []).filter(isDict);
  if (!recs.length && !cfg) return false;
  // Every state but a comment-free object declines: an unwire never rewrites what it could not
  // read whole, and a commented file would lose its comments.
  const { state, data: loaded, hadComments } = loadJsonObject(p);
  if (state !== 'ok' || hadComments) return false;
  const hooks = get(loaded, 'hooks');
  if (!isDict(hooks)) return false;
  let changed = false;
  for (const rec of recs) if (dropRecorded(hooks, rec, () => false)) changed = true;
  if (cfg && rewriteOwn(hooks, cfg, () => null)) changed = true;
  if (!recs.length && !changed) return false;
  if (!Object.keys(hooks).length) delete loaded.hooks;
  try {
    atomicWriteJson(p, loaded);
  } catch (e) {
    if (!isOsError(e)) throw e;
    return false;
  }
  return true;
}

/**
 * `_build_settings._wire_claude_excludes` — append-if-absent into `claudeMdExcludes`.
 * Returns the entries actually written.
 */
export function wireClaudeExcludes(p, excludes) {
  const want = (excludes || []).filter(Boolean);
  if (!want.length) return [];
  const loaded = readSettingsForMerge(p, 'Excludes were not wired.');
  if (!loaded) return [];
  const [config, hadComments] = loaded;
  let cur = get(config, 'claudeMdExcludes');
  if (!Array.isArray(cur)) cur = [];
  const added = want.filter((e) => indexOfDeepEqual(cur, e) < 0);
  if (!added.length) return [];
  if (hadComments) {
    process.stderr.write(`[geneseed] ${path.basename(p)} has comments — not rewriting it `
      + '(your edits are kept). Add to its "claudeMdExcludes" array by hand: '
      + `${jsonDumpsCompact(added)}\n`);
    return [];
  }
  cur.push(...added);
  config.claudeMdExcludes = cur;
  try {
    atomicWriteJson(p, config);
  } catch (e) {
    if (!isOsError(e)) throw e;
    process.stderr.write(`[geneseed] WARN: could not write ${p} (${e.message}) — `
      + 'claudeMdExcludes were not wired. Add to its "claudeMdExcludes" array by hand: '
      + `${jsonDumpsCompact(added)}\n`);
    return [];
  }
  return added;
}

/**
 * The `env` keys a Claude Code install arms. Foreman mode allows main → worker → sub-worker and
 * no deeper; Claude Code's own default is three layers, so the cap is written, not assumed.
 * Claude only: OpenClaude has no such cap in its source (checked on 0.31) and Bob documents none.
 */
export const CLAUDE_ENV = Object.freeze({ CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '2' });

/**
 * The top-level key a Claude Code install sets so the Reliquary is the one memory home: Claude Code's
 * own auto memory off (`autoMemoryEnabled`, docs code.claude.com/docs/en/memory). Recorded as
 * `managed.settings_memory` and merged like the listing keys (`wireClaudeListing`), so uninstall and
 * deactivate take back only our `false`. Claude only: OpenClaude's auto memory is not verified.
 */
export const CLAUDE_MEMORY = Object.freeze({ autoMemoryEnabled: false });

/**
 * Add-if-absent into `env`, the `wireClaudeExcludes` shape: a key the user already set, to any
 * value, is theirs and stays. Returns the `{key: value}` pairs actually written, which the
 * manifest records so uninstall removes only those.
 */
/**
 * @param {string} p
 * @param {Record<string, string>} [want]
 * @param {Record<string, string> | null} [recorded]
 */
export function wireClaudeEnv(p, want = CLAUDE_ENV, recorded = null) {
  if (isDict(recorded)) return reconcileClaudeEnv(p, want, recorded);
  const loaded = readSettingsForMerge(p, 'Its "env" keys were not wired.');
  if (!loaded) return {};
  const [config, hadComments] = loaded;
  // An `env` that is there but is not an object is the user's, however wrong: never replaced.
  if (has(config, 'env') && !isDict(config.env)) {
    process.stderr.write(`[geneseed] WARN: "env" in ${path.basename(p)} is not an object — `
      + `NOT rewriting it. Add to it by hand once it is one: ${jsonDumpsCompact(want)}\n`);
    return {};
  }
  const env = has(config, 'env') ? config.env : {};
  const added = Object.fromEntries(Object.entries(want || {}).filter(([k]) => !has(env, k)));
  if (!Object.keys(added).length) return {};
  if (hadComments) {
    process.stderr.write(`[geneseed] ${path.basename(p)} has comments — not rewriting it `
      + '(your edits are kept). Add to its "env" object by hand: '
      + `${jsonDumpsCompact(added)}\n`);
    return {};
  }
  config.env = { ...env, ...added };
  try {
    atomicWriteJson(p, config);
  } catch (e) {
    if (!isOsError(e)) throw e;
    process.stderr.write(`[geneseed] WARN: could not write ${p} (${e.message}) — `
      + `its "env" keys were not wired. Add to its "env" object by hand: ${jsonDumpsCompact(added)}\n`);
    return {};
  }
  return added;
}

/**
 * The replace-if-ours form of `wireClaudeEnv` (spec 2026-11-18-learn-model-row, D5), taken when the
 * caller passes what the manifest recorded. A value Geneseed owns can change (`GENESEED_LLM` follows the
 * `--learn` choice), so ownership is the record checked against the file, as `wireClaudeListing` does it:
 * - a key in `want` that is absent from the file is written and recorded;
 * - a key on file with exactly the recorded value is Geneseed's: replaced by `want`'s;
 * - any other key on file is the user's, even one equal to `want` with no record: untouched, unrecorded
 *   (and said on stderr when it differs from `want`'s, so the user learns why the choice did not apply);
 * - a recorded key `want` no longer names is removed while it still holds the recorded value.
 * Returns the `{key: value}` pairs Geneseed owns on file afterwards, which the manifest records.
 * A commented file is never rewritten: the wanted changes are printed for a hand merge.
 */
function reconcileClaudeEnv(p, want, recorded) {
  const wanted = want || {};
  // Nothing to write and nothing of ours to remove: the file is not read, so a settings file that is commented or
  // unreadable draws no warning for a key this build never touches (OpenClaude with `--learn off`).
  if (!Object.keys(wanted).length && !Object.keys(recorded).length) return {};
  const loaded = readSettingsForMerge(p, 'Its "env" keys were not wired.');
  if (!loaded) return { ...recorded };
  const [config, hadComments] = loaded;
  if (has(config, 'env') && !isDict(config.env)) {
    process.stderr.write(`[geneseed] WARN: "env" in ${path.basename(p)} is not an object — `
      + `NOT rewriting it. Add to it by hand once it is one: ${jsonDumpsCompact(wanted)}\n`);
    return { ...recorded };
  }
  const env = has(config, 'env') ? config.env : {};
  const ours = (k) => has(recorded, k) && has(env, k) && env[k] === recorded[k];
  const next = { ...env };
  const record = {};
  for (const k of new Set([...Object.keys(recorded), ...Object.keys(wanted)])) {
    if (has(wanted, k)) {
      if (!has(env, k) || ours(k)) { next[k] = wanted[k]; record[k] = wanted[k]; }
      // Only the learn command's refusal is news: MAX_SUBAGENT_SPAWN_DEPTH was always the user's to set, and said nothing.
      else if (env[k] !== wanted[k] && k === 'GENESEED_LLM') {
        process.stderr.write(`[geneseed] "env.${k}" in ${path.basename(p)} is set by you (${jsonDumpsCompact(env[k])}) `
          + `— kept, not replaced by ${jsonDumpsCompact(wanted[k])}. Remove it and rebuild to let Geneseed set it.\n`);
      }
    } else if (ours(k)) {
      delete next[k];
    }
  }
  const owned = () => Object.fromEntries(Object.keys(recorded).filter(ours).map((k) => [k, env[k]]));
  const changed = Object.keys({ ...env, ...next }).some((k) => has(env, k) !== has(next, k) || env[k] !== next[k]);
  if (!changed) return record;
  const config2 = { ...config };
  if (Object.keys(next).length) config2.env = next; else delete config2.env;
  if (hadComments) {
    const add = Object.fromEntries(Object.entries(record).filter(([k, v]) => env[k] !== v));
    const drop = Object.keys(env).filter((k) => !has(next, k));
    process.stderr.write(`[geneseed] ${path.basename(p)} has comments — not rewriting it `
      + '(your edits are kept). Merge its "env" keys by hand: set '
      + `${jsonDumpsCompact(add)}${drop.length ? `, remove ${drop.join(', ')}` : ''}\n`);
    return owned();
  }
  try {
    atomicWriteJson(p, config2);
  } catch (e) {
    if (!isOsError(e)) throw e;
    process.stderr.write(`[geneseed] WARN: could not write ${p} (${e.message}) — its "env" keys were not `
      + `wired. Set them by hand: ${jsonDumpsCompact(wanted)}\n`);
    return owned();
  }
  return record;
}

/** Remove each recorded `env` key while it still holds the recorded value; drop an empty `env`. */
export function unwireClaudeEnv(p, recorded) {
  if (!isDict(recorded) || !Object.keys(recorded).length) return;
  const { state, data: loaded, hadComments } = loadJsonObject(p);
  if (state !== 'ok' || hadComments) return;
  const env = get(loaded, 'env');
  if (!isDict(env)) return;
  const gone = Object.keys(recorded).filter((k) => has(env, k) && env[k] === recorded[k]);
  if (!gone.length) return;
  for (const k of gone) delete env[k];
  if (!Object.keys(env).length) delete loaded.env;
  try {
    atomicWriteJson(p, loaded);
  } catch (e) {
    if (!isOsError(e)) throw e;
  }
}

/**
 * The skill-listing keys of `--context-window` (`CONTEXT_WINDOWS`, js/build/source.mjs), merged
 * into top-level settings keys one by one. Returns the `{key: value}` pairs Geneseed owns after
 * the merge, which the manifest records (`managed.settings_listing`).
 *
 * UNLIKE `wireClaudeEnv`, A VALUE GENESEED OWNS CAN CHANGE: `200k` -> `1m` turns 80 into 120 and
 * takes the fraction away. So ownership is the record, checked against the file:
 * - a key absent from the file is written and recorded;
 * - a key on file with exactly the recorded value is Geneseed's: updated to `want`, or removed
 *   when `want` no longer names it;
 * - any other key on file is the user's, even one equal to `want` with no record, and it stays
 *   untouched and unrecorded, so uninstall never takes it.
 * A commented file is never rewritten: the wanted changes are printed for a hand merge and the
 * keys already owned stay recorded as they are on file.
 *
 * `label` names the keys in the messages: the same merge also owns `autoMemoryEnabled`
 * (`CLAUDE_MEMORY`, `managed.settings_memory`), under its own record.
 */
export function wireClaudeListing(p, wanted = {}, recorded = {}, label = 'skill-listing') {
  // Parsed, so every number is the `JsonNumber` the renderers require (`jsonDumpsCompact` below).
  const want = parseJson(JSON.stringify(wanted));
  const prior = isDict(recorded) ? recorded : {};
  const loaded = readSettingsForMerge(p, `Its ${label} keys were not wired.`);
  // A file that cannot be read changes nothing, so what this install owns stays on record.
  if (!loaded) return { ...prior };
  const [config, hadComments] = loaded;
  // `deepEquals`, never `===`: a parsed number is a `JsonNumber` wrapper (js/lib/json.mjs).
  const owned = (k) => has(prior, k) && has(config, k) && deepEquals(config[k], prior[k]);
  const next = { ...config };
  const record = {};
  for (const k of new Set([...Object.keys(prior), ...Object.keys(want)])) {
    if (has(want, k) && (!has(config, k) || owned(k))) {
      if (!has(config, k) || !deepEquals(config[k], want[k])) next[k] = want[k];
      record[k] = want[k];
    } else if (!has(want, k) && owned(k)) {
      delete next[k];
    }
  }
  const changed = Object.keys({ ...config, ...next })
    .some((k) => has(config, k) !== has(next, k) || !deepEquals(config[k], next[k]));
  if (!changed) return record;
  if (hadComments) {
    const add = Object.fromEntries(Object.entries(record).filter(([k, v]) => !deepEquals(config[k], v)));
    const drop = Object.keys(config).filter((k) => !has(next, k));
    process.stderr.write(`[geneseed] ${path.basename(p)} has comments — not rewriting it `
      + `(your edits are kept). Merge its ${label} keys by hand: set `
      + `${jsonDumpsCompact(add)}${drop.length ? `, remove ${drop.join(', ')}` : ''}\n`);
    return Object.fromEntries(Object.keys(prior).filter(owned).map((k) => [k, config[k]]));
  }
  try {
    atomicWriteJson(p, next);
  } catch (e) {
    if (!isOsError(e)) throw e;
    process.stderr.write(`[geneseed] WARN: could not write ${p} (${e.message}) — its `
      + `${label} keys were not wired. Set them by hand: ${jsonDumpsCompact(want)}\n`);
    return Object.fromEntries(Object.keys(prior).filter(owned).map((k) => [k, config[k]]));
  }
  return record;
}

/** Remove each recorded skill-listing key while it still holds the recorded value. */
export function unwireClaudeListing(p, recorded) {
  if (!isDict(recorded) || !Object.keys(recorded).length) return;
  const { state, data: loaded, hadComments } = loadJsonObject(p);
  if (state !== 'ok' || hadComments) return;
  const gone = Object.keys(recorded).filter((k) => has(loaded, k) && deepEquals(loaded[k], recorded[k]));
  if (!gone.length) return;
  for (const k of gone) delete loaded[k];
  try {
    atomicWriteJson(p, loaded);
  } catch (e) {
    if (!isOsError(e)) throw e;
  }
}

/** `_build_settings._unwire_claude_excludes`. */
export function unwireClaudeExcludes(p, excludes) {
  if (!excludes || !excludes.length) return;
  const { state, data: loaded, hadComments } = loadJsonObject(p);
  if (state !== 'ok' || hadComments) return;
  const cur = get(loaded, 'claudeMdExcludes');
  if (!Array.isArray(cur)) return;
  for (const e of excludes) {
    const at = indexOfDeepEqual(cur, e);
    if (at >= 0) cur.splice(at, 1);
  }
  if (cur.length) loaded.claudeMdExcludes = cur;
  else delete loaded.claudeMdExcludes;
  try {
    atomicWriteJson(p, loaded);
  } catch (e) {
    if (!isOsError(e)) throw e;
  }
}
