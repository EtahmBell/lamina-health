# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: specs\13-activation.spec.ts >> turning drafting on: confirmation, agent draft in the staff queue, staff read-only, serious flag, pause
- Location: e2e\specs\13-activation.spec.ts:55:1

# Error details

```
Error: expect(locator).toHaveText(expected) failed

Locator: locator('.pilot-capability').filter({ hasText: 'Draft missing-information requests' }).locator('.pilot-capability-state')
Expected: "Shadow"
Timeout: 10000ms
Error: element(s) not found

Call log:
  - Expect "toHaveText" locator('.pilot-capability').filter({ hasText: 'Draft missing-information requests' }).locator('.pilot-capability-state') with timeout 10000ms
  - waiting for locator('.pilot-capability').filter({ hasText: 'Draft missing-information requests' }).locator('.pilot-capability-state')

```

```yaml
- banner:
  - link "Lamina home":
    - /url: /me/home
    - text: lamina
  - navigation "Primary":
    - link "Home":
      - /url: /me/home
    - link "Patients":
      - /url: /me/patients
    - link "Activity":
      - /url: /me/activity
  - text: Pilot · Physician
  - button "Find a patient"
  - 'button "Dr. Avery Testwell: your agent, network, profile and settings"': AT
- main:
  - region "Your agent":
    - paragraph: Your physician agent
    - heading "Northfield Endocrinology (E2E)" [level=1]
    - paragraph: Endocrinology · Represents how you and your practice work. It recommends; you decide.
    - paragraph: Shadow mode — your agent recommends; you and your staff decide.
  - navigation "My Agent sections":
    - button "Overview"
    - button "Train · 2"
    - button "Rules"
    - button "Readiness"
  - status:
    - paragraph: Opening the readiness review…
```

# Test source

```ts
  8   | 
  9   | test('a physician without enough shadow history sees why, and no way to turn it on', async ({ as }) => {
  10  |   const second = await as('second_physician')
  11  |   await second.goto(READINESS)
  12  |   const drafting = second.locator('.pilot-capability', { hasText: 'Draft missing-information requests' })
  13  |   await expect(drafting).toContainText('Not eligible yet')
  14  |   await expect(drafting).toContainText(/Needs \d+ more decided referrals?/)
  15  |   await expect(drafting.getByRole('button', { name: 'Turn on' })).toHaveCount(0)
  16  |   // The summary at the top says the same, with one recommended action.
  17  |   const summary = second.locator('.pilot-readiness-summary')
  18  |   await expect(summary).toContainText('Nothing yet')
  19  |   await expect(summary).toContainText(/Recommended: Keep deciding referrals as usual — .*needs \d+ more decided referrals?/)
  20  |   await expect(second.locator('.pilot-always-yours')).toContainText('Accepting, redirecting or declining a referral')
  21  | })
  22  | 
  23  | test('the review compares recommendations with the physician’s decisions, with raw counts', async ({ as, seed }) => {
  24  |   const physician = await as('physician')
  25  |   await physician.goto('/me/home')
  26  |   await expect(physician.getByRole('region', { name: 'Needs you' }).getByText('Your agent’s readiness review is available')).toBeVisible()
  27  |   await physician.goto(READINESS)
  28  |   const summary = physician.locator('.pilot-readiness-summary')
  29  |   await expect(summary).toContainText('Draft missing-information requests — you can turn it on; nothing changes until you do')
  30  |   await summary.getByRole('button', { name: 'Review where you disagreed' }).click()
  31  |   await expect(physician.getByRole('heading', { name: 'Where you disagreed' })).toBeFocused()
  32  |   await expect(physician.locator('.pilot-readiness-status')).toContainText(/Shadow mode since .* referrals you’ve decided/)
  33  |   const observed = physician.locator('section', { has: physician.getByRole('heading', { name: 'What your agent observed' }) })
  34  |   await expect(observed).toContainText('Diabetes management')
  35  |   await expect(observed).toContainText('Not enough cases yet')  // Adrenal nodule: one decided referral
  36  |   const compared = physician.locator('section', { has: physician.getByRole('heading', { name: 'How its recommendations compared with your decisions' }) })
  37  |   await expect(compared).toContainText(/agreed on \d+ of \d+/)
  38  |   await expect(compared).toContainText('There is no overall score.')
  39  |   await compared.getByRole('button', { name: 'All time' }).click()
  40  |   await expect(compared.getByRole('button', { name: 'All time' })).toHaveAttribute('aria-pressed', 'true')
  41  |   const disagreements = physician.locator('.pilot-disagreements li')
  42  |   await expect(disagreements.first()).toBeVisible()
  43  |   await expect(physician.locator('.pilot-disagreements').first()).toContainText('Priority: it recommended routine; you kept soon')  // values in plain words
  44  |   // "Possible fit" → declined is its own list, not mixed with the disagreements.
  45  |   const possible = physician.locator('.pilot-possible-list')
  46  |   await expect(possible).toContainText('Hart History3-E2E · Thyroid nodule')
  47  |   await expect(possible).toContainText('It said possible fit; you declined')
  48  |   await expect(physician.locator('.pilot-disagreements').first()).not.toContainText('Hart History3-E2E')
  49  |   // Each entry links to its referral.
  50  |   await possible.locator('li', { hasText: 'Hart History3-E2E' }).getByRole('button').click()
  51  |   await expect(physician).toHaveURL(/\/me\/referrals\//)
  52  |   expect(seed.history.length).toBeGreaterThanOrEqual(10)
  53  | })
  54  | 
  55  | test('turning drafting on: confirmation, agent draft in the staff queue, staff read-only, serious flag, pause', async ({ as }) => {
  56  |   const physician = await as('physician')
  57  |   const staff = await as('staff')
  58  |   const doctor = seedState().practice_a.physician_name
  59  |   await physician.goto(READINESS)
  60  |   const drafting = physician.locator('.pilot-capability', { hasText: 'Draft missing-information requests' })
  61  |   await expect(drafting).toContainText('Eligible to turn on.')
  62  |   await expect(drafting.locator('.pilot-capability-state')).toHaveText('Shadow')
  63  |   await expect(drafting).toContainText('In shadow, it would have drafted')
  64  |   await drafting.getByRole('button', { name: 'Turn on' }).click()
  65  |   const confirm = drafting.getByRole('group', { name: 'Turn on Draft missing-information requests' })
  66  |   await expect(confirm).toContainText('Nothing is sent without staff.')
  67  |   await confirm.getByRole('button', { name: 'Turn on' }).click()
  68  |   await expect(drafting.locator('.pilot-capability-state')).toHaveText('On')
  69  |   await expect(physician.locator('.pilot-readiness-status')).toContainText('Partly active · drafting requests on')
  70  | 
  71  |   // A new referral with a missing item: the agent drafts the request in the staff queue.
  72  |   seedStep('new-missing-referral')
  73  |   const rid = seedState().referrals.auto_draft!
  74  |   await openReferral(staff, rid)
  75  |   const request = staff.locator('.pilot-request')
  76  |   await expect(request).toContainText(`drafted by ${doctor}’s agent`)
  77  |   await expect(request).toContainText('Draft — needs your approval')
  78  |   // The draft doesn't change the status until staff send it, and the history says who drafted it.
  79  |   // UX rehaul: the shared status names the staff's own move first (and the physician's fit question).
  80  |   await expect(nextStep(staff).locator('.status-label')).toHaveText(/^Request to send/)
  81  |   await expect(staff.locator('.timeline-event h4', { hasText: `Information request drafted by ${doctor}’s agent (not sent)` })).toHaveCount(1)
  82  |   // "Ready" while a required item is missing: only after confirming it by name.
  83  |   await nextStep(staff).getByRole('button', { name: `Ready for ${doctor}` }).click()
  84  |   const missing = staff.getByRole('group', { name: 'Required items not yet verified' })
  85  |   await expect(missing).toContainText('Still missing: Thyroid ultrasound.')
  86  |   await expect(staff.getByRole('button', { name: 'Mark ready' })).toBeDisabled()
  87  |   await missing.getByRole('checkbox').check()
  88  |   await expect(staff.getByRole('button', { name: 'Mark ready' })).toBeEnabled()
  89  |   await nextStep(staff).getByRole('button', { name: 'Cancel' }).click()
  90  |   // Staff see what is on, read-only.
  91  |   await staff.goto(READINESS)
  92  |   await expect(staff.getByText(`Only ${doctor} can change this.`).first()).toBeVisible()
  93  |   await expect(staff.locator('.pilot-capability', { hasText: 'Draft missing-information requests' })).toContainText(`Last changed by ${doctor}`)
  94  |   await expect(staff.locator('.pilot-capability', { hasText: 'Draft missing-information requests' }).locator('.pilot-capability-state')).toHaveText('On')
  95  |   await expect(staff.locator('.pilot-readiness').getByRole('button')).toHaveCount(0)
  96  | 
  97  |   // A serious "this was wrong" returns drafting to shadow and says so on Home.
  98  |   await openReferral(physician, rid)
  99  |   await physician.locator('.pilot-request').getByRole('button', { name: /Flag this draft as wrong/ }).click()
  100 |   await physician.getByLabel('What was wrong? (optional)').fill('Asked for the wrong study (E2E)')
  101 |   await physician.getByLabel(/Serious — return drafting to shadow now/).check()
  102 |   await physician.getByRole('button', { name: 'Flag it' }).click()
  103 |   await expect(physician.getByText('Flagged as serious — drafting went back to shadow.')).toBeVisible()
  104 |   await physician.goto('/me/home')
  105 |   // UX rehaul: each Needs-you row has Later + its action; check the item itself is listed on Home.
  106 |   await expect(physician.getByRole('region', { name: 'Needs you' }).getByText('Draft missing-information requests went back to shadow').first()).toBeVisible()
  107 |   await physician.goto(READINESS)
> 108 |   await expect(drafting.locator('.pilot-capability-state')).toHaveText('Shadow')
      |                                                             ^ Error: expect(locator).toHaveText(expected) failed
  109 |   await expect(drafting).toContainText('A serious “this was wrong” flag is unresolved')
  110 | 
  111 |   // Resolve, turn it back on, then pause everything in one action.
  112 |   // Resolving takes a note (what the physician found).
  113 |   await drafting.getByRole('button', { name: 'Resolve…' }).click()
  114 |   await expect(drafting.getByRole('button', { name: 'Resolve flag' })).toBeDisabled()
  115 |   await drafting.getByLabel('What did you find?').fill('Rule asked for the wrong study; fixed (E2E)')
  116 |   await drafting.getByRole('button', { name: 'Resolve flag' }).click()
  117 |   await expect(drafting).toContainText('Resolved: “Rule asked for the wrong study; fixed (E2E)”')
  118 |   await drafting.getByRole('button', { name: 'Turn on' }).click()
  119 |   await drafting.getByRole('group', { name: 'Turn on Draft missing-information requests' }).getByRole('button', { name: 'Turn on' }).click()
  120 |   await expect(drafting.locator('.pilot-capability-state')).toHaveText('On')
  121 |   await physician.getByRole('button', { name: 'Pause everything' }).click()
  122 |   await expect(drafting.locator('.pilot-capability-state')).toHaveText('Shadow')
  123 |   await expect(physician.locator('.pilot-readiness-status')).not.toContainText('Partly active')
  124 | })
  125 | 
```