/* Two-step sign-in polish: the setup screen recommends an authenticator app and keeps the QR code beside
 * the steps on desktop and tablet (phones get the "Add to my authenticator app" link); every code field
 * offers one-time codes; "Trust this computer for 12 hours" (off by default) skips the code on THAT
 * browser only, survives a sign-in after the session ended (as after the idle sign-out), and ends when
 * the person signs out. A brand-new invitee on the dev-only test sign-in; nothing is printed. */
import type { Page } from '@playwright/test'
import { createAccountFromInvitation, invite } from '../support/access.ts'
import { accountEvents, expect, test, totpCode } from '../support/fixtures.ts'

const home = (page: Page) => page.getByRole('navigation', { name: 'Primary' }).first().getByRole('link', { name: 'Home' })

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/claim/sign-in?return=%2Fme%2Fhome')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('main').getByRole('button', { name: /^Sign in/ }).click()
}

async function expectOneTimeCodeField(page: Page) {
  const field = page.getByLabel('6-digit code')
  await expect(field).toHaveAttribute('autocomplete', 'one-time-code')
  await expect(field).toHaveAttribute('inputmode', 'numeric')
  await expect(field).toHaveAttribute('pattern', '[0-9]{6}')
}

test('setup: QR beside the steps at 1440 and 1024, the link at 390; trust skips the code on that browser only and ends on sign-out', async ({ as, invitee, browser }, testInfo) => {
  test.setTimeout(5 * 60_000)
  const admin = await as('physician')
  const newcomer = await invitee('trust')
  const path = await invite(admin, newcomer.email, 'Staff', 'Trust desk (E2E)')
  await createAccountFromInvitation(newcomer, path)
  const page = newcomer.page
  await page.getByRole('button', { name: 'Accept invitation' }).click()

  // Setup: an authenticator app first (store links, + then Scan QR code), iPhone Passwords second.
  await expect(page.getByRole('heading', { name: 'Set up two-step sign-in' })).toBeVisible()
  await page.getByRole('button', { name: 'Set up my authenticator' }).click()
  await expect(page.getByText('Easiest: use Google Authenticator or Microsoft Authenticator')).toBeVisible()
  const options = page.getByRole('group', { name: 'Which authenticator will you use?' }).getByRole('button')
  await expect(options.first()).toHaveText('Google or Microsoft Authenticator')
  await expect(options.first()).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('list', { name: 'Authenticator app steps' })).toContainText('Scan QR code')
  await expectOneTimeCodeField(page)
  // The dev-only test sign-in returns no QR image (Supabase does): put a stand-in in the same place, with the
  // same class, so the page's own CSS decides where it shows at each width.
  const secret = page.getByRole('group', { name: 'Add Lamina to your authenticator app' })
  if (!(await secret.locator('img.pilot-mfa-qr').count())) {
    await secret.evaluate((node) => {
      const img = document.createElement('img')
      img.className = 'pilot-mfa-qr'; img.alt = 'QR code to add Lamina to your authenticator app'; img.width = 176; img.height = 176
      img.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="176" height="176"><rect width="176" height="176" fill="#fff"/></svg>')
      node.prepend(img)
    })
  }
  const qr = page.getByRole('img', { name: 'QR code to add Lamina to your authenticator app' })
  const steps = page.locator('.pilot-mfa-steps')
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    for (const option of ['Google or Microsoft Authenticator', 'Or: my iPhone’s Passwords']) {
      await page.getByRole('button', { name: option }).click()
      await expect(qr).toBeVisible()
      const [qrBox, stepsBox] = [await qr.boundingBox(), await steps.boundingBox()]
      expect(qrBox!.x, `${width}: the QR sits beside the steps`).toBeGreaterThan(stepsBox!.x + stepsBox!.width - 1)
      await expect(page.getByLabel('Setup key')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Copy setup key' })).toBeVisible()
      const keyBox = await page.getByLabel('Setup key').boundingBox()
      expect(keyBox!.y, 'the key sits under the QR').toBeGreaterThan(qrBox!.y + qrBox!.height - 1)
      await expect(page.getByRole('link', { name: 'Add to my authenticator app' })).toBeHidden()
    }
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(qr).toBeHidden()
  await expect(page.getByRole('link', { name: 'Add to my authenticator app' })).toBeVisible()
  await expect(page.getByLabel('Setup key')).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: 'Google or Microsoft Authenticator' }).click()
  const key = (await page.getByLabel('Setup key').innerText()).trim()
  await page.getByLabel('6-digit code').fill(totpCode(key))
  await page.getByRole('button', { name: 'Verify' }).click()
  await page.getByRole('button', { name: /^Continue to Lamina/ }).click()
  await expect(home(page)).toBeVisible()

  // Sign out, then sign in: the code screen says one line, the trust box is off by default.
  await page.getByRole('button', { name: /your agent, network and settings$/ }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(home(page)).toBeHidden()  // signed out (and, if trusted, the trust ended) before signing in again
  await signIn(page, newcomer.email, newcomer.password)
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible()
  await expect(page.getByText('Open your authenticator app and enter the 6-digit code for Lamina.', { exact: true })).toBeVisible()
  await expectOneTimeCodeField(page)
  const trust = page.getByRole('checkbox', { name: /Trust this computer for 12 hours/ })
  await expect(trust).not.toBeChecked()
  await trust.check()
  await page.getByLabel('6-digit code').fill(totpCode(key))
  await page.getByRole('button', { name: 'Verify' }).click()
  await expect(home(page)).toBeVisible()

  // The session ends without "Sign out" (as the idle sign-out does): the next sign-in skips the code here.
  await page.evaluate(() => window.localStorage.removeItem('lamina.devTestAuth.session'))
  await signIn(page, newcomer.email, newcomer.password)
  await expect(home(page)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toHaveCount(0)

  // Another browser (its own context: no key) still needs the code.
  const other = await browser.newContext({ baseURL: testInfo.project.use.baseURL })
  await other.addInitScript(() => window.localStorage.setItem('lamina.devTestAuth', '1'))
  const elsewhere = await other.newPage()
  await signIn(elsewhere, newcomer.email, newcomer.password)
  await expect(elsewhere.getByRole('heading', { name: 'Enter your code' })).toBeVisible()
  await other.close()

  // "Sign out" ends the trust: the next sign-in on this browser asks for a code again.
  await page.getByRole('button', { name: /your agent, network and settings$/ }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(home(page)).toBeHidden()  // signed out (and, if trusted, the trust ended) before signing in again
  await signIn(page, newcomer.email, newcomer.password)
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible()

  // Audited: the grant and the end (event types only).
  const types = accountEvents().map((event) => event.type)
  for (const type of ['browser_trust_granted', 'browser_trust_ended']) expect(types).toContain(type)
})
