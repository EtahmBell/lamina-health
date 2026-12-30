/* Referral follow-ups in the pilot e2e harness (synthetic seed) → ui-review/referral-followups/staff-<viewport>/:
 * staff's Home with "Schedule <patient>", the referral page as staff see it, and the physician's Home waiting row.
 *   npx playwright test screens/referral-followups-staff --project=screens-1440 --project=screens-390 */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { ROOT_DIR, seedState } from '../support/env.ts'
import { expect, openReferral, seedStep, test } from '../support/fixtures.ts'

test('staff: the scheduling queue item and the referral page', async ({ as }, info) => {
  test.setTimeout(5 * 60_000)
  seedStep('referral-page-scenarios')
  seedStep('visit-request')
  const dir = path.join(ROOT_DIR, 'ui-review', 'referral-followups', `staff-${info.project.name.replace(/^screens-/, '')}`)
  mkdirSync(dir, { recursive: true })
  const viewport = info.project.use.viewport ?? { width: 1440, height: 900 }
  const staff = await as('staff')
  await staff.setViewportSize(viewport)
  await staff.goto('/me')
  await expect(staff.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
  // Longest waiting first: the request is new, so it may sit under "Show next".
  for (let tries = 0; tries < 4 && !(await staff.getByText(/Schedule Vance Visit-E2E/).first().isVisible()); tries += 1) {
    const more = staff.getByRole('button', { name: /^Show next/ }).first()
    if (await more.isVisible()) await more.click()
  }
  const item = staff.getByText(/Schedule Vance Visit-E2E/).first()
  await expect(item).toBeVisible({ timeout: 30_000 })
  await item.scrollIntoViewIfNeeded()
  await staff.mouse.move(0, 0)
  await staff.waitForTimeout(800)
  await staff.screenshot({ path: path.join(dir, 'staff-home-schedule-item.png') })
  await openReferral(staff, seedState().referrals.visit!)
  await expect(staff.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
  await staff.waitForTimeout(800)
  await staff.screenshot({ path: path.join(dir, 'staff-referral-requested.png') })
  const physician = await as('physician')
  await physician.setViewportSize(viewport)
  await openReferral(physician, seedState().referrals.visit!)
  await expect(physician.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
  await physician.waitForTimeout(800)
  await physician.screenshot({ path: path.join(dir, 'physician-referral-requested.png') })
  // The agent's line on the seed's other cases (physician view): waiting on items, a correction conflict, accepted.
  const cases = [['still-open', seedState().referrals.still_open], ['conflict', seedState().referrals.conflict_keep],
    ['partial-reply', seedState().referrals.partial], ['ready', seedState().referrals.ready]] as const
  for (const [name, id] of cases) {
    if (!id) continue
    await openReferral(physician, id)
    await expect(physician.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
    await physician.waitForTimeout(500)
    await physician.locator('#ref-reason').screenshot({ path: path.join(dir, `agent-line-${name}.png`) })
  }
  await openReferral(staff, seedState().referrals.still_open)
  await expect(staff.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
  await staff.locator('#ref-reason').screenshot({ path: path.join(dir, 'agent-line-staff-still-open.png') })
})
