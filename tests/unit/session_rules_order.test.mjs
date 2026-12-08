/**
 * The user-rules layers under the session budget (review B1): the project layer, which wins on
 * conflict, is kept whole first, then the host layer, and the SHARED layer's tail is cut first.
 *
 * WHY. `renderPayload` concatenated the layers shared → host → project and capped from the tail,
 * so the project layer was cut first: on a sub-agent only its title survived, and on SessionStart
 * it was an eager doc, listed lazy whenever the session files filled the budget. The lazy listing
 * also held back a fixed 1 500 characters while the real listing used about 230.
 *
 * Each row writes a global Claude install (`.geneseed-emit` says `claude-global`, so the machine
 * tier is read), the tier's rules, the install's rules and the repo root's rules, then runs
 * `context` in process for one event. The expectations, in words:
 *   - the layers print in the order shared, host, project (a narrower rule reads after the rule
 *     it narrows);
 *   - `whole` names the layers printed in full;
 *   - `cutAt` names the one layer whose tail is cut: it keeps its first line and loses its last,
 *     and the cut line names that layer's file to read on demand;
 *   - `left` names the layers printed not at all, each named by a `not injected` line;
 *   - the payload, line ends as written, stays within OUTPUT_BUDGET; on Antigravity the JSON
 *     line does, plus its line end counted as two.
 * `minChars` is a floor on the rendered text: a sub-agent gets no project docs, so the listing
 * needs nothing and the rules get the 1 500 characters a fixed reserve used to hold back. The old
 * reserve capped that text's cost at 9 000 - 1 500 = 7 500, so its length stayed under 7 500.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { OUTPUT_BUDGET, cmdContext } from '../../js/hosts/hooks-context.mjs';
import { sharedPaths } from '../../js/lib/machine-dir.mjs';
import { makeSandbox, restoreProcessHome, sandboxProcessHome } from '../helpers/sandbox.mjs';

/** `n` distinct lines of about 70 characters, tagged so a line names its layer and position. */
const body = (tag, n) => Array.from({ length: n }, (_, i) => `- ${tag} rule ${String(i + 1).padStart(3, '0')}: keep this line, it is a standing rule.`).join('\n');
const first = (text) => text.split('\n')[0];
const last = (text) => text.split('\n').at(-1);

const ROWS = [
  { name: 'SessionStart: three layers over budget, the shared tail is cut',
    event: 'SessionStart', shared: body('SHARED', 200), hostRules: body('HOST', 20), project: body('PROJECT', 40),
    whole: ['host', 'project'], cutAt: 'shared', left: [] },
  { name: 'SubagentStart: three layers over budget, the shared tail is cut',
    event: 'SubagentStart', shared: body('SHARED', 200), hostRules: body('HOST', 20), project: body('PROJECT', 40),
    whole: ['host', 'project'], cutAt: 'shared', left: [], minChars: OUTPUT_BUDGET - 1500 },
  { name: 'Antigravity SessionStart: the same order inside the JSON document',
    event: 'SessionStart', on: 'antigravity', shared: body('"SHARED"', 200), hostRules: body('HOST', 20), project: body('PROJECT', 40),
    whole: ['host', 'project'], cutAt: 'shared', left: [] },
  { name: 'SubagentStart: the project layer alone over budget keeps its head, the others are left out',
    event: 'SubagentStart', shared: body('SHARED', 20), hostRules: body('HOST', 20), project: body('PROJECT', 200),
    whole: [], cutAt: 'project', left: ['shared', 'host'] },
];

/** `fn(t)` with a sandboxed home, a global install `cfg`, the tier moved into the sandbox, and a repo. */
function withInstall(emit, fn) {
  const sb = makeSandbox('gs-rules-order-');
  sandboxProcessHome();
  const prev = ['GENESEED_ROOT', 'GENESEED_WIKI', 'GENESEED_CONTEXT'].map((v) => [v, process.env[v]]);
  const cfg = path.join(sb.path, 'cfg');
  const repo = path.join(sb.path, 'repo');
  for (const dir of [cfg, repo]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(cfg, '.geneseed-emit'), `${emit}\n`);
  process.env.GENESEED_ROOT = repo;
  delete process.env.GENESEED_WIKI;
  delete process.env.GENESEED_CONTEXT;
  try { return fn({ cfg, repo, tierRules: sharedPaths().rules }); } finally {
    for (const [v, val] of prev) { if (val === undefined) delete process.env[v]; else process.env[v] = val; }
    restoreProcessHome();
    sb.cleanup();
  }
}

/** `[raw stdout, stdout with line ends folded]`. */
function run(args) {
  const w = process.stdout.write.bind(process.stdout);
  const ew = process.stderr.write.bind(process.stderr);
  let out = '';
  process.stdout.write = (c) => { out += c; return true; };
  process.stderr.write = () => true;
  try {
    assert.equal(cmdContext(args), 0);
    return [out, out.replace(/\r\n/g, '\n')];
  } finally {
    process.stdout.write = w;
    process.stderr.write = ew;
  }
}

for (const row of ROWS) {
  test(row.name, () => {
    const host = row.on || null;
    withInstall(host ? 'antigravity-global' : 'claude-global', ({ cfg, repo, tierRules }) => {
      const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${text}\n`); };
      const hostText = row.hostRules;
      put(tierRules, row.shared);
      put(path.join(cfg, 'user-rules.md'), hostText);
      put(path.join(repo, 'user-rules.md'), row.project);
      put(path.join(repo, 'docs', 'guide.md'), '# Guide\n');
      const [raw, folded] = run({ root: cfg, event: row.event, ...(host ? { host, cwd: repo } : {}) });
      let text = folded;
      if (host) {
        assert.ok(raw.length + 1 <= OUTPUT_BUDGET, `the JSON line is ${raw.length} chars`);
        text = JSON.parse(folded).injectSteps[0].systemMessage.systemMessage;
      } else if (row.event === 'SubagentStart') {
        assert.ok(raw.length + 1 <= OUTPUT_BUDGET, `the JSON line is ${raw.length} chars`);
        text = JSON.parse(folded).hookSpecificOutput.additionalContext;
      } else {
        assert.ok(raw.length <= OUTPUT_BUDGET, `the payload is ${raw.length} chars`);
      }
      if (row.minChars) assert.ok(text.length > row.minChars, `the text is ${text.length} chars, the reserve was not given back`);

      const layers = {
        shared: { head: '----- user-rules.md (shared) -----', text: row.shared, abs: tierRules },
        host: { head: `----- user-rules.md (host: ${host || 'claude'}) -----`, text: hostText, abs: path.join(cfg, 'user-rules.md') },
        project: { head: '----- user-rules.md -----', text: row.project, abs: path.join(repo, 'user-rules.md') },
      };
      for (const name of row.whole) {
        assert.ok(text.includes(`${layers[name].head}\n${layers[name].text}\n\n`), `${name} is not whole:\n${text}`);
      }
      const cut = layers[row.cutAt];
      assert.ok(text.includes(`${cut.head}\n${first(cut.text)}\n`), `${row.cutAt} lost its head:\n${text}`);
      assert.ok(!text.includes(last(cut.text)), `${row.cutAt} kept its tail`);
      assert.ok(text.includes(`\n[context] truncated (session budget) — read ${cut.abs} on demand\n`), `no cut line names ${cut.abs}:\n${text}`);
      for (const name of row.left) {
        assert.ok(!text.includes(layers[name].head), `${name} was printed`);
        assert.ok(text.includes(`[context] user-rules.md not injected (session budget) — read ${layers[name].abs} on demand`), `${name} is not named:\n${text}`);
      }
      const printed = ['shared', 'host', 'project'].filter((n) => !row.left.includes(n)).map((n) => text.indexOf(`${layers[n].head}\n`));
      assert.deepEqual(printed, [...printed].sort((a, b) => a - b), 'the layers print out of order');
      // The project file is a rules layer now, never an eager doc or a lazy entry as well.
      assert.ok(!text.includes('  - user-rules.md'), `the project rules are listed lazy too:\n${text}`);
    });
  });
}
