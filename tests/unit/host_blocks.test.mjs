// HOST blocks — text written for one host, kept there and dropped from every other.
//
// Written out, not recorded. The marker is `<!-- HOST:begin <host> -->…<!-- HOST:end -->`, inline
// (it may sit mid-sentence, so a dropped block leaves the sentence whole). The rules:
//   1. a block is kept, markers stripped, when the render host is the block's host
//   2. a block is dropped, text and markers, when the render host is another host
//   3. with NO host (the plain `files` bundle, `renderAll` called bare) every block is kept, so
//      the bundle reads as it did before the marker existed. The root file adds one paragraph
//      there that no host renders: the persona paragraph (`TOOL_AGNOSTIC`, js/build/render.mjs),
//      because every host Geneseed emits for has sub-agents (B3, review 2026-12)
// And the use that motivated it: the self-improvement include tells Bob, whose hook never sees a
// reply, to write the notes itself. Claude Code, OpenClaude and OpenCode copy the `spec-feedback:`
// line with their own hook or plugin, so the clause is dead text there and is not rendered.
// If a rule below is wrong, change the row AND the sentence above it.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { renderAll, resolveHostBlocks } from '../../js/build/render.mjs';
import { makeCfg } from '../../js/build/source.mjs';

const T = 'one<!-- HOST:begin bob --> two<!-- HOST:end --> three';

test('a block is kept for its own host, markers stripped', () => {
  assert.equal(resolveHostBlocks(T, 'bob'), 'one two three');
});

test('a block is dropped for another host', () => {
  assert.equal(resolveHostBlocks(T, 'claude'), 'one three');
  assert.equal(resolveHostBlocks(T, 'opencode'), 'one three');
});

test('with no host every block is kept', () => {
  assert.equal(resolveHostBlocks(T, ''), 'one two three');
  assert.equal(resolveHostBlocks(T, undefined), 'one two three');
});

test('two blocks and a multi-line block resolve independently', () => {
  const t = 'a<!-- HOST:begin bob -->B\nb<!-- HOST:end -->c<!-- HOST:begin claude -->C<!-- HOST:end -->d';
  assert.equal(resolveHostBlocks(t, 'bob'), 'aB\nbcd');
  assert.equal(resolveHostBlocks(t, 'claude'), 'acCd');
});

const skillOf = (host, footprint) => {
  const { items } = renderAll(makeCfg(), 'neutral', { footprint, host });
  const it = items.find((i) => /^skills\/develop(\/SKILL)?\.md$/.test(i.rel));
  assert.ok(it, 'develop skill rendered');
  return it.text;
};
const agentOf = (host, footprint) => {
  const { items } = renderAll(makeCfg(), 'neutral', { footprint, host });
  const it = items.find((i) => /^agents\/reviewer\.md$/.test(i.rel));
  assert.ok(it, 'reviewer agent rendered');
  return it.text;
};

// The Bob clause as each half spells it, ending where the shared text resumes.
const SKILL_FULL = / On Bob, whose hook never[\s\S]*?about twenty lines\./;
const SKILL_LEAN = /, except on Bob, whose hook never[\s\S]*?pruning stale lines first/;
const agentMdOf = (host, footprint) => {
  const { items } = renderAll(makeCfg(), 'neutral', { footprint, host });
  const it = items.find((i) => i.rel === 'AGENT.md');
  assert.ok(it, 'AGENT.md rendered');
  return it.text;
};
// The Bob clause lives in AGENT.md §3, where the Bob caller reads it: the agent include is read by
// the dispatched agent, who cannot act on it, and Bob has no SubagentStop hook to copy the line.
const AGENT_MD_BOB = / On Bob, which has no subagent-finished hook, copy the line yourself[\s\S]*?in the same form\./;

for (const [name, footprint, re] of [['full', 'full', SKILL_FULL], ['lean', 'lean', SKILL_LEAN]]) {
  test(`skill, ${name}: the Bob clause is in a bob render and not in claude, openclaude or opencode`, () => {
    const bob = skillOf('bob', footprint);
    assert.match(bob, re);
    for (const host of ['claude', 'openclaude', 'opencode']) {
      assert.doesNotMatch(skillOf(host, footprint), /on Bob|On Bob/);
    }
    // The rest of the section is byte for byte the same.
    assert.equal(skillOf('claude', footprint), bob.replace(re, ''));
  });
  test(`skill, ${name}: no host (the bundle) keeps the clause`, () => {
    assert.match(skillOf('', footprint), re);
    assert.equal(skillOf('', footprint), skillOf('bob', footprint));
  });
}

// The persona paragraph as each half spells it, with the blank line that opens it.
const PERSONA = /\n\n(?:It is tool-agnostic|Tool-agnostic)[\s\S]*?slice of work\./;

for (const footprint of ['full', 'lean']) {
  test(`agent include, ${footprint}: the Bob clause is gone from the spec of every host`, () => {
    for (const host of ['bob', 'claude', 'openclaude', 'opencode', '']) {
      assert.doesNotMatch(agentOf(host, footprint), /\(Bob\)|on Bob|On Bob/, host);
    }
    assert.equal(agentOf('bob', footprint), agentOf('claude', footprint));
  });
  test(`AGENT.md, ${footprint}: the Bob clause is in a bob render and not in claude, openclaude or opencode`, () => {
    const bob = agentMdOf('bob', footprint);
    assert.match(bob, AGENT_MD_BOB);
    for (const host of ['claude', 'openclaude', 'opencode']) {
      assert.doesNotMatch(agentMdOf(host, footprint), /On Bob, which has no subagent-finished hook/, host);
    }
    assert.equal(agentMdOf('claude', footprint), bob.replace(AGENT_MD_BOB, ''));
    const plain = agentMdOf('', footprint);
    assert.match(plain, PERSONA);
    assert.equal(plain.replace(PERSONA, ''), bob);
  });
}

// What the dispatched agent keeps of the include: the heading, the exact line it must write, the
// scope question, and one sentence on the hook. What it loses: the duties of the caller, which
// reads AGENT.md §3 and never a rendered spec.
test('agent include, lean: the format line and heading stay, the caller duties are gone', () => {
  const raw = agentOf('claude', 'lean');
  const spec = raw.replace(/\s+/g, ' ');
  assert.match(raw, /^## Self-improvement$/m);
  assert.match(raw, /^## Report delivery$/m);
  assert.ok(spec.includes('`spec-feedback: [agent|general] <the one-line fix> [— situation: <when it applies>] — seen: <what happened, against what this spec led you to expect>`'));
  assert.ok(spec.includes('is it true in any repo, or only here?'));
  assert.ok(spec.includes('`[agent:project]`') && spec.includes('`[general:project]`'));
  assert.match(spec, /A hook copies the line into the notes that step 0 reads/);
  for (const gone of ['The caller weighs the line', 'The caller writes no', 'folding a note into the source',
    'The caller records the feedback', 'the harness hook copies each line, dated', 'a rebuild overwrites']) {
    assert.ok(!spec.includes(gone), gone);
  }
});

test('agent include: where a hand-back tool exists it wins; elsewhere the last message is the report', () => {
  const spec = agentOf('claude', 'lean').replace(/\s+/g, ' ');
  assert.ok(spec.includes('Your report is the message of your hand-back tool when the host gives you one, and your last message otherwise: return it in full, inline'));
});
