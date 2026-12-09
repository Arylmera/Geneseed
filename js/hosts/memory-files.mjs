/**
 * The memory store's file format — fact files with frontmatter, the `MEMORY.md` index, the
 * per-agent lesson files — read and written without spawning anything.
 *
 * SPLIT FROM `learn` FOR THE CLI's SAKE. `learn` spawns the model CLI, and the web console
 * (`js/web/api.mjs`, `js/web/actions.mjs`), `geneseed memory` (`js/maintain/memory.mjs`) and the
 * loop catalogue (`js/loop/catalog.mjs`) imported the hook module only for `frontmatter` and
 * `memoryDropIndex` — which dragged Node's child-process module into `bin/geneseed-cli.mjs`'s
 * closure (the generator now imports this file too, and its spawn ban greps for that literal)
 * and made the hook module a row in `tests/unit/hook_cli.test.mjs`'s spawn allow-list for a
 * spawn the CLI never makes. Everything here is fs-only; `hooks-learn.mjs` is the one spawner.
 *
 * `user-rules.md`'s parser lives here too, and the draft's format and the fold's ledger reader: the
 * web console edits or shows through them and the fold writes through them, and the build may not
 * import `js/web` (spec C20).
 */
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { readText, writeText, writeTextAtomic } from '../lib/fs.mjs';
import { isDict, jsonDumpsIndent } from '../lib/json.mjs';
import { normcase } from '../lib/paths.mjs';
import { sharedPaths } from '../lib/machine-dir.mjs';
import { WHITESPACE, stripWhitespace } from '../lib/text.mjs';
import { isFile, listDir, sortPaths, splitLines, splitWords } from './hooks-prims.mjs';
import { DUPLICATE_SIMILARITY, isMapText, mapBody, nearestFact } from './memory-search.mjs';

const FRONTMATTER_RE = /^\s*---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/;
const FILE_SEP_RE = /^---FILE---[^\S\n]*$/m;
// A memory `name:` becomes a FILENAME and the model writes it, so it is a plain slug or
// nothing — no separator, no `..`, no drive. Looser than `hooks-learn.mjs`'s AGENT_NAME_RE on
// purpose: a memory slug is a phrase (case and length vary), and a refused one is a fact
// silently lost.
const MEMORY_SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const MAX_AGENT_BULLETS = 100;

/**
 * The seed MEMORY.md body. `js/build/stubs.mjs` seeds it from here, and an emptied store is
 * written back to exactly these bytes, so the context hook's seed hash keeps skipping it.
 */
export const MEMORY_SEED = '# Memory Index\n';

/**
 * THE INDEX HAS TWO LEVELS. MEMORY.md is a map of topics, injected every session. Each
 * `topics/<topic>.md` lists the facts under that topic, and the agent opens it on demand.
 * A flat one-line-per-fact index overran the context hook's session budget at about 200
 * facts and lost the newest ones, which is why it was split.
 */
const TOPICS = 'topics';
// A fact pointer: `- [title](slug.md)` in a legacy flat index, `- [title](../slug.md)` in a
// topic file. The slug may not hold a `/`, so a map line (`topics/x.md`) is never a fact.
const FACT_LINE_RE = /^- \[([^\]]*)\]\((?:\.\.\/)?([^/)]+)\.md\)(.*)$/;
const MAP_LINE_RE = /^- \[[^\]]*\]\(topics\/[^)]+\.md\)/;

/**
 * `append_agent_lesson` — one dated bullet, capped at the newest MAX_AGENT_BULLETS.
 *
 * A FILE THAT IS NOT UTF-8 IS LEFT WHOLE, the fold's rule (`foldRules` in js/build/fold.mjs): the
 * read below replaces each bad byte, so rewriting the file would change a line nobody touched.
 * The lesson is dropped and the answer is null; the caller says so. The tier's agent files are
 * the ones that can be hand-edited in another encoding.
 */
export function appendAgentLesson(memDir, agent, lesson) {
  const d = path.join(memDir, 'agents');
  mkdirSync(d, { recursive: true });
  const f = path.join(d, `${agent}.md`);
  let bullets = [];
  if (existsSync(f)) {
    const raw = readFileSync(f);
    if (!isUtf8(raw)) return null;
    bullets = splitLines(raw.toString('utf8')).filter((l) => l.startsWith('- '));
  }
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-`
    + `${String(now.getDate()).padStart(2, '0')}`;
  bullets.push(`- ${day}: ${splitWords(lesson).join(' ')}`);
  bullets = bullets.slice(-MAX_AGENT_BULLETS);
  writeText(f, `# ${agent} \u2014 lessons\n${bullets.join('\n')}\n`);
  return f;
}

/**
 * `_frontmatter` — leading YAML-ish frontmatter as a flat map, plus the body.
 *
 * Exported since P6b, whose `memoryItems` reads `name` and `description` off a fact file
 * exactly as `_web_catalog._memory_items` does. That makes the web its SECOND owner, which
 * this port treats as a coverage event rather than a tidiness one — the fields it produces
 * are unreachable from a P6b cell (only the COUNT is consumed) and P6c's catalog cells are
 * what gate them.
 */
export function frontmatter(md) {
  const m = FRONTMATTER_RE.exec(md);
  if (!m) return [new Map(), md];
  const fm = new Map();
  for (const line of splitLines(m[1])) {
    const at = line.indexOf(':');
    if (at >= 0) {
      // `str.strip('"')` strips the character from BOTH ends, however many there are.
      fm.set(line.slice(0, at).trim(), line.slice(at + 1).trim().replace(/^"+|"+$/g, ''));
    }
  }
  return [fm, m[2]];
}

const fmGet = (fm, key) => (fm.has(key) ? fm.get(key) : '');

/** `Path.stem` for a filename. */
const stem = (name) => path.basename(name, path.extname(name));

/**
 * `mem_dir.glob("*.md")` — case-INSENSITIVE on Windows, as pathlib's glob is.
 * Not shared with `js/web/catalog.mjs`'s `globMd`, which sorts and rethrows a stat error other than "not there".
 */
function globMd(dir) {
  return listDir(dir).filter((n) => normcase(n).endsWith('.md')
    && isFile(path.join(dir, n)));
}

/** Stems that name the store's own files, never a fact — `MEMORY` is the index itself. */
export const RESERVED_STEMS = new Set(['memory', 'readme']);

/**
 * IS THIS TOP-LEVEL STEM A STORE DOCUMENT RATHER THAN A FACT? (D2) `memory` and `readme` in any case,
 * and any stem written wholly in capitals: `MEMORY`, `README`, `ARCHIVE-INDEX`. A person names the
 * documents that describe a store in capitals, and a fact is a lower-case slug. Without
 * this a hand-written `ARCHIVE-INDEX.md` was indexed as a fact under `misc`, listed to `learn`, and
 * counted by the curation nudge. A stem with no letter in it (`2026`) is no document: it has no case.
 *
 * ONE PREDICATE, EVERY READER: the plugins carry a twin (`geneseed-learn.js`), the console's
 * `isFurniture` and `geneseed memory rm` call this one, so a list and its count cannot disagree.
 */
export const isReservedStem = (stem) => RESERVED_STEMS.has(stem.toLowerCase())
  || (stem === stem.toUpperCase() && stem !== stem.toLowerCase());

/**
 * `_existing_slugs` — slugs already stored. learn never CREATES one of these; it may only
 * update or archive it by name (`writeMemories`).
 */
export function existingSlugs(memDir) {
  return new Set(globMd(memDir).map(stem).filter((s) => !isReservedStem(s)));
}

/**
 * How many facts a store holds, by the same test the console's list uses. No folder is no facts
 * (0); a folder that cannot be listed is null, so a row says "not read" rather than "no facts".
 * The first listing is only for that answer: `existingSlugs` reads a failure as empty.
 */
export function factCount(store) {
  try { readdirSync(store); } catch (e) { return e?.code === 'ENOENT' ? 0 : null; }
  return existingSlugs(store).size;
}

/** Lines of a text file, or null when it cannot be read. */
function readLines(p) {
  try { return splitLines(readText(p)); } catch { return null; }
}

/**
 * Write `text` only when the file does not already hold it. A second run of a rebuild then
 * touches nothing, which keeps `golden --idempotent` green and leaves the user's mtimes alone.
 */
function writeIfChanged(p, text) {
  const old = readLines(p);
  if (old && `${old.join('\n')}\n` === text) return;
  writeTextAtomic(p, text);
}

/** A topic name as a file stem: `[a-z0-9-]`, any other run becomes `-`, empty becomes `misc`. */
function topicSlug(raw) {
  return raw.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'misc';
}

/**
 * The topic a fact files under: `topic:`, else `type:`, else `misc`.
 *
 * NESTED `type:` IS ACCEPTED ON PURPOSE. The flat frontmatter parser trims keys, so Claude
 * Code's own memory shape, with `type:` indented under `metadata:`, reads as `type`.
 */
const topicOf = (fm) => topicSlug(fmGet(fm, 'topic') || fmGet(fm, 'type'));

/**
 * Every fact on disk, in the index's sort order: slug -> { desc, topic, body, mtime }. Top level only,
 * so `archive/` and `agents/` are never facts. Exported for learn's prompt, which lists them. `body`
 * and `mtime` (ms) are what `./memory-search.mjs` ranks by: the text, and which facts are newest.
 */
export function readFacts(memDir) {
  const facts = new Map();
  for (const name of sortPaths(globMd(memDir))) {
    const s = stem(name);
    if (isReservedStem(s)) continue;
    try {
      const file = path.join(memDir, name);
      const [fm, body] = frontmatter(readText(file));
      facts.set(s, { desc: fmGet(fm, 'description').trim(), topic: topicOf(fm), body: body.trim(), mtime: statSync(file).mtimeMs });
    } catch { continue; }
  }
  return facts;
}

/**
 * Every fact pointer the index holds now, from a flat MEMORY.md and from the topic files:
 * slug -> { title, rest }. `rest` is everything after the link, hook text included.
 */
export function indexedFacts(memDir) {
  const found = new Map();
  const tdir = path.join(memDir, TOPICS);
  const files = [path.join(memDir, 'MEMORY.md'), ...globMd(tdir).map((f) => path.join(tdir, f))];
  for (const f of files) {
    for (const line of readLines(f) ?? []) {
      const m = FACT_LINE_RE.exec(line.trim());
      if (m) found.set(m[2], { title: m[1], rest: m[3] });
    }
  }
  return found;
}

/**
 * What MEMORY.md holds that no index writer generated: the lines a person wrote.
 * `generated(slug)` says whether a flat pointer to that slug counts as generated too.
 */
export function indexNotes(memDir, generated) {
  return (readLines(path.join(memDir, 'MEMORY.md')) ?? []).filter((l) => {
    const t = l.trim();
    const flat = FACT_LINE_RE.exec(t);
    return t && t !== MEMORY_SEED.trim() && !isMapText(t) && !MAP_LINE_RE.test(t)
      && !(flat && generated(flat[2]));
  });
}

/**
 * Rewrite MEMORY.md as the map: one line per topic file with its fact count, at most
 * MAP_TOPIC_LINES of them and a count of the rest (`mapBody`, `./memory-search.mjs`).
 *
 * LINES THE MAP DID NOT GENERATE ARE CARRIED, so a note the user wrote into the index
 * survives. `generated(slug)` says which legacy flat fact pointers a rebuild has just moved into
 * topic files, and only those are dropped (D4): a pointer to a store document (`ARCHIVE-INDEX`) or
 * to a fact that is not on disk is no fact line, so it stays like any other line a person wrote.
 * With no topic and nothing carried, the file goes back to the seed.
 */
function writeMap(memDir, generated) {
  const idx = path.join(memDir, 'MEMORY.md');
  const carried = indexNotes(memDir, generated);
  const tdir = path.join(memDir, TOPICS);
  const counts = new Map(globMd(tdir).map(stem).map((t) => [t, (readLines(path.join(tdir, `${t}.md`)) ?? [])
    .filter((l) => FACT_LINE_RE.test(l.trim())).length]));
  const map = mapBody(counts);
  const body = [...(map.length ? ['', ...map] : []),
    ...(carried.length ? ['', ...carried] : [])];
  writeIfChanged(idx, body.length ? `${MEMORY_SEED}${body.join('\n')}\n` : MEMORY_SEED);
}

/** Remove the topics dir when nothing is left in it. */
function pruneTopicsDir(memDir) {
  try { rmdirSync(path.join(memDir, TOPICS)); } catch { /* not empty, or absent */ }
}

/**
 * Rebuild both index levels from the fact files on disk.
 *
 * A fact the index already points at keeps its existing line, title and hook included,
 * unless `refresh` is set. That makes a migration or a learn run lossless. `consolidate`
 * passes `refresh`, because it exists to re-read the descriptions; learn passes the slugs
 * it just UPDATED as `fresh`, because their old line describes a fact that is gone. Topic
 * files no topic uses any more are deleted: they are generated, never facts.
 */
function rebuildIndex(memDir, refresh, fresh = new Set()) {
  const facts = readFacts(memDir);
  const old = indexedFacts(memDir);
  const byTopic = new Map();
  for (const [slug, { desc, topic }] of facts) {
    const o = refresh || fresh.has(slug) ? null : old.get(slug);
    const line = o ? `- [${o.title}](../${slug}.md)${o.rest}`
      : `- [${slug}](../${slug}.md)${desc ? ` — ${desc}` : ''}`;
    if (!byTopic.has(topic)) byTopic.set(topic, []);
    byTopic.get(topic).push(line);
  }
  const tdir = path.join(memDir, TOPICS);
  for (const f of globMd(tdir)) {
    if (!byTopic.has(stem(f))) unlinkSync(path.join(tdir, f));
  }
  if (byTopic.size) mkdirSync(tdir, { recursive: true });
  for (const [topic, lines] of byTopic) {
    writeIfChanged(path.join(tdir, `${topic}.md`), `# ${topic}\n\n${lines.join('\n')}\n`);
  }
  if (!byTopic.size) pruneTopicsDir(memDir);
  // A flat pointer is generated, and so dropped, unless it names a STORE DOCUMENT (`ARCHIVE-INDEX.md`):
  // a fact's pointer has moved into a topic file, a dead one (no such file) is the old rule's, and
  // a document is no fact, so its line is one a person wrote and stays (D4).
  const known = new Set([...facts.keys()].map((slug) => slug.toLowerCase()));
  const documents = new Set(globMd(memDir).map((n) => stem(n).toLowerCase()).filter((s) => !known.has(s)));
  writeMap(memDir, (slug) => !documents.has(slug.toLowerCase()));
  return { facts, old };
}

/**
 * Move a flat MEMORY.md to the two-level index, once, at emit time.
 *
 * Acts only when MEMORY.md still holds a flat fact pointer and at least one fact exists, so
 * a seed-only store and an already-migrated store are left alone. It rewrites MEMORY.md and
 * `topics/*.md` only, never a fact file, and it keeps each pointer's own title and hook.
 */
export function migrateMemoryIndex(memDir) {
  if (!holdsFlatFacts(memDir)) return false;
  rebuildIndex(memDir, false);
  return true;
}

/**
 * Does MEMORY.md still hold a flat pointer to a STORED fact? The one test of "this index is flat",
 * for the migration and for the pick of always-on candidates (`alwaysOnCandidates`). A pointer to a
 * store document or to a fact that is gone is carried by the migration (D4) and is no fact to move,
 * so a migrated index that carries one is not flat, and the next emit finds nothing to do.
 */
export function holdsFlatFacts(memDir) {
  const lines = readLines(path.join(memDir, 'MEMORY.md'));
  if (!lines) return false;
  const slugs = new Set([...existingSlugs(memDir)].map((s) => s.toLowerCase()));
  return lines.some((l) => {
    const m = FACT_LINE_RE.exec(l.trim());
    return m !== null && slugs.has(m[2].toLowerCase());
  });
}

/**
 * The chunk with only the frontmatter keys a fact may take from the model: `name`, `description`,
 * `type` and `topic`, plus `metadata:` holding only its indented `type:`, which is Claude Code's own
 * memory shape (`topicOf` reads it as `type`) (review 2026-12, S3). Every other key is dropped:
 * `action:` is an instruction, not the fact, and a `force:` planted through a transcript would make
 * learn and consolidate leave the fact alone for good (`hasForce`). `frontmatter` reads an indented
 * `key:` line as that key, so `force` goes at any depth. Any other indented line continues the
 * key above it and shares its fate. A chunk with no frontmatter is unchanged. The OpenCode learn
 * plugin carries this function (tests/twins.mjs).
 */
function allowedFrontmatter(chunk) {
  const allowed = new Set(['name', 'description', 'type', 'topic']);
  const keyOf = (l) => (l.includes(':') ? l.slice(0, l.indexOf(':')).trim() : '');
  const lines = chunk.split('\n');
  const close = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (lines[0].trim() !== '---' || close < 0) return chunk;
  let parent = '';
  return lines.filter((l, i) => {
    if (i === 0 || i >= close) return true;
    if (/^\S/.test(l)) {
      parent = keyOf(l);
      return allowed.has(parent) || parent === 'metadata';
    }
    if (keyOf(l) === 'force') return false;
    return parent === 'metadata' ? keyOf(l) === 'type' : allowed.has(parent);
  }).join('\n');
}

/**
 * Whether the stored fact carries a `force:`. Such a fact is never updated or archived by
 * learn: the memory README's Bridge rule has it revised inline with its supersession
 * recorded, a `constraint` only by the user, and the model sees no fact's body or `force:`.
 */
function hasForce(memDir, slug) {
  try { return !!fmGet(frontmatter(readText(path.join(memDir, `${slug}.md`)))[0], 'force'); } catch {
    return false;
  }
}

/**
 * Move `<slug>.md` into `archive/`, never over a file already there: a taken name gets
 * `-2`, `-3`, ... A counter rather than a date, so a second archive the same day cannot
 * collide. RENAME, never unlink: an archived fact leaves the index but stays on disk.
 * Returns the path it landed at. The index is the caller's: `geneseed memory rm` drops the
 * line (`memoryDropIndex`), learn rebuilds both levels.
 */
export function archiveFact(memDir, slug) {
  const adir = path.join(memDir, 'archive');
  mkdirSync(adir, { recursive: true });
  let dest = path.join(adir, `${slug}.md`);
  for (let n = 2; existsSync(dest); n += 1) dest = path.join(adir, `${slug}-${n}.md`);
  renameSync(path.join(memDir, `${slug}.md`), dest);
  return dest;
}

/**
 * `_write_memories` — split the model output into files and apply each, then rebuild the
 * two-level index from disk with the same builder `consolidate` uses. A rebuild rather than
 * an append, so a legacy flat index is migrated on the way and a topic count can never
 * drift from its file. `existing` is MUTATED to match the store afterwards.
 *
 * A chunk's frontmatter `action:` says what to do with its `name:`:
 *   - none (or `create`): write a NEW fact; a slug already stored is skipped;
 *   - `update`: archive the stored fact (`archiveFact`), then write this text, which the
 *     model has merged, in its place. The model sees only the description, so the old
 *     body, links and extra frontmatter survive in `archive/` and every update is reversible;
 *   - `archive`: move the stored fact to `archive/` (`archiveFact`).
 * An update or archive naming no stored fact, or one carrying a `force:` (`hasForce`), is
 * skipped, as is any other action, and each slug is acted on once per reply.
 * Whatever it writes keeps only the frontmatter keys `allowedFrontmatter` allows.
 *
 * A reserved stem is refused (`name: MEMORY` would overwrite the index), and names compare
 * LOWERCASE: on Windows and macOS `User-Prefs.md` and `user-prefs.md` are one file, so a
 * case variant of a stored slug would overwrite it. An update or archive therefore acts on
 * the STORED spelling, whatever case the model used.
 *
 * A CREATE THAT REPEATS A STORED FACT IS NOT WRITTEN (D9). The prompt lists the stored facts that match the
 * notes (`pickStored`), but a model can still restate one under a new slug, and a store that grows a copy per
 * distil is the failure this guards (a work machine reached ~1 200 facts in a week). A create whose
 * `nearestFact` similarity reaches DUPLICATE_SIMILARITY is skipped and named in `skipped`, for the caller to
 * report: never silent, because a false skip loses a fact. The fix is the model's to make, as an `action: update`.
 *
 * Returns `{ created, updated, archived, skipped }`; the first three are lists of slugs, `skipped` of
 * `<slug>: near-duplicate of <stored slug>, skipped` lines.
 */
export function writeMemories(modelOutput, memDir, existing) {
  const stored = new Map([...existing].map((s) => [s.toLowerCase(), s]));
  const done = new Set();
  const res = { created: [], updated: [], archived: [], skipped: [] };
  let corpus = null;   // the stored facts, read once and only when a create needs them
  for (let chunk of modelOutput.split(FILE_SEP_RE)) {
    chunk = chunk.trim();
    if (!chunk || chunk.toUpperCase() === 'NOTHING') continue;
    const [fm, text] = frontmatter(chunk);
    const name = fmGet(fm, 'name').trim();
    const key = name.toLowerCase();
    const action = fmGet(fm, 'action').trim().toLowerCase() || 'create';
    if (!MEMORY_SLUG_RE.test(name) || isReservedStem(name) || done.has(key)) continue;
    const slug = stored.get(key);
    if (slug && action !== 'create' && hasForce(memDir, slug)) continue;
    const body = `${allowedFrontmatter(chunk).replace(/\n+$/, '')}\n`;
    if (action === 'create' && !slug) {
      corpus ??= readFacts(memDir);
      const fact = { desc: fmGet(fm, 'description').trim(), topic: topicOf(fm), body: text.trim() };
      const near = nearestFact(corpus, { slug: name, ...fact });
      if (near && near.similarity >= DUPLICATE_SIMILARITY) {
        res.skipped.push(`${name}: near-duplicate of ${near.slug}, skipped`);
        done.add(key);
        continue;
      }
      corpus.set(name, fact);
      writeText(path.join(memDir, `${name}.md`), body);
      existing.add(name);
      stored.set(key, name);
      res.created.push(name);
    } else if (action === 'update' && slug) {
      archiveFact(memDir, slug);   // the old version first: the model never saw its body
      writeText(path.join(memDir, `${slug}.md`), body);
      res.updated.push(slug);
    } else if (action === 'archive' && slug) {
      archiveFact(memDir, slug);
      existing.delete(slug);
      stored.delete(key);
      res.archived.push(slug);
    } else continue;
    done.add(key);
  }
  if (res.created.length || res.updated.length || res.archived.length) {
    rebuildIndex(memDir, false, new Set(res.updated));
  }
  return res;
}

/**
 * Remove the index line(s) naming `<name>.md`.
 *
 * ITS PYTHON HOME IS THE TUI, and it is here because this is where its SIBLINGS' twins are:
 * `appendAgentLesson` writes the index lines this deletes and `consolidateMemory` rebuilds
 * them, so the three rules about MEMORY.md's format live together rather than one of them
 * living beside a web endpoint. P7 ports the TUI's memory view onto this same function.
 *
 * The P6f plan asked whether P5's `learn` had already brought it across. It had not —
 * nothing in `js/` referenced it — which is the third time a plan's "already ported" column
 * was answered by reading rather than by trusting.
 *
 * SUBSTRING, NOT PARSE: any line containing `(<name>.md)` goes,
 * so a hand-written index in a different shape still loses its entry. And the file is only
 * REWRITTEN when something actually changed, which keeps a delete of an unindexed fact from
 * touching the user's mtime.
 *
 * BOTH LEVELS: the `(<name>.md)` line of a legacy flat MEMORY.md, and the `(../<name>.md)`
 * line of whichever topic file holds it. A topic file left with no fact is deleted, and the
 * map's counts are refreshed only when a topic file changed. Matching the two exact forms
 * keeps `b` from taking `ab.md` with it.
 */
export function memoryDropIndex(memDir, name) {
  dropLines(path.join(memDir, 'MEMORY.md'), `(${name}.md)`);
  const tdir = path.join(memDir, TOPICS);
  let touched = false;
  for (const f of globMd(tdir)) {
    const p = path.join(tdir, f);
    const left = dropLines(p, `(../${name}.md)`);
    if (!left) continue;
    touched = true;
    if (!left.some((l) => FACT_LINE_RE.test(l.trim()))) {
      try { unlinkSync(p); } catch { /* as below */ }
    }
  }
  if (!touched) return;
  pruneTopicsDir(memDir);
  try { writeMap(memDir, () => false); } catch { /* best-effort */ }
}

/** Drop every line holding `needle`; the kept lines when something went, else null. */
function dropLines(p, needle) {
  const lines = readLines(p);
  if (!lines) return null;        // unreadable: nothing to drop
  const keep = lines.filter((ln) => !ln.includes(needle));
  if (keep.length === lines.length) return null;
  try {
    writeTextAtomic(p, `${keep.join('\n')}\n`);
  } catch { /* best-effort */ }
  return keep;
}

/**
 * Move a runtime store aside to a sibling
 * `archived-<name>/<timestamp>/`.
 *
 * NEVER a delete. Memory is the one thing in this system a user cannot rebuild, so the
 * destructive verb's most destructive option is still a move.
 *
 * `renameSync` rather than a copy-then-delete: the destination is a SIBLING of the source, so
 * it is the same device by construction and a cross-device fallback has nothing to do.
 * shortcut: rename only, and the day a store can live on another volume this needs a copy path.
 *
 * `move` is `copyFileSync` for a file that must stay readable until its replacement lands.
 * `parent` is overridden only for a retired skill folder, whose sibling would sit inside the
 * host's `skills/` scan root and load again: it goes to `<cfg>/archived-skills/<name>/` instead.
 */
export function archiveStore(store, move = renameSync,
  parent = path.join(path.dirname(store), `archived-${path.basename(store)}`)) {
  // `toLocaleString('sv-SE')` — LOCAL time, matching the old hand-rolled stamp
  // (`getHours()`/`getMinutes()`/`getSeconds()` are all local-time getters, unlike
  // `toISOString()`'s UTC). sv-SE's default format is already zero-padded
  // "YYYY-MM-DD HH:MM:SS"; stripping the punctuation and reinserting one dash reproduces
  // the exact `YYYYMMDD-HHMMSS` shape the padStart version built by hand.
  const stamp = new Date().toLocaleString('sv-SE').replace(/\D/g, '').replace(/^(\d{8})/, '$1-');
  // A taken name gets `-2`, …: two moves in one second must not fail the second.
  let dest = path.join(parent, stamp);
  for (let n = 2; existsSync(dest); n += 1) dest = path.join(parent, `${stamp}-${n}`);
  mkdirSync(parent, { recursive: true });
  move(store, dest);
  return dest;
}

/**
 * `consolidate_memory` — rebuild both index levels from the fact files actually on disk:
 * index orphans, prune dead lines, refresh each line from its fact's description, report
 * duplicate descriptions. It REPORTS them and never merges: merging is a judgement, made by
 * the model at learn time (`writeMemories`'s `update`) or by the user, never by this rebuild. `added` and
 * `pruned` compare against the pointers of BOTH levels, so a migration counts as neither.
 *
 * TWO DOORS, ONE REBUILD. The hook's `learn --consolidate` (`hooks-learn.mjs`) and the CLI's
 * `geneseed memory consolidate` (`js/maintain/memory.mjs`) both land here, never on a copy.
 */
export function consolidateMemory(memDir) {
  const { facts, old } = rebuildIndex(memDir, true);
  const seen = new Map();
  const dups = [];
  for (const [slug, { desc }] of facts) {
    if (desc && seen.has(desc)) dups.push([seen.get(desc), slug]);
    if (!seen.has(desc)) seen.set(desc, slug);
  }
  const added = [...facts.keys()].filter((s) => !old.has(s)).sort();
  const pruned = [...old.keys()].filter((s) => !facts.has(s)).sort();
  return { added, pruned, duplicates: dups };
}

/**
 * `## R<n> — Title`, anchored at column 0 so a rule body's fenced code and the stub's
 * indented format example never parse as rules.
 *
 * The whitespace classes are `WHITESPACE`, not `\s`: this pattern runs over a HAND-EDITED
 * file, which is where a non-breaking space actually turns up. `\S` is its complement for
 * the same reason.
 *
 * `\d` IS LEFT ASCII, and that is a declared divergence rather than an oversight, unlike
 * `ruleFields` (`js/web/user-files.mjs`), which uses `\p{Nd}`. No theme seeds a non-ASCII rule id, no build
 * writes one, and the web editor cannot produce one either — it writes `R<n>` itself from
 * `max(ids) + 1`. Widening this to match would only move the gap one line down, to whatever
 * parses the captured digits back into a number.
 */
const RULE_HEAD_RE = new RegExp(
  `^##[${WHITESPACE}]+R(\\d+)[${WHITESPACE}]*[—–-]+[${WHITESPACE}]*`
  + `([^${WHITESPACE}].*?)[${WHITESPACE}]*$`,
);

/**
 * A line `parseRules` reads as the edge of a rule: `## ` ends the current block, and a
 * `RULE_HEAD_RE` line opens one (a non-breaking space after `##` does the second, not the first).
 * ONE predicate for both the parser and `ruleFields`, so a body the writer accepts can never
 * split or forge a rule when read back.
 */
export const isRuleEdge = (line) => line.startsWith('## ') || RULE_HEAD_RE.test(line);

const META_RE = new RegExp(`^\\((.+)\\)[${WHITESPACE}]*$`);

/** `{}` when the line is body rather than metadata. */
function parseRuleMeta(line) {
  const m = META_RE.exec(stripWhitespace(line));
  if (!m) return {};
  const meta = {};
  for (const part of m[1].split('|')) {
    const at = part.indexOf(':');
    if (at < 0) continue;               // `partition` with no separator — not a pair
    const key = stripWhitespace(part.slice(0, at)).toLowerCase().replaceAll(' ', '_');
    if (['scope', 'source', 'trial_until'].includes(key)) {
      meta[key] = stripWhitespace(part.slice(at + 1));
    }
  }
  return meta;
}

/**
 * `user-rules.md` parsed to `[rules, warnings]`.
 *
 * Every rule carries its `start`/`end` LINE INDICES, which is what lets `apiRulesMutate`
 * splice exactly one block and leave every other byte of the user's file — prose,
 * formatting, hand-written sections — untouched.
 * @returns {[Array<{id: number, start: number, end: number} & Record<string, any>>, string[]]}
 */
export function parseRules(text) {
  const lines = splitLines(text);
  const rules = [];
  const warnings = [];
  const seen = new Set();
  for (let idx = 0; idx < lines.length; idx += 1) {
    const m = RULE_HEAD_RE.exec(lines[idx]);
    if (!m) continue;
    let end = lines.length;
    for (let j = idx + 1; j < lines.length; j += 1) {
      if (isRuleEdge(lines[j])) { end = j; break; }
    }
    const rid = Number(m[1]);
    if (seen.has(rid)) warnings.push(`duplicate rule id R${rid}`);
    seen.add(rid);
    let k = idx + 1;
    while (k < end && !stripWhitespace(lines[k])) k += 1;
    const meta = k < end ? parseRuleMeta(lines[k]) : {};
    if (Object.keys(meta).length) k += 1;
    rules.push({
      id: rid,
      title: m[2],
      scope: Object.hasOwn(meta, 'scope') ? meta.scope : 'project',
      source: Object.hasOwn(meta, 'source') ? meta.source : '',
      trial_until: Object.hasOwn(meta, 'trial_until') ? meta.trial_until : '',
      body: stripWhitespace(lines.slice(k, end).join('\n')),
      start: idx,
      end,
    });
  }
  return [rules, warnings];
}

// The draft's block headings: the fold writes them, `parseDraft` reads them, and the approval flow
// (src/skills/rule/approve.md, js/build/rule-decide.mjs) names them, so a change here changes both.
export const draftRuleHead = (host, title) => `## Rule from ${host}: ${title}`;
export const draftChoiceHead = (file) => `## Choose: ${file}`;
const DRAFT_RULE_RE = /^## Rule from ([^:]+): (.+)$/;
const DRAFT_CHOICE = draftChoiceHead('');

/**
 * The blocks of `user-rules.draft.md`, as `{title, host, key, body}`, in file order. A
 * `## Rule from <host>: <title>` block is a pointer line, then the rule. A `## Choose: <file>` block
 * is a question about two files, so it keeps its title alone. Every other heading (`## Renumbered`,
 * the file's record of past decisions) ends the block before it and adds none. `key` is the
 * pointer line's `sha256`, the block's row in the ledger.
 */
export function parseDraft(text) {
  const out = [];
  let open = null;
  for (const line of splitLines(text)) {
    if (line.startsWith('## ')) {
      const rule = DRAFT_RULE_RE.exec(line);
      open = rule ? { title: rule[2], host: rule[1], lines: [] }
        : line.startsWith(DRAFT_CHOICE) ? { title: line.slice(3), host: null, lines: [] } : null;
      if (open) out.push(open);
    } else open?.lines.push(line);
  }
  return out.map(({ title, host, lines }) => ({
    title, host, key: /sha256: (\w+)/.exec(lines[0] ?? '')?.[1],
    body: host ? stripWhitespace(lines.slice(1).join('\n')) : '',
  }));
}

/**
 * The ledger, or an empty one. One that holds nothing counts as empty and is written whole by the
 * next item, because a key set on `[]` never reaches the file and the item would be reported on
 * every emit. Anything else that is no ledger throws: treating it as empty would draft every
 * decided item again, and the failed step is what the user should see.
 */
export function readFoldState(shared) {
  const blank = (v) => v === null || v === undefined || (Array.isArray(v) && !v.length);
  if (!existsSync(shared.foldState)) return { version: 1, items: {} };
  const text = readFileSync(shared.foldState, 'utf8');
  const state = text.trim() ? JSON.parse(text) : null;
  if (blank(state)) return { version: 1, items: {} };
  if (!isDict(state) || !(blank(state.items) || isDict(state.items))) {
    throw new Error(`${shared.foldState} is not a ledger`);
  }
  if (blank(state.items)) state.items = {};
  return state;
}

export const itemKey = (kind, host, bytes) => createHash('sha256').update(`${kind}\0${host}\0`).update(bytes).digest('hex');

const DRAFT_HEAD = '# User rules — draft\n\nNot active. The rule Rite or the console applies decisions.\n';

/**
 * A block in the draft and a C7 record. The key names the host too, so two hosts holding the same
 * text are two decisions. Draft first: a stop between the writes leaves a block the next run
 * recognises, not a lost one. `extra` rides on the ledger row (`fact`, for a memory candidate).
 *
 * HERE, NOT IN THE FOLD, since D31: the tier's memory step (`ensureSharedTier`, `stubs.mjs`) drafts too,
 * and `fold.mjs` imports `stubs.mjs` for its seeds, so the fold's home for this would be a cycle.
 */
export function draftItem(kind, key, block, tally, { host, shared, dryRun, report }, extra = {}) {
  const state = readFoldState(shared);
  if (state.items[key]) return;
  report[tally] += 1;
  if (dryRun) return;
  const text = existsSync(shared.draft) ? readText(shared.draft) : DRAFT_HEAD;
  if (!text.includes(`sha256: ${key}`)) writeTextAtomic(shared.draft, `${text}\n${block}`);
  state.items[key] = { kind, host, state: 'pending', ...extra };
  writeTextAtomic(shared.foldState, `${jsonDumpsIndent(state)}\n`);
}

/**
 * The part of a flat MEMORY.md the session hook used to inject, in characters. Memory was the 4th
 * of 5 session files, and what the 9 000-character payload left after the rules, profile and
 * wiki was cut by position (`capToRoom`): 3 072 of 8 509 characters on the machine this was
 * measured on (2026-11-18). A rule whose pointer sat inside that part was in force by ACCIDENT of
 * its line number, which is exactly what a draft asks the user to turn into a decision.
 */
export const LEGACY_INJECT_CHARS = 3072;
/** At most this many candidates are drafted at one migration: a console of 100 drafts is noise. */
export const MAX_ALWAYS_ON = 30;
const ALWAYS_WORDS_RE = /\b(?:always|never|toujours|jamais)\b/i;
const DRAFT_BODY_MAX = 1500;
const DRAFT_TITLE_MAX = 100;
export const MEMORY_DRAFT_HOST = 'memory';

const LEARN_UNSET = 'dormant ($GENESEED_LLM unset)';

// ---- gate log twin: BEGIN
/**
 * THE GATE LOG: one JSON line per decision the distil's write took, beside the store it decided for
 * (`memory/.gate-log.jsonl`). `learn-last.json` keeps only the last run's verdict, so nothing could say how many
 * candidates a week were accepted, merged or turned away, nor why: the console's memory page charts this file.
 * Not a `.md`, so no index, no `learn` listing and no change report ever reads it as a fact.
 *
 * A decision is `created`, `merged` (an `action: update`), `archived`, `duplicate` (a create the near-duplicate
 * guard turned away, `of` naming the stored fact), `nothing` (the model said NOTHING, or nothing it said was a
 * memory file) or `failed` (the call failed: `reason` says how). A run that wrote nothing still logs one line, so
 * the log counts the runs that were turned away, not only the facts that got in.
 *
 * The OpenCode learn plugin's copy is made by `node tests/twins.mjs --write`; edit this one.
 */
export const GATE_LOG = '.gate-log.jsonl';
/** Past this many lines the oldest are dropped: a log a page charts, not an audit trail. */
export const GATE_LOG_KEEP = 5000;
const DUPLICATE_LINE_RE = /^(\S+): near-duplicate of (\S+), skipped$/;

/** The log lines of one write: `res` is `writeMemories`'s answer, or null when the call failed (`fail` says how). */
export function gateEntries(res, { at, source, host, fail = '' }) {
  const head = { at, source, host };
  if (!res) return [{ ...head, decision: 'failed', reason: String(fail || 'no reply').slice(0, 200) }];
  const rows = [];
  for (const slug of res.created) rows.push({ ...head, decision: 'created', slug });
  for (const slug of res.updated) rows.push({ ...head, decision: 'merged', slug });
  for (const slug of res.archived) rows.push({ ...head, decision: 'archived', slug });
  for (const line of res.skipped) {
    const m = DUPLICATE_LINE_RE.exec(line);
    if (m) rows.push({ ...head, decision: 'duplicate', slug: m[1], of: m[2] });
  }
  if (!rows.length) rows.push({ ...head, decision: 'nothing', reason: fail ? String(fail).slice(0, 200) : 'nothing stored' });
  return rows;
}

/** Keep the newest GATE_LOG_KEEP of a log's lines, or null when it is still within the cap. */
export function trimGateLog(text) {
  const lines = text.split('\n').filter((l) => l.trim());
  return lines.length > GATE_LOG_KEEP ? `${lines.slice(-GATE_LOG_KEEP).join('\n')}\n` : null;
}
// ---- gate log twin: END

/**
 * Append a write's decisions to the store's gate log, and trim it past the cap. Never throws: a log is a favour,
 * and a hook that cannot write it must still have stored the fact.
 */
export function appendGateLog(memDir, entries) {
  if (!memDir || !entries.length) return;
  const f = path.join(memDir, GATE_LOG);
  try {
    appendFileSync(f, entries.map((e) => `${JSON.stringify(e)}\n`).join(''));
    // Trim only when the file is large enough to be past the cap, so the common append reads nothing.
    if (statSync(f).size > GATE_LOG_KEEP * 120) {
      const kept = trimGateLog(readFileSync(f, 'utf8'));
      if (kept !== null) writeTextAtomic(f, kept);
    }
  } catch { /* the log never fails a write */ }
}

/** The store's gate log, oldest first; a line that is not a JSON object is skipped. [] with no log. */
export function readGateLog(memDir) {
  let text = '';
  try { text = readFileSync(path.join(memDir, GATE_LOG), 'utf8'); } catch { return []; }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line);
      if (isDict(v) && typeof v.decision === 'string') rows.push(v);
    } catch { /* a torn line from a killed writer */ }
  }
  return rows;
}

/**
 * The last distil run's verdict, `<machine cache>/learn-last.json`: `{ at, ok, reason, facts }`. The detached
 * worker has no stdio, so this file is the only place its failure (a refused command, a timeout, a lapsed
 * login) can surface: `status` and `doctor` read it, so "active" is never the whole story. `reason` is one line.
 */
const LEARN_LAST = 'learn-last.json';
export function learnLastFile() {
  try { return path.join(sharedPaths().root, 'cache', LEARN_LAST); } catch { return null; }
}
export function writeLearnLast(ok, reason, facts = 0, { runningFor = 0 } = {}) {
  const file = learnLastFile();
  if (!file) return;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const line = String(reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const now = Date.now();
    // `ok: null` + `by`: a run that has begun and says by when it must be over. Nothing else ever clears it but the
    // run's own end, so a run still marked running past `by` hung: a model CLI whose own child never exits.
    const row = runningFor > 0
      ? { at: new Date(now).toISOString(), ok: null, running: true, by: new Date(now + runningFor * 1000).toISOString(), reason: 'running', facts: 0 }
      : { at: new Date(now).toISOString(), ok: !!ok, reason: line, facts };
    writeTextAtomic(file, `${JSON.stringify(row)}\n`);
  } catch { /* a verdict is a favour, never a failed hook */ }
}
/** The verdict, or null: no run yet, or an unreadable file. */
export function readLearnLast(file = learnLastFile()) {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'));
    return isDict(v) && (typeof v.ok === 'boolean' || v.running === true) ? v : null;
  } catch { return null; }
}
/** ` · last run failed <date>: <reason>` for a failed verdict, else ''. A success adds nothing. */
export function learnLastNote(last, now = Date.now()) {
  if (!last) return '';
  // The file is read from disk and printed to a terminal: a date that is not an ISO date is dropped, and the reason
  // loses its control characters (an ESC sequence would drive the terminal) and is cut.
  const day = /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?$/.test(String(last.at)) ? String(last.at).slice(0, 10) : 'an unknown date';
  if (last.running === true) {
    const by = Date.parse(String(last.by));
    return Number.isFinite(by) && now > by ? ` · last run stuck since ${day}` : '';
  }
  if (last.ok !== false) return '';
  const reason = String(last.reason || '').replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 200) || 'no reason recorded';
  return ` · last run failed ${day}: ${reason}`;
}

/**
 * Whether `learn` can run (D12, D9), per host of the installs present. One wording for `status` and
 * `doctor`. Pure: the caller reads the files.
 *
 * The Claude-shaped hook runs `$GENESEED_LLM` when the user set one, read from the HOOK's env — which
 * Claude Code builds from the shell AND from the `"env"` object of the settings files, so `settingsEnv`
 * carries those objects in (this verb runs in a terminal or the web daemon, which see neither). Else it
 * runs the command its `--learn-model` gives (O13), which the manifest records (`baked`). A command equal
 * to what is Geneseed's (`recorded`: `baked`, or an older build's `settings_env` value) reads as the
 * `--learn` choice (`active (haiku)`); any other is the user's (`active (set by you)`). With no command,
 * `--learn off` reads `off` and anything else `dormant`.
 * OpenCode's learn plugin distils with the session's own model and reads no `$GENESEED_LLM` at all.
 * Bob's Stop payload carries no transcript, so learn returns at once there: not dormant, n/a.
 *
 * `last` is `readLearnLast()`: a failed verdict appends ` · last run failed <date>: <reason>`, a run still marked
 * running past its `by` ` · last run stuck since <date>`. The file is machine-wide: it holds the latest run of any install.
 * `installs` is `[{ host, settingsEnv?: object[], recorded?: string|null, baked?: string|null, learn?: string|null }]`;
 * with none, the env alone answers, as before.
 */
export function learnState(env = process.env, installs = [], last = null) {
  if (!installs.length) return env.GENESEED_LLM ? `active${learnLastNote(last)}` : LEARN_UNSET;
  const byHost = new Map();
  for (const { host, settingsEnv = [], recorded = null, baked = null, learn = null } of installs) {
    let state;
    if (host === 'opencode') state = 'active (session model)';
    else if (host === 'bob') state = 'n/a (Bob sends no transcript)';
    // Antigravity falls through to the env search below: its learn runs from the shell's `$GENESEED_LLM`
    // (agy has no settings `env` file), or the command its `--learn-model` baked.
    else {
      // The files run user < project < local, and Claude Code applies the later one: search from the end.
      // A `$GENESEED_LLM` wins in the hook (O13); without one, the hook runs the command its `--learn-model` gives.
      const set = [...settingsEnv].reverse().find((e) => isDict(e) && e.GENESEED_LLM)?.GENESEED_LLM || env.GENESEED_LLM || '';
      const llm = set || baked || '';
      if (!llm) state = learn === 'off' ? 'off' : LEARN_UNSET;
      else if (recorded && recorded === llm) state = `active (${/--model\s+(\S+)/.exec(llm)?.[1] ?? 'session model'})`;
      else state = 'active (set by you)';
    }
    if (!byHost.has(host)) byHost.set(host, new Set());
    byHost.get(host).add(state);
  }
  const line = [...byHost].map(([host, states]) => `${host}: ${[...states].join(' / ')}`).join(' · ');
  // The verdict is the machine's, not a host's: said once, and only where something is active to be wrong.
  return /active/.test(line) ? line + learnLastNote(last) : line;
}

const oneLine = (text, max) => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/**
 * A fact's text as a rule body. A `## ` line would end the draft's block and open another, so it
 * is demoted to `### `; a long fact is cut and says where the rest is. The description stands in
 * for an empty body.
 */
function draftBody(body, desc) {
  const text = stripWhitespace(body.replace(/^## /gm, '### ')) || desc;
  return text.length > DRAFT_BODY_MAX ? `${text.slice(0, DRAFT_BODY_MAX)}…\n(cut: the whole fact is in memory/)` : text;
}

/**
 * The facts a FLAT index would have loaded at every session and that read as standing rules (D31),
 * picked without a model: `force: constraint`, or a `feedback` fact whose pointer sat in the
 * injected part (`LEGACY_INJECT_CHARS`), or a `feedback` fact whose description says always,
 * never (or toujours, jamais). Priority in that order, then slug; `[]` for a store that is
 * not flat, so a second emit picks nothing. Read BEFORE `migrateMemoryIndex`, which erases the
 * flat index. Each is `{ slug, title, body, reason }`.
 */
export function alwaysOnCandidates(memDir) {
  if (!holdsFlatFacts(memDir)) return [];
  const lines = readLines(path.join(memDir, 'MEMORY.md'));
  const injected = new Set();
  let at = 0;
  for (const line of lines) {
    at += line.length + 1;
    const m = FACT_LINE_RE.exec(line.trim());
    if (m && at <= LEGACY_INJECT_CHARS) injected.add(m[2].toLowerCase());
  }
  const rank = { constraint: 0, injected: 1, described: 2 };
  const found = [];
  for (const slug of [...existingSlugs(memDir)].sort()) {
    let fm; let body;
    try { [fm, body] = frontmatter(readText(path.join(memDir, `${slug}.md`))); } catch { continue; }
    const desc = fmGet(fm, 'description').trim();
    // The TYPE, not the topic: `topic:` only files the fact, and a `type: feedback` fact filed under
    // `topic: git` is still a rule about how to work. (A nested `metadata: type:` reads as `type`.)
    const feedback = topicSlug(fmGet(fm, 'type')) === 'feedback';
    const reason = fmGet(fm, 'force').trim().toLowerCase() === 'constraint' ? 'constraint'
      : feedback && injected.has(slug.toLowerCase()) ? 'injected'
        : feedback && ALWAYS_WORDS_RE.test(desc) ? 'described' : null;
    if (!reason) continue;
    found.push({ slug, reason, title: oneLine(desc || slug, DRAFT_TITLE_MAX), body: draftBody(body, desc) });
  }
  return found.sort((a, b) => rank[a.reason] - rank[b.reason]).slice(0, MAX_ALWAYS_ON);
}

/**
 * Write each candidate as a draft through the fold's own path, one block and one ledger row, with
 * the fact's slug on the row: the draft is not loaded until approved (D32), and the row
 * is decided by the user. Idempotent: `draftItem` skips a key the ledger holds,
 * decided or not. Never touches `user-rules.md`; approval is the console's or the Rite's.
 */
export function draftAlwaysOn(shared, candidates) {
  const ctx = { host: MEMORY_DRAFT_HOST, shared, dryRun: false, report: { rules: 0 } };
  let n = 0;
  for (const c of candidates) {
    // The key is the text the way `rule-decide.mjs` re-reads it, so the block can be decided.
    const [rules] = parseRules(`## R0 — ${c.title}\n${c.body}\n`);
    if (rules.length !== 1) continue;
    n += 1;
    const key = itemKey('rule', MEMORY_DRAFT_HOST, `${rules[0].title}\n${rules[0].body}`);
    draftItem('rule', key, `${draftRuleHead(MEMORY_DRAFT_HOST, c.title)}\n`
      + `(source: ${path.join(shared.memory, `${c.slug}.md`)} | old: R${n} | sha256: ${key})\n`
      + `${c.body}\n`, 'rules', ctx, { fact: c.slug });
  }
  return ctx.report.rules;
}
