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
  plugins: [react(), dropWoffFallback(), stampServiceWorker()],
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
