/**
 * UX rehaul ("quiet agent", design_references/new_mockups): the shell, Ask Lamina and the one
 * conversation, the new Home / Patients / Activity, and the truthfulness rules they must keep.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { looksLikeQuestion, PAGE_LABELS, setPendingAsk, takePendingAsk } from '../src/quiet/askState.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
const quiet = (name) => read(`../src/quiet/${name}`)
const shell = quiet('QuietShell.tsx')
const ask = quiet('AskLamina.tsx')
const home = quiet('HomePage.tsx')
const patients = quiet('PatientsPage.tsx')
const activity = quiet('ActivityPage.tsx')
const convo = quiet('ConversationPage.tsx')
const thread = quiet('conversation.tsx')
const calmCss = quiet('calm.css')
const pilot = read('../src/Pilot.tsx')
const styles = read('../src/styles.css')
const banner = read('../src/SyntheticDeploymentBanner.tsx')
const slice = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined)
const quietCss = slice(styles, 'UX rehaul — the "quiet agent" design')

test('tokens: the README palette, scoped to the pilot shell; copper only for the mark and the "received" dot', () => {
  for (const token of ['--q-ground: #f6f4ef', '--q-surface: #ffffff', '--q-surface-2: #fbfaf7', '--q-ink: #1c2430', '--q-muted: #5a6270',
    '--q-body: #3e4652', '--q-slate: #34475b', '--q-tint: #e8ecf0', '--q-border: #e4e0d8', '--q-border-strong: #dad5cb', '--q-copper: #a5553a']) {
    assert.ok(quietCss.includes(token), token)
  }
  assert.doesNotMatch(quietCss.replace('--q-copper: #a5553a', ''), /var\(--q-copper\)|#a5553a|#b66a45/, 'no copper fills or text in the rehaul layer')
  // Calm pass (README "Stage dots"): copper is a tiny accent, the received dot only.
  const copper = calmCss.replace(/--q-copper: #a5553a;/g, '').match(/[^\n]*var\(--q-copper\)[^\n]*/g) ?? []
  assert.deepEqual(copper, ['.calm-dot.received { background: var(--q-copper); }'])
  assert.match(quietCss, /\.quiet \.status-label, \.quiet \.status-label\.warning, \.quiet \.status-label\.success \{[^}]*background: var\(--q-tint\); color: var\(--q-slate\)/, 'status pills are slate')
})

test('shell: three destinations, a Home badge read without side effects, and the avatar menu', () => {
  assert.match(shell, /<nav className="calm-nav" aria-label="Primary">/)
  assert.match(shell, /<nav className="calm-tabs" aria-label="Primary">/, 'phones: a bottom tab bar with the same three')
  assert.match(shell, /aria-label=\{`\$\{count\} waiting on you`\}/)
  assert.match(shell, /const count = item\.id === 'home' && !current && waiting \? waiting : 0/, 'the badge is on Home, where everything waiting now lives')
  assert.match(shell, /countRead\.read\('home:counts', getHomeCounts,/)
  // ux-agent: Received documents left the menu; Activity's Documents filter (and staff's Home tasks) reach Intake.
  assert.match(quiet('ActivityPage.tsx'), /\{filter === 'documents' && <p className="calm-documents-note">[^\n]*<QuietLink to=\{pilotPaths\.intake\}/, 'Intake stays one click away (Activity)')
  assert.match(shell, /aria-haspopup="menu" aria-expanded=\{open\}/)
  assert.match(shell, /if \(event\.key === 'Escape'\) \{ setOpen\(false\); button\.current\?\.focus\(\) \}/)
  // No sidebar any more.
  assert.doesNotMatch(pilot, /LaminaShell|navFor|PilotShell/)
})

test('the synthetic notice sits quietly in the top bar, shown once, never over content', () => {
  assert.match(shell, /const notice = useHostedSyntheticNotice\(\)/)
  assert.match(shell, /<SyntheticNotice \{\.\.\.notice\} \/>/)
  assert.match(banner, /const visible = synthetic && !hosted/, 'the strip steps aside while the bar hosts the notice')
  assert.match(quietCss, /\.quiet-bar \{ position: sticky;/)
})

test('Ask Lamina: one small bar at the bottom of every page, in the layout flow; no big box, no docked bar, no chips on pages', () => {
  assert.doesNotMatch(ask, /IntersectionObserver|AskBox|DockedAsk/)
  assert.match(shell, /\{showBar && <AskBar onAsk=\{ask\}/)
  assert.match(ask, /<form className="calm-askbar" onSubmit=\{submit\} aria-label="Ask Lamina">/)
  assert.match(calmCss, /\.calm-askbar input, \.calm-followup input \{[^}]*font-family: var\(--type-serif\)/, 'a serif placeholder (Reading)')
  for (const page of [home, patients, activity]) assert.doesNotMatch(page, /<AskBox|quiet-chips|calm-chips/)
  assert.match(quiet('ConversationPanel.tsx'), /calm-chips/, 'chips only in the panel’s empty state')
  assert.match(read('../src/quiet/ReferralPage.tsx'), /<AskScopeFor page="referral"/)
  assert.match(read('../src/PilotIntake.tsx'), /<AskScopeFor page="patient"/)
})

test('one thread: the text is handed over in memory (never the URL), taken once, and records its page', () => {
  setPendingAsk({ text: 'Who needs follow-up?', page: 'patients', subject: null, send: true, from: '/me/patients' })
  assert.equal(takePendingAsk()?.page, 'patients')
  assert.equal(takePendingAsk(), null, 'taken exactly once')
  assert.doesNotMatch(ask, /navigate\(`\$\{pilotPaths\.ask\}\?/, 'no question text in the URL')
  assert.equal(PAGE_LABELS.patients, 'Patients')
  assert.match(thread, /Looking at: \{contextOf\(turn\)\}/)
})

test('Patients search is a plain filter; questions go through the ask bar', () => {
  assert.equal(looksLikeQuestion('Vega'), false)
  assert.equal(looksLikeQuestion('who is waiting on information?'), true)
  assert.match(patients, /<input id=\{findId\} ref=\{find\} type="search" value=\{query\} onChange=\{\(event\) => setQuery\(event\.target\.value\)\}/)
  assert.doesNotMatch(patients, /isQuestion|askLamina/)
})

test('Home: the narrative comes from the list it shows; Later is kept on the server (back tomorrow) with Undo', () => {
  assert.match(home, /const story = homeStory\(sorted, voice\)/)
  // Boards 44-45: "Also waiting" counts only hidden rows; Later goes to the server, Undo brings it back.
  assert.match(home, /const also = alsoWaiting\(visible\.hidden, voice\)/)
  const parts = quiet('homeParts.tsx')
  assert.match(parts, /deferHomeItem\(row\.key\)/)
  assert.match(parts, /restoreHomeItem\(key\)/)
  assert.match(quiet('NeedsPage.tsx'), />Bring back<\/button>/, 'set-aside rows are listed on the full Needs-you page')
  assert.doesNotMatch(home + parts, /localStorage|sessionStorage/, 'nothing about patients is stored in the browser')
})

test('Patients: tabs map to the shared phase; no bookings are invented', () => {
  const logic = quiet('patients.ts')
  assert.match(logic, /if \(row\.open\) return row\.lead\.phase\?\.needs_you \? 'mine' : 'others'/)
  assert.match(patients, /lead\.patient_age != null/, 'age only when the server has one')
  assert.match(patients, /\{shownStatus\}<\/span>/)
  assert.doesNotMatch(patients, /booked in Lamina|Scheduled/)
})

test('Activity: the log only; stages only from the server, in words; people named', () => {
  assert.doesNotMatch(activity, /getHome|place === 'inbox'/, 'the inbox moved to Home')
  assert.match(activity, /const stage = stageOf\(entry\)/)
  assert.match(activity, /const who = entry\.by_agent \? 'Lamina' : entry\.by_reader \? 'You' : entry\.actor/)
  assert.match(activity, /<span className=\{`calm-dot \$\{stage\.dot\}`\} aria-hidden="true" \/>\{stage\.words\}/, 'the dot is never the only signal')
})

test('conversation: evidence lines cite their source; nothing is claimed beyond what was recorded', () => {
  assert.match(convo, /Reported by the referring office · not yet verified/)
  assert.match(convo, /`Document\$\{evidence\.page \? `, p\. \$\{evidence\.page\}` : ''\}/)
  assert.match(convo, /Nothing here is sent anywhere until/)
  assert.doesNotMatch(convo, /Open in my EHR|booked/i, 'no EHR integration or bookings are implied')
})
