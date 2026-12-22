// `tests/test_claude.py` — the Claude Code host emit: `ClaudeEmitTests`, `ClaudeSafetyTests`,
// `ClaudeActivationTests`, `InstallTargetsTests`, `GitGateRootTests`,
// `RebuildAllTests` and `ProjectBypassesGlobalTests`.
//
// THE SEAM IS THE SAME ONE THE REFERENCE USES, which is unusual for this port and worth saying:
// `build.emit_claude_global(theme, cfg=…)` and `build.emit_claude(theme, out, root)` are direct
// calls with the target passed IN, and `bin/build-driver.mjs` exports `emitGlobalInto(host, …)` /
// `emitProjectInto(host, …)` with the same shape for the same reason — `js/inspect/diff.mjs`,
// `js/inspect/doctor.mjs` and `js/web/actions.mjs` all need to render a host into a directory they name.
// So nothing here needs a child process, a copied checkout or a redirected home to reach the
// emit; §3.2's child-emit fixture is for the verbs that DISCOVER their target, and these do not.
//
// WHAT DOES NEED THE HOME SANDBOX is the part of the emit that ignores `cfgDir` entirely: the
// hook-shim writer targets the ENVIRONMENT's home, so without `sandboxProcessHome()` running
// this file rewrites the developer's machine-wide shim — silently, because an unchanged body
// takes the fast path and not even the mtime moves. That is the reference's `setUpModule` and it
// is ported literally.
//
// `_geneseed_cmds` IS NOT A LITERAL, AND THE REFERENCE EXPLAINS WHY AT LENGTH: these tests used
// to grep for `harness.py`, which the emitted command stopped containing the moment hooks moved
// behind the shim. The three `assertTrue` sites would have failed loudly — but the `assertFalse`
// sites would have started passing VACUOUSLY, certifying "hooks removed" for hooks that were
// never removed. Keying off the production marker tuple (`GENESEED_HOOK_SNIFF`) is what stops a
// future change to the emitted shape from hollowing these out again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

import { emitGlobalInto, emitProjectInto } from '../../js/build/driver.mjs';
import { rebuildAll } from '../../js/build/generate.mjs';
import { cmdMigrate, hookSettingsFile } from '../../js/maintain/migrate.mjs';
import {
  cmdContext, discoverContext, SEED_SHA256, SESSION_FILES, sessionFiles, sessionStartSize,
  CURATE_NUDGE, memoryNudge, RULES_PREAMBLE_SHA256, withoutRuleSources,
} from '../../js/hosts/hooks-context.mjs';
import {
  GLOBAL_MANIFEST, VERSION_MARKER, HOSTS, claudeConfigDir, opencodeConfigDir, bobConfigDir,
  openclaudeConfigDir, globalHookStandingDown,
} from '../../js/hosts/hosts.mjs';
import { BOB_RULES_STUB, SESSION_SEEDS } from '../../js/build/stubs.mjs';
import { sharedPaths } from '../../js/lib/machine-dir.mjs';
import { uninstallGlobal } from '../../js/maintain/uninstall.mjs';
import { installDeactivate, installReactivate } from '../../js/maintain/deactivate.mjs';
import {
  doctrinesOfDir, excludedRulesOfDir, installState, installTargets, manifestIsClaude,
} from '../../js/hosts/installs.mjs';
import { GENESEED_HOOK_SNIFF } from '../../js/hosts/settings-core.mjs';
import { hookGroups } from '../../js/hosts/settings-groups.mjs';
import { mergeClaudeSettings } from '../../js/hosts/settings-claude.mjs';
import { hookRunnerEntry, hookShimPath, hookPrefix } from '../../js/hosts/shim.mjs';
import { ROOT } from '../../js/build/source.mjs';
import { writeWiredInstall } from '../helpers/wired_install.mjs';
import {
  makeSandbox, homeOverrides, sandboxProcessHome, restoreProcessHome,
} from '../helpers/sandbox.mjs';

sandboxProcessHome();
test.after(() => { restoreProcessHome(); });

function withDir(fn) {
  const sb = makeSandbox('gs-claude-');
  try { return fn(sb.path); } finally { sb.cleanup(); }
}

/** `contextlib.redirect_stdout` — every emit narrates, and none of it is under test here. */
function captured(fn) {
  const outw = process.stdout.write.bind(process.stdout);
  const errw = process.stderr.write.bind(process.stderr);
  process.stdout.write = () => true;
  process.stderr.write = () => true;
  try { return fn(); } finally {
    process.stdout.write = outw;
    process.stderr.write = errw;
  }
}

const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const readJson = (...p) => JSON.parse(read(...p));

/**
 * `Path.read_text` — universal newlines. `writeText` translates `\n` to `os.linesep`, so an
 * emitted file really is CRLF on Windows and a comparison against a `\n` source literal fails
 * here where it passes in the reference. Only used where the whole text is the assertion.
 */
const readTextPy = (p) => fs.readFileSync(p, 'utf8').split('\r\n').join('\n');

const globalEmit = (host, out, cfgDir) => captured(
  () => emitGlobalInto(host, { theme: 'neutral', out, cfgDir, footprint: 'full' }));
const projectEmit = (host, out, root, doctrines = null) => captured(
  () => emitProjectInto(host, { theme: 'neutral', out, root, footprint: 'full', doctrines }));

/** `_hook_cmds` — every hook command in a settings file, across every event and group. */
const hookCmds = (settings) => Object.values(settings.hooks ?? {})
  .flatMap((ev) => ev.flatMap((g) => g.hooks.map((h) => h.command)));

/** `_geneseed_cmds` — recognised the way PRODUCTION recognises them. See the header. */
const geneseedCmds = (settings) => hookCmds(settings)
  .filter((c) => GENESEED_HOOK_SNIFF.some((m) => c.includes(m)));

// ---------------------------------------------------------------------------------------------
// `ClaudeEmitTests`

/** The git gate WITH its process-5 consent branch — `--no-consent` leaves only Law IV. */
const consentGate = (c) => c.includes('git-gate') && !c.includes('--no-consent');

test('the global emit writes the Claude layout, and its hooks name the shim not this checkout', () => {
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    globalEmit('claude', path.join(d, 'bundle'), cfg);

    // CLAUDE.md carries a managed block, which is what Claude auto-loads.
    const cm = read(cfg, 'CLAUDE.md');
    assert.ok(cm.includes('<!-- BEGIN GENESEED -->'), 'no managed block in CLAUDE.md');
    assert.ok(cm.includes('<!-- END GENESEED -->'));

    // Agents use the Claude subagent schema — name/description and nothing from OpenCode's.
    const reviewer = read(cfg, 'agents', 'reviewer.md');
    assert.ok(reviewer.includes('name: reviewer'), reviewer.slice(0, 200));
    for (const foreign of ['mode: subagent', 'color:', 'permission:']) {
      assert.ok(!reviewer.includes(foreign), `the Claude agent carries OpenCode's ${foreign}`);
    }
    // A read-only agent gets Claude's ALLOWLIST (`tools:`), one line, written out for each kind
    // of spec. With `tools:` alone Claude Code grants the listed tools and nothing else: no MCP
    // server (a server is granted only by naming it), no `Agent`/`Task` (a read-only agent that
    // can dispatch can spawn a writer), no `Skill` (a forked skill runs in an agent of its own),
    // no write tool, no session tool. Always granted: `Read, Grep, Glob`. The bash marker adds the
    // two shells, `Bash` and `PowerShell` (the Windows one). `disallowedTools` is not written
    // beside it: both set, the denylist applies first, so it would only cost bytes.
    const line = (name, key) => read(cfg, 'agents', `${name}.md`).match(new RegExp(`^${key}: .*$`, 'm'))?.[0];
    // skeptic: no marker.
    assert.equal(line('skeptic', 'tools'), 'tools: Read, Grep, Glob');
    // explorer: the bash marker adds the two shells, and never the dispatch.
    assert.equal(line('explorer', 'tools'), 'tools: Read, Grep, Glob, Bash, PowerShell');
    // researcher, the one seat with the webfetch marker, keeps a DENYLIST: it must reach every MCP
    // server on the machine (Geneseed does not manage them), and `tools:` takes no wildcard over all
    // servers (docs `sub-agents`: `mcp__github__*` grants one server; `mcp__*` is listed for
    // `disallowedTools` only). Its safety denies: the write tools, the dispatch, `Skill`, the shells,
    // then the COST list every writer carries too (`cost`, below).
    const cost = 'Artifact, ArtifactComments, ArtifactData, Workflow, SendUserFile, ReportFindings, '
      + 'SearchPlugins, SuggestPluginInstall, SuggestSkills, ListAgents, DesignSync, SendToProject, '
      + 'SendToProjectContext, ScheduleWakeup, CronCreate, CronDelete, CronList, RemoteTrigger, '
      + 'PushNotification, mcp__claude_ai_Claude_Docs, mcp__visualize, mcp__ccd_session, '
      + 'mcp__ccd_session_mgmt, mcp__ccd_turn, mcp__ccd_pr, mcp__terminal';
    assert.equal(line('researcher', 'disallowedTools'),
      `disallowedTools: Write, Edit, NotebookEdit, Agent, Task, Skill, Bash, PowerShell, Monitor, ${cost}`);
    assert.equal(line('researcher', 'tools'), undefined);
    // Every agent this emit ships. A read-only seat (its spec says "Read-only"; the kit seats are
    // listed too, though this emit carries only the default ones) other than the researcher: its
    // allowlist holds only the five tools above, never a dispatch, write, session or MCP tool, and
    // it carries neither `disallowedTools` nor `memory:` (memory makes Claude Code add Read, Write
    // and Edit to an allowlist). Every read-only seat, the researcher included, carries the line
    // that tells it to follow a skill by reading its SKILL.md, since it has no Skill tool (the
    // shared footer `src/agents/_self-improvement.md` holds it). Any other agent is a writer and
    // keeps the denylist.
    const ALLOWED = new Set(['Read', 'Grep', 'Glob', 'Bash', 'PowerShell']);
    const READONLY = new Set(['advocate', 'architect', 'empiricist', 'explorer', 'framer', 'historian',
      'operator', 'performance', 'pragmatist', 'react-reviewer', 'researcher', 'reviewer', 'rule-curator', 'security',
      'skeptic', 'spring-reviewer', 'spring-security', 'steward', 'user-advocate', 'visionary']);
    const SKILL_LINE = 'With no Skill tool, follow a skill such as `test-gates` by reading its `SKILL.md` with Read';
    const shipped = fs.readdirSync(path.join(cfg, 'agents')).map((f) => f.replace(/\.md$/, ''));
    assert.equal(shipped.filter((s) => READONLY.has(s)).length, 10, shipped.join(' '));
    for (const seat of shipped) {
      const text = read(cfg, 'agents', `${seat}.md`);
      const head = text.split(/^---\s*$/m)[1].replace(/^description: .*$/m, '');
      if (!READONLY.has(seat)) {
        assert.match(head, /^disallowedTools: /m, seat);
        assert.doesNotMatch(head, /^tools: /m, seat);
        continue;
      }
      assert.ok(text.replace(/\r?\n/g, ' ').includes(SKILL_LINE), `${seat} lacks the skill-by-Read line`);
      if (seat === 'researcher') continue;
      const tools = line(seat, 'tools')?.slice('tools: '.length).split(', ') ?? [];
      assert.ok(tools.length >= 3, `${seat} has no allowlist`);
      for (const t of tools) assert.ok(ALLOWED.has(t), `${seat} is granted ${t}`);
      assert.doesNotMatch(head, /mcp__|Agent|Task|Write|Edit|Artifact|Workflow|SendToProject|Skill/, seat);
      assert.doesNotMatch(head, /^(disallowedTools|memory):/m, seat);
    }
    // tester and developer write: no allowlist, and the COST denylist, the same on every writer:
    // session-only tools whose schemas an agent would carry on every turn (artifacts, workflows,
    // user cards, scheduling, cross-session messaging, the desktop app's own MCP servers).
    // `SendMessage`, `Agent`, `Skill`, `ToolSearch` and every other MCP server stay.
    for (const writer of ['tester', 'developer']) {
      assert.equal(line(writer, 'disallowedTools'), `disallowedTools: ${cost}`);
      assert.equal(line(writer, 'tools'), undefined, writer);
    }

    // THE HOOK PATH IS THE POINT OF THE CLASS. A hook's cwd is the user's project, so nothing
    // relative resolves — it must be absolute, and it must be the STABLE SHIM rather than this
    // checkout, or the emitted config stops working the moment the checkout moves. Both halves,
    // so neither can regress on its own.
    const s = readJson(cfg, 'settings.json');
    const gen = geneseedCmds(s);
    assert.ok(gen.length > 0, 'no Geneseed hook was emitted at all');
    const shim = String(hookShimPath());
    assert.ok(gen.every((c) => c.includes(shim)), `a hook does not go through the shim: ${gen}`);
    assert.ok(!gen.some((c) => c.includes(String(ROOT))),
      `emitted hooks still name the checkout: ${gen}`);

    // Foreman's depth, main → worker → sub-worker, is armed in Claude Code's own setting, and
    // the manifest records the pair so uninstall can take exactly that back.
    // The learn model is NOT in the settings env (O13): `--learn` defaults to light, Haiku on Claude Code, and rides
    // in the learn hook's own command as `--learn-model haiku`; the manifest records the command it gives.
    const wired = { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '2' };
    assert.deepEqual(s.env, wired);
    assert.deepEqual(readJson(cfg, GLOBAL_MANIFEST).managed.settings_env, wired);
    assert.ok(hookCmds(s).filter((c) => c.includes(' learn ')).every((c) => c.includes(' --learn-model haiku ')),
      'every learn hook carries the model');
    assert.equal(readJson(cfg, GLOBAL_MANIFEST).managed.learn_command, 'claude -p --model haiku');

    // No `cat AGENT.md` at global scope, and the plugins dir is never written.
    assert.ok(!hookCmds(s).some((c) => c.includes('cat AGENT.md')));
    assert.ok(!fs.existsSync(path.join(cfg, 'plugins')));
  });
});

test('the project CLAUDE.md carries no dead per-row skill link', () => {
  // The native layer writes each skill as a FOLDER (`skills/<name>/SKILL.md`), so a per-row
  // `skills/<name>.md` href is always dead. The regression is the PREFIXED form
  // (`.claude/skills/<name>.md`) that the link rule used to miss by anchoring on a bare prefix.
  // Claude declares `native_catalog`, so the tables themselves are replaced by a pointer and
  // there are no rows left to de-link — the dead-link claim is what this test is for, and the
  // row assertions live on in the Bob test below, Bob still keeping the tables.
  withDir((d) => {
    projectEmit('claude', path.join(d, 'Harness'), d);
    const cm = read(d, 'CLAUDE.md');
    assert.doesNotMatch(cm, /\]\([^)]*(?:agents|skills)\/[A-Za-z0-9_-]+\.md\)/);
    assert.ok(!cm.includes('| brainstorm |'), 'Claude grew a capability table again');
    assert.ok(cm.includes('that list is the catalogue'),
      'the native-catalog pointer is gone, so the absent table above proves nothing');
  });
});

test("Bob's AGENTS.md carries no dead link, keeps the Agents rows and drops the Skills rows", () => {
  // The same link rule against the `.bob/…` prefixed form — and the counterpart that gives the
  // test above its meaning. Bob's catalogue flag is SPLIT: it reads `.bob/skills` natively (the
  // §4 table would be a second copy of a catalogue it already has) but has no agents directory,
  // so the §3 table is its only agent catalogue and must still be written. An emit that had
  // simply stopped writing capability tables would satisfy "no dead link" everywhere and be
  // caught only here, on the agents rows.
  withDir((d) => {
    projectEmit('bob', path.join(d, 'Harness'), d);
    const am = read(d, 'AGENTS.md');
    assert.doesNotMatch(am, /\]\([^)]*(?:agents|skills)\/[A-Za-z0-9_-]+\.md\)/);
    assert.ok(am.includes('| reviewer |'), 'Bob lost its Agents rows — its only agent catalogue');
    assert.ok(!am.includes('| brainstorm |'), 'Bob ships the Skills table on top of its native catalogue');
    assert.ok(am.includes('that list is the catalogue'), 'the Skills pointer is missing');
  });
});

test('a skill is byte-identical across the Claude and OpenCode global emits', () => {
  // The hosts differ in their WIRING, never in the content they carry. A renderer that grew a
  // host-conditional inside the skill body would be invisible to either host's own tests. `commit` links no
  // superpowers-kit skill: with the kit off, a link to one is the one deliberate host difference (the plugin's spelling).
  withDir((d) => {
    const claudeCfg = path.join(d, 'dotclaude');
    const openCfg = path.join(d, 'dotopencode');
    globalEmit('claude', path.join(d, 'b-claude'), claudeCfg);
    globalEmit('opencode', path.join(d, 'b-opencode'), openCfg);
    const a = path.join(claudeCfg, 'skills', 'commit', 'SKILL.md');
    const b = path.join(openCfg, 'skills', 'commit', 'SKILL.md');
    assert.ok(fs.existsSync(a) && fs.existsSync(b), 'one of the two hosts never wrote the skill');
    assert.equal(fs.readFileSync(a, 'utf8'), fs.readFileSync(b, 'utf8'));
  });
});

test('a user-only skill renders disable-model-invocation; an ordinary one does not', () => {
  // The marker is `<!-- invocation: user -->` in the source spec. `teach` carries it — a
  // drill a human runs on themselves, never self-triggered — and `develop` does not. `wayfinder`
  // carries it too: brainstorming answers first when a big effort is still unclear, so the map is asked for.
  // Asserted on the emitted SKILL.md, the artifact the host reads.
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    globalEmit('claude', path.join(d, 'b-claude'), cfg);
    const teach = read(cfg, 'skills', 'teach', 'SKILL.md');
    const develop = read(cfg, 'skills', 'develop', 'SKILL.md');
    // The key sits inside the frontmatter (the text between the first two `---` fences),
    // not the body. Split on either line ending: the writer uses the platform's.
    const fm = teach.split(/^---\r?\n/m)[1];
    assert.match(fm, /^disable-model-invocation: true\r?$/m);
    assert.match(read(cfg, 'skills', 'wayfinder', 'SKILL.md').split(/^---\r?\n/m)[1], /^disable-model-invocation: true\r?$/m);
    assert.doesNotMatch(develop, /disable-model-invocation/);
  });
});

test('a forked skill renders context: fork on the Claude dialect only', () => {
  // The marker is `<!-- context: fork -->` in the source. Claude Code runs such a skill in a forked
  // subagent, so its long output stays out of the main context. `research` (the question rides in
  // the arguments) and `token-report` (a vendored folder; it reads the session's transcript FILE,
  // which a fork still finds) carry it. `security-audit` does not: "is this safe" is about the chat
  // or the diff, and a fork sees neither the conversation nor the history. `develop` is unmarked.
  // OpenClaude shares the dialect. Bob, Antigravity and OpenCode never get the key: none documents it.
  const fmOf = (text) => text.split(/^---\r?\n/m)[1];
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    globalEmit('claude', path.join(d, 'b-claude'), cfg);
    const oc = path.join(d, 'dotopenclaude');
    globalEmit('openclaude', path.join(d, 'b-openclaude'), oc);
    for (const s of ['research', 'token-report']) {
      assert.match(fmOf(read(cfg, 'skills', s, 'SKILL.md')), /^context: fork\r?$/m, s);
      assert.match(fmOf(read(oc, 'skills', s, 'SKILL.md')), /^context: fork\r?$/m, `openclaude ${s}`);
    }
    for (const s of ['security-audit', 'develop']) {
      assert.doesNotMatch(read(cfg, 'skills', s, 'SKILL.md'), /^context:/m, s);
    }
    for (const host of ['bob', 'opencode', 'antigravity']) {
      const out = path.join(d, `dot-${host}`);
      globalEmit(host, path.join(d, `b-${host}`), out);
      for (const s of ['research', 'token-report']) {
        assert.doesNotMatch(read(out, 'skills', s, 'SKILL.md'), /^context:/m, `${host} ${s}`);
      }
    }
  });
});

test('a Bob emit gives a user-only skill a command and no SKILL.md at all (O2/R1)', () => {
  // Bob's skills page documents no model-invocation key (host-compat R1) — unlike Claude
  // Code, there is no frontmatter that hides `teach` from the model's `use_skill` catalogue.
  // So Bob gets no `skills/teach/` folder at all; `.bob/commands/teach.md` is the only way
  // `/teach` (or anything else) reaches it, exactly as `develop` (not user-only) still gets
  // a normal `skills/develop/SKILL.md` and no command.
  withDir((d) => {
    const cfg = path.join(d, 'dotbob-useronly');
    globalEmit('bob', path.join(d, 'bundle-uo'), cfg);
    assert.ok(!fs.existsSync(path.join(cfg, 'skills', 'teach')),
      'Bob must not get a user-only SKILL.md — the model would see it, R1');
    assert.ok(fs.existsSync(path.join(cfg, 'skills', 'develop', 'SKILL.md')),
      'an ordinary skill still gets its SKILL.md on Bob');
    assert.ok(!fs.existsSync(path.join(cfg, 'commands', 'develop.md')),
      'an ordinary (non-user-only, non-alias) skill gets no command');
    const cmd = read(cfg, 'commands', 'teach.md');
    assert.doesNotMatch(cmd, /disable-model-invocation/, 'no claim about an unverified key');
    assert.match(cmd, /^---\r?\ndescription: /);
  });
});

test('a Bob emit writes neither a command nor a SKILL.md for an alias retired at 6.9.0', () => {
  // `bruno`'s old names (`bruno-test-writer`, `bruno-collection-generator`) were alias
  // commands on Bob until their marker's release, 6.9.0; they are `RETIRED_ALIASES` now, so
  // the emit writes nothing under either name. The target keeps its own real skill.
  withDir((d) => {
    const cfg = path.join(d, 'dotbob-alias');
    // The bruno kit is on: without it no build ships the target.
    captured(() => emitGlobalInto('bob', { theme: 'neutral', out: path.join(d, 'bundle-alias'), cfgDir: cfg, footprint: 'full', kits: ['bruno'] }));
    for (const alias of ['bruno-test-writer', 'bruno-collection-generator']) {
      assert.ok(!fs.existsSync(path.join(cfg, 'skills', alias)), `Bob got a SKILL.md for ${alias}`);
      assert.ok(!fs.existsSync(path.join(cfg, 'commands', `${alias}.md`)), `Bob got a command for ${alias}`);
    }
    assert.ok(fs.existsSync(path.join(cfg, 'skills', 'bruno', 'SKILL.md')),
      'the former alias TARGET still gets its own real skill');
  });
});

test('a Bob uninstall removes its user-only commands, manifest-owned like everything else', () => {
  withDir((d) => {
    const cfg = path.join(d, 'dotbob-uninstall');
    globalEmit('bob', path.join(d, 'bundle-un'), cfg);
    assert.ok(fs.existsSync(path.join(cfg, 'commands', 'teach.md')),
      'the emit wrote no user-only command, so its removal below would prove nothing');
    const owned = new Set(readJson(cfg, GLOBAL_MANIFEST).owned);
    assert.ok(owned.has('commands/teach.md'));

    captured(() => uninstallGlobal(cfg, false, 'bob'));

    assert.ok(!fs.existsSync(path.join(cfg, 'commands', 'teach.md')));
    assert.ok(!fs.existsSync(path.join(cfg, GLOBAL_MANIFEST)));
  });
});

// `wayfinder` was an ordinary skill with its upstream's licence beside it, then became user-only. On
// Bob its SKILL.md goes, so the owned licence must go too: a folder with no SKILL.md is a broken skill.
test('a skill that turns user-only leaves no licence folder behind on Bob', () => {
  withDir((d) => {
    const cfg = path.join(d, 'dotbob');
    globalEmit('bob', path.join(d, 'b-bob'), cfg);
    const rel = 'skills/wayfinder/LICENSE-mattpocock-skills.txt';
    const manifest = path.join(cfg, '.geneseed-manifest.json');
    const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    fs.mkdirSync(path.join(cfg, 'skills', 'wayfinder'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'src', 'licenses', 'mattpocock-skills.txt'), path.join(cfg, rel));
    m.owned.push(rel);
    if (m.hashes) m.hashes[rel] = m.hashes[rel] ?? null;
    fs.writeFileSync(manifest, JSON.stringify(m));
    globalEmit('bob', path.join(d, 'b-bob'), cfg);
    assert.ok(!fs.existsSync(path.join(cfg, 'skills', 'wayfinder')), 'the licence folder stayed');
    assert.ok(!JSON.parse(fs.readFileSync(manifest, 'utf8')).owned.includes(rel));
  });
});

test('a Bob re-emit prunes the old alias/user-only SKILL.md the pre-fix bug wrote, and does '
  + 'not double-wire the (always matcher-less) PreToolUse group', () => {
  // Simulates upgrading a REAL pre-this-task install: `emit-claude.mjs` used to pass the
  // literal `host: 'claude'` into `writeNativeLayer` for Bob too, so a first emit back then
  // wrote `skills/bruno-test-writer/SKILL.md` and `skills/teach/SKILL.md` (both manifest-owned,
  // both model-visible). Forge that exact state on top of a CURRENT emit, then re-emit with
  // today's code and check both halves of the fix round survive together: the stale files are
  // pruned (ownership no longer covers them, current code never writes them) and the
  // `PreToolUse` group — matcher-less in every version of this code, before, during and after
  // the now-reverted O1 matcher — stays a SINGLE group rather than stacking a second one.
  withDir((d) => {
    const cfg = path.join(d, 'dotbob-upgrade');
    const out = path.join(d, 'bundle-upgrade');
    globalEmit('bob', out, cfg);

    const staleAlias = path.join(cfg, 'skills', 'bruno-test-writer', 'SKILL.md');
    const staleUserOnly = path.join(cfg, 'skills', 'teach', 'SKILL.md');
    fs.mkdirSync(path.dirname(staleAlias), { recursive: true });
    fs.writeFileSync(staleAlias, '---\nname: bruno-test-writer\ndescription: "Alias of bruno."\n'
      + 'disable-model-invocation: true\n---\n\nOLD ALIAS SKILL\n');
    fs.mkdirSync(path.dirname(staleUserOnly), { recursive: true });
    fs.writeFileSync(staleUserOnly, '---\nname: teach\ndescription: "Test what you know."\n'
      + 'disable-model-invocation: true\n---\n\nOLD USER-ONLY SKILL\n');
    const man = readJson(cfg, GLOBAL_MANIFEST);
    man.owned.push('skills/bruno-test-writer/SKILL.md', 'skills/teach/SKILL.md');
    fs.writeFileSync(path.join(cfg, GLOBAL_MANIFEST), JSON.stringify(man));

    globalEmit('bob', out, cfg);

    assert.ok(!fs.existsSync(staleAlias), 'the pre-fix alias SKILL.md was not pruned');
    assert.ok(!fs.existsSync(staleUserOnly), 'the pre-fix user-only SKILL.md was not pruned');
    // `bruno-test-writer` is a retired alias since 6.9.0: nothing replaces it.
    assert.ok(!fs.existsSync(path.join(cfg, 'commands', 'bruno-test-writer.md')),
      'a retired alias got a command');
    assert.ok(fs.existsSync(path.join(cfg, 'commands', 'teach.md')),
      'the replacement command is missing');

    const settings = readJson(cfg, 'settings', 'settings.json');
    assert.equal(settings.hooks.PreToolUse.length, 1,
      'the matcher-less PreToolUse group was double-wired on re-emit');
    assert.ok(!('matcher' in settings.hooks.PreToolUse[0]));
  });
});

test('a re-emit prunes what it owns and stacks nothing it does not', () => {
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    const out = path.join(d, 'bundle');
    globalEmit('claude', out, cfg);

    // A stale Geneseed-owned agent from a "previous" emit, declared through the manifest —
    // which is the mechanism under test: ownership is what licenses the delete.
    const stale = path.join(cfg, 'agents', '_stale.md');
    fs.writeFileSync(stale, 'old');
    const man = readJson(cfg, GLOBAL_MANIFEST);
    man.owned.push('agents/_stale.md');
    fs.writeFileSync(path.join(cfg, GLOBAL_MANIFEST), JSON.stringify(man));

    const before = read(cfg, 'CLAUDE.md');
    globalEmit('claude', out, cfg);
    assert.ok(!fs.existsSync(stale), 'a stale owned file was not pruned');
    assert.equal(read(cfg, 'CLAUDE.md'), before, 'the managed block stacked — emit is not idempotent');
    assert.equal(before.split('<!-- BEGIN GENESEED -->').length - 1, 1);
  });
});

test("the manifest's recorded hook list does not grow when a user edits a hook", () => {
  // Unbounded growth, which is the failure mode: the manifest records the hooks it wired so it
  // can un-wire them, and a user-edited command must be recognised as the same entry rather than
  // appended as a new one. Every re-emit would otherwise add a row for ever.
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    const out = path.join(d, 'bundle');
    globalEmit('claude', out, cfg);
    const before = readJson(cfg, GLOBAL_MANIFEST).managed.settings_hooks.length;
    assert.ok(before > 0, 'no hooks were recorded, so growth cannot be observed');

    const s = readJson(cfg, 'settings.json');
    s.hooks.PreToolUse[0].hooks[0].command += ' --edited';
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify(s));

    globalEmit('claude', out, cfg);
    assert.equal(readJson(cfg, GLOBAL_MANIFEST).managed.settings_hooks.length, before,
      'the manifest grew on re-emit — the hook dedup failed');
  });
});

test('a folder emit round-trips into the repo, with machine paths kept out of the shared file', () => {
  withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo);
    // `root` omitted: the reference defaults it to `out`, and this is the call shape a user
    // reaches through `--emit claude --out <repo>`.
    projectEmit('claude', repo, undefined);

    assert.ok(fs.existsSync(path.join(repo, 'CLAUDE.md')));
    // MACHINE-ABSOLUTE HOOKS LAND IN THE PERSONAL FILE, never the team-shared `settings.json` —
    // which is not even created. Committing the other one would push one developer's paths onto
    // everyone else's checkout.
    assert.ok(fs.existsSync(path.join(repo, '.claude', 'settings.local.json')));
    assert.ok(!fs.existsSync(path.join(repo, '.claude', 'settings.json')));
    assert.ok(fs.existsSync(path.join(repo, '.claude', GLOBAL_MANIFEST)));

    // The learn hook points at the PROJECT's own memory store, absolutely.
    const s = readJson(repo, '.claude', 'settings.local.json');
    const learn = hookCmds(s).filter((c) => c.includes('learn'));
    assert.ok(learn.length > 0, 'no learn hook was wired');
    assert.ok(learn[0].includes(path.join(repo, '.claude', 'memory')), learn[0]);

    // Store pointers in the root CLAUDE.md carry the marker-dir prefix; a bare `memory/` would
    // name a store at the repo root that nothing writes to — split-brain memory.
    assert.ok(read(repo, 'CLAUDE.md').includes('.claude/memory'));

    // Hygiene: the personal and never-commit files are gitignored.
    const gi = read(repo, '.claude', '.gitignore');
    for (const line of ['settings.local.json', 'geneseed-wiki.jsonc', 'agent-overrides.json']) {
      assert.ok(gi.includes(line), `${line} is not gitignored`);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// `ClaudeSafetyTests` — a pre-existing, user-owned `~/.claude` is never clobbered, and the
// uninstall removes only what Geneseed owns.
//
// DISTINCT FROM `tests/unit/user_files.test.mjs`, which was written first and gates the CLAIM
// mechanism itself (`writeNativeLayer` over a seeded file — it is what kills mutation M5). This
// is the same property one level up: a whole emit over a directory the user already lives in,
// and then the whole uninstall. The mechanism being right is not the same as the emit and the
// teardown both USING it, and the second half is where the sticky-`whole` bug below lived.

/** Fixture: a `.claude` a user already has content in, colliding by name. */
function seededUserCfg(d) {
  const cfg = path.join(d, 'dotclaude');
  fs.mkdirSync(path.join(cfg, 'skills', 'impeccable'), { recursive: true });
  fs.mkdirSync(path.join(cfg, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({
    model: 'opus',
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] },
  }));
  // `impeccable` is ALSO a Geneseed skill name — the collision is the test.
  fs.writeFileSync(path.join(cfg, 'skills', 'impeccable', 'SKILL.md'), 'USER SKILL');
  fs.writeFileSync(path.join(cfg, 'agents', 'mine.md'), 'USER AGENT');
  fs.writeFileSync(path.join(cfg, 'CLAUDE.md'), '# my notes\nkeep this\n');
  return cfg;
}

test('an emit over a directory the user already lives in preserves everything of theirs', () => {
  withDir((d) => {
    const cfg = seededUserCfg(d);
    globalEmit('claude', path.join(d, 'bundle'), cfg);

    const man = readJson(cfg, GLOBAL_MANIFEST);
    const owned = new Set(man.owned);
    assert.ok(owned.size > 0, 'an empty manifest agrees with every claim below');

    // Untouched AND not adopted. Adoption is the quieter failure: the file survives this emit
    // and is deleted by the next uninstall, having been recorded as Geneseed's.
    assert.equal(read(cfg, 'agents', 'mine.md'), 'USER AGENT');
    assert.ok(!owned.has('agents/mine.md'), 'a user file was adopted into the manifest');

    // The prose survives AROUND the managed block, which is why the block exists.
    const cm = read(cfg, 'CLAUDE.md');
    assert.ok(cm.includes('keep this'), 'the user\'s CLAUDE.md prose was overwritten');
    assert.ok(cm.includes('<!-- BEGIN GENESEED -->'));
    assert.ok(!man.managed.claude_md.whole,
      'the file was claimed WHOLE, so the uninstall will delete the prose with it');

    // Their settings key and their own hook survive, and Geneseed's are added beside them.
    const s = readJson(cfg, 'settings.json');
    assert.equal(s.model, 'opus');
    assert.ok(hookCmds(s).includes('echo mine'), "the user's own hook was dropped");
    assert.ok(hookCmds(s).some((c) => c.includes('git-gate')), 'no Geneseed hook was merged in');
  });
});

test('a user skill sharing a Geneseed name wins, and is not adopted', () => {
  withDir((d) => {
    const cfg = seededUserCfg(d);
    globalEmit('claude', path.join(d, 'bundle'), cfg);
    assert.equal(read(cfg, 'skills', 'impeccable', 'SKILL.md'), 'USER SKILL',
      'the emit overwrote a same-named user skill');
    const owned = new Set(readJson(cfg, GLOBAL_MANIFEST).owned);
    assert.ok(!owned.has('skills/impeccable/SKILL.md'));
    // The counterpart, so "the user copy wins" is not satisfied by an emit that wrote no
    // skills at all: a skill the user does NOT have is still delivered and still owned.
    assert.ok([...owned].some((o) => o.startsWith('skills/') && o !== 'skills/impeccable/SKILL.md'),
      'no Geneseed skill was written, so the collision above proves nothing');
  });
});

test('the uninstall removes only what it owned, and leaves every user artefact', () => {
  withDir((d) => {
    const cfg = seededUserCfg(d);
    globalEmit('claude', path.join(d, 'bundle'), cfg);
    assert.ok(fs.existsSync(path.join(cfg, 'agents', 'reviewer.md')),
      'the emit wrote no agent, so its removal below would prove nothing');

    captured(() => uninstallGlobal(cfg, false, 'claude'));

    assert.equal(read(cfg, 'agents', 'mine.md'), 'USER AGENT');
    assert.equal(read(cfg, 'skills', 'impeccable', 'SKILL.md'), 'USER SKILL');
    assert.ok(read(cfg, 'CLAUDE.md').includes('keep this'));
    assert.ok(!read(cfg, 'CLAUDE.md').includes('<!-- BEGIN GENESEED -->'));

    const s = readJson(cfg, 'settings.json');
    assert.equal(s.model, 'opus');
    assert.ok(hookCmds(s).includes('echo mine'));
    assert.deepEqual(geneseedCmds(s), [], 'Geneseed hooks were not unwired');
    // The depth cap the emit wrote goes with it; the user's own keys stay.
    assert.ok(!('env' in s), `the depth cap was left behind: ${JSON.stringify(s.env)}`);

    assert.ok(!fs.existsSync(path.join(cfg, 'agents', 'reviewer.md')));
    assert.ok(!fs.existsSync(path.join(cfg, GLOBAL_MANIFEST)));
  });
});

test("a depth cap the user set is theirs: the emit keeps it and the uninstall leaves it", () => {
  // Key by key: Geneseed writes `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` only where the file has
  // none, so it records nothing here, and an uninstall has nothing of its own to take back.
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    fs.mkdirSync(cfg);
    fs.writeFileSync(path.join(cfg, 'settings.json'),
      JSON.stringify({ env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '5' } }));
    globalEmit('claude', path.join(d, 'bundle'), cfg);
    assert.deepEqual(readJson(cfg, 'settings.json').env, { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '5' });
    // Nothing is recorded: the user's depth cap is not Geneseed's to take back, and the learn model is no env key (O13).
    assert.equal(readJson(cfg, GLOBAL_MANIFEST).managed.settings_env, undefined);
    captured(() => uninstallGlobal(cfg, false, 'claude'));
    assert.deepEqual(readJson(cfg, 'settings.json').env, { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '5' });
  });
});

test('prose added after Geneseed created CLAUDE.md survives the uninstall', () => {
  // THE STICKY-`whole` REGRESSION. Geneseed CREATES CLAUDE.md when the directory is empty and
  // used to record that it owned the whole file — so the uninstall deleted it outright, eating
  // any prose the user had added since. The teardown must excise the BLOCK and keep the rest,
  // and "the file was created by us" is a fact about one moment, not a standing licence.
  withDir((d) => {
    const cfg = path.join(d, 'fresh');
    fs.mkdirSync(cfg);
    globalEmit('claude', path.join(d, 'bundle'), cfg);
    const cm = path.join(cfg, 'CLAUDE.md');
    fs.appendFileSync(cm, '\nMY LATER NOTES\n');

    captured(() => uninstallGlobal(cfg, false, 'claude'));

    assert.ok(fs.existsSync(cm), 'the user prose was deleted along with the file');
    assert.ok(read(cm).includes('MY LATER NOTES'));
    assert.ok(!read(cm).includes('<!-- BEGIN GENESEED -->'));
  });
});

test('a CLAUDE.md Geneseed created and nobody edited is removed entirely', () => {
  // The other half of the same rule, and what keeps the fix above from leaving litter: with no
  // user prose, the excision leaves an empty file and the file goes. Same end state the old
  // whole-file delete produced, reached without the risk.
  withDir((d) => {
    const cfg = path.join(d, 'pristine');
    fs.mkdirSync(cfg);
    globalEmit('claude', path.join(d, 'bundle'), cfg);
    assert.ok(fs.existsSync(path.join(cfg, 'CLAUDE.md')), 'the emit never wrote CLAUDE.md');
    captured(() => uninstallGlobal(cfg, false, 'claude'));
    assert.ok(!fs.existsSync(path.join(cfg, 'CLAUDE.md')));
  });
});

// ---------------------------------------------------------------------------------------------
// `ClaudeActivationTests` — deactivate / reactivate, and the re-emit that must prune rather than
// stack.
//
// THE STASH IS THE SUBJECT. Deactivating moves every owned file into `.geneseed-disabled/<host>/`
// and unwires the settings; reactivating puts them back. Every failure in this class leaves an
// install a user cannot use again without hand-editing their own config directory, which is why
// the state machine is asserted at each step rather than only at the ends.

/** Fixture: a user's own CLAUDE.md, then a real global emit over it. */
function activatedCfg(d, host = 'claude', name = 'dotclaude') {
  const cfg = path.join(d, name);
  fs.mkdirSync(cfg, { recursive: true });
  if (host === 'claude') fs.writeFileSync(path.join(cfg, 'CLAUDE.md'), '# mine\nkeep\n');
  globalEmit(host, path.join(d, `bundle-${name}`), cfg);
  return cfg;
}

test('deactivate then reactivate round-trips, and the user prose never moves', () => {
  withDir((d) => {
    const cfg = activatedCfg(d);
    assert.equal(installState(cfg, 'claude', 'global'), 'active');

    const off = captured(() => installDeactivate(cfg, 'claude', 'global'));
    assert.ok(off.ok, JSON.stringify(off));
    assert.equal(installState(cfg, 'claude', 'global'), 'disabled');

    // Stashed HOST-TAGGED, so two hosts sharing a directory cannot overwrite each other's stash.
    assert.ok(!fs.existsSync(path.join(cfg, 'agents', 'reviewer.md')));
    assert.ok(fs.existsSync(path.join(cfg, '.geneseed-disabled', 'claude', 'agents', 'reviewer.md')));
    let cm = read(cfg, 'CLAUDE.md');
    assert.ok(!cm.includes('<!-- BEGIN GENESEED -->'), 'the managed block survived the deactivate');
    assert.ok(cm.includes('keep'), "the user's prose was stashed along with the block");
    assert.deepEqual(geneseedCmds(readJson(cfg, 'settings.json')), [], 'hooks are still wired');
    // The depth cap goes with the hooks, and comes back with them below.
    assert.ok(!('env' in readJson(cfg, 'settings.json')), 'the depth cap is still wired');
    // The markers stay: a disabled install is still an install, and `status` must find it.
    assert.ok(fs.existsSync(path.join(cfg, VERSION_MARKER)));

    const on = captured(() => installReactivate(cfg, 'claude', 'global'));
    assert.ok(on.ok, JSON.stringify(on));
    assert.equal(installState(cfg, 'claude', 'global'), 'active');
    assert.ok(fs.existsSync(path.join(cfg, 'agents', 'reviewer.md')));
    cm = read(cfg, 'CLAUDE.md');
    assert.ok(cm.includes('<!-- BEGIN GENESEED -->'));
    assert.ok(cm.includes('keep'));
    assert.ok(geneseedCmds(readJson(cfg, 'settings.json')).length > 0, 'hooks were not re-wired');
    assert.deepEqual(readJson(cfg, 'settings.json').env,
      { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '2' },
      'the depth cap was not re-wired');
    assert.ok(!fs.existsSync(path.join(cfg, '.geneseed-disabled')), 'the stash was not cleaned up');
  });
});

test('a PROJECT reactivate reads the pack selection off the repo root, not the config dir', () => {
  // ⚠ THE CARRIER IS NOT ALWAYS UNDER `cfg`. `remergeClaudeHooks` was handed the CONFIG dir and
  // asked it for the pack selection — but on a project install that is `<repo>/.claude` and the
  // carrier is `<repo>/CLAUDE.md`, so the read answered `null` ("unknown") for every project
  // install and the reactivate re-wired the git-gate unconditionally. Fail-closed, so never a
  // hole — but it made the toggle ONE-WAY for project scope: turn the process pack off, disable,
  // re-enable, and the boundary is back while AGENT.md says nothing about it.
  withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    projectEmit('claude', path.join(d, 'bundle-proj'), repo, ['craft']);
    const cfg = path.join(repo, '.claude');

    // The precondition, both halves: the selection is legible from the ROOT and invisible from
    // the config dir. Without this the assertion below could pass for the wrong reason.
    assert.deepEqual(doctrinesOfDir(repo), ['craft'], 'the emit did not narrow the packs');
    assert.equal(doctrinesOfDir(cfg), null, 'the config dir is not where the carrier lives');
    assert.deepEqual(geneseedCmds(readJson(cfg, 'settings.local.json')).filter(consentGate),
      [], 'the emit itself wired a consent gate the pack selection had turned off');

    captured(() => installDeactivate(repo, 'claude', 'project'));
    assert.equal(installState(repo, 'claude', 'project'), 'disabled');
    const res = captured(() => installReactivate(repo, 'claude', 'project'));
    assert.ok(res.ok, JSON.stringify(res));

    const back = geneseedCmds(readJson(cfg, 'settings.local.json'));
    assert.ok(back.length > 0, 'the reactivate wired no hooks at all');
    assert.deepEqual(back.filter(consentGate), [],
      'the reactivate put the consent gate back into an install whose owner had removed it');
    // `includes`, not `endsWith`: with `craft` alone the ops pack is off too, so `--no-root-scan` follows.
    assert.ok(back.some((c) => c.includes('git-gate --root') && c.includes(' --no-consent')),
      `the reactivate dropped Law IV's git gate along with the consent: ${back.join(' | ')}`);
  });
});

test('a reactivate after a re-emit while disabled discards the stale stash', () => {
  // `geneseed build` does not know an install is disabled, so it re-creates every file live. A
  // restore that then tried to move the stash back would collide with all of them, and the
  // install would sit "disabled" until a user deleted `.geneseed-disabled` by hand.
  withDir((d) => {
    const cfg = activatedCfg(d);
    captured(() => installDeactivate(cfg, 'claude', 'global'));
    assert.equal(installState(cfg, 'claude', 'global'), 'disabled');
    globalEmit('claude', path.join(d, 'bundle2'), cfg);            // re-created while disabled

    const res = captured(() => installReactivate(cfg, 'claude', 'global'));
    assert.ok(res.ok, JSON.stringify(res));
    assert.ok((res.note ?? '').includes('discarded'),
      `the stale stash was consumed silently: ${JSON.stringify(res)}`);
    assert.ok(!fs.existsSync(path.join(cfg, '.geneseed-disabled')));
    assert.ok(fs.existsSync(path.join(cfg, 'agents', 'reviewer.md')));
    assert.equal(installState(cfg, 'claude', 'global'), 'active');
  });
});

test('the same discard works for Bob global, which has no managed AGENTS.md block', () => {
  // NOT A DUPLICATE OF THE TEST ABOVE, and the difference is the reason it exists: Bob GLOBAL
  // writes no managed block into AGENTS.md — `rules/geneseed.md` carries the preamble instead —
  // so a relive guard that keyed on the block would never fire here, and this host alone would
  // get stuck disabled.
  withDir((d) => {
    const cfg = activatedCfg(d, 'bob', 'dotbob');
    assert.equal(installState(cfg, 'bob', 'global'), 'active');
    captured(() => installDeactivate(cfg, 'bob', 'global'));
    assert.equal(installState(cfg, 'bob', 'global'), 'disabled');
    globalEmit('bob', path.join(d, 'bundle-bob2'), cfg);

    const res = captured(() => installReactivate(cfg, 'bob', 'global'));
    assert.ok(res.ok, JSON.stringify(res));
    assert.ok((res.note ?? '').includes('discarded'), JSON.stringify(res));
    assert.ok(!fs.existsSync(path.join(cfg, '.geneseed-disabled')));
    assert.ok(fs.existsSync(path.join(cfg, 'rules', 'geneseed.md')));
    assert.equal(installState(cfg, 'bob', 'global'), 'active');
  });
});

test('a re-emit prunes a managed hook group that is no longer canonical', () => {
  // The stacking failure: a group recorded in an older form (an old interpreter path, or the
  // pre-`|| exit 0` shape) must be REPLACED on re-emit, not left beside the new one. A
  // duplicated Stop group runs `learn` twice on every stop, and nothing reports it.
  withDir((d) => {
    const cfg = activatedCfg(d);
    const man = readJson(cfg, GLOBAL_MANIFEST);
    const claims = man.managed.settings_hooks;
    const stop = claims.find((r) => r.event === 'Stop');
    assert.ok(stop, 'no Stop group was recorded, so there is nothing to make stale');
    const stale = { event: 'Stop', group: JSON.parse(JSON.stringify(stop.group)) };
    const canonical = stale.group.hooks[0].command;
    assert.ok(canonical.includes('|| exit 0'), `the canonical hook form has changed: ${canonical}`);
    stale.group.hooks[0].command = canonical.replace('|| exit 0', '|| true');

    // The old install, faithfully: the stale form in the FILE and in the manifest's claims.
    const s = readJson(cfg, 'settings.json');
    s.hooks.Stop = [stale.group];
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify(s));
    man.managed.settings_hooks = [...claims.filter((r) => r.event !== 'Stop'), stale];
    fs.writeFileSync(path.join(cfg, GLOBAL_MANIFEST), JSON.stringify(man));

    globalEmit('claude', path.join(d, 'bundle2'), cfg);

    const stops = readJson(cfg, 'settings.json').hooks.Stop;
    assert.equal(stops.length, 1, `the stale Stop group was not pruned: ${JSON.stringify(stops)}`);
    assert.ok(stops[0].hooks[0].command.includes('|| exit 0'));
    // And the MANIFEST too, or the next unwire tries to remove a group that is not there.
    const recorded = readJson(cfg, GLOBAL_MANIFEST).managed.settings_hooks
      .filter((r) => r.event === 'Stop').map((r) => r.group.hooks[0].command);
    assert.equal(recorded.length, 1, JSON.stringify(recorded));
    assert.ok(recorded[0].includes('|| exit 0'));
  });
});

test('deactivating leaves no empty skill folders behind', () => {
  // Skills are emitted as FOLDERS, so stashing the file leaves a husk unless the walk climbs.
  // A husk is not cosmetic: `skills/develop/` with nothing in it is what a host lists as an
  // installed-but-broken skill.
  withDir((d) => {
    const cfg = activatedCfg(d);
    assert.ok(fs.existsSync(path.join(cfg, 'skills', 'develop', 'SKILL.md')),
      'the emit wrote no skill, so nothing below is being tested');
    captured(() => installDeactivate(cfg, 'claude', 'global'));
    assert.ok(!fs.existsSync(path.join(cfg, 'skills', 'develop')), 'an empty skill folder was left');
    assert.ok(!fs.existsSync(path.join(cfg, 'skills')), 'an empty skills/ was left');
  });
});

// ---------------------------------------------------------------------------------------------
// `InstallTargetsTests` — what `installTargets()` reports, and the phantom it must not report.
//
// THE REFERENCE REBINDS `build.HOSTS[host]["config_dir"]` TO A LAMBDA. ESM cannot, and
// `tests/helpers/installs_fixture.mjs`'s header already settled that this is not a loss: three of
// the four hosts resolve their global config dir from an ENVIRONMENT VARIABLE, and the fourth
// (`claudeConfigDir`) is `~/.claude` flat, which a sandboxed HOME moves. Redirecting those runs
// the resolver the product actually calls, so a defect in DISCOVERY reddens here rather than
// being replaced by the test.
//
// AND FOR CLAUDE THE HONEST FIXTURE IS THE REAL BUG. The phantom this guard exists for is
// `$HOME/.claude` seen from a process whose cwd IS `$HOME` — which is exactly the web daemon's
// situation. Pointing HOME at the cwd does not simulate that case, it reproduces it.

const ENV_FOR_HOST = {
  opencode: 'OPENCODE_CONFIG_DIR', bob: 'BOB_CONFIG_DIR', openclaude: 'OPENCLAUDE_CONFIG_DIR',
};

/**
 * Compare install roots as the OS sees them — `installTargets` reports CANDIDATES, and most of
 * them do not exist, so a bare `realpathSync` over the rows throws on the first empty host.
 * Sandbox paths need the resolution: `%TEMP%` is an 8.3 short name on Windows.
 */
const realOrSelf = (p) => (fs.existsSync(p)
  ? fs.realpathSync.native(p) : path.resolve(String(p)));

/** Run `fn` with `cwd` current and `host`'s global config dir resolved to `cfgDir`. */
function asHostGlobal(host, cwd, cfgDir, fn) {
  const cwd0 = process.cwd();
  // Claude gets BOTH: HOME at the cwd keeps the daemon's real situation reproduced (above), and
  // `$CLAUDE_CONFIG_DIR` makes the resolver read its variable like the other three hosts.
  // Antigravity has no variable at all (`~/.gemini/config` under HOME), so HOME at the cwd is its only lever.
  const overrides = host === 'claude' ? { ...homeOverrides(cwd), CLAUDE_CONFIG_DIR: cfgDir }
    : host === 'antigravity' ? homeOverrides(cwd) : { [ENV_FOR_HOST[host]]: cfgDir };
  const saved = Object.fromEntries(Object.keys(overrides).map((k) => [k, process.env[k]]));
  Object.assign(process.env, overrides);
  process.chdir(cwd);
  try { return fn(); } finally {
    process.chdir(cwd0);
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
}

test('every host reports a global row, and every row is a host/scope/root triple', () => {
  const rows = installTargets();
  assert.ok(rows.length > 0, 'no install targets at all');
  assert.ok(rows.every((r) => r.length === 3), JSON.stringify(rows));
  const scopes = new Set(rows.map(([h, s]) => `${h} ${s}`));
  // The config dirs always exist as CANDIDATES, whether or not anything is installed in them.
  assert.ok(scopes.has('opencode global'), [...scopes].join(', '));
  assert.ok(scopes.has('claude global'), [...scopes].join(', '));
});

test('no host doubles its own global config dir as a phantom project', () => {
  // Toggling a phantom would hit the global's own files: `deactivate` on the project row would
  // stash the global install, and `status` would show one install twice. Asserted for EVERY
  // host, because claude/bob share the `~/.X` shape and opencode does not — the guard has to
  // hold across both.
  for (const spec of HOSTS) {
    withDir((d) => {
      const cwd = path.join(d, 'cfg');
      // <cwd>/<marker> IS the global; Antigravity's global is `~/.gemini/config` whatever the marker,
      // so with HOME at the cwd its global sits at <cwd>/.gemini/config and can never be `<cwd>/.agents`.
      const cfgDir = spec.host === 'antigravity' ? path.join(cwd, '.gemini', 'config')
        : path.join(cwd, spec.projectMarker);
      fs.mkdirSync(cfgDir, { recursive: true });
      fs.writeFileSync(path.join(cfgDir, GLOBAL_MANIFEST), '{}');

      const mine = asHostGlobal(spec.host, cwd, cfgDir,
        () => installTargets().filter(([h]) => h === spec.host)
          .map(([, s, r]) => [s, realOrSelf(r)]));

      assert.ok(!mine.some(([s, r]) => s === 'project' && r === realOrSelf(cwd)),
        `${spec.host}: a phantom project row aliases its own global — ${JSON.stringify(mine)}`);
      assert.ok(mine.some(([s, r]) => s === 'global' && r === realOrSelf(cfgDir)),
        `${spec.host}: the global row is missing entirely — ${JSON.stringify(mine)}`);
    });
  }
});

test('a genuine per-repo marker is still reported as a project', () => {
  // The counterpart, and the reason the guard is written as "the marker dir IS the global dir"
  // rather than "the marker dir exists": a repo's `.claude` is not `~/.claude`, and a guard that
  // over-suppressed would make every per-repo install invisible to status, rebuild-all and
  // uninstall at once.
  withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', GLOBAL_MANIFEST), '{}');
    const cwd0 = process.cwd();
    process.chdir(repo);
    try {
      const rows = installTargets().map(([h, s, r]) => `${h} ${s} ${realOrSelf(r)}`);
      assert.ok(rows.includes(`claude project ${realOrSelf(repo)}`), JSON.stringify(rows));
    } finally { process.chdir(cwd0); }
  });
});

// ---------------------------------------------------------------------------------------------
// `GitGateRootTests` — the gates carry `--root`, which is what scopes them to THIS install.
//
// Without it a git-gate fired from any repository consults whichever excludes list the hook
// happens to reach, and the rule gate's `memory/` match stops being about this install's store.
// The first two read the groups the emit is ABOUT to write; the third is the upgrade round trip.

test('the emitted git-gate hook carries --root with the install path', () => {
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    const cmd = hookGroups(cfg, hookRunnerEntry()).PreToolUse[0].hooks[0].command;
    assert.ok(cmd.includes('git-gate'), cmd);
    assert.ok(cmd.includes(`--root "${cfg}"`), cmd);
  });
});

test('the git gate matches every tool that runs a shell command: Bash, PowerShell and Monitor', () => {
  // Docs `hooks.md`: "Match `Bash|PowerShell` in hooks that inspect shell commands … A hook
  // that matches only `Bash` never fires there." On Windows without Git Bash, Bash is not even
  // registered, so a `Bash`-only matcher leaves Law IV and the push/commit consent gate off by
  // default. Monitor is the third: it runs a shell `command` in the background, and unmatched
  // it was a way to push with no gate looking. `tool_input.command` is the same field on all
  // three, so the gate code is unchanged. The same matcher on OpenClaude, which takes Claude's set.
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    for (const host of ['claude', 'openclaude']) {
      const group = hookGroups(cfg, hookRunnerEntry(), null, [], host).PreToolUse[0];
      assert.equal(group.matcher, 'Bash|PowerShell|Monitor|mcp__.*__ctx_(execute|batch).*|^mcp__.+__.*(?:[Ee]xec|[Rr]un|[Ss]hell|[Cc]ommand)', host);
    }
  });
});

// Claude Code's matcher rule (hooks.md, "Matcher patterns"): a value of letters, digits, `_`, `-`,
// spaces, `,` and `|` only is a list of exact names; any other character makes it a JavaScript
// regular expression, unanchored. Ported here so the routing rows below read as the host reads them.
const claudeMatches = (matcher, name) => (/^[\w\s,|-]*$/.test(matcher)
  ? matcher.split(/\s*[|,]\s*/).includes(name) : new RegExp(matcher).test(name));

test('an MCP tool that writes or runs a command reaches the gates; a read and a near name do not (S2)', () => {
  // ADR 0008 parity (review 2026-12, S2): OpenCode's guard judges an MCP tool by its name, so an
  // MCP writer (`mcp__fs__write_file`, `move_file`, `createDirectory`) reaches the rule gate and an
  // MCP shell (`execute_command`, `run_shell`) the git gate. A verb in the server name alone is no
  // match, and the anchored built-in names stay exact: `TodoWrite` is not `Write`.
  withDir((d) => {
    const groups = hookGroups(path.join(d, 'dotclaude'), hookRunnerEntry(), null, [], 'claude').PreToolUse;
    const shell = groups.find((g) => g.hooks[0].command.includes('git-gate')).matcher;
    const write = groups.find((g) => g.hooks[0].command.includes('rule-gate')).matcher;
    const rows = [
      ['Bash', true, false], ['PowerShell', true, false], ['Monitor', true, false],
      ['Write', false, true], ['Edit', false, true], ['NotebookEdit', false, true],
      ['TodoWrite', false, false], ['Read', false, false], ['WebFetch', false, false],
      ['mcp__context-mode__ctx_execute', true, false], ['mcp__plugin_cm_cm__ctx_batch_execute', true, false],
      ['mcp__desktop__execute_command', true, false], ['mcp__term__run_shell', true, false], ['mcp__x__shellExec', true, false],
      ['mcp__filesystem__write_file', false, true], ['mcp__fs__edit_file', false, true], ['mcp__fs__move_file', false, true],
      ['mcp__fs__createDirectory', false, true], ['mcp__fs__delete_file', false, true], ['mcp__fs__renameFile', false, true],
      ['mcp__fs__copy_file', false, true],
      ['mcp__filesystem__read_file', false, false], ['mcp__github__search_repositories', false, false],
      ['mcp__write__read_file', false, false], ['mcp__run__list_items', false, false],
    ];
    for (const [name, toShell, toWrite] of rows) {
      assert.equal(claudeMatches(shell, name), toShell, `${name}: git gate`);
      assert.equal(claudeMatches(write, name), toWrite, `${name}: rule gate`);
    }
  });
});

test('a Monitor call that force-pushes main is asked about, like the same command in Bash', () => {
  // The matcher only routes the call; this is the gate answering it. `git-gate` reads
  // `tool_input.command` and never the tool's name, so the Monitor payload gets the Bash verdict.
  withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    const run = (tool) => spawnSync(process.execPath,
      [path.join(ROOT, 'bin', 'geneseed-hook.mjs'), 'git-gate', '--root', path.join(d, 'dotclaude')],
      {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, ...homeOverrides(path.join(d, 'home')), GENESEED_ACTIVITY: 'off' },
        input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, cwd: repo,
          tool_input: { command: 'git push --force origin main' } }),
        windowsHide: true,
      });
    const [monitor, bash] = [run('Monitor'), run('Bash')];
    assert.equal(monitor.status, 0, monitor.stderr);
    assert.equal(JSON.parse(monitor.stdout).hookSpecificOutput.permissionDecision, 'ask');
    assert.equal(monitor.stdout, bash.stdout);
  });
});

test('the rule gate is APPENDED behind the git gate, and is scoped the same way', () => {
  // Position is load-bearing and asserted for that reason: the tests above read PreToolUse[0]
  // positionally, and so does the prune below. A rule gate that landed first would move the git
  // gate out from under both without failing either on its own.
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    const groups = hookGroups(cfg, hookRunnerEntry()).PreToolUse;
    const rule = groups.filter((g) => g.hooks[0].command.includes('rule-gate'));
    assert.equal(rule.length, 1, 'expected exactly one rule-gate group');
    assert.notEqual(groups[0], rule[0], 'the rule gate must not be first');
    assert.ok(rule[0].hooks[0].command.includes(`--root "${cfg}"`));
    for (const tool of ['Write', 'Edit']) {
      assert.ok(rule[0].matcher.includes(tool), `the rule gate does not match ${tool}`);
    }
    // MultiEdit is not in Claude Code's tool table (tools-reference.md) — a dead matcher entry.
    assert.ok(!rule[0].matcher.includes('MultiEdit'), `dead MultiEdit entry: ${rule[0].matcher}`);
  });
});

test('SessionStart re-seeds the context on every source, fork included (Claude verdict I4)', () => {
  // `startup`, `resume`, `clear`, `compact` and `fork` all run the identical `context` command
  // (B13), so there is exactly one group and it carries no matcher at all — the previous
  // `startup|clear` / `resume|compact` split silently dropped `fork`, which a `--fork-session`
  // run sets as its SessionStart `source`. Auto-compaction keeps the instruction file (the host
  // re-reads it) but summarises away the injected context, memory index and notebook TOC; a
  // fork gets neither unless this group fires for it too.
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    const groups = hookGroups(cfg, hookRunnerEntry()).SessionStart;
    assert.equal(groups.length, 1, `expected one matcher-less group, got ${
      JSON.stringify(groups)}`);
    assert.ok(!('matcher' in groups[0]), 'a matcher-less group must carry no matcher key');
    assert.equal(groups[0].hooks.length, 1);
    assert.ok(groups[0].hooks[0].command.includes(' context '), 'the group runs `context`');
  });
});

test('a re-emit prunes a pre---root git-gate group instead of stacking beside it', () => {
  // The upgrade round trip, and the failure it prevents is a DOUBLE gate: an install written
  // before `--root` existed keeps its old group, the new one is added, and every Bash call is
  // then gated twice — once against the wrong excludes list.
  withDir((d) => {
    const cfg = path.join(d, 'settings_test');
    fs.mkdirSync(cfg);
    // The genuine legacy shape: the interpreter and the Python entry point, with no --root.
    const oldGroup = {
      matcher: 'Bash',
      hooks: [{ type: 'command', command: `"python" "${path.join(String(ROOT), 'rituals', 'harness.py')}" git-gate` }],
    };
    const settings = path.join(cfg, 'settings.json');
    fs.writeFileSync(settings, JSON.stringify({ hooks: { PreToolUse: [oldGroup] } }));

    captured(() => mergeClaudeSettings(settings,
      [{ event: 'PreToolUse', group: oldGroup }], hookRunnerEntry()));

    const data = readJson(settings);
    const cmds = data.hooks.PreToolUse.flatMap((g) => g.hooks.map((h) => h.command));
    const gitGates = cmds.filter((c) => c.includes('git-gate'));
    assert.equal(gitGates.length, 1, `expected 1 git-gate, got ${gitGates.length}: ${cmds}`);
    assert.ok(gitGates.every((c) => c.includes('--root')), `git-gate lost --root: ${gitGates}`);
  });
});

test('an install from before I1/I4 upgrades its matchers instead of double-wiring', () => {
  // The exact shape a pre-task-3 emit wrote: `Bash`-only git gate, and the SessionStart split
  // into `startup|clear` / `resume|compact`. Both are recorded as managed (`priorHooks`), the
  // way an upgrade really finds them. If `mergeClaudeSettings` compared only the command string
  // it would see these as "already wired" and never add the fixed matchers — every upgraded
  // install would keep missing PowerShell and `fork` forever. The matcher is part of a handler's
  // slot (event, matcher, verb), so one under a stale matcher fills none: removed, and the
  // canonical group added.
  withDir((d) => {
    const cfg = path.join(d, 'settings_test');
    fs.mkdirSync(cfg);
    const run = hookPrefix(hookRunnerEntry());
    const oldGate = {
      matcher: 'Bash',
      hooks: [{ type: 'command', command: `${run} git-gate --root "${cfg}"` }],
    };
    const oldCold = {
      matcher: 'startup|clear',
      hooks: [{ type: 'command', command: `${run} context --root "${cfg}" || exit 0` }],
    };
    const oldWarm = {
      matcher: 'resume|compact',
      hooks: [{ type: 'command', command: `${run} context --root "${cfg}" || exit 0` }],
    };
    const settings = path.join(cfg, 'settings.json');
    fs.writeFileSync(settings, JSON.stringify({
      hooks: { PreToolUse: [oldGate], SessionStart: [oldCold, oldWarm] },
    }));
    const prior = [
      { event: 'PreToolUse', group: oldGate },
      { event: 'SessionStart', group: oldCold },
      { event: 'SessionStart', group: oldWarm },
    ];

    captured(() => mergeClaudeSettings(settings, prior, hookRunnerEntry(), null, [], 'claude', cfg));

    const data = readJson(settings);
    const gateGroups = data.hooks.PreToolUse.filter((g) => g.hooks[0].command.includes('git-gate'));
    assert.equal(gateGroups.length, 1, `expected 1 git-gate group, got ${gateGroups.length}`);
    assert.equal(gateGroups[0].matcher, 'Bash|PowerShell|Monitor|mcp__.*__ctx_(execute|batch).*|^mcp__.+__.*(?:[Ee]xec|[Rr]un|[Ss]hell|[Cc]ommand)',
      `the stale Bash-only matcher survived the upgrade: ${JSON.stringify(gateGroups)}`);

    const startGroups = data.hooks.SessionStart;
    assert.equal(startGroups.length, 1,
      `expected the two stale SessionStart groups pruned down to one, got ${
        JSON.stringify(startGroups)}`);
    assert.ok(!('matcher' in startGroups[0]), 'the upgraded SessionStart group must carry no matcher');
    const contextCmds = startGroups[0].hooks.map((h) => h.command).filter((c) => c.includes(' context '));
    assert.equal(contextCmds.length, 1, 'context must run exactly once per SessionStart, not twice');
  });
});

// ---------------------------------------------------------------------------------------------
// The consent gate follows the `process` doctrine pack — prompt and boundary must agree.
//
// The one outcome the three-tier split forbids is a boundary enforcing a rule the constitution
// no longer states. `--doctrines` already removes doctrine process 5's TEXT from AGENT.md; these
// assert that the same switch removes its HOOK, and — the direction that actually ships — that
// every way of not knowing leaves the hook exactly where it was.
//
// ⚠ THE TWO ARMS OF B6 ARE SEPARATE CELLS ON PURPOSE. "no marker" and "the marker says none" are
// different states of the world that a single `?.includes('process')` would collapse into one
// wrong answer, and the wrong answer is the unsafe one: every install built before packs existed
// carries no marker, and reading that as "no packs" would strip the consent gate from all of them
// on their next upgrade. A test that only covered `none` would go green on that bug.

/** Every command in a hook group table, flattened — position-independent, unlike the tests above. */
const hookCommands = (groups) => Object.values(groups)
  .flatMap((gs) => gs.flatMap((g) => g.hooks.map((h) => h.command)));

test('the process pack off drops the consent half of the git gate and keeps Law IV', () => {
  // The git-gate carries Law IV (universal) AND process 5 (the pack's). Pack off ⇒ the same
  // group, with `--no-consent`: dropping the whole group once took Law IV off Claude with it.
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    const on = hookCommands(hookGroups(cfg, hookRunnerEntry(), ['craft', 'process']));
    const off = hookCommands(hookGroups(cfg, hookRunnerEntry(), ['craft']));

    assert.ok(on.some(consentGate), 'the consent gate is missing with the pack ON');
    assert.ok(!off.some(consentGate),
      `the consent gate survived --doctrines craft: ${off.join(' | ')}`);
    // `includes`, not `endsWith`: process 1 and ops 2 go with their packs too (owner decision
    // 2026-11-08), so the same command also carries `--no-rule-store --no-root-scan`.
    assert.ok(off.some((c) => c.includes('git-gate') && c.includes(' --no-consent')),
      `Law IV's git gate went with the process pack: ${off.join(' | ')}`);
    // NOT a blanket removal. The rule gate also carries Law I and External Gate, which are not the
    // process pack's: only its process-1 branch stands down (`--no-rule-store`). The two
    // SessionStart/learn pairs are not the pack's either. Asserting the survivors is what stops this from going green on a
    // change that simply emptied the table.
    for (const verb of ['rule-gate', 'context', 'learn']) {
      assert.ok(off.some((c) => c.includes(verb)), `${verb} went with the process pack: ${off}`);
    }
    assert.equal(off.length, on.length, `no hook should have gone, only a flag changed: ${off}`);
  });
});

test('Bob: process 5 off drops the commit warning too, through --no-consent on tool-gate', () => {
  // Bob has no ask tier, so process 5 there is a stderr line and the call runs. With the rule
  // excluded that line had no rule behind it, yet it kept printing: `tool-gate` did not take the
  // flag and the emit did not write it. The flag is written only when the rule is off, so an
  // install that keeps the rule has the command it had before.
  withDir((d) => {
    const cfg = path.join(d, 'dotbob');
    const run = hookPrefix(hookRunnerEntry());
    const pre = (excluded) => hookGroups(cfg, hookRunnerEntry(), null, excluded, 'bob')
      .PreToolUse[0].hooks[0].command;
    assert.equal(pre([]), `${run} tool-gate --root "${cfg}" --host bob`);
    assert.equal(pre(['process.5']), `${run} tool-gate --root "${cfg}" --host bob --no-consent`);
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    const hook = (flags) => spawnSync(process.execPath,
      [path.join(ROOT, 'bin', 'geneseed-hook.mjs'), 'tool-gate', '--root', cfg, '--host', 'bob', ...flags],
      {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, ...homeOverrides(path.join(d, 'home')), GENESEED_ACTIVITY: 'off' },
        input: JSON.stringify({ event: 'PreToolUse', tool: 'execute_command', cwd: repo,
          input: { command: 'git commit -m wip' } }),
        windowsHide: true,
      });
    const [warned, quiet] = [hook([]), hook(['--no-consent'])];
    assert.match(warned.stderr, /^\[geneseed\] /, 'the control: with the rule on, Bob is warned');
    assert.deepEqual([quiet.status, quiet.stdout, quiet.stderr], [0, '', '']);
    assert.equal(warned.status, 0, 'a commit is never blocked on Bob');
  });
});

test('an install with NO Active packs: marker keeps the consent gate (B6, fail closed)', () => {
  withDir((d) => {
    // A pre-migration install: a real carrier, with everything except the marker line. It has to
    // be a carrier rather than an empty directory, or the test would pass on a reader that simply
    // never found a file to read.
    fs.writeFileSync(path.join(d, 'CLAUDE.md'), '# Geneseed\n\nNo packs section here.\n');
    assert.equal(doctrinesOfDir(d), null,
      'a carrier with no marker must read as UNKNOWN (null), never as an empty selection');

    const cmds = hookCommands(hookGroups(path.join(d, 'dotclaude'), hookRunnerEntry(),
      doctrinesOfDir(d)));
    assert.ok(cmds.some(consentGate),
      'the consent gate was stripped from an install that never said it did not want it');
  });
});

test('an install whose marker reads `none` loses the consent gate (B6, the other arm)', () => {
  withDir((d) => {
    // Inside the managed block, where a real install writes it: in a shared CLAUDE.md a marker
    // outside the block is the user's prose and counts for nothing (`gateCarrierText`).
    fs.writeFileSync(path.join(d, 'CLAUDE.md'),
      '# my notes\n<!-- BEGIN GENESEED -->\n# Geneseed\n\nActive packs: none\n<!-- END GENESEED -->\n');
    assert.deepEqual(doctrinesOfDir(d), [],
      '`none` is a real configuration and must read as the empty selection, not as unknown');

    const cmds = hookCommands(hookGroups(path.join(d, 'dotclaude'), hookRunnerEntry(),
      doctrinesOfDir(d)));
    assert.ok(!cmds.some(consentGate),
      `an explicit \`none\` left the consent gate wired: ${cmds.join(' | ')}`);
  });
});

test('a re-emit with the process pack off UNWIRES the consent gate it previously managed', () => {
  // The upgrade round trip, and the half that makes the toggle two-way: changing the group in
  // `hookGroups` only stops the old one being ADDED. `mergeClaudeSettings` prunes every
  // recorded group that is no longer canonical, which is what takes it back out of settings.json.
  withDir((d) => {
    const cfg = path.join(d, 'settings_test');
    fs.mkdirSync(cfg);
    const settings = path.join(cfg, 'settings.json');
    fs.writeFileSync(settings, '{}');

    const [, claimed] = captured(() => mergeClaudeSettings(settings, null,
      hookRunnerEntry(), ['craft', 'process']));
    const wired = readJson(settings).hooks.PreToolUse
      .flatMap((g) => g.hooks.map((h) => h.command));
    assert.ok(wired.some(consentGate), `the first emit wired no consent gate: ${wired}`);

    captured(() => mergeClaudeSettings(settings, claimed, hookRunnerEntry(), ['craft']));
    const after = readJson(settings).hooks.PreToolUse
      .flatMap((g) => g.hooks.map((h) => h.command));
    assert.ok(!after.some(consentGate),
      `the consent gate was left orphaned in settings.json: ${after.join(' | ')}`);
    assert.equal(after.filter((c) => c.includes('git-gate')).length, 1,
      `exactly one git gate (Law IV, --no-consent) should remain: ${after.join(' | ')}`);
    assert.ok(after.some((c) => c.includes('rule-gate')), `the prune took too much: ${after}`);
  });
});

// ---------------------------------------------------------------------------------------------
// `RebuildAllTests` — rebuild every ACTIVE install, best-effort.
//
// THE REFERENCE MOCKS FOUR THINGS AND ONE OF THEM DOES NOT EXIST HERE. It replaces
// `_install_targets`, `_install_state`, `_theme_of_dir` and `run`, and asserts on the argv of the
// calls `run` recorded. `cmdRebuildAll` calls `driverMain(argv)` IN PROCESS — there is no `run`
// to replace, and a recorded argv would be a copy of the value under test anyway.
//
// SO THE INSTALLS ARE REAL AND SO IS THE FAILURE. Two global installs are emitted through the
// CLI into directories the resolvers discover, and one of them is given a `.geneseed-theme`
// naming a theme that does not exist — a marker a user can produce by hand, or by keeping an
// install across a checkout that dropped a theme. MEASURED: the generator exits 1 on it.
//
// AND THE "NEVER CREATED" ARM COMES FREE. `installTargets` always yields a global row per host,
// so bob and openclaude are present as candidates with nothing installed. They are the reference's
// third row, supplied by the product rather than by the fixture, and what must be true of them
// is that the run leaves no directory behind.

/** Like `captured`, but hands back what was written. */
function capturedOut(fn) {
  const outw = process.stdout.write.bind(process.stdout);
  const errw = process.stderr.write.bind(process.stderr);
  let out = '';
  let err = '';
  process.stdout.write = (c) => { out += c; return true; };
  process.stderr.write = (c) => { err += c; return true; };
  try { return [fn(), out, err]; } finally {
    process.stdout.write = outw;
    process.stderr.write = errw;
  }
}

/** A global install through the PUBLIC entry, so markers and the registry are written too. */
function cliGlobalEmit(kind, extra = []) {
  const r = spawnSync(process.execPath,
    [path.join(String(ROOT), 'bin', 'build-driver.mjs'), '--emit', kind, '--theme', 'neutral',
      ...extra],
    { cwd: String(ROOT), encoding: 'utf8', env: process.env, maxBuffer: 1 << 26, windowsHide: true });
  assert.equal(r.status, 0, `${kind} emit failed (${r.status}): ${(r.stderr || '').slice(-800)}`);
}

// `migrate` reads hook commands out of the settings file the EMIT wired them into
// (`hookSettingsFile`). It used to hand-roll `path.join(root, name)` directly, which dropped the
// `.claude`/`.bob`/`.openclaude` project subfolder entirely and guessed the canonical name
// instead of reading what the install's OWN manifest recorded — missing Bob global's nested
// `settings/settings.json` on a fresh install AND breaking a pre-existing (pre-nesting) Bob
// global install, whose manifest carries no `managed.settings_file` and whose real file is the
// bare `settings.json` the golden CLI matrix's `migrate/a-legacy-bob-install-crosses` cell
// seeds. Every row here is read back through the same two resolvers (`claudeCfg` +
// `settingsFile`) rather than a third copy, against a FILE THE EMIT REALLY WROTE.
test('hookSettingsFile resolves the exact file the emit wires, per host and scope', () => {
  withDir((d) => {
    // Project scope: `<root>/<projectMarker>/settings.local.json`, except Bob (no local
    // variant documented), which keeps the team-shared `settings.json`.
    for (const [host, name] of [
      ['claude', 'settings.local.json'], ['openclaude', 'settings.local.json'],
      ['bob', 'settings.json'],
    ]) {
      const repo = path.join(d, `proj-${host}`);
      projectEmit(host, repo, repo);
      const file = path.join(repo, `.${host}`, name);
      assert.equal(hookSettingsFile(repo, host, 'project'), file, `${host}:project`);
      assert.ok(fs.existsSync(file), `${host}'s own emit did not write ${file}`);
    }

    // Global scope: bare `settings.json`, except Bob which nests one level down (host-compat B1).
    for (const [host, name] of [
      ['claude', 'settings.json'], ['openclaude', 'settings.json'],
      ['bob', path.join('settings', 'settings.json')],
    ]) {
      const cfg = path.join(d, `global-${host}`);
      globalEmit(host, path.join(d, `bundle-${host}`), cfg);
      const file = path.join(cfg, name);
      assert.equal(hookSettingsFile(cfg, host, 'global'), file, `${host}:global`);
      assert.ok(fs.existsSync(file), `${host}'s own emit did not write ${file}`);
    }

    // A manifest with no `managed.settings_file` recorded (no field yet, or none at all) falls
    // back to the bare, pre-nesting `settings.json` the install was ACTUALLY written with, not
    // to wherever a brand-new emit would write — the shape of a pre-existing bob-global install.
    const legacy = path.join(d, 'legacy-bob-global');
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, '.geneseed-manifest.json'), '{"owned": []}\n');
    assert.equal(hookSettingsFile(legacy, 'bob', 'global'), path.join(legacy, 'settings.json'));

    // OpenCode wires no settings file at all — its hooks are a plugin, not a Claude-style merge.
    assert.equal(hookSettingsFile(d, 'opencode', 'project'), null);
    assert.equal(hookSettingsFile(d, 'opencode', 'global'), null);
  });
});

// `migrate` re-emits each install in its OWN values, and the excluded rules are one of them. It
// hand-copied `installProfile` and passed them as `null`, so the re-emit fell back to
// `harness.config.json` and handed back `process 5` — a rule its owner had switched off.
test('migrate keeps the excluded rules of an install excluded', () => {
  withDir((d) => {
    const savedEnv = {};
    for (const v of ['OPENCODE_CONFIG_DIR', 'BOB_CONFIG_DIR', 'OPENCLAUDE_CONFIG_DIR']) {
      savedEnv[v] = process.env[v];
    }
    process.env.OPENCODE_CONFIG_DIR = path.join(d, 'oc-cfg');
    process.env.BOB_CONFIG_DIR = path.join(d, 'bob-none');
    process.env.OPENCLAUDE_CONFIG_DIR = path.join(d, 'openclaude-none');
    try {
      cliGlobalEmit('opencode-global', ['--exclude-rules', 'process 5']);
      const ocCfg = opencodeConfigDir();
      assert.deepEqual(excludedRulesOfDir(ocCfg), ['process.5'], 'the emit did not exclude');

      const [rc, out, err] = capturedOut(() => cmdMigrate({}, { root: path.join(d, 'node_modules', 'geneseed') }));

      assert.equal(rc, 0, `migrate failed:
${out}
${err}`);
      assert.ok(out.includes('re-emitting opencode:global'), `migrate re-emitted nothing:
${out}`);
      assert.deepEqual(excludedRulesOfDir(ocCfg), ['process.5'],
        'migrate re-admitted the excluded rule');
    } finally {
      for (const [v, val] of Object.entries(savedEnv)) {
        if (val === undefined) delete process.env[v]; else process.env[v] = val;
      }
    }
  });
});

// `migrate` replays the excluded skills like `rebuild-all` does, so it owes the same one-line
// notice when a name it reads back has since been merged — on stderr, never stdout.
test('migrate tells the owner when an excluded skill was merged', () => {
  withDir((d) => {
    const savedEnv = {};
    for (const v of ['OPENCODE_CONFIG_DIR', 'BOB_CONFIG_DIR', 'OPENCLAUDE_CONFIG_DIR', 'GENESEED_HOME']) {
      savedEnv[v] = process.env[v];
    }
    // A fresh shim home: the test above leaves a `.migrated` stamp, and a stamped machine
    // has nothing to migrate.
    process.env.GENESEED_HOME = path.join(d, 'gs-home');
    process.env.OPENCODE_CONFIG_DIR = path.join(d, 'oc-cfg');
    process.env.BOB_CONFIG_DIR = path.join(d, 'bob-none');
    process.env.OPENCLAUDE_CONFIG_DIR = path.join(d, 'openclaude-none');
    try {
      cliGlobalEmit('opencode-global', ['--exclude-skills', 'bruno']);
      const carrier = path.join(opencodeConfigDir(), 'AGENT.md');
      const text = fs.readFileSync(carrier, 'utf8');
      assert.ok(text.includes('Excluded skills: bruno'), 'the emit wrote no marker');
      // An install made before the merge: its marker still names the old skill.
      fs.writeFileSync(carrier, text.replace('Excluded skills: bruno', 'Excluded skills: bruno-test-writer'));

      const [rc, out, err] = capturedOut(() => cmdMigrate({}, { root: path.join(d, 'node_modules', 'geneseed') }));

      assert.equal(rc, 0, `migrate failed:
${out}
${err}`);
      const notice = "'bruno-test-writer' is now part of 'bruno' — excluding 'bruno'";
      assert.ok(err.includes(notice), `migrate replayed the old name silently:
${err}`);
      assert.ok(!out.includes(notice), 'the notice went to stdout');
    } finally {
      for (const [v, val] of Object.entries(savedEnv)) {
        if (val === undefined) delete process.env[v]; else process.env[v] = val;
      }
    }
  });
});

test('rebuild-all rebuilds every active install, survives one failing, and creates none', () => {
  withDir((d) => {
    const savedEnv = {};
    for (const v of ['OPENCODE_CONFIG_DIR', 'BOB_CONFIG_DIR', 'OPENCLAUDE_CONFIG_DIR']) {
      savedEnv[v] = process.env[v];
    }
    // Every host inside the sandbox, including the two nothing is installed into — leaving one
    // resolved to its real location would fold the developer's own install into the run.
    process.env.OPENCODE_CONFIG_DIR = path.join(d, 'oc-cfg');
    process.env.BOB_CONFIG_DIR = path.join(d, 'bob-none');
    process.env.OPENCLAUDE_CONFIG_DIR = path.join(d, 'openclaude-none');
    try {
      cliGlobalEmit('claude-global');
      cliGlobalEmit('opencode-global');
      const claudeCfg = claudeConfigDir();
      const ocCfg = opencodeConfigDir();
      assert.equal(installState(claudeCfg, 'claude', 'global'), 'active');
      assert.equal(installState(ocCfg, 'opencode', 'global'), 'active');

      // The failure, made real: a theme marker naming a theme this checkout does not have.
      fs.writeFileSync(path.join(ocCfg, '.geneseed-theme'), 'no-such-theme\n');

      const [rc, out, err] = capturedOut(() => rebuildAll());

      assert.equal(rc, 1, 'a failing install must make the whole run non-zero');
      const lines = out.split('\n').filter((l) => /^\[rebuild-all] \w+:global /.test(l));
      assert.equal(lines.length, 2,
        `an install with nothing in it was rebuilt (or an active one skipped):\n${out}`);
      assert.ok(lines.some((l) => l.includes('emit=claude-global')), out);
      assert.ok(lines.some((l) => l.includes('emit=opencode-global')), out);
      // EXACTLY ONE FAILED, AND IT IS THE ONE THAT WAS BROKEN. "Best effort" is the whole claim
      // of the class, and `rc === 1` alone is equally satisfied by a run in which BOTH installs
      // failed — CLAUDE.md would still be on disk from the emit above, so the artefact cannot
      // settle it either. The count and the name can.
      const failed = err.split('\n').filter((l) => l.includes('FAILED'));
      assert.equal(failed.length, 1, `expected one failing install, got:\n${err}`);
      assert.ok(failed[0].includes('opencode:global'), failed[0]);
      assert.equal(installState(claudeCfg, 'claude', 'global'), 'active');

      // An absent install is never CREATED. A rebuild that treated a candidate row as a target
      // would install Geneseed into two hosts the user never asked for.
      for (const v of ['BOB_CONFIG_DIR', 'OPENCLAUDE_CONFIG_DIR']) {
        assert.ok(!fs.existsSync(process.env[v]), `${v} was created by rebuild-all`);
      }
    } finally {
      for (const [v, val] of Object.entries(savedEnv)) {
        if (val === undefined) delete process.env[v]; else process.env[v] = val;
      }
      fs.rmSync(claudeConfigDir(), { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------------------------
// `ProjectBypassesGlobalTests` — a project install must suppress the SAME HOST's global preamble,
// and each host does it its own way.
//
// WHY THE HOSTS DIVERGE HERE, which is the whole class. Claude has a native
// `claudeMdExcludes` key, so the project install names the global `CLAUDE.md` in it. Bob has no
// such key with known semantics, so its bypass is a SHADOWING rules file instead. Getting this wrong does not fail loudly — it doubles the
// preamble in every turn of every session, which reads as the model being verbose.

/** Claude project installs write the personal `settings.local.json`; Bob keeps `settings.json`. */
const projectSettings = (repo, marker = '.claude') => readJson(repo, marker,
  marker === '.bob' ? 'settings.json' : 'settings.local.json');

/** The opt-out env must not leak into any test that did not set it. */
function withoutStackGlobal(fn) {
  const saved = {};
  for (const k of ['GENESEED_STACK_GLOBAL', 'GENESEED_ROOT']) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
}

test('a Claude project emit writes the exclude and a scoped context hook', () => {
  withoutStackGlobal(() => withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo);
    projectEmit('claude', repo, undefined);
    const s = projectSettings(repo);

    // POSIX SPELLING, because the entries are glob patterns where a backslash escapes — a
    // Windows-separated path there matches nothing and the global preamble stacks silently.
    const want = path.resolve(path.join(claudeConfigDir(), 'CLAUDE.md')).split(path.sep).join('/');
    assert.ok((s.claudeMdExcludes ?? []).includes(want),
      `the global CLAUDE.md is not excluded: ${JSON.stringify(s.claudeMdExcludes)}`);

    // The context hook is scope-aware: `--root` is the PROJECT's own .claude.
    const ctx = hookCmds(s).filter((c) => c.includes('context'));
    assert.ok(ctx.length > 0 && ctx[0].includes('--root'), JSON.stringify(ctx));
    assert.ok(ctx[0].includes(path.join(repo, '.claude')), ctx[0]);

    // Recorded, so deactivate and uninstall can remove exactly it and nothing else.
    const managed = readJson(repo, '.claude', GLOBAL_MANIFEST).managed;
    assert.ok((managed.settings_excludes ?? []).includes(want), JSON.stringify(managed));
  }));
});

test('a Claude global emit writes no exclude at all', () => {
  // The counterpart: there is nothing above a global install to suppress, and an exclude
  // written there would silence the very file that install just wrote.
  withoutStackGlobal(() => withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    globalEmit('claude', path.join(d, 'bundle'), cfg);
    assert.ok(!('claudeMdExcludes' in readJson(cfg, 'settings.json')));
  }));
});

test('an OpenClaude project emit keeps the repo root clean and excludes ITS global preamble', () => {
  // OpenClaude is a Claude Code fork with its own config dir, so three things differ from the
  // Claude row above and each one fails silently if wrong. The preamble goes in
  // `.openclaude/CLAUDE.md` (a root CLAUDE.md is skipped by OpenClaude whenever an AGENTS.md
  // exists). The exclude names `~/.openclaude/CLAUDE.md`: naming Claude's would leave
  // OpenClaude's global preamble stacked. And the context hook says `--host openclaude`, so it
  // drops the root file OpenClaude loads natively.
  withoutStackGlobal(() => withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo);
    projectEmit('openclaude', repo, undefined);
    assert.ok(!fs.existsSync(path.join(repo, 'CLAUDE.md')), 'the emit wrote a root CLAUDE.md');
    assert.ok(read(repo, '.openclaude', 'CLAUDE.md').includes('BEGIN GENESEED'),
      'the preamble is not in .openclaude/CLAUDE.md');

    const s = projectSettings(repo, '.openclaude');
    const want = path.resolve(path.join(openclaudeConfigDir(), 'CLAUDE.md'))
      .split(path.sep).join('/');
    assert.deepEqual(s.claudeMdExcludes, [want]);
    // No env at all: OpenClaude's source has no depth-cap variable (checked on 0.31), and the learn model rides in
    // the hook (O13). OpenClaude has no tier default, so `light` is the session model (spec Q2): `--learn-model session`.
    assert.equal(s.env, undefined);
    assert.ok(hookCmds(s).filter((c) => c.includes(' learn ')).every((c) => c.includes(' --learn-model session ')),
      'every learn hook carries the session model');

    const ctx = hookCmds(s).filter((c) => c.includes(' context '));
    assert.ok(ctx.length > 0 && ctx.every((c) => c.includes('--host openclaude')),
      JSON.stringify(ctx));
    // The gates speak Claude's dialect; `git-gate` and `learn` still carry `--host openclaude`,
    // because the global stand-down keys its marker on it, not on the (relocatable) folder name.
    // `rule-gate` does not stand down, so it carries none.
    for (const verb of [' git-gate ', ' learn ']) {
      assert.ok(hookCmds(s).some((c) => c.includes(verb) && c.includes('--host openclaude')), verb);
    }
    assert.ok(hookCmds(s).some((c) => c.includes(' rule-gate ') && !c.includes('--host')));
  }));
});

test('a Bob project emit ships a slim rules stub and no exclude', () => {
  // Bob's bypass is the rules file, NOT claudeMdExcludes — a Claude-only key whose Bob
  // semantics are unknown. The project ships `.bob/rules/geneseed.md`, always injected, and it
  // is a STUB: the root AGENTS.md already auto-loads the preamble, so a full second copy would
  // add a third. It shadows nothing (see the BOB1 test below); it says which copy applies.
  withoutStackGlobal(() => withDir((d) => {
    const repo = path.join(d, 'bobrepo');
    fs.mkdirSync(repo);
    projectEmit('bob', repo, undefined);
    assert.ok(!('claudeMdExcludes' in projectSettings(repo, '.bob')));

    // ⚠ READ AS PYTHON READS. `writeText` translates `\n` to `os.linesep`, so this file really
    // is CRLF on Windows (gated as mutation M1), while `BOB_RULES_STUB` is a `\n` source
    // literal. The reference's `read_text` collapses the pair and the comparison passes there;
    // Node's does not. Reproducing the decode keeps the assertion whole — weakening it to a
    // `.includes()` would stop it from noticing an edit to the stub's body.
    const stub = readTextPy(path.join(repo, '.bob', 'rules', 'geneseed.md'));
    assert.equal(stub, BOB_RULES_STUB);
    assert.ok(stub.length < 1000, 'the stub rides every turn — keep it slim');
    assert.ok(stub.includes('AGENTS.md'), 'the stub does not point at the real carrier');

    // …and the preamble itself is in the root AGENTS.md managed block, not duplicated.
    const agentsMd = read(repo, 'AGENTS.md');
    assert.ok(agentsMd.includes('<!-- BEGIN GENESEED -->'));
    assert.ok(agentsMd.length > stub.length);
    assert.ok(new Set(readJson(repo, '.bob', GLOBAL_MANIFEST).owned).has('rules/geneseed.md'));
  }));
});

test('beside a global Bob install, the project stub names the one preamble that applies (BOB1)', () => {
  // HOW BOB LOADS RULES, read (not run) in bob-code 2.2.3 `dist/extension.js`: its rule loader
  // reads `~/.bob/rules/` and `<workspace>/.bob/rules/` as TWO separate lists and renders them
  // as separate groups, in this order: `workspace_rules`, `agents_md` (the repo-root AGENTS.md),
  // `global_rules`. Nothing drops a global file because a workspace file has its name. So a
  // same-named stub shadows nothing, and both preambles load; the earlier stub said it shadowed.
  // No file a project emit writes can stop the global load (the global file serves every
  // workspace, and the committed AGENTS.md serves teammates with no global install), so the
  // stub is a precedence line instead: Bob shows it FIRST, and it tells the model which copy
  // to drop. This models the effective rule set from the emitted files and checks that line.
  withoutStackGlobal(() => withDir((d) => {
    const cfg = path.join(d, 'dotbob');
    const repo = path.join(d, 'bobrepo');
    fs.mkdirSync(repo);
    globalEmit('bob', path.join(d, 'bundle'), cfg);
    projectEmit('bob', repo, undefined);
    const files = (dir) => fs.readdirSync(dir).map((n) => readTextPy(path.join(dir, n)));
    const effective = {
      workspace_rules: files(path.join(repo, '.bob', 'rules')),
      agents_md: [read(repo, 'AGENTS.md')],
      global_rules: files(path.join(cfg, 'rules')),
    };
    // The preamble opens with the first-reply override (`bobFirstReply`); count the copies.
    const preambles = Object.values(effective).flat()
      .filter((t) => t.includes('**First-reply override')).length;
    assert.equal(preambles, 2, 'Bob loads the global preamble and the AGENTS.md one');
    const [stub] = effective.workspace_rules;
    assert.equal(effective.workspace_rules.length, 1);
    assert.ok(!/shadow/i.test(stub), 'the stub still claims a shadowing Bob does not do');
    assert.ok(stub.includes('ignore the global Geneseed rules file `~/.bob/rules/geneseed.md`'),
      'the stub does not tell the model to drop the global copy');
    assert.ok(stub.includes('repo-root `AGENTS.md`'), 'the stub does not name the copy that applies');
  }));
});

test('a Bob global emit puts the FULL preamble in rules and writes no AGENTS.md', () => {
  // A global `~/.bob/AGENTS.md` is not auto-loaded by Bob, so writing one would be a file
  // nothing reads. `rules/geneseed.md` is the channel that actually injects, and at global
  // scope it carries the whole preamble rather than the stub.
  withoutStackGlobal(() => withDir((d) => {
    const cfg = path.join(d, 'dotbob');
    globalEmit('bob', path.join(d, 'bundle'), cfg);
    const rules = read(cfg, 'rules', 'geneseed.md');
    assert.notEqual(rules, BOB_RULES_STUB);
    assert.ok(rules.length > 5000, `the global rules file is only ${rules.length} bytes`);
    assert.ok(!fs.existsSync(path.join(cfg, 'AGENTS.md')));

    // No managed block to record — but it must still read as Claude-STYLE, or `cmd_uninstall`
    // picks OpenCode's reversal for `~/.bob` and leaves the manifest's files behind.
    const managed = readJson(cfg, GLOBAL_MANIFEST).managed;
    assert.ok(!('claude_md' in managed));
    assert.equal(manifestIsClaude(cfg), true);
    // BOB'S OWN CONTRACT (its hooks doc and 2.0.2 changelog): the global hooks
    // file is the NESTED `settings/settings.json`; Bob has five events and Geneseed uses three
    // — SessionStart (context, plain stdout), PreToolUse (ONE `tool-gate` group, deliberately
    // NO matcher — host-compat O1, revisited: an allow-list from Bob's own tool list would
    // fail open on tool drift, and a deny-list needs an unverified regex dialect — `--host
    // bob` so a refusal is exit 2), Stop (learn) — and a fourth since the activity view,
    // UserPromptSubmit (`activity`, the turn's start). `SubagentStop`/`PreCompact` are not Bob
    // events and must not be written; a flat `settings.json` must not exist either.
    assert.ok(!fs.existsSync(path.join(cfg, 'settings.json')), 'the flat settings.json is the OLD path');
    const settings = readJson(cfg, 'settings', 'settings.json');
    assert.ok(!('claudeMdExcludes' in settings));
    // No depth cap: Bob documents none, and its settings schema is strict.
    assert.ok(!('env' in settings));
    assert.deepEqual(Object.keys(settings.hooks).sort(),
      ['PreToolUse', 'SessionStart', 'Stop', 'UserPromptSubmit']);
    assert.equal(settings.hooks.PreToolUse.length, 1);
    assert.ok(!('matcher' in settings.hooks.PreToolUse[0]));
    // `--root` and `--memory` name the INSTALL dir, not the nested file's parent: derived from
    // the settings path they once said `<cfg>/settings`, where nothing reads memory.
    const cmdOf = (ev) => settings.hooks[ev][0].hooks[0].command;
    assert.ok(cmdOf('PreToolUse').endsWith(` tool-gate --root "${cfg}" --host bob`), cmdOf('PreToolUse'));
    assert.ok(cmdOf('SessionStart').endsWith(` context --root "${cfg}" --host bob || exit 0`), cmdOf('SessionStart'));
    // `learn --host bob`: the global stand-down keys its marker on `--host`, so a global moved by
    // `$BOB_CONFIG_DIR` still stands down beside a project `.bob`.
    assert.ok(cmdOf('Stop').endsWith(` learn --memory "${path.join(cfg, 'memory')}" --host bob || exit 0`), cmdOf('Stop'));
    assert.equal(managed.settings_file, path.join('settings', 'settings.json'));
  }));
});

test('a Bob emit writes a folder skill\'s own directory where the skill names it', () => {
  // Claude Code tells the model each skill's base directory when it loads one, so a folder
  // skill can say `node <this-skill-directory>/scripts/…`. Bob hands over the text alone, and
  // the model went looking through the filesystem for the hole. So the Bob emit fills it in:
  // relative to the workspace root per repo (where Bob runs commands, and what survives a
  // teammate's checkout of a committed `.bob/`), absolute globally (no workspace to be
  // relative to). The Claude emit must keep the placeholder — its host already answers it.
  withoutStackGlobal(() => withDir((d) => {
    const repo = path.join(d, 'bobrepo3');
    fs.mkdirSync(repo);
    projectEmit('bob', repo, undefined);
    const project = read(repo, '.bob', 'skills', 'token-report', 'SKILL.md');
    assert.ok(project.includes('node .bob/skills/token-report/scripts/token_report.mjs'), project);
    assert.ok(!project.includes('<this-skill-directory>'));

    const cfg = path.join(d, 'dotbob3');
    globalEmit('bob', path.join(d, 'bundle3'), cfg);
    const global = read(cfg, 'skills', 'token-report', 'SKILL.md');
    // `/`-separated even on Windows, like the `/scripts/` that follows it.
    assert.ok(global.includes(`node ${path.join(cfg, 'skills', 'token-report').split(path.sep).join('/')}/scripts/`), global);

    const crepo = path.join(d, 'claudrepo3');
    fs.mkdirSync(crepo);
    projectEmit('claude', crepo, undefined);
    assert.ok(read(crepo, '.claude', 'skills', 'token-report', 'SKILL.md')
      .includes('node <this-skill-directory>/scripts/token_report.mjs'));
  }));
});

test('a Bob re-emit migrates the hooks out of the flat settings.json an older emit wrote', () => {
  // Every existing Bob install: Claude-named groups in `~/.bob/settings.json`, recorded in the
  // manifest under `settings_file: "settings.json"`. The `oldSf !== settingsName` branch unwires
  // the recorded groups from the old file and the merge writes the new set to the nested one;
  // the user's own keys in the old file stay.
  withoutStackGlobal(() => withDir((d) => {
    const cfg = path.join(d, 'dotbob-old');
    globalEmit('bob', path.join(d, 'b1'), cfg);
    const man = readJson(cfg, GLOBAL_MANIFEST);
    const nested = readJson(cfg, 'settings', 'settings.json');
    // Forge the old install: the flat file carries the (then-canonical) groups + a user key,
    // the manifest claims them there, and the nested file does not exist.
    const oldGroups = man.managed.settings_hooks.map((r) => r.group);
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({
      mine: true, hooks: { SubagentStop: [oldGroups[0]], Stop: [oldGroups[oldGroups.length - 1]] },
    }));
    man.managed.settings_file = 'settings.json';
    man.managed.settings_hooks = [
      { event: 'SubagentStop', group: oldGroups[0] }, { event: 'Stop', group: oldGroups[oldGroups.length - 1] }];
    fs.writeFileSync(path.join(cfg, GLOBAL_MANIFEST), JSON.stringify(man));
    fs.rmSync(path.join(cfg, 'settings'), { recursive: true });

    globalEmit('bob', path.join(d, 'b2'), cfg);
    assert.deepEqual(readJson(cfg, 'settings.json'), { mine: true },
      'the old file should keep only the user\'s key once Geneseed\'s groups are unwired');
    assert.deepEqual(readJson(cfg, 'settings', 'settings.json'), nested);
    assert.equal(readJson(cfg, GLOBAL_MANIFEST).managed.settings_file, path.join('settings', 'settings.json'));
  }));
});

test('a Bob global re-emit self-heals a stale AGENTS.md, both ways', () => {
  // Older Bob-global emits wrote AGENTS.md as a managed block. A re-emit must clean up after
  // the version that made it — deleting a file Geneseed created WHOLE, excising the block from
  // one the user has written in — rather than leaving a second stale copy of the preamble.
  withoutStackGlobal(() => withDir((d) => {
    const cfg = path.join(d, 'dotbob2');
    const out = path.join(d, 'bundle');
    globalEmit('bob', out, cfg);
    const stale = path.join(cfg, 'AGENTS.md');
    const mp = path.join(cfg, GLOBAL_MANIFEST);

    // (a) created by Geneseed, no user prose -> deleted outright.
    fs.writeFileSync(stale, '<!-- BEGIN GENESEED -->\nold preamble\n<!-- END GENESEED -->\n');
    let man = readJson(mp);
    man.managed.claude_md = { rel: 'AGENTS.md', whole: true };
    fs.writeFileSync(mp, `${JSON.stringify(man, null, 2)}\n`);
    globalEmit('bob', out, cfg);
    assert.ok(!fs.existsSync(stale), 'the stale whole-file AGENTS.md survived');
    assert.ok(!('claude_md' in readJson(mp).managed), 'the stale claim was kept');

    // (b) the user has written in it -> the block goes, their prose stays.
    fs.writeFileSync(stale, 'my own notes\n<!-- BEGIN GENESEED -->\nold\n<!-- END GENESEED -->\n');
    man = readJson(mp);
    man.managed.claude_md = { rel: 'AGENTS.md', whole: false };
    fs.writeFileSync(mp, `${JSON.stringify(man, null, 2)}\n`);
    globalEmit('bob', out, cfg);
    assert.ok(fs.existsSync(stale), "the user's own AGENTS.md was deleted");
    assert.ok(read(stale).includes('my own notes'));
    assert.ok(!read(stale).includes('BEGIN GENESEED'));
  }));
});

test('a Bob re-emit strips an exclude an older emit had written', () => {
  // Older emits put the global AGENTS.md into claudeMdExcludes. A re-emit must remove it from
  // BOTH the settings file and the manifest — carrying it forward would leave Bob honouring a
  // Claude-only key against a file that is no longer the carrier.
  withoutStackGlobal(() => withDir((d) => {
    const repo = path.join(d, 'bobrepo2');
    fs.mkdirSync(repo);
    projectEmit('bob', repo, undefined);

    const staleEntry = path.resolve(path.join(bobConfigDir(), 'AGENTS.md'));
    const sp = path.join(repo, '.bob', 'settings.json');
    const s = readJson(sp);
    s.claudeMdExcludes = [staleEntry];
    fs.writeFileSync(sp, `${JSON.stringify(s, null, 2)}\n`);
    const mp = path.join(repo, '.bob', GLOBAL_MANIFEST);
    const man = readJson(mp);
    man.managed.settings_excludes = [staleEntry];
    fs.writeFileSync(mp, `${JSON.stringify(man, null, 2)}\n`);

    projectEmit('bob', repo, undefined);
    assert.ok(!('claudeMdExcludes' in projectSettings(repo, '.bob')));
    assert.ok(!('settings_excludes' in readJson(mp).managed));
  }));
});

test('GENESEED_STACK_GLOBAL suppresses the exclude, and toggles cleanly both ways', () => {
  // The opt-out for someone who WANTS both preambles. Asserted as a round trip rather than
  // once: an emit that only ever added, or only ever removed, would pass a single direction.
  withoutStackGlobal(() => withDir((d) => {
    const repo = path.join(d, 'repo2');
    fs.mkdirSync(repo);

    process.env.GENESEED_STACK_GLOBAL = '1';
    projectEmit('claude', repo, undefined);
    assert.ok(!('claudeMdExcludes' in projectSettings(repo)), 'the opt-out was ignored');

    delete process.env.GENESEED_STACK_GLOBAL;
    projectEmit('claude', repo, undefined);
    assert.ok('claudeMdExcludes' in projectSettings(repo), 'the exclude was not restored');

    process.env.GENESEED_STACK_GLOBAL = '1';
    projectEmit('claude', repo, undefined);
    assert.ok(!('claudeMdExcludes' in projectSettings(repo)), 'the exclude was not stripped again');
  }));
});

test('a re-emit migrates hooks out of the team-shared settings.json', () => {
  // An older install wired machine-absolute hooks into the SHARED settings.json — the file a
  // team commits. A re-emit must unwire them there, through the recorded claims, and wire
  // settings.local.json instead; otherwise every teammate keeps inheriting hooks pointing at
  // one developer's interpreter, for ever.
  withoutStackGlobal(() => withDir((d) => {
    const repo = path.join(d, 'repo3');
    fs.mkdirSync(repo);
    projectEmit('claude', repo, undefined);
    const cfg = path.join(repo, '.claude');

    // Rewind to the old layout: the hooks live in settings.json and the manifest says so.
    fs.writeFileSync(path.join(cfg, 'settings.json'), read(cfg, 'settings.local.json'));
    fs.unlinkSync(path.join(cfg, 'settings.local.json'));
    const man = readJson(cfg, GLOBAL_MANIFEST);
    man.managed.settings_file = 'settings.json';
    fs.writeFileSync(path.join(cfg, GLOBAL_MANIFEST), JSON.stringify(man));

    projectEmit('claude', repo, undefined);
    assert.deepEqual(geneseedCmds(readJson(cfg, 'settings.json')), [],
      'hooks were left in the team-shared settings.json');
    assert.ok(geneseedCmds(projectSettings(repo)).length > 0,
      'the hooks did not arrive in the personal file either — they were just lost');
    assert.equal(readJson(cfg, GLOBAL_MANIFEST).managed.settings_file, 'settings.local.json');
  }));
});

test('the Bob global rules pointers are absolute, the project ones stay relative (BOB2)', () => {
  // `~/.bob`'s carrier is `rules/geneseed.md`, one level BELOW the stores it points at. A `../`
  // pointer does not climb from there: Bob keeps only a rule file's NAME (bob-code 2.2.3
  // `dist/extension.js`, read not run: the loader stores `{filename, content}` and renders
  // `#### geneseed.md`), so the model resolves `../memory` from the WORKSPACE, where nothing
  // is. A global pointer is therefore the store's absolute path, `/`-separated so a Windows
  // path never mixes separators. It is a code span, not a link: an absolute link target is
  // what `linkProblems` refuses as non-hermetic.
  withoutStackGlobal(() => withDir((d) => {
    const cfg = path.join(d, 'dotbob3');
    const cfgPosix = cfg.split(path.sep).join('/');
    globalEmit('bob', path.join(d, 'bundle'), cfg);
    const rules = read(cfg, 'rules', 'geneseed.md');
    assert.ok(!rules.includes('../'), 'a workspace-relative ../ pointer survived');
    assert.ok(rules.includes(`\`${cfgPosix}/memory/README.md\``), 'the memory pointer is not absolute');
    assert.ok(rules.includes(`\`${cfgPosix}/notebook/\``), 'the notebook pointer is not absolute');
    assert.ok(!rules.includes('\\'), 'a backslash separator reached the rules file');
    assert.deepEqual(rules.match(/\]\((?:[A-Za-z]:)?\/[^)]*\)/g), null, 'an absolute link target');

    // A project install is resolved from the workspace root, which is where its AGENTS.md is:
    // its pointers stay relative (`.bob/…`), so a committed AGENTS.md works in any checkout.
    const repo = path.join(d, 'bobrepo');
    fs.mkdirSync(repo);
    projectEmit('bob', repo, undefined);
    const agentsMd = read(repo, 'AGENTS.md');
    assert.ok(agentsMd.includes('](.bob/memory/README.md)'), 'the project memory link is not relative');
    assert.ok(!agentsMd.includes(cfgPosix) && !agentsMd.includes('../'));
  }));
});

// ---------------------------------------------------------------------------------------------
// The detector itself — `globalHookStandingDown` and the `context` verb in front of it.
//
// ⚠ THE FIXTURE'S OWN PRECONDITION, and the reference hit it too. The detector walks cwd AND
// EVERY PARENT looking for a marker dir carrying the manifest. The sandbox lives under the user
// profile, so on a developer machine that walk can escape it and find a REAL install — under the
// product that is correct behaviour, but in a test it makes an "elsewhere" directory look like a
// project install. The reference solved it by monkeypatching the manifest FILENAME to a sentinel;
// ESM cannot rebind that, so the interference is MEASURED instead and the two assertions that
// depend on absence are skipped with the offending path named. Measured at the time of writing:
// no interfering ancestor on this machine, and none is possible under a CI runner's /tmp.

/** The first ancestor of `dir` carrying `<marker>/<manifest>`, or null. */
function ancestorInstall(dir, marker) {
  let d = path.resolve(dir);
  for (;;) {
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
    if (fs.existsSync(path.join(d, marker, GLOBAL_MANIFEST))) return path.join(d, marker);
  }
}

// A manifest that records the three stand-down verbs as wired, plus the `settings.json` that
// carries them, the way a live emit leaves both: the stand-down needs `managed.settings_hooks` to
// name the verb AND the settings file to still run it, not just a manifest (final review C1), and
// each command written as this machine's emit writes it, with the install's own `--root` (S1).
const mkInstall = (parent, marker = '.claude') => writeWiredInstall(path.join(parent, marker));

test('the global hook stands down only for a project install of its own host', (t) => {
  withoutStackGlobal(() => withDir((d) => {
    const gcfg = mkInstall(path.join(d, 'home'));               // the ~/.claude analogue
    const repo = path.join(d, 'repo');
    const pcfg = mkInstall(repo);                               // the project's own .claude

    // In the repo, the global hook stands down — the project's hook is about to inject.
    assert.equal(globalHookStandingDown(gcfg, repo, null, 'context'), true);
    // The project's OWN hook never stands down for itself. Path equality is case-folded on
    // Windows, which is why this is an identity check and not a string compare.
    assert.equal(globalHookStandingDown(pcfg, repo, null, 'context'), false);
    // NO UP-WALK (Task 11 review, round 3): a session whose project dir is a SUBDIRECTORY of the
    // repo does not count as being in it. Claude reads the shared `.claude/settings.json` from
    // the session's primary working directory only (`settings.md`), so the repo's project hooks
    // may never have loaded there; a doubled gate is safe, a silenced one is not.
    const sub = path.join(repo, 'a', 'b');
    fs.mkdirSync(sub, { recursive: true });
    assert.equal(globalHookStandingDown(gcfg, sub, null, 'context'), false);

    // The two that depend on finding NOTHING — see the header.
    const empty = path.join(d, 'elsewhere');
    fs.mkdirSync(empty);
    const blocker = ancestorInstall(empty, '.claude');
    if (blocker) t.diagnostic(`skipped: an ancestor of the sandbox is a .claude install (${blocker})`);
    else assert.equal(globalHookStandingDown(gcfg, empty, null, 'context'), false, 'the global hook went silent '
      + 'outside any project, so nothing would inject at all');

    // PER HOST: a project `.claude` must never silence a global `.bob`. Different marker,
    // different install — the two hosts stack deliberately.
    const bobg = mkInstall(path.join(d, 'bobhome'), '.bob');
    const bobBlocker = ancestorInstall(repo, '.bob');
    if (bobBlocker) t.diagnostic(`skipped: an ancestor of the sandbox is a .bob install (${bobBlocker})`);
    else assert.equal(globalHookStandingDown(bobg, repo, null, 'context'), false,
      "a project .claude silenced a global .bob — the hosts' hooks are not independent");
  }));
});

test('the stand-down marker comes from --host, so a relocated global still stands down', (t) => {
  // THE MARKER RULE (host-compat Claude B9, OpenClaude I2, Bob B4). The detector looks for a
  // project install under the global's OWN host marker. It used to read that marker off the
  // global dir's folder name, so a global moved by `$CLAUDE_CONFIG_DIR`, `$BOB_CONFIG_DIR` or
  // `$OPENCLAUDE_CONFIG_DIR` (folder `claude-work`, `bob-cfg`, …) matched no marker and never
  // stood down: two injections, two gates, two learns. Now: an explicit `--host` names the
  // marker; with no `--host` (Claude's commands, and any emitted before the gates carried one), a
  // folder named like a marker is that marker, else the root's own `.geneseed-emit` names it, and
  // with neither it NEVER stands down: guessing Claude silenced a pre-`--host` relocated
  // OpenClaude gate beside a project `.claude`, and OpenClaude loads no `.claude` hooks — no gate.
  withoutStackGlobal(() => withDir((d) => {
    const rows = [
      // [global folder, --host, its .geneseed-emit, project marker in the repo, stands down?, why]
      ['.claude', null, null, '.claude', true, 'the default ~/.claude'],
      ['claude-work', null, 'claude-global', '.claude', true, '$CLAUDE_CONFIG_DIR, keyed on the emit marker'],
      ['bob-cfg', 'bob', null, '.bob', true, '$BOB_CONFIG_DIR, keyed on --host bob'],
      ['oc-cfg', 'openclaude', null, '.openclaude', true, '$OPENCLAUDE_CONFIG_DIR, keyed on --host'],
      ['.openclaude', null, null, '.openclaude', true, 'an older OpenClaude gate with no --host'],
      ['oc-cfg', 'openclaude', null, '.claude', false, 'a project .claude never silences OpenClaude'],
      ['oc-cfg', null, 'openclaude-global', '.claude', false, 'nor a pre---host relocated OpenClaude'],
      ['claude-work', null, null, '.claude', false, 'no --host, no marker name, no emit: never'],
      ['claude-work', null, 'claude-global', '.bob', false, 'a project .bob never silences Claude'],
      ['.bob', 'bob', null, '.openclaude', false, 'a project .openclaude never silences Bob'],
    ];
    rows.forEach(([folder, host, emit, projMarker, expected, why], i) => {
      const gcfg = mkInstall(path.join(d, `home${i}`), folder);
      if (emit) fs.writeFileSync(path.join(gcfg, '.geneseed-emit'), `${emit}\n`);
      const repo = path.join(d, `repo${i}`);
      mkInstall(repo, projMarker);
      const blocker = expected ? null : ancestorInstall(repo, projMarker);
      if (blocker) { t.diagnostic(`row ${i} skipped: ancestor install ${blocker}`); return; }
      assert.equal(globalHookStandingDown(gcfg, repo, host, 'context'), expected, `row ${i}: ${why}`);
    });
    // The opt-out wins over every row: GENESEED_STACK_GLOBAL stacks the global on purpose.
    const gcfg = mkInstall(path.join(d, 'homeS'), 'claude-work');
    fs.writeFileSync(path.join(gcfg, '.geneseed-emit'), 'claude-global\n');
    const repo = path.join(d, 'repoS');
    mkInstall(repo);
    process.env.GENESEED_STACK_GLOBAL = '1';
    assert.equal(globalHookStandingDown(gcfg, repo, null, 'context'), false, 'the opt-out was ignored');
  }));
});

test('another GLOBAL install in the project dir is never a project install', () => {
  // THE MULTI-ACCOUNT CASE (Task 11 review, Critical). `CLAUDE_CONFIG_DIR=~/.claude-work` is the
  // docs' own example, and it leaves `~/.claude` in place. A session whose project dir is `~`
  // (or, before round 3 removed the up-walk, any dir under it) finds
  // `~/.claude/.geneseed-manifest.json`; treating that as a project install silenced context,
  // git-gate (Law IV) and learn with no project gate to replace them. A candidate is a GLOBAL, never a project, when its own
  // `.geneseed-emit` names a `-global` emit, or when it is a host's global dir (its default
  // `~/<marker>` or the env-resolved one) — the second catches a leftover with no emit marker.
  withoutStackGlobal(() => withDir((d) => {
    const home = os.homedir();                    // sandboxed by sandboxProcessHome above
    const work = mkInstall(path.join(d, 'acct'), 'claude-work');
    fs.writeFileSync(path.join(work, '.geneseed-emit'), 'claude-global\n');
    const below = path.join(home, 'src', 'repo');  // no install of its own
    fs.mkdirSync(below, { recursive: true });
    const dotClaude = path.join(home, '.claude');
    const preexisting = fs.existsSync(dotClaude);
    assert.ok(!preexisting, `the sandboxed home already has ${dotClaude}`);
    try {
      // Row 1: two Claude globals, one relocated, both carrying their emit marker.
      mkInstall(home, '.claude');
      fs.writeFileSync(path.join(dotClaude, '.geneseed-emit'), 'claude-global\n');
      assert.equal(globalHookStandingDown(work, home, null, 'context'), false,
        'the relocated global stood down for the other global ~/.claude');
      // Row 2: a leftover ~/.claude with a manifest but no emit marker — still a global.
      fs.rmSync(path.join(dotClaude, '.geneseed-emit'));
      assert.equal(globalHookStandingDown(work, home, null, 'context'), false,
        'the relocated global stood down for a leftover ~/.claude');
      // Control: a real project install below home still silences the global.
      mkInstall(below, '.claude');
      assert.equal(globalHookStandingDown(work, below, null, 'context'), true,
        'a genuine project install no longer silences the global');
    } finally {
      fs.rmSync(dotClaude, { recursive: true, force: true });
      fs.rmSync(path.join(home, 'src'), { recursive: true, force: true });
    }
  }));
});

test('the context verb is silent when it stands down, and the opt-out un-silences it', (t) => {
  // The detector, reached through the verb a hook actually runs. Silence is the contract: the
  // global hook writes NOTHING in a repo that has its own install, because whatever it wrote
  // would be a second copy of the same context.
  withoutStackGlobal(() => withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo);
    projectEmit('claude', repo, undefined);          // a real project install + repo/CLAUDE.md
    // The emitted CLAUDE.md is Claude's own native root and is no longer injected (the host
    // already has it), so the repo needs a doc of its own for the project hook to say anything.
    fs.writeFileSync(path.join(repo, 'README.md'), '# repo\n', 'utf8');
    const gcfg = mkInstall(path.join(d, 'home'));     // a foreign global install
    process.env.GENESEED_ROOT = repo;

    const blocker = ancestorInstall(repo, '.claude');
    if (blocker) t.diagnostic(`fixture note: an ancestor .claude install exists (${blocker})`);

    const [rc, silent] = capturedOut(() => cmdContext({ root: gcfg }));
    assert.equal(rc, 0, 'standing down is not an error');
    assert.equal(silent.trim(), '', `the global hook injected in a repo that has its own:\n${silent}`);

    // The project's own hook DOES inject — without this the silence above is equally satisfied
    // by a verb that has stopped producing anything at all.
    const [, own] = capturedOut(() => cmdContext({ root: path.join(repo, '.claude') }));
    assert.ok(own.includes('PROJECT CONTEXT'), `the project hook injected nothing:\n${own}`);

    // The opt-out: GENESEED_STACK_GLOBAL makes the global hook inject too, deliberately.
    process.env.GENESEED_STACK_GLOBAL = '1';
    const [, stacked] = capturedOut(() => cmdContext({ root: gcfg }));
    assert.ok(stacked.includes('PROJECT CONTEXT'), `the opt-out was ignored:\n${stacked}`);
  }));
});

test('the whole payload stays under 9 000 chars: an eager doc that does not fit is listed lazy', () => {
  // Written out, not recorded: Claude Code persists a hook's stdout past ~10k chars to a file and
  // shows the model a 2 KB preview, so a 25.6 KB payload lost everything after its first lines.
  // The payload, headers included, stays under 9 000. An eager doc that does not fit whole is
  // listed lazy with the reason — never cut mid-section, never silently dropped — and a small
  // doc after it still fits.
  withDir((d) => {
    const line = 'x'.repeat(99) + '\n';
    // Discovery order is case-folded: AGENTS (4 000 B, fits), CONTRIBUTING (6 000 B, would pass
    // the 7 500-char eager share), PROFILE (tiny, fits), README (6 000 B, does not fit either).
    fs.writeFileSync(path.join(d, 'AGENTS.md'), line.repeat(40), 'utf8');
    fs.writeFileSync(path.join(d, 'CONTRIBUTING.md'), line.repeat(60), 'utf8');
    fs.writeFileSync(path.join(d, 'PROFILE.md'), '# p\n', 'utf8');
    fs.writeFileSync(path.join(d, 'README.md'), line.repeat(60), 'utf8');
    const prev = process.env.GENESEED_ROOT;
    process.env.GENESEED_ROOT = d;
    try {
      const [rc, out] = capturedOut(() => cmdContext({}));
      assert.equal(rc, 0);
      assert.ok(out.includes('----- AGENTS.md -----'), 'the first doc fits whole');
      assert.ok(out.includes('----- PROFILE.md -----'), 'a small doc after a demoted one still fits');
      for (const n of ['CONTRIBUTING.md', 'README.md']) {
        assert.ok(!out.includes(`----- ${n} -----`), `${n} was injected over the budget`);
        assert.ok(out.includes(`- ${n} (eager, but over the session budget`), `${n} not listed lazy`);
      }
      assert.ok(!out.includes('truncated'), 'an eager doc was cut instead of listed');
      assert.ok(out.length < 9000, `payload ${out.length} chars is over budget`);
    } finally {
      if (prev === undefined) delete process.env.GENESEED_ROOT; else process.env.GENESEED_ROOT = prev;
    }
  });
});

test('the lazy listing folds a directory of undescribed docs into one line, and cuts with a count', () => {
  // A docs/ tree of 186 files was 186 lines. Three or more undescribed files sharing a parent
  // directory become `dir/ — N docs`; two stay listed by name (the threshold, both sides); root
  // files are never folded. A listing still too long for the budget ends in a count line.
  withDir((d) => {
    fs.mkdirSync(path.join(d, 'docs', 'many'), { recursive: true });
    fs.mkdirSync(path.join(d, 'docs', 'two'), { recursive: true });
    for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(d, 'docs', 'many', `m${i}.md`), '# m\n');
    for (let i = 0; i < 2; i++) fs.writeFileSync(path.join(d, 'docs', 'two', `t${i}.md`), '# t\n');
    for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(d, `NOTE${i}.md`), '# n\n');
    const prev = process.env.GENESEED_ROOT;
    process.env.GENESEED_ROOT = d;
    try {
      let [, out] = capturedOut(() => cmdContext({}));
      assert.ok(out.includes('  - docs/many/ — 5 docs'), `five files not folded:\n${out}`);
      assert.ok(!out.includes('m0.md'), 'a folded file was still listed by name');
      assert.ok(out.includes('docs/two/t0.md') && out.includes('docs/two/t1.md'),
        'two files were folded below the threshold');
      assert.ok(out.includes('  - NOTE0.md'), 'a root file was folded');

      // Over budget: 400 root files of ~60-char names cannot all be listed in 9 000 chars.
      for (let i = 0; i < 400; i++) {
        fs.writeFileSync(path.join(d, `${'n'.repeat(50)}${i}.md`), '# n\n');
      }
      [, out] = capturedOut(() => cmdContext({}));
      assert.ok(/ {2}- … \d+ more not listed \(session budget\)/.test(out), 'no count line');
      assert.ok(out.length < 9000, `payload ${out.length} chars is over budget`);
    } finally {
      if (prev === undefined) delete process.env.GENESEED_ROOT; else process.env.GENESEED_ROOT = prev;
    }
  });
});

test('the session files reach the hook from the harness dir, and an untouched seed does not', () => {
  // The bug this pins: discovery walks the REPO root, and on a Claude-shaped install every
  // session file sits in `.claude/` — so until 2026-10 none of them reached the session, and
  // the root file told the model to read them "beside this file", where they are not. Three
  // directions: a changed file IS injected, an untouched seed is NOT (it says nothing), and a
  // manifest in the harness dir is honoured when the repo has none of its own.
  // The changed file is PROFILE.md: the install's user-rules.md reaches Claude Code by the
  // `@.claude/user-rules.md` import in CLAUDE.md now (review B1(b)), so the hook leaves it out.
  withoutStackGlobal(() => withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo);
    projectEmit('claude', repo, undefined);
    const cfg = path.join(repo, '.claude');
    assert.ok(fs.existsSync(path.join(cfg, 'context.json')),
      'the claude emit seeds no context.json, yet the root names it');
    fs.appendFileSync(path.join(cfg, 'user-rules.md'), '\n- R1 always state the plan first\n');
    fs.writeFileSync(path.join(cfg, 'PROFILE.md'), '# Profile\nI review every diff myself.\n');
    fs.mkdirSync(path.join(repo, 'docs'));
    fs.writeFileSync(path.join(repo, 'docs', 'house.md'), '# House rules\nno friday deploys\n');
    fs.writeFileSync(path.join(cfg, 'context.json'),
      JSON.stringify({ context: [{ path: 'docs/house.md', load: 'eager' }] }));
    process.env.GENESEED_ROOT = repo;

    const [rc, out] = capturedOut(() => cmdContext({ root: cfg }));
    assert.equal(rc, 0);
    assert.ok(out.includes('=== SESSION FILES'), `no session block:\n${out}`);
    assert.ok(out.includes('----- PROFILE.md -----')
      && out.includes('I review every diff myself.'), `the changed profile is missing:\n${out}`);
    assert.ok(/\r?\n@\.claude\/user-rules\.md\r?\n/.test(fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8')),
      'CLAUDE.md does not import the install\'s rules');
    assert.ok(!out.includes('R1 always state the plan first'), `the imported rules were printed again:\n${out}`);
    for (const seed of ['memory/MEMORY.md', 'notebook/NOTEBOOK.md', 'geneseed-wiki.jsonc']) {
      assert.ok(!out.includes(`----- ${seed} -----`), `the untouched ${seed} seed was injected:\n${out}`);
    }
    assert.ok(out.includes('no friday deploys'), `the harness-dir manifest was ignored:\n${out}`);
  }));
});

// The hook's wiki read across the `wiki.jsonc` -> `geneseed-wiki.jsonc` rename. Each row: the
// files in the harness dir -> the wiki the hook renders (null = nothing injected).
// The rule: the new name wins; the old name is read only when the new one is absent (an install
// not yet re-emitted); a pristine OLD seed is still recognised as a seed and says nothing.
const LEGACY_SEED_TEXT = SESSION_SEEDS['geneseed-wiki.jsonc']
  .replace('// geneseed-wiki.jsonc — declare', '// Geneseed wiki.jsonc — declare');
const manifestOf = (name, root) => JSON.stringify({ wikis: [{ name, path: root }] });
const HOOK_WIKI_READ = [
  // Only the old name: it is read, and reported under the current name.
  { name: 'old name only', files: (d) => ({ 'wiki.jsonc': manifestOf('Old', d) }), want: 'Old' },
  // Both names: the new one wins and the leftover is not injected a second time.
  { name: 'both names', files: (d) => ({ 'wiki.jsonc': manifestOf('Old', d), 'geneseed-wiki.jsonc': manifestOf('New', d) }),
    want: 'New' },
  // A pre-rename seed nobody edited, renamed byte for byte by the build: still a seed, not news.
  { name: 'renamed untouched old seed', files: () => ({ 'geneseed-wiki.jsonc': LEGACY_SEED_TEXT }), want: null },
  // The same untouched old seed not yet renamed: equally silent.
  { name: 'unrenamed untouched old seed', files: () => ({ 'wiki.jsonc': LEGACY_SEED_TEXT }), want: null },
];

for (const row of HOOK_WIKI_READ) {
  test(`the context hook reads the wiki manifest: ${row.name}`, () => withDir((d) => {
    const prev = process.env.GENESEED_WIKI;
    delete process.env.GENESEED_WIKI;
    try {
      for (const [f, t] of Object.entries(row.files(d))) fs.writeFileSync(path.join(d, f), t);
      const wiki = sessionFiles(d).filter((f) => f.rel === 'geneseed-wiki.jsonc');
      assert.deepEqual(wiki.map((f) => f.text), row.want === null ? [] : [`--- wiki: ${row.want} (root: ${d}) ---`]);
    } finally {
      if (prev !== undefined) process.env.GENESEED_WIKI = prev;
    }
  }));
}

// B5: the OpenCode plugin and guard honoured `wiki.json`, the oldest name, and the hook did not, so
// an install that missed the rename kept its wiki on one family only. The hook reads the same names.
test('the context hook reads a manifest left under the oldest name, wiki.json', () => withDir((d) => {
  const prev = process.env.GENESEED_WIKI;
  delete process.env.GENESEED_WIKI;
  try {
    fs.writeFileSync(path.join(d, 'wiki.json'), JSON.stringify({ wikis: [{ name: 'Old', path: d }] }));
    assert.deepEqual(sessionFiles(d).filter((f) => f.rel === 'geneseed-wiki.jsonc')
      .map((f) => path.basename(f.abs)), ['wiki.json']);
  } finally {
    if (prev !== undefined) process.env.GENESEED_WIKI = prev;
  }
}));

/**
 * A global install at `cfg` and an empty machine tier: `XDG_CONFIG_HOME` moved into the sandbox, and
 * `.geneseed-emit` making `cfg` a global the way a real emit does. Runs `cmdContext` from `repo`.
 */
function withTier(fn) {
  return withDir((d) => {
    const prev = ['XDG_CONFIG_HOME', 'GENESEED_ROOT', 'GENESEED_WIKI'].map((v) => [v, process.env[v]]);
    const cfg = path.join(d, 'cfg');
    const repo = path.join(d, 'repo');
    for (const dir of [cfg, repo]) fs.mkdirSync(dir);
    fs.writeFileSync(path.join(cfg, '.geneseed-emit'), 'claude-global\n');
    process.env.XDG_CONFIG_HOME = path.join(d, 'xdg');
    process.env.GENESEED_ROOT = repo;
    delete process.env.GENESEED_WIKI;
    const put = (file, text) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    const context = () => {
      const [rc, out] = capturedOut(() => cmdContext({ root: cfg }));
      assert.equal(rc, 0);
      return out.replace(/\r\n/g, '\n');
    };
    try {
      return fn({ d, cfg, repo, tier: sharedPaths(), put, context });
    } finally {
      for (const [v, val] of prev) {
        if (val === undefined) delete process.env[v]; else process.env[v] = val;
      }
    }
  });
}

// M2: the hook renders the manifest like the OpenCode plugin instead of pasting its JSONC. Written
// out, so the header lines, the file-over-folder override, the exclude and the dot-folder rule all
// show. The lazy listing is the hook's own, relative to the printed root: it folds, for its budget.
test('the context hook renders the wiki: header lines, eager notes, a lazy listing', () => withTier((t) => {
  const vault = path.join(t.d, 'Brain');
  t.put(path.join(vault, 'MAP.md'), '# Map\nthe index\n');
  t.put(path.join(vault, 'Areas', 'one.md'), '# One\n');
  t.put(path.join(vault, 'Areas', 'two.md'), '# Two\n');
  t.put(path.join(vault, 'Journal', 'secret.md'), '# Private\n');
  t.put(path.join(vault, '.obsidian', 'skip.md'), '# Config\n');
  t.put(path.join(t.cfg, 'geneseed-wiki.jsonc'), `// mine
{ "wikis": [{ "name": "Brain", "path": ${JSON.stringify(vault)}, "description": "the vault",
  "conventions": "Areas/one.md", "inbox": "Inbox/", "protected": ["Sanctum/", "Codex/"],
  "entries": [
    { "path": "MAP.md", "load": "eager", "description": "the map" },
    { "path": ".", "load": "lazy" },
    { "path": "Journal", "load": "exclude" }
  ] }] }
`);
  assert.equal(t.context(), `=== SESSION FILES — your harness files, injected at session start (untouched seeds skipped) ===

----- geneseed-wiki.jsonc -----
--- wiki: Brain — the vault (root: ${vault}) ---
  conventions: Areas/one.md (read before your first write there)
  inbox: Inbox/ (drop notes you cannot confidently file)
  protected (never write): Sanctum/, Codex/

----- Brain/MAP.md — the map -----
# Map
the index

--- Lazy entries (load only when the task needs them) ---
  - Areas/one.md
  - Areas/two.md

`);
}));

test('a wiki manifest that declares nothing costs nothing; one that does not parse says so', () => withTier((t) => {
  t.put(path.join(t.cfg, 'geneseed-wiki.jsonc'), '{ "wikis": [] }\n');
  assert.deepEqual(sessionFiles(t.cfg), []);
  // A root that is gone is skipped, as the plugin skips it.
  t.put(path.join(t.cfg, 'geneseed-wiki.jsonc'), manifestOf('Gone', path.join(t.d, 'nowhere')));
  assert.deepEqual(sessionFiles(t.cfg), []);
  const file = path.join(t.cfg, 'geneseed-wiki.jsonc');
  t.put(file, '{ "wikis": [');
  assert.deepEqual(sessionFiles(t.cfg).map((s) => s.text), [`[context] ${file} is not valid JSONC — no wiki loaded.`]);
}));

test('a wiki over the budget lists what does not fit, folds, and stays inside it', () => withTier((t) => {
  // A whole-vault eager entry: 30 notes of 600 B is 18 000 B against a 7 500-char share, so the
  // notes that do not fit are listed with the reason. 400 lazy notes in 400 folders cannot fold,
  // so the listing ends in its count line. None of it may pass the payload budget.
  const vault = path.join(t.d, 'Vast');
  for (let i = 0; i < 30; i += 1) t.put(path.join(vault, 'big', `n${i}.md`), `${'x'.repeat(599)}\n`);
  for (let i = 0; i < 400; i += 1) t.put(path.join(vault, `lazy${i}`, 'note.md'), '# n\n');
  t.put(path.join(t.cfg, 'geneseed-wiki.jsonc'), JSON.stringify({ wikis: [{ name: 'Vast', path: vault,
    entries: [{ path: 'big', load: 'eager' }, ...Array.from({ length: 400 }, (_, i) => ({ path: `lazy${i}`, load: 'lazy' }))] }] }));
  const out = t.context();
  assert.ok(out.includes('----- Vast/big/n0.md -----'), 'the first note fits whole');
  assert.ok(out.includes('(eager, but over the session budget — read on demand)'), `no note was demoted:\n${out}`);
  assert.match(out, / {2}- … \d+ more not listed \(session budget\)/);
  assert.ok(out.length < 9000, `payload ${out.length} chars is over budget`);
}));

test('a wiki walk stops at the depth and file bounds the plugin keeps', () => withTier((t) => {
  // Depth 6 is the plugin's MAX_DEPTH: the folder entry itself is depth 1, so a sixth-level folder
  // is walked and a seventh is not.
  const vault = path.join(t.d, 'Deep');
  t.put(path.join(vault, 'a', 'b', 'c', 'd', 'e', 'six.md'), '# six\n');
  t.put(path.join(vault, 'a', 'b', 'c', 'd', 'e', 'f', 'seven.md'), '# seven\n');
  t.put(path.join(t.cfg, 'geneseed-wiki.jsonc'), JSON.stringify({ wikis: [{ name: 'Deep', path: vault,
    entries: [{ path: '.', load: 'lazy' }] }] }));
  const [wiki] = sessionFiles(t.cfg);
  assert.ok(wiki.text.includes('six.md'), wiki.text);
  assert.ok(!wiki.text.includes('seven.md'), wiki.text);
}));

// A manifest is hand-edited and a note can be locked, and the hook pasted raw text before it parsed
// either. Whatever the wiki does, rc stays 0 and the rules still arrive. Each row: a broken wiki.
const BROKEN_WIKIS = [
  { name: 'an entry path that is a number', entries: [{ path: 5 }, { path: ['a'] }, null, 'x'], want: '--- wiki: W ' },
  { name: 'entries that are no list', entries: 'nope', want: '--- wiki: W ' },
  // An eager note that is gone reports MISSING and costs only itself.
  { name: 'an eager note that is missing', entries: [{ path: 'gone.md', load: 'eager' }], want: '[context] MISSING eager file: [Errno 2]' },
];

for (const row of BROKEN_WIKIS) {
  test(`a broken wiki never costs the session its rules: ${row.name}`, () => withTier((t) => {
    t.put(path.join(t.cfg, 'user-rules.md'), 'R1 plan first\n');
    t.put(path.join(t.cfg, 'geneseed-wiki.jsonc'), JSON.stringify({ wikis: [{ name: 'W', path: t.d, entries: row.entries }] }));
    const out = t.context();
    assert.ok(out.includes('R1 plan first'), out);
    assert.ok(out.includes(row.want), out);
  }));
}

test('a manifest that throws while it renders is reported like one that does not parse', () => withTier((t) => {
  // A wiki name with no string form makes the template literal throw: the catch around the render,
  // not the entry filter, is what keeps the payload.
  const file = path.join(t.cfg, 'geneseed-wiki.jsonc');
  t.put(path.join(t.cfg, 'user-rules.md'), 'R1 plan first\n');
  t.put(file, JSON.stringify({ wikis: [{ name: 'W', path: t.d, protected: [{ toString: 1 }] }] }));
  const out = t.context();
  assert.ok(out.includes('R1 plan first'), out);
  assert.ok(out.includes(`[context] ${file} is not valid JSONC`), out);
}));

// C6: what each file reads on a global install. Each row: the shared and host files -> the heads
// and bodies injected, in order. The rule: rules and the memory map concatenate, shared first;
// PROFILE.md and the wiki are whole, so a non-seed host copy replaces the shared one. The labels
// appear only when the tier has a say in that file; the notebook has no shared layer.
const RULES = 'user-rules.md';
const MEMORY_MAP = 'memory/MEMORY.md';
const TIER_LAYERS = [
  { name: 'rules in the tier alone', shared: { [RULES]: 'shared rule' },
    want: [['user-rules.md (shared)', 'shared rule']] },
  { name: 'rules in both layers: shared first', shared: { [RULES]: 'shared rule' }, host: { [RULES]: 'host rule' },
    want: [['user-rules.md (shared)', 'shared rule'], ['user-rules.md (host: claude)', 'host rule']] },
  { name: 'rules on the host alone', host: { [RULES]: 'host rule' }, want: [['user-rules.md', 'host rule']] },
  { name: 'a memory map in both layers', shared: { [MEMORY_MAP]: 'shared map' }, host: { [MEMORY_MAP]: 'host map' },
    want: [['memory/MEMORY.md (shared)', 'shared map'], ['memory/MEMORY.md (host: claude)', 'host map']] },
  { name: 'a host file back at its seed reads the tier alone',
    shared: { [RULES]: 'shared rule' }, host: { [RULES]: SESSION_SEEDS['user-rules.md'] },
    want: [['user-rules.md (shared)', 'shared rule']] },
  { name: 'a shared seed is no layer', shared: { [RULES]: SESSION_SEEDS['user-rules.md'] }, host: { [RULES]: 'host rule' },
    want: [['user-rules.md', 'host rule']] },
  { name: 'a host profile replaces the whole shared one', shared: { 'PROFILE.md': 'shared me' }, host: { 'PROFILE.md': 'host me' },
    want: [['PROFILE.md (host: claude)', 'host me']] },
  { name: 'a seeded host profile leaves the shared one', shared: { 'PROFILE.md': 'shared me' },
    host: { 'PROFILE.md': SESSION_SEEDS['PROFILE.md'] }, want: [['PROFILE.md (shared)', 'shared me']] },
  { name: 'the notebook has no shared layer', host: { 'notebook/NOTEBOOK.md': 'host note' },
    shared: { 'notebook/NOTEBOOK.md': 'never read' }, want: [['notebook/NOTEBOOK.md', 'host note']] },
];

for (const row of TIER_LAYERS) {
  test(`a global install layers its session files: ${row.name}`, () => withTier((t) => {
    for (const [f, text] of Object.entries(row.shared || {})) t.put(path.join(t.tier.root, f), text);
    for (const [f, text] of Object.entries(row.host || {})) t.put(path.join(t.cfg, f), text);
    const got = sessionFiles(t.cfg).map((s) => [`${s.rel}${s.label ? ` (${s.label})` : ''}`, s.text]);
    assert.deepEqual(got, row.want);
    const out = t.context();
    for (const [head, body] of row.want) assert.ok(out.includes(`----- ${head} -----\n${body}\n`), out);
  }));
}

// The seed's explanation above the rules is for the file's owner, not the agent: sent at every
// SessionStart and SubagentStart it was 1 331 of 4 474 characters. So text above the first
// column-0 `## R<n>` heading that is still the seed, byte for byte once CRLF is folded and its
// trailing newlines trimmed, is dropped. Prose the owner wrote there stays, and so does a seed
// with one word changed.
const SEED_RULES = SESSION_SEEDS['user-rules.md'];
const TWO_RULES = '## R1 — Plan first\nWrite a plan.\n\n## R2 — Test\nRun the tests.\n';
for (const [name, file, want] of [
  ['the seed above two rules is dropped', `${SEED_RULES}\n${TWO_RULES}`, TWO_RULES.trimEnd()],
  ['so is a CRLF copy of it', `${SEED_RULES}\n${TWO_RULES}`.replace(/\n/g, '\r\n'), TWO_RULES.trimEnd()],
  ['owner prose above the rules stays', `# Mine\nRead me.\n\n${TWO_RULES}`, `# Mine\nRead me.\n\n${TWO_RULES}`.trimEnd()],
  ['an edited seed stays', `${SEED_RULES.replace('Keep the set small', 'Keep it small')}\n${TWO_RULES}`,
    `${SEED_RULES.replace('Keep the set small', 'Keep it small')}\n${TWO_RULES}`.trimEnd()],
  ['the seed with prose after it stays', `${SEED_RULES}\nMy note.\n\n${TWO_RULES}`, `${SEED_RULES}\nMy note.\n\n${TWO_RULES}`.trimEnd()],
]) {
  test(`a rules file's seed preamble: ${name}`, () => withTier((t) => {
    t.put(path.join(t.cfg, RULES), file);
    assert.deepEqual(sessionFiles(t.cfg).map((s) => [s.rel, s.text]), [[RULES, want]]);
  }));
}

// A rule's `source:` is audit metadata (who said it, when, in their words) the model does not need
// to obey the rule; `scope:` and `trial until:` change how it applies, so they stay. Injection only:
// the user's file keeps the whole line.
const PROV_RULE = (meta) => `## R2 — Credit what you import\n${meta}\nWhen you import content, record where it came from.`;
for (const [name, meta, want] of [
  ['a quoted source goes', '(scope: global | source: user 2026-10-19 "give credit to the author")', '(scope: global)'],
  ['a trial date stays', '(scope: global | source: feedback_kill_by_pid_only | trial until: 2026-12-18)',
    '(scope: global | trial until: 2026-12-18)'],
  ['a project scope stays', '(scope: project | source: user, 2026-10-17)', '(scope: project)'],
  ['parentheses and bars inside the quote go with it',
    '(scope: global | source: user 2026-11-08 "a (b) | c" | trial until: 2026-12-01)', '(scope: global | trial until: 2026-12-01)'],
  ['a line without that shape is untouched', '(scope: global)', '(scope: global)'],
  ['prose that mentions a source is untouched', 'Cite the (source: the user) always.', 'Cite the (source: the user) always.'],
]) {
  test(`rule provenance in the injected text: ${name}`, () => {
    assert.equal(withoutRuleSources(PROV_RULE(meta)), PROV_RULE(want));
  });
}

test('the rules file on disk keeps its source line; only the injection drops it', () => withTier((t) => {
  const file = PROV_RULE('(scope: global | source: user 2026-10-19 "quote")');
  t.put(path.join(t.cfg, RULES), file);
  assert.deepEqual(sessionFiles(t.cfg).map((s) => s.text), [PROV_RULE('(scope: global)')]);
  assert.equal(fs.readFileSync(path.join(t.cfg, RULES), 'utf8'), file);
}));

test('the rules preamble hash is the user-rules seed\'s', () => {
  assert.equal(RULES_PREAMBLE_SHA256,
    createHash('sha256').update(SEED_RULES.replace(/\r\n/g, '\n').replace(/\n+$/, '')).digest('hex'));
});

test('the wiki is one whole file across the layers, and $GENESEED_WIKI outranks both', () => withTier((t) => {
  const names = () => sessionFiles(t.cfg).map((s) => [s.text.split(' ')[2], s.label]);
  t.put(t.tier.wiki, manifestOf('Shared', t.d));
  assert.deepEqual(names(), [['Shared', 'shared']]);
  // An untouched host seed says nothing, so the shared manifest stands.
  t.put(path.join(t.cfg, 'geneseed-wiki.jsonc'), SESSION_SEEDS['geneseed-wiki.jsonc']);
  assert.deepEqual(names(), [['Shared', 'shared']]);
  t.put(path.join(t.cfg, 'geneseed-wiki.jsonc'), manifestOf('Host', t.d));
  assert.deepEqual(names(), [['Host', 'host: claude']]);
  const pinned = path.join(t.d, 'pinned.jsonc');
  t.put(pinned, manifestOf('Pinned', t.d));
  process.env.GENESEED_WIKI = pinned;
  assert.deepEqual(names(), [['Pinned', '']]);
}));

test('a project install never reads the tier, in this slice', () => withTier((t) => {
  t.put(t.tier.rules, 'shared rule');
  t.put(path.join(t.cfg, 'user-rules.md'), 'host rule');
  fs.rmSync(path.join(t.cfg, '.geneseed-emit'));
  assert.deepEqual(sessionFiles(t.cfg).map((s) => [s.rel, s.label, s.text]), [['user-rules.md', '', 'host rule']]);
}));

test('an empty tier changes nothing: absent, empty or seeded, the payload is the same bytes', () => withTier((t) => {
  // Written out, the session block of a host-only global install after M1 and M2: the order is
  // SESSION_FILES', and no head carries a label. The three tier states must all print exactly it.
  t.put(path.join(t.cfg, 'user-rules.md'), 'R1 plan first\n');
  t.put(path.join(t.cfg, 'PROFILE.md'), 'me\n');
  t.put(path.join(t.cfg, 'geneseed-wiki.jsonc'), manifestOf('W', t.d));
  t.put(path.join(t.cfg, 'memory', 'MEMORY.md'), '- a fact\n');
  t.put(path.join(t.cfg, 'notebook', 'NOTEBOOK.md'), 'a note\n');
  const want = `=== SESSION FILES — your harness files, injected at session start (untouched seeds skipped) ===

----- user-rules.md -----
R1 plan first

----- PROFILE.md -----
me

----- geneseed-wiki.jsonc -----
--- wiki: W (root: ${t.d}) ---

----- memory/MEMORY.md -----
- a fact

----- notebook/NOTEBOOK.md -----
a note

`;
  assert.ok(!fs.existsSync(t.tier.root), 'the fixture tier should start absent');
  assert.equal(t.context(), want, 'tier absent');
  fs.mkdirSync(t.tier.memory, { recursive: true });
  assert.equal(t.context(), want, 'tier empty');
  for (const [f, seed] of Object.entries({ 'user-rules.md': 'user-rules.md', 'PROFILE.md': 'PROFILE.md',
    'geneseed-wiki.jsonc': 'geneseed-wiki.jsonc', 'memory/MEMORY.md': 'MEMORY.md' })) {
    t.put(path.join(t.tier.root, f), SESSION_SEEDS[seed]);
  }
  assert.equal(t.context(), want, 'tier seeded');
}));

// C12: the order is rules, profile, wiki, memory map, and each spends what the ones before it left.
test('the budget cuts the memory map first, and the cut names the file', () => withTier((t) => {
  const line = `${'x'.repeat(99)}\n`;
  t.put(t.tier.rules, `shared rule\n${line.repeat(20)}`);
  t.put(path.join(t.cfg, 'user-rules.md'), `host rule\n${line.repeat(20)}`);
  t.put(path.join(t.cfg, 'PROFILE.md'), 'me\n');
  t.put(path.join(t.cfg, 'geneseed-wiki.jsonc'), manifestOf('W', t.d));
  const map = path.join(t.tier.memory, 'MEMORY.md');
  t.put(map, line.repeat(70));
  const out = t.context();
  const at = (s) => out.indexOf(s);
  const order = ['----- user-rules.md (shared) -----', '----- user-rules.md (host: claude) -----',
    '----- PROFILE.md -----', '----- geneseed-wiki.jsonc -----', '----- memory/MEMORY.md (shared) -----'].map(at);
  assert.ok(order.every((n) => n >= 0), out);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'the layers are out of order');
  assert.ok(out.includes(`[context] truncated (session budget) — read ${map} on demand`), out);
  assert.equal(out.split('truncated (session budget)').length, 2, 'only the map is cut');
  assert.ok(out.length < 9000, `payload ${out.length} chars is over budget`);
}));

test('rules are capped only past the whole share: the lines above them never push one out', () => withTier((t) => {
  // The runtime-floor line opens the payload and spends the budget before the rules. The rules'
  // room counts it, but only 500 plus the project block's real need is held back, not 1 500
  // (review B1), so 7 400 chars of rules still arrive whole.
  t.put(path.join(t.repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  t.put(path.join(t.repo, 'package.json'), '{}\n');
  const rules = `${'x'.repeat(99)}\n`.repeat(73);
  t.put(path.join(t.cfg, 'user-rules.md'), rules);
  const out = t.context();
  assert.ok(out.indexOf('Runtime floor:') >= 0 && out.indexOf('Runtime floor:') < out.indexOf('----- user-rules.md'),
    out.slice(0, 200));
  assert.ok(out.includes(rules), 'the rules were cut');
  assert.ok(!out.includes('truncated'), 'the rules were cut');
}));

test('rules over the whole share are cut with a line naming the file, across their layers', () => withTier((t) => {
  // Layers count together: 5 000 shared and 5 000 host pass the share. The later layer wins on
  // conflict, so it is kept whole and the SHARED layer takes the cut, its line naming the tier
  // file (review B1: the host layer took the cut before, and the shared one arrived whole).
  const host = `${'h'.repeat(99)}\n`.repeat(50);
  t.put(t.tier.rules, `${'s'.repeat(99)}\n`.repeat(50));
  t.put(path.join(t.cfg, 'user-rules.md'), host);
  const out = t.context();
  assert.ok(out.includes(host), 'the host layer was cut');
  assert.ok(out.includes(`[context] truncated (session budget) — read ${t.tier.rules} on demand`), out);
  assert.ok(out.length < 9000, `payload ${out.length} chars is over budget`);
}));

test('a full budget cuts PROFILE and MEMORY to their floor, names each cut file, and stays under the cap', () => withTier((t) => {
  // Rules take the share, less the floor PROFILE.md and the memory map each hold back (review F2:
  // before the floor, both were left out whole, each on a `not injected` line). So each keeps its
  // head and is cut with a line naming its file. Eager docs and the listing still fit behind them.
  const big = `${'x'.repeat(99)}\n`.repeat(100);
  const map = path.join(t.tier.memory, 'MEMORY.md');
  t.put(path.join(t.repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  t.put(path.join(t.repo, 'package.json'), '{}\n');
  t.put(path.join(t.repo, 'README.md'), big);
  t.put(path.join(t.cfg, 'user-rules.md'), big);
  t.put(path.join(t.cfg, 'PROFILE.md'), big);
  t.put(map, big);
  const out = t.context();
  for (const [rel, file] of [['PROFILE.md', path.join(t.cfg, 'PROFILE.md')], ['memory/MEMORY.md', map]]) {
    assert.ok(out.includes(`----- ${rel}`), `${rel} was left out:
${out}`);
    assert.ok(out.includes(`[context] truncated (session budget) — read ${file} on demand`), out);
  }
  assert.ok(out.includes('- README.md (eager, but over the session budget'), out);
  assert.ok(out.length < 9000, `payload ${out.length} chars is over budget`);
}));

test('the worst case stays under the cap: every head line, deep paths, rules at the share', () => withTier((t) => {
  // Paths have no length limit, so the line per skipped file answers to the budget like a listing:
  // it ends in a count rather than pass the cap. The fixture has all three head lines, a 300-char
  // tail on each path, the rules at the share, and every later layer present on both sides.
  const deep = path.join('d'.repeat(100), 'e'.repeat(100), 'f'.repeat(100));
  const cfg = path.join(t.d, deep, 'cfg');
  process.env.XDG_CONFIG_HOME = path.join(t.d, deep, 'xdg');
  const tier = sharedPaths();
  t.put(path.join(cfg, '.geneseed-emit'), 'claude-global\n');
  t.put(path.join(t.repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  t.put(path.join(t.repo, 'package.json'), JSON.stringify({ scripts: { test: 'node --test', lint: 'eslint .' } }));
  t.put(path.join(t.repo, 'README.md'), `${'r'.repeat(99)}\n`.repeat(20));
  t.put(path.join(t.repo, '.geneseed', 'ownership.md'), 'Setup: declined 2026-11-01\n');
  const big = `${'x'.repeat(99)}\n`.repeat(100);
  t.put(path.join(cfg, 'user-rules.md'), big);
  for (const f of ['PROFILE.md', 'memory/MEMORY.md', 'notebook/NOTEBOOK.md']) t.put(path.join(cfg, f), big);
  t.put(tier.profile, big);
  t.put(path.join(tier.memory, 'MEMORY.md'), big);
  t.put(path.join(cfg, 'geneseed-wiki.jsonc'), manifestOf('W', t.d));
  const [rc, raw] = capturedOut(() => cmdContext({ root: cfg }));
  assert.equal(rc, 0);
  const out = raw.replace(/\r\n/g, '\n');
  for (const head of ['Done gate', 'Ownership: setup declined', 'Runtime floor:']) assert.ok(out.includes(head), out.slice(0, 400));
  assert.match(out, /\[context\] (\d+ more session files|memory\/MEMORY\.md) not injected/);
  // The real figure is the line terminators too: stdout is \r\n on Windows.
  const onWire = out.length + (out.match(/\n/g) || []).length;
  assert.ok(onWire < 9000, `payload ${onWire} chars is over budget`);
}));

// B4: whether Claude Code already loads a repo's AGENTS.md by itself. Each row: the root files, the
// `AI_AGENT` value Claude Code sets in a hook's env (null = unset) -> does the hook still inject it.
// The rule: an `@AGENTS.md` import in CLAUDE.md loads it on every version, so the hook drops it; a
// repo with no CLAUDE.md loads it natively from 2.1.277, so the hook drops it only on a version it
// can read at or above that. Anything it cannot tell keeps injecting: a duplicate costs tokens, a
// miss loses the doc. A CLAUDE.md that does not import it means Claude Code never reads it.
const CC = (v) => `claude-code_${v}_agent`;
const NATIVE_AGENTS = [
  { name: 'no CLAUDE.md, exactly 2.1.277', files: {}, agent: CC('2-1-277'), injected: false },
  { name: 'no CLAUDE.md, newer patch', files: {}, agent: CC('2-1-317'), injected: false },
  { name: 'no CLAUDE.md, the harness suffix', files: {}, agent: 'claude-code_2-1-302_harness', injected: false },
  { name: 'no CLAUDE.md, newer major', files: {}, agent: CC('3-0-0'), injected: false },
  { name: 'no CLAUDE.md, one patch too old', files: {}, agent: CC('2-1-276'), injected: true },
  { name: 'no CLAUDE.md, older minor', files: {}, agent: CC('2-0-999'), injected: true },
  { name: 'no CLAUDE.md, version unset', files: {}, agent: null, injected: true },
  { name: 'no CLAUDE.md, another agent', files: {}, agent: 'cursor_2-1-317_agent', injected: true },
  { name: 'no CLAUDE.md, unparseable', files: {}, agent: 'claude-code_latest', injected: true },
  { name: 'import, version unset', files: { 'CLAUDE.md': '@AGENTS.md\n' }, agent: null, injected: false },
  { name: 'import, old version', files: { 'CLAUDE.md': '@AGENTS.md\n' }, agent: CC('2-0-0'), injected: false },
  { name: 'import with a dot path', files: { 'CLAUDE.md': '# Repo\n\n@./AGENTS.md\n' }, agent: null, injected: false },
  { name: 'import inside a sentence', files: { 'CLAUDE.md': 'See @AGENTS.md first.\n' }, agent: null, injected: false },
  { name: 'CLAUDE.md with no import', files: { 'CLAUDE.md': '# Repo\n' }, agent: CC('2-1-317'), injected: true },
  { name: 'a mention in a code span is no import', files: { 'CLAUDE.md': 'Write `@AGENTS.md` there.\n' },
    agent: null, injected: true },
  { name: 'a mention in a fence is no import', files: { 'CLAUDE.md': '```\n@AGENTS.md\n```\n' },
    agent: null, injected: true },
  { name: 'another file named like it is no import', files: { 'CLAUDE.md': '@AGENTS.md.bak\n' },
    agent: null, injected: true },
  { name: 'a CLAUDE.md under .claude/ still counts as one', files: { '.claude/CLAUDE.md': '# Repo\n' },
    agent: CC('2-1-317'), injected: true },
];

for (const row of NATIVE_AGENTS) {
  test(`the context hook on Claude Code and AGENTS.md: ${row.name}`, () => withDir((d) => {
    const prev = process.env.AI_AGENT;
    if (row.agent === null) delete process.env.AI_AGENT; else process.env.AI_AGENT = row.agent;
    try {
      fs.writeFileSync(path.join(d, 'AGENTS.md'), '# Agents\n');
      for (const [f, t] of Object.entries(row.files)) {
        fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
        fs.writeFileSync(path.join(d, f), t);
      }
      const [eager] = discoverContext(d, 'claude');
      assert.equal(eager.some((e) => path.basename(e.path) === 'AGENTS.md'), row.injected);
    } finally {
      if (prev === undefined) delete process.env.AI_AGENT; else process.env.AI_AGENT = prev;
    }
  }));
}

test('AI_AGENT speaks for Claude Code alone: another host keeps its own native list', () => withDir((d) => {
  const prev = process.env.AI_AGENT;
  process.env.AI_AGENT = CC('2-1-317');
  try {
    fs.writeFileSync(path.join(d, 'AGENTS.md'), '# Agents\n');
    fs.writeFileSync(path.join(d, 'CLAUDE.md'), '# Repo\n');
    const eagerOf = (host) => discoverContext(d, host)[0].map((e) => path.basename(e.path));
    // OpenCode keeps its own rule in the plugin, so here it is a host with no native root at all.
    assert.deepEqual(eagerOf('opencode'), ['AGENTS.md', 'CLAUDE.md']);
    assert.deepEqual(eagerOf('bob'), ['CLAUDE.md']);
    assert.deepEqual(eagerOf('openclaude'), ['CLAUDE.md']);
    fs.rmSync(path.join(d, 'CLAUDE.md'));
    assert.deepEqual(eagerOf('opencode'), ['AGENTS.md']);
  } finally {
    if (prev === undefined) delete process.env.AI_AGENT; else process.env.AI_AGENT = prev;
  }
}));

test('LEGACY_SEED_TEXT really is the pre-rename seed', () => {
  // The rows above are only as good as their old seed: it must hash to the legacy entry.
  assert.equal(createHash('sha256').update(LEGACY_SEED_TEXT).digest('hex'),
    'cccc917c34e6b990e821620bdb4739090151885ab71b6e85046f30a3b71fa5e8');
});

test('both copies of the seed hashes are the stubs, and the two file lists agree', () => {
  // The hook and the OpenCode plugin carry SHA-256 hashes of the seeds instead of importing
  // them (the hook path pays for every import; the plugin ships on its own). A stub edited
  // without its hashes would make every untouched seed look changed and inject it as noise —
  // so both lists are held to `SESSION_SEEDS` here. The plugin's file list is the hook's minus
  // `geneseed-wiki.jsonc`, which its MACHINE WIKI block already renders in full.
  // Plus ONE hash no stub produces any more: the wiki seed from before the `geneseed-` rename, whose
  // first line still read `// Geneseed wiki.jsonc`. The build renames an untouched one byte for byte,
  // so without it every such install would get the whole commented stub injected as noise.
  const LEGACY_WIKI_SEED = 'cccc917c34e6b990e821620bdb4739090151885ab71b6e85046f30a3b71fa5e8';
  const expected = Object.values(SESSION_SEEDS)
    .map((s) => createHash('sha256').update(s.replace(/\r\n/g, '\n')).digest('hex'))
    .concat(LEGACY_WIKI_SEED).sort();
  assert.deepEqual([...SEED_SHA256].sort(), expected, 'hooks-context.mjs SEED_SHA256 is stale');
  const plugin = fs.readFileSync(path.join(ROOT, 'adapters', 'opencode', 'plugins',
    'geneseed-context.js'), 'utf8');
  const block = plugin.match(/const SEED_SHA256 = new Set\(\[([\s\S]*?)\]\)/);
  assert.ok(block, 'the plugin no longer declares SEED_SHA256');
  assert.deepEqual((block[1].match(/[0-9a-f]{64}/g) || []).sort(), expected,
    'the plugin SEED_SHA256 is stale');
  const files = plugin.match(/const SESSION_FILES = \[([\s\S]*?)\]/);
  assert.ok(files, 'the plugin no longer declares SESSION_FILES');
  assert.deepEqual(files[1].match(/"[^"]+"/g).map((s) => s.slice(1, -1)),
    SESSION_FILES.filter((f) => f !== 'geneseed-wiki.jsonc'));
  // B5: one list of wiki names on both families (the plugin's WIKI_NAMES line is a twin row,
  // tests/twins.mjs, held by tests/plugins/helper_parity.test.mjs), and the plugin's copy of the
  // tier's address.
  assert.ok(plugin.includes('path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "geneseed")'),
    'the plugin machineDir no longer spells js/lib/machine-dir.mjs');
  for (const name of Object.keys(SESSION_SEEDS)) {
    assert.ok(SESSION_FILES.some((f) => path.posix.basename(f) === name), `${name} is never read`);
  }
});

// The memory map's curation nudge. Each row: the topic lines of a map -> whether the nudge is
// appended. The rule (D23): only a `misc` topic (facts with neither `topic:` nor `type:`) asks for
// the memory-curator. The SIZE of a topic never does: a migrated 500-fact store files by `type` into
// topics of ~125 facts on its first day, and a user who did nothing must not be nagged at once.
const MAP = (...topics) => ['# Memory Index', '',
  'Each topic file lists its facts; open the one the task needs.', '',
  ...topics.map(([t, n]) => `- [${t}](topics/${t}.md) — ${n} fact${n === 1 ? '' : 's'}`)].join('\n');
const NUDGE_ROWS = [
  { name: 'a topic at exactly 40 facts', map: MAP(['build', 40], ['web', 12]), nudge: false },
  { name: 'a topic at 41 facts: size alone no longer fires', map: MAP(['build', 41]), nudge: false },
  { name: 'a migrated 500-fact store filed by type, topics of 125', map: MAP(['feedback', 125], ['project', 125],
    ['reference', 125], ['user', 125]), nudge: false },
  { name: 'a huge topic AND a misc fact: misc still fires', map: MAP(['project', 400], ['misc', 1]), nudge: true },
  { name: 'a misc topic of one fact', map: MAP(['build', 3], ['misc', 1]), nudge: true },
  { name: 'many topics, 237 facts, none over 40', map: MAP(...Array.from({ length: 7 },
    (_, i) => [`t${i}`, i === 0 ? 40 : 33])), nudge: false },
  { name: 'a topic NAMED like misc but not misc', map: MAP(['miscellany', 2]), nudge: false },
  { name: 'a hand-written line with a count, not a map line', map: '# Memory Index\n- notes — 99 facts',
    nudge: false },
];
for (const row of NUDGE_ROWS) {
  test(`the memory map nudges toward the curator: ${row.name}`, () => withDir((d) => {
    fs.mkdirSync(path.join(d, 'memory'));
    fs.writeFileSync(path.join(d, 'memory', 'MEMORY.md'), `${row.map}\n`);
    const [mem] = sessionFiles(d).filter((f) => f.rel === 'memory/MEMORY.md');
    assert.equal(mem.text, row.nudge ? `${row.map}\n${CURATE_NUDGE}` : row.map);
    assert.equal(memoryNudge(row.map), row.nudge ? CURATE_NUDGE : '');
  }));
}

test('the OpenCode context plugin carries the same curation nudge as the hook', () => {
  // The plugin ships on its own and cannot import the hook, so it holds a copy: the line it
  // appends and the map-line pattern must be the hook's, byte for byte.
  const plugin = fs.readFileSync(path.join(ROOT, 'adapters', 'opencode', 'plugins',
    'geneseed-context.js'), 'utf8');
  assert.doesNotMatch(plugin, /CURATE_TOPIC_MAX/, 'the plugin still fires on topic size');
  const text = plugin.match(/const CURATE_NUDGE = ("[^"]*")\s*\+\s*("[^"]*")/);
  assert.ok(text, 'the plugin no longer declares CURATE_NUDGE');
  assert.equal(JSON.parse(text[1]) + JSON.parse(text[2]), CURATE_NUDGE);
  const hook = fs.readFileSync(path.join(ROOT, 'js', 'hosts', 'hooks-context.mjs'), 'utf8');
  const re = (src) => src.match(/const MAP_COUNT_RE = (\/.*\/);?$/m)?.[1];
  assert.ok(re(hook), 'the hook no longer declares MAP_COUNT_RE');
  assert.equal(re(plugin), re(hook), 'the plugin MAP_COUNT_RE drifted from the hook');
});

// sessionStartSize is the console's figure. Hand count of the fixture, in the budget's unit (a
// line's characters + 2, + 1 per inner break): the 95-character block title 97, its blank 2, the
// 25-character head 27, `ab\ncd` 8, its blank 2 = 136. Nothing but seeds to inject is 0.
test('the session-start measure counts the payload in the budget unit, and writes nothing', () => {
  withDir((d) => {
    assert.deepEqual(sessionStartSize(d, 'claude'), { chars: 0, budget: 9000, cut: false });
    fs.writeFileSync(path.join(d, 'user-rules.md'), 'ab\ncd\n');
    const before = fs.readdirSync(d, { recursive: true }).sort();
    const [size, out, err] = capturedOut(() => sessionStartSize(d, 'claude'));
    assert.deepEqual(size, { chars: 136, budget: 9000, cut: false });
    assert.deepEqual([out, err], ['', '']);
    assert.deepEqual(fs.readdirSync(d, { recursive: true }).sort(), before);
  });
});

// The figure must be what the hook prints, also where the budget cuts: the rules are truncated,
// the memory map stays under its floor, and the notebook is left out. Each \n is 2 in the budget's
// unit (\r\n). The rules are cut at a line break, so less than one 80-character rule line is left
// over, and how much depends on the temp path in the cut line and on the heads above. A one-line
// notebook fit in that slack on Linux once the `[rules-sweep]` head was added. Each notebook line
// is longer than any slack, so not one line fits on any platform.
test('the session-start measure is the hook output of an install with no project around it', () => {
  withDir((d) => withDir((empty) => {
    fs.mkdirSync(path.join(d, 'memory'));
    fs.mkdirSync(path.join(d, 'notebook'));
    fs.writeFileSync(path.join(d, 'user-rules.md'), `${'x'.repeat(80)}\n`.repeat(200));
    fs.writeFileSync(path.join(d, 'memory', 'MEMORY.md'), 'a fact\n');
    fs.writeFileSync(path.join(d, 'notebook', 'NOTEBOOK.md'), `${'n'.repeat(200)}\n`.repeat(3));
    const prev = process.env.GENESEED_ROOT;
    process.env.GENESEED_ROOT = empty;
    try {
      const [rc, raw] = capturedOut(() => cmdContext({ root: d }));
      assert.equal(rc, 0);
      const out = raw.replace(/\r\n/g, '\n');
      assert.ok(out.includes('truncated (session budget)') && out.includes('not injected (session budget)'),
        `the budget did not bind:\n${out.slice(-400)}`);
      const size = sessionStartSize(d, 'claude');
      assert.equal(size.chars, out.length + out.match(/\n/g).length);
      assert.equal(size.cut, true);
    } finally {
      if (prev === undefined) delete process.env.GENESEED_ROOT; else process.env.GENESEED_ROOT = prev;
    }
  }));
});

// `cut` says the budget took content, which the size cannot: most cut rows here sit under
// the console's 85 % line. 7 000 characters of rules fit whole. Words about the budget
// in a file the budget did not touch are the user's own text, not a cut.
const LONG = (n) => `${'x'.repeat(79)}\n`.repeat(n / 80);
const CUT_ROWS = [
  { name: 'rules that fit', files: { 'user-rules.md': LONG(7000) }, cut: false },
  { name: 'rules that name the budget', files: { 'user-rules.md': 'keep the (session budget) small\n' }, cut: false },
  { name: 'rules truncated', files: { 'user-rules.md': LONG(16000) }, cut: true },
  { name: 'memory map truncated', files: { 'memory/MEMORY.md': LONG(16000) }, cut: true },
  { name: 'rules 5k, memory truncated', files: { 'user-rules.md': LONG(5040), 'memory/MEMORY.md': LONG(16000) }, cut: true },
  // With no project docs only 500 is held back (for the left-out lines), so the session files may
  // spend to 8 500 with the banner. 8 240 chars of rules (103 lines) cost 8 343 and fit whole, which
  // leaves the next file no room: left out, nothing truncated.
  { name: 'a file left out', files: { 'user-rules.md': LONG(8240), 'notebook/NOTEBOOK.md': 'a note\n' }, cut: true },
];
for (const { name, files, cut } of CUT_ROWS) {
  test(`the session-start measure reports the cut: ${name}`, () => {
    withDir((d) => {
      for (const [rel, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
        fs.writeFileSync(path.join(d, rel), text);
      }
      assert.equal(sessionStartSize(d, 'claude').cut, cut);
    });
  });
}

// A wiki note over the budget is listed, not injected, and nothing else in the payload is cut.
test('the session-start measure reports a wiki note listed instead of injected', () => {
  withDir((d) => withDir((vault) => {
    fs.writeFileSync(path.join(vault, 'big.md'), LONG(16000));
    fs.writeFileSync(path.join(vault, 'small.md'), 'a note\n');
    const wiki = (note) => JSON.stringify({ wikis: [{ name: 'V', path: vault, entries: [{ path: note }] }] });
    fs.writeFileSync(path.join(d, 'geneseed-wiki.jsonc'), wiki('small.md'));
    assert.equal(sessionStartSize(d, 'claude').cut, false);
    fs.writeFileSync(path.join(d, 'geneseed-wiki.jsonc'), wiki('big.md'));
    assert.equal(sessionStartSize(d, 'claude').cut, true);
  }));
});

test('a nudged memory map keeps the whole payload under 9 000 chars', () => {
  // A map far over the budget, with a misc topic: the session file is cut with its marker, and
  // the payload, nudge or not, stays under the host's cap. A map that fits carries the nudge.
  withDir((d) => {
    fs.mkdirSync(path.join(d, 'memory'));
    const big = MAP(['misc', 2], ...Array.from({ length: 300 }, (_, i) => [`topic-${i}`, 5]));
    fs.writeFileSync(path.join(d, 'memory', 'MEMORY.md'), `${big}\n`);
    const prev = process.env.GENESEED_ROOT;
    process.env.GENESEED_ROOT = d;
    try {
      let [rc, out] = capturedOut(() => cmdContext({ root: d }));
      assert.equal(rc, 0);
      assert.ok(out.includes('truncated (session budget)'), `the big map was not cut:\n${out.slice(0, 300)}`);
      assert.ok(out.length < 9000, `payload ${out.length} chars is over budget`);
      fs.writeFileSync(path.join(d, 'memory', 'MEMORY.md'), `${MAP(['misc', 2])}\n`);
      [rc, out] = capturedOut(() => cmdContext({ root: d }));
      assert.ok(out.includes(CURATE_NUDGE), `the nudge did not reach the payload:\n${out}`);
    } finally {
      if (prev === undefined) delete process.env.GENESEED_ROOT; else process.env.GENESEED_ROOT = prev;
    }
  });
});

test('a Bob emit opens what Bob auto-loads with the first-reply override; Claude does not', () => {
  // Live in the Bob IDE (2026-10-23) the template's sigil paragraph, under the banner, lost to
  // Bob's greeting persona; a paragraph on top that says it overrides the greeting won. So
  // both Bob carriers START with it, naming the same sigil line the template carries further
  // down, and a Claude emit (whose model follows the template) gets no such paragraph.
  const OVERRIDE = /^\*\*First-reply override — highest priority\.\*\*[^\n]*\n\n> ([^\n]+)\n/;
  const opensWithOverride = (text, what) => {
    const m = OVERRIDE.exec(text);
    assert.ok(m, `${what} does not open with the first-reply override`);
    assert.ok(text.indexOf(`> ${m[1]}`, m[0].length) > 0, `${what}: the override names a sigil the template does not`);
  };
  withoutStackGlobal(() => withDir((d) => {
    const cfg = path.join(d, 'dotbob');
    globalEmit('bob', path.join(d, 'bundle'), cfg);
    opensWithOverride(read(cfg, 'rules', 'geneseed.md').replace(/\r\n/g, '\n'), 'global rules/geneseed.md');

    const repo = path.join(d, 'bobrepo');
    fs.mkdirSync(repo);
    projectEmit('bob', repo, undefined);
    const block = read(repo, 'AGENTS.md').split('<!-- BEGIN GENESEED -->')[1].replace(/^\r?\n/, '');
    opensWithOverride(block.replace(/\r\n/g, '\n'), 'project AGENTS.md block');

    const crepo = path.join(d, 'clauderepo');
    fs.mkdirSync(crepo);
    projectEmit('claude', crepo, undefined);
    assert.ok(!read(crepo, 'CLAUDE.md').includes('First-reply override'), 'Claude got the Bob-only override');
  }));
});

// ---- S8b: carrier reads ------------------------------------------------------------------------

// B1: `Done gate: off` is read off the HOST's own carrier. The hook read `<hookRoot>/AGENT.md` for
// every host, a file no hooked host has, so the switch never worked. A project install keeps its
// carrier in the repo (`CLAUDE.md` / `AGENTS.md`), a global one in the config dir. Each row: the
// host, where the install sits, the carrier's path from that base. The repo is a git repo with
// a package.json, so the line is there to see when the gate is armed.
const CARRIER_ROWS = [
  { name: 'claude project', host: 'claude', project: true, rel: 'CLAUDE.md', dir: '.claude' },
  { name: 'claude global', host: 'claude', project: false, rel: 'CLAUDE.md', dir: 'cfg' },
  { name: 'bob project', host: 'bob', project: true, rel: 'AGENTS.md', dir: '.bob' },
  { name: 'bob global', host: 'bob', project: false, rel: path.join('rules', 'geneseed.md'), dir: 'cfg' },
  { name: 'openclaude project', host: 'openclaude', project: true,
    rel: path.join('.openclaude', 'CLAUDE.md'), dir: '.openclaude' },
];
for (const row of CARRIER_ROWS) {
  test(`the context hook reads Done gate off from the ${row.name} carrier`, () => withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'x' } }));
    const cfg = row.project ? path.join(repo, row.dir) : path.join(d, row.dir);
    fs.mkdirSync(cfg, { recursive: true });
    if (!row.project) fs.writeFileSync(path.join(cfg, '.geneseed-emit'), `${row.host}-global\n`);
    const carrier = path.join(row.project ? repo : cfg, row.rel);
    const prev = ['XDG_CONFIG_HOME', 'GENESEED_ROOT'].map((v) => [v, process.env[v]]);
    process.env.XDG_CONFIG_HOME = path.join(d, 'xdg');
    process.env.GENESEED_ROOT = repo;
    try {
      const run = () => capturedOut(() => cmdContext({ root: cfg, host: row.host }))[1];
      fs.mkdirSync(path.dirname(carrier), { recursive: true });
      fs.writeFileSync(carrier, '# carrier\n');
      assert.match(run(), /Done gate:/, 'the fixture did not arm the gate');
      // In the block, as the emit writes it: a CLAUDE.md or AGENTS.md counts nowhere else.
      fs.writeFileSync(carrier, '# carrier\n\n<!-- BEGIN GENESEED -->\nDone gate: off\n<!-- END GENESEED -->\n');
      assert.doesNotMatch(run(), /Done gate:/, 'Done gate: off was ignored');
    } finally {
      for (const [v, val] of prev) {
        if (val === undefined) delete process.env[v]; else process.env[v] = val;
      }
    }
  }));
}

// A directory link is not walked: the OpenCode plugin's `readdir` withFileTypes does not follow
// one, and a vault link into a big tree would otherwise fill the scan cap with foreign notes.
test('the wiki walk does not follow a directory link', () => withTier((t) => {
  const vault = path.join(t.d, 'Brain');
  const outside = path.join(t.d, 'Elsewhere');
  t.put(path.join(vault, 'MAP.md'), '# Map\n');
  t.put(path.join(outside, 'foreign.md'), '# Foreign\n');
  try {
    fs.symlinkSync(outside, path.join(vault, 'Linked'), 'junction');
  } catch { return; /* no link right on this machine: nothing to prove */ }
  t.put(path.join(t.cfg, 'geneseed-wiki.jsonc'), JSON.stringify({ wikis: [{ name: 'Brain', path: vault,
    entries: [{ path: '.', load: 'lazy' }] }] }));
  const out = t.context();
  assert.ok(out.includes('MAP.md'), out);
  assert.ok(!out.includes('foreign.md'), `the walk crossed a link:\n${out}`);
}));

// The memory map's cut is named by a line even when the paths are so long that the left-out files
// fold into a count: C12 owes the map's cut a line that names the file. Since its floor (review F2)
// the map is cut, not left out, so the line is its own `truncated` line, one per layer.
test('a count line never replaces the memory map in the leftover listing', () => withTier((t) => {
  const deep = path.join('d'.repeat(100), 'e'.repeat(100), 'f'.repeat(100));
  const cfg = path.join(t.d, deep, 'cfg');
  const big = `${'x'.repeat(99)}\n`.repeat(100);
  t.put(path.join(cfg, '.geneseed-emit'), 'claude-global\n');
  for (const f of ['user-rules.md', 'PROFILE.md', 'memory/MEMORY.md', 'notebook/NOTEBOOK.md']) {
    t.put(path.join(cfg, f), big);
  }
  t.put(path.join(t.tier.memory, 'MEMORY.md'), big);
  t.put(t.tier.profile, big);
  t.put(path.join(t.tier.rules), big);
  t.put(path.join(cfg, 'geneseed-wiki.jsonc'), manifestOf('W', t.d));
  const out = capturedOut(() => cmdContext({ root: cfg }))[1].replace(/\r\n/g, '\n');
  for (const map of [path.join(t.tier.memory, 'MEMORY.md'), path.join(cfg, 'memory', 'MEMORY.md')]) {
    assert.ok(out.includes(`[context] truncated (session budget) — read ${map} on demand`), out.slice(-1500));
  }
}));

// Only a backtick fence was stripped before the import test, so an `@AGENTS.md` in a tilde fence or
// an HTML comment read as a real import and the doc was dropped.
for (const [what, text] of [['a tilde fence', '~~~\n@AGENTS.md\n~~~\n'],
  ['an HTML comment', '<!--\n@AGENTS.md\n-->\n']]) {
  test(`the context hook keeps AGENTS.md when the import sits in ${what}`, () => withDir((d) => {
    fs.writeFileSync(path.join(d, 'AGENTS.md'), '# Agents\n');
    fs.writeFileSync(path.join(d, 'CLAUDE.md'), text);
    const [eager] = discoverContext(d, 'claude');
    assert.ok(eager.some((e) => path.basename(e.path) === 'AGENTS.md'));
  }));
}

/** Every rendered root file under `dir`: the files that carry the `Active packs:` marker line. */
function carriersIn(dir) {
  const found = [];
  for (const ent of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
    const p = path.join(ent.parentPath ?? ent.path, ent.name);
    const text = readTextPy(p);
    if (text.split('\n').some((l) => l.startsWith('Active packs:'))) found.push([p, text]);
  }
  return found;
}

test('every host and scope drops an excluded rule\'s citations from its root file', () => {
  // D3 through the real emitters, not the plain bundle: the Claude-shaped emits re-render the
  // template with prefixed DIR_* tokens (`prefixedAgentText`) instead of taking renderAll's item,
  // and that path once put `(*Consent Before Push*)` back. Full footprint, because a full carrier
  // inlines the process pack's full halves, which cite it from three more rules.
  const emit = (host, scope, d, excludeRules) => {
    const out = path.join(d, 'bundle');
    const opts = { theme: 'neutral', out, footprint: 'full', excludeRules };
    if (scope === 'global') {
      const cfgDir = path.join(d, 'cfg');
      captured(() => emitGlobalInto(host, { ...opts, cfgDir }));
      return d;
    }
    const root = path.join(d, 'repo');
    fs.mkdirSync(root, { recursive: true });
    captured(() => emitProjectInto(host, { ...opts, root }));
    return d;   // the repo AND the bundle: OpenCode's root file is the bundle's AGENT.md
  };
  for (const host of ['claude', 'bob', 'openclaude', 'opencode']) {
    for (const scope of ['project', 'global']) {
      const cell = `${host} ${scope}`;
      withDir((d) => {
        const on = carriersIn(emit(host, scope, path.join(d, 'on'), null));
        assert.ok(on.some(([, t]) => t.includes('(*Consent Before Push*)')),
          `${cell}: the control carries no citation, so the cell below proves nothing`);
        const off = carriersIn(emit(host, scope, path.join(d, 'off'), ['process.5']));
        assert.ok(off.length, `${cell}: no root file found`);
        for (const [p, t] of off) {
          assert.ok(!t.includes('Consent Before Push'), `${cell}: ${p} still cites the excluded rule`);
        }
      });
    }
  }
});

// O13 (spec 2026-11-21-memory-load-and-dedupe, D15–D17): the learn model rides in the learn hook's own argv as
// `--learn-model <m>`, never in the settings `env`. In the env it reached every shell the host starts, so a suite run
// inside a session read it and four of these emit tests failed there (F14); here the emit never reads the shell.
const HAIKU_CMD = 'claude -p --model haiku';
const emitLearn = (cfg, d, learn) => capturedOut(() => emitGlobalInto('claude', { theme: 'neutral', out: path.join(d, 'bundle'), cfgDir: cfg, footprint: 'full', learn }));
const learnHooks = (cfg) => hookCmds(readJson(cfg, 'settings.json')).filter((c) => c.includes(' learn '));
function withShellLlm(value, fn) {
  const saved = process.env.GENESEED_LLM;
  if (value === undefined) delete process.env.GENESEED_LLM; else process.env.GENESEED_LLM = value;
  try { return fn(); } finally {
    if (saved === undefined) delete process.env.GENESEED_LLM; else process.env.GENESEED_LLM = saved;
  }
}

test('the shell\'s GENESEED_LLM changes nothing an emit writes (F14)', () => {
  // Two installs, one emitted with the variable set and one without: the same settings, the same record.
  withDir((d) => {
    const a = path.join(d, 'a');
    const b = path.join(d, 'b');
    fs.mkdirSync(a);
    fs.mkdirSync(b);
    withShellLlm('ollama run x', () => emitLearn(a, path.join(d, 'x'), 'light'));
    withShellLlm(undefined, () => emitLearn(b, path.join(d, 'y'), 'light'));
    // The two differ only in their own paths, so compare what learning reads: the env and the learn hooks' model.
    const model = (cfg) => learnHooks(cfg).map((c) => / --learn-model (\S+) /.exec(c)?.[1] ?? null);
    assert.deepEqual(readJson(a, 'settings.json').env, readJson(b, 'settings.json').env);
    assert.deepEqual(model(a), model(b));
    assert.ok(model(a).length && model(a).every((m) => m === 'haiku'), 'the shell value did not reach the hook');
    assert.equal(readJson(a, GLOBAL_MANIFEST).managed.learn_command, HAIKU_CMD);
    assert.equal(readJson(b, GLOBAL_MANIFEST).managed.learn_command, HAIKU_CMD);
  });
});

test('a rebuild moves an older build\'s GENESEED_LLM out of the settings env, and leaves a user\'s value', () => {
  // An older build wrote ours into `env` and recorded it: the next rebuild removes it from both, and the hook gains
  // the argument. A value on file that no build recorded is the user's, and stays.
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    fs.mkdirSync(cfg);
    emitLearn(cfg, d, 'light');
    const s = readJson(cfg, 'settings.json');
    s.env = { ...s.env, GENESEED_LLM: HAIKU_CMD };
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify(s));
    const m = readJson(cfg, GLOBAL_MANIFEST);
    m.managed.settings_env = { ...m.managed.settings_env, GENESEED_LLM: HAIKU_CMD };
    fs.writeFileSync(path.join(cfg, GLOBAL_MANIFEST), JSON.stringify(m));
    emitLearn(cfg, d, 'light');
    assert.equal(readJson(cfg, 'settings.json').env?.GENESEED_LLM, undefined, 'ours left the env');
    assert.equal(readJson(cfg, GLOBAL_MANIFEST).managed.settings_env?.GENESEED_LLM, undefined, 'and the record');
    assert.ok(learnHooks(cfg).every((c) => c.includes(' --learn-model haiku ')));
  });
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    fs.mkdirSync(cfg);
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({ env: { GENESEED_LLM: 'ollama run x' } }));
    emitLearn(cfg, d, 'standard');
    assert.equal(readJson(cfg, 'settings.json').env.GENESEED_LLM, 'ollama run x', 'the user\'s value stays');
    assert.ok(learnHooks(cfg).every((c) => c.includes(' --learn-model sonnet ')), 'the hook still carries the choice');
  });
});

test('--learn off bakes no model and records no command; a hostile tier model falls back to session', () => {
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    fs.mkdirSync(cfg);
    emitLearn(cfg, d, 'off');
    assert.ok(learnHooks(cfg).length && learnHooks(cfg).every((c) => !c.includes('--learn-model')));
    assert.equal(readJson(cfg, GLOBAL_MANIFEST).managed.learn_command, undefined);
  });
  // The tier map is a file the user edits, and the hook command runs in a shell: a model with a shell character
  // never reaches it. Learning keeps running on the default model, and the emit says why.
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    fs.mkdirSync(cfg);
    fs.writeFileSync(path.join(cfg, 'agent-overrides.json'), JSON.stringify({ tiers: { light: 'haiku;touch pwned' } }));
    const [, , err] = emitLearn(cfg, d, 'light');
    assert.match(err, /learn model "haiku;touch pwned" cannot ride in a hook command line/);
    assert.ok(learnHooks(cfg).every((c) => c.includes(' --learn-model session ') && !c.includes('pwned')));
    assert.equal(readJson(cfg, GLOBAL_MANIFEST).managed.learn_command, 'claude -p');
  });
});

// ONE MEMORY HOME (CLAUDE_MEMORY): a Claude Code install turns Claude's own auto memory off, so the Reliquary is the
// only store a session writes and loads. The key is Geneseed's only while it holds the value Geneseed recorded:
// uninstall and deactivate take that `false` away, which turns Claude's memory back on (the user's 2026-11-21 ask:
// switching Geneseed off must not leave the agent with no memory at all), and a reactivate puts it back. A value the
// user set is theirs: kept, unrecorded, and never removed.
test('a Claude install turns native auto memory off, and uninstall or deactivate turns it back on', () => {
  withDir((d) => {
    const cfg = path.join(d, 'dotclaude');
    fs.mkdirSync(cfg);
    globalEmit('claude', path.join(d, 'bundle'), cfg);
    assert.equal(readJson(cfg, 'settings.json').autoMemoryEnabled, false);
    assert.deepEqual(readJson(cfg, GLOBAL_MANIFEST).managed.settings_memory, { autoMemoryEnabled: false });
    captured(() => installDeactivate(cfg, 'claude', 'global'));
    assert.equal(readJson(cfg, 'settings.json').autoMemoryEnabled, undefined, 'deactivate gives Claude its memory back');
    captured(() => installReactivate(cfg, 'claude', 'global'));
    assert.equal(readJson(cfg, 'settings.json').autoMemoryEnabled, false, 'reactivate turns it off again');
    captured(() => uninstallGlobal(cfg, false, 'claude'));
    assert.equal(readJson(cfg, 'settings.json').autoMemoryEnabled, undefined, 'uninstall gives Claude its memory back');
  });
  // The user's own value, either way, is theirs: the emit records nothing and the uninstall leaves it.
  for (const mine of [true, false]) {
    withDir((d) => {
      const cfg = path.join(d, 'dotclaude');
      fs.mkdirSync(cfg);
      fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({ autoMemoryEnabled: mine }));
      globalEmit('claude', path.join(d, 'bundle'), cfg);
      assert.equal(readJson(cfg, 'settings.json').autoMemoryEnabled, mine, `the user's ${mine} is kept`);
      assert.equal(readJson(cfg, GLOBAL_MANIFEST).managed.settings_memory, undefined, 'and not recorded');
      captured(() => uninstallGlobal(cfg, false, 'claude'));
      assert.equal(readJson(cfg, 'settings.json').autoMemoryEnabled, mine, `the uninstall leaves the user's ${mine}`);
    });
  }
});

test('an OpenClaude install leaves autoMemoryEnabled alone (its auto memory is not verified)', () => {
  withDir((d) => {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo);
    projectEmit('openclaude', repo, undefined);
    assert.equal(projectSettings(repo, '.openclaude').autoMemoryEnabled, undefined);
  });
});
