/**
 * The colour switch, measured on the BYTE STREAM of its two real callers.
 *
 * `colorEnabled()` (`js/ui/color.mjs`) has two callers: `geneseed status` and the setup
 * wizard's animation (`playLine`, `js/ui/anim.mjs`). A test of the helper alone would stay green
 * while a caller bypassed it, so every row here runs the caller itself, in a child, and counts
 * ESC bytes on its stdout. No pty: the child fakes `process.stdout.isTTY` before the import,
 * the one input a pipe cannot vary, and its stdout stays a pipe this test can read.
 *
 * THE ENVIRONMENT IS SET, NEVER INHERITED. `cellEnv` drops `NO_COLOR`, `TERM` and every
 * `GENESEED_*` knob, and `FORCE_COLOR` is dropped here, because a developer's own shell (or the
 * agent running the suite) may export any of them. Each row then states the variables it means.
 * HOME is a throwaway directory, so `status` reads no real install.
 *
 * BOTH DIRECTIONS. A switch stuck off passes every "no ESC" row and a switch stuck on passes
 * every "ESC" row, so each caller has rows of both kinds. The rows, and why each answer is right:
 *
 *   - a terminal, no variable set           → ESC: colour is the default on a terminal.
 *   - a terminal, NO_COLOR=1                → no ESC: the user's refusal.
 *   - a terminal, NO_COLOR=1, FORCE_COLOR=1 → no ESC: NO_COLOR wins over a tool's force.
 *   - a pipe, FORCE_COLOR=1                 → ESC for `status`, which the variable exists for;
 *                                             no ESC for the animation, whose cursor-up
 *                                             escapes would be garbage in a log.
 *   - a pipe, no variable set               → no ESC for both.
 *
 * `TERM` is `xterm-256color` on every row, so the `TERM=dumb` arm cannot answer any of them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { cellEnv, makeSandbox } from '../helpers/sandbox.mjs';
import { colorEnabled } from '../../js/ui/color.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STATUS_URL = pathToFileURL(path.join(ROOT, 'js', 'inspect', 'status.mjs')).href;
const ANIM_URL = pathToFileURL(path.join(ROOT, 'js', 'ui', 'anim.mjs')).href;

const CALLERS = {
  status: `const { cmdStatus } = await import(${JSON.stringify(STATUS_URL)});`
    + 'process.exitCode = cmdStatus({});',
  anim: `const { playLine } = await import(${JSON.stringify(ANIM_URL)});`
    + "await playLine('neutral', true);",
};

/** Run `caller` in a child with `vars` set and `tty` faked, and return its stdout as bytes. */
function run(caller, tty, vars) {
  return runScript((tty ? 'process.stdout.isTTY = true;' : '') + CALLERS[caller], vars, caller).stdout;
}

/** Run `script` as an ES module in a sandboxed child; return its stdout and stderr as bytes. */
function runScript(script, vars, label = 'the probe') {
  const sb = makeSandbox('gs-color-');
  const box = sb.path;
  try {
    const env = cellEnv(path.join(box, 'home'));
    for (const k of Object.keys(env)) {
      if (k.toUpperCase() === 'FORCE_COLOR') delete env[k];
    }
    Object.assign(env, { TERM: 'xterm-256color', COLUMNS: '80' }, vars);
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script],
      { cwd: box, env, windowsHide: true });
    assert.equal(r.status, 0, `${label} exited ${r.status}: ${String(r.stderr).slice(-800)}`);
    return r;
  } finally {
    sb.cleanup();
  }
}

const escCount = (buf) => buf.filter((b) => b === 0x1b).length;

// [caller, tty, vars, ESC expected]
const ROWS = [
  ['status', true, {}, true],
  ['status', true, { NO_COLOR: '1' }, false],
  ['status', true, { NO_COLOR: '1', FORCE_COLOR: '1' }, false],
  ['status', false, { FORCE_COLOR: '1' }, true],
  ['status', false, {}, false],
  ['anim', true, {}, true],
  ['anim', true, { NO_COLOR: '1' }, false],
  ['anim', true, { NO_COLOR: '1', FORCE_COLOR: '1' }, false],
  ['anim', false, { FORCE_COLOR: '1' }, false],
  ['anim', false, {}, false],
];

for (const [caller, tty, vars, esc] of ROWS) {
  const where = tty ? 'a terminal' : 'a pipe';
  const set = Object.entries(vars).map(([k, v]) => `${k}=${v}`).join(' ') || 'no variable';
  test(`${caller} on ${where} with ${set} writes ${esc ? 'ESC bytes' : 'no ESC byte'}`, () => {
    const out = run(caller, tty, vars);
    assert.ok(out.length > 0, `${caller} printed nothing, so the ESC count proves nothing`);
    const n = escCount(out);
    if (esc) assert.ok(n > 0, `${caller} wrote no ESC byte where colour is on`);
    else assert.equal(n, 0, `${caller} wrote ${n} ESC bytes where colour is off`);
  });
}

// The animation hides the cursor, so the last cursor escape it writes must SHOW it again: an
// animation that ended with the cursor hidden leaves the user's terminal without one.
test('the animation ends with the cursor shown', () => {
  const out = run('anim', true, {}).toString('latin1');
  const hide = out.lastIndexOf('\x1b[?25l');
  assert.ok(hide >= 0, 'the animation never hid the cursor');
  assert.ok(out.lastIndexOf('\x1b[?25h') > hide, 'the cursor is still hidden when the animation ends');
});

// THE HELPER'S OWN ORDER, as pure rows: `colorEnabled` takes the stream, the environment and
// the platform as arguments, so the arms no child row can vary are stated here. Each answer
// follows the order in `js/ui/color.mjs`'s docblock: NO_COLOR (non-empty) off, then
// FORCE_COLOR (not '', '0' or 'false') on, then no terminal off, then TERM=dumb off except on
// win32, then on.
const TTY = { isTTY: true };
const PIPE = {};
// [stream, env, platform, colour on]
const PURE_ROWS = [
  [TTY, {}, 'linux', true],
  [TTY, { TERM: 'dumb' }, 'linux', false],
  [TTY, { TERM: 'dumb' }, 'darwin', false],
  [TTY, { TERM: 'dumb' }, 'win32', true],
  [TTY, { TERM: 'dumb', FORCE_COLOR: '1' }, 'linux', true],
  [TTY, { NO_COLOR: '' }, 'linux', true],
  [TTY, { NO_COLOR: '1' }, 'win32', false],
  [TTY, { NO_COLOR: '1', FORCE_COLOR: '1' }, 'linux', false],
  [PIPE, {}, 'win32', false],
  [PIPE, { FORCE_COLOR: '1' }, 'linux', true],
  [PIPE, { FORCE_COLOR: '0' }, 'linux', false],
  [PIPE, { FORCE_COLOR: 'false' }, 'linux', false],
  [PIPE, { FORCE_COLOR: 'FALSE' }, 'linux', false],
  [PIPE, { FORCE_COLOR: '' }, 'linux', false],
];

for (const [stream, env, platform, on] of PURE_ROWS) {
  const set = Object.entries(env).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ') || 'no variable';
  test(`colorEnabled: ${stream.isTTY ? 'terminal' : 'pipe'}, ${platform}, ${set} is ${on ? 'on' : 'off'}`, () => {
    assert.equal(colorEnabled(stream, env, platform), on);
  });
}

// CTRL+C DURING THE ANIMATION. `playLine` adds a SIGINT listener for the animation only, and
// re-raises a SIGINT it saw once the listener is gone and the cursor is back. The child stubs
// `process.kill` (a real re-raise would end the child before it could report) and writes a
// `<KILL:...>` marker to stdout from the stub, so the order of the cursor escape and the
// re-raise can be read from one byte stream. `process.emit('SIGINT')` runs the listeners as a
// real Ctrl+C does. The report goes to stderr, apart from the animation's output.
function interruptProbe(emitAfterMs) {
  const emit = emitAfterMs === null ? '' : `setTimeout(() => process.emit('SIGINT'), ${emitAfterMs});`;
  const r = runScript(
    "import { writeSync } from 'node:fs';"
    + 'process.stdout.isTTY = true;'
    + 'const kills = [];'
    + 'process.kill = (pid, sig) => { kills.push([pid === process.pid, sig]); writeSync(1, `<KILL:${sig}>`); return true; };'
    + "const before = process.listenerCount('SIGINT');"
    + `const { playLine } = await import(${JSON.stringify(ANIM_URL)});`
    + emit
    + "await playLine('neutral', true);"
    + "process.stderr.write(JSON.stringify({ before, after: process.listenerCount('SIGINT'), kills }));",
    {}, 'the interrupt probe');
  return { out: r.stdout.toString('latin1'), report: JSON.parse(String(r.stderr)) };
}

test('the animation leaves the SIGINT listeners as it found them', () => {
  const { report } = interruptProbe(null);
  assert.equal(report.after, report.before, 'playLine left its SIGINT listener behind');
  // The control for the row below: no SIGINT, so nothing is re-raised.
  assert.deepEqual(report.kills, [], 'playLine re-raised a SIGINT nobody sent');
});

test('a SIGINT during the animation is re-raised once, after the cursor is shown', () => {
  const { out, report } = interruptProbe(100);
  assert.deepEqual(report.kills, [[true, 'SIGINT']],
    'a Ctrl+C during the animation was not re-raised to this process exactly once');
  assert.equal(report.after, report.before, 'the listener was still there after the interrupt');
  const kill = out.indexOf('<KILL:SIGINT>');
  assert.ok(out.lastIndexOf('[?25h') >= 0 && out.lastIndexOf('[?25h') < kill,
    'the SIGINT was re-raised before the cursor was shown again');
});
