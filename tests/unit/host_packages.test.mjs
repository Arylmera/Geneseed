// EVERY NPM PACKAGE NAME A PAGE GIVES FOR A HOST IS THE ONE THE CANARY INSTALLS.
//
// `tests/helpers/host_packages.mjs` is the one home of those names; `tests/host_canary.mjs` installs
// from it. This reads the docs, the adapters, `js/`, `bin/`, `web/src/` and the README, finds every
// `@<scope>/<stem>` for a scoped host package, and requires it to be the home's name. The drift it
// ends: OpenClaude moved from `@gitlawb/openclaude` to `@twigpine/openclaude`, and four pages went on
// naming the frozen package (2026-12-18).
//
// The scope is free in the pattern, so a new scope nobody recorded is caught, not only the retired
// one. A retired name is allowed only on a line that also names its successor: the install guide's
// migration sentence. `@opencode/cli` is not scanned: its stem `cli` names many unrelated packages
// (`@vue/cli`), so a free-scope pattern would flag them.
//
// No network: the files are read from the working tree, listed by `git ls-files`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { HOST_PACKAGES, RETIRED_HOST_PACKAGES } from '../helpers/host_packages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCANNED = ['docs', 'adapters', 'js', 'bin', 'web/src', 'README.md'];
const STEMS = Object.values(HOST_PACKAGES).filter((p) => p.startsWith('@') && !p.endsWith('/cli'))
  .map((p) => p.split('/')[1]);

/** Every `@scope/stem` in `text` for a scanned stem, as `{ name, line }`. */
function mentions(text) {
  const out = [];
  const re = new RegExp(`@[A-Za-z0-9._-]+/(?:${STEMS.join('|')})(?![A-Za-z0-9_-])`, 'g');
  text.split(/\r?\n/).forEach((line) => {
    for (const m of line.matchAll(re)) out.push({ name: m[0], line });
  });
  return out;
}

/** Why a mention is wrong, or null. */
function problemOf({ name, line }) {
  const stem = name.split('/')[1];
  const current = Object.values(HOST_PACKAGES).find((p) => p.split('/')[1] === stem);
  if (name === current) return null;
  const successor = RETIRED_HOST_PACKAGES[name];
  if (successor && line.includes(successor)) return null;
  return successor ? `names retired ${name} without its successor ${successor}` : `names ${name}, not ${current}`;
}

test('the stems scanned are openclaude and claude-code', () => {
  // Written out so a home edit that empties the scan (a stem renamed to `cli`) turns this red.
  assert.deepEqual(STEMS.sort(), ['claude-code', 'openclaude']);
});

test('the rule, row by row', () => {
  const rows = [
    // The current name passes.
    ['install with `npm install -g @twigpine/openclaude`', []],
    // The retired name alone sends a user to 0.32.0.
    ['(`@gitlawb/openclaude`, binary `openclaude`)', ['names retired @gitlawb/openclaude without its successor @twigpine/openclaude']],
    // The retired name beside its successor is the migration sentence.
    ['npm uninstall -g @gitlawb/openclaude && npm install -g @twigpine/openclaude', []],
    // A scope nobody recorded is caught too.
    ['npm i @someone/openclaude', ['names @someone/openclaude, not @twigpine/openclaude']],
    // A platform sub-package is not the host package: the lookahead stops at `-`.
    ['@anthropic-ai/claude-code-win32-x64', []],
  ];
  for (const [line, want] of rows) {
    assert.deepEqual(mentions(line).map(problemOf).filter(Boolean), want, line);
  }
});

test('no tracked page names a host package other than the one the canary installs', () => {
  const files = execFileSync('git', ['ls-files', '--', ...SCANNED], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter((f) => /\.(?:md|mjs|js|jsx|ts|tsx|json|html)$/.test(f));
  // An empty listing would pass by walking nothing: the scan must see the docs.
  assert.ok(files.length > 100, `only ${files.length} files listed`);
  const found = [];
  const problems = [];
  for (const f of files) {
    const abs = path.join(ROOT, f);
    if (!fs.existsSync(abs)) continue;
    for (const m of mentions(fs.readFileSync(abs, 'utf8'))) {
      found.push(m.name);
      const p = problemOf(m);
      if (p) problems.push(`${f}: ${p}`);
    }
  }
  // The install guide and the adapter README name the package: a scan that finds none is blind.
  assert.ok(found.includes(HOST_PACKAGES.openclaude), `no page names ${HOST_PACKAGES.openclaude}`);
  assert.deepEqual(problems, []);
});
