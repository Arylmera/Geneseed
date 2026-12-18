/**
 * Skill names a host keeps for itself: a skill or alias Geneseed ships under one of them does not
 * reach the user as `/<name>` on that host. DATA ONLY — the CLI may not spawn, and nothing here
 * asks a host. Each entry cites the page or source it was read from and the date; re-read it
 * before you trust an entry older than the host's last release.
 *
 * ONLY NAMES THAT LOSE. A host also has built-in commands and bundled skills that a user skill of
 * the same name REPLACES (Claude Code's `/debug`, `/loop`, `/plan`; OpenCode's commands). Geneseed
 * ships `debug`, `loop` and `plan` on purpose, so those are not listed: the user decided
 * (2026-12-18, Q-A) that the doctor fails only on names where the host's own copy wins.
 *
 * WHAT IS VERIFIED, AND WHAT IS NOT. Claude Code's skills page says, of "A skill or command of
 * yours named `ship`, `ship-local`, or `steward`": "Where `/ship` is available, the bundled
 * `/ship` or `/steward`. Claude Code doesn't load yours". On Claude Code 2.1.334 the skill
 * listing still showed Geneseed's `ship` (review 2026-12-18, F11), so the observed effect is
 * narrower than the sentence: the name is not ours to answer `/ship` with where the bundled one
 * is available. The doctor holds the documented rule, not the observation.
 *
 * A host with an empty `names` list was checked and has none; it is not a forgotten row.
 * `match`: `exact` (the default), `anyCase` (every capitalisation), or `prefix` (the name, and any
 * name that starts with `<name>:`).
 *
 * Agents are out of scope: Claude Code's `steward` is a bundled SKILL, and Geneseed's `steward` is
 * a subagent, which lives in another namespace.
 */
export const RESERVED_SKILL_NAMES = Object.freeze({
  claude: {
    source: 'https://code.claude.com/docs/en/skills.md',
    read: '2026-12-18',
    names: [
      { name: 'ship' }, { name: 'ship-local' }, { name: 'steward' },
      // "don't name a skill folder `synced`, in any capitalization."
      { name: 'synced', match: 'anyCase' },
      // "Claude Code reserves the name `anthropic-skills`, and names that start with `anthropic-skills:`"
      { name: 'anthropic-skills', match: 'prefix' },
    ],
  },
  openclaude: {
    // The 0.39.0 bundle names none of Claude Code's reserved names and bundles no `ship` skill.
    source: 'npm @twigpine/openclaude@0.39.0, dist/cli.mjs',
    read: '2026-12-18',
    names: [],
  },
  opencode: {
    // V1 and V2 share the page: "A custom definition can also replace an earlier built-in command."
    source: 'https://opencode.ai/docs/commands/',
    read: '2026-12-18',
    names: [],
  },
  bob: {
    // The page says nothing about a custom command or skill named like a built-in one.
    source: 'https://bob.ibm.com/docs/shell/features/slash-commands',
    read: '2026-12-18',
    names: [],
  },
  antigravity: {
    // "Skills can't override built-in system commands or `/plugin`." Only `/plugin` is named; the
    // page lists no other system command, so no other name is gated.
    source: 'https://antigravity.google/docs/slash-commands/',
    read: '2026-12-18',
    names: [{ name: 'plugin' }],
  },
});

/** Does `entry` (one row of a host's `names`) cover `name`? */
function covers(entry, name) {
  if (entry.match === 'anyCase') return name.toLowerCase() === entry.name.toLowerCase();
  if (entry.match === 'prefix') return name === entry.name || name.startsWith(`${entry.name}:`);
  return name === entry.name;
}

/** The host's row that reserves `name`, or null. A host with no table reserves nothing. */
export function reservedOn(host, name, table = RESERVED_SKILL_NAMES) {
  return table[host]?.names.find((e) => covers(e, name)) ?? null;
}

/**
 * The hosts whose emit writes an alias under its own name: a user-only folder (Claude Code,
 * OpenClaude) or a command (OpenCode, Bob). Antigravity writes none: it has no hidden-skill flag.
 */
export const ALIAS_HOSTS = Object.freeze(['claude', 'openclaude', 'opencode', 'bob']);

/**
 * THE ONE PREDICATE for an alias on a host: the emit writes `alias` on `host` only when the host
 * writes aliases at all and does not keep the name for itself. An alias under a reserved name would
 * not answer `/<alias>` there, so it is skipped on that host and written everywhere else: `ship`,
 * the old name of `land`, is reserved by Claude Code and still an alias on OpenClaude, OpenCode and
 * Bob. The Claude-dialect folder writer (`writeNativeLayer`, js/hosts/native.mjs), the command writer
 * (`writeAliasCommands`, js/hosts/opencode.mjs) and the doctor (`reservedNameProblems`) all read it.
 */
export function writesAlias(host, alias, table = RESERVED_SKILL_NAMES) {
  return ALIAS_HOSTS.includes(host) && !reservedOn(host, alias, table);
}
