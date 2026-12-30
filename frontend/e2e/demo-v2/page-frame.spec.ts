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
      nav: box('.calm-nav'), bar: box('.calm-bar'), titleSize: title ? getComputedStyle(title).fontSize : null,
      // The top bar's bottom edge to the title's top edge, and the title to the line under it.
      navToTitle: title ? Math.round(title.getBoundingClientRect().top - document.querySelector('.calm-bar')!.getBoundingClientRect().bottom) : null,
      titleToSub: title && document.querySelector('.page-frame-sub') ? Math.round(document.querySelector('.page-frame-sub')!.getBoundingClientRect().top - title.getBoundingClientRect().bottom) : null,
    }
  })
}

const near = (actual: Box | null, expected: Box | null, what: string, keys: Array<keyof Box> = ['x', 'y', 'width']) => {
  expect(actual, what).not.toBeNull()
  for (const key of keys) expect(Math.abs(actual![key] - expected![key]), `${what}: ${key} ${actual![key]} vs ${expected![key]}`).toBeLessThanOrEqual(1)
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`Home, Patients, Activity, Your agent and Colleagues share one frame at ${viewport.width}: the title, column, mark and nav never move`, async ({ page }) => {
    test.setTimeout(4 * 60_000)
    await page.setViewportSize(viewport)
    await page.goto('/demo')
    await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
    await expect(page.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
    const nav = page.locator(viewport.width < 760 ? '.calm-tabs' : '.calm-nav')
    await page.waitForTimeout(1200)  // the first-load motion (a 4px rise) has settled
    const seen: Record<string, Awaited<ReturnType<typeof frame>>> = { Home: await frame(page) }
    for (const name of ['Patients', 'Activity'] as const) {
      await nav.getByRole('link', { name: new RegExp(`^${name}`) }).click()
      await expect(page.locator('main h1')).toHaveText(name)
      await page.waitForTimeout(1200)
      seen[name] = await frame(page)
    }
    // Your agent: all four tabs (opened from the account menu, so by address here).
    for (const [name, path] of [['Your agent', '/me/agent'], ['Your agent · Rules', '/me/rules'], ['Your agent · Capabilities', '/me/agent?tab=capabilities'], ['Your agent · Public agent', '/me/agent?tab=public']] as const) {
      await page.goto(path)
      await expect(page.locator('main h1')).toHaveText('Your agent', { timeout: 30_000 })
      await expect(page.locator('.agent-mode')).toHaveCSS('visibility', 'visible', { timeout: 30_000 })
      await page.waitForTimeout(800)
      seen[name] = await frame(page)
    }
    // Colleagues (the Network page, from the account menu).
    await page.goto('/me/network')
    await expect(page.locator('main h1')).toHaveText('Colleagues', { timeout: 30_000 })
    await expect(page.locator('.colleagues-colleague').first()).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(800)
    seen.Colleagues = await frame(page)
    const home = seen.Home
    expect(home.titleSize).toBe(viewport.width < 760 ? '30px' : '36px')
    expect(home.navToTitle, 'the top bar to the title').toBe(viewport.width < 760 ? 20 : 32)
    expect(home.titleToSub, 'the title to the line under it').toBe(10)
    if (viewport.width >= 760) expect(Math.round(home.bar!.height), 'the top bar is 64px tall').toBe(64)
    for (const name of ['Patients', 'Activity', 'Your agent', 'Your agent · Rules', 'Your agent · Capabilities', 'Your agent · Public agent', 'Colleagues']) {
      const other = seen[name]
      // The title block's box (x, y, width) and the title itself (x, y, size), within 1px.
      near(other.head, home.head, `${name} title block`)
      near(other.title, home.title, `${name} title`, ['x', 'y'])
      expect(other.titleSize, `${name} title size`).toBe(home.titleSize)
      expect(other.navToTitle, `${name}: the top bar to the title`).toBe(home.navToTitle)
      expect(other.titleToSub, `${name}: the title to the line under it`).toBe(10)
      near(other.main, home.main, `${name} column`, ['x', 'y', 'width'])
      near(other.mark, home.mark, `${name} mark`, ['x', 'y'])
      near(other.avatar, home.avatar, `${name} avatar`, ['x', 'y'])
      if (viewport.width >= 760) near(other.nav, home.nav, `${name} nav`, ['x', 'y'])
      near(other.bar, home.bar, `${name} top bar`, ['y', 'height'])
    }
    if (viewport.width >= 760) {
      expect(home.main!.width).toBe(600)
      expect(Math.round(home.main!.x)).toBe((1440 - 600) / 2)
    }
  })
}

test('Needs you, the referral page and the patient detail put the column and title where Home does, at 1440 (within 1px)', async ({ page }) => {
  test.setTimeout(4 * 60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/demo')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(page.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(1200)
  const home = await frame(page)
  const seen: Record<string, Awaited<ReturnType<typeof frame>>> = {}
  await page.goto('/me/needs')
  await expect(page.locator('main h1')).toHaveText('Needs you', { timeout: 30_000 })
  await page.waitForTimeout(800)
  seen['Needs you'] = await frame(page)
  // "← Home" sits in the left margin, level with the title, never above it.
  const back = await page.locator('.home-back').boundingBox()
  expect(back!.x + back!.width).toBeLessThanOrEqual(seen['Needs you'].main!.x - 39)
  expect(Math.abs((back!.y + back!.height / 2) - (seen['Needs you'].title!.y + seen['Needs you'].title!.height / 2))).toBeLessThanOrEqual(12)
  await page.locator('.home-rows .home-row').first().getByRole('button').last().click()
  await expect(page).toHaveURL(/\/me\/referrals\//, { timeout: 30_000 })
  await expect(page.locator('#ref-reason')).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(800)
  seen.Referral = await frame(page)
  await page.locator('#ref-contacts').getByRole('link', { name: 'Patient record' }).click()
  await expect(page.locator('.patient-referrals')).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(800)
  seen['Patient detail'] = await frame(page)
  for (const [name, other] of Object.entries(seen)) {
    // Needs you draws its own title row (no subtitle block); the title and column are what must match.
    if (other.head) near(other.head, home.head, `${name} title block`)
    near(other.title, home.title, `${name} title`, ['x', 'y'])
    expect(other.titleSize, `${name} title size`).toBe(home.titleSize)
    near(other.main, home.main, `${name} column`, ['x', 'y', 'width'])
    if (other.titleToSub !== null) expect(other.titleToSub, `${name}: the title to the line under it`).toBe(10)
  }
})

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

// On first load, with no scrolling, the end of the list (Show next, or the last row) clears the ask bar
// by at least 32px: on a large screen and on a short laptop window, on a normal and a busy day.
for (const viewport of [{ width: 1440, height: 900 }, { width: 1366, height: 680 }]) {
  for (const day of ['normal', 'busy'] as const) {
    test(`${day} day at ${viewport.width} × ${viewport.height}: the list ends 32px above the ask bar on first load`, async ({ page }) => {
      test.setTimeout(4 * 60_000)
      await page.setViewportSize(viewport)
      await page.goto(day === 'busy' ? '/demo?home_day=busy' : '/demo')
      await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
      await expect(page.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(1200)  // the first-load motion has settled
      expect(await page.locator('.calm-scroll').evaluate((scroller) => scroller.scrollTop), 'no scrolling').toBe(0)
      const more = page.getByRole('button', { name: /^Show next \d+/ })
      const end = await more.count() ? more : page.locator('.home-rows .home-row:not([aria-hidden="true"])').last()
      if (day === 'busy') {
        await expect(more).toBeVisible()
        // 3 rows, or 2 in a window under 760px tall (the busy day's urgent items fit in either).
        await expect(page.locator('.home-rows .home-row:not([aria-hidden="true"])')).toHaveCount(viewport.height < 760 ? 2 : 3)
        await expect(more).toHaveText('Show next 5')
      }
      const last = await end.boundingBox()
      const bar = await page.locator('.calm-askbar').boundingBox()
      expect(last!.y + last!.height, `ends at ${Math.round(last!.y + last!.height)}, the ask bar starts at ${Math.round(bar!.y)}`).toBeLessThanOrEqual(bar!.y - 32)
    })
  }
}

test('Home re-counts its first rows when the window is resized: 3, then 2 under 760px tall, then 3', async ({ page }) => {
  test.setTimeout(4 * 60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/demo?home_day=busy')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  const rows = page.locator('.home-rows .home-row:not([aria-hidden="true"])')
  await expect(rows).toHaveCount(3, { timeout: 30_000 })
  await page.setViewportSize({ width: 1440, height: 700 })
  await expect(rows).toHaveCount(2)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(rows).toHaveCount(3)
})
