/**
 * Google Antigravity's (`agy`) transcript, read for the done gate (./hooks-done.mjs).
 *
 * MEASURED, NOT DOCUMENTED (agy 1.5.20, 2026-11). The Stop payload's `transcriptPath` names
 * `<app_data>/brain/<conversationId>/.system_generated/logs/transcript_full.jsonl`: one JSON object
 * per step, `{ step_index, source, type, status, created_at, content, tool_calls? }`. `type` is
 * `USER_INPUT` (the person's prompt), `SYSTEM_MESSAGE` (an injected note, a Stop hook's
 * continuation, a sub-agent's message), `PLANNER_RESPONSE` (the model; its calls in
 * `tool_calls: [{ name, args }]`) or `GENERIC` (one tool's result). The calls of one planner step
 * get their results in order: a step with two calls is followed by two GENERIC steps.
 *
 * A RESULT IS TEXT. No `is_error` field exists. A refused or failed step carries `status: "ERROR"`
 * (`Encountered error in step execution: tool call denied by pre-tool hook: …`). A `run_command`
 * that ran says so in a header the host writes before the output:
 *
 *   Created At: …\nCompleted At: …\nCommand exited with code 0.\n\nCommand output:\n<output>
 *
 * `runPassed` reads that header for the verdict, and the output only for a test runner's or npm's
 * own failure line.
 *
 * Tool names go through the payload lift's own map (`toolOf`, ./antigravity-payload.mjs), so a
 * `run_command` is the `PowerShell` (win32) or `Bash` call the done checks read, a `write_file` a
 * `Write`, and so on. This module is loaded on `--host antigravity` only (bin/geneseed-hook.mjs).
 */
import { toolOf } from './antigravity-payload.mjs';

const EXIT_RE = /^Command exited with code (-?\d+)\.$/;
// The output lines that overrule an exit 0 (controller ruling I2/I3, fix round 1): a TAP failure,
// a TAP summary that counts one, npm's own error line. Nothing else in the output is read: a
// passing test NAMED for an error (`ok 1 - handles error`) is a pass, and PowerShell's provider
// line on every Windows run (`… 'FileSystem' provider failed.`) no longer matters.
const FAILURE_LINES = [/^\s*not ok\b/, /^#\s*fail\s+[1-9]/, /^\s*npm (?:ERR!|error\b)/i];

/**
 * True only when a `run_command` result shows a clean run (controller ruling I2/I3, 2026-11-29):
 *   - its status is not `ERROR`;
 *   - agy's own header carries an exit code, and it is 0. The header is the text before the first
 *     `Command output:` line; its first `Command exited with code N.` line is the host's;
 *   - no line after that one is a failure line (`FAILURE_LINES`).
 * No header exit code (a run moved to the background, whose wording is unmeasured; a refusal; an
 * unreadable result) is unclear, so no pass.
 */
export function runPassed(result, status = 'DONE') {
  if (status === 'ERROR' || typeof result !== 'string') return false;
  const lines = result.split(/\r?\n/);
  const mark = lines.findIndex((l) => l.trim() === 'Command output:');
  const header = mark === -1 ? lines : lines.slice(0, mark);
  const at = header.findIndex((l) => EXIT_RE.test(l.trim()));
  if (at === -1 || Number(EXIT_RE.exec(header[at].trim())[1]) !== 0) return false;
  return !lines.slice(at + 1).some((l) => FAILURE_LINES.some((re) => re.test(l)));
}

/** A step's text: `content` as a string, else nothing. */
const textOf = (step) => (typeof step.content === 'string' ? step.content : '');

/**
 * The current turn of an agy transcript TEXT: the prompt (the last `USER_INPUT` step's content)
 * and each call of the steps after it, in order, `{ name, args, result, status, step, ok }`. `name` and
 * `args` are the call as Claude's `tool_name`/`tool_input` (`toolOf`); a call `toolOf` refuses
 * keeps its own name and args, so one malformed call never hides the rest of the turn. `result` is
 * the content of the GENERIC step that answered it, and `status` that step's; a call no GENERIC step
 * answered yet has `result: null`, and so has a call still unanswered when the next planner step
 * comes: a result never answers a call of an earlier step (2 of 34 real transcripts here have a
 * call with no GENERIC step; paired across steps, a later call's exit 0 would prove it). `promptStep`
 * is the opening USER_INPUT's `step_index`, or -1. `lastText` is the content of the turn's last
 * `PLANNER_RESPONSE` that carries any text, or ''.
 *
 * With no `USER_INPUT` step the turn is the whole text when `whole` is true (a sub-agent's
 * transcript opens on a SYSTEM_MESSAGE), and null when it is not: a tail with no prompt in it
 * says "read more" (`tailReader`, ./hooks-prims.mjs). A torn line is skipped.
 * @param {string} text
 * @param {string} [platform]  picks `PowerShell` or `Bash` for a `run_command`
 * @param {boolean} [whole]  false when `text` is only the file's tail
 * @returns {{ prompt: string, promptStep: number, lastText: string, calls: { name: string, args: object, result: string|null, status: string, step: number, ok: boolean }[] } | null}
 */
export function antigravityTurn(text, platform = process.platform, whole = true) {
  const steps = parseSteps(text);
  let start = -1;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    if (steps[i].type === 'USER_INPUT') { start = i; break; }
  }
  if (start === -1 && !whole) return null;
  const prompt = start === -1 ? '' : textOf(steps[start]);
  const promptStep = start === -1 ? -1 : typeof steps[start].step_index === 'number' ? steps[start].step_index : start;
  const calls = [];
  const byRaw = new Map();
  for (const { step: s, index: i, calls: raw, answers } of pairSteps(steps, start + 1)) {
    for (const c of raw) {
      let mapped;
      try {
        const { tool_name, tool_input } = toolOf(c.name, c.args, platform);
        mapped = { name: tool_name, args: tool_input };
      } catch {
        mapped = { name: c.name, args: c.args && typeof c.args === 'object' ? c.args : {} };
      }
      const call = { ...mapped, result: null, status: '', ok: false, step: typeof s.step_index === 'number' ? s.step_index : i };
      calls.push(call);
      byRaw.set(c, call);
    }
    if (answers) {
      const call = byRaw.get(answers);
      call.result = textOf(s);
      call.status = typeof s.status === 'string' ? s.status : '';
    }
  }
  // `ok`: a shell call's result shows a clean run (`runPassed`); any other call's step did not fail.
  // A call with no result yet is not ok.
  for (const c of calls) {
    c.ok = c.result !== null && (c.name === 'PowerShell' || c.name === 'Bash'
      ? runPassed(c.result, c.status) : c.status !== 'ERROR');
  }
  // The turn's last model text: a relay's report opens with `STATUS: RELAY` (`doneGate`).
  let lastText = '';
  for (const s of steps.slice(start + 1)) if (s.type === 'PLANNER_RESPONSE' && textOf(s).trim()) lastText = textOf(s);
  return { prompt, promptStep, calls, lastText };
}

/** An agy transcript TEXT as its steps, one JSON object per line; a torn line (a last line mid-write) is skipped. */
function parseSteps(text) {
  const steps = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o && typeof o === 'object' && !Array.isArray(o)) steps.push(o);
    } catch { /* a torn last line is not evidence */ }
  }
  return steps;
}

/**
 * THE PAIRING RULE, written once for `antigravityTurn` and `antigravityMessages` (fix round 1, M1): the steps from
 * `from` on, each as `{ step, index, calls, answers }`. `calls` is a `PLANNER_RESPONSE`'s well-formed raw tool calls
 * (`{ name: string, args }`, a malformed one dropped), `answers` the raw call a `GENERIC` step is the result of, or
 * null. The calls of one planner step get their results in order. A new planner step or a `USER_INPUT` means the
 * model or the person spoke again: whatever still waits got no result, and no later result answers it.
 */
function pairSteps(steps, from = 0) {
  const out = [];
  const waiting = [];
  for (let i = from; i < steps.length; i += 1) {
    const s = steps[i];
    if (s.type === 'PLANNER_RESPONSE' || s.type === 'USER_INPUT') waiting.length = 0;
    const calls = s.type === 'PLANNER_RESPONSE' && Array.isArray(s.tool_calls)
      ? s.tool_calls.filter((c) => c && typeof c === 'object' && typeof c.name === 'string') : [];
    waiting.push(...calls);
    out.push({ step: s, index: i, calls, answers: s.type === 'GENERIC' ? waiting.shift() ?? null : null });
  }
  return out;
}

const REQUEST_RE = /^<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>$/;

/**
 * A WHOLE agy transcript TEXT as the notes a distil reads (js/hosts/hooks-learn.mjs): one entry per step that
 * has text, in file order, `USER: …` (a `USER_INPUT`, its `<USER_REQUEST>` wrapper taken off), `MODEL: …` (a
 * `PLANNER_RESPONSE`'s words) and `TOOL: <name>` for each `GENERIC` result, named after the call it answers
 * (`pairSteps`). A result with no call to name is no entry.
 *
 * THE TOOL'S NAME ONLY, NEVER ITS OUTPUT (amended G8, I4): Claude's flattener sends no tool output either (its
 * `contentText` keeps text blocks), and a command's output is where a printed credential or a binary file's bytes
 * would come from. A `SYSTEM_MESSAGE` is no entry: it holds a Stop hook's continuation or an injected note, never
 * the session's own words.
 *
 * Every turn, not the current one: learn's cursor (`freshWindow`) counts entries across the whole session, so the
 * list for a longer file always starts with the list for a shorter one.
 * @param {string} text
 * @returns {string[]}
 */
export function antigravityMessages(text) {
  const acc = [];
  for (const { step: s, answers } of pairSteps(parseSteps(text))) {
    const body = textOf(s).trim();
    if (s.type === 'USER_INPUT') {
      const m = REQUEST_RE.exec(body);
      const said = (m ? m[1] : body).trim();
      if (said) acc.push(`USER: ${said}`);
    } else if (s.type === 'PLANNER_RESPONSE') {
      if (body) acc.push(`MODEL: ${body}`);
    } else if (s.type === 'GENERIC' && answers) {
      acc.push(`TOOL: ${answers.name}`);
    }
  }
  return acc;
}
