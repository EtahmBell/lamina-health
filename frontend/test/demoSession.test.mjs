/* Demo v2 (docs/DEMO_V2.md): the hosted synthetic demo's front door. Static checks: the demo sign-in is
 * only ever loaded by a VITE_LAMINA_DEMO_SESSIONS=1 build, never sends identity, and the pilot files stay
 * free of it. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const session = read('../src/demoSession.ts')
const entry = read('../src/DemoEntry.tsx')
const context = read('../src/demoContext.ts')
const auth = read('../src/authClient.ts')
const app = read('../src/App.tsx')
const shell = read('../src/quiet/QuietShell.tsx')
const bundle = read('../scripts/check-bundle.mjs')
const access = read('../src/PilotAccess.tsx')
const marketing = read('../src/marketing/MarketingPage.tsx')

test('the demo sign-in loads only in a demo-sessions build', () => {
  assert.match(context, /DEMO_SESSIONS_BUILD = typeof import\.meta\.env !== 'undefined' && import\.meta\.env\.VITE_LAMINA_DEMO_SESSIONS === '1'/)
  assert.match(auth, /DEMO_SESSIONS_BUILD\s*\?\s*import\('\.\/demoSession\.ts'\)/, 'a dynamic import behind the build flag')
  assert.match(app, /if \(productMode === 'pilot' && DEMO_SESSIONS_BUILD\) return <DemoPilotApp/)
  assert.ok(app.indexOf('DemoPilotApp path') < app.indexOf("if (productMode === 'pilot') return <PilotApp"))
  // The shell knows only the context (provided by DemoPilotApp), never the demo session module.
  assert.doesNotMatch(shell, /demoSession/)
  assert.match(bundle, /if \(!demoBuild\) markers\.push\('\/api\/demo\/session', 'lamina\.demoSession'\)/)
})

test('the pilot files never reference the demo', () => {
  for (const name of ['Pilot.tsx', 'pilotApi.ts', 'pilotState.ts']) {
    const text = read(`../src/${name}`)
    for (const marker of ['demoSession', 'DemoEntry', 'demoContext', '/api/demo']) assert.ok(!text.includes(marker), `${name}: ${marker}`)
  }
})

test('the demo client never asserts identity: it sends only the token the server issued', () => {
  assert.doesNotMatch(session, /user_id|practice_id|role:/)
  assert.match(session, /fetch\(`\$\{API\}\/api\/demo\/session`/)
  // The body is empty, except DEV-only `?home_day=busy` (Lucy's busy Home); a production build sends `{}`.
  assert.match(session, /body: JSON\.stringify\(devHomeDay\(\)\)/)
  assert.match(session, /function devHomeDay\(\): \{ home_day\?: 'busy' \} \{\s+if \(!import\.meta\.env\.DEV\) return \{\}/)
  // "Start over" proves the current demo with its own token; the server ends that practice.
  assert.match(session, /Authorization: `Bearer \$\{current\.physician\.token\}`/)
})

test('a demo has no password and no two-step, and real sign-in stays invite-only', () => {
  assert.match(session, /current: 'aal2', next: 'aal2'/)
  assert.match(session, /Physician sign-in is invite-only during the pilot/)
  // The sign-in page itself is the pilot's (PilotAccess.tsx); the demo only adds a door under its form.
  assert.match(access, /await signIn\(email, password\)/)
  assert.doesNotMatch(entry, /mfaState|verifyTotp|enrollTotp|signIn\(|getSupabase/, 'the demo entry never touches real sign-in or two-step')
})

test('ONE enter-demo function: resumes a live demo, shares one request while starting, and every entry point calls it', () => {
  assert.match(session, /export function enterDemo\(\): Promise<'resumed' \| 'started'> \{\s+if \(read\(\)\) return Promise\.resolve\('resumed'\)\s+pending \?\?= startDemo\(\)/)
  assert.equal((entry.match(/enterDemo\(\)\.|enterDemo\(\);/g) ?? []).length, 1, 'DemoEntry calls enterDemo in one place (the door)')
  assert.match(entry, /if \(busy\.current\) return/)
  // The door reaches the landing page and sign-in only through the context DemoPilotApp provides.
  assert.match(entry, /<DemoDoorContext\.Provider value=\{door\}>/)
  assert.match(context, /export const DemoDoorContext = createContext<DemoDoor \| null>\(null\)/)
  for (const [name, text, label] of [['MarketingPage', marketing, 'Try the demo'], ['PilotAccess', access, 'Explore the demo']]) {
    assert.match(text, /useContext\(DemoDoorContext\)/, name)
    assert.ok(text.includes(`>${label}</button>`), `${name}: ${label}`)
    assert.doesNotMatch(text, /demoSession|DemoEntry|\/api\/demo/, `${name} never imports the demo sign-in`)
  }
  assert.equal((marketing.match(/onClick=\{demo\.enter\}|demo\.enter\(\)/g) ?? []).length, 3, 'header, phone header and hero')
  assert.match(access, /onClick=\{door\.enter\} disabled=\{door\.starting\}/)
  // /demo: the direct link starts (or resumes) at once.
  assert.match(entry, /if \(clean === DEMO_PATH\) return <DemoDirect/)
  assert.match(entry, /export const DEMO_PATH = '\/demo'/)
})

test('entry points hide without demo sessions: no door, no button', () => {
  assert.match(marketing, /\{demo && <button className="marketing-button secondary"/)
  assert.match(marketing, /\{demo && <button className="marketing-link-button marketing-demo-link"/)
  assert.match(access, /if \(!door\) return null/)
  assert.doesNotMatch(read('../src/Pilot.tsx'), /DemoDoorContext/, 'the pilot app never provides the door itself')
})

test('loading and errors: one calm screen, the API’s own words, a safe fallback', () => {
  assert.match(entry, /Setting up your demo practice…/)
  assert.match(entry, /role="alert">\{state\.error\}/)
  assert.match(session, /DEMO_START_FAILED = 'The demo couldn’t start\. Please try again in a minute\.'/)
  assert.match(session, /data\?\.detail\?\.message as string \| undefined\) \?\? DEMO_START_FAILED/)
  assert.match(read('../src/quiet/demo.css'), /@media \(prefers-reduced-motion: reduce\) \{ \.quiet\.demo-start \{ animation: none; \} \}/)
})

test('the landing page is the front door; /classic is reachable but unlinked', () => {
  assert.doesNotMatch(entry, /demo-card-label|DemoLanding/, 'the old three-card landing is gone')
  assert.match(entry, /const open = clean === '\/' \|\| clean\.startsWith\('\/claim\/'\)/)
  assert.match(entry, /if \(clean === '\/classic'\) return <ClassicRedirect/)
  assert.equal((entry.match(/navigate\('\/classic'\)|href="\/classic"/g) ?? []).length, 0, 'nothing links to /classic')
  assert.match(entry, /CLASSIC_URL\.startsWith\('https:\/\/'\)/)
})

test('the banner says what the demo is and offers Start over; the menu switches view and leaves', () => {
  assert.match(entry, /Demo · synthetic data · resets after 24 hours/)
  assert.match(entry, /Start over/)
  assert.match(shell, /View as \$\{demo\.staffLabel\}/)
  assert.match(shell, /label: 'Leave demo'/)
  assert.match(shell, /\.\.\.\(demo \? \[\] : \[\{ label: 'Sign out'/)
})

test('demo tokens expire with the practice', () => {
  assert.match(session, /Date\.parse\(value\.expires_at\) > Date\.now\(\)/)
})
