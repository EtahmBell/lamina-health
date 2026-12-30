/**
 * The referral page (branch ux-referral, design_references/referral_mockups): one clear Next step
 * for each reader, plain reasons, history without duplicates, the packet's facts with their pages.
 * Synthetic data only.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  ageOn, checklistRows, historyRows, identityLine, nextStepModel, onePrimary, packetGroups, referrerQuestion, requestRows, settleLine, whyModel,
} from '../src/quiet/referralView.ts'
import { getPanelOpen, setPanelOpen, subscribePanelOpen } from '../src/quiet/askState.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
const page = read('../src/quiet/ReferralPage.tsx')
// ux-agent: the Next step card, its controller and the pop-ups it opens live in one shared kit.
const kit = read('../src/quiet/NextStep.tsx')
const css = read('../src/quiet/referral.css')
const view = read('../src/quiet/referralView.ts')
const physician = { physician: true, doctor: 'Dr. Avery Testwell' }
const staff = { physician: false, doctor: 'Dr. Avery Testwell' }
const NOW = new Date()
const at = (minutesAgo) => new Date(NOW.getTime() - minutesAgo * 60_000).toISOString()

function detail(overrides = {}) {
  const base = {
    referral: {
      id: 'r1', status: 'triaged', source: 'manual', patient_id: 'p1',
      sender: { name: 'Dr. Casey Placeholder', practice: 'Placeholder Family Medicine', contact: 'Fax (555) 010-0199', npi: null },
      patient: { name: 'Ruth Abernathy', date_of_birth: '1952-09-09', sex: 'female', phone: '(555) 010-0142', insurance: 'Synthetic Health PPO', external_id: null },
      referral_type: 'Osteoporosis', reason: 'Low bone density after hip fracture.', clinical_context: null, sender_priority: 'routine',
      submitted_items: [], received_at: at(30), entered_at: at(29), escalated_at: null, escalation_note: null, information_request: null,
      disposition: null, handoff: null, documents: [{ id: 'd1', filename: 'referral-fax.pdf', content_type: 'application/pdf', size_bytes: 4000, uploaded_at: at(29), extraction_status: 'extracted', page_count: 4 }],
    },
    recommendation: {
      id: 'rec1', fit: 'strong', readiness: 'ready', requirements: [], missing_items: [], suggested_priority: 'routine', suggested_modality: 'in_person',
      requires_physician: false, next_step: 'physician_review', generator: 'deterministic', model_id: null, rules_snapshot_id: 'rs_a9408ea54f1afeb1', created_at: at(20),
      rationale: [
        { statement: 'x', code: 'fit_match', params: { phrase: 'Low bone density', referral_type: 'Osteoporosis', matched: ['low', 'bone', 'density'] }, source: { kind: 'practice_rule', rule_id: 'rule1', rule_version: 2, document_id: null, page: null, quote: null, item_key: null }, text: 'Referral text matches the fit criterion “Low bone density” in your Osteoporosis rule (v2) (matched: low, bone, density).' },
        { statement: 'y', code: 'requirements_none', params: { referral_type: 'Osteoporosis' }, source: { kind: 'requirement_logic', rule_id: 'rule1', rule_version: 2, document_id: null, page: null, quote: null, item_key: null } },
      ],
      statements_used: [{ kind: 'scope', rule_id: 'rule1', version: 2, layer: 'practice', referral_type: 'Osteoporosis', item: 'good_fit', drives: true, rule_phrase: 'the practice’s Osteoporosis rule (confirmed by Dr. Avery Testwell, v2)' }],
    },
    rules_snapshot: null, physician_name: 'Dr. Avery Testwell', corrections: [], correction_conflicts: [],
    effective_triage: { fit: 'strong', suggested_priority: 'routine', suggested_modality: 'in_person', requires_physician: false, next_step: 'physician_review' },
    phase: { key: 'ready', owner: 'you', label: 'Ready for your decision', needs_you: true },
    history: [], allowed_actions: ['accept', 'redirect', 'decline', 'correct', 'retriage', 'upload_document', 'record_item'],
    standing: { heading: 'Ready', still_open: null, readiness_text: 'Complete', complete: true, no_requirements: true, next_step_now: null, open_items: [], unverified_items: [], waiting_on_office: false, has_draft: false },
    information_requests: [], sender_responses: [], has_staff: true, possible_duplicate: null,
    packet: { status: 'extracted', facts: [] },
  }
  return { ...base, ...overrides, referral: { ...base.referral, ...(overrides.referral ?? {}) } }
}

// ------------------------------------------------------------------ header

test('header: age, sex and birth date in one capitalised line', () => {
  assert.equal(ageOn('1952-09-09', '2026-11-30'), 74)
  assert.equal(ageOn('1952-12-09', '2026-11-30'), 73, 'birthday not reached yet this year')
  assert.equal(identityLine(detail().referral.patient, '2026-11-30'), '74 · Female · Born Sep 9, 1952')
  assert.equal(identityLine({ ...detail().referral.patient, sex: null }, '2026-11-30'), '74 · Born Sep 9, 1952', 'only what was recorded')
})

// ------------------------------------------------------------------ Next step

test('physician: one question, Lamina’s suggestion, stacked actions with exactly one filled, a footnote and a Then line', () => {
  const model = nextStepModel(detail(), physician)
  assert.equal(model.stage, 'Ready for your decision', 'the server’s phase words')
  assert.equal(model.question, 'See Ruth for osteoporosis?')
  assert.deepEqual(model.suggestion, { lead: 'Lamina suggests ', strong: 'accept', rest: ': routine priority, in-person visit.' })
  assert.equal(model.why, true)
  assert.deepEqual(model.actions.map((action) => [action.label, action.primary]), [['Accept', true], ['Redirect', false], ['Decline', false]])
  assert.equal(model.footnote, 'Your decision signs off the triage. Nothing goes to the referring office until you decide.')
  assert.equal(model.then, 'Then: your staff book Ruth in your scheduler.')
})

test('a correction vs a newer rule is one line in Next step ("Correct it" opens the choice)', () => {
  const conflicts = [{ field: 'suggested_modality', corrected_value: 'in_person', rule_value: 'either', referral_type: 'Osteoporosis', rule_id: 'rule1', rule_version: 2,
    corrected_by_name: 'Dr. Avery Testwell', rule_by_name: 'Dr. Avery Testwell', corrected_by_you: true, rule_by_you: true, can_resolve: true }]
  const model = nextStepModel(detail({ correction_conflicts: conflicts, phase: { key: 'conflict', owner: 'you', label: 'Correction to resolve', needs_you: true } }), physician)
  // v3: one line on the card, "Correct it" opens the existing pop-up.
  assert.equal(model.settle.full, 'Your earlier correction and your newer rule disagree on visit type.')
  assert.equal(model.settle.slim, 'Correct the visit type first.')
  assert.equal(model.settle.canResolve, true)
  assert.equal(settleLine(conflicts, staff).canResolve, false, 'staff see it, never choose')
  assert.equal(settleLine(conflicts, staff).full, 'An earlier correction and a newer rule disagree on visit type.')
  assert.equal(settleLine([{ ...conflicts[0], corrected_by_you: false, rule_by_you: false }], physician).full, 'An earlier correction and the newer rule disagree on visit type.')
  assert.match(kit, /\{model\.settle\.canResolve \? 'Correct it' : 'See both'\}/)
  assert.match(kit, /`Correct the \$\{fieldWord\(conflicts\[0\]\.field\)\} for \$\{first\}`/, 'the pop-up: "Correct the visit type for Ruth"')
  assert.doesNotMatch(kit + page + view, /'Settle|"Settle|>Settle|Settle the|can settle/, '"Settle" is gone everywhere')
  // The two choices are columns with their buttons aligned at the bottom.
  assert.match(css, /\.ref-choice \{ display: flex; flex-direction: column;/)
  assert.match(css, /\.ref-choice > \.calm-pill \{ margin-top: auto; \}/)
  // The pop-up uses the existing endpoint and says it changes this referral only.
  assert.match(kit, /resolveCorrectionConflict\(detail\.referral\.id, conflict\.field, choice\)/)
  assert.match(kit, /This only changes \{first\}’s referral\. The rule stays as it is/)
  assert.doesNotMatch(kit + page, /className="ref-settle pilot-conflict"|One thing to settle first/, 'no boxed settle block on the card')
})

test('staff: a partial reply is Mark complete / Ask again / Open the reply, and Ask again is prepared, not sent', () => {
  const requests = [{ id: 'q1', referral_id: 'r1', items: [{ label: 'Thyroid ultrasound', key: 'thyroid_us' }], recipient: null, channel: 'manual', subject: '', draft_message: '',
    status: 'partially_resolved', created_by: 'user:c', approved_by: 'user:c', approved_at: at(200), sent_at: at(200), sent_via: 'manual', resolved_at: null, cancelled_at: null, evidence: [], created_at: at(210) }]
  const d = detail({
    information_requests: requests, phase: { key: 'waiting_office', owner: 'office', label: 'Waiting on the referring office', needs_you: false },
    recommendation: { ...detail().recommendation, missing_items: ['Thyroid ultrasound'] },
    allowed_actions: ['mark_ready', 'escalate', 'request_information', 'record_item', 'verify_item', 'upload_document'],
  })
  const model = nextStepModel(d, staff)
  assert.equal(model.question, 'Check the reply from Dr. Placeholder’s office')
  // ux-agent (agent_mockups 03): "Open the reply" is the main button; Mark complete / Ask again side by side.
  assert.deepEqual(model.actions.map((action) => [action.label, action.primary]), [['Open the reply', true], ['Mark complete', false], ['Ask again', false]])
  assert.equal(model.line, 'Thyroid ultrasound is still missing.')
  // The footnote is no longer on the card; its meaning is said where the request is prepared.
  assert.equal(model.footnote, '“Ask again” prepares a request for you to check. Nothing is sent until you send it.')
  assert.match(kit, /Lamina prepares the request for \{detail\.referral\.sender\.name\}\. Nothing is sent until you check it and send it\./)
  assert.equal(model.why, true, 'staff can read why (read-only; only the physician adjusts)')
  assert.ok(!model.actions.some((action) => ['accept', 'redirect', 'decline'].includes(action.id)), 'decision buttons stay physician-only')
})

test('staff: a missing item is "Prepare a request"; an untold decline is "Tell the referring office"; a duplicate is "Check the records"', () => {
  const missing = nextStepModel(detail({ recommendation: { ...detail().recommendation, missing_items: ['Recent TSH'] }, phase: { key: 'missing_info', owner: 'you', label: 'Missing information · not requested', needs_you: true },
    allowed_actions: ['mark_ready', 'escalate', 'request_information'] }), staff)
  assert.equal(missing.actions[0].label, 'Prepare a request')
  assert.equal(missing.actions[0].primary, true)
  assert.match(missing.footnote, /Nothing is sent until you send it\./)
  const declined = nextStepModel(detail({ referral: { status: 'declined', disposition: { decision: 'decline', reason: 'Better seen locally', redirect_to: null, at: at(5) } },
    office_notification: { state: 'not_sent', by_name: null, at: null, draft: 'To: …' }, phase: { key: 'declined', owner: 'none', label: 'Declined', needs_you: false }, allowed_actions: [] }), staff)
  assert.deepEqual(declined.actions.map((action) => action.label), ['Tell the referring office'])
  const duplicate = nextStepModel(detail({ possible_duplicate: { strength: 'strong', count: 1, reasons: ['same name'], with: ['p2'] },
    phase: { key: 'to_check', owner: 'you', label: 'To check', needs_you: true }, allowed_actions: ['mark_ready', 'escalate'] }), staff)
  assert.equal(duplicate.actions[0].label, 'Check the records')
  assert.equal(duplicate.actions.filter((action) => action.primary).length, 1)
})

test('one filled button, always', () => {
  assert.deepEqual(onePrimary([{ id: 'a', label: 'A', primary: false }, { id: 'b', label: 'B', primary: true }, { id: 'c', label: 'C', primary: true }]).map((a) => a.primary), [false, true, false])
  assert.deepEqual(onePrimary([{ id: 'a', label: 'A', primary: false }]).map((a) => a.primary), [true])
})

// ------------------------------------------------------------------ Why

test('"Why Lamina suggests this": one line, 2–4 plain sentences, what it relied on, technical details folded', (t) => {
  // A frozen clock (midday, local): "today" never depends on when the suite runs (it used to fail from 00:00 to 00:10).
  const noon = new Date(2026, 5, 15, 12, 0, 0)
  t.mock.timers.enable({ apis: ['Date'], now: noon })
  const tenMinutesEarlier = new Date(noon.getTime() - 10 * 60_000).toISOString()
  const corrections = [{ id: 'c1', field: 'suggested_modality', from: 'either', to: 'in_person', agent_value: 'econsult', reason: null, actor_name: 'Dr. Avery Testwell', actor_role: 'physician', created_at: tenMinutesEarlier }]
  const conflicts = [{ field: 'suggested_modality', corrected_value: 'in_person', rule_value: 'either', referral_type: 'Osteoporosis', rule_id: 'rule1', rule_version: 2,
    corrected_by_name: 'Dr. Avery Testwell', rule_by_name: 'Dr. Avery Testwell', corrected_by_you: true, rule_by_you: true }]
  const why = whyModel(detail({ corrections, correction_conflicts: conflicts }), physician)
  assert.equal(why.headline, 'Accept · routine priority · in-person visit')
  assert.ok(why.why.length >= 2 && why.why.length <= 4, why.why.join(' | '))
  assert.equal(why.why[0], '“Low bone density” matches what your osteoporosis rule says you see.')
  assert.ok(why.why.includes('Nothing in the packet asks for urgent review, so priority is routine.'))
  assert.ok(why.why.includes('Visit type is in-person because you corrected it. Your rule alone would allow either.'))
  assert.ok(!why.why.some((sentence) => /matched:/.test(sentence)), 'not the raw matching strings')
  assert.ok(why.reliedOn.includes('Osteoporosis rule, version 2 · confirmed by Dr. Avery Testwell'))
  assert.ok(why.reliedOn.some((line) => line.startsWith('Your correction to Ruth’s visit type · today')))
  assert.ok(why.reliedOn.includes('referral-fax.pdf, pages 1–4'))
  assert.equal(why.technical, 'Rules snapshot rs_a9408ea54f1afeb1 · deterministic rule checks · no model used for this triage')
  assert.match(kit, /<details className="ref-technical"><summary>Technical details<\/summary>/)
  assert.equal(whyModel(detail({ recommendation: null, effective_triage: null }), physician), null)
})

// ------------------------------------------------------------------ sections

test('Clinical summary: every fact has its page; the referrer’s question is quoted; nothing extracted says so', () => {
  const facts = [
    { category: 'history', text: 'Right hip fracture after a fall, Aug 2026', page: 2, document_id: 'd1', filename: 'referral-fax.pdf' },
    { category: 'medications', text: 'Lisinopril 10 mg, daily', page: 3, document_id: 'd1', filename: 'referral-fax.pdf' },
    { category: 'results', text: 'no page', page: 0, document_id: 'd1', filename: 'referral-fax.pdf' },
    { category: 'question', text: 'Please evaluate for osteoporosis treatment.', page: 1, document_id: 'd1', filename: 'referral-fax.pdf' },
  ]
  assert.deepEqual(packetGroups(facts).map((group) => [group.label, group.facts.length]), [['Relevant history', 1], ['Medications', 1]])
  assert.equal(referrerQuestion(facts).text, 'Please evaluate for osteoporosis treatment.')
  assert.match(page, /Context for this referral, not a chart: check your EHR before acting\./)
  assert.match(page, /Not extracted yet/)
  // v3: no per-line page pills; each line opens the packet pop-up at its page and line; one "View packet" line under the list.
  assert.doesNotMatch(page, /ref-page-chip|PageChip|openReferralDocument/, 'no page pills, no raw blob URL')
  assert.match(page, /onOpen\(\{ documentId: fact\.document_id, page: fact\.page, line: fact\.line, fact: fact\.text \}\)/, 'each line opens its page')
  // Board 46: "View packet" is the section's action, on the right of its Label.
  assert.match(page, /action=\{first \? <button type="button" className="qs-link plain" onClick=\{\(\) => onOpen\(\{ documentId: first\.id \}\)\}>View packet<\/button>/)
  assert.match(page, /<Section id="ref-clinical" title="Clinical summary" help=\{CLINICAL_HELP\}/, 'the help is behind the "?"')
})

test('Checklist and Requests use true stages: prepared is never shown as sent', () => {
  const requirements = [
    { key: 'tsh', label: 'TSH within 3 months', required: true, freshness_days: 90, state: 'satisfied', rule_id: 'r', rule_version: 3, evidence: null, detail: 'verified by Front desk' },
    { key: 'us', label: 'Thyroid ultrasound', required: true, freshness_days: null, state: 'sender_reported', rule_id: 'r', rule_version: 3, evidence: null, detail: 'sent by the office, not verified' },
    { key: 'cal', label: 'Calcium', required: true, freshness_days: null, state: 'missing', rule_id: 'r', rule_version: 3, evidence: null, detail: 'missing' },
  ]
  const d = detail({ recommendation: { ...detail().recommendation, requirements },
    information_requests: [{ id: 'q1', referral_id: 'r1', items: [{ label: 'Calcium', key: 'cal' }], recipient: null, channel: 'manual', subject: '', draft_message: '', status: 'draft',
      created_by: 'user:c', approved_by: null, approved_at: null, sent_at: null, sent_via: null, resolved_at: null, cancelled_at: null, evidence: [], created_at: at(3) }] })
  assert.deepEqual(checklistRows(d).map((row) => row.word), ['Received', 'Partly received', 'Missing'])
  assert.match(checklistRows(d)[2].detail, /^In a request prepared/)
  assert.equal(requestRows(d)[0].stage, 'Prepared · not sent')
  assert.match(page, /doesn’t list any required items yet, so Lamina hasn’t checked completeness/)
})

test('History: plain sentences with who did it, newest first, exact duplicates once, three then "Show all"', () => {
  const same = at(40)
  const history = [
    { event_type: 'referral_triaged', actor: 'agent:triage', actor_name: 'Lamina', autonomy: 'automatic', metadata: {}, created_at: same },
    { event_type: 'referral_triaged', actor: 'agent:triage', actor_name: 'Lamina', autonomy: 'automatic', metadata: {}, created_at: same },
    { event_type: 'triage_corrected', actor: 'user:a', actor_name: 'Dr. Avery Testwell', actor_is_you: true, autonomy: 'human', metadata: { changes: { suggested_modality: { from: 'econsult', to: 'in_person' } } }, created_at: at(30) },
    { event_type: 'document_viewed', actor: 'user:a', actor_name: 'Dr. Avery Testwell', autonomy: 'human', metadata: {}, created_at: at(20) },
  ]
  const rows = historyRows(history, physician)
  assert.deepEqual(rows.map((row) => row.sentence), ['You corrected the visit type to in-person', 'Lamina triaged the referral'])
  assert.equal(rows[0].who, 'Dr. Avery Testwell')
  assert.match(page, /all \? rows : rows\.slice\(0, HISTORY_VISIBLE\)/)
  assert.match(page, /Full audit log/, 'the full log stays reachable from Show all')
})

// ------------------------------------------------------------------ layout, slim mode, phones

test('layout (board 46): the decision column on the right, 240 px and sticky; chat open moves it to the tray; phones get a chip', () => {
  // Wide (>= 1180 px of page): On this page 160, the 600 px body at Home's x, the decision 240, 40 px apart.
  assert.match(css, /@container refpage \(min-width: 1180px\) \{\s*\.ref-quiet \.ref-layout \{ display: grid; grid-template-columns: 160px 600px 240px; column-gap: 40px;/)
  assert.match(css, /\.ref-quiet \.ref-next \{ grid-column: 3; grid-row: 1; position: sticky; top: 24px;/)
  assert.match(css, /\.ref-quiet \{[^}]*container: refpage \/ inline-size/, 'the layout follows the page width, so the open chat panel narrows it')
  assert.doesNotMatch(css, /ref-layout\.slim|ref-pinned|ref-show/, 'the slim mode, "Show details" and the pinned button are gone')
  assert.doesNotMatch(page, /Show details|ref-pinned/)
  // The decision is first in reading order; it leaves the page while the chat is open.
  assert.match(page, /\{!inTray && <aside className="ref-next" aria-label="Next step" ref=\{nextRef\}>\{kit\.card\('page'\)\}<\/aside>\}/)
  assert.match(page, /\{inTray && traySlot && createPortal\(<NextStepTray model=\{model\} open=\{trayOpen\}/)
  assert.match(page, /useEffect\(\(\) => \{ if \(!panelOpen\) setTrayOpen\(false\) \}, \[panelOpen\]\)/, 'the tray remembers its state while the panel stays open')
  // Phones: a "Next step" chip on the left of the ask bar opens the card as a bottom sheet.
  assert.match(page, /phone && !panelOpen && !nextInView && chipSlot/)
  assert.match(read('../src/quiet/AskLamina.tsx'), /<div className="calm-askbar-lead" ref=\{slotRef\('askbar-lead'\)\} \/>/)
  assert.match(read('../src/quiet/ConversationPanel.tsx'), /<div className="calm-panel-tray" ref=\{slotRef\('panel-tray'\)\} \/>\s*<div className="calm-panel-foot">/)
  assert.match(page, /<aside className="ref-next"[\s\S]*<OnThisPage \/>\s*<div className="ref-sections">/, 'the decision first in reading order (under the header when narrow)')
  for (const id of ['ref-reason', 'ref-clinical', 'ref-checklist', 'ref-requests', 'ref-documents', 'ref-contacts', 'ref-history']) assert.ok(view.includes(`'${id}'`), id)
})

test('the decision column, in order: Label, Row-title question, "Lamina suggests" with Why, the one-line conflict, the buttons in one row, a footnote', () => {
  const column = kit.slice(kit.indexOf('function DecisionColumn'), kit.indexOf('/** The conversation panel'))
  const order = ['ref-stage', 'ref-question', 'ns-suggests', '{why && <> {why}</>}', 'ns-conflict', 'ns-actions ns-row', 'ns-foot']
  let last = -1
  for (const marker of order) { const at = column.indexOf(marker); assert.ok(at > last, marker); last = at }
  assert.match(kit, /if \(variant === 'page'\) return <DecisionColumn /, 'the page variant is the light column')
  assert.match(css, /\.ref-quiet \.ref-next-card\.ns-column \{ border: 0; border-left: 1px solid var\(--qs-border\);/, 'a 1px line on the left, no card')
  const model = nextStepModel(detail(), physician)
  assert.equal(model.line, 'Lamina: accept · routine · in-person.')
  assert.deepEqual(model.choices, ['Accept', 'Routine', 'In person'])
  assert.deepEqual(model.actions.map((action) => action.label), ['Accept', 'Redirect', 'Decline'])
})

test('a possible fit reads "Lamina: possible fit · your call" on the card and in Why (never "a closer look")', () => {
  const possible = { ...detail().recommendation, fit: 'possible' }
  const model = nextStepModel(detail({ recommendation: possible, effective_triage: { ...detail().effective_triage, fit: 'possible' } }), physician)
  assert.equal(model.line, 'Lamina: possible fit · your call · routine · in-person.')
  const why = whyModel(detail({ recommendation: possible, effective_triage: { ...detail().effective_triage, fit: 'possible' } }), physician)
  assert.match(why.headline, /^Possible fit · your call · routine priority/)
  assert.doesNotMatch(read('../src/quiet/referralView.ts'), /closer look/i)
})

test('the shell publishes whether the panel is open', () => {
  let calls = 0
  const off = subscribePanelOpen(() => { calls += 1 })
  setPanelOpen(true)
  assert.equal(getPanelOpen(), true)
  setPanelOpen(true)
  setPanelOpen(false)
  off()
  assert.equal(calls, 2, 'only real changes notify')
  assert.match(read('../src/quiet/QuietShell.tsx'), /useEffect\(\(\) => \{ setPanelOpen\(panel\.open\) \}, \[panel\.open\]\)/)
})

// ------------------------------------------------------------------ truthfulness cleanup

test('no referral packet: the card says so, shows no triage suggestion, and offers to ask for or attach it', () => {
  const noPacket = detail({ packet: { status: 'no_documents', facts: [] }, allowed_actions: ['accept', 'redirect', 'decline', 'request_information', 'upload_document'] })
  const model = nextStepModel(noPacket, physician)
  assert.equal(model.line, 'No referral packet yet.')
  assert.doesNotMatch(model.line, /Lamina:/)
  // Why stays (staff's "Fix intake details" lives there); the pop-up says there is nothing to suggest yet.
  assert.match(kit, /No referral packet yet, so Lamina has no triage to suggest\./)
  assert.deepEqual(model.actions.map((action) => [action.label, action.primary]),
    [['Ask for the packet', true], ['Attach the packet', false], ['Accept', false], ['Redirect', false], ['Decline', false]])
  const staffModel = nextStepModel({ ...noPacket, allowed_actions: ['mark_ready', 'escalate', 'request_information', 'upload_document'] }, staff)
  assert.equal(staffModel.question, 'Get Ruth’s referral packet')
  assert.ok(!staffModel.actions.some((action) => action.id === 'accept'))
  assert.match(kit, /'Please send the referral packet: the referral letter, recent clinical notes and results\.'/)
})

test('staff still checking: the physician may decide now, and is told so in one line', () => {
  const model = nextStepModel(detail({ phase: { key: 'to_check', owner: 'staff', label: 'Staff still checking', needs_you: false } }), physician)
  assert.equal(model.stage, 'Staff still checking')
  assert.ok(model.actions.some((action) => action.id === 'accept'))
  assert.equal(model.note, 'You can decide now or wait for them.')
})

test('Settle says what happened, from the recorded correction', () => {
  assert.match(kit, /Lamina had suggested <strong>\{valueWord\(correction\.agent_value\)\}<\/strong>; \{corrector === 'you' \? 'you' : corrector\} changed it to/)
})

test('Activity: Lamina reading a document is "Read by Lamina" with a filled dot; Received stays copper', async () => {
  const { stageOf } = await import('../src/quiet/activity.ts')
  assert.deepEqual(stageOf({ stage: 'Read', event_type: 'intake_extracted' }), { words: 'Read by Lamina', dot: 'done' })
  assert.deepEqual(stageOf({ stage: 'Received', event_type: 'intake_document_received' }), { words: 'Received', dot: 'received' })
})

test('structured items from the office are a packet: the suggestion stays', () => {
  const base = detail()
  const sent = detail({ packet: { status: 'no_documents', facts: [] }, referral: { ...base.referral, submitted_items: [{ key: 'recent_dexa', value: 'T-score -2.8', observed_date: '2026-10-01' }] } })
  assert.notEqual(nextStepModel(sent, physician).line, 'No referral packet yet.')
})
