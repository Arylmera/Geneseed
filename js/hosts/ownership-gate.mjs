/**
 * The ownership first-write gate — the hook half of the ownership skill (`src/skills/ownership.md`).
 *
 * In an APPLICATION repo (a git root holding a build manifest) whose root `AGENTS.md` has no
 * `## Ownership` section outside Geneseed's managed block, the first write of a session is
 * refused once, with a reason telling the agent to propose the setup to the developer. The hook
 * never sees the developer's answer, so "once" is a marker: the root is recorded per session
 * BEFORE the refusal, and every later write in that (session, repo) passes. The `AGENT.md`
 * pointer line carries the rest, shell writes included (this gate sees Write|Edit|NotebookEdit,
 * and Bob's write tools, only). A developer's personal `Setup: declined <date>` line in
 * `.geneseed/ownership.md` defers it in that repo with no expiry (`DECLINED_RE`), and
 * `ownershipLine` turns the same line into a SessionStart reminder.
 *
 * ON THE HOOK PATH, so builtins plus modules `./hooks-gate.mjs` already loads: `normcase`, the
 * `../core/gitref.mjs` readers and `withoutBlocks` from `../lib/managed-block.mjs`, the import-free half
 * of the managed block. Its on-disk half (`../lib/managed-block-file.mjs`) and the `settings-*.mjs`
 * modules stay off the gate path. NEVER THROWS: a throw would reach `guardGate`
 * and become a gate-error ask on every write in every repo; any surprise is a defer.
 *
 * The OpenCode guard (`adapters/opencode/plugins/geneseed-guard.js`, `ownershipBlock`) is this
 * file's twin and cannot import it. Its constants are copied from here by `tests/twins.mjs`
 * (the two marked blocks and three one-line constants); the function reads another payload
 * and is kept in step by hand.
 */
import { appendFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withoutBlocks } from '../lib/managed-block.mjs';
import { normcase } from '../lib/paths.mjs';
import { gitRootOf, mainWorktreeOf } from '../core/gitref.mjs';

// ---- ownership shape twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js and
// geneseed-context.js carry everything down to the END marker verbatim (node tests/twins.mjs
// --write keeps it), and the one-line `WRITE_NAME_RE`, `safeStem` and `DECLINED_RE` below too.

// D5: the build manifests that make a git root an "application". Exact names, plus two families.
const MANIFESTS = new Set(['package.json', 'pom.xml', 'pyproject.toml', 'go.mod', 'Cargo.toml',
  'composer.json', 'Gemfile']);
const isManifest = (n) => MANIFESTS.has(n) || n.startsWith('build.gradle') || n.endsWith('.csproj');

// On a Bob project install the managed block holds the whole carrier, `#### Ownership` included —
// hence the strip (`withoutBlocks`) and the exact `##` heading match. `\r?`: a CRLF file's `$`
// sits after the `\r`.
const SECTION_RE = /^## Ownership[ \t]*\r?$/m;

// ---- ownership shape twin: END

// Write-shaped tool names (Bob's `tool-gate` also routes reads here: `read_file` carries a path).
export const WRITE_NAME_RE = /write|edit|diff|replace|insert|move|rename|delete|remove|trash|copy/i;

// js/hosts/activity.mjs `safeStem`, copied (that module is not on the gate path): a hostile
// session id can never steer the marker join out of its directory.
const safeStem = (sid) => String(sid).replace(/[^A-Za-z0-9_.-]/gu, '_').slice(0, 128);

// The marker folder is PER USER: on a shared POSIX /tmp, one folder for everyone would let a
// second user's marker (or a file planted at the folder's name) silently disarm the gate for
// the first. The uid where there is one; else the user name; Windows' tmpdir is per user anyway.
function userTag() {
  if (typeof process.getuid === 'function') return String(process.getuid());
  try { return safeStem(os.userInfo().username); } catch { return 'user'; }
}

// ---- ownership text twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js carries everything
// down to the END marker verbatim (node tests/twins.mjs --write keeps it).

const TAIL = 'Opt out per repo: `## Ownership` with `mode: off` in the root `AGENTS.md`; per '
  + 'install: rebuild with `--no-ownership-gate`. Offer the full documentation '
  + '(`/document-project`) as yes / later. Stop and ask the developer now; re-issue the write only '
  + 'after they answer. This gate fires once per session and repo.';
// D5: three answers. Only the third writes anything — the durable, personal decline below.
const SKIP = 'skip this session; or skip in this repo until they ask — only on that third answer, '
  + 'write the line `Setup: declined <YYYY-MM-DD>` (today) into `.geneseed/ownership.md` at the '
  + 'MAIN worktree\'s root (in a linked git worktree, the main checkout\'s, so it outlives this '
  + 'worktree), which is personal and never committed (if `.geneseed/.gitignore` is absent there, '
  + 'create it first, as the ownership skill\'s checkpoint rules say)';
const REASON_NONE = 'Geneseed (Ownership) — this application has no `AGENTS.md` with '
  + '`## Ownership`. Before writing, propose three answers to the developer: set it up now '
  + `(ownership skill); ${SKIP}. ${TAIL}`;
const REASON_NO_SECTION = 'Geneseed (Ownership) — this application\'s `AGENTS.md` has no '
  + '`## Ownership` section. Before writing, ask the developer: add the Ownership section now '
  + `(ownership skill); ${SKIP}? ${TAIL}`;

// ---- ownership text twin: END

// D2: the developer's durable, personal, per-repo decline, in `.geneseed/ownership.md`. It holds
// until the line is deleted or the setup runs (which removes it); a `## Ownership` section in
// `AGENTS.md`, on or off, outranks it. The OpenCode twins (geneseed-guard.js,
// geneseed-context.js) carry this same pattern, so the gate defers exactly where the reminder
// prints. A malformed line matches nothing, and the gate behaves as before.
//
// The line lives in the MAIN worktree (user ruling 2026-10-29): Claude Desktop opens a fresh
// linked worktree per session, so a decline kept in one would die with it. Only this lookup
// moves; the section, the manifest test and the session marker stay on the current git root.
// `mainWorktreeOf` is null for a main worktree, a bare common dir or a malformed link, and the
// lookup then falls back to the current root.
export const DECLINED_RE = /^Setup:[ \t]*declined[ \t]+(\d{4}-\d{2}-\d{2})[ \t]*\r?$/m;

/** The decline's date, or null (no file, no line, unreadable). Never throws. */
function declinedSince(root) {
  try {
    const home = mainWorktreeOf(root) ?? root;
    // A leading BOM (some editors write one) would hide a first-line `Setup:` from `^`.
    const text = readFileSync(path.join(home, '.geneseed', 'ownership.md'), 'utf8').replace(/^\uFEFF/, '');
    return DECLINED_RE.exec(text)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** The root `AGENTS.md` outside Geneseed's managed block; '' when there is none. */
function ownAgentsText(root) {
  let text = null;
  try { text = readFileSync(path.join(root, 'AGENTS.md'), 'utf8'); } catch { /* none */ }
  return text === null ? '' : withoutBlocks(text);
}

/**
 * D4: the one SessionStart line for a declined repo (`./hooks-context.mjs` prints it beside
 * `doneLine`), or null: not an application, a `## Ownership` section present, or no decline.
 * Never throws.
 */
export function ownershipLine(root) {
  try {
    if (!root || !readdirSync(root).some(isManifest) || SECTION_RE.test(ownAgentsText(root))) return null;
    const since = declinedSince(root);
    return since ? `Ownership: setup declined since ${since} — not set up; say "set up ownership" to run it` : null;
  } catch {
    return null;
  }
}

/**
 * The refusal reason for this write, or null to defer. `p` is the write target as the payload
 * names it; `body` is the text the write carries (`ruleDecide` already joined it); `installRoot`
 * is the install's own dir (`--root`), whose bookkeeping (memory, notebook) never spends the block.
 */
export function ownershipBlock(p, payload, body, installRoot = null) {
  try {
    const sid = payload && payload.session_id;
    if (typeof sid !== 'string' || !sid) return null;
    // D29: a sub-agent cannot ask the user, and must not spend the session's one block.
    if (payload.agent_id) return null;
    if (!body && !WRITE_NAME_RE.test(String(payload.tool_name || ''))) return null;
    const target = path.resolve(typeof payload.cwd === 'string' ? payload.cwd : '.', p);
    const root = gitRootOf(path.dirname(target));
    if (!root || !readdirSync(root).some(isManifest)) return null;
    // Writing the setup itself is never what the gate stops.
    const rel = normcase(path.relative(root, target));
    if (rel === normcase('AGENTS.md') || rel.startsWith(normcase('.geneseed/'))) return null;
    if (installRoot) {
      const inInstall = path.relative(path.resolve(installRoot), target);
      if (!inInstall.startsWith('..') && !path.isAbsolute(inInstall)) return null;
    }
    const own = ownAgentsText(root);
    if (SECTION_RE.test(own)) return null;   // on or off, the team has decided
    if (declinedSince(root)) return null;    // D2: the developer declined it in this repo
    // shortcut: one small marker file per session, never pruned (the OS temp cleaner owns it);
    // prune here if the folder is ever seen to grow past a few thousand files.
    const dir = path.join(os.tmpdir(), `geneseed-ownership-${userTag()}`);
    const marker = path.join(dir, safeStem(sid));
    const key = normcase(root);
    let seen = '';
    try { seen = readFileSync(marker, 'utf8'); } catch { /* first gated write of the session */ }
    if (seen.split('\n').includes(key)) return null;
    // Recorded BEFORE refusing: a marker that cannot be written must defer, or every write of
    // the session would be refused.
    mkdirSync(dir, { recursive: true });
    appendFileSync(marker, `${key}\n`);
    return own.trim() ? REASON_NO_SECTION : REASON_NONE;
  } catch {
    return null;
  }
}
