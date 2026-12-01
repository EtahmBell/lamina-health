/* A referral marked ready while a request is still out: one consistent statement of where it
 * stands, with what's still open said once. */
import { expect, nextStep, openReferral, shortDoctor, test } from '../support/fixtures.ts'

test('"Still open" on a ready referral with an outstanding request', async ({ as, seed }) => {
  const doctor = seed.practice_a.physician_name
  const stillOpen = 'Still open: Thyroid ultrasound — requested from the referring office, not received yet'
  const physician = await as('physician')
  await openReferral(physician, seed.referrals.still_open)
  // UX rehaul: the pill carries the shared status words, and says what is still open.
  await expect(nextStep(physician).locator('.ref-stage')).toHaveText(/Ready for your decision · \d+ items? still open/)
  await expect(nextStep(physician).getByRole('heading', { level: 2 })).toHaveText('See Stone for thyroid nodule?')
  // ux-agent: what's still open is said once, under the header (not on the card).
  await expect(physician.locator('.ref-notes .pilot-still-open')).toHaveText(stillOpen)
  await expect(nextStep(physician)).not.toContainText('Waiting on the referring office')

  const staff = await as('staff')
  await openReferral(staff, seed.referrals.still_open)
  await expect(nextStep(staff).getByRole('heading', { level: 2 })).toHaveText(`Waiting for ${shortDoctor(doctor)}’s decision`)
  await expect(staff.locator('.ref-notes .pilot-still-open')).toHaveText(stillOpen)
})
