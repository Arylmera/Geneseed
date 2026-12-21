import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// The Ledger's layout ("Ledger II"): the health card carries the page's actions, each fleet row
// opens a details row with its cost breakdown and a diff link, and a KPI row sums the fleet.
// The KPI math lives in pure helpers (pages/Overview/ledgerKpi.js); the expected values below
// are worked out by hand from the fixtures, never recorded.

vi.mock('../api/index.js', () => ({
  api: {
    fleet: vi.fn(),
    usage: vi.fn(),
    gates: vi.fn(),
    update: vi.fn(),
    rules: vi.fn(),
    activity: vi.fn(),
    profile: vi.fn(),
    catalog: vi.fn(),
  },
}))

import Ledger from '../pages/Overview/Ledger.jsx'
import {
  alwaysOnRange,
  gateSummary,
  usageTotal,
  rootFileFigure,
} from '../pages/Overview/ledgerKpi.js'
import { api } from '../api/index.js'
import { clearAsyncCache } from '../hooks/useAsync.js'

const install = (host, verdict, cost) => ({
  id: `${host}:global:/h/.${host}`,
  host,
  scope: 'global',
  path: `/h/.${host}`,
  state: 'active',
  theme: 'neutral',
  footprint: 'lean',
  verdict,
  diffable: true,
  drift: { edited: 0, added: 0, missing: 0, linked: 0, stale: 0 },
  built_epoch: null,
  cost,
})
// claude: 33600 / 40000 = 84 % of its ceiling, 62000 chars always-on (≈15.5k tokens).
// bob:    34000 / 40000 = 85 % of its ceiling, 48000 chars always-on (≈12.0k tokens).
// opencode: no cost, so it is in neither figure.
// Only claude carries a skill-list ceiling: 20400 / 24000 = 85 % (≈5.1k of ≈6.0k tokens).
const CLAUDE = install('claude', 'behind', {
  carrier: 33600,
  skills: 20400,
  agents: 4800,
  context: 3200,
  ceiling: 40000,
  skillCeiling: 24000,
})
const BOB = install('bob', 'synced', {
  carrier: 34000,
  skills: 10000,
  agents: 3000,
  context: 1000,
  ceiling: 40000,
})
const OPENCODE = install('opencode', 'synced', null)
const FLEET = { installs: [CLAUDE, BOB, OPENCODE], source_fp: 'abc', version: '4.22.0' }

const day = (at) => Array.from({ length: 30 }, (_, d) => at[d] ?? 0)
// law-4 is Law IV; the catalog names it. 12 + 3 = 15 asks; day 28 sums 4 + 1, day 29 sums 8 + 2.
const GATES = {
  rules: [
    { rule: 'law-4', n: 12, per_day: day({ 28: 4, 29: 8 }) },
    { rule: 'wiki', n: 3, per_day: day({ 28: 1, 29: 2 }) },
  ],
}
const LAWS = {
  items: [{ name: 'IV', title: 'Rule IV — Deletio Deliberata · Deletion Is Deliberate' }],
}
const USAGE = {
  enabled: true,
  since: '2026-10-14',
  days_counted: 11,
  per_day: day({ 19: 14, 20: 67, 29: 63 }),
  rows: [],
  never: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  clearAsyncCache()
  for (const k of ['update', 'rules', 'activity', 'profile']) {
    api[k].mockImplementation(() => Promise.resolve(null))
  }
  api.catalog.mockImplementation((kind) => Promise.resolve(kind === 'laws' ? LAWS : { items: [] }))
  api.fleet.mockResolvedValue(FLEET)
  api.gates.mockResolvedValue(GATES)
  api.usage.mockResolvedValue(USAGE)
})

describe('Ledger health card', () => {
  it('holds "Run doctor" and the one primary, and names the source release', async () => {
    const onAction = vi.fn()
    render(<Ledger overview={null} onAction={onAction} />)
    const health = await screen.findByRole('region', { name: 'Installs need a look.' })
    const h = within(health)
    expect(h.getByRole('button', { name: 'Rebuild all behind (1)' }).className).toBe('btn')
    fireEvent.click(h.getByRole('button', { name: 'Run doctor' }))
    expect(onAction).toHaveBeenCalledWith('doctor')
    expect(h.getByRole('status').textContent).toContain('Source is 4.22.0')
    // The header keeps no rebuild of its own.
    expect(screen.getAllByRole('button', { name: /^Rebuild all behind/ })).toHaveLength(1)
  })
})

describe('Ledger fleet details row', () => {
  it('starts collapsed, and the toggle reveals the cost breakdown and the diff link', async () => {
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const toggle = await screen.findByRole('button', { name: 'Details for Claude Code · global' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(/What rides every turn/)).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const table = screen.getByRole('table', { name: 'Installs' })
    expect(within(table).getByText('What rides every turn · ≈15.5k tokens')).toBeTruthy()
    // The breakdown is one labelled image, each part in tokens (characters ÷ 4) of the 15500.
    expect(
      within(table).getByRole('img', {
        name: 'Claude Code · global: Root file: 8400 of 15500, Skill list: 5100 of 15500, Agent list: 1200 of 15500, Session files: 800 of 15500',
      }),
    ).toBeTruthy()
    const link = within(table).getByRole('link', { name: 'View diff for Claude Code · global' })
    expect(link.getAttribute('href')).toBe('#/installs/edits')
    // The other rows stay collapsed.
    expect(
      screen
        .getByRole('button', { name: 'Details for BOB (IBM) · global' })
        .getAttribute('aria-expanded'),
    ).toBe('false')
    fireEvent.click(toggle)
    expect(screen.queryByText(/What rides every turn/)).toBeNull()
  })

  // The skill list is drawn against its ceiling as the root file is: a bar in tokens, then
  // part / ceiling · share. An install with no skill ceiling (every host but Claude Code)
  // draws no such bar, and one past its ceiling fills the bar and rounds its share up past 100.
  it('draws the skill list against its ceiling, only where the install has one', async () => {
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const table = within(await screen.findByRole('table', { name: 'Installs' }))
    fireEvent.click(table.getByRole('button', { name: 'Details for Claude Code · global' }))
    expect(table.getByText('Skill list · ≈5.1k / ≈6.0k ceiling · 85%')).toBeTruthy()
    expect(
      table.getByRole('img', { name: 'Skill list, Claude Code · global: 5100 of 6000' }),
    ).toBeTruthy()
    fireEvent.click(table.getByRole('button', { name: 'Details for BOB (IBM) · global' }))
    expect(table.getAllByText(/What rides every turn/)).toHaveLength(2)
    expect(table.getAllByText(/^Skill list · /)).toHaveLength(1)
    expect(table.queryByRole('img', { name: /^Skill list, BOB/ })).toBeNull()
  })

  // The ceiling was measured on what Geneseed ships, so only that share is drawn against it:
  // 26400 - 6000 = 20400 of 24000 is 85 %, not the 110 % the whole list would read.
  it('draws only the Geneseed share against the ceiling and names the other skills', async () => {
    api.fleet.mockResolvedValue({
      ...FLEET,
      installs: [{ ...CLAUDE, cost: { ...CLAUDE.cost, skills: 26400, otherSkills: 6000 } }],
    })
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const table = within(await screen.findByRole('table', { name: 'Installs' }))
    fireEvent.click(table.getByRole('button', { name: 'Details for Claude Code · global' }))
    expect(table.getByText('Geneseed skills · ≈5.1k / ≈6.0k ceiling · 85%')).toBeTruthy()
    expect(table.getByText('Other skills · ≈1.5k, not installed by Geneseed')).toBeTruthy()
    const bar = table.getByRole('img', { name: /^Geneseed skills, Claude Code · global: / })
    expect(bar.querySelector('.tone-bad')).toBeNull()
  })

  it('reads a skill list past its ceiling as over, on a full bar', async () => {
    api.fleet.mockResolvedValue({
      ...FLEET,
      installs: [{ ...CLAUDE, cost: { ...CLAUDE.cost, skills: 26400 } }],
    })
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const table = within(await screen.findByRole('table', { name: 'Installs' }))
    fireEvent.click(table.getByRole('button', { name: 'Details for Claude Code · global' }))
    expect(table.getByText('Skill list · ≈6.6k / ≈6.0k ceiling · 110%')).toBeTruthy()
    const bar = table.getByRole('img', { name: /^Skill list, Claude Code · global: / })
    expect(bar.getAttribute('aria-label')).toContain('6000 of 6000')
    expect(bar.querySelector('.tone-bad')).toBeTruthy()
  })
})

describe('Ledger KPI helpers', () => {
  // The console views no single install, so the card shows the fleet's worst share of its ceiling.
  it('rootFileFigure picks the highest share of the ceiling', () => {
    expect(rootFileFigure(FLEET.installs)).toEqual({
      label: 'BOB (IBM) · global',
      carrier: 34000,
      ceiling: 40000,
      pct: 85,
    })
    // No ceiling, no cost, or disabled: nothing to measure.
    expect(
      rootFileFigure([
        OPENCODE,
        install('bob', 'synced', { ...BOB.cost, ceiling: 0 }),
        { ...CLAUDE, state: 'disabled' },
      ]),
    ).toBeNull()
    // A carrier that is not a number has no share; it must not win the rank as NaN.
    expect(
      rootFileFigure([install('opencode', 'synced', { ...BOB.cost, carrier: undefined }), BOB]),
    ).toMatchObject({ label: 'BOB (IBM) · global', pct: 85 })
  })

  it('alwaysOnRange spans the measured installs and names the most expensive', () => {
    const r = alwaysOnRange(FLEET.installs)
    expect([r.min, r.max, r.top.host]).toEqual([48000, 62000, 'claude'])

    expect(alwaysOnRange([OPENCODE])).toBeNull()
  })

  it('usageTotal sums the calls per day', () => {
    expect(usageTotal(USAGE)).toBe(144)
    expect(usageTotal(null)).toBe(0)
  })

  it('gateSummary totals every rule and names the top one', () => {
    const g = gateSummary(GATES, LAWS)
    expect(g.total).toBe(15)
    expect(g.top).toEqual({ name: 'Deletion Is Deliberate', n: 12 })
    expect(g.perDay.slice(27)).toEqual([0, 5, 10])
    expect(gateSummary({ rules: [] }, LAWS)).toEqual({ total: 0, top: null, perDay: [] })
  })

  // With the server's class split, the card says what the events were: most ask nobody.
  it('gateSummary carries the class line when the server sends classes', () => {
    const classes = [
      { class: 'asked', label: 'asked you', n: 3, per_day: day({ 29: 3 }) },
      { class: 'sent-back', label: 'sent the agent back', n: 12, per_day: day({ 29: 12 }) },
      { class: 'blocked', label: 'blocked', n: 0, per_day: day({}) },
      { class: 'ended', label: 'turn ended unproven', n: 0, per_day: day({}) },
      { class: 'unknown', label: 'unknown', n: 0, per_day: day({}) },
    ]
    expect(gateSummary({ ...GATES, classes }, LAWS).split).toBe(
      'asked you 3 · sent the agent back 12 · blocked 0 · turn ended unproven 0',
    )
  })
})

describe('Ledger KPI cards', () => {
  // A card's sparkline stretches to the card; at its own 96:22 ratio it sat small in the middle.
  it('stretch their sparklines to the card', async () => {
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const calls = await screen.findByRole('region', { name: 'Skill and agent calls' })
    const gates = screen.getByRole('region', { name: 'Gate events · 30 days' })
    for (const card of [calls, gates]) {
      expect(card.querySelector('.spark-fill svg').getAttribute('preserveAspectRatio')).toBe('none')
      expect(card.querySelector('.spark-fill circle')).toBeNull()
      expect(card.querySelector('.spark-fill i.spk-end').style.top).toMatch(/%$/)
    }
  })

  it('render the worst root file, the cost range, the call count and the gate asks', async () => {
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const root = within(await screen.findByRole('region', { name: 'Root file vs ceiling' }))
    expect(await root.findByText('≈8.5k tokens')).toBeTruthy()
    expect(root.getByText('of ≈10.0k ceiling')).toBeTruthy()
    expect(root.getByText('Highest install').title).toBe('BOB (IBM) · global')
    expect(
      root.getByRole('img', {
        name: 'Worst root file: BOB (IBM) · global, 85 percent of its ceiling: 8500 of 10000',
      }),
    ).toBeTruthy()
    // The card details the most expensive install, the fleet range under it.
    const cost = within(screen.getByRole('region', { name: 'Loaded every turn' }))
    expect(cost.getByText('≈15.5k tokens')).toBeTruthy()
    expect(cost.getByText('Highest install').title).toBe('Claude Code · global')
    expect(cost.getByText('All installs: ≈12.0k – ≈15.5k tokens')).toBeTruthy()
    const calls = within(screen.getByRole('region', { name: 'Skill and agent calls' }))
    expect(await calls.findByText('144')).toBeTruthy()
    expect(calls.getByText('since 2026-10-14')).toBeTruthy()
    const gates = within(screen.getByRole('region', { name: 'Gate events · 30 days' }))
    expect(await gates.findByText('15')).toBeTruthy()
    expect(gates.getByText('· Deletion Is Deliberate 12')).toBeTruthy()
    expect(gates.getByRole('link', { name: 'Open the Constitution' }).getAttribute('href')).toBe(
      '#/laws',
    )
  })

  // Amber at 85 % of the 9 000 budget: 7 650. The words are the same on both sides of it.
  it('add the session-start line to the cost card, amber only near the budget', async () => {
    const line = (chars) => ({
      ...FLEET,
      installs: [{ ...CLAUDE, session_start: { chars, budget: 9000 } }, BOB],
    })
    api.fleet.mockResolvedValue(line(7649))
    const first = render(<Ledger overview={null} onAction={vi.fn()} />)
    const low = await within(
      await screen.findByRole('region', { name: 'Loaded every turn' }),
    ).findByText('Session start · 7.6 / 9 KB · without project context')
    expect(low.className).toBe('ldg-kpi-cap dim')
    first.unmount()

    clearAsyncCache()
    api.fleet.mockResolvedValue(line(7650))
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const high = await within(
      await screen.findByRole('region', { name: 'Loaded every turn' }),
    ).findByText(/^Session start · 7\.\d \/ 9 KB · without project context$/)
    expect(high.className).toBe('ldg-kpi-cap t-warn')
  })

  // Session files stop near 83 % of the budget, so a cut payload is amber under the 85 % line.
  it('turn the session-start line amber for a cut payload at 83.7 %', async () => {
    api.fleet.mockResolvedValue({
      ...FLEET,
      installs: [{ ...CLAUDE, session_start: { chars: 7533, budget: 9000, cut: true } }, BOB],
    })
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const line = await within(
      await screen.findByRole('region', { name: 'Loaded every turn' }),
    ).findByText('Session start · 7.5 / 9 KB · without project context')
    expect(line.className).toBe('ldg-kpi-cap t-warn')
  })

  it('leave an uncut payload at 84.9 % plain', async () => {
    api.fleet.mockResolvedValue({
      ...FLEET,
      installs: [{ ...CLAUDE, session_start: { chars: 7641, budget: 9000, cut: false } }, BOB],
    })
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const line = await within(
      await screen.findByRole('region', { name: 'Loaded every turn' }),
    ).findByText('Session start · 7.6 / 9 KB · without project context')
    expect(line.className).toBe('ldg-kpi-cap dim')
  })

  it('draw no session-start line when no install reports one', async () => {
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const cost = within(await screen.findByRole('region', { name: 'Loaded every turn' }))
    expect(cost.queryByText(/Session start/)).toBeNull()
  })

  // per_day is always the last 30 days: past day 30 an older `since` would label a 30-day sum
  // as all-time, so the card says "30 days" instead.
  it('name the call window "30 days" once 30 days are counted', async () => {
    api.usage.mockResolvedValue({ ...USAGE, since: '2026-01-02', days_counted: 30 })
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const calls = within(await screen.findByRole('region', { name: 'Skill and agent calls' }))
    expect(await calls.findByText('30 days')).toBeTruthy()
    expect(calls.queryByText(/since/)).toBeNull()
  })

  it('say in words when gate activity could not be read', async () => {
    api.gates.mockResolvedValue(null)
    api.usage.mockResolvedValue(null)
    render(<Ledger overview={null} onAction={vi.fn()} />)
    const gates = within(await screen.findByRole('region', { name: 'Gate events · 30 days' }))
    expect(await gates.findByText('Gate activity could not be read.')).toBeTruthy()
    const calls = within(screen.getByRole('region', { name: 'Skill and agent calls' }))
    expect(calls.getByText('Usage could not be read.')).toBeTruthy()
  })
})
