/* Staff teaching becomes a pending suggestion the physician sees; staff can't confirm it. */
import { expect, seeAll, shortDoctor, test } from '../support/fixtures.ts'

test('a staff suggestion is pending for the physician', async ({ as, seed }) => {
  const doctor = seed.practice_a.physician_name
  const staffLabel = seed.practice_a.staff_label
  const staff = await as('staff')
  // ux-agent polish (agent_mockups 14): on Your agent the ask bar takes rules; for staff it becomes a suggestion
  // for the physician. A pending learning is a row that opens as a pop-up.
  await staff.goto('/me/agent?tab=teach')
  await expect(staff).toHaveURL(/\/me\/agent/)
  const bar = staff.getByRole('form', { name: 'Ask Lamina' }).getByRole('textbox')
  await expect(bar).toHaveAttribute('placeholder', `Suggest a rule for ${shortDoctor(doctor)}, or ask about it…`)
  await bar.fill('For Hyperparathyroidism referrals I need a vitamin D level.')
  await bar.press('Enter')
  const panel = staff.getByRole('complementary', { name: 'Conversation with Lamina' })
  await expect(panel).toContainText(`I passed this to ${doctor} as a suggestion.`)
  await panel.getByRole('button', { name: 'Close conversation' }).click()
  const row = staff.locator('[id^="proposal-"]', { hasText: 'vitamin D' })
  await row.getByRole('button', { name: /^(Review|View)$/ }).click()
  const card = staff.getByRole('dialog')
  await expect(card).toContainText('Staff suggestion')
  await expect(card).toContainText(`Suggested by ${staffLabel}. It changes nothing unless a physician confirms it.`)
  await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0)
  await staff.keyboard.press('Escape')

  const physician = await as('physician')
  await physician.goto('/me/home')
  // Boards 44-45: the narrative counts everything waiting; the suggestion is a row on the full Needs-you page.
  await expect(physician.locator('main')).toContainText(/(One thing needs|\w+ things need) you today\./)
  await expect((await seeAll(physician)).getByText(`${staffLabel} suggested something for your agent`)).toBeVisible()
  await physician.goto('/me/agent')
  await physician.locator('[id^="proposal-"]', { hasText: 'vitamin D' }).getByRole('button', { name: /^(Review|View)$/ }).click()
  const physicianCard = physician.getByRole('dialog')
  await expect(physicianCard).toContainText('Staff suggestion')
  await expect(physicianCard.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible()
})
