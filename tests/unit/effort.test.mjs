// Sub-agent effort markers: `<!-- effort: low|medium -->` in an agent source.
//
// Written out, not recorded. The rules this file holds:
//   1. An agent source names its effort on a line of its own, `<!-- effort: low|medium -->`, after a
//      blank line and directly above its tier line (or above `## When to dispatch` when it has none).
//      The line is stripped from every output.
//   2. A marker only steps a seat DOWN from the session: `low` and `medium` are the only levels.
//      Exploration reads, so explorer is `low`; the council seats (three core, seven in the opt-in
//      council kit), docs and memory-curator
//      argue, write prose or tidy, so they are `medium`. A verification seat (reviewer, tester,
//      security, performance) and a writer of code (developer) carry no marker and inherit the
//      session's effort, where effort pays (Matt Pocock: spend effort on checking the work).
//   3. Claude Code (and OpenClaude, the same dialect) writes `effort: <level>` into the agent's
//      frontmatter; Bob and OpenCode write no effort line.
// If a rule below is wrong, change the row AND the sentence above it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';

import { renderAll } from '../../js/build/render.mjs';
import { makeCfg, splitEffort } from '../../js/build/source.mjs';
import { writeNativeLayer } from '../../js/hosts/native.mjs';
import { effortMarkerProblem } from '../../js/inspect/checks-authoring.mjs';
import { makeSandbox, restoreProcessHome, sandboxProcessHome } from '../helpers/sandbox.mjs';

sandboxProcessHome();
const sandboxes = [];
after(() => { for (const sb of sandboxes) sb.cleanup(); restoreProcessHome(); });

const LOW = ['explorer'];
const MEDIUM = ['docs', 'memory-curator', 'rule-curator', 'skeptic', 'steward', 'user-advocate'];
// The seven seats of the opt-in council kit: their sources sit in src/agents beside the core seats,
// but a default build does not emit them; only the kit does.
const KIT_MEDIUM = ['advocate', 'empiricist', 'framer', 'historian', 'operator', 'pragmatist', 'visionary'];
const UNMARKED = ['developer', 'performance', 'researcher', 'reviewer', 'security', 'tester'];

test('splitEffort removes the whole line and nothing else; a quoted or high marker declares nothing', () => {
  const body = '# a\n\n> d\n\n<!-- effort: low -->\n<!-- tier: light -->\n## When to dispatch\n';
  assert.deepEqual(splitEffort(body), { text: '# a\n\n> d\n\n<!-- tier: light -->\n## When to dispatch\n', effort: 'low' });
  assert.deepEqual(splitEffort('x\r\n<!-- effort: medium -->\r\ny\r\n'), { text: 'x\r\ny\r\n', effort: 'medium' });
  for (const quoted of ['use `<!-- effort: low -->` here\n', 'a <!-- effort: low --> b\n', '<!-- effort: high -->\n']) {
    assert.deepEqual(splitEffort(quoted), { text: quoted, effort: null }, quoted);
  }
});

test('the marked seats are the table above, and no rendered agent carries the line', () => {
  const dir = path.join(makeCfg().src, 'agents');
  const seen = { low: [], medium: [] };
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.md') && !n.startsWith('_'))) {
    const { effort } = splitEffort(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (effort) seen[effort].push(f.slice(0, -3));
  }
  assert.deepEqual(seen.low.sort(), LOW);
  assert.deepEqual(seen.medium.sort(), [...MEDIUM, ...KIT_MEDIUM].sort());
  for (const { rel, text } of renderAll(makeCfg(), 'neutral').items) {
    // The template quotes the marker in a code span, as the tier test also exempts it.
    if (text !== null && rel.startsWith('agents/') && !rel.startsWith('agents/_')) assert.doesNotMatch(text, /<!--\s*effort:/, rel);
  }
});

test('an effort marker out of place fails the authoring check', () => {
  const ok = '# a\n\n> d\n\n<!-- effort: low -->\n<!-- tier: light -->\n## When to dispatch\n- x\n';
  assert.equal(effortMarkerProblem(ok), '');
  assert.equal(effortMarkerProblem('# a\n\n> d\n\n<!-- effort: medium -->\n## When to dispatch\n'), '', 'no tier: above the heading');
  for (const [why, text, re] of [
    // Below the tier line: the tier check fails on it too (its line is no longer above the heading).
    ['below the tier line', '# a\n\n> d\n\n<!-- tier: light -->\n<!-- effort: low -->\n## When to dispatch\n', /blank line/],
    ['above a body line', '# a\n\n> d\n\n<!-- effort: low -->\n- x\n## When to dispatch\n', /directly above/],
    ['twice', ok.replace('- x', '<!-- effort: low -->'), /more than one/],
    ['a level that steps up', ok.replace('low', 'high'), /not '<!-- effort: low\|medium -->'/],
    ['no blank line before it', ok.replace('> d\n\n', '> d\n'), /blank line/],
  ]) assert.match(effortMarkerProblem(text), re, why);
});

function emitAgents(opts, kits = []) {
  const sb = makeSandbox('gst-eff-');
  sandboxes.push(sb);
  writeNativeLayer(renderAll(makeCfg({ kits }), 'neutral').items, path.join(sb.path, 'agents'), path.join(sb.path, 'skills'),
    {}, { src: makeCfg().src, ...opts });
  return path.join(sb.path, 'agents');
}
const effortOf = (dir, agent) => /^effort: (.+)$/m.exec(fs.readFileSync(path.join(dir, `${agent}.md`), 'utf8'))?.[1] ?? null;

test('Claude Code writes the marked effort and nothing for an unmarked seat', () => {
  const dir = emitAgents({ host: 'claude' });
  for (const a of LOW) assert.equal(effortOf(dir, a), 'low', a);
  for (const a of MEDIUM) assert.equal(effortOf(dir, a), 'medium', a);
  for (const a of UNMARKED) assert.equal(effortOf(dir, a), null, a);
  assert.ok(!fs.existsSync(path.join(dir, 'advocate.md')), 'a council-kit seat is in a default build');
  const kit = emitAgents({ host: 'claude' }, ['council']);
  for (const a of KIT_MEDIUM) assert.equal(effortOf(kit, a), 'medium', a);
});

test('Bob and OpenCode write no effort line', () => {
  for (const opts of [{ host: 'claude', bobDialect: true }, { host: 'opencode' }]) {
    const dir = emitAgents(opts);
    const kit = emitAgents(opts, ['council']);
    for (const a of [...LOW, ...MEDIUM]) assert.equal(effortOf(dir, a), null, `${JSON.stringify(opts)} ${a}`);
    for (const a of KIT_MEDIUM) assert.equal(effortOf(kit, a), null, `${JSON.stringify(opts)} kit ${a}`);
  }
});

// Two more Claude Code agent keys (`maxTurns`, `skills`), read in the same emit:
//   4. `maxTurns` is a runaway guard, not a budget: 200 for a read-only seat (its spec says
//      `Read-only`), 800 for a seat that writes. Measured 2026-12 over 5 063 local subagent
//      transcripts: developer peaked at 419 turns (99th percentile 323), reviewer at 91,
//      researcher at 90, explorer at 52, so each cap sits about twice over the observed peak.
//   5. `skills: [develop]` preloads the develop skill into the developer seat, and only while the
//      develop skill ships: with it excluded, the key would name a skill that does not exist.
//   6. Bob, Antigravity and OpenCode write neither key (their own dialects; Bob throws on a key it
//      does not know, and OpenCode's nearest key, `steps`, stays the user's override).
const READ_ONLY = ['explorer', 'researcher', 'reviewer', 'security', 'performance', 'skeptic', 'steward', 'user-advocate', 'architect'];
const WRITERS = ['developer', 'tester', 'docs', 'memory-curator', 'crew-lead'];
const fmLine = (dir, agent, key) => new RegExp(`^${key}: (.+)$`, 'm').exec(
  fs.readFileSync(path.join(dir, `${agent}.md`), 'utf8').split(/^---\r?\n/m)[1])?.[1]?.trim() ?? null;

test('Claude Code caps a read-only seat at 200 turns and a writer at 800', () => {
  for (const host of [{ host: 'claude' }]) {
    const dir = emitAgents(host);
    for (const a of READ_ONLY) assert.equal(fmLine(dir, a, 'maxTurns'), '200', a);
    for (const a of WRITERS) assert.equal(fmLine(dir, a, 'maxTurns'), '800', a);
    const kit = emitAgents(host, ['council']);
    for (const a of KIT_MEDIUM) assert.equal(fmLine(kit, a, 'maxTurns'), '200', `kit ${a}`);
  }
});

test('Claude Code preloads develop into the developer seat, and only while develop ships', () => {
  const dir = emitAgents({ host: 'claude' });
  assert.equal(fmLine(dir, 'developer', 'skills'), '[develop]');
  for (const a of [...READ_ONLY, 'tester']) assert.equal(fmLine(dir, a, 'skills'), null, a);
  const sb = makeSandbox('gst-eff-');
  sandboxes.push(sb);
  const items = renderAll(makeCfg(), 'neutral').items
    .filter((it) => it.rel !== 'skills/develop.md');
  assert.equal(items.length, renderAll(makeCfg(), 'neutral').items.length - 1, 'the filter dropped no develop item');
  writeNativeLayer(items, path.join(sb.path, 'agents'), path.join(sb.path, 'skills'), {},
    { src: makeCfg().src, host: 'claude' });
  assert.equal(fmLine(path.join(sb.path, 'agents'), 'developer', 'skills'), null);
  assert.equal(fmLine(path.join(sb.path, 'agents'), 'developer', 'maxTurns'), '800');
});

test('Bob, Antigravity and OpenCode write no maxTurns and no skills line', () => {
  for (const opts of [{ host: 'claude', bobDialect: true }, { host: 'claude', agyDialect: true }, { host: 'opencode' }]) {
    const dir = emitAgents(opts);
    for (const a of [...READ_ONLY, ...WRITERS]) {
      assert.equal(fmLine(dir, a, 'maxTurns'), null, `${JSON.stringify(opts)} ${a}`);
      assert.equal(fmLine(dir, a, 'skills'), null, `${JSON.stringify(opts)} ${a}`);
    }
  }
});
