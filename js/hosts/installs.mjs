/**
 * How a DEPLOYED install is recognised — the detection half and the registry-reading half, one subject.
 *
 * EXTRACTED IN P5f, and by the same arithmetic that produced `js/hosts/hosts.mjs` and
 * `js/build/source.mjs`: this is the third verb-set to need it. P5d wrote `themeOfDir` and
 * `footprintOfDir` inside `js/inspect/status.mjs` because `status` was the only caller; `diff`
 * renders its 'expected' copy in the theme and footprint the deployment actually uses, and
 * `rebuild-all` re-emits every install in its own theme, emit, footprint, posture and mode.
 * Three callers of one detector is where a private helper becomes a module.
 *
 * WHAT THE MOVE DID NOT DO, and it is the P5f brief's second blind spot answered by
 * measurement. `installedDefaults` still omitted posture and mode after P5f, because
 * `cmd_rebuild_all` never calls `_installed_defaults`: it calls `_posture_of_dir(root)` and
 * `_mode_of_dir(root)` directly, per install root, which is a different question from "what
 * did this machine install". **P5i is where the debt came due** — `collectSetupLines`
 * pre-selects three pickers off it — and the missing keys are now returned.
 * `status/posture-and-mode-in-the-carrier-change-nothing` stays exactly as valid as it was:
 * it is the positive control that the PANEL prints neither, and the panel reads two keys of
 * the five whatever the other three hold.
 *
 * WHAT A CELL CANNOT REACH HERE. `installTargets` walks `process.cwd()` and the five host
 * config dirs, and both are fenceable — `golden.cell_env` redirects HOME/XDG and every cell
 * chooses its own `cwd`. What it also walks is the persistent registry, which lives under
 * the redirected `$XDG_CONFIG_HOME` and is therefore fenceable too. So unlike `status`, none
 * of this module's inputs is the unfenceable `ROOT`; the `rebuild-all` cells seed real
 * installs and get real answers.
 *
 * That sentence was FALSE until wave 2 of the P0/P1 review: `installedDefaults` walked
 * `ROOT / "Harness"` and `ROOT.parent / "Harness"`, so on a checkout carrying a built
 * bundle every cell that seeded no emit marker read this developer's own install — four
 * web cells recorded it. Both candidates are gone, and the
 * claim is now true rather than aspirational.
 */
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

import {
  CONFIG, CONTEXT_WINDOWS, CONTEXT_WINDOW_MARKER, DEFAULT_CONTEXT_WINDOW, DEFAULT_LEARN, DEFAULT_TIERS, GATE_SWITCHES, LEARN_CHOICES, LEARN_MARKER, PACK_ORDER,
  RETIRED_KIT_IDS, TIERS_CHOICES, TIERS_MARKER, THEMES, WORKFLOW_PROVIDER_HEADING, discoverNames, linkedSkillIds, loadKits, resolveSkillNames,
} from '../build/source.mjs';
import {
  CARRIERS, CLAUDE_STYLE, DISABLED_STASH, GLOBAL_MANIFEST, HOSTS, SHARED_TIER_RE, agyChunkFiles, carriersFor, gateCarrierText, isHostGlobalDir,
  isSharedCarrier, liveRecordedHooks, resolvePath,
} from './hosts.mjs';
import { registryRoots } from './registry.mjs';
import { printErr, readText, readJsonMaybe, isFile, isDir } from '../lib/fs.mjs';
import { formatRepr, isDict } from '../lib/json.mjs';
import { comparePaths } from '../lib/paths.mjs';
import { bundleLeftovers, ownedWithin, recordedGates } from './owned.mjs';
import { prunableGates } from './settings-opencode.mjs';
import { claudeHookShell, hookShimPath, shimDeadPaths } from './shim.mjs';

export { carriersFor };

/**
 * `Path.read_text(encoding="utf-8")`, or null where Python raises OSError.
 *
 * `readText`, not a bare `readFileSync`: `read_text` opens in TEXT mode, so Python's
 * universal-newline decoding folds `\r\n` and a lone `\r` to `\n` before the caller ever
 * sees them, and `readFileSync` does not. Every caller here reads a single-line marker and
 * trims it, which is why the divergence sat latent through five phases — P6b's
 * `/api/profile` is the first consumer that hands the whole decoded text back out, and
 * `profile/a-seeded-profile-carries-its-fingerprint` failed on the CRLF the seeder wrote
 * AND on the sha256 of it. Fixed here rather than at that one call site: the multi-line
 * readers (`installs.mjs`'s AGENT.md sigil scan and carrier read, `uninstall.mjs`'s two)
 * all mirror a Python `read_text` too, so every one of them was wrong in the same way and
 * a guard at the new caller would have left them wrong.
 */
export function readMaybe(p) {
  try { return readText(p); } catch { return null; }
}

/** `json.loads(...)` of a file, or null. Its home is `js/lib/fs.mjs`; re-exported for its readers here. */
export { readJsonMaybe } from '../lib/fs.mjs';

// ---- the configured defaults ---------------------------------------------------------

/**
 * One reader for three keys where the Python has three near-identical functions. The fallback
 * differs per key and is the argument, so nothing is shared that is not actually the same:
 * each is `harness.config.json`'s value or a literal, with an unreadable or non-JSON file
 * falling through to the literal. NOT `configDefaults()` from the driver, which warns on a
 * corrupt file — these three are silent.
 */
function configuredDefault(key, fallback) {
  if (existsSync(CONFIG)) {
    const doc = readJsonMaybe(CONFIG);
    if (doc && typeof doc === 'object') return doc[key] ?? fallback;
  }
  return fallback;
}

export const defaultTheme = () => configuredDefault('theme', 'neutral');
export const defaultPosture = () => configuredDefault('posture', 'peer');
export const defaultMode = () => configuredDefault('mode', 'direct');

// There is deliberately no `defaultDoctrines()` beside the three above, and its absence is
// the invariant. `theme`, `posture` and `mode` may fall back to `harness.config.json` when an
// install does not say, because the worst a wrong answer does there is cosmetic. The pack
// selection is not like them: it decides whether the commit/push consent gate is wired, so
// resolving "this install does not say" out of a MACHINE-WIDE config file narrows every
// pre-2.3 install on its first upgrade — `{"doctrines":["craft"]}` and the gate is gone from
// carriers that never asked. Unknown resolves to ALL packs; see `doctrinesForBuild` below.
// The config value keeps exactly one legitimate reader: `configDefaults()` in
// `bin/build-driver.mjs`, which answers `geneseed build` — the case where there is no install to
// ask in the first place.

// ---- theme, footprint, posture, mode, read back off a deployed tree -----------------------

/**
 * `_build_render.theme_files` — shipped themes, `_`-prefixed scaffolds excluded.
 *
 * `dir` defaults to the checkout's own `themes/`, which is every caller but one: P2's
 * `syncThemes` is driven over a FIXTURE directory by the corpus in
 * `tests/unit/maintainer_tools.test.mjs`, because the tool it belongs to rewrites committed
 * files and cannot be gated against the real ones. A parameter, not a second enumeration —
 * a scaffold mistaken for a theme is exactly what this function exists to prevent, once.
 *
 * Sorted with `comparePaths` and not `.sort()`: the Python sorts `Path` objects, which compare
 * through `_str_normcase`, so on Windows `Cyberpunk.json` sorts before `bar.json` there and
 * after it under a bare code-unit sort. No shipped theme has an upper-case name, so no
 * emitted byte moves — it is the fixture corpus that can reach a name that does.
 */
export function themeFiles(dir = THEMES) {
  let names;
  try { names = readdirSync(dir); } catch { return []; }
  return names.filter((n) => n.endsWith('.json') && !n.startsWith('_'))
    .map((n) => path.join(dir, n)).sort(comparePaths);
}

/** Match a theme's unique LOADED_SIGIL in a carrier. */
function themeFromAgent(agentMd) {
  const text = readMaybe(agentMd);
  if (text === null) return null;
  for (const tf of themeFiles()) {
    const doc = readJsonMaybe(tf);
    const sig = (doc && typeof doc === 'object' ? doc.LOADED_SIGIL : '') || '';
    if (sig && text.includes(sig)) return path.basename(tf, '.json');
  }
  return null;
}

/**
 * The scan `themeOfDir`, `leadOfDir`, `doctrinesOfDir` and `excludedRulesOfDir` each wrote
 * out: try each carrier in order, first answer wins. `probe(carrierPath)` returns
 * `undefined` to mean "keep looking" and anything else — including `null` or `[]`, both
 * legitimate stop values for the two register readers below — to mean "stop, this is the
 * answer". `fallback` is what every caller's own trailing `return …;` supplied once the
 * whole list was exhausted with no answer.
 *
 * `host`, when given, narrows the scan to THAT HOST'S OWN carrier(s) via `carriersFor` —
 * `null` (the default) keeps today's full, host-agnostic `CARRIERS` walk, so every call site
 * this task's fix round did not touch is unchanged. Every exported reader below takes the
 * same optional `host` last, mirroring `trustOfDir`'s existing `(d, host = null)` shape one
 * screen down — this is not a new convention, it is that one applied to the carrier scan too.
 *
 * ⚠ HOST-NARROWED: THE FIRST CANDIDATE THAT EXISTS IS AUTHORITATIVE, EVEN IF ITS PROBE COMES
 * BACK `undefined`. `undefined` is overloaded on purpose for the host-agnostic walk above (it
 * means BOTH "this carrier is absent" and "this carrier exists but says nothing"), and that
 * is exactly right for `CARRIERS`, where only one entry can ever exist for a given host —
 * but `carriersFor` can return TWO paths for one host (OpenClaude's nested-then-bare
 * `CLAUDE.md`; Bob's `rules/geneseed.md`-then-`AGENTS.md`), and "exists but says nothing" is
 * the COMMON case for `excludedRulesOfDir`/`excludedSkillsOfDir` — their marker line is
 * written only when something is excluded. Falling through past an existing-but-silent own
 * carrier to the SECOND candidate let it read a sibling host's file that happens to sit at
 * that second path (root `CLAUDE.md`, for OpenClaude's second candidate, in a repo also
 * carrying a Claude install) — the fix-round-1 bug, reversed again. So once a host is given,
 * `isFile` on each candidate (checked AFTER the probe, so a non-existent file's `undefined`
 * still falls through to try the host's OWN next candidate — the one legitimate reason the
 * list has two entries) stops the walk at the first one that exists and returns `fallback`,
 * never a later file's answer.
 */
function firstCarrier(d, probe, fallback = null, host = null) {
  for (const carrier of (host === null ? CARRIERS : carriersFor(host))) {
    const carrierPath = path.join(d, carrier);
    const result = probe(carrierPath);
    if (result !== undefined) return result;
    if (host !== null && isFile(carrierPath)) {
      // Antigravity's carrier goes on in `rules/geneseed-<n>.md`, where every build so far put the
      // markers (Gemini review F8): each chunk is Geneseed's whole, probed in chunk order.
      if (host === 'antigravity') {
        for (const chunk of agyChunkFiles(carrierPath)) {
          const r = probe(chunk);
          if (r !== undefined) return r;
        }
      }
      return fallback;
    }
  }
  return fallback;
}

/**
 * A marker value that can only name a file directly in the themes dir: no separator, no `..`,
 * and not a `_`-prefixed scaffold.
 */
const THEME_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * The marker, else the sigil in one of five carriers.
 *
 * The marker's value becomes `<themes>/<name>.json` in `loadTheme`, so a path in it
 * (`../harness.config`) loaded any `.json` as a theme. A value that is not a plain name falls
 * through to the sigil scan, as a missing marker does. A plain name that is not shipped is
 * still RETURNED: `loadTheme` then refuses it loudly, which `status`/`rebuild-all`/`migrate`
 * cells pin ("unknown theme 'nosuchtheme'"), rather than a typo going unnoticed.
 *
 * `host`, when given, narrows the sigil scan to that host's own carrier — see `firstCarrier`.
 *
 * ⚠ THE ROOT MARKER ITSELF IS HOST-NARROWED TOO (host-compat B1, round 3): `driver.mjs` writes
 * it at `d` unconditionally for a GLOBAL emit (every host's `-global` arm, the `writeText`
 * right after `writeMarkers`), but at PROJECT scope only for a host whose emit calls `build()`
 * directly — today that is `opencode` alone; the CLAUDE-STYLE hosts (`claude`/`bob`/
 * `openclaude`, `CLAUDE_STYLE` below) go through `claudeShaped` instead, which never calls it
 * (`driver.mjs`'s own comment: "Deliberately not written for the claude/bob/openclaude
 * PROJECT emits"). So a claude-style host must distrust this marker UNLESS `d` is provably
 * that host's OWN global config dir — `isHostGlobalDir` (`hosts.mjs`), which is what makes this
 * scope-correct without a `scope` parameter: at ANY other `d` (a project root, or another
 * host's global dir entirely) a claude-style host's project emit never wrote this file, so a
 * present one is a SIBLING's (`opencode`'s project marker, in a shared repo — the B1 failure,
 * reached a third way) and `themeOfDir` falls through to `firstCarrier`'s sigil scan instead,
 * exactly as it already must for a claude-style host's own project installs.
 */
export function themeOfDir(d, host = null) {
  let trust = host === null || !CLAUDE_STYLE.includes(host);
  // A `configDir()` that throws cannot prove `d` is the global: distrust the marker.
  try { trust ||= isHostGlobalDir(host, d); } catch { /* sigil scan below */ }
  if (trust) {
    const marker = path.join(d, '.geneseed-theme');
    if (isFile(marker)) {
      const name = (readMaybe(marker) ?? '').trim();
      if (THEME_NAME_RE.test(name)) return name;
    }
  }
  return firstCarrier(d, (carrierPath) => themeFromAgent(carrierPath) || undefined, null, host);
}

const FOOTPRINTS = ['lean', 'full'];

/**
 * `status` reads no footprint row at all; the WARN is why this function is ported there, and
 * `diff` and `rebuild-all` read the RETURN value as well. An unrecognised marker is reported
 * rather than swallowed (Rule V, *Surface Failures* — VII before the three-tier renumber, and
 * VII now names *Least Privilege*), and a compared stderr is what makes that observable —
 * `status/a-bogus-footprint-marker-warns-on-stderr` is the cell.
 */
export function footprintOfDir(d) {
  const marker = path.join(d, '.geneseed-footprint');
  if (isFile(marker)) {
    const v = (readMaybe(marker) ?? '').trim();
    if (FOOTPRINTS.includes(v)) return v;
    if (v) {
      printErr(`[geneseed] WARN: ${marker} holds unknown footprint ${formatRepr(v)} — `
        + `reading it as 'full'. Known: ${FOOTPRINTS.join(', ')}.\n`);
    }
  }
  return 'full';
}

/**
 * CONTENT-detected, not markered.
 *
 * The inlined `## Posture` / `## Mode` section opens with a distinctive `**<Name>**` lead, so
 * a deployed install carries its register in the prose and needs no extra marker file. The
 * two Python functions are identical but for which name list they scan, which is the argument
 * here — and the list comes from `discoverNames`, the same call the driver's `--posture`
 * choices come from, so a new posture file is detectable and buildable in one change.
 *
 * `str.capitalize()` is NOT `s[0].toUpperCase() + s.slice(1)`: Python lowercases the REST of
 * the string, so a posture file named `Foreman` renders `**Foreman**` and one named `FOREMAN`
 * would be scanned for as `**Foreman**` by both implementations only if this reproduces the
 * lowercasing. Every shipped name is already lowercase, which is exactly why the difference
 * would go unnoticed — the former Python corpus covered it, and no test drives it now.
 */
export function capitalize(s) {
  return s.length ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s;
}

function leadOfDir(d, names, host = null) {
  return firstCarrier(d, (carrierPath) => {
    const text = readMaybe(carrierPath);
    if (text === null) return undefined;
    for (const name of names) {
      if (text.includes(`**${capitalize(name)}**`)) return name;
    }
    return undefined;
  }, null, host);
}

export const postureOfDir = (d, host = null) => leadOfDir(d, discoverNames('postures', 'peer'), host);
export const modeOfDir = (d, host = null) => leadOfDir(d, discoverNames('modes', 'direct'), host);

/**
 * The default trust preset, read back off a deployed install — `null` when neither home below is
 * deployed there.
 *
 * TWO HOMES, THE LOOP SKILL FIRST. The loop skill is a member of the `factories` kit, off by
 * default, so most installs lack it; a build off the default preset also writes `Trust preset: <name>`
 * in its carrier, and that is read when no skill answers. No line and no skill is null, which
 * every caller reads as the default. The skill renders a literal
 * `Default trust preset: **<Label>**` line, and this scans the places an emit lands it: the
 * native layer (`skills/loop/SKILL.md`, in the root itself for a global install and under the
 * host's `projectMarker` for a project one) and the plain bundle (`skills/loop.md`).
 *
 * `host` narrows the project dirs to that host's own: in a repo carrying `.opencode/` AND
 * `.claude/`, the Claude row otherwise read OpenCode's preset, since OpenCode comes first in
 * `HOSTS`. Without it every host's dir is tried, in `HOSTS` order — the caller that has no host.
 */
const TRUST_RE = /^Default trust preset: \*\*(Prudent|Balanced|Aggressive)\*\*/m;
const TRUST_LINE_RE = /^Trust preset:[ \t]*(prudent|balanced|aggressive)[ \t]*\r?$/m;
export function trustOfDir(d, host = null) {
  const rows = host === null ? HOSTS : HOSTS.filter((h) => h.host === host);
  for (const base of ['', ...rows.map((h) => h.projectMarker)]) {
    for (const rel of [['skills', 'loop', 'SKILL.md'], ['skills', 'loop.md']]) {
      const m = TRUST_RE.exec(readMaybe(path.join(d, base, ...rel)) ?? '');
      if (m) return m[1].toLowerCase();
    }
  }
  return firstCarrier(d, (p) => TRUST_LINE_RE.exec(readMaybe(p) ?? '')?.[1], null, host);
}

/** The `Active packs:` marker line the template emits, in one of the five carriers. */
const ACTIVE_PACKS_RE = /^Active packs:[ \t]*(.+?)[ \t]*$/m;

/**
 * The doctrine packs a DEPLOYED install carries — the third register read back off disk,
 * beside `postureOfDir` and `modeOfDir`, and the first that is a SET.
 *
 * MARKERED IN PROSE, like posture and mode and unlike theme/footprint: `src/AGENT.md.tmpl`
 * writes a literal `Active packs: <list>` line under the doctrines section, so no extra dotfile
 * has to survive a copy. The label is NOT token-substituted, so a themed bundle still answers.
 *
 * ⚠ THREE RETURN STATES, AND THE NULL IS THE SAFETY ONE.
 *   - `null` — no marker in any carrier. That is a pre-migration install, or a carrier that
 *     never had one, and it means "unknown", NOT "no packs". Every consumer must read it as
 *     the process pack being ACTIVE, so the commit/push consent gate stays installed. Write
 *     `doctrinesOfDir(root)` into an explicit `=== null` / `??` test — never
 *     `doctrinesOfDir(root)?.includes('process')`, which is falsy on `null` and would strip
 *     the gate from every existing install on its next upgrade.
 *   - `[]` — the marker is present and reads `none`. A deliberate empty selection (invariants
 *     and ontology only) and a real configuration: the gate comes OFF.
 *   - a list — the packs named, re-ordered through `PACK_ORDER`, because this value is
 *     compared against a marker the build writes in that order.
 *
 * A marker line this checkout cannot read WHOLE falls back to `null` rather than to whatever
 * part of it did parse, for the same reason: a corrupt line is unknown, and unknown fails
 * closed. ⚠ "Whole" is the strict word and it is what the first cut of this got wrong. The
 * regex is single-line, so a marker a wrapper had folded — `Active packs: craft, rigor,\nops,
 * process` — matched its first half, every name in that half was known, and the function
 * answered the NARROWED set `['craft','rigor']` with no complaint. That is fail-OPEN against
 * this docblock's own promise: the process pack disappears from an install that has it, and
 * the gate goes with it. So every comma-separated field must be non-empty AND a pack this
 * checkout ships; one that is not condemns the whole line to `null`. A trailing comma is
 * exactly the empty field a fold leaves behind, which is what makes this catch it.
 */
export function doctrinesOfDir(d, host = null) {
  return firstCarrier(d, (carrierPath) => {
    const text = readMaybe(carrierPath);
    if (text === null) return undefined;
    // Only the managed block of a shared CLAUDE.md/AGENTS.md, as `gateOfDir` reads: a line the agent
    // appended outside it would otherwise drop packs, and their hooks, at the next rebuild.
    const m = ACTIVE_PACKS_RE.exec(gateCarrierText(carrierPath, text));
    if (!m) return undefined;
    if (m[1] === 'none') return [];
    const named = m[1].split(',').map((s) => s.trim());
    if (!named.every((n) => PACK_ORDER.includes(n))) return null;
    return PACK_ORDER.filter((pk) => named.includes(pk));
  }, null, host);
}

/**
 * `doctrinesOfDir` with the `null` RESOLVED — the one spelling every build-side consumer uses.
 *
 * ⚠ UNKNOWN RESOLVES TO ALL PACKS, NEVER TO A CONFIG VALUE. `doctrinesOfDir`'s docblock puts
 * the rule on the reader; this function is what makes it true of the readers, because the
 * previous shape (`doctrinesOfDir(root) ?? defaultDoctrines()`) left every consumer free to
 * pick its own fallback and all five of them picked `harness.config.json`. With
 * `{"doctrines":["craft"]}` in that file, an `upgrade`/`rebuild-all`/`migrate` re-emitted every
 * pre-2.3 install at ONE pack and took the commit/push consent gate off installs whose owners
 * had never been asked — the exact outcome the fail-closed reading exists to prevent, and it
 * got WIDER when the reader was hardened, because more inputs now answer `null`.
 *
 * A config value is a legitimate default only where there is NO INSTALL TO ASK: a fresh
 * `geneseed build`, which `configDefaults()` in `bin/build-driver.mjs` answers. Anything holding a
 * directory has an install to ask, so it calls this and never the config.
 *
 * `[]` still passes through untouched — a marker that reads `none` is an answer, not a silence.
 */
export function doctrinesForBuild(d, host = null) {
  return doctrinesOfDir(d, host) ?? [...PACK_ORDER];
}

/** `Excluded rules: process 7, craft 3` — the marker's optional second line. */
const EXCLUDED_RULES_RE = /^Excluded rules:[ \t]*(.+?)[ \t]*$/m;

/**
 * The individual doctrine rules a DEPLOYED install left out — the second axis, read back.
 *
 * ⚠ ITS NULL SEMANTICS ARE THE OPPOSITE OF `doctrinesOfDir`'S, AND THAT IS THE POINT. A
 * missing `Active packs:` line means "this install does not say", which has to resolve to
 * ALL packs or a pre-migration install loses its consent gate on the next upgrade. A missing
 * `Excluded rules:` line means "nothing was excluded" — because the line is only ever written
 * when something is, so its absence is a STATEMENT rather than a silence. Both answers fail
 * closed: unknown packs bind the most, unknown exclusions take away the least. They only look
 * inconsistent until you ask which direction is safe for each.
 *
 * That is also what makes this backward compatible by construction: every install that exists
 * today has no such line, reads as `[]`, and behaves exactly as it does now.
 *
 * A malformed entry condemns the whole line to `[]` rather than to the part that parsed —
 * same rule as the pack list, same reason, opposite default. Half an exclusion list would
 * take away rules nobody named.
 */
export function excludedRulesOfDir(d, host = null) {
  return firstCarrier(d, (carrierPath) => {
    const text = readMaybe(carrierPath);
    if (text === null) return undefined;
    // The managed block only, as above: an exclusion drops a rule's hook too.
    const m = EXCLUDED_RULES_RE.exec(gateCarrierText(carrierPath, text));
    if (!m) return undefined;
    if (m[1] === 'none') return [];
    const named = m[1].split(',').map((s) => s.trim());
    // `<pack> <n>` on the page, `<pack>.<n>` in the code — the same asymmetry the rendered
    // line documents. A name this checkout does not ship is a corrupt line, not a hint.
    const ids = named.map((s) => {
      const parts = s.split(/[ \t]+/);
      return parts.length === 2 && PACK_ORDER.includes(parts[0]) && /^\d+$/.test(parts[1])
        ? `${parts[0]}.${Number(parts[1])}` : null;
    });
    if (!ids.every(Boolean)) return [];
    return [...new Set(ids)].sort();
  }, [], host);
}

/** `Excluded skills: bruno, daydream` — written only when something is excluded. */
const EXCLUDED_SKILLS_RE = /^Excluded skills:[ \t]*(.+?)[ \t]*$/m;

/**
 * The skills a DEPLOYED install left out, read back so `upgrade`, `rebuild-all` and `diff`
 * re-render the same set. Same semantics as `excludedRulesOfDir`: a missing line is `[]`
 * (nothing excluded), and a name this checkout does not ship condemns the whole line to `[]`
 * — re-admitting a skill is the safe direction, and the flag would refuse the name anyway.
 *
 * A name that only got OLDER is not unknown: an alias reads back as its target and a retired
 * name drops out (`resolveSkillNames`), so a skill merge does not quietly re-admit everything
 * else the install left out. Silent unless the caller passes `notify` — status, diff and the
 * console call this on every read; the replays that rebuild an install (`rebuild-all`,
 * `upgrade`, `migrate`) pass it. `host` comes second, the same `(d, host)` order as its
 * siblings `excludedRulesOfDir`/`doctrinesOfDir`, so the marker readers call alike.
 */
export function excludedSkillsOfDir(d, host = null, notify = null) {
  return firstCarrier(d, (carrierPath) => {
    const text = readMaybe(carrierPath);
    if (text === null) return undefined;
    const m = EXCLUDED_SKILLS_RE.exec(text);
    if (!m) return undefined;
    const { ids, notices, unknown } = resolveSkillNames(m[1].split(',').map((s) => s.trim()).filter(Boolean));
    if (unknown.length) return [];
    if (notify) for (const n of notices) notify(n);
    // A skill some spec LINKS to became protected after the install was made (F1: relative links
    // count): the flag would refuse the name and break every replay, and re-admitting a skill is
    // the safe direction, so the exclusion is dropped with a notice, as an alias to a linked skill is.
    const linked = ids.length ? linkedSkillIds() : [];
    const kept = ids.filter((n) => !linked.includes(n));
    if (notify) for (const n of ids.filter((x) => linked.includes(x))) notify(`'${n}' is linked to by another skill and cannot be excluded — exclusion dropped`);
    return kept;
  }, [], host);
}

/** `Active kits: spring-boot` — written only when a kit is on; the skills line's shape. */
const KITS_RE = /^Active kits:[ \t]*(.+?)[ \t]*$/m;

/**
 * The kits a DEPLOYED install has on, read back so `rebuild-all`, `upgrade`, `migrate`, `diff`, the wizard
 * and the console re-render them (spec A3). A missing line is `[]`: no kits, the old install's
 * state. Unlike `excludedSkillsOfDir`, a name this checkout does not ship drops ALONE, with a
 * notice (spec R2): a retired kit must never reach `--kits`, which refuses it and would fail the
 * whole `rebuild-all`, and the kits beside it are still the owner's choice. Silent without `notify`.
 */
export function kitsOfDir(d, host = null, notify = null) {
  return firstCarrier(d, (carrierPath) => {
    const text = readMaybe(carrierPath);
    if (text === null) return undefined;
    const m = KITS_RE.exec(text);
    if (!m) return undefined;
    const known = loadKits();
    const names = [...new Set(m[1].split(',').map((s) => s.trim()).filter(Boolean))].sort();
    for (const k of names.filter((n) => !known.has(n))) {
      notify?.(Object.hasOwn(RETIRED_KIT_IDS, k)
        ? `kit '${k}' was retired (${RETIRED_KIT_IDS[k]}) — dropped`
        : `kit '${k}' is not shipped by this Geneseed — dropped`);
    }
    return names.filter((n) => known.has(n));
  }, [], host);
}


/**
 * Was this install built by a Geneseed that knows the `superpowers` kit? Read off the carrier: such
 * a build writes either `Active kits: ... superpowers` or, with the kit off, the Workflow provider
 * block (`WORKFLOW_PROVIDER_HEADING`). An older build writes neither. The migration of an install made
 * before the kit (`js/maintain/kit-migration.mjs`) reads this beside the release the marker records,
 * because a build made after the kit but before its release carries the old release number.
 * `null` when there is no Geneseed carrier to read: nothing is installed there to migrate.
 */
export function kitAwareOfDir(d, host = null) {
  return firstCarrier(d, (carrierPath) => {
    const text = readMaybe(carrierPath);
    if (text === null) return undefined;
    // A carrier with no `Active packs:` line is not one Geneseed rendered (a file the user wrote
    // and the emit kept): there is nothing in it to migrate, so it reads like no carrier at all.
    if (!/^Active packs:/m.test(text)) return undefined;
    const line = KITS_RE.exec(text);
    return new RegExp(`^${WORKFLOW_PROVIDER_HEADING}\\r?$`, 'm').test(text) || (line !== null && /(^|[ ,])superpowers\b/.test(line[1]));
  }, null, host);
}

/**
 * Whether a DEPLOYED install reads the shared tier (`--shared-tier on`), read back so `rebuild-all`,
 * `upgrade`, `diff`, the wizard and the console re-render it. A missing line is `false`: the default
 * is off, and the marker is only ever written when on (the skills line's contract).
 */
export function sharedTierOfDir(d, host = null) {
  return firstCarrier(d, (carrierPath) => {
    const text = readMaybe(carrierPath);
    if (text === null) return undefined;
    return SHARED_TIER_RE.test(text) || undefined;
  }, false, host);
}

const CONTEXT_WINDOW_RE = new RegExp(`^${CONTEXT_WINDOW_MARKER}:[ \\t]*(\\S+?)[ \\t]*\\r?$`, 'm');

/**
 * The context window a DEPLOYED install was built for (`--context-window`), read back so
 * `rebuild-all`, `upgrade`, `diff`, the wizard, profiles and the console re-render it. A missing
 * line is the default: the marker is only ever written off it (the kits line's contract), and an
 * install older than the option is a default install. A value this checkout does not know reads
 * as the default too, so a hand-edited line can never reach `--context-window` and refuse a rebuild.
 */
export function contextWindowOfDir(d, host = null) {
  return firstCarrier(d, (carrierPath) => {
    const text = readMaybe(carrierPath);
    if (text === null) return undefined;
    const m = CONTEXT_WINDOW_RE.exec(text);
    if (!m) return undefined;
    return Object.hasOwn(CONTEXT_WINDOWS, m[1]) ? m[1] : DEFAULT_CONTEXT_WINDOW;
  }, DEFAULT_CONTEXT_WINDOW, host);
}

const TIERS_RE = new RegExp(`^${TIERS_MARKER}:[ \\t]*(\\S+?)[ \\t]*\\r?$`, 'm');

/**
 * The sub-agent tier routing a DEPLOYED install was built with (`--tiers`), read back so
 * `rebuild-all`, `upgrade`, `diff` and the guard re-render it. A missing line is the default
 * (`off`): the marker is only ever written off it, so an install older than the option is a
 * default install. A value this checkout does not know reads as the default too, so a
 * hand-edited line can never reach `--tiers` and refuse a rebuild.
 */
export function tiersOfDir(d, host = null) {
  return firstCarrier(d, (carrierPath) => {
    const text = readMaybe(carrierPath);
    if (text === null) return undefined;
    const m = TIERS_RE.exec(text);
    if (!m) return undefined;
    return TIERS_CHOICES.includes(m[1]) ? m[1] : DEFAULT_TIERS;
  }, DEFAULT_TIERS, host);
}

const LEARN_RE = new RegExp(`^${LEARN_MARKER}:[ \\t]*(\\S+?)[ \\t]*\\r?$`, 'm');

/**
 * The learn model a DEPLOYED install was built with (`--learn`), read back so `rebuild-all`,
 * `upgrade`, `diff` and the guard re-render it. A missing line is the default (`light`): the
 * marker is only ever written off it, so an install older than the option is a default install.
 * An unknown value reads as the default too, so a hand-edited line can never reach `--learn`
 * and refuse a rebuild.
 */
export function learnOfDir(d, host = null) {
  return firstCarrier(d, (carrierPath) => {
    const text = readMaybe(carrierPath);
    if (text === null) return undefined;
    const m = LEARN_RE.exec(text);
    if (!m) return undefined;
    return LEARN_CHOICES.includes(m[1]) ? m[1] : DEFAULT_LEARN;
  }, DEFAULT_LEARN, host);
}

/**
 * Whether a DEPLOYED install keeps one law's hook gate armed — `true` (armed) or `false` (its
 * `<marker>: off` line, written by a build with that gate's `--no-*-gate` flag; `GATE_SWITCHES`).
 * Read back so `upgrade`, `rebuild-all`, `diff` and the console re-render the same switch.
 * FAILS CLOSED: a missing line, a missing carrier, or any value but exactly `off` reads as
 * armed, because the line is only ever written when the gate is off and a gate is the thing a
 * misread must never take away. Read through `gateCarrierText`: in a `CLAUDE.md` or `AGENTS.md`,
 * only the managed block counts, or an unasked append to the user's file would disarm the next rebuild.
 */
function gateOfDir(d, marker, host = null) {
  const re = new RegExp(`^${marker}:[ \\t]*(.+?)[ \\t]*$`, 'm');
  return firstCarrier(d, (carrierPath) => {
    const text = readMaybe(carrierPath);
    if (text === null) return undefined;
    const m = re.exec(gateCarrierText(carrierPath, text));
    if (!m) return undefined;
    return m[1] !== 'off';
  }, true, host);
}

/** Every switchable gate of a deployed install, keyed as `makeCfg` and `installProfile` key them. */
export function gatesOfDir(d, host = null) {
  return Object.fromEntries(GATE_SWITCHES.map((g) => [g.key, gateOfDir(d, g.marker, host)]));
}

// ---- what host a deployed dir belongs to ---------------------------------------------

export function claudeReadManifest(cfgDir) {
  const data = readJsonMaybe(path.join(cfgDir, GLOBAL_MANIFEST));
  return isDict(data) ? data : {};
}

/**
 * Does another ACTIVE Claude-style install in the same root still record `file` as its carrier?
 * Asked before a carrier block is taken out of a file this install no longer writes: Antigravity's
 * project carrier moved from the root `AGENTS.md` into `.agents/AGENTS.md` (D14), and an earlier
 * emit's block at the root is Bob's preamble too while a Bob install there claims the file. Only a
 * shared carrier (`isSharedCarrier`) and only a sibling marker dir of `cfg`'s root. A disabled
 * sibling has stashed its block and writes it back on reactivate, so it claims nothing live.
 */
export function carrierClaimedElsewhere(cfg, file) {
  if (!isSharedCarrier(file)) return false;
  const root = path.dirname(cfg);
  return HOSTS.some((spec) => {
    if (!CLAUDE_STYLE.includes(spec.host) || !spec.projectMarker) return false;
    const other = path.join(root, spec.projectMarker);
    if (comparePaths(other, cfg) === 0 || !isFile(path.join(other, GLOBAL_MANIFEST))) return false;
    if (isDir(path.join(other, DISABLED_STASH, spec.host))) return false;
    const rel = claudeReadManifest(other).managed?.claude_md?.rel;
    return typeof rel === 'string' && comparePaths(resolvePath(path.join(other, rel)), resolvePath(file)) === 0;
  });
}

/**
 * Keyed on the `managed` MAP, not on `claude_md`: a Bob
 * global emit ships no AGENTS.md and records no `claude_md`, and still needs the
 * Claude-style reversal.
 */
export function manifestIsClaude(cfgDir) {
  return isDict(claudeReadManifest(cfgDir).managed);
}

/** The tier root a carrier renders: the absolute `user-rules.md` of its session-start line. */
const RENDERED_RULES_RE = /`((?:[A-Za-z]:)?\/[^`\n]*)\/user-rules\.md`/;

/**
 * What `dir`'s carriers say of the tier: their text, and the root they render. null is relative;
 * undefined is no carrier to ask (it was deleted), so the emit decides as it would for a new install.
 * Every re-render of a deployed install takes this root, like its theme and footprint: a failed
 * tier creation leaves it relative, and a reference rendered absolute would be drift no rebuild clears.
 */
export function renderedTier(dir, host) {
  const text = ['AGENT.md', ...carriersFor(host)].map((c) => readMaybe(path.join(dir, c)) ?? '').join('\n');
  return { text, root: text.includes('user-rules.md') ? RENDERED_RULES_RE.exec(text)?.[1] ?? null : undefined };
}

/**
 * A marker's emit name fixes (host, scope). Derived from
 * `HOSTS`, whose emit names are `<host>` and `<host>-global`, so a new host is one row there.
 */
export const EMIT_HOST_SCOPE = new Map(HOSTS.flatMap(({ host }) => [
  [host, [host, 'project']], [`${host}-global`, [host, 'global']],
]));

/**
 * The inverse: `'<host> <scope>'` -> the emit name that installs it. One map for the two
 * readers that had a hand copy each: `rebuild-all`'s default for an install with no marker
 * (`js/build/generate.mjs`) and the console's install command (`js/web/actions.mjs`).
 */
export const EMIT_FOR = new Map([...EMIT_HOST_SCOPE].map(([emit, [host, scope]]) => [`${host} ${scope}`, emit]));

/** `root`'s own marker, resolved, or null. */
export function emitHostScopeOf(root) {
  const emit = readMaybe(path.join(root, '.geneseed-emit'));
  if (emit === null) return null;
  return EMIT_HOST_SCOPE.get(emit.trim()) ?? null;
}

/**
 * Where a Claude-STYLE install keeps its manifest.
 *
 * The config dir itself for a global install; `<repo>/<project_marker>` for a project one.
 * Host-aware so Bob and OpenClaude ride the whole Claude lifecycle with only the subdir
 * differing, and the marker comes from `HOSTS` rather than a literal for that reason.
 */
export function claudeCfg(root, scope, host = 'claude') {
  if (scope === 'global') return root;
  const spec = HOSTS.find((h) => h.host === host);
  return path.join(root, spec ? spec.projectMarker : '.claude');
}

function claudeState(root, scope = 'global', host = 'claude') {
  const cfg = claudeCfg(root, scope, host);
  if (isDir(path.join(cfg, DISABLED_STASH, host))) return 'disabled';
  return existsSync(path.join(cfg, GLOBAL_MANIFEST)) ? 'active' : 'absent';
}

/** 'global' | 'project' | null. */
export function installKind(root) {
  if (existsSync(path.join(root, GLOBAL_MANIFEST))) return 'global';
  if (isDir(path.join(root, '.opencode'))) return 'project';
  return null;
}

/**
 * What the last emit left at `root` that is not Geneseed's copy, for the console: `kept`, the
 * files that are the user's at a path Geneseed ships (an edit to a shipped skill, or a file of
 * theirs under a shipped name), and `stale`, the retired skills an older build left in a bundle.
 * Rels are spelled from `root`, the way the user would find them.
 *
 * Read off what the emit recorded (the manifest's `kept`, and for an OpenCode project the
 * bundle marker at the root), never by rendering, so a page poll can afford it. Each entry
 * only while its file still exists: a file the user removed since is no leftover. A build
 * with `--force` replaces the first kind and removes the second.
 */
export function leftoversOf(root, host = 'opencode', scope = 'global') {
  const cfg = scope === 'project' ? claudeCfg(root, 'project', host) : root;
  const prefix = scope === 'project' ? `${path.basename(cfg)}/` : '';
  const man = claudeReadManifest(cfg);
  const recorded = isDict(man) && Array.isArray(man.kept) ? man.kept : [];
  const kept = ownedWithin(cfg, recorded.filter((r) => typeof r === 'string'))
    .filter((r) => isFile(path.join(cfg, r))).map((r) => `${prefix}${r}`);
  let stale = [];
  if (host === 'opencode' && scope === 'project') {
    const bundle = bundleLeftovers(root);
    kept.push(...bundle.kept);
    stale = bundle.stale;
  }
  return { kept: kept.sort(), stale };
}

/**
 * The `permission.bash` gates a `--prune-gates` rebuild of this OpenCode install would remove:
 * owned keys whose rule this install has off, still at Geneseed's verdict, and absent from its
 * `bash_gates` record (an `opencode.json` written before 5.2.0). The console shows them beside
 * the leftovers and offers that rebuild. Read with the install's OWN choices — packs, excluded
 * rules, the deletion gate — so it names what the console's prune would take, not a guess.
 * Every other host has no such block: `{ keys: [] }`.
 */
export function strandedGatesOf(root, host = 'opencode', scope = 'global') {
  if (host !== 'opencode') return { keys: [], commented: false };
  const manifest = scope === 'project' ? path.join(root, '.opencode', GLOBAL_MANIFEST)
    : path.join(root, GLOBAL_MANIFEST);
  return prunableGates(path.join(root, 'opencode.json'), doctrinesForBuild(root, host),
    excludedRulesOfDir(root, host), gatesOfDir(root, host).deletionGate,
    recordedGates(readJsonMaybe(manifest)));
}

/** 'active' | 'disabled' | 'absent'. */
export function installState(root, host = 'opencode', scope = 'global') {
  if (CLAUDE_STYLE.includes(host)) return claudeState(root, scope, host);
  if (isDir(path.join(root, DISABLED_STASH))) return 'disabled';
  return installKind(root) !== null ? 'active' : 'absent';
}

/**
 * Host-compat verdict I1: an OpenClaude PROJECT install is additive, never exclusive — it loads
 * its own `<repo>/.openclaude/CLAUDE.md` **and** whatever root `CLAUDE.md`/`AGENTS.md` a claude
 * or bob PROJECT install already wrote there (`B/src/utils/claudemd.ts` l.904-928; `CARRIERS`
 * above deliberately leaves the root file untouched for OpenClaude so a Claude/Bob install can
 * share the repo). There is no clean fix: excluding the root file would hide the user's OWN
 * content in it too, so the only thing `status`/`doctor` can do is say the doubling exists.
 *
 * Antigravity is not a third source: its project carrier is `.agents/AGENTS.md` inside its own
 * layer (`carrierInLayer`), which OpenClaude never reads, and it leaves the root file untouched.
 *
 * `installState` on the two hosts is enough — a claude/bob PROJECT install is 'active' only
 * once it has actually written its own `.claude`/`.bob` manifest, which is exactly when it has
 * also written the root carrier.
 */
export function openclaudeDualHarnessRoot(root) {
  if (installState(root, 'openclaude', 'project') !== 'active') return false;
  return installState(root, 'claude', 'project') === 'active'
    || installState(root, 'bob', 'project') === 'active';
}

/** Every PROJECT root `installTargets()` reaches where `openclaudeDualHarnessRoot` is true. */
export function openclaudeDualHarnessRoots() {
  const roots = new Set();
  for (const [, scope, root] of installTargets()) {
    if (scope === 'project') roots.add(resolvePath(root));
  }
  return [...roots].filter(openclaudeDualHarnessRoot).sort(comparePaths);
}

/** (host, scope, root) for every registered root. */
export function registeredTargets(opts) {
  const out = [];
  for (const root of registryRoots(opts)) {
    const hs = emitHostScopeOf(root);
    if (hs) out.push([hs[0], hs[1], root]);
  }
  return out;
}

/**
 * Every (host, scope, root) an install may live at,
 * most-local first.
 *
 * De-duplicated on the (host, RESOLVED path) pair, which is three behaviours in one rule: a
 * cwd carrying both `.opencode/` and `.claude/` yields two correctly-typed rows, a cwd that
 * IS a global config dir never doubles its own host's row, and a registered root that is also
 * the cwd never doubles either. `resolvePath` rather than `path.resolve` because Python's
 * `Path.resolve()` returns the filesystem's own casing — on Windows two spellings of the same
 * directory differ as strings and not as installs, and this Set is keyed by string.
 */
export function installTargets(opts) {
  const out = [];
  const seen = new Set();

  const add = (host, scope, root) => {
    // A "project" whose marker dir IS this host's global (`isHostGlobalDir`: the env-resolved
    // dir, the default `~/<marker>`, or a `-global` emit) is the global install seen from its
    // parent (the daemon's cwd is $HOME, where $HOME/.claude == ~/.claude) — not a separate
    // project. Surfacing it would alias the global's files, and `rebuild-all` would re-emit it
    // as a project rooted at $HOME (final review C2, under `$CLAUDE_CONFIG_DIR`).
    if (scope !== 'global') {
      try {
        const spec = HOSTS.find((h) => h.host === host);
        if (isHostGlobalDir(host, path.join(root, spec.projectMarker))) return;
      } catch { /* best-effort */ }
    }
    const key = `${host}\0${resolvePath(root)}`;
    if (!seen.has(key)) { seen.add(key); out.push([host, scope, root]); }
  };

  const cwd = process.cwd();
  for (const { host, projectMarker } of HOSTS) {
    if (isDir(path.join(cwd, projectMarker))) add(host, 'project', cwd);
  }
  for (const { host, configDir } of HOSTS) {
    try { add(host, 'global', configDir()); } catch { /* a missing host dir is not fatal */ }
  }
  for (const [host, scope, root] of registeredTargets(opts)) add(host, scope, root);
  return out;
}

/**
 * Each Claude install whose emitted hook FORM no longer matches this machine's hook shell
 * (`claudeHookShell`) — the "Git Bash removed after the emit" gap, which otherwise
 * reports nothing: hooks signal through stdout and Claude treats a parse error as non-blocking.
 *
 * Bash form with Git Bash now gone is a PROBLEM: `context`/`learn` fail open under PowerShell
 * (no `onFailure`, so a launch failure there is still non-blocking) while the two gates,
 * being gates, fail CLOSED instead (`onFailure: "block"` blocks every Bash/PowerShell/Write/Edit/
 * NotebookEdit call until `rebuild-all` re-emits the PowerShell form) — worse for the user
 * either way, so the message below still reports it as drift needing a rebuild; it does not
 * distinguish the two outcomes. PowerShell form with Git Bash now present is a `[note]`: the hooks work,
 * they only pay PowerShell's startup. Read from the recorded claims the settings file still
 * carries (`liveRecordedHooks`) — the form the emit wrote, not re-derived; Windows only, since
 * nowhere else has two hook shells. `targets` and `platform` are parameters so a test can hand
 * it a sandboxed install and `gateSummary` its own config dirs.
 */
export function hookShellProblems(targets = installTargets(), platform = process.platform) {
  if (platform !== 'win32') return [];
  const now = claudeHookShell(process.env, platform);
  const out = [];
  for (const [host, scope, root] of targets) {
    // A disabled install's manifest still records the hooks it unwired: nothing runs, so
    // nothing drifts.
    if (host !== 'claude' || claudeState(root, scope) !== 'active') continue;
    const cfg = claudeCfg(root, scope);
    const handlers = liveRecordedHooks(cfg);
    if (!handlers.length) continue;
    const was = handlers.some(([, h]) => h.shell === 'powershell') ? 'powershell' : 'bash';
    if (was === now) continue;
    out.push(was === 'bash'
      ? `[hooks] ${cfg}: hooks were emitted for Git Bash, which is no longer found, so Claude `
        + 'Code runs them under PowerShell where context/learn fail open (no effect) and '
        + 'git-gate/rule-gate now BLOCK every call instead of gating it - run: geneseed rebuild-all, '
        + 'then confirm with: geneseed doctor --probe'
      : `[note] ${cfg}: hooks were emitted for PowerShell, but Git Bash is now found - they work, `
        + 'and pay PowerShell startup on every call; geneseed rebuild-all switches them back');
  }
  return out;
}

/**
 * Each active Antigravity install whose `hooks.json` runs its hooks through a path that is gone:
 * the shim its commands bake, or the node and entry that shim names (`shimDeadPaths`). Since agy
 * runs a broken hook as if it said nothing, the gate's shell tail then denies every tool call, and
 * an install emitted before that tail lets every call through: either way nothing judges a call
 * until `rebuild-all`. A STAT, NOT A RUN: the CLI may not spawn, so this reads the paths and
 * checks each exists; `doctor --probe` is the check that runs a gate.
 *
 * Read from the commands the install records and `hooks.json` still runs (`liveRecordedHooks`),
 * not from this machine's shim path: an install baked under another `GENESEED_HOME`, or one whose
 * shim could not be written (`hookPrefix`'s direct form `"<node>" "<entry>"`), names other paths,
 * which `shimProblems` never reads. The paths are the double-quoted tokens before the hook verb.
 * `targets` is a parameter, as on `hookShellProblems`, so a test hands it a sandboxed install.
 */
export function antigravityHookPathProblems(targets = installTargets()) {
  const out = [];
  for (const [host, scope, root] of targets) {
    if (host !== 'antigravity' || claudeState(root, scope, host) !== 'active') continue;
    const cfg = claudeCfg(root, scope, host);
    const gone = new Set();
    for (const [, h] of liveRecordedHooks(cfg)) {
      const head = /^((?:"[^"]+" )+)\S/.exec(h.command)?.[1] ?? '';
      const baked = [...head.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
      for (const p of baked) {
        if (!existsSync(p)) { gone.add(p); continue; }
        if (baked.length !== 1 || !isFile(p)) continue;
        const body = readMaybe(p);
        if (body !== null) for (const q of shimDeadPaths(body)) gone.add(q);
      }
    }
    for (const p of gone) {
      out.push(`[hooks] ${cfg}: hooks.json runs its hooks through ${p}, which does not exist - `
        + 'Antigravity ignores a hook that cannot start, so its gate denies every tool call (or, '
        + 'on an older install with no deny tail, lets every call through unjudged) - run: geneseed rebuild-all');
    }
  }
  return out;
}

/**
 * Every active Claude-STYLE install (`CLAUDE_STYLE`: claude, bob, openclaude — the hosts that
 * share this one machine-wide shim) whose LIVE, recorded hooks still name `shimPath` by exact
 * string, keyed by its own config dir.
 *
 * Split out of `shimProblems` (`js/inspect/checks-repo.mjs`) for the case `shimDeadPaths`
 * cannot see: that function reads paths back OUT of the shim body, so it has nothing to read once the shim file is gone
 * outright (deleted, not moved-and-regenerated) — a plain `isFile` check upstream then calls
 * that clean, the same as a source checkout that never emitted. `liveRecordedHooks` is already
 * "the manifest claims it AND the settings file still runs it" (`js/hosts/hosts.mjs`), so a
 * disabled or never-wired install cannot appear here — only installs for which the missing
 * shim is a live, standing failure. It also keeps only handlers whose `command` is a string,
 * so the match below needs no type guard of its own.
 *
 * MATCHES THE EXACT PATH, not merely a command that mentions the shim's filename
 * (`geneseed-hook`): the shim path is baked per `GENESEED_HOME`, so a machine with more than
 * one Geneseed home (a relocated one, or a sandboxed test run beside a real install) must not
 * let an install naming a DIFFERENT, perfectly healthy shim answer for this one.
 *
 * LIVES HERE, beside the `claudeCfg` and `installTargets` it is built on, because neither
 * reader owns the install walk: doctor's `shimProblems`, and `status`'s `gateSummary`
 * (`js/inspect/status.mjs`), which folds the same answer into its `dead` field — the one
 * `statusLines` renders as a `DEAD` gates row. Two readers of one fact, not two copies.
 *
 * `targets` is a parameter, the same convention `hookShellProblems` uses, so a test can hand
 * it a sandboxed `[host, scope, root]` triple instead of walking this machine's real config
 * dirs and registry — the live default every production caller takes.
 */
export function installsReferencingShim(shimPath = hookShimPath(), targets = installTargets()) {
  const out = [];
  for (const [host, scope, root] of targets) {
    if (!CLAUDE_STYLE.includes(host)) continue;
    const cfg = claudeCfg(root, scope, host);
    if (liveRecordedHooks(cfg).some(([, h]) => h.command.includes(shimPath))) out.push(cfg);
  }
  return out;
}

// ---- what this machine installed -----------------------------------------------------

/**
 * Eight keys: `theme`, `posture`, `mode`, `emit`,
 * `footprint`, `doctrines`, `excludeRules`, `excludeSkills`. NOT the gate switches: a walk
 * across every install on the machine would carry one host's `off` into another's re-run, and
 * for a gate that disarms a boundary its owner never switched off — `setup` reads them off the
 * one install it is re-running (`targetGates` in js/maintain/setup.mjs).
 *
 * It carried only `theme` and `emit` for four phases because those are the two `status`
 * prints and the two `doctor` reads, and the port's keep-vs-delete rule is "part of an
 * asserted partition", not "the Python has it". `setup` is the caller the debt was recorded
 * against: `collectSetupLines` pre-selects the posture, mode and footprint picker at
 * `inst.posture` / `inst.mode` / `inst.footprint`, so a three-key answer would have silently
 * pre-selected the CONFIGURED default over the DEPLOYED one on three of its five questions.
 * Nothing in `status` or `doctor` moves: both read the keys they already read.
 *
 * `doctrines` joined last, for the same reason and one phase later: the wizard's pack question
 * shipped before the marker reader existed, so it defaulted to `all` for everyone and re-asked
 * an installer who had already narrowed their selection. ⚠ THIS KEY IS THE ONE WITH THREE
 * STATES, and the `=== null` tests below preserve all three: `null` is "no carrier on this
 * machine said", `[]` is a carrier that said `none`, a list is a carrier that named packs.
 * Only a WIZARD may read it — it is a pre-selection shown to a human who then answers. No
 * build-side consumer resolves a pack set from here; that is `doctrinesForBuild(dir)`, which
 * asks one named install rather than whichever candidate this walk happens to reach first.
 */
export function installedDefaults() {
  const found = {
    theme: null, posture: null, mode: null, emit: null, footprint: null, doctrines: null,
    excludeRules: null, excludeSkills: null, kits: null, sharedTier: false,
    contextWindow: DEFAULT_CONTEXT_WINDOW, tiers: DEFAULT_TIERS, learn: DEFAULT_LEARN,
  };
  const candidates = [];
  for (const { host, configDir } of HOSTS) {
    try { candidates.push([configDir(), `${host}-global`]); } catch { /* best-effort */ }
  }
  // One cwd-relative bundle candidate — `ROOT / "Harness"` and `ROOT.parent / "Harness"`
  // left out, for the reason given on this function.
  candidates.push([path.join(process.cwd(), 'Harness'), null]);
  for (const [base, knownEmit] of candidates) {
    if (found.emit === null) {
      const em = path.join(base, '.geneseed-emit');
      if (isFile(em)) {
        found.emit = (readMaybe(em) ?? '').trim() || null;
      } else if (isFile(path.join(base, GLOBAL_MANIFEST))) {
        // A manifest with no emit marker: a known config dir names its own host; a bundle
        // tells Claude from OpenCode by shape.
        found.emit = knownEmit
          ?? (manifestIsClaude(base) ? 'claude-global' : 'opencode-global');
      }
    }
    if (found.theme === null) found.theme = themeOfDir(base) ?? null;
    if (found.posture === null) found.posture = postureOfDir(base) ?? null;
    if (found.mode === null) found.mode = modeOfDir(base) ?? null;
    // `found["footprint"] is None` in the Python, so only the FIRST marker on the walk
    // speaks — and `footprintOfDir` never answers null, which is why a boolean stood in for
    // the value while nothing read it.
    if (found.footprint === null && isFile(path.join(base, '.geneseed-footprint'))) {
      found.footprint = footprintOfDir(base);
    }
    // `doctrinesOfDir` and not `doctrinesForBuild`: the resolved form answers `[...PACK_ORDER]`
    // for a carrier with no marker, which would end this walk at the FIRST candidate and hide
    // a later carrier that does say. The null has to survive to the caller here.
    if (found.doctrines === null) found.doctrines = doctrinesOfDir(base);
    // ⚠ THE PER-RULE AXIS HAS ONLY TWO STATES, so the walk cannot use `=== null` to mean
    // "keep looking" the way the line above does — `excludedRulesOfDir` answers `[]` for a
    // carrier that excludes nothing AND for one with no marker at all, and the empty list is a
    // real answer. An EMPTY answer therefore keeps the walk going and a non-empty one stops it:
    // the first carrier on this machine that actually names an exclusion is the one that
    // pre-selects. The cost of that choice is that "excludes nothing" and "no carrier" are
    // indistinguishable here, which is exactly what the marker itself already says.
    if (!found.excludeRules?.length) found.excludeRules = excludedRulesOfDir(base);
    if (!found.excludeSkills?.length) found.excludeSkills = excludedSkillsOfDir(base);
    // Kits walk the same two-state way: no line and `none` both read `[]`.
    // A broken manifest must not crash the wizard here: the build that follows still fails loudly
    // in `loadKits`. Not guarded inside `kitsOfDir`, which rebuild-all must keep failing on.
    if (!found.kits?.length) {
      try { found.kits = kitsOfDir(base); } catch { found.kits = []; }
    }
    if (!found.sharedTier) found.sharedTier = sharedTierOfDir(base);
    // Two states too: the default and no line read the same, so the first install that says
    // otherwise speaks.
    if (found.contextWindow === DEFAULT_CONTEXT_WINDOW) found.contextWindow = contextWindowOfDir(base);
    if (found.tiers === DEFAULT_TIERS) found.tiers = tiersOfDir(base);
    if (found.learn === DEFAULT_LEARN) found.learn = learnOfDir(base);
  }
  return found;
}
