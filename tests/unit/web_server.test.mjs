/**
 * The web daemon at the HTTP level — keep-alive, compression, caching, the body-drain keep-alive
 * makes load-bearing — and the route SURFACE the dispatch tables declare.
 *
 * SUCCESSOR TO `tests/test_web_server.py`. Two halves, and they fail for different reasons.
 *
 * THE SOCKET HALF drove a real `ThreadingHTTPServer` because the behaviours under test only exist
 * at the socket level: a unit test of the handler cannot see connection reuse or a leftover
 * request body. The same is true of `node:http`, so these re-aim at `makeHandler` over a real
 * listener rather than moving up a layer. Connection reuse is asserted by SOCKET IDENTITY, which
 * is stronger than the reference's "the second request also answered 200" — a server that closed
 * and a client that silently redialled would satisfy that.
 *
 * THE SURFACE HALF holds the dispatch tables against lists WRITTEN OUT below — a second party,
 * because a gate scraped from the thing under test would agree with any drift. Growing or
 * shrinking the API means editing the list here in the same commit, with the reason in the
 * message. (This half descended from the Python→Node port's two-sided partition, whose
 * NOT_PORTED / DECLINED sets all emptied when the port finished and were then deleted — see git
 * history for that machinery.) A declaration is not a dispatcher, so the probe test drives the
 * REAL handler as well: one request per branch, each naming the status the dispatcher must
 * produce. `/api/restart`, `/api/pick-folder` and `/api/reveal`'s success arm are never driven
 * live — they would bounce a daemon or pop a real OS dialog/file-manager on the developer's own
 * screen; their dispatch is covered by dedicated unit tests instead.
 */
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { existsSync, readdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { rootId } from '../../js/web/daemon.mjs';
import { KINDS } from '../../js/web/docs.mjs';
import { JobManager } from '../../js/web/jobs.mjs';
import { makeHandler } from '../../js/web/handler.mjs';
import {
  GET_INLINE, POST_INLINE, POST_ROUTES, POST_ROUTES_CONVENTION, PREFIX_ROUTES, STATE_ROUTES,
} from '../../js/web/routes.mjs';
import { webState } from '../../js/web/state.mjs';
import { makeSandbox } from '../helpers/sandbox.mjs';
import { webFixture, webFixtureTeardown } from '../helpers/web_fixture.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const DIST = path.join(ROOT, 'web', 'dist');
const TOKEN = 'test-token';

// ---------------------------------------------------------------------------------------------
// THE DECLARED SURFACE, WRITTEN OUT. A second party to the dispatch tables: reading the same
// lists out of `js/web/` would make each assertion below a comparison of a value with itself.
// A route added to the daemon and not to these lists is the failure they freeze — a GET would
// otherwise answer with the SPA's index.html at a 200, where the client expects JSON. Editing
// the API means editing the matching list here, in the same commit, with the reason in the
// message. (`/api/graph` left this list when the web graph pages were retired — the last
// endpoint to leave it.)

/** Every GET path the daemon answers — 36 (the console's model tiers added `/api/agent-models`; the Factories page added `/api/factories/catalog` and
 * `/api/factories/active`; the Installs page's Profiles tab added `/api/profiles`; the Memory page added `/api/memory` and `/api/memory/archive`). Trailing `/`
 * marks a prefix route. */
const GET_SURFACE = ['/api/activity', '/api/agent-models', '/api/activity/', '/api/catalog/', '/api/diff', '/api/docs',
  '/api/docs/page/', '/api/doctor', '/api/excludes', '/api/factories/active', '/api/factories/catalog',
  '/api/fleet', '/api/installs', '/api/item/',
  '/api/jobs', '/api/jobs/', '/api/kits', '/api/loadout', '/api/loadout/', '/api/loops', '/api/loops/active', '/api/mcp', '/api/memory', '/api/memory/archive',
  '/api/migrate/preview', '/api/overview',
  '/api/ping', '/api/profile', '/api/profiles', '/api/rules', '/api/setup', '/api/themes', '/api/recent', '/api/update',
  '/api/usage', '/api/gates'];

/** Every POST path the daemon answers — 21 (`/api/agent-models` writes one install's model tiers and pins). `/api/mcp` left it when MCP became read-only, and
 * `/api/view` when the console's install selector was retired (each page names its install).
 * `/api/autostart` joined it when Settings began to write the login launcher (2026-11-08), and
 * `/api/backups/list` with the Backup & restore card (2026-11-23), `/api/memory/decide` and `/api/memory/restore`
 * with the Memory page (2026-11-25). */
const POST_SURFACE = ['/api/actions/', '/api/activity', '/api/agent-models', '/api/autostart', '/api/backups/list', '/api/default-install', '/api/excludes',
  '/api/install',
  '/api/jobs/', '/api/loops/preset', '/api/memory/decide', '/api/memory/delete', '/api/memory/restore', '/api/pick-folder',
  '/api/profile', '/api/restart', '/api/reveal', '/api/rules', '/api/rules/decide', '/api/rules/promote',
  '/api/shutdown'];

/**
 * The POST paths whose send carries a `200 if … else 409` conditional.
 *
 * `/api/activity` and `/api/memory/delete` are deliberately NOT here: their write is sent at 200
 * whatever `ok` says. Giving `/api/activity` the 409 treatment is the INVISIBLE mutation: each
 * toggle a behavioural test can perform SUCCEEDS, and the failing arm needs the flag write to
 * raise — so the column has to be checked as a column, below.
 */
const EXPECT_409 = ['/api/agent-models', '/api/autostart', '/api/backups/list', '/api/default-install', '/api/excludes', '/api/install',
  '/api/memory/decide', '/api/memory/restore', '/api/profile', '/api/rules', '/api/rules/decide', '/api/rules/promote'];

/** Every kind `apiDocsPage` dispatches on — 6. */
const EXPECT_KINDS = ['about', 'cli', 'concept', 'glossary', 'map', 'markdown'];

const sorted = (xs) => [...xs].sort();

// ---------------------------------------------------------------------------------------------
// ONE SERVER FOR THE SOCKET HALF, exactly as the reference's `setUpClass` built one. The fixture
// comes first: a `webState()` with no target resolves to the MACHINE's OpenCode config dir, so
// without it these read whatever harness the developer happens to have installed.
webFixture();

const holder = {};
// Named, so the doctor-cooldown test can swap `runDoctor` for a counter on the live server.
const sharedState = webState('neutral');
const server = http.createServer(makeHandler(sharedState, new JobManager(), TOKEN, DIST,
  holder));
holder.srv = server;
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const PORT = server.address().port;

after(() => {
  server.closeAllConnections();
  server.close();
  webFixtureTeardown();
});

/**
 * One request, over an agent the caller owns — so a caller that wants two requests on ONE socket
 * gets them, and can prove it by identity.
 *
 * `timeout: 60_000` and not the default: `/api/doctor` walks the whole bundle, so it is
 * filesystem-bound, and a contended CI runner has taken 30x this laptop on a suite. This is a
 * CLIENT read timeout, not a service-level assertion — a server that genuinely hangs still fails,
 * just later — and nothing here asserts a latency bound.
 */
function request(method, urlPath, { agent, headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: urlPath, agent,
      timeout: 60_000, headers: { Host: `127.0.0.1:${PORT}`, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers,
        httpVersion: res.httpVersion, socket: res.socket, body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => { req.destroy(new Error(`${method} ${urlPath} timed out`)); });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

/** A keep-alive agent capped at one socket, so "reused" is observable rather than probable. */
const oneSocket = () => new http.Agent({ keepAlive: true, maxSockets: 1 });

/** The hashed JS asset Vite emitted, and its size on disk. */
function asset() {
  const dir = path.join(DIST, 'assets');
  const js = existsSync(dir)
    ? readdirSync(dir).filter((n) => n.startsWith('index-') && n.endsWith('.js')).sort() : [];
  assert.ok(js.length > 0, 'no hashed JS asset in web/dist — the caching claims are vacuous');
  return { name: js[0], size: statSync(path.join(dir, js[0])).size };
}

// ---------------------------------------------------------------------------------------------
// THE SOCKET HALF

test('responses are HTTP/1.1 and the connection is reused', async () => {
  const agent = oneSocket();
  try {
    const r = await request('GET', '/api/ping', { agent });
    assert.equal(r.status, 200);
    assert.equal(r.httpVersion, '1.1', 'server answered HTTP/1.0');
    assert.notEqual((r.headers.connection || '').toLowerCase(), 'close');
    // THE ACTUAL PROOF, and it is stronger than the reference's. It asserted only that a second
    // request also answered 200 — which a server that closed the connection and a client that
    // silently redialled would satisfy perfectly. Socket IDENTITY cannot be satisfied that way.
    const r2 = await request('GET', '/api/ping', { agent });
    assert.equal(r2.status, 200);
    assert.equal(r2.socket, r.socket,
      'the second request opened a new socket — the connection was not reused, so keep-alive is '
      + 'off and every asset costs a fresh handshake');
  } finally {
    agent.destroy();
  }
});

test('assets are gzipped when gzip is accepted', async () => {
  const { name, size } = asset();
  const r = await request('GET', `/assets/${name}`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(r.headers['content-encoding'], 'gzip');
  assert.equal(r.headers.vary, 'Accept-Encoding');
  assert.ok(r.body.length < size, 'the gzipped body is not smaller than the file');
  assert.equal(gunzipSync(r.body).length, size,
    'the gzipped body does not round-trip to the file');
});

test('assets are plain when gzip is not accepted', async () => {
  const { name, size } = asset();
  // `identity` rather than an absent header: Node's http client sends no Accept-Encoding of its
  // own, but a proxy or a future default that added one would make the omission stop meaning
  // "does not accept gzip" — and the assertion would then pass for the wrong reason.
  const r = await request('GET', `/assets/${name}`, { headers: { 'Accept-Encoding': 'identity' } });
  assert.equal(r.headers['content-encoding'], undefined);
  assert.equal(r.body.length, size);
});

test('hashed assets are cached forever and index.html never', async () => {
  const { name } = asset();
  const a = await request('GET', `/assets/${name}`);
  assert.match(a.headers['cache-control'] || '', /immutable/);
  // index.html carries the per-session CSRF token: caching it would hand a later session a dead
  // token, and the page would then fail every mutating request with a 403 it cannot explain.
  const r = await request('GET', '/', { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(r.headers['cache-control'], 'no-store');
  const body = r.headers['content-encoding'] === 'gzip' ? gunzipSync(r.body) : r.body;
  assert.ok(body.includes('__GENESEED_TOKEN__'),
    'index.html carries no token placeholder, so the substitution below proves nothing');
  assert.ok(body.includes(TOKEN), 'index.html was served without this session\'s token');
});

// A missing hashed asset is a 404, never the HTML shell: served as 200, a rebuild's gap got
// cached by the service worker under the chunk URL and broke the page (SH-27).
test('a missing asset answers 404, not the page shell', async () => {
  const r = await request('GET', '/assets/nosuch-deadbeef.js');
  assert.equal(r.status, 404);
  assert.doesNotMatch(r.headers['content-type'] || '', /text\/html/);
});

test('a path climbing out of dist serves index.html and leaks no file', async () => {
  // TWIN OF `static/a-path-climbing-out-of-dist-falls-back-to-index`, written because that cell
  // dies with the next `web/dist` rebuild — the corpus records `index.html` VERBATIM, including
  // Vite's content-hashed asset names, and there is no recorder left to re-bless it. Of the four
  // `static/` cells this is the only one with no unit twin, and it is the only one that is a
  // SECURITY claim rather than a caching or fallback claim.
  //
  // AND IT IS STRICTLY STRONGER THAN THE CELL. The recording asked for `/../../build.py` and
  // asserted the body held neither `def main(` nor `argparse` — a file P4 DELETED, so both
  // absences are now guaranteed by the file not existing, and the cell proves nothing about
  // traversal. This probes a file that is really there, and says so before trusting the absence.
  const marker = '"name": "geneseed"';
  const pkg = readFileSync(path.join(ROOT, 'package.json'), 'utf8');
  assert.ok(pkg.includes(marker),
    'package.json no longer holds the marker — the leak assertions below would be vacuous');

  // Several spellings, because they are refused by different code: `..` segments the server
  // resolves, a backslash Windows treats as a separator where POSIX does not, and a percent
  // escape that only becomes `..` AFTER decoding — the shape a normaliser applied in the wrong
  // order lets through.
  for (const p of [
    '/../package.json',
    '/../../package.json',
    '/assets/../../package.json',
    '/..%2F..%2Fpackage.json',
    '/..\\..\\package.json',
  ]) {
    const r = await request('GET', p);
    assert.equal(r.status, 200, `${p} did not fall back to the SPA`);
    assert.match(r.headers['content-type'] || '', /text\/html/,
      `${p} was served as something other than the SPA shell`);
    assert.ok(!r.body.toString('utf8').includes(marker),
      `${p} SERVED A FILE FROM OUTSIDE web/dist — this is a file-read primitive`);
  }
});

test('dist reached through a link still serves assets as themselves', async () => {
  // THE BLANK-PAGE BUG. `serveStatic` compared a REALPATHED file against an UNRESOLVED `dist`,
  // so a checkout reached by a non-canonical path — here a link, on Windows also a junction, a
  // `subst` or mapped drive, an 8.3 short name — failed the "is it under dist" check for every
  // asset and answered each one with index.html at `text/html`. The browser then refused the
  // module script and the console rendered nothing, with no log on either side. `junction` so
  // the link needs no privilege on Windows; POSIX ignores the type.
  const { name } = asset();
  const sb = makeSandbox('dist-link-');
  const link = path.join(sb.path, 'dist');
  symlinkSync(DIST, link, 'junction');
  const srv = http.createServer(makeHandler(webState('neutral'), new JobManager(), TOKEN, link, {}));
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  try {
    const got = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: srv.address().port, path: `/assets/${name}`,
        headers: { 'Accept-Encoding': 'identity' } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ ctype: res.headers['content-type'],
          body: Buffer.concat(chunks) }));
      }).on('error', reject);
    });
    assert.equal(got.ctype, 'text/javascript',
      'a JS asset under a linked dist was not served as JS — the SPA shell stood in for it');
    assert.ok(got.body.equals(readFileSync(path.join(DIST, 'assets', name))),
      'the body is not the asset file');
  } finally {
    srv.closeAllConnections();
    srv.close();
    sb.cleanup();
  }
});

test('a rejected POST does not poison the next request on the same connection', async () => {
  // The guards answer 403 BEFORE any route reads the request body. Under keep-alive an undrained
  // body would be parsed as the next request line, so the drain is what keeps the socket usable.
  const agent = oneSocket();
  try {
    const payload = JSON.stringify({ pad: 'y'.repeat(4000) });
    const r = await request('POST', '/api/reemit', { agent,
      body: payload,
      headers: { 'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(payload)),
        'X-Geneseed-Token': 'wrong-token' } });
    assert.equal(r.status, 403);
    const r2 = await request('GET', '/api/ping', { agent });
    assert.equal(r2.status, 200,
      'the next request on the same socket did not answer — the rejected body was parsed as its '
      + 'request line');
    assert.equal(JSON.parse(r2.body.toString('utf8')).ok, true);
    assert.equal(r2.socket, r.socket, 'the socket was replaced, so nothing here tested the drain');
  } finally {
    agent.destroy();
  }
});

test('/api/ping names the process, so a restarting client can tell old from new', async () => {
  // The old server keeps answering pings after `/api/restart` returns 200; a client that
  // reloaded on the first ping landed back on it. The pid is what it waits to see change.
  const r = await request('GET', '/api/ping');
  assert.deepEqual(JSON.parse(r.body.toString('utf8')),
    { ok: true, theme: 'neutral', pid: process.pid, root: rootId() });
});

/** One POST whose declared length may exceed what is sent; resolves on the response. */
function rawPost(urlPath, { token, declared, send }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: urlPath,
      timeout: 10_000, agent: false,
      headers: { Host: `127.0.0.1:${PORT}`, 'X-Geneseed-Token': token,
        'Content-Type': 'application/json', 'Content-Length': String(declared) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { req.destroy(); resolve({ status: res.statusCode,
        headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }); });
    });
    req.on('timeout', () => { req.destroy(new Error(`POST ${urlPath} timed out`)); });
    // The server may answer and close before the body is written — that is the point.
    req.on('error', (e) => (e.code === 'ECONNRESET' || e.code === 'EPIPE' ? null : reject(e)));
    req.write(send);
  });
}

test('a refused POST is answered before its body arrives', async () => {
  // The guards need no body, so they must not wait for one: a wrong token with a body that is
  // declared and never sent answers 403 at once. Before, the handler buffered the WHOLE body
  // first — a request that never finished sending held it forever, and a large one was read
  // into memory only to be refused.
  const r = await rawPost('/api/rules', { token: 'wrong-token', declared: 100_000, send: '{' });
  assert.equal(r.status, 403);
});

test('a rule body the route refuses answers 400, not 500', async () => {
  // A `## ` line in a rule body would forge a rule heading, so `ruleFields` refuses it. That is
  // the caller's input to fix: a 400 carrying the reason. Before `BadRequest` it fell to the
  // 500 arm, which reads as a server fault. The file is untouched either way.
  const got = await request('GET', '/api/rules');
  const { fingerprint } = JSON.parse(got.body.toString('utf8'));
  const body = JSON.stringify({ op: 'add', fingerprint, title: 'Ghost', body: 'Line A\n## R9 — forged' });
  const r = await request('POST', '/api/rules', { body, headers: {
    'X-Geneseed-Token': TOKEN, 'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body) } });
  assert.equal(r.status, 400);
  assert.match(JSON.parse(r.body.toString('utf8')).error, /a rule heading/);
  const after = await request('GET', '/api/rules');
  assert.equal(JSON.parse(after.body.toString('utf8')).fingerprint, fingerprint);
});

test('a POST body over the cap is refused on its declared length', async () => {
  // 1 MiB + 1 byte, with the right token: 413, and the connection closed rather than drained.
  // Before, it was buffered whole and handed to the route.
  const r = await rawPost('/api/rules', { token: TOKEN, declared: 1024 * 1024 + 1, send: '{' });
  assert.equal(r.status, 413);
  assert.equal(r.headers.connection, 'close');
});

test('every table-driven GET route answers', async () => {
  // The plain GET routes are a map of path -> api function. A typo in a key or a handler that no
  // longer takes just `state` turns into a 404 or a 500 at runtime, so walk the table itself
  // rather than a hand-copied list of paths.
  const paths = Object.keys(STATE_ROUTES);
  assert.ok(paths.length >= 10, `route table looks truncated: ${paths.length}`);
  for (const p of paths) {
    const r = await request('GET', p, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(r.status, 200, `${p} -> ${r.status}`);
    const body = r.headers['content-encoding'] === 'gzip' ? gunzipSync(r.body) : r.body;
    const parsed = JSON.parse(body.toString('utf8'));
    assert.ok(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed),
      `${p} did not answer a JSON object`);
  }
});

test('an unknown api path falls through to the SPA', async () => {
  // An /api path with no route must not 500 — it falls to the static handler, which serves
  // index.html for anything it cannot find.
  const r = await request('GET', '/api/does-not-exist');
  assert.ok([200, 404].includes(r.status), `unknown api path answered ${r.status}`);
});

test('a foreign Host is refused', async () => {
  const r = await request('GET', '/api/overview', { headers: { Host: 'evil.com' } });
  assert.equal(r.status, 403);
});

// ---------------------------------------------------------------------------------------------
// THE SECURITY HEADERS AND THE REQUEST GUARD. Every response carries the same four headers; the
// CSP differs only by its per-response nonce, so the policy is compared with the nonce masked.

const CSP = "frame-ancestors 'none'; default-src 'self'; script-src 'self' 'nonce-<N>'; "
  + "style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; "
  + "connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; "
  + "form-action 'none'";
const NONCE = /'nonce-([A-Za-z0-9+/=]+)'/;

for (const p of ['/', '/api/ping']) {
  test(`${p} carries the four security headers`, async () => {
    const r = await request('GET', p);
    assert.equal(r.status, 200);
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    const csp = r.headers['content-security-policy'] ?? '';
    assert.match(csp, NONCE);
    assert.equal(csp.replace(NONCE, "'nonce-<N>'"), CSP);
  });
}

test('the token script carries the nonce its own CSP names, fresh per response', async () => {
  // The only inline script on the page is the token; CSP admits it by nonce, so the attribute and
  // the header must agree, and a nonce reused across responses would be a guessable one.
  const nonces = [];
  for (let i = 0; i < 2; i++) {
    const r = await request('GET', '/');
    const n = r.headers['content-security-policy'].match(NONCE)[1];
    assert.ok(r.body.toString('utf8').includes(`<script nonce="${n}">window.__GENESEED_TOKEN__=`),
      'the token script does not carry the CSP nonce');
    nonces.push(n);
  }
  assert.notEqual(nonces[0], nonces[1]);
});

// A cross-site or same-site fetch of /api/* is refused even though it is a GET: the API answers
// with install paths and memories a foreign page must not read. Same-origin or absent passes.
for (const [name, headers, status] of [
  ['Sec-Fetch-Site: cross-site', { 'Sec-Fetch-Site': 'cross-site' }, 403],
  ['Sec-Fetch-Site: same-site', { 'Sec-Fetch-Site': 'same-site' }, 403],
  ['a foreign Origin', { Origin: 'http://evil.com' }, 403],
  ['its own Origin, same-origin', { Origin: '<self>', 'Sec-Fetch-Site': 'same-origin' }, 200],
  ['uppercase Host with lowercase Origin', { Host: '<upper>', Origin: '<lower>', 'Sec-Fetch-Site': 'same-origin' }, 200],
]) {
  test(`an /api GET with ${name} answers ${status}`, async () => {
    if (headers.Origin === '<self>') headers.Origin = `http://127.0.0.1:${PORT}`;
    if (headers.Host === '<upper>') headers.Host = `LOCALHOST:${PORT}`;
    if (headers.Origin === '<lower>') headers.Origin = `http://localhost:${PORT}`;
    const r = await request('GET', '/api/ping', { headers });
    assert.equal(r.status, status);
    if (status === 403) {
      assert.deepEqual(JSON.parse(r.body.toString('utf8')), { error: 'forbidden origin' });
    }
  });
}

test('a Host with the right name and the wrong port is refused', async () => {
  // The hostname allowlist stops DNS rebinding; the port pin stops another local server's page
  // (a dev server on :3000 is also "localhost") from reaching this one.
  const r = await request('GET', '/api/ping', { headers: { Host: '127.0.0.1:1' } });
  assert.equal(r.status, 403);
  assert.deepEqual(JSON.parse(r.body.toString('utf8')), { error: 'forbidden host' });
});

test('a Host is matched as an exact name:port, never by prefix or suffix', async () => {
  // A prefix test on `[::1]` or a suffix test on `:<port>` would let each of these through; only
  // the three local names, followed by THIS port, pass.
  for (const h of [`[::1]x.evil:${PORT}`, `localhost:1:${PORT}`, `127.0.0.1`, `evil.localhost:${PORT}`]) {
    const r = await request('GET', '/api/ping', { headers: { Host: h } });
    assert.equal(r.status, 403, h);
  }
  for (const h of [`localhost:${PORT}`, `[::1]:${PORT}`, `LOCALHOST:${PORT}`]) {
    assert.equal((await request('GET', '/api/ping', { headers: { Host: h } })).status, 200, h);
  }
});

test('a POST with a same-length wrong token is refused', async () => {
  // The wrong-length case is the 'wrong-token' tests above; this one reaches the byte compare.
  const r = await rawPost('/api/rules', { token: 'x'.repeat(TOKEN.length), declared: 1, send: '{' });
  assert.equal(r.status, 403);
});

test('a second fresh doctor run inside the cooldown reuses the first', async () => {
  // `?fresh=1` costs a whole doctor run (~3.6 s, blocking the loop); a page that loops on it must
  // not turn the daemon into a busy-wait. Two fresh asks back to back run the doctor once.
  const real = sharedState.runDoctor;
  let calls = 0;
  sharedState.runDoctor = () => { calls++; sharedState.stampDoctor([], [], []); };
  try {
    for (let i = 0; i < 2; i++) {
      assert.equal((await request('GET', '/api/doctor?fresh=1')).status, 200);
    }
    assert.equal(calls, 1);
  } finally {
    sharedState.runDoctor = real;
    delete sharedState._doctorFreshAt;  // a later fresh-doctor test must not inherit the window
  }
});

// ---------------------------------------------------------------------------------------------
// THE SURFACE HALF

const nodeGet = () => [...Object.keys(STATE_ROUTES), ...PREFIX_ROUTES.map((r) => r[0]),
  ...GET_INLINE];

test('the GET surface is exactly the declared one', () => {
  // Set equality against the written-out list: a route added to a dispatch table and not to
  // `GET_SURFACE` fails here, and so does one deleted from a table but left on the list —
  // growing or shrinking the API is a deliberate edit in both places or it is a bug.
  assert.deepEqual(sorted(new Set(nodeGet())), sorted(GET_SURFACE),
    'the GET dispatch tables and the declared surface have drifted apart — an undeclared GET '
    + 'falls through to the SPA and answers HTML at a 200 where the client expects JSON');
});

test('the POST surface is exactly the declared one', () => {
  assert.deepEqual(sorted(new Set([...POST_ROUTES.keys(), ...POST_INLINE])),
    sorted(POST_SURFACE),
    'the POST dispatch (table + inline list) and the declared surface have drifted apart');
});

test('the declared surface is the one the dispatcher uses', async () => {
  // THE ASSERTION THE TWO TESTS ABOVE CANNOT MAKE. Both of them read the exported tables — and
  // a declaration is not a dispatcher: a route can sit in a table the dispatch stopped
  // consulting and both stay green. So this drives the REAL handler: one probe per branch,
  // each naming the status the dispatcher must actually produce.
  //
  // ITS OWN SERVER, because the last probe stops the listener. And `GIT_DIR` is pointed at a path
  // that does not exist FIRST: `preflight()` reads the developer's own checkout, and on a clean
  // tree with an upstream it would say "ready" and the `update` probe would start a REAL git pull
  // and rebuild of this repository. With every git call failing, the endpoint always takes its
  // 422 arm — a probe of the dispatch that cannot reach the transport.
  const savedGitDir = process.env.GIT_DIR;
  process.env.GIT_DIR = 'geneseed-probe-no-such-git-dir';
  const h = {};
  // `'nowhere'` for dist and a fresh JobManager with no history path: this probe must not write a
  // job file into the developer's install.
  const jm = new JobManager();
  const srv = http.createServer(makeHandler(webState('neutral'), jm, 'tok', 'nowhere', h));
  h.srv = srv;
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const hit = async (method, p, tok, body) => (await fetch(base + p, { method,
    headers: tok ? { 'X-Geneseed-Token': tok, 'Content-Type': 'application/json' } : {},
    body: method === 'POST' ? (body ?? '{}') : undefined })).status;
  try {
    assert.equal(await hit('GET', '/api/profile'), 200,
      'a table GET must answer — the control, without which every refusal below is vacuous');
    assert.equal(await hit('GET', '/api/jobs'), 200, 'an inline GET must answer too');
    assert.equal(await hit('GET', '/api/agent-models?models=0'), 200, 'GET /api/agent-models must answer on the default install (the light read: no probe of a real runtime)');
    // The probe's default install is OpenCode, where 'x' is no provider/model: refused (409) by the value check, nothing written.
    assert.equal(await hit('POST', '/api/agent-models', 'tok', '{"tiers": {"light": "x"}}'), 409,
      'POST /api/agent-models must reach apiAgentModelsSave and refuse a value OpenCode cannot take');
    // A 200 means the declaration and the table agree; anything else — an HTML 200 from the
    // SPA fallback included — means the route is declared and not dispatched. (The SPA fallback
    // cannot answer 200 here: this probe's dist root is 'nowhere', so a fall-through is a 404.)
    assert.equal(await hit('GET', '/api/recent'), 200,
      'GET /api/recent must answer — a 404 means the declaration is not dispatched on');
    // An empty body names no `preset`, which `apiLoopsPresetMutate` refuses FIRST — before it
    // reads the registry at all, so a READ-ONLY refusal, unlike `apiLoopsActive` (GET `/api/loops`'s
    // sibling), which this probe deliberately does not drive for the same reason it never drove
    // `/api/loops`: a real poll can write the DEVELOPER's own `loops.json` (a pruned stale row),
    // and a probe has no reason to mutate it, even in the `webFixture` sandbox.
    // The refusal is a `NotFound`, which the outer catch maps to 404, proving the route reaches
    // `apiLoopsPresetMutate` rather than answering from the table alone.
    assert.equal(await hit('POST', '/api/loops/preset', 'tok'), 404,
      'POST /api/loops/preset: an empty body names no preset, so it must reach '
      + 'apiLoopsPresetMutate and raise NotFound');
    // Only the refusal: an empty body names no action, so nothing is written.
    assert.equal(await hit('POST', '/api/autostart', 'tok'), 409,
      'POST /api/autostart must reach apiAutostart and refuse a body with no action');
    assert.equal(await hit('POST', '/api/excludes', 'tok'), 409,
      'a table POST must answer, and an empty body is the 409 arm of the convention — the '
      + 'control for the refusals below');
    // Only the refusal: a pair that is no active install writes nothing. `webFixture()` above
    // sandboxes this file's home, so a success would land in the sandbox's tier, not the real one.
    assert.equal(await hit('POST', '/api/default-install', 'tok',
      '{"host": "opencode", "path": "/no/such/install"}'), 409,
    'POST /api/default-install must reach its allowlist and refuse a pair that is no active install');
    // An empty body reaches the endpoint, misses the (host, path) allowlist and raises
    // NotFound, which the outer catch answers 404 — proof the route reaches its endpoint.
    assert.equal(await hit('POST', '/api/install', 'tok'), 404,
      'POST /api/install: an empty body names no install, so it must reach the endpoint '
      + 'and raise NotFound');
    // ONLY `/api/reveal`'s REFUSAL ARM IS PROBED: the success arm calls `openUrl`, which asks
    // the DESKTOP to open a folder, and a suite that took it would pop a file-manager window on
    // the developer's machine (and on a CI runner, spawn an opener that is not there). An empty
    // body names no path, so it misses the allowlist and must 404 — which is the interesting
    // half anyway: 200 would mean the allowlist is not consulted before something is opened.
    assert.equal(await hit('POST', '/api/reveal', 'tok'), 404,
      'POST /api/reveal must reach its allowlist and refuse — 200 means nothing checks the '
      + 'path before opening it');
    assert.notEqual(await hit('GET', '/api/reveal'), 501,
      'GET /api/reveal must fall through to the SPA, like every other POST-only declaration');
    // A REAL action and an INVENTED one. "No real action gets the 404 a typo gets" is a
    // statement about the whole table, and `tests/unit/web_jobs.test.mjs` is what proves it
    // for every row at once.
    assert.equal(await hit('POST', '/api/actions/update', 'tok'), 422,
      'POST /api/actions/update is gated on preflight: 404 means it fell through to the table, '
      + 'and 202 means the preflight was SKIPPED and a real git pull just started');
    // An empty body names no install: `rebuildCmds` refuses it on its shape, before the registry
    // is read or a job can start. 404 means it fell through to the table.
    assert.equal(await hit('POST', '/api/actions/rebuild', 'tok'), 409,
      'POST /api/actions/rebuild must be answered inline and refuse an empty body at 409');
    assert.equal(await hit('POST', '/api/actions/nope', 'tok'), 404,
      'an action the table does not name answers 404');
    assert.equal(await hit('POST', '/api/actions/restore', 'tok', '{"files": []}'), 200,
      'POST /api/actions/restore is synchronous and answers 200 — the control for the refusals');
    assert.equal(await hit('GET', '/api/docs'), 200);
    assert.equal(await hit('GET', '/api/docs/page/glossary'), 200);
    assert.equal(await hit('GET', '/api/docs/page/cli'), 200,
      '404 means KIND_ROUTES has no row for the `cli` kind');
    assert.equal(await hit('GET', '/api/docs/page/about'), 200,
      'the `about` kind runs `git remote get-url` through originDisplay(), so this is also the '
      + 'probe that says the docs tree may reach the module the spawn allow-list declares');
    // `/api/restart`'s REFUSALS are reachable, and its success arm is not: this server is not
    // the daemon the record names (no test server ever is), so it must refuse rather than spawn
    // a `web restart` that would find no record and start a stray daemon on 4747.
    const restart = await fetch(`${base}/api/restart`, { method: 'POST', body: '{}',
      headers: { 'X-Geneseed-Token': 'tok', 'Content-Type': 'application/json' } });
    assert.equal(restart.status, 409);
    assert.deepEqual(await restart.json(),
      { error: 'foreground server: restart it from its terminal' });
    // A RUNNING JOB BLOCKS BOTH: it is not persisted, so stopping under it orphans the child
    // and loses its record. `_busy` is set by hand — starting a real job would spawn one.
    jm._busy = true;
    assert.equal(await hit('POST', '/api/shutdown', 'tok'), 409,
      '/api/shutdown accepted while a job runs');
    assert.equal(await hit('POST', '/api/restart', 'tok'), 409,
      '/api/restart accepted while a job runs');
    assert.equal(await hit('POST', '/api/rules/decide', 'tok'), 409,
      '/api/rules/decide accepted while a job runs');
    jm._busy = false;
    // LAST, always: this one stops the server, and every probe after it would fail with an
    // ECONNRESET that reads like a routing bug.
    assert.equal(await hit('POST', '/api/shutdown', 'tok'), 200, 'the shell\'s own POST answers');
  } finally {
    if (savedGitDir === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = savedGitDir;
    srv.closeAllConnections();
    srv.close();
  }
});

test('the 409 convention is per route', () => {
  // THE COLUMN NO BEHAVIOURAL TEST CAN GATE. `POST_ROUTES` is the DISPATCH, so this is not a
  // gate on a declaration — it is a gate on the table `doPost` looks up. See `EXPECT_409` for
  // why the reverse mutation is the invisible one.
  assert.deepEqual(sorted(Object.keys(POST_ROUTES_CONVENTION)), sorted([...POST_ROUTES.keys()]),
    'the convention column must name every table POST and no other');
  assert.deepEqual(sorted(Object.entries(POST_ROUTES_CONVENTION)
    .filter(([, on]) => on).map(([p]) => p)),
  sorted(EXPECT_409),
  'the 409 column has drifted from the declared conditionals — /api/activity and '
    + '/api/memory/delete answer 200 whatever `ok` says and the others do not, and no '
    + 'behavioural test can gate the difference');
});

test('the docs kinds are exactly the declared ones', () => {
  // The route surface, one level in: a SIXTH kind added to `KIND_ROUTES` cannot quietly
  // answer "page not found" — it has to be enumerated here.
  assert.deepEqual(sorted(KINDS), sorted(EXPECT_KINDS),
    'the docs kinds have drifted from the five declared');
});

test('the setup snapshot\'s missing interpreter field is gated where the snapshot is', () => {
  // RETIREMENT AND DELEGATION, MADE CHECKABLE. The server this one replaced reported the version
  // of the interpreter hosting it. There is no interpreter here, and putting this runtime's
  // version under a key named for that one would be a lie the About page prints — so the field
  // was first answered `null` and is now GONE, which is the only fully honest shape.
  //
  // The claim is owned by `tests/unit/web_api_jobs_actions.test.mjs`, inside the full snapshot test, which is
  // the stronger site because it runs against a real snapshot rather than against source text.
  // Re-asserting it here would be a second owner of one claim; pointing at it is only worth
  // anything if the pointer is CHECKED, which is all this row does.
  const owner = readFileSync(path.join(ROOT, 'tests', 'unit', 'web_api_jobs_actions.test.mjs'), 'utf8');
  assert.ok(owner.includes('assert.ok(!(\'python\' in s),'),
    'tests/unit/web_api_jobs_actions.test.mjs no longer asserts the setup snapshot has NO interpreter-version '
    + 'key — a field with nothing honest to put in it would now be free to grow back by silence');
});

test('a rebuild-all on a stale server says it restarts afterwards; on a current one it does not', async () => {
  // After a manual `git pull` the daemon serves old code; a Rebuild there must end in a restart
  // and a reload, as Update does, or the page keeps showing the old console. The JobManager is a
  // stub: a real one would start a real rebuild of the developer's installs.
  const started = [];
  const jm = { busy: false, recent: () => [], start: (action) => { started.push(action); return 'j1'; } };
  const st = webState('neutral');
  const srv = http.createServer(makeHandler(st, jm, 'tok', 'nowhere', {}));
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  const post = async () => (await fetch(`http://127.0.0.1:${srv.address().port}/api/actions/build-all`, {
    method: 'POST', body: '{}', headers: { 'X-Geneseed-Token': 'tok', 'Content-Type': 'application/json' },
  })).json();
  try {
    st.daemonStale = () => true;
    assert.deepEqual(await post(), { job_id: 'j1', restarts: true });
    st.daemonStale = () => false;
    assert.deepEqual(await post(), { job_id: 'j1' },
      'a current server must not ask the console to wait for a restart that never comes');
    assert.deepEqual(started, ['build-all', 'build-all']);
  } finally {
    srv.close();
  }
});

// A 500 IS A SERVER FAULT, AND ITS MESSAGE IS THE SERVER'S, NOT THE CLIENT'S. A TypeError from
// `path.join` carries whatever the route was holding, an absolute path included, so both 500 arms
// answer one fixed string and write the detail to stderr, which the daemon sends to
// `.geneseed-web.log`. `state: {}` makes `/api/rules` throw a genuine TypeError
// (`path.join(undefined, …)`): the POST throws inside `readBody`'s callback, so only the INNER arm
// in that callback can answer it; the GET throws in `doGet`, which rethrows anything but
// `NotFound`, so only the OUTER arm can. The log line names method and path, never the token.
test('a server fault answers a generic 500 and logs the detail, not the token', async (t) => {
  const secret = 'v7-secret-token-xyz';
  const holder = {};
  const srv = http.createServer(makeHandler({}, new JobManager(), secret, DIST, holder));
  holder.srv = srv;
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  const write = t.mock.method(process.stderr, 'write', () => true);
  try {
    const base = `http://127.0.0.1:${srv.address().port}`;
    const post = await fetch(`${base}/api/rules`, {
      method: 'POST',
      headers: { 'X-Geneseed-Token': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'add', fingerprint: '', title: 't', body: 'b' }),
    });
    const get = await fetch(`${base}/api/rules`);
    const generic = { error: 'internal error — the details are in the server log' };
    assert.equal(post.status, 500);
    assert.deepEqual(await post.json(), generic);
    assert.equal(get.status, 500);
    assert.deepEqual(await get.json(), generic);
    const logged = write.mock.calls.map((c) => String(c.arguments[0]));
    for (const method of ['POST', 'GET']) {
      const line = logged.find((s) => s.includes(`${method} /api/rules`));
      assert.ok(line, `no log line for ${method} /api/rules in ${JSON.stringify(logged)}`);
      assert.match(line, /TypeError/);
    }
    assert.ok(!logged.some((s) => s.includes(secret)), 'the token reached the log');
  } finally {
    write.mock.restore();
    srv.closeAllConnections();
    srv.close();
  }
});
