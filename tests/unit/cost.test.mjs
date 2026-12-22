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

// CLAUDE CODE SHORTENS THE LISTING BY SETTINGS, so the figure does too (settings-reference, read
// 2026-12-22). `x` is 4 characters (1 + 3). `mine` is 4 + a 2 000-character description, and its
// `when_to_use` (3) joins the text the cap cuts:
// - no setting: the host's default cap, 1 536, so 4 + 1 536 = 1 540, and 1 544 in all;
// - `skillListingMaxDescChars: 120`: 4 + 120, 128 in all; `2` cuts `x` as well: 3 + 6 = 9;
// - `skillOverrides`: "name-only" leaves the name (4 + 4 = 8), "off" and "user-invocable-only"
//   leave nothing (4), "on" changes nothing;
// - a cap that is no positive integer is no cap the host documents: the default stands;
// - OpenClaude and Bob have no such documented key: the whole text counts, 4 + 4 + 2 000 = 2 008.
test('the skill listing is measured as Claude Code cuts it: the description cap and skillOverrides', () => {
  const sb = makeSandbox('cost-');
  try {
    for (const carrier of ['CLAUDE.md', 'AGENTS.md']) seed(sb.path, carrier);
    fs.mkdirSync(path.join(sb.path, 'skills', 'mine'));
    fs.writeFileSync(path.join(sb.path, 'skills', 'mine', 'SKILL.md'),
      `---\nname: mine\ndescription: "${'d'.repeat(2000)}"\nwhen_to_use: "now"\n---\n`);
    const skills = (settings, host = 'claude') => {
      fs.writeFileSync(path.join(sb.path, 'settings.json'), JSON.stringify(settings));
      return alwaysOnCost({ host, root: sb.path, dir: sb.path, footprint: 'lean' }).skills;
    };
    assert.equal(skills({}), 1_544);
    assert.equal(skills({ skillListingMaxDescChars: 120 }), 128);
    assert.equal(skills({ skillListingMaxDescChars: 2 }), 9);
    for (const bad of [0, -1, 1.5, '120', null]) assert.equal(skills({ skillListingMaxDescChars: bad }), 1_544, String(bad));
    assert.equal(skills({ skillOverrides: { mine: 'name-only' } }), 8);
    assert.equal(skills({ skillOverrides: { mine: 'off' } }), 4);
    assert.equal(skills({ skillOverrides: { mine: 'user-invocable-only' } }), 4);
    assert.equal(skills({ skillOverrides: { mine: 'on' } }), 1_544);
    // The gate on what Geneseed ships asks for the text as written, whatever the settings say.
    fs.writeFileSync(path.join(sb.path, 'settings.json'), JSON.stringify({ skillListingMaxDescChars: 2, skillOverrides: { mine: 'off' } }));
    assert.equal(alwaysOnCost({ host: 'claude', root: sb.path, dir: sb.path, footprint: 'lean', asWritten: true }).skills, 2_008);
    // The host names a skill by its frontmatter; the folder may differ. An override under either name holds.
    fs.renameSync(path.join(sb.path, 'skills', 'mine'), path.join(sb.path, 'skills', 'folder'));
    assert.equal(skills({ skillOverrides: { mine: 'off' } }), 4);
    assert.equal(skills({ skillOverrides: { folder: 'off' } }), 4);
    fs.renameSync(path.join(sb.path, 'skills', 'folder'), path.join(sb.path, 'skills', 'mine'));
    assert.equal(skills({ skillListingMaxDescChars: 120, skillOverrides: { mine: 'off' } }, 'openclaude'), 2_008);
    assert.equal(skills({ skillListingMaxDescChars: 120, skillOverrides: { mine: 'off' } }, 'bob'), 2_008);
    const short = `---\nname: mine\ndescription: "${'d'.repeat(119)}"\nwhen_to_use: "now"\n---\n`;
    fs.writeFileSync(path.join(sb.path, 'skills', 'mine', 'SKILL.md'), short);
    assert.equal(skills({ skillListingMaxDescChars: 120 }), 128, 'when_to_use counts toward the cap');
  } finally { sb.cleanup(); }
});

// A description may run over several lines, and the figure must not stop at the first: `mine` (4)
// + `ab cd` (5) beside `x` (4) is 13, for a folded block (`>-`), a literal one (`|`, its newline
// counting as the space does), a plain value that continues on an indented line (a comment line in
// it is no text) and a quoted one (its quotes are no text). The next key
// ends it, and `metadata:`'s own indented lines are not a description.
test('a description written over several lines counts whole', () => {
  const sb = makeSandbox('cost-');
  try {
    seed(sb.path, 'CLAUDE.md');
    seed(sb.path, 'AGENTS.md');
    fs.mkdirSync(path.join(sb.path, 'skills', 'mine'));
    for (const value of ['>-\n  ab\n  cd', '>- # why\n  ab\n  cd', '|\n  ab\n  cd', 'ab\n  cd', 'ab\n  # note\n  cd',
      '"ab\n  cd"', "'ab\n  cd'", "'ab cd'"]) {
      fs.writeFileSync(path.join(sb.path, 'skills', 'mine', 'SKILL.md'),
        `---\nname: mine\ndescription: ${value}\nmetadata:\n  author: someone\n---\nbody\n`);
      for (const host of ['claude', 'openclaude', 'bob']) {
        assert.equal(alwaysOnCost({ host, root: sb.path, dir: sb.path, footprint: 'lean' }).skills, 13, `${host}: ${value}`);
      }
    }
  } finally { sb.cleanup(); }
});

// A project install is read under the user's settings too, and the nearer file wins key by key:
// user 120 -> project 10 -> local 5; an override set at one level survives a level that is silent.
test('a project install reads the user, project and local settings, the nearest winning', () => {
  const sb = makeSandbox('cost-');
  const before = process.env.CLAUDE_CONFIG_DIR;
  try {
    const user = path.join(sb.path, 'user');
    const root = path.join(sb.path, 'repo');
    const dir = path.join(root, '.claude');
    fs.mkdirSync(user);
    seed(dir, 'settings.json');
    fs.writeFileSync(path.join(root, 'CLAUDE.md'), 'ab\n');
    fs.mkdirSync(path.join(dir, 'skills', 'mine'));
    fs.writeFileSync(path.join(dir, 'skills', 'mine', 'SKILL.md'), `---\nname: mine\ndescription: "${'d'.repeat(2000)}"\n---\n`);
    process.env.CLAUDE_CONFIG_DIR = user;
    const put = (where, name, doc) => fs.writeFileSync(path.join(where, name), JSON.stringify(doc));
    const skills = () => alwaysOnCost({ host: 'claude', root, dir, footprint: 'lean' }).skills;
    put(dir, 'settings.json', {});
    put(user, 'settings.json', { skillListingMaxDescChars: 120, skillOverrides: { x: 'off' } });
    assert.equal(skills(), 124);
    put(dir, 'settings.json', { skillListingMaxDescChars: 10 });
    assert.equal(skills(), 14);
    put(dir, 'settings.local.json', { skillListingMaxDescChars: 5, skillOverrides: { mine: 'name-only' } });
    assert.equal(skills(), 4);
    put(dir, 'settings.local.json', { skillOverrides: { x: 'on' } });
    assert.equal(skills(), 14 + 4);
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before;
    sb.cleanup();
  }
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
    // the two shares print apart and nothing says [OVER]. The same skill, once owned, does. The
    // settings lift Claude Code's default cap (1 536), or no single description could pass 4 051.
    fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({ skillListingMaxDescChars: 6000 }));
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
