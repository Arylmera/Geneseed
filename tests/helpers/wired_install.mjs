// A project or global install whose hooks are WIRED the way an emit of this machine wires them:
// a manifest recording the groups, and the settings file still carrying them.
//
// The stand-down (`globalHookStandingDown`, js/hosts/hosts.mjs) trusts a recorded hook only when
// its command starts with this machine's hook runner and carries the install's own `--root`
// (review 2026-12, S1), so a fixture must write that command, not a bare `hook <verb> --root r`.
// The head is `hookPrefix`'s direct form — this node, this checkout's `bin/geneseed-hook.mjs` — so
// it does not depend on which `GENESEED_HOME` the child process is handed.
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../../js/build/source.mjs';

/** The direct-form runner head an emit writes when it cannot write the shim. */
export const HOOK_HEAD = `"${process.execPath}" "${path.join(ROOT, 'bin', 'geneseed-hook.mjs')}"`;

/** The command an emit records for `verb` at the install `cfg`: `learn` keys on `--memory`. */
export function wiredCommand(cfg, verb) {
  return verb === 'learn'
    ? `${HOOK_HEAD} learn --memory "${path.join(cfg, 'memory')}"`
    : `${HOOK_HEAD} ${verb} --root "${cfg}"`;
}

/** The manifest's `settings_hooks` records for `verbs`, one group each under `event`. */
export function wiredGroups(cfg, verbs, event = 'X') {
  return verbs.map((verb) => ({ event, group: { hooks: [{ type: 'command', command: wiredCommand(cfg, verb) }] } }));
}

/**
 * Write `cfg`'s manifest and its Claude-shaped `settings.json` recording and carrying `verbs`.
 * Returns `cfg`.
 */
export function writeWiredInstall(cfg, verbs = ['context', 'git-gate', 'learn'], event = 'X') {
  fs.mkdirSync(cfg, { recursive: true });
  const groups = wiredGroups(cfg, verbs, event);
  fs.writeFileSync(path.join(cfg, '.geneseed-manifest.json'), JSON.stringify({ managed: { settings_hooks: groups } }));
  fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({ hooks: { [event]: groups.map((r) => r.group) } }));
  return cfg;
}
