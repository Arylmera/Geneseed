// The rule-curator sweep stamp (user decision Q1, 2026-12-21): the hook dates a finished sweep when
// that agent ends, so the session's `[rules-sweep]` line stops asking, without trusting the parent
// model to write a file. `stampRuleSweep` (js/hosts/spec-feedback.mjs) writes; `lastRuleSweep`
// (js/hosts/hooks-context.mjs) reads; the end-to-end case below goes through both, so a renamed
// file on either side turns it red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { homeOverrides, makeSandbox } from '../helpers/sandbox.mjs';
import { spawnHook } from '../helpers/hook_run.mjs';
import { stampRuleSweep, today } from '../../js/hosts/spec-feedback.mjs';

const REPORT = '| C1 | R4 | over budget |\n\nSwept: 2026-12-21';

// Only the rule-curator, and only a report that carries its `Swept:` line: a curator that stopped
// half way, or one that only names the word, swept nothing. The day is the hook's, not the report's.
test('stampRuleSweep dates only a finished rule-curator sweep', () => {
  const sb = makeSandbox('sweep-unit-');
  try {
    const notes = path.join(sb.path, 'notes');
    const file = path.join(notes, 'rule-sweep.json');
    assert.equal(stampRuleSweep('memory-curator', REPORT, notes, '2026-12-22'), false);
    assert.equal(stampRuleSweep('rule-curator', 'C1 table, no date line', notes, '2026-12-22'), false);
    assert.equal(stampRuleSweep('rule-curator', 'Swept: when the user has seen it', notes, '2026-12-22'), false);
    assert.equal(stampRuleSweep('rule-curator', REPORT, null, '2026-12-22'), false);
    assert.equal(fs.existsSync(file), false, 'a refused stamp wrote the file');
    assert.equal(stampRuleSweep('rule-curator', REPORT, notes, '2026-12-22'), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { swept: '2026-12-22', sizes: {} });
    // Idempotent: a second end on the same day lands the same file.
    assert.equal(stampRuleSweep('rule-curator', REPORT, notes, '2026-12-22'), true);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"swept":"2026-12-22","sizes":{}}\n');
  } finally { sb.cleanup(); }
});

/** One SubagentStop through `bin/geneseed-hook.mjs learn`, with home and tier inside the sandbox. */
function stop(sb, agent, text, prep = () => {}) {
  const cfg = path.join(sb.path, 'cfg');
  fs.mkdirSync(path.join(cfg, 'memory'), { recursive: true });
  const transcript = path.join(sb.path, 'agent.jsonl');
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', isSidechain: true,
    message: { id: 'fin', role: 'assistant', content: [{ type: 'text', text }] } })}\n`);
  const env = { ...process.env, ...homeOverrides(path.join(sb.path, 'home')) };
  for (const k of ['GENESEED_LLM', 'GENESEED_LEARN_CHILD', 'GENESEED_NO_USAGE']) delete env[k];
  prep(env);
  const payload = { hook_event_name: 'SubagentStop', session_id: 's', agent_id: 'a1', agent_type: agent,
    cwd: sb.path, agent_transcript_path: transcript };
  const p = spawnHook(['learn', '--memory', path.join(cfg, 'memory'), '--no-done-gate'], JSON.stringify(payload),
    { cwd: sb.path, env });
  // What the session's line reads back, through the reader, in the same tier.
  const url = pathToFileURL(path.resolve('js/hosts/hooks-context.mjs')).href;
  const read = spawnSync(process.execPath, ['-e', `import(${JSON.stringify(url)}).then((m) => console.log(m.lastRuleSweep()))`],
    { env, encoding: 'utf8' });
  return { rc: p.status, out: p.stdout, err: p.stderr, swept: read.stdout.trim() };
}

// Through the real entry point: a rule-curator SubagentStop with its `Swept:` line leaves a date the
// context hook reads; any other agent leaves none; stdout stays empty either way (a printed byte
// would turn the hook's JSON channel into noise).
test('the learn hook stamps a finished rule-curator sweep, and nothing else', () => {
  const sb = makeSandbox('sweep-hook-');
  try {
    const other = stop(sb, 'reviewer', REPORT);
    assert.equal(other.rc, 0, other.err);
    assert.equal(other.out, '');
    assert.equal(other.swept, 'null', 'another agent dated a sweep');
    const before = today();
    // The tier's rules file (13 bytes) and the project's (26: the em dash is 3 bytes) exist: the
    // stamp records each one's size.
    const projectRules = path.join(sb.path, 'user-rules.md');
    let tier = null;
    const curator = stop(sb, 'rule-curator', REPORT, (env) => {
      tier = path.join(env.XDG_CONFIG_HOME, 'geneseed');
      fs.mkdirSync(tier, { recursive: true });
      fs.writeFileSync(path.join(tier, 'user-rules.md'), '# User rules\n');
      fs.writeFileSync(projectRules, '# User rules\n\n## R1 — x\n');
    });
    assert.equal(curator.rc, 0, curator.err);
    assert.equal(curator.out, '', 'zero stdout bytes');
    assert.ok([before, today()].includes(curator.swept), `read back ${curator.swept}`);
    const { sizes } = JSON.parse(fs.readFileSync(path.join(tier, 'notes', 'rule-sweep.json'), 'utf8'));
    assert.deepEqual(Object.values(sizes).sort((a, b) => a - b), [13, 26], JSON.stringify(sizes));
  } finally { sb.cleanup(); }
});

// Fail open: a tier whose `notes` is a file cannot take the stamp, and the hook still exits 0, silent,
// and the rest of the learn run goes on (the binary's own catch would also exit 0, but it ends the
// run at the throw: "learn failed" on stderr is that case).
test('the learn hook fails open when the stamp cannot be written', () => {
  const sb = makeSandbox('sweep-open-');
  try {
    const r = stop(sb, 'rule-curator', REPORT, (env) => {
      const tier = path.join(env.XDG_CONFIG_HOME, 'geneseed');
      fs.mkdirSync(tier, { recursive: true });
      fs.writeFileSync(path.join(tier, 'notes'), 'not a folder');
    });
    assert.equal(r.rc, 0, r.err);
    assert.equal(r.out, '');
    assert.equal(r.swept, 'null');
    assert.ok(!/learn failed/.test(r.err), r.err);
  } finally { sb.cleanup(); }
});
