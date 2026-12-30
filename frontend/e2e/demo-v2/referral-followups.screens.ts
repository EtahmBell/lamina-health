/* Referral follow-ups → ui-review/referral-followups/<project>/. Synthetic only (the demo practice); not a gate.
 *   npx playwright test -c playwright.demo-v2.config.ts --project=screens-1440 --project=screens-390 referral-followups
 * The top of the referral page; scrolled with the name in the left column; each agent-line case the demo
 * reaches; each Visit state; the Schedule pop-up; Accept with Schedule now; Front desk's view; Colleagues. */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { ROOT_DIR } from '../support/env.ts'

const slug = (text: string) => text.toLowerCase().replace(/dr\. [a-z]+’s agent/g, 'agent').replace(/[^a-z]+/g, '-').split('-').filter(Boolean).slice(0, 6).join('-')


/** A visit next week (the practice's zone): what a physician would really ask for. "2027-01-06" and "Jan 6". */
function nextWeek(): { iso: string; label: string } {
  const day = new Date(Date.now() + 7 * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
  const [, month, date] = day.split('-').map(Number)
  return { iso: day, label: `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][month - 1]} ${date}` }
}

test('referral follow-ups: left column, agent lines, the visit, Colleagues', async ({ browser }, info) => {
  test.setTimeout(10 * 60_000)
  const dir = path.join(ROOT_DIR, 'ui-review', 'referral-followups', info.project.name.replace(/^screens-/, ''))
  mkdirSync(dir, { recursive: true })
  const isMobile = Boolean(info.project.use.isMobile)
  const viewport = info.project.use.viewport ?? { width: 1440, height: 900 }
  const page = await (await browser.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: isMobile ? 2 : 1 })).newPage()
  const shot = async (name: string, settle = 700) => {
    await page.mouse.move(0, 0)
    await page.waitForTimeout(settle)
    await page.screenshot({ path: path.join(dir, `${name}.png`) })
  }
  const reasonShot = async (name: string) => {
    const section = page.locator('#ref-reason')
    await section.scrollIntoViewIfNeeded()
    await page.waitForTimeout(400)
    await section.screenshot({ path: path.join(dir, `${name}.png`) })
  }
  const scroller = () => page.locator('.calm-scroll').first()
  await page.goto('/demo')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(page.locator('main h1')).toBeVisible({ timeout: 30_000 })

  // ---- each agent-line case the demo reaches (one per referral, named by its words)
  await page.goto('/me/patients')
  await expect(page.locator('.patients-row').first()).toBeVisible({ timeout: 30_000 })
  const count = Math.min(await page.locator('.patients-row').count(), 20)
  const seen = new Set<string>()
  for (let index = 0; index < count; index += 1) {
    await page.goto('/me/patients')
    await expect(page.locator('.patients-row').first()).toBeVisible({ timeout: 30_000 })
    const row = page.locator('.patients-row').nth(index)
    if (!(await row.isVisible())) continue
    await row.click()
    const opened = await page.locator('#ref-history').waitFor({ timeout: 10_000 }).then(() => true, () => false)
    if (!opened) continue
    const tail = page.locator('.ref-agent-line')
    if (!(await tail.count())) continue
    const key = slug((await tail.textContent()) ?? '')
    if (seen.has(key)) continue
    seen.add(key)
    await reasonShot(`agent-line-${key}`)
  }

  // ---- Tonjit: the top, scrolled with the name in the left column, Visit "Not set"
  await page.goto('/me/patients')
  await page.locator('.patients-row', { hasText: 'Tonjit' }).first().click()
  await expect(page.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
  await shot('01-top')
  await scroller().evaluate((node) => node.scrollTo({ top: 760 }))
  await shot('02-scrolled-name-in-left-column', 900)
  await scroller().evaluate((node) => node.scrollTo({ top: 0 }))
  await reasonShot('visit-1-not-set')

  // ---- Accept with Schedule now; skip it (Visit: Schedule); then the Schedule pop-up
  const decision = isMobile ? page.locator('.ref-next') : page.locator('.ref-next')
  await decision.getByRole('button', { name: 'Accept', exact: true }).click()
  const accept = page.getByRole('dialog', { name: /Accept Tonjit’s referral\?/ })
  await expect(accept).toBeVisible()
  await shot('03-accept-confirmation')
  await accept.getByRole('button', { name: 'Confirm accept' }).click()
  const step = page.getByRole('dialog', { name: 'Accepted. Schedule Tonjit now?' })
  await expect(step).toBeVisible()
  await shot('04-accept-schedule-now-step')
  await step.getByRole('button', { name: 'Skip for now' }).click()
  await expect(step).toBeHidden()
  await reasonShot('visit-2-schedule-button')
  await page.locator('.ref-facts').getByRole('button', { name: 'Schedule' }).click()
  const schedule = page.getByRole('dialog', { name: 'Schedule Tonjit' })
  await expect(schedule).toBeVisible()
  await shot('05-schedule-popup')
  await schedule.getByRole('radio', { name: 'A specific time' }).check()
  await shot('05b-schedule-popup-specific-time')
  await schedule.getByLabel('Visit date').fill(nextWeek().iso)
  await schedule.getByLabel('Visit time').fill('10:00')
  await schedule.getByRole('button', { name: 'Send to Front desk' }).click()
  await expect(page.locator('.ref-chip.visit-requested')).toBeVisible()
  await reasonShot('visit-3-requested')
  await page.locator('.ref-chip.visit-requested').focus()
  await page.waitForTimeout(300)
  await page.locator('#ref-reason').screenshot({ path: path.join(dir, 'visit-3b-requested-tooltip.png') })
  await shot('06-after-request')

  // ---- Front desk's view (the demo's staff account): Home's queue and the referral page
  const referralUrl = page.url()
  await page.evaluate(() => {
    const stored = JSON.parse(window.localStorage.getItem('lamina.demoSession') ?? 'null')
    if (stored) window.localStorage.setItem('lamina.demoSession', JSON.stringify({ ...stored, view: 'staff' }))
  })
  await page.goto('/me')
  await expect(page.locator('main h1')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
  // Longest waiting first: the new request is near the end, under "Show next".
  for (let tries = 0; tries < 3 && !(await page.getByText(/Schedule Tonjit/).first().isVisible()); tries += 1) {
    const more = page.getByRole('button', { name: /^Show next/ }).first()
    if (await more.isVisible()) await more.click()
  }
  const item = page.getByText(/Schedule Tonjit/).first()
  await expect(item).toBeVisible({ timeout: 30_000 })
  await item.scrollIntoViewIfNeeded()
  await shot('07-front-desk-home-queue')
  await page.goto(referralUrl)
  await expect(page.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
  await shot('08-front-desk-referral')
  await page.locator('.ref-next').getByRole('button', { name: 'Confirm booking' }).click()
  await expect(page.getByRole('dialog', { name: /Confirm Tonjit’s visit/ })).toBeVisible()
  await shot('09-front-desk-confirm-booking')
  await page.getByRole('dialog', { name: /Confirm Tonjit’s visit/ }).getByRole('button', { name: 'Cancel' }).click()
  await page.evaluate(() => {
    const stored = JSON.parse(window.localStorage.getItem('lamina.demoSession') ?? 'null')
    if (stored) window.localStorage.setItem('lamina.demoSession', JSON.stringify({ ...stored, view: 'physician' }))
  })

  // ---- the demo's synthetic Front desk confirms (dev-only button): the booked time
  await page.goto(referralUrl)
  await expect(page.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: /Dev: confirm as Front desk now/ }).click()
  await expect(page.locator('.ref-chip.visit-confirmed')).toBeVisible({ timeout: 30_000 })
  await reasonShot('visit-4-confirmed')
  await shot('10-after-confirmed')
  await page.goto('/me/activity')
  await expect(page.locator('.activity-row', { hasText: 'Visit confirmed' }).first()).toBeVisible({ timeout: 30_000 })
  await shot('11-activity')

  // ---- Colleagues by specialty
  await page.goto('/me/network')
  await expect(page.locator('.colleagues-colleague').first()).toBeVisible({ timeout: 30_000 })
  await shot('12-colleagues-by-specialty')
})
