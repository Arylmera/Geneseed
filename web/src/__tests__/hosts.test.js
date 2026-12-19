import { describe, it, expect } from 'vitest'
import { HOSTS, fleetSlots, hostInfo, removeLayer } from '../lib/hosts.js'
import { HARNESSES, docsHostOf } from '../hooks/useHarness.js'

// lib/hosts.js replaced four ternary chains over host ids. These rows are the chains'
// answers, written out, so the table cannot quietly disagree with what they said.
describe('host facts', () => {
  it('lists the hosts in deploy-picker order', () => {
    expect(HOSTS.map((h) => [h.id, h.label])).toEqual([
      ['opencode', 'OpenCode'],
      ['claude', 'Claude Code'],
      ['bob', 'BOB (IBM)'],
      ['openclaude', 'OpenClaude'],
      ['antigravity', 'Antigravity'],
    ])
  })

  it.each([
    ['claude', 'project', '.claude/ + the CLAUDE.md block'],
    ['bob', 'project', '.bob/ + the AGENTS.md block'],
    ['openclaude', 'project', '.openclaude/ + its CLAUDE.md block'],
    ['opencode', 'project', '.opencode/ + AGENT.md + the bundle'],
    ['claude', 'global', "~/.claude's agents/skills + the CLAUDE.md block + settings hooks"],
    ['bob', 'global', "~/.bob's agents/skills + the AGENTS.md block + settings hooks"],
    [
      'openclaude',
      'global',
      "~/.openclaude's agents/skills + the CLAUDE.md block + settings hooks",
    ],
    [
      'opencode',
      'global',
      "~/.config/opencode's AGENT.md, agents, skills, plugins + the opencode.json entry",
    ],
    // Antigravity keeps its project data under `.agents/` and its global layer in ~/.gemini/config.
    [
      'antigravity',
      'project',
      '.agents/ (the AGENTS.md block, rules, hooks.json entry, skills, agents)',
    ],
    [
      'antigravity',
      'global',
      "~/.gemini/config's AGENTS.md block, rules, skills, agents + the hooks.json entry",
    ],
    // An unknown host fell through every chain to OpenCode's answer, and still does.
    ['mystery', 'project', '.opencode/ + AGENT.md + the bundle'],
  ])('remove on %s · %s deletes %s', (host, scope, layer) => {
    expect(removeLayer(host, scope)).toBe(layer)
  })

  // The folder a project install keeps its data under is the host's own, never `.<id>`.
  it.each([
    ['claude', '.claude'],
    ['bob', '.bob'],
    ['openclaude', '.openclaude'],
    ['antigravity', '.agents'],
    ['opencode', undefined],
  ])('%s keeps a project install under %s', (id, marker) => {
    expect(hostInfo(id).marker).toBe(marker)
  })

  it('names what a per-repo deploy adds', () => {
    expect(HOSTS.map((h) => hostInfo(h.id).deployAdds)).toEqual([
      '.opencode/ + AGENT.md',
      '.claude/ + CLAUDE.md',
      '.bob/ + AGENTS.md',
      '.openclaude/ + its CLAUDE.md',
      '.agents/ (AGENTS.md, rules, hooks.json, skills, agents)',
    ])
  })
})

describe('docs host', () => {
  it('offers every host, by its own label', () => {
    expect(HARNESSES).toEqual([
      { id: 'opencode', label: 'OpenCode' },
      { id: 'claude', label: 'Claude Code' },
      { id: 'bob', label: 'BOB (IBM)' },
      { id: 'openclaude', label: 'OpenClaude' },
      { id: 'antigravity', label: 'Antigravity' },
    ])
  })

  // The selector defaults to the host the install was emitted for — the host itself, not its
  // family; the server shows a `claude`-tagged page to Bob and OpenClaude anyway.
  it.each([
    ['opencode', 'opencode'],
    ['opencode-global', 'opencode'],
    ['claude', 'claude'],
    ['claude-global', 'claude'],
    ['bob-global', 'bob'],
    ['bob', 'bob'],
    ['openclaude-global', 'openclaude'],
    ['openclaude', 'openclaude'],
    ['files', 'opencode'],
    [undefined, 'opencode'],
  ])('emit %s reads the %s docs', (emit, docs) => {
    expect(docsHostOf(emit)).toBe(docs)
  })
})

// The Library and the Constitution's gate asks index the same list, so one install gets one colour.
// A merged install holds no slot: the ones after it move up, and it has none itself.
describe('fleetSlots', () => {
  it('drops merged installs before indexing, dedupes, and gives a missing key no slot', () => {
    const slots = fleetSlots(['a', 'm', 'b', 'a'], ['m'])
    expect(slots).toEqual(['a', 'b'])
    expect(slots.indexOf('b')).toBe(1)
    expect(slots.indexOf('m')).toBe(-1)
  })
})
