/**
 * `harness diff`. What a DEPLOYED install has that a fresh
 * render of `src/` does not, so in-place edits can be reviewed and back-ported.
 *
 * The verb's entire user-visible payload is the unified diff, and `js/lib/udiff.mjs` is
 * where that lives: a port of `difflib.unified_diff`, which has no JS equivalent.
 *
 * `diffCollect` runs a whole GLOBAL EMIT into a temp dir. That call is why this file imports
 * `bin/build-driver.mjs` — the same in-process route `js/build/generate.mjs` uses for `build`,
 * under the same transitive `child_process` ban.
 *
 * WHAT NO CELL CAN VARY, stated rather than left implicit:
 *
 *   * **The diff algorithm.** A cell can produce ONE edited file and see one hunk. It cannot
 *     produce the shapes where `difflib`'s choices differ from any other diff's — ties, the
 *     recursion's alignment, and above all `autojunk`, which only engages at 200 lines and
 *     changes the hunks on every real harness file. No Node test drives `unifiedDiff`
 *     directly, so beyond the one hunk the `diff/--full-…` cell sees, nothing pins these
 *     shapes today.
 *   * **The timestamp.** `writeImprovements` names the file `improvements-%Y%m%d-%H%M%S.md`
 *     and stamps the report with the current time, so two runs cannot write the
 *     same bytes across a second boundary — and a cell runs them in sequence, so the boundary
 *     is a coin flip. The cell harness normalises both spellings out of the snapshot, which
 *     costs the FORMAT assertion and pays it back in `tests/unit/hook_cli.test.mjs`'s
 *     `the improvements filename is stamped the declared way` — absolute, and asserted
 *     directly rather than by comparison, because a check made tolerant of a value owes one
 *     somewhere else.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { PRIMARY_AGENT_SRC, emitGlobalInto } from '../build/driver.mjs';
import { rglobFiles } from '../build/emit-common.mjs';
import { CONFIG, makeCfg } from '../build/source.mjs';
import { sourceFingerprint } from '../build/version.mjs';
import {
  GLOBAL_MANIFEST, VERSION_MARKER, expanduser, isGlobalInstall, opencodeConfigDir, resolvePath,
} from '../hosts/hosts.mjs';
import {
  EMIT_HOST_SCOPE, defaultTheme, doctrinesForBuild, excludedRulesOfDir,
  contextWindowOfDir, excludedSkillsOfDir, gatesOfDir, sharedTierOfDir, tiersOfDir, learnOfDir,
  footprintOfDir, modeOfDir, postureOfDir,
  trustOfDir,
  readJsonMaybe, readMaybe, renderedTier, themeOfDir,
} from '../hosts/installs.mjs';
import { hashesOf, ownedState, safeLeaf, textHash } from '../hosts/owned.mjs';
import { hostGlobalInstalls as globalInstalls } from '../hosts/excludes.mjs';
import { unifiedDiff, splitLines } from '../lib/udiff.mjs';
import { printOut, printErr, readText, writeText, isFile } from '../lib/fs.mjs';
import { NOTES_DIRS, sharedPaths } from '../lib/machine-dir.mjs';
import { normcase, toPlatformPath } from '../lib/paths.mjs';
import { projectNotesDir } from '../hosts/spec-feedback.mjs';
import { relPosix } from '../lib/text.mjs';
import { migratedKitsOfDir } from '../maintain/kit-migration.mjs';

/**
 * This process's start, in epoch seconds.
 *
 * `flushExportNotes` is its only reader. Module load is the sampling moment: the entry
 * imports this module before it parses an argument, so nothing an invocation does can have
 * happened before it.
 */
const T0 = Date.now() / 1000;

/**
 * How an owned file is keyed for drift.
 *
 * `.geneseed-version` carries a build-DATE stamp that is not a local edit, so it is keyed on
 * the fingerprint token alone. Splitting on `/\s+/` collapses runs AND strips leading
 * whitespace, which `String.split(' ')` does neither of.
 */
export function cmpKey(rel, text) {
  if (rel === VERSION_MARKER) {
    const toks = text.split(/\s+/).filter((s) => s !== '');
    return toks.length ? toks[0] : text;
  }
  return text;
}

/** The files a global install claims, per its manifest. */
function ownedSet(d, data = readJsonMaybe(path.join(d, GLOBAL_MANIFEST))) {
  if (data === null || typeof data !== 'object') return new Set();
  const owned = data.owned;
  return new Set(Array.isArray(owned) ? owned : []);
}

/**
 * "project" or "global", defaulting to "global".
 *
 * Every manifest predating this key is a GLOBAL install, so a missing key, an unreadable file
 * and a malformed one all read as "global". An EMPTY string falls back too, which
 * `?? 'global'` alone would not do.
 */
export function manifestScope(d) {
  const data = readJsonMaybe(path.join(d, GLOBAL_MANIFEST));
  if (data === null || typeof data !== 'object') return 'global';
  return data.scope || 'global';
}

/**
 * Swallows the emit's stdout and nothing else.
 *
 * The emit prints its own summary line, which is not part of `diff`'s output; it is
 * swallowed and stderr goes through, so a WARN from the emit still reaches the user. Both
 * halves matter and only the first needs code here — `printOut` and every driver funnel go
 * through `process.stdout.write`, so replacing that one method is the whole redirect.
 *
 * `finally`, because the emit can throw: a swallow that leaked would silence every later line
 * this process printed, including the refusal explaining why.
 */
export function withStdoutSwallowed(fn) {
  const real = process.stdout.write.bind(process.stdout);
  process.stdout.write = () => true;
  try {
    return fn();
  } finally {
    process.stdout.write = real;
  }
}

/** A manifest's `rel`, spelled the way the expected snapshot keys it. */
const posixRel = (rel) => rel.split('\\').join('/');

/**
 * Render the `expected` tree for `host` at `axes` into a temp dir and SNAPSHOT it — every file,
 * not only the owned ones, because a rel the DEPLOYED manifest claims is looked up here too and
 * its presence decides "edited" against "added". The temp dir is gone before this returns; `dir`
 * is its name, which the texts still spell (`locatedAt`).
 */
function renderExpected(host, axes) {
  const { overridesText = null, rulesText = null, ...renderAxes } = axes;
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'geneseed-diff-'));
  try {
    const expected = path.join(tmp, 'expected');
    // The deployed `agent-overrides.json`, seeded BEFORE the emit: the emit reads the user's per-agent
    // pins and `tiers` map out of the config dir it writes, so a render without it states every
    // map- or pin-driven `model:` line as drift, and a restore would write the default over it.
    if (overridesText !== null) {
      mkdirSync(expected, { recursive: true });
      writeText(path.join(expected, 'agent-overrides.json'), overridesText);
    }
    // The deployed host-layer `user-rules.md`, seeded for the same reason: a Bob global emit
    // renders its rules copy (`BOB_RULES_FILE`) from the layers in the config dir it writes, so a
    // render without it copies the stub, and an install whose user edited that file reads its copy
    // as behind source after every rebuild. No file: the emit seeds the stub, as a rebuild would.
    if (rulesText !== null) {
      mkdirSync(expected, { recursive: true });
      writeText(path.join(expected, 'user-rules.md'), rulesText);
    }
    withStdoutSwallowed(() => emitGlobalInto(host, {
      ...renderAxes, out: path.join(tmp, 'bundle'), cfgDir: expected,
    }));
    const texts = new Map();
    for (const p of rglobFiles(expected)) texts.set(relPosix(expected, p), readText(p));
    return { dir: expected, owned: ownedSet(expected), texts };
  } finally {
    // `tempfile.TemporaryDirectory()`'s cleanup, which runs on the exception path too.
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * A render, as it reads at `deployedDir`. The one place a render depends on WHERE it is installed:
 * a global Bob emit writes each folder skill's absolute directory into its SKILL.md (see
 * `writeNativeLayer`), so the expected render names the temp tree. Mapped back to the deployed
 * dir here, or every such skill reads as edited. A deployment that has since MOVED still differs,
 * and that is real drift — its skills point at a directory that is no longer theirs. A side-file
 * pointer (and a global OpenCode command's) spells the same directory `/`-separated, so that
 * spelling is mapped too. Apart from the render, so one render serves every install it fits.
 */
function locatedAt({ dir, owned, texts }, deployedDir) {
  const posix = (p) => p.split(path.sep).join('/');
  const located = new Map();
  for (const [rel, text] of texts) {
    located.set(rel, text.split(dir).join(deployedDir).split(posix(dir)).join(posix(deployedDir)));
  }
  return { owned, texts: located };
}

/**
 * A memo for `diffCollect`'s `expected` render — opt-in, so `geneseed diff` and every other
 * caller still renders afresh. The web console passes one: `/api/overview`, `/api/fleet` and
 * `/api/diff` all diff an install, and the render is ~0.6 s of each. One memo serves the daemon's
 * state and every per-install view.
 *
 * ONLY THE RENDER IS MEMOISED, NEVER THE RESULT: the compare against the deployed tree runs on
 * every call, because catching a hand edit there is the whole point of the drift figure.
 * One entry per key, so installs alike in host and every axis share a render; at most `cap` of
 * them (least recently used goes first), above one global install per host with room for a
 * `--config-dir` or two; `renders` counts real renders, for the tests.
 */
export function renderMemo(cap = 8) {
  return { cap, renders: 0, entries: new Map() };
}

/**
 * The memoised `renderExpected`. The key is everything the render reads: the source
 * fingerprint, the two render inputs it does not hash (`harness.config.json` and the
 * orchestrator agent), the host and every axis, and never the deployed dir: `renderExpected` is
 * not told it. A fingerprint change drops every entry from the old source.
 */
function memoExpected(memo, host, axes, sourceFp) {
  const fp = sourceFp ?? sourceFingerprint(makeCfg());
  const extra = createHash('sha256');
  for (const p of [CONFIG, PRIMARY_AGENT_SRC]) extra.update(`${readMaybe(p) ?? ''}\0`);
  const key = JSON.stringify([fp, extra.digest('hex'), host, axes]);
  const hit = memo.entries.get(key);
  if (hit) {
    memo.entries.delete(key);
    memo.entries.set(key, hit);
    return hit.exp;
  }
  for (const [k, e] of memo.entries) if (e.fp !== fp) memo.entries.delete(k);
  const exp = renderExpected(host, axes);
  memo.renders += 1;
  memo.entries.set(key, { fp, exp });
  while (memo.entries.size > memo.cap) memo.entries.delete(memo.entries.keys().next().value);
  return exp;
}

/**
 * Returns `{target, theme, files}`, with `files === null` for
 * "nothing to compare here".
 *
 * FIVE VALUES ARE READ OFF THE DEPLOYMENT rather than defaulted, and each has a scar behind
 * it. The theme, so themed wording is not reported as a local edit. The EMIT, so a Claude
 * install is not diffed against an OpenCode-dialect tree — which would flag every agent and
 * AGENT.md as drift. The FOOTPRINT, because rendering 'expected' at the wrong one reports
 * AGENT.md and laws/universal.md as edited on every lean install, so a freshly rebuilt
 * harness looked drifted the moment it finished building and no rebuild could clear it.
 *
 * The POSTURE and the MODE joined them late: the build defaults are `peer`/`direct`
 * and a verb that did not read them rendered at the defaults. An install that chose any other
 * register reported its own `## Posture` and `## Mode` sections as a local edit for as long
 * as it lived — and `apiRestore` would have written the default register back over the user's
 * choice, which is the same defect with teeth. `rebuild-all` never had it: it reads
 * `postureOfDir`/`modeOfDir` per install root, and this now asks the same two questions.
 */
export function diffCollect({
  target = null, theme = null, emit = null, footprint = null, memo = null, sourceFp = null,
} = {}) {
  // Expanded and NOT resolved, which is the opposite of `cmdVersion`'s `resolvePath` two
  // files over. It is observable: `target` is printed on the summary line, so `--target .`
  // reports `.` here and an absolute path there. Kept rather than made consistent, because
  // consistency would be a change to the verb's output.
  const dir = target ? expanduser(target) : opencodeConfigDir();
  if (!existsSync(path.join(dir, GLOBAL_MANIFEST))) return { target: dir, theme, files: null };
  if (manifestScope(dir) === 'project') return { target: dir, theme, files: null };

  let emitName = emit;
  if (!emitName) {
    const marker = readMaybe(path.join(dir, '.geneseed-emit'));
    emitName = marker === null ? '' : marker.trim();
  }
  const host = (EMIT_HOST_SCOPE.get(emitName) ?? ['opencode', 'global'])[0];

  let themeName = theme;
  if (!themeName) themeName = themeOfDir(dir, host);
  // One owner for the default, rather than a copy of its body here.
  if (!themeName) themeName = defaultTheme();

  const fp = footprint || footprintOfDir(dir);

  // Every input the render reads off the deployment, in ONE object: it is what the render is
  // called with AND what the memo keys on, so the two cannot drift apart.
  const axes = {
    theme: themeName, footprint: fp,
    // The third register read off the deployment, for the same reason as the other two: an
    // install built with `--doctrines craft` compared against an `expected` rendered at all
    // four reports its entire doctrines section — and its `Active packs:` line — as drift.
    // `null` (no marker) means unknown and renders at all four, which `doctrinesForBuild`
    // makes explicit rather than leaving to `makeCfg`'s parameter default two layers down.
    posture: postureOfDir(dir, host), mode: modeOfDir(dir, host), doctrines: doctrinesForBuild(dir, host),
    // The loop skill's preset, or its `Default trust preset:` line reads as edited.
    trust: trustOfDir(dir, host),
    // The excluded rules, or an install built `--exclude-rules "process 5"` reads its
    // carrier as drift: `expected` would re-state the rule the deployment took away.
    excludeRules: excludedRulesOfDir(dir, host),
    // The excluded skills, or every skill the install left out reads as deleted.
    excludeSkills: excludedSkillsOfDir(dir, host),
    // The kits on, or every kit file reads as added and the Kits block as drift.
    kits: migratedKitsOfDir(dir, host),
    // The shared-tier marker, or an install built `--shared-tier on` reads its `Shared tier: on` line as drift.
    sharedTier: sharedTierOfDir(dir, host),
    // The context window, or a `1m` install reads its `Context window: 1m` line as drift.
    contextWindow: contextWindowOfDir(dir, host),
    // The tier routing, or an install built `--tiers auto` reads its `Model tiers: auto` line and every tiered agent as drift.
    tiers: tiersOfDir(dir, host),
    // The learn model, or an install built `--learn off` reads its `Learn model: off` line as drift.
    learn: learnOfDir(dir, host),
    // The user's own overrides file (pins and the tiers map): a render input like every axis above, so it is
    // part of the memo key, and `null` (no file) leaves the emit to seed its stub as before.
    overridesText: readMaybe(path.join(dir, 'agent-overrides.json')),
    // The user's host-layer rules, for the same reason, on Bob only: its global emit renders its
    // rules copy (`BOB_RULES_FILE`) from them, and no other host's render reads them. Seeding them
    // elsewhere would also hide a manifest that claims the seed-once file, which restore refuses.
    rulesText: host === 'bob' ? readMaybe(path.join(dir, 'user-rules.md')) : null,
    // The gate switches, or a disarmed install reads its `<gate>: off` line as drift.
    ...gatesOfDir(dir, host),
    // The tier root it rendered, or an install left relative reads every file as behind source.
    // A root that differs from the run-time one is `renderedPathNotes`'s to report.
    sharedRoot: renderedTier(dir, host).root,
  };
  const deployedDir = resolvePath(dir);
  const exp = locatedAt(memo ? memoExpected(memo, host, axes, sourceFp) : renderExpected(host, axes),
    deployedDir);

  // The deployed manifest, read once: its `owned` and its `hashes` both classify below.
  const manifest = readJsonMaybe(path.join(dir, GLOBAL_MANIFEST));
  const deployedOwned = ownedSet(dir, manifest);
  const hashes = hashesOf(manifest);
  // The bases of the files an emit left to the user, read with `hashes`' own defensive reader.
  const keptHashes = hashesOf({ hashes: manifest?.kept_hashes });
  // STALE IS NOT AN EDIT. A file whose bytes still match the hash its emit recorded was never
  // touched: it differs only because the source moved on, and the next rebuild overwrites it.
  // Reporting it as "edited" told every install behind its source that it was hand-edited.
  // Only a manifest with hashes can tell the two apart; a legacy one keeps the old reading.
  const hashed = Object.keys(hashes).length > 0;
  const files = [];
  const rels = [...new Set([...deployedOwned, ...exp.owned])].sort();
  for (const rel of rels) {
    const a = path.join(dir, rel);
    const tb = exp.texts.get(posixRel(rel));
    let rec = null;
    if (isFile(a) && tb !== undefined) {
      // `read_text(errors="replace")` — Node's utf8 decoder substitutes U+FFFD for the
      // same bytes, and `readText` folds the line endings the way `Path.read_text` does.
      const ta = readText(a);
      if (cmpKey(rel, ta) !== cmpKey(rel, tb)) {
        const diff = unifiedDiff(splitLines(tb), splitLines(ta), {
          fromfile: `source/${rel}`, tofile: `deployed/${rel}`, lineterm: '',
        });
        // `.geneseed-version` is a build stamp: a different fingerprint in it is the install
        // being behind, never an edit, with or without hashes.
        const stale = rel === VERSION_MARKER
          || (hashed && ownedState(dir, rel, hashes) === 'unmodified');
        // KEPT OR DIVERGED (spec 2026-11-13, D1/D6). The base is what the last emit wrote here:
        // `hashes[rel]` while the rel is still owned, else the `kept_hashes[rel]` the emit that
        // refused it carried forward. The edit loses nothing while the fresh render still hashes
        // to that base. `tb` is the LOCATED render read through `readText` (CRLF folded), so
        // `textHash` of it is the manifest's `fileHash` of the same bytes. No base: diverged.
        let diverged;
        if (!stale) {
          const base = Object.hasOwn(hashes, rel) ? hashes[rel]
            : Object.hasOwn(keptHashes, rel) ? keptHashes[rel] : null;
          diverged = base === null || textHash(tb) !== base;
        }
        rec = { rel, status: stale ? 'stale' : 'edited', diff, ...(diverged !== undefined && { diverged }) };
      }
    } else if (isFile(a)) {
      const body = splitLines(readText(a));
      rec = {
        rel,
        status: 'added',
        diff: ['(only in deployed — your addition)', '', ...body.map((ln) => `+${ln}`)],
      };
    } else if (hashed && !deployedOwned.has(rel)) {
      // In source and never in this install's manifest: new since its emit, not deleted.
      rec = { rel, status: 'stale', diff: ['(new in source, not yet deployed — a rebuild adds it)'] };
    } else {
      rec = { rel, status: 'missing', diff: ['(in source, not deployed — re-emit to add)'] };
    }
    if (rec === null) continue;
    // A path that is, or sits under, a link the emit refused to write through (a skill dir the
    // user junctioned to their own copy) is theirs: no rebuild can clear it, so it is not drift.
    // `safeLeaf` is the claimer's own test, so "linked" here is exactly "refused" there — and
    // it runs only on a path that differs, because it lstats and resolves.
    if (!safeLeaf(dir, a, deployedDir)) {
      rec = { rel, status: 'linked', diff: ['(a link — yours; Geneseed leaves it alone)'] };
    }
    files.push(rec);
  }
  // Already sorted by `rel` above; sorted again here because the two sorts are over
  // different things — this one is over the RECORDS, and dropping it would agree only while
  // the set-union sort happens to be stable.
  files.sort((x, y) => (x.rel < y.rel ? -1 : x.rel > y.rel ? 1 : 0));
  return { target: dir, theme: themeName, files };
}

/**
 * The records that are drift: everything but a `linked` path, which is the user's own. A
 * `stale` file stays in: `apiRestore` offers exactly this set, and restoring a stale file is
 * the same as rebuilding it.
 */
export const drifted = (files) => files.filter((f) => f.status !== 'linked');

/**
 * The records that are LOCAL CHANGES: drift minus `stale`. A stale file has nothing to
 * back-port (a rebuild updates it), so the improvements report and the export `setup` and
 * `update` fire read this set, not `drifted`.
 */
const localChanges = (files) => drifted(files).filter((f) => f.status !== 'stale');

/**
 * Where an install's notes are: its own notebook (where every note went before the two scopes,
 * and a global install's until the fold), the machine notes in the tier's `notes/`, which every
 * install's loops now write (D6), and, for a project install, the project notes in
 * `<project>/notebook` (js/hosts/spec-feedback.mjs `projectNotesDir`, a linked worktree mapped to its main checkout). The project is the
 * install's parent when the install is a host layer (`.claude`, `.opencode`, …), else the install
 * itself. One folder is listed once, under its first label.
 */
function notesRoots(dir) {
  const roots = [[path.join(dir, 'notebook'), 'notebook']];
  try { roots.push([sharedPaths().notes, 'notes']); } catch { /* no home: no tier */ }
  if (!isGlobalInstall(null, dir)) {
    const project = path.basename(dir).startsWith('.') ? path.dirname(dir) : dir;
    roots.push([projectNotesDir(project), 'project-notebook']);
  }
  const seen = new Set();
  return roots.filter(([root]) => {
    const k = normcase(path.resolve(root));
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * The self-improvement notes an install has accumulated, as `{rel, body}` sorted by `rel`.
 *
 * WHY THESE ARE NOT DRIFT. The loops used to edit the rendered skill and agent files in place,
 * which the doctor reported as stale and the next rebuild erased. They now write a sidecar
 * under the notebook — seed-once and agent-owned, never in the manifest, so no rebuild touches
 * it. That makes the notes the back-port QUEUE rather than an endangered edit: `diff` lists
 * them and `--out` carries them so they can reach `src/`, but the upgrade export does not
 * fire on them alone, because there is nothing for the rebuild to destroy. Empty files are
 * skipped — an agent that cleared its notes has nothing to back-port.
 */
export function collectNotes(dir) {
  const notes = [];
  for (const [root, label] of notesRoots(dir)) {
    for (const sub of NOTES_DIRS) {
      const d = path.join(root, sub);
      let names;
      try { names = readdirSync(d); } catch { continue; }
      for (const n of names.filter((x) => x.endsWith('.md')).sort()) {
        const a = path.join(d, n);
        if (!isFile(a)) continue;
        const body = readText(a);
        if (body.trim()) notes.push({ rel: `${label}/${sub}/${n}`, body });
      }
    }
  }
  return notes;
}

/** Pure; `when` is the caller's timestamp. */
export function improvementsMd(target, theme, allFiles, when, notes = []) {
  // A linked path is never a back-port item: the file is the user's, not a local edit of ours.
  // Nor is a stale one: the source already has what it lacks.
  const files = localChanges(allFiles);
  const edited = files.filter((f) => f.status === 'edited');
  const added = files.filter((f) => f.status === 'added');
  const missing = files.filter((f) => f.status === 'missing');
  const lines = [
    '# Geneseed — deployed improvements to back-port',
    '',
    `- captured: ${when}`,
    `- deployed: \`${target}\``,
    `- theme: ${theme}`,
    `- ${edited.length} edited · ${added.length} added in deployed · `
      + `${missing.length} missing from deployed`,
    '',
    'The deployed harness drifted from a fresh render of `src/` — typically',
    'agent/skill files edited in place, by hand or by an older harness. Hand this file to',
    'an agent in the Geneseed source repo and ask it to fold the changes below',
    'back into `src/`. Diffs read source -> deployed; the expected copy was',
    'rendered in the deployed theme, so only genuine local edits appear.',
    '',
  ];
  const label = {
    edited: 'edited in deployed',
    added: 'only in deployed — your addition',
    missing: 'in source, not deployed',
  };
  for (const f of files) {
    lines.push(`## \`${f.rel}\`  (${label[f.status]})`, '', '```diff', ...f.diff, '```', '');
  }
  // Only when there are notes, so a report without them stays byte-identical.
  if (notes.length) {
    lines.push('# Self-improvement notes', '',
      'Corrections the agent recorded against a skill or agent instead of editing it.',
      'Folding one into the matching file under `src/` is the user\'s call: run the skill-forge',
      'probe first (unless it is a trivial wording fix), then clear the note. Judge it by',
      'its `seen:` evidence — a line without one is a claim, not a lesson — and weigh a',
      '`[general]` line as a law, doctrine or memory rather than an edit to that one file.', '');
    for (const n of notes) {
      lines.push(`## \`${n.rel}\``, '', '```markdown', ...splitLines(n.body), '```', '');
    }
  }
  return `${lines.join('\n')}\n`;
}

/**
 * `datetime.now().strftime(...)` for the two formats this file uses.
 *
 * Local time, not UTC — `datetime.datetime.now()` has no timezone argument here. Written out
 * rather than reached for through `toISOString()` (which is UTC) or `toLocaleString()` (which
 * is locale-dependent and would change the filename on a French machine).
 */
function stamp(d) {
  const p2 = (n) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
  const time = `${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  return {
    file: `improvements-${date}-${time}.md`,
    when: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} `
      + `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`,
  };
}

/**
 * The default destination is `<deployed>/improvements/<timestamp>.md` — inside the install it
 * describes, and never in its manifest: rebuilds compare only owned files so the report is
 * not itself reported as drift, re-emits do not clobber it, and uninstall leaves it (the same
 * contract as the memory store).
 *
 * ONE `now` FOR BOTH USES: the filename and the `captured:` line come from
 * the same instant, so a run that crosses a second boundary cannot name a file one second
 * away from what it says inside.
 */
export function writeImprovements(
  target, theme, files, outPath = null, notes = collectNotes(target),
) {
  const now = stamp(new Date());
  // `Path(out_path).expanduser()` — again NOT resolved, and again observable: the path is
  // printed, so `--out p.md` reports `p.md`.
  const p = outPath
    ? expanduser(outPath)
    : path.join(target, 'improvements', now.file);
  mkdirSync(path.dirname(p), { recursive: true });
  writeText(p, improvementsMd(target, theme, files, now.when, notes));
  return p;
}

/**
 * The drift report as a LIBRARY call, for the callers
 * that want the artifact without the verb's printing.
 *
 * Returns `[path, files]`: `path` is null when nothing was written, and the two reasons are
 * distinguishable in `files` — `null` is "no deployed global install to compare", `[]` is
 * "an install, and no drift". `setup` is the caller and reads exactly that: it prints the
 * path when there is one and says nothing when there is not.
 *
 * `flushExportNotes` below is its neighbour; `cmdBootstrap` is the caller.
 */
export function exportImprovements(target = null, theme = null, outPath = null) {
  const collected = diffCollect({ target, theme });
  // null AND the empty list both return, which is why the caller
  // gets `files` back rather than a bare path and can tell the two apart itself.
  // A linked path alone is not drift, or every update would export an empty report.
  // Nor are stale files alone, or every update over an older install would export one.
  if (!collected.files || localChanges(collected.files).length === 0) {
    return [null, collected.files];
  }
  return [writeImprovements(collected.target, collected.theme, collected.files, outPath),
    collected.files];
}

/**
 * Re-print, on the RESTORED terminal, every improvements
 * file exported since this process started.
 *
 * WHY IT SCANS RATHER THAN TRACKS. The export that matters most is the one an update STEP made
 * — that can be a child process, so a call counter in this one would never see it.
 * It reads the GLOBAL install's `improvements/` and takes anything newer than `T0 - 1`, and the
 * one-second slack is deliberate: a file written in the same second the process started
 * can carry an mtime a hair below it.
 *
 * Its caller is `cmdBootstrap`.
 */
export function flushExportNotes() {
  let fresh = [];
  try {
    const d = path.join(String(opencodeConfigDir()), 'improvements');
    // `readdirSync` raises on a directory that is not there, hence the readdir in the try.
    fresh = readdirSync(d)
      .filter((n) => n.startsWith('improvements-') && n.endsWith('.md'))
      .map((n) => path.join(d, n))
      .filter((p) => statSync(p).mtimeMs / 1000 >= T0 - 1)
      .sort();
  } catch { return; }
  if (fresh.length === 0) return;
  for (const p of fresh) printOut(`[geneseed] improvements file saved: ${toPlatformPath(p)}\n`);
  printOut('[geneseed] the deployed harness carried local edits — hand the file to '
    + 'your agent to back-port them into src/.\n');
}

export function cmdDiff(args) {
  // No `--target`: the global install there is, whatever its host — the OpenCode dir used to be
  // the answer on a Claude-only machine too. Several: the first, named on stderr. None: the
  // OpenCode dir, whose refusal below says what to do. Here and not in `diffCollect`, whose
  // other caller (`upgrade`'s export) keeps its own default.
  let chosen = args.target;
  if (!chosen) {
    const globals = globalInstalls((_h, d) => existsSync(path.join(d, GLOBAL_MANIFEST))
      && manifestScope(d) !== 'project');
    if (globals.length) chosen = globals[0][1];
    if (globals.length > 1) {
      printErr(`[diff] ${globals.length} global installs found; diffing ${globals[0][1]} `
        + `(${globals[0][0]}:global). Pass --target for another.\n`);
    }
  }
  const { target, theme, files } = diffCollect({ target: chosen, theme: args.theme });
  if (files === null) {
    if (existsSync(path.join(target, GLOBAL_MANIFEST)) && manifestScope(target) === 'project') {
      printErr(`[diff] ${target} is a PROJECT install — diff only compares GLOBAL `
        + 'installs against a fresh render (a project layer is diffed against '
        + 'its own repo, which this command does not do). Pass --target at a '
        + 'global config dir (opencode-global/claude-global/bob-global/'
        + 'openclaude-global), or omit '
        + '--target to use the default.\n');
    } else {
      printErr(`[diff] no global Geneseed install at ${target} (no ${GLOBAL_MANIFEST}). `
        + 'Pass --target, or run `--emit opencode-global` first.\n');
    }
    return 1;
  }
  const edited = files.filter((f) => f.status === 'edited');
  const added = files.filter((f) => f.status === 'added');
  const missing = files.filter((f) => f.status === 'missing');
  const linked = files.filter((f) => f.status === 'linked');
  const stale = files.filter((f) => f.status === 'stale');
  printOut(`[diff] deployed ${target}  vs  source (theme: ${theme})\n`);
  printOut(`[diff] ${edited.length} edited, ${added.length} added-in-deployed, `
    + `${missing.length} missing-from-deployed\n`);
  // Its own line, printed only when there is one, so the summary above is unchanged otherwise.
  if (linked.length) printOut(`[diff] ${linked.length} linked (yours, left alone)\n`);
  if (stale.length) printOut(`[diff] ${stale.length} file(s) behind source — rebuild to update them\n`);
  const notes = collectNotes(target);
  if (notes.length) printOut(`[diff] ${notes.length} self-improvement note(s) to back-port\n`);
  // The two states of an edit (spec 2026-11-13 §4): kept loses nothing, diverged misses an update.
  for (const f of edited) {
    printOut(`  ~ ${f.rel}   (edited in deployed — ${'diverged' in f && f.diverged === false
      ? 'source unchanged, nothing missed'
      : 'the source has moved; review to back-port, or restore'})\n`);
  }
  for (const f of added) printOut(`  + ${f.rel}   (only in deployed — your addition)\n`);
  for (const f of missing) printOut(`  - ${f.rel}   (in source, not deployed — re-emit to add)\n`);
  for (const f of linked) printOut(`  = ${f.rel}   (a link — yours, left alone)\n`);
  for (const f of stale) printOut(`  · ${f.rel}   (behind source — a rebuild updates it)\n`);
  for (const n of notes) printOut(`  * ${n.rel}   (self-improvement note — review to back-port)\n`);
  if (args.out) {
    if (localChanges(files).length || notes.length) {
      // Bare `--out` is argparse's `nargs="?"` const: True, meaning "the default timestamped
      // path". `parse()` gives a flag `true` and an option a string, so the two arrive
      // distinguishable here without a third kind of entry in the VERBS table.
      const outPath = args.out === true ? null : args.out;
      printOut(`[diff] improvements file written: ${
        writeImprovements(target, theme, files, outPath, notes)}\n`);
    } else {
      printOut('[diff] no differences — nothing written.\n');
    }
  }
  if (args.full) {
    for (const f of edited) {
      printOut(`\n--- ${f.rel} (source -> deployed) ---\n`);
      printOut(`${f.diff.join('\n')}\n`);
    }
  } else if (edited.length && !args.out) {
    printOut('\nRun with --full to see the line-level diffs, or --out FILE to export them.\n');
  }
  return 0;
}
