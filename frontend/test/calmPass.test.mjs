/**
 * Calm pass (design_references/calm_mockups): show less, hide nothing. The panel's open/close
 * state, Home's three-row limit and grouping, the dialogs' focus handling, Activity's stages and
 * days, the onboarding "not a physician" path, short answers and first-load motion.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PANEL_CLOSED, panelReducer, registerPanelHost, openPanel, shortAnswer, sourcesLabel, setAskScope, getAskScope } from '../src/quiet/askState.ts'
import { calmHome, groupOf, itemKey, narrativeOf, ROW_LIMIT, rowText, waitingItems } from '../src/quiet/needs.ts'
import { focusableIn, nextFocus } from '../src/quiet/focus.ts'
import { byDay, matchesFilter, stageOf, TODAY_ROWS } from '../src/quiet/activity.ts'
import { patientRows, tabOf, tabRows, PAGE_ROWS } from '../src/quiet/patients.ts'
import { fitQuestions, fitWhy } from '../src/quiet/fit.ts'
import { agentModeLine, movingLine } from '../src/quiet/homeLines.ts'
import { motionClasses, SETTLE_MS } from '../src/quiet/motion.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
const quiet = (name) => read(`../src/quiet/${name}`)
const physician = { physician: true, doctor: 'Dr. Avery Testwell' }
const staff = { physician: false, doctor: 'Dr. Avery Testwell' }
const item = (kind, extra = {}) => ({ kind, title: `${kind} title`, path: `/me/x/${kind}`, action: 'Review', ...extra })

// ------------------------------------------------------------------ the conversation panel

test('panel: opening carries the question once; closing keeps the thread; the bar hides while open', () => {
  const ask = { text: 'Where is Jordan’s referral?', page: 'home', subject: null, send: true, from: '/me/home' }
  const opened = panelReducer(PANEL_CLOSED, { type: 'open', ask })
  assert.equal(opened.open, true)
  assert.equal(opened.ask, ask)
  assert.equal(opened.opened, 1)
  const taken = panelReducer(opened, { type: 'taken' })
  assert.equal(taken.ask, null, 'the question is taken exactly once')
  assert.equal(taken.open, true)
  const closed = panelReducer(taken, { type: 'close' })
  assert.equal(closed.open, false)
  assert.equal(panelReducer(closed, { type: 'close' }), closed, 'closing a closed panel changes nothing')
  assert.equal(panelReducer(closed, { type: 'open' }).opened, 2, 'reopening (no question) counts, so focus moves in again')
  // The shell hides the bar while the panel is open, and the deep link keeps working.
  const shell = quiet('QuietShell.tsx')
  assert.match(shell, /const showBar = !panel\.open && !onConversationPage/)
  assert.match(shell, /\{showBar && <AskBar /)
  assert.match(read('../src/Pilot.tsx'), /case 'ask': return gate\(null, \(status\) => <ConversationPage /)
})

test('panel host: asks open the panel inside the shell; without a shell they fall back to /me/ask', () => {
  const seen = []
  assert.equal(openPanel({ text: 'x', page: 'home', subject: null, send: true, from: '' }), false, 'no shell: the caller navigates to /me/ask')
  const unregister = registerPanelHost((ask) => seen.push(ask))
  assert.equal(openPanel({ text: 'hello', page: 'patients', subject: null, send: true, from: '' }), true)
  assert.equal(seen[0].text, 'hello')
  unregister()
  assert.equal(openPanel({ text: 'again', page: 'home', subject: null, send: true, from: '' }), false)
  assert.match(quiet('AskLamina.tsx'), /if \(openPanel\(ask\)\) return\s+setPendingAsk\(ask\)\s+navigate\(pilotPaths\.ask\)/)
})

test('panel: 440 px on the right, the column shifts with a ~380 ms ease-out width transition; a full-screen sheet on phones', () => {
  const css = quiet('calm.css')
  assert.match(css, /\.calm-panel \{[^}]*width: 0;[^}]*transition: width 380ms cubic-bezier\(\.2, \.7, \.2, 1\)/)
  assert.match(css, /\.calm-panel\.open \{ width: 440px;/)
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*\.calm-panel \{ position: fixed; inset: 0;[^}]*transform: translateY\(100%\)/)
  assert.match(css, /\.calm-askbar-row \{ flex: none;/, 'the bar is in the layout flow at the bottom, not floating')
  assert.doesNotMatch(css, /\.calm-askbar-row \{[^}]*position: (fixed|absolute)/)
  const panel = quiet('ConversationPanel.tsx')
  assert.match(panel, /aria-label="Conversation with Lamina"/)
  assert.match(panel, /inert=\{!state\.open\}/, 'closed: out of the tab order')
  assert.match(panel, /if \(event\.key === 'Escape'\) \{ event\.stopPropagation\(\); onClose\(\) \}/)
  assert.match(panel, /Recent questions/, 'the old Continue rail lives in the empty state')
})

test('page scope: a referral page makes the bar ask about its patient; leaving clears it', () => {
  const subject = { referralId: 'r1', patientName: 'Jordan Lee', referralType: 'Thyroid nodule' }
  setAskScope({ page: 'referral', subject })
  assert.equal(getAskScope().subject.patientName, 'Jordan Lee')
  setAskScope(null)
  assert.equal(getAskScope(), null)
  assert.match(quiet('ReferralPage.tsx'), /<AskScopeFor page="referral"/)
  assert.match(read('../src/PilotIntake.tsx'), /<AskScopeFor page="patient"/)
  for (const page of ['HomePage.tsx', 'PatientsPage.tsx', 'ActivityPage.tsx']) assert.match(quiet(page), /useAskScope\('/)
})

test('short answers: one or two paragraphs; the rest folds behind "Based on N sources"', () => {
  const plain = shortAnswer({ paragraphs: ['Ready for your decision.', 'Front desk marked it complete at 2:30 pm.', 'One more thing.'], bullets: ['Packet · received Nov 27', 'Checklist · today'] })
  assert.deepEqual(plain.shown, ['Ready for your decision.', 'Front desk marked it complete at 2:30 pm.'])
  assert.deepEqual(plain.foldedParagraphs, ['One more thing.'])
  assert.equal(plain.sources, 3)
  assert.equal(sourcesLabel(1), 'Based on 1 source')
  assert.equal(sourcesLabel(3), 'Based on 3 sources')
  const long = shortAnswer({ paragraphs: ['a'.repeat(250), 'b'.repeat(120)], bullets: [] })
  assert.equal(long.shown.length, 1, 'two long paragraphs: only the first shows')
  const list = shortAnswer({ paragraphs: ['Two are waiting on the referring office:'], bullets: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] })
  assert.deepEqual(list.list, ['A', 'B', 'C', 'D', 'E'], 'a list answer keeps its first five lines')
  assert.deepEqual(list.foldedBullets, ['F', 'G'])
  assert.equal(shortAnswer({ paragraphs: ['Done.'], bullets: [] }).sources, 0, 'nothing to fold: no sources button')
  assert.match(quiet('conversation.tsx'), /aria-expanded=\{open\}/)
})

// ------------------------------------------------------------------ Home: three rows, grouping

test('Home: at most three rows; the rest is one summary line; fit questions are ONE entry', () => {
  const items = [
    item('correction_conflict', { referral_id: 'r1', patient_name: 'Ruth Abernathy' }),
    item('ready_for_review', { referral_id: 'r2', patient_name: 'Morgan Rivera', status: 'Ready for your decision', detail: 'Diabetes · possible duplicate record, staff checking' }),
    item('ready_for_review', { referral_id: 'r3', patient_name: 'Iris Delacroix', status: 'Ready for your decision · 1 item still open' }),
    item('triage_uncertain', { referral_id: 'r4', patient_name: 'Elena Marsh', title: 'I’m not sure about Elena Marsh’s referral' }),
    item('triage_uncertain', { referral_id: 'r5', patient_name: 'Daniel Hargrove', title: 'I’m not sure about Daniel Hargrove’s referral' }),
    item('triage_uncertain', { referral_id: 'r6', patient_name: 'Tomas Whitfield', title: 'I’m not sure about Tomas Whitfield’s referral' }),
    item('learning_question', { question_id: 'q1', title: 'Should I treat X as Y?' }),
    item('readiness_review', { title: 'Your agent’s readiness review is available' }),
  ]
  const calm = calmHome(items, physician)
  assert.equal(calm.total, 8)
  assert.equal(calm.rows.length, ROW_LIMIT)
  assert.equal(ROW_LIMIT, 3)
  assert.deepEqual(calm.rows.map((row) => row.name), ['Ruth Abernathy', 'Morgan Rivera', 'Iris Delacroix'])
  assert.ok(calm.rows.every((row) => !/not sure about/.test(row.name + row.reason)), 'never several "I’m not sure about X’s referral" rows')
  assert.deepEqual(calm.also.map((phrase) => phrase.text), ['4 fit questions', 'your agent’s readiness review'])
  assert.equal(calm.fit.length, 4, 'learning questions and fit/routing referrals are grouped')
  // Every item is reachable: a row, the fit pop-up, or See all.
  const listed = new Set(calm.groups.flatMap((group) => group.items.map((entry) => entry.key)))
  for (const entry of items) assert.ok(listed.has(itemKey(entry)), `See all lists ${entry.kind}`)
  assert.deepEqual(calm.groups.map((group) => `${group.title} · ${group.items.length}`), ['Your decisions · 3', 'Fit questions · 4', 'Your agent · 1'])
  const story = narrativeOf(calm, physician)
  assert.equal(story.lead, 'Eight things are waiting for you.')
  assert.equal(story.start.name, 'Ruth Abernathy')
  assert.equal(story.why, 'your correction differs from a newer rule')
})

test('Home rows: two lines (serif name, one short reason); the status is never repeated in a third line', () => {
  const ready = rowText(item('ready_for_review', { patient_name: 'Morgan Rivera', status: 'Ready for your decision', detail: 'Diabetes · possible duplicate record, staff checking' }), physician)
  assert.deepEqual(ready, { name: 'Morgan Rivera', reason: 'Ready for your decision · possible duplicate record, staff checking' })
  assert.deepEqual(rowText(item('draft_request', { title: 'Information request for Lena Fischer' }), staff), { name: 'Lena Fischer', reason: 'Request ready to send' })
  assert.equal(rowText(item('triage_review', { patient_name: 'Fox Flag' }), staff).reason, 'Check it and mark it ready for Dr. Avery Testwell')
  assert.match(rowText(item('possible_duplicate', { patient_name: 'A Person', title: 'Check whether A Person and B Person are the same patient' }), staff).reason, /^May be the same patient as B Person · nothing merged/)
  const home = quiet('HomePage.tsx')
  // v3: the name links to the referral page; Review / Resolve still open the pop-up.
  assert.match(home, /<RowText name=\{row\.name\} reason=\{row\.reason\} href=\{referralHref\(row\.item, pilotPaths\.referral\)\} navigate=\{navigate\} \/>/)
  const rowTextSource = quiet('RowText.tsx')
  assert.match(rowTextSource, /<button type="button" className="calm-row-reason" aria-expanded=\{open\}/, 'the whole reason is reachable by tapping, not only on hover')
  assert.match(quiet('calm.css'), /\.calm-row-text\.open \.calm-row-reason \{ white-space: normal;/)
  assert.doesNotMatch(home, /quiet-row-status|row\.item\.status\}/, 'no third status line')
  assert.equal((home.match(/className="calm-pill primary"/g) ?? []).length, 1, 'one filled button per row')
})

test('Home: with little other work the fit questions take one grouped row; later moves a row out, never away', () => {
  const items = [item('ready_for_review', { referral_id: 'r1', patient_name: 'A' }), item('triage_uncertain', { referral_id: 'r2', patient_name: 'B' }), item('learning_question', { question_id: 'q', title: 'Q?' })]
  const calm = calmHome(items, physician)
  assert.deepEqual(calm.rows.map((row) => row.name), ['A', 'Two fit questions'])
  assert.equal(calm.rows[1].action, 'Answer')
  assert.equal(calm.also.length, 0)
  const later = calmHome(items, physician, [itemKey(items[0])])
  assert.equal(later.setAside, 1)
  assert.equal(later.rows[0].name, 'Two fit questions')
  assert.ok(later.groups.some((group) => group.items.some((entry) => entry.key === itemKey(items[0]))), 'still in See all')
})

test('staff Home: their tasks (duplicate checks, untold declines, packets to send) with the same limit and grouping', () => {
  const home = {
    needs_you: [
      item('triage_review', { referral_id: 'r1', patient_name: 'Fox Flag', place: 'home' }),
      item('possible_duplicate', { referral_id: 'r2', patient_name: 'Dee Dupe', title: 'Check whether Dee Dupe and Dee D. are the same patient', place: 'home' }),
      item('notify_office', { referral_id: 'r3', patient_name: 'Dan Decline', title: 'Tell the referring office about Dan Decline’s decline', place: 'inbox' }),
      item('triage_review', { referral_id: 'r4', patient_name: 'Cy Check', place: 'home' }),
    ],
    prepared: [item('draft_request', { referral_id: 'r5', title: 'Information request for Lena Fischer' }), item('draft_request', { referral_id: 'r6', title: 'Information request for Pat Packet' })],
    waiting: [], done: [], learned: [], since: '', role: 'staff', briefing: { lead: '', detail: '', tail: '', away: '' },
  }
  const items = waitingItems(home)
  assert.equal(items.length, 6, 'the old inbox items are on Home now, each once')
  const calm = calmHome(items, staff)
  assert.equal(calm.rows.length, 3)
  assert.deepEqual(calm.rows.map((row) => row.name), ['Fox Flag', 'Dee Dupe', 'Dan Decline'], 'most urgent first (the server’s order)')
  assert.deepEqual(calm.also.map((phrase) => phrase.text), ['1 more referral to check', '2 requests to send'])
  assert.deepEqual(calm.groups.map((group) => group.title), ['Referrals to check', 'Requests to send', 'Possible duplicates', 'Tell the referring office'])
  assert.equal(groupOf(items.find((entry) => entry.kind === 'notify_office'), staff), 'office')
  assert.equal(narrativeOf(calm, staff).lead, 'Six things are waiting for you.')
  assert.doesNotMatch(narrativeOf(calm, staff).why, /\bI\b/, 'staff never read the agent as "I"')
})

test('Home sentences: moving without you, and the agent’s mode', () => {
  const now = new Date('2026-11-28T20:00:00Z')
  const home = {
    waiting: [item('waiting_staff', { title: 'A — with staff, request to send' }), item('waiting_staff', { title: 'B — with staff for checking' }), item('waiting_sender', { title: 'C — waiting on the referring office' })],
    done: [{ kind: 'sender_response_received', title: 'Referring office replied: D', at: '2026-11-28T18:00:00Z', path: '/' }],
    needs_you: [], prepared: [], learned: [], since: '', role: 'physician', briefing: { lead: '', detail: '', tail: '', away: '' },
  }
  assert.equal(movingLine(home, physician, now), 'Two referrals are with staff. One information request is out with the referring office. One reply came in today, and one request is prepared for staff to send, not sent yet.')
  assert.equal(movingLine(home, staff, now), 'Two referrals are moving without you: two with other staff. One information request is out with the referring office. One reply came in today, and one request is prepared for staff to send, not sent yet.')
  assert.equal(movingLine({ ...home, waiting: [], done: [] }, physician, now), 'Nothing is with anyone else right now.')
  assert.equal(agentModeLine({ lifecycle: { state: 'shadow', label: 'Shadow', stages: [] } }, physician), 'Your agent is in shadow mode: it recommends, you decide.')
  assert.equal(agentModeLine({ lifecycle: { state: 'shadow', label: 'Shadow', stages: [] } }, staff), 'Dr. Avery Testwell’s agent is in shadow mode: it recommends, Dr. Avery Testwell decides.')
})

// ------------------------------------------------------------------ dialogs

test('dialogs: Tab wraps inside, Escape closes, focus returns to the opener, aria-modal and a label', () => {
  const [a, b, c] = ['first', 'middle', 'last']
  assert.equal(nextFocus([a, b, c], c, false), a, 'Tab on the last control wraps to the first')
  assert.equal(nextFocus([a, b, c], a, true), c, 'Shift+Tab on the first wraps to the last')
  assert.equal(nextFocus([a, b, c], b, false), null, 'inside: the browser moves focus normally')
  assert.equal(nextFocus([a, b, c], 'outside', false), a, 'focus somehow outside is pulled back in')
  assert.equal(nextFocus([], a, false), null)
  const fake = { querySelectorAll: () => [{ getAttribute: () => null, hidden: false, id: 1 }, { getAttribute: () => 'true', hidden: false, id: 2 }, { getAttribute: () => null, hidden: true, id: 3 }] }
  assert.deepEqual(focusableIn(fake).map((el) => el.id), [1], 'aria-hidden and hidden controls are skipped')
  const dialog = quiet('Dialog.tsx')
  assert.match(dialog, /role="dialog" aria-modal="true" aria-label=\{label\}/)
  assert.match(dialog, /if \(event\.key === 'Escape'\) \{ event\.preventDefault\(\); close\.current\(\); return \}/)
  assert.match(dialog, /const opener = document\.activeElement instanceof HTMLElement \? document\.activeElement : null/)
  assert.match(dialog, /if \(opener && document\.contains\(opener\)\) opener\.focus\(\)/, 'focus returns to what opened it')
  assert.match(dialog, /root\?\.setAttribute\('inert', ''\)/, 'the page behind is inert while open')
  assert.match(dialog, /;\(first \?\? node\)\?\.focus\(\)/, 'focus moves in')
  for (const name of ['SeeAll.tsx', 'FitQuestions.tsx']) assert.match(quiet(name), /<Dialog label=/)
})

test('fit questions: one at a time, real endpoints, a free-text fallback, and a closing state', () => {
  const items = [item('learning_question', { question_id: 'q1', title: 'Should Thyroid nodule referrals be in person?', detail: 'Based on your recent corrections' }),
    item('triage_uncertain', { referral_id: 'r1', patient_name: 'Elena Marsh', referral_type: 'Thyroid nodule' })]
  const referrals = [{ id: 'r1', patient_name: 'Elena Marsh', patient_age: 49, referral_type: 'Thyroid nodule', sender_name: 'Dr. Casey Placeholder', reason: '1.2 cm nodule, benign features', fit: 'unknown' }]
  const [learning, referral] = fitQuestions(items, referrals, physician)
  assert.equal(learning.kind, 'learning')
  assert.equal(referral.name, 'Elena Marsh, 49')
  assert.equal(referral.meta, 'Thyroid nodule · from Dr. Casey Placeholder')
  assert.match(referral.question, /1\.2 cm nodule/)
  assert.equal(referral.why, fitWhy('unknown', true))
  const popup = quiet('FitQuestions.tsx')
  assert.match(popup, /answerLearningQuestion\(current\.item\.question_id!, 'yes'\)/)
  assert.match(popup, /answerLearningQuestion\(current\.item\.question_id!, 'ignore'\)/)
  assert.match(popup, /answerLearningQuestion\(current\.item\.question_id!, 'depends', note\.trim\(\)\)/)
  assert.match(popup, /teachAgent\(/, 'no structured options: a short free-text note to the agent (a suggestion, never a decision)')
  assert.match(popup, /It depends, let me explain/)
  assert.match(popup, /Skip for now/)
  assert.match(popup, /`Question \$\{index \+ 1\} of \$\{list\.length\}/)
  assert.match(popup, /All answered\.|answered\./)
  assert.match(popup, /className="calm-dashes" aria-hidden="true"/)
})

// ------------------------------------------------------------------ first-load motion

test('fade-up: greeting, narrative, rows ~100 ms apart; first render only; off under reduced motion', () => {
  const live = motionClasses(false)
  assert.equal(live('calm-row'), 'calm-row calm-in')
  assert.deepEqual(live.delay(480), { animationDelay: '480ms' })
  const settled = motionClasses(true)
  assert.equal(settled('calm-row'), 'calm-row', 'after the first load: no animation on refetch')
  assert.equal(settled.delay(480), undefined)
  assert.ok(SETTLE_MS >= 700 && SETTLE_MS <= 1000, 'the whole sequence ends near 700 ms')
  const home = quiet('HomePage.tsx')
  assert.match(home, /const rowDelay = \(index: number\) => 160 \+ index \* 60/)
  assert.match(home, /motion\.delay\(0\)[\s\S]*motion\.delay\(60\)/, 'the greeting, then the narrative')
  const css = quiet('calm.css')
  assert.match(css, /\.calm-in \{ animation: calmIn 360ms ease-out both; \}/)
  // Last element: footer at 160 + 3*60 + 40 = 380 ms, plus 360 ms = ~740 ms.
  assert.ok(160 + 3 * 60 + 40 + 360 <= 760)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.calm-in, \.calm-dialog \{ animation: none; \}/)
})

// ------------------------------------------------------------------ Patients and Activity

test('Patients: tabs Your move / Waiting on others / Closed; ten rows then Show more; closed in the last two weeks', () => {
  const now = new Date('2026-11-29T12:00:00Z')
  const ref = (id, extra) => ({ id, patient_name: `P ${id}`, referral_type: 'Thyroid nodule', sender_name: 'Dr. S', received_at: '2026-11-20T10:00:00Z', status: 'triaged', priority: 'routine', ...extra })
  const rows = patientRows([
    ref('a', { phase: { key: 'ready', owner: 'you', label: 'Ready for your decision', needs_you: true } }),
    ref('b', { phase: { key: 'waiting_office', owner: 'office', label: 'Waiting on the referring office', needs_you: false } }),
    ref('c', { status: 'declined', office_notified: false, phase: { key: 'declined', owner: 'none', label: 'Declined', needs_you: false } }),
    ref('d', { status: 'accepted', updated_at: '2026-11-27T10:00:00Z', phase: { key: 'accepted', owner: 'none', label: 'Accepted · book in your scheduler', needs_you: false } }),
    ref('e', { status: 'accepted', updated_at: '2026-10-01T10:00:00Z', phase: { key: 'accepted', owner: 'none', label: 'Accepted · book in your scheduler', needs_you: false } }),
  ])
  const tab = Object.fromEntries(rows.map((row) => [row.lead.id, tabOf(row)]))
  assert.deepEqual(tab, { a: 'mine', b: 'others', c: 'others', d: 'closed', e: 'closed' }, 'an untold decline is still someone’s move')
  const closed = tabRows(rows, 'closed', '', now)
  assert.deepEqual(closed.shown.map((row) => row.lead.id), ['d', 'e'])
  assert.equal(closed.older, 1, 'older than two weeks: behind "Show N older"')
  assert.equal(PAGE_ROWS, 10)
  const page = quiet('PatientsPage.tsx')
  assert.match(page, /role="tablist" aria-label="Filter patients"/)
  assert.match(page, /'Nothing for you to do\. Shown so you know where each one stands\.'/)
  assert.match(page, /placeholder="Find a patient by name or problem"/)
  assert.doesNotMatch(page, /askLamina|looksLikeQuestion/, 'search is not the assistant: questions go through the bar')
  assert.match(page, /\+ New referral/)
  assert.match(page, /Possible duplicate/)
})

test('Activity: stage words with a dot (hollow prepared, filled done, copper received); Today / Yesterday / Earlier', () => {
  assert.deepEqual(stageOf({ stage: 'Prepared', event_type: 'missing_information_request_created' }), { words: 'Prepared · not sent', dot: 'prepared' })
  assert.deepEqual(stageOf({ stage: 'Sent', event_type: 'missing_information_request_sent' }), { words: 'Sent', dot: 'done' })
  assert.deepEqual(stageOf({ stage: 'Received', event_type: 'sender_response_received' }), { words: 'Received', dot: 'received' })
  assert.deepEqual(stageOf({ stage: null, event_type: 'referral_accepted' }), { words: 'Accepted', dot: 'done' })
  assert.deepEqual(stageOf({ stage: 'Proposed', event_type: 'learning_proposed' }), { words: 'Proposed · not confirmed', dot: 'prepared' })
  const entry = (id, day, extra = {}) => ({ id, at: `${day}T18:00:00Z`, day, event_type: 'referral_triaged', what: 'x', stage: 'Prepared', actor: 'Lamina', by_agent: true, referral_id: null, path: null, ...extra })
  const entries = [entry('1', '2026-11-28'), entry('2', '2026-11-27', { by_agent: false, actor: 'Front desk', actor_role: 'staff', stage: 'Sent' }), entry('3', '2026-11-25', { stage: 'Received', by_agent: false, actor: 'Fax line', actor_role: 'channel' })]
  const days = byDay(entries, { today: '2026-11-28', yesterday: '2026-11-27' })
  assert.deepEqual([days.today.length, days.yesterday.length, days.earlier.length], [1, 1, 1])
  assert.deepEqual(entries.filter((e) => matchesFilter(e, 'people')).map((e) => e.id), ['2'], 'channels aren’t people')
  assert.deepEqual(entries.filter((e) => matchesFilter(e, 'received')).map((e) => e.id), ['3'])
  assert.equal(TODAY_ROWS, 6)
  const page = quiet('ActivityPage.tsx')
  assert.doesNotMatch(page + quiet('activity.ts'), /each at its true stage/i)
  assert.match(page, /summary\.sentence/)
  assert.match(page, /<dl className="calm-numbers">/)
  // v3 (mockup 4): yesterday and older are one list, "Earlier this week" (or "Earlier"), ten at a time.
  assert.match(page, /const earlier = \[\.\.\.days\.yesterday, \.\.\.days\.earlier\]/)
  assert.match(page, /\{weekOnly \? 'Earlier this week' : 'Earlier'\}/)
  const css = quiet('calm.css')
  assert.match(css, /\.calm-dot\.prepared \{ border: 1\.5px solid var\(--q-slate\); background: transparent; \}/)
  assert.match(css, /\.calm-dot\.received \{ background: var\(--q-copper\); \}/)
})

// ------------------------------------------------------------------ typography, identity, budgets

test('typography and identity: the tokens from main, in one place; the LAMINA wordmark and the old mark', () => {
  // v3: the five styles (typeSystem.test.mjs); the fonts are still main's.
  const tokens = quiet('tokens.css')
  for (const token of ['--type-serif: "Newsreader", Georgia, serif', '--type-sans: "Inter"', '--type-title-size: 38px', '--type-heading-size: 22px',
    '--type-reading-size: 17px', '--type-interface-size: 15px', '--type-small-size: 13px']) assert.ok(tokens.includes(token), token)
  const shell = quiet('QuietShell.tsx')
  assert.match(shell, /<span className="calm-wordmark">LAMINA<\/span>/)
  assert.match(shell, /import laminaLogo from '\.\.\/assets\/lamina-logo-source\.png'/)
  const css = quiet('calm.css')
  // The wordmark is the logo: the only letter-spaced text.
  assert.match(css, /\.calm-wordmark \{[^}]*font-family: var\(--type-serif\);[^}]*letter-spacing: \.085em/)
  assert.match(css, /\.calm-askbar input, \.calm-followup input \{[^}]*font-family: var\(--type-serif\); font-size: var\(--type-reading-size\)/, 'both chat inputs are Reading')
  assert.match(css, /\.calm-nav-link \{[^}]*font-size: var\(--type-interface-size\)/)
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /font-family: (Newsreader|Inter)/, 'type comes only from the tokens')
})

test('calm budgets: one centred column (no rail), one input at the bottom, Patients’ search in the page', () => {
  for (const page of ['HomePage.tsx', 'PatientsPage.tsx', 'ActivityPage.tsx']) {
    assert.doesNotMatch(quiet(page), /<Rail|quiet-rail|RailSection/, `${page}: no right-hand rail`)
    assert.doesNotMatch(quiet(page), /<AskBox|<DockedAsk/, `${page}: no big ask box`)
  }
  assert.doesNotMatch(quiet('AskLamina.tsx'), /IntersectionObserver|quiet-dock|chips\.slice/, 'no scroll-docked bar, no chips on the pages')
  const css = quiet('calm.css')
  assert.match(css, /\.calm-page \{ max-width: 720px;/)
  assert.match(css, /\.calm-patients, \.calm-activity \{ max-width: 760px;/)
})

test('onboarding: "I’m not a physician" explains staff join by invitation and never pushes them into the NPI step', () => {
  const onboarding = read('../src/Onboarding.tsx')
  assert.match(onboarding, /I’m not a physician, I’m joining my practice’s staff/)
  assert.match(onboarding, /if \(screen === 'lookup' && notPhysician\) return <ClaimShell navigate=\{navigate\}>\s*<StaffJoinHelp /)
  assert.match(onboarding, /Staff join through an invitation/)
  assert.match(onboarding, /Profile & practice → Team → Invite someone/)
  assert.match(onboarding, /\{onConfirmed && <p className="onboarding-not-physician">/, 'pilot only: the demo’s onboarding is unchanged')
  assert.doesNotMatch(onboarding.slice(onboarding.indexOf('export function StaffJoinHelp')), /lookupOnboardingNpi|NPI_PURPOSE_COPY|Find my record/, 'the staff screen asks for no NPI')
})

test('two-step setup: step-by-step help, a copy button, a phone link instead of the QR, and where the code lives', () => {
  const access = read('../src/PilotAccess.tsx')
  assert.match(access, /Tap <strong>Add verification code<\/strong>/)
  assert.match(access, /Save it in <strong>Passwords<\/strong> as <strong>“Lamina”<\/strong>/)
  assert.match(access, /tap <strong>\+<\/strong>, and choose <strong>Scan QR code<\/strong>/)
  assert.match(access, /apps\.apple\.com\/app\/google-authenticator/)
  assert.match(access, /play\.google\.com\/store\/apps\/details\?id=com\.azure\.authenticator/)
  assert.match(access, /navigator\.clipboard\.writeText\(secret\)/)
  assert.match(access, /<a className="button-primary pilot-mfa-deeplink" href=\{enrollment\.uri\}>Add to my authenticator app<\/a>/)
  assert.match(quiet('calm.css'), /@media \(max-width: 640px\) \{\s*\.pilot-mfa-qr, \.pilot-mfa-wide \{ display: none; \}/)
  assert.match(access, /<h1>You’re set up<\/h1>/)
  assert.match(access, /Next time, open Settings → Passwords on your iPhone/)
  assert.doesNotMatch(access, /console\.(log|info|debug)\([^)]*secret/, 'the key is never logged')
})

test('the practice time zone is a practice setting; the referral page, Intake and Your agent use it', () => {
  const access = read('../src/PilotAccess.tsx')
  const security = access.slice(access.indexOf('export function SecuritySection'))
  assert.doesNotMatch(security.slice(0, security.indexOf('\n}\n')), /Practice time zone|updateTimeZone/, 'not under Sign-in & security any more')
  assert.match(access, /export function PracticeTimeZone/)
  // ux-agent: Settings is one pop-up; the time zone is under Practice (admins change it), not Sign-in and security.
  const settings = read('../src/quiet/Settings.tsx')
  const practice = settings.slice(settings.indexOf('function PracticeSection'), settings.indexOf('function TeamSection'))
  assert.match(practice, /<span>Time zone<\/span><select value=\{draftZone\}/)
  assert.match(practice, /if \(draftZone !== zone\) await updateTimeZone\(draftZone\)/)
  assert.doesNotMatch(settings.slice(settings.indexOf('function SecurityPane')), /updateTimeZone/)
  assert.match(read('../src/Pilot.tsx'), /const formatDateTime = \(iso: string\) => shortDateTimeLabel\(iso\)/)
  assert.match(read('../src/PilotIntake.tsx'), /const when = \(iso: string\) => shortDateTimeLabel\(iso\)/)
  for (const file of ['PilotAgent.tsx', 'quiet/AgentPages.tsx']) assert.match(read(`../src/${file}`), /const formatDate = \(iso: string \| null \| undefined\) => \(?iso \? fullDateLabel\(iso\) : '—'\)?/)
})

test('nothing lost: Recently viewed appears under the Patients search when it’s focused', async () => {
  const { recentlyViewed, patientRows } = await import('../src/quiet/patients.ts')
  const now = new Date('2026-11-29T12:00:00Z')
  const ref = (id, viewed) => ({ id, patient_name: id, referral_type: 'T', sender_name: 'S', received_at: '2026-11-01T00:00:00Z', status: 'triaged', viewed_at: viewed })
  const rows = patientRows([ref('a', '2026-11-28T10:00:00Z'), ref('b', null), ref('c', '2026-11-29T09:00:00Z'), ref('d', '2026-10-01T00:00:00Z')])
  assert.deepEqual(recentlyViewed(rows, now).map((row) => row.lead.id), ['c', 'a'], 'the reader’s own views, last two weeks, newest first')
  assert.match(quiet('PatientsPage.tsx'), /\{searching && !query && recent\.length > 0 && <p id=\{`\$\{findId\}-recent`\} className="calm-recent-viewed">Recently viewed:/)
})
