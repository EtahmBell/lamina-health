/* One page frame (PageFrame.tsx, frame.css): Home, Patients and Activity put the mark, the nav, the
 * column and the title in the same place, at 1440 and at 390, and the end of the page scrolls clear of
 * the floating ask bar. Synthetic only (the demo practice). */
import { expect, test, type Page } from '@playwright/test'

type Box = { x: number; y: number; width: number; height: number }

async function frame(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect()
      return rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null
    }
    const title = document.querySelector('main h1')
    return {
      head: box('.page-frame-head'), title: box('main h1'), main: box('main.page-frame-main'), mark: box('.calm-home'), avatar: box('.calm-avatar-button'),
      nav: box('.calm-nav'), titleSize: title ? getComputedStyle(title).fontSize : null,
    }
  })
}

const near = (actual: Box | null, expected: Box | null, what: string, keys: Array<keyof Box> = ['x', 'y', 'width']) => {
  expect(actual, what).not.toBeNull()
  for (const key of keys) expect(Math.abs(actual![key] - expected![key]), `${what}: ${key} ${actual![key]} vs ${expected![key]}`).toBeLessThanOrEqual(1)
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`Home, Patients and Activity share one frame at ${viewport.width}: the title, column, mark and nav never move`, async ({ page }) => {
    test.setTimeout(4 * 60_000)
    await page.setViewportSize(viewport)
    await page.goto('/demo')
    await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
    await expect(page.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
    const nav = page.locator(viewport.width < 760 ? '.calm-tabs' : '.calm-nav')
    const seen: Record<string, Awaited<ReturnType<typeof frame>>> = { Home: await frame(page) }
    for (const name of ['Patients', 'Activity'] as const) {
      await nav.getByRole('link', { name: new RegExp(`^${name}`) }).click()
      await expect(page.locator('main h1')).toHaveText(name)
      seen[name] = await frame(page)
    }
    const home = seen.Home
    expect(home.titleSize).toBe(viewport.width < 760 ? '30px' : '36px')
    for (const name of ['Patients', 'Activity']) {
      const other = seen[name]
      // The title block's box (x, y, width) and the title itself (x, y, size), within 1px.
      near(other.head, home.head, `${name} title block`)
      near(other.title, home.title, `${name} title`, ['x', 'y'])
      expect(other.titleSize, `${name} title size`).toBe(home.titleSize)
      near(other.main, home.main, `${name} column`, ['x', 'y', 'width'])
      near(other.mark, home.mark, `${name} mark`, ['x', 'y'])
      near(other.avatar, home.avatar, `${name} avatar`, ['x', 'y'])
      if (viewport.width >= 760) near(other.nav, home.nav, `${name} nav`, ['x', 'y'])
    }
    if (viewport.width >= 760) {
      expect(home.main!.width).toBe(600)
      expect(Math.round(home.main!.x)).toBe((1440 - 600) / 2)
    }
  })
}

test('the busy day scrolls fully clear of the floating ask bar', async ({ page }) => {
  test.setTimeout(4 * 60_000)
  await page.setViewportSize({ width: 1440, height: 700 })
  await page.goto('/demo?home_day=busy')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(page.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: /^Show next \d+/ }).click()
  await page.waitForTimeout(800)
  await page.locator('.calm-scroll').evaluate((scroller) => { scroller.scrollTop = scroller.scrollHeight })
  await page.waitForTimeout(300)
  const last = await page.locator('.home-footnote').boundingBox()
  const bar = await page.locator('.calm-askbar').boundingBox()
  expect(last!.y + last!.height, 'the last line ends 40px above the ask bar').toBeLessThanOrEqual(bar!.y - 39)
})

test('busy day at 1440: every reason is one line unless it is too long for the row; "· waiting" never splits from its dot', async ({ page }) => {
  test.setTimeout(4 * 60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/demo?home_day=busy')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(page.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: /^Show next \d+/ }).click()
  await page.waitForTimeout(800)
  const reasons = await page.locator('.home-rows .home-row:not([aria-hidden="true"]) .home-row-reason').evaluateAll((nodes) => nodes.map((node) => {
    const element = node as HTMLElement
    const line = parseFloat(getComputedStyle(element).lineHeight)
    // How wide the reason is on one line, against the room the text block gives it.
    const probe = element.cloneNode(true) as HTMLElement
    Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'nowrap', display: 'inline', width: 'auto' })
    element.parentElement!.appendChild(probe)  // inside the row, so Home's own text size applies
    const natural = probe.getBoundingClientRect().width
    probe.remove()
    const wait = element.querySelector('.home-row-wait')
    return { text: element.textContent ?? '', lines: Math.round(element.getBoundingClientRect().height / line), natural,
      room: (element.parentElement as HTMLElement).getBoundingClientRect().width, waitLines: wait ? wait.getClientRects().length : 1 }
  }))
  expect(reasons.length).toBeGreaterThanOrEqual(8)
  for (const reason of reasons) {
    expect(reason.lines === 1 || reason.natural > reason.room, `${reason.text}: ${reason.lines} lines, ${Math.round(reason.natural)}px in ${Math.round(reason.room)}px`).toBe(true)
    expect(reason.waitLines, `${reason.text}: "· waiting" stays on one line`).toBe(1)
    expect(reason.text, 'no status words the button repeats').not.toMatch(/ready for your decision|routing question/i)
  }
})
