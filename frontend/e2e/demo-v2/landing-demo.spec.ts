/* The demo's ways in, on the hosted synthetic demo's build (VITE_LAMINA_DEMO_SESSIONS=1): "Try the demo"
 * in the landing page's header and hero, "Explore the demo" under the sign-in form, and the /demo link.
 * Every one calls the same enterDemo(): one request even on a double click, a live demo in this browser
 * is resumed, and the demo-start errors read the same everywhere. Synthetic only (docs/DEMO_V2.md). */
import { expect, test, type Browser, type Page } from '@playwright/test'

const starts = (page: Page) => {
  const seen: string[] = []
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/api/demo/session')) seen.push(request.url()) })
  return seen
}
const fresh = async (browser: Browser) => (await browser.newContext()).newPage()
const token = (page: Page) => page.evaluate(() => JSON.parse(window.localStorage.getItem('lamina.demoSession') ?? 'null')?.physician?.token ?? null)

async function expectLucysHome(page: Page) {
  await expect(page).toHaveURL(/\/me(\/home)?$/, { timeout: 120_000 })
  await expect(page.getByRole('region', { name: 'Demo' })).toContainText('Demo · synthetic data · resets after 24 hours')
  await expect(page.locator('.home-greeting')).toContainText('Lucy', { timeout: 30_000 })
}

test('the hero’s Try the demo: a double click starts ONE demo and lands on Lucy’s Home', async ({ browser }) => {
  const page = await fresh(browser)
  const seen = starts(page)
  await page.goto('/')
  const hero = page.locator('.marketing-hero').getByRole('button', { name: 'Try the demo' })
  await expect(hero).toBeVisible()
  await hero.dblclick()
  await expectLucysHome(page)
  expect(seen).toHaveLength(1)
})

test('the header’s Try the demo and the sign-in page’s Explore the demo enter the demo', async ({ browser }) => {
  const header = await fresh(browser)
  await header.goto('/')
  await header.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Try the demo' }).click()
  await expect(header.getByRole('status').filter({ hasText: 'Setting up your demo practice…' }).or(header.locator('.home-greeting'))).toBeVisible()
  await expectLucysHome(header)

  const signIn = await fresh(browser)
  await signIn.goto('/claim/sign-in?return=%2Fme%2Fhome')
  await expect(signIn.getByText('Just looking around?')).toBeVisible()
  await expect(signIn.getByText('A fictional practice with synthetic patients. No sign-up. Resets after 24 hours.')).toBeVisible()
  await signIn.getByRole('button', { name: 'Explore the demo' }).click()
  await expectLucysHome(signIn)
})

test('/demo starts the demo and lands on Home; with a live demo in this browser it resumes instead of starting another', async ({ browser }) => {
  const page = await fresh(browser)
  const seen = starts(page)
  await page.goto('/demo')
  await expectLucysHome(page)
  expect(seen).toHaveLength(1)
  const first = await token(page)
  expect(first).toBeTruthy()
  // A live demo is resumed: the landing page goes straight back to Home, and so does /demo.
  await page.goto('/')
  await expectLucysHome(page)
  await page.goto('/demo')
  await expectLucysHome(page)
  expect(seen).toHaveLength(1)
  expect(await token(page)).toBe(first)
})

test('demo-start errors read the same on every entry point: the rate limit and an unavailable server', async ({ browser }) => {
  const page = await fresh(browser)
  await page.route('**/api/demo/session', (route) => route.fulfill({ status: 429, contentType: 'application/json',
    body: JSON.stringify({ detail: { code: 'demo_rate_limited', message: 'Too many demos started from this network. Try again in a little while.' } }) }))
  await page.goto('/')
  await page.locator('.marketing-hero').getByRole('button', { name: 'Try the demo' }).click()
  await expect(page.getByRole('alert')).toHaveText('Too many demos started from this network. Try again in a little while.')
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)

  await page.unroute('**/api/demo/session')
  await page.route('**/api/demo/session', (route) => route.abort('connectionrefused'))
  await page.goto('/claim/sign-in?return=%2Fme%2Fhome')
  await page.getByRole('button', { name: 'Explore the demo' }).click()
  await expect(page.getByRole('alert')).toHaveText('The demo couldn’t start. Please try again in a minute.')

  await page.goto('/demo')
  await expect(page.getByRole('alert')).toHaveText('The demo couldn’t start. Please try again in a minute.')
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  // Try again, once the server is back, lands on Home.
  await page.unroute('**/api/demo/session')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expectLucysHome(page)
})
