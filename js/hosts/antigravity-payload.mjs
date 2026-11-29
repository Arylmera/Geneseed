/**
 * Google Antigravity's (`agy`) hook payload, lifted into the Claude shape every gate reads.
 *
 * MEASURED, NOT DOCUMENTED. A real `agy` 1.5.20 PreToolUse (spike, 2026-11) sends
 * `{ conversationId, cwd, hookEventName, toolCall: { name, args, id }, transcriptPath,
 * workspacePaths, … }`, with PascalCase argument names (`Path`, `Content`, `CommandLine`). The
 * tool vocabulary changes between sessions: one run called `read_file`/`write_file`/`edit_file`,
 * another listed `view_file`/`write_to_file`/`replace_file_content`/`multi_replace_file_content`/
 * `sed_file`/`notebook_edit`. So the map below is a floor, never a list of what is gated: a name it
 * does not know is still lifted, and still evaluated when it carries a path or a command line. A
 * gate that deferred on an unknown name would fail open on the next session's vocabulary.
 *
 * EVERY BODY LANDS LOWERCASE. Law I's secret scan (`ruleDecide`) reads `content`, `new_string`,
 * `edits[].new_string` and nothing else, so each PascalCase body field (`Content`, `CodeContent`,
 * `Replacement`, `ReplacementContent`) is copied under the key the scan reads, for every tool,
 * known or not. The PascalCase originals stay in `tool_input` as given.
 *
 * SHELL CALLS ARE JUDGED WHERE THEY RUN. A `run_command` with a `Cwd` runs there, so that folder
 * becomes the payload's `cwd` (a relative one is joined to the workspace): the loss gate reads the
 * repository at `payload.cwd`, and judging a `git reset --hard` against the workspace while it ran
 * in another repository would let real loss through. The host's own `cwd` is kept as
 * `workspace_cwd`, which alone decides the sovereign-repo bypass.
 *
 * Imports nothing: `bin/geneseed-hook.mjs` loads it on `--host antigravity` only, and the gates
 * load it on every tool call of that host.
 */

const str = (v) => (typeof v === 'string' ? v : undefined);
const firstStr = (args, keys) => {
  for (const k of keys) if (typeof args[k] === 'string' && args[k]) return args[k];
  return undefined;
};
/** Every string among `keys`, joined: two body fields at once must both reach the scan. */
const allStr = (args, keys) => {
  const found = keys.map((k) => args[k]).filter((v) => typeof v === 'string');
  return found.length ? found.join('\n') : undefined;
};

const PATH_KEYS = ['Path', 'TargetFile', 'AbsolutePath'];
const PATH_ALIASES = [['Path', 'path'], ['TargetFile', 'target_file'], ['AbsolutePath', 'file']];
const CONTENT_KEYS = ['Content', 'CodeContent'];
const REPLACEMENT_KEYS = ['Replacement', 'ReplacementContent'];

/** `run_command` runs PowerShell on Windows (observed: PowerShell provider error text), else a POSIX shell. */
const shellOf = (platform) => (platform === 'win32' ? 'PowerShell' : 'Bash');

/** `tool_input` with the body copies added; keys already set are never overwritten. */
function withBodies(input, args) {
  const out = { ...input };
  const content = allStr(args, CONTENT_KEYS);
  if (content !== undefined && out.content === undefined) out.content = content;
  const replacement = allStr(args, REPLACEMENT_KEYS);
  if (replacement !== undefined && out.new_string === undefined) out.new_string = replacement;
  return out;
}

/** The text a shell-shaped call runs, or undefined when it is not one. */
function shellText(name, args) {
  if (typeof args.CommandLine === 'string') return args.CommandLine;
  if (name === 'run_workflow') return allStr(args, ['Script', 'ScriptPath']);
  // `send_input` writes text into a running task's stdin: a command line by another route. Its
  // field name is unverified, so every string argument but the action itself is read.
  if (name === 'manage_task' && args.Action === 'send_input') {
    const text = Object.entries(args).filter(([k, v]) => k !== 'Action' && typeof v === 'string').map(([, v]) => v);
    return text.length ? text.join('\n') : undefined;
  }
  return undefined;
}

/**
 * One Antigravity tool call as Claude's `{ tool_name, tool_input }`.
 * @param {string} name  `toolCall.name`
 * @param {object} args  `toolCall.args`
 * @param {string} [platform]  picks `PowerShell` or `Bash` for a shell call
 * @returns {{ tool_name: string, tool_input: object }}
 */
export function toolOf(name, args, platform = process.platform) {
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const n = String(name);
  const command = shellText(n, a);
  // `file_path` is the first path the call names; each other one is kept under a key the rule
  // gate also reads (`RULE_PATH_KEYS`), so a call naming two files has both judged.
  const file = firstStr(a, PATH_KEYS);
  const at = file === undefined ? {} : { file_path: file };
  for (const [from, to] of PATH_ALIASES) if (typeof a[from] === 'string' && a[from] && a[from] !== file) at[to] = a[from];
  if (command !== undefined) {
    // Any path and body it also carries stay readable: tool-gate judges such a call by both halves.
    const input = withBodies({ ...a, ...at, command }, a);
    if (typeof a.Cwd === 'string' && a.Cwd) input.cwd = a.Cwd;
    return { tool_name: shellOf(platform), tool_input: input };
  }
  switch (n) {
    case 'read_file': case 'view_file':
      return { tool_name: 'Read', tool_input: { ...a, ...at } };
    case 'write_file': case 'write_to_file':
      return { tool_name: 'Write', tool_input: withBodies({ ...a, ...at }, a) };
    case 'edit_file': case 'replace_file_content': {
      const old = allStr(a, ['Target', 'TargetContent']);
      return { tool_name: 'Edit', tool_input: withBodies({ ...a, ...at, ...(old === undefined ? {} : { old_string: old }) }, a) };
    }
    case 'multi_replace_file_content': {
      const chunks = Array.isArray(a.ReplacementChunks) ? a.ReplacementChunks : [];
      const edits = chunks.map((c) => {
        const o = c && typeof c === 'object' ? c : {};
        return { old_string: allStr(o, ['TargetContent', 'Target']), new_string: allStr(o, REPLACEMENT_KEYS) };
      });
      return { tool_name: 'MultiEdit', tool_input: withBodies({ ...a, ...at, edits }, a) };
    }
    case 'sed_file': case 'notebook_edit':
      return { tool_name: 'Edit', tool_input: withBodies({ ...a, ...at }, a) };
    case 'invoke_subagent':
      return { tool_name: 'Task', tool_input: { ...a, ...(str(a.Prompt) === undefined ? {} : { prompt: a.Prompt }) } };
    default:
      // The name as given. With a path it reaches the rule gate, where a name matching
      // WRITE_NAME_RE, or any body, makes it a write.
      return { tool_name: n, tool_input: withBodies({ ...a, ...at }, a) };
  }
}

const isAbs = (p) => /^(?:[a-zA-Z]:[\\/]|[\\/])/.test(p);

/**
 * An Antigravity hook payload as Claude's: `tool_name`/`tool_input` from `toolCall`, `session_id`
 * from `conversationId`, `transcript_path` from `transcriptPath`, `hook_event_name` from
 * `hookEventName`. Every other key is kept, and a Claude-named key already present wins.
 *
 * FAIL CLOSED on a PreToolUse whose `toolCall` this cannot read: it THROWS, and the gate's catch
 * turns that into a `force_ask` naming it. A changed payload shape must never read as "no tool
 * call, nothing to judge". Any other absence (`{}`, a Stop) passes through.
 */
export function fromAntigravity(p, platform = process.platform) {
  if (!p || typeof p !== 'object') return p;
  const out = { ...p };
  if (out.session_id === undefined && typeof p.conversationId === 'string') out.session_id = p.conversationId;
  if (out.transcript_path === undefined && typeof p.transcriptPath === 'string') out.transcript_path = p.transcriptPath;
  if (out.hook_event_name === undefined && typeof p.hookEventName === 'string') out.hook_event_name = p.hookEventName;
  if (out.tool_name !== undefined || out.tool_input !== undefined) return out;
  const call = p.toolCall;
  if (call === undefined) {
    if (out.hook_event_name === 'PreToolUse') throw new Error('the Antigravity payload carries no toolCall to judge');
    return out;
  }
  if (!call || typeof call !== 'object' || typeof call.name !== 'string' || !call.name) {
    throw new Error('the Antigravity toolCall carries no tool name');
  }
  const { tool_name, tool_input } = toolOf(call.name, call.args, platform);
  out.tool_name = tool_name;
  out.tool_input = tool_input;
  if (typeof tool_input.command === 'string' && typeof tool_input.cwd === 'string') {
    const ws = typeof p.cwd === 'string' ? p.cwd : '';
    // The workspace the host sent stays apart: the exclusion list is matched against it, never
    // against a folder the agent chose (`sessionDir` in ./hooks.mjs).
    if (ws) out.workspace_cwd = ws;
    out.cwd = isAbs(tool_input.cwd) || !ws ? tool_input.cwd
      : `${ws.replace(/[\\/]+$/, '')}${ws.includes('\\') && !ws.includes('/') ? '\\' : '/'}${tool_input.cwd}`;
  }
  return out;
}
