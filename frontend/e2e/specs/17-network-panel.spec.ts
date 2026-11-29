/* Run 5: the Network colleague directory (real records only) and the one persistent agent panel. */
import { expect, openReferral, test } from '../support/fixtures.ts'

test('physician adds a colleague by NPI, sees provenance and honest Lamina status, then removes them', async ({ as }) => {
  const physician = await as('physician')
  await physician.goto('/me/network')
  const main = physician.locator('main')
  await expect(main.getByRole('heading', { name: 'Colleagues', level: 1 })).toBeVisible()
  // Clinicians who referred patients appear with where the relationship comes from.
  await expect(main.locator('.network-provenance').filter({ hasText: /Sent \d+ referrals? to your practice/ }).first()).toBeVisible()
  await expect(main).not.toContainText(/Feed|Grow your Lamina network/)

  // Fictional NPPES directory (scripts/dev_pilot_server.py): the practice-B physician.
  await main.getByLabel('Add a colleague by NPI').fill('1234567802')
  await main.getByRole('button', { name: 'Add', exact: true }).click()
  const group = main.getByRole('region', { name: 'Nephrology' })
  const row = group.locator('.network-colleague').filter({ hasText: /Sampleton/i })
  await expect(row).toBeVisible()
  await expect(row).toContainText(/Added by .* from the NPPES registry/)
  // Practice B has no published page: no "Ask their agent", and the status says so.
  await expect(row.locator('.network-lamina-status')).toHaveText('No published Lamina page')
  await expect(row.getByRole('button', { name: /Ask .* agent/ })).toHaveCount(0)

  // Adding the same NPI twice is refused, not duplicated.
  await main.getByLabel('Add a colleague by NPI').fill('1234567802')
  await main.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(main.getByRole('alert')).toBeVisible()
  await expect(group.locator('.network-colleague').filter({ hasText: /Sampleton/i })).toHaveCount(1)

  await row.getByRole('button', { name: /Remove/ }).click()
  await expect(main.getByRole('region', { name: 'Nephrology' })).toHaveCount(0)
})

test('ask about a patient by default, switch to general in one click, and continue the one conversation', async ({ as, seed }) => {
  const staff = await as('staff')
  // Every main page has an ask box (staff read the physician's agent in the third person).
  for (const path of ['/me/home', '/me/patients', '/me/activity']) {
    await staff.goto(path)
    await expect(staff.locator('.quiet-ask')).toBeVisible()
  }
  await openReferral(staff, seed.referrals.verify)
  const box = staff.locator('.pilot-referral-page .quiet-ask')
  await expect(box).toContainText('About')
  const name = (await box.locator('.quiet-ask-scope strong').innerText()).trim()
  const toggle = box.getByRole('button', { name: 'Ask in general' })
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await toggle.click()
  await expect(box).toContainText('Asking in general')
  await box.getByRole('button', { name: `Ask about ${name}` }).click()
  await box.getByRole('button', { name: 'Why this recommendation?' }).click()
  // The conversation view: the question says where it was asked; the evidence is this patient's.
  await expect(staff).toHaveURL(/\/me\/ask$/)
  await expect(staff.locator('.quiet-turn-context').last()).toHaveText(new RegExp(`Looking at: ${name} · `))
  await expect(staff.locator('.quiet-turn-agent').last()).toBeVisible({ timeout: 20_000 })
  await expect(staff.getByRole('complementary', { name: 'Referral evidence' })).toContainText(name)
  // Nothing about the conversation or the patient is kept in the browser.
  const stored = await staff.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))))
  expect(stored).not.toContain(name)
})
