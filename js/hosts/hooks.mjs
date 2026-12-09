/**
 * Five of the six HOOK verbs — `context`, `git-gate`, `rule-gate`, `tool-gate`, `learn` — in Node.
 * The sixth, `activity`, decides nothing and lives in `./hooks-prims.mjs`; the activity writer
 * every verb feeds after it decides is `./activity.mjs`, called from `bin/geneseed-hook.mjs`.
 *
 * These are the commands the emitted `settings.json` actually invokes on a user's machine,
 * every session: a SessionStart injector, two PreToolUse gates (and `tool-gate`, the two
 * fused for a host that runs ONE command per event), and a Stop/SubagentStop/PreCompact
 * distiller.
 *
 * FOUR HOSTS, THREE DIALECTS. `--host` names the host that will read the verdict. Claude Code
 * (the default) reads `hookSpecificOutput.permissionDecision: "ask"` and shows the user a
 * prompt; the one `"deny"` (the ownership first-write gate, `./ownership-gate.mjs`) carries
 * its reason to the MODEL instead. `--host bob` is Bob's own protocol: PreToolUse ignores stdout and refuses only on
 * EXIT CODE 2, so the rules in `BLOCK_RULES` (below) exit 2 with the reason on stderr,
 * as does the ownership gate (through `deny`, with a one-time tail in place of `BOB_FINAL`),
 * and the rest is a stderr line with exit 0; SessionStart context is plain stdout, as on
 * Claude. `--host openclaude` speaks Claude's dialect verbatim (OpenClaude is a Claude Code
 * fork); the flag only picks which root file counts as native for `context`'s discovery.
 * `--host antigravity` (Google Antigravity, `agy`) sends its own payload, lifted at `readPayload`
 * (`./antigravity-payload.mjs`, which the entry loads on that host alone), and reads
 * `{"decision": "force_ask"|"deny", "reason"}` on stdout (`agDecision`): every ask is a
 * `force_ask`, never a plain `ask`, which `agy -p` let through.
 *
 * Since P5b, `--host` is also what the emitted hooks themselves name: `bin/build-driver.mjs`
 * bakes `<node> <checkout>/bin/geneseed-hook.mjs` into the machine-wide shim, so an install
 * this driver emits has no Python in its hook path at all — which is what let the interpreter
 * discovery and its exit-4 refusal be deleted rather than merely bypassed.
 *
 * This module loads none of the generator behind `build`, and that is deliberate rather
 * than incidental: it takes the marker filenames it needs as literals to stay
 * dependency-free, and
 * `bin/build-driver.mjs` could not be imported anyway, since its last statement runs the
 * generator. What that does NOT license is a second copy of a shared resolver under a
 * different name — see `./hooks-prims.mjs`, where P5d found one that had silently diverged
 * from its twin.
 *
 * ONE MODULE PER VERB, BY FREQUENCY. THIS file is the gates — `git-gate`, `rule-gate`,
 * `tool-gate`, and the `ask`/ledger/`guardGate` machinery they share — because they run on
 * EVERY tool call. `context` (once per session) is `./hooks-context.mjs`, `learn` (on Stop) is
 * `./hooks-learn.mjs` — the one module here that spawns — and the memory store's file format
 * is `./memory-files.mjs`, which does not, so the CLI and the web console can read the store
 * without reaching `child_process`. `bin/geneseed-hook.mjs` imports the verb's module only
 * once it knows the verb, so a gate call parses no context or learn code at all.
 *
 * THE CONTRACT EVERY VERB HOLDS. Exit 0 on every path, and signal through stdout. A hook
 * that fails is a tool call that fails, so an unreadable payload, a missing file, a
 * malformed user config and a bypass all end the same way: quietly, with 0. The single
 * exception is `learn` run BY HAND, which returns the model CLI's own exit code so a script can
 * test it. On a hook call `learn` returns 0 like every other verb — exit 2 on Stop or PreCompact
 * would block the turn's end — and an auth or quota failure is diagnosable from its stderr.
 *
 * The gate is `tests/helpers/cli_golden.mjs` replaying `tests/helpers/matrix/cli.{posix,win32}.json`:
 * each verb run in a seeded sandbox, with ABSOLUTE assertions on stdout, stderr, the exit code
 * and every file left behind. Absolute rather than compared is what let it survive the deletion
 * of the implementation it was once compared against.
 */
import { readFileSync, readlinkSync, realpathSync, renameSync, statSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { printOut, printErr as err, withDiscardableStderr } from '../lib/fs.mjs';
import { normcase } from '../lib/paths.mjs';
import { machineDir } from '../lib/machine-dir.mjs';
import { markerLines } from '../lib/managed-block.mjs';
import { isDict, isTruthy, parseJson, readJsonc } from '../lib/json.mjs';
import {
  AGY_ALIAS_MARKERS, GATE_LEDGER, GATE_LEDGER_ROTATED, HOSTS, agyProjectJudges, carrierBlock, carrierName, globalHookStandingDown, hookProjectDir, isSharedCarrier,
  resolvePath, sovereignBypass, usageStandingDown,
} from './hosts.mjs';
import {
  currentBranch, gitCommonDirOf, gitRootOf, loopLaunched, mainWorktreeOf, protectedBranches,
} from '../core/gitref.mjs';
import { LOSS_CANDIDATE_RE, catastrophic, lossReason, stripStructure } from './loss.mjs';
import {
  readStdin, SECRET_RE, SECRET_FILES, DONE_LIST, diffBlocks, isTestPath, weakenedBy, editPairs,
  gateLoss, gateSafe, gateRecord, askDecision, decisionDoc, asciiJson, agDecision,
} from './hooks-prims.mjs';
import { recordUse } from './usage.mjs';
import { WRITE_NAME_RE, ownershipBlock } from './ownership-gate.mjs';
import { relayDue, relayReason } from './hooks-relay.mjs';
import { recordTouch } from './risk-touch.mjs';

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

// Past this many characters a command is not read at all: it asks. Every reader on the path
// (`shellReading`, the splitters, `catastrophic`) is at least linear, some worse, and a gate
// that has not finished when the host's hook timeout fires lets the call through unjudged. No
// real command line comes near it; a generated one that does is worth a human look.
const MAX_COMMAND_CHARS = 64 * 1024;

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

// `askDecision` lives in `./hooks-prims.mjs`, so the entry can ask when THIS module fails to load.
export { askDecision };

/**
 * The `permissionDecision: "deny"` twin of `askDecision`, same spelling. Claude Code shows an
 * ask's reason to the USER and a deny's reason to the MODEL (hooks reference, the
 * `permissionDecisionReason` row), so a gate whose reason is an instruction to the agent (the
 * ownership gate: "propose the setup") must deny, not ask.
 */
export function denyDecision(reason) { return decisionDoc('deny', reason); }

/**
 * A note to the MODEL that decides nothing: PreToolUse `additionalContext` with no
 * `permissionDecision` defers, and the host puts the text next to the tool result (hooks.md,
 * `additionalContext`; not seen live, no gate here runs a model turn).
 */
function contextNote(text) {
  return `{"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": ${asciiJson(text)}}}\n`;
}

/**
 * The host reading this process's verdict — `--host` on the emitted command, `claude` when
 * absent. Module state rather than a parameter because a hook process answers exactly one
 * call: set once at the gate's entry (`guardGate`), read where the output dialect is chosen.
 */
let HOST = 'claude';
const setHost = (args) => { HOST = (args && args.host) || 'claude'; };

/**
 * Every stdout write this process makes, counted. A hook process answers one call, and a call
 * can carry several shell commands (`shellCallsOf`): `gitDecide` judges them in turn and stops at
 * the first that printed a verdict, because the host reads exactly one.
 */
let PRINTED = 0;
const out = (s) => { PRINTED += 1; return printOut(s); };

/**
 * Bob's PreToolUse protocol: stdout is ignored and EXIT CODE 2 is the one refusal. The
 * single exception to "every gate exits 0" in this file, confined to `--host bob` — on
 * Claude Code a non-zero exit is a broken hook, on Bob it is the verdict.
 */
const BOB_DENY_EXIT = 2;

/**
 * Said after every Bob block. Exit 2 is final on Bob — no ask tier, and consent typed in the
 * chat never reaches the hook — so a reason that invites a confirmation sends the model looking
 * for a way round: live (2026-10-23) it retried with `-Confirm:$false`, then `git clean`, then
 * told the user to disable the Geneseed hook. This names the one real way out instead.
 */
const BOB_FINAL = ' Bob has no approval step for this gate: neither a confirmation in the chat '
  + 'nor a retry in another form lifts it. Leave it, or ask the user to do it themself, outside '
  + 'Bob. Never suggest disabling the Geneseed hook.';

/**
 * On Bob, which has no ask tier, which rules are worth a hard block. Laws I and IV: a
 * credential in a tracked file and a history-discarding git act are wrong in every context,
 * so refusing them costs nothing. rigor-5 (External Gate) joins them: a protected check the
 * agent can edit is not a check, so it is as unconditional as the two Laws — NOT "Laws I/IV
 * only". process-1 too (owner decision, 2026-11): with no prompt, a warning
 * let the agent write the user's rules on its own say. Memory is written freely (owner decision,
 * 2026-11-08), so a memory write reaches no rule here. Process 5 is the USER's call
 * as well, but a hard block would make Bob unable to commit at all, so it stays a warning the
 * host logs. ops-2 (Commands Must Return, the root-scan check) is a block too: a warning would let a
 * scan of every drive run for hours, and the agent loses nothing by re-targeting a directory.
 * `gate-error` is a warning too: a crashed gate that blocked every tool call would be
 * a lockout, not a safeguard, and there is no prompt through which the user could clear it.
 */
export const BLOCK_RULES = new Set(['law-1', 'law-4', 'rigor-5', 'ops-2', 'process-1']);

/**
 * THE GATE LEDGER — one JSON line per ask, nothing per defer.
 *
 * The gates are the only mechanical enforcement the harness has, and until this line
 * nothing recorded whether they ever fired: no way to tell whether Law I has caught a secret
 * this year, or whether the process 5 prompt is signal or noise. `status` counts these by
 * rule, and `geneseed gates` lists them. It records the RULE and the gate text id, never the
 * command or the content that tripped it — a ledger that stored the string Law I caught would
 * itself be a place a secret lands. The one field read off the call is `target`, and it says
 * only WHERE: a file gate's path, a shell gate's command HEAD (the program and its subcommand
 * and flag words, never an argument past them), masked with Law I's pattern and capped
 * (`gateRecord`, ./hooks-prims.mjs, which the OpenCode guard's ledger shares). That is what
 * answers "why was I asked at 14:02" without keeping what was written. And it records only
 * `asked`: the host never tells a hook how the user answered, so a `decided` column would be a
 * claim the hook cannot make. Written only on the ask path, which is the rare one; the defer
 * path — every other tool call — pays nothing. A ledger that cannot be written must never
 * change the decision, hence the swallow.
 *
 * ROTATED, never trimmed: past LEDGER_ROTATE_BYTES the live file becomes `gates.1.jsonl` (an
 * older one is replaced) and the record starts a new file. The read side (`js/inspect/gates.mjs`)
 * reads both, oldest first. Eviction lost history one line at a time and re-read the whole file
 * on every ask; a `statSync` is all the ask path pays now. 256 KiB at ~200-250 bytes a record is
 * ~1000-1300 records a file, so between one and two files' worth is kept: at least the 1000
 * lines the old cap held. Two asks rotating at the same instant can lose the older file to the
 * second rename; asks are rare enough that this race is accepted, not locked against.
 */
const LEDGER_ROTATE_BYTES = 256 * 1024;
/**
 * The call the gate is judging, for its record's `target` and `session`: set by `gitDecideOne`
 * (and `gitDecide`'s batch bound) and by `ruleDecide`, each time, so `toolGate` running both
 * halves records the half that asked. One process judges one call, so this is that call.
 */
let CALL = null;
function noteCall(kind, value, payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const base = p.workspace_cwd ?? p.cwd;
  CALL = { kind, value, ...(typeof p.session_id === 'string' ? { session: p.session_id } : {}),
    ...(typeof base === 'string' ? { base } : {}) };
}
// Exported for the done gate (`./hooks-done.mjs`) and the risk card, which record from Stop, not
// from `ask`. `extra` is `{ textId, session }` where the caller has them; never the payload call.
export function recordGate(root, verb, rule, extra = {}) { ledger(root, verb, rule, extra); }
function ledger(root, verb, rule, detail = {}) {
  // `doctor --probe` asks on purpose; its asks are not the user's. Read here, on the rare ask
  // path only: the variable silences the RECORD, never the decision.
  if (!root || process.env.GENESEED_GATE_PROBE) return;
  try {
    const file = path.join(root, GATE_LEDGER);
    try {
      if (statSync(file).size >= LEDGER_ROTATE_BYTES) renameSync(file, path.join(root, GATE_LEDGER_ROTATED));
    } catch { /* no ledger yet, or another ask rotated it first */ }
    appendFileSync(file, `${JSON.stringify(gateRecord({
      ts: new Date().toISOString(), verb, rule, cwd: process.cwd(), ...detail,
    }))}
`);
  } catch { /* see above: the ledger never decides */ }
}

/**
 * Ask, and record that we asked. Every ask site goes through here so none can skip the
 * ledger. On `--host bob` the ask becomes a block or a warning (see `BLOCK_RULES`); the
 * ledger records the block, never the warning — a warning asked nothing of anyone. `id` and
 * `facts` are `gateText`'s, and the words are built here, last, through `gateSafe`: this runs
 * from `guardGate`'s catch, where a throw is a bad exit, and Claude lets that call through. The
 * host and the rule pick the mode. `facts.bobWhy` says why Bob refused a settings write;
 * `facts.bobWarn` makes a blocking rule's ask a warning on Bob (an admin merge, S9).
 */
function ask(args, verb, rule, id, facts) {
  if (HOST === 'bob') {
    if (!BLOCK_RULES.has(rule) || (facts && facts.bobWarn === true)) {
      // No ask tier; a stderr line is the nudge, and the call goes through.
      err(`[geneseed] ${gateSafe(id, 'warned', facts)}\n`);
      return 0;
    }
    ledger(args && args.root, verb, rule, { textId: id, ...CALL });
    const why = facts && facts.bobWhy ? ` On Bob this write is refused because ${facts.bobWhy}.` : '';
    // stdout is not read on Bob's PreToolUse; the reason goes where Bob's hook log looks.
    err(`[geneseed] BLOCKED: ${gateSafe(id, 'refused', facts)}${why}${BOB_FINAL}\n`);
    return BOB_DENY_EXIT;
  }
  ledger(args && args.root, verb, rule, { textId: id, ...CALL });
  const text = gateSafe(id, 'ask', HOST === 'antigravity' ? agyUnechoed(facts) : facts);
  out(HOST === 'antigravity' ? agDecision('force_ask', text) : askDecision(text));
  return 0;
}

/**
 * Sealed Secrets on Antigravity (review round 4, ruling R4): no reason repeats a credential. A name
 * or a quote the words would carry is tested RAW, before `gateName` shortens it (a shortened key no
 * longer matches `SECRET_RE`, yet shows most of it), and one that matches is replaced: by the
 * tool's name where the caller gave it (`tool`), else a fixed phrase. `agDecision` masks whatever
 * still matches after this, so a reason built anywhere else is covered too.
 */
function agyUnechoed(facts) {
  if (!facts) return facts;
  const leaks = (v) => { try { return v !== undefined && v !== null && SECRET_RE.test(String(v)); } catch { return true; } };
  const out = { ...facts };
  if (leaks(out.name)) out.name = typeof out.tool === 'string' && !leaks(out.tool) ? out.tool : 'this tool call';
  if (leaks(out.says)) delete out.says;
  return out;
}

/**
 * Said after Bob's ownership block, in place of `BOB_FINAL`: this block is NOT final. The
 * marker was written before the refusal, so the same write passes once the developer answered.
 */
const BOB_ONCE = ' On Bob this block is one-time, not final: the same write passes once the '
  + 'developer has answered.';

/**
 * Refuse, and record it, for a gate whose reason the AGENT must read (`denyDecision`), not a
 * prompt for the user. Not `ask`: the ownership rule is not in `BLOCK_RULES`, so on Bob `ask`
 * would warn and let the call through. Bob: exit 2 with `BOB_ONCE`, never `BOB_FINAL`.
 */
function deny(args, verb, rule, reason) {
  ledger(args && args.root, verb, rule, { ...CALL });
  if (HOST === 'bob') {
    err(`[geneseed] BLOCKED: ${reason}${BOB_ONCE}\n`);
    return BOB_DENY_EXIT;
  }
  out(HOST === 'antigravity' ? agDecision('deny', reason) : denyDecision(reason));
  return 0;
}

/**
 * FAIL CLOSED. Wraps a gate verb so that any throw — a payload that is not JSON, a path
 * primitive refusing a form, a bug — becomes an `ask` carrying the error, never a silent
 * allow. The host reads exit 0 + empty stdout as "the gate deferred", which is exactly what a
 * crashed gate would otherwise look like. A well-formed ABSENCE (empty stdin, `{}`, a null
 * `tool_input`) is still a defer: there is nothing to evaluate, and asking on every
 * hand-run invocation would teach the user to allow-list the gate.
 */
export function guardGate(fn, verb = 'gate') {
  return (args) => {
    setHost(args);
    try {
      return fn(args);
    } catch (e) {
      // A thrown value can be anything, and this catch has nothing behind it: reading it must not throw.
      let name = e;
      try { name = e.message || e; } catch { /* `gateSafe` meets `e` as it is */ }
      return ask(args, verb, 'gate-error', 'gate-error', { name });
    }
  };
}

/**
 * The hook payload on stdin, or null for a well-formed absence. Not-JSON THROWS. On Antigravity
 * the payload is lifted into Claude's shape HERE (`LIFT`), the one place every gate verb reads it,
 * so no gate below learns the host exists; a PreToolUse whose `toolCall` cannot be read throws too.
 */
function readPayload() {
  const raw = readStdin();
  if (!raw.trim()) return null;
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error('the hook payload on stdin is not JSON');
  }
  if (!payload || typeof payload !== 'object') return null;
  if (HOST !== 'antigravity') return payload;
  // Fail closed: an entry that forgot to load the reader must not judge the raw shape, in which
  // no gate below finds a tool call and every call would defer.
  if (!LIFT) throw new Error('the Antigravity payload reader is not loaded');
  const lifted = LIFT(payload, process.platform, RULE_PATH_KEYS);
  // Every Antigravity gate runs on PreToolUse alone, so a non-empty payload that names no tool
  // call is a shape this reader does not know, whatever its event name says: ask, never defer.
  if (lifted && typeof lifted === 'object' && lifted.tool_name === undefined && Object.keys(payload).length) {
    throw new Error('the Antigravity payload names no tool call');
  }
  return lifted;
}

/**
 * Antigravity's payload reader (`fromAntigravity`, ./antigravity-payload.mjs), handed in by
 * `bin/geneseed-hook.mjs` on `--host antigravity` only, so no other host's tool call parses it.
 */
let LIFT = null;
export function liftAntigravityWith(fn) { LIFT = typeof fn === 'function' ? fn : null; }

/**
 * The folder the session works in, for the exclusion list and the project-install stand-down.
 * An Antigravity hook runs with its cwd in the folder of `hooks.json` (`~/.gemini/config` for a
 * global install; measured: the spike's recorder logged `process.cwd()` = `<ws>\.agents` for every
 * event of a project install, agy 1.5.20), so there the payload's absolute workspace names it: `workspace_cwd`, the cwd
 * the HOST sent, never the `Cwd` a shell call asked for (`fromAntigravity` lifts that one into
 * `cwd`), or the agent could stand every gate down by running its command from an excluded
 * folder. Every other host runs its hooks in the project and keeps the process cwd, as before.
 */
function sessionDir(payload) {
  const cwd = payload && (payload.workspace_cwd ?? payload.cwd);
  return HOST === 'antigravity' && typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : process.cwd();
}

/**
 * The sovereign-repo bypass, at the point each gate can make it. Off Antigravity it runs before
 * stdin is read, as it always has (an excluded repo pays no parse, and garbage there defers). On
 * Antigravity the workspace is only known from the payload, so the payload is read first: garbage
 * stdin then asks wherever it comes from, which is the safe side.
 * @returns {object | null | false} the payload, or false when the gate stands down
 */
function payloadUnlessBypassed(args, lift = (p) => p) {
  if (HOST !== 'antigravity') return sovereignBypass(args.root) ? false : lift(readPayload());
  const payload = lift(readPayload());
  return sovereignBypass(args.root, sessionDir(payload)) ? false : payload;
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

// ======================================================================================
// root scan — Doctrine ops 2 (Commands Must Return)'s tool-boundary backstop
// ======================================================================================

// On 2026-10-10 a subagent ran `find / -iname "write.ts" … | head -5` in Git Bash, where `/`
// mounts every drive (/c, /d) and a network share: 3.5 h at 100 % CPU, and the Bash timeout
// did not stop the orphaned child. `| head` stops nothing — find still visits every directory.
// Ported from Ritus/guards/root_scan.py (its 9 refuse / 8 pass self-check is in
// tests/unit/hook_gates.test.mjs), with one tightening: the reference's recursion regex,
// `-[a-z]*r[a-z]*` under `/i`, read PowerShell's `-Force`/`-Filter`/`-ErrorAction` as a
// recursion flag, which on Bob and OpenCode is a hard block, not a prompt. So grep takes a short
// flag cluster carrying `r`/`R` (or `--recursive`), ls/dir an uppercase `R` (their `-r` is
// reverse), and PowerShell's `-Recurse` or one of its prefix abbreviations. Lives HERE, inside `gitDecide`, rather than in a verb of
// its own: every `command` payload on every host already routes through this function, and a
// new verb on an older machine-wide shim would exit 1 — which `onFailure: "block"` turns into
// every Bash call refused. Runs whether or not the ops pack is built in, like rule-gate's
// process-1: how a command is run is never wrong to bound. Twin: adapters/opencode/plugins/
// geneseed-guard.js `rootScan` — keep in step (tests/plugins/guard.test.mjs diffs the constants).
const SCAN_ALWAYS = new Set(['find', 'du', 'tree', 'rg', 'fd', 'where.exe']);
const SCAN_GREP_R = new Set(['grep', 'egrep']);
const SCAN_LS_R = new Set(['ls', 'dir']);
const SCAN_PS_R = new Set(['get-childitem', 'gci']);
// `-r` recurses for grep only: for `ls` it is REVERSE (`ls -ltr /` lists one directory), so
// ls/dir need an UPPERCASE `R` in the cluster, `--recursive`, or (as PowerShell aliases) `-Recurse`.
const GREP_RECURSE_RE = /^(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)$/;
const LS_RECURSE_RE = /^(?:-[a-zA-Z]*R[a-zA-Z]*|--recursive)$/;
const PS_RECURSE_RE = /^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?$/i;
// A trailing `*` is still the root: the shell expands `du -sh /*` to every drive just the same.
const FS_ROOT_RE = /^(?:\/|\/[a-z]\/?|\/mnt\/[a-z]\/?|[a-z]:[\\/]?)\*?$/i;
// The cheap prefilter: a command that names no scanner pays this one test and nothing else.
const SCAN_WORD_RE = /\b(?:find|du|tree|rg|fd|where\.exe|grep|egrep|ls|dir|get-childitem|gci)\b/i;
// Non-POSIX tokens, like the reference's `shlex.split(posix=False)`: a quoted run stays inside
// its word and a backslash is NEVER an escape — a POSIX lexer would eat the one in `C:\ -Recurse`
// and leave the root unseen.
const SCAN_TOKEN_RE = /(?:[^\s"']+|"[^"]*"?|'[^']*'?)+/g;
const SCAN_WRAPPERS = new Set(['sudo', 'command', '\\builtin', 'time', 'nice']);
// One left-to-right pass: a comment (`#` starting a word, to the end of the line — an apostrophe
// in it is no quote), a quoted run (kept whole, so its `;`/`|` is data), a separator (a lone `&`
// backgrounds a command and runs the next, but `2>&1`, `<&3`, `&>` and `|&` are not one), or a
// heredoc opener (`<<TAG`, `<<-TAG`, `<< 'TAG'`, `<<"TAG"` — never the here-string `<<<`).
// Every alternative consumes at least one character, and none can backtrack past its start.
const SCAN_SPLIT_RE = /(?<![^\s;|&(])#[^\n]*|"[^"]*"?|'[^']*'?|\|\||&&|[|;\n]|(?<![&<>|])&(?![&>])|(?<!<)<<(?!<)(-?)[ \t]*(["']?)([A-Za-z_]\w*)\2/g;

/**
 * The command cut at `|`/`;`/`&`/`&&`/`||`/newline OUTSIDE quotes, with every heredoc body (the
 * lines after `<<TAG` up to the `TAG` line; `<<-` lets it be tab-indented) dropped: both are data.
 * Without this, `git commit -F - <<'EOF'` — the mandated multi-line commit form — or a quoted
 * `-m "fix; find / loop"` whose text merely names a root scan reads as one, which on Bob and
 * OpenCode is a hard block of the commit. An unterminated heredoc runs to the end, as in bash.
 * Backslash is no escape here either, like `SCAN_TOKEN_RE` (`"C:\"` must close).
 */
function scanSegments(command) {
  const segs = [];
  const tags = [];
  const re = new RegExp(SCAN_SPLIT_RE);
  let start = 0;
  let m;
  while ((m = re.exec(command))) {
    if (m[3]) { tags.push([m[1], m[3]]); continue; }
    if (m[0][0] === '"' || m[0][0] === "'") continue;
    segs.push(command.slice(start, m.index));
    start = re.lastIndex;
    // A comment is cut OUT of its segment (its text is prose, `# scanning / for refs`); the
    // newline after it, if any, is the next separator.
    if (m[0][0] === '#') continue;
    // A pending heredoc's body starts on the line after its opener; each line is read once.
    while (m[0] === '\n' && tags.length) {
      const end = command.indexOf('\n', start);
      const line = command.slice(start, end < 0 ? command.length : end).replace(/\r$/, '');
      start = end < 0 ? command.length : end + 1;
      if ((tags[0][0] ? line.replace(/^\t+/, '') : line) === tags[0][1]) tags.shift();
      if (end < 0) break;
    }
    re.lastIndex = start;
  }
  segs.push(command.slice(start));
  return segs;
}

/**
 * The first segment (see `scanSegments`) that recursively scans a whole filesystem root, or
 * null. A segment whose PROGRAM is ssh is exempt — its remote command is ssh's argument, and a
 * remote root scan is the remote's business — but only that segment: `ssh h true; find /` still
 * refuses, and so does a `find /` whose comment merely mentions ssh (the reference exempted any
 * command containing "ssh"). Any path deeper than a root passes.
 */
export function rootScan(command) {
  if (!SCAN_WORD_RE.test(command)) return null;
  for (const seg of scanSegments(command)) {
    // Tokens keep their quotes until the root test, so a quoted `"a:"` can be told from a bare `C:`.
    // `(find / …)`, `then find / …`: the grammar around the command is not its program.
    let toks = stripStructure(seg.match(SCAN_TOKEN_RE) || []).filter((t) => !/^\w+=/.test(t));
    while (toks.length && SCAN_WRAPPERS.has(unquote(toks[0]))) toks = toks.slice(1);
    if (!toks.length) continue;
    // The program word without its path (either slash) or an `.exe` suffix: `C:\tools\rg.exe`.
    const word = unquote(toks[0]).split(/[\\/]/).pop().toLowerCase();
    const prog = SCAN_ALWAYS.has(word) ? word : word.replace(/\.exe$/, '');
    const always = SCAN_ALWAYS.has(prog);
    const grep = SCAN_GREP_R.has(prog);
    const ls = SCAN_LS_R.has(prog);
    const ps = SCAN_PS_R.has(prog);
    if (!always && !grep && !ls && !ps) continue; // ssh is none of these, so its segment passes
    // `-Path=x` and PowerShell's colon binding `-Path:C:\` read as the path itself.
    const argv = toks.slice(1).map((t) => {
      const m = /^-path[=:](.+)$/i.exec(t);
      return m ? m[1] : t;
    });
    // For ls/dir a PowerShell `-Recurse` abbreviation counts from `-re` up: a bare `-r` there is the
    // POSIX reverse flag (`ls -r /`, `dir -r C:\`). gci/Get-ChildItem keep the full abbreviation set.
    if (!always && !argv.some((a) => (grep && GREP_RECURSE_RE.test(a))
      || (ls && (LS_RECURSE_RE.test(a) || (a.length >= 3 && PS_RECURSE_RE.test(a))))
      || (ps && PS_RECURSE_RE.test(a)))) continue;
    if (argv.some(rootArg)) return seg.trim();
  }
  return null;
}
const unquote = (t) => t.replace(/^["']+|["']+$/g, '');
// The segments `lossReason` reads: raw tokens, quotes still on — also how it cuts a `$(…)` body.
const lossSegments = (s) => scanSegments(s).map((seg) => seg.match(SCAN_TOKEN_RE) || []);
// A QUOTED token is data — a grep pattern (`grep -rn "/" src`), a path named in a search
// (`rg "/mnt/c" README.md`) — never a root target; only an unquoted root is one.
const rootArg = (t) => !/^["']/.test(t) && FS_ROOT_RE.test(t);

// ---- shell-write twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js carries everything down
// to the END marker verbatim, with `export ` dropped (tests/plugins/guard.test.mjs diffs the two).

// The cheap prefilter, a superset of what the parse acts on: a `>`, or one of the programs as a word.
const SHELL_WRITE_RE = />|(?:^|[\s;&|("'`\\/])(?:tee|sed|cp|mv|rm|add-content|set-content|out-file|clear-content|remove-item|copy-item|move-item|new-item|rename-item|ac|sc|del|copy|move|ni|ren)(?:\.exe)?(?=[\s;&|)"'`]|$)/im;
// One pass over a segment: a quoted run (kept: its `>` is data), or a redirection with its optional
// fd, operator, `&` (a dup such as `2>&1`, which writes no file) and target word. `<` forms match
// too, so that their words never read as operands. A backslash is no escape here, as in
// `SCAN_SPLIT_RE`: `echo "say \"hi > f\""` closes its quote early, reads a target, and asks (on Bob, blocks).
const REDIRECT_RE = /"[^"]*"?|'[^']*'?|(?:(?<!\S)\d+|&)?(<<?<?-?|>>?)[ \t]*(&?)((?:[^\s"';|&<>()]|"[^"]*"?|'[^']*'?)*)/g;
const SHELL_CD = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl']);
// What says the shell is PowerShell when the caller cannot: a `Verb-Noun` word outside any here-string.
const PS_CUE_RE = /(?:^|[\s;|&(])(?:add|clear|copy|export|foreach|get|import|invoke|move|new|out|remove|rename|select|set|start|stop|test|where|write)-[a-z]+/i;
// The home a shell expands, spelled for `writePath` as `~/…`, the one form that keeps the two readings.
const HOME_WORD_RE = /^(?:~|\$\{?(?:env:)?(?:home|userprofile)\}?)(?=[\\/]|$)/i;
// PowerShell's writers, each as the POSIX form that writes the same paths. `ren` is `mv` with a sibling.
const PS_WRITERS = new Map(Object.entries({
  'add-content': 'rm', ac: 'rm', 'set-content': 'rm', sc: 'rm', 'out-file': 'rm', 'clear-content': 'rm', 'remove-item': 'rm',
  del: 'rm', 'new-item': 'rm', ni: 'rm', 'copy-item': 'cp', copy: 'cp', 'move-item': 'mv', move: 'mv', 'rename-item': 'ren', ren: 'ren',
}));
// `rm`, `cp` and `mv` are aliases too, but only a parameter spelled out in full tells them from the
// POSIX programs: `-lp` and `-pat` are also POSIX flag clusters.
const PS_NAMED_RE = /^-(?:path|literalpath|destination)(?::|$)/i;
const PS_PATH_RE = /^-(?:path|literalpath|lp|pspath|filepath)$/i;
const PS_SWITCH_RE = /^-(?:force|recurse|append|nonewline|noclobber|whatif|confirm|passthru|verbose|debug|container)$/i;
const PS_VALUE_RE = /^-(?:value|encoding|itemtype|type|filter|include|exclude|inputobject|stream|width|target|erroraction|ea)$/i;
// `(…)`, `$(…)`, `@(…)`, `{…}`, `@{…}`: an argument whose words cannot be counted. `${x}` is a variable.
const PS_OPAQUE_RE = /^(?:[$@]?\(|@?\{)/;

/**
 * `s` with each here-string body cut. The body is data, as a heredoc's is: without this, an apostrophe
 * in a PowerShell commit message unpairs the quotes, and a line that opens with `Move` reads as a
 * command. One pass: a quote kind with no closer is searched for once, so many openers stay linear.
 */
function hereStringsCut(s) {
  const re = /@(["'])\r?\n/g;
  const dead = new Set();
  let out = ''; let at = 0; let m;
  while ((m = re.exec(s))) {
    if (dead.has(m[1])) continue;
    const end = s.indexOf(`\n${m[1]}@`, re.lastIndex - 1);
    if (end < 0) { dead.add(m[1]); continue; }
    out += `${s.slice(at, m.index)}''`;
    at = end + 3;
    re.lastIndex = at;
  }
  return out + s.slice(at);
}

/** `t` without its quotes, a home spelled `~/…`. Single quotes expand nothing, so `$` stays and hides the path. */
function shellWord(t) {
  const w = t.replace(/["']/g, '');
  return t[0] !== "'" && HOME_WORD_RE.test(w) ? `~${w.replace(HOME_WORD_RE, '').replace(/\\/g, '/')}` : w;
}

/** `t` as an absolute path from `dir`, `~/…` as it stands, or null for what the shell rewrites. */
function writePath(dir, t) {
  if (/[$`*?{}\0]/.test(t) || /^~[^\\/]/.test(t) || /^(?:\/dev\/|nul$)/i.test(t)) return null;
  if (t[0] === '~') return t;
  // A Git Bash `/c/…` path, as `resolveIn` reads it.
  const q = process.platform === 'win32' ? t.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:') : t;
  if (path.isAbsolute(q)) return path.resolve(q);
  if (dir && dir[0] === '~') return `${dir}/${q}`;
  return dir ? path.resolve(dir, q) : null;
}

/**
 * The operands of a PowerShell writer, in the order the POSIX branches read them, `/`-separated (a
 * cmdlet takes `\` on every platform). Only the first positional is a path, and for `cp`, `mv` and
 * `ren` the next is the destination: the next one of `Add-Content a b` is its value and of
 * `Remove-Item a b` its filter. Named paths are read wherever they stand; a parameter this does
 * not know, or a `(…)` or `{…}` argument, ends the positionals, because its words cannot be counted.
 */
function psOperands(toks, form) {
  const paths = []; const dest = []; const pos = [];
  let name = ''; let open = true;
  const list = (t) => (t.match(/"[^"]*"?|'[^']*'?|[^,"']+/g) || []).map(shellWord).filter(Boolean);
  for (let i = 0; i < toks.length; i += 1) {
    // An array argument spans tokens: `a, b`.
    const value = (t) => { let v = t; while (v.endsWith(',') && i + 1 < toks.length) { i += 1; v += toks[i]; } return v; };
    const m = /^(-[a-z]+)(?::(.+))?$/is.exec(toks[i]);
    if (!m) {
      const t = value(toks[i]);
      if (PS_OPAQUE_RE.test(t)) open = false;
      else if (open && !/^\/[a-z]$/i.test(t)) pos.push(t); // `/y`: `copy` and `del` are cmd.exe's too
    } else if (!PS_SWITCH_RE.test(m[1])) {
      const into = PS_PATH_RE.test(m[1]) ? paths : /^-destination$/i.test(m[1]) ? dest : null;
      const naming = /^-(?:new)?name$/i.test(m[1]);
      if (!into && !naming && !PS_VALUE_RE.test(m[1])) { open = false; continue; }
      if (m[2] === undefined) i += 1;
      const t = value(m[2] ?? toks[i] ?? '');
      if (PS_OPAQUE_RE.test(t)) open = false;
      else if (into) into.push(...list(t));
      else if (naming) name = shellWord(t);
    }
  }
  if (!paths.length && pos.length) paths.push(...list(pos.shift()));
  if (form === 'rm') return name ? (paths.length ? paths : ['.']).map((p) => `${p}/${name}`) : paths;
  if (form === 'ren') {
    const to = name || shellWord(pos[0] ?? '');
    return to && paths.length ? [paths[0], paths[0].replace(/[^\\/]*$/, '') + to] : paths;
  }
  return [...paths, ...(dest.length ? dest : list(pos[0] ?? '')).slice(0, 1)];
}

/** The files `sed` edits in place: none without `-i`; else its operands, past the script if inline. */
function sedFiles(args) {
  const ops = [];
  let inPlace = false; let script = false; let flags = true;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (flags && a === '--') flags = false;
    else if (flags && /^--in-place(?:=|$)/.test(a)) inPlace = true;
    else if (flags && (a === '--expression' || a === '--file')) { script = true; i += 1; }
    else if (flags && /^--(?:expression|file)=/.test(a)) script = true;
    else if (flags && /^-[a-zA-Z]*i/.test(a)) inPlace = true;
    else if (flags && /^-[a-zA-Z]*[ef]$/.test(a)) { script = true; i += 1; }
    else if (!flags || !a.startsWith('-') || a === '-') { if (a) ops.push(a); }
  }
  return inPlace ? ops.slice(script ? 0 : 1) : [];
}

/**
 * The files `command` would write, as absolute paths: redirect targets (`>`, `>>`, `&>`), `tee`
 * and `rm` operands, `sed -i` files, the destination of `cp` and `mv`, and the sources of `mv`, which
 * it removes. A destination may be a folder, so `cp a tests/` also names `tests/a`. PowerShell's
 * writers read the same way (`PS_WRITERS`, `psOperands`), case-insensitively, and a pipe into one needs
 * nothing more: `| Out-File x` is a segment of its own. Read like `rootScan`: quotes, comments and
 * heredoc bodies are data. So is a here-string body, but only in PowerShell, which `ps` says when the
 * caller knows the tool and `PS_CUE_RE` otherwise: to bash the opener is a plain quote, so a closed
 * "here-string" can wrap a real `rm` (the row in tests/unit/hook_gates.test.mjs). With no cue, a
 * PowerShell here-string reads as bash would read it. A home variable is read as `~`. A `cd` is followed; one it cannot read leaves later relative paths unseen.
 * What it cannot read, it leaves out: this reader fails OPEN.
 *
 * shortcut: KNOWN UNSEEN FORMS, all of them still a write. An interpreter (inline code,
 * `bash -c`, `pwsh -c`, `powershell -Command`, `eval`, `xargs`), a script or `npm run`, a `$(…)` or
 * subshell trick, `>|`, a path with any other variable, a glob or a brace in it, a wrapper with flags
 * (`sudo -u x`) or outside `SCAN_WRAPPERS` (`env rm`, `nohup rm`, `timeout 5 rm`, `exec rm`), `echo x >&
 * file` (read as a dup), a `popd` (not followed, so relative paths after a `pushd`/`popd` pair resolve
 * from the wrong folder), `cp -t`, any other writer (`dd`, `ln`, `install`, `git mv`, `git checkout`,
 * `Tee-Object`, `[IO.File]::WriteAllText`, an alias outside `PS_WRITERS` such as `ri`), a cmdlet behind
 * a PowerShell assignment, `if` or script block (`$null = New-Item x`, `% { Remove-Item x }`), one
 * continued over lines with a backtick, a parameter abbreviated or unknown before a positional path (so
 * `Set-Content -Enc utf8 x`), a comma list after a POSIX-read `rm`, `cp` or `mv`, and a folder removed
 * above a listed file (`rm -r tests` when only `tests/a.test.js` is listed). CI running the checks is
 * the boundary that holds against those.
 */
export function shellWriteTargets(command, cwd, ps = false) {
  if (!SHELL_WRITE_RE.test(command)) return [];
  const found = new Set();
  let dir = cwd;
  const add = (t) => { const p = writePath(dir, t); if (p) found.add(p); };
  const bare = (t) => t.replace(/["']/g, '');
  const cut = hereStringsCut(command);
  for (const seg of scanSegments(ps || PS_CUE_RE.test(cut) ? cut : command)) {
    const outs = [];
    const body = seg.replace(REDIRECT_RE, (m, op, dup, target) => {
      if (op === undefined) return m;
      if (op[0] === '>' && !dup && target) outs.push(shellWord(target));
      return ' ';
    });
    let toks = stripStructure(body.match(SCAN_TOKEN_RE) || []);
    while (toks.length && (/^\w+=/.test(toks[0]) || SCAN_WRAPPERS.has(bare(toks[0])))) toks = toks.slice(1);
    const word = toks.length ? bare(toks[0]).split(/[\\/]/).pop().toLowerCase() : '';
    let prog = word.replace(/\.exe$/, '');
    const args = toks.slice(1).map(shellWord);
    const dashes = args.indexOf('--');
    let ops = args.filter((a, i) => a && (a === '-' || !a.startsWith('-') || (dashes >= 0 && i > dashes)));
    // `word`, not `prog`: `sc.exe` is the service tool, never the Set-Content alias.
    const form = PS_WRITERS.get(word) ?? (/^(?:rm|cp|mv)$/.test(prog) && toks.some((t) => PS_NAMED_RE.test(t)) ? prog : null);
    if (form) {
      prog = form === 'ren' ? 'mv' : form;
      ops = psOperands(toks.slice(1), form).map((t) => t.replace(/\\/g, '/'));
    }
    if (SHELL_CD.has(prog)) {
      const to = ops.find((a) => !/^\/d$/i.test(a));
      dir = to && to !== '-' ? writePath(dir, to) : null;
    } else if (prog === 'rm' || prog === 'tee') ops.forEach(add);
    else if (prog === 'sed') sedFiles(args).forEach(add);
    else if ((prog === 'cp' || prog === 'mv') && ops.length > 1) {
      const dest = ops[ops.length - 1];
      const sources = ops.slice(0, -1);
      add(dest);
      for (const s of sources) {
        add(`${dest.replace(/[\\/]+$/, '')}/${s.split(/[\\/]/).pop()}`);
        if (prog === 'mv') add(s);
      }
    }
    outs.forEach(add);
  }
  return [...found];
}
/**
 * THE ONE READING OF A COMMAND every gate below is handed. The lexers here are non-POSIX on
 * purpose (`SCAN_TOKEN_RE`: a backslash is never an escape, so PowerShell's `"C:\"` closes), and
 * that is wrong for the shell most commands run in. In bash:
 *   - a backslash-newline joins two lines, so `rm -rf \⏎ /` is one command. Read as two, the
 *     operand landed in a segment with no program and every gate passed it;
 *   - `\'` and `\"` outside single quotes are a literal quote, not a delimiter. Read as one, the
 *     everyday `'it'\''s'` left the quote state inverted and hid the rest of the line as data,
 *     `&& rm -rf /` included.
 * So for a bash-like shell the continuation is joined and an escaped quote or separator is
 * replaced by `_`, which is inert to every lexer and keeps every other character where it was.
 * For PowerShell only its own continuation, a backtick-newline, is joined, and nothing else
 * changes: there the backslash is a path separator.
 *
 * `shell` is what the caller knows: `'bash'` (Claude's `Bash` tool, Git Bash on Windows too),
 * `'powershell'`, or null. Unknown is read as bash unless the platform is Windows or a
 * `Verb-Noun` word says PowerShell.
 */
export function shellReading(command, shell = null) {
  const bashLike = shell === 'bash'
    || (shell !== 'powershell' && process.platform !== 'win32' && !PS_CUE_RE.test(command));
  if (!bashLike) return command.replace(/`\r?\n/g, '');
  if (!command.includes('\\')) return command;
  let out = '';
  let quote = '';
  const tags = [];   // heredocs opened on this line: `[stripTabs, tag]`
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    const next = command[i + 1];
    // A heredoc body is copied as it is: under a quoted tag a backslash is literal, and the
    // gates read a body as data or, for `bash <<EOF`, as the command it is.
    if (!quote && ch === '<' && next === '<' && command[i + 2] !== '<' && command[i - 1] !== '<') {
      const m = /^<<(-?)[ \t]*(["']?)([A-Za-z_]\w*)\2/.exec(command.slice(i));
      if (m) { tags.push([m[1], m[3]]); out += m[0]; i += m[0].length - 1; continue; }
    }
    if (!quote && ch === '\n' && tags.length) {
      out += ch;
      while (tags.length) {
        const end = command.indexOf('\n', i + 1);
        const line = command.slice(i + 1, end < 0 ? command.length : end);
        out += line + (end < 0 ? '' : '\n');
        i = end < 0 ? command.length : end;
        const bare = line.replace(/\r$/, '');
        if ((tags[0][0] ? bare.replace(/^\t+/, '') : bare) === tags[0][1]) tags.shift();
        if (end < 0) break;
      }
      continue;
    }
    if (ch === '\\' && quote !== "'" && next !== undefined) {
      const eol = next === '\n' ? 1 : (next === '\r' && command[i + 2] === '\n' ? 2 : 0);
      if (eol) { i += eol; continue; }
      // In double quotes only `\"` matters to a lexer; outside, a quote or a separator does.
      out += ch + ((quote ? next === '"' : /["';|&]/.test(next)) ? '_' : next);
      i += 1;
      continue;
    }
    if (quote) { if (ch === quote) quote = ''; } else if (ch === '"' || ch === "'") quote = ch;
    out += ch;
  }
  return out;
}

// An outward-facing act no later command can take back (review 2026-12, S9): the Credo counts a
// release among the irreversible acts, and Deletion Is Deliberate asks for every outward-facing
// one. The cheap prefilter: one of the programs as a word. The wrappers run the words after them.
const OUTBOUND_RE = /(?:^|[\s;&|(`"'])(?:npm|npx|np|gh)(?:\.cmd|\.exe)?(?=[\s;&|)`"']|$)/i;
const OUTBOUND_WRAPPERS = new Set(['env', 'sudo', 'doas', 'command', 'time', 'nice', 'nohup', 'exec']);
// npm verbs that only name `publish` as their subject: help about it, a package's metadata.
const NPM_ABOUT = new Set(['help', 'view', 'info', 'show', 'search', 'v']);
const outboundProg = (t) => t.split(/[\\/]/).pop().toLowerCase().replace(/\.(?:cmd|exe)$/, '');

/**
 * The act a command carries, as `{ act, direct }`, or null. `act` is `publish` (`npm publish` with
 * no `--dry-run`, or the `np` tool, bare or through `npx`, with no `--preview`), `release` (`gh
 * release create`) or `admin-merge` (`gh pr merge` with `--admin`). A plain `gh pr merge` is no act:
 * the parent session's merge automation runs it (R13). Read segment by segment, past assignments
 * and wrappers (`env FOO=1`, `sudo`). `direct` says the segment starts with the act as written, the
 * form OpenCode's static `permission.bash` key sees. NOT read: a command built at run time (`bash
 * -c`, `$(…)`, an npm script, `make`), and a wrapper flag that takes a value (`env -u X`).
 */
export function outboundAct(command) {
  if (typeof command !== 'string' || !OUTBOUND_RE.test(command)) return null;
  for (const seg of scanSegments(command)) {
    let toks = stripStructure(seg.match(SCAN_TOKEN_RE) || []).map(unquote);
    let direct = true;
    for (let hop = 0; hop < 16 && toks.length; hop += 1) {
      if (/^[A-Za-z_]\w*=/.test(toks[0])) { toks = toks.slice(1); direct = false; continue; }
      if (!OUTBOUND_WRAPPERS.has(outboundProg(toks[0]))) break;
      toks = toks.slice(1);
      direct = false;
      while (toks.length && toks[0].startsWith('-')) toks = toks.slice(1);
    }
    if (!toks.length) continue;
    const prog = outboundProg(toks[0]);
    const args = toks.slice(1);
    const pos = args.filter((t) => !t.startsWith('-'));
    let act = null;
    if (prog === 'npm') {
      if (pos.includes('publish') && !NPM_ABOUT.has(pos[0]) && !args.includes('--dry-run')) act = 'publish';
      direct = direct && toks[0] === 'npm' && args[0] === 'publish';
    } else if (prog === 'np' || (prog === 'npx' && pos[0] === 'np')) {
      if (!args.includes('--preview')) act = 'publish';
      direct = false;
    } else if (prog === 'gh' && pos[0] === 'release' && pos[1] === 'create') {
      act = 'release';
      direct = direct && toks[0] === 'gh' && args[0] === 'release' && args[1] === 'create';
    } else if (prog === 'gh' && pos[0] === 'pr' && pos[1] === 'merge' && args.includes('--admin')) {
      act = 'admin-merge';
      direct = direct && toks[0] === 'gh' && args[0] === 'pr' && args[1] === 'merge';
    }
    if (act) return { act, direct };
  }
  return null;
}

// ---- shell-write twin: END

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

/**
 * Whether `p` is a `SECRET_FILES` name, as written or as it lands (`landsOn`: `..` folded, links
 * followed), so a link into `~/.ssh` is the folder it reaches. Never throws.
 */
function secretFile(p, base) {
  if (typeof p !== 'string' || !p) return false;
  let forms = [p];
  try { forms = [p, ...landsOn(p, typeof base === 'string' ? base : null)]; } catch { /* as written */ }
  return forms.some((f) => { const g = String(f).replace(/\\/g, '/'); return SECRET_FILES.some((re) => re.test(g)); });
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
/**
 * The shell calls a payload carries, each as a payload of its own with `tool_input.command` set.
 * A built-in shell (`Bash`, `PowerShell`, `Monitor`) carries one, the payload itself. Context Mode
 * (mksglu/context-mode, shapes read from v2.2.2 `src/core/tools/{execute,batch}.ts`) moves shell
 * work into its MCP tools: `ctx_execute` sends the command as `code` beside a `language`, and
 * `ctx_batch` sends `commands: string[]` (older releases' `ctx_batch_execute`: `[{ label, command }]`).
 * A `shell` language and every batch entry run in `sh`, which is Git Bash on Windows
 * (`src/core/sandbox/runtimes.ts`), so they are judged as `Bash` calls; `powershell` code as a
 * `PowerShell` call. Code in any other language is a program, not read here. The twin of
 * `pickCommand` and `nestedCalls` in adapters/opencode/plugins/geneseed-guard.js.
 */
// ---- shell-language twin: BEGIN — js/hosts/hooks.mjs and adapters/opencode/plugins/geneseed-guard.js
// carry this block byte for byte (tests/plugins/guard.test.mjs). The shell a Context Mode `language`
// names: `shell` and the `sh` family run the code with `-c` (`shell` is Git Bash on Windows, `sh`
// elsewhere: v2.2.2 `src/core/sandbox/runtimes.ts`), `powershell` as a script. Any other language is
// a program, not read: null.
const POSIX_LANGUAGES = new Set(['shell', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
function languageShell(language) {
  if (typeof language !== 'string') return null;
  const name = path.basename(language.trim().toLowerCase().replace(/\\/g, '/')).replace(/\.exe$/, '');
  if (POSIX_LANGUAGES.has(name)) return 'bash';
  return name === 'powershell' || name === 'pwsh' ? 'powershell' : null;
}
// ---- shell-language twin: END
export function shellCallsOf(payload) {
  const ti = (payload && payload.tool_input) || {};
  if (typeof ti.command === 'string') return [payload];
  const calls = [];
  const shell = { bash: 'Bash', powershell: 'PowerShell' }[languageShell(ti.language)];
  if (shell && typeof ti.code === 'string') calls.push([shell, ti.code]);
  for (const item of Array.isArray(ti.commands) ? ti.commands : []) {
    const command = typeof item === 'string' ? item : item && typeof item.command === 'string' ? item.command : '';
    if (command) calls.push(['Bash', command]);
  }
  return calls.map(([tool_name, command]) => ({ ...payload, tool_name, tool_input: { ...ti, command } }));
}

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

// ======================================================================================
// rule-gate — Doctrine process 1's tool-boundary backstop
// ======================================================================================

/**
 * What `p` lands on, as `ruleGateTarget`'s docblock says: as spelled from `base`, then with links
 * followed, so the last form is the file a write reaches. May throw on a form the home cannot read.
 */
function landsOn(p, base) {
  const win = process.platform === 'win32';
  const forms = [];
  if (p.startsWith('~')) forms.push(resolvePath(p));
  else {
    const spelled = !win ? p : p.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:').replace(/^[\\/]{2}[?.][\\/](?=[a-zA-Z]:)/, '')
      .replace(/^[\\/]{2}(?:localhost|127\.0\.0\.1|\[?::1\]?)[\\/]([a-zA-Z])\$(?=[\\/]|$)/i, '$1:');
    let abs = path.resolve(base || process.cwd(), spelled);
    if (win) {
      const drive = /^[a-zA-Z]:|^\\\\[^\\]+\\[^\\]+/.exec(abs)?.[0] ?? '';
      abs = drive + abs.slice(drive.length).split('\\').map((s) => s.replace(/:.*$/, '').replace(/[. ]+$/, '')).join('\\');
    }
    forms.push(abs, resolvePath(abs));
    // A dangling link has no realpath, and a write through it creates its target: follow it by
    // hand, each hop through `resolvePath`, because a hop may pass a folder link. Links can loop.
    for (let cur = forms[1], hop = 0; hop < 8; hop += 1) {
      try { cur = resolvePath(path.resolve(path.dirname(cur), readlinkSync(cur))); forms.push(cur); } catch { break; }
    }
  }
  return forms;
}

/**
 * `_rule_gate_target` — name the rule store a write would land in, or null for ordinary work.
 *
 * Only the user's standing rules are gated: `user-rules.md` and the rule draft
 * `user-rules.draft.md`, Geneseed's own coinage, matched anywhere by literal name (a deployed
 * install's file names are theme-INDEPENDENT by design, so this needs no install lookup). Memory
 * is written freely, with no prompt (owner decision, 2026-11-08): the change report
 * (`./store-watch.mjs`) and the web console show it afterwards. Twin of the OpenCode guard's
 * `ruleTarget`.
 *
 * The test is on what the write LANDS on: as spelled, `..` and `//` folded, and with links followed,
 * since a link from a memory file or any other path to a rule store is a write to that store. On
 * Windows a stream (`user-rules.md::$DATA`), trailing dots and spaces, a device path and this
 * machine's admin share name the same file. A coined name matches by exact case: `User-Rules.md` is
 * another file, on Windows too, and on Bob this is a hard block. A file that EXISTS under a coined
 * name comes back in its true case through the link-followed form; a differently cased spelling
 * of one that does not exist yet is not caught. A hard link has no target to follow, so a file that is
 * a known rule file under a second name answers `a hard link` (`sameAsRule`): this install's, the
 * machine tier's, or the project layer's at the session's git root. `base` is the session's directory.
 */
function ruleGateTarget(p, root = null, base = null) {
  if (typeof p !== 'string') return null;
  // Split on BOTH separators rather than taking a basename: a payload carrying a Windows
  // path reaches a POSIX host with its backslashes intact, and `path.basename` there
  // returns the whole string — so the coined names would go unrecognised exactly
  // where they are meant to match on whichever host reads them.
  const coined = (f) => {
    const name = f.split(/[\\/]/).pop();
    if (name === 'user-rules.md') return 'user-rules.md';
    if (name === 'user-rules.draft.md') return 'the rule draft';
    return null;
  };
  const named = coined(p);
  if (named) return named;
  try {
    const forms = landsOn(p, base);
    const hit = forms.map(coined).find(Boolean);
    if (hit) return hit;
    // No `cwd` in the payload: the hook runs in the session's directory, so that is the project.
    const at = base || process.cwd();
    const project = gitRootOf(at) ?? path.resolve(at);
    // The install, the machine tier, the project layer, and the homes the two variables name.
    const pinned = process.env.GENESEED_MEMORY ? path.dirname(path.resolve(process.env.GENESEED_MEMORY)) : null;
    const rules = ruleFilesUnder([root, machineDir(), project, process.env.GENESEED_HARNESS, pinned]);
    return forms.some((f) => sameAsRule(f, rules)) ? 'a hard link' : null;
  } catch {
    return null;
  }
}

/**
 * Whether `f` is one of `rules` under a second name: an existing file with more than one name whose
 * device and inode match a known rule file's. A hard link has no target to follow, so this is the only
 * way to see one. bigint stat, because a 64-bit NTFS file id does not fit a double. Only a file that
 * has a second name is compared, and only there does a rule file whose stat fails for any reason but
 * absence count as a match (fail closed). Twin of the guard's, byte for byte.
 */
function sameAsRule(f, rules) {
  let s;
  try { s = statSync(f, { bigint: true }); } catch { return false; }
  if (!s.isFile() || s.nlink < 2n) return false;
  return rules.some((r) => {
    try { const t = statSync(r, { bigint: true }); return t.dev === s.dev && t.ino === s.ino; } catch (e) {
      return !['ENOENT', 'ENOTDIR'].includes(e?.code);
    }
  });
}
// The rule files a session loads, under each home: the install, the machine tier, the project layer.
const ruleFilesUnder = (homes) => homes.filter(Boolean).flatMap((h) => ['user-rules.md', 'user-rules.draft.md'].map((n) => path.join(h, n)));

// Law I's boundary half is `SECRET_RE` (`./hooks-prims.mjs`, where the activity writer reads it
// too). `.env`, `.env.local` and `.env.<mode>.local` are exempt: Law I names them as the place a
// secret may live, untracked. `.env.example` and `.env.production` are often committed, so they are
// scanned (review 2026-12, S4; tests/unit/secret_pattern.test.mjs).
const DOTENV_RE = /(^|[\\/])\.env(\.local|\.[^\\/]+\.local)?$/;

export const SENSOR_LIST = '.geneseed/protected-checks.txt';
// The done gate's list (`DONE_LIST`, `./hooks-prims.mjs`; #289) protects itself too, with or
// without a protected-checks list: emptying it would disarm the gate it feeds.
/**
 * External Gate's boundary half: the checks an agent is judged by must sit outside what it can
 * edit, or a failing check is one edit away from a passing one. A project opts in by listing
 * them, one repo-relative path per line (`#` comments), in `.geneseed/protected-checks.txt` at
 * its git root — found by walking up from the WRITE TARGET, not the cwd, so a session in one repo
 * writing into another reads that other repo's list. The list protects itself. Returns the path from
 * its git root, as a person reads it, or null. A write tool's path reaches this through `ruleDecide`, a shell
 * command's write targets through `shellWriteTargets`, whose docblock names what stays unseen.
 */
function protectedCheck(p) {
  return protectedIn(path.resolve(p)) ?? protectedIn(resolvePath(p));
}
// One reading of the target. `protectedCheck` takes two — the path as written and the path with
// links followed — so a link from outside into a protected folder and a protected folder that
// links out of the repo are both caught: following links never loosens the gate.
function protectedIn(target) {
  try {
    const root = gitRootOf(path.dirname(target));
    if (!root) return null;
    const shown = path.relative(root, target);
    if (normcase(shown) === normcase(DONE_LIST)) return shown;
    const text = readFileSync(path.join(root, SENSOR_LIST), 'utf8');
    // `normcase` folds case AND slashes on Windows, so both sides go through it, the trailing
    // separator of the prefix included.
    const rel = normcase(shown);
    const entries = [SENSOR_LIST, ...text.split(/\r?\n/).map((l) => l.trim().replace(/[\\/]+$/, ''))
      .filter((l) => l && !l.startsWith('#'))];
    return entries.some((e) => rel === normcase(e) || rel.startsWith(normcase(`${e}/`))) ? shown : null;
  } catch {
    return null;   // no list (the common case) or an unreadable one: nothing is protected
  }
}

/**
 * External Gate's other half: the GATES' OWN configuration. A file the agent can edit that turns
 * a gate off is a gate the agent can switch off, so a write to one asks like a protected check
 * (audit 2026-10-28, R4/C5). Four anchors, each matched by exact name, never by folder prefix:
 *   * the install root (`--root`): the hook wiring (`settings.json`, `settings.local.json`, Bob
 *     global's `settings/settings.json` — `claudeWire`), `excludes.json` (`sovereignBypass`), the
 *     `AGENT.md` gate markers (`Done gate: off`, read by `cmdContext`; every marker is read back
 *     by a rebuild; in a `CLAUDE.md` or `AGENTS.md` only the managed block counts, those two are the
 *     user's and are not listed here, and `carrierBlockChange` covers a write tool there), Bob global's
 *     `rules/geneseed.md` (its whole carrier), Antigravity's `hooks.json` (its hook wiring) and
 *     `rules/geneseed-<n>.md` (its carrier's overflow chunks, any `n`), and `.geneseed-manifest.json` /
 *     `.geneseed-emit` (`globalHookStandingDown`);
 *   * any host project dir the target sits in (`<dir>/.claude/settings.json` and kin, found by
 *     the folder name; agy's alias roots `.agent`, `_agents`, `_agent` count as one,
 *     the parent's — or for `settings/settings.json` the grandparent's — folder name, so a
 *     monorepo subpackage or a dir with no `.git` is covered): Claude reads project settings
 *     from the session's own dir (`globalHookStandingDown`), the team file can set
 *     `disableAllHooks`, which Claude applies live, and a forged project manifest + settings makes
 *     a global gate stand down; and any `opencode.json(c)`, a name only OpenCode's config wears
 *     (OpenCode reads it from every dir up to the git root);
 *   * the homes no marker names, read as the install root is: the machine tier (`machineDir()`)
 *     and Antigravity's global dir (`~/.gemini/config`, from the host table's `configDir`, whose
 *     name is `config`: final review F2), so its `hooks.json`, `excludes.json` and carrier chunks
 *     are gate config from every host's session, as `~/.claude/settings.json` is;
 *   * the machine-wide hook shim dir (`$GENESEED_HOME/bin`, `shimHome` in `./shim.mjs`, inlined
 *     because that module is not on this path) — every Claude/Bob hook command runs through it.
 * Read twice like `protectedCheck`, so a link into one of these never loosens the gate. On Bob
 * the ask is a block, except for a hook-settings file (`bobSettingsChange` below). The OpenCode
 * guard holds these lists minus the hook settings and OpenCode's own files, which OpenCode asks about natively
 * (`opencodeEditAsks` in ./settings.mjs; tests/plugins/guard.test.mjs pins the difference). The CLI
 * (`geneseed exclude`, an emit) writes these with `fs`, never through a write tool, so it is
 * not gated. Reached from a shell command too, with the same limit as `protectedCheck`.
 */
const GATE_CONFIG_FILES = ['settings.json', 'settings.local.json', 'settings/settings.json', 'rules/geneseed.md', 'excludes.json', 'AGENT.md', '.geneseed-manifest.json', '.geneseed-emit', 'opencode.json', 'opencode.jsonc', 'hooks.json'];
// `hooks.json` is Antigravity's hook wiring; like every name here it is matched in every host's
// homes, `.claude/` and the install root included, which only widens the gate.
// Antigravity's carrier overflow, `rules/geneseed-<n>.md` under a home, at any chunk number: a
// chunk holds Laws and gate markers like the managed block does. Matched by name beside the list.
const CARRIER_CHUNK_RE = /^geneseed-\d+\.md$/i;
// Every host's project dir, read from the host table so a new host's settings are gate
// configuration the day it gets a row. Exported for the tests that write the list out.
export const GATE_CONFIG_MARKERS = HOSTS.map((h) => h.projectMarker);
// agy's alias roots for `.agents` (`AGY_ALIAS_MARKERS`, ./hosts.mjs): a `hooks.json` or a carrier
// chunk under one is as much the gates' config (Gemini review F8).
const MARKER_NAMES = [...GATE_CONFIG_MARKERS, ...AGY_ALIAS_MARKERS];
// Antigravity's global dir, `~/.gemini/config`, is a home whose name is no marker (`config`), so it
// is anchored by the host table's own resolver (final review F2). Resolved once per home, not per
// call: a call can carry up to `MAX_STRINGS` candidates. A resolver that throws anchors nothing.
const AGY_ROW = HOSTS.find((h) => h.host === 'antigravity');
let agyGlobal = { key: null, dir: null };
function agyGlobalDir() {
  const key = `${process.env.HOME}|${process.env.USERPROFILE}`;
  if (agyGlobal.key !== key) {
    let dir = null;
    try { dir = AGY_ROW.configDir(); } catch { /* no home to anchor */ }
    agyGlobal = { key, dir };
  }
  return agyGlobal.dir;
}
function gateConfig(p, root) {
  let bin = null;
  try {
    bin = normcase(path.join(withDiscardableStderr(() => resolvePath(process.env.GENESEED_HOME || '~/.geneseed')), 'bin'));
  } catch { /* a `~user` GENESEED_HOME: no shim dir to compare, the other anchors still run */ }
  try {
    const roots = root ? [path.resolve(root), resolvePath(root)] : [];
    for (const target of [path.resolve(p), resolvePath(p)]) {
      const t = normcase(target);
      if (bin && t.startsWith(bin + path.sep)) return true;
      if (/^opencode\.jsonc?$/.test(path.basename(t))) return true;
      const up = [path.dirname(target), path.dirname(path.dirname(target))];
      // The machine tier is a home too, so the shared `excludes.json` is gated like a host's (a home, not a `.claude`-style marker),
      // and so is Antigravity's global dir.
      const agy = agyGlobalDir();
      const homes = [...roots, machineDir(), ...(agy ? [agy] : []), ...up.filter((d) => MARKER_NAMES.some((m) => normcase(m) === normcase(path.basename(d))))];
      if (homes.some((h) => GATE_CONFIG_FILES.some((f) => normcase(path.join(h, f)) === t))) return true;
      if (CARRIER_CHUNK_RE.test(path.basename(target)) && normcase(path.basename(up[0])) === 'rules'
        && homes.some((h) => normcase(h) === normcase(up[1]))) return true;
    }
  } catch { /* an unresolvable path is no hit, like `protectedIn` */ }
  return false;
}

/**
 * Bob's half of External Gate on its own settings (A2 L2). Bob has no ask tier and no native
 * per-path approval (bob.ibm.com approval settings work per tool group), so an ask there is a
 * block — and blocking every edit of the user's shared `settings.json` was rejected. So on Bob a
 * hook-settings file passes unless the write CHANGES Geneseed's own wiring: the after-text is
 * rebuilt from the tool call, both sides are parsed, and the write is blocked when the set of
 * `event|matcher|hook` entries whose command names `geneseed-hook` differs, `disableAllHooks`
 * turns on, or an env value the hook reads changes (`GENESEED_*`, `*_CONFIG_DIR`, `NODE_OPTIONS`).
 * Fail closed: a tool we cannot replay (a regex, case-folded or line-ranged search, a diff of more
 * than one block), a search not found exactly once, or an after-text Bob might not parse (JSONC
 * where the file was strict JSON) returns a reason, never a pass.
 * @returns {string | null} why the write is refused, or null when Geneseed's wiring is untouched
 */
const SETTINGS_RE = /(^|[\\/])(settings\.json|settings\.local\.json)$/i;
const replaceOnce = (text, search, replace) => (typeof search === 'string' && search && typeof replace === 'string'
  && text.split(search).length === 2 ? text.replace(search, () => replace) : null);
function settingsAfter(before, payload) {
  const ti = payload.tool_input || {};
  const tool = payload.tool_name;
  if (tool === 'write_file' || tool === 'write_to_file' || tool === 'Write') {
    return typeof ti.content === 'string' ? ti.content : null;
  }
  const line = Number(ti.line);   // Roo-lineage tools may send it as a string
  if (tool === 'insert_content' && typeof ti.content === 'string' && Number.isInteger(line) && line >= 0) {
    const lines = before.split('\n');
    lines.splice(line === 0 ? lines.length : line - 1, 0, ...ti.content.split('\n'));
    return lines.join('\n');
  }
  if (tool === 'search_and_replace') {
    const ranged = ti.use_regex || ti.ignore_case || ti.start_line != null || ti.end_line != null;
    return ranged ? null : replaceOnce(before, ti.search, ti.replace);
  }
  if (tool === 'apply_diff' && typeof ti.diff === 'string') {
    const blocks = diffBlocks(ti.diff);
    let text = before;
    for (const [search, replace] of blocks) if ((text = replaceOnce(text, search, replace)) === null) return null;
    // One block only: with several, Bob may apply some and refuse others (its start-line window).
    return blocks.length === 1 ? text : null;
  }
  return null;
}
function geneseedWiring(data) {
  const keys = [];
  const hooks = isDict(data.hooks) ? data.hooks : {};
  for (const [event, groups] of Object.entries(hooks)) {
    for (const g of Array.isArray(groups) ? groups : []) {
      for (const h of (g && Array.isArray(g.hooks)) ? g.hooks : []) {
        if (h && typeof h.command === 'string' && h.command.includes('geneseed-hook')) {
          keys.push(JSON.stringify([event, g.matcher ?? null, h]));
        }
      }
    }
  }
  const env = isDict(data.env) ? data.env : {};
  for (const [k, v] of Object.entries(env)) {
    if (/^GENESEED_|_CONFIG_DIR$|^NODE_OPTIONS$/i.test(k)) keys.push(JSON.stringify(['env', k, v]));
  }
  return keys.sort().join('\n');
}
function bobSettingsChange(p, payload) {
  let before = '';
  const file = path.resolve(typeof payload.cwd === 'string' ? payload.cwd : '.', p);
  try { before = readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') return 'it could not be read'; }
  const after = settingsAfter(before, payload);
  if (after === null) return 'the edit could not be replayed to check it';
  const [a] = readJsonc(before.trim() ? before : '{}');
  const [b] = readJsonc(after.trim() ? after : '{}');
  if (!isDict(a) || !isDict(b)) return 'a side of the edit is not a JSON object';
  const strict = (t) => { try { parseJson(t.trim() ? t : '{}'); return true; } catch { return false; } };
  if (strict(before) && !strict(after)) return 'it turns strict JSON into JSONC, which Bob may refuse to read';
  if (isTruthy(b.disableAllHooks) && !isTruthy(a.disableAllHooks)) return 'it turns on disableAllHooks';
  return geneseedWiring(a) === geneseedWiring(b) ? null : 'it changes Geneseed\'s own hook entries';
}

/** `p` from its git root, or as written outside any repository. Fails to `p`: it only names the file. */
function repoRel(p, payload) {
  try {
    const abs = path.resolve(typeof payload?.cwd === 'string' ? payload.cwd : '.', p);
    const root = gitRootOf(path.dirname(abs));
    return root ? path.relative(root, abs) : p;
  } catch { return p; }
}

// The largest text a line count reads. This is a blocking path, and the count is only a courtesy.
const ASK_COUNT_MAX = 1024 * 1024;

/**
 * The `editPairs` of a write the gate will ask about, for the line count, or undefined for none. Run
 * only then, because `Write`'s old text is a file read. A pair says nothing of how often it applies,
 * so a `replace_all` and a `search_and_replace` count nothing, and a notebook cell names no old text.
 * A `diff` counts nothing either: the agent writes it, and the regex `diffBlocks` replaced took 20 s
 * on 80 KB of opened blocks. A count must cost no verdict, so whatever is not a small regular file, or cannot be
 * read, counts nothing. Only a file that is truly absent is a new file.
 */
function askPairs(payload, p) {
  const ti = payload.tool_input;
  const many = Array.isArray(ti.edits) && ti.edits.some((e) => e && e.replace_all);
  if (many || ti.replace_all || ti.diff !== undefined || typeof ti.search === 'string'
    || typeof ti.new_source === 'string') return undefined;
  try {
    let whole = '';
    if (/write/i.test(String(payload.tool_name))) {
      const file = landsOn(p, typeof payload.cwd === 'string' ? payload.cwd : null).at(-1);
      const stat = statSync(file, { throwIfNoEntry: false });
      if (stat && (!stat.isFile() || stat.size > ASK_COUNT_MAX)) return undefined;
      if (stat) whole = readFileSync(file, 'utf8');
    }
    const pairs = editPairs(ti, whole);
    return pairs.flat().some((t) => t.length > ASK_COUNT_MAX) ? undefined : pairs;
  } catch { return undefined; }
}

/** Past this a carrier is not replayed: it asks. */
const CARRIER_REPLAY_CAP = 1024 * 1024;
/** The file after a write tool's call, as `settingsAfter` rebuilds it, plus Claude's Edit. */
function carrierAfter(before, payload) {
  const ti = payload.tool_input || {};
  if (payload.tool_name !== 'Edit') return settingsAfter(before, payload);
  if (ti.replace_all !== true) return replaceOnce(before, ti.old_string, ti.new_string);
  const { old_string: old, new_string: now } = ti;
  return typeof old === 'string' && old && typeof now === 'string' && before.includes(old)
    ? before.split(old).join(now) : null;
}

/**
 * External Gate on a write tool aimed at a shared carrier: true when the call changes the managed
 * block as `gateCarrierText` reads it, or cannot be shown not to. Structural, not a match on marker
 * lines, which a two-step edit, a lone CR or a fake block all beat. An edit outside the block
 * is the user's own and stays silent. shortcut: a shell write has no replay here, so a shell edit
 * inside or before the block passes; docs/concepts/exclusions.md states the limit.
 */
function carrierBlockChange(p, payload) {
  const abs = path.resolve(typeof payload.cwd === 'string' ? payload.cwd : '.', carrierName(p));
  if (!isSharedCarrier(abs) && !isSharedCarrier(resolvePath(abs))) return false;
  let before = '';
  try {
    if (statSync(abs).size > CARRIER_REPLAY_CAP) return true;
    before = readFileSync(abs, 'utf8');
  } catch (e) {
    if (e?.code !== 'ENOENT') return true;
  }
  const after = carrierAfter(before, payload);
  return after === null || after.length > CARRIER_REPLAY_CAP || carrierBlock(after) !== carrierBlock(before)
    || markerLines(after) !== markerLines(before);
}

/**
 * External Gate on one write target, by tool or by shell: the `gateText` id and facts to ask with, or null.
 * On Bob a hook-settings file is the user's shared host config, refused only when the write
 * touches Geneseed's wiring (`bobSettingsChange`), and it never reads `opencode.json(c)`.
 */
function externalGate(args, p, payload) {
  // `--no-external-gate`: the install switched this hook off. Both callers end here, so the write
  // tools, the shell path and Bob stand down at once; the store, secret and loss checks do not.
  if (args.noExternalGate) return null;
  const sensor = protectedCheck(p);
  if (sensor) return { id: 'check', name: sensor };
  if (HOST === 'bob' && /^opencode\.jsonc?$/i.test(path.basename(p))) return null;
  if (!gateConfig(p, args.root)) return null;
  const why = HOST === 'bob' && SETTINGS_RE.test(p) ? bobSettingsChange(p, payload) : '';
  if (why === null) return null;
  return { id: 'config', name: repoRel(p, payload), bobWhy: why };
}

/**
 * Cure the Cause's edit-time half, ADVISORY: tells the agent that this write weakens a test (a skip
 * marker added, an assertion dropped). The turn-end line is `doneGate`'s, read from the transcript.
 * It only speaks, and it must not fail a write, so every error is silence. On Bob stdout is not
 * read on PreToolUse, and on Antigravity a note-only document is no valid output, so on both the
 * note is a stderr line, which also serves as its log line.
 */
function testWeakenedNote(p, payload) {
  try {
    if (!isTestPath(p)) return;
    const abs = path.resolve(typeof payload.cwd === 'string' ? payload.cwd : '.', p);
    const root = gitRootOf(path.dirname(abs));
    if (root && !isTestPath(path.relative(root, abs))) return;
    let whole = '';
    if (/write/i.test(String(payload.tool_name))) {
      try { whole = readFileSync(abs, 'utf8'); } catch { /* a new file: nothing to weaken */ }
    }
    const hits = weakenedBy(editPairs(payload.tool_input, whole));
    if (!hits.length) return;
    const note = `Geneseed (Cure the Cause) — this edit weakens a test: ${p} (${hits.join(', ')}). `
      + 'Fix the code, not the test. State this in your closing summary, with the reason.';
    // Antigravity's PreToolUse schema takes no `additionalContext` either (protojson).
    if (HOST === 'bob' || HOST === 'antigravity') err(`[geneseed] ${note}\n`);
    else out(contextNote(note));
  } catch { /* see above */ }
}

function ruleGate(args) {
  const payload = payloadUnlessBypassed(args);
  return payload === false ? 0 : ruleDecide(args, payload);
}

// The REPLACE halves of a Roo-style `apply_diff` (`<<<<<<< SEARCH … ======= <new> >>>>>>> REPLACE`).
// A diff without those markers is a shape we do not know, so it is returned whole: fail closed.
// One pass: each half runs from a separator line to the FIRST closing line after it, as the lazy
// `/^=======\r?\n([\s\S]*?)^>>>>>>> REPLACE/gm` did, and a separator with no closing after it ends
// the scan, where that regex rescanned the rest of the diff once per separator.
function diffReplaced(diff) {
  if (typeof diff !== 'string') return diff;
  const SEP = /^=======\r?\n/gm;
  const CLOSE = /^>>>>>>> REPLACE/gm;
  const halves = [];
  for (let sep; (sep = SEP.exec(diff));) {
    CLOSE.lastIndex = sep.index + sep[0].length;
    const close = CLOSE.exec(diff);
    if (!close) break;
    halves.push(diff.slice(sep.index + sep[0].length, close.index));
    SEP.lastIndex = CLOSE.lastIndex;
  }
  return halves.length ? halves.join('\n') : diff;
}

// Exported for the payload lift's tests: Antigravity reads an unknown tool's files by these keys too.
// Exported by a statement of its own, below the list: inline, the list's own entries would match
// the module-specifier scan of tests/unit/dependency_policy.test.mjs (it reads 'from', then a quote).
// An MCP server spells its keys as it likes (review 2026-12, S2): the camel and snake forms both.
const RULE_PATH_KEYS = ['file_path', 'path', 'notebook_path', 'target_file', 'target', 'file', 'filename', 'destination', 'dest',
  'new_path', 'new_name', 'old_path', 'source', 'from', 'to', 'filePath', 'targetFile', 'newPath', 'oldPath',
  'outputPath', 'output_path', 'destinationPath', 'destination_path', 'sourcePath', 'source_path'];
export { RULE_PATH_KEYS };
// Exported for the in-process timing rows, as `gitDecide` is.
export function ruleDecide(args, payload) {
  const ti = (payload && payload.tool_input) || {};
  // The record's target: the first path the call names, the file it writes (`ledger`).
  noteCall('file', RULE_PATH_KEYS.map((k) => ti[k]).find((v) => typeof v === 'string' && v), payload);
  // NotebookEdit names its target `notebook_path`; the settings matcher routes it here too. Every
  // key is read, never the first found: Bob's move and rename tools carry two, and a harmless
  // `path` beside the real target must not hide it from any gate below.
  // `agy_paths`: the further path-like keys of an Antigravity tool the payload lift does not know.
  const paths = [...new Set([...RULE_PATH_KEYS.map((k) => ti[k]), ...(Array.isArray(ti.agy_paths) ? ti.agy_paths : [])]
    .filter((v) => typeof v === 'string' && v))];
  // An Antigravity tool its payload lift does not know (`agy_unknown`) is read whole: every string
  // of its call is a candidate for the gate-config, External Gate and rule-store checks (review
  // round 4, ruling R2). `paths`, the files it NAMES, alone feed the ownership and test-note checks.
  const agyUnknown = HOST === 'antigravity' && Boolean(payload && payload.agy_unknown === true);
  // A Bob tool its hook does not know is read whole too (S2): `bobUnknownCall`.
  const bobUnknown = HOST === 'bob' ? bobUnknownCall(ti, String((payload && payload.tool_name) || '')) : null;
  const candidates = agyUnknown ? (Array.isArray(ti.agy_candidates) ? ti.agy_candidates : []) : bobUnknown ? bobUnknown.candidates : [];
  const targets = agyUnknown || bobUnknown ? [...new Set([...paths, ...candidates
    .filter((v) => typeof v === 'string' && v && nameable(v, payload.cwd))])] : paths;
  if (!paths.length) {
    if (agyUnknown) return agyPathless(args, ti, payload, targets);
    return bobUnknown ? agyPathless(args, { content: bobUnknown.text }, payload, targets) : 0;
  }
  // Direct mode's re-score judges a session on the files it wrote (./risk-touch.mjs): recorded
  // before any verdict below, on the hosts whose Stop runs that re-score.
  if (HOST !== 'bob' && HOST !== 'antigravity') recordTouch(args.root, payload, paths);
  // A task worker past the relay ceiling writes nothing more: it commits and hands off.
  const relay = relayDue(payload, args.root);
  if (relay !== null) return deny(args, 'rule-gate', 'relay', relayReason(relay));
  // A diff past the command bound is not read, for `MAX_COMMAND_CHARS`' reason: on Bob a scan past
  // the hook timeout lets the write through with no secrets check. Same `unverified` ask, law-4.
  if (typeof ti.diff === 'string' && ti.diff.length > MAX_COMMAND_CHARS) {
    return ask(args, 'rule-gate', 'law-4', 'unverified', {});
  }
  // Write carries `content`, Edit `new_string`, NotebookEdit `new_source`, MultiEdit an
  // `edits[]` of `new_string`s — every one can plant a credential, so every one is scanned.
  // MultiEdit is no longer in Claude Code's own tool table (tools-reference.md) or the
  // settings matcher that routes here (Claude verdict R2); the `edits[]` read stays as a
  // cheap, harmless guard in case that ever changes.
  // `diff` (Bob's `apply_diff`) and `replace`/`search` (`search_and_replace`) are Roo-lineage
  // field names the Bob docs never confirm — accepted when present, never
  // required, same as every field above. Only WRITTEN text is scanned: `search` and a diff's
  // SEARCH halves are text leaving the file (like Claude's `old_string`), so a secret there is
  // being removed — blocking it would stop the agent cleaning up a leak.
  // An MCP edit tool writes `newText`/`newString` (the filesystem server's `edit_file`: S2).
  const edits = Array.isArray(ti.edits) ? ti.edits.flatMap((e) => (e ? [e.new_string, e.newText, e.newString] : [])) : [];
  const body = [ti.content, ti.new_string, ti.new_source, diffReplaced(ti.diff), ti.replace, ti.newText, ti.newString, ...edits,
    ...(bobUnknown ? [bobUnknown.text] : [])].filter((v) => typeof v === 'string').join('\n');
  // `--no-secrets-gate`: the install switched Law I's scan off (user decision 2026-10-18). Only
  // this check stands down; the protected checks and process 1 below still run.
  // An unknown tool's carrier is any candidate: a `.env` it names does not show where the rest goes.
  const carrier = targets.find((p) => !DOTENV_RE.test(p));
  if (!args.noSecretsGate && body && carrier && SECRET_RE.test(body)) {
    // The file the call names, never a candidate that is only text; else the tool (`agyUnechoed`).
    const named = paths.find((p) => !DOTENV_RE.test(p));
    return ask(args, 'rule-gate', 'law-1', 'secret', { name: named === undefined ? String(payload.tool_name) : repoRel(named, payload),
      tool: String(payload && payload.tool_name) });
  }
  // Bob routes reads here too (`read_file` carries a path): only a write is External Gate's business.
  // A call that carries text to write is a write whatever its tool is called (`create_file`,
  // `append_to_file`, `apply_patch`, `save_file`): Bob's tool names are undocumented, so the name
  // alone let those past the store and gate-config checks. `ownershipBlock` reads a write the same way.
  // shortcut: a write that carries no text under a name outside WRITE_NAME_RE still reads as a
  // read; switch to an allowlist of Bob's read tools if Bob adds one.
  // Antigravity's hook runs on every tool (matcher "*"), so its reads arrive here as well, but by
  // an ALLOWLIST (`agy_read`, set by its payload lift from `READ_TOOLS`): every other name, known or
  // not, is judged as a write, never read off its name as Bob's are.
  const bobRead = HOST === 'antigravity' ? Boolean(payload && payload.agy_read === true && !body)
    : HOST === 'bob' && !bobUnknown && !body && !WRITE_NAME_RE.test(String((payload && payload.tool_name) || ''));
  // A key, credential or git hook file the call NAMES (S11), under Law I's switch as the guard's is.
  // Not a candidate an unknown tool only carries as text: an `ssh_connect` naming its key reads it.
  const keyFile = bobRead || args.noSecretsGate ? undefined : paths.find((q) => secretFile(q, payload && payload.cwd));
  if (keyFile !== undefined) {
    return ask(args, 'rule-gate', 'law-1', 'secret-file', { name: repoRel(keyFile, payload), tool: String(payload && payload.tool_name) });
  }
  const gated = bobRead ? null : gateTargets(args, payload, targets);
  if (gated !== null) return gated;
  // A read on Bob names the store too, and that is no write to refuse. `--no-rule-store`: process 1
  // is excluded (or its pack off), so a rule write is ordinary work and the gates below still judge it.
  const stored = bobRead || args.noRuleStore ? null : targets.find((q) => ruleGateTarget(q, args.root, payload && payload.cwd));
  const p = paths[0];
  if (!stored) {
    // The ownership first-write gate (./ownership-gate.mjs), last: every rule above outranks it.
    // `--no-ownership-gate`: the install switched it off (D25).
    const why = args.noOwnershipGate ? null : ownershipBlock(p, payload, body, args.root);
    if (why) return deny(args, 'rule-gate', 'ownership', why);
    // Only here: stdout carries one document, and an ask or a deny above already holds it.
    if (!bobRead && !args.noTestNote) testWeakenedNote(p, payload);
    return 0;
  }
  return ask(args, 'rule-gate', 'process-1', 'store',
    { name: ruleGateTarget(stored, args.root, payload && payload.cwd), pairs: askPairs(payload, stored) });
}
export const cmdRuleGate = guardGate(ruleGate, 'rule-gate');

/**
 * Whether `s`, one string of an unknown Antigravity tool, can name a file at all. Each candidate costs
 * a resolve on disk (about 1 ms, more with every part), so a body that cannot be a path is not paid
 * for: a 30 000-character `a/a/…` took 24 s, past any hook timeout. Judged on the form resolved
 * against the session folder, the form a host's own path cleaning reaches, never on the raw length:
 * `'./'.repeat(17000) + '.agents/hooks.json'` is that file. A name has no part past 255 characters
 * (NAME_MAX, NTFS's and ext4's limit) and at most `MAX_NAME_PARTS` parts: a deeper chain lands on a
 * gated file only through more symlink hops than any OS follows (40 on Linux, 63 on Windows).
 */
const MAX_NAME_PARTS = 256;
function nameable(s, base) {
  if (s.includes('\0')) return false;
  let abs;
  try { abs = path.resolve(typeof base === 'string' ? base : '.', s); } catch { return true; }
  const parts = abs.split(process.platform === 'win32' ? /[\\/]+/ : /\/+/).filter(Boolean);
  return parts.length <= MAX_NAME_PARTS && parts.every((p) => p.length <= 255);
}

/** External Gate on each of `targets`, by tool: the ask's exit code, or null when none is hit. */
function gateTargets(args, payload, targets) {
  for (const q of targets) {
    // The carrier rule is a write tool's alone: a shell call reaches `externalGate` with nothing to replay.
    const hit = externalGate(args, q, payload)
      ?? (!args.noExternalGate && carrierBlockChange(q, payload) ? { id: 'config', name: repoRel(q, payload), bobWhy: '' } : null);
    if (hit) return ask(args, 'rule-gate', 'rigor-5', hit.id, { ...hit, pairs: askPairs(payload, q), tool: String(payload.tool_name) });
  }
  return null;
}

// Bob's tools by the names its payload carries (Roo lineage; Bob 2.2.3's bundle, docs/concepts/
// host-matrix.md). A name outside this set is a tool the hook does not know: an MCP server's, or one
// Bob added since. Bob's MCP call is `use_mcp_tool`, whose own arguments ride as a JSON string.
const BOB_TOOLS = new Set(['read_file', 'write_to_file', 'apply_diff', 'insert_content', 'search_and_replace',
  'execute_command', 'list_files', 'search_files', 'list_code_definition_names', 'codebase_search',
  'ask_followup_question', 'attempt_completion', 'switch_mode', 'new_task', 'start_subtask', 'spawn_subagent',
  'fetch_instructions', 'update_todo_list', 'web_fetch', 'browser_action', 'access_mcp_resource']);
// A name that only reads, as the OpenCode guard's `readsOnly` reads an MCP tool's: a read verb as a
// word, and no write verb (`WRITE_NAME_RE`) anywhere in it.
const READ_NAME_RE = /(?:^|[^a-z])(?:read|get|list|search|find|grep|glob|view|query|stat|describe|show|fetch)(?:[^a-z]|$)/i;
// A key that names a file, or a string shaped like a path, as the guard's `argPaths` takes one.
const PATH_KEY_RE = /path|file|dest|target|out|dir|where|src|source|^to$|^from$/i;
const BOB_STRINGS_MAX = 4096;
// The JSON arguments of a `use_mcp_tool` call, or null when it carries none that parse to an object.
function bobMcpArguments(ti) {
  if (ti && ti.arguments && typeof ti.arguments === 'object') return ti.arguments;
  if (!ti || typeof ti.arguments !== 'string') return null;
  try { const v = JSON.parse(ti.arguments); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

/**
 * A Bob tool the hook does not know, read whole (review 2026-12, S2), as the Antigravity lift reads
 * an `agy_unknown` one: `text`, every string of the call (`use_mcp_tool`'s JSON arguments parsed),
 * for the secret scan, and `candidates`, the path-shaped strings among them (a path-like key, or a
 * separator and no blank), for the gate-config, External Gate and rule-store checks. Only the
 * path-shaped ones: on Bob every hit is a hard block, and a title that mentions `settings.json` is
 * no write to it. Null for a known tool, and for one whose name only reads (`READ_NAME_RE`; for
 * `use_mcp_tool`, the MCP tool's own `tool_name`). A call past the bounds THROWS (`guardGate`).
 */
function bobUnknownCall(ti, name) {
  const inner = name === 'use_mcp_tool' && typeof ti.tool_name === 'string' ? ti.tool_name : null;
  if (BOB_TOOLS.has(name) && inner === null) return null;
  const shown = inner ?? name;
  if (READ_NAME_RE.test(shown) && !WRITE_NAME_RE.test(shown)) return null;
  const texts = [];
  const candidates = [];
  const walk = (v, key, depth) => {
    if (depth > 32 || texts.length > BOB_STRINGS_MAX) throw new Error('the Bob tool call nests too deep or carries too many strings to read');
    if (typeof v === 'string') {
      texts.push(v);
      if (v && !/[\n\r]/.test(v) && (PATH_KEY_RE.test(key) || (/[\\/]/.test(v) && !/\s/.test(v)))) candidates.push(v);
    } else if (Array.isArray(v)) for (const x of v) walk(x, key, depth + 1);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k, depth + 1);
  };
  const mcp = inner === null ? null : bobMcpArguments(ti);
  walk(mcp ? { ...ti, arguments: mcp } : ti, '', 0);
  return { text: texts.join('\n'), candidates };
}

/**
 * A tool its host's hook does not know that NAMES no file: Antigravity's (`agy_unknown`, its payload
 * lift) and Bob's (`bobUnknownCall`, whose text arrives as `content`).
 * Its arguments are unknown, so a credential anywhere in its call may well be written somewhere, and
 * Law I asks for it whatever the path (review round 2, C2b). Every string of the call is still a
 * candidate for External Gate and the rule store (round 4, ruling R2: `{Uri: '.agents/hooks.json'}`).
 * The ownership and test-note checks need a file the call names, so they stay out.
 */
function agyPathless(args, ti, payload, targets) {
  const body = [ti.content, ti.new_string].filter((v) => typeof v === 'string').join('\n');
  if (!args.noSecretsGate && body && SECRET_RE.test(body)) {
    return ask(args, 'rule-gate', 'law-1', 'secret', { name: String(payload.tool_name), tool: String(payload.tool_name) });
  }
  const gated = gateTargets(args, payload, targets);
  if (gated !== null) return gated;
  const stored = args.noRuleStore ? null : targets.find((q) => ruleGateTarget(q, args.root, payload && payload.cwd));
  if (!stored) return 0;
  return ask(args, 'rule-gate', 'process-1', 'store',
    { name: ruleGateTarget(stored, args.root, payload && payload.cwd), pairs: askPairs(payload, stored) });
}

// ======================================================================================
// tool-gate — both gates behind one command
// ======================================================================================

/**
 * The LEGACY Bob PreToolUse payload is `{event, session_id, tool, input:{...}}`, with none of
 * `tool_input`, `tool_name` or `hook_event_name`; Bob 2.2.3 sends Claude's keys (bundle read
 * 2026-10, docs/concepts/host-matrix.md "What is verified"), and both are read. Normalised
 * HERE, once, at Bob's one entry point (`toolGate` is the only verb its settings.json invokes
 * for PreToolUse), so `gitDecide`/`ruleDecide` keep reading the Claude shape unchanged and
 * never learn Bob exists. A no-op for an already-Claude-shaped payload: every field it sets
 * is only filled in when the Claude-named field is absent.
 *
 * Exported for the in-process loss-table rows of tests/unit/hook_gates.test.mjs, which hand
 * Bob's own payload shape to `gitDecide` without a spawn per row.
 */
export function normaliseBobPayload(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const out = { ...payload };
  if (!out.tool_input && payload.input && typeof payload.input === 'object') {
    out.tool_input = payload.input;
  }
  if (!out.tool_name && typeof payload.tool === 'string') out.tool_name = payload.tool;
  if (!out.hook_event_name && typeof payload.event === 'string') out.hook_event_name = payload.event;
  return out;
}

/**
 * Bob's PreToolUse entry carries no matcher, deliberately (host-compat O1, revisited): Bob's
 * tool list drifts (already stale against the 2.1.0+ changelog — `web_fetch`, the Office/
 * IBM-docs tools) and its "regex on the tool name" dialect is otherwise unverified, so
 * `claudeHookGroups` (settings.mjs) does not build one — an allow-list would fail OPEN on a
 * tool it has not seen yet, and a deny-list needs lookahead the regex dialect may not have.
 * So this verb cannot name `git-gate` for one tool and `rule-gate` for another the way
 * Claude's two separate `PreToolUse` matchers do; it is the two fused, dispatched on the
 * PAYLOAD rather than on a matcher: a `command` field is a shell call and gets the git
 * checks, a path field is a write and gets the rule checks. A Context Mode shell call (`code`
 * beside a shell `language`, or a `commands` list: `shellCallsOf`) gets the git checks first,
 * then the rule checks when those pass. Nothing here decides anything
 * the two named gates do not — it only removes the need for a matcher the host does not have.
 */
function toolGate(args) {
  const payload = payloadUnlessBypassed(args, normaliseBobPayload);
  if (payload === false) return 0;
  // Count a skill or subagent call before judging it: Bob and Antigravity run this verb on every
  // tool and Claude/OpenClaude route their `Skill|Agent|Task` matcher here (js/hosts/usage.mjs). Only the
  // COUNT stands down beside a live project install, whose own tool-gate counts the call; the
  // gates below still run once per install, as before.
  // On Antigravity the payload's workspace comes FIRST, as learn's does (final review M5): an agy
  // started from a Claude Code terminal inherits a CLAUDE_PROJECT_DIR that names another project.
  const ws = payload && (payload.workspace_cwd ?? payload.cwd);
  const projectDir = HOST === 'antigravity' && typeof ws === 'string' && path.isAbsolute(ws) ? ws
    : hookProjectDir(payload && payload.cwd);
  recordUse(args.root, payload, undefined, () => usageStandingDown(args.root, projectDir, args.host, 'tool-gate'));
  // A global agy install beside a genuine project one: the project's tool-gate judges this call,
  // with every must-keep check, so the user meets one prompt, not two (`agyProjectJudges`, AGY1).
  if (HOST === 'antigravity' && agyProjectJudges(args.root, projectDir)) return 0;
  const ti = (payload && payload.tool_input) || {};
  // On Antigravity a tool's vocabulary is not known in advance, and a call that carries both a
  // command line and a file (with a body) is judged by both halves, as a Context Mode call is.
  if (typeof ti.command === 'string' && HOST !== 'antigravity') return gitDecide(args, payload);
  // Bob's MCP call carries a command in its JSON arguments (S2): judged as `execute_command`'s is,
  // and the rule checks still run on the rest of the call when it passes.
  const mcp = HOST === 'bob' && payload && payload.tool_name === 'use_mcp_tool' ? bobMcpArguments(ti) : null;
  if (mcp && typeof mcp.command === 'string') {
    const printed = PRINTED;
    const rc = gitDecide(args, { ...payload, tool_input: { ...mcp, command: mcp.command } });
    if (rc !== 0 || PRINTED !== printed) return rc;
  }
  // A Context Mode shell tool carries its commands under other names (`shellCallsOf`). The rule
  // checks still run when those pass, so a `commands` field never takes a write past them.
  if (shellCallsOf(payload).length) {
    const printed = PRINTED;
    const rc = gitDecide(args, payload);
    if (rc !== 0 || PRINTED !== printed) return rc;
  }
  return ruleDecide(args, payload);
}
export const cmdToolGate = guardGate(toolGate, 'tool-gate');
