/* Practice isolation: practice A users can't see or open practice B referrals, and back. */
import { expect, referralPath, test } from '../support/fixtures.ts'

test('two practices never see each other’s referrals', async ({ as, seed }) => {
  for (const actor of ['physician', 'staff'] as const) {
    const page = await as(actor)
    await page.goto('/me/patients')
    // Calm pass: Patients opens on "Your move"; the search looks across every tab (ten rows, then "Show more",
    // so search for the name itself rather than every E2E patient).
    await page.getByLabel('Find a patient').fill('Vega')
    await expect(page.locator('main')).toContainText('Vega Verify-E2E')
    await page.getByLabel('Find a patient').fill('Ito')
    await expect(page.locator('main')).not.toContainText('Ito Isolated-E2E')
    await expect(page.locator('main')).not.toContainText(seed.practice_b.name)
    await page.goto(referralPath(seed.practice_b_referrals.accepted))
    await expect(page.getByRole('alert')).toContainText('Referral not found')
    await expect(page.locator('main')).not.toContainText('Ito Isolated-E2E')
  }
  const other = await as('second_physician')
  await other.goto('/me/patients')
  await other.getByLabel('Find a patient').fill('Ito')
  await expect(other.locator('main')).toContainText('Ito Isolated-E2E')
  await other.getByLabel('Find a patient').fill('Vega')
  await expect(other.locator('main')).not.toContainText('Vega Verify-E2E')
  await other.goto(referralPath(seed.referrals.verify))
  await expect(other.getByRole('alert')).toContainText('Referral not found')
  await expect(other.locator('main')).not.toContainText('Vega Verify-E2E')
})
