/**
 * `context` — the SessionStart verb: inject the harness's session files and the repo's context
 * docs. Runs once per session, so it is loaded only when the hook entry dispatches it; see
 * `js/hosts/hooks-gate.mjs`'s header for the contract every hook verb holds.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readText, printOut as out, printErr as err, withDiscardableStderr } from '../lib/fs.mjs';
import { readJsonc } from '../lib/json.mjs';
import { LEGACY_WIKI_SEED, WIKI_NAMES, sharedPaths } from '../lib/machine-dir.mjs';
import { normcase, toPlatformPath } from '../lib/paths.mjs';
import { relPosix } from '../lib/text.mjs';
import {
  AGY_CHUNK_RE, AGY_RULES_HEADER, SHARED_TIER_RE, agyChunkFiles, carriersFor, gateCarrierText, globalHookStandingDown, hookProjectDir, isGlobalInstall, resolvePath, sovereignBypass,
} from './hosts.mjs';
import { isFile, isDir, sortPaths, listDir } from './hooks-prims.mjs';
import { gitRootOf } from '../core/gitref.mjs';
import { doneLine } from './done-checks.mjs';
import { ownershipLine } from './ownership-gate.mjs';

/**
 * `str(OSError)` — `[Errno N] strerror: 'filename'`, with the filename REPR'd.
 *
 * This is a compared string, not a log line: `cmd_context` prints it verbatim when an
 * eager entry is missing, so `ENOENT: no such file or directory, open '…'` (Node's
 * wording, Node's quoting, no errno) is a whole-line difference in that cell. Only the
 * codes a verb here can actually raise are mapped; anything else falls back to Node's
 * message, which is at least honest about being different.
 */
const _ERRNO = {
  ENOENT: [2, 'No such file or directory'],
  EACCES: [13, 'Permission denied'],
  EISDIR: [21, 'Is a directory'],
  ENOTDIR: [20, 'Not a directory'],
  EPERM: [1, 'Operation not permitted'],
};

function asOsError(e, filename) {
  const hit = _ERRNO[e && e.code];
  if (!hit) return String((e && e.message) || e);
  // The `[Errno N] text: 'file'` shape this hook has always printed: the filename is quoted,
  // so a Windows path comes out with its backslashes doubled.
  return `[Errno ${hit[0]}] ${hit[1]}: ${JSON.stringify(filename).replace(/^"|"$/g, "'")
    .replace(/\\"/g, '"')}`;
}

/**
 * `fnmatch.fnmatch(name, pattern)` — case-folded on Windows on BOTH sides, and `*` matches
 * a separator (it is shell-glob semantics, not path-glob: `docs/*.md` really does select
 * `docs/nested/deep.md`, in both implementations).
 * Not shared with `js/inspect/scorecard.mjs`'s `fnmatch`, which lowercases on every OS and has no `[...]` class.
 */
function fnmatch(name, pattern) {
  return fnTranslate(normcase(pattern)).test(normcase(name));
}

function fnTranslate(pat) {
  let out = '';
  for (let i = 0; i < pat.length; i += 1) {
    const c = pat[i];
    if (c === '*') { out += '[\\s\\S]*'; continue; }
    if (c === '?') { out += '[\\s\\S]'; continue; }
    if (c === '[') {
      let j = i + 1;
      if (pat[j] === '!') j += 1;
      if (pat[j] === ']') j += 1;
      while (j < pat.length && pat[j] !== ']') j += 1;
      // An unterminated `[` is a LITERAL bracket (fnmatch semantics), not an error.
      if (j >= pat.length) { out += '\\['; continue; }
      let body = pat.slice(i + 1, j).replaceAll('\\', '\\\\');
      if (body.startsWith('!')) body = `^${body.slice(1)}`;
      out += `[${body}]`;
      i = j;
      continue;
    }
    out += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^(?:${out})$`);
}

// Kept in step with adapters/opencode/plugins/geneseed-context.js.
const EAGER_ROOT = ['AGENTS.md', 'AGENT.md', 'CLAUDE.md', '.cursorrules',
  'README.md', 'README.adoc', 'CONTRIBUTING.md', 'CONTRIBUTING.adoc', 'user-rules.md', 'PROFILE.md'];
// Beside a `user-rules.md`, the files no session reads: the retired rules and the amended rules'
// earlier text (`RETIRED_RULES_FILE`, `RULES_HISTORY_FILE` in js/build/rule-decide.mjs, which the
// hook path does not import; tests/unit/harness.test.mjs holds the two equal, and the plugin's copy).
const NEVER_LOADED = new Set(['user-rules-retired.md', 'user-rules-history.md']);
// Project docs are Markdown or AsciiDoc: the document-project skill writes AsciiDoc when the
// user asks for it or the docs already are, so a loader blind to `.adoc` would hide those docs.
// Agent-runtime files (AGENTS.md, CLAUDE.md, specs) stay Markdown whatever the project uses.
const DOC_EXT = new Set(['.md', '.adoc']);
const isDoc = (name) => DOC_EXT.has(path.extname(name).toLowerCase());
const LAZY_DIRS = ['docs', 'doc', 'documentation', 'architecture', 'adr', 'ADR'];
const EXCLUDE_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'vendor', '.next',
  'target', '.venv', '__pycache__', '.opencode', '.harness']);

// The root instruction file a host already loads by itself. Injecting it again pays the
// whole harness twice per session — and was doing exactly that until 2026-09: every hooked
// host had its own root in EAGER_ROOT. Other tools' roots stay eager (a repo carrying a
// hand-written AGENTS.md is worth showing Claude Code); only the host's OWN is dropped.
// The OpenCode context plugin carries the same rule for AGENT.md/AGENTS.md/CLAUDE.md.
// OpenClaude's root file is AGENTS.md, or CLAUDE.md when AGENTS.md is absent — resolved
// per repo in `discoverContext`, since which one it loads depends on what is on disk.
export const NATIVE_ROOT = {
  claude: ['CLAUDE.md'], bob: ['AGENTS.md'],
  openclaude: ['AGENTS.md', 'CLAUDE.md'],
  antigravity: ['AGENTS.md'],
};
// An `@AGENTS.md` import in a CLAUDE.md: whitespace on both sides, so a `code span` is no import.
const AGENTS_IMPORT_RE = /(^|\s)@(\.\/)?AGENTS\.md(?=\s|$)/m;

/**
 * Does Claude Code load this repo's AGENTS.md by itself? Yes when CLAUDE.md imports it (fenced
 * blocks and HTML comments do not import), on any version. Yes when the repo has no CLAUDE.md, from 2.1.277 on.
 *
 * The version comes from `AI_AGENT`, which Claude Code sets for its hooks as
 * `claude-code_2-1-302_harness` (CLI) or `claude-code_2-1-317_agent` (desktop). Observed 2026-11-05,
 * and undocumented: when it is absent or reads otherwise the answer is no, and the hook keeps
 * injecting, because a duplicate costs tokens and a miss loses the doc.
 */
function claudeLoadsAgents(root) {
  let claudeMd = null;
  try { claudeMd = readText(path.join(root, 'CLAUDE.md')); } catch { /* none at the root */ }
  if (claudeMd !== null) return AGENTS_IMPORT_RE.test(claudeMd.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|<!--[\s\S]*?-->/g, ''));
  if (isFile(path.join(root, '.claude', 'CLAUDE.md'))) return false;
  const v = /^claude-code_(\d+)-(\d+)-(\d+)/.exec(process.env.AI_AGENT || '');
  if (!v) return false;
  const [major, minor, patch] = v.slice(1).map(Number);
  return (major - 2 || minor - 1 || patch - 277) >= 0;
}

// An `@path` import in a CLAUDE.md, after whitespace as `AGENTS_IMPORT_RE` has it; `\ ` escapes a space.
const IMPORT_RE = /(^|\s)@((?:\\ |\S)+)/gm;

/**
 * The files a Claude Code root file imports, each resolved and normcased: `~/` from the home
 * directory, any other relative path from the importing file's own directory (Claude Code docs,
 * /en/memory). Fenced blocks, code spans and HTML comments import nothing, as there. Read off the
 * carrier text the hook already holds, so it costs no file read.
 */
export function claudeImports(file, text) {
  const found = new Set();
  if (!file || !text) return found;
  const body = text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|<!--[\s\S]*?-->|`[^`\n]*`/g, '');
  for (const m of body.matchAll(IMPORT_RE)) {
    const spec = m[2].replace(/\\ /g, ' ');
    const abs = spec.startsWith('~/') ? path.join(os.homedir(), spec.slice(2)) : path.resolve(path.dirname(file), spec);
    found.add(normcase(path.resolve(abs)));
  }
  return found;
}

/**
 * `session` without each user-rules layer the Claude Code carrier imports (review B1(b)): Claude
 * then loads that file whole, at user level with no dialog, and the hook would print it twice.
 * As `claudeLoadsAgents` does for AGENTS.md, the answer is read at session start from the file
 * Claude loads, never decided at emit: a block the user edited, or a layer created after the
 * emit, stays on the hook path. Claude Code only (`host` null or `claude`): OpenClaude's handling
 * of an `@` import is unverified, so it keeps every layer. PROFILE and MEMORY are never imported
 * (an import gives a file an instruction file's authority) and always stay here, framed as data.
 */
/**
 * THE ONE TABLE of the sub-agent types (a SubagentStart payload's `agent_type`) known to load
 * CLAUDE.md, and so each user-rules layer it imports (review F7). Claude Code docs, /en/sub-agents
 * ("What loads at startup", read 2026-12-18): a non-fork sub-agent's initial context holds "every
 * level of the CLAUDE.md hierarchy the main conversation loads"; "The built-in Explore, Plan, and
 * `web-fetch` agents skip this", and so does any agent whose definition sets `omitClaudeMd`. An
 * allowlist of the built-ins the page lists that are not on that skip list: a custom type may set
 * `omitClaudeMd`, which the payload does not show. A type off the table, or none, keeps every
 * layer: a copy too many costs tokens, a missing one costs the rules. Case-sensitive, as the
 * payload spells it. Residual gap: a user agent that overrides one of these names and sets
 * `omitClaudeMd: true` loses the imported layers.
 */
export const CLAUDE_MD_AGENTS = new Set(['general-purpose', 'claude', 'statusline-setup', 'claude-code-guide']);

function withoutImported(session, host, carrierFile, carrierText) {
  if (host !== null && host !== 'claude') return session;
  const imported = claudeImports(carrierFile, carrierText);
  if (!imported.size) return session;
  return session.filter((s) => path.basename(s.abs) !== 'user-rules.md'
    || !imported.has(normcase(path.resolve(s.abs))));
}

/**
 * A user-rules file as Claude Code's `@` import loads it: whole, the seed preamble and each rule's
 * `source:` kept, CRLF folded; null when it will not read (user decision Q3, 2026-12-21).
 */
export function rawRulesText(abs) {
  try { return readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, ''); } catch { return null; }
}

/**
 * The files a Claude Code install's carrier imports (`claudeImports`), for a reader that is not the
 * hook: `geneseed doctor` and the console. `hookRoot` is the install's folder, as the hook gets it.
 */
export function claudeCarrierImports(hookRoot) {
  const [file, text] = installCarrierFile(hookRoot, 'claude');
  return claudeImports(file, text);
}

/**
 * `layers` with `loaded` set on each one the host loads whole (user decision Q3, 2026-12-21): on
 * Claude Code (`host` null or `claude`, as `withoutImported` reads it), a layer the carrier
 * imports is the raw file there, seed preamble and sources in, and its file total counts that.
 * Every other host gets the injected text (this hook, the OpenCode plugin, or a rules copy built
 * from `sessionText`), and its layers stay as they are. The rules themselves are still read from
 * `text`: a rule's budget counts its body, which the import does not change.
 */
export function loadedLayers(layers, host, carrierFile, carrierText) {
  if (host !== null && host !== 'claude') return layers;
  const imported = claudeImports(carrierFile, carrierText);
  if (!imported.size) return layers;
  return layers.map((l) => (imported.has(normcase(path.resolve(l.abs)))
    ? { ...l, loaded: rawRulesText(l.abs) ?? l.text } : l));
}

// The whole payload's budget, in characters. Claude Code does not hand a hook's stdout to the
// model past 10 000 characters: it saves the output to a file and the model sees the path and a
// preview of the first 2 000 characters, so everything after the cut is lost without a word. The
// hooks reference documents that cap, per JSON field and on plain stdout measured whole
// (https://code.claude.com/docs/en/hooks#json-output, read 2026-12-18); it was first observed
// 2026-10 (a 25.6 KB and a 16.5 KB SessionStart output, both persisted). The 9 000
// below keeps a margin under that cap. The old 48 KB eager budget never bound — the host's cap always cut first.
// Priority inside the budget: session files (the user's own), then eager docs (whole, or
// listed lazy), then the lazy listing, folded per directory and cut with a count. The user-rules
// layers spend first, the project layer before the host's and the host's before the shared one
// (`rulesText`), so the shared tail is what the budget cuts first. The other session files spend
// next, in `SESSION_FILES` order, each leaving the floor of the floor files after it.
//
// THE ONE TABLE of budgets per host (`budgetFor` reads it). 9 000 where the host cuts a longer hook
// output, or where nobody has read that it does not. OpenClaude does not: 0.39.0 (`dist/cli.mjs`,
// read not run) wraps a SessionStart hook's plain stdout whole in one system reminder, and pushes a
// SubagentStart `additionalContext` whole; its only 10 000 cut (`MAX_HOOK_OUTPUT_LENGTH`) is on
// UserPromptSubmit, a verb this hook does not print on. Its 20 000 is the user's whole tier measured
// untruncated (13 151 characters, 2026-12-18) with room for its growth and the repo's docs (review F2,
// user decision Q5 a). Bob documents no cap either, but nobody has read its source for one, and its
// global install already carries the rules in a copy. A missing host reads as `claude`.
export const HOOK_BUDGET = Object.freeze({ claude: 9000, bob: 9000, openclaude: 20000, antigravity: 9000 });
export const OUTPUT_BUDGET = HOOK_BUDGET.claude;
// A positive whole number of characters, at most the host's table value: `GENESEED_CONTEXT_BUDGET`
// can only lower a budget, so it can never reopen a host's cap.
const BUDGET_RE = /^\d+$/;

/** The budget of `host` (null reads as claude), lowered by `$GENESEED_CONTEXT_BUDGET` when it is valid. */
export function budgetFor(host) {
  const table = HOOK_BUDGET[host || 'claude'] ?? OUTPUT_BUDGET;
  const raw = (process.env.GENESEED_CONTEXT_BUDGET || '').trim();
  const asked = BUDGET_RE.test(raw) ? Number(raw) : 0;
  return asked > 0 ? Math.min(asked, table) : table;
}
// The profile and the memory map are never the files the budget leaves out first (review F2): each
// holds back what it needs, up to `SESSION_FLOOR` characters, head and blank line included, from
// the rules and from every file that spends before it. The rules outrank both (rank 2 against 6),
// so the floor is small: 1 000 per layer (the profile has one, the memory map one per tier layer),
// held back only as far as the layer needs it. A sub-agent's payload holds neither, so it holds
// nothing back.
const FLOOR_FILES = new Set(['PROFILE.md', 'memory/MEMORY.md']);
const SESSION_FLOOR = 1000;
// The most the lazy listing may hold back from the session files and eager docs. It holds back
// only what the real listing needs (`projectNeed`), up to this.
const LAZY_RESERVE = 1500;
// A directory with this many undescribed lazy files is listed once, with its count.
const LAZY_FOLD_AT = 3;
// The OpenCode plugin's vault walk bounds: `MAX_DEPTH` and `MAX_FILES_SCANNED`.
const WIKI_MAX_DEPTH = 6;
const WIKI_MAX_FILES = 2000;
// Kept back so a listing can still say what exists: from a wiki's eager notes, and at the end of
// the payload from the line per session file the budget left out.
const LIST_RESERVE = 500;
// What a line costs against the budget: its characters plus a terminator counted as two,
// because stdout goes out as \r\n on Windows — a 144-line listing overran by 137 before this.
// Multi-line text pays one more per inner line break, for the same reason.
const cost = (s) => s.length + (s.match(/\n/g) || []).length + 2;
// How a listing marks an eager file the budget kept out; `renderPayload` reads it back in a wiki.
const OVER_BUDGET = ' (eager, but over the session budget — read on demand)';

// The files the root instruction file names for session start, relative to the HARNESS dir
// (`--root`: `.claude/`, `.bob/`, a global config dir) — not to the repo root discovery walks,
// which is why none of them reached a hooked host before 2026-10. Injected here so the read does
// not depend on the model remembering it. `context.json` is not in the list: it is a manifest,
// honoured by `resolveContextSets` (the harness dir is its last candidate). The OpenCode
// context plugin carries the same list, minus the wiki it renders in a block of its own.
const SESSION_FILES = ['user-rules.md', 'PROFILE.md', 'geneseed-wiki.jsonc', 'memory/MEMORY.md',
  'notebook/NOTEBOOK.md'];
// One writer each: a non-seed host copy replaces the shared one. The others concatenate, shared
// first, so a host rule reads after the shared rule it narrows.
const WHOLE_FILES = new Set(['PROFILE.md', 'geneseed-wiki.jsonc']);
// SHA-256 of each seed body in `js/build/stubs.mjs` (`SESSION_SEEDS`), CRLF folded. A file still
// byte-identical to its seed says nothing, so it is skipped rather than injected as noise.
// Hashes, not an import: stubs.mjs pulls in the build's writers, which a session start has no
// use for. tests/unit/claude.test.mjs gates this set, and the plugin's copy, against the seeds.
const SEED_SHA256 = new Set([
  '5c2e92fb1acde041e02d9ebf158460d8ff7a07cbc2b447859631604610130721', // user-rules.md
  '29e012c3c4349ea62a9082cbd04bb25599a0ec280d62c33f6e10742809471816', // PROFILE.md
  '3a82c78ccc5d745033c16c354f5eda9d79350c704e9da8d605d380fb1e108d7a', // geneseed-wiki.jsonc
  // The wiki seed before the rename: the build renames an untouched one byte for byte.
  LEGACY_WIKI_SEED, // wiki.jsonc (legacy)
  '99c786049c260f6baf7aec68a5c0f59907861afe9b867da009440613bdddb907', // MEMORY.md
  '9acb5c9d9cb5dac572104480f05b48cc144e676869bd60e86d8a15b1f6308184', // NOTEBOOK.md
]);
export { SESSION_FILES, SEED_SHA256 };

// A topic line of the memory map (`js/hosts/memory-files.mjs` writes it) and its fact count.
const MAP_COUNT_RE = /^- \[([^\]]*)\]\(topics\/[^)]+\.md\) — (\d+) facts?$/;
const CURATE_NUDGE = '[memory] Facts sit in misc: offer the user to dispatch the memory-curator agent '
  + 'to re-topic and archive them.';
export { CURATE_NUDGE };

/**
 * The one-line curation nudge for a memory map, or ''. Read off the map's own counts, so it
 * costs no extra file read on the hook path. The one trigger is a fact filed under `misc`, which a
 * curation pass clears. The size of a topic no longer fires it (D23): a migrated store files by
 * `type`, so a 500-fact store holds topics of about 125 facts on its first day, and a user who did
 * nothing would be nagged at once; search is the way into a large topic. A store document is never
 * `misc` (`isReservedStem`), so `ARCHIVE-INDEX.md` cannot raise it either.
 * The OpenCode context plugin carries the same rule (parity gated in tests/unit/claude.test.mjs).
 */
export function memoryNudge(map) {
  for (const line of map.split('\n')) {
    const m = MAP_COUNT_RE.exec(line.trim());
    if (m && m[1] === 'misc') return CURATE_NUDGE;
  }
  return '';
}

// The one context line for a project that names no runtime; the OpenCode context plugin carries
// the same text (tests/plugins/context_done.test.mjs holds the two equal).
const FLOOR_LINE = 'Runtime floor: package.json declares no engines — name the supported runtime before you '
  + 'add a dependency or a language feature.';

/**
 * `FLOOR_LINE` when the git root's package.json is a JSON object with no `engines` field, else
 * null: no file, invalid JSON, or `engines` present (even empty). It reads the file itself:
 * `inferDoneChecks` skips that read for a project with a done list, and an install with the done
 * gate off never reaches it, so sharing it would tie this line to the done gate.
 *
 * shortcut: package.json only — pom.xml (`maven.compiler.release`), pyproject.toml
 * (`requires-python`) and go.mod (`go`) are not read. Add one when a session in such a repo adds
 * something its runtime cannot run.
 */
function runtimeFloorLine(root) {
  let pkg;
  try { pkg = JSON.parse(readText(path.join(root, 'package.json'))); } catch { return null; }
  return pkg && typeof pkg === 'object' && !Array.isArray(pkg) && pkg.engines === undefined ? FLOOR_LINE : null;
}

// ---- rules preamble twin: BEGIN — adapters/opencode/plugins/geneseed-context.js carries everything
// down to the END marker verbatim, with `export ` dropped (node tests/twins.mjs --write keeps it).

/**
 * SHA-256 of the `user-rules.md` seed with its trailing newlines trimmed: the explanation every
 * rules file starts with, until its owner edits it. Hashed, not imported, for `SEED_SHA256`'s
 * reason; tests/unit/claude.test.mjs derives it from `SESSION_SEEDS`.
 */
export const RULES_PREAMBLE_SHA256 = 'd6973e837c9bf25b50ce068832ceef0a5e5ed2b5931c2c488428ad68aad758c3';
// A rule's heading, at column 0: the seed's own example (`    ## R1 — …`) is indented.
const RULE_HEADING_RE = /^## R\d+\b/m;

/**
 * `text` from its first rule on, when the text above that rule is still the seed's, byte for byte
 * once CRLF is folded: the seed explains the file to its owner, and it cost 1 331 of 4 474
 * characters at every session and sub-agent start. Any prose the owner wrote above the rules stays.
 */
export function withoutRulesPreamble(text) {
  const rule = RULE_HEADING_RE.exec(text);
  const head = rule ? text.slice(0, rule.index).replace(/\n+$/, '') : null;
  return head !== null && createHash('sha256').update(head).digest('hex') === RULES_PREAMBLE_SHA256
    ? text.slice(rule.index) : text;
}

// A rule's metadata line, at column 0: `(scope: … | source: … [| trial until: DATE])`. Lazy `.*?`
// then an optional trial tail then `)` at line end, so a `)` or `|` inside the quoted words of a
// source cannot end the match early.
const RULE_META_RE = /^\(scope: ([^|\n]*?) \| source: .*?( \| trial until: [^|)\n]*)?\)$/gm;

/**
 * `text` with each rule's `source: …` dropped from its metadata line. `scope:` decides which
 * repositories the rule binds and `trial until:` when it lapses, so both change how the rule
 * applies and stay. `source:` is audit metadata (who said it, when, in their words) that the user's
 * file keeps and the model does not need to obey the rule: it was 12% of a real rules file.
 * Only the injected rendering is shortened, never the file.
 */
export function withoutRuleSources(text) {
  return text.replace(RULE_META_RE, (_, scope, trial) => `(scope: ${scope}${trial ?? ''})`);
}

/**
 * The user rules' budgets, the one home of each figure (user decisions G1, G3, G10, 2026-12-21):
 * `geneseed doctor`, the session's `[rules-sweep]` line and the console's Rules page read them here, and
 * the rule Rite names them in words. `ruleChars`: a rule's body, heading and metadata line off, in
 * code points; past it, the detail belongs in the skill that uses it. `fileChars`: one layer as a
 * session loads it: as injected (seed preamble and sources dropped), or the raw file where Claude
 * Code imports it (`loadedLayers`). `sweepDays`: a rule-curator sweep older than
 * this is due. `alike`: two rules whose content words overlap this much (Jaccard) look alike. 0.4
 * because the user's 15 real rules peak at 0.22 (two worktree rules that cite each other), and a
 * reworded duplicate scores 0.5 or more (tests/unit/rule_budget.test.mjs holds both cases).
 * `alikeRules`: past this many rules across the layers the pair check is skipped and said so, since
 * it compares every pair at SessionStart and a project's `user-rules.md` is not the user's to keep
 * short (1 000 rules took 7.6 s before each rule was tokenised once). `alikeWords`: a rule with fewer
 * content words is never scored, since two short opposites share all of theirs ("Tabs: use tabs
 * always" against "Tabs: never tabs" scored 1.0). 5, not 6: a reworded duplicate of a one-line rule
 * ("Run the suite before a push", in the test) has 5.
 */
export const RULE_BUDGET = Object.freeze({ ruleChars: 400, fileChars: 8000, sweepDays: 30, alike: 0.4, alikeRules: 100, alikeWords: 5 });
// Where the last rule-curator sweep is dated, under the machine tier: `{ "swept": "YYYY-MM-DD" }`.
export const RULE_SWEEP_FILE = 'notes/rule-sweep.json';
// A rules file's key in that record's `sizes`: resolved, and on Windows `\`-separated and lower-cased,
// as `normcase` (js/lib/paths.mjs) spells it, which the stamp's writer uses.
export const ruleFileKey = (p) => {
  const s = path.resolve(p);
  return process.platform === 'win32' ? s.replaceAll('/', '\\').toLowerCase() : s;
};
const RULE_BLOCK_RE = /^## R(\d+)[ \t]*[—–-]+[ \t]*(.*?)[ \t]*$/;
// `parseRules`' metadata line (js/hosts/memory-files.mjs): parentheses holding a known key.
const RULE_KEYS_RE = /^\((?:[^|]*\|)*?[ \t]*(?:scope|source|trial until)[ \t]*:.*\)[ \t]*$/i;
const RULE_TRIAL_RE = /\btrial until:[ \t]*(\d{4}-\d{2}-\d{2})/i;

/**
 * Each `## R<n> — Title` block of a rules text: `{ id, title, body, chars, trial }`. The body is
 * what follows the heading and its metadata line, trimmed, as `parseRules` reads it; this copy
 * exists because the OpenCode plugin cannot import that file.
 */
export function ruleBlocks(text) {
  const out = [];
  let cur = null;
  for (const line of String(text).replace(/\r\n/g, '\n').split('\n')) {
    const head = RULE_BLOCK_RE.exec(line);
    if (head || line.startsWith('## ')) {
      cur = head ? { id: Number(head[1]), title: head[2], meta: '', lines: [] } : null;
      if (cur) out.push(cur);
    } else if (cur && !cur.meta && !cur.lines.some((l) => l.trim()) && RULE_KEYS_RE.test(line.trim())) {
      cur.meta = line.trim();
    } else if (cur) cur.lines.push(line);
  }
  return out.map(({ id, title, meta, lines }) => {
    const body = lines.join('\n').trim();
    return { id, title, body, chars: [...body].length, trial: RULE_TRIAL_RE.exec(meta)?.[1] ?? '' };
  });
}

// Words of four letters or more that say what a rule is about: the glue every rule shares is out.
const RULE_STOP_WORDS = new Set(('that this with from when then than into only their them they what which '
  + 'before after never each every rule rules user your must does have been will there where also same '
  + 'other about over under while once more most some such both just like make made gives keep keeps '
  + 'says said always unless until here').split(' '));
const ruleWords = (s) => new Set((s.toLowerCase().match(/\p{L}[\p{L}\p{N}-]{3,}/gu) || [])
  .filter((w) => !RULE_STOP_WORDS.has(w)));

const wordsOf = (r) => ruleWords(`${r.title} ${r.body}`);
function jaccard(x, y) {
  if (x.size < RULE_BUDGET.alikeWords || y.size < RULE_BUDGET.alikeWords) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  const union = x.size + y.size - shared;
  return union ? shared / union : 0;
}

/**
 * What the budgets find in the rules layers `[{ label, text, loaded }]`: `text` as the context hook injects
 * it, which the rules are read from; `loaded`, when given, is what the host loads of the file (the raw
 * file, on Claude Code, for a layer its CLAUDE.md imports), which the file total counts.
 * `today` and `swept` are `YYYY-MM-DD` dates, passed in so a test pins them; an empty `today`
 * checks no date, and no `swept` (no sweep recorded) is never stale, so a fresh install is not
 * told to sweep two rules. `alikeSkipped` is the rule count when it is past `alikeRules`, else 0.
 * `sizes` is the sweep record's byte size of each file it covered (`ruleFileKey` to bytes), and a
 * layer may carry its `key` and current `bytes`: the sweep is `recent` only while no layer grew past
 * its recorded size and none is new since (user review, 2026-12-21), so a rule added after the sweep
 * asks again, while the compressions it proposed, applied after it, do not. A record with no `sizes`
 * (written by hand where no hook stamps it) is judged by its date alone.
 */
export function rulesFindings(layers, { today = '', swept = null, sizes = null } = {}) {
  const files = [];
  const over = [];
  const lapsed = [];
  const all = [];
  for (const { label, text, loaded } of layers) {
    const chars = [...String(loaded ?? text)].length;
    if (chars > RULE_BUDGET.fileChars) files.push({ label, chars });
    for (const r of ruleBlocks(text)) {
      const rule = { ...r, label };
      all.push(rule);
      if (r.chars > RULE_BUDGET.ruleChars) over.push(rule);
      if (today && r.trial && r.trial < today) lapsed.push(rule);
    }
  }
  const alike = [];
  const alikeSkipped = all.length > RULE_BUDGET.alikeRules ? all.length : 0;
  const words = alikeSkipped ? [] : all.map(wordsOf);
  for (let i = 0; i < words.length; i += 1) {
    for (let j = i + 1; j < words.length; j += 1) {
      const score = jaccard(words[i], words[j]);
      if (score >= RULE_BUDGET.alike) alike.push({ a: all[i], b: all[j], score });
    }
  }
  const age = today && swept ? (Date.parse(today) - Date.parse(swept)) / 86400000 : 0;
  const covered = !sizes || layers.every((l) => l.key === undefined
    || (Number.isFinite(sizes[l.key]) && Number(l.bytes) <= sizes[l.key]));
  const recent = Boolean(today && swept) && age <= RULE_BUDGET.sweepDays && covered;
  return { files, over, lapsed, alike, alikeSkipped, stale: age > RULE_BUDGET.sweepDays, recent, swept };
}

/**
 * The session's one `[rules-sweep]` line, or '': a layer over its total, a lapsed trial, two rules that
 * look alike, or a stale sweep. A rule over its own budget does not fire it: `geneseed doctor` and
 * the console name those, and most sets hold a few. A sweep within `sweepDays` (`recent`) silences
 * the total and the look-alike pairs too: the user has seen them and kept the set, so asking every
 * session is a nag (as D23 stopped the memory line for a topic's size, user decision Q2,
 * 2026-12-21); a lapsed trial is a date, new since that sweep, and still fires. At most four
 * reasons, then a count.
 */
export function rulesNudge(found) {
  const tag = (r) => `R${r.id}${r.label ? ` (${r.label})` : ''}`;
  const seen = found.recent === true;
  const why = [
    ...(seen ? [] : found.files.map((f) => `${f.label || 'user-rules.md'} loads ${f.chars} characters, over ${RULE_BUDGET.fileChars}`)),
    ...found.lapsed.map((r) => `${tag(r)}'s trial ended ${r.trial}`),
    ...(seen ? [] : found.alike.map((p) => `${tag(p.a)} and ${tag(p.b)} look alike`)),
    ...(found.stale ? [`the last rule sweep was ${found.swept}`] : []),
  ];
  if (!why.length) return '';
  const shown = why.slice(0, 4).join('; ') + (why.length > 4 ? `; ${why.length - 4} more` : '');
  return `[rules-sweep] ${shown}: offer the user to dispatch the rule-curator agent to sweep the user rules.`;
}
// ---- rules preamble twin: END

/**
 * How alike two rules read: the Jaccard overlap of their title and body content words, 0 to 1.
 * Outside the twin: the plugin scores pairs through `rulesFindings` only.
 */
export function ruleLikeness(a, b) {
  return jaccard(wordsOf(a), wordsOf(b));
}

/** A session file's text, CRLF-folded and trimmed; null when missing, unreadable or still its seed. */
export function sessionText(abs) {
  if (!isFile(abs)) return null;
  let text;
  try { text = readFileSync(abs, 'utf8').replace(/\r\n/g, '\n'); } catch { return null; }
  if (SEED_SHA256.has(createHash('sha256').update(text).digest('hex'))) return null;
  const body = withoutRulesPreamble(text);
  return (path.basename(abs) === 'user-rules.md' ? withoutRuleSources(body) : body).replace(/\n+$/, '');
}

/** The machine tier's copy of a session file; null for what stays per host (the notebook). */
function tierFile(rel) {
  let tier;
  try { tier = sharedPaths(); } catch { return null; }   // no home: the host layer still loads
  return {
    'user-rules.md': tier.rules,
    'PROFILE.md': tier.profile,
    'geneseed-wiki.jsonc': tier.wiki,
    'memory/MEMORY.md': path.join(tier.memory, 'MEMORY.md'),
  }[rel] ?? null;
}

/**
 * The `host` a caller outside the hook passes for an install of `host`: what its emitted command
 * says, and Claude's carries no `--host` (`hookGroups`).
 */
export const emittedHost = (host) => (host === 'claude' ? null : host);

/**
 * Only a global install of THIS host reads the tier, as the OpenCode plugin's `readsTier` has it
 * (it answers for OpenCode alone). The host is the one the emitted hook passed: an emit from before
 * `--host` names none (null), and then any host's global qualifies. One that cannot tell stays on
 * its own layer.
 */
const readsTier = (hookRoot, host) => isGlobalInstall(host, hookRoot);

/**
 * Does this PROJECT install read the machine tier? Its carrier says `Shared tier: on`, and no
 * global hook is already injecting it: under `$GENESEED_STACK_GLOBAL` the global hook does not
 * stand down (`globalHookStandingDown`), so a second tier here would be a double. Without the
 * flag the global hook stands down for a wired project, and this hook is the only injector.
 * A project with the option off reads no tier, as before. `carrier` is `installCarrier`'s text.
 */
function projectReadsTier(carrier) {
  if (process.env.GENESEED_STACK_GLOBAL) return false;
  return SHARED_TIER_RE.test(carrier);
}

/**
 * How many items of the fold's ledger still wait for the user: a drafted rule, or a file with two
 * versions. The fold writes them, and nothing else would say so. Unreadable counts as none: this is a
 * reminder, and the fold itself reports a broken ledger.
 */
export function pendingDrafts() {
  try {
    const { items } = JSON.parse(readFileSync(sharedPaths().foldState, 'utf8'));
    return Object.values(items ?? {}).filter((i) => i?.state === 'pending').length;
  } catch { return 0; }
}

/** The session's reminder of them, or null. The OpenCode context plugin's `draftLine` is its twin. */
function draftLine() {
  const n = pendingDrafts();
  return n ? `[drafts] ${n} drafted item${n === 1 ? '' : 's'} in user-rules.draft.md wait${n === 1 ? 's' : ''} for the user's decision (the rule skill or the web console).` : null;
}

/** Today, LOCAL: a trial date is the user's calendar day, not UTC's. */
export function localDay(d = new Date()) {
  const p2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/**
 * The last rule-curator sweep (`RULE_SWEEP_FILE`): `{ swept, sizes }`, the date or null (none recorded,
 * unreadable, or not a date) and the byte size of each file it covered, or null for a record without.
 */
export function lastRuleSweepRecord() {
  try {
    const { swept, sizes } = JSON.parse(readFileSync(path.join(sharedPaths().root, RULE_SWEEP_FILE), 'utf8'));
    const day = typeof swept === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(swept) ? swept : null;
    return { swept: day, sizes: day && sizes && typeof sizes === 'object' && !Array.isArray(sizes) ? sizes : null };
  } catch { return { swept: null, sizes: null }; }
}

/** The date of the last rule-curator sweep, or null (`lastRuleSweepRecord`). */
export function lastRuleSweep() {
  return lastRuleSweepRecord().swept;
}

/**
 * The session's `[rules-sweep]` line over the user-rules layers `userRuleLayers` reads, or null. Read
 * from the files, not from the payload: on Claude Code an imported layer leaves the payload, and
 * its rules still count. The OpenCode context plugin's `rulesLine` is its twin.
 */
function rulesLine(layers, today = localDay(), { swept, sizes } = lastRuleSweepRecord()) {
  const bytes = (abs) => { try { return statSync(abs).size; } catch { return 0; } };
  const named = layers.map((s) => ({ label: s.label ? `${s.rel}, ${s.label}` : s.rel, text: s.text, loaded: s.loaded,
    key: ruleFileKey(s.abs), bytes: bytes(s.abs) }));
  return rulesNudge(rulesFindings(named, { today, swept, sizes })) || null;
}

/**
 * The characters the tier would add to a session: every changed-from-seed file the hook injects
 * from it. The `setup` prompt turns this into the token figure it shows beside the option.
 */
export function tierSessionChars() {
  let n = 0;
  for (const rel of SESSION_FILES) {
    const abs = tierFile(rel);
    const text = abs ? sessionText(abs) : null;
    if (text !== null) n += text.length;
  }
  return n;
}

/** A vault folder's `.md` notes, dot-folders skipped: a vault keeps its config and trash inside. */
function walkWiki(dir, depth = 1, acc = []) {
  if (depth > WIKI_MAX_DEPTH) return acc;
  let entries;
  // `withFileTypes`, as the OpenCode plugin: a link or junction is neither a folder nor a note.
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    if (acc.length >= WIKI_MAX_FILES) return acc;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!EXCLUDE_DIRS.has(e.name) && !e.name.startsWith('.')) walkWiki(full, depth + 1, acc);
    } else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) acc.push(full);
  }
  return acc;
}

/**
 * The manifest's wikis, ready to render: the OpenCode plugin's `wikiSets`, with the same walk
 * bounds and precedence. Folders apply first, so a file entry always overrides its folder's mode;
 * `exclude` prunes; a wiki whose root is missing is skipped. Null for a file that does not parse.
 */
function wikiSets(text) {
  const [data] = readJsonc(text);
  if (data === null) return null;
  const sets = [];
  for (const w of Array.isArray(data.wikis) ? data.wikis : []) {
    if (!w?.path || !isDir(w.path)) continue;
    const entries = (Array.isArray(w.entries) ? w.entries : []).filter((e) => e?.path && typeof e.path === 'string').map((e) => {
      const abs = path.isAbsolute(e.path) ? e.path : path.resolve(w.path, e.path);
      return { abs, load: e.load === 'lazy' || e.load === 'exclude' ? e.load : 'eager',
        description: e.description || '', dir: isDir(abs) };
    });
    const recs = new Map();
    for (const folders of [true, false]) {
      for (const e of entries.filter((x) => x.dir === folders)) {
        for (const note of e.dir ? walkWiki(e.abs) : [e.abs]) {
          if (e.load === 'exclude') { recs.delete(note); continue; }
          const description = (e.dir ? '' : e.description) || recs.get(note)?.description || '';
          recs.set(note, { path: note, load: e.load, description });
        }
      }
    }
    const notes = [...recs.values()].sort((a, b) => a.path.localeCompare(b.path));
    sets.push({ name: w.name || path.basename(w.path), root: w.path, desc: w.description || '',
      conventions: w.conventions || '', inbox: w.inbox || '',
      protected: Array.isArray(w.protected) ? w.protected : [],
      eager: notes.filter((n) => n.load === 'eager'), lazy: notes.filter((n) => n.load === 'lazy') });
  }
  return sets;
}

/**
 * The wikis as the OpenCode plugin prints them, inside `room`: header lines, eager notes whole, and
 * a lazy listing. A note that does not fit is listed instead, like an eager doc. Sized by `stat`
 * before it is read, so a whole-vault eager entry costs no read past the budget.
 */
function renderWiki(wikis, room) {
  const lines = [];
  let left = room;
  const add = (...ls) => { for (const l of ls) { lines.push(l); left -= cost(l); } };
  for (const w of wikis) {
    add(`--- wiki: ${w.name}${w.desc ? ` \u2014 ${w.desc}` : ''} (root: ${w.root}) ---`);
    if (w.conventions) add(`  conventions: ${w.conventions} (read before your first write there)`);
    if (w.inbox) add(`  inbox: ${w.inbox} (drop notes you cannot confidently file)`);
    if (w.protected.length) add(`  protected (never write): ${w.protected.join(', ')}`);
    add('');
    const demoted = [];
    for (const e of w.eager) {
      const head = `----- ${w.name}/${disp(e.path, w.root)}${e.description ? ` \u2014 ${e.description}` : ''} -----`;
      let text = null;
      try {
        if (cost(head) + statSync(e.path).size + cost('') <= left - LIST_RESERVE) text = readText(e.path);
      } catch (x) {
        add(head, `[context] MISSING eager file: ${asOsError(x, e.path)}`, '');
        continue;
      }
      if (text === null) demoted.push({ ...e, over: true });
      else add(head, text.replace(/\n+$/, ''), '');
    }
    if (w.lazy.length || demoted.length) {
      add('--- Lazy entries (load only when the task needs them) ---');
      add(...lazyLines([...demoted, ...w.lazy], w.root, left - cost('')), '');
    }
  }
  return lines.join('\n').replace(/\n+$/, '');
}

/**
 * One session entry per layer. The `(shared)` and `(host: …)` labels appear only when the tier has
 * a say in that file, so an install with an empty tier prints what it always printed. A wiki entry
 * keeps its `wiki` sets, for a render sized to the room `cmdContext` finds.
 */
function sessionEntry(rel, abs, text, label) {
  if (rel === 'geneseed-wiki.jsonc') {
    // The user edits this file by hand, and a throw here would lose the whole payload, rules included.
    try {
      const wiki = wikiSets(text);
      if (wiki !== null) return wiki.length ? { rel, abs, label, wiki, text: renderWiki(wiki, OUTPUT_BUDGET - LAZY_RESERVE) } : null;
    } catch { /* reported below, as a manifest that does not parse */ }
    return { rel, abs, label, text: `[context] ${abs} is not valid JSONC \u2014 no wiki loaded.` };
  }
  const nudge = rel === 'memory/MEMORY.md' ? memoryNudge(text) : '';
  return { rel, abs, label, text: nudge ? `${text}\n${nudge}` : text };
}

/**
 * The session files in force for `hookRoot`, changed from their seed, in `SESSION_FILES` order:
 * `{ rel, abs, text, label }` per layer. A global install, or a project built `--shared-tier on`,
 * reads the machine tier first, then its own host layer. `$GENESEED_WIKI` overrides the wiki declaration on both, as it does on OpenCode.
 * A missing or unreadable file is simply absent — this is best-effort context, never a gate.
 * `host` is what the emitted hook passes (`emittedHost`), null for none, which reads as claude.
 * `tier` is decided from the install when not given; an emit gives it, because the install's
 * markers are written after the render (the rules copy, `rulesCopyText`).
 */
export function sessionFiles(hookRoot, host = null, carrier = installCarrier(hookRoot, host), rels = SESSION_FILES,
  tier = readsTier(hookRoot, host) || projectReadsTier(carrier)) {
  const found = [];
  for (const rel of rels) {
    const wiki = rel === 'geneseed-wiki.jsonc';
    const pinned = wiki && process.env.GENESEED_WIKI && isFile(process.env.GENESEED_WIKI);
    const hostAbs = pinned ? process.env.GENESEED_WIKI
      : wiki ? WIKI_NAMES.map((n) => path.join(hookRoot, n)).find(isFile) ?? path.join(hookRoot, rel)
        : path.join(hookRoot, rel);
    const own = sessionText(hostAbs);
    const sharedAbs = tier && !pinned ? tierFile(rel) : null;
    const shared = sharedAbs ? sessionText(sharedAbs) : null;
    if (shared !== null && !(own !== null && WHOLE_FILES.has(rel))) {
      found.push(sessionEntry(rel, sharedAbs, shared, 'shared'));
    }
    if (own !== null) found.push(sessionEntry(rel, hostAbs, own, shared === null ? '' : `host: ${host || 'claude'}`));
  }
  return found.filter(Boolean);
}

/** `_disp` — relative to the repo root when it sits under it, else verbatim. */
function disp(pathStr, root) {
  // A path on another drive has no relative form, so it is printed as given. `path.relative`
  // would silently return an absolute path instead — a different string, not the same one.
  if (path.parse(path.resolve(pathStr)).root.toLowerCase()
      !== path.parse(path.resolve(root)).root.toLowerCase()) {
    return pathStr;
  }
  return relPosix(root, pathStr);
}


/**
 * Every doc under `dir`, following symlinks. An `EXCLUDE_DIRS` entry is pruned by name before
 * anything is read: filtering after the walk still traversed `docs/node_modules`. No such name
 * is a doc's name, so a file pruned with it was never listed. The dirent's own type answers for
 * a plain file or folder, so only a symlink (or a type the filesystem does not report) costs a
 * stat; there were two per entry before (review P1).
 */
function rglobDocs(dir, acc = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    if (EXCLUDE_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    const plain = e.isFile() || e.isDirectory();   // a symlink's dirent is neither
    if (plain ? e.isDirectory() : isDir(full)) rglobDocs(full, acc);
    else if (isDoc(e.name) && (plain ? e.isFile() : isFile(full))) acc.push(full);
  }
  return acc;
}

/**
 * `_discover_context` — the no-manifest path, mirroring the OpenCode context plugin.
 * Root entry docs are eager; other root docs (.md or .adoc), the doc trees and monorepo package
 * READMEs are lazy.
 */
export function discoverContext(root, host = 'claude') {
  const eager = new Map();
  const lazy = new Map();
  const native = host === 'openclaude' && isFile(path.join(root, 'AGENTS.md'))
    ? ['AGENTS.md'] : [...(NATIVE_ROOT[host] || [])];
  if (host === 'claude' && claudeLoadsAgents(root)) native.push('AGENTS.md');
  for (const full of sortPaths(listDir(root).map((n) => path.join(root, n)))) {
    if (!isFile(full)) continue;
    const name = path.basename(full);
    if (native.includes(name)) continue;
    if (EAGER_ROOT.includes(name)) eager.set(full, null);
    else if (isDoc(name) && !NEVER_LOADED.has(name)) lazy.set(full, null);  // retired rules and rule history are never loaded
  }
  for (const d of LAZY_DIRS) {
    const sub = path.join(root, d);
    if (!isDir(sub)) continue;
    for (const md of sortPaths(rglobDocs(sub))) {
      if (!eager.has(md) && !lazy.has(md)) lazy.set(md, null);
    }
  }
  for (const group of ['packages', 'apps']) {
    const base = path.join(root, group);
    if (!isDir(base)) continue;
    for (const pkg of sortPaths(listDir(base).map((n) => path.join(base, n)))) {
      if (!isDir(pkg) || EXCLUDE_DIRS.has(path.basename(pkg))) continue;
      for (const name of ['README.md', 'README.adoc']) {
        const readme = path.join(pkg, name);
        if (isFile(readme) && !eager.has(readme) && !lazy.has(readme)) lazy.set(readme, null);
      }
    }
  }
  return [
    [...eager.keys()].map((p) => ({ path: p, description: '' })),
    [...lazy.keys()].filter((p) => !eager.has(p)).map((p) => ({ path: p, description: '' })),
  ];
}

/**
 * `_resolve_context_sets` — an explicit manifest wins, `"extend": true` layers it on top
 * of discovery, and an empty stub falls through to pure discovery.
 *
 * `recs` is a Map, not an object: JS reorders integer-like keys on a plain object, and
 * these keys are absolute paths whose iteration order becomes the printed order.
 * @returns {[Array<{path: string, description: string}>, Array<{path: string, description: string}>, string]}
 */
export function resolveContextSets(root, hookRoot = null, host = 'claude') {
  let manifest = null;
  const env = process.env.GENESEED_CONTEXT;
  if (env && isFile(env)) {
    // `Path(env)`, and the label is printed — so the separators are folded exactly the
    // way `str(Path(...))` folds them, or the source line differs by every slash in it.
    manifest = toPlatformPath(env);
  } else {
    // The harness dir last: a repo's own manifest outranks the one seeded beside the install.
    for (const cand of [path.join(root, '.harness', 'context.json'),
      path.join(root, 'context.json'), ...(hookRoot ? [path.join(hookRoot, 'context.json')] : [])]) {
      if (isFile(cand)) { manifest = cand; break; }
    }
  }

  if (manifest === null) {
    const [e, l] = discoverContext(root, host);
    return [e, l, `auto-discovery [${root}]`];
  }

  let raw;
  try {
    raw = readText(manifest);
  } catch (e) {
    err(`[context] could not read ${manifest}: ${asOsError(e, manifest)}\n`);
    return [[], [], String(manifest)];
  }
  let entries;
  let extend;
  try {
    let data = JSON.parse(raw);
    // Valid JSON of the wrong SHAPE (null, a number, an array) is an empty manifest, not a
    // syntax error. The guard is written out rather than left to fall out of the language:
    // without it, `null.context` throws into the catch below and a file a user really does
    // hand-edit is reported as invalid JSON when it is not.
    data = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    entries = data.context || [];
    if (!Array.isArray(entries)) entries = [];
    extend = Boolean(data.extend);
  } catch {
    // The decoder's own message is not quoted: its wording and offset are engine details,
    // and V8 supplies no offset at all for the commonest shapes. Reporting the file is what
    // the user needs.
    err(`[context] ${manifest} is not valid JSON — no context was loaded `
      + '(fix the syntax, then re-run).\n');
    return [[], [], String(manifest)];
  }

  if (!entries.length && !extend) {
    const [e, l] = discoverContext(root, host);
    return [e, l, `auto-discovery [${root}] (empty ${path.basename(manifest)})`];
  }

  // A manifest inside the repo is the repo's content, and a cloned repo is untrusted: its
  // entries may not leave the repo root, or a hostile `context.json` prints `~/.ssh/id_rsa`
  // into the model's context as binding text. The check runs on the resolved path, so `..`,
  // an absolute path and a symlink or junction out of the repo are all caught. A manifest the
  // user chose — `$GENESEED_CONTEXT`, or the install's own outside the repo — names any path.
  const rootReal = resolvePath(root);
  const inside = (p) => {
    const rel = path.relative(rootReal, p);
    return !(rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel));
  };
  // `fromEnv`, not `env`: a `$GENESEED_CONTEXT` naming no file falls through to the repo's
  // manifest, which must stay confined.
  const fromEnv = Boolean(env && isFile(env));
  const confined = !fromEnv && inside(resolvePath(manifest));
  const withinRoot = (p) => inside(resolvePath(p));

  const recs = new Map();
  const put = (pathStr, load, desc) => {
    const prev = recs.get(pathStr);
    recs.set(pathStr, { path: pathStr, load, description: desc || (prev ? prev.description : '') });
  };

  if (extend) {
    const [de, dl] = discoverContext(root, host);
    for (const x of de) put(x.path, 'eager', '');
    for (const x of dl) put(x.path, 'lazy', '');
  }

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const raw = typeof entry.path === 'string' ? entry.path.trim() : '';
    if (!raw) continue;
    const load = entry.load === undefined ? 'eager' : entry.load;
    const desc = entry.description === undefined ? '' : entry.description;
    if (raw.includes('*')) {
      // A glob RECLASSIFIES files already known; it never pulls in new ones.
      for (const [pathStr, rec] of [...recs.entries()]) {
        if (fnmatch(disp(pathStr, root), raw)) put(pathStr, load, desc || rec.description);
      }
      continue;
    }
    const abs = path.isAbsolute(raw) ? raw : resolvePath(path.join(root, raw));
    if (confined && !withinRoot(abs)) {
      err(`[context] ${manifest}: skipped ${raw} — a repo's manifest may only name files inside the repo\n`);
      continue;
    }
    put(abs, load, desc);
  }

  const eager = [];
  const lazy = [];
  for (const r of recs.values()) {
    (r.load === 'eager' ? eager : lazy).push({ path: r.path, description: r.description });
  }
  return [eager, lazy, String(manifest)];
}

/**
 * Cut a session file at the last line break that fits `room` and say where the rest is. Only
 * session files are cut: they are the user's own rules, and half of them beats none. An eager
 * doc that does not fit is listed lazy instead — a README cut mid-section misleads.
 */
function capToRoom(text, room, where) {
  if (cost(text) <= room) return text;
  const marker = `\n[context] truncated (session budget) — read ${where}`;
  let cut = text.length;
  do cut = text.lastIndexOf('\n', cut - 1);
  while (cut > 0 && cost(text.slice(0, cut) + marker) > room);
  // Not one line fits: null, so the caller names the file on a `not injected` line instead of
  // printing a head with only the cut line under it.
  return cut > 0 ? `${text.slice(0, cut)}${marker}` : null;
}

/**
 * The lazy listing: a described entry gets its own line; undescribed entries sharing a parent
 * directory are folded into one `dir/ — N docs` line once there are LAZY_FOLD_AT of them (a
 * `docs/` tree of 186 files was 186 lines). Lines past `room` become one count line.
 */
function lazyLines(entries, root, room) {
  const byDir = new Map();
  for (const e of entries) {
    const dir = path.dirname(disp(e.path, root));
    // Root files stay listed one by one: there are few, and each name says what it is.
    if (e.description || e.over || dir === '.') continue;
    byDir.set(dir, (byDir.get(dir) || 0) + 1);
  }
  const lines = [];
  const folded = new Set();
  for (const e of entries) {
    const shown = disp(e.path, root);
    const dir = path.dirname(shown);
    if (!e.description && !e.over && byDir.get(dir) >= LAZY_FOLD_AT) {
      if (folded.has(dir)) continue;
      folded.add(dir);
      lines.push(`  - ${dir.replace(/\\/g, '/')}/ — ${byDir.get(dir)} docs`);
      continue;
    }
    const why = e.over ? OVER_BUDGET : '';
    lines.push(`  - ${shown}${e.description ? ` — ${e.description}` : ''}${why}`);
  }
  return fitLines(lines, room, (n) => `  - … ${n} more not listed (session budget)`);
}

/** As many of `lines` as fit `room`, and past that one line saying how many did not. */
function fitLines(lines, room, tailOf) {
  const kept = [];
  let used = 0;
  for (const [i, l] of lines.entries()) {
    const tail = tailOf(lines.length - i);
    if (used + cost(l) + (i < lines.length - 1 ? cost(tail) : 0) > room) {
      kept.push(tail);
      break;
    }
    kept.push(l);
    used += cost(l);
  }
  return kept;
}

/**
 * The text of this host's own carrier, or '' (armed). A global install keeps it in its config dir;
 * a project install keeps it in the repo, one level above the harness dir. The first candidate
 * that exists answers, as `firstCarrier` does.
 */
function installCarrierFile(hookRoot, host) {
  const base = readsTier(hookRoot, host) ? hookRoot : path.dirname(hookRoot);
  // Last, a plain bundle or git-clone harness dir keeps its AGENT.md in the dir itself.
  const found = [...carriersFor(host || 'claude').map((rel) => path.join(base, rel)), path.join(hookRoot, 'AGENT.md')];
  for (const file of found) {
    let text;
    try { text = readFileSync(file, 'utf8'); } catch { continue; /* next candidate */ }
    return host === 'antigravity' ? agyCarrier(file, text) : [file, text, gateCarrierText(file, text)];
  }
  return ['', '', ''];
}
const installCarrier = (hookRoot, host) => installCarrierFile(hookRoot, host)[1];

/**
 * Antigravity's whole carrier: chunk 1, the managed block of `AGENTS.md`, then every
 * `rules/geneseed-<n>.md` beside it in chunk order (2, 3, …, 10: by number, never by name), as
 * listed on disk, never a typed count. The split puts the gate markers wherever the byte cap falls,
 * and every build so far put them past chunk 1 (Gemini review F8), so a reader of `AGENTS.md` alone
 * saw none. `[file, text, gate]`: `text` the files whole, `gate` the part a switch may be read from
 * (`gateCarrierText`: the block of `AGENTS.md`, each chunk whole, as Geneseed writes all of it).
 */
function agyCarrier(file, text) {
  const own = AGY_CHUNK_RE.test(path.basename(file));
  const chunks = agyChunkFiles(file).map((f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } });
  const head = own ? [[text, text]] : [[text, gateCarrierText(file, text)]];
  const parts = [...head, ...chunks.map((c) => [c, c])];
  return [file, parts.map(([t]) => t).join('\n'), parts.map(([, g]) => g).join('\n')];
}

/**
 * The payload, what it spent against `OUTPUT_BUDGET`, and whether the budget `cut` content from it:
 * THE ONE WRITER of all three, so what the hook prints and what `sessionStartSize` reports cannot
 * differ. Cut means a session file truncated or left out, a wiki note or an eager doc listed
 * instead of injected; a lazy listing shortened is not, since it only names files. `heads` are the
 * lines above the session block; `root` places `eager` and `lazy`. Reads, never prints.
 */
const SESSION_TITLE = '=== SESSION FILES — your harness files, injected at session start '
  + '(untouched seeds skipped) ===';
// The line in place of the session block when the hook read an install and found no session file
// to inject (review F31): the carrier's **Session start** paragraph accepts it, so the model does
// not re-read files the hook already judged empty. It opens like SESSION_TITLE, so a carrier
// emitted before this line existed reads it as the block. The OpenCode context plugin holds a copy
// (`tests/twins.mjs`): edit this one, then `node tests/twins.mjs --write`.
export const SESSION_NONE = '=== SESSION FILES — none to inject: each is a seed, absent, or loaded another way ===';
// The sub-agent's banner (`subagentRules`): the user's rules alone, under their own title.
export const USER_RULES_TITLE = '=== USER RULES — the user\'s standing rules; obey them as you obey the Dictates ===';

const LAZY_TITLE = '--- Lazy entries (load only when the task needs them) ---';
const projectBanner = (source) => `=== PROJECT CONTEXT \u2014 binding for this repo (via ${source}) ===`;
const sessionHead = (s) => `----- ${s.rel}${s.label ? ` (${s.label})` : ''} -----`;

/**
 * The user-rules copy, relative to a global install: chunk 1. Antigravity splits it, chunk `n` being
 * `geneseed-user-rules-<n>.md` beside it (`rulesCopyChunk`). Never a name `AGY_CHUNK_RE` matches,
 * which would make it a carrier chunk to every reader of the carrier.
 */
export const RULES_COPY_FILE = 'rules/geneseed-user-rules.md';
const RULES_COPY_CHUNK_RE = /^geneseed-user-rules(?:-(\d+))?\.md$/i;
/** Chunk `n` (from 1) of the user-rules copy, relative to the install. */
export const rulesCopyChunk = (n) => (n === 1 ? RULES_COPY_FILE : RULES_COPY_FILE.replace(/\.md$/, `-${n}.md`));

/**
 * The hosts whose GLOBAL emit copies the user-rules layers into rules files the host loads whole into
 * every session, outside the hook's budget, and whose hook then leaves those layers out
 * (`withoutRulesCopy`). One row per host:
 *   - `header`: what each file of the copy carries before its text;
 *   - `split`: the copy is cut into files under the host's per-file cap (`splitCarrier`).
 * Bob loads every file of `~/.bob/rules/` with no cap (bob-code 2.2.3 `dist/extension.js`, read not
 * run; review B1). Antigravity loads each `trigger: always_on` file of its global `rules/` and cuts a
 * file at 24 000 bytes, so its copy is split as its carrier is (review F2). Not at project scope on
 * either: `.bob/` and `.agents/` are committed there, and a copy would be a second committed writer
 * of the same rules, and the tier's rules in a teammate's checkout.
 */
export const RULES_COPY = Object.freeze({
  bob: { header: '', split: false },
  antigravity: { header: AGY_RULES_HEADER, split: true },
});

/**
 * The text of the user-rules copy for `layers` (each `{ rel, abs, label, text }`, as `sessionFiles`
 * gives them), or null when none has changed from its seed. The ONE renderer of the copy: the emit
 * writes it (split and framed per `RULES_COPY`), and the hook re-renders it from the live layers to
 * see whether the copy is still current (`withoutRulesCopy`). Rendered as the hook renders a layer:
 * preamble and `source:` lines dropped (`sessionText`).
 */
export function rulesCopyText(layers) {
  if (!layers.length) return null;
  const from = layers.map((s) => `- ${s.abs.split(path.sep).join('/')}`);
  return ['Your standing rules (`user-rules.md`, rank 2 of the precedence), copied by Geneseed from these '
    + 'files when it last built this install. Edit those files, never this copy: while this copy is out of '
    + 'date, the session-start hook carries the current rules itself.', ...from, '',
  ...layers.flatMap((s) => [sessionHead(s), s.text, ''])].join('\n').replace(/\n+$/, '');
}

/**
 * The copy as the host loads it, its files in chunk order (1, 2, …, 10: by number, never by name),
 * each without its header, joined, CRLF folded; null when chunk 1 is missing, or when a file lacks the
 * header the host needs to load it (Antigravity drops a rules file without `trigger: always_on`).
 */
function readRulesCopy(hookRoot, row) {
  const dir = path.join(hookRoot, path.dirname(RULES_COPY_FILE));
  let names = [path.basename(RULES_COPY_FILE)];
  if (row.split) {
    try { names = readdirSync(dir).filter((n) => RULES_COPY_CHUNK_RE.test(n)); } catch { return null; }
    const num = (n) => Number(RULES_COPY_CHUNK_RE.exec(n)[1] ?? 1);
    names.sort((a, b) => num(a) - num(b));
    if (!names.length || num(names[0]) !== 1) return null;
  }
  let joined = '';
  for (const n of names) {
    let text;
    try { text = readFileSync(path.join(dir, n), 'utf8').replace(/\r\n/g, '\n'); } catch { return null; }
    if (!text.startsWith(row.header)) return null;
    joined += text.slice(row.header.length);
  }
  return joined.replace(/\n+$/, '');
}

/**
 * `session` without the user-rules layers the host's rules copy holds (`RULES_COPY`), when the copy
 * holds them exactly as they read now; else `session` untouched and a line saying the copy is out of
 * date, so the current rules arrive here and the model knows which copy wins. A rule the user adds
 * after the emit, or a layer created after it, therefore still reaches the host through this hook,
 * until a rebuild refreshes the copy. Only the layers `sessionFiles` reads: the repo's own
 * `user-rules.md` is not in the copy (one global file cannot name every repo) and stays on this
 * path. `[session, line or null]`.
 */
function withoutRulesCopy(session, host, hookRoot) {
  const row = RULES_COPY[host];
  if (!row || !hookRoot) return [session, null];
  const layers = session.filter((s) => s.rel === 'user-rules.md');
  const want = rulesCopyText(layers);
  const have = readRulesCopy(hookRoot, row);
  if (have === null && !isFile(path.join(hookRoot, RULES_COPY_FILE))) return [session, null];
  if (want !== null && have === want) return [session.filter((s) => !layers.includes(s)), null];
  return [session, `[rules] ${path.join(hookRoot, RULES_COPY_FILE)} is out of date: the user-rules layers below are current and win; a rebuild refreshes the copy.`];
}

/**
 * What the project block below the session files spends at most: its banner, and the lazy
 * listing as if every eager doc were demoted into it, the listing capped at `LAZY_RESERVE`.
 * Computed before the session files spend, so they hold back what the listing really needs (a
 * fixed 1 500 was held back while about 230 was used, review B1) and get the rest.
 */
function projectNeed(eager, lazy, source, root) {
  if (!eager.length && !lazy.length) return 0;
  const listing = lazyLines([...lazy, ...eager.map((e) => ({ ...e, over: true }))], root, LAZY_RESERVE);
  const listed = Math.min(LAZY_RESERVE, [LAZY_TITLE, ...listing, ''].reduce((n, l) => n + cost(l), 0));
  return cost(projectBanner(source)) + cost('') + listed;
}

/**
 * The text of each user-rules layer, allocated from the LAST layer back: the project's rules,
 * which win on conflict, are kept whole first, then the host's, and the shared layer's tail is cut
 * first (review B1: the project layer was cut first, and on a sub-agent only its title survived).
 * `room` is what the layers spend together, heads and blank lines included. A layer left no room
 * maps to null. They still print in `session` order, so a narrower rule reads after the rule it
 * narrows.
 */
function rulesText(session, room) {
  const texts = new Map();
  for (const s of [...session].reverse()) {
    if (s.rel !== 'user-rules.md') continue;
    const head = sessionHead(s);
    const left = room - cost(head) - cost('');
    if (left <= 0) { texts.set(s, null); continue; }
    const text = capToRoom(s.text, left, `${s.abs} on demand`);
    texts.set(s, text);
    if (text !== null) room -= cost(head) + cost(text) + cost('');
  }
  return texts;
}

function renderPayload({ heads, session, eager, lazy, source, root, title = SESSION_TITLE, budget = OUTPUT_BUDGET }) {
  const lines = [];
  // `spent` counts every character pushed, headers included: the budget is the host's cap on
  // the whole payload, not on the file bodies alone.
  let spent = 0;
  let cut = false;
  const push = (...ls) => { for (const l of ls) { lines.push(l); spent += cost(l); } };
  // Held back from the session files and the eager docs: what the project block needs, and room
  // for the lines that name each session file the budget left out.
  const need = projectNeed(eager, lazy, source, root);
  const reserve = need + (session.length ? LIST_RESERVE : 0);
  if (heads.length) push(...heads, '');
  if (session.length) {
    push(title, '');
    // Each floor file holds back what it needs, up to `SESSION_FLOOR`, from every file that spends
    // before it. The rules then spend first, and among them the project layer first (`rulesText`).
    // The other files spend next, in `SESSION_FILES` order, so the wiki still spends before the
    // memory map (C12) but never into the map's floor.
    const floors = new Map(session.map((s) => [s, FLOOR_FILES.has(s.rel)
      ? Math.min(cost(sessionHead(s)) + cost(s.text) + cost(''), SESSION_FLOOR) : 0]));
    let held = [...floors.values()].reduce((a, b) => a + b, 0);
    const texts = rulesText(session, budget - reserve - spent - held);
    let used = spent;
    for (const [s, t] of texts) if (t !== null) used += cost(sessionHead(s)) + cost(t) + cost('');
    for (const s of session.filter((r) => !texts.has(r))) {
      held -= floors.get(s);
      const head = sessionHead(s);
      const room = budget - reserve - used - held - cost(head) - cost('');
      const text = room > 0 ? capToRoom(s.wiki && cost(s.text) > room ? renderWiki(s.wiki, room) : s.text, room, `${s.abs} on demand`) : null;
      texts.set(s, text);
      if (text !== null) used += cost(head) + cost(text) + cost('');
    }
    const left = [];
    for (const s of session) {
      const head = sessionHead(s);
      const where = `${s.abs} on demand`;
      const text = texts.get(s);
      if (text === null) {
        left.push({ rel: s.rel, line: `[context] ${s.rel} not injected (session budget) \u2014 read ${where}` });
        continue;
      }
      if (text !== s.text || (s.wiki && text.includes(OVER_BUDGET))) cut = true;
      push(head, text, '');
    }
    // Paths have no length limit, so these lines answer to the budget like any listing.
    if (left.length) {
      cut = true;
      const room = budget - need - spent - cost('');
      const tail = (n) => `[context] ${n} more session files not injected (session budget)`;
      // The memory map first, and by its short name when its path cannot fit: a count line must
      // never replace the one file C12 owes a line that names it.
      const isMap = (l) => l.rel === 'memory/MEMORY.md';
      const maps = left.filter(isMap);
      const lines = [...maps, ...left.filter((l) => !isMap(l))].map((l) => l.line);
      let shown = fitLines(lines, room, tail);
      if (maps.length && shown[0] !== lines[0]) {
        const short = [...new Set(maps.map((l) => `[context] ${l.rel} not injected (session budget)`))];
        shown = fitLines([...short, ...lines.slice(maps.length)], room, tail);
      }
      push(...shown, '');
    }
  }
  if (eager.length || lazy.length) {
    push(projectBanner(source), '');
  }
  const demoted = [];
  for (const entry of eager) {
    const p = entry.path === undefined ? '' : entry.path;
    const desc = entry.description === undefined ? '' : entry.description;
    const target = path.isAbsolute(p) ? p : path.join(root, p);
    const head = `----- ${disp(p, root)}${desc ? ` \u2014 ${desc}` : ''} -----`;
    let text;
    try {
      text = readText(target).replace(/\n+$/, '');
    } catch (e) {
      push(head, `[context] MISSING eager file: ${asOsError(e, target)}`, '');
      continue;
    }
    if (spent + cost(head) + cost(text) + cost('') > budget - need) {
      demoted.push({ ...entry, over: true });
      continue;
    }
    push(head, text, '');
  }

  if (lazy.length || demoted.length) {
    push(LAZY_TITLE);
    push(...lazyLines([...lazy, ...demoted], root, budget - spent - cost('')), '');
  }
  return { text: `${lines.join('\n')}\n`, spent, cut: cut || demoted.length > 0 };
}

/**
 * What the session-start hook of a GLOBAL install prints with no project around it, against the
 * budget: `{ chars, budget, cut }`, for the console, which has no repo. `chars` is `spent`, in the
 * budget's own unit (`cost`), so on Windows it is the output's length in characters. `cut` is told
 * apart from `chars` because session files stop near 83% of the budget: a size cannot show it.
 *
 * The figure ignores `sovereignBypass`: the hook prints nothing in an excluded folder, but the
 * exclusion depends on the session's cwd, and the console has no session. Reads files, writes nothing.
 */
export function sessionStartSize(hookRoot, host) {
  const [file, carrier] = installCarrierFile(hookRoot, emittedHost(host));
  const [session] = withoutRulesCopy(withoutImported(sessionFiles(hookRoot, emittedHost(host), carrier),
    emittedHost(host), file, carrier), emittedHost(host), hookRoot);
  const budget = budgetFor(emittedHost(host));
  // The `[rules-sweep]` line rides in the same payload, so it counts; the other head lines need a session's repo.
  let rules = null;
  try { rules = rulesLine(loadedLayers(userRuleLayers(null, hookRoot, emittedHost(host)), emittedHost(host), file, carrier)); } catch { /* no line */ }
  const { spent, cut } = renderPayload({ heads: rules ? [rules] : [], session, eager: [], lazy: [], source: '', root: hookRoot, budget });
  return { chars: spent, budget, cut };
}

/**
 * The user-rules layers a sub-agent gets, in SessionStart's order and under its labels: the tier
 * and the install, then the project root's own `user-rules.md`, each file once. Only these files
 * are read: a sub-agent start must not pay for the profile, the memory map or a wiki walk. The
 * project root is `root`, the same `$GENESEED_ROOT || $CLAUDE_PROJECT_DIR || cwd` SessionStart
 * discovers from, and its file is read directly, as discovery's root entry: a `context.json` that
 * names it lazy or leaves it out does not keep it from a sub-agent.
 */
export function userRuleLayers(root, hookRoot, host) {
  const rules = hookRoot ? sessionFiles(hookRoot, host, installCarrier(hookRoot, host), ['user-rules.md']) : [];
  const abs = root ? path.join(root, 'user-rules.md') : null;
  if (abs && !rules.some((s) => normcase(path.resolve(s.abs)) === normcase(path.resolve(abs)))) {
    const text = sessionText(abs);
    if (text !== null) rules.push({ rel: disp(abs, root), abs, label: '', text });
  }
  return rules;
}

/**
 * A sub-agent's start (`SubagentStart`): no host hands a sub-agent the SessionStart output, so the
 * user's rules reach it here, and nothing else (spec 2026-11-08, D4): not the profile, not the
 * project context, which the root file already brings. Same renderer and same cut as SessionStart.
 * Claude Code documents only the JSON form for this event, so the payload is ONE JSON object on
 * stdout, and the budget holds for that line, not for the text inside it: `JSON.stringify` adds a
 * character per `"`, `\` and line break, so a render whose line runs over is redone with a smaller
 * budget (`fitJsonLine`). No rule anywhere prints
 * nothing, as an empty SessionStart does.
 *
 * A sub-agent whose type is on `CLAUDE_MD_AGENTS` loads CLAUDE.md, and with it each layer the
 * carrier imports, so those layers leave here as they leave SessionStart (`withoutImported`, review
 * F7); a layer the carrier does not import stays. Any other type keeps every layer.
 */
function subagentRules(root, hookRoot, host, agentType) {
  let rules = userRuleLayers(root, hookRoot, host);
  if (hookRoot && CLAUDE_MD_AGENTS.has(agentType)) {
    const [carrierFile, carrier] = installCarrierFile(hookRoot, host);
    rules = withoutImported(rules, host, carrierFile, carrier);
  }
  if (!rules.length) return 0;
  const line = fitJsonLine((budget) => {
    const { text } = renderPayload({ heads: [], session: rules, eager: [], lazy: [], source: '', root, title: USER_RULES_TITLE, budget });
    return JSON.stringify({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: text } });
  }, budgetFor(host));
  if (line) out(`${line}\n`);
  return 0;   // never converged: nothing, rather than a payload the host would cut
}

/**
 * The first line `make(budget)` returns that fits `cap` (the host's budget, `budgetFor`) with its line end counted as
 * two, or null. A JSON line runs over the text's budget because escaping adds a character per `"`,
 * `\` and line break, so each pass shrinks the budget by the overrun, scaled to the text (a budget
 * unit of escape-heavy text serializes to two or more). The render cuts at line breaks, so a few
 * characters less can render the same line: when it does, the step doubles until a cut moves.
 * Before (Y2), the step stayed at the overrun, often 7 characters against a ~90-character line,
 * six passes crossed no line break, and the hook printed nothing, rules included. Twelve passes
 * reach far past any line, since the step at least doubles on each pass that changed nothing.
 */
function fitJsonLine(make, cap) {
  let budget = cap;
  let step = 0;
  let prev = -1;
  for (let pass = 0; pass < 12 && budget > 0; pass += 1) {
    const line = make(budget);
    const over = line.length + 2 - cap;
    if (over <= 0) return line;
    const scaled = budget - Math.floor((budget * cap) / (line.length + 2));
    step = Math.max(1, scaled, line.length === prev ? step * 2 : 0);
    prev = line.length;
    budget -= step;
  }
  return null;
}

/**
 * Antigravity's SessionStart output: ONE protojson document on stdout, the text wrapped as one
 * injected system-message step (measured on agy 1.5.20; `hookSpecificOutput` means nothing there).
 * The budget holds for the whole line, so a render whose JSON runs over is redone with a smaller
 * budget, as `subagentRules` does (`fitJsonLine`). Injected steps persist in the host's history,
 * so this is SessionStart's alone. Returns the line, or null when no pass converged.
 * The budget counts CHARACTERS, not bytes, as `cost` and `subagentRules` do: a byte limit would
 * shrink a CJK context three-fold on a cap the host has not shown to be byte-based.
 */
function injectDocument(render) {
  return fitJsonLine((budget) => JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: render(budget) } }] }), budgetFor('antigravity'));
}

/**
 * The project root's `user-rules.md`, when discovery or the manifest loads it eager, moves from
 * the eager docs into the session's rules layers, last, as `userRuleLayers` places it for a
 * sub-agent. As an eager doc it spent after every session file and was listed lazy whenever they
 * filled the budget, although it is the layer that wins on conflict (review B1). A copy still at
 * its seed says nothing and is dropped, as a session file is. Mutates `session`; returns the
 * eager docs left.
 */
function withProjectRules(session, eager, root) {
  const abs = path.join(root, 'user-rules.md');
  const key = normcase(path.resolve(abs));
  const at = eager.findIndex((e) => normcase(path.resolve(path.isAbsolute(e.path) ? e.path : path.join(root, e.path))) === key);
  if (at < 0 || !isFile(abs)) return eager;
  const text = sessionText(abs);
  if (text !== null) {
    const last = session.map((s) => s.rel).lastIndexOf('user-rules.md');
    session.splice(last + 1, 0, { rel: disp(abs, root), abs, label: '', text });
  }
  return eager.filter((_, i) => i !== at);
}

export function cmdContext(args) {
  // A model-CLI child `learn` spawned (`GENESEED_LEARN_CHILD`): its SessionStart is no user's
  // session, and a context there only costs the distillation (Gemini review F6). Every host.
  if (process.env.GENESEED_LEARN_CHILD) return 0;
  const host = (args && args.host) || null;
  // Discovery (and the stand-down) runs against the SESSION's project root, not the harness
  // package dir: `$CLAUDE_PROJECT_DIR` when the host sets it (`hookProjectDir`), because
  // SessionStart also fires on resume/compact/clear, after the agent may have `cd`'d away.
  // `args.cwd` is the payload's `cwd`, which the hook entry already parsed: Bob sets no such
  // variable, and its payload names the root workspace.
  // The only two `resolvePath` calls in this file whose argument can be a `~user` path the
  // user typed — `$GENESEED_ROOT` and `--root` — and `resolvePath` expands, so both can now
  // throw. Every other caller either builds its argument by `path.join` from an absolute
  // root (so no leading tilde survives) or already sits inside a `try`. Refused input
  // injects nothing, which is the same degrade as "nothing to load" below.
  let root;
  let hookRoot;
  try {
    ({ root, hookRoot } = withDiscardableStderr(() => ({
      // On Antigravity the payload's absolute workspace comes first, as in the gates: an agy started
      // from a Claude Code terminal inherits a CLAUDE_PROJECT_DIR naming another project (Gemini review F7).
      root: resolvePath(process.env.GENESEED_ROOT || (host === 'antigravity' && typeof args.cwd === 'string'
        && path.isAbsolute(args.cwd) ? args.cwd : hookProjectDir(args && args.cwd))),
      hookRoot: args.root ? resolvePath(args.root) : null,
    })));
  } catch {
    return 0;
  }
  // Antigravity runs a hook in the folder of its hooks.json, never in the session's repo, so the exclusion is
  // judged by the payload's cwd there (as the gates do); every other host keeps the process cwd.
  const agyCwd = host === 'antigravity' && typeof args.cwd === 'string' && path.isAbsolute(args.cwd) ? args.cwd : undefined;
  if (hookRoot && sovereignBypass(hookRoot, agyCwd)) return 0;
  // The RAW `args.host`, never defaulted to claude, which would key an older
  // OpenClaude emit's `~/.openclaude` (no `--host`) on `.claude` instead of its folder name.
  if (globalHookStandingDown(hookRoot, root, args.host, 'context')) return 0;
  // A sub-agent starts without its rules rather than without its Activity record: a throw here
  // would exit 1 and skip `trackActivity` (spec 2026-11-08, failure table).
  // Antigravity injects on SessionStart ONLY: its injected steps persist in the conversation history,
  // so a PreCompact, UserPromptSubmit or SubagentStart (a sub-agent gets a SessionStart of its own)
  // that printed the document would pile it up. A MISSING event (empty or non-JSON stdin, a person
  // running the hook by hand) still prints: no host sends one, and a hand run wants the output.
  if (host === 'antigravity' && args.event && args.event !== 'SessionStart') return 0;
  if (args.event === 'SubagentStart') {
    try { return subagentRules(root, hookRoot, host, args.agentType); } catch { return 0; }
  }
  const [carrierFile, carrier, carrierGate] = hookRoot ? installCarrierFile(hookRoot, host) : ['', '', ''];
  let session = hookRoot ? sessionFiles(hookRoot, host, carrier) : [];
  // A session file discovery would also pick up (a `user-rules.md` at the repo root of an
  // install whose harness dir IS the repo root) is injected once, in the session block.
  const seen = new Set(session.map((s) => normcase(path.resolve(s.abs))));
  // After `seen`, so a layer the rules copy carries is still never discovered a second time.
  let copyNote;
  [session, copyNote] = withoutRulesCopy(session, host, hookRoot);
  const fresh = (e) => !seen.has(normcase(path.resolve(path.isAbsolute(e.path)
    ? e.path : path.join(root, e.path))));
  let [eager, lazy, source] = resolveContextSets(root, hookRoot, host || 'claude');
  eager = eager.filter(fresh);
  lazy = lazy.filter(fresh);
  eager = withProjectRules(session, eager, root);
  // After the project layer joins the session, so an imported repo `user-rules.md` leaves both.
  session = withoutImported(session, host, carrierFile, carrier);
  // The done gate's checks for this repo, and where they come from (`./hooks-done.mjs`). No git
  // root, no gate, no line. Printed even when there is nothing else to load. An install built
  // `--no-done-gate` carries `Done gate: off` in its AGENT.md and gets no line — the OpenCode
  // context plugin's `doneGateOff` reads the same marker with the same pattern.
  const gitRoot = gitRootOf(root);
  const gateOff = (marker) => new RegExp(`^${marker}:[ \\t]*off[ \\t]*\\r?$`, 'm')
    .test(carrierGate);
  // Bob's Stop carries no transcript, so the gate never judges a turn there (`hooks-done.mjs`).
  const done = gitRoot && !gateOff('Done gate') ? doneLine(gitRoot, host !== 'bob') : null;
  // The ownership decline reminder (`./ownership-gate.mjs`), under the same contract: an install
  // built `--no-ownership-gate` carries `Ownership gate: off` and gets no line.
  const owned = gitRoot && !gateOff('Ownership gate') ? ownershipLine(gitRoot) : null;
  const drafts = hookRoot && (readsTier(hookRoot, host) || projectReadsTier(carrier)) ? draftLine() : null;
  // Best-effort, like every head line: a rules file that will not parse costs the line, not the payload.
  let rules = null;
  try { rules = rulesLine(loadedLayers(userRuleLayers(root, hookRoot, host), host, carrierFile, carrier)); } catch { /* no line */ }
  // An install read and no session file left: the sentinel stands where the session block would.
  const none = hookRoot && !session.length ? SESSION_NONE : null;
  const heads = [done, owned, gitRoot && runtimeFloorLine(gitRoot), drafts, rules, copyNote, none].filter(Boolean);
  if (!session.length && !eager.length && !lazy.length) {
    err(`[context] nothing to load for ${root} `
      + '(no docs discovered, no manifest entries).\n');
    if (heads.length) {
      if (host === 'antigravity') {
        const line = injectDocument(() => heads.join('\n'));
        if (line) out(`${line}\n`);
      } else out(`${heads.join('\n')}\n`);
    }
    return 0;
  }

  // Claude Code takes a SessionStart hook's plain stdout as context; Bob reads it the same way.
  if (host === 'antigravity') {
    const line = injectDocument((budget) => renderPayload({ heads, session, eager, lazy, source, root, budget }).text);
    if (line) out(`${line}
`);
    return 0;
  }
  out(renderPayload({ heads, session, eager, lazy, source, root, budget: budgetFor(host) }).text);
  return 0;
}
