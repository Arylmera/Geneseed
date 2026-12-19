/**
 * THE READ HALF OF THE CONTEXT GATE: Context Economy's "read the slice, not the whole file", held
 * at the tool boundary on Claude Code and OpenClaude.
 *
 * WHY. tokenhabit over seven days of this machine's transcripts (2026-12-19): 40 whole-file Reads
 * of text returned more than 20 KB each, about 1.6 M characters (~400 K tokens) in all. The
 * doctrine already says to search first and read a range, and the agent did not. Every token a
 * Read returns is re-sent on every later turn of the session, so a whole 40 KB file read for ten
 * lines costs far more than the one call.
 *
 * WHAT IT REFUSES. A `Read` call with neither `offset` nor `limit`, of a regular file over
 * `READ_SIZE_LIMIT` bytes. The refusal is a `deny`, whose reason reaches the MODEL (an `ask` would
 * stop the user on every large file). The way out is in the reason: the same call with `limit`
 * set reads the whole file, so a file the agent truly needs whole costs one round trip, never a
 * dead end. A ranged Read lets a later Edit through: 8 301 Edits after a ranged-only Read in
 * fourteen days of transcripts here, none refused as "not read".
 *
 * WHAT IT LEAVES. An image, a PDF and a notebook (`UNGATED_EXT`): Claude Code returns those as
 * image or document blocks, where `limit` means nothing, and 4.9 M of the 7.0 M characters over
 * the limit in that week were base64 screenshots, a cost the byte size does not measure. A path it
 * cannot stat (missing, a directory, no access): the Read reports that itself. Any error at all:
 * a size note that cannot decide must let the read through, never ask, so nothing here throws.
 *
 * ON THE HOOK PATH. Imported by `./hooks-tool.mjs`, which runs on every Skill, Agent and Read call:
 * node builtins only, and one `statSync`, never a read of the file.
 */
import { statSync } from 'node:fs';
import path from 'node:path';

/** Above this many bytes, a Read with no range is refused. The p95 of Reads here was 43 KB, the median 3.4 KB. */
export const READ_SIZE_LIMIT = 20 * 1024;

/** Extensions Claude Code's Read returns as an image or a document block, not as lines of text. */
export const UNGATED_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.tif', '.tiff',
  '.pdf', '.ipynb']);

/**
 * Whether raw hook stdin is a `Read` call, read without parsing it: for the failure paths
 * (`toolGate`'s payload read, the entry's `verbFailed`), where the payload may not parse at all.
 * A Read whose gate cannot run is let through, never asked about: this gate is a size note, and
 * an ask on every Read while a module is broken would stop the user on every file.
 */
export const READ_PAYLOAD_RE = /"tool_name"\s*:\s*"Read"/;

/** `offset` or `limit` present with any value the host would read as a range. */
const ranged = (ti) => ['offset', 'limit', 'pages'].some((k) => ti[k] !== undefined && ti[k] !== null && ti[k] !== '');

/**
 * `{ file, bytes }` when this payload is a whole-file Read the gate refuses, else null.
 * `stat` is injectable for the table test; the hook passes none.
 */
export function readSizeVerdict(payload, stat = statSync) {
  try {
    if (!payload || payload.tool_name !== 'Read') return null;
    const ti = payload.tool_input;
    if (!ti || typeof ti !== 'object' || ranged(ti)) return null;
    const file = ti.file_path;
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

/** The deny reason, to the model: what was refused, why, and the two ways on. */
export function readSizeReason({ file, bytes }) {
  const kb = Math.round(bytes / 1024);
  return `Geneseed (Context Economy): ${path.basename(file)} is ${kb} KB, and this Read has no offset or limit, `
    + 'so the whole file would stay in the context for the rest of the session. '
    + 'Grep for the lines you need, then Read that range with offset and limit. '
    + 'If you need the whole file, call Read again with limit set (limit: 2000 reads what a plain Read would).';
}
