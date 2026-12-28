/* Home, quieter (boards 44-45): the Needs-you list rules, pure -- order, urgency display, paging,
 * "Also waiting", the narrative and "While you were away" -- plus static checks on the page. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  actionOf, alsoSentence, alsoWaiting, awayLine, baseRowsFor, categoryOf, filterLabel, homeStory, initialRows, initialState, isUrgent,
  showFewer, showNext, sortNeeds, orderLabel, toRow, visibleRows, watchLine, waitLabel, HOME_MAX_ROWS,
} from '../src/quiet/homeList.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const physician = { physician: true, doctor: 'Dr. Lucy Saruhashi (Fictional)' }
const staff = { physician: false, doctor: 'Dr. Saruhashi' }
const NOW = Date.parse('2026-12-26T18:00:00Z')
const hoursAgo = (hours) => new Date(NOW - hours * 3_600_000).toISOString()
let serial = 0
const decision = (name, hours, extra = {}) => ({ kind: 'ready_for_review', title: `${name} is ready for your decision`, path: `/me/referrals/r${++serial}`,
  referral_id: `r${serial}`, patient_name: name, referral_type: 'Diabetes management', arrived_at: hoursAgo(hours), key: `ready_for_review-r${serial}`, ...extra })
const fit = (name, hours) => ({ kind: 'triage_uncertain', title: `I’m not sure about ${name}’s referral`, path: `/me/referrals/f${++serial}`, referral_id: `f${serial}`,
  patient_name: name, referral_type: 'Resistant hypertension', arrived_at: hoursAgo(hours), key: `triage_uncertain-f${serial}` })
const rule = (hours) => ({ kind: 'proposed_learning', title: 'Confirm what I learned', detail: '“For osteoporosis referrals I also want a calcium level.”',
  path: '/me/agent?tab=teach', proposal_id: `p${++serial}`, arrived_at: hoursAgo(hours), key: `proposed_learning-p${serial}` })
const byRule = { urgent: true, urgent_source: { kind: 'physician_rule', text: 'Your rule: recurrent hypoglycaemia' } }
const byOffice = { urgent: true, urgent_source: { kind: 'referring_office', text: 'Marked urgent by Cha Family Medicine (Synthetic)' } }

/** The busy day (board 45): 2 urgent, 6 more decisions, 2 fit questions, 1 rule to confirm. */
function busyDay() {
  return [
    fit('Jordan Lee', 2), fit('Maria Santos', 5), rule(22),
    decision('Luis Ortega', 9), decision('Ingrid Solberg', 19), decision('Kwame Asante', 43), decision('Sofia Brennan', 50),
    decision('Arjun Mehta', 64), decision('Hana Kobayashi', 79),
    decision('Tonjit Askarov', 26, byOffice), decision('Elena Martinez', 36, byRule),
  ]
}

test('sort: urgent first (longest wait first), then everyone else by longest wait', () => {
  const sorted = sortNeeds(busyDay(), physician, NOW).map((item) => item.patient_name ?? item.title)
  assert.deepEqual(sorted.slice(0, 3), ['Elena Martinez', 'Tonjit Askarov', 'Hana Kobayashi'])
  assert.deepEqual(sorted.slice(3), ['Arjun Mehta', 'Sofia Brennan', 'Kwame Asante', 'Confirm what I learned', 'Ingrid Solberg', 'Luis Ortega', 'Maria Santos', 'Jordan Lee'])
})

test('sort: ties go decisions, then fit questions, then rules to confirm; unknown arrival waits least', () => {
  const same = [rule(10), fit('Jordan Lee', 10), decision('Priya Shah', 10)]
  assert.deepEqual(sortNeeds(same, physician, NOW).map((item) => item.kind), ['ready_for_review', 'triage_uncertain', 'proposed_learning'])
  const unknown = { ...decision('No Date', 1), arrived_at: null }
  assert.equal(sortNeeds([unknown, decision('Dated', 1)], physician, NOW)[0].patient_name, 'Dated')
})

test('urgency is shown ONLY from the server flag with a source -- never inferred here', () => {
  assert.equal(isUrgent(decision('A', 1, byRule)), true)
  assert.equal(isUrgent(decision('B', 1, byOffice)), true)
  assert.equal(isUrgent(decision('C', 1)), false, 'no flag, no tag')
  assert.equal(isUrgent(decision('D', 1, { urgent: true, urgent_source: null })), false, 'a flag without a source is not shown')
  assert.equal(isUrgent(decision('E', 1, { priority: 'urgent', status: 'Urgent' })), false, 'priority words never make it urgent')
  const row = toRow(decision('Elena Martinez', 36, byRule), physician, new Date(NOW))
  assert.equal(row.urgentSource, 'Your rule: recurrent hypoglycaemia')
  assert.doesNotMatch(read('../src/quiet/homeList.ts'), /priority/, 'homeList never reads a priority')
})

test('paging: 3 rows, then "Show next 5", then "Show next 3"; Show fewer goes back to 3', () => {
  const sorted = sortNeeds(busyDay(), physician, NOW)
  let state = initialState(sorted)
  let view = visibleRows(sorted, state, physician)
  assert.equal(view.rows.length, 3)
  assert.equal(view.next, 5)
  assert.equal(view.fewer, false)
  state = showNext(state, sorted)
  view = visibleRows(sorted, state, physician)
  assert.equal(view.rows.length, 8)
  assert.equal(view.next, 3)
  assert.equal(view.fewer, true)
  state = showNext(state, sorted)
  view = visibleRows(sorted, state, physician)
  assert.equal(view.rows.length, 11)
  assert.equal(view.next, 0)
  assert.equal(view.seeAll, false)
  assert.deepEqual(view.hidden, [])
  view = visibleRows(sorted, showFewer(sorted), physician)
  assert.equal(view.rows.length, 3)
})

test('paging: an urgent item is never hidden; Home stops at 15 and offers "See all in Needs you"', () => {
  const urgent = Array.from({ length: 5 }, (_, index) => decision(`Urgent ${index}`, index + 1, byOffice))
  const sorted = sortNeeds([...urgent, decision('Other', 100)], physician, NOW)
  assert.equal(initialRows(sorted), 5)
  assert.equal(visibleRows(sorted, initialState(sorted), physician).rows.filter(isUrgent).length, 5)
  const many = sortNeeds(Array.from({ length: 22 }, (_, index) => decision(`P${index}`, index + 1)), physician, NOW)
  let state = initialState(many)
  for (let click = 0; click < 5; click += 1) state = showNext(state, many)
  const view = visibleRows(many, state, physician)
  assert.equal(view.rows.length, HOME_MAX_ROWS)
  assert.equal(view.next, 0)
  assert.equal(view.seeAll, true)
})

test('initial count: 3 rows, 2 in a window under 760px tall, never fewer than the urgent items', () => {
  assert.equal(baseRowsFor(900), 3)
  assert.equal(baseRowsFor(760), 3)
  assert.equal(baseRowsFor(759), 2)
  assert.equal(baseRowsFor(680), 2)
  const sorted = sortNeeds(busyDay(), physician, NOW)
  const urgentHere = sorted.filter(isUrgent).length
  assert.ok(urgentHere <= 2, 'the busy day has at most two urgent items')
  const short = visibleRows(sorted, initialState(sorted, 2), physician, 2)
  assert.equal(short.rows.length, 2)
  assert.equal(short.next, 5, 'then "Show next 5" as usual')
  assert.equal(short.fewer, false)
  const more = visibleRows(sorted, showNext(initialState(sorted, 2), sorted, 2), physician, 2)
  assert.equal(more.rows.length, 7)
  assert.equal(more.fewer, true)
  assert.equal(visibleRows(sorted, showFewer(sorted, 2), physician, 2).rows.length, 2)
  assert.equal(visibleRows(sorted, initialState(sorted, 3), physician, 3).rows.length, 3)
  // More urgent items than the base count: every urgent one shows, at either height.
  const urgent = Array.from({ length: 4 }, (_, index) => decision(`Urgent ${index}`, index + 1, byOffice))
  const mixed = sortNeeds([...urgent, decision('Other', 100), decision('Another', 120)], physician, NOW)
  for (const height of [900, 680]) {
    const base = baseRowsFor(height)
    assert.equal(initialRows(mixed, base), 4)
    const view = visibleRows(mixed, initialState(mixed, base), physician, base)
    assert.equal(view.rows.filter(isUrgent).length, 4)
  }
  const three = sortNeeds([...urgent.slice(0, 3), decision('Other', 100)], physician, NOW)
  assert.equal(initialRows(three, baseRowsFor(680)), 3, 'three urgent items in a short window: all three')
})

test('"Also waiting" counts only hidden items, drops empty kinds, and uses singulars and "and"', () => {
  const sorted = sortNeeds(busyDay(), physician, NOW)
  const view = visibleRows(sorted, initialState(sorted), physician)
  assert.equal(alsoSentence(alsoWaiting(view.hidden, physician)), 'Also waiting: 5 decisions, 2 fit questions and 1 rule to confirm.')
  assert.equal(alsoSentence(alsoWaiting([fit('A', 1)], physician)), 'Also waiting: 1 fit question.')
  assert.equal(alsoSentence(alsoWaiting([decision('A', 1), rule(2)], physician)), 'Also waiting: 1 decision and 1 rule to confirm.')
  assert.equal(alsoSentence(alsoWaiting([], physician)), '', 'hidden once everything is visible')
  assert.equal(filterLabel('fit'), 'Showing fit questions')
})

test('a filter shows that one kind in place', () => {
  const sorted = sortNeeds(busyDay(), physician, NOW)
  const view = visibleRows(sorted, { ...initialState(sorted), filter: 'fit' }, physician)
  assert.deepEqual(view.rows.map((item) => item.patient_name), ['Maria Santos', 'Jordan Lee'])
  assert.equal(view.next, 0)
})

test('Later: the row leaves, the next one moves up and every count follows; Undo puts it back in its place', () => {
  const all = busyDay()
  const sorted = sortNeeds(all, physician, NOW)
  const tonjit = sorted[1]
  const without = sortNeeds(all.filter((item) => item !== tonjit), physician, NOW)
  const view = visibleRows(without, initialState(without), physician)
  assert.deepEqual(view.rows.map((item) => item.patient_name), ['Elena Martinez', 'Hana Kobayashi', 'Arjun Mehta'])
  assert.equal(alsoSentence(alsoWaiting(view.hidden, physician)), 'Also waiting: 4 decisions, 2 fit questions and 1 rule to confirm.')
  assert.equal(without.length, 10, 'the Needs-you count drops at once')
  const back = sortNeeds([...all.filter((item) => item !== tonjit), tonjit], physician, NOW)
  assert.equal(back[1], tonjit, 'Undo: back in its place')
})

test('the row: name, "{reason} · waiting {time}" and the action for its kind', () => {
  const now = new Date(NOW)
  const row = toRow(decision('Tonjit Askarov', 26), physician, now, 'America/Los_Angeles')
  assert.equal(row.name, 'Tonjit Askarov')
  // {problem} · {one key detail} · waiting {time}: no status words the button (Review / Answer) already says.
  assert.equal(row.reason, 'Diabetes management')
  assert.equal(row.status, 'Diabetes management · ready for your decision', 'the full status stays in the row’s accessible name')
  assert.equal(row.wait, 'waiting since yesterday')
  assert.equal(toRow(decision('A', 1, { status: 'Ready for your decision · 1 item still open' }), physician, now).reason, 'Diabetes management · 1 item still open')
  assert.equal(toRow(decision('A', 1, { status: 'Flagged for your review' }), physician, now).reason, 'Diabetes management · flagged for your review')
  assert.equal(toRow(fit('A', 1), physician, now).reason, 'Resistant hypertension · your rules don’t clearly cover it')
  assert.equal(toRow({ ...fit('A', 1), title: 'Jordan Lee has a routing question' }, physician, now).reason, 'Resistant hypertension')
  assert.equal(toRow({ ...decision('A', 1), referral_type: null }, physician, now).reason, 'Ready for your decision', 'with no problem named, the status is the reason')
  const parts = read('../src/quiet/homeParts.tsx')
  assert.match(parts, /aria-label=\{`\$\{row\.name\}: \$\{row\.status\}/)
  assert.match(parts, /<span className="home-row-wait">\{`· \$\{row\.wait\}`\.replace\(' ', NBSP\)\}<\/span>/, 'the dot never ends a line')
  assert.match(read('../src/quiet/home.css'), /\.home-row-wait \{ white-space: nowrap; \}/)
  assert.equal(actionOf(decision('A', 1), physician), 'Review')
  assert.equal(actionOf(fit('A', 1), physician), 'Answer')
  assert.equal(actionOf(rule(1), physician), 'Confirm')
  assert.equal(actionOf({ ...decision('A', 1), kind: 'correction_conflict' }, physician), 'Correct')
  assert.equal(categoryOf(rule(1), physician), 'rules')
})

test('wait labels use the practice’s day', () => {
  const now = new Date('2026-12-26T18:00:00Z') // 10 am in Los Angeles
  assert.equal(waitLabel('2026-12-26T17:40:00Z', now, 'America/Los_Angeles'), 'waiting 20 minutes')
  assert.equal(waitLabel('2026-12-26T09:00:00Z', now, 'America/Los_Angeles'), 'waiting 9 hours')   // 1 am today there
  assert.equal(waitLabel('2026-12-26T07:00:00Z', now, 'America/Los_Angeles'), 'waiting since yesterday') // 11 pm yesterday there
  assert.equal(waitLabel('2026-12-22T20:00:00Z', now, 'America/Los_Angeles'), 'waiting 4 days')
  assert.equal(waitLabel(null, now), '')
})

test('narrative: names the urgent ones when there are any, never mentions urgency otherwise', () => {
  const busy = homeStory(sortNeeds(busyDay(), physician, NOW), physician)
  assert.equal(busy.lead, 'Eleven things need you today.')
  assert.equal(busy.urgentLead, 'Two are urgent:')
  assert.deepEqual(busy.urgent.map((item) => item.patient_name), ['Elena Martinez', 'Tonjit Askarov'])
  assert.equal(busy.tail, 'I’m keeping an eye on the rest.')
  const calm = homeStory(sortNeeds([decision('Tonjit Askarov', 26), fit('Jordan Lee', 4), fit('Maria Santos', 5)], physician, NOW), physician)
  assert.equal(calm.lead, 'Three things need you today.')
  assert.equal(calm.urgent.length, 0)
  assert.equal(calm.urgentLead, '')
  assert.equal(calm.start?.patient_name, 'Tonjit Askarov')
  assert.doesNotMatch(`${calm.lead} ${calm.startWhy} ${calm.tail}`, /urgent/i)
  assert.doesNotMatch(calm.startWhy, /·/, 'prose, not the row’s dots')
  // Sorted by wait, not judgment: the label and the page's sentence say so.
  assert.equal(orderLabel(sortNeeds(busyDay(), physician, NOW)), 'Most urgent first')
  assert.equal(orderLabel([decision('Tonjit Askarov', 26), fit('Jordan Lee', 4)]), 'Longest waiting first')
  assert.match(read('../src/quiet/HomePage.tsx'), /\{chip\(story\.start\)\} has waited longest: \{story\.startWhy\}\./)
  assert.doesNotMatch(read('../src/quiet/HomePage.tsx'), /most important/i)
  assert.equal(homeStory([], physician).lead, 'Nothing needs you right now.')
  assert.doesNotMatch(homeStory(sortNeeds(busyDay(), staff, NOW), staff).tail, /\bI\b/, 'staff never read the agent as "I"')
})

test('"While you were away": the agent’s work first, in its voice, then what people did', () => {
  assert.equal(awayLine({ done: [] }), 'Nothing changed since you were last here.')
  assert.equal(awayLine({ done: [], watch: { checked_today: 6, triaged_away: 6 } }), 'Since you were last here, I triaged 6 referrals.')
  assert.equal(awayLine({ done: [{ kind: 'sender_response_received' }, { kind: 'sender_response_received' }], watch: { checked_today: 6, triaged_away: 6 } }),
    'Since you were last here, I triaged 6 referrals and matched 2 replies to their requests.')
  assert.equal(awayLine({ done: [{ kind: 'sender_response_received' }, { kind: 'missing_information_request_sent' }], watch: { checked_today: 1, triaged_away: 1 } }, staff),
    `Since you were last here, ${staff.doctor}’s agent triaged 1 referral and matched 1 reply to its request. An information request went out.`)
  assert.equal(awayLine({ done: [{ kind: 'referral_accepted' }, { kind: 'something_new' }] }), 'Since you were last here, a referral was decided and one other thing changed.')
})

test('"Keeping watch": how many new referrals the agent checked today', () => {
  assert.equal(watchLine(null), 'Keeping watch')
  assert.equal(watchLine({ watch: { checked_today: 0, triaged_away: 0 } }), 'Keeping watch')
  assert.equal(watchLine({ watch: { checked_today: 1, triaged_away: 0 } }), 'Keeping watch · 1 new referral checked today')
  assert.equal(watchLine({ watch: { checked_today: 6, triaged_away: 2 } }), 'Keeping watch · 6 new referrals checked today')
})

test('Home page: the parts of boards 44-45, and every row is the same', () => {
  const home = read('../src/quiet/HomePage.tsx')
  for (const text of ['Keeping watch', 'Needs you', 'orderLabel(sorted)', 'Show next', 'Show fewer', 'See all in Needs you', 'moved to Later. ', 'Undo',
    'That’s everything for now. I’ll bring anything new here.', 'See activity', 'Lamina isn’t for emergencies. Urgent referrals still follow your office’s usual process.']) {
    assert.ok(home.includes(text), text)
  }
  assert.match(home, /role="status"/, 'the Undo line is a status')
  assert.equal((home.match(/<NeedsRow /g) ?? []).length, 1, 'one row component for every row')
  assert.doesNotMatch(home, /See what I checked|Moving without you/)
})

test('the row: the whole row opens the item, the name is a real link, buttons stop the click, no wrapping link', () => {
  const parts = read('../src/quiet/homeParts.tsx')
  const row = parts.slice(parts.indexOf('export function NeedsRow'), parts.indexOf('export function UrgentTag'))
  assert.match(row, /<li [^>]*onClick=\{leaving \? undefined : \(\) => onOpen\(row\)\}/)
  assert.match(row, /<a className="home-row-link" href=\{href\}/)
  assert.match(row, /const stop = \(action: \(\) => void\) => \(event: MouseEvent\) => \{ event\.stopPropagation\(\); action\(\) \}/)
  assert.match(row, /onClick=\{stop\(\(\) => onLater\(row\)\)\}/)
  assert.match(row, /onClick=\{stop\(\(\) => onOpen\(row\)\)\}/)
  assert.doesNotMatch(row, /<a [^>]*>\s*<div/, 'no link wraps the row')
  // Opening never removes the row: only the server's list (the work done) or Later does.
  const home = read('../src/quiet/HomePage.tsx')
  const open = home.slice(home.indexOf('const open = '), home.indexOf('const filterTo'))
  assert.doesNotMatch(open, /later|setHidden|defer/i)
})

test('the urgent tag: "Urgent", focusable, aria-label with the source, a tooltip on hover or focus', () => {
  const parts = read('../src/quiet/homeParts.tsx')
  assert.match(parts, /<span className="home-urgent" tabIndex=\{0\} role="note" aria-label=\{`Urgent: \$\{source\}`\}/)
  const css = read('../src/quiet/home.css')
  assert.match(css, /\.home-urgent \{[^}]*background: var\(--home-copper-ground\)[^}]*color: var\(--home-copper-ink\)/)
  assert.match(css, /--home-copper-ink: #8a4630;/)
  assert.match(css, /--home-copper-ground: #f6ebdd;/)
  assert.match(css, /\.home-urgent:hover \.home-urgent-tip, \.home-urgent:focus \.home-urgent-tip \{ opacity: 1;/)
})

test('Home styles: the shared 600px frame, board 45 at the canvas’s scale, the pulse, the motion, and reduced motion turns it all off', () => {
  const css = read('../src/quiet/home.css')
  assert.doesNotMatch(css, /max-width: 680px/, 'the column is the shared page frame (frame.css)')
  assert.match(read('../src/quiet/HomePage.tsx'), /return <PageFrame label="Home" className="home-quiet" title=\{greeting\}/)
  // Board 45 as the canvas renders it (about 87%): narrative 19, names 15, reasons 12.5, buttons 12.5.
  for (const token of ['--home-narrative-size: 19px', '--home-name-size: 15px', '--home-reason-size: 12.5px', '--home-button-size: 12.5px',
    '--home-label-size: 11px', '--home-small-size: 11.5px', '--home-more-size: 13.5px']) assert.ok(css.includes(token), token)
  assert.match(css, /\.home-row \{[^}]*gap: 20px;[^}]*padding: 14px 12px;/)
  assert.match(css, /\.home-button \{[^}]*border-radius: 7px;[^}]*padding: 6px 13px;/)
  assert.match(css, /\.home-button\.primary \{ min-width: 80px; \}/, 'Answer, Review and Confirm are one width, so every Later lines up')
  assert.match(css, /\.home-row-reason \{[^}]*-webkit-line-clamp: 2;/, 'the reason wraps to two lines before it is cut')
  assert.doesNotMatch(css, /\.home-row-why \{[^}]*nowrap/, 'no one-line ellipsis before "· waiting"')
  assert.match(css, /animation: homeWatch 2\.4s/)
  assert.match(css, /animation: homeIn 420ms ease-out both/)
  assert.match(css, /animation: homeOut 320ms ease-in forwards/)
  assert.match(css, /\.home-rows \{ margin: 0 -12px;/, 'row padding reaches 12px past the column')
  assert.match(css, /\.home-row:hover, \.home-row:focus-within \{ background: var\(--home-hover\); \}/)
  assert.match(css, /--home-hover: #efece5;/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*\.home-watch-dot \{ animation: none; \}[\s\S]*\.home-row-in, \.home-row-out \{ animation: none; \}/)
  assert.match(read('../src/quiet/frame.css'), /\.calm-shell:has\(\.page-frame\) \.calm-askbar \{[^}]*max-width: 520px; height: var\(--frame-ask-height\);/)
  assert.match(read('../src/quiet/styles.ts'), /import '\.\/home\.css'/, 'pilot stylesheet only')
  assert.doesNotMatch(read('../src/styles.css'), /home-quiet|home-row/, 'the classic demo stylesheet is untouched')
})

test('the busy day is a DEV-only switch: a production build sends nothing', () => {
  const demo = read('../src/demoSession.ts')
  assert.match(demo, /if \(!import\.meta\.env\.DEV\) return \{\}/)
})

test('Undo clicked before Later has reached the server waits for it (the server never keeps a taken-back deferral)', () => {
  const parts = readFileSync(new URL('../src/quiet/homeParts.tsx', import.meta.url), 'utf8')
  assert.match(parts, /pending\.current\.set\(row\.key, request\)/)
  assert.match(parts, /before\.then\(\(\) => restoreHomeItem\(key\)\)/)
})

test('a reason that is a whole sentence loses its full stop before "· waiting"', () => {
  const row = toRow({ kind: 'proposed_learning', title: 'Confirm what I learned', detail: 'For Hyperparathyroidism referrals I need a calcium level.', path: '/me/agent' }, { physician: true, doctor: 'Dr. A' })
  assert.equal(row.reason, 'For Hyperparathyroidism referrals I need a calcium level')
})

test('Patients sorts and labels by Home’s one rule: urgent only by the physician’s rule or the referring office, then longest waiting', async () => {
  const { byUrgency, patientRows, patientsOrderLabel, tabRows } = await import('../src/quiet/patients.ts')
  const ref = (id, hours, extra = {}) => ({ id, patient_name: `Patient ${id} (Synthetic)`, referral_type: 'Thyroid nodule', sender_name: 'Dr. S', status: 'triaged',
    received_at: hoursAgo(hours), phase: { needs_you: true, label: 'Your decision' }, ...extra })
  // A suggested priority of "urgent" is not one of the two sources: it neither sorts first nor changes the label.
  const calm = patientRows([ref('new', 1), ref('old', 30), ref('suggested', 5, { priority: 'urgent' })])
  assert.deepEqual(tabRows(calm, 'mine', '').shown.map((row) => row.lead.id), ['old', 'suggested', 'new'], 'longest waiting first')
  assert.equal(patientsOrderLabel(calm), 'Longest waiting first')
  const urgent = patientRows([ref('new', 1), ref('old', 30), ref('office', 2, byOffice), ref('rule', 3, byRule)])
  assert.deepEqual(tabRows(urgent, 'mine', '').shown.map((row) => row.lead.id), ['rule', 'office', 'old', 'new'])
  assert.equal(patientsOrderLabel(urgent), 'Most urgent first')
  // An urgent flag without a named source is not shown as urgent (as on Home).
  assert.equal(patientsOrderLabel(patientRows([ref('unsourced', 2, { urgent: true, urgent_source: null })])), 'Longest waiting first')
  // The reader's move still comes before someone else's.
  assert.ok(byUrgency(ref('mine', 1), ref('theirs', 40, { ...byRule, phase: { needs_you: false, label: 'Waiting on the office' } })) < 0)
  const page = read('../src/quiet/PatientsPage.tsx')
  assert.match(page, /mine: physician \? `\$\{order\}\.` : `\$\{order\}: what’s yours to check, send or verify\.`/)
  assert.doesNotMatch(page, /'Most urgent first/, 'the label is never fixed text')
  assert.match(read('../src/quiet/patients.ts'), /urgentThenLongest\(isUrgentReferral/, 'the shared sort (homeList.urgentThenLongest)')
  assert.doesNotMatch(read('../src/quiet/patients.ts'), /priority === 'urgent'/, 'never a suggested priority')
})
