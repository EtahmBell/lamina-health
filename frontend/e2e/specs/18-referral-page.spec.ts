/* The referral page (board 46, design_references/lamina_referral_quiet_mockup): a light decision column
 * on the right (240 px, sticky, a 1px line on its left, no card); with the conversation open the card leaves the
 * page and becomes a "Next step" tray above the chat input (one line, or the same card), which remembers
 * its state while the chat stays open; "Why" is a pop-up; staff get their task's buttons ("Ask again"
 * prepares, never sends); History lists each event once. */
import { askBar, conversationPanel, expect, nextStep, openReferral, seedStep, test } from '../support/fixtures.ts'
import { seedState } from '../support/env.ts'

test('Next step is a 240 px decision column on the right, sticky; with the chat open it becomes a tray above the input', async ({ as, seed }) => {
  const physician = await as('physician')
  await physician.setViewportSize({ width: 1440, height: 900 })
  await openReferral(physician, seed.referrals.still_open)
  const aside = nextStep(physician)
  const before = await aside.boundingBox()
  expect(Math.round(before!.width)).toBe(240)
  const sections = await physician.locator('.ref-sections').boundingBox()
  expect(Math.round(before!.x - (sections!.x + sections!.width)), 'the column is 40 px right of the body').toBe(40)
  // The column, in order: Label, one question, what Lamina suggests with Why, the buttons in one row, a footnote.
  await expect(aside.locator('.ns-line').getByRole('button', { name: /^Why/ })).toBeVisible()
  await expect(aside.locator('.ns-main')).toHaveText('Accept')
  await expect(aside.locator('.ns-row .qs-button')).toHaveText(['Accept', 'Redirect', 'Decline'])
  await expect(aside).not.toContainText('Then:')
  await expect(aside.locator('.qs-button.primary')).toHaveCount(1)
  await expect(aside.locator('.ns-foot')).toBeVisible()
  // Scroll the page column to the bottom: the card stays in view.
  await physician.locator('.calm-scroll').evaluate((node) => node.scrollTo({ top: node.scrollHeight }))
  await expect(physician.locator('#ref-history')).toBeInViewport()
  await expect(aside.getByRole('heading', { level: 2 })).toBeInViewport()
  const stuck = await aside.boundingBox()
  expect(stuck!.y).toBeGreaterThanOrEqual(0)
  expect(stuck!.y).toBeLessThan(200)

  // The conversation opens beside the page: the card leaves the page and waits in the panel's tray.
  await askBar(physician).getByRole('textbox').fill('What’s missing for this referral?')
  await askBar(physician).getByRole('textbox').press('Enter')
  const panel = conversationPanel(physician)
  await expect(panel.locator('.calm-turn-agent').last()).toBeVisible({ timeout: 20_000 })
  await expect(nextStep(physician)).toHaveCount(0)
  const tray = panel.getByRole('region', { name: 'Next step' })
  const toggle = tray.getByRole('button', { name: /^Next step · See Stone for/ })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(tray.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0)
  // Expanded, it is the same card, directly above the input.
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(tray.getByRole('button', { name: 'Accept', exact: true })).toBeVisible()
  const trayBox = await tray.boundingBox()
  const inputBox = await panel.getByRole('textbox').last().boundingBox()
  expect(trayBox!.y + trayBox!.height).toBeLessThanOrEqual(inputBox!.y + 1)
  // It remembers its state while the panel stays open: Why opens a pop-up; the tray is still expanded after.
  await tray.getByRole('button', { name: /^Why/ }).click()
  await expect(physician.getByRole('dialog', { name: 'How Lamina triaged this' })).toBeVisible()
  await physician.keyboard.press('Escape')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(panel).toHaveClass(/open/)
  // Closing the chat brings the card back to the page.
  await panel.getByRole('button', { name: 'Close conversation' }).click()
  await expect(nextStep(physician)).toBeVisible()
})

test('"Why" opens a pop-up: the recommendation, why, what it relied on, technical details folded', async ({ as, seed }) => {
  const physician = await as('physician')
  await openReferral(physician, seed.referrals.still_open)
  await nextStep(physician).getByRole('button', { name: /^Why/ }).click()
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

test('staff: a partial reply opens with "Open the reply"; Mark complete / Ask again beside it; Ask again is prepared, not sent', async ({ as }) => {
  seedStep('referral-page-scenarios')
  const partial = seedState().referrals.partial!
  const staff = await as('staff')
  await openReferral(staff, partial)
  const aside = nextStep(staff)
  await expect(aside.getByRole('heading', { level: 2 })).toHaveText('Check the reply from Dr. Placeholder’s office')
  const buttons = aside.getByRole('group', { name: 'Next step actions' }).getByRole('button')
  // Open the reply first; Mark complete / Ask again beside each other (then Verify for anything that came in).
  expect((await buttons.allInnerTexts()).slice(0, 3)).toEqual(['Open the reply', 'Mark complete', 'Ask again'])
  await expect(aside.locator('.qs-button.primary')).toHaveText('Open the reply')
  await expect(aside.getByRole('button', { name: /^(Accept|Redirect|Decline)$/ })).toHaveCount(0)
  await aside.getByRole('button', { name: 'Ask again' }).click()
  const dialog = staff.getByRole('dialog', { name: 'Ask again' })
  await expect(dialog).toContainText('Nothing is sent until you check it and send it.')
  await dialog.getByRole('button', { name: 'Prepare request' }).click()
  await expect(staff.getByRole('status').filter({ hasText: 'Request prepared · not sent' })).toBeVisible()
  await expect(staff.locator('.ref-request-row', { hasText: 'Prepared · not sent' })).toBeVisible()
  await expect(staff.locator('.ref-request-row').filter({ hasText: 'Prepared · not sent' })).not.toContainText(/^Sent$/)
  // The physician never sees staff task buttons; decisions stay theirs.
  const physician = await as('physician')
  await openReferral(physician, partial)
  await expect(nextStep(physician).getByRole('button', { name: 'Accept', exact: true })).toBeVisible()
  await expect(nextStep(physician).getByRole('button', { name: 'Ask again' })).toHaveCount(0)
})

test('phones: the decision sits under the header, above the sections, its buttons in one full-width row; once it scrolls away a "Next step" chip by the ask bar opens it as a sheet', async ({ as, seed }) => {
  const physician = await as('physician')
  await physician.setViewportSize({ width: 390, height: 844 })
  await openReferral(physician, seed.referrals.still_open)
  const card = nextStep(physician)
  const reason = physician.locator('#ref-reason')
  expect((await card.boundingBox())!.y).toBeLessThan((await reason.boundingBox())!.y)
  const buttons = await card.locator('.ns-row .qs-button').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()).map((box) => ({ y: Math.round(box.y), w: box.width })))
  expect(new Set(buttons.map((box) => box.y)).size, 'one row').toBe(1)
  const row = await card.locator('.ns-row').boundingBox()
  expect(Math.round(buttons.reduce((sum, box) => sum + box.w, 0) + 6 * (buttons.length - 1))).toBeGreaterThanOrEqual(Math.round(row!.width) - 2)
  const chip = askBar(physician).locator('xpath=..').getByRole('button', { name: 'Next step' })
  await expect(chip).toHaveCount(0)
  await physician.locator('.calm-scroll').evaluate((node) => node.scrollTo({ top: node.scrollHeight }))
  await expect(chip).toBeVisible()
  await expect(physician.locator('.ref-pinned')).toHaveCount(0)
  await chip.click()
  const sheet = physician.getByRole('dialog', { name: /^Next step for / })
  await expect(sheet.getByRole('button', { name: 'Accept', exact: true })).toBeVisible()
  await physician.keyboard.press('Escape')
  await physician.setViewportSize({ width: 1440, height: 900 })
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
  // v3: the packet's facts open their page in the packet pop-up; the summary is labelled as context, not a
  // chart, behind the "?" beside the heading.
  const clinical = physician.locator('#ref-clinical')
  await expect(clinical.getByRole('button', { name: /Context for this referral, not a chart: check your EHR before acting\./ })).toBeVisible()
  await expect(clinical.getByRole('button', { name: /Show page 2 of referral-fax-e2e\.txt$/ }).first()).toBeVisible()
  await expect(clinical).toContainText('Lisinopril 10 mg, daily')
})
