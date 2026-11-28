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

test('the agent panel is on every main page, scoped to the referral by default, and remembers closed', async ({ as, seed }) => {
  const staff = await as('staff')
  // Staff see the physician's agent in the third person (the name, or "the physician" once a
  // second physician has joined the practice in an earlier spec).
  const panel = staff.getByRole('complementary', { name: /’s agent$/ })
  for (const [path, label] of [['/me/home', 'Home'], ['/me/patients', 'Patients'], ['/me/network', 'Network']] as const) {
    await staff.goto(path)
    await expect(panel.locator('.agent-dock-looking')).toHaveText(`Looking at: ${label}`)
  }

  await openReferral(staff, seed.referrals.verify)
  const looking = panel.locator('.agent-dock-looking')
  await expect(looking).not.toHaveText('Looking at: Patients')
  const scoped = (await looking.innerText()).replace('Looking at: ', '')
  const toggle = panel.getByRole('button', { name: 'Ask in general' })
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await toggle.click()
  await expect(looking).toHaveText('Looking at: Patients')
  await panel.getByRole('button', { name: /^Ask about / }).click()
  await expect(looking).toHaveText(`Looking at: ${scoped}`)

  // Collapsing is remembered across pages and reloads (only the open/closed state is stored).
  await panel.getByRole('button', { name: /Collapse|Close|Hide/ }).first().click()
  await staff.goto('/me/home')
  await expect(staff.locator('.agent-dock.collapsed')).toBeVisible()
  const stored = await staff.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)])))
  expect(stored['lamina.pilot.agentPanel']).toBe('closed')
  expect(JSON.stringify(stored)).not.toContain(scoped)
})
