import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { api } from '../api/index.js'

// What the switches have STAGED but not applied — kit sets per install, doctrine rules per
// install, excluded skills per install (the Library chips) — held ONCE for the whole console.
// App mounts the provider around the shell, so a staged change survives a page change, a
// remount and any refetch that does not touch it.
//
// ⚠ RECONCILE ON READ, NEVER RESET ON CHANGE. Each entry keeps the `base` it was staged
// against (the install's own value, as a sorted key). A reader honours the entry only while
// the install still has that base; otherwise it reads the install as it is. Nothing is reset
// on a mismatch: a loading render (no items yet) would otherwise wipe a selection it merely
// could not see yet. Once the page HAS data, an effect prunes the stale entries: an applied
// one would otherwise come back as live staging the day the install returns to its old base
// (the CLI undoing the change), and any stale one would keep beforeunload asking.
//
// `applying` is the one entry whose rebuild is in flight (the server runs one job at a time).
// `busy` is any job this console started still in flight (a doctor, another install's rebuild):
// every Apply waits for it, since the server would refuse a second job with a 409. A job started
// elsewhere (the CLI, another tab) is not seen; its 409 still comes back as a toast.
// The next `finish` event settles it: done marks it applied (KEPT, so the old set does not
// flash back before the refetch lands), anything else marks it failed and keeps the value.
//
// `queue` is the Kits page's "apply every staged install" run, held here so it survives a page
// change: { items, total, phase }. `items` are the rebuilds still to send, head first, each with
// the payload the user confirmed (key, host, path, kits) and the `base` (the install's kits) it
// was confirmed against. `phase` is 'start' (send the head), 'sent' (the head's job is out; its
// `finish` settles it) or 'settled' (the head before it ended done). The settle below shifts a
// done head off and stops the whole queue on any other end, so a failure leaves the installs
// after it staged, untouched.
//
// The store DRIVES the queue too, with the job runner App hands the provider (`onAction`), so it
// keeps going whatever page is shown. After a settle it refetches the kits itself (no page may
// be mounted to do it), and sends the head only if that install still has the kits the head was
// confirmed against: one that moved (the CLI, another tab) is skipped, never rebuilt from a stale
// set. A refused job, or a refetch that fails, stops the queue.
const StagingContext = createContext(null)

// The kits payload's row helpers, here because the queue's driver needs them too.
export const kitsOf = (row) => row.kits || []
export const kitsLocked = (row) => !row.editable || row.state === 'unreadable'
export const sortedKey = (v) => [...v].sort().join(',')
const dirtyIn = (m) => [...m.values()].some((e) => !e.applied && sortedKey(e.value) !== e.base)

function useStore(activeId, finish, onAction) {
  const [maps, setMaps] = useState(() => ({ kits: new Map(), rules: new Map(), skills: new Map() }))
  const [applying, setApplying] = useState(null) // { kind, key } | null
  const [queue, setQueue] = useState(null) // see the header; null when no queue runs
  // Settled during render on the EVENT's identity (React's "adjust state on prop change").
  const [seen, setSeen] = useState(finish)
  if (seen !== finish) {
    setSeen(finish)
    if (applying && finish) {
      const flag = finish.status === 'done' ? { applied: true } : { failed: true }
      setMaps((ms) => {
        const e = ms[applying.kind].get(applying.key)
        if (!e) return ms
        return {
          ...ms,
          [applying.kind]: new Map(ms[applying.kind]).set(applying.key, { ...e, ...flag }),
        }
      })
      setApplying(null)
      const head = queue?.phase === 'sent' ? queue.items[0] : null
      if (head && applying.kind === 'kits' && applying.key === head.key) {
        const rest = queue.items.slice(1)
        setQueue(
          finish.status === 'done' && rest.length
            ? { ...queue, items: rest, phase: 'settled' }
            : null,
        )
      }
    }
  }

  const anyDirty = dirtyIn(maps.kits) || dirtyIn(maps.rules) || dirtyIn(maps.skills)
  useEffect(() => {
    if (!anyDirty) return undefined
    const onLeave = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [anyDirty])

  const get = (kind, key) => maps[kind].get(key)
  // A value back at its base is no staging at all: the entry goes, so beforeunload stays honest.
  const put = (kind, key, value, base) =>
    setMaps((ms) => {
      const m = new Map(ms[kind])
      if (sortedKey(value) === base) m.delete(key)
      else m.set(key, { value, base })
      return { ...ms, [kind]: m }
    })
  const drop = (kind, key) =>
    setMaps((ms) => {
      const m = new Map(ms[kind])
      m.delete(key)
      return { ...ms, [kind]: m }
    })
  // Drops the entries a reader has seen go stale (their install moved off `base`). Stable, so a
  // page's effect can depend on its data alone; returns the SAME maps when nothing goes.
  const prune = useCallback(
    (kind, isStale) =>
      setMaps((ms) => {
        const gone = [...ms[kind]].filter(([k, e]) => isStale(k, e)).map(([k]) => k)
        if (!gone.length) return ms
        const m = new Map(ms[kind])
        gone.forEach((k) => m.delete(k))
        return { ...ms, [kind]: m }
      }),
    [],
  )
  // `sent` marks the value as handed to a job, so a page that applies on its own (the doctrine
  // switches) does not send it twice while the job's `finish` is still on its way. A later `put`
  // writes a fresh entry without it.
  const startApply = (kind, key) => {
    setApplying({ kind, key })
    setMaps((ms) => {
      const e = ms[kind].get(key)
      if (!e) return ms
      return {
        ...ms,
        [kind]: new Map(ms[kind]).set(key, { value: e.value, base: e.base, sent: true }),
      }
    })
  }
  // The server refused the job outright (no id came back): the value stays, marked failed, so an
  // automatic apply does not retry it in a loop. A new `put` or `startApply` clears the mark.
  const fail = (kind, key) =>
    setMaps((ms) => {
      const e = ms[kind].get(key)
      if (!e) return ms
      return {
        ...ms,
        [kind]: new Map(ms[kind]).set(key, { value: e.value, base: e.base, failed: true }),
      }
    })
  const running = (kind, key) => !!activeId && applying?.kind === kind && applying?.key === key
  // The queue's writers. Each is a no-op once the queue is gone (stopped, or a new one replaced
  // it), so a late answer from a job runner cannot revive it.
  const enqueue = (items) =>
    setQueue(items.length ? { items, total: items.length, phase: 'start' } : null)
  const queueStop = () => setQueue(null)

  // The driver. `sentFor` holds the queue state a head was taken for, so a re-render while the
  // refetch or the runner is out (or a doubled effect) cannot send it twice; each step below
  // acts only while the queue is still that state, so a stop or a new queue wins.
  const sentFor = useRef(null)
  useEffect(() => {
    if (!queue || queue.phase === 'sent' || activeId || !onAction) return
    if (sentFor.current === queue) return
    const taken = queue
    sentFor.current = taken
    const head = taken.items[0]
    const still = (fn) => setQueue((q) => (q === taken ? fn(q) : q))
    // 'start' goes at once: the user just confirmed this set against the kits on screen.
    const fresh = taken.phase === 'settled' ? api.kits() : Promise.resolve(null)
    fresh
      .then((data) => {
        if (data) {
          const row = (data.installs || []).find((r) => r.id === head.key)
          if (!row || kitsLocked(row) || sortedKey(kitsOf(row)) !== head.base) {
            // Gone, locked, or moved under it: the next one goes in its place, on this payload.
            still((q) =>
              q.items.length > 1 ? { ...q, items: q.items.slice(1), phase: 'start' } : null,
            )
            return
          }
        }
        const sent = { ...taken, phase: 'sent' }
        still(() => sent)
        return Promise.resolve(
          onAction('install', { host: head.host, path: head.path, kits: head.kits }),
        ).then((job) => {
          if (job) return startApply('kits', head.key)
          fail('kits', head.key)
          setQueue((q) => (q === sent ? null : q))
        })
      })
      .catch(() => still(() => null))
  })
  return {
    get,
    put,
    drop,
    prune,
    startApply,
    fail,
    running,
    busy: !!activeId,
    queue,
    enqueue,
    queueStop,
  }
}

// `onAction` is App's job runner: the queue sends its rebuilds through it from here.
export function StagingProvider({ activeId, finish, onAction, children }) {
  const store = useStore(activeId, finish, onAction)
  return <StagingContext.Provider value={store}>{children}</StagingContext.Provider>
}

// A page mounted without the provider (its own tests) keeps a store of its own, so the hooks
// behave the same; called unconditionally to keep the hook count fixed. `onAction` runs that
// local store's queue; under the provider, App's runner does.
export function useStaging(onAction) {
  const local = useStore(null, null, onAction)
  return useContext(StagingContext) || local
}
