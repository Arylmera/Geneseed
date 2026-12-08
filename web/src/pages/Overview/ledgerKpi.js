// The Ledger's KPI row, as pure sums over the payloads the page already fetched (/api/fleet,
// /api/usage, /api/gates). Kept out of the component so __tests__/ledgerLayout.test.jsx can
// pin each figure against hand-worked fixtures. Every helper returns null (or zero) when it
// has nothing to measure, and the card says so in words.
import { installTag } from '../../lib/hosts.js'
import { classSplit, COST_PARTS, costTotal, gateRows } from '../../lib/overview.js'

// Active installs with a measured cost: the only rows either cost figure may claim.
const measured = (installs) => (installs || []).filter((i) => i.state === 'active' && i.cost)

// The root file the card shows: the one closest to (or furthest past) its ceiling, across the
// fleet — the console views no single install. Installs with no ceiling have no share, so they
// are left out rather than ranked at zero.
export function rootFileFigure(installs) {
  const rows = measured(installs).filter(
    (i) => i.cost.ceiling > 0 && Number.isFinite(i.cost.carrier),
  )
  const share = (i) => i.cost.carrier / i.cost.ceiling
  const pick = rows.reduce((w, i) => (!w || share(i) > share(w) ? i : w), null)
  if (!pick) return null
  const { carrier, ceiling } = pick.cost
  return {
    label: installTag(pick),
    carrier,
    ceiling,
    pct: Math.round(share(pick) * 100),
  }
}

// The always-on spread across the fleet, in characters, and the most expensive install
// (`top`), whose parts the card draws.
export function alwaysOnRange(installs) {
  const act = measured(installs)
  if (!act.length) return null
  const top = act.reduce((a, b) => (costTotal(b.cost) > costTotal(a.cost) ? b : a))
  const totals = act.map((i) => costTotal(i.cost))
  return { min: Math.min(...totals), max: Math.max(...totals), top }
}

export const usageTotal = (usage) => (usage?.per_day || []).reduce((a, b) => a + b, 0)

// Every gate event in the window, the rule with the most (named by its principle when the
// catalog has it), and the events per day summed across rules for the sparkline. `split` is the
// server's class line (asked you · sent the agent back · …), present only when it sends classes.
export function gateSummary(gates, laws) {
  const rows = gateRows(gates, laws)
  const total = rows.reduce((n, r) => n + r.n, 0)
  const lead = rows.reduce((a, b) => (!a || b.n > a.n ? b : a), null)
  // Aligned from index 0: the API sends every rule the same 30 days (js/web/gates-api.mjs).
  const perDay = []
  for (const r of rows)
    (r.per_day || []).forEach((v, d) => {
      perDay[d] = (perDay[d] || 0) + v
    })
  const split = gates?.classes ? classSplit(gates.classes) : null
  return {
    total,
    top: lead ? { name: lead.name, n: lead.n } : null,
    perDay,
    ...(split ? { split } : {}),
  }
}

// Characters as the ≈ tokens the console shows (÷ 4), for the bars and rings that print counts.
export const tok = (chars) => Math.round(chars / 4)
const PART_TONE = { carrier: 'accent', skills: 'skill', agents: 'agent', context: 'context' }
export const costParts = (c) =>
  COST_PARTS.map(([k, l]) => ({ key: k, label: l, n: tok(c[k]), tone: PART_TONE[k] }))
export const labelOf = installTag
