/* UI-review screenshots: a FIXED list of screens and states, captured at the project's real
 * viewport (1440×900, 1280×800, 390×844) into ui-review/<run-name>/<viewport>/ (gitignored).
 *
 *   npm run e2e:screens                 # run name = today's date-time
 *   npm run e2e:screens -- my-review    # run name = my-review
 *
 * Read-only apart from two dev-only seed steps that switch the second physician between
 * "initializing" and "shadow" so both Your Agent states can be captured. */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { createAccountFromInvitation, invite } from '../support/access.ts'
import { ROOT_DIR, seedState, type SeedState } from '../support/env.ts'
import { expect, referralPath, seedStep, test, totpCode, type Actor, type Invitee } from '../support/fixtures.ts'

const runName = (process.env.E2E_RUN_NAME || new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')).replace(/[^\w.-]/g, '-')

const main = (page: Page) => expect(page.locator('main').first()).toBeVisible()
const card = (page: Page) => expect(page.locator('aside.ref-next')).toBeVisible()
const text = (value: string | RegExp) => (page: Page) => expect(page.getByText(value).first()).toBeVisible({ timeout: 30_000 })

/* Accounts and access shots drive two brand-new invitee accounts (dev-only test sign-in) and the
 * admin's page. Anything credential-like on screen is masked in every screenshot: the invitation
 * link, the authenticator setup key and its QR code. */
type Tools = { admin: () => Promise<Page>; newcomer: () => Promise<Invitee>; leaver: () => Promise<Invitee> }
type Shot = {
  name: string; actor: Actor | 'newcomer' | 'leaver'; to: (seed: SeedState) => string; ready?: (page: Page) => Promise<void>; before?: () => void; after?: () => void
  mock?: 'loading' | 'error'; mockRoute?: RegExp; act?: (page: Page, tools: Tools) => Promise<void>; prepare?: (page: Page) => Promise<void>; mask?: string[]
  /** Calm pass: frames (ms after navigation) of the first-load fade, captured before `ready`. */
  frames?: number[]
}
const MASK = ['.pilot-link-field input', '.pilot-setup-key', '.pilot-mfa-secret img']
let pendingInvite = '' // the join path from the admin's invitation (never printed)

const SHOTS: Shot[] = [
  // Physician (practice admin)
  { name: 'physician-home-busy', actor: 'physician', to: () => '/me/home', ready: calmSettled },
  // UX rehaul: For you merged into Home and Activity (its route redirects to Activity).
  { name: 'physician-activity', actor: 'physician', to: () => '/me/activity', ready: (p) => expect(p.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible({ timeout: 30_000 }) },
  { name: 'physician-patients', actor: 'physician', to: () => '/me/patients', ready: text('Vega Verify-E2E') },
  { name: 'referral-needs-information', actor: 'physician', to: (s) => referralPath(s.referrals.verify), ready: card },
  { name: 'referral-triaged-complete', actor: 'physician', to: (s) => referralPath(s.referrals.ready), ready: card },
  { name: 'referral-ready-still-open', actor: 'physician', to: (s) => referralPath(s.referrals.still_open), ready: card },
  { name: 'referral-conflict-banner', actor: 'physician', to: (s) => referralPath(s.referrals.conflict_keep), ready: (p) => expect(p.locator('.pilot-conflict')).toBeVisible() },
  { name: 'representation-review', actor: 'physician', to: () => '/me/setup?stage=review', ready: text('This is how your agent will represent you') },
  { name: 'your-agent-shadow', actor: 'physician', to: () => '/me/agent', ready: text(/Shadow/) },
  { name: 'pending-learning', actor: 'physician', to: () => '/me/agent?tab=teach', ready: text('calcium level') },
  { name: 'network', actor: 'physician', to: () => '/me/network', ready: main },
  // Second physician: initializing, setup stages A–E, then shadow with nothing to do
  { name: 'your-agent-initializing', actor: 'second_physician', before: () => seedStep('initializing-second-physician'), to: () => '/me/agent', ready: text(/not representing you yet|Setting up/) },
  { name: 'setup-a-identity', actor: 'second_physician', to: () => '/me/setup?stage=identity', ready: text('Looks right') },
  { name: 'setup-b-scope', actor: 'second_physician', to: () => '/me/setup?stage=scope', ready: text('Which kinds of referral') },
  { name: 'setup-c-requirements', actor: 'second_physician', to: () => '/me/setup?stage=requirements', ready: text(/For each type you see/) },
  { name: 'setup-d-delegation', actor: 'second_physician', to: () => '/me/setup?stage=delegation', ready: text(/Who handles each kind of work/) },
  { name: 'setup-e-review', actor: 'second_physician', to: () => '/me/setup?stage=review', ready: text('This is how your agent will represent you') },
  { name: 'home-nothing-needs-you', actor: 'second_physician', before: () => seedStep('shadow-second-physician'), to: () => '/me/home', ready: text('Nothing needs you right now.') },
  { name: 'referral-closed-declined', actor: 'second_physician', to: (s) => referralPath(s.practice_b_referrals.declined), ready: card },
  // Staff
  { name: 'staff-home', actor: 'staff', to: () => '/me/home', ready: main },
  { name: 'staff-referral-ready-flag-controls', actor: 'staff', to: (s) => referralPath(s.referrals.flag), ready: card },
  { name: 'staff-conflict-read-only', actor: 'staff', to: (s) => referralPath(s.referrals.conflict_keep), ready: (p) => expect(p.locator('.pilot-conflict')).toBeVisible() },
  { name: 'staff-your-agent-third-person', actor: 'staff', to: () => '/me/agent', ready: (p) => expect(p.locator('main').getByText(/’s agent/).first()).toBeVisible() },
  { name: 'staff-train-suggest', actor: 'staff', to: () => '/me/agent?tab=teach', ready: text(/Suggest how/) },
  // Public and sender (no account)
  { name: 'public-page', actor: 'office', to: (s) => `/p/${s.public_slug}`, ready: text('Northfield Endocrinology (E2E)') },
  { name: 'sender-page', actor: 'office', to: (s) => `/r/${s.sender_token}`, ready: text('Information requested') },
  // Loading and error states (the API is held / failed for this one page only)
  { name: 'state-loading-referral', actor: 'physician', mock: 'loading', to: (s) => referralPath(s.referrals.ready), ready: text('Opening referral…') },
  { name: 'state-error-referral', actor: 'physician', mock: 'error', to: (s) => referralPath(s.referrals.ready), ready: (p) => expect(p.getByRole('alert')).toBeVisible() },
  // Added in the follow-up round (appended so earlier numbering is unchanged).
  { name: 'staff-referral-declined-notify', actor: 'staff', to: (s) => referralPath(s.referrals.declined_notify), ready: text('Tell the referring office') },
  // Step 18 (appended): readiness review and activation.
  { name: 'physician-readiness-review', actor: 'physician', before: () => { seedStep('resolve-auto-draft-flags'); seedStep('shadow-auto-draft') }, to: () => '/me/agent?tab=readiness', ready: text('What your agent observed') },
  { name: 'physician-readiness-confirm', actor: 'physician', to: () => '/me/agent?tab=readiness', ready: text('Eligible to turn on.'),
    act: async (p) => { await p.locator('.pilot-capability', { hasText: 'Draft missing-information requests' }).getByRole('button', { name: 'Turn on' }).click(); await expect(p.getByText('Nothing is sent without staff.')).toBeVisible() } },
  { name: 'second-physician-readiness-not-eligible', actor: 'second_physician', to: () => '/me/agent?tab=readiness', ready: text('Not eligible yet:') },
  { name: 'staff-capabilities-readonly', actor: 'staff', before: () => seedStep('activate-auto-draft'), to: () => '/me/agent?tab=readiness', ready: text(/can change this\./) },
  { name: 'staff-auto-drafted-request', actor: 'staff', before: () => seedStep('new-missing-referral'), to: () => referralPath(seedState().referrals.auto_draft!), ready: text(/drafted by .*’s agent/) },
  { name: 'physician-agent-partly-active', actor: 'physician', to: () => '/me/agent', ready: text(/Partly active · drafting requests on/) },
  // Step 18 decisions (appended): "Ready" while a required item is missing needs a named confirmation.
  { name: 'staff-ready-missing-confirm', actor: 'staff', to: () => referralPath(seedState().referrals.auto_draft!), ready: text(/drafted by .*’s agent/),
    act: async (p) => { await p.locator('aside.ref-next').getByRole('button', { name: /^Ready for / }).click(); await expect(p.getByText('Still missing:')).toBeVisible() } },
  // Accounts and access, run 1 (appended).
  { name: 'admin-team-and-invite', actor: 'physician', to: () => '/me/practice', ready: text('Invite someone') },
  { name: 'admin-invitation-created', actor: 'physician', to: () => '/me/practice#team', ready: text('Invite someone'), mask: [...MASK, '.settings-confirm input'],
    act: async (p, tools) => {
      const email = (await tools.newcomer()).email
      const section = p.getByRole('form', { name: 'Invite someone' })
      await section.getByLabel('Physician', { exact: true }).check()
      await section.getByLabel('Their email address').fill(email)
      await section.getByLabel(/Name or role/).fill('Dr. Newcomb (E2E)')
      await section.getByRole('button', { name: 'Create invitation' }).click()
      const link = new URL(await p.getByRole('dialog', { name: 'Settings' }).getByRole('textbox', { name: 'Invitation link' }).inputValue())
      pendingInvite = `${link.pathname}${link.search}`
    } },
  { name: 'admin-deactivate-confirm', actor: 'physician', to: () => '/me/practice', ready: text('Invite someone'),
    act: async (p) => { await p.locator('.pilot-member', { hasText: 'Front desk (E2E)' }).getByRole('button', { name: 'Deactivate…' }).click(); await expect(p.getByText('Their access ends now, on every device.')).toBeVisible() } },
  { name: 'security-sign-out-everywhere', actor: 'physician', to: () => '/me/practice#security', ready: text('Sign-in & security'),
    act: async (p) => { await p.getByRole('button', { name: 'Sign out everywhere' }).click(); await expect(p.getByText('Sign out on every device?')).toBeVisible() } },
  { name: 'landing-invite-only', actor: 'office', to: () => '/me/home', ready: text('Request pilot access') },
  { name: 'sign-in-after-idle', actor: 'office', to: () => '/claim/sign-in?reason=idle&return=%2Fme%2Fhome', ready: text(/signed out after 30 minutes/) },
  { name: 'request-pilot-access', actor: 'office', to: () => '/claim/sign-up?return=%2Fme%2Fhome', ready: (p) => expect(p.getByRole('heading', { name: 'Request pilot access' })).toBeVisible() },
  { name: 'join-signed-out', actor: 'office', to: () => pendingInvite, ready: text('You’ve been invited to Lamina') },
  { name: 'join-physician-preview', actor: 'newcomer', to: () => '/me/home', ready: main,
    act: async (_p, tools) => { const newcomer = await tools.newcomer(); await createAccountFromInvitation(newcomer, pendingInvite); await expect(newcomer.page.getByText('only you can')).toBeVisible() } },
  { name: 'mfa-setup', actor: 'newcomer', to: () => pendingInvite, ready: text('only you can'), mask: MASK,
    act: async (p) => {
      await p.getByRole('button', { name: 'Accept invitation' }).click()
      await p.getByRole('button', { name: 'Set up my authenticator' }).click()
      await expect(p.getByLabel('Setup key')).toBeVisible()
    } },
  { name: 'onboarding-invited-physician', actor: 'newcomer', to: () => '/me/home', ready: text('Set up two-step sign-in'),
    act: async (p) => {
      await p.getByRole('button', { name: 'Set up my authenticator' }).click()
      const key = (await p.getByLabel('Setup key').innerText()).trim()
      await p.getByLabel('6-digit code').fill(totpCode(key)); await p.getByRole('button', { name: 'Verify' }).click()
      await p.getByRole('button', { name: /^Continue to Lamina/ }).click()
      await expect(p.getByRole('note')).toContainText('as a physician')
    } },
  { name: 'mfa-enter-code', actor: 'newcomer', to: () => '/me/home', ready: main,
    act: async (p, tools) => {
      const newcomer = await tools.newcomer()
      await p.getByRole('button', { name: 'Sign out' }).first().click()
      await p.goto('/claim/sign-in?return=%2Fme%2Fhome')
      await p.getByLabel('Email').fill(newcomer.email); await p.getByLabel('Password').fill(newcomer.password)
      await p.getByRole('main').getByRole('button', { name: /^Sign in/ }).click()
      await expect(p.getByRole('heading', { name: 'Enter your code' })).toBeVisible()
    } },
  { name: 'mfa-recovery-request', actor: 'newcomer', to: () => '/me/home', ready: text('Enter your code'),
    act: async (p) => { await p.getByRole('button', { name: 'Lost your authenticator?' }).click(); await expect(p.getByText('never a practice admin')).toBeVisible() } },
  { name: 'access-ended', actor: 'leaver', to: () => '/me/home', ready: main,
    act: async (p, tools) => {
      const admin = await tools.admin()
      const leaver = await tools.leaver()
      const path = await invite(admin, leaver.email, 'Staff', 'Temp desk (E2E)')
      await createAccountFromInvitation(leaver, path)
      await p.getByRole('button', { name: 'Accept invitation' }).click()
      await p.getByRole('button', { name: 'Set up my authenticator' }).click()
      await p.getByLabel('6-digit code').fill(totpCode((await p.getByLabel('Setup key').innerText()).trim())); await p.getByRole('button', { name: 'Verify' }).click()
      await p.getByRole('button', { name: /^Continue to Lamina/ }).click()
      await expect(p.getByRole('navigation', { name: 'Primary' }).first().getByRole('link', { name: 'Home' })).toBeVisible()
      await admin.goto('/me/practice')
      await admin.locator('.pilot-member', { hasText: 'Temp desk (E2E)' }).getByRole('button', { name: 'Deactivate…' }).click()
      await admin.getByRole('group', { name: 'Deactivate Temp desk (E2E)' }).getByRole('button', { name: 'Deactivate' }).click()
      await expect(admin.locator('.pilot-member', { hasText: 'Temp desk (E2E)' })).toHaveCount(0)
      await p.goto('/me/home')
      await expect(p.getByRole('heading', { name: /has ended|signed out/ })).toBeVisible()
    } },
  // Step 18 follow-ups (appended): flags behind an automatic return need notes; the Ready check splits items.
  { name: 'readiness-flags-need-notes', actor: 'physician', before: () => seedStep('flag-auto-draft-three-times'), to: () => '/me/agent?tab=readiness', ready: text('needs resolving'),
    act: async (p) => { await p.getByRole('button', { name: 'Resolve…' }).first().click(); await expect(p.getByLabel('What did you find?')).toBeVisible() } },
  { name: 'staff-ready-received-not-verified', actor: 'staff', before: () => seedStep('new-unverified-referral'), to: () => referralPath(seedState().referrals.unverified!), ready: card,
    act: async (p) => { await p.locator('aside.ref-next').getByRole('button', { name: /^Ready for / }).click(); await expect(p.getByText('Received, not verified:')).toBeVisible() } },
  // Run 2 (appended): the practice idle timeout an admin sets, and two physicians in one practice
  // (the second joins practice A as a non-admin; nothing after this depends on where they are).
  { name: 'security-idle-timeout-setting', actor: 'physician', to: () => '/me/practice#security', ready: (p) => expect(p.getByRole('form', { name: 'Idle sign-out for the practice' })).toBeVisible() },
  { name: 'second-physician-practice-learning-read-only', actor: 'second_physician', before: () => seedStep('join-second-physician'), to: () => '/me/agent?tab=teach', ready: text('an admin physician confirms practice-wide statements') },
  { name: 'second-physician-home-same-practice', actor: 'second_physician', to: () => '/me/home', ready: main },
  // `after` puts the second physician back in their own practice: the next viewport replays the list.
  { name: 'second-physician-conflict-other-physician', actor: 'second_physician', to: (s) => referralPath(s.referrals.conflict_keep), ready: card,
    after: () => seedStep('return-second-physician') },
  // Run 3: the intake pipeline (inbox delivered through the signed mock fax/email webhooks).
  { name: 'intake-inbox-email-referral', actor: 'staff', before: () => seedStep('intake-inbox'), to: () => intakeItem('email:Robin Lumen-Synthetic'),
    ready: text('Read from the document') },
  { name: 'intake-fax-reply-request-match', actor: 'staff', to: () => intakeItem('fax:Robin Lumen-Synthetic'),
    ready: (p) => expect(p.getByRole('group', { name: 'Possible reply to an information request' })).toBeVisible() },
  { name: 'intake-multi-referral-split', actor: 'staff', to: () => intakeItem('fax:Quinn Harbor-Synthetic'), ready: text('Read from the document'),
    act: async (p) => { await p.getByRole('button', { name: 'Split by page…' }).click() } },
  { name: 'intake-junk-dismiss', actor: 'staff', to: () => intakeItem('fax:unidentified'), ready: text('Read from the document'),
    act: async (p) => { await p.getByRole('button', { name: 'Dismiss…' }).click() } },
  { name: 'intake-scanned-referral-create', actor: 'staff', to: () => intakeItem('fax:JORDAN ASH-SYNTHETIC'), ready: text('Read from the document'),
    act: async (p) => { await p.getByRole('button', { name: 'Create referral…' }).click() } },
  { name: 'intake-physician-read-only', actor: 'physician', to: () => intakeItem('fax:Quinn Harbor-Synthetic'), ready: text('Act on this item') },
  { name: 'staff-home-intake-waiting', actor: 'staff', to: () => '/me/home', ready: text(/waiting in Intake/) },
  { name: 'referral-evidence-outside-window', actor: 'staff', to: () => referralPath(seedState().intake!.old_result_referral!), ready: text('Outside the window.') },
  { name: 'patient-possible-duplicate', actor: 'staff', before: () => seedStep('intake-inbox'), to: () => `/me/patients/${seedState().intake!.duplicate_patient}`,
    ready: (p) => expect(p.getByRole('region', { name: 'Possible duplicates' })).toBeVisible() },
  // The hosted synthetic deployment's strip, with the agent panel open: it must take layout space.
  { name: 'physician-home-synthetic-banner', actor: 'physician', to: () => '/me/home', prepare: async (page: Page) => { await page.route(/\/health$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok', data_mode: 'synthetic', deployment: 'synthetic' }) })) },
    ready: text(/Synthetic demo · no PHI/) },
  { name: 'teach-input-privacy-hint', actor: 'physician', to: () => '/me/agent?tab=teach', ready: text('Avoid patient names or identifiers.') },
  // UX rehaul (appended): Activity for staff, the one conversation, the docked ask bar, new-page states.
  { name: 'staff-activity', actor: 'staff', to: () => '/me/activity', ready: (p) => expect(p.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible({ timeout: 30_000 }) },
  { name: 'conversation-general', actor: 'physician', to: () => '/me/home', ready: main,
    act: async (p) => {
      const chip = p.getByRole('button', { name: 'Which referrals are waiting on information?' }).first()
      if ((p.viewportSize()?.width ?? 1440) > 760) await chip.click()
      else { const bar = p.locator('.quiet-dock-bar input'); await bar.fill('Which referrals are waiting on information?'); await bar.press('Enter') }
      await expect(p.locator('.quiet-turn-agent').last()).toBeVisible({ timeout: 20_000 })
    } },
  { name: 'conversation-scoped-evidence', actor: 'physician', to: (s) => referralPath(s.referrals.verify), ready: card,
    act: async (p) => {
      // Phones show only the compact bar (no chips): type the question there instead.
      const chip = p.getByRole('button', { name: 'Why this recommendation?' }).first()
      if ((p.viewportSize()?.width ?? 1440) > 760) await chip.click()
      else { const bar = p.locator('.quiet-dock-bar input'); await bar.fill('Why this recommendation?'); await bar.press('Enter') }
      await expect(p.getByRole('complementary', { name: 'Referral evidence' }).getByText(/Checked against/)).toBeVisible({ timeout: 20_000 })
    } },
  { name: 'patients-docked-ask', actor: 'physician', to: () => '/me/patients', ready: text('Vega Verify-E2E'),
    act: async (p) => { await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(400) } },
  { name: 'state-loading-home', actor: 'physician', mock: 'loading', mockRoute: /\/api\/me\/practice\/home(\?.*)?$/, to: () => '/me/home', ready: text('Gathering what needs you…') },
  { name: 'state-error-activity', actor: 'staff', mock: 'error', mockRoute: /\/api\/me\/practice\/(activity|home\?record_view=false)$/, to: () => '/me/activity', ready: (p) => expect(p.getByRole('alert').first()).toBeVisible() },
  { name: 'staff-patients', actor: 'staff', to: () => '/me/patients', ready: text('Vega Verify-E2E') },
  // UX follow-up (appended): the possible-duplicate flag on the list and the record, for both roles, and
  // Ask Lamina answering a status question in the app's own status words.
  { name: 'staff-patients-duplicate-flag', actor: 'staff', before: () => seedStep('intake-inbox'), to: () => '/me/patients', ready: text('Possible duplicate') },
  { name: 'physician-patients-duplicate-flag', actor: 'physician', before: () => seedStep('intake-inbox'), to: () => '/me/patients', ready: text('Possible duplicate') },
  { name: 'physician-patient-possible-duplicate', actor: 'physician', before: () => seedStep('intake-inbox'), to: () => `/me/patients/${seedState().intake!.duplicate_patient}`,
    ready: (p) => expect(p.getByRole('region', { name: 'Possible duplicates' })).toBeVisible() },
  { name: 'conversation-status-physician', actor: 'physician', to: () => '/me/home', ready: main, act: askStatus('Vega Verify-E2E') },
  { name: 'conversation-status-staff', actor: 'staff', to: () => '/me/home', ready: main, act: askStatus('Vega Verify-E2E') },
  // Calm pass (appended): design_references/calm_mockups. Every screen at its real viewport: the
  // first capture is exactly what the window shows (the page column scrolls inside the shell, above
  // the ask bar); `.full.png` lets the column grow to show everything below the fold.
  { name: 'calm-physician-home', actor: 'physician', to: () => '/me/home', ready: calmSettled, frames: [0, 120, 300, 550, 900] },
  { name: 'calm-physician-panel-open', actor: 'physician', to: () => '/me/home', ready: calmSettled, act: askFromBar('Which referrals are waiting on information?') },
  { name: 'calm-physician-see-all', actor: 'physician', to: () => '/me/home', ready: calmSettled, act: openSeeAll },
  { name: 'calm-physician-fit-questions', actor: 'physician', to: () => '/me/home', ready: calmSettled, act: openFitMidFlow },
  { name: 'calm-physician-patients-your-move', actor: 'physician', to: () => '/me/patients', ready: patientsReady, act: patientsTab('Your move') },
  { name: 'calm-physician-patients-waiting', actor: 'physician', to: () => '/me/patients', ready: patientsReady, act: patientsTab('Waiting on others') },
  { name: 'calm-physician-patients-closed', actor: 'physician', to: () => '/me/patients', ready: patientsReady, act: patientsTab('Closed') },
  { name: 'calm-physician-activity-yesterday', actor: 'physician', before: () => seedStep('yesterday-activity'), to: () => '/me/activity', ready: text(/^Today /), act: openYesterday },
  { name: 'calm-physician-referral-panel', actor: 'physician', to: (s) => referralPath(s.referrals.verify), ready: card, act: askFromBar('Why this recommendation?') },
  { name: 'calm-staff-home', actor: 'staff', to: () => '/me/home', ready: calmSettled, frames: [0, 300, 900] },
  { name: 'calm-staff-panel-open', actor: 'staff', to: () => '/me/home', ready: calmSettled, act: askFromBar('What needs checking today?') },
  { name: 'calm-staff-see-all', actor: 'staff', to: () => '/me/home', ready: calmSettled, act: openSeeAll },
  { name: 'calm-staff-patients-your-move', actor: 'staff', to: () => '/me/patients', ready: patientsReady, act: patientsTab('Your move') },
  { name: 'calm-staff-patients-waiting', actor: 'staff', to: () => '/me/patients', ready: patientsReady, act: patientsTab('Waiting on others') },
  { name: 'calm-staff-patients-closed', actor: 'staff', to: () => '/me/patients', ready: patientsReady, act: patientsTab('Closed') },
  { name: 'calm-staff-activity-yesterday', actor: 'staff', before: () => seedStep('yesterday-activity'), to: () => '/me/activity', ready: text(/^Today /), act: openYesterday },
  { name: 'calm-empty-home', actor: 'second_physician', before: () => seedStep('shadow-second-physician'), to: () => '/me/home', ready: text('Nothing needs you right now.') },
  // ux-referral (appended): design_references/referral_mockups. Physician and staff, chat closed and
  // open, the three pop-ups (Correct it, Why, Show details), staff tasks and the patient record.
  { name: 'calm-ref-physician-packet', actor: 'physician', before: () => seedStep('referral-page-scenarios'), to: () => referralPath(seedState().referrals.packet!), ready: refSettled },
  { name: 'calm-ref-physician-why', actor: 'physician', to: () => referralPath(seedState().referrals.packet!), ready: refSettled,
    act: async (p) => { await refOpen(p, 'Why Lamina suggests this'); await expect(p.getByRole('dialog', { name: 'How Lamina triaged this' })).toBeVisible() } },
  { name: 'calm-ref-physician-conflict', actor: 'physician', to: (s) => referralPath(s.referrals.conflict_keep), ready: refSettled },
  { name: 'calm-ref-physician-settle', actor: 'physician', to: (s) => referralPath(s.referrals.conflict_keep), ready: refSettled,
    act: async (p) => { await refOpen(p, 'Correct it'); await expect(p.getByRole('dialog', { name: /^Correct the / })).toBeVisible() } },
  { name: 'calm-ref-physician-chat-open', actor: 'physician', to: (s) => referralPath(s.referrals.conflict_keep), ready: refSettled, act: askFromBar('What is Cole’s blood pressure?') },
  { name: 'calm-ref-physician-show-details', actor: 'physician', to: (s) => referralPath(s.referrals.conflict_keep), ready: refSettled,
    act: async (p) => { await askFromBar('Why this recommendation?')(p); if ((p.viewportSize()?.width ?? 1440) <= 760) { await p.getByRole('button', { name: 'Close conversation' }).click(); return }
      await p.locator('aside.ref-next').getByRole('button', { name: 'Show details' }).click(); await expect(p.getByRole('dialog', { name: /^Next step for / })).toBeVisible() } },
  { name: 'calm-ref-physician-history-all', actor: 'physician', to: () => referralPath(seedState().referrals.packet!), ready: refSettled,
    act: async (p) => { const all = p.locator('#ref-history').getByRole('button', { name: /^Show all/ }); if (await all.count()) await all.click(); await p.locator('#ref-history').scrollIntoViewIfNeeded() } },
  { name: 'calm-ref-staff-partial-reply', actor: 'staff', to: () => referralPath(seedState().referrals.partial!), ready: refSettled },
  { name: 'calm-ref-staff-missing', actor: 'staff', before: () => seedStep('new-missing-referral'), to: () => referralPath(seedState().referrals.auto_draft!), ready: refSettled },
  { name: 'calm-ref-staff-conflict', actor: 'staff', to: (s) => referralPath(s.referrals.conflict_keep), ready: refSettled },
  { name: 'calm-ref-staff-declined-notify', actor: 'staff', to: (s) => referralPath(s.referrals.declined_notify), ready: refSettled },
  { name: 'calm-ref-staff-chat-open', actor: 'staff', to: () => referralPath(seedState().referrals.partial!), ready: refSettled, act: askFromBar('What’s missing for this referral?') },
  { name: 'calm-ref-patient-record', actor: 'physician', to: () => `/me/patients/${seedState().intake?.duplicate_patient ?? ''}`, before: () => seedStep('intake-inbox'), ready: main },
  { name: 'calm-ref-staff-patient-record', actor: 'staff', to: () => `/me/patients/${seedState().intake?.duplicate_patient ?? ''}`, ready: main },
  { name: 'calm-agent', actor: 'physician', to: () => '/me/agent', ready: text(/Shadow|Partly active/) },
  { name: 'calm-staff-agent', actor: 'staff', to: () => '/me/agent', ready: (p) => expect(p.locator('main').getByText(/’s agent/).first()).toBeVisible() },
  { name: 'calm-settings', actor: 'physician', to: () => '/me/practice#security', ready: text('Sign-in & security') },
  { name: 'calm-staff-settings', actor: 'staff', to: () => '/me/practice', ready: main },
  { name: 'calm-setup-review', actor: 'physician', to: () => '/me/setup?stage=review', ready: text('This is how your agent will represent you') },
  // ---- ux-agent (design_references/agent_mockups): the review set for this run (E2E_ONLY=…).
  { name: 'agent-physician-home', actor: 'physician', before: () => seedStep('rule-refines'), to: () => '/me/home', ready: calmSettled },
  { name: 'agent-physician-review-popup', actor: 'physician', to: () => '/me/home', ready: calmSettled, act: openReview },
  { name: 'agent-physician-see-all', actor: 'physician', to: () => '/me/home', ready: calmSettled, act: openSeeAll },
  { name: 'agent-staff-home', actor: 'staff', to: () => '/me/home', ready: calmSettled },
  { name: 'agent-staff-review-popup', actor: 'staff', to: () => '/me/home', ready: calmSettled, act: openReview },
  { name: 'agent-physician-patients', actor: 'physician', to: () => '/me/patients', ready: patientsReady, act: patientsTab('Your move') },
  { name: 'agent-staff-patients', actor: 'staff', to: () => '/me/patients', ready: patientsReady, act: patientsTab('Your move') },
  { name: 'agent-physician-activity', actor: 'physician', before: () => seedStep('yesterday-activity'), to: () => '/me/activity', ready: text(/^Today /) },
  { name: 'agent-staff-activity-documents', actor: 'staff', to: () => '/me/activity', ready: text(/^Today /),
    act: async (p) => { await p.getByRole('button', { name: 'Documents', exact: true }).click() } },
  { name: 'agent-ref-physician', actor: 'physician', before: () => seedStep('referral-page-scenarios'), to: () => referralPath(seedState().referrals.packet!), ready: refSettled },
  { name: 'agent-ref-physician-conflict', actor: 'physician', to: (s) => referralPath(s.referrals.conflict_keep), ready: refSettled },
  { name: 'agent-ref-physician-why', actor: 'physician', to: () => referralPath(seedState().referrals.packet!), ready: refSettled,
    act: async (p) => { await refOpen(p, /^Why/); await expect(p.getByRole('dialog', { name: 'How Lamina triaged this' })).toBeVisible() } },
  { name: 'agent-ref-physician-settle', actor: 'physician', to: (s) => referralPath(s.referrals.conflict_keep), ready: refSettled,
    act: async (p) => { await refOpen(p, 'Correct it'); await expect(p.getByRole('dialog', { name: /^Correct / })).toBeVisible() } },
  { name: 'agent-ref-physician-chat-tray', actor: 'physician', to: (s) => referralPath(s.referrals.conflict_keep), ready: refSettled,
    act: async (p) => { await askFromBar('What is Cole’s blood pressure?')(p); await expandTray(p) } },
  { name: 'agent-ref-physician-chat-tray-collapsed', actor: 'physician', to: (s) => referralPath(s.referrals.conflict_keep), ready: refSettled,
    act: askFromBar('Why this recommendation?') },
  { name: 'agent-ref-physician-scrolled', actor: 'physician', to: () => referralPath(seedState().referrals.packet!), ready: refSettled,
    act: async (p) => { await p.locator('.calm-scroll').evaluate((node) => node.scrollTo({ top: node.scrollHeight })); await p.waitForTimeout(400) } },
  { name: 'agent-ref-physician-phone-sheet', actor: 'physician', to: () => referralPath(seedState().referrals.packet!), ready: refSettled,
    act: async (p) => {
      await p.locator('.calm-scroll').evaluate((node) => node.scrollTo({ top: node.scrollHeight })); await p.waitForTimeout(400)
      const chip = p.locator('.ns-chip')
      if (await chip.count()) { await chip.click(); await expect(p.getByRole('dialog', { name: /^Next step for / })).toBeVisible() }
    } },
  { name: 'agent-ref-staff-partial', actor: 'staff', to: () => referralPath(seedState().referrals.partial!), ready: refSettled },
  { name: 'agent-ref-staff-ready', actor: 'staff', to: (s) => referralPath(s.referrals.flag), ready: refSettled },
  { name: 'agent-ref-staff-chat-tray', actor: 'staff', to: () => referralPath(seedState().referrals.partial!), ready: refSettled,
    act: async (p) => { await askFromBar('What’s missing for this referral?')(p); await expandTray(p) } },
  { name: 'agent-ref-staff-ask-again', actor: 'staff', to: () => referralPath(seedState().referrals.partial!), ready: refSettled,
    act: async (p) => { await refOpen(p, 'Ask again'); await expect(p.getByRole('dialog', { name: 'Ask again' })).toBeVisible() } },
  { name: 'agent-patient-record', actor: 'physician', before: () => seedStep('intake-inbox'), to: () => `/me/patients/${seedState().intake?.duplicate_patient ?? ''}`, ready: main },
  { name: 'agent-staff-patient-record', actor: 'staff', to: () => `/me/patients/${seedState().intake?.duplicate_patient ?? ''}`, ready: main },
  { name: 'agent-menu', actor: 'physician', to: () => '/me/home', ready: calmSettled,
    act: async (p) => { await p.getByRole('button', { name: /your agent, network and settings$/ }).click(); await expect(p.getByRole('menu', { name: 'Account' })).toBeVisible() } },
  { name: 'agent-settings-practice', actor: 'physician', to: () => '/me/practice', ready: text('Practice name') },
  { name: 'agent-settings-team', actor: 'physician', to: () => '/me/practice#team', ready: text('Invite someone') },
  { name: 'agent-settings-security', actor: 'physician', to: () => '/me/practice#security', ready: text('Two-step sign-in') },
  { name: 'agent-staff-settings', actor: 'staff', to: () => '/me/practice', ready: text('A practice admin changes these.') },
  { name: 'agent-overview', actor: 'physician', to: () => '/me/agent', ready: text('Referrals you take') },
  { name: 'agent-rules', actor: 'physician', to: () => '/me/rules?type=Thyroid%20nodule', ready: text('More specific') },
  { name: 'agent-rule-edit', actor: 'physician', to: () => '/me/rules?type=Thyroid%20nodule', ready: text('More specific'),
    act: async (p) => { await p.getByRole('button', { name: /^Edit: Recent TSH/ }).click(); await expect(p.getByRole('dialog', { name: 'Edit rule' })).toContainText('Used in') } },
  { name: 'agent-capabilities', actor: 'physician', before: () => { seedStep('resolve-auto-draft-flags'); seedStep('shadow-auto-draft') }, to: () => '/me/agent?tab=capabilities', ready: text(/^Off: does nothing/) },
  { name: 'agent-capabilities-details', actor: 'physician', to: () => '/me/agent?tab=capabilities', ready: text(/^Off: does nothing/),
    act: async (p) => { await p.getByRole('region', { name: 'Suggest a triage for each referral' }).getByRole('button', { name: /^Details/ }).click() } },
  { name: 'agent-capabilities-locked', actor: 'second_physician', before: () => seedStep('shadow-second-physician'), to: () => '/me/agent?tab=capabilities', ready: text(/^Off: does nothing/) },
  { name: 'agent-public', actor: 'physician', to: () => '/me/agent?tab=public', ready: text('Talk to it as a referring office'),
    act: async (p) => {
      const chat = p.getByRole('region', { name: 'Talk to it as a referring office' })
      for (const question of ['What should I include?', 'Do you take type 1 diabetes pump patients?']) {
        const before = await chat.locator('.agent-public-a').count()
        await chat.getByRole('textbox', { name: 'Ask as a referring office' }).fill(question)
        await chat.getByRole('button', { name: 'Send' }).click()
        await expect(chat.locator('.agent-public-a')).toHaveCount(before + 1, { timeout: 15_000 })
      }
    } },
  { name: 'agent-staff-overview', actor: 'staff', to: () => '/me/agent', ready: text(/Referrals .* takes/) },
  { name: 'agent-staff-rules', actor: 'staff', to: () => '/me/rules?type=Thyroid%20nodule', ready: text(/Always goes to/) },
  { name: 'agent-staff-capabilities', actor: 'staff', to: () => '/me/agent?tab=capabilities', ready: text(/can change these/) },
  { name: 'agent-network', actor: 'physician', to: () => '/me/network', ready: text('Colleagues'),
    act: async (p) => { await p.getByLabel('Sort').selectOption('referrals') } },
  { name: 'agent-setup-review', actor: 'physician', to: () => '/me/setup?stage=review', ready: text('This is how your agent will represent you') },
  // v3 (design_references/referral_v3_mockups): the five type styles, On this page, the packet pop-up, Activity.
  { name: 'v3-ref-physician', actor: 'physician', before: () => seedStep('referral-page-scenarios'), to: () => referralPath(seedState().referrals.packet!), ready: refSettled },
  { name: 'v3-ref-physician-scrolled', actor: 'physician', to: () => referralPath(seedState().referrals.packet!), ready: refSettled,
    act: async (p) => { await p.locator('#ref-documents').scrollIntoViewIfNeeded(); await p.waitForTimeout(400) } },
  { name: 'v3-ref-physician-help', actor: 'physician', to: () => referralPath(seedState().referrals.packet!), ready: refSettled,
    act: async (p) => { await p.locator('#ref-clinical .calm-help-button').click(); await expect(p.getByRole('tooltip')).toBeVisible() } },
  { name: 'v3-ref-packet-from-fact', actor: 'physician', to: () => referralPath(seedState().referrals.packet!), ready: refSettled,
    act: async (p) => { await p.locator('#ref-clinical .ref-fact').filter({ hasText: 'Lisinopril' }).click(); await expect(p.locator('.packet-line.on')).toBeVisible() } },
  { name: 'v3-ref-packet-view', actor: 'physician', to: () => referralPath(seedState().referrals.packet!), ready: refSettled,
    act: async (p) => { await p.locator('#ref-clinical').getByRole('button', { name: 'View packet' }).click(); await expect(p.locator('.packet-page')).toBeVisible() } },
  { name: 'v3-ref-correct', actor: 'physician', to: (s) => referralPath(s.referrals.conflict_keep), ready: refSettled,
    act: async (p) => { await refOpen(p, 'Correct it'); await expect(p.getByRole('dialog', { name: /^Correct the visit type for / })).toBeVisible() } },
  { name: 'v3-ref-staff', actor: 'staff', to: () => referralPath(seedState().referrals.partial!), ready: refSettled },
  { name: 'v3-activity', actor: 'physician', to: () => '/me/activity', ready: text('Today') },
  { name: 'v3-activity-help', actor: 'physician', to: () => '/me/activity', ready: text('Today'),
    act: async (p) => { await p.locator('main .calm-title-row .calm-help-button').click(); await expect(p.getByRole('tooltip')).toBeVisible() } },
  { name: 'v3-home', actor: 'physician', to: () => '/me/home', ready: calmSettled },
  { name: 'v3-staff-home', actor: 'staff', to: () => '/me/home', ready: calmSettled },
  { name: 'v3-patients', actor: 'physician', to: () => '/me/patients', ready: main },
  { name: 'v3-agent-overview', actor: 'physician', to: () => '/me/agent', ready: text('Referrals you take') },
  { name: 'v3-agent-rules', actor: 'physician', to: () => '/me/rules?type=Thyroid%20nodule', ready: text('More specific') },
  { name: 'v3-agent-capabilities', actor: 'physician', to: () => '/me/agent?tab=capabilities', ready: text(/^Off: does nothing/) },
  { name: 'v3-network', actor: 'physician', to: () => '/me/network', ready: text('Colleagues') },
  { name: 'v3-settings', actor: 'physician', to: () => '/me/practice', ready: text('Practice name') },
  { name: 'v3-patient-record', actor: 'physician', before: () => seedStep('intake-inbox'), to: () => `/me/patients/${seedState().intake?.duplicate_patient ?? ''}`, ready: main },
  { name: 'v3-sign-in', actor: 'office', to: () => '/claim/sign-in?return=%2Fme%2Fhome', ready: text('Sign in') },
]

/** The referral page has loaded and its first-load fade has finished. */
async function refSettled(p: Page) {
  await expect(p.locator('aside.ref-next')).toBeVisible({ timeout: 30_000 })
  await p.waitForTimeout(900)
}

/** Click a Next step link (on phones it sits above the sections, so scroll to it first). */
async function refOpen(p: Page, name: string | RegExp) {
  const button = p.locator('aside.ref-next').getByRole('button', { name })
  await button.scrollIntoViewIfNeeded()
  await button.click()
}

/** ux-agent: with the chat open, expand the "Next step" tray above the panel's input (wide screens). */
async function expandTray(p: Page) {
  const toggle = p.getByRole('complementary', { name: 'Conversation with Lamina' }).locator('.ns-tray-toggle')
  if (await toggle.count()) { await toggle.click(); await p.waitForTimeout(400) }
}

/** ux-agent: Home → the first Review / Verify / Resolve row opens its pop-up. */
async function openReview(p: Page) {
  // Rows that aren't a referral (received documents, agent notes) navigate; try each until one opens the pop-up.
  const actions = p.locator('.calm-rows .calm-pill.primary')
  const home = p.url()
  for (let index = 0; index < await actions.count(); index += 1) {
    await actions.nth(index).click()
    const dialog = p.getByRole('dialog', { name: /, next step$/ })
    if (await dialog.waitFor({ timeout: 4_000 }).then(() => true).catch(() => false)) { await p.waitForTimeout(400); return }
    if (p.url() !== home) { await p.goto(home); await calmSettled(p) }
  }
  throw new Error('no Home row opened the Review pop-up')
}

/** Home has answered and the first-load fade has finished. */
async function calmSettled(p: Page) {
  await expect(p.getByRole('heading', { name: 'Needs you', level: 2 })).toBeVisible({ timeout: 30_000 })
  await expect(p.getByText(/waiting for you\.|Nothing needs you right now\./).first()).toBeVisible({ timeout: 30_000 })
  await p.waitForTimeout(1800)
}

/** Type into the one ask bar and send: the conversation panel (a sheet on phones) opens with the answer. */
function askFromBar(question: string) {
  return async (p: Page) => {
    const bar = p.getByRole('form', { name: 'Ask Lamina' }).getByRole('textbox')
    await bar.fill(question)
    await bar.press('Enter')
    await expect(p.getByRole('complementary', { name: 'Conversation with Lamina' }).locator('.calm-turn-agent').last()).toBeVisible({ timeout: 20_000 })
    await p.waitForTimeout(500)
  }
}

async function openSeeAll(p: Page) {
  await p.getByRole('button', { name: /^See all \d+/ }).click()
  await expect(p.getByRole('dialog', { name: 'Everything waiting for you' })).toBeVisible()
}

async function openYesterday(p: Page) {
  await p.getByRole('region', { name: 'Yesterday' }).getByRole('button', { name: /^Show \d+/ }).click({ timeout: 15_000 })
}

/** Open the fit questions and move one question in (or show the first when there is only one). */
async function openFitMidFlow(p: Page) {
  await p.getByRole('button', { name: /fit questions?$|^Answer: .*fit question/i }).first().click()
  const dialog = p.getByRole('dialog', { name: 'Fit questions' })
  await expect(dialog).toBeVisible()
  const progress = await dialog.getByText(/^Question 1 of (\d+)/).innerText()
  if (!/of 1\b/.test(progress)) await dialog.getByRole('button', { name: 'Skip for now' }).click()
}

async function patientsReady(p: Page) {
  await expect(p.getByRole('tab', { name: /^Your move · \d+/ })).toBeVisible({ timeout: 30_000 })
}

function patientsTab(name: string) {
  return async (p: Page) => { await p.getByRole('tab', { name: new RegExp(`^${name} · `) }).click(); await p.waitForTimeout(200) }
}

/** Ask "Where is <patient>'s referral?" from Home (the large box on wide screens, the docked bar on phones). */
function askStatus(patient: string) {
  return async (p: Page) => {
    const wide = (p.viewportSize()?.width ?? 1440) > 760
    const input = wide ? p.locator('.quiet-ask input').first() : p.locator('.quiet-dock-bar input')
    await input.fill(`Where is ${patient}'s referral?`)
    await input.press('Enter')
    await expect(p.locator('.quiet-turn-agent').last()).toContainText('Status:', { timeout: 20_000 })
  }
}

function intakeItem(key: string): string {
  const id = seedState().intake?.items?.[key]
  if (!id) throw new Error(`no seeded intake item ${key}`)
  return `/me/intake?item=${id}`
}

// E2E_ONLY=name,name captures just those screens (e.g. a follow-up round on affected screens);
// numbering stays the same as the full list so rounds compare file-for-file.
const only = new Set((process.env.E2E_ONLY ?? '').split(',').map((name) => name.trim()).filter(Boolean))

test('capture the UI-review screens', async ({ as, seed, invitee }, testInfo) => {
  test.setTimeout(45 * 60_000)
  const size = testInfo.project.use.viewport!
  const dir = path.join(ROOT_DIR, 'ui-review', runName, `${size.width}x${size.height}`)
  mkdirSync(dir, { recursive: true })
  let newcomer: Invitee | null = null
  let leaver: Invitee | null = null
  const tools: Tools = {
    admin: () => as('physician'),
    newcomer: async () => (newcomer ??= await invitee('newcomer')),
    leaver: async () => (leaver ??= await invitee('leaver')),
  }
  for (const [index, shot] of SHOTS.entries()) {
    if (only.size && !only.has(shot.name)) {
      // Steps that set up later shots still run, so a filtered run sees the same states.
      shot.before?.()
      shot.after?.()
      continue
    }
    shot.before?.()
    const page = shot.actor === 'newcomer' ? (await tools.newcomer()).page : shot.actor === 'leaver' ? (await tools.leaver()).page : await as(shot.actor)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await shot.prepare?.(page)
    if (shot.mock) {
      await page.route(shot.mockRoute ?? /\/api\/me\/practice\/referrals\/[^/]+$/, async (route) => {
        if (shot.mock === 'loading') return // never answered: the page stays in its loading state
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: { code: 'e2e_error', message: 'Simulated server error (e2e)' } }) })
      })
    }
    const file = path.join(dir, `${String(index + 1).padStart(2, '0')}-${shot.name}.png`)
    await page.goto(shot.to(seed))
    for (const [k, ms] of (shot.frames ?? []).entries()) {
      await page.waitForTimeout(k === 0 ? ms : ms - shot.frames![k - 1])
      await page.screenshot({ path: file.replace(/\.png$/, `.fade-${String(ms).padStart(4, '0')}ms.png`) })
    }
    await shot.ready?.(page)
    await shot.act?.(page, tools)
    if (!shot.mock) await page.waitForLoadState('networkidle').catch(() => undefined)
    await page.evaluate(() => document.fonts?.ready)
    const mask = [...(shot.mask ?? []), '[data-private]'].map((selector) => page.locator(selector))
    if (shot.name.startsWith('calm-') || await page.locator('.quiet.calm-shell').count()) {
      // What the window shows (the column scrolls inside the shell), then the whole column.
      await page.screenshot({ path: file, animations: 'disabled', mask })
      const unlock = await page.addStyleTag({ content: '.quiet.calm-shell{height:auto!important;overflow:visible!important}.calm-scroll{overflow:visible!important}' })
      await page.screenshot({ path: file.replace(/\.png$/, '.full.png'), fullPage: true, animations: 'disabled', mask })
      await unlock.evaluate((node) => (node as Element).remove())
    } else await page.screenshot({ path: file, fullPage: true, animations: 'disabled', mask })
    // On the phone, also the first screen exactly as the viewport shows it (fixed elements in place).
    if (size.width < 600) await page.screenshot({ path: file.replace(/\.png$/, '.fold.png'), animations: 'disabled', mask })
    if (shot.mock) await page.unrouteAll({ behavior: 'ignoreErrors' })
    shot.after?.()
  }
})
