/**
 * The install wizard's option tables — the menus a human answers and the lists the web console
 * serves for the same questions (`/api/themes`, the emit list), with the one-line blurb each shows.
 *
 * SPAWN-FREE (tests/unit/hook_cli.test.mjs walks its imports to prove it; `setup.mjs` and `update.mjs`
 * are the spawners in `js/maintain/`): they were split out of the
 * wizard so that `js/web/api.mjs` can read them without importing the module that runs
 * `java -version` (`setup.mjs` keeps re-exporting them, so its own callers did not change).
 */
import path from 'node:path';

import { discoverNames, PACK_ORDER } from '../build/source.mjs';
import { themeFiles } from '../hosts/installs.mjs';

/** A theme without one shows its bare name. */
const THEME_BLURBS = {
  neutral: 'plain professional voice',
  imperial: 'Warhammer 40k',
  military: 'ops / SOP / radio-brevity',
  pirate: 'high-seas crew',
  wizard: 'arcane grimoire',
  cyberpunk: 'netrunner',
  gamer: 'speedrunner / co-op',
  sports: 'play-by-play commentator',
};

const POSTURE_BLURBS = {
  peer: 'candid equal — dense, challenges, no flattery (default)',
  mentor: 'explains the why, checks understanding',
  expert: 'maximum density, no basics',
  assistant: 'precise execution, low initiative — you steer',
  artisan: 'peer with toolsmith reflexes — terminal-first',
};

const MODE_BLURBS = {
  direct: 'the agent works every task itself, turn by turn (default)',
  foreman: 'triages tasks, hands blocking work to task workers',
};

/**
 * One line per doctrine pack, written for someone who has never read `src/doctrines/README.md`
 * — this is the only description of a pack an installer ever sees.
 *
 * `process` says what turning it OFF costs, and it is the only one that has to. The other three
 * trade practices for context; process 5 is the commit/push consent gate, so dropping the pack
 * drops the rule that every commit and every push is asked for. A blurb that read "planning and
 * context economy" would have sold that away in a menu.
 */
export const DOCTRINE_BLURBS = {
  craft: 'how code is written — reuse first, house conventions, docs, the smallest diff',
  rigor: 'how work is proven — idempotence, honest tests, coverage, gates that can fail',
  ops: 'how the machine is driven — tool discovery, non-blocking commands, teardown',
  process: 'how a session runs — planning, context economy, docs first, and the consent gate '
    + 'on every commit and push (drop this pack and that gate goes with it)',
  comms: 'how answers are presented — stable reference codes, a diagram or a table only where it earns its place',
};

/**
 * The sort key is `(name != "neutral", name)`, which floats `neutral` to the top and leaves
 * the rest alphabetical — a boolean sorts False before True in Python, and `false < true` is
 * the same order once both are numbers here. `themeFiles()` is already name-sorted, so the
 * comparator only has to move one element.
 */
export function themeOptions() {
  const opts = themeFiles().map((p) => {
    const stem = path.basename(p, '.json');
    return [stem, THEME_BLURBS[stem] ?? ''];
  });
  opts.sort((a, b) => {
    const ka = a[0] !== 'neutral';
    const kb = b[0] !== 'neutral';
    if (ka !== kb) return ka ? 1 : -1;
    return a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0);
  });
  return opts.length ? opts : [['neutral', THEME_BLURBS.neutral]];
}

export function postureOptions() {
  return discoverNames('postures', 'peer').map((n) => [n, POSTURE_BLURBS[n] ?? '']);
}

export function modeOptions() {
  return discoverNames('modes', 'direct').map((n) => [n, MODE_BLURBS[n] ?? '']);
}

/**
 * The doctrine packs, in `PACK_ORDER` — the third option table, and the one that is a SET.
 *
 * The order is NARRATIVE and comes from `PACK_ORDER`; `discoverNames` only says which packs
 * this checkout actually ships. Ordering by discovery instead would read `craft, ops, process,
 * rigor` — it `.sort()`s — and the menu a human answers would stop matching the `Active packs:`
 * line the build writes, which is normalised into `PACK_ORDER` at the driver. Same intersection
 * the driver's `parseDoctrines` and the config loader take, for the same reason.
 */
export function doctrineOptions() {
  const known = discoverNames('doctrines', PACK_ORDER[0]);
  return PACK_ORDER.filter((n) => known.includes(n)).map((n) => [n, DOCTRINE_BLURBS[n] ?? '']);
}

/**
 * Exported since P6b: `/api/themes` returns the same nine as its `emits` list, and a copy
 * of a table under test silently stops being the table under test.
 */
export const EMIT_OPTIONS = [
  ['opencode-global', 'OpenCode global config dir — every repo inherits it (recommended).'],
  ['claude-global', 'Claude Code global config dir (~/.claude) — CLAUDE.md, agents, skills, hooks.'],
  ['opencode', 'Per-repo .opencode/ layer committed into one repository.'],
  ['claude', 'Per-repo CLAUDE.md + .claude/ committed into one repository.'],
  ['bob-global', 'IBM Bob global config dir (~/.bob) — rules/geneseed.md, agents, skills, settings.json.'],
  ['bob', 'Per-repo AGENTS.md + .bob/ for IBM Bob, committed into one repository.'],
  ['files', 'Plain bundle for any AGENT.md tool.'],
  // Appended AFTER `files`, not beside the other hosts: the menu is answered by number, and a
  // scripted `setup` that pipes its answers must keep meaning what it meant.
  ['openclaude-global', 'OpenClaude global config dir (~/.openclaude) — CLAUDE.md, agents, skills, hooks.'],
  ['openclaude', 'Per-repo .openclaude/ (CLAUDE.md, agents, skills, hooks) for OpenClaude, committed into one repository.'],
  ['antigravity-global', 'Antigravity global config dir (~/.gemini/config) — AGENTS.md, rules, skills, hooks.'],
  ['antigravity', 'Per-repo .agents/ (AGENTS.md, rules, skills, hooks) for Antigravity, committed into one repository.'],
];

export const FOOTPRINT_OPTIONS = [
  ['lean', 'Lean — terse rule lines + a pointer to the full laws file (default, lighter context).'],
  ['full', 'Full — every law\'s complete text inlined in AGENT.md.'],
];