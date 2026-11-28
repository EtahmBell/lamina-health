/**
 * Active physician-agent network pass (Part H-U): Ask the Network, the
 * Ask Their Agent drawer, Colleagues row actions, and Feed-focus
 * navigation. No new top-level navigation item, no Feed redesign.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const api = readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8')
const networkQuery = readFileSync(new URL('../src/NetworkQuery.tsx', import.meta.url), 'utf8')
const physicianNetwork = readFileSync(new URL('../src/PhysicianNetwork.tsx', import.meta.url), 'utf8')
const engagement = readFileSync(new URL('../src/Engagement.tsx', import.meta.url), 'utf8')
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')

const slice = (source, from, to) => source.slice(source.indexOf(from), source.indexOf(to))

test('the API client calls one narrow, structured Ask the Network endpoint -- never an arbitrary prose response', () => {
  assert.match(api, /export const askNetwork = \(question: string, patientId\?: string, perspective: DemoPhysicianPerspective = 'lucy'\) => request<AskNetworkResult>\('\/api\/workspace\/network\/ask'/)
  assert.match(api, /physician_agents: NetworkPhysicianAgentMatch\[\]/)
  assert.match(api, /broadcasts: NetworkBroadcastMatch\[\]/)
  assert.match(api, /routing: NetworkRoutingEvidence \| null/)
})

test('Ask the Network never invents a magic numeric physician score', () => {
  assert.doesNotMatch(networkQuery, /score|Score/, 'no physician-score concept anywhere in this surface')
})

test('patient context is optional and explicitly scoped -- "None" by default, with the purpose-bound disclosure only once a patient is selected', () => {
  assert.match(networkQuery, /<option value="">None<\/option>/)
  assert.match(networkQuery, /Only information relevant to this question is used to consult physician agents\./)
})

test('a physician-agent result offers a neutral Ask agent and View profile, never a dead/fabricated action', () => {
  const card = slice(networkQuery, 'function PhysicianAgentResultCard', 'export function AskNetworkCard')
  assert.match(card, /\{personaId && <button type="button" className="text-button" onClick=\{\(\) => onAskAgent\(match\)\}>Ask agent →<\/button>\}/)
  assert.match(card, /onClick=\{\(\) => navigate\(networkProfilePath\(perspective, personaId\)\)\}>View profile/)
  assert.doesNotMatch(networkQuery, /Ask her\/his agent/)
})

test('Ask Their Agent reuses a right-side drawer, never navigating away from the page', () => {
  const modal = slice(engagement, 'export function NetworkAskAgentModal', 'return <ModalPortal>')
  assert.match(engagement, /className="post-flow-overlay drawer-overlay"/)
  assert.match(engagement, /className="post-flow-dialog network-ask-agent-dialog drawer-dialog"/)
})

test('the drawer shows a restrained "Grounded in" list and never hidden chain-of-thought', () => {
  const modal = slice(engagement, 'export function NetworkAskAgentModal', 'export function NetworkPhysicianProfilePage')
  assert.match(modal, /groundedIn && groundedIn\.length > 0/)
  assert.match(modal, /<p className="section-label">Grounded in<\/p>/)
  assert.doesNotMatch(engagement, /chain.of.thought|reasoning_trace|scratchpad/i)
})

test('no new top-level navigation item was introduced for this pass', () => {
  const navItemsBlock = slice(app, 'const navItems = [', ']')
  assert.doesNotMatch(navItemsBlock, /ask-the-network|Ask the Network/i)
})
