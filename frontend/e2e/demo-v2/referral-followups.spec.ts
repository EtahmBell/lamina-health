/* Referral follow-ups (synthetic demo practice only):
 * - The left column from 1180 px: "← Patients", the name and "On this page" are ONE sticky block at one x; the
 *   name fades in once the title scrolls out of view and out again when it returns.
 * - Accept → Schedule now → "Requested …" (sent to Front desk, not confirmed) → the demo's Front desk confirms
 *   (the dev-only button, which exists only in a dev server) → the booked time, Activity and the agent's line.
 * - Colleagues: hairlines only between two doctors of the same group; space, not lines, between groups. */
import { expect, test, type Page } from '@playwright/test'

async function enter(page: Page) {
  await page.goto('/demo')
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(page.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
}

async function openTonjit(page: Page) {
  await page.goto('/me/patients')
  await expect(page.locator('.patients-row').first()).toBeVisible({ timeout: 30_000 })
  await page.locator('.patients-row', { hasText: 'Tonjit' }).first().click()
  await expect(page).toHaveURL(/\/me\/referrals\//, { timeout: 30_000 })
  await expect(page.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(600)
}

/** A visit next week (the practice's zone): what a physician would really ask for. "2027-01-06" and "Jan 6". */
function nextWeek(): { iso: string; label: string } {
  const day = new Date(Date.now() + 7 * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
  const [, month, date] = day.split('-').map(Number)
  return { iso: day, label: `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][month - 1]} ${date}` }
}

/** The four facts (Urgency, Type, Received, Visit) on ONE line at 1440 and 1366; wrapping is fine under 1180. */
async function factsOnOneLine(page: Page, state: string) {
  const original = page.viewportSize()!
  for (const width of [1440, 1366]) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForTimeout(150)
    const measured = await page.locator('.ref-facts').evaluate((list) => {
      const pairs = Array.from(list.querySelectorAll(':scope > .ref-fact-pair')).map((pair) => pair.getBoundingClientRect())
      const box = list.getBoundingClientRect()
      return { tops: pairs.map((rect) => Math.round(rect.top)), right: Math.max(...pairs.map((rect) => rect.right)), listRight: box.right,
        widths: Array.from(list.querySelectorAll('dd')).map((dd) => Math.round(dd.getBoundingClientRect().width)),
        clipped: Array.from(list.querySelectorAll<HTMLElement>('.ref-chip, .ref-chip-plain, .ref-chip-button')).filter((chip) => chip.scrollWidth > chip.clientWidth + 1).length }
    })
    console.log(`facts ${state} @${width}: ${JSON.stringify(measured)}`)
    expect(measured.tops.length, `${state} @${width}: four facts`).toBeGreaterThanOrEqual(3)
    expect(new Set(measured.tops).size, `${state} @${width}: one line ${JSON.stringify(measured)}`).toBe(1)
    expect(measured.right, `${state} @${width}: inside the 600 px column`).toBeLessThanOrEqual(measured.listRight + 0.5)
    expect(measured.clipped, `${state} @${width}: no chip cut off`).toBe(0)
  }
  await page.setViewportSize(original)
}

test('the left column: one sticky block, the back link at the same x as ON THIS PAGE, the name fading in and out', async ({ page }) => {
  test.setTimeout(4 * 60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await enter(page)
  await openTonjit(page)
  const rail = page.locator('.ref-rail-block')
  const back = rail.getByRole('link', { name: '← Patients' })
  const label = rail.locator('.ref-onpage-label')
  const name = rail.locator('.ref-rail-name')
  await expect(back).toBeVisible()
  // Only one back link is exposed (the one in the margin hides from 1180 px).
  await expect(page.getByRole('link', { name: '← Patients' })).toHaveCount(1)
  const [backBox, labelBox, linkBox] = await Promise.all([back.boundingBox(), label.boundingBox(),
    rail.getByRole('link', { name: 'Checklist', exact: true }).evaluate((node) => {
      const range = document.createRange(); range.selectNodeContents(node); const box = range.getBoundingClientRect(); return { x: box.x }
    })])
  expect(Math.abs(backBox!.x - labelBox!.x), 'back link and ON THIS PAGE share one x').toBeLessThanOrEqual(1)
  expect(Math.abs(linkBox.x - labelBox!.x), 'the links’ text too').toBeLessThanOrEqual(1)
  // At the top: the name is hidden (the title shows it); not a link, no tab stop.
  await expect(name).toHaveAttribute('data-shown', 'false')
  expect(await name.evaluate((node) => getComputedStyle(node).opacity)).toBe('0')
  await expect(name).toHaveAttribute('aria-hidden', 'true')
  expect(await name.evaluate((node) => node.closest('a, button') === null && !node.hasAttribute('tabindex'))).toBe(true)

  const scroller = page.locator('.calm-scroll').first()
  await scroller.evaluate((node) => node.scrollTo({ top: 900 }))
  await expect(name).toHaveAttribute('data-shown', 'true')
  await page.waitForTimeout(400) // the 200 ms fade has finished
  expect(await name.evaluate((node) => getComputedStyle(node).opacity)).toBe('1')
  await expect(name).toHaveText(/Tonjit/)
  // Sticky: the block's top stays 24 px below the scroller's top while the page scrolls.
  const [blockBox, viewBox] = await Promise.all([rail.boundingBox(), scroller.boundingBox()])
  expect(Math.abs(blockBox!.y - (viewBox!.y + 24)), 'sticky at 24 px').toBeLessThanOrEqual(2)
  const backAfter = await back.boundingBox()
  expect(Math.abs(backAfter!.x - labelBox!.x)).toBeLessThanOrEqual(1)

  await scroller.evaluate((node) => node.scrollTo({ top: 0 }))
  await expect(name).toHaveAttribute('data-shown', 'false')
  await page.waitForTimeout(400)
  expect(await name.evaluate((node) => getComputedStyle(node).opacity)).toBe('0')

  // Under 1180 px nothing extra: no rail, the margin back link as before.
  await page.setViewportSize({ width: 1100, height: 800 })
  await expect(rail).toBeHidden()
  await expect(page.getByRole('link', { name: '← Patients' })).toHaveCount(1)
  await expect(page.getByRole('link', { name: '← Patients' })).toBeVisible()
})

test('Accept → Schedule now → Requested (not confirmed) → Front desk confirms (demo) → the booked time', async ({ page }) => {
  test.setTimeout(4 * 60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await enter(page)
  await openTonjit(page)
  const facts = page.locator('.ref-facts')
  const visit = facts.locator('.ref-fact-pair', { has: page.locator('dt', { hasText: 'Visit' }) })
  await expect(visit).toContainText('Not set')
  // Received: the day only; the exact time on hover.
  await expect(facts.locator('.ref-chip.received')).toHaveText(/^(Today|Yesterday|[A-Z][a-z]{2} \d{1,2}(, \d{4})?) · \d+ pages?$/)
  await factsOnOneLine(page, 'not set')

  await page.locator('.ref-next').getByRole('button', { name: 'Accept', exact: true }).click()
  const accept = page.getByRole('dialog', { name: /Accept Tonjit’s referral\?/ })
  await expect(accept).toContainText('Next, you can ask Front desk to schedule the visit, or skip that for now.')
  await accept.getByRole('button', { name: 'Confirm accept' }).click()

  // The optional step: the same flow, skippable. Let Front desk pick is the default.
  const step = page.getByRole('dialog', { name: 'Accepted. Schedule Tonjit now?' })
  await expect(step).toBeVisible()
  await expect(visit.getByRole('button', { name: 'Schedule' })).toBeVisible()
  await factsOnOneLine(page, 'schedule')
  await expect(step.getByRole('radio', { name: /Let Front desk pick/ })).toBeChecked()
  await expect(step).toContainText('Front desk books it in your EHR and confirms here. Lamina doesn’t book in your EHR.')
  await expect(step.getByRole('button', { name: 'Skip for now' })).toBeVisible()
  await step.getByRole('radio', { name: 'A specific time' }).check()
  const when = nextWeek()
  await step.getByLabel('Visit date').fill(when.iso)
  await step.getByLabel('Visit time').fill('10:00')
  await step.getByRole('button', { name: 'Send to Front desk' }).click()
  await expect(step).toBeHidden()

  await expect(visit.locator('.ref-chip.visit-requested')).toHaveText(`Requested ${when.label}, 10:00 AM`)
  await factsOnOneLine(page, 'requested')
  await expect(page.locator('.ref-agent-line')).toHaveText('I sent your visit request to Front desk. They haven’t confirmed yet.')
  await expect(page.locator('.ref-next')).toContainText('Visit requested')

  // Activity: the true stage.
  await page.goto('/me/activity')
  const requested = page.locator('.activity-row', { hasText: 'Visit requested · sent to Front desk' }).first()
  await expect(requested).toBeVisible({ timeout: 30_000 })
  await expect(requested).toContainText('Sent to staff · not confirmed')

  // Front desk's queue (View as Front desk): "Schedule Tonjit …".
  await page.goBack()
  await expect(page.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
  // The demo's synthetic Front desk confirms (the dev-only button; a production build has none).
  await page.getByRole('button', { name: /Dev: confirm as Front desk now/ }).click()
  await expect(visit.locator('.ref-chip.visit-confirmed')).toHaveText(`${when.label}, 10:00 AM`, { timeout: 30_000 })
  await factsOnOneLine(page, 'confirmed')
  await expect(page.locator('.ref-agent-line')).toHaveText(`The visit is ${when.label} at 10:00 AM. I’ll flag anything new before then.`)
  await expect(page.locator('.ref-next')).toContainText('Visit booked')
  await page.goto('/me/activity')
  await expect(page.locator('.activity-row', { hasText: 'Visit confirmed' }).first()).toBeVisible({ timeout: 30_000 })
})

test('Colleagues: by specialty no line at a Label or after a group; A–Z and Most referrals a hairline between rows', async ({ page }) => {
  test.setTimeout(3 * 60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await enter(page)
  await page.goto('/me/network')
  const list = page.locator('.colleagues-rows')
  await expect(list.locator('.colleagues-colleague').first()).toBeVisible({ timeout: 30_000 })
  const audit = () => list.evaluate((ul) => Array.from(ul.children).map((li) => {
    const row = li.querySelector('.qs-row')
    const label = li.querySelector('.qs-label')
    return {
      group: li.classList.contains('colleagues-group'),
      line: row ? getComputedStyle(row, '::after').display !== 'none' : false,
      labelBorder: label ? getComputedStyle(label).borderBottomWidth : null,
      paddingTop: getComputedStyle(li).paddingTop,
      next: li.nextElementSibling ? (li.nextElementSibling.classList.contains('colleagues-group') ? 'group' : 'row') : 'end',
    }
  }))
  const bySpecialty = await audit()
  expect(bySpecialty.filter((item) => item.group).length, 'the demo has more than one specialty').toBeGreaterThan(1)
  bySpecialty.forEach((item, index) => {
    if (item.group) {
      expect(item.labelBorder, 'no line under a specialty Label').toBe('0px')
      if (index > 0) expect(item.paddingTop, '24 px of space above each later Label').toBe('24px')
    } else {
      expect(item.line, `row ${index}: a hairline only before another doctor of the same group`).toBe(item.next === 'row')
    }
  })
  for (const sort of ['Most referrals', 'A–Z']) {
    await page.getByRole('group', { name: 'Sort colleagues' }).getByRole('button', { name: sort }).click()
    const rows = await audit()
    expect(rows.some((item) => item.group)).toBe(false)
    rows.forEach((item, index) => expect(item.line, `${sort} row ${index}`).toBe(index < rows.length - 1))
  }
})
