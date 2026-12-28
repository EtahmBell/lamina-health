/* The demo's ways in, for UI review → ui-review/landing-demo/<project>/. Synthetic only; not a gate.
 *   npx playwright test -c playwright.demo-v2.config.ts --project=screens-1440 --project=screens-390 landing-demo */
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { ROOT_DIR } from '../support/env.ts'

test('landing demo screens', async ({ browser }, info) => {
  test.setTimeout(6 * 60_000)
  const dir = path.join(ROOT_DIR, 'ui-review', 'landing-demo', info.project.name)
  mkdirSync(dir, { recursive: true })
  const isMobile = Boolean(info.project.use.isMobile)
  const viewport = info.project.use.viewport ?? { width: 1440, height: 900 }
  const open = async () => (await browser.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: isMobile ? 2 : 1 })).newPage()
  const shot = async (page: Page, name: string) => { await page.waitForTimeout(700); await page.screenshot({ path: path.join(dir, `${name}.png`) }) }
  const tryDemo = (page: Page) => isMobile ? page.locator('.marketing-demo-phone') : page.locator('.marketing-hero').getByRole('button', { name: 'Try the demo' })

  // Landing: header and hero (on a phone "Try the demo" sits in the header beside Menu).
  const landing = await open()
  await landing.goto('/')
  await expect(tryDemo(landing)).toBeVisible()
  await shot(landing, '01-landing-header-hero')
  if (isMobile) { await landing.getByRole('button', { name: /Menu|Toggle navigation/ }).click(); await shot(landing, '01b-landing-menu') }

  // Sign-in with the demo option.
  const signIn = await open()
  await signIn.goto('/claim/sign-in?return=%2Fme%2Fhome')
  await expect(signIn.getByRole('button', { name: 'Explore the demo' })).toBeVisible()
  await signIn.screenshot({ path: path.join(dir, '02-sign-in-with-demo.png'), fullPage: true })

  // Loading: hold the request so the setting-up screen can be seen.
  const loading = await open()
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await loading.route('**/api/demo/session', async (route) => { await held; await route.continue() })
  await loading.goto('/')
  await tryDemo(loading).click()
  await expect(loading.getByText('Setting up your demo practice…')).toBeVisible()
  await shot(loading, '03-loading')
  release()
  // The first Home view after entering.
  await expect(loading).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(loading.locator('.home-needs .home-row').first()).toBeVisible({ timeout: 30_000 })
  await loading.mouse.move(0, 0)
  await shot(loading, '05-first-home')

  // Error: the rate limit, as the API words it.
  const error = await open()
  await error.route('**/api/demo/session', (route) => route.fulfill({ status: 429, contentType: 'application/json',
    body: JSON.stringify({ detail: { code: 'demo_rate_limited', message: 'Too many demos started from this network. Try again in a little while.' } }) }))
  await error.goto('/')
  await tryDemo(error).click()
  await expect(error.getByRole('alert')).toBeVisible()
  await shot(error, '04-error')
})
