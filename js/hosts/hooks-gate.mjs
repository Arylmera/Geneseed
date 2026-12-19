/**
 * The plumbing the three gate verbs share — `git-gate` (`./hooks-git.mjs`), `rule-gate`
 * (`./hooks-rule.mjs`) and `tool-gate` (`./hooks-tool.mjs`): the verdict dialects (`ask`,
 * `deny`, `denyDecision`), the gate ledger, `guardGate`'s fail-closed wrapper and the payload read.
 *
 * ITS OWN MODULE, AND THE ONE HOME OF THE PROCESS STATE. A hook process answers one call, so the
 * host (`HOST`), the stdout count (`PRINTED`), the call being judged (`CALL`) and the Antigravity
 * lift (`LIFT`) are module state, set once per process. Each gate module imports them from here
 * and never declares its own: a second `PRINTED` would break the first-verdict-wins stop in
 * `gitDecide` and `toolGate`, and two documents on stdout read as no verdict. No gate module is
 * imported here, so the graph has no cycle and each verb loads only its own gate
 * (`bin/geneseed-hook.mjs`).
 *
 * THE HOOK CONTRACT, for all six verbs. Five of the six HOOK verbs — `context`, `git-gate`,
 * `rule-gate`, `tool-gate`, `learn` — in Node.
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
 * ONE MODULE PER VERB, BY FREQUENCY. The gates run on EVERY tool call, so each has its own
 * module: `git-gate` is `./hooks-git.mjs`, `rule-gate` `./hooks-rule.mjs`, `tool-gate` (the two
 * fused) `./hooks-tool.mjs`; the shell-command readers they share are `./hooks-shell.mjs`, and the
 * `ask`/ledger/`guardGate` machinery and the process state are this module (RF10). New code
 * imports the module that owns the symbol. `context` (once per session) is `./hooks-context.mjs`, `learn` (on Stop) is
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
import { renameSync, statSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { printOut, printErr as err } from '../lib/fs.mjs';
import { GATE_LEDGER, GATE_LEDGER_ROTATED, sovereignBypass } from './hosts.mjs';
import {
  readStdin, SECRET_RE, gateSafe, gateRecord, askDecision, decisionDoc, asciiJson, agDecision,
} from './hooks-prims.mjs';

// Past this many characters a command is not read at all: it asks. Every reader on the path
// (`shellReading`, the splitters, `catastrophic`) is at least linear, some worse, and a gate
// that has not finished when the host's hook timeout fires lets the call through unjudged. No
// real command line comes near it; a generated one that does is worth a human look.
const MAX_COMMAND_CHARS = 64 * 1024;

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
 * would warn and let the call through. Bob: exit 2 with `bobTail`, `BOB_ONCE` unless the caller
 * names its own (the context gate names none: its reason says the way on), never `BOB_FINAL`.
 */
function deny(args, verb, rule, reason, bobTail = BOB_ONCE) {
  ledger(args && args.root, verb, rule, { ...CALL });
  if (HOST === 'bob') {
    err(`[geneseed] BLOCKED: ${reason}${bobTail}\n`);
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

// Exported for the payload lift's tests: Antigravity reads an unknown tool's files by these keys too.
// Exported by a statement of its own, below the list: inline, the list's own entries would match
// the module-specifier scan of tests/unit/dependency_policy.test.mjs (it reads 'from', then a quote).
// An MCP server spells its keys as it likes (review 2026-12, S2): the camel and snake forms both.
const RULE_PATH_KEYS = ['file_path', 'path', 'notebook_path', 'target_file', 'target', 'file', 'filename', 'destination', 'dest',
  'new_path', 'new_name', 'old_path', 'source', 'from', 'to', 'filePath', 'targetFile', 'newPath', 'oldPath',
  'outputPath', 'output_path', 'destinationPath', 'destination_path', 'sourcePath', 'source_path'];
export { RULE_PATH_KEYS };

// For the gate modules. `HOST` and `PRINTED` are live bindings: read, never assigned, outside this file.
export { HOST, PRINTED, out, noteCall, ask, deny, contextNote, sessionDir, payloadUnlessBypassed, MAX_COMMAND_CHARS };
