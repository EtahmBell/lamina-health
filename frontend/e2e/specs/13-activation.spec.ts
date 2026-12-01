/* Step 18: readiness review and physician-approved activation, across roles.
 * Physician A has enough shadow history (seeded); the second physician does not. Runs last: it
 * turns drafting on, and ends by pausing everything. */
import { seedState } from '../support/env.ts'
import { expect, nextStep, openReferral, seeAll, seedStep, shortDoctor, test } from '../support/fixtures.ts'

// ux-agent: the Readiness page is Your agent → Capabilities (a card per capability, Details as a pop-up).
const CAPABILITIES = '/me/agent?tab=capabilities'
const DRAFTING = 'Draft missing-information requests'

test('a physician without enough shadow history sees why, and On stays locked', async ({ as }) => {
  const second = await as('second_physician')
  await second.goto(CAPABILITIES)
  const drafting = second.getByRole('region', { name: DRAFTING })
  await expect(drafting).toContainText(/Needs \d+ more decided referrals?/)
  await expect(drafting.getByRole('group', { name: /: mode$/ }).getByRole('button', { name: 'On' })).toBeDisabled()
  await second.getByText('Always yours', { exact: true }).click()
  await expect(second.locator('main')).toContainText('Accepting, redirecting or declining a referral')
})

test('the review compares recommendations with the physician’s decisions, with raw counts', async ({ as, seed }) => {
  const physician = await as('physician')
  await physician.goto('/me/home')
  // Calm pass: three rows on Home; See all lists everything (the readiness review is under "Your agent").
  await expect((await seeAll(physician)).getByText('Your agent’s readiness review is available')).toBeVisible()
  await physician.keyboard.press('Escape')
  await physician.goto(CAPABILITIES)
  const triage = physician.getByRole('region', { name: 'Suggest a triage for each referral' })
  await expect(triage).toContainText(/Matched you completely on \d+ of \d+ decisions/)
  await expect(physician.locator('.agent-caps-status')).toContainText(/In shadow since .* referrals decided/)
  await triage.getByRole('button', { name: /^Details/ }).click()
  const details = physician.getByRole('dialog', { name: 'Suggest a triage for each referral' })
  // agent_mockups 13 (lighter): status first, will / won't, raw counts under the current rules, a footnote. No toggle.
  await expect(details.locator('.agent-details-status')).toContainText('Always a suggestion in the pilot')
  await expect(details).toContainText('Your agent will')
  await expect(details).toContainText('Your agent won’t')
  await expect(details).toContainText(/it matched you on .*\d+ of \d+/)
  await expect(details.getByRole('button', { name: 'All time' })).toHaveCount(0)
  await expect(details).not.toContainText(/score|accuracy/)
  await expect(details).toContainText(/stays? in shadow until/)  // Adrenal nodule: one decided referral
  // "Possible fit" referrals declined or redirected are said not to count (no "a closer look" list).
  await expect(details).toContainText('“Possible fit” referrals you declined or redirected aren’t counted.')
  await expect(details).not.toContainText(/closer look/i)
  await physician.keyboard.press('Escape')
  // Overview: one sentence, the dot row (labelled), one summary line.
  await physician.goto('/me/agent')
  await expect(physician.locator('.agent-learning-sentence')).toHaveText(/^(Your agent is matching you on most referrals\.|Your agent is still learning\.|Not enough decisions yet\.)$/)
  await expect(physician.locator('.agent-learning-summary')).toBeVisible()
  expect(seed.history.length).toBeGreaterThanOrEqual(10)
})

test('turning drafting on: confirmation, agent draft in the staff queue, staff read-only, serious flag, pause', async ({ as }) => {
  const physician = await as('physician')
  const staff = await as('staff')
  const doctor = seedState().practice_a.physician_name
  await physician.goto(CAPABILITIES)
  const drafting = physician.getByRole('region', { name: DRAFTING })
  const modes = drafting.getByRole('group', { name: /: mode$/ })
  await expect(drafting).toContainText('Ready to turn on')
  await expect(modes.getByRole('button', { name: 'Shadow' })).toHaveAttribute('aria-pressed', 'true')
  await drafting.getByRole('button', { name: /^Details/ }).click()
  await expect(physician.getByRole('dialog', { name: DRAFTING })).toContainText('What it would have drafted')
  await expect(physician.getByRole('dialog', { name: DRAFTING })).toContainText('None were sent')
  await expect(physician.getByRole('dialog', { name: DRAFTING }).getByRole('button', { name: 'Turn on' })).toBeVisible()
  await physician.keyboard.press('Escape')
  await modes.getByRole('button', { name: 'On' }).click()
  const confirm = physician.getByRole('dialog', { name: `Turn on ${DRAFTING.toLowerCase()}?` })
  await expect(confirm).toContainText('Nothing is sent without staff.')
  await confirm.getByRole('button', { name: 'Turn on' }).click()
  await expect(modes.getByRole('button', { name: 'On' })).toHaveAttribute('aria-pressed', 'true')
  await expect(physician.locator('.agent-caps-status')).toContainText('Partly active · drafting requests on')

  // A new referral with a missing item: the agent drafts the request in the staff queue.
  seedStep('new-missing-referral')
  const rid = seedState().referrals.auto_draft!
  await openReferral(staff, rid)
  // ux-referral: requests are one-line rows at their true stage; the row opens the letter.
  await expect(staff.locator('.ref-request-row', { hasText: 'Prepared · not sent' })).toBeVisible()
  await staff.locator('.ref-request-row', { hasText: 'Prepared · not sent' }).getByRole('button').first().click()
  const request = staff.locator('.pilot-request')
  await expect(request).toContainText(`drafted by ${doctor}’s agent`)
  await expect(request).toContainText('Draft — needs your approval')
  // The draft doesn't change the status until staff send it, and the history says who drafted it.
  await expect(nextStep(staff).locator('.ref-stage')).toHaveText(/^Request to send/)
  await expect(staff.locator('.ref-history-row', { hasText: /Request prepared for .* · not sent/ })).toHaveCount(1)
  await expect(staff.locator('.ref-history-row', { hasText: /Request prepared for .* · not sent/ })).toContainText(`${doctor}’s agent`)
  // "Ready" while a required item is missing: only after confirming it by name.
  await nextStep(staff).getByRole('button', { name: `Ready for ${shortDoctor(doctor)}` }).click()
  const missing = staff.getByRole('group', { name: 'Required items not yet verified' })
  await expect(missing).toContainText('Still missing: Thyroid ultrasound.')
  await expect(staff.getByRole('button', { name: 'Mark ready' })).toBeDisabled()
  await missing.getByRole('checkbox').check()
  await expect(staff.getByRole('button', { name: 'Mark ready' })).toBeEnabled()
  await staff.getByRole('dialog', { name: `Ready for ${shortDoctor(doctor)}` }).getByRole('button', { name: 'Cancel' }).click()
  // Staff see what is on, read-only (no switch).
  await staff.goto(CAPABILITIES)
  await expect(staff.getByText(`Only ${shortDoctor(doctor)} can change these.`)).toBeVisible()
  const staffDrafting = staff.getByRole('region', { name: DRAFTING })
  await expect(staffDrafting.locator('.agent-switch-state')).toHaveText('On')
  await expect(staff.getByRole('group', { name: /: mode$/ })).toHaveCount(0)
  await staffDrafting.getByRole('button', { name: /^Details/ }).click()
  await expect(staff.getByRole('dialog', { name: DRAFTING })).toContainText(`Last changed by ${doctor}`)
  await staff.keyboard.press('Escape')

  // A serious "this was wrong" returns drafting to shadow and says so on Home.
  await openReferral(physician, rid)
  await physician.locator('.ref-request-row', { hasText: 'Prepared · not sent' }).getByRole('button').first().click()
  await physician.locator('.pilot-request').getByRole('button', { name: /Flag this draft as wrong/ }).click()
  await physician.getByLabel('What was wrong? (optional)').fill('Asked for the wrong study (E2E)')
  await physician.getByLabel(/Serious — return drafting to shadow now/).check()
  await physician.getByRole('button', { name: 'Flag it' }).click()
  await expect(physician.getByText('Flagged as serious — drafting went back to shadow.')).toBeVisible()
  await physician.goto('/me/home')
  await expect((await seeAll(physician)).getByText('Draft missing-information requests: paused').first()).toBeVisible()
  await physician.keyboard.press('Escape')
  await physician.goto(CAPABILITIES)
  await expect(modes.getByRole('button', { name: 'Shadow' })).toHaveAttribute('aria-pressed', 'true')
  await expect(drafting).toContainText('A serious “this was wrong” flag is unresolved')
  await expect(modes.getByRole('button', { name: 'On' })).toBeDisabled()

  // Resolve (with a note), turn it back on, then pause everything in one action.
  await drafting.getByRole('button', { name: /^Details/ }).click()
  const details = physician.getByRole('dialog', { name: DRAFTING })
  await details.getByRole('button', { name: 'Resolve…' }).click()
  await expect(details.getByRole('button', { name: 'Resolve flag' })).toBeDisabled()
  await details.getByLabel('What did you find?').fill('Rule asked for the wrong study; fixed (E2E)')
  await details.getByRole('button', { name: 'Resolve flag' }).click()
  await expect(details).toContainText('resolved: “Rule asked for the wrong study; fixed (E2E)”')
  await physician.keyboard.press('Escape')
  await modes.getByRole('button', { name: 'On' }).click()
  await physician.getByRole('dialog', { name: `Turn on ${DRAFTING.toLowerCase()}?` }).getByRole('button', { name: 'Turn on' }).click()
  await expect(modes.getByRole('button', { name: 'On' })).toHaveAttribute('aria-pressed', 'true')
  await physician.getByRole('button', { name: 'Pause everything' }).click()
  await expect(modes.getByRole('button', { name: 'Shadow' })).toHaveAttribute('aria-pressed', 'true')
  await expect(physician.locator('.agent-caps-status')).not.toContainText('Partly active')
})
