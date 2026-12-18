/**
 * Where the done gate's checks come from (`./hooks-done.mjs` judges them): the project's
 * `.geneseed/done-checks.txt`, else what its root manifests imply.
 *
 * Its own module because two verbs read it — `learn` on Stop and `context` at SessionStart — and
 * `context` is in the CLI's closure (`js/inspect/cost.mjs`), which may not reach a spawn:
 * `./hooks-done.mjs` imported the unsplit hook module, which did. Nothing here may spawn either.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { readText } from '../lib/fs.mjs';
import { DONE_LIST } from './hooks-prims.mjs';

/** The declared list (`parseDoneList`); null when the project has no list or it is unreadable. */
export function readDoneChecks(root) {
  const file = path.join(root, DONE_LIST);
  if (!existsSync(file)) return null;
  try {
    return parseDoneList(readText(file));
  } catch {
    return null;
  }
}

// ---- done-check tables twin: BEGIN — adapters/opencode/plugins/geneseed-context.js carries
// everything down to the END marker verbatim, with `export ` dropped (node tests/twins.mjs --write
// keeps it). Its `inferDoneChecks` is the async reading of the one below, kept by hand.

/**
 * The list file's text as `{ checks, sections: [{ globs, checks }] }`: one command per line, `#`
 * comments, runs of spaces folded. A `[glob …]` line opens a SECTION. An edit whose path matches
 * one of its globs owes that section's checks INSTEAD of the defaults (the lines above every
 * section), and an edit no section claims owes the defaults. An EMPTY section owes nothing: the
 * way to say "edits here can break no check" (a git-ignored scratch folder). Why sections and not
 * a `.gitignore` reader: the gate runs on the hook path, which spawns nothing, and git's ignore
 * rules (negation, nested files, `core.excludesFile`) are more than a reader should copy. A list
 * the project writes says what it means. Measured on this repo's transcripts (2026-11): 77% of
 * the blocks no check followed came from turns that edited only docs/ or notebook/.
 */
export function parseDoneList(text) {
  const checks = [];
  const sections = [];
  let into = checks;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim().replace(/\s+/g, ' ');
    if (!l || l.startsWith('#')) continue;
    const head = /^\[(.+)\]$/.exec(l);
    if (head) {
      const s = { globs: head[1].trim().split(' '), checks: [] };
      sections.push(s);
      into = s.checks;
    } else into.push(l);
  }
  return { checks, sections };
}

/**
 * A section glob as a regex over a root-relative, `/`-separated path. Anchored at the root, so
 * `*.md` is a root file only: `**` crosses folders (`**` + `/` also matches no folder at all),
 * `*` and `?` stay inside one. Case folds on Windows, where `Docs/` and `docs/` are one folder.
 */
function globRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') {
      i += 1;
      if (glob[i + 1] === '/') { i += 1; re += '(?:.*/)?'; } else re += '.*';
    } else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, process.platform === 'win32' ? 'i' : '');
}

/** The first section whose globs match `rel` (root-relative, `/`-separated), or null. */
export function sectionOf(sections, rel) {
  return sections.find((s) => s.globs.some((g) => globRe(g).test(rel))) ?? null;
}

/** What the SessionStart line adds for a listed file's sections: `; <globs> owes: …` each. */
export function sectionsSaid(sections) {
  return sections.map((s) => `; ${s.globs.join(' ')} ${s.checks.length ? `owes: ${s.checks.map((c) => c.label).join(', ')}` : 'owes nothing'}`).join('');
}

// The package manager a lockfile names; first hit wins, npm without one. Exported for the gate that
// holds the factory `checks` brick's restatement of these rules to this list (factory_graph test).
export const PM_LOCKS = [['bun.lockb', 'bun'], ['bun.lock', 'bun'], ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn']];
const PM_SCRIPTS = ['test', 'lint', 'typecheck'];

/** One package.json script as a check: the lockfile's own spellings, plus npm's (npm runs any). */
function scriptCheck(pm, s) {
  const npm = s === 'test' ? ['npm test', 'npm run test', 'npm t'] : [`npm run ${s}`];
  // `bun test` is bun's own runner, not the `test` script: only `bun run` runs the script.
  const own = pm === 'npm' ? [] : pm === 'bun' ? [`bun run ${s}`] : [`${pm} ${s}`, `${pm} run ${s}`];
  return { label: own[0] ?? npm[0], forms: [...own, ...npm] };
}

// Each wrapper spelling (POSIX and Windows) times each task that runs the tests, with and without
// a leading `clean`. `refuse` names the flags that make the same command skip the tests: a
// segment carrying one is no pass (`hooks-done.mjs`'s `groupPasses`).
const wrapped = (label, bins, tasks, refuse) => ({
  label, refuse, forms: bins.flatMap((b) => tasks.flatMap((t) => [`${b} ${t}`, `${b} clean ${t}`])),
});
const MAVEN = wrapped('mvn test', ['mvn', './mvnw', '.\\mvnw', 'mvnw', 'mvnw.cmd'], ['test', 'verify', 'install'],
  /(?:^|\s)-D(?:skipTests|maven\.test\.skip)(?=[=\s]|$)/);
const GRADLE = wrapped('gradle test', ['gradle', './gradlew', '.\\gradlew', 'gradlew', 'gradlew.bat'], ['test', 'build', 'check'],
  /(?:^|\s)(?:-x|--exclude-task)[ =](?:\S*:)?test(?=\s|$)/);
// shortcut: no `uv`-prefixed form — that spelling trips the no-Python gates in
// tests/unit/package_manifest.test.mjs (user decision 2026-10-29: no exemption), so a uv user's
// run reads as unproven, which is only an advisory.
const PYTEST = { label: 'pytest', forms: ['pytest', 'python -m pytest', 'python3 -m pytest', 'py -m pytest', 'poetry run pytest'] };
const MANIFEST_CHECKS = [
  ['pom.xml', MAVEN],
  ['build.gradle', GRADLE],
  ['build.gradle.kts', GRADLE],
  ['pyproject.toml', PYTEST],
  ['Cargo.toml', { label: 'cargo test', forms: ['cargo test'], refuse: /(?:^|\s)--no-run(?=\s|$)/ }],
  ['go.mod', { label: 'go test', forms: ['go test'] }],
];

// Why an owed check did not count (F6, review 2026-12-18), in the words every host's reminder
// gives: the hook's block, Antigravity's `continue` reason and OpenCode 1's reminder. The class is
// what the ledger line records; `hooks-done.mjs`'s `whyNotCounted` picks it from the turn.
export const NOT_COUNTED = {
  stale: 'ran before the last edit',
  masked: 'its exit code was masked: `; echo`, `; true`, `|| …` or a trailing `&` after it exits 0 on a red run',
  piped: 'piped: a pipe exits with its last stage',
  skipped: 'run with a flag that skips the tests',
  pending: 'launched in the background, no completion seen; a launch is no pass',
  failed: 'ran and failed',
  never: 'never ran',
};
// `label (why)`, joined by `; `: an owed list with each check's reason. `why` maps label to class.
export const withReasons = (labels, why) => labels
  .map((l) => (NOT_COUNTED[why.get(l)] ? `${l} (${NOT_COUNTED[why.get(l)]})` : l)).join('; ');

// ---- done-check tables twin: END
/**
 * Every root manifest the checks are inferred from — what an emit seeds into the protected list.
 * @type {string[]}
 */
export const INFERRED_FROM = ['package.json', ...MANIFEST_CHECKS.map(([f]) => /** @type {string} */ (f))];

/**
 * The checks the root's manifests imply, and which manifests implied them. npm's default `test`
 * script (`echo "Error: no test specified" && exit 1`) is no check: it fails by design. A
 * pyproject.toml implies `pytest` only where pytest shows: `[tool.pytest` in it, or a
 * `pytest.ini`, `conftest.py` or `tests/` at the root — else a unittest-only or test-less repo
 * would owe an advisory it can never clear.
 *
 * shortcut: KNOWN UNSEEN FORMS. Every one reads as "not run", so it costs a stray advisory, never
 * a false pass; add a form here when a real transcript shows one:
 *   - the git root's manifests only — a monorepo's subprojects (`pnpm -r test`,
 *     `./gradlew :app:test`, `mvn -pl core test`) are neither inferred nor matched;
 *   - a sibling script (`npm run test:unit`) or a runner called directly (`npx vitest`);
 *   - a prefix before the command (`CI=1 npm test`, `mvn -q test`): forms match verbatim, save
 *     for `npm --prefix <project>`, `git -C <project>` and `--test-concurrency N`, which
 *     `normalizeRun` (`./hooks-done.mjs`) takes off both sides.
 */
export function inferDoneChecks(root) {
  const has = (f) => existsSync(path.join(root, f));
  const sources = [];
  const checks = [];
  const add = (source, list) => {
    if (!list.length) return;
    sources.push(source);
    for (const c of list) if (!checks.some((k) => k.label === c.label)) checks.push(c);
  };
  if (has('package.json')) {
    let scripts = null;
    try { scripts = JSON.parse(readText(path.join(root, 'package.json'))).scripts; } catch { /* unreadable: none */ }
    if (!scripts || typeof scripts !== 'object') scripts = {};
    const pm = (PM_LOCKS.find(([f]) => has(f)) ?? [null, 'npm'])[1];
    add('package.json', PM_SCRIPTS.filter((s) => typeof scripts[s] === 'string'
      && !(s === 'test' && /no test specified/.test(scripts[s]))).map((s) => scriptCheck(pm, s)));
  }
  const pytestShows = () => {
    let toml = '';
    try { toml = readText(path.join(root, 'pyproject.toml')); } catch { /* unreadable: no section */ }
    return toml.includes('[tool.pytest') || ['pytest.ini', 'conftest.py', 'tests'].some(has);
  };
  for (const [file, check] of MANIFEST_CHECKS) {
    if (has(file) && (check !== PYTEST || pytestShows())) add(file, [check]);
  }
  return { sources, checks };
}

/**
 * The project's checks: `{ source, blocking, checks: [{ label, forms, refuse? }], sections }`. The
 * file, when present, wins and blocks; else the inference, advisory, with no sections. `source`
 * names where they came from. `sections` is `parseDoneList`'s, each check made a group.
 */
export function doneChecksOf(root) {
  const listed = readDoneChecks(root);
  const group = (l) => ({ label: l, forms: [l] });
  if (listed) {
    return { source: DONE_LIST, blocking: true, checks: listed.checks.map(group),
      sections: listed.sections.map((s) => ({ globs: s.globs, checks: s.checks.map(group) })) };
  }
  const { sources, checks } = inferDoneChecks(root);
  return { source: sources.join(', '), blocking: false, checks, sections: [] };
}

/** True when the list can owe anything: a check in the defaults or in any section. */
export const listsAny = ({ checks, sections }) => checks.length > 0 || sections.some((s) => s.checks.length > 0);

/**
 * The one SessionStart line naming the done gate's checks for the repo at `root`. `judged` false
 * is a host that never judges a turn (Bob: its Stop carries no transcript): the line names the
 * checks but claims no verdict.
 */
export function doneLine(root, judged = true) {
  const d = doneChecksOf(root);
  const { source, blocking, checks } = d;
  const names = checks.map((c) => c.label).join(', ');
  const how = (verdict) => (judged ? verdict : 'not judged on this host');
  if (blocking) {
    return listsAny(d) ? `Done gate: from ${source} — ${names || 'none by default'} (${how('blocking')})${sectionsSaid(d.sections)}`
      : `Done gate: off — ${source} lists no checks`;
  }
  return checks.length ? `Done gate: inferred from ${source} — ${names} (${how('advisory')})`
    : 'Done gate: no checks could be inferred';
}
