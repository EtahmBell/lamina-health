/* A physician's earlier correction that a newer rule disagrees with: banner for everyone,
 * choices for the physician only, each choice recorded. */
import { expect, inspect, nextStep, openReferral, shortDoctor, test } from '../support/fixtures.ts'

type Resolution = { field: string; choice: string; rule_version: number; actor_role: string }

test('staff see the conflict read-only; the physician keeps the correction', async ({ as, seed }) => {
  const doctor = seed.practice_a.physician_name
  const staff = await as('staff')
  await openReferral(staff, seed.referrals.conflict_keep)
  // v3: one line on the card; the choice opens as a pop-up ("Correct it"). Staff can look, never choose.
  const staffBanner = staff.locator('.ns-conflict')
  await expect(staffBanner).toContainText('An earlier correction and a newer rule disagree on visit type.')
  await staffBanner.getByRole('button', { name: 'See both' }).click()
  const staffDialog = staff.getByRole('dialog', { name: 'Correct the visit type for Cole' })
  await expect(staffDialog).toContainText(`Only ${shortDoctor(doctor)} can correct this.`)
  await expect(staffDialog.getByRole('button', { name: /^Keep |Follow the rule/ })).toHaveCount(0)
  await staff.keyboard.press('Escape')
  await expect(staffDialog).toHaveCount(0)

  const physician = await as('physician')
  await openReferral(physician, seed.referrals.conflict_keep)
  const banner = physician.locator('.ns-conflict')
  await expect(banner).toContainText('Your earlier correction and your newer rule disagree on visit type.')
  await banner.getByRole('button', { name: 'Correct it', exact: true }).click()
  const dialog = physician.getByRole('dialog', { name: 'Correct the visit type for Cole' })
  await expect(dialog).toContainText('Your correction')
  await expect(dialog).toContainText('Your newer rule')
  await expect(dialog).toContainText('This only changes Cole’s referral.')
  await dialog.getByRole('button', { name: 'Keep in-person' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(physician.locator('.ns-conflict')).toHaveCount(0)
  await expect(nextStep(physician)).toContainText('Corrected to in-person.')
  await physician.reload()
  await expect(nextStep(physician)).toBeVisible()
  await expect(physician.locator('.ns-conflict')).toHaveCount(0)
  expect(inspect<Resolution[]>('resolutions', seed.referrals.conflict_keep)).toEqual([
    { field: 'suggested_modality', choice: 'keep_correction', rule_version: 2, actor_role: 'physician' }])
})

test('the physician applies the updated rule instead', async ({ as, seed }) => {
  const doctor = seed.practice_a.physician_name
  const physician = await as('physician')
  await openReferral(physician, seed.referrals.conflict_apply)
  await physician.locator('.ns-conflict').getByRole('button', { name: 'Correct it', exact: true }).click()
  await physician.getByRole('dialog', { name: 'Correct the visit type for Cruz' }).getByRole('button', { name: 'Follow the rule' }).click()
  await expect(physician.locator('.ns-conflict')).toHaveCount(0)
  // This referral has no packet: the card says so instead of a suggestion it can't support.
  await expect(nextStep(physician)).toContainText('No referral packet yet.')
  await expect(physician.locator('.ref-history-row').first()).toContainText(`You applied the newer rule · ${doctor}`)
  expect(inspect<Resolution[]>('resolutions', seed.referrals.conflict_apply)).toEqual([
    { field: 'suggested_modality', choice: 'apply_rule', rule_version: 2, actor_role: 'physician' }])
})
