import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
const quiet = (name) => readFileSync(new URL(`../src/quiet/${name}`, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
import { turnsForReferral } from '../src/pilotState.ts'

/* Workflow-audit UX fixes: each test pins one behavior found while walking the real pilot
 * flows (empty practice, missing information, referral-scoped agent, dev outbox). */

const pilot = readFileSync(new URL('../src/Pilot.tsx', import.meta.url), 'utf8')
const referralSrc = ['quiet/ReferralPage.tsx', 'quiet/referralView.ts', 'quiet/referralParts.tsx'].map((name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')).join('\n')
const slice = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined)

test('a referral dock shows only turns asked from that referral, never another patient', () => {
  const messages = [
    { id: '1', role: 'user', context_referral_id: 'ref_alpha' },
    { id: '2', role: 'agent' },
    { id: '3', role: 'user', context_referral_id: null },
    { id: '4', role: 'agent' },
    { id: '5', role: 'user', context_referral_id: 'ref_gamma' },
    { id: '6', role: 'agent' },
  ]
  assert.deepEqual(turnsForReferral(messages, 'ref_gamma').map((m) => m.id), ['5', '6'])
  assert.deepEqual(turnsForReferral(messages, 'ref_alpha').map((m) => m.id), ['1', '2'])
  assert.deepEqual(turnsForReferral(messages, 'ref_none'), [])
  // UX rehaul: ONE conversation; each question shows where it was asked ("Looking at: …"), and a
  // scoped question sends only the on-screen referral id (re-validated server-side).
  const convo = quiet('conversation.tsx')
  assert.match(convo, /Looking at: \{contextOf\(turn\)\}/)
  assert.match(convo, /sendAssistantMessage\(text, about\?\.referralId \?\? null, page\)/)
})

test('an empty practice is told plainly that rules come first', () => {
  const home = quiet('homeParts.tsx')
  assert.match(home, /Teach Lamina your referral criteria/)
  assert.match(home, /Until you add a rule I can record referrals but can’t judge fit or completeness\./)
  // With nothing to do, Home says so plainly (never "prepared what I can" over an empty list).
  assert.match(quiet('homeList.ts'), /Nothing needs you right now\./, 'the narrative (built from the same list) says so')
  assert.doesNotMatch(home + quiet('HomePage.tsx'), /I’ve prepared what I can/)
})

test('an open request changes the next-step heading and hides a second "Request information"', () => {
  const detail = referralSrc
  // The headings come from ONE server-side standing (backend/pilot/standing.py) shared with Home
  // and Patients, so heading, status and queue text can't disagree.
  const standing = readFileSync(new URL('../../backend/pilot/standing.py', import.meta.url), 'utf8')
  assert.match(standing, /"Review and send the information request"/)
  assert.match(standing, /"Waiting on the referring office"/)
  assert.match(detail, /const standing = detail\.standing/)
  // ux-referral: with a request prepared, the task is to send it; "Prepare a request" is offered only without one.
  assert.match(detail, /if \(draft\) \{[\s\S]*?question: `Send the request to \$\{office\}`[\s\S]*?label: 'Prepare a request'/)
  assert.match(detail, /unspecified: 'visit type not set'/)
})

test('the dev outbox never reads as if the referring office was emailed', () => {
  const sentVia = slice(referralSrc, 'const sentViaText', 'function InformationRequestPanel')
  assert.match(sentVia, /local test outbox, not delivered to anyone/)
  assert.doesNotMatch(slice(referralSrc, 'export function InformationRequestPanel'), /via \$\{request\.sent_via\}/)
})

test('pilot pages are titled Lamina, not the demo product name', () => {
  assert.match(slice(pilot, 'export function PilotApp', 'function PilotGate'), /document\.title = 'Lamina'/)
})
