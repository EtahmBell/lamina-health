/* Status chips and the white reference-list panel (docs/QUIET_STYLE.md), and Colleagues' row helpers. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { homeStepChip, referralChips, urgentFrom } from '../src/quiet/chips.ts'
import { colleagueName, COLLEAGUES_PAGE, pageColleagues } from '../src/quiet/agentView.ts'
import { patientRows, tabOf } from '../src/quiet/patients.ts'

const src = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const phase = (key, needs_you, label) => ({ key, owner: needs_you ? 'you' : 'office', label, needs_you })
const RULE = { kind: 'physician_rule', text: 'Your rule: stridor' }
const OFFICE = { kind: 'referring_office', text: 'Marked urgent by Cha Family Medicine' }

test('no chip for a row that waits on others or is closed, even when it is urgent', () => {
  assert.deepEqual(referralChips(phase('waiting_office', false, 'Waiting on the referring office'), true, OFFICE), { chips: [], rest: 'Waiting on the referring office' })
  assert.deepEqual(referralChips(phase('request_to_send', false, 'With staff · request to send'), true, RULE).chips, [])
  for (const key of ['accepted', 'redirected', 'declined']) {
    assert.deepEqual(referralChips({ key, owner: 'none', label: 'Declined', needs_you: false }, true, RULE).chips, [], key)
  }
  // Through the Patients rows: everything in "Waiting on others" and "Closed" has no chip.
  const base = { status: 'triaged', patient_name: 'Ada Test', referral_type: 'Thyroid nodule', sender_name: 'x', sender_practice: null, received_at: '2026-12-01T10:00:00Z',
    fit: null, priority: 'urgent', next_step: null, requires_physician: null, missing_items: [], escalated: false, decided: false }
  const items = [
    { ...base, id: 'a', patient_id: 'p1', phase: phase('waiting_office', false, 'Waiting on the referring office'), urgent: true, urgent_source: OFFICE },
    { ...base, id: 'b', patient_id: 'p2', status: 'accepted', decided: true, updated_at: new Date().toISOString(), phase: { key: 'accepted', owner: 'none', label: 'Accepted · book in your scheduler', needs_you: false }, urgent: true, urgent_source: RULE },
    { ...base, id: 'c', patient_id: 'p3', phase: phase('ready', true, 'Ready for your decision'), urgent: false },
  ]
  for (const row of patientRows(items)) {
    const chips = referralChips(row.lead.phase, row.lead.urgent, row.lead.urgent_source).chips
    if (tabOf(row) !== 'mine') assert.deepEqual(chips, [], `${tabOf(row)}: ${row.lead.id}`)
    else assert.deepEqual(chips.map((chip) => chip.text), ['Your decision'])
  }
})

test('"Urgent" comes only from the physician’s rule or the referring office, and comes first', () => {
  assert.equal(urgentFrom(true, RULE), true)
  assert.equal(urgentFrom(true, OFFICE), true)
  assert.equal(urgentFrom(true, { kind: 'suggested_priority', text: 'Lamina suggested urgent' }), false)
  assert.equal(urgentFrom(true, { kind: 'physician_rule', text: '' }), false)
  assert.equal(urgentFrom(true, null), false)
  assert.equal(urgentFrom(false, RULE), false)
  // A suggested "urgent" priority alone never makes a chip.
  assert.deepEqual(referralChips(phase('ready', true, 'Ready for your decision'), undefined, null).chips.map((chip) => chip.text), ['Your decision'])
  const both = referralChips(phase('ready', true, 'Ready for your decision · 1 item still open'), true, OFFICE)
  assert.deepEqual(both.chips.map((chip) => [chip.tone, chip.text, chip.label]), [
    ['urgent', 'Urgent', 'Urgent: Marked urgent by Cha Family Medicine'],
    ['decision', 'Your decision', 'Ready for your decision'],
  ])
  assert.equal(both.rest, '1 item still open')
})

test('few chip colours, each with a meaning and its full words', () => {
  assert.deepEqual(referralChips(phase('fit_question', true, 'Fit question for you'), false, null).chips, [{ tone: 'fit', text: 'Fit question', label: 'Fit question for you' }])
  assert.deepEqual(referralChips(phase('conflict', true, 'Correction to resolve'), false, null).chips, [{ tone: 'confirm', text: 'Confirm', label: 'Correction to resolve' }])
  assert.deepEqual(referralChips(phase('flagged', true, 'Flagged for your review'), false, null).chips.map((chip) => chip.text), ['Your decision'])
  // A step of the reader's own that isn't the physician's (staff's paperwork) stays plain words.
  assert.deepEqual(referralChips(phase('request_to_send', true, 'Request to send'), false, null), { chips: [], rest: 'Request to send' })
  assert.equal(homeStepChip('decisions', 'referral', 'Ready for your decision')?.text, 'Your decision')
  assert.equal(homeStepChip('fit', 'fit_question', '')?.text, 'Fit question')
  assert.equal(homeStepChip('rules', 'proposed_learning', '')?.text, 'Confirm')
  assert.equal(homeStepChip('requests', 'request', ''), null)
  const css = src('quiet/quiet.css')
  for (const value of ['--qs-urgent-ink: #8a4630', '--qs-urgent-ground: #f6ebdd', '--qs-decision-ink: #34475b', '--qs-decision-ground: #e6ebf1', '--qs-fit-ink: #6b5520', '--qs-fit-ground: #f3ecd9']) assert.ok(css.includes(value), value)
  assert.match(css, /\.qs-chip \{[^}]*font-size: var\(--qs-label-size\)[^}]*border-radius: 999px; padding: 1px 8px;/)
  // Each chip carries its full words; colour is never the only signal.
  assert.match(src('quiet/PatientsPage.tsx'), /className=\{`qs-chip \$\{chip\.tone\}`\} role="img" aria-label=\{chip\.label\}/)
  assert.match(src('quiet/PatientsPage.tsx'), /referralChips\(lead\.phase, lead\.urgent, lead\.urgent_source\)/)
})

test('Home keeps "Urgent" only: the step chips were tried and left off (the button already says the step)', () => {
  const home = src('quiet/homeParts.tsx')
  assert.match(home, /export const HOME_STEP_CHIPS = false/)
  assert.match(home, /\{row\.urgent && row\.urgentSource && <UrgentTag source=\{row\.urgentSource\} \/>\}/)
})

test('reference lists sit on one white panel; action lists stay on the page', () => {
  const css = src('quiet/quiet.css')
  assert.match(css, /--qs-surface: #ffffff; --qs-panel-border: #e8e4dc; --qs-panel-hover: #faf8f4;/)
  assert.match(css, /\.qs-list-panel \{[^}]*border: 1px solid var\(--qs-panel-border\); border-radius: 10px; background: var\(--qs-surface\);/)
  assert.match(css, /\.qs-list-panel \.qs-row \{ border-radius: 0; padding: var\(--qs-row-pad\) 16px; \}/)
  assert.match(css, /\.qs-list-panel a\.qs-row:hover[^{]*\{ background: var\(--qs-panel-hover\); \}/)
  assert.match(src('quiet/PatientsPage.tsx'), /<ul className="qs-list-panel patients-list">/)
  // Activity is a log: hairline rows on the page, not the panel.
  assert.match(src('quiet/ActivityPage.tsx'), /<ul className="qs-rows activity-log">/)
  assert.doesNotMatch(src('quiet/ActivityPage.tsx'), /qs-list-panel/)
  assert.match(src('PilotNetwork.tsx'), /<ul className="qs-list-panel colleagues-rows"/)
  assert.doesNotMatch(src('quiet/homeParts.tsx') + src('quiet/HomePage.tsx'), /qs-list-panel/)
  const doc = readFileSync(new URL('../../docs/QUIET_STYLE.md', import.meta.url), 'utf8')
  assert.match(doc, /\*\*Reference lists\*\* you search or browse \(Patients, Colleagues\) sit on one white panel\. \*\*Action lists\*\* \(Home, Waiting for you\) and \*\*logs\*\* \(Activity\) sit on the page/)
})

test('Colleagues: the demo marker in Small grey, "MD", ten then "Show next 10" across groups', () => {
  assert.deepEqual(colleagueName('Celeste Bell, M.D. (Fictional)'), { name: 'Celeste Bell, MD', marker: '(Fictional)' })
  assert.deepEqual(colleagueName('Dr. Daniel Kim (Fictional)'), { name: 'Dr. Daniel Kim', marker: '(Fictional)' })
  assert.deepEqual(colleagueName('Avery Testwell, M.D.'), { name: 'Avery Testwell, MD', marker: '' })
  assert.equal(COLLEAGUES_PAGE, 10)
  const groups = [{ title: 'A', colleagues: Array(7).fill(0) }, { title: 'B', colleagues: Array(6).fill(0) }, { title: 'C', colleagues: Array(2).fill(0) }]
  const first = pageColleagues(groups, 10)
  assert.deepEqual(first.groups.map((group) => [group.title, group.colleagues.length]), [['A', 7], ['B', 3]])
  assert.equal(first.more, 5)
  const all = pageColleagues(groups, 20)
  assert.equal(all.more, 0)
  assert.equal(all.groups.reduce((sum, group) => sum + group.colleagues.length, 0), 15)
})
