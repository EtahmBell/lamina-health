/**
 * Run 5 structural UX pass: banner layout, colour tokens, Network as a colleague directory (no feed),
 * Your Agent hierarchy, and ONE persistent, page-aware agent panel. Pilot first; the demo follows
 * wherever the components or pages are shared.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
const pilot = source('Pilot.tsx')
const pilotAgent = source('PilotAgent.tsx')
const pilotNetwork = source('PilotNetwork.tsx')
const pilotIntake = source('PilotIntake.tsx')
const pilotApi = source('pilotApi.ts')
const ui = source('pilotUi.tsx')
const scope = source('agentScope.tsx')
const banner = source('SyntheticDeploymentBanner.tsx')
const app = source('App.tsx')
const engagement = source('Engagement.tsx')
const network = source('PhysicianNetwork.tsx')
const networkQuery = source('NetworkQuery.tsx')
const specialist = source('Specialist.tsx')
const styles = source('styles.css')
const slice = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined)

/* -------------------------------------------------------------- 1. banner */

test('the synthetic banner takes layout space and pushes the fixed panel and sidebar below it', () => {
  // The banner stays in flow (sticky), and publishes its real height for the fixed-position surfaces.
  assert.match(banner, /ResizeObserver/)
  assert.match(banner, /setProperty\('--synthetic-banner-h'/)
  assert.match(styles, /:root\s*\{\s*--synthetic-banner-h:\s*0px;?\s*\}/)
  assert.match(styles, /\.agent-dock:not\(\.collapsed\)\s*\{[^}]*top: var\(--synthetic-banner-h\)[^}]*height: calc\(100vh - var\(--synthetic-banner-h\)\)/)
  assert.match(styles, /\.sidebar\s*\{[^}]*top: var\(--synthetic-banner-h\)/)
})

/* -------------------------------------------------------------- 2. colour */

const hex = (name) => {
  const match = styles.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))
  assert.ok(match, name)
  return match[1]
}
const luminance = (value) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

test('primary actions and agent surfaces use the slate tokens, defined once; copper is a small brand accent', () => {
  assert.equal(hex('action'), hex('mineral-deep'), 'the action colour is the existing Lamina slate')
  assert.match(styles, /\.consult-button, \.button-primary \{[^}]*background: var\(--action\)/)
  // No agent surface paints with copper any more; the copper tokens survive only for the brand/avatar accent.
  const uses = styles.match(/var\(--agent-copper[a-z-]*\)/g) ?? []
  assert.deepEqual([...new Set(uses)], ['var(--agent-copper)'], 'copper is referenced only as the small accent')
  assert.ok(uses.length <= 2, 'copper accent used sparingly')
  assert.match(styles, /\.agent-tabs button\.active \{[^}]*var\(--agent-/)
  assert.doesNotMatch(styles, /\.agent-tabs button\.active \{[^}]*copper/)
})

test('slate tokens meet WCAG AA contrast', () => {
  assert.ok(contrast(hex('action'), hex('action-ink')) >= 4.5, 'button text on --action')
  assert.ok(contrast(hex('agent-ink'), hex('agent-surface')) >= 4.5, 'agent ink on agent surface')
  assert.ok(contrast(hex('action'), hex('action-surface')) >= 4.5, 'slate text on the pale action surface (status chips, initials)')
  assert.ok(contrast(hex('agent-deep'), '#fffaf4') >= 4.5, 'agent primary on paper')
})

/* -------------------------------------------------------------- 3. network */

test('no Feed anywhere in the UI: no tab, no feed renderer, no highlights, no "in Feed" links', () => {
  for (const [name, text] of [['Engagement.tsx', engagement], ['PhysicianNetwork.tsx', network], ['NetworkQuery.tsx', networkQuery], ['App.tsx', app], ['Specialist.tsx', specialist]]) {
    assert.doesNotMatch(text, /NetworkFeedTab|NetworkTabs|NetworkHighlights|FeedCard|getNetworkFeed\(|tab=feed|in Feed|networkUpdatesPath/, name)
  }
  // Legacy /network/updates links still land on the Network directory (never a 404, never a feed).
  for (const path of ['/network/updates', '/specialist/network/updates', '/chen/network/updates']) {
    assert.match(app, new RegExp(`if \\(path === '${path.replaceAll('/', '\\/')}'\\) return <ProductShell[^\\n]*<PhysicianNetworkPage `))
  }
})

test('no "Grow your Lamina network" banner or globe illustration on either Network page', () => {
  for (const text of [network, pilotNetwork]) {
    assert.doesNotMatch(text, /Grow your Lamina network|NetworkHero|NetworkGlobe|directory-hero/)
  }
})

test('pilot Network: search and add-by-NPI at the top, colleagues by specialty with provenance and Lamina status', () => {
  const page = slice(pilotNetwork, 'export function NetworkPage')
  const order = ['network-toolbar', 'Find a colleague', 'Add a colleague by NPI', 'network-specialty', 'network-directory-rail']
  const positions = order.map((marker) => page.indexOf(marker))
  positions.forEach((position, index) => assert.ok(position > 0, order[index]))
  assert.deepEqual([...positions].sort((a, b) => a - b), positions)
  assert.match(page, /colleague\.provenance\.map/)
  assert.match(page, /LAMINA_STATUS\[colleague\.lamina\.status\]/)
  assert.match(page, /Remove/)
  assert.match(page, /it doesn’t contact them or connect anything/)
  // The real, practice-scoped endpoints (validated, rate limited and audited server-side).
  assert.match(pilotApi, /apiRequest<NetworkView>\('\/api\/me\/practice\/network'\)/)
  assert.match(pilotApi, /'\/api\/me\/practice\/network\/colleagues', json\(\{ npi \}\)/)
  assert.match(pilotApi, /\{ method: 'DELETE' \}/)
})

test('demo Network: one directory page (no tabs), search + Add a colleague on top, grouped by specialty, compact Ask the network', () => {
  const page = slice(network, 'export function PhysicianNetworkPage', '\n}\n')
  assert.doesNotMatch(page, /useState<|tabParam|selectTab/, 'no tabs')
  assert.match(page, /<MyNetworkTab navigate=\{navigate\} perspective=\{perspective\} \/>/)
  const tab = slice(network, 'export function MyNetworkTab', '/** The ONE Network page')
  const order = ['network-toolbar', 'Find a colleague', 'Add a colleague', 'network-specialty', 'network-directory-rail']
  const positions = order.map((marker) => tab.indexOf(marker))
  positions.forEach((position, index) => assert.ok(position > 0, order[index]))
  assert.deepEqual([...positions].sort((a, b) => a - b), positions)
  assert.match(tab, /\.sort\(\(\[a\], \[b\]\) => a\.localeCompare\(b\)\)/, 'specialty groups in a stable alphabetical order')
  assert.match(tab, /<ConnectionRow key=\{member\.npi\}/)
  assert.match(tab, /<ActiveNetworkRail navigate=\{navigate\} perspective=\{perspective\} \/>/)
  assert.match(networkQuery, /<AskNetworkCard navigate=\{navigate\} perspective=\{perspective\}/)
  for (const perspective of ['lucy', 'iain', 'chen']) assert.match(app, new RegExp(`<PhysicianNetworkPage perspective="${perspective}"`))
})

/* -------------------------------------------------------------- 4. your agent */

test('pilot Your Agent: Lamina mark, one status line, then representation, learning, and Train / Test / Readiness', () => {
  assert.match(pilotAgent, /import laminaLogo from '\.\/assets\/lamina-logo-source\.png'/)
  assert.match(pilotAgent, /agent-identity-mark/)
  assert.doesNotMatch(pilotAgent, /AgentAvatar|TrainingReminderBand|agent-hero-mark/)
  const overview = slice(pilotAgent, 'function AgentOverview', 'function PracticeRepresentation')
  for (const entry of ["navigate(pilotPaths.agentTab('teach'))", 'openAgentPanel(', "navigate(pilotPaths.agentTab('readiness'))"]) assert.ok(overview.includes(entry), entry)
  assert.doesNotMatch(overview, /className="button-primary"[^>]*>Open Train/, 'no heavy CTA band')
})

test('demo My Agent: Lamina mark, status line, representation first, then learning, then Train / Test', () => {
  const page = slice(app, 'function MyAgentPage', 'function DemoResetControl')
  assert.match(page, /<span className="agent-identity-mark" aria-hidden="true"><span className="brand-symbol"><img src=\{laminaLogo\} alt="" \/><\/span><\/span>/)
  assert.doesNotMatch(page, /<AgentAvatar|agent-hero-mark/)
  assert.ok(app.includes("{ id: 'agent', title: 'Your Agent', icon: <AgentNavIcon />, path: '/agent?tab=overview' }"))
  const panel = slice(engagement, 'export function AgentOverviewPanel', 'export type AgentActivityRow')
  const order = ['How your agent currently represents you', 'Learned recently, and open questions', 'agent-entry-points']
  const positions = order.map((marker) => panel.indexOf(marker))
  positions.forEach((position, index) => assert.ok(position > 0, order[index]))
  assert.deepEqual([...positions].sort((a, b) => a - b), positions)
  assert.doesNotMatch(engagement, /<TrainingReminder|training-reminder-ring/)
})

test('agents "represent" the physician; copy never claims an agent "understands"', () => {
  for (const [name, text] of [['Engagement.tsx', engagement], ['App.tsx', app], ['PilotAgent.tsx', pilotAgent], ['Pilot.tsx', pilot]]) {
    assert.doesNotMatch(text, /agent understands|agent understand |helps your agent understand/i, name)
  }
})

/* -------------------------------------------------------------- 5. agent panel */

test('one persistent panel, owned by the shell, on every main page, remembering open/closed', () => {
  for (const kind of ['home', 'for_you', 'patients', 'patient', 'referral', 'network', 'agent']) {
    assert.match(pilot, new RegExp(`case '${kind}': return <PilotGate[^\\n]*agentDock>`), kind)
  }
  const shell = slice(pilot, 'function PilotShell', '/* ------------------------------------------------------------------ home')
  assert.match(shell, /<AgentScopeContext\.Provider value=\{setScope\}>\{children\}<\/AgentScopeContext\.Provider>/)
  assert.match(shell, /\{agentDock && <PracticeAgentDock /)
  assert.equal((pilot.match(/<PracticeAgentDock /g) ?? []).length, 1)
  assert.match(pilot, /rememberKey="lamina\.pilot\.agentPanel"/)
  assert.match(ui, /readPanelOpen\(rememberKey\)/)
  assert.match(ui, /writePanelOpen\(rememberKey, next\)/)
})

test('the panel shows what it is looking at, scoped to the patient by default with a one-click switch to general', () => {
  const dock = slice(pilot, 'function PracticeAgentDock', '/* ------------------------------------------------------------- referrals')
  assert.match(dock, /Looking at: <strong>\{lookingAt\}<\/strong>/)
  assert.match(dock, /aria-pressed=\{!general\}/)
  assert.match(dock, /\{general \? `Ask about \$\{\(referral \?\? patient\)!\.patientName\}` : 'Ask in general'\}/)
  assert.match(dock, /I’m looking at \$\{patient\.patientName\}’s record with you/, 'a patient record gets its own scoped greeting')
  assert.match(dock, /const scoped = referral && !general \? referral : null/)
  assert.match(pilotIntake, /useAgentScope\(detail \? \{ kind: 'patient', patientName: detail\.patient\.name \} : null\)/)
  // A different referral or page gives the panel a fresh scope (never one patient's framing on another).
  assert.match(pilot, /key=\{scope\?\.kind === 'referral' \? scope\.referralId : section\}/)
})

test('page-aware suggestions: 2-4 chips per state, staff worded in the third person, no specialty-specific prompts', () => {
  const chips = slice(pilot, 'function panelSuggestions', 'function PracticeAgentDock')
  const lists = chips.match(/\[('[^']*'|`[^`]*`|, |\s)+\]/g) ?? []
  assert.ok(lists.length >= 8)
  for (const list of lists) {
    const count = (list.match(/'[^']*'|`[^`]*`/g) ?? []).length
    assert.ok(count >= 2 && count <= 4, list)
  }
  assert.match(chips, /`How does the agent represent \$\{doctor\}\?`/)
  assert.doesNotMatch(chips, /[Tt]hyroid|\bTSH\b/)
})

test('the panel event opens the panel with a prompt but never sends it', () => {
  assert.match(scope, /export const AGENT_PANEL_EVENT = 'lamina:agent-panel'/)
  const dock = slice(ui, 'export function AgentDock')
  assert.match(dock, /AGENT_PANEL_EVENT/)
  const listener = slice(dock, 'AGENT_PANEL_EVENT', 'return () =>')
  assert.doesNotMatch(listener, /onSend\(|void send\(/)
})

/* -------------------------------------------------------------- review rounds */

test('Your Agent keeps the limits visible above the collapsed detail: requirements, what always goes to the physician, unanswered gaps', () => {
  const rep = slice(pilotAgent, 'function PracticeRepresentation', 'function TeachTab')
  const summary = rep.indexOf('pilot-representation-summary')
  const details = rep.indexOf('<details className="pilot-representation-details">')
  assert.ok(summary > 0 && details > summary)
  for (const text of ['Needs: ', 'Always comes to {physician ? ', 'Not answered yet: ']) assert.ok(rep.includes(text), text)
  assert.match(styles, /\.pilot-representation-details\[open\] > summary::before \{ transform: rotate\(90deg\); \}/, 'a visible open/closed cue')
})

test('provenance lines wrap on a phone (no horizontal page scroll on referral detail)', () => {
  assert.match(styles, /\.pilot-shell \.pilot-why \.pilot-statement-list li small \{ white-space: normal; overflow-wrap: anywhere; \}/)
})

test('suggestion chips are questions, never a one-tap statement in the physician’s voice', () => {
  const chips = slice(pilot, 'function panelSuggestions', 'function PracticeAgentDock')
  for (const chip of chips.match(/'[^']+'/g) ?? []) assert.doesNotMatch(chip, /^'I (prefer|always|never|want)/, chip)
})
