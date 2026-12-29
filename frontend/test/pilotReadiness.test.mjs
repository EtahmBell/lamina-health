import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { lifecycleLine, readyAnywayLine, readyCheck } from '../src/pilotState.ts'

/* Step 18: readiness review and physician-approved activation (frontend).
 * ux-agent: the Readiness page is gone; its content is Your agent → Capabilities (one card per
 * capability with an Off / Shadow / On switch) and each card's Details pop-up, in plain words. */

const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
const agent = source('quiet/AgentPages.tsx')
const capabilities = agent.slice(agent.indexOf('function CapabilitiesTab'), agent.indexOf('/* ================================================================== Public agent */'))
const details = agent.slice(agent.indexOf('function CapabilityDetails'), agent.indexOf('type Flag ='))
const referralSrc = ['quiet/ReferralPage.tsx', 'quiet/referralView.ts', 'quiet/referralParts.tsx', 'quiet/NextStep.tsx'].map((name) => source(name)).join('\n')
const api = source('pilotApi.ts')
const slice = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined)

test('the review speaks in raw counts and never shows a score or accuracy', () => {
  assert.doesNotMatch(capabilities, /accuracy|confident|smart|quality score/i)
  // Raw counts per dimension ("priority 8 of 10"), never a score; the old "Since your current rules / All time"
  // toggle is gone (agent_mockups 13): Details reads the current rules only.
  assert.match(details, /`\$\{DIMENSION_WORDS\[dimension\]\} \$\{tally\.agreed\} of \$\{tally\.of\}`/)
  assert.doesNotMatch(details, /score|accuracy|%/)
  assert.doesNotMatch(details, /All time|Since your current rules/)
  assert.doesNotMatch(capabilities, /<table/, 'no tables on the page (ux-agent)')
  assert.doesNotMatch(details, /<table|className="ref-why"|agent-plain-list/, 'no tables or bullet lists in Details')
})

test('turning a capability on needs an explicit confirmation that restates the change', () => {
  assert.match(capabilities, /\{confirming\.confirm_text\}/)
  assert.match(capabilities, /setCapabilityState\(confirming\.key, \{ state: 'active', confirm: true \}\)/)
  // On is locked until the existing eligibility rules allow it (or it is always available) and within the practice limit.
  assert.match(capabilities, /const onLocked = cap\.key === TRIAGE_KEY \|\| !\(cap\.eligibility\?\.eligible \|\| cap\.eligibility\?\.always_available\)/)
  assert.match(capabilities, /const lockedOn = onLocked && cap\.state !== 'active'/)
  assert.match(capabilities, /const locked = state === 'active' && lockedOn/)
  // A locked On stays focusable (aria-disabled) and shows why on hover, focus or tap; a click never turns it on.
  assert.match(capabilities, /aria-disabled=\{locked \|\| undefined\}/)
  assert.match(capabilities, /onClick=\{\(\) => \{ if \(locked\) setTipFor\(/)
  assert.match(capabilities, /if \(state === 'active'\) \{ setConfirming\(cap\); return \}/, 'On never turns on in one click')
  // One Small line on the page; the full explanation behind the "?".
  assert.match(capabilities, /Off does nothing · Shadow works quietly so \{who3\} can compare · On is earned per referral type\./)
  assert.match(capabilities, /Off: does nothing\. Shadow: works quietly so \$\{who3\} can compare\. On: does the work for real, for a person to check\./)
  assert.match(capabilities, /<HelpTip text=\{explainer\} label="About Off, Shadow and On" \/>/)
})

test('a capability with no On behaviour in the pilot (triage) says so instead of inventing one', () => {
  assert.match(capabilities, /Not available in the pilot yet: triage always stays a suggestion\./)
  assert.match(capabilities, /\(cap\.key === TRIAGE_KEY && state !== 'shadow' && !locked\)/, 'its Off is disabled (its On is locked)')
})

test('what is left before On uses the existing thresholds (never new ones)', () => {
  assert.match(capabilities, /On unlocks after \$\{settings\.min_shadow_days\} days in shadow and \$\{settings\.min_decided\} decided referrals, for each referral type with at least \$\{settings\.min_per_type\}\./)
  assert.match(capabilities, /`\$\{name\}: \$\{row\.decided\} of \$\{settings\?\.min_per_type\}`/)
  assert.match(capabilities, /cap\.eligibility\.reasons\.join\('\. '\)/)
})

test('the boundary is shown: always yours, and coming later without controls', () => {
  const always = slice(capabilities, "<summary>{physician ? 'Always yours'", '</details>')
  assert.match(always, /Coming later \(not available yet\)/)
  assert.doesNotMatch(always, /<button|<select|<input/, 'no fake controls')
})

test('staff get a read-only view with no working controls', () => {
  assert.match(capabilities, /\{!physician \? <span className="agent-cap-state">/, 'staff read the mode; no switch')
  assert.match(capabilities, /only \{doctor\} can change these/)
  assert.match(capabilities, /\{physician && <button type="button" className="qs-button" disabled=\{busy\} onClick=\{\(\) => void act\(\(\) => acknowledgeCapabilityNotice\(notice\.id\)\)\}>Got it<\/button>\}/)
})

test('only a physician can mark a flag serious; anyone can flag a draft as wrong', () => {
  const flag = slice(referralSrc, 'export function AgentItemFlag', 'export function InformationRequestPanel')
  assert.match(flag, /Flag this draft as wrong/)
  assert.match(flag, /\{physician && <label className="pilot-check"><input type="checkbox" checked=\{serious\}/)
})

test('authenticated activation calls sit outside the public (no-account) section', () => {
  const publicSection = slice(api, '/* ------------------------------------------------- public (no account needed) */')
  assert.doesNotMatch(publicSection, /activation/)
})

test('lifecycle line says when the agent is partly active, for staff too', () => {
  const staff = { physician: false, doctor: 'Dr. A' }
  assert.equal(lifecycleLine({ state: 'shadow', label: 'Shadow mode — your agent recommends; you and your staff decide.', capabilities_line: 'Partly active · 1 capability on' }, staff),
    'Partly active · 1 capability on — Dr. A’s agent prepares drafts for review; Dr. A decides.')
  assert.equal(lifecycleLine({ state: 'shadow', label: 'Shadow mode — your agent recommends; you and your staff decide.', capabilities_line: null }, staff),
    'Shadow mode — Dr. A’s agent recommends; Dr. A decides. Staff handle intake and paperwork.')
})

/* Step 18 decisions, as they now read in Details */

test('Details (lighter): status and Turn on first, will / won’t, the three latest drafts, a one-line footnote', () => {
  const order = ['agent-details-status', 'agent-details-pair', 'What it would have drafted', "'stays' : 'stay'} in shadow until"]
  const at = order.map((marker) => details.indexOf(marker))
  assert.ok(at.every((value, index) => value > 0 && (index === 0 || value > at[index - 1])), `order: ${at}`)
  assert.match(details, /\{onTurnOn && <button type="button" className="calm-pill primary" onClick=\{onTurnOn\}>Turn on<\/button>\}/)
  assert.match(details, /examples\.slice\(0, 3\)/)
  assert.match(details, /`Show \$\{examples\.length - 3\} more`/)
  // "None were sent" once, never on every row.
  assert.equal(details.match(/None were sent/g)?.length, 1)
  assert.doesNotMatch(details, /not sent/)
  // Where it differed lives on Overview (the window of the last 20 decisions); Details links there.
  assert.match(details, /navigate\(`\$\{pilotPaths\.agent\}\?where=1`\)/)
})

test('"possible fit" referrals declined or redirected are said plainly not to count (no "a closer look" list)', () => {
  assert.match(details, /“Possible fit” referrals you declined or redirected aren’t counted\./)
  assert.doesNotMatch(agent, /a closer look/i)
})

test('notices the physician did not cause are acknowledged explicitly', () => {
  assert.match(capabilities, /acknowledgeCapabilityNotice\(notice\.id\)/)
  assert.match(capabilities, />Got it</)
})

test('who made the last change is shown in Details', () => {
  assert.match(details, /Last changed\{cap\.updated_by_name \? ` by \$\{cap\.updated_by_name\}` : ''\}/)
})

test('"Ready" with required items open needs a confirmation naming all of them', () => {
  // The Ready pop-up lives in the shared Next step kit (quiet/NextStep.tsx).
  assert.match(referralSrc, /Still missing:<\/strong> \{open\.missing\.join\(', '\)\}/)
  assert.match(referralSrc, /Received, not verified:<\/strong> \{open\.unverified\.join\(', '\)\}/)
  assert.match(referralSrc, /disabled=\{busy \|\| \(open\.all\.length > 0 && !anyway\)\}/)
  assert.match(referralSrc, /onConfirm\(note, open\.all\.length \? open\.all : undefined\)/)
  assert.match(referralSrc, /markReferralReady\(detail\.referral\.id, note, confirm\)/)
  assert.match(referralSrc, /case 'referral_marked_ready': return `\$\{pick\('You marked it ready', 'Marked ready'\)\} for \$\{doctor\}\$\{summary \?/)
})

test('the ready check splits still missing from received but not verified', () => {
  const check = readyCheck([
    { label: 'Recent HbA1c', required: true, state: 'missing' },
    { label: 'Renal function', required: true, state: 'sender_reported' },
    { label: 'Thyroid ultrasound', required: true, state: 'proposed_from_document' },
    { label: 'TSH', required: true, state: 'satisfied' },
    { label: 'Photos', required: false, state: 'optional_missing' },
  ])
  assert.deepEqual(check, { missing: ['Recent HbA1c'], unverified: ['Renal function', 'Thyroid ultrasound'], all: ['Recent HbA1c', 'Renal function', 'Thyroid ultrasound'] })
  assert.equal(readyAnywayLine(check, 'Dr. Testwell'),
    'Mark ready anyway — Dr. Testwell will see that Recent HbA1c is still missing and Renal function, Thyroid ultrasound were received but not verified')
  assert.equal(readyAnywayLine(readyCheck([{ label: 'TSH', required: true, state: 'sender_reported' }]), 'Dr. X'),
    'Mark ready anyway — Dr. X will see that TSH was received but not verified')
})

test('resolving a flag takes a note; blocking flags say so', () => {
  assert.match(api, /resolveAgentFlag = \(flagId: string, note: string\).*json\(\{ note \}\)/)
  const row = slice(agent, 'function FlagRow', '/* ================================================================== Public agent */')
  assert.match(row, /const resolvable = physician && !flag\.resolved_at && \(flag\.serious \|\| flag\.blocking\)/)
  assert.match(row, /What did you find\?/)
  assert.match(row, /disabled=\{busy \|\| !note\.trim\(\)\}>Resolve flag</)
  assert.match(details, /Resolve each flag with a short note before this can be turned back on\./)
})

test('one stage phrase; an agent draft says who drafted it', () => {
  // ux-agent: the referral page shows the shared phase words ("Staff still checking").
  assert.match(referralSrc, /const stage = \(phase\?\.label \?\? referral\.status\) \+ \(partialIn && phase\?\.key === 'waiting_office' \? ' · partial reply in' : ''\)/)
  assert.doesNotMatch(referralSrc, /Your decision · staff still checking/)
  assert.match(source('pilotState.ts'), /Information request drafted by \$\{event\.actor_name \?\? 'the agent'\} \(not sent\)/)
})
