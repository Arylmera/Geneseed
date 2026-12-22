/**
 * The host-native layer, in Node — where RENDER stops being pure.
 *
 * A faithful translation of `_build_emit._write_native_layer` and the frontmatter
 * builders it dispatches to. Capability specs become host-native subagents and skills:
 * one agent dialect per host family (OpenCode / Claude Code), vendored skill folders copied
 * through verbatim, authoring templates shipped flat.
 *
 * WHY THIS IS THE HARD HALF. `js/build/render.mjs` is a pure function of `src/` and `themes/`;
 * this file is not, in three separate ways, and each one is a place a port can be subtly
 * wrong while looking right:
 *
 *   1. The frontmatter depends on the USER's `agent-overrides.json`, read out of the emit
 *      target. So the output is a function of the machine it runs on.
 *   2. Claim-on-create decides which files get written AT ALL: a target that already
 *      exists and was not in the previous manifest belongs to the user, and is skipped
 *      with a warning. So the output is a function of what is already on disk.
 *   3. Two agent dialects diverge inside one loop, on the same filenames.
 *
 * None of the three is reachable from the golden harness's happy path: golden emits into
 * a fresh tree with an empty overrides stub. `tests/unit/user_files.test.mjs` drives
 * claim-on-create over the states a clean fixture cannot produce, and asserts the written
 * tree, the return value AND the warning stream.
 *
 * NOTHING HERE MAY WRITE TO STDOUT. Python's warnings all go to stderr, and the emitted
 * hook gates signal by printing JSON on stdout — a stray byte from a library on that path
 * turns a blocking gate into a silently permissive one (see the P0 notes in the spec).
 * Warnings go through `warn()` below, which is stderr, always.
 */
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { writeText, copyFile, readText } from '../lib/fs.mjs';
import { jsonDumps, parseJson, formatValue, formatRepr, isTruthy, isDict } from '../lib/json.mjs';
import { relPosix } from '../lib/text.mjs';
import { DEFAULT_LEARN, LEARN_CHOICES, aliasDescription, aliasesOf, skillDescriptions } from '../build/source.mjs';
import { resolvePath } from './hosts.mjs';
import { claimLeaf, ownedState } from './owned.mjs';
// `lstripNewlines` on spec bodies is a no-op on every input the generator produces today
// (measured: no file under `src/` and no rendered spec in any theme begins with a newline), so
// mutating it away leaves the parity gate green — correctly, there is no reachable behaviour to
// detect. Kept because a spec author adding a leading blank line is one commit from needing it.
import { lstripNewlines } from '../lib/managed-block-file.mjs';
import { writesAlias } from './reserved-names.mjs';

/** What a folder skill writes where it needs its own directory — see `writeNativeLayer`. */
const SKILL_DIR_PLACEHOLDER = '<this-skill-directory>';

/** Mirrors `_build_core.VENDORED_SKILL_DIRS`. */
export const VENDORED_SKILL_DIRS = new Set(['react-view-transitions', 'daydream', 'token-report', 'explain-changes', 'diagram-design']);

/**
 * `PurePath(rel).parts` — split on EITHER separator, empties dropped.
 *
 * `'skills/x/'.split('/')` carries a trailing `''` that `Path` does not have, and the two
 * vendored predicates below are `len(parts) >= 2` tests where that would matter.
 */
const pathParts = (rel) => rel.split(/[\\/]+/).filter((p) => p !== '');

/**
 * `_build_render.is_vendored_path` — a BUNDLE-relative `skills/<vendored>/…`.
 *
 * `DIR_SKILLS` is always the neutral `skills`, so the second segment is the skill name.
 */
export function isVendoredPath(rel) {
  const parts = pathParts(rel);
  return parts.length >= 2 && parts[0] === 'skills' && VENDORED_SKILL_DIRS.has(parts[1]);
}

/**
 * `build._validate_is_vendored` — the same question, tolerant of `skills` at ANY depth.
 *
 * The per-repo native layers nest one level deeper than a `files`/opencode-global bundle
 * (`.claude/skills/<name>/…`, `.bob/skills/<name>/…`, `.openclaude/skills/<name>/…`), so
 * `doctor`'s scan of those trees needs the loose form or every vendored folder's own
 * upstream cross-links read as dead links. Never the last segment — `parts[:-1]`, because a
 * FILE named `skills` is not a directory of them.
 */
export function validateIsVendored(rel) {
  const parts = pathParts(rel);
  return parts.slice(0, -1).some((p, i) => p === 'skills' && VENDORED_SKILL_DIRS.has(parts[i + 1]));
}

/** Mirrors `_build_emit.AGENT_COLORS` — the fallback when a theme carries no map. */
const AGENT_COLORS = {
  architect: 'primary', reviewer: 'warning', tester: 'success',
  docs: 'info', security: 'error', explorer: 'accent',
  _default: 'secondary',
};

/** Mirrors `_build_emit._VALID_AGENT_COLOR_SLOTS` — OpenCode's named theme slots. */
const VALID_AGENT_COLOR_SLOTS = new Set(
  ['primary', 'secondary', 'accent', 'success', 'warning', 'error', 'info']);


/**
 * `_build_emit._strip_skill_body_links`'s pattern: every RELATIVE markdown link to a
 * `.md` spec, keeping the link text. Python's `\s` and JS's differ on U+FEFF, which is
 * not whitespace to Python and is to JS — unreachable inside a link target.
 */
const SKILL_BODY_LINK_RE = /\[([^\]]+)\]\((?!https?:\/\/|\/|#)[^)\s]*\.md(?:#[^)\s]*)?\)/g;

/** Every warning in this module. stderr, never stdout — see the module header. */
function warn(line) {
  process.stderr.write(`${line}\n`);
}

/** `_build_render._first_blockquote` — the one-line purpose of a spec. */
export function firstBlockquote(text) {
  // `splitlines()` also breaks on VT, FF, FS-GS-RS, NEL and the two Unicode separators;
  // `split('\n')` does not. Measured: no `src/**.md` contains any of them, and readText
  // has already folded CRLF and CR. Likewise `str.strip()` covers a few code points JS's
  // `trim()` does not (and vice versa) — none of them occur either.
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (s.startsWith('>')) return s.replace(/^>+/, '').trim();   // `lstrip(">")`
  }
  return '';
}

/**
 * The `**Trigger:**` paragraph of a skill, flattened to one line — markdown links reduced
 * to their text, HTML comments dropped, whitespace collapsed. '' when the skill has none.
 *
 * Why it exists: on Claude Code (and Bob) the frontmatter `description:` is the ONLY text
 * the model matches a task against before deciding to load a skill. The purpose line says
 * what a skill does; the trigger says WHEN — and a catalogue of purposes alone left the
 * model choosing `tdd` from "Drive implementation with tests" without ever seeing "before
 * writing implementation code". The AGENT.md §4 table carried the triggers, but native
 * hosts collapse that table to a pointer (`hostCatalogsNatively`), so the trigger reached
 * no host at all. `skillDescription` below concatenates the two.
 */
function triggerOf(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((ln) => /^\*\*Trigger:\*\*/.test(ln.trim()));
  if (start < 0) return '';
  const para = [];
  for (let i = start; i < lines.length; i += 1) {
    const s = lines[i].trim();
    if (i > start && (s === '' || s.startsWith('#') || s.startsWith('**'))) break;
    para.push(s);
  }
  return para.join(' ')
    .replace(/^\*\*Trigger:\*\*\s*/, '')
    .replace(HTML_COMMENT_RE, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Purpose + the trigger's FIRST sentence: the emitted `description:` of a skill that has no
 * catalogue line (see below), and the form every skill had until 2026-11-15. Every
 * description is always-on context on a host that catalogues natively: at the earlier
 * 900-char cap the catalogue weighed 22k chars (~5.6k tokens) across 51 skills, three times
 * the figure the footprint page quoted. The first sentence says WHEN; the later sentences
 * disambiguate, and the body — read as soon as the skill is chosen — still carries them.
 * Cut at the last sentence end inside the cap, never mid-word. The `…` fallback (no sentence
 * end inside the cap) is a truncated routing signal: `checkBuild` reports it as a doctor
 * failure, so the cure is a shorter first trigger sentence in the source, never a wider cap.
 */
const DESCRIPTION_CAP = 320;
/**
 * A skill with a line in `src/skill-descriptions.json` (`skillDescriptions`) gets that line,
 * and every shipped skill has one (`catalogueLineProblems` refuses a gap); the purpose +
 * trigger composition above is the fallback for a fixture tree or a skill not catalogued yet.
 */
export function skillDescription(text, stem = null, src = undefined) {
  const line = stem === null ? undefined : skillDescriptions(src)[stem];
  return typeof line === 'string' ? line : withWhen(firstBlockquote(text), triggerOf(text));
}

/**
 * A vendored skill's own SKILL.md with its frontmatter `description:` swapped for the
 * catalogue line, the upstream description kept as the first body line, as a blockquote. The
 * upstream lines ran to 600 characters and were the longest in the listing. Text with no
 * catalogue line, no frontmatter or no `description:` key passes unchanged, and so does a
 * value this cannot read whole: a block scalar (`>`, `|`), a plain scalar continued on an
 * indented next line, or a quoted value that does not close on its line.
 */
export function vendoredWithCatalogueLine(text, stem, src = undefined) {
  const line = skillDescriptions(src)[stem];
  const m = /^---\r?\n([\s\S]*?\r?\n)?---\r?\n/.exec(text);
  if (typeof line !== 'string' || !m) return text;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = m[0].split(/\r?\n/);
  const at = lines.findIndex((ln) => /^description:/.test(ln));
  const raw = at < 0 ? '' : lines[at].replace(/^description:\s*/, '');
  if (!raw || /^[>|]/.test(raw) || /^[ \t]/.test(lines[at + 1] ?? '')) return text;
  let upstream = raw;
  if (raw.startsWith('"')) {
    try { upstream = parseJson(raw); } catch { return text; }
  } else if (raw.startsWith("'")) {
    // YAML single quotes: `''` is an escaped quote, and the value must close on its line.
    if (!/^'(?:[^']|'')*'$/.test(raw)) return text;
    upstream = raw.slice(1, -1).replaceAll("''", "'");
  }
  lines[at] = `description: ${jsonDumps(line)}`;
  const body = text.slice(m[0].length).replace(/^(\r?\n)+/, '');
  return `${lines.join(eol)}${eol}> ${upstream}${eol}${eol}${body}`;
}

/**
 * The `## When to dispatch` section's FIRST bullet, flattened like `triggerOf` — the agent's
 * WHEN. Claude Code delegates on the subagent `description:` alone, and a purpose line
 * ("Writes, runs, and diagnoses tests.") says what an agent does but never when to hand it
 * work; the dispatch list carried that, in a body the router never reads.
 */
function dispatchOf(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((ln) => /^##\s+When to dispatch\b/.test(ln.trim()));
  if (start < 0) return '';
  const para = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const s = lines[i].trim();
    if (!para.length) {
      if (s.startsWith('- ')) para.push(s.slice(2));
      else if (s.startsWith('#')) break;
      continue;
    }
    if (s === '' || s.startsWith('- ') || s.startsWith('#')) break;
    para.push(s);
  }
  return para.join(' ')
    .replace(HTML_COMMENT_RE, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The emitted `description:` of an agent — purpose + its first dispatch condition. */
export function agentDescription(text) {
  return withWhen(firstBlockquote(text), dispatchOf(text));
}

/**
 * Purpose + ` Use when: ` + the first sentence of `trig`, capped — see `skillDescription`.
 * A `;` ends the cut clause as a `.` does, but the clause is the END of the description, so it
 * is written as a `.`: a trailing `;` reads as text that was cut short.
 */
function withWhen(desc, trig) {
  if (!trig) return desc;
  const first = trig.match(/^.*?[.;](?=\s|$)/);
  const full = `${desc} Use when: ${first ? first[0] : trig}`;
  if (full.length <= DESCRIPTION_CAP) return full.replace(/;$/, '.');
  const cut = full.slice(0, DESCRIPTION_CAP);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  return end > desc.length ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…';
}

/** `_build_render._HTML_COMMENT_RE`. */
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;

/**
 * `_build_render._desc_block_problem` — "" when the spec's shape holds, else the reason.
 *
 * The guard `firstBlockquote` needs and cannot be: it returns the first `>` line ANYWHERE,
 * so a spec that opens with prose and quotes something later gets that unrelated line as its
 * OpenCode/Claude/Bob `description:`, with nothing anywhere reporting it. This asserts the
 * shape every real spec has — title, then the purpose blockquote — after the authoring
 * comment is stripped.
 *
 * `.replace` with a `g` regex, matching `re.sub`'s replace-all; the Python's pattern is
 * non-global-looking but `re.sub` always is. `split('\n')` rather than `splitLines`: the
 * text has been through `readText`, and the reason `firstBlockquote` gives for the same
 * choice applies verbatim to the same files.
 */
export function descBlockProblem(text) {
  const nonblank = text.replace(HTML_COMMENT_RE, '').split('\n').filter((ln) => ln.trim());
  if (!nonblank.length) return 'file is empty (after stripping authoring comments)';
  if (!nonblank[0].replace(/^\s+/, '').startsWith('#')) {
    return `first content line is not a title ('# ...'): ${formatRepr(nonblank[0].trim())}`;
  }
  if (nonblank.length < 2) return 'has a title but no purpose blockquote after it';
  const second = nonblank[1].trim();
  if (!second.startsWith('>')) {
    return `first block after the title is not a '>' blockquote: ${formatRepr(second)}`;
  }
  if (!second.replace(/^>+/, '').trim()) return 'purpose blockquote is empty';
  return '';
}

/** `_build_render._is_readonly`. */
function isReadonly(text) {
  return text.includes('Read-only');
}

/**
 * A skill only the USER may open. The marker is an HTML comment in the source spec
 * (`<!-- invocation: user -->`, placed under the purpose blockquote), and it renders to
 * Claude Code's `disable-model-invocation: true`: the skill still answers `/name`, but its
 * description leaves the model's always-on catalogue and the model never self-triggers it.
 * Same precedent as `isReadonly` — a phrase in the spec, not a second manifest to keep in
 * step. Which skills carry it is an authoring decision: the teaching skills a human runs on
 * themselves.
 */
const USER_INVOKED_RE = /<!--\s*invocation:\s*user\s*-->/;
export function isUserInvokedOnly(text) {
  return USER_INVOKED_RE.test(text);
}

/**
 * The user-only skills Antigravity installs anyway, as ordinary skills the model lists. The host
 * has no hidden-skill flag, so a user-only skill is dropped there (`agyDialect`). learn-mode is the
 * exception (decision Q4, 2026-12-18): every carrier tells the model to follow it while
 * `.geneseed/learn.md` is active, and that file can come from another host in a shared repo, so
 * dropping it left the carrier pointing at nothing. wayfinder is the second: brainstorm,
 * codebase-design and research send the user to it. adhd and teach stay out: nothing sends the
 * model to them, and listed, they would trigger on ordinary asks.
 */
export const AGY_MODEL_INVOCABLE = new Set(['learn-mode', 'wayfinder']);

/**
 * A skill that runs in a forked subagent on Claude Code: `<!-- context: fork -->` in its source,
 * rendered as `context: fork`. Its long output (a sourced answer, a token table) then stays out
 * of the main context. The fork sees the skill text and its arguments, NOT the conversation, so
 * the marker fits a skill whose input rides in the arguments or a file it reads: `research`, and
 * `token-report`, which reads the session's transcript file. `security-audit` was left out on
 * purpose (2026-12): "is this safe" is about the chat or the diff. Claude dialect only (Claude
 * Code, OpenClaude): Bob, Antigravity and OpenCode document no such key. `FORK_MARKER_RE` is the
 * comment's BODY, so the doctor's allow-list (`authorNoteProblems`) reads the same pattern.
 */
export const FORK_MARKER_RE = /^context:\s*fork$/;
export function runsForked(text) {
  return [...text.matchAll(/<!--([\s\S]*?)-->/g)].some((m) => FORK_MARKER_RE.test(m[1].trim()));
}

/** `text` with `context: fork` added as the last line of its frontmatter; unchanged without one. */
function withForkContext(text) {
  const m = /^---\r?\n[\s\S]*?\r?\n(?=---\r?\n)/.exec(text);
  if (!m || /^context:/m.test(m[0])) return text;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return `${m[0]}context: fork${eol}${text.slice(m[0].length)}`;
}

/** `_build_emit._strip_skill_body_links`. */
export function stripSkillBodyLinks(body) {
  return body.replace(SKILL_BODY_LINK_RE, '$1');
}

/**
 * An agent's link to a SKILL (`../skills/debug.md`) resolves in the flat bundle and nowhere
 * natively, where a skill is `skills/<name>/SKILL.md`. The link text stays; a skill body is
 * de-linked the same way (`stripSkillBodyLinks`). Links to other agents stay: agents are flat.
 */
export function stripAgentSkillLinks(body) {
  return body.replace(/\[([^\]]+)\]\(\.\.\/skills\/[^)\s]*\.md(?:#[^)\s]*)?\)/g, '$1');
}

/**
 * A first-party skill's SIDE FILES (`src/skills/<stem>/<file>`, beside the flat spec) are
 * linked from the spec as `[…](<stem>/<file>)` — the path that resolves in `src/` and in the
 * flat bundle, where doctor's dead-link scan proves it. A native skill sits one level deeper
 * (`skills/<stem>/SKILL.md`), and an alias or a command copies the body somewhere else again,
 * so there the link becomes a code-span path under `dir`: the placeholder a host that
 * announces the skill's base directory resolves, or the answer for one that does not.
 *
 * A link with an `#anchor` (which `sideFileProblems` accepts) gets the same pointer with the
 * anchor DROPPED: the pointer is a path the agent hands to a file-read tool, and
 * `deep.md#two` names no file. Left unmatched, `stripSkillBodyLinks` would reduce the link to
 * its label and the agent would never learn where the file is.
 */
export function pointSideFiles(body, stem, dir) {
  // A function, not a `$1` string: `dir` is a real path and may itself hold a `$`.
  return body.replace(new RegExp(`\\[[^\\]]+\\]\\(${stem}/([^)\\s#]+)(?:#[^)\\s]*)?\\)`, 'g'),
    (_m, f) => `\`${dir}/${f}\``);
}

/** `_build_emit._agent_color_map` — validated, always a valid OpenCode slot. */
function agentColorMap(theme) {
  let raw = null;
  if (isDict(theme)) raw = theme.AGENT_COLORS;
  if (!isDict(raw)) raw = AGENT_COLORS;
  const cleaned = {};
  // Insertion order matters: it is the order the warnings below are printed in, and the
  // parity gate compares the warning stream. Python dicts and JS objects agree on it for
  // string keys that are not array indices — agent names never are.
  for (const [k, v] of Object.entries(raw)) {
    if (VALID_AGENT_COLOR_SLOTS.has(v)) {
      cleaned[k] = v;
    } else {
      warn(`[geneseed] WARN: AGENT_COLORS[${formatRepr(k)}] = ${formatRepr(v)} is not a valid `
        + `OpenCode theme slot (${[...VALID_AGENT_COLOR_SLOTS].sort().join(', ')}) — `
        + `falling back to 'secondary'`);
      cleaned[k] = 'secondary';
    }
  }
  if (!Object.hasOwn(cleaned, '_default')) cleaned._default = 'secondary';
  return cleaned;
}

/** `_build_emit._agent_color`. */
function agentColor(stem, theme) {
  const colors = agentColorMap(theme);
  return Object.hasOwn(colors, stem) ? colors[stem] : colors._default;
}

/** `is not None` — the test that lets a configured `temperature: 0` survive. */
function given(v) {
  return v !== undefined && v !== null;
}

/**
 * `overrides.get(stem) or {}`.
 *
 * The `Object.hasOwn` guard is not ceremony: a bare `overrides[stem]` reaches
 * `Object.prototype` for an agent named `constructor`, `toString` or `valueOf`, and would
 * hand back a function where Python hands back `None`.
 *
 * A value that is present but NOT an object (`"reviewer": "haiku"` instead of
 * `"reviewer": {"model": "haiku"}`) never reaches here from a file: `loadAgentOverrides`
 * warns and drops it. A caller handing one in directly gets no override lines.
 */
function agentOverride(overrides, stem) {
  return (Object.hasOwn(overrides, stem) && overrides[stem]) || {};
}

/**
 * The four optional per-agent override lines.
 *
 * Emitted ONLY when configured, so an empty `agent-overrides.json` is zero change. The
 * `model`/`variant` tests are truthiness and the `temperature`/`steps` tests are
 * `is not None` — a configured `temperature: 0` must survive, an empty model must not.
 *
 * Python spelled these four ifs out twice, in `_opencode_agent_frontmatter` and in
 * `_write_primary_agent`. One owner here rather than a second copy, and the reason is
 * sharper now than parity was: the two call sites are `opencodeAgentFrontmatter` below and
 * `writePrimaryAgent` in `js/hosts/opencode.mjs`, and the second is behind
 * `GENESEED_PRIMARY` — so only `tests/unit/agent_overrides.test.mjs` reaches it. Sharing the
 * body is what stops the opt-in path rotting away from the default one unobserved.
 */
export function pushOverrideLines(fm, ov) {
  if (isTruthy(ov.model)) fm.push(`model: ${formatValue(ov.model)}`);
  if (given(ov.temperature)) fm.push(`temperature: ${formatValue(ov.temperature)}`);
  if (isTruthy(ov.variant)) fm.push(`variant: ${formatValue(ov.variant)}`);
  if (given(ov.steps)) fm.push(`steps: ${formatValue(ov.steps)}`);
}

/** The two opt-in markers a read-only spec may carry. Bare substring tests, like `isReadonly`. */
const BASH_MARKER = '<!-- bash: allow -->';
const WEBFETCH_MARKER = '<!-- webfetch: allow -->';

/**
 * Tools no Adept needs, denied to every Claude-dialect WRITER agent for what their schemas cost,
 * not for safety, and to the researcher (`readsEveryMcp`); any other read-only seat gets an
 * allowlist (`claudeAllowed`) that grants none of them. A sub-agent starts with each loaded
 * tool's schema in its context and reads it again on every turn: measured 2026-11-21
 * (`claude -p --agent`, Claude Code 2.1.318), this list took the start of an agent from 60.9k to
 * 43.0k tokens. A DENYLIST and not an allowlist, on purpose: an
 * allowlist must name every MCP server (`mcp__*` in `tools:` grants none, measured the same day),
 * so a worker would lose whatever servers the machine has — a work PC's are not this one's. Here
 * every MCP server not named stays. Each entry is a session-only tool: artifacts and workflows,
 * user-facing cards and files, scheduling, cross-session messaging, and the desktop app's own
 * servers (`visualize`, `ccd_*`, `terminal`). A name the host does not have is ignored.
 * `SendMessage` stays (the worker's status lines and hand-back), and so do `Agent`, `Skill` and
 * `ToolSearch`. STILL OPEN: the desktop app names a claude.ai connector by a per-account uuid
 * (`mcp__<uuid>__…`), which no fixed list can name; only its CLI name is denied here.
 */
const COST_DENIED = [
  'Artifact', 'ArtifactComments', 'ArtifactData', 'Workflow', 'SendUserFile', 'ReportFindings',
  'SearchPlugins', 'SuggestPluginInstall', 'SuggestSkills', 'ListAgents', 'DesignSync',
  'SendToProject', 'SendToProjectContext', 'ScheduleWakeup', 'CronCreate', 'CronDelete', 'CronList',
  'RemoteTrigger', 'PushNotification', 'mcp__claude_ai_Claude_Docs', 'mcp__visualize',
  'mcp__ccd_session', 'mcp__ccd_session_mgmt', 'mcp__ccd_turn', 'mcp__ccd_pr', 'mcp__terminal',
];

/**
 * `_build_emit._claude_agent_frontmatter`. A writer gets the `disallowedTools` COST denylist; a
 * read-only spec gets a `tools:` ALLOWLIST instead (`claudeAllowed`), except a read-only spec
 * with the webfetch marker (the researcher), which keeps the denylist (`readsEveryMcp`). Order
 * is emit order.
 */
/**
 * Claude Code's `maxTurns`: a runaway guard, not a budget. Measured 2026-12 over 5 063 local
 * subagent transcripts: developer peaked at 419 turns (99th percentile 323), reviewer at 91,
 * researcher at 90, explorer at 52. Each cap sits about twice over its class's peak, so a seat
 * stops only when it loops; a cap inside real work would return partial work with no proof.
 * Derived from the `Read-only` phrase (`isReadonly`), so a new or kit agent needs no entry.
 */
export const MAX_TURNS = Object.freeze({ readonly: 200, writer: 800 });

/**
 * Skills preloaded into a seat on Claude Code (`skills:`): the whole skill is in its context from
 * the first turn. The developer seat implements through the develop skill's cycle, so it gets it.
 * Written only while the skill ships (`--exclude-skills` may drop it): the key must never name a
 * skill the install lacks.
 */
const AGENT_SKILLS = Object.freeze({ developer: ['develop'] });

function claudeAgentFrontmatter(stem, text, model = null, effort = null, shippedSkills = null) {
  const fm = [`name: ${stem}`, `description: ${jsonDumps(agentDescription(text))}`];
  // `model` is `agentModel(...).model`: the one precedence, resolved by the caller.
  if (model) fm.push(`model: ${model}`);
  // `effort` is the seat's `<!-- effort: -->` marker (`splitEffort`); none inherits the session's.
  // Claude Code only: OpenCode's nearest key (`variant`) names provider-specific variants, so a
  // marker there could name one the user's model lacks; the user's own `variant` override stays.
  if (effort) fm.push(`effort: ${effort}`);
  fm.push(`maxTurns: ${isReadonly(text) ? MAX_TURNS.readonly : MAX_TURNS.writer}`);
  const preload = (AGENT_SKILLS[stem] ?? []).filter((s) => shippedSkills?.has(s));
  if (preload.length) fm.push(`skills: [${preload.join(', ')}]`);
  if (isReadonly(text) && !readsEveryMcp(text)) fm.push(`tools: ${claudeAllowed(text).join(', ')}`);
  else fm.push(`disallowedTools: ${claudeDenied(text).join(', ')}`);
  return fm;
}

/**
 * The Claude tools a read-only agent is GRANTED, and nothing else is reachable: with `tools:`
 * alone Claude Code gives the agent the listed tools only (docs `sub-agents` and
 * `tools-reference`, "tools only: the subagent gets the listed tools"). So no MCP server — one is
 * granted only by naming it (`mcp__github__*`) — which closes what a denylist could not: an MCP
 * tool that writes (`mcp__github__push_files`, a database server) the list had never seen. And the
 * list is ~40 bytes where the denylist was ~600, rendered on every session's agent list.
 *
 * Never granted, whatever the markers: `Agent`/`Task` (a read-only agent that can dispatch can
 * spawn a writer, and the child's tools, not the parent's, are what that writer runs under);
 * `Skill` (a `context: fork` skill starts a subagent of the type its `agent` field names, docs
 * `skills`: a second dispatch path);
 * `Monitor` (a background shell the seats do not need: `Bash` backgrounds a run itself). The bash
 * marker grants `Bash` AND `PowerShell`, the shell of a Windows session. No `ToolSearch`: left
 * out, deferred tools load upfront (docs `mcp`, "Configure tool search").
 *
 * Writers keep the denylist (`claudeDenied`), on purpose: an allowlist would have to name every
 * MCP server a worker uses, and a work PC's are not this one's. agy's allowlist is still derived
 * from `claudeDenied`, for writers and read-only seats alike.
 */
function claudeAllowed(text) {
  const list = ['Read', 'Grep', 'Glob'];
  if (text.includes(BASH_MARKER)) list.push('Bash', 'PowerShell');
  return list;
}

/**
 * A read-only seat that must reach every MCP server on the machine: the one that researches the
 * web (the webfetch marker), whose docs servers (Context7 and the like) are the user's, not
 * Geneseed's (the user decided, 2026-12). `tools:` cannot grant them without naming each: it
 * takes a wildcard only after a named server (`mcp__github__*`), and `mcp__*` is documented for
 * `disallowedTools` alone (docs `sub-agents`, "Restrict which tools a subagent can use";
 * `permissions`: an unanchored `mcp__*` allow is skipped). So this seat keeps the denylist, its
 * safety denies included, and every MCP server stays reachable, a writing one too.
 */
function readsEveryMcp(text) {
  return text.includes(WEBFETCH_MARKER);
}

/**
 * The Claude tools `text`'s agent is denied: its safety denies first, then the cost list. Claude
 * writes it for writers and the researcher (`readsEveryMcp`); agy derives every agent's
 * allowlist from it.
 */
function claudeDenied(text) {
  const list = [];
  if (isReadonly(text)) {
    // `Skill` too: a `context: fork` skill starts a subagent of its own (docs `skills`). A no-op
    // for agy, whose groups name no skill tool.
    list.push('Write', 'Edit', 'NotebookEdit', 'Agent', 'Task', 'Skill');
    if (!text.includes(WEBFETCH_MARKER)) list.push('WebFetch');
    // Bash AND PowerShell: docs `tools-reference.md` says denying Bash turns PowerShell off
    // only for settings rules and `--disallowedTools` — agent frontmatter is not named there,
    // so a "read-only" agent on Windows could still run shell commands via PowerShell
    // (Claude verdict R1). Monitor is the third shell: it runs a `command` in the background.
    // The one opt-in marker lifts all three together.
    if (!text.includes(BASH_MARKER)) list.push('Bash', 'PowerShell', 'Monitor');
  }
  // The safety denies first, then the cost list, on the one line the host reads.
  list.push(...COST_DENIED);
  return list;
}

/**
 * Each Claude tool a Geneseed agent can be denied, as the agy tools that do its work, ONE CANONICAL
 * NAME PER TOOL: the names agy 1.5.20 lists in its stream-json `init` event (`tools`, printed before
 * any model call). agy resolves aliases, so `read_file` and `view_file` are one tool, and an agent
 * whose `tools` names one tool twice never starts ("tool name conflict: multiple tools resolved with
 * name read_file", measured 2026-11-30). With these names a writer agent wrote its file and a
 * read-only one could not (one live turn, 2026-11-30). A group is granted when none of its Claude
 * names is denied; no name is in two groups (tests/unit/antigravity_emit.test.mjs checks it).
 */
export const AGY_TOOL_GROUPS = [
  [['Read'], ['view_file', 'list_dir', 'find_by_name', 'grep_search']],
  [['Write', 'Edit'], ['write_to_file', 'replace_file_content', 'multi_replace_file_content']],
  [['Bash', 'PowerShell'], ['run_command', 'manage_task']],
  // A page fetch and a web search are two Claude tools: a read-only agent is denied WebFetch alone,
  // and keeps its search.
  [['WebFetch'], ['read_url_content']],
  [['WebSearch'], ['search_web']],
  [['Agent', 'Task'], ['invoke_subagent']],
];

/**
 * Antigravity's agent dialect (Gemini review F4). agy reads `tools`, a native ALLOWLIST, and gives
 * an agent without one a small read-only default (its migrate-agent-settings skill, which lists the
 * keys `name`, `description`, `subagent`, `mainAgent`, `tools`); Claude's `disallowedTools` is not
 * among them. So the allowlist is DERIVED from the Claude restrictions (`claudeDenied`), never typed
 * per agent: the same `Read-only`, bash and webfetch markers decide it. No `model:`, no `effort:`.
 */
function agyAgentFrontmatter(stem, text, model = null) {
  const denied = new Set(claudeDenied(text));
  const tools = AGY_TOOL_GROUPS.filter(([claude]) => !claude.some((t) => denied.has(t))).flatMap(([, agy]) => agy);
  const desc = agentDescription(text);
  const tagged = model && model !== 'inherit' ? `${desc} [invoke_subagent Model: ${model}]` : desc;
  return [`name: ${stem}`, `description: ${jsonDumps(tagged)}`, `tools: [${tools.join(', ')}]`];
}

/**
 * Bob's agent dialect, read from its 2.2.3 runtime (`bob-code/dist/extension.js`; Bob's persona
 * docs pages 404). Bob ignores Claude's `disallowedTools`, so the Claude dialect left every
 * read-only agent with Bob's default groups `read, edit, execute` (live review 2026-10-23, F2).
 * An ALLOWLIST of capability groups rather than a `denyTools` list of tool names: a tool Bob adds
 * to the edit group later is shut without an emit change. `browser`/`mcp` stay out for every
 * read-only agent, the webfetch marker included — which group holds Bob's web fetch is unverified.
 * No `model:`: Bob throws on the key and drops the agent silently (`warnBobIgnored` says so).
 */
function bobAgentFrontmatter(stem, text) {
  const fm = [`name: ${stem}`, `description: ${jsonDumps(agentDescription(text))}`];
  if (isReadonly(text)) {
    fm.push('groups:', '  - read');
    if (text.includes(BASH_MARKER)) fm.push('  - execute');
  }
  return fm;
}

/**
 * `_build_emit._opencode_agent_frontmatter`. With `tiers` (`--tiers auto`) an agent the user did
 * not pin gets its tier's model, `provider/model` (V2 may carry a `#variant` suffix, written
 * verbatim; V1's `variant` stays its own key, which `pushOverrideLines` already writes). Without
 * `tiers`, or with a pin, the lines are exactly the override's own: byte-identical to before.
 */
function opencodeAgentFrontmatter(stem, text, overrides, theme = null, tier = 'standard', tiers = null) {
  const fm = [`description: ${jsonDumps(agentDescription(text))}`, 'mode: subagent'];
  fm.push(`color: ${agentColor(stem, theme)}`);
  const ov = agentOverride(overrides, stem);
  const tm = tiers && !isTruthy(ov.model) ? agentModel(tier, null, tiers).model : null;
  pushOverrideLines(fm, tm ? { ...ov, model: tm } : ov);
  if (isReadonly(text)) {
    fm.push('permission:', '  edit: deny',
      `  webfetch: ${text.includes(WEBFETCH_MARKER) ? 'allow' : 'deny'}`);
    if (text.includes(BASH_MARKER)) fm.push('  bash:', '    "*": ask');
    else fm.push('  bash: deny');
  }
  return fm;
}

/** The keys the OpenCode dialect renders. Claude's honours `model` alone — see `writeNativeLayer`. */
const OVERRIDE_KEYS = ['model', 'temperature', 'variant', 'steps'];

/**
 * '' when `v` may be written into a frontmatter line, else why not.
 *
 * Each value lands VERBATIM after `key: `, so a string carrying a line break writes frontmatter
 * keys of its own (`"haiku\npermission: allow"`), and anything `formatValue` cannot render — a
 * boolean, a list, an object — threw a bare TypeError that aborted the emit with a stack trace
 * naming nothing the user wrote.
 */
export function overrideProblem(v) {
  if (typeof v === 'string') return /[\r\n\u2028\u2029]/.test(v) ? 'contains a line break' : '';
  // `parseJson` yields exactly one object `isDict` refuses: its number wrapper.
  const isNumber = typeof v === 'object' && v !== null && !Array.isArray(v) && !isDict(v);
  if (isNumber && Number.isFinite(+v)) return '';
  return 'is not a string or a finite number';
}

/**
 * `_build_emit._load_agent_overrides`, with every value that would break the frontmatter
 * dropped and named on stderr — the user's file, so a bad entry is a warning, never an abort.
 */
export function loadAgentOverrides(base, report = warn) {
  const file = path.join(base, 'agent-overrides.json');
  let data;
  try {
    // parseJson, not JSON.parse: the override values are rendered with `formatValue`, which
    // needs the int/float distinction the raw literal carries and `JSON.parse` discards.
    data = parseJson(readText(file));
  } catch {
    // Missing or malformed => no overrides, so agents inherit the host model.
    // Wider than Python's `except (OSError, json.JSONDecodeError)` by one case: a file
    // that is not valid UTF-8 raises UnicodeDecodeError there and aborts the emit, where
    // Node's 'utf8' decode substitutes U+FFFD and this degrades to `{}`. Recorded rather
    // than reproduced — matching it means detecting a decode error Node does not report.
    return {};
  }
  const agents = isDict(data) ? data.agents : null;
  if (!isDict(agents)) return {};
  // In place: `data` is a fresh parse, and deleting keeps a `__proto__`-named entry an own
  // property, where copying into a new object would assign a prototype instead.
  for (const [stem, entry] of Object.entries(agents)) {
    if (entry === null) continue;
    if (!isDict(entry)) {
      report(`[geneseed] WARN: ${file}: agents.${stem} is not an object — skipped`);
      delete agents[stem];
      continue;
    }
    for (const key of OVERRIDE_KEYS) {
      if (!given(entry[key])) continue;
      const why = overrideProblem(entry[key]);
      if (!why) continue;
      report(`[geneseed] WARN: ${file}: agents.${stem}.${key} ${why} — skipped`);
      delete entry[key];
    }
  }
  return agents;
}

/**
 * What Claude Code's own aliases are called on a cloud provider: `sonnet` is only a model there
 * once `ANTHROPIC_DEFAULT_SONNET_MODEL` says which one (Bedrock and Vertex have no default).
 */
const CLAUDE_ALIAS_ENV = Object.freeze({
  opus: 'ANTHROPIC_DEFAULT_OPUS_MODEL', sonnet: 'ANTHROPIC_DEFAULT_SONNET_MODEL',
  haiku: 'ANTHROPIC_DEFAULT_HAIKU_MODEL',
});
/**
 * The model each non-strong tier gets when `tiers.<tier>` names none, per host: THE ONE TABLE of
 * the defaults (spec D2, 2026-11-18 D1). Claude Code has its two aliases. OpenCode and OpenClaude
 * have NONE (O12): a tier routes only once the user picks a model for it, because OpenCode has no
 * alias at all and, on an OpenClaude provider that is not Anthropic, `sonnet`/`haiku` resolve to the
 * parent's model, so a default there would promise a saving it does not give.
 */
export const TIER_DEFAULTS = Object.freeze({
  claude: Object.freeze({ standard: 'sonnet', light: 'haiku' }),
  opencode: Object.freeze({}),
  openclaude: Object.freeze({}),
  antigravity: Object.freeze({ standard: 'flash', light: 'flash_lite' }),
});
/** The tier-map keys that take a model; `strong` is the parent's model and takes none (D9). */
const TIER_MAP_KEYS = ['standard', 'light'];

/** An env switch the way Claude Code reads it: set, and not spelled off. */
function envOn(env, name) {
  const v = String(env[name] ?? '').trim().toLowerCase();
  return v !== '' && v !== '0' && v !== 'false';
}

/**
 * The model a tier gets on `host` (`claude`, `opencode` or `openclaude`), or null (inherit) — pure,
 * so the table in `tests/unit/tiers.test.mjs` states every row. `map` is the user's `tiers` map
 * (`loadTierMap`), `env` the environment.
 *
 * - `strong` never gets a model: it IS the parent's (`writtenInherit` says how Claude Code is told).
 * - A tier the map does not name gets the host's default (`TIER_DEFAULTS`: Claude's two aliases,
 *   none elsewhere); a tier the map names with an empty value is the user choosing inherit.
 * - D11 (revised 2026-11-17): the alias is ALWAYS written. On Bedrock or Vertex without
 *   `ANTHROPIC_DEFAULT_<ALIAS>_MODEL`, Claude Code resolves it to its built-in model id (seen on
 *   2.1.326, Vertex: `haiku` -> claude-haiku-4-5@20251001, and the sub-agent runs), which may not
 *   exist in the user's cloud project. So `model` is unchanged and `warning` carries the advice to
 *   pin it; the doctor prints it (`tierEnvNotes`), the build says nothing. Only the three aliases
 *   are checked: any other value is a model id the user wrote and owns.
 */
export function tierModel(tier, map = {}, env = {}, host = 'claude') {
  if (!TIER_MAP_KEYS.includes(tier)) return { model: null, warning: null };
  const named = Object.hasOwn(map, tier);
  const value = named ? map[tier] : (Object.hasOwn(TIER_DEFAULTS, host) ? TIER_DEFAULTS[host][tier] : undefined);
  if (!isTruthy(value)) return { model: null, warning: null };
  const alias = String(value).trim().toLowerCase();
  const cloud = ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX'].find((n) => envOn(env, n));
  // The cloud-alias advice is Claude Code's: no other host reads `ANTHROPIC_DEFAULT_*_MODEL` for a tier.
  const need = host === 'claude' && Object.hasOwn(CLAUDE_ALIAS_ENV, alias) ? CLAUDE_ALIAS_ENV[alias] : null;
  const warning = cloud && need && !String(env[need] ?? '').trim()
    ? `--tiers auto: ${cloud} is set but ${need} is not, so the ${tier} tier's '${alias}' alias `
      + `resolves to Claude Code's built-in model id, which may not exist in your cloud project — `
      + `pin it: set ${need}`
    : null;
  return { model: String(value), warning };
}

/**
 * The model memory learning distils with on `host`, and where it came from (spec
 * `2026-11-18-learn-model-row.md`, D3) — pure, so `tests/unit/learn_model.test.mjs` states every row.
 * `learn` is the `--learn` value (`off`, `light`, `standard`, `session`); an unknown value is the
 * default. `map`, `env` and `host` are `tierModel`'s: the tier resolves THERE, so the precedence
 * has one home.
 *
 * - `off`: `{ model: null, from: 'off' }`: nothing distils.
 * - `session`: `{ model: null, from: 'session' }`: the chat's own model, no override.
 * - `light` / `standard`: that tier's model, `from: 'tier'`, with `tierModel`'s warning. A tier that
 *   gives none (OpenCode and OpenClaude with no map value) falls back to `from: 'session'`.
 * - Bob: `{ model: null, from: 'n/a' }`: its Stop payload carries no transcript, so nothing learns.
 */
export function learnModel(learn, map = {}, env = {}, host = 'claude') {
  if (host === 'bob') return { model: null, from: 'n/a', warning: null };
  const mode = LEARN_CHOICES.includes(learn) ? learn : DEFAULT_LEARN;
  if (mode === 'off') return { model: null, from: 'off', warning: null };
  if (mode === 'session') return { model: null, from: 'session', warning: null };
  // `agy -p` takes CLI model ids, not `invoke_subagent`'s `Model` enum (`TIER_DEFAULTS.antigravity`),
  // so unmapped Antigravity learn stays on the session model.
  if (host === 'antigravity' && !Object.hasOwn(map, mode)) return { model: null, from: 'session', warning: null };
  const { model, warning } = tierModel(mode, map, env, host);
  return model ? { model, from: 'tier', warning } : { model: null, from: 'session', warning: null };
}

/**
 * The model one agent gets, and why — THE ONE HOME of the precedence (spec D5), on every host,
 * highest first: the user's pin (`agents.<name>.model`), then the `tiers` map, then the host's
 * default for the tier (`TIER_DEFAULTS`), then inherit. The emit writes `model` into the agent's
 * frontmatter (`writeNativeLayer`) and the console shows the same answer
 * (`js/web/agent-models-api.mjs`).
 *
 * `tiers` is `{ map, env, host }` while `--tiers auto` is on, else null (a pin still applies);
 * `host` defaults to `claude`. `from`: `pin`, `map` (the map names the tier, an empty value
 * included), `default`, `inherit`.
 * `warning` is `tierModel`'s, and only for a model the tier gave: a pinned agent has none.
 */
export function agentModel(tier, pin, tiers = null) {
  if (isTruthy(pin)) return { model: formatValue(pin), from: 'pin', warning: null };
  if (!tiers) return { model: null, from: 'inherit', warning: null };
  const { model, warning } = tierModel(tier, tiers.map, tiers.env, tiers.host);
  if (!model) return { model: null, from: 'inherit', warning: null };
  return { model: formatValue(model), from: Object.hasOwn(tiers.map, tier) ? 'map' : 'default', warning };
}

/**
 * The user's `tiers` map from `agent-overrides.json` (spec D9): `{ "standard": "<model>",
 * "light": "<model>" }`. `strong` takes no value and is dropped with a notice, as is any other
 * key; a value that would break the frontmatter is dropped like an `agents.*` one
 * (`overrideProblem`). Missing or malformed file: `{}`, every tier on its default.
 */
export function loadTierMap(base, report = warn) {
  const file = path.join(base, 'agent-overrides.json');
  let data;
  try {
    data = parseJson(readText(file));
  } catch {
    return {};
  }
  const tiers = isDict(data) ? data.tiers : null;
  if (!isDict(tiers)) return {};
  const out = {};
  for (const [key, value] of Object.entries(tiers)) {
    if (!TIER_MAP_KEYS.includes(key)) {
      report(`[geneseed] WARN: ${file}: tiers.${key} is not a tier that takes a model `
        + `(${TIER_MAP_KEYS.join(', ')}; strong is the parent's model) — skipped`);
      continue;
    }
    if (value === null || value === undefined) continue;
    const why = overrideProblem(value);
    if (why) {
      report(`[geneseed] WARN: ${file}: tiers.${key} ${why} — skipped`);
      continue;
    }
    out[key] = value;
  }
  return out;
}

/**
 * Warn once per override key the Claude dialect drops. The seeded `agent-overrides.json`
 * advertises all four keys on every host, and Claude Code's agent frontmatter takes `model`
 * only — so a `temperature` set there was silently a no-op.
 */
function warnClaudeIgnored(overrides) {
  const ignored = new Set();
  for (const entry of Object.values(overrides)) {
    if (!isDict(entry)) continue;
    for (const key of OVERRIDE_KEYS.slice(1)) if (given(entry[key])) ignored.add(key);
  }
  for (const key of ignored) {
    warn(`[geneseed] WARN: agent-overrides.json sets '${key}', which Claude-family hosts do `
      + "not support — only 'model' is applied");
  }
}

/** Bob's agents take none of the four override keys — `model:` would even drop the agent. */
function warnBobIgnored(overrides) {
  const keys = new Set();
  for (const entry of Object.values(overrides)) {
    if (!isDict(entry)) continue;
    for (const key of OVERRIDE_KEYS) if (key === 'model' ? isTruthy(entry[key]) : given(entry[key])) keys.add(key);
  }
  for (const key of keys) {
    warn(`[geneseed] WARN: agent-overrides.json sets '${key}', which Bob's agents do not `
      + 'support — it is not applied');
  }
}

/**
 * Claim-on-create, as a closure over one emit's prior manifest: `claim(dest)` is true when
 * `dest` may be (over)written, false for a pre-existing file no previous emit owned — the
 * user's, left alone, named on stderr, and kept out of the manifest by the caller.
 *
 * Its own function because every writer whose path lands in `owned` needs it, and uninstall
 * deletes what `owned` names: the OpenCode command and primary-agent writers pushed their
 * paths without it, so uninstall removed a user's own `command/commit.md`. ONE closure per
 * emit, shared by all of them, so the pre-manifest header still prints once.
 *
 * `oldOwned === null` (or no `cfg`) is a caller doing no ownership at all: claim everything.
 *
 * The leaf guard (`claimLeaf`/`safeLeaf`) runs whenever `cfg != null`, independently of
 * `oldOwned` — it is not about which prior manifest owns `dest`, it is about what sits AT
 * `dest` on disk, and a caller with no `cfg` (`null` or `undefined` — they behave alike
 * throughout this closure) has no root to contain against at all. See `js/hosts/owned.mjs`.
 *
 * `claim.editRefused` (Task 4, fix round 1): the rels this closure refused because the user
 * had edited them — the one piece of its own decision `pruneOwned` cannot re-derive from
 * `owned` alone. A refused edit drops its rel OUT of `owned` (the file was not written), which
 * makes it look exactly like a rel this build stopped shipping — `pruneOwned` would read it as
 * stale, re-run `ownedState`, see `'modified'` again, and print ITS OWN "kept your edited...
 * (no longer shipped)" right under this function's "kept your edited... delete it to get
 * Geneseed's copy back" — two warnings about one rel that is in fact still shipped. The caller
 * reads this set back off the closure and hands it to `pruneOwned` so that rel is excluded from
 * the stale set entirely, silently, rather than re-evaluated.
 *
 * `claim.kept`: every rel this closure refused, edited or pre-existing. The emit writes it into
 * the manifest (`kept`), which is how the console knows an install holds files that are the
 * user's where Geneseed ships one, without rendering anything.
 *
 * `force` (`--force`): both refusals become overwrites, each named on stderr. It reaches only
 * what `claim` is asked about, and `claim` is asked only about a path Geneseed ships, so a
 * skill or agent under the user's own name is never in question. The leaf guard still runs: a
 * forced write goes through a link no more than an ordinary one does.
 */
export function claimer(oldOwned, cfg, manifestExisted = true, oldHashes = {}, force = false) {
  const oldSet = oldOwned !== null && oldOwned !== undefined ? new Set(oldOwned) : null;
  let headerPrinted = false;
  const editRefused = new Set();
  const kept = new Set();
  const rroot = cfg != null ? resolvePath(cfg) : undefined;  // once per emit, not per leaf
  const claim = (dest) => {
    if (cfg != null && !claimLeaf(cfg, dest, relPosix(cfg, dest), rroot)) return false;
    if (oldSet === null || cfg == null || !existsSync(dest)) return true;
    const rel = relPosix(cfg, dest);
    if (oldSet.has(rel)) {
      // `'unknown'` (no hash recorded — a pre-Task-3 manifest, or a rel `ownedHashes` never
      // hashed) and `'unmodified'` both fall through to the ordinary overwrite below: the
      // constraint that a manifest without `hashes` keeps today's behaviour exactly is this
      // branch doing nothing extra, not a special case.
      if (ownedState(cfg, rel, oldHashes) === 'modified') {
        if (force) {
          warn(`[geneseed] --force: replaced your edited ${rel}`);
          return true;
        }
        warn(`[geneseed] kept your edited ${rel} — delete it to get Geneseed's copy back`);
        editRefused.add(rel);
        kept.add(rel);
        return false;
      }
      return true;
    }
    if (force) {
      warn(`[geneseed] --force: replaced your existing ${rel}`);
      return true;
    }
    if (!manifestExisted && !headerPrinted) {
      warn('[geneseed] first emit over a pre-manifest install — existing files '
        + 'are treated as yours');
      headerPrinted = true;
    }
    warn(`[geneseed] kept your existing ${rel} — skipped Geneseed's copy to avoid `
      + 'clobbering it');
    kept.add(rel);
    return false;
  };
  claim.editRefused = editRefused;
  claim.kept = kept;
  // The manifest's next `kept_hashes` (spec 2026-11-13 §1), read once every writer has claimed.
  // A rel refused for an edit NOW records the hash its last write left (`oldHashes`). From the
  // next emit on it is no longer in `owned`, so the claim refuses it as pre-existing and it lands
  // in `kept`, not `editRefused`: the entry the previous manifest held is carried forward. A rel
  // claimed again (restored, deleted, `--force`) or no longer shipped is in neither set, and drops.
  claim.keptHashes = (oldKeptHashes = {}) => {
    const out = {};
    for (const rel of editRefused) if (Object.hasOwn(oldHashes, rel)) out[rel] = oldHashes[rel];
    for (const rel of kept) {
      if (!Object.hasOwn(out, rel) && Object.hasOwn(oldKeptHashes, rel)) out[rel] = oldKeptHashes[rel];
    }
    return out;
  };
  // Did the previous emit write `dest`? Read by `writeNativeLayer` for a skill's side files.
  claim.owned = (dest) => oldSet !== null && cfg != null && oldSet.has(relPosix(cfg, dest));
  return claim;
}

/**
 * `_build_emit._write_native_layer`.
 *
 * `items` are `render_all`'s, as `{ rel, text, src }` — `text` null for a binary that is
 * copied rather than rendered. `src` is the absolute source path; `opts.src` is the
 * source root it is relativised against (Python reads `_build_core.SRC` directly, which
 * is the module-level single owner; here it travels explicitly, as in `js/build/render.mjs`).
 *
 * `opts.skillDirOf(name)` — set for a host that hands the model a skill's TEXT but not where
 * the skill lives (Bob). A folder skill names its scripts and prompts
 * `<this-skill-directory>/…`; Claude Code resolves that because it announces each skill's
 * base directory on load, while on Bob the model got the text with a hole in it and went
 * hunting through the filesystem. With the option, every rendered `.md` of a vendored folder
 * has the placeholder replaced by the answer. A flat skill with side files points at them
 * through the same option (`pointSideFiles`), placeholder when it is absent.
 *
 * `opts.claim` — a `claimer` closure the caller shares with its other writers; built from
 * `oldOwned`/`cfg`/`manifestExisted` when absent.
 *
 * Returns `{ nAgents, nSkills, written, userOnlySkills }` — Python's 3-tuple, with `written` as
 * absolute paths in write order, plus `userOnlySkills` (the claimed stems carrying the
 * user-only marker; Task 4/O-1's input to OpenCode's `permission.skill` wiring — see the
 * comment above the skill-frontmatter branch).
 *
 * That order is NOT observable, and this comment used to claim it was ("it lands in
 * `owned`, which the prune diffs against"). Measured when a mutation reversing it stayed
 * green: all three manifest writers spell `"owned": sorted(owned)` and every prune is
 * `set(old_owned) - set(owned)`, so the sequence is erased on both sides. Write order is
 * kept because it mirrors the Python and costs nothing, not because anything reads it —
 * the same distinction `themed_rel` earned, and the reason the mutation is recorded here
 * rather than papered over with a cell that cannot exist.
 */
export function writeNativeLayer(items, agentsDir, skillsDir, overrides = null, {
  host = 'opencode', oldOwned = null, cfg = null, manifestExisted = true,
  theme = null, src = undefined, skillDirOf = null, oldHashes = {},
  claim = claimer(oldOwned, cfg, manifestExisted, oldHashes),
  // Bob (host-compat R1): its skills page documents only `name`/`description` — no
  // `disable-model-invocation` — and giving it the Claude-dialect alias SKILL.md (the
  // `host === 'claude'` branch below) would be an unverified key PLUS a visible duplicate
  // in the model's catalogue (exactly the OpenCode problem this file already dodges for
  // aliases). `bobDialect` suppresses both for Bob only, and gives its agents Bob's own
  // frontmatter (`bobAgentFrontmatter`) — `host: 'claude'` keeps every OTHER Claude-dialect
  // choice. The caller (`emit-claude.mjs`) routes the suppressed names through
  // `writeAliasCommands(..., alsoUserOnly: true)` into `.bob/commands/*.md` instead (O2).
  bobDialect = false,
  // Antigravity: Claude's agent dialect minus `model` and `effort`, and `SKILL.md` with `name` and
  // `description` only. The host has no hidden-skill flag, so a user-only skill is not emitted at all,
  // except the ones in `AGY_MODEL_INVOCABLE` (learn-mode, wayfinder), written as ordinary skills; an alias folder
  // (a visible duplicate in the catalogue) is not written either.
  agyDialect = false,
  // `--tiers auto`: `{ map, env, host }` (`loadTierMap`, the build env, the real host: Claude Code,
  // OpenClaude or OpenCode), else null — no tier line. Bob's agents take no model at all.
  tiers = null,
  // The install's real host, where `host` names only the dialect: `claude` is Claude Code's,
  // OpenClaude's, Bob's and Antigravity's. An alias the real host reserves is not written
  // (`writesAlias`): Claude Code keeps `ship`, OpenClaude does not.
  installHost = host,
} = {}) {
  const ov = overrides || {};
  if (bobDialect) warnBobIgnored(ov);
  else if (host === 'claude' && !agyDialect) warnClaudeIgnored(ov);
  // D11: the build never withholds the alias; the doctor warns about a cloud provider (`tierEnvNotes`).
  const tiersHere = tiers && !bobDialect ? tiers : null;
  // Claude Code gives an agent with no `model` the user's `CLAUDE_CODE_SUBAGENT_MODEL` before the
  // session's model (docs `sub-agents`, "Choose a model"), so with the routing on "inherit" is
  // written out: a strong seat ran on that cheaper default otherwise. Off, no line: the user has
  // not asked Geneseed to choose models, and the variable is theirs. Not on OpenClaude, where it
  // is unverified. `agentModel` keeps answering null, which the console reads as the session model.
  const writtenInherit = tiersHere && (tiersHere.host ?? 'claude') === 'claude' ? 'inherit' : null;
  let nAgents = 0;
  let nSkills = 0;
  const written = [];
  const sideFiles = [];            // [stem, dest, text, source], written after the loop
  const claimedSkills = new Set(); // stems whose own SKILL.md claim held
  const userOnlySkills = [];       // claimed stems carrying the user-only marker
  // The flat skills this emit ships, for an agent's `skills:` preload (`AGENT_SKILLS`).
  const shippedSkills = new Set(items.map(({ src: s, rel }) => relPosix(src, s ?? rel))
    .map((r) => /^skills\/([^/]+)\.md$/.exec(r)?.[1]).filter(Boolean));

  const write = (dest, text) => {
    mkdirSync(path.dirname(dest), { recursive: true });
    writeText(dest, text);
    written.push(dest);
  };

  const unwritten = new Set();   // user-only skills this host gets no SKILL.md for
  for (const { text, src: source, rel, licenceOf, tier = 'standard', effort = null } of items) {
    // A credited skill's upstream licence: copied verbatim beside its SKILL.md, held like a side
    // file until that claim holds. Routed by `licenceOf`, since `source` is the upstream's file.
    if (licenceOf) {
      sideFiles.push([licenceOf, path.join(skillsDir, licenceOf, path.posix.basename(rel)), null, source]);
      continue;
    }
    const sparts = relPosix(src, source).split('/');

    // Vendored third-party skill folders ride along verbatim, preserving their own
    // multi-file layout — copied through, NOT wrapped as a native SKILL.md, and never
    // counted as harness skills.
    // `isVendoredPath`, not a fourth copy of the same three clauses: P5g gave the predicate a
    // second caller (`doctor`'s bundle scan) and the byte gate is what licenses the merge.
    if (isVendoredPath(relPosix(src, source))) {
      const dest = path.join(skillsDir, ...sparts.slice(1));
      if (!claim(dest)) continue;
      mkdirSync(path.dirname(dest), { recursive: true });
      // The same vendored folder mixes both writers: a rendered `.md` goes through
      // writeText (and picks up CRLF on Windows), a binary through copy2 (and keeps LF).
      if (text !== null) {
        // A vendored SKILL.md carries its own frontmatter: the fork key goes in here, Claude only.
        const vtext = sparts.length === 3 && sparts[2] === 'SKILL.md' && runsForked(text)
          && host === 'claude' && !bobDialect && !agyDialect ? withForkContext(text) : text;
        writeText(dest, skillDirOf === null ? vtext
          : vtext.replaceAll(SKILL_DIR_PLACEHOLDER, skillDirOf(sparts[1])));
      } else copyFile(source, dest);
      written.push(dest);
      continue;
    }
    if (text === null) continue;
    // A first-party side file rides next to its skill's SKILL.md, read only when the body
    // points the agent at it; not a skill, so not counted. `sideFileProblems` holds the
    // layout (a flat spec beside it, one level, `.md`, linked from the body). Held until the
    // loop ends: written only once its skill's own SKILL.md claim held (the alias rule), so a
    // user's file at the target never gets a geneseed side file dropped beside it.
    if (sparts.length === 3 && sparts[0] === 'skills') {
      sideFiles.push([sparts[1], path.join(skillsDir, sparts[1], sparts[2]), text]);
      continue;
    }
    if (sparts.length !== 2 || !sparts[1].endsWith('.md')) continue;
    const [folder, fname] = sparts;
    const targetDir = { agents: agentsDir, skills: skillsDir }[folder];
    if (targetDir === undefined) continue;

    if (fname.startsWith('_')) {
      // NOT the agent template: every host loads each `.md` in its agents dir as an agent,
      // so shipping it there registered a phantom `_template` agent, and its authoring steps
      // (theme tokens, README badge) are the source repo's, not an install's. Nothing in an
      // installed harness points at it; the skill template, which AGENT.md and skill-forge
      // do point at, still ships.
      if (folder === 'agents') continue;
      // Authoring templates are shipped verbatim and FLAT — not wrapped as a native
      // skill — so an author following the `_template.md` note has the scaffold on disk.
      const dest = path.join(targetDir, fname);
      if (!claim(dest)) continue;
      write(dest, lstripNewlines(text));
      continue;
    }

    const stem = fname.slice(0, -3);
    let body = lstripNewlines(text);
    let fm;
    let dest;
    let kind;
    let userOnly = false;
    if (folder === 'agents') {
      if (bobDialect) fm = bobAgentFrontmatter(stem, text);
      else if (agyDialect) fm = agyAgentFrontmatter(stem, text, agentModel(tier, agentOverride(ov, stem).model, tiersHere).model);
      else if (host === 'claude') fm = claudeAgentFrontmatter(stem, text, agentModel(tier, agentOverride(ov, stem).model, tiersHere).model ?? writtenInherit, effort, shippedSkills);
      else fm = opencodeAgentFrontmatter(stem, text, ov, theme, tier, tiersHere);
      dest = path.join(agentsDir, `${stem}.md`);
      body = stripAgentSkillLinks(body);
      kind = 'agent';
    } else {
      // Skills are BYTE-IDENTICAL across hosts: name + description, body link-stripped.
      // The user-only key is emitted for Claude Code, which honours it natively
      // (`disable-model-invocation`). OpenCode has no frontmatter equivalent, so the
      // SAME marker also drives `userOnlySkills` below, which the OpenCode emit turns into a
      // `permission.skill: {name: "deny"}` row in `opencode.json` (opencode-verdict.md O-1) —
      // the model loses the skill from its catalogue, `/name` still runs it (O-1's second
      // finding: the command path reads the UNFILTERED skill list, never the permission one).
      // Bob's skills page documents no such key (host-compat R1) — see `bobDialect` above,
      // which skips the SKILL.md for a user-only skill on Bob entirely.
      // ALIASES are the one case every non-Claude dialect shares: no alias skill via
      // frontmatter exists for them either, so an alias skill there would land in the
      // model's catalogue as a duplicate; it gets a command instead (`writeAliasCommands`).
      fm = [`name: ${stem}`, `description: ${jsonDumps(skillDescription(text, stem, src))}`];
      // On Antigravity an AGY_MODEL_INVOCABLE skill is an ordinary skill: written, listed, never denied.
      userOnly = isUserInvokedOnly(text) && !(agyDialect && AGY_MODEL_INVOCABLE.has(stem));
      if (userOnly && !bobDialect && !agyDialect) fm.push('disable-model-invocation: true');
      if (runsForked(text) && host === 'claude' && !bobDialect && !agyDialect) fm.push('context: fork');
      body = stripSkillBodyLinks(pointSideFiles(body, stem, skillDirOf ? skillDirOf(stem)
        : SKILL_DIR_PLACEHOLDER));
      dest = path.join(skillsDir, stem, 'SKILL.md');
      kind = 'skill';
    }
    // Bob, user-only: no SKILL.md at all — the command written by the caller is the only
    // copy, so the model's `use_skill` catalogue never carries it (see `bobDialect` above).
    // The `continue` is BEFORE `claimedSkills.add(stem)` below, so a user-only skill's own
    // side files (none exist today, but the layout allows them) are skipped too — there is
    // no `skills/<stem>/` folder on Bob for one to sit beside.
    if (kind === 'skill' && userOnly && (bobDialect || agyDialect)) { unwritten.add(stem); continue; }
    if (!claim(dest)) continue;
    write(dest, `---\n${fm.join('\n')}\n---\n\n${body}`);
    if (kind === 'skill') {
      claimedSkills.add(stem);
      // Only a CLAIMED user-only skill is Geneseed's to deny: a pre-existing file the claim
      // declined belongs to the user, and `userOnly` was computed from OUR text, not theirs.
      if (userOnly) userOnlySkills.push(stem);
    }
    // An old name keeps answering `/name`: user-only, so the model's catalogue lists the
    // skill once. Read off the already-filtered items, so excluding the target drops its
    // aliases; through `claim`, so manifest, prune and uninstall own them; not counted.
    // Only once the target's own claim held: a user's file at the target gets no alias
    // pointing at a skill this install never wrote.
    if (kind === 'skill' && host === 'claude' && !bobDialect && !agyDialect) {
      // The host announces the ALIAS's folder as the base directory, so a side-file pointer
      // climbs back to the target's.
      const aliasBody = skillDirOf ? body : stripSkillBodyLinks(
        pointSideFiles(lstripNewlines(text), stem, `${SKILL_DIR_PLACEHOLDER}/../${stem}`));
      for (const alias of aliasesOf(text)) {
        if (!writesAlias(installHost, alias)) continue;
        const aliasDest = path.join(skillsDir, alias, 'SKILL.md');
        if (!claim(aliasDest)) continue;
        write(aliasDest, `---\nname: ${alias}\ndescription: ${jsonDumps(aliasDescription(stem, text))}\n`
          + `disable-model-invocation: true\n---\n\n${aliasBody}`);
      }
    }
    if (kind === 'agent') nAgents += 1;
    else nSkills += 1;
  }
  // A side file follows its skill's claim, with one exception: a side file the previous emit
  // wrote stays maintained when the claim on SKILL.md no longer holds. That is a shipped skill
  // whose SKILL.md the user edited. The edit takes SKILL.md out of `owned` for good, and
  // skipping its side files here dropped them out too, so the prune deleted them: the kept
  // SKILL.md pointed at a file that was gone, and credited text lost its licence. A skill this host
  // never gets (`unwritten`) is no such case: its old licence would be a folder with no SKILL.md.
  for (const [stem, dest, text, source] of sideFiles) {
    if (unwritten.has(stem) || !(claimedSkills.has(stem) || claim.owned?.(dest)) || !claim(dest)) continue;
    if (text !== null) { write(dest, stripSkillBodyLinks(text)); continue; }
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFile(source, dest);
    written.push(dest);
  }
  return { nAgents, nSkills, written, userOnlySkills };
}
