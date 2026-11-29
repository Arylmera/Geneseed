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
 * `runPassed` reads that header for the verdict, and the output for anything that says otherwise.
 *
 * Tool names go through the payload lift's own map (`toolOf`, ./antigravity-payload.mjs), so a
 * `run_command` is the `PowerShell` (win32) or `Bash` call the done checks read, a `write_file` a
 * `Write`, and so on. This module is loaded on `--host antigravity` only (bin/geneseed-hook.mjs).
 */
import { toolOf } from './antigravity-payload.mjs';

/**
 * A line PowerShell prints on every `run_command` agy runs on Windows, the command green or red
 * (both real transcripts read for this, 2026-11: `echo done` and `echo third`, each exit 0). It is
 * the host's noise, not the command's output, so it alone is not read as a failure. Matched whole.
 */
export const AGY_SHELL_NOISE = "Attempting to perform the InitializeDefaultDrives operation on the 'FileSystem' provider failed.";

const EXIT_RE = /^Command exited with code (-?\d+)\.$/;
const OUTPUT_MARK = 'Command output:';

/**
 * True only when a `run_command` result shows a clean run (controller ruling G10, 2026-11-29):
 *   - its status is not `ERROR`;
 *   - the host header, before `Command output:`, holds exactly one `Command exited with code N.`
 *     line, and N is 0;
 *   - no output line names a non-zero exit code, an `error` (any word ending so, `TypeError`
 *     included, but not `errors`) or a whole-word `failed`, in any case, but `AGY_SHELL_NOISE`.
 * Anything else is not a pass: no `Command output:` section, no header (a run moved to the background, whose result wording is
 * unmeasured; a refusal), two headers, an unreadable result. shortcut: a passing test whose NAME
 * holds the word `error` reads as a failure too — the closed direction, bounded by the block cap.
 */
export function runPassed(result, status = 'DONE') {
  if (status === 'ERROR' || typeof result !== 'string') return false;
  const lines = result.split(/\r?\n/);
  const mark = lines.findIndex((l) => l.trim() === OUTPUT_MARK);
  // Every measured result has the section, even an output-less one (PowerShell's line is in it).
  // Without it nothing tells header from output: unclear, so no pass.
  if (mark === -1) return false;
  const head = lines.slice(0, mark);
  const body = lines.slice(mark + 1);
  const codes = head.map((l) => EXIT_RE.exec(l.trim())).filter(Boolean);
  if (codes.length !== 1 || Number(codes[0][1]) !== 0) return false;
  return !body.some((l) => {
    const t = l.trim();
    if (t === AGY_SHELL_NOISE) return false;
    return /error\b|\bfailed\b/i.test(t) || /\bexit(?:ed)?(?: with)? code:? *-?[1-9]\d*\b/i.test(t);
  });
}

/** A step's text: `content` as a string, else nothing. */
const textOf = (step) => (typeof step.content === 'string' ? step.content : '');

/**
 * The current turn of an agy transcript TEXT: the prompt (the last `USER_INPUT` step's content)
 * and each call of the steps after it, in order, `{ name, args, result, status, step, ok }`. `name` and
 * `args` are the call as Claude's `tool_name`/`tool_input` (`toolOf`); a call `toolOf` refuses
 * keeps its own name and args, so one malformed call never hides the rest of the turn. `result` is
 * the content of the GENERIC step that answered it, and `status` that step's; a call no GENERIC step
 * answered yet has `result: null`.
 *
 * With no `USER_INPUT` step the turn is the whole text when `whole` is true (a sub-agent's
 * transcript opens on a SYSTEM_MESSAGE), and null when it is not: a tail with no prompt in it
 * says "read more" (`tailReader`, ./hooks-prims.mjs). A torn line is skipped.
 * @param {string} text
 * @param {string} [platform]  picks `PowerShell` or `Bash` for a `run_command`
 * @param {boolean} [whole]  false when `text` is only the file's tail
 * @returns {{ prompt: string, calls: { name: string, args: object, result: string|null, status: string, step: number, ok: boolean }[] } | null}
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
  const calls = [];
  const waiting = [];
  for (let i = start + 1; i < steps.length; i += 1) {
    const s = steps[i];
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
  return { prompt, calls };
}
