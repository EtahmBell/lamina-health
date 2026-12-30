/* Network + Patients pass → ui-review/network-patients/<project>/. Synthetic only (the demo practice); not a gate.
 * NP_LABEL=before|after (default "after") prefixes every file. Every pilot route (the breakage sweep, sweep-*),
 * Network (and its add-by-NPI pop-up), Patients' three tabs, Home's busy day and Activity.
 *   npx playwright test -c playwright.demo-v2.config.ts --project=screens-1440 --project=screens-1366 --project=screens-390 network-patients */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { ROOT_DIR } from '../support/env.ts'

test('network and patients screens, and the route sweep', async ({ browser }, info) => {
  test.setTimeout(10 * 60_000)
  const dir = path.join(ROOT_DIR, 'ui-review', 'network-patients', info.project.name)
  mkdirSync(dir, { recursive: true })
  const label = process.env.NP_LABEL || 'after'
  const isMobile = Boolean(info.project.use.isMobile)
  const viewport = info.project.use.viewport ?? { width: 1440, height: 900 }
  const context = (b: Browser) => b.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: isMobile ? 2 : 1 })
  const enter = async (url: string) => {
    const page = await (await context(browser)).newPage()
    await page.goto(url)
    await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
    await expect(page.locator('main h1')).toBeVisible({ timeout: 30_000 })
    return page
  }
  const shot = async (page: Page, name: string, fullPage = true) => {
    await page.mouse.move(0, 0)
    await page.waitForTimeout(1000)
    if (fullPage) {
      const hidden = await page.evaluate(() => Math.max(0, ...Array.from(document.querySelectorAll('*'), (node) => node.scrollHeight - node.clientHeight)))
      await page.setViewportSize({ width: viewport.width, height: Math.min(viewport.height + hidden, 5000) })
      await page.waitForTimeout(300)
    }
    await page.screenshot({ path: path.join(dir, `${label}-${name}.png`) })
    if (fullPage) await page.setViewportSize(viewport)
  }
  const page = await enter('/demo')
  const open = async (url: string, ready: string) => {
    await page.goto(url)
    await expect(page.locator(ready).first()).toBeVisible({ timeout: 30_000 })
  }

  // The sweep: every pilot route at this size.
  await shot(page, 'sweep-01-home')
  await open('/me/needs', 'main h1'); await shot(page, 'sweep-02-needs')
  await open('/me/patients', 'main h1'); await shot(page, 'sweep-03-patients')
  await page.locator('main a[href^="/me/referrals/"], main a[href*="/referral"]').first().click().catch(() => undefined)
  await page.waitForTimeout(1500); await shot(page, 'sweep-05-referral')
  const patientLink = page.locator('a[href^="/me/patients/"]').first()
  if (await patientLink.count()) { await patientLink.click(); await page.waitForTimeout(1500); await shot(page, 'sweep-04-patient') }
  await open('/me/activity', 'main h1'); await shot(page, 'sweep-06-activity')
  await open('/me/agent', 'main h1'); await shot(page, 'sweep-07-agent-overview')
  await open('/me/rules', 'main h1'); await shot(page, 'sweep-08-agent-rules')
  await open('/me/agent?tab=capabilities', 'main h1'); await page.waitForTimeout(800); await shot(page, 'sweep-09-agent-capabilities')
  await open('/me/agent?tab=public', 'main h1'); await page.waitForTimeout(800); await shot(page, 'sweep-10-agent-public')
  await open('/me/network', 'main h1'); await page.waitForTimeout(800); await shot(page, 'sweep-11-network')
  await open('/me/home', 'main h1')
  await page.getByRole('button', { name: /your agent, network and settings$/ }).click()
  await shot(page, 'sweep-12-profile-menu', false)
  await page.keyboard.press('Escape')
  await page.goto('/me/practice')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible({ timeout: 30_000 })
  await shot(page, 'sweep-13-settings', false)
  await page.keyboard.press('Escape')
  await open('/me/agent?tab=public', 'main h1')
  const slug = await page.locator('a[href^="/p/"], .agent-public-link').first().innerText({ timeout: 10_000 }).then((text) => text.match(/\/p\/([^/\s]+)/)?.[1]).catch(() => undefined)
  if (slug) { await page.goto(`/p/${slug}`); await page.waitForTimeout(1500); await shot(page, 'sweep-14-public-page') }
  const signIn = await (await context(browser)).newPage()
  await signIn.goto('/claim/sign-in?return=%2Fme%2Fhome')
  await signIn.waitForTimeout(1500)
  await signIn.screenshot({ path: path.join(dir, `${label}-sweep-15-sign-in.png`) })
  await signIn.context().close()

  // Network, and (once it exists) the add-by-NPI pop-up.
  await open('/me/network', 'main h1')
  await page.waitForTimeout(800)
  await shot(page, 'network')
  const addLink = page.getByRole('button', { name: '+ Add by NPI' })
  if (await addLink.count()) {
    await addLink.click()
    await expect(page.getByRole('dialog', { name: 'Add a colleague' })).toBeVisible()
    await shot(page, 'network-add', false)
    await page.keyboard.press('Escape')
  }
  // Patients: all three tabs.
  await open('/me/patients', '.patients-row')
  await shot(page, 'patients-1-your-move')
  for (const [index, name] of [[2, /^Waiting on others/], [3, /^Closed/]] as const) {
    await page.getByRole('tab', { name }).click()
    await page.waitForTimeout(600)
    await shot(page, `patients-${index}-${index === 2 ? 'waiting' : 'closed'}`)
  }
  await open('/me/activity', '.activity-log li')
  await shot(page, 'activity')
  await page.context().close()
  // Home's busy day: the chips.
  const busy = await enter('/demo?home_day=busy')
  await busy.waitForTimeout(1200)
  await shot(busy, 'home-busy', false)
  await busy.context().close()
})
