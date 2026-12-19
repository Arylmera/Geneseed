/**
 * THE SHELL HALF OF THE CONTEXT GATE: Context Economy's "summarise long output instead of carrying
 * it verbatim", told to the agent after the fact on Claude Code and OpenClaude.
 *
 * WHY AFTER THE FACT. A shell command's output size is unknown until it has run, so no PreToolUse
 * gate can refuse it. A PostToolUse hook could flag it at once, but that is a new process on every
 * shell call: ~75 ms each through this machine's shim (measured 2026-12-19, cmd.exe + node + the
 * hook), on ~1 200 shell calls a day. So the note rides `activity`, which UserPromptSubmit already
 * starts once per prompt: when a prompt arrives, the turn before it is read, and its shell results
 * over `FLOOD_CHARS` are named in one line of `additionalContext`. No new process, a turn late.
 * tokenhabit's week here (2026-12-19): 61 shell results over 20 KB, ~1.5 M characters.
 *
 * WHICH TURN. Claude Code's docs do not say whether the new prompt is already in the transcript
 * when UserPromptSubmit runs. So both orders are read the same: when the last prompt in the file
 * has no assistant line after it, it is the new one, and the turn judged is the one before it.
 *
 * NOT JUDGED: a sub-agent's shell calls (their own transcript, and a sidechain line here), and a
 * result's size in anything but its text: a result is one string, or text blocks.
 *
 * Loaded by `cmdActivity` (./hooks-prims.mjs) with a dynamic import, on UserPromptSubmit only, so no
 * gate process parses it. Prints one JSON line or nothing; never throws to its caller.
 */
import path from 'node:path';
import { printOut as out } from '../lib/fs.mjs';
import { asciiJson, splitLines, tailReader } from './hooks-prims.mjs';
import { isPrompt } from './hooks-done.mjs';
import { recordGate } from './hooks-gate.mjs';
import { hookProjectDir, sovereignBypass, usageStandingDown } from './hosts.mjs';

/** A shell result longer than this many characters is named. The same 20 KB as the read half. */
export const FLOOD_CHARS = 20 * 1024;

/** At most this many results are named; the count says how many there were. */
const NAMED = 5;

/** The shell tools Claude Code records. */
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

/** The first window read from the transcript's end; a longer turn widens it (`tailReader`). */
const TAIL = 512 * 1024;

const resultChars = (b) => (typeof b.content === 'string' ? b.content.length
  : Array.isArray(b.content) ? b.content.reduce((n, x) => n + (x && typeof x.text === 'string' ? x.text.length : 0), 0) : 0);

/**
 * A command's head, as the note names it: the program's base name, and its subcommand when the
 * second word reads as one (`git log`, `npm test`). Never an argument past them: the note goes
 * into the context, and a path or a value there would be noise.
 */
export function commandHead(command) {
  let rest = String(command || '').trim().replace(/^[&(\s]+/, '');
  // A quoted program path may hold spaces (`"C:\Program Files\nodejs\node.exe" …`).
  const quoted = /^(["'])(.*?)\1/.exec(rest);
  const first = quoted ? quoted[2] : rest.split(/\s+/)[0];
  rest = rest.slice(quoted ? quoted[0].length : first.length);
  const words = [first, ...rest.trim().split(/\s+/).map((w) => w.replace(/^["'(]+|["')]+$/g, ''))];
  const prog = path.basename((words[0] || '').replace(/\\/g, '/')) || 'command';
  const sub = words[1] && /^[a-z][\w:.-]{0,30}$/.test(words[1]) ? ` ${words[1]}` : '';
  return `${prog}${sub}`.slice(0, 40);
}

/** A prompt line's text: the string content, or its one text block. */
const promptText = (e) => {
  const c = e && e.message && e.message.content;
  return typeof c === 'string' ? c : Array.isArray(c) && c.length === 1 && c[0] && typeof c[0].text === 'string' ? c[0].text : null;
};

/**
 * The oversized shell results of the turn before the newest prompt, `[{ head, chars }]` in call
 * order; null when `text` is a window without the turn's opening prompt (read more). `newPrompt` is
 * the payload's `prompt`: the last prompt line is skipped only when it IS that prompt, already
 * written, with nothing after it. Without that test an interrupted turn (a prompt with no reply)
 * would send the judge back to the turn before it, which the previous prompt already reported.
 */
export function lastTurnFloods(text, whole, newPrompt = null) {
  const entries = [];
  for (const line of splitLines(text)) {
    if (!line.trim()) continue;
    try { entries.push(JSON.parse(line)); } catch { /* a torn line is not evidence */ }
  }
  const prompts = [];
  entries.forEach((e, i) => { if (isPrompt(e)) prompts.push(i); });
  // The new prompt, when already written, opens no tool call: the turn before it is the one.
  let last = prompts.length ? prompts[prompts.length - 1] : -1;
  if (last >= 0 && typeof newPrompt === 'string' && promptText(entries[last]) === newPrompt
    && !entries.slice(last + 1).some((e) => e.type === 'assistant' && !e.isSidechain)) {
    last = prompts.length > 1 ? prompts[prompts.length - 2] : -1;
  }
  if (last < 0 && !whole) return null;
  const heads = new Map();
  const floods = [];
  for (const e of entries.slice(last + 1)) {
    if (e.isSidechain) continue;
    const content = e.message && e.message.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'tool_use' && SHELL_TOOLS.has(b.name)) heads.set(b.id, commandHead(b.input && b.input.command));
      else if (b.type === 'tool_result' && heads.has(b.tool_use_id)) {
        const chars = resultChars(b);
        if (chars > FLOOD_CHARS) floods.push({ head: heads.get(b.tool_use_id), chars });
      }
    }
  }
  return floods;
}

/** The note, to the model; '' when nothing was over the limit. */
export function floodText(floods) {
  if (!floods.length) return '';
  const kb = (n) => `${Math.round(n / 1024)} KB`;
  const named = floods.slice(0, NAMED).map((f) => `${f.head} ${kb(f.chars)}`).join(', ');
  const more = floods.length > NAMED ? `, and ${floods.length - NAMED} more` : '';
  const total = floods.reduce((n, f) => n + f.chars, 0);
  const n = floods.length;
  return `Geneseed (Context Economy): in your last turn, ${n} shell result${n === 1 ? ' was' : 's were'} over `
    + `${kb(FLOOD_CHARS)} (${named}${more}), ${kb(total)} that stays in the context for the rest of the session. `
    + 'Filter output in the command itself (grep, head, tail, a quiet flag), or write it to a file and read '
    + 'the part you need.';
}

/**
 * The UserPromptSubmit half: reads the payload's transcript and prints the note when the turn
 * before held an oversized shell result. Stands down where the install is dormant (an excluded
 * folder) and, for a global install, beside a live project install whose own `activity` says it.
 */
export function shellFloodNote(root, raw, host = 'claude', read = tailReader(TAIL)) {
  try {
    const payload = JSON.parse(raw);
    if (!payload || payload.hook_event_name !== 'UserPromptSubmit') return;
    const file = payload.transcript_path;
    if (typeof file !== 'string' || !path.isAbsolute(file)) return;
    if (sovereignBypass(root)) return;
    // The note alone stands down, as the usage count does: the verb still records the turn.
    if (usageStandingDown(root, hookProjectDir(payload.cwd), host, 'activity')) return;
    const floods = read(file, (text, whole) => lastTurnFloods(text, whole, typeof payload.prompt === 'string' ? payload.prompt : null));
    const text = floods ? floodText(floods) : '';
    if (!text) return;
    // A ledger line like any gate's, so `geneseed gates` shows how often the note fires. The rule
    // is a stable id, not a number: an advisory is no hook-pinned rule (`HOOK_PINNED`).
    recordGate(root, 'activity', 'context-economy', { textId: 'shell-flood',
      ...(typeof payload.session_id === 'string' ? { session: payload.session_id } : {}) });
    out(`{"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": ${asciiJson(text)}}}\n`);
  } catch { /* a note that cannot be made is no note; the prompt goes on */ }
}
