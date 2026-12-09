/**
 * The sovereign-repo exclusion WRITER.
 *
 * THE READER LIVES IN `js/hosts/hosts.mjs`, which carries `sovereignBypass`, `EXCLUDES_FILE`
 * and `EXCLUDE_DIRS`: every hook call reads `excludes.json` and stands down when
 * cwd is under an excluded folder. This module is the other half — `harness exclude
 * add|remove|list`, which maintains that file across every global install and wires the
 * host-native per-repo suppression into the excluded repo.
 *
 * THE WEB ENDPOINT IS THIS MODULE — there is exactly ONE writer. `js/web/actions.mjs`
 * dispatches straight to `excludeAdd`/`excludeRemove` here, and `apiExcludes` in
 * `js/web/api.mjs` is `excludesSnapshot()` unmodified, so the CLI and the console are one
 * writer over one user-owned file. The surviving hazard is two
 * PROCESSES writing at the same instant. `writeExcludes` is temp-plus-rename, so a
 * concurrent pair loses one edit rather than tearing the file.
 *
 * Every path a hook takes on this file is READ-only, so nothing here is on the PreToolUse
 * latency budget — which is why it lives beside the CLI and not in the `js/hosts/hooks-*.mjs` modules.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, unlinkSync }
  from 'node:fs';
import path from 'node:path';
import { EXCLUDES_FILE, EXCLUDES_STUB, BOB_RULES_STUB, BOB_RULES_STUBS_RETIRED } from '../build/stubs.mjs';
import { archiveStore } from './memory-files.mjs';
import { loadJsonObject } from './settings-core.mjs';
import { wireClaudeExcludes, unwireClaudeExcludes } from './settings-claude.mjs';
import { GLOBAL_MANIFEST, HOSTS, resolvePath } from './hosts.mjs';
import { readText, writeText, printOut, printErr, isDir, isFile, isOsError } from '../lib/fs.mjs';
import { parseJson, jsonDumpsIndent, get, isDict } from '../lib/json.mjs';
import { normcase, toPlatformPath } from '../lib/paths.mjs';
import { machineDir } from '../lib/machine-dir.mjs';

/** The per-repo settings file a claudeMdExcludes entry goes in (Claude and OpenClaude). */
const localSettings = (repo, host) =>
  path.join(repo, HOSTS.find((h) => h.host === host).projectMarker, 'settings.local.json');

/** The `claudeMdExcludes` entry naming a Claude-family global install's CLAUDE.md, as wired. */
const claudeMdEntry = (cfg) => resolvePath(path.join(cfg, 'CLAUDE.md')).split(path.sep).join('/');

/**
 * The worktree caveat, or null when it does not apply: a Claude-family install and an
 * excluded folder that is a git repository (a `.git` there — no repo, no worktrees).
 *
 * WHY A WARNING AND NOT A WRITE: `settings.local.json` is gitignored, so a `git worktree add`
 * of the excluded repo never carries it and the global CLAUDE.md loads there again (the hooks
 * do stand down — `sovereignBypass` follows the worktree to its main repo). The one durable
 * fix is the repo's TRACKED `settings.json`, and the user decided (2026-10) Geneseed never
 * writes a tracked file in a repo it was told to leave alone — so it prints the snippet.
 */
function worktreeNote(host, cfg, repo) {
  // Antigravity is not listed: its tracked-file risk is `.agents/hooks.json`, which is git-ignored
  // by the install itself, and it has no settings.local.json to fall back on.
  if (host !== 'claude' && host !== 'openclaude') return null;
  if (!existsSync(path.join(repo, '.git'))) return null;
  const marker = HOSTS.find((h) => h.host === host).projectMarker;
  return `${host}: git worktrees of this repo do not get the gitignored `
    + `${marker}/settings.local.json and still load the global CLAUDE.md — to stop that, commit `
    + `to the repo's ${marker}/settings.json: "claudeMdExcludes": ["${claudeMdEntry(cfg)}"]`;
}

/**
 * `[host, configDir]` for each host whose GLOBAL config dir `has` accepts, in `HOSTS` order —
 * THE one walk over the hosts' global dirs. `exclude` tests for the manifest; `uninstall`,
 * `version` and `diff` pass their own test to pick a no-`--target` default.
 *
 * HERE, not in `maintain/uninstall.mjs`: every global emit runs the fold, the fold reaches this
 * module, and `tests/unit/hook_cli.test.mjs` keeps js/maintain out of the fold's import graph.
 */
export function hostGlobalInstalls(has) {
  const out = [];
  for (const { host, configDir } of HOSTS) {
    try {
      const dir = configDir();
      if (has(host, dir)) out.push([host, dir]);
    } catch {
      continue;   // a broken resolver, or an unreadable dir, must not kill the CLI
    }
  }
  return out;
}

/** `_global_installs` — every host whose GLOBAL config dir carries a Geneseed manifest. */
function globalInstalls() {
  return hostGlobalInstalls((_host, cfg) => isFile(path.join(cfg, GLOBAL_MANIFEST)))
    .map(([host, cfg]) => ({ host, cfg }));
}

/** `_read_excludes` — the file, or the seeded stub's shape when it is absent or unusable. */
function readExcludes(cfg) {
  try {
    const data = parseJson(readText(path.join(cfg, EXCLUDES_FILE)));
    if (isDict(data) && Array.isArray(get(data, 'excludes'))) return data;
  } catch (e) {
    if (!isOsError(e) && !(e instanceof SyntaxError)) throw e;
  }
  return parseJson(EXCLUDES_STUB);   // one source of truth with the seeded stub
}

/**
 * `_write_excludes` — atomic (temp + rename), because a torn `excludes.json` would degrade
 * every hook to "not excluded" until repaired.
 *
 * `writeText`, not `writeFileSync`: `Path.write_text` translates the trailing `\n` to CRLF on
 * Windows, and this file is compared byte-for-byte in every cell that writes one.
 */
function writeExcludes(cfg, data) {
  const dest = path.join(cfg, EXCLUDES_FILE);
  const tmp = `${dest}.tmp`;
  writeText(tmp, `${jsonDumpsIndent(data)}\n`);
  renameSync(tmp, dest);
}

/** `_canon` — `Path(p).expanduser().resolve()`. */
const canon = (p) => resolvePath(p);

/**
 * `_same` — is this stored entry the same folder as `repo`?
 *
 * Resolved like `repo` itself (`canon`: `..` collapsed, symlinks followed), the one rule the
 * hook's `sovereignBypass` and the OpenCode plugins apply too — so an entry that EXCLUDES a
 * folder is exactly the entry `exclude remove` can take back. A lexical comparison would make
 * a hand-edited `<repo>/../repo` an entry the plugins honoured, the hook ignored, and
 * `remove` could not find.
 */
function same(stored, repo) {
  if (typeof stored !== 'string' || !stored) return false;
  try {
    return normcase(canon(stored)) === normcase(repo);
  } catch {
    return false;  // a `~user` form `expanduser` refuses names no folder
  }
}

/**
 * The shared list (B8): the machine tier's `excludes.json`, read by every global install's hook
 * and plugin next to its own. It holds paths only; the `wired` receipts stay in each host's file,
 * because only that host can unwire what it wired. Written beside the host files, so one stale
 * host no longer decides which folders are silent.
 */
function updateShared(change) {
  const dir = machineDir();
  const unsound = !listIsSound(dir);
  const data = readExcludes(dir);
  const before = JSON.stringify(data.excludes);
  data.excludes = change(data.excludes);
  if (JSON.stringify(data.excludes) === before) return;   // a no-op remove creates nothing
  // D10: a shared list that does not parse is moved aside before the write replaces it.
  if (unsound) archiveStore(path.join(dir, EXCLUDES_FILE));
  mkdirSync(dir, { recursive: true });
  writeExcludes(dir, data);
}

/**
 * `exclude_add` — add `path` to every global install's list and wire the per-repo
 * suppression. Idempotent; returns `{ok, path, messages}`.
 */
export function excludeAdd(target) {
  const repo = canon(target);
  const messages = [];
  if (!isDir(repo)) messages.push(`warning: ${repo} does not exist (excluded anyway)`);
  const installs = globalInstalls();
  if (!installs.length) {
    return { ok: false, path: repo,
      messages: ['no global Geneseed install found — nothing to exclude from'] };
  }
  for (const { host, cfg } of installs) addToHost(host, cfg, repo, messages);
  updateShared((list) => [...list.filter((e) => !(isDict(e) && same(get(e, 'path'), repo))),
    { path: repo.split(path.sep).join('/') }]);
  return { ok: true, path: repo, messages };
}

/**
 * One install's half of `excludeAdd`: wire the per-repo suppression and keep the receipt. Returns
 * the files it wrote in the repo, which belongs to the user: the fold names each one.
 */
function addToHost(host, cfg, repo, messages, strict = false) {
  const written = [];
  const data = readExcludes(cfg);
  const prior = data.excludes.find((e) => isDict(e) && same(get(e, 'path'), repo));
  const priorWired = (isDict(prior) ? get(prior, 'wired') : null) || {};
  const wired = {};
  // Claude and OpenClaude only: the exclude lands in their `settings.local.json`; Antigravity has no such file.
  if ((host === 'claude' || host === 'openclaude') && isDir(repo)) {
    const added = wireClaudeExcludes(localSettings(repo, host), [claudeMdEntry(cfg)]);
    if (added.length) {
      wired.claude_md_excludes = added;
      written.push(localSettings(repo, host));
    } else if (get(priorWired, 'claude_md_excludes')) {
      // Idempotent re-add: OUR own prior excludeAdd call genuinely wired this entry
      // (confirmed by the manifest record), so ownership carries forward even though
      // wireClaudeExcludes reports nothing NEW this time.
      wired.claude_md_excludes = get(priorWired, 'claude_md_excludes');
    }
    // else: the entry was already present for some OTHER reason (e.g. a project install's
    // own project-bypasses-global wiring, or a bailed write) — do NOT fabricate ownership,
    // or a later excludeRemove would strip wiring we never created.
    if (!added.length) {
      // `wireClaudeExcludes` answers [] for both 'already there' and 'could not write' (a commented,
      // torn or unwritable settings file). Only the first is wired; the second must not be counted as it.
      if (hasClaudeExclude(localSettings(repo, host), claudeMdEntry(cfg))) {
        messages.push(`${host}: claudeMdExcludes already present (kept)`);
      } else {
        const why = `${host}: claudeMdExcludes NOT wired in ${localSettings(repo, host)} (see the warning above)`;
        if (strict) throw new Error(why);
        messages.push(why);
      }
    }
    const note = worktreeNote(host, cfg, repo);
    if (note) messages.push(note);
  }
  if (host === 'bob' && isDir(repo)) {
    const stub = path.join(repo, '.bob', 'rules', 'geneseed.md');
    if (existsSync(stub)) {
      // Ownership is decided by CONTENT, not mere existence — a re-add finds a stub that
      // already exists because WE wrote it last time; an existence-only check would misread
      // that as user content and orphan it on the next remove. Exact match means ours, and
      // so does an earlier text of the stub (`BOB_RULES_STUBS_RETIRED`), which is refreshed.
      let text = null;
      try {
        text = readText(stub);
      } catch (e) {
        if (!isOsError(e)) throw e;
      }
      const ours = text === BOB_RULES_STUB || BOB_RULES_STUBS_RETIRED.includes(text);
      if (ours && text !== BOB_RULES_STUB) writeText(stub, BOB_RULES_STUB);
      wired.bob_rules_stub = ours;
      if (!ours) messages.push(`${host}: rules/geneseed.md already exists (kept, not ours)`);
    } else {
      mkdirSync(path.dirname(stub), { recursive: true });
      writeText(stub, BOB_RULES_STUB);
      wired.bob_rules_stub = true;
      written.push(stub);
    }
  }
  const entries = data.excludes.filter((e) => !(isDict(e) && same(get(e, 'path'), repo)));
  entries.push({ path: repo.split(path.sep).join('/'), wired });
  data.excludes = entries;
  writeExcludes(cfg, data);
  return written;
}

/** Does the settings file already carry this `claudeMdExcludes` entry? A file that does not load carries none. */
function hasClaudeExclude(file, entry) {
  const { state, data } = loadJsonObject(file);
  return state === 'ok' && Array.isArray(get(data, 'claudeMdExcludes')) && get(data, 'claudeMdExcludes').includes(entry);
}

/** What `addToHost` would write in `repo`, for a dry run. */
function wiringTargets(host, repo) {
  if (!isDir(repo)) return [];
  if (host === 'claude' || host === 'openclaude') return [localSettings(repo, host)];
  const stub = path.join(repo, '.bob', 'rules', 'geneseed.md');
  return host === 'bob' && !existsSync(stub) ? [stub] : [];
}

/** The folders a list names, resolved; a `~user` form names no folder (`same`). */
function reposOf(list) {
  const out = [];
  for (const e of list) {
    const p = isDict(e) ? get(e, 'path') : e;
    if (typeof p !== 'string' || !p) continue;
    try { out.push(canon(p)); } catch { /* skipped, as `same` does */ }
  }
  return out;
}

const listedIn = (list, repo) => list.some((e) => same(isDict(e) ? get(e, 'path') : e, repo));

/** Does `cfg` hold a list a write would not destroy? `readExcludes` degrades a torn one to the stub. */
function listIsSound(cfg) {
  const f = path.join(cfg, EXCLUDES_FILE);
  if (!isFile(f)) return true;
  try {
    const data = parseJson(readText(f));
    return isDict(data) && Array.isArray(get(data, 'excludes'));
  } catch { return false; }
}

/**
 * Fold step 3, both ways: this host's folders join the shared list, and a shared folder this host
 * never heard of gets the wiring `exclude add` gave the installs it found then. Writes only what
 * is missing, so a second run writes nothing. The share goes first and each repo answers for
 * itself: one a write cannot reach lands in `errors`, and its entry stays out of this host's list,
 * so the next emit retries it. Throws, leaving both files as they are, when either list does not
 * parse: the write would replace what the user can still repair by hand.
 */
export function foldExcludes(host, cfg, dryRun = false) {
  const tier = machineDir();
  for (const dir of [cfg, tier]) {
    if (!listIsSound(dir)) throw new Error(`${path.join(dir, EXCLUDES_FILE)} does not parse`);
  }
  const own = readExcludes(cfg).excludes;
  const shared = readExcludes(tier).excludes;
  const toShare = [...new Set(reposOf(own))].filter((r) => !listedIn(shared, r));
  const toWire = [...new Set(reposOf(shared))].filter((r) => !listedIn(own, r));
  const paths = [];
  const notices = [];
  const errors = [];
  if (dryRun) {
    paths.push(...toWire.flatMap((repo) => wiringTargets(host, repo)));
  } else {
    if (toShare.length) {
      updateShared((list) => [...list, ...toShare.map((r) => ({ path: r.split(path.sep).join('/') }))]);
    }
    for (const repo of toWire) {
      try { paths.push(...addToHost(host, cfg, repo, notices, true)); } catch (e) { errors.push(`${repo}: ${e.message}`); }
    }
  }
  return { added: toShare.length, wired: toWire.length - errors.length, paths, notices, errors };
}

/**
 * `exclude_remove` — reverse `excludeAdd`: unwire exactly what `wired` recorded, then drop
 * the entry from every install's list. Hand-deleted wiring is reported, not fatal.
 */
export function excludeRemove(target) {
  const repo = canon(target);
  const messages = [];
  let found = false;
  for (const { host, cfg } of globalInstalls()) {
    const data = readExcludes(cfg);
    const keep = [];
    let mine = null;
    for (const e of data.excludes) {
      if (isDict(e) && same(get(e, 'path'), repo)) mine = e;
      else keep.push(e);
    }
    if (mine === null) continue;
    found = true;
    const wired = get(mine, 'wired') || {};
    if (get(wired, 'claude_md_excludes')) {
      unwireClaudeExcludes(localSettings(repo, host), get(wired, 'claude_md_excludes'));
    }
    if (get(wired, 'bob_rules_stub')) {
      const stub = path.join(repo, '.bob', 'rules', 'geneseed.md');
      try {
        if (isFile(stub)) {
          unlinkSync(stub);
          if (!readdirSync(path.dirname(stub)).length) rmdirSync(path.dirname(stub));
        } else {
          messages.push(`${host}: rules stub already gone`);
        }
      } catch (e) {
        if (!isOsError(e)) throw e;
        // `e.message` is Node's own wording, not `[Errno 13] Permission denied: '<path>'`.
        // No cell can reach this branch (`unlink` on a file that
        // `isFile` just confirmed, `rmdir` on a directory just measured empty), so a
        // translation table here would be an unobservable guess.
        // `js/hosts/settings-opencode.mjs` inlines the same stub for the same reason.
        messages.push(`${host}: could not remove ${stub} (${e.message})`);
      }
    }
    data.excludes = keep;
    writeExcludes(cfg, data);
  }
  // A folder only the shared list names (a fold put it there) is still excluded, so it comes out too.
  updateShared((list) => {
    const keep = list.filter((e) => !(isDict(e) && same(get(e, 'path'), repo)));
    if (keep.length !== list.length) found = true;
    return keep;
  });
  if (!found) messages.push(`${repo} was not excluded`);
  return { ok: found, path: repo, messages };
}

/**
 * `excludes_snapshot` — the union view across installs, shared by the CLI `list` and by the
 * web endpoint (`apiExcludes` in `js/web/api.mjs` is this function, unmodified). Also flags installs whose lists diverge: a global emit made
 * after the exclusions were added starts with an empty stub.
 */
export function excludesSnapshot() {
  const installs = globalInstalls();
  const byPath = new Map();
  const collect = (cfg, host) => {
    for (const e of readExcludes(cfg).excludes) {
      const p = isDict(e) ? get(e, 'path') : e;
      if (typeof p !== 'string' || !p) continue;
      const key = normcase(toPlatformPath(p));
      if (!byPath.has(key)) {
        byPath.set(key, { path: p, hosts: [],
          wired: (isDict(e) ? get(e, 'wired') : null) || {} });
      }
      if (host) byPath.get(key).hosts.push(host);
    }
  };
  for (const { host, cfg } of installs) collect(cfg, host);
  // A folder only the shared list names is silent everywhere but wired nowhere: it lists with no host.
  if (installs.length) collect(machineDir(), null);
  const excludes = [...byPath.values()].sort(
    (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { excludes, installs: installs.map(({ host, cfg }) => ({ host, cfg })) };
}

/** `cmd_exclude`. */
export function cmdExclude(args) {
  if (args.action === 'list') {
    const snap = excludesSnapshot();
    if (!snap.installs.length) {
      printOut('[geneseed] no global install found.\n');
      return 1;
    }
    if (!snap.excludes.length) {
      printOut('[geneseed] no folders excluded.\n');
      return 0;
    }
    const allHosts = new Set(snap.installs.map((i) => i.host));
    for (const rec of snap.excludes) {
      const missing = [...allHosts].filter((h) => !rec.hosts.includes(h)).sort();
      const flag = missing.length
        ? `  (MISSING from: ${missing.join(', ')} — re-run \`geneseed exclude add\`)` : '';
      printOut(`  ${rec.path}  [${rec.hosts.slice().sort().join(', ')}]${flag}\n`);
      for (const { host, cfg } of snap.installs) {
        if (!rec.hosts.includes(host)) continue;
        let note = null;
        try {
          note = worktreeNote(host, cfg, toPlatformPath(rec.path));
        } catch { /* a broken resolver: the listing itself must still print */ }
        if (note) printOut(`    note: ${note}\n`);
      }
    }
    return 0;
  }
  if (!args.path) {
    printErr('[geneseed] exclude add/remove needs a folder path.\n');
    return 2;
  }
  const res = args.action === 'add' ? excludeAdd(args.path) : excludeRemove(args.path);
  for (const m of res.messages) printErr(`[geneseed] ${m}\n`);
  const verb = args.action === 'add' ? 'excluded' : 're-included';
  printOut(res.ok ? `[geneseed] ${res.path} ${verb}.\n`
    : `[geneseed] nothing done for ${res.path}.\n`);
  return res.ok ? 0 : 1;
}
