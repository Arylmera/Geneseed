/**
 * Every skill a carrier names is installed on that host (review 2026-12-18, F17).
 *
 * A carrier sends the model to a skill by name: "the ship Skill", "the ownership and learn-mode
 * Skills", a link into the skills folder. On a host where that name is not installed the
 * sentence points at nothing. Antigravity did exactly that with learn-mode, which it dropped as a
 * user-only skill while its carrier still told the model to "follow learn-mode".
 *
 * The check runs over a fresh emit of each of the five project hosts. A name counts as a
 * reference only if it is a Geneseed skill name: a `src/skills` spec or folder, or a kit's
 * skill. That keeps English words ("the matching Skill", "every Skill") out, and it still catches
 * a Geneseed skill the host does not install. A name resolves when the host has it as a skill
 * (`<layer>/skills/<name>/SKILL.md`), a command (`commands/` on Bob, `command/` on OpenCode) or a
 * workflow (`<layer>/workflows/<name>.*`). The carrier is the host's carrier file plus its
 * overflow chunks (`<layer>/rules/geneseed*.md`).
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';

import { cellEnv, makeSandbox } from '../helpers/sandbox.mjs';
import { HOSTS } from '../../js/hosts/hosts.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const DRIVER = path.join(ROOT, 'bin', 'build-driver.mjs');
const SRC = path.join(ROOT, 'src');
const sb = makeSandbox('carrier-refs-');
after(() => sb.cleanup());

// The theme the emits use, and the words it writes for a skill. Read from the theme file, so a
// renamed word cannot make the scan match nothing.
const THEME = 'neutral';
const { SKILL, SKILLS } = JSON.parse(readFileSync(path.join(ROOT, 'themes', `${THEME}.json`), 'utf8'));

// The superpowers kit is off by default, and the carrier then names the official plugin's skills
// (`src/kits/superpowers/provider.md`): brainstorm, debug, plan, code-review and review-response.
// The plugin installs them, not Geneseed, so no host emit holds them.
const PROVIDER = ['brainstorm', 'debug', 'plan', 'code-review', 'review-response'];

/** Every Geneseed skill name: `src/skills/<name>.md`, `src/skills/<name>/`, a kit's `skills`. */
function skillUniverse() {
  const names = new Set();
  for (const e of readdirSync(path.join(SRC, 'skills'))) {
    if (e.startsWith('_')) continue;
    names.add(e.replace(/\.md$/, ''));
  }
  for (const f of readdirSync(path.join(SRC, 'kits')).filter((n) => n.endsWith('.json'))) {
    for (const s of JSON.parse(readFileSync(path.join(SRC, 'kits', f), 'utf8')).skills ?? []) names.add(s);
  }
  for (const p of PROVIDER) names.add(p);
  return names;
}

/** The carrier text of a project emit: the carrier file and its `rules/geneseed*.md` chunks. */
function carrierText(out, { projectMarker: layer, agentFile, carrierInLayer }) {
  const files = [carrierInLayer ? path.join(out, layer, agentFile) : path.join(out, agentFile)];
  const rules = path.join(out, layer, 'rules');
  if (existsSync(rules)) {
    for (const f of readdirSync(rules).sort()) if (/^geneseed.*\.md$/.test(f)) files.push(path.join(rules, f));
  }
  return files.map((f) => readFileSync(f, 'utf8')).join('\n');
}

/** Skill names the carrier text points at, filtered to the Geneseed universe. */
function namedSkills(text, universe) {
  const names = new Set();
  const word = '[a-z0-9][a-z0-9-]*';
  // "a Skill", "a and b Skills", "a, b, c and d Skills" (line breaks count as spaces).
  const list = new RegExp(`((?:${word},\\s+)*${word}(?:,?\\s+and\\s+${word})?)\\s+(?:${SKILLS}|${SKILL})\\b`, 'g');
  for (const m of text.matchAll(list)) {
    for (const n of m[1].split(/,\s+|\s+and\s+/)) names.add(n.trim());
  }
  for (const m of text.matchAll(/skills\/([a-z0-9][a-z0-9-]*)(?:\/SKILL)?\.md/g)) names.add(m[1]);
  return [...names].filter((n) => universe.has(n)).sort();
}

/** Whether `name` is a skill, command or workflow in this project emit. */
function resolves(out, layer, name) {
  const L = path.join(out, layer);
  if (existsSync(path.join(L, 'skills', name, 'SKILL.md'))) return true;
  if (existsSync(path.join(L, 'commands', `${name}.md`)) || existsSync(path.join(L, 'command', `${name}.md`))) return true;
  const wf = path.join(L, 'workflows');
  return existsSync(wf) && readdirSync(wf).some((f) => f.replace(/\.[^.]+$/, '') === name);
}

/** The carrier's names that do not resolve on this host, provider skills excepted. */
function dangling(out, row, universe) {
  return namedSkills(carrierText(out, row), universe)
    .filter((n) => !PROVIDER.includes(n) && !resolves(out, row.projectMarker, n));
}

const universe = skillUniverse();
const outOf = (host) => path.join(sb.path, host);

before(() => {
  const home = path.join(sb.path, 'home');
  mkdirSync(home, { recursive: true });
  for (const { host } of HOSTS) {
    const r = spawnSync(process.execPath, [DRIVER, '--emit', host, '--theme', THEME, '--out', outOf(host)],
      { cwd: ROOT, env: cellEnv(home), encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, `${host}: ${r.stdout}\n${r.stderr}`);
  }
});

test('the five project hosts are all covered', () => {
  // A host added to HOSTS joins the check by itself; one dropped from it must be a decision.
  assert.deepEqual(HOSTS.map((h) => h.host).sort(), ['antigravity', 'bob', 'claude', 'openclaude', 'opencode']);
});

test('the provider allow-list is the names provider.md writes', () => {
  // The allow-list is only safe while it holds exactly the plugin's skills: a name added here
  // without the plugin providing it would hide a real dangling reference.
  const provider = readFileSync(path.join(SRC, 'kits', 'superpowers', 'provider.md'), 'utf8');
  for (const p of PROVIDER) assert.match(provider, new RegExp(`\\b${p}\\b`), `${p} is not in provider.md`);
});

for (const row of HOSTS) {
  test(`${row.host}: every skill the carrier names resolves on the host`, () => {
    const out = outOf(row.host);
    const named = namedSkills(carrierText(out, row), universe);
    // The scan must find something to check: every carrier names learn-mode (the Ownership text
    // and the learning-mode line) and the land, rule and skill-forge skills. If the theme word or
    // the carrier wording changes, an empty scan would pass by itself.
    for (const n of ['learn-mode', 'land', 'rule', 'skill-forge']) assert.ok(named.includes(n), `${row.host}: ${n} not found in ${named}`);
    assert.deepEqual(dangling(out, row, universe), [], `${row.host}: carrier names skills the host does not install`);
  });
}

test('the check is red when a named skill is missing (antigravity without learn-mode)', () => {
  // The gate's own proof, kept: remove what F17 found missing and the check must name it.
  const row = HOSTS.find((h) => h.host === 'antigravity');
  const out = outOf('antigravity');
  const dir = path.join(out, row.projectMarker, 'skills', 'learn-mode');
  assert.ok(statSync(dir).isDirectory(), 'the emit must install learn-mode before it can be removed');
  rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(dangling(out, row, universe), ['learn-mode']);
});
