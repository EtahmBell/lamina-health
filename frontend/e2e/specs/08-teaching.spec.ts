/* Staff teaching becomes a pending suggestion the physician sees; staff can't confirm it. */
import { expect, seeAll, shortDoctor, test } from '../support/fixtures.ts'

test('a staff suggestion is pending for the physician', async ({ as, seed }) => {
  const doctor = seed.practice_a.physician_name
  const staffLabel = seed.practice_a.staff_label
  const staff = await as('staff')
  // ux-agent: Train/Suggest is Overview's teach box; a pending learning is a row that opens as a pop-up.
  await staff.goto('/me/agent?tab=teach')
  await expect(staff).toHaveURL(/\/me\/agent/)
  // Staff: the short name after the page title (ux-agent).
  await staff.getByLabel(`Suggest a change to ${shortDoctor(doctor)}`).fill('For Hyperparathyroidism referrals I need a vitamin D level.')
  await staff.getByRole('button', { name: 'Send', exact: true }).click()
  const row = staff.locator('[id^="proposal-"]', { hasText: 'vitamin D' })
  await row.getByRole('button').click()
  const card = staff.getByRole('dialog')
  await expect(card).toContainText('Staff suggestion')
  await expect(card).toContainText(`Suggested by ${staffLabel}. It changes nothing unless a physician confirms it.`)
  await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0)
  await staff.keyboard.press('Escape')

  const physician = await as('physician')
  await physician.goto('/me/home')
  // Calm pass: the narrative counts everything waiting; the suggestion is listed under "Your agent" in See all.
  await expect(physician.locator('main')).toContainText(/(One thing is|\w+ things are) waiting for you\./)
  await expect((await seeAll(physician)).getByText(`${staffLabel} suggested something for your agent`)).toBeVisible()
  await physician.goto('/me/agent')
  await physician.locator('[id^="proposal-"]', { hasText: 'vitamin D' }).getByRole('button').click()
  const physicianCard = physician.getByRole('dialog')
  await expect(physicianCard).toContainText('Staff suggestion')
  await expect(physicianCard.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible()
})
