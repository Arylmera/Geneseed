/**
 * `readJsonc` — reading a settings file a human has edited.
 *
 * WHY THIS IS A LIVE PRODUCT PROPERTY rather than a formatting detail. Users hand-edit
 * `settings.json` and `opencode.json`, with comments and trailing commas, and every emit
 * re-reads what they wrote and writes it back. A parser that gets a row below wrong does not
 * fail loudly — it silently rewrites a config the user still believes says something else.
 *
 * The table lives in this file. Each row is a shape that breaks a naive comment stripper, and
 * `out` is the round trip, not just the parse, because the round trip is what lands back on
 * disk. Merge behaviour and the int/float rule have their own tests, named below where they
 * matter.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { hookRunnerEntry } from '../../js/hosts/shim.mjs';
import { GENESEED_HOOK_SNIFF, loadJsonObject } from '../../js/hosts/settings-core.mjs';
import {
  mergeClaudeSettings, unwireClaudeSettings, unwireClaudeEnv, wireClaudeEnv, wireClaudeExcludes,
} from '../../js/hosts/settings-claude.mjs';
import { mergeOpencodeJson } from '../../js/hosts/settings-opencode.mjs';
import { readJsonc } from '../../js/lib/json.mjs';
import { makeSandbox, restoreProcessHome, sandboxProcessHome } from '../helpers/sandbox.mjs';
import { jsonDumpsCompact } from '../../js/lib/json.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));

// WHAT `readJsonc` ANSWERS, stated as a table rather than sampled from a recording.
//
// Each row is one way a real settings.json breaks a naive comment stripper. `out` is what
// `jsonDumpsCompact` renders the parsed value back to — the tool's own writer, so a row is
// asserting the round trip a user's file actually takes on every merge, not just the parse.
// `out: null` means "did not parse, or was the literal null": `readJsonc` does not distinguish
// them and no caller needs it to — an unreadable file and an empty one are both refused.
const JSONC = [
  // Plain JSON, untouched.
  { src: '{"a": 1}', out: '{"a": 1}', comments: false },
  { src: '{}', out: '{}', comments: false },
  { src: '[1, 2, 3]', out: '[1, 2, 3]', comments: false },
  { src: '"just a string"', out: '"just a string"', comments: false },
  { src: '{"2": "numeric key", "b": 1}', out: '{"2": "numeric key", "b": 1}', comments: false },
  // Nothing to read.
  { src: '', out: null, comments: false },
  { src: '   ', out: null, comments: false },
  { src: 'null', out: null, comments: false },
  // Comments, in every position.
  { src: '// leading\n{"a": 1}', out: '{"a": 1}', comments: true },
  { src: '{"a": 1} // trailing', out: '{"a": 1}', comments: true },
  { src: '{/* block */ "a": 1}', out: '{"a": 1}', comments: true },
  { src: '{"a": 1, /* multi\nline */ "b": 2}', out: '{"a": 1, "b": 2}', comments: true },
  // ⚠ A `//` INSIDE A STRING IS NOT A COMMENT. Getting this wrong truncates the user's whole
  // config at the first URL — and every OpenCode config starts with a $schema URL.
  { src: '{"$schema": "https://opencode.ai/config.json"}',
    out: '{"$schema": "https://opencode.ai/config.json"}', comments: false },
  { src: '{"note": "it\'s a // not-comment"}', out: '{"note": "it\'s a // not-comment"}',
    comments: false },
  // An escaped quote before a `//`, and a string ending in a backslash. A stripper that scans
  // for `//` without tracking string state gets these two wrong in opposite directions.
  { src: '{"note": "escaped \\" then // still a string"}',
    out: '{"note": "escaped \\" then // still a string"}', comments: false },
  { src: '{"a": "trailing backslash in string \\\\"}',
    out: '{"a": "trailing backslash in string \\\\"}', comments: false },
  // Trailing commas — accepted, and dropped on the way out.
  { src: '{"a": [1, 2, 3,], }', out: '{"a": [1, 2, 3]}', comments: false },
  { src: '{"a": [1, 2, 3,],\n  }', out: '{"a": [1, 2, 3]}', comments: false },
  { src: '{"nested": {"b": [ {"c": 1,}, ],}}', out: '{"nested": {"b": [{"c": 1}]}}',
    comments: false },
  // Malformed past rescuing.
  { src: '{"a": 1,,}', out: null, comments: false },
  { src: '{ not json at all', out: null, comments: false },
  { src: '{"a": 1 /* unterminated', out: null, comments: true },
  // ⚠ THE INT/FLOAT DISTINCTION SURVIVES THE ROUND TRIP. `1.0` keeps its point and `20` does
  // not grow one, because an OpenCode config that round-trips `temperature: 1.0` into `1` is a
  // config the host then reads differently. `lib_primitives.test.mjs` owns the general rule.
  { src: '{"float": 1.0, "int": 20, "exp": 1e3}',
    out: '{"float": 1.0, "int": 20, "exp": 1000.0}', comments: false },
  // Non-ASCII is escaped on the way out, astral planes as surrogate pairs.
  { src: '{"unicode": "a — b", "emoji": "😀"}',
    out: '{"unicode": "a \\u2014 b", "emoji": "\\ud83d\\ude00"}', comments: false },
];

// The two merge cells below reach `hookPrefix`, which WRITES the shim at a path taken from the
// environment — so the developer's machine-wide shim needs moving out of the way first.
sandboxProcessHome();
after(restoreProcessHome);

test('readJsonc answers the table, row for row', () => {
  for (const row of JSONC) {
    const [loaded, hadComments] = readJsonc(row.src);
    assert.equal(Boolean(hadComments), row.comments,
      `hadComments is wrong for ${JSON.stringify(row.src)}`);
    if (row.out === null) {
      assert.equal(loaded, null, `expected no value for ${JSON.stringify(row.src)}`);
    } else {
      assert.equal(jsonDumpsCompact(loaded), row.out,
        `readJsonc round-tripped ${JSON.stringify(row.src)} wrongly`);
    }
  }
});

// WHAT `loadJsonObject` ANSWERS — the one reader every settings/opencode/MCP read-modify-write
// goes through. It classifies and never decides, so each row is the STATE a file lands in;
// what a state means (refuse and warn, decline quietly, report) stays with each caller and is
// pinned by that caller's own tests. `hadComments` is reported even for a file that does not
// parse, because `mcpCommented` asks it of exactly those. `strict` is the Claude-style MCP read:
// plain JSON only, so the commented row is `invalid` there. A DIRECTORY at the path is the read
// error every platform can produce.
const LOAD_STATES = [
  { name: 'no file', seed: null, state: 'absent', comments: false },
  { name: 'a directory', seed: 'dir', state: 'unreadable', comments: false },
  { name: 'a syntax error', seed: '{ not json at all', state: 'invalid', comments: false },
  { name: 'the literal null', seed: 'null', state: 'invalid', comments: false },
  { name: 'an unterminated comment', seed: '{"a": 1 /* oops', state: 'invalid', comments: true },
  { name: 'a JSON array', seed: '[]', state: 'notObject', comments: false },
  { name: 'a JSON string', seed: '"hooks"', state: 'notObject', comments: false },
  { name: 'an object', seed: '{"a": 1}', state: 'ok', comments: false, data: '{"a": 1}' },
  { name: 'a commented object', seed: '// mine\n{"a": 1,}', state: 'ok', comments: true,
    data: '{"a": 1}', strictState: 'invalid' },
  // Windows PowerShell 5 `Set-Content -Encoding UTF8` writes a BOM; the JSON under it is valid.
  { name: 'an object behind a UTF-8 BOM', seed: '﻿{"a": 1}', state: 'ok', comments: false,
    data: '{"a": 1}' },
];

test('loadJsonObject classifies every state, row for row', () => {
  const sb = makeSandbox('jsonc-load-');
  try {
    LOAD_STATES.forEach((row, i) => {
      const p = path.join(sb.path, `f${i}.json`);
      if (row.seed === 'dir') mkdirSync(p);
      else if (row.seed !== null) writeFileSync(p, row.seed, 'utf8');
      const got = loadJsonObject(p);
      assert.equal(got.state, row.state, `${row.name}: wrong state`);
      assert.equal(got.hadComments, row.comments, `${row.name}: wrong hadComments`);
      if (row.data) assert.equal(jsonDumpsCompact(got.data), row.data, `${row.name}: wrong data`);
      if (row.state === 'unreadable') assert.ok(got.error?.code, `${row.name}: no OS error carried`);
      assert.equal(loadJsonObject(p, { strict: true }).state, row.strictState ?? row.state,
        `${row.name}: wrong strict state`);
    });
  } finally {
    sb.cleanup();
  }
});

test('the unwires decline every state but a comment-free object, and touch nothing', () => {
  // The unwire's policy over those states, stated: anything it cannot read whole, or would strip
  // comments from, is left exactly as found and answered `false` — it never warns, because the
  // integrity check after it is what reports a group that lingered.
  const sb = makeSandbox('jsonc-unwire-');
  try {
    const rec = [{ event: 'Stop', group: { hooks: [] } }];
    LOAD_STATES.filter((r) => r.state !== 'ok' || r.comments).forEach((row, i) => {
      const p = path.join(sb.path, `u${i}.json`);
      if (row.seed === 'dir') mkdirSync(p);
      else if (row.seed !== null) writeFileSync(p, row.seed, 'utf8');
      const [answer, err] = stderrOf(() => unwireClaudeSettings(p, rec));
      assert.equal(answer, false, `${row.name}: the unwire claimed to have rewritten it`);
      assert.equal(err, '', `${row.name}: the unwire printed`);
      if (row.seed !== null && row.seed !== 'dir') {
        assert.equal(readFileSync(p, 'utf8'), row.seed, `${row.name}: rewritten`);
      }
    });
  } finally {
    sb.cleanup();
  }
});

test('the OpenCode merge refuses a commented file whatever its extension', () => {
  // THE RULE IS "COMMENTED", NOT ".jsonc": OpenCode parses `opencode.json` as JSONC as well, so
  // the plain name may carry comments and a rewrite would drop them. Both names therefore take
  // the same branch — bytes untouched, and the paste-in advice on stdout naming the file and the
  // `instructions` entry it is missing. The `.json` row is the one that used to be rewritten.
  for (const name of ['opencode.json', 'opencode.jsonc']) {
    const sb = makeSandbox('jsonc-oc-');
    try {
      const p = path.join(sb.path, name);
      const original = '// mine\n{\n  "instructions": []\n}\n';
      writeFileSync(p, original, 'utf8');
      const real = process.stdout.write.bind(process.stdout);
      let out = '';
      process.stdout.write = (c) => { out += String(c); return true; };
      try {
        mergeOpencodeJson(path.join(sb.path, 'opencode.json'), 'AGENT.md');
      } finally {
        process.stdout.write = real;
      }
      assert.equal(readFileSync(p, 'utf8'), original, `${name}: the comments were rewritten away`);
      assert.ok(out.startsWith(`[geneseed] ${name} has comments — not rewriting it (your edits `
        + 'are kept). Add this to its "instructions" array by hand:\n[geneseed]     "AGENT.md"\n'),
      `${name}: no paste-in advice: ${out.slice(0, 300)}`);
    } finally {
      sb.cleanup();
    }
  }
});

test('user hooks in the file survive the merge', () => {
  // A CELL THE REFERENCE'S MATRIX REQUIRED BY NAME (`claude/user-hooks-survive`) AND THAT NO
  // NODE GATE OWNED — checked before claiming it did. The merge writes Geneseed's groups into a
  // file the user already has hooks in; theirs must come back untouched, because a settings.json
  // is the user's own and Geneseed only merges into it.
  const sb = makeSandbox('jsonc-merge-');
  try {
    const p = path.join(sb.path, 'settings.json');
    const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
    writeFileSync(p, `${JSON.stringify({ model: 'opus', hooks: { PreToolUse: [mine] } }, null, 2)}\n`,
      'utf8');
    mergeClaudeSettings(p, null, hookRunnerEntry());
    const after = JSON.parse(readFileSync(p, 'utf8'));
    assert.equal(after.model, 'opus', 'an unrelated user key was dropped by the merge');
    const kept = (after.hooks.PreToolUse ?? []).filter(
      (g) => (g.hooks ?? []).some((h) => h.command === 'echo mine'));
    assert.equal(kept.length, 1, `the user's own hook did not survive the merge: ${
      JSON.stringify(after.hooks.PreToolUse)}`);
    // …and the merge really did add its own, or "theirs survived" is true of a no-op.
    assert.ok((after.hooks.PreToolUse ?? []).length > 1,
      'the merge added nothing, so nothing here says the user hook survived anything');
  } finally {
    sb.cleanup();
  }
});

test('a settings file that is not JSON at all is refused, not overwritten', () => {
  // The matrix's `claude/invalid-json`, and the same check: no Node gate owned it. A file the
  // parser cannot read is the one case where guessing costs the user everything — the safe
  // answer is to refuse and say so, never to replace it with a fresh config.
  const sb = makeSandbox('jsonc-invalid-');
  try {
    const p = path.join(sb.path, 'settings.json');
    const original = '{ not json at all';
    writeFileSync(p, original, 'utf8');
    const errs = [];
    const real = process.stderr.write.bind(process.stderr);
    process.stderr.write = (c) => { errs.push(String(c)); return true; };
    try {
      mergeClaudeSettings(p, null, hookRunnerEntry());
    } finally {
      process.stderr.write = real;
    }
    assert.equal(readFileSync(p, 'utf8'), original,
      'an unparseable settings.json was overwritten — the user lost a file Geneseed cannot read '
      + 'and therefore cannot have understood');
    assert.match(errs.join(''), /settings\.json/,
      'the refusal did not name the file the user has to go and fix');
  } finally {
    sb.cleanup();
  }
});

// THE OTHER TWO WAYS A SETTINGS FILE GIVES THE MERGE NOTHING TO START FROM. Both merges began
// from `{}` and fell through to it here, so `atomicWriteJson` replaced the user's file with
// Geneseed's keys alone: valid JSON that is not an object, and a path that exists but cannot be
// read (a DIRECTORY named settings.json is the read error every platform can produce). The rule
// is `mergeOpencodeJson`'s — refuse, say why on stderr, leave the path exactly as it was — and
// each row states the phrase that says why. The merges' "nothing written" answers are the
// caller's prior claims (hooks) and `[]` (excludes).
const UNSTARTABLE = [
  { name: 'a JSON array', seed: (p) => writeFileSync(p, '[]\n', 'utf8'),
    says: /settings\.json is not a JSON object — NOT rewriting it/ },
  { name: 'a JSON string', seed: (p) => writeFileSync(p, '"hooks"\n', 'utf8'),
    says: /settings\.json is not a JSON object — NOT rewriting it/ },
  { name: 'an unreadable path', seed: (p) => mkdirSync(p),
    says: /could not read .*settings\.json .*— NOT touching it/ },
];

for (const row of UNSTARTABLE) {
  test(`a settings file that is ${row.name} is refused by both merges, not overwritten`, () => {
    const sb = makeSandbox('jsonc-unstartable-');
    try {
      const p = path.join(sb.path, 'settings.json');
      row.seed(p);
      const before = statSync(p).isDirectory() ? 'dir' : readFileSync(p, 'utf8');
      const prior = [{ event: 'Stop', group: { hooks: [] } }];
      const [hooksAnswer, hooksErr] = stderrOf(
        () => mergeClaudeSettings(p, prior, hookRunnerEntry()));
      const [excludesAnswer, excludesErr] = stderrOf(
        () => wireClaudeExcludes(p, ['/elsewhere/CLAUDE.md']));
      assert.equal(statSync(p).isDirectory() ? 'dir' : readFileSync(p, 'utf8'), before,
        `${row.name} was rewritten — the user's file replaced by Geneseed's keys alone`);
      assert.deepEqual(hooksAnswer, [p, prior]);
      assert.deepEqual(excludesAnswer, []);
      assert.match(hooksErr, row.says);
      assert.match(hooksErr, /Hooks were not wired/);
      assert.match(excludesErr, row.says);
      assert.match(excludesErr, /Excludes were not wired/);
    } finally {
      sb.cleanup();
    }
  });
}

function stderrOf(fn) {
  const errs = [];
  const real = process.stderr.write.bind(process.stderr);
  process.stderr.write = (c) => { errs.push(String(c)); return true; };
  try {
    return [fn(), errs.join('')];
  } finally {
    process.stderr.write = real;
  }
}

test('every state the reference matrix required by name still has an owner', () => {
  // THE COVERAGE CLAIM, RE-AIMED. The reference asserted its own cell list still contained ten
  // named states — a gate on the gate, and the right shape while one file drove all ten. The
  // states did not move together: they are spread across six Node files now, so the successor
  // is a MAP from each state to the test that owns it, and the map is CHECKED. A pointer at a
  // test that no longer exists asserts nothing, which is the whole reason this is not a comment.
  //
  // TWO OF THE TEN HAD NO OWNER when this map was built, and they were WRITTEN rather than
  // waved through — `claude/user-hooks-survive` and `claude/invalid-json`, both above.
  const OWNERS = {
    'claude/stale-prior': ['claude.test.mjs',
      'a re-emit prunes a managed hook group that is no longer canonical'],
    'claude/user-hooks-survive': ['settings_jsonc.test.mjs',
      'user hooks in the file survive the merge'],
    'claude/commented-settings': ['settings_integrity.test.mjs',
      'a commented settings file the unwire refused to touch is still checked'],
    'claude/invalid-json': ['settings_jsonc.test.mjs',
      'a settings file that is not JSON at all is refused, not overwritten'],
    'claude/migration': ['claude.test.mjs',
      'a re-emit migrates hooks out of the team-shared settings.json'],
    'teardown/commented-bails': ['settings_integrity.test.mjs',
      'a commented settings file the unwire refused to touch is still checked'],
    'integrity/legacy-orphan': ['settings_integrity.test.mjs',
      'an orphan survives the unwire and is flagged afterwards, never removed'],
    'integrity/shim-orphan': ['node_driver.test.mjs',
      'VERIFY reports an orphaned geneseed hook, and says nothing without one'],
    'opencode/jsonc-commented': ['generate.test.mjs',
      'a merge warns about and refuses to rewrite a commented .jsonc'],
    'opencode/float-round-trip': ['lib_primitives.test.mjs',
      'an integral float survives a read-modify-write as an integral float'],
  };
  assert.equal(Object.keys(OWNERS).length, 10, 'the reference required exactly ten states');
  for (const [state, [file, name]] of Object.entries(OWNERS)) {
    const text = readFileSync(path.join(ROOT, 'tests', 'unit', file), 'utf8');
    assert.ok(text.includes(`test('${name}'`),
      `${state} names ${file} :: ${JSON.stringify(name)}, which is not there — that state is now `
      + 'ungated and this map is the only thing claiming otherwise');
  }
});

test('the hook sniff recognises the shim, and no longer the 1.x interpreter form', () => {
  // `GENESEED_HOOK_SNIFF` carries the shim's filename alone: the stated floor is that a 1.x
  // install rebuilds first (F17). The legacy command must read as NOT ours, so this gate fails if
  // the marker comes back as well as if the shim mark goes.
  assert.deepEqual([...GENESEED_HOOK_SNIFF], ['geneseed-hook'],
    'the sniff markers changed — every install emitted under the other spelling becomes '
    + 'invisible to unlink, uninstall and the orphan scan');
  const legacy = '"C:\\Python313\\python.exe" "C:\\co\\rituals\\harness.py" git-gate';
  const shim = '"C:\\Users\\x\\.geneseed\\bin\\geneseed-hook.cmd" git-gate';
  assert.ok(GENESEED_HOOK_SNIFF.some((m) => shim.includes(m)), `not recognised: ${shim}`);
  assert.ok(!GENESEED_HOOK_SNIFF.some((m) => legacy.includes(m)), `still recognised: ${legacy}`);
  assert.ok(!GENESEED_HOOK_SNIFF.some((m) => 'npm run build'.includes(m)),
    'a plain user hook is mistaken for Geneseed\'s');
});

// THE SUBAGENT DEPTH CAP, `env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH = "2"`, merged key by key.
// The wire adds a key only where the file has none, so a value the user set, any value, is kept;
// it answers the pairs it wrote, and the manifest records those. The unwire removes a recorded
// key only while it still holds the recorded value, and drops `env` once it is empty. A commented
// file is never rewritten: the wire says what to add by hand, the unwire stays silent.
const ENV_ROWS = [
  { name: 'absent file', seed: null, wrote: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '2' },
    after: { env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '2' } },
    unwired: {} },
  { name: 'other env keys', seed: '{"env": {"FOO": "1"}}',
    wrote: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '2' },
    after: { env: { FOO: '1', CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '2' } },
    unwired: { env: { FOO: '1' } } },
  { name: "the user's own value", seed: '{"env": {"CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH": "3"}}',
    wrote: {}, after: { env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '3' } },
    unwired: { env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '3' } } },
];

for (const row of ENV_ROWS) {
  test(`the depth cap, ${row.name}: added only when absent, removed only as recorded`, () => {
    const sb = makeSandbox('jsonc-env-');
    try {
      const p = path.join(sb.path, 'settings.json');
      if (row.seed !== null) writeFileSync(p, row.seed, 'utf8');
      const wrote = wireClaudeEnv(p);
      assert.deepEqual(wrote, row.wrote);
      assert.deepEqual(JSON.parse(readFileSync(p, 'utf8')), row.after);
      // Uninstall hands back the manifest's record: what this install wrote, nothing else.
      unwireClaudeEnv(p, wrote);
      assert.deepEqual(JSON.parse(readFileSync(p, 'utf8')), row.unwired);
    } finally {
      sb.cleanup();
    }
  });
}

test('the depth cap: a recorded key the user has since changed stays theirs', () => {
  const sb = makeSandbox('jsonc-env-');
  try {
    const p = path.join(sb.path, 'settings.json');
    writeFileSync(p, '{"env": {"CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH": "4"}}', 'utf8');
    unwireClaudeEnv(p, { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '2' });
    assert.deepEqual(JSON.parse(readFileSync(p, 'utf8')),
      { env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '4' } });
  } finally {
    sb.cleanup();
  }
});

test('the depth cap: a commented settings file is not rewritten, and the wire says what to add', () => {
  const sb = makeSandbox('jsonc-env-');
  try {
    const p = path.join(sb.path, 'settings.json');
    const seed = '// mine\n{"hooks": {}}';
    writeFileSync(p, seed, 'utf8');
    const [wrote, err] = stderrOf(() => wireClaudeEnv(p));
    assert.deepEqual(wrote, {});
    assert.equal(readFileSync(p, 'utf8'), seed);
    assert.match(err, /has comments .*"env" object by hand: \{"CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH": "2"\}/);
  } finally {
    sb.cleanup();
  }
});

// An `env` that exists but is not an object (a string, a list, null) is the user's mistake to
// fix, never Geneseed's to replace: the wire leaves the file byte for byte and says why.
for (const bad of ['"x"', '[]', 'null', '3']) {
  test(`the depth cap: an "env" of ${bad} is refused, not overwritten`, () => {
    const sb = makeSandbox('jsonc-env-');
    try {
      const p = path.join(sb.path, 'settings.json');
      const seed = `{"env": ${bad}}`;
      writeFileSync(p, seed, 'utf8');
      const [wrote, err] = stderrOf(() => wireClaudeEnv(p));
      assert.deepEqual(wrote, {});
      assert.equal(readFileSync(p, 'utf8'), seed);
      assert.match(err, /"env" in settings\.json is not an object — NOT rewriting it/);
    } finally {
      sb.cleanup();
    }
  });
}
