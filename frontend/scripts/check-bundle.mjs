/* Build gate, run after `vite build`; exits 1 if the bundle in dist/ (or argv[2]) is not deployable:
 *  1. A deployable bundle must never contain the DEV/E2E test sign-in (src/devTestAuth.ts). It is only
 *     compiled in when VITE_LAMINA_DEV_TEST_AUTH=1 (the Playwright dev server).
 *  2. Every page must be styled before any script runs: index.html links the build's stylesheet. A pilot
 *     build links the calm stylesheet (quiet/styles.ts: the shared sheet in the `legacy` layer plus the
 *     five type tokens); a demo build links the shared stylesheet and never the calm one. */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnv } from 'vite'

const dist = path.resolve(process.argv[2] ?? 'dist')
// The same VITE_* values `vite build` saw (process env, then .env files).
const env = loadEnv('production', fileURLToPath(new URL('..', import.meta.url)), 'VITE_')
const failures = []

const markers = ['/api/dev/test-auth', 'lamina.devTestAuth']
// Demo v2: the per-visitor demo sign-in belongs only in the hosted synthetic demo's build.
const demoBuild = env.VITE_LAMINA_DEMO_SESSIONS === '1'
if (!demoBuild) markers.push('/api/demo/session', 'lamina.demoSession')
const offenders = []
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(file)
    else if (/\.(js|mjs|html)$/.test(entry.name) && markers.some((marker) => readFileSync(file, 'utf8').includes(marker))) offenders.push(path.relative(dist, file))
  }
}
walk(dist)
if (offenders.length) failures.push(`a dev-only or demo-only sign-in is bundled (${offenders.join(', ')}). Build without VITE_LAMINA_DEV_TEST_AUTH (and set VITE_LAMINA_DEMO_SESSIONS=1 only for the hosted synthetic demo).`)

const calmStylesheet = (css) => /@layer legacy\b/.test(css) && css.includes('--type-serif')
const pilotBuild = (env.VITE_LAMINA_PRODUCT_MODE ?? '').trim().toLowerCase() === 'pilot'
const html = readFileSync(path.join(dist, 'index.html'), 'utf8')
const linked = [...html.matchAll(/<link\b[^>]*>/g)].map(([tag]) => tag)
  .filter((tag) => /\brel="stylesheet"/.test(tag)).map((tag) => tag.match(/\bhref="([^"]+)"/)?.[1] ?? '')
  .filter((href) => href.startsWith('/') && !href.startsWith('//') && href.endsWith('.css'))
const sheets = linked.map((href) => readFileSync(path.join(dist, href), 'utf8'))
if (!sheets.length) failures.push('index.html links no stylesheet of its own, so every page (the landing page first) would render unstyled.')
else if (pilotBuild && !sheets.some(calmStylesheet)) failures.push(`a pilot build's index.html does not link the calm stylesheet (linked: ${linked.join(', ')}).`)
else if (!pilotBuild && sheets.some(calmStylesheet)) failures.push(`a demo build's index.html links the pilot's calm stylesheet (${linked.join(', ')}).`)

if (failures.length) {
  for (const failure of failures) console.error(`Refusing this build: ${failure}`)
  process.exit(1)
}
console.log(`bundle check: no dev-only test sign-in in the build${demoBuild ? ' (demo sessions build)' : '; no demo sign-in'}; index.html links the ${pilotBuild ? 'calm pilot' : 'demo'} stylesheet (${linked.join(', ')})`)
