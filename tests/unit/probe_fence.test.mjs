// The fence between a real host session and the real machine tier: `tests/helpers/probe_fence.mjs`
// and the `--start` baseline of `tests/shim_intact.mjs`. 2026-12-09, a skill-trigger probe on
// OpenCode wrote five invented facts and 202 gate-log lines into the operator's real
// `~/.config/geneseed/memory`, and no gate could see it.
//
// The env rows assert on the env a session is handed, never by observing a leak
// (`tests/helpers/sandbox.mjs` says why). The `shim_intact` rows run the real script against a
// sandboxed tier and a sandboxed temp root, so its baseline never lands beside the real one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { probeEnv, tierGrowth, tierSnapshot } from '../helpers/probe_fence.mjs';
import { cellEnv, withSandbox } from '../helpers/sandbox.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// What a real operator's shell may hold: a tier and a store elsewhere, their own learn model, a
// harness path, and a key spelt in another case (Windows keeps whatever case the parent used).
const REAL = {
  XDG_CONFIG_HOME: '/real/config', GENESEED_HOME: '/real/.geneseed', GENESEED_MEMORY: '/real/memory',
  GENESEED_LLM: 'my-model', Geneseed_Harness: '/real/harness', HOME: '/real/home', USERPROFILE: '/real/home', KEEP: 'kept',
};

test('probeEnv moves the tier, the store and the shim home into the sandbox, and turns usage and the user learn model off', async () => {
  await withSandbox('gs-fence-', (sb) => {
    const env = probeEnv(REAL, sb);
    // The tier resolves through XDG_CONFIG_HOME (`machineDir`); the learn plugin takes
    // GENESEED_MEMORY first; GENESEED_HOME is the shim home. All three inside the sandbox.
    assert.equal(env.XDG_CONFIG_HOME, path.join(sb, 'xdg'));
    assert.equal(env.GENESEED_MEMORY, path.join(sb, 'tier-memory'));
    assert.equal(env.GENESEED_HOME, path.join(sb, 'geneseed-home'));
    assert.equal(env.GENESEED_NO_USAGE, '1');
    // A user's learn model and harness path would reach a real install; gone in any case spelling.
    assert.deepEqual(Object.keys(env).filter((k) => /^geneseed_(llm|harness)$/i.test(k)), []);
    // HOME stays real (the hosts' logins live there); everything else passes through.
    assert.equal(env.HOME, '/real/home');
    assert.equal(env.KEEP, 'kept');
    // The OpenCode learn plugin ignores a GENESEED_MEMORY that is not an existing directory.
    for (const d of [env.XDG_CONFIG_HOME, env.GENESEED_MEMORY, env.GENESEED_HOME]) assert.ok(fs.statSync(d).isDirectory(), d);
  });
});

test('probeEnv under --ambient keeps the operator config dir and still fences the store', async () => {
  await withSandbox('gs-fence-', (sb) => {
    const env = probeEnv(REAL, sb, { ambient: true });
    // --ambient routes against the operator's own OpenCode config, which lives under XDG_CONFIG_HOME.
    assert.equal(env.XDG_CONFIG_HOME, '/real/config');
    assert.equal(env.GENESEED_MEMORY, path.join(sb, 'tier-memory'));
    assert.equal(env.GENESEED_HOME, path.join(sb, 'geneseed-home'));
    assert.equal(env.GENESEED_NO_USAGE, '1');
  });
});

test('tierGrowth names each new fact file and the gate-log lines gained, and nothing on a still tier', async () => {
  await withSandbox('gs-fence-', (tier) => {
    fs.mkdirSync(path.join(tier, 'memory'));
    fs.writeFileSync(path.join(tier, 'memory', 'old-fact.md'), 'x');
    fs.writeFileSync(path.join(tier, 'memory', '.gate-log.jsonl'), '{"a":1}\n');
    const before = tierSnapshot(tier);
    assert.deepEqual(tierGrowth(before, tierSnapshot(tier)), []);
    // An edit to an existing fact is not growth: a live curator rewrites facts all day.
    fs.writeFileSync(path.join(tier, 'memory', 'old-fact.md'), 'y');
    fs.writeFileSync(path.join(tier, 'memory', 'lint-before-commit.md'), 'invented');
    fs.appendFileSync(path.join(tier, 'memory', '.gate-log.jsonl'), '{"b":2}\n{"c":3}\n');
    // A fact under archive/ is a move, not a new fact: only the store's top level is counted.
    fs.mkdirSync(path.join(tier, 'memory', 'archive'));
    fs.writeFileSync(path.join(tier, 'memory', 'archive', 'retired.md'), 'old');
    assert.deepEqual(tierGrowth(before, tierSnapshot(tier)), [
      `new memory fact ${path.join('memory', 'lint-before-commit.md')}`,
      `2 new line(s) in ${path.join('memory', '.gate-log.jsonl')}`,
    ]);
  });
});

/** `tests/shim_intact.mjs` with a sandboxed home (so the tier and shim) and a sandboxed temp root. */
function shimIntact(sb, ...args) {
  const tmp = path.join(sb, 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const env = { ...cellEnv(path.join(sb, 'home')), TEMP: tmp, TMP: tmp, TMPDIR: tmp };
  return spawnSync(process.execPath, [path.join(ROOT, 'tests', 'shim_intact.mjs'), ...args], { env, encoding: 'utf8' });
}

test('shim_intact --start, then a fact and a gate-log line in the tier: the next run fails naming both', async () => {
  await withSandbox('gs-fence-', (sb) => {
    const mem = path.join(sb, 'home', '.config', 'geneseed', 'memory');
    fs.mkdirSync(mem, { recursive: true });
    assert.equal(shimIntact(sb, '--start').status, 0);
    fs.writeFileSync(path.join(mem, 'staging-db-read-only.md'), 'invented');
    fs.appendFileSync(path.join(mem, '.gate-log.jsonl'), '{"host":"opencode","decision":"created"}\n');
    const r = shimIntact(sb);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /new memory fact .*staging-db-read-only\.md/);
    assert.match(r.stderr, /1 new line\(s\) in .*\.gate-log\.jsonl/);
    // The baseline is consumed: the next run has nothing to compare, and no shim to read.
    const again = shimIntact(sb);
    assert.equal(again.status, 0, again.stdout + again.stderr);
  });
});

test('shim_intact --start over a still tier passes, and an unknown argument is refused', async () => {
  await withSandbox('gs-fence-', (sb) => {
    assert.equal(shimIntact(sb, '--start').status, 0);
    const r = shimIntact(sb);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // Fail closed: a typo must not run a check that compares nothing.
    assert.equal(shimIntact(sb, '--strat').status, 2);
  });
});

test('skill_triggers.mjs refuses --ambient on OpenCode before it emits or starts a session', () => {
  // Under --ambient OpenCode loads the operator's global plugins, and the learn plugin has no off
  // switch: it would distil on the operator's quota. PATH holds node alone, so a broken refusal
  // cannot reach a host, let alone a model.
  const env = { ...process.env, PATH: path.dirname(process.execPath) };
  for (const k of Object.keys(env)) if (k.toLowerCase() === 'path' && k !== 'PATH') delete env[k];
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tests', 'skill_triggers.mjs'), '--host', 'opencode', '--ambient', '--only', 'commit', '--runs', '1'],
    { env, encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /--ambient is refused on opencode/);
  assert.doesNotMatch(r.stdout, /cases pass/);
});

test('skill_triggers.mjs hands every session the fenced env and runs Claude with hooks off', () => {
  // The driver runs its probe on import, so its wiring is pinned in its text: the fence wraps
  // whatever any adapter prepares, and learn is off on Claude in both modes.
  const src = fs.readFileSync(path.join(ROOT, 'tests', 'skill_triggers.mjs'), 'utf8');
  assert.match(src, /probeEnv\(host\.prepare\(/);
  assert.match(src, /disableAllHooks: true/);
  assert.match(src, /delete cfg\.plugin;/);
});
