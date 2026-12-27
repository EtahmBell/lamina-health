/* Home, quieter (boards 44-45) UI review → ui-review/home-quiet/<project>/. Synthetic only; not a gate.
 *   npx playwright test -c playwright.demo-v2.config.ts --project=screens-1440 --project=screens-390 home-quiet */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { ROOT_DIR } from '../support/env.ts'

const rows = (page: Page) => page.locator('.home-needs .home-rows > li.home-row:not([aria-hidden="true"])')

async function enterDemo(browser: Browser, day: 'normal' | 'busy', isMobile: boolean, viewport: { width: number; height: number }): Promise<Page> {
  const page = await (await browser.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: isMobile ? 2 : 1 })).newPage()
  // /demo: the direct link (the same enter-demo function as "Try the demo"); ?home_day=busy is DEV only.
  await page.goto(day === 'busy' ? '/demo?home_day=busy' : '/demo')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 })
  return page
}

test('home quiet screens', async ({ browser }, info) => {
  test.setTimeout(6 * 60_000)
  const dir = path.join(ROOT_DIR, 'ui-review', 'home-quiet', info.project.name)
  mkdirSync(dir, { recursive: true })
  const isMobile = Boolean(info.project.use.isMobile)
  const viewport = info.project.use.viewport ?? { width: 1440, height: 900 }
  // The pilot shell scrolls inside the page, so a "full page" shot grows the viewport to the content.
  const shot = async (page: Page, name: string, fullPage = true) => {
    await page.waitForTimeout(900)
    if (fullPage) {
      const hidden = await page.evaluate(() => Math.max(0, ...Array.from(document.querySelectorAll('*'), (node) => node.scrollHeight - node.clientHeight)))
      await page.setViewportSize({ width: viewport.width, height: Math.min(viewport.height + hidden, 4000) })
      await page.waitForTimeout(300)
    }
    await page.screenshot({ path: path.join(dir, `${name}.png`) })
    if (fullPage) await page.setViewportSize(viewport)
  }

  const normal = await enterDemo(browser, 'normal', isMobile, viewport)
  await normal.mouse.move(0, 0)
  await shot(normal, '01-normal-day')

  const busy = await enterDemo(browser, 'busy', isMobile, viewport)
  await busy.mouse.move(0, 0)
  await shot(busy, '02-busy-day')
  if (!isMobile) {
    await rows(busy).nth(2).hover()
    await shot(busy, '03-hovered-row', false)
  }
  await busy.mouse.move(0, 0)
  await busy.locator('.home-urgent').first().focus()
  await shot(busy, '04-urgent-tooltip', false)
  await busy.getByRole('button', { name: /^Show next \d+/ }).click()
  await busy.locator('.home-urgent').first().blur()
  await busy.mouse.move(0, 0)
  await shot(busy, '05-busy-day-show-next')

  // The empty state: every row on the normal day moved to Later (back tomorrow).
  for (let left = await rows(normal).count(); left > 0; left -= 1) {
    const name = (await rows(normal).first().locator('.home-row-link').innerText()).trim()
    await rows(normal).first().getByRole('button', { name: `Later: ${name}` }).click()
    await expect(rows(normal).filter({ hasText: name })).toHaveCount(0)
  }
  await expect(normal.getByText('That’s everything for now. I’ll bring anything new here.')).toBeVisible()
  await normal.mouse.move(0, 0)
  await shot(normal, '06-empty-state')
})
