// tests/unit/loop_catalog.test.mjs
// Origins are a precedence ladder — project over global over shipped — and the winner says
// where it came from. Every row below builds its world in a temp dir; nothing reads the user's
// real config: XDG_CONFIG_HOME is pointed into the sandbox for the whole file.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeSandbox } from '../helpers/sandbox.mjs';
import { parseBrick, loadCatalog, catalogProblems, userLoopsDir } from '../../js/loop/catalog.mjs';

let tmp; let prevXdg; let sb;
before(() => {
  sb = makeSandbox('loopcat-');
  tmp = sb.path;
  prevXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = path.join(tmp, 'xdg');
});
after(() => {
  if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = prevXdg;
  sb.cleanup();
});

const brickMd = (name, extra = 'agent: tester') =>
  `---\nname: ${name}\ndescription: ${name} does things\neffect: read\n${extra}\noutcomes: pass, fail\n---\nRun ${name}.\n`;
const put = (file, text) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };

test('parseBrick reads the flat frontmatter and the body', () => {
  const { brick, problems } = parseBrick(brickMd('lint'), 'shipped');
  assert.deepEqual(problems, []);
  assert.deepEqual({ ...brick, available: undefined }, {
    name: 'lint', description: 'lint does things', effect: 'read', agent: 'tester', skill: null,
    outcomes: ['pass', 'fail'], body: 'Run lint.', origin: 'shipped', available: undefined,
  });
});

// A brick's body is handed to the model RAW (the module header's own claim) — never through
// `renderFile`/`resolveRuleIds` — so a `note:` comment in one would have ridden straight into
// the loop prompt unless `parseBrick` strips it itself, through the same helper.
test('parseBrick strips a note: comment out of the body before it ever reaches the loop prompt', () => {
  const { brick, problems } = parseBrick(
    `${brickMd('lint').trimEnd()}\n<!-- note: maintainers only, never the model -->\nMore text.\n`,
    'shipped');
  assert.deepEqual(problems, []);
  assert.equal(brick.body, 'Run lint.\nMore text.');
});

// A renamed skill's old id names the new one (`RENAMED_SKILLS`): a brick a user wrote for `ship`
// still runs `land`, the same skill under its new name. Any other name is kept as written.
test('parseBrick reads a renamed skill id as its new name', () => {
  const md = (skill) => `---\nname: open\ndescription: open a PR\neffect: mutate\nskill: ${skill}\noutcomes: done\n---\nOpen it.\n`;
  assert.equal(parseBrick(md('ship'), 'global').brick.skill, 'land');
  assert.equal(parseBrick(md('commit'), 'global').brick.skill, 'commit');
});

test('parseBrick names every malformed field', () => {
  const { problems } = parseBrick('---\nname: Bad_Name\neffect: write\nagent: a\nskill: s\noutcomes:\n---\n', 'global');
  assert.deepEqual(problems, [
    'name "Bad_Name" must be kebab-case',
    'Bad_Name: description is empty',
    'Bad_Name: effect must be read or mutate, not "write"',
    'Bad_Name: exactly one of agent or skill',
    'Bad_Name: outcomes is empty',
  ]);
});

// `gate: human` is the only gate a brick may declare; it lands on the brick (and so in the
// `loop check` listing) only when present, so a brick without one reads exactly as before.
test('parseBrick reads gate: human and refuses any other gate value', () => {
  const { brick, problems } = parseBrick(brickMd('adr-draft', 'agent: tester\ngate: human'), 'shipped');
  assert.deepEqual(problems, []);
  assert.equal(brick.gate, 'human');
  assert.equal(Object.hasOwn(parseBrick(brickMd('lint'), 'shipped').brick, 'gate'), false);
  assert.deepEqual(parseBrick(brickMd('x', 'agent: tester\ngate: robot'), 'shipped').problems,
    ['x: gate must be human, not "robot"']);
});

// `decides: true` trusts a brick's `decision:` lines into the loop's decision log; it lands on the
// brick only when declared, any other value is refused, and the shipped catalogue sets it on
// exactly `review` and `plan` — the two bricks whose prompt asks for the line.
test('parseBrick reads decides: true, refuses any other value; shipped review and plan alone set it', () => {
  const { brick, problems } = parseBrick(brickMd('review', 'agent: reviewer\ndecides: true'), 'shipped');
  assert.deepEqual(problems, []);
  assert.equal(brick.decides, true);
  assert.equal(Object.hasOwn(parseBrick(brickMd('lint'), 'shipped').brick, 'decides'), false);
  assert.deepEqual(parseBrick(brickMd('x', 'agent: tester\ndecides: yes'), 'shipped').problems,
    ['x: decides must be true, not "yes"']);
  const shipped = [...loadCatalog({ projectRoot: null, globalLevel: false }).bricks.values()].filter((b) => b.decides).map((b) => b.name).sort();
  assert.deepEqual(shipped, ['plan', 'review']);
});

// `needsSkill: true` says the brick cannot work without its `skill`, which may sit in a kit that is
// off. Shipped: `bruno-test` alone. `ci-fix` names a kit skill too, and its body stands without it.
test('parseBrick reads needsSkill: true, only beside a skill; shipped bruno-test alone sets it', () => {
  const { brick, problems } = parseBrick(brickMd('api', 'skill: bruno\nneedsSkill: true'), 'shipped');
  assert.deepEqual(problems, []);
  assert.equal(brick.needsSkill, true);
  assert.equal(Object.hasOwn(parseBrick(brickMd('lint'), 'shipped').brick, 'needsSkill'), false);
  assert.deepEqual(parseBrick(brickMd('x', 'skill: bruno\nneedsSkill: yes'), 'shipped').problems,
    ['x: needsSkill must be true, not "yes"']);
  assert.deepEqual(parseBrick(brickMd('x', 'agent: tester\nneedsSkill: true'), 'shipped').problems,
    ['x: needsSkill needs a skill']);
  const shipped = [...loadCatalog({ projectRoot: null, globalLevel: false }).bricks.values()].filter((b) => b.needsSkill).map((b) => b.name);
  assert.deepEqual(shipped, ['bruno-test']);
});

// `gateOn` narrows a gate to the outcomes it lists (the rest pass straight through). It means
// nothing without `gate: human`, and every value must be one of the brick's own outcomes.
test('parseBrick reads gateOn as a list, only with gate: human and only of its own outcomes', () => {
  const { brick, problems } = parseBrick(brickMd('adr-challenge', 'agent: skeptic\ngate: human\ngateOn: pass'), 'shipped');
  assert.deepEqual(problems, []);
  assert.deepEqual(brick.gateOn, ['pass']);
  assert.equal(Object.hasOwn(parseBrick(brickMd('y', 'agent: tester\ngate: human'), 'shipped').brick, 'gateOn'), false);
  assert.deepEqual(parseBrick(brickMd('x', 'agent: tester\ngateOn: pass'), 'shipped').problems,
    ['x: gateOn needs gate: human']);
  assert.deepEqual(parseBrick(brickMd('x', 'agent: tester\ngate: human\ngateOn: pass, maybe'), 'shipped').problems,
    ['x: gateOn maybe is not one of its outcomes']);
});

test('userLoopsDir follows XDG_CONFIG_HOME', () => {
  assert.equal(userLoopsDir(), path.join(tmp, 'xdg', 'geneseed'));
});

test('precedence project > global > shipped, with origins and an overridden list', () => {
  const src = path.join(tmp, 'src');
  put(path.join(src, 'agents', 'tester.md'), '# agent');
  put(path.join(src, 'bricks', 'lint.md'), brickMd('lint'));
  put(path.join(src, 'bricks', 'test.md'), brickMd('test'));
  put(path.join(src, 'bricks', '_template.md'), brickMd('template'));   // skipped: leading underscore
  put(path.join(userLoopsDir(), 'bricks', 'lint.md'), brickMd('lint'));
  const repo = path.join(tmp, 'repo');
  put(path.join(repo, '.geneseed', 'bricks', 'test.md'), brickMd('test'));
  put(path.join(repo, '.geneseed', 'bricks', 'mine.md'), brickMd('mine', 'skill: nope'));
  const cat = loadCatalog({ projectRoot: repo, srcRoot: src });
  assert.deepEqual([...cat.bricks.keys()].sort(), ['lint', 'mine', 'test']);
  assert.equal(cat.bricks.get('lint').origin, 'global');
  assert.equal(cat.bricks.get('test').origin, 'project');
  assert.deepEqual(cat.overridden, ['lint (global, overrides shipped)', 'test (project, overrides shipped)']);
  assert.equal(cat.bricks.get('mine').available, false);
  assert.equal(cat.bricks.get('mine').reason, 'skill nope is not shipped');
  assert.equal(cat.bricks.get('lint').available, true);
});

test('catalogProblems runs checkGraph over every template and prefixes it', () => {
  const src = path.join(tmp, 'src2');
  put(path.join(src, 'agents', 'tester.md'), '# agent');
  put(path.join(src, 'bricks', 'test.md'), brickMd('test'));
  put(path.join(src, 'loops', 'tiny.json'), JSON.stringify({
    name: 'tiny', description: 'd', nodes: ['test'], start: 'test',
    edges: [{ from: 'test', on: 'pass', to: '$close' }],
    loops: [{ name: 'it', nodes: ['test'], max: 3, iteration: true }],
  }));
  put(path.join(src, 'loops', 'misnamed.json'), JSON.stringify({ name: 'other' }));
  put(path.join(src, 'loops', 'broken.json'), '{ nope');
  assert.deepEqual(catalogProblems({ srcRoot: src, projectRoot: null }), [
    'loops/broken.json: not JSON',
    'loops/misnamed.json: name "other" does not match the file name',
    'loops/tiny: node test: no edge for outcome fail',
  ]);
});

// Factories are a third directory per level with the loops' stem rule, project over global over
// shipped by name. Their parse problems land in `factoryProblems`, never in `problems`, so a
// broken factory file leaves `catalogProblems` (and so `geneseed loop check`) untouched. Each
// problem names its level (M8), and an override is listed in `factoryOverridden`.
test('factories load per level by stem, and their problems stay out of catalogProblems', () => {
  const src = path.join(tmp, 'src3');
  put(path.join(src, 'factories', 'ship.json'), JSON.stringify({ name: 'ship', stages: ['a'] }));
  put(path.join(src, 'factories', '_draft.json'), JSON.stringify({ name: '_draft' }));   // skipped
  put(path.join(src, 'factories', 'broken.json'), '{ nope');
  put(path.join(src, 'factories', 'misnamed.json'), JSON.stringify({ name: 'other' }));
  const repo = path.join(tmp, 'repo3');
  put(path.join(repo, '.geneseed', 'factories', 'ship.json'), JSON.stringify({ name: 'ship', stages: ['b'] }));
  const cat = loadCatalog({ projectRoot: repo, srcRoot: src, globalLevel: false });
  assert.deepEqual([...cat.factories.keys()], ['ship']);
  assert.deepEqual(cat.factories.get('ship'), { name: 'ship', stages: ['b'], origin: 'project' });
  assert.deepEqual(cat.factoryProblems, [
    'factories/broken.json (shipped): not JSON',
    'factories/misnamed.json (shipped): name "other" does not match the file name',
  ]);
  assert.deepEqual(cat.factoryOverridden, ['ship (project, overrides shipped)']);
  assert.deepEqual(cat.problems, []);
  assert.deepEqual(catalogProblems({ srcRoot: src, projectRoot: repo, globalLevel: false }), []);
});

// ---------------------------------------------------------------------------------------------
// The shipped catalogue — the real `src/bricks` and `src/loops` this package ships.

test('the shipped catalogue is clean and carries exactly the fifteen shipped templates', () => {
  assert.deepEqual(catalogProblems({ projectRoot: null, globalLevel: false }), []);
  const { templates } = loadCatalog({ projectRoot: null, globalLevel: false });
  assert.deepEqual([...templates.keys()].sort(), ['api-endpoint', 'architecture-decision', 'bugfix', 'ci-repair', 'deps-upgrade', 'enforce-architecture-rule', 'feature', 'fix-flaky-tests', 'legacy-refactor', 'legacy-tests', 'refactor', 'remove-dead-code', 'spec-first-feature', 'tdd', 'update-contract']);
});

// The agents a factory's review.seats may name: the shipped `src/agents/*.md` by stem. A name
// starting with `_` is a template or an include, never an agent, and README.md is no agent; a
// project's own agents are not read (the seat table names shipped agents only).
test('agents: the shipped agent stems, without _ files, README.md or a project agent', () => {
  const src = path.join(tmp, 'agents-src');
  for (const f of ['reviewer.md', 'tester.md', '_template.md', '_self-improvement.md', 'README.md', 'notes.txt']) {
    put(path.join(src, 'agents', f), '# x\n');
  }
  const repo = path.join(tmp, 'agents-repo');
  put(path.join(repo, '.geneseed', 'agents', 'mine.md'), '# mine\n');
  assert.deepEqual([...loadCatalog({ projectRoot: repo, srcRoot: src, globalLevel: false }).agents].sort(), ['reviewer', 'tester']);
});

test('globalLevel: false ignores a global brick entirely', () => {
  put(path.join(userLoopsDir(), 'bricks', 'only-global.md'), brickMd('only-global'));
  const withGlobal = loadCatalog({ projectRoot: null, globalLevel: true });
  assert.ok(withGlobal.bricks.has('only-global'));
  const withoutGlobal = loadCatalog({ projectRoot: null, globalLevel: false });
  assert.ok(!withoutGlobal.bricks.has('only-global'));
});
