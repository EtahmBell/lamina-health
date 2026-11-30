/* Staff do the paperwork: "Ready for Dr. X" and "Flag for Dr. X", with no clinical controls. */
import { expect, historyRow, nextStep, openReferral, test } from '../support/fixtures.ts'

test('staff mark ready and flag for the physician, without fit/priority/visit-type controls', async ({ as, seed }) => {
  const doctor = seed.practice_a.physician_name
  const staffLabel = seed.practice_a.staff_label
  const staff = await as('staff')
  await openReferral(staff, seed.referrals.ready)
  const card = nextStep(staff)
  await expect(card.getByRole('button', { name: /Correct fit, priority or visit type/ })).toHaveCount(0)
  await expect(card.locator('select')).toHaveCount(0)
  await expect(card.getByRole('button', { name: /^(Accept|Redirect|Decline)$/ })).toHaveCount(0)
  await expect(card).toContainText(`“Ready” says the paperwork is done. ${doctor} still decides.`)

  await card.getByRole('button', { name: `Ready for ${doctor}` }).click()
  await staff.getByRole('dialog', { name: `Ready for ${doctor}` }).getByLabel(`Note for ${doctor} (optional)`).fill('Paperwork complete (E2E).')
  await staff.getByRole('button', { name: 'Mark ready' }).click()
  await expect(card).toContainText(`Marked ready for ${doctor} by ${staffLabel}`)
  await expect(card).toContainText('Paperwork complete (E2E).')

  await openReferral(staff, seed.referrals.flag)
  await nextStep(staff).getByRole('button', { name: `Flag for ${doctor}` }).click()
  await staff.getByRole('dialog', { name: `Flag for ${doctor}` }).getByLabel(`What should ${doctor} look at?`).fill('Unusual history (E2E).')
  await staff.getByRole('button', { name: 'Flag', exact: true }).click()
  await expect(nextStep(staff)).toContainText(`Flagged for ${doctor} by ${staffLabel}`)

  // The physician sees who handed it over.
  const physician = await as('physician')
  await openReferral(physician, seed.referrals.ready)
  // ux-referral: the stage carries the shared status words; the question is the physician's decision.
  await expect(nextStep(physician).locator('.ref-stage')).toHaveText('Ready for your decision')
  await expect(nextStep(physician).getByRole('heading', { level: 2 })).toHaveText('See Rhee for diabetes management?')
  await expect(nextStep(physician)).toContainText(`Marked ready for ${doctor} by ${staffLabel}`)
  await expect(historyRow(physician, 'Marked ready for you')).toContainText(staffLabel)
})
