// @vitest-environment node
// The font preloads in index.html (vite.config.js `fontPreloadTags`): the default flavour's
// upright Hanken Grotesk 400-700 and Geist Mono 400/500, and nothing else. The second half
// reads the COMMITTED web/dist, so a rebuild that dropped the plugin, or an index.html left
// behind by a rebuild, fails here rather than in a browser.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { fontPreloadTags } from '../../vite.config.js'

const DIST = fileURLToPath(new URL('../../dist/', import.meta.url))

describe('fontPreloadTags', () => {
  const names = [
    'assets/hanken-grotesk-latin-400-normal-BG6hkEXj.woff2',
    'assets/hanken-grotesk-latin-700-normal-CeQ8H3UY.woff2',
    'assets/hanken-grotesk-latin-400-italic-Bserb8X5.woff2',
    'assets/geist-mono-latin-500-normal-YINYabwD.woff2',
    'assets/geist-mono-latin-600-normal-x1.woff2',
    'assets/jetbrains-mono-latin-400-normal-x2.woff2',
    'assets/hanken-grotesk-latin-400-normal-x3.woff',
    'assets/index-DJpCZxHy.css',
  ]

  it('preloads the default faces only, as CORS font preloads', () => {
    expect(fontPreloadTags(names)).toEqual(
      [
        ['geist-mono-latin-500-normal-YINYabwD'],
        ['hanken-grotesk-latin-400-normal-BG6hkEXj'],
        ['hanken-grotesk-latin-700-normal-CeQ8H3UY'],
      ].map(([stem]) => ({
        tag: 'link',
        attrs: {
          rel: 'preload',
          as: 'font',
          type: 'font/woff2',
          href: `/assets/${stem}.woff2`,
          crossorigin: true,
        },
        injectTo: 'head',
      })),
    )
  })

  it('preloads nothing when no default face is in the bundle', () => {
    expect(
      fontPreloadTags(['assets/index.js', 'assets/space-mono-latin-400-normal-a.woff2']),
    ).toEqual([])
  })
})

describe('the committed web/dist', () => {
  const html = readFileSync(`${DIST}index.html`, 'utf8')
  const preloaded = [
    ...html.matchAll(
      /<link rel="preload" as="font" type="font\/woff2" href="\/(assets\/[^"]+)" crossorigin>/g,
    ),
  ]
    .map((m) => m[1])
    .sort()
  const built = readdirSync(`${DIST}assets`).map((n) => `assets/${n}`)

  it('preloads each default face it ships, and no file it does not ship', () => {
    const wanted = fontPreloadTags(built).map((t) => t.attrs.href.slice(1))
    // Six faces: Hanken Grotesk 400, 500, 600, 700 and Geist Mono 400, 500.
    expect(wanted).toHaveLength(6)
    expect(preloaded).toEqual(wanted)
  })
})
