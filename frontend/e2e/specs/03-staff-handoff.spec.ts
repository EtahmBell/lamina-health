/* Staff do the paperwork: "Ready for Dr. X" and "Flag for Dr. X", with no clinical controls. */
import { expect, historyRow, nextStep, openReferral, shortDoctor, test } from '../support/fixtures.ts'

test('staff mark ready and flag for the physician, without fit/priority/visit-type controls', async ({ as, seed }) => {
  const full = seed.practice_a.physician_name
  // ux-agent: staff screens name the physician in full once, then "Dr. Testwell".
  const doctor = shortDoctor(full)
  const staffLabel = seed.practice_a.staff_label
  const staff = await as('staff')
  await openReferral(staff, seed.referrals.ready)
  const card = nextStep(staff)
  await expect(card.getByRole('button', { name: /Correct fit, priority or visit type/ })).toHaveCount(0)
  await expect(card.locator('select')).toHaveCount(0)
  await expect(card.getByRole('button', { name: /^(Accept|Redirect|Decline)$/ })).toHaveCount(0)
  // Board 46: every state of the decision column ends with one truthful Foot line; the pop-up says it again where the choice is made.
  await expect(card.locator('.ns-foot')).toContainText('“Ready” says the paperwork is done.')
  await card.getByRole('button', { name: `Ready for ${doctor}` }).click()
  await expect(staff.getByRole('dialog', { name: `Ready for ${doctor}` })).toContainText(`Says the paperwork is done. ${doctor} still decides fit, priority and visit type.`)
  await staff.getByRole('dialog', { name: `Ready for ${doctor}` }).getByLabel(`Note for ${doctor} (optional)`).fill('Paperwork complete (E2E).')
  await staff.getByRole('button', { name: 'Mark ready' }).click()
  // Board 46: the hand-off is the status pill under the header, in the event's words; the note sits behind "see note".
  const pill = staff.locator('.ref-pill')
  await expect(pill).toContainText('Marked ready by you')
  await pill.getByRole('button', { name: 'see note' }).click()
  await expect(pill.getByRole('tooltip')).toHaveText('“Paperwork complete (E2E).”')

  await openReferral(staff, seed.referrals.flag)
  await nextStep(staff).getByRole('button', { name: `Flag for ${doctor}` }).click()
  await staff.getByRole('dialog', { name: `Flag for ${doctor}` }).getByLabel(`What should ${doctor} look at?`).fill('Unusual history (E2E).')
  await staff.getByRole('button', { name: 'Flag', exact: true }).click()
  await expect(staff.locator('.ref-pill')).toContainText(`Flagged for ${doctor} by you`)

  // The physician sees who handed it over.
  const physician = await as('physician')
  await openReferral(physician, seed.referrals.ready)
  // ux-referral: the stage carries the shared status words; the question is the physician's decision.
  await expect(nextStep(physician).locator('.ref-stage')).toHaveText('Ready for your decision')
  await expect(nextStep(physician).getByRole('heading', { level: 2 })).toHaveText('See Rhee for diabetes management?')
  await expect(physician.locator('.ref-pill')).toContainText(`Marked ready by ${staffLabel}`)
  await expect(historyRow(physician, 'Marked ready for you')).toContainText(staffLabel)
})
