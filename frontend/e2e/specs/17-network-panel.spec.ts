/* Run 5: the Network colleague directory (real records only) and the one persistent agent panel. */
import { askBar, conversationPanel, expect, openReferral, test } from '../support/fixtures.ts'

test('physician adds a colleague by NPI, sees provenance and honest Lamina status, then removes them', async ({ as }) => {
  const physician = await as('physician')
  await physician.goto('/me/network')
  const main = physician.locator('main')
  await expect(main.getByRole('heading', { name: 'Colleagues', level: 1 })).toBeVisible()
  // Clinicians who referred patients appear with how many they sent; where it comes from opens under the row.
  const referrer = main.locator('.network-v2-row').filter({ has: physician.locator('.network-v2-count', { hasText: /^\d+ referrals?$/ }) }).first()
  await expect(referrer.locator('.network-v2-count')).toHaveText(/^\d+ referrals?$/)
  await referrer.locator('.network-v2-row-text').click()
  await expect(referrer.locator('.network-v2-detail')).toContainText(/Sent \d+ referrals? to your practice/)
  await expect(main).not.toContainText(/Feed|Grow your Lamina network/)

  // Fictional NPPES directory (scripts/dev_pilot_server.py): the practice-B physician.
  await main.getByLabel('Add a colleague by NPI').fill('1234567802')
  await main.getByRole('button', { name: 'Add', exact: true }).click()
  const group = main.getByRole('region', { name: 'Nephrology' })
  const row = group.locator('.network-v2-row').filter({ hasText: /Sampleton/i })
  await expect(row).toBeVisible()
  // Practice B has no published page: no "Ask their agent", and the status says so.
  await expect(row.locator('.network-v2-sub')).toContainText('No published Lamina page')
  await row.locator('.network-v2-row-text').click()
  await expect(row).toContainText(/Added by .* from the NPPES registry/)
  await expect(row.getByRole('button', { name: /Ask .* agent/ })).toHaveCount(0)

  // Adding the same NPI twice is refused, not duplicated.
  await main.getByLabel('Add a colleague by NPI').fill('1234567802')
  await main.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(main.getByRole('alert')).toBeVisible()
  await expect(group.locator('.network-v2-row').filter({ hasText: /Sampleton/i })).toHaveCount(1)

  await row.getByRole('button', { name: /Remove/ }).click()
  await expect(main.getByRole('region', { name: 'Nephrology' })).toHaveCount(0)
})

test('ask about a patient by default, switch to general in one click, and continue the one conversation', async ({ as, seed }) => {
  const staff = await as('staff')
  // Calm pass: one small ask bar at the bottom of every main page (staff read the physician's agent in the third person).
  for (const path of ['/me/home', '/me/patients', '/me/activity']) {
    await staff.goto(path)
    await expect(askBar(staff)).toBeVisible()
  }
  await openReferral(staff, seed.referrals.verify)
  // On a referral page the bar asks about this patient by default; one click asks in general instead.
  const scope = askBar(staff).getByRole('button', { name: /^About .*Ask in general instead$/ })
  await expect(scope).toBeVisible()
  const name = ((await scope.getAttribute('aria-label')) ?? '').replace(/^About /, '').replace(/\. Ask in general instead$/, '')
  expect(name).toBe('Vega Verify-E2E')
  await scope.click()
  await expect(scope).toHaveCount(0)
  // Leave and come back: the patient is the default again; ask about them from the bar.
  await openReferral(staff, seed.referrals.verify)
  await askBar(staff).getByRole('textbox').fill('Why this recommendation?')
  await askBar(staff).getByRole('textbox').press('Enter')
  // The panel opens beside the page (no navigation) and the bar hides while it is open.
  const panel = conversationPanel(staff)
  await expect(staff).toHaveURL(new RegExp(`/me/referrals/${seed.referrals.verify}`))
  await expect(panel).toContainText(`About ${name}`)
  await expect(panel.locator('.calm-turn-agent').last()).toBeVisible({ timeout: 20_000 })
  await expect(askBar(staff)).toHaveCount(0)
  // The deep link shows the same thread, with where each question was asked and this patient's evidence.
  await staff.goto('/me/ask')
  await expect(staff.locator('.calm-turn-context').last()).toHaveText(new RegExp(`Looking at: ${name} · `))
  // Closing the panel brings the bar back.
  await openReferral(staff, seed.referrals.verify)
  await askBar(staff).getByRole('textbox').fill('What’s missing for this referral?')
  await askBar(staff).getByRole('textbox').press('Enter')
  await expect(panel.locator('.calm-turn-agent').last()).toBeVisible({ timeout: 20_000 })
  await panel.getByRole('button', { name: 'Close conversation' }).click()
  await expect(askBar(staff)).toBeVisible()
  // Nothing about the conversation or the patient is kept in the browser.
  const stored = await staff.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]))))
  expect(stored).not.toContain(name)
})
