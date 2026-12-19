/**
 * THE READ HALF OF THE CONTEXT GATE: Context Economy's "read the slice, not the whole file", held
 * at the tool boundary on every host: Claude Code, OpenClaude, Bob and Antigravity through
 * `./hooks-tool.mjs`, OpenCode through the guard plugin, which carries the block between the twin
 * markers below as a byte copy (tests/twins.mjs).
 *
 * WHY. tokenhabit over seven days of this machine's transcripts (2026-12-19): 40 whole-file Reads
 * of text returned more than 20 KB each, about 1.6 M characters (~400 K tokens) in all. The
 * doctrine already says to search first and read a range, and the agent did not. Every token a
 * Read returns is re-sent on every later turn of the session, so a whole 40 KB file read for ten
 * lines costs far more than the one call.
 *
 * WHAT IT REFUSES. A read call with no range key, of a regular file over `READ_SIZE_LIMIT`
 * bytes. The refusal is a `deny`, whose reason reaches the MODEL (an `ask` would stop the user on
 * every large file). The way out is in the reason, in the host's own words (`READ_HOST_WORDS`): the
 * same call with a range that covers the file reads it whole, so a file the agent truly needs
 * whole costs one round trip, never a dead end. A ranged Read lets a later Edit through: 8 301
 * Edits after a ranged-only Read in fourteen days of transcripts here, none refused as "not read".
 *
 * WHAT IT LEAVES. An image, a PDF and a notebook (`UNGATED_EXT`): the hosts return those as
 * image or document blocks, where a line range means nothing, and 4.9 M of the 7.0 M characters
 * over the limit in that week were base64 screenshots, a cost the byte size does not measure. A
 * path it cannot stat (missing, a directory, no access): the read reports that itself. Any error
 * at all: a size note that cannot decide must let the read through, never ask, so nothing here
 * throws.
 *
 * EACH HOST'S READ, with what one call returns at most, read 2026-12-19:
 * - Claude Code and OpenClaude: `Read`, `file_path`, `offset`/`limit`/`pages`, 2000 lines.
 * - Bob: `read_file`, `path`, `range` ("start-end"), 50 KB (`maxOutputBytes` in the bob-code
 *   extension's bundle).
 * - Antigravity: `view_file`/`read_file`, lifted to `Read` (`./antigravity-payload.mjs`) with its
 *   `StartLine`/`EndLine` kept beside `file_path`, 1600 lines or 96 KiB (the tool text in the agy
 *   binary).
 * - OpenCode: `read`, `filePath` (V1) or `path` (V2), `offset`/`limit`, 2000 lines or 50 KiB (its
 *   tool docs).
 * Every cap is above `READ_SIZE_LIMIT`, so a whole read between the two still costs what it says.
 * A key this table does not know that looks like a range (`RANGE_KEY_RE`) lets the call through:
 * a ranged read refused would leave the agent no way on.
 *
 * ON THE HOOK PATH. Imported by `./hooks-tool.mjs`, which runs on every Skill, Agent and Read call:
 * node builtins only, and one `statSync`, never a read of the file.
 */
import { statSync } from 'node:fs';
import path from 'node:path';

/**
 * Whether raw hook stdin is a `Read` call, read without parsing it: for the failure paths
 * (`toolGate`'s payload read, the entry's `verbFailed`), where the payload may not parse at all.
 * A Read whose gate cannot run is let through, never asked about: this gate is a size note, and
 * an ask on every Read while a module is broken would stop the user on every file.
 */
export const READ_PAYLOAD_RE = /"tool_name"\s*:\s*"Read"/;

// ---- read size twin: BEGIN — adapters/opencode/plugins/geneseed-guard.js carries everything down
// to the END marker as a byte copy (`node tests/twins.mjs --write`). Edit it here, never there.

/** Above this many bytes, a read with no range is refused. The p95 of Reads here was 43 KB, the median 3.4 KB. */
export const READ_SIZE_LIMIT = 20 * 1024;

/**
 * Extensions a host's read returns as an image or a document block, not as lines of text, or hands
 * to another tool (Bob's Office files go to `office_read`).
 */
export const UNGATED_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.tif', '.tiff',
  '.pdf', '.ipynb', '.docx', '.xlsx', '.pptx']);

/** Each host's name for its read tool, as its hook payload carries it: Claude's, Bob's, OpenCode's. */
const READ_TOOL_NAMES = new Set(['Read', 'read_file', 'read']);

/** A key that bounds a read: each host's own (the table above), and any key spelled like one. */
const RANGE_KEY_RE = /offset|limit|pages|range|(?:start|end)_?line/i;

/** A range key present with any value the host would read as a range. */
const readRanged = (ti) => Object.keys(ti).some((k) => RANGE_KEY_RE.test(k) && ti[k] !== undefined && ti[k] !== null && ti[k] !== '');

/**
 * `{ file, bytes }` when this payload is a whole-file read the gate refuses, else null. The
 * payload is Claude's shape (`tool_name`, `tool_input`, `cwd`); the file is the first of each
 * host's keys. `stat` is injectable for the table test; the hook passes none.
 */
export function readSizeVerdict(payload, stat = statSync) {
  try {
    if (!payload || !READ_TOOL_NAMES.has(payload.tool_name)) return null;
    const ti = payload.tool_input;
    if (!ti || typeof ti !== 'object' || readRanged(ti)) return null;
    const file = ti.file_path ?? ti.filePath ?? ti.path;
    if (typeof file !== 'string' || !file) return null;
    if (UNGATED_EXT.has(path.extname(file).toLowerCase())) return null;
    const abs = path.isAbsolute(file) || typeof payload.cwd !== 'string' ? file : path.resolve(payload.cwd, file);
    const st = stat(abs);
    if (!st || !st.isFile() || st.size <= READ_SIZE_LIMIT) return null;
    return { file, bytes: st.size };
  } catch {
    return null;
  }
}

/**
 * Each host's words for its read: the tool, its range keys, and the call that reads the whole file
 * anyway. Claude's is the default, and OpenClaude's is Claude's.
 */
const READ_HOST_WORDS = {
  claude: { tool: 'Read', keys: 'offset or limit', range: 'with offset and limit',
    whole: 'call Read again with limit set (limit: 2000 reads what a plain Read would)' },
  bob: { tool: 'read_file', keys: 'range', range: 'with range set to "start-end"',
    whole: 'call read_file again with range set to "1-99999"' },
  antigravity: { tool: 'view_file', keys: 'StartLine or EndLine', range: 'with StartLine and EndLine',
    whole: 'call view_file again with StartLine 1 and EndLine set' },
  opencode: { tool: 'read', keys: 'offset or limit', range: 'with offset and limit',
    whole: 'call read again with limit set (limit: 2000 reads what a plain read would)' },
};

/** The deny reason, to the model: what was refused, why, and the two ways on, in `host`'s words. */
export function readSizeReason({ file, bytes }, host = 'claude') {
  const w = READ_HOST_WORDS[host] || READ_HOST_WORDS.claude;
  const kb = Math.round(bytes / 1024);
  return `Geneseed (Context Economy): ${path.basename(file)} is ${kb} KB, and this ${w.tool} has no ${w.keys}, `
    + 'so the whole file would stay in the context for the rest of the session. '
    + `Grep for the lines you need, then ${w.tool} that range ${w.range}. `
    + `If you need the whole file, ${w.whole}.`;
}
// ---- read size twin: END
