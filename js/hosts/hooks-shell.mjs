/**
 * How the gates read a shell command: the root-scan check (Doctrine ops 2), the shell-write reader
 * (`shellWriteTargets`, External Gate's shell half), the one bash/PowerShell reading every gate is
 * handed (`shellReading`), the outward-facing act (`outboundAct`) and the shell calls a payload
 * carries (`shellCallsOf`). Pure readers: no verdict, no module state, no stdout, so nothing here
 * imports the gate plumbing (`./hooks-gate.mjs`).
 *
 * Two twin regions live here, each between its BEGIN and END markers: `shell-write` (tests/twins.mjs
 * copies it into adapters/opencode/plugins/geneseed-guard.js) and `shell-language` (byte for byte,
 * by hand; tests/plugins/guard.test.mjs diffs both).
 */
import path from 'node:path';
import { stripStructure } from './loss.mjs';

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
const OUTBOUND_RE = /(?:^|[\s;&|(`"'])(?:npm|npx|np|pnpm|yarn|gh)(?:\.cmd|\.exe)?(?=[\s;&|)`"']|$)/i;
const OUTBOUND_WRAPPERS = new Set(['env', 'sudo', 'doas', 'command', 'time', 'nice', 'nohup', 'exec']);
// npm verbs that only name `publish` as their subject: help about it, a package's metadata.
const NPM_ABOUT = new Set(['help', 'view', 'info', 'show', 'search', 'v']);
// `gh api` (F43): the flags that take the next word as their value, the flags that make the
// default method POST (a body), and the endpoint that creates a release.
const GH_API_VALUED = new Set(['-X', '--method', '-F', '--field', '-f', '--raw-field', '-H', '--header',
  '--hostname', '--input', '-q', '--jq', '-p', '--preview', '-t', '--template', '--cache']);
const GH_API_BODY = new Set(['-F', '--field', '-f', '--raw-field', '--input']);
const GH_RELEASES_RE = /(?:^|\/)repos\/[^/\s]+\/[^/\s]+\/releases\/?(?:[?#].*)?$/i;
const outboundProg = (t) => t.split(/[\\/]/).pop().toLowerCase().replace(/\.(?:cmd|exe)$/, '');

/**
 * Whether a `gh api` call's arguments create a release: a POST to `repos/<o>/<r>/releases`. The
 * method is `-X`/`--method` when given, else POST once a field or `--input` adds a body (gh's own
 * default), else GET.
 */
function ghApiRelease(args) {
  let method = null;
  let body = false;
  let endpoint = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const eq = a.startsWith('--') ? a.indexOf('=') : -1;
    const flag = eq > 0 ? a.slice(0, eq) : a;
    let value = eq > 0 ? a.slice(eq + 1) : null;
    // A short flag may carry its value attached: `-XPOST`, `-ftag_name=v1`.
    const short = /^-[XFfHqpt]./.test(a) ? a.slice(0, 2) : null;
    if (short) value = a.slice(2);
    const name = short || flag;
    if (GH_API_BODY.has(name)) body = true;
    if (GH_API_VALUED.has(name)) {
      if (value === null) { value = args[i + 1]; i += 1; }
      if (name === '-X' || name === '--method') method = String(value || '').toUpperCase();
      continue;
    }
    if (!a.startsWith('-') && endpoint === null) endpoint = a;
  }
  return (method || (body ? 'POST' : 'GET')) === 'POST' && endpoint !== null && GH_RELEASES_RE.test(endpoint);
}

/**
 * The act a command carries, as `{ act, direct }`, or null. `act` is `publish` (`npm publish`,
 * `pnpm publish` or berry's `yarn npm publish` with no `--dry-run`, v1's `yarn publish`, which has
 * no dry run, or the `np` tool, bare or through `npx`, with no `--preview`), `release` (`gh release
 * create`, or a `gh api` POST to a repository's `releases`) or `admin-merge` (`gh pr merge` with
 * `--admin`). No OpenCode key can read a `gh api` method, so that form is never `direct`. A plain `gh pr merge` is no act:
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
    } else if (prog === 'pnpm') {
      if (pos.includes('publish') && !NPM_ABOUT.has(pos[0]) && !args.includes('--dry-run')) act = 'publish';
      direct = direct && toks[0] === 'pnpm' && args[0] === 'publish';
    } else if (prog === 'yarn') {
      // Berry's `yarn npm publish` has `--dry-run`; v1's `yarn publish` has none, so it always counts.
      const at = pos.findIndex((t, i) => t === 'publish' && (i === 0 || pos[i - 1] === 'npm'));
      if (at !== -1 && !(at > 0 && args.includes('--dry-run'))) act = 'publish';
      direct = direct && toks[0] === 'yarn' && (args[0] === 'publish' || (args[0] === 'npm' && args[1] === 'publish'));
    } else if (prog === 'gh' && pos[0] === 'api') {
      if (ghApiRelease(args.slice(args.indexOf('api') + 1))) act = 'release';
      direct = false;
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
// ---- shell-language twin: BEGIN — js/hosts/hooks-shell.mjs and adapters/opencode/plugins/geneseed-guard.js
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

// For the git gate (`./hooks-git.mjs`), which reads a command with the same lexers.
export { scanSegments, lossSegments, SCAN_TOKEN_RE, unquote };
