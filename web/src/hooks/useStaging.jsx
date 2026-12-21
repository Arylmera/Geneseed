import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'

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
// change: { items, total, phase, seen }. `items` are the rebuilds still to send, head first, each
// with the payload the user confirmed (key, host, path, kits). `phase` is 'start' (send the head),
// 'sent' (the head's job is out; its `finish` settles it) or 'settled' (the head before it ended
// done; wait for a refetch first). The settle below shifts a done head off and stops the whole
// queue on any other end, so a failure leaves the installs after it staged, untouched. The store
// only records; the kit hook drives it (useKitStaging), since only a page holds the job runner
// and the kits payload a refetch lands in. `seen` is the payload that hook saw at the settle:
// the next head goes once a different one arrives.
const StagingContext = createContext(null)

// A queue's `seen` before the kit hook has looked: distinct from null, the payload while loading.
export const UNSEEN = Symbol('unseen')
export const sortedKey = (v) => [...v].sort().join(',')
const dirtyIn = (m) => [...m.values()].some((e) => !e.applied && sortedKey(e.value) !== e.base)

function useStore(activeId, finish) {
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
            ? { ...queue, items: rest, phase: 'settled', seen: UNSEEN }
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
    setQueue(items.length ? { items, total: items.length, phase: 'start', seen: UNSEEN } : null)
  const queueSent = () => setQueue((q) => (q ? { ...q, phase: 'sent' } : q))
  const queueSeen = (data) => setQueue((q) => (q ? { ...q, seen: data } : q))
  // The head can no longer go (its staging is gone): the next one goes in its place.
  const queueSkip = () =>
    setQueue((q) =>
      q && q.items.length > 1 ? { ...q, items: q.items.slice(1), phase: 'start' } : null,
    )
  const queueStop = () => setQueue(null)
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
    queueSent,
    queueSeen,
    queueSkip,
    queueStop,
  }
}

export function StagingProvider({ activeId, finish, children }) {
  const store = useStore(activeId, finish)
  return <StagingContext.Provider value={store}>{children}</StagingContext.Provider>
}

// A page mounted without the provider (its own tests) keeps a store of its own, so the hooks
// behave the same; called unconditionally to keep the hook count fixed.
export function useStaging() {
  const local = useStore(null, null)
  return useContext(StagingContext) || local
}
