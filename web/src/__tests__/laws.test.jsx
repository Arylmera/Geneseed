import React from 'react'
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The Constitution page had NO component test before this file — its only gate was doctor's
// parity check on its principle table, which knew nothing about what renders. So the claims
// here are the ones a server-side gate structurally cannot make: that all three tiers reach the
// DOM, that a pack which is not built in is visible rather than absent, and that each of the
// three address shapes deep-links to the right row.

vi.mock('../api/index.js', () => ({
  api: { catalog: vi.fn(), item: vi.fn(), rules: vi.fn(() => Promise.resolve(null)) },
}))

// Every confirm answers yes, and the questions a page asked are read off
// `askConfirm.mock.calls` (hooks/useConfirm.jsx; its own dialog is tested in useConfirm.test).
const { askConfirm } = vi.hoisted(() => ({ askConfirm: vi.fn(async () => true) }))
vi.mock('../hooks/useConfirm.jsx', () => ({ useConfirm: () => askConfirm }))
// The confirm is a promise, so the action behind it lands a microtask after the click.
const answered = () => act(async () => {})

import Laws from '../pages/Laws.jsx'
import GateAsks from '../pages/Laws/GateAsks.jsx'
import { api } from '../api/index.js'
import { clearAsyncCache } from '../hooks/useAsync.js'
import { AUTO_APPLY_MS } from '../hooks/useRuleSelection.js'

// The doctrine switches apply on their own once they have been still for AUTO_APPLY_MS: wait that
// out on the real clock, then let the confirm (when one is asked) and the action land.
const autoApplied = async () => {
  await act(() => new Promise((r) => setTimeout(r, AUTO_APPLY_MS + 30)))
  await answered()
  await answered()
}

const ONT = ['telos', 'evidence', 'decisions', 'conduct'].map((id) => ({
  name: `ont:${id}`,
  title: id[0].toUpperCase() + id.slice(1),
  desc: '',
  tier: 'ontology',
}))

const INV = [
  ['I', 'Sealed Secrets', 'security'],
  ['II', 'One Intent, One Act', 'process'],
  ['III', 'Verify Before Asserting', 'verify'],
].map(([num, title, klass]) => ({
  name: num,
  title: `Rule ${num} — ${title}`,
  desc: '',
  klass,
  tier: 'invariant',
}))

/**
 * Three packs covering the three states the doctrine band exists to tell apart:
 *
 *   craft   — built in, with ONE of its three rules excluded (the per-rule axis)
 *   process — built in whole, and it carries the consent gate (`process 5`)
 *   ops     — not built in at all (the greyed pack)
 *
 * ⚠ TWO FLAGS PER ROW, not one. `active` is the RULE's own and `packActive` is its pack's;
 * craft.3 is the pair that can disagree, and reading a pack's state off its first rule (or a
 * rule's off its pack) is exactly the bug that pair is here to catch.
 */
const DOC = [
  [
    'craft',
    'Craft',
    'how code is written',
    true,
    [
      [1, 'Automate Repetition', true],
      [2, 'English Configuration', true],
      [3, 'Documentation in Step', false],
    ],
  ],
  [
    'process',
    'Process',
    'how a task is run',
    true,
    [
      [5, 'Consent Before Push', true],
      [7, 'Codes That Persist', true],
    ],
  ],
  [
    'ops',
    'Ops',
    'how the machine is operated',
    false,
    [
      [1, 'Tool Discovery', false],
      [2, 'Commands Must Return', false],
    ],
  ],
].flatMap(([pack, packTitle, packDesc, packActive, rules]) =>
  rules.map(([n, title, active]) => ({
    name: `${pack}.${n}`,
    title: `Doctrine ${pack} ${n} — ${title}`,
    desc: '',
    klass: pack,
    tier: 'doctrine',
    pack,
    packTitle,
    packDesc,
    active,
    packActive,
  })),
)

const PAYLOAD = { section: 'laws', items: [...ONT, ...INV, ...DOC] }

beforeEach(() => {
  vi.clearAllMocks()
  // A rule body is memoised by address now (CatalogRow's `law-item` key): one case's body must
  // not answer the next. setup.js clears it too; this keeps the file's claim local.
  clearAsyncCache()
  api.catalog.mockResolvedValue(PAYLOAD)
  api.item.mockResolvedValue({ body: 'The canonical text of this entry.' })
})

describe('Constitution page — a header row under every open band', () => {
  const heads = (band) =>
    [...band.querySelectorAll('.law-rowhead > span')].map((e) => e.textContent)
  const FIVE = ['No.', 'Rule', 'Latin name', 'Status', 'Enforced by']
  // A band with switches reads its last columns in the order a rule is judged: its status, its
  // text switch, what enforces it, the hook switch (owner ask 2026-11-08).
  const SEVEN = ['No.', 'Rule', 'Latin name', 'Status', 'Rule text', 'Enforced by', 'Hook gate']

  it('heads the Ethos, the Dictates and each open pack; a folded pack has none', async () => {
    const { container } = render(<Laws />)
    await waitFor(() => expect(container.querySelector('.band-head')).toBeTruthy())
    await act(async () => {})
    // Each header is the next sibling of its band head, and decorative (rows are buttons).
    const bands = [...container.querySelectorAll('.band-head')]
    expect(bands.length).toBe(5)
    for (const b of bands) {
      let h = b.nextElementSibling
      if (h.className === 'pack-enable') h = h.nextElementSibling // the install hint sits between
      expect(h.className).toBe('law-rowhead')
      expect(h.getAttribute('aria-hidden')).toBe('true')
      const hs = heads(h)
      expect(hs).toEqual(hs.length === 7 ? SEVEN : FIVE)
    }
    expect(container.querySelectorAll('.law-rowhead').length).toBe(5)
    fireEvent.click(screen.getByRole('button', { name: 'Craft' }))
    expect(container.querySelectorAll('.law-rowhead').length).toBe(4)
    expect(container.querySelector('.pack-wrap .law-rowhead')).toBeTruthy()
  })
})

// The table folds its columns by container query (styles.css, `@container laws`), which jsdom
// cannot evaluate. What it can pin is the DOM those queries act on: every header cell that can
// drop has a row twin of the same `data-col`, in the same order, and every row already carries
// the lines a dropped column's content moves to (No., Latin name, Status and Enforced by), with
// the same words as the column it stands in for. The show/hide itself was checked in a browser.
describe('Constitution page — columns that fold into the rule cell', () => {
  const cols = (el) => [...el.querySelectorAll('[data-col]')].map((e) => e.dataset.col)
  // A row with switches holds Enforced by between them, outside its disclosure button (a switch
  // cannot sit inside a button), so its columns are read over the whole row, in DOM order.
  const ownCols = (row) => cols(row)
  const lastCells = (row) =>
    [...row.querySelector('.toggle-col').children].map((c) => c.dataset.col || 'switch')

  it('each band header names the same droppable columns as its rows, in order', async () => {
    api.catalog.mockResolvedValue({ section: 'laws', items: [...ONT, ...INV, LAW4, ...DOC] })
    const { container } = render(gatePage({ ...INSTALL, deletionGate: true }))
    await waitFor(() => expect(container.querySelector('[data-addr="IV"]')).toBeTruthy())
    const heads = [...container.querySelectorAll('.law-rowhead')]
    expect(heads.length).toBeGreaterThan(2)
    let rows = 0
    for (const h of heads) {
      expect(cols(h)).toEqual(['no', 'latin', 'status', 'enf'])
      // The switch columns never drop: a band with switches heads exactly two more cells.
      for (let r = h.nextElementSibling; r && !r.matches('.law-rowhead, .band-head');) {
        if (r.classList.contains('law-row')) {
          rows++
          expect(ownCols(r)).toEqual(cols(h))
          const toggles = r.querySelectorAll('.toggle-col > .toggle-cell').length
          expect(h.children.length).toBe(5 + toggles)
          if (toggles) expect(lastCells(r)).toEqual(['switch', 'enf', 'switch'])
          // Enforced by is a grid item of the row itself (`.toggle-col` is display: contents), so
          // the wrap's `grid-column: -3` pin reaches it in rows with and without switches. Outside
          // the disclosure button it is hidden from assistive tech: the button's label reads it.
          const enf = r.querySelector('[data-col="enf"]')
          expect(enf.parentElement === r || enf.parentElement.matches('.toggle-col')).toBe(true)
          expect(enf.getAttribute('aria-hidden')).toBe(toggles ? 'true' : null)
        }
        r = r.nextElementSibling
      }
    }
    expect(rows).toBeGreaterThan(5)
    // Rows with switches sit under a seven-cell header, the Ethos under a five-cell one.
    expect(container.querySelector('[data-addr="IV"].has-toggle')).toBeTruthy()
  })

  it('the rule cell holds the folded No., Latin name, Status and Enforced by', async () => {
    api.catalog.mockResolvedValue({ section: 'laws', items: [...INV, LAW4, ...DOC] })
    const { container } = render(gatePage({ ...INSTALL, deletionGate: false }))
    await waitFor(() => expect(container.querySelector('[data-addr="IV"]')).toBeTruthy())
    const row = container.querySelector('[data-addr="IV"]')
    const cell = row.querySelector('.law-name')
    // The name stays the cell's first child: the dimmed-row rules select it that way.
    expect(cell.firstElementChild.textContent).toBe('Deletion Is Deliberate')
    expect(cell.querySelector('.law-fold-no').textContent.replace('›', '')).toBe('IV')
    expect(cell.querySelector('.law-fold-latin').textContent).toBe('Deletio Deliberata')
    expect(row.querySelector('[data-col="latin"]').textContent).toBe('Deletio Deliberata')
    const chips = cell.querySelector('.law-fold-chips')
    expect(chips.querySelector('.law-chip-status').textContent).toBe(
      row.querySelector('[data-col="status"]').textContent,
    )
    expect(chips.querySelector('.law-chip-enf').textContent).toBe('Gate off')
    expect(chips.querySelector('.law-chip-enf').className).toContain('gate-off')
    // Decorative copies: the disclosure's label already reads status and enforcement.
    for (const f of cell.querySelectorAll('.law-fold'))
      expect(f.getAttribute('aria-hidden')).toBe('true')
    // A rule with no Latin name gets no empty line for it.
    expect(container.querySelector('[data-addr="I"] .law-fold-latin')).toBeNull()
  })
})

describe('Constitution page', () => {
  it('renders every tier as a band in reading order, and ranks them by precedence', async () => {
    // Queried by the band HEADINGS: the order is the claim, since this page is read top to
    // bottom. The doctrine tier is one band per pack, each headed by its (themed) title. The
    // bands are READING order (the character first, then the rules it serves); the RANK lives
    // in the tier strip, which follows the Precedence table of src/AGENT.md.tmpl.
    //
    // THE FIRST BAND READS `Ethos`, NOT `Ontology`. The tier is a character rather than a
    // taxonomy, so the noun a reader sees was renamed; the address under it (the route, the
    // `ontology/universal.md` source line, `counts.ontology`) did not move.
    const { container } = render(<Laws />)
    await waitFor(() => expect(container.querySelector('.band-head')).toBeTruthy())
    await act(async () => {})
    expect([...container.querySelectorAll('.band-head .tier-h')].map((h) => h.textContent)).toEqual(
      ['Ethos', 'Dictates', 'Craft', 'Process', 'Ops'],
    )
    // The tier strip ranks the four tiers by the Precedence table: Dictates, then your own
    // rules, then the Ethos, then the Doctrines. Each cell says how it stands against the rank
    // above it. Your rules link to Personal. The page once printed "TIER 1 Ethos" and "a higher
    // tier always wins", which taught the reverse of the real order.
    const cells = [...container.querySelectorAll('.tier')].map((t) => [
      t.querySelector('.tier-k').textContent,
      t.querySelector('.tier-name').textContent,
      t.querySelector('.tier-rule').textContent,
    ])
    expect(cells).toEqual([
      ['RANK 1', 'Dictates', 'Nothing outranks them.'],
      ['RANK 2', 'Your rules', 'May tighten a Dictate, never repeal one.'],
      ['RANK 3', 'Ethos', 'Never against a user rule.'],
      ['RANK 4', 'Doctrines', 'May tighten, never repeal.'],
    ])
    expect(container.querySelector('a.tier').getAttribute('href')).toBe('#/personal/rules')
    expect(container.textContent).not.toMatch(/higher tier always wins/i)
    // Numbers are positional and the retired rules were removed, so this note was false.
    expect(container.textContent).not.toMatch(/keep their number/)
    // ...and the entries themselves, the address prefix stripped off the display name: the
    // row shows the rule's NAME, not `Doctrine craft 1 — Automate Repetition`.
    expect(screen.getByText('Telos')).toBeTruthy()
    expect(screen.getByText('Sealed Secrets')).toBeTruthy()
    expect(screen.getByText('Automate Repetition')).toBeTruthy()
  })
  // Ethos sits above the tabs and the filter and neither reaches it: its sections are the
  // character the rules serve, not rules to narrow down. So "All" counts only what the filter
  // can reach (3 invariants + the fixture's doctrine rules), and Telos survives a tab switch
  // and a filter that matches nothing in it.
  it('keeps Ethos above the filter zone, outside the tabs and the filter', async () => {
    const { container } = render(<Laws />)
    await waitFor(() => expect(screen.getByText('Telos')).toBeTruthy())
    const panel = container.querySelector('.law-wrap')
    const firstBand = panel.querySelector('.band-head .tier-h')
    expect(firstBand.textContent).toBe('Ethos')
    expect(
      firstBand.compareDocumentPosition(panel.querySelector('.law-toolbar')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const all = screen.getByRole('button', { name: /^All/ })
    expect(all.textContent).toBe(`All ${INV.length + DOC.length}`)
    fireEvent.click(screen.getByRole('button', { name: /^Dictates/ }))
    expect(screen.getByText('Telos')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Filter rules'), { target: { value: 'Sealed' } })
    expect(screen.getByText('Telos')).toBeTruthy()
    expect(screen.getByText('Sealed Secrets')).toBeTruthy()
  })

  it('shows a pack that is not built in, greyed, with the command to enable it', async () => {
    // ⚠ THE CLAIM THIS PAGE EXISTS FOR. An inactive pack that were simply omitted would make
    // "off" indistinguishable from "never shipped" — and the enable command has to name the
    // WHOLE selection, because `--doctrines` replaces the set rather than adding to it.
    //
    // This is the no-install case: with one to rebuild, the switches take over and the command
    // is not shown at all (see the toggle suite below).
    const { container } = render(<Laws />)
    await settled(container)
    expect(screen.getByText(/not built in/)).toBeTruthy()
    expect(container.querySelector('.pack-wrap.pack-off')).toBeTruthy()
    // ⚠ `geneseed-build`, NOT `geneseed build`. The CLI's `build` verb forwards `--theme` and
    // nothing else, so the shorter spelling errors with `unrecognized arguments` — this page
    // shipped that wrong command in 3.0.0, the same trap DESIGN.md documents for
    // `--sync-themes`.
    const cmd = screen.getByText(/geneseed-build --doctrines/)
    expect(cmd.textContent).toContain('craft,process,ops')
    // ...and it carries the SECOND axis too, or running it would hand back the one rule this
    // install excludes. `--doctrines` replaces the pack set; `--exclude-rules` replaces the
    // rule set, and a command that named only the first silently re-enables craft 3.
    expect(cmd.textContent).toContain('--exclude-rules craft.3')
    // Its rules are still listed and still readable — the text ships either way.
    expect(screen.getByText('Tool Discovery')).toBeTruthy()
    // The active packs are NOT marked off, or the marker means nothing.
    expect(container.querySelectorAll('.pack-wrap').length).toBe(3)
    expect(container.querySelectorAll('.pack-wrap.pack-off').length).toBe(1)
  })

  it('states each rule’s status and what enforces it', async () => {
    // Status is Active or Retired; "Enforced by" is Hook gate for the rules a hook
    // enforces (lib/constitution.js HOOK_GATED, gated against the doctor's HOOK_PINNED;
    // Law III by the Stop-hook done gate) and Instruction for the rest. The Latin name is the voice's half of
    // the title, and a title without one leaves the column empty.
    api.catalog.mockResolvedValue({
      section: 'laws',
      items: [
        ...INV,
        {
          name: 'IX',
          title: 'Rule IX — Porta Externa · External Gate (retired)',
          klass: 'security',
          tier: 'invariant',
        },
      ],
    })
    const { container } = render(<Laws />)
    await waitFor(() => expect(screen.getByText('External Gate')).toBeTruthy())
    const rows = [...container.querySelectorAll('.law-row')].map((r) => [
      r.querySelector('.law-no').textContent.replace('›', ''),
      r.querySelector('.law-name > span').textContent,
      r.querySelector('.law-latin').textContent,
      r.querySelector('.law-status').textContent,
      r.querySelector('.law-enf').textContent,
    ])
    expect(rows).toEqual([
      ['I', 'Sealed Secrets', '', 'Active', 'Hook gate'],
      ['II', 'One Intent, One Act', '', 'Active', 'Instruction'],
      ['III', 'Verify Before Asserting', '', 'Active', 'Hook gate'],
      ['IX', 'External Gate', 'Porta Externa', 'Retired', 'None'],
    ])
  })

  it('narrows to one tier with the segmented tabs', async () => {
    const { container } = render(<Laws />)
    await waitFor(() => expect(screen.getByText('Sealed Secrets')).toBeTruthy())
    // All = 3 invariants + 7 doctrine rules. Ethos is not counted: it sits above the tabs.
    expect(screen.getByRole('button', { name: 'All 10' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Doctrines 7' }))
    expect(screen.queryByText('Sealed Secrets')).toBeNull()
    // Ethos stays: the tabs narrow the rules, never the character above them.
    expect(screen.getByText('Telos')).toBeTruthy()
    expect(screen.getByText('Automate Repetition')).toBeTruthy()
    // The tier strip lights the tier the table shows.
    expect(container.querySelector('.tier.on .tier-name').textContent).toBe('Doctrines')
  })
  // The strip's Dictates and Doctrines cells are buttons that drive the same tab: a click shows
  // that tier, a click on the lit cell returns to All. Ethos is not a tab, so its cell is not a
  // control; Your rules stays a link. Queried by rank, the start of each cell's name, so the
  // tabs' own `/^Dictates/` and `/^All/` names stay theirs alone.
  it('narrows to a tier from the tier strip, and back to All from the lit cell', async () => {
    const { container } = render(<Laws />)
    await waitFor(() => expect(screen.getByText('Sealed Secrets')).toBeTruthy())
    const dictates = screen.getByRole('button', { name: /^RANK 1/ })
    const doctrines = screen.getByRole('button', { name: /^RANK 4/ })
    expect(screen.queryByRole('button', { name: /^RANK 3/ })).toBeNull()
    expect(container.querySelector('a.tier .tier-name').textContent).toBe('Your rules')
    expect(dictates.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(dictates)
    expect(dictates.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Dictates 3' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(screen.queryByText('Automate Repetition')).toBeNull()
    expect(screen.getByText('Sealed Secrets')).toBeTruthy()
    fireEvent.click(doctrines)
    expect(doctrines.getAttribute('aria-pressed')).toBe('true')
    expect(dictates.getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByText('Sealed Secrets')).toBeNull()
    fireEvent.click(doctrines)
    expect(screen.getByRole('button', { name: 'All 10' }).getAttribute('aria-pressed')).toBe('true')
    expect(doctrines.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByText('Sealed Secrets')).toBeTruthy()
    expect(screen.getByText('Automate Repetition')).toBeTruthy()
  })
  // A gate in the Gate asks card takes you to its rule: the whole entry is the control, and
  // a tab or filter hiding the rule is lifted first, so the row is there to land on.
  it('jumps from a gate to its rule, lifting a tab that hides it', async () => {
    window.location.hash = '#/laws'
    render(<Laws setup={{ gates: { asks: { 'process-5': 4 }, total: 4, standing_down: [] } }} />)
    await waitFor(() => expect(screen.getByText('Sealed Secrets')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /^Dictates/ }))
    expect(screen.queryByText('Automate Repetition')).toBeNull()
    const gate = document.querySelector('.gate-row')
    expect(gate.querySelector('.gate-name').textContent).toBe('Consent Before Push')
    fireEvent.click(gate)
    expect(window.location.hash).toBe('#/item/law/process.5')
    expect(screen.getByRole('button', { name: /^All/ }).getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('[data-addr="process.5"]')).toBeTruthy()
    await act(async () => {})
  })

  it('deep-links each of the three address shapes to its own row', async () => {
    // One `type=law` route serves all three tiers, so the addresses must not collide and each
    // must open the row it names — the failure mode is a link that renders and dead-ends.
    for (const addr of ['ont:telos', 'II', 'process.5']) {
      api.item.mockClear()
      const { unmount } = render(<Laws selected={addr} />)
      await waitFor(() => expect(api.item).toHaveBeenCalledWith('law', addr))
      await waitFor(() => expect(screen.getByText(/The canonical text/)).toBeTruthy())
      unmount()
    }
  })

  it('names the right source file under each tier', async () => {
    // The srcline is the reader's pointer back to the authored text, and the three tiers live
    // in three different files — a single hardcoded `laws/universal.md` would send anyone
    // editing a doctrine rule to the wrong one.
    for (const [addr, src] of [
      ['ont:telos', 'ontology/universal.md'],
      ['I', 'laws/universal.md'],
      ['craft.1', 'doctrines/craft.md'],
    ]) {
      const { container, unmount } = render(<Laws selected={addr} />)
      await waitFor(() => expect(container.querySelector('.law-srcline')).toBeTruthy())
      expect(container.querySelector('.law-srcline').textContent).toContain(src)
      unmount()
    }
  })

  it('prints each rule summary the server sends under its name', async () => {
    // The summary lives in src/ beside each rule and arrives on the item; the page holds no copy
    // of its own, so a fixture string the page could not have known is the proof.
    api.catalog.mockResolvedValue({
      section: 'laws',
      items: [
        { ...INV[0], summary: 'Fixture principle I' },
        INV[1],
        { ...DOC[0], summary: 'Fixture principle craft 1' },
      ],
    })
    const { container } = render(<Laws />)
    await waitFor(() => expect(screen.getByText('Fixture principle I')).toBeTruthy())
    expect(screen.getByText('Fixture principle craft 1')).toBeTruthy()
    // A rule the server sends no summary for prints none, rather than a blank line.
    expect(container.querySelector('[data-addr="II"] .law-princ')).toBeNull()
  })

  it('reads an older server that sends no tier at all', async () => {
    // A new console against an old daemon gets items with no `tier`. Treating that as the
    // invariant band keeps the page readable instead of blank: the shape it rendered before
    // the split is exactly a list of invariants.
    api.catalog.mockResolvedValue({
      section: 'laws',
      items: [{ name: 'I', title: 'Rule I — Sealed Secrets', desc: '', klass: 'security' }],
    })
    const { container } = render(<Laws />)
    await waitFor(() => expect(screen.getByText('Sealed Secrets')).toBeTruthy())
    expect([...container.querySelectorAll('.band-head .tier-h')].map((h) => h.textContent)).toEqual(
      ['Dictates'],
    )
    expect(screen.getByText(/predates the three-tier constitution/)).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------------------------
// The doctrine toggles. They live on THIS page and not in Settings because this is where a reader
// is already looking at what each rule says — dropping `process 5` is a decision about the line of
// text directly beside the switch, and a control three screens away makes it a decision taken
// blind.
//
// ⚠ THE UNIT IS THE RULE, NOT THE PACK. The pack switches in the aside are shortcuts that flip
// every rule of a pack; the pack axis is still DERIVED at Apply time from which rules survive,
// so "keep all of Observance but drop Codes That Persist" stays expressible.

const INSTALL = { host: 'opencode', scope: 'global' }
// ⚠ WAIT FOR THE SELECTION TO SETTLE, NOT MERELY FOR THE ROWS TO EXIST — and this gate is the
// difference between a green suite and a green-ish one. `picked` starts as `[]` and is seeded
// from the deployed rule set in an effect (Laws.jsx), so there is a real rendered frame in which
// every pack and every switch reads OFF. Gating on existence admitted that frame: two tests in
// this file failed roughly ONE RUN IN THREE — `.pack-off` counting 3 instead of 1, and a
// deployed rule's switch reading `aria-checked="false"`. Both were the same race, and neither
// was a product defect. Settling is observable as "at least one pack is not off", which cannot
// be true until the seed lands.
const settled = (c) =>
  waitFor(() => expect(c.querySelector('.pack-wrap:not(.pack-off)')).toBeTruthy())

const sw = (c, name) => c.querySelector(`[aria-label="${name} rule text"]`)
const withInstall = (onAction = () => {}) => (
  <Laws overview={{ install: INSTALL }} onAction={onAction} />
)

describe('Constitution page — doctrine toggles', () => {
  it('renders a switch per RULE, reflecting what is deployed', async () => {
    const { container } = render(withInstall())
    await settled(container)
    // One live pack, one rule excluded from it, one pack off entirely — three states, and the
    // switch reads the RULE every time.
    expect(sw(container, 'Automate Repetition').getAttribute('aria-checked')).toBe('true')
    expect(sw(container, 'Documentation in Step').getAttribute('aria-checked')).toBe('false')
    expect(sw(container, 'Tool Discovery').getAttribute('aria-checked')).toBe('false')
    // The pack switch is DERIVED from its rules, so it can never contradict the rule switches
    // under it: a tri-state checkbox, `true` with every rule on, `mixed` with some, `false` with
    // none. Craft has one rule excluded, so it reads mixed (a switch cannot say "partly").
    const craft = container.querySelector('[aria-label="Craft pack"]')
    expect(craft.getAttribute('role')).toBe('checkbox')
    expect(craft.getAttribute('aria-checked')).toBe('mixed')
    expect(craft.classList.contains('mixed')).toBe(true)
    expect(
      container.querySelector('[aria-label="Process pack"]').getAttribute('aria-checked'),
    ).toBe('true')
    expect(container.querySelector('[aria-label="Ops pack"]').getAttribute('aria-checked')).toBe(
      'false',
    )
    expect(container.querySelector('.pack-state').textContent).toBe('2 of 3 active')
    // The switches apply on their own: there is no Apply button to click, ever.
    expect(screen.queryByRole('button', { name: /^Apply/ })).toBeNull()
  })

  // Owner decision 2026-11: a switch applies itself, no Apply to click. A plain rule asks nothing
  // (no gate or hook goes with it): the rebuild simply starts once the switches settle.
  it('applies a switch on its own once the switches settle, without asking', async () => {
    askConfirm.mockClear()
    const onAction = vi.fn(async () => 'job-1')
    const { container } = render(withInstall(onAction))
    await settled(container)
    fireEvent.click(sw(container, 'Documentation in Step'))
    expect(onAction).not.toHaveBeenCalled() // not before the pause
    expect(screen.getByText(/Applying…/)).toBeTruthy()
    await autoApplied()
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction.mock.calls[0][1].excludeRules).toEqual([])
    expect(askConfirm).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Unapplied changes' })).toBeNull()
  })

  // ⚠ ONE FILLED BUTTON PER VIEW. The bar appears only when the rebuild did not go through (here
  // the server refuses it: no job id). Retry is then the only filled button on the page, its
  // label counting the staged rules: craft.3 switched on makes 5 of the 7. The failed value is
  // never re-sent on its own: that would retry a refusal in a loop.
  it('a refused rebuild keeps the change, with Retry as the one primary action', async () => {
    const onAction = vi.fn(async () => undefined)
    const { container } = render(withInstall(onAction))
    await settled(container)
    fireEvent.click(sw(container, 'Documentation in Step'))
    await autoApplied()
    const retry = screen.getAllByRole('button', { name: /^Retry/ })
    expect(retry).toHaveLength(1)
    expect(retry[0].textContent).toBe('Retry (5/7 rules)')
    expect(retry[0].closest('[role="region"]').getAttribute('aria-label')).toBe('Unapplied changes')
    const filled = container.querySelectorAll('.btn:not(.ghost):not(.soft):not(.danger-line)')
    expect([...filled]).toEqual([retry[0]])
    await autoApplied()
    expect(onAction).toHaveBeenCalledTimes(1)
    fireEvent.click(retry[0])
    await answered()
    expect(onAction).toHaveBeenCalledTimes(2)
  })

  // A change that takes a hook with it still asks; a no puts the switch back where the install
  // is, rather than leaving a change staged that nothing will apply.
  it('a declined confirm reverts the switch and sends nothing', async () => {
    askConfirm.mockClear()
    askConfirm.mockResolvedValueOnce(false)
    const onAction = vi.fn()
    const { container } = render(withInstall(onAction))
    await settled(container)
    fireEvent.click(sw(container, 'Consent Before Push'))
    await autoApplied()
    expect(askConfirm).toHaveBeenCalledTimes(1)
    expect(onAction).not.toHaveBeenCalled()
    expect(sw(container, 'Consent Before Push').getAttribute('aria-checked')).toBe('true')
  })

  // The pack bars were aria-hidden spans, telling a reader nothing. Each is now an image whose
  // name reads the pack and its count against the largest pack (3 rules, craft), the scale the
  // bars are drawn on.
  it('names each pack bar with its rules on', async () => {
    const { container } = render(withInstall())
    await settled(container)
    const bars = [...container.querySelectorAll('.pack-list [role="img"]')]
    expect(bars.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Craft rules on: 2 of 3',
      'Process rules on: 2 of 3',
      'Ops rules on: 0 of 3',
    ])
  })

  it('a pack switch stages all of its rules at once, still applied once', async () => {
    // The usual tri-state rule: a pack with every rule on turns all off (so the pack drops out
    // of --doctrines); a pack with some or none on turns every rule on (so no exclusion
    // survives inside it). A partial pack therefore goes ON first, never off. Nothing is sent
    // until the switches settle, and then once.
    const onAction = vi.fn()
    const { container } = render(withInstall(onAction))
    await settled(container)
    const craft = () => container.querySelector('[aria-label="Craft pack"]')
    fireEvent.click(craft()) // mixed -> all on
    expect(sw(container, 'Documentation in Step').getAttribute('aria-checked')).toBe('true')
    expect(sw(container, 'Automate Repetition').getAttribute('aria-checked')).toBe('true')
    expect(craft().getAttribute('aria-checked')).toBe('true')
    fireEvent.click(container.querySelector('[aria-label="Process pack"]')) // all on -> all off
    expect(sw(container, 'Consent Before Push').getAttribute('aria-checked')).toBe('false')
    fireEvent.click(container.querySelector('[aria-label="Ops pack"]')) // none -> all on
    expect(sw(container, 'Tool Discovery').getAttribute('aria-checked')).toBe('true')
    expect(onAction).not.toHaveBeenCalled()
    await autoApplied()
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction.mock.calls[0][1].doctrines).toEqual(['craft', 'ops'])
    expect(onAction.mock.calls[0][1].excludeRules).toEqual([])
    vi.restoreAllMocks()
  })

  it('stages a burst of toggles and rebuilds ONCE when they settle', async () => {
    // ⚠ THE WHOLE POINT. Acting per click would re-emit the install once per switch — each
    // rebuild describing a state nobody asked for, each writing a different marker pair.
    const onAction = vi.fn()
    const { container } = render(withInstall(onAction))
    await settled(container)
    fireEvent.click(sw(container, 'Documentation in Step')) // off -> on
    fireEvent.click(sw(container, 'English Configuration')) // on  -> off
    expect(onAction).not.toHaveBeenCalled() // still nothing — this is the claim
    await autoApplied()
    expect(onAction).toHaveBeenCalledTimes(1)
    const [action, body] = onAction.mock.calls[0]
    expect(action).toBe('install')
    expect(body.doctrines).toEqual(['craft', 'process'])
    expect(body.excludeRules).toEqual(['craft.2'])
    expect(body.host).toBe('opencode')
    vi.restoreAllMocks()
  })

  it('changes a switch without opening its rule', async () => {
    const { container } = render(withInstall())
    await settled(container)
    const disclosure = container.querySelector('[data-addr="craft.1"] .law-disclosure')
    expect(disclosure.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(sw(container, 'Automate Repetition'))
    expect(disclosure.getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps a pack while excluding one of its rules', async () => {
    // ⚠ THE CASE THE PACK-LEVEL CONTROL COULD NOT EXPRESS: everything in Process except one
    // rule. `doctrines` must still carry `process` — dropping the pack would take the other
    // six rules with it.
    const onAction = vi.fn()
    const { container } = render(withInstall(onAction))
    await waitFor(() => expect(sw(container, 'Codes That Persist')).toBeTruthy())
    fireEvent.click(sw(container, 'Codes That Persist'))
    await autoApplied()
    const body = onAction.mock.calls[0][1]
    expect(body.doctrines).toContain('process')
    expect(body.excludeRules).toEqual(['craft.3', 'process.7'])
    vi.restoreAllMocks()
  })

  it('a pack whose every rule is off drops out of the selection entirely', async () => {
    // The two axes are not independent: an empty pack must leave `--doctrines`, or AGENT.md
    // renders a pack header with nothing under it. And its rules must NOT then be listed as
    // exclusions — the pack's absence already says it, and naming both is what the CLI rejects.
    const onAction = vi.fn()
    const { container } = render(withInstall(onAction))
    await settled(container)
    fireEvent.click(sw(container, 'Automate Repetition'))
    fireEvent.click(sw(container, 'English Configuration')) // craft.3 is already off
    await autoApplied()
    const body = onAction.mock.calls[0][1]
    expect(body.doctrines).toEqual(['process'])
    expect(body.excludeRules).toEqual([])
    vi.restoreAllMocks()
  })

  it('turning every rule off is a real selection, not a no-op', async () => {
    // The server reads `[]` as a deliberate `--doctrines none` and anything falsier as
    // "unspecified", which resolves to ALL packs — so an empty list must arrive as an empty list.
    const onAction = vi.fn()
    const { container } = render(withInstall(onAction))
    await settled(container)
    for (const name of [
      'Automate Repetition',
      'English Configuration',
      'Consent Before Push',
      'Codes That Persist',
    ]) {
      fireEvent.click(sw(container, name))
    }
    await autoApplied()
    expect(onAction.mock.calls[0][1].doctrines).toEqual([])
    expect(onAction.mock.calls[0][1].excludeRules).toEqual([])
    vi.restoreAllMocks()
  })

  it('a staged pack reads as staged, not as deployed', async () => {
    // The header must not claim `active` for something that has not been applied — that is the
    // one lie a staged control can tell.
    const { container } = render(withInstall())
    await waitFor(() => expect(sw(container, 'Tool Discovery')).toBeTruthy())
    expect(screen.getByText(/not built in/)).toBeTruthy()
    fireEvent.click(sw(container, 'Tool Discovery'))
    expect(screen.getByText(/staged on/)).toBeTruthy()
    expect(screen.queryByText(/not built in/)).toBeNull()
  })

  it('warns before dropping the RULE that carries the consent gate', async () => {
    // Supported, so it is NAMED rather than refused — and named at rule granularity now, since
    // dropping `process 7` beside it costs nothing at the tool boundary.
    const onAction = vi.fn()
    const confirm = askConfirm
    confirm.mockClear()
    const { container } = render(withInstall(onAction))
    await waitFor(() => expect(sw(container, 'Codes That Persist')).toBeTruthy())
    fireEvent.click(sw(container, 'Codes That Persist'))
    await autoApplied()
    expect(confirm).not.toHaveBeenCalled() // a sibling rule costs no gate, so nothing is asked
    fireEvent.click(sw(container, 'Consent Before Push'))
    await autoApplied()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0][0]).toMatch(/process 5/)
    expect(confirm.mock.calls[0][0]).toMatch(/consent/)
    expect(onAction).toHaveBeenCalledTimes(2)
    vi.restoreAllMocks()
  })

  it('shows no switches at all when there is no install to rebuild', async () => {
    // A source render still READS; it just cannot be changed from here, so the command fallback
    // takes over — spelled `geneseed-build`, because the CLI's `build` verb forwards `--theme`
    // and nothing else and the shorter spelling errors.
    const { container } = render(<Laws />)
    await waitFor(() => expect(screen.getByText('Automate Repetition')).toBeTruthy())
    expect(sw(container, 'Automate Repetition')).toBeNull()
    expect(screen.queryByText(/^Apply/)).toBeNull()
    const cmd = screen.getByText(/geneseed-build --doctrines/)
    expect(cmd.textContent).toContain('craft,process,ops')
    expect(screen.queryByText(/\$ geneseed build --doctrines/)).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------
// Law IV's deletion gate switch (`--no-deletion-gate`, user decision 2026-10-17). One switch on
// row IV, read off `overview.install.deletionGate`: the badge says what the BOUNDARY does
// ("Hook gate" armed, "Gate off" disarmed — the rule's text binds either way), and a click asks,
// then rebuilds once with the opposite switch and every other field of the install unchanged.

const LAW4 = {
  name: 'IV',
  title: 'Rule IV — Deletio Deliberata · Deletion Is Deliberate',
  desc: '',
  klass: 'security',
  tier: 'invariant',
}
const gatePage = (install, onAction = () => {}) => (
  <Laws overview={install ? { install } : {}} onAction={onAction} />
)
const law4Row = (c) => c.querySelector('[data-addr="IV"]')

describe('Constitution page — the deletion gate switch', () => {
  beforeEach(() => {
    api.catalog.mockResolvedValue({ section: 'laws', items: [...INV, LAW4, ...DOC] })
  })

  it('an armed install reads Hook gate with the switch on', async () => {
    const { container } = render(gatePage({ ...INSTALL, deletionGate: true }))
    await waitFor(() => expect(law4Row(container)).toBeTruthy())
    expect(law4Row(container).querySelector('.law-enf').textContent).toBe('Hook gate')
    const gate = container.querySelector('[aria-label^="Deletion gate:"]')
    expect(gate.getAttribute('aria-checked')).toBe('true')
    // One switch per gate: the Deletion gate's label names row IV's alone.
    expect(
      container.querySelectorAll('.law-row.has-toggle [aria-label^="Deletion gate:"]').length,
    ).toBe(1)
  })

  it('a disarmed install reads Gate off with the switch off', async () => {
    const { container } = render(gatePage({ ...INSTALL, deletionGate: false }))
    await waitFor(() => expect(law4Row(container)).toBeTruthy())
    const enf = law4Row(container).querySelector('.law-enf')
    expect(enf.textContent).toBe('Gate off')
    expect(enf.classList.contains('hook')).toBe(false)
    expect(
      container.querySelector('[aria-label^="Deletion gate:"]').getAttribute('aria-checked'),
    ).toBe('false')
  })

  it('an older daemon that sends no switch reads as armed', async () => {
    const { container } = render(gatePage({ ...INSTALL }))
    await waitFor(() => expect(law4Row(container)).toBeTruthy())
    expect(law4Row(container).querySelector('.law-enf').textContent).toBe('Hook gate')
  })

  it('flipping the switch asks, then rebuilds once with the opposite value', async () => {
    const onAction = vi.fn()
    const { container } = render(gatePage({ ...INSTALL, deletionGate: true }, onAction))
    await waitFor(() =>
      expect(container.querySelector('[aria-label^="Deletion gate:"]')).toBeTruthy(),
    )
    fireEvent.click(container.querySelector('[aria-label^="Deletion gate:"]'))
    await answered()
    expect(askConfirm).toHaveBeenCalledTimes(1)
    expect(askConfirm.mock.calls[0][0]).toMatch(/deletion gate off/)
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction.mock.calls[0]).toEqual(['install', { ...INSTALL, deletionGate: false }])
  })

  it('a no answer rebuilds nothing', async () => {
    askConfirm.mockResolvedValueOnce(false)
    const onAction = vi.fn()
    const { container } = render(gatePage({ ...INSTALL, deletionGate: false }, onAction))
    await waitFor(() =>
      expect(container.querySelector('[aria-label^="Deletion gate:"]')).toBeTruthy(),
    )
    fireEvent.click(container.querySelector('[aria-label^="Deletion gate:"]'))
    await answered()
    expect(onAction).not.toHaveBeenCalled()
  })

  it('shows no switch without an install to rebuild', async () => {
    const { container } = render(gatePage(null, undefined))
    await waitFor(() => expect(law4Row(container)).toBeTruthy())
    expect(container.querySelector('[aria-label^="Deletion gate:"]')).toBeNull()
    expect(law4Row(container).querySelector('.law-enf').textContent).toBe('Hook gate')
  })

  it('names the staged doctrine changes the gate rebuild leaves staged, only when there are some', async () => {
    // The gate rebuild spreads `install`, so it carries the DEPLOYED doctrine rules, not the
    // staged ones: a reader with switches flipped must not think this click applies them.
    const STAYS = 'Your staged doctrine changes are not part of this rebuild; they stay staged.'
    const { container } = render(gatePage({ ...INSTALL, deletionGate: true }))
    await settled(container)
    const gate = () => container.querySelector('[aria-label^="Deletion gate:"]')
    fireEvent.click(gate())
    await answered()
    expect(askConfirm.mock.calls[0][0]).not.toContain(STAYS)
    fireEvent.click(sw(container, 'Documentation in Step'))
    fireEvent.click(gate())
    await answered()
    expect(askConfirm.mock.calls[1][0]).toContain(STAYS)
  })
})

// ---------------------------------------------------------------------------------------------
// The ownership gate has no Rule (`--no-ownership-gate`, `law: null`), so its switch lives in the
// Credo's Ownership row: the closed row states the gate, and the open row ends with a gate line
// that exists only in the console. Same click, confirm and rebuild as a law's switch. The row is
// an Ethos section, so no tab, view or filter hides it; the gate still counts in Gated, and as a
// match for the text filter. `selected` is what a hash gives the page: a row click only moves it.

const ONT_OWN = { name: 'ont:ownership', title: 'Ownership', desc: '', tier: 'ontology' }
const ownRow = (c) => c.querySelector('[data-addr="ont:ownership"]')
const gateLine = (c) => c.querySelector('.law-gate')
const ownSwitch = (c) => c.querySelector('[aria-label="Ownership gate"]')
const pillsOf = (c) => [...c.querySelectorAll('.tier-pill')].map((p) => p.textContent)
const openPage = (install, onAction = () => {}) => (
  <Laws selected="ownership" overview={{ install }} onAction={onAction} />
)

describe('Constitution page — the Ownership row and its gate', () => {
  beforeEach(() => {
    api.catalog.mockResolvedValue({ section: 'laws', items: [...ONT, ONT_OWN, ...INV, ...DOC] })
    askConfirm.mockClear()
    api.item.mockClear()
  })

  // One row, in the Ethos band: each address in page order, up to the first law. Closed, it shows
  // the gate's state but holds no switch.
  it('renders one closed row with a chevron, Always and Hook gate, and no gate line', async () => {
    const { container } = render(gatePage({ ...INSTALL, ownershipGate: true }))
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    const rows = [...container.querySelectorAll('[data-addr]')].map((r) => r.dataset.addr)
    expect(rows.slice(0, 6)).toEqual([
      'ont:telos',
      'ont:evidence',
      'ont:decisions',
      'ont:conduct',
      'ont:ownership',
      'I',
    ])
    expect(ownRow(container).querySelector('.law-name > span').textContent).toBe('Ownership')
    expect(ownRow(container).querySelector('.law-no .x')).toBeTruthy()
    expect(ownRow(container).querySelector('.law-status').textContent).toBe('Always')
    expect(ownRow(container).querySelector('.law-enf').textContent).toBe('Hook gate')
    expect(ownRow(container).getAttribute('aria-expanded')).toBe('false')
    expect(gateLine(container)).toBeNull()
    expect(ownSwitch(container)).toBeNull()
  })

  // The Credo text binds whatever the gate does, so only the enforcement changes.
  it('shows Gate off on the closed row, with the status still Always', async () => {
    const { container } = render(gatePage({ ...INSTALL, ownershipGate: false }))
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    expect(ownRow(container).querySelector('.law-status').textContent).toBe('Always')
    expect(ownRow(container).querySelector('.law-enf').textContent).toBe('Gate off')
    expect(ownRow(container).getAttribute('aria-label')).toBe('Ownership, Always, Gate off')
  })

  it('opens to the Credo text, then the gate line with its asks, description and switch', async () => {
    const { container } = render(
      <Laws
        selected="ont:ownership"
        overview={{ install: { ...INSTALL, ownershipGate: true } }}
        setup={{ gates: { asks: { ownership: 4 }, total: 4, standing_down: [] } }}
        onAction={() => {}}
      />,
    )
    await waitFor(() => expect(screen.getByText(/The canonical text/)).toBeTruthy())
    expect(api.item).toHaveBeenCalledWith('law', 'ont:ownership')
    const panel = container.querySelector('.law-expand')
    expect(panel.lastElementChild).toBe(gateLine(container))
    expect(
      screen.getByText(/The canonical text/).compareDocumentPosition(gateLine(container)) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect([...gateLine(container).querySelector('.law-name').children].map((e) => e.textContent))
      // The name, the asks, the description; the asks are the gate's, never the closed row's.
      .toEqual([
        'Ownership gate',
        '4 asks',
        'Stops the first write in an undecided application, once per session.',
      ])
    expect(ownRow(container).querySelector('.law-asks')).toBeNull()
    expect(gateLine(container).contains(ownSwitch(container))).toBe(true)
    expect(ownSwitch(container).getAttribute('role')).toBe('switch')
    expect(ownSwitch(container).getAttribute('aria-checked')).toBe('true')
  })

  // The switch must not wait for the Credo text, or fail with it.
  it('keeps the gate line when the Credo text fails to load', async () => {
    api.item.mockRejectedValueOnce(new Error('daemon gone'))
    const { container } = render(openPage({ ...INSTALL, ownershipGate: true }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('daemon gone'))
    expect(ownSwitch(container)).toBeTruthy()
  })

  // No install at all: no gate to read, so the row says only what the text does.
  it('has no gate line with no install to rebuild, and reads Instruction', async () => {
    const { container } = render(
      <Laws
        selected="ownership"
        setup={{ gates: { asks: { ownership: 2 }, total: 2, standing_down: [] } }}
      />,
    )
    await waitFor(() => expect(screen.getByText(/The canonical text/)).toBeTruthy())
    expect(gateLine(container)).toBeNull()
    expect(ownRow(container).querySelector('.law-enf').textContent).toBe('Instruction')
    expect(document.querySelector('.gate-name').textContent).toBe('Ownership gate')
  })

  // An install the page may not rebuild yet: the switch cannot act, but the state is known.
  it('has no gate line while it cannot act, and still reads the install it knows', async () => {
    const { container } = render(
      <Laws selected="ownership" overview={{ install: { ...INSTALL, ownershipGate: false } }} />,
    )
    await waitFor(() => expect(screen.getByText(/The canonical text/)).toBeTruthy())
    expect(gateLine(container)).toBeNull()
    expect(ownRow(container).querySelector('.law-enf').textContent).toBe('Gate off')
  })

  // The switch needs its section. Only a daemon older than the console can send no section.
  it('has no gate line when the catalog has no Ownership section', async () => {
    api.catalog.mockResolvedValue({ section: 'laws', items: [...ONT, ...INV, ...DOC] })
    const { container } = render(openPage({ ...INSTALL, ownershipGate: true }))
    await waitFor(() => expect(container.querySelector('[data-addr="II"]')).toBeTruthy())
    expect(ownSwitch(container)).toBeNull()
  })

  it('a confirmed click asks, then rebuilds once with the gate off', async () => {
    const onAction = vi.fn()
    const { container } = render(openPage({ ...INSTALL, ownershipGate: true }, onAction))
    await waitFor(() => expect(ownSwitch(container)).toBeTruthy())
    fireEvent.click(ownSwitch(container))
    await answered()
    expect(askConfirm.mock.calls[0][0]).toMatch(/Switch the ownership gate off/)
    expect(askConfirm.mock.calls[0][0]).toMatch(/is no longer stopped/)
    // The switch never reaches a repo that chose the checkpoints, and the confirm says so.
    expect(askConfirm.mock.calls[0][0]).toMatch(/mode: on still runs its checkpoints/)
    expect(onAction.mock.calls).toEqual([['install', { ...INSTALL, ownershipGate: false }]])
  })

  it('re-arming asks to re-arm, and rebuilds with the gate on', async () => {
    const onAction = vi.fn()
    const { container } = render(openPage({ ...INSTALL, ownershipGate: false }, onAction))
    await waitFor(() => expect(ownSwitch(container)).toBeTruthy())
    expect(ownSwitch(container).getAttribute('aria-checked')).toBe('false')
    fireEvent.click(ownSwitch(container))
    await answered()
    expect(askConfirm.mock.calls[0][0]).toMatch(/Re-arm the ownership gate/)
    expect(askConfirm.mock.calls[0][0]).toMatch(/stops once again/)
    expect(onAction.mock.calls).toEqual([['install', { ...INSTALL, ownershipGate: true }]])
  })

  // A row toggle moves the hash, so a switch click that bubbled to one would show here.
  it('a click on the switch leaves the dropdown open', async () => {
    window.location.hash = '#/item/law/ownership'
    const { container } = render(openPage({ ...INSTALL, ownershipGate: true }))
    await waitFor(() => expect(ownSwitch(container)).toBeTruthy())
    fireEvent.click(ownSwitch(container))
    await answered()
    expect(askConfirm).toHaveBeenCalledTimes(1)
    expect(window.location.hash).toBe('#/item/law/ownership')
    expect(ownRow(container).getAttribute('aria-expanded')).toBe('true')
    expect(gateLine(container)).toBeTruthy()
  })

  // The rungs by rank: Dictates, Your rules, Ethos, Doctrines. The gate sits in the Ethos band, so
  // that rung warns, once; the Dictates rung counts laws alone.
  it('warns on the Ethos rung, counted once, and never on the Dictates rung', async () => {
    const { container } = render(gatePage({ ...INSTALL, ownershipGate: false }))
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    expect(pillsOf(container).slice(0, 3)).toEqual(['always', 'yours', '1 gate off'])
  })

  it('reads "always" on both rungs while armed', async () => {
    const { container } = render(gatePage({ ...INSTALL, ownershipGate: true }))
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    expect(pillsOf(container).slice(0, 3)).toEqual(['always', 'yours', 'always'])
  })

  it('stays apart from a law gate that is off: each rung counts its own', async () => {
    const { container } = render(gatePage({ ...INSTALL, secretsGate: false, ownershipGate: false }))
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    expect(pillsOf(container).slice(0, 3)).toEqual(['1 gate off', 'yours', '1 gate off'])
  })

  // A switch, not a rule: INV holds 3 laws and the band 5 sections, and the gate adds to neither
  // rung's line nor the Dictates tab. Gated is about hooks, so it is there.
  it('counts as no rule or section, and the Gated view keeps the row while armed', async () => {
    const { container } = render(gatePage({ ...INSTALL, ownershipGate: true }))
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    expect(container.querySelector('.ladder').textContent).toContain('3 active')
    expect(container.querySelector('.ladder').textContent).toContain('5 sections')
    expect(screen.getByRole('button', { name: 'Dictates 3' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Gated/ }))
    expect(ownRow(container)).toBeTruthy()
    expect(container.querySelector('[data-addr="II"]')).toBeNull()
  })

  // The Ethos band sits above the tabs, so every tab shows the row, and Gated counts the gate on
  // each: the Dictates tab adds laws I and III to it, the Doctrines tab process.5 (ops.2's pack is
  // not built in, and its root-scan hook goes with its text, so it does not count).
  it('shows under every tab, and counts in Gated on each', async () => {
    const { container } = render(gatePage({ ...INSTALL, ownershipGate: true }))
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /^Dictates/ }))
    expect(ownRow(container)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Gated 3' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Doctrines/ }))
    expect(ownRow(container)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Gated 2' })).toBeTruthy()
  })

  // Off, a hook enforces nothing, so Gated stops counting it: Dictates I and III, process.5.
  // The row stays, as the sections around it do, and says Gate off.
  it('leaves the Gated count while off, and the row stays', async () => {
    const { container } = render(gatePage({ ...INSTALL, ownershipGate: false }))
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Gated 3' }))
    expect(ownRow(container).querySelector('.law-enf').textContent).toBe('Gate off')
  })

  // The switch rebuilds at once, so it never stages: Changed has nothing of it to count.
  it('counts nothing in Changed, and the view keeps the row', async () => {
    const { container } = render(gatePage({ ...INSTALL, ownershipGate: false }))
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Changed 0' }))
    expect(ownRow(container).querySelector('.law-enf').textContent).toBe('Gate off')
  })

  it('stays through the text filter, and the gate counts as a match', async () => {
    const { container } = render(gatePage({ ...INSTALL, ownershipGate: true }))
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    fireEvent.change(screen.getByLabelText('Filter rules'), { target: { value: 'nothing-at-all' } })
    expect(ownRow(container)).toBeTruthy()
    expect(screen.getByText('No matching rules')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Filter rules'), { target: { value: 'ownership gate' } })
    // The gate is the match, so the empty state must not deny it from under its row.
    expect(screen.queryByText('No matching rules')).toBeNull()
  })

  // Unfiltered, the gate is no content of a tier: a tier with nothing in it still says so.
  it('leaves an empty tier its empty state', async () => {
    api.catalog.mockResolvedValue({ section: 'laws', items: [...ONT, ONT_OWN, ...INV] })
    const { container } = render(gatePage({ ...INSTALL, ownershipGate: true }))
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /^Doctrines/ }))
    expect(ownRow(container)).toBeTruthy()
    expect(screen.getByText('Nothing in this tier')).toBeTruthy()
  })

  // The ledger keys it `ownership`: the card names the gate and reads it off. The jump keeps that
  // address in the hash, and the page opens the Ownership row for it, so the gate line shows. No
  // tab or view hides the row, so the jump leaves both alone.
  it('a jump from the Gate asks card opens the row, shows the gate line, and lights it', async () => {
    window.location.hash = '#/laws'
    const page = (selected) => (
      <Laws
        selected={selected}
        overview={{ install: { ...INSTALL, ownershipGate: false } }}
        setup={{ gates: { asks: { ownership: 2, 'law-1': 1 }, total: 3, standing_down: [] } }}
        onAction={() => {}}
      />
    )
    const { container, rerender } = render(page())
    await waitFor(() => expect(ownRow(container)).toBeTruthy())
    const entry = () => document.querySelectorAll('.gate-row')[1]
    expect(entry().querySelector('.gate-name').textContent).toBe('Ownership gate')
    expect(entry().querySelector('.off').textContent).toBe('off · OpenCode · global')
    // No install list is read here, so the pick has no slot and no colour.
    expect(entry().querySelector('.off .lr-dot')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Doctrines/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Gated/ }))
    expect(gateLine(container)).toBeNull()
    fireEvent.click(entry())
    expect(window.location.hash).toBe('#/item/law/ownership')
    rerender(page('ownership'))
    await waitFor(() => expect(ownRow(container).classList.contains('law-flash')).toBe(true))
    expect(ownRow(container).getAttribute('aria-expanded')).toBe('true')
    expect(gateLine(container).querySelector('.law-asks').textContent).toBe('2 asks')
    expect(ownSwitch(container)).toBeTruthy()
    expect(api.item).toHaveBeenCalledWith('law', 'ont:ownership')
    const pressed = (name) => screen.getByRole('button', { name }).getAttribute('aria-pressed')
    expect(pressed(/^Doctrines/)).toBe('true')
    expect(pressed(/^Gated/)).toBe('true')
  })

  // `#/item/law/ownership` is also the Overview's link: it must find the row by its section.
  it('a deep link to the gate scrolls to the Ownership row', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const top = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockReturnValue({ top: 0, bottom: 10 })
    try {
      const { container } = render(openPage({ ...INSTALL, ownershipGate: true }))
      await waitFor(() => expect(scroll).toHaveBeenCalled())
      expect(scroll.mock.contexts[0]).toBe(ownRow(container))
    } finally {
      top.mockRestore()
      delete Element.prototype.scrollIntoView
    }
  })
})

// ---------------------------------------------------------------------------------------------
// Laws I and III get the same switch (`--no-secrets-gate`, `--no-done-gate`, user decision
// 2026-10-18), read off `overview.install.secretsGate` / `doneGate`. Every row has two toggle
// columns, Rule text and Hook gate. A Dictate's text cannot be excluded, so its Rule text cell is
// locked, and a law with no hook leaves the Hook gate cell empty: there is nothing to switch.

const lawRow = (c, addr) => c.querySelector(`[data-addr="${addr}"]`)

// Doctrine rigor 5 holds two switches that must not be confused, one per column: Rule text keeps
// the rule's text (it applies once the switches settle), Hook gate keeps the hook (it rebuilds at
// once). Owner rule 2026-11: excluding the text switches the gate off in the same rebuild, and including it again offers,
// checked by default, to re-arm the gate. The hooked rules with no switch show a locked cell.
describe('Constitution page — the External Gate switch', () => {
  const RIGOR5 = {
    ...DOC[0],
    name: 'rigor.5',
    title: 'Doctrine rigor 5 — External Gate',
    pack: 'rigor',
    packTitle: 'Rigor',
    klass: 'rigor',
    active: true,
    packActive: true,
  }
  const page = (install, onAction = () => {}) => (
    <Laws selected="rigor.5" overview={{ install }} onAction={onAction} />
  )
  const rigorRow = (c) => c.querySelector('[data-addr="rigor.5"]')
  const hookSw = (c) => c.querySelector('[aria-label="External gate: hook gate of External Gate"]')
  const note = (c, addr) => c.querySelector(`[data-addr="${addr}"] .law-note`)
  beforeEach(() => {
    api.catalog.mockResolvedValue({ section: 'laws', items: [...INV, ...DOC, RIGOR5] })
  })

  it('the row carries both switches, labelled apart, and the open row no gate line', async () => {
    const { container } = render(page({ ...INSTALL }))
    await waitFor(() => expect(hookSw(container)).toBeTruthy())
    expect(rigorRow(container).querySelector('.law-enf').textContent).toBe('Hook gate')
    const cells = rigorRow(container).querySelectorAll('.toggle-cell')
    expect(cells[0].querySelector('[role="switch"]')).toBe(sw(container, 'External Gate'))
    expect(cells[1].querySelector('[role="switch"]')).toBe(hookSw(container))
    expect(hookSw(container).getAttribute('aria-checked')).toBe('true')
    expect(container.querySelector('.law-gate')).toBeNull()
  })

  it('reads Gate off and drops out of the Gated view when the switch is off', async () => {
    const { container } = render(page({ ...INSTALL, externalGate: false }))
    await waitFor(() => expect(rigorRow(container)).toBeTruthy())
    await settled(container)
    expect(rigorRow(container).querySelector('.law-enf').textContent).toBe('Gate off')
    fireEvent.click(screen.getByRole('button', { name: /^Gated/ }))
    await waitFor(() => expect(rigorRow(container)).toBeNull())
  })

  it('the hook switch rebuilds with that key alone; the text switch only stages', async () => {
    const onAction = vi.fn()
    const { container } = render(page({ ...INSTALL }, onAction))
    await waitFor(() => expect(hookSw(container)).toBeTruthy())
    await settled(container)
    fireEvent.click(sw(container, 'External Gate'))
    expect(onAction).not.toHaveBeenCalled()
    fireEvent.click(sw(container, 'External Gate')) // back: nothing left to apply
    fireEvent.click(hookSw(container))
    await waitFor(() => expect(onAction).toHaveBeenCalled())
    expect(onAction.mock.calls).toEqual([['install', { ...INSTALL, externalGate: false }]])
  })

  it('excluding the text switches the gate off in the same rebuild, and the confirm says both', async () => {
    askConfirm.mockClear()
    const onAction = vi.fn()
    const { container } = render(page({ ...INSTALL }, onAction))
    await waitFor(() => expect(hookSw(container)).toBeTruthy())
    await settled(container)
    fireEvent.click(sw(container, 'External Gate'))
    // Staged off with the gate armed: the rebuild turns the gate off too, so no "still asks" note.
    expect(note(container, 'rigor.5')).toBeNull()
    await autoApplied()
    expect(askConfirm.mock.calls[0][0]).toMatch(
      /Excluding External Gate also switches the external gate off: its text goes, and its hook stops asking/,
    )
    expect(askConfirm.mock.calls[0][1].check).toBeUndefined()
    expect(onAction).toHaveBeenCalledTimes(1)
    const [, body] = onAction.mock.calls[0]
    expect(body.externalGate).toBe(false)
    // rigor 5 is its pack's only rule here, so the pack drops out of the build with it.
    expect(body.doctrines).not.toContain('rigor')
  })

  // Deployed excluded, gate off: including the text offers to re-arm, checked by default.
  const excludedOff = () => {
    api.catalog.mockResolvedValue({
      section: 'laws',
      items: [...INV, ...DOC, { ...RIGOR5, active: false }],
    })
  }
  it('including the text again offers to re-arm the gate, checked, and re-arms on yes', async () => {
    excludedOff()
    askConfirm.mockClear()
    const onAction = vi.fn()
    const { container } = render(page({ ...INSTALL, externalGate: false }, onAction))
    await waitFor(() => expect(hookSw(container)).toBeTruthy())
    await settled(container)
    fireEvent.click(sw(container, 'External Gate'))
    await autoApplied()
    expect(askConfirm.mock.calls[0][1].check).toEqual({
      label: 'Also turn the external gate back on',
      checked: true,
    })
    expect(askConfirm.mock.calls[0][0]).toMatch(/stays off unless you tick the box/)
    expect(onAction.mock.calls[0][1].externalGate).toBe(true)
  })

  it('an unticked re-arm box brings the text back and leaves the gate off', async () => {
    excludedOff()
    askConfirm.mockClear()
    askConfirm.mockResolvedValueOnce({ checked: false })
    const onAction = vi.fn()
    const { container } = render(page({ ...INSTALL, externalGate: false }, onAction))
    await waitFor(() => expect(hookSw(container)).toBeTruthy())
    await settled(container)
    fireEvent.click(sw(container, 'External Gate'))
    await autoApplied()
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction.mock.calls[0][1].externalGate).toBe(false)
    expect(onAction.mock.calls[0][1].doctrines).toContain('rigor')
  })

  // Excluding the rule drops its text; with the gate re-armed by hand the hook still asks, so it
  // stays Gated and says so on the row. With the gate off the note would be false, and is absent.
  it('a deployed exclusion with an armed gate stays Gated and notes that the hook still asks', async () => {
    api.catalog.mockResolvedValue({
      section: 'laws',
      items: [...INV, ...DOC, { ...RIGOR5, active: false }],
    })
    const { container } = render(page({ ...INSTALL }))
    await waitFor(() => expect(rigorRow(container)).toBeTruthy())
    await settled(container)
    expect(rigorRow(container).querySelector('.law-enf').textContent).toBe('Hook gate')
    expect(note(container, 'rigor.5').textContent).toBe('Text excluded; the hook still asks.')
    fireEvent.click(screen.getByRole('button', { name: /^Gated/ }))
    await waitFor(() => expect(container.querySelector('[data-addr="process.5"]')).toBeTruthy())
    expect(rigorRow(container)).toBeTruthy()
  })

  it('no note on a deployed exclusion whose gate is off', async () => {
    excludedOff()
    const { container } = render(page({ ...INSTALL, externalGate: false }))
    await waitFor(() => expect(rigorRow(container)).toBeTruthy())
    await settled(container)
    expect(note(container, 'rigor.5')).toBeNull()
  })

  it('the confirm names the stale-shim rule', async () => {
    askConfirm.mockClear()
    const { container } = render(page({ ...INSTALL }))
    await waitFor(() => expect(hookSw(container)).toBeTruthy())
    await settled(container)
    fireEvent.click(hookSw(container))
    await waitFor(() => expect(askConfirm).toHaveBeenCalled())
    expect(askConfirm.mock.calls[0][0]).toMatch(/geneseed rebuild-all first/)
  })

  it('shows no switch while it cannot act', async () => {
    const { container } = render(<Laws selected="rigor.5" />)
    await waitFor(() => expect(rigorRow(container)).toBeTruthy())
    expect(hookSw(container)).toBeNull()
    expect(rigorRow(container).querySelector('.toggle-cell')).toBeNull()
  })

  // A hook with no switch shows a locked cell, never a toggle. Consent Before Push's hook goes
  // with its text (`--no-consent`), so it reads "with text" and never "still asks"; Bob's
  // tool-gate never gets that flag, so the reason says Bob still logs its warning. Commands Must
  // Return's hook goes with its text too (owner decision 2026-11-08): ops.2 is excluded here (its
  // pack is not built in), so it reads "with text" and carries no still-asks note. Craft rules have
  // no hook, and their Hook gate cell is empty.
  it('locked cells for hooks with no switch, the still-asks note only where true, and empty cells for no hook', async () => {
    const { container } = render(page({ ...INSTALL }))
    await settled(container)
    const hookCellOf = (addr) => container.querySelectorAll(`[data-addr="${addr}"] .toggle-cell`)[1]
    expect(hookCellOf('process.5').querySelector('[role="switch"]')).toBeNull()
    expect(hookCellOf('process.5').textContent).toMatch(/^with text: No switch of its own/)
    expect(hookCellOf('process.5').textContent).toMatch(/\(Bob still logs its warning\)\.$/)
    expect(hookCellOf('ops.2').textContent).toMatch(
      /^with text: No switch of its own: excluding Commands Must Return, or its pack, drops its hook/,
    )
    expect(hookCellOf('craft.1').textContent).toBe('')
    expect(note(container, 'ops.2')).toBeNull()
    expect(note(container, 'process.5')).toBeNull()
    expect(note(container, 'craft.3')).toBeNull()
    fireEvent.click(sw(container, 'Consent Before Push'))
    expect(note(container, 'process.5')).toBeNull()
  })

  it('excluding a rule whose hook goes with its text says the hook goes too', async () => {
    askConfirm.mockClear()
    api.catalog.mockResolvedValue({
      section: 'laws',
      items: [
        ...INV,
        ...DOC.map((d) => (d.pack === 'ops' ? { ...d, active: true, packActive: true } : d)),
      ],
    })
    const { container } = render(page({ ...INSTALL }))
    await settled(container)
    expect(note(container, 'ops.2')).toBeNull()
    fireEvent.click(sw(container, 'Commands Must Return'))
    expect(note(container, 'ops.2')).toBeNull()
    await autoApplied()
    expect(askConfirm.mock.calls[0][0]).toMatch(
      /Excluding Commands Must Return also drops its hook: it stops asking on every host\./,
    )
    expect(askConfirm.mock.calls[0][0]).not.toMatch(/still asks/)
  })
})

describe('Constitution page — the secrets and done gate switches', () => {
  beforeEach(() => {
    api.catalog.mockResolvedValue({ section: 'laws', items: [...INV, LAW4, ...DOC] })
  })

  it('an armed install shows a hook switch on I, III and IV, a locked text cell on each law, and no hook cell on II', async () => {
    const { container } = render(gatePage({ ...INSTALL }))
    await waitFor(() => expect(lawRow(container, 'IV')).toBeTruthy())
    for (const [addr, label] of [
      ['I', 'Secrets gate'],
      ['III', 'Done gate'],
      ['IV', 'Deletion gate'],
    ]) {
      const s = lawRow(container, addr).querySelector('[role="switch"]')
      expect(s.getAttribute('aria-label')).toMatch(new RegExp(`^${label}: hook gate of `))
      expect(s.getAttribute('aria-checked')).toBe('true')
      expect(lawRow(container, addr).querySelector('.law-enf').textContent).toBe('Hook gate')
    }
    expect(lawRow(container, 'II').querySelector('[role="switch"]')).toBeNull()
    const cells = [...lawRow(container, 'II').querySelectorAll('.toggle-cell')]
    expect(cells.length).toBe(2)
    expect(cells[0].textContent).toMatch(/^locked: A Dictate cannot be excluded/)
    expect(cells[1].textContent).toBe('')
    expect(
      [...container.querySelectorAll('.law-rowhead')[1].querySelectorAll(':scope > span')]
        .slice(-4)
        .map((e) => e.textContent),
    ).toEqual(['Status', 'Rule text', 'Enforced by', 'Hook gate'])
    expect(lawRow(container, 'II').querySelector('.law-enf').textContent).toBe('Instruction')
  })

  // Rule VIII's switch is the test note, by the owner's ask: the row reads Hook gate or Gate off.
  it('Rule VIII carries the test note switch and rebuilds with that key alone', async () => {
    const LAW8 = { ...LAW4, name: 'VIII', title: 'Rule VIII — Radix Sananda · Cure the Cause' }
    api.catalog.mockResolvedValue({ section: 'laws', items: [...INV, LAW8, ...DOC] })
    const onAction = vi.fn()
    const { container } = render(gatePage({ ...INSTALL }, onAction))
    await waitFor(() => expect(lawRow(container, 'VIII')).toBeTruthy())
    expect(lawRow(container, 'VIII').querySelector('.law-enf').textContent).toBe('Hook gate')
    const s = lawRow(container, 'VIII').querySelector('[role="switch"]')
    expect(s.getAttribute('aria-label')).toBe('Test note: hook gate of Cure the Cause')
    fireEvent.click(s)
    await waitFor(() => expect(onAction).toHaveBeenCalled())
    expect(onAction.mock.calls).toEqual([['install', { ...INSTALL, testNote: false }]])
  })

  it('Rule VIII reads Gate off when the test note is off', async () => {
    const LAW8 = { ...LAW4, name: 'VIII', title: 'Rule VIII — Radix Sananda · Cure the Cause' }
    api.catalog.mockResolvedValue({ section: 'laws', items: [...INV, LAW8, ...DOC] })
    const { container } = render(gatePage({ ...INSTALL, testNote: false }))
    await waitFor(() => expect(lawRow(container, 'VIII')).toBeTruthy())
    expect(lawRow(container, 'VIII').querySelector('.law-enf').textContent).toBe('Gate off')
  })

  it('a law whose gate is off reads Gate off; its neighbours stay armed', async () => {
    const { container } = render(gatePage({ ...INSTALL, secretsGate: false }))
    await waitFor(() => expect(lawRow(container, 'I')).toBeTruthy())
    expect(lawRow(container, 'I').querySelector('.law-enf').textContent).toBe('Gate off')
    expect(
      container.querySelector('[aria-label^="Secrets gate:"]').getAttribute('aria-checked'),
    ).toBe('false')
    expect(lawRow(container, 'III').querySelector('.law-enf').textContent).toBe('Hook gate')
    expect(lawRow(container, 'IV').querySelector('.law-enf').textContent).toBe('Hook gate')
  })

  it('flipping the done gate asks, then rebuilds once with that one key flipped', async () => {
    const onAction = vi.fn()
    const { container } = render(gatePage({ ...INSTALL, doneGate: true }, onAction))
    await waitFor(() => expect(container.querySelector('[aria-label^="Done gate:"]')).toBeTruthy())
    fireEvent.click(container.querySelector('[aria-label^="Done gate:"]'))
    await answered()
    expect(askConfirm).toHaveBeenCalledTimes(1)
    expect(askConfirm.mock.calls[0][0]).toMatch(/done gate off/)
    expect(askConfirm.mock.calls[0][0]).toMatch(/text still binds/)
    expect(onAction.mock.calls).toEqual([['install', { ...INSTALL, doneGate: false }]])
  })

  it('re-arming the secrets gate asks to re-arm', async () => {
    const onAction = vi.fn()
    const { container } = render(gatePage({ ...INSTALL, secretsGate: false }, onAction))
    await waitFor(() =>
      expect(container.querySelector('[aria-label^="Secrets gate:"]')).toBeTruthy(),
    )
    fireEvent.click(container.querySelector('[aria-label^="Secrets gate:"]'))
    await answered()
    expect(askConfirm.mock.calls[0][0]).toMatch(/Re-arm the secrets gate/)
    expect(onAction.mock.calls).toEqual([['install', { ...INSTALL, secretsGate: true }]])
  })

  it('without an install to rebuild there is no toggle column at all', async () => {
    const { container } = render(gatePage(null, undefined))
    await waitFor(() => expect(lawRow(container, 'I')).toBeTruthy())
    expect(container.querySelector('[role="switch"][aria-label$="gate"]')).toBeNull()
    expect(container.querySelector('.no-gate')).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------
// One rule row, opened: its body, its fetch lifecycle, and what a screen reader hears.

describe('Constitution page — an opened rule', () => {
  it('renders the body as Markdown: bold and a numbered list, no stray asterisk', async () => {
    // The old inline formatter knew `code` and *em* only, so Telos's **bold** list rendered
    // as a stray `*` and inverted emphasis, all in one paragraph.
    api.item.mockResolvedValue({ body: '**First** rule.\n\n1. one\n2. two\n' })
    const { container } = render(<Laws selected="ont:telos" />)
    await waitFor(() => expect(container.querySelector('.law-expand strong')).toBeTruthy())
    const body = container.querySelector('.law-expand')
    expect(body.querySelector('strong').textContent).toBe('First')
    expect(body.querySelectorAll('li').length).toBe(2)
    expect(body.textContent).not.toContain('*')
  })

  it('shows a failed fetch with a Retry that fetches again', async () => {
    // A rejected fetch used to show "Loading…" for ever: the error was never read.
    api.item.mockRejectedValueOnce(new Error('daemon gone'))
    render(<Laws selected="II" />)
    // The alert is ErrorState's: the message and its Retry, together.
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('daemon gone'))
    expect(screen.queryByText(/The canonical text/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByText(/The canonical text/)).toBeTruthy())
    expect(api.item).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a closed and reopened rule is served from the cache, not fetched again', async () => {
    // A row click only moves the hash, so the open state is driven by `selected` here.
    const { rerender } = render(<Laws selected="II" />)
    await waitFor(() => expect(screen.getByText(/The canonical text/)).toBeTruthy())
    rerender(<Laws />)
    await waitFor(() => expect(screen.queryByText(/The canonical text/)).toBeNull())
    rerender(<Laws selected="II" />)
    expect(screen.getByText(/The canonical text/)).toBeTruthy()
    expect(api.item.mock.calls.filter(([, a]) => a === 'II').length).toBe(1)
  })

  it('a new data revision fetches an open rule again', async () => {
    // A rebuild or a theme change bumps `dataRev`: the cached body is the old install's text.
    const { rerender } = render(<Laws selected="II" dataRev={1} />)
    await waitFor(() => expect(screen.getByText(/The canonical text/)).toBeTruthy())
    rerender(<Laws selected="II" dataRev={2} />)
    await waitFor(() => expect(api.item.mock.calls.filter(([, a]) => a === 'II').length).toBe(2))
  })

  it('renders a hostile body inert: no handler, no script, no javascript: link', async () => {
    // A rule body is Markdown from disk, so it goes through the shared sanitizer.
    api.item.mockResolvedValue({
      body: '<img src=x onerror="alert(1)"><script>x</script>\n\n[a](javascript:alert(1))',
    })
    const { container } = render(<Laws selected="II" />)
    await waitFor(() => expect(container.querySelector('.law-expand .markdown')).toBeTruthy())
    const body = container.querySelector('.law-expand')
    expect(body.querySelector('[onerror]')).toBeNull()
    expect(body.querySelector('script')).toBeNull()
    const hrefs = [...body.querySelectorAll('[href]')].map((a) => a.getAttribute('href'))
    expect(hrefs.filter((h) => /^\s*javascript:/i.test(h))).toEqual([])
  })

  it('a row button names the rule, not every column run together', async () => {
    // The accessible name was "› II One Intent, One Act Active Instruction"; it is now the
    // number, the name, the status and the enforcement, and it points at the body it opens.
    const { container } = render(<Laws selected="II" />)
    await waitFor(() => expect(container.querySelector('.law-expand')).toBeTruthy())
    const btn = screen.getByRole('button', { name: 'II One Intent, One Act, Active, Instruction' })
    expect(btn.getAttribute('type')).toBe('button')
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    const id = btn.getAttribute('aria-controls')
    expect(id).toBeTruthy()
    expect(document.getElementById(id)).toBe(container.querySelector('.law-expand'))
    // An ethos section has no number: its name opens the label.
    expect(screen.getByRole('button', { name: 'Telos, Always, Instruction' })).toBeTruthy()
  })

  // A rule a hook gates explains that hook in its opened row, folded, after the rule text, with
  // or without an install to act on: Rule I and process 5 (no switch) both show it. A text-only
  // rule, Rule II, shows nothing new.
  it('a hooked rule folds "What the hook does" after its text; a text-only rule has none', async () => {
    const hook = (c) => c.querySelector('.law-expand details.law-hook')
    const { container, rerender } = render(<Laws selected="I" />)
    await waitFor(() => expect(screen.getByText(/The canonical text/)).toBeTruthy())
    expect(hook(container).querySelector('summary').textContent).toBe('What the hook does')
    expect(hook(container).open).toBe(false)
    expect([...hook(container).querySelectorAll('dt')].map((e) => e.textContent)).toEqual([
      'Triggers on',
      'Per host',
      'Does not see',
      'If switched off',
    ])
    expect(hook(container).textContent).toContain('Bob refuses the write')
    expect(
      screen.getByText(/The canonical text/).compareDocumentPosition(hook(container)) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    rerender(<Laws selected="process.5" />)
    await waitFor(() => expect(hook(container)).toBeTruthy())
    expect(hook(container).textContent).toContain('onto the main branch')
    rerender(<Laws selected="II" />)
    await waitFor(() => expect(screen.getByText(/The canonical text/)).toBeTruthy())
    expect(container.querySelector('.law-hook')).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------
// The Gate asks card on an install whose deletion gate is OFF: Rule IV's past asks stay in the
// ledger, but the gate asks nothing now, so its entry must not lead the card as if it did.

describe('Constitution page — the Gate asks card', () => {
  beforeEach(() => {
    api.catalog.mockResolvedValue({ section: 'laws', items: [...INV, LAW4, ...DOC] })
  })

  it('a disarmed gate sorts last, reads off, and its bar loses the warning', async () => {
    render(
      <Laws
        overview={{ install: { ...INSTALL, deletionGate: false } }}
        setup={{ gates: { asks: { 'law-4': 135, 'process-1': 6 }, total: 141, standing_down: [] } }}
      />,
    )
    await waitFor(() => expect(document.querySelectorAll('.gate-row').length).toBe(2))
    const [first, second] = document.querySelectorAll('.gate-row')
    // The bar is the row button's sibling in the same entry (a button may not hold a div).
    const bar = (row) => row.closest('li').querySelector('[role="img"]')
    expect(first.textContent).toContain('Process rule 1')
    expect(first.querySelector('.off')).toBeNull()
    expect(bar(first).querySelector('.tone-warn')).toBeTruthy()
    expect(second.querySelector('.gate-name').textContent).toBe('Deletion Is Deliberate')
    expect(second.querySelector('.gate-name').classList.contains('dim')).toBe(true)
    // The switch is one install's, inside a card of every install's asks: a sr-only name says which,
    // and one legend in the panel names it once.
    expect(second.querySelector('.off').textContent).toBe('off · OpenCode · global')
    expect(document.querySelector('.lib-legend').textContent).toBe('OpenCode · global')
    expect(bar(second).querySelector('.tone-warn')).toBeNull()
    expect(bar(second).querySelector('.tone-accent')).toBeTruthy()
    // Each bar is named by its gate, so a reader can tell them apart; the count is against the
    // busiest gate (135 asks). process.1 has no row in this fixture, so a plain name stands in.
    expect(bar(first).getAttribute('aria-label')).toBe('Process rule 1 asks: 6 of 135')
    expect(bar(second).getAttribute('aria-label')).toBe('Deletion Is Deliberate asks: 135 of 135')
    expect(first.querySelector('[role="img"]')).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------
// The tier nouns come from the install's theme (`nouns` on /api/catalog/laws); an older daemon
// sends none, and the page then keeps the names it always printed.

describe('Constitution page — themed tier nouns', () => {
  it('names the tiers in the theme voice when the payload carries nouns', async () => {
    api.catalog.mockResolvedValue({
      ...PAYLOAD,
      nouns: { ontology: 'Credo', law: 'Dictate', laws: 'Dictates', doctrines: 'Doctrinae' },
    })
    const { container } = render(<Laws />)
    await waitFor(() => expect(container.querySelector('.band-head')).toBeTruthy())
    await act(async () => {})
    expect([...container.querySelectorAll('.tier-name')].map((n) => n.textContent)).toEqual([
      'Dictates',
      'Your rules',
      'Credo',
      'Doctrinae',
    ])
    expect(container.querySelector('.band-head .tier-h').textContent).toBe('Credo')
    expect(screen.getByRole('button', { name: /^Doctrinae/ })).toBeTruthy()
  })

  it('uses the neutral rule noun in the rank line', async () => {
    api.catalog.mockResolvedValue({
      ...PAYLOAD,
      nouns: { ontology: 'Ethos', law: 'Rule', laws: 'Rules', doctrines: 'Doctrines' },
    })
    const { container } = render(<Laws />)
    await waitFor(() => expect(container.querySelector('.band-head')).toBeTruthy())
    await act(async () => {})
    expect([...container.querySelectorAll('.band-head .tier-h')].map((h) => h.textContent)).toEqual(
      ['Ethos', 'Rules', 'Craft', 'Process', 'Ops'],
    )
    expect(container.querySelectorAll('.tier-rule')[1].textContent).toBe(
      'May tighten a Rule, never repeal one.',
    )
    expect(screen.getByRole('button', { name: /^Rules/ })).toBeTruthy()
  })

  it('falls back to Ethos, Dictates and Doctrines without nouns', async () => {
    const { container } = render(<Laws />)
    await waitFor(() => expect(container.querySelector('.band-head')).toBeTruthy())
    await act(async () => {})
    expect([...container.querySelectorAll('.tier-name')].map((n) => n.textContent)).toEqual([
      'Dictates',
      'Your rules',
      'Ethos',
      'Doctrines',
    ])
    expect(screen.getByRole('button', { name: /^Dictates/ })).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------------------------
// The V6b layout (the "precedence ladder" mockup): the two narrowing toggles beside the tier
// tabs, folding packs, the asks count on a gated row, the rung state pills, ranks 5 and 6, and
// the bar that holds every change a failed rebuild left staged, with its Review / Revert / Retry.

describe('Constitution page — the ladder layout', () => {
  // Gated: a hook enforces the row now. In the fixture that is laws I and III, process.5 and the
  // ownership gate; law II is text-only and no craft rule has a hook. ops.2's pack is not built in,
  // and its root-scan hook goes with its text, so it is not gated.
  it('narrows to the hook-gated rules, and back with a second click', async () => {
    const { container } = render(withInstall())
    await settled(container)
    const gated = screen.getByRole('button', { name: 'Gated 4' })
    fireEvent.click(gated)
    expect(gated.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Sealed Secrets')).toBeTruthy()
    expect(screen.getByText('Consent Before Push')).toBeTruthy()
    expect(screen.queryByText('One Intent, One Act')).toBeNull()
    expect(screen.queryByText('Automate Repetition')).toBeNull()
    expect(screen.queryByText('Commands Must Return')).toBeNull()
    fireEvent.click(gated)
    expect(gated.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByText('Automate Repetition')).toBeTruthy()
  })

  // Changed: a doctrine rule whose staged switch differs from the install. Nothing is staged at
  // first; switching craft.3 on stages exactly one. The default `onAction` returns no job id,
  // i.e. a refused rebuild, which is what leaves the change staged and brings the bar up.
  it('narrows to the staged changes, which the bar lists and reviews', async () => {
    const { container } = render(withInstall())
    await settled(container)
    expect(screen.getByRole('button', { name: 'Changed 0' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Unapplied changes' })).toBeNull()
    fireEvent.click(sw(container, 'Documentation in Step'))
    await autoApplied()
    // Hide the staged row three ways; Review must lift all three.
    fireEvent.click(screen.getByRole('button', { name: 'Craft' }))
    fireEvent.click(screen.getByRole('button', { name: /^Dictates/ }))
    fireEvent.change(screen.getByLabelText('Filter rules'), { target: { value: 'Sealed' } })
    expect(container.querySelector('[data-addr="craft.3"]')).toBeNull()
    const bar = screen.getByRole('region', { name: 'Unapplied changes' })
    expect(bar.querySelector('.law-bar-n').textContent).toBe('Rebuild failed · 1 unapplied change')
    expect([...bar.querySelectorAll('.badge')].map((b) => b.textContent)).toEqual([
      '+ craft 3 Documentation in Step',
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }))
    expect(screen.getByRole('button', { name: 'Changed 1' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(screen.queryByText('Sealed Secrets')).toBeNull()
    expect(screen.queryByText('Automate Repetition')).toBeNull()
    expect(container.querySelector('[data-addr="craft.3"]')).toBeTruthy()
    expect(screen.getByLabelText('Filter rules').value).toBe('')
  })

  it('Revert in the bar drops the staged selection and the bar with it', async () => {
    const { container } = render(withInstall())
    await settled(container)
    fireEvent.click(sw(container, 'English Configuration'))
    await autoApplied()
    expect(sw(container, 'English Configuration').getAttribute('aria-checked')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }))
    expect(sw(container, 'English Configuration').getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByRole('region', { name: 'Unapplied changes' })).toBeNull()
  })

  it('folds a pack under its heading, and a gate jump unfolds it', async () => {
    window.location.hash = '#/laws'
    const { container } = render(
      <Laws setup={{ gates: { asks: { 'process-5': 4 }, total: 4, standing_down: [] } }} />,
    )
    await waitFor(() => expect(container.querySelector('[data-addr="process.5"]')).toBeTruthy())
    const fold = screen.getByRole('button', { name: 'Process' })
    expect(fold.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(fold)
    expect(fold.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-addr="process.5"]')).toBeNull()
    expect(screen.getByText('Automate Repetition')).toBeTruthy() // the other packs stay open
    fireEvent.click(document.querySelector('.gate-row'))
    expect(window.location.hash).toBe('#/item/law/process.5')
  })

  // The jump changes the hash; the page reads it back as `selected`. Rendered with the address
  // selected, a folded pack holding it cannot stay folded, or the jump finds no row.
  it('never folds the pack that holds the open rule', async () => {
    window.location.hash = '#/laws'
    const { container, rerender } = render(<Laws />)
    await waitFor(() => expect(screen.getByText('Consent Before Push')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Process' }))
    expect(container.querySelector('[data-addr="process.5"]')).toBeNull()
    rerender(<Laws selected="process.5" />)
    expect(container.querySelector('[data-addr="process.5"]')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Process' }).getAttribute('aria-expanded')).toBe(
      'true',
    )
    await act(async () => {})
  })

  it('prints a gated rule’s ask count from the gate ledger', async () => {
    const { container } = render(
      <Laws
        setup={{ gates: { asks: { 'process-5': 4, 'law-1': 1 }, total: 5, standing_down: [] } }}
      />,
    )
    await waitFor(() => expect(container.querySelector('[data-addr="process.5"]')).toBeTruthy())
    expect(container.querySelector('[data-addr="process.5"] .law-asks').textContent).toBe('4 asks')
    expect(container.querySelector('[data-addr="I"] .law-asks').textContent).toBe('1 ask')
    expect(container.querySelector('[data-addr="II"] .law-asks')).toBeNull()
  })

  // With status' class split (`by_class`, `class_labels`), a rule's count says what happened:
  // the done gate's records on Rule III sent the agent back and asked nobody, so the row never
  // reads "asks". The card heads "Gate events", sums the classes, and splits each entry.
  const SPLIT = {
    asks: { 'law-3': 7, 'process-5': 2 },
    asked: { 'process-5': 2 },
    classes: { asked: 2, 'sent-back': 5, blocked: 0, ended: 2, unknown: 0 },
    by_class: {
      'law-3': { asked: 0, 'sent-back': 5, blocked: 0, ended: 2, unknown: 0 },
      'process-5': { asked: 2, 'sent-back': 0, blocked: 0, ended: 0, unknown: 0 },
    },
    class_labels: {
      asked: 'asked you',
      'sent-back': 'sent the agent back',
      blocked: 'blocked',
      ended: 'turn ended unproven',
      unknown: 'unknown',
    },
    total: 9,
    standing_down: [],
  }
  it('prints a gated rule’s count by class when status sends the split', async () => {
    const { container } = render(<Laws setup={{ gates: SPLIT }} />)
    await waitFor(() => expect(container.querySelector('[data-addr="III"]')).toBeTruthy())
    expect(container.querySelector('[data-addr="III"] .law-asks').textContent).toBe(
      'sent the agent back 5 · turn ended unproven 2',
    )
    expect(container.querySelector('[data-addr="process.5"] .law-asks').textContent).toBe(
      'asked you 2',
    )
  })

  it('heads the card "Gate events" and splits it by class', () => {
    render(<GateAsks gates={SPLIT} byAddr={{}} onJump={() => {}} />)
    expect(screen.getByRole('heading', { name: 'Gate events' })).toBeTruthy()
    expect(
      screen.getByText('asked you 2 · sent the agent back 5 · blocked 0 · turn ended unproven 2'),
    ).toBeTruthy()
    const rows = [...document.querySelectorAll('.gate-row')]
    expect(rows.map((r) => r.querySelector('.gate-split').textContent)).toEqual([
      'sent the agent back 5 · turn ended unproven 2',
      'asked you 2',
    ])
  })

  // Each rung's pill: Dictates and Ethos always bind; Your rules are yours; Doctrines count the
  // rules the install excludes (craft.3, ops.1, ops.2 in the fixture). A switched-off gate is
  // the one way the Dictates or Ethos rung stops reading "always".
  it('marks each rung with its state, and lists ranks 5 and 6 below', async () => {
    const { container } = render(withInstall())
    await settled(container)
    const pills = [...container.querySelectorAll('.tier-pill')].map((p) => p.textContent)
    expect(pills).toEqual(['always', 'yours', 'always', '3 excluded'])
    expect([...container.querySelectorAll('.ladder-low')].map((r) => r.textContent)).toEqual([
      'RANK 5 Mode — binds how work runs',
      'RANK 6 Profile, posture, voice — inform only; never bind',
    ])
  })

  it('a Dictates rung whose gate is off says so', async () => {
    const { container } = render(
      <Laws overview={{ install: { ...INSTALL, secretsGate: false } }} onAction={() => {}} />,
    )
    await settled(container)
    expect(container.querySelector('.tier-pill').textContent).toBe('1 gate off')
  })

  it('names the install in the eyebrow', async () => {
    const { container } = render(
      <Laws
        overview={{ theme: 'imperial', install: { ...INSTALL, footprint: 'lean' } }}
        onAction={() => {}}
      />,
    )
    await settled(container)
    expect(container.querySelector('.page-head .eyebrow').textContent).toBe(
      'imperial · lean footprint · OpenCode · global',
    )
  })
})

describe('Constitution page — hostile or empty inputs', () => {
  // The open rule's address comes from the URL hash, so it can hold a quote; the scroll's
  // selector escapes it rather than throw inside the animation frame.
  it('scrolls to a hash holding a quote without throwing', async () => {
    const frames = []
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => {
      frames.push(f)
      return frames.length
    })
    try {
      render(<Laws selected={'II"]'} />)
      await waitFor(() => expect(frames.length).toBeGreaterThan(0))
      expect(() => frames.forEach((f) => f(0))).not.toThrow()
    } finally {
      raf.mockRestore()
    }
  })

  // No ceiling: the tier reports the count and the tokens, and an empty file draws an empty bar.
  it('draws an empty Your rules bar when no rule exists', async () => {
    api.rules.mockImplementation(() => Promise.resolve({ stats: { rules: 0, tokens: 0 } }))
    try {
      const { container } = render(<Laws />)
      await waitFor(() => expect(container.textContent).toContain('0 rules · ≈0 tok'))
      const cell = [...container.querySelectorAll('.tier')].find((t) =>
        t.textContent.includes('Your rules'),
      )
      expect(cell.querySelector('.tier-bar span').style.width).toBe('0%')
    } finally {
      api.rules.mockImplementation(() => Promise.resolve(null))
    }
  })
})

// The page reads and rebuilds ONE install, picked beside it ("Install:"), starting on the
// default (App's overview). Another pick reads that install's own overview and catalog, and a
// gate switch then rebuilds THAT install.
describe('Constitution page — its own install picker', () => {
  const CL = { host: 'claude', scope: 'global', path: '/cl' }
  beforeEach(() => {
    localStorage.clear()
    api.catalog.mockResolvedValue({ section: 'laws', items: [...INV, LAW4, ...DOC] })
    api.installs = vi.fn(async () => ({
      installs: [
        {
          id: 'oc',
          host: 'opencode',
          scope: 'global',
          path: '/oc',
          state: 'active',
          default: true,
        },
        { id: 'cl', ...CL, state: 'active' },
      ],
    }))
    api.overview = vi.fn(async () => ({ install: { ...CL, deletionGate: true } }))
  })
  afterEach(() => {
    delete api.installs
    delete api.overview
    localStorage.clear()
  })

  // The gate-asks dot is the Library's colour for that install: its slot in the install list,
  // so the second install gets --cat-2, not the first's --cat-0.
  it('colours the gate-asks dot by the install slot, as the Library does', async () => {
    api.overview = vi.fn(async () => ({ install: { ...CL, ownershipGate: false } }))
    render(
      <Laws
        overview={{ install: { host: 'opencode', scope: 'global', path: '/oc' } }}
        setup={{ gates: { asks: { ownership: 2 }, total: 2, standing_down: [] } }}
        onAction={() => {}}
      />,
    )
    await waitFor(() => screen.getByRole('combobox', { name: 'Install' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Install' }), {
      target: { value: 'cl' },
    })
    await waitFor(() => expect(document.querySelector('.gate-row .off .lr-dot')).toBeTruthy())
    expect(document.querySelector('.gate-row .off .lr-dot').style.getPropertyValue('--cc')).toBe(
      'var(--cat-2)',
    )
  })

  // A pick that is not in the install list has no slot, so no colour: no dot, rather than
  // another install's. The legend still names it and the row keeps "off".
  it('shows no dot for an install with no slot', () => {
    render(
      <GateAsks
        gates={{ asks: { ownership: 2 }, total: 2 }}
        byAddr={{}}
        onJump={() => {}}
        disarmed={() => true}
        install={{ host: 'claude', scope: 'global' }}
        slot={-1}
      />,
    )
    expect(document.querySelector('.lr-dot')).toBeNull()
    expect(document.querySelector('.lib-legend').textContent).toBe('Claude Code · global')
    expect(document.querySelector('.gate-row .off').textContent).toContain('off')
  })

  // A re-pick must never write through the previous install's read: until the new pick's own
  // overview lands, no switch is offered, and the write then names the new install.
  it('offers no write between a re-pick and its own overview', async () => {
    const OC = { host: 'opencode', scope: 'global', path: '/oc' }
    let landCl
    api.overview = vi.fn((p) =>
      p.host === 'opencode'
        ? Promise.resolve({ install: { ...OC, deletionGate: true } })
        : new Promise((r) => {
            landCl = () => r({ install: { ...CL, deletionGate: true } })
          }),
    )
    const onAction = vi.fn()
    const { container } = render(
      <Laws overview={{ install: { ...INSTALL } }} onAction={onAction} />,
    )
    const gate = () => container.querySelector('[aria-label^="Deletion gate:"]')
    await waitFor(() => expect(gate()).toBeTruthy())
    fireEvent.change(screen.getByRole('combobox', { name: 'Install' }), {
      target: { value: 'cl' },
    })
    await waitFor(() => expect(landCl).toBeTypeOf('function'))
    expect(gate()).toBeNull()
    await act(async () => landCl())
    await waitFor(() => expect(gate()).toBeTruthy())
    fireEvent.click(gate())
    await answered()
    expect(onAction.mock.calls).toEqual([['install', { ...CL, deletionGate: false }]])
  })

  it('a picked install reads its own constitution, and its gate switch rebuilds it', async () => {
    const onAction = vi.fn()
    const { container } = render(
      <Laws overview={{ install: { ...INSTALL, deletionGate: true } }} onAction={onAction} />,
    )
    const pick = await screen.findByRole('combobox', { name: 'Install' })
    expect(pick.value).toBe('oc')
    fireEvent.change(pick, { target: { value: 'cl' } })
    await waitFor(() => expect(api.overview).toHaveBeenCalledWith({ host: 'claude', path: '/cl' }))
    await waitFor(() =>
      expect(api.catalog).toHaveBeenLastCalledWith('laws', { host: 'claude', path: '/cl' }),
    )
    await waitFor(() =>
      expect(container.querySelector('[aria-label^="Deletion gate:"]')).toBeTruthy(),
    )
    fireEvent.click(container.querySelector('[aria-label^="Deletion gate:"]'))
    await answered()
    expect(onAction.mock.calls).toEqual([['install', { ...CL, deletionGate: false }]])
  })
})

// ---------------------------------------------------------------------------------------------
// Strict consent, on process 5's open row (CONSENT_SWITCH; `--strict-consent`). The server row is
// `ownBranchPass`, armed by default, so the switch reads ON only for an explicit `false`: every
// commit and push then asks, the own branch included. A click asks, then rebuilds once with the
// opposite pass. With process 5 not deployed nothing asks at all, so there is no switch.

const strictSwitch = (c) => c.querySelector('[aria-label="Strict consent"]')
const consentRow = (c) => c.querySelector('[data-addr="process.5"]')
const consentPage = (install, onAction = () => {}) => (
  <Laws selected="process.5" overview={{ install }} onAction={onAction} />
)
// The fixture's process pack with some fields overridden: process 5 excluded, or the pack off.
const withProcess = (patch) =>
  DOC.map((it) => (it.pack === 'process' ? { ...it, ...patch(it) } : it))

describe('Constitution page — strict consent on process 5', () => {
  beforeEach(() => {
    askConfirm.mockClear()
  })

  it('is off by default: no key, or the pass armed', async () => {
    for (const install of [INSTALL, { ...INSTALL, ownBranchPass: true }]) {
      const { container, unmount } = render(consentPage(install))
      await waitFor(() => expect(strictSwitch(container)).toBeTruthy())
      expect(strictSwitch(container).getAttribute('role')).toBe('switch')
      expect(strictSwitch(container).getAttribute('aria-checked')).toBe('false')
      const line = strictSwitch(container).closest('.law-gate')
      expect([...line.querySelector('.law-name').children].map((e) => e.textContent)).toEqual([
        'Strict consent',
        'Ask before every commit and push, your own branch included.',
      ])
      unmount()
    }
  })

  it('is on when the install reports ownBranchPass: false', async () => {
    const { container } = render(consentPage({ ...INSTALL, ownBranchPass: false }))
    await waitFor(() => expect(strictSwitch(container)).toBeTruthy())
    expect(strictSwitch(container).getAttribute('aria-checked')).toBe('true')
  })

  it('switching it on asks, then rebuilds once with ownBranchPass: false', async () => {
    const onAction = vi.fn()
    const { container } = render(consentPage(INSTALL, onAction))
    await waitFor(() => expect(strictSwitch(container)).toBeTruthy())
    fireEvent.click(strictSwitch(container))
    await answered()
    expect(askConfirm).toHaveBeenCalledTimes(1)
    expect(askConfirm.mock.calls[0][1].title).toBe('Switch strict consent on?')
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction.mock.calls[0]).toEqual(['install', { ...INSTALL, ownBranchPass: false }])
  })

  it('switching it off asks, then rebuilds once with ownBranchPass: true', async () => {
    const onAction = vi.fn()
    const { container } = render(consentPage({ ...INSTALL, ownBranchPass: false }, onAction))
    await waitFor(() => expect(strictSwitch(container)).toBeTruthy())
    fireEvent.click(strictSwitch(container))
    await answered()
    expect(askConfirm.mock.calls[0][1].title).toBe('Switch strict consent off?')
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction.mock.calls[0]).toEqual(['install', { ...INSTALL, ownBranchPass: true }])
  })

  it('a no answer rebuilds nothing', async () => {
    askConfirm.mockResolvedValueOnce(false)
    const onAction = vi.fn()
    const { container } = render(consentPage(INSTALL, onAction))
    await waitFor(() => expect(strictSwitch(container)).toBeTruthy())
    fireEvent.click(strictSwitch(container))
    await answered()
    expect(onAction).not.toHaveBeenCalled()
  })

  // The row is open and its hook note is there in both cases: only the switch is gone.
  it('is hidden when process 5 is excluded, or its pack is off', async () => {
    const cases = [
      withProcess((it) => (it.name === 'process.5' ? { active: false } : {})),
      withProcess(() => ({ active: false, packActive: false })),
    ]
    for (const items of cases) {
      api.catalog.mockResolvedValue({ section: 'laws', items: [...INV, ...items] })
      clearAsyncCache()
      const { container, unmount } = render(consentPage({ ...INSTALL, ownBranchPass: false }))
      await waitFor(() => expect(container.querySelector('.law-expand .law-hook')).toBeTruthy())
      expect(strictSwitch(container)).toBeNull()
      unmount()
    }
  })

  it('is hidden with no install to rebuild', async () => {
    const { container } = render(<Laws selected="process.5" />)
    await waitFor(() => expect(container.querySelector('.law-expand .law-hook')).toBeTruthy())
    expect(strictSwitch(container)).toBeNull()
  })

  // Not a GATE_SWITCH row: strict is the tighter install, so the row never reads "Gate off".
  it('leaves the row reading Hook gate when strict', async () => {
    const { container } = render(consentPage({ ...INSTALL, ownBranchPass: false }))
    await waitFor(() => expect(strictSwitch(container)).toBeTruthy())
    expect(consentRow(container).querySelector('.law-enf').textContent).toBe('Hook gate')
  })
})
