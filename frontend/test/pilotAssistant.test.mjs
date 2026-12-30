import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
const quiet = (name) => readFileSync(new URL(`../src/quiet/${name}`, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
import { dockMessagesFrom, setReferralPrefill, takeReferralPrefill } from '../src/pilotState.ts'
import { notifyPilotDataChanged, pilotDataVersion, subscribePilotData } from '../src/pilotSync.ts'

/* Step 15: the persistent conversational practice agent. The model interprets and
 * prepares; the backend controls; the browser only renders and relays human clicks. */

const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
const pilot = source('Pilot.tsx')
const ui = source('pilotUi.tsx')
const api = source('pilotApi.ts')
const slice = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined)

test('the conversation talks to the assistant endpoint, not the teaching endpoint', () => {
  // Calm pass: the panel and the /me/ask deep link share one thread (quiet/conversation.tsx).
  const convo = quiet('conversation.tsx')
  assert.match(convo, /sendAssistantMessage\(text, about\?\.referralId \?\? null, page\)/)
  assert.doesNotMatch(convo + quiet('ConversationPanel.tsx') + quiet('ConversationPage.tsx'), /teachAgent/, 'ordinary chat is never sent straight to teaching')
  assert.match(convo, /getAssistant\(\)\.then/, 'history comes from the server')
  assert.match(api, /'\/api\/me\/practice\/assistant\/messages'/)
})

test('cards only act on a human click, through existing endpoints', () => {
  const convo = quiet('conversation.tsx')
  const action = slice(convo, 'function ActionCard', 'function ProposalCard')
  assert.match(action, /requestInformation\(execute\.referral_id, execute\.items, ''\)/)
  assert.match(action, /escalateReferral\(execute\.referral_id, ''\)/)
  assert.match(action, /setReferralPrefill\(execute\.draft\); navigate\(pilotPaths\.newReferral\)/)
  for (const forbidden of ['decideReferral', 'sendInformationRequest', 'approveTriage', 'confirmProposal', 'updatePractice']) {
    assert.ok(!action.includes(forbidden), `an action card never calls ${forbidden}`)
  }
  assert.match(action, /onClick=\{\(\) => void run\(\)\}/)
  // A proposed change is confirmed only by the physician's click (the existing proposal flow).
  const proposal = slice(convo, 'function ProposalCard', 'export function FollowUp')
  assert.match(proposal, /onClick=\{\(\) => void decide\(true\)\}/)
  assert.doesNotMatch(convo, /useEffect\([^)]*(run|decide)\(/)
  assert.doesNotMatch(convo, /decideReferral|sendInformationRequest/)
})

test('the dock keeps the demo chat markup and stores nothing in the browser but its open/closed state', () => {
  const dock = slice(ui, 'export function AgentDock', "/** My Agent Overview")
  for (const cls of ['agent-dock', 'agent-dock-head', 'agent-dock-body', 'agent-msg agent', 'agent-msg me', 'agent-msg-card', 'agent-btn', 'agent-dock-input', 'agent-typing']) assert.ok(dock.includes(cls), cls)
  for (const forbidden of ['localStorage', 'sessionStorage', 'indexedDB']) assert.ok(!ui.includes(forbidden), forbidden)
  // Run 5: the panel remembers open/closed, and only that, via agentScope.tsx ('open' | 'closed').
  const scope = source('agentScope.tsx')
  assert.equal((scope.match(/localStorage/g) ?? []).length, 2)
  assert.match(scope, /setItem\(key, open \? 'open' : 'closed'\)/)
  assert.doesNotMatch(scope, /sessionStorage|indexedDB/)
})

test('an agent referral draft prefills the form exactly once', () => {
  setReferralPrefill({ patient_name: 'Jordan Sample', patient_dob: '1981-03-04', referral_type: 'Diabetes management', reason: 'A1c rising', sender_name: '' })
  assert.deepEqual(takeReferralPrefill(), { patientName: 'Jordan Sample', patientDob: '1981-03-04', referralType: 'Diabetes management', reason: 'A1c rising' })
  assert.equal(takeReferralPrefill(), null, 'taken once')
  setReferralPrefill({ patient_dob: 'March 4' })
  assert.deepEqual(takeReferralPrefill(), {}, 'invalid dates are dropped, not guessed')
  assert.match(pilot, /useState<ReferralForm>\(\(\) => \(\{ \.\.\.emptyReferralForm\(\), \.\.\.\(takeReferralPrefill\(\) \?\? \{\}\) \}\)\)/)
})

test('stored history maps to dock messages without reinterpretation', () => {
  const card = { label: 'L', detail: 'D', action: 'Open', path: '/me/patients' }
  assert.deepEqual(dockMessagesFrom([
    { id: 'm1', role: 'user', text: 'Hello', reply: null },
    { id: 'm2', role: 'agent', text: 'Hi', reply: { paragraphs: ['Hi.'], cards: [card] } },
    { id: 'm3', role: 'agent', text: 'Fallback text', reply: null },
  ]), [
    { id: 'm1', role: 'physician', text: 'Hello' },
    { id: 'm2', role: 'agent', reply: { paragraphs: ['Hi.'], cards: [card] } },
    { id: 'm3', role: 'agent', reply: { paragraphs: ['Fallback text'] } },
  ])
})


/* ------------------------------------------- follow-up: reactive state + patient context */

test('one invalidation signal: every successful pilot write notifies, reads never do', () => {
  const wrapper = slice(api, 'async function apiRequest<T>', 'const json =')
  assert.match(wrapper, /const result = await baseApiRequest<T>\(path, init\)/)
  assert.match(wrapper, /if \(init\?\.method && init\.method\.toUpperCase\(\) !== 'GET'\) notifyPilotDataChanged\(\)/)
  assert.ok(wrapper.indexOf('await baseApiRequest') < wrapper.indexOf('notifyPilotDataChanged'), 'only after the write succeeded')
  assert.match(slice(api, 'export async function uploadReferralDocument', 'export async function openReferralDocument'), /notifyPilotDataChanged\(\)/)
  assert.doesNotMatch(source('pilotSync.ts'), /localStorage|sessionStorage|indexedDB/)
})

test('the sync module notifies subscribers and bumps the version', () => {
  const before = pilotDataVersion()
  let calls = 0
  const off = subscribePilotData(() => { calls += 1 })
  notifyPilotDataChanged()
  notifyPilotDataChanged()
  off()
  notifyPilotDataChanged()
  assert.equal(calls, 2, 'unsubscribed listeners stop')
  assert.equal(pilotDataVersion(), before + 3)
})

test('Home, Patients, Activity, referral detail, Your Agent, Network and the top bar re-read on change', () => {
  // Home's reads live in homeParts.tsx (useNeeds), shared with the full Needs-you list.
  for (const name of ['homeParts.tsx', 'PatientsPage.tsx', 'ActivityPage.tsx']) assert.match(quiet(name), /useOnPilotDataChange\(load\)/, name)
  assert.match(quiet('QuietShell.tsx'), /useOnPilotDataChange\(loadCounts\)/)
  assert.match(quiet('ReferralPage.tsx'), /useOnPilotDataChange\(\(\) => void load\(\)\)/)
  // ux-agent: each Your agent tab re-reads its own data on change.
  assert.ok((quiet('AgentPages.tsx').match(/useOnPilotDataChange\(load\)/g) ?? []).length >= 4, 'Your agent tabs')
  assert.match(source('PilotNetwork.tsx'), /useOnPilotDataChange\(load\)/)
})

test('cards render the backend state; resolved cards offer no action and history never re-executes', () => {
  const dock = slice(ui, 'export function AgentDock', "/** My Agent Overview")
  assert.match(ui, /const ACTIONABLE = new Set\(\[undefined, 'ready', 'pending'\]\)/)
  assert.match(dock, /resolved \|\| local === 'done'\s*\? \(card\.path && card\.state !== 'unavailable'/)
  assert.match(dock, /\(card\.state_label \?\? card\.detail\)/)
  // History loading only reads and renders; runCard is reachable from onClick alone.
  const history = slice(dock, 'const loadedKey', 'useEffect(() => { const body')
  assert.doesNotMatch(history, /runCard|onCard/)
  assert.equal((dock.match(/runCard\(/g) ?? []).length, 1, 'called once: from the button')
})

test('the referral page asks about this patient by default, through the one conversation', () => {
  const detail = quiet('ReferralPage.tsx')
  // Calm pass: the one ask bar (in the shell) asks about this patient while the page is open.
  assert.match(detail, /<AskScopeFor page="referral"/)
  assert.match(detail, /subject=\{\{ referralId: referral\.id, patientName: patientName\(referral\.patient\.name\), referralType: referral\.referral_type \}\}/)
  // Suggestions follow the referral's state: closed referrals don't offer "what's missing".
  assert.match(detail, /chips=\{closed \? \['Summarize what happened\.', 'Why this recommendation\?'\]/)
  // One conversation: only the conversation view sends; no page has its own chat.
  for (const text of [pilot, detail]) assert.doesNotMatch(text, /sendAssistantMessage|<AgentDock /)
  assert.equal((api.match(/\/api\/me\/practice\/assistant/g) ?? []).length, 4, 'history, messages, clear, recent')
})
