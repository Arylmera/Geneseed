// Pure derivations behind the Overview page: each takes the payloads the page already
// fetched and returns plain rows for a chart or a list. Kept out of the component so a
// table of inputs -> rows can pin them (__tests__/overview.test.js), and so the component
// is only layout.
import { driftTotal, keptCount, relTime } from './format.js'
import { hostInfo, installTag } from './hosts.js'
import { SKILL_CATS, SKILL_CAT_ORDER } from './lawCats.js'
import { gateFallback, gateAddress, parseRuleTitle } from './constitution.js'

// Skills per class, split by lifecycle stage. `experimental` is the one stage the chart
// calls out; every other status (approved, a personal skill with none) counts as settled.
// Classes with no skill are dropped, and the order is the Library's class order.
export function skillsByStage(items) {
  const by = {}
  for (const s of items || []) {
    const k = SKILL_CATS[s.klass] ? s.klass : 'personal'
    const row = by[k] || (by[k] = { key: k, label: SKILL_CATS[k].label, ok: 0, exp: 0 })
    if (s.status === 'experimental') row.exp += 1
    else row.ok += 1
  }
  const rows = SKILL_CAT_ORDER.filter((k) => by[k]).map((k) => ({
    ...by[k],
    n: by[k].ok + by[k].exp,
  }))
  const total = rows.reduce((n, r) => n + r.n, 0)
  const experimental = rows.reduce((n, r) => n + r.exp, 0)
  const max = Math.max(1, ...rows.map((r) => r.n))
  return { rows, total, experimental, max }
}

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`

// What needs the user, from the real endpoints, most urgent first. Each input may be
// missing (a fetch that failed or has not landed), and a missing input produces no row:
// the list only ever claims what it has read. Row: { id, tag, tone, title, detail,
// where, verb, href }; `tone` is 'bad' | 'warn' | '' and colours the tag.
export function needsAttention({ overview, setup, rules, activity, profile, skills, laws }) {
  const out = []
  const doctor = overview?.doctor
  if (doctor && !doctor.ok) {
    out.push({
      id: 'doctor',
      tag: 'Doctor',
      tone: 'bad',
      title: `Doctor found ${plural(doctor.problems.length, 'problem')}`,
      detail: doctor.problems[0] || '',
      where: 'installs/doctor',
      verb: 'Review',
      href: '#/installs/doctor',
    })
  }
  const diff = overview?.diff
  const drift = driftRow('drift', diff, '')
  if (drift) out.push(drift)
  if (profile?.seeded) {
    out.push({
      id: 'profile',
      tag: 'Profile',
      tone: 'warn',
      title: 'Profile is still the seeded template',
      detail: 'every section holds placeholder text',
      where: 'personal/profile',
      verb: 'Fill in',
      href: '#/personal/profile',
    })
  }
  const st = rules?.exists ? rules.stats : null
  if (st && st.rules === 0) {
    out.push({
      id: 'rules',
      tag: 'Rules',
      tone: '',
      title: 'No standing rules yet',
      detail: `≈${st.tokens.toLocaleString('en-US')} tokens, the file's header alone`,
      where: 'personal/rules',
      verb: 'Write a rule',
      href: '#/personal/rules',
    })
  }
  // The rules that asked the user (`asked`, from status' class split); an older payload has only
  // `asks`, every ledger record by rule. The done gate's send-backs asked nobody, so they are no
  // suggestion to review a rule's asks.
  const asks = Object.entries(setup?.gates?.asked || setup?.gates?.asks || {}).sort(
    (a, b) => b[1] - a[1],
  )
  if (asks.length) {
    const [gate, n] = asks[0]
    const addr = gateAddress(gate)
    const hit = (laws?.items || []).find((i) => i.name === addr)
    const name = hit ? parseRuleTitle(hit.title).name : gateFallback(addr)
    out.push({
      id: 'gates',
      tag: 'Gates',
      tone: '',
      title: `${name} asked ${plural(n, 'time')}`,
      detail: `${n} of ${setup.gates.classes ? setup.gates.classes.asked : setup.gates.total} gate asks`,
      where: 'constitution',
      verb: 'Review',
      href: `#/item/law/${encodeURIComponent(addr)}`,
    })
  }
  if (skills) {
    const { rows, experimental } = skillsByStage(skills.items)
    if (experimental) {
      out.push({
        id: 'skills',
        tag: 'Skills',
        tone: '',
        title: `${plural(experimental, 'skill')} still experimental`,
        detail: rows
          .filter((r) => r.exp)
          .sort((a, b) => b.exp - a.exp)
          .map((r) => `${r.label.toLowerCase()} ${r.exp}`)
          .join(', '),
        where: 'library/skills',
        verb: 'Triage',
        href: '#/skills',
      })
    }
  }
  if (setup && setup.facts === 0) {
    out.push({
      id: 'memory',
      tag: 'Memory',
      tone: '',
      title: 'Memory holds no facts',
      detail: 'MEMORY.md is an empty index',
      where: 'personal/memory',
      verb: 'Open',
      href: '#/personal/memory',
    })
  }
  if (activity && activity.enabled === false) {
    out.push({
      id: 'activity',
      tag: 'Activity',
      tone: '',
      title: 'Session tracking is off',
      detail: 'no per-session trace is kept',
      where: 'activity',
      verb: 'Turn on',
      href: '#/activity',
    })
  }
  return out
}

// ---- the Ledger: every installed harness at once (/api/fleet, /api/usage, /api/gates) ----

const driftOf = (i) => driftTotal(i.drift)
const keptOf = (i) => keptCount(i.drift)

// One install's local-edits row for either "Needs you" builder, or null. Edits that alert make a
// problem (the edited figure leaves the kept ones out, and names them); when only kept edits
// remain (spec 2026-11-13 §5), a muted suggestion with the same Review link.
function driftRow(id, diff, prefix) {
  const n = driftTotal(diff)
  const kept = keptCount(diff)
  const base = {
    id,
    tag: 'Local edits',
    where: 'installs/edits',
    verb: 'Review',
    href: '#/installs/edits',
  }
  if (n) {
    return {
      ...base,
      tone: 'warn',
      title: `${prefix}${plural(n, 'local edit')}`,
      detail:
        `${diff.edited - kept} edited, ${diff.added} added, ${diff.missing} missing` +
        (kept ? `, ${kept} kept` : ''),
    }
  }
  if (kept) {
    return {
      ...base,
      tone: '',
      sugg: true,
      title: `${prefix}${plural(kept, 'kept edit')}`,
      detail: 'edited in place, source unchanged — nothing missed',
    }
  }
  return null
}
// Unedited files a rebuild updates: the install is behind, nobody edited them.
const staleOf = (i) => i.drift?.stale ?? 0

// Skills and agents never fired, each counted once: the usage ledger lists a never-fired row
// per install, so one skill unused on two installs is two rows and still one skill.
export function neverFired(usage) {
  const distinct = (kind) =>
    new Set((usage?.never || []).filter((x) => x.kind === kind).map((x) => x.name)).size
  return { skills: distinct('skill'), agents: distinct('agent') }
}

// The verdict line. 'bad' when the doctor failed; 'warn' when an install is behind its source
// or has hand edits; else 'good'. An install whose marker cannot be read ('unknown') does not
// make the line warn on its own: the row says "not checked", and the line claims only what
// was read.
export function fleetVerdict(fleet) {
  const all = fleet?.installs || []
  const act = all.filter((i) => i.state === 'active')
  const disabled = all.length - act.length
  const behind = act.filter((i) => i.verdict === 'behind').length
  const edited = act.reduce((n, i) => n + driftOf(i), 0)
  const stale = act.reduce((n, i) => n + staleOf(i), 0)
  const kept = act.reduce((n, i) => n + keptOf(i), 0)
  const d = fleet?.doctor
  // No verdict yet (a cold daemon's doctor still running) vouches for nothing: neither good nor bad.
  const tone = d && !d.ok ? 'bad' : behind || edited || stale ? 'warn' : d ? 'good' : 'unknown'
  const head = {
    good: 'Installs healthy.',
    unknown: 'Checking the installs.',
    warn: 'Installs need a look.',
    bad: 'Installs have problems.',
  }[tone]
  const facts = [
    plural(act.length, 'active install') + (disabled ? `, ${disabled} disabled` : ''),
    !d
      ? 'doctor still running'
      : d.ok
        ? 'doctor clean'
        : `doctor found ${plural(d.problems.length, 'problem')}`,
    behind ? `${plural(behind, 'install')} behind source` : 'all in sync with source',
    (edited ? plural(edited, 'local edit') : 'no local edits') +
      (kept ? `, ${plural(kept, 'kept edit')}` : ''),
  ]
  // Its own fact, only when there is one, so a fleet with nothing stale reads as before.
  if (stale) facts.push(`${plural(stale, 'file')} behind source`)
  return { tone, head, facts }
}

// What an install injects every session, as chart segments (characters). The console
// shows ≈ chars ÷ 4 tokens; `ceiling` applies to the root file alone, and `skillCeiling` to the
// skill list of a Claude Code install (null on every other host).
export const COST_PARTS = [
  ['carrier', 'Root file'],
  ['skills', 'Skill list'],
  ['agents', 'Agent list'],
  ['context', 'Session files'],
]
export const costTotal = (c) => (c ? c.carrier + c.skills + c.agents + c.context : 0)

// Whether an install's row offers the rebuild: active, and behind its source, hand-edited,
// missing files or holding stale ones. The Ledger counts the same test for its header.
export const needsRebuild = (i) =>
  i.state === 'active' &&
  (i.verdict === 'behind' || driftTotal(i.drift) > 0 || (i.drift?.stale ?? 0) > 0)

export const approxTokens = (chars) => `≈${(chars / 4 / 1000).toFixed(1)}k`

const installLabel = installTag

// At this share of its budget the session-start figure turns amber and Needs you says so.
const SESSION_START_NEAR = 0.85

// The session-start hook output the fleet should see, or null when no global hook install reports
// one: a payload the budget cut, else the largest. Cut outranks size because session files stop
// near 83 % of the budget, so an uncut install can be larger. A cut payload is near at any share.
// A KB here is 1 000 of the budget's characters.
export function sessionStartFigure(installs) {
  const weight = ({ chars, budget, cut }) => chars + (cut ? budget : 0)
  const rows = (installs || []).filter((i) => i.session_start)
  const top = rows.reduce(
    (a, b) => (!a || weight(b.session_start) > weight(a.session_start) ? b : a),
    null,
  )
  if (!top) return null
  const { chars, budget, cut } = top.session_start
  return {
    install: top,
    size: `${(chars / 1000).toFixed(1)} / ${budget / 1000} KB`,
    cut,
    near: cut || chars / budget >= SESSION_START_NEAR,
  }
}

// The rebuild target the `rebuild` action takes ({host, path}, the path exactly as the fleet
// gave it), plus the row id and a label the Ledger names in its confirm and its progress bar.
export const rebuildTarget = (i) => ({
  id: i.id,
  host: i.host,
  path: i.path,
  label: installLabel(i),
})

// The store-watch report (/api/overview `store_report`, js/hosts/store-watch.mjs): rule or memory
// files a session changed with no approved write, in the words `geneseed status` uses. A problem,
// not a suggestion: it may be an agent writing where it was not let. It links to Rules when the
// server says a rule file changed (`rules`), else to Memory, and its tip names every file. No
// report, no row.
function storeReportRow(report) {
  const files = Array.isArray(report?.files) ? report.files : []
  if (!files.length) return null
  const rules = report.rules === true
  return {
    id: 'store-report',
    tag: 'Changes',
    tone: 'warn',
    title: `${plural(files.length, 'rule or memory file')} changed outside a session's approved writes`,
    detail: `last on ${String(report.at).slice(0, 10)}`,
    tip: files.join('\n'),
    where: rules ? 'personal/rules' : 'personal/memory',
    verb: 'Review',
    href: rules ? '#/personal/rules' : '#/personal/memory',
  }
}

// Needs attention for the Ledger: PROBLEMS first (doctor, behind, hand edits), each naming its
// install, then the older per-install nudges as SUGGESTIONS (`sugg: true`, muted). Usage's
// never-fired row is held back until 30 days are counted, so a fresh install is not told every
// skill is unused. Rows carry `act` (a console action) or `href`, never both; an `act: 'rebuild'`
// row also names its `installs`. `defaultLabel` names the install the unnamed reads come from
// (profile, rules): with it, those suggestions say whose they are, unless the file is the shared
// one, which is no install's. A fleet's memory nudge reads each row's `facts`: one for the shared
// store however many installs read it, one per project install with its own.
export function ledgerNeeds({ fleet, usage, defaultLabel = null, ...rest }) {
  const out = []
  const d = fleet?.doctor
  if (d && !d.ok) {
    out.push({
      id: 'doctor',
      tag: 'Doctor',
      tone: 'bad',
      title: `Doctor found ${plural(d.problems.length, 'problem')}`,
      detail: d.problems[0] || '',
      where: 'installs/doctor',
      verb: 'Review',
      href: '#/installs/doctor',
    })
  }
  for (const i of (fleet?.installs || []).filter((x) => x.state === 'active')) {
    if (i.verdict === 'behind') {
      const built = i.built_epoch ? `built ${relTime(i.built_epoch)} ago` : 'never built'
      const stale = staleOf(i)
      out.push({
        id: `behind:${i.id}`,
        tag: 'Behind',
        tone: 'warn',
        title: `${installLabel(i)} is behind its source`,
        detail: stale ? `${built} · ${plural(stale, 'file')} behind` : built,
        where: hostInfo(i.host).label,
        verb: 'Rebuild',
        act: 'rebuild',
        installs: [rebuildTarget(i)],
      })
    }
    const drift = driftRow(`drift:${i.id}`, i.drift, `${installLabel(i)}: `)
    if (drift) out.push(drift)
  }
  const store = storeReportRow(rest.overview?.store_report)
  if (store) out.push(store)
  if (usage && usage.days_counted >= 30 && usage.never?.length) {
    const { skills, agents } = neverFired(usage)
    out.push({
      id: 'usage',
      tag: 'Usage',
      tone: '',
      sugg: true,
      title: `${plural(skills, 'skill')} never fired in 30 days`,
      detail: `${plural(agents, 'agent')} too`,
      where: 'library/skills',
      verb: 'Triage',
      href: '#/skills',
    })
  }
  // One row however many installs are near: the largest speaks for them. Its files are the
  // machine's shared ones when `shared` says so, which are no install's to be named after.
  const start = sessionStartFigure(fleet?.installs)
  if (start?.near) {
    const state = start.cut
      ? 'were cut to fit the session-start budget'
      : 'are near the session-start budget'
    out.push({
      id: 'session-start',
      tag: 'Session',
      tone: 'warn',
      sugg: true,
      title: start.install.shared
        ? `Session files ${state}`
        : `${installLabel(start.install)}: session files ${state}`,
      detail: `${start.size} · without project context`,
      where: 'personal',
      verb: 'Trim',
      href: '#/personal',
    })
  }
  const rows = (fleet?.installs || []).filter((x) => x.state === 'active')
  if (rows.some((x) => x.shared && x.facts === 0)) {
    out.push({
      id: 'memory:shared',
      tag: 'Memory',
      tone: '',
      sugg: true,
      title: 'Memory holds no facts',
      detail: 'no durable lesson recorded yet',
      where: 'personal/memory',
      verb: 'Open',
      href: '#/personal/memory',
    })
  }
  for (const i of rows.filter((x) => !x.shared && x.facts === 0)) {
    out.push({
      id: `memory:${i.id}`,
      tag: 'Memory',
      tone: '',
      sugg: true,
      title: `${installLabel(i)}: memory holds no facts`,
      detail: 'no durable lesson recorded yet',
      where: 'personal/memory',
      verb: 'Open',
      href: '#/personal/memory',
    })
  }
  // The single-install nudges, minus what the fleet rows above now say per install (doctor,
  // drift, and memory once the fleet carries `facts`).
  const older = needsAttention({
    ...rest,
    overview: rest.overview && { ...rest.overview, doctor: null, diff: null },
    setup:
      rows.some((x) => x.facts != null) && rest.setup ? { ...rest.setup, facts: null } : rest.setup,
  })
  const OWN = new Set(['profile', 'rules'])
  for (const r of older) {
    const named =
      defaultLabel && OWN.has(r.id) && !rest[r.id]?.shared
        ? { title: `${defaultLabel}: ${r.title}` }
        : {}
    out.push({ ...r, ...named, sugg: true })
  }
  return out
}

// The gate ledger's classes as one line: "asked you 3 · sent the agent back 670 · blocked 0".
// `classes` is /api/gates' list (js/web/gates-api.mjs); `unknown` shows only when it has events.
// Most ledger records ask the user nothing (the done gate sends the agent back), so the console
// never sums them as "asks" once the server sends the split.
export const classSplit = (classes) =>
  (classes || [])
    .filter((c) => c.class !== 'unknown' || c.n)
    .map((c) => `${c.label} ${c.n}`)
    .join(' · ')

// One rule's records by class, the non-zero ones only, in the server's class order.
export const rowSplit = (row, classes) =>
  (classes || [])
    .filter((c) => row?.by_class?.[c.class])
    .map((c) => `${c.label} ${row.by_class[c.class]}`)
    .join(' · ')

// The same split from status' `gates` payload, which keys counts by class (`classes`, or one
// rule's `by_class[rule]`) and sends the words once (`class_labels`, from the server's
// GATE_CLASSES). `all` keeps the zero classes (but an empty `unknown`), as a total line does; a
// rule's line names only the classes it has. Empty without labels: an older daemon's payload.
export const countSplit = (counts, labels, all = false) =>
  Object.entries(labels || {})
    .filter(([k]) => (all ? k !== 'unknown' || counts?.[k] : counts?.[k]))
    .map(([k, label]) => `${label} ${counts?.[k] || 0}`)
    .join(' · ')

// Gate rows for the sparklines, named by the rule's principle when the catalog has it.
export function gateRows(gates, laws) {
  return (gates?.rules || []).map((r) => {
    const addr = gateAddress(r.rule)
    const hit = (laws?.items || []).find((i) => i.name === addr)
    return {
      ...r,
      name: hit
        ? parseRuleTitle(hit.title).name
        : r.rule === 'wiki'
          ? 'Wiki guard'
          : gateFallback(addr),
    }
  })
}
