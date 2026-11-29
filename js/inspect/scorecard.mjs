/**
 * `geneseed scorecard` — the AI Harness Scorecard, ported to JavaScript.
 *
 * UPSTREAM: markmishaev76/ai-harness-scorecard, pinned at commit
 * f0f684845c3e237346061247bbc9482c1dd93c93, MIT License, "Copyright (c) 2026 Mark Mishaev".
 * This file ports `repo_context.py`, `ci_parser.py`, `scanner.py`, `models.py` and the JSON
 * reporter; `scorecard-checks.mjs` ports `checks/*.py`. Same 32 check ids (namespaced by pillar
 * since f0f6848, e.g. `testing.code_duplication`), names, points, partial scores, evidence and
 * remediation strings, same category weights and grade thresholds.
 *
 * WHY A PORT AND NOT THE PYTHON TOOL. The CLI runs where Python may not (`ci.yml`'s
 * `package-no-python` job proves the package needs none), and doctor's ratchet has to run
 * in-process: the CLI is under a transitive spawn ban. Upstream uses no subprocess and no
 * network, and neither does this.
 *
 * WHAT IS DELIBERATELY DIFFERENT, and only this:
 *   * Paths are normalised to `/`, i.e. upstream on POSIX, which is where CI's parity step runs
 *     it. Upstream keeps the OS separator, so on Windows its evidence says `docs\x.md` where
 *     this says `docs/x.md`. `fnmatch` matching is unaffected: Python's `fnmatch` normcases both
 *     sides on Windows, and its `*` crosses separators — which the java indicator `*` +
 *     `/pom.xml` matching a pom.xml at ANY depth relies on, and `fnmatch` keeps. But
 *     `testing.code_duplication` splits the path with `PurePosixPath`, which on Windows sees a
 *     single part, so upstream THERE never excludes `tests/`, `fixtures/`, `.claude/` and the
 *     rest, and counts more lines. That is upstream's platform bug; this follows POSIX.
 *   * The file list is sorted by the `/` spelling, i.e. upstream's order on POSIX. Only the
 *     first-match evidence strings can tell, never a score.
 *   * YAML is read by the small subset parser in `scorecard-yaml.mjs`, not PyYAML — see its
 *     `ponytail:` note.
 *   * `trackedOnly` (doctor's ratchet, `--svg` and `--tracked`; never the plain reading) keeps
 *     only the files git tracks, read off the index without spawning. Upstream walks the disk,
 *     so a git-ignored scratch folder counts: two old copies of one script under `notebook/`
 *     took this repo's `testing.code_duplication` from 6 % to 12 % and failed doctor on that
 *     checkout alone, while CI's clean checkout stayed green. The card describes the committed
 *     repository, which is what a recursive clone of it scores: a subfolder is scored from the
 *     index of the repository that holds it, and a submodule from its own index
 *     (`trackedUnder`). Where no tracked set can be had, the walk stands in and the reader is
 *     told why (`scopeNote`). The text and `--json` readings stay upstream's walk.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { gitRootOf, trackedFiles } from '../hosts/gitref.mjs';
import { isDir, isFile, printErr, printOut, readText, writeText } from '../lib/fs.mjs';
import { ALL_CHECKS } from './scorecard-checks.mjs';
import { badgeUrl, renderSvg } from './scorecard-svg.mjs';
import {
  cmpCodePoints, parseYamlSubset, pyStr, pyStrip, pyTruthy,
} from './scorecard-yaml.mjs';

export {
  FlowMap, PY_WS, cmpCodePoints, parseYamlSubset, pySplitlines, pyStr, pyStrip, pyTruthy,
} from './scorecard-yaml.mjs';

// ---------------------------------------------------------------------------------------------
// ci_parser.py
// ---------------------------------------------------------------------------------------------

const GITLAB_RESERVED_KEYS = new Set([
  'stages', 'variables', 'default', 'include', 'workflow', 'image', 'services',
  'before_script', 'after_script', 'cache', 'artifacts', '.pre', '.post',
]);

const get = (m, k, dflt) => (m.has(k) ? m.get(k) : dflt);

/** `_load_yaml` — `[raw, mapping]`, or `[raw|'', null]` for a non-mapping or a parse failure. */
function loadYaml(file) {
  let raw;
  try { raw = readText(file); } catch { return ['', null]; }
  const data = parseYamlSubset(raw);
  if (data === undefined) return ['', null];
  return [raw, data instanceof Map ? data : null];
}

/**
 * `parse_ci_configs` — `.gitlab-ci.yml`, then `.github/workflows/*.yml`, then `*.yaml`.
 * @param {string} root
 * @param {((rel: string) => boolean) | null} [keep] `RepoContext.isTracked`; null reads them all
 */
export function parseCiConfigs(root, keep = null) {
  const configs = [];
  const gitlab = path.join(root, '.gitlab-ci.yml');
  if (isFile(gitlab) && (!keep || keep('.gitlab-ci.yml'))) {
    const c = parseGitlabCi(...loadYaml(gitlab));
    if (c) configs.push(c);
  }
  const wf = path.join(root, '.github', 'workflows');
  if (isDir(wf)) {
    let names = [];
    try { names = readdirSync(wf); } catch { /* unreadable: no workflows */ }
    for (const suffix of ['.yml', '.yaml']) {
      for (const n of names.filter((x) => x.endsWith(suffix) && (!keep || keep(`.github/workflows/${x}`))).sort()) {
        const c = parseGithubActions(...loadYaml(path.join(wf, n)));
        if (c) configs.push(c);
      }
    }
  }
  return configs;
}

function parseGitlabCi(raw, data) {
  if (data === null) return null;
  const config = { ciType: 'gitlab', jobs: [], hasSchedule: false, rawContent: raw };
  config.hasSchedule = gitlabHasSchedule(data);
  for (const [key, value] of data) {
    if (typeof key !== 'string' || key.startsWith('.') || GITLAB_RESERVED_KEYS.has(key)) continue;
    if (!(value instanceof Map)) continue;
    config.jobs.push({
      name: key,
      commands: gitlabCommands(value),
      blockingCommands: null,
      allowFailure: pyTruthy(get(value, 'allow_failure', false)),
      stage: get(value, 'stage', null),
    });
  }
  return config;
}

/** Every top-level mapping is scanned, reserved ones included — `workflow: rules:` counts. */
function gitlabHasSchedule(data) {
  for (const value of data.values()) {
    if (!(value instanceof Map)) continue;
    const rules = get(value, 'rules', []);
    if (!Array.isArray(rules)) continue;
    for (const rule of rules) {
      if (rule instanceof Map && pyStr(get(rule, 'if', '')).toLowerCase().includes('schedule')) {
        return true;
      }
    }
  }
  return false;
}

function gitlabCommands(job) {
  const commands = [];
  for (const key of ['before_script', 'script', 'after_script']) {
    const s = get(job, key, []);
    if (Array.isArray(s)) commands.push(...s.map(pyStr));
    else if (typeof s === 'string') commands.push(s);
  }
  return commands;
}

function parseGithubActions(raw, data) {
  if (data === null) return null;
  // `data.get("on")`, then `data.get(True)`: YAML 1.1 reads a bare `on:` key as the boolean.
  let on = get(data, 'on', null);
  if (on === null) on = get(data, true, null);
  const config = {
    ciType: 'github', jobs: [], hasSchedule: on instanceof Map && on.has('schedule'), rawContent: raw,
  };
  const jobs = get(data, 'jobs', new Map());
  if (!(jobs instanceof Map)) return config;
  for (const [name, job] of jobs) {
    if (!(job instanceof Map)) continue;
    // `_create_github_job`. `blockingCommands` leaves out a step whose own `continue-on-error`
    // is set, and spells a `uses` with its `with:` inputs, so a pattern can see the threshold an
    // action is given: `uses: kucherenko/jscpd@v5\nwith.threshold: 5`.
    const commands = [];
    const blockingCommands = [];
    const uses = job.get('uses');
    if (typeof uses === 'string') {
      commands.push(`uses: ${uses}`);
      blockingCommands.push(formatGithubAction(uses, job.get('with')));
    }
    const steps = get(job, 'steps', []);
    for (const step of Array.isArray(steps) ? steps : []) {
      if (!(step instanceof Map)) continue;
      const stepAllowsFailure = allowsFailure(get(step, 'continue-on-error', false));
      if (step.has('run')) {
        const command = pyStr(step.get('run'));
        commands.push(command);
        if (!stepAllowsFailure) blockingCommands.push(command);
      }
      const stepUses = step.get('uses');
      if (typeof stepUses === 'string') {
        commands.push(`uses: ${stepUses}`);
        if (!stepAllowsFailure) blockingCommands.push(formatGithubAction(stepUses, step.get('with')));
      }
    }
    config.jobs.push({
      name: pyStr(name), commands, blockingCommands,
      allowFailure: allowsFailure(get(job, 'continue-on-error', false)), stage: null,
    });
  }
  return config;
}

/**
 * `_allows_failure` — GitHub's `continue-on-error`, true only for `true` or the string "true".
 * Not `bool()`: a quoted "false" and a `${{ }}` expression are blocking here (GitLab's
 * `allow_failure` still goes through `pyTruthy`, as upstream's still goes through `bool()`).
 */
function allowsFailure(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return pyStrip(value).toLowerCase() === 'true';
  return false;
}

/**
 * `_format_github_action` — `uses: X`, then one `with.KEY: VALUE` line per input, keys sorted
 * as `str()`s in code-point order (Python's), the sort stable.
 *
 * Only a block mapping is read: a flow `with: {threshold: 5}` is a `FlowMap` to the subset,
 * which does not look inside one, so its inputs are left out where upstream lists them.
 */
function formatGithubAction(action, inputs) {
  const parts = [`uses: ${action}`];
  if (inputs instanceof Map) {
    const items = [...inputs].map(([k, v]) => [pyStr(k), v]);
    items.sort((a, b) => cmpCodePoints(a[0], b[0]));
    for (const [k, v] of items) parts.push(`with.${k}: ${pyStr(v)}`);
  }
  return parts.join('\n');
}

/**
 * `re.compile(pattern, re.IGNORECASE)`. A LEADING inline `(?s)` — which Python applies to the
 * whole pattern, every `|` alternative included, and which JS refuses as syntax — becomes the
 * `s` flag. No other inline flag occurs in upstream's patterns.
 */
function compilePy(pattern) {
  return pattern.startsWith('(?s)') ? new RegExp(pattern.slice(4), 'is') : new RegExp(pattern, 'i');
}

// ---------------------------------------------------------------------------------------------
// repo_context.py
// ---------------------------------------------------------------------------------------------

const LANGUAGE_INDICATORS = {
  rust: ['Cargo.toml'],
  python: ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt'],
  javascript: ['package.json'],
  typescript: ['tsconfig.json'],
  go: ['go.mod'],
  java: ['pom.xml', '*/pom.xml', 'build.gradle', '*/build.gradle', 'build.gradle.kts', '*/build.gradle.kts'],
  ruby: ['Gemfile'],
  csharp: ['*.csproj', '*.sln'],
  swift: ['Package.swift'],
  kotlin: ['build.gradle.kts', '*/build.gradle.kts'],
};

const IGNORED_DIRS = new Set([
  '.git', 'node_modules', 'target', '__pycache__', '.venv', 'venv', 'dist', 'build', '.tox',
  '.mypy_cache', '.pytest_cache', 'vendor', '.bundle', '.cargo',
]);

const FNMATCH_CACHE = new Map();

/**
 * `fnmatch(path.lower(), pattern.lower())`: anchored, `*` crossing `/`, `?` one character.
 *
 * ponytail: no `[...]` classes — none of the checks' file patterns uses one. Add the class branch
 * of `fnmatch.translate` when a pattern needs it.
 */
function fnmatch(name, pattern) {
  let re = FNMATCH_CACHE.get(pattern);
  if (!re) {
    const src = pattern.toLowerCase().replace(/[.+^${}()|[\]\\/]/g, '\\$&')
      .replace(/\*+/g, '.*').replace(/\?/g, '.');
    re = new RegExp(`^(?:${src})$`, 's');
    FNMATCH_CACHE.set(pattern, re);
  }
  return re.test(name.toLowerCase());
}

/** `os.walk` minus `IGNORED_DIRS` at every depth; a symlinked directory is listed but not entered. */
function scanFileTree(root) {
  const files = [];
  const walk = (dir, rel) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!IGNORED_DIRS.has(e.name)) walk(path.join(dir, e.name), r);
      } else if (e.isSymbolicLink()) {
        let d = false;
        try { d = statSync(path.join(dir, e.name)).isDirectory(); } catch { /* broken: a file */ }
        if (!d) files.push(r);
      } else {
        files.push(r);
      }
    }
  };
  walk(root, '');
  return files.sort();
}

const foldCase = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);

/** How deep `trackedUnder` follows submodules inside submodules: a cycle cannot hang it. */
const SUBMODULE_DEPTH = 4;

/**
 * The paths git tracks at `top`, its submodules' own tracked paths spliced in under each one.
 * A submodule is a single gitlink entry in its parent's index, so without this every file in it
 * would drop out, where a recursive clone brings them back. A gitlink is the one index entry that
 * is a directory on disk with a `.git` of its own. A submodule whose index cannot be read (not
 * checked out, split index) keeps none of its files, and is named in `unread`.
 * @param {string} top
 * @param {string[]} unread
 * @returns {Set<string> | null}
 */
function trackedWithSubmodules(top, unread, depth = 0) {
  const own = trackedFiles(top);
  if (own === null || depth >= SUBMODULE_DEPTH) return own;
  const out = new Set();
  for (const p of own) {
    const full = path.join(top, ...p.split('/'));
    if (!isDir(full) || !existsSync(path.join(full, '.git'))) {
      out.add(p);
      continue;
    }
    const inner = trackedWithSubmodules(full, unread, depth + 1);
    if (inner === null) unread.push(p);
    else for (const q of inner) out.add(`${p}/${q}`);
  }
  return out;
}

/**
 * The tracked paths under `dir`, relative to it, from the index of the repository that holds
 * it — so a subfolder of a checkout is scored from its own tracked files. `why` is null when
 * there is a set, else the reason the caller falls back to the walk, said to the reader.
 * @param {string} dir an absolute path
 * @returns {{ set: Set<string> | null, why: string | null }}
 */
export function trackedUnder(dir) {
  const top = gitRootOf(dir);
  if (!top) return { set: null, why: 'not inside a git repository' };
  const unread = [];
  const all = trackedWithSubmodules(top, unread);
  if (all === null) return { set: null, why: "git's index could not be read (a split index cannot be)" };
  const rel = path.relative(top, dir).split(path.sep).join('/');
  const prefix = rel ? foldCase(`${rel}/`) : '';
  const set = new Set();
  for (const p of all) if (foldCase(p).startsWith(prefix)) set.add(p.slice(prefix.length));
  if (!set.size) return { set: null, why: rel ? 'git tracks no file under this folder' : 'git tracks no file yet' };
  const why = unread.length ? `submodule index unread, its files left out: ${unread.join(', ')}` : null;
  return { set, why };
}

/** `RepoContext` — the pre-scanned repo every check reads. */
export class RepoContext {
  /**
   * @param {string} root
   * @param {{ trackedOnly?: boolean }} [opts] trackedOnly: keep only the paths in git's index.
   *   No readable index, or an empty one, leaves the walk whole: there is no tracked set to
   *   score, and an empty card would describe nothing. Every disk read goes through the same
   *   set — the file list, `hasDir`, `readFile` (and so `package.json`'s scripts) and the CI
   *   configs — or an untracked workflow would still score. On Windows the match ignores case,
   *   as git's `core.ignorecase` does: the index keeps a name's case, the disk may not
   *   (`foldCase` in `js/maintain/backup.mjs`, the other reader of this set, does the same).
   */
  constructor(root, { trackedOnly = false } = {}) {
    this.path = path.resolve(root);
    this.fileTree = scanFileTree(this.path);
    const tracked = trackedOnly ? trackedUnder(this.path) : { set: null, why: null };
    /**
     * What was scored. `why` is set when tracked files were asked for and the walk (or part of
     * it) had to stand in: the reader is told, never left to guess (`cmdScorecard`, doctor).
     * @type {{ tracked: boolean, why: string | null }}
     */
    this.scope = { tracked: Boolean(tracked.set), why: tracked.why };
    /** @type {((rel: string) => boolean) | null} null: the whole walk, upstream's reading */
    this.isTracked = null;
    if (tracked.set) {
      const keys = new Set([...tracked.set].map(foldCase));
      this.isTracked = (rel) => keys.has(foldCase(rel.replaceAll('\\', '/')));
      this.fileTree = this.fileTree.filter(this.isTracked);
    }
    this.languages = Object.keys(LANGUAGE_INDICATORS)
      .filter((lang) => LANGUAGE_INDICATORS[lang].some((p) => this.hasFile(p))).sort();
    this.ciConfigs = parseCiConfigs(this.path, this.isTracked);
    this.scripts = this.loadScripts();
  }

  hasFile(...patterns) {
    for (const p of patterns) {
      for (const f of this.fileTree) if (fnmatch(f, p)) return f;
    }
    return null;
  }

  findFiles(...patterns) {
    const out = [];
    for (const p of patterns) for (const f of this.fileTree) if (fnmatch(f, p)) out.push(f);
    return out;
  }

  /** Tracked-only, a directory counts when it holds a tracked file, as it would in a clone. */
  hasDir(...patterns) {
    const holdsTracked = (p) => {
      const prefix = foldCase(`${p.replace(/\/+$/, '')}/`);
      return this.fileTree.some((f) => foldCase(f).startsWith(prefix));
    };
    return patterns.find((p) => isDir(path.join(this.path, p))
      && (!this.isTracked || holdsTracked(p))) ?? null;
  }

  readFile(rel) {
    if (this.isTracked && !this.isTracked(rel)) return null;
    const full = path.join(this.path, rel);
    if (!isFile(full)) return null;
    try { return readText(full); } catch { return null; }
  }

  searchFile(rel, pattern) {
    const content = this.readFile(rel);
    return content !== null && new RegExp(pattern, 'im').test(content);
  }

  searchAnyFile(filePatterns, textPattern) {
    for (const fp of filePatterns) {
      for (const f of this.fileTree) {
        if (fnmatch(f, fp) && this.searchFile(f, textPattern)) return f;
      }
    }
    return null;
  }

  ciHasCommand(pattern) {
    const re = compilePy(pattern);
    return this.ciConfigs.some((ci) => ci.jobs.some((j) => this.matchesCommand(j.commands, re)));
  }

  /** A blocking job's blocking steps: GitHub jobs carry `blockingCommands`, GitLab's do not. */
  ciHasBlockingCommand(pattern) {
    const re = compilePy(pattern);
    return this.ciConfigs.some((ci) => ci.jobs.some(
      (j) => !j.allowFailure && this.matchesCommand(j.blockingCommands ?? j.commands, re),
    ));
  }

  matchesCommand(commands, re) {
    return commands.some((cmd) => {
      if (re.test(cmd)) return true;
      const resolved = this.resolveScript(cmd);
      return Boolean(resolved) && re.test(resolved);
    });
  }

  ciHasScheduledJob() {
    return this.ciConfigs.some((ci) => ci.hasSchedule);
  }

  ciRawContent() {
    return this.ciConfigs.map((ci) => ci.rawContent).join('\n');
  }

  loadScripts() {
    const content = this.readFile('package.json');
    if (!content) return new Map();
    let data;
    try { data = JSON.parse(content); } catch { return new Map(); }
    const scripts = data && typeof data === 'object' && !Array.isArray(data) ? data.scripts : null;
    if (!scripts || typeof scripts !== 'object' || Array.isArray(scripts)) return new Map();
    return new Map(Object.entries(scripts).map(([k, v]) => [k, pyStr(v)]));
  }

  /** `npm run X` / `yarn X` / `pnpm X` / `bun X` → the body of package.json's script X. */
  resolveScript(command) {
    const parts = command.split(/\s+/).filter(Boolean);
    if (parts.length < 2) return null;
    const pm = parts[0].toLowerCase();
    if (!['npm', 'yarn', 'pnpm', 'bun'].includes(pm)) return null;
    let name = null;
    if (parts[1].toLowerCase() === 'run') {
      if (parts.length >= 3) name = parts[2];
    } else if (pm !== 'npm') {
      name = parts[1];
    }
    return name && this.scripts.has(name) ? this.scripts.get(name) : null;
  }
}

// ---------------------------------------------------------------------------------------------
// scanner.py + models.py
// ---------------------------------------------------------------------------------------------

const CATEGORY_CONFIG = {
  documentation: ['Architectural Documentation', 0.20],
  constraints: ['Mechanical Constraints', 0.25],
  testing: ['Testing & Stability', 0.25],
  review: ['Review & Drift Prevention', 0.15],
  ai_safeguards: ['AI-Specific Safeguards', 0.15],
};

/** @type {[string, number][]} */
const GRADES = [['A', 85], ['B', 70], ['C', 55], ['D', 40]];

const GRADE_DESCRIPTIONS = {
  A: 'Strong harness. AI-generated code has robust mechanical safeguards.',
  B: 'Good foundation. Some gaps in enforcement or feedback loops.',
  C: 'Basic practices present but insufficient for safe AI scaling.',
  D: 'Significant gaps. AI code likely accumulating undetected debt.',
  F: 'No meaningful harness. AI output is essentially unaudited.',
};

export function computeGrade(score) {
  return GRADES.find(([, t]) => score >= t)?.[0] ?? 'F';
}

/**
 * `assess_repo` — every check over `dir`. Scores stay unrounded here, summed in upstream's
 * order (checks, then categories, from 0) so the floating-point totals are the same doubles;
 * rounding is the renderers' job, as it is the reporters' upstream.
 * @param {string} dir
 * @param {{ trackedOnly?: boolean }} [opts] passed to `RepoContext`
 */
export function assessRepo(dir, opts = {}) {
  const ctx = new RepoContext(dir, opts);
  const categories = Object.entries(ALL_CHECKS).map(([id, checks]) => {
    const [name, weight] = CATEGORY_CONFIG[id];
    const results = checks.map((c) => c.run(ctx));
    const score = results.reduce((a, c) => a + c.score, 0);
    const maxScore = results.reduce((a, c) => a + c.maxPoints, 0);
    const percentage = maxScore === 0 ? 0 : (score / maxScore) * 100;
    return { id, name, weight, score, maxScore, percentage, checks: results };
  });
  const overallScore = categories.reduce((a, c) => a + c.percentage * c.weight, 0);
  const grade = computeGrade(overallScore);
  const a = {
    repoPath: ctx.path,
    repoName: path.basename(ctx.path),
    languages: ctx.languages,
    overallScore,
    grade,
    gradeDescription: GRADE_DESCRIPTIONS[grade],
    totalChecks: categories.reduce((a, c) => a + c.checks.length, 0),
    passedChecks: categories.reduce((a, c) => a + c.checks.filter((k) => k.passed).length, 0),
    categories,
  };
  // `scope` (`RepoContext.scope`) rides along NOT ENUMERABLE: `renderJson` spreads the
  // assessment, and its shape stays upstream's, key for key, for the weekly parity step.
  Object.defineProperty(a, 'scope', { value: ctx.scope, enumerable: false });
  return /** @type {typeof a & { scope: { tracked: boolean, why: string | null } }} */ (a);
}

/**
 * Python's `round(x, 1)`: the nearest double's decimal value decides, and an exact tie goes to
 * the even digit. `toFixed` already rounds the exact binary value, which settles every case
 * but the exact tie (x.x5 representable exactly, e.g. 0.25), where it rounds away from zero.
 */
export function round1(x) {
  // `toFixed(30)` spells the double's exact decimal expansion, so an exact tie shows as one.
  if (/\.\d50*$/.test(Math.abs(x).toFixed(30))) {
    const down = Math.trunc(Math.abs(x) * 10);
    return (Math.sign(x) * (down % 2 === 0 ? down : down + 1)) / 10;
  }
  return Number(x.toFixed(1));
}

/** The JSON payload: upstream's reporter shape, keys renamed to this module's camelCase. */
function renderJson(a) {
  const r = (x) => round1(x);
  return `${JSON.stringify({
    ...a,
    overallScore: r(a.overallScore),
    categories: a.categories.map((c) => ({
      ...c, score: r(c.score), maxScore: r(c.maxScore), percentage: r(c.percentage),
      checks: c.checks.map((k) => ({ ...k, score: r(k.score), maxPoints: r(k.maxPoints) })),
    })),
  }, null, 2)}\n`;
}

/** The text report: grade, the per-pillar table, then every check that is not at full marks. */
function renderText(a) {
  const out = [
    `AI Harness Scorecard — ${a.repoName}`,
    `Grade ${a.grade} — ${round1(a.overallScore)}/100 (${a.passedChecks}/${a.totalChecks} checks passing)`,
    a.gradeDescription,
    '',
  ];
  const w = Math.max(...a.categories.map((c) => c.name.length));
  for (const c of a.categories) {
    out.push(`  ${c.name.padEnd(w)}  ${String(round1(c.percentage)).padStart(5)}%  `
      + `(weight ${Math.round(c.weight * 100)}%)`);
  }
  const gaps = a.categories.flatMap((c) => c.checks.filter((k) => k.score < k.maxPoints));
  if (gaps.length) {
    out.push('', 'To improve:');
    for (const k of gaps) {
      out.push(`  ${k.passed ? '~' : 'x'} ${k.name} (${round1(k.score)}/${round1(k.maxPoints)}) — ${k.evidence}`);
      if (k.remediation) out.push(`      fix: ${k.remediation}`);
    }
  }
  out.push('', 'Scores the repo (CI, tests, docs), not the harness files. Upstream: '
    + 'markmishaev76/ai-harness-scorecard (MIT).');
  return `${out.join('\n')}\n`;
}

/**
 * What a tracked-only assessment fell short of, in a reader's words; '' when nothing did. The
 * walk standing in for the whole set is said as such; a set missing a submodule is not that.
 * @param {{ tracked: boolean, why: string | null }} scope
 */
export function scopeNote(scope) {
  if (!scope.why) return '';
  return scope.tracked ? scope.why : `scored every file on disk — ${scope.why}`;
}

/** The verb: a reading, never a gate — exit 0 whatever the grade. */
export function cmdScorecard(args) {
  const dir = path.resolve(args.path ?? process.cwd());
  if (!isDir(dir)) {
    printErr(`[scorecard] not a directory: ${dir}\n`);
    return 1;
  }
  // The README card (`--svg`) scores the tracked files, as doctor does, because the path is
  // where doctor's freshness check reads it back; `--tracked` gives the text and JSON readings
  // that same set, so a doctor failure can be read check by check (`trackedOnly`, above).
  const a = assessRepo(dir, { trackedOnly: Boolean(args.svg || args.tracked) });
  // On stderr, so `--json` stays parseable; nothing when the walk was what was asked for.
  if (a.scope.why) printErr(`[scorecard] note: ${scopeNote(a.scope)}\n`);
  if (args.svg) {
    // Written, not printed: an SVG on a terminal helps nobody.
    writeText(path.resolve(args.svg), renderSvg(a));
    printOut(`[scorecard] ${a.grade} ${round1(a.overallScore)}/100 → ${args.svg}\n`
      + `[scorecard] README badge: ${badgeUrl(a)}\n`);
    return 0;
  }
  printOut(args.json ? renderJson(a) : renderText(a));
  return 0;
}
