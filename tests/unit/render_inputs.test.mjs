// `RENDER_INPUTS` (`js/build/driver.mjs`) is the whole list of the user's files a global emit
// renders an owned file from.
//
// The rule these tests hold, stated once: on a rebuild, every file the emit READS from its config
// dir is either one the manifest owns (the emit's own output, re-read to compare or hash), a
// listed render input, or a row of NOT_INPUTS below with the reason its bytes reach no owned
// file. `diff` seeds only the listed inputs into the temp dir its `expected` render runs in, so a
// read nobody listed is the 6.8.0 Bob bug again: an install whose user edited that file reads as
// behind source after every rebuild. Both ways: a listed input the emit no longer reads fails too.
//
// Reads are seen through `fs.readFileSync`, which `readText` and every reader in the emit path
// go through (`syncBuiltinESMExports` reaches the named imports). The second emit is the one
// measured, because a first emit into an empty dir has nothing of the user's to read.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';

import { RENDER_INPUTS, emitGlobalInto } from '../../js/build/driver.mjs';
import { withStdoutSwallowed } from '../../js/inspect/diff.mjs';
import { makeSandbox, sandboxProcessHome, restoreProcessHome } from '../helpers/sandbox.mjs';

sandboxProcessHome();
test.after(() => { restoreProcessHome(); });

/** Read during a rebuild, and why the bytes reach no owned file: by host, `*` for every host. */
const NOT_INPUTS = {
  '*': {
    // The emit's own record of what it owned last time; `diff`'s render starts with none, as a first install does.
    '.geneseed-manifest.json': 'the previous manifest',
    // Its write is read back before the rename.
    '.geneseed-manifest.json.tmp': 'the manifest being written',
    // `migrateMemoryIndex` upgrades the user's memory store in place; no owned file is rendered from it.
    'memory/MEMORY.md': 'the memory index',
  },
  // A root file or host settings file holds a managed block or merged keys, never a manifest-owned path.
  opencode: { 'AGENTS.md': 'managed block', 'opencode.json': 'merged keys' },
  claude: { 'CLAUDE.md': 'managed block', 'settings.json': 'merged keys' },
  bob: { 'settings/settings.json': 'merged keys' },
  openclaude: { 'CLAUDE.md': 'managed block', 'settings.json': 'merged keys' },
  antigravity: { 'AGENTS.md': 'managed block', 'hooks.json': 'merged keys' },
};

/** The rels a rebuild of `host` reads from its config dir that its manifest does not own. */
function userReads(host) {
  const box = makeSandbox(`gs-inputs-${host}-`);
  const cfgDir = path.join(box.path, 'cfg');
  const go = () => withStdoutSwallowed(() => emitGlobalInto(host, {
    theme: 'neutral', footprint: 'lean', out: path.join(box.path, 'out'), cfgDir,
  }));
  const real = fs.readFileSync;
  const seen = new Set();
  try {
    go();
    fs.readFileSync = function spy(p, ...rest) {
      const abs = String(p);
      if (abs.startsWith(cfgDir + path.sep)) seen.add(path.relative(cfgDir, abs).split(path.sep).join('/'));
      return real.call(this, p, ...rest);
    };
    syncBuiltinESMExports();
    go();
  } finally {
    fs.readFileSync = real;
    syncBuiltinESMExports();
  }
  const manifest = JSON.parse(real(path.join(cfgDir, '.geneseed-manifest.json'), 'utf8'));
  const owned = new Set(manifest.owned);
  box.cleanup();
  return [...seen].filter((rel) => !owned.has(rel)).map((rel) => rel.replace(/\.\d+\.tmp$/, '.tmp')).sort();
}

for (const host of Object.keys(RENDER_INPUTS)) {
  test(`${host}: every user file a rebuild reads is a listed render input or a NOT_INPUTS row`, () => {
    const allowed = new Set([...RENDER_INPUTS[host], ...Object.keys(NOT_INPUTS['*']), ...Object.keys(NOT_INPUTS[host] ?? {})]);
    const reads = userReads(host);
    assert.deepEqual(reads.filter((rel) => !allowed.has(rel)), [],
      'read by the emit but listed nowhere: add it to RENDER_INPUTS if an owned file is rendered from it, else to NOT_INPUTS with the reason');
    assert.deepEqual(RENDER_INPUTS[host].filter((rel) => !reads.includes(rel)), [],
      'listed in RENDER_INPUTS but no longer read by the emit');
  });
}
