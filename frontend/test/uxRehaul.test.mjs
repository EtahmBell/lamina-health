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
const pilot = read('../src/Pilot.tsx')
const styles = read('../src/styles.css')
const banner = read('../src/SyntheticDeploymentBanner.tsx')
const slice = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined)
const quietCss = slice(styles, 'UX rehaul — the "quiet agent" design')

test('tokens: the README palette, scoped to the pilot shell; copper only as a token for the mark', () => {
  for (const token of ['--q-ground: #f6f4ef', '--q-surface: #ffffff', '--q-surface-2: #fbfaf7', '--q-ink: #1c2430', '--q-muted: #5a6270',
    '--q-body: #3e4652', '--q-slate: #34475b', '--q-tint: #e8ecf0', '--q-border: #e4e0d8', '--q-border-strong: #dad5cb', '--q-copper: #a5553a']) {
    assert.ok(quietCss.includes(token), token)
  }
  assert.doesNotMatch(quietCss.replace('--q-copper: #a5553a', ''), /var\(--q-copper\)|#a5553a|#b66a45/, 'no copper fills or text in the quiet design')
  assert.match(quietCss, /\.quiet \.status-label, \.quiet \.status-label\.warning, \.quiet \.status-label\.success \{[^}]*background: var\(--q-tint\); color: var\(--q-slate\)/, 'status pills are slate')
  assert.match(quietCss, /font-family: Newsreader/)
})

test('shell: three destinations, an Activity badge read without side effects, search and the avatar menu', () => {
  assert.match(shell, /<nav className="quiet-nav" aria-label="Primary">/)
  assert.match(shell, /<nav className="quiet-tabs" aria-label="Primary">/, 'phones: a bottom tab bar with the same three')
  assert.match(shell, /aria-label=\{`\$\{count\} waiting on you`\}/)
  assert.match(shell, /countRead\.read\('home:counts', getHomeCounts,/)
  assert.match(shell, /aria-label="Find a patient"/)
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

test('Ask Lamina: a large box per page, a slim docked bar once scrolled past, always pinned on phones', () => {
  assert.match(ask, /new IntersectionObserver\(\(\[entry\]\) => setDocked\(!entry\.isIntersecting && entry\.boundingClientRect\.top < 0\)/)
  assert.match(ask, /chips\.slice\(0, 3\)/, 'at most three suggestions')
  assert.match(quietCss, /\.quiet-body \{ padding-bottom: 96px; \}/, 'the docked bar never covers the end of a page')
  assert.match(quietCss, /@media \(max-width: 760px\) \{[\s\S]*\.quiet-ask \{ display: none; \}[\s\S]*\.quiet-dock:not\(\.visible\) \.quiet-dock-bar \{ visibility: visible; \}/)
  for (const page of [home, patients, activity]) assert.match(page, /<AskBox page="/)
  assert.match(pilot, /<AskBox page="referral"/)
  assert.match(read('../src/PilotIntake.tsx'), /<AskBox page="patient"/)
})

test('one thread: the text is handed over in memory (never the URL), taken once, and records its page', () => {
  setPendingAsk({ text: 'Who needs follow-up?', page: 'patients', subject: null, send: true, from: '/me/patients' })
  assert.equal(takePendingAsk()?.page, 'patients')
  assert.equal(takePendingAsk(), null, 'taken exactly once')
  assert.doesNotMatch(ask, /navigate\(`\$\{pilotPaths\.ask\}\?/, 'no question text in the URL')
  assert.equal(PAGE_LABELS.patients, 'Patients')
  assert.match(convo, /Looking at: \{contextOf\(turn\)\}/)
})

test('find or ask: names and problems filter; questions go to the agent', () => {
  assert.equal(looksLikeQuestion('Vega'), false)
  assert.equal(looksLikeQuestion('thyroid nodule'), false)
  assert.equal(looksLikeQuestion('who is waiting on information?'), true)
  assert.equal(looksLikeQuestion('Which referrals need checking'), true)
  assert.match(patients, /onFilter=\{setQuery\} isQuestion=\{looksLikeQuestion\}/)
})

test('Home: the narrative is the server’s; Later only sets a row aside for this visit and keeps it listed', () => {
  assert.match(home, /narrative\.lead/)
  assert.match(home, /Set aside for now \(\{setAside\.length\}\) · still needs you/)
  assert.doesNotMatch(home, /localStorage|sessionStorage/, 'nothing about patients is stored in the browser')
})

test('Patients: filters map to the shared phase; no bookings are invented', () => {
  assert.match(patients, /mine: \(row: PatientRow\) => row\.open && Boolean\(row\.lead\.phase\?\.needs_you\)/)
  assert.match(patients, /recent: \(row: PatientRow\) => Boolean\(row\.viewedAt && row\.viewedAt >= recentCutoff\)/)
  assert.match(patients, /lead\.patient_age != null/, 'age only when the server has one')
})

test('Activity: inbox and log; stages only from the server; people named; physician-only question', () => {
  assert.match(activity, /\.filter\(\(item\) => item\.place === 'inbox'\), \.\.\.\(home\?\.prepared \?\? \[\]\)/)
  assert.match(activity, /\{entry\.stage && <StagePill label=\{entry\.stage\} \/>\}/, 'a person’s decision has no stage pill; the "by" line names them')
  assert.match(activity, /entry\.by_agent \? \(physician \? 'by your agent' : `by \$\{doctor\}’s agent`\) : `by \$\{entry\.actor\}`/)
  assert.match(activity, /role="tablist" aria-label="Activity sections"/, 'phones: Inbox / Agent log / Your agent')
})

test('conversation: evidence lines cite their source; nothing is claimed beyond what was recorded', () => {
  assert.match(convo, /Reported by the referring office · not yet verified/)
  assert.match(convo, /`Document\$\{evidence\.page \? `, p\. \$\{evidence\.page\}` : ''\}/)
  assert.match(convo, /Nothing here is sent anywhere until/)
  assert.doesNotMatch(convo, /Open in my EHR|booked/i, 'no EHR integration or bookings are implied')
})
