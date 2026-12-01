/* Missing information: staff request → the referring office replies (unauthenticated) →
 * staff open the Home "Verify" item, which lands on Verify as the primary action. */
import { expect, nextStep, openReferral, seeAll, test } from '../support/fixtures.ts'

test('request → sender reply → staff Verify from Home', async ({ as, seed }) => {
  const staff = await as('staff')
  const office = await as('office')
  await openReferral(staff, seed.referrals.verify)
  // This referral came with no document and no information: the card says "No referral packet yet." and the
  // staff task is "Ask for the packet" (a pop-up; prepared, not sent).
  await expect(nextStep(staff)).toContainText('No referral packet yet.')
  await nextStep(staff).getByRole('button', { name: 'Ask for the packet' }).click()
  await staff.getByRole('dialog', { name: 'Ask for the packet' }).getByRole('button', { name: 'Prepare request' }).click()
  await expect(staff.locator('.ref-request-row', { hasText: 'Prepared · not sent' })).toBeVisible()
  await staff.getByRole('button', { name: /Approve — I’ll fax\/send it/ }).click()
  const link = (await staff.locator('code.pilot-link').innerText()).trim()
  await expect(staff.locator('.pilot-request')).toContainText(`drafted by ${seed.practice_a.staff_label}`)
  await expect(staff.locator('.pilot-request')).toContainText(`by ${seed.practice_a.staff_label}`)
  await expect(staff.locator('.pilot-request pre')).toContainText('[Secure link included when sent (not stored)]')

  // The referring office answers through the secure link (no account).
  const token = link.split('/r/')[1]
  await office.goto(`/r/${token}`)
  const row = office.locator('.pilot-form-row', { hasText: 'Recent TSH' })
  await row.getByPlaceholder('Value or summary').fill('TSH 2.2 mIU/L (E2E)')
  await row.getByLabel('Date of result').fill(new Date(Date.now() - 20 * 86400_000).toISOString().slice(0, 10))
  await office.getByRole('button', { name: 'Send response' }).click()
  await expect(office.getByRole('status')).toHaveText('Thank you — the practice has your response.')

  // UX rehaul: a reply to verify is a communication, so it is in the Activity inbox (once), and it
  // lands on the referral with Verify as THE next step and primary action.
  // Calm pass: everything waiting on staff is on Home (the rehaul's Activity inbox moved there); See all lists it.
  await staff.goto('/me/home')
  await (await seeAll(staff)).getByRole('button', { name: 'Verify: Vega Verify-E2E', exact: true }).click()
  // ux-agent: it opens as a pop-up over Home with the same Next step card (staff tasks too).
  await expect(staff).toHaveURL(/\/me\/home/)
  const popup = staff.getByRole('dialog', { name: 'Vega Verify-E2E, next step' })
  await expect(popup.locator('.ref-question')).toHaveText('Check the reply from Dr. Placeholder’s office')
  const verify = popup.getByRole('button', { name: 'Verify Recent TSH' })
  // ux-agent: a partial reply opens with "Open the reply"; Verify stays on the card as a secondary button.
  await expect(popup.locator('.ns-main')).toHaveText('Open the reply')
  await expect(verify).toBeVisible()
  await verify.click()
  await expect(popup.getByRole('button', { name: 'Verify Recent TSH' })).toHaveCount(0)
  await popup.getByRole('link', { name: 'Open Vega’s full referral →' }).click()
  await expect(staff).toHaveURL(new RegExp(`/me/referrals/${seed.referrals.verify}`))
  // ux-referral: the Checklist row says Received, with who sent and who verified it.
  const requirement = staff.locator('.ref-check', { hasText: 'Recent TSH' })
  await expect(requirement.locator('.ref-check-word')).toHaveText('Received')
  await expect(requirement).toContainText(`sent by Placeholder Family Medicine (E2E), verified by ${seed.practice_a.staff_label}`)
})
