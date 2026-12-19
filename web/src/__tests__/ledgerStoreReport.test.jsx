import React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// The Overview's Needs-you list shows the store-watch report `geneseed status` prints as
// `changes`, read from /api/overview's `store_report`. One row: the count and the day, a link to
// Rules (a rule file is among them) or Memory, and every file in the row's tooltip, one per line.
// With no report there is no row. (The other reads answer null here, so the list is marked
// partial and never says "Nothing needs you": its header count is the verdict to read.)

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
import { api } from '../api/index.js'

beforeEach(() => {
  vi.clearAllMocks()
  api.fleet.mockResolvedValue({ installs: [], source_fp: 'x' })
  for (const k of ['usage', 'gates', 'update', 'rules', 'activity', 'profile', 'catalog']) {
    api[k].mockImplementation(() => Promise.resolve(null))
  }
})

const FILES = ['/h/.config/geneseed/user-rules.md', '/h/.config/geneseed/memory/topics/git.md']

describe('Ledger store-watch row', () => {
  it('names the changed files, their day, and links to Rules', async () => {
    const overview = {
      store_report: { at: '2026-12-18T09:15:00.000Z', host: 'claude', files: FILES, rules: true },
    }
    render(<Ledger overview={overview} onAction={() => {}} />)
    const title = await screen.findByText(
      "2 rule or memory files changed outside a session's approved writes",
    )
    expect(screen.getByText('1 problem, 0 suggestions')).toBeTruthy()
    const what = title.closest('.needs-what')
    expect(what.textContent).toBe(
      "2 rule or memory files changed outside a session's approved writes · last on 2026-12-18",
    )
    expect(what.getAttribute('title')).toBe(FILES.join('\n'))
    expect(
      screen
        .getByRole('link', {
          name: "Review: 2 rule or memory files changed outside a session's approved writes",
        })
        .getAttribute('href'),
    ).toBe('#/personal/rules')
  })

  it('shows no row without a report', async () => {
    render(<Ledger overview={{ store_report: null }} onAction={() => {}} />)
    expect(await screen.findByText('0 problems, 0 suggestions')).toBeTruthy()
    expect(screen.queryByText(/changed outside a session's approved writes/)).toBeNull()
  })
})
