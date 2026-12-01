/* Staff read Your Agent (and the dock) about the physician, in the third person. */
import { askBar, expect, shortDoctor, test } from '../support/fixtures.ts'

test('staff see Your Agent in the third person', async ({ as, seed }) => {
  const doctor = seed.practice_a.physician_name
  const staff = await as('staff')
  await staff.goto('/me/agent')
  const main = staff.locator('main')
  // ux-agent: the full name once (the title), then "Dr. Testwell"; the mode line and summaries name the physician.
  const short = shortDoctor(doctor)
  await expect(main.getByRole('heading', { level: 1 })).toHaveText(`${doctor}’s agent`)
  await expect(main).toContainText(`it recommends; ${short} decides, you check.`)
  await expect(main).toContainText(`Referrals ${short} takes`)
  await expect(main).toContainText(`+ Suggest a rule to ${short}`)
  for (const phrase of ['Your physician agent', 'Your judgment', 'Teach your agent', 'You decide these', 'Always comes to you', 'always comes to you', 'your agent recommends', 'you decide']) {
    await expect(main).not.toContainText(phrase)
  }
  await staff.goto('/me/rules?type=Thyroid%20nodule')
  await expect(staff.locator('main')).toContainText(`Always goes to ${shortDoctor(doctor)}`)
  await expect(staff.locator('main')).not.toContainText('Always comes to you')
  await staff.goto('/me/home')
  // Calm pass: the one ask bar speaks of the physician's agent in the third person.
  await expect(askBar(staff).getByPlaceholder('Ask Lamina…')).toBeVisible()  // ux-agent: one assistant name
})
