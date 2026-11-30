/**
 * `splitCarrier` — cut a rendered carrier into chunks that each fit one file of a host that caps
 * what it reads per file.
 *
 * Antigravity truncates every `AGENTS.md` and every rules file at 24 000 bytes, on a line
 * boundary and without a word, so a carrier past the cap loses its tail unannounced. Ours is
 * 22 000 per file (`CARRIER_FILE_CAP`), frontmatter included, which leaves the host's own
 * counting room to differ. Cut at `\n## ` headings so a section is never torn when it can stay
 * whole; a section bigger than one file is cut at line boundaries; a single line bigger than one
 * file (none exists in the carrier today) is cut by characters rather than lost.
 *
 * `chunks.join('') === text`, always: nothing is added, dropped or rewrapped, so the caller can
 * prefix each chunk with whatever its file needs and the reader sees the original text in order.
 */

/** Our per-file cap, bytes of UTF-8, frontmatter included. The host's is 24 000. */
export const CARRIER_FILE_CAP = 22000;

/**
 * What `s` weighs on disk, UTF-8, when each line ends in `eol`: `writeText` writes the platform's
 * line ending, so on Windows every line feed of the text is two bytes in the file the host reads.
 */
const sizer = (eol) => (s) => Buffer.byteLength(s, 'utf8')
  + (eol === '\n' ? 0 : (s.split('\n').length - 1) * (eol.length - 1));

/** `text` split before every line that starts with `## `, so each piece is one section. */
function sections(text) {
  const out = [];
  let from = 0;
  for (const m of text.matchAll(/\n(?=## )/g)) {
    out.push(text.slice(from, m.index + 1));
    from = m.index + 1;
  }
  out.push(text.slice(from));
  return out;
}

/** Pieces of `piece`, each at most `room` bytes: whole lines, or characters for an over-long line. */
function cutLines(piece, room, bytes) {
  const out = [];
  let cur = '';
  const flush = () => { if (cur) { out.push(cur); cur = ''; } };
  for (const line of piece.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    if (bytes(cur) + bytes(line) <= room) { cur += line; continue; }
    flush();
    if (bytes(line) <= room) { cur = line; continue; }
    for (const ch of line) {
      if (bytes(cur) + bytes(ch) > room) flush();
      cur += ch;
    }
  }
  flush();
  return out;
}

/**
 * @param {string} text
 * @param {number} [capBytes] the most one file may weigh
 * @param {number} [headerBytes] what each of chunks 2..n gains from its file (the rules frontmatter)
 * @param {number} [firstHeaderBytes] what chunk 1 gains from its file: the user's own text in
 *   `AGENTS.md` around the managed block, and the block's two delimiter lines
 * @param {string} [eol] the line ending the file will be written with; every line feed counts as its length
 * @returns {string[]} always at least one chunk. When `firstHeaderBytes` leaves chunk 1 no room at
 *   all, chunk 1 is the empty string and the text starts in chunk 2: the caller names the problem.
 */
export function splitCarrier(text, capBytes = CARRIER_FILE_CAP, headerBytes = 0, firstHeaderBytes = headerBytes, eol = '\n') {
  const bytes = sizer(eol);
  const chunks = firstHeaderBytes >= capBytes ? [''] : [];
  let cur = '';
  const room = () => capBytes - (chunks.length === 0 ? firstHeaderBytes : headerBytes);
  const flush = () => { chunks.push(cur); cur = ''; };
  for (const section of sections(text)) {
    if (section === '') continue;
    if (bytes(cur) + bytes(section) <= room()) { cur += section; continue; }
    if (cur) flush();
    if (bytes(section) <= room()) { cur = section; continue; }
    // One section past a whole file: whole lines, the last piece left open for the next section.
    const pieces = [];
    let rest = section;
    while (rest) {
      const [head] = cutLines(rest, room(), bytes);
      pieces.push(head);
      rest = rest.slice(head.length);
      if (rest) chunks.push(pieces.pop());
    }
    cur = pieces.pop() ?? '';
  }
  if (cur || chunks.length === 0) flush();
  return chunks;
}
