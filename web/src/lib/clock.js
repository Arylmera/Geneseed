import { useSyncExternalStore } from 'react'

// ONE 1 s clock for every live counter on the page (`Elapsed` in lib/activity.jsx). It used
// to be one setInterval per running session card, each re-rendering on its own beat; now one
// timer runs while anything listens, and every listener reads the same second.
//
// It stops while the tab is hidden: nobody sees the counters, and a background tab's timers
// are throttled anyway. On return it reads the clock at once, so no counter shows the second
// the tab was left on. With no listener left it stops too.

let now = Date.now() / 1000
let timer = null
const listeners = new Set()

const tick = () => {
  now = Date.now() / 1000
  for (const l of listeners) l()
}

function sync() {
  const run = listeners.size > 0 && !document.hidden
  if (run && timer === null) {
    tick()
    timer = setInterval(tick, 1000)
  } else if (!run && timer !== null) {
    clearInterval(timer)
    timer = null
  }
}

function subscribe(onChange) {
  listeners.add(onChange)
  if (listeners.size === 1) document.addEventListener('visibilitychange', sync)
  sync()
  return () => {
    listeners.delete(onChange)
    if (listeners.size === 0) document.removeEventListener('visibilitychange', sync)
    sync()
  }
}

// A stopped clock is refreshed on read, so a card mounting long after the last tick does not
// paint an old second first. Only when a whole second old: React reads twice per render and
// needs the same value both times.
const read = () => {
  if (timer === null && Date.now() / 1000 - now >= 1) now = Date.now() / 1000
  return now
}

// The shared clock, in epoch seconds (fractional), re-read once a second while the tab shows.
export const useNow = () => useSyncExternalStore(subscribe, read, read)

// For a test: whether the one interval is running.
export const clockRunning = () => timer !== null
