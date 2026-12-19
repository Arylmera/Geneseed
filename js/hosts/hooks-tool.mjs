/**
 * `tool-gate` — `git-gate` and `rule-gate` behind one command, for a host that runs one command
 * per event (Bob, Antigravity), and the skill/subagent use count. It decides nothing the two named
 * gates do not, except a Claude or OpenClaude `Read`: the context gate's read half
 * (`./read-size.mjs`), which Claude routes here beside the counter. See `toolGate`. The shared
 * plumbing is `./hooks-gate.mjs`.
 */
import path from 'node:path';
import { printErr } from '../lib/fs.mjs';
import { agyProjectJudges, hookProjectDir, usageStandingDown } from './hosts.mjs';
import { recordUse } from './usage.mjs';
import { HOST, PRINTED, deny, guardGate, noteCall, payloadUnlessBypassed } from './hooks-gate.mjs';
import { READ_PAYLOAD_RE, readSizeReason, readSizeVerdict } from './read-size.mjs';
import { readStdin } from './hooks-prims.mjs';
import { shellCallsOf } from './hooks-shell.mjs';
import { gitDecide } from './hooks-git.mjs';
import { ruleDecide, bobMcpArguments } from './hooks-rule.mjs';

// `bin/geneseed-hook.mjs` hands the Antigravity payload reader to the verb's module.
export { liftAntigravityWith } from './hooks-gate.mjs';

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
 * `hookGroups` (settings-groups.mjs) does not build one — an allow-list would fail OPEN on a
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
  let payload;
  try {
    payload = payloadUnlessBypassed(args, normaliseBobPayload);
  } catch (e) {
    // A Claude or OpenClaude Read whose payload cannot be read passes: the context gate fails
    // open (./read-size.mjs). Every other call keeps `guardGate`'s ask.
    if (HOST !== 'bob' && HOST !== 'antigravity' && READ_PAYLOAD_RE.test(readStdin())) {
      try { printErr(`[geneseed-hook] tool-gate failed on a Read, let through: ${(e && e.name) || 'Error'}\n`); } catch { /* nothing to say it with */ }
      return 0;
    }
    throw e;
  }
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
  // Claude's and OpenClaude's `Read` reaches this verb for the context gate alone (./read-size.mjs),
  // and returns here: it is no write, so `ruleDecide` below must never see it (it would record a
  // touch, apply the relay ceiling and the ownership gate to a read). Bob and Antigravity route
  // every tool here: their read is judged below, after Antigravity's stand-down.
  if (HOST !== 'bob' && HOST !== 'antigravity' && payload && payload.tool_name === 'Read') {
    const big = args.noContextGate ? null : readSizeVerdict(payload);
    if (!big) return 0;
    noteCall('file', big.file, payload);
    return deny(args, 'tool-gate', 'context-economy', readSizeReason(big));
  }
  // A global agy install beside a genuine project one: the project's tool-gate judges this call,
  // with every must-keep check, so the user meets one prompt, not two (`agyProjectJudges`, AGY1).
  if (HOST === 'antigravity' && agyProjectJudges(args.root, projectDir)) return 0;
  // Bob's `read_file` and Antigravity's lifted `Read`: the same size check, refused in the host's
  // words, before the rule checks (which pass a read). On Bob the refusal is exit 2 with no
  // `BOB_ONCE`: the way on is in the reason itself.
  if ((HOST === 'bob' || HOST === 'antigravity') && !args.noContextGate) {
    const big = readSizeVerdict(payload);
    if (big) {
      noteCall('file', big.file, payload);
      return deny(args, 'tool-gate', 'context-economy', readSizeReason(big, HOST), '');
    }
  }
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
