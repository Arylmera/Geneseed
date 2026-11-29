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
 * is the opening USER_INPUT's `step_index`, or -1.
 *
 * With no `USER_INPUT` step the turn is the whole text when `whole` is true (a sub-agent's
 * transcript opens on a SYSTEM_MESSAGE), and null when it is not: a tail with no prompt in it
 * says "read more" (`tailReader`, ./hooks-prims.mjs). A torn line is skipped.
 * @param {string} text
 * @param {string} [platform]  picks `PowerShell` or `Bash` for a `run_command`
 * @param {boolean} [whole]  false when `text` is only the file's tail
 * @returns {{ prompt: string, promptStep: number, calls: { name: string, args: object, result: string|null, status: string, step: number, ok: boolean }[] } | null}
 */
export function antigravityTurn(text, platform = process.platform, whole = true) {
  const steps = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o && typeof o === 'object' && !Array.isArray(o)) steps.push(o);
    } catch { /* a torn last line is not evidence */ }
  }
  let start = -1;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    if (steps[i].type === 'USER_INPUT') { start = i; break; }
  }
  if (start === -1 && !whole) return null;
  const prompt = start === -1 ? '' : textOf(steps[start]);
  const promptStep = start === -1 ? -1 : typeof steps[start].step_index === 'number' ? steps[start].step_index : start;
  const calls = [];
  const waiting = [];
  for (let i = start + 1; i < steps.length; i += 1) {
    const s = steps[i];
    // The model spoke again: whatever is still waiting got no result, and keeps `result: null`.
    if (s.type === 'PLANNER_RESPONSE') waiting.length = 0;
    if (s.type === 'PLANNER_RESPONSE' && Array.isArray(s.tool_calls)) {
      for (const c of s.tool_calls) {
        if (!c || typeof c !== 'object' || typeof c.name !== 'string') continue;
        let mapped;
        try {
          const { tool_name, tool_input } = toolOf(c.name, c.args, platform);
          mapped = { name: tool_name, args: tool_input };
        } catch {
          mapped = { name: c.name, args: c.args && typeof c.args === 'object' ? c.args : {} };
        }
        const call = { ...mapped, result: null, status: '', ok: false, step: typeof s.step_index === 'number' ? s.step_index : i };
        calls.push(call);
        waiting.push(call);
      }
    } else if (s.type === 'GENERIC' && waiting.length) {
      const call = waiting.shift();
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
  return { prompt, promptStep, calls };
}

/** The most of one tool result a distil reads, in code points: the head of it, never a whole build log. */
const TOOL_CHARS = 400;
const REQUEST_RE = /^<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>$/;

/**
 * A WHOLE agy transcript TEXT as the notes a distil reads (js/hosts/hooks-learn.mjs): one entry per step that
 * has text, in file order, `USER: …` (a `USER_INPUT`, its `<USER_REQUEST>` wrapper taken off), `MODEL: …` (a
 * `PLANNER_RESPONSE`'s words) and `TOOL: <call>: …` (a `GENERIC` result, its first TOOL_CHARS code points, named
 * after the call it answers, paired as `antigravityTurn` pairs them). A `SYSTEM_MESSAGE` is no entry: it holds a
 * Stop hook's continuation or an injected note, never the session's own words.
 *
 * Every turn, not the current one: learn's cursor (`freshWindow`) counts entries across the whole session, so the
 * list for a longer file always starts with the list for a shorter one. A torn line is skipped.
 * @param {string} text
 * @returns {string[]}
 */
export function antigravityMessages(text) {
  const acc = [];
  const waiting = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    let s;
    try { s = JSON.parse(line); } catch { continue; }
    if (!s || typeof s !== 'object' || Array.isArray(s)) continue;
    const body = textOf(s).trim();
    if (s.type === 'USER_INPUT') {
      waiting.length = 0;
      const m = REQUEST_RE.exec(body);
      const said = (m ? m[1] : body).trim();
      if (said) acc.push(`USER: ${said}`);
    } else if (s.type === 'PLANNER_RESPONSE') {
      waiting.length = 0;
      if (body) acc.push(`MODEL: ${body}`);
      for (const c of Array.isArray(s.tool_calls) ? s.tool_calls : []) {
        if (c && typeof c === 'object' && typeof c.name === 'string') waiting.push(c.name);
      }
    } else if (s.type === 'GENERIC') {
      const call = waiting.shift();
      const cps = Array.from(body);
      const head = cps.length > TOOL_CHARS ? `${cps.slice(0, TOOL_CHARS).join('')} …` : body;
      if (head) acc.push(`TOOL: ${call ? `${call}: ` : ''}${head}`);
    }
  }
  return acc;
}
