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
 *   3. A skill is checked on every host (it is written everywhere); an alias only on the hosts that
 *      write aliases. Antigravity writes none, so an alias named `plugin` passes there while a
 *      skill named `plugin` is refused.
 *   4. The allow-list goes both ways: an allowed name passes, and an entry that excuses nothing is
 *      itself a problem, so it cannot outlive the name.
 *   5. The live tree: red without the allow-list — `ship` is a skill, and Claude Code reserves it —
 *      and green with it. The next pull request renames `ship` and removes the entry.
 * Fixture trees live in a sandbox; the live tree is read, never written.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { knownSkillIds } from '../../js/build/source.mjs';
import { HOSTS } from '../../js/hosts/hosts.mjs';
import { ALIAS_HOSTS, RESERVED_SKILL_NAMES, reservedOn } from '../../js/hosts/reserved-names.mjs';
import { RESERVED_NAME_ALLOW, reservedNameProblems } from '../../js/inspect/checks-repo.mjs';
import { withSandbox } from '../helpers/sandbox.mjs';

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
      `[authoring] skills/alpha.md: alias 'steward' is reserved on claude ${CLAUDE_SRC} — the host's own 'steward' wins there; rename it`,
      `[authoring] skills/plugin.md: skill 'plugin' is reserved on antigravity ${AGY_SRC} — the host's own 'plugin' wins there; rename it`,
      `[authoring] skills/ship.md: skill 'ship' is reserved on claude ${CLAUDE_SRC} — the host's own 'ship' wins there; rename it`,
    ]);
    tree(d, { alpha: 'old-alpha', beta: null });
    assert.deepEqual(reservedNameProblems(d, {}), [], 'a clean tree reported a problem');
  });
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

test('the live tree: `ship` is red without the allow-list and green with it', () => {
  // Not an empty walk: the live tree has dozens of skills.
  assert.ok(knownSkillIds().length >= 40, `only ${knownSkillIds().length} skills were read`);
  assert.deepEqual(RESERVED_NAME_ALLOW, { claude: { ship: 'renamed to land in feat/rename-ship-to-land, which removes this entry' } });
  assert.deepEqual(reservedNameProblems(undefined, {}), [
    `[authoring] skills/ship.md: skill 'ship' is reserved on claude ${CLAUDE_SRC} — the host's own 'ship' wins there; rename it`,
  ]);
  assert.deepEqual(reservedNameProblems(), []);
});
