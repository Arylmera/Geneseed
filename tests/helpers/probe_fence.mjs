// THE FENCE BETWEEN A REAL HOST SESSION AND THE REAL MACHINE TIER.
//
// On 2026-12-09 a run of `tests/skill_triggers.mjs` on OpenCode wrote five invented facts, and 202
// gate-log lines, into the operator's real `~/.config/geneseed/memory`: the probe moved
// `XDG_CONFIG_HOME` and removed the bundle's plugins, but OpenCode 2 ran the session inside its
// shared background service, which carried the operator's own environment and global plugins. The
// `--standalone` flag closed that path, and nothing would have caught a second one. So:
//
//   - `probeEnv` is the ONE env every probe session gets, whatever the host adapter returned. It
//     moves every variable the tier and the learn writers resolve through, and turns usage off.
//     Applied in the driver's body, around `host.prepare(...)`, so an adapter added later cannot
//     skip it. It moves the store, not the host: learn itself is off per host in the driver.
//   - `tierSnapshot` / `tierGrowth` are the observation: the memory fact files by name and the
//     gate log's line count, which is all a learn run writes into a tier. The probe compares its
//     start and its end; `tests/shim_intact.mjs --start` records a baseline that its next plain
//     run compares against. `gates.jsonl` and `usage.jsonl` are not watched: their writers put them
//     in an INSTALL's `notebook/` (`~/.claude/notebook/`, an OpenCode config dir), never in the
//     tier, and a live session appends to those all day. The probe keeps its sessions off them
//     instead: Claude hooks off, OpenCode plugins removed, usage off, `--ambient` refused on OpenCode.
//
// HOME and USERPROFILE stay real. Claude Code finds its subscription login under the OS home and
// OpenCode finds its home through the OS whatever HOME says; copying a credential into the sandbox
// repeats the inline-key incident `skill_triggers.mjs` already records. The tier does not follow
// HOME anyway: `machineDir()` reads `XDG_CONFIG_HOME`, and a learn writer reads `GENESEED_MEMORY`
// first.
import fs from 'node:fs';
import path from 'node:path';

import { machineDir } from '../../js/lib/machine-dir.mjs';
import { GATE_LOG } from '../../js/hosts/memory-files.mjs';

/**
 * The env a probe session runs with: `env` (what the host adapter prepared) with the tier moved
 * into `sandbox`. Creates the directories it names, because the OpenCode learn plugin takes
 * `GENESEED_MEMORY` only when it is an existing directory, and falls through to the real tier
 * otherwise.
 *
 * `ambient` keeps `XDG_CONFIG_HOME` real, because that is where the operator's OpenCode config
 * lives and `--ambient` exists to route against it. The memory store, the shim home and usage stay
 * fenced in both modes.
 */
export function probeEnv(env, sandbox, { ambient = false } = {}) {
  const out = { ...env };
  // Case-insensitively: on Windows a parent may spell a key in any case (`sandbox.mjs`, `cellEnv`).
  const drop = (name) => { for (const k of Object.keys(out)) if (k.toLowerCase() === name.toLowerCase()) delete out[k]; };
  const set = (name, value) => { drop(name); out[name] = value; };
  // A user's own learn model, and a harness path that names a real install's memory.
  drop('GENESEED_LLM');
  drop('GENESEED_HARNESS');
  set('GENESEED_MEMORY', path.join(sandbox, 'tier-memory'));
  set('GENESEED_HOME', path.join(sandbox, 'geneseed-home'));
  set('GENESEED_NO_USAGE', '1');
  if (!ambient) set('XDG_CONFIG_HOME', path.join(sandbox, 'xdg'));
  for (const d of [out.GENESEED_MEMORY, out.GENESEED_HOME, ...(ambient ? [] : [out.XDG_CONFIG_HOME])]) {
    fs.mkdirSync(d, { recursive: true });
  }
  return out;
}

function lineCount(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return text.split('\n').filter((l) => l.trim()).length;
  } catch { return 0; }
}

/**
 * What a learn run has written into `tier`: the memory fact files by name, and the gate log's line
 * count. `at` dates the reading, so a stale baseline says how old it is. Reads nothing else.
 */
export function tierSnapshot(tier = machineDir()) {
  const mem = path.join(tier, 'memory');
  let facts = [];
  try { facts = fs.readdirSync(mem).filter((n) => n.endsWith('.md')).sort(); } catch { /* no store */ }
  return {
    tier,
    at: new Date().toISOString(),
    facts,
    lines: { [path.join('memory', GATE_LOG)]: lineCount(path.join(mem, GATE_LOG)) },
  };
}

/** One line per thing `after` gained over `before`; empty when the tier grew nothing. */
export function tierGrowth(before, after) {
  const was = new Set(before.facts);
  const grew = after.facts.filter((f) => !was.has(f)).map((f) => `new memory fact ${path.join('memory', f)}`);
  for (const [file, n] of Object.entries(after.lines)) {
    const n0 = before.lines[file] ?? 0;
    if (n > n0) grew.push(`${n - n0} new line(s) in ${file}`);
  }
  return grew;
}
