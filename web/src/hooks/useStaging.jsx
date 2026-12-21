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
// set. Every head left is checked against that one payload, so two installs that moved are both
// skipped; the skipped ones are listed (`skipped`) until the next queue. A refused job, a cancelled
// or failed one, a refetch that fails, or a job that ends with no `finish` (a rebuild that
// restarts the server reloads the console instead) stops the queue; App's `onError` says why
// when nothing else does (the job runner toasts its own refusals).
const StagingContext = createContext(null)

// The kits payload's row helpers, here because the queue's driver needs them too.
export const kitsOf = (row) => row.kits || []
export const kitsLocked = (row) => !row.editable || row.state === 'unreadable'
export const sortedKey = (v) => [...v].sort().join(',')
const dirtyIn = (m) => [...m.values()].some((e) => !e.applied && sortedKey(e.value) !== e.base)

function useStore(activeId, finish, onAction, onError) {
  const [maps, setMaps] = useState(() => ({ kits: new Map(), rules: new Map(), skills: new Map() }))
  const [applying, setApplying] = useState(null) // { kind, key } | null
  const [queue, setQueue] = useState(null) // see the header; null when no queue runs
  const [skipped, setSkipped] = useState([]) // the keys the last queue skipped
  // Settled during render on the EVENT's identity (React's "adjust state on prop change").
  const [seen, setSeen] = useState(finish)
  // The job runner clears `activeId` and emits `finish` in one batch, so a job id that goes with
  // no new `finish` ended without one: the poller is reloading the console after a server restart.
  const [seenActive, setSeenActive] = useState(activeId)
  if (seenActive !== activeId) {
    setSeenActive(activeId)
    if (seenActive && !activeId && seen === finish && queue?.phase === 'sent') {
      setApplying(null)
      setQueue(null)
    }
  }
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
  const enqueue = (items) => {
    setSkipped([])
    setQueue(items.length ? { items, total: items.length, phase: 'start' } : null)
  }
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
    // The queue state this run may still change: `taken`, then the 'sent' one it writes. A stop
    // or a new queue moves the store off it, and every later write here is a no-op.
    let mine = taken
    // `at` is read now: React runs the updater later, after `mine` may have moved on.
    const still = (fn) => {
      const at = mine
      setQueue((q) => (q === at ? fn(q) : q))
    }
    const stop = (why) => {
      still(() => null)
      if (why)
        onError?.(new Error(`Kit rebuilds stopped: ${why}. The installs not rebuilt stay staged.`))
    }
    // 'start' goes at once: the user just confirmed this set against the kits on screen.
    const fresh = taken.phase === 'settled' ? api.kits() : Promise.resolve(null)
    fresh.then(
      (data) => {
        let items = taken.items
        if (data) {
          // Gone, locked, or moved under it: skip it, and judge the next on the same payload.
          const ok = (it) => {
            const row = (data.installs || []).find((r) => r.id === it.key)
            return row && !kitsLocked(row) && sortedKey(kitsOf(row)) === it.base
          }
          const at = items.findIndex(ok)
          const gone = (at < 0 ? items : items.slice(0, at)).map((it) => it.key)
          if (gone.length) setSkipped((k) => [...k, ...gone])
          if (at < 0) return stop()
          items = items.slice(at)
        }
        const head = items[0]
        const sent = { ...taken, items, phase: 'sent' }
        still(() => sent)
        mine = sent
        return Promise.resolve(
          onAction('install', { host: head.host, path: head.path, kits: head.kits }),
        ).then(
          (job) => {
            if (job) return startApply('kits', head.key)
            // Refused: the runner has already said why.
            fail('kits', head.key)
            stop()
          },
          (e) => {
            fail('kits', head.key)
            stop(`the rebuild of ${head.host} did not start (${e?.message || e})`)
          },
        )
      },
      (e) => stop(`the kits could not be refetched (${e?.message || e})`),
    )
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
    skipped,
    enqueue,
    queueStop,
  }
}

// `onAction` is App's job runner: the queue sends its rebuilds through it from here. `onError`
// is App's toast, for a queue that stops with no job to say why.
export function StagingProvider({ activeId, finish, onAction, onError, children }) {
  const store = useStore(activeId, finish, onAction, onError)
  return <StagingContext.Provider value={store}>{children}</StagingContext.Provider>
}

// A page mounted without the provider (its own tests) keeps a store of its own, so the hooks
// behave the same; called unconditionally to keep the hook count fixed. `onAction` runs that
// local store's queue; under the provider, App's runner does.
export function useStaging(onAction) {
  const local = useStore(null, null, onAction)
  return useContext(StagingContext) || local
}
