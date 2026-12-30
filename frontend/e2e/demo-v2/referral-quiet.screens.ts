/* The referral page in the quiet style (board 46) → ui-review/referral-quiet/<project>/. Synthetic only (the demo
 * practice); not a gate. RQ_LABEL=before|after (default "after") prefixes every file.
 *   npx playwright test -c playwright.demo-v2.config.ts --project=screens-1440 --project=screens-1366 --project=screens-1100 --project=screens-390 referral-quiet */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Browser, type Page } from '@playwright/test'
import { ROOT_DIR } from '../support/env.ts'

test('referral page (quiet) and the audit pages', async ({ browser }, info) => {
  test.setTimeout(10 * 60_000)
  const dir = path.join(ROOT_DIR, 'ui-review', 'referral-quiet', info.project.name)
  mkdirSync(dir, { recursive: true })
  const label = process.env.RQ_LABEL || 'after'
  const isMobile = Boolean(info.project.use.isMobile)
  const viewport = info.project.use.viewport ?? { width: 1440, height: 900 }
  const context = (b: Browser) => b.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: isMobile ? 2 : 1 })
  const page = await (await context(browser)).newPage()
  await page.goto('/demo')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(page.locator('main h1')).toBeVisible({ timeout: 30_000 })
  const shot = async (name: string, fullPage = false, settle = 900) => {
    await page.mouse.move(0, 0)
    await page.waitForTimeout(settle)
    if (fullPage) {
      const hidden = await page.evaluate(() => Math.max(0, ...Array.from(document.querySelectorAll('*'), (node) => node.scrollHeight - node.clientHeight)))
      await page.setViewportSize({ width: viewport.width, height: Math.min(viewport.height + hidden, 6000) })
      await page.waitForTimeout(300)
    }
    await page.screenshot({ path: path.join(dir, `${label}-${name}.png`) })
    if (fullPage) await page.setViewportSize(viewport)
  }
  const scrollTo = (where: 'top' | 'middle' | 'bottom') => page.locator('.calm-scroll').first().evaluate((node, at) => {
    node.scrollTo({ top: at === 'top' ? 0 : at === 'bottom' ? node.scrollHeight : (node.scrollHeight - node.clientHeight) / 2, behavior: 'instant' as ScrollBehavior })
  }, where)
  const openPatient = async (name: string) => {
    await page.goto('/me/patients')
    await expect(page.locator('.patients-row').first()).toBeVisible({ timeout: 30_000 })
    for (const tab of [/^Your move/, /^Waiting on others/, /^Closed/]) {
      await page.getByRole('tab', { name: tab }).click()
      const row = page.locator('.patients-row', { hasText: name }).first()
      if (await row.count()) { await row.click(); break }
    }
    await expect(page.locator('main h1')).toContainText(name, { timeout: 30_000 })
    await page.waitForTimeout(800)
  }

  // The referral page: top, middle, bottom, then the full page.
  await openPatient('Tonjit')
  await shot('referral-1-top')
  await scrollTo('middle'); await shot('referral-2-middle')
  await scrollTo('bottom'); await shot('referral-3-bottom')
  await scrollTo('top'); await shot('referral-full', true)
  // "On this page": the highlight mid-fade.
  const toc = page.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Checklist' })
  if (await toc.isVisible().catch(() => false)) { await toc.click(); await page.waitForTimeout(650); await page.screenshot({ path: path.join(dir, `${label}-referral-4-highlight.png`) }) }
  await scrollTo('top')
  // The Why pop-up.
  const why = page.locator('aside.ref-next').getByRole('button', { name: /^Why/ })
  if (await why.count()) {
    await why.click()
    await expect(page.getByRole('dialog', { name: 'How Lamina triaged this' })).toBeVisible()
    await shot('referral-5-why')
    await page.keyboard.press('Escape')
  }
  // The chat panel pulled out: the decision becomes the panel's re-openable tray.
  if (!isMobile) {
    const ask = page.getByRole('form', { name: 'Ask Lamina' }).getByRole('textbox')
    await ask.fill('What’s missing for this referral?')
    await ask.press('Enter')
    await expect(page.getByRole('complementary', { name: 'Conversation with Lamina' }).locator('.calm-turn-agent').last()).toBeVisible({ timeout: 30_000 })
    await shot('referral-6-chat-open')
    const toggle = page.getByRole('region', { name: 'Next step' }).getByRole('button', { name: /^Next step/ })
    if (await toggle.count()) { await toggle.click(); await shot('referral-7-chat-open-decision') }
    await page.getByRole('button', { name: 'Close conversation' }).click().catch(() => undefined)
  }
  // A referral with missing items.
  await openPatient('Helen Okafor')
  await shot('referral-8-missing')
  await scrollTo('middle'); await shot('referral-8-missing-middle')
  // Patient detail.
  const record = page.locator('a[href^="/me/patients/"]').first()
  if (await record.count()) { await record.click(); await expect(page.locator('main h1')).toBeVisible(); await shot('patient-detail', true) }
  // Colleagues by specialty.
  await page.goto('/me/network')
  await expect(page.locator('.colleagues-colleague').first()).toBeVisible({ timeout: 30_000 })
  await shot('colleagues-specialty', true)
  // Settings.
  await page.goto('/me/practice')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible({ timeout: 30_000 })
  await shot('settings')
  await page.keyboard.press('Escape')
  // Needs you (the back link in the margin).
  await page.goto('/me/needs')
  await expect(page.locator('main h1')).toBeVisible()
  await shot('needs')
  // The public page.
  await page.goto('/me/agent?tab=public')
  await expect(page.locator('main h1')).toBeVisible()
  await page.waitForTimeout(800)
  const slug = await page.locator('a[href^="/p/"], .agent-public-link').first().innerText({ timeout: 10_000 }).then((text) => text.match(/\/p\/([^/\s]+)/)?.[1]).catch(() => undefined)
  if (slug) { await page.goto(`/p/${slug}`); await page.waitForTimeout(1500); await shot('public-page', true) }
  await page.context().close()
  // Sign-in.
  const signIn = await (await context(browser)).newPage()
  await signIn.goto('/claim/sign-in?return=%2Fme%2Fhome')
  await signIn.waitForTimeout(1500)
  await signIn.screenshot({ path: path.join(dir, `${label}-sign-in.png`) })
  await signIn.context().close()
})
