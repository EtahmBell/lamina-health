/* Home, quieter (boards 44-45) on Lucy's demo practice. Synthetic only (docs/DEMO_V2.md).
 *
 * The busy day (11 things: 2 urgent -- Lucy's own rule and the referring office -- then decisions, fit
 * questions and a rule to confirm) is DEV ONLY: `/demo?home_day=busy` through the DEV launcher. A
 * production build never sends it and the hosted API ignores it. */
import { expect, test, type Browser, type Page } from '@playwright/test'

const rows = (page: Page) => page.locator('.home-needs .home-rows > li.home-row:not([aria-hidden="true"])')
const status = (page: Page) => page.locator('.home-needs [role="status"]')

async function enterDemo(browser: Browser, day: 'normal' | 'busy'): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  // /demo: the direct link (the same enter-demo function as "Try the demo"); ?home_day=busy is DEV only.
  await page.goto(day === 'busy' ? '/demo?home_day=busy' : '/demo')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 })
  return page
}

test('a normal day: three rows, no urgency named, nothing else waiting', async ({ browser }) => {
  const page = await enterDemo(browser, 'normal')
  await expect(page.locator('.home-label')).toHaveText(/needs you · 3/i)
  await expect(rows(page)).toHaveCount(3)
  await expect(page.locator('.home-urgent')).toHaveCount(0)
  await expect(page.locator('.home-narrative')).not.toContainText(/urgent/i)
  await expect(page.locator('.home-also')).toHaveCount(0)
  await expect(page.getByText('Lamina isn’t for emergencies. Urgent referrals still follow your office’s usual process.')).toBeVisible()
})

test('a busy day: urgent first with their source, Show next / Show fewer, filters, Later + Undo, opening keeps the row', async ({ browser }) => {
  const page = await enterDemo(browser, 'busy')
  await expect(page.locator('.home-label')).toHaveText(/needs you · 11/i)
  await expect(rows(page)).toHaveCount(3)

  // Urgent first, each saying why; the narrative names them.
  const urgent = page.locator('.home-urgent')
  await expect(urgent).toHaveCount(2)
  await expect(rows(page).nth(0).locator('.home-urgent')).toHaveCount(1)
  await expect(rows(page).nth(1).locator('.home-urgent')).toHaveCount(1)
  await expect(page.locator('.home-urgent[aria-label="Urgent: Your rule: recurrent hypoglycaemia"]')).toHaveCount(1)
  await expect(page.locator('.home-urgent[aria-label="Urgent: Marked urgent by Cha Family Medicine (Synthetic)"]')).toHaveCount(1)
  await expect(page.locator('.home-narrative')).toContainText('Two are urgent')
  await expect(page.locator('.home-also')).toHaveText('Also waiting: 5 decisions, 2 fit questions and 1 rule to confirm.')

  // Show next 5, then Show fewer.
  await page.getByRole('button', { name: 'Show next 5' }).click()
  await expect(rows(page)).toHaveCount(8)
  // Only what is still hidden is counted (which three depends on how long each has waited).
  await expect(page.locator('.home-also')).toHaveText(/^Also waiting: .+\.$/)
  await expect(page.locator('.home-also')).not.toContainText('5 decisions')
  await page.getByRole('button', { name: 'Show next 3' }).click()
  await expect(rows(page)).toHaveCount(11)
  await expect(page.locator('.home-also')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show fewer' }).click()
  await expect(rows(page)).toHaveCount(3)

  // A count filters the list in place.
  await page.locator('.home-also').getByRole('button', { name: '2 fit questions' }).click()
  await expect(page.locator('.home-filter')).toContainText('Showing fit questions')
  await expect(rows(page)).toHaveCount(2)
  await page.locator('.home-filter').getByRole('button', { name: 'Show all' }).click()
  await expect(rows(page)).toHaveCount(3)

  // Later: the row leaves, the counts update, Undo puts it back in place.
  const third = (await rows(page).nth(2).locator('.home-row-link').innerText()).trim()
  await rows(page).nth(2).getByRole('button', { name: `Later: ${third}` }).click()
  await expect(status(page)).toContainText(`${third} moved to Later.`)
  await expect(page.locator('.home-label')).toHaveText(/needs you · 10/i)
  await expect(rows(page).filter({ hasText: third })).toHaveCount(0)
  await expect(status(page).getByRole('button', { name: 'Undo' })).toBeFocused()
  await status(page).getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.home-label')).toHaveText(/needs you · 11/i)
  await expect(rows(page).nth(2)).toContainText(third)

  // Clicking the row (not a button) opens it; back on Home it is still there.
  const first = (await rows(page).nth(0).locator('.home-row-link').innerText()).trim()
  await rows(page).nth(0).locator('.home-row-reason').click()
  await expect(page).toHaveURL(/\/me\/referrals\//)
  await page.goBack()
  await expect(rows(page).nth(0)).toContainText(first)
  await expect(page.locator('.home-label')).toHaveText(/needs you · 11/i)
})
