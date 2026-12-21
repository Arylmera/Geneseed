// alwaysOnCost — what one install injects every session, counted in characters off its own files.
//
// Every expected value is counted by hand from the fixture written beside it:
// - the carrier `ab\r\ncd\r\n` is 6 characters once CRLF is decoded (a raw read says 8, and the
//   ceiling it is drawn against is measured decoded);
// - a skill lists name + description: `x` (1) + `a—b` (3), with the description stored JSON-escaped
//   as `"a—b"` — counting the escape would say 8;
// - an agent has no `name:`, so its file stem stands in: `rev` (3) + `hi` (2);
// - Bob's agents table lives in its carrier, so a Bob install counts 0 agents even with an
//   `agents/` folder on disk;
// - a missing carrier makes the whole cost null — "not measured", never a tiny bar;
// - a user-only skill `mine` (4 + `Mine.` 5 = 9) beside the listed `x` (4) costs only what the
//   host lists, by the host's own mechanism (js/hosts/native.mjs): Claude Code and OpenClaude
//   drop it on its `disable-model-invocation: true` and count 4; OpenCode ignores that key and
//   drops it only on a `permission.skill` `"mine": "deny"` in `opencode.json` — 13 without the
//   row, 4 with it, 13 again under a blanket `"skill": "deny"` (the user's policy, no name);
//   Bob documents no such key, so a flagged file there still counts: 13;
// - the skill-listing ceiling rides along as `skillCeiling` on a `claude` install only, where it
//   is 4 051 (`SKILL_LISTING_CEILING`); it was measured and is gated on that host alone, so
//   OpenClaude, OpenCode and Bob answer null and the console draws them no skill bar;
// - an Antigravity carrier is cut into chunks (js/build/emit-claude.mjs) and the host loads every
//   one: `AGENTS.md` (6) + `rules/geneseed-2.md` `efg\n` (4) + `rules/geneseed-10.md` `h\n` (2) = 12,
//   while the user's own `rules/mine.md` is not Geneseed's carrier and adds nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT } from '../../js/build/source.mjs';
import { alwaysOnCost, CARRIER_CEILING } from '../../js/inspect/cost.mjs';
import { homeOverrides, makeSandbox } from '../helpers/sandbox.mjs';

function seed(dir, carrier) {
  fs.mkdirSync(path.join(dir, 'skills', 'x'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, carrier), 'ab\r\ncd\r\n');
  fs.writeFileSync(path.join(dir, 'skills', 'x', 'SKILL.md'),
    '---\nname: x\ndescription: "a\\u2014b"\n---\n\nbody\n');
  fs.writeFileSync(path.join(dir, 'agents', 'rev.md'), '---\ndescription: hi\nmode: subagent\n---\n');
}

test('an install costs its carrier, its listed skills and agents, and its session files', () => {
  const sb = makeSandbox('cost-');
  try {
    seed(sb.path, 'AGENT.md');
    assert.deepEqual(alwaysOnCost({ host: 'opencode', root: sb.path, dir: sb.path, footprint: 'lean' }),
      { carrier: 6, skills: 4, otherSkills: null, agents: 5, context: 0, ceiling: CARRIER_CEILING.lean, skillCeiling: null });
  } finally { sb.cleanup(); }
});

test('Bob lists no agents natively, and a missing carrier is not measured', () => {
  const sb = makeSandbox('cost-');
  try {
    assert.equal(alwaysOnCost({ host: 'opencode', root: sb.path, dir: sb.path, footprint: 'lean' }), null);
    seed(sb.path, 'AGENTS.md');
    assert.deepEqual(alwaysOnCost({ host: 'bob', root: sb.path, dir: sb.path, footprint: 'full' }),
      { carrier: 6, skills: 4, otherSkills: null, agents: 0, context: 0, ceiling: CARRIER_CEILING.full, skillCeiling: null });
  } finally { sb.cleanup(); }
});

test('a user-only skill costs nothing where the host hides it, and only there', () => {
  const sb = makeSandbox('cost-');
  try {
    seed(sb.path, 'CLAUDE.md');
    fs.mkdirSync(path.join(sb.path, 'skills', 'mine'));
    fs.writeFileSync(path.join(sb.path, 'skills', 'mine', 'SKILL.md'),
      '---\nname: mine\ndescription: "Mine."\ndisable-model-invocation: true\n---\n\nbody\n');
    fs.copyFileSync(path.join(sb.path, 'CLAUDE.md'), path.join(sb.path, 'AGENT.md'));
    fs.copyFileSync(path.join(sb.path, 'CLAUDE.md'), path.join(sb.path, 'AGENTS.md'));
    const skills = (host) => alwaysOnCost({ host, root: sb.path, dir: sb.path, footprint: 'lean' }).skills;
    assert.equal(skills('claude'), 4);
    assert.equal(skills('openclaude'), 4);
    assert.equal(skills('bob'), 13);
    assert.equal(skills('opencode'), 13, 'the frontmatter key means nothing to OpenCode');
    const oc = path.join(sb.path, 'opencode.json');
    fs.writeFileSync(oc, JSON.stringify({ permission: { skill: { mine: 'deny' } } }));
    assert.equal(skills('opencode'), 4);
    fs.writeFileSync(oc, JSON.stringify({ permission: { skill: 'deny' } }));
    assert.equal(skills('opencode'), 13);
  } finally { sb.cleanup(); }
});

test('only a Claude Code install carries the skill-listing ceiling', () => {
  const sb = makeSandbox('cost-');
  try {
    for (const carrier of ['CLAUDE.md', 'AGENT.md', 'AGENTS.md']) seed(sb.path, carrier);
    const ceiling = (host) => alwaysOnCost({ host, root: sb.path, dir: sb.path, footprint: 'lean' }).skillCeiling;
    assert.equal(ceiling('claude'), 4_051);
    assert.equal(ceiling('openclaude'), null);
    assert.equal(ceiling('opencode'), null);
    assert.equal(ceiling('bob'), null);
  } finally { sb.cleanup(); }
});

// THE CEILING JUDGES WHAT GENESEED SHIPS. `skills` stays the whole listing, because the host loads
// every skill in the folder; `otherSkills` is the part the install manifest does not own. `x` is
// 4 characters (name 1 + description 3), `mine` is 9 (4 + 5). With no manifest, or one with no
// `owned` list, nobody can tell them apart: null, never 0, which would claim every skill as ours.
test('skills Geneseed did not install are counted apart, and unknown without a manifest', () => {
  const sb = makeSandbox('cost-');
  try {
    seed(sb.path, 'CLAUDE.md');
    fs.mkdirSync(path.join(sb.path, 'skills', 'mine'));
    fs.writeFileSync(path.join(sb.path, 'skills', 'mine', 'SKILL.md'), '---\nname: mine\ndescription: "Mine."\n---\n');
    const parts = () => {
      const c = alwaysOnCost({ host: 'claude', root: sb.path, dir: sb.path, footprint: 'lean' });
      return [c.skills, c.otherSkills];
    };
    const manifest = (doc) => fs.writeFileSync(path.join(sb.path, '.geneseed-manifest.json'), JSON.stringify(doc));
    assert.deepEqual(parts(), [13, null]);
    manifest({ host: 'claude' });
    assert.deepEqual(parts(), [13, null]);
    manifest({ owned: ['skills/x/SKILL.md'] });
    assert.deepEqual(parts(), [13, 9]);
    manifest({ owned: ['skills/x/SKILL.md', 'skills/mine/SKILL.md'] });
    assert.deepEqual(parts(), [13, 0]);
  } finally { sb.cleanup(); }
});

test('an Antigravity carrier costs every chunk the host loads, not AGENTS.md alone', () => {
  const sb = makeSandbox('cost-');
  try {
    seed(sb.path, 'AGENTS.md');
    fs.mkdirSync(path.join(sb.path, 'rules'));
    fs.writeFileSync(path.join(sb.path, 'rules', 'geneseed-2.md'), 'efg\n');
    fs.writeFileSync(path.join(sb.path, 'rules', 'geneseed-10.md'), 'h\n');
    fs.writeFileSync(path.join(sb.path, 'rules', 'mine.md'), 'zzzz\n');
    assert.equal(alwaysOnCost({ host: 'antigravity', root: sb.path, dir: sb.path, footprint: 'lean' }).carrier, 12);
  } finally { sb.cleanup(); }
});

test('geneseed cost prints each active install and --json returns the parsed breakdown', () => {
  const sb = makeSandbox('cost-cli-');
  try {
    const cli = path.join(ROOT, 'bin', 'geneseed-cli.mjs');
    const env = { ...process.env, ...homeOverrides(sb.path) };
    for (const v of ['OPENCODE_CONFIG_DIR', 'CLAUDE_CONFIG_DIR', 'BOB_CONFIG_DIR', 'OPENCLAUDE_CONFIG_DIR']) delete env[v];
    const empty = spawnSync(process.execPath, [cli, 'cost'], { cwd: sb.path, env, encoding: 'utf8', windowsHide: true });
    assert.equal(empty.status, 0, empty.stderr);
    assert.match(empty.stdout, /no active installs found/);

    const claudeDir = path.join(sb.path, '.claude');
    seed(claudeDir, 'CLAUDE.md');
    fs.writeFileSync(path.join(claudeDir, '.geneseed-manifest.json'), JSON.stringify({ host: 'claude', scope: 'global' }));
    fs.writeFileSync(path.join(claudeDir, 'CLAUDE.md'), '<!-- BEGIN GENESEED -->\nab\r\ncd\r\n<!-- END GENESEED -->\n');
    const text = spawnSync(process.execPath, [cli, 'cost'], { cwd: sb.path, env, encoding: 'utf8', windowsHide: true });
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, /claude:global \(full\) — 61 chars \(~15 tok\)\r?\n\s+carrier 52 \/ 66432 · skills 4 \/ 4051 · agents 5 · context 0/);

    // A foreign skill past the ceiling on its own (4 + 5 000 characters) is not Geneseed's overrun:
    // the two shares print apart and nothing says [OVER]. The same skill, once owned, does.
    fs.mkdirSync(path.join(claudeDir, 'skills', 'mine'));
    fs.writeFileSync(path.join(claudeDir, 'skills', 'mine', 'SKILL.md'),
      `---\nname: mine\ndescription: "${'d'.repeat(5000)}"\n---\n`);
    const split = (owned) => {
      fs.writeFileSync(path.join(claudeDir, '.geneseed-manifest.json'), JSON.stringify({ host: 'claude', scope: 'global', owned }));
      return spawnSync(process.execPath, [cli, 'cost'], { cwd: sb.path, env, encoding: 'utf8', windowsHide: true }).stdout;
    };
    const foreign = split(['skills/x/SKILL.md']);
    assert.match(foreign, / · Geneseed skills 4 \/ 4051 · other skills 5004 · agents 5 /);
    assert.doesNotMatch(foreign, /\[OVER\]/);
    assert.match(foreign, /— 5065 chars /, 'the total still counts every skill the host loads');
    assert.match(split(['skills/x/SKILL.md', 'skills/mine/SKILL.md']),
      / · Geneseed skills 5008 \/ 4051 \[OVER\] · other skills 0 · agents 5 /);
    fs.rmSync(path.join(claudeDir, 'skills', 'mine'), { recursive: true });

    const json = spawnSync(process.execPath, [cli, 'cost', '--json'], { cwd: sb.path, env, encoding: 'utf8', windowsHide: true });
    assert.equal(json.status, 0, json.stderr);
    const rows = JSON.parse(json.stdout);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].host, 'claude');
    assert.equal(rows[0].scope, 'global');
    assert.equal(rows[0].total, 61);
    assert.equal(rows[0].estimatedTokens, 15);
  } finally { sb.cleanup(); }
});
