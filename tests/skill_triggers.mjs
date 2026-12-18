// DOES A SKILL'S DESCRIPTION ROUTE THE PROMPTS IT SHOULD — AND ONLY THOSE?
//
// Every other gate in `tests/` asks whether the bundle is well-formed. None asks whether a model
// handed the bundle would ever pick the skill. On a native-skills host the `description:`
// frontmatter is the only signal the model routes on (`skillDescription()`,
// `js/hosts/native.mjs`), and the defect it produces is silent: a skill that never fires looks
// exactly like a skill nobody needed. So this script asks a real model.
//
// IT EMITS A REAL BUNDLE AND ROUTES AGAINST ALL OF IT. `--emit <host> --footprint lean` (or `full`) into a
// sandbox, with the home variables moved there first (`cellEnv`) — the same isolation
// `tests/golden.mjs` relies on, for the same reason: an emit that reaches the real home rewrites
// the machine-wide shim. The bundle's hook wiring is removed before any session starts, because
// this measures routing, not the hooks, and a hook firing on a throwaway tree is a side effect
// with nothing to show for it.
//
// NO SESSION REACHES THE REAL MACHINE TIER, by construction. Every session's env goes through
// `probeEnv` (`tests/helpers/probe_fence.mjs`) in the body below, whatever the adapter returned:
// the memory store, the tier (`XDG_CONFIG_HOME`, except under `--ambient`) and the shim home move
// into the sandbox, and usage is off. Learn is off on each host: Claude runs every session with
// `disableAllHooks`, ambient included; OpenCode loses the bundle's plugins and any `plugin` entry
// in its config, and `--ambient` is refused there, because the operator's global plugins would load
// and the learn plugin has no off switch. HOME and USERPROFILE stay real, or neither host finds its
// login. The probe also snapshots the real tier at its start and compares at its end, and fails
// naming any memory fact file or gate-log line it gained. 2026-12-09: a run wrote five invented facts into the real store
// through OpenCode 2's shared service, before `--standalone`.
//
// EACH CASE IS A FRESH HEADLESS SESSION IN THAT TREE, a few read-only turns (`--turns`, default
// 4), stopped at the first skill call. Not one turn: the bundle's own AGENT.md opens every
// session by reading `context.json` and `user-rules.md`, and a one-turn budget spends itself on
// that ritual before any skill can load. The tree is also made to look like the project it would
// be installed into (a git repo with a `context.json`), or the ritual never ends. A case passes when the skill fired in at least half its valid runs and was supposed to, or in fewer than
// half and was not. The negatives are the half that matters: a description widened until every
// prompt matches passes every positive.
//
// A RUN THAT COULD NOT REACH A MODEL IS NOT A MISS (an HTTP 429 `result` with `is_error`, a
// timeout, a host that would not start). It would pass every negative and fail every positive, so
// it leaves the count: the verdict is over the valid runs, a case left with fewer than half its
// runs valid is INCONCLUSIVE (and fails the probe), and the summary names how many runs errored
// and why. The scoring is `tests/helpers/trigger_scoring.mjs`, covered by
// `tests/unit/skill_trigger_scoring.test.mjs`.
//
// ONE ADAPTER PER HOST (`HOSTS` below): what to emit, how to strip the hooks, how to launch the
// session, and which event in its JSON stream counts as "the skill fired". Only hosts that load
// skills natively are here.
//
//   claude    `claude -p --output-format stream-json --max-turns N`; fired = a `Skill` tool_use.
//   opencode  `opencode run --format json -m <provider/model>`; fired = a `skill` tool part with
//             `input.name`. There is no max-turns flag, so the session is killed after N steps,
//             or at the first skill call. Write tools are denied in the emitted
//             `opencode.json`; its bash rules are `ask`, and `ask` in a headless run is not a
//             refusal anyone is there to give.
//
// ISOLATED BY DEFAULT, so the operator's own plugins, skills and MCP servers are not in the
// session and cannot win the routing. Measured on the first Claude run: `commit` lost every case
// to a user plugin's `caveman-commit`, `debug` to `systematic-debugging` — true of that machine,
// and nothing the bundle's descriptions can fix. On OpenCode it matters more:
// `OPENCODE_CONFIG_DIR` is ADDITIVE, and with only that set the operator's filesystem MCP server
// was live and the agent listed a directory outside the sandbox. Isolation there is
// `XDG_CONFIG_HOME` moved into the sandbox, so the global config is never found, and
// `OPENCODE_DISABLE_CLAUDE_CODE` keeps OpenCode 2 from loading `~/.claude/skills` and
// `~/.claude/CLAUDE.md`. `~/.agents/skills` has no switch: the probe names it, and any skill there
// with the name of one under test, when it starts. The operator's `provider`
// block is copied into the sandbox config so the session can still reach a model; a key written
// inline there is replaced by an `{env:NAME}` reference, and a stored login stays in the data dir,
// which is not moved.
// `--ambient` drops the isolation, to answer the other question: does the bundle still route on
// THIS machine (Claude only: see above). Each host's built-in skills are present either way.
//
// HAND-RUN, NOT PART OF THE SUITE. It spends model calls on the operator's own login and is
// non-deterministic by construction (hence `--runs`). The score measures the description AND
// the model together: the same case can pass on one host and fail on another for either reason.
//
// USAGE:
//   node tests/skill_triggers.mjs                     every skill in the fixture, on Claude Code
//   node tests/skill_triggers.mjs --only commit,debug
//   node tests/skill_triggers.mjs --host opencode --model litellm/agent-llm
//   node tests/skill_triggers.mjs --runs 5 --jobs 4     (--jobs defaults per host: claude 4, opencode 1)
//   node tests/skill_triggers.mjs --footprint full   the full root file (default lean, the install default)
//   node tests/skill_triggers.mjs --ambient           against the operator's own setup too (Claude only)
//
// Cases: `tests/fixtures/skill_triggers.json`, `{ "<skill>": [{ "query", "should_trigger" }] }`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { ensureContextStub } from '../js/build/stubs.mjs';
import { probeEnv, tierGrowth, tierSnapshot } from './helpers/probe_fence.mjs';
import { cellEnv, makeSandbox } from './helpers/sandbox.mjs';
import { claudeScorer, opencodeScorer, scoreCase } from './helpers/trigger_scoring.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TIMEOUT_MS = 240_000;

const { values: opt } = parseArgs({
  options: {
    host: { type: 'string', default: 'claude' },
    only: { type: 'string' },
    runs: { type: 'string', default: '3' },
    model: { type: 'string' },
    jobs: { type: 'string' },
    turns: { type: 'string', default: '4' },
    footprint: { type: 'string', default: 'lean' },
    ambient: { type: 'boolean', default: false },
  },
});

/**
 * `spawn` without a shell cannot run an npm `.cmd` shim on Windows, and a shell would re-parse the
 * prompt. So resolve the real executable: `<name>.exe` on PATH, else the `.exe` an npm cmd-shim
 * points at (`"%dp0%\node_modules\...\<name>.exe"` — how `opencode` installs).
 */
function resolveBin(name) {
  if (process.platform !== 'win32') return name;
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    const exe = path.join(dir, `${name}.exe`);
    if (fs.existsSync(exe)) return exe;
    const shim = path.join(dir, `${name}.cmd`);
    if (!fs.existsSync(shim)) continue;
    const m = fs.readFileSync(shim, 'utf8').match(/"%dp0%\\([^"]+\.exe)"/);
    if (m) return path.join(dir, m[1]);
  }
  return name;
}

/**
 * Run `cmd`, feed each stdout JSON line to `onEvent` until it returns a verdict, then stop.
 *
 * An infrastructure failure is `{ error }`, never a miss: a miss PASSES every negative case, so a
 * session that could not start would score a clean sweep of them. Measured — the first OpenCode
 * run on Windows passed both negatives without a single model call.
 */
function session(cmd, args, { cwd, env }, onEvent) {
  return new Promise((resolve) => {
    // PWD too: OpenCode (Bun) takes its project directory from $PWD, not from the process cwd, and
    // a child inherits the parent's PWD — so without this it loads the config of wherever the
    // probe was launched from ("Model not found", or worse, the operator's own project).
    const child = spawn(resolveBin(cmd), args, { cwd, env: { ...env, PWD: cwd }, stdio: ['ignore', 'pipe', 'ignore'] });
    let buf = '';
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      resolve(v);
    };
    const timer = setTimeout(() => finish({ error: 'timeout' }), TIMEOUT_MS);
    child.stdout.on('data', (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        const v = onEvent(ev);
        if (v) return finish(v);
      }
    });
    child.on('error', (e) => finish({ error: `${cmd} did not start: ${e.code ?? e.message}` }));
    child.on('close', (code) => finish(code ? { error: `${cmd} exited ${code} with no verdict` } : { hit: false, other: null }));
  });
}

/** The installed OpenCode's major version, read once (`opencode --version` prints `v2.4.3` or `1.19.6`). */
let ocMajor;
function openCodeMajor() {
  if (ocMajor === undefined) {
    const v = spawnSync(resolveBin('opencode'), ['--version'], { encoding: 'utf8' }).stdout ?? '';
    ocMajor = Number(/(\d+)\.\d+/.exec(v)?.[1] ?? 0);
  }
  return ocMajor;
}

const HOSTS = {
  claude: {
    model: 'sonnet',
    jobs: 4,
    skillFile: (out, s) => path.join(out, '.claude', 'skills', s, 'SKILL.md'),
    prepare(out) {
      fs.rmSync(path.join(out, '.claude', 'settings.local.json'), { force: true });
      const env = { ...process.env, CLAUDE_STOP_HOOK_GUARD: '1' };
      delete env.CLAUDECODE;
      return env;
    },
    fired(query, want, out, env) {
      const args = ['-p', query, '--output-format', 'stream-json', '--verbose', '--max-turns', opt.turns,
        '--strict-mcp-config', '--model', opt.model, '--disallowedTools', 'Bash,Write,Edit,WebFetch',
        // Learn off, ambient included: user and project hooks do not run (a managed policy hook
        // still would). The routing does not depend on a hook.
        '--settings', JSON.stringify({ disableAllHooks: true }),
        ...(opt.ambient ? [] : ['--setting-sources', 'project'])];
      return session('claude', args, { cwd: out, env }, claudeScorer(want));
    },
  },

  opencode: {
    model: 'litellm/agent-llm',
    // Serial: two `opencode run` at once share one data-dir database, and one of them dies with
    // exit 1 and no event (measured at --jobs 2; clean at 1).
    jobs: 1,
    ambientLearns: 'the operator\'s global plugins load with their config, and the learn plugin has no '
      + 'off switch, so it would distil every session on your quota (2026-12-09: five invented facts).',
    skillFile: (out, s) => path.join(out, '.opencode', 'skills', s, 'SKILL.md'),
    prepare(out) {
      fs.rmSync(path.join(out, '.opencode', 'plugins'), { recursive: true, force: true });
      const cfgPath = path.join(out, 'opencode.json');
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      // Learn off: no plugin of the bundle's, by path or by config entry.
      delete cfg.plugin;
      // `task` too: a subagent is a second session this probe cannot see or stop.
      cfg.permission = { bash: 'deny', edit: 'deny', webfetch: 'deny', task: 'deny' };
      const env = { ...process.env };
      if (!opt.ambient) {
        const realCfg = path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'),
          'opencode', 'opencode.json');
        if (fs.existsSync(realCfg)) {
          const provider = JSON.parse(fs.readFileSync(realCfg, 'utf8')).provider;
          if (provider) cfg.provider = provider;
        }
        // A provider may carry its key inline (`options.apiKey`). Written into the sandbox, that key
        // outlived a run whose cleanup failed (2026-12-09: an orphan OpenCode 2 service held the
        // folder open). So the sandbox file names an environment variable, OpenCode's own
        // `{env:NAME}` form, and the key travels only in the session's environment.
        let k = 0;
        for (const p of Object.values(cfg.provider ?? {})) {
          const key = p?.options?.apiKey;
          if (typeof key !== 'string' || key.startsWith('{env:')) continue;
          const name = `GENESEED_PROBE_KEY_${k++}`;
          env[name] = key;
          p.options.apiKey = `{env:${name}}`;
        }
        // `XDG_CONFIG_HOME` moves into the sandbox in `probeEnv`, so the global config is never found.
        // OpenCode 2 also loads `~/.claude/skills`, and `~/.claude/CLAUDE.md` when it finds no global
        // AGENTS.md, which the moved config dir guarantees: the operator's own skills and harness
        // joined the session. It finds the home through the OS, so moving HOME/USERPROFILE does not
        // help (its log still watched the real folders); its own switch does.
        env.OPENCODE_DISABLE_CLAUDE_CODE = '1';
        // `~/.agents/skills` has no switch (none in 2.4.3's binary), so the isolation is partial there.
        // Say so, and name any skill under test that a same-named skill in that folder could answer.
        const agentsDir = path.join(os.homedir(), '.agents', 'skills');
        const theirs = fs.existsSync(agentsDir) ? fs.readdirSync(agentsDir) : [];
        if (theirs.length) {
          const clash = skills.filter((s) => theirs.includes(s));
          process.stderr.write(`[triggers] OpenCode still loads ${theirs.length} skill(s) from ${agentsDir}; ` +
            `no switch turns that off.${clash.length ? ` Same name as a skill under test: ${clash.join(', ')}; a hit there may be theirs.` : ''}\n`);
        }
        delete env.OPENCODE_CONFIG;
        delete env.OPENCODE_CONFIG_DIR;
        delete env.OPENCODE_CONFIG_CONTENT;
      }
      // An openai-compatible provider only serves the models it declares; declare the one asked for.
      const [prov, model] = opt.model.split('/');
      // With no `limit`, OpenCode asks for an output budget some backends refuse outright (Groq:
      // "max_tokens must be <= 16384"), so a model declared here gets a conservative one.
      if (cfg.provider?.[prov]?.models && model) {
        cfg.provider[prov].models[model] ??= { name: model, limit: { context: 128000, output: 8192 } };
      }
      fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
      return env;
    },
    fired(query, want, out, env) {
      // OpenCode 2 runs a session inside a shared background service unless `--standalone`. That
      // service outlived the probe, kept the sandbox open, and is not this run's environment. V1
      // has no such flag and refuses it.
      const own = openCodeMajor() >= 2 ? ['--standalone'] : [];
      return session('opencode', ['run', ...own, '--format', 'json', '-m', opt.model, query], { cwd: out, env },
        opencodeScorer(want, opt.turns));
    },
  },
};

const host = HOSTS[opt.host];
if (!host) throw new Error(`unknown --host "${opt.host}" (known: ${Object.keys(HOSTS).join(', ')})`);
// Learn off by construction: a host that cannot turn it off under --ambient does not run ambient.
if (opt.ambient && host.ambientLearns) {
  console.error(`--ambient is refused on ${opt.host}: ${host.ambientLearns}`);
  process.exit(2);
}
opt.model ??= host.model;
opt.jobs ??= String(host.jobs);
const RUNS = Number(opt.runs);
const all = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/skill_triggers.json'), 'utf8'));
const skills = opt.only ? opt.only.split(',') : Object.keys(all);

async function pool(tasks, n) {
  const results = new Array(tasks.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await tasks[i]();
    }
  }));
  return results;
}

const sb = makeSandbox('gs-triggers-');
let failed = 0;
const tierBefore = tierSnapshot();
try {
  const home = path.join(sb.path, 'home');
  const out = path.join(sb.path, 'out');
  fs.mkdirSync(home);
  // A kit skill (`debug`, `deck`, `council`…) ships only when its kit is on, and the default
  // build turns no kit on. So the build turns on every kit that holds a skill under test, read
  // from `src/kits/*.json`: a skill that moves into a kit later is still emitted, with no list
  // here to update. (Lot E moved `deck` into a kit, and the probe threw on it until this.)
  const kitsDir = path.join(ROOT, 'src', 'kits');
  const kits = fs.readdirSync(kitsDir).filter((f) => f.endsWith('.json'))
    .filter((f) => (JSON.parse(fs.readFileSync(path.join(kitsDir, f), 'utf8')).skills ?? []).some((s) => skills.includes(s)))
    .map((f) => f.slice(0, -'.json'.length));
  const emit = spawnSync(process.execPath, [path.join(ROOT, 'bin/build-driver.mjs'),
    '--theme', 'neutral', '--emit', opt.host, '--footprint', opt.footprint, '--out', out,
    ...(kits.length ? ['--kits', kits.join(',')] : [])],
  { env: cellEnv(home), encoding: 'utf8' });
  if (emit.status !== 0) throw new Error(`emit failed:\n${emit.stderr}`);
  // A project, not a bare folder: the bundle's session-start ritual reads `context.json` and
  // looks for the repo, and the Claude emit seeds neither. Without them the model spends its
  // turns hunting for both and never reaches a skill — measured, 6/12 against a folder.
  ensureContextStub(out);
  spawnSync('git', ['init', '-q'], { cwd: out });
  const env = probeEnv(host.prepare(out), sb.path, { ambient: opt.ambient });

  const cases = [];
  for (const skill of skills) {
    if (!all[skill]) throw new Error(`no cases for skill "${skill}" in the fixture`);
    if (!fs.existsSync(host.skillFile(out, skill))) throw new Error(`skill "${skill}" is not in the emitted bundle`);
    for (const c of all[skill]) cases.push({ skill, want: new RegExp(`^(?:[\\w-]+:)?${skill}$`), ...c });
  }
  const tasks = cases.flatMap((c) => Array.from({ length: RUNS }, () => () => host.fired(c.query, c.want, out, env)));
  const hits = await pool(tasks, Number(opt.jobs));

  // Errored runs (usage limit, timeout, a host that would not start) leave the count; a case with
  // too few valid runs left is INCONCLUSIVE and fails the probe — see `scoreCase`.
  const errorReasons = new Map();
  let errored = 0;
  let inconclusive = 0;
  cases.forEach((c, i) => {
    const runs = hits.slice(i * RUNS, (i + 1) * RUNS);
    const s = scoreCase(runs, c.should_trigger);
    for (const e of s.errors) { errored++; errorReasons.set(e, (errorReasons.get(e) ?? 0) + 1); }
    if (s.status !== 'pass') failed++;
    // The skill that won instead: "why did it not fire" is usually answered by a neighbour.
    const won = s.others.length ? `  [instead: ${s.others.join(', ')}]` : '';
    const err = s.errors.length ? `  [${s.errors.length} errored run(s)]` : '';
    if (s.status === 'inconclusive') {
      inconclusive++;
      console.log(`INCONCLUSIVE ${c.skill.padEnd(12)} ${s.valid}/${RUNS} valid runs ${c.query}${err}`);
      return;
    }
    console.log(`${s.pass ? 'PASS' : 'FAIL'} ${c.skill.padEnd(12)} ${s.hits}/${s.valid} want=${String(c.should_trigger).padEnd(5)} ${c.query}${won}${err}`);
  });
  console.log(`\n${cases.length - failed}/${cases.length} cases pass (${opt.host}, ${opt.model}, ${RUNS} runs, ${opt.footprint}, ${opt.ambient ? 'ambient' : 'isolated'})`);
  if (errored) {
    console.log(`${errored}/${cases.length * RUNS} runs errored and were not scored; ${inconclusive} case(s) inconclusive:`);
    for (const [why, n] of errorReasons) console.log(`  ${n} x ${why}`);
  }
} finally {
  sb.cleanup();
}
// A live session of the operator's may also write the tier during a long run: the lines name what
// grew, for the operator to judge, and the probe fails so it is not missed.
const grew = tierGrowth(tierBefore, tierSnapshot());
if (grew.length) {
  console.error(`
the real machine tier ${tierBefore.tier} grew during the probe:`);
  for (const g of grew) console.error(`  ${g}`);
  failed++;
}
process.exit(failed ? 1 : 0);
