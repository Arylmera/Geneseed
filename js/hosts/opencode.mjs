/**
 * The OpenCode-native extras, in Node — everything `emit_opencode` writes beyond the
 * agents and skills that `js/hosts/native.mjs` already owns.
 *
 * A translation of the second half of `_build_emit.py`: the branded and curated colour
 * themes, the opt-in primary agent, the opt-in slash-command layer plus the always-on
 * `/ponytail` switch, the verbatim plugin and workflow copies, and the git-ignored
 * `agent-overrides.json` stub with its staleness notice.
 *
 * WHY THIS IS THE UNIT THAT SETTLES JSON. `jsonDumps` shipped string-only on purpose,
 * because nothing on the Node side wrote a JSON *container* yet and its signature would
 * have been a guess. This is that code. Measured across all 27 `json.dumps` call sites in
 * the generator, the render half needs exactly two container shapes — `indent=2`, and
 * `indent=2, ensure_ascii=False` — and both are `jsonDumpsIndent`, because passing an
 * indent is what switches Python's separators to the ones `JSON.stringify` already uses.
 *
 * TWO STREAMS, AND THE SPLIT IS NOT TIDY. `_warn_if_overrides_stale` prints to STDOUT
 * while every warning in `js/hosts/native.mjs` goes to stderr. That is the Python's own
 * inconsistency and it is reproduced, not corrected: `tests/unit/agent_overrides.test.mjs`
 * pins the stale notice to stdout. It is safe because this is the generator's CLI, which
 * prints progress to stdout by design — unlike a hook path, where a stray stdout byte
 * silently disarms a blocking gate.
 */
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { writeText, readText, copyFile } from '../lib/fs.mjs';
import { jsonDumps, jsonDumpsIndent, parseJson } from '../lib/json.mjs';
import { comparePaths } from '../lib/paths.mjs';
import { sourceReleaseVersion } from '../build/version.mjs';
import { aliasDescription, aliasesOf, kitMembers, loadKits } from '../build/source.mjs';
import { lstripNewlines } from '../lib/managed-block-file.mjs';
import { writesAlias } from './reserved-names.mjs';
import {
  firstBlockquote, isUserInvokedOnly, skillDescription, stripSkillBodyLinks, pointSideFiles,
  pushOverrideLines,
} from './native.mjs';

// Re-exported for `js/web/api.mjs` and the tests, which import it from here.
export { sourceReleaseVersion };

/** ANSI colour-name -> integer (0-7). Mirrors `_build_emit._ANSI`. */
const ANSI = {
  black: 0, red: 1, green: 2, yellow: 3, blue: 4, magenta: 5, cyan: 6, white: 7,
};

/**
 * `_build_emit._SLOT_ROLE` — OpenCode theme slot -> palette role.
 *
 * KEY ORDER IS OUTPUT. `_color_theme_json` builds its dict by iterating this map, and the
 * emitted JSON preserves insertion order in both languages, so a reordering here is a
 * byte-level diff in ten shipped theme files.
 */
const SLOT_ROLE = {
  primary: 'accent', secondary: 'secondary', accent: 'accent',
  error: 'err', warning: 'warn', success: 'ok', info: 'accent',
  text: 'fg', textMuted: 'fgMuted',
  background: 'bg', backgroundPanel: 'bgPanel', backgroundElement: 'bgElement',
  border: 'border', borderActive: 'accent', borderSubtle: 'border',
  diffAdded: 'ok', diffRemoved: 'err', diffContext: 'fgMuted',
  diffHunkHeader: 'accent', diffHighlightAdded: 'ok', diffHighlightRemoved: 'err',
  diffAddedBg: 'addBg', diffRemovedBg: 'delBg', diffContextBg: 'bgPanel',
  diffLineNumber: 'fgMuted', diffAddedLineNumberBg: 'addBg', diffRemovedLineNumberBg: 'delBg',
  markdownText: 'fg', markdownHeading: 'accent', markdownLink: 'secondary',
  markdownLinkText: 'accent', markdownCode: 'ok', markdownBlockQuote: 'fgMuted',
  markdownEmph: 'warn', markdownStrong: 'warn', markdownHorizontalRule: 'border',
  markdownListItem: 'accent', markdownListEnumeration: 'accent', markdownImage: 'secondary',
  markdownImageText: 'accent', markdownCodeBlock: 'bgElement',
  syntaxComment: 'comment', syntaxKeyword: 'kw', syntaxFunction: 'fn',
  syntaxVariable: 'fg', syntaxString: 'str', syntaxNumber: 'num',
  syntaxType: 'type', syntaxOperator: 'kw', syntaxPunctuation: 'fgMuted',
};

/** Slots that become the terminal default in the transparent flavour. */
const TRANSPARENT_NONE = new Set([
  'background', 'backgroundPanel', 'backgroundElement', 'diffContextBg', 'markdownCodeBlock',
]);

/** Mirrors `_build_emit.AGENT_OVERRIDES_STUB`. Key order is emitted order. */
const AGENT_OVERRIDES_STUB = {
  _comment: (
    'Per-agent OpenCode overrides. EMPTY = every agent inherits OpenCode\'s current '
    + 'model as-is (the default — nothing changes). Add entries keyed by agent name; '
    + 'supported keys: model, temperature, variant (reasoning effort, e.g. "high"), '
    + 'steps (max tool-iterations — a runaway-loop cap). e.g. '
    + '"reviewer": {"model": "anthropic/claude-haiku-4-5", "temperature": 0.1, '
    + '"variant": "high", "steps": 20}. '
    + 'Tiers (build with --tiers auto): "tiers": {"standard": "<model>", "light": "<model>"} '
    + 'names the model each tier runs on (OpenCode: provider/model); a tier you leave out gets its host default '
    + '(Claude Code: sonnet and haiku; OpenCode and OpenClaude inherit), an empty value means inherit, strong is '
    + 'always the session model. The console\'s Models page sets these. A '
    + 'per-agent entry in "agents" wins over its tier. '
    + 'Host-specific; git-ignored. A future TUI screen edits this — rebuild to apply.'
  ),
  agents: {},
};

/**
 * `_build_emit.COMMAND_SET` — the hot skills worth a one-keystroke trigger, as command name ->
 * skill name. A map, not a list, because the two can differ: `code-review` became
 * `geneseed-code-review` (so it no longer shadows a host built-in) while the command stays
 * `/code-review`. As a list the renamed entry missed its skill and was dropped in silence, so a
 * missing skill is now a thrown error in `writeCommandLayer`.
 */
export const COMMAND_SET = {
  commit: 'commit', plan: 'plan', 'code-review': 'geneseed-code-review',
  'review-response': 'review-response', land: 'land', debug: 'debug', research: 'research',
};

/** Mirrors `_build_emit.PONYTAIL_COMMAND_BODY`. */
export const PONYTAIL_COMMAND_BODY =
  'Ponytail level requested: $ARGUMENTS\n\n'
  + 'The geneseed-ponytail plugin records this level and, from your next turn, appends '
  + 'the matching "laziest solution that works" ruleset to your system prompt — honour '
  + 'it going forward, not just this message. An empty argument means `full`; `off` '
  + 'disables ponytail. Acknowledge the new level in one line, then continue.\n';

/** `_build_emit._truthy_env`. */
function truthyEnv(name) {
  // `str.lower()` and `toLowerCase()` disagree on a few code points (dotted/dotless I
  // among them); the accepted values are ASCII, so the sets coincide here.
  return ['1', 'on', 'true', 'yes'].includes((process.env[name] || '').toLowerCase());
}

const GRAY = 8;
const GREEN = 2;
const RED = 1;
const YEL = 3;
const MAG = 5;
const NONE = 'none';

/**
 * `_build_emit._theme_json`'s role -> value map, one entry per `PALETTE_ROLES` member (19 —
 * not the 17 the plan that asked for this derivation guessed; logged as a wrong-plan-claim
 * row). `acc` is the one theme-tinted value; `fn` and `type` happen to share it today but are
 * kept as their own role entries rather than aliased to `accent`, since nothing requires a
 * future theme to tint them together.
 *
 * ONE SLOT IS NOT A PURE FUNCTION OF ITS ROLE, and folding it in here would be wrong rather
 * than tidy: `syntaxPunctuation` carries role `fgMuted`, the same role as `textMuted`,
 * `diffContext`, `diffLineNumber` and `markdownBlockQuote` — all four of which render GRAY —
 * but `syntaxPunctuation` alone has always rendered NONE. A real asymmetry this theme has
 * shipped with, reproduced below as a one-slot override rather than smoothed away, the same
 * pattern `colorThemeJson` already uses for its own `TRANSPARENT_NONE` slots.
 */
const roleAnsi = (acc) => ({
  accent: acc, secondary: MAG, err: RED, warn: YEL, ok: GREEN,
  fg: NONE, fgMuted: GRAY, border: GRAY,
  bg: NONE, bgPanel: NONE, bgElement: NONE, addBg: NONE, delBg: NONE,
  comment: GRAY, kw: MAG, fn: acc, str: GREEN, num: MAG, type: acc,
});

/** The one slot `roleAnsi`'s role lookup gets wrong on its own — forced to NONE after. */
const THEME_JSON_NONE_OVERRIDE = new Set(['syntaxPunctuation']);

/** `_build_emit._theme_json` — a COMPLETE terminal-native theme tinted by ACCENT. */
export function themeJson(theme) {
  const raw = theme && theme.ACCENT !== undefined ? theme.ACCENT : 'cyan';
  const key = String(raw).toLowerCase();
  const acc = Object.hasOwn(ANSI, key) ? ANSI[key] : 6;
  const roles = roleAnsi(acc);
  const t = {};
  for (const [slot, role] of Object.entries(SLOT_ROLE)) {
    t[slot] = THEME_JSON_NONE_OVERRIDE.has(slot) ? NONE : roles[role];
  }
  return { $schema: 'https://opencode.ai/theme.json', theme: t };
}

/**
 * `_build_emit._write_theme` — `<themes_dir>/geneseed-<theme>.json`.
 *
 * `claim` — the same `claimer` closure the native layer and command writers share (see
 * `writePrimaryAgent`'s docblock). Without it a user's own same-named theme file was
 * overwritten and recorded in `owned`, so uninstall deleted it next. Default: claim
 * everything, for a caller with no manifest to consult. Returns `null`, not the dest,
 * when the claim is refused — so the caller does not push a non-write into `owned`.
 */
export function writeTheme(themesDir, themeName, theme, claim = (_dest) => true) {
  const dest = path.join(themesDir, `geneseed-${themeName}.json`);
  if (!claim(dest)) return null;
  mkdirSync(themesDir, { recursive: true });
  writeText(dest, `${jsonDumpsIndent(themeJson(theme))}\n`);
  return dest;
}

/**
 * `_build_emit._PALETTE_ROLES` — every role some slot reads, as a set.
 *
 * Derived from `SLOT_ROLE` rather than listed, exactly as the Python derives it from
 * `_SLOT_ROLE.values()`: a second literal list would be a second thing to keep in agreement,
 * and `harness theme` prints the roles a user's palette is MISSING, so a drift between the
 * two would refuse a complete palette or accept an incomplete one.
 */
export const PALETTE_ROLES = new Set(Object.values(SLOT_ROLE));

/** `_build_emit._color_theme_json`. */
export function colorThemeJson(palette, transparent) {
  const t = {};
  for (const [slot, role] of Object.entries(SLOT_ROLE)) {
    if (transparent && TRANSPARENT_NONE.has(slot)) {
      t[slot] = 'none';
      continue;
    }
    // `palette[role]` is a plain subscript in Python: a palette missing a role raises
    // KeyError and aborts the emit. A bare JS lookup would yield undefined, which
    // JSON.stringify DROPS — silently emitting a theme with missing slots.
    if (!Object.hasOwn(palette, role)) {
      throw new Error(`palette has no role '${role}' (slot '${slot}')`);
    }
    t[slot] = palette[role];
  }
  return { $schema: 'https://opencode.ai/theme.json', theme: t };
}

/** `_build_emit.color_theme_files` — shipped sources, `_`-prefixed scaffolds excluded. */
export function colorThemeFiles(cfg) {
  if (!existsSync(cfg.colorThemes) || !statSync(cfg.colorThemes).isDirectory()) return [];
  return readdirSync(cfg.colorThemes)
    .filter((n) => n.endsWith('.json') && !n.startsWith('_'))
    .map((n) => path.join(cfg.colorThemes, n))
    .sort(comparePaths);
}

/** `_build_emit._write_color_themes` — each curated palette in both flavours. `claim` — see `writeTheme`. */
export function writeColorThemes(cfg, themesDir, claim = (_dest) => true) {
  mkdirSync(themesDir, { recursive: true });
  const written = [];
  for (const src of colorThemeFiles(cfg)) {
    const spec = parseJson(readText(src));
    const palette = spec.palette;
    for (const [flavour, transparent] of [['solid', false], ['transparent', true]]) {
      const dest = path.join(themesDir, `geneseed-${spec.name}-${flavour}.json`);
      if (!claim(dest)) continue;
      writeText(dest, `${jsonDumpsIndent(colorThemeJson(palette, transparent))}\n`);
      written.push(dest);
    }
  }
  return written;
}

/** `_build_emit._load_agent_overrides`'s sibling: has this install's stub gone stale? */
function warnIfOverridesStale(cfg, dest) {
  let data;
  try {
    data = parseJson(readText(dest));
  } catch {
    return;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  // Python's `not data.get("agents")` — an EMPTY override map is never worth flagging,
  // drift or not.
  const agents = data.agents;
  if (!agents || (typeof agents === 'object' && Object.keys(agents).length === 0)) return;
  const stamped = data._version;
  const current = sourceReleaseVersion(cfg);
  if (stamped !== current) {
    // STDOUT, matching the Python. See the module header: not a hook path.
    process.stdout.write('[geneseed] agent-overrides.json was written for Geneseed '
      + `${typeof stamped === 'string' && stamped ? stamped : 'unknown version'}, `
      + `current is ${current} — review your overrides against the updated `
      + 'agent specs\n');
  }
}

/** `_build_emit.ensure_agent_overrides_stub` — drop once, never overwrite. */
export function ensureAgentOverridesStub(cfg, base) {
  const dest = path.join(base, 'agent-overrides.json');
  if (existsSync(dest)) {
    warnIfOverridesStale(cfg, dest);
    return;
  }
  // `dict(AGENT_OVERRIDES_STUB)` then `stub["_version"] = ...` — a shallow copy with the
  // new key appended LAST, which is the order it is written in.
  const stub = { ...AGENT_OVERRIDES_STUB, _version: sourceReleaseVersion(cfg) };
  writeText(dest, `${jsonDumpsIndent(stub, { ensureAscii: false })}\n`);
}

/**
 * `_build_emit._write_primary_agent` — the opt-in `mode: primary` orchestrator.
 *
 * `claim` is `claimer`'s closure from `js/hosts/native.mjs`, and this and the two command
 * writers below take it for the reason `writeNativeLayer` does: their paths are pushed into
 * `owned`, and uninstall deletes what `owned` names — so writing over a user's own
 * `command/commit.md` without the check made uninstall delete it. Default: claim everything,
 * for a caller with no manifest to consult.
 */
export function writePrimaryAgent(cfg, agentsDir, overrides, claim = (_dest) => true) {
  if (!truthyEnv('GENESEED_PRIMARY') || !existsSync(cfg.primaryAgentSrc)
      || !statSync(cfg.primaryAgentSrc).isFile()) {
    return null;
  }
  const body = lstripNewlines(readText(cfg.primaryAgentSrc));
  const desc = 'Primary orchestrator — works by the harness Rules and delegates to the '
    + 'capability subagents.';
  const fm = [`description: ${jsonDumps(desc)}`, 'mode: primary', 'color: primary'];
  const ov = (Object.hasOwn(overrides, 'orchestrator')
    && overrides.orchestrator) || {};
  pushOverrideLines(fm, ov);
  const dest = path.join(agentsDir, 'orchestrator.md');
  if (!claim(dest)) return null;
  mkdirSync(path.dirname(dest), { recursive: true });
  writeText(dest, `---\n${fm.join('\n')}\n---\n\n${body}`);
  return dest;
}

/**
 * The top-level skills of `items` (`src/skills/<stem>.md`, no `_` partials) as ordered
 * `[stem, text]` pairs — the one parse both command writers below share.
 */
function topLevelSkills(cfg, items) {
  /** @type {[string, string][]} */
  const found = [];
  for (const { text, src } of items) {
    if (text === null) continue;
    const sp = path.relative(cfg.src, src).split(path.sep);
    if (sp.length === 2 && sp[0] === 'skills' && sp[1].endsWith('.md')
        && !sp[1].startsWith('_')) {
      found.push([sp[1].slice(0, -3), text]);
    }
  }
  return found;
}

/** Both command writers' default `skillDirOf`: the skill's own directory beside `commandDir`. */
const siblingSkillDir = (commandDir) => (n) =>
  path.join(path.dirname(commandDir), 'skills', n).split(path.sep).join('/');

/** A command has no base directory, so a side-file pointer names the skill's own. */
function commandBody(text, stem, skillDir) {
  return stripSkillBodyLinks(pointSideFiles(lstripNewlines(text), stem, skillDir));
}

function writeCommandFile(dest, desc, body) {
  mkdirSync(path.dirname(dest), { recursive: true });
  writeText(dest, `---\ndescription: ${jsonDumps(desc)}\n---\n\n${body}`);
}

/** Every skill of a kit this build left OFF: not in `items`, and no error. */
function offKitSkills(cfg) {
  const kits = loadKits(cfg.src);
  return kitMembers(new Map([...kits].filter(([k]) => !(cfg.kits ?? []).includes(k)))).skills;
}

/** `_build_emit._write_command_layer` — the opt-in /slash commands. */
export function writeCommandLayer(cfg, items, commandDir, claim = (_dest) => true,
  skillDirOf = siblingSkillDir(commandDir)) {
  if (!truthyEnv('GENESEED_COMMANDS')) return [];
  const byName = new Map(topLevelSkills(cfg, items));
  const written = [];
  for (const [name, skill] of Object.entries(COMMAND_SET)) {
    // A command runs a skill; `--exclude-skills` took that skill out, so the command goes too.
    if ((cfg.excludeSkills ?? []).includes(skill)) continue;
    const text = byName.get(skill);
    // A skill of a kit that is off is not in `items`: its command goes with it, as for an exclusion.
    if (text === undefined && offKitSkills(cfg).has(skill)) continue;
    if (text === undefined) {
      throw new Error(`COMMAND_SET: /${name} runs skill '${skill}', which src/skills/ does not have`);
    }
    const dest = path.join(commandDir, `${name}.md`);
    if (!claim(dest)) continue;
    const desc = firstBlockquote(text);
    writeCommandFile(dest, desc, commandBody(text, skill, skillDirOf(skill)));
    written.push(dest);
  }
  return written;
}

/**
 * A merged skill's OLD names as `/alias` commands — OpenCode's form of the user-only alias
 * skill `writeNativeLayer` writes for the Claude dialect. A command, not a skill, because
 * OpenCode has no user-only skill: an alias skill would sit in the model's catalogue as a
 * second copy of its target. UNCONDITIONAL, unlike the `GENESEED_COMMANDS` set — an old name
 * that only works behind an opt-in is a name that broke. Read off the already-filtered
 * `items`, so excluding the target drops its aliases.
 *
 * `alsoUserOnly` (Bob host-compat O2/R1): Bob's skills page documents no model-invocation
 * key either, so a genuinely user-only skill (not just an alias) needs the same treatment —
 * `writeNativeLayer({ bobDialect: true })` already skipped its SKILL.md, and this is the one
 * place left to give `/<stem>` a home. Default `false`: OpenCode's own call site leaves this
 * off, because a real user-only skill there is handled by `permission.skill` deny instead
 * (Task 4) — it keeps its SKILL.md and does not need a second, command-shaped copy.
 */
export function writeAliasCommands(cfg, items, commandDir, claim = (_dest) => true,
  skillDirOf = siblingSkillDir(commandDir), alsoUserOnly = false, host = 'opencode') {
  const written = [];
  for (const [stem, text] of topLevelSkills(cfg, items)) {
    const body = commandBody(text, stem, skillDirOf(stem));
    // An alias the host keeps for itself is not written there (`writesAlias`).
    const aliases = aliasesOf(text).filter((a) => writesAlias(host, a));
    const names = alsoUserOnly && isUserInvokedOnly(text) ? [...aliases, stem] : aliases;
    for (const name of names) {
      const dest = path.join(commandDir, `${name}.md`);
      if (!claim(dest)) continue;
      writeCommandFile(dest, name === stem ? skillDescription(text, stem, cfg.src) : aliasDescription(stem, text), body);
      written.push(dest);
    }
  }
  return written;
}

/** `_build_emit._write_ponytail_command` — registered UNCONDITIONALLY; null when the user's. */
export function writePonytailCommand(commandDir, claim = (_dest) => true) {
  const dest = path.join(commandDir, 'ponytail.md');
  if (!claim(dest)) return null;
  mkdirSync(path.dirname(dest), { recursive: true });
  const desc = 'Set the ponytail minimal-code level for the session: lite | full | ultra | off';
  writeText(dest, `---\ndescription: ${jsonDumps(desc)}\n---\n\n${PONYTAIL_COMMAND_BODY}`);
  return dest;
}

/**
 * `_copy_plugins` / `_copy_workflows` — maintained files, copied verbatim (copy2, so LF).
 *
 * `claim` — see `writeTheme`. A file the claim refuses is skipped: not copied, not counted,
 * not pushed into `owned`, exactly as a declined native-layer write is.
 */
function copyJsDir(srcDir, dst, owned, prefix, claim = (_dest) => true, skip = new Set()) {
  let n = 0;
  if (existsSync(srcDir) && statSync(srcDir).isDirectory()) {
    mkdirSync(dst, { recursive: true });
    const files = readdirSync(srcDir)
      .filter((name) => name.endsWith('.js') && !skip.has(name.slice(0, -'.js'.length)))
      .map((name) => path.join(srcDir, name))
      .sort(comparePaths);
    for (const js of files) {
      const dest = path.join(dst, path.basename(js));
      if (!claim(dest)) continue;
      copyFile(js, dest);
      if (owned !== null && owned !== undefined) owned.push(`${prefix}/${path.basename(js)}`);
      n += 1;
    }
  }
  return n;
}

/** `_build_emit._copy_plugins`. */
export function copyPlugins(cfg, dst, owned = null, claim = (_dest) => true) {
  return copyJsDir(cfg.pluginSrc, dst, owned, 'plugins', claim);
}

/**
 * `_build_emit._copy_workflows`. A workflow a kit claims (`workflows` in its manifest) is copied
 * only with that kit on: it seats the kit's agents, which a kit-off install does not have. Not
 * copied, it is not owned either, so the prune removes it from an install whose kit went off.
 */
export function copyWorkflows(cfg, dst, owned = null, claim = (_dest) => true) {
  const off = kitMembers(new Map([...loadKits(cfg.src)].filter(([k]) => !(cfg.kits ?? []).includes(k)))).workflows;
  return copyJsDir(cfg.workflowSrc, dst, owned, 'workflows', claim, off);
}
