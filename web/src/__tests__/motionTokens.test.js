import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { DUR } from '../lib/motion.js'

// styles.css `:root` is the one writer of the motion scale. anime.js cannot read a CSS variable, so
// lib/motion.js mirrors it; this reads the reference at test time rather than holding a copy.
const css = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8')
const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
const scale = [...code.matchAll(/--dur-(\d+):\s*(\d+)ms;/g)].map((m) => [
  Number(m[1]),
  Number(m[2]),
])

describe('the motion token scale', () => {
  it('is mirrored step for step in lib/motion.js', () => {
    expect(scale.length).toBeGreaterThan(10)
    expect(scale.map(([i]) => i)).toEqual(DUR.map((_, i) => i))
    expect(scale.map(([, ms]) => ms)).toEqual(DUR)
  })

  // The stop in the reduced-motion blocks is the one literal: it is an off switch, not a timing.
  it('leaves no literal duration or curve in a transition or an animation', () => {
    const literals = []
    for (const m of code.matchAll(
      /(?:^|[\s;{])((?:transition|animation)(?:-duration|-delay|-timing-function)?)\s*:\s*([^;}]+)/g,
    )) {
      const value = m[2].replace(/var\([^)]*\)/g, '')
      const time = /(?<![\w.-])\d*\.?\d+m?s\b/.exec(value)
      const curve = /cubic-bezier|(?<![\w-])ease(?:-in-out|-in|-out)?(?![\w-])/.exec(value)
      if (curve || (time && !/^\.01m?s$/.test(time[0]))) literals.push(`${m[1]}: ${m[2].trim()}`)
    }
    expect(literals).toEqual([])
  })
})

// The body of every `@media (...prefers-reduced-motion: reduce...)` block, braces matched.
function reducedBlocks(src) {
  const out = []
  for (const m of src.matchAll(/@media[^{]*prefers-reduced-motion:\s*reduce[^{]*\{/g)) {
    let depth = 1
    let i = m.index + m[0].length
    const from = i
    for (; i < src.length && depth > 0; i++) depth += src[i] === '{' ? 1 : src[i] === '}' ? -1 : 0
    out.push(src.slice(from, i - 1))
  }
  return out
}

// Every looping animation stops under reduced motion through ONE rule: the catch-all that
// sets every element's animation to one near-instant run. The per-family blocks (`.ag-*`,
// `.gd-*`) only fix up end states. A looping animation is still covered only while no
// `!important` on its own declaration outranks the catch-all, so that is checked too.
describe('reduced motion', () => {
  const loops = [...code.matchAll(/animation\s*:[^;}]*\binfinite\b[^;}]*/g)].map((m) => m[0])

  it('has a catch-all that stops every element animation', () => {
    const catchAll = reducedBlocks(code)
      .flatMap((b) => [...b.matchAll(/([^{}]+)\{([^{}]*)\}/g)])
      .filter(([, sel]) =>
        sel
          .split(',')
          .map((s) => s.trim())
          .includes('*'),
      )
      .map(([, , body]) => body.replace(/\s+/g, ' '))
    expect(
      catchAll.some(
        (b) =>
          /animation-iteration-count:\s*1\s*!important/.test(b) &&
          /animation-duration:\s*\.01ms\s*!important/.test(b),
      ),
    ).toBe(true)
  })

  it('lets no looping animation outrank the catch-all', () => {
    expect(loops.length).toBeGreaterThan(30)
    expect(loops.filter((l) => /!important/.test(l))).toEqual([])
  })
})
