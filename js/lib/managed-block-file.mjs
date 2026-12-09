/**
 * The managed block, on disk: write, remove and read the `<!-- BEGIN/END GENESEED -->` span in a
 * file the user co-owns (`CLAUDE.md`, `AGENTS.md`), and the OpenCode `AGENTS.md` sentinel.
 *
 * Split from `./managed-block.mjs`, which finds the block and has NO imports so the hook path can
 * load it; this file touches the disk (`fs.mjs`, `text.mjs`) and so stays off that path. Split
 * from the settings wiring module so the string helper `lstripNewlines` is not imported from a
 * wiring module by the emitters. Uninstall needs no backup because of what this file does:
 * a delimited block is the only thing ever written into a user's file, and only it is removed.
 */
import { existsSync, mkdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { readText, writeText } from './fs.mjs';
import { stripWhitespace, stripWhitespaceEnd } from './text.mjs';
import { blockDelimiters, blockSpan } from './managed-block.mjs';

// Where the block is: `blockSpan` (js/lib/managed-block.mjs), shared with the hook-side readers.
const delimiters = blockDelimiters;

/**
 * `_build_settings._managed_block_write` — 'created' | 'updated' | 'merged'.
 * Idempotent: a re-emit replaces the block, never stacks them.
 */
export function managedBlockWrite(p, content, blockId = 'GENESEED') {
  const [begin, end] = delimiters(blockId);
  const block = `${begin}\n${stripWhitespaceEnd(content)}\n${end}\n`;
  if (!existsSync(p)) {
    mkdirSync(path.dirname(p), { recursive: true });
    writeText(p, block);
    return 'created';
  }
  const existing = readText(p);
  const span = blockSpan(existing, blockId);
  if (span) {
    writeText(p, existing.slice(0, span[0]) + block + lstripNewlines(existing.slice(span[1])));
    return 'updated';
  }
  const sep = existing.endsWith('\n') ? '' : '\n';
  writeText(p, `${existing + sep}\n${block}`);
  return 'merged';
}

/** `_build_settings._managed_block_remove`. */
export function managedBlockRemove(p, blockId = 'GENESEED', whole = false) {
  if (!existsSync(p)) return;
  if (whole) {
    unlinkSync(p);
    return;
  }
  const existing = readText(p);
  const span = blockSpan(existing, blockId);
  if (!span) return;
  const rest = stripWhitespace(`${stripTrailingNewlines(existing.slice(0, span[0]))}\n`
    + `${lstripNewlines(existing.slice(span[1]))}`);
  if (rest) writeText(p, `${rest}\n`);
  else unlinkSync(p);
}

/**
 * The global OpenCode `AGENTS.md` sentinel. OpenCode loads `<cfg>/AGENTS.md` and, only when it
 * is ABSENT, `~/.claude/CLAUDE.md` — where a Claude-global install keeps the whole harness in
 * Claude dialect — so without an AGENTS.md the harness loads twice. The switch upstream is an
 * env var (`OPENCODE_DISABLE_CLAUDE_CODE_PROMPT`) no config file can set, so the file has to exist.
 * The carrier stays `AGENT.md`: this block only has to exist, and it is one line because it
 * lands in every system prompt. A user's own AGENTS.md already suppresses the fallback and is
 * left byte-for-byte alone; only an absent file or one carrying our block is written.
 */
export const OPENCODE_SENTINEL = 'AGENTS.md';

export function opencodeSentinelWrite(cfgDir) {
  const p = path.join(cfgDir, OPENCODE_SENTINEL);
  if (existsSync(p) && managedBlockRead(p) === null) return;
  managedBlockWrite(p, 'Geneseed keeps this block so OpenCode does not also load '
    + '~/.claude/CLAUDE.md; the harness is AGENT.md. Put your own rules outside the block.');
}

/** `_build_settings._managed_block_read` — the block's inner content, or null. */
export function managedBlockRead(p, blockId = 'GENESEED') {
  if (!existsSync(p)) return null;
  const text = readText(p);
  const span = blockSpan(text, blockId);
  if (!span) return null;
  // Between the two marker lines; an empty block has one newline, which is both ends.
  const block = text.slice(span[0], span[1]);
  return stripNewlines(block.slice(block.indexOf('\n') + 1, Math.max(block.lastIndexOf('\n'), 0)));
}

/** `str.lstrip("\n")`; the one copy — `native.mjs` and `opencode.mjs` import it from here. */
export function lstripNewlines(s) {
  return s.replace(/^\n+/, '');
}

function stripTrailingNewlines(s) {
  return s.replace(/\n+$/, '');
}

function stripNewlines(s) {
  return lstripNewlines(stripTrailingNewlines(s));
}
