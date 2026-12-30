/* The referral page in the quiet style (board 46) as staff see it → ui-review/referral-quiet/staff-<viewport>/.
 * The demo practice has only the physician, so the staff view comes from the pilot e2e harness (synthetic seed).
 *   npx playwright test screens/referral-staff --project=screens-1440 --project=screens-390 */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { ROOT_DIR, seedState } from '../support/env.ts'
import { expect, openReferral, seedStep, test } from '../support/fixtures.ts'

test('staff: the referral page in the quiet style', async ({ as }, info) => {
  test.setTimeout(5 * 60_000)
  seedStep('referral-page-scenarios')
  const dir = path.join(ROOT_DIR, 'ui-review', 'referral-quiet', `staff-${info.project.name.replace(/^screens-/, '')}`)
  mkdirSync(dir, { recursive: true })
  const staff = await as('staff')
  const viewport = info.project.use.viewport ?? { width: 1440, height: 900 }
  await staff.setViewportSize(viewport)
  for (const [name, id] of [['partial-reply', seedState().referrals.partial!], ['packet', seedState().referrals.packet!]] as const) {
    await openReferral(staff, id)
    await expect(staff.locator('#ref-history')).toBeVisible({ timeout: 30_000 })
    await staff.mouse.move(0, 0)
    await staff.waitForTimeout(900)
    await staff.screenshot({ path: path.join(dir, `after-staff-${name}.png`) })
  }
})
