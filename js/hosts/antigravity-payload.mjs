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
 * `Replacement`, `ReplacementContent`) is joined under the key the scan reads, with any lowercase
 * one the args already carry: a `content: ""` beside a real `Content` never hides it. A tool the map
 * does not know has EVERY string of its args, at any depth up to `MAX_DEPTH`, joined into `content`,
 * and every path-like key (`Path`, `File`, `FilePath`, `AbsolutePath`, `Target…`) named as a path:
 * its body keys are unknown, so all of them are read (`call_mcp_tool`'s nested `Arguments` too).
 * The originals stay in `tool_input` as given. Any case or spelling of the rule gate's own path
 * keys (`Destination`, `NewPath`) names a file too, and such a tool is marked `agy_unknown`: on this
 * host its secret asks even when no path was found (review round 2, C2b).
 *
 * THE UNKNOWN-TOOL RULE IS CLOSED (review round 4, controller ruling R1-R2). Rounds 1-3 each widened a
 * heuristic over key names, and each left the next shape open. So for such a tool EVERY string of
 * its `toolCall` but `name` and `id` counts: values and object keys, `args` and any key beside it,
 * capped at `MAX_DEPTH` levels and `MAX_STRINGS` strings (past either, it THROWS). Each string is
 * scanned and each is a path candidate (`agy_candidates`) for the rule gate's gate-config, External
 * Gate and rule-store checks. A call with no `args` but other keys THROWS (F3).
 *
 * READS ARE AN ALLOWLIST. `agy_read` is true for the read-only tools named in `READ_TOOLS` alone, and
 * the rule gate skips its write checks for those and nothing else: a bodyless `create_file` of
 * `.agents/hooks.json` is judged as the write it is (review round 1, C1). The marker is the lift's,
 * set on every call, so one the payload carried is never believed.
 *
 * MALFORMED IS NOT ABSENT. A known tool whose args are not an object, or that lacks the field it
 * acts on (a write's path, `run_command`'s `CommandLine`), THROWS, and the gate asks: a renamed
 * field would otherwise lift to a payload with nothing to judge, and defer (review round 1, I1).
 *
 * SHELL CALLS ARE JUDGED WHERE THEY RUN. A `run_command` with a `Cwd` runs there, so that folder
 * becomes the payload's `cwd` (a relative one is joined to the workspace): the loss gate reads the
 * repository at `payload.cwd`, and judging a `git reset --hard` against the workspace while it ran
 * in another repository would let real loss through. The host's own `cwd` is kept as
 * `workspace_cwd`, which alone decides the sovereign-repo bypass.
 *
 * WRITE PATHS ARE THE WORKSPACE'S (final review F1). agy runs a hook with its process cwd in the
 * folder of `hooks.json` (`<ws>/.agents`, `~/.gemini/config`), so every path the call names (each
 * path key a gate reads, `agy_paths`, every `agy_candidates` entry) is made absolute against the
 * host's own `cwd`: `tests/a.test.mjs` resolved against the hook's cwd named `.agents/tests/…` and
 * passed every gate. A `~` path stays as given, for the gates to expand. The bodies do not change.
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
const malformed = (name, why) => new Error(`the Antigravity ${name} call ${why}`);

const PATH_KEYS = ['Path', 'TargetFile', 'AbsolutePath'];
const PATH_ALIASES = [['Path', 'path'], ['TargetFile', 'target_file'], ['AbsolutePath', 'file']];
const CONTENT_KEYS = ['content', 'Content', 'CodeContent'];
const REPLACEMENT_KEYS = ['new_string', 'Replacement', 'ReplacementContent'];

/**
 * The read-only tools: the only calls the rule gate treats as reads (controller ruling, review
 * round 1). Names from the two measured `agy` 1.5.20 sessions' tool lists.
 */
export const READ_TOOLS = new Set(['read_file', 'view_file', 'list_dir', 'find_by_name', 'grep_search',
  'read_url_content', 'search_web', 'command_status', 'list_permissions', 'read_resource', 'list_resources',
  'ask_question', 'wait', 'wait_5_seconds', 'list_browser_pages', 'read_browser_page',
  'capture_browser_screenshot', 'capture_browser_console_logs', 'browser_get_dom', 'list_plugin_accounts']);

/** The tools this map knows the arguments of; any other name has all its strings read. */
const KNOWN = new Set(['run_command', 'run_workflow', 'write_file', 'write_to_file', 'edit_file',
  'replace_file_content', 'multi_replace_file_content', 'invoke_subagent', ...READ_TOOLS]);

/** How deep an unknown tool's args are read, as the hook tap bounds its walk (js/hosts/hook-tap.mjs). */
const MAX_DEPTH = 12;
/**
 * How many strings (keys included) an unknown tool's call is read for. Each one is a path candidate
 * the rule gate resolves on disk (about 1 ms each, measured), so this bounds a call's cost near 3 s,
 * well under the handler's 15 s `timeout` (js/hosts/settings-groups.mjs), past which agy lets the call
 * through (its hooks page; not measured). Past it the lift THROWS, and the gate asks, as past
 * `MAX_DEPTH`.
 */
const MAX_STRINGS = 2000;
// A key naming a file: any `…Path`/`…File`/`…Filename` (`Path`, `FilePath`, `OutputFile`), any
// `Target…` but text (`TargetContent`).
const PATHY_RE = /^(?:target(?!_?content$)\w*|\w*(?:path|file|file_?name)s?)$/i;
/** A key in any case and spelling: `new_path`, `NewPath` and `newPath` are one key. */
const keyForm = (k) => k.toLowerCase().replace(/[_-]/g, '');

/**
 * Every string under `v`: `paths` for a path-like key (`PATHY_RE`, or any form of a key in
 * `pathKeys`), `texts` for the rest, and each object key into `keys` when it is given (a
 * credential can be a key: review round 4, F1). Too deep THROWS.
 */
function strings(v, key, depth, texts, paths, pathKeys = new Set(), keys = null) {
  if (depth > MAX_DEPTH) throw malformed('tool', `nests its arguments deeper than ${MAX_DEPTH} levels`);
  if (typeof v === 'string') {
    (key !== null && (PATHY_RE.test(key) || pathKeys.has(keyForm(key))) ? paths : texts).push(v);
    return;
  }
  if (Array.isArray(v)) { for (const x of v) strings(x, key, depth + 1, texts, paths, pathKeys, keys); return; }
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (keys) keys.push(k);
      strings(x, k, depth + 1, texts, paths, pathKeys, keys);
    }
  }
}

/** `run_command` runs PowerShell on Windows (observed: PowerShell provider error text), else a POSIX shell. */
const shellOf = (platform) => (platform === 'win32' ? 'PowerShell' : 'Bash');

/**
 * `tool_input` with the bodies set: each joined from every key that can carry it. For a tool the
 * map does not know, the rule is CLOSED (review round 4, controller ruling R1-R2): every string of
 * its call (`args` and `rest`, the other keys of `toolCall` but `name` and `id`), object keys
 * included, joins `content`, and each is a path candidate in `agy_candidates`, which the rule gate
 * runs through its gate-config, External Gate and rule-store checks (a string that names no file
 * matches nothing there). The path-like keys still name the call's files (`file_path` the first,
 * the rest in `agy_paths`), so the ownership and test-note checks read a file, not any string.
 */
function withBodies(input, args, known, pathKeys = new Set(), rest = {}) {
  const out = { ...input };
  if (known) {
    const content = allStr(args, CONTENT_KEYS);
    if (content !== undefined) out.content = content;
  } else {
    const texts = [];
    const paths = [];
    const keys = [];
    strings(args, null, 0, texts, paths, pathKeys, keys);
    // `toolCall`'s other keys read as if they were args': an extra field is still read.
    strings(rest, null, 0, texts, paths, pathKeys, keys);
    // A path candidate is text too: a key read as a path (`Profile`, `Keyfile`, `Destination`) may
    // hold a credential, and no value is exempt from the secret scan (review round 3, I2).
    const every = [...texts, ...paths, ...keys];
    if (every.length > MAX_STRINGS) throw malformed('tool', `carries more than ${MAX_STRINGS} strings`);
    if (every.length) out.content = every.join('\n');
    // Always set, so a value the args carried under this key is never what the gate reads. Which of
    // them can name a file is the gate's to say (`nameable`, js/hosts/hooks-rule.mjs): this module has no `path`.
    out.agy_candidates = [...new Set(every)].filter(Boolean);
    const all = [...new Set([...(out.file_path === undefined ? [] : [out.file_path]), ...paths].filter(Boolean))];
    if (all.length) {
      out.file_path = all[0];
      if (all.length > 1) out.agy_paths = all.slice(1);
    }
  }
  const replacement = allStr(args, REPLACEMENT_KEYS);
  if (replacement !== undefined) out.new_string = replacement;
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
 * `call_mcp_tool`'s arguments for the MCP tool it calls, or undefined. UNVERIFIED NESTING: the
 * `{ ServerName, ToolName, Arguments }` shape is named by this module's header alone, never
 * measured in a payload; an `Arguments` given as a string is read as JSON. A string that is no
 * JSON THROWS, and the gate asks: its shell would otherwise run unread (Gemini review F2).
 */
function mcpArguments(args) {
  const raw = args.Arguments;
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { throw malformed('call_mcp_tool', 'carries Arguments that are not JSON'); }
  }
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : undefined;
}
/**
 * The keys `shellCallsOf` (js/hosts/hooks-shell.mjs) reads a shell call by, as the MCP tool got them, with
 * `CommandLine` as `command`: a Context Mode `ctx_execute` behind `call_mcp_tool` is the shell its
 * direct `mcp_context-mode_ctx_execute` name is. A `Cwd` stays inside: a shell call is judged in
 * the folder the host names, never one an MCP argument does.
 */
function mcpShellKeys(inner) {
  if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return {};
  const out = {};
  for (const k of ['language', 'code', 'commands', 'command']) if (inner[k] !== undefined) out[k] = inner[k];
  if (typeof inner.CommandLine === 'string' && typeof out.command !== 'string') out.command = inner.CommandLine;
  return out;
}

/** The tools that act on a file, so a call naming none is malformed rather than empty. */
const NEEDS_PATH = new Set(['write_file', 'write_to_file', 'edit_file', 'replace_file_content',
  'multi_replace_file_content', 'sed_file', 'notebook_edit']);

/**
 * One Antigravity tool call as Claude's `{ tool_name, tool_input }`.
 * THROWS on malformed args (not an object; a known tool without the field it acts on).
 * @param {string} name  `toolCall.name`
 * @param {object} args  `toolCall.args`
 * @param {string} [platform]  picks `PowerShell` or `Bash` for a shell call
 * @param {string[]} [ruleKeys]  the rule gate's path keys (`RULE_PATH_KEYS`, js/hosts/hooks-gate.mjs):
 *   any case or spelling of one names a file of an unknown tool. This module imports nothing, so
 *   the gate passes its own list in (`readPayload`); a caller that judges writes must pass it too.
 * @param {object} [rest]  `toolCall`'s keys but `name`, `id` and `args`, read with an unknown tool's args
 * @returns {{ tool_name: string, tool_input: object }}
 */
export function toolOf(name, args, platform = process.platform, ruleKeys = [], rest = {}) {
  const n = String(name);
  const pathKeys = new Set(ruleKeys.map(keyForm));
  if (args !== undefined && (!args || typeof args !== 'object' || Array.isArray(args))) {
    throw malformed(n, 'carries args that are not an object');
  }
  const a = args || {};
  const known = KNOWN.has(n);
  const command = shellText(n, a);
  if (command === undefined && (n === 'run_command' || n === 'run_workflow')) {
    throw malformed(n, 'carries no command line (`CommandLine`, `Script`, `ScriptPath`)');
  }
  // `file_path` is the first path the call names; each other one is kept under a key the rule
  // gate also reads (`RULE_PATH_KEYS`), so a call naming two files has both judged.
  const file = firstStr(a, PATH_KEYS);
  if (file === undefined && NEEDS_PATH.has(n)) throw malformed(n, 'names no file (`Path`, `TargetFile`, `AbsolutePath`)');
  const at = file === undefined ? {} : { file_path: file };
  for (const [from, to] of PATH_ALIASES) if (typeof a[from] === 'string' && a[from] && a[from] !== file) at[to] = a[from];
  if (command !== undefined) {
    // Any path and body it also carries stay readable: tool-gate judges such a call by both halves.
    // `run_workflow` runs PYTHON (`Script`, `ScriptPath`, `Args`; Gemini review F1): its text stays a
    // shell line, which still catches a literal `git push`, and every string of its args is read as
    // an unknown tool's, for Law I and the path candidates. `ScriptPath` names the script it RUNS,
    // never a file it writes, so the call names no file of its own: the candidates carry it.
    const workflow = n === 'run_workflow';
    const input = withBodies({ ...a, ...at, command }, a, known && !workflow, pathKeys, rest);
    if (workflow) {
      delete input.agy_paths;
      if (at.file_path === undefined) delete input.file_path;
      else input.file_path = at.file_path;
    }
    if (typeof a.Cwd === 'string' && a.Cwd) input.cwd = a.Cwd;
    else delete input.cwd;
    return { tool_name: shellOf(platform), tool_input: input };
  }
  if (READ_TOOLS.has(n)) {
    return { tool_name: n === 'read_file' || n === 'view_file' ? 'Read' : n, tool_input: { ...a, ...at } };
  }
  switch (n) {
    case 'write_file': case 'write_to_file':
      return { tool_name: 'Write', tool_input: withBodies({ ...a, ...at }, a, true) };
    case 'edit_file': case 'replace_file_content': {
      const old = allStr(a, ['Target', 'TargetContent']);
      return { tool_name: 'Edit', tool_input: withBodies({ ...a, ...at, ...(old === undefined ? {} : { old_string: old }) }, a, true) };
    }
    case 'multi_replace_file_content': {
      const chunks = Array.isArray(a.ReplacementChunks) ? a.ReplacementChunks : [];
      const edits = chunks.map((c) => {
        const o = c && typeof c === 'object' ? c : {};
        return { old_string: allStr(o, ['TargetContent', 'Target']), new_string: allStr(o, REPLACEMENT_KEYS) };
      });
      // Its chunk shape is unverified, so every string it carries is scanned as well.
      const texts = [];
      strings(a.ReplacementChunks, null, 0, texts, []);
      const input = withBodies({ ...a, ...at, edits }, a, true);
      if (texts.length) input.content = [input.content, ...texts].filter((t) => t !== undefined).join('\n');
      return { tool_name: 'MultiEdit', tool_input: input };
    }
    case 'sed_file': case 'notebook_edit':
      // Their body keys are unverified: read like an unknown tool's.
      return { tool_name: 'Edit', tool_input: withBodies({ ...a, ...at }, a, false, pathKeys, rest) };
    case 'invoke_subagent':
      // `TypeName` names the agent: Claude's `subagent_type`, which the usage count reads (Gemini review F9).
      return { tool_name: 'Task', tool_input: { ...a, ...(str(a.Prompt) === undefined ? {} : { prompt: a.Prompt }),
        ...(str(a.TypeName) ? { subagent_type: a.TypeName } : {}) } };
    case 'call_mcp_tool':
      // Read whole as an unknown tool, plus the MCP tool's shell keys at the top (`mcpShellKeys`).
      return { tool_name: n, tool_input: { ...withBodies({ ...a, ...at }, a, false, pathKeys, rest), ...mcpShellKeys(mcpArguments(a)) } };
    default:
      // The name as given, every string read: with a path it reaches the rule gate as a write.
      return { tool_name: n, tool_input: withBodies({ ...a, ...at }, a, false, pathKeys, rest) };
  }
}

const isAbs = (p) => /^(?:[a-zA-Z]:[\\/]|[\\/])/.test(p);
/** `rel` under the folder `ws`, joined with the separator `ws` is spelled with. */
const under = (ws, rel) => `${ws.replace(/[\\/]+$/, '')}${ws.includes('\\') && !ws.includes('/') ? '\\' : '/'}${rel}`;
/**
 * A path as the workspace `ws` reads it. An absolute one, a home-relative `~` one (the gates expand
 * that, and a joined one would name no home) and a drive-relative `C:x` one stay as given.
 */
const fromWorkspace = (ws, p) => (typeof p !== 'string' || !p || isAbs(p) || /^(?:~|[a-zA-Z]:)/.test(p) ? p : under(ws, p));
/** The path keys this lift writes, read even when a caller passes no `ruleKeys`. */
const OWN_PATH_KEYS = ['file_path', 'path', 'target_file', 'file'];

/**
 * An Antigravity hook payload as Claude's: `tool_name`/`tool_input` from `toolCall`, `session_id`
 * from `conversationId`, `transcript_path` from `transcriptPath`, `hook_event_name` from
 * `hookEventName`. Every other key is kept, and a Claude-named key already present wins.
 *
 * FAIL CLOSED on a PreToolUse whose `toolCall` this cannot read: it THROWS, and the gate's catch
 * turns that into a `force_ask` naming it. A changed payload shape must never read as "no tool
 * call, nothing to judge". Any other absence (`{}`, a Stop) passes through.
 */
export function fromAntigravity(p, platform = process.platform, ruleKeys = []) {
  if (!p || typeof p !== 'object') return p;
  const out = { ...p };
  if (out.session_id === undefined && typeof p.conversationId === 'string') out.session_id = p.conversationId;
  if (out.transcript_path === undefined && typeof p.transcriptPath === 'string') out.transcript_path = p.transcriptPath;
  if (out.hook_event_name === undefined && typeof p.hookEventName === 'string') out.hook_event_name = p.hookEventName;
  // `agy_read` and `agy_unknown` are this lift's to set, never the payload's.
  delete out.agy_read;
  delete out.agy_unknown;
  if (out.tool_name !== undefined || out.tool_input !== undefined) return out;
  const call = p.toolCall;
  if (call === undefined) {
    if (out.hook_event_name === 'PreToolUse') throw new Error('the Antigravity payload carries no toolCall to judge');
    return out;
  }
  if (!call || typeof call !== 'object' || typeof call.name !== 'string' || !call.name) {
    throw new Error('the Antigravity toolCall carries no tool name');
  }
  // `{ name, args, id }` is the measured shape. A call with no `args` but other keys carries its
  // arguments under a name this does not know (`Args`): it THROWS, and the gate asks, for every tool,
  // since a known one would lift to nothing to judge and an unknown shell would run unjudged (F3).
  const rest = Object.fromEntries(Object.entries(call).filter(([k]) => k !== 'name' && k !== 'id' && k !== 'args'));
  if (call.args === undefined && Object.keys(rest).length) {
    throw new Error('the Antigravity toolCall carries its arguments under another key than args');
  }
  const { tool_name, tool_input } = toolOf(call.name, call.args, platform, ruleKeys, KNOWN.has(call.name) ? {} : rest);
  out.tool_name = tool_name;
  out.tool_input = tool_input;
  out.agy_read = READ_TOOLS.has(call.name);
  // A tool the map does not know: its secret is Law I's even when no path names its file.
  // `run_workflow`'s Python is read the same way (Gemini review F1): a credential in its `Script`,
  // where no path names a file, is still Law I's.
  out.agy_unknown = !KNOWN.has(call.name) || call.name === 'run_workflow';
  // Every file the call names is read where the workspace reads it (final review F1): agy runs a
  // hook in the folder of hooks.json, so a gate resolving a relative path against its own cwd would
  // judge `<ws>/.agents/<path>`, a file nobody named. Against the host's `cwd`, never a shell `Cwd`.
  if (typeof p.cwd === 'string' && isAbs(p.cwd)) {
    for (const k of new Set([...OWN_PATH_KEYS, ...ruleKeys])) {
      if (typeof tool_input[k] === 'string') tool_input[k] = fromWorkspace(p.cwd, tool_input[k]);
    }
    for (const k of ['agy_paths', 'agy_candidates']) {
      if (Array.isArray(tool_input[k])) tool_input[k] = tool_input[k].map((c) => fromWorkspace(p.cwd, c));
    }
  }
  if (typeof tool_input.command === 'string' && typeof tool_input.cwd === 'string') {
    const ws = typeof p.cwd === 'string' ? p.cwd : '';
    // The workspace the host sent stays apart: the exclusion list is matched against it, never
    // against a folder the agent chose (`sessionDir` in ./hooks-gate.mjs).
    if (ws) out.workspace_cwd = ws;
    out.cwd = isAbs(tool_input.cwd) || !ws ? tool_input.cwd : under(ws, tool_input.cwd);
    // The shell reader joins `tool_input.cwd` to `payload.cwd` again: one join, here (Gemini review F3).
    tool_input.cwd = out.cwd;
  }
  return out;
}
