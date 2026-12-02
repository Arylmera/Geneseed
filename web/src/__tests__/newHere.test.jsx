import React from 'react'
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../api/index.js', () => ({ api: { docs: vi.fn() } }))

import { NewHere } from '../pages/Overview/index.jsx'
import { ViewLevelProvider } from '../hooks/useViewLevel.jsx'
import { api } from '../api/index.js'

// The Overview's "New here?" card: progress over the understand pages read so far, a
// button to the first unread one ("Start" before any is read, "Continue · step N" after),
// and a × that hides it for good. Every page read hides it too.
const PAGES = ['harness', 'machine', 'day', 'enforced'].map((id) => ({ id, title: id }))
const SEEN = 'geneseed-understand-seen'
const DISMISSED = 'geneseed-newhere-dismissed'

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  api.docs.mockResolvedValue({
    groups: [
      { id: 'understand', label: 'Understand', pages: PAGES },
      { id: 'guides', label: 'Guides', pages: [{ id: 'install', title: 'Install' }] },
    ],
  })
})

const dots = (c) => [...c.querySelectorAll('.newhere-dots i')].map((i) => i.className)

describe('NewHere', () => {
  it('starts at step 1 when nothing is read', async () => {
    render(<NewHere harness="claude" />)
    const btn = await screen.findByText('Start')
    expect(btn.getAttribute('href')).toBe('#/docs/harness')
    expect(api.docs).toHaveBeenCalledWith('claude')
  })

  it('continues at the first unread page, with progress', async () => {
    localStorage.setItem(SEEN, JSON.stringify(['harness', 'machine']))
    const { container } = render(<NewHere harness="claude" />)
    const btn = await screen.findByText('Continue · step 3')
    expect(btn.getAttribute('href')).toBe('#/docs/day')
    expect(dots(container)).toEqual(['f', 'f', '', ''])
  })

  it('dismisses for good', async () => {
    const { container } = render(<NewHere harness="claude" />)
    fireEvent.click(await screen.findByLabelText('Dismiss'))
    await act(async () => {})
    expect(localStorage.getItem(DISMISSED)).toBe('1')
    expect(container.innerHTML).toBe('')
  })

  it('stays hidden once dismissed, without fetching', async () => {
    localStorage.setItem(DISMISSED, '1')
    const { container } = render(<NewHere harness="claude" />)
    await act(async () => {})
    expect(container.innerHTML).toBe('')
    expect(api.docs).not.toHaveBeenCalled()
  })

  it('hides once every understand page is read', async () => {
    localStorage.setItem(SEEN, JSON.stringify(PAGES.map((p) => p.id)))
    const { container } = render(<NewHere harness="claude" />)
    await waitFor(() => expect(api.docs).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(container.innerHTML).toBe('')
  })

  it.each([
    ['essentials', 'Essentials'],
    ['standard', 'Standard'],
  ])('names the %s view below Power', async (id, label) => {
    localStorage.setItem('geneseed-view-level', id)
    render(
      <ViewLevelProvider>
        <NewHere harness="claude" />
      </ViewLevelProvider>,
    )
    expect(await screen.findByText(`Showing the ${label} view — more in Appearance.`)).toBeTruthy()
  })

  it('says nothing about the view at Power', async () => {
    localStorage.setItem('geneseed-view-level', 'power')
    render(
      <ViewLevelProvider>
        <NewHere harness="claude" />
      </ViewLevelProvider>,
    )
    await screen.findByText('Start')
    expect(screen.queryByText(/Showing the/)).toBeNull()
  })

  it('still renders and dismisses when localStorage throws', async () => {
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    try {
      const { container } = render(<NewHere harness="claude" />)
      fireEvent.click(await screen.findByLabelText('Dismiss'))
      await act(async () => {})
      expect(container.innerHTML).toBe('')
    } finally {
      getSpy.mockRestore()
      setSpy.mockRestore()
    }
  })
})
