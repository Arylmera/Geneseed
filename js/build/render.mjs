/**
 * The generator's render core, in Node — the first half of the port.
 *
 * The pure text pipeline: load a
 * theme, lay the fixed neutral STRUCTURE over it, inline INCLUDE directives, resolve
 * AGENT.md's CATALOG blocks, substitute {{TOKENS}}, and hand back every source file with
 * its themed output path. It writes nothing and reads nothing but `src/` and `themes/`.
 *
 * WHY THIS HALF AND NOT MORE. The emits split into five stages —
 * RENDER* -> WIRE* -> PRUNE -> MANIFEST -> VERIFY (see `_build_global._emit_claude_core`
 * and tests/unit/emit_phase_order.test.mjs). RENDER produces files Geneseed owns wholesale;
 * WIRE reconciles files the user co-owns (settings.json, opencode.json, the CLAUDE.md
 * managed block) and lives in the `js/hosts/settings-*.mjs` modules, driven from the two emit modules.
 * THIS module is only RENDER
 * because it is the only stage whose output is a pure function of the source tree.
 *
 * BYTE IDENTITY IS THE CONTRACT, NOT THE INTENT. The output must stay byte-identical for
 * the same inputs, so
 * what holds the line is `tests/golden.mjs --against`, replaying recorded emit cells;
 * drives both over every theme x footprint x posture x mode and byte-compares the
 * written trees. Where the earlier Python semantics and JS differ silently — path sort order,
 * `.suffix`, `splitlines`, universal newlines — the difference is spelled out at the
 * call site rather than left to the reader.
 *
 * NO MODULE-LEVEL MUTABLE CONFIG. `_build_core` is the single owner of the source/theme
 * roots and the posture/mode selection precisely because copies of those names made
 * redirects half-work. The JS side keeps that property structurally: the four values
 * travel in one explicit `cfg` object, so there is nothing to copy and nothing to
 * redirect.
 */
import { readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { isDir, readText } from '../lib/fs.mjs';
import { parseJson } from '../lib/json.mjs';
import { normcase, comparePaths } from '../lib/paths.mjs';
// `js/build/source.mjs` imports nothing but node builtins, so this direction cannot cycle.
import {
  CREDIT_RE, GATE_SWITCHES, PACK_ORDER, WORKFLOW_PROVIDER_HEADING, kitMembers, linkTargetOf, loadKits, readPackText, resolveCredits, resolveRuleIds, ruleCanon, titleKey, upstreamOf,
} from './source.mjs';
import { CONTEXT_WINDOW_MARKER, DEFAULT_CONTEXT_WINDOW, DEFAULT_LEARN, DEFAULT_TIERS, LEARN_MARKER, SMART_ZONES, TIERS_MARKER, splitEffort, splitTier } from './source.mjs';
import { SHARED_TIER_LINE } from '../hosts/hosts.mjs';
import { PROJECT_NOTES_DIR } from '../hosts/spec-feedback.mjs';
import { PORTABLE_MACHINE_DIR } from '../lib/machine-dir.mjs';
import { VENDORED_SKILL_DIRS, vendoredWithCatalogueLine } from '../hosts/native.mjs';
import { DEFAULT_PRESET, PRESETS, WEIGHTS } from '../core/score.mjs';
import { SETTLE_MS } from '../lib/stat-key.mjs';

/** Document STRUCTURE is theme-INDEPENDENT — mirrors `_build_render.STRUCTURE`. */
export const STRUCTURE = {
  HARNESS: 'Geneseed', CHARTER: 'Charter', CONTEXT: 'Context',
  SCRIPT: 'Script', SCRIPTS: 'Scripts',
  DIR_LAWS: 'laws', DIR_AGENTS: 'agents', DIR_SKILLS: 'skills', DIR_MEMORY: 'memory',
  DIR_NOTEBOOK: 'notebook', DIR_ONTOLOGY: 'ontology', DIR_DOCTRINES: 'doctrines',
  // Where the harness's own files sit, as seen from the root instruction file: empty when they
  // are its siblings (`files`, OpenCode), `.claude/`-style when the root sits a level above them —
  // set per emit by `prefixedAgentText` in js/build/emit-claude.mjs, like the DIR_* prefixes.
  AT_HARNESS: '',
  // Ontology section names. Theme-INDEPENDENT on purpose: a citation reads
  // `({{ONTOLOGY}}: {{ONT_TELOS}})` — token on both sides, so the heading and every
  // reference to it move together and a rename can never desync them.
  ONT_TELOS: 'Telos', ONT_EVIDENCE: 'Evidence', ONT_DECISIONS: 'Decisions',
  ONT_OWNERSHIP: 'Ownership', ONT_CONDUCT: 'Conduct',
};

/**
 * Where a fact, rule, profile or note LIVES, as prose names it (C10). `DIR_MEMORY` cannot say
 * so: it also names the output dir and takes `prefixedAgentText`'s prefix. On a global emit these
 * are absolute under `sharedRoot`, which no prefix may touch. Otherwise each follows the `DIR_*`
 * token it replaced, prefix included, so a project emit keeps its bytes: `prefixedAgentText`
 * calls this again after prefixing. `LINK_MEMORY` drops the link on a global emit, because an
 * absolute target is what `linkProblems` refuses as non-hermetic. `WIKI_TIER` is the hop a Rite
 * takes past the host's wiki file, which the fold re-seeds to an empty list: nothing off a tier.
 *
 * `storePrefix` (F5) is the store's folder as seen from the PROJECT root, where an agent or a
 * skill opens a path: `.claude/` on a Claude project emit, '' where the store is the project's
 * own `memory/`. It reaches `PATH_MEMORY` only. The agents' lessons file
 * (`{{PATH_MEMORY}}/agents/<name>.md`) must name the dir the learn hook writes, its `--memory`;
 * without it a project install wrote lessons into `.claude/memory/agents/` and told its agents to
 * read `memory/agents/`. The emitter that knows the layout sends it (`renderAll`'s option).
 */
export function pathTokens(theme, sharedRoot = null, storePrefix = '') {
  const memory = theme.DIR_MEMORY ?? 'memory';
  const at = sharedRoot ? `${sharedRoot}/` : theme.AT_HARNESS ?? '';
  return {
    PATH_MEMORY: sharedRoot ? `${at}memory` : `${storePrefix}${memory}`,
    // The two notes scopes (js/hosts/spec-feedback.mjs `PROJECT_NOTES_DIR`). Machine: the tier,
    // absolute on a global emit, the portable `~` form on any other (a project's files travel).
    // Project: relative to the project root, the same on every host and never prefixed.
    PATH_NOTES: `${sharedRoot ?? PORTABLE_MACHINE_DIR}/notes`,
    PATH_PROJECT_NOTES: PROJECT_NOTES_DIR,
    PATH_RULES: `${at}user-rules.md`,
    PATH_PROFILE: `${at}PROFILE.md`,
    PATH_WIKI: `${at}geneseed-wiki.jsonc`,
    WIKI_TIER: sharedRoot ? `, then, when that one declares no wiki, the shared \`${at}geneseed-wiki.jsonc\`` : '',
    LINK_MEMORY: sharedRoot ? `\`${at}memory/\`` : `[\`${memory}/\`](${memory}/)`,
    PROFILE_LOCATION: sharedRoot ? `\`${at}PROFILE.md\``
      : '`PROFILE.md` beside the deployed AGENT.md',
    // The root file's own spelling of the same paths (B3): on a global emit it names the tier
    // once, in Session start, and `<tier>` after that. That one absolute name is the rules file's
    // (`PATH_RULES`, then `TIER_DEF`), because `renderedTier` (js/hosts/installs.mjs) reads the
    // tier back from the first absolute `…/user-rules.md` in the carrier. Root template only: a
    // skill or agent is read alone, where the alias is undefined, so they keep the `PATH_*` forms.
    // Without a tier each equals its `PATH_*` twin, so a project emit keeps its bytes.
    TIER_DEF: sharedRoot ? ' (`<tier>` below is its folder)' : '',
    ROOT_RULES: sharedRoot ? '<tier>/user-rules.md' : `${at}user-rules.md`,
    ROOT_PROFILE: sharedRoot ? '<tier>/PROFILE.md' : `${at}PROFILE.md`,
    ROOT_MEMORY: sharedRoot ? '<tier>/memory' : memory,
    ROOT_WIKI: sharedRoot ? '<tier>/geneseed-wiki.jsonc' : `${at}geneseed-wiki.jsonc`,
    ROOT_LINK_MEMORY: sharedRoot ? '`<tier>/memory/`' : `[\`${memory}/\`](${memory}/)`,
  };
}

/**
 * Source top-level dirs whose OUTPUT name is themed. Mirrors `SRC_DIR_TOKENS`.
 * Exported because `js/build/bundle.mjs`'s `build` resolves the same tokens to decide which
 * dirs it owns and wipes — one owner, so the two cannot disagree about a folder name.
 */
export const SRC_DIR_TOKENS = {
  laws: 'DIR_LAWS', agents: 'DIR_AGENTS', skills: 'DIR_SKILLS',
  memory: 'DIR_MEMORY', notebook: 'DIR_NOTEBOOK',
  ontology: 'DIR_ONTOLOGY', doctrines: 'DIR_DOCTRINES',
};

const TEXT_SUFFIXES = new Set(['.md', '.tmpl', '.json', '.txt', '.yml', '.yaml']);
/** Top-level `src/` entries the build reads but never ships: upstream-credit provenance, the
 * kit manifests (a kit's members ship flat from `skills/` and `agents/`), and the skill
 * catalogue lines (they ship inside each skill's frontmatter, `skillDescription`). */
const NOT_BUNDLED = new Set(['upstreams.json', 'licenses', 'kits', 'skill-descriptions.json']);

// Digits are legal after the first character: `DOC_<PACK>_<n>` (the doctrine rule titles) are
// the first token names in the project to carry one, and without `0-9` here `{{DOC_CRAFT_1}}`
// silently never substitutes. A leading digit stays illegal, so `{{1}}` is still not a token.
const TOKEN_RE = /\{\{([A-Z_][A-Z0-9_]*)\}\}/g;
const INCLUDE_RE = /^[ \t]*<!--[ \t]*INCLUDE:[ \t]*(?<path>[^ \t]+)[ \t]*-->[ \t]*$/gm;
// Each block names its kind (`agents` | `skills`) so a host that catalogues one natively and
// not the other — Bob — keeps exactly the table it still needs.
const CATALOG_BLOCK_RE =
  /[ \t]*<!-- CATALOG:begin (?<kind>agents|skills) -->\n(?<table>[\s\S]*?)[ \t]*<!-- CATALOG:else -->\n(?<pointer>[\s\S]*?)[ \t]*<!-- CATALOG:end -->\n/g;
// The footprint twin of CATALOG. Before it existed, `lean` could only reach the two
// include-driven corpora (`laws/universal.md` and the doctrine packs, both truncated
// mechanically to heading + first sentence — neither is, now: the laws, the ontology and every
// doctrine rule reach lean through an authored half of this block); every other section of the
// root template was
// byte-identical across footprints, which is how ~1.5k tokens of §-level prose rode into
// every lean install. A LEAN block ships a HAND-WRITTEN condensation instead of a
// truncation — the objection `docs/token-footprint.md` raised against terse-ing the
// Ontology ("four orphan sentences") is answered by authoring the short form, not
// generating it. Same marker grammar as CATALOG so the two stay learnable as one idea.
export const LEAN_BLOCK_RE =
  /[ \t]*<!-- LEAN:begin -->\n(?<full>[\s\S]*?)[ \t]*<!-- LEAN:else -->\n(?<lean>[\s\S]*?)[ \t]*<!-- LEAN:end -->\n/g;

// Text for ONE host, kept there and dropped from every other: `<!-- HOST:begin bob -->…<!-- HOST:end -->`.
// Inline on purpose, so a block can close a sentence a dropped block leaves whole. Does not nest.
export const HOST_BLOCK_RE = /<!-- HOST:begin (?<host>[a-z]+) -->(?<body>[\s\S]*?)<!-- HOST:end -->/g;

/**
 * HOST blocks — the block's text for its own host, nothing for another. `host` falsy is the plain
 * `files` bundle (no host at all): every block is kept, markers stripped, so the bundle reads as
 * it did before the marker. Runs before LEAN so a block may sit inside either half.
 */
export function resolveHostBlocks(text, host) {
  return text.replace(HOST_BLOCK_RE, (_m, h, body) => (!host || h === host ? body : ''));
}

/**
 * A file suffix, `PurePath.suffix` style. Not `path.extname`: it is '' for a name whose only dot is
 * leading (`.gitignore`) or trailing (`foo.`), where `extname` returns '' and '.'
 * respectively. Neither spelling is in TEXT_SUFFIXES, so the divergence is invisible
 * today — which is exactly why it is written out rather than relied upon.
 */
function suffixOf(name) {
  const i = name.lastIndexOf('.');
  return 0 < i && i < name.length - 1 ? name.slice(i) : '';
}

/**
 * `Path.rglob("*")` restricted to files, then `sorted()`.
 *
 * `recursive: true, withFileTypes: true` replaces the hand-rolled walk — the order it
 * yields is not the walk's order, but the explicit `.sort(comparePaths)` below is what
 * every caller actually observes, so a different collection order changes nothing.
 */
function sortedSourceFiles(src) {
  const out = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && !d.parentPath.split(path.sep).includes('__pycache__'))
    .map((d) => path.join(d.parentPath, d.name));
  return out.sort(comparePaths);   // `sorted()` — case-folded on Windows only
}

/** Load a theme. Throws a marked refusal, which the driver turns into an exit code. */
export function loadTheme(cfg, name) {
  const p = path.join(cfg.themes, `${name}.json`);
  if (!existsSync(p)) {
    const available = readdirSync(cfg.themes)
      .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
      .map((f) => f.slice(0, -5)).sort().join(', ');
    // `sys.exit(<str>)` — the message on stderr, exit 1 — spelled the way
    // `assertSourceComplete` spells it: written at the raise site, and the throw carries
    // only the marker. ⚠ It was once described as an unreachable nicety under
    // `bin/build-driver.mjs`, on the grounds that `--theme` is validated against `choices` before
    // anything renders — it is not: `--theme` takes a value and has no `choices` entry, so THIS
    // is the refusal, on every path. It is also reachable from `geneseed status`, which takes
    // its theme from a `.geneseed-theme`
    // marker — an unvalidated file in a user's install. A bare `throw` there printed a Node
    // stack trace where one line was wanted, and the acceptance matrix is what said so.
    process.stderr.write(`[geneseed] unknown theme '${name}'. available: ${available}\n`);
    throw Object.assign(new Error(`unknown theme '${name}'`), { exitCode: 1 });
  }
  // parseJson, not JSON.parse: one rule for every JSON the generator reads, so a numeric
  // theme value keeps the int/float distinction that `str()` and `repr()` render
  // differently. No shipped theme has one today; `_theme_json`'s ACCENT and the
  // AGENT_COLORS validation warning are both one authoring typo away from needing it.
  return parseJson(readText(p));
}

/** `_build_render.substitute`. */
export function substitute(text, theme) {
  return text.replace(TOKEN_RE, (whole, key) => {
    if (!Object.hasOwn(theme, key)) return whole;  // visible for debugging
    const v = theme[key];
    // A token renders as `String(theme[key])`, which is only well-defined for strings —
    // `String(true)` and `String({...})` are not what a Python-minded author expects. Every one of
    // the 148 tokens the source tree actually uses resolves to a string today
    // (AGENT_COLORS is a dict but is never a token), so a non-string here means the
    // source or a theme grew a case nobody has decided the semantics for. Fail loudly
    // rather than emit `[object Object]` into somebody's AGENT.md.
    if (typeof v !== 'string') {
      throw new TypeError(`theme token {{${key}}} is ${typeof v}, not a string — Python's `
        + `str() and JS's String() disagree here; decide the rendering explicitly`);
    }
    return v;
  });
}

/** `_build_render._resolve_catalogs`. */
function resolveCatalogs(text, nativeCatalog, excludeSkills = [], cfg = null) {
  // `true`/`false` still mean "both kinds", for the plain-bundle callers that pass a boolean.
  const nat = nativeCatalog === true ? { skills: true, agents: true } : (nativeCatalog || {});
  return text.replace(CATALOG_BLOCK_RE, (_m, kind, table, pointer) => {
    if (nat[kind]) return pointer;
    // Active kits' rows close the table, before `--exclude-skills` drops rows (R5: exclusion wins).
    const full = withTableRows(table, activeKits(cfg).flatMap(([, m]) => m.catalogue?.[kind] ?? []));
    return kind === 'skills' ? dropExcludedSkillRows(full, excludeSkills) : full;
  });
}

/**
 * `rows` inserted after the last row of the block's first table — inside it, not after the
 * folder-skills list that follows §4's table (a table row there renders as broken markup). A
 * block with no table gets them at its end; no rows returns the block as it was.
 */
function withTableRows(block, rows) {
  if (!rows.length) return block;
  const lines = block.split('\n');
  let i = lines.findIndex((l) => l.startsWith('|'));
  if (i < 0) i = lines.length - 1;
  else while (i < lines.length && lines[i].startsWith('|')) i++;
  lines.splice(i, 0, ...rows);
  return lines.join('\n');
}

/** `loadKits(cfg.src)`, read once per cfg: a render asks for it per CATALOG block. */
const KITS = new WeakMap();
function kitsOf(cfg) {
  let kits = KITS.get(cfg);
  if (!kits) KITS.set(cfg, (kits = loadKits(cfg.src)));
  return kits;
}

/** `[kit, manifest]` for each kit `cfg.kits` names, in its (sorted) order. */
function activeKits(cfg) {
  if (!cfg?.kits?.length) return [];
  const kits = kitsOf(cfg);
  return cfg.kits.map((k) => {
    if (!kits.has(k)) throw new Error(`unknown kit '${k}' (no src/kits/${k}.json)`);
    const m = kits.get(k);
    if (typeof m.rules !== 'string') throw new Error(`src/kits/${k}.json has no 'rules' path`);
    return [k, m];
  });
}

/**
 * The Kits block: each active kit's rules.md, rendered against `theme`. Exported because a
 * carrier re-rendered with prefixed DIR_* tokens (`prefixedAgentText`) must rebuild it too.
 */
export function kitsBody(cfg, theme, lawsPrefix = '') {
  const on = activeKits(cfg).map(([, m]) => `\n${renderFile(cfg, path.join(cfg.src, m.rules), theme,
    'full', lawsPrefix).trim()}\n`).join('');
  // A kit that is OFF but has a plugin to stand in for it leaves a Workflow provider block: the
  // plugin's rank and routing on a host that has it, the missing-provider line on one that has not.
  const off = [...replacements(cfg).keys()].map((k) => {
    const r = kitsOf(cfg).get(k).replacedBy;
    const file = theme.PLUGIN_HOST ? r.provider : r.missing;
    return typeof file === 'string' ? `\n${renderFile(cfg, path.join(cfg.src, file), theme, 'full', lawsPrefix).trim()}\n` : '';
  }).join('');
  return on + off;
}

/**
 * The kits that are off and have `replacedBy`, and what each leaves behind:
 * `Map<kit, Map<skill, plugin skill>>`. Read once per cfg, like the kits themselves.
 */
const REPLACEMENTS = new WeakMap();
function replacements(cfg) {
  let out = REPLACEMENTS.get(cfg);
  if (!out) {
    out = new Map();
    for (const [k, m] of kitsOf(cfg)) {
      if ((cfg.kits ?? []).includes(k) || !m.replacedBy) continue;
      out.set(k, new Map(Object.entries(m.replacedBy.skills)));
    }
    REPLACEMENTS.set(cfg, out);
  }
  return out;
}

/** Markdown links, label and target. */
const MD_LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;

/**
 * The one place a link to a skill of a kit that is OFF is rewritten (spec 3): the label stays, the
 * target becomes the plugin's skill in the host's spelling (`replacedBy.hosts`), or nothing on a
 * host with no plugin. Run on source text before tokens, so `[debug {{SKILL}}](debug.md)` and
 * `({{DIR_SKILLS}}/debug.md)` meet one resolver (`linkTargetOf`). No emitter filters again.
 */
function rewriteOffKitLinks(cfg, theme, rel, text) {
  const off = replacements(cfg);
  if (!off.size) return text;
  return text.replace(MD_LINK_RE, (whole, label, target) => {
    const hit = linkTargetOf(rel, target);
    if (hit?.kind !== 'skills') return whole;
    for (const [kit, map] of off) {
      if (!map.has(hit.name)) continue;
      const tpl = kitsOf(cfg).get(kit).replacedBy.hosts?.[theme.PLUGIN_HOST];
      if (tpl) return `${label} (\`${tpl.replace('{name}', map.get(hit.name))}\`)`;
      // A host with no plugin names no skill that cannot exist: the step in plain words (`replacedBy.plain`).
      return kitsOf(cfg).get(kit).replacedBy.plain?.[hit.name] ?? label;
    }
    return whole;
  });
}

/**
 * The skills catalogue table, minus the rows of `--exclude-skills` — a row naming a skill the
 * install never wrote is a dead link. A folder skill's bullet runs onto indented continuation
 * lines, which go with it. Only the plain bundle reaches this: every host emit replaces the
 * table with the pointer to its own inventory.
 */
function dropExcludedSkillRows(table, excludeSkills) {
  if (!excludeSkills.length) return table;
  const names = excludeSkills.join('|');
  const gone = new RegExp(`\\{\\{DIR_SKILLS\\}\\}/(?:${names})(?:\\.md|/SKILL\\.md)\\)`);
  const out = [];
  let dropping = false;
  for (const line of table.split('\n')) {
    if (dropping && /^[ \t]+\S/.test(line)) continue;
    dropping = /^(?:\||- )/.test(line) && gone.test(line);
    if (!dropping) out.push(line);
  }
  return out.join('\n');
}

/**
 * LEAN blocks — full text or the hand-written condensation, by footprint. Laws, ontology,
 * doctrine rules: every tier of the constitution authors its own lean form, and this is the
 * one function that chooses between the halves.
 */
function resolveLean(text, footprint) {
  return text.replace(LEAN_BLOCK_RE, (_m, full, lean) => (footprint === 'lean' ? lean : full));
}

/**
 * `re.split(r"(?m)^(?=### )", text)`.
 *
 * Hand-rolled rather than `String.split` with a lookahead: splitting on a zero-width
 * match is a corner both engines implement, and the leading '' produced when the
 * text starts with a heading is load-bearing (it becomes `blocks[0]`, the preamble).
 */
export function splitAtLawHeadings(text) {
  const out = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if ((i === 0 || text[i - 1] === '\n') && text.startsWith('### ', i)) {
      out.push(text.slice(start, i));
      start = i;
    }
  }
  out.push(text.slice(start));
  return out;
}

/**
 * The one pointer at lean, closing §2 for both tiers: the laws' and the rules' lean text is
 * authored in LEAN blocks, and this names where the complete text of each lives. It was two notes,
 * one under each section, saying the same thing (owner decision D2, 2026-11-11).
 */
export function briefPointer(theme, lawsPrefix = '', anyPack = true) {
  const law = theme.LAW ?? 'Law';
  const doctrine = theme.DOCTRINE ?? 'Doctrine';
  const lawsDir = theme.DIR_LAWS ?? 'laws';
  const dir = theme.DIR_DOCTRINES ?? 'doctrines';
  // With no pack active only the laws are above; the packs' folder is still named, as it ships.
  const above = anyPack ? `${law} and ${doctrine}` : law;
  return `> Each ${above} above is given in brief — the rule, not its reasoning. `
    + `The complete text is in \`${lawsPrefix}${lawsDir}/universal.md\` (binding) and in `
    + `\`${lawsPrefix}${dir}/\` (every pack, active or not). Read the matching file whenever a rule's application `
    + `is unclear; read \`${lawsPrefix}${lawsDir}/universal.md\` before any act touching secrets, `
    + 'deletion, git history, scope, or untrusted content.';
}

/**
 * LEAN DROPS THE VOICE'S HALF of each rule title and the italic epigraph under each § heading
 * (owner decision D2, 2026-11-11). A theme spells a title `Arcana Sigillata · Sealed Secrets`;
 * lean renders the principle alone, the name every citation already renders (`*Sealed
 * Secrets*`), so one rule reads the same at its heading and where it is cited. Done here, on the
 * unsubstituted tokens, so all fourteen voices follow without a theme edit. Keyed on the PER-FILE
 * footprint: the on-disk `laws/`, `ontology/` and `doctrines/` render full even in a lean install,
 * keep the voice, and are what `js/inspect/inventory.mjs` and the console parse.
 */
const TITLE_TOKEN_RE = /\{\{((?:LEX|DOC)_[A-Z0-9_]+)\}\}/g;
const EPIGRAPH_LINE_RE = /^\*\{\{EPI_[A-Z_]+\}\}\*\n\n/gm;
function leanVoice(text, src) {
  text = text.replace(EPIGRAPH_LINE_RE, '');
  if (!text.includes('{{LEX_') && !text.includes('{{DOC_')) return text;
  const names = new Map(ruleCanon(src).rules.map((r) => [titleKey(r.kind, r.id), r.name]));
  return text.replace(TITLE_TOKEN_RE, (whole, key) => names.get(key) ?? whole);
}

/**
 * WHAT THE SOURCE TREE YIELDS, SHARED UNTIL IT CHANGES. One emit renders the same partials over
 * and over — the self-improvement footer is included by ~50 specs — and `doctor --all` repeats
 * that across 84 emits, each with its own `makeCfg()`, so a cache per `cfg` object still read,
 * stripped and resolved everything 84 times. A cache per process is no answer either: the web
 * daemon renders in-process for days, and each request must see today's source.
 *
 * So a generation lives as long as the tree's stamp. The stamp covers the WHOLE tree, never the
 * one file being read, because a resolved text depends on other files: rename a law and every
 * file citing it renders differently with its own mtime untouched. Paths are in it, so an added
 * or deleted file moves it, and so is `cfg.root`, which `sourceFingerprint` hashes against.
 *
 * Stamped once per `cfg`: the source cannot change under one operation, and a stat walk is what
 * each operation now pays instead of the reads. The stamp is taken BEFORE anything is read, so
 * an edit landing mid-operation costs a repeat read next time, never an old text kept.
 *
 * A tree written in the last `SETTLE_MS` is never shared, the way git distrusts a racy index
 * entry: a second edit of the same size inside one timestamp tick would leave the stamp as it was,
 * and a tick is 2 s on FAT. A shared stamp is therefore always older than any later edit's.
 * `newest` (the tree's newest mtime) rides on the generation for a memo keyed on `stamp` that
 * keeps the same rule (`installProfile`'s, `js/build/profile.mjs`): an equal stamp means equal
 * mtimes, so a shared generation's `newest` is the tree's.
 */
const GENERATIONS = new Map();     // cfg.src -> the latest generation: one per tree, never a history
const GENERATION_OF = new WeakMap();
export function sourceGeneration(cfg) {
  let generation = GENERATION_OF.get(cfg);
  if (generation) return generation;
  const { stamp, newest } = sourceStamp(cfg);
  generation = GENERATIONS.get(cfg.src);
  if (generation?.stamp !== stamp) {
    generation = { stamp, newest, texts: new Map() };
    if (Date.now() - newest > SETTLE_MS) GENERATIONS.set(cfg.src, generation);
  }
  GENERATION_OF.set(cfg, generation);
  return generation;
}

function sourceStamp(cfg) {
  const lines = [cfg.root];
  let newest = 0;
  for (const root of [cfg.src, cfg.themes, cfg.pluginSrc, cfg.workflowSrc]) {
    if (!isDir(root)) continue;
    for (const p of sortedSourceFiles(root)) {
      // A file deleted since the walk listed it is simply not in the tree any more.
      const st = statSync(p, { throwIfNoEntry: false });
      if (!st) continue;
      const { size, mtimeMs, ctimeMs } = st;
      newest = Math.max(newest, mtimeMs);
      lines.push(`${p}\0${size}\0${mtimeMs}\0${ctimeMs}`);
    }
  }
  return { stamp: lines.join('\n'), newest };
}

/** Only files under `cfg.src` — the one tree nothing in a render writes to. */
function readSource(cfg, p) {
  const src = cfg && cfg.src ? normcase(path.resolve(cfg.src)) + path.sep : null;
  if (!src || !normcase(p).startsWith(src)) return readText(p);
  const seen = sourceGeneration(cfg).texts;
  let text = seen.get(p);
  // Rule ids and credits resolve here, once per file, so every stage after sees the addressed form.
  if (text === undefined) seen.set(p, (text = resolveCredits(resolveRuleIds(readText(p), cfg.src), cfg.src)));
  return text;
}

/** A skill spec's id, `skills/<id>.md` (a `_` file is a partial, not a skill), else null. */
function skillIdOf(file) {
  const stem = path.basename(file, '.md');
  return path.basename(path.dirname(file)) === 'skills' && file.endsWith('.md') && !stem.startsWith('_') ? stem : null;
}

/**
 * `_build_render.render_file`.
 *
 * @param {any} cfg
 * @param {string} filePath
 * @param {any} theme
 * @param {string} [footprint]
 * @param {string} [lawsPrefix]
 * @param {Set<string>} [visiting]
 * @param {boolean | { skills?: boolean, agents?: boolean }} [nativeCatalog]
 */
export function renderFile(cfg, filePath, theme, footprint = 'full', lawsPrefix = '',
                           visiting = new Set(), nativeCatalog = false) {
  const here = path.resolve(filePath);
  let text = readSource(cfg, here);
  if (replacements(cfg).size && normcase(here).startsWith(normcase(path.resolve(cfg.src)) + path.sep)) {
    text = rewriteOffKitLinks(cfg, theme, path.relative(cfg.src, here).split(path.sep).join('/'), text);
  }

  text = text.replace(INCLUDE_RE, (_whole, rel) => {
    const target = path.resolve(cfg.src, rel);
    if (!existsSync(target)) return `<!-- MISSING INCLUDE: ${rel} -->`;
    if (normcase(target) === normcase(here) || visiting.has(normcase(target))) {
      return `<!-- CIRCULAR INCLUDE: ${rel} -->`;
    }
    return renderFile(cfg, target, theme, footprint, lawsPrefix,
                      new Set(visiting).add(normcase(here)), nativeCatalog)
      .replace(/\n+$/, '');                              // `.rstrip("\n")`
  });

  // A skill's own id, for the notes path and the feedback tag its self-improvement include names
  // (src/skills/_self-improvement.md): literal, so the model never guesses it from an alias it
  // was run under. On the top-level file only, once the includes are flattened into it; any
  // other file (the include itself, the template) keeps the `<name>` placeholder.
  if (!visiting.size) text = text.replaceAll('{{SKILL_NAME}}', skillIdOf(here) ?? '<name>');
  text = resolveHostBlocks(text, theme.RENDER_HOST);
  text = resolveCatalogs(text, nativeCatalog, cfg.excludeSkills ?? [], cfg);
  text = resolveLean(text, footprint);
  if (footprint === 'lean') text = leanVoice(text, cfg.src);
  text = substitute(text, theme);
  // D3 lives HERE, not in `renderAll`: every root file is rendered by this function, and the
  // Claude/Bob emitters re-render the template with prefixed DIR_* tokens (`prefixedAgentText`)
  // without going through `renderAll`'s items. Top-level template only; an include is flattened
  // into it first.
  if (!visiting.size && normcase(here) === normcase(path.resolve(cfg.src, 'AGENT.md.tmpl'))) {
    text = dropCarrierCitations(cfg, text);
  }
  return text;
}

/** `_build_render._posture_body` / `_mode_body` — one helper, both registers. */
function registerBody(cfg, theme, dir, selected, fallback) {
  for (const name of [selected, fallback]) {
    const p = path.join(cfg.src, dir, `${name}.md`);
    if (existsSync(p) && statSync(p).isFile()) {
      return substitute(resolveRuleIds(readText(p), cfg.src), theme).trim();
    }
  }
  return '';
}

/**
 * The selected mode's body. Exported because it names `{{DIR_NOTEBOOK}}` paths: the root file's
 * re-render with prefixed DIR_* tokens (`prefixedAgentText`, js/build/emit-claude.mjs) rebuilds
 * it as it rebuilds KITS_BODY, or the Foreman ledger points at `notebook/` beside `.claude/`.
 */
export function modeBody(cfg, theme) {
  return registerBody(cfg, theme, 'modes', cfg.mode ?? 'direct', 'direct');
}

/**
 * The doctrine packs this build actually renders, in `PACK_ORDER` — and the two gates
 * that stand between `cfg.doctrines` and a silently wrong AGENT.md.
 *
 * GATE 1 (stray pack): a `.md` under `src/doctrines/` that `PACK_ORDER` does not name is a
 * refusal, not a skip. Discovery sorts alphabetically and `PACK_ORDER` does not, so the two
 * cannot be the same list; without this gate a fifth pack file would render into no install
 * and no test would say so.
 *
 * GATE 2 (missing file): a pack named in `cfg.doctrines` with no file is a refusal too. The
 * CLI validates `--doctrines` against discovery, but `makeCfg({doctrines})` is a public
 * entry point and an emit that quietly dropped a pack the user asked for is exactly the
 * failure the `Active packs:` marker would then attest to.
 *
 * Both throw with `exitCode`, the marker `bin/build-driver.mjs`'s `main` turns into a status.
 */
function activeDoctrines(cfg) {
  const dir = path.join(cfg.src, 'doctrines');
  const onDisk = existsSync(dir)
    ? readdirSync(dir)
      .filter((f) => f.endsWith('.md') && path.basename(f, '.md').toLowerCase() !== 'readme')
      .map((f) => path.basename(f, '.md'))
    : [];
  const stray = onDisk.filter((n) => !PACK_ORDER.includes(n));
  if (stray.length) {
    throw Object.assign(new Error(`doctrine pack file(s) ${stray.join(', ')} exist under src/doctrines/ `
      + 'but are missing from PACK_ORDER (js/build/source.mjs) — add them there, or they render '
      + 'into no install at all'), { exitCode: 1 });
  }
  const wanted = cfg.doctrines ?? PACK_ORDER;
  for (const name of wanted) {
    if (!onDisk.includes(name)) {
      throw Object.assign(new Error(`doctrine pack '${name}' is selected but src/doctrines/${name}.md `
        + `does not exist (packs on disk: ${onDisk.join(', ') || 'none'})`), { exitCode: 1 });
    }
  }
  // ⚠ A PACK WHOSE EVERY RULE IS EXCLUDED IS NOT A PACK, it is a heading over nothing. The
  // console only ever offers per-RULE switches, so "turn this whole pack off" arrives here as
  // seven exclusions rather than as a missing pack name — and rendering `**Observance** — how
  // a task is run.` with no rules under it would be the one shape the reader cannot
  // interpret. Dropped here rather than in `doctrinesBody` so `DOCTRINES_LIST` — the
  // `Active packs:` marker a later reader parses back — agrees with what was rendered.
  const excluded = new Set(cfg.excludeRules ?? []);
  const { rules } = ruleCanon(cfg.src);
  const survives = (pack) => rules.some((r) => r.pack === pack && !excluded.has(`${pack}.${r.n}`));
  return PACK_ORDER.filter((p) => wanted.includes(p)).filter(survives);
}

/**
 * `{{DOCTRINES_BODY}}` — the active packs concatenated, the multi-select answer to
 * `registerBody`'s single-select one.
 *
 * `registerBody` reads ONE file because a posture and a mode are scalars; a doctrine set is
 * 0-4 files, so this loops instead of wrapping it. Under `lean` each rule ships the authored
 * `LEAN:else` half of its block — `resolveLean`, the same picker the invariants go through,
 * the first-sentence cut gone — and the whole section, not each pack, closes with one pointer
 * at the full catalogue, which ships in every bundle whether or not a pack is active.
 */
/** `### {{DOCTRINE}} <pack> <n> —` in the UNRENDERED source, which is where the address is. */
const SRC_RULE_HEADING_RE = /^### \{\{DOCTRINE\}\} ([a-z]+) (\d+)\b/;

/**
 * Drop the individual rules an install excluded, leaving the pack's lead line and the rest.
 *
 * ⚠ FILTERED BEFORE SUBSTITUTION, ON THE SOURCE. The rendered heading spells the tier noun in
 * the theme's own voice — `Doctrina process 7` on imperial, `Custom process 7` on pirate — so
 * matching after substitution means matching fourteen spellings, and a theme whose noun
 * happened not to match would silently exclude nothing at all. The source spelling is one
 * literal and is the same in every voice.
 *
 * The pack's lead line (`**{{PACK_CRAFT}}** — how code is written.`) sits before the first
 * heading and always survives: `splitAtLawHeadings` returns it as the leading chunk, and a
 * pack whose every rule is excluded is not rendered at all — `activeDoctrines` drops it from
 * the selection, so a header with nothing under it cannot occur.
 */
function dropExcludedRules(text, pack, excluded) {
  if (!excluded.size) return text;
  return splitAtLawHeadings(text)
    .filter((block) => {
      const m = SRC_RULE_HEADING_RE.exec(block);
      return !m || !excluded.has(`${m[1]}.${Number(m[2])}`);
    })
    .join('');
}

/**
 * A parenthetical made of rule citations only — `(*A*)`, `(*A*, *B*)` — with the blanks before
 * it: spaces, and at most one line break, so a citation wrapped onto its own line leaves no
 * orphaned punctuation at the start of the next. Between items, any blanks, line breaks
 * included: a source wraps a long list after a comma (Bound the Loop's lean half), and a
 * separator narrower than the doctor's `citationGroupProblems` (`[,\s]`) left that group whole,
 * still citing the excluded rule. A name itself never wraps: it renders from a spaceless token.
 */
const CITE_GROUP_RE = /([ \t]*(?:\r?\n[ \t]*)?)\((\*[^*()\n]+\*(?:,\s*\*[^*()\n]+\*)*)\)/g;

/**
 * Remove the citations of excluded rules from rendered carrier text (owner decision D3,
 * 2026-11-11: an excluded rule is OFF, so the text read every turn stops invoking it).
 *
 * ⚠ AFTER SUBSTITUTION, ON THE RENDERED TEXT, the opposite of `dropExcludedRules` and for the
 * opposite reason: a citation renders as the rule's English principle in italics, identical in
 * every voice (`resolveRuleIds`), so here the rendered form is the one literal, and a cited
 * rule's include chain (template, mode, posture, packs) is already flat.
 *
 * Only a group whose every item is a rule name is touched. The doctor holds every carrier
 * source to that shape (`citationGroupProblems`), so each removal leaves a sentence that still
 * reads. A prose mention ("Where *X* refuses …") and a group with any other italic stay: the
 * first binds nothing, the second may be plain emphasis. `offNames` empty is the identity, which
 * keeps a build with no exclusion byte-identical.
 * @param {string} text
 * @param {Set<string>} offNames principle names of the excluded rules
 * @param {Set<string>} allNames principle names of every rule in the canon
 */
export function dropExcludedCitations(text, offNames, allNames) {
  if (!offNames.size) return text;
  return text.replace(CITE_GROUP_RE, (whole, lead, inner) => {
    const names = inner.match(/\*[^*]+\*/g).map((s) => s.slice(1, -1));
    if (!names.every((n) => allNames.has(n))) return whole;
    const kept = names.filter((n) => !offNames.has(n));
    if (kept.length === names.length) return whole;
    return kept.length ? `${lead}(${kept.map((n) => `*${n}*`).join(', ')})` : '';
  });
}

/**
 * `dropExcludedCitations` with this build's names: the excluded doctrine rules of
 * `cfg.excludeRules`. The bundle's other files — the complete packs on disk included — never
 * pass through here, so they keep every citation.
 * @param {any} cfg
 * @param {string} text
 */
function dropCarrierCitations(cfg, text) {
  const offRules = new Set(cfg.excludeRules ?? []);
  if (!offRules.size) return text;
  const canonRules = ruleCanon(cfg.src).rules;
  const offNames = new Set(canonRules.filter((r) => r.kind === 'DOCTRINE' && offRules.has(`${r.pack}.${r.n}`))
    .map((r) => r.name));
  return dropExcludedCitations(text, offNames, new Set(canonRules.map((r) => r.name)));
}

function doctrinesBody(cfg, theme, active, footprint, lawsPrefix) {
  // At lean the section still carries the one pointer with no pack active: it names the laws too.
  if (!active.length) return footprint === 'lean' ? briefPointer(theme, lawsPrefix, false) : '';
  const excluded = new Set(cfg.excludeRules ?? []);
  const parts = active.map((name) => {
    const raw = dropExcludedRules(readPackText(path.join(cfg.src, 'doctrines', `${name}.md`)),
      name, excluded);
    // The same picker `renderFile` runs over every other file: the authored half first, the
    // voice second. THE ORDER IS LOAD-BEARING — `resolveLean` reads HTML markers, and
    // substituting first would hand it prose in fourteen voices. The first-sentence cut is gone;
    // a rule's lean text is written in `src/doctrines/<pack>.md`, not measured out of its prose.
    const text = resolveLean(raw, footprint);
    return substitute(footprint === 'lean' ? leanVoice(text, cfg.src) : text, theme).trim();
  });
  if (footprint === 'lean') parts.push(briefPointer(theme, lawsPrefix));
  return parts.join('\n\n');
}

/**
 * `_build_render.effective_theme`.
 *
 * `cfg.structure` overrides the constant below when the driver supplies one, and it
 * always does. STRUCTURE is a module-level constant that tests once MUTATED to
 * simulate a themed DIR_* rename (`SrcDirRenameOrphanTests`); in-process that reaches
 * every reader because the splice shares one dict object, and across a process boundary
 * it reaches nothing at all unless it travels. The constant stays as the default for the
 * parity harnesses, which drive this module directly.
 */
export function effectiveTheme(cfg, themeName, {
  footprint = 'full', lawsPrefix = '', sharedRoot = null, pluginHost = '', host = '', storePrefix = '',
} = {}) {
  const theme = { ...loadTheme(cfg, themeName), ...(cfg.structure ?? STRUCTURE) };
  // The host whose plugin stands in for a kit that is off (`replacedBy.hosts`): '' on a host with
  // none (Bob, OpenClaude, the plain bundle). PLUGIN_PREFIX is how that host spells a plugin skill.
  theme.PLUGIN_HOST = pluginHost;
  // The host a HOST block is kept for ('' = the plain bundle: every block stays).
  theme.RENDER_HOST = host;
  theme.PROVIDER_HEADING = WORKFLOW_PROVIDER_HEADING;
  theme.PLUGIN_PREFIX = pluginHost === 'claude' ? 'superpowers:' : '';
  // Neither notes path takes `lawsPrefix`: the machine one is the tier's, and the project one is
  // the project root's `notebook/` on every host. Prefixing it once sent OpenClaude's skills to
  // `notebook/` while its hook wrote `.openclaude/notebook/` (T10).
  Object.assign(theme, pathTokens(theme, sharedRoot, storePrefix));
  // Empty without a tier, so a project emit and a default build stay byte-identical (the
  // `EXCLUDED_SKILLS_LINE` contract). Each rides the end of a template line, so its value carries
  // the blank line. C1 lives in this text: the readers only concatenate, shared first.
  // The persona paragraph (B3): only the plain bundle (`host` '') may land in a tool without
  // sub-agents. Every host Geneseed emits for dispatches real ones, so there it is dead text paid
  // on every session. Rides the end of the intro line, so its value carries the blank line.
  theme.TOOL_AGNOSTIC = host ? '' : footprint === 'lean'
    ? `\n\nTool-agnostic: where the host has no sub-agents, each ${theme.AGENT} below is a\n`
      + '*persona* the single agent adopts for that slice of work.'
    : '\n\nIt is tool-agnostic: it works with any assistant that reads a root instructions\n'
      + 'file. This entrypoint is named `AGENT.md`; a tool that only auto-loads `AGENTS.md`\n'
      + 'or `CLAUDE.md` just needs to be pointed here — rename or symlink this file to that\n'
      + "name, or reference it from the tool's config. Where a tool supports sub-agents,\n"
      + `the ${theme.AGENTS} below are dispatched as real sub-agents; where it does not, treat\n`
      + 'each as a *persona* the single agent adopts for that slice of work.';
  theme.RULE_LAYERS_LINE = sharedRoot ? '\n\n`user-rules.md` has layers: the shared file above, '
    + `this host's file, then a project's. Where they disagree the later layer wins, so project `
    + `over host over shared, and all three stay under the ${theme.LAWS}.` : '';
  theme.SHARED_STORE_NOTE = sharedRoot ? `\n\n> **On this install the store is shared.** New facts `
    + `go to \`${sharedRoot}/memory/\`, which every host on this machine reads. This directory `
    + 'holds this convention, and any fact\n> that landed here waits for the next emit to move it.'
    : '';
  theme.POSTURE_BODY = registerBody(cfg, theme, 'postures', cfg.posture ?? 'peer', 'peer');
  // The loop skill's default trust preset (`--trust`), raw for `--preset` and capitalised for
  // the `Default trust preset: **<Label>**` line `trustOfDir` reads back off an install.
  theme.TRUST = cfg.trust ?? DEFAULT_PRESET;
  // The carrier's own copy, for an install with no loop skill (the factories kit is off): written only
  // off the default, whatever the mode, so a rebuild or a mode switch cannot drop it.
  theme.TRUST_LINE = theme.TRUST === DEFAULT_PRESET ? '' : `\nTrust preset: ${theme.TRUST}\n`;
  theme.TRUST_LABEL = theme.TRUST[0].toUpperCase() + theme.TRUST.slice(1);
  // Direct mode scores a change the way a loop does. The weights and the preset's two ceilings
  // are read off `score.mjs`, never typed into the mode's text, so the prompt and the engine
  // cannot disagree. Set before MODE_BODY, which substitutes them.
  theme.RISK_WEIGHTS = Object.entries(WEIGHTS).map(([k, v]) => `${k} ${v}`).join(', ');
  const [silent, soft] = PRESETS[theme.TRUST] ?? PRESETS[DEFAULT_PRESET];
  theme.TRUST_CEILINGS = `silent up to ${silent}, soft up to ${soft}, blocking above`;
  theme.MODE_BODY = modeBody(cfg, theme);
  // The doctrines pair is threaded, not read off `cfg`: `footprint` is a per-RENDER value
  // (`renderAll`'s option, and the same cfg renders both ways in one process), so parking it
  // on cfg would make the terse/full choice sticky across calls. An options object rather
  // than two positional params keeps the existing two-arg call sites — every test, and
  // `renderAll` — compiling unchanged, and defaults to the full text if a caller forgets.
  const active = activeDoctrines(cfg);
  // Consent Before Push under strict consent (`--strict-consent`): one sentence after the rule, at
  // both footprints. Set before the doctrine body, which substitutes it.
  theme.STRICT_CONSENT = cfg.ownBranchPass === false ? ' This install runs strict consent: every\n'
    + 'commit and push, your own branch included, needs the user\'s explicit acceptance.' : '';
  theme.DOCTRINES_BODY = doctrinesBody(cfg, theme, active, footprint, lawsPrefix);
  theme.DOCTRINES_LIST = active.length ? active.join(', ') : 'none';
  // ⚠ EMITTED ONLY WHEN SOMETHING IS EXCLUDED, and that is not cosmetic. An unconditional
  // second marker line would put a new line into EVERY carrier — 261 golden cells, both
  // footprints, every emit mode — to say "nothing was excluded", which is what the line's
  // absence already says. Keeping the default build byte-identical is what lets this ship
  // without re-blessing anything, and it is why `excludedRulesOfDir` reads a MISSING line as
  // `[]` rather than as unknown: absence is a real answer here, unlike the pack list.
  //
  // Rendered `process 7`, not `process.7`: the dotted form is the console's address, the
  // spaced form is how every citation in the corpus already spells a rule, and this line is
  // read by people first and by `excludedRulesOfDir` second.
  const dropped = [...(cfg.excludeRules ?? [])].sort();
  theme.EXCLUDED_RULES_LINE = dropped.length
    ? `\nExcluded rules: ${dropped.map((id) => id.replace('.', ' ')).join(', ')}`
    : '';
  // The skills twin, under the same contract: written only when something is excluded, so a
  // default build stays byte-identical, and read back by `excludedSkillsOfDir`.
  const skipped = [...(cfg.excludeSkills ?? [])].sort();
  // It fills a template line of its own, so its value carries the blank line around it.
  theme.EXCLUDED_SKILLS_LINE = skipped.length ? `\nExcluded skills: ${skipped.join(', ')}\n` : '';
  // Kits, under the same contract: both empty with no kit, so a default build stays
  // byte-identical. The marker has the skills line's shape so one parser reads both; the block is
  // each active kit's rules.md, plain text (no rule ids, no LEAN halves), the same at either footprint.
  const kits = activeKits(cfg);
  theme.KITS_LINE = kits.length ? `\nActive kits: ${kits.map(([k]) => k).join(', ')}\n` : '';
  theme.KITS_BODY = kitsBody(cfg, theme, lawsPrefix);
  // The shared-tier marker, under the same contract (`sharedTierOfDir` reads it): written only when
  // `on`, so a default build stays byte-identical. Not `GATE_SWITCHES`, which holds `--no-*` disarms.
  theme.SHARED_TIER_LINE = cfg.sharedTier ? `\n${SHARED_TIER_LINE}\n` : '';
  // `--context-window`, under the same contract (`contextWindowOfDir` reads it): a line only off the default.
  theme.CONTEXT_WINDOW_LINE = cfg.contextWindow && cfg.contextWindow !== DEFAULT_CONTEXT_WINDOW
    ? `\n${CONTEXT_WINDOW_MARKER}: ${cfg.contextWindow}\n` : '';
  // The same choice's smart zone (`SMART_ZONES` says why it is not a fraction of the window).
  theme.SMART_ZONE = SMART_ZONES[cfg.contextWindow] ?? SMART_ZONES[DEFAULT_CONTEXT_WINDOW];
  // `--tiers`, under the same contract (`tiersOfDir` reads it): a line only off the default.
  theme.TIERS_LINE = cfg.tiers && cfg.tiers !== DEFAULT_TIERS ? `\n${TIERS_MARKER}: ${cfg.tiers}\n` : '';
  // `--learn`, under the same contract (`learnOfDir` reads it): a line only off the default (`light`).
  theme.LEARN_LINE = cfg.learn && cfg.learn !== DEFAULT_LEARN ? `\n${LEARN_MARKER}: ${cfg.learn}\n` : '';
  // The gate switches (`GATE_SWITCHES`: Laws I, III, IV), under the same contract: a line is
  // written only when its gate is OFF, so a default build stays byte-identical and a missing
  // line reads back as armed (`gatesOfDir`). The OpenCode plugins read these lines at load, so
  // their wording is a parsed contract.
  theme.GATE_LINES = GATE_SWITCHES.filter((g) => cfg[g.key] === false)
    .map((g) => `\n${g.marker}: off`).join('');
  // The carrier's ownership proposal (ruling D6): an install built `--no-ownership-gate` has
  // chosen silence, so it renders no proposal at all — the hook alone standing down left the
  // model still proposing the setup from this prose. Outside any LEAN block: both footprints.
  // Paid on every session, so the three answers are named and the skill carries the how.
  theme.OWNERSHIP_PROPOSAL = cfg.ownershipGate === false ? '' : ' With no section at all, propose it '
    + 'once before the first\nwrite, shell writes included: set it up now, skip this session, or '
    + 'skip in this repo until\nasked (ownership skill). A context line `Ownership: setup declined '
    + '…` means propose nothing:\nrepeat it once, verbatim, in your first reply, after the '
    + 'readiness line. In read-only work,\nsuggest `/document-project` once at most.';
  return theme;
}

/** `_build_render.themed_rel` — rename the top-level folder of an output path per theme. */
export function themedRel(rel, theme) {
  const parts = rel.split(path.sep);
  if (parts.length && Object.hasOwn(SRC_DIR_TOKENS, parts[0])) {
    parts[0] = theme[SRC_DIR_TOKENS[parts[0]]] ?? parts[0];
  }
  return parts.join(path.sep);
}

/**
 * `_build_render.dest_rel` — AGENT.md.tmpl -> AGENT.md; gitignore -> .gitignore;
 * everything else keeps its name.
 *
 * WHY THE IGNORE FILES ARE STORED WITHOUT THE DOT — in short: `src/memory/.gitignore` and `src/notebook/.gitignore` are
 * product content, and under their real names `npm install` renamed them to `.npmignore`
 * on extraction (so an npm-installed Geneseed emitted bundles with NO `.gitignore` and
 * leaked the user's agent memory into their repo) while `npm pack` read the notebook's
 * `*` as a live ignore rule and dropped its sibling README. A file named `gitignore` is
 * invisible to all three; the dot goes back on here. Emitted bytes unchanged.
 */
export function destRel(rel) {
  // path.join normalises the '.' that dirname returns for a bare filename, so a
  // top-level AGENT.md.tmpl comes back as 'AGENT.md', not './AGENT.md'.
  const name = path.basename(rel);
  if (name === 'AGENT.md.tmpl') return path.join(path.dirname(rel), 'AGENT.md');
  if (name === 'gitignore') return path.join(path.dirname(rel), '.gitignore');
  return rel;
}

/**
 * `_build_render.render_all`.
 *
 * Returns `{ theme, items }` where each item is `{ rel, text, src }` — `rel` is the
 * themed POSIX output path, `text` is the rendered text or `null` for a binary that the
 * caller copies from `src`. A credited skill's licence copy also carries `licenceOf` (the
 * skill's stem), since its `src` is not under that skill. Each entry is an object with named fields.
 * @param {any} cfg
 * @param {string} themeName
 * `sharedRoot` is the tier's root on a global emit (`sharedRootFor`): see `pathTokens`.
 * `storePrefix` is the store's folder from the project root (see `pathTokens`), '' by default.
 * @param {{ footprint?: string, lawsPrefix?: string, sharedRoot?: string | null, pluginHost?: string, host?: string, storePrefix?: string, nativeCatalog?: boolean | { skills?: boolean, agents?: boolean } }} [opts]
 */
export function renderAll(cfg, themeName, {
  footprint = 'full', lawsPrefix = '', nativeCatalog = false, sharedRoot = null, pluginHost = '', host = '',
  storePrefix = '',
} = {}) {
  const theme = effectiveTheme(cfg, themeName, { footprint, lawsPrefix, sharedRoot, pluginHost, host, storePrefix });
  const items = [];
  const skipped = new Set(cfg.excludeSkills ?? []);
  // Members of every kit `--kits` did not name: kit logic, not `excludeSkills`, so no marker.
  const off = kitMembers(new Map([...kitsOf(cfg)].filter(([k]) => !(cfg.kits ?? []).includes(k))));
  const licences = new Map();   // `<stem>/LICENSE-<key>.txt` -> the upstream's licence file
  for (const file of sortedSourceFiles(cfg.src)) {
    const rel = path.relative(cfg.src, file);
    // `--exclude-skills`: the one filter every host's emit and the plain bundle read through.
    const sp = rel.split(path.sep);
    if (sp[0] === 'skills' && sp.length >= 2 && skipped.has(sp[1].replace(/\.md$/, ''))) continue;
    if (NOT_BUNDLED.has(sp[0])) continue;
    if (sp.length >= 2 && Object.hasOwn(off, sp[0]) && off[sp[0]].has(sp[1].replace(/\.md$/, ''))) continue;
    const outRel = destRel(themedRel(rel, theme)).split(path.sep).join('/');  // as_posix()
    // The on-disk `laws/`, `ontology/` and `doctrines/` are the "complete text" the lean
    // pointer under the Doctrines section promises. They render at full whatever the
    // footprint; only what AGENT.md INLINES leans. `doctrines/` joined them when its rules got
    // authored LEAN blocks: before that a pack file carried no markers and shipped whole by
    // accident, which is a different thing from shipping whole by contract.
    // Keyed on the SOURCE rel, not the themed one, so a DIR_* rename cannot un-exempt them.
    const fp = /^(?:laws|ontology|doctrines)[\\/]/.test(rel) ? 'full' : footprint;
    let text = TEXT_SUFFIXES.has(suffixOf(path.basename(file)))
      ? renderFile(cfg, file, theme, fp, lawsPrefix, new Set(), nativeCatalog) : null;
    // A vendored skill's listed description is our catalogue line, on every host and in the
    // bundle; here, once, so no writer applies it twice.
    if (text !== null && sp[0] === 'skills' && sp.length === 3 && sp[2] === 'SKILL.md'
        && VENDORED_SKILL_DIRS.has(sp[1])) text = vendoredWithCatalogueLine(text, sp[1], cfg.src);
    // An agent's tier line is read here and stripped, so no host's output carries it
    // (`splitTier`); the emit reads the tier off the item.
    // The effort line likewise (`splitEffort`); an agent item carries `effort`, null when unmarked.
    let tier;
    let effort = null;
    if (text !== null && sp[0] === 'agents' && sp.length === 2 && sp[1].endsWith('.md')) {
      ({ text, effort } = splitEffort(text));
      ({ text, tier } = splitTier(text));
    }
    items.push(tier === undefined ? { rel: outRel, text, src: file } : { rel: outRel, text, src: file, tier, effort });
    // A credited skill ships its upstream's licence beside it, one copy per (skill, key). The
    // token is gone from `text`, so the raw source is scanned; an unknown key or a null
    // licenseFile yields no copy. A vendored folder's VENDOR.md carries a credit too, but the
    // folder already ships its upstream's LICENSE verbatim, so it gets no second copy.
    const stem = sp[0] === 'skills' && sp.length >= 2 ? sp[1].replace(/\.md$/, '') : null;
    if (stem && !VENDORED_SKILL_DIRS.has(stem) && text !== null) {
      for (const [, key] of readText(file).matchAll(CREDIT_RE)) {
        const lic = upstreamOf(key, cfg.src)?.licenseFile;
        if (lic) licences.set(`${stem}/LICENSE-${key}.txt`, path.join(cfg.src, lic));
      }
    }
  }
  // Copied, not rendered (`text: null`): the licence ships byte for byte. `licenceOf` names the
  // skill, because the copy's `src` is the upstream's file, not a path under that skill.
  for (const [name, lic] of [...licences].sort(([a], [b]) => comparePaths(a, b))) {
    items.push({ rel: destRel(themedRel(path.join('skills', name), theme)).split(path.sep).join('/'),
      text: null, src: lic, licenceOf: name.split('/')[0] });
  }
  return { theme, items };
}
