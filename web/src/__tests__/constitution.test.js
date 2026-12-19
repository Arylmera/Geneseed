import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import * as C from '../lib/constitution.js'
const { GATE_SWITCH, HOOK_GATED, enforcedBy, gateAddress, parseRuleTitle } = C
// The server's own tables, imported rather than regex-read out of their source. Their import
// closure is relative and `node:` modules only (no bare specifier, so web's own `npm ci` is
// enough) and loads cleanly under vitest's jsdom environment.
import { HOOK_PINNED } from '../../../js/inspect/checks-constitution.mjs'
import { GATE_SWITCHES, ruleCanon } from '../../../js/build/source.mjs'

// A catalog title -> { latin, name, retired }. The prefix (`Rule IV — `, `Doctrine craft 1 — `)
// is the address, which the table prints in its own column; the Latin half is the voice's,
// and a voice without one leaves `latin` empty rather than repeating the name.
const TITLES = [
  [
    'Rule IV — Deletio Deliberata · Deletion Is Deliberate',
    { latin: 'Deletio Deliberata', name: 'Deletion Is Deliberate', retired: false },
  ],
  [
    'Rule XI — Absentia Non Probat · Absence Is a Claim (retired)',
    { latin: 'Absentia Non Probat', name: 'Absence Is a Claim', retired: true },
  ],
  [
    'Doctrine craft 1 — Machina Pro Labore · Automate Repetition',
    { latin: 'Machina Pro Labore', name: 'Automate Repetition', retired: false },
  ],
  // The neutral voice has no Latin: the whole remainder is the name.
  ['Rule I — Sealed Secrets', { latin: '', name: 'Sealed Secrets', retired: false }],
  // An ethos section's title has no prefix at all.
  ['Telos', { latin: '', name: 'Telos', retired: false }],
  // A hyphen stands in for the dash on an older payload.
  ['Rule II - One Intent, One Act', { latin: '', name: 'One Intent, One Act', retired: false }],
]

describe('parseRuleTitle', () => {
  it.each(TITLES)('%s', (title, expected) => expect(parseRuleTitle(title)).toEqual(expected))
})

// The gate ledger keys by gate id; the catalog by address.
describe('gateAddress', () => {
  it.each([
    ['law-1', 'I'],
    ['law-4', 'IV'],
    ['law-9', 'IX'],
    ['law-11', 'XI'],
    ['process-5', 'process.5'],
    ['rigor-2', 'rigor.2'],
    // The one gate with no rule: its ledger key IS the address of its console-only row.
    ['ownership', 'ownership'],
    ['odd', 'odd'],
  ])('%s -> %s', (key, addr) => expect(gateAddress(key)).toBe(addr))
})

describe('HOOK_GATED', () => {
  // Law III joined in #293: the Stop-hook done gate blocks and records `law-3`.
  it('names the seven rules a hook enforces, and nothing else reads as a gate', () => {
    expect([...HOOK_GATED].sort()).toEqual([
      'I',
      'III',
      'IV',
      'ops.2',
      'process.1',
      'process.5',
      'rigor.5',
    ])
    expect(enforcedBy('III')).toBe('Hook gate')
    expect(enforcedBy('II')).toBe('Instruction')
  })

  // The ownership gate is a hook with no rule, so it is outside the set and still reads as one.
  it('reads the ownership gate by its switch, not by the set', () => {
    expect(enforcedBy('ownership')).toBe('Hook gate')
    expect(enforcedBy('ownership', { ownershipGate: false })).toBe('Gate off')
    // Rule VIII has a hook only by its switch; rigor 5's switch overrides its place in the set.
    expect(enforcedBy('VIII')).toBe('Hook gate')
    expect(enforcedBy('VIII', { testNote: false })).toBe('Gate off')
    expect(enforcedBy('rigor.5', { externalGate: false })).toBe('Gate off')
  })

  // The set is transcribed from the doctor's HOOK_PINNED, the one list of every hook-gated
  // rule — the tool-boundary `ask()` gates in js/hosts/hooks-gate.mjs and the done gate in
  // js/hosts/hooks-done.mjs alike. Its labels (`process 5`) become addresses (`process.5`): a
  // rule pinned or unpinned there fails here until the Constitution's "Enforced by" column agrees.
  it('matches the doctor HOOK_PINNED in js/inspect/checks-constitution.mjs', () => {
    const labels = Object.values(HOOK_PINNED).map((l) => l.replace(' ', '.'))
    expect(labels.length).toBeGreaterThan(0)
    expect(new Set(labels)).toEqual(HOOK_GATED)
  })

  // GATE_SWITCH is transcribed from the server's GATE_SWITCHES (js/build/source.mjs), the one
  // table of switchable gates: a gate added or renamed there fails here until the
  // Constitution's toggles agree. One row is named out, each with its reason, and only here:
  // `ownBranchPass` is armed by default and `false` is the STRICTER install (strict consent), so
  // in GATE_SWITCH it would read "Gate off" and couple to process 5's text. It is CONSENT_SWITCH.
  const SEPARATE = { ownBranchPass: C.CONSENT_SWITCH }
  it('matches GATE_SWITCHES in js/build/source.mjs', () => {
    // Every row, the law-less one included: a law's gate sits on its law, the gate with no law
    // on its own row, addressed by its ledger key.
    expect(GATE_SWITCHES.length).toBeGreaterThan(0)
    // An exception must name a real row, so a removed or renamed one cannot hide here.
    for (const key of Object.keys(SEPARATE)) {
      expect(GATE_SWITCHES.map((g) => g.key)).toContain(key)
    }
    expect(
      Object.values(GATE_SWITCH)
        .map((g) => g.key)
        .sort(),
    ).toEqual(
      GATE_SWITCHES.map((g) => g.key)
        .filter((k) => !(k in SEPARATE))
        .sort(),
    )
    // The separate switch is process 5's, under the server's own key and flag.
    expect(C.CONSENT_SWITCH.key).toBe('ownBranchPass')
    expect(C.CONSENT_SWITCH.addr).toBe('process.5')
    expect(GATE_SWITCHES.find((g) => g.key === 'ownBranchPass').flag).toBe('--strict-consent')
    expect(HOOK_GATED.has(C.CONSENT_SWITCH.addr)).toBe(true)
    expect(Object.keys(GATE_SWITCH)).not.toContain(C.CONSENT_SWITCH.addr)
    for (const g of GATE_SWITCHES.filter((row) => row.law)) {
      expect(GATE_SWITCH[g.law].key).toBe(g.key)
    }
    expect(GATE_SWITCH[gateAddress('ownership')].key).toBe('ownershipGate')
    // The three `law: null` rows that sit on a rule's row: the advisory note, rigor 5's hook and process 3's.
    // VIII is no HOOK_PINNED address, so this is what a renumber of Cure the Cause reddens.
    expect(GATE_SWITCH[ruleCanon().byId.get('cure-the-cause').label].key).toBe('testNote')
    expect(GATE_SWITCH[gateAddress('rigor-5')].key).toBe('externalGate')
    // Context Economy's hook sits on its doctrine row; read off the canon, so a renumber reddens it.
    expect(GATE_SWITCH[ruleCanon().byId.get('context-economy').label.replace(' ', '.')].key).toBe(
      'contextGate',
    )
    // A switch on a law no hook gates would toggle nothing.
    for (const g of GATE_SWITCHES.filter((row) => row.law)) {
      expect(HOOK_GATED.has(g.law)).toBe(true)
    }
    // A switch with no confirm copy would throw on the click.
    expect(Object.keys(C.GATE_COPY)).toEqual(Object.keys(GATE_SWITCH))
  })

  // The hooked doctrine rules with no switch all have their hook go with their text (owner
  // decision 2026-11-08): process 1, process 5 and ops 2. So no hook keeps asking with its text
  // excluded; a hooked rule added with neither a switch nor that wiring would land in ALWAYS_ASKS.
  it('WITH_TEXT is every switchless hooked rule, and ALWAYS_ASKS is empty', () => {
    expect([...C.WITH_TEXT].sort()).toEqual(['ops.2', 'process.1', 'process.5'])
    expect([...C.ALWAYS_ASKS]).toEqual([])
  })

  // Every rule a hook gates, and every switchable gate, explains what its hook does, and no row
  // without a hook does. The set is read from the server's own tables (HOOK_PINNED, GATE_SWITCHES),
  // not from GATE_HOOK, so a hook added there fails here until its row has the four lines.
  it('GATE_HOOK covers exactly the hooked rows, each with four non-empty lines', () => {
    const pinned = Object.values(HOOK_PINNED).map((l) => l.replace(' ', '.'))
    const switched = GATE_SWITCHES.map((g) =>
      g.law
        ? g.law
        : g.key === C.CONSENT_SWITCH.key
          ? C.CONSENT_SWITCH.addr
          : Object.keys(GATE_SWITCH).find((a) => GATE_SWITCH[a].key === g.key),
    )
    const hooked = [...new Set([...pinned, ...switched])].sort()
    expect(hooked).toContain('VIII')
    expect(hooked).toContain('ownership')
    expect(Object.keys(C.GATE_HOOK).sort()).toEqual(hooked)
    for (const h of Object.values(C.GATE_HOOK)) {
      expect(Object.keys(h).sort()).toEqual(['blind', 'hosts', 'off', 'on'])
      for (const line of Object.values(h)) expect(line.trim().length).toBeGreaterThan(0)
    }
  })
})

// The Constitution's tier strip ranks the tiers. The rank is not the page's to choose: it is the
// Precedence table in src/AGENT.md.tmpl, which every install's AGENT.md carries. The page once
// numbered Ethos first and your own rules last, the reverse of the table, and no test noticed.
// So PRECEDENCE is checked against the REAL template, row by row, order and rule line included.
describe('PRECEDENCE', () => {
  // `process.cwd()` is web/ (agentGlyph.test.jsx does the same): under jsdom, import.meta.url
  // is not a file: URL, so `new URL(..., import.meta.url)` cannot be read.
  const tmpl = readFileSync(resolve(process.cwd(), '../src/AGENT.md.tmpl'), 'utf8')

  // `key` is the page's own name for a tier, so the template cannot carry it: the gate compares
  // what the table does say, the source of each rank and its rule against the rank above.
  const authored = () => C.PRECEDENCE.map(({ source, against }) => ({ source, against }))

  it('matches rows 1-4 of the Precedence table in src/AGENT.md.tmpl', () => {
    expect(C.parsePrecedence(tmpl).slice(0, 4)).toEqual(authored())
  })

  it('matches rows 5-6 with PRECEDENCE_INFORM', () => {
    const tail = C.PRECEDENCE_INFORM.map(({ source, against }) => ({ source, against }))
    expect(C.parsePrecedence(tmpl).slice(4)).toEqual(tail)
  })

  // The lead sentence under `**Precedence.**` is prose, and prose gets hard-wrapped: a lead
  // wrapped over three lines must yield the same rows as the template's one-line lead.
  it('reads the same rows when the lead is wrapped over several lines', () => {
    const wrapped = tmpl.replace(
      /^(\*\*Precedence\.\*\* [^\n]*?procedure,) ([^\n]*?rank:) /m,
      '$1\n$2\n',
    )
    expect(wrapped).not.toBe(tmpl)
    expect(wrapped.split('**Precedence.**')[1].split('\n\n')[0].split('\n').length).toBe(3)
    expect(C.parsePrecedence(wrapped)).toEqual(C.parsePrecedence(tmpl))
    expect(C.parsePrecedence(wrapped)).toHaveLength(6)
  })

  // A heading before any `|` line means the table is gone: no rows, not the next section's table.
  it('reads no rows when a heading comes before the table', () => {
    expect(C.parsePrecedence('**Precedence.** Lead.\n\n## Next\n\n| 1 | x | y |\n')).toEqual([])
  })

  // The gate must fail both ways: a table whose rows are swapped no longer equals the constant.
  it('no longer matches a table with two rows swapped', () => {
    const swapped = tmpl.replace(
      /(\| 1 \|[^\n]*\n)(\| 2 \|[^\n]*\n)/,
      (m, one, two) => two.replace('| 2 |', '| 1 |') + one.replace('| 1 |', '| 2 |'),
    )
    expect(swapped).not.toBe(tmpl)
    expect(C.parsePrecedence(swapped).slice(0, 4)).not.toEqual(authored())
  })
})
