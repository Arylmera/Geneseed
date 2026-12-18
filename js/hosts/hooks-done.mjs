/**
 * The done gate — Verify Before Asserting's boundary half, at the moment a turn ends (#289).
 *
 * Every other gate sits before an act. This one sits at Stop: a turn that edited files under a
 * project's git root is judged against that project's proof — the checks that must have run AND
 * passed after the last edit. The gate never runs a check itself — the hook path starts no
 * process of its own (ADR 0002) — it reads the turn's own tool calls in the transcript.
 *
 * WHERE THE CHECKS COME FROM (`doneChecksOf`, user decision 2026-10-29: the harness maintains
 * them, not the user). `.geneseed/done-checks.txt` at the git root, when present, is the override:
 * one command per line, and it BLOCKS (a present file that lists nothing switches the gate off for
 * that project). Absent, the checks are INFERRED from the root manifests (`inferDoneChecks`), and
 * an inferred check is ADVISORY: an unproven turn still ends, with a `systemMessage` to the user,
 * a ledger line and a stderr line — never `decision: block`. It stays advisory, with no date: an
 * inferred check is a guess at a project's proof, and only a list the project wrote may block
 * (user decision 2026-11). An inferred check is a GROUP of accepted command forms (`npm test` |
 * `npm run test` | `npm t`), satisfied by any one.
 *
 * THE OTHER ADVISORY: A WEAKENED TEST (Cure the Cause). A turn whose write tools added a skip marker
 * to a test file, or dropped an assertion (`weakenedBy`), gets a `[done-gate] advisory` line in the
 * same `systemMessage`. It needs no checks and never blocks, and `--no-done-gate` silences it as
 * it silences the inferred advisory: `cmdLearn` does not call this module at all then. On a Write
 * the old text comes from the transcript line's `toolUseResult.originalFile` (a string on an
 * update, null on a create, seen in real transcripts 2026-11); without it the text reads as new.
 *
 * WHY IT RIDES `learn` AND NOT A VERB OR A FLAG OF ITS OWN (ADR 0010). The machine-wide shim is
 * last-writer-wins: an older `geneseed-hook` would refuse a new verb or flag, and the Stop
 * command's `|| exit 0` would then skip learning too, silently. Arming on a project FILE keeps
 * every emitted settings file byte-identical, so a stale shim only means "no done gate".
 * The ONE flag is the off switch, `--no-done-gate` (user decision 2026-10-18): it is emitted
 * only on an install built with the gate off, so armed settings stay byte-identical — but on
 * such an install a stale shim refuses the flag and that install loses LEARNING too, not just a
 * gate it already switched off. Hence "run rebuild-all before switching it off" (exclusions.md).
 *
 * WHY STDOUT JSON AND NOT EXIT 2. The emitted Stop command ends in `|| exit 0`, which swallows
 * a 2. `{"decision":"block"}` on exit 0 is the one signal that survives the existing wiring.
 * Allowing prints NOTHING — on Stop a stray stdout byte is read as a verdict. The advisory prints
 * `{"systemMessage":…}` alone: Claude Code shows it to the user as a warning and the stop goes
 * ahead (code.claude.com/docs/en/hooks.md, "JSON output"; not seen live — no gate here runs a
 * model turn). `hookSpecificOutput.additionalContext` would reach the model, but it continues the
 * turn under the same loop guard as a block — a block in all but name — so the model learns of
 * inferred checks from `doneLine`, in the SessionStart context, instead.
 *
 * WHAT COUNTS (shortcut: write tools only; a shell `sed -i` or redirect is not an edit here —
 * seeing every one would need `git status`, a spawn; the rule gate reads the common forms for
 * `protected-checks.txt`, but a turn is judged on what it wrote, which a command line cannot prove):
 *   - an edit is a Write/Edit/NotebookEdit/MultiEdit whose target is under the project root and
 *     whose result is not an error (a denied write changed nothing);
 *   - a pass is a Bash/PowerShell call whose command contains one of the check's forms UNPIPED (a pipe
 *     takes the exit code of its last stage: `npm test | tail` exits 0 on a red suite), not MASKED
 *     after it (`|| true`, `; exit 0` — see `runsUnpiped`), compared after `normalizeRun` takes
 *     `npm --prefix <project>`, `git -C <project>` and `--test-concurrency N` off both sides, and whose
 *     result is not `is_error` — every non-zero exit, denial and timeout carries it (checked on
 *     14 000+ real Claude Code results, 2026-10-17);
 *   - a BACKGROUND run (`run_in_background: true`, or moved there after its foreground timeout)
 *     is pending, not passed: its result is `is_error` false, with
 *     `toolUseResult.backgroundTaskId` set (or, in a sub-agent's transcript, only the host's
 *     `BACKGROUNDED` text) — it says the command STARTED. It passes only when a later task notification names its tool-use id with
 *     `<status>completed</status>` and `completed (exit code 0)` (`notificationText`); any other
 *     status or code leaves it owed. Before this, 76 of 112 accepted passes in 30 days of real
 *     transcripts here were launches. The pass is still placed by the CALL: a launch before the
 *     last edit proves nothing, even when it completes after it. A stop with AT LEAST ONE owed
 *     check pending so is not blocked (`done-gate-pending`, F6): a block there was followed by the
 *     cap, and the continuation the notification starts, when the host resumes the agent, judges
 *     every owed check (`doneGate`).
 *
 * WHY IT DID NOT COUNT (F6, review 2026-12-18: 18 of 21 bounces ended unproven). Each owed check in
 * a block, an advisory or a pending notice carries its reason (`whyNotCounted`, words in
 * `NOT_COUNTED`, ./done-checks.mjs): ran before the last edit, masked, piped, skipped, pending,
 * failed or never ran; the ledger line records the classes (`why`). All from the turn already read.
 *
 * READ FROM THE END. Only the current turn matters, so the transcript is read
 * backward in growing windows (`tailReader`) until the turn's opening prompt is inside one; a
 * turn longer than every window falls back to the whole file. Never judged on a truncated turn:
 * a window without a prompt answers "read more", not "no edit". A task notification is no prompt:
 * Claude Code writes it as a `type: "user"` line whose text opens `<task-notification>` (4 258
 * such lines in this machine's transcripts, 2026-11), and as a prompt it would open a new turn
 * and hide the edit before it. So a turn now spans every continuation a notification drives, up
 * to the last HUMAN prompt, and so does the cap's count. The cost follows: in a long session that
 * a stream of notifications kept going, `tailReader` may read back that far, up to the whole
 * file, so a Stop's read is no longer constant. It is bounded by the file, never by the session's
 * age alone.
 *
 * THE CAP (`nextBlock`). Counted per CONTINUATION: a task notification since the last block starts
 * a new one. Inside one, a Stop is blocked again only when an edit landed since the last block or
 * an owed check's background verdict changed (pending -> failed), and at most 3 times; a Stop past
 * that ends the turn and leaves a `done-gate-cap` ledger line, so a gate that cries wolf gets
 * found. Over the whole human turn, across continuations, at most 10 blocks (`TURN_BLOCKS`):
 * past it no notification, verdict or edit blocks again until the next human prompt, and the
 * stderr line says the total ceiling was reached. The count lives in a per-session file under the install; without one,
 * `stop_hook_active` (true when this Stop follows a block) ends the turn at once.
 *
 * ONE BOUNCE PER TURN ON CLAUDE CODE (review 2026-12, C2: 670 of 781 ledger lines were these
 * bounces). A turn the record shows bounced once (`CLAUDE_TURN_BLOCKS`) is not sent back again,
 * whatever edit, notification or verdict came since: the Stop ends it with a `systemMessage`
 * naming what is still unproven, a `done-gate-cap` ledger line and the stderr line. The bounce
 * itself prints the owed checks as one `&&` line (`runLine`), so one shell call, in the foreground
 * or the background, proves them all. `nextBlock` and its bounds stay as written for Antigravity.
 *
 * ANTIGRAVITY (`--host antigravity`, agy 1.5.20, measured 2026-11). Its Stop is lifted to Claude's
 * names by `cmdLearn`, and its transcript (`transcript_full.jsonl`, steps, not messages) is read by
 * `antigravityTurn` (./transcript-antigravity.mjs), handed in on that host alone
 * (`antigravityTurnWith`). A result there is text with no `is_error`, so a shell call passes only
 * when agy's own result header says exit code 0 and no TAP or npm failure line follows (`runPassed`),
 * and a write landed unless its step's status is `ERROR`. No background run is known there: a run agy moved
 * to the background has no exit header yet, so it is no pass. The loop guard: agy's
 * `continuationActive` stayed false through about 20 forced continues, so the `active` flag of the
 * cap is `executionNum > 0` (it counts the host's continues, 0 to 10, and starts at 0 again when
 * a sub-agent's message wakes the agent). The cap's turn key is the conversation (`session_id`) and a
 * hash of `lastUserInput` with the opening USER_INPUT's `step_index`, so a restart at 0 in the same
 * turn finds the record, and the record decides, while the same words sent again are a new turn.
 * No task notification exists there, so `notes` stays 0 and a turn's ceiling is CAP_BLOCKS (3) per
 * prompt, never a fresh count per continuation. With no writable cap file (or no install) nothing is
 * on record, so a wake that restarts at 0 may block once more: bounded by the host's wakes, not
 * driven by the gate. A block answers only a Stop whose `terminationReason` is `NO_TOOL_CALL`, the
 * one value measured (a turn that ended on its own); a cancelled or failed turn is never sent back. A block is `{"decision":"continue","reason"}`, the one verdict that re-enters agy's loop;
 * the advisory, which agy's protojson Stop cannot carry as `systemMessage`, goes to stderr. A
 * sub-agent runs as its own conversation with its own Stop and transcript, and its `lastUserInput`
 * is empty (two real `invoke_subagent` runs): it is judged on that transcript like any turn, with
 * no USER_INPUT step there, so the whole transcript is its turn (controller ruling I4).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { printOut as out, printErr as err } from '../lib/fs.mjs';
import { within } from '../lib/paths.mjs';
import { gitRootOf } from '../core/gitref.mjs';
import { recordGate } from './hooks-gate.mjs';
import { ADVISORY_VERB, DONE_GATE_DIR } from './hosts.mjs';
import { DONE_LIST, editPairs, isTestPath, splitLines, tailReader, weakenedBy } from './hooks-prims.mjs';
import { doneChecksOf, listsAny, sectionOf, withReasons } from './done-checks.mjs';

const EDIT_TOOLS = new Set(['Write', 'Edit', 'NotebookEdit', 'MultiEdit']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

/** True when `command` runs `line` as a whole command, unpiped and unmasked: `runForm` says `run`. */
export function runsUnpiped(command, line) {
  return runForm(command, line) === 'run';
}

/**
 * How `command` runs `line` (F6): `run` when it runs it as a whole command with no pipe after it in
 * the same segment, else `piped` or `masked` for an attempt that does not count, else null (no
 * attempt). `piped` wins over `masked` when one attempt is both; any `run` attempt wins.
 * A segment ends at `&&`, `||`, `;` or a newline; a single `|` before that end is a pipe. The
 * check must open a segment (the start, or right after one of those separators) and be followed
 * by the end, whitespace or a separator, never by more of a word (`npm run lint:fix` does not
 * prove `npm run lint`); a match inside a quoted string (`-m "ran npm test"`) is text, not a run.
 * A run whose exit code is MASKED is not a run either: `npm test || true`, `npm test; true`,
 * `npm test; exit 0` all exit 0 on a red suite, so `is_error` stays false. Masked means a `||`
 * anywhere after the check (any right-hand side, even an honest `|| exit 1`), or a `;`/newline
 * followed by `true`, `:`, `exit 0` or a bare `exit` (bash passes `$?` on, but PowerShell's bare
 * `exit` is 0, so it must count). `&&` masks nothing (a red check stops the
 * chain), so `npm test && echo ok` still passes.
 * Whitespace is collapsed on both sides. shortcut: the shell is not parsed — a prefix such as
 * `sudo`/`time`/`env X=1`, a subshell, or a `|` inside a quoted argument after the check all read
 * as "not run", and so does a `||` inside a quoted argument after the check. Every approximation
 * of the command line above refuses a pass, so the gate errs toward a reminder. That says nothing
 * of the call's mode: a `run_in_background` launch is judged by its completion, not here
 * (`missingOf`). One known opening the other way remains:
 * `npm test; npm run lint` passes both, though `;` lets a green lint hide a red test (the line's
 * exit code is the last command's). Kept so a chained proof line still counts; upgrade by
 * requiring `&&` between checks if that opening is ever seen in a real transcript.
 */
export function runForm(command, line) {
  const cmd = String(command).replace(/[ \t]+/g, ' ');
  let seen = null;
  for (let i = cmd.indexOf(line); i !== -1; i = cmd.indexOf(line, i + 1)) {
    const next = cmd[i + line.length];
    if (next !== undefined && !/[\s;&|]/.test(next)) continue;
    const head = cmd.slice(0, i);
    // Not after `||`: `true || npm test` never runs the check.
    if (!/(^|&&|(?<!\|)\|(?!\|)|;|\n) ?$/.test(head.replace(/\|\| ?$/, '\u0000'))) continue;
    let quote = '', esc = false;
    for (const ch of head) {
      if (esc) esc = false;
      else if (ch === '\\' && quote !== "'") esc = true;
      else if (quote) { if (ch === quote) quote = ''; }
      else if (ch === '"' || ch === "'") quote = ch;
    }
    if (quote) continue;
    const rest = cmd.slice(i + line.length);
    let piped = false;
    for (let j = 0; j < rest.length; j += 1) {
      const two = rest.slice(j, j + 2);
      if (two === '&&' || two === '||' || rest[j] === ';' || rest[j] === '\n') break;
      if (rest[j] === '|') { piped = true; break; }
    }
    // MASKED when the line's exit status is not the check's: a `||` after it; behind `;` or a
    // newline, a command that always succeeds (`true`, `:`, `exit`, and `echo`/`printf`, as in
    // the common `npm test; echo "exit: $?"`, which exits 0 on a red suite); or a trailing lone
    // `&`, which backgrounds the check. A real next command is not a mask, and `&&` keeps the status.
    const masked = /\|\||[;\n] ?(?:true|:|exit(?: 0)?|(?:echo|printf)(?: [^;&|\n]*)?)(?= ?(?:$|[;&|\n]))|(?<!&)& ?$/.test(rest);
    if (!piped && !masked) return 'run';
    seen = piped ? 'piped' : seen || 'masked';
  }
  return seen;
}

/**
 * `command` with the flags that name WHERE a check runs, or how many workers run it, taken out,
 * so a check line and the command that proves it compare on what is tested (user decision
 * 2026-11-14: workers in worktrees ran `npm --prefix <worktree> run lint` and the suite at the
 * default concurrency, all green, and the gate blocked them). Applied to both sides before the
 * prefix match (`groupPasses`). Removed, and nothing else:
 *   - `--prefix <dir>` / `--prefix=<dir>` in a segment opened by `npm`, before any `--`;
 *   - `-C <dir>` right after `git` (its global options only, so `make -C` and `tar -C` stay);
 *   - `--test-concurrency=N` / `--test-concurrency N` (N digits) in a `node` segment holding `--test`.
 * A `<dir>` is removed only when `sameProject(dir)` says it names the judged project (`projectDir`):
 * a check run in another project still counts as not run. Separators (`&&`, `||`, `|`, `;`,
 * newlines) are kept as they stand, so the piping and masking rules of `runsUnpiped` read the
 * same line. shortcut: a segment is tokenized on spaces with quoted runs kept whole; a segment
 * left unchanged keeps its text byte for byte. Pure: the plugin twin is a copy.
 */
export function normalizeRun(command, sameProject) {
  const cmd = String(command).replace(/[ \t]+/g, ' ');
  return cmd.split(/(&&|\|\||[|;\n])/).map((seg, k) => {
    if (k % 2) return seg;
    const toks = seg.trim().match(/(?:"[^"]*"|'[^']*'|[^ "']|["'])+/g);
    if (!toks) return seg;
    const [tool] = toks;
    const test = tool === 'node' && toks.includes('--test');
    const out = [tool];
    let opts = true;
    for (let i = 1; i < toks.length; i += 1) {
      const t = toks[i];
      if (t === '--') opts = false;
      if (opts && tool === 'npm') {
        if (t === '--prefix' && i + 1 < toks.length && sameProject(toks[i + 1])) { i += 1; continue; }
        if (t.startsWith('--prefix=') && sameProject(t.slice(9))) continue;
      }
      if (tool === 'git' && out.length === 1 && t === '-C' && i + 1 < toks.length && sameProject(toks[i + 1])) { i += 1; continue; }
      if (opts && test) {
        if (/^--test-concurrency=\d+$/.test(t)) continue;
        if (t === '--test-concurrency' && /^\d+$/.test(toks[i + 1] ?? '')) { i += 1; continue; }
      }
      out.push(t);
    }
    if (out.length === toks.length) return seg;
    return `${seg.startsWith(' ') ? ' ' : ''}${out.join(' ')}${seg.endsWith(' ') ? ' ' : ''}`;
  }).join('');
}

/**
 * The `sameProject` of `normalizeRun` for the project at `root`, a dir resolved against `cwd`:
 * true only when it is the judged root ITSELF (real paths, so a junction or symlink to it counts;
 * case-blind on Windows). The root may be a linked worktree. A sibling worktree or the main checkout
 * of the same repository is false (user ruling 2026-11-14): a run there never saw this tree's
 * edits. So are a subfolder, another repository, and a dir that does not exist. shortcut: a Git
 * Bash path (`/c/Users/...`) does not resolve to a drive path here, so it reads as another
 * project — the closed direction.
 */
export function projectDir(root, cwd) {
  const key = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  let me;
  try { me = key(realpathSync(root)); } catch { return () => false; }
  return (dir) => {
    const bare = /^(["'])(.*)\1$/.exec(dir)?.[2] ?? dir;
    if (!bare) return false;
    try { return key(realpathSync(path.resolve(cwd, bare))) === me; } catch { return false; }
  };
}

/**
 * True when `command` proves the check group `g`: one of its forms runs unpiped and unmasked
 * (`runsUnpiped`), and — when the group names `refuse`, the flags that skip the tests
 * (`mvn install -DskipTests`, `gradle build -x test`, `cargo test --no-run`) — some unpiped
 * segment opening with a form carries none of them. Both sides go through `normalizeRun` first;
 * without `sameProject` no `--prefix`/`-C` dir counts, so only the concurrency flag goes.
 * shortcut: segments split on `&&`, `||`, `;` and newlines without reading quotes; a quoted
 * separator only makes a refusal more likely.
 */
export function groupPasses(command, g, sameProject = () => false) {
  const run = normalizeRun(command, sameProject);
  const forms = g.forms.map((f) => normalizeRun(f, sameProject));
  if (!forms.some((f) => runsUnpiped(run, f))) return false;
  if (!g.refuse) return true;
  return run.split(/&&|\|\||;|\n/).map((s) => s.trim())
    .some((s) => !s.includes('|') && !g.refuse.test(s)
      && forms.some((f) => s === f || s.startsWith(`${f} `)));
}

/**
 * How `command` stands to the check group `g` (F6): `run` when it proves it (`groupPasses`), else
 * `skipped` when a form runs but every such segment carries a refused flag, else `piped` or
 * `masked` (`runForm`), else null: no attempt at all.
 */
export function groupWhy(command, g, sameProject = () => false) {
  if (groupPasses(command, g, sameProject)) return 'run';
  const run = normalizeRun(command, sameProject);
  const why = g.forms.map((f) => runForm(run, normalizeRun(f, sameProject)));
  if (why.includes('run')) return 'skipped';
  return why.includes('piped') ? 'piped' : why.includes('masked') ? 'masked' : null;
}

const NOTE_OPEN = '<task-notification>';

/**
 * The openings of a block's feedback, should the host write it back as a user line. As a prompt
 * it would open a new turn: the cap's `opening` would change, the record would count as none, and
 * the turn's edit would fall before the judged turn. UNVERIFIED: no blocked Stop or SubagentStop
 * exists in any transcript on this machine (2026-11), so the host's real feedback line is unseen.
 * Both guesses are kept: Claude Code's `Stop hook feedback` label, and the gate's own reason.
 */
const REASON_OPEN = 'Geneseed (Verify Before Asserting)';
const FEEDBACK_OPENS = ['Stop hook feedback', 'SubagentStop hook feedback', REASON_OPEN];

/**
 * The text of a background task's notification, or null. Claude Code writes it twice: as a
 * `queued_command` attachment (`attachment.prompt`, a string; 174 of them here are objects, not
 * notifications) and as a `type: "user"` line holding the same text. `queue-operation` lines carry
 * it a third time and are not read.
 *
 * In a SUB-AGENT's transcript the user line opens on the host's preamble instead
 * (`[SYSTEM NOTIFICATION - NOT USER INPUT]…`, then the tag), carries `origin.kind:
 * "task-notification"`, and on several versions has no `queued_command` copy beside it (615 such
 * lines here, Claude Code 2.1.292 to 2.1.328, 2026-11). Read as no notification, a green background
 * suite in a worker was never credited. So a user line whose tag follows a preamble counts when the
 * host marks it: its `origin`, or that preamble's own opening. The text from the tag on is returned,
 * so `notified` reads the same block either way. Only the host writes a user line, so neither mark
 * is the agent's text.
 */
const HOST_PREAMBLE = '[SYSTEM NOTIFICATION';
function notificationText(obj) {
  let t = null;
  if (obj.type === 'attachment') {
    const a = obj.attachment;
    if (a && a.type === 'queued_command') t = a.prompt;
  } else if (obj.type === 'user') {
    const c = obj.message && obj.message.content;
    t = typeof c === 'string' ? c
      : Array.isArray(c) && c.length === 1 && c[0] && c[0].type === 'text' ? c[0].text : null;
  }
  if (typeof t !== 'string') return null;
  if (t.trimStart().startsWith(NOTE_OPEN)) return t;
  const at = obj.type === 'user' ? t.indexOf(`\n${NOTE_OPEN}`) : -1;
  const marked = (obj.origin && obj.origin.kind === 'task-notification') || t.trimStart().startsWith(HOST_PREAMBLE);
  return at >= 0 && marked ? t.slice(at + 1) : null;
}

/**
 * `[tool-use id, proven]` for one notification: proven only when its FIRST `<status>` is
 * `completed` and the notification ENDS `completed (exit code 0)</summary></task-notification>`.
 * The summary quotes the call's `description` (or, without one, its command: both seen here,
 * 2026-11), which the agent writes freely, so a match anywhere else — a description holding
 * `completed (exit code 0)</summary>` on a call that exited 1 — would be the agent's own text.
 * The host's status tag precedes the summary, so the first one is the host's.
 */
function notified(text) {
  const id = /<tool-use-id>([^<]+)<\/tool-use-id>/.exec(text);
  if (!id) return null;
  const status = /<status>([^<]*)<\/status>/.exec(text);
  return [id[1].trim(), Boolean(status) && status[1] === 'completed'
    && /completed \(exit code 0\)<\/summary>\s*<\/task-notification>\s*$/.test(text)];
}

/**
 * The text Claude Code gives a call that runs on in the background: started so
 * (`run_in_background`), or moved there after its foreground timeout. A sub-agent's transcript
 * records no `toolUseResult` at all (none on any line of one read here, 2026-11), so a call MOVED
 * to the background — `run_in_background` absent from its input — shows only in this text. A
 * command that prints such a line itself reads as pending: an owed check, never a false pass.
 */
const BACKGROUNDED = /^(?:Command running in background with ID: |Command was moved to the background |Command did not complete within [^.\n]{0,40}? and was moved to the background)/;
const resultText = (b) => (typeof b.content === 'string' ? b.content
  : Array.isArray(b.content) && b.content[0] && typeof b.content[0].text === 'string' ? b.content[0].text : '');

/**
 * A user line that opens a turn: the user typed it, it is not a tool result, a meta note or a task notification.
 * Exported for ./agent-runs.mjs, which counts the same turn the gate judges.
 */
export function isPrompt(obj, sidechain = false) {
  if (obj.type !== 'user' || obj.isMeta || (obj.isSidechain && !sidechain)) return false;
  if (notificationText(obj)) return false;
  const c = obj.message && obj.message.content;
  const t = typeof c === 'string' ? c
    : Array.isArray(c) && c.length === 1 && c[0] && c[0].type === 'text' ? c[0].text : null;
  if (typeof t === 'string' && FEEDBACK_OPENS.some((p) => t.trimStart().startsWith(p))) return false;
  if (typeof c === 'string') return true;
  return Array.isArray(c) && c.length > 0 && !c.some((b) => b && b.type === 'tool_result');
}

/**
 * The current turn in transcript TEXT: its tool calls in order, each result's `is_error`, and the
 * old text the host recorded for a write. `whole` false means the text is only the file's tail:
 * with no prompt in it the turn may start earlier, so the answer is null ("read more") — a turn
 * judged from its middle could miss its edit and wrongly pass.
 *
 * `sidechain` true reads a SUB-AGENT's own transcript (`agent_transcript_path` on SubagentStop).
 * Every message line there carries `isSidechain: true` — seen in 300 of 300 transcripts under
 * `~/.claude/projects/<p>/<session>/subagents/` here (2026-11) — and the turn opens on ONE user
 * line, the Agent call's prompt as a string; the `isMeta` system reminder after it opens nothing.
 * Read as a main transcript, it would hold no prompt and no call, and every sub-agent would pass.
 * `cwd` is the last `cwd` the turn's lines name: a sub-agent's is its own (its worktree), where
 * the payload's `cwd` is its parent's.
 */
function turnOf(transcript, whole, sidechain = false) {
  const entries = [];
  for (const line of splitLines(transcript)) {
    if (!line.trim()) continue;
    try { entries.push(JSON.parse(line)); } catch { /* a torn last line is not evidence */ }
  }
  let start = -1;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (isPrompt(entries[i], sidechain)) { start = i + 1; break; }
  }
  if (start === -1) {
    if (!whole) return null;
    start = 0;
  }
  // Which turn this is, for the block cap's state: the prompt line's `uuid`, else its text.
  const first = entries[start - 1];
  const opening = !first ? '' : typeof first.uuid === 'string' ? first.uuid
    : JSON.stringify(first.message && first.message.content).slice(0, 300);
  const calls = [];                      // tool_use blocks, in order
  const results = new Map();             // tool_use_id -> is_error
  const originals = new Map();           // tool_use_id -> the file before a Write
  const background = new Set();          // tool_use_id of a run_in_background launch
  const finished = new Map();            // tool_use_id -> its notification proved it
  let cwd = null;
  // Distinct notifications in the turn, by text: the host writes each twice (an attachment and a
  // user line holding the same text), and a set counts it once. The cap reads its size.
  const notes = new Set();
  // The turn's last assistant text: a relay's report opens with `STATUS: RELAY` (doneGate).
  let lastText = '';
  for (const obj of entries.slice(start)) {
    if (obj.isSidechain && !sidechain) continue;
    if (typeof obj.cwd === 'string' && obj.cwd) cwd = obj.cwd;
    const note = notificationText(obj);
    const said = note && notified(note);
    if (note) notes.add(note.trim());
    // The last notification wins: an agent's task may notify more than once.
    if (said) finished.set(said[0], said[1]);
    const content = obj.message && obj.message.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'text' && obj.type === 'assistant' && typeof b.text === 'string' && b.text.trim()) {
        lastText = b.text;
      } else if (b.type === 'tool_use') {
        calls.push(b);
        if (b.input && b.input.run_in_background === true) background.add(b.id);
      } else if (b.type === 'tool_result') {
        results.set(b.tool_use_id, b.is_error === true);
        const before = obj.toolUseResult && obj.toolUseResult.originalFile;
        if (typeof before === 'string') originals.set(b.tool_use_id, before);
        if ((obj.toolUseResult && obj.toolUseResult.backgroundTaskId) || BACKGROUNDED.test(resultText(b))) {
          background.add(b.tool_use_id);
        }
      }
    }
  }
  return { calls, results, originals, background, finished, cwd, opening, notes: notes.size, lastText };
}

/**
 * The git roots a sub-agent's landed writes fall under, in first-write order: each target's own
 * root (`gitRootOf` of its folder), so a worker in `.claude/worktrees/x` is judged as its own
 * project, against its own list. A target outside every repository is no project's.
 */
function editRoots({ calls, results }, cwd) {
  const roots = [];
  const byDir = new Map();
  for (const c of calls) {
    if (!EDIT_TOOLS.has(c.name) || results.get(c.id) === true) continue;
    const p = c.input && (c.input.file_path || c.input.notebook_path || c.input.path);
    if (typeof p !== 'string' || !p) continue;
    const dir = path.dirname(path.resolve(cwd, p));
    if (!byDir.has(dir)) byDir.set(dir, gitRootOf(dir));
    const root = byDir.get(dir);
    if (root && !roots.includes(root)) roots.push(root);
  }
  return roots;
}

/** The target of a landed write under `root`, absolute, or null. A denied write changed nothing. */
function editTarget(c, results, root, cwd) {
  if (!EDIT_TOOLS.has(c.name) || results.get(c.id) === true) return null;
  const p = c.input && (c.input.file_path || c.input.notebook_path || c.input.path);
  if (typeof p !== 'string' || !p) return null;
  const abs = path.resolve(cwd, p);
  return within(abs, root) ? abs : null;
}

/** The turn's weakened tests, one `path (labels)` entry per file, the path relative to `root`. */
function weakenedTests({ calls, results, originals }, root, cwd) {
  const byFile = new Map();
  for (const c of calls) {
    const abs = editTarget(c, results, root, cwd);
    if (!abs) continue;
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (!isTestPath(rel)) continue;
    const hits = weakenedBy(editPairs(c.input, originals.get(c.id)));
    if (hits.length) byFile.set(rel, new Set([...(byFile.get(rel) || []), ...hits]));
  }
  return [...byFile].map(([rel, hits]) => `${rel} (${[...hits].join(', ')})`);
}

/**
 * The decision, over transcript TEXT: the checks that have not passed since the turn's last
 * edit, or [] when the turn may end (no edit, or every check passed after it); null when `whole`
 * is false and the tail holds no prompt (`turnOf`). Exported for the unit tier — a transcript is
 * text no CLI cell can vary cheaply. A check is a line (one form) or a `{ label, forms }` group;
 * the answer lists labels. `list` is an array of checks, or `{ checks, sections }` as
 * `doneChecksOf` gives it (`owedSince`). `sidechain` reads a sub-agent's transcript (`turnOf`).
 */
export function doneDecide(transcript, list, root, cwd = root, whole = true, sidechain = false) {
  const turn = turnOf(transcript, whole, sidechain);
  return turn && missingOf(turn, owedSince(turn, list, root, cwd).owed, root, cwd);
}

/** `weakenedTests` over transcript TEXT, for the unit tier: `doneDecide`'s other question. */
export const weakenedIn = (transcript, root, cwd = root) => weakenedTests(turnOf(transcript, true), root, cwd);

/**
 * What the turn's edits owe: `owed`, `label -> { group, at }`, where `at` is the index of the LAST
 * edit that owes the check (its proof must run after that one), and `last`, the index of the last
 * edit that owes anything (-1: none). Each edit owes its section's checks (`sectionOf`), else the
 * defaults; an edit in an empty section owes nothing and moves no window. The order is the file's:
 * defaults, then each section's, a label owed twice listed once. With no sections every edit owes
 * every default, so each `at` is the turn's last edit: the gate as it was before sections.
 */
function owedSince({ calls, results }, list, root, cwd) {
  const { checks, sections } = Array.isArray(list) ? { checks: list, sections: [] } : list;
  const asGroup = (c) => (typeof c === 'string' ? { label: c, forms: [c] } : c);
  const defaults = checks.map(asGroup);
  const scoped = (sections || []).map((s) => ({ globs: s.globs, checks: s.checks.map(asGroup) }));
  const at = new Map();
  let last = -1;
  calls.forEach((c, i) => {
    const abs = editTarget(c, results, root, cwd);
    if (!abs) return;
    const s = scoped.length ? sectionOf(scoped, path.relative(root, abs).split(path.sep).join('/')) : null;
    const owes = s ? s.checks : defaults;
    if (owes.length) last = i;
    for (const g of owes) at.set(g.label, { group: g, at: i });
  });
  const owed = new Map();
  for (const g of [...defaults, ...scoped.flatMap((s) => s.checks)]) {
    if (at.has(g.label) && !owed.has(g.label)) owed.set(g.label, at.get(g.label));
  }
  return { owed, last };
}

/**
 * The cap's edit key: the id of the latest edit that owes anything across the judged roots
 * (`owedSince`'s `last`), or null. An edit in an empty section is no reason to block again.
 */
function lastOwingId({ calls }, judged) {
  const last = Math.max(-1, ...judged.map((r) => r.since.last));
  return last === -1 ? null : calls[last].id;
}

/**
 * Why each of the `missing` labels did not count (F6), `label -> class` of `NOT_COUNTED`
 * (./done-checks.mjs), from the turn already read: no file, no model. The last call after the edit
 * that owes the check and attempts it decides: a background launch with no completion is
 * `pending`, one that completed with anything but exit 0 or a red foreground run is `failed`, an
 * attempt that does not count is `piped`, `masked` or `skipped` (`groupWhy`). With none after the
 * edit, an attempt before it is `stale`, else `never`. A call with no result yet is no attempt.
 */
function whyNotCounted({ calls, results, background, finished }, owed, missing, root, cwd) {
  const same = projectDir(root, cwd);
  const why = new Map();
  for (const label of missing) {
    const { group, at } = owed.get(label);
    let after = null;
    let before = false;
    calls.forEach((c, i) => {
      const command = SHELL_TOOLS.has(c.name) && c.input && c.input.command;
      if (typeof command !== 'string' || !results.has(c.id)) return;
      const form = groupWhy(command, group, same);
      if (!form) return;
      if (i <= at) { before = true; return; }
      if (form !== 'run') after = form;
      // A refused call started nothing, background or not: no notification will judge it.
      else if (results.get(c.id) === true) after = 'failed';
      else if (background.has(c.id)) after = !finished.has(c.id) ? 'pending' : finished.get(c.id) ? after : 'failed';
    });
    why.set(label, after || (before ? 'stale' : 'never'));
  }
  return why;
}

/**
 * `whyNotCounted` over transcript TEXT, for the unit tier: `label -> class` for every check the
 * turn still owes (`doneDecide`'s answer), in its order.
 */
export function doneReasons(transcript, list, root, cwd = root) {
  const turn = turnOf(transcript, true);
  const { owed } = owedSince(turn, list, root, cwd);
  return whyNotCounted(turn, owed, missingOf(turn, owed, root, cwd), root, cwd);
}

/** The owed labels with no pass after the edit that owes them, in `owed`'s order. */
function missingOf({ calls, results, background, finished }, owed, root, cwd) {
  const passed = new Set();
  const same = projectDir(root, cwd);
  calls.forEach((c, i) => {
    const command = SHELL_TOOLS.has(c.name) && c.input && c.input.command;
    // A call with no result yet (the host has not flushed it) is not a pass.
    if (typeof command !== 'string' || results.get(c.id) !== false) return;
    // A background launch's result only says it started: its notification is the verdict.
    if (background.has(c.id) && finished.get(c.id) !== true) return;
    for (const [label, { group, at }] of owed) if (i > at && groupPasses(command, group, same)) passed.add(label);
  });
  return [...owed.keys()].filter((l) => !passed.has(l));
}

// ---- Antigravity ---------------------------------------------------------------------------
let AGY_TURN = null;
/** Antigravity's transcript reader (`antigravityTurn`), handed in on `--host antigravity` only. */
export function antigravityTurnWith(fn) { AGY_TURN = typeof fn === 'function' ? fn : null; }

/**
 * An agy transcript's turn in the shape `missingOf` reads, or null for a tail with no prompt.
 * Each call gets an id of its own (its step and place). A call with no result yet has no entry in
 * `results`: a shell call there is no pass, and a write there counts as landed (the closed side).
 */
function agyTurnOf(text, whole, lastUserInput) {
  const t = AGY_TURN(text, process.platform, whole);
  if (!t) return null;
  const calls = [];
  const results = new Map();
  t.calls.forEach((c, i) => {
    const id = `agy-${c.step}-${i}`;
    calls.push({ id, name: c.name, input: c.args });
    if (c.result !== null) results.set(id, !c.ok);
  });
  const key = `${typeof lastUserInput === 'string' ? lastUserInput : t.prompt}\u0000${t.promptStep}`;
  return { calls, results, originals: new Map(), background: new Set(), finished: new Map(), cwd: null,
    opening: `agy:${createHash('sha256').update(key).digest('hex').slice(0, 32)}`, notes: 0,
    lastText: typeof t.lastText === 'string' ? t.lastText : '' };
}

// ---- the block cap -------------------------------------------------------------------------
// A block may repeat within a continuation, but only when it can change something: an edit landed
// since the last block (the agent is working, and its new edit owes the proof again) or a
// background verdict changed, and fewer than CAP_BLOCKS blocks were given in this continuation. A
// repeat with neither is the agent saying it will
// not run the checks, and blocking it again only spins (Claude Code itself ends a run of 8 Stop
// continuations, reset by a tool call — too late to be the gate's bound).
const CAP_BLOCKS = 3;
// The ceiling over a whole human turn, across its continuations. Each notification restarts the
// per-continuation count, so without it a red suite relaunched in the background loops for ever:
// it fails (a notification: new count, block), the relaunch turns the verdict back to pending
// (block), and again — a full suite run per cycle. Reset only by a new human prompt.
const TURN_BLOCKS = 10;
// Claude Code's ceiling over a whole human turn, checked before `nextBlock`: one bounce. A later
// Stop in the turn ends it with an advisory naming what is still unproven.
const CLAUDE_TURN_BLOCKS = 1;
const CAP_DIR = DONE_GATE_DIR;

/**
 * The owed checks as one command line per project, ready for one shell call: each project's
 * missing checks in the list's order, joined by `&&` (a red check stops the chain, so the line's
 * exit code is every check's, and `runsUnpiped` counts each one). `rows` are `{ root, missing }`;
 * a `root` (several projects) prefixes its line with where it runs. The gate judges a background
 * call by its completion, so the whole line may run in the background.
 */
export function runLine(rows) {
  return rows.filter((r) => r.missing.length)
    .map((r) => `${r.root ? `in ${r.root}: ` : ''}\`${r.missing.join(' && ')}\``).join('; ');
}
const CAP_STALE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The cap's decision, pure: the state to save with a block, or null when the turn ends. `state` is
 * what the last block of this session (and sub-agent) saved, `{ opening, lastEdit, notes, verdict,
 * blocks }`, or null; a different `opening` is another turn, so it counts as none. With no state
 * for this turn, `active` (`stop_hook_active`) alone decides, as before the cap: a Stop that follows
 * a block we have no record of ends the turn. Once a block is on record, the record decides
 * whatever `active` says, so a host that clears the flag mid-turn cannot loop the gate.
 *
 * PER CONTINUATION. A notification opens no turn, so one turn may span many continuations an
 * unattended session's notifications drive. The count is per continuation: a notification since
 * the last block (`notes`, the turn's count of distinct notifications, grew) starts a new one at
 * count 1, so three early blocks cannot spend the cap for the rest of the turn. Inside one
 * continuation the bound is CAP_BLOCKS, and a repeat needs a reason: a new edit, or a changed
 * background `verdict` for an owed check (`pending` -> `failed`), since a failed proof with no new
 * edit must still block.
 */
export function nextBlock(state, { active, opening, lastEdit, notes = 0, verdict = '' }) {
  const mine = state && state.opening === opening ? state : null;
  if (!mine) return active ? null : { opening, lastEdit, notes, verdict, blocks: 1, total: 1 };
  // The ceiling first: no notification and no verdict reopens a turn that has spent it.
  const total = mine.total ?? 0;
  if (total >= TURN_BLOCKS) return null;
  if (notes > (mine.notes ?? 0)) return { opening, lastEdit, notes, verdict, blocks: 1, total: total + 1 };
  if (mine.blocks >= CAP_BLOCKS) return null;
  if (mine.lastEdit === lastEdit && (mine.verdict ?? '') === verdict) return null;
  return { opening, lastEdit, notes, verdict, blocks: mine.blocks + 1, total: total + 1 };
}

/** True when `state` is this turn's record and has spent the per-turn ceiling: `nextBlock`'s first refusal, named. */
export const turnCeilingReached = (state, opening) =>
  Boolean(state && state.opening === opening && (state.total ?? 0) >= TURN_BLOCKS);

/**
 * Each owed check's background state since the edit that owes it (`owedSince`), `label ->
 * 'pending' | 'failed'`: the last background run of one of its forms, launched with no completion
 * seen, or completed with anything but exit 0. A check never run in the background has no entry.
 */
function backgroundOwed({ calls, results, background, finished }, owed, owedLabels, root, cwd) {
  const states = new Map();
  const same = projectDir(root, cwd);
  calls.forEach((c, i) => {
    const command = SHELL_TOOLS.has(c.name) && c.input && c.input.command;
    if (typeof command !== 'string' || results.get(c.id) !== false || !background.has(c.id)) return;
    for (const [label, { group, at }] of owed) {
      if (i <= at || !owedLabels.has(label) || !groupPasses(command, group, same)) continue;
      states.set(label, finished.has(c.id) ? (finished.get(c.id) ? 'passed' : 'failed') : 'pending');
    }
  });
  for (const [l, s] of states) if (s === 'passed') states.delete(l);
  return states;
}

/**
 * The cap's state file, one per session (and sub-agent), under the install's notebook — the
 * store-watch baseline pattern (`./store-watch.mjs`). Read and written only on a Stop with owed
 * checks, so an allowed Stop costs nothing here. Unreadable reads as none. Exported for
 * ./agent-runs.mjs, which reads a finished sub-agent's block count back from it.
 */
export function capFile(install, meta) {
  const key = [meta.session_id, meta.hook_event_name === 'SubagentStop' ? meta.agent_id : null]
    .filter((k) => typeof k === 'string' && k).join('~');
  return key ? path.join(install, CAP_DIR, `${key.replace(/[^\w.~-]/g, '_').slice(0, 160)}.json`) : null;
}
function readCap(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}
function saveCap(file, state) {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(state));
  } catch { return; /* unwritable: the next Stop finds no record, and ends the turn as before the cap */ }
  if (state.blocks !== 1) return;
  // A turn's first block: drop other sessions' stale files, as the baselines do. After the write,
  // and one entry at a time: a file another Stop removed (ENOENT) or holds (EPERM) costs only itself.
  let names = [];
  try { names = readdirSync(path.dirname(file)); } catch { /* nothing to sweep */ }
  for (const n of names) {
    try {
      const old = path.join(path.dirname(file), n);
      if (Date.now() - statSync(old).mtimeMs > CAP_STALE_MS) unlinkSync(old);
    } catch { /* gone or held: the next sweep tries it again */ }
  }
}

/**
 * The Stop-side wrapper `cmdLearn` calls first, on Stop and on SubagentStop. Returns 'block' when
 * it printed a block (the turn goes on, so `learn` must not distil yet); 'advisory' when it
 * handed the advisory text to `say` (the turn ends and learning runs; stdout holds one JSON
 * document, or it stops parsing); null in every other case, with nothing said. `install` is the root `cmdLearn` already derived from `--memory` (null without one), so
 * the ledger lands in the same root its sovereignty check read. `read` is `cmdLearn`'s per-Stop
 * transcript reader, so the distillation after an allow reuses the windows read here. `say` takes
 * the advisory's text in place of printing it: `cmdLearn` joins the change report to it, so Stop's
 * one stdout document carries both (a block is printed here, always alone).
 *
 * SUBAGENTSTOP. The turn judged is the sub-agent's own, from `agent_transcript_path` (no path: not
 * judged, and a stderr line when the cwd's project lists checks, as on Bob). The payload's `cwd`
 * is the PARENT's, so the projects are the git roots of the files the sub-agent wrote
 * (`editRoots`), each judged against its own `doneChecksOf`. A block keeps the sub-agent running
 * with the reason as its next instruction (Claude Code hooks doc, SubagentStop). An advisory is
 * a stderr line and a ledger entry only: nobody sees a sub-agent's `systemMessage`, so it returns
 * null and prints nothing on stdout.
 *
 * @param {(text: string) => void} [say]
 */
export function doneGate(meta, args, install, read = tailReader(), say = (text) => out(`${JSON.stringify({ systemMessage: text })}\n`)) {
  try {
    const sub = meta.hook_event_name === 'SubagentStop';
    // Every ledger line of this Stop names the session it ended (`gateRecord`).
    const inSession = typeof meta.session_id === 'string' ? { session: meta.session_id } : {};
    const cwd = typeof meta.cwd === 'string' && meta.cwd ? meta.cwd : process.cwd();
    const cwdRoot = gitRootOf(cwd);
    if (!sub && !cwdRoot) return null;
    const here = cwdRoot ? doneChecksOf(cwdRoot) : null;
    const listed = Boolean(here && here.blocking && listsAny(here));
    const file = sub ? meta.agent_transcript_path : meta.transcript_path;
    const agy = args.host === 'antigravity';
    if (agy && !AGY_TURN) {
      if (listed) err('[done-gate] the Antigravity transcript reader is not loaded — turn not judged.\n');
      return null;
    }
    // Bob's Stop payload carries no transcript (learn's I2): nothing to judge, and a listed gate
    // says so. Inferred checks stay quiet there: every repo with a manifest would log it.
    if (args.host === 'bob' || typeof file !== 'string' || (sub && !file)) {
      if (listed) {
        err(sub ? '[done-gate] no agent transcript — sub-agent turn not judged.\n'
          : `[done-gate] no transcript${args.host === 'bob' ? ' (bob)' : ''} — turn not judged.\n`);
      }
      return null;
    }
    let turn;
    try {
      turn = read(file, (text, whole) => (agy ? agyTurnOf(text, whole, meta.lastUserInput) : turnOf(text, whole, sub)));
    } catch {
      // No ask tier on Stop: blocking on an unreadable transcript would trap the user.
      if (sub ? listed : listsAny(here)) err('[done-gate] transcript unreadable — turn not judged.\n');
      return null;
    }
    // A relay is a hand-off of unfinished work, not a claim that it is done: the relay gate stopped
    // the worker past its context ceiling (./hooks-relay.mjs), the next worker owes the checks and the
    // parent re-runs them before any merge. Blocking here would cost one more turn at that ceiling.
    // Never on Antigravity: its child ends on a plain Stop with the parent's keys, never a
    // SubagentStop, so `sub` is false there and an agy relay is judged (Gemini review F5, open).
    if (sub && turn && /^\s*STATUS:\s*RELAY\b/.test(turn.lastText || '')) {
      err('[done-gate] STATUS: RELAY — sub-agent turn not judged; the next worker owes the checks.\n');
      return null;
    }
    const at = sub ? turn.cwd || cwd : cwd;
    const judged = (sub ? editRoots(turn, at) : [cwdRoot]).map((root) => {
      const d = root === cwdRoot ? here : doneChecksOf(root);
      const since = owedSince(turn, d, root, at);
      const missing = missingOf(turn, since.owed, root, at);
      // Why each owed check did not count (F6): read only when one is owed, from the turn in hand.
      const why = missing.length ? whyNotCounted(turn, since.owed, missing, root, at) : new Map();
      return { root, ...d, since, missing, why, weakened: weakenedTests(turn, root, at) };
    });
    // One project names nothing; several say whose each entry is.
    const tag = (r) => (judged.length > 1 ? `${r.root}: ` : '');
    const list = (rs) => rs.flatMap((r) => r.missing.map((m) => `${tag(r)}${m}`)).join('; ');
    // The same list with each check's reason (`withReasons`), and the reason classes for the ledger.
    const reasons = (rs) => withReasons(rs.flatMap((r) => r.missing.map((m) => `${tag(r)}${m}`)),
      new Map(rs.flatMap((r) => [...r.why].map(([l, w]) => [`${tag(r)}${l}`, w]))));
    const classes = (rs) => ({ ...inSession, why: [...new Set(rs.flatMap((r) => [...r.why.values()]))].sort() });
    // `--no-test-note`: the line goes, the done checks do not.
    const weakened = args.noTestNote ? [] : judged.flatMap((r) => r.weakened.map((w) => `${tag(r)}${w}`));
    const owed = judged.filter((r) => r.blocking && r.missing.length);
    const inferred = judged.filter((r) => !r.blocking && r.missing.length);
    const who = sub ? 'this sub-agent' : 'this turn';
    // The session's record (`capFile`): the bounce count, and whether the inferred advisory was said.
    const capPath = install ? capFile(install, meta) : null;
    // One JSON document on stdout, whatever the advisories: Stop reads no second one.
    const advise = (...said) => {
      if (weakened.length) {
        // A stable id, not a law number: an advisory is no hook-pinned rule (`HOOK_PINNED`).
        recordGate(install, ADVISORY_VERB, 'cure-the-cause', inSession);
        const line = `[done-gate] advisory — test weakened ${sub ? 'by a sub-agent' : 'this turn'}: ${weakened.join('; ')}`;
        err(`${line}\n`);
        said.push(`${line}. Cure the Cause: fix the code, not the test.`);
      }
      if (sub) return null;
      // agy's Stop reads `{decision, reason}` alone: the advisory is the stderr lines already written.
      if (agy) return null;
      say(said.join(' '));
      return 'advisory';
    };
    // ONCE PER SESSION (review 2026-12, C3b): said at every Stop, the inferred advisory became
    // noise the user scrolled past. The stderr line stays at every Stop; the words and the ledger
    // line come once, flagged `advised` in the session's record. No session id: no record, so every
    // Stop says it, as before. A project's own list blocks instead, and is not reached here.
    const inferredSaid = () => {
      if (!inferred.length) return [];
      err(`[done-gate] advisory${sub ? ' (sub-agent)' : ''} — unproven since the last edit: ${list(inferred)}\n`);
      if (capPath) {
        const rec = readCap(capPath);
        if (rec && rec.advised === true) return [];
        saveCap(capPath, { ...rec, advised: true });
      }
      recordGate(install, ADVISORY_VERB, 'law-3', inSession);
      const sources = [...new Set(inferred.map((r) => r.source))].join(', ');
      return [`Geneseed done gate (advisory) — ${who} edited files, and these checks `
        + `inferred from ${sources} have not passed since the last edit: ${reasons(inferred)}. `
        + `List your own in ${DONE_LIST} to make the gate block.`];
    };
    const settle = () => {
      const said = inferredSaid();
      return said.length || weakened.length ? advise(...said) : null;
    };
    if (!owed.length) return settle();
    // The owed checks whose proof is a background run still pending, or one that reported a failure.
    const bg = owed.flatMap((r) => [...backgroundOwed(turn, r.since.owed, new Set(r.missing), r.root, at)]
      .map(([l, st]) => [`${tag(r)}${l}`, st]));
    // PENDING. At least one owed check is a background run with no completion yet (`whyNotCounted`).
    // A block here was followed by the cap in nearly every case (230 blocks against 237 caps in a
    // month of this machine's ledger; 67 of 80 replayed worker blocks were this, 2026-11; F6, review
    // 2026-12-18: 18 of 21 bounces ended unproven, 16 replies saying the proof ran in the
    // background): the agent waited by ending its turn again. The stop ends, saves no cap state, and
    // when the run's notification resumes the agent, that continuation judges every owed check, the
    // ones not pending included: green passes, anything still owed blocks. When the host does not
    // resume it (a sub-agent not woken, a `-p` run that exits), the turn ends unjudged, a never-run
    // check beside the pending one included: the price of not bouncing an agent that can only wait.
    // The parent re-runs a worker's proof before any merge. A main Stop tells the user.
    const isPending = (r, m) => r.why.get(m) === 'pending';
    const only = (keep) => owed.map((r) => ({ ...r, missing: r.missing.filter((m) => keep(r, m)) }))
      .filter((r) => r.missing.length);
    const waiting = only(isPending);
    if (waiting.length) {
      const rest = only((r, m) => !isPending(r, m));
      recordGate(install, 'done-gate-pending', 'law-3', classes(owed));
      err(`[done-gate] pending — the turn ends while its proof still runs in the background: ${list(waiting)}; `
        + `it is judged when the run completes.${rest.length ? ` Not counted either: ${reasons(rest)}.` : ''}\n`);
      const said = inferredSaid();
      if (!sub) {
        said.unshift(`Geneseed done gate — ${who} ends while these checks from ${DONE_LIST} still run `
          + `in the background: ${list(waiting)}. They are judged when the run completes.`
          + (rest.length ? ` These have not passed since the last edit either: ${reasons(rest)}.` : ''));
      }
      return said.length || weakened.length ? advise(...said) : null;
    }
    // agy: `continuationActive` never turned true in a real loop; `executionNum` counts its continues.
    // agy: only a turn that ended on its own (`NO_TOOL_CALL`, the one value measured) is sent back.
    if (agy && meta.terminationReason !== 'NO_TOOL_CALL') {
      err(`[done-gate] Antigravity stop with terminationReason ${JSON.stringify(meta.terminationReason ?? null)} — `
        + `not sent back; unproven since the last edit: ${list(owed)}\n`);
      return settle();
    }
    const active = agy ? typeof meta.executionNum === 'number' && meta.executionNum > 0 : meta.stop_hook_active === true;
    const verdict = bg.map(([l, st]) => `${l}=${st}`).sort().join('\n');
    // Without an install or a session id there is nowhere to count: one block per turn, as before.
    const record = capPath ? readCap(capPath) : null;
    // ONE BOUNCE PER TURN on Claude Code (review 2026-12, C2): `nextBlock`'s per-continuation
    // re-blocks were 670 of 781 ledger lines. Its bounds still serve Antigravity, whose loop guard
    // is the host's own continue count.
    const bounced = !agy && Boolean(record && record.opening === turn.opening && (record.total ?? 0) >= CLAUDE_TURN_BLOCKS);
    const next = bounced ? null : capPath
      ? nextBlock(record, { active, opening: turn.opening, notes: turn.notes, verdict,
        lastEdit: lastOwingId(turn, owed) })
      : (active ? null : true);
    if (!next) {
      recordGate(install, 'done-gate-cap', 'law-3', classes(owed));
      const why = bounced ? 'the turn\'s one bounce is spent'
        : turnCeilingReached(record, turn.opening) ? `total ceiling reached (${TURN_BLOCKS} blocks this turn)` : 'cap reached';
      err(`[done-gate] ${why} — turn ends with unproven checks: ${list(owed)}\n`);
      // The turn ends: the user is told what is still unproven (a sub-agent's or agy's advisory is
      // the stderr line above).
      const said = inferredSaid();
      said.unshift(`Geneseed done gate (advisory) — ${who} ends with these checks from ${DONE_LIST} `
        + `unproven since the last edit: ${reasons(owed)}.`);
      return advise(...said);
    }
    if (capPath) saveCap(capPath, next);
    // The turn goes on, so a weakened test is said at the Stop that really ends it.
    recordGate(install, 'done-gate', 'law-3', classes(owed));
    const line = runLine(owed.map((r) => ({ root: judged.length > 1 ? r.root : null, missing: r.missing })));
    out(`${JSON.stringify({
      // `continue` is the verdict that re-enters agy's loop; `block` is Claude's.
      decision: agy ? 'continue' : 'block',
      reason: `${REASON_OPEN} — ${who} edited files, and these `
        // Each check with the reason it did not count (F6); a pending one never reaches here.
        + `checks from ${DONE_LIST} have not passed since the last edit: ${reasons(owed)}. `
        // `runPassed`'s rule (./transcript-antigravity.mjs, `FAILURE_LINES`), in words.
        + (agy ? `Run them in one call, unpiped, and let it finish: ${line} (a run counts only when its result says `
          + '`Command exited with code 0.` in its header, with no TAP `not ok`, no `# fail` with a non-zero '
          + 'count and no `npm ERR!` or `npm error` line after it), '
          : `Run them in one call, unpiped: ${line} (the whole line may run in the background; it counts `
            + 'once it completes with exit 0), ')
        + 'or say plainly that they were not run and why.'
        + (agy ? '' : ' This is the turn\'s one reminder: a later stop ends it.'),
    })}\n`);
    return 'block';
  } catch (e) {
    err(`[done-gate] skipped: ${e && e.message}\n`);
    return null;
  }
}
