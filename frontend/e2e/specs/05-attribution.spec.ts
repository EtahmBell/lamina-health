/* Attribution names the actor everywhere, and a recommendation change credits its cause (the
 * physician's rule update), not whoever re-ran the check. */
import { expect, expectNamedAttribution, historyRow, nextStep, openReferral, test } from '../support/fixtures.ts'

test('"Changed since you last looked" names the cause and the trigger', async ({ as, seed }) => {
  const doctor = seed.practice_a.physician_name
  const staffLabel = seed.practice_a.staff_label
  const staff = await as('staff')
  await openReferral(staff, seed.referrals.change)
  // ux-agent: staff intake fixes sit in the Why pop-up, in a collapsed "Fix intake details" disclosure.
  await nextStep(staff).getByRole('button', { name: /^Why/ }).click()
  const why = staff.getByRole('dialog', { name: 'How Lamina triaged this' })
  await why.getByText('Fix intake details', { exact: true }).click()
  await why.getByRole('button', { name: 'Re-run triage' }).click()
  await expect(why).toHaveCount(0)
  const cause = `because ${doctor} updated the Adrenal nodule rule (v2) · re-checked by ${staffLabel}`
  // ux-referral: History credits the cause (the rule update) and names who re-ran the check.
  await expect(historyRow(staff, 'Lamina’s suggestion changed').first()).toContainText(`because ${doctor} updated the Adrenal nodule rule (v2), re-checked by ${staffLabel} · Lamina`)

  const physician = await as('physician')
  await openReferral(physician, seed.referrals.change)
  await expect(physician.locator('.pilot-change-note')).toHaveText(`Changed since you last looked: Visit type: eConsult → in-person, ${cause}`)
  // The note stays for this visit even after the page reloads its data.
  await physician.waitForTimeout(1500)
  await expect(physician.locator('.pilot-change-note')).toBeVisible()
  await expectNamedAttribution(physician)
})

test('history and requests name the physician, staff and referring office', async ({ as, seed }) => {
  const staffLabel = seed.practice_a.staff_label
  for (const actor of ['physician', 'staff'] as const) {
    const page = await as(actor)
    await openReferral(page, seed.referrals.still_open)
    // ux-referral: the full audit log is reachable from History → "Show all".
    await page.locator('#ref-history').getByRole('button', { name: /^Show all/ }).click()
    await page.locator('details.source-record summary').click()
    const log = page.locator('.record-rows')
    await expect(log).toContainText(`Referring office replied · by Placeholder Family Medicine (E2E)`)
    await expect(log).toContainText(`Referral item verified · by ${staffLabel}`)
    await expect(log).toContainText(`Marked ready for the physician · by ${staffLabel}`)
    await page.locator('.ref-request-row', { hasText: 'Request for' }).first().getByRole('button').first().click()
    await expect(page.locator('.pilot-request')).toContainText(`drafted by ${staffLabel}`)
    await expectNamedAttribution(page)
  }
})
