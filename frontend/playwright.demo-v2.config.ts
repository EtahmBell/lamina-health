/* Demo v2 e2e: "Enter demo" on the hosted synthetic demo opens the pilot UI as the fictional
 * endocrinologist, in a demo practice of the visitor's own. Synthetic only: the demo-profile API through
 * the loopback DEV launcher, a throwaway database (lamina_demo_e2e), no accounts, no Supabase.
 *
 *   npx playwright test -c playwright.demo-v2.config.ts --workers=1
 */
import { defineConfig } from '@playwright/test'
import { DEMO_V2_API_URL, DEMO_V2_APP_PORT, DEMO_V2_APP_URL } from './e2e/support/env.ts'

const chrome = { browserName: 'chromium' as const, channel: 'chrome' }

export default defineConfig({
  testDir: './e2e/demo-v2',
  workers: 1,
  retries: 0,
  timeout: 4 * 60_000,
  expect: { timeout: 20_000 },
  outputDir: './test-results/demo-v2',
  reporter: [['list']],
  use: { ...chrome, baseURL: DEMO_V2_APP_URL, trace: 'retain-on-failure', video: 'off', screenshot: 'only-on-failure' },
  webServer: [
    { command: 'node e2e/support/start-demo-v2-api.ts', url: `${DEMO_V2_API_URL}/health`, reuseExistingServer: false, timeout: 180_000, stdout: 'ignore', stderr: 'pipe' },
    {
      command: `npx vite --host 127.0.0.1 --port ${DEMO_V2_APP_PORT} --strictPort`,
      url: DEMO_V2_APP_URL, reuseExistingServer: false, timeout: 120_000,
      env: { VITE_LAMINA_PRODUCT_MODE: 'pilot', VITE_LAMINA_DEMO_SESSIONS: '1', VITE_API_BASE_URL: DEMO_V2_API_URL, VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' },
      stdout: 'ignore', stderr: 'pipe',
    },
  ],
  projects: [
    { name: 'desktop', testMatch: /.*\.spec\.ts/, use: { ...chrome, viewport: { width: 1440, height: 900 } } },
    // UI review screenshots (not a gate): --project=screens-1440 --project=screens-390 (page-frame also --project=screens-1366, a short laptop window)
    { name: 'screens-1440', testMatch: /.*\.screens\.ts/, use: { ...chrome, viewport: { width: 1440, height: 900 } } },
    { name: 'screens-1366', testMatch: /(page-frame|quiet-style|network-patients|referral-quiet)\.screens\.ts/, use: { ...chrome, viewport: { width: 1366, height: 680 } } },
    { name: 'screens-1100', testMatch: /referral-quiet\.screens\.ts/, use: { ...chrome, viewport: { width: 1100, height: 800 } } },
    { name: 'screens-390', testMatch: /.*\.screens\.ts/, use: { ...chrome, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
  ],
})
