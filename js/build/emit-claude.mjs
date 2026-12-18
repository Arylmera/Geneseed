/**
 * The Claude, Bob and OpenClaude emits — one renderer, and the settings merge that wires it in.
 *
 * Split out of `emit.mjs` beside `emit-opencode.mjs`, over the shared writers in
 * `emit-common.mjs`. `claudeWire` is the half that touches a file the USER also edits, and
 * its prior-claim pruning is the reason `deepEquals` exists — read it before changing anything here.
 */
import path from 'node:path';
import { AGY_RULES_HEADER, VERSION_MARKER } from '../hosts/hosts.mjs';
import { claimer, learnModel, loadAgentOverrides, loadTierMap, writeNativeLayer } from '../hosts/native.mjs';
import { ensureAgentOverridesStub, writeAliasCommands } from '../hosts/opencode.mjs';
import {
  CLAUDE_ENV, CLAUDE_MEMORY, mergeClaudeSettings,
  unwireClaudeEnv, unwireClaudeExcludes, unwireClaudeListing, unwireClaudeSettings, wireClaudeEnv,
  wireClaudeExcludes, wireClaudeListing,
} from '../hosts/settings-claude.mjs';
import { managedBlockRemove, managedBlockWrite } from '../lib/managed-block-file.mjs';
import { blockDelimiters, blockSpan } from '../lib/managed-block.mjs';
import { readText } from '../lib/fs.mjs';
import { carrierClaimedElsewhere } from '../hosts/installs.mjs';
import { RULES_COPY, rulesCopyChunk, rulesCopyText, sessionFiles } from '../hosts/hooks-context.mjs';
import { splitCarrier } from './carrier-split.mjs';
import { CONTEXT_WINDOWS } from './source.mjs';
import { get, isDict, isTruthy } from '../lib/json.mjs';
import { relPosix } from '../lib/text.mjs';
import { LEARN_MODEL_RE, LEARN_SESSION, learnCommandFor } from '../hosts/learn-command.mjs';
import { assertSourceComplete, phaseLog, ensureMemoryStore } from './bundle.mjs';
import { foldOnEmit } from './fold.mjs';
import { migrateProjectNotes, renameSkillNotes } from './notes-migrate.mjs';
import { projectNotesDir } from '../hosts/spec-feedback.mjs';
import { pruneRetiredSkills } from './retired-skills.mjs';
import {
  claimAndWrite, globalMemory, globalNotebook, shipLeanLaws, stripCapabilityLinks,
} from './emit-common.mjs';
import { kitsBody, modeBody, pathTokens, renderAll, renderFile } from './render.mjs';
import {
  BOB_RULES_STUB, bobFirstReply, ensureContextStub, ensureExcludesStub, ensureNotebookIndex,
  ensureProfileStub,
  ensureRulesStub, ensureWikiStub, sharedRootFor, WIKI_FILE,
} from './stubs.mjs';
import { writeVersion } from './version.mjs';
import { existsSync, mkdirSync } from 'node:fs';
import { EOL, homedir } from 'node:os';

/**
 * Stands where the store prefix goes while the carrier is cut. Eight bytes, the length of the
 * longest prefix there is (`.agents/`), and made of the characters a link path may hold so
 * `stripCapabilityLinks` still sees the links it de-links.
 */
const AGY_LINK_MARK = 'zqgspfx/';

/**
 * Bytes `AGENTS.md` weighs besides the block's own text: the user's prose around the block and the
 * two delimiter lines (with a few bytes of slack for the newlines around them). The splitter takes
 * it off chunk 1's room so the whole file stays under the cap, not just the block.
 */
function agyFirstHeaderBytes(claudeMd) {
  const [begin, end] = blockDelimiters();
  let outside = '';
  if (existsSync(claudeMd)) {
    const text = readText(claudeMd);
    const span = blockSpan(text);
    outside = span ? text.slice(0, span[0]) + text.slice(span[1]) : text;
  }
  // Counted as written: `writeText` gives every line the platform's ending, and the blank lines
  // around the block are the generous end of what `managedBlockWrite` adds.
  return agyBytes(`${outside}\n\n${begin}\n\n${end}\n`);
}

/** What `text` weighs in the file `writeText` makes of it: UTF-8, with the platform's line endings. */
const agyBytes = (text) => Buffer.byteLength(EOL === '\n' ? text : text.replaceAll('\n', EOL), 'utf8');

/**
 * A carrier chunk with its store links filled in. A link target resolves from the file, so inside
 * `](...)` the mark becomes `linkPrefix`: `''` in `AGENTS.md`, which sits beside the stores (in the
 * layer at both scopes, D14), and `../` in a rules file one folder below them. Prose (a backticked
 * path the model opens from the workspace root) takes `prosePrefix`, `.agents/` in a project.
 */
function agyChunkText(chunk, linkPrefix, prosePrefix) {
  return chunk
    .replace(/(\]\()([^)\s]*)\)/g, (_m, open, target) => `${open}${target.replaceAll(AGY_LINK_MARK, linkPrefix)})`)
    .replaceAll(AGY_LINK_MARK, prosePrefix);
}

// ---------------------------------------------------------------------------
// _emit_claude_core — both halves
// ---------------------------------------------------------------------------

/**
 * RENDER and WIRE for `_build_global._emit_claude_core`: this renders wholesale, then calls
 * `claudeWire` below for the CLAUDE.md managed-block merge and the settings file. PRUNE,
 * MANIFEST and VERIFY are the driver's, in `bin/build-driver.mjs`.
 *
 * Six emits route through here — claude, bob and openclaude at both scopes — so this one
 * job is what puts two thirds of the matrix on the seam.
 *
 * `claudeMdText` is the one product of this render that is not a file it writes. WIRE
 * needs the managed block's text, and that text is a RENDER (`prefixedAgentText`
 * re-renders AGENT.md with every store dir prefixed), so it is computed here and merged
 * there. `emitOpencodeRender` needed nothing of the kind — its wired file is derived from
 * a path, not from a render.
 */
export function emitClaudeRender(cfg, job) {
  phaseLog('RENDER');
  const {
    theme: themeName, cfgDir, claudeMd, scope, out, footprint, host, nativeCatalog,
    oldOwned, oldHashes = {}, oldKeptHashes = {},
  } = job;

  // Relative to the CLAUDE.md directory, so the argument order is cfg-from-claude_md; an
  // identical pair is '.' where `path.relative` answers ''. An Antigravity PROJECT is the one
  // exception: its carrier sits in the layer (D14), but the model opens a path from the workspace
  // root, so the stores stay `.agents/...` in the prose of every file it renders; the carrier's
  // own link targets resolve from the file and take `agyLinkPrefix` instead.
  const agyProject = host === 'antigravity' && scope === 'project';
  const relCfg = relPosix(agyProject ? path.dirname(cfgDir) : path.dirname(claudeMd), cfgDir) || '.';
  const lawsPrefix = relCfg === '.' ? '' : `${relCfg}/`;
  const relLinks = relPosix(path.dirname(claudeMd), cfgDir) || '.';
  const agyLinkPrefix = relLinks === '.' ? '' : `${relLinks}/`;
  // A re-render of a deployed install sends that install's root, null included.
  const { sharedRoot = scope === 'global' ? sharedRootFor(cfgDir, host) : null } = job;
  // The store as an agent or a skill opens it, from the project root (F5): `.claude/`, `.bob/`,
  // `.openclaude/`, `.agents/`. Not `lawsPrefix`, which is relative to the carrier and is '' for
  // OpenClaude's in-layer carrier. A global emit names the tier instead (`pathTokens`).
  const storePrefix = scope === 'project' ? `${relPosix(path.dirname(cfgDir), cfgDir)}/` : '';
  const { theme, items } = renderAll(cfg, themeName, { footprint, lawsPrefix, nativeCatalog, sharedRoot, pluginHost: host === 'claude' ? 'claude' : '', host, storePrefix });
  assertSourceComplete(cfg, `claude-${scope}`);
  mkdirSync(cfgDir, { recursive: true });

  /** `_emit_claude_core._prefixed_agent_text`. */
  const prefixedAgentText = (prefix) => {
    const tmplItem = items.find((i) => i.rel === 'AGENT.md');
    if (tmplItem === undefined) return null;
    // Deliberately NOT the same lookup as `agentText` below: that one skips an
    // AGENT.md whose text is null, this one does not. Unreachable today (`.md` is a
    // text suffix, so the render is never null) and reproduced anyway, because the two
    // spellings sit four lines apart and only one of them filters.
    //
    // The fast path itself is byte-inert, measured: removing it re-renders with a theme
    // whose DIR_* tokens gained an EMPTY prefix and with the same lawsPrefix, so it
    // produces exactly the item's own text. The mutation stays green, and that is
    // "nothing to detect" rather than "the gate cannot see it" — recorded the way
    // `themed_rel` and `lstripNewlines` are, so the two verdicts stay distinguishable.
    if (!prefix) return tmplItem.text;
    const ptheme = { ...theme };
    for (const tok of ['DIR_LAWS', 'DIR_AGENTS', 'DIR_SKILLS', 'DIR_MEMORY', 'DIR_NOTEBOOK',
      'DIR_DOCTRINES']) {
      ptheme[tok] = prefix + (ptheme[tok] ?? tok.split('_').slice(1).join('_').toLowerCase());
    }
    ptheme.AT_HARNESS = prefix;
    // The PATH_* tokens are not in the loop: absolute ones take no prefix, and relative ones
    // follow the tokens just prefixed.
    Object.assign(ptheme, pathTokens(ptheme, sharedRoot));
    // The Kits block was substituted with the unprefixed DIR_* tokens; rebuild it, or its links dangle.
    ptheme.KITS_BODY = kitsBody(cfg, ptheme, '');
    // The Foreman mode names its ledger under DIR_NOTEBOOK: rebuilt for the same reason.
    ptheme.MODE_BODY = modeBody(cfg, ptheme);
    // Same catalogue decision as the renderAll above — a re-render that forgot it would
    // quietly put the stripped tables back.
    return renderFile(cfg, tmplItem.src, ptheme, footprint, '', new Set(), nativeCatalog);
  };

  const owned = [];
  const agentText = items.find((i) => i.rel === 'AGENT.md' && i.text !== null)?.text ?? null;
  const isBob = host === 'bob';
  const isAgy = host === 'antigravity';

  // Bob's always-injected channel is the rules folder. At GLOBAL scope rules/geneseed.md
  // IS the preamble (a global ~/.bob/AGENTS.md is not auto-loaded), and its pointers are
  // ABSOLUTE (review 2026-12, BOB2): Bob hands the model a rule file's name and content only
  // (bob-code 2.2.3 `dist/extension.js`, read not run), so a `../` pointer resolved from the
  // workspace and reached nothing. `/`-separated, like `skillDirOf` below, and a code span
  // rather than a link, since `linkProblems` refuses an absolute link target. At PROJECT
  // scope it is the slim precedence stub. Bob loads the global rules beside the workspace
  // ones (no filename dedup), so the stub cannot hide the global preamble: it says which applies.
  if (isBob && agentText !== null) {
    const rulesMd = path.join(cfgDir, 'rules', 'geneseed.md');
    const at = cfgDir.split(path.sep).join('/') + '/';
    const delinked = (text) => text.replace(/\[([^\]\n]*)\]\(([^)\n]*)\)/g, (m, label, target) =>
      (!target.startsWith(at) ? m : label.replace(/`/g, '') === target ? `\`${target}\``
        : `${label} (\`${target}\`)`));
    claimAndWrite(cfgDir, rulesMd, 'rules/geneseed.md', scope === 'project' ? BOB_RULES_STUB
      : bobFirstReply(theme.LOADED_SIGIL) + delinked(stripCapabilityLinks(prefixedAgentText(at) || agentText)), owned);
  }

  ensureAgentOverridesStub(cfg, cfgDir);
  // Bob gives the model a skill's text but not its directory, so a folder skill's
  // `<this-skill-directory>` is resolved here. Per repo it is relative to the workspace root,
  // where Bob runs commands, so a committed `.bob/` stays valid on a teammate's checkout;
  // globally there is no workspace to be relative to, so it is absolute — and `/`-separated,
  // like the `/<file>` a pointer appends, so one path never mixes both separators.
  // Antigravity takes the same choice for the same reason: its skill pages carry the skill's text
  // and no directory (nothing measured says otherwise), so an unresolved `<this-skill-directory>`
  // would be a path the model cannot open.
  const skillDirOf = !isBob && !isAgy ? null
    : scope === 'project' ? (name) => relPosix(path.dirname(cfgDir), path.join(cfgDir, 'skills', name))
      : (name) => path.join(cfgDir, 'skills', name).split(path.sep).join('/');
  // Bob's and OpenClaude's agents/skills use the Claude dialect verbatim.
  // `manifestExisted` is deliberately not passed, so
  // the pre-manifest header line is unreachable from this emit.
  // One shared `claim` (see `claimer`): the skills/agents writer and the Bob command writer
  // below both push into the same `owned` list, so a pre-manifest-install warning still
  // prints once across the whole emit rather than once per writer.
  // Before the claim: a retired folder freed here lets this emit write the alias that replaces it.
  // `held`: the user's kept edits under a revived name, recorded again so they never lapse.
  const held = sharedRoot !== null ? pruneRetiredSkills(host, cfgDir, oldOwned) : [];
  const claim = claimer(oldOwned, cfgDir, true, oldHashes, cfg.force);
  const { nAgents, nSkills, written } = writeNativeLayer(
    items, path.join(cfgDir, 'agents'), path.join(cfgDir, 'skills'),
    loadAgentOverrides(cfgDir),
    { host: 'claude', installHost: host, bobDialect: isBob, agyDialect: isAgy, oldOwned, cfg: cfgDir, src: cfg.src, skillDirOf, claim,
      // Claude Code, OpenClaude and Antigravity route by tier; Bob's agents take no model.
      tiers: cfg.tiers === 'auto' && !isBob ? { map: loadTierMap(cfgDir), env: process.env, host } : null });
  for (const p of written) owned.push(relPosix(cfgDir, p));

  // Bob host-compat O2/R1: an alias, or a genuinely user-only skill (unverified
  // `disable-model-invocation` support — see `bobDialect` above), gets `/<name>` through
  // `.bob/commands/<name>.md` instead of a model-visible SKILL.md. The command layer
  // OpenCode built for its own alias problem is exactly the right shape, reused as-is.
  if (isBob) {
    const commandDir = path.join(cfgDir, 'commands');
    for (const p of writeAliasCommands(cfg, items, commandDir, claim, skillDirOf, true, 'bob')) {
      owned.push(relPosix(cfgDir, p));
    }
  }

  const memStatus = globalMemory(cfgDir, items, out, cfg.src);
  ensureMemoryStore(path.join(cfgDir, 'memory'));
  const nbStatus = globalNotebook(cfgDir, items, out, cfg.src);
  ensureNotebookIndex(path.join(cfgDir, 'notebook'));
  // A project's notes live in `<repo>/notebook` now, whatever the host (js/build/notes-migrate.mjs).
  if (scope === 'project') {
    migrateProjectNotes(cfgDir, path.dirname(cfgDir));
    renameSkillNotes(projectNotesDir(path.dirname(cfgDir)));
  }
  // context.json too: the root names it as the project's own manifest, and until 2026-10 this
  // emit never seeded one — the bundle and OpenCode did — so §9 pointed at a file that was not
  // there. The context hook reads it from this dir (`resolveContextSets`' last candidate).
  ensureContextStub(cfgDir);
  ensureWikiStub(cfgDir);
  ensureRulesStub(cfgDir);
  ensureProfileStub(cfgDir);
  ensureExcludesStub(cfgDir);
  // After the seeds, so what the fold sets aside is all it re-seeds. A project emit has no root.
  if (sharedRoot !== null) foldOnEmit(host, cfgDir);
  // Bob and Antigravity GLOBAL: the user-rules layers as rules files of their own, which the host
  // loads whole into every session, where the hook's 9 000-character payload cut them (review B1,
  // F2). After the seeds and the fold, so it copies what the session will read. The hook carries
  // the layers itself again whenever this copy no longer matches them (`withoutRulesCopy`).
  // Antigravity cuts a rules file at 24 000 bytes, so its copy is split as the carrier is; a copy
  // that shrinks drops its last file from `owned`, and the manifest diff prunes it. Not at project
  // scope: `RULES_COPY` says why.
  const copy = RULES_COPY[host];
  if (copy && scope === 'global') {
    const rules = rulesCopyText(sessionFiles(cfgDir, host, '', ['user-rules.md'], sharedRoot !== null));
    if (rules !== null) {
      const header = copy.header;
      const chunks = copy.split ? splitCarrier(`${rules}\n`, undefined, agyBytes(header), agyBytes(header), EOL) : [`${rules}\n`];
      chunks.forEach((chunk, i) => {
        const rel = rulesCopyChunk(i + 1);
        claimAndWrite(cfgDir, path.join(cfgDir, rel), rel, header + chunk, owned);
      });
    }
  }

  // Project hygiene, claim-on-create: an existing (possibly user-authored) .gitignore is
  // never rewritten, but one we created stays owned across re-emits. The hook file is
  // machine-specific (it names this user's hook shim): Claude's is the personal
  // settings.local.json; Bob documents no local variant, so its settings.json is ignored, and
  // Antigravity's hooks.json is ignored for the same reason.
  if (scope === 'project') {
    const gi = path.join(cfgDir, '.gitignore');
    const giLines = (host === 'claude' || host === 'openclaude' ? ['settings.local.json']
      : host === 'bob' ? ['settings.json'] : host === 'antigravity' ? ['hooks.json'] : [])
      .concat(['context.json', WIKI_FILE, 'agent-overrides.json']);
    if (!existsSync(gi)) {
      // `!existsSync(gi)` is exactly the case a DANGLING symlink also satisfies — it reads
      // as absent — so `claimLeaf` (which lstats) runs before the write, not instead of
      // this check.
      claimAndWrite(cfgDir, gi, '.gitignore', `${giLines.join('\n')}\n`, owned);
    } else if (oldOwned.includes('.gitignore')) {
      owned.push('.gitignore');
    }
  }

  if (writeVersion(cfg, cfgDir) !== null) owned.push(VERSION_MARKER);

  shipLeanLaws(items, theme, cfgDir, owned, footprint);

  // The last render of the emit, and the only one whose product is not written here.
  // Bob at GLOBAL scope gets no managed block at all, so nothing is rendered for it —
  // the condition is the merge's, kept here so RENDER produces exactly what WIRE
  // consumes and no more.
  let claudeMdText = null;
  if (agentText !== null && !(isBob && scope === 'global')) {
    claudeMdText = stripCapabilityLinks(prefixedAgentText(isAgy ? AGY_LINK_MARK : lawsPrefix) || agentText);
    // Bob only: its greeting persona outranks the template's sigil paragraph — see `bobFirstReply`.
    if (isBob) claudeMdText = bobFirstReply(theme.LOADED_SIGIL) + claudeMdText;
    // Antigravity reads only the first 24 000 bytes of each file, so the carrier is cut: chunk 1
    // stays the managed block of AGENTS.md, the rest are rules files that carry `trigger: always_on`
    // (without it the host drops the file). Written through the claim like any owned file, so a
    // carrier that shrinks from three chunks to two prunes `geneseed-3.md` with the manifest diff.
    //
    // The carrier was rendered with `AGY_LINK_MARK` where the store prefix goes, because a link
    // and a prose path reach the stores differently (`agyChunkText`): a link from its own file
    // (`agyLinkPrefix` in AGENTS.md, `../` in a rules file), prose from the workspace root
    // (`lawsPrefix`). The mark is the longest any prefix can be, so the sizes the splitter counted
    // can only shrink when the real prefix goes in.
    if (isAgy) {
      for (const prefix of [lawsPrefix, agyLinkPrefix]) {
        if (Buffer.byteLength(prefix, 'utf8') > AGY_LINK_MARK.length) {
          throw new Error(`the store prefix ${JSON.stringify(prefix)} is longer than the carrier split allows for`);
        }
      }
      const firstHeader = agyFirstHeaderBytes(claudeMd);
      const chunks = splitCarrier(claudeMdText, undefined, agyBytes(AGY_RULES_HEADER), firstHeader, EOL);
      if (chunks[0] === '') {
        process.stderr.write(`[geneseed] WARN: ${claudeMd} already weighs ${firstHeader} bytes outside the `
          + 'Geneseed block, with no room under the 22 000-byte cap: Antigravity cuts every AGENTS.md at '
          + '24 000 bytes, so the block holds nothing. Move that text into another file.\n');
      }
      chunks.slice(1).forEach((chunk, i) => {
        const rel = `rules/geneseed-${i + 2}.md`;
        claimAndWrite(cfgDir, path.join(cfgDir, rel), rel,
          AGY_RULES_HEADER + agyChunkText(chunk, '../', lawsPrefix), owned);
      });
      claudeMdText = agyChunkText(chunks[0], agyLinkPrefix, lawsPrefix);
    }
  }

  if (claudeMdText !== null && host === 'claude') claudeMdText += ruleImports(claudeMd, cfgDir, scope, sharedRoot);

  // WIRE — see `claudeWire` below. One child per emit, so the two halves are two
  // functions rather than two spawns; the seam between them is a call, not a process.
  const managed = claudeWire(job, claudeMdText, agentText !== null, cfg.doctrines,
    cfg.excludeRules, cfg);

  return {
    owned,
    stats: { nAgents, nSkills },
    memStatus,
    nbStatus,
    managed,
    editRefused: [...claim.editRefused],
    kept: [...new Set([...claim.kept, ...held])],
    keptHashes: claim.keptHashes(oldKeptHashes),
  };
}

/**
 * The `@` imports that hand Claude Code each user-rules layer whole, for the end of the managed
 * block (review B1(b)). The hook's 9 000-character payload cut the shared layer near its middle;
 * an import is not capped, and at user level it loads with no dialog, up to four hops deep (Claude
 * Code docs, /en/memory). The context hook leaves out each layer it finds imported
 * (`withoutImported`), at session start and for a sub-agent type known to load CLAUDE.md
 * (`CLAUDE_MD_AGENTS`), so a layer reaches an agent once; any other sub-agent still gets it.
 *
 * Which layers, by scope:
 * - global: the machine tier when this install reads it, then the install's own file;
 * - project: the install's file (`.claude/user-rules.md`), then the repo's `user-rules.md` when
 *   it exists. The tier is left to the hook there: a project CLAUDE.md is committed, and a path
 *   outside the repo is this machine's and asks for an approval dialog.
 * The repo layer under a global install stays on the hook path too: one global CLAUDE.md cannot
 * name each repo's file. A layer is imported whether or not it is still its seed, so the block
 * reads the same for every install of the same axes (`geneseed diff` renders one to compare).
 *
 * Spelled relative to CLAUDE.md inside its folder, `~/` under the home directory, else absolute
 * and `/`-separated. A path with whitespace gets no import and stays on the hook path. PROFILE.md
 * and MEMORY.md are never imported: an import gives a file an instruction file's authority, and
 * MEMORY is written by the learn worker, PROFILE informs and never binds.
 */
export function ruleImports(claudeMd, cfgDir, scope, sharedRoot) {
  const at = path.dirname(claudeMd);
  const files = [];
  if (scope === 'global' && sharedRoot !== null) files.push(path.join(sharedRoot, 'user-rules.md'));
  files.push(path.join(cfgDir, 'user-rules.md'));
  if (scope === 'project' && existsSync(path.join(at, 'user-rules.md'))) files.push(path.join(at, 'user-rules.md'));
  const inside = (base, abs) => {
    const rel = path.relative(base, abs);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : null;
  };
  const spell = (abs) => inside(at, abs) ?? (inside(homedir(), abs) !== null ? `~/${inside(homedir(), abs)}`
    : path.resolve(abs).split(path.sep).join('/'));
  const lines = files.map(spell).filter((s) => !/\s/.test(s)).map((s) => `@${s}`);
  return lines.length ? '\nThe user\'s standing rules (`user-rules.md`, rank 2 of the precedence), imported whole; '
    + 'the context hook leaves out each layer imported here, except for a sub-agent that may load no CLAUDE.md:'
    + `\n\n${lines.join('\n')}\n` : '';
}

/**
 * The `--learn-model` value the emit bakes into the learn hook's command (O13, D15): the `--learn` choice's
 * model, `session` for the user's default model, or null for no learning (`off`, and Bob, `from: 'n/a'`).
 * The hook turns it into `<cli> -p [--model <m>]` (`learnCommandFor`). A tier model that is not a safe id for a
 * shell command line (LEARN_MODEL_RE; the tier map is a file the user edits) falls back to `session`, with
 * `report` saying so: learning keeps running, on the default model. Pure but for `report`.
 * @param {string} learn @param {string} host @param {object} [map] @param {object} [env]
 * @param {(line: string) => void} [report]
 */
export function learnModelArg(learn, host, map = {}, env = {}, report = (_line) => {}) {
  if (host !== 'claude' && host !== 'openclaude' && host !== 'antigravity') return null;
  const { model, from } = learnModel(learn, map, env, host);
  if (from === 'off' || from === 'n/a') return null;
  if (!model) return LEARN_SESSION;
  if (LEARN_MODEL_RE.test(model)) return model;
  report(`[geneseed] WARN: the learn model ${JSON.stringify(model)} cannot ride in a hook command line `
    + '(letters, digits and . _ - : / @ only): learning uses your default model instead.\n');
  return LEARN_SESSION;
}

/**
 * `_build_global._claude_wire_py` — the files the Claude-shaped emits do NOT own: the
 * CLAUDE.md/AGENTS.md managed block and settings(.local).json.
 *
 * Everything the render half wrote, it wrote wholesale. Everything here reconciles
 * Geneseed's claim with content it did not write. The return value is `managed`, the claim
 * set `bin/build-driver.mjs` records in the manifest so every teardown path unwires what was wired
 * — which is why WIRE must precede MANIFEST, and why `managed` travels back rather than
 * being recomputed.
 *
 * `preambleExclude` arrives decided and is NOT derived here. `bin/build-driver.mjs` computes
 * it from the Claude config dir it resolved, and the suite redirects that at a sandbox.
 * Resolving `~/.claude` on this side would write the developer's REAL CLAUDE.md path into a
 * test's exclude list and suppress it. Third phase running that a name had to travel rather than be re-derived
 * (`STRUCTURE` at P2d, `capabilityLinkRe` at P2e); this one edits a file the user co-owns.
 *
 * `GENESEED_STACK_GLOBAL` is read from the environment on BOTH sides — the child inherits
 * `process.env`, so the opt-out reaches here without travelling in the job. `isTruthy` is
 * not needed for it: an env var is always a string, so `''` is the only falsy value.
 */
function claudeWire(job, claudeMdText, hasAgentText, doctrines = null, excludeRules = [],
  gates = {}) {
  phaseLog('WIRE');
  const { cfgDir, claudeMd, scope, host, oldManaged, preambleExclude, hookOpts } = job;
  const old = oldManaged && typeof oldManaged === 'object' && !Array.isArray(oldManaged)
    ? oldManaged : {};
  const isBob = host === 'bob';
  const managed = {};

  // CLAUDE.md — Claude auto-loads it by location; merge as a delimited block so any user
  // prose around it survives. `claudeMdText` is the render half's product; it is null
  // exactly when no block is to be written.
  // Exception — Bob GLOBAL: Bob never auto-loads a global ~/.bob/AGENTS.md, so a global
  // copy is pure disk weight; none is written, and a re-emit self-heals the one an older
  // install carries.
  if (claudeMdText !== null) {
    managedBlockWrite(claudeMd, claudeMdText);
    // No sticky "whole" flag: teardown always excises the block and deletes the file only
    // when nothing else remains — a whole-file delete would eat prose the user added AFTER
    // Geneseed created the file.
    //
    // Relative path with '/' separators. An identical pair is '.' where
    // `path.relative` answers '', the same guard `lawsPrefix` needs
    // above — unreachable here (CLAUDE.md is a file, cfgDir a directory, so the pair is
    // never identical) and spelled anyway, because the two call sites are 400 lines apart
    // and only one of them is obviously safe.
    const rel = relPosix(cfgDir, claudeMd) || '.';
    managed.claude_md = { rel };
    // A carrier that MOVED (Antigravity's project carrier left the root AGENTS.md for
    // `.agents/AGENTS.md`, D14): the block an earlier emit wrote at the old path is taken out, the
    // user's text around it kept. Not while another install there still claims that file (Bob's
    // root AGENTS.md): the block is then its preamble too, and Bob's own next emit rewrites it.
    const oldRel = get(isDict(get(old, 'claude_md')) ? get(old, 'claude_md') : {}, 'rel');
    if (typeof oldRel === 'string' && oldRel && oldRel !== rel) {
      const was = path.resolve(cfgDir, oldRel);
      if (!carrierClaimedElsewhere(cfgDir, was)) managedBlockRemove(was);
    }
  } else if (isBob && scope === 'global' && isTruthy(get(old, 'claude_md'))) {
    const oldCm = isDict(get(old, 'claude_md')) ? get(old, 'claude_md') : {};
    // `path.resolve` is applied to a path already built from an absolute cfgDir.
    const victim = path.resolve(cfgDir, get(oldCm, 'rel') || path.basename(claudeMd));
    managedBlockRemove(victim);
  }

  // Antigravity wires nothing into a settings file: its hooks live in `<cfgDir>/hooks.json`, as the
  // one entry `"geneseed"` (`mergeAntigravityHooks`, which `mergeClaudeSettings` routes to). The
  // file is recorded, so `settingsFile` (js/hosts/hosts.mjs) sends uninstall, deactivate,
  // reactivate and the driver's VERIFY to it, and none of them makes a `settings.json`. It is never
  // an owned file: the global one, `~/.gemini/config/hooks.json`, exists before any install. None
  // of the settings keys below (env, listing, excludes) has a meaning there.
  if (host === 'antigravity') {
    managed.settings_file = 'hooks.json';
    // The learn model rides in the Stop hook's argv, as on Claude (O13); the hook derives agy's command from it.
    const agyLearn = learnModelArg(gates.learn, host, loadTierMap(cfgDir, () => {}), process.env,
      (line) => process.stderr.write(line));
    const [, claims] = mergeClaudeSettings(path.join(cfgDir, managed.settings_file),
      get(old, 'settings_hooks'), hookOpts, doctrines, excludeRules, host, cfgDir, { ...gates, learnModel: agyLearn });
    managed.settings_hooks = claims;
    const agyCommand = learnCommandFor(host, agyLearn);
    if (agyCommand) managed.learn_command = agyCommand;
    return managed;
  }

  // Hooks embed machine-absolute paths. At PROJECT scope for Claude and OpenClaude they go
  // into settings.local.json — the personal, untracked file — never the team-shared
  // settings.json, which would hand every teammate failing hooks pointing at this machine's
  // node and this machine's checkout. (Bob documents no local variant, so it keeps
  // settings.json.)
  // Bob GLOBAL: its hooks doc puts the global file at `~/.bob/settings/settings.json`
  // (nested), where an older emit wrote `~/.bob/settings.json`; the `oldSf !==
  // settingsName` branch below unwires the old file, so a re-emit migrates. Bob's project
  // file stays `.bob/settings.json`.
  const settingsName = scope === 'project' && !isBob ? 'settings.local.json'
    : isBob && scope === 'global' ? path.join('settings', 'settings.json') : 'settings.json';
  const settingsPath = path.join(cfgDir, settingsName);
  mkdirSync(path.dirname(settingsPath), { recursive: true });
  managed.settings_file = settingsName;
  // Migration: an older install wired hooks/excludes into a different file — unwire the
  // recorded claims there, or they linger (and run) forever.
  const oldSf = get(old, 'settings_file') || 'settings.json';
  if (oldSf !== settingsName) {
    unwireClaudeSettings(path.join(cfgDir, oldSf), get(old, 'settings_hooks') || [], cfgDir);
    unwireClaudeExcludes(path.join(cfgDir, oldSf), get(old, 'settings_excludes') || []);
    unwireClaudeEnv(path.join(cfgDir, oldSf), get(old, 'settings_env'));
    unwireClaudeListing(path.join(cfgDir, oldSf), get(old, 'settings_listing'));
    unwireClaudeListing(path.join(cfgDir, oldSf), get(old, 'settings_memory'));
  }
  // The merge prunes recorded groups that are no longer canonical and returns the
  // COMPLETE current claim set — store it as-is; unioning with prior would resurrect the
  // stale claims.
  // `doctrines` decides whether the git-gate group is part of the canonical claim set. It
  // travels from `cfg` rather than being re-read off the deployment: this is the emit that
  // DECIDES the install's packs, so the marker on disk is still the previous build's.
  // The learn model rides in the learn hook's own argv (O13), never in the settings `env`: see
  // js/hosts/learn-command.mjs for why. The command it gives is recorded, for status and doctor.
  const learnArg = learnModelArg(gates.learn, host, loadTierMap(cfgDir, () => {}), process.env,
    (line) => process.stderr.write(line));
  const [, managedHooks] = mergeClaudeSettings(
    settingsPath, oldSf === settingsName ? get(old, 'settings_hooks') : null, hookOpts,
    doctrines, excludeRules, host, cfgDir, { ...gates, learnModel: learnArg },
  );
  managed.settings_hooks = managedHooks;
  const learnCommand = learnCommandFor(host, learnArg);
  if (learnCommand) managed.learn_command = learnCommand;
  // The subagent depth cap, Claude Code only (`CLAUDE_ENV` says why). The record is what this
  // install wrote, prior plus new, so uninstall never takes a key the user set themselves.
  if (host === 'claude' || host === 'openclaude') {
    // Claude only for the depth cap. The record is what Geneseed owns on file after the merge
    // (`wireClaudeEnv`'s replace-if-ours form): an older build's `GENESEED_LLM` is in it, and since no key here
    // names it any more, the reconcile removes it while it still holds that value. A value the user set stays.
    const priorEnv = oldSf === settingsName && isDict(get(old, 'settings_env')) ? old.settings_env : {};
    /** @type {Record<string, string>} */
    const want = host === 'claude' ? { ...CLAUDE_ENV } : {};
    const env = wireClaudeEnv(settingsPath, want, priorEnv);
    if (Object.keys(env).length) managed.settings_env = env;
  }
  if (host === 'claude') {
    // ONE MEMORY HOME (CLAUDE_MEMORY). Claude Code's own auto memory is a second writer beside the
    // Reliquary: every session wrote both stores and loaded both indexes (about 3k tokens for its
    // MEMORY.md alone), and the facts drifted apart. So the install turns it off, recorded like the
    // listing keys: a `false` the user set is theirs and stays unrecorded, and uninstall or
    // deactivate removes ours while it still holds that value, which turns Claude's memory back on.
    const priorMemory = oldSf === settingsName && isDict(get(old, 'settings_memory')) ? old.settings_memory : {};
    const memory = wireClaudeListing(settingsPath, CLAUDE_MEMORY, priorMemory, 'native-memory');
    if (Object.keys(memory).length) managed.settings_memory = memory;
    // The skill-listing budget of `--context-window` (`CONTEXT_WINDOWS` says why and why Claude
    // Code only). The record is what this install owns on file, so a value can change on a rebuild.
    const priorListing = oldSf === settingsName && isDict(get(old, 'settings_listing')) ? old.settings_listing : {};
    // A project emit leaves a key the user-level settings already set to that level
    // (`userListingKeys`, js/build/driver.mjs): a project value would undercut it.
    const wantListing = Object.fromEntries(Object.entries(CONTEXT_WINDOWS[gates.contextWindow] ?? {})
      .filter(([k]) => !(job.userListing ?? []).includes(k)));
    const listing = wireClaudeListing(settingsPath, wantListing, priorListing);
    if (Object.keys(listing).length) managed.settings_listing = listing;
    // Said once, the first time this install writes the keys: an install older than the option
    // reads as 200k, and on a 1M machine that is a choice its owner should see being made.
    if (!Object.keys(priorListing).length && Object.keys(listing).length) {
      process.stdout.write(`[geneseed] skill listing: wrote ${Object.entries(listing).map(([k, v]) => `${k} ${v}`)
        .join(', ')} into ${settingsName} for a ${gates.contextWindow} context window; `
        + `${gates.contextWindow === '1m' ? 'for a 200k-token model, rebuild with --context-window 200k'
          : 'on a 1M-token model, rebuild with --context-window 1m'}.\n`);
    }
  }

  // Project-bypasses-global (Claude and OpenClaude): a PROJECT install suppresses the GLOBAL
  // ~/.claude/CLAUDE.md (or ~/.openclaude/CLAUDE.md) while cwd is this repo, via the shared
  // claudeMdExcludes dialect.
  // Written only when this run actually emitted the project's own preamble (never
  // suppress with no replacement); GENESEED_STACK_GLOBAL=1 opts out, and a re-emit with
  // it set strips a prior exclude. Bob never gets one: its bypass is the same-named
  // workspace rules file.
  const priorRaw = get(old, 'settings_excludes');
  const priorExcl = Array.isArray(priorRaw) ? priorRaw : [];
  if (scope === 'project' && hasAgentText && preambleExclude) {
    const wantExcl = [preambleExclude];
    if (process.env.GENESEED_STACK_GLOBAL) {
      unwireClaudeExcludes(settingsPath, wantExcl);
      managed.settings_excludes = [];
    } else {
      const addedExcl = wireClaudeExcludes(settingsPath, wantExcl);
      // Claim only what Geneseed itself wired (prior + newly added) — folding `wantExcl`
      // in unconditionally would claim a user's own pre-existing exclude, and uninstall
      // would then strip it. The default `Array.sort` orders strings by code
      // unit, which is the order wanted, so no comparator is passed.
      managed.settings_excludes = [...new Set([...priorExcl, ...addedExcl])].sort();
    }
  } else if (priorExcl.length && isBob) {
    // Self-heal older Bob installs: earlier versions wrote the global AGENTS.md into
    // claudeMdExcludes here. The key is Claude-only and its Bob semantics are unknown, so
    // a re-emit removes it instead of carrying it forward.
    unwireClaudeExcludes(settingsPath, priorExcl);
  } else if (priorExcl.length) {
    managed.settings_excludes = priorExcl;
  }
  return managed;
}

