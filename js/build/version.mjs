/**
 * What version an install carries, and whether the one about to be written is newer.
 *
 * `sourceFingerprint` answers "did the sources change?" without reading a version at all;
 * the rest read, compare and write the release marker, and refuse a downgrade. Split out of
 * `emit.mjs` because none of it is about emitting — `update` and the doctor ask the same
 * questions of an install nobody is emitting into.
 */
import path from 'node:path';
import { HOSTS, VERSION_MARKER } from '../hosts/hosts.mjs';
import { readText, writeText } from '../lib/fs.mjs';
import { claimLeaf } from '../hosts/owned.mjs';
import { parseJson } from '../lib/json.mjs';
import { isDir } from '../lib/fs.mjs';
import { relPosix } from '../lib/text.mjs';
import { rglobFiles } from './emit-common.mjs';
import { sourceGeneration } from './render.mjs';
import { CONFIG, ROOT } from './source.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// ---------------------------------------------------------------------------
// Version identity
// ---------------------------------------------------------------------------

/**
 * `_build_render.source_fingerprint`.
 *
 * Sorted by the ROOT-relative POSIX path as a plain string — NOT `comparePaths`. Python
 * sorts by an explicit `key=` here rather than by `Path` objects, so this one sort is
 * case-SENSITIVE on every platform while `sorted(SRC.rglob("*"))` in `render_all` is not.
 * Two sorts of the same files, two different orders, and only one of them is observable
 * in the output; reproducing the wrong one changes the fingerprint of every install.
 */
export function sourceFingerprint(cfg) {
  // Once per source generation — every emit (84 of them in `doctor --all`) hashed the whole tree
  // again, and the web daemon is long-lived, so the key has to see an edit: render.mjs says how.
  const generation = sourceGeneration(cfg);
  generation.fingerprint ??= hashSource(cfg);
  return generation.fingerprint;
}

function hashSource(cfg) {
  const h = createHash('sha256');
  const files = [];
  for (const r of [cfg.src, cfg.themes, cfg.pluginSrc, cfg.workflowSrc]) {
    if (isDir(r)) files.push(...rglobFiles(r));
  }
  const keyed = files.map((p) => [relPosix(cfg.root, p), p]);
  keyed.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (const [rel, p] of keyed) {
    // A file deleted since the walk listed it is not in the tree any more (as in `sourceStamp`).
    let bytes;
    try { bytes = readFileSync(p); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    h.update(Buffer.from(`${rel}\0`, 'utf8'));
    h.update(bytes);
    h.update(Buffer.from([0]));
  }
  return h.digest('hex').slice(0, 12);
}

/**
 * `_build_render.read_version` — the FINGERPRINT token, which is a different name and a
 * different value from `read_release_version` right below it. `harness version` and the
 * status panel both compare this one against `sourceFingerprint`.
 *
 * `txt.split()[0] if txt else None`: a marker that is empty or whitespace-only reads as no
 * version at all, so the caller's candidate walk carries on past it rather than stopping.
 */
export function readVersion(dir) {
  let txt;
  try {
    txt = readText(path.join(dir, VERSION_MARKER)).trim();
  } catch {
    return null;
  }
  // `str.split()` with no argument splits on runs of whitespace AND drops the leading
  // empties; `String.split(/\s+/)` does not, so an indented marker would yield ''.
  const first = txt.split(/\s+/).filter(Boolean)[0];
  return first === undefined ? null : first;
}

/** `_build_render.read_release_version`. */
function readReleaseVersion(out) {
  let txt;
  try {
    txt = readText(path.join(out, VERSION_MARKER)).trim();
  } catch {
    // Python catches OSError only. A marker that is not valid UTF-8 raises there and
    // degrades to U+FFFD here (Node's decoder substitutes rather than reporting) — the
    // same asymmetry already recorded for `agent-overrides.json`, and on no covered path.
    return null;
  }
  const m = /\[release ([^\]]+)\]/.exec(txt);
  return m ? m[1] : null;
}

/** `_build_core._parse_version_tuple`. */
function parseVersionTuple(v) {
  const parts = v.trim().split('.');
  if (!parts.length) return null;
  const out = [];
  for (const p of parts) {
    // `str.isdigit()`, not `Number.isInteger(+p)`: '' and '1e2' and ' 1' are all
    // non-digit to Python, and `+p` accepts every one of them.
    if (!/^[0-9]+$/.test(p)) return null;
    out.push(Number(p));
  }
  return out;
}

/**
 * `_build_core.version_is_newer` — null when either side fails to parse.
 *
 * EXPORTED FOR ITS GATE too, and the argument belongs here rather than in the test. The
 * downgrade guard (`downgradeOf`, below) either refuses or says nothing — so through the emit
 * face `false` and `null` are the SAME observation, and most of the claims this function makes
 * are invisible. That numeric
 * comparison beats lexical (`1.10.0` > `1.9.0`), that a short tuple is zero-padded on the
 * right (`1.2` == `1.2.0`), and that an unparseable side answers `null` rather than `false`
 * are each a decision with a wrong answer that no cell and no emit can distinguish.
 * See `tests/unit/lifecycle.test.mjs`.
 */
export function versionIsNewer(a, b) {
  const ta = parseVersionTuple(a);
  const tb = parseVersionTuple(b);
  if (ta === null || tb === null) return null;
  const width = Math.max(ta.length, tb.length);
  for (let i = 0; i < width; i++) {
    const x = ta[i] ?? 0;
    const y = tb[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

/**
 * `_build_core.source_release_version` — the release this checkout would install. It reads
 * `cfg.config`, so it takes `cfg`. It lived in `js/hosts/opencode.mjs` for no better reason
 * than that the first caller was there; every reader since asks a version question, so it
 * lives with them. `js/hosts/opencode.mjs` re-exports it for its older importers.
 */
export function sourceReleaseVersion(cfg) {
  try {
    const data = parseJson(readText(cfg.config));
    const v = data && typeof data === 'object' && !Array.isArray(data) ? data.version : null;
    if (typeof v === 'string' && v) return v;
  } catch {
    // OSError / JSONDecodeError — degrade to "not newer" rather than raising.
  }
  return '0.0.0';
}

/**
 * The folder an install's version marker sits in, as the emits write it: the config dir for a
 * global, the host's layer folder for a Claude-dialect project, the root for an OpenCode project
 * and a plain bundle (`host` null).
 *
 * NOT `builtByRelease` (js/maintain/kit-migration.mjs), which takes the first marker of the two
 * places: in a repo holding both an OpenCode and a Claude install that is OpenCode's, and a newer
 * Claude install beside an older OpenCode one would read as older.
 */
function versionDirOf({ host, scope, root }) {
  const layer = scope === 'project' && host && host !== 'opencode'
    ? HOSTS.find((h) => h.host === host)?.projectMarker : null;
  return layer ? path.join(root, layer) : root;
}

/**
 * `{ from, to }` when this copy of Geneseed is OLDER than the release that built `install`
 * (`{ host, scope, root }`), else null. A marker with no release, or one that does not parse, is
 * not known to be newer and never stops a build.
 */
export function downgradeOf(install) {
  const from = readReleaseVersion(versionDirOf(install));
  if (from === null) return null;
  const to = sourceReleaseVersion({ config: CONFIG });
  return versionIsNewer(from, to) ? { from, to } : null;
}

/**
 * The downgrade guard's refusal, or null when this copy may build over `install`.
 *
 * WHY A REFUSAL. An npm copy and a clone are separate copies, and whichever one `geneseed` finds
 * on PATH is the one that runs. In 2026-12 an npm copy at 6.11.0 ran `rebuild-all` over four
 * 7.0.0 hosts: it rendered the old release, dropped the kits it had never heard of, and its only
 * trace was a WARN in the middle of a successful run. An older copy cannot keep what it does not
 * know, so nothing short of not writing is safe. It compares releases, not fingerprints: two
 * copies of one release with different sources are not ordered, and both may build.
 *
 * `--allow-downgrade` is the one consent. `--reset` and `--force` are not: the console and the
 * wizard pass `--reset` on every build. A copy released before this guard does not have it.
 */
export function downgradeRefusal(install) {
  const d = downgradeOf(install);
  if (d === null) return null;
  const what = install.host ? `${install.host} ${install.scope} install` : 'bundle';
  return `refused: this copy of Geneseed is ${d.to} (${ROOT}), and the ${what} at ${install.root} `
    + `was built by the newer ${d.from}. Nothing was written to it.\n`
    + '  Update this copy first (npm install -g geneseed@latest, or git pull in a clone), or run the newer copy.\n'
    + '  To downgrade on purpose, add --allow-downgrade to geneseed build or geneseed rebuild-all.';
}

/**
 * `_build_render.write_version`. Returns the fingerprint on a successful write, or `null` when
 * `claimLeaf` refuses `out`'s marker (a symlinked or hard-linked `VERSION_MARKER`) — every
 * caller pushes `VERSION_MARKER` into `owned` only when this is not `null`, the same
 * "skip the write, keep it out of owned" shape `claimer` uses.
 */
export function writeVersion(cfg, out) {
  const dest = path.join(out, VERSION_MARKER);
  if (!claimLeaf(out, dest, VERSION_MARKER)) return null;
  const fp = sourceFingerprint(cfg);
  const release = sourceReleaseVersion(cfg);
  // `datetime.date.today().isoformat()` — the LOCAL date. `toISOString()` is UTC and
  // would stamp tomorrow's date for anyone east of Greenwich after their evening.
  //
  // No gate can catch this one, and it is recorded rather than left to be discovered:
  // both runtimes read their own clock at almost the same instant, so a UTC-vs-local
  // mutation produces identical bytes except during the hour the two dates disagree.
  // Mutating it away stays green here for a reason no cell can remove — freezing the
  // clock across a process boundary is not something the harness can do — which is
  // exactly why the choice is spelled out instead of relying on the comparison.
  const today = new Date().toLocaleDateString('sv-SE');
  writeText(dest, `${fp} (built ${today}) [release ${release}]\n`);
  return fp;
}

