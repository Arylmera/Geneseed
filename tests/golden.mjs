// THE EMIT MATRIX — every configuration this generator can be asked for, exercised.
//
// WHAT THE THREE MODES PROVE, and they are self-comparisons: nothing here is measured against a
// stored answer.
//
//   * default — every cell RUNS. 91 configurations render without crashing, which is the
//     cheapest thing worth knowing after any change to the emit path and the only thing a
//     matrix this wide can say quickly.
//   * `--idempotent` — emit twice into the same tree and require the second to change nothing.
//     A generator that grows a file by two bytes on every rebuild is invisible to a single emit.
//   * `--deletion` — emit configuration A, then B, and require the result to equal a fresh B.
//     This is the prune phase: what A left behind must be gone, not merely overwritten.
//   * `--cli` — the CLI/hook matrix (`helpers/matrix/cli.<platform>.json`): each cell runs in its
//     own sandbox and must meet the expectations WRITTEN IN THE CELL (`expect`, `expect_absent`,
//     `expect_re`, `expect_silent`, `expect_files`, `expect_absent_files`). Only that absolute
//     tier: the byte recordings it once also compared against came from the deleted Python
//     reference and were retired with their replayer (28415c8) — the written expectations were
//     kept, and until this mode nothing ran them.
//
// THE THEME AXIS IS NOT CROSSED WITH THE EMIT AXIS. A theme is voice text and nothing else
// (`themes/README.md`): it never moves a path or changes a write, so `pirate × bob-global` runs
// the very code `neutral × bob-global` runs. `neutral` and `mean` cross every emit and footprint
// — `mean` because it carries the most apostrophes of any theme (40), the character a YAML
// frontmatter or a JSON string is likeliest to mishandle — and every other theme renders once
// per footprint through the plain bundle (`files`). The matrix was 331 cells until 2026-12;
// the 240 it lost repeated a path another cell already ran. `doctor --all` and the unit sweep
// in `generate.test.mjs` still render every theme in full.
//
// A SEPARATE SCRIPT RATHER THAN A `*.test.mjs`, because 91 cells is minutes of wall clock and
// `node --test "tests/**/*.test.mjs"` runs on every push on two operating systems. The pure
// halves — the normaliser, the flag parsing — are gated in `tests/unit/`, where they cost
// nothing.
//
// USAGE:
//   node tests/golden.mjs
//   node tests/golden.mjs --idempotent
//   node tests/golden.mjs --deletion
//   ... --gen "node bin/build-driver.mjs" --only neutral/claude --jobs 8 --limit 5
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { fileURLToPath } from 'node:url';

import { machineDir } from '../js/lib/machine-dir.mjs';
import { ROOT, VERBATIM_CELLS, cellId, runCell } from './helpers/golden.mjs';
import { checkExpectations, runCell as runCliCell } from './helpers/cli_golden.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MATRIX = path.join(HERE, 'helpers', 'matrix');

const HERE_PLATFORM = process.platform === 'win32' ? 'win32' : 'posix';

function loadCliMatrix() {
  const f = path.join(MATRIX, `cli.${HERE_PLATFORM}.json`);
  if (!fs.existsSync(f)) {
    throw new Error(`no CLI matrix at ${f} — it is frozen data; restore it from version control`);
  }
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

/**
 * An interpreter plus an ABSOLUTE script path: every step runs with `cwd` inside the sandbox,
 * where a relative `bin/…` names nothing, and several cells replace `PATH`, where a bare `node`
 * cannot be found. `process.execPath` is outside ROOT, so a checkout cell's `repoint` still
 * re-aims only the script at its copy.
 */
const CLI_BINS = {
  cli: [process.execPath, path.join(ROOT, 'bin', 'geneseed-cli.mjs')],
  hook: [process.execPath, path.join(ROOT, 'bin', 'geneseed-hook.mjs')],
};

function cliCheck(cell) {
  const snap = runCliCell(CLI_BINS[cell.bin || 'hook'], cell);
  if (typeof snap === 'string') return [`    RAN BADLY: ${snap}`];
  return checkExpectations(cell, snap, 'the CLI').map((p) => `    ${p}`);
}

function loadMatrix() {
  // The two halves were MEASURED to be byte-identical, by a gate that ran while both
  // implementations were still alive to be compared. This host's own is read first so that a
  // future divergence shows up as a real difference in this run rather than as a silent
  // preference.
  for (const plat of [process.platform === 'win32' ? 'win32' : 'posix', 'win32', 'posix']) {
    const f = path.join(MATRIX, `emit.${plat}.json`);
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  }
  // NOT "regenerate it": the exporter that produced these files was part of the reference and
  // is gone, so the committed matrices are the only copy there will ever be. If one is missing
  // it was deleted, not un-built — restore it from version control.
  throw new Error(`no exported emit matrix under ${MATRIX} — the committed matrices are `
    + 'frozen and have no producer left; restore them from version control');
}

function parseArgs(argv) {
  const a = { jobs: Math.min(8, os.cpus().length), limit: 0, gen: 'node bin/build-driver.mjs' };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (k === '--gen') a.gen = argv[++i];
    else if (k === '--only') a.only = argv[++i];
    else if (k === '--emits') a.emits = argv[++i];
    else if (k === '--jobs') a.jobs = Number(argv[++i]);
    else if (k === '--limit') a.limit = Number(argv[++i]);
    else if (k === '--quick') a.quick = true;
    else if (k === '--idempotent') a.idempotent = true;
    else if (k === '--deletion') a.deletion = true;
    else if (k === '--cli') a.cli = true;
    else if (k === '--shard') a.shard = argv[++i];
    else throw new Error(`unknown flag ${k}`);
  }
  if (!(a.jobs > 0)) throw new Error('--jobs must be positive');
  if ([a.idempotent, a.deletion, a.cli].filter(Boolean).length > 1) {
    throw new Error('--idempotent, --deletion and --cli are exclusive');
  }
  return a;
}

function selectCells(doc, a) {
  let cells = a.deletion ? doc.deletion_cells : doc.cells;
  if (a.cli) {
    // `--only` is an id prefix here (`git-gate/`); the emit filters below do not apply.
    if (a.only) cells = cells.filter((c) => c.id.startsWith(a.only));
    if (a.shard) {
      const [i, n] = a.shard.split('/').map(Number);
      cells = cells.filter((_, idx) => idx % n === i);
    }
    return a.limit ? cells.slice(0, a.limit) : cells;
  }
  if (a.quick) cells = cells.filter((c) => c.theme === 'neutral');
  if (a.emits) {
    const want = new Set(a.emits.split(','));
    cells = cells.filter((c) => want.has(c.emit));
  }
  if (a.only) cells = cells.filter((c) => cellId(c).startsWith(a.only));
  if (a.shard) {
    const [i, n] = a.shard.split('/').map(Number);
    cells = cells.filter((_, idx) => idx % n === i);
  }
  if (a.limit) cells = cells.slice(0, a.limit);
  return cells;
}

/**
 * `--jobs N` FANS OUT over the existing `--shard i/n` selection: N children of this same script,
 * one shard each, `--jobs 1` so none fans out again. The flag was parsed and validated for months
 * and then ignored — every run was serial (~74 s for 261 cells). Cells share nothing (each emits
 * into its own sandbox), so the shards are independent; the run fails if any child does.
 * `--limit` and an explicit `--shard` keep the serial path: both already name the exact slice.
 */
function fanOut(argv, jobs) {
  const self = fileURLToPath(import.meta.url);
  const children = Array.from({ length: jobs }, (_, i) => new Promise((resolve) => {
    const child = spawn(process.execPath, [self, ...argv, '--jobs', '1', '--shard', `${i}/${jobs}`],
      { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
    child.on('close', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  }));
  return Promise.all(children).then((codes) => {
    const bad = codes.filter((c) => c !== 0).length;
    console.log(bad ? `[golden] ${bad} of ${jobs} shards FAILED` : `[golden] ${jobs} shards ... ok`);
    return bad ? 1 : 0;
  });
}

/**
 * THE MACHINE-DIR FENCE. Every mode runs its children under `homeOverrides` (`cellEnv`), which
 * moves `XDG_CONFIG_HOME` into the cell's sandbox; this is the check that says so from the
 * outside. A listing with size and mtime of the REAL `machineDir()`, taken in THIS process (the
 * parent's environment, not a shard's sandboxed one) before and after the run. A cell that wrote
 * to the developer's own config directory changes the listing and fails the run. An absent
 * directory is an empty listing, so a run that CREATES it fails too. Directories are listed
 * too, as `dir`, so an empty one made or removed is seen.
 */
function machineSnapshot(dir = machineDir()) {
  const out = new Map();
  const walk = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { out.set(p, 'dir'); walk(p); continue; }
      try {
        const st = fs.statSync(p);
        out.set(p, `${st.size}:${st.mtimeMs}`);
      } catch { out.set(p, 'unreadable'); }
    }
  };
  walk(dir);
  return out;
}

function machineDrift(before, after) {
  const names = new Set([...before.keys(), ...after.keys()]);
  return [...names].sort().filter((k) => before.get(k) !== after.get(k))
    .map((k) => `  ${k}: ${before.get(k) ?? 'absent'} -> ${after.get(k) ?? 'absent'}`);
}

async function guarded(argv) {
  const before = machineSnapshot();
  const code = await main(argv);
  const drift = machineDrift(before, machineSnapshot());
  if (drift.length) {
    const head = `the run changed the REAL machine dir ${machineDir()} — a cell escaped its sandbox, or another process (the web daemon, an install writing installs.json) wrote there while the run was going:`;
    console.error(['', `[golden] ${head}`, ...drift].join('\n'));
    return 1;
  }
  return code;
}

function main(argv) {
  const a = parseArgs(argv);
  const gen = a.gen.split(' ').filter(Boolean);
  const doc = a.cli ? loadCliMatrix() : loadMatrix();
  const cells = selectCells(doc, a);
  if (cells.length === 0) throw new Error('the selection is empty — nothing would be checked');
  if (a.jobs > 1 && !a.shard && !a.limit && cells.length > a.jobs) {
    const rest = argv.filter((t, i) => t !== '--jobs' && argv[i - 1] !== '--jobs');
    return fanOut(rest, a.jobs);
  }

  const mode = a.cli ? 'cli expectations'
    : a.idempotent ? 'idempotent' : (a.deletion ? 'deletion' : 'run only');
  console.log(`[golden] ${cells.length} cells, ${mode}, gen=${a.gen}`);

  const failures = [];
  let done = 0;
  for (const cell of cells) {
    const cid = a.cli ? cell.id : cellId(cell);
    const problems = a.cli ? cliCheck(cell)
      : a.idempotent ? idempotent(gen, cell)
        : (a.deletion ? deletion(gen, cell) : justRun(gen, cell));
    if (problems.length) failures.push(`  ${cid}\n${problems.join('\n')}`);
    done += 1;
    if (done % 25 === 0) console.log(`[golden] ${done}/${cells.length}`);
  }

  if (failures.length) {
    console.error(`\n[golden] ${failures.length} FAILED of ${cells.length}\n`);
    console.error(failures.join('\n\n'));
    return 1;
  }
  console.log(`[golden] ${cells.length} cells ... ok`);
  return 0;
}

// THE STREAMS ARE ONLY COMPARABLE WHEN BOTH SIDES RAN THE SAME NUMBER OF TIMES. Emit two
// legitimately says different things from emit one — it warns about files it now finds already
// there — so both flags below drop them rather than reporting a difference that is the POINT of
// the flag. Missing this was the first draft's whole `--deletion` failure list.
function dropStreams(...snaps) {
  for (const s of snaps) { s.delete('<stdout>'); s.delete('<stderr>'); }
}

// Re-emit the SAME configuration into the same tree. Every byte must be identical: this is the
// path real users are on from their second build onwards.
function idempotent(gen, cell) {
  const once = runCell(gen, cell, { repeat: 1 });
  if (typeof once === 'string') return [`    RAN BADLY: ${once}`];
  const twice = runCell(gen, cell, { repeat: 2 });
  if (typeof twice === 'string') return [`    RAN BADLY (repeat): ${twice}`];
  dropStreams(once, twice);
  return diffMaps(once, twice, 'first emit', 're-emit');
}

// Emit configuration A, then B onto A's tree, and require the result to equal a FRESH emit of
// B. A working prune makes those byte-identical; a deleted prune leaves A's extra files behind,
// and a prune widened past `old_owned - owned` deletes files B owns and still wants.
function deletion(gen, cell) {
  const overlaid = runCell(gen, cell);
  if (typeof overlaid === 'string') return [`    RAN BADLY: ${overlaid}`];
  const { before, ...fresh } = cell;
  const clean = runCell(gen, fresh);
  if (typeof clean === 'string') return [`    RAN BADLY (fresh): ${clean}`];
  dropStreams(clean, overlaid);

  // THE SOVEREIGN WRITE-ONCE SEEDS. A deletion cell switches the theme under a tree that
  // already has one, and the agent's own spaces are seeded ONCE and never re-rendered by
  // design — so they keep the pre-switch vocabulary while a fresh emit renders the new one.
  // That is the contract, not a prune failure.
  //
  // AND A CELL WHOSE CARVE-OUT CATCHES NOTHING FAILS. A normaliser that has stopped excusing
  // anything is hiding whatever it would excuse next, and this is the direction a carve-out
  // written as a plain filter never checks.
  const problems = diffMaps(clean, overlaid, 'fresh emit', 'after the prune');
  const sov = cell.sovereign || [];
  const excused = problems.filter((p) => sov.some((s) => p.includes(s)));
  if (sov.length && excused.length === 0) {
    return [`    the sovereign carve-out ${JSON.stringify(sov)} excuses nothing here — no file `
      + 'kept its pre-switch text, so the carve-out is hiding whatever it would excuse next '
      + 'and must be removed'];
  }
  return problems.filter((p) => !excused.includes(p));
}

function justRun(gen, cell) {
  const snap = runCell(gen, cell);
  return typeof snap === 'string' ? [`    RAN BADLY: ${snap}`] : [];
}

function diffMaps(a, b, aName, bName) {
  const out = [];
  for (const k of [...a.keys()].sort()) {
    if (!b.has(k)) out.push(`    MISSING ${k} (in ${aName}, not in ${bName})`);
  }
  for (const k of [...b.keys()].sort()) {
    if (!a.has(k)) out.push(`    EXTRA   ${k} (in ${bName}, not in ${aName})`);
  }
  for (const k of [...a.keys()].sort()) {
    if (!b.has(k) || a.get(k).equals(b.get(k))) continue;
    out.push(`    CHANGED ${k} (${a.get(k).length} -> ${b.get(k).length} bytes)`);
  }
  return out;
}

// Kept exported so `tests/unit/golden_flags.test.mjs` can drive the argument layer without
// spawning 259 emits — the same split the reference's own flag-wiring tests relied on.
export { parseArgs, selectCells, loadMatrix, loadCliMatrix, VERBATIM_CELLS, machineSnapshot, machineDrift };

if (import.meta.url === `file://${process.argv[1].split(path.sep).join('/')}`
  || process.argv[1] === fileURLToPath(import.meta.url)) {
  Promise.resolve()
    .then(() => guarded(process.argv.slice(2)))
    .then((code) => process.exit(code))
    .catch((e) => {
      console.error(`[golden] ${e.message}`);
      process.exit(2);
    });
}
