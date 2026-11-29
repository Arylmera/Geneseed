/**
 * `splitCarrier` — cuts a carrier into chunks that each fit a host's per-file read cap
 * (Antigravity truncates every `AGENTS.md` and rule file at 24 000 bytes, silently).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { splitCarrier } from '../../js/build/carrier-split.mjs';

const bytes = (s) => Buffer.byteLength(s, 'utf8');

test('a short text is one chunk', () => {
  assert.deepEqual(splitCarrier('a'.repeat(10)), ['aaaaaaaaaa']);
});

test('two 15 000-byte sections become two chunks, each starting at its heading', () => {
  const section = (n) => `## ${n}\n${`${'x'.repeat(99)}\n`.repeat(149)}`; // 5 + 14 900 bytes ~ 15 000
  const text = `${section('One')}${section('Two')}`;
  const chunks = splitCarrier(text);
  assert.equal(chunks.length, 2);
  assert.ok(chunks[0].startsWith('## One\n'));
  assert.ok(chunks[1].startsWith('## Two\n'));
  assert.equal(chunks.join(''), text);
  for (const c of chunks) assert.ok(bytes(c) <= 22000);
});

test('one 50 000-byte section with no heading splits at line boundaries into 3 chunks', () => {
  const text = `${`${'y'.repeat(99)}\n`.repeat(500)}`; // 500 lines of 100 bytes
  const chunks = splitCarrier(text);
  assert.equal(bytes(text), 50000);
  assert.deepEqual(chunks.map(bytes), [22000, 22000, 6000]);
  assert.equal(chunks.join(''), text);
});

test('multibyte text is counted in bytes, not characters', () => {
  const text = `${'é'.repeat(49)}\n`.repeat(500); // 99 bytes per line
  const chunks = splitCarrier(text);
  for (const c of chunks) assert.ok(bytes(c) <= 22000, `chunk is ${bytes(c)} bytes`);
  assert.ok(chunks.length >= 3);
  assert.equal(chunks.join(''), text);
});

test('headerBytes reserves room in every chunk', () => {
  const text = `${`${'z'.repeat(99)}\n`.repeat(500)}`;
  const chunks = splitCarrier(text, 22000, 100);
  assert.deepEqual(chunks.map(bytes), [21900, 21900, 6200]);
  for (const c of chunks) assert.ok(bytes(c) + 100 <= 22000);
  const tight = splitCarrier(text, 22000, 200);
  for (const c of tight) assert.ok(bytes(c) + 200 <= 22000);
  assert.equal(tight.join(''), text);
});

test('firstHeaderBytes reserves extra room in chunk 1 only', () => {
  const text = `${`${'w'.repeat(99)}\n`.repeat(500)}`;
  const chunks = splitCarrier(text, 22000, 0, 5000);
  // chunk 1 holds 17 000 bytes (170 lines); the rest use the full 22 000 (220 lines each)
  assert.deepEqual(chunks.map(bytes), [17000, 22000, 11000]);
  assert.equal(chunks.join(''), text);
});

test('sections are packed greedily and a heading starts the next chunk, never a line inside it', () => {
  const sec = (n) => `## S${n}\n${`${'q'.repeat(99)}\n`.repeat(99)}`; // 10 000 bytes
  const text = [1, 2, 3, 4, 5].map(sec).join('');
  const chunks = splitCarrier(text);
  assert.equal(chunks.length, 3);
  assert.deepEqual(chunks.map((c) => c.match(/^## S\d/gm).length), [2, 2, 1]);
  assert.equal(chunks.join(''), text);
});

test('empty text is one empty chunk', () => {
  assert.deepEqual(splitCarrier(''), ['']);
});

test('a CRLF file counts every line feed twice', () => {
  const text = `${'v'.repeat(99)}\n`.repeat(500); // 100 bytes a line as LF, 101 as CRLF
  const chunks = splitCarrier(text, 22000, 0, 0, '\r\n');
  assert.equal(chunks.join(''), text);
  // 217 lines of 101 bytes is 21 917, and a 218th would make 22 018: 217 + 217 + 66 lines
  assert.deepEqual(chunks.map((c) => bytes(c) + c.split('\n').length - 1), [21917, 21917, 6666]);
});

test('a first chunk with no room at all is empty and the text starts in chunk 2', () => {
  assert.deepEqual(splitCarrier('# A\nbody\n## B\nmore\n', 22000, 0, 22000), ['', '# A\nbody\n## B\nmore\n']);
  assert.deepEqual(splitCarrier('# A\n', 100, 0, 5000), ['', '# A\n']);
});
