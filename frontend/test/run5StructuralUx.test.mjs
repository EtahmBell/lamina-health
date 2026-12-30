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

test('pilot Network: search and sort at the top, colleagues by specialty with provenance, Lamina status and referral counts', () => {
  // The quiet style: find and sort on one line, the Label with "+ Add by NPI", the panel of colleagues, the footnote.
  const page = slice(pilotNetwork, 'export function NetworkPage')
  const order = ['colleagues-tools', 'Find a colleague', 'colleagues-sort', '+ Add by NPI', 'colleagues-rows', 'Offices reach you through your public agent.']
  const positions = order.map((marker) => page.indexOf(marker))
  positions.forEach((position, index) => assert.ok(position > 0, order[index]))
  assert.deepEqual([...positions].sort((a, b) => a - b), positions)
  assert.match(pilotNetwork, /colleague\.provenance\.map/)
  assert.match(pilotNetwork, /LAMINA_STATUS\[colleague\.lamina\.status\]/)
  assert.match(pilotNetwork, /none: 'No Lamina page', unknown: 'Lamina status unknown'/)
  assert.match(pilotNetwork, /Remove from your colleagues/)
  // Add by NPI: a small pop-up with the same API call; adding contacts nobody.
  const add = slice(pilotNetwork, 'function AddColleague')
  assert.match(add, /<Dialog label="Add a colleague"/)
  assert.match(add, /onAdded\(await addColleague\(digits\)\)/)
  assert.match(add, /Name, specialty and location come from the NPPES registry\. Adding doesn’t contact them\./)
  assert.match(add, /className="qs-small qs-error" role="alert"/)
  assert.match(pilotNetwork, /referralWords\(referralCount\(colleague\)\)/)
  // Ten, then "Show next 10".
  assert.match(pilotNetwork, /Show next \{page\.more\}/)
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

test('pilot Your Agent: the header, one mode line, then the four tabs (ux-agent)', () => {
  const pages = readFileSync(new URL('../src/quiet/AgentPages.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(pages, /AgentAvatar|TrainingReminderBand|agent-hero-mark/)
  assert.match(pages, /`Shadow mode · \$\{deciders\}`/)
  assert.match(pages, /<nav className="qs-tabs" aria-label="Your agent">/)
  // Testing the agent stays one click away: the ask bar on every page; offices' view in Public agent.
  assert.match(pages, /Talk to it as a referring office/)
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

test('the panel event opens the panel with a prompt but never sends it', () => {
  assert.match(scope, /export const AGENT_PANEL_EVENT = 'lamina:agent-panel'/)
  const dock = slice(ui, 'export function AgentDock')
  assert.match(dock, /AGENT_PANEL_EVENT/)
  const listener = slice(dock, 'AGENT_PANEL_EVENT', 'return () =>')
  assert.doesNotMatch(listener, /onSend\(|void send\(/)
})

/* -------------------------------------------------------------- review rounds */

test('Your Agent keeps the limits visible: what it needs, what always goes to the physician, unanswered gaps (ux-agent: Rules)', () => {
  const pages = readFileSync(new URL('../src/quiet/AgentPages.tsx', import.meta.url), 'utf8')
  const rules = pages.slice(pages.indexOf('function RulesTab'), pages.indexOf('export function orderByRefines'))
  assert.match(rules, /section\.label === 'Always comes to you' && !physician \? `Always goes to \$\{doctor\}` : section\.label/)
  assert.match(rules, /\{physician \? 'Not answered yet' : `\$\{doctor\} hasn’t said yet`\}/)
  assert.match(rules, /aria-expanded=\{opened\}/, 'a visible open/closed card')
})

test('provenance lines wrap on a phone (no horizontal page scroll on referral detail)', () => {
  assert.match(styles, /\.pilot-shell \.pilot-why \.pilot-statement-list li small \{ white-space: normal; overflow-wrap: anywhere; \}/)
})

test('suggestion chips are questions, never a one-tap statement in the physician’s voice', () => {
  const chips = slice(pilot, 'function panelSuggestions', 'function PracticeAgentDock')
  for (const chip of chips.match(/'[^']+'/g) ?? []) assert.doesNotMatch(chip, /^'I (prefer|always|never|want)/, chip)
})
