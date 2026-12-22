/**
 * WHAT ONE INSTALL COSTS EVERY SESSION, read off the files it emitted — the Overview's
 * always-on figure. Characters, not tokens: the console shows ≈ chars ÷ 4 and says it is an
 * estimate, because a tokenizer would be a vendored dependency for a number that only has to
 * be honest about its size.
 *
 * Four parts, each the thing the host loads before the user types:
 * - `carrier`  the root instruction file (`AGENT.md`, `CLAUDE.md`, Bob's `rules/geneseed.md` or
 *              `AGENTS.md`, plus Antigravity's `rules/geneseed-<n>.md` chunks), CRLF folded to LF as the smoke test folds it, so the figure and
 *              `CARRIER_CEILING` are the same measurement. `readText` also folds a lone CR,
 *              which the smoke test does not, so the two agree on any carrier without one.
 * - `skills`   the name + description of every native skill the MODEL lists. A user-only skill
 *              (and every alias, which native.mjs writes user-only) stays on disk but out of
 *              the catalogue, by each host's own mechanism (`userOnly`): the frontmatter's
 *              `disable-model-invocation` on Claude Code and OpenClaude; on OpenCode, which
 *              ignores that key, the `permission.skill` deny in `opencode.json`; on Bob no
 *              SKILL.md exists for one, so there is nothing to skip. On Claude Code the text is
 *              measured as the host lists it, after its settings cut it (`listingRules`).
 *              `otherSkills` is the part of it Geneseed did not install (`catalogueChars`).
 * - `agents`   the same for native agents. Bob counts 0: it has native `agents/<name>.md`
 *              files, but whether Bob lists them to the model is unverified, so its agents
 *              table stays in the carrier (`catalog.agents`, js/hosts/hosts.mjs) and is
 *              counted there.
 * - `context`  the session files the context hook injects (untouched seeds already skipped).
 *              The per-repo project context is NOT counted: it changes with the working dir.
 */
import path from 'node:path';

import { HOOK_BUDGET, emittedHost, sessionFiles, tierSessionChars } from '../hosts/hooks-context.mjs';
import { carriersFor } from '../hosts/installs.mjs';
import { frontmatter } from '../hosts/memory-files.mjs';
import { listDir } from '../hosts/hooks-prims.mjs';
import { agyChunkFiles, claudeConfigDir, CLAUDE_STYLE, liveRecordedHooks } from '../hosts/hosts.mjs';
import { claudeCfg, claudeReadManifest, footprintOfDir, installState, installTargets } from '../hosts/installs.mjs';
import { loadJsonObject } from '../hosts/settings-core.mjs';
import { opencodeTarget } from '../hosts/settings-opencode.mjs';
import { isDict } from '../lib/json.mjs';
import { isFile, printOut, readText } from '../lib/fs.mjs';

/**
 * THE ANTI-BLOAT CEILING on the carrier, per footprint — the most a root file may weigh with
 * every doctrine pack active. `tests/unit/emit_smoke.test.mjs` gates every emit against it and the
 * console draws it on the cost chart, so it lives here, once, where both read it. Raise it by
 * exactly the measured overrun and say why in that test's docblock, which keeps its history.
 */
export const CARRIER_CEILING = { full: 66_432, lean: 38_589 };

/**
 * THE CEILING ON THE SKILL LISTING: the most the names and descriptions of the skills the model
 * lists may weigh on a Claude Code install with every skill on. It is `alwaysOnCost(...).skills`
 * for a `claude` emit, `asWritten` (no settings cut it): user-only skills and aliases are on disk but out of the listing, so they
 * count 0. The footprint does not change it: a description is the same text in both.
 *
 * WHY A CEILING. The listing is always-on context, and unlike the carrier nothing bounded its
 * total. Each description has its own limit (`DESCRIPTION_LIMIT`, 80, js/build/source.mjs), which
 * bounds one skill and says nothing about fifty: the catalogue once reached 22k characters
 * before anyone measured it (that docblock has the history). And the host has a listing budget
 * of its own, past which it trims descriptions without a word, so growth here ends as routing
 * text the model never sees. A new skill, or a longer trigger sentence, now has to fit, or the
 * number is raised in the open.
 *
 * MEASURED 2026-11-15: 3 971 characters over the default install's listed skills (neutral, no
 * kits), down from 8 836 when each skill's description became its 80-character catalogue line
 * (`src/skill-descriptions.json`). The ceiling is that figure plus 2 %, rounded up (the
 * headroom the lean carrier ceiling was given). `tests/unit/emit_smoke.test.mjs` gates it.
 * Raise it by the measured overrun and say why here, after trying a shorter description first.
 *
 * IT JUDGES WHAT GENESEED SHIPS, nothing else: a user's own skills sit in the same folder and cost
 * the same context, but no Geneseed release can shorten them, and an alarm they set off hides the
 * one this ceiling exists for. `geneseedSkills` is the share a reader compares.
 *
 * `alwaysOnCost` returns it as `skillCeiling` for a `claude` install only, the one host it was
 * measured on and is gated for, and the console draws it under that install's cost breakdown.
 * Every other host answers `null`: no bar, not a bar against a number nobody measured there.
 */
export const SKILL_LISTING_CEILING = 4_051;

/**
 * THE TRADE OF `--shared-tier on`, stated once. `--help` (js/cli-table.json), the console's toggle
 * and docs/concepts/rules.md quote these sentences; tests/unit/shared_tier_option.test.mjs
 * holds the copies equal. The cost line carries the example figure (1 500 tokens, the estimate
 * for a tier of 6 010 bytes before the memory map); the `setup` prompt swaps in this machine's.
 */
export const SHARED_TIER_BENEFIT = 'This project sees your machine-wide rules, profile and memory map, so what you taught '
  + 'one tool or repo applies here too.';
// A character budget as the sentence writes it, a space before the thousands: 9000 -> `9 000`.
const spelled = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ' ');
export const sharedTierCost = (figure = '1 500') => `About ${figure} tokens at every session start, growing with your rules. `
  + `The hook budget is fixed at ${spelled(HOOK_BUDGET.claude)} characters (${spelled(HOOK_BUDGET.openclaude)} on OpenClaude), `
  + 'and the tier loads before this project\'s docs, '
  + 'so a large tier can push them down to a lazy listing.';

/**
 * This machine's tier cost as the prompt shows it: characters over four (the estimate this module
 * always makes), rounded to 100 so the figure does not pretend to a precision it lacks, with a thin
 * grouping space as the spec writes it. An empty tier says so instead of "about 0".
 */
export function sharedTierFigure() {
  const tokens = Math.round(tierSessionChars() / 4 / 100) * 100;
  return tokens > 0 ? String(tokens).replace(/\B(?=(\d{3})+$)/g, ' ') : null;
}

/**
 * A frontmatter value as the host shows it. The emit writes descriptions JSON-escaped
 * (`—` for one em dash), and `frontmatter()` has already stripped the quotes, so the
 * escapes are decoded here or one character counts as six.
 */
function fmValue(raw) {
  if (!raw) return '';
  if (raw.includes('\\')) {
    try { return JSON.parse(`"${raw}"`); } catch { /* not a JSON escape after all: count as written */ }
  }
  return raw;
}

/**
 * The value of one top-level key, with the indented lines under it: a block (`>-`, `|`), or a plain
 * or quoted value that continues. `frontmatter()` keeps the first line only, so a block read as 1 or
 * 2 characters. Lines join with one character, which a folded space and a literal newline both are.
 */
function wholeValue(text, key) {
  const lines = (/^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '').split('\n');
  const at = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (at < 0) return '';
  const first = lines[at].slice(key.length + 1).trim();
  const block = /^[>|][-+\d]*(\s+#.*)?$/.test(first);
  const parts = block ? [] : [first];
  for (const l of lines.slice(at + 1)) {
    if (!/^(\s|$)/.test(l)) break;
    if (block || /^["']/.test(first) || !l.trim().startsWith('#')) parts.push(l.trim());
  }
  const value = parts.filter(Boolean).join(' ');
  if (block) return value;
  if (/^'[^]*'$/.test(value)) return value.slice(1, -1).replaceAll("''", "'");
  return fmValue(value.replace(/^"+|"+$/g, ''));
}

/**
 * name + description of one spec file; `fallbackName` for agents, whose name is the file stem.
 * `hidden(fm)` answers true for a file the host keeps out of the model's catalogue: it counts 0.
 * @param {string} file
 * @param {string} fallbackName
 * @param {(fm: Map<string, string>) => boolean} [hidden]
 * @param {number | null} [cap] the most description text the host lists; it then counts
 *   `when_to_use` too. null: the whole description, and no other key.
 */
function listedChars(file, fallbackName, hidden = () => false, cap = null) {
  let fm;
  let text;
  try { text = readText(file); [fm] = frontmatter(text); } catch { return 0; }
  if (hidden(fm)) return 0;
  const name = fmValue(fm.get('name')) || fallbackName;
  const description = wholeValue(text, 'description').length;
  if (cap === null) return name.length + description;
  return name.length + Math.min(cap, description + wholeValue(text, 'when_to_use').length);
}

/** The cap Claude Code puts on each listed description when no settings file sets one. */
const CLAUDE_DESC_CAP = 1_536;

/**
 * How Claude Code's settings cut the skill listing (settings-reference, read 2026-12-22):
 * `skillListingMaxDescChars` caps each skill's `description` plus `when_to_use`, and
 * `skillOverrides` lists a skill by name only ("name-only") or not at all ("off",
 * "user-invocable-only"). Measuring the files alone said 11 496 characters for one machine's own
 * skills where the host listed about 2 350. The user's file is read first, then the project's and its
 * local one; the nearer wins, key by key. NOT READ: managed settings and `--settings`. NOT
 * MODELLED: the listing's total budget, which drops the least used descriptions.
 * Every other host documents no such key and answers null: the whole text counts.
 * @returns {{ cap: number, overrides: Record<string, unknown> } | null}
 */
function listingRules(host, root, dir) {
  if (host !== 'claude') return null;
  const files = root === dir ? [path.join(dir, 'settings.json')]
    : [path.join(claudeConfigDir(), 'settings.json'), path.join(dir, 'settings.json'), path.join(dir, 'settings.local.json')];
  let cap = CLAUDE_DESC_CAP;
  /** @type {Record<string, unknown>} */
  const overrides = {};
  for (const f of files) {
    const { data } = loadJsonObject(f);
    if (!isDict(data)) continue;
    const own = Number(data.skillListingMaxDescChars?.value); // the reader boxes a number (`JsonNumber`)
    if (Number.isInteger(own) && own > 0) cap = own;
    if (isDict(data.skillOverrides)) Object.assign(overrides, data.skillOverrides);
  }
  return { cap, overrides };
}

/**
 * One skill's listed characters under `rules` (`listingRules`); null rules count the whole text. The
 * host names a skill by its frontmatter `name`, else its folder; an override under either counts.
 */
function skillChars(file, name, hidden, rules) {
  if (!rules) return listedChars(file, name, hidden);
  let own;
  try { own = frontmatter(readText(file))[0].get('name'); } catch { return 0; }
  const state = rules.overrides[fmValue(own) || name] ?? rules.overrides[name];
  if (state === 'off' || state === 'user-invocable-only') return 0;
  return listedChars(file, name, hidden, state === 'name-only' ? 0 : rules.cap);
}

/**
 * How `host` hides a skill from the model, mirroring `writeNativeLayer` (js/hosts/native.mjs).
 * OpenCode reads the deny where `mcpConfigFor` finds its config (`opencode.json(c)` at the
 * root); a blanket non-object `permission.skill` is the user's own policy and hides nothing
 * by name, so nothing is skipped. Bob documents no such key: nothing is skipped either.
 */
function userOnlyTest(host, root) {
  // Antigravity is not listed: it installs no user-only skills (no hidden-skill flag) except
  // `AGY_MODEL_INVOCABLE`, written as ordinary skills, so nothing in its layer is hidden by name.
  if (host === 'claude' || host === 'openclaude') {
    return (_name, fm) => fm.get('disable-model-invocation') === 'true';
  }
  if (host === 'opencode') {
    const { data } = loadJsonObject(opencodeTarget(path.join(root, 'opencode.json')));
    const skill = isDict(data) && isDict(data.permission) ? data.permission.skill : null;
    return (name) => isDict(skill) && skill[name] === 'deny';
  }
  return () => false;
}

/**
 * `root` is the install's root (`installTargets`), `dir` its data dir (`viewCfg`), which holds
 * `skills/`, `agents/` and the session files. Every part that cannot be read counts 0; a missing
 * carrier answers `null` for the whole cost, so the console shows "not measured", not a tiny bar.
 * `asWritten` measures the skill text before any settings cut it: the ceiling gate's reading.
 */
export function alwaysOnCost({ host, root, dir, footprint, asWritten = false }) {
  const carrierPath = carrierOf(host, root);
  if (!carrierPath) return null;
  const carrier = carrierText(host, carrierPath).length;
  const { skills, otherSkills, agents } = catalogueChars(host, root, dir, asWritten);
  let context = 0;
  for (const s of sessionLayers(dir, host)) context += s.text.length;
  return {
    carrier, skills, otherSkills, agents, context,
    ceiling: CARRIER_CEILING[footprint] ?? null,
    skillCeiling: host === 'claude' ? SKILL_LISTING_CEILING : null,
  };
}

/** The install's root instruction file, or undefined: the first of the host's carriers on disk. */
const carrierOf = (host, root) => carriersFor(host).map((rel) => path.join(root, rel)).find(isFile);

/**
 * The whole carrier the host loads, from its first file on disk. Antigravity reads only 24 000
 * bytes of a file, so its carrier is cut: `AGENTS.md`, then `rules/geneseed-<n>.md`, each loaded on
 * every session (`trigger: always_on`). Reading `AGENTS.md` alone drew chunk 1 against a ceiling
 * set for the whole carrier — 28% for an install that loads 75%. The chunks follow in their order,
 * frontmatter included, because the host loads that text too.
 */
function carrierText(host, carrierPath) {
  const chunks = host === 'antigravity' ? agyChunkFiles(carrierPath) : [];
  return [carrierPath, ...chunks].map((f) => readText(f)).join('');
}

/** The session files the context hook injects, `[]` when none can be read. */
function sessionLayers(dir, host) {
  try { return sessionFiles(dir, emittedHost(host)); } catch { return []; }
}

/** The listed characters the skill ceiling judges: all of them when nobody can tell whose they are. */
const geneseedSkills = (cost) => cost.skills - (cost.otherSkills ?? 0);

/**
 * The skill and agent catalogues the model lists, in characters: `alwaysOnCost`'s parts.
 * `otherSkills` is the share of `skills` whose SKILL.md the install manifest does not own; null
 * when there is no `owned` list to ask, because 0 would claim the user's skills as Geneseed's.
 */
function catalogueChars(host, root, dir, asWritten = false) {
  let skills = 0;
  const { owned } = claudeReadManifest(dir);
  const ours = Array.isArray(owned) ? new Set(owned) : null;
  let otherSkills = ours ? 0 : null;
  const skillsDir = path.join(dir, 'skills');
  const userOnly = userOnlyTest(host, root);
  const rules = asWritten ? null : listingRules(host, root, dir);
  for (const name of listDir(skillsDir)) {
    const f = path.join(skillsDir, name, 'SKILL.md');
    if (!isFile(f)) continue;
    const chars = skillChars(f, name, (fm) => userOnly(name, fm), rules);
    skills += chars;
    if (ours && !ours.has(`skills/${name}/SKILL.md`)) otherSkills += chars;
  }
  let agents = 0;
  if (host !== 'bob') {
    const agentsDir = path.join(dir, 'agents');
    for (const name of listDir(agentsDir)) {
      if (name.endsWith('.md')) agents += listedChars(path.join(agentsDir, name), name.slice(0, -3));
    }
  }
  return { skills, otherSkills, agents };
}

/**
 * The carrier cut into its `## ` sections, by index, so the slices add up to the whole file: the
 * text above the first heading is a block of its own. `id` is the heading's slug.
 */
function rootSections(text) {
  const starts = [0, ...[...text.matchAll(/^## .*$/gm)].map((m) => m.index).filter((i) => i > 0)];
  return starts.map((at, i) => {
    const slice = text.slice(at, starts[i + 1] ?? text.length);
    const head = /^## (.*)/.exec(slice);
    const label = head ? head[1].trim() : 'Preamble';
    const id = `root:${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'preamble'}`;
    return { id, label, chars: slice.length, source: 'root', loadedBy: 'host' };
  });
}

/**
 * Is the user-rules hook wired for a sub-agent of this install? `'wired'` when the emitted settings
 * run `context` on SubagentStart (on Antigravity, on the sub-agent's own SessionStart), `'not-wired'` for an install emitted before (it runs `activity`
 * there: re-emit), `'no-event'` for a host with no SubagentStart wiring at all (OpenCode until its
 * slice lands, and Bob, whose strict schema has no such event).
 */
export function subagentDelivery(host, dir) {
  // Antigravity has no SubagentStart event: a sub-agent fires its own SessionStart, where `context`
  // injects the session files (the user rules among them). So the hook that delivers is SessionStart's.
  if (host === 'antigravity') {
    return liveRecordedHooks(dir).some(([event, h]) => event === 'SessionStart' && h.command.includes(' context --'))
      ? 'wired' : 'not-wired';
  }
  if (host !== 'claude' && host !== 'openclaude') return 'no-event';
  return liveRecordedHooks(dir).some(([event, h]) => event === 'SubagentStart' && h.command.includes(' context --'))
    ? 'wired' : 'not-wired';
}

/**
 * WHAT ONE AGENT LOADS, block by block, in load order (spec 2026-11-08, agent loadout, D10–D11):
 * the root file by section, the session files (the primary) or the user rules (a sub-agent), the
 * two catalogues, and an Adept's own spec. THE SAME MEASUREMENTS AS `alwaysOnCost`, through the
 * same helpers, so the console can never claim a load the emit does not produce: the root
 * sections add up to `carrier`, the session block is `context`, the catalogues are `skills` and
 * `agents` (tests/unit/agent_loadout.test.mjs holds the sums equal).
 *
 * `agent` is `'primary'` or an agent file's stem in `<dir>/agents/`; a stem with no file answers
 * null, as does a missing carrier ("not measured"). The user-rules block counts the tier and the
 * install's raw file sizes; the project root's own `user-rules.md` depends on the session's working
 * dir and is listed under `notCounted`, as is everything the host loads that Geneseed did not write.
 * Rules (`rules`) are the console's to add: they come from the install's inventory, not its files.
 */
export function agentLoadout({ host, root, dir, agent = 'primary' }) {
  const carrierPath = carrierOf(host, root);
  if (!carrierPath) return null;
  const primary = agent === 'primary';
  let spec = null;
  if (!primary) {
    const f = path.join(dir, 'agents', `${agent}.md`);
    if (host === 'bob' || !isFile(f)) return null;
    spec = frontmatter(readText(f))[1];
  }
  /** @type {Array<{ id: string, label: string, chars: number, source: string, loadedBy: string, delivery?: string }>} */
  const blocks = rootSections(carrierText(host, carrierPath));
  const session = sessionLayers(dir, host);
  const sum = (list) => list.reduce((n, s) => n + s.text.length, 0);
  const delivery = primary ? null : subagentDelivery(host, dir);
  if (primary) {
    blocks.push({ id: 'session-files', label: 'session files (project context not counted)',
      chars: sum(session), source: 'session', loadedBy: 'session-hook' });
  } else {
    blocks.push({ id: 'user-rules', label: 'user rules', delivery,
      chars: delivery === 'wired' ? sum(session.filter((s) => s.rel === 'user-rules.md')) : 0,
      source: 'user-rules', loadedBy: 'subagent-hook' });
  }
  const { skills, agents } = catalogueChars(host, root, dir);
  blocks.push({ id: 'skills', label: 'skill catalogue', chars: skills, source: 'catalogue', loadedBy: 'host' });
  blocks.push({ id: 'agents', label: 'agent catalogue', chars: agents, source: 'catalogue', loadedBy: 'host' });
  if (spec !== null) blocks.push({ id: 'spec', label: `${agent} spec`, chars: spec.length, source: 'spec', loadedBy: 'host' });
  const notCounted = ['host system prompt and tools', 'files outside Geneseed (other CLAUDE.md content)'];
  if (!primary) notCounted.push("the project root's own user-rules.md (it depends on the working dir)");
  return { agent, host, blocks, notCounted };
}

/**
 * Measure every active install's always-on session cost (`alwaysOnCost`) and print a summary
 * table or JSON array (`--json`). Read-only, exit 0.
 */
export function cmdCost(args = {}) {
  const rows = [];
  for (const [host, scope, root] of installTargets()) {
    let state;
    try { state = installState(root, host, scope); } catch { continue; }
    if (state !== 'active') continue;
    const dir = scope === 'project' && CLAUDE_STYLE.includes(host) ? claudeCfg(root, host) : root;
    const footprint = footprintOfDir(root);
    const cost = alwaysOnCost({ host, root, dir, footprint });
    if (!cost) continue;
    const total = cost.carrier + cost.skills + cost.agents + cost.context;
    rows.push({
      host, scope, root, footprint, ...cost, total,
      estimatedTokens: Math.round(total / 4),
    });
  }
  if (args.json) {
    printOut(`${JSON.stringify(rows, null, 2)}\n`);
    return 0;
  }
  if (!rows.length) {
    printOut('geneseed cost: no active installs found.\n');
    return 0;
  }
  for (const r of rows) {
    const carrierOver = r.ceiling && r.carrier > r.ceiling ? ' [OVER]' : '';
    const own = geneseedSkills(r);
    const split = r.otherSkills !== null;
    const skillsOver = r.skillCeiling && own > r.skillCeiling ? ' [OVER]' : '';
    printOut(`${r.host}:${r.scope} (${r.footprint ?? 'unknown'}) — ${r.total} chars (~${r.estimatedTokens} tok)\n`
      + `  carrier ${r.carrier}${r.ceiling ? ` / ${r.ceiling}` : ''}${carrierOver}`
      + ` · ${split ? 'Geneseed skills' : 'skills'} ${own}${r.skillCeiling ? ` / ${r.skillCeiling}` : ''}${skillsOver}`
      + (split ? ` · other skills ${r.otherSkills}` : '')
      + ` · agents ${r.agents} · context ${r.context}\n`
      + `  root ${r.root}\n`);
  }
  return 0;
}
