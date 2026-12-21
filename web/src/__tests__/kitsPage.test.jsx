import React from 'react'
import { act, cleanup, render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../api/index.js', () => ({ api: { kits: vi.fn(), catalog: vi.fn() } }))

import Kits from '../pages/Kits.jsx'
import { ConfirmContext } from '../hooks/useConfirm.jsx'
import { StagingProvider } from '../hooks/useStaging.jsx'
import { api } from '../api/index.js'

const kit = (name, over = {}) => ({
  name,
  description: `${name} skills`,
  skills: ['spring-boot-tdd', 'jpa'],
  agents: ['spring-reviewer'],
  rules: '# Rules\n\nPrefer constructor injection.',
  rulesWordBudget: 400,
  banned: [],
  credits: [
    {
      key: 'up',
      repo: 'acme/spring-kit',
      author: 'Acme',
      license: 'MIT',
      commit: 'abcdef1234567',
      compareUrl: 'https://github.com/acme/spring-kit/compare/abcdef1...main',
    },
  ],
  ...over,
})
const row = (over) => ({
  id: 'claude:global:C:/c',
  host: 'claude',
  scope: 'global',
  path: 'C:/c',
  state: 'active',
  kits: [],
  keptKitFiles: null,
  editable: true,
  reason: null,
  ...over,
})
const PROJECT = { id: 'claude:project:/p', scope: 'project', path: '/p' }
const APPLY_PROJECT = { name: 'Apply kits for p · Claude Code' }
// The bar's Apply is named by its visible text, which counts the installs it rebuilds.
const BAR_APPLY = (n) => ({ name: `Apply and rebuild ${n === 1 ? '1 install' : `${n} installs`}` })

const mount = async (
  data,
  item,
  yes = true,
  listed = ['spring-boot-tdd', 'jpa', 'spring-reviewer'],
) => {
  api.kits.mockResolvedValue(data)
  api.catalog.mockImplementation(async (s) => ({
    items: listed.map((name) => ({ name })),
    section: s,
  }))
  const confirm = vi.fn(async () => yes)
  const onAction = vi.fn()
  await act(async () => {
    render(
      <ConfirmContext.Provider value={confirm}>
        <Kits item={item} onAction={onAction} dataRev={0} />
      </ConfirmContext.Provider>,
    )
  })
  return { confirm, onAction }
}
const h2 = (name) => screen.getByRole('heading', { level: 2, name })

describe('Kits page', () => {
  beforeEach(() => vi.clearAllMocks())

  // The gallery: a card per kit, in the payload's order, its heading opening the kit's page.
  it('shows a card per kit with counts, licence, credit and where it is on', async () => {
    await mount({
      kits: [kit('spring-boot'), kit('other', { credits: [], agents: [] })],
      installs: [row({ kits: ['spring-boot'] }), row(PROJECT)],
    })
    expect(screen.getByText('2 kits · 2 installs')).toBeTruthy()
    const cards = screen.getAllByRole('article')
    expect(cards.map((c) => c.querySelector('h2 a').getAttribute('href'))).toEqual([
      '#/kits/spring-boot',
      '#/kits/other',
    ])
    const [spring, other] = cards
    // The bars share one scale: the largest member count across kits (2 skills here).
    expect(spring.querySelector('[aria-label^="Skills"]').getAttribute('aria-label')).toBe(
      'Skills: 2 of 2',
    )
    expect(spring.querySelector('[aria-label^="Agents"]').getAttribute('aria-label')).toBe(
      'Agents: 1 of 2',
    )
    expect(spring.textContent).toContain('MIT')
    expect(screen.getByRole('link', { name: 'acme/spring-kit' }).getAttribute('href')).toBe(
      'https://github.com/acme/spring-kit',
    )
    expect(spring.textContent).toContain('on in 1 of 2 installs')
    expect(spring.querySelector('[role="img"].kit-dots').getAttribute('aria-label')).toBe(
      'Claude Code · global: on, p · Claude Code: off',
    )
    // No credits: no "Adapted from" line.
    expect(other.textContent).not.toContain('Adapted from')
    // No agents: the count says 0, no stray "None." under it.
    expect(other.textContent).not.toContain('None.')
  })

  it('opens the routed kit on its own page, with a way back', async () => {
    await mount({ kits: [kit('a'), kit('b')], installs: [] }, 'b')
    expect(h2('b')).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 2, name: 'a' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Kits' }).getAttribute('href')).toBe('#/kits')
  })

  // The matrix stages; the bar applies it.
  it('stages a switch in the matrix, shows it everywhere, and applies it from the bar', async () => {
    const { confirm, onAction } = await mount({
      kits: [kit('spring-boot'), kit('other')],
      installs: [row({ kits: ['other'] }), row(PROJECT)],
    })
    expect(screen.getAllByRole('switch')).toHaveLength(4)
    expect(screen.getByText('No staged changes')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Apply and rebuild' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('switch', { name: 'spring-boot for p · Claude Code' }))
    expect(screen.getByText('staged on')).toBeTruthy()
    expect(screen.getByText('+ spring-boot')).toBeTruthy()
    expect(screen.getByText('1 change on 1 install')).toBeTruthy()
    expect(screen.getAllByRole('article')[0].textContent).toContain('· 1 staged')
    const bar = screen.getByRole('region', { name: 'Staged changes' })
    expect(bar.textContent).toContain('p · Claude Code: turn on spring-boot')
    await act(async () => fireEvent.click(screen.getByRole('button', BAR_APPLY(1))))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0][0]).toContain('with kits: spring-boot?')
    expect(onAction).toHaveBeenCalledWith('install', {
      host: 'claude',
      path: '/p',
      kits: ['spring-boot'],
    })
  })

  it('Discard drops the staged switches of every install', async () => {
    await mount({ kits: [kit('spring-boot')], installs: [row(), row(PROJECT)] })
    const sw = screen.getByRole('switch', { name: 'spring-boot for p · Claude Code' })
    const sw2 = screen.getByRole('switch', { name: 'spring-boot for Claude Code · global' })
    fireEvent.click(sw)
    fireEvent.click(sw2)
    expect(sw.checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Discard staged kits' }))
    expect(sw.checked).toBe(false)
    expect(sw2.checked).toBe(false)
    expect(screen.getByText('No staged changes')).toBeTruthy()
    expect(screen.queryByText('staged on')).toBeNull()
  })

  // The bar names every staged install, and one click with ONE confirm queues them all.
  it('with two installs staged, the bar names both and one confirm covers both', async () => {
    const { confirm, onAction } = await mount({
      kits: [kit('spring-boot')],
      installs: [row(), row(PROJECT)],
    })
    fireEvent.click(screen.getByRole('switch', { name: 'spring-boot for p · Claude Code' }))
    fireEvent.click(screen.getByRole('switch', { name: 'spring-boot for Claude Code · global' }))
    expect(screen.getByText('2 changes on 2 installs')).toBeTruthy()
    const bar = screen.getByRole('region', { name: 'Staged changes' })
    expect(bar.textContent).toContain(
      'Claude Code · global: turn on spring-boot · p · Claude Code: turn on spring-boot',
    )
    await act(async () => fireEvent.click(screen.getByRole('button', BAR_APPLY(2))))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0][0]).toBe(
      'Rebuild 2 installs, one after another? Claude Code · global with kits: spring-boot; ' +
        'p · Claude Code with kits: spring-boot. Members of kits turned off are removed; files ' +
        'you edited are kept. A failed rebuild stops the rest, which stay staged. A rebuild that ' +
        'restarts the server reloads the console and stops the rest there.',
    )
    // The first goes at once; the second waits for that job to end (this mount has no provider
    // feeding job events, so it never does).
    expect(onAction.mock.calls).toEqual([
      ['install', { host: 'claude', path: 'C:/c', kits: ['spring-boot'] }],
    ])
  })

  // The user report (2026-12-21): council turned off on three installs took three clicks.
  // Now one click and one confirm queue all three. The App-level store drives the queue (App
  // hands its job runner to the provider), so each rebuild goes only after the one before it
  // ENDED and the store's own refetch of the kits landed, on whatever page is shown.
  describe('one Apply rebuilds every staged install, one job at a time', () => {
    const IDS = ['opencode:global:O', 'claude:global:C', 'antigravity:global:A']
    const HOSTS = ['opencode', 'claude', 'antigravity']
    // The server's state: the installs already rebuilt. Every fetch sends a fresh payload.
    let off
    const payload = () => ({
      kits: [kit('council')],
      installs: IDS.map((id, i) =>
        row({ id, host: HOSTS[i], path: id.slice(-1), kits: off.includes(id) ? [] : ['council'] }),
      ),
    })
    const call = (i) => ['install', { host: HOSTS[i], path: IDS[i].slice(-1), kits: [] }]

    let view, confirm, onAction, onError, rev
    const page = () => <Kits onAction={onAction} dataRev={rev} />
    const ui = (activeId, finish, child = page()) => (
      <ConfirmContext.Provider value={confirm}>
        <StagingProvider activeId={activeId} finish={finish} onAction={onAction} onError={onError}>
          {child}
        </StagingProvider>
      </ConfirmContext.Provider>
    )
    const show = (activeId, finish, child) =>
      act(async () => view.rerender(ui(activeId, finish, child)))
    // Job `i` ends with `status`; App bumps dataRev with it, so the page refetches too.
    const end = async (i, status, child) => {
      if (status === 'done') off.push(IDS[i])
      rev += 1
      await show(null, { status, at: rev }, child)
    }
    const barText = () => screen.getByRole('region', { name: 'Staged changes' }).textContent

    beforeEach(async () => {
      off = []
      rev = 0
      confirm = vi.fn(async () => true)
      onError = vi.fn()
      let n = 0
      onAction = vi.fn(async () => `job-${++n}`)
      api.kits.mockImplementation(async () => payload())
      api.catalog.mockResolvedValue({ items: [] })
      await act(async () => {
        view = render(ui(null, null))
      })
      for (const who of ['OpenCode · global', 'Claude Code · global', 'Antigravity · global'])
        fireEvent.click(screen.getByRole('switch', { name: `council for ${who}` }))
      await act(async () => fireEvent.click(screen.getByRole('button', BAR_APPLY(3))))
    })

    it('rebuilds all three after one click and one confirm, in order', async () => {
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(confirm.mock.calls[0][0]).toContain(
        'Rebuild 3 installs, one after another? OpenCode · global with kits: none; ' +
          'Claude Code · global with kits: none; Antigravity · global with kits: none.',
      )
      expect(onAction.mock.calls).toEqual([call(0)])
      await show('job-1', null)
      expect(screen.getByRole('button', { name: 'Rebuilding 1 of 3' }).disabled).toBe(true)
      expect(barText()).toContain('OpenCode · global: Rebuilding…')
      expect(barText()).toContain('Claude Code · global: Queued for rebuild')
      // The job ended, but the store's refetch has not landed: nothing new is sent.
      // Every fetch (the page's and the store's) waits on `land`.
      let land
      const held = new Promise((r) => (land = r))
      api.kits.mockImplementation(() => held.then(payload))
      await end(0, 'done')
      expect(onAction).toHaveBeenCalledTimes(1)
      await act(async () => land())
      expect(onAction.mock.calls).toEqual([call(0), call(1)])
      await show('job-2', null)
      expect(screen.getByRole('button', { name: 'Rebuilding 2 of 3' })).toBeTruthy()
      await end(1, 'done')
      expect(onAction.mock.calls).toEqual([call(0), call(1), call(2)])
      await show('job-3', null)
      await end(2, 'done')
      expect(onAction).toHaveBeenCalledTimes(3)
      expect(screen.getByText('No staged changes')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Apply and rebuild' }).disabled).toBe(true)
    })

    // The queue is App's, not the page's: leaving the Kits page mid-queue does not stall it.
    it('keeps going after the Kits page is left', async () => {
      const elsewhere = <p>Another page</p>
      await show('job-1', null, elsewhere)
      expect(screen.queryByRole('region', { name: 'Staged changes' })).toBeNull()
      await end(0, 'done', elsewhere)
      expect(onAction.mock.calls).toEqual([call(0), call(1)])
      await show('job-2', null, elsewhere)
      await end(1, 'done', elsewhere)
      expect(onAction.mock.calls).toEqual([call(0), call(1), call(2)])
    })

    it('a failed rebuild stops the queue; the failed install says so, the rest stay staged', async () => {
      await show('job-1', null)
      await end(0, 'done')
      expect(onAction.mock.calls).toEqual([call(0), call(1)])
      await show('job-2', null)
      await end(1, 'failed')
      await show(null, null)
      expect(onAction.mock.calls).toEqual([call(0), call(1)])
      expect(barText()).toContain('Claude Code · global: Last rebuild failed — see console')
      expect(barText()).toContain('Antigravity · global: turn off council')
      expect(screen.getByText('2 changes on 2 installs')).toBeTruthy()
      // Both can go again, in one more click.
      expect(screen.getByRole('button', BAR_APPLY(2)).disabled).toBe(false)
    })

    // An install whose kits moved under the queue (the CLI, another tab) is not rebuilt from
    // the set confirmed against its old kits; the next one goes in its place.
    it('skips an install whose kits changed since the confirm', async () => {
      await show('job-1', null)
      off.push(IDS[1])
      await end(0, 'done')
      expect(onAction.mock.calls).toEqual([call(0), call(2)])
    })
    // Every head left is judged on the same refetch: two installs that moved are both skipped,
    // neither rebuilt from the set confirmed against their old kits, and the bar names them.
    it('skips every install that moved, not only the next one', async () => {
      await show('job-1', null)
      off.push(IDS[1], IDS[2])
      await end(0, 'done')
      await show(null, null)
      expect(onAction.mock.calls).toEqual([call(0)])
      expect(screen.getByRole('button', { name: 'Apply and rebuild' })).toBeTruthy()
      expect(barText()).toContain(
        'Skipped, kits changed since the confirm: Claude Code · global, Antigravity · global',
      )
    })

    // Stopped: Apply offers the staged installs again, and Discard is back. How many depends on
    // whether the page's own refetch landed, so the name is matched on its prefix.
    const stopped = () => {
      expect(screen.getByRole('button', { name: /^Apply and rebuild \d/ }).disabled).toBe(false)
      expect(screen.getByRole('button', { name: 'Discard staged kits' }).disabled).toBe(false)
    }

    it('a refetch that fails stops the queue and says why', async () => {
      await show('job-1', null)
      api.kits.mockImplementation(async () => {
        throw new Error('offline')
      })
      await end(0, 'done')
      expect(onAction.mock.calls).toEqual([call(0)])
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError.mock.calls[0][0].message).toBe(
        'Kit rebuilds stopped: the kits could not be refetched (offline). ' +
          'The installs not rebuilt stay staged.',
      )
      stopped()
    })

    it('a runner that throws once the head is sent does not leave the queue stuck', async () => {
      await show('job-1', null)
      onAction.mockRejectedValueOnce(new Error('boom'))
      await end(0, 'done')
      expect(onAction.mock.calls).toEqual([call(0), call(1)])
      expect(onError.mock.calls[0][0].message).toBe(
        'Kit rebuilds stopped: the rebuild of claude did not start (boom). ' +
          'The installs not rebuilt stay staged.',
      )
      expect(barText()).toContain('Claude Code · global: Last rebuild failed — see console')
      stopped()
    })

    // A rebuild that restarts the server ends with no `finish`: the console reloads instead.
    // The queue must stop there, not sit in 'sent' with Apply and Discard off.
    it('a job that ends with no finish event stops the queue', async () => {
      await show('job-1', null)
      off.push(IDS[0])
      await show(null, null)
      expect(onAction.mock.calls).toEqual([call(0)])
      stopped()
    })

    it('a refused job marks its install failed and stops the queue', async () => {
      await show('job-1', null)
      onAction.mockResolvedValueOnce(undefined)
      await end(0, 'done')
      expect(onAction.mock.calls).toEqual([call(0), call(1)])
      expect(barText()).toContain('Claude Code · global: Last rebuild failed — see console')
      stopped()
    })

    it('a cancelled job stops the queue', async () => {
      await show('job-1', null)
      await end(0, 'cancelled')
      await show(null, null)
      expect(onAction.mock.calls).toEqual([call(0)])
      expect(barText()).toContain('OpenCode · global: Last rebuild failed — see console')
      expect(screen.getByRole('button', BAR_APPLY(3)).disabled).toBe(false)
    })
  })

  // The server runs one job at a time, so while ANY job runs (another install's rebuild, a
  // doctor) every Apply waits and says why: a click would only meet a 409.
  it('while another job runs, every Apply is disabled and says why', async () => {
    api.kits.mockResolvedValue({ kits: [kit('spring-boot')], installs: [row(), row(PROJECT)] })
    api.catalog.mockResolvedValue({ items: [] })
    await act(async () => {
      render(
        <ConfirmContext.Provider value={async () => true}>
          <StagingProvider activeId="job-9" finish={null}>
            <Kits item="spring-boot" onAction={vi.fn()} dataRev={0} />
          </StagingProvider>
        </ConfirmContext.Provider>,
      )
    })
    fireEvent.click(screen.getByRole('switch', { name: 'spring-boot for p · Claude Code' }))
    const btn = screen.getByRole('button', APPLY_PROJECT)
    expect(btn.disabled).toBe(true)
    expect(btn.title).toBe('A job is running')
    expect(screen.getByText('turn on spring-boot')).toBeTruthy()
  })

  it('while another job runs, the staged bar’s Apply is disabled too', async () => {
    api.kits.mockResolvedValue({ kits: [kit('spring-boot')], installs: [row()] })
    api.catalog.mockResolvedValue({ items: [] })
    await act(async () => {
      render(
        <ConfirmContext.Provider value={async () => true}>
          <StagingProvider activeId="job-9" finish={null}>
            <Kits onAction={vi.fn()} dataRev={0} />
          </StagingProvider>
        </ConfirmContext.Provider>,
      )
    })
    fireEvent.click(screen.getByRole('switch', { name: 'spring-boot for Claude Code · global' }))
    const btn = screen.getByRole('button', BAR_APPLY(1))
    expect(btn.disabled).toBe(true)
    expect(btn.title).toBe('A job is running')
  })

  it('a locked install cannot be switched in the matrix and says why', async () => {
    await mount({
      kits: [kit('spring-boot')],
      installs: [row({ state: 'disabled', editable: false, reason: 'reactivate it first' })],
    })
    expect(screen.getByRole('switch').disabled).toBe(true)
    expect(screen.getByText('reactivate it first')).toBeTruthy()
  })

  it('the detail renders rules, links skills and agents to the Library, credits upstream', async () => {
    await mount({ kits: [kit('a'), kit('b')], installs: [] }, 'b')
    expect(h2('b')).toBeTruthy()
    expect(screen.getByText('Prefer constructor injection.')).toBeTruthy()
    expect(screen.getByText('spring-boot-tdd').getAttribute('href')).toBe(
      '#/item/skill/spring-boot-tdd',
    )
    expect(screen.getByText('spring-reviewer').getAttribute('href')).toBe(
      '#/item/agent/spring-reviewer',
    )
    expect(screen.getByText('@ abcdef1')).toBeTruthy()
    expect(screen.getByText('compare').getAttribute('href')).toContain('/compare/')
  })

  it('switches the kit per install through the shared confirm and install job', async () => {
    const { confirm, onAction } = await mount(
      { kits: [kit('spring-boot')], installs: [row({ kits: ['other'] }), row(PROJECT)] },
      'spring-boot',
    )
    expect(screen.getByRole('button', APPLY_PROJECT).disabled).toBe(true)
    fireEvent.click(screen.getByRole('switch', { name: 'spring-boot for p · Claude Code' }))
    expect(screen.getByText('turn on spring-boot')).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', APPLY_PROJECT)))
    expect(confirm.mock.calls[0][0]).toContain('with kits: spring-boot?')
    expect(onAction).toHaveBeenCalledWith('install', {
      host: 'claude',
      path: '/p',
      kits: ['spring-boot'],
    })
  })

  it('names "none" in the confirm when the last kit is switched off', async () => {
    const { confirm } = await mount(
      { kits: [kit('spring-boot')], installs: [row({ kits: ['spring-boot'] })] },
      'spring-boot',
    )
    fireEvent.click(screen.getByRole('switch'))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Apply kits for / })))
    expect(confirm.mock.calls[0][0]).toContain('with kits: none?')
  })

  // The matrix is the kits' one home, so it carries what an inactive kit left behind.
  it('names the files an inactive kit left, under their install', async () => {
    await mount({
      kits: [kit('spring-boot')],
      installs: [row({ keptKitFiles: { 'spring-boot': ['agents/y.md'] } })],
    })
    expect(screen.getByText(/kept from inactive kit spring-boot: agents\/y\.md/)).toBeTruthy()
  })

  it('a locked install cannot be switched and says why', async () => {
    await mount(
      {
        kits: [kit('spring-boot')],
        installs: [row({ state: 'disabled', editable: false, reason: 'reactivate it first' })],
      },
      'spring-boot',
    )
    expect(screen.getByRole('switch').disabled).toBe(true)
    expect(screen.getByText('reactivate it first')).toBeTruthy()
  })

  it('an unknown kit says so, with a way back, and opens no other kit', async () => {
    await mount({ kits: [kit('a')], installs: [row()] }, 'nope')
    expect(screen.getByText('No such kit')).toBeTruthy()
    expect(screen.getByText('Back to all kits').getAttribute('href')).toBe('#/kits')
    expect(screen.queryByRole('switch')).toBeNull()
    expect(document.querySelector('.kit-card')).toBeNull()
  })

  it('lists banned APIs, and nothing when there are none', async () => {
    await mount({ kits: [kit('a', { banned: ['java.util.Date'] })], installs: [] }, 'a')
    expect(screen.getByLabelText('Banned APIs').textContent).toBe('java.util.Date')
  })

  it('hides the banned section when empty', async () => {
    await mount({ kits: [kit('a')], installs: [] }, 'a')
    expect(screen.getByText('Prefer constructor injection.')).toBeTruthy()
    expect(screen.queryByText('Banned APIs')).toBeNull()
  })

  it('links only the members the catalog lists; the rest are plain text with a reason', async () => {
    await mount({ kits: [kit('a')], installs: [] }, 'a', true, ['jpa'])
    expect(screen.getByText('jpa').getAttribute('href')).toBe('#/item/skill/jpa')
    const off = screen.getByText('spring-reviewer')
    expect(off.getAttribute('href')).toBeNull()
    expect(off.getAttribute('title')).toBe('Installed when this kit is on')
  })

  // A member the catalog does not list has no Library link, but a kit that IS on for another
  // install has its members installed there: the chip must not say "installed when on".
  it('a member of a kit on for another install is not called "installed when on"', async () => {
    await mount({ kits: [kit('a')], installs: [row({ kits: ['a'] })] }, 'a', true, ['jpa'])
    const off = screen.getByText('spring-reviewer')
    expect(off.getAttribute('href')).toBeNull()
    expect(off.getAttribute('title')).toBe('On in 1 of 1 install')
  })

  it('copes with a backend that sends no credits or rules', async () => {
    await mount(
      {
        kits: [{ name: 'bare', description: 'd', skills: [], agents: [] }],
        installs: [],
      },
      'bare',
    )
    expect(h2('bare')).toBeTruthy()
    expect(screen.queryByText('Upstream')).toBeNull()
  })

  it('shows the error, not rows, when the payload carries one', async () => {
    await mount({ kits: [], installs: [], error: 'bad kit manifest' })
    expect(screen.queryByText('This Geneseed ships no kit.')).toBeNull()
    expect(screen.getByText(/bad kit manifest/)).toBeTruthy()
  })

  // Several kits can credit the same upstream: the link says which commit it compares.
  it('names the compare link by repo and commit', async () => {
    await mount({ kits: [kit('a')], installs: [] }, 'a')
    expect(screen.getByRole('link', { name: /^Compare acme\/spring-kit @ abcdef1/ })).toBeTruthy()
  })

  // Two installs staged is where a per-install filled Apply would show two.
  it('has at most one filled button, staged or not, on either route', async () => {
    const filled = () =>
      document.querySelectorAll('.btn:not(.ghost):not(.soft):not(.danger-line)').length
    await mount({ kits: [kit('a')], installs: [row(), row(PROJECT)] })
    fireEvent.click(screen.getByRole('switch', { name: 'a for Claude Code · global' }))
    fireEvent.click(screen.getByRole('switch', { name: 'a for p · Claude Code' }))
    expect(filled()).toBe(1)
    cleanup()
    await mount({ kits: [kit('a')], installs: [row(), row(PROJECT)] }, 'a')
    expect(filled()).toBeLessThanOrEqual(1)
  })
})
