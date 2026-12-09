/* Demo v2 UI review: what an interviewer sees, desktop and phone → ui-review/demo-v2/<project>/. */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { ROOT_DIR } from '../support/env.ts'

test('demo v2 screens', async ({ page }, info) => {
  const dir = path.join(ROOT_DIR, 'ui-review', 'demo-v2', info.project.name)
  mkdirSync(dir, { recursive: true })
  let n = 0
  const shot = async (name: string, target: Page = page) => {
    await target.waitForTimeout(900)
    await target.screenshot({ path: path.join(dir, `${String(++n).padStart(2, '0')}-${name}.png`), fullPage: true })
  }
  await page.goto('/')
  await shot('landing')
  await page.getByRole('button', { name: /^Sign in/ }).click()
  await shot('landing-sign-in-note')
  await page.getByRole('button', { name: /Enter demo/ }).click()
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(page.locator('.calm-needs .calm-row').first()).toContainText('Tonjit Askarov', { timeout: 30_000 })
  await shot('home-lucy')
  await page.locator('.calm-needs .calm-row').first().getByRole('link', { name: 'Tonjit Askarov' }).click()
  await expect(page.locator('aside.ref-next')).toBeVisible()
  await shot('referral-tonjit')
  for (const [label, url] of [['patients', '/me/patients'], ['activity', '/me/activity'], ['agent', '/me/agent'], ['network', '/me/network']] as const) {
    await page.goto(url)
    await page.waitForLoadState('networkidle')
    await shot(label)
  }
  await page.goto('/me/patients')
  await page.getByRole('tab', { name: /Waiting on others/ }).or(page.getByRole('button', { name: /Waiting on others/ })).first().click()
  await page.getByText('Priya Shah').first().click()
  await page.waitForLoadState('networkidle')
  await shot('priya')
  await page.goto('/me/home')
  await page.locator('.calm-avatar-button').click()
  await shot('avatar-menu')
  await page.getByRole('menuitem', { name: 'View as Front desk' }).click()
  await page.waitForLoadState('networkidle')
  await shot('home-front-desk')
  await page.getByRole('button', { name: 'Start over' }).click()
  await shot('start-over-confirm')
})
