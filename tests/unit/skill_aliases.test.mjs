/**
 * Skill ALIASES and RETIRED skill ids — how a merged or removed skill's old name keeps working.
 *
 * Four properties, each written out rather than recorded:
 *   1. the `<!-- aliases: a, b -->` marker parses only as a line of its own
 *   2. `--exclude-skills` resolution: an alias maps to its target, a retired name drops out,
 *      an alias of a protected skill drops out, and only a never-shipped name is unknown
 *   3. the emit: the Claude dialect (Claude Code, OpenClaude and Bob all route through
 *      `writeNativeLayer` with `host: 'claude'`) writes a user-only alias skill; OpenCode
 *      writes no alias skill but an unconditional `command/<alias>.md`; neither counts it
 *   4. the doctor's `aliasProblems` refuses every collision an alias could cause on disk, a
 *      second marker line that `aliasesOf` would silently ignore, a marker with no removal
 *      version, and an alias whose removal version this package has reached
 *
 * EVERY INPUT IS SYNTHETIC but four. `src/skills/` is the content tree and changes with every
 * skill merge, so the resolver gets its tables as arguments, the writers get literal items, and
 * the doctor gate runs over a fixture `src/` in a sandbox. The exceptions read the live tree on
 * purpose: the retired `tickets`, the `deps-audit` alias of `dependencies`, and the retired
 * alias `grill-me` of `brainstorm` (each says why it is stable). Carriers live in a sandbox, never the home.
 * If a rule below is wrong, change the row AND the sentence above it, in the same commit.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import {
  RENAMED_SKILLS, RETIRED_ALIASES, RETIRED_SKILL_IDS, SRC, aliasRemovalOf, aliasesOf, knownSkillIds, resolveSkillNames, skillAliases,
} from '../../js/build/source.mjs';
import { parseDriverArgs } from '../../js/build/driver.mjs';
import { excludedSkillsOfDir } from '../../js/hosts/installs.mjs';
import * as generate from '../../js/build/generate.mjs';
import { installAxes } from '../../js/maintain/update.mjs';
import { writeNativeLayer } from '../../js/hosts/native.mjs';
import { writeAliasCommands } from '../../js/hosts/opencode.mjs';
import { aliasProblems } from '../../js/inspect/checks-repo.mjs';
import { withSandbox } from '../helpers/sandbox.mjs';

const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');

test('the aliases marker parses as a line of its own, and only then', () => {
  assert.deepEqual(aliasesOf('# s\n\n> Purpose.\n<!-- aliases: deps-audit, migrate -->\n'),
    ['deps-audit', 'migrate']);
  // Whitespace around names and the comment is not part of a name; CRLF sources parse too.
  assert.deepEqual(aliasesOf('<!--aliases:  ci-fix ,  -->\r\nbody'), ['ci-fix']);
  // A skill that QUOTES the syntax in prose declares nothing.
  assert.deepEqual(aliasesOf('Write `<!-- aliases: x -->` under the blockquote.'), []);
  assert.deepEqual(aliasesOf('# s\n\n> Purpose.\n'), []);
});

// An alias is a deprecated name, so it carries the version that removes it (review C6: the
// aliases had shipped for months with no end announced). It rides on the same marker line, after
// a semicolon, so one line still declares everything about the old names and no second marker
// can drift from the first. The names before the semicolon are unchanged by it.
test('the aliases marker carries its removal version after a semicolon', () => {
  const marker = '# s\n\n> Purpose.\n<!-- aliases: deps-audit, migrate; removed in 6.8.0 -->\n';
  assert.deepEqual(aliasesOf(marker), ['deps-audit', 'migrate']);
  assert.equal(aliasRemovalOf(marker), '6.8.0');
  assert.equal(aliasRemovalOf('<!--aliases: ci-fix ;  removed in  6.9.0  -->\r\nbody'), '6.9.0');
  // No version written: null, which the doctor refuses (below).
  assert.equal(aliasRemovalOf('<!-- aliases: ci-fix -->\n'), null);
  assert.equal(aliasRemovalOf('# s\n'), null);
  // Whatever follows "removed in" is returned as written, so the doctor can name a bad one.
  assert.equal(aliasRemovalOf('<!-- aliases: ci-fix; removed in soon -->\n'), 'soon');
});

test('exclude-skills resolution maps old names instead of refusing them', () => {
  const tables = {
    known: ['bruno', 'debug', 'herdr'],
    aliases: new Map([['bruno-test-writer', 'bruno'], ['bruno-collection-generator', 'bruno'],
      ['ci-fix', 'debug']]),
    retired: { tickets: 'gone' },
    linked: ['debug'],
  };
  assert.deepEqual(resolveSkillNames(['herdr', 'bruno-test-writer', 'tickets', 'nope'], tables), {
    ids: ['bruno', 'herdr'],
    notices: [
      "'bruno-test-writer' is now part of 'bruno' — excluding 'bruno'",
      "'tickets' no longer ships (gone) — exclusion dropped",
    ],
    unknown: ['nope'],
  });
  // Two old halves of one merged skill collapse to one exclusion.
  assert.deepEqual(resolveSkillNames(['bruno-test-writer', 'bruno-collection-generator', 'bruno'],
    tables).ids, ['bruno']);
  // An alias of a protected skill cannot be honoured — dropped, never refused, so a replay of
  // an install made before the merge still rebuilds.
  assert.deepEqual(resolveSkillNames(['ci-fix'], tables), {
    ids: [],
    notices: ["'ci-fix' is now part of 'debug', which cannot be excluded — exclusion dropped"],
    unknown: [],
  });
});

// The one cell that reads the live tree: `tickets` is retired, so no checkout may ship it (the
// doctor's `aliasProblems` refuses a live skill with a retired id), which makes this stable.
test('a replayed install drops a retired name and says so only when asked', async () => {
  await withSandbox('gsalias-', (d) => {
    fs.writeFileSync(path.join(d, 'AGENT.md'), '# Agent\n\nExcluded skills: tickets\n');
    assert.deepEqual(excludedSkillsOfDir(d), [], 'the silent read');
    const heard = [];
    assert.deepEqual(excludedSkillsOfDir(d, null, (n) => heard.push(n)), []);
    assert.deepEqual(heard, [`'tickets' no longer ships (${RETIRED_SKILL_IDS.tickets}) — exclusion dropped`]);
  });
});

// The live alias `bruno-test-writer` -> `bruno`, read back from a carrier and typed on the flag.
// Stable for as long as the merge stands: removing the alias would strand every install that
// excluded `bruno-test-writer`, and `bruno` is not linked by path, so the exclusion is honoured
// (mapped to the merged skill) rather than dropped.
const BRUNO_NOTICE = "'bruno-test-writer' is now part of 'bruno' — excluding 'bruno'";

test('a replayed install that excluded one half of a merged skill excludes the whole skill', async () => {
  await withSandbox('gsalias-', (d) => {
    fs.writeFileSync(path.join(d, 'AGENT.md'), '# Agent\n\nExcluded skills: bruno-test-writer\n');
    const heard = [];
    assert.deepEqual(excludedSkillsOfDir(d, null, (n) => heard.push(n)), ['bruno']);
    assert.deepEqual(heard, [BRUNO_NOTICE]);
  });
});

// `upgrade` replays an install's axes through `installAxes`; it was the one replay besides
// `migrate` that read the old name silently, so the owner never learned the exclusion moved.
test('upgrade replays an old excluded name with the same notice rebuild-all prints', async () => {
  await withSandbox('gsalias-', async (d) => {
    fs.writeFileSync(path.join(d, '.geneseed-emit'), 'opencode-global\n');
    fs.writeFileSync(path.join(d, 'AGENT.md'), '# Agent\n\nExcluded skills: bruno-test-writer\n');
    const heard = [];
    const axes = await installAxes(d, generate, (n) => heard.push(n));
    assert.deepEqual(heard, [BRUNO_NOTICE]);
    assert.equal(axes[axes.indexOf('--exclude-skills') + 1], 'bruno');
  });
});

// A RETIRED alias (`RETIRED_ALIASES`) is out of its spec's marker, so no emit writes it, yet it
// still maps to its former target for whatever reads an older install. Reads the live tree:
// `grill-me` stays retired because the user keeps a grill-me skill of their own.
test('a retired alias is declared by no marker but still maps to its former target', () => {
  assert.equal(RETIRED_ALIASES['grill-me'], 'brainstorm');
  const spec = fs.readFileSync(path.join(SRC, 'skills', 'brainstorm.md'), 'utf8');
  assert.ok(!aliasesOf(spec).includes('grill-me'), 'the marker no longer declares it');
  assert.equal(skillAliases().get('grill-me'), 'brainstorm');
  assert.deepEqual(resolveSkillNames(['grill-me'], { known: ['brainstorm'], linked: [] }).ids, ['brainstorm']);
});

test('--exclude-skills maps an alias to its target and says so on stderr', () => {
  const said = [];
  const e = process.stderr.write;
  process.stderr.write = (s) => { said.push(String(s)); return true; };
  let args;
  try { args = parseDriverArgs(['--emit', 'files', '--exclude-skills', 'bruno-test-writer']); }
  finally { process.stderr.write = e; }
  assert.deepEqual(args.excludeSkills, ['bruno']);
  // The CLI's line writer ends lines with the platform EOL; normalise it before comparing.
  assert.deepEqual(said.map((s) => s.replace(/\r\n/g, '\n')),
    [`[geneseed] --exclude-skills: ${BRUNO_NOTICE}\n`]);
});

const SKILL = '# Skill: bruno\n\n> Write Bruno collections and tests.\n'
  + '<!-- aliases: bruno-test-writer, bruno-collection-generator; removed in 6.8.0 -->\n\n**Trigger:** bruno\n';
const items = (src) => [{ rel: 'skills/bruno.md', text: SKILL, src: path.join(src, 'skills', 'bruno.md') }];

test('the Claude dialect writes one user-only alias skill per old name, uncounted', async () => {
  await withSandbox('gsalias-', (d) => {
    const src = path.join(d, 'src');
    const skills = path.join(d, 'skills');
    const r = writeNativeLayer(items(src), path.join(d, 'agents'), skills, null, { host: 'claude', src });
    assert.equal(r.nSkills, 1, 'an alias was counted as a skill');
    assert.equal(r.written.length, 3);
    assert.equal(read(path.join(skills, 'bruno-test-writer', 'SKILL.md')),
      '---\nname: bruno-test-writer\ndescription: "Alias of bruno, removed in 6.8.0."\n'
      + 'disable-model-invocation: true\n---\n\n' + SKILL);
    assert.equal(read(path.join(skills, 'bruno-collection-generator', 'SKILL.md')),
      '---\nname: bruno-collection-generator\ndescription: "Alias of bruno, removed in 6.8.0."\n'
      + 'disable-model-invocation: true\n---\n\n' + SKILL);
  });
});

// A user's own file at the target refuses the target's claim; its aliases must go with it, or
// `/bruno-test-writer` would answer with a skill this install never wrote.
test('no alias skill is written when the target itself was not claimed', async () => {
  await withSandbox('gsalias-', (d) => {
    const src = path.join(d, 'src');
    const skills = path.join(d, 'skills');
    const target = path.join(skills, 'bruno', 'SKILL.md');
    const r = writeNativeLayer(items(src), path.join(d, 'agents'), skills, null,
      { host: 'claude', src, claim: (dest) => dest !== target });
    assert.deepEqual(r.written, []);
    assert.equal(r.nSkills, 0);
  });
});

test('OpenCode gets no alias skill, but an unconditional alias command', async () => {
  await withSandbox('gsalias-', (d) => {
    const src = path.join(d, 'src');
    const skills = path.join(d, 'skills');
    const r = writeNativeLayer(items(src), path.join(d, 'agents'), skills, null, { host: 'opencode', src });
    assert.deepEqual(fs.readdirSync(skills), ['bruno'], 'OpenCode grew an alias skill');
    assert.equal(r.nSkills, 1);
    // GENESEED_COMMANDS is not consulted: an old name behind an opt-in is a name that broke.
    const saved = process.env.GENESEED_COMMANDS;
    delete process.env.GENESEED_COMMANDS;
    try {
      const cmd = path.join(d, 'command');
      const written = writeAliasCommands({ src }, items(src), cmd);
      assert.deepEqual(written.map((p) => path.basename(p)),
        ['bruno-test-writer.md', 'bruno-collection-generator.md']);
      assert.equal(read(path.join(cmd, 'bruno-test-writer.md')),
        '---\ndescription: "Alias of bruno, removed in 6.8.0."\n---\n\n' + SKILL);
      // An excluded target is absent from the filtered items, so its aliases go with it.
      assert.deepEqual(writeAliasCommands({ src }, [], path.join(d, 'none')), []);
      // claim() refuses a user's own file: nothing is written over it.
      assert.deepEqual(writeAliasCommands({ src }, items(src), path.join(d, 'c2'), () => false), []);
    } finally {
      if (saved !== undefined) process.env.GENESEED_COMMANDS = saved;
    }
  });
});

const USER_ONLY_SKILL = '# Skill: quiz\n\n> Test what you know.\n<!-- invocation: user -->\n'
  + '\n**Trigger:** quiz.\n';
const userOnlyItems = (src) => [{ rel: 'skills/quiz.md', text: USER_ONLY_SKILL, src: path.join(src, 'skills', 'quiz.md') }];

test('writeAliasCommands(alsoUserOnly) also commands a user-only skill\'s own name, undecorated', async () => {
  // Bob host-compat O2/R1: `writeNativeLayer({ bobDialect: true })` skips the SKILL.md for a
  // user-only skill entirely, so `/quiz` through a command is the only thing left to give
  // it. `alsoUserOnly` defaults false — OpenCode's own call site never passes it, because a
  // real user-only skill there keeps its SKILL.md (Task 4's `permission.skill` deny).
  await withSandbox('gsalias-', (d) => {
    const src = path.join(d, 'src');
    const cmd = path.join(d, 'cmd');
    const written = writeAliasCommands({ src }, userOnlyItems(src), cmd, () => true, undefined, true);
    assert.deepEqual(written.map((p) => path.basename(p)), ['quiz.md']);
    assert.equal(read(path.join(cmd, 'quiz.md')),
      '---\ndescription: "Test what you know. Use when: quiz."\n---\n\n' + USER_ONLY_SKILL);
    // Without the flag, nothing is written for a plain (alias-less) user-only skill.
    assert.deepEqual(writeAliasCommands({ src }, userOnlyItems(src), path.join(d, 'cmd2')), []);
  });
});

test('the doctor refuses every alias that would collide on disk', async () => {
  await withSandbox('gsalias-', (d) => {
    const dir = path.join(d, 'skills');
    fs.mkdirSync(dir, { recursive: true });
    const spec = (name, aliases) => fs.writeFileSync(path.join(dir, `${name}.md`),
      `# Skill: ${name}\n\n> Purpose.\n<!-- aliases: ${aliases}; removed in 9.0.0 -->\n`);
    spec('alpha', 'old-alpha, Bad_Name, beta, tickets, code-review, ponytail');
    spec('beta', 'old-alpha, old-beta');
    fs.writeFileSync(path.join(dir, 'tickets.md'), '# Skill: tickets\n\n> Purpose.\n');
    fs.writeFileSync(path.join(dir, '_template.md'), '<!-- aliases: ignored -->\n');
    assert.deepEqual(aliasProblems(d, '6.6.0'), [
      "[authoring] skill 'tickets' reuses a retired skill id (RETIRED_SKILL_IDS)",
      "[authoring] skills/alpha.md alias 'Bad_Name' is not [a-z0-9-]+",
      "[authoring] skills/alpha.md alias 'beta' is already a skill",
      "[authoring] skills/alpha.md alias 'tickets' is already a skill",
      "[authoring] skills/alpha.md alias 'code-review' is an OpenCode command name",
      "[authoring] skills/alpha.md alias 'ponytail' is a retired skill id (RETIRED_SKILL_IDS)",
      "[authoring] skills/beta.md alias 'old-alpha' is already declared by skills/alpha.md",
    ]);
    fs.rmSync(path.join(dir, 'tickets.md'));
    spec('alpha', 'tickets');
    spec('beta', 'old-beta');
    assert.deepEqual(aliasProblems(d, '6.6.0'), [
      "[authoring] skills/alpha.md alias 'tickets' is a retired skill id (RETIRED_SKILL_IDS)",
    ]);
    // A second marker line would be ignored by `aliasesOf` (first line wins), so its names
    // would silently stop working: the doctor names the file instead.
    fs.writeFileSync(path.join(dir, 'alpha.md'),
      '# Skill: alpha\n\n> Purpose.\n<!-- aliases: old-alpha; removed in 9.0.0 -->\n'
      + '<!-- aliases: older-alpha; removed in 9.0.0 -->\n');
    assert.deepEqual(aliasProblems(d, '6.6.0'), [
      '[authoring] skills/alpha.md declares aliases on more than one line — merge them',
    ]);
    spec('alpha', 'old-alpha');
    assert.deepEqual(aliasProblems(d, '6.6.0'), [], 'a clean tree reported a problem');
  });
});

// The removal version, both ways. A marker with none is refused, so no alias ships without an
// announced end again. A version this package has reached is refused, so the release that was
// announced cannot go out with the alias still in it. A later version passes. The package
// version is an argument here; the doctor reads package.json beside src/.
test('the doctor refuses an alias with no removal version, or one this version has reached', async () => {
  await withSandbox('gsalias-', (d) => {
    const dir = path.join(d, 'skills');
    fs.mkdirSync(dir, { recursive: true });
    const spec = (marker) => fs.writeFileSync(path.join(dir, 'alpha.md'),
      `# Skill: alpha\n\n> Purpose.\n<!-- aliases: ${marker} -->\n`);
    spec('old-alpha, older-alpha');
    assert.deepEqual(aliasProblems(d, '6.6.0'), [
      "[authoring] skills/alpha.md aliases carry no removal version — end the marker with '; removed in X.Y.Z'",
    ]);
    spec('old-alpha; removed in soon');
    assert.deepEqual(aliasProblems(d, '6.6.0'), [
      "[authoring] skills/alpha.md aliases name removal version 'soon', which is no X.Y.Z version",
    ]);
    const due = (v) => [`[authoring] skills/alpha.md aliases old-alpha, older-alpha were due for removal in ${v}, `
      + 'and this is 6.8.0 — delete them and add them to RETIRED_ALIASES'];
    spec('old-alpha, older-alpha; removed in 6.8.0');
    assert.deepEqual(aliasProblems(d, '6.8.0'), due('6.8.0'), 'the announced release still ships them');
    spec('old-alpha, older-alpha; removed in 6.7.0');
    assert.deepEqual(aliasProblems(d, '6.8.0'), due('6.7.0'), 'a release past the date still ships them');
    spec('old-alpha, older-alpha; removed in 6.9.0');
    assert.deepEqual(aliasProblems(d, '6.8.0'), [], 'a future removal version was refused');
    assert.deepEqual(aliasProblems(d, '6.8.99'), [], 'a patch release before the date was refused');
  });
});

// The live tree: every shipped alias carries its removal version, and none is due yet.
test('every live alias names a removal version this package has not reached', () => {
  assert.deepEqual(aliasProblems(), []);
  for (const f of fs.readdirSync(path.join(SRC, 'skills')).filter((n) => n.endsWith('.md') && !n.startsWith('_'))) {
    const text = read(path.join(SRC, 'skills', f));
    if (aliasesOf(text).length) assert.match(aliasRemovalOf(text) ?? '', /^\d+\.\d+\.\d+$/, f);
  }
});

// A RENAME is an alias whose target is the same skill under a new id: every `RENAMED_SKILLS` entry's
// old id is an alias of the new one (live while it is announced, `RETIRED_ALIASES` after), the new id
// is a live skill, and the old id is not. Today the one rename is `ship` -> `land`; `ship` was a live
// alias until 6.10.0 and is retired now, so `land.md` carries no alias marker.
test('every rename maps an alias of a live skill to that skill', () => {
  assert.deepEqual(RENAMED_SKILLS, { ship: 'land' });
  const live = knownSkillIds();
  const aliases = skillAliases();
  for (const [from, to] of Object.entries(RENAMED_SKILLS)) {
    assert.ok(live.includes(to), `${to} is no live skill`);
    assert.ok(!live.includes(from), `${from} is still a live skill`);
    assert.equal(aliases.get(from), to, `${from} is no alias of ${to}`);
  }
  assert.equal(RETIRED_ALIASES.ship, 'land');
  assert.equal(aliasRemovalOf(read(path.join(SRC, 'skills', 'land.md'))), null);
});
