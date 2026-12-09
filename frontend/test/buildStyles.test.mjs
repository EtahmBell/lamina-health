/* Every route of a pilot build -- the landing page, the demo, /classic -- must render in the calm styles.
 * The stylesheet is chosen at build time (vite.config.ts aliases `lamina:styles`) and linked from
 * index.html; scripts/check-bundle.mjs (the last step of `npm run build`) refuses a build whose index.html
 * does not link the right one. These tests run that gate against tiny fixture bundles: offline, no build. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const gate = fileURLToPath(new URL('../scripts/check-bundle.mjs', import.meta.url))
const CALM = '@layer legacy{.card{color:red}}.quiet{--type-serif:"Newsreader",serif}'
const SHARED = '.card{color:red}'

const runGate = ({ mode, link, css }) => {
  const dist = mkdtempSync(path.join(tmpdir(), 'lamina-gate-'))
  try {
    mkdirSync(path.join(dist, 'assets'))
    writeFileSync(path.join(dist, 'assets', 'index.js'), 'console.log(1)')
    if (css) writeFileSync(path.join(dist, 'assets', 'index.css'), css)
    const head = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter" />' +
      (link ? '<link rel="stylesheet" crossorigin href="/assets/index.css">' : '')
    writeFileSync(path.join(dist, 'index.html'), `<!doctype html><html><head>${head}<script type="module" src="/assets/index.js"></script></head><body><div id="root"></div></body></html>`)
    const env = { ...process.env, VITE_LAMINA_PRODUCT_MODE: mode, VITE_LAMINA_DEMO_SESSIONS: '1', VITE_LAMINA_DEV_TEST_AUTH: '' }
    return spawnSync(process.execPath, [gate, dist], { env, encoding: 'utf8' })
  } finally {
    rmSync(dist, { recursive: true, force: true })
  }
}

test('a pilot build whose landing page links the calm stylesheet passes the gate', () => {
  const result = runGate({ mode: 'pilot', link: true, css: CALM })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /links the calm pilot stylesheet/)
})

test('a pilot build that links no stylesheet (the unstyled landing page on Vercel) is refused', () => {
  const result = runGate({ mode: 'pilot', link: false, css: CALM })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /links no stylesheet/)
})

test('a pilot build that links only the shared demo stylesheet is refused', () => {
  const result = runGate({ mode: 'pilot', link: true, css: SHARED })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /does not link the calm stylesheet/)
})

test('a classic demo build links its shared stylesheet and never the calm one', () => {
  assert.equal(runGate({ mode: 'demo', link: true, css: SHARED }).status, 0)
  const calm = runGate({ mode: 'demo', link: true, css: CALM })
  assert.equal(calm.status, 1)
  assert.match(calm.stderr, /demo build's index\.html links the pilot's calm stylesheet/)
})
