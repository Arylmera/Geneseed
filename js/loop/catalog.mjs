/**
 * Where bricks, loop templates and factories come from, and which one wins.
 *
 * THREE ORIGINS, ONE LADDER. Shipped (this package's own `src/`), global (the user's, beside
 * `installs.json` under XDG) and project (`<repo>/.geneseed/`, committed, shared with a team).
 * A later origin replaces an earlier one BY NAME — that is the whole point: a team adapts the
 * shipped `reproduce` to its stack without copying every template that uses it. The cost is
 * that a fixed shipped brick stays masked by the override, so the override is reported
 * (`overridden`), never silent.
 *
 * WHY SHIPPED BRICKS ARE READ FROM `src/`, NOT FROM AN INSTALL. The model never reads a brick
 * file: `geneseed loop next` hands it the brick's prompt. So the CLI reads its own source and no
 * host emit has to learn a new directory — every host gets the catalogue for free and cannot drift.
 *
 * Templates are parsed with JSON.parse on purpose: they are read, never written back into a
 * user's file, so the int/float distinction `parseJson` preserves has nowhere to matter.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { readText, isFile, isDir } from '../lib/fs.mjs';
import { frontmatter } from '../hosts/memory-files.mjs';
import { loadKits, RENAMED_SKILLS, SRC, stripAuthorNotes } from '../build/source.mjs';
import { checkGraph } from './graph.mjs';
import { machineDir } from '../lib/machine-dir.mjs';

/**
 * The directories a level holds its bricks, loop templates and factories in. Exported so the
 * backup carries exactly the user's own (`js/maintain/backup.mjs`), never a typed copy.
 */
export const USER_LOOP_DIRS = ['bricks', 'loops', 'factories'];
const [BRICKS, LOOPS, FACTORIES] = USER_LOOP_DIRS;

export function userLoopsDir() {
  return machineDir();
}

const KEBAB = /^[a-z0-9][a-z0-9-]*$/;

export function parseBrick(text, origin) {
  // A brick's body never goes through `renderFile` — the module header above is explicit that
  // the loop CLI hands it to the model raw — so this is the one place that can strip a `note:`
  // comment before it reaches the prompt, through the same `stripAuthorNotes` every other
  // reader of `src/` text goes through (`js/build/source.mjs`).
  const [fm, rawBody] = frontmatter(text);
  const body = stripAuthorNotes(rawBody);
  const get = (k) => (fm.get(k) ?? '').trim();
  const name = get('name');
  const problems = [];
  if (!KEBAB.test(name)) problems.push(`name ${JSON.stringify(name)} must be kebab-case`);
  const description = get('description');
  if (!description) problems.push(`${name}: description is empty`);
  const effect = get('effect');
  if (effect !== 'read' && effect !== 'mutate') {
    problems.push(`${name}: effect must be read or mutate, not ${JSON.stringify(effect)}`);
  }
  const agent = get('agent') || null;
  // A renamed skill's old id (`RENAMED_SKILLS`) names the new one: a brick written for `ship`
  // still finds `land`, the skill it meant.
  const named = get('skill') || null;
  const skill = named && (RENAMED_SKILLS[named] ?? named);
  if (!agent === !skill) problems.push(`${name}: exactly one of agent or skill`);
  const outcomes = get('outcomes').split(',').map((s) => s.trim()).filter(Boolean);
  if (!outcomes.length) problems.push(`${name}: outcomes is empty`);
  // `gate: human` holds the transition after this brick until the user answers (state.mjs).
  // Present on the brick only when declared, so an ungated brick's shape is unchanged.
  const gate = get('gate');
  if (gate && gate !== 'human') problems.push(`${name}: gate must be human, not ${JSON.stringify(gate)}`);
  // `gateOn` narrows the gate to the outcomes it lists; any other outcome follows its edge ungated.
  const gateOn = get('gateOn').split(',').map((s) => s.trim()).filter(Boolean);
  if (gateOn.length && gate !== 'human') problems.push(`${name}: gateOn needs gate: human`);
  for (const o of gateOn) if (!outcomes.includes(o)) problems.push(`${name}: gateOn ${o} is not one of its outcomes`);
  // `decides: true` trusts this brick's `decision:` note lines into the loop's decision log
  // (state.mjs, `recordDecisions`). Opt-in, because a note can echo untrusted text — a fixture, an
  // issue body, runner output — and a planted line would stay settled for the whole loop.
  const decides = get('decides');
  if (decides && decides !== 'true') problems.push(`${name}: decides must be true, not ${JSON.stringify(decides)}`);
  // `needsSkill: true` says the brick cannot work without its `skill`. A skill of a kit that is off
  // still counts as available (below), so `loop check --graph` names the kit for these bricks only.
  const needsSkill = get('needsSkill');
  if (needsSkill && needsSkill !== 'true') problems.push(`${name}: needsSkill must be true, not ${JSON.stringify(needsSkill)}`);
  if (needsSkill && !skill) problems.push(`${name}: needsSkill needs a skill`);
  return {
    brick: {
      name, description, effect, agent, skill, outcomes, ...(gate ? { gate } : {}),
      ...(gateOn.length ? { gateOn } : {}), ...(decides === 'true' ? { decides: true } : {}),
      ...(needsSkill === 'true' ? { needsSkill: true } : {}), body: body.trim(), origin,
    },
    problems,
  };
}

const listFiles = (dir, ext) => (isDir(dir)
  ? readdirSync(dir).filter((n) => n.endsWith(ext) && !n.startsWith('_') && n !== 'README.md').sort()
  : []);

/**
 * A brick is available when the agent or skill it names ships. THE SKILL CHECK READS `src/`, NOT AN
 * INSTALL, and that is a decision, not an oversight: this catalogue serves `geneseed loop next`,
 * which hands the model a brick's prompt and has no install to read (see the module header). A
 * skill of a kit that is off (`debug`, for `ci-fix`) is therefore still "shipped" here. What keeps
 * that honest is the brick, not this check: `ci-fix` carries its CI-specific steps in its own body
 * and tells the model to load the plugin's `systematic-debugging` when there is no `debug` skill,
 * so it works with the superpowers kit on, off, or on a host with no plugin. A brick that cannot do
 * without a kit skill's body (`bruno-test`) says `needsSkill: true`, and `kitsNeeded` names its kit.
 */
function availability(brick, srcRoot) {
  if (brick.agent && !isFile(path.join(srcRoot, 'agents', `${brick.agent}.md`))) {
    return { available: false, reason: `agent ${brick.agent} is not shipped` };
  }
  if (brick.skill && !isFile(path.join(srcRoot, 'skills', `${brick.skill}.md`))
    && !isDir(path.join(srcRoot, 'skills', brick.skill))) {
    return { available: false, reason: `skill ${brick.skill} is not shipped` };
  }
  return { available: true };
}

/**
 * The kit of each node of `graph` that cannot work without its skill, as `{ kit, skill, node }`.
 * Whether that kit is on is not known here (no install is read): the loop skill compares the list
 * with the skills it has, before `init`.
 */
export function kitsNeeded(graph, bricks, srcRoot = SRC) {
  const kitOf = new Map([...loadKits(srcRoot)].flatMap(([kit, m]) => (m.skills ?? []).map((s) => [s, kit])));
  return (graph.nodes ?? []).map((node) => ({ node, skill: bricks.get(node)?.needsSkill ? bricks.get(node).skill : null }))
    .filter(({ skill }) => kitOf.has(skill))
    .map(({ node, skill }) => ({ kit: kitOf.get(skill), skill, node }));
}

export function loadCatalog({
  projectRoot = process.cwd(), srcRoot = SRC, globalLevel = true,
} = {}) {
  const levels = [['shipped', srcRoot]];
  if (globalLevel) levels.push(['global', userLoopsDir()]);
  if (projectRoot) levels.push(['project', path.join(projectRoot, '.geneseed')]);
  const bricks = new Map(); const templates = new Map(); const problems = []; const overridden = [];
  // Factories (`js/factory/`) are a third directory per level, same stem rule. Their parse
  // problems stay apart from `problems`: that list is `catalogProblems`' and so `loop check`'s,
  // and a broken factory file must not fail a loop.
  const factories = new Map(); const factoryProblems = []; const factoryOverridden = [];
  for (const [origin, dir] of levels) {
    const brickDir = path.join(dir, BRICKS); const loopDir = path.join(dir, LOOPS);
    for (const f of listFiles(brickDir, '.md')) {
      const { brick, problems: p } = parseBrick(readText(path.join(brickDir, f)), origin);
      problems.push(...p.map((x) => `bricks/${f} (${origin}): ${x}`));
      if (p.length) continue;
      const prior = bricks.get(brick.name);
      if (prior) overridden.push(`${brick.name} (${origin}, overrides ${prior.origin})`);
      bricks.set(brick.name, { ...brick, ...availability(brick, srcRoot) });
    }
    for (const f of listFiles(loopDir, '.json')) {
      let graph;
      try { graph = JSON.parse(readText(path.join(loopDir, f))); } catch {
        problems.push(`loops/${f}: not JSON`); continue;
      }
      const stem = f.slice(0, -'.json'.length);
      if (graph.name !== stem) {
        problems.push(`loops/${f}: name ${JSON.stringify(graph.name)} does not match the file name`);
        continue;
      }
      templates.set(stem, { ...graph, origin });
    }
    // M8: a file that does not load still claims its name at its level: the factory of that name
    // from a lower level is dropped, never run in its place, so `factory init` names the problem.
    const factoryDir = path.join(dir, FACTORIES);
    for (const f of listFiles(factoryDir, '.json')) {
      const stem = f.slice(0, -'.json'.length);
      const broken = (why) => { factoryProblems.push(`factories/${f} (${origin}): ${why}`); factories.delete(stem); };
      let factory;
      try { factory = JSON.parse(readText(path.join(factoryDir, f))); } catch { broken('not JSON'); continue; }
      if (factory?.name !== stem) { broken(`name ${JSON.stringify(factory?.name)} does not match the file name`); continue; }
      const prior = factories.get(stem);
      if (prior) factoryOverridden.push(`${stem} (${origin}, overrides ${prior.origin})`);
      factories.set(stem, { ...factory, origin });
    }
  }
  // The shipped agents, by stem: what a factory's `review.seats` may name (`checkFactory` rule 9),
  // read where `availability` reads a brick's agent, so the two cannot disagree.
  const agents = new Set(listFiles(path.join(srcRoot, 'agents'), '.md').map((f) => f.slice(0, -'.md'.length)));
  return {
    bricks, templates, problems, overridden: overridden.sort(), factories, factoryProblems,
    factoryOverridden: factoryOverridden.sort(), agents,
  };
}

/** `catalog`: an already-loaded `loadCatalog(opts)`, for a caller that needs the catalogue
 * itself too — passing it saves reading every brick and template twice. */
export function catalogProblems(opts = {}, catalog = loadCatalog(opts)) {
  const { bricks, templates, problems } = catalog;
  const out = [...problems];
  for (const [name, graph] of [...templates].sort(([a], [b]) => (a < b ? -1 : 1))) {
    out.push(...checkGraph(graph, bricks).map((p) => `loops/${name}: ${p}`));
  }
  return out.sort();
}
