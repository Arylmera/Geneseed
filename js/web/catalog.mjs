/**
 * The Library's READ MODEL — what the console lists and opens: the agent/skill inventory (read
 * off the deployed install, else rendered from source), the constitution's three tiers, and the
 * hand-written stores beside the install (memory, notebook, wiki, the two setup manifests).
 * `apiCatalog` and `apiItem` are its two endpoints; `routes.mjs` binds them to paths. Skills and
 * agents are read across every active install (`FLEET_SECTIONS`, the fleet `routes.mjs` builds);
 * the other sections, one install's.
 *
 * `NotFound` lives here because this is where it is raised most, and because `state.mjs` imports
 * this file (for the inventory it caches) and nothing here imports `state.mjs` back.
 *
 * `flatName`'s traversal refusal and `CONFIG_META`'s allowlist are the two reasons a GET — which
 * carries no token — cannot read an arbitrary file through `/api/item/`.
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { GLOBAL_MANIFEST, isGlobalInstall, resolvePath } from '../hosts/hosts.mjs';
import {
  EMIT_HOST_SCOPE, doctrinesForBuild, excludedRulesOfDir, excludedSkillsOfDir, kitsOfDir, readMaybe,
} from '../hosts/installs.mjs';
import { frontmatter, parseRules, readFacts } from '../hosts/memory-files.mjs';
import { emittedHost, sessionFiles } from '../hosts/hooks-context.mjs';
import { agentLoadout } from '../inspect/cost.mjs';
import {
  SKILL_CLASS, entityStatus, loadRegistry, tuiInventory,
} from '../inspect/inventory.mjs';
import { firstBlockquote } from '../hosts/native.mjs';
import { readText, withDiscardableStderr, isDir, isFile } from '../lib/fs.mjs';
import { dget } from '../lib/json.mjs';
import { WIKI_NAMES, sharedPaths } from '../lib/machine-dir.mjs';
import { comparePaths, normcase, within } from '../lib/paths.mjs';
import { stripWhitespace } from '../lib/text.mjs';
import { readJsonc } from '../hosts/settings.mjs';
import {
  SRC, knownSkillIds, linkedSkillIds, loadKits, makeCfg, ruleCanon, ruleSummaries, skillDescriptions,
} from '../build/source.mjs';
import { RESERVED_STEMS, isReservedStem } from '../hosts/memory-files.mjs';
import { loadTheme } from '../build/render.mjs';

/** A requested catalog section or item that does not exist. */
export class NotFound extends Error {}

/** A request body the route refuses on its content (a 400, not a 500): the caller can fix it. */
export class BadRequest extends Error {}

/**
 * The dir holding the viewed install's manifest — its host layer — or null when none is deployed.
 *
 * `state.target` itself for a global install and a Claude-style project one (whose target IS
 * `<repo>/.claude|.bob|.openclaude`). An OpenCode PROJECT install is viewed at the repo root,
 * where its memory, rules and markers live, but writes its manifest and the layer the host loads
 * (`skills/<name>/SKILL.md`, `agents/`) under `<repo>/.opencode/`; the root `skills/` is the
 * plain bundle's flat `<name>.md`. Checking the target alone read every such install as "not
 * deployed" and listed the source render instead of what it has.
 */
export function deployedLayer(state) {
  for (const dir of [state.target, path.join(state.target, '.opencode')]) {
    if (existsSync(path.join(dir, GLOBAL_MANIFEST))) return dir;
  }
  return null;
}

export const deployed = (state) => deployedLayer(state) !== null;

/**
 * A deployed spec's one-line purpose.
 *
 * The `> blockquote` convention every rendered skill and agent carries, then the
 * frontmatter `description`, then the first prose paragraph. The fallbacks are for the
 * VENDORED skill folders, which ride in verbatim with no blockquote and would otherwise
 * show a blank Purpose cell.
 */
export function specDesc(fm, body) {
  const bq = firstBlockquote(body);
  if (bq) return bq;
  const desc = String(fm.has('description') ? fm.get('description') : '').trim();
  if (desc) return desc.split(/\s+/).filter(Boolean).join(' ');
  for (const para of body.split('\n\n')) {
    const s = para.split(/\s+/).filter(Boolean).join(' ');
    if (s && !(s.startsWith('#') || s.startsWith('---') || s.startsWith('<!--'))) return s;
  }
  return '';
}

/**
 * Agent/skill specs read straight off a DEPLOYED harness dir.
 *
 * Agents are flat `<root>/<name>.md` (skipping `_*` templates); skills use OpenCode's
 * folder layout `<root>/<name>/SKILL.md`. Matched case-INSENSITIVE on Windows via
 * `normcase`, not a bare `endsWith`. The frontmatter is stripped because it is host
 * plumbing rather than prose, which is what makes a deployed entry the same shape as a
 * source-rendered one and every consumer indifferent to the origin.
 */
function specEntries(root, nested) {
  const out = [];
  if (!isDir(root)) return out;
  let names;
  try { names = readdirSync(root); } catch { return out; }
  const files = nested
    ? names.sort(comparePaths).filter((n) => isDir(path.join(root, n)))
      .map((n) => path.join(root, n, 'SKILL.md'))
    : names.filter((n) => normcase(n).endsWith('.md') && !n.startsWith('_'))
      .sort(comparePaths).map((n) => path.join(root, n));
  for (const p of files) {
    if (!isFile(p)) continue;
    const [fm, body] = frontmatter(readMaybe(p) ?? '');
    // An alias folder (native.mjs: an old name kept answering `/name`) is its target skill
    // under a second name, not a skill of the user's own — listing it would read "personal".
    if (nested && fm.get('disable-model-invocation') === 'true'
      && (fm.get('description') ?? '').startsWith('Alias of ')) continue;
    const name = nested ? path.basename(path.dirname(p)) : path.basename(p, '.md');
    out.push({ name, desc: specDesc(fm, body), body, source: resolvePath(p) });
  }
  out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return out;
}

/**
 * The agents and skills actually installed in the install's host layer (`deployedLayer`), not
 * a fresh render of `src/`.
 *
 * All three constitutional tiers still come from the render: once deployed they live inside
 * AGENT.md rather than as separate files, so the deployed arm replaces the two ENTITY rosters
 * and none of the constitution. A deployed spec file carries neither a category nor a
 * lifecycle status, so each is tagged BY NAME from the same two sources the source render
 * uses — and an entity the registry does not know reads "personal" for both, which is the
 * honest answer rather than a borrowed one: filing it under the `build` fallback would claim
 * a Geneseed taxonomy slot it was never given.
 *
 * ⚠ THE PACK SELECTION IS THE ONE THING THE RENDER CANNOT KNOW. `renderAll` emits all four
 * pack files whatever `cfg.doctrines` says — measured: `makeCfg({doctrines:['craft']})` yields
 * the same 105 items — because the filtering happens when AGENT.md's §2 is assembled, not in
 * the walk. So the catalogue is always whole, and which packs this INSTALL built in comes from
 * its own carrier via `doctrinesForBuild`, which resolves "no marker" to every pack.
 */
function deployedInventory(state) {
  const render = tuiInventory(state.theme, doctrinesForBuild(state.target),
    excludedRulesOfDir(state.target));
  const registry = loadRegistry();
  const layer = deployedLayer(state);
  const skills = specEntries(path.join(layer, 'skills'), true);
  for (const e of skills) {
    e.status = entityStatus(registry, `skills/${e.name}`);
    e.klass = e.status === 'personal' ? 'personal'
      : (Object.hasOwn(SKILL_CLASS, e.name) ? SKILL_CLASS[e.name] : 'build');
  }
  const agents = specEntries(path.join(layer, 'agents'), false);
  for (const e of agents) e.status = entityStatus(registry, `agents/${e.name}`);
  return { agents,
    skills,
    laws: render.laws,
    ontology: render.ontology,
    doctrines: render.doctrines,
    theme: state.theme };
}

/** The deployed record when there is one, else the source render. */
export function inventoryFor(state) {
  return deployed(state) ? deployedInventory(state) : tuiInventory(state.theme);
}

// ---- the catalog stores overview counts ---------------------------------------------------

/**
 * The shared tier's paths when `state` is a GLOBAL install and the tier exists, else `null`.
 * A global install reads the tier (hooks-context does the same); editing a host seed the hook
 * layers beneath the shared file would change nothing the agent sees. A project install, or an
 * account with no home directory, stays on its own files. THE ONE PREDICATE: memory, rules,
 * profile and the wiki manifest all ask here.
 *
 * THE TIER IS WHAT IT HOLDS, never the folder around it: a 4.x machine has that folder for
 * `installs.json`, `bricks/` and `loops/`, and `default-install.json` can create it. `memory/` is
 * `sharedStoreFor`'s test (js/hosts/hooks-learn.mjs); a session file counts too, because the context
 * hook reads each one that exists, and rules with no `memory/` still bind.
 */
export function tierOf(state) {
  try {
    if (!isGlobalInstall(null, state.target)) return null;
    const tier = sharedPaths();
    return isDir(tier.memory) || [tier.rules, tier.profile, tier.wiki].some(isFile) ? tier : null;
  } catch { return null; }
}

/**
 * Always `<target>/memory` (a global install: the tier's) — never the CWD-scanning resolver. The ONE
 * copy: `actions.mjs` and `user-files.mjs` delete and promote facts in the same directory this lists.
 */
export const memoryDir = (state, tier = tierOf(state)) => tier?.memory ?? path.join(state.target, 'memory');
const notebookDir = (state) => path.join(state.target, 'notebook');

/**
 * Matched case-insensitively on Windows.
 *
 * `comparePaths` and NOT a bare `.sort()`: on Windows, filenames sort case-insensitively, so
 * `MEMORY.md` sorts under `m` and lands after `a-fact.md`; JS's default comparator is UTF-16
 * code units, so `M` (0x4D) sorts before `a` (0x61) and the whole catalog comes back in a
 * different order. The `normcase` in the filter beside it only fixes matching, not
 * ordering — this is the other half.
 * Not shared with `js/hosts/memory-files.mjs`'s `globMd`, which keeps readdir order and swallows every stat error.
 */
function globMd(dir) {
  if (!isDir(dir)) return [];
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  return names.filter((n) => normcase(n).endsWith('.md') && isFile(path.join(dir, n)))
    .sort(comparePaths);
}

/** Filename without its extension — single owner, imported by `js/web/activity.mjs` too. */
export const stemOf = (name) => name.slice(0, name.length - path.extname(name).length);

/**
 * THE ONE ANSWER TO "IS THIS FILE AN ENTRY": a folder's index (`MEMORY.md`, `NOTEBOOK.md`) and its
 * README, any case, are its furniture. They stay readable by name (`apiItem`; Personal reads the
 * map) but no list holds them, so a list and its count cannot disagree.
 */
export const isFurniture = (file, index) => {
  const raw = stemOf(file);
  const stem = raw.toLowerCase();
  // The memory store also treats a stem in capitals alone as a document (`ARCHIVE-INDEX`, D2).
  return stem === index || (index === 'memory' ? isReservedStem(raw) : stem !== 'memory' && RESERVED_STEMS.has(stem));
};

/**
 * Each fact row carries the `topic` the store files it under, so the console can group the list.
 * Read through `readFacts`, the store's own reader, so the slug rule (`topic:`, else `type:`,
 * else `misc`) has one home.
 */
export function memoryItems(state) {
  const d = memoryDir(state);
  if (!isDir(d)) return [];
  const facts = readFacts(d);
  return globMd(d).filter((n) => !isFurniture(n, 'memory')).map((n) => {
    const p = path.join(d, n);
    const [fm] = frontmatter(readMaybe(p) ?? '');
    const stem = stemOf(n);
    return {
      name: stem,
      title: fm.has('name') ? fm.get('name') : stem,
      desc: fm.has('description') ? fm.get('description') : '',
      topic: facts.get(stem)?.topic,
      source: resolvePath(p),
    };
  });
}

export function notebookItems(state) {
  const d = notebookDir(state);
  if (!isDir(d)) return [];
  return globMd(d).filter((n) => !isFurniture(n, 'notebook')).map((n) => ({
    name: stemOf(n), title: stemOf(n), desc: '', source: resolvePath(path.join(d, n)),
  }));
}

// The wiki manifest's names come from `WIKI_NAMES` (machine-dir.mjs), the one list every reader
// shares: this one used to stop at `wiki.jsonc`, so a `wiki.json` install showed no wiki (B5).
const WIKI_META = ['Wiki manifest', 'your machine-wide knowledge base(s)'];

/** The two setup manifests, in listing order (the wiki under either of its names). */
const CONFIG_META = {
  'context.json': ['Project context', 'what the agent loads for this project'],
  ...Object.fromEntries(WIKI_NAMES.map((n) => [n, WIKI_META])),
};

/**
 * The wiki manifest's file, under whichever name it has, or `null`: the tier's when a global
 * install has one, else the one beside the bundle.
 */
function wikiFile(state) {
  for (const dir of [tierOf(state)?.root, state.target]) {
    const hit = dir && WIKI_NAMES.find((n) => isFile(path.join(dir, n)));
    if (hit) return path.join(dir, hit);
  }
  return null;
}

export function configItems(state) {
  const out = [];
  const wiki = wikiFile(state);
  for (const p of [path.join(state.target, 'context.json'), wiki]) {
    if (!p || !isFile(p)) continue;
    const fname = path.basename(p);
    const [title, desc] = CONFIG_META[fname] ?? [fname, ''];
    out.push({ name: fname, title, desc, type: 'config', kind: 'manifest',
      source: resolvePath(p) });
  }
  return out;
}

const WIKI_FILE_CAP = 5000;

/**
 * `resolvePath` for a path that came out of a HAND-MAINTAINED manifest — `null`, never a throw.
 *
 * The three wiki sites below, and `apiDeployCmd` in `js/web/actions.mjs`, are the
 * request-path callers of `expanduser`, and it REFUSES a `~user` form by printing and throwing
 * (`js/hosts/hosts.mjs`'s docblock). None of them may let that escape: `js/web/handler.mjs`
 * wraps the whole GET in a blanket `catch` → a JSON 500, so an unguarded refusal would turn
 * ONE bad line in a file the user hand-edits into a dead Knowledge section. That is the same
 * argument `sovereignBypass` makes in `js/hosts/hosts.mjs` — contain the refusal per entry
 * and take the site's OWN degrade — and each of the three already has one: `[]`, `continue`,
 * `continue`-into-404.
 *
 * `withDiscardableStderr` because `expanduser` prints its refusal at the RAISE SITE, and
 * this caller wants that swallowed along with the exception rather than logged.
 *
 * DELIBERATE PRODUCT DECISION: a `~otherUser` path is refused rather than resolved, even
 * where the account happens to exist — reading another account's files through a
 * hand-edited wiki manifest is not a feature.
 */
function wikiPath(p) {
  try {
    return withDiscardableStderr(() => resolvePath(p));
  } catch {
    return null;
  }
}

/**
 * `$GENESEED_WIKI` first, else the wiki manifest beside the deployed bundle, read with the
 * harness's generic JSONC loader.
 *
 * `resolvePath`, not merely `expanduser`: harmless here because `p` is consumed by `isFile`
 * and `readJsoncObject` and never reaches a response body, and both of those follow symlinks and
 * resolve a relative path against the same cwd anyway.
 */
function wikiManifest(state) {
  const cand = process.env.GENESEED_WIKI;
  const p = cand ? wikiPath(cand) : wikiFile(state);
  if (!p || !isFile(p)) return [];
  const cfg = readJsoncObject(p);
  const wikis = cfg.wikis;
  return Array.isArray(wikis) ? wikis : [];
}

/**
 * The COMMENT-TOLERANT dict loader, `{}` for a file that is missing, unreadable,
 * unparseable, or not an object.
 *
 * Comment-tolerant is the whole point, and getting this wrong is silent: the two files it
 * reads are `geneseed-wiki.jsonc` and `context.json`, hand-maintained, so a `//` line is expected.
 * Plain `JSON.parse` would throw on it and this loader would then answer `{}` — the wiki
 * section listing nothing and the config item's `manifest` coming back empty, with no
 * error surfaced anywhere.
 */
function readJsoncObject(p) {
  if (!isFile(p)) return {};
  let text;
  try { text = readText(p); } catch { return {}; }
  const [data] = readJsonc(text);
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

/**
 * Every `.md` under `dir`, recursively.
 *
 * `recursive: true` replaces a hand-rolled walk; its one caller re-sorts the result with
 * `comparePaths` before using it, so the order this returns is never observed.
 */
function rglobMd(dir) {
  let entries;
  try { entries = readdirSync(dir, { recursive: true, withFileTypes: true }); } catch { return []; }
  return entries
    .filter((e) => e.isFile() && normcase(e.name).endsWith('.md'))
    .map((e) => path.join(e.parentPath, e.name));
}

export function wikiItems(state) {
  const items = [];
  const seen = new Set();
  for (const w of wikiManifest(state)) {
    if (!w || typeof w !== 'object' || Array.isArray(w)) continue;
    const wname = String(dget(w, 'name', null) || 'wiki');
    // PER ENTRY, and the loop continues — one unusable `path` in the manifest must not
    // blank every OTHER vault in it.
    const root = wikiPath(String(dget(w, 'path', null) || ''));
    if (!root || !isDir(root)) continue;
    // A hand-edited `entries` that is not a list (`{}`, a string) is a malformed vault, not a
    // crash: `/api/status` counts these, and one bad manifest must not fail the dashboard.
    const rawEntries = dget(w, 'entries', null);
    const entries = (Array.isArray(rawEntries) ? rawEntries : [])
      .filter((e) => e && typeof e === 'object' && !Array.isArray(e));
    const excludes = entries.filter((e) => dget(e, 'load', null) === 'exclude')
      .map((e) => String(dget(e, 'path', null) || '').replace(/^\/+|\/+$/g, '').replace(/\\/g, '/'));
    const excluded = (rel) => excludes.some((x) => x && (rel === x || rel.startsWith(`${x}/`)));

    for (const e of entries) {
      if (dget(e, 'load', null) === 'exclude') continue;
      const rel = String(dget(e, 'path', null) || '').replace(/^\/+|\/+$/g, '').replace(/\\/g, '/');
      const desc = String(dget(e, 'description', null) || '');
      const fp = path.join(root, rel);
      let mds;
      if (isFile(fp) && path.extname(fp) === '.md') mds = [fp];
      // Capped and sorted via `comparePaths`, for the reason `globMd` carries.
      else if (isDir(fp)) mds = rglobMd(fp).sort(comparePaths).slice(0, WIKI_FILE_CAP);
      else continue;
      for (const md of mds) {
        const r = path.relative(root, md).split(path.sep).join('/');
        const key = `${wname}:${r}`;
        if (seen.has(key) || excluded(r)) continue;
        seen.add(key);
        items.push({ name: key, title: path.basename(md, '.md'),
          desc: mds.length === 1 ? desc : r, type: 'wiki', kind: 'page', group: wname,
          source: resolvePath(md) });
      }
    }
  }
  return items;
}

/** One page by `<wiki>:<relpath>`, never outside the vault. */
function apiWikiItem(state, name) {
  const at = name.indexOf(':');
  const wname = at < 0 ? name : name.slice(0, at);
  const rel = (at < 0 ? '' : name.slice(at + 1))
    .replace(/^\/+|\/+$/g, '').replace(/\\/g, '/');
  for (const w of wikiManifest(state)) {
    if (!w || typeof w !== 'object' || Array.isArray(w)) continue;
    if (String(dget(w, 'name', null) || 'wiki') !== wname) continue;
    // An unresolvable or refused root falls through to the `NotFound` below, the same as
    // one that simply does not exist.
    const root = wikiPath(String(dget(w, 'path', null) || ''));
    if (!root) continue;
    const p = resolvePath(path.join(root, rel));
    if (rel && path.extname(p) === '.md' && within(p, root) && isFile(p)) {
      const body = readMaybe(p) ?? '';
      return { type: 'wiki', name, title: path.basename(p, '.md'), desc: '',
        body, links: resolveLinks(state, body), source: p };
    }
  }
  throw new NotFound(name);
}


/**
 * Catalog names are flat basenames.
 *
 * A separator, a `..` or a drive colon in the URL segment is someone steering the join
 * outside the catalog dir. A GET carries no token, so before this check the endpoint was
 * an arbitrary-file read; it raises rather than resolving.
 */
function flatName(name) {
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..')
      || name.includes(':') || [...name].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)) {
    // Control characters too: a NUL made the fs layer throw, surfacing as a 500 (SE-8).
    throw new NotFound(name);
  }
}

const WIKILINK_RE = /\[\[([^\]]+)\]\]/g;

/**
 * `[[name]]` matched against known agent and skill names.
 *
 * AGENTS FIRST, SKILLS SECOND, into ONE map — so a name that is both resolves as a SKILL.
 * This ordering is deliberate and must not be swapped.
 */
export function resolveLinks(state, body) {
  const inv = state.inventory;
  const known = new Map();
  for (const e of inv.agents) known.set(e.name, 'agent');
  for (const e of inv.skills) known.set(e.name, 'skill');
  const links = [];
  const seen = new Set();
  for (const m of body.matchAll(WIKILINK_RE)) {
    // `stripWhitespace`, not `trim()` — the two whitespace classes differ, and both call
    // sites on this regex must answer with the same rule.
    const label = stripWhitespace(m[1]);
    if (known.has(label) && !seen.has(label)) {
      seen.add(label);
      links.push({ label, type: known.get(label), name: label });
    }
  }
  return links;
}

/**
 * A setup file parsed into the shape the detail pane renders as cards, or `null` so the
 * caller falls back to the raw body.
 */
function configManifest(name, p) {
  const cfg = readJsoncObject(p);
  if (WIKI_NAMES.includes(name)) {
    const wikis = cfg.wikis;
    return { kind: 'wiki', wikis: Array.isArray(wikis) ? wikis : [] };
  }
  if (name === 'context.json') {
    const ctx = cfg.context;
    return { kind: 'context', context: Array.isArray(ctx) ? ctx : [] };
  }
  return null;
}

/**
 * A closed list; anything else is a 404.
 *
 * ⚠ `laws` STAYS ONE SECTION FOR ALL THREE TIERS, and that is a decision rather than an
 * oversight. The console has ONE Constitution entry, not three, so a reader keeps the "read it
 * top to bottom" property; the id stays `laws` because a route rename buys nothing and costs a
 * redirect. The tier lives on the ITEM (`tier: 'ontology' | 'invariant' | 'doctrine'`), which
 * is where a consumer can act on it.
 */
export const SECTIONS = ['agents', 'skills', 'laws', 'memory', 'notebook', 'wiki', 'config'];

/**
 * The `laws` section's items — the whole constitution, in constitutional order, one flat list.
 *
 * FLAT AND NOT NESTED, because every other section is `{section, items}` and a second shape
 * for one section is a second client path for one roster. The pack's grouping metadata rides
 * on each doctrine row (`pack`, `packTitle`, `packDesc`, `active`), so a consumer groups by
 * `pack` and has everything a header needs without a second fetch.
 *
 * Names are ADDRESSES and the three shapes cannot collide: `ont:<slug>` carries a colon no
 * numeral has, an invariant is `[IVXLCDM]+`, a doctrine rule is `<pack>.<n>`. `apiItem`
 * resolves all three off the same list.
 *
 * `summary` is the rule's one-line Principle, read from this checkout's `src/` and joined by the
 * address the canon renders now (`ruleSummaries`, `js/build/source.mjs`). `desc` stays empty:
 * the search index reads `desc`, and the summary is display copy, not a description to match.
 */
function constitutionItems(inv, summary = ruleSummaryMap()) {
  return [
    ...(inv.ontology ?? []).map((e) => ({ name: `ont:${e.id}`, title: e.title, desc: '',
      tier: 'ontology' })),
    ...inv.laws.map((e) => ({ name: e.num, title: `Rule ${e.num} — ${e.title}`, desc: '',
      summary: summary.get(e.num) ?? '', klass: e.klass ?? 'craft', tier: 'invariant' })),
    ...(inv.doctrines ?? []).flatMap((p) => p.rules.map((r) => ({
      name: `${r.pack}.${r.n}`,
      title: `Doctrine ${r.pack} ${r.n} — ${r.title}`,
      desc: '',
      summary: summary.get(`${r.pack}.${r.n}`) ?? '',
      klass: r.klass ?? p.pack,
      tier: 'doctrine',
      pack: p.pack,
      packTitle: p.title,
      packDesc: p.desc,
      // ⚠ EVERY RULE IS LISTED WHETHER OR NOT IT IS BUILT IN, and `active` is the RULE's own
      // — a pack can be on with one rule excluded. A row that vanished from the payload would
      // be indistinguishable from one that never shipped, and the console could not then
      // offer the switch that turns it back on.
      active: r.active !== false,
      packActive: p.active,
    }))),
  ];
}

/** Each rule's address to its summary line: read off `src/`, so a loop over installs reads it once. */
function ruleSummaryMap() {
  const said = ruleSummaries(SRC);
  return new Map(ruleCanon(SRC).rules.map((r) => [
    r.kind === 'LAW' ? r.label : `${r.pack}.${r.n}`, said.get(r.id) ?? '']));
}

/** `Map<'skills/x' | 'agents/y', kit>` from the shipped manifests; a broken manifest means no badges, not a 500. */
function kitOwners() {
  const owner = new Map();
  try {
    for (const [kit, m] of loadKits()) {
      for (const n of m.skills ?? []) owner.set(`skill:${n}`, kit);
      for (const n of m.agents ?? []) owner.set(`agent:${n}`, kit);
    }
  } catch { /* shortcut: unreadable manifests hide the badge; apiKits reports the error */ }
  return owner;
}

/**
 * The constitution's tier nouns in the install's own voice. Pack titles already arrive themed
 * ("Observance"), so a page that hard-coded "Ethos" beside "Dictates" mixed two voices; the
 * theme file is the one writer of these words. An unknown theme throws here exactly as it
 * already throws in `tuiInventory` for the same `state.theme`, so this adds no failure mode.
 */
function tierNouns(theme) {
  const t = loadTheme(makeCfg(), theme);
  return { ontology: t.ONTOLOGY, law: t.LAW, laws: t.LAWS, doctrines: t.DOCTRINES };
}

/**
 * The sections listed across every install (`fleet`), not off one: skills, agents, the personal
 * memory and notebook, the wiki and the setup files (each entry tagged with the installs that
 * hold it, so a forget or a promote names its own). Only the constitution stays one install's:
 * its page is a set of switches on the picked install.
 */
export const FLEET_SECTIONS = ['agents', 'skills', 'memory', 'notebook', 'wiki', 'config'];

/**
 * What one install of a fleet reads, or nothing when it cannot be read: a retired theme or a broken
 * manifest on one install must not take every list and count down with it. A lone state (`install`
 * null) has no others to protect, so its failure stays the request's.
 */
export function orSkip(v, read) {
  try { return read(); } catch (e) {
    if (v.install === null) throw e;
    return [];
  }
}

/**
 * A per-install item list (`read(state)`) over `fleet`, one row per name with the `installs` that
 * hold it, in fleet order; the row's own fields are the FIRST holder's (`apiItem` serves the
 * others). A name a later install adds lands after the first install's rows.
 */
function fleetItems(fleet, read) {
  const rows = new Map();
  for (const v of fleet) {
    const { install, state } = v;
    for (const it of orSkip(v, () => read(state))) {
      let r = rows.get(it.name);
      if (r === undefined) rows.set(it.name, r = { ...it, installs: [] });
      if (install !== null) r.installs.push(install);
    }
  }
  return [...rows.values()];
}

/**
 * One row per name over `fleet` — `[{install, state}]`, `install` the usage ledger's
 * `host:scope:root` key (`usage-api.mjs`), or `null` for a lone state that is no detected
 * install — with the keys of the installs that have it, in fleet order. A name only some
 * installs have lists only those, so an exclusion stays visible. The row's own fields
 * (description, source) are the FIRST install's: each install renders in its own theme, and
 * `apiItem` serves the other copies.
 */
function fleetEntries(fleet, section) {
  const rows = new Map();
  for (const v of fleet) {
    const { install, state } = v;
    for (const e of orSkip(v, () => state.inventory[section])) {
      let r = rows.get(e.name);
      if (r === undefined) rows.set(e.name, r = { e, installs: [] });
      if (install !== null) r.installs.push(install);
    }
  }
  return [...rows.values()].sort((a, b) => (a.e.name < b.e.name ? -1 : a.e.name > b.e.name ? 1 : 0));
}

/** The fleet keys of the installs that read the shared tier: their memory is one store. */
const sharedInstalls = (fleet) => fleet
  .filter((v) => v.install !== null && tierOf(v.state) !== null).map((v) => v.install);

/** `fleet` with the tier's readers folded into the first: one store is listed once, not per host. */
function memoryFleet(fleet) {
  const [, ...merged] = sharedInstalls(fleet);
  return fleet.filter((v) => !merged.includes(v.install));
}

/** `fleet` with one view per wiki manifest: the machine's shared one is walked once, not per host. */
function wikiFleet(fleet) {
  const seen = new Set();
  return fleet.filter((v) => {
    const f = String(wikiFile(v.state));
    return !seen.has(f) && seen.add(f);
  });
}

/** The fleet keys of the installs whose wiki manifest is the shared tier's. */
const sharedWiki = (fleet) => fleet.filter((v) => {
  const tier = v.install !== null ? tierOf(v.state) : null;
  const file = tier && wikiFile(v.state);
  return Boolean(file) && path.dirname(file) === tier.root;
}).map((v) => v.install);

/** A fleet key `host:scope:root` back into its parts; the root may hold ':' (a Windows drive). */
function keyParts(key) {
  const a = key.indexOf(':');
  const b = key.indexOf(':', a + 1);
  return { host: key.slice(0, a), scope: key.slice(a + 1, b), root: key.slice(b + 1) };
}

/**
 * Where each skill ships, per install: the Library's install chips. One state per fleet key:
 *   `on`       the install has it;
 *   `excluded` its `Excluded skills:` marker names it — the one state a chip can switch back;
 *   `kit-off`  its kit is not on in that install (the Kits page turns it on, not this chip);
 *   `absent`   missing for another reason (a host or scope that does not ship it).
 * ABSENCE IS NOT EXCLUSION: re-admitting a skill through `excludeSkills` brings back only what the
 * marker took, so `excluded` is read off the marker, never inferred from a missing folder.
 * `toggle` is false for a skill Geneseed does not ship (a personal skill) and for one the harness
 * links to by path (`linkedSkillIds`), so the UI renders it and never computes it. An install
 * whose carrier cannot be read counts as excluding nothing, as `orSkip` skips an unreadable list.
 */
function skillShipping(fleet, owner, linked = linkedSkillIds()) {
  const views = fleet.filter((v) => v.install !== null).map((v) => {
    const { host, root } = keyParts(v.install);
    let excluded = [];
    let kits = [];
    try { excluded = excludedSkillsOfDir(root, host) || []; kits = kitsOfDir(root, host) || []; } catch { /* as orSkip */ }
    return { key: v.install, excluded, kits };
  });
  const known = new Set(knownSkillIds());
  const locked = new Set(linked);
  const of = (name, installs) => {
    const kit = owner.get(`skill:${name}`) ?? null;
    const ships = {};
    for (const v of views) {
      ships[v.key] = installs.includes(v.key) ? 'on'
        : v.excluded.includes(name) ? 'excluded'
          : kit && !v.kits.includes(kit) ? 'kit-off' : 'absent';
    }
    return { ships, toggle: known.has(name) && !locked.has(name), locked: locked.has(name) };
  };
  const excludedAnywhere = [...new Set(views.flatMap((v) => v.excluded))];
  return { of, excludedAnywhere };
}

/**
 * Where each agent ships, per install: the same chips, READ-ONLY (the user, 2026-11-21: they
 * replace the Install select; a switch comes only if agent exclusion is ever built). No build
 * axis excludes an agent, so the states are `on`, `kit-off` and `absent`, and `toggle` is always
 * false. `locked` marks a core agent — one this checkout ships outside every kit — which ships
 * with every install ("always on"); every core agent is linked by path or dispatched by name, so
 * an exclusion axis would protect it too. A kit agent or a personal one is not locked.
 */
function agentShipping(fleet, owner) {
  const views = fleet.filter((v) => v.install !== null).map((v) => {
    const { host, root } = keyParts(v.install);
    let kits = [];
    try { kits = kitsOfDir(root, host) || []; } catch { /* as orSkip */ }
    return { key: v.install, kits };
  });
  let shipped = [];
  try { shipped = readdirSync(path.join(SRC, 'agents')).filter((f) => f.endsWith('.md') && !f.startsWith('_')).map((f) => f.slice(0, -3)); } catch { /* no source tree */ }
  const known = new Set(shipped);
  return (name, installs) => {
    const kit = owner.get(`agent:${name}`) ?? null;
    const ships = {};
    for (const v of views) {
      ships[v.key] = installs.includes(v.key) ? 'on' : kit && !v.kits.includes(kit) ? 'kit-off' : 'absent';
    }
    return { ships, toggle: false, locked: known.has(name) && kit === null };
  };
}

/**
 * `fleet` defaults to `state` alone, which answers as one install did before the console
 * listed the fleet; the `/api/catalog/` route passes every active install for `FLEET_SECTIONS`.
 */
export function apiCatalog(state, section, fleet = [{ install: null, state }], owner = kitOwners(), linked = undefined) {
  if (!SECTIONS.includes(section)) throw new NotFound(section);
  let items;
  if (section === 'agents') {
    const ship = agentShipping(fleet, owner);
    items = fleetEntries(fleet, 'agents').map(({ e, installs }) => ({ name: e.name, title: e.name, desc: e.desc,
      source: e.source ?? null, status: e.status ?? 'unknown', kit: owner.get(`agent:${e.name}`) ?? null, installs,
      ...ship(e.name, installs) }));
  } else if (section === 'skills') {
    const ship = skillShipping(fleet, owner, linked);
    items = fleetEntries(fleet, 'skills').map(({ e, installs }) => ({ name: e.name, title: e.name, desc: e.desc,
      source: e.source ?? null, klass: e.klass ?? 'build', status: e.status ?? 'unknown', kit: owner.get(`skill:${e.name}`) ?? null, installs,
      ...ship.of(e.name, installs) }));
    // A skill every install excludes is on no inventory, yet it must stay a row, or its chips are
    // gone and nothing can switch it back. Its text is the source's one-line description.
    const listed = new Set(items.map((r) => r.name));
    const desc = skillDescriptions();
    for (const name of ship.excludedAnywhere.filter((n) => !listed.has(n)).sort()) {
      items.push({ name, title: name, desc: Object.hasOwn(desc, name) ? desc[name] : '', source: null,
        klass: Object.hasOwn(SKILL_CLASS, name) ? SKILL_CLASS[name] : 'build', status: 'unknown',
        kit: owner.get(`skill:${name}`) ?? null, installs: [], ...ship.of(name, []) });
    }
  } else if (section === 'laws') {
    return { section, items: constitutionItems(state.inventory), nouns: tierNouns(state.theme) };
  } else if (section === 'memory') {
    return { section, items: fleetItems(memoryFleet(fleet), memoryItems),
      sharedInstalls: sharedInstalls(fleet) };
  } else if (section === 'notebook') {
    items = fleetItems(fleet, notebookItems);
  } else if (section === 'wiki') {
    return { section, items: fleetItems(wikiFleet(fleet), wikiItems), sharedInstalls: sharedWiki(fleet) };
  } else {
    items = fleetItems(fleet, configItems);
  }
  return { section, items };
}

/**
 * THE ONE DEFINITION OF EVERY COUNT THE CONSOLE PRINTS: each is the size of the list its page
 * shows, over every install, deduped by name. Read off `apiCatalog` itself, so a list and its count
 * cannot part; `tests/unit/web_counts.test.mjs` holds them together. `laws` stays the invariants.
 * The constitution counts what its page lists, on or off: a rule one install excludes is still a
 * row there, with its switch. `doctrines.active` is the packs any install built in. An install that
 * cannot be read is skipped (`orSkip`), so the rest still count.
 */
export function fleetCounts(state, fleet = [{ install: null, state }]) {
  const owner = kitOwners();
  const listed = (sec) => apiCatalog(state, sec, fleet, owner).items.length;
  const summary = ruleSummaryMap();
  const items = fleet.flatMap((v) => orSkip(v, () => constitutionItems(v.state.inventory, summary)));
  const named = (tier) => new Set(items.filter((it) => it.tier === tier).map((it) => it.name)).size;
  const packs = fleet.flatMap((v) => orSkip(v, () => v.state.inventory.doctrines ?? []));
  return {
    agents: listed('agents'),
    skills: listed('skills'),
    laws: named('invariant'),
    ontology: named('ontology'),
    doctrines: {
      active: new Set(packs.filter((p) => p.active).map((p) => p.pack)).size,
      total: new Set(packs.map((p) => p.pack)).size,
      rules: named('doctrine'),
    },
    memory: listed('memory'),
    notebook: listed('notebook'),
    wiki: listed('wiki'),
    config: listed('config'),
  };
}

/**
 * The Library rail's counts for each install, for its "Showing" scope: what each kind lists when
 * the scope is that one install. Computed as the catalog over a fleet of that install alone, so a
 * count is the size of the list the scoped page shows — the same rule as `fleetCounts`. That list
 * is the rows that install holds, plus (skills) the ones its marker excludes, which keep a row so
 * their chip can bring them back. Keyed by fleet key.
 *
 * An install whose inventory cannot be read has NO entry, as `fleetCounts` skips it: each
 * section's `orSkip` would otherwise swallow the error and report it as an install holding
 * nothing. The source scan (`linkedSkillIds`, a walk of `src`) runs once for the pass, not once
 * per install.
 */
export function installCounts(state, fleet = []) {
  const owner = kitOwners();
  const linked = linkedSkillIds();
  const out = {};
  for (const v of fleet.filter((x) => x.install !== null)) {
    try { void v.state.inventory; } catch { continue; }
    const listed = (sec) => apiCatalog(state, sec, [v], owner, linked).items.length;
    out[v.install] = { skills: listed('skills'), agents: listed('agents'), wiki: listed('wiki'), config: listed('config') };
  }
  return out;
}

/**
 * One entry. A skill or agent is served from ONE install's copy, since each install renders in
 * its own theme and footprint: the install the request named (`state` is then its view, found
 * in `fleet` by identity, and an id that install lacks is a 404 even when another has it), else
 * the first install in `fleet` order that has the id. `install` says whose copy this is and
 * `installs` every install that has the id, so the reader can offer the others. `fleet` defaults
 * to `state` alone, which answers as one install did before.
 */
export function apiItem(state, type, name, fleet = [{ install: null, state }]) {
  if (type === 'agent' || type === 'skill') {
    const sec = type === 'agent' ? 'agents' : 'skills';
    const has = fleet.filter((v) => v.state.inventory[sec].some((x) => x.name === name));
    // A named install that is not active is not in the fleet: it answers for itself.
    const from = fleet.find((v) => v.state === state) ?? (state.pinned ? { install: null, state } : has[0]);
    const e = from?.state.inventory[sec].find((x) => x.name === name);
    if (!e) throw new NotFound(name);
    const out = { type, name, title: name, desc: e.desc, body: e.body,
      links: resolveLinks(from.state, e.body), source: e.source ?? null };
    if (type === 'skill') out.klass = e.klass ?? 'build';
    out.status = e.status ?? 'unknown';
    out.kit = kitOwners().get(`${type}:${name}`) ?? null;
    out.install = from.install;
    out.installs = has.map((v) => v.install).filter((k) => k !== null);
    return out;
  }
  const inv = state.inventory;
  if (type === 'law') {
    // ONE ARM FOR THREE TIERS, resolved off the same list the catalogue publishes — so a name
    // that appears in `/api/catalog/laws` always opens, and one that does not always 404s.
    // Building the list twice is what would let the two drift.
    const e = constitutionItems(inv).find((x) => x.name === name);
    if (!e) throw new NotFound(name);
    const body = e.tier === 'ontology'
      ? (inv.ontology.find((s) => `ont:${s.id}` === name)?.body ?? '')
      : (e.tier === 'invariant'
        ? (inv.laws.find((x) => x.num === name)?.body ?? '')
        : (inv.doctrines.flatMap((p) => p.rules)
          .find((r) => `${r.pack}.${r.n}` === name)?.body ?? ''));
    // `links: []` — a constitution body is not link-resolved. It cites its siblings by
    // ADDRESS (`Rule IV`, `Doctrine ops 1`, `Ontology: Telos`), not by path, and there is no
    // file behind those to resolve to.
    return { ...e, type, name, body, links: [] };
  }
  if (type === 'memory' || type === 'notebook') {
    flatName(name);
    const fileOf = (st) => path.join(type === 'notebook' ? notebookDir(st) : memoryDir(st), `${name}.md`);
    // As a skill: the named install's copy, else the first holder in fleet order.
    const has = (type === 'memory' ? memoryFleet(fleet) : fleet).filter((v) => isFile(fileOf(v.state)));
    const from = fleet.find((v) => v.state === state) ?? (state.pinned ? { install: null, state } : has[0]);
    const p = from ? fileOf(from.state) : null;
    if (!p || !isFile(p)) throw new NotFound(name);
    const body = readMaybe(p) ?? '';
    return { type, name, title: name, desc: '', body,
      links: resolveLinks(from.state, body), source: resolvePath(p),
      install: from.install, installs: has.map((v) => v.install).filter((k) => k !== null),
      shared: type === 'memory' && tierOf(from.state) !== null };
  }
  if (type === 'wiki') {
    // As a skill: the named install's copy, else the first manifest that has the page.
    const named = fleet.find((v) => v.state === state) ?? (state.pinned ? { state } : null);
    for (const v of named ? [named] : wikiFleet(fleet)) {
      try { return apiWikiItem(v.state, name); } catch (e) { if (!(e instanceof NotFound)) throw e; }
    }
    throw new NotFound(name);
  }
  if (type === 'config') {
    // THE ALLOWLIST, NOT `flatName`: a flat name still reached every top-level file of the
    // install — `.geneseed-web.json` (this daemon's own CSRF token) and `settings.json` among
    // them — over a GET that carries no token. Only the manifests the catalogue lists can open.
    if (!Object.hasOwn(CONFIG_META, name)) throw new NotFound(name);
    const fileOf = (st) => (WIKI_NAMES.includes(name) ? wikiFile(st) : path.join(st.target, name));
    const holds = (st) => {
      const f = fileOf(st);
      return Boolean(f) && isFile(f) && path.basename(f) === name;
    };
    // As a skill: the named install's copy, else the first holder in fleet order.
    const has = fleet.filter((v) => holds(v.state));
    const from = fleet.find((v) => v.state === state) ?? (state.pinned ? { install: null, state } : has[0]);
    if (!from || !holds(from.state)) throw new NotFound(name);
    const p = fileOf(from.state);
    const raw = readMaybe(p) ?? '';
    const [title, desc] = CONFIG_META[name];
    return { type, name, title, desc, manifest: configManifest(name, p),
      body: `\`\`\`json\n${raw}\n\`\`\``, links: [], source: resolvePath(p),
      install: from.install, installs: has.map((v) => v.install).filter((k) => k !== null) };
  }
  throw new NotFound(type);
}

/**
 * `GET /api/loadout` (the primary) and `/api/loadout/<agent>`: what one agent of the named install
 * loads, and the rules it follows (spec 2026-11-08, agent loadout). The blocks are `agentLoadout`'s,
 * the one writer of those figures (js/inspect/cost.mjs); this adds what only the install's
 * inventory knows. `rules`: the Dictates, the doctrine rules built in (pack on, rule not excluded),
 * and each user-rules layer's rules by their `R<n>` ids, as `/api/rules` parses them. An Adept's
 * `citedBySpec` marks a rule its rendered spec cites: the render writes a citation as `*<Principle>*`,
 * matched against this install's own rule names, so an unmatched name marks nothing. `noun` is the
 * theme's name for the primary agent. An agent the install lacks, or no carrier, is a 404.
 */
export function apiLoadout(state, agent = 'primary') {
  // The catalogue is the allowlist: the name becomes a path, and this GET carries no token.
  if (agent !== 'primary' && !state.inventory.agents.some((a) => a.name === agent)) throw new NotFound(agent);
  const [host] = EMIT_HOST_SCOPE.get(state.emit || '') ?? ['opencode'];
  const loadout = agentLoadout({ host, root: state.root ?? state.target, dir: state.target, agent });
  if (!loadout) throw new NotFound(agent);
  const inv = state.inventory;
  const body = agent === 'primary' ? '' : (inv.agents.find((a) => a.name === agent)?.body ?? '');
  const cited = (title) => Boolean(body) && body.includes(`*${title.split(' \u00b7 ').pop()}*`);
  const rules = [
    ...inv.laws.map((l) => ({ kind: 'dictate', id: l.num, title: l.title, citedBySpec: cited(l.title) })),
    ...(inv.doctrines ?? []).filter((p) => p.active).flatMap((p) => p.rules.filter((r) => r.active !== false)
      .map((r) => ({ kind: 'doctrine', id: `${r.pack}.${r.n}`, title: r.title, citedBySpec: cited(r.title) }))),
  ];
  let layers = [];
  try { layers = sessionFiles(state.target, emittedHost(host)).filter((s) => s.rel === 'user-rules.md'); } catch { /* none */ }
  for (const s of layers) {
    for (const r of parseRules(s.text)[0]) {
      rules.push({ kind: 'user', id: `R${r.id}`, title: r.title, layer: s.label || 'install', citedBySpec: false });
    }
  }
  return { ...loadout, rules, noun: loadTheme(makeCfg(), state.theme).PRIMARY_AGENT ?? 'Primary agent' };
}
