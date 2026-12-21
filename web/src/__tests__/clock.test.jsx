// The shared 1 s clock (lib/clock.js) behind every `Elapsed` counter: one interval however many
// counters show, none while the tab is hidden or nothing listens, and a counter that is right
// again the moment the tab comes back. The clock is pinned with fake timers and a fixed
// system time, so each figure below is exact.
import React from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Elapsed } from '../lib/activity.jsx'
import { clockRunning } from '../lib/clock.js'

const T0 = Date.UTC(2026, 11, 21, 10, 0, 0) // a whole second, in ms
let hidden = false

function setHidden(h) {
  hidden = h
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
})

afterEach(() => {
  vi.useRealTimers()
  delete document.hidden
})

const start = T0 / 1000

describe('the shared clock', () => {
  it('runs one interval for any number of counters, and ticks them together', () => {
    const spy = vi.spyOn(globalThis, 'setInterval')
    const { container, unmount } = render(
      <p>
        <span>
          <Elapsed startedAt={start} />
        </span>
        <span>
          <Elapsed startedAt={start - 60} />
        </span>
        <span>
          <Elapsed startedAt={start - 3600} />
        </span>
      </p>,
    )
    expect(spy).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(3000))
    expect([...container.querySelectorAll('span')].map((s) => s.textContent)).toEqual([
      '3s',
      '1m 3s',
      '1h 0m',
    ])
    unmount()
    expect(clockRunning()).toBe(false)
  })

  it('stops while the tab is hidden and is current again the moment it shows', () => {
    const { container, unmount } = render(<Elapsed startedAt={start} />)
    act(() => vi.advanceTimersByTime(2000))
    expect(container.textContent).toBe('2s')

    act(() => setHidden(true))
    expect(clockRunning()).toBe(false)
    act(() => vi.advanceTimersByTime(10_000))
    expect(container.textContent).toBe('2s') // no re-render while nobody sees it

    act(() => setHidden(false))
    expect(clockRunning()).toBe(true)
    expect(container.textContent).toBe('12s') // read at once, not on the next tick
    unmount()
  })

  it('renders the current second first, even long after the last tick', () => {
    const first = render(<Elapsed startedAt={start} />)
    first.unmount()
    vi.setSystemTime(T0 + 42_000)
    // Every value the counter renders, in order: the FIRST is what can paint before the clock
    // subscribes and ticks, and it must not be the second the clock stopped on.
    const seen = []
    const Probe = () => {
      const text = Elapsed({ startedAt: start })
      seen.push(text)
      return text
    }
    const { unmount } = render(<Probe />)
    expect(seen[0]).toBe('42s')
    unmount()
  })
})
