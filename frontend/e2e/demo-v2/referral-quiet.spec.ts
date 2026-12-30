/* The referral page in the quiet style (board 46). Synthetic only (the demo practice).
 * - "On this page": each click centres its section (middle third of the scroller) and tints it briefly.
 * - The decision column stays in view while the page scrolls at 1440.
 * - Under 1180 px the decision moves into the body under the header and "On this page" hides.
 * - Clinical summary, Contacts and History share one label column. */
import { expect, test, type Page } from '@playwright/test'

async function openTonjit(page: Page) {
  await page.goto('/demo')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(page.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
  await page.goto('/me/patients')
  await expect(page.locator('.patients-row').first()).toBeVisible({ timeout: 30_000 })
  await page.locator('.patients-row', { hasText: 'Tonjit' }).first().click()
  await expect(page).toHaveURL(/\/me\/referrals\//, { timeout: 30_000 })
  await expect(page.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(800)
}

test('On this page: every click puts its section in the middle third and tints it', async ({ page }) => {
  test.setTimeout(4 * 60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openTonjit(page)
  const nav = page.getByRole('navigation', { name: 'On this page' })
  await expect(nav).toBeVisible()
  const scroller = page.locator('.calm-scroll').first()
  for (const [label, id] of [['Checklist', 'ref-checklist'], ['Documents', 'ref-documents'], ['Clinical summary', 'ref-clinical'], ['Requests', 'ref-requests'], ['Contacts', 'ref-contacts']] as const) {
    await nav.getByRole('link', { name: label, exact: true }).click()
    const section = page.locator(`#${id}`)
    await expect(section).toHaveClass(/ref-flash/)
    await expect(section).toBeFocused()
    await page.waitForTimeout(900) // the smooth scroll has landed
    const [box, view] = await Promise.all([section.boundingBox(), scroller.boundingBox()])
    const middle = box!.y + box!.height / 2
    // A short section is centred; one taller than the window starts within view.
    if (box!.height < view!.height / 3) {
      expect(middle, `${label}: centred`).toBeGreaterThanOrEqual(view!.y + view!.height / 3)
      expect(middle, `${label}: centred`).toBeLessThanOrEqual(view!.y + (2 * view!.height) / 3)
    } else {
      expect(box!.y, `${label}: in view`).toBeLessThan(view!.y + (2 * view!.height) / 3)
    }
    await expect(nav.getByRole('link', { name: label, exact: true })).toHaveAttribute('aria-current', 'true')
  }
  // The tint fades and is removed.
  await expect(page.locator('#ref-contacts')).not.toHaveClass(/ref-flash/, { timeout: 3000 })
})

test('the decision column stays visible while the page scrolls at 1440', async ({ page }) => {
  test.setTimeout(4 * 60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openTonjit(page)
  const decision = page.locator('aside.ref-next')
  const scroller = page.locator('.calm-scroll').first()
  for (const at of [0.5, 1]) {
    await scroller.evaluate((node, fraction) => { node.scrollTo({ top: (node.scrollHeight - node.clientHeight) * fraction, behavior: 'instant' as ScrollBehavior }) }, at)
    await page.waitForTimeout(300)
    await expect(decision.getByRole('button', { name: 'Accept', exact: true })).toBeInViewport()
    const box = await decision.boundingBox()
    expect(box!.y, 'stuck near the top').toBeLessThan(200)
  }
})

test('under 1180 px the decision moves into the body under the header and "On this page" hides; the body stays 600 px', async ({ page }) => {
  test.setTimeout(4 * 60_000)
  await page.setViewportSize({ width: 1100, height: 800 })
  await openTonjit(page)
  await expect(page.getByRole('navigation', { name: 'On this page' })).toBeHidden()
  const [decision, sections, head] = await Promise.all([page.locator('aside.ref-next').boundingBox(), page.locator('.ref-sections').boundingBox(), page.locator('.ref-head').boundingBox()])
  expect(Math.round(sections!.width)).toBe(600)
  expect(Math.abs(decision!.x - sections!.x)).toBeLessThanOrEqual(1)
  expect(decision!.y).toBeGreaterThanOrEqual(head!.y + head!.height - 1)
  expect(decision!.y + decision!.height).toBeLessThanOrEqual(sections!.y + 1)
  const wide = await page.evaluate(() => Array.from(document.querySelectorAll('main *'))
    .filter((node) => node.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && getComputedStyle(node).visibility !== 'hidden')
    .slice(0, 6).map((node) => `${node.tagName.toLowerCase()}.${Array.from(node.classList).join('.')} → ${Math.round(node.getBoundingClientRect().right)}`))
  expect(wide, 'nothing on the page wider than the window').toEqual([])
})

test('Clinical summary, Contacts and History share one label column', async ({ page }) => {
  test.setTimeout(4 * 60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openTonjit(page)
  const xs = async (id: string) => page.locator(`#${id} .ref-table-row`).evaluateAll((rows) => rows.map((row) => {
    const [label, value] = Array.from(row.children) as HTMLElement[]
    return [Math.round(label.getBoundingClientRect().x), Math.round(value.getBoundingClientRect().x)]
  }))
  const all = [...await xs('ref-clinical'), ...await xs('ref-contacts'), ...await xs('ref-history')]
  expect(all.length).toBeGreaterThanOrEqual(6)
  expect(new Set(all.map(([label]) => label)).size, 'one label x').toBe(1)
  expect(new Set(all.map(([, value]) => value)).size, 'one value x').toBe(1)
})
