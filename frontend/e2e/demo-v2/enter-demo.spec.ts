/* Demo v2: "Try the demo" on the landing page opens the pilot UI as Dr. Lucy Saruhashi (Fictional) in a demo practice of the
 * visitor's own. Synthetic only (docs/DEMO_V2.md). */
import { expect, test, type Browser, type Page } from '@playwright/test'

const nextStep = (page: Page) => page.locator('aside.ref-next')
const firstNeed = (page: Page) => page.locator('.home-needs .home-row').first()

async function enterDemo(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Try the demo' }).click()
  // A ready practice opens at once; with the pool empty one is built on the spot (under a minute).
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(page.getByRole('region', { name: 'Demo' })).toContainText('Demo · synthetic data · resets after 24 hours')
  return page
}

test('enter the demo: Tonjit leads Home, Lucy accepts, Activity shows it; the next visitor gets an untouched copy', async ({ browser }) => {
  const lucy = await enterDemo(browser)
  await expect(firstNeed(lucy)).toContainText('Tonjit Askarov', { timeout: 30_000 })
  await firstNeed(lucy).getByRole('link', { name: 'Tonjit Askarov' }).click()
  await expect(lucy).toHaveURL(/\/me\/referrals\//)
  await expect(lucy.getByRole('heading', { level: 1 })).toContainText('Tonjit Askarov')
  await nextStep(lucy).getByRole('button', { name: 'Accept', exact: true }).click()
  await lucy.getByRole('button', { name: 'Confirm accept' }).click()
  // Accept's optional next step (referral follow-ups): schedule now, or skip it.
  await lucy.getByRole('dialog', { name: /Schedule Tonjit now\?/ }).getByRole('button', { name: 'Skip for now' }).click()
  await expect(nextStep(lucy)).toContainText('Accepted by')
  await lucy.getByRole('navigation', { name: 'Primary' }).first().getByRole('link', { name: 'Activity' }).click()
  await expect(lucy).toHaveURL(/\/me\/activity$/)
  await expect(lucy.locator('main')).toContainText('Tonjit Askarov')
  await expect(lucy.locator('main')).toContainText(/accepted/i)

  // A second visitor: their own practice, where Tonjit is still waiting for a decision.
  const visitor = await enterDemo(browser)
  await expect(firstNeed(visitor)).toContainText('Tonjit Askarov', { timeout: 30_000 })
  await firstNeed(visitor).getByRole('link', { name: 'Tonjit Askarov' }).click()
  await expect(nextStep(visitor).getByRole('button', { name: 'Accept', exact: true })).toBeVisible()
  await expect(nextStep(visitor)).not.toContainText('Accepted by')
  expect(new URL(visitor.url()).pathname).not.toBe(new URL(lucy.url()).pathname)  // a different referral id
})

test('View as Front desk shows the same practice through the staff member’s eyes; Leave demo returns to the landing page', async ({ browser }) => {
  const page = await enterDemo(browser)
  await page.locator('.calm-avatar-button').click()
  await page.getByRole('menuitem', { name: 'View as Front desk' }).click()
  await expect(page.getByRole('region', { name: 'Demo' })).toContainText('viewing as Front desk')
  // Boards 44-45: three rows by longest wait; Dana (a newer referral to check) is behind "Show next".
  await page.getByRole('button', { name: /^Show next \d+/ }).click({ timeout: 30_000 })
  await expect(page.locator('main')).toContainText('Dana Whitfield')
  await page.locator('.calm-avatar-button').click()
  await expect(page.getByRole('menuitem', { name: /^View as Dr\./ })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Leave demo' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('button', { name: 'Try the demo' }).first()).toBeVisible()
})

test('Sign in stays invite-only on the demo site and offers the demo; an ended demo says so', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/claim\/sign-in/)
  await page.getByLabel('Email').fill('someone@example.com')
  await page.getByLabel('Password').fill('not-a-real-password')
  await page.getByRole('main').getByRole('button', { name: /^Sign in/ }).click()
  await expect(page.getByText('Physician sign-in is invite-only during the pilot.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Explore the demo' })).toBeVisible()
  // Without a demo, a workspace link says the demo ended and offers a fresh one.
  await page.goto('/me/home')
  await expect(page.getByText('That demo has ended. Demos reset after 24 hours.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try the demo' })).toBeVisible()
})
