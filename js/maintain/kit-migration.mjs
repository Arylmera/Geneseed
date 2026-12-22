/**
 * The one-time move of an install built before the `superpowers` kit existed.
 *
 * Before the kit, the five vendored superpowers Rites shipped in every install. An install's
 * `Active kits:` line has never named the kit, so its next rebuild would drop all five. This reads
 * the release the install was BUILT by (the `[release X.Y.Z]` in `.geneseed-version`, which every
 * emit writes) and, for one built before `SUPERPOWERS_KIT_SINCE`, turns the kit on, unless the
 * official plugin is seen (then the plugin already provides them, and two providers duplicate
 * each other). One notice line per install says which, and why.
 *
 * `aware` (`kitAwareOfDir`): true: the carrier already shows a build that knows the kit, so the release
 * number is not asked. That covers builds made after the kit but before the release that names it.
 *
 * A marker that is missing or reads as no release (a bundle, a hand-copied tree) is treated as
 * built before: every such install did carry the five Rites. An install built at or after the
 * release keeps what its `Active kits:` line says, so a kit turned off on purpose stays off.
 *
 * Runs inside `installProfile` (`js/build/profile.mjs`), the one read-back `rebuild-all`, `update`
 * and `migrate` share, so `status` shows what a rebuild would do.
 */
import path from 'node:path';
import { isFile, readText } from '../lib/fs.mjs';
import { listDir } from '../hosts/hooks-prims.mjs';
import { versionIsNewer } from '../build/version.mjs';
import { HOSTS, VERSION_MARKER, isGlobalInstall } from '../hosts/hosts.mjs';
import { claudeCfg, claudeReadManifest, kitAwareOfDir, kitsOfDir } from '../hosts/installs.mjs';
import { kitMembers, loadKits } from '../build/source.mjs';
import { describeDetection, detectSuperpowers } from './plugin-detect.mjs';

/** The first release where the five Rites are a kit. A build older than this carried them as core. */
export const SUPERPOWERS_KIT_SINCE = '6.0.0';

/**
 * The release an install was built by, or null (no marker, or one with no `[release …]`). The marker
 * sits in `root` for a global install and an OpenCode project bundle, and in the host's layer folder
 * (`<root>/.claude` and kin) for the Claude dialects' project installs.
 */
export function builtByRelease(root, host = null, scope = 'global') {
  const marker = scope === 'global' ? null : HOSTS.find((h) => h.host === host)?.projectMarker;
  // OpenCode's project bundle keeps the marker at the root; the Claude dialects keep it in their layer folder.
  for (const dir of marker ? [root, path.join(root, marker)] : [root]) {
    try {
      const m = /\[release ([^\]]+)\]/.exec(readText(path.join(dir, VERSION_MARKER)));
      if (m) return m[1];
    } catch { /* not here */ }
  }
  return null;
}

/**
 * `kits`, plus `superpowers` when this install predates the kit and the plugin is not seen.
 * @param {{ host: string, scope: string, root: string, kits: string[], notify?: ((line: string) => void) | null,
 *   aware?: boolean | null, knownKits?: string[], detectRoots?: Parameters<typeof detectSuperpowers>[1] }} a
 */
export function migrateSuperpowersKit({ host, scope, root, kits, notify = null, knownKits = [], detectRoots = {}, aware = false }) {
  if (kits.includes('superpowers') || !knownKits.includes('superpowers') || aware !== false) return kits;
  const built = builtByRelease(root, host, scope);
  // `versionIsNewer(a, b)` is a > b; null (unparseable) reads as old, never as current.
  const old = built === null || versionIsNewer(SUPERPOWERS_KIT_SINCE, built) === true;
  if (!old) return kits;
  const d = detectSuperpowers(host, { projectDir: scope === 'project' ? root : null, ...detectRoots });
  const was = built === null ? 'an install with no release marker' : `built by ${built}`;
  if (d.seen) {
    notify?.(`superpowers kit: off — ${was}, before the kit existed; the official plugin is ${describeDetection(d)}`);
    return kits;
  }
  notify?.(`superpowers kit: on — ${was}, before the kit existed, so it keeps its five Rites; the official plugin is ${describeDetection(d)}`);
  return [...kits, 'superpowers'].sort();
}

/**
 * The kits whose members shipped in every install before the kit existed, and what an install that
 * still owns one gets when its `Active kits:` line does not name the kit. `on`: the kit turns on, as
 * the members were core and the install never chose to drop them. `notice`: the kit stays off and
 * one line names it, because turning it on would add members the install never had (a kit that
 * already had skills and agents of its own when a core skill moved into it).
 * `moved` lists the skills that were core before; absent, every member counts (skill, agent, workflow).
 * `keeps` closes the `on` notice line.
 * @type {Array<{ kit: string, action: 'on' | 'notice', moved?: string[], keeps?: string }>}
 */
export const MOVED_INTO_KITS = [
  { kit: 'council', action: 'on', keeps: 'the council' },
  { kit: 'react', action: 'notice', moved: ['react-view-transitions'] },
  { kit: 'bruno', action: 'on', keeps: 'bruno' },
  { kit: 'factories', action: 'on', keeps: 'its loops and factories' },
  { kit: 'forge-mcp', action: 'on', keeps: 'forge-mcp' },
  { kit: 'visuals', action: 'on', keeps: 'deck and diagram-design' },
  { kit: 'wiki', action: 'on', keeps: 'daydream' },
];

/** The skill and agent specs of a plain bundle, spelled as a manifest's `owned` spells them. */
const bundleSpecs = (root) => ['skills', 'agents'].flatMap((d) => listDir(path.join(root, d))
  .filter((n) => n.endsWith('.md') && isFile(path.join(root, d, n))).map((n) => `${d}/${n}`));

/**
 * `kits`, plus each kit of `MOVED_INTO_KITS` with `action: 'on'` whose member this install still owns.
 * Before such a kit, its members shipped in every install, so an install whose `Active kits:` line
 * does not name the kit would lose them on its next rebuild. A `notice` row adds nothing and says
 * which kit to turn on.
 *
 * Read off what the install OWNS (its manifest's `owned`), never off a release number: a build made
 * after the kit but before the release that names it still stamps the older release, and a version
 * gate would turn the kit back on at every rebuild after the user turned it off. A build after the
 * kit settles it either way: with the kit on it names it, with the kit off it prunes the members, so
 * the next read owns none. Any member counts (the skill, a seat, the OpenCode workflow), so an
 * install that excluded the council skill alone still keeps its seats.
 *
 * A PLAIN BUNDLE (no `host`) writes no manifest, so the spec files it holds stand for `owned`: a
 * build with the kit off prunes them there as well.
 * @param {{ host: string, scope: string, root: string, kits: string[], notify?: ((line: string) => void) | null, knownKits?: string[],
 *   table?: typeof MOVED_INTO_KITS }} a
 */
export function migrateCouncilKit({ host, scope, root, kits, notify = null, knownKits = [], table = MOVED_INTO_KITS }) {
  const rows = table.filter((r) => !kits.includes(r.kit) && knownKits.includes(r.kit));
  if (!rows.length) return kits;
  const owned = host ? claudeReadManifest(claudeCfg(root, scope, host)).owned : bundleSpecs(root);
  if (!Array.isArray(owned)) return kits;
  const all = loadKits();
  let out = kits;
  for (const row of rows) {
    const kit = all.get(row.kit);
    if (!kit) continue;
    const m = row.moved
      ? { skills: new Set(row.moved), agents: new Set(), workflows: new Set() }
      : kitMembers(new Map([[row.kit, kit]]));
    const hit = owned.find((r) => {
      if (typeof r !== 'string') return false;
      const sp = r.split('/');
      const name = (sp[1] ?? '').replace(/\.(md|js)$/, '');
      return (sp[0] === 'agents' && m.agents.has(name)) || (sp[0] === 'workflows' && m.workflows.has(name))
        || (sp[0] === 'skills' && m.skills.has(name));
    });
    if (!hit) continue;
    if (row.action === 'notice') {
      notify?.(`${row.kit} kit: off — this install holds ${hit} from before it moved into the kit; `
        + `a rebuild removes it — pass --kits ${row.kit} to keep it`);
      continue;
    }
    notify?.(`${row.kit} kit: on — this install still holds ${hit} from before the kit existed, so it keeps ${row.keeps}`);
    out = [...out, row.kit].sort();
  }
  return out;
}

/**
 * The WARN `doctor` and `status` give one install about its workflow provider, or null when it
 * has exactly one. Two states are wrong, and a plugin is only ever read from a file, so each
 * line names what was read (see `plugin-detect.mjs`):
 *   - the kit is on and the plugin is seen: two providers, duplicate Rites, about 800 tokens
 *     injected per session (start, clear and compact);
 *   - the kit is off and the plugin is not seen: no provider at all.
 * @param {{ host: string, scope: string, root: string, kits: string[], detectRoots?: Parameters<typeof detectSuperpowers>[1] }} a
 */
export function providerWarning({ host, scope, root, kits, detectRoots = {} }) {
  const d = detectSuperpowers(host, { projectDir: scope === 'project' ? root : null, ...detectRoots });
  const on = kits.includes('superpowers');
  if (on && d.seen) {
    return 'WARN: the superpowers kit is on and the official plugin is also loaded (' + describeDetection(d)
      + '): the Rites are duplicated and the plugin injects about 800 tokens a session — turn off one of the two';
  }
  if (!on && !d.seen) {
    return d.supported
      ? `WARN: no workflow provider — the superpowers kit is off and the official plugin is ${describeDetection(d)}`
      : `WARN: no workflow provider — the superpowers kit is off and ${host} has no superpowers plugin`;
  }
  return null;
}

/**
 * `kitsOfDir` plus the migration of an install built before the kit: the set a rebuild of `dir`
 * would build with. `installProfile` is the read-back `rebuild-all`, `update`, `migrate` and
 * `status` share; the readers that render or rebuild one install without it (`diff`, the console's
 * restore and build forms) call this instead, so a pre-kit install reads the same set everywhere,
 * or its five Rites would read as drift in one place and be rebuilt away in another.
 * The scope is read off the folder: a host's global config dir is global, anything else a project.
 */
export function migratedKitsOfDir(dir, host = null, notify = null) {
  let scope = 'project';
  try { if (isGlobalInstall(host, dir)) scope = 'global'; } catch { /* cannot tell: a project */ }
  const knownKits = [...loadKits().keys()];
  const kits = migrateSuperpowersKit({
    host: host ?? '', scope, root: dir, kits: kitsOfDir(dir, host, notify), notify,
    knownKits, aware: kitAwareOfDir(dir, host),
  });
  return migrateCouncilKit({ host: host ?? '', scope, root: dir, kits, notify, knownKits });
}
