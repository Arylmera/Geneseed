/**
 * The checkout this code is running FROM — `_build_core`'s ROOT and the paths under it,
 * plus the `cfg` every render needs.
 *
 * The inverse of `js/hosts/hosts.mjs`. That module answers "where does the output go"; this one
 * answers "where is the source". Both were `bin/build-driver.mjs`'s, and both leave it for the
 * same arithmetic reason: `bin/geneseed-cli.mjs` needs them too, and the value that decides
 * which tree gets rendered is the last thing that should exist twice.
 *
 * WHY A NON-EMITTING VERB NEEDS A cfg AT ALL. `harness status` counts agents, skills and
 * laws, and it counts them by RENDERING — `_status_data` -> `_tui_inventory(theme)` ->
 * `build.render_all(theme)`. So the CLI has to build the same `cfg` the driver builds, and
 * until this move only the driver could.
 *
 * THE ABSENT KEY IS STILL ABSENT, and the reason is bin/build-driver.mjs's, unchanged:
 * `_build_core.js_cfg()` always sent `structure` and `capabilityLinkRe` because the Python
 * originals were module-level names TESTS MUTATE (`_OWNED` membership asked one level out).
 * A Node process has no Python module to mutate, so it sends no `structure`, and
 * `js/build/render.mjs`'s `cfg.structure ?? STRUCTURE` takes its right-hand branch.
 * `capabilityLinkRe`'s equivalent override in `stripCapabilityLinks` had no producer either
 * and was deleted outright in the over-engineering cleanup, `cfg` param and all.
 *
 * The move is safe for the reason P5c's was: `tests/golden.mjs` drives `bin/build-driver.mjs`
 * over every emit configuration and requires each to render, and every one of them builds a
 * cfg from these paths. A depth error or a renamed key fails every cell, not zero.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_PRESET } from '../core/score.mjs';
import { blankCodeSpans } from '../lib/text.mjs';

/**
 * One doctrine pack file used to be read three times per render — the survives gate and the
 * body in `js/build/render.mjs`, plus `knownRuleIds` below — and the golden matrix multiplies
 * that by 261 cells. Keyed on mtime, not just path, because the one long-lived process (the
 * web daemon) renders previews of a `src/` the user may be editing between requests; a
 * path-only memo would serve yesterday's pack forever. Newlines come back folded to LF, the
 * same normalisation `readText` gave the render callers — `knownRuleIds` matched identically
 * on raw or folded text, so one behaviour serves both.
 */
const _packTexts = new Map();
function readRawText(file) {
  const key = path.resolve(file);
  const mtime = statSync(file).mtimeMs;
  const hit = _packTexts.get(key);
  if (hit && hit.mtime === mtime) return hit.text;
  const text = readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
  _packTexts.set(key, { mtime, text });
  return text;
}

/**
 * A doctrine pack as the render sees it: ids resolved, so the heading reads
 * `### {{DOCTRINE}} process 5 — {{DOC_CONSENT_BEFORE_PUSH}}` again. Every reader that keys on the
 * `<pack> <n>` address (`knownRuleIds`, the exclusion filter, the survives gate) goes through
 * here and keeps working unchanged — the address is computed, only the source stopped typing it.
 */
export function readPackText(file) {
  return resolveRuleIds(readRawText(file), path.dirname(path.dirname(file)));
}

/**
 * STABLE RULE IDS. Every law and doctrine rule is DECLARED by its heading —
 * `### {{LAW:verify-before-asserting}} Verify Before Asserting` — and CITED by its id —
 * `{{LAW:verify-before-asserting}}`. The id is permanent; the number is not stored anywhere. It
 * is the rule's position (Roman in `laws/universal.md`, Arabic within its pack), computed here
 * at render time, so removing or reordering a rule renumbers every heading after it and rewires
 * nothing: no citation ever named the number.
 *
 * WHY CITATIONS RENDER AS THE NAME, NOT THE NUMBER. A citation is the one place a number would
 * leak into text that outlives the build — an agent reads "Law III", writes "Law III" into its
 * memory, and the memory is wrong the day the canon moves. The rendered harness models what it
 * asks of the agent: a rule is cited by its principle, in English, identical in every voice. The
 * number survives only where it is structural — the rule's own heading.
 *
 * Retired ids live in `RETIRED_RULE_IDS` so the doctor can refuse their reuse: an id that meant
 * one thing in someone's notes must never come back meaning another.
 */
const DECL_RE = /^### \{\{(LAW|DOCTRINE):([a-z0-9]+(?:-[a-z0-9]+)*)\}\}[ \t]+(\S[^\n]*?)[ \t]*$/gm;
const CITE_RE = /\{\{(LAW|DOCTRINE):([a-z0-9-]+)\}\}/g;
export const RULE_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Ids that no longer name a live rule, and must never be declared again. `liveAs` names the one
 * tier that may still declare it — `external-gate` was Law IX before it became a rigor rule, so
 * the doctrine keeps it and `{{LAW:external-gate}}` is refused; `null` means gone for good.
 */
export const RETIRED_RULE_IDS = {
  'external-gate': { was: 'Law IX', liveAs: 'DOCTRINE', note: 'moved to the rigor pack' },
  'absence-is-a-claim': { was: 'Law XI', liveAs: null, note: 'folded into verify-before-asserting' },
  // 2026-11-08: both rules set the reply format and shared one example, so one rule now holds both.
  // `effect`: what an old exclusion of the address no longer does, printed with its WARN.
  'mark-the-ask': { was: 'comms 5', liveAs: null, note: 'merged into comms 1, Codes and Markers',
    effect: 'the ask markers it held now bind inside comms 1, so this exclusion no longer removes them; '
      + "only excluding 'comms 1' would, and that drops the item codes too" },
};

/**
 * Kit ids that must never name a kit (`src/kits/<id>.json`), the reason beside each — the
 * contract `RETIRED_RULE_IDS` keeps for rules. `none` was never a kit: `--kits none` means no kits.
 */
export const RETIRED_KIT_IDS = {
  none: 'reserved: --kits none switches every kit off',
};

/** @type {Array<[number, string]>} */
const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
  [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
export function toRoman(n) {
  let out = '';
  for (const [v, r] of ROMAN) while (n >= v) { out += r; n -= v; }
  return out;
}

/** `sealed-secrets` -> `LEX_SEALED_SECRETS`; a doctrine rule's title key is `DOC_<ID>`. */
export const titleKey = (kind, id) =>
  `${kind === 'LAW' ? 'LEX' : 'DOC'}_${id.toUpperCase().replaceAll('-', '_')}`;

/** The files that may declare rules, in canon order: `[kind, pack|null, file]`. */
export function canonFiles(src = SRC) {
  return [['LAW', null, path.join(src, 'laws', 'universal.md')],
    ...PACK_ORDER.map((p) => ['DOCTRINE', p, path.join(src, 'doctrines', `${p}.md`)])];
}

const _canons = new Map();
/**
 * Every declared rule, in render order: `{ kind, pack, id, name, n, label }`, where `label` is
 * the address the heading renders (`III`, `process 5`). Memoised on the raw texts' identity —
 * `readRawText` hands back the same string until a file's mtime moves.
 */
export function ruleCanon(src = SRC) {
  const files = canonFiles(src);
  const texts = files.map(([, , f]) => { try { return readRawText(f); } catch { return ''; } });
  const key = path.resolve(src);
  const hit = _canons.get(key);
  if (hit && hit.texts.every((t, i) => t === texts[i])) return hit.canon;
  const rules = [];
  files.forEach(([kind, pack], i) => {
    let n = 0;
    for (const m of texts[i].matchAll(DECL_RE)) {
      if (m[1] !== kind) continue;             // a wrong-tier declaration is the doctor's to name
      n += 1;
      rules.push({ kind, pack, id: m[2], name: m[3], n, label: kind === 'LAW' ? toRoman(n) : `${pack} ${n}` });
    }
  });
  const byId = new Map();
  for (const r of rules) if (!byId.has(r.id)) byId.set(r.id, r);
  const canon = { rules, byId };
  _canons.set(key, { texts, canon });
  return canon;
}

/**
 * RULE SUMMARIES — the one-line Principle the web console prints under each rule's name. It lives
 * on the line directly under the rule's heading as `<!-- note: summary: <text> -->`, so the copy
 * sits beside the rule it describes and moves with it; being an author note, `stripAuthorNotes`
 * removes the whole line before any render, and no emit carries it. Read from the RAW text, apart
 * from `ruleCanon`, so the render path pays nothing for it. `ruleSummaryProblems`
 * (`js/inspect/checks-constitution.mjs`) is the gate: one summary per rule, in that place.
 */
export const SUMMARY_LINE_RE = /^<!--[ \t]*note:[ \t]*summary:[ \t]*(.*?)[ \t]*-->[ \t]*$/;
/** Anything that LOOKS like a summary — the gate's net, wider than `SUMMARY_LINE_RE` on purpose. */
export const SUMMARY_MARK_RE = /<!--[ \t]*note:[ \t]*summary:/;
export function ruleSummaries(src = SRC) {
  const out = new Map();
  for (const [kind, , file] of canonFiles(src)) {
    let text;
    try { text = readRawText(file); } catch { continue; }
    for (const m of text.matchAll(DECL_RE)) {
      if (m[1] !== kind) continue;
      const start = m.index + m[0].length + 1;
      const end = text.indexOf('\n', start);
      const s = SUMMARY_LINE_RE.exec(text.slice(start, end === -1 ? undefined : end));
      if (s && !out.has(m[2])) out.set(m[2], s[1]);
    }
  }
  return out;
}

/**
 * AUTHOR NOTES — `<!-- note: ... -->`, single or multi-line, is maintainer-only prose and must
 * never reach an agent (user decision 2026-10-11). Stripped here because `resolveRuleIds` is the
 * one function every text file threads through before a render sees it: `readSource` in
 * `js/build/render.mjs` for `renderFile` (every file in `src/`, including the on-disk `laws/`,
 * `ontology/` and `doctrines/` copies and everything an INCLUDE pulls in), `registerBody` there
 * for a posture/mode, `readPackText` here for a doctrine pack body, and `parseBrick`
 * (`js/loop/catalog.mjs`) for a brick body, which never goes through `renderFile` at all — the
 * loop CLI hands it to the model raw, so it calls `stripAuthorNotes` itself. One function, every
 * reader. `js/inspect/checks-authoring.mjs`'s `authorNoteProblems` is the companion gate: it
 * scans `src/` directly for a comment that is neither this prefix nor a known functional marker,
 * so a new author note without the prefix is caught instead of silently shipping.
 *
 * MATCHED AGAINST THE BLANKED TEXT, NOT THE RAW ONE. `blankCodeSpans` (`js/lib/text.mjs`, shared
 * with the doctor arm so the two can never disagree about what counts as "shown as an example")
 * replaces every fenced block and inline code span with same-length whitespace, so (a) a
 * `note:` comment that is only a literal example — a skill teaching the syntax — never matches,
 * and (b) a real comment whose prose quotes a literal marker inside backticks (the
 * `src/skills/_template.md` landmine: `` `<!-- invocation: user -->` `` closing the OUTER note
 * at its own inner `-->`) is blanked there too, so the lazy `[\s\S]*?` correctly runs to the
 * REAL closing `-->` instead of stopping at the quoted one. Blanking preserves every index and
 * every newline, so a match found in the blanked copy is removed from the SAME range of the
 * original — never from the blanked copy itself, which would turn the code span's blanks into
 * removed source.
 */
const AUTHOR_NOTE_RE = /[ \t]*<!--[ \t]*note:[\s\S]*?-->[ \t]*\r?\n?/g;
export function stripAuthorNotes(text) {
  if (!text.includes('note:')) return text;   // most files: skips the blanking and the regex scan
  const masked = blankCodeSpans(text);
  const ranges = [...masked.matchAll(AUTHOR_NOTE_RE)]
    .map((m) => [m.index, m.index + m[0].length]);
  if (!ranges.length) return text;
  let out = '';
  let last = 0;
  for (const [start, end] of ranges) { out += text.slice(last, start); last = end; }
  return out + text.slice(last);
}

/**
 * Resolve every declaration and citation in `text` against the canon under `src`. An unknown id
 * is left exactly as written — visible in the output, and named by the doctor — rather than
 * guessed at.
 */
export function resolveRuleIds(text, src = SRC) {
  text = stripAuthorNotes(text);
  if (!text.includes('{{LAW:') && !text.includes('{{DOCTRINE:')) return text;
  const { byId } = ruleCanon(src);
  const known = (kind, id) => { const r = byId.get(id); return r && r.kind === kind ? r : null; };
  return text
    .replace(DECL_RE, (whole, kind, id) => {
      const r = known(kind, id);
      return r ? `### {{${kind}}} ${r.label} — {{${titleKey(kind, id)}}}` : whole;
    })
    .replace(CITE_RE, (whole, kind, id) => { const r = known(kind, id); return r ? `*${r.name}*` : whole; });
}

/** `{{CREDIT:<key>:<path>}}` — `key` names a `src/upstreams.json` entry, `path` a file upstream. */
export const CREDIT_RE = /\{\{CREDIT:([a-z0-9]+(?:-[a-z0-9]+)*):([A-Za-z0-9._/-]+)\}\}/g;

const _upstreams = new Map();
/**
 * `src/upstreams.json`, parsed — memoised on its raw text the way `ruleCanon` is, so the web
 * daemon sees an edit. A tree without the file credits nothing.
 */
export function upstreams(src = SRC) {
  const file = path.join(src, 'upstreams.json');
  let text;
  // Not readRawText: its mtime key misses a rewrite inside one mtime tick (seen on Windows CI).
  try { text = readFileSync(file, 'utf8'); } catch { return {}; }
  const hit = _upstreams.get(file);
  if (hit && hit.text === text) return hit.entries;
  const entries = JSON.parse(text);
  _upstreams.set(file, { text, entries });
  return entries;
}

/**
 * The longest model-visible skill description, in characters. Claude Code lists skills under
 * a budget of about 1% of the context window (some 6 000 characters on a 200k model) and,
 * when the listing overruns it, drops the descriptions of the least-used skills first; a fresh
 * install has no usage history, so every long description is at risk. 80 characters keeps the
 * whole default catalogue far inside that budget, purpose and trigger both.
 */
export const DESCRIPTION_LIMIT = 80;

const _descriptions = new Map();
/**
 * `src/skill-descriptions.json` — skill stem -> its catalogue line, the ONE home of the
 * `description:` every host's model routes on (`skillDescription`). Theme-neutral on purpose:
 * the themed purpose of each skill still opens its body (`{{DESC_*}}`), but the frontmatter
 * line has to fit `DESCRIPTION_LIMIT`, which no themed purpose plus trigger did (the user
 * reversed the 2026-11-11 themed-catalogue decision for this line only, 2026-11-15).
 * Memoised on the raw text, as `upstreams` is. A tree without the file has no lines.
 */
export function skillDescriptions(src = SRC) {
  const file = path.join(src, 'skill-descriptions.json');
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return {}; }
  const hit = _descriptions.get(file);
  if (hit && hit.text === text) return hit.entries;
  const entries = JSON.parse(text);
  _descriptions.set(file, { text, entries });
  return entries;
}

/** The entry a credit key names, or null — `hasOwn`, so `constructor` is not a key. */
export function upstreamOf(key, src = SRC) {
  const u = upstreams(src);
  return Object.hasOwn(u, key) ? u[key] : null;
}

/**
 * Resolve every credit in `text` into its attribution line. An unknown key is left exactly as
 * written, as `resolveRuleIds` leaves an unknown id, so the doctor can name it.
 */
export function resolveCredits(text, src = SRC) {
  if (!text.includes('{{CREDIT:')) return text;
  return text.replace(CREDIT_RE, (whole, key, file) => {
    const u = upstreamOf(key, src);
    return u ? `*Adapted from [${u.repo}](https://github.com/${u.repo}) (\`${file}\`) `
      + `by ${u.author} — ${u.license}, modified.*` : whole;
  });
}

/**
 * The heading of the Workflow provider block a kit that is off leaves in the carrier (`kits/superpowers/provider.md`
 * and `missing.md` write it through `{{PROVIDER_HEADING}}`). `kitAwareOfDir` matches it: one writer, so a rename
 * cannot turn every post-kit install into a pre-kit one.
 */
export const WORKFLOW_PROVIDER_HEADING = '### Workflow provider';

/**
 * `src/kits/<kit>.json`, parsed, as `Map<kit, manifest>` in sorted kit order. A manifest is
 * `{ description, skills, agents, rules, rulesWordBudget, catalogue, banned? }`, the sole writer of its
 * kit's membership; the `<kit>/` folder beside it holds the kit's `rules.md` and is not read
 * here. A tree without `src/kits/` has no kits.
 */
export function loadKits(src = SRC) {
  const dir = path.join(src, 'kits');
  let names;
  try { names = readdirSync(dir).filter((n) => n.endsWith('.json')).sort(); } catch (e) {
    if (e.code === 'ENOENT') return new Map(); // only an absent src/kits means "no kits"
    throw new Error(`src/kits: ${e.message}`, { cause: e });
  }
  return new Map(names.map((n) => {
    let m;
    try { m = JSON.parse(readFileSync(path.join(dir, n), 'utf8')); } catch (e) {
      throw new Error(`src/kits/${n}: ${e.message}`, { cause: e });
    }
    if (m === null || typeof m !== 'object' || Array.isArray(m)) throw new Error(`src/kits/${n}: a manifest must be a JSON object`);
    if (m.banned !== undefined && !(Array.isArray(m.banned) && m.banned.every((b) => typeof b === 'string' && b))) {
      throw new Error(`src/kits/${n}: 'banned' must be an array of non-empty strings`);
    }
    // `replacedBy` names the plugin that stands in for the kit when it is off (the superpowers
    // kit): only its shape is read here; `kitProblems` holds its content (mapping, upstream key).
    const r = m.replacedBy;
    if (r !== undefined && !(r !== null && typeof r === 'object' && !Array.isArray(r)
        && typeof r.upstream === 'string' && r.hosts !== null && typeof r.hosts === 'object'
        && r.skills !== null && typeof r.skills === 'object')) {
      throw new Error(`src/kits/${n}: 'replacedBy' must be { upstream, hosts, skills } objects`);
    }
    return [n.slice(0, -'.json'.length), m];
  }));
}

/**
 * Where a markdown link target points inside `src`, as `{ kind: 'skills' | 'agents', name }`, or
 * null (an URL, an anchor, a path outside the two folders, a link to the file's own skill). `rel`
 * is the linking file's path under `src`, posix. The `{{DIR_SKILLS}}` / `{{DIR_AGENTS}}` tokens
 * read as the folders they name, so one resolver serves the scan (`specLinks`) and the kit-off
 * rewrite in `js/build/render.mjs`: the two cannot disagree about what a link points at.
 */
export function linkTargetOf(rel, target) {
  const t = target.split('#')[0].replace(/\{\{DIR_SKILLS\}\}/g, 'skills').replace(/\{\{DIR_AGENTS\}\}/g, 'agents');
  if (!t || /^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('/')) return null;
  // A target that LEADS with the folder token names the folder from the source root, whichever folder the
  // linking file sits in (`laws/`, `doctrines/`, the template); a relative one, `../{{DIR_AGENTS}}/x.md`, is
  // resolved from the file.
  const anchored = /^\{\{DIR_(SKILLS|AGENTS)\}\}\//.test(target);
  const hit = /^(skills|agents)\/([a-z0-9-]+)(?:\.md|\/.*)?$/.exec(path.posix.normalize(anchored ? t : path.posix.join(path.posix.dirname(rel), t)));
  if (!hit) return null;
  const own = rel.split('/');
  if (own[0] === hit[1] && own[1] && own[1].replace(/\.md$/, '') === hit[2]) return null;
  return { kind: hit[1], name: hit[2] };
}

/**
 * Every skill, agent and OpenCode workflow the kits handed in claim (a `loadKits` Map, or a subset
 * of one). A workflow is a member when it seats a kit's agents: with the kit off, those agents are
 * not written, and the saved script would dispatch agents the install does not have.
 */
export function kitMembers(kits) {
  const skills = new Set();
  const agents = new Set();
  const workflows = new Set();
  for (const m of kits.values()) {
    for (const s of m.skills ?? []) skills.add(s);
    for (const a of m.agents ?? []) agents.add(a);
    for (const w of m.workflows ?? []) workflows.add(w);
  }
  return { skills, agents, workflows };
}

/**
 * `_build_core.ROOT` — the checkout, from this file's own location (`js/..`).
 *
 * NOT redirectable, and that is a property rather than a gap. The Python side is
 * `Path(__file__).resolve().parent` with every path under it derived at import; the
 * `_OWNED` redirect the suite uses is an in-process write, and no env var moves it
 * (`$GENESEED_ROOT` is `harness context`'s doc-discovery root — a different name for a
 * different job). Both implementations therefore answer from their own file's location,
 * which is what made them comparable and what makes them unfenceable. See
 * `js/inspect/status.mjs`'s header for what that leaves unreachable from any cell.
 */
export const ROOT = path.resolve(import.meta.dirname, '../..');

/**
 * The command that brings an install up to this source, runnable from any folder: this node and
 * this checkout's CLI entry, both absolute and quoted (a Windows path holds spaces), and the
 * `upgrade` verb. ONE HOME for the text: `status`/`version`, doctor's dead-link tip and the
 * emit's incomplete-source refusal all print it. They used to say `./geneseed update`, a relative
 * path to an alias, which ran only from the checkout's own folder.
 */
export function upgradeCommand(root = ROOT, node = process.execPath) {
  return `"${node}" "${path.join(root, 'bin', 'geneseed-cli.mjs')}" upgrade`;
}
export const SRC = path.join(ROOT, 'src');
export const CONFIG = path.join(ROOT, 'harness.config.json');
export const THEMES = path.join(ROOT, 'themes');
export const PLUGIN_SRC = path.join(ROOT, 'adapters', 'opencode', 'plugins');
export const WORKFLOW_SRC = path.join(ROOT, 'adapters', 'opencode', 'workflows');
/**
 * The user docs: one folder per kind of reading, all under `docs/` so GitHub renders the same
 * files the console serves. A page's id is its basename, so ids must be unique across folders.
 */
export const DOCS = path.join(ROOT, 'docs');
export const DOC_FOLDERS = ['understand', 'guides', 'concepts', 'reference'];

/**
 * `_build_render.posture_names()` / `mode_names()` — discovered, never hardcoded, so a new
 * posture file appears in both CLIs' choices with no code change.
 *
 * P5f moved this here from `bin/build-driver.mjs`, which had the only caller until
 * `js/hosts/installs.mjs` needed the same two lists: `_posture_of_dir` scans a deployed carrier for
 * `**<Name>**` and has to be scanning for the SAME names the driver's `--posture` accepts.
 * Two discoveries of one directory is precisely the shape that lets a new posture file be
 * buildable and undetectable.
 */
export function discoverNames(dir, first) {
  let names = [];
  try {
    names = readdirSync(path.join(SRC, dir))
      .filter((f) => f.endsWith('.md') && path.basename(f, '.md').toLowerCase() !== 'readme')
      .map((f) => path.basename(f, '.md'))
      .sort();
  } catch { /* missing dir — fall through to the single default below */ }
  names.sort((a, b) => Number(a !== first) - Number(b !== first) || (a < b ? -1 : a > b ? 1 : 0));
  return names.length ? names : [first];
}

/**
 * The doctrine packs, in the order they are rendered into AGENT.md — the ONE owner.
 *
 * DELIBERATELY NOT `discoverNames('doctrines', 'craft')`. That helper `.sort()`s, so it
 * answers `craft, ops, process, rigor`; the constitution's order is a reading order —
 * write it (craft), prove it (rigor), run it (ops), ship it (process), then say it
 * (comms) — and no sort produces it. comms is LAST because presenting the answer is the last
 * act of any task, and because appending left every earlier pack's position untouched. Discovery still runs, but as a GATE rather than as the order: `js/build/render.mjs`
 * refuses to build when a pack file exists under `src/doctrines/` that is missing from this
 * array, so a sixth pack cannot be silently dropped from every install.
 *
 * It lives here, beside `makeCfg` and `discoverNames`, because every consumer (the cfg
 * default, the render loop, the `Active packs:` marker, the CLI flag, the wizard, the
 * doctor) already imports this module and this module imports nothing of theirs — the one
 * placement that cannot introduce a cycle.
 */
export const PACK_ORDER = ['craft', 'rigor', 'ops', 'process', 'comms'];

/**
 * Every doctrine rule address this checkout ships — `pack.n`, in render order.
 *
 * The ONE enumerator, for the same arithmetic reason `PACK_ORDER` is one array: the CLI
 * flag, the console's trust boundary and the doctor all have to close `--exclude-rules`
 * against the SAME set, and a second copy is a set that drifts by one rule the day a pack
 * grows. Read off `ruleCanon` — the same declarations, in the same order, that the render
 * numbers its headings from and the doctor validates citations against — rather than from a
 * built tree, because an address is a property of the source and the rendered heading is
 * themed — fourteen spellings of a thing that must compare equal to itself.
 *
 * Ordered by `PACK_ORDER`, then by the order the headings stand in the pack file — NOT sorted.
 * The file is what renders, so mirroring it is what keeps this list and the rendered
 * constitution in the same sequence; a sort would silently disagree with a file whose headings
 * were ever out of order, and disagree in the direction that reads as correct.
 */
export function knownRuleIds(rules = ruleCanon(SRC).rules) {
  return rules.filter((r) => r.kind === 'DOCTRINE').map((r) => `${r.pack}.${r.n}`);
}

/**
 * `<pack>.<n>` -> its `RETIRED_RULE_IDS` entry (`note`, and `effect` when set), for every
 * retired doctrine rule whose address no live rule took over. Read off `was`, so the reason has
 * one home. An install that excluded `comms 5` replays it on every rebuild; refusing it would
 * break that rebuild forever, so the flag parsers warn and drop it instead. A live address is
 * never retired: a rule appended later at the same number takes the address back
 * (`reusedRuleAddresses`).
 */
export function retiredRuleAddresses(known = knownRuleIds()) {
  const out = new Map();
  for (const entry of Object.values(RETIRED_RULE_IDS)) {
    const m = /^([a-z]+) (\d+)$/.exec(entry.was);
    const id = m && `${m[1]}.${m[2]}`;
    if (id && PACK_ORDER.includes(m[1]) && !known.includes(id)) out.set(id, entry);
  }
  return out;
}

/**
 * `<pack>.<n>` -> `{ old, note, now }` for every retired doctrine rule whose address a different
 * live rule (`now`, a `ruleCanon` rule) holds today. An exclusion stored for `old` would bind
 * `now` in silence, so the flag parsers warn loudly with both names; the exclusion still binds,
 * because the address is the new rule's now and nothing tells an old entry from a new one.
 */
export function reusedRuleAddresses(rules = ruleCanon(SRC).rules) {
  const out = new Map();
  for (const [old, { was, note }] of Object.entries(RETIRED_RULE_IDS)) {
    const m = /^([a-z]+) (\d+)$/.exec(was);
    const now = m && rules.find((r) => r.kind === 'DOCTRINE' && r.pack === m[1] && r.n === Number(m[2]));
    if (now && now.id !== old) out.set(`${m[1]}.${m[2]}`, { old, note, now });
  }
  return out;
}

/**
 * Every skill this checkout ships: a flat `skills/<name>.md` (authoring `_` files are not
 * skills) or a vendored `skills/<name>/` folder. The one enumerator `--exclude-skills` closes
 * against, for the reason `knownRuleIds` is one.
 */
export function knownSkillIds(src = SRC) {
  const dir = path.join(src, 'skills');
  // A Set: a skill with side files is both `debug.md` and `debug/`.
  return [...new Set(readdirSync(dir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('_') && (e.isDirectory() || e.name.endsWith('.md')))
    .map((e) => e.name.replace(/\.md$/, '')))].sort();
}

/**
 * The skills the constitution or another skill LINKS to by path (`{{DIR_SKILLS}}/<name>`),
 * outside the §4 catalogue table. They cannot be excluded: the link would ship dead. Scanned,
 * not listed, so a new link protects its target the day it is written.
 */
export function linkedSkillIds(src = SRC) {
  // A kit's links to its own members do not protect them (spec R5: excluding a kit skill is
  // allowed); a kit file's link to a CORE skill still does, or excluding it would leave the link dead.
  return [...new Set(specLinks(src).filter((l) => l.kind === 'skills' && !(l.kit && l.kit === l.owner))
    .map((l) => l.name))].sort();
}

/**
 * Every `{{DIR_SKILLS}}/<name>` / `{{DIR_AGENTS}}/<name>` link in `src`'s .md/.tmpl files, outside
 * the §4 skills catalogue table: `{ rel, kind, name, kit, owner }`. `kit` is the kit that owns the
 * file (`kits/<kit>.json`, `kits/<kit>/**`, a member's spec or side file), `owner` the kit the
 * target is a member of; each null for core. `linkedSkillIds` and the doctor's R4 arm
 * (`kitProblems`) read the same walk.
 */
export function specLinks(src = SRC) {
  // Member -> its kit, per kind; the first kit wins a member two kits claim (R3 names that).
  const owners = { skills: new Map(), agents: new Map() };
  for (const [kit, m] of loadKits(src)) {
    for (const kind of ['skills', 'agents']) for (const n of m[kind] ?? []) if (!owners[kind].has(n)) owners[kind].set(n, kit);
  }
  // Under kits/, only `<kit>.json` and `<kit>/**` belong to a kit; any other file there (a README) is nobody's.
  const ofKit = (sp) => (sp[0] === 'kits'
    ? (sp.length > 2 ? sp[1] : /\.json$/.test(sp[1]) ? sp[1].slice(0, -'.json'.length) : null)
    : (sp.length >= 2 && Object.hasOwn(owners, sp[0]) && owners[sp[0]].get(sp[1].replace(/\.md$/, ''))) || null);
  const links = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (/\.(md|tmpl)$/.test(e.name)) {
        const sp = path.relative(src, f).split(path.sep);
        const text = readFileSync(f, 'utf8')
          .replace(/<!-- CATALOG:begin skills -->[\s\S]*?<!-- CATALOG:end -->/, '');
        for (const m of text.matchAll(/\{\{DIR_(SKILLS|AGENTS)\}\}\/([a-z0-9-]+)/g)) {
          const kind = m[1].toLowerCase();
          links.push({ rel: sp.join('/'), kind, name: m[2], kit: ofKit(sp), owner: owners[kind].get(m[2]) ?? null });
        }
        // F1: a relative link (`(debug.md)`, `(../{{DIR_AGENTS}}/x.md)`) ships as dead as a token one
        // when its target is left out. The token forms above are counted already, so a target
        // spelled with one is skipped here. A brick's `skill:` is NOT a link: bricks never ship, and
        // `availability` (js/loop/catalog.mjs) already turns a missing skill into an unavailable
        // brick, which is why the minimal profile may exclude `bruno` and `factory`.
        const add = (hit) => {
          if (hit) links.push({ rel: sp.join('/'), ...hit, kit: ofKit(sp), owner: owners[hit.kind].get(hit.name) ?? null });
        };
        for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
          if (!m[1].includes('{{DIR_')) add(linkTargetOf(sp.join('/'), m[1]));
        }
      }
    }
  };
  walk(src);
  return links;
}

/**
 * OLD NAMES KEEP WORKING. When skills merge, the absorbed names live on as aliases, declared in
 * the surviving spec on a line of their own — `<!-- aliases: deps-audit, migrate -->` — beside
 * `<!-- invocation: user -->`, for the same reason: a phrase in the spec, not a second manifest
 * to keep in step. Anchored to a whole line so a skill that merely QUOTES the syntax in its
 * prose declares nothing. The emit turns each alias into a user-only `/alias` that runs the
 * target's body (`writeNativeLayer`, `writeAliasCommands`); `--exclude-skills` maps an alias to
 * its target (`resolveSkillNames`); the doctor keeps the namespace clean (`aliasProblems`).
 */
export const ALIASES_RE = /^<!--[ \t]*aliases:[ \t]*(.+?)[ \t]*-->[ \t]*\r?$/m;

/**
 * `--tiers auto|off`: the sub-agent model tiers (spec `2026-11-17-subagent-model-tiers.md`).
 * An agent source names its tier on a line of its own, `<!-- tier: strong|light -->`; no marker
 * is `standard`, the default. `strong` runs on the parent's model, `light` on a cheaper one,
 * and what each tier means on a host is that host's emit (`tierModel`, with the per-host defaults in `TIER_DEFAULTS`).
 *
 * THE LINE IS STRIPPED FROM EVERY OUTPUT, WHOLE (`splitTier`): it sits directly above
 * `## When to dispatch`, so removing the line leaves the text a build rendered before the marker
 * existed, byte for byte. Anchored to a whole line, so a spec that merely QUOTES the syntax in
 * prose or a code span declares nothing.
 */
export const TIER_MARKER_RE = /^[ \t]*<!--[ \t]*tier:[ \t]*(strong|light)[ \t]*-->[ \t]*\r?\n/m;
/** The tiers a marker may name; an unmarked agent is `standard`. */
export const MARKED_TIERS = Object.freeze(['strong', 'light']);
export const TIERS_CHOICES = Object.freeze(['auto', 'off']);
export const DEFAULT_TIERS = 'off';
/** The carrier marker, written only when the value is not the default (the kits line's contract). */
export const TIERS_MARKER = 'Model tiers';
/**
 * `--learn off|light|standard|session`: the model memory learning distils with (spec
 * `2026-11-18-learn-model-row.md`, D1-D3, D11). `light`/`standard` name a sub-agent tier and resolve
 * through `tierModel` (`learnModel`); `session` is the chat's own model; `off` distils nothing.
 * The default is `light` (D2), so the marker line is written only off it, like the tiers line.
 */
export const LEARN_CHOICES = Object.freeze(['off', 'light', 'standard', 'session']);
export const DEFAULT_LEARN = 'light';
export const LEARN_MARKER = 'Learn model';
/** `{ text, tier }`: the spec without its tier line, and the tier it named (`standard` when none). */
export function splitTier(text) {
  const m = TIER_MARKER_RE.exec(text);
  return m ? { text: text.slice(0, m.index) + text.slice(m.index + m[0].length), tier: m[1] }
    : { text, tier: 'standard' };
}
/**
 * The sub-agent effort a seat runs at on Claude Code (`effort:` in its frontmatter, Claude Code
 * 2.1.78+). An agent source names it on a line of its own, `<!-- effort: low|medium -->`, directly
 * above its tier line, or directly above `## When to dispatch` when it has none; no marker writes
 * no line, so the seat inherits the session's effort.
 *
 * ONLY THE TWO LOW LEVELS, ON PURPOSE. A marker steps a seat DOWN from the session, the way a tier
 * does (`strong` is the parent's model, never a bigger one): exploration and reading seats lose
 * nothing at low effort and keep the parent's window out of the dumb zone sooner. A verification
 * seat (reviewer, tester, security) carries no marker, so it runs at whatever the user chose,
 * which is where effort pays. `high` and above are not markable: raising a seat over the session
 * would spend the user's tokens on a level they did not pick.
 *
 * Stripped from every output, whole, like the tier line (`splitEffort`).
 */
export const EFFORT_MARKER_RE = /^[ \t]*<!--[ \t]*effort:[ \t]*(low|medium)[ \t]*-->[ \t]*\r?\n/m;
/** The efforts a marker may name; an unmarked agent writes no `effort:` line. */
export const MARKED_EFFORTS = Object.freeze(['low', 'medium']);
/** `{ text, effort }`: the spec without its effort line, and the effort it named (null when none). */
export function splitEffort(text) {
  const m = EFFORT_MARKER_RE.exec(text);
  return m ? { text: text.slice(0, m.index) + text.slice(m.index + m[0].length), effort: m[1] }
    : { text, effort: null };
}
export function aliasesOf(text) {
  const m = ALIASES_RE.exec(text);
  return m ? m[1].split(';')[0].split(',').map((s) => s.trim()).filter(Boolean) : [];
}

/**
 * The release that removes a spec's aliases, as written after a semicolon on the same marker
 * line: `<!-- aliases: deps-audit, migrate; removed in 6.8.0 -->`. An alias is a deprecated name,
 * and one with no announced end ships forever (review C6). On the marker line, not a second
 * marker, so the names and their end cannot drift apart. Returned as written, unvalidated, so
 * the doctor (`aliasProblems`) can name a malformed one; null when none is written.
 */
export function aliasRemovalOf(text) {
  const m = ALIASES_RE.exec(text);
  const tail = m ? /;[ \t]*removed in[ \t]+(\S+)/.exec(m[1]) : null;
  return tail ? tail[1] : null;
}

/**
 * The `description:` of an alias stub (a user-only SKILL.md on Claude Code, a command on
 * OpenCode and Bob): the target, and the release that removes the name, so the user sees the
 * end in the slash menu before it comes. Starts `Alias of ` either way: `js/web/catalog.mjs`
 * reads that prefix to keep alias folders out of the console's skill list.
 */
export function aliasDescription(stem, text) {
  const removal = aliasRemovalOf(text);
  return removal ? `Alias of ${stem}, removed in ${removal}.` : `Alias of ${stem}.`;
}

/**
 * Aliases taken OUT of a spec's marker -> the skill they used to alias. No emit writes them any
 * more (the emitters read the marker, `aliasesOf`), but everything that reads an OLDER install
 * still must: an `Excluded skills:` line that names one, and the alias folder an older build
 * rendered, whose heading names the former target (`isRendered`, `staleRetired`). So
 * `skillAliases` serves them beside the live markers, and the old render is moved aside like any
 * retired alias's. `grill-me` left `brainstorm` because the user keeps a grill-me skill of
 * their own, and an alias folder under that name collides with it. The rest reached the release
 * their markers named (`removed in 6.9.0`), and the doctor refuses a marker that is due.
 */
export const RETIRED_ALIASES = {
  'grill-me': 'brainstorm',
  'bruno-collection-generator': 'bruno',
  'bruno-test-writer': 'bruno',
  'domain-modeling': 'codebase-design',
  'ci-fix': 'debug',
  slides: 'deck',
  presentation: 'deck',
  'deps-audit': 'dependencies',
  migrate: 'dependencies',
  'repo-map': 'document-project',
  'opencode-theme': 'geneseed',
  'git-archaeology': 'git-history',
  'git-rescue': 'git-history',
  pipeline: 'parallel-agents',
  workflow: 'parallel-agents',
  'consolidate-memory': 'rule',
  quiz: 'teach',
  ship: 'land',
};

/**
 * Skills RENAMED, old id -> new id: the same skill under a new name, not a merge. Its old name is an
 * alias of the new one (`<!-- aliases: -->`, then `RETIRED_ALIASES`), and its notes follow it: a
 * skill reads `skill-notes/<its id>.md`, so the lessons kept under the old id would go unread. The
 * next emit merges them into the new id's file (`renameSkillNotes`, js/build/notes-migrate.mjs).
 * Renames only: a merged skill's notes are about another body, and an alias name may be the
 * user's own skill (`grill-me`). `ship` became `land` because Claude Code reserves `ship`.
 */
export const RENAMED_SKILLS = Object.freeze({
  ship: 'land',
});

/**
 * Every declared alias -> the skill that declares it, then each `RETIRED_ALIASES` entry no
 * marker declares. First declaration wins; the doctor names a duplicate.
 */
export function skillAliases(src = SRC) {
  const map = new Map();
  const dir = path.join(src, 'skills');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.md') && !n.startsWith('_')).sort()) {
    for (const a of aliasesOf(readFileSync(path.join(dir, f), 'utf8'))) {
      if (!map.has(a)) map.set(a, f.slice(0, -3));
    }
  }
  for (const [a, target] of Object.entries(RETIRED_ALIASES)) if (!map.has(a)) map.set(a, target);
  return map;
}

/**
 * Skill names that were REMOVED outright — no successor to alias them to. Kept because an
 * install's `Excluded skills:` line outlives the skill: `upgrade` and `rebuild-all` replay it
 * through `--exclude-skills`, and a name the checkout no longer knows would otherwise refuse
 * the whole rebuild. A retired name is dropped with a notice instead (excluding a skill that
 * no longer ships is already true), and the doctor refuses it as a new skill or alias name, so
 * it never comes back meaning something else — `RETIRED_RULE_IDS`' contract, for skills.
 * A name taken back out moves to `REVIVED_SKILL_IDS` below.
 */
export const RETIRED_SKILL_IDS = {
  tickets: 'removed in the 2026-10 sharpen; plan slices the work now',
  ponytail: 'removed 2026-12; use the original plugin, DietrichGebert/ponytail',
};

/**
 * Retired names that ship again, for the same tool, so an old `--exclude-skills <name>` still
 * means what it meant. Kept because an older build's render may still sit unowned under the
 * name: `retiredSkillNames` (`./retired-skills.mjs`) keeps each one a prune candidate, so that
 * copy is moved aside instead of being kept as the user's file.
 */
export const REVIVED_SKILL_IDS = {
  herdr: 'retired 2026-10; back 2026-11 as a terminal-tools kit skill for the same tool',
};

/**
 * `--exclude-skills` names -> what this checkout can exclude, without ever dying on a name that
 * merely got OLDER. A skill id passes; an alias maps to its target (excluding the merged skill
 * is what excluding its old half meant); a retired name is dropped. An alias whose target the
 * harness links to by path is dropped too — the old exclusion cannot be honoured, and refusing
 * it would break every replay of an install that was valid when it was made. Only `unknown`
 * (never shipped under any name) is the caller's to refuse. Pure: the tables arrive as
 * arguments and the notices go back to the caller, so a reader that runs on every status call
 * can stay silent while the flag speaks.
 */
export function resolveSkillNames(names, {
  known = knownSkillIds(), aliases = skillAliases(), retired = RETIRED_SKILL_IDS, linked = null,
} = {}) {
  const ids = [];
  const notices = [];
  const unknown = [];
  for (const name of names) {
    if (known.includes(name)) ids.push(name);
    else if (aliases.has(name)) {
      const target = aliases.get(name);
      linked ??= linkedSkillIds();
      if (linked.includes(target)) {
        notices.push(`'${name}' is now part of '${target}', which cannot be excluded — exclusion dropped`);
      } else {
        notices.push(`'${name}' is now part of '${target}' — excluding '${target}'`);
        ids.push(target);
      }
    } else if (Object.hasOwn(retired, name)) {
      notices.push(`'${name}' no longer ships (${retired[name]}) — exclusion dropped`);
    } else unknown.push(name);
  }
  return { ids: [...new Set(ids)].sort(), notices, unknown };
}

/**
 * The hook gates an install can switch off (the laws', in law order, then the rows no law owns:
 * `law: null`, appended so an existing install's argv and marker order never move): the
 * cfg/profile key, the build flag, the carrier marker (`<marker>: off`, written only when off) and the law. ONE
 * table, so the flag, the marker, the rebuild argv, the read-back and `status` cannot drift
 * apart. Every gate is ARMED by default and the law's text binds either way. The deletion row
 * is #319's, unchanged: existing installs carry its flag and marker.
 */
export const GATE_SWITCHES = [
  { key: 'secretsGate', flag: '--no-secrets-gate', arg: 'noSecretsGate', marker: 'Secrets gate', law: 'I' },
  { key: 'doneGate', flag: '--no-done-gate', arg: 'noDoneGate', marker: 'Done gate', law: 'III' },
  { key: 'deletionGate', flag: '--no-deletion-gate', arg: 'noDeletionGate', marker: 'Deletion gate', law: 'IV' },
  // Not a law's gate (`law: null`): the ownership first-write gate (js/hosts/ownership-gate.mjs,
  // ruling D25). Its off switch is this flag, never `harness.config.json` (args.mjs says why).
  { key: 'ownershipGate', flag: '--no-ownership-gate', arg: 'noOwnershipGate', marker: 'Ownership gate', law: null },
  // Rigor 5's hook, so a doctrine's and no law's: protected checks and the gates' own configuration
  // stop asking. Excluding the doctrine is the other axis: it drops the text, never this hook.
  { key: 'externalGate', flag: '--no-external-gate', arg: 'noExternalGate', marker: 'External gate', law: null },
  // Cure the Cause's weakened-test note, edit time and turn end. Advisory, so no gate the doctor
  // pins (`HOOK_PINNED`; ledger key `cure-the-cause`): `law: null`, though the console shows it on Rule VIII.
  { key: 'testNote', flag: '--no-test-note', arg: 'noTestNote', marker: 'Test note', law: null },
  // Consent Before Push's own-branch pass (user decision 2026-11-13): off is STRICT consent, every
  // commit and push asks again. A switch that adds asks, so its flag does not read `--no-*`; the
  // contract is the others' all the same: armed by default, a marker line only when off.
  { key: 'ownBranchPass', flag: '--strict-consent', arg: 'strictConsent', marker: 'Own-branch pass', law: null },
  // Context Economy's hook (process pack): a whole-file read over 20 KB is denied with the way to
  // read a range on every host (js/hosts/read-size.mjs; the OpenCode guard reads the marker), and
  // on Claude Code and OpenClaude the next prompt names the last turn's oversized shell output
  // (js/hosts/shell-floods.mjs). Like External gate,
  // excluding the doctrine drops its text, never this hook.
  { key: 'contextGate', flag: '--no-context-gate', arg: 'noContextGate', marker: 'Context gate', law: null },
];

/**
 * `--context-window 200k|250k|1m`: the model context the install is built for, and the Claude
 * Code settings it writes for the skill listing. ONE table, so the flag, the carrier marker, the
 * rebuild argv, the profile and the console read the same values. The relay ceiling a task
 * worker hands off at follows the same value (js/hosts/hooks-relay.mjs `RELAY_CEILINGS`, gated
 * against this table's keys both ways).
 *
 * WHY. Claude Code builds its skill listing under a character budget: context window x bytes
 * per token (3, or 4 for some older models) x `skillListingBudgetFraction` (default 0.01). That
 * is about 6 000 characters on a 200k model and 30 000 on a 1M one. Over budget, a skill with
 * low usage loses its description, so a fresh install on a 200k model listed none of
 * Geneseed's descriptions (measured 2026-11-15: a fresh neutral emit plus the 14 bundled skills
 * is 11 482 characters at the default 1 536-character cap, the bundled skills' long texts most
 * of it, even with Geneseed's own lines at 80 characters or less).
 *
 * THE VALUES (simulated 2026-11-15 on a fresh emit, no usage; the docs keep the table):
 * - `200k`: `skillListingMaxDescChars` 80 fits all 46 descriptions in 5 605 of 6 000
 *   characters. That 395-character slack is too thin: with one shipped kit (spring-boot) it is
 *   113, and five third-party skills push descriptions out. `skillListingBudgetFraction` 0.013
 *   (7 800 characters) keeps all of them with twenty third-party skills beside them. The
 *   fraction is a ceiling, not a cost: a listing that fits uses only its own length, so the
 *   extra 1 800 characters (about 600 tokens, 0.3 % of the window) are spent only when filled.
 * - `250k` (added 2026-11-21: the work machine's OpenCode models have 250k windows): the `200k`
 *   cap, with the fraction scaled to the same 7 800 characters (250k x 3 x 0.0104).
 * - `1m`: a fresh install fits even at the default cap (11 482 of 30 000), so the fraction stays
 *   at its default. The cap 120 is for a machine with many skills: this laptop's 143-skill
 *   listing (47 617 characters) fits whole at 19 427 with it, where today 53 lose their text.
 *
 * Claude Code only: OpenClaude (checked on 0.31) and Bob read neither key, and OpenCode does
 * not cap its list. Those emits record the choice and write nothing.
 */
export const CONTEXT_WINDOWS = Object.freeze({
  '200k': Object.freeze({ skillListingMaxDescChars: 80, skillListingBudgetFraction: 0.013 }),
  '250k': Object.freeze({ skillListingMaxDescChars: 80, skillListingBudgetFraction: 0.0104 }),
  '1m': Object.freeze({ skillListingMaxDescChars: 120 }),
});
export const DEFAULT_CONTEXT_WINDOW = '200k';
/**
 * The hosts whose install offers a `--context-window` pick in the console (`/api/installs` serves
 * it per row as `caps.contextWindow`). Claude Code takes the listing keys above; it, OpenCode and
 * OpenClaude size their relay ceiling by the window (js/hosts/hooks-relay.mjs). Bob reads no
 * window. Antigravity is left out by decision (user, 2026-12-19, Q20): its hook payload names no
 * agent type, so no relay ceiling applies there, and the pick would change only the smart zone of
 * the handoff and plan skills. `--context-window` still works on an Antigravity emit.
 */
export const CONTEXT_WINDOW_HOSTS = Object.freeze(['claude', 'opencode', 'openclaude']);
/**
 * The smart zone of each `--context-window`: how full a context may get before the agent hands
 * off, and the size a plan slice or a worker's ticket aims to stay under (`{{SMART_ZONE}}`, in
 * the handoff and plan skills). Its own table, NOT a key of `CONTEXT_WINDOWS`: every key there is
 * written into the user's Claude Code settings.
 *
 * WHY NOT A FIXED FRACTION. Attention degrades with the tokens in play, not with the share of the
 * window they fill (Dex Horthy's smart and dumb zones; Matt Pocock grows wary near 150k even on a
 * 1M window). So the 1M window buys room, not a proportionally larger zone: `200k` stops at half,
 * well before Claude Code's auto-compaction; `1m` at 250k, a quarter. The agent cannot read its
 * exact count, so the value is an order of magnitude to estimate against, not a meter.
 */
export const SMART_ZONES = Object.freeze({ '200k': '100k', '1m': '250k' });
/** The carrier marker, written only when the value is not the default (the kits line's contract). */
export const CONTEXT_WINDOW_MARKER = 'Context window';

/**
 * `_build_core.js_cfg()`, originated rather than received.
 *
 * `posture` and `mode` are `_build_core`'s module defaults (`peer` / `direct`) unless a
 * caller overrides them. `build.py`'s `main()` sets them from its flags; `rituals/harness.py`
 * never touches them, so every harness verb that renders renders at the defaults.
 *
 * `doctrines` is the third register and the first that is a SET rather than a scalar: all
 * four packs unless a caller narrows it. Copied, never aliased — `cfg.doctrines` is handed
 * out to renderers and a caller that sorted or spliced it in place would rewrite
 * `PACK_ORDER` for the whole process.
 */
export function makeCfg({
  posture = 'peer', mode = 'direct', trust = DEFAULT_PRESET, doctrines = PACK_ORDER,
  excludeRules = [], excludeSkills = [], kits = [], sharedTier = /** @type {boolean | string} */ (false),
  contextWindow = DEFAULT_CONTEXT_WINDOW, tiers = DEFAULT_TIERS, learn = DEFAULT_LEARN, pruneGates = false, force = false, ...switches
} = {}) {
  return {
    root: ROOT,
    src: SRC,
    themes: THEMES,
    config: CONFIG,
    colorThemes: path.join(THEMES, 'opencode'),
    pluginSrc: PLUGIN_SRC,
    workflowSrc: WORKFLOW_SRC,
    posture,
    mode,
    // The loop skill's default preset (`--trust`); the skill is its only reader.
    trust,
    doctrines: Array.isArray(doctrines) ? [...doctrines] : [...PACK_ORDER],
    // ⚠ THE SECOND DOCTRINE AXIS, AND ITS DEFAULT IS THE OPPOSITE WAY ROUND. `doctrines`
    // defaults to EVERYTHING because an unknown selection must bind the most; `excludeRules`
    // defaults to NOTHING for exactly the same reason — an exclusion is a rule taken AWAY, so
    // "unspecified" has to mean "nothing taken away". Both defaults fail closed; they only
    // look inconsistent until you ask which direction is the safe one for each.
    //
    // Addresses are `<pack>.<n>`, the same spelling the console deep-links and the catalogue
    // publishes. An exclusion whose pack is not in `doctrines` is harmless and stays: the pack
    // is already absent, and dropping the exclusion would silently re-admit the rule the day
    // the pack came back.
    excludeRules: Array.isArray(excludeRules) ? [...excludeRules] : [],
    // Skill names left out of this install — same "unspecified takes nothing away" default.
    excludeSkills: Array.isArray(excludeSkills) ? [...excludeSkills] : [],
    // Kits switched on for this install — off unless named, so a default build is unchanged.
    kits: Array.isArray(kits) ? [...kits] : [],
    // The shared tier read by a PROJECT install (`--shared-tier on`); `on` from the flag, a boolean from a read-back.
    sharedTier: sharedTier === true || sharedTier === 'on',
    // The context window the install is built for (`CONTEXT_WINDOWS`); anything unknown is the default.
    contextWindow: Object.hasOwn(CONTEXT_WINDOWS, contextWindow) ? contextWindow : DEFAULT_CONTEXT_WINDOW,
    // `--tiers auto|off`: only a literal `auto` turns the tier routing on; anything else is off.
    tiers: tiers === 'auto' ? 'auto' : DEFAULT_TIERS,
    // `--learn off|light|standard|session`: anything unknown is the default.
    learn: LEARN_CHOICES.includes(learn) ? learn : DEFAULT_LEARN,
    // `--force`, for this one build: only a literal `true` forces. Never an axis of the install.
    force: force === true,
    // The gate switches (`GATE_SWITCHES`: `secretsGate`, `doneGate`, `deletionGate`), each armed
    // unless its `no*` arg says so in so many words: only a literal `true` disarms, so every
    // caller that never heard of a switch keeps the gate.
    ...Object.fromEntries(GATE_SWITCHES.map((g) => [g.key, switches[g.arg] !== true])),
    // `--prune-gates`: only a literal `true`, so a caller that never heard of it prunes nothing.
    pruneGates: pruneGates === true,
  };
}
