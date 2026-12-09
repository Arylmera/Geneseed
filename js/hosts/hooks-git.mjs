/**
 * `git-gate` — the shell-command gate: Law IV's catastrophic class and real-loss check, the relay
 * ceiling, the root scan (ops 2), External Gate, Law I and the rule store over a command's write
 * targets, the outward-facing act, and Consent Before Push with its exemptions (`ownBranchExempt`,
 * `loopExempt`, `worktreeExempt`). The `relay segments` twin region lives here (tests/twins.mjs).
 * The command readers are `./hooks-shell.mjs`, the write-target judges `./hooks-rule.mjs`, the
 * shared plumbing `./hooks-gate.mjs`.
 */
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { printErr as err } from '../lib/fs.mjs';
import { globalHookStandingDown, hookProjectDir } from './hosts.mjs';
import {
  currentBranch, gitCommonDirOf, gitRootOf, loopLaunched, mainWorktreeOf, protectedBranches,
} from '../core/gitref.mjs';
import { LOSS_CANDIDATE_RE, catastrophic, lossReason, stripStructure } from './loss.mjs';
import { gateLoss, gateSafe } from './hooks-prims.mjs';
import { relayDue, relayReason } from './hooks-relay.mjs';
import {
  HOST, PRINTED, noteCall, ask, deny, guardGate, payloadUnlessBypassed, sessionDir, MAX_COMMAND_CHARS,
} from './hooks-gate.mjs';
import {
  rootScan, shellWriteTargets, shellReading, outboundAct, shellCallsOf, scanSegments, lossSegments, SCAN_TOKEN_RE, unquote,
} from './hooks-shell.mjs';
import { externalGate, secretFile, ruleGateTarget } from './hooks-rule.mjs';

// `bin/geneseed-hook.mjs` hands the Antigravity payload reader to the verb's module.
export { liftAntigravityWith } from './hooks-gate.mjs';

// ======================================================================================
// git-gate — Doctrine process 5's tool-boundary backstop
// ======================================================================================

// A `git` verb ANYWHERE in the command trips the gate, including the chained
// (`git add . && git commit … && git push`) and `-C <path>` forms, so a compound
// one-liner can never slip a commit past the prompt. `[^\n]*` is the boundary: a `git` on
// one line and a `commit` on the next are two commands, not one.
//
// LINEAR, ON PURPOSE. The plain `\bgit\b[^\n]*\b(?:commit|push)\b` rescanned to the end of the
// line from EVERY `git`, so `git -C x ` repeated to 270 KB took 7.8 s here alone, and past the
// host's hook timeout the call ran unguarded. A match can start only at the input's start or at
// a `\n` (never `^` with `m`, whose `\r`/`U+2028` line starts would bring the rescan back), and
// it tries only the line's FIRST `git`: if any `git` on a line precedes a verb, the first one
// does too, so the truth set is unchanged and each line is read once.
const GIT_GATE_RE = /(?:^|\n)(?:(?!\bgit\b)[^\n])*\bgit\b[^\n]*\b(?:commit|push)\b/;

// Law IV's boundary half lives in `./loss.mjs`: it asks only when a command would really lose
// data — a protected branch deleted or force-pushed, an unpushed unmerged branch deleted,
// unpushed commits abandoned by `reset --hard`, uncommitted work discarded (other than by
// `reset --hard`, user decision 2026-10-18) on a tree that holds some, a stash dropped while one exists, the
// reflog or unreachable commits pruned, a removal of what git cannot restore — and fails closed
// when it cannot tell (user decision, 2026-10-17, replacing the form-only `DESTRUCTIVE_GIT_RE`).
// `LOSS_CANDIDATE_RE` is the cheap prefilter: an ordinary command fails it and never reaches the
// parse or the one `git` spawn behind it. `worktree remove --force` stays out, as before.

// `loopExempt` — a WHITELIST, not the blacklist this replaced. A false ask costs one prompt; a
// false allow publishes. So the exemption holds only when the ENTIRE command is built from
// forms read in full below, on a branch a loop was actually launched on (LOOP.md's state
// marker, left by `geneseed loop init` — not just a name starting with `loop/`, which anyone
// can type). `currentBranch`/`gitRootOf`/`loopLaunched` live in `../core/gitref.mjs` — the one
// fs-only reader this file shares with `js/loop/cli.mjs`'s commit-message writer.

// ---- relay segments twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js carries a copy
// (tests/twins.mjs). What the relay lets a worker run past its ceiling, and the segment classes
// the git gate shares with it; edit here, then `node tests/twins.mjs --write`.
// No newline, backtick, or `$(` substitution anywhere — these can smuggle a second command (or
// a shared-branch target) past every check below, so the command is refused before it is even
// split. `<`/`>` are refused too: a redirect can both hide a second effect and, as the review
// found, trail off the end of an otherwise-whitelisted push (`HEAD:main>/dev/null`). A single
// `&` — not doubled into `&&` — is refused too: a shell runs `a & b` as TWO commands just like
// `a && b`, and the review found it unparsed by the splitter below, which only recognised the
// doubled form. `(?<!&)&(?!&)` matches a lone `&` without also matching either half of `&&`.
const UNSAFE_CHARS_RE = /[\n`<>]|\$\(|(?<!&)&(?!&)/;

// The only three git shapes a loop's own automation ever needs: adding unquoted paths,
// committing via `-F`/`--file` (so the message text, which may contain anything, never has to
// be quoted on this command line at all — see `js/loop/cli.mjs`'s LOOP_COMMIT_MSG), and
// read-only inspection. The token class `[\w./:@^~=+,-]` excludes quotes, braces, `!`, `*`,
// `$` and `&` — a brace or glob expansion (`{a,b}`, `*`) is exactly how a shell can turn one
// whitelisted-looking token into several unknown ones, so no pattern's path/arg tokens may
// contain them. The SAME class is the `-F`/`--file` path, not the looser `[^\s'"]+` this once
// was: with that loose class, `git commit -F {m,--amend}` brace-expands to `git commit -F m
// --amend` and `git commit -F m*` glob-expands to whatever matches — either turns a commit of
// the loop's own message file into an amend of the last one. `ARG_RE` already accepts a drive
// letter (`C:/…`) via its `:`, so tightening it here costs nothing the loop's own writer uses.
const ARG_RE = '[\\w./:@^~=+,-]+';
const SEG_ADD_RE = new RegExp(`^git\\s+add(\\s+${ARG_RE})*$`);
const SEG_READONLY_RE = new RegExp(`^git\\s+(status|diff|log|rev-parse|show)(\\s+${ARG_RE})*$`);

// A Foreman worker's local commit or merge: `git commit`/`git merge` with no global option
// (`-C`, `-c`, `--git-dir`, `--work-tree` could aim it at another tree), its arguments plain
// `ARG_RE` tokens plus at most one quoted message (`-m`, `-am`, `--message`). Nothing else is
// quoted, so a quoted separator only splits the command into a segment that fails.
const SEG_LOCAL_RE = new RegExp(`^git\\s+(?:commit|merge)(?:\\s+${ARG_RE})*`
  + `(?:\\s+(?:-[a-zA-Z]*m|--message)\\s+(?:"[^"]*"|'[^']*'))?(?:\\s+${ARG_RE})*$`);
const SEG_CD_RE = new RegExp(`^cd\\s+(${ARG_RE})$`);

// What a shell can run inside an argument: PowerShell's `(...)`, `@(...)`, `$(...)`, `$var`,
// `{...}` blocks and backtick escapes; bash's `$(...)`, `${...}` and backticks. Refused anywhere,
// quoted or not, so a message can never carry a second command.
const SUBSHELL_CHARS_RE = /[()@${}`]/;

/**
 * What a worker past the relay ceiling may still run (`./hooks-relay.mjs`): the commit of its work
 * in progress, and nothing that grows the context further. The same segment classes the worktree
 * pass reads above, so the set is one the git gate already trusts: `git add`, a read-only look, a
 * `git commit` (`SEG_LOCAL_RE`, merge excluded), after at most one leading `cd <path>`. No unsafe or
 * subshell character, so `git commit -m x; npm test` cannot ride along. Whether the commit itself
 * passes Consent Before Push is still the rest of `gitDecide`'s call.
 */
export function relayMayRun(command) {
  if (typeof command !== 'string' || UNSAFE_CHARS_RE.test(command) || SUBSHELL_CHARS_RE.test(command)) return false;
  const segments = command.split(/&&|\|\||[;|]/).map((x) => x.trim()).filter(Boolean);
  if (segments.length && SEG_CD_RE.test(segments[0])) segments.shift();
  return segments.length > 0 && segments.every((seg) => SEG_ADD_RE.test(seg) || SEG_READONLY_RE.test(seg)
    || (/^git\s+commit\b/.test(seg) && SEG_LOCAL_RE.test(seg)));
}
// ---- relay segments twin: END

const SEG_COMMIT_RE = new RegExp(`^git\\s+commit(\\s+-q)?\\s+(-F\\s+|--file[=\\s])${ARG_RE}(\\s+-q)?$`);
// A fetch writes only remote-tracking refs, FETCH_HEAD and tags git will not clobber, never a
// local branch, as long as no refspec names a destination (`a:b`, `+a:b`) and no option names a
// program (`--upload-pack=<cmd>` runs one). So: a few flags that take no value, then at most one
// remote and its branches, each a plain name whose first character is alphanumeric (no `:`, no
// `+`, no flag, no `.` or path for the remote). Added for the own-branch and worker passes
// (2026-11-17): `git fetch origin && git merge origin/main && git commit …` is how a branch
// catches up with its base, and the fetch alone made the whole chain ask.
const SEG_FETCH_RE = /^git\s+fetch(?:\s+(?:--prune|-p|--tags|-t|--no-tags|--all|--quiet|-q))*(?:\s+[A-Za-z0-9][A-Za-z0-9._-]*(?:\s+[A-Za-z0-9][\w./-]*)*)?$/;

/**
 * `git push`, exactly: `[-u|--set-upstream] <remote> HEAD:<branch>` or
 * `HEAD:refs/heads/<branch>` — the ONLY exempt form. Bare `git push`, a remote alone, a plain
 * branch name, or bare `HEAD` are no longer enough: every one of those is redirectable by
 * `push.default`/`remote.*.push`/an upstream config this read cannot see, which is exactly how
 * the review's re-review turned "looks like it only pushes `loop/x`" into "pushes wherever the
 * repo's config says". An EXPLICIT `HEAD:<ref>` refspec is immune to both — git ignores
 * `push.default` once a refspec is given, and a mirror/`+`/`:`-prefixed form refuses to
 * coexist with one. The remote's first character must be alphanumeric so a flag (`-f`,
 * `--all`, `--delete`, …) can never be read as a remote name.
 */
function pushSegmentOk(seg, branch) {
  const m = /^git\s+push(?:\s+(.*))?$/.exec(seg);
  if (!m) return false;
  const rest = (m[1] || '').trim();
  if (!rest) return false;
  const tokens = rest.split(/\s+/);
  let i = 0;
  if (tokens[i] === '-u' || tokens[i] === '--set-upstream') i += 1;
  const remote = tokens[i];
  if (remote === undefined || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(remote)) return false;
  i += 1;
  const ref = tokens[i];
  i += 1;
  if (ref === undefined || i !== tokens.length) return false;
  return ref === `HEAD:${branch}` || ref === `HEAD:refs/heads/${branch}`;
}

/**
 * Consent Before Push's loop/* exemption: true only when EVERY clause holds —
 * (1) the command carries none of the characters that could smuggle a second effect past this
 * read, (2)-(3) every `&&`/`;`/`||`/`|`-separated segment is one of the three whitelisted git
 * shapes above, with every push segment also passing `pushSegmentOk`, and (4) the branch
 * checked out in `cwd` starts with `loop/` AND its git root carries a launched LOOP.md. Splitting
 * on the separators without respecting quotes is deliberate, not an oversight: (1) and the
 * per-segment whitelist already refuse any segment a quoted separator could produce, because a
 * quote character fails every one of the three segment patterns.
 */
export function loopExempt(command, cwd) {
  if (typeof command !== 'string' || UNSAFE_CHARS_RE.test(command)) return false;
  const branch = currentBranch(cwd);
  if (!branch || !branch.startsWith('loop/')) return false;
  const root = gitRootOf(cwd);
  if (!root || !loopLaunched(root)) return false;
  const segments = command.split(/&&|\|\||[;|]/).map((s) => s.trim()).filter(Boolean);
  if (!segments.length) return false;
  return segments.every((seg) => SEG_ADD_RE.test(seg) || SEG_COMMIT_RE.test(seg)
    || SEG_READONLY_RE.test(seg) || pushSegmentOk(seg, branch));
}

// The doctrine's shared branches, by name: never a worker's branch, whatever the repo says.
const SHARED_BRANCH_RE = /^(?:main|master|develop|development|(?:release|hotfix)(?:\/.*)?)$/i;

/**
 * Consent Before Push's worktree exemption (user decision 2026-11-08): a commit or merge that a
 * dispatched sub-agent runs inside a LINKED worktree, on a branch that is not shared, is the
 * Foreman worker's own named batch. Every clause must hold, or the ask stands:
 * - `agentId`: the host says the call comes from a sub-agent (Claude Code's `agent_id`, which it
 *   sets on tool events inside a subagent or in-process teammate). A session that merely runs in
 *   a worktree, as the desktop app's do, has none and asks. A host that sends none asks always.
 * - The command: none of `UNSAFE_CHARS_RE` or `SUBSHELL_CHARS_RE`, no `push` word anywhere (a mixed
 *   command asks), every segment an add, a read-only look, a fetch (`SEG_FETCH_RE`) or
 *   `SEG_LOCAL_RE`, after at most one leading `cd <path>` (an agent's shell starts in the
 *   parent's checkout). The `cd` target and
 *   `cwd` are resolved with `realpathSync`, git's physical path; `cd -`, `~` or a path that does
 *   not resolve asks.
 * - The tree: `cwd` a linked worktree (`mainWorktreeOf`, read off disk, no spawn), its branch
 *   known and, compared case-insensitively, neither a `SHARED_BRANCH_RE` name, a remote's HEAD
 *   (`protectedBranches`), nor the branch checked out in the main worktree; and the branch is not
 *   itself a symref to another one.
 */
export function worktreeExempt(command, cwd, agentId) {
  if (typeof agentId !== 'string' || !agentId) return false;
  if (typeof command !== 'string' || UNSAFE_CHARS_RE.test(command) || SUBSHELL_CHARS_RE.test(command)
    || /\bpush\b/i.test(command)) return false;
  const segments = command.split(/&&|\|\||[;|]/).map((x) => x.trim()).filter(Boolean);
  try {
    let dir = realpathSync(cwd);
    const cd = segments.length ? SEG_CD_RE.exec(segments[0]) : null;
    if (cd) {
      if (cd[1] === '-' || cd[1].startsWith('~')) return false;
      dir = realpathSync(path.resolve(dir, cd[1]));
      segments.shift();
    }
    if (!segments.length || !segments.every((seg) => SEG_ADD_RE.test(seg) || SEG_READONLY_RE.test(seg)
      || SEG_FETCH_RE.test(seg) || SEG_LOCAL_RE.test(seg))) return false;
    const main = mainWorktreeOf(dir);
    const branch = main && currentBranch(dir);
    if (!branch || branch.includes('..') || SHARED_BRANCH_RE.test(branch)) return false;
    // HEAD names the branch, but the branch may itself be a symref (`git symbolic-ref
    // refs/heads/sym refs/heads/develop`), and a commit then moves its target. Packed refs hold no
    // symrefs, so only the loose file can alias: one that starts with `ref:` asks, however long
    // the chain behind it. An absent file is a packed or unborn branch, which aliases nothing.
    let loose = '';
    try {
      loose = readFileSync(path.join(gitCommonDirOf(gitRootOf(dir)), 'refs', 'heads', ...branch.split('/')), 'utf8');
    } catch (e) {
      if (e.code !== 'ENOENT') return false;
    }
    if (/^\s*ref:/.test(loose)) return false;
    const taken = [...protectedBranches(gitRootOf(dir)), currentBranch(main)].filter(Boolean);
    return !taken.some((b) => b.toLowerCase() === branch.toLowerCase());
  } catch {
    return false;
  }
}


// A plain push of one named branch: `[-u|--set-upstream] <remote> <ref>`, nothing else. The
// remote's first character is alphanumeric so a flag (`-f`, `--all`, `--delete`) is never read
// as one, and `<ref>` is checked against the current branch by `ownBranchExempt`; a forced push
// (`-f`, `--force*`, a `+ref`) or a deletion (`:ref`) matches nothing and asks.
const SEG_PUSH_RE = new RegExp(`^git\\s+push(?:\\s+(?:-u|--set-upstream))?\\s+([A-Za-z0-9][A-Za-z0-9._-]*)\\s+(${ARG_RE})$`);

/**
 * Whether the repository's own config can send a push of `<branch>` (no `:<dst>`) somewhere
 * else: a `push =` refspec on a remote, a `[branch "<b>"]` whose `merge` names another branch, or
 * an `[include]`/`[includeIf]` this read does not follow. Each one asks. An explicit
 * `HEAD:<branch>` refspec needs none of this: git ignores the config once a destination is given.
 * The user's global and system config are not read; a remote push refspec there is the one
 * redirect this check cannot see.
 */
function pushRedirected(common, branch) {
  let text = '';
  try { text = readFileSync(path.join(common, 'config'), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') return true; }
  if (/^\s*\[include/im.test(text) || /^\s*push\s*=/im.test(text)) return true;
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    const head = /^\s*\[\s*([^\]]*?)\s*\]/.exec(line);
    if (head) { section = head[1]; continue; }
    const merge = /^\s*merge\s*=\s*(\S+)/i.exec(line);
    if (merge && section === `branch "${branch}"` && merge[1] !== `refs/heads/${branch}`) return true;
  }
  return false;
}

/**
 * Whether every remote names its default branch: at least one `[remote "<r>"]`, each with a
 * readable `refs/remotes/<r>/HEAD` symref (`git clone` writes it; `git remote add` does not, and
 * `git remote set-head <r> --auto` repairs it). Without it, the default branch may be any name
 * (`trunk`), and the own-branch pass cannot tell it from the session's own branch, so it asks
 * (review F1: "when unsure, treat it as main"). An `[include]` may add a remote: asks too.
 */
function defaultBranchKnown(common) {
  let text = '';
  try { text = readFileSync(path.join(common, 'config'), 'utf8'); } catch { return false; }
  if (/^\s*\[include/im.test(text)) return false;
  const remotes = [...text.matchAll(/^\s*\[\s*remote\s+"([^"]+)"\s*\]/gim)].map((m) => m[1]);
  if (!remotes.length) return false;
  return remotes.every((r) => {
    try {
      return /^ref:\s*refs\/remotes\//.test(readFileSync(path.join(common, 'refs', 'remotes', ...r.split('/'), 'HEAD'), 'utf8'));
    } catch {
      return false;
    }
  });
}

// One commit message, quoted, after `-m`/`-am`/`--message`, masked before the character checks so
// a Conventional Commits subject (`fix(hooks): x`) or an `@` does not ask (review F3). Single quotes
// are literal in bash and PowerShell alike. Inside double quotes both shells still expand `$` (and
// `$(`), a backtick, and bash a `\`: the class refuses those, so such a message keeps the ask.
const QUOTED_MSG_RE = /(\s(?:-[a-zA-Z]*m|--message)\s+)(?:'[^'\n]*'|"[^"$`\\\n]*")/g;
// A bash heredoc message: `git commit -F - <<'EOF'` … `EOF`, last in the command. Only a QUOTED
// delimiter, which leaves the body literal; and no body line may equal the delimiter, or the shell
// would end the heredoc there and run the rest as commands.
const HEREDOC_RE = /\s<<-?[ \t]*(['"])([A-Za-z_][A-Za-z0-9_]*)\1[ \t]*\n([\s\S]*)\n\t*\2[ \t]*\n?$/;

/**
 * The command with what cannot run anything masked out — quoted messages always, a quoted-
 * delimiter heredoc feeding `git commit -F -` under bash only — or null when a heredoc is there
 * but not that safe shape. The masked text is what the character checks and the segment
 * whitelist then read.
 */
function maskMessages(command, shell) {
  let text = command;
  const doc = HEREDOC_RE.exec(text);
  if (doc) {
    const head = text.slice(0, doc.index);
    if (shell !== 'bash' || head.includes('<<') || !/\bgit\s+commit\b[^\n]*\s-F\s+-$/.test(head)) return null;
    if (doc[3].split('\n').some((l) => l.replace(/^\t+/, '').trimEnd() === doc[2])) return null;
    text = head;
  }
  return text.replace(QUOTED_MSG_RE, "$1'M'");
}

/**
 * Consent Before Push's own-branch pass (user decision 2026-11-13): the main branch changes only
 * through a pull request, so every other branch is the session's own, and its commits, local
 * merges and plain pushes go through without a prompt. Every clause must hold, or the ask stands:
 * - No `agentId`: a sub-agent never pushes, and its local commits are `worktreeExempt`'s to judge.
 * - The command, with its messages masked (`maskMessages`): none of `UNSAFE_CHARS_RE` or
 *   `SUBSHELL_CHARS_RE`; every segment an add, a
 *   read-only look, a fetch (`SEG_FETCH_RE`), a plain commit or merge (`SEG_LOCAL_RE`, or the
 *   loop's `-F` commit), or a
 *   plain push (`SEG_PUSH_RE`) of THIS branch, spelled `<branch>`, `HEAD:<branch>` or
 *   `HEAD:refs/heads/<branch>` (unless `pushes` is false: Antigravity, where every push asks);
 *   after at most one leading `cd <path>`. Bare `git push` asks:
 *   `push.default` and the global config decide where it goes, and this read cannot see them.
 * - The repository: every remote names its default branch (`defaultBranchKnown`); no remote, or
 *   one with no HEAD symref, asks for everything.
 * - The branch: known, not a symref, and, compared case-insensitively, none of `main`, `master`,
 *   a remote's default (`protectedBranches`), or the branch the main worktree holds when `cwd` is
 *   a linked worktree. In the main checkout itself the checked-out branch is judged by name, as
 *   the doctrine says ("in a linked worktree, the branch the main checkout holds"). A bare
 *   `<branch>` refspec also needs `pushRedirected` to be false.
 */
export function ownBranchExempt(command, cwd, agentId, shell = null, pushes = true) {
  if (typeof agentId === 'string' && agentId) return false;
  if (typeof command !== 'string') return false;
  const masked = maskMessages(command, shell);
  if (masked === null || UNSAFE_CHARS_RE.test(masked) || SUBSHELL_CHARS_RE.test(masked)) return false;
  const segments = masked.split(/&&|\|\||[;|]/).map((x) => x.trim()).filter(Boolean);
  try {
    let dir = realpathSync(cwd);
    const cd = segments.length ? SEG_CD_RE.exec(segments[0]) : null;
    if (cd) {
      if (cd[1] === '-' || cd[1].startsWith('~')) return false;
      dir = realpathSync(path.resolve(dir, cd[1]));
      segments.shift();
    }
    if (!segments.length) return false;
    const root = gitRootOf(dir);
    const branch = root && currentBranch(dir);
    if (!branch || branch.includes('..')) return false;
    const common = gitCommonDirOf(root);
    if (!defaultBranchKnown(common)) return false;
    // The branch may itself be a symref (`git symbolic-ref refs/heads/sym refs/heads/main`), and a
    // commit then moves its target: as in `worktreeExempt`, a loose ref starting `ref:` asks.
    let loose = '';
    try {
      loose = readFileSync(path.join(common, 'refs', 'heads', ...branch.split('/')), 'utf8');
    } catch (e) {
      if (e.code !== 'ENOENT') return false;
    }
    if (/^\s*ref:/.test(loose)) return false;
    const main = mainWorktreeOf(dir);
    const taken = [...protectedBranches(root), main && currentBranch(main)].filter(Boolean);
    if (taken.some((b) => b.toLowerCase() === branch.toLowerCase())) return false;
    return segments.every((seg) => {
      if (SEG_ADD_RE.test(seg) || SEG_READONLY_RE.test(seg) || SEG_FETCH_RE.test(seg) || SEG_LOCAL_RE.test(seg)
        || SEG_COMMIT_RE.test(seg)) return true;
      const push = SEG_PUSH_RE.exec(seg);
      if (!push || !pushes) return false;
      const ref = push[2];
      if (ref === `HEAD:${branch}` || ref === `HEAD:refs/heads/${branch}`) return true;
      return ref === branch && !pushRedirected(common, branch);
    });
  } catch {
    return false;
  }
}

function gitGate(args) {
  const payload = payloadUnlessBypassed(args);
  if (payload === false) return 0;
  // A project install of this host beside a global one: the project's own git-gate runs too and
  // carries the project's `--no-consent` choice, so the global's verdict would only overrule it
  // (Claude B4). The stand-down skips ONLY that process-5 ask (review 2026-12, S1): the
  // catastrophic class, Law IV's loss check, the root scan and the shell-write check still run
  // here, so a project install that is not what it claims can never silence them.
  const projectDir = hookProjectDir(HOST === 'antigravity' ? sessionDir(payload) : undefined);
  const standDown = globalHookStandingDown(args.root, projectDir, args.host, 'git-gate');
  return gitDecide(standDown ? { ...args, noConsent: true } : args, payload);
}

/**
 * External Gate over a shell command: the first write target that `externalGate` refuses, as the
 * `gateText` facts to ask with, or null. Path check only, no secret scan of the command. Any throw is a pass, not
 * `guardGate`'s `gate-error` ask: this reader fails open, and a hand-mangled path is not a gate failure.
 */
function shellWriteReason(args, command, payload) {
  try {
    const base = (payload && typeof payload.cwd === 'string' && payload.cwd) || process.cwd();
    // A Roo-lineage shell tool may name its own directory, as OpenCode's `workdir` does.
    const own = payload && payload.tool_input && payload.tool_input.cwd;
    const cwd = typeof own === 'string' && own ? path.resolve(base, own) : base;
    for (const t of shellWriteTargets(command, cwd, payload?.tool_name === 'PowerShell')) {
      const hit = externalGate(args, t, payload);
      if (hit) return { ...hit, shell: true };
    }
  } catch { /* see above */ }
  return null;
}

/** The first parsed shell write target that is a `SECRET_FILES` name, or null. Fails open, as `shellWriteReason` does. */
function shellSecretFile(command, payload) {
  try {
    const base = (payload && typeof payload.cwd === 'string' && payload.cwd) || process.cwd();
    const own = payload && payload.tool_input && payload.tool_input.cwd;
    const cwd = typeof own === 'string' && own ? path.resolve(base, own) : base;
    for (const t of shellWriteTargets(command, cwd, payload?.tool_name === 'PowerShell')) {
      if (secretFile(t, cwd)) return t;
    }
  } catch { /* see above */ }
  return null;
}

/**
 * A parsed shell write that lands in a rule store: which one, or null. Asked on Claude
 * and OpenClaude, and only a warning on Bob, whose one verdict is a hard block: shell is no boundary,
 * and command text is no ground to refuse on. Fails open, like `shellWriteReason`.
 */
function shellStoreReason(args, command, payload) {
  try {
    const base = (payload && typeof payload.cwd === 'string' && payload.cwd) || process.cwd();
    const own = payload && payload.tool_input && payload.tool_input.cwd;
    const cwd = typeof own === 'string' && own ? path.resolve(base, own) : base;
    for (const t of shellWriteTargets(command, cwd, payload?.tool_name === 'PowerShell')) {
      const store = ruleGateTarget(t, args.root, cwd);
      if (store) return store;
    }
  } catch { /* see above */ }
  return null;
}

// The git verbs that neither commit nor push nor run a command of the caller's choosing, and the
// programs that only read. `consentBenign` is the only reader.
const GIT_READ_VERBS = new Set(['log', 'diff', 'show', 'status', 'stash', 'blame', 'grep', 'ls-files',
  'rev-parse', 'reflog', 'shortlog', 'describe', 'branch', 'fetch', 'help', 'ls-remote', 'cat-file']);
const READ_PROGS = new Set(['cat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'rg', 'ls', 'wc',
  'sort', 'uniq', 'cut', 'file', 'stat', 'true', 'cd']);

/**
 * True when a command that trips `GIT_GATE_RE` provably neither commits nor pushes: the regex
 * reads words, so `git log | grep push`, `cat .git/hooks/pre-commit.sample`, `git stash push`
 * and `git diff -- docs/commit-style.md` all asked, and a gate that asks when nothing is at
 * stake trains the click-through it exists to prevent.
 *
 * FAIL-CLOSED: the ask stands unless EVERY segment is one of two known shapes, a program that
 * only reads, or `git` with a read verb reached past `-C <dir>`/`--no-pager` alone. Anything
 * else keeps the ask: another program (`sh`, `xargs`, `sudo`: it may run the words), another
 * git option (`-c alias.x=…`), a verb outside the list (an alias may be a commit), a
 * substitution, or a redirection into a file.
 */
function consentBenign(command) {
  if (/\$\(|`|[<>]/.test(command)) return false;
  for (const seg of scanSegments(command)) {
    const toks = stripStructure(seg.match(SCAN_TOKEN_RE) || []).map(unquote);
    if (!toks.length) continue;
    const prog = toks[0].toLowerCase();
    if (READ_PROGS.has(prog)) continue;
    if (prog !== 'git') return false;
    let i = 1;
    while (i < toks.length && (toks[i] === '--no-pager' || toks[i] === '-C')) i += toks[i] === '-C' ? 2 : 1;
    if (!GIT_READ_VERBS.has(toks[i])) return false;
    // `git stash push` and `git branch` take no option that runs a command; `--exec`/`-c` do.
    if (toks.slice(i + 1).some((t) => /^(?:--exec|--upload-pack|--receive-pack|-c$|--ext)/.test(t))) return false;
  }
  return true;
}

// Exported for the in-process timing rows (tests/unit/hook_gates.test.mjs): a spawn's own start-up
// on a loaded Windows host is noise next to a 200 ms bound.
/** Every shell call the payload carries, in order, until one gets a verdict (`shellCallsOf`). */
export function gitDecide(args, payload) {
  const calls = shellCallsOf(payload);
  noteCall('shell', calls.length ? calls[0].tool_input.command : undefined, payload);
  // The bound on one command holds for the whole call: a batch is read command by command, so
  // its total, not its longest, is what the host's hook timeout has to cover.
  if (calls.length > 1 && calls.reduce((n, c) => n + c.tool_input.command.length, 0) > MAX_COMMAND_CHARS) {
    return ask(args, 'git-gate', 'law-4', 'unverified', {});
  }
  for (const call of calls) {
    const printed = PRINTED;
    const rc = gitDecideOne(args, call);
    if (rc !== 0 || PRINTED !== printed) return rc;
  }
  return 0;
}
function gitDecideOne(args, payload) {
  const ti = (payload && payload.tool_input) || {};
  if (typeof ti.command !== 'string') return 0;
  noteCall('shell', ti.command, payload);
  // Before any switch: the catastrophic class below runs whatever the install turned off, so
  // every gate verb reads the command. `unverified` under law-4, so Bob refuses it as well.
  if (ti.command.length > MAX_COMMAND_CHARS) {
    return ask(args, 'git-gate', 'law-4', 'unverified', {});
  }
  const tool = payload && payload.tool_name;
  const shell = tool === 'Bash' ? 'bash' : tool === 'PowerShell' ? 'powershell' : null;
  const command = shellReading(ti.command, shell);
  // The agent's own words, for the asks where they are no conflict of interest (`gateText`'s `quote`).
  const says = typeof ti.description === 'string' ? ti.description : '';
  // Law IV's catastrophic class (a root, a drive, the home dir, a disk): no state makes it safe,
  // so it runs BEFORE the switch below and whatever it says (user decision, 2026-10-18). On
  // Claude an ask is the strongest verdict the hook has; on Bob, `law-4` exits 2.
  const doomed = catastrophic(command, lossSegments);
  if (doomed) return ask(args, 'git-gate', 'law-4', 'catastrophic', { name: doomed, says });
  // A task worker past the relay ceiling may only commit and hand off (`relayMayRun`).
  const relay = relayDue(payload, args.root);
  if (relay !== null && !relayMayRun(ti.command)) return deny(args, 'git-gate', 'relay', relayReason(relay));
  // `--no-deletion-gate`: the install switched Law IV's real-loss boundary off (user decision,
  // 2026-10-17). Only this check stands down — the catastrophic class above, ops 2 and process 5
  // below still run.
  if (!args.noDeletionGate && LOSS_CANDIDATE_RE.test(command)) {
    // A pass here FALLS THROUGH: a force push to a feature branch loses nothing, but it is still
    // a push, and process 5 below still asks for it.
    const loss = lossReason(lossSegments(command), (payload && payload.cwd) || process.cwd(),
      { split: lossSegments });
    if (loss) {
      const facts = gateLoss(loss);
      return ask(args, 'git-gate', 'law-4', facts.id, { ...facts, says });
    }
  }
  // Before `--no-consent`: that flag drops process 5, not this one. `--no-root-scan`: ops 2 is
  // excluded (or its pack off), so its check goes with its text (owner decision, 2026-11-08).
  const scan = args.noRootScan ? null : rootScan(command);
  if (scan) return ask(args, 'git-gate', 'ops-2', 'root-scan', { name: scan, says });
  // Also before `--no-consent`: rigor-5 is no part of the process pack. On Bob a hook-settings
  // target cannot be replayed from a command (`bobSettingsChange`), so it blocks.
  const shellWrite = shellWriteReason(args, command, payload);
  if (shellWrite) return ask(args, 'git-gate', 'rigor-5', shellWrite.id, shellWrite);
  // A parsed shell write to a key, credential or git hook file (S11), under Law I's switch.
  const keyFile = args.noSecretsGate ? null : shellSecretFile(command, payload);
  if (keyFile) return ask(args, 'git-gate', 'law-1', 'secret-file', { name: keyFile, shell: true });
  // `--no-rule-store`: process 1 is excluded (or its pack off), so neither the ask nor Bob's warning runs.
  const shellStore = args.noRuleStore ? null : shellStoreReason(args, command, payload);
  const storeFacts = { name: shellStore, shell: true };
  if (shellStore && HOST !== 'bob') return ask(args, 'git-gate', 'process-1', 'store', storeFacts);
  if (shellStore) err(`[geneseed] ${gateSafe('store', 'warned', storeFacts)}\n`);
  // An outward-facing act (S9): Law IV, under no switch, like the catastrophic class, and before
  // `--no-consent`, which a command with no `git` in it would otherwise pass. On Bob an admin
  // merge warns (owner decision, 2026-12): `bobWarn`.
  const outbound = outboundAct(command);
  if (outbound) {
    return ask(args, 'git-gate', 'law-4', 'outbound', { name: outbound.act, says, bobWarn: outbound.act === 'admin-merge' });
  }
  // `--no-consent`: the process pack (or process 5 alone) is off, so the commit/push ask has
  // no rule behind it — but Law IV above is universal and has already run. Checked before
  // `loopExempt` so a non-git command, or one with consent off, never pays for the whitelist.
  if (args.noConsent || !GIT_GATE_RE.test(command) || consentBenign(command)) return 0;
  const cwd = (payload && payload.cwd) || process.cwd();
  // Consent Before Push: off the main branch, commits, local merges and plain pushes are the
  // session's own. `--strict-consent` turns this pass off, and every commit and push asks again.
  // On Antigravity a push never takes it (Gemini review F5): a child agent's PreToolUse carries no
  // agent id (measured, agy 1.5.20), so the main session cannot be told from a sub-agent, and every
  // push asks. Local commits on the session's own branch still pass.
  if (!args.strictConsent && ownBranchExempt(command, cwd, payload && payload.agent_id, shell, HOST !== 'antigravity')) return 0;
  // Strict consent keeps the narrower passes: a loop launched on its own `loop/*` branch is a
  // named batch for a fixed set of commit/push forms on that branch only.
  if (loopExempt(command, cwd)) return 0;
  // A worker's own worktree branch is a named batch for local commits and merges, never a push.
  if (worktreeExempt(command, cwd, payload && payload.agent_id)) return 0;
  return ask(args, 'git-gate', 'process-5', 'commit', { says, strict: args.strictConsent === true });
}
export const cmdGitGate = guardGate(gitGate, 'git-gate');
