import { useEffect, useRef } from 'react'
import { useConfirm } from './useConfirm.jsx'
import { UNSEEN, sortedKey, useStaging } from './useStaging.jsx'
import { installTag } from '../lib/hosts.js'

// The kits payload's rows, on the Kits page and a kit's own page: toggling a kit only
// STAGES a set per install; apply() confirms, then rebuilds that install with exactly that
// set (replace, not replay) through the 'install' job, so the result streams in the console
// and the next fetch (dataRev) shows the row as it now is, kept-edited files included.
// `data` is the /api/kits payload (null while loading).
//
// The staged sets live in the App-level store (hooks/useStaging.jsx), keyed by `row.id`
// (host:scope:root): they survive a page change, and a refetch drops one only when that
// install's own kits changed under it — a refetch alone is no new truth, since every job's
// finish bumps dataRev.
//
// applyAll() is the Kits page's one click for every staged install: ONE confirm, then a queue
// (held in the store, so it survives a page change) that this hook drives. The server runs one
// job at a time and answers a second with 409, so the next rebuild goes only once the one
// before it ended done AND a refetch landed (a new `data` payload). A failed or refused rebuild
// stops the queue; the installs after it keep their staging. The driver runs wherever this hook
// is mounted (the Kits page, a kit's page): away from both, the queue waits after the running
// job and goes on when one is opened again.
export const kitsOf = (row) => row.kits || []
export const kitsLocked = (row) => !row.editable || row.state === 'unreadable'

// `data` only feeds the prune below: each row carries its own kits.
export function useKitStaging(data, onAction) {
  const confirm = useConfirm()
  const store = useStaging()
  // The staged entry, only while it was staged against the kits the row has now.
  const live = (row) => {
    const e = store.get('kits', row.id)
    return e && e.base === sortedKey(kitsOf(row)) ? e : null
  }
  const { prune } = store
  useEffect(() => {
    if (!data?.installs) return
    const now = new Map(data.installs.map((r) => [r.id, sortedKey(kitsOf(r))]))
    prune('kits', (id, e) => now.has(id) && now.get(id) !== e.base)
  }, [data, prune])
  const setOf = (row) => live(row)?.value ?? new Set(kitsOf(row))
  const toggle = (row, name) => {
    const next = new Set(setOf(row))
    if (!next.delete(name)) next.add(name)
    store.put('kits', row.id, next, sortedKey(kitsOf(row)))
  }
  // What applying would change against the install as it is.
  const change = (row) => {
    const set = setOf(row)
    const was = new Set(kitsOf(row))
    return { on: [...set].filter((k) => !was.has(k)), off: [...was].filter((k) => !set.has(k)) }
  }
  // Applied but not yet refetched counts as running: Apply would send the same rebuild twice.
  const running = (row) => store.running('kits', row.id) || !!live(row)?.applied
  const failed = (row) => !!live(row)?.failed
  const { queue } = store
  // Waiting its turn in the queue: its set is already confirmed, so its switches hold still.
  const queued = (row) => !!queue && queue.items.some((i) => i.key === row.id) && !running(row)
  const dirty = (row) => {
    const { on, off } = change(row)
    return on.length + off.length > 0
  }
  // Back to the kits the install has. Not while its rebuild runs or waits in the queue: the job
  // already has the set.
  const discard = (row) => {
    if (!running(row) && !queued(row)) store.drop('kits', row.id)
  }
  const MSG_TAIL = 'Members of kits turned off are removed; files you edited are kept.'
  const kitList = (row) => [...setOf(row)].join(', ') || 'none'
  const apply = async (row) => {
    const kits = [...setOf(row)]
    const msg = `Rebuild ${installTag(row)} with kits: ${kitList(row)}? ${MSG_TAIL}`
    if (!(await confirm(msg, { confirmLabel: 'Rebuild' }))) return
    // runAction resolves to the job id, or undefined when the server refused it.
    const job = await onAction('install', { host: row.host, path: row.path, kits })
    if (job) store.startApply('kits', row.id)
  }
  // Every staged install the bar can rebuild, in the order given.
  const applicable = (rows) => rows.filter((r) => !kitsLocked(r) && dirty(r))
  const applyAll = async (rows) => {
    const list = applicable(rows)
    if (!list.length) return
    const msg =
      list.length === 1
        ? `Rebuild ${installTag(list[0])} with kits: ${kitList(list[0])}? ${MSG_TAIL}`
        : `Rebuild ${list.length} installs, one after another? ` +
          list.map((r) => `${installTag(r)} with kits: ${kitList(r)}`).join('; ') +
          `. ${MSG_TAIL} A failed rebuild stops the rest, which stay staged.`
    if (!(await confirm(msg, { confirmLabel: 'Rebuild' }))) return
    store.enqueue(list.map((r) => ({ key: r.id, host: r.host, path: r.path, kits: [...setOf(r)] })))
  }

  // The queue's driver. `sentFor` holds the queue state a head was sent for, so a re-render
  // before the store's 'sent' lands (or a doubled effect) cannot send it twice.
  const sentFor = useRef(null)
  const { busy, queueSent, queueSeen, queueSkip, queueStop, startApply, fail } = store
  useEffect(() => {
    if (!queue || queue.phase === 'sent' || busy) return
    if (queue.phase === 'settled') {
      // First look since the head before ended: remember the payload in hand (null while a
      // fresh mount loads), then wait for another one — the refetch that rebuild triggered.
      if (queue.seen === UNSEEN) {
        queueSeen(data)
        return
      }
      if (!data || data === queue.seen) return
    }
    if (!data?.installs || sentFor.current === queue) return
    const head = queue.items[0]
    const row = data.installs.find((r) => r.id === head.key)
    const e = row && store.get('kits', head.key)
    // Discarded, or the install moved under it: nothing confirmed is left to send.
    if (!e || e.base !== sortedKey(kitsOf(row)) || kitsLocked(row)) {
      queueSkip()
      return
    }
    sentFor.current = queue
    queueSent()
    Promise.resolve(
      onAction('install', { host: head.host, path: head.path, kits: head.kits }),
    ).then((job) => {
      if (job) return startApply('kits', head.key)
      fail('kits', head.key)
      queueStop()
    })
  })

  const queueing = !!queue
  // Any job in flight, or a queue between two jobs: Apply waits (the server runs one at a
  // time), the switches stay live.
  return {
    setOf,
    toggle,
    change,
    apply,
    applyAll,
    applicable,
    running,
    queued,
    failed,
    discard,
    queue,
    busy: store.busy || queueing,
    jobBusy: store.busy,
  }
}
