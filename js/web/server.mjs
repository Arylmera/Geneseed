/**
 * The `geneseed web` VERB — the UI-bundle decision, the npm build, `serve()` and the CLI
 * entry. The request handler and the static route are in `handler.mjs`, the route
 * declarations in `routes.mjs`, the daemon record and lifecycle in `daemon.mjs`; this file
 * binds a socket and wires the three together.
 *
 * MODULE BOUNDARY: the dependency runs one way, `server → daemon`. `probe`, `liveDaemon`,
 * `spawnDetached`, `start|stop|status|restartDaemon`, `openUrl` and `requestRestart` are in
 * `daemon.mjs`; `npmBuild`, `buildPlan`, `serve` and `cmdWeb` are here — `npmBuild` stays with
 * `serve` rather than moving with the rest of the daemon lifecycle, which is why the split
 * does not produce a two-way import.
 *
 * `bin/geneseed-cli.mjs` imports `cmdWeb` statically, which is what put this tree on the
 * CLI's import graph and moved `js/web/jobs.mjs`'s `ALLOWED_SPAWNS` row to `entry: "cli"` —
 * and it is why a runtime dependency reached from here would load on EVERY `geneseed`
 * invocation.
 *
 * WHAT WAS STILL NOT HERE, SINCE P6i UNTIL 2026-08-27: `/api/pick-folder`, DECLINED rather
 * than deferred — an OS-native folder chooser had no Node twin that was not a new GUI
 * dependency. The user overrode that decline; the endpoint now dispatches inline from
 * `js/web/handler.mjs`'s `doPost` (see `apiPickFolder` in `js/web/actions.mjs`). With it, the
 * port's NOT_PORTED / DECLINED partition emptied for good and was retired — the declared
 * surface now lives in `js/web/routes.mjs` and `tests/unit/web_server.test.mjs`.
 */
import { resolvePath } from '../hosts/hosts.mjs';
import { isFile, printOut } from '../lib/fs.mjs';
import { which } from '../lib/paths.mjs';
import { parseIntStrict } from '../lib/text.mjs';
import { promptLine } from '../lib/prompt.mjs';
import { deployed } from './catalog.mjs';
import { defaultView, warmDoctor, webState } from './state.mjs';
import { clearDaemon, codeStamp, openUrl, webSecret, readDaemon, restartDaemon, startDaemon, statusDaemon, stopDaemon, writeDaemon } from './daemon.mjs';
import { makeHandler } from './handler.mjs';
import { STATE_ROUTES } from './routes.mjs';
import { fleetWarmSteps } from './api.mjs';
import { JobManager } from './jobs.mjs';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { join, resolve as pathResolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sweepInstalls } from './activity.mjs';

const ROOT = pathResolve(import.meta.dirname, '..', '..');

// Re-exported so the console's state lives in one place and its importers are unchanged.
export { webState };

// ---- the start-up warm-up --------------------------------------------------

/**
 * How long the server must have had no request before the warm-up runs its next step. A page
 * load is a burst (the shell, its chunks, then the page's reads, each a few ms apart), so a
 * step waits for the burst to end rather than holding it.
 */
const WARM_QUIET_MS = 300;

/**
 * How long a server that has heard NO request waits before the first step. A browser that
 * `serve()` opened, or a console tab reloading onto a restarted daemon, asks for the page shell
 * within this; started at once, a step held that shell for 0.4-1 s (measured 2026-12-21). With
 * no browser at all, the warm-up starts after it.
 */
const WARM_FIRST_MS = 3_000;

/**
 * The warm-up's gate: true once the first page burst is over (`WARM_QUIET_MS` since the last
 * request), or, when no request has come, once `WARM_FIRST_MS` have passed since `listenedAt`.
 * `holder.lastRequestAt` is stamped by the handler on every request. `now` is for a test.
 */
export function warmQuiet(holder, listenedAt, now = Date.now) {
  return () => {
    const last = holder.lastRequestAt;
    return last === undefined ? now() - listenedAt >= WARM_FIRST_MS : now() - last >= WARM_QUIET_MS;
  };
}

/**
 * The steps of the daemon's start-up warm-up: the reads whose FIRST call is slow and whose next
 * calls are not, each through the same `STATE_ROUTES` entry or memo a request uses, so a request
 * reads what the step filled. Measured on a real machine (2026-12-21, real home, a daemon's
 * `warm` state): `/api/fleet` ~1.7 s cold against ~42 ms after (each install's drift re-render,
 * kept in `renderMemo` and `_fleetDrift`), `/api/agent-models` ~155 ms against ~3 ms
 * (`state.inventory`). `/api/setup` (~310-430 ms, then ~200) and `/api/profiles` (~260-320 ms,
 * then ~130) lose only their cold premium: `installProfile` reads the carriers on every call.
 *
 * The fleet goes one install per step (`fleetWarmSteps`, 220-650 ms each), then the route
 * itself, which is cheap by then. No step runs before the first page load is over (`warmQuiet`).
 *
 * THE DEFAULT INSTALL ONLY: the steps run on the daemon's own state, so they fill its memos.
 * `/api/fleet` and `/api/profiles` are machine-wide and served from that state for any page;
 * `/api/agent-models` and `/api/setup` asked for ANOTHER install (`?host=&path=`, through
 * `installView`) read that install's own view state and still pay their cold first call. The
 * render memo is the one thing shared: `targetView` hands every view the daemon's `renderMemo`.
 */
export function warmSteps(state) {
  const route = (p) => () => STATE_ROUTES[p](state, p, state);
  return [route('/api/agent-models'), route('/api/setup'), route('/api/profiles'),
    ...fleetWarmSteps(state), route('/api/fleet')];
}

/**
 * Run `steps` in order, one per macrotask, each only once `quiet()` says no request is in
 * flight: a request that arrives meanwhile is served between two steps, never behind the list.
 * On the event loop, not on a thread as the doctor is: the steps fill this process's memos.
 *
 * `signal` ends it: no step starts once it is aborted, and a wait for quiet ends at once, its
 * timer cleared, so a stopped warm-up holds no timer. That timer is NOT unref'd: unref'd, an
 * awaited warm-up with nothing else on the loop let the process drain with it still pending
 * (seen in this suite), and the abort already removes it. `serve()` aborts it when the server
 * closes (`warmWhileOpen`).
 *
 * START ONLY, not after a `refresh()`: the fleet steps would then hold the loop after every job,
 * for a page the user may not be on. A step that throws is skipped, never reported here: the
 * warm-up is only a guess at what the user will open, and the same route asked for real raises
 * the same fault through the handler's own `logFault`.
 */
export async function warmRoutes(steps, quiet = () => true, pauseMs = 100, signal = null) {
  const pause = (ms) => new Promise((next) => {
    const t = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
    function done() { clearTimeout(t); signal?.removeEventListener('abort', done); next(); }
  });
  for (const step of steps) {
    await new Promise((next) => setImmediate(next));
    while (!signal?.aborted && !quiet()) await pause(pauseMs);
    if (signal?.aborted) return;
    try { await step(); } catch { /* the real request reports it */ }
  }
}

/**
 * The warm-up `serve()` starts: `steps` run while `srv` is open, and stop when it closes. Left
 * running, the loop polled every 100 ms past the close and ran its later steps after it, in a
 * process that was stopping (or, in a test, under a HOME already restored).
 */
export function warmWhileOpen(srv, steps, quiet) {
  const stop = new AbortController();
  srv.once('close', () => stop.abort());
  return warmRoutes(steps, quiet, 100, stop.signal);
}

// ---- serve -----------------------------------------------------------------

/**
 * Pure: what `serve()` should do about the UI bundle, decided before anything else since it
 * decides whether a server starts at all. `interactive` is a plain argument rather than a
 * read of `process.stdin.isTTY` inside this function, which is what keeps it callable from a
 * test without mocking stdin.
 */
export function buildPlan(dist, webDir, npm, interactive) {
  if (isFile(join(dist, 'index.html'))) return 'serve';
  if (!isFile(join(webDir, 'package.json'))) return 'no-source';
  if (!npm) return 'no-npm';
  if (!interactive) return 'no-tty';
  return 'ask';
}

/**
 * `npm install` then `npm run build` in `web/`, streams inherited — one of the spawns this
 * module declares, and the one NO test reaches.
 *
 * THAT IS A DECLARED GAP, not an omission. `web/dist/index.html` is TRACKED (asserted by
 * `tests/unit/web_daemon.test.mjs` against `git ls-files`, so the claim cannot rot), which
 * means `buildPlan` answers `serve` in any checkout a test can build against, and the `ask`
 * arm is reachable only from a partial checkout on an interactive terminal. There is no npm
 * library to call instead of the real thing.
 *
 * `shell` ON WINDOWS, and it is required rather than stylistic: `which('npm')` resolves
 * to `npm.CMD` through PATHEXT, and Node refuses to `spawn` a `.cmd` directly. The path is
 * quoted because Node wraps the whole command in one more pair and `cmd /s` strips only
 * the outermost — `C:\Program Files\…` would otherwise split at the space.
 */
export function npmBuild(npm, webDir) {
  const win = process.platform === 'win32';
  for (const step of [['install'], ['run', 'build']]) {
    printOut(`[web] npm ${step.join(' ')} ...\n`);
    const r = spawnSync(win ? `"${npm}"` : npm, step, {
      cwd: webDir, stdio: 'inherit', shell: win,
    });
    const code = r.status === null || r.status === undefined ? 1 : r.status;
    if (code) {
      printOut(`[web] npm ${step.join(' ')} failed (exit ${code}).\n`);
      return code;
    }
  }
  return 0;
}

export async function serve({ theme = null, port = 4747, openBrowser = true,
  daemon = false } = {}) {
  const dist = join(ROOT, 'web', 'dist');
  const webDir = join(ROOT, 'web');
  const manual = '        cd web && npm install && npm run build';
  // `process.stdin.isTTY` is `undefined` rather than false on a pipe — the same trap
  // `cmdSetup` documents.
  const plan = buildPlan(dist, webDir, which('npm'), Boolean(process.stdin.isTTY));
  if (plan === 'no-source') {
    printOut(`[web] web/ sources are missing from ${ROOT}.\n`);
    printOut('      Run `geneseed upgrade` to fetch them (twice on installs whose\n');
    printOut('      updater predates web/ in the sync list).\n');
    return 1;
  }
  if (plan === 'no-npm') {
    printOut('[web] web/dist is missing and npm was not found. Install Node.js,\n');
    printOut('      then build the UI:\n');
    printOut(`${manual}\n`);
    return 1;
  }
  if (plan === 'no-tty') {
    printOut('[web] web/dist is missing. Build the UI first:\n');
    printOut(`${manual}\n`);
    return 1;
  }
  if (plan === 'ask') {
    // EOF is the arm that matters: treated as an empty string it would fall into the
    // empty-answer arm below (which defaults to yes) and start an npm install nobody asked
    // for. `promptLine` returns null for exactly that case — see its docblock in
    // js/maintain/setup.mjs — which is why `null` maps to `'n'` here.
    const line = promptLine('[web] UI not built — run npm install && npm run build now? [Y/n] ');
    const answer = line === null ? 'n' : line;
    if (['', 'y', 'yes'].includes(answer.trim().toLowerCase())) {
      const code = npmBuild(which('npm'), webDir);
      if (code) return code;
    } else {
      printOut('[web] skipped. Build the UI manually:\n');
      printOut(`${manual}\n`);
      return 0;
    }
  }
  const state = webState(theme);
  // The daemon record and the job file stay at the FIRST target, captured before the state
  // moves to the default install: `geneseed web stop`/`status` find them through
  // `webState(theme).target`, which never moves, and a state on a Bob-only ~/.bob would hide it.
  const home = state.target;
  const def = defaultView();
  if (def) state.selectView(...def);
  if (!deployed(state)) {
    printOut(`[web] no deployed harness at ${state.target}.\n`);
    printOut('      Run `geneseed setup` first — serving anyway (read-only UI).\n');
  }
  const token = randomBytes(24).toString('base64url');
  // The code this server loaded, compared on every overview against the files on disk now.
  const startCode = codeStamp();
  state.daemonStale = () => startCode !== codeStamp();
  const holder = {};
  // The console's job list survives a reload and a restart because it is a FILE on disk,
  // not held in process memory.
  const jm = new JobManager(join(home, '.geneseed-web-runs.json'));
  // Read by `/api/update`, whose background `git fetch` must not race a running update's pull.
  state.jobBusy = () => jm.busy;
  const srv = createServer(makeHandler(state, jm, token, dist, holder));
  // A GET only reads, and the OpenCode plugin never sweeps: ended sessions are archived here, in
  // every active install, once at start and every 10 minutes. Best-effort — a sweep failure never
  // stops the console.
  const sweep = () => { try { sweepInstalls(); } catch { /* best-effort */ } };
  sweep();
  setInterval(sweep, 600_000).unref();
  // A client trickling headers or a body (slowloris) would hold a socket forever otherwise; every
  // real request here is a few KB from the same machine.
  srv.requestTimeout = 30_000;
  srv.headersTimeout = 10_000;
  holder.srv = srv;
  // The install's shutdown secret, only when a daemon: a foreground server is not ended by `web start`.
  if (daemon) holder.secret = webSecret(home);
  return new Promise((done) => {
    srv.on('error', () => {
      // On a listen error, retry with port 0 so the OS picks a free one.
      printOut(`[web] port ${port} is taken by another process — using a free port instead.\n`);
      srv.listen(0, '127.0.0.1', () => ready());
    });
    srv.listen(port, '127.0.0.1', () => ready());

    function ready() {
      const hostPort = /** @type {import('node:net').AddressInfo} */ (srv.address()).port;
      const url = `http://127.0.0.1:${hostPort}`;
      if (daemon) {
        writeDaemon(home, {
          pid: process.pid, port: hostPort, url,
          token, theme: state.theme, started: Math.floor(Date.now() / 1000), code: startCode,
        });
      }
      printOut(`[web] Geneseed UI on ${url}  (theme: ${state.theme})\n`);
      printOut(daemon ? '[web] daemon ready.\n' : '[web] Ctrl-C to stop.\n');
      if (openBrowser) openUrl(url);
      // After the record and the ready line, so `web start`'s wait loop already has its URL.
      state.warm = true;
      warmDoctor(state);
      // The doctor runs on its thread; the slow first reads run here, between requests.
      void warmWhileOpen(srv, warmSteps(state), warmQuiet(holder, Date.now()));
      // Node kills on SIGINT by default, which would skip this message and the record
      // cleanup in `srv.on('close', ...)` below — a foreground `--daemon-internal` server
      // stopped with Ctrl-C would otherwise leave a record pointing at a dead port.
      process.on('SIGINT', () => {
        printOut('\n[web] stopped.\n');
        srv.close();
        srv.closeAllConnections();
      });
      srv.on('close', () => {
        if (daemon) {
          const st = readDaemon(home);
          if (!st || st.pid === process.pid) clearDaemon(home);
        }
        done(0);
      });
    }
  });
}

/**
 * `cmdWeb` — the verb `bin/geneseed-cli.mjs` dispatches to, and the reason this module is
 * on the CLI's import graph at all (which is what moved `js/web/jobs.mjs`'s
 * `ALLOWED_SPAWNS` row from `entry: "web"` to `entry: "cli"`).
 *
 * The import above is static rather than dynamic on purpose: a static import is what lets the
 * spawn-graph walk find the two spawning modules under `js/web/`. The cost is parsing the web
 * tree on every CLI invocation; `bin/geneseed-cli.mjs` is user-invoked and carries no latency
 * budget (the hook entry, which does, is a different binary for exactly this reason).
 */
export async function cmdWeb(args) {
  // `bin/geneseed-cli.mjs`'s `ints` column refuses a non-integer before this runs — so
  // `parseIntStrict` cannot be null here.
  const port = args.port === null ? 4747 : parseIntStrict(args.port);
  const openBrowser = !args.noBrowser;
  if (args.action === 'start') return startDaemon(args.theme, port, openBrowser);
  // Only an EXPLICIT --port scopes these three to one daemon; absent, they act on the record.
  const named = args.port === null ? null : port;
  if (args.action === 'stop') return stopDaemon(args.theme, named);
  if (args.action === 'restart') return restartDaemon(args.theme, named, openBrowser);
  if (args.action === 'status') return statusDaemon(args.theme, named);
  return serve({ theme: args.theme, port, openBrowser, daemon: args.daemonInternal });
}

// ---- entry -----------------------------------------------------------------
//
// Not a duplicate of `cmdWeb` above: this lets `node js/web/server.mjs` be run directly,
// which is what a debugging session reaches for when the CLI's own argument layer is the
// thing under suspicion.

async function main(argv) {
  let theme = null;
  let port = 4747;
  let daemon = false;
  let openBrowser = true;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--theme') { theme = argv[i + 1]; i += 1; } else if (argv[i] === '--port') { port = parseIntStrict(String(argv[i + 1])) ?? 4747; i += 1; } else if (argv[i] === '--daemon-internal') daemon = true;
    else if (argv[i] === '--no-browser') openBrowser = false;
  }
  return serve({ theme, port, openBrowser, daemon });
}

if (process.argv[1] && resolvePath(process.argv[1]) === resolvePath(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
