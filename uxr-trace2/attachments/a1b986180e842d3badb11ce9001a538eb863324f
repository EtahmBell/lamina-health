# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: specs\08-teaching.spec.ts >> a staff suggestion is pending for the physician
- Location: e2e\specs\08-teaching.spec.ts:4:1

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: locator('main')
Expected pattern: /(One thing needs|\w+ things need) you today\./
Received string:  "Good evening, Avery.Reviewing what’s come in for your practice…Ask Lamina or give it a task↑What needs my attention today?Which referrals are waiting on information?Ask Lamina or give it a task…↑Needs youGathering what needs you…While you were awaySee all activity →"
Timeout: 10000ms

Call log:
  - Expect "toContainText" locator('main') with timeout 10000ms
  - waiting for locator('main')
    - locator resolved to <main class="claim-main page-shell">…</main>
    - unexpected value "Checking your session…"
    5 × locator resolved to <main class="claim-main page-shell">…</main>
      - unexpected value "Opening your workspace…"
    17 × locator resolved to <main aria-label="Home" class="quiet-main">…</main>
       - unexpected value "Good evening, Avery.Reviewing what’s come in for your practice…Ask Lamina or give it a task↑What needs my attention today?Which referrals are waiting on information?Ask Lamina or give it a task…↑Needs youGathering what needs you…While you were awaySee all activity →"

```

```yaml
- main "Home":
  - heading "Good evening, Avery." [level=1]
  - paragraph: Reviewing what’s come in for your practice…
  - region "Ask Lamina or give it a task":
    - text: Ask Lamina or give it a task
    - textbox "Ask Lamina or give it a task":
      - /placeholder: e.g. What’s missing for a referral? Or prepare a request…
    - button "Ask Lamina" [disabled]: ↑
    - button "What needs my attention today?"
    - button "Which referrals are waiting on information?"
  - region "Needs you":
    - heading "Needs you" [level=2]
    - status: Gathering what needs you…
  - region "While you were away":
    - heading "While you were away" [level=2]
    - link "See all activity →":
      - /url: /me/activity
```

# Test source

```ts
  1  | /* Staff teaching becomes a pending suggestion the physician sees; staff can't confirm it. */
  2  | import { expect, test } from '../support/fixtures.ts'
  3  | 
  4  | test('a staff suggestion is pending for the physician', async ({ as, seed }) => {
  5  |   const doctor = seed.practice_a.physician_name
  6  |   const staffLabel = seed.practice_a.staff_label
  7  |   const staff = await as('staff')
  8  |   await staff.goto('/me/agent?tab=teach')
  9  |   await expect(staff.getByText(`Suggest how ${doctor}’s agent should handle referrals.`)).toBeVisible()
  10 |   await staff.getByLabel(`Suggest something to ${doctor}`).fill('For Hyperparathyroidism referrals I need a vitamin D level.')
  11 |   await staff.getByRole('button', { name: `Send to ${doctor}` }).click()
  12 |   const card = staff.locator('[id^="proposal-"]', { hasText: 'vitamin D' })
  13 |   await expect(card).toContainText('Staff suggestion')
  14 |   await expect(card).toContainText(`Suggested by ${staffLabel}. It changes nothing unless a physician confirms it.`)
  15 |   await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0)
  16 | 
  17 |   const physician = await as('physician')
  18 |   await physician.goto('/me/home')
  19 |   // UX rehaul: the narrative counts the Home list; the suggestion is one of its Needs-you rows.
> 20 |   await expect(physician.locator('main')).toContainText(/(One thing needs|\w+ things need) you today\./)
     |                                           ^ Error: expect(locator).toContainText(expected) failed
  21 |   await expect(physician.getByRole('region', { name: 'Needs you' }).getByText(`${staffLabel} suggested something for your agent`)).toBeVisible()
  22 |   await physician.goto('/me/agent?tab=teach')
  23 |   const physicianCard = physician.locator('[id^="proposal-"]', { hasText: 'vitamin D' })
  24 |   await expect(physicianCard).toContainText('Staff suggestion')
  25 |   await expect(physicianCard.getByRole('button', { name: 'Confirm', exact: true })).toBeVisible()
  26 | })
  27 | 
```