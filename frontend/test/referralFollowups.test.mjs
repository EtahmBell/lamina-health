/* Referral follow-ups: the agent's line (every template, staff wording, no tail), the Visit fact's states, the
 * scheduling hand-off and its true-stage wording, the sticky left column and Colleagues' dividers.
 * Synthetic data only. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { setPracticeTimeZone } from '../src/quiet/dates.ts'
import { stageOf } from '../src/quiet/activity.ts'
import { nextStepModel } from '../src/quiet/referralView.ts'
import { agentLine, calendarWords, defaultVisitType, officeWords, visitChip, visitTime, visitWhen } from '../src/quiet/visit.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
setPracticeTimeZone('America/Los_Angeles')
const NOW = new Date('2026-12-30T20:00:00Z') // noon, Dec 30, in Los Angeles
const PHYSICIAN = { physician: true, doctor: 'Dr. Saruhashi' }
const STAFF = { physician: false, doctor: 'Dr. Saruhashi' }

const recommendation = (extra = {}) => ({ fit: 'strong', requires_physician: false, conflicts: [], missing_items: [], requirements: [], suggested_modality: 'in_person', ...extra })
const detail = (referral = {}, extra = {}) => ({
  referral: { id: 'r1', status: 'ready_for_review', referral_type: 'Diabetes management', reason: 'HbA1c rising.', patient: { name: 'Example Patient (Synthetic)' },
    sender: { name: 'Dr. Mina Cha', practice: 'Cha Family Medicine' }, handoff: null, disposition: null, documents: [], received_at: '2026-12-28T17:00:00Z', ...referral },
  recommendation: recommendation(), standing: { complete: true, no_requirements: false, open_items: [], unverified_items: [] },
  history: [], information_requests: [], correction_conflicts: [], phase: { key: 'ready', owner: 'you', label: 'Ready for your decision', needs_you: true },
  allowed_actions: [], has_staff: true, visit: null, scheduler: 'Front desk', ...extra,
})
const visit = (extra = {}) => ({ id: 'v1', referral_id: 'r1', status: 'requested', when: 'specific', requested_time: '2027-01-04T18:00:00Z', window: null, window_start: null,
  window_end: null, visit_type: 'in_person', note: null, requested_by: 'user:a', requested_by_name: 'Dr. Lucy Saruhashi', requested_at: '2026-12-30T17:00:00Z',
  sent_to: 'Front desk', confirmed_time: null, outcome_by_name: null, outcome_at: null, outcome_note: null, ...extra })
const accepted = (extra = {}) => detail({ status: 'accepted', disposition: { decision: 'accept', reason: null, redirect_to: null, at: '2026-12-29T19:00:00Z' } },
  { phase: { key: 'accepted', owner: 'none', label: 'Accepted', needs_you: false }, ...extra })
const markedReady = { handoff: { kind: 'ready', note: null, by: 'user:c', role: 'staff', at: '2026-12-30T16:00:00Z' } }
const readyEvent = [{ event_type: 'referral_marked_ready', actor: 'user:c', actor_name: 'Front desk', actor_is_you: false, autonomy: 'human', metadata: {}, created_at: '2026-12-30T16:00:00Z' }]

// ------------------------------------------------------------------ the agent's line: every template

test('agent line: ready and checklist complete -- the rules by subject, and who marked it ready (only if that event exists)', () => {
  assert.equal(agentLine(detail(markedReady, { history: readyEvent }), PHYSICIAN, NOW),
    'I checked it against your diabetes rules: everything’s in, and Front desk marked it ready.')
  // No marked-ready event recorded: never claims it.
  assert.equal(agentLine(detail(markedReady), PHYSICIAN, NOW), 'I checked it against your diabetes rules: everything’s in.')
  assert.equal(agentLine(detail(), PHYSICIAN, NOW), 'I checked it against your diabetes rules: everything’s in.')
})

test('agent line: ready but one thing differs from usual', () => {
  assert.equal(agentLine(detail({}, { recommendation: recommendation({ fit: 'possible' }) }), PHYSICIAN, NOW),
    'I checked it against your rules; one thing differs from what you usually do. See Why.')
  assert.equal(agentLine(detail({}, { recommendation: recommendation({ conflicts: [{ kind: 'layer', referral_type: 'Diabetes management' }] }) }), PHYSICIAN, NOW),
    'I checked it against your rules; one thing differs from what you usually do. See Why.')
})

test('agent line: a fit question', () => {
  assert.equal(agentLine(detail({}, { recommendation: recommendation({ fit: 'unknown', requires_physician: true }), standing: { complete: false, open_items: [] } }), PHYSICIAN, NOW),
    'Your rules don’t clearly cover this one, so I brought it to you.')
})

test('agent line: waiting on items -- only once a request was SENT, with the office and the day it was asked', () => {
  const sent = { id: 'q1', status: 'sent', sent_at: '2026-12-29T18:00:00Z', items: [{ label: 'HbA1c', key: 'recent_a1c' }] }
  const waiting = detail({ status: 'needs_information' }, { information_requests: [sent], standing: { complete: false, open_items: ['HbA1c'] }, phase: { key: 'waiting_office', owner: 'office', needs_you: false } })
  assert.equal(agentLine(waiting, PHYSICIAN, NOW), 'I’m waiting on 1 item from Dr. Cha’s office; I asked yesterday.')
  // A draft (prepared, not sent) is never "asked".
  const draft = { ...waiting, information_requests: [{ ...sent, status: 'draft', sent_at: null }] }
  assert.doesNotMatch(agentLine(draft, PHYSICIAN, NOW) ?? '', /asked|waiting on/)
  assert.equal(agentLine({ ...waiting, information_requests: [{ ...sent, sent_at: '2026-12-22T18:00:00Z' }], standing: { complete: false, open_items: ['HbA1c', 'eGFR'] } }, PHYSICIAN, NOW),
    'I’m waiting on 2 items from Dr. Cha’s office; I asked Dec 22.')
})

test('agent line: a correction a newer rule disagrees with', () => {
  const conflict = { field: 'suggested_priority', corrected_value: 'soon', rule_value: 'routine', corrected_by_you: true, corrected_by_name: 'Dr. Lucy Saruhashi' }
  assert.equal(agentLine(detail({}, { correction_conflicts: [conflict] }), PHYSICIAN, NOW), 'This is here because your correction differs from a newer rule.')
})

test('agent line: accepted -- not scheduled, requested (not confirmed), confirmed, sent back', () => {
  assert.equal(agentLine(accepted(), PHYSICIAN, NOW), 'You accepted it yesterday. Scheduling hasn’t been set yet.')
  assert.equal(agentLine(accepted({ referral: { ...accepted().referral, disposition: { at: '2026-12-22T19:00:00Z' } } }), PHYSICIAN, NOW), 'You accepted it Dec 22. Scheduling hasn’t been set yet.')
  assert.equal(agentLine(accepted({ visit: visit() }), PHYSICIAN, NOW), 'I sent your visit request to Front desk. They haven’t confirmed yet.')
  assert.equal(agentLine(accepted({ visit: visit({ status: 'confirmed', confirmed_time: '2027-01-04T18:00:00Z', outcome_by_name: 'Front desk', outcome_at: '2026-12-30T19:00:00Z' }) }), PHYSICIAN, NOW),
    'The visit is Jan 4 at 10:00 AM. I’ll flag anything new before then.')
  assert.equal(agentLine(accepted({ visit: visit({ status: 'returned', outcome_by_name: 'Front desk', outcome_note: 'No clinic that day' }) }), PHYSICIAN, NOW),
    'Front desk sent your visit request back: “No clinic that day.”')
})

test('agent line: nothing pending', () => {
  assert.equal(agentLine(detail({ status: 'triaged' }, { standing: { complete: false, open_items: [] }, phase: { key: 'nothing', owner: 'none', needs_you: false } }), PHYSICIAN, NOW),
    'Nothing needs you here. I’m keeping an eye out for updates.')
})

test('agent line: staff read “Dr. Saruhashi’s agent”, never “I”', () => {
  const lines = [
    agentLine(detail(markedReady, { history: readyEvent.map((event) => ({ ...event, actor_is_you: true })) }), STAFF, NOW),
    agentLine(detail({}, { recommendation: recommendation({ fit: 'possible' }) }), STAFF, NOW),
    agentLine(detail({}, { recommendation: recommendation({ fit: 'unknown', requires_physician: true }), standing: { complete: false, open_items: [] } }), STAFF, NOW),
    agentLine(accepted({ visit: visit() }), STAFF, NOW),
    agentLine(accepted({ visit: visit({ status: 'confirmed', confirmed_time: '2027-01-04T18:00:00Z' }) }), STAFF, NOW),
    agentLine(accepted(), STAFF, NOW),
  ]
  assert.equal(lines[0], 'Dr. Saruhashi’s agent checked it against Dr. Saruhashi’s diabetes rules: everything’s in, and you marked it ready.')
  assert.equal(lines[3], 'Dr. Saruhashi’s agent sent the visit request to you. It isn’t confirmed yet.')
  assert.equal(lines[4], 'The visit is Jan 4 at 10:00 AM. Dr. Saruhashi’s agent will flag anything new before then.')
  assert.equal(lines[5], 'Dr. Saruhashi accepted it yesterday. Scheduling hasn’t been set yet.')
  for (const line of lines) {
    assert.ok(line, 'a line for staff too')
    assert.doesNotMatch(line, /\bI\b|\bI’|\byour\b/, line)
  }
})

test('agent line: no template fits, no tail (declined, redirected, an open referral nothing describes)', () => {
  assert.equal(agentLine(detail({ status: 'declined' }), PHYSICIAN, NOW), null)
  assert.equal(agentLine(detail({ status: 'redirected' }), PHYSICIAN, NOW), null)
  assert.equal(agentLine(detail({ status: 'needs_review' }, { standing: { complete: false, open_items: ['HbA1c'] } }), PHYSICIAN, NOW), null)
  assert.equal(agentLine(detail({}, { standing: { complete: true, no_requirements: true, open_items: [] } }), PHYSICIAN, NOW), null, 'no rules to have checked against')
})

test('true stage: no line says sent, confirmed or marked without its event', () => {
  // Requested is never "confirmed"; accepted without a request never says "sent".
  assert.doesNotMatch(agentLine(accepted({ visit: visit() }), PHYSICIAN, NOW), /The visit is|confirmed it/)
  assert.doesNotMatch(agentLine(accepted(), PHYSICIAN, NOW), /sent|confirmed/)
  const confirmedWithoutTime = agentLine(accepted({ visit: visit({ status: 'confirmed', confirmed_time: null }) }), PHYSICIAN, NOW)
  assert.doesNotMatch(confirmedWithoutTime ?? '', /The visit is/)
})

test('the office in words: “Dr. Cha’s office”, else the practice, else “the referring office”', () => {
  assert.equal(officeWords({ name: 'Dr. Mina Cha', practice: 'Cha Family Medicine' }), 'Dr. Cha’s office')
  assert.equal(officeWords({ name: 'Dr. Pat Rivera (Fictional)', practice: null }), 'Dr. Rivera’s office')
  assert.equal(officeWords({ name: 'Intake team', practice: 'Rivera Family Medicine' }), 'Rivera Family Medicine')
  assert.equal(officeWords({ name: 'Intake team', practice: null }), 'the referring office')
})

// ------------------------------------------------------------------ the Visit fact

test('Visit fact: Not set before a decision, Schedule once accepted, Requested (not confirmed), confirmed, none when declined', () => {
  assert.deepEqual(visitChip(detail(), PHYSICIAN, NOW), { kind: 'unset', text: 'Not set', tip: 'You can schedule after you accept.' })
  assert.equal(visitChip(detail(), STAFF, NOW).tip, 'Dr. Saruhashi can schedule after accepting.')
  assert.deepEqual(visitChip(accepted(), PHYSICIAN, NOW), { kind: 'schedule', text: 'Schedule' })
  assert.equal(visitChip(accepted(), STAFF, NOW).kind, 'unset', 'staff never ask for a visit')
  assert.deepEqual(visitChip(accepted({ visit: visit() }), PHYSICIAN, NOW),
    { kind: 'requested', text: 'Requested Jan 4, 10:00 AM', tip: 'Sent to Front desk · not confirmed yet' })
  assert.equal(visitChip(accepted({ visit: visit({ when: 'window', window: 'within_2_weeks', requested_time: null }) }), PHYSICIAN, NOW).text, 'Requested within 2 weeks')
  assert.deepEqual(visitChip(accepted({ visit: visit({ status: 'confirmed', confirmed_time: '2027-01-04T18:00:00Z', outcome_by_name: 'Front desk', outcome_at: '2026-12-30T19:00:00Z' }) }), PHYSICIAN, NOW),
    { kind: 'confirmed', text: 'Jan 4, 10:00 AM', tip: 'Confirmed by Front desk, Dec 30' })
  assert.equal(visitChip(accepted({ visit: visit({ status: 'returned' }) }), PHYSICIAN, NOW).kind, 'schedule', 'sent back: schedule again')
  assert.equal(visitChip(detail({ status: 'declined' }), PHYSICIAN, NOW), null)
  assert.equal(visitChip(detail({ status: 'redirected' }), PHYSICIAN, NOW), null)
})

test('visit times and windows read in the practice’s words', () => {
  assert.equal(visitTime('2026-12-31T18:00:00Z', NOW), 'Dec 31, 10:00 AM', 'this year: no year')
  assert.equal(visitTime('2027-01-04T18:00:00Z', NOW), 'Jan 4, 10:00 AM', 'next year but within six months: no year')
  assert.equal(visitTime('2027-09-04T17:00:00Z', NOW), 'Sep 4, 2027, 10:00 AM', 'further ahead: the year')
  assert.equal(visitTime('2025-12-31T18:00:00Z', NOW), 'Dec 31, 2025, 10:00 AM', 'a past year: the year')
  assert.equal(calendarWords('2026-12-31', NOW), 'Dec 31')
  assert.equal(visitWhen({ when: 'window', window: 'within_month' }, NOW), 'within a month')
  assert.equal(visitWhen({ when: 'window', window: 'range', window_start: '2027-01-04', window_end: '2027-01-15' }, NOW), 'Jan 4 – Jan 15')
  assert.equal(defaultVisitType('econsult'), 'telehealth')
  assert.equal(defaultVisitType('in_person'), 'in_person')
  assert.equal(defaultVisitType(null), 'in_person')
})

// ------------------------------------------------------------------ the decision column and the hand-off

test('accepted: the decision column offers Schedule, then says requested (not confirmed), then the booked time', () => {
  const first = nextStepModel(accepted(), PHYSICIAN)
  assert.equal(first.question, 'Schedule Example')
  assert.deepEqual(first.actions.map((action) => action.id), ['schedule'])
  assert.match(first.footnote, /Front desk books it in your EHR and confirms here\. Lamina doesn’t book in your EHR\./)
  const requested = nextStepModel(accepted({ visit: visit() }), PHYSICIAN)
  assert.equal(requested.question, 'Visit requested')
  assert.match(requested.suggestion.lead, /sent to Front desk, not confirmed yet/)
  assert.deepEqual(requested.actions, [])
  const staff = nextStepModel(accepted({ visit: visit() }), STAFF)
  assert.equal(staff.question, 'Schedule Example')
  assert.deepEqual(staff.actions.map((action) => action.id), ['confirm_visit', 'return_visit'])
  const booked = nextStepModel(accepted({ visit: visit({ status: 'confirmed', confirmed_time: '2027-01-04T18:00:00Z', outcome_by_name: 'Front desk' }) }), PHYSICIAN)
  assert.equal(booked.question, 'Visit booked')
  // Without staff the physician records the booking.
  const alone = nextStepModel(accepted({ has_staff: false, visit: visit() }), PHYSICIAN)
  assert.deepEqual(alone.actions.map((action) => action.id), ['confirm_visit'])
})

test('the hand-off: Send to Front desk calls the visit route; Accept offers an optional Schedule now step; nothing external', () => {
  const step = read('../src/quiet/NextStep.tsx')
  assert.match(step, /requestVisit\(referralId, value\)/)
  assert.match(step, /`Visit request sent to \$\{scheduler\} · not confirmed yet\.`/, 'the notice says the true stage')
  assert.match(step, /if \(ok && kind === 'accept' && physician\) setDialog\('schedule_now'\)/, 'after Accept: the optional step')
  const schedule = read('../src/quiet/Schedule.tsx')
  assert.match(schedule, /\{accepted \? 'Skip for now' : 'Cancel'\}/, 'skippable')
  assert.match(schedule, /Send to \{scheduler\}/)
  assert.match(schedule, /const \[when, setWhen\] = useState<'window' \| 'specific'>\('window'\)/, '“Let Front desk pick” is the default')
  assert.doesNotMatch(schedule + step, /sendEmail|sendFax|sms/i)
  const api = read('../src/pilotApi.ts')
  assert.match(api, /referralPath\(id, 'visit'\)/)
  assert.match(api, /referralPath\(id, 'visit\/confirm'\)/)
  assert.match(api, /referralPath\(id, 'visit\/return'\)/)
})

test('the demo confirm: about a minute later, and the dev-only button never reaches a production build', () => {
  const entry = read('../src/DemoEntry.tsx')
  assert.match(entry, /confirmVisitNow: import\.meta\.env\.DEV \? demoConfirmVisit : undefined/)
  assert.match(read('../src/demoSession.ts'), /export const DEMO_CONFIRM_MS = 60_000/)
  const page = read('../src/quiet/ReferralPage.tsx')
  assert.match(page, /\{import\.meta\.env\.DEV && demo\?\.confirmVisitNow && detail\.visit\?\.status === 'requested' &&/, 'tree-shaken from production builds')
  assert.doesNotMatch(read('../src/quiet/NextStep.tsx') + page, /demoSession/, 'pilot pages reach the demo only through the shell context')
})

// ------------------------------------------------------------------ the left column and Colleagues

test('the left column: one sticky block with the back link, the fading name and On this page at one x', () => {
  const page = read('../src/quiet/ReferralPage.tsx')
  const css = read('../src/quiet/referral.css')
  assert.match(page, /new IntersectionObserver\(\(\[entry\]\) => setShown\(!entry\.isIntersecting\)/, 'the name follows the title')
  assert.match(page, /<p className=\{`ref-rail-name \$\{shown \? 'shown' : ''\}`\} aria-hidden="true"/, 'not a link, no tab stop')
  assert.match(css, /\.ref-quiet \.ref-rail-name \{[^}]*font-size: var\(--qs-row-size\);[^}]*opacity: 0;[^}]*transition: opacity 200ms ease/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.ref-quiet \.ref-rail-name, \.ref-quiet \.ref-rail-name\.shown \{ transition: none; \} \}/)
  assert.match(css, /\.ref-quiet \.ref-rail \{ display: block; position: absolute; top: 0; bottom: 0; left: -200px; width: 160px; \}/)
  assert.match(css, /\.ref-quiet \.ref-rail \{ display: none; \}/, 'under 1180 px: nothing extra')
})

test('Colleagues: by specialty, space between groups and no line at a Label or after a group', () => {
  const css = read('../src/quiet/quiet.css')
  assert.match(css, /\.colleagues-quiet \.colleagues-group \.qs-label \{ margin: 0; \}/, 'no hairline under a Label')
  assert.doesNotMatch(css, /colleagues-group \.qs-label \{[^}]*border-bottom/)
  assert.match(css, /li\.colleagues-group:not\(:first-child\) \{ padding-top: 24px; \}/)
  assert.match(css, /li\.colleagues-colleague:has\(\+ li\.colleagues-group\) > \.qs-row::after \{ display: none; \}/, 'none after a group’s last row')
  assert.match(css, /\.qs-list-panel > li:last-child > \.qs-row::after/, 'none after the panel’s last row')
})

test('Activity: a visit request is “sent to staff, not confirmed” until a person confirms it', () => {
  assert.deepEqual(stageOf({ event_type: 'visit_requested', stage: null }), { words: 'Sent to staff · not confirmed', dot: 'prepared' })
  assert.deepEqual(stageOf({ event_type: 'visit_confirmed', stage: null }), { words: 'Confirmed', dot: 'done' })
  assert.deepEqual(stageOf({ event_type: 'visit_returned', stage: null }), { words: 'Sent back', dot: 'done' })
})

test('Home: staff read “Schedule <patient>” with what was asked; the physician reads a request sent back', async () => {
  const { rowText } = await import('../src/quiet/needs.ts')
  const voice = { physician: false, doctor: 'Dr. Saruhashi' }
  assert.deepEqual(rowText({ kind: 'schedule_visit', patient_name: 'Example Patient (Synthetic)', title: 'Schedule Example Patient (Synthetic)',
    detail: 'Jan 4, 10:00 AM requested by Dr. Saruhashi', status: 'Accepted' }, voice),
  { name: 'Schedule Example Patient (Synthetic)', reason: 'Jan 4, 10:00 AM requested by Dr. Saruhashi' })
  assert.deepEqual(rowText({ kind: 'visit_returned', patient_name: 'Example Patient (Synthetic)', title: 'x', detail: '“No clinic that day”' }, { physician: true, doctor: 'you' }),
    { name: 'Example Patient (Synthetic)', reason: 'Visit request sent back · “No clinic that day”' })
})
