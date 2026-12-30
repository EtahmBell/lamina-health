import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
const quiet = (name) => readFileSync(new URL(`../src/quiet/${name}`, import.meta.url), 'utf8').replaceAll(String.fromCharCode(13), '')
import {
  accountIdentity, countWord, historyLabel, matchesReferral, patientInitials, patientWorkSections, pilotPaths, practicePortrait, proposalLines,
  receivedReferralWorkItem, referralGroups, referralNextStep, referringClinicians, resolveAgentTab, resolvePilotRoute, statusTone,
} from '../src/pilotState.ts'

/* Step 14: the authenticated pilot renders the polished demo's design system and page
 * structures over real pilot data. These guard the parity contract and the role rules. */

const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')  // line-ending independent
const pilot = source('Pilot.tsx')
const referralSrc = ['quiet/ReferralPage.tsx', 'quiet/referralView.ts', 'quiet/referralParts.tsx'].map((name) => source(name)).join('\n')  // ux-referral: the referral page moved out of Pilot.tsx
const agent = source('PilotAgent.tsx')
const ui = source('pilotUi.tsx')
const network = source('PilotNetwork.tsx')
const app = source('App.tsx')
const slice = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined)

test('pilot shell is the demo physician shell: same classes, nav glyphs, account pill, status pill', () => {
  assert.match(ui, /className=\{`app-shell physician-shell pilot-shell \$\{agentDock \? 'has-agent-dock' : ''\}`\}/)
  assert.match(ui, /<p className="brand-subtitle">Specialty Care Network<\/p>/)
  assert.match(ui, /className="perspective-switch sidebar-account"/)
  assert.match(ui, /<div className="synthetic-status"><span \/>\{status\}<\/div>/)
  // Glyphs are the demo's exact SVG paths (the demo's own copies stay test-pinned in App.tsx).
  for (const path of ['M2.5 8.25 9 2.75l6.5 5.5', 'M2 10.5l2-7h10l2 7v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z', 'M9 1.75l1.7 4.55 4.55 1.7-4.55 1.7L9 14.25l-1.7-4.55L2.75 8l4.55-1.7z']) {
    assert.ok(ui.includes(path), path)
    assert.ok(app.includes(path), `demo still defines ${path}`)
  }
})

// Run 3: Intake (received faxes, emails and uploads) joins the demo's general physician nav.
test('three destinations (Home, Patients, Activity); everything else is in the avatar menu', () => {
  const shell = quiet('QuietShell.tsx')
  const nav = slice(shell, 'const DESTINATIONS', ']\n')
  assert.deepEqual([...nav.matchAll(/label: '([^']+)'/g)].map((match) => match[1]), ['Home', 'Patients', 'Activity'])
  const menu = slice(shell, 'const menu:', ']\n')
  // ux-agent (agent_mockups 10): Your agent, Network, Settings, then the name · practice, then Sign out.
  assert.deepEqual([...menu.matchAll(/label: (?:physician \? )?'([^']+)'/g)].map((match) => match[1]), ['Your agent', 'Network', 'Settings', 'Sign out'])
  assert.match(menu, /\{ note: `\$\{me\.name\} · \$\{status\.practice\?\.name \?\? 'Your practice'\}` \}/)
  for (const gone of ['Profile & practice', "label: 'Team'", 'Pilot metrics', 'Received documents', 'Public physician profile']) assert.ok(!menu.includes(gone), gone)
  // Staff see the physician's agent in the third person, in the menu too.
  assert.match(menu, /label: physician \? 'Your agent' : `\$\{doctor\}’s agent`/)
  for (const path of ['M2 19c0-3.3 2.7-6 6-6s6 2.7 6 6', 'M14.3 13.1c.7-.26 1.5-.4 2.2-.4 2.8 0 5 2.1 5 5.3']) assert.ok(app.includes(path), `demo still defines ${path}`)
})

test('Network is a colleague directory from real records only, with no fictional colleagues or connections', () => {
  // The quiet style: the shared page frame, one white panel of rows, a referral count per colleague, sort as tabs.
  assert.match(network, /<PageFrame label="Colleagues" className="colleagues-quiet" title="Colleagues"/)
  for (const cls of ['qs-list-panel colleagues-rows', 'colleagues-count', 'qs-tabs colleagues-sort']) assert.ok(network.includes(cls), cls)
  assert.doesNotMatch(network, /network-directory-rail|network-v2|calm-initials|<select/)
  assert.match(network, /\['referrals', 'Most referrals'\]/)
  // Run 5: real data only -- colleagues added by NPI (NPPES) and clinicians who referred patients.
  // No demo roster, suggestions, feed, demo network API or browser storage.
  for (const forbidden of ['getAgentNetwork', 'addNetworkMember', 'searchProviders', 'CURATED_SUGGESTIONS', 'Suggested', 'Feed', 'NetworkGlobe', '/api/workspace', 'demoIdentity', 'PhysicianNetwork', 'Engagement', 'localStorage']) {
    assert.ok(!network.includes(forbidden), `Network references ${forbidden}`)
  }
  assert.match(network, /networkRead\.read\('network', getNetwork,/, 'read through the shared newest-answer guard')
  assert.match(network, /Lamina never contacts anyone for you\./)
  assert.match(network, /Lamina never contacts, connects, suggests or posts on anyone’s behalf\./)
  // "Ask their agent" only for a colleague whose practice has a PUBLISHED Lamina page.
  assert.match(network, /colleague\.lamina\.status === 'public_page' && colleague\.lamina\.slug\s*&& <button type="button" className="qs-button" onClick=\{\(\) => navigate\(`\/p\/\$\{colleague\.lamina\.slug\}`\)\}/)
  assert.match(network, /\{physician && <>\{' '\}<a className="qs-link" href=\{`\$\{pilotPaths\.agent\}\?tab=public`\}/, 'public-agent link is physician-only')
})

test('physician-only destinations and controls are hidden for staff, never shown disabled', () => {
  // ux-agent: the Public agent tab, Capabilities and Settings show staff text, not disabled controls.
  const agentPages = quiet('AgentPages.tsx')
  // ux-referral: the decision buttons are built only on the physician branch (staff return earlier), never disabled.
  assert.match(referralSrc, /if \(!reader\.physician\) \{[\s\S]*?\/\/ Physician\.[\s\S]*?const decide = decisionActions\(actions, true\)/)
  const settings = quiet('Settings.tsx')
  assert.match(settings, /if \(!admin\) return <>/, 'non-admins read the practice details')
  assert.match(settings, /const admin = physician && Boolean\(status\.is_admin\)/)
  assert.match(settings, /\{admin && <form className="settings-form settings-invite"/)
  assert.match(settings, /\{member\.can_deactivate && deactivating !== member\.id && <button/, 'deactivation is offered only where the server allows it')
  const publicTab = slice(agentPages, 'function PublicTab', 'export type')
  assert.doesNotMatch(publicTab, /disabled=\{!physician/, 'no disabled physician-only inputs')
  assert.match(publicTab, /: physician \? <ul className="qs-rows agent-public-types">/)
  assert.match(agentPages, /\{!physician \? <span className="agent-cap-state">/, 'staff read the mode; no switch')
  const rules = slice(agentPages, 'function RulesTab', 'export function orderByRefines')
  assert.match(rules, /\{physician && <p className="qs-small agent-foot">/)
  // Only physicians answer the agent's questions: the fit-question pop-up is the one place, fed only
  // by items the server gives physicians; Activity has no answer controls.
  assert.doesNotMatch(quiet('ActivityPage.tsx'), /answerLearningQuestion/)
  assert.match(quiet('FitQuestions.tsx'), /answerLearningQuestion\(/)
  assert.match(quiet('needs.ts'), /const FIT_KINDS = new Set\(\['learning_question', 'triage_uncertain'\]\)/)
})

test('Home reads the projection (and records the visit); Activity and the top bar read without side effects', () => {
  assert.match(quiet('homeParts.tsx'), /homeRead\.read\('home', \(\) => getHome\(\),/, 'Home records the visit (getHome() with record_view), once per load')
  assert.doesNotMatch(quiet('ActivityPage.tsx'), /getHome/, 'Activity never records a Home visit (it reads only the log)')
  const shell = quiet('QuietShell.tsx')
  assert.doesNotMatch(shell, /getHome\(/)
  assert.match(shell, /countRead\.read\('home:counts', getHomeCounts,/)
  assert.doesNotMatch(agent, /getHome/)
})

test('Patients is patient-oriented with honest filters; the referral page has its two columns and sections', () => {
  const list = quiet('PatientsPage.tsx')
  for (const text of ['className="qs-tabs" role="tablist"', "'Your move'", "'Waiting on others'", "'Closed'", 'Lamina doesn’t show them as booked', 'charts stay in your EHR']) assert.ok(list.includes(text), text)
  assert.ok(!list.includes('Previous care'), 'accepted referrals are not presented as previous care')
  assert.ok(!list.includes('Coming up'), 'no bookings exist to show')
  assert.match(list, /lead\.phase\?\.label/, 'the shared status words')
  const detail = source('quiet/ReferralPage.tsx')
  // ux-referral (referral_mockups): header, Next step (left, sticky) and the sections (right), in one order for every role.
  for (const cls of ['ref-head', 'ref-layout', 'ref-next', 'ref-sections', 'ref-onpage', 'ref-section', 'source-record']) assert.ok(detail.includes(cls), cls)
  const sections = source('quiet/referralView.ts')
  for (const id of ['ref-reason', 'ref-clinical', 'ref-checklist', 'ref-requests', 'ref-documents', 'ref-contacts', 'ref-history']) assert.ok(sections.includes(`'${id}'`), id)
})

test('Your agent follows the mockup: header, four tabs, then Overview in order (ux-agent)', () => {
  const pages = quiet('AgentPages.tsx')
  const overview = slice(pages, 'function OverviewTab', '/* ================================================================== Rules */')
  // agent_mockups 05: how it's learning (unboxed), waiting for you (the only tinted area), referrals you take. No Teach card.
  // The quiet style: one match line, waiting for you, referrals you take.
  const order = ['className="qs-body agent-match', 'agent-waiting calm-in', 'id="agent-types"']
  const positions = order.map((marker) => overview.indexOf(marker))
  positions.forEach((position, index) => assert.ok(position > 0, order[index]))
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'learning, waiting, referrals you take')
  assert.doesNotMatch(overview, /agent-teach/)
  assert.match(pages, /const TAB_LABELS: Record<AgentTab, string> = \{ overview: 'Overview', rules: 'Rules', capabilities: 'Capabilities', public: 'Public agent' \}/)
  assert.match(pages, /<PageFrame label=\{physician \? 'Your agent' : `\$\{fullName\}’s agent`\} className="agent-quiet" title=\{physician \? 'Your agent' : `\$\{fullName\}’s agent`\}/)
  assert.doesNotMatch(pages, /AgentAvatar/)
})

test('shared pilot UI stays data-free and free of demo modules and client storage', () => {
  for (const [name, text] of [['pilotUi.tsx', ui], ['PilotAgent.tsx', agent]]) {
    for (const forbidden of ['demoIdentity', 'demoPatients', 'AgentHome', "from './Referral", 'Engagement', 'PhysicianNetwork', 'DEMO_PATIENTS', 'CHEN_', 'localStorage', 'sessionStorage', '/api/workspace']) {
      assert.ok(!text.includes(forbidden), `${name} references ${forbidden}`)
    }
  }
})

test('routes: For you redirects to Activity; Activity and the conversation resolve; rules stay at /me/rules', () => {
  assert.deepEqual(resolvePilotRoute('/me/for-you'), { kind: 'redirect', to: '/me/activity' })
  assert.deepEqual(resolvePilotRoute('/me/activity'), { kind: 'activity' })
  assert.deepEqual(resolvePilotRoute('/me/ask'), { kind: 'ask' })
  assert.deepEqual(resolvePilotRoute('/me/rules'), { kind: 'rules' })
  assert.equal(pilotPaths.agentTab('overview'), '/me/agent')
  assert.equal(pilotPaths.agentTab('capabilities'), '/me/agent?tab=capabilities')
  assert.equal(pilotPaths.agentTab('rules'), '/me/rules')
  // ux-agent: old tab links keep working (Train is Overview; Readiness is Capabilities).
  assert.equal(resolveAgentTab('teach'), 'overview')
  assert.equal(resolveAgentTab('readiness'), 'capabilities')
  assert.equal(resolveAgentTab('public'), 'public')
  assert.equal(resolveAgentTab('test'), 'overview', 'unknown tab falls back to Overview')
  assert.equal(resolveAgentTab(null), 'overview')
})

const status = (role, identity) => ({ role, physician_onboarding: { confirmed_identity: identity ? { identity, npi: '1234567893', confirmed_at: '2026-11-09T00:00:00Z' } : null } })

test('account identity comes only from the confirmed physician profile', () => {
  const physician = accountIdentity(status('physician', { first_name: 'AVERY', last_name: 'TESTWELL', display_name: 'AVERY TESTWELL, M.D.' }))
  assert.deepEqual(physician, { name: 'Dr. Avery Testwell', firstName: 'Avery', initials: 'AT', role: 'Physician' })
  const staff = accountIdentity(status('staff', null), 'front.desk@example.test')
  assert.equal(staff.name, 'Practice staff')
  assert.equal(staff.firstName, null, 'staff are greeted without an invented name')
  assert.equal(staff.role, 'Staff')
  assert.equal(staff.initials, 'FR')
})

const summary = (id, status, extra = {}) => ({ id, status, patient_name: `Pat ${id}`, referral_type: 'Thyroid nodule', sender_name: 'Dr. Ref', sender_practice: 'Clinic', received_at: `2026-11-0${id}T00:00:00Z`, fit: 'possible', priority: 'routine', next_step: 'physician_review', requires_physician: false, missing_items: [], escalated: false, decided: false, ...extra })

test('referral groups place each referral once and put urgent work first', () => {
  const groups = referralGroups([summary('1', 'triaged'), summary('2', 'needs_information'), summary('3', 'accepted'), summary('4', 'triaged', { priority: 'urgent' }), summary('5', 'ready_for_review')])
  assert.deepEqual(groups.review.map((item) => item.id), ['4', '5', '1'])
  assert.deepEqual(groups.waiting.map((item) => item.id), ['2'])
  assert.deepEqual(groups.closed.map((item) => item.id), ['3'])
  assert.equal(referralNextStep(summary('1', 'needs_information')), 'Waiting on the referring office')
  assert.equal(referralNextStep(summary('1', 'ready_for_review')), 'Physician decision')
  assert.equal(referralNextStep(summary('1', 'declined')), 'View referral')
  assert.equal(referralNextStep(summary('1', 'triaged', { next_step: 'confirm_document_evidence' })), 'Confirm what the documents show')
  assert.equal(statusTone('accepted'), 'success')
  assert.equal(statusTone('needs_information'), 'amber')
  // Copper is reserved for the physician's move.
  assert.equal(statusTone('ready_for_review'), 'copper')
  assert.equal(statusTone('triaged'), 'slate')
  assert.equal(statusTone('declined'), 'quiet')
  assert.ok(matchesReferral(summary('1', 'triaged'), 'clinic'))
  assert.ok(!matchesReferral(summary('1', 'triaged'), 'nephrology'))
})

test('portrait, labels, and proposal lines describe only confirmed facts', () => {
  assert.match(practicePortrait({ name: 'P', specialty: 'Endocrinology' }, []), /No referral rules are confirmed yet/)
  assert.equal(practicePortrait({ name: 'P', specialty: 'Endocrinology' }, [{ referral_type: 'Thyroid nodule' }, { referral_type: 'Thyroid nodule' }]),
    'Endocrinology practice. Your agent triages 1 referral type from your confirmed rules: Thyroid nodule.')
  assert.equal(historyLabel('sender_response_received'), 'Referring office replied')
  assert.equal(historyLabel('something_new'), 'Something new')
  assert.equal(patientInitials('Test Patient Beta'), 'TP')
  assert.equal(countWord(2), 'Two')
  assert.equal(countWord(42), '42')
  assert.deepEqual(proposalLines({ required: [{ key: 'tsh', label: 'Recent TSH', required: true, freshness_days: 90 }], helpful: [], good_fit: [], redirect: ['Pump management'], urgent_signals: [], modality: 'econsult', modality_notes: null }),
    ['Require before review: Recent TSH (within 90 days)', 'Outside your scope: Pump management', 'Default modality: eConsult'])
})

const summaryOf = (id, status, extra = {}) => ({ id, status, patient_name: 'Sam Rivera', referral_type: 'Diabetes management', sender_name: 'Dr. Ref', sender_practice: 'Clinic', received_at: `2026-11-0${id}T00:00:00Z`, fit: 'possible', priority: 'routine', next_step: 'physician_review', requires_physician: false, missing_items: [], escalated: false, decided: false, ...extra })

test('patient work items keep each referral episode distinct and carry its real state', () => {
  const items = [summaryOf('1', 'triaged'), summaryOf('2', 'needs_information'), summaryOf('3', 'accepted'), summaryOf('4', 'triaged', { priority: 'urgent' })].map(receivedReferralWorkItem)
  // Same patient name on four referrals: four episodes, never merged into one identity.
  assert.equal(new Set(items.map((item) => item.key)).size, 4)
  assert.equal(items[0].kind, 'received_referral')
  assert.equal(items[0].path, '/me/referrals/1', 'episode keeps its referral URL')
  assert.equal(items[1].nextStep, 'Waiting on the referring office')
  assert.equal(items[1].status.tone, 'amber')
  assert.equal(items[3].flag, 'Urgent')
  const { active, awaitingScheduling, closed } = patientWorkSections(items)
  assert.deepEqual(active.map((item) => item.key), ['received_referral:4', 'received_referral:1', 'received_referral:2'], 'needs-review (urgent first) before waiting')
  // Accepted = awaiting scheduling (no appointment data exists), never "previous care" or "scheduled".
  assert.deepEqual(awaitingScheduling.map((item) => item.key), ['received_referral:3'])
  assert.equal(items[2].status.label, 'Accepted — awaiting scheduling')
  assert.equal(items[2].nextStep, 'Schedule in your scheduling system')
  assert.deepEqual(closed, [])
  const declined = receivedReferralWorkItem(summaryOf('5', 'declined'))
  assert.equal(patientWorkSections([declined]).closed.length, 1)
  assert.equal(patientWorkSections(items, 'nephrology').active.length, 0)
  assert.equal(patientWorkSections(items, 'clinic').active.length, 3)
})

test('routes: Patients and Network resolve; /me/referrals stays a working alias', () => {
  assert.deepEqual(resolvePilotRoute('/me/patients'), { kind: 'patients' })
  assert.deepEqual(resolvePilotRoute('/me/referrals'), { kind: 'patients' })
  assert.deepEqual(resolvePilotRoute('/me/network'), { kind: 'network' })
  assert.deepEqual(resolvePilotRoute('/network'), { kind: 'redirect', to: pilotPaths.home }, 'demo network paths still redirect')
  assert.equal(pilotPaths.referral('abc'), '/me/referrals/abc')
})

test('referring clinicians come only from received referrals, exact-name grouped', () => {
  const rows = referringClinicians([
    { sender_name: 'Dr. Ref', sender_practice: 'Clinic', received_at: '2026-11-01T00:00:00Z' },
    { sender_name: 'dr. ref', sender_practice: 'clinic ', received_at: '2026-11-05T00:00:00Z' },
    { sender_name: 'Dr. Ref', sender_practice: 'Other Clinic', received_at: '2026-11-03T00:00:00Z' },
    { sender_name: '  ', sender_practice: null, received_at: '2026-11-03T00:00:00Z' },
  ])
  assert.equal(rows.length, 2, 'same name at a different practice stays separate; blank senders are skipped')
  assert.equal(rows[0].count, 2)
  assert.equal(rows[0].lastAt, '2026-11-05T00:00:00Z')
  assert.equal(rows[0].initials, 'R')
  assert.deepEqual(referringClinicians([]), [])
})

test('general physician wording: no endocrine-only prompts or specialist-only fallbacks', () => {
  for (const [name, text] of [['Pilot.tsx', pilot], ['PilotAgent.tsx', agent], ['quiet/AgentPages.tsx', quiet('AgentPages.tsx')], ['PilotNetwork.tsx', network], ['PublicPages.tsx', source('PublicPages.tsx')]]) {
    assert.doesNotMatch(text, /[Tt]hyroid|\bTSH\b|[Ii]nsulin pump|'Specialty practice'|specialty practices/, name)
  }
  // Physicians see "Your agent"; staff see the physician's agent in the third person.
  assert.match(quiet('AgentPages.tsx'), /title=\{physician \? 'Your agent' : `\$\{fullName\}’s agent`\}/)
  assert.match(practicePortrait({ name: 'P', specialty: null }, []), /^Your practice\./)
})
