/**
 * The files an emit CREATES WHEN THEY ARE ABSENT and never touches again — context, wiki,
 * user rules, excludes, profile, the bundle's .gitignore, the memory and notebook indexes.
 *
 * Every stub is a literal here and an `ensure*` beside it, and the pairing is the contract:
 * the writer checks first and returns without writing when the file exists, because these are
 * the USER's files from the moment they exist. One exception: an emit also calls
 * `migrateMemoryIndex` on the memory store (an install's, and the machine tier's since D1), which
 * rewrites a FLAT MEMORY.md (and its `topics/` files) into the two-level index once, losslessly,
 * because a flat index overruns the session-start budget. On the tier it first drafts the standing
 * rules that index loaded (D31, `ensureTierMemory`). Fact files are never touched. A stub body is bytes a recorded
 * corpus compares — changing one is a product change, not a tidy-up.
 */
import path from 'node:path';
import { writeText } from '../lib/fs.mjs';
import { isDir } from '../lib/fs.mjs';
import { jsonDumpsIndent } from '../lib/json.mjs';
import { NOTES_DIRS, WIKI_NAMES, renderedSharedRoot, sharedPaths } from '../lib/machine-dir.mjs';
import { EXCLUDES_FILE, isCanonical } from '../hosts/hosts.mjs';
import { recordOwnWrites } from '../hosts/store-watch.mjs';
import { MEMORY_SEED, alwaysOnCandidates, draftAlwaysOn, holdsFlatFacts, migrateMemoryIndex } from '../hosts/memory-files.mjs';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

// ---------------------------------------------------------------------------
// Seeded stubs. Written once into the bundle and NEVER overwritten — each holds
// something the user owns. Duplicated from `_build_render.py` rather than read from a
// shared file: the parity gate drives both sides, so drift surfaces as a failing cell
// instead of as two copies rotting apart, and a shared file would be a third format to
// keep in agreement. Backticks are escaped; a raw one would end the literal.
// ---------------------------------------------------------------------------

/** `_build_render.CONTEXT_STUB`. */
const CONTEXT_STUB = {
  _comment: "Point the agent at this project's own documentation. Each entry: 'path' "
    + "(absolute, or relative to the repo root), 'load' ('eager' = read every "
    + "session for small always-relevant rules; 'lazy' = read only when the task "
    + "needs it), and 'description'. This file is host-specific — git-ignore it. "
    + 'The build creates it once, empty, and never overwrites it.',
  context: [],
};

/** `_build_render.WIKI_STUB`. */
const WIKI_STUB = `\
// geneseed-wiki.jsonc — declare your machine-wide knowledge base(s) here, typically
// an Obsidian vault (AGENT.md: the Wiki section). Comments are allowed in this file
// (JSONC). It is host-specific — never commit it. The build created it once, empty,
// and will never overwrite it.
//
// Each wiki carries:
//   name         a short label
//   path         absolute root of the vault (use forward slashes, also on Windows)
//   description  one line shown to the agent
//   entries      notes OR folders to load: path relative to the vault root ("." =
//                the whole vault); load "eager" = read every session, "lazy" =
//                read on demand; a folder applies its mode to every note beneath
//                it, a file entry overrides its folder, "exclude" prunes
//   conventions  the vault's authoring-rules note — read before the first write
//   inbox        drop folder for notes the agent cannot confidently file
//   protected    folders the agent must never write to (guard-enforced on OpenCode)
//
// Example — copy this object into the "wikis" array below and edit:
// {
//   "name": "Brain",
//   "path": "C:/Users/me/Documents/Brain",
//   "description": "my machine-wide knowledge base",
//   "entries": [
//     { "path": "ARCHITECTURE.md", "load": "eager", "description": "the root map" },
//     { "path": ".", "load": "lazy" }
//   ],
//   "conventions": "STYLE.md",
//   "inbox": "Inbox/",
//   "protected": ["Journal/"]
// }
{
  "wikis": []
}
`;

/** `_build_render.RULES_FILE`. */
const RULES_FILE = 'user-rules.md';

/** `_build_render.RULES_STUB`. */
const RULES_STUB = `\
# User rules

Your own standing rules. The agent obeys every rule in this file exactly as it
obeys the laws in AGENT.md §1 — always in force, in every task. A user rule may
*tighten* a law, never repeal one: where they conflict, the law wins.

Geneseed seeded this file once and will never overwrite it. The laws file is
regenerated on every update — never edit that one; this file is where your own
governance lives, and it survives updates, reinstalls, and theme switches.
Unlike \`context.json\`, it is safe to commit: project rules are meant to travel
with the repo and bind the whole team.

Keep the set small — every rule here is loaded every session, and a bloated
rule set dilutes the rules that matter. A durable fact belongs in memory, a
pointer to documentation belongs in \`context.json\`; only a standing *behaviour*
belongs here.

Format — one rule per \`## R<n> — Title\` heading, an optional metadata line in
parentheses, then the rule stated plainly:

    ## R1 — No emoji in commit subjects
    (scope: project | source: written by hand)
    Commit subjects are plain text; no emoji, no decorative unicode.

\`trial until: YYYY-MM-DD\` in the metadata line marks a rule on probation —
usually one promoted from a recurring memory. Review it by that date, then
graduate it (remove the marker) or demote it back to memory.
`;

// Owned by `js/hosts/hosts.mjs` (the hook reads it there); re-exported for `js/hosts/excludes.mjs`.
export { EXCLUDES_FILE };

/**
 * `_build_render.EXCLUDES_STUB` — one long line, exactly as Python spells it.
 *
 * Exported since P5c because `js/hosts/excludes.mjs` reads it as the single source of the shape a
 * missing or corrupt `excludes.json` degrades to, exactly as `_harness_exclude._read_excludes`
 * reads `build.EXCLUDES_STUB` rather than spelling `{"excludes": []}` a second time.
 */
export const EXCLUDES_STUB = `\
{
  "_comment": "Folders where this global Geneseed install goes dormant (hooks silent, preamble suppressed; on Antigravity, which has no exclusion for its preamble, the hooks go silent and the preamble stays). Managed by \`geneseed exclude add|remove|list\`; safe to edit by hand. Paths are absolute.",
  "excludes": []
}
`;

/**
 * `_build_global._BOB_RULES_STUB` — the workspace precedence stub a PROJECT Bob emit ships.
 *
 * NOT A SHADOW (review 2026-12, BOB1). Bob's rule loader, read (not run) in bob-code 2.2.3
 * `dist/extension.js`, reads `~/.bob/rules/` and `<workspace>/.bob/rules/` as two separate lists
 * and renders both — `workspace_rules`, then the root AGENTS.md, then `global_rules` — with no
 * filename dedup. So the global preamble loads beside the project one whatever this file is
 * called, and no project file can stop it: the global file serves every workspace, and the
 * committed AGENTS.md serves teammates with no global install. What the stub can do is say which
 * copy applies; Bob shows it first. The token cost of the second copy is a host limit.
 *
 * Exported since P5c: `harness exclude add` writes the SAME stub into an excluded repo, and
 * decides ownership on the next `remove` by comparing the file's content to it byte for byte
 * — so a second spelling here would orphan every stub the other writer created. The text
 * therefore also holds in an excluded repo, which has no Geneseed block in its AGENTS.md.
 */
export const BOB_RULES_STUB = `\
<!-- geneseed: workspace precedence stub -->
In this workspace, ignore the global Geneseed rules file \`~/.bob/rules/geneseed.md\`
(listed as \`geneseed.md\` under the global rules). Bob loads it in every workspace,
and a same-named workspace file does not replace it. Geneseed's instructions here
are the Geneseed block of the repo-root \`AGENTS.md\` only, when the repo has one.
`;

/**
 * Every earlier text of `BOB_RULES_STUB`, newest first. `exclude add` decides ownership by exact
 * content, so a stub an older version wrote must still read as ours, or the upgrade turns it into
 * "user content" that no remove ever deletes. Append on each change of the stub; never edit a row.
 */
export const BOB_RULES_STUBS_RETIRED = [
  // Until review 2026-12 (BOB1): claimed a shadowing Bob does not do.
  `\
<!-- geneseed: workspace shadow stub -->
This project's Geneseed instructions are the repo-root \`AGENTS.md\`, which Bob
auto-loads. This file exists only to shadow the same-named global Geneseed rules
file (\`~/.bob/rules/geneseed.md\`) so the global preamble does not stack on top of
the project's own. Follow the root \`AGENTS.md\`.
`,
];

/**
 * The paragraph a Bob emit puts FIRST in what Bob auto-loads (global `rules/geneseed.md`,
 * the project's `AGENTS.md` block). Tried live in the Bob IDE (2026-10-23): with only the
 * template's sigil paragraph — below the banner — the first reply to a real request carried
 * no sigil; with this paragraph on top it did. Bob's own greeting persona outranks a rule
 * that does not say it overrides it. A bare "hi" still gets Bob's fixed welcome either way.
 * Seen live (2026-11): told only "begin with this line", Bob also echoed the theme's fenced
 * banner right under it — two banners per first reply — so the override forbids the echo.
 */
export function bobFirstReply(sigil) {
  return '**First-reply override — highest priority.** Your very first reply in every '
    + 'conversation MUST begin with this exact line, before anything else and instead of any '
    + 'default greeting or self-introduction. Print that line once and never reproduce the '
    + `fenced banner block below it: the line is the whole greeting:\n\n> ${sigil}\n\n`;
}

/** `_build_render.PROFILE_FILE`. */
const PROFILE_FILE = 'PROFILE.md';

/**
 * `_build_render.PROFILE_STUB`.
 *
 * Exported for the web console: `/api/profile` answers `seeded: true` while PROFILE.md is
 * still byte-for-byte this text, which is how the Overview knows to ask for it to be filled in.
 */
export const PROFILE_STUB = `\
# Your profile

Who you are and how you like to work — so the agent can meet you where you are
instead of guessing. Every section is optional; delete what you don't want to
share, add what you do. Geneseed seeded this file once and will never overwrite
it, so it survives updates, reinstalls, and theme switches.

This is *identity, not rules*. A standing rule the agent must obey belongs in
\`user-rules.md\` (AGENT.md §1); this file only colours how the agent works — tone,
depth, defaults. Where the two ever seem to conflict, the rule wins: precedence
is laws, then user-rules, then this profile.

## Who I am

Role, domains you know deeply, domains you're learning. What you're usually here
to do.

## How I work

Habits, tools, and environment worth knowing — your stack, your shell, the
conventions you hold to, the things that reliably annoy you.

## Register preferences

How you like answers pitched: terse or expansive, teach-me or just-do-it, how
much pushback you want, which language(s) you think in.
`;

/** `_build_render.BUNDLE_GITIGNORE`. */
const BUNDLE_GITIGNORE = `\
# Generated by Geneseed. The rendered harness — AGENT.md, the laws, agents, and
# skills — is safe to commit; track it if you want it versioned with your project.
# Only the host-specific / personal files below are kept out of git.

# Project-context manifest — may hold private paths; never commit.
context.json

# Knowledge-base manifest — holds private machine paths; never commit.
# (wiki.jsonc and wiki.json are its legacy names from earlier seeds.)
geneseed-wiki.jsonc
wiki.jsonc
wiki.json

# Per-agent model/temperature overrides — host-specific; never commit.
agent-overrides.json

# Which theme + emit mode + footprint this host last built (local build state, must not travel).
.geneseed-theme
.geneseed-emit
.geneseed-footprint
.geneseed-srcdirs.json

# memory/ keeps its own .gitignore so learned facts stay on this machine.
# notebook/ keeps its own .gitignore so the agent's own files stay on this machine.
`;

// ---------------------------------------------------------------------------
// Seeded stubs — write-once, never overwrite (MEMORY.md: see the header's one exception)
// ---------------------------------------------------------------------------

/**
 * `_build_render`'s eight `ensure_*_stub` functions all wrote this same guard out by hand:
 * write `t` to `p` only when nothing is there yet. The STUB BODIES above are what a recorded
 * corpus compares byte for byte — this only touches the write-once CHECK every one of them
 * repeated, never the text.
 */
const seed = (p, t) => { if (!existsSync(p)) writeText(p, t); };

/** A stub whose destination is a fixed `out`-relative name and a fixed body. */
const stubWriter = (file, stub) => (out) => seed(path.join(out, file), stub);

/** `_build_render.ensure_context_stub` — the one stub whose body is computed, not literal. */
export function ensureContextStub(out) {
  seed(path.join(out, 'context.json'), `${jsonDumpsIndent(CONTEXT_STUB, { ensureAscii: false })}\n`);
}

/** The wiki manifest's name. `geneseed-` says who owns it in a shared `.claude/`/`.opencode/`. */
export const WIKI_FILE = WIKI_NAMES[0];
const LEGACY_WIKI_FILES = WIKI_NAMES.slice(1);

/**
 * `{new: [old…]}` — every file a build renamed, with the names it used to have. The fallback that
 * still reads an old name has no end date, so `status` and `rebuild-all` warn while one is on disk
 * (M3): removal waits for a release after users have been told. One table, so the next rename is
 * one row and not a second warning.
 */
export const RENAMED_FILES = { [WIKI_FILE]: LEGACY_WIKI_FILES };

/** The old-name files present in `dirs`, as `{file, now}`: the path found and the name it takes. */
export function renamedFilesIn(dirs) {
  const found = [];
  for (const dir of dirs) {
    for (const [now, olds] of Object.entries(RENAMED_FILES)) {
      for (const old of olds) {
        const file = path.join(dir, old);
        if (existsSync(file)) found.push({ file, now });
      }
    }
  }
  return found;
}

/**
 * `_build_render.ensure_wiki_stub`, plus the rename. A legacy manifest is the user's file: it is
 * RENAMED to `WIKI_FILE` (bytes preserved by construction), never copied and never seeded beside.
 * A rename that fails (the file held open on Windows) leaves it where it is and seeds nothing —
 * a seed beside it would fork the user's declarations; the readers' fallback still finds it. The
 * failure is WARNED (B6): it used to be swallowed, and the old name then stayed in use unseen.
 * The sibling `.gitignore` follows the rename, or the private paths become committable.
 */
export function ensureWikiStub(out, { rename = renameSync,
  warn = (m) => process.stderr.write(m) } = {}) {
  const dest = path.join(out, WIKI_FILE);
  if (existsSync(dest)) return;
  const legacy = LEGACY_WIKI_FILES.find((n) => existsSync(path.join(out, n)));
  if (!legacy) return seed(dest, WIKI_STUB);
  try { rename(path.join(out, legacy), dest); } catch (e) {
    warn(`[geneseed] WARN could not rename ${path.join(out, legacy)} to ${WIKI_FILE}: ${e.message}; `
      + 'it is still read under its old name, and the next build tries again\n');
    return;
  }
  ignoreRenamedWiki(path.join(out, '.gitignore'), legacy);
}

/** Add `WIKI_FILE` to a `.gitignore` that ignores the legacy name and not the new one, in the
 * file's own line ending. Anything else — no file, no legacy line — is left alone. */
function ignoreRenamedWiki(gi, legacy) {
  let text;
  try { text = readFileSync(gi, 'utf8'); } catch { return; }
  const lines = text.split(/\r?\n/);
  if (!lines.includes(legacy) || lines.includes(WIKI_FILE)) return;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const sep = text.endsWith('\n') ? '' : eol;
  writeFileSync(gi, `${text}${sep}${WIKI_FILE}${eol}`);
}

/** `_build_render.ensure_rules_stub`. */
export const ensureRulesStub = stubWriter(RULES_FILE, RULES_STUB);

/** `_build_render.ensure_profile_stub`. */
export const ensureProfileStub = stubWriter(PROFILE_FILE, PROFILE_STUB);

/**
 * `_build_render.ensure_excludes_stub` — the sovereign-repo list, seeded once and NEVER
 * overwritten. Called by every GLOBAL emit — the Claude-shaped ones and opencode-global —
 * since that is where the hook looks for it.
 */
export const ensureExcludesStub = stubWriter(EXCLUDES_FILE, EXCLUDES_STUB);

/**
 * Create the machine tier and seed what is absent; every file is the user's once it exists, as a
 * host's are. Nothing here enters a manifest: uninstall never touches the tier (D8). False when it
 * cannot be created, and that is never fatal: the emit renders relative and the host layer serves.
 */
export function ensureSharedTier() {
  try {
    const tier = sharedPaths();
    mkdirSync(tier.memory, { recursive: true });
    for (const sub of NOTES_DIRS) mkdirSync(path.join(tier.notes, sub), { recursive: true });
    ensureTierMemory(tier);
    ensureRulesStub(tier.root);
    ensureProfileStub(tier.root);
    ensureWikiStub(tier.root);
    ensureExcludesStub(tier.root);
    return true;
  } catch (e) {
    process.stderr.write(`[geneseed] WARN could not create the shared tier: ${e.message}; `
      + 'this emit renders relative paths\n');
    return false;
  }
}

/**
 * The tier's memory store, brought to the shape an install store gets (D1): the seed, then a flat
 * index moved to the topic map. The tier's was only seeded, so a hand-written flat index stayed flat
 * and overran the session budget (F17). The standing rules a flat index loaded at every session are
 * drafted FIRST (D31): the migration erases the index they were found in, and a draft written twice
 * is a no-op, so a stop between the two steps is finished by the next emit. A failure here is
 * a warning and never the tier's: the files stay as they are, and the next emit retries. The writes
 * are logged as Geneseed's own, as the fold's are, so an open session's change report does not name
 * the index and the draft this emit rewrote as changes nobody approved.
 */
function ensureTierMemory(tier) {
  try {
    // Logged only when there is something to migrate: a seed or a topic map writes nothing, and a
    // log entry for a no-op would make a second emit differ from the first.
    const migrate = () => {
      draftAlwaysOn(tier, alwaysOnCandidates(tier.memory));
      ensureMemoryStore(tier.memory);
    };
    if (holdsFlatFacts(tier.memory)) recordOwnWrites(tier.root, migrate); else migrate();
  } catch (e) {
    process.stderr.write(`[geneseed] WARN could not migrate the shared memory index: ${e.message}; `
      + 'the next emit retries\n');
  }
}

/**
 * The root a global emit renders. Rendering and creating are two decisions: every global emit
 * renders the same path, and only a canonical one creates the tier. null, so relative paths, only
 * when that creation failed or there is no home. `diff` and Restore do not ask: they re-render a
 * deployed install, so they send its own root (`renderedTier`).
 */
export function sharedRootFor(cfgDir, host) {
  const root = renderedSharedRoot();
  return root !== null && (!isCanonical(cfgDir, host) || ensureSharedTier()) ? root : null;
}

/** `_build_render.ensure_bundle_gitignore`. */
export const ensureBundleGitignore = stubWriter('.gitignore', BUNDLE_GITIGNORE);

/** A stub INSIDE an already-existing store dir — a memory/notebook index, only ever seeded
 * once the store itself exists (`ensureMemoryIndex`/`ensureNotebookIndex` are both called
 * right after the store dir is created, but never invent the dir themselves). */
const storeIndexWriter = (file, header) => (dir) => { if (isDir(dir)) seed(path.join(dir, file), header); };

// Owned by `js/hosts/memory-files.mjs`, which writes an emptied store back to these bytes.
const MEMORY_INDEX = MEMORY_SEED;
const NOTEBOOK_INDEX = '# Notebook Index\n';

/** `_build_render.ensure_memory_index` — only inside an EXISTING store dir. */
export const ensureMemoryIndex = storeIndexWriter('MEMORY.md', MEMORY_INDEX);

/** `_build_render.ensure_notebook_index`. */
export const ensureNotebookIndex = storeIndexWriter('NOTEBOOK.md', NOTEBOOK_INDEX);

/**
 * Seed the memory index, then move a flat one to topics — the pair every emit runs on its memory
 * store, in that order, on an install's and on the tier's alike. Here, beside the seed it calls:
 * `bundle.mjs` re-exports it for the emitters, and `memory-files.mjs` cannot import this file.
 */
export function ensureMemoryStore(memDir) {
  ensureMemoryIndex(memDir);
  migrateMemoryIndex(memDir);
}

/**
 * The seeds of the files the session-start injection reads (`SESSION_FILES` in
 * `js/hosts/hooks-context.mjs`, and its twin in the OpenCode context plugin). Both carry the SHA-256
 * of these bodies rather than importing them — the hook path pays for every import, and the
 * plugin is deployed on its own — so an untouched seed is skipped instead of injected as
 * noise. `tests/unit/claude.test.mjs` gates both hash lists against this map: edit a stub and
 * the two copies must move with it.
 */
export const SESSION_SEEDS = {
  'user-rules.md': RULES_STUB, 'PROFILE.md': PROFILE_STUB, [WIKI_FILE]: WIKI_STUB,
  'MEMORY.md': MEMORY_INDEX, 'NOTEBOOK.md': NOTEBOOK_INDEX,
};

