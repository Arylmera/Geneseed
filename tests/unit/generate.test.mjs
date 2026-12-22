// `tests/test_build.py` — unit tests of the GENERATOR, re-aimed at `js/build/render.mjs` and the
// driver that calls it.
//
// The corpus already compares 259 emitted trees byte for byte, so nothing here re-checks that a
// bundle comes out right. What lands in this file is the layer a corpus cannot see: the rules
// the renderer applies BEFORE any of those bytes exist, where a wrong answer is not a different
// byte but a different DECISION — a theme renaming a folder, a footprint dropping a law from
// AGENT.md while the law still binds, a token left visible on purpose.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import {
  substitute, effectiveTheme, themedRel, destRel, renderAll, renderFile, sourceGeneration, STRUCTURE,
  dropExcludedCitations,
} from '../../js/build/render.mjs';
import { build } from '../../js/build/bundle.mjs';
import { sourceFingerprint } from '../../js/build/version.mjs';
import {
  isVendoredPath, loadAgentOverrides, writeNativeLayer, descBlockProblem,
  validateIsVendored, VENDORED_SKILL_DIRS,
} from '../../js/hosts/native.mjs';
import { cmdValidate } from '../../js/inspect/validate.mjs';
import { checkBuild } from '../../js/inspect/checks-build.mjs';
import { authorNoteProblems } from '../../js/inspect/checks-authoring.mjs';
import { syncThemes } from '../../js/build/themes.mjs';
import { writeText } from '../../js/lib/fs.mjs';
import { copyCheckout } from '../helpers/cli_golden.mjs';
import { DENY_SKIP, deny } from '../helpers/deny.mjs';
import {
  writePrimaryAgent, writeCommandLayer, ensureAgentOverridesStub, sourceReleaseVersion,
} from '../../js/hosts/opencode.mjs';
import { mergeOpencodeJson, opencodeEditAsks, opencodeTarget } from '../../js/hosts/settings-opencode.mjs';
import { readJsonc } from '../../js/lib/json.mjs';
import { unmergeOpencodeJson } from '../../js/maintain/uninstall.mjs';
import {
  doctrinesOfDir, excludedRulesOfDir, renderedTier, themeFiles,
} from '../../js/hosts/installs.mjs';
import {
  ROOT, makeCfg, discoverNames, knownRuleIds, PACK_ORDER, resolveRuleIds, reusedRuleAddresses, ruleCanon,
} from '../../js/build/source.mjs';
import { FLAGS, VALUED, configDefaults, parseExcludeRules, warnReusedRules } from '../../js/build/args.mjs';
import { parseDriverArgs, emitGlobalInto, emitProjectInto } from '../../js/build/driver.mjs';
import {
  makeSandbox, homeOverrides, sandboxProcessHome, restoreProcessHome,
} from '../helpers/sandbox.mjs';

// `setUpModule`, ported: this file renders in process, and the emit path's hook-shim writer
// targets the ENVIRONMENT's home rather than any `--out`.
sandboxProcessHome();
test.after(() => { restoreProcessHome(); });

const cfg = () => makeCfg();
const themeNames = () => themeFiles().map((p) => path.basename(p, '.json'));

function withDir(fn) {
  const sb = makeSandbox('gs-gen-');
  try { return fn(sb.path); } finally { sb.cleanup(); }
}

/**
 * `contextlib.redirect_stdout` / `redirect_stderr` — `build` narrates every run on stdout
 * and warns on both streams, and "which stream said it" is part of several claims below.
 */
function captured(fn) {
  const outw = process.stdout.write.bind(process.stdout);
  const errw = process.stderr.write.bind(process.stderr);
  let out = '';
  let err = '';
  process.stdout.write = (chunk) => { out += chunk; return true; };
  process.stderr.write = (chunk) => { err += chunk; return true; };
  try {
    return [fn(), out, err];
  } finally {
    process.stdout.write = outw;
    process.stderr.write = errw;
  }
}

/**
 * `build.build(theme, out, footprint)` — in process, narration captured.
 *
 * Returns both streams: several claims below are about a WARNING, and `build` writes the
 * merge warning to stdout and the suspicious-marker warning to stderr.
 */
function buildInto(out, cfgOver = {}, buildOpts = {}) {
  const [, out_, err] = captured(
    () => build({ ...makeCfg(), ...cfgOver }, 'neutral', out, buildOpts));
  return { out: out_, err };
}

const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

/** `Path.rglob("*")` filtered to files — absolute paths, order irrelevant (only counted). */
const rglobFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true, recursive: true })
  .filter((e) => e.isFile()).map((e) => path.join(e.parentPath ?? e.path, e.name));
const isFile = (...p) => fs.existsSync(path.join(...p)) && fs.statSync(path.join(...p)).isFile();

/**
 * The bundle emit through its PUBLIC entry, in a child so the driver's own `ROOT` and
 * `process.exit` semantics are the real ones.
 *
 * The posture/mode axis is driven through the flag itself, so the `--posture` flag reaching the
 * renderer is gated. Here the flag IS the input.
 */
function emitFiles(dir, out, extra = []) {
  const r = spawnSync(process.execPath,
    [path.join(ROOT, 'bin', 'build-driver.mjs'), '--emit', 'files', '--theme', 'neutral',
      '--out', out, ...extra],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, ...homeOverrides(path.join(dir, 'home')) },
      maxBuffer: 1 << 26,
      windowsHide: true,
    });
  assert.equal(r.status, 0, (r.stderr || '').slice(-1200));
  return r;
}

/**
 * The rendered text of one destination path, for a theme and footprint.
 *
 * `renderAll` returns `{ theme, items }` with each item `{ rel, text, src }`, where the Python
 * returns a tuple of tuples — the same data under the field names its own docstring already
 * used. Destructuring it positionally, as a transcription of the reference would, yields
 * `undefined` and reads as "the function is missing".
 */
function rendered(rel, themeName = 'neutral', footprint = undefined) {
  const { items } = renderAll(cfg(), themeName, footprint ? { footprint } : {});
  const hit = items.find((i) => i.rel === rel);
  assert.ok(hit, `${rel} was not rendered at all for ${themeName}/${footprint ?? 'default'}`);
  return hit.text;
}

// ---------------------------------------------------------------------------------------------
// Token substitution.

test('a known token is replaced and an unknown one stays visible', () => {
  assert.equal(substitute('{{X}}', { X: 'y' }), 'y');
  // UNKNOWN TOKENS ARE LEFT VERBATIM ON PURPOSE, so `doctor` can flag them. Substituting an
  // empty string instead would make a typo'd token render as a silent gap in the prose the
  // agent reads, and nothing downstream could tell it from an intentional blank.
  assert.equal(substitute('{{Z}}', { X: 'y' }), '{{Z}}');
});

// ---------------------------------------------------------------------------------------------
// What a theme may and may not rename.

test('structure overrides a theme voice', () => {
  // A theme can never rename a FOLDER, the harness name, or a rare technical noun — those are
  // structure, and renaming them would move files a user's own config points at.
  const t = effectiveTheme(cfg(), 'imperial');
  assert.equal(t.DIR_AGENTS, 'agents');
  assert.equal(t.HARNESS, 'Geneseed');
  assert.equal(t.CONTEXT, 'Context');
});

test('vocabulary nouns ARE themed, and folders still are not', () => {
  const neutral = effectiveTheme(cfg(), 'neutral');
  const imperial = effectiveTheme(cfg(), 'imperial');
  assert.equal(neutral.LAW, 'Rule');
  assert.equal(neutral.VAULT, 'Workspace');
  assert.equal(imperial.LAW, 'Dictate');
  assert.equal(imperial.SKILL, 'Rite');
  // The pair that makes the distinction concrete: the prose noun moved, the folder did not.
  assert.equal(imperial.DIR_SKILLS, 'skills');
});

test('a neutral themed path is the identity', () => {
  const t = effectiveTheme(cfg(), 'neutral');
  assert.equal(themedRel('laws/universal.md', t).split(path.sep).join('/'),
    'laws/universal.md');
});

test('the template becomes AGENT.md and nothing else is renamed', () => {
  assert.equal(path.basename(destRel('AGENT.md.tmpl')), 'AGENT.md');
  assert.equal(path.basename(destRel(path.join('laws', 'universal.md'))), 'universal.md');
});

// ---------------------------------------------------------------------------------------------
// The render as a whole.

test('no theme leaves an unresolved token anywhere', () => {
  const names = themeNames();
  assert.ok(names.length > 1, `only ${names.length} themes — this sweep proves little`);
  for (const theme of names) {
    const { items } = renderAll(cfg(), theme);
    for (const { rel, text } of items) {
      // Vendored third-party skill folders are exempt, exactly as doctor's build check is:
      // they are copied verbatim and legitimately contain `{{` — JSX `style={{ … }}` — which
      // is not a Geneseed token.
      if (text !== null && text !== undefined && !isVendoredPath(rel)) {
        assert.ok(!text.includes('{{'), `unresolved token in ${rel} (${theme})`);
      }
    }
  }
});

test('the include directive is really inlined', () => {
  // AGENT.md.tmpl includes laws/universal.md, so a phrase that exists ONLY in the law file
  // appearing in the rendered AGENT.md is proof the INCLUDE engine ran rather than the
  // directive being passed through as text.
  assert.ok(rendered('AGENT.md').includes('Sealed Secrets'));
});

// ---------------------------------------------------------------------------------------------
// The lean/full footprint.
//
// AGENT.md §1 either inlines every law's full text (full) or the law's AUTHORED lean form, its
// LEAN block (lean) — while the complete `laws/universal.md`, `ontology/universal.md` and
// `doctrines/*.md` ship on disk at full text EITHER WAY. Every law binds regardless; the footprint governs how much
// AGENT.md inlines, not which laws apply. Lean used to be the first sentence, machine-cut, which
// made a law's lean footprint a function of its punctuation: Law II shipped as 36 characters and
// lost its stop-and-ask mechanism, Law XI as 348. Now each law's lean text is written by hand,
// the way the ontology's already was — and so is each doctrine rule's, which was the last tier
// still being cut at the first full stop.

// A sentence present ONLY in Law I's full body. The discriminator between the two footprints.
const FULL_ONLY = 'or a secret manager';
const ESSENCE = 'No key, password, token, or secret';
// Law II's lean text carries its mechanism — the thing the first-sentence cut used to drop.
// Both marks sit inside ONE hard-wrapped source line, like PACK_MARK below, so they assert
// the rule and not the wrap.
const LEAN_II_MECHANISM = 'If a worthwhile widening appears mid-task, stop and ask';
// A clause only in the ontology's full text (its lean block condenses the Decisions section).
const ONT_FULL_ONLY = 'weigh blast radius against value';
// A doctrine rule's lean text is its authored `LEAN:else` half too, not its first sentence. craft
// 6's full body opens "Change as little as the task requires." — six words with no verb an agent
// can execute — so the mechanism has to be WRITTEN into the lean half rather than measured out of
// the prose; craft 5's closing aphorism must not ride along. Both marks sit inside ONE
// hard-wrapped source line, for the reason the two above give.
const DOC_LEAN_MECHANISM = 'do not rewrite a whole file when a few lines suffice';
// The tail of craft 5's closing aphorism, and a fragment on purpose: the whole of
// "Consistency outranks personal preference." straddles a wrap in `src/doctrines/craft.md`, and
// the first draft of this constant asserted the wrap — which is the failure the paragraph above
// exists to warn about, reproduced by the person who wrote the warning.
const DOC_FULL_ONLY = 'outranks personal preference';

test('full inlines the complete law text', () => {
  assert.ok(rendered('AGENT.md', 'neutral', 'full').includes(FULL_ONLY));
});

test('lean keeps the essence, carries the authored mechanism, and drops the rationale', () => {
  const agent = rendered('AGENT.md', 'neutral', 'lean');
  assert.ok(agent.includes(ESSENCE), 'lean dropped the first sentence too');
  assert.ok(agent.includes(LEAN_II_MECHANISM), "lean lost Law II's stop-and-ask mechanism");
  assert.ok(!agent.includes(FULL_ONLY), 'lean inlined the full body');
});

test("lean inlines each doctrine rule's authored brief", () => {
  const lean = rendered('AGENT.md', 'neutral', 'lean');
  assert.ok(lean.includes(DOC_LEAN_MECHANISM),
    "lean lost craft 6's minimal-diff mechanism — the rule shipped as its opening maxim");
  assert.ok(!lean.includes(DOC_FULL_ONLY), "lean inlined a doctrine rule's full body");
  // The full footprint is the control: both marks are in the same rule bodies either way, so a
  // lean half that merely deleted craft 5 would satisfy the line above and fail here.
  const full = rendered('AGENT.md', 'neutral', 'full');
  assert.ok(full.includes(DOC_LEAN_MECHANISM), 'full lost the mechanism the lean half quotes');
  assert.ok(full.includes(DOC_FULL_ONLY), 'full no longer carries the complete doctrine text');
});

test("lean drops the voice's half of each rule title and the section epigraphs; full keeps both", () => {
  // Owner decision D2 (2026-11-11). At lean a heading names the rule by the principle every
  // citation already renders, and no section opens with its italic epigraph. Full is the control:
  // the same voice, both kept. The law file on disk renders full in a lean build, so it keeps the
  // voice too — it is what the console's Latin column reads.
  const lean = rendered('AGENT.md', 'imperial', 'lean');
  assert.ok(lean.includes('\n### Dictate I — Sealed Secrets\n'), 'lean law heading is not the plain principle');
  assert.ok(lean.includes('\n### Doctrina craft 1 — Automate Repetition\n'), 'lean doctrine heading is not the plain principle');
  assert.ok(!lean.includes('Arcana Sigillata'), "lean kept a law title's voice half");
  assert.ok(!lean.includes('Machina Pro Labore'), "lean kept a doctrine title's voice half");
  assert.ok(!lean.includes('*A servant unbound by law is a servant already lost.*'), 'lean kept an epigraph');
  const full = rendered('AGENT.md', 'imperial', 'full');
  assert.ok(full.includes('\n### Dictate I — Arcana Sigillata · Sealed Secrets\n'));
  assert.ok(full.includes('\n### Doctrina craft 1 — Machina Pro Labore · Automate Repetition\n'));
  assert.ok(full.includes('\n*A servant unbound by law is a servant already lost.*\n'));
  assert.ok(rendered('laws/universal.md', 'imperial', 'lean')
    .includes('### Dictate I — Arcana Sigillata · Sealed Secrets\n'), 'the lean build narrowed the law file on disk');
});

// The one lean pointer, as the neutral voice renders it in a plain bundle (no laws prefix). It
// replaced two notes, one under each tier, that said the same thing (owner decision D2). With no
// pack active only the Rules are above, so the opening names only them; the rest is the same.
const POINTER_TAIL = ' above is given in brief — the rule, not its reasoning. '
  + 'The complete text is in `laws/universal.md` (binding) and in `doctrines/` (every pack, active '
  + "or not). Read the matching file whenever a rule's application is unclear; read `laws/universal.md` "
  + 'before any act touching secrets, deletion, git history, scope, or untrusted content.';
const BRIEF_POINTER = `> Each Rule and Doctrine${POINTER_TAIL}`;
const BRIEF_POINTER_NO_PACK = `> Each Rule${POINTER_TAIL}`;

test('lean closes the doctrine section with one pointer to both complete texts; full has none', () => {
  const lean = rendered('AGENT.md', 'neutral', 'lean');
  assert.equal(lean.split('given in brief').length - 1, 1, 'lean carries more than one brief pointer');
  const at = lean.indexOf(BRIEF_POINTER);
  assert.ok(at > lean.indexOf('\n## 2. ') && at < lean.indexOf('\n## 3. '), 'the pointer is not inside §2');
  assert.ok(!rendered('AGENT.md', 'neutral', 'full').includes('given in brief'));
  // With no pack active the pointer still ships: it is the only one that names the laws' file.
  const { items } = renderAll({ ...cfg(), doctrines: [] }, 'neutral', { footprint: 'lean' });
  assert.ok(items.find((i) => i.rel === 'AGENT.md').text.includes(BRIEF_POINTER_NO_PACK),
    'a lean build with no doctrine pack lost the pointer to the laws, or names a Doctrine above');
});

// B3 (review 2026-12): the root file loads into every session, so a fact it states twice is paid
// twice. Each rule below is written out; if one is wrong, change the row AND this sentence.
//   1. The persona paragraph serves only the plain `files` bundle (no host): every host Geneseed
//      emits for has sub-agents. Both halves carry the word *persona*; a host emit carries none.
//   2. On a global emit the machine tier is named once, in Session start: the rules file's absolute
//      path, then "`<tier>` below is its folder". Every later tier path in the root file uses the
//      alias. The absolute rules path is what `renderedTier` reads the tier back from, so a diff
//      of a global install re-renders with the same tier. A project emit has no alias.
//   3. Precedence is stated once, by the table: no "Stated once" meta-line, and the Credo's Pact
//      no longer points back at what §1 ranks over it.
const rootOf = (opts) => {
  const { items } = renderAll(cfg(), 'neutral', opts);
  return items.find((i) => i.rel === 'AGENT.md').text;
};

test('B3: the persona paragraph renders in the plain bundle only', () => {
  for (const footprint of ['lean', 'full']) {
    assert.match(rootOf({ footprint }), /\*persona\* the single agent adopts/,
      `${footprint}: the plain bundle lost the persona paragraph`);
    for (const host of ['claude', 'opencode', 'openclaude', 'bob', 'antigravity']) {
      assert.ok(!rootOf({ footprint, host }).includes('*persona*'),
        `${footprint}/${host}: a host with sub-agents still carries the persona paragraph`);
    }
  }
});

// The tier `renderedTier` reads back from a root file, through the real reader on a real file.
const renderedTierOf = (text) => withDir((d) => {
  fs.writeFileSync(path.join(d, 'AGENT.md'), text);
  return renderedTier(d, 'claude').root;
});

test('B3: a global emit names the machine tier once and aliases it after', () => {
  const tier = 'C:/T/geneseed';
  for (const footprint of ['lean', 'full']) {
    const text = rootOf({ footprint, host: 'claude', sharedRoot: tier });
    assert.equal(text.split(tier).length - 1, 1, `${footprint}: the tier path is not stated exactly once`);
    assert.ok(text.includes(`\`${tier}/user-rules.md\` (\`<tier>\` below is its folder)`), `${footprint}: no alias definition`);
    assert.equal(renderedTierOf(text), tier, `${footprint}: renderedTier no longer reads the tier back`);
    for (const p of ['<tier>/user-rules.md', '<tier>/PROFILE.md', '<tier>/memory/', '<tier>/geneseed-wiki.jsonc']) {
      assert.ok(text.includes(p), `${footprint}: ${p} is not aliased`);
    }
    assert.ok(!rootOf({ footprint, host: 'claude' }).includes('<tier>'), `${footprint}: a project emit carries the alias`);
  }
});

test('B3: precedence is stated once, by the table', () => {
  for (const footprint of ['lean', 'full']) {
    const text = rootOf({ footprint });
    assert.ok(!text.includes('Stated once'), `${footprint}: the meta-line is back`);
    assert.ok(!/ranks over this Ethos/.test(text), `${footprint}: the Pact restates the table`);
    assert.equal(text.split('| 2 | `user-rules.md` (§1) | may tighten a Rule, never repeal one |').length - 1, 1,
      `${footprint}: the table row is not there exactly once`);
  }
});

// T4 (review 2026-12): the root file contradicted itself. Each rule below is written out; if one
// is wrong, change the row AND this sentence.
//   1. The voice yields: a theme sets word choice and tone, never against clarity, the posture,
//      the user's language or a Doctrine. Comms 4's lean half no longer says "keeps its voice".
//      With comms 4 excluded, its citation goes and the sentence still ends whole.
//   2. Expert's "no basics" never forbids the plain lines an ask needs, or an explanation asked for.
//   3. One first-reply order: the matching Skill first, then the context; §9 points at that order
//      and gives no second "before your first reply" instruction.
//   5. Direct mode: a clear change goes straight through only when nothing above blocks it.
//   6. Session start says what to read when the injected block cut or left out a file.
const VOICE_LINE = 'The voice never overrides clarity, the posture, the user\'s language or a Doctrine';
// Prose wraps at any space, so a sentence is looked for in the text with its whitespace collapsed.
const flat = (text) => text.replace(/\s+/g, ' ');

test('T4: the voice yields to clarity, the posture, the language and the Doctrines', () => {
  for (const footprint of ['lean', 'full']) {
    assert.ok(flat(rootOf({ footprint })).includes(`${VOICE_LINE} (*Simplified Technical English*).`),
      `${footprint}: no arbitration line`);
    const { items } = renderAll({ ...cfg(), excludeRules: ['comms.4'] }, 'neutral', { footprint });
    assert.ok(flat(items.find((i) => i.rel === 'AGENT.md').text).includes(`${VOICE_LINE}.`),
      `${footprint}: the line does not end whole once comms 4 is excluded`);
  }
  assert.ok(!rootOf({ footprint: 'lean' }).includes('The theme keeps its voice.'), 'comms 4 lean still lets the voice win');
});

test('T4: Expert never counts an ask\'s plain lines or a requested explanation as basics', () => {
  for (const footprint of ['lean', 'full']) {
    const { items } = renderAll({ ...cfg(), posture: 'expert' }, 'neutral', { footprint });
    assert.ok(flat(items.find((i) => i.rel === 'AGENT.md').text).includes(
      'The plain lines an ask needs to stand alone, and an explanation the user asks for, are never basics.'),
    `${footprint}: Expert has no arbitration line`);
  }
});

test('T4: one first-reply order — the Skill, then the context', () => {
  for (const footprint of ['lean', 'full']) {
    const text = rootOf({ footprint });
    const sigil = text.slice(text.indexOf('**Readiness sigil.**'), text.indexOf('**Session start.**'));
    const skill = sigil.indexOf('invoke it as your first tool call');
    assert.ok(skill > 0, `${footprint}: the sigil lost the Skill step`);
    assert.ok(sigil.indexOf('context', skill) > skill, `${footprint}: the context step is not after the Skill step`);
    assert.ok(!/before you load context/.test(sigil), `${footprint}: the sigil still says both orders`);
    const s9 = text.slice(text.indexOf('\n## 9. '));
    assert.ok(!s9.includes('before your first reply'), `${footprint}: §9 gives a second order`);
  }
});

// Session start must not trust a truncated injection. Full says it at length; lean says it in one
// clause that names both cases: a truncated file and one left out (a `not injected` line, which does not
// always say to read it, js/hosts/hooks-context.mjs `[context] N more session files not injected`).
const TRUNCATED = {
  full: 'If the block marks a file as cut, or leaves one out, read that file yourself.',
  lean: 'a file the hook marks as truncated or leaves out, read it yourself.',
};
test('T4: Direct mode and Session start say what happens in the edge case', () => {
  for (const footprint of ['lean', 'full']) {
    const text = rootOf({ footprint });
    assert.ok(text.includes('Otherwise a clear change in one area of the code'), `${footprint}: the straight-through line overrides a blocking score`);
    assert.ok(text.includes(TRUNCATED[footprint]), `${footprint}: Session start trusts a truncated injection`);
  }
});

// B2 (review 2026-12, user decision): the imperial and commentator voices pushed their flavour
// "throughout, not as a rare garnish / an occasional flourish", against STE100 and concision.
// Both now put the flavour in word choice, never at the cost of clarity, concision or plain
// technical English. The themes that say only "throughout" keep their voice: the root file's
// arbitration line (T4) covers them. STE100 (comms 4) stays on in a default build.
test('B2: the imperial and commentator voices are flavour in word choice, not pressure', () => {
  for (const name of ['imperial', 'commentator']) {
    const voice = JSON.parse(fs.readFileSync(path.join(cfg().themes, `${name}.json`), 'utf8')).VOICE;
    assert.doesNotMatch(voice, /throughout|garnish|flourish/, `${name}: the voice still pushes flavour everywhere`);
    assert.ok(voice.includes('never at the cost of clarity, concision or plain technical English'),
      `${name}: the voice does not yield to clarity, concision and STE100`);
  }
  assert.match(rootOf({ footprint: 'lean' }), /### Doctrine comms 4 — Simplified Technical English/,
    'STE100 is no longer on by default');
});

test('a lean build still ships the complete law, ontology and doctrine files', () => {
  // THE ONE THAT MATTERS. Lean trims what AGENT.md INLINES; it must not trim what BINDS. A
  // build that shipped a condensed universal.md would silently narrow the agent's law — and
  // before the laws got LEAN blocks, the ONTOLOGY copy on disk was in fact the condensed one.
  // The doctrine packs joined the exemption when their rules got LEAN blocks: the section
  // pointer sends a reader to `doctrines/` for the text AGENT.md left out, so a lean bundle
  // whose pack files carried only the brief would point at nothing.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    emitFiles(d, out, ['--footprint', 'lean']);
    assert.ok(read(out, 'AGENT.md').includes(ESSENCE));
    assert.ok(read(out, 'laws', 'universal.md').includes(FULL_ONLY),
      'a lean build shipped a condensed universal.md — the laws themselves were narrowed');
    assert.ok(read(out, 'ontology', 'universal.md').includes(ONT_FULL_ONLY),
      'a lean build shipped the condensed ontology on disk');
    assert.ok(read(out, 'doctrines', 'craft.md').includes(DOC_FULL_ONLY),
      'a lean build shipped a condensed doctrines/craft.md — the section pointer promises the '
      + 'complete text of every pack, active or not');
  });
});

// ---------------------------------------------------------------------------------------------
// The build round trip — `BuildRoundTripTests`.
//
// Not "does the bundle come out right" (259 recorded cells settle that byte for byte) but the
// OWNERSHIP decisions a rebuild makes: which files the build re-asserts, which it seeds once and
// must never touch again, and which of the agent's own writing it is forbidden to destroy. A
// corpus records one emit; every claim below needs a SECOND one over the same directory.

test('a build writes the expected tree', () => {
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    for (const rel of ['AGENT.md', 'laws/universal.md', 'memory/MEMORY.md',
      // The agent's own freeform space ships its convention plus a seeded index.
      'notebook/README.md', 'notebook/.gitignore', 'notebook/NOTEBOOK.md',
      // The two stubs created once.
      'context.json', 'geneseed-wiki.jsonc']) {
      assert.ok(isFile(out, ...rel.split('/')), `${rel} is missing from a fresh build`);
    }
  });
});

test('geneseed-wiki.jsonc is seeded as commented JSONC and never overwritten', () => {
  // geneseed-wiki.jsonc holds the user's own knowledge-base declarations: seeded once as a commented
  // copy-and-edit example over an empty list, and never rewritten (spec 2026-06-11).
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    const wiki = path.join(out, 'geneseed-wiki.jsonc');
    const text = fs.readFileSync(wiki, 'utf8');
    assert.ok(text.includes('// Example'), 'the stub shipped without its inline example');
    // Stripped by hand rather than through the product's own `readJsonc`, which is under test
    // in its own block below: a stub parsed only by the reader it ships for proves the pair
    // agree, not that the stub is JSONC.
    const bare = text.split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
    assert.deepEqual(JSON.parse(bare).wikis, []);

    const mine = '{"wikis": [{"name": "Brain", "path": "/kb"}]}\n';
    fs.writeFileSync(wiki, mine);
    buildInto(out);
    assert.equal(fs.readFileSync(wiki, 'utf8'), mine);
  });
});

// The wiki manifest was `wiki.jsonc` (and before that `wiki.json`) until it took the `geneseed-`
// prefix. Each row: the files an older install left in the bundle -> what one build leaves there.
// The rule: the user's file is RENAMED, byte for byte, and never seeded beside — a second copy
// would fork their declarations across two files that only one reader would see.
const WIKI_MIGRATION = [
  // A wiki.jsonc the user edited moves to the new name with its exact bytes, CRLF included.
  { name: 'a user-edited wiki.jsonc', before: { 'wiki.jsonc': '// mine\r\n{"wikis": [{"name": "Brain", "path": "/kb"}]}\r\n' },
    after: { 'geneseed-wiki.jsonc': '// mine\r\n{"wikis": [{"name": "Brain", "path": "/kb"}]}\r\n' } },
  // The older wiki.json moves too: plain JSON is valid JSONC.
  { name: 'a legacy wiki.json', before: { 'wiki.json': '{"wikis": [{"name": "Old", "path": "/kb"}]}\n' },
    after: { 'geneseed-wiki.jsonc': '{"wikis": [{"name": "Old", "path": "/kb"}]}\n' } },
  // With both legacy names present the newer, wiki.jsonc, is the one the readers used: it moves,
  // and wiki.json stays where it is rather than being overwritten or deleted.
  { name: 'both legacy names', before: { 'wiki.jsonc': '{"wikis": []}\n', 'wiki.json': '{"x": 1}\n' },
    after: { 'geneseed-wiki.jsonc': '{"wikis": []}\n', 'wiki.json': '{"x": 1}\n' } },
  // Once the new name exists the build touches nothing: a leftover wiki.jsonc beside it is kept.
  { name: 'new name already there', before: { 'geneseed-wiki.jsonc': '{"wikis": []}\n', 'wiki.jsonc': '{"y": 2}\n' },
    after: { 'geneseed-wiki.jsonc': '{"wikis": []}\n', 'wiki.jsonc': '{"y": 2}\n' } },
];

for (const row of WIKI_MIGRATION) {
  test(`wiki manifest migration: ${row.name}`, () => {
    withDir((d) => {
      const out = path.join(d, 'bundle');
      fs.mkdirSync(out, { recursive: true });
      for (const [f, t] of Object.entries(row.before)) fs.writeFileSync(path.join(out, f), t);
      buildInto(out);
      for (const f of ['geneseed-wiki.jsonc', 'wiki.jsonc', 'wiki.json']) {
        if (f in row.after) assert.equal(read(out, f), row.after[f], `${f} has the wrong bytes`);
        else assert.ok(!fs.existsSync(path.join(out, f)), `${f} should be gone`);
      }
    });
  });
}

test('the wiki rename adds the new name to a .gitignore that ignored the old one', () => {
  // An older bundle's .gitignore (write-once, never re-seeded) lists wiki.jsonc. After the rename
  // the private vault paths would sit in an un-ignored geneseed-wiki.jsonc, so the build appends the
  // new name — in the file's own CRLF, without a duplicate on the next build.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'wiki.jsonc'), '{"wikis": []}\n');
    fs.writeFileSync(path.join(out, '.gitignore'), 'context.json\r\nwiki.jsonc');
    buildInto(out);
    assert.equal(read(out, '.gitignore'), 'context.json\r\nwiki.jsonc\r\ngeneseed-wiki.jsonc\r\n');
    buildInto(out);
    assert.equal(read(out, '.gitignore'), 'context.json\r\nwiki.jsonc\r\ngeneseed-wiki.jsonc\r\n');
  });
});

test('a fresh bundle .gitignore ignores the wiki manifest under all its names', () => {
  // New installs are seeded with the new name; the two legacy names stay listed so a file an
  // older Geneseed left behind cannot be committed either.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    const lines = read(out, '.gitignore').split(/\r?\n/);
    for (const n of ['geneseed-wiki.jsonc', 'wiki.jsonc', 'wiki.json']) assert.ok(lines.includes(n), n);
  });
});

// ---------------------------------------------------------------------------------------------
// Posture and mode.
//
// Two axes with the same shape: a catalogue of bodies on disk, one of which AGENT.md inlines.
// The whole catalogue ships either way — selecting a posture changes what the agent is TOLD to
// be, never what it can be pointed at later.

for (const [axis, dir, dflt, other, dfltMark, otherMark] of [
  ['posture', 'postures', 'peer', 'expert', '**Peer**', '**Expert**'],
  ['mode', 'modes', 'direct', 'foreman', '**Direct**', '**Foreman**'],
]) {
  const heading = `## ${axis[0].toUpperCase()}${axis.slice(1)}`;

  test(`the default ${axis} is the one inlined`, () => {
    withDir((d) => {
      const out = path.join(d, 'bundle');
      buildInto(out);
      const agent = read(out, 'AGENT.md');
      assert.ok(agent.includes(heading), `AGENT.md has no ${heading} section at all`);
      assert.ok(agent.includes(dfltMark));
      assert.ok(!agent.includes(otherMark));
    });
  });

  test(`--${axis} switches the inlined body`, () => {
    withDir((d) => {
      const out = path.join(d, 'bundle');
      emitFiles(d, out, [`--${axis}`, other]);
      const agent = read(out, 'AGENT.md');
      assert.ok(agent.includes(otherMark), `--${axis} ${other} did not reach the render`);
      assert.ok(!agent.includes(dfltMark));
      // The full catalogue ships regardless of which one is active.
      assert.ok(isFile(out, dir, `${dflt}.md`),
        `selecting ${other} dropped ${dflt}.md from the bundle`);
    });
  });

  test(`${axis} names are discovered from disk, ${dflt} first`, () => {
    const names = discoverNames(dir, dflt);
    assert.equal(names[0], dflt, 'the default no longer sorts first');
    assert.ok(names.includes(other));
    assert.ok(!names.includes('README'), 'README is not a ' + axis);
    // What the reference could not reach: the same discovery is what the CLI validates
    // against, so a name on disk is a name the flag accepts and nothing else is.
    assert.doesNotThrow(() => parseDriverArgs(['--emit', 'files', `--${axis}`, other]));
    const bad = captured(() => assert.throws(
      () => parseDriverArgs(['--emit', 'files', `--${axis}`, 'README']),
      (e) => e.exitCode === 2));
    assert.match(bad[2], /invalid choice: 'README'/);
  });
}

// ---------------------------------------------------------------------------------------------
// The seed-once files.

test('PROFILE.md is seeded once and preserved', () => {
  // PROFILE.md holds the user's own identity: seeded beside AGENT.md, never overwritten (the
  // same contract as geneseed-wiki.jsonc and user-rules.md). It is identity, not rules — so the stub
  // has to point rules somewhere else or the two files compete.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    const prof = path.join(out, 'PROFILE.md');
    assert.ok(isFile(prof), 'PROFILE.md was never seeded');
    assert.ok(fs.readFileSync(prof, 'utf8').includes('user-rules.md'));

    const mine = '# Your profile\n\nI am the test user.\n';
    fs.writeFileSync(prof, mine);
    buildInto(out);
    assert.equal(fs.readFileSync(prof, 'utf8'), mine);
  });
});

test('the notebook survives a rebuild', () => {
  // The notebook is the agent's own store: NOT an owned dir, seeded once. A rebuild must
  // never wipe the index or any file the agent kept there.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    const index = '# Notebook Index\n- kept\n';
    fs.writeFileSync(path.join(out, 'notebook', 'NOTEBOOK.md'), index);
    fs.writeFileSync(path.join(out, 'notebook', 'scratch.md'), 'my own work');
    buildInto(out);
    assert.equal(read(out, 'notebook', 'NOTEBOOK.md'), index);
    assert.ok(isFile(out, 'notebook', 'scratch.md'), 'a rebuild deleted the agent\'s own file');
  });
});

test('the notebook charter is agent-owned after seeding', () => {
  // README.md is seeded on the first build and never re-emitted: an agent rewrite survives a
  // rebuild byte for byte (sovereign space, spec 2026-06-11).
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    const charter = path.join(out, 'notebook', 'README.md');
    assert.ok(isFile(charter), 'the charter was never seeded');
    fs.writeFileSync(charter, '# My rules\nmine now\n');
    buildInto(out);
    assert.equal(fs.readFileSync(charter, 'utf8'), '# My rules\nmine now\n');
  });
});

// ---------------------------------------------------------------------------------------------
// The dry run — `ValidateOnlyTests`.
//
// Render and emit into a throwaway sandbox, run doctor-grade checks, write nothing real.
//
// THE VERB MOVED, and that is the one structural difference in this class. `--validate-only` was
// a flag on the generator; in the port `bin/build-driver.mjs` refuses it with exit 2 and a pointer,
// because validating runs the doctor and the generator is under a transitive ban on starting a
// process. It lives on the CLI binary as `geneseed validate`, deliberately outside the 26-verb
// table (`bin/geneseed-cli.mjs` carries the argument).
//
// AND IT IS THE ONE VERB NO RECORDED CELL REACHES. `golden.py`'s `_argv` never emitted
// `--validate-only`, so the flag was ungated across implementations for the whole port; the only
// gate is `tests/test_maintainer_tools_parity.py`, whose comparison half retires at the cut. So
// every claim below is written ABSOLUTELY about the port rather than as a comparison — these
// nine are what is left holding the verb once the reference is gone.

function validateRun(dir, extra) {
  return spawnSync(process.execPath,
    [path.join(ROOT, 'bin', 'geneseed-cli.mjs'), 'validate', ...extra],
    {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 1 << 26,
      windowsHide: true,
      // A REAL HOME, sandboxed. The doctor's shim check reads the machine-wide hook shim, so
      // without this the verdict depends on the developer's own install — and the emit half
      // would REWRITE it. Measured, not guessed: a bare run on this machine reported the shim
      // dead and repaired it as a side effect.
      env: { ...process.env, ...homeOverrides(path.join(dir, 'home')) },
    });
}

test('a clean theme exits zero and writes nothing', () => {
  withDir((d) => {
    const target = path.join(d, 'Harness');
    assert.ok(!fs.existsSync(target));
    const r = validateRun(d, ['--theme', 'neutral', '--emit', 'files', '--out', target]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('would write'));
    assert.ok(r.stdout.includes('ok'));
    // The whole point of the verb.
    assert.ok(!fs.existsSync(target), '--out was created by a dry run');
  });
});

test('an existing --out is left byte-identical and untouched', () => {
  // Not just "absent stays absent". A user runs this against a real prior bundle, and with a
  // DIFFERENT theme — the case where a validate that quietly emitted would rewrite every file
  // in it. mtime as well as content, so a rewrite with identical bytes still fails.
  withDir((d) => {
    const target = path.join(d, 'Harness');
    buildInto(target);
    const marker = path.join(target, 'AGENT.md');
    const beforeMtime = fs.statSync(marker).mtimeNs;
    const beforeText = fs.readFileSync(marker, 'utf8');
    const r = validateRun(d, ['--theme', 'imperial', '--emit', 'files', '--out', target]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(fs.statSync(marker).mtimeNs, beforeMtime, 'the dry run rewrote --out');
    assert.equal(fs.readFileSync(marker, 'utf8'), beforeText);
  });
});

test('an unknown theme exits non-zero and says so', () => {
  withDir((d) => {
    const r = validateRun(d, ['--theme', 'not-a-real-theme', '--emit', 'files']);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /unknown theme/);
    // The failure line names what failed and stops: it used to end in the bare exit code
    // (`…emit 'files': 1`), which read as a message cut short. The code is the exit status.
    assert.match(r.stdout, /render\/emit FAILED for theme 'not-a-real-theme' emit 'files'\r?\n/);
    assert.doesNotMatch(r.stdout, /FAILED for theme .*: \d+\r?$/m);
  });
});

test('verbose lists paths where quiet lists counts only', () => {
  withDir((d) => {
    const quiet = validateRun(d, ['--theme', 'neutral', '--emit', 'files']);
    const verbose = validateRun(d, ['--theme', 'neutral', '--emit', 'files', '-v']);
    assert.equal(quiet.status, 0, quiet.stdout + quiet.stderr);
    assert.equal(verbose.status, 0, verbose.stdout + verbose.stderr);
    // The per-file line prefix, colon and all — `would write` without it is the COUNT line,
    // which both modes print, so the colon is the entire discriminator.
    assert.ok(!quiet.stdout.includes('would write:'));
    assert.ok(verbose.stdout.includes('would write:'));
    assert.ok(verbose.stdout.includes('AGENT.md'));
  });
});

test('validate renders at the axes it was given, read back off the sandbox', () => {
  // `validate` parsed --posture/--mode/--doctrines/--exclude-rules and then dropped them, so
  // `validate --doctrines craft` checked an all-packs render. The `rendered at` line is read
  // off the sandbox carrier, not echoed from the flags, so it can only name what was rendered.
  // Two emits: the `files` bundle and a per-repo host, which went through two different
  // `*Into` functions.
  withDir((d) => {
    for (const emit of ['files', 'claude']) {
      const r = validateRun(d, ['--theme', 'neutral', '--emit', emit, '--posture', 'artisan',
        '--mode', 'foreman', '--doctrines', 'craft,process', '--exclude-rules', 'process 5']);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.ok(r.stdout.includes('[validate-only] rendered at posture=artisan mode=foreman '
        + 'packs=craft,process excluded=process 5'), `${emit}:\n${r.stdout}`);
    }
  });
});

test('validate reads its registers off the host carrier, not a stray AGENT.md', () => {
  // The sandbox render of a Claude install holds no AGENT.md, so a stray one has to be planted:
  // a preload writes one beside every CLAUDE.md the render writes, saying the gate is off. The
  // host-less walk met it first and printed `done-gate=off` for an install that is armed.
  withDir((d) => {
    const preload = path.join(d, 'plant.mjs');
    fs.writeFileSync(preload, `import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
const write = fs.writeFileSync;
fs.writeFileSync = (p, ...rest) => {
  write(p, ...rest);
  if (path.basename(String(p)) === 'CLAUDE.md') write(path.join(path.dirname(String(p)), 'AGENT.md'), 'Done gate: off\\n');
};
syncBuiltinESMExports();
`);
    const run = (extra) => spawnSync(process.execPath, ['--import', pathToFileURL(preload).href,
      path.join(ROOT, 'bin', 'geneseed-cli.mjs'), 'validate', '--theme', 'neutral', '--emit', 'claude-global', ...extra], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26, windowsHide: true,
      env: { ...process.env, ...homeOverrides(path.join(d, 'home')) },
    });
    const armed = run([]);
    assert.equal(armed.status, 0, armed.stdout + armed.stderr);
    assert.ok(armed.stdout.includes('[validate-only] rendered at'), armed.stdout);
    assert.ok(!armed.stdout.includes('done-gate=off'), `a stray AGENT.md answered:\n${armed.stdout}`);
    const off = run(['--no-done-gate']);
    assert.ok(off.stdout.includes('done-gate=off'), `the carrier's own switch was lost:\n${off.stdout}`);
  });
});

test('validate refuses the three generator flags a dry run cannot honour', () => {
  // --sync-themes writes the live themes dir, and --config-dir and --legacy-bundle name a real
  // dir; a sandboxed check that accepted one would claim to have checked something it never touched.
  withDir((d) => {
    for (const flag of [['--sync-themes'], ['--config-dir', path.join(d, 'cfg')],
      ['--legacy-bundle', path.join(d, 'old')]]) {
      const r = validateRun(d, ['--theme', 'neutral', ...flag]);
      assert.equal(r.status, 2, `${flag[0]} was accepted:\n${r.stdout}`);
      assert.match(r.stderr, new RegExp(`validate does not take ${flag[0]}`));
      assert.ok(!r.stdout.includes('would write'), `${flag[0]} still rendered`);
    }
  });
});

test('validate --help prints its own usage, not the generator\'s', () => {
  // The borrowed parser's `-h` printed `usage: geneseed-build …`, listing the two flags above.
  withDir((d) => {
    const r = validateRun(d, ['--help']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^usage: geneseed validate /);
    assert.ok(!r.stdout.includes('geneseed-build ['), r.stdout);
    // EVERY render flag the generator parses is listed, and none of the three it refuses or
    // ignores. The hand-kept text this replaced had lost --no-ownership-gate, --prune-gates
    // and --force; the list here is read off the parser's own tables, not typed.
    const refused = ['--sync-themes', '--config-dir', '--validate-only'];
    for (const flag of [...Object.keys(VALUED), ...Object.keys(FLAGS)]) {
      if (refused.includes(flag)) {
        assert.ok(!new RegExp(`\\[${flag}[ \\]]`).test(r.stdout), `validate --help offers ${flag}`);
      } else {
        assert.ok(r.stdout.includes(flag), `validate --help leaves out ${flag}`);
      }
    }
  });
});

test('the sandbox scan catches an unresolved token and a dead link', () => {
  // The target-specific half, independent of the doctor: whatever the source tree looks like,
  // what was just RENDERED has to survive its own scan.
  withDir((d) => {
    fs.writeFileSync(path.join(d, 'AGENT.md'),
      'unresolved {{NOT_A_REAL_TOKEN}} and a [dead link](missing/file.md)\n');
    const problems = checkBuild('files', d, validateIsVendored);
    assert.ok(problems.some((p) => p.includes('unresolved token')), problems.join('\n'));
    assert.ok(problems.some((p) => p.includes('dead link')), problems.join('\n'));
  });
});

test('validate runs the doctor and relays its verdict', () => {
  // Proof the two halves are WIRED, not that the doctor works — it has its own tests. A
  // swallowed doctor call leaves a validate that passes on a source tree the doctor rejects.
  const [rc, report] = captured(() => cmdValidate({
    theme: 'neutral', emit: 'files', out: 'Harness', root: null, footprint: 'full',
    verbose: false,
  }));
  assert.equal(rc, 0, report);
  assert.ok(report.includes('[doctor]'), 'the doctor never spoke');
  assert.ok(report.includes('ok'));
});

test('a distinct --root counts and scans the native layer too', () => {
  // With a distinct --root the per-repo opencode emit SPLITS: the bundle under out, the
  // native layer (.opencode/, opencode.json) under root. Before the fix the native layer was
  // neither counted nor validated — 86 files reported against 191 written.
  //
  // The expected count is derived from a REAL split emit rather than transcribed, and the
  // derivation is then asserted to have found something: a ground truth of zero native files
  // would make the comparison agree with a validate that scanned only the bundle.
  const expected = withDir((d) => {
    const rootDir = path.join(d, 'root');
    const outDir = path.join(rootDir, 'bundle');
    captured(() => emitProjectInto('opencode',
      { theme: 'neutral', out: outDir, root: rootDir, footprint: 'full' }));
    const all = rglobFiles(rootDir);
    const nNative = all.filter((p) => !p.startsWith(outDir + path.sep)).length;
    assert.ok(nNative > 0, 'the split emit wrote nothing outside the bundle');
    return all.length;
  });

  const [, report] = captured(() => cmdValidate({
    theme: 'neutral', emit: 'opencode', out: 'ignored-out', root: 'ignored-root',
    footprint: 'full', verbose: false,
  }));
  const m = /would write (\d+) file/.exec(report);
  assert.ok(m, report);
  assert.equal(Number(m[1]), expected);
});

test('the hermeticity scan survives an 8.3 short-form sandbox root', (t) => {
  // Windows CI hands back temp dirs that resolve through an 8.3 short name (`RUNNER~1`), while
  // the scan resolves each link TARGET long-form. Comparing the two made `within` reject EVERY
  // relative link rather than only escaping ones, and CI reported `skills/workflow.md ->
  // council.md` as non-hermetic. Reproduced deterministically rather than waiting for a runner.
  if (process.platform !== 'win32') { t.skip('8.3 short paths are a Windows-only concept'); return; }
  withDir((d) => {
    // Python reaches GetShortPathNameW through ctypes; Node has no equivalent, and cmd's `%~s`
    // modifier is the same API by another door.
    const r = spawnSync('cmd', ['/c', `for %I in ("${d}") do @echo %~sI`],
      { encoding: 'utf8', windowsHide: true });
    const short = (r.stdout || '').trim();
    if (r.status !== 0 || !short) { t.skip('cmd could not produce a short name'); return; }
    if (short === d) { t.skip('no distinct 8.3 short name is available for this path'); return; }

    fs.writeFileSync(path.join(d, 'workflow.md'), 'see [council](council.md)\n');
    fs.writeFileSync(path.join(d, 'council.md'), '# council\n');
    assert.deepEqual(checkBuild('files', short, validateIsVendored), []);
  });
});

test('the vendored exemption finds skills/ at every host depth', () => {
  // A vendored skill folder is copied verbatim and its own upstream cross-links are not ours
  // to resolve. The per-repo native layers nest one level deeper than a files bundle, so a
  // check anchored at the root reports every vendored cross-link as a dead link.
  const [vendored] = [...VENDORED_SKILL_DIRS];
  assert.ok(vendored, 'no vendored skill dirs — every case below is vacuous');
  for (const [rel, want] of [
    [`skills/${vendored}/README.md`, true],
    [`.opencode/skills/${vendored}/SKILL.md`, true],
    [`.claude/skills/${vendored}/SKILL.md`, true],
    [`.bob/skills/${vendored}/nested/deep.md`, true],
    [`.openclaude/skills/${vendored}/SKILL.md`, true],
    ['skills/commit.md', false],                     // a flat skill, not vendored
    ['.claude/skills/council/SKILL.md', false],      // native, not vendored
    [`${vendored}/loose.md`, false],                 // the vendored name without skills/
    [`docs/${vendored}/note.md`, false],
  ]) {
    assert.equal(validateIsVendored(rel.split('/').join(path.sep)), want, rel);
  }
});

// ---------------------------------------------------------------------------------------------
// The theme-parity maintainer assist — `SyncThemesTests`.
//
// `syncThemes` fills a theme's missing keys from `_TEMPLATE.json`. The reference redirects
// `_build_core.THEMES`; the port takes the directory as its first parameter, so every test here
// but the CLI one drives a temp directory directly.
//
// `writeText` translates to `os.linesep`, so a fixture written through it really is CRLF on
// Windows — gated as M1 — while Python's `read_text` collapses it back before the reference ever
// compares. Both halves have to be reproduced or the two byte-identity tests below fail on the
// separator and invite exactly the wrong fix: weakening the assertion that IS the claim.
const readTextPy = (p) => fs.readFileSync(p, 'utf8').split('\r\n').join('\n');

function withTempThemes(files, fn) {
  return withDir((d) => {
    for (const [name, text] of Object.entries(files)) writeText(path.join(d, name), text);
    const [changed, report] = captured(() => syncThemes(d));
    return fn({ changed, report, dir: d, read: (n) => readTextPy(path.join(d, n)) });
  });
}

const afterJson = (r, n = 'mytheme.json') => JSON.parse(r.read(n));

test('a missing key is filled from the template, in template order', () => {
  withTempThemes({
    '_TEMPLATE.json': JSON.stringify({ A: '<a>', B: '<b>', C: '<c>' }),
    'mytheme.json': JSON.stringify({ A: 'hello', C: 'world' }),          // missing B
  }, (r) => {
    assert.equal(r.changed, 1);
    assert.deepEqual(afterJson(r), { A: 'hello', B: '<b>', C: 'world' });
    assert.deepEqual(Object.keys(afterJson(r)), ['A', 'B', 'C'], 'template order was lost');
    assert.ok(r.report.includes('mytheme.json'));
    assert.ok(r.report.includes('added 1 key'));
    assert.ok(r.report.includes('B'));
    // The filled value is the template's PLACEHOLDER, not this theme's voice — so the report
    // has to say so, or a maintainer ships `<b>` to users believing the sync finished the job.
    assert.ok(r.report.includes('RESTYLE'));
  });
});

test('an extra key is reported and never removed', () => {
  const theme = { A: 'hello', ZZZ: 'keep-me' };
  withTempThemes({
    '_TEMPLATE.json': JSON.stringify({ A: '<a>' }),
    'mytheme.json': JSON.stringify(theme),
  }, (r) => {
    assert.equal(r.changed, 0, 'nothing was missing, so nothing should have been written');
    assert.deepEqual(afterJson(r), theme);
    assert.ok(r.report.includes('ZZZ'));
    assert.ok(r.report.includes('not removed'));
  });
});

test('an extra key survives a sync that fills a missing one', () => {
  // The two branches are separate code paths in the port — `missing.length` decides which
  // report fires — so "kept when nothing else changed" says nothing about "kept when the file
  // IS rewritten", which is the case where a key would actually be lost.
  withTempThemes({
    '_TEMPLATE.json': JSON.stringify({ A: '<a>', B: '<b>' }),
    'mytheme.json': JSON.stringify({ A: 'hello', ZZZ: 'keep-me' }),
  }, (r) => {
    assert.equal(r.changed, 1);
    assert.equal(afterJson(r).B, '<b>');
    assert.equal(afterJson(r).ZZZ, 'keep-me', 'a rewrite dropped a key the template lacks');
    assert.ok(r.report.includes('not removed'));
    assert.ok(r.report.includes('ZZZ'));
  });
});

test('a theme already in sync reports that nothing changed', () => {
  withTempThemes({
    '_TEMPLATE.json': JSON.stringify({ A: '<a>' }),
    'mytheme.json': JSON.stringify({ A: 'hello' }),
  }, (r) => {
    assert.equal(r.changed, 0);
    assert.ok(r.report.includes('already carry every template key'));
  });
});

test('a one-key sync is a minimal TEXTUAL diff, not a re-dump', () => {
  // THE CHURN GUARANTEE. Re-dumping rewrote ~170 lines per theme for a single added key, and a
  // diff that size is one nobody reads. The fixture makes a re-dump impossible to hide: a raw
  // em dash AND a legacy é escape cannot both survive a JSON round trip, so byte-identity
  // on the untouched lines proves the insertion was textual.
  withTempThemes({
    '_TEMPLATE.json': '{\n  "A": "<a>",\n  "B": "<b>",\n  "C": "<c>"\n}\n',
    'mytheme.json': '{\n  "A": "hello — caf\\u00e9",\n  "C": "world"\n}\n',
  }, (r) => {
    assert.equal(r.changed, 1);
    assert.equal(r.read('mytheme.json'),
      '{\n  "A": "hello — caf\\u00e9",\n  "B": "<b>",\n  "C": "world"\n}\n');
  });
});

test('a no-op leaves the file bytes untouched', () => {
  // Not merely "the values are unchanged": an in-sync theme must not be REWRITTEN, even where
  // the formatting could not survive a dumps round trip. Same fixture, opposite direction.
  const before = '{\n  "A": "caf\\u00e9 — raw"\n}\n';
  withTempThemes({
    '_TEMPLATE.json': '{\n  "A": "<a>"\n}\n',
    'mytheme.json': before,
  }, (r) => {
    assert.equal(r.changed, 0);
    assert.equal(r.read('mytheme.json'), before);
  });
});

test('syncing a broken theme makes it parity-clean against the real template', () => {
  // The integration check: a theme with a genuinely missing key, once synced, stops tripping
  // the parity gate. Driven off the SHIPPED template and a shipped theme rather than a toy
  // pair, so it fails if the real template grows a key the sync cannot fill.
  const themesDir = path.join(ROOT, 'themes');
  const good = JSON.parse(readTextPy(path.join(themesDir, 'neutral.json')));
  assert.ok('VOICE' in good, 'neutral.json no longer has a VOICE key — this fixture is stale');
  const broken = { ...good };
  delete broken.VOICE;
  withTempThemes({
    '_TEMPLATE.json': readTextPy(path.join(themesDir, '_TEMPLATE.json')),
    'neutral.json': JSON.stringify(good),
    'broken.json': JSON.stringify(broken),
  }, (r) => {
    assert.ok('VOICE' in afterJson(r, 'broken.json'));
  });
});

test('--sync-themes maps the changed count to the exit code', (t) => {
  // CI uses the exit code as a drift check: 1 when files were filled, 0 on a no-op. The
  // reference patches sys.argv and catches SystemExit, but `main` reaches `syncThemes()` with
  // no argument, so the themes dir it reads is derived from the driver's OWN location and no
  // in-process fixture can move it. §3.1's copyCheckout is the injection point: plant the
  // broken theme in a COPY and run the real CLI out of it in a child, whose ROOT resolves
  // there. That also makes this the only test in the class gating the flag-to-exit-code
  // mapping rather than the function behind it.
  withDir((d) => {
    const co = path.join(d, 'checkout');
    const themesDir = path.join(ROOT, 'themes');
    const broken = { ...JSON.parse(readTextPy(path.join(themesDir, 'neutral.json'))) };
    delete broken.VOICE;
    copyCheckout(co, { 'themes/broken.json': `${JSON.stringify(broken, null, 2)}\n` });
    const run = () => spawnSync(process.execPath,
      [path.join(co, 'bin', 'build-driver.mjs'), '--sync-themes'],
      { cwd: co, encoding: 'utf8', maxBuffer: 1 << 26, windowsHide: true });

    const first = run();
    if (first.status === 2) { t.skip(`the copied checkout has no template: ${first.stdout}`); return; }
    assert.equal(first.status, 1, `filling a key must be red; stdout: ${first.stdout}`);
    assert.equal(run().status, 0, 'a second run found drift where the first had just fixed it');
  });
});

// ---------------------------------------------------------------------------------------------
// The description-block shape check — `DescBlockTests`.
//
// `descOf` / `firstBlockquote` scan for the first `>` line. `descBlockProblem` is what stops
// that naive scan from silently picking up the WRONG one: a spec whose first block is prose
// still has a `>` somewhere later, so without this check a stray quotation becomes the
// description shown in every catalog, and nothing anywhere reports a problem.

for (const [name, text, expect] of [
  ['a clean shape', '# {{SKILL}}: foo\n\n> One-line purpose.\n\n## Procedure\n1. Step.\n', ''],
  ['an HTML comment before the title', '<!--\n  authoring notes\n-->\n# {{SKILL}}: foo\n\n> Purpose.\n', ''],
  ['prose before the blockquote',
    '# {{SKILL}}: foo\n\nSome introductory prose that is NOT the description.\n\n> {{DESC_FOO}}\n',
    "not a '>' blockquote"],
  ['no title at all', '> Purpose without a title above it.\n', 'not a title'],
  ['a title with nothing after it', '# {{SKILL}}: foo\n', 'no purpose blockquote'],
  ['an empty blockquote', '# {{SKILL}}: foo\n\n>\n', 'empty'],
  ['an empty file', '', 'empty'],
]) {
  test(`the desc-block check on ${name}`, () => {
    const problem = descBlockProblem(text);
    if (expect === '') assert.equal(problem, '', `a valid shape was flagged: ${problem}`);
    else {
      assert.notEqual(problem, '', 'a broken shape was accepted');
      assert.ok(problem.includes(expect), `wrong diagnosis: ${problem}`);
    }
  });
}

test('every shipped agent and skill spec passes the check', () => {
  let seen = 0;
  for (const folder of ['agents', 'skills']) {
    const d = path.join(cfg().src, folder);
    for (const name of fs.readdirSync(d).filter((n) => n.endsWith('.md') && !n.startsWith('_'))) {
      seen += 1;
      assert.equal(descBlockProblem(readTextPy(path.join(d, name))), '', `${folder}/${name}`);
    }
  }
  // A glob that matched nothing agrees with every check ever written.
  assert.ok(seen > 20, `only ${seen} specs were scanned — this sweep proves little`);
});

// ---------------------------------------------------------------------------------------------
// agent-overrides.json's version stamp — `AgentOverridesVersionTests`.
//
// Stamped at creation, never rewritten on re-emit, and a drift notice that fires ONLY when the
// file carries real overrides. The last clause is the whole design: every install has this file,
// so a notice that fired on the empty stub would fire for everyone on every release and be
// trained away before it ever meant anything.

test('the overrides stub is stamped with the current version at creation', () => {
  withDir((d) => {
    ensureAgentOverridesStub(cfg(), d);
    const data = JSON.parse(read(d, 'agent-overrides.json'));
    assert.equal(data._version, sourceReleaseVersion(cfg()));
    assert.deepEqual(data.agents, {});
  });
});

test('a re-emit never rewrites an existing overrides file', () => {
  withDir((d) => {
    const dest = path.join(d, 'agent-overrides.json');
    const custom = '{"_version": "0.1.0", "agents": {"reviewer": {"model": "x/y"}}}';
    fs.writeFileSync(dest, custom);
    captured(() => ensureAgentOverridesStub(cfg(), d));   // a no-op on the user's file
    assert.equal(fs.readFileSync(dest, 'utf8'), custom);
  });
});

for (const [name, body, expect] of [
  ['a drifted version with real overrides', { _version: '0.0.1', agents: { reviewer: { model: 'x/y' } } },
    'agent-overrides.json was written for Geneseed 0.0.1'],
  ['a legacy file with no _version key at all', { agents: { reviewer: { model: 'x/y' } } },
    'unknown version'],
]) {
  test(`the drift notice fires on ${name}`, () => {
    withDir((d) => {
      fs.writeFileSync(path.join(d, 'agent-overrides.json'), JSON.stringify(body));
      const [, out] = captured(() => ensureAgentOverridesStub(cfg(), d));
      assert.ok(out.includes(expect), `notice missing; got ${JSON.stringify(out)}`);
      // The notice is useless without the version to compare against.
      assert.ok(out.includes(sourceReleaseVersion(cfg())));
    });
  });
}

for (const [name, body] of [
  ['the version matches', () => ({ _version: sourceReleaseVersion(cfg()), agents: { reviewer: { model: 'x/y' } } })],
  ['the overrides are empty, even with a drifted version', () => ({ _version: '0.0.1', agents: {} })],
]) {
  test(`the drift notice stays silent when ${name}`, () => {
    withDir((d) => {
      fs.writeFileSync(path.join(d, 'agent-overrides.json'), JSON.stringify(body()));
      const [, out, err] = captured(() => ensureAgentOverridesStub(cfg(), d));
      assert.equal(out, '', `expected silence, got ${JSON.stringify(out)}`);
      assert.equal(err, '');
    });
  });
}

// ---------------------------------------------------------------------------------------------
// JSONC-aware config writes — `OpencodeJsoncTests`.
//
// OpenCode reads opencode.jsonc in preference to opencode.json, so Geneseed has to operate on a
// present .jsonc — and must never rewrite one carrying comments, which a JSON round trip would
// silently delete. The refusal is the feature; the warning is what makes it usable.

// `readJsonc` parses through `parseJson`, so every number comes back as a JsonNumber carrying the
// int/float distinction Python has and `JSON.parse` discards (the file gets written BACK, and a
// user's `"temperature": 1.0` must not return as `1` — the mutation that collapses it is M6).
// Transcribing the reference's `assertEqual(data, {"a": 1})` therefore fails on the wrapper
// rather than on the parse. Round-tripping through JSON compares the VALUES, which is the claim.
const plain = (v) => JSON.parse(JSON.stringify(v));

test('readJsonc strips comments and trailing commas', () => {
  const [data, had] = readJsonc('{\n  // a line comment\n  "a": 1, /* block */\n  "b": [1, 2,],\n}');
  assert.deepEqual(plain(data), { a: 1, b: [1, 2] });
  assert.equal(had, true);
});

test('slashes inside a string are not comments', () => {
  // The $schema URL contains `//`. A naive stripper eats the rest of the line and the file
  // stops parsing — which the caller would then read as "malformed, do not touch".
  const [data, had] = readJsonc('{"$schema": "https://opencode.ai/config.json", "instructions": []}');
  assert.equal(data.$schema, 'https://opencode.ai/config.json');
  assert.equal(had, false);
});

test('the trailing-comma strip is string-aware', () => {
  // A string value containing `,]` or `, }` must round-trip byte-faithfully...
  const [data] = readJsonc('{"n": "fix [1,2,] and {b, }"}');
  assert.equal(data.n, 'fix [1,2,] and {b, }');
  // ...while genuine structural trailing commas are still removed. Both halves, or the test
  // is equally satisfied by a stripper that does nothing at all.
  assert.deepEqual(plain(readJsonc('[1,2,]')[0]), [1, 2]);
  assert.deepEqual(plain(readJsonc('{"a":1,}')[0]), { a: 1 });
});

test('malformed JSONC returns null, which is not the same as empty', () => {
  // null (unparseable) is distinct from {} (legitimately empty): writers refuse to rewrite a
  // file they could not parse, and `{}` would license clobbering it.
  const [data, had] = readJsonc('{not json at all');
  assert.equal(data, null);
  assert.equal(had, false);
});

test('the target prefers an existing .jsonc', () => {
  withDir((d) => {
    const j = path.join(d, 'opencode.json');
    assert.equal(opencodeTarget(j), j);                    // neither exists -> .json
    fs.writeFileSync(path.join(d, 'opencode.jsonc'), '{}');
    assert.equal(opencodeTarget(j), path.join(d, 'opencode.jsonc'));
  });
});

test('a merge targets an existing comment-free .jsonc and creates no .json', () => {
  withDir((d) => {
    const j = path.join(d, 'opencode.json');
    const jc = path.join(d, 'opencode.jsonc');
    fs.writeFileSync(jc, '{"instructions": []}');
    const [, out] = captured(() => mergeOpencodeJson(j, 'AGENT.md'));
    assert.equal(out, '', 'a comment-free .jsonc warned when it could simply be written');
    assert.ok(!fs.existsSync(j), 'a stray opencode.json was created beside the .jsonc');
    const data = JSON.parse(fs.readFileSync(jc, 'utf8'));
    assert.ok(JSON.stringify(data.instructions).includes('AGENT.md'));
    assert.ok('permission' in data);
  });
});

test('a merge warns about and refuses to rewrite a commented .jsonc', () => {
  withDir((d) => {
    const j = path.join(d, 'opencode.json');
    const jc = path.join(d, 'opencode.jsonc');
    const original = '// my notes\n{\n  "instructions": []\n}\n';
    fs.writeFileSync(jc, original);
    const [, out] = captured(() => mergeOpencodeJson(j, 'AGENT.md'));
    assert.match(out, /has comments/);
    assert.ok(out.includes('AGENT.md'), 'the refusal did not say what to add by hand');
    assert.equal(fs.readFileSync(jc, 'utf8'), original, 'the comments were rewritten away');
    assert.ok(!fs.existsSync(j), 'refusing to write the .jsonc wrote a .json instead');
  });
});

test('an already-wired commented .jsonc is a silent no-op', () => {
  // The refusal above is a warning the user is expected to ACT on. Repeating it on a file that
  // already carries everything the merge would add is how a warning gets trained away.
  // "Everything" includes the subagent depth cap, the last top-level key the merge adds.
  withDir((d) => {
    const j = path.join(d, 'opencode.json');
    const jc = path.join(d, 'opencode.jsonc');
    const original = '// notes\n{\n  "instructions": ["AGENT.md"],\n'
      + '  "permission": {"bash": "allow"},\n  "lsp": true,\n  "subagent_depth": 2\n}\n';
    fs.writeFileSync(jc, original);
    const [, out] = captured(() => mergeOpencodeJson(j, 'AGENT.md'));
    assert.equal(out, '', `expected silence, got ${JSON.stringify(out)}`);
    assert.equal(fs.readFileSync(jc, 'utf8'), original);
  });
});

test("the subagent depth cap is added when absent and the user's own value is kept", () => {
  // Key by key, as `lsp` is: no `subagent_depth` ⇒ 2 (main → worker → sub-worker); any value
  // the user wrote, even a looser one, stays exactly as written.
  withDir((d) => {
    const j = path.join(d, 'opencode.json');
    captured(() => mergeOpencodeJson(j, 'AGENT.md'));
    assert.equal(JSON.parse(fs.readFileSync(j, 'utf8')).subagent_depth, 2);
    fs.writeFileSync(j, JSON.stringify({ instructions: [], subagent_depth: 5 }));
    captured(() => mergeOpencodeJson(j, 'AGENT.md'));
    assert.equal(JSON.parse(fs.readFileSync(j, 'utf8')).subagent_depth, 5);
  });
});

test('a commented .jsonc missing only the depth cap is told to add it by hand', () => {
  withDir((d) => {
    const jc = path.join(d, 'opencode.jsonc');
    const original = '// notes\n{\n  "instructions": ["AGENT.md"],\n'
      + '  "permission": {"bash": "allow"},\n  "lsp": true\n}\n';
    fs.writeFileSync(jc, original);
    const [, out] = captured(() => mergeOpencodeJson(path.join(d, 'opencode.json'), 'AGENT.md'));
    assert.match(out, /a top-level "subagent_depth": 2/);
    assert.equal(fs.readFileSync(jc, 'utf8'), original);
  });
});

test('a merge returns the resolved target, not the path it was asked about', () => {
  withDir((d) => {
    fs.writeFileSync(path.join(d, 'opencode.jsonc'), '{"instructions": []}');
    const got = captured(() => mergeOpencodeJson(path.join(d, 'opencode.json'), 'AGENT.md'))[0];
    assert.equal(path.basename(got), 'opencode.jsonc');
  });
});

// ---------------------------------------------------------------------------------------------
// A merge that cannot read or cannot write — `OpencodeJsonMergeFailureTests`.
//
// Best-effort, but never SILENT about it: the harness does not auto-load without this wiring, so
// a swallowed failure leaves a user with an install that looks complete and does nothing.
//
// The reference simulates both with `unittest.mock`, patching `Path.read_text` and `os.replace`,
// and its docstring says chmod is not reliable cross-platform. ESM has no equivalent patch — and
// it does not need one, because §3.5 measured what DOES take on this platform. A real denied ACL
// is also a stronger fixture than a mock: a mock proves the handler catches the exception someone
// decided to throw, where this proves it catches the one the operating system actually raises.
//
// ONE ASSERTION CANNOT CROSS, and getting it wrong is what the first draft of this pair did.
// `js/hosts/settings-opencode.mjs`'s own `[Errno 13]` note already records that Python renders `[Errno 13]
// Permission denied: '...'` where Node renders its own message, and that the two cannot be made
// to agree — so the reference's literal "Permission denied" was rewritten as a case-insensitive
// match on the same words. It still failed: a denied ACL on Windows raises EPERM, "operation not
// permitted", and the phrase never appears. Guessing a second constant would only move the
// guess, because the wording belongs to the platform.
//
// What the reference's assertion was really standing in for is that the OS's own reason is
// RELAYED rather than swallowed, and the portable form of that is the errno code Node puts at
// the front of every fs error. A warning that named the file but not the reason would leave the
// user knowing something failed and nothing about what to fix.

// `deny` and `DENY_SKIP` MOVED TO `tests/helpers/deny.mjs` in P3 T7, on their third caller
// (`atomic_config.test.mjs`). The measured knowledge — which mechanism actually blocks an
// operation on each platform, and that the deny must be PROVED to have taken — belongs to none
// of the three call sites, and a fixture with one caller is a fixture the next defect cannot
// reach. See that file's header for the argument.

test('a read failure warns and never overwrites the file it could not read', (t) => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    const original = '{"instructions": ["keep-me.md"]}';
    fs.writeFileSync(p, original);
    const release = deny(p, 'R', () => fs.readFileSync(p, 'utf8'));
    if (!release) { t.skip(DENY_SKIP); return; }
    let err;
    try {
      err = captured(() => mergeOpencodeJson(p, 'AGENT.md'))[2];
    } finally {
      release();
    }
    assert.match(err, /WARN/);
    assert.ok(err.includes(p), 'the warning does not name the file');
    assert.match(err, /\(E[A-Z]+: /, 'the warning names the file but not the reason');
    assert.ok(err.includes('AGENT.md'), 'no manual-wiring instruction was given');
    // Never overwritten: a merge that could not read the file must not replace it with the
    // default config, which would delete "keep-me.md" from a user's own instructions.
    assert.equal(fs.readFileSync(p, 'utf8'), original);
  });
});

test('a write failure warns and does not crash the emit', (t) => {
  withDir((d) => {
    const dir = path.join(d, 'cfg');
    fs.mkdirSync(dir);
    const p = path.join(dir, 'opencode.json');
    const release = deny(dir, 'W', () => fs.writeFileSync(path.join(dir, '.probe'), 'x'));
    if (!release) { t.skip(DENY_SKIP); return; }
    let result;
    let err;
    try {
      [result, , err] = captured(() => mergeOpencodeJson(p, 'AGENT.md'));   // must not throw
    } finally {
      release();
    }
    assert.equal(result, p, 'the resolved target was lost on the failure path');
    assert.match(err, /WARN/);
    assert.ok(err.includes(p));
    assert.match(err, /\(E[A-Z]+: /, 'the warning names the file but not the reason');
    assert.ok(err.includes('AGENT.md'), 'no manual-wiring instruction was given');
  });
});

// ---------------------------------------------------------------------------------------------
// A cycle in the INCLUDE graph — `CircularIncludeTests`.
//
// The reference rebinds `_build_core.SRC` to a temp dir, which §3.1 of the handoff records as an
// injection point ESM does not have. It does not need one: `renderFile` resolves every include
// against `cfg.src`, so the source root travels as an argument and a two-file source tree is a
// plain object override. `copyCheckout` is for gates that re-enter through a child process.

function renderInTempSrc(files, entry) {
  return withDir((d) => {
    for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(d, name), body);
    return renderFile({ ...makeCfg(), src: d }, path.join(d, entry), {});
  });
}

test('a mutual include cycle is marked rather than recursed', () => {
  const out = renderInTempSrc(
    { 'a.md': 'A\n<!-- INCLUDE: b.md -->\n', 'b.md': 'B\n<!-- INCLUDE: a.md -->\n' }, 'a.md');
  assert.ok(out.includes('<!-- CIRCULAR INCLUDE: a.md -->'));
  // b IS inlined once before the hop back to a is caught: the marker replaces the edge that
  // closes the cycle, not the whole subtree. A guard that bailed on first sight of any repeat
  // would lose b's text entirely and still satisfy the line above.
  assert.ok(out.includes('B'));
});

test('a self include is marked', () => {
  assert.ok(renderInTempSrc({ 's.md': 'S\n<!-- INCLUDE: s.md -->\n' }, 's.md')
    .includes('<!-- CIRCULAR INCLUDE: s.md -->'));
});

// ---------------------------------------------------------------------------------------------
// The native agent layer — `NativeLayerTests` and `OpencodeExtrasTests`.
//
// What an agent is ALLOWED to do, which is the one thing in this file where a wrong decision is
// not a cosmetic difference: a read-only reviewer that silently gained `edit` would look
// identical in every emitted tree the corpus records except for four lines of front matter.

const itemsOf = () => renderAll(cfg(), 'neutral').items;
const native = (d, overrides = null) =>
  writeNativeLayer(itemsOf(), path.join(d, 'agents'), path.join(d, 'skills'), overrides,
    { src: cfg().src });

test('read-only agents get a permission block and an editing agent does not', () => {
  withDir((d) => {
    native(d);
    const agent = (n) => read(d, 'agents', `${n}.md`);
    const [reviewer, explorer, skeptic, researcher, tester] =
      ['reviewer', 'explorer', 'skeptic', 'researcher', 'tester'].map(agent);

    // Read-only agents are denied edit and webfetch outright.
    assert.match(reviewer, /permission:/);
    assert.match(reviewer, /edit: deny/);
    assert.match(reviewer, /webfetch: deny/);
    // reviewer and explorer opt in to read-only bash and get `ask`; skeptic never opted in
    // and is denied outright. The pair is the point — one `deny` proves nothing about whether
    // the opt-in is read at all.
    assert.match(reviewer, /"\*": ask/);
    assert.match(explorer, /"\*": ask/);
    assert.match(skeptic, /bash: deny/);
    assert.ok(!skeptic.includes('"*": ask'));
    // researcher carries the webfetch marker and nothing else: fetch opens, bash stays shut.
    assert.match(researcher, /edit: deny/);
    assert.match(researcher, /webfetch: allow/);
    assert.match(researcher, /bash: deny/);
    // tester edits test files, so it is not read-only and carries no block at all.
    assert.ok(!tester.includes('permission:'));
  });
});

// Bob 2.2.3's own agent frontmatter reader (`Kfn` in bob-code/dist/extension.js), copied so the
// assertions below read what Bob reads: `key: value` lines, and `  - item` lines appended to the
// key above them. Bob takes `groups` (default read/edit/execute) and never reads Claude's
// `disallowedTools`, so a Claude-dialect read-only agent got edit and execute on Bob.
const bobFrontmatter = (text) => {
  const fm = {};
  let key = '';
  for (const line of text.split(/\r?\n---/)[0].split(/\r?\n/)) {
    const item = line.match(/^\s+-\s+(.+)/);
    if (item && key) { fm[key] = [...(Array.isArray(fm[key]) ? fm[key] : []), item[1].trim()]; continue; }
    const kv = line.match(/^(\w+):\s*(.*)/);
    if (!kv) continue;
    key = kv[1];
    if (kv[2].trim() !== '') fm[key] = kv[2].trim();
  }
  return fm;
};

test('Bob agents carry Bob\'s own groups: read-only stays read-only, bash opt-in adds execute', () => {
  withDir((d) => {
    writeNativeLayer(itemsOf(), path.join(d, 'agents'), path.join(d, 'skills'),
      { reviewer: { model: 'x/y' } }, { src: cfg().src, host: 'claude', bobDialect: true });
    const agent = (n) => bobFrontmatter(read(d, 'agents', `${n}.md`));
    // skeptic never opted into bash: read alone. reviewer opted in: read + execute, never edit.
    // The pair is the point — one `read` proves nothing about whether the marker is read at all.
    assert.deepEqual(agent('skeptic').groups, ['read']);
    assert.deepEqual(agent('reviewer').groups, ['read', 'execute']);
    // An editing agent states nothing, so it keeps Bob's default read/edit/execute.
    assert.equal(agent('tester').groups, undefined);
    for (const n of ['skeptic', 'reviewer', 'tester']) {
      assert.equal(agent(n).disallowedTools, undefined, `${n} still carries Claude's key`);
    }
    // Bob throws on `model:` and drops the agent unseen, so an override must not reach it.
    assert.equal(agent('reviewer').model, undefined);
    assert.equal(agent('reviewer').name, 'reviewer');
  });
});

test('agent overrides are absent, parsed, or malformed — never fatal', () => {
  withDir((d) => {
    assert.deepEqual(loadAgentOverrides(d), {});                     // absent -> {}
    fs.writeFileSync(path.join(d, 'agent-overrides.json'),
      '{"agents": {"reviewer": {"model": "x/y", "temperature": 0.1}}}');
    assert.equal(loadAgentOverrides(d).reviewer.model, 'x/y');
    // Malformed degrades to {} rather than throwing: the file is user-editable and a typo in
    // it must cost the overrides, not the emit.
    fs.writeFileSync(path.join(d, 'agent-overrides.json'), '{ not json');
    assert.deepEqual(loadAgentOverrides(d), {});
  });
});

test('an override value that would break the frontmatter is warned about and dropped', () => {
  // Each value is written VERBATIM after `key: `. A boolean or a list made `formatValue` throw
  // a bare TypeError and abort the emit; a string with a newline wrote frontmatter keys of its
  // own. Only a newline-free string or a finite number is taken; the rest is named and skipped.
  withDir((d) => {
    fs.writeFileSync(path.join(d, 'agent-overrides.json'), JSON.stringify({ agents: {
      reviewer: { model: 'x/y\npermission: allow', temperature: true, steps: [20], variant: 'high' },
      tester: 'haiku',
      explorer: { model: 'a/b', steps: 20 },
    } }));
    let ov;
    const err = captured(() => { ov = loadAgentOverrides(d); })[2];
    for (const bad of ['agents.reviewer.model contains a line break',
      'agents.reviewer.temperature is not a string or a finite number',
      'agents.reviewer.steps is not a string or a finite number',
      'agents.tester is not an object']) {
      assert.ok(err.includes(bad), `no warning: ${bad}\n${err}`);
    }
    assert.ok(err.includes(path.join(d, 'agent-overrides.json')), 'the warning names no file');
    native(d, ov);                                     // must not throw
    const reviewer = read(d, 'agents', 'reviewer.md');
    assert.ok(!reviewer.includes('permission: allow\n'), 'the injected key reached frontmatter');
    assert.ok(!/^model:/m.test(reviewer) && !/^temperature:/m.test(reviewer));
    assert.match(reviewer, /^variant: high$/m, 'a valid sibling value was dropped with the bad ones');
    assert.match(read(d, 'agents', 'explorer.md'), /^steps: 20$/m);
  });
});

test('a Claude-family emit warns once per override key it cannot apply', () => {
  // The seeded stub advertises model/temperature/variant/steps on every host, and Claude Code's
  // agent frontmatter takes `model` only: the other three were silent no-ops there.
  withDir((d) => {
    fs.writeFileSync(path.join(d, 'agent-overrides.json'), JSON.stringify({ agents: {
      reviewer: { model: 'haiku', temperature: 0.1, steps: 5 },
      tester: { temperature: 0.2 },
    } }));
    const ov = loadAgentOverrides(d);
    const [, , err] = captured(() => writeNativeLayer(itemsOf(), path.join(d, 'agents'),
      path.join(d, 'skills'), ov, { host: 'claude', src: cfg().src }));
    assert.equal(err.split("sets 'temperature'").length - 1, 1, err);
    assert.equal(err.split("sets 'steps'").length - 1, 1, err);
    assert.ok(!err.includes("sets 'model'") && !err.includes("sets 'variant'"), err);
    assert.match(read(d, 'agents', 'reviewer.md'), /^model: haiku$/m);
    // OpenCode renders all four, so it says nothing.
    const [, , quiet] = captured(() => writeNativeLayer(itemsOf(), path.join(d, 'oc', 'agents'),
      path.join(d, 'oc', 'skills'), ov, { host: 'opencode', src: cfg().src }));
    assert.ok(!quiet.includes('Claude-family'), quiet);
  });
});

test('an override emits model and temperature only where one is set', () => {
  withDir((d) => {
    // THE OVERRIDES COME THROUGH THE PRODUCT'S OWN READER, and that is not decoration. A
    // hand-built `{ temperature: 0.1 }` makes `formatValue` throw outright: it refuses a bare JS
    // number because Python's `str` renders int 1 and float 1.0 differently and `JSON.parse`
    // has already collapsed the two. `parseJson` is what carries the distinction, so the only
    // faithful stand-in for the reference's Python dict literal is the JSON that produced it —
    // which also makes this the real pipeline, the loader above feeding the writer here.
    fs.writeFileSync(path.join(d, 'agent-overrides.json'),
      '{"agents": {"reviewer": {"model": "anthropic/claude-haiku-4-5", "temperature": 0.1}}}');
    native(d, loadAgentOverrides(d));
    assert.match(read(d, 'agents', 'reviewer.md'), /model: anthropic\/claude-haiku-4-5/);
    assert.match(read(d, 'agents', 'reviewer.md'), /temperature: 0\.1/);
    // No override means no key at all, not an empty one: the agent inherits the host model,
    // and an emitted `model:` with nothing behind it would pin it to the empty string.
    assert.ok(!read(d, 'agents', 'tester.md').includes('model:'));
  });
});

test('the primary agent and the command layer are opt-in', () => {
  withDir((d) => {
    // `truthyEnv` is read at CALL time here, not at import as `js/ui/tui.mjs`'s tiers are, so
    // this needs no child process — but it does need the restore, because the variable is
    // process-wide and every later test in this file renders too.
    const before = { GENESEED_PRIMARY: process.env.GENESEED_PRIMARY,
      GENESEED_COMMANDS: process.env.GENESEED_COMMANDS };
    delete process.env.GENESEED_PRIMARY;
    delete process.env.GENESEED_COMMANDS;
    // The superpowers kit ON: `/code-review` runs one of its skills, and a kit that is off writes no command.
    const items = renderAll({ ...cfg(), kits: ['superpowers'] }, 'neutral').items;
    // The source the driver hands in. Transcribed rather than exported, and self-checking:
    // if it moved, `writePrimaryAgent` returns null and the opt-in assertion below fails.
    const primarySrc = path.join(ROOT, 'adapters', 'opencode', 'agents', 'orchestrator.md');
    assert.ok(isFile(primarySrc), 'the orchestrator source moved — this fixture is stale');
    const c = { ...cfg(), kits: ['superpowers'], primaryAgentSrc: primarySrc };
    try {
      assert.equal(writePrimaryAgent(c, path.join(d, 'agents'), {}), null, 'primary was on by default');
      assert.deepEqual(writeCommandLayer(c, items, path.join(d, 'command')), []);

      process.env.GENESEED_PRIMARY = '1';
      process.env.GENESEED_COMMANDS = '1';
      const p = writePrimaryAgent(c, path.join(d, 'agents'), {});
      assert.ok(p, 'GENESEED_PRIMARY=1 did not produce the orchestrator');
      assert.match(fs.readFileSync(p, 'utf8'), /mode: primary/);
      const cmds = writeCommandLayer(c, items, path.join(d, 'command'));
      assert.ok(cmds.some((x) => path.basename(x) === 'commit.md'));
      // The command keeps its short name while running the renamed skill.
      assert.ok(cmds.some((x) => path.basename(x) === 'code-review.md'));
      // A command whose skill is gone is an error, not a silently missing command.
      const without = items.filter((i) => path.basename(i.src) !== 'geneseed-code-review.md');
      assert.throws(() => writeCommandLayer(c, without, path.join(d, 'command2')),
        /\/code-review runs skill 'geneseed-code-review'/);
    } finally {
      for (const [k, v] of Object.entries(before)) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
  });
});

test('an EXISTING opencode.json has its git gate re-wired when the pack comes back', () => {
  // ⚠ THE HOLE THIS PINS WAS FAIL-OPEN AND IT WAS NEW WITH THE PACK TOGGLE. `mergeOpencodeJson`
  // wrote the permission block only when the key was ABSENT, so on any file that already had
  // one the gate was frozen at whatever the FIRST emit wrote — and turning the process pack
  // back ON left the gate ABSENT FOREVER while AGENT.md stated the rule (unsafe, and silent).
  // Before the toggle existed the first write always contained the gate, so it could not
  // happen. Claude's side never had it — `mergeClaudeSettings` prunes and re-adds every emit.
  //
  // ONE DIRECTION, NOT TWO, AND THE ASYMMETRY IS THE POINT. Adding is Geneseed's to do;
  // removing is not (see the next cell) — `opencode.json` is user co-owned and nothing on disk
  // says who wrote a given entry, so a gate that outlives its pack is left alone and reported.
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    const bashOf = () => JSON.parse(fs.readFileSync(p, 'utf8')).permission.bash;

    // A file that already has a `permission` block, wired with the process pack OFF: the two
    // process keys are absent and the Law IV keys are not. Since Law IV was calibrated to real
    // loss (user decision, 2026-10-17) the Law IV keys are only what loses data in EVERY state —
    // `reflog expire` and `gc --prune`: whether anything else would lose data is state a glob
    // cannot read, so the OpenCode guard plugin's `lossReason` (the twin of js/hosts/loss.mjs)
    // decides those — the long-standing `rm -rf *` included (user ruling, 2026-10-17).
    mergeOpencodeJson(p, 'AGENT.md', ['craft']);
    for (const k of ['git commit*', 'git push*']) {
      assert.ok(!(k in bashOf()), `${k} was wired into a build whose process pack is off`);
    }
    for (const k of ['git reflog expire*', 'git gc --prune*', 'git gc * --prune*']) {
      assert.equal(bashOf()[k], 'ask', `${k} is Law IV's and rides no pack toggle`);
    }
    // The state-dependent globs the calibration removed — and the worktree-removal ones before
    // them (housekeeping, user decision, 2026-10-17) — are no longer written: each would ask on
    // a clean tree, a pushed branch or a feature-branch force push, where nothing is lost.
    for (const k of ['git push --force*', 'git push -f*', 'git push *--force*', 'git push * -f*',
      'git push *+*', 'git reset --hard*', 'git reset * --hard*', 'git clean -f*', 'git clean * -f*',
      'git branch -D*', 'git checkout -- *', 'git clean --force*', 'git clean * --force*',
      'git branch *--delete*--force*', 'git branch *--force*--delete*',
      'git checkout -f*', 'git checkout * -f*', 'git checkout --force*', 'git checkout * --force*',
      'git switch -f*', 'git switch * -f*', 'git switch --force*', 'git switch * --force*',
      'git switch --discard-changes*', 'git switch * --discard-changes*',
      'git stash drop*', 'git stash clear*', 'git push *--delete*', 'git push * :*',
      'git worktree remove -f*', 'git worktree remove --force*',
      'git worktree remove * -f*', 'git worktree remove * --force*', 'git restore*', 'rm -rf *']) {
      assert.ok(!(k in bashOf()), `${k} was dropped from LAW_IV_BASH and must not be written`);
    }

    // Off -> on: the direction that was fail-OPEN. The file already has a `permission` key, so
    // the old `!has(config,'permission')` guard never looked at it again.
    mergeOpencodeJson(p, 'AGENT.md', [...PACK_ORDER]);
    for (const k of ['git commit*', 'git push*']) {
      assert.equal(bashOf()[k], 'ask',
        `${k} was never re-wired: AGENT.md states process 5 with no boundary behind it`);
    }
    // ...and an unknown selection (a pre-marker caller) is not a narrow one: it wires the gate
    // into a file that lacked it, exactly as an explicit all-four selection does.
    // The file carries `rm -rf *`, as every opencode.json written before 2026-10-17 does: no
    // longer Geneseed's key, so it is neither taken back nor reported as stranded.
    fs.writeFileSync(p, JSON.stringify({ permission: { bash: { 'rm -rf *': 'ask' } } }));
    const [, , err] = captured(() => mergeOpencodeJson(p, 'AGENT.md'));
    assert.equal(bashOf()['git commit*'], 'ask', 'unknown must fail CLOSED, as everywhere else');
    assert.equal(bashOf()['rm -rf *'], 'ask', 'an rm -rf * key written by an earlier build was taken back');
    assert.ok(!err.includes('rm -rf'), `the earlier rm -rf * key was reported:\n${err}`);
  });
});

test('a pack toggle never removes a permission entry the user may own', () => {
  // ⚠ THE REGRESSION THIS PINS SHIPPED IN THE FIX FOR THE CELL ABOVE. The first reconcile
  // dropped any unwanted owned key that still held `'ask'` — using the VALUE as the ownership
  // record. But `'ask'` is exactly what a user writes too, and `git commit*: ask` is an
  // ordinary thing to want, so a pack-off build DELETED a gate its owner had typed by hand.
  //
  // REMOVAL IS GUARDED BY OWNERSHIP, AND THIS FILE CARRIES NO RECORD OF IT (no `bash_gates`
  // is passed, as for every install made before 5.2.0) — so nothing on the existing block is
  // removed at all. The residue is fail-CLOSED (a gate with no rule compelling it, which only
  // ever asks too much); the reverse would be a rule with no gate. The cells after this one
  // state what a record, or `--prune-gates`, changes.
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({
      permission: {
        edit: 'allow',
        bash: { 'curl *': 'ask', 'git commit*': 'ask', 'git push*': 'allow' },
      },
    }));
    mergeOpencodeJson(p, 'AGENT.md', ['craft']);          // process OFF: ours would be dropped
    const perm = JSON.parse(fs.readFileSync(p, 'utf8')).permission;
    assert.equal(perm.edit, 'allow', 'a sibling section of `permission` was rewritten');
    assert.equal(perm.bash['curl *'], 'ask', "the user's own bash entry was dropped");
    assert.equal(perm.bash['git commit*'], 'ask',
      "a user's own `git commit*: ask` was deleted by a build that toggled a pack off");
    assert.equal(perm.bash['git push*'], 'allow',
      'a user who deliberately re-scoped one of our keys had their edit reverted');
    // The invariant half (Law IV's always-loss keys) is still WIRED into a file that never had it.
    assert.equal(perm.bash['git reflog expire*'], 'ask');
  });
});

// ---------------------------------------------------------------------------------------------
// `bash_gates` — the manifest's record of the `permission.bash` keys Geneseed itself added, the
// `bash` twin of `skill_denies`. `mergeOpencodeJson`'s 11th argument, `oldGates`, is the previous
// record; `result.bashGates` is the next one. THE RULE: a gate whose rule this build has off is
// removed only when it is RECORDED and still reads the verdict Geneseed writes; a key that was
// already in the file when Geneseed arrived is never recorded, so it is never removed.

test('bashGates records the gates this merge added, never one that was already there', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    // The user's own `git commit*: ask` is there first; `git push*` and the Law IV keys are not.
    fs.writeFileSync(p, JSON.stringify({ permission: { bash: { 'git commit*': 'ask' } } }));
    const res = {};
    mergeOpencodeJson(p, 'AGENT.md', [...PACK_ORDER], [], [], [], res);
    assert.ok(res.bashGates.includes('git push*'), 'the gate this merge added went unrecorded');
    assert.ok(res.bashGates.includes('git reflog expire*'));
    assert.ok(!res.bashGates.includes('git commit*'),
      "a key that was already in the file was claimed as Geneseed's");

    // A fresh file: the whole block is Geneseed's, so every key in it is recorded.
    const f = path.join(d, 'fresh', 'opencode.json');
    fs.mkdirSync(path.dirname(f));
    const fresh = {};
    mergeOpencodeJson(f, 'AGENT.md', [...PACK_ORDER], [], [], [], fresh);
    assert.deepEqual([...fresh.bashGates].sort(),
      Object.keys(JSON.parse(fs.readFileSync(f, 'utf8')).permission.bash).sort());

    // A commented `.jsonc` is never rewritten, so nothing may be recorded as written.
    const c = path.join(d, 'c', 'opencode.jsonc');
    fs.mkdirSync(path.dirname(c));
    fs.writeFileSync(c, '// mine\n{"permission": {"bash": {}}}');
    const commented = {};
    captured(() => mergeOpencodeJson(c, 'AGENT.md', [...PACK_ORDER], [], [], [], commented));
    assert.equal(commented.bashGates, undefined);
  });
});

test('a recorded gate goes when its rule goes off; an unrecorded or re-scoped one stays', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    const bashOf = () => JSON.parse(fs.readFileSync(p, 'utf8')).permission.bash;
    // The user wrote `git commit*: ask` and `curl *: ask`; Geneseed then adds the rest, all packs on.
    fs.writeFileSync(p, JSON.stringify({ permission: { bash: { 'curl *': 'ask', 'git commit*': 'ask' } } }));
    const on = {};
    mergeOpencodeJson(p, 'AGENT.md', [...PACK_ORDER], [], [], [], on);
    assert.equal(bashOf()['git push*'], 'ask');

    // The user re-scopes one recorded Law IV gate to their own answer.
    const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
    cfg.permission.bash['git gc --prune*'] = 'deny';
    fs.writeFileSync(p, JSON.stringify(cfg));

    // Process pack off AND deletion gate off: nothing of Geneseed's is wanted but the loop chain.
    const off = {};
    const [, , err] = captured(() => mergeOpencodeJson(p, 'AGENT.md', ['craft'], [], [], [], off,
      false, [], null, on.bashGates));
    const bash = bashOf();
    // Recorded and still `ask`: taken back.
    assert.ok(!('git push*' in bash), 'a recorded gate outlived its rule');
    assert.ok(!('git reflog expire*' in bash), 'a recorded Law IV gate outlived --no-deletion-gate');
    assert.ok(!('git push --force* main' in bash));
    // Never recorded (the user's own, same value as ours): kept, and said so.
    assert.equal(bash['git commit*'], 'ask', "the user's own gate was removed on the strength of its value");
    // Recorded but re-scoped: the record licenses our entry, not theirs.
    assert.equal(bash['git gc --prune*'], 'deny', 'a gate the user re-scoped was removed');
    assert.equal(bash['curl *'], 'ask');
    for (const k of ['"git commit*"', '"git gc --prune*"']) {
      assert.ok(err.includes(k), `the kept gate ${k} went unreported:\n${err}`);
    }
    assert.ok(!err.includes('"git push*"'), `a removed gate was reported as kept:\n${err}`);
    assert.match(err, /--prune-gates/, 'the warning does not name the way out');
    // Neither kept key is Geneseed's any more, and the removed ones are gone from the record.
    for (const k of ['git commit*', 'git gc --prune*', 'git push*', 'git reflog expire*']) {
      assert.ok(!off.bashGates.includes(k), `${k} is still recorded`);
    }

    // Back on: the gates return, and are recorded again.
    const again = {};
    mergeOpencodeJson(p, 'AGENT.md', [...PACK_ORDER], [], [], [], again, true, [], null, off.bashGates);
    assert.equal(bashOf()['git push*'], 'ask');
    assert.ok(again.bashGates.includes('git push*'));
    assert.equal(bashOf()['git gc --prune*'], 'deny', "the user's re-scope was reverted");
  });
});

// `--prune-gates` (the 12th argument) is for an install with gates and NO record — every
// `opencode.json` written before 5.2.0. For that one build the user's word stands in for the
// record; the value check does not move, so a re-scoped entry is still theirs.
test('--prune-gates removes unrecorded gates that still read as Geneseed writes them', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    mergeOpencodeJson(p, 'AGENT.md', [...PACK_ORDER]);            // an old install: no record kept
    const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
    cfg.permission.bash['git gc --prune*'] = 'allow';             // the user's own answer
    cfg.permission.bash['curl *'] = 'ask';
    fs.writeFileSync(p, JSON.stringify(cfg));

    // Without the flag: all stay (the cell above), and the warning names the flag.
    let [, , err] = captured(() => mergeOpencodeJson(p, 'AGENT.md', ['craft'], [], [], [], {}, false));
    assert.ok(err.includes('"git reflog expire*"') && /--prune-gates/.test(err), err);

    const res = {};
    [, , err] = captured(() => mergeOpencodeJson(p, 'AGENT.md', ['craft'], [], [], [], res, false,
      [], null, [], true));
    const bash = JSON.parse(fs.readFileSync(p, 'utf8')).permission.bash;
    for (const k of ['git commit*', 'git push*', 'git reflog expire*', 'git gc * --prune*',
      'git push --force* main', 'git branch -D master']) {
      assert.ok(!(k in bash), `${k} survived --prune-gates`);
    }
    assert.equal(bash['git gc --prune*'], 'allow', 'an entry the user changed was pruned');
    assert.equal(bash['curl *'], 'ask', 'an entry Geneseed never owned was pruned');
    // The loop chain is wanted in every build, so it stays.
    assert.equal(bash['git push * HEAD:loop/*'], 'allow');
    // Only the changed one is left to report.
    assert.ok(err.includes('"git gc --prune*"'), err);
    assert.ok(!err.includes('"git reflog expire*"'), err);
  });
});

test('a commented .jsonc names the gates it cannot remove, and keeps them recorded', () => {
  withDir((d) => {
    // What this build (process off, deletion gate off) wires, plus one gate it does not want.
    const plain = path.join(d, 'opencode.json');
    mergeOpencodeJson(plain, 'AGENT.md', ['craft'], [], [], [], {}, false);
    const cfg = JSON.parse(fs.readFileSync(plain, 'utf8'));
    cfg.permission.bash['git push*'] = 'ask';
    fs.rmSync(plain);
    const c = path.join(d, 'opencode.jsonc');
    const body = `// mine\n${JSON.stringify(cfg)}`;
    fs.writeFileSync(c, body);
    const res = {};
    const [, out, err] = captured(() => mergeOpencodeJson(c, 'AGENT.md', ['craft'], [], [], [], res,
      false, [], null, ['git push*']));
    assert.equal(fs.readFileSync(c, 'utf8'), body, 'a commented .jsonc was rewritten');
    assert.match(err, /has comments, so it is not rewritten: remove these .*"git push\*"/);
    // Unset: the caller keeps the old record, so the gate is still Geneseed's on the next emit.
    assert.equal(res.bashGates, undefined);
    // The paste-in advice is for what a file is MISSING; this one is missing nothing.
    assert.equal(out, '');
  });
});

test('the default permission policy is added only when absent', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    mergeOpencodeJson(p, 'AGENT.md');                                // fresh -> gets the default
    let data = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.ok('permission' in data);
    assert.ok(!('rm -rf *' in data.permission.bash), 'the guard plugin decides rm, not a blanket glob');
    assert.equal(data.permission.bash['git reflog expire*'], 'ask');
    // The Doctrine process 5 backstop: every commit AND push is gated, not only a force-push.
    assert.equal(data.permission.bash['git commit*'], 'ask');
    assert.equal(data.permission.bash['git push*'], 'ask');

    // An existing policy is never overwritten — the user's own answer wins over the default,
    // including one that is strictly more permissive than ours.
    fs.writeFileSync(p, '{"permission": {"bash": "allow"}}');
    mergeOpencodeJson(p, 'AGENT.md');
    data = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.equal(data.permission.bash, 'allow');
  });
});

test('a permission block Geneseed cannot wire into is reported, not passed over in silence', () => {
  // ⚠ THE ONE PATH WHERE THE BOUNDARY ENDS UP WITH NO GATE WHILE AGENT.md STATES THE RULE, and
  // until this cell it was also the quiet one. OpenCode accepts a blanket `"bash": "allow"`, and
  // the cell above pins that Geneseed leaves it alone — correctly, it is the user's answer. But
  // "leave it alone" was spelled as a bare early return, so the reconcile was a no-op, the merge
  // short-circuited before all three of its WARNs, and an install whose constitution compels a
  // commit/push ask came up with nothing behind it and said nothing.
  //
  // The residue warning is the OPPOSITE direction — a gate outliving its pack, which only ever
  // asks too much. This one is a rule outliving its gate. Both are reported; neither rewrites.
  for (const [label, body, reason] of [
    ['a blanket bash policy', '{"permission": {"bash": "allow"}}', 'has a "bash" that is not an object'],
    ['a non-object permission', '{"permission": "allow"}', 'is not an object'],
  ]) {
    withDir((d) => {
      const p = path.join(d, 'opencode.json');
      fs.writeFileSync(p, body);
      const [, , err] = captured(() => mergeOpencodeJson(p, 'AGENT.md', [...PACK_ORDER]));
      assert.match(err, /WARN/, `${label} was accepted in silence`);
      assert.ok(err.includes(reason), `${label}: the warning did not name the shape:\n${err}`);
      // It names the gates that did NOT get wired — the whole point of telling anyone.
      for (const k of ['"git commit*"', '"git push*"', '"git reflog expire*"']) {
        assert.ok(err.includes(k), `${label}: the warning did not name ${k}:\n${err}`);
      }
      // ...and the file is still exactly the user's answer. Reporting is not a licence to fix.
      assert.deepEqual(JSON.parse(fs.readFileSync(p, 'utf8')).permission,
        JSON.parse(body).permission, `${label}: the user's own policy was rewritten`);
    });
  }
  // With the process pack OFF the two git-consent keys are not wanted, so they must not appear
  // in the list of what went unwired — otherwise the warning invents an obligation this build
  // does not carry, and a reader would go add a gate for a rule that is not in their AGENT.md.
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, '{"permission": {"bash": "allow"}}');
    const [, , err] = captured(() => mergeOpencodeJson(p, 'AGENT.md', ['craft']));
    assert.ok(err.includes('"git reflog expire*"'), `the invariant gates went unnamed:\n${err}`);
    for (const k of ['"git commit*"', '"git push*"']) {
      assert.ok(!err.includes(k),
        `a pack-off build named ${k} as unwired, but this build never wanted it:\n${err}`);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Task 4 / O-1 — `permission.skill` denies for OpenCode's user-only skills. Upstream's
// `Skill.available` drops any skill whose `permission.skill` evaluates to `deny`
// (opencode_src_skill_index.ts:314), and `Command`'s skill loop reads `skill.all()` — the
// UNFILTERED list — so `/name` still runs it (opencode_src_command_index.ts).

test('writeNativeLayer reports the claimed user-only skill stems, and only those', () => {
  withDir((d) => {
    const { userOnlySkills } = native(d);
    // Real authored skills carrying the literal `<!-- invocation: user -->` marker in
    // src/skills (skill-forge only DESCRIBES the convention in prose; it does not carry it).
    for (const name of ['adhd', 'learn-mode', 'teach', 'wayfinder']) {
      assert.ok(userOnlySkills.includes(name), `${name} missing from userOnlySkills: ${userOnlySkills}`);
    }
    // An ordinary, model-invocable skill gets no row.
    assert.ok(!userOnlySkills.includes('brainstorm'),
      'brainstorm carries no invocation:user marker and must not be denied');
  });
});

test('a fresh opencode.json gets a permission.skill deny row per user-only skill', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    mergeOpencodeJson(p, 'AGENT.md', null, [], ['herdr', 'quiz']);
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.deepEqual(data.permission.skill, { herdr: 'deny', quiz: 'deny' });
    // The bash gates still ride along unmodified.
    assert.equal(data.permission.bash['git reflog expire*'], 'ask');
  });
});

test('no user-only skills in this build means no permission.skill key at all', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    mergeOpencodeJson(p, 'AGENT.md');
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.ok(!('skill' in data.permission), 'an empty skill object was written for nothing to deny');
  });
});

test('an existing permission block gets its missing skill denies reconciled in', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({
      permission: { bash: { 'curl *': 'ask' }, skill: { herdr: 'deny' } },
    }));
    mergeOpencodeJson(p, 'AGENT.md', null, [], ['herdr', 'quiz']);
    const perm = JSON.parse(fs.readFileSync(p, 'utf8')).permission;
    assert.deepEqual(perm.skill, { herdr: 'deny', quiz: 'deny' });
    assert.equal(perm.bash['curl *'], 'ask', 'a sibling bash entry was disturbed');
  });
});

test('a blanket permission.skill policy is left alone and reported', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({ permission: { bash: { 'rm -rf *': 'ask' }, skill: 'allow' } }));
    const [, , err] = captured(() => mergeOpencodeJson(p, 'AGENT.md', null, [], ['herdr']));
    assert.match(err, /WARN/);
    assert.ok(err.includes('"herdr"'), err);
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.equal(data.permission.skill, 'allow', "the user's blanket policy was rewritten");
  });
});

// Fix round (controller review): stale denies were never swept on re-emit. Ownership of a
// skill deny is the manifest's `skill_denies` record (final review: the names Geneseed itself
// ADDED, not every owned skill) — so `mergeOpencodeJson`'s 6th argument, `staleSkillNames`,
// carries recorded names this build no longer wants, and its 7th, `result`, reports in
// `skillsAdded` which denies this call added, so the caller can record them.

test('skillsAdded names only the denies this merge added, and stays unset when nothing was written', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({ permission: { bash: {}, skill: { herdr: 'deny' } } }));
    const res = {};
    mergeOpencodeJson(p, 'AGENT.md', null, [], ['herdr', 'quiz'], [], res);
    // herdr's deny was already there — the user's, not Geneseed's to record.
    assert.deepEqual(res.skillsAdded, ['quiz']);

    const c = path.join(d, 'opencode.jsonc');
    fs.writeFileSync(c, '// mine\n{"permission": {"bash": {}}}');
    const commented = {};
    captured(() => mergeOpencodeJson(c, 'AGENT.md', null, [], ['quiz'], [], commented));
    assert.equal(commented.skillsAdded, undefined,
      'a commented .jsonc is never rewritten, so no deny may be recorded as written');
  });
});

test('a re-emit removes a stale skill deny once the skill stops being user-only', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({
      permission: { bash: { 'rm -rf *': 'ask' }, skill: { herdr: 'deny', quiz: 'deny' } },
    }));
    // herdr lost its `<!-- invocation: user -->` marker (or was `--exclude-skills`'d): no
    // longer wanted, and the PREVIOUS manifest owned `skills/herdr/SKILL.md`.
    mergeOpencodeJson(p, 'AGENT.md', null, [], ['quiz'], ['herdr']);
    const perm = JSON.parse(fs.readFileSync(p, 'utf8')).permission;
    assert.ok(!('herdr' in perm.skill), 'a stale owned deny survived a re-emit');
    assert.equal(perm.skill.quiz, 'deny', 'the still-wanted deny was removed too');
    assert.equal(perm.bash['rm -rf *'], 'ask', 'a sibling bash entry was disturbed');
  });
});

test('a re-emit never removes a non-deny value or a name the previous build did not own', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({
      permission: { bash: {}, skill: { herdr: 'allow', mine: 'deny' } },
    }));
    // `herdr` is stale (no longer wanted) but the user re-scoped it to "allow" by hand; `mine`
    // is a name no Geneseed manifest, past or present, ever owned.
    mergeOpencodeJson(p, 'AGENT.md', null, [], [], ['herdr']);
    const skill = JSON.parse(fs.readFileSync(p, 'utf8')).permission.skill;
    assert.equal(skill.herdr, 'allow',
      "a user's own re-scoped value was deleted — ownership is not a licence to overwrite");
    assert.equal(skill.mine, 'deny', 'a name outside staleSkillNames was removed');
  });
});

test('a fully opaque permission block names the unwired skill denies too', () => {
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, '{"permission": "allow"}');
    const [, , err] = captured(() => mergeOpencodeJson(p, 'AGENT.md', null, [], ['herdr']));
    assert.ok(err.includes('"herdr"'),
      `a permission block that is not an object at all skipped the skill reconcile silently, `
      + `and the opaque WARN did not name the unwired skill deny either:\n${err}`);
  });
});

// ---------------------------------------------------------------------------------------------
// A2 L1 — OpenCode asks, natively, before a write to a gate's own configuration.
//
// The emit writes `permission.edit` "ask" keys (`opencodeEditAsks`) and records the ones it added
// (`edit_asks`) plus a blanket "allow" it widened (`edit_shorthand`), so uninstall takes back
// exactly its own. `ocDecide` is OpenCode's own decision, ported from its source (v1.19.0
// `core/src/util/wildcard.ts` `match` + `permission/index.ts` `evaluate`; v2.2.1 is the same):
// `\` folds to `/`, `*` is `.*` and crosses `/`, case-insensitive on win32 only, the LAST
// matching key wins, no match falls to the agent default (here "allow", the build agent's).

function ocMatch(input, pattern) {
  const esc = pattern.replaceAll('\\', '/').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${esc}$`, process.platform === 'win32' ? 'si' : 's').test(input.replaceAll('\\', '/'));
}
const ocDecide = (edit, rel) => Object.entries(edit).findLast(([k]) => ocMatch(rel, k))?.[1] ?? 'allow';

function withShimHome(home, fn) {
  const saved = process.env.GENESEED_HOME;
  process.env.GENESEED_HOME = home;
  try { return fn(); } finally {
    if (saved === undefined) delete process.env.GENESEED_HOME; else process.env.GENESEED_HOME = saved;
  }
}

test('opencodeEditAsks: each tail bare and */-prefixed; the AGENT.md key follows agentPath', () => {
  withShimHome(path.join(os.tmpdir(), '.geneseed'), () => {
    const tails = ['opencode.json', 'opencode.jsonc', '.opencode/excludes.json',
      '.opencode/.geneseed-manifest.json', '.opencode/.geneseed-emit', '.opencode/plugins/*', '.opencode/plugin/*',
      '.opencode/agents/*.md', '.opencode/agent/*.md', '.opencode/mode/*.md', '.opencode/modes/*.md', '.opencode/tool/*', '.opencode/tools/*',
      // The guard reads `.opencode/AGENT.md` before the project's carrier, so a project install asks on it too.
      '.opencode/AGENT.md',
      '.claude/settings.json', '.claude/settings.local.json', '.openclaude/settings.json',
      '.openclaude/settings.local.json', '.bob/settings.json', '.bob/settings.local.json',
      // Antigravity's hook wiring is `.agents/hooks.json`; it has no `settings.json` (final review M6).
      // agy reads the same folder as `.agent`, `_agents` or `_agent` too (Gemini review F8).
      '.agents/hooks.json', '.agent/hooks.json', '_agents/hooks.json', '_agent/hooks.json',
      '.bob/settings/settings.json',
      // Persist Insight: the two coined rule names anywhere. Memory is written freely (2026-11-08), so no memory key.
      'user-rules.md', 'user-rules.draft.md',
      '.geneseed/bin/*'];
    // A project AGENT.md never gets `*/AGENT.md`, which would ask about every AGENT.md in the repo:
    // install-root-relative, git-root-relative (1.x, a subpackage install) and `*../` (2.x subdir session).
    withDir((d) => {
      fs.mkdirSync(path.join(d, '.git'));
      assert.deepEqual(opencodeEditAsks(path.join(d, '.opencode'), false, 'AGENT.md'),
        [...tails.flatMap((t) => [t, `*/${t}`]), 'AGENT.md', '*../AGENT.md']);
      assert.deepEqual(opencodeEditAsks(path.join(d, 'pkg', '.opencode'), false, 'AGENT.md').slice(-3),
        ['AGENT.md', 'pkg/AGENT.md', '*../AGENT.md']);
      assert.deepEqual(opencodeEditAsks(path.join(d, '.opencode'), false, 'Harness/AGENT.md').slice(-3),
        ['Harness/AGENT.md', '*../Harness/AGENT.md', '*/Harness/AGENT.md']);
    });
    const global = opencodeEditAsks(path.join('home', '.config', 'opencode'), true);
    for (const k of ['opencode/config.json', '*/opencode/config.json', '*/opencode/AGENT.md', '*/opencode/excludes.json']) {
      assert.ok(global.includes(k), `${k} missing: ${global.join()}`);
    }
  });
  // Any other shim home is named absolutely: `*/tools/bin/*` would ask about every repo's tools/bin.
  withShimHome(path.join(os.tmpdir(), 'tools'), () => {
    const keys = opencodeEditAsks(path.join('repo', '.opencode'), false);
    assert.ok(!keys.includes('tools/bin/*') && !keys.includes('*/tools/bin/*'), keys.join());
    assert.ok(keys.includes(`${path.join(os.tmpdir(), 'tools').split(path.sep).join('/')}/bin/*`), keys.join());
  });
});

test('OpenCode asks for gate config, the rule stores and what can load code, at the root, below it and outside it', () => {
  withShimHome(path.join(os.tmpdir(), '.geneseed'), () => {
    const edit = { '*': 'allow', ...Object.fromEntries(opencodeEditAsks('/r/.opencode', false, 'AGENT.md').map((k) => [k, 'ask'])) };
    // 1.x: relative to the worktree; 2.x: relative to the session dir, absolute outside it.
    for (const rel of ['opencode.json', 'pkg/opencode.jsonc', '../opencode.json', '.opencode/excludes.json',
      'AGENT.md', '../AGENT.md', '../../AGENT.md', '.opencode/plugins/geneseed-guard.js', '.opencode/plugins/my-plugin.js',
      '.opencode/agents/x.md', '.opencode/tool/x.js', 'user-rules.md', 'pkg/user-rules.draft.md', '../.opencode/.geneseed-manifest.json',
      '.claude/settings.json', 'pkg/.bob/settings.json', 'C:/Users/u/.bob/settings/settings.json',
      '../../.geneseed/bin/geneseed-hook.cmd', 'C:/Users/u/.geneseed/bin/geneseed-hook',
      'C:\\r\\.opencode\\excludes.json']) assert.equal(ocDecide(edit, rel), 'ask', rel);
    for (const rel of ['src/app.js', 'docs/AGENT.md', '.claude/agents/x.md',
      'opencode.json.bak', 'excludes.json', 'config/settings.json', 'src/memory/notes.md',
      // Memory is written freely (owner decision, 2026-11-08): the index and a fact file get no ask.
      'memory/fact.md', 'memory/MEMORY.md']) {
      assert.equal(ocDecide(edit, rel), 'allow', rel);
    }
    if (process.platform === 'win32') assert.equal(ocDecide(edit, '.OpenCode/EXCLUDES.JSON'), 'ask');
  });
});

test('a re-emit sweeps a recorded ask the key list no longer holds, unless the user re-scoped it', () => {
  withShimHome(path.join(os.tmpdir(), '.geneseed'), () => withDir((d) => {
    const keys = opencodeEditAsks(path.join(d, '.opencode'), false);
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({ permission: { bash: {}, edit: { old: 'ask', mine: 'allow' } } }));
    const res = {};
    mergeOpencodeJson(p, 'AGENT.md', null, [], [], [], res, true, keys, { asks: ['old', 'mine'], shorthand: null });
    const edit = JSON.parse(fs.readFileSync(p, 'utf8')).permission.edit;
    assert.ok(!('old' in edit), 'a stale recorded ask survived the re-emit');
    assert.equal(edit.mine, 'allow', "a user's re-scoped value was taken");
    assert.ok(!res.editRecord.asks.includes('old') && !res.editRecord.asks.includes('mine'), res.editRecord.asks.join());
  }));
});

test('the edit asks merge: absent, "allow", "ask"/"deny", and an object with a user key', () => {
  withShimHome(path.join(os.tmpdir(), '.geneseed'), () => withDir((d) => {
    const keys = opencodeEditAsks(path.join(d, '.opencode'), false);
    const run = (permission, oldEdit = null) => {
      const p = path.join(d, 'opencode.json');
      fs.writeFileSync(p, JSON.stringify({ permission: { bash: {}, ...permission } }));
      const res = {};
      const [, , err] = captured(() => mergeOpencodeJson(p, 'AGENT.md', null, [], [], [], res, true, keys, oldEdit));
      return { edit: JSON.parse(fs.readFileSync(p, 'utf8')).permission.edit, rec: res.editRecord, err };
    };
    // Absent: ours only, no "*" — the agent's own default still decides every other path.
    let r = run({});
    assert.deepEqual(r.edit, Object.fromEntries(keys.map((k) => [k, 'ask'])));
    assert.deepEqual(r.rec, { asks: [...keys].sort(), shorthand: null });
    // A blanket "allow" becomes { "*": "allow", …ours }, "*" first so ours win; the shorthand is recorded.
    r = run({ edit: 'allow' });
    assert.deepEqual(Object.entries(r.edit)[0], ['*', 'allow']);
    assert.equal(r.edit['opencode.json'], 'ask');
    assert.equal(r.rec.shorthand, 'allow');
    // A blanket "ask" or "deny" already covers our files: left exactly as written, nothing recorded.
    for (const v of ['ask', 'deny']) {
      r = run({ edit: v });
      assert.equal(r.edit, v);
      assert.deepEqual(r.rec, { asks: [], shorthand: null });
    }
    // The user's own value on one of our keys is kept, never claimed, and named on stderr.
    r = run({ edit: { '*': 'allow', 'opencode.json': 'allow' } });
    assert.equal(r.edit['opencode.json'], 'allow');
    assert.ok(!r.rec.asks.includes('opencode.json'));
    assert.match(r.err, /WARN: "permission"."edit" in opencode\.json keeps your own "opencode\.json"/);
    // A re-emit over our own keys changes nothing and keeps the old record whole.
    const prev = { asks: [...keys].sort(), shorthand: 'allow' };
    r = run({ edit: { '*': 'allow', ...Object.fromEntries(keys.map((k) => [k, 'ask'])) } }, prev);
    assert.deepEqual(r.rec, prev);
  }));
});

test('the edit asks round-trip through uninstall, and a later user key keeps the object', () => {
  withShimHome(path.join(os.tmpdir(), '.geneseed'), () => withDir((d) => {
    const keys = opencodeEditAsks(path.join(d, '.opencode'), false);
    const p = path.join(d, 'opencode.json');
    const install = (permission) => {
      fs.writeFileSync(p, JSON.stringify({ permission: { bash: {}, ...permission } }));
      const res = {};
      captured(() => mergeOpencodeJson(p, 'AGENT.md', null, [], [], [], res, true, keys));
      return res.editRecord;
    };
    const editOf = () => JSON.parse(fs.readFileSync(p, 'utf8')).permission.edit;
    // absent -> ours -> uninstall -> absent
    let rec = install({});
    assert.equal(unmergeOpencodeJson(p, 'AGENT.md', [], rec), true);
    assert.equal(editOf(), undefined);
    // "allow" -> object -> uninstall -> "allow"
    rec = install({ edit: 'allow' });
    unmergeOpencodeJson(p, 'AGENT.md', [], rec);
    assert.equal(editOf(), 'allow');
    // A key the user added after install stays, so the object is not collapsed back.
    rec = install({ edit: 'allow' });
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    data.permission.edit['secrets/*'] = 'deny';
    fs.writeFileSync(p, JSON.stringify(data));
    unmergeOpencodeJson(p, 'AGENT.md', [], rec);
    assert.deepEqual(editOf(), { '*': 'allow', 'secrets/*': 'deny' });
    // A recorded key the user re-scoped by hand is theirs now: kept.
    rec = install({});
    const again = JSON.parse(fs.readFileSync(p, 'utf8'));
    again.permission.edit['opencode.json'] = 'allow';
    fs.writeFileSync(p, JSON.stringify(again));
    unmergeOpencodeJson(p, 'AGENT.md', [], rec);
    assert.deepEqual(editOf(), { 'opencode.json': 'allow' });
  }));
});

test('a merge preserves an mcp block it does not own', () => {
  // The markitdown MCP server — and any server the user added — lives under `mcp`. A re-emit
  // merges `instructions` and must touch nothing else in the file.
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    fs.writeFileSync(p, JSON.stringify({
      mcp: { markitdown: { type: 'local', command: ['markitdown-mcp'], enabled: true } },
    }));
    mergeOpencodeJson(p, 'AGENT.md');
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.deepEqual(data.mcp.markitdown.command, ['markitdown-mcp']);
    assert.ok(JSON.stringify(data.instructions).includes('AGENT.md'));
  });
});

// ---------------------------------------------------------------------------------------------
// A themed DIR_* rename between two builds into the SAME out — `SrcDirRenameOrphanTests`.
//
// Shipped themes never vary DIR_* today: STRUCTURE always wins over a theme's own value, which
// is exactly what `structure overrides a theme voice` above asserts. So the rename has to be
// SIMULATED, and where the reference mutates the module-level dict `build()` resolves against,
// the port takes it as `cfg.structure` — the injection point `js/build/render.mjs` documents for this
// class by name. That is a straight improvement rather than a workaround: `makeCfg()` hands back
// a fresh object per call, so there is no global to restore and no way for one test's rename to
// leak into the next.

const renamed = (over) => ({ structure: { ...STRUCTURE, ...over } });

test('a DIR_LAWS rename prunes the old dir instead of orphaning it', () => {
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    assert.ok(fs.statSync(path.join(out, 'laws')).isDirectory());
    buildInto(out, renamed({ DIR_LAWS: 'ordinances' }));
    assert.ok(!fs.existsSync(path.join(out, 'laws')),
      'the old DIR_LAWS dir was orphaned, not pruned');
    assert.ok(isFile(out, 'ordinances', 'universal.md'));
  });
});

test('renaming DIR_AGENTS and DIR_SKILLS together prunes both old dirs', () => {
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    buildInto(out, renamed({ DIR_AGENTS: 'specialists', DIR_SKILLS: 'rites' }));
    assert.ok(!fs.existsSync(path.join(out, 'agents')));
    assert.ok(!fs.existsSync(path.join(out, 'skills')));
    assert.ok(fs.statSync(path.join(out, 'specialists')).isDirectory());
    assert.ok(fs.statSync(path.join(out, 'rites')).isDirectory());
  });
});

// THE GATE ON `OWNED_SRC_DIRS`' TWO NEW ENTRIES — `ontology` and `doctrines`.
//
// Both tiers are GENERATED, so an established bundle must not keep a copy the source no longer
// produces. The axis tests above prove the toggle (what AGENT.md carries, what ships) and every
// one of them passes with `'ontology','doctrines'` deleted from the constant — measured — because
// none of them ever asks whether the emit OWNS the directory. Ownership is only observable across
// TWO builds into the same `out`, and only through something the second build does not re-emit.
//
// Two directions, because the constant is spent on two different things in `build()`: the
// prune of a recorded file the source no longer ships, which reaches only into an owned dir, and
// the `resolvedSrcDirs` entry that reaches the `.geneseed-srcdirs.json` marker and licenses the
// next build's rename prune. Deleting an entry breaks both; asserting both is what stops a
// half-fix from reading as green.
//
// THE PRUNE GOES BY THE BUNDLE'S FILE LIST, not by the directory: the marker's `files` names
// what the previous build wrote, and only a name on it is removed. A file in an owned dir that
// no build recorded is the user's (an OpenCode project emit renders into the repository root,
// where `doctrines/` may be theirs) and survives every rebuild.

test('the ontology and doctrines dirs are owned — a recorded file the source dropped is pruned on rebuild', () => {
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);                       // establishes the bundle (.geneseed-theme + version)

    // A file the source does not produce, in each of the two new dirs, on the record as an
    // older build's. Standing in for a pack renamed or dropped upstream: nothing re-emits it,
    // so only the prune can remove it.
    const strays = ['ontology', 'doctrines'].map((dir) => path.join(out, dir, 'gone.md'));
    for (const p of strays) fs.writeFileSync(p, 'left over from an older source tree');
    const marker = path.join(out, '.geneseed-srcdirs.json');
    const record = JSON.parse(fs.readFileSync(marker, 'utf8'));
    record.files.push('ontology/gone.md', 'doctrines/gone.md');
    fs.writeFileSync(marker, JSON.stringify(record));
    // And one nobody recorded, beside them: the user's.
    const mine = path.join(out, 'doctrines', 'house-rules.md');
    fs.writeFileSync(mine, 'user content');

    buildInto(out);
    for (const p of strays) {
      assert.ok(!fs.existsSync(p),
        `${path.basename(path.dirname(p))}/ is not in OWNED_SRC_DIRS — a file the source no `
        + 'longer produces survived a rebuild and would sit in the install forever');
    }
    assert.equal(fs.readFileSync(mine, 'utf8'), 'user content');
    // The control: the prune removes the dropped file and nothing else. Without this an emit
    // that emptied the two dirs and never rewrote them would pass the loop above.
    assert.ok(isFile(out, 'ontology', 'universal.md'));
    for (const pack of ['craft', 'rigor', 'ops', 'process', 'comms']) {
      assert.ok(isFile(out, 'doctrines', `${pack}.md`));
    }
  });
});

test('a DIR_ONTOLOGY / DIR_DOCTRINES rename prunes the old dirs instead of orphaning them', () => {
  // The marker half. A dir absent from `OWNED_SRC_DIRS` never reaches `resolvedSrcDirs`, so the
  // marker has no prior name for it and the NEXT build cannot prune — the rename silently leaves
  // a themed dir beside a plain one, both full of constitution text the agent may read.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    buildInto(out, renamed({ DIR_ONTOLOGY: 'metaphysics', DIR_DOCTRINES: 'praxis' }));
    assert.ok(!fs.existsSync(path.join(out, 'ontology')),
      'the old DIR_ONTOLOGY dir was orphaned, not pruned');
    assert.ok(!fs.existsSync(path.join(out, 'doctrines')),
      'the old DIR_DOCTRINES dir was orphaned, not pruned');
    assert.ok(isFile(out, 'metaphysics', 'universal.md'));
    assert.ok(isFile(out, 'praxis', 'craft.md'));
  });
});

test('a rename round-trips back without leftovers', () => {
  // Renaming out and back must leave exactly the original dir: no trace of the intermediate
  // name survives the second flip. The marker has to be rewritten on every build for this to
  // hold — a marker written only when the name CHANGES passes the first flip and fails here.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    buildInto(out, renamed({ DIR_LAWS: 'ordinances' }));
    assert.ok(fs.statSync(path.join(out, 'ordinances')).isDirectory());
    buildInto(out);
    assert.ok(fs.statSync(path.join(out, 'laws')).isDirectory());
    assert.ok(!fs.existsSync(path.join(out, 'ordinances')));
  });
});

test('a first build into a non-bundle dir neither wipes nor overwrites user content', () => {
  // A first render into an arbitrary repo must not delete a directory the user owns just
  // because the name collides, and must not overwrite a FILE of theirs whose name collides
  // either: a file the build finds and did not write is the user's.
  withDir((d) => {
    const out = path.join(d, 'repo');
    fs.mkdirSync(path.join(out, 'laws'), { recursive: true });
    fs.writeFileSync(path.join(out, 'laws', 'mine.md'), 'user content');
    fs.writeFileSync(path.join(out, 'laws', 'universal.md'), 'the user\'s own bylaws');
    const { out: said } = buildInto(out);   // no .geneseed-theme / -version yet
    assert.ok(isFile(out, 'laws', 'mine.md'), 'a first build deleted a user directory');
    assert.equal(fs.readFileSync(path.join(out, 'laws', 'universal.md'), 'utf8'),
      'the user\'s own bylaws');
    // The warning is what keeps the test from passing vacuously: without it, a build that
    // never looked at `laws/` at all satisfies the lines above just as well as one that looked
    // and deliberately kept its hands off.
    assert.match(said, /kept 1 existing file\(s\) Geneseed did not write .*laws\/universal\.md/);
    // And the second build still keeps them: the first one's markers used to turn the next
    // rebuild into a wipe of the whole directory.
    buildInto(out);
    assert.ok(isFile(out, 'laws', 'mine.md'), 'the second build deleted a user file');
    assert.equal(fs.readFileSync(path.join(out, 'laws', 'universal.md'), 'utf8'),
      'the user\'s own bylaws');
  });
});

test('a suspicious prior dir name never reaches the recursive delete', () => {
  // `.geneseed-srcdirs.json` is a plain file a user or another tool can edit, and the name in
  // it is joined onto `out` and handed to a recursive delete. Each value below is a different
  // way to escape that join. All four must warn, complete the build, and delete nothing.
  withDir((d) => {
    const bundle = path.join(d, 'bundle');
    buildInto(bundle);

    // Three targets a corrupt value could otherwise reach, one per escape shape.
    fs.writeFileSync(path.join(d, 'sentinel.txt'), 'parent content');   // '..'
    const victim = path.join(d, 'victim');                              // an absolute path
    fs.mkdirSync(path.join(victim, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(victim, 'sub', 'keep.md'), 'x');
    const nested = path.join(bundle, 'a', 'b');                         // a multi-segment reach-in
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, 'keep.md'), 'x');

    // Written by NAME rather than read from an exported constant, and that is deliberate: the
    // file is an INPUT here. If the product renamed its marker, the build would simply ignore
    // this one and no warning would arrive — the assertion fails loudly rather than drifting.
    const marker = path.join(bundle, '.geneseed-srcdirs.json');
    for (const bad of ['..', victim, 'a/b', ['laws'], 123]) {
      fs.writeFileSync(marker, JSON.stringify({ laws: bad }));
      const { err } = buildInto(bundle);   // must not throw, must warn
      assert.match(err, /WARN/, `value ${JSON.stringify(bad)} was accepted in silence`);
      assert.ok(err.includes('.geneseed-srcdirs.json'),
        'the warning does not name the file the user has to go and fix');
    }
    assert.ok(isFile(d, 'sentinel.txt'), "'..' escaped to the bundle's parent");
    assert.ok(isFile(victim, 'sub', 'keep.md'), 'an absolute path replaced out entirely');
    assert.ok(isFile(nested, 'keep.md'), "'a/b' reached into nested content");
  });
});

// ---------------------------------------------------------------------------------------------
// full -> lean -> full must not orphan the standalone laws dir — `FootprintOrphanRegressionTests`.
//
// Regression coverage, not a fresh claim: the owned-file manifest already prunes these, because
// the lean-mode standalone laws/ is tracked in `owned` and falls out of the old-minus-new diff.
// It stays because the manifest is what would silently stop covering it.

for (const host of ['opencode', 'claude']) {
  test(`${host} global: a lean-to-full switch prunes the standalone laws dir`, () => {
    withDir((d) => {
      const cfgDir = path.join(d, 'cfg');
      for (const footprint of ['lean', 'full']) {
        captured(() => emitGlobalInto(host,
          { theme: 'neutral', out: path.join(d, `b-${footprint}`), cfgDir, footprint }));
        if (footprint === 'lean') {
          assert.ok(isFile(cfgDir, 'laws', 'universal.md'),
            'lean did not ship the standalone laws dir in the first place');
        }
      }
      assert.ok(!fs.existsSync(path.join(cfgDir, 'laws')),
        'the lean-mode standalone laws/ survived the switch to full');
    });
  });
}

test('excludes.json is seeded once, user-owned, and never in the manifest', () => {
  // The user's own folder exclusion list. Same contract as context.json, geneseed-wiki.jsonc and
  // user-rules.md — and the manifest assertion is the mechanism behind it: a global emit
  // prunes what it owns, so being ABSENT from `owned` is what makes the file survive.
  withDir((d) => {
    const cfgDir = path.join(d, 'cfg');
    const emit = () => captured(() => emitGlobalInto('claude',
      { theme: 'neutral', out: path.join(d, 'b'), cfgDir, footprint: 'full' }));
    emit();
    const dest = path.join(cfgDir, 'excludes.json');
    assert.ok(isFile(dest), 'excludes.json was never seeded');
    assert.deepEqual(JSON.parse(fs.readFileSync(dest, 'utf8')).excludes, []);

    const manifest = JSON.parse(read(cfgDir, '.geneseed-manifest.json'));
    assert.ok(manifest.owned.length > 0, 'an empty manifest agrees with anything');
    assert.ok(!manifest.owned.includes('excludes.json'));

    const mine = '{"excludes": [{"path": "C:/x"}]}';
    fs.writeFileSync(dest, mine);
    emit();
    assert.deepEqual(JSON.parse(fs.readFileSync(dest, 'utf8')).excludes, [{ path: 'C:/x' }]);
  });
});

test('the notebook .gitignore is re-asserted', () => {
  // The one fixed law of that space, and the exception that makes the sovereignty above
  // safe: modified OR deleted, the next rebuild puts the build's version back.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    const gi = path.join(out, 'notebook', '.gitignore');
    const original = fs.readFileSync(gi, 'utf8');
    fs.writeFileSync(gi, '# lifted\n');
    buildInto(out);
    assert.equal(fs.readFileSync(gi, 'utf8'), original, 'a lifted .gitignore stayed lifted');
    fs.unlinkSync(gi);
    buildInto(out);
    assert.ok(isFile(gi), 'a deleted .gitignore was not restored');
    assert.equal(fs.readFileSync(gi, 'utf8'), original);
  });
});

// ---------------------------------------------------------------------------------------------
// The doctrines axis — the third register, and the first that is a SET
//
// Basic axis coverage: that the section renders, that narrowing it really removes rule text from
// AGENT.md while leaving the catalogue on disk, and that both loud failures are loud. The
// exhaustive per-pack, both-directions proof belongs to its own suite.
//
// Every claim below reads AGENT.md, never `cfg` — the whole point of the axis is what the agent
// is handed, and a cfg round-trip would agree with itself.

/** A sentence that exists only in `src/ontology/universal.md`, and carries no theme token. */
const ONTOLOGY_MARK = 'Evidence is graded, and so is every claim resting on it';
/**
 * One token-free sentence per pack, each from that pack's own rule bodies — and each chosen to
 * sit inside ONE source line, because the source is hard-wrapped and a mark that straddles a
 * wrap would be asserting the wrap rather than the rule.
 */
const PACK_MARK = {
  craft: 'perform by hand what the machine can perform a thousand times.',
  rigor: 'Make actions safe to run twice.',
  ops: 'The tools available to you are not fixed, and they are not only the obvious ones.',
  process: 'A push onto the main branch needs consent, and the pull request is that consent.',
  comms: 'Prose and structure are distinct',
};

/**
 * The emitted carrier with its newlines folded — `writeText` mirrors Python's text-mode
 * translation, so on Windows every line below would otherwise end in a stray `\r` and a
 * whole-line comparison would be asserting the platform.
 */
const agentText = (out) => read(out, 'AGENT.md').replace(/\r\n/g, '\n');

test('a default build carries the ontology, every pack, and the active-packs marker', () => {
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    const agent = agentText(out);

    assert.ok(agent.includes(ONTOLOGY_MARK),
      'AGENT.md does not carry the ontology — the INCLUDE did not resolve');
    for (const [pack, mark] of Object.entries(PACK_MARK)) {
      assert.ok(agent.includes(mark), `AGENT.md does not carry ${pack}'s rule text`);
    }
    // The exact line, anchored at both ends: a later reader parses the active set back out of a
    // deployed carrier by this prefix, so a marker that merely CONTAINS the names is not enough.
    assert.ok(agent.split('\n').includes('Active packs: craft, rigor, ops, process, comms'),
      'the Active packs: marker line is missing or does not read in PACK_ORDER');
    // Not a token in sight: `DOCTRINES_BODY`/`DOCTRINES_LIST` are render-injected rather than
    // theme keys, so a template that spends them without an injector fails HERE first.
    assert.ok(!/\{\{DOCTRINES_(BODY|LIST)\}\}/.test(agent));
  });
});

test('narrowing the packs removes their rules from AGENT.md but not from the bundle', () => {
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out, { doctrines: ['craft'] });
    const agent = agentText(out);

    assert.ok(agent.includes(PACK_MARK.craft), 'the one selected pack is not in AGENT.md');
    for (const pack of ['rigor', 'ops', 'process', 'comms']) {
      assert.ok(!agent.includes(PACK_MARK[pack]),
        `AGENT.md still carries ${pack}'s rule text with only craft active`);
    }
    assert.ok(agent.split('\n').includes('Active packs: craft'));

    // THE OTHER HALF, and the reason `src/doctrines/README.md` licenses cross-pack citations:
    // the full catalogue ships whether or not a pack is built into AGENT.md, so a rule that
    // names an inactive pack's rule is still resolvable from the install.
    for (const pack of ['craft', 'rigor', 'ops', 'process', 'comms']) {
      assert.ok(isFile(out, 'doctrines', `${pack}.md`),
        `${pack}.md is missing from the bundle — an inactive pack must still ship`);
    }
    // The tiers above are untouched by the axis: narrowing practice never narrows principle.
    assert.ok(agent.includes(ONTOLOGY_MARK), 'the ontology went with the packs');
    assert.ok(agent.includes('## 1. Rules (always in force)'), 'the invariants went with the packs');
  });
});

test('with process off, every surviving Consent Before Push citation resolves and the ask survives', () => {
  // ⚠ THIS PINS A DECISION, NOT A MECHANISM, because the comment that used to stand in for it
  // was FALSE: `hookGroups` justified dropping the git-gate on the grounds that "with the
  // process pack off, that rule is not in the emitted AGENT.md". Measured, 18 files in a
  // `--doctrines craft` bundle still say `process 5`, AGENT.md among them — craft's own body
  // cites it, and so does the dispatch paragraph. What is actually gone is the pack's RULE
  // BODY; what remains is citation, which owner decision D5 licenses precisely because the
  // whole catalogue ships. Two properties hold this together, and a "cleanup" that removed
  // either while leaving the other is the failure this test exists to catch.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out, { doctrines: ['craft'] });

    // 1. Every citation RESOLVES (by name since stable rule ids): the rule the survivors point at is still on disk,
    //    with its heading, in the catalogue copy — a dangling reference is the unsafe half of
    //    shipping prose about a pack you did not build.
    const cited = fs.readFileSync(path.join(out, 'doctrines', 'process.md'), 'utf8');
    assert.ok(cited.includes('### Doctrine process 5 —'),
      'files still cite Consent Before Push and the rule it names is no longer anywhere in the bundle');
    assert.ok(!agentText(out).includes(PACK_MARK.process),
      "the pack's rule BODY is what narrowing removes, and it did not");

    // 2. The commit skill keeps its operative main-branch step, deliberately. The BOUNDARY
    //    follows the pack (see `hookGroups`); the skill's refusal to commit on the main
    //    branch does not have to, because a skill that keeps work off main when nothing compelled
    //    it is never unsafe, while the reverse — a skill that commits there — is. Asymmetric
    //    risk, asymmetric answer (the own-branch rework of 2026-11-13 moved the step from "ask
    //    before every commit" to "never on the main branch"; the pin moved with it).
    const commit = fs.readFileSync(path.join(out, 'skills', 'commit.md'), 'utf8');
    assert.ok(/Commit on your own branch; never on the main branch/.test(commit),
      'the commit skill stopped keeping commits off the main branch when the pack went off — '
      + 'never do this by accident: it is the only consent step left once the hook is unwired');
  });
});

test('an empty pack set renders the section with no rules and marks it none', () => {
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out, { doctrines: [] });
    const agent = agentText(out);
    assert.ok(agent.split('\n').includes('Active packs: none'),
      'an empty set must say `none`, not leave the marker blank');
    for (const pack of Object.keys(PACK_MARK)) assert.ok(!agent.includes(PACK_MARK[pack]));
    // The section itself stays — it is the place the marker lives, and the marker is what a
    // later reader greps for. A section deleted when empty would be a marker that vanishes.
    assert.ok(agent.includes('## 2. Doctrines (active packs)'));
    assert.ok(agent.includes(ONTOLOGY_MARK));
  });
});

test('a selected pack with no file refuses the build', () => {
  // SILENCE IS THE FAILURE MODE THIS FORBIDS: without it the pack is skipped, the build exits 0,
  // and the `Active packs:` line attests to a pack whose rules are nowhere in the file.
  withDir((d) => {
    assert.throws(
      () => captured(() => build({ ...makeCfg(), doctrines: ['craft', 'nope'] }, 'neutral',
        path.join(d, 'bundle'))),
      /doctrine pack 'nope' is selected but src\/doctrines\/nope\.md does not exist/);
  });
});

test('a pack file on disk that PACK_ORDER does not name refuses the build', () => {
  // Discovery sorts and PACK_ORDER does not, so the two can never be the same list and the
  // render order cannot be derived from the directory. That leaves exactly one way for a fifth
  // pack to be added and reach nobody — dropped by the order it is missing from — so the
  // discovery it cannot be built from is spent here instead, as a gate.
  withDir((d) => {
    const src = path.join(d, 'src');
    fs.cpSync(path.join(makeCfg().src), src, { recursive: true });
    writeText(path.join(src, 'doctrines', 'extra.md'), '**Extra** — a fifth pack.\n');
    assert.throws(
      () => captured(() => build({ ...makeCfg(), src }, 'neutral', path.join(d, 'bundle'))),
      /doctrine pack file\(s\) extra .*missing from PACK_ORDER/s);
  });
});

// ---------------------------------------------------------------------------------------------
// Reading the axis back OFF a deployment — `doctrinesOfDir`, and the permission gate it drives
//
// The marker is only worth writing if something reads it. `upgrade`/`rebuild-all` and the web
// console's rebuild all ask this question per install root, and a wrong answer re-emits somebody
// else's constitution over theirs. Driven over a REAL bundle rather than a hand-written carrier:
// the label `Active packs:` is not token-substituted, and the only way to prove the writer and
// the reader still agree is to let the writer produce the input.

test('doctrinesOfDir round-trips the marker a real build wrote', () => {
  withDir((d) => {
    const all = path.join(d, 'all');
    buildInto(all);
    assert.deepEqual(doctrinesOfDir(all), ['craft', 'rigor', 'ops', 'process', 'comms']);

    // Handed in out of order and still read back in PACK_ORDER: the marker is compared against
    // itself across builds, so the reader must not preserve whatever order the writer was given.
    const some = path.join(d, 'some');
    buildInto(some, { doctrines: ['process', 'craft'] });
    assert.deepEqual(doctrinesOfDir(some), ['craft', 'process']);

    const none = path.join(d, 'none');
    buildInto(none, { doctrines: [] });
    assert.deepEqual(doctrinesOfDir(none), [], '`none` must read as [], not as null');
  });
});

test('a carrier with no marker, and a marker naming nothing known, both read as null', () => {
  // ⚠ THE FAIL-CLOSED HALF (correction B6). Both are "I do not know what this install chose",
  // and every consumer turns that into "assume the process pack is on" — which is why they must
  // not answer `[]`. `writeText` is used for the carrier so the reader is exercised through the
  // same newline translation an emitted one gets.
  withDir((d) => {
    const bare = path.join(d, 'bare');
    fs.mkdirSync(bare);
    assert.equal(doctrinesOfDir(bare), null, 'a directory with no carrier at all');

    writeText(path.join(bare, 'AGENT.md'), '# Geneseed\n\nnothing to see\n');
    assert.equal(doctrinesOfDir(bare), null, 'a carrier with no Active packs: line');

    writeText(path.join(bare, 'AGENT.md'), '# Geneseed\n\nActive packs: nonesuch, madeup\n');
    assert.equal(doctrinesOfDir(bare), null,
      'a marker naming only unknown packs is a corrupt line, and corrupt is unknown');
  });
});

test('a marker this checkout cannot read WHOLE reads as null, not as the part that parsed', () => {
  // ⚠ THE FAIL-OPEN COUSIN OF THE CELL ABOVE, and it took a partial line to see it. The marker
  // regex is single-line; a carrier whose `Active packs:` line had been FOLDED by a wrapper
  // matched only its first half, every name in that half was known, and the reader answered the
  // NARROWED set with no complaint. That is the process pack silently disappearing from an
  // install that has it — and the consent gate going with it on the next rebuild — the exact
  // opposite of what this function's docblock promises. Any field that is not a pack this
  // checkout ships (an empty one, as a fold's trailing comma leaves behind, included) condemns
  // the whole line to `null`, which every consumer reads as "assume process is on".
  withDir((d) => {
    const bare = path.join(d, 'folded');
    fs.mkdirSync(bare);
    const write = (line) => writeText(path.join(bare, 'AGENT.md'), `# Geneseed\n\n${line}\n`);

    write('Active packs: craft, rigor,\nops, process');
    assert.equal(doctrinesOfDir(bare), null,
      'a folded marker answered with its first half — the tail packs were dropped in silence');

    write('Active packs: craft, nonesuch');
    assert.equal(doctrinesOfDir(bare), null,
      'one unknown name among known ones is still a line this checkout cannot read');

    // ...and the well-formed lines are unaffected, so this cannot go green by refusing all.
    write('Active packs: craft, rigor, ops, process');
    assert.deepEqual(doctrinesOfDir(bare), ['craft', 'rigor', 'ops', 'process']);
    write('Active packs: process');
    assert.deepEqual(doctrinesOfDir(bare), ['process']);
  });
});

test('the opencode permission gate follows the process pack, and Law IV never does', () => {
  withDir((d) => {
    const on = path.join(d, 'on.json');
    mergeOpencodeJson(on, 'AGENT.md', ['craft', 'process']);
    const off = path.join(d, 'off.json');
    mergeOpencodeJson(off, 'AGENT.md', ['craft']);

    const bashOf = (p) => JSON.parse(fs.readFileSync(p, 'utf8')).permission.bash;
    for (const k of ['git commit*', 'git push*']) {
      assert.equal(bashOf(on)[k], 'ask', `${k} is missing with the process pack ON`);
      assert.ok(!(k in bashOf(off)),
        `${k} survived --doctrines craft — the boundary now asks for a rule the prompt lost`);
    }
    // Law IV is an always-on invariant and its entries are NOT the process pack's to remove.
    // Without this the toggle would quietly disarm the reflog/gc prune asks on every narrow build
    // (the state-aware rest of Law IV, `rm` included, lives in the guard plugin, not in globs).
    for (const k of ['git reflog expire*', 'git gc --prune*']) {
      assert.equal(bashOf(off)[k], 'ask', `${k} went with the process pack`);
    }
    // An unknown selection is not a narrow one: the pre-migration caller passes nothing.
    mergeOpencodeJson(path.join(d, 'unknown.json'), 'AGENT.md');
    assert.equal(bashOf(path.join(d, 'unknown.json'))['git commit*'], 'ask');
  });
});

/**
 * FULL PORT of OpenCode's own `Wildcard.match` (packages/core/src/util/wildcard.ts), not a
 * simplification — the fix round this cell pins depends on two upstream details a lighter
 * port would silently drop:
 *   1. `?` -> `.` (single-char wildcard), used by the loop push guard below to require ONE
 *      extra character rather than an optional run of them.
 *   2. The trailing-`" *"` special case (`escaped.endsWith(' .*')` -> `'( .*)?'`): a pattern
 *      ENDING in a literal `" *"` gets that whole clause made OPTIONAL, which is exactly the
 *      footgun the guard's trailing `?` was chosen to dodge — a lighter port that treated
 *      every trailing `*` as a plain mandatory-or-not `.*` would hide that this escape exists
 *      at all, and the next person to write a trailing-`*` glob here would walk into it.
 * Backslash normalization and the win32 case-insensitive flag are ported too, for completeness
 * against the source, even though no row below needs either on this platform.
 * Ported rather than imported — the upstream sparse clone is TS and outside this repo's module
 * graph — so a drift between this port and upstream is the risk the test lives with; it is
 * exercised against the exact push commands the loop engine emits and the exact attack shapes
 * the fix-round reviewer named (two refspecs in one `git push`), not synthetic strings, which is
 * what would catch that drift in practice.
 */
function wildcardMatch(input, pattern) {
  const normalized = String(input).replaceAll('\\', '/');
  let escaped = pattern
    .replaceAll('\\', '/')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  if (escaped.endsWith(' .*')) escaped = `${escaped.slice(0, -3)}( .*)?`;
  return new RegExp(`^${escaped}$`, process.platform === 'win32' ? 'si' : 's').test(normalized);
}

/** `Permission.evaluate`'s `findLast` over `permission.bash`: the LAST key whose glob matches
 * the command wins, 'ask' when nothing does (OpenCode's own default for a shell command with
 * no matching rule). */
function evaluateBash(bash, command) {
  const keys = Object.keys(bash);
  for (let i = keys.length - 1; i >= 0; i -= 1) {
    if (wildcardMatch(command, keys[i])) return bash[keys[i]];
  }
  return 'ask';
}

test('a push to loop/* is allowed, statically, but --force/+refspec/--delete to loop/* still ask', () => {
  // User decision (2026-10-10): a loop runs on its own branch, never main/master, so pushing it
  // is fine. Task 6 removed the dead `permission.ask` loop exemption and left OpenCode asking
  // on every push; this is the static replacement — an unconditional `allow` for the exact
  // refspec shapes the loop engine pushes (loopExempt's `pushSegmentOk`: `[-u|--set-upstream]
  // <remote> HEAD:<branch>` or `HEAD:refs/heads/<branch>`). A force, `+refspec`, `--delete` or
  // bare-`:` push to loop/* still asks: since 2026-10-17 not through a Law IV glob (loop/* is
  // never protected, so Law IV has nothing to guard there) but through this chain's own
  // token-count tiers or, where no allow key matches at all, the blanket `git push*` ask.
  //
  // ⚠ FIX ROUND 1 (control review, verified against upstream `Wildcard.match`): `*` is a dotall
  // `.*`, and `.test()` only needs SOME decomposition to exist, so the plain allow glob matched
  // any command that merely CONTAINED ` HEAD:loop/` — including a SECOND refspec riding along
  // in the same `git push`, before or after the loop one, which pushed `main` with no prompt.
  // The round-1 fix guarded on a literal `:` before the refspec.
  //
  // ⚠ FIX ROUND 2 (control review): the colon guard was itself wrong — a bare branch name IS a
  // valid refspec (`git push origin main` pushes local `main` to remote `main`) and carries no
  // colon, so `git push origin main HEAD:loop/x` slipped past it. TOKEN COUNT is the actual
  // invariant: the loop engine's only legitimate extra is `-u`/`--set-upstream` (one flag, one
  // remote — never more than two tokens before the refspec), so a 5-tier chain
  // (`LOOP_PUSH_ASK_EXTRA` -> `LOOP_PUSH_ALLOW_FLAG` -> `LOOP_PUSH_ASK_FLAG_EXTRA` ->
  // `LOOP_PUSH_ASK_TRAILING`) now re-closes on ANY extra token, flag or refspec, colon or not,
  // before or after the refspec, while still re-opening for exactly the one legitimate 2-token
  // prefix. The rows below exercise both fix rounds' attack shapes plus the ordinary rows, all
  // through the real findLast+Wildcard.match oracle, not an inspection of which keys exist.
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    mergeOpencodeJson(p, 'AGENT.md', PACK_ORDER);
    const bash = JSON.parse(fs.readFileSync(p, 'utf8')).permission.bash;

    // Written-out rows, evaluated the way upstream does: findLast + Wildcard.match.
    const rows = [
      // The ordinary loop push, both refspec spellings, with and without -u/--set-upstream —
      // the ONE legitimate 2-token prefix, which the chain must keep re-opening at tier 3.
      ['git push origin HEAD:loop/x', 'allow'],
      ['git push origin HEAD:refs/heads/loop/x', 'allow'],
      ['git push -u origin HEAD:loop/x', 'allow'],
      ['git push --set-upstream origin HEAD:refs/heads/loop/x', 'allow'],
      // A flag before the remote is a second token (tier 2 asks); a `+`/`:`/`--delete` form
      // matches no allow key, so the blanket `git push*` ask is the last match.
      ['git push --force origin HEAD:loop/x', 'ask'],
      ['git push origin +HEAD:loop/x', 'ask'],
      ['git push origin --delete loop/x', 'ask'],
      ['git push -u origin HEAD:main', 'ask'],
      ['git push origin :loop/x', 'ask'],
      // ROUND 1's injection shapes (a second, colon-carrying refspec) — still caught.
      ['git push origin HEAD:main HEAD:loop/x', 'ask'],
      ['git push origin HEAD:loop/x HEAD:main', 'ask'],
      ['git push origin HEAD:main HEAD:refs/heads/loop/x', 'ask'],
      ['git push origin HEAD:refs/heads/loop/x HEAD:main', 'ask'],
      // A second loop/* refspec: harmless, and the chain cannot tell it from `HEAD:main` without
      // inspecting the trailing text's content — ask is accepted, not a target to relax.
      ['git push origin HEAD:loop/x HEAD:loop/y', 'ask'],
      // ROUND 2's actual hole: a COLON-FREE second refspec (a bare branch name), either side
      // of the loop one, with and without -u. The round-1 colon guard let every one of these
      // through as `allow`; tier 2/4's token count catches them regardless of the colon.
      ['git push origin main HEAD:loop/x', 'ask'],
      ['git push -u origin main HEAD:loop/x', 'ask'],
      ['git push origin HEAD:loop/x main', 'ask'],
      // Flags before the refspec, colon-free, with a real remote — exactly the shape (2)
      // exists for. `--mirror`/`--all` have no LAW_IV_BASH key (git itself refuses to
      // pair them with an explicit refspec, so the loop engine could never emit this shape
      // either way), so this chain is their ONLY guard when a refspec is present.
      ['git push --all origin HEAD:loop/x', 'ask'],
      ['git push -f origin HEAD:loop/x', 'ask'],
      ['git push --force-with-lease origin HEAD:loop/x', 'ask'],
      ['git push --mirror origin HEAD:loop/x', 'ask'],
      // The same flags with no refspec at all: trivial, the allow tier never matches (no
      // ` HEAD:loop/` substring present), so the blanket `git push*` ask applies regardless.
      ['git push --mirror', 'ask'],
      ['git push --all', 'ask'],
    ];
    for (const [cmd, want] of rows) {
      assert.equal(evaluateBash(bash, cmd), want, `${cmd} -> expected ${want}`);
    }

    // Every tier sits after the consent `git push*` ask, IN THE ORDER the chain's
    // re-opening/re-closing depends on — `findLast` means anything placed after a key can still
    // override it. (Law IV's keys follow, but carry no push glob since 2026-10-17.)
    const keys = Object.keys(bash);
    const idx = (k) => keys.indexOf(k);
    const order = [
      'git push*', 'git push * HEAD:loop/*', 'git push * * HEAD:loop/*',
      'git push -u * HEAD:loop/*', 'git push -u * * HEAD:loop/*',
      'git push * HEAD:loop/* ?*', 'git reflog expire*',
    ];
    const idxs = order.map(idx);
    assert.ok(idxs.every((i) => i >= 0), `a key this chain depends on is missing: ${order}`);
    for (let i = 1; i < idxs.length; i += 1) {
      assert.ok(idxs[i - 1] < idxs[i],
        `${order[i - 1]} must come before ${order[i]} for findLast to re-open/re-close correctly`);
    }

    // Never main/master: no key in this chain matches a plain push to a shared branch with no
    // loop refspec present at all.
    for (const k of keys.filter((kk) => kk.includes('loop/'))) {
      assert.ok(!wildcardMatch('git push -u origin HEAD:main', k), `${k} matches a push to main`);
    }
  });
});

test('a force push or delete of main/master asks statically on OpenCode; mainline, a feature branch and loop/* do not', () => {
  // The one state-free Law IV loss a glob CAN name (2026-10-17): `PROTECTED_GLOBS` asks for a
  // forced push to, or a delete of, `main`/`master` even with the guard plugin off or in `warn`
  // mode. Judged through the real findLast+Wildcard.match oracle: the LAST matching key must be
  // one of those globs for the ask rows, and must not be for the rest — a near name (`mainline`),
  // a feature branch or a loop push keeps whatever verdict it had (the consent ask, or the loop
  // chain's allow), so the globs add asks only where `main`/`master` would be lost.
  withDir((d) => {
    const p = path.join(d, 'opencode.json');
    mergeOpencodeJson(p, 'AGENT.md', PACK_ORDER);
    const bash = JSON.parse(fs.readFileSync(p, 'utf8')).permission.bash;
    const keys = Object.keys(bash);
    const lastMatch = (cmd) => [...keys].reverse().find((k) => wildcardMatch(cmd, k));
    const isProtectedGlob = (k) => Boolean(k) && /(?:main|master)$/.test(k) && bash[k] === 'ask';
    for (const cmd of ['git push -f origin main', 'git push --force origin master',
      'git push origin --force-with-lease main', 'git push origin +HEAD:main', 'git push origin +main',
      'git push -f origin HEAD:main', 'git push origin :master', 'git push --delete origin main',
      'git push origin :refs/heads/main', 'git branch -D master', 'git branch --delete --force main']) {
      assert.ok(isProtectedGlob(lastMatch(cmd)), `${cmd} -> last match ${lastMatch(cmd)}, expected a protected-branch ask`);
    }
    for (const [cmd, want] of [['git push -f origin feature', 'ask'], ['git push origin HEAD:loop/x', 'allow'],
      ['git push -f origin mainline', 'ask'], ['git push origin main', 'ask'], ['git branch -D feature', 'ask']]) {
      assert.ok(!isProtectedGlob(lastMatch(cmd)), `${cmd} matched a protected-branch glob (${lastMatch(cmd)})`);
      assert.equal(evaluateBash(bash, cmd), want, `${cmd} -> expected ${want}, unchanged by the protected globs`);
    }
  });
});

test('an outward-facing act asks statically on OpenCode; a dry run, a pack, a plain merge and a PR do not (S9)', () => {
  // Deletion Is Deliberate names a release and an outward-facing act as irreversible (review
  // 2026-12, S9): `npm publish`, `gh release create` and `gh pr merge --admin` ask. OpenCode
  // judges each parsed command alone, so `cd x && npm publish` meets the same key. The host's
  // defaults put `"*": "allow"` first, so a command no key names runs: written into the map
  // here. `npm publish --dry-run` uploads nothing, `npm pack` only builds a tarball, and a plain
  // `gh pr merge` is the parent session's merge automation (R13): all three stay free, as do
  // `gh pr create` and a push of a feature branch, which only the consent key judges.
  for (const [build, packs] of [['all packs', PACK_ORDER], ['process off', PACK_ORDER.filter((p) => p !== 'process')]]) {
    withDir((d) => {
      const p = path.join(d, 'opencode.json');
      mergeOpencodeJson(p, 'AGENT.md', packs);
      const bash = { '*': 'allow', ...JSON.parse(fs.readFileSync(p, 'utf8')).permission.bash };
      for (const [cmd, want] of [
        ['npm publish', 'ask'], ['npm publish --access public', 'ask'], ['npm publish --dry-run=false', 'ask'],
        ['gh release create v1.2.0', 'ask'], ['gh release create v1 --notes x', 'ask'],
        ['gh pr merge 12 --admin', 'ask'], ['gh pr merge --admin --squash', 'ask'],
        ['npm publish --dry-run', 'allow'], ['npm publish --tag next --dry-run', 'allow'],
        ['npm pack', 'allow'], ['gh pr merge 12 --merge', 'allow'], ['gh pr merge --squash --delete-branch', 'allow'],
        ['gh pr create --fill', 'allow'], ['gh release view v1', 'allow'],
        // F43: pnpm and berry's `yarn npm publish` mirror npm, dry run included; v1's `yarn
        // publish` has no dry run, so its key has no allow.
        ['pnpm publish', 'ask'], ['pnpm publish --access public', 'ask'], ['pnpm publish --dry-run', 'allow'],
        ['yarn npm publish', 'ask'], ['yarn npm publish --dry-run', 'allow'], ['yarn publish', 'ask'],
        ['yarn publish --dry-run', 'ask'], ['pnpm pack', 'allow'], ['yarn npm info x', 'allow'],
      ]) assert.equal(evaluateBash(bash, cmd), want, `${build}: ${cmd}`);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// THE SECOND DOCTRINE AXIS — `--exclude-rules`, one rule at a time
//
// The pack axis above can only say "all of Observance or none of it". This one says "all of it
// except `process 7`", which is what the console's switches actually produce — they are per-RULE,
// and the pack list is derived from whichever rules survive.
//
// Three properties hold the pair together, and each has a cell below:
//   1. an excluded rule leaves AGENT.md and NOTHING else does
//   2. its pack stays in the marker, unless every one of its rules went
//   3. the default build writes no second marker line at all — which is what keeps 261 golden
//      cells and both frozen help texts valid without re-blessing anything.

/** `### Doctrine <pack> <n> —` as the neutral theme spells a rule heading. */
const ruleHead = (pack, n) => `### Doctrine ${pack} ${n} —`;

test('excluding a rule removes that rule and nothing else', () => {
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out, { excludeRules: ['process.7'] });
    const agent = agentText(out);

    assert.ok(!agent.includes(ruleHead('process', 7)),
      'the excluded rule is still in AGENT.md');
    // ⚠ ITS SIX SIBLINGS SURVIVE. This is the whole reason the axis exists: the pack-level
    // control could not express "keep Observance, drop one rule", and a filter that took the
    // pack with the rule would be indistinguishable from the control it replaced.
    for (const n of [1, 2, 3, 4, 5, 6]) {
      assert.ok(agent.includes(ruleHead('process', n)),
        `process ${n} went with process 7 — the exclusion took its whole pack`);
    }
    // ...and the pack is still ACTIVE, or a reader would think the install dropped Observance.
    assert.ok(agent.split('\n').includes('Active packs: craft, rigor, ops, process, comms'),
      'excluding one rule dropped its pack from the marker');
    // The second marker, in the SPACED spelling — read by people first, by
    // `excludedRulesOfDir` second.
    assert.ok(agent.split('\n').includes('Excluded rules: process 7'),
      'the Excluded rules: marker line is missing or misspelled');
    // THE CATALOGUE IS UNTOUCHED, exactly as an inactive pack's file is: a rule this install
    // is not bound by is still a rule it can READ, and every cross-citation still resolves.
    assert.ok(read(out, 'doctrines', 'process.md').includes(ruleHead('process', 7)),
      'the excluded rule left the bundle too — citations of it now dangle');
  });
});

// AN EXCLUDED RULE IS OFF, SO THE CARRIER STOPS INVOKING IT (owner decision D3, 2026-11-11).
// A citation is how a rule is invoked: `(*Consent Before Push*)` after a sentence says "this
// sentence binds because of that rule". With the rule excluded the sentence still reads, the
// reason does not, so the citation goes. Only a parenthetical made of citations alone is
// removed — the doctor holds every carrier source to that shape. A prose mention ("Where
// *X* refuses …") describes a relation and binds nothing, so it stays, as does any group with
// an italic that is not a rule name: it might be ordinary emphasis.
test('an excluded rule\'s citations leave the carrier, and only those', () => {
  const all = new Set(['Kept Rule', 'Off Rule', 'Edit the Source, Not the Surface']);
  const off = new Set(['Off Rule', 'Edit the Source, Not the Surface']);
  for (const [text, want] of [
    // A lone citation goes with the space before it; the punctuation after it stays.
    ['domain (*Off Rule*), and', 'domain, and'],
    // A citation wrapped onto its own line goes with that one line break and its indent.
    ['never up front\n  (*Off Rule*). Large', 'never up front. Large'],
    // In a list of citations only the excluded one goes, from either end.
    ['remains (*Kept Rule*, *Off Rule*).', 'remains (*Kept Rule*).'],
    ['remains (*Off Rule*, *Kept Rule*).', 'remains (*Kept Rule*).'],
    // A list the source wrapped after a comma is still one group: the lean text of Bound the
    // Loop renders `(*Surface Failures*,\n*Plan Before Acting*)`. The kept items rejoin on one line.
    ['remains (*Kept Rule*,\n*Off Rule*).', 'remains (*Kept Rule*).'],
    ['remains (*Off Rule*,\n  *Kept Rule*).', 'remains (*Kept Rule*).'],
    ['remains (*Off Rule*,\r\n*Off Rule*).', 'remains.'],
    // A rule name may hold a comma; it is still one citation.
    ['rendered (*Edit the Source, Not the Surface*).', 'rendered.'],
    // Untouched: a kept rule, a prose mention, a mixed group, a group with a non-rule italic.
    ['done (*Kept Rule*).', 'done (*Kept Rule*).'],
    ['Where *Off Rule* refuses it', 'Where *Off Rule* refuses it'],
    ['(*Off Rule* stays with you)', '(*Off Rule* stays with you)'],
    ['(*role*, *Off Rule*)', '(*role*, *Off Rule*)'],
  ]) assert.equal(dropExcludedCitations(text, off, all), want, JSON.stringify(text));
  // Nothing excluded: the text comes back as it went in, which keeps a default build identical.
  assert.equal(dropExcludedCitations('a (*Off Rule*) b', new Set(), all), 'a (*Off Rule*) b');
});

test('excluding a rule drops its citations from AGENT.md, never from the bundle', () => {
  // Consent Before Push is cited from §3 and from three process rules. Both footprints, because
  // a full carrier inlines the full halves, which cite it too.
  for (const footprint of ['lean', 'full']) {
    withDir((d) => {
      const on = path.join(d, 'on');
      const off = path.join(d, 'off');
      buildInto(on, {}, { footprint });
      buildInto(off, { excludeRules: ['process.5'] }, { footprint });
      assert.ok(agentText(on).includes('(*Consent Before Push*)'),
        `${footprint}: the control lost the citation, so the cell below proves nothing`);
      assert.ok(!agentText(off).includes('Consent Before Push'),
        `${footprint}: an excluded rule is still cited by name in AGENT.md`);
      assert.ok(read(off, 'doctrines', 'process.md').includes('(*Consent Before Push*)'),
        `${footprint}: the on-disk pack lost a citation — it is the complete text, and keeps them`);
    });
  }
});

test('a pack whose every rule is excluded leaves the marker', () => {
  // The two axes are not independent. A pack kept in `--doctrines` with all seven rules dropped
  // would render a pack header with nothing under it, and the marker would attest to a pack
  // the file no longer states — the same lie `a selected pack with no file` refuses.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out, { excludeRules: ['craft.1', 'craft.2', 'craft.3', 'craft.4', 'craft.5',
      'craft.6', 'craft.7'] });
    const agent = agentText(out);

    assert.ok(agent.split('\n').includes('Active packs: rigor, ops, process, comms'),
      'a pack with every rule excluded is still listed as active');
    assert.ok(!agent.includes(PACK_MARK.craft), "the empty pack's rule text survived");
    assert.ok(!agent.includes('**Craft** —'), 'the empty pack kept its header');
    // The other four are untouched — this cannot go green by rendering no doctrines at all.
    for (const pack of ['rigor', 'ops', 'process', 'comms']) {
      assert.ok(agent.includes(PACK_MARK[pack]), `${pack} went with craft`);
    }
  });
});

test('a default build writes no Excluded rules line at all', () => {
  // ⚠ THE PROPERTY THAT LET THIS SHIP WITHOUT RE-BLESSING A SINGLE RECORDING. The line is
  // emitted only when something is excluded, so every default carrier — 261 golden cells, nine
  // emit modes, both footprints — is byte-identical to the build before the axis existed. An
  // unconditional `Excluded rules: none` would have moved all of them to say what the line's
  // absence already says.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out);
    const agent = agentText(out);
    assert.ok(!agent.includes('Excluded rules:'),
      'the default build grew a second marker line — every recorded carrier just moved');
    // And no unspent token where the line would have been.
    assert.ok(!agent.includes('{{EXCLUDED_RULES_LINE}}'));
    // The marker it sits under is unaffected either way.
    assert.ok(agent.split('\n').includes('Active packs: craft, rigor, ops, process, comms'));
  });
});

test('excludedRulesOfDir round-trips the marker a real build wrote', () => {
  // Same reasoning as `doctrinesOfDir`'s round-trip above: the label is not token-substituted,
  // so only letting the writer produce the reader's input proves the two still agree.
  withDir((d) => {
    const some = path.join(d, 'some');
    // Handed in unsorted, and read back sorted — this marker is compared against itself across
    // builds exactly as the pack line is.
    buildInto(some, { excludeRules: ['process.7', 'craft.2'] });
    assert.deepEqual(excludedRulesOfDir(some), ['craft.2', 'process.7']);
    assert.deepEqual(doctrinesOfDir(some), ['craft', 'rigor', 'ops', 'process', 'comms'],
      'excluding rules narrowed the PACK axis as a side effect');

    // ⚠ AND ABSENCE IS AN ANSWER HERE, unlike the pack line. The line is only written when
    // something is excluded, so a carrier without one is stating "nothing" rather than staying
    // silent — which is what makes every pre-3.2 install correct by construction instead of
    // needing a migration.
    const none = path.join(d, 'none');
    buildInto(none);
    assert.deepEqual(excludedRulesOfDir(none), [],
      'a carrier with no Excluded rules: line must read as [], never as null');
  });
});

test('a current install with comms switched off stays off across a rebuild', () => {
  // `process` without `comms` is a deliberate current choice, read back as written.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out, { doctrines: ['craft', 'process'], excludeRules: ['process.7'] });
    assert.deepEqual(doctrinesOfDir(out), ['craft', 'process']);
    assert.deepEqual(excludedRulesOfDir(out), ['process.7'],
      'a current `process 7` exclusion must never be rewritten');
  });
});

test('the opencode permission gate follows the consent RULE, not merely its pack', () => {
  // ⚠ THE PROMPT AND THE BOUNDARY MUST NOT DISAGREE, and the per-rule axis opens a new way for
  // them to: with the pack axis, losing the gate required dropping all seven rules. Now
  // `process 5` alone can go — and if the gate were still keyed on the PACK, the boundary would
  // keep asking for a rule the emitted AGENT.md no longer contains.
  withDir((d) => {
    const bashOf = (p) => JSON.parse(fs.readFileSync(p, 'utf8')).permission.bash;

    const gone = path.join(d, 'gone.json');
    mergeOpencodeJson(gone, 'AGENT.md', PACK_ORDER, ['process.5']);
    for (const k of ['git commit*', 'git push*']) {
      assert.ok(!(k in bashOf(gone)),
        `${k} survived --exclude-rules "process 5" — the boundary asks for a rule the prompt lost`);
    }
    // A SIBLING RULE COSTS NO GATE. Without this the test would pass for a build that dropped
    // the gate whenever anything at all was excluded.
    const kept = path.join(d, 'kept.json');
    mergeOpencodeJson(kept, 'AGENT.md', PACK_ORDER, ['process.7']);
    assert.equal(bashOf(kept)['git commit*'], 'ask',
      'excluding process 7 took the consent gate with it');
    // Rule IV's entries are never the doctrine's to remove, whichever axis narrowed.
    for (const k of ['git reflog expire*', 'git gc --prune*']) {
      assert.equal(bashOf(gone)[k], 'ask', `${k} went with the consent rule`);
    }
    // A caller that knows nothing of the axis is not a caller excluding everything.
    const unaware = path.join(d, 'unaware.json');
    mergeOpencodeJson(unaware, 'AGENT.md', PACK_ORDER);
    assert.equal(bashOf(unaware)['git commit*'], 'ask');
  });
});

test('knownRuleIds is every rule this checkout ships, in render order', () => {
  // The ONE enumerator: the CLI flag's validation, the console's trust boundary and the doctor
  // all close `--exclude-rules` against this list, so a second copy is a set that drifts by one
  // rule the day a pack grows.
  const ids = knownRuleIds();
  assert.ok(ids.length >= 20, `only ${ids.length} rules enumerated`);
  // PACK_ORDER order, never alphabetical — `craft` before `ops` is the reading order, and the
  // rendered constitution is what this list has to agree with.
  const packsSeen = [...new Set(ids.map((i) => i.split('.')[0]))];
  assert.deepEqual(packsSeen, PACK_ORDER);
  // ⚠ NO CLAIM ABOUT ORDER WITHIN A PACK. Every pack ships fewer than ten rules, so a string
  // sort and a numeric one produce the same list and no cell here could tell them apart — an
  // assertion that cannot fail is not a gate. The enumerator mirrors the file instead of
  // sorting at all, which is the property the cell below actually exercises.
  //
  // Every id is one the render side can actually drop — the two read the same headings.
  withDir((d) => {
    const out = path.join(d, 'bundle');
    buildInto(out, { excludeRules: ids });
    assert.ok(agentText(out).split('\n').includes('Active packs: none'),
      'excluding every enumerated rule left a pack standing — the two lists disagree');
  });
});

/** A cfg whose whole tree is `src`, so the real `themes/` has no say in a stamp. */
const treeCfg = (src) => ({ ...makeCfg(), src, themes: `${src}-none`, pluginSrc: `${src}-none`, workflowSrc: `${src}-none` });

/** Age every file past the settle window: a tree written just now is never shared, so a test of
 * the stamp on a fresh tree would pass however blind the stamp was. */
function settle(src) {
  const old = new Date(Date.now() - 60_000);
  for (const e of fs.readdirSync(src, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) fs.utimesSync(path.join(e.parentPath, e.name), old, old);
  }
}

test('a render reads each source file once per cfg, and a new cfg sees an edit', () => {
  // The tree is stamped once per cfg: one operation (an emit, a doctor pass) reads a partial once
  // however many specs include it — but the web daemon renders in-process for days, so a fresh
  // `makeCfg()` must see today's file. Both halves, or a process-wide cache (the obvious
  // spelling) would pass the first and serve stale source forever.
  withDir((d) => {
    const src = path.join(d, 'src');
    fs.mkdirSync(src, { recursive: true });
    const f = path.join(src, 'x.md');
    fs.writeFileSync(f, 'first\n');
    settle(src);
    const cfg = treeCfg(src);
    assert.equal(renderFile(cfg, f, {}).trim(), 'first');
    fs.writeFileSync(f, 'second\n');
    assert.equal(renderFile(cfg, f, {}).trim(), 'first', 'the same cfg re-read its source');
    assert.equal(renderFile(treeCfg(src), f, {}).trim(), 'second',
      'a new cfg was served the old text');
  });
});

test('cfgs share what an unchanged tree yields, so 84 emits read it once', () => {
  // The other half of the test above: `doctor --all` builds a cfg per emit, and a cache that
  // dies with its cfg is the 35% of doctor CPU this exists to save. Nothing visible in the
  // output tells the two apart, so the generation itself is what is compared.
  withDir((d) => {
    const src = path.join(d, 'src');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'x.md'), 'first\n');
    settle(src);
    const generation = sourceGeneration(treeCfg(src));
    assert.equal(sourceGeneration(treeCfg(src)), generation, 'a new cfg started over');
    fs.writeFileSync(path.join(src, 'y.md'), 'added\n');
    assert.notEqual(sourceGeneration(treeCfg(src)), generation, 'an added file went unseen');
  });
});

test('an edit in any of the four source roots reaches the fingerprint', () => {
  // `treeCfg` points three roots at nothing, so the tests around this one stay green on a stamp
  // that walks only `cfg.src`. Each root here holds a real file, and an edit of each must move
  // the fingerprint a fresh cfg reports: a blind stamp serves the old generation and its memo.
  withDir((d) => {
    const roots = { src: 'src', themes: 'themes', pluginSrc: 'plugins', workflowSrc: 'workflows' };
    const dirs = Object.fromEntries(Object.entries(roots).map(([k, v]) => [k, path.join(d, v)]));
    const cfg = () => ({ ...makeCfg(), ...dirs });
    for (const dir of Object.values(dirs)) {
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'x.md'), 'first\n');
    }
    for (const [name, dir] of Object.entries(dirs)) {
      settle(d);
      const before = sourceFingerprint(cfg());
      assert.equal(sourceGeneration(cfg()), sourceGeneration(cfg()), 'fixture: the tree is not shared');
      fs.writeFileSync(path.join(dir, 'x.md'), `edited ${name}\n`);
      assert.notEqual(sourceFingerprint(cfg()), before, `an edit under ${name} went unseen`);
    }
  });
});

test('the inventory counts are shared until an input moves: the source, the theme, the doctrines, the config', () => {
  // In a child on a COPY: the counts read the checkout they are imported from, and this test edits
  // it. Identity is the proof of a hit, a count the proof of a miss. The copy is settled first, or
  // no generation is shared and the first row would hold only by luck.
  withDir((d) => {
    copyCheckout(d);
    settle(d);
    const script = `
      import fs from 'node:fs';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';
      const root = process.argv[1];
      const { inventoryCounts } = await import(pathToFileURL(path.join(root, 'js/inspect/status.mjs')).href);
      const first = inventoryCounts('neutral');
      const again = inventoryCounts('neutral');
      const narrowed = inventoryCounts('neutral', ['craft']);
      const other = inventoryCounts('imperial');
      const config = path.join(root, 'harness.config.json');
      fs.appendFileSync(config, '\\n');
      const reconfigured = inventoryCounts('neutral');
      fs.copyFileSync(path.join(root, 'src/agents/reviewer.md'), path.join(root, 'src/agents/zz-added.md'));
      const edited = inventoryCounts('neutral');
      console.log(JSON.stringify({ hit: first === again, packs: [first.packs, narrowed.packs],
        themed: other !== first, reconfigured: reconfigured !== first, agents: [first.agents, edited.agents] }));
    `;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script, d],
      { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(r.stdout);
    assert.equal(got.hit, true, 'an unchanged source counted again');
    assert.ok(got.packs[1] < got.packs[0], 'the doctrines are not in the key');
    assert.equal(got.themed, true, 'the theme is not in the key');
    assert.equal(got.reconfigured, true, 'harness.config.json is not in the key');
    assert.equal(got.agents[1], got.agents[0] + 1, 'a source edit served the old count');
  });
});

test('a file deleted between the walk and its stat does not break the stamp', () => {
  // The web daemon stamps a live tree, and an editor's save can delete a file the walk just listed.
  withDir((d) => {
    const src = path.join(d, 'src');
    const gone = path.join(src, 'gone.md');
    fs.mkdirSync(src);
    fs.writeFileSync(path.join(src, 'kept.md'), 'kept\n');
    fs.writeFileSync(gone, 'gone\n');
    const real = fs.statSync;
    fs.statSync = (p, ...rest) => {
      if (p === gone && fs.existsSync(gone)) fs.unlinkSync(gone);
      return real(p, ...rest);
    };
    syncBuiltinESMExports();
    try {
      assert.ok(sourceGeneration(treeCfg(src)), 'no generation came back');
    } finally {
      fs.statSync = real;
      syncBuiltinESMExports();
    }
    assert.ok(!fs.existsSync(gone), 'fixture: the stat never met the file');
  });
});

test('a tree written just now is not shared, so a same-tick edit cannot hide', () => {
  // On a coarse clock two same-size edits share a stamp. Only refusing to share a young tree
  // keeps the second edit visible, and no stat of the file can.
  withDir((d) => {
    const src = path.join(d, 'src');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'x.md'), 'first\n');
    assert.notEqual(sourceGeneration(treeCfg(src)), sourceGeneration(treeCfg(src)), 'a young tree was shared');
  });
});

test('an edit to a law reaches a file that cites it, whose own stat never moved', () => {
  // A resolved text depends on the canon, not only on its own file. A key that stats the file
  // being read passes every other test here and serves the daemon the old name of the rule.
  withDir((d) => {
    const src = path.join(d, 'src');
    const law = path.join(src, 'laws', 'universal.md');
    const citing = path.join(src, 'citing.md');
    fs.mkdirSync(path.dirname(law), { recursive: true });
    fs.writeFileSync(law, '### {{LAW:demo-rule}} Old Name\n\nBody.\n');
    fs.writeFileSync(citing, 'See {{LAW:demo-rule}}.\n');
    settle(src);
    assert.equal(renderFile(treeCfg(src), citing, {}).trim(), 'See *Old Name*.');
    fs.writeFileSync(law, '### {{LAW:demo-rule}} A Longer Name\n\nBody.\n');
    assert.equal(renderFile(treeCfg(src), citing, {}).trim(), 'See *A Longer Name*.');
  });
});

test('the fingerprint moves with a same-size edit, and stays put without one', () => {
  // The stat stamp decides whether the tree is hashed again at all, so a stamp blind to an edit
  // would freeze the version every install is compared against. Same size, so only the
  // timestamps can tell; set well in the past, so the settle window cannot decide it.
  withDir((d) => {
    const src = path.join(d, 'src');
    const f = path.join(src, 'x.md');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(f, 'aaaa\n');
    settle(src);
    const before = sourceFingerprint(treeCfg(src));
    assert.equal(sourceFingerprint(treeCfg(src)), before, 'nothing changed, yet it moved');
    fs.writeFileSync(f, 'bbbb\n');
    const later = new Date(Date.now() - 30_000);
    fs.utimesSync(f, later, later);
    assert.notEqual(sourceFingerprint(treeCfg(src)), before, 'the edit went unseen');
  });
});

test('a source file deleted between the walk and the hash is left out of the fingerprint', () => {
  // The walk lists the files and the hash reads them later; the stamp already skips one that has
  // gone (render.mjs), and the hash threw ENOENT out of every emit and `status` on it. The result
  // must equal the fingerprint of the tree without that file. fs is patched because a real
  // deletion between two statements of one synchronous call cannot be timed.
  withDir((d) => {
    const src = path.join(d, 'src');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'keep.md'), 'kept\n');
    fs.writeFileSync(path.join(src, 'gone.md'), 'gone\n');
    settle(src);
    const real = fs.readFileSync;
    fs.readFileSync = (p, ...rest) => {
      if (String(p).endsWith('gone.md')) throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
      return real(p, ...rest);
    };
    syncBuiltinESMExports();
    let racing;
    try { racing = sourceFingerprint(treeCfg(src)); } finally {
      fs.readFileSync = real;
      syncBuiltinESMExports();
    }
    fs.rmSync(path.join(src, 'gone.md'));
    assert.equal(racing, sourceFingerprint(treeCfg(src)), 'the vanished file still moved the hash');
  });
});


// ---------------------------------------------------------------------------------------------
// `--config-dir`: WHERE A GLOBAL EMIT WRITES. A global emit's target is the host's resolved
// config dir and never `--out`, so previewing one used to write over the live install. The
// flag must move the WHOLE emit — nothing may land in the resolved dir — and a per-repo emit,
// which has no config dir to move, must refuse it rather than ignore it the same way.

function driver(dir, argv) {
  return spawnSync(process.execPath, [path.join(ROOT, 'bin', 'build-driver.mjs'), ...argv], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...homeOverrides(path.join(dir, 'home')) },
    maxBuffer: 1 << 26,
    windowsHide: true,
  });
}

test('--config-dir moves a global emit and leaves the resolved config dir untouched', () => {
  withDir((d) => {
    const target = path.join(d, 'preview');
    const r = driver(d, ['--emit', 'openclaude-global', '--theme', 'neutral',
      '--config-dir', target]);
    assert.equal(r.status, 0, (r.stderr || '').slice(-1200));
    assert.ok(isFile(target, 'CLAUDE.md'), 'the carrier did not land in --config-dir');
    assert.ok(isFile(target, 'settings.json'), 'the hooks did not land in --config-dir');
    assert.ok(!fs.existsSync(path.join(d, 'home', '.openclaude')),
      'the emit still wrote into the resolved ~/.openclaude');
  });
});

test('--config-dir on a per-repo emit is refused, not ignored', () => {
  withDir((d) => {
    const r = driver(d, ['--emit', 'claude', '--theme', 'neutral',
      '--out', path.join(d, 'repo'), '--config-dir', path.join(d, 'preview')]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--config-dir: only applies to a -global emit/);
    assert.ok(!fs.existsSync(path.join(d, 'repo')), 'the refused emit wrote anyway');
  });
});

// F44: a -global emit writes into the host's config dir, so a given `--out` (or its alias
// `--target`) never redirected it — it was read only as the legacy bundle, and an agent that
// typed `--out <tmp>` rewrote the real `~/.openclaude`. Refused now, exit 2, naming the two flags
// that do what the caller meant; nothing is written, the resolved config dir included.
for (const flag of ['--out', '--target']) {
  test(`${flag} on a -global emit is refused and names --config-dir; nothing is written`, () => {
    withDir((d) => {
      const r = driver(d, ['--emit', 'openclaude-global', '--theme', 'neutral',
        flag, path.join(d, 'preview')]);
      assert.equal(r.status, 2, (r.stderr || '').slice(-1200));
      assert.match(r.stderr, /argument --out\/--target: a -global emit never writes into --out/);
      assert.match(r.stderr, /--config-dir <dir>/);
      assert.match(r.stderr, /--legacy-bundle <dir>/);
      assert.ok(!fs.existsSync(path.join(d, 'preview')), 'the refused emit wrote into --out');
      assert.ok(!fs.existsSync(path.join(d, 'home', '.openclaude')),
        'the refused emit wrote into the resolved ~/.openclaude');
    });
  });
}

test('--legacy-bundle on a per-repo emit is refused, not ignored', () => {
  withDir((d) => {
    const r = driver(d, ['--emit', 'claude', '--theme', 'neutral',
      '--out', path.join(d, 'repo'), '--legacy-bundle', path.join(d, 'old')]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--legacy-bundle: only applies to a -global emit/);
    assert.ok(!fs.existsSync(path.join(d, 'repo')), 'the refused emit wrote anyway');
  });
});

test('--legacy-bundle is the store a -global emit migrates memory/ and notebook/ from', () => {
  // The config dir's stores are empty on a first emit, so each is copied from the legacy bundle
  // when it holds one: `migrated memory/ -> memory/` (memory has the `anamnesis` alias, so its
  // status names which one matched) and `migrated notebook/` (one name, no arrow).
  withDir((d) => {
    const old = path.join(d, 'old');
    fs.mkdirSync(path.join(old, 'memory'), { recursive: true });
    fs.mkdirSync(path.join(old, 'notebook'), { recursive: true });
    fs.writeFileSync(path.join(old, 'memory', 'fact.md'), 'legacy fact\n');
    fs.writeFileSync(path.join(old, 'notebook', 'note.md'), 'legacy note\n');
    const cfg = path.join(d, 'cfg');
    const r = driver(d, ['--emit', 'openclaude-global', '--theme', 'neutral',
      '--config-dir', cfg, '--legacy-bundle', old]);
    assert.equal(r.status, 0, (r.stderr || '').slice(-1200));
    assert.match(r.stdout, /migrated memory\/ -> memory\//);
    assert.match(r.stdout, /migrated notebook\//);
    assert.equal(fs.readFileSync(path.join(cfg, 'memory', 'fact.md'), 'utf8'), 'legacy fact\n');
    assert.equal(fs.readFileSync(path.join(cfg, 'notebook', 'note.md'), 'utf8'), 'legacy note\n');
  });
});

test('a retired rule address is dropped with a WARN; an unknown one is still refused', () => {
  // `comms 5` (Mark the Ask) merged into comms 1 on 2026-11-08. An install that excluded it
  // replays `--exclude-rules comms.5` on every rebuild, so refusing it would break that rebuild
  // forever. It warns, excludes nothing, and the live exclusion beside it still binds. An
  // address that never named a rule (`comms 9`) is a typo, and stays a refusal.
  withDir((d) => {
    const ok = driver(d, ['--emit', 'files', '--theme', 'neutral', '--out', path.join(d, 'b'),
      '--exclude-rules', 'comms 1,comms 5']);
    assert.equal(ok.status, 0, (ok.stderr || '').slice(-1200));
    assert.match(ok.stderr, /--exclude-rules: 'comms 5' was retired \(merged into comms 1, Codes and Markers\)/);
    // And it says what changed: the markers now live in comms 1, so this exclusion stopped removing them.
    assert.match(ok.stderr, /the ask markers it held now bind inside comms 1, so this exclusion no longer removes them/);
    assert.match(agentText(path.join(d, 'b')), /^Excluded rules: comms 1$/m,
      'the marker did not carry exactly the live exclusion');
    const bad = driver(d, ['--emit', 'files', '--theme', 'neutral', '--out', path.join(d, 'c'),
      '--exclude-rules', 'comms 9']);
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /invalid choice: 'comms 9'/);
  });
});

test('an exclusion of a retired address a new rule took over warns loudly, naming both rules', () => {
  // No live rule holds a retired address today, so the canon is a fixture: a rule appended to
  // comms at position 5 takes `comms 5` back from the retired mark-the-ask. A stored
  // `comms 5` exclusion then removes the NEW rule, which it never meant; it still binds, and
  // the WARN names both so a human decides.
  const live = ruleCanon().rules.filter((r) => r.kind === 'DOCTRINE');
  assert.deepEqual([...reusedRuleAddresses(live).keys()], [], 'the real canon reuses an address now');
  const appended = { kind: 'DOCTRINE', pack: 'comms', id: 'new-rule', name: 'New Rule', n: 5, label: 'comms 5' };
  const reused = reusedRuleAddresses([...live.filter((r) => r.label !== 'comms 5'), appended]);
  assert.deepEqual([...reused.keys()], ['comms.5']);
  const canon = [...live.filter((r) => r.label !== 'comms 5'), appended];
  const warning = (where) => `[geneseed] WARN: ${where}: 'comms 5' NOW EXCLUDES New Rule (new-rule), NOT the `
    + 'retired mark-the-ask (merged into comms 1, Codes and Markers) that held this address before. If this '
    + 'exclusion was written for mark-the-ask, remove it.\n';
  const stderrOf = (fn) => {
    const lines = [];
    const write = process.stderr.write;
    process.stderr.write = (s) => { lines.push(String(s)); return true; };
    let out;
    try { out = fn(); } finally { process.stderr.write = write; }
    return { out, lines };
  };
  const helper = stderrOf(() => warnReusedRules(['comms.1', 'comms.5'], '--exclude-rules', reused));
  assert.deepEqual(helper.lines, [warning('--exclude-rules')]);
  // Both parse paths call it: the flag, and a stored `excludeRules` in the config file.
  const flag = stderrOf(() => parseExcludeRules('comms 1,comms 5', canon));
  assert.deepEqual(flag.out, ['comms.1', 'comms.5'], 'the reused exclusion stopped binding');
  assert.deepEqual(flag.lines, [warning('--exclude-rules')]);
  withDir((d) => {
    const config = path.join(d, 'harness.config.json');
    fs.writeFileSync(config, JSON.stringify({ excludeRules: ['comms 5'] }));
    const cfg = stderrOf(() => configDefaults(config, canon));
    assert.deepEqual(cfg.out.excludeRules, ['comms.5']);
    assert.deepEqual(cfg.lines, [warning('harness.config.json "excludeRules"')]);
  });
});

test('--exclude-rules takes a rule id as well as its number, and stores the number', () => {
  // Ids are the stable spelling (a number moves when a rule is added before it), so the flag
  // and a stored `excludeRules` take either. Both normalise to the dotted address the marker
  // line and the build compare, so a build excluding `persist-insight` is byte-identical to one
  // excluding `process 1`. A law id is no doctrine rule: the flag refuses it by name, and the
  // config file drops it with a WARN, as it drops any other unknown entry. A retired id
  // (`mark-the-ask`, once comms 5) warns and excludes nothing, as its old number does.
  const stderrOf = (fn) => {
    const lines = [];
    const write = process.stderr.write;
    process.stderr.write = (s) => { lines.push(String(s)); return true; };
    let out;
    try { out = fn(); } finally { process.stderr.write = write; }
    return { out, lines };
  };
  assert.deepEqual(parseExcludeRules('persist-insight'), ['process.1']);
  assert.deepEqual(parseExcludeRules('consent-before-push, process 1,process.1'), ['process.1', 'process.5']);
  const retired = stderrOf(() => parseExcludeRules('mark-the-ask,codes-that-persist'));
  assert.deepEqual(retired.out, ['comms.1']);
  assert.equal(retired.lines.length, 1);
  assert.match(retired.lines[0], /--exclude-rules: 'comms 5' was retired \(merged into comms 1, Codes and Markers\)/);
  withDir((d) => {
    const bad = driver(d, ['--emit', 'files', '--theme', 'neutral', '--out', path.join(d, 'a'),
      '--exclude-rules', 'sealed-secrets']);
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /argument --exclude-rules: 'sealed-secrets' is a law \(Sealed Secrets\); laws cannot be excluded/);
    const config = path.join(d, 'harness.config.json');
    fs.writeFileSync(config, JSON.stringify({ excludeRules: ['persist-insight', 'sealed-secrets'] }));
    const cfg = stderrOf(() => configDefaults(config));
    assert.deepEqual(cfg.out.excludeRules, ['process.1']);
    assert.deepEqual(cfg.lines, ['[geneseed] WARN: harness.config.json "excludeRules" names unknown rule(s) '
      + "'sealed-secrets' — ignoring them.\n"]);
  });
});

test('a plain files emit ships neither upstreams.json nor licenses/', () => {
  // Both are provenance the build reads, not product an agent reads: `.json` and `.txt` are in
  // TEXT_SUFFIXES, so without the skip set in `renderAll` both would ride into every bundle.
  // Both now hold real files (`licenses/` the retro-credited upstreams' licences), proven on a
  // copied src so the build writes nowhere near the checkout.
  withDir((d) => {
    assert.ok(isFile(makeCfg().src, 'upstreams.json'), 'the real src/upstreams.json is missing');
    assert.ok(isFile(makeCfg().src, 'licenses', 'superpowers.txt'), 'the real src/licenses/ is missing');
    const src = path.join(d, 'src');
    fs.cpSync(makeCfg().src, src, { recursive: true });
    const out = path.join(d, 'bundle');
    buildInto(out, { src });
    const names = rglobFiles(out).map((p) => path.relative(out, p).split(path.sep).join('/'));
    assert.ok(names.includes('AGENT.md'), 'the fixture build rendered nothing');
    assert.deepEqual(names.filter((n) => /(^|\/)(upstreams\.json|licenses\/)/.test(n)), []);
  });
});

// ---------------------------------------------------------------------------------------------
// Stable rule ids. A rule is DECLARED by its heading (`### {{LAW:<id>}} <Principle>`) and CITED by
// its id; the number is its position, computed at render time, and a citation renders as the
// principle's name. Every expectation below is written out, against a four-rule fixture canon.

/** A throwaway src/ with the given law ids (in order) and one craft rule. */
function canonFixture(dir, laws) {
  const lean = '<!-- LEAN:begin -->\nfull\n<!-- LEAN:else -->\nlean\n<!-- LEAN:end -->\n';
  const title = (id) => id.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
  fs.mkdirSync(path.join(dir, 'laws'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'doctrines'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'laws', 'universal.md'),
    laws.map((id) => `### {{LAW:${id}}} ${title(id)}\n${lean}`).join('\n'));
  fs.writeFileSync(path.join(dir, 'doctrines', 'craft.md'),
    `**{{PACK_CRAFT}}** — lead.\n\n### {{DOCTRINE:delta-rule}} Delta Rule\n${lean}`);
  return dir;
}

test('a citation renders as the principle name, a heading as its position', () => withDir((d) => {
  const src = canonFixture(path.join(d, 'src'), ['alpha-rule', 'beta-rule', 'gamma-rule']);
  // Citations: the English principle, italicised, identical in every voice — the same string an
  // agent is told to write into its memory. No number, because a number is only a position.
  assert.equal(resolveRuleIds('see {{LAW:gamma-rule}} and {{DOCTRINE:delta-rule}}.', src),
    'see *Gamma Rule* and *Delta Rule*.');
  // Headings: the themed tier noun, the POSITION (third law = III, first craft rule = 1), and the
  // title key derived from the id — so a theme never names a number either.
  assert.equal(resolveRuleIds('### {{LAW:gamma-rule}} Gamma Rule\n', src),
    '### {{LAW}} III — {{LEX_GAMMA_RULE}}\n');
  assert.equal(resolveRuleIds('### {{DOCTRINE:delta-rule}} Delta Rule\n', src),
    '### {{DOCTRINE}} craft 1 — {{DOC_DELTA_RULE}}\n');
  // An unknown id, and a live id under the wrong tier, are left exactly as written: visible in
  // the output and named by the doctor, never guessed at.
  assert.equal(resolveRuleIds('{{LAW:nope}} {{LAW:delta-rule}}', src),
    '{{LAW:nope}} {{LAW:delta-rule}}');
}));

test('removing a rule renumbers every rule after it and rewires no citation', () => withDir((d) => {
  // The IX/XI removal in miniature: beta goes, gamma moves from III to II, and the citation of
  // gamma — which never named a number — reads the same before and after.
  const before = canonFixture(path.join(d, 'before'), ['alpha-rule', 'beta-rule', 'gamma-rule']);
  const after = canonFixture(path.join(d, 'after'), ['alpha-rule', 'gamma-rule']);
  const text = '### {{LAW:gamma-rule}} Gamma Rule\nPer {{LAW:gamma-rule}}.\n';
  assert.equal(resolveRuleIds(text, before),
    '### {{LAW}} III — {{LEX_GAMMA_RULE}}\nPer *Gamma Rule*.\n');
  assert.equal(resolveRuleIds(text, after),
    '### {{LAW}} II — {{LEX_GAMMA_RULE}}\nPer *Gamma Rule*.\n');
}));

test('the real canon numbers Echo the Intent IX, now that IX and XI are gone', () => {
  // Written out against the shipped tree: the one renumber this change made on purpose.
  const laws = renderFile(cfg(), path.join(ROOT, 'src', 'laws', 'universal.md'),
    effectiveTheme(cfg(), 'neutral'));
  assert.ok(laws.includes('### Rule IX — Echo the Intent\n'), 'Echo the Intent is not Rule IX');
  assert.ok(!/^### Rule (X|XI) /m.test(laws), 'a tenth or eleventh law still renders');
  assert.ok(laws.includes('(*Echo the Intent*'), 'Verify Before Asserting no longer cites it by name');
});

// ---------------------------------------------------------------------------------------------
// Author notes. `<!-- note: ... -->`, single or multi-line, is maintainer-only prose and must
// never reach an agent — stripped inside `resolveRuleIds`, the one function every text file
// threads through before a render sees it (`readSource` for `renderFile`, `readPackText` for a
// doctrine pack, `registerBody` for a posture/mode).

test('a note: comment is stripped, single and multi-line, and known functional markers survive', () => {
  assert.equal(resolveRuleIds('before\n<!-- note: drop me -->\nafter\n'), 'before\nafter\n');
  assert.equal(resolveRuleIds('before\n<!-- note: line one\n   line two -->\nafter\n'),
    'before\nafter\n');
  const untouched = '<!-- invocation: user -->\n<!-- aliases: x, y -->\n'
    + '<!-- webfetch: allow -->\n<!--harness:claude-->\n<!-- bash: allow -->\n';
  assert.equal(resolveRuleIds(untouched), untouched);
});

test('a note: comment shown only as a literal example, inside a fence or a code span, is left alone', () => {
  // The same fence/code-span detection the doctor uses (`blankCodeSpans`, js/inspect/scan.mjs via
  // js/lib/text.mjs) gates the strip too: a skill teaching the `note:` syntax by example must not
  // have that example eaten.
  const fenced = 'before\n```\n<!-- note: just an example -->\n```\nafter\n';
  assert.equal(resolveRuleIds(fenced), fenced);
  const spanned = 'before `<!-- note: inline example -->` after\n';
  assert.equal(resolveRuleIds(spanned), spanned);
});

test('a note: comment containing a nested <!-- or --> is refused by the doctor, not silently truncated', () => withDir((d) => {
  // HTML comments do not nest — a `note:` comment whose prose quotes a literal marker (e.g. to
  // show another marker's syntax) would close AT THAT POINT, same as every browser and the
  // LEAN/CATALOG/INCLUDE markers already parse it. This is the landmine src/skills/_template.md
  // hit once (fixed there by rewording); the doctor now catches it instead of a human having to.
  const src = path.join(d, 'src');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'x.md'), 'before\n<!-- note: see `<!-- x -->` -->\nafter\n');
  const problems = authorNoteProblems(src);
  assert.ok(problems.some((p) => p.includes('x.md') && p.includes('nested')), problems.join('\n'));
}));

test('the real canon strips the author note from the on-disk laws copy, and the full carrier', () => {
  const laws = renderFile(cfg(), path.join(ROOT, 'src', 'laws', 'universal.md'),
    effectiveTheme(cfg(), 'neutral'), 'full');
  assert.ok(!laws.includes('Amend BOTH halves'), 'the on-disk laws copy still carries the maintainer note');
  // AGENT.md inlines laws/universal.md at full footprint — the carrier copy, not just the on-disk one.
  const agent = rendered('AGENT.md', 'neutral', 'full');
  assert.ok(!agent.includes('Amend BOTH halves'), 'the full carrier still inlines the maintainer note');
});
