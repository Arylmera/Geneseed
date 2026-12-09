// PYTHON NUMBER RENDERING — the bytes on users' disks, and after P4 the SPEC rather than a
// compatibility note.
//
// WHY THIS IS ABSOLUTE AND NOT A COMPARISON. While the reference lives,
// `tests/test_native_layer_parity.py::test_python_number_rendering_agrees` and
// `tests/test_opencode_extras_parity.py::test_json_container_rendering_agrees` ask CPython what
// it would have written and diff. When the reference goes there is nothing left to ask — and
// these functions are not "Python compatibility" any more, they ARE the definition of what
// Geneseed writes into a user's `opencode.json` and `settings.json`. A spec needs a corpus, not
// a second opinion.
//
// THIS FILE ALSO CLOSES `tests/mutate.mjs`'s M6, which was declared UNGATED for two phases. The
// hole was real and precisely stated: `1.0` and `1` are different values to Python's json
// round-trip and the same value to `JSON.parse`, and NO RECORDED CELL carries an integral float
// in its settings — so all 690 replay green whichever way the port behaves. The states worth
// fearing are the ones a clean fixture never reaches.
import test from 'node:test';
import assert from 'node:assert/strict';

import { parseJson, jsonDumpsIndent, jsonDumpsCompact, isDict } from '../../js/lib/json.mjs';
import { isDir, isFile, textWrites, withWriteRecord, writeBytes, writeText, writeTextAtomic } from '../../js/lib/fs.mjs';
import { which, within } from '../../js/lib/paths.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { makeSandbox } from '../helpers/sandbox.mjs';

// `isDict` over parsed JSON: an object is a dict; a NUMBER is not, although `parseJson` hands it
// back as a wrapper object — before, `"permission": 5` passed as a dict and the OpenCode merge
// wrote its git gate into a number that serialised back as `5`.
test('isDict is true for a parsed object and false for every parsed non-object', () => {
  const v = parseJson('{"o":{},"i":5,"f":1.0,"a":[],"s":"x","n":null,"b":true}');
  assert.equal(isDict(v), true);
  assert.equal(isDict(v.o), true);
  for (const k of ['i', 'f', 'a', 's', 'n', 'b']) assert.equal(isDict(v[k]), false, k);
});

// A read-modify-write is what every settings merge does: parse the user's file, change one key,
// write it back. Every OTHER key must come back as the reference would have written it.
const roundTrip = (text) => jsonDumpsCompact(parseJson(text));

test('an integral float survives a read-modify-write as an integral float', () => {
  // `temperature: 1.0` is the real shape — a model setting a user hand-edits, which the
  // generator re-reads and re-writes on every emit. Collapsed to `1`, it is a different value
  // to the tools that consume it, and the damage is silent and permanent.
  assert.equal(roundTrip('{"temperature": 1.0}'), '{"temperature": 1.0}');
  assert.equal(roundTrip('{"a": 0.0, "b": -0.0, "c": 2.0}'), '{"a": 0.0, "b": -0.0, "c": 2.0}');
});

test('a true integer stays an integer', () => {
  // The other direction, and the reason the first test cannot be satisfied by appending `.0`
  // to everything: `1` must NOT become `1.0`.
  assert.equal(roundTrip('{"n": 1, "z": 0, "neg": -7}'), '{"n": 1, "z": 0, "neg": -7}');
});

// WHAT IS PRESERVED IS THE TYPE, NOT THE SPELLING, and this test was wrong on its first draft
// in the way §7 of the handoff warns about: it asserted `1e10` comes back as `1e10`, which is a
// property the REFERENCE does not have either. CPython answers `10000000000.0`, and a port
// "fixed" to satisfy my expectation would have diverged from the thing it reproduces.
//
// The mechanism, once read rather than guessed: `JsonNumber` keeps the source text only to decide
// INT or FLOAT — whether it carried a `.` or an `e` — and the writer then renders `repr(float)`,
// which normalises the spelling. So the corpus below is CPython's own output, taken from
// `json.dumps(json.loads(...))`, not the input echoed back.
const CPYTHON = [
  ['0.1', '0.1'],
  ['1e10', '10000000000.0'],       // exponent expanded, and `.0` added
  ['1.5e-7', '1.5e-07'],           // and the exponent PADDED to two digits, unlike JS
  ['3.14159', '3.14159'],
  ['-2.5', '-2.5'],
];

test('a float renders as CPython renders it', () => {
  for (const [src, want] of CPYTHON) {
    assert.equal(roundTrip(`{"v": ${src}}`), `{"v": ${want}}`,
      `${src} did not render the way the reference renders it`);
  }
});

test('the indented writer preserves the same spellings', () => {
  // Both writers are used on user-owned files, so a fix in one that misses the other is a
  // defect that only shows up on whichever host takes the other path.
  assert.match(jsonDumpsIndent(parseJson('{"temperature": 1.0}')), /"temperature": 1\.0/);
  assert.match(jsonDumpsIndent(parseJson('{"n": 1}')), /"n": 1(?!\.)/);
});

// CONTAINER RENDERING — the other half of the same spec, and the successor to
// `tests/test_opencode_extras_parity.py::test_json_container_rendering_agrees` plus the corpus
// gate beside it (`test_the_corpus_reaches_the_shapes_the_emitted_files_do_not`). Every answer
// below was taken from CPython on 2026-08-16.
//
// THE FIXTURES ARE BUILT THROUGH `parseJson`, NOT AS OBJECT LITERALS, and that is not style: a
// bare JS number makes `formatValue` THROW on purpose, because `JSON.parse` has already collapsed
// int 1 and float 1.0 by the time the literal exists. Measured while writing this — the first
// draft threw.
// ⚠ AND `sortKeys` IS AN OPTION, NOT THE DEFAULT — the first draft of this table asserted
// sorted output from a plain `jsonDumpsCompact` and went red, which is §7's standing trap
// reached from the fixture side: I had measured `json.dumps(o, sort_keys=True)` and then held
// the port to a property its own default does not have. Both columns below are CPython's, taken
// separately: `json.dumps(o)` preserves insertion order and `json.dumps(o, sort_keys=True)` does
// not, and the `js/hosts/settings-*.mjs` modules have call sites of each.
const CONTAINERS = [
  // [source, compact (insertion order), sorted]
  ['{}', '{}', '{}'],
  ['[]', '[]', '[]'],
  ['{"b": 1, "a": 2}', '{"b": 1, "a": 2}', '{"a": 2, "b": 1}'],
  // sort_keys RECURSES. A sort applied only at the top level passes the row above and fails
  // this one, and an already-sorted corpus could not tell either from a missing sort.
  ['{"z": {"y": 1, "x": 2}, "a": [1, {"q": 1, "p": 2}]}',
    '{"z": {"y": 1, "x": 2}, "a": [1, {"q": 1, "p": 2}]}',
    '{"a": [1, {"p": 2, "q": 1}], "z": {"x": 2, "y": 1}}'],
  // ensure_ascii, including a character OUTSIDE the BMP: CPython emits a surrogate PAIR.
  ['{"s": "a — b", "e": "😀"}',
    '{"s": "a \\u2014 b", "e": "\\ud83d\\ude00"}',
    '{"e": "\\ud83d\\ude00", "s": "a \\u2014 b"}'],
  // Empty and nested containers, which the emitted themes — flat string/int maps — never carry.
  ['{"n": [[], {}, [{}]]}', '{"n": [[], {}, [{}]]}', '{"n": [[], {}, [{}]]}'],
];

test('containers render as CPython renders them', () => {
  for (const [src, compact, sorted] of CONTAINERS) {
    assert.equal(jsonDumpsCompact(parseJson(src)), compact,
      `${src} did not render the way json.dumps renders it`);
    assert.equal(jsonDumpsCompact(parseJson(src), { sortKeys: true }), sorted,
      `${src} did not render the way json.dumps(sort_keys=True) renders it`);
  }
  // The control that says the two columns are not the same function twice.
  assert.ok(CONTAINERS.some(([, c, s]) => c !== s),
    'no row where sorting changes the answer, so the sortKeys column asserts nothing');
});

test('the container corpus reaches the shapes the emitted files do not', () => {
  // THE GATE ON THE CORPUS, carried over in intent from the reference. The emitted themes are
  // flat string/int maps; if this corpus decayed to that, the separator and sort questions it
  // exists to answer would go untested while every row still passed.
  const parsed = CONTAINERS.map(([src]) => parseJson(src));
  const isFlat = (o) => o !== null && typeof o === 'object' && !Array.isArray(o)
    && Object.values(o).every((v) => v === null || typeof v !== 'object');
  assert.ok(parsed.filter(isFlat).length < parsed.length, 'the corpus is all flat maps');
  assert.ok(parsed.some((o) => Object.keys(o).length === 0), 'no empty container');
  assert.ok(parsed.some((o) => Object.values(o).some((v) => v && typeof v === 'object')),
    'no nested container');
  assert.ok(CONTAINERS.some(([src]) => [...src].some((c) => c.codePointAt(0) > 126)),
    'no non-ASCII string');
  // The two-level out-of-order map, named rather than merely present.
  assert.ok(CONTAINERS.some(([, , sorted]) => sorted.includes('{"p": 2, "q": 1}')),
    'no map whose keys are out of order at TWO levels — sort_keys is recursive, and an '
    + 'already-sorted corpus cannot tell a working sort from a missing one');
});

test('numbers nested in containers keep their spelling too', () => {
  // The vacuity guard for the two tests above: a wrapper applied only at the top level would
  // pass them both and still corrupt every real settings file, where the numbers live inside
  // objects and arrays.
  assert.equal(roundTrip('{"o": {"t": 1.0}, "a": [1.0, 2, 3.5]}'),
    '{"o": {"t": 1.0}, "a": [1.0, 2, 3.5]}');
});

// A path THROUGH a file is a definite "no", not an error. macOS/Linux report it as ENOTDIR (Windows
// as ENOENT, which is why only the posix CI jobs can turn this red): the folder-skill count asked
// `isFile(<skills>/brainstorm.md/SKILL.md)` and the web console's overview died on ENOTDIR.
test('isFile and isDir answer false, not throw, for a path through a file', () => {
  const sb = makeSandbox('gs-fs-');
  const d = sb.path;
  try {
    const f = path.join(d, 'brainstorm.md');
    fs.writeFileSync(f, 'x');
    assert.equal(isFile(f), true);
    assert.equal(isFile(path.join(f, 'SKILL.md')), false);
    assert.equal(isDir(path.join(f, 'nested')), false);
    assert.equal(isFile(path.join(d, 'absent.md')), false);
  } finally {
    sb.cleanup();
  }
});

// `which` NEVER finds a program just because it sits in the current directory. Every caller spawns
// what it returns (`git` from `upgrade`, `java` from `setup`, …), so a `git.exe` committed to an
// untrusted clone would run the moment a verb was typed inside it. Two routes reached the cwd: the
// `.` Windows prepends unless `NoDefaultCurrentDirectoryInExePath` is defined, and an EMPTY PATH
// entry, which joins to a cwd-relative name on every platform. Both are closed; a directory that
// IS on the search path is still found, which is the positive control.
test('which never searches the current directory unless PATH names it', () => {
  const sb = makeSandbox('gs-which-');
  const elsewhere = makeSandbox('gs-which-empty-');
  const savedCwd = process.cwd();
  const savedVar = process.env.NoDefaultCurrentDirectoryInExePath;
  const name = process.platform === 'win32' ? 'zzplanted.cmd' : 'zzplanted';
  try {
    fs.writeFileSync(path.join(sb.path, name), process.platform === 'win32' ? '@echo off\r\n' : '#!/bin/sh\n');
    fs.chmodSync(path.join(sb.path, name), 0o755);
    delete process.env.NoDefaultCurrentDirectoryInExePath;
    process.chdir(sb.path);
    assert.equal(which('zzplanted', elsewhere.path), null,
      'a program in the cwd was found though the search path does not name the cwd');
    assert.equal(which('zzplanted', `${elsewhere.path}${path.delimiter}`), null,
      'an empty PATH entry resolved to the current directory');
    assert.ok(which('zzplanted', sb.path), 'a program ON the search path was not found');
  } finally {
    process.chdir(savedCwd);
    if (savedVar === undefined) delete process.env.NoDefaultCurrentDirectoryInExePath;
    else process.env.NoDefaultCurrentDirectoryInExePath = savedVar;
    sb.cleanup();
    elsewhere.cleanup();
  }
});

// `within` over a ROOT parent. A drive root and `/` are the only canonical spellings that end in a
// separator, and the split left an empty last segment no child could match — so nothing was ever
// inside `D:\` or `/`. The negative rows keep the strip from turning into a prefix match.
const WITHIN_ROWS = process.platform === 'win32' ? [
  ['D:\\x\\y', 'D:\\', true],
  ['d:/x', 'D:\\', true],
  ['D:\\x', 'D:\\x\\', true],
  ['E:\\x', 'D:\\', false],
  ['D:\\xy', 'D:\\x', false],
] : [
  ['/x/y', '/', true],
  ['/x', '/x/', true],
  ['/xy', '/x', false],
];
for (const [child, parent, want] of WITHIN_ROWS) {
  test(`within(${child}, ${parent}) is ${want}`, () => {
    assert.equal(within(child, parent), want);
  });
}

// Windows refuses a rename over a file another process holds open (EPERM), and a reader that polls a file holds it
// open for the length of each read. The learn worker's final verdict went through here and was lost that way: the
// rename threw, `writeLearnLast` swallowed it, and `learn-last.json` said `running` forever after a run that had
// succeeded (the flake in learn_worker.test.mjs; a copy of it with a busy poller failed 3 runs of 3). A thread holds
// the file open for 300 ms while the main thread writes: the write must wait the hold out and land, not throw. POSIX
// renames over an open file freely, so there this test cannot go red.
test('writeTextAtomic waits out a reader holding the target open, instead of throwing (Windows only)',
  { skip: process.platform !== 'win32' }, async () => {
    const sb = makeSandbox('atomic-');
    try {
      const f = path.join(sb.path, 'last.json');
      fs.writeFileSync(f, 'old\n');
      const holder = new Worker([
        "const { parentPort, workerData } = require('node:worker_threads');",
        "const fs = require('node:fs');",
        "const fd = fs.openSync(workerData, 'r');",
        "parentPort.postMessage('open');",
        'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);',
        'fs.closeSync(fd);',
      ].join('\n'), { eval: true, workerData: f });
      await new Promise((ok, no) => { holder.once('message', ok); holder.once('error', no); });
      writeTextAtomic(f, 'new\n');
      await new Promise((ok) => holder.once('exit', ok));
      assert.equal(fs.readFileSync(f, 'utf8'), 'new\r\n', 'the new text replaced the old (text mode: CRLF on Windows)');
      assert.deepEqual(fs.readdirSync(sb.path).filter((n) => n.endsWith('.tmp')), [], 'no temp file is left beside it');
    } finally { sb.cleanup(); }
  });

// `writeText` SKIPS A WRITE WHOSE BYTES ARE ALREADY ON DISK. A re-emit rewrote every rendered file
// for nothing, and each rewrite moved the mtime a watcher (the web daemon, an editor) listens to.
// The mtime is pinned to 2001 first: a skipped write leaves it there, a real write moves it to now.
// Text mode applies first, so the comparison is against the CRLF bytes a Windows write would make.
// The write record (`textWrites`) must hold the same entry either way: the unchanged file's own
// translated text and its own stat, because `ownedHashes` trusts that entry while size and mtime match.
test('writeText leaves an identical file untouched, rewrites a different one, and records both alike', () => {
  const sb = makeSandbox('wt-skip-');
  try {
    const f = path.join(sb.path, 'a.md');
    const old = new Date('2001-01-01T00:00:00Z');
    const eol = process.platform === 'win32' ? '\r\n' : '\n';
    writeText(f, 'one\ntwo\n');
    fs.utimesSync(f, old, old);
    writeText(f, 'one\ntwo\n');
    assert.equal(fs.statSync(f).mtimeMs, old.getTime(), 'an identical write moved the mtime');
    assert.equal(fs.readFileSync(f, 'utf8'), `one${eol}two${eol}`);

    writeText(f, 'one\nthree\n');
    assert.ok(fs.statSync(f).mtimeMs > old.getTime(), 'a different write left the old mtime');
    assert.equal(fs.readFileSync(f, 'utf8'), `one${eol}three${eol}`);

    // The record: what an identical write stores equals what a real write stores.
    fs.utimesSync(f, old, old);
    const rec = withWriteRecord(() => { writeText(f, 'one\nthree\n'); return textWrites.map.get(path.resolve(f)); });
    const st = fs.statSync(f);
    assert.deepEqual(rec, { text: `one${eol}three${eol}`, size: st.size, mtimeMs: old.getTime() });
    assert.equal(st.mtimeMs, old.getTime(), 'the identical write under record moved the mtime');
  } finally { sb.cleanup(); }
});

// ONE ATOMIC WRITER, so its failure path is one path: the temp file is written, the rename over a
// non-empty DIRECTORY fails on both platforms (Windows retries it for about 2 s first), and nothing
// of the scratch file may remain beside the target. The directory is not disturbed, and a plain
// successful write lands exactly the bytes asked for (text mode: LF becomes CRLF on Windows).
test('writeTextAtomic leaves no scratch file when the rename fails, and writes exact bytes when it works', () => {
  const sb = makeSandbox('atomic-fail-');
  try {
    const target = path.join(sb.path, 'target');
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'keep-me'), 'x');
    assert.throws(() => writeTextAtomic(target, 'new\n'), /E[A-Z]+/);
    assert.deepEqual(fs.readdirSync(sb.path), ['target'], 'a scratch file survived the failed rename');
    assert.deepEqual(fs.readdirSync(target), ['keep-me'], 'the target was disturbed');

    const f = path.join(sb.path, 'ok.json');
    writeTextAtomic(f, '{\n  "a": 1\n}\n');
    const eol = process.platform === 'win32' ? '\r\n' : '\n';
    assert.equal(fs.readFileSync(f, 'utf8'), `{${eol}  "a": 1${eol}}${eol}`);
    assert.deepEqual(fs.readdirSync(sb.path).sort(), ['ok.json', 'target']);
  } finally { sb.cleanup(); }
});

// `writeBytes` is the raw half of the newline rule: a restored file must come back byte for
// byte, so an LF file stays LF on Windows. `exclusive` is create-if-absent: an existing file is
// refused with EEXIST and left as it was, the restore's "never overwrite".
test('writeBytes writes bytes untranslated, and exclusive refuses an existing file', () => {
  const sb = makeSandbox('wb-');
  try {
    const f = path.join(sb.path, 'a.md');
    writeBytes(f, Buffer.from('one\ntwo\n'));
    assert.deepEqual(fs.readFileSync(f), Buffer.from('one\ntwo\n'));
    assert.throws(() => writeBytes(f, Buffer.from('other'), { exclusive: true }), { code: 'EEXIST' });
    assert.deepEqual(fs.readFileSync(f), Buffer.from('one\ntwo\n'));
  } finally { sb.cleanup(); }
});
