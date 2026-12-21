import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// @fontsource ships each face twice — .woff2 and a .woff fallback for browsers
// that predate woff2 (pre-2016). Nothing that can run this console is in that
// set, so every .woff was dead weight: committed into web/dist, re-committed on
// every UI rebuild, and downloaded by nobody. This drops the fallback from the
// emitted @font-face rules and the now-unreferenced files from the bundle.
//
// Deliberately a build-time transform rather than dynamic per-flavour font
// imports, which was the other candidate: the browser already fetches only the
// active flavour's families (verified on the wire), so that trade would have
// bought the same repo weight at the cost of a font flash on every load.
function dropWoffFallback() {
  return {
    name: 'geneseed-drop-woff-fallback',
    generateBundle(_options, bundle) {
      for (const [name, asset] of Object.entries(bundle)) {
        if (name.endsWith('.woff')) {
          delete bundle[name]
          continue
        }
        if (!name.endsWith('.css') || asset.type !== 'asset') continue
        asset.source = String(asset.source).replace(
          /,\s*url\([^)]+\.woff\)\s*format\(["']woff["']\)/g,
          '',
        )
      }
    },
  }
}

// The faces the DEFAULT flavour draws its first screen with (styles.css :root: --font-display
// and --font-ui are Hanken Grotesk, --font-mono Geist Mono), at the weights the shell sets.
// Italics and the other flavours' families stay lazy: a preload the page never uses costs a
// request and a console warning, and a flavour switch is a user's choice, not a first paint.
const PRELOAD_FONTS = /^assets\/(hanken-grotesk-latin-(400|500|600|700)|geist-mono-latin-(400|500))-normal-[\w-]+\.woff2$/

// The bundle's file names to the `<link rel=preload>` tags for those faces. Without them the
// browser finds a font only once the CSS has parsed and a rule using it has matched, so the
// first paint waits on a second round of requests. `crossorigin` is required: fonts are
// always fetched in CORS mode, and a preload without it is fetched twice.
export function fontPreloadTags(names) {
  return [...names]
    .filter((n) => PRELOAD_FONTS.test(n))
    .sort()
    .map((n) => ({
      tag: 'link',
      attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${n}`, crossorigin: true },
      injectTo: 'head',
    }))
}

function preloadFonts() {
  return {
    name: 'geneseed-preload-fonts',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        return ctx.bundle ? fontPreloadTags(Object.keys(ctx.bundle)) : []
      },
    },
  }
}

export function stampSwCache(src, assetNames) {
  const digest = createHash('sha256')
    .update([...assetNames].sort().join('\n'))
    .digest('hex')
    .slice(0, 8)
  return src.replace("'geneseed-assets-v2'", `'geneseed-assets-${digest}'`)
}

// Stamp a build-specific cache id derived from the emitted asset names into dist/sw.js
// so activate prunes stale hashed chunks from earlier builds while keeping public/sw.js
// stable for tests.
function stampServiceWorker() {
  let rootDir = process.cwd()
  let outDir = 'dist'
  let assetNames = []
  return {
    name: 'geneseed-stamp-sw',
    configResolved(cfg) {
      rootDir = cfg.root
      outDir = cfg.build.outDir
    },
    generateBundle(_options, bundle) {
      assetNames = Object.keys(bundle)
    },
    closeBundle() {
      const swPath = resolve(rootDir, outDir, 'sw.js')
      try {
        const src = readFileSync(swPath, 'utf8')
        writeFileSync(swPath, stampSwCache(src, assetNames))
      } catch {
        /* non-build or sw.js absent */
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), dropWoffFallback(), preloadFonts(), stampServiceWorker()],
  base: '/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        // React never changes between our builds, so give it its own hashed
        // chunk: it then stays in the immutable /assets/ cache across upgrades
        // instead of being re-downloaded inside the app chunk every time.
        // Vite 8 (Rolldown) dropped the object form of `manualChunks`; `scheduler`
        // is named because the object form used to pull react-dom's deps in too.
        codeSplitting: {
          groups: [{ name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
  // vmThreads builds the jsdom environment once per worker, not once per file (82% of the
  // baseline run). Its VM context makes window.location unspyable: see the two location tests.
  test: { pool: 'vmThreads', environment: 'jsdom', globals: true, setupFiles: ['src/__tests__/setup.js'] },
})
