import { beforeEach } from 'vitest'
import { clearAsyncCache } from '../hooks/useAsync.js'

// The media queries every test starts from: reduced motion on, every other query false.
// motionOK() then says no, so a count-up or a sweep shows its final state on the first
// render, which is what the tests assert. Pinned here, not left to jsdom: jsdom 31.1 added
// a real matchMedia that answers "no preference", and the old premise "jsdom has no
// matchMedia, which motionOK() reads as reduce" broke 8 tests on a minor bump.
// A test that needs another answer assigns its own window.matchMedia. A file under
// `@vitest-environment node` has no window and gets nothing.
const REDUCE = '(prefers-reduced-motion: reduce)'
const testMedia = (q) => ({
  matches: q === REDUCE,
  media: q,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})

// Each test mocks its own api responses; the cross-navigation memo in useAsync
// must not carry one test's catalog into the next, so it is wiped per test.
beforeEach(() => {
  clearAsyncCache()
  if (typeof window !== 'undefined') window.matchMedia = testMedia
})
