/* No page scrolls sideways: the document's scroll width equals the viewport width on Home, the referral page and
 * Patients, at 1440, 1366, 1100 and 390, with the conversation panel closed and open. (The closed panel used to
 * widen the page by ~40px: an sr-only label inside it escaped the panel's clipping.) Synthetic only (the demo practice). */
import { expect, test, type Page } from '@playwright/test'

const WIDTHS = [{ width: 1440, height: 900 }, { width: 1366, height: 680 }, { width: 1100, height: 800 }, { width: 390, height: 844 }]

async function widths(page: Page) {
  return page.evaluate(() => ({ viewport: window.innerWidth, client: document.documentElement.clientWidth,
    doc: document.documentElement.scrollWidth, body: document.body.scrollWidth }))
}

async function expectNoSideways(page: Page, where: string) {
  await page.waitForTimeout(500) // the panel's width transition has settled
  const measured = await widths(page)
  expect(measured.client, `${where}: no vertical scrollbar eating the width`).toBe(measured.viewport)
  expect(measured.doc, `${where}: document scroll width`).toBe(measured.viewport)
  expect(measured.body, `${where}: body scroll width`).toBe(measured.viewport)
}

async function withPanel(page: Page, where: string) {
  await expectNoSideways(page, `${where}, panel closed`)
  const panel = page.locator('aside.calm-panel')
  await expect(panel).not.toHaveClass(/\bopen\b/)
  await page.locator('form.calm-askbar').getByRole('textbox').fill('What needs me today?')
  await page.locator('form.calm-askbar').getByRole('textbox').press('Enter')
  await expect(panel).toHaveClass(/\bopen\b/, { timeout: 20_000 })
  await expect(panel.locator('.calm-turn-agent').last()).toBeVisible({ timeout: 30_000 })
  await expectNoSideways(page, `${where}, panel open`)
  await panel.getByRole('button', { name: 'Close conversation' }).click()
  await expect(panel).not.toHaveClass(/\bopen\b/)
  await expectNoSideways(page, `${where}, panel closed again`)
}

for (const viewport of WIDTHS) {
  test(`no sideways scroll at ${viewport.width}: Home, the referral page and Patients, panel closed and open`, async ({ page }) => {
    test.setTimeout(5 * 60_000)
    await page.setViewportSize(viewport)
    await page.goto('/demo')
    await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
    await expect(page.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
    await withPanel(page, `Home at ${viewport.width}`)
    await page.goto('/me/patients')
    await expect(page.locator('.patients-row').first()).toBeVisible({ timeout: 30_000 })
    await withPanel(page, `Patients at ${viewport.width}`)
    await page.locator('.patients-row', { hasText: 'Tonjit' }).first().click()
    await expect(page).toHaveURL(/\/me\/referrals\//, { timeout: 30_000 })
    await expect(page.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
    await withPanel(page, `Referral at ${viewport.width}`)
  })
}
