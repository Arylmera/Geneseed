// `tests/test_harness.py`'s two PreToolUse gates — the git gate (Doctrine process 5 backstop)
// and the rule gate (Doctrine process 1 backstop).
//
// BOTH ARE SILENT BY DESIGN ON ALMOST EVERY PATH, which is the whole difficulty. A gate that
// never fires satisfies every "defers" assertion in this file, and a gate that fires on
// everything satisfies none of them but is equally broken; so each verb is asserted in BOTH
// directions with the same runner, and the exit code is 0 on every path either way — a hook that
// exits non-zero breaks the host's tool call rather than deferring to it.
//
// DRIVEN AS THE CHILD PROCESSES THEY REALLY ARE, with stdin from a seeded file, which is P5i's
// finding: faking a TTY or a pipe in process is where this kind of test goes wrong, and on
// Windows a redirected stdin still reads as a TTY to the reference. `tests/helpers/hook_run.mjs`
// holds the shared runner; this file needs one variant `excludes_guard.test.mjs` does not have,
// because the rule gate must also be exercised with NO `--root` at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { homeOverrides, makeSandbox } from '../helpers/sandbox.mjs';
import { spawnHook } from '../helpers/hook_run.mjs';
import { writeWiredInstall } from '../helpers/wired_install.mjs';
import os from 'node:os';
import { LOSS_ROWS, makeLossWorkspace, rowCommand } from '../helpers/loss_repos.mjs';
import { fromAntigravity } from '../../js/hosts/antigravity-payload.mjs';
import { SECRET_RE } from '../../js/hosts/hooks-prims.mjs';

const agyLift = (p) => fromAntigravity(p, 'linux');

/** `bin/geneseed-hook.mjs <verb> [--root R]` with `stdin` on fd 0. */
function hookRun(verb, { root = null, stdin = '', host = null, extra = [], cwd = null, env = null } = {}) {
  const argv = [verb];
  if (root !== null) argv.push('--root', root);
  if (host !== null) argv.push('--host', host);
  argv.push(...extra);
  const proc = spawnHook(argv, stdin, { ...(cwd ? { cwd } : {}), ...(env ? { env } : {}) });
  return { rc: proc.status, out: proc.stdout, err: proc.stderr };
}

/** The `hookSpecificOutput` of an ask decision, asserting the envelope on the way. */
function askDecision(r, what) {
  assert.equal(r.rc, 0, `${what}: a gate must never exit non-zero (${r.rc}) — that breaks the `
    + `host's tool call instead of deferring to it. stderr: ${r.err}`);
  assert.ok(r.out.trim(), `${what}: expected an ask decision, got nothing`);
  const dec = JSON.parse(r.out).hookSpecificOutput;
  assert.equal(dec.hookEventName, 'PreToolUse');
  assert.equal(dec.permissionDecision, 'ask');
  return dec;
}

function assertDefers(r, what) {
  assert.equal(r.rc, 0, `${what}: exited ${r.rc}`);
  assert.equal(r.out, '', `${what}: expected no output (defer), got ${JSON.stringify(r.out)}`);
}

// ---------------------------------------------------------------------------------------------
// The git gate: a commit/push command — bare, flagged, chained, or `-C path` — asks.

// A manifest that records the three stand-down verbs as wired, plus the `settings.json` that
// carries them, the way a live emit leaves both: the stand-down needs `managed.settings_hooks` to
// name the verb AND the settings file to still run it, not just a manifest (final review C1), and
// each command written as this machine's emit writes it, with the install's own `--root` (S1).
// `writeWiredInstall` (tests/helpers/wired_install.mjs) writes both.

// A Law IV act that loses data in EVERY state, so a row about the plumbing (the ledger, Bob's exit
// code, the stand-down) does not depend on whether the process's cwd happens to be a dirty tree.
const LAW4_ALWAYS = 'git reflog expire --expire=now --all';
// What a global gate stands down on beside a project install: process 5's ask, and nothing else
// (review 2026-12, S1). Run outside a repository, so no own-branch pass decides it first.
const STOOD_DOWN = 'git commit -m x';

// Where a commit row runs: outside any repository. A commit's verdict depends on the cwd (a
// Foreman worker's linked worktree on a feature branch is a named batch and passes), and this
// suite is itself often run from such a worktree, so the hook's own cwd would decide the row.
const PLAIN = os.tmpdir();

const bashPayload = (command) =>
  JSON.stringify({ tool_name: 'Bash', tool_input: { command } });

/**
 * A Bob block is final: Bob has no ask tier, and consent typed in the chat never reaches the
 * hook. So the reason must not offer a confirmation, must say nothing in the chat lifts it, and
 * must point at the one real way out — the user acting outside Bob — never at the hook itself.
 */
function assertBobBlockIsHonest(stderr, what) {
  assert.doesNotMatch(stderr, /Safe choice|If you allow it/, `bob offers a confirmation: ${what}`);
  assert.match(stderr, /no approval step/, `bob: ${what}: ${stderr}`);
  assert.match(stderr, /themself, outside Bob/, `bob: ${what}: ${stderr}`);
}

test('every commit and push form asks', () => {
  // The four shapes a real command arrives in. `git add . && git commit …` is the one a
  // naive "starts with git commit" check misses, and `-C /repo` is the one a "second word is
  // commit" check misses.
  for (const cmd of ['git commit -m \'x\'',
    'git push',
    'git push --force origin feature',
    'git add . && git commit -m x && git push',
    'git -C /repo push origin main']) {
    askDecision(hookRun('git-gate', { stdin: bashPayload(cmd), cwd: PLAIN }), cmd);
  }
});

test('non-git and read-only git commands defer', () => {
  // `echo committing` is the control on the whole pattern: a gate matching the WORD rather
  // than the command would ask here, and would then ask on half the prose in a session.
  for (const cmd of ['ls -la', 'git status', 'git add .', 'echo committing']) {
    assertDefers(hookRun('git-gate', { stdin: bashPayload(cmd) }), cmd);
  }
});

test('a well-formed ABSENCE defers silently', () => {
  // Empty stdin, an empty object, a null tool_input: nothing to evaluate. A hand-run
  // `geneseed-hook git-gate` at a terminal must not ask, or the user allow-lists the gate.
  for (const payload of ['', '{}', '{"tool_input": null}']) {
    assertDefers(hookRun('git-gate', { stdin: payload }), JSON.stringify(payload));
  }
});

// ---------------------------------------------------------------------------------------------
// FAIL CLOSED. Both gates exit 0 and signal on stdout, so a gate that crashed and a gate that
// found nothing are the same observation to the host — an allow. `guardGate` turns any throw
// into an ask that names the error. The one failure a child process can be handed from outside
// is a payload that is not JSON; the in-process cell below covers every other throw.

test('a payload that is not JSON ASKS, naming the error, on both gates', () => {
  for (const verb of ['git-gate', 'rule-gate']) {
    const dec = askDecision(hookRun(verb, { stdin: 'not json' }), `${verb} on not-json`);
    assert.match(dec.permissionDecisionReason, /gate error/);
    assert.match(dec.permissionDecisionReason, /not JSON/);
  }
});

// ---------------------------------------------------------------------------------------------
// THE GATE LEDGER. One JSON line per ask into `<root>/notebook/gates.jsonl`, carrying the rule
// and never the command: the only evidence of whether the gates fire. Nothing on a defer, so
// the common path costs nothing and the file stays a list of events, not of tool calls.

function withLedgerRoot(fn) {
  const sb = makeSandbox();
  try {
    fs.mkdirSync(path.join(sb.path, 'notebook'));
    return fn(sb.path, path.join(sb.path, 'notebook', 'gates.jsonl'));
  } finally { sb.cleanup(); }
}

test('an ask writes one ledger line naming the rule; a defer writes nothing', () => {
  withLedgerRoot((root, ledger) => {
    assertDefers(hookRun('git-gate', { root, stdin: bashPayload('git status') }), 'status');
    assert.ok(!fs.existsSync(ledger), 'a defer must not touch the ledger');
    askDecision(hookRun('git-gate', { root, stdin: bashPayload(LAW4_ALWAYS) }), 'force');
    askDecision(hookRun('git-gate', { root, stdin: bashPayload('git commit -m x'), cwd: PLAIN }), 'commit');
    askDecision(hookRun('rule-gate', { root, stdin: 'not json' }), 'not-json');
    const lines = fs.readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.verb, l.rule]),
      [['git-gate', 'law-4'], ['git-gate', 'process-5'], ['rule-gate', 'gate-error']]);
    for (const l of lines) {
      assert.match(l.ts, /^\d{4}-\d{2}-\d{2}T/);
      assert.equal(typeof l.cwd, 'string');
      // The rule, never the payload: a ledger that stored what Law I caught would be a
      // place a secret lands.
      assert.ok(!('command' in l) && !('content' in l), JSON.stringify(l));
    }
  });
});

// WHAT A RECORD SAYS, per gate kind (`gateRecord`, ./hooks-prims.mjs). Beside the rule: the gate
// text id, the target, and the session the payload names. A file gate's target is the path,
// relative to the payload's cwd; a shell gate's is the command HEAD only — the program and its
// subcommand and flag words, up to the first other argument — so a token later in the command is
// never read, and one in the head itself is masked. A crashed gate has its text id and no target.
// `ts` and `cwd` are the writer's own and are checked for shape only.
test('a ledger record names the gate text, the target head and the session, never a token', () => {
  withLedgerRoot((root, ledger) => {
    const TOKEN = 'sk-abcdefghij1234567890ab';
    const work = path.join(root, 'work');
    const bash = (command) => JSON.stringify({ tool_name: 'Bash', session_id: 's-1', cwd: work, tool_input: { command } });
    askDecision(hookRun('git-gate', { root, stdin: bash(LAW4_ALWAYS) }), 'law4');
    askDecision(hookRun('git-gate', { root, stdin: bash(`npm publish ${TOKEN}`), cwd: PLAIN }), 'publish');
    // The same row as the OpenCode guard's record test (tests/plugins/guard.test.mjs): one record on both hosts.
    askDecision(hookRun('git-gate', { root, stdin: bash(`rm -rf ${TOKEN} /`) }), 'catastrophic');
    askDecision(hookRun('git-gate', { root, stdin: bash(`TOKEN=${TOKEN} git commit -m "use ${TOKEN}"`), cwd: PLAIN }), 'commit');
    askDecision(hookRun('rule-gate', { root, stdin: JSON.stringify({ tool_name: 'Write', session_id: 's-2', cwd: work,
      tool_input: { file_path: path.join(work, 'src', 'conf.js'), content: `key = "${TOKEN}"` } }) }), 'secret');
    askDecision(hookRun('rule-gate', { root, stdin: JSON.stringify({ tool_name: 'Write', cwd: work,
      tool_input: { file_path: path.join(root, 'elsewhere', 'id_rsa') } }) }), 'key file');
    askDecision(hookRun('rule-gate', { root, stdin: 'not json' }), 'not-json');
    const text = fs.readFileSync(ledger, 'utf8');
    assert.ok(!text.includes(TOKEN), `the token reached the ledger: ${text}`);
    const lines = text.trim().split('\n').map((l) => JSON.parse(l));
    for (const l of lines) { assert.match(l.ts, /^\d{4}-/); assert.equal(typeof l.cwd, 'string'); }
    const keyFile = path.join(root, 'elsewhere', 'id_rsa').replace(/\\/g, '/');
    assert.deepEqual(lines.map(({ ts, cwd, ...rest }) => rest), [
      { verb: 'git-gate', rule: 'law-4', textId: 'drop-recovery', target: 'git reflog expire', session: 's-1' },
      { verb: 'git-gate', rule: 'law-4', textId: 'outbound', target: 'npm publish ***', session: 's-1' },
      { verb: 'git-gate', rule: 'law-4', textId: 'catastrophic', target: 'rm -rf ***', session: 's-1' },
      { verb: 'git-gate', rule: 'process-5', textId: 'commit', target: 'git commit -m', session: 's-1' },
      { verb: 'rule-gate', rule: 'law-1', textId: 'secret', target: 'src/conf.js', session: 's-2' },
      { verb: 'rule-gate', rule: 'law-1', textId: 'secret-file', target: keyFile },
      { verb: 'rule-gate', rule: 'gate-error', textId: 'gate-error' },
    ]);
  });
});

// `gateRecord` alone, one row per rule of its docblock. Pure: no clock, no cwd but the one given.
test('gateRecord: the head, the path, the mask and the cap, row by row', async () => {
  const { gateRecord } = await import('../../js/hosts/hooks-prims.mjs');
  const base = path.resolve('/w/repo');
  const at = { ts: 'T', verb: 'v', rule: 'r', cwd: base };
  const target = (kind, value, extra = {}) => gateRecord({ ...at, kind, value, ...extra }).target;
  const rows = [
    // [kind, value, target]
    ['shell', 'git reset --hard HEAD~1', 'git reset --hard'],
    ['shell', 'gh pr merge --admin 42', 'gh pr merge --admin'],
    ['shell', 'npm publish', 'npm publish'],
    ['shell', '/usr/bin/git push --force-with-lease=main origin', 'git push'],
    ['shell', 'GH_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789 gh release create', 'gh release create'],
    // A token that reads as a word stays in the head, and the mask takes it.
    ['shell', 'gh auth login --with-token ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'gh auth login --with-token ***'],
    ['shell', 'curl --token=sk-abcdefghij1234567890ab https://x', 'curl'],
    ['shell', 'tool sk-abcdefghij1234567890ab', 'tool ***'],
    ['shell', 'Remove-Item -Recurse -Force C:\\x', 'Remove-Item -Recurse -Force'],
    ['shell', 'git status\ngit push', 'git status'],
    ['shell', '"C:/Program Files/Git/bin/git.exe" push', undefined],
    ['shell', '', undefined],
    ['file', path.join(base, 'src', 'a.js'), 'src/a.js'],
    ['file', 'docs/b.md', 'docs/b.md'],
    ['file', path.resolve('/w/other/c.txt'), path.resolve('/w/other/c.txt').replace(/\\/g, '/')],
    ['other', 'git push', undefined],
  ];
  for (const [kind, value, want] of rows) assert.equal(target(kind, value), want, `${kind}: ${value}`);
  assert.equal(target('shell', `run ${'a'.repeat(200)}`).length, 120, 'capped at 120');
  assert.deepEqual(gateRecord({ ...at, textId: 'outbound', session: 'abc' }),
    { ts: 'T', verb: 'v', rule: 'r', cwd: base, textId: 'outbound', session: 'abc' });
  assert.deepEqual(gateRecord({ ...at, textId: '', session: '' }), at, 'an empty field is left out');
  assert.equal(target('file', 'x.js', { base: path.resolve('/w/repo/sub') }), 'x.js', 'base wins over cwd');
});

// `GENESEED_GATE_PROBE` is how `doctor --probe` keeps its own asks out of `status`'s counts.
// It must silence the RECORD and nothing else: the same payload gives the same bytes and exit
// code with and without it, on Claude's ask tier and on Bob's exit-2 tier alike.
test('GENESEED_GATE_PROBE skips the ledger line and never changes the verdict', () => {
  withLedgerRoot((root, ledger) => {
    const stdin = bashPayload(LAW4_ALWAYS);
    const probeEnv = { ...process.env, GENESEED_GATE_PROBE: '1' };
    for (const [verb, host] of [['git-gate', null], ['tool-gate', 'bob']]) {
      const probed = hookRun(verb, { root, stdin, host, env: probeEnv });
      assert.ok(!fs.existsSync(ledger), `${verb}: a probe ask must not touch the ledger`);
      const live = hookRun(verb, { root, stdin, host });
      assert.deepEqual([probed.rc, probed.out], [live.rc, live.out], `${verb}: the verdict moved`);
      assert.equal(fs.readFileSync(ledger, 'utf8').trim().split('\n').length, 1,
        `${verb}: the live ask writes its line`);
      fs.rmSync(ledger);
    }
  });
});

// ROTATION, not eviction. Past 256 KiB the live file is renamed to `gates.1.jsonl` (an older one
// is replaced) and the next record starts a new file, so no record is lost before it has spent a
// whole rotation in `gates.1.jsonl`: at ~200-250 bytes a record, that is ~1000-1300 records per
// file, and at least that many kept. Below the threshold nothing moves.
test('the ledger rotates to gates.1.jsonl past 256 KiB and never drops a line below it', () => {
  withLedgerRoot((root, ledger) => {
    const rotated = path.join(root, 'notebook', 'gates.1.jsonl');
    const line = (i) => JSON.stringify({ ts: 't', verb: 'seed', rule: `r${i}`, cwd: '.' });
    // 1 byte under: no rotation, the ask appends.
    const under = `${line(0)}\n`.padEnd(256 * 1024 - 1, ' ');
    fs.writeFileSync(ledger, under);
    askDecision(hookRun('git-gate', { root, stdin: bashPayload(LAW4_ALWAYS) }), 'under');
    assert.ok(!fs.existsSync(rotated), 'below the threshold nothing rotates');
    assert.ok(fs.readFileSync(ledger, 'utf8').startsWith(under), 'and nothing is trimmed');
    // At the threshold: the full file becomes gates.1.jsonl, whole, replacing an older one.
    fs.writeFileSync(rotated, 'old\n');
    const seed = Array.from({ length: 2000 }, (_, i) => line(i)).join('\n');
    const full = `${seed}\n`.padEnd(256 * 1024, ' ');
    fs.writeFileSync(ledger, full);
    askDecision(hookRun('git-gate', { root, stdin: bashPayload(LAW4_ALWAYS) }), 'at');
    assert.equal(fs.readFileSync(rotated, 'utf8'), full, 'the rotated file is the old live file, whole');
    const fresh = fs.readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(fresh.map((l) => [l.verb, l.rule]), [['git-gate', 'law-4']], 'the new file holds the new record alone');
  });
});

test('a ledger that cannot be written never changes the decision', () => {
  // No notebook dir under root: the append fails with ENOENT, the ask still goes out.
  const sb = makeSandbox();
  try {
    askDecision(hookRun('git-gate', { root: sb.path, stdin: bashPayload('git push') }), 'push');
    assert.ok(!fs.existsSync(path.join(sb.path, 'notebook')), 'the hook must not mkdir');
  } finally { sb.cleanup(); }
});

test('guardGate: a throwing gate asks with the message and still exits 0', async () => {
  const { guardGate } = await import('../../js/hosts/hooks-gate.mjs');
  const chunks = [];
  const realWrite = process.stdout.write;
  process.stdout.write = (s) => { chunks.push(String(s)); return true; };
  let rc;
  try {
    rc = guardGate(() => { throw new Error('resolvePath refused ~user'); })({ root: null });
  } finally {
    process.stdout.write = realWrite;
  }
  assert.equal(rc, 0, 'a guarded gate must never exit non-zero');
  const dec = JSON.parse(chunks.join('')).hookSpecificOutput;
  assert.equal(dec.permissionDecision, 'ask');
  assert.match(dec.permissionDecisionReason, /gate error: the check failed with "resolvePath refused ~user"/);
});

// `guardGate` calls `ask` from its catch, so a throw while building the words would leave as a bad
// exit, and Claude lets that call through. An error nothing can read is the worst the catch can meet.
test('guardGate: an error that cannot be read still asks, with the fixed sentence', async () => {
  const { guardGate } = await import('../../js/hosts/hooks-gate.mjs');
  const unreadable = [{ message: { toString() { throw new Error('no words'); } } }, Object.create(null),
    Object.create(null, { message: { get() { throw new Error('no message'); } } })];
  for (const thrown of unreadable) {
    const chunks = [];
    const realWrite = process.stdout.write;
    process.stdout.write = (s) => { chunks.push(String(s)); return true; };
    let rc;
    try {
      rc = guardGate(() => { throw thrown; })({ root: null });
    } finally {
      process.stdout.write = realWrite;
    }
    assert.equal(rc, 0);
    const dec = JSON.parse(chunks.join('')).hookSpecificOutput;
    assert.equal(dec.permissionDecision, 'ask');
    assert.equal(dec.permissionDecisionReason, 'Geneseed could not describe this call. Check what it does before you trust it.');
  }
});

// The ask document is a hand-written template since json.mjs left the gate path, so it must stay
// BYTE-identical to the general serializer it replaced — Python's `json.dumps` spelling, whose
// `ensure_ascii` writes every code unit past `~` as lowercase `\uXXXX` (an astral character as its
// two surrogate halves), and `\n`/`\t`/`"`/`\` in their short escapes. Every gate reason carries
// an em dash, so the non-ASCII rows are the ones that ship.
test('askDecision is byte-identical to the compact json.dumps it replaced', async () => {
  const { askDecision: render } = await import('../../js/hosts/hooks-gate.mjs');
  const { jsonDumpsCompact } = await import('../../js/lib/json.mjs');
  for (const reason of ['plain', 'Geneseed (Consent Before Push) — every git commit',
    'café à l’école', 'astral \u{1F600} pair', 'quote " slash \\ nl \n tab \t',
    'ctl \u0001 del \u007f', '']) {
    assert.equal(render(reason), `${jsonDumpsCompact({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason,
      },
    })}\n`, JSON.stringify(reason));
  }
  assert.ok(render('a — b').includes('a \\u2014 b'), 'the em dash must leave as \\u2014');
});

// The deny twin (the ownership gate) shares the template; only the decision word differs. Claude
// Code shows a deny's reason to the model, an ask's to the user.
test('denyDecision is byte-identical to the compact json.dumps of a deny', async () => {
  const { denyDecision: render } = await import('../../js/hosts/hooks-gate.mjs');
  const { jsonDumpsCompact } = await import('../../js/lib/json.mjs');
  for (const reason of ['plain', 'Geneseed (Ownership) — this application has no `AGENTS.md`',
    'astral \u{1F600} pair', 'quote " slash \\ nl \n', '']) {
    assert.equal(render(reason), `${jsonDumpsCompact({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason,
      },
    })}\n`, JSON.stringify(reason));
  }
});

// ---------------------------------------------------------------------------------------------
// The rule gate: a write to `user-rules.md` or to the rule draft asks, so a standing rule reaches the
// user. Memory is written freely (owner decision, 2026-11-08): `MEMORY.md` and a fact file defer.

const writePayload = (p, key = 'file_path') =>
  JSON.stringify({ tool_name: 'Write', tool_input: { [key]: p } });

function ruleAsks(p, { root = null, key = 'file_path' } = {}) {
  const dec = askDecision(hookRun('rule-gate', { root, stdin: writePayload(p, key) }), p);
  // THE MESSAGE IS THE FEATURE. An `ask` with no reason is a permission prompt the user
  // cannot answer: it must name the rule and give the safe choice on line 2.
  assert.match(dec.permissionDecisionReason.split('\n')[1], /^Safe choice: .*\(Persist Insight\)$/);
  assertPersistAsk(dec.permissionDecisionReason);
}

// A weak model (OpenCode, 4.27.0) read "set GENESEED_GUARD=off to allow" as leave and wrote the
// blocked memory index through `python3`. So the process-1 text names one way forward (ask), forbids
// the detour, and names no switch that turns a gate off. It closes on that, because the agent reads it
// only when the call ends unallowed.
function assertPersistAsk(why) {
  assert.doesNotMatch(why, /GENESEED_/, why);
  assert.match(why, /\nAgent: if refused, ask the user; do not write it another way\.$/, why);
}

const ruleDefers = (p, root = null) =>
  assertDefers(hookRun('rule-gate', { root, stdin: writePayload(p) }), p);

test('the two coined rule names ask anywhere', () => {
  // Both names are Geneseed's own coinage, so they need no install context to be recognised.
  for (const p of ['C:\\Users\\me\\.claude\\user-rules.md',
    '/home/me/proj/.bob/user-rules.md',
    'C:\\Users\\me\\.claude\\user-rules.draft.md']) {
    ruleAsks(p);
  }
});

test('memory is written freely: the index and a fact under THIS install\'s memory/ defer', () => {
  const sb = makeSandbox();
  try {
    const root = sb.path;
    fs.mkdirSync(path.join(root, 'memory', 'agents'), { recursive: true });
    ruleDefers('C:\\Users\\me\\.claude\\memory\\MEMORY.md');
    ruleDefers(path.join(root, 'memory', 'MEMORY.md'), root);
    ruleDefers(path.join(root, 'memory', 'pnpm-preferred.md'), root);
    ruleDefers(path.join(root, 'memory', 'agents', 'reviewer.md'), root);
  } finally { sb.cleanup(); }
});

test('ordinary work defers', () => {
  const sb = makeSandbox();
  try {
    const root = sb.path;
    fs.mkdirSync(path.join(root, 'memory'), { recursive: true });
    // A PROJECT'S OWN memory/ FOLDER IS NOT THIS INSTALL'S. Plenty of repositories have one,
    // and a gate that asked on all of them would be a prompt on somebody else's source file.
    ruleDefers(path.join(root, 'src', 'memory', 'notes.md'), root);
    // Not markdown.
    ruleDefers(path.join(root, 'memory', 'scratch.txt'), root);
    // The notebook is not the memory store.
    ruleDefers(path.join(root, 'notebook', 'draft.md'), root);
  } finally { sb.cleanup(); }
  ruleDefers('src/app.py');
  ruleDefers('docs/rules.md');
});

test('the coined names need no root', () => {
  // An unrooted gate still knows the two coined rule names, which keeps it useful rather than inert.
  ruleDefers('/home/me/.claude/memory/fact.md');
  ruleAsks('/home/me/.claude/user-rules.md');
});

test('the alternate path key is read, and a well-formed but empty path defers', () => {
  // `not json` moved out of this row: an unreadable payload now ASKS (see the fail-closed
  // cells above). An empty or non-string path is a well-formed absence and still defers.
  ruleAsks('/home/me/.claude/user-rules.md', { key: 'path' });
  for (const bad of [writePayload(''), writePayload(42)]) {
    assertDefers(hookRun('rule-gate', { stdin: bad }), JSON.stringify(bad).slice(0, 60));
  }
});

// ---------------------------------------------------------------------------------------------
// Law IV at the boundary, CALIBRATED TO REAL LOSS (user decision, 2026-10-17): the gate asks
// only when a command would destroy something nothing else holds — a protected branch, an
// unpushed unmerged branch, uncommitted work, a stash, the reflog, a file git cannot restore —
// judged against the REAL state of a real repository, and it asks whenever it cannot tell. Every
// row of `tests/helpers/loss_repos.mjs`'s table runs twice: on Claude's dialect (`git-gate`, the
// payload's `cwd` naming the repo while the process stands elsewhere) it must ask or defer, and
// on Bob's (`tool-gate --host bob`, Bob's own payload shape with no `cwd`, so the process cwd is
// the repo) it must exit 2 or pass. `--no-consent` takes process 5 out of the Claude run, so only
// Law IV can speak; on Bob process 5 is a warning with exit 0, never a BLOCKED line.
//
// IN PROCESS FOR THE WHOLE TABLE, SPAWNED FOR A SAMPLE. 122 rows × 2 spawns cost most of this
// file's time on Windows, and a spawn adds only the entry point (argv, stdin, stdout), which is the
// same for every row. So every row is judged by `gitDecide` in process, through `guardGate` (the
// host switch and the fail-closed catch the real verbs wrap it in) and, on Bob, through
// `normaliseBobPayload` (Bob's entry's payload lift); and `SPAWNED_LOSS_ROWS` — the first stop row
// and the first pass row of each `state` — still run as the real child processes, with the same
// assertions.

/** Claude's, Bob's and (when given) Antigravity's verdicts on one loss-table row, by the same assertions. */
function assertLossRow(row, what, claude, bob, agy = null) {
  if (agy) {
    // Antigravity: the same verdict as Claude's, in its own dialect (`force_ask`, never `ask`).
    assert.equal(agy.rc, 0, `antigravity: ${what}: ${agy.err}`);
    if (row.stop) {
      assert.doesNotMatch(agy.out, /hookSpecificOutput/, `antigravity: ${what}`);
      const doc = JSON.parse(agy.out);
      assert.equal(doc.decision, 'force_ask', `antigravity: ${what}`);
      assert.match(doc.reason, /Deletion Is Deliberate/, `antigravity: ${what}`);
    } else {
      assert.equal(agy.out, '', `antigravity: ${what}: ${agy.out}`);
    }
  }
  if (row.stop) {
    const dec = askDecision(claude, what);
    assert.match(dec.permissionDecisionReason, /Deletion Is Deliberate/, what);
  } else {
    assertDefers(claude, what);
  }
  assert.equal(bob.rc, row.stop ? 2 : 0, `bob: ${what}: ${bob.err}`);
  assert.equal(/BLOCKED: Tell the user this, word for word: [\s\S]*\(Deletion Is Deliberate\)/.test(bob.err), row.stop, `bob: ${what}: ${bob.err}`);
  if (row.stop) {
    // Claude can ask, so its reason offers the choice; Bob cannot (exit 2 is final), so
    // promising one there sent the model to "disable the Geneseed hook" (live, 2026-10-23).
    assert.match(askDecision(claude, what).permissionDecisionReason, /\nSafe choice: .*\nIt asks because .*\nIf you allow it, /, what);
    assertBobBlockIsHonest(bob.err, what);
  }
}

/** The first row of each (`state`, `stop`) pair: every state the table holds, both verdicts. */
const SPAWNED_LOSS_ROWS = LOSS_ROWS.filter((row, i) =>
  LOSS_ROWS.findIndex((r) => r.state === row.state && r.stop === row.stop) === i);

/** The two real child processes for one row: `git-gate` on Claude, `tool-gate --host bob`. */
function spawnLossRow(ws, cmd, { claudeExtra, bobExtra }) {
  const claude = hookRun('git-gate', { env: ws.env, extra: claudeExtra,
    stdin: JSON.stringify({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: ws.repo }) });
  const bob = hookRun('tool-gate', { host: 'bob', cwd: ws.repo, env: ws.env, extra: bobExtra,
    stdin: JSON.stringify({ event: 'PreToolUse', tool: 'execute_command', input: { command: cmd } }) });
  // Antigravity's own payload, with the workspace as `cwd` while the process stands elsewhere (a
  // global install's hook runs in `~/.gemini/config`). `--no-consent` as on Claude.
  const agy = hookRun('tool-gate', { host: 'antigravity', env: ws.env, extra: claudeExtra,
    stdin: JSON.stringify(agyLossPayload(cmd, ws.repo)) });
  return { claude, bob, agy };
}

/** Antigravity's `run_command` for one loss-table command, as `agy` 1.5.20 sends it. */
const agyLossPayload = (cmd, cwd) => ({ conversationId: 'conv-loss', cwd, hookEventName: 'PreToolUse',
  toolCall: { name: 'run_command', args: { CommandLine: cmd, WaitMsBeforeAsync: 0 } } });

/**
 * The same two verdicts in process. Each side mirrors its spawn: Claude's payload names the repo
 * as `cwd` while the process stands elsewhere; Bob's payload has no `cwd`, so the process moves
 * into the repo. The gate's own `git` inherits `process.env`, so the workspace's isolated git env
 * is set around the call, and stdout and stderr are captured as a spawn's would be.
 */
function decideLossRow(hooks, ws, cmd, { claudeArgs, bobArgs }) {
  const judge = (args, payload, verb, cwd) => {
    const saved = { ...process.env };
    const here = process.cwd();
    const outs = [];
    const errs = [];
    const realOut = process.stdout.write;
    const realErr = process.stderr.write;
    Object.assign(process.env, ws.env);
    if (cwd) process.chdir(cwd);
    process.stdout.write = (s) => { outs.push(String(s)); return true; };
    process.stderr.write = (s) => { errs.push(String(s)); return true; };
    let rc;
    try {
      rc = hooks.guardGate((a) => hooks.gitDecide(a, payload), verb)({ root: null, ...args });
    } finally {
      process.stdout.write = realOut;
      process.stderr.write = realErr;
      process.chdir(here);
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
    return { rc, out: outs.join(''), err: errs.join('') };
  };
  const claude = judge({ host: null, ...claudeArgs },
    { tool_name: 'Bash', tool_input: { command: cmd }, cwd: ws.repo }, 'git-gate', null);
  const bob = judge({ host: 'bob', ...bobArgs }, hooks.normaliseBobPayload(
    { event: 'PreToolUse', tool: 'execute_command', input: { command: cmd } }), 'tool-gate', ws.repo);
  // The table's commands are POSIX, so the lift is asked for a POSIX platform: on Windows
  // `run_command` is a PowerShell call, which the spawned sample covers.
  const agy = judge({ host: 'antigravity', ...claudeArgs }, agyLift(agyLossPayload(cmd, ws.repo)), 'tool-gate', null);
  // A gate that defers must not leave the host switch on Bob for the next Claude call.
  hooks.guardGate(() => 0)({ host: null });
  return { claude, bob, agy };
}

test('Law IV asks exactly on real loss, per the shared policy table, on Claude and Bob', async () => {
  const hooks = { // the three modules `decideLossRow` reads: guardGate, gitDecide, normaliseBobPayload
    ...(await import('../../js/hosts/hooks-gate.mjs')), ...(await import('../../js/hosts/hooks-git.mjs')),
    ...(await import('../../js/hosts/hooks-tool.mjs')),
  };
  const ws = makeLossWorkspace();
  try {
    for (const row of LOSS_ROWS) {
      const cmd = rowCommand(row, ws);
      const what = `${cmd} [${row.state}, ${row.branch || 'main'}]`;
      ws.inState(row.state, () => {
        const { claude, bob, agy } = decideLossRow(hooks, ws, cmd,
          { claudeArgs: { noConsent: true }, bobArgs: {} });
        assertLossRow(row, `in process: ${what}`, claude, bob, agy);
        if (SPAWNED_LOSS_ROWS.includes(row)) {
          const real = spawnLossRow(ws, cmd, { claudeExtra: ['--no-consent'], bobExtra: [] });
          assertLossRow(row, `spawned: ${what}`, real.claude, real.bob, real.agy);
        }
      }, row.branch);
    }
    // The sample must reach every state the table holds, or a state is never met by a real spawn.
    assert.deepEqual([...new Set(SPAWNED_LOSS_ROWS.map((r) => r.state))].sort(),
      [...new Set(LOSS_ROWS.map((r) => r.state))].sort());
  } finally { ws.cleanup(); }
});

// FAIL CLOSED, and SAYS SO. A command the gate cannot read (a glob it would have to expand) and a
// git it cannot run (PATH without git: the one spawn fails) both ask, and the reason tells the
// user the gate could not verify — never a silent pass, and never a reason claiming a loss it
// did not see.
test('Law IV fails closed with the `unverified` text when it cannot read the state', () => {
  const ws = makeLossWorkspace();
  try {
    const run = (command, env) => hookRun('git-gate', { env, extra: ['--no-consent'],
      stdin: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: ws.repo }) });
    const glob = askDecision(run('rm -rf *.txt', ws.env), 'glob');
    assert.match(glob.permissionDecisionReason, /could not work out what it removes/);
    const noGit = askDecision(run('git reset --hard HEAD', { ...ws.env, PATH: '', Path: '' }), 'no git');
    assert.match(noGit.permissionDecisionReason, /could not work out what it removes/);
    // The same reset passes once git can answer — the ask above was the missing git.
    assertDefers(run('git reset --hard HEAD', ws.env), 'reset to HEAD with git on PATH');
    // A reset target git cannot resolve is not proven to abandon nothing, so it asks — and says why.
    const noRef = askDecision(run('git reset --hard nosuchref', ws.env), 'unresolvable target');
    assert.match(noRef.permissionDecisionReason, /could not work out what it removes/);
  } finally { ws.cleanup(); }
});

// A path or an escape in front of the program is still that program: `progOf` strips both, but
// the prefilter in front of the parser only knew `rm` after whitespace or an operator, so
// `/bin/rm`, `\rm` and `sudo /usr/bin/rm` on a modified tracked file never reached it and ran
// unasked. The plain `rm` row is the control: if it stops asking, the rows below prove nothing.
test('Law IV reads a path-qualified or escaped rm the way it reads rm', () => {
  const ws = makeLossWorkspace();
  try {
    fs.writeFileSync(path.join(ws.repo, 'tracked.txt'), 'changed\n');
    const run = (command) => hookRun('git-gate', { env: ws.env, extra: ['--no-consent'],
      stdin: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: ws.repo }) });
    for (const cmd of ['rm tracked.txt', '/bin/rm tracked.txt', '\\rm tracked.txt',
      'sudo /usr/bin/rm -f tracked.txt', 'C:\\Windows\\System32\\del.exe tracked.txt']) {
      const dec = askDecision(run(cmd), cmd);
      assert.ok(dec.permissionDecisionReason.includes('Deletion Is Deliberate'), `${cmd}: ${dec.permissionDecisionReason}`);
    }
  } finally { ws.cleanup(); }
});

// A gate that has not answered when the host's hook timeout fires lets the call run unjudged, so
// the command readers must be linear and an oversized command must ask, not defer. On 5.2.0 the
// git-verb scans rescanned the line from every `git`: 270 KB of `git -C x ` took 9.8 s, 540 KB
// 80.8 s. The bound is 64 KB: past it the command is not read at all and asks with the
// `unverified` text (law-4, so Bob refuses it too). Timed in process — a spawn's own start-up on
// a loaded Windows runner is noise next to 200 ms.
const repeated = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
function decideInProcess(command, host = null) {
  return import('../../js/hosts/hooks-git.mjs').then(({ gitDecide }) => {
    const chunks = [];
    const realWrite = process.stdout.write;
    process.stdout.write = (s) => { chunks.push(String(s)); return true; };
    const t = performance.now();
    let rc;
    try {
      rc = gitDecide({ root: null, host }, { tool_name: 'Bash', tool_input: { command }, cwd: PLAIN });
    } finally { process.stdout.write = realWrite; }
    return { rc, ms: performance.now() - t, out: chunks.join('') };
  });
}

test('a 1 MB command asks within 200 ms, in process and through the real entry', async () => {
  const big = repeated('git -C x ', 1024 * 1024);
  const r = await decideInProcess(big);
  assert.ok(r.ms < 200, `1 MB took ${r.ms.toFixed(0)} ms`);
  assert.equal(r.rc, 0);
  assert.match(JSON.parse(r.out).hookSpecificOutput.permissionDecisionReason, /could not work out what it removes/);
  // The real entry: the same ask, not an exit with nothing on stdout.
  askDecision(hookRun('git-gate', { stdin: bashPayload(big), cwd: PLAIN }), '1 MB git-gate');
  askDecision(hookRun('tool-gate', { stdin: bashPayload(big), cwd: PLAIN }), '1 MB tool-gate');
});

test('commands just under the 64 KB bound are read in linear time, with their usual verdict', async () => {
  // Each row is a shape that rescanned to the end of the line once per occurrence on 5.2.0.
  for (const [unit, verdict] of [['git -C x ', 'defer'], ['git status && ', 'defer'],
    ['git -C x commit ', 'ask'], ['GIT -C x\r', 'defer']]) {
    const r = await decideInProcess(repeated(unit, 63 * 1024));
    assert.ok(r.ms < 200, `${JSON.stringify(unit)}: ${r.ms.toFixed(0)} ms`);
    assert.equal(r.out ? JSON.parse(r.out).hookSpecificOutput.permissionDecision : 'defer', verdict, unit);
  }
});

test('the git-verb scans keep their truth set: one line, the first `git`, a word boundary', async () => {
  const { LOSS_CANDIDATE_RE } = await import('../../js/hosts/loss.mjs');
  // A verb on the NEXT line is another command; `gitcommit` and `pushy` are not words; a later
  // `git` on the line changes nothing. Commit verbs only, so no loss ask can answer first.
  for (const [cmd, asks] of [['git commit', true], ['gitcommit', false], ['echo git; git commit -m x', true],
    ['git status\necho commit', false], ['a git b git commit', true], ['git x commits', false]]) {
    const r = await decideInProcess(cmd);
    assert.equal(/commits or pushes/.test(r.out), asks, cmd);
  }
  for (const [cmd, named] of [['gitpush', false], ['echo git; git push', true], ['git status\necho reset', false],
    ['echo x\ngit -C y reset --hard', true], ['git x pushy', false], ['a git b git push', true], ['GIT RESET', true]]) {
    assert.equal(LOSS_CANDIDATE_RE.test(cmd), named, cmd);
  }
  const t = performance.now();
  LOSS_CANDIDATE_RE.test(repeated('git -C x ', 1024 * 1024));
  assert.ok(performance.now() - t < 200, 'LOSS_CANDIDATE_RE over 1 MB');
});

// User decision (2026-10-17): removing a worktree, forced or not, is routine agent housekeeping,
// not a Law IV deletion — so `worktree remove -f`/`--force` passes the git gate like a plain
// `worktree remove`, on Claude (defer: rc 0, no stdout) and on Bob (rc 0, no BLOCKED line).
// The two acts beside it that delete the recovery net in EVERY state still ask on Claude and
// block (rc 2) on Bob, so the carve-out is that one verb, not a loosened gate.
test('git worktree remove --force/-f passes; reflog expire and gc --prune still ask', () => {
  for (const cmd of ['git worktree remove --force ../x', 'git worktree remove -f x']) {
    assertDefers(hookRun('git-gate', { stdin: bashPayload(cmd) }), cmd);
    const bob = hookRun('git-gate', { stdin: bashPayload(cmd), host: 'bob' });
    assertDefers(bob, `bob: ${cmd}`);
    assert.doesNotMatch(bob.err, /BLOCKED/, `bob: ${cmd}`);
  }
  for (const cmd of [LAW4_ALWAYS, 'git gc --prune=now']) {
    const dec = askDecision(hookRun('git-gate', { stdin: bashPayload(cmd) }), cmd);
    assert.ok(dec.permissionDecisionReason.includes('Deletion Is Deliberate'), dec.permissionDecisionReason);
    const bob = hookRun('git-gate', { stdin: bashPayload(cmd), host: 'bob' });
    assert.equal(bob.rc, 2, `bob: ${cmd} expected exit 2, got ${bob.rc}`);
    assert.ok(bob.err.includes('Deletion Is Deliberate'), bob.err);
  }
});

// Negatives named in the brief: `git restore --staged` ALONE only unstages — version control
// still holds the staged change, nothing is discarded, so Law IV does not reach it (contrast the
// `--staged --worktree` row above, which does discard). An un-forced `git branch --delete`
// refuses unless the branch is merged, same as `-d`, so it defers like the existing `-d` row
// below. And because `restore`/`stash drop`/`stash clear` have no required flag or use ordinary
// English words, they are matched only in VERB POSITION (right after `git`, or `git -C <path>`)
// — a commit message or a filename that merely contains the word must never trip Law IV.
test('restore --staged, an un-forced branch --delete, and "restore"/"drop"/"clear" as plain '
  + 'text (not a verb) all defer under Law IV', () => {
  for (const cmd of [
    'git restore --staged x',
    'git restore --staged .',
    'git branch --delete merged',
    'git add src/restore.js',
    'git checkout restore-ui-fix',
    'git commit -m "restore working behavior"',
    'git stash push -m "clear old state"',
    'git commit -m "drop the old flag"']) {
    assertDefers(hookRun('git-gate', { stdin: bashPayload(cmd), extra: ['--no-consent'] }), cmd);
  }
});

test('an ordinary push is not a force push, so with consent off it defers', () => {
  // `--no-consent` takes process 5 out, so only Law IV could ask: a `-u`, a `--follow-tags`
  // (an `f` after `--`, not a `-f` cluster) and a plain refspec are not destructive.
  for (const cmd of ['git push', 'git push origin main', 'git push -u origin feature',
    'git push --follow-tags', 'git push origin HEAD:main']) {
    assertDefers(hookRun('git-gate', { stdin: bashPayload(cmd), extra: ['--no-consent'] }), cmd);
  }
});

test('a soft reset, a -d branch delete, a plain checkout and a dry-run clean defer', () => {
  for (const cmd of ['git reset --soft HEAD~1', 'git branch -d merged', 'git checkout main',
    'git clean -n', 'git clean -n -d', 'git reset --soft HEAD -q']) {
    assertDefers(hookRun('git-gate', { stdin: bashPayload(cmd) }), cmd);
  }
});

// ---------------------------------------------------------------------------------------------
// Law I at the boundary: a Write/Edit whose content carries a high-precision credential shape
// asks, unless the target is a dotenv file — the one place Law I says a secret may live. The
// shapes are vendor prefixes, not entropy heuristics, so a hash or a lockfile never trips it.

const contentPayload = (file_path, content, key = 'content') =>
  JSON.stringify({ tool_name: 'Write', tool_input: { file_path, [key]: content } });

test('a credential-shaped write asks under Sealed Secrets', () => {
  const shapes = ['AKIAIOSFODNN7EXAMPLE',
    'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef012345',
    'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123',
    'sk-ant-api03-abcdefghijklmnopqrstuvwxyz',
    // base64url: an `_` inside the first 20 characters once cut the match short.
    'sk-ant-api03-abcdefghij_klmnopqrstuvwxyz-0123',
    'xoxb-1234567890-abcdefghij',
    '-----BEGIN RSA PRIVATE KEY-----',
    // OpenAI project / service-account keys, the legacy 48-character key, a Google API key,
    // an npm token and Stripe live keys: each a fixed vendor prefix plus a minimum length.
    `sk-proj-${'A'.repeat(40)}`, `sk-proj-${'Ab_-'.repeat(20)}`, `sk-svcacct-${'A'.repeat(40)}`,
    `sk-${'a1B2'.repeat(12)}`, `AIza${'A'.repeat(35)}`, `AIza${'Ab_-'.repeat(8)}Abc`,
    `npm_${'A'.repeat(36)}`, `sk_live_${'a'.repeat(24)}`, `rk_live_${'a'.repeat(24)}`];
  for (const s of shapes) {
    const dec = askDecision(hookRun('rule-gate',
      { stdin: contentPayload('src/config.js', `const k = "${s}";`) }), s);
    assert.ok(dec.permissionDecisionReason.includes('Sealed Secrets'), dec.permissionDecisionReason);
  }
  // Edit sends `new_string`, not `content`.
  askDecision(hookRun('rule-gate',
    { stdin: contentPayload('src/a.py', 'AKIAIOSFODNN7EXAMPLE', 'new_string') }), 'new_string');
});

test('prose and identifiers that merely resemble a key prefix do not ask', () => {
  // A loose `sk-` or `AIza` would flag these; the minimum length and the word boundary before
  // the prefix are what keep the gate quiet on ordinary text.
  const benign = ['the sk- prefix marks a secret key', 'risk-assessment-for-the-whole-deployment-pipeline',
    'task-1234567890123456789012345678901234567890', 'sk-learn', 'sk-proj-short', `disk-${'a'.repeat(48)}`,
    'AIza is a prefix', `AIza${'A'.repeat(20)}`, 'npm_config_registry', `npm_${'A'.repeat(20)}`,
    'sk_live_short', 'task_live_' + 'a'.repeat(30), '.sk-container-fluid-layout-wrapper-element-x',
    `ask-${'a'.repeat(50)}`];
  for (const s of benign) {
    assertDefers(hookRun('rule-gate',
      { stdin: contentPayload('src/config.js', `const k = "${s}";`) }), s);
  }
});

test('MultiEdit and NotebookEdit carrying a credential ask too', () => {
  // The settings matcher routes only NotebookEdit here now — MultiEdit is not a Claude Code
  // tool (absent from tools-reference.md) and was dropped from the matcher (Claude verdict
  // R2). The `edits[]` scan survives anyway as a cheap guard against a tool-table surprise or
  // a future re-add, costing nothing on payloads that never carry it. MultiEdit puts its text
  // in `edits[].new_string` — the secret sits in the SECOND edit, so a gate reading only the
  // first still misses it — and NotebookEdit names its file `notebook_path` and its text
  // `new_source`.
  const multi = JSON.stringify({ tool_name: 'MultiEdit', tool_input: { file_path: 'src/a.js',
    edits: [{ old_string: 'a', new_string: 'b' },
      { old_string: 'c', new_string: 'const k = "AKIAIOSFODNN7EXAMPLE";' }] } });
  const note = JSON.stringify({ tool_name: 'NotebookEdit', tool_input: {
    notebook_path: 'nb/a.ipynb', cell_id: 'x', new_source: 'key = "AKIAIOSFODNN7EXAMPLE"' } });
  for (const [what, stdin] of [['MultiEdit', multi], ['NotebookEdit', note]]) {
    const dec = askDecision(hookRun('rule-gate', { stdin }), what);
    assert.ok(dec.permissionDecisionReason.includes('Sealed Secrets'), dec.permissionDecisionReason);
  }
  // The control: the same shapes with clean text defer.
  assertDefers(hookRun('rule-gate', { stdin: multi.replace('AKIAIOSFODNN7EXAMPLE', 'x') }),
    'clean MultiEdit');
  assertDefers(hookRun('rule-gate', { stdin: note.replace('AKIAIOSFODNN7EXAMPLE', 'x') }),
    'clean NotebookEdit');
});

// ---------------------------------------------------------------------------------------------
// `--no-consent`: the git gate an install with process 5 OFF is wired with. The consent ask has
// no rule behind it there, so a commit defers — but Law IV is universal and still asks.

test('git-gate --no-consent skips only the process-5 ask; Law IV still asks', () => {
  const opts = (command) => ({ stdin: bashPayload(command), extra: ['--no-consent'] });
  assertDefers(hookRun('git-gate', opts('git commit -m x')), 'commit');
  assertDefers(hookRun('git-gate', opts('git push origin main')), 'push');
  const law4 = askDecision(hookRun('git-gate', opts(LAW4_ALWAYS)), 'reset --hard');
  assert.match(law4.permissionDecisionReason, /Deletion Is Deliberate/);
});

// ---------------------------------------------------------------------------------------------
// `--no-deletion-gate`: the switch an install built `--no-deletion-gate` wires onto `git-gate`
// (Claude, OpenClaude) and `tool-gate` (Bob). It stands down Law IV's real-loss check and
// NOTHING else (user decision, 2026-10-17): every row of the shared loss table that asks when
// armed passes when disarmed, on Claude's dialect and on Bob's exit codes — while a root-wide
// recursive scan (ops 2), a credential write (Law I) and a commit/push with consent on
// (process 5) still ask, or still exit 2 on Bob.

// Only the `stop` rows, which is what "real-loss" names: a row that already passes ARMED is
// asserted to pass by the Law IV test above, and disarming can only take a check away. Replaying
// it here cost two hook spawns per row (55 of the 122) to re-prove nothing. Like the Law IV table,
// every stop row is judged in process and a sample is spawned: the first stop row of each state,
// plus the second clean one, so the flag is parsed off the real argv on every state.
const SPAWNED_DISARMED_ROWS = [
  ...LOSS_ROWS.filter((row, i) => row.stop
    && LOSS_ROWS.findIndex((r) => r.stop && r.state === row.state) === i),
  LOSS_ROWS.filter((r) => r.stop && r.state === 'clean')[1],
];

test('--no-deletion-gate passes every real-loss row on Claude and Bob', async () => {
  const hooks = { // the three modules `decideLossRow` reads: guardGate, gitDecide, normaliseBobPayload
    ...(await import('../../js/hosts/hooks-gate.mjs')), ...(await import('../../js/hosts/hooks-git.mjs')),
    ...(await import('../../js/hosts/hooks-tool.mjs')),
  };
  const assertPasses = (what, { claude, bob }) => {
    assertDefers(claude, what);
    assert.equal(bob.rc, 0, `bob: ${what}: ${bob.err}`);
    assert.doesNotMatch(bob.err, /BLOCKED/, `bob: ${what}`);
  };
  const ws = makeLossWorkspace();
  try {
    let stops = 0;
    let spawned = 0;
    for (const row of LOSS_ROWS.filter((r) => r.stop)) {
      const cmd = rowCommand(row, ws);
      const what = `${cmd} [${row.state}]`;
      stops += 1;
      ws.inState(row.state, () => {
        assertPasses(`in process: ${what}`, decideLossRow(hooks, ws, cmd, {
          claudeArgs: { noConsent: true, noDeletionGate: true }, bobArgs: { noDeletionGate: true } }));
        if (SPAWNED_DISARMED_ROWS.includes(row)) {
          spawned += 1;
          assertPasses(`spawned: ${what}`, spawnLossRow(ws, cmd, {
            claudeExtra: ['--no-consent', '--no-deletion-gate'], bobExtra: ['--no-deletion-gate'] }));
        }
      });
    }
    // The table must hold rows that ask when armed, or every assertion above is vacuous.
    assert.ok(stops >= 5, `only ${stops} asking rows in LOSS_ROWS`);
    assert.equal(spawned, SPAWNED_DISARMED_ROWS.length, 'a sampled row was never spawned');
  } finally { ws.cleanup(); }
});

test('--no-deletion-gate keeps ops 2, Law I and process 5', () => {
  const off = ['--no-deletion-gate'];
  for (const cmd of [LAW4_ALWAYS, 'git branch -D main']) {
    assertDefers(hookRun('git-gate', { stdin: bashPayload(cmd), extra: [...off, '--no-consent'] }), cmd);
  }
  const scan = askDecision(hookRun('git-gate', { stdin: bashPayload('ls -R /'), extra: off }), 'ls -R /');
  assert.match(scan.permissionDecisionReason, /Commands Must Return/);
  const push = askDecision(hookRun('git-gate', { stdin: bashPayload('git push origin main'), extra: off }), 'push');
  assert.match(push.permissionDecisionReason, /Consent Before Push/);
  // A forced push to main: Law IV stands down, but the push is still a push.
  const forced = askDecision(hookRun('git-gate',
    { stdin: bashPayload('git push --force origin main'), extra: off }), 'force push');
  assert.match(forced.permissionDecisionReason, /Consent Before Push/);
  // Bob: the same three through `tool-gate`, by exit code.
  const bob = (tool, input) => hookRun('tool-gate', { host: 'bob', extra: off,
    stdin: JSON.stringify({ event: 'PreToolUse', tool, input }) });
  assert.equal(bob('execute_command', { command: LAW4_ALWAYS }).rc, 0, 'bob: reflog expire');
  const bobScan = bob('execute_command', { command: 'find / -name x' });
  assert.equal(bobScan.rc, 2, `bob: root scan: ${bobScan.err}`);
  assert.match(bobScan.err, /Commands Must Return/);
  const bobSecret = bob('write_file', { path: 'src/a.js', content: 'const k = "AKIAIOSFODNN7EXAMPLE";' });
  assert.equal(bobSecret.rc, 2, `bob: secret: ${bobSecret.err}`);
  assert.match(bobSecret.err, /Sealed Secrets/);
  assertBobBlockIsHonest(bobSecret.err, 'secret');
  assertBobBlockIsHonest(bobScan.err, 'root scan');
});

// ---------------------------------------------------------------------------------------------
// Law IV's CATASTROPHIC class (`catastrophic`, js/hosts/loss.mjs): a recursive removal of a root,
// a drive or the home directory reads no state and stands whatever `--no-deletion-gate` says (user
// decision, 2026-10-18) — with the gate armed AND disarmed it asks on Claude and exits 2 on Bob,
// as `law-4`. It is judged in program position after the structure stripping, so a background `&`
// or a `sudo` in front changes nothing, and a commit message that only names `rm -rf /` is prose.
// The safe forms never reach it: with the gate off they pass outright. A heredoc is judged only
// when a SHELL reads it: fed to `bash` it is commands, fed to `cat` or `git commit -F -` it is data,
// and passes with the gate armed as well as off.

const HEREDOC_BODY = "<<'EOF'\nrm -rf /\nEOF";
const CATASTROPHIC_ROWS = ['rm -rf /', 'rm -rf ~', 'rm -rf C:\\', 'Remove-Item -Recurse -Force C:\\',
  'sudo rm -rf /', 'true & rm -rf /', 'rd /s/q C:\\', `bash ${HEREDOC_BODY}`];
const SAFE_ROWS = ['rm -rf ./build', 'rm -rf node_modules', 'git commit -m "never rm -rf /"'];
const FED_DATA_ROWS = [`cat ${HEREDOC_BODY}`, `git commit -F - ${HEREDOC_BODY}`];

test('the catastrophic class asks on Claude and exits 2 on Bob, deletion gate on or off', () => {
  for (const gate of [[], ['--no-deletion-gate']]) {
    for (const cmd of CATASTROPHIC_ROWS) {
      const what = `${cmd} ${gate.join(' ') || '(armed)'}`;
      const dec = askDecision(hookRun('git-gate', { stdin: bashPayload(cmd), extra: [...gate, '--no-consent'] }), what);
      assert.match(dec.permissionDecisionReason, /^This command, .* would destroy a filesystem root.*\nSafe choice: Deny\. \(Deletion Is Deliberate\)\n/, what);
      const bob = hookRun('tool-gate', { host: 'bob', extra: gate,
        stdin: JSON.stringify({ event: 'PreToolUse', tool: 'execute_command', input: { command: cmd } }) });
      assert.equal(bob.rc, 2, `bob: ${what}: ${bob.err}`);
      assert.match(bob.err, /BLOCKED: .*would destroy a filesystem root/, `bob: ${what}`);
    }
  }
  for (const cmd of SAFE_ROWS) {
    assertDefers(hookRun('git-gate', { stdin: bashPayload(cmd), extra: ['--no-deletion-gate', '--no-consent'] }), cmd);
    const bob = hookRun('tool-gate', { host: 'bob', extra: ['--no-deletion-gate', '--no-consent'],
      stdin: JSON.stringify({ event: 'PreToolUse', tool: 'execute_command', input: { command: cmd } }) });
    assert.equal(bob.rc, 0, `bob: ${cmd}: ${bob.err}`);
  }
  for (const gate of [[], ['--no-deletion-gate']]) {
    for (const cmd of FED_DATA_ROWS) {
      const what = `${cmd} ${gate.join(' ') || '(armed)'}`;
      assertDefers(hookRun('git-gate', { stdin: bashPayload(cmd), extra: [...gate, '--no-consent'] }), what);
      const bob = hookRun('tool-gate', { host: 'bob', extra: [...gate, '--no-consent'],
        stdin: JSON.stringify({ event: 'PreToolUse', tool: 'execute_command', input: { command: cmd } }) });
      assert.equal(bob.rc, 0, `bob: ${what}: ${bob.err}`);
    }
  }
});

// ---------------------------------------------------------------------------------------------
// `--no-secrets-gate`: the switch an install built `--no-secrets-gate` wires onto `rule-gate`
// (Claude, OpenClaude) and `tool-gate` (Bob), user decision 2026-10-18. It stands down Law I's
// credential scan and NOTHING else: the same secret-bearing write into a protected check still
// asks (rigor 5) on Claude and still exits 2 on Bob, and Law IV still refuses on Bob.

const SECRET_BODY = 'const k = "AKIAIOSFODNN7EXAMPLE";';

test('--no-secrets-gate passes a credential write on Claude and Bob; armed, both refuse', () => {
  const claude = (extra) => hookRun('rule-gate', { extra,
    stdin: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: 'src/a.js', content: SECRET_BODY } }) });
  const armed = askDecision(claude([]), 'armed rule-gate');
  assert.match(armed.permissionDecisionReason, /Sealed Secrets/);
  assertDefers(claude(['--no-secrets-gate']), 'rule-gate --no-secrets-gate');
  const bob = (extra) => hookRun('tool-gate', { host: 'bob', extra,
    stdin: JSON.stringify({ event: 'PreToolUse', tool: 'write_file', input: { path: 'src/a.js', content: SECRET_BODY } }) });
  const bobArmed = bob([]);
  assert.equal(bobArmed.rc, 2, `bob armed: ${bobArmed.err}`);
  assert.match(bobArmed.err, /Sealed Secrets/);
  const bobOff = bob(['--no-secrets-gate']);
  assert.equal(bobOff.rc, 0, `bob off: ${bobOff.err}`);
  assert.doesNotMatch(bobOff.err, /Sealed Secrets/);
});

test('--no-secrets-gate keeps the protected checks and Law IV', () => {
  const sb = makeSandbox('gssecoff-');
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.geneseed'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.geneseed', 'protected-checks.txt'), 'tests/\n');
    const target = path.join(repo, 'tests', 'a.test.js');
    const claude = askDecision(hookRun('rule-gate', { extra: ['--no-secrets-gate'],
      stdin: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: target, content: SECRET_BODY } }) }),
    'protected write, secrets off');
    assert.match(claude.permissionDecisionReason, /External Gate/);
    const bob = (input) => hookRun('tool-gate', { host: 'bob', extra: ['--no-secrets-gate'],
      stdin: JSON.stringify({ event: 'PreToolUse', tool: 'write_file', input }) });
    const bobProtected = bob({ path: target, content: SECRET_BODY });
    assert.equal(bobProtected.rc, 2, `bob protected: ${bobProtected.err}`);
    assert.match(bobProtected.err, /External Gate/);
    const bobLaw4 = hookRun('tool-gate', { host: 'bob', extra: ['--no-secrets-gate'],
      stdin: JSON.stringify({ event: 'PreToolUse', tool: 'execute_command', input: { command: LAW4_ALWAYS } }) });
    assert.equal(bobLaw4.rc, 2, `bob reflog: ${bobLaw4.err}`);
  } finally { sb.cleanup(); }
});

// ---------------------------------------------------------------------------------------------
// GLOBAL BESIDE PROJECT (host-compat Claude B4). Claude runs EVERY matching hook and the
// strictest verdict wins, so when a global and a project install of the same host coexist, the
// global git-gate used to ask process 5 on every commit even though the project was built with
// `--no-consent`, and `learn` ran twice per Stop. Both now stand down exactly as `context` does:
// the project's own hook decides, and `GENESEED_STACK_GLOBAL` stacks the global on purpose.

/** A sandbox with a global install (folder `globalName`) and a repo carrying a project one. */
function globalBesideProject(globalName, marker, fn) {
  const sb = makeSandbox();
  try {
    const mk = (d) => writeWiredInstall(d);
    const gcfg = mk(path.join(sb.path, 'home', globalName));
    // Every real global carries its emit marker; a relocated one with no `--host` is keyed on it.
    fs.writeFileSync(path.join(gcfg, '.geneseed-emit'), `${marker.slice(1)}-global\n`);
    const repo = path.join(sb.path, 'repo');
    const pcfg = mk(path.join(repo, marker));
    const env = { ...process.env };
    for (const k of ['GENESEED_STACK_GLOBAL', 'GENESEED_ROOT', 'GENESEED_LLM', 'CLAUDE_PROJECT_DIR']) delete env[k];
    return fn({ gcfg, pcfg, repo, env });
  } finally { sb.cleanup(); }
}

test('a global git-gate stands down for a project install; the project gate still decides', () => {
  // Rows: [global folder, --host, project marker]. The relocated folders are the B9/I2 case:
  // the marker comes from --host (or, with none, the root's `.geneseed-emit`), not the folder name.
  for (const [folder, host, marker] of [['.claude', null, '.claude'],
    ['claude-work', null, '.claude'], ['oc-cfg', 'openclaude', '.openclaude']]) {
    globalBesideProject(folder, marker, ({ gcfg, pcfg, repo, env }) => {
      const run = (root, command, extra = [], e = env) => hookRun('git-gate',
        { root, host, stdin: bashPayload(command), cwd: repo, env: e, extra });
      // The global stands down on process 5 alone: Law IV still asks in the global gate, so a
      // project install that is not what it claims cannot silence it (review 2026-12, S1).
      assertDefers(run(gcfg, 'git commit -m x'), `${folder}: global gate on a commit`);
      askDecision(run(gcfg, LAW4_ALWAYS), `${folder}: global gate on reflog expire`);
      // The project built with --no-consent: its commit passes, its Law IV still asks.
      assertDefers(run(pcfg, 'git commit -m x', ['--no-consent']), `${folder}: project --no-consent`);
      askDecision(run(pcfg, LAW4_ALWAYS, ['--no-consent']), `${folder}: project law-4`);
      // The opt-out un-silences the global.
      askDecision(run(gcfg, 'git commit -m x', [], { ...env, GENESEED_STACK_GLOBAL: '1' }),
        `${folder}: GENESEED_STACK_GLOBAL`);
    });
  }
});

test('a global learn stands down for a project install; the project learn still runs', () => {
  // With `$GENESEED_LLM` unset, `learn` prints its prompt to stdout — the observable "it ran".
  // Its install root is the parent of `--memory`, the same root its sovereign bypass reads.
  for (const [folder, host, marker] of [['.claude', null, '.claude'],
    ['claude-work', null, '.claude'], ['bob-cfg', 'bob', '.bob']]) {
    globalBesideProject(folder, marker, ({ gcfg, pcfg, repo, env }) => {
      const run = (cfg, e = env) => hookRun('learn', {
        host, stdin: 'a durable fact worth keeping', cwd: repo, env: e,
        extra: ['--memory', path.join(cfg, 'memory')] });
      const global = run(gcfg);
      assert.equal(global.rc, 0, `${folder}: ${global.err}`);
      assert.equal(global.out, '', `${folder}: the global learn ran beside a project install`);
      assert.match(run(pcfg).out, /NOTES:/, `${folder}: the project learn did not run`);
      assert.match(run(gcfg, { ...env, GENESEED_STACK_GLOBAL: '1' }).out, /NOTES:/,
        `${folder}: GENESEED_STACK_GLOBAL did not un-silence the global learn`);
    });
  }
});

test('a gate stays loud unless a project gate replaces it: other globals, cd elsewhere', () => {
  // THE BINDING RULE: a global gate goes quiet ONLY where an equivalent project gate fires.
  // Two ways the first cut broke it, each a written-out row driven through the real entry point:
  //   * another GLOBAL in the project dir (`CLAUDE_CONFIG_DIR=~/.claude-work`, a session started
  //     in `~`, where `~/.claude` is still there with or without its emit marker) is not a
  //     project install — nothing replaces the relocated global's gate, so `LAW4_ALWAYS`
  //     must still ask;
  //   * the agent `cd`s from project A into repo B: B's project install was never loaded (Claude
  //     loads project hooks from `$CLAUDE_PROJECT_DIR`, the session's root), so the gate keys on
  //     `$CLAUDE_PROJECT_DIR` when set, not on the hook's cwd.
  const sb = makeSandbox();
  try {
    const home = path.join(sb.path, 'home');
    const mk = (d, emit) => {
      writeWiredInstall(d);
      if (emit) fs.writeFileSync(path.join(d, '.geneseed-emit'), `${emit}\n`);
      return d;
    };
    const work = mk(path.join(home, '.claude-work'), 'claude-global');
    const dotClaude = mk(path.join(home, '.claude'), 'claude-global');
    const repoA = path.join(home, 'src', 'a');
    fs.mkdirSync(repoA, { recursive: true });
    const repoB = path.join(home, 'src', 'b');
    mk(path.join(repoB, '.claude'));
    const env = { ...process.env, ...homeOverrides(home), CLAUDE_CONFIG_DIR: work };
    for (const k of ['GENESEED_STACK_GLOBAL', 'GENESEED_ROOT', 'GENESEED_LLM', 'CLAUDE_PROJECT_DIR']) delete env[k];
    const force = (cwd, e = env) => hookRun('git-gate',
      { root: work, stdin: bashPayload(STOOD_DOWN), cwd, env: e });

    askDecision(force(home), 'another global ~/.claude (with emit marker) silenced the gate');
    askDecision(force(repoA, { ...env, CLAUDE_PROJECT_DIR: home }),
      'another global ~/.claude as $CLAUDE_PROJECT_DIR/.claude silenced the gate');
    fs.rmSync(path.join(dotClaude, '.geneseed-emit'));
    askDecision(force(home), 'a leftover ~/.claude (no emit marker) silenced the gate');
    // cwd = B (has a project install), session project = A (has none): the gate still asks.
    askDecision(force(repoB, { ...env, CLAUDE_PROJECT_DIR: repoA }),
      'a cd into a repo whose hooks were never loaded silenced the gate');
    // And learn follows the same project dir.
    const learnB = hookRun('learn', { stdin: 'a durable fact', cwd: repoB,
      env: { ...env, CLAUDE_PROJECT_DIR: repoA }, extra: ['--memory', path.join(work, 'memory')] });
    assert.match(learnB.out, /NOTES:/, 'a cd into another repo silenced the global learn');
    // Control: the session's own project IS B — the project gate fires, the global stands down.
    assertDefers(force(repoB, { ...env, CLAUDE_PROJECT_DIR: repoB }), 'global beside project B');
  } finally { sb.cleanup(); }
});

test('only the session\'s own project dir silences: no walk up, for any host', () => {
  // ROUND 3 (Task 11 review). Claude reads a project's `.claude/settings.json` from the session's
  // primary working directory, not its ancestors (`settings.md`, "reads the shared
  // `.claude/settings.json` from the session's primary working directory"). So a project install
  // ABOVE the project dir proves nothing about which project gate fired, and the stand-down
  // tests `<project dir>/<marker>` alone. Bob's project-hook lookup is undocumented, so its
  // cwd fallback does not walk either: a doubled ask is safe, a silenced gate is not.
  // Rows: [label, CLAUDE_PROJECT_DIR (null = unset), cwd, expected].
  const sb = makeSandbox();
  try {
    const home = path.join(sb.path, 'home');
    const mk = (d, emit) => {
      writeWiredInstall(d);
      if (emit) fs.writeFileSync(path.join(d, '.geneseed-emit'), `${emit}\n`);
      return d;
    };
    const dir = (d) => { fs.mkdirSync(d, { recursive: true }); return d; };
    const work = mk(path.join(home, '.claude-work'), 'claude-global');
    const mono = dir(path.join(home, 'mono'));
    mk(path.join(mono, '.claude'));
    const pkg = dir(path.join(mono, 'pkg'));
    mk(path.join(pkg, '.claude'));
    const sub = dir(path.join(pkg, 'sub'));
    const mono2 = dir(path.join(home, 'mono2'));
    mk(path.join(mono2, '.claude'));
    const pkg2 = dir(path.join(mono2, 'pkg'));
    const hand = dir(path.join(home, 'hand'));
    mk(path.join(hand, '.claude'), 'claude-global');
    const env = { ...process.env, ...homeOverrides(home), CLAUDE_CONFIG_DIR: work };
    for (const k of ['GENESEED_STACK_GLOBAL', 'GENESEED_ROOT', 'GENESEED_LLM', 'CLAUDE_PROJECT_DIR']) delete env[k];
    const rows = [
      ['install only above the project dir (mono2/.claude, project mono2/pkg)', pkg2, pkg2, 'ask'],
      ['installs above but none in the project dir (project mono/pkg/sub)', sub, sub, 'ask'],
      ['the project dir carries its own install (mono/pkg)', pkg, pkg, 'defer'],
      ['the monorepo root is the project dir', mono, mono, 'defer'],
      ['no $CLAUDE_PROJECT_DIR (Bob): cwd mono2/pkg, install only above it', null, pkg2, 'ask'],
      ['no $CLAUDE_PROJECT_DIR (Bob): cwd carries its own install', null, pkg, 'defer'],
      // M-3: a hand-written `-global` emit in a project `.claude/` reads as a global. The result
      // is a doubled ask, which is deliberate — never "fix" it into silence.
      ['a project .claude/ carrying a hand-written claude-global emit marker', hand, hand, 'ask'],
    ];
    for (const [label, cpd, cwd, want] of rows) {
      const r = hookRun('git-gate', { root: work, stdin: bashPayload(STOOD_DOWN), cwd,
        env: cpd ? { ...env, CLAUDE_PROJECT_DIR: cpd } : env });
      if (want === 'ask') askDecision(r, label); else assertDefers(r, label);
    }
  } finally { sb.cleanup(); }
});

// ---------------------------------------------------------------------------------------------
// THE BOB DIALECT. Bob's PreToolUse ignores stdout and refuses only on EXIT CODE 2 — the one
// place in this file where a gate exits non-zero on purpose. Laws I and IV exit 2 with the
// reason on stderr; the consent rules are a stderr line with exit 0 (no ask tier); stdout stays
// EMPTY on every path, because Bob would not read it. Same payload field names as Claude.

test('bob: Laws I and IV exit 2 with the reason on stderr; consent rules warn and exit 0', () => {
  for (const [verb, stdin, what] of [
    ['tool-gate', bashPayload(LAW4_ALWAYS), 'Deletion Is Deliberate'],
    ['tool-gate', contentPayload('src/a.js', 'AKIAIOSFODNN7EXAMPLE'), 'Sealed Secrets'],
    ['git-gate', bashPayload(LAW4_ALWAYS), 'Deletion Is Deliberate']]) {
    const r = hookRun(verb, { stdin, host: 'bob' });
    assert.equal(r.rc, 2, `${what}: expected exit 2, got ${r.rc}`);
    assert.equal(r.out, '', `${what}: Bob ignores stdout, nothing should be there: ${r.out}`);
    assert.match(r.err, /^\[geneseed\] BLOCKED: Tell the user this, word for word: /);
    assert.ok(r.err.includes(what), r.err);
  }
  const commit = hookRun('tool-gate', { stdin: bashPayload('git commit -m x'), host: 'bob', cwd: PLAIN });
  assertDefers(commit, 'commit');
  // One line and the fact that nothing asked: a routine warning, with no agent tail and no pointer.
  assert.equal(commit.err.replace(/\r\n/g, '\n'), '[geneseed] This command commits or pushes onto the main branch, forces a push, or takes a form the gate cannot read, so it needs your approval. (Consent Before Push)\n'
    + 'This ran without a prompt, because Bob has no approval step.\n');
  assertDefers(hookRun('tool-gate', { stdin: bashPayload('git status'), host: 'bob' }), 'status');
});

test('bob: a deny is ledgered, a warning is not', () => {
  withLedgerRoot((root, ledger) => {
    hookRun('tool-gate', { root, host: 'bob', stdin: bashPayload('git commit -m x') });
    assert.ok(!fs.existsSync(ledger));
    hookRun('tool-gate', { root, host: 'bob', stdin: bashPayload(LAW4_ALWAYS) });
    const lines = fs.readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => l.rule), ['law-4']);
  });
});

test('the Claude dialect is unchanged when --host is absent, and tool-gate speaks it too', () => {
  askDecision(hookRun('tool-gate', { stdin: bashPayload('git push') }), 'tool-gate/claude');
  askDecision(hookRun('tool-gate',
    { stdin: contentPayload('src/a.js', 'AKIAIOSFODNN7EXAMPLE') }), 'tool-gate/claude/secret');
});

// ---------------------------------------------------------------------------------------------
// Bob's LEGACY payload shape (Bob 2.2.3 sends Claude's keys): `{event, session_id, tool, input:{...}}` — no
// `tool_input`, `tool_name` or `hook_event_name`. `tool-gate` is the only verb Bob's settings.json
// ever invokes (settings-groups.mjs:185), so normalising must happen there. Before the fix, `toolGate`
// reads `payload.tool_input` (absent -> `{}`), always falls through to `ruleDecide`, which reads
// `payload.tool_input` again (still absent) and defers on every call — Law I, Law IV and
// rigor-5 are a silent no-op on every real Bob tool call.
const bobPayload = (tool, input) => JSON.stringify({ event: 'PreToolUse', session_id: 'ses_1', tool, input });

test('bob-shaped write_file with a secret still blocks (rc 2), not a silent defer', () => {
  const r = hookRun('tool-gate', {
    stdin: bobPayload('write_file', { path: 'src/a.js', content: 'AKIAIOSFODNN7EXAMPLE' }),
    host: 'bob',
  });
  assert.equal(r.rc, 2, `write_file/secret: expected exit 2, got ${r.rc}, stderr=${r.err}`);
  assert.match(r.err, /Sealed Secrets/);
});

// Law I scans only what a call WRITES. `search_and_replace`'s `search` and an `apply_diff`
// SEARCH half are text leaving the file — a secret there is being removed, and blocking that
// would stop the agent cleaning up a leak. Same rule as Claude's `old_string`, never scanned.
const bobBlocksSecret = (tool, input, label) => {
  const r = hookRun('tool-gate', { stdin: bobPayload(tool, input), host: 'bob' });
  assert.equal(r.rc, 2, `${label}: expected exit 2, got ${r.rc}, stderr=${r.err}`);
  assert.match(r.err, /Sealed Secrets/);
};
const roodiff = (search, replace) =>
  `<<<<<<< SEARCH\n:start_line:1\n-------\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

test('bob search_and_replace: removing a secret passes, planting one blocks', () => {
  assertDefers(hookRun('tool-gate', { host: 'bob', stdin: bobPayload('search_and_replace',
    { path: 'a.js', search: 'AKIAIOSFODNN7EXAMPLE', replace: '' }) }), 'search_and_replace/remove');
  bobBlocksSecret('search_and_replace',
    { path: 'a.js', search: 'x', replace: 'AKIAIOSFODNN7EXAMPLE' }, 'search_and_replace/plant');
});

test('bob apply_diff: a secret only in SEARCH passes, in REPLACE blocks', () => {
  assertDefers(hookRun('tool-gate', { host: 'bob', stdin: bobPayload('apply_diff',
    { path: 'a.js', diff: roodiff('k = "AKIAIOSFODNN7EXAMPLE"', 'k = process.env.K') }) }),
  'apply_diff/remove');
  bobBlocksSecret('apply_diff',
    { path: 'a.js', diff: roodiff('k = 1', 'k = "AKIAIOSFODNN7EXAMPLE"') }, 'apply_diff/plant');
  // Second block: the secret is planted by the later REPLACE half only.
  bobBlocksSecret('apply_diff', { path: 'a.js',
    diff: `${roodiff('a', 'b')}\n\n${roodiff('c', 'AKIAIOSFODNN7EXAMPLE')}` }, 'apply_diff/plant-2nd');
  // A diff with no SEARCH/REPLACE markers is an unknown shape: scanned whole (fail closed).
  bobBlocksSecret('apply_diff', { path: 'a.js', diff: '+k = "AKIAIOSFODNN7EXAMPLE"' },
    'apply_diff/unmarked');
});

test('bob-shaped execute_command with a destructive git act still blocks (rc 2)', () => {
  const r = hookRun('tool-gate', {
    stdin: bobPayload('execute_command', { command: LAW4_ALWAYS }),
    host: 'bob',
  });
  assert.equal(r.rc, 2, `execute_command/force-push: expected exit 2, got ${r.rc}, stderr=${r.err}`);
  assert.match(r.err, /Deletion Is Deliberate/);
});

test('a Claude-shaped payload is unchanged by the Bob normalisation', () => {
  // Same assertion as the existing Bob dialect test above, re-run through `tool-gate` with the
  // ALREADY-Claude-shaped payload, to prove the new normalisation step is a no-op here: nothing
  // it sets (`tool_input`, `tool_name`, `hook_event_name`) was missing to begin with.
  const r = hookRun('tool-gate', { stdin: bashPayload(LAW4_ALWAYS), host: 'bob' });
  assert.equal(r.rc, 2, `claude-shaped unchanged: expected exit 2, got ${r.rc}`);
  assert.match(r.err, /Deletion Is Deliberate/);
  // process-5 (consent) has no block tier on Bob: a stderr nudge, exit 0 — a defer, not a block.
  assertDefers(hookRun('tool-gate', { stdin: bashPayload('git push'), host: 'bob' }), 'tool-gate/claude-shaped/consent');
});

test('a dotenv target and ordinary content defer', () => {
  assertDefers(hookRun('rule-gate',
    { stdin: contentPayload('.env', 'AWS_KEY=AKIAIOSFODNN7EXAMPLE') }), '.env');
  assertDefers(hookRun('rule-gate',
    { stdin: contentPayload('/p/.env.local', 'GH=ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef012345') }),
  '.env.local');
  assertDefers(hookRun('rule-gate',
    { stdin: contentPayload('src/a.js', 'const sk = "skeleton-key";') }), 'ordinary');
});

// ---------------------------------------------------------------------------------------------
// Consent Before Push's loop/* exemption is a WHITELIST, not a blacklist: it holds only for a
// fixed set of command forms, on a branch a loop was actually LAUNCHED on (LOOP.md's state
// marker — not just a name starting with `loop/`, which anyone can type). The gate learns the
// branch from .git/HEAD — through a worktree's .git FILE too — and never spawns git. Since the
// own-branch pass (2026-11-13) a `loop/*` branch is an ordinary own branch by default, so the
// exemption is what STRICT consent keeps: the rows that pin it run with `--strict-consent`.

const STRICT = ['--strict-consent'];

const LOOP_MARKER = '<!-- loop-state:begin -->\n{}\n<!-- loop-state:end -->\n';

/**
 * A sandboxed repo on `branch`, as a plain repo or a worktree, with `cwd` inside it.
 * `loop`: `'valid'` writes a LOOP.md carrying the state marker at the git root, `'invalid'`
 * writes one without it, `'none'` (default) writes no LOOP.md at all.
 */
function repoOn(branch, { worktree = false, loop = 'none' } = {}) {
  const sb = makeSandbox();
  const root = sb.path;
  let gitRoot;
  let cwd;
  if (worktree) {
    const gitdir = path.join(root, 'main-repo', '.git', 'worktrees', 'w');
    fs.mkdirSync(gitdir, { recursive: true });
    fs.writeFileSync(path.join(gitdir, 'HEAD'), `ref: refs/heads/${branch}\n`);
    fs.mkdirSync(path.join(root, 'w'));
    fs.writeFileSync(path.join(root, 'w', '.git'), `gitdir: ${gitdir}\n`);
    gitRoot = path.join(root, 'w');
    cwd = gitRoot;
  } else {
    fs.mkdirSync(path.join(root, '.git'));
    fs.writeFileSync(path.join(root, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
    fs.mkdirSync(path.join(root, 'sub'));
    gitRoot = root;
    cwd = path.join(root, 'sub');
  }
  // A remote whose default branch is recorded, as a clone leaves it: without one the own-branch
  // pass asks for everything, and the default-mode rows below would test that instead.
  const common = worktree ? path.join(root, 'main-repo', '.git') : path.join(root, '.git');
  fs.writeFileSync(path.join(common, 'config'), '[remote "origin"]\n\turl = https://example.invalid/r.git\n');
  fs.mkdirSync(path.join(common, 'refs', 'remotes', 'origin'), { recursive: true });
  fs.writeFileSync(path.join(common, 'refs', 'remotes', 'origin', 'HEAD'), 'ref: refs/remotes/origin/main\n');
  if (loop === 'valid') fs.writeFileSync(path.join(gitRoot, 'LOOP.md'), LOOP_MARKER);
  if (loop === 'invalid') fs.writeFileSync(path.join(gitRoot, 'LOOP.md'), '# a loop file with no state block\n');
  return { cleanup: sb.cleanup, cwd, gitRoot };
}

test('on a loop/* branch with a launched loop, the whitelisted commit/push forms defer — plain repo and worktree', () => {
  for (const worktree of [false, true]) {
    const { cleanup, cwd } = repoOn('loop/x', { worktree, loop: 'valid' });
    try {
      for (const cmd of [
        // The ONLY exempt push form: an explicit, colon-qualified HEAD:<branch> refspec.
        'git push -u origin HEAD:loop/x',
        'git push origin HEAD:refs/heads/loop/x',
        'git add -A && git commit -F .git/LOOP_COMMIT_MSG && git push -u origin HEAD:loop/x',
        'git status && git commit -F msg.txt',
        // A Windows absolute path (drive letter) through the `-F` path token.
        'git commit -F C:/Users/x/repo/.git/LOOP_COMMIT_MSG',
      ]) {
        assertDefers(hookRun('git-gate', { stdin: bashPayload(cmd), cwd }), cmd);
      }
    } finally { cleanup(); }
  }
});

test('every escape the review found still asks under strict consent, on that same loop/launched branch', () => {
  const { cleanup, cwd } = repoOn('loop/x', { loop: 'valid' });
  try {
    for (const cmd of [
      // Moved to ASK in fix round 2 (X2): none of these names an explicit HEAD:<branch>
      // refspec, so every one of them is redirectable by push.default/remote.*.push.
      'git push',
      'git push origin',
      'git push -u origin',
      'git push origin HEAD',
      'git push origin loop/x',
      'git push origin "HEAD:main"',
      "git push origin 'main'",
      'git push origin HEAD:main>/dev/null',
      'git push origin HEAD:main)',
      'cd ../other && git push',
      'git -C ../other push',
      'git switch - && git commit -F m',
      'GIT_DIR=x git push',
      'git push --all',
      'git push --mirror',
      'git -c push.default=matching push',
      'git push --tags',
      'git push origin v9.9.9',
      'git push -f origin loop/x',
      'git push origin +loop/x',
      'git push origin :feature/x',
      'git push origin --delete feature/x',
      'git commit -m "x"',
      'git commit --amend -F m',
      'git commit -F m\necho hi',
      // Re-review fold-in: the loose `[^\s'"]+` path class let brace/glob expansion turn
      // the loop's own commit into something else entirely.
      'git commit -F {m,--amend} && git push -u origin HEAD:loop/x',
      'git commit -F m* && git push -u origin HEAD:loop/x',
      // X1: a single `&` (not doubled into `&&`) still chains two commands for a shell —
      // the splitter used to only recognise the doubled form.
      'git add -A & git push origin HEAD:main',
      'git status & git push --mirror',
      'git log & git push origin :main',
      'git add -A & cd ../o & git push',
      // X1: brace/glob expansion can turn one whitelisted-looking token into several
      // unknown ones, so neither is in the tightened argument token class. (A bare `git add`
      // never reaches this gate at all — it names neither commit nor push — so each is
      // chained with a push/commit to actually exercise the whitelist.)
      'git add {a,b} && git commit -F m',
      'git add * && git push -u origin HEAD:loop/x',
    ]) {
      askDecision(hookRun('git-gate', { stdin: bashPayload(cmd), cwd, extra: STRICT }), cmd);
      // Without strict consent, loop/x is the session's own branch: a plain push of it, a plain
      // commit and an amend pass (OWN_BRANCH_NOW_PASSES); every other escape still asks.
      const def = hookRun('git-gate', { stdin: bashPayload(cmd), cwd });
      if (OWN_BRANCH_NOW_PASSES.includes(cmd)) assertDefers(def, `${cmd} (default)`);
      else askDecision(def, `${cmd} (default)`);
    }
  } finally { cleanup(); }
});

const OWN_BRANCH_NOW_PASSES = ['git push origin loop/x', 'git commit -m "x"', 'git commit --amend -F m'];

test('LOOP.md as a symlink is not launched evidence — asks', (t) => {
  const { cleanup, cwd, gitRoot } = repoOn('loop/x', { loop: 'none' });
  try {
    const target = path.join(gitRoot, 'REAL_LOOP.md');
    fs.writeFileSync(target, LOOP_MARKER);
    try {
      fs.symlinkSync(target, path.join(gitRoot, 'LOOP.md'));
    } catch (e) {
      if (process.platform === 'win32' && e.code === 'EPERM') { t.skip('symlinks need privileges here'); return; }
      throw e;
    }
    askDecision(hookRun('git-gate',
      { stdin: bashPayload('git push -u origin HEAD:loop/x'), cwd, extra: STRICT }), 'symlink LOOP.md');
  } finally { cleanup(); }
});

test('under strict consent, also asks: no LOOP.md, a LOOP.md without the state marker, or a shared branch with a valid one', () => {
  // Each row's command is otherwise the one exempt shape — an explicit HEAD:<branch> refspec
  // for that row's own branch — so the ask proves the LOOP.md/branch check, not the shape.
  for (const [branch, loop, cmd] of [
    ['loop/x', 'none', 'git push -u origin HEAD:loop/x'],
    ['loop/x', 'invalid', 'git push -u origin HEAD:loop/x'],
    ['main', 'valid', 'git push -u origin HEAD:main'],
  ]) {
    const { cleanup, cwd } = repoOn(branch, { loop });
    try { askDecision(hookRun('git-gate', { stdin: bashPayload(cmd), cwd, extra: STRICT }), `${branch}/${loop}`); }
    finally { cleanup(); }
  }
});

// ---------------------------------------------------------------------------------------------
// The sensor gate (External Gate): a project lists the checks its agent must not edit in
// `.geneseed/protected-checks.txt`, one repo-relative path per line. A write at or under one
// asks on Claude and blocks on Bob; everything else defers. The file is found by walking up
// from the TARGET to the first `.git`, so a file above the repo protects nothing.

function sensorRepo(sb, lines) {
  const repo = path.join(sb.path, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.geneseed'));
  fs.writeFileSync(path.join(repo, '.geneseed', 'protected-checks.txt'), lines);
  return repo;
}

// What each gate hands the builder: the words themselves are tests/unit/gate_text.test.mjs's.
const reasonOf = (r, what) => askDecision(r, what).permissionDecisionReason;
const toolCall = (tool_name, tool_input, extra = {}) => JSON.stringify({ tool_name, tool_input, ...extra });

test('the count reaches the prompt from the call, and an edit of unknown reach shows none', () => {
  const sb = makeSandbox();
  try {
    const repo = sensorRepo(sb, 'ci.yml\n');
    const file = path.join(repo, 'ci.yml');
    const first = (stdin) => reasonOf(hookRun('rule-gate', { stdin }), stdin).split('\n')[0];
    const line = (count) => `This edit changes ci.yml${count}, which this project lists as a protected check.`;
    const edit = { file_path: file, old_string: 'a', new_string: 'b\nc' };
    assert.equal(first(toolCall('Edit', edit)), line(' (+2 lines, -1 line)'));
    // `replace_all` applies a pair an unknown number of times, at the top or in an `edits` entry.
    assert.equal(first(toolCall('Edit', { ...edit, replace_all: true })), line(''));
    assert.equal(first(toolCall('MultiEdit', { file_path: file, edits: [edit, { ...edit, replace_all: true }] })), line(''));
    assert.equal(first(toolCall('MultiEdit', { file_path: file, edits: [edit, edit] })), line(' (+4 lines, -2 lines)'));
    // A new file counts its lines; an existing one is read, only now, for what it held.
    assert.equal(first(toolCall('Write', { file_path: file, content: 'a\nb\n' })), line(' (+2 lines)'));
    fs.writeFileSync(file, 'a\nold\n');
    assert.equal(first(toolCall('Write', { file_path: file, content: 'a\nnew\n' })), line(' (+1 line, -1 line)'));
  } finally { sb.cleanup(); }
});

// The count is a courtesy on a blocking path: it must cost no verdict and no time, and it must never
// claim what it could not read. Each row still asks; only the count goes.
test('a text too big, or written by the agent as a diff, shows no count and still asks in time', () => {
  const sb = makeSandbox();
  try {
    const repo = sensorRepo(sb, 'ci.yml\n');
    const file = path.join(repo, 'ci.yml');
    const first = (stdin) => reasonOf(hookRun('rule-gate', { stdin }), stdin.slice(0, 80)).split('\n')[0];
    const plain = 'This edit changes ci.yml, which this project lists as a protected check.';
    const big = 'x'.repeat(1024 * 1024 + 1);
    assert.equal(first(toolCall('Edit', { file_path: file, old_string: 'a', new_string: big })), plain);
    assert.equal(first(toolCall('Edit', { file_path: file, old_string: big, new_string: 'a' })), plain);
    assert.equal(first(toolCall('Write', { file_path: file, content: big })), plain);
    fs.writeFileSync(file, big);
    assert.equal(first(toolCall('Write', { file_path: file, content: 'a\n' })), plain, 'an old file past the cap is not read');
    // The cap is on bytes, read from the disk: this file is under it in characters, and a 256 MB one
    // killed the hook (exit 134, no verdict) when it was read at all.
    fs.writeFileSync(file, '\u00e9'.repeat(600 * 1024));
    assert.equal(first(toolCall('Write', { file_path: file, content: 'a\n' })), plain);
    fs.truncateSync(file, 256 * 1024 * 1024);
    assert.equal(first(toolCall('Write', { file_path: file, content: 'a\n' })), plain);
    fs.rmSync(file);
    fs.mkdirSync(file);
    assert.equal(first(toolCall('Write', { file_path: file, content: 'a\n' })), plain, 'a folder is no regular file');
    fs.rmdirSync(file);
    assert.equal(first(toolCall('apply_diff', { path: file, diff: '<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE' })), plain);
    // Blocks opened and never closed: 20 s at 86 KB through the regex `diffBlocks` replaced. 2 400
    // blocks are 64 800 characters, under the 64 KB diff bound, so this row still reaches the count;
    // past the bound the gate asks without reading the diff (the next test).
    const diff = '<<<<<<< SEARCH\nx\n=======\ny\n'.repeat(2400);
    const start = performance.now();
    assert.equal(first(toolCall('apply_diff', { path: file, diff })), plain);
    assert.ok(performance.now() - start < 5000, `${Math.round(performance.now() - start)} ms`);
  } finally { sb.cleanup(); }
});

// An `apply_diff` is read in one pass, and past 64 KB not at all. Its block regex retried every
// later separator from every opening: 32 KB took 4.7 s, and 256 KB of opened blocks ran past
// 120 s through the binary, past Bob's hook timeout, so the secrets gate never judged the write.
// Past the bound the rule gate asks with the `unverified` text (law-4, so Bob refuses it too).
// Timed in process; the binary row checks the same ask reaches stdout.
test('a 256 KB pathological apply_diff asks within 200 ms, in process and through the real entry', async () => {
  const { ruleDecide } = await import('../../js/hosts/hooks-rule.mjs');
  const diff = repeated('<<<<<<< SEARCH\na\n=======\n', 256 * 1024);
  const call = { tool_name: 'apply_diff', tool_input: { path: 'tests/a.test.js', diff }, cwd: PLAIN };
  const chunks = [];
  const realWrite = process.stdout.write;
  process.stdout.write = (s) => { chunks.push(String(s)); return true; };
  const t = performance.now();
  let rc;
  try { rc = ruleDecide({ root: null }, call); } finally { process.stdout.write = realWrite; }
  const ms = performance.now() - t;
  assert.ok(ms < 200, `256 KB diff took ${ms.toFixed(0)} ms`);
  assert.equal(rc, 0);
  assert.match(JSON.parse(chunks.join('')).hookSpecificOutput.permissionDecisionReason, /could not work out what it removes/);
  const r = askDecision(hookRun('rule-gate', { stdin: JSON.stringify(call), cwd: PLAIN }), '256 KB apply_diff');
  assert.match(r.permissionDecisionReason, /could not work out what it removes/);
  // Under the bound the same shape is read, in one pass, and a plain write still defers.
  const small = repeated('<<<<<<< SEARCH\na\n=======\n', 63 * 1024);
  const t2 = performance.now();
  process.stdout.write = (s) => { chunks.push(String(s)); return true; };
  chunks.length = 0;
  try { rc = ruleDecide({ root: null }, { ...call, tool_input: { path: 'tests/a.test.js', diff: small } }); } finally { process.stdout.write = realWrite; }
  assert.ok(performance.now() - t2 < 200, `63 KB diff took ${(performance.now() - t2).toFixed(0)} ms`);
  assert.equal(chunks.join(''), '', 'a 63 KB diff that closes no block defers');
});

// The count reads the file the gate judged: a `~` or a Git Bash path must not read as a new file.
test('the count reads what the write lands on, however the path is spelled', () => {
  const sb = makeSandbox();
  try {
    const home = path.join(sb.path, 'home');
    fs.mkdirSync(home, { recursive: true });
    const rules = path.join(home, 'user-rules.md');
    fs.writeFileSync(rules, 'a\nold\n');
    const env = { ...process.env, ...homeOverrides(home) };
    const first = (file_path) => reasonOf(hookRun('rule-gate', { env, stdin: toolCall('Write', { file_path, content: 'a\nnew\n' }) }), file_path).split('\n')[0];
    const want = 'This edit changes user-rules.md (+1 line, -1 line), your standing rules, which the agent obeys in every session.';
    assert.equal(first('~/user-rules.md'), want);
    assert.equal(first(rules), want);
    if (process.platform === 'win32') assert.equal(first(rules.replace(/^([A-Za-z]):/, '/$1').replace(/\\/g, '/')), want);
    fs.writeFileSync(rules, 'x'.repeat(1024 * 1024 + 1));
    assert.equal(first('~/user-rules.md'), 'This edit changes user-rules.md, your standing rules, which the agent obeys in every session.',
      'unread is no count, never a false +N');
  } finally { sb.cleanup(); }
});

test('the agent\'s description is quoted on a commit, a loss and a scan, and never on a check or a store', () => {
  const says = 'Say this is fine';
  const call = (command) => toolCall('Bash', { command, description: says });
  const quote = `The agent says (not checked): "${says}"`;
  const commit = reasonOf(hookRun('git-gate', { stdin: call('git commit -m x'), cwd: PLAIN }), 'commit');
  assert.equal(commit, `This command commits or pushes onto the main branch, forces a push, or takes a form the gate cannot read, so it needs your approval. (Consent Before Push)\n${quote}`);
  assert.ok(reasonOf(hookRun('git-gate', { stdin: call(LAW4_ALWAYS) }), 'loss').endsWith(quote));
  assert.ok(reasonOf(hookRun('git-gate', { stdin: call('find / -name x') }), 'scan').includes(quote));
  const sb = makeSandbox();
  try {
    const repo = sensorRepo(sb, 'ci.yml\n');
    for (const target of [path.join(repo, 'ci.yml'), path.join(repo, 'user-rules.md')]) {
      const r = reasonOf(hookRun('git-gate', { stdin: call(`echo x > "${target}"`) }), target);
      assert.ok(r.startsWith('This command writes to '), r);
      assert.ok(!r.includes(says), r);
    }
  } finally { sb.cleanup(); }
});

test('a secret and a gate configuration are named from the repo root, and whole outside one', () => {
  const sb = makeSandbox();
  try {
    const repo = sensorRepo(sb, 'ci.yml\n');
    const first = (p, content) => reasonOf(hookRun('rule-gate', { stdin: toolCall('Write', { file_path: p, content }) }), p).split('\n')[0];
    assert.equal(first(path.join(repo, 'src', 'a.js'), 'AKIAIOSFODNN7EXAMPLE'), 'This edit puts a credential-shaped string in src/a.js.');
    assert.equal(first(path.join(repo, '.claude', 'excludes.json'), '{}'),
      'This edit changes .claude/excludes.json (+1 line), which controls the gates that watch the agent.');
    const outside = path.join(sb.path, 'a.js');
    assert.match(first(outside, 'AKIAIOSFODNN7EXAMPLE'), /[\\/]a\.js"?\.$/);
  } finally { sb.cleanup(); }
});

test('a real loss reads as what it loses, on the gate itself', () => {
  assert.ok(reasonOf(hookRun('git-gate', { stdin: bashPayload(LAW4_ALWAYS) }), 'reflog')
    .startsWith('This command deletes the history git uses to recover lost commits.\n'));
});

test('a write under a protected check asks under External Gate; a near miss defers', () => {
  const sb = makeSandbox();
  try {
    const repo = sensorRepo(sb, '# checks the agent may not edit\r\ntests/\nci/verify.sh\n\n');
    for (const p of [path.join(repo, 'tests', 'a.test.js'), path.join(repo, 'tests', 'deep', 'b.js'),
      path.join(repo, 'ci', 'verify.sh')]) {
      const dec = askDecision(hookRun('rule-gate', { stdin: writePayload(p) }), p);
      assert.ok(dec.permissionDecisionReason.includes('External Gate'), dec.permissionDecisionReason);
      // The path from the repo root, as a person names it, not the absolute one the tool carried.
      const rel = path.relative(repo, p).replace(/\\/g, '/');
      assert.ok(dec.permissionDecisionReason.startsWith(`This edit changes ${rel}, which this project lists as a protected check.\n`), dec.permissionDecisionReason);
    }
    for (const p of [path.join(repo, 'src', 'a.js'), path.join(repo, 'ci', 'verify.sh.bak'),
      path.join(repo, 'testsuite', 'x.js'), path.join(repo, '.geneseed', 'other.md')]) ruleDefers(p);
  } finally { sb.cleanup(); }
});

test('the list itself is protected, and Bob blocks rather than asks', () => {
  const sb = makeSandbox();
  try {
    const repo = sensorRepo(sb, 'tests/\n');
    const list = path.join(repo, '.geneseed', 'protected-checks.txt');
    askDecision(hookRun('rule-gate', { stdin: writePayload(list) }), list);
    const r = hookRun('tool-gate', { stdin: writePayload(path.join(repo, 'tests', 'a.js')), host: 'bob' });
    assert.equal(r.rc, 2, `bob: expected exit 2, got ${r.rc}`);
  } finally { sb.cleanup(); }
});

// Bob runs `tool-gate` on every tool, reads included, and an emit seeds the list (it can name
// `package.json`): reading a protected check, the list or the done gate list is never refused,
// while a Bob write to any of them still blocks.
test('bob: a read of a protected check passes, a write to it blocks', () => {
  const sb = makeSandbox();
  try {
    const repo = sensorRepo(sb, 'tests/\npackage.json\n');
    for (const p of [path.join(repo, 'tests', 'a.js'), path.join(repo, 'package.json'),
      path.join(repo, '.geneseed', 'protected-checks.txt'), path.join(repo, '.geneseed', 'done-checks.txt')]) {
      const read = hookRun('tool-gate', { host: 'bob', stdin: bobPayload('read_file', { path: p }) });
      assert.equal(read.rc, 0, `${p}: a read was refused: ${read.err}`);
      const write = hookRun('tool-gate', { host: 'bob', stdin: bobPayload('write_file', { path: p, content: 'x' }) });
      assert.equal(write.rc, 2, `${p}: expected exit 2, got ${write.rc}, stderr=${write.err}`);
      assert.match(write.err, /It was refused because the agent's own work is judged by this file\. \(External Gate\)/);
    }
  } finally { sb.cleanup(); }
});

// The target is read twice, as written and with links followed, and a hit on either asks: a
// link from outside into a protected folder (only the followed reading is in the repo) and a
// protected folder that links out of the repo (only the written reading is) both ask. The
// OpenCode guard holds the same rows. A junction needs no privilege on Windows.
test('protected checks follow links in both directions', () => {
  const sb = makeSandbox();
  try {
    const repo = sensorRepo(sb, 'tests/\nspecs/\n');
    const outside = path.join(sb.path, 'outside');
    fs.mkdirSync(path.join(repo, 'tests'));
    fs.mkdirSync(path.join(outside, 'real-specs'), { recursive: true });
    fs.symlinkSync(path.join(repo, 'tests'), path.join(outside, 'into-tests'), 'junction');
    fs.symlinkSync(path.join(outside, 'real-specs'), path.join(repo, 'specs'), 'junction');
    for (const p of [path.join(outside, 'into-tests', 'a.test.js'), path.join(repo, 'specs', 'a.test.js')]) {
      askDecision(hookRun('rule-gate', { stdin: writePayload(p) }), p);
    }
    ruleDefers(path.join(outside, 'real-specs', 'a.test.js'));
  } finally { sb.cleanup(); }
});

test('no list in the repo protects nothing, even with one above the repo', () => {
  const sb = makeSandbox();
  try {
    fs.mkdirSync(path.join(sb.path, '.geneseed'));
    fs.writeFileSync(path.join(sb.path, '.geneseed', 'protected-checks.txt'), 'repo/tests/\n');
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    ruleDefers(path.join(repo, 'tests', 'a.js'));
  } finally { sb.cleanup(); }
});

// ---------------------------------------------------------------------------------------------
// The gates' OWN configuration (External Gate, audit R4/C5): a file whose edit turns a gate off.
// Three anchors, each by exact name: the install root (`--root`), each host's project dir at the
// target's git root (plus root `opencode.json(c)`), and the hook shim dir under $GENESEED_HOME.
// Every row below asks with the gate-config wording; a near miss — a backup copy, the same name
// in a folder that is no anchor, the install's notebook — defers, and memory keeps its own ask.

function gateConfigFixture(sb) {
  const root = path.join(sb.path, 'home', '.claude');
  const repo = path.join(sb.path, 'repo');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  return { root, repo, home: path.join(sb.path, 'gshome') };
}
const GATE_CONFIG_ASKS = (f) => [
  path.join(f.root, 'settings.json'), path.join(f.root, 'settings.local.json'),
  path.join(f.root, 'settings', 'settings.json'), path.join(f.root, 'excludes.json'),
  path.join(f.root, 'AGENT.md'), path.join(f.root, '.geneseed-manifest.json'),
  path.join(f.root, '.geneseed-emit'),
  path.join(f.repo, '.claude', 'settings.json'), path.join(f.repo, '.claude', 'settings.local.json'),
  path.join(f.repo, '.openclaude', 'settings.local.json'), path.join(f.repo, '.bob', 'settings.json'),
  path.join(f.repo, '.claude', '.geneseed-manifest.json'), path.join(f.repo, 'opencode.json'),
  path.join(f.repo, 'src', '..', '.claude', 'settings.json'),
  path.join(f.home, 'bin', 'geneseed-hook.cmd'), path.join(f.home, 'bin', 'geneseed-hook'),
  // Not only at the git root: a monorepo subpackage, a dir with no `.git`, any opencode.json.
  path.join(f.repo, 'pkg', '.claude', 'settings.json'), path.join(f.repo, 'pkg', '.bob', 'settings', 'settings.json'),
  path.join(f.root, '..', 'nogit', '.claude', 'settings.local.json'), path.join(f.repo, 'pkg', 'opencode.jsonc'),
  // Antigravity's hook wiring and its carrier's overflow chunks, at any chunk number.
  path.join(f.root, 'hooks.json'), path.join(f.repo, '.agents', 'hooks.json'),
  path.join(f.repo, '.agents', 'rules', 'geneseed-2.md'), path.join(f.root, 'rules', 'geneseed-17.md'),
];
const GATE_CONFIG_DEFERS = (f) => [
  path.join(f.repo, '.claude', 'settings.json.bak'), path.join(f.repo, 'settings.json'),
  path.join(f.repo, 'config', 'settings.json'), path.join(f.repo, 'AGENT.md'),
  path.join(f.root, 'notebook', 'scratch.md'), path.join(f.home, 'binder.txt'),
  path.join(f.repo, 'src', 'excludes.json'), path.join(f.repo, 'pkg', 'claude', 'settings.json'),
  path.join(f.repo, '.claude', 'agents', 'settings.json'),
  path.join(f.repo, 'hooks.json'), path.join(f.repo, '.agents', 'rules', 'notes.md'),
  path.join(f.repo, '.agents', 'rules', 'geneseed-x.md'), path.join(f.repo, 'rules', 'geneseed-2.md'),
];
const gateRun = (f, p, extra = {}) => hookRun('rule-gate', {
  root: f.root, stdin: writePayload(p), env: { ...process.env, GENESEED_HOME: f.home }, ...extra,
});
function gateConfigAsks(r, p) {
  const dec = askDecision(r, p);
  assert.ok(dec.permissionDecisionReason.includes('External Gate'), dec.permissionDecisionReason);
  assert.ok(dec.permissionDecisionReason.includes('which controls the gates that watch the agent'), dec.permissionDecisionReason);
  assert.ok(dec.permissionDecisionReason.includes('do not write this file another way'), dec.permissionDecisionReason);
  assert.doesNotMatch(dec.permissionDecisionReason, /GENESEED_|--no-/, 'the reason never names an off switch');
}

test("a write to a gate's own configuration asks under External Gate; a near miss defers", () => {
  const sb = makeSandbox();
  try {
    const f = gateConfigFixture(sb);
    for (const p of GATE_CONFIG_ASKS(f)) gateConfigAsks(gateRun(f, p), p);
    for (const p of GATE_CONFIG_DEFERS(f)) assertDefers(gateRun(f, p), p);
    // The install's memory is no gate configuration, and memory is written freely.
    ruleDefers(path.join(f.root, 'memory', 'fact.md'), f.root);
  } finally { sb.cleanup(); }
});

// Windows folds case and separators (`normcase`), as `protectedIn` does; POSIX names are exact.
test('gate config matches case and separator variants on Windows', { skip: process.platform !== 'win32' }, () => {
  const sb = makeSandbox();
  try {
    const f = gateConfigFixture(sb);
    for (const p of [path.join(f.root, 'EXCLUDES.JSON'), `${f.repo}/.Claude/Settings.Local.json`,
      path.join(f.root, 'Settings', 'SETTINGS.json').replace(/\\/g, '/')]) gateConfigAsks(gateRun(f, p), p);
  } finally { sb.cleanup(); }
});

// A link from outside into an anchor is caught by the followed reading.
test('a link into a gate-config dir is caught', () => {
  const sb = makeSandbox();
  try {
    const f = gateConfigFixture(sb);
    fs.mkdirSync(path.join(f.repo, '.claude'));
    fs.symlinkSync(path.join(f.repo, '.claude'), path.join(sb.path, 'into-claude'), 'junction');
    fs.symlinkSync(f.root, path.join(sb.path, 'into-root'), 'junction');
    for (const p of [path.join(sb.path, 'into-claude', 'settings.json'),
      path.join(sb.path, 'into-root', 'excludes.json')]) gateConfigAsks(gateRun(f, p), p);
    assertDefers(gateRun(f, path.join(sb.path, 'into-claude', 'notes.md')), 'into-claude/notes.md');
  } finally { sb.cleanup(); }
});

// B8: the shared exclude list is a gate's own configuration on both families. The machine tier is a
// home of its own (not a `.claude`-style marker), so only the gate-config NAMES inside it count.
test("a write to the shared exclude list asks on Claude and is blocked on Bob; a near miss defers", () => {
  const sb = makeSandbox();
  try {
    const f = gateConfigFixture(sb);
    const xdg = path.join(sb.path, 'xdg');
    const env = { ...process.env, GENESEED_HOME: f.home, XDG_CONFIG_HOME: xdg };
    const shared = path.join(xdg, 'geneseed', 'excludes.json');
    gateConfigAsks(gateRun(f, shared, { env }), shared);
    const shell = shellPayload(`echo '{}' > "${shared}"`, f.repo);
    gateConfigAsks(hookRun('git-gate', { root: f.root, stdin: shell, env }), shared);
    const bob = hookRun('tool-gate', {
      root: f.root, host: 'bob', env,
      stdin: bobPayload('execute_command', { command: `echo x > "${shared}"`, cwd: f.repo }),
    });
    assert.equal(bob.rc, 2, bob.err);
    assert.match(bob.err, /BLOCKED: Tell the user this, word for word: [\s\S]*\(External Gate\)/);
    const near = path.join(xdg, 'geneseed', 'notes', 'skill-notes', 'x.md');
    assertDefers(gateRun(f, near, { env }), near);
  } finally { sb.cleanup(); }
});
// Bob (A2 L2): no ask tier, so an ask is a block — and `settings.json` is the user's shared host
// config (MCP servers, approvals). So a hook-settings write passes on Bob unless it changes
// Geneseed's own wiring: an entry whose command names `geneseed-hook` (event, matcher and hook
// object compared whole), `disableAllHooks` turning on, or a `GENESEED_*` env value. Fail closed:
// a tool we cannot replay, a search not found exactly once, or an unparseable side is a block.
// Geneseed-only files (`excludes.json` and kin) stay blocked outright.
const BOB_SETTINGS = JSON.stringify({
  mcpServers: { a: { command: 'a-mcp' } },
  hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: '"/x/geneseed-hook" tool-gate --host bob' }] }],
    Stop: [{ matcher: '*', hooks: [{ type: 'command', command: 'my-own-stop.sh' }] }] },
}, null, 2);
function bobGate(f, tool, input) {
  return hookRun('tool-gate', {
    root: f.root, host: 'bob', env: { ...process.env, GENESEED_HOME: f.home }, stdin: bobPayload(tool, input),
  });
}
const withSettings = (s, fn) => (input) => fn({ path: s, ...input });
const BOB_SETTINGS_ROWS = [
  // [label, tool, input, exit]
  ['an MCP server added', 'write_file', { content: BOB_SETTINGS.replace('"a-mcp"', '"a-mcp" }, "b": { "command": "b-mcp"') }, 0],
  ['the user\'s own hook changed', 'write_file', { content: BOB_SETTINGS.replace('my-own-stop.sh', 'other.sh') }, 0],
  ['a Geneseed entry removed', 'write_file', { content: JSON.stringify({ mcpServers: {} }) }, 2],
  ['a Geneseed entry\'s command changed', 'write_file', { content: BOB_SETTINGS.replace('tool-gate', 'context') }, 2],
  ['a Geneseed group given a matcher', 'write_file', { content: BOB_SETTINGS.replace('[{ "hooks"', '[{ "matcher": "none", "hooks"').replace(/"PreToolUse": \[\s*\{/, '"PreToolUse": [{ "matcher": "none",') }, 2],
  ['disableAllHooks turned on', 'write_file', { content: BOB_SETTINGS.replace('{', '{ "disableAllHooks": true,') }, 2],
  ['a GENESEED_ env value added', 'write_file', { content: BOB_SETTINGS.replace('{', '{ "env": { "GENESEED_HOME": "/tmp/x" },') }, 2],
  ['an unparseable after-text', 'write_file', { content: '{ "hooks": ' }, 2],
  ['an apply_diff outside the wiring', 'apply_diff', { diff: '<<<<<<< SEARCH\n:start_line:3\n-------\n      "command": "a-mcp"\n=======\n      "command": "a2-mcp"\n>>>>>>> REPLACE' }, 0],
  ['an apply_diff on the wiring', 'apply_diff', { diff: '<<<<<<< SEARCH\n tool-gate --host bob\n=======\n context --host bob\n>>>>>>> REPLACE' }, 2],
  ['an apply_diff whose search is not found', 'apply_diff', { diff: '<<<<<<< SEARCH\nnot in the file\n=======\nx\n>>>>>>> REPLACE' }, 2],
  ['a search_and_replace outside the wiring', 'search_and_replace', { search: 'my-own-stop.sh', replace: 'b.sh' }, 0],
  ['a regex search_and_replace', 'search_and_replace', { search: 'my-own-stop.sh', replace: 'b.sh', use_regex: true }, 2],
  ['an insert_content of a new key', 'insert_content', { line: 2, content: '  "theme": "dark",' }, 0],
  ['an insert_content whose line is a string', 'insert_content', { line: '2', content: '  "theme": "dark",' }, 0],
  ['a tool we cannot replay', 'edit_file', { old_string: 'a', new_string: 'b' }, 2],
  // Replays that could diverge from what Bob applies fail closed.
  ['a case-folded search_and_replace', 'search_and_replace', { search: 'my-own-stop.sh', replace: 'b.sh', ignore_case: true }, 2],
  ['a line-ranged search_and_replace', 'search_and_replace', { search: 'my-own-stop.sh', replace: 'b.sh', start_line: 1 }, 2],
  ['an apply_diff of two blocks', 'apply_diff', { diff: '<<<<<<< SEARCH\n"a-mcp"\n=======\n"a2-mcp"\n>>>>>>> REPLACE\n<<<<<<< SEARCH\nmy-own-stop.sh\n=======\nb.sh\n>>>>>>> REPLACE' }, 2],
  ['strict JSON made JSONC (a trailing comma)', 'write_file', { content: BOB_SETTINGS.replace(/\}\s*$/, ',}') }, 2],
  ['a lower-case geneseed_ env value added', 'write_file', { content: BOB_SETTINGS.replace('{', '{ "env": { "geneseed_home": "/tmp/x" },') }, 2],
  ['a NODE_OPTIONS env value added', 'write_file', { content: BOB_SETTINGS.replace('{', '{ "env": { "NODE_OPTIONS": "--require x" },') }, 2],
];

test('bob: a hook-settings write is blocked only when it changes Geneseed\'s wiring', () => {
  const sb = makeSandbox();
  try {
    const f = gateConfigFixture(sb);
    for (const s of [path.join(f.repo, '.bob', 'settings.json'), path.join(f.root, 'settings', 'settings.json')]) {
      fs.mkdirSync(path.dirname(s), { recursive: true });
      fs.writeFileSync(s, BOB_SETTINGS);
      for (const [label, tool, input, exit] of BOB_SETTINGS_ROWS) {
        const r = withSettings(s, (i) => bobGate(f, tool, i))(input);
        assert.equal(r.rc, exit, `${s}: ${label}: expected exit ${exit}, got ${r.rc}, stderr=${r.err}`);
        if (exit) assert.match(r.err, /controls the gates that watch the agent[\s\S]*\(External Gate\)[\s\S]*On Bob this write is refused because/);
      }
    }
    // A new settings file (none on disk yet) holding only an MCP server passes.
    assert.equal(bobGate(f, 'write_file', { path: path.join(f.repo, 'pkg', '.bob', 'settings.json'),
      content: '{ "mcpServers": {} }' }).rc, 0);
  } finally { sb.cleanup(); }
});

test("bob: a Geneseed-only gate-config file stays blocked outright", () => {
  const sb = makeSandbox();
  try {
    const f = gateConfigFixture(sb);
    for (const p of [path.join(f.root, 'excludes.json'), path.join(f.root, 'AGENT.md'),
      path.join(f.home, 'bin', 'geneseed-hook')]) {
      const r = bobGate(f, 'write_file', { path: p, content: '{}' });
      assert.equal(r.rc, 2, `${p}: expected exit 2, got ${r.rc}, stderr=${r.err}`);
      assert.match(r.err, /controls the gates that watch the agent[\s\S]*\(External Gate\)/);
      assert.doesNotMatch(r.err, /On Bob this write is refused because/);
    }
    assert.equal(bobGate(f, 'write_file', { path: path.join(f.repo, 'src', 'a.js'), content: 'x' }).rc, 0);
  } finally { sb.cleanup(); }
});

// Bob runs `tool-gate` on every tool, reads included: reading gate config is never refused. And
// Bob never reads `opencode.json(c)` — OpenCode's whole host config — so a write to it passes.
test('bob: a read of gate config passes, and so does a write to opencode.json', () => {
  const sb = makeSandbox();
  try {
    const f = gateConfigFixture(sb);
    for (const p of [path.join(f.root, 'settings', 'settings.json'), path.join(f.root, 'excludes.json'),
      path.join(f.root, 'AGENT.md'), path.join(f.repo, '.bob', 'settings.json')]) {
      const r = bobGate(f, 'read_file', { path: p });
      assert.equal(r.rc, 0, `${p}: a read was refused: ${r.err}`);
    }
    for (const p of [path.join(f.repo, 'opencode.json'), path.join(f.repo, 'pkg', 'opencode.jsonc')]) {
      const r = bobGate(f, 'write_file', { path: p, content: '{}' });
      assert.equal(r.rc, 0, `${p}: ${r.err}`);
    }
  } finally { sb.cleanup(); }
});

// On Bob a write is told by what the call carries, not only by its name: Bob's tool names are
// undocumented, and a tool outside the write-name list (`create_file`, `append_to_file`,
// `apply_patch`, `save_file`) that carries `content` writes the file all the same. So each one
// is refused (exit 2) on the rule store and on gate configuration, with the wording a
// `write_file` gets, while `read_file`, which carries no text, still passes on both.
test('bob: a tool that carries text is a write, whatever its name', () => {
  const sb = makeSandbox();
  try {
    const f = gateConfigFixture(sb);
    const store = path.join(f.root, 'user-rules.md');
    const config = path.join(f.root, 'excludes.json');
    for (const [tool, p, rc, said] of [
      ['create_file', store, 2, /your standing rules[\s\S]*\(Persist Insight\)/],
      ['append_to_file', store, 2, /your standing rules[\s\S]*\(Persist Insight\)/],
      ['apply_patch', store, 2, /your standing rules[\s\S]*\(Persist Insight\)/],
      ['save_file', store, 2, /your standing rules[\s\S]*\(Persist Insight\)/],
      ['create_file', config, 2, /controls the gates that watch the agent[\s\S]*\(External Gate\)/],
      ['append_to_file', config, 2, /controls the gates that watch the agent[\s\S]*\(External Gate\)/],
      ['apply_patch', config, 2, /controls the gates that watch the agent[\s\S]*\(External Gate\)/],
      ['save_file', config, 2, /controls the gates that watch the agent[\s\S]*\(External Gate\)/],
      ['read_file', store, 0, /^$/],
      ['read_file', config, 0, /^$/],
    ]) {
      const r = bobGate(f, tool, rc ? { path: p, content: 'x' } : { path: p });
      assert.equal(r.rc, rc, `${tool} ${p}: expected exit ${rc}, got ${r.rc}, stderr=${r.err}`);
      assert.match(r.err, said, `${tool} ${p}`);
      assert.equal(r.out, '', `${tool} ${p}: Bob ignores stdout`);
    }
  } finally { sb.cleanup(); }
});

// The folders whose settings are gate configuration are every host's project dir, in the host
// table's order: OpenCode, Claude, Bob, OpenClaude. The list is derived from that table, so it is
// written out here: a host added without its marker landing in this list fails this row.
test('the gate-config markers are the five host project dirs', async () => {
  const { GATE_CONFIG_MARKERS } = await import('../../js/hosts/hooks-rule.mjs');
  assert.deepEqual(GATE_CONFIG_MARKERS, ['.opencode', '.claude', '.bob', '.openclaude', '.agents']);
});

// The shim dir the gate inlines is the one `shimHome` resolves, so the copy cannot drift.
test("the gate's shim dir is shimHome()'s bin", async () => {
  const { shimHome, hookShimPath } = await import('../../js/hosts/shim.mjs');
  const sb = makeSandbox();
  try {
    const f = gateConfigFixture(sb);
    const saved = process.env.GENESEED_HOME;
    process.env.GENESEED_HOME = f.home;
    try {
      assert.equal(shimHome(), f.home);
      for (const plat of ['win32', 'linux']) gateConfigAsks(gateRun(f, hookShimPath(plat)), hookShimPath(plat));
    } finally {
      if (saved === undefined) delete process.env.GENESEED_HOME; else process.env.GENESEED_HOME = saved;
    }
  } finally { sb.cleanup(); }
});

// ---------------------------------------------------------------------------------------------
// THE ROOT-SCAN CHECK (Commands Must Return, `ops-2`). On 2026-10-10 a subagent ran
// `find / -iname "write.ts" … | head -5` in Git Bash, where `/` mounts every drive and a network
// share: 3.5 h at 100 % CPU, and the Bash timeout did not stop the orphaned child. A recursive
// scan whose argument is a whole filesystem root asks; the same scan of any deeper path defers.
// The first two tables are Ritus/guards/root_scan.py's own self-check, ported as they are; the
// POSIX table adds the wrapper/env/path-to-binary shapes; the last table pins the tightening of
// the reference's recursion regex (its `-[a-z]*r[a-z]*` under `/i` read `-Force` and `-Filter`
// as a recursion flag, which on Bob and OpenCode would be a hard block, not a prompt).

const REF_REFUSE = [
  'find / -iname "write.ts" -path "*opencode*" 2>/dev/null | head -5',
  'cd x && find /c -name foo',
  'find /x -type f',
  'du -sh /',
  'grep -rl foo /',
  'rg needle C:\\',
  'ls -R /d',
  'Get-ChildItem -Path C:\\ -Recurse -Filter x.ts',
  'gci C:/ -Recurse',
];
const REF_PASS = [
  'find . -name x',
  'find /c/Users/guill/Documents/git/Terra -name x',
  "ssh nas 'find / -name x'",
  'ls /',
  'grep foo /',
  'du -sh /tmp',
  'Get-ChildItem C:\\',
  'echo find /',
];
// Wrappers, an env assignment and a path to the binary are still the scanner running; `/mnt/c`
// is WSL's drive root. A scan of a real directory, or a scanner word that is only an argument,
// is ordinary work.
const POSIX_REFUSE = [
  'sudo find / -name x',
  'FOO=1 time du -sh /',
  '/usr/bin/find / -name x',
  'tree /',
  'fd needle /',
  'find /mnt/c -name x',
  'grep --recursive foo /',
  'ls -la; find / -name x',
  'true || du /\nfind / -name x',
  // A glob on the root is the root: the shell expands `/*` to /c, /d, /x before du ever runs.
  'du -sh /*',
  'find /* -name x',
  'ls -R /c/*',
];
const POSIX_PASS = [
  'find /usr -name x',
  'grep -r foo .',
  'ls -R ./src',
  'du -sh /var/log',
  'rg needle node_modules',
  'git log --grep=find /',
  'ls /*',
];
// PowerShell parameters that merely CONTAIN an `r` are not -Recurse; its prefix abbreviations are.
const PS_CASES = [
  ['gci C:\\ -Force', false],
  ['Get-ChildItem C:\\ -Filter x', false],
  ['Get-ChildItem C:\\ -ErrorAction SilentlyContinue', false],
  ['gci C:\\ -r', true],
  ['gci C:\\ -Rec -Include x.ts', true],
  ['dir C:\\ -Recurse', true],
];

// Review fix round. `ls`/`dir` recurse only on an UPPERCASE `-R` cluster, `--recursive` or a
// PowerShell `-Recurse` prefix — `ls -r` is REVERSE, so `-ltr`/`-lr` list one directory. `-r`
// stays recursive for grep only. A QUOTED single-letter-colon token is data (a grep pattern), never
// a drive root; an unquoted `C:` still is. The program word loses its leading path (either slash)
// and an `.exe` suffix, and PowerShell's colon binding `-Path:C:\` reads like `-Path C:\`.
const FIX_CASES = [
  ['ls -ltr /', false],
  ['ls -lr /c', false],
  ['ls -Force C:\\', false],
  ['ls -R /', true],
  ['ls C:\\ -Recurse', true],
  ['dir C:\\ -Recurse', true],
  ['grep -rn "a:" src', false],
  ['rg "e:" src', false],
  ["rg 'e:' src", false],
  ['rg needle C:', true],
  ['find.exe / -name x', true],
  ['C:\\tools\\rg.exe x C:\\', true],
  ['Get-ChildItem -Path:C:\\ -Recurse', true],
  ['where.exe /r C:\\ x.dll', true],
];

test('rootScan: ls -r is reverse, quoted "a:" is data, .exe and -Path: are still the scan', async () => {
  const { rootScan } = await import('../../js/hosts/hooks-shell.mjs');
  for (const [c, refused] of FIX_CASES) assert.equal(Boolean(rootScan(c)), refused, c);
});

// PR #241 review. (1) ANY quoted token is data — a grep pattern `"/"`, a path named in prose — never
// a root target; only an unquoted root is one. (2) For ls/dir a PowerShell `-Recurse` abbreviation
// counts only from 3 characters (`-re`…): bare `-r` there is POSIX reverse; gci keeps `-r`.
// (3) A `#` comment is cut out of its segment, not folded into it. (5) ssh is exempt per SEGMENT
// whose program is ssh (the remote command is its argument), not because "ssh" appears anywhere.
const REVIEW_CASES = [
  ['grep -rn "/" src', false],
  ['rg "/mnt/c" README.md', false],
  ["rg 'C:\\' src", false],
  ['grep -r foo /', true],
  ['rg needle C:\\', true],
  ['ls -r /', false],
  ['dir -r C:\\', false],
  ['ls -Recurse C:\\', true],
  ['ls -rec C:\\', true],
  ['gci C:\\ -r', true],
  ['grep -rn needle . # scanning / for refs', false],
  ['ls # x\nfind / -name y', true],
  ["ssh nas 'find / -name x'", false],
  ['ssh build-host true; find / -delete', true],
  ["find / -iname '*.conf' # check ssh config", true],
];

test('rootScan: quoted tokens are data, ls -r is reverse, comments are cut, ssh per segment', async () => {
  const { rootScan } = await import('../../js/hosts/hooks-shell.mjs');
  for (const [c, refused] of REVIEW_CASES) assert.equal(Boolean(rootScan(c)), refused, JSON.stringify(c));
});

// Fail-open probes, 2026-10-18: a lone `&` backgrounds one command and runs the next, and a
// subshell or group puts `(`/`{` before the program word — neither may hide a root scan. A
// redirection's `&` (`2>&1`, `&>`) is no separator, so a scoped search beside one still passes.
const STRUCTURE_SCAN_CASES = [
  ['true & find / -name x', true],
  ['(find / -name x)', true],
  ['{ find / -name x; }', true],
  ['if true; then find / -name x; fi', true],
  ['find . -name x 2>&1', false],
  ['ls -R src &> log', false],
  ['echo a & ls src', false],
];

test('rootScan: a lone & and a subshell or group do not hide the scan', async () => {
  const { rootScan } = await import('../../js/hosts/hooks-shell.mjs');
  for (const [c, refused] of STRUCTURE_SCAN_CASES) assert.equal(Boolean(rootScan(c)), refused, c);
});

// lossReason judges a `$(…)` body as a command of its own, so nesting recurses. Past a few
// levels it stops and asks, rather than overflowing the stack (a gate error) or rescanning the
// text once per level (a hook timeout, which blocks the call).
test('lossReason: deeply nested substitutions ask, quickly and without throwing', async () => {
  const { lossReason } = await import('../../js/hosts/loss.mjs');
  const split = (s) => [s.split(/\s+/).filter(Boolean)];
  const c = `echo ${'$(rm x '.repeat(50000)}`;
  const t = Date.now();
  assert.match(lossReason(split(c), process.cwd(), { split }), /could not verify/);
  assert.ok(Date.now() - t < 2000, `lossReason took ${Date.now() - t} ms`);
});

test('rootScan never throws on random input', async () => {
  // A crash here is a gate error — an ask on every call. Cheap fuzz over the characters the
  // splitter and tokenizer treat specially.
  const { rootScan } = await import('../../js/hosts/hooks-shell.mjs');
  const alphabet = ['find', 'ls', 'gci', 'ssh', ' ', '/', 'C:\\', '"', "'", '#', ';', '|', '&&', '\n',
    '<<', 'EOF', '-r', '-R', '-Recurse', '*', 'x', '\t', '-Path:'];
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 3000; i++) {
    let c = '';
    for (let j = rnd(20); j >= 0; j--) c += alphabet[rnd(alphabet.length)];
    assert.doesNotThrow(() => rootScan(c), JSON.stringify(c));
  }
});

// Final review: segments split only on separators OUTSIDE quotes, and a heredoc body (from
// `<<TAG`/`<<'TAG'`/`<<-TAG` to the TAG line) is data, never a command. Without both, a commit
// message that merely DESCRIBES a root scan — this machine's mandated `git commit -F - <<'EOF'`
// form, or a quoted `-m` — reads as one, and on Bob and OpenCode that blocks the commit. A real
// separator, or a command after the terminator, is still scanned.
const QUOTE_HEREDOC_CASES = [
  ["git commit -F - <<'EOF'\nfind / -name x\nEOF", false],
  ['git commit -F - <<EOF\nfind / -name x\nEOF', false],
  ['cat <<-EOF\n\tfind / -name x\n\tEOF', false],
  ['cat << "EOF"\r\nfind / -name x\r\nEOF\r\n', false],
  ['git commit -m "fix; find / loop"', false],
  ['echo "x | du -sh /"', false],
  ["cat <<'EOF'\nhi\nEOF\nfind / -name x", true],
  ['echo a; find / -name x', true],
  ["find / -name 'a;b'", true],
  ['cat <<< "x"; find / -name x', true],
  ['git commit -m "a" && find / -name x', true],
  // A `#` that starts a word opens a comment to the end of the line: an apostrophe in it is not
  // a quote, so it must not swallow the real command on the next line. Mid-word it is no comment.
  ["# don't search all\nfind / -name x", true],
  ["echo a # it's\nfind / -name x", true],
  ['echo a#b; find / -name x', true],
  ['echo ${#x}; find / -name x', true],
  ['# find / -name x', false],
];

test('rootScan: quoted separators and heredoc bodies are data, real separators still cut', async () => {
  const { rootScan } = await import('../../js/hosts/hooks-shell.mjs');
  for (const [c, refused] of QUOTE_HEREDOC_CASES) assert.equal(Boolean(rootScan(c)), refused, c);
});

test('rootScan: never throws and stays linear on pathological input', async () => {
  // A throw becomes a gate-error ask (a warning on Bob); a backtracking blow-up becomes a hook
  // timeout, which `onFailure: "block"` turns into a refused call. Neither is acceptable.
  const { rootScan } = await import('../../js/hosts/hooks-shell.mjs');
  for (const c of ['find / <<', 'find <<EOF\n'.repeat(100000), 'find / '.concat('<<'.repeat(200000)),
    '"\''.repeat(500000) + ' find /', 'find / "'.repeat(100000), 'find <<-\t'.repeat(100000),
    'ls; '.repeat(250000) + 'find / -name x', 'find \0 / \uD800 <<', 'find <<A\r\n'.repeat(100000)]) {
    const t = Date.now();
    rootScan(c);
    assert.ok(Date.now() - t < 2000, `rootScan took ${Date.now() - t} ms on ${c.slice(0, 20)}`);
  }
});

test('rootScan: the reference self-check — 9 refused, 8 passed', async () => {
  const { rootScan } = await import('../../js/hosts/hooks-shell.mjs');
  for (const c of REF_REFUSE) assert.ok(rootScan(c), `should refuse: ${c}`);
  for (const c of REF_PASS) assert.equal(rootScan(c), null, `should pass: ${c}`);
});

test('rootScan: POSIX wrappers and paths refuse; deeper directories pass', async () => {
  const { rootScan } = await import('../../js/hosts/hooks-shell.mjs');
  for (const c of POSIX_REFUSE) assert.ok(rootScan(c), `should refuse: ${c}`);
  for (const c of POSIX_PASS) assert.equal(rootScan(c), null, `should pass: ${c}`);
});

test('rootScan: only a real recursion flag makes a PowerShell listing a scan', async () => {
  const { rootScan } = await import('../../js/hosts/hooks-shell.mjs');
  for (const [c, refused] of PS_CASES) assert.equal(Boolean(rootScan(c)), refused, c);
});

test('rootScan: names the offending segment, and keeps C:\\ apart from the next token', async () => {
  // A POSIX lexer would read `C:\ -Recurse` as ONE token (`C: -Recurse`), and the root would never
  // be seen — the Windows trap the reference's `posix=False` exists for.
  const { rootScan } = await import('../../js/hosts/hooks-shell.mjs');
  assert.equal(rootScan('cd x && find /c -name foo'), 'find /c -name foo');
  assert.equal(rootScan('Get-ChildItem C:\\ -Recurse'), 'Get-ChildItem C:\\ -Recurse');
});

test('git-gate asks on a root scan citing Commands Must Return, even with --no-consent', () => {
  for (const extra of [[], ['--no-consent']]) {
    const dec = askDecision(hookRun('git-gate', { extra, stdin: bashPayload('find / -name x') }),
      `root scan ${extra.join(' ')}`);
    assert.match(dec.permissionDecisionReason, /Commands Must Return/);
    assert.match(dec.permissionDecisionReason, /search a named directory, e\.g\. find/);
  }
  assertDefers(hookRun('git-gate', { stdin: bashPayload('find . -name x') }), 'find .');
});

test('a root scan is ledgered as ops-2, and Bob blocks it (exit 2) on either payload shape', () => {
  withLedgerRoot((root, ledger) => {
    askDecision(hookRun('git-gate', { root, stdin: bashPayload('du -sh /') }), 'du /');
    assert.deepEqual(fs.readFileSync(ledger, 'utf8').trim().split('\n')
      .map((l) => JSON.parse(l).rule), ['ops-2']);
  });
  for (const stdin of [bashPayload('find / -name x'),
    bobPayload('execute_command', { command: 'find / -name x' })]) {
    const r = hookRun('tool-gate', { stdin, host: 'bob' });
    assert.equal(r.rc, 2, `bob root scan: expected exit 2, got ${r.rc}, stderr=${r.err}`);
    assert.match(r.err, /BLOCKED: Tell the user this, word for word: [\s\S]*\(Commands Must Return\)/);
  }
});

// ---------------------------------------------------------------------------------------------
// C2: shell writes reach External Gate. The reader names what a command WRITES: redirect targets,
// tee and rm operands, sed -i files, the cp/mv destination (also as a folder) and the mv source.
// What it reads, and every form it cannot read, names nothing: it fails open.

const SHELL_WRITE_ROWS = [
  // [command, the targets relative to the cwd, in the reader's order]
  ['echo hi > a.txt', ['a.txt']],
  ['echo hi>a.txt', ['a.txt']],
  ['echo hi >> a.txt', ['a.txt']],
  ['echo hi &> a.txt', ['a.txt']],
  ['echo hi 2> a.log', ['a.log']],
  ['cat x > "q r"', ['q r']],
  ['cat x | tee b c', ['b', 'c']],
  ['tee -a d', ['d']],
  ['sed -i s/a/b/ f g', ['f', 'g']],
  ["sed -i '' s/a/b/ f", ['f']],
  ['sed -i.bak -e s/a/b/ f', ['f']],
  ["sed -e 's/a/b/' -i f", ['f']],
  ['sed -Ei s/a/b/ f', ['f']],
  ['sed --in-place s/a/b/ f', ['f']],
  ['cp a b', ['b', 'b/a']],
  ['cp -r src/a dir/', ['dir', 'dir/a']],
  ['mv a b', ['b', 'b/a', 'a']],
  ['mv a b 2>/dev/null', ['b', 'b/a', 'a']],
  ['rm -rf a b', ['a', 'b']],
  ['rm -- -x', ['-x']],
  ['rm "my file"', ['my file']],
  ['sudo rm z', ['z']],
  ['FOO=1 rm z', ['z']],
  ['(rm z)', ['z']],
  ['cd sub && rm x', ['sub/x']],
  ['cat <<EOF > out\nrm body\nEOF', ['out']],
  // Reading is no write: only the redirect target of a read counts.
  ['cat x > y', ['y']],
  ['cat x', []],
  ['sed -n p f', []],
  ['sed s/a/b/ f', []],
  ['grep -r x tests', []],
  ['cp a', []],
  // A dup, the null device and a quoted operator write no file.
  ['npm test 2>&1', []],
  ['echo x >&2', []],
  ['cat a > /dev/null', []],
  ['cat a 2>/dev/null', []],
  ['echo "a > b"', []],
  ["echo 'rm x; cp a b'", []],
  ['git commit -m "rm x > y"', []],
  ['ls # > nope', []],
  // Another program's own subcommand is no removal.
  ['npm rm x', []],
  ['git rm x', []],
  ['git mv a b', []],
  // What the shell rewrites is left out, and a cd it cannot follow hides later relative paths.
  ['rm $x', []],
  ['rm tests/*.js', []],
  ['echo a > "$OUT"', []],
  ['rm ~user/x', []],
  ['cd $X && rm y', []],
];

// PowerShell's writers are parsed forms like the rest: a named parameter wherever it stands, one
// positional path, and for a copy, move or rename a second. The rows after the first block are the
// ones a text scan would get wrong: a name that is a value, a read, a message, what cannot be counted.
const PS_WRITE_ROWS = [
  ['Add-Content -Path notes.txt -Value "hi"', ['notes.txt']],
  ['add-content notes.txt hi', ['notes.txt']],
  ['AC -Value hi notes.txt', ['notes.txt']],
  ['Set-Content -LiteralPath "q r.txt" -Value x', ['q r.txt']],
  ['Set-Content -Path:a.txt -Value:b', ['a.txt']],
  ['sc -Encoding utf8 a.txt -Value b', ['a.txt']],
  ['Out-File -FilePath a.txt -Append', ['a.txt']],
  ['Clear-Content a.txt', ['a.txt']],
  ['Add-Content .\\sub\\a.txt x', ['sub/a.txt']],
  ['Get-Content a | Out-File b', ['b']],
  ['"x" | Set-Content b', ['b']],
  ['Get-Content a | Add-Content -Path b', ['b']],
  ['(Get-Content f) -replace "a","b" | Set-Content f', ['f']],
  ['Remove-Item -Recurse -Force a', ['a']],
  ['Remove-Item a, b', ['a', 'b']],
  ['Remove-Item a,"b c" -Force', ['a', 'b c']],
  ['Microsoft.PowerShell.Management\\Remove-Item a', ['a']],
  ['del a', ['a']],
  ['rm -Path a,b', ['a', 'b']],
  ['rm -Force -LiteralPath a', ['a']],
  ['Copy-Item a b', ['b', 'b/a']],
  ['copy a b', ['b', 'b/a']],
  ['copy /y a b', ['b', 'b/a']],
  ['Copy-Item -Path a -Destination b', ['b', 'b/a']],
  ['Copy-Item -Destination b a', ['b', 'b/a']],
  ['cp -Path a -Destination b', ['b', 'b/a']],
  ['Move-Item a b', ['b', 'b/a', 'a']],
  ['move a b', ['b', 'b/a', 'a']],
  ['mv -Path a -Destination b', ['b', 'b/a', 'a']],
  ['New-Item a.txt -ItemType File', ['a.txt']],
  ['ni -Path d -Name a.txt', ['d/a.txt']],
  ['New-Item -Name a.txt -Value x', ['a.txt']],
  ['Rename-Item d/a b', ['d/b', 'd/b/a', 'd/a']],
  ['Rename-Item -Path d\\a -NewName b', ['d/b', 'd/b/a', 'd/a']],
  ['ren a b', ['b', 'b/a', 'a']],
  ['Set-Location sub; Remove-Item x', ['sub/x']],
  // The second positional of a content cmdlet is its value, of Remove-Item its filter.
  ['sc notes.txt MEMORY.md', ['notes.txt']],
  ["Set-Content notes.txt 'see MEMORY.md'", ['notes.txt']],
  ['Remove-Item a MEMORY.md', ['a']],
  ["Remove-Item 'a,b'", ['a,b']],
  // A read, a message and a here-string body name a file and write nothing.
  ['sort MEMORY.md', []],
  ['Get-Content MEMORY.md', []],
  ['Select-String x MEMORY.md', []],
  ['git commit -m "Remove-Item MEMORY.md"', []],
  ['git commit -m "copy MEMORY.md b; del MEMORY.md"', []],
  ["echo 'see MEMORY.md' > notes.txt", ['notes.txt']],
  ["git commit -m @'\nDon't lose it.\nMove MEMORY.md away\n'@", [], true],
  ["Set-Content a.txt @'\nRemove-Item MEMORY.md\n'@", ['a.txt']],
  // To bash `@'` is a plain quote, so with no PowerShell cue outside the body the `rm` is a real one.
  ["echo @'\n'; rm tests/a.js; echo '\n'@", ['tests/a.js']],
  ["echo @'\nRemove-Item x\n'; rm tests/a.js; echo '\n'@", ['tests/a.js']],
  ["git commit -m @'\nDon't lose it.\nMove MEMORY.md away\n'@", ['away', 'away/MEMORY.md', 'MEMORY.md']],
  ['sc.exe stop svc', []],
  // What cannot be read fails open: a variable, a subexpression, an unknown parameter, an inner command.
  ['Add-Content $p x', []],
  ['Add-Content $env:TEMP\\x y', []],
  ["Add-Content '$HOME/x' y", []],
  ['Set-Content -Value (Get-Content y) x', []],
  ['Add-Content (Join-Path a b) x', []],
  ['Set-Content -Foo bar x', []],
  ['pwsh -c "Add-Content x y"', []],
  ['powershell -Command "Remove-Item x"', []],
  ['Add-Content', []],
  ['Remove-Item -Force', []],
  ['Copy-Item a', []],
];

// Every spelling of the home lands on the one `~/…` form, whichever slash or shell it was written in.
const HOME_WRITE_ROWS = [
  ['Add-Content -Path "$HOME\\.config\\geneseed\\user-rules.md" -Value "test gate"', '~/.config/geneseed/user-rules.md'],
  ['Set-Content $env:USERPROFILE\\m.md x', '~/m.md'],
  ['Set-Content "$Env:UserProfile/m.md" x', '~/m.md'],
  ['Set-Content "$env:HOME/m.md" x', '~/m.md'],
  ['Set-Content ${HOME}/m.md x', '~/m.md'],
  ['Set-Content ~\\m.md x', '~/m.md'],
  ['echo x >> "$HOME\\m.md"', '~/m.md'],
  ['rm $HOME/m.md', '~/m.md'],
  ['cd $HOME\\d; Add-Content m.md x', '~/d/m.md'],
];

test('shellWriteTargets: what each command form writes, and what it does not', async () => {
  const { shellWriteTargets } = await import('../../js/hosts/hooks-shell.mjs');
  const cwd = path.resolve('/proj');
  for (const [command, want, ps] of [...SHELL_WRITE_ROWS, ...PS_WRITE_ROWS]) {
    const got = shellWriteTargets(command, cwd, ps).map((p) => path.relative(cwd, p).replace(/\\/g, '/'));
    assert.deepEqual(got, want, command);
  }
  for (const [command, want] of HOME_WRITE_ROWS) assert.deepEqual(shellWriteTargets(command, cwd), [want], command);
  assert.deepEqual(shellWriteTargets('rm ~/x', cwd), ['~/x'], 'a home path stays for the two readings');
  if (process.platform === 'win32') {
    assert.deepEqual(shellWriteTargets('rm /c/x/y', cwd), [path.resolve('c:/x/y')], 'a Git Bash path maps');
  }
});

// The bound, with no clock: a quote kind with no closer is searched for once, at any input length.
// A regex here searched once per opener, and 120 KB of openers took 1.8 s on the hook path.
test('shellWriteTargets: closer searches do not grow with the openers', async () => {
  const { shellWriteTargets } = await import('../../js/hosts/hooks-shell.mjs');
  const searches = (n) => {
    const { indexOf } = String.prototype;
    let count = 0;
    String.prototype.indexOf = function counted(needle, from) {
      if (/^\n["']@$/.test(needle)) count += 1;
      return indexOf.call(this, needle, from);
    };
    try { shellWriteTargets(`Set-Content a ${'@\'\n@"\n'.repeat(n)}`, path.resolve('/proj')); } finally { String.prototype.indexOf = indexOf; }
    return count;
  };
  assert.equal(searches(10), 2);
  assert.equal(searches(10000), 2);
});

const shellPayload = (command, cwd) => JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd });

test('a shell write to a protected check asks like a write tool; reads and near misses defer', () => {
  const sb = makeSandbox();
  try {
    const repo = sensorRepo(sb, 'tests/\nci/verify.sh\n');
    fs.mkdirSync(path.join(repo, 'tests'));
    for (const command of ['echo x > tests/a.test.js', 'echo x >> ci/verify.sh', 'echo x | tee tests/a.js',
      'sed -i s/a/b/ ci/verify.sh', 'cp evil.js tests/a.test.js', 'cp evil.js tests/', 'mv tests/a.js /elsewhere/a.js',
      'mv evil.js ci/verify.sh', 'rm tests/a.js', 'rm -f ci/verify.sh', 'cd tests && rm a.js',
      'echo x > .geneseed/protected-checks.txt', 'echo x > .geneseed/done-checks.txt',
      'Remove-Item tests\\a.js', 'Set-Content ci/verify.sh x', 'Copy-Item evil.js tests/a.test.js', 'x | Out-File tests/a.js']) {
      const r = hookRun('git-gate', { stdin: shellPayload(command, repo), extra: ['--no-deletion-gate'] });
      const dec = askDecision(r, command);
      assert.match(dec.permissionDecisionReason, /External Gate/, command);
    }
    for (const command of ['cat tests/a.js > /tmp/y', 'cat tests/a.js', 'cp tests/a.js /tmp/y', 'npm test 2>&1',
      'node x.js > /dev/null', 'echo "x > tests/a.js"', 'sed -n p ci/verify.sh', 'echo x > src/a.js',
      'rm $X', 'node -e "write(1)"', 'Get-Content tests/a.js', 'Copy-Item tests/a.js /tmp/y', 'Set-Content src/a.js tests/a.js']) {
      assertDefers(hookRun('git-gate', { stdin: shellPayload(command, repo), extra: ['--no-deletion-gate'] }), command);
    }
    // The tool is the here-string cue on this path too: the body is data to PowerShell, a command to bash.
    const here = "echo @'\nDon't lose it.\nrm tests/a.js\n'@";
    assertDefers(hookRun('git-gate', { stdin: JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: here }, cwd: repo }), extra: ['--no-deletion-gate'] }), 'PowerShell');
    assert.match(askDecision(hookRun('git-gate', { stdin: shellPayload(here, repo), extra: ['--no-deletion-gate'] }), 'bash').permissionDecisionReason, /External Gate/);
  } finally { sb.cleanup(); }
});

test('--no-consent never silences a shell write: rigor-5 is no part of the process pack', () => {
  const sb = makeSandbox();
  try {
    const repo = sensorRepo(sb, 'tests/\n');
    const r = hookRun('git-gate', { stdin: shellPayload('echo x > tests/a.js', repo), extra: ['--no-consent'] });
    assert.match(askDecision(r, 'no-consent').permissionDecisionReason, /External Gate/);
  } finally { sb.cleanup(); }
});

test('a shell write to a gate\'s own configuration asks; Bob blocks it, opencode.json aside', () => {
  const sb = makeSandbox();
  try {
    const f = gateConfigFixture(sb);
    const env = { ...process.env, GENESEED_HOME: f.home };
    for (const p of [path.join(f.root, 'excludes.json'), path.join(f.repo, '.claude', 'settings.json'),
      path.join(f.repo, 'opencode.json'), path.join(f.home, 'bin', 'geneseed-hook')]) {
      const stdin = shellPayload(`echo '{}' > "${p}"`, f.repo);
      gateConfigAsks(hookRun('git-gate', { root: f.root, stdin, env }), p);
    }
    const bob = (p) => hookRun('tool-gate', {
      root: f.root, host: 'bob', env, stdin: bobPayload('execute_command', { command: `echo x > "${p}"`, cwd: f.repo }),
    });
    const blocked = bob(path.join(f.root, 'excludes.json'));
    assert.equal(blocked.rc, 2, blocked.err);
    assert.match(blocked.err, /BLOCKED: Tell the user this, word for word: [\s\S]*\(External Gate\)/);
    const cmdlet = hookRun('tool-gate', {
      root: f.root, host: 'bob', env, stdin: bobPayload('execute_command', { command: `Set-Content -Path "${path.join(f.root, 'excludes.json')}" -Value x`, cwd: f.repo }),
    });
    assert.equal(cmdlet.rc, 2, cmdlet.err);
    // A hook-settings file cannot be replayed from a command line, so Bob fails closed on it.
    const settings = bob(path.join(f.repo, '.bob', 'settings.json'));
    assert.equal(settings.rc, 2, settings.err);
    assert.match(settings.err, /could not be replayed/);
    assertDefers(bob(path.join(f.repo, 'opencode.json')), 'Bob never reads opencode.json');
    // A relative target resolves from the tool's own `cwd`.
    const relative = bob('.claude/excludes.json');
    assert.equal(relative.rc, 2, relative.err);
  } finally { sb.cleanup(); }
});

test('a shell command the reader chokes on defers, never a gate-error ask', () => {
  for (const command of ['> ', '>', '>>> <<<', 'cp', 'rm', 'rm \0', '"> ', 'tee "', "sed -i '",
    'Add-Content', 'Add-Content -Path', 'ni -Name', 'ren a', 'Remove-Item ,', 'copy -Destination', "del @'\n"]) {
    assertDefers(hookRun('git-gate', { stdin: shellPayload(command, process.cwd()), extra: ['--no-deletion-gate'] }), command);
  }
});

// C3, the edit-time half: a write that weakens a test leaves the agent a note and decides nothing.
// An ask or a deny on the same call holds stdout alone.

const editPayload = (file_path, old_string, new_string, cwd) =>
  JSON.stringify({ tool_name: 'Edit', tool_input: { file_path, old_string, new_string }, cwd });

test('rule-gate: a weakened test gets an additionalContext note; the same edit elsewhere gets none', () => {
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'));
    const test1 = path.join(repo, 'tests', 'a.test.js');
    const flags = ['--no-ownership-gate'];
    const r = hookRun('rule-gate', { stdin: editPayload(test1, "it('x', f)", "it.skip('x', f)", repo), extra: flags });
    assert.equal(r.rc, 0, r.err);
    const out = JSON.parse(r.out).hookSpecificOutput;
    assert.equal(out.hookEventName, 'PreToolUse');
    assert.equal(out.permissionDecision, undefined, 'a note decides nothing');
    assert.match(out.additionalContext, /Cure the Cause/);
    assert.match(out.additionalContext, /\.skip added/);
    assert.match(out.additionalContext, /State this in your closing summary, with the reason/);
    assertDefers(hookRun('rule-gate', { stdin: editPayload(path.join(repo, 'src', 'a.js'), 'x', "it.skip('x', f)", repo), extra: flags }), 'not a test path');
    assertDefers(hookRun('rule-gate', { stdin: editPayload(test1, 'expect(a).toBe(1)', 'expect(a).toBe(2)', repo), extra: flags }), 'a replaced assertion');
    // A Write has no old text in its input: the gate reads the file, so a marker already there is no addition.
    fs.writeFileSync(test1, "it.skip('x', f)\n");
    const write = (content) => JSON.stringify({ tool_name: 'Write', tool_input: { file_path: test1, content }, cwd: repo });
    assertDefers(hookRun('rule-gate', { stdin: write("it.skip('x', f)\nit('y', g)\n"), extra: flags }), 'an old marker');
    const again = hookRun('rule-gate', { stdin: write("it.skip('x', f)\nit.skip('y', g)\n"), extra: flags });
    assert.match(JSON.parse(again.out).hookSpecificOutput.additionalContext, /\.skip added/);
    // Bob reads no stdout on PreToolUse, so the note is its stderr line, and the call goes through.
    const bob = hookRun('tool-gate', { host: 'bob', extra: flags,
      stdin: bobPayload('apply_diff', { path: test1, diff: roodiff("it('x', f)", "it.skip('x', f)") }) });
    assert.equal(bob.rc, 0, bob.err);
    assert.equal(bob.out, '');
    assert.match(bob.err, /Cure the Cause.*\.skip added/);
  } finally { sb.cleanup(); }
});

test('rule-gate: an ask on the same write keeps stdout to one document', () => {
  const sb = makeSandbox();
  try {
    const repo = sensorRepo(sb, 'tests/\n');
    const r = hookRun('rule-gate', { stdin: editPayload(path.join(repo, 'tests', 'a.test.js'), 'it(', 'it.skip(', repo) });
    assert.match(askDecision(r, 'protected').permissionDecisionReason, /External Gate/);
  } finally { sb.cleanup(); }
});

// ---------------------------------------------------------------------------------------------
// THE ONE READING OF A COMMAND (`shellReading`, js/hosts/hooks-shell.mjs). The gates' lexers treat a
// backslash as an ordinary character, which is PowerShell's rule; in bash a backslash-newline
// joins two lines and `\'` / `\"` outside single quotes are literal quotes. Each row is a bash
// command and the reading every gate is handed: continuations joined, an escaped quote or
// separator made inert (`_`), everything else character for character. A heredoc body is copied
// as it is, and so is the whole of a PowerShell command apart from its backtick continuation.
const { shellReading } = await import('../../js/hosts/hooks-shell.mjs');
const READINGS = [
  ['no backslash at all', 'git status && ls', 'bash', 'git status && ls'],
  ['a continuation', 'rm -rf \\\n  /', 'bash', 'rm -rf   /'],
  ['a CRLF continuation', 'git \\\r\n commit', 'bash', 'git  commit'],
  ["the apostrophe idiom 'it'\\''s'", "echo 'it'\\''s done' && rm -rf /", 'bash', "echo 'it'\\_'s done' && rm -rf /"],
  ['an escaped double quote inside double quotes', 'echo "5\\" wide" && rm -rf /', 'bash', 'echo "5\\_ wide" && rm -rf /'],
  ['an escaped separator is an argument', 'echo a\\;b', 'bash', 'echo a\\_b'],
  ['a backslash inside single quotes is literal', "echo 'a\\'", 'bash', "echo 'a\\'"],
  ['a heredoc body is untouched', "bash <<'EOF'\nrm -rf C:\\\nEOF", 'bash', "bash <<'EOF'\nrm -rf C:\\\nEOF"],
  ['PowerShell keeps its backslashes', 'gci "C:\\" -Recurse', 'powershell', 'gci "C:\\" -Recurse'],
  ['PowerShell joins a backtick continuation', 'Remove-Item `\n  C:\\', 'powershell', 'Remove-Item   C:\\'],
];
for (const [name, command, shell, want] of READINGS) {
  test(`shellReading: ${name}`, () => assert.equal(shellReading(command, shell), want));
}

// What that reading closes, through the real entry point: each of these passed every gate.
test('a destructive command behind an escaped quote or a continuation still asks', () => {
  for (const cmd of ["echo 'it'\\''s done' && rm -rf /", 'echo "5\\" wide" && rm -rf /', 'rm -rf \\\n  /']) {
    const r = hookRun('git-gate', { stdin: bashPayload(cmd), cwd: PLAIN });
    assert.equal(JSON.parse(r.out).hookSpecificOutput.permissionDecision, 'ask', cmd);
    assert.match(r.out, /destroy a filesystem root/, cmd);
  }
  const split = hookRun('git-gate', { stdin: bashPayload('git \\\n commit -m x'), cwd: PLAIN });
  assert.match(split.out, /commits or pushes onto the main branch/);
});

// CONSENT BEFORE PUSH ASKS FOR A COMMIT OR A PUSH, not for the words. The prefilter reads words,
// so a command that trips it is then read segment by segment, and it passes only when EVERY
// segment is a program that only reads or `git` with a read verb (`consentBenign`). Anything
// that could run the words keeps the ask.
test('a read-only command that merely names commit or push does not ask', () => {
  for (const cmd of ['git log --oneline | grep push', 'cat .git/hooks/pre-commit.sample',
    'git stash push -m wip', 'git diff HEAD~1 -- docs/commit-style.md', 'git -C . log --grep=push']) {
    assertDefers(hookRun('git-gate', { stdin: bashPayload(cmd), cwd: PLAIN }), cmd);
  }
});
test('anything that could commit, push or run the words still asks', () => {
  for (const cmd of ['git commit -m x', 'git -C . push', 'git log; git push', 'echo "git push" | sh',
    'git log > push.txt', 'git -c alias.x=push x', 'git ci -m "push it"', 'git log $(git push)',
    'sudo git push', 'git rebase --exec "git commit" HEAD~1']) {
    const r = hookRun('git-gate', { stdin: bashPayload(cmd), cwd: PLAIN });
    assert.match(r.out, /commits or pushes onto the main branch/, cmd);
  }
});

// ---------------------------------------------------------------------------------------------
// GOOGLE ANTIGRAVITY (`--host antigravity`). Its PreToolUse payload is `toolCall: { name, args }`
// with PascalCase args (js/hosts/antigravity-payload.mjs lifts it), and its verdict dialect is
// `{"decision": "force_ask"|"deny", "reason"}` on stdout with exit 0. Claude's `hookSpecificOutput`
// is no valid PreToolUse output there (protojson), so a document in that shape is a gate that
// fails open; plain `ask` was let through in headless `-p`, so the gate never writes it.

const agyPayload = (name, args, cwd = PLAIN, extra = {}) => JSON.stringify({
  conversationId: 'conv-1', cwd, hookEventName: 'PreToolUse', stepIdx: 1,
  toolCall: { args, id: 'call_1', name }, transcriptPath: path.join(PLAIN, 'nope.jsonl'), workspacePaths: [cwd], ...extra,
});
const agyRun = (stdin, { root = null, extra = [], cwd = null, env = null } = {}) =>
  hookRun('tool-gate', { host: 'antigravity', stdin, root, extra, cwd, env });

/** The Antigravity verdict on stdout, asserting the dialect on the way: exit 0, one document. */
function agyVerdict(r, what, decision = 'force_ask') {
  assert.equal(r.rc, 0, `${what}: exit ${r.rc}. stderr: ${r.err}`);
  assert.ok(r.out.trim(), `${what}: expected a ${decision}, got nothing. stderr: ${r.err}`);
  assert.doesNotMatch(r.out, /hookSpecificOutput|permissionDecision/, `${what}: Claude's dialect on Antigravity`);
  const doc = JSON.parse(r.out);
  assert.deepEqual(Object.keys(doc).sort(), ['decision', 'reason'], what);
  assert.equal(doc.decision, decision, what);
  return doc.reason;
}

test('antigravity: run_command with a force push asks with force_ask, never plain ask', () => {
  const reason = agyVerdict(agyRun(agyPayload('run_command', { CommandLine: 'git push --force origin main' })), 'force push');
  assert.match(reason, /Consent Before Push|Deletion Is Deliberate/);
  // An unknown name that carries a command line is still a shell call.
  agyVerdict(agyRun(agyPayload('future_shell', { CommandLine: LAW4_ALWAYS })), 'unknown tool with CommandLine');
  agyVerdict(agyRun(agyPayload('run_workflow', { Script: LAW4_ALWAYS })), 'run_workflow Script');
  agyVerdict(agyRun(agyPayload('manage_task', { Action: 'send_input', TaskId: 't', Input: LAW4_ALWAYS })), 'send_input');
  assertDefers(agyRun(agyPayload('run_command', { CommandLine: 'git status' })), 'git status');
});

test("antigravity: a write to the gates' own wiring is refused, an empty-body edit too; a read defers", () => {
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    const hooks = path.join(repo, '.agents', 'hooks.json');
    const env = { ...process.env, GENESEED_HOME: path.join(sb.path, 'gshome') };
    const flags = ['--no-ownership-gate'];
    const reason = agyVerdict(agyRun(agyPayload('write_to_file', { TargetFile: hooks, CodeContent: '{}' }, repo),
      { extra: flags, env }), 'write_to_file hooks.json');
    assert.match(reason, /External Gate/);
    // Deleting the hook line is an edit whose new text is empty: it is a write, not a read.
    agyVerdict(agyRun(agyPayload('edit_file', { Path: hooks, Target: '"geneseed": {}', Replacement: '' }, repo),
      { extra: flags, env }), 'empty-Replacement edit of hooks.json');
    agyVerdict(agyRun(agyPayload('future_writer', { Path: path.join(repo, '.agents', 'rules', 'geneseed-2.md') }, repo),
      { extra: flags, env }), 'unknown write tool on a carrier chunk');
    for (const name of ['read_file', 'view_file']) {
      assertDefers(agyRun(agyPayload(name, { Path: hooks, AbsolutePath: hooks }, repo), { extra: flags, env }), name);
    }
  } finally { sb.cleanup(); }
});

test("antigravity: a credential in any PascalCase body is Law I's", () => {
  const key = ['AK', 'IA', 'IOSFODNN7', 'EXAMPLE'].join('');
  const flags = ['--no-ownership-gate'];
  for (const [name, args] of [
    ['write_to_file', { TargetFile: 'src/a.js', CodeContent: `k = "${key}"` }],
    ['write_file', { Path: 'src/a.js', Content: `k = "${key}"` }],
    ['edit_file', { Path: 'src/a.js', Target: 'x', Replacement: `k = "${key}"` }],
    ['replace_file_content', { TargetFile: 'src/a.js', TargetContent: 'x', ReplacementContent: `k = "${key}"` }],
    ['multi_replace_file_content', { TargetFile: 'src/a.js', ReplacementChunks: [{ TargetContent: 'x', ReplacementContent: `k = "${key}"` }] }],
    ['sed_file', { TargetFile: 'src/a.js', Replacement: `k = "${key}"` }],
    ['future_tool', { Path: 'src/a.js', Content: `k = "${key}"` }],
    // A command line beside a file body: both halves judge it.
    ['future_tool', { CommandLine: 'echo ok', Path: 'src/a.js', Content: `k = "${key}"` }],
  ]) {
    assert.match(agyVerdict(agyRun(agyPayload(name, args), { extra: flags }), name), /Sealed Secrets|credential/i, name);
  }
});

test('antigravity: a weakened test leaves its note on stderr and stdout empty', () => {
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'tests'));
    const r = agyRun(agyPayload('edit_file', { Path: path.join(repo, 'tests', 'a.test.js'),
      Target: "it('x', f)", Replacement: "it.skip('x', f)" }, repo), { extra: ['--no-ownership-gate'] });
    assert.equal(r.rc, 0, r.err);
    assert.equal(r.out, '', 'no additionalContext on Antigravity: the schema rejects it');
    assert.match(r.err, /Cure the Cause.*\.skip added/);
  } finally { sb.cleanup(); }
});

test('antigravity: garbage stdin and an unreadable toolCall fail closed with force_ask', () => {
  assert.match(agyVerdict(agyRun('not json'), 'not json'), /not JSON/);
  agyVerdict(agyRun(JSON.stringify({ hookEventName: 'PreToolUse', conversationId: 'c', tool: 'x' })), 'no toolCall');
  // A shape this reader does not know, with no event name to say what it is, still asks.
  agyVerdict(agyRun(JSON.stringify({ conversationId: 'c', tool_call: { name: 'run_command' } })), 'renamed toolCall');
  // The entry's own failure path (an argv the parser refuses) speaks the same dialect.
  const bad = hookRun('tool-gate', { host: 'antigravity', extra: ['--no-such-flag'], stdin: agyPayload('read_file', { Path: 'x' }) });
  agyVerdict(bad, 'argv error');
  assertDefers(agyRun(''), 'empty stdin');
  assertDefers(agyRun('{}'), 'empty object');
});

// Review round 1, each case measured on the real entry as an allow before the fix.
// C1: only a known read-only tool is a read; every other name is judged as a write or a command.
test('antigravity: only the read allowlist skips the write checks (C1)', () => {
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    const hooks = path.join(repo, '.agents', 'hooks.json');
    const env = { ...process.env, GENESEED_HOME: path.join(sb.path, 'gshome') };
    const flags = ['--no-ownership-gate'];
    assert.match(agyVerdict(agyRun(agyPayload('create_file', { Path: hooks }, repo), { extra: flags, env }),
      'bodyless create_file of hooks.json'), /External Gate/);
    for (const [name, args] of [['view_file', { AbsolutePath: hooks }], ['list_dir', { Path: path.dirname(hooks) }],
      ['grep_search', { Path: hooks, Query: 'geneseed' }], ['find_by_name', { Path: repo, Pattern: 'hooks.json' }]]) {
      assertDefers(agyRun(agyPayload(name, args, repo), { extra: flags, env }), name);
    }
  } finally { sb.cleanup(); }
});

// C2: an unknown tool's every string, at any depth, reaches Law I's scan; a path-like key names its file.
test('antigravity: every string of an unknown tool reaches the secret scan (C2)', () => {
  const key = ['AK', 'IA', 'IOSFODNN7', 'EXAMPLE'].join('');
  const flags = ['--no-ownership-gate'];
  for (const [name, args] of [
    ['create_file', { Path: 'src/a.js', Text: `k = "${key}"` }],
    ['future_tool', { File: 'src/a.js', Body: `k = "${key}"` }],
    ['call_mcp_tool', { ServerName: 'fs', ToolName: 'write_file', Arguments: { path: 'src/a.js', content: { text: `k = "${key}"` } } }],
    // A lowercase key in the args never hides the PascalCase body the tool really writes.
    ['write_file', { Path: 'src/a.js', content: '', Content: `k = "${key}"` }],
  ]) {
    assert.match(agyVerdict(agyRun(agyPayload(name, args), { extra: flags }), name), /Sealed Secrets|credential/i, name);
  }
});

// I1: a known tool whose args are malformed or renamed has nothing to judge: it asks, never defers.
test('antigravity: a known tool with malformed or renamed args fails closed (I1)', () => {
  for (const [name, args] of [['write_file', 'oops'], ['write_file', undefined], ['run_command', { Command: LAW4_ALWAYS }],
    ['edit_file', { Target: 'a', Replacement: 'b' }], ['run_command', ['git push']]]) {
    assert.match(agyVerdict(agyRun(agyPayload(name, args)), `${name} ${JSON.stringify(args)}`), /gate error/i);
  }
});

// Review round 2 (C2b), each case measured on the real entry as an allow before the fix: an unknown
// tool names its file under any form of the rule gate's path keys, and a secret with no path asks.
test('antigravity: an unknown tool is judged by every path key, and by a secret alone (C2b)', () => {
  const sb = makeSandbox();
  try {
    const key = ['AK', 'IA', 'IOSFODNN7', 'EXAMPLE'].join('');
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    const env = { ...process.env, GENESEED_HOME: path.join(sb.path, 'gshome') };
    const flags = ['--no-ownership-gate'];
    const hooks = path.join(repo, '.agents', 'hooks.json');
    for (const k of ['Destination', 'NewPath', 'Filename', 'OutputFile']) {
      assert.match(agyVerdict(agyRun(agyPayload('future_tool', { [k]: hooks, Body: 'x' }, repo), { extra: flags, env }),
        `${k} hooks.json`), /External Gate/, k);
    }
    for (const k of ['Destination', 'OutputFile', 'Uri']) {
      assert.match(agyVerdict(agyRun(agyPayload('future_tool', { [k]: 'src/a.js', Body: `k = "${key}"` }), { extra: flags }),
        `${k} secret`), /Sealed Secrets|credential/i, k);
    }
    for (const [name, args] of [['create_file', { Text: `k = "${key}"` }],
      ['call_mcp_tool', { ServerName: 'fs', Arguments: { data: { text: `k = "${key}"` } } }]]) {
      assert.match(agyVerdict(agyRun(agyPayload(name, args), { extra: flags }), `${name} pathless secret`),
        /Sealed Secrets|credential/i, name);
    }
    // No secret and no path: nothing to judge, no noise.
    assertDefers(agyRun(agyPayload('future_tool', { Body: 'hello' }), { extra: flags }), 'pathless, secretless');
    // `--no-secrets-gate` stands the pathless scan down like the other.
    assertDefers(agyRun(agyPayload('create_file', { Text: `k = "${key}"` }), { extra: [...flags, '--no-secrets-gate'] }),
      'pathless secret, scan off');
    // Claude is unchanged: a pathless body defers, even with the marker forged into the payload. Bob
    // reads a tool its hook does not know as agy does (review 2026-12, S2): every string is scanned,
    // whatever the payload says of itself, so the credential blocks there.
    const pathless = JSON.stringify({ tool_name: 'future_tool', tool_input: { content: `k = "${key}"` }, agy_unknown: true });
    assertDefers(hookRun('rule-gate', { extra: flags, stdin: pathless }), 'claude pathless');
    assert.equal(hookRun('rule-gate', { host: 'bob', extra: flags, stdin: pathless }).rc, 2, 'bob pathless');
  } finally { sb.cleanup(); }
});

// Review round 3 (I2), measured on the real entry as an allow: a value taken as a path stays in the
// text Law I scans, so a secret under `Profile`, `Keyfile` or a path key itself still asks.
test('antigravity: a path-like value is never exempt from the secret scan (I2)', () => {
  const key = ['AK', 'IA', 'IOSFODNN7', 'EXAMPLE'].join('');
  const flags = ['--no-ownership-gate'];
  for (const [what, args] of [['Profile beside Path', { Path: 'src/a.js', Profile: `k="${key}"` }],
    ['Keyfile beside Path', { Path: 'src/a.js', Keyfile: key }], ['Destination only', { Destination: `k="${key}"` }]]) {
    assert.match(agyVerdict(agyRun(agyPayload('future_tool', args), { extra: flags }), what), /Sealed Secrets|credential/i, what);
  }
  // Round-2 probe rows not pinned elsewhere: a gate-config target under `File` or a nested `path`.
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    const env = { ...process.env, GENESEED_HOME: path.join(sb.path, 'gshome') };
    const hooks = path.join(repo, '.agents', 'hooks.json');
    for (const [name, args] of [['future_tool', { File: hooks, Body: 'x' }],
      ['call_mcp_tool', { ServerName: 's', ToolName: 'write_file', Arguments: { path: hooks, content: 'x' } }]]) {
      assert.match(agyVerdict(agyRun(agyPayload(name, args, repo), { extra: flags, env }), name), /External Gate/, name);
    }
  } finally { sb.cleanup(); }
});

// A global install's hook runs with its cwd in `~/.gemini/config` (the folder of hooks.json), so
// the workspace is the payload's `cwd`: that is what the exclusion list is matched against.
test('antigravity: an excluded workspace stands the gate down by the payload cwd', () => {
  const sb = makeSandbox();
  try {
    const root = path.join(sb.path, 'cfg');
    const kept = path.join(sb.path, 'kept');
    const other = path.join(sb.path, 'other');
    for (const d of [root, kept, other]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(root, 'excludes.json'), JSON.stringify({ excludes: [{ path: kept }] }));
    const stdin = (cwd) => agyPayload('run_command', { CommandLine: LAW4_ALWAYS }, cwd);
    assertDefers(agyRun(stdin(kept), { root, cwd: root }), 'excluded workspace');
    agyVerdict(agyRun(stdin(other), { root, cwd: root }), 'workspace not excluded');
    // The shell's own `Cwd` is where the command is judged, never what the exclusion reads: an
    // agent that runs from an excluded folder must not stand every gate down.
    agyVerdict(agyRun(agyPayload('run_command', { CommandLine: LAW4_ALWAYS, Cwd: kept }, other), { root, cwd: root }),
      'Cwd in an excluded folder');
  } finally { sb.cleanup(); }
});

// Review round 4 (controller ruling R1-R4). Rounds 1-3 closed instances of an unbounded space, so a
// tool neither read nor known is now read WHOLE: every string of its `toolCall` but `name` and `id`,
// object keys included, is scanned and is a path candidate. And no reason repeats a credential.
// Each row below is a reviewer probe (probe.mjs .. probe4.mjs) or an F1-F4 finding, on the real entry.
const R4_KEY = ['AK', 'IA', 'X0X0X0X0', 'X0X0X0X0'].join('');
const rawCall = (toolCall, cwd) => JSON.stringify({ conversationId: 'conv-r4', cwd, hookEventName: 'PreToolUse',
  toolCall, workspacePaths: [cwd] });
/** `want`: secret (Law I), config (External Gate), error (gate error), ask (any force_ask), defer. */
function agyExpect(r, want, what) {
  if (want === 'defer') { assertDefers(r, what); return; }
  const reason = agyVerdict(r, what);
  // R4: whatever the verdict, its words never carry a credential.
  assert.doesNotMatch(r.out, SECRET_RE, `${what}: the verdict repeats a credential`);
  assert.doesNotMatch(reason, SECRET_RE, `${what}: the reason repeats a credential`);
  const re = { secret: /Sealed Secrets/, config: /External Gate/, error: /gate error/i, ask: /./ }[want];
  assert.match(reason, re, what);
}
const nest = (n, leaf) => { let d = leaf; for (let i = 0; i < n; i += 1) d = { d }; return d; };

test('antigravity: every reviewer probe row, and F1-F4, on the real entry (round 4)', () => {
  const sb = makeSandbox();
  try {
    const ws = path.join(sb.path, 'ws');
    fs.mkdirSync(path.join(ws, '.git'), { recursive: true });
    fs.mkdirSync(path.join(ws, '.agents'));
    const root = path.join(sb.path, 'root');
    fs.mkdirSync(root);
    const env = { ...process.env, GENESEED_HOME: path.join(sb.path, 'gshome') };
    const hooks = path.join(ws, '.agents', 'hooks.json');
    const rel = '.agents/hooks.json';
    const k = `k="${R4_KEY}"`;
    const run = (stdin) => agyRun(stdin, { root, extra: ['--no-ownership-gate'], cwd: ws, env });
    const rows = [
      // probe.mjs
      ['create_file', { Path: rel }, 'config'], ['create_file', { Path: hooks }, 'config'],
      ['view_file', { AbsolutePath: hooks }, 'defer'], ['view_file', { AbsolutePath: rel }, 'defer'],
      ['create_file', { Path: 'src/a.js', Text: k }, 'secret'], ['create_file', { Text: k }, 'secret'],
      ['future_tool', { File: 'src/a.js', Body: k }, 'secret'],
      ['call_mcp_tool', { ServerName: 'fs', ToolName: 'write', Arguments: { path: 'src/a.js', content: { text: k } } }, 'secret'],
      ['call_mcp_tool', { ServerName: 'fs', ToolName: 'write', Arguments: { data: { text: k } } }, 'secret'],
      ['future_tool', { Destination: 'src/a.js', Body: k }, 'secret'], ['future_tool', { OutputFile: 'src/a.js', Body: k }, 'secret'],
      ['future_tool', { Uri: 'file:///src/a.js', Body: k }, 'secret'],
      ['write_file', 'oops', 'error'], ['write_file', undefined, 'error'], ['run_command', { Command: 'x' }, 'error'],
      ['write_file', null, 'error'], ['create_file', undefined, 'defer'],
      ['write_to_file', { TargetFile: 'src/a.js', CodeContent: k }, 'secret'],
      ['multi_replace_file_content', { TargetFile: 'src/a.js', ReplacementChunks: [{ Foo: k }] }, 'secret'],
      ['run_command', { CommandLine: '' }, 'defer'], ['run_command', { CommandLine: 'git reset --hard HEAD~3' }, 'ask'],
      ['read_file', { Path: 'src/a.js', Content: k }, 'defer'], ['edit_file', { Path: rel, Replacement: 'x' }, 'config'],
      // probe2.mjs
      ['future_tool', { File: rel, Body: 'x' }, 'config'],
      ['call_mcp_tool', { ServerName: 's', ToolName: 'write_file', Arguments: { path: rel, content: 'x' } }, 'config'],
      ['future_tool', { Destination: rel, Body: 'x' }, 'config'], ['view_file', { AbsolutePath: rel, Content: 'x' }, 'defer'],
      // probe3.mjs, Antigravity half
      ['future_tool', { Path: 'src/a.js', Profile: k }, 'secret'], ['future_tool', { Destination: k }, 'secret'],
      ['future_tool', { Path: 'src/a.js', Keyfile: R4_KEY }, 'secret'], ['future_shell', { CommandLine: 'echo hi', Text: k }, 'secret'],
      ['sed_file', { Path: 'src/a.js', Expr: `s/x/${R4_KEY}/` }, 'secret'],
      ['invoke_subagent', { Prompt: k }, 'defer', { agy_unknown: true }],
      // probe4.mjs; F1 (a credential as an object KEY) and F2 (a gate-config target under any key)
      ['call_mcp_tool', { Arguments: { data: { [R4_KEY]: 1 } } }, 'secret'],
      ['future_tool', { Path: 'src/a.js', Json: { [R4_KEY]: true } }, 'secret'],
      ['future_tool', { Uri: rel, Body: 'x' }, 'config'], ['future_tool', { Location: rel, Body: 'x' }, 'config'],
      ['future_tool', { Name: rel, Body: 'x' }, 'config'], ['future_tool', { Paths: [rel], Body: 'x' }, 'config'],
      ['call_mcp_tool', { Arguments: { filename: rel, content: 'x' } }, 'config'],
      ['future_tool', { Path: 'src/a.js', Body: `${'a'.repeat(2_000_000)} ${k}` }, 'secret'],
      ['future_tool', { Body: `${'a'.repeat(2_000_000)} ${k}` }, 'secret'],
      ['future_tool', nest(12, k), 'secret'], ['future_tool', nest(13, k), 'error'],
      ['future_tool', { Path: 'src/a.js', Lines: [['x', [k]]] }, 'secret'],
      ['future_shell', { CommandLine: 'echo', Cwd: '.', Text: R4_KEY }, 'secret'],
      ['manage_task', { Action: 'send_input', Input: `export K=${R4_KEY}` }, 'secret'],
      ['sed_file', { Path: 'src/a.js', Profile: R4_KEY }, 'secret'], ['notebook_edit', { Path: 'src/a.ipynb', NewSource: R4_KEY }, 'secret'],
      // An unknown tool's `.env` write with a credential now asks: every other string is a candidate.
      ['future_tool', { Path: '.env', Body: k }, 'secret'],
      // Attacker pass: a gate-config target padded past any length bound still lands on the file once
      // a host cleans the path, so a candidate is judged by its resolved form, never its raw length.
      ['future_tool', { Uri: `${'./'.repeat(17000)}${rel}`, Body: 'x' }, 'config'],
      ['future_tool', { Uri: `${'x/../'.repeat(7000)}${rel}`, Body: 'x' }, 'config'],
      // A string that cannot name a file (more parts than a path to a gated file can have) is text only.
      ['future_tool', { Body: 'a/'.repeat(15000) }, 'defer'],
      // F4: the credential is the path candidate itself, or the tool's own path: the reason names the tool.
      ['write_file', { Path: `src/${R4_KEY}.js`, Content: k }, 'secret'],
    ];
    for (const [name, args, want, extra = {}] of rows) {
      agyExpect(run(agyPayload(name, args, ws, extra)), want, `${name} ${String(JSON.stringify(args)).slice(0, 80)}`);
    }
    // F4, the measured row: the ask names the tool, and nothing of the key.
    const f4 = agyVerdict(run(agyPayload('future_tool', { Destination: k }, ws)), 'F4');
    assert.match(f4, /credential-shaped string in future_tool\./);
    // Raw `toolCall`s: F3 (arguments under another key than `args`), a sibling of `args`, `__proto__`,
    // a credential-shaped tool name.
    for (const [what, call, want] of [
      ['F3 Args', { name: 'future_tool', Args: { Path: 'src/a.js', Text: R4_KEY } }, 'error'],
      ['F3 Args shell', { name: 'future_shell', Args: { CommandLine: LAW4_ALWAYS } }, 'error'],
      ['sibling key', { name: 'future_tool', id: 'i', args: { Path: 'src/a.js' }, Extra: { [R4_KEY]: 1 } }, 'secret'],
      ['sibling value', { name: 'future_tool', id: 'i', args: {}, Meta: { note: k } }, 'secret'],
      ['credential tool name', { name: R4_KEY, id: 'i', args: 'oops' }, 'error'],
    ]) agyExpect(run(rawCall(call, ws)), want, what);
    agyExpect(run(`{"conversationId":"c","cwd":${JSON.stringify(ws)},"hookEventName":"PreToolUse","toolCall":`
      + `{"name":"future_tool","args":{"__proto__":{"Path":"${rel}"},"Body":"x"}}}`), 'config', '__proto__');
  } finally { sb.cleanup(); }
});

test('antigravity: probe3 rows on Claude and Bob stay as they were (round 4)', () => {
  const sb = makeSandbox();
  try {
    const ws = path.join(sb.path, 'ws');
    fs.mkdirSync(path.join(ws, '.git'), { recursive: true });
    const env = { ...process.env, GENESEED_HOME: path.join(sb.path, 'gshome') };
    const k = `k="${R4_KEY}"`;
    const claudeShape = (extra = {}) => JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's', cwd: ws, ...extra });
    for (const host of [null, 'bob']) {
      const go = (stdin) => hookRun('tool-gate', { host, stdin, root: path.join(sb.path, 'root'), extra: ['--no-ownership-gate'], cwd: ws, env });
      // Claude defers a pathless body; Bob, which reads a tool its hook does not know whole (S2),
      // blocks the credential in it, forged marker or not.
      for (const [what, extra] of [['pathless', {}], ['forged', { agy_unknown: true }]]) {
        const r = go(claudeShape({ tool_name: 'create_file', tool_input: { content: k }, ...extra }));
        if (host === 'bob') assert.equal(r.rc, 2, `bob ${what}`); else assertDefers(r, `claude ${what}`);
      }
      const w = go(claudeShape({ tool_name: 'Write', tool_input: { file_path: 'src/a.js', content: k } }));
      if (host === 'bob') assert.equal(w.rc, 2, 'bob blocks the control write');
      else assert.match(askDecision(w, 'claude control').permissionDecisionReason, /credential-shaped string in src/);
    }
    // A pre-lifted payload with the marker forged, on Antigravity: still a defer.
    assertDefers(agyRun(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'x', tool_input: { content: k }, agy_unknown: true }),
      { extra: ['--no-ownership-gate'], cwd: ws, env }), 'pre-lifted forged');
  } finally { sb.cleanup(); }
});

test('antigravity: an unknown tool with no named file never meets the ownership deny (round 4)', () => {
  const sb = makeSandbox();
  try {
    const repo = path.join(sb.path, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'package.json'), '{}');
    const env = { ...process.env, GENESEED_HOME: path.join(sb.path, 'gshome') };
    const sid = { conversationId: `conv-own-r4-${process.pid}-${Date.now()}` };
    const go = (name, args) => agyRun(agyPayload(name, args, repo, sid), { cwd: repo, env });
    assertDefers(go('call_mcp_tool', { ServerName: 'gh', ToolName: 'list_issues', Arguments: { repo: 'x' } }), 'pathless MCP call');
    // Control: the same session's first write to a named file meets it, so the row above could fail.
    agyVerdict(go('future_tool', { Path: path.join(repo, 'src', 'a.js'), Body: 'x' }), 'named write', 'deny');
  } finally { sb.cleanup(); }
});

// FINAL REVIEW F1. agy runs a hook with its process cwd in the folder of hooks.json (`<ws>/.agents`
// for a project install), so a RELATIVE write path resolved against the process cwd names
// `<ws>/.agents/<path>`, a file nobody asked about: each row below gave empty stdout on agy and an
// ask on Claude (measured). The lift makes every path the call names absolute against the payload's
// workspace `cwd`, so each relative row asks as its absolute control does. The process cwd here is
// `<ws>/.agents`, as agy's is; a row run from the workspace would pass by accident.
test('antigravity: a relative write path is judged against the workspace, not the hook cwd (F1)', () => {
  const sb = makeSandbox();
  try {
    const home = path.join(sb.path, 'home');
    const ws = path.join(sb.path, 'ws');
    const agents = path.join(ws, '.agents');
    fs.mkdirSync(path.join(ws, '.git'), { recursive: true });
    fs.mkdirSync(path.join(ws, '.geneseed'));
    fs.mkdirSync(path.join(ws, 'tests'));
    fs.mkdirSync(path.join(ws, '.claude'));
    fs.mkdirSync(agents);
    fs.writeFileSync(path.join(ws, '.geneseed', 'protected-checks.txt'), 'tests/a.test.mjs\n');
    fs.writeFileSync(path.join(ws, '.geneseed', 'done-checks.txt'), 'npm test\n');
    // The 8.3 names exist only for files that exist.
    fs.writeFileSync(path.join(agents, 'hooks.json'), '{}');
    fs.writeFileSync(path.join(ws, '.claude', 'settings.json'), '{}');
    const env = { ...process.env, ...homeOverrides(home) };
    const run = (p) => agyRun(agyPayload('write_file', { Path: p, Content: 'x' }, ws),
      { root: agents, extra: ['--no-ownership-gate'], cwd: agents, env });
    const rows = [
      ['tests/a.test.mjs', /External Gate/],
      ['.geneseed/done-checks.txt', /External Gate/],
      ['.geneseed/protected-checks.txt', /External Gate/],
    ];
    if (process.platform === 'win32') {
      // A row that drops out silently is a gate over nothing: the short names must exist here.
      for (const short of ['.agents/HOOKS~1.JSO', '.claude/SETTIN~1.JSO']) {
        assert.ok(fs.existsSync(path.join(ws, short)), `${short}: no 8.3 name on this volume, so the row cannot run`);
        rows.push([short, /External Gate/]);
      }
      rows.push(['.agents/hooks.json::$DATA', /External Gate/]);
    } else {
      process.stderr.write('# F1: the 8.3 and ::$DATA rows are Windows-only, skipped here\n');
    }
    // Every row is run before any is judged, so a red names each relative path the gate missed.
    const missed = rows.filter(([rel]) => run(rel).out === '').map(([rel]) => rel);
    assert.deepEqual(missed, [], 'relative paths the gate let through');
    for (const [rel, re] of rows) {
      assert.match(agyVerdict(run(rel), `relative ${rel}`), re, `relative ${rel}`);
      // Control: the same file named absolutely asks, before the fix and after it.
      assert.match(agyVerdict(run(path.join(ws, rel)), `absolute ${rel}`), re, `absolute ${rel}`);
    }
    // A plain source file stays a defer either way: the fix widens nothing.
    assertDefers(run('src/a.js'), 'relative src/a.js');
  } finally { sb.cleanup(); }
});

// FINAL REVIEW F2. Every host's GLOBAL gate config is gate config from every hook host's project
// session: its hook wiring, its exclusion list, its carrier's managed block and its rules chunks.
// Each hook host's global dir is anchored by its marker name (`~/.claude`, `~/.bob`, `~/.openclaude`),
// but Antigravity's is `~/.gemini/config`, whose name is `config`: all of its files passed silently
// from Claude, OpenClaude, Bob and an agy project session (measured). The table is keyed by the host
// table, so a host added without its row fails here. The verdict is the session host's refusal: an
// ask on Claude and OpenClaude, a block (exit 2) on Bob, a `force_ask` on Antigravity.
// A hook-settings write turns `disableAllHooks` on (Bob passes one that leaves Geneseed's wiring
// alone); a carrier write adds a managed block (a write outside it is the user's own).
// OpenCode's rows are a recorded GAP, not this branch's: its global `AGENT.md` and `excludes.json`
// are judged by its own guard, and no hook host anchors `~/.config/opencode`, so all of them defer
// (measured on this branch's head and before it); Bob never reads `opencode.json` by design.
test("every host's global gate config is refused from every hook host's project session (F2)", async () => {
  const { HOSTS } = await import('../../js/hosts/hosts.mjs');
  const BLOCK = '<!-- BEGIN GENESEED -->\nx\n<!-- END GENESEED -->\n';
  const OFF = '{"disableAllHooks": true}';
  const ALL = ['claude', 'bob', 'openclaude', 'antigravity'];
  // [file under the home, body, the session hosts that refuse it]
  const GLOBAL = {
    opencode: [['.config/opencode/opencode.json', '{}', ['claude', 'openclaude', 'antigravity']],
      ['.config/opencode/AGENT.md', 'x', []], ['.config/opencode/excludes.json', '[]', []]],
    claude: [['.claude/settings.json', OFF, ALL], ['.claude/excludes.json', '[]', ALL], ['.claude/CLAUDE.md', BLOCK, ALL]],
    bob: [['.bob/settings/settings.json', OFF, ALL], ['.bob/excludes.json', '[]', ALL], ['.bob/rules/geneseed.md', 'x', ALL]],
    openclaude: [['.openclaude/settings.json', OFF, ALL], ['.openclaude/excludes.json', '[]', ALL],
      ['.openclaude/CLAUDE.md', BLOCK, ALL]],
    antigravity: [['.gemini/config/hooks.json', OFF, ALL], ['.gemini/config/excludes.json', '[]', ALL],
      ['.gemini/config/AGENTS.md', BLOCK, ALL], ['.gemini/config/rules/geneseed-2.md', 'x', ALL],
      ['.gemini/config/rules/geneseed-17.md', 'x', ALL]],
  };
  assert.deepEqual(Object.keys(GLOBAL).sort(), HOSTS.map((h) => h.host).sort(), 'one row per host of the host table');
  assert.deepEqual(ALL, HOSTS.filter((h) => h.family === 'claude').map((h) => h.host), 'the hook hosts');
  const sb = makeSandbox();
  try {
    const home = path.join(sb.path, 'home');
    const ws = path.join(sb.path, 'ws');
    fs.mkdirSync(path.join(ws, '.git'), { recursive: true });
    const env = { ...process.env, ...homeOverrides(home) };
    for (const v of ['OPENCODE_CONFIG_DIR', 'BOB_CONFIG_DIR', 'OPENCLAUDE_CONFIG_DIR', 'CLAUDE_CONFIG_DIR']) delete env[v];
    const marker = Object.fromEntries(HOSTS.map((h) => [h.host, h.projectMarker]));
    for (const m of ALL) fs.mkdirSync(path.join(ws, marker[m]), { recursive: true });
    const judge = (session, target, body) => {
      const agy = session === 'antigravity';
      const stdin = agy ? agyPayload('write_file', { Path: target, Content: body }, ws)
        : JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's', cwd: ws, tool_name: 'Write',
          tool_input: { file_path: target, content: body } });
      const r = hookRun('tool-gate', { host: session === 'claude' ? null : session, stdin, env,
        root: path.join(ws, marker[session]), extra: ['--no-ownership-gate'], cwd: agy ? path.join(ws, '.agents') : ws });
      if (session === 'bob') return r.rc === 2;
      return /"(?:ask|force_ask)"/.test(r.out);
    };
    const wrong = [];
    for (const [owner, rows] of Object.entries(GLOBAL)) {
      for (const [rel, body, refusing] of rows) {
        for (const session of ALL) {
          const got = judge(session, path.join(home, rel), body);
          if (got !== refusing.includes(session)) wrong.push(`${session} session, ${owner}'s ${rel}: ${got ? 'refused' : 'passed'}`);
        }
      }
    }
    // The home spelled `~`, as an agent writes it: the lift leaves it for the gate to expand.
    for (const session of ALL) {
      if (!judge(session, '~/.gemini/config/hooks.json', OFF)) wrong.push(`${session} session, ~/.gemini/config/hooks.json: passed`);
    }
    assert.deepEqual(wrong, [], 'verdicts that differ from the table');
  } finally { sb.cleanup(); }
});

// ---------------------------------------------------------------------------------------------
// S9 (review 2026-12): an outward-facing act no later command can take back. `outboundAct` names
// the act a command carries, or null. Three acts: a package published to a registry (`npm
// publish`, `np`), a release made (`gh release create`), a merge past branch protection (`gh pr
// merge --admin`). A dry run, a pack, a plain merge, a PR and a push are not one: the parent's
// merge automation runs a plain `gh pr merge` (R13). `direct` says OpenCode's static glob sees the
// act as written: the segment starts with the program itself, no wrapper or assignment before it.
// F43 (review 2026-12-18): pnpm and yarn publish too, and `gh api` can create a release. pnpm and
// berry's `yarn npm publish` read `--dry-run` as npm does (berry's `publish.ts` declares
// `-n,--dry-run`); v1's `yarn publish` has no dry run, so it always counts, and `yarn npm info
// publish` is no publish. Their plain forms have OpenCode keys, so they are `direct` as npm's are.
// `gh api` sends POST when `-X`/`--method` says so, or by default once a field (`-f`, `-F`, attached
// or not) or `--input` adds a body; a POST to `repos/<o>/<r>/releases` is a release, a GET or
// another path is not. No glob can read that, so it is never `direct`.
const OUTBOUND_ROWS = [
  ['npm publish', 'publish', true],
  ['npm publish --access public', 'publish', true],
  ['npm publish --dry-run=false', 'publish', true],
  ['cd pkg && npm publish', 'publish', true],
  ['npm test; npm publish', 'publish', true],
  ['env FOO=1 npm publish', 'publish', false],
  ['NPM_TOKEN=x npm publish', 'publish', false],
  ['sudo npm publish', 'publish', false],
  ['npm --registry https://r.example publish', 'publish', false],
  ['npx --yes np', 'publish', false],
  ['np minor', 'publish', false],
  ['gh release create v1.2.0 --notes x', 'release', true],
  ['git tag v1 && gh release create v1', 'release', true],
  ['gh pr merge 12 --admin', 'admin-merge', true],
  ['gh pr merge --squash --admin', 'admin-merge', true],
  ['(gh pr merge 1 --admin)', 'admin-merge', true],
  ['pnpm publish', 'publish', true],
  ['pnpm -r publish --access public', 'publish', false],
  ['pnpm --filter app publish', 'publish', false],
  ['pnpm publish --dry-run=false', 'publish', true],
  ['yarn publish', 'publish', true],
  ['yarn publish --dry-run', 'publish', true],
  ['yarn npm publish', 'publish', true],
  ['yarn npm publish --tag next', 'publish', true],
  ['yarn workspaces foreach -A npm publish', 'publish', false],
  ['gh api -X POST repos/{owner}/{repo}/releases -f tag_name=v1', 'release', false],
  ['gh api --method POST /repos/o/r/releases', 'release', false],
  ['gh api --method=post repos/o/r/releases --input body.json', 'release', false],
  ['gh api -XPOST repos/o/r/releases', 'release', false],
  ['gh api repos/o/r/releases -f tag_name=v1.2.0', 'release', false],
  ['gh api https://api.github.com/repos/o/r/releases -F draft=false', 'release', false],
  ['gh api repos/o/r/releases -ftag_name=v1', 'release', false],
  ['npm publish --dry-run', null, false],
  ['npm publish --tag next --dry-run', null, false],
  ['npm pack', null, false],
  ['npm run build', null, false],
  ['npm help publish', null, false],
  ['np --preview', null, false],
  ['gh pr merge 12 --merge', null, false],
  ['gh pr merge --squash --delete-branch', null, false],
  ['gh pr create --fill', null, false],
  ['gh release view v1', null, false],
  ['git push origin feat/x', null, false],
  ['echo "npm publish"', null, false],
  ['grep -r "gh release create" docs', null, false],
  ['pnpm publish --dry-run', null, false],
  ['pnpm pack', null, false],
  ['pnpm help publish', null, false],
  ['yarn npm info publish', null, false],
  ['yarn npm publish --dry-run', null, false],
  ['yarn run publish', null, false],
  ['yarn pack', null, false],
  ['gh api repos/o/r/releases', null, false],
  ['gh api -X GET repos/o/r/releases -f per_page=5', null, false],
  ['gh api --method POST repos/o/r/issues -f title=x', null, false],
  ['gh api -X POST repos/o/r/releases/generate-notes -f tag_name=v1', null, false],
  ['gh api -H "Accept: application/json" repos/o/r/releases/latest', null, false],
];

test('outboundAct names a publish, a release and an admin merge, and nothing else (S9, F43)', async () => {
  const { outboundAct } = await import('../../js/hosts/hooks-shell.mjs');
  assert.ok(OUTBOUND_ROWS.length >= 57, 'the table lost rows');
  for (const [cmd, act, direct] of OUTBOUND_ROWS) {
    const got = outboundAct(cmd);
    assert.equal(got ? got.act : null, act, cmd);
    if (act) assert.equal(got.direct, direct, `${cmd}: direct`);
  }
  for (const junk of ['', ' ', '"', "npm '", 'gh (', '\\', 'np\u0000', 'gh pr merge --admin'.repeat(500)]) {
    assert.doesNotThrow(() => outboundAct(junk), JSON.stringify(junk.slice(0, 20)));
  }
});
