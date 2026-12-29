/* The quiet style, site-wide → ui-review/quiet-style/<project>/. Synthetic only (the demo practice); not a gate.
 * QUIET_STYLE_LABEL=before|after (default "after") prefixes every file. Your agent (each tab), Rules all
 * collapsed and opened from an Overview row, Activity and Patients; with AUDIT=1 also the pages the audit
 * covers (referral page, patient, Needs you, Settings, public page, sign-in).
 *   npx playwright test -c playwright.demo-v2.config.ts --project=screens-1440 --project=screens-1366 --project=screens-390 quiet-style */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { ROOT_DIR } from '../support/env.ts'

test('quiet style screens', async ({ browser }, info) => {
  test.setTimeout(8 * 60_000)
  const dir = path.join(ROOT_DIR, 'ui-review', 'quiet-style', info.project.name)
  mkdirSync(dir, { recursive: true })
  const label = process.env.QUIET_STYLE_LABEL || 'after'
  const isMobile = Boolean(info.project.use.isMobile)
  const viewport = info.project.use.viewport ?? { width: 1440, height: 900 }
  const page = await (await browser.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: isMobile ? 2 : 1 })).newPage()
  await page.goto('/demo')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(page.locator('main h1')).toBeVisible({ timeout: 30_000 })

  const shot = async (name: string, fullPage = true) => {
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
  const open = async (url: string, ready: string) => {
    await page.goto(url)
    await expect(page.locator(ready).first()).toBeVisible({ timeout: 30_000 })
  }

  await open('/me/agent', 'main h1')
  await expect(page.locator('a[href*="/me/rules?type="]').first()).toBeVisible({ timeout: 30_000 })
  await shot('agent-1-overview')
  await open('/me/rules', '#agent-rule-search')
  await shot('agent-2-rules-collapsed')
  // Rules opened from an Overview row ("Referrals you take").
  await open('/me/agent', 'a[href*="/me/rules?type="]')
  await page.locator('a[href*="/me/rules?type="]').first().click()
  await expect(page.locator('#agent-rule-search')).toBeVisible()
  await shot('agent-3-rules-from-overview', false)
  await open('/me/agent?tab=capabilities', '[role="group"][aria-label$=": mode"]')
  await shot('agent-4-capabilities')
  await open('/me/agent?tab=public', '#public-try')
  await shot('agent-5-public')
  await open('/me/activity', '.activity-log li')
  await shot('activity')
  await open('/me/patients', '.patients-row')
  await shot('patients')

  if (process.env.AUDIT) {
    await open('/me/needs', '.home-rows .home-row')
    await shot('audit-needs')
    await open('/me/patients', '.patients-row')
    await page.locator('.patients-row').first().click()
    await expect(page.locator('main.ref-page, main h1').first()).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(800)
    await shot('audit-referral')
    const patientLink = page.locator('a[href^="/me/patients/"]').first()
    if (await patientLink.count()) {
      await patientLink.click()
      await page.waitForTimeout(1200)
      await shot('audit-patient')
    }
    await page.goto('/me/practice')
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible({ timeout: 30_000 })
    await shot('audit-settings', false)
    await page.keyboard.press('Escape')
    await open('/me/agent?tab=public', '#public-try')
    const slug = (await page.locator('.agent-public-link, .qs-public-link').first().innerText()).match(/\/p\/([^/\s]+)/)?.[1]
    if (slug) { await page.goto(`/p/${slug}`); await page.waitForTimeout(1500); await shot('audit-public-page') }
    const signIn = await (await browser.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: isMobile ? 2 : 1 })).newPage()
    await signIn.goto('/claim/sign-in?return=%2Fme%2Fhome')
    await signIn.waitForTimeout(1500)
    await signIn.screenshot({ path: path.join(dir, `${label}-audit-sign-in.png`) })
    await signIn.context().close()
  }
})
