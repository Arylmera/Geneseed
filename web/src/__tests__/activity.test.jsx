import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'

import Activity from '../pages/Activity.jsx'
import { compact } from '../lib/activity.jsx'
import { perRow } from '../pages/Activity/Garden.jsx'

const okResp = (body) => ({ ok: true, json: () => Promise.resolve(body) })

// One opencode global install as /api/activity lists it: each tracking switch belongs to one.
const OC = {
  install: 'opencode:global:/h/oc',
  host: 'opencode',
  scope: 'global',
  path: '/h/oc',
  enabled: true,
}

afterEach(() => {
  vi.restoreAllMocks()
  // The filter persists in the hash: reset it, or one test's chip leaks into the next.
  window.history.replaceState(null, '', '#/activity')
})

describe('compact()', () => {
  it('keeps the forced decimal on a round k value', () => {
    expect(compact(5000)).toBe('5.0k') // round thousands still carry ".0", not bare "5k"
  })

  it('leaves negatives uncompacted', () => {
    expect(compact(-5000)).toBe('-5000') // n<1000 is a signed comparison — negatives fall in, unformatted
  })

  it('keeps the forced decimal on a round M value', () => {
    expect(compact(1000000)).toBe('1.0M') // round millions still carry ".0", not bare "1M"
  })
})

describe('Activity page', () => {
  // These cases read the session cards, so they select the list; the garden is the default.
  beforeEach(() => window.history.replaceState(null, '', '#/activity?v=list'))

  it('shows the empty state when no sessions are live', async () => {
    global.fetch = vi.fn(() => Promise.resolve(okResp({ activity: [] })))
    render(<Activity />)
    expect(await screen.findByText('No active sessions')).toBeTruthy()
  })

  it('makes each session card a real link to its detail page', async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp({
          activity: [{ session_id: 'ses a', title: 'fix it', status: 'busy', updated_at: 0 }],
        }),
      ),
    )
    render(<Activity />)
    const link = (await screen.findByText('fix it')).closest('a')
    expect(link.getAttribute('href')).toBe('#/activity/ses%20a')
  })

  it('renders a card per session with agent, status label, and cwd fallback', async () => {
    const now = Date.now() / 1000
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp({
          activity: [
            {
              session_id: 'ses_a',
              agent: 'reviewer',
              title: 'fix the parser',
              cwd: '/repo/app',
              status: 'busy',
              updated_at: now,
            },
            {
              session_id: 'ses_b',
              agent: null,
              title: null,
              cwd: '/work/other-dir',
              status: 'waiting-input',
              updated_at: now,
            },
          ],
        }),
      ),
    )
    render(<Activity />)
    expect(await screen.findByText('fix the parser')).toBeTruthy()
    expect(screen.getByText('reviewer')).toBeTruthy()
    expect(screen.getByText('working')).toBeTruthy() // busy → "working"
    expect(screen.getByText('your move')).toBeTruthy() // waiting-input → "your move"
    // Scoped to the card: the Project filter now lists the same basename as an option.
    const card = document.querySelector('a[href="#/activity/ses_b"]')
    expect(within(card).getByText('other-dir')).toBeTruthy() // no title → cwd basename
  })

  it('renders the enriched card: phase, model, counters, churn, todo strip', async () => {
    const now = Date.now() / 1000
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp({
          enabled: true,
          activity: [
            {
              session_id: 's',
              title: 'fix parser',
              cwd: '/repo/app',
              status: 'busy',
              updated_at: now,
              model: 'opus-4.8',
              phase: 'Editing Activity.jsx',
              agent: 'build',
              tokens: 48200,
              cost: 0.62,
              turn_started_at: now - 5,
              files: { count: 3, additions: 124, deletions: 18, items: [] },
              todos: { done: 3, total: 5, items: [] },
              error: null,
              blocked_on: null,
            },
          ],
        }),
      ),
    )
    render(<Activity />)
    expect(await screen.findByText('Editing Activity.jsx')).toBeTruthy()
    expect(screen.getByText('opus-4.8')).toBeTruthy()
    expect(screen.getByText('build')).toBeTruthy()
    expect(screen.getByText('working')).toBeTruthy()
    const txt = document.body.textContent
    expect(txt).toContain('48.2k tok')
    expect(txt).toContain('$0.62')
    expect(txt).toContain('3 files')
    expect(txt).toContain('plan 3/5')
  })

  it('shows the blocked status and its label', async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp({
          enabled: true,
          activity: [
            {
              session_id: 's',
              title: 't',
              cwd: '/r',
              status: 'blocked',
              updated_at: Date.now() / 1000,
              blocked_on: 'bash: rm -rf build/',
              error: null,
            },
          ],
        }),
      ),
    )
    render(<Activity />)
    expect(await screen.findByText('blocked')).toBeTruthy()
    expect(screen.getByText('bash: rm -rf build/')).toBeTruthy()
  })

  // AC-13: the one change a user who looked away needs to hear. A polite live region, there
  // from the first render (a region mounted with its text is not announced), speaks a session
  // only as it ENTERS blocked or your move — never the ones already waiting at load.
  it('announces a session that becomes blocked, and none already waiting at load', async () => {
    const sess = (id, status) => ({
      session_id: id,
      title: id,
      cwd: '/r',
      status,
      updated_at: Date.now() / 1000,
    })
    const polls = [
      [sess('a', 'busy'), sess('b', 'waiting-input')],
      [sess('a', 'blocked'), sess('b', 'waiting-input')],
    ]
    global.fetch = vi.fn((url) =>
      Promise.resolve(
        okResp(
          String(url).endsWith('/api/activity')
            ? { enabled: true, activity: polls.length > 1 ? polls.shift() : polls[0] }
            : {},
        ),
      ),
    )
    const { container } = render(<Activity />)
    const live = container.querySelector('[aria-live="polite"]')
    expect(live).toBeTruthy()
    await screen.findByText('working')
    expect(live.textContent).toBe('')
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(live.textContent).toBe('a is blocked'))
  })

  it('reflects the disabled flag with an off state and an unchecked switch', async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp({ enabled: false, installs: [{ ...OC, enabled: false }], activity: [] }),
      ),
    )
    render(<Activity />)
    // The off state is a card above the strip now, not the whole page: runs and gate asks
    // still show with tracking off.
    expect(await screen.findByText('Live sessions are off')).toBeTruthy()
    expect(document.querySelector('.sw-toggle').getAttribute('aria-checked')).toBe('false')
  })

  it('posts the new state when the switch is clicked', async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve(okResp({ enabled: true, installs: [OC], activity: [] })),
    )
    render(<Activity />)
    await screen.findByText('No active sessions') // enabled + empty
    fireEvent.click(document.querySelector('.sw-toggle'))
    await vi.waitFor(() => {
      const post = global.fetch.mock.calls.find((c) => c[1]?.method === 'POST')
      expect(post).toBeTruthy()
      expect(post[0]).toBe('/api/activity')
      // The write names the install the switch belongs to.
      expect(JSON.parse(post[1].body)).toEqual({ enabled: false, host: 'opencode', path: '/h/oc' })
    })
    await act(async () => {})
  })

  // AC-5: the server buckets by status and recency, so its order reshuffles on every turn.
  // The page sorts by session id, ascending: OpenCode ids descend with time, so the newest
  // session comes first even when the older one was updated more recently.
  it('orders cards by session id, ascending (newest first), whatever order the server sends', async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp({
          activity: [
            { session_id: 'ses_f1dfb49f', title: 'older', status: 'busy', updated_at: 200 },
            { session_id: 'ses_f1df73d7', title: 'newer', status: 'idle', updated_at: 100 },
          ],
        }),
      ),
    )
    render(<Activity />)
    await screen.findByText('older')
    const hrefs = [...document.querySelectorAll('a.act-card')].map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(['#/activity/ses_f1df73d7', '#/activity/ses_f1dfb49f'])
  })

  // AC-11: the card link is named by its title and status, not by every word inside it.
  it('names each card link by its title and status', async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp({
          activity: [
            { session_id: 's', title: 'fix it', status: 'busy', updated_at: 0, tokens: 1200 },
          ],
        }),
      ),
    )
    render(<Activity />)
    expect(await screen.findByRole('link', { name: 'fix it working' })).toBeTruthy()
  })

  // AC-12: one h1 for the page; each card title is a level-2 heading under it. The
  // tracking card and the three strip cards are h2s too, before the session cards.
  it('has one h1, Activity, and an h2 per card title', async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp({ activity: [{ session_id: 's', title: 'fix it', status: 'busy', updated_at: 0 }] }),
      ),
    )
    render(<Activity />)
    await screen.findByText('fix it')
    const names = (level) => screen.queryAllByRole('heading', { level }).map((h) => h.textContent)
    expect(names(1)).toEqual(['Activity'])
    expect(names(2)).toEqual([
      'Live sessions are on',
      'Runs per day · 14 days',
      'Gate events by rule · 30 days',
      'Waiting on you',
      'fix it',
    ])
  })

  // Guard (green on BASE, kept so it stays true): the list has no filled action; the
  // tracking switch is a secondary control in its own card, and the filters are chips.
  it('has no filled (primary) button', async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp({ activity: [{ session_id: 's', title: 'fix it', status: 'busy', updated_at: 0 }] }),
      ),
    )
    render(<Activity />)
    await screen.findByText('fix it')
    expect(document.querySelectorAll('.btn:not(.ghost)').length).toBe(0)
  })
})

// The Today strip and the merged feed. Each URL gets its own body: a run log, a gate ledger
// and the live sessions. Times are relative to the real clock, an hour back, so they stay
// inside today's (or yesterday's, near UTC midnight) group; every assertion reads counts and
// labels, never a local HH:MM, which would move with the machine's time zone.
describe('Activity page: Today strip and feed', () => {
  const nowS = () => Date.now() / 1000
  const utcDays = (n) =>
    Array.from({ length: n }, (_, i) =>
      new Date(Date.now() - (n - 1 - i) * 86400000).toISOString().slice(0, 10),
    )
  const fixture = (activity = { enabled: true, activity: [] }) => {
    const per = new Array(30).fill(0)
    per[29] = 4 // four asks today
    const per2 = new Array(30).fill(0)
    per2[28] = 3 // three yesterday
    const bodies = {
      '/api/activity': activity,
      '/api/jobs': {
        jobs: [
          {
            id: 'j1',
            action: 'build',
            status: 'done',
            started: nowS() - 3600,
            duration: 1.5,
            output: '',
          },
          {
            id: 'j2',
            action: 'install',
            status: 'failed',
            started: nowS() - 3500,
            duration: 0.5,
            output: '',
          },
          {
            id: 'j3',
            action: 'build',
            status: 'done',
            started: nowS() - 3400,
            duration: 1,
            output: '',
          },
        ],
      },
      '/api/gates': {
        days: utcDays(30),
        rules: [
          { rule: 'law-4', n: 4, per_day: per },
          { rule: 'process-1', n: 3, per_day: per2 },
        ],
      },
    }
    return vi.fn((url, opts) =>
      Promise.resolve(
        okResp(opts?.method === 'POST' ? { enabled: !activity.enabled } : bodies[url] || {}),
      ),
    )
  }
  const region = (name) => screen.getByRole('region', { name })

  it('renders the strip totals from the job log and the gate ledger', async () => {
    global.fetch = fixture()
    render(<Activity />)
    await screen.findAllByRole('img', { name: /^Took / })
    expect(within(region('Runs per day · 14 days')).getByText('3')).toBeTruthy()
    const gates = region('Gate events by rule · 30 days')
    expect(within(gates).getByText('7')).toBeTruthy() // 4 + 3
    expect(within(gates).getByText('law-4')).toBeTruthy()
  })

  // With the server's split, the card states the classes, each rule names its own, and the feed
  // line carries the split under a "gates" badge, never "asked" for a send-back.
  it('shows the class split in the card and the feed when the server sends it', async () => {
    const per = new Array(30).fill(0)
    per[29] = 4
    const zero = new Array(30).fill(0)
    const base = fixture()
    global.fetch = vi.fn((url, opts) =>
      url === '/api/gates'
        ? Promise.resolve(
            okResp({
              days: utcDays(30),
              rules: [
                {
                  rule: 'law-3',
                  n: 4,
                  per_day: per,
                  by_class: { asked: 0, 'sent-back': 4, blocked: 0, ended: 0, unknown: 0 },
                },
              ],
              classes: [
                { class: 'asked', label: 'asked you', n: 0, per_day: zero },
                { class: 'sent-back', label: 'sent the agent back', n: 4, per_day: per },
                { class: 'blocked', label: 'blocked', n: 0, per_day: zero },
                { class: 'ended', label: 'turn ended unproven', n: 0, per_day: zero },
                { class: 'unknown', label: 'unknown', n: 0, per_day: zero },
              ],
            }),
          )
        : base(url, opts),
    )
    render(<Activity />)
    await screen.findAllByRole('img', { name: /^Took / })
    const card = region('Gate events by rule · 30 days')
    expect(
      within(card).getByText(
        'asked you 0 · sent the agent back 4 · blocked 0 · turn ended unproven 0',
      ),
    ).toBeTruthy()
    expect(within(card).getByText('sent the agent back 4')).toBeTruthy()
    const feed = within(region('Feed'))
    expect(feed.getByText('gates')).toBeTruthy()
    expect(feed.queryAllByText('asked')).toEqual([])
  })

  // The done gate's reasons (/api/gates `done`) add one line to the day's gate row in the feed:
  // the stops, then each reason with its count. A payload with no `done` (a ledger from before
  // 6.9.0, or an older daemon) shows the row as before, with no such line.
  it('names why the done gate did not count the checks, and nothing without the reasons', async () => {
    const per = new Array(30).fill(0)
    per[29] = 4
    const at = (n) => Object.assign(new Array(30).fill(0), { 29: n })
    const gates = (more) => ({
      days: utcDays(30),
      rules: [{ rule: 'law-3', n: 4, per_day: per }],
      classes: [{ class: 'sent-back', label: 'sent the agent back', n: 4, per_day: per }],
      ...more,
    })
    const done = {
      per_day: at(4),
      why: [
        { why: 'never', label: 'never ran', n: 1, per_day: at(1) },
        { why: 'stale', label: 'ran before the last edit', n: 3, per_day: at(3) },
      ],
    }
    const base = fixture()
    const serve = (body) =>
      vi.fn((url, opts) => (url === '/api/gates' ? Promise.resolve(okResp(body)) : base(url, opts)))
    global.fetch = serve(gates({ done }))
    const { unmount } = render(<Activity />)
    await screen.findAllByRole('img', { name: /^Took / })
    expect(
      within(region('Feed')).getByText('done gate 4: ran before the last edit 3, never ran 1'),
    ).toBeTruthy()
    unmount()
    global.fetch = serve(gates({}))
    render(<Activity />)
    await screen.findAllByRole('img', { name: /^Took / })
    expect(within(region('Feed')).getByText('sent the agent back 4')).toBeTruthy()
    expect(within(region('Feed')).queryByText(/^done gate/)).toBeNull()
  })

  it('says "gate asks", never "block", in the strip and the feed', async () => {
    global.fetch = fixture()
    render(<Activity />)
    await screen.findAllByRole('img', { name: /^Took / })
    const text = [
      region('Runs per day · 14 days'),
      region('Gate events by rule · 30 days'),
      region('Waiting on you'),
      region('Feed'),
    ]
      .map((r) => r.textContent)
      .join(' ')
    expect(text).toContain('gate asks')
    expect(text).not.toMatch(/block/i)
  })

  it('a chip click writes the filter into the hash and hides the gate rows', async () => {
    global.fetch = fixture()
    render(<Activity />)
    await screen.findAllByRole('img', { name: /^Took / })
    expect(within(region('Feed')).getAllByText('asked').length).toBe(2) // today + yesterday
    fireEvent.click(screen.getByRole('button', { name: 'Runs' }))
    expect(window.location.hash).toBe('#/activity?f=runs')
    expect(screen.getByRole('button', { name: 'Runs' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(region('Feed')).queryAllByText('asked')).toEqual([])
    expect(screen.getAllByRole('img', { name: /^Took / }).length).toBe(3)
  })

  it('a preset hash f=gates renders the gate rows only', async () => {
    window.history.replaceState(null, '', '#/activity?f=gates')
    global.fetch = fixture()
    render(<Activity />)
    expect(
      (await within(await screen.findByRole('region', { name: 'Feed' })).findAllByText('asked'))
        .length,
    ).toBe(2)
    expect(screen.queryAllByRole('img', { name: /^Took / })).toEqual([])
  })

  it('disables the Project filter when no session carries a cwd', async () => {
    window.history.replaceState(null, '', '#/activity?v=list') // reads the card: select the list
    global.fetch = fixture({
      enabled: true,
      activity: [{ session_id: 's', title: 'fix it', status: 'busy', updated_at: 0 }],
    })
    render(<Activity />)
    await screen.findByText('fix it')
    expect(screen.getByLabelText('Project').disabled).toBe(true)
  })

  it('counts the sessions waiting on you: blocked and waiting-input, not busy', async () => {
    window.history.replaceState(null, '', '#/activity?v=list') // reads the cards: select the list
    global.fetch = fixture({
      enabled: true,
      activity: [
        { session_id: 'a', title: 'one', status: 'blocked', updated_at: 0 },
        { session_id: 'b', title: 'two', status: 'waiting-input', updated_at: 0 },
        { session_id: 'c', title: 'three', status: 'busy', updated_at: 0 },
      ],
    })
    render(<Activity />)
    await screen.findByText('three')
    expect(within(region('Waiting on you')).getByText('2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Needs you/ }))
    expect(screen.queryByText('three')).toBeNull()
    expect(screen.getByText('one')).toBeTruthy()
  })

  it('off: shows "Live sessions are off", keeps the feed, and the switch still posts', async () => {
    global.fetch = fixture({ enabled: false, installs: [{ ...OC, enabled: false }], activity: [] })
    render(<Activity />)
    expect(await screen.findByText('Live sessions are off')).toBeTruthy()
    await screen.findAllByRole('img', { name: /^Took / })
    fireEvent.click(screen.getByRole('switch', { name: 'Track live sessions in OpenCode' }))
    await vi.waitFor(() => {
      const post = global.fetch.mock.calls.find((c) => c[1]?.method === 'POST')
      expect(post).toBeTruthy()
      expect(JSON.parse(post[1].body)).toEqual({ enabled: true, host: 'opencode', path: '/h/oc' })
    })
    await act(() => new Promise((r) => setTimeout(r, 0)))
  })
})

// Sessions that are no longer live: dead in the directory, or swept into activity/archive/.
// The server sends them newest first in `ended`; the page lists them under the live ones.
describe('Activity page: ended sessions', () => {
  const now = Date.now() / 1000
  const body = (ended) => ({
    enabled: true,
    activity: [{ session_id: 'live1', title: 'still going', status: 'busy', updated_at: now }],
    ended,
  })
  // The live session is read as a card, so these cases select the list (the garden is the default).
  beforeEach(() => window.history.replaceState(null, '', '#/activity?v=list'))

  it('lists the ended sessions, newest first, each a link to its detail page', async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp(
          body([
            {
              session_id: 'old b',
              title: 'newer one',
              status: 'busy',
              updated_at: now - 60,
              ended: true,
            },
            {
              session_id: 'old_a',
              title: 'older one',
              status: 'idle',
              updated_at: now - 3600,
              ended: true,
            },
          ]),
        ),
      ),
    )
    render(<Activity />)
    const section = (await screen.findByRole('heading', { name: 'Recently ended' })).closest(
      'section',
    )
    const links = within(section).getAllByRole('link')
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '#/activity/old%20b',
      '#/activity/old_a',
    ])
    expect(within(links[0]).getByText('newer one')).toBeTruthy()
    // An ended session is not "working", whatever status its last snapshot carried.
    expect(within(links[0]).getByText('ended')).toBeTruthy()
    expect(within(links[0]).queryByText('working')).toBeNull()
    // The live card stays outside the ended section.
    expect(within(section).queryByText('still going')).toBeNull()
    expect(screen.getByText('still going')).toBeTruthy()
  })

  it('renders no ended section when `ended` is empty', async () => {
    global.fetch = vi.fn(() => Promise.resolve(okResp(body([]))))
    render(<Activity />)
    await screen.findByText('still going')
    expect(screen.queryByRole('heading', { name: 'Recently ended' })).toBeNull()
  })

  // History must not push the feed off the page: past five rows the list folds behind a button.
  it('folds a long ended list to five rows behind "Show all"', async () => {
    const six = [1, 2, 3, 4, 5, 6].map((n) => ({
      session_id: `e${n}`,
      title: `gone ${n}`,
      updated_at: now - n * 60,
      ended: true,
    }))
    global.fetch = vi.fn(() => Promise.resolve(okResp(body(six))))
    render(<Activity />)
    const section = (await screen.findByRole('heading', { name: 'Recently ended' })).closest(
      'section',
    )
    expect(within(section).getAllByRole('link')).toHaveLength(5)
    expect(within(section).queryByText('gone 6')).toBeNull()
    fireEvent.click(within(section).getByRole('button', { name: 'Show all 6' }))
    expect(within(section).getAllByRole('link')).toHaveLength(6)
    expect(within(section).getByRole('button', { name: 'Show fewer' })).toBeTruthy()
  })

  const one = [
    { session_id: 'gone1', title: 'finished', host: 'claude', updated_at: now - 60, ended: true },
  ]
  const heading = () => screen.queryByRole('heading', { name: 'Recently ended' })

  // Nothing ended waits on you: the "Needs you" chip hides the section.
  it('hides the ended section under "Needs you"', async () => {
    global.fetch = vi.fn(() => Promise.resolve(okResp(body(one))))
    render(<Activity />)
    await screen.findByRole('heading', { name: 'Recently ended' })
    fireEvent.click(screen.getByRole('button', { name: 'Needs you' }))
    expect(heading()).toBeNull()
  })

  // Tracking off hides it even if an answer still carries ended sessions.
  it('hides the ended section when tracking is off', async () => {
    global.fetch = vi.fn(() => Promise.resolve(okResp({ ...body(one), enabled: false })))
    render(<Activity />)
    await screen.findByText('Live sessions are off')
    expect(heading()).toBeNull()
  })

  // The host filter narrows the ended rows like the live ones, and offers their hosts.
  it('narrows the ended rows by host', async () => {
    global.fetch = vi.fn(() => Promise.resolve(okResp(body(one))))
    render(<Activity />)
    await screen.findByRole('heading', { name: 'Recently ended' })
    const host = screen.getByLabelText('Host')
    expect([...host.options].map((o) => o.value)).toEqual(['', 'claude'])
    fireEvent.change(host, { target: { value: 'claude' } })
    expect(screen.getByText('finished')).toBeTruthy()
  })

  it('drops the ended rows another host owns', async () => {
    window.history.replaceState(null, '', '#/activity?host=opencode')
    global.fetch = vi.fn(() => Promise.resolve(okResp(body(one))))
    render(<Activity />)
    // The live session carries no host either, so the data has landed once this shows.
    await screen.findByText('No active sessions')
    expect(screen.queryByText('finished')).toBeNull()
    expect(heading()).toBeNull()
  })

  it('never lists a session twice: the live copy wins', async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp(
          body([{ session_id: 'live1', title: 'still going', updated_at: now - 5, ended: true }]),
        ),
      ),
    )
    render(<Activity />)
    await screen.findByText('still going')
    expect(screen.getAllByText('still going')).toHaveLength(1)
    expect(screen.queryByRole('heading', { name: 'Recently ended' })).toBeNull()
  })

  // The garden shows live trees only: no ended section, and no host from an ended session.
  it('lists no ended session in the garden', async () => {
    window.history.replaceState(null, '', '#/activity')
    global.fetch = vi.fn(() => Promise.resolve(okResp(body(one))))
    render(<Activity />)
    await screen.findByRole('link', { name: /^still going/ })
    expect(heading()).toBeNull()
    expect(screen.queryByText('finished')).toBeNull()
    expect([...screen.getByLabelText('Host').options].map((o) => o.value)).toEqual([''])
  })
})

describe('Activity garden switch', () => {
  const live = [
    {
      session_id: 'g1',
      host: 'claude',
      title: 'grow it',
      status: 'busy',
      cwd: '/git/app',
      updated_at: 0,
      turns: 12,
      context: { used: 50000, window: 200000 },
      agents: [{ id: 'a1', type: 'developer', status: 'running', started: 0 }],
      files_all: [{ file: 'a.js', path: 'src/a.js', additions: 1, deletions: 0, by: 'a1' }],
    },
    { session_id: 'g2', host: 'bob', title: 'other host', status: 'idle', cwd: '/git/app' },
  ]

  // The garden is the default view: `#/activity` with no `v` opens it. Choosing the list
  // writes `v=list`; choosing the garden again omits `v`, since a default is never written.
  it('opens on the garden, and keeps a switch to the list in the hash', async () => {
    global.fetch = vi.fn(() => Promise.resolve(okResp({ enabled: true, activity: live })))
    render(<Activity />)
    const tree = await screen.findByRole('link', { name: /^grow it, Claude Code, working/ })
    expect(screen.getByRole('button', { name: 'Garden' }).getAttribute('aria-pressed')).toBe('true')
    expect(tree.getAttribute('href')).toBe('#/activity/g1')
    expect(tree.getAttribute('aria-label')).toMatch(/1 sub-agent running: developer \(1 file\)/)
    expect(tree.querySelector('svg[shape-rendering="crispEdges"] rect')).toBeTruthy()
    expect(document.querySelector('a.act-card')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'List' }))
    expect(window.location.hash).toBe('#/activity?v=list')
    expect(document.querySelector('a.act-card[href="#/activity/g1"]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Garden' }))
    expect(window.location.hash).toBe('#/activity')
  })

  // A tap has no mouseenter before it, so the tap itself reports where the card goes.
  it('opens a tapped pad’s card above its own tree', async () => {
    global.fetch = vi.fn(() => Promise.resolve(okResp({ enabled: true, activity: live })))
    render(<Activity />)
    const tree = await screen.findByRole('link', { name: /^grow it, Claude Code, working/ })
    Object.defineProperty(tree, 'offsetLeft', { value: 120 })
    fireEvent.touchEnd(tree.querySelector('g[data-p="0"]'))
    expect(document.querySelector('.gd-info').style.left).toBe('120px')
  })

  // The list is written next to the filters, in the order f, v, host, project.
  it('writes v=list next to the filters', async () => {
    window.history.replaceState(null, '', '#/activity?f=needs')
    global.fetch = vi.fn(() => Promise.resolve(okResp({ enabled: true, activity: live })))
    render(<Activity />)
    fireEvent.click(screen.getByRole('button', { name: 'List' }))
    expect(window.location.hash).toBe('#/activity?f=needs&v=list')
    await act(async () => {})
  })

  // Links written before the garden became the default carry `v=garden`; they still open it.
  it('still opens the garden from a link that carries v=garden', async () => {
    window.history.replaceState(null, '', '#/activity?v=garden')
    global.fetch = vi.fn(() => Promise.resolve(okResp({ enabled: true, activity: live })))
    render(<Activity />)
    expect(await screen.findByRole('link', { name: /^grow it, Claude Code, working/ })).toBeTruthy()
    expect(document.querySelector('a.act-card')).toBeNull()
  })

  it('applies the filters to the garden', async () => {
    window.history.replaceState(null, '', '#/activity?v=garden&host=bob')
    global.fetch = vi.fn(() => Promise.resolve(okResp({ enabled: true, activity: live })))
    render(<Activity />)
    expect(await screen.findByRole('link', { name: /^other host, BOB \(IBM\), idle/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /^grow it/ })).toBeNull()
  })

  // One plank per project shelf, under a brass plate naming it; every tree keeps its accessible
  // name, and its caption says the title, the install, the status word, turns and context.
  const three = [
    ...live,
    { session_id: 'g3', host: 'claude', title: 'asks you', status: 'waiting-input', cwd: '/x/lib' },
    { session_id: 'g4', host: 'claude', title: 'stuck', status: 'blocked', cwd: '/x/lib' },
  ]
  const plates = () => [...document.querySelectorAll('.gd-plate')].map((p) => p.textContent)

  it('stands each shelf on one plank with a plate, and captions every tree', async () => {
    global.fetch = vi.fn(() => Promise.resolve(okResp({ enabled: true, activity: three })))
    render(<Activity />)
    const tree = await screen.findByRole('link', { name: /^grow it, Claude Code, working/ })
    expect(document.querySelectorAll('.gd-plank')).toHaveLength(2)
    expect(plates()).toEqual(['app · 2 sessions', 'lib · 2 sessions'])
    expect(screen.getByRole('heading', { name: 'app · 2 sessions' })).toBeTruthy()
    // The caption: the full title also as its tooltip, the install chip, the green status pill,
    // and "<turns> turns · <context>%" (50 000 of 200 000 is 25 %).
    expect(within(tree).getByText('grow it').getAttribute('title')).toBe('grow it')
    expect(within(tree).getByTitle('The install this session runs in').textContent).toBe(
      'Claude Code',
    )
    expect(within(tree).getByText('working').className).toBe('badge ok')
    expect(within(tree).getByText('12 turns · 25%')).toBeTruthy()
    // Needs you is amber, idle grey; an unknown context leaves only the turns.
    const asks = screen.getByRole('link', { name: /^asks you, Claude Code, your move/ })
    expect(within(asks).getByText('your move').className).toBe('badge warn')
    const stuck = screen.getByRole('link', { name: /^stuck, Claude Code, blocked/ })
    expect(within(stuck).getByText('blocked').className).toBe('badge bad')
    const idle = screen.getByRole('link', { name: /^other host, BOB \(IBM\), idle/ })
    expect(within(idle).getByText('idle').className).toBe('badge ')
    expect(within(idle).getByText('0 turns')).toBeTruthy()
    // The old floating label is gone.
    expect(document.querySelector('.gd-label')).toBeNull()
  })

  // A plank holds as many 224 px trees (24 px apart, 16 px padding) as the shelf's width allows;
  // unmeasured, the whole shelf stands on one plank.
  it('fits the trees a shelf width allows on each plank', () => {
    expect(perRow(0, 5)).toBe(5)
    expect(perRow(375, 3)).toBe(1)
    expect(perRow(520, 3)).toBe(2)
    expect(perRow(1000, 9)).toBe(4)
  })

  // Folding the rail changes the shelf's width with no window resize: the observer re-counts.
  it('re-counts the planks when the observer reports a new width', async () => {
    // One observer per shelf: the width change reaches each.
    const fired = []
    const RO = vi.fn(function (cb) {
      fired.push(cb)
      this.observe = vi.fn()
      this.disconnect = vi.fn()
    })
    vi.stubGlobal('ResizeObserver', RO)
    let w = 1200
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => w,
    })
    try {
      global.fetch = vi.fn(() => Promise.resolve(okResp({ enabled: true, activity: three })))
      render(<Activity />)
      await screen.findByRole('link', { name: /^grow it/ })
      expect(document.querySelectorAll('.gd-plank')).toHaveLength(2)
      w = 343
      act(() => fired.forEach((cb) => cb([])))
      expect(document.querySelectorAll('.gd-plank')).toHaveLength(4)
    } finally {
      delete HTMLElement.prototype.clientWidth
      vi.unstubAllGlobals()
    }
  })

  it('stacks the planks of a narrow shelf, the plate on the first only', async () => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 343,
    })
    try {
      global.fetch = vi.fn(() => Promise.resolve(okResp({ enabled: true, activity: three })))
      render(<Activity />)
      await screen.findByRole('link', { name: /^grow it/ })
      expect(document.querySelectorAll('.gd-plank')).toHaveLength(4)
      expect(plates()).toEqual(['app · 2 sessions', 'lib · 2 sessions'])
      const app = screen.getByRole('region', { name: 'app shelf' })
      expect(app.querySelectorAll('.gd-row')).toHaveLength(2)
    } finally {
      delete HTMLElement.prototype.clientWidth
    }
  })
})

// D2: one garden over every active install. Each card carries the `install` it was read from;
// `installs[]` names them. The chip shows the host (and the scope when a host has two installs),
// the link names the install, and each install has its own tracking switch.
describe('Activity across installs', () => {
  const CL = {
    install: 'claude:global:/h/cl',
    host: 'claude',
    scope: 'global',
    path: '/h/cl',
    enabled: true,
  }
  const card = (install, sid, title) => ({
    session_id: sid,
    install,
    title,
    status: 'busy',
    cwd: '/git/app',
    updated_at: 0,
  })
  beforeEach(() => window.history.replaceState(null, '', '#/activity?v=list'))

  it('puts a host chip on each card, and links each to its own install', async () => {
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp({
          enabled: true,
          installs: [OC, CL],
          activity: [
            card(OC.install, 's1', 'from opencode'),
            card(CL.install, 's1', 'from claude'),
          ],
        }),
      ),
    )
    render(<Activity />)
    const oc = (await screen.findByText('from opencode')).closest('a')
    const cl = screen.getByText('from claude').closest('a')
    expect(within(oc).getByTitle('The install this session runs in').textContent).toBe('OpenCode')
    expect(within(cl).getByTitle('The install this session runs in').textContent).toBe(
      'Claude Code',
    )
    // One id in two installs: two cards, each linking to the install that holds it.
    expect(oc.getAttribute('href')).toBe('#/activity/s1?host=opencode&path=%2Fh%2Foc')
    expect(cl.getAttribute('href')).toBe('#/activity/s1?host=claude&path=%2Fh%2Fcl')
  })

  it('names the scope in the chip when a host has two installs', async () => {
    const proj = { ...CL, install: 'claude:project:/w/app', scope: 'project', path: '/w/app' }
    global.fetch = vi.fn(() =>
      Promise.resolve(
        okResp({
          enabled: true,
          installs: [CL, proj],
          activity: [card(CL.install, 'a', 'global one'), card(proj.install, 'b', 'project one')],
        }),
      ),
    )
    render(<Activity />)
    const chip = (t) =>
      within(screen.getByText(t).closest('a')).getByTitle('The install this session runs in')
        .textContent
    await screen.findByText('global one')
    expect(chip('global one')).toBe('Claude Code · global')
    expect(chip('project one')).toBe('Claude Code · project')
  })

  // One session both installs recorded is one card (`installs` lists both): turning one install
  // off keeps the card, now shown from the other install.
  it('keeps a card the other install also saw when one install is turned off', async () => {
    const both = {
      ...card(CL.install, 's', 'seen twice'),
      installs: [CL.install, OC.install],
    }
    global.fetch = vi.fn((url, opts) =>
      Promise.resolve(
        okResp(
          opts?.method === 'POST'
            ? { ok: true, enabled: false }
            : { enabled: true, installs: [OC, CL], activity: [both] },
        ),
      ),
    )
    render(<Activity />)
    await screen.findByText('seen twice')
    await act(() => new Promise((r) => setTimeout(r, 0)))
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Track live sessions in Claude Code' }))
    })
    await vi.waitFor(() =>
      expect(screen.getByText('seen twice').closest('a').getAttribute('href')).toBe(
        '#/activity/s?host=opencode&path=%2Fh%2Foc',
      ),
    )
    await act(() => new Promise((r) => setTimeout(r, 0)))
  })

  it('has one switch per install, and flipping one leaves the other on', async () => {
    global.fetch = vi.fn((url, opts) =>
      Promise.resolve(
        okResp(
          opts?.method === 'POST'
            ? { ok: true, enabled: false }
            : {
                enabled: true,
                installs: [OC, CL],
                activity: [card(OC.install, 'o', 'oc work'), card(CL.install, 'c', 'cl work')],
              },
        ),
      ),
    )
    render(<Activity />)
    await screen.findByText('cl work')
    await act(() => new Promise((r) => setTimeout(r, 0)))
    const ocSw = screen.getByRole('switch', { name: 'Track live sessions in OpenCode' })
    const clSw = screen.getByRole('switch', { name: 'Track live sessions in Claude Code' })
    expect([ocSw, clSw].map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'true'])
    await act(async () => {
      fireEvent.click(clSw)
    })
    await vi.waitFor(() => {
      const post = global.fetch.mock.calls.find((c) => c[1]?.method === 'POST')
      expect(JSON.parse(post[1].body)).toEqual({ enabled: false, host: 'claude', path: '/h/cl' })
      expect(clSw.getAttribute('aria-checked')).toBe('false')
    })
    expect(ocSw.getAttribute('aria-checked')).toBe('true')
    await act(() => new Promise((r) => setTimeout(r, 0)))
    expect(screen.queryByText('cl work')).toBeNull()
    expect(screen.getByText('oc work')).toBeTruthy()
  })
})
