/* The referral page (ux-referral, design_references/referral_mockups): Next step stays in view while
 * the sections scroll; with the conversation open it slims and "Show details" opens it whole without
 * closing the chat; "Why Lamina suggests this" is a pop-up; staff get their task's buttons ("Ask
 * again" prepares, never sends); History lists each event once. */
import { askBar, conversationPanel, expect, nextStep, openReferral, seedStep, test } from '../support/fixtures.ts'
import { seedState } from '../support/env.ts'

test('Next step is sticky; with the chat open it slims, and "Show details" keeps the chat open', async ({ as, seed }) => {
  const physician = await as('physician')
  await physician.setViewportSize({ width: 1440, height: 900 })
  await openReferral(physician, seed.referrals.still_open)
  const aside = nextStep(physician)
  const before = await aside.boundingBox()
  expect(Math.round(before!.width)).toBe(320)
  // Scroll the page column to the bottom: Next step stays in view.
  await physician.locator('.calm-scroll').evaluate((node) => node.scrollTo({ top: node.scrollHeight }))
  await expect(physician.locator('#ref-history')).toBeInViewport()
  await expect(aside.getByRole('heading', { level: 2 })).toBeInViewport()
  const stuck = await aside.boundingBox()
  expect(stuck!.y).toBeGreaterThanOrEqual(0)
  expect(stuck!.y).toBeLessThan(200)

  // The conversation opens beside the page: Next step slims (stage, question, actions, Show details).
  await askBar(physician).getByRole('textbox').fill('What’s missing for this referral?')
  await askBar(physician).getByRole('textbox').press('Enter')
  await expect(conversationPanel(physician).locator('.calm-turn-agent').last()).toBeVisible({ timeout: 20_000 })
  await expect.poll(async () => Math.round((await aside.boundingBox())!.width)).toBe(228)
  await expect(aside.getByRole('button', { name: 'Accept', exact: true })).toBeVisible()
  await expect(aside.getByText('Why Lamina suggests this')).toHaveCount(0)
  await aside.getByRole('button', { name: 'Show details' }).click()
  const details = physician.getByRole('dialog', { name: 'Next step for Stone' })
  await expect(details).toContainText('Why Lamina suggests this')
  await expect(details).toContainText('Then:')
  await physician.keyboard.press('Escape')
  await expect(details).toHaveCount(0)
  // The chat was never closed.
  await expect(conversationPanel(physician)).toHaveClass(/open/)
})

test('"Why Lamina suggests this" opens a pop-up: the recommendation, why, what it relied on, technical details folded', async ({ as, seed }) => {
  const physician = await as('physician')
  await openReferral(physician, seed.referrals.still_open)
  await nextStep(physician).getByRole('button', { name: 'Why Lamina suggests this' }).click()
  const dialog = physician.getByRole('dialog', { name: 'How Lamina triaged this' })
  await expect(dialog.locator('.ref-dialog-lead')).toHaveText(/ · .* priority · /)
  const sentences = await dialog.locator('.ref-why li').count()
  expect(sentences).toBeGreaterThanOrEqual(2)
  expect(sentences).toBeLessThanOrEqual(4)
  await expect(dialog.locator('.ref-relied')).toContainText(/Thyroid nodule rule, version \d+/)
  await expect(dialog.getByText(/^Rules snapshot /)).toBeHidden()
  await dialog.getByText('Technical details').click()
  await expect(dialog.getByText(/^Rules snapshot /)).toBeVisible()
  // The long Triage overview / Why / Relied-on blocks are gone from the page body.
  await physician.keyboard.press('Escape')
  await expect(physician.locator('main')).not.toContainText('Triage overview')
  await expect(physician.locator('main')).not.toContainText('Relied on these confirmed statements')
})

test('staff: a partial reply gives Mark complete / Ask again / Open the reply; Ask again is prepared, not sent', async ({ as }) => {
  seedStep('referral-page-scenarios')
  const partial = seedState().referrals.partial!
  const staff = await as('staff')
  await openReferral(staff, partial)
  const aside = nextStep(staff)
  await expect(aside.getByRole('heading', { level: 2 })).toHaveText('Check the reply from Dr. Placeholder’s office')
  const buttons = aside.getByRole('group', { name: 'Next step actions' }).getByRole('button')
  await expect(buttons).toHaveText(['Mark complete', 'Ask again', 'Open the reply'])
  await expect(aside.locator('.calm-pill.primary')).toHaveCount(1)
  await expect(aside).toContainText('“Ask again” prepares a request for you to check. Nothing is sent until you send it.')
  await expect(aside.getByRole('button', { name: /^(Accept|Redirect|Decline)$/ })).toHaveCount(0)
  await aside.getByRole('button', { name: 'Ask again' }).click()
  await staff.getByRole('dialog', { name: 'Ask again' }).getByRole('button', { name: 'Prepare request' }).click()
  await expect(staff.getByRole('status').filter({ hasText: 'Request prepared · not sent' })).toBeVisible()
  await expect(staff.locator('.ref-request-row', { hasText: 'Prepared · not sent' })).toBeVisible()
  await expect(staff.locator('.ref-request-row').filter({ hasText: 'Prepared · not sent' })).not.toContainText(/^Sent$/)
  // The physician never sees staff task buttons; decisions stay theirs.
  const physician = await as('physician')
  await openReferral(physician, partial)
  await expect(nextStep(physician).getByRole('button', { name: 'Accept', exact: true })).toBeVisible()
  await expect(nextStep(physician).getByRole('button', { name: 'Ask again' })).toHaveCount(0)
})

test('History: plain sentences, three then "Show all", each event once', async ({ as }) => {
  seedStep('referral-page-scenarios')
  const physician = await as('physician')
  await openReferral(physician, seedState().referrals.packet!)
  const history = physician.locator('#ref-history')
  await expect(history.locator('.ref-history-row')).toHaveCount(3)
  await history.getByRole('button', { name: /^Show all/ }).click()
  const rows = await history.locator('.ref-history-row').allInnerTexts()
  expect(rows.length).toBeGreaterThanOrEqual(3)
  // The full audit log is reachable from "Show all".
  await expect(history.locator('details.source-record summary')).toBeVisible()
  expect(new Set(rows).size, 'no exact duplicates (same event, actor and time)').toBe(rows.length)
  // The packet's facts carry their pages; the summary is labelled as context, not a chart.
  const clinical = physician.locator('#ref-clinical')
  await expect(clinical).toContainText('Context for this referral, not a chart: check your EHR before acting.')
  await expect(clinical.getByRole('button', { name: /^Open page 2 of referral-fax-e2e\.txt$/ }).first()).toBeVisible()
  await expect(clinical).toContainText('Lisinopril 10 mg, daily')
})
