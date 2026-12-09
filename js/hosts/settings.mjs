/**
 * `_build_settings.py` in Node — the host-config WIRING layer, now a BARREL.
 *
 * The layer edits files the USER co-owns, and the runtime drives it as well as the emit. RF8
 * split it by host concern; this file only re-exports, so its importers need not change in the
 * same release:
 * - `./settings-core.mjs`: the reader (`loadJsonObject`), the atomic writer, the rule tests,
 *   handler ownership and the integrity check. Its docblock holds the stdout rule.
 * - `./settings-opencode.mjs`: `opencode.json`, its permission gates and their reconcile.
 * - `./settings-groups.mjs`: the hook groups every hook host is wired with.
 * - `./settings-claude.mjs`: the Claude-family `settings.json` merges and unwires.
 * - `./settings-antigravity.mjs`: Antigravity's `hooks.json` entry.
 * The hook SHIM the merged hooks call lives in `./shim.mjs`, so the CLI's every-run dead-shim
 * check need not load this layer.
 *
 * ⚠ KEPT FOR ONE VERSION: this barrel is removed in 6.7.0. Import from the module that owns the
 * name instead. It re-exports by name, never `export *`, so its surface is exactly the one the
 * unsplit file had and a name two modules both declared could not drop out silently.
 */
export { readJsonc } from '../lib/json.mjs';
export {
  GENESEED_HOOK_SNIFF, atomicWriteJson, loadJsonObject, ownHandler, settingsIntegrityCheck,
} from './settings-core.mjs';
export {
  OWNED_VERDICT, mergeOpencodeJson, opencodeEditAsks, opencodeTarget, prunableGates,
} from './settings-opencode.mjs';
export {
  CLAUDE_SHELL_MATCHER, CLAUDE_WRITE_MATCHER, GATE_DOWN, hookGroups,
  // The name before RF8b, when the function served four hosts under one host's name. Removed with
  // this barrel in 6.7.0.
  hookGroups as claudeHookGroups,
} from './settings-groups.mjs';
export {
  CLAUDE_ENV, CLAUDE_MEMORY, mergeClaudeSettings, unwireClaudeEnv, unwireClaudeExcludes, unwireClaudeListing,
  unwireClaudeSettings, wireClaudeEnv, wireClaudeExcludes, wireClaudeListing,
} from './settings-claude.mjs';
export {
  mergeAntigravityHooks, toAntigravityHooks, unwireAntigravityHooks,
} from './settings-antigravity.mjs';
