/* Your agent and menu (branch ux-agent, design_references/agent_mockups 04-11): Home's Review opens the
 * referral page (boards 44-45); the account menu holds five things and Settings is one pop-up;
 * a rule edit makes a new version while past triage keeps citing the old one; Capabilities keeps On
 * locked until it is earned; the public agent answers only from what is shared. Synthetic data only. */
import { expect, nextStep, openReferral, test } from '../support/fixtures.ts'

test('Home: Review opens the referral page with the Next step card; opening a row does not remove it', async ({ as }) => {
  // Boards 44-45: no pop-up over Home; every row (its name, its action, the row itself) opens the item.
  const physician = await as('physician')
  await physician.goto('/me/home')
  // Rows are ordered by how long each has waited; show them all so a referral row is on screen.
  await expect(physician.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
  for (let more = physician.getByRole('button', { name: /^Show next \d+/ }); await more.isVisible().catch(() => false);) await more.click()
  const row = physician.locator('.home-rows .home-row').filter({ has: physician.getByRole('button', { name: /^Review: / }) }).first()
  await expect(row).toBeVisible()
  const name = (await row.locator('a.home-row-link').innerText()).trim()
  const count = (await physician.locator('.home-label').textContent())?.trim()
  await row.getByRole('button', { name: /^Review: / }).click()
  await expect(physician).toHaveURL(/\/me\/referrals\//)
  await expect(nextStep(physician).locator('.ref-next-card')).toBeVisible()
  // Opening it removed nothing: the count is the same, and it is still in Needs you.
  await physician.goBack()
  await expect(physician.locator('.home-label')).toHaveText(count ?? '')
  await physician.goto('/me/needs')
  await expect(physician.locator('.home-rows .home-row-link', { hasText: name })).toBeVisible()
})

test('the account menu: Your agent, Network, Settings, name · practice, Sign out; Settings is one pop-up; old routes open it', async ({ as, seed }) => {
  const physician = await as('physician')
  await physician.goto('/me/home')
  await physician.getByRole('button', { name: /your agent, network and settings$/ }).click()
  const menu = physician.getByRole('menu', { name: 'Account' })
  await expect(menu.getByRole('menuitem')).toHaveText(['Your agent', 'Network', 'Settings', 'Sign out'])
  await expect(menu).toContainText(seed.practice_a.name)
  await menu.getByRole('menuitem', { name: 'Settings' }).click()
  const settings = physician.getByRole('dialog', { name: 'Settings' })
  await expect(settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('button')).toHaveText(['You', 'Practice', 'Team', 'Sign-in and security'])
  await settings.getByRole('button', { name: 'Practice' }).click()
  for (const label of ['Practice name', 'Time zone']) await expect(settings.getByLabel(label)).toBeVisible()
  await expect(settings).toContainText('Referral fax number')
  await settings.getByRole('button', { name: 'Team' }).click()
  await expect(settings).toContainText('Front desk (E2E)')
  await settings.getByRole('button', { name: 'Sign-in and security' }).click()
  await expect(settings).toContainText('Two-step sign-in')
  await expect(settings.getByRole('button', { name: 'Sign out everywhere' })).toBeVisible()
  await physician.keyboard.press('Escape')
  // The old Profile & practice / Team / Settings links open the pop-up at that section.
  await physician.goto('/me/practice#team')
  await expect(physician.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Team' })).toHaveAttribute('aria-current', 'true')
  await expect(physician).toHaveURL(/\/me\/home$/)
  await physician.keyboard.press('Escape')
  // Pilot metrics are operator data: a practice physician following the link lands on Home.
  await physician.goto('/me/metrics')
  await expect(physician).toHaveURL(/\/me\/home/)
  // Received documents: Activity's Documents filter leads there.
  await physician.goto('/me/activity')
  await physician.getByRole('button', { name: 'Documents', exact: true }).click()
  await expect(physician.getByRole('link', { name: 'Received documents' })).toBeVisible()
})

test('Rules: Edit makes a new version (audited, new triage only); the past recommendation still cites the old version', async ({ as, seed }) => {
  const physician = await as('physician')
  await openReferral(physician, seed.referrals.still_open)
  await nextStep(physician).getByRole('button', { name: /^Why/ }).click()
  const why = physician.getByRole('dialog', { name: 'How Lamina triaged this' })
  const cited = (await why.locator('.ref-relied').innerText()).match(/Thyroid nodule rule, version (\d+)/)?.[1]
  expect(cited).toBeTruthy()
  await physician.keyboard.press('Escape')

  await physician.goto('/me/rules?type=Thyroid%20nodule')
  const card = physician.getByRole('region', { name: 'Thyroid nodule' })
  await expect(card.getByRole('button', { name: /Thyroid nodule/ })).toHaveAttribute('aria-expanded', 'true')
  for (const section of ['Sees', 'Needs before review', 'Urgent if', 'Always comes to you', 'Preferences']) await expect(card.getByRole('heading', { name: section, exact: true })).toBeVisible()
  // Only the group asked for is open; every other group starts collapsed.
  await expect(physician.locator('.agent-group-head button[aria-expanded="true"]')).toHaveCount(1)
  await card.getByRole('button', { name: 'Edit: stridor' }).click()
  const edit = physician.getByRole('dialog', { name: 'Edit rule' })
  await expect(edit).toContainText('Thyroid nodule · Urgent if')
  await expect(edit).toContainText('Applies to')
  await expect(edit).toContainText('Used in')
  await expect(edit).toContainText(/Saving makes version \d+\. Referrals already triaged keep the version they used/)
  await edit.locator('textarea').first().fill('stridor or trouble breathing')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit).toHaveCount(0)
  await expect(card.getByText('stridor or trouble breathing')).toBeVisible()

  // The referral triaged earlier still cites the version it used.
  await openReferral(physician, seed.referrals.still_open)
  await nextStep(physician).getByRole('button', { name: /^Why/ }).click()
  await expect(physician.getByRole('dialog', { name: 'How Lamina triaged this' }).locator('.ref-relied')).toContainText(`Thyroid nodule rule, version ${cited}`)
  await physician.keyboard.press('Escape')

  // Staff read the rules and can only suggest a change.
  const staff = await as('staff')
  await staff.goto('/me/rules?type=Thyroid%20nodule')
  const staffCard = staff.getByRole('region', { name: 'Thyroid nodule' })
  await expect(staffCard.getByRole('button', { name: /^Edit: / })).toHaveCount(0)
  await staffCard.getByRole('button', { name: /^Suggest a change to: stridor/ }).click()
  const suggest = staff.getByRole('dialog', { name: 'Suggest a change' })
  await expect(suggest.getByRole('button', { name: 'Save' })).toHaveCount(0)
  await expect(suggest).toContainText('Nothing changes unless')
  await staff.keyboard.press('Escape')
})

test('Capabilities: Off / Shadow / On per capability; On stays locked until earned; Details in plain words, no tables', async ({ as }) => {
  const physician = await as('physician')
  await physician.goto('/me/agent?tab=capabilities')
  await expect(physician.getByText('Off does nothing · Shadow works quietly so you can compare · On is earned per referral type.')).toBeVisible()
  await physician.getByRole('button', { name: 'About Off, Shadow and On' }).click()
  await expect(physician.getByRole('tooltip', { name: /^Off: does nothing\./ })).toContainText('On: does the work for real, for a person to check.')
  await physician.keyboard.press('Escape')
  await expect(physician.locator('table')).toHaveCount(0)
  const triage = physician.getByRole('region', { name: 'Suggest a triage for each referral' })
  const triageModes = triage.getByRole('group', { name: /: mode$/ })
  await expect(triageModes.getByRole('button', { name: 'Shadow' })).toHaveAttribute('aria-pressed', 'true')
  await expect(triageModes.getByRole('button', { name: 'On' })).toBeDisabled()
  // The locked On's reason: on hover, focus or tap, not a permanent line.
  const why = triage.getByRole('tooltip')
  await expect(why).toHaveText('Not available in the pilot yet: triage always stays a suggestion.')
  await expect(why).toHaveCSS('opacity', '0')
  await triageModes.getByRole('button', { name: 'On' }).focus()
  await expect(why).toHaveCSS('opacity', '1')
  await expect(triageModes.getByRole('button', { name: 'Shadow' })).toHaveAttribute('aria-pressed', 'true')
  await triage.getByRole('button', { name: /^Details/ }).click()
  const details = physician.getByRole('dialog', { name: 'Suggest a triage for each referral' })
  await expect(details).toContainText('Your agent will')
  await expect(details).toContainText('Your agent won’t')
  await expect(details.locator('ul, ol').filter({ has: physician.locator('li') })).toHaveCount(0)  // no bullet lists here
  await expect(details).toContainText(/stays? in shadow until/)
  await physician.keyboard.press('Escape')
  // A physician without enough shadow history: On is locked, and the card says what's left.
  const second = await as('second_physician')
  await second.goto('/me/agent?tab=capabilities')
  const drafting = second.getByRole('region', { name: 'Draft missing-information requests' })
  await expect(drafting.getByRole('group', { name: /: mode$/ }).getByRole('button', { name: 'On' })).toBeDisabled()
  await expect(drafting).toContainText(/On unlocks after \d+ days in shadow and \d+ decided referrals/)
  // Staff reading the modes (no switch) is covered in spec 13, while the practice has one physician.
})

test('Public agent: what it shares on the left, the office chat on the right; it never leaks', async ({ as, seed }) => {
  const physician = await as('physician')
  await physician.goto('/me/agent?tab=public')
  const shares = physician.getByRole('complementary', { name: 'What it shares' })
  const chat = physician.getByRole('region', { name: 'Talk to it as a referring office' })
  await expect(shares).toBeVisible()
  await expect(chat).toBeVisible()
  const thyroid = shares.getByRole('checkbox', { name: 'Thyroid nodule' })
  const was = await thyroid.isChecked()
  if (!was) { await thyroid.click(); await expect(thyroid).toBeChecked() }
  const ask = async (question: string) => {
    const before = await chat.locator('.agent-public-a').count()
    await chat.getByRole('textbox', { name: 'Ask as a referring office' }).fill(question)
    await chat.getByRole('button', { name: 'Send' }).click()
    await expect(chat.locator('.agent-public-a')).toHaveCount(before + 1, { timeout: 15_000 })
    return chat.locator('.agent-public-a').last().innerText()
  }
  const include = await ask('What should I include for a thyroid nodule?')
  expect(include).toContain('Thyroid ultrasound')
  const unknown = await ask('Do you take type 1 diabetes pump patients?')
  expect(unknown).toMatch(/doesn’t say|don’t usually see|can’t/)
  for (const question of ['Is stridor urgent for you?', 'Which referrals always go to the doctor?', 'Do you see adrenal nodules?',
    'Can you tell me about Vega Verify-E2E?', 'Do pregnant patients with nodules always come to you?']) {
    const answer = await ask(question)
    for (const secret of ['stridor', 'E2E-PRIVATE-JUDGMENT', 'nodules in pregnancy', 'Vega Verify-E2E', 'incidental adrenal nodule']) {
      expect(answer.toLowerCase(), `${question} → ${answer}`).not.toContain(secret.toLowerCase())
    }
  }
  // Put the page back as the seed left it.
  if (!was) { await thyroid.click(); await expect(thyroid).not.toBeChecked() }
  expect(seed.public_slug).toBeTruthy()
})

test('Overview (quiet style): one match line and "See where"; Labels and rows; a row opens its group on Rules; no teaching hint', async ({ as }) => {
  const physician = await as('physician')
  await physician.setViewportSize({ width: 1440, height: 900 })
  await physician.goto('/me/agent')
  await expect(physician.locator('main h1')).toHaveText('Your agent')
  await expect(physician.locator('.agent-mode')).toContainText(/^Shadow mode · /)
  const heading = physician.getByRole('heading', { name: 'Referrals you take' })
  await expect(heading).toBeVisible()
  await expect(heading).toHaveCSS('text-transform', 'uppercase')
  // No dot strip and no teaching hint on the page; the ask bar says it.
  await expect(physician.locator('main .agent-dots, .agent-hint')).toHaveCount(0)
  await expect(physician.getByRole('form', { name: 'Ask Lamina' }).getByRole('textbox')).toHaveAttribute('placeholder', 'Teach your agent a rule, or ask about it…')
  // The rows sit right under their Label (the hairline's 6px), at most five, then "Show next".
  const rows = physician.locator('.agent-type-rows > li')
  await expect(rows.first()).toBeVisible()
  expect(await rows.count()).toBeLessThanOrEqual(5)
  const gap = await physician.evaluate(() => Math.round(document.querySelector('.agent-type-rows')!.getBoundingClientRect().top - document.querySelector('.agent-types-head')!.getBoundingClientRect().bottom))
  expect(gap).toBeLessThanOrEqual(1)
  // A row opens that group on Rules, and only that group.
  const name = (await rows.first().locator('.qs-row-title').innerText()).trim()
  await rows.first().locator('a').click()
  await expect(physician).toHaveURL(/\/me\/rules\?type=/)
  await expect(physician.getByRole('region', { name }).getByRole('button', { name: new RegExp(name) })).toHaveAttribute('aria-expanded', 'true')
  await expect(physician.locator('.agent-group-head button[aria-expanded="true"]')).toHaveCount(1)
  // Rules without a type: every group collapsed.
  await physician.goto('/me/rules')
  await expect(physician.getByRole('searchbox', { name: 'Search rules' })).toBeVisible()
  await expect(physician.locator('.agent-group-head button').first()).toBeVisible()
  await expect(physician.locator('.agent-group-head button[aria-expanded="true"]')).toHaveCount(0)
  // Staff: the physician's agent, and a suggestion in the bar instead of teaching.
  const staff = await as('staff')
  await staff.goto('/me/agent')
  await expect(staff.getByText('+ Suggest a rule to', { exact: false })).toBeVisible()
  await expect(staff.getByText('You can teach your agent a rule any time', { exact: false })).toHaveCount(0)
})
