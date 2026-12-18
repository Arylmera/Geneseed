/**
 * RESERVED SKILL NAMES — the doctor refuses a shipped skill or alias under a name a host keeps for
 * itself (`RESERVED_SKILL_NAMES`, js/hosts/reserved-names.mjs; `reservedNameProblems`,
 * js/inspect/checks-repo.mjs).
 *
 * The rules, each written out:
 *   1. Every host Geneseed emits for has a row, with a source and a read date. An empty `names`
 *      list says "checked, none", so a missing row is a host nobody checked.
 *   2. The match kinds: `ship` is exact; `synced` matches in any capitalisation; `anthropic-skills`
 *      matches itself and every `anthropic-skills:<x>`, and nothing else that merely starts with it.
 *   3. A skill is checked on every host (it is written everywhere). An alias is written only where
 *      `writesAlias` says so: on a host that writes aliases and does not reserve the name. So an
 *      alias named `steward` is skipped on Claude Code and written on OpenClaude, OpenCode and Bob,
 *      and the doctor has nothing to refuse; a skill named `plugin` is refused (Antigravity).
 *   4. The allow-list goes both ways: an allowed name passes, and an entry that excuses nothing is
 *      itself a problem, so it cannot outlive the name.
 *   5. The live tree is green with an empty allow-list: `ship` became `land`, and `ship` is an alias.
 *   6. The emit holds the skip: on a real global emit, Claude Code has no `skills/ship/`, OpenClaude
 *      has the user-only alias folder, OpenCode and Bob have the alias command, Antigravity neither.
 * Fixture trees and installs live in a sandbox; the live tree is read, never written.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { knownSkillIds } from '../../js/build/source.mjs';
import { HOSTS } from '../../js/hosts/hosts.mjs';
import { ALIAS_HOSTS, RESERVED_SKILL_NAMES, reservedOn, writesAlias } from '../../js/hosts/reserved-names.mjs';
import { RESERVED_NAME_ALLOW, reservedNameProblems } from '../../js/inspect/checks-repo.mjs';
import { restoreProcessHome, sandboxProcessHome, withSandbox } from '../helpers/sandbox.mjs';

// The emits below run in process: the home is a sandbox, or the shim writer reaches this machine's.
sandboxProcessHome();
test.after(() => { restoreProcessHome(); });
const { emitGlobalInto } = await import('../../js/build/driver.mjs');

const CLAUDE_SRC = '(https://code.claude.com/docs/en/skills.md, read 2026-12-18)';
const AGY_SRC = '(https://antigravity.google/docs/slash-commands/, read 2026-12-18)';

test('every host has a row with a source and a read date', () => {
  assert.deepEqual(Object.keys(RESERVED_SKILL_NAMES).sort(), HOSTS.map((h) => h.host).sort());
  for (const [host, row] of Object.entries(RESERVED_SKILL_NAMES)) {
    assert.ok(row.source.length > 0, `${host}: no source`);
    assert.match(row.read, /^\d{4}-\d{2}-\d{2}$/, `${host}: no read date`);
    assert.ok(Array.isArray(row.names), `${host}: no names list`);
  }
  // Every alias host is a host; Antigravity is the one that writes no alias.
  assert.deepEqual([...ALIAS_HOSTS].sort(), ['bob', 'claude', 'openclaude', 'opencode']);
});

test('the match kinds: exact, any capitalisation, and a name with its colon prefix', () => {
  const on = (host, name) => reservedOn(host, name)?.name ?? null;
  assert.equal(on('claude', 'ship'), 'ship');
  assert.equal(on('claude', 'ship-local'), 'ship-local');
  assert.equal(on('claude', 'steward'), 'steward');
  assert.equal(on('claude', 'shipping'), null, 'exact means exact');
  assert.equal(on('claude', 'Synced'), 'synced');
  assert.equal(on('claude', 'SYNCED'), 'synced');
  assert.equal(on('claude', 'anthropic-skills'), 'anthropic-skills');
  assert.equal(on('claude', 'anthropic-skills:pdf'), 'anthropic-skills');
  assert.equal(on('claude', 'anthropic-skillset'), null, 'a prefix match needs the colon');
  // Replaceable built-ins are not reserved: Geneseed ships these on purpose.
  for (const name of ['debug', 'loop', 'plan']) assert.equal(on('claude', name), null, name);
  assert.equal(on('antigravity', 'plugin'), 'plugin');
  for (const host of ['openclaude', 'opencode', 'bob']) assert.equal(on(host, 'ship'), null, host);
  assert.equal(on('no-such-host', 'ship'), null);
});

/** A fixture `src/skills/` from `{ name: aliases-or-null }`. */
function tree(d, specs) {
  const dir = path.join(d, 'skills');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, aliases] of Object.entries(specs)) {
    fs.writeFileSync(path.join(dir, `${name}.md`), `# Skill: ${name}\n\n> Purpose.\n`
      + (aliases ? `<!-- aliases: ${aliases}; removed in 9.0.0 -->\n` : ''));
  }
  return d;
}

test('a skill is checked on every host, an alias only where aliases are written', async () => {
  await withSandbox('gsreserved-', (d) => {
    tree(d, { ship: null, alpha: 'plugin, steward', plugin: null, Synced: null, beta: null });
    assert.deepEqual(reservedNameProblems(d, {}), [
      `[authoring] skills/Synced.md: skill 'Synced' is reserved on claude ${CLAUDE_SRC} — the host's own 'synced' wins there; rename it`,
      `[authoring] skills/plugin.md: skill 'plugin' is reserved on antigravity ${AGY_SRC} — the host's own 'plugin' wins there; rename it`,
      `[authoring] skills/ship.md: skill 'ship' is reserved on claude ${CLAUDE_SRC} — the host's own 'ship' wins there; rename it`,
    ]);
    tree(d, { alpha: 'old-alpha', beta: null });
    assert.deepEqual(reservedNameProblems(d, {}), [], 'a clean tree reported a problem');
  });
});

test('an alias is written where the host does not reserve it, and nowhere else', () => {
  assert.equal(writesAlias('claude', 'ship'), false, 'Claude Code reserves ship');
  for (const host of ['openclaude', 'opencode', 'bob']) assert.equal(writesAlias(host, 'ship'), true, host);
  assert.equal(writesAlias('antigravity', 'ship'), false, 'Antigravity writes no alias');
  assert.equal(writesAlias('claude', 'old-name'), true);
});

test('the allow-list excuses a name, and an entry that excuses nothing is a problem', async () => {
  await withSandbox('gsreserved-', (d) => {
    tree(d, { ship: null, beta: null });
    const allow = { claude: { ship: 'temporary' } };
    assert.deepEqual(reservedNameProblems(d, allow), []);
    tree(d, { land: null, beta: null });
    assert.deepEqual(reservedNameProblems(d, allow), [
      "[authoring] RESERVED_NAME_ALLOW lets 'ship' through on claude, and nothing ships under it — remove the entry",
    ]);
  });
});

test('the live tree is green with an empty allow-list', () => {
  // Not an empty walk: the live tree has dozens of skills, and `ship` is one alias of them.
  assert.ok(knownSkillIds().length >= 40, `only ${knownSkillIds().length} skills were read`);
  assert.ok(!knownSkillIds().includes('ship') && knownSkillIds().includes('land'));
  assert.deepEqual(RESERVED_NAME_ALLOW, {});
  assert.deepEqual(reservedNameProblems(), []);
});

/** One quiet global emit of the live tree into `<d>/<host>`. */
function emit(d, host) {
  const cfgDir = path.join(d, host);
  const w = process.stdout.write;
  const e = process.stderr.write;
  process.stdout.write = () => true;
  process.stderr.write = () => true;
  try {
    emitGlobalInto(host, { theme: 'neutral', out: path.join(d, `bundle-${host}`), cfgDir, footprint: 'full' });
  } finally { process.stdout.write = w; process.stderr.write = e; }
  return cfgDir;
}
const has = (...p) => fs.existsSync(path.join(...p));
const DESC = /^description: "Alias of land, removed in 6\.10\.0\."\r?$/m;

test('the emit skips `ship` on Claude Code and writes it as an alias everywhere else', async () => {
  await withSandbox('gsreserved-emit-', (d) => {
    const claude = emit(d, 'claude');
    assert.ok(has(claude, 'skills', 'land', 'SKILL.md'), 'claude: the land skill is missing');
    assert.ok(!has(claude, 'skills', 'ship'), 'claude: the reserved alias was written');
    const openclaude = emit(d, 'openclaude');
    assert.match(fs.readFileSync(path.join(openclaude, 'skills', 'ship', 'SKILL.md'), 'utf8'), DESC);
    const opencode = emit(d, 'opencode');
    assert.match(fs.readFileSync(path.join(opencode, 'command', 'ship.md'), 'utf8'), DESC);
    assert.ok(!has(opencode, 'skills', 'ship'), 'opencode: an alias is a command, never a skill');
    const bob = emit(d, 'bob');
    assert.match(fs.readFileSync(path.join(bob, 'commands', 'ship.md'), 'utf8'), DESC);
    assert.ok(!has(bob, 'skills', 'ship'), 'bob: an alias is a command, never a skill');
    const agy = emit(d, 'antigravity');
    assert.ok(has(agy, 'skills', 'land', 'SKILL.md') && !has(agy, 'skills', 'ship'), 'antigravity writes no alias');
  });
});
