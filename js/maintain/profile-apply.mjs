/**
 * The profile half of the install wizard: which AI coding tools this machine has, the per-host
 * build loop `setup --profile` and `profile apply` share, and `cmdProfileApply` itself.
 *
 * SPAWN-FREE (tests/unit/hook_cli.test.mjs walks its imports to prove it; `setup.mjs` and `update.mjs`
 * are the spawners in `js/maintain/`): it was split out of the
 * wizard because `js/maintain/backup.mjs` (a restore applies a profile) and the web console
 * (`js/web/profiles-api.mjs`) need it, and `setup.mjs` imports `node:child_process` for its one
 * `java -version` probe. Detection walks PATH by hand (`which`), and the build runs in-process
 * through `js/build/driver.mjs`, which is itself under the `child_process` ban.
 * `setup.mjs` re-exports everything below, so its own callers did not change.
 */
import { readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { main as driverMain, parseDriverArgs, resolveOut } from '../build/driver.mjs';
import { preserveRefusal } from '../build/profile.mjs';
import { HOSTS } from '../hosts/hosts.mjs';
import { learnOfDir, tiersOfDir } from '../hosts/installs.mjs';
import { exportImprovements } from '../inspect/diff.mjs';
import { printErr, printOut } from '../lib/fs.mjs';
import { which } from '../lib/paths.mjs';
import { checkProjectFolder, globalLayering, layeringText } from './profile-scope.mjs';
import { loadProfile, profileBuildArgs, profileHosts } from './profiles.mjs';

/**
 * `[label, command, install url]` per host, in HOSTS order. The command is also the host id a
 * profile lists (`setupProfile` pairs a `hostTools` row with its host by this index).
 */
const HOST_TOOLS = [
  ['OpenCode', 'opencode', 'https://opencode.ai/docs/'],
  ['Claude Code', 'claude', 'https://code.claude.com/docs/en/setup'],
  ['IBM Bob', 'bob', 'https://bob.ibm.com/'],
  ['OpenClaude', 'openclaude', 'https://openclaude.twigpine.com/'],
  ['Antigravity', 'agy', 'https://antigravity.google'],
];

/**
 * The AI coding tools Geneseed installs into, as `[label, present, url, where]` rows in HOSTS
 * order. `where` is the path found OFF the PATH (see `userInstall`), else null.
 *
 * PRESENT MEANS THE TOOL ITSELF WAS FOUND — its command on PATH, or its program in a per-user
 * install location — and never its config dir. That dir looked like a signal — a desktop-only
 * install has one and no command — but GENESEED ITSELF CREATES IT: a `bob-global` emit writes
 * `~/.bob` on a machine that never had Bob, and the first run of this check reported Bob present
 * on exactly such a machine. A wrong "ok" sends the user to an install mode for a tool they
 * cannot open; a wrong "not found" costs a line, and `toolsReport` lets them name the path.
 *
 * NO SPAWN, deliberately. `which` walks PATH by hand, so asking costs nothing on the CLI's
 * child_process allow-list — a `claude --version` probe would have been a third entry there to
 * learn nothing `which` does not already say. `lookup` and `userLookup` are the seams for the
 * test, which cannot rely on what this machine happens to have installed.
 */
export function hostTools({ lookup = which, userLookup = userInstall } = {}) {
  return HOST_TOOLS.map(([label, cmd, url]) => {
    if (lookup(cmd)) return [label, true, url, null];
    const where = userLookup(cmd);
    return [label, Boolean(where), url, where || null];
  });
}

/**
 * Per-host off-PATH places: a bin dir a tool's own installer uses, and a name pattern for the
 * desktop app folder. Only Bob ships as a desktop IDE; matching `claude` against app folders
 * would find the Claude desktop chat app, which is not Claude Code.
 */
const USER_BIN_DIRS = {
  opencode: ['.opencode/bin'],
  claude: ['.claude/local'],
  bob: [],
  openclaude: [],
};
const APP_PATTERN = { bob: /\bbob\b/i };

/**
 * Where a tool installed FOR ONE USER lives when its installer did not put it on PATH — the
 * report of 2026-10 was IBM Bob installed under the user's own profile, which `which` never sees.
 *
 * Three kinds of place, each one the tool's own program, never its config dir:
 *   * a per-user bin dir: `~/.local/bin` and `~/bin` for every tool, plus the dir its own
 *     installer uses (`USER_BIN_DIRS`) — an executable file, through `which` and its PATHEXT;
 *   * on Windows, `%APPDATA%\npm` (a per-user `npm i -g`) and a desktop app folder under
 *     `%LOCALAPPDATA%\Programs` whose name matches `APP_PATTERN`;
 *   * on macOS, a matching `.app` in `/Applications` or `~/Applications`.
 * The first hit wins. Everything a machine could differ on is a parameter, for the test.
 */
export function userInstall(cmd, {
  home = os.homedir(), env = process.env, platform = process.platform,
  find = which, list = listDir,
} = {}) {
  const bins = ['.local/bin', 'bin', ...(USER_BIN_DIRS[cmd] ?? [])].map((d) => path.join(home, d));
  if (platform === 'win32' && env.APPDATA) bins.push(path.join(env.APPDATA, 'npm'));
  const hit = find(cmd, bins.join(path.delimiter));
  if (hit) return hit;
  const pattern = APP_PATTERN[cmd];
  if (!pattern) return null;
  const appDirs = platform === 'win32'
    ? (env.LOCALAPPDATA ? [path.join(env.LOCALAPPDATA, 'Programs')] : [])
    : platform === 'darwin' ? ['/Applications', path.join(home, 'Applications')] : [];
  for (const dir of appDirs) {
    const name = list(dir).find((n) => pattern.test(n)
      && (platform !== 'darwin' || n.endsWith('.app')));
    if (name) return path.join(dir, name);
  }
  return null;
}

/** `readdirSync`, with a missing or unreadable dir as no entries. */
function listDir(dir) {
  try { return readdirSync(dir); } catch { return []; }
}

/**
 * What a profile run would change back on `argv`'s target install, global or project (spec D14): the preserve
 * guard's own comparison, run on the argv WITHOUT `--reset` (with it the guard returns null) and
 * with no flag counted as given, so every setting that differs is listed. `[]` when there is no
 * install there yet, or when the argv cannot be parsed (the build then refuses on its own terms).
 */
export function profileChanges(argv) {
  try {
    const args = parseDriverArgs(argv.filter((a) => a !== '--reset'));
    // A project emit's target is its `--out` folder (`guardTarget`); a global one ignores it.
    return preserveRefusal(args, new Set(), args.out ?? null)?.changes ?? [];
  } catch {
    return [];
  }
}

/** `hostTools` rows as `{ label, host, url, present }`, in HOSTS order. */
export function foundHosts(rows) {
  return HOST_TOOLS.map(([label, host, url], i) => ({ label, host, url, present: Boolean(rows[i]?.[1]) }));
}

/**
 * The per-host builds of a profile run, shared by `setup --profile` and `profile apply` (spec
 * D16, D19, D33): for each target host, the settings the build will change back (D14), the local
 * edits exported first (D19, a global install only: `diffCollect` reads no drift off a project
 * install), then the build. A failure is recorded and the loop goes on.
 *
 * `project` set builds each host's project emit into that folder (D32); null builds globally.
 */
export function profileBuilds(p, targets, { project = null, build, exportDrift, changes, configDir }) {
  const results = [];
  for (const t of targets) {
    // The install's own tier routing rides along unless the profile names one (`profileBuildArgs`).
    let current = null;
    let currentLearn = null;
    try {
      const dir = project ? resolveOut(project) : configDir(t.host);
      current = tiersOfDir(dir, t.host);
      currentLearn = learnOfDir(dir, t.host);
    } catch { /* unreadable: the default */ }
    const argv = profileBuildArgs(p, t.host, project, current, {}, currentLearn);
    const moved = changes(argv);
    let saved = null;
    if (!project) {
      try {
        [saved] = exportDrift(configDir(t.host));
      } catch (e) {
        printOut(`! could not export local edits of ${t.label} (${e && e.message}) - continuing.\n`);
      }
    }
    printOut(`Running:  geneseed build ${argv.join(' ')}\n`);
    let rc;
    try {
      rc = build(argv);
    } catch (e) {
      rc = e && e.exitCode ? e.exitCode : 1;
      printErr(`[setup] ${t.label}: ${e && e.message}\n`);
    }
    results.push({ ...t, argv, rc, moved, saved, project });
  }
  return results;
}

/** The summary lines of `profileBuilds`' results: each host, what it put back, what it saved. */
export function profileBuildLines(results) {
  const out = [];
  for (const r of results) {
    if (r.rc === 0) {
      out.push(`  ok    ${r.label}: installed (${r.project ? `${r.host} project in ${r.project}` : `${r.host}-global`})`);
    } else {
      // D25: no --force on a profile run. The build's own output names the file it refused.
      out.push(`  FAIL  ${r.label}: build failed (exit ${r.rc}) - see its output above. If it names a file`,
        '        of yours at a name Geneseed ships, move that file, or replace it with:',
        `        geneseed build ${r.argv.join(' ')} --force`);
    }
    // Only a build that ran put anything back; a failed one left the install as it was.
    if (r.rc === 0 && r.moved.length) {
      out.push(`        changed back to the profile: ${r.moved.map((c) => `${c.name} ${c.from} -> ${c.to}`).join(', ')}`);
    }
    if (r.saved) out.push(`        local edits saved to ${r.saved} (hand that file to your agent to back-port them)`);
  }
  return out;
}

// --------------------------------------------------------------------------------------
// `geneseed profile apply <name> [--project <dir>] [--hosts a,b]`
// --------------------------------------------------------------------------------------

/**
 * `geneseed profile apply` — build one profile, globally or into one project folder (spec D32,
 * D33, D37, D41).
 *
 * THE SCOPE IS CHOSEN HERE, NOT IN THE PROFILE. Global builds `<host>-global` for each host;
 * `--project <dir>` builds `--emit <host> --out <dir> --root <dir>`, and only there does the
 * profile's `sharedTier` count (D37). The hosts are the profile's, narrowed by `--hosts` (which
 * may name only the profile's own, D41), and of those the ones this machine has: a missing one is
 * a summary line, as in `setup --profile`. Every other install is left as it is.
 *
 * NOT THE ONBOARDING (D33): no `link`, no login item, no console, no doctor — `setup --profile`
 * does those. The build loop and its summary lines are `setupProfile`'s own (`profileBuilds`,
 * `profileBuildLines`), so a failure on one host never stops the others (D16) and the settings a
 * build changes back are listed (D14).
 *
 * In project scope, a host whose GLOBAL install is active gets one more line (D39): both root
 * files load in the folder, and the global gates that still run there (`globalLayering`).
 *
 * `src` is the profile sources' seam; `deps` the side effects', as in `setupProfile`.
 * @param {any} args
 * @param {{ src?: { shippedDir?: string, personalDir?: string } }} [opts]
 * @param {any} [deps]
 */
export function cmdProfileApply(args, { src = {} } = {}, deps = {}) {
  const {
    load = (n) => loadProfile(n, src), tools = null, build = driverMain, exportDrift = exportImprovements,
    changes = profileChanges, configDir = (host) => HOSTS.find((h) => h.host === host).configDir(),
    layering = (host) => globalLayering(host, { configDir }),
  } = deps;
  const loaded = load(args.name);
  if (!loaded.ok) {
    printErr(`[profile] ${loaded.error}\n`);
    return 1;
  }
  const p = loaded.profile;
  let picked = p.hosts;
  if (args.hosts) {
    picked = [...new Set(String(args.hosts).split(',').map((h) => h.trim()).filter(Boolean))];
    // Two different mistakes, named apart: a word that is no host at all, and a real host this
    // profile does not list (D41: apply builds only the profile's own hosts).
    const known = profileHosts();
    const quote = (xs) => xs.map((h) => `'${h}'`).join(', ');
    const unknown = picked.filter((h) => !known.includes(h));
    const outside = picked.filter((h) => known.includes(h) && !p.hosts.includes(h));
    if (!picked.length || unknown.length || outside.length) {
      const why = !picked.length ? ['none given'] : [
        ...(unknown.length ? [`not a host: ${quote(unknown)} (hosts: ${known.join(', ')})`] : []),
        ...(outside.length ? [`not in this profile: ${quote(outside)}`] : []),
      ];
      printErr(`geneseed: error: --hosts: ${why.join('; ')} (profile '${args.name}' lists: ${p.hosts.join(', ')})\n`);
      return 2;
    }
  }
  const found = foundHosts(tools ?? hostTools());
  const listed = found.filter((t) => picked.includes(t.host));
  const targets = listed.filter((t) => t.present);
  let project = null;
  if (args.project) {
    // The hosts about to be built: a folder whose `.claude` (…) IS that host's global install is
    // refused for that host (`markerCollision`), so a project build never lands on the global.
    const r = checkProjectFolder(args.project, targets.map((t) => t.host));
    if (r.error) {
      printErr(`[profile] --project: ${r.error}\n`);
      return 1;
    }
    project = r.root;
  }
  const scope = project ? `project ${project}` : 'global';
  printOut(`Geneseed profile apply - '${args.name}' (${loaded.source ?? 'shipped'}) - ${scope}\n\n`);
  if (!targets.length) {
    printOut('None of the AI coding tools this apply builds was found on this machine:\n');
    for (const t of listed) printOut(`  --  ${t.label} - install: ${t.url}\n`);
    printOut('\nInstall one of them, then run this command again. Nothing was built.\n');
    return 1;
  }
  const results = profileBuilds(p, targets, { project, build, exportDrift, changes, configDir });
  const out = ['', `Summary - profile '${args.name}', ${scope}`, ...profileBuildLines(results)];
  for (const t of listed.filter((x) => !x.present)) out.push(`  --    ${t.label}: not found - install: ${t.url}`);
  for (const t of found.filter((x) => x.present && !picked.includes(x.host))) {
    out.push(`  --    ${t.label}: ${p.hosts.includes(t.host) ? 'not picked' : 'not in this profile'} - left as it is`);
  }
  if (project) {
    for (const r of results.filter((x) => x.rc === 0)) {
      const text = layeringText(r.label, layering(r.host), project);
      if (text) out.push(`  note  ${text}`);
    }
  }
  out.push('');
  printOut(`${out.join('\n')}\n`);
  return results.some((r) => r.rc !== 0) ? 1 : 0;
}