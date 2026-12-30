/* The referral page in the quiet style (board 46) and the one time format. Synthetic data only. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { timeStamp } from '../src/quiet/dates.ts'
import {
  calendarDay, checklistCount, checklistLine, receivedChip, receivedTip, referrerNote, statusPill, summaryRows, urgencyChip,
} from '../src/quiet/referralView.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
const LA = 'America/Los_Angeles'
const NOW = new Date('2026-12-29T20:00:00Z') // noon in Los Angeles

// ------------------------------------------------------------------ one time format

test('timeStamp: Today / Yesterday / this year / another year, in the practice time zone', () => {
  assert.equal(timeStamp('2026-12-29T13:56:00Z', NOW, LA), 'Today, 5:56 AM')
  assert.equal(timeStamp('2026-12-28T12:01:00Z', NOW, LA), 'Yesterday, 4:01 AM')
  assert.equal(timeStamp('2026-12-19T00:01:00Z', NOW, LA), 'Dec 18, 4:01 PM', 'the practice’s calendar day, not UTC’s')
  assert.equal(timeStamp('2025-12-18T20:00:00Z', NOW, LA), 'Dec 18, 2025', 'another year: the date and year, no time')
  // 10 PM in Los Angeles is already tomorrow in UTC, and still today for the practice.
  assert.equal(timeStamp('2026-12-30T06:00:00Z', new Date('2026-12-30T07:00:00Z'), LA), 'Today, 10:00 PM')
  assert.equal(timeStamp('2026-12-29T13:56:00Z', NOW, 'America/New_York'), 'Today, 8:56 AM', 'another zone, another clock')
  assert.equal(timeStamp(null, NOW, LA), '')
  assert.equal(timeStamp('not a date', NOW, LA), '')
  assert.doesNotMatch(timeStamp('2026-12-29T13:56:00Z', NOW, LA), / /, 'one plain space before AM/PM')
})

test('the one time format is used on the referral page, Activity, the patient detail and Intake', () => {
  assert.match(read('../src/quiet/referralView.ts'), /return timeStamp\(iso, now\)/, 'History')
  assert.match(read('../src/quiet/ReferralPage.tsx'), /timeStamp\(/)
  assert.match(read('../src/quiet/ActivityPage.tsx'), /withDay \? timeStamp\(entry\.at\) : clockLabel\(entry\.at\)/, 'Activity’s earlier rows')
  assert.match(read('../src/PilotIntake.tsx'), /timeStamp\(referral\.received_at\)/, 'the patient detail')
})

// ------------------------------------------------------------------ header and facts

const base = (referral = {}, extra = {}) => ({
  referral: { status: 'needs_review', reason: 'Type 2 diabetes, HbA1c rising despite metformin.', sender_priority: null, received_at: '2026-12-28T12:01:00Z',
    documents: [{ id: 'd1', filename: 'Referral packet', page_count: 4 }], handoff: null, escalated_at: null, escalation_note: null, ...referral },
  history: [], packet: { facts: [] }, ...extra,
})
const physician = { physician: true, doctor: 'Dr. Avery Testwell' }

test('Urgency chip: Urgent only from the physician’s rule or the referring office; Lamina never sets it', () => {
  assert.deepEqual(urgencyChip({ ...base(), urgent: true, urgent_source: { kind: 'referring_office', text: 'Marked urgent by the referring office' } }),
    { tone: 'urgent', text: 'Urgent', tip: 'Marked urgent by the referring office. Lamina doesn’t set urgency.' })
  assert.equal(urgencyChip({ ...base(), urgent: true, urgent_source: { kind: 'physician_rule', text: 'Your rule: HbA1c over 10' } }).tone, 'urgent')
  assert.equal(urgencyChip({ ...base(), urgent: true, urgent_source: null }).tone, 'routine', 'no named source, no Urgent')
  assert.deepEqual(urgencyChip({ ...base({ sender_priority: 'soon' }) }), { tone: 'soon', text: 'Soon', tip: 'Marked soon by the referring office. Lamina doesn’t set urgency.' })
  assert.equal(urgencyChip({ ...base({ sender_priority: 'routine' }) }).text, 'Routine')
  assert.equal(urgencyChip(base()).text, 'Not marked')
  const css = read('../src/quiet/referral.css')
  assert.match(css, /\.ref-chip\.soon \{ border-color: #e5cdbb; background: transparent;/, 'Soon: outline, no fill')
})

test('Received chip: the one time format and the page count', () => {
  assert.equal(receivedChip(base(), NOW), receivedChip(base(), NOW).replace(/\s+/g, ' '))
  // Day only on the chip; the exact time stays on hover and in History.
  assert.match(receivedChip(base(), NOW), /^(Yesterday|Today|Dec \d+) · 4 pages$/)
  assert.match(receivedTip(base(), NOW), /^Received (Yesterday|Today|Dec \d+), \d{1,2}:\d{2} [AP]M$/)
  const at = (received_at) => ({ referral: { ...base().referral, received_at } })
  assert.equal(receivedChip(at('2026-12-29T18:00:00Z'), NOW), 'Today · 4 pages')
  assert.equal(receivedChip(at('2026-12-28T18:00:00Z'), NOW), 'Yesterday · 4 pages')
  assert.equal(receivedChip(at('2026-12-27T04:48:00Z'), NOW), 'Dec 26 · 4 pages')
  assert.equal(receivedChip(at('2025-12-28T18:00:00Z'), NOW), 'Dec 28, 2025 · 4 pages')
  assert.equal(receivedTip(at('2026-12-27T04:48:00Z'), NOW), 'Received Dec 26, 8:48 PM')
})

test('status pill: only for a ready-mark or a flag, in that event’s words, and never once decided', () => {
  assert.equal(statusPill(base(), physician, NOW), null, 'no event, no pill')
  const ready = base({ handoff: { kind: 'ready', at: '2026-12-29T13:56:00Z', note: 'All three labs in.' } },
    { history: [{ event_type: 'referral_marked_ready', actor_name: 'Front desk', created_at: '2026-12-29T13:56:00Z' }] })
  const pill = statusPill(ready, physician, NOW)
  assert.match(pill.text, /^Marked ready by Front desk · /)
  assert.equal(pill.note, 'All three labs in.')
  assert.equal(statusPill({ ...ready, referral: { ...ready.referral, status: 'accepted' } }, physician, NOW), null)
})

test('the referrer’s note shows only when it says something the reason doesn’t', () => {
  const fact = (text) => ({ packet: { facts: [{ category: 'question', text, page: 1, document_id: 'd1', filename: 'p.pdf' }] } })
  assert.equal(referrerNote({ ...base(), ...fact('Type 2 diabetes, HbA1c rising despite metformin.') }), null)
  assert.equal(referrerNote({ ...base(), ...fact('Please advise on adding a GLP-1.') }), 'Please advise on adding a GLP-1.')
  assert.equal(referrerNote(base()), null)
})

// ------------------------------------------------------------------ clinical summary

test('Clinical summary: at most five rows -- what the rule asks for, treatment, other findings, allergies always -- nothing inferred', () => {
  const f = (category, text, page = 2) => ({ category, text, page, document_id: 'd1', filename: 'packet.pdf' })
  const facts = [
    f('results', 'LDL 2026-11-20: 132 mg/dL'),
    f('results', 'HbA1c 08/12/2026: 8.1 %'), f('results', 'HbA1c 11/26/2026: 9.6 %'),
    f('medications', 'Metformin 1000 mg twice daily'), f('medications', 'Lisinopril 10 mg daily'),
    f('history', 'Hypertension'), f('history', 'Obesity'), f('history', 'Prior pancreatitis'),
    f('allergies', 'Sulfa'),
    f('results', 'no page', 0),
  ]
  const { top, rest } = summaryRows(facts, [{ label: 'HbA1c within 3 months' }])
  assert.deepEqual(top.map((row) => row.label), ['HbA1c', 'Treatment', 'History', 'History', 'Allergies'])
  assert.equal(top[0].value, '8.1 % → 9.6 %')
  assert.equal(top[0].date, 'latest Nov 26')
  assert.equal(top[1].value, 'Metformin 1000 mg twice daily, Lisinopril 10 mg daily')
  assert.deepEqual(rest.map((row) => row.label), ['History', 'LDL'], 'the rest behind "Show all labs"')
  assert.ok([...top, ...rest].every((row) => row.fact.page >= 1), 'every row has its page')
  assert.deepEqual(summaryRows([]), { top: [], rest: [] })
})

// ------------------------------------------------------------------ checklist

const row = (word, detail) => ({ key: word, label: 'HbA1c', word, tone: word === 'Received' ? 'done' : 'open', detail: 'fallback', requirement: { detail } })

test('checklist line: the server’s named provenance, re-punctuated; never a raw actor id', () => {
  assert.equal(checklistLine(row('Received', 'Verified — sent by Cha Family Medicine (Synthetic), verified by Front desk, dated 2026-11-26'), '2026-12-29'),
    'From Cha Family Medicine (Synthetic) · verified by Front desk · Nov 26')
  assert.equal(checklistLine(row('Received', 'Verified — confirmed from a document, dated 2025-11-26'), '2026-12-29'), 'Confirmed from a document · Nov 26, 2025')
  assert.equal(checklistLine(row('Received', 'Verified — entered by Front desk'), '2026-12-29'), 'Entered by Front desk')
  assert.equal(checklistLine(row('Missing', 'missing'), '2026-12-29'), 'fallback', 'other states keep their own line')
  assert.doesNotMatch(read('../src/quiet/referralView.ts').slice(read('../src/quiet/referralView.ts').indexOf('export function checklistLine')), /^[^}]*verified_by/, 'never reads the raw ids')
  assert.equal(calendarDay('2026-11-26', '2026-12-29'), 'Nov 26')
})

test('checklist count: received of the items the rule lists; missing items count against it', () => {
  assert.deepEqual(checklistCount([row('Received'), row('Received'), row('Received')]), { done: 3, total: 3 })
  assert.deepEqual(checklistCount([row('Received'), row('Missing'), row('Partly received')]), { done: 1, total: 3 })
  assert.deepEqual(checklistCount([row('Received'), row('Not provided')]), { done: 1, total: 1 }, 'a helpful item not sent isn’t counted')
})

// ------------------------------------------------------------------ "On this page"

test('On this page: centre the section, tint it for about 1.4 s, focus it without scrolling; reduced motion jumps and outlines', () => {
  const page = read('../src/quiet/ReferralPage.tsx')
  assert.match(page, /target\.scrollIntoView\(\{ behavior: reduce \? 'auto' : 'smooth', block: 'center' \}\)/)
  assert.match(page, /focus\(\{ preventScroll: true \}\)/)
  assert.match(page, /setAttribute\('tabindex', '-1'\)|tabIndex=\{-1\}/)
  const css = read('../src/quiet/referral.css')
  assert.match(css, /@keyframes ref-flash/)
  assert.match(css, /#edeff2/i, 'the tint')
  assert.match(css, /prefers-reduced-motion[\s\S]*#c9d2dc/i, 'reduced motion: a 2px outline instead')
})
