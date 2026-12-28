/* The demo's ways in ("Try the demo" on the landing page, "Explore the demo" on sign-in, /demo) exist only
 * in a build made with VITE_LAMINA_DEMO_SESSIONS=1 (the hosted synthetic demo). This harness is a pilot
 * build without demo sessions: none of them shows, and real sign-in is unchanged. */
import { expect, test } from '@playwright/test'

test('a pilot build without demo sessions shows no demo entry on the landing page or sign-in', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in' }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Try the demo' })).toHaveCount(0)
  await page.goto('/claim/sign-in?return=%2Fme%2Fhome')
  await expect(page.getByLabel('Email')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Explore the demo' })).toHaveCount(0)
  await expect(page.getByText('Just looking around?')).toHaveCount(0)
})
