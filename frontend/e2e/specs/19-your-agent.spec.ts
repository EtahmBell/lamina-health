/* Your agent and menu (branch ux-agent, design_references/agent_mockups 04-11): Home's Review opens a
 * pop-up with the same Next step card; the account menu holds five things and Settings is one pop-up;
 * a rule edit makes a new version while past triage keeps citing the old one; Capabilities keeps On
 * locked until it is earned; the public agent answers only from what is shared. Synthetic data only. */
import { expect, nextStep, openReferral, test } from '../support/fixtures.ts'

test('Home: Review opens a pop-up over Home with the same Next step card; a decision pop-up replaces it, then returns', async ({ as }) => {
  const physician = await as('physician')
  await physician.goto('/me/home')
  const row = physician.locator('.calm-rows .calm-row').filter({ has: physician.getByRole('button', { name: /^Review: / }) }).first()
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: /^Review: / }).click()
  await expect(physician).toHaveURL(/\/me\/home/)
  const popup = physician.getByRole('dialog', { name: /, next step$/ })
  await expect(popup).toBeVisible()
  await expect(popup.locator('.calm-dialog-sub')).toContainText(/ · from .* · received /)
  await expect(popup.locator('.ref-next-card')).toBeVisible()
  await expect(popup).toContainText('Reason for referral')
  await expect(popup.getByRole('link', { name: /full referral →$/ })).toBeVisible()
  expect(await popup.locator('.review-facts li').count()).toBeLessThanOrEqual(3)
  // A decision pop-up replaces it (never nested) and returns to it on Cancel.
  const decide = popup.getByRole('button', { name: /^(Accept|Redirect|Decline)$/ }).first()
  if (await decide.count()) {
    await decide.click()
    const decision = physician.getByRole('dialog', { name: /(Accept|Redirect|Decline) .*referral/ })
    await expect(decision).toBeVisible()
    await expect(physician.getByRole('dialog')).toHaveCount(1)
    await decision.getByRole('button', { name: 'Cancel' }).click()
    await expect(physician.getByRole('dialog', { name: /, next step$/ })).toBeVisible()
  }
  await physician.keyboard.press('Escape')
  await expect(physician.getByRole('dialog')).toHaveCount(0)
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
  await expect(physician.getByText(/^Off: does nothing\. Shadow: works quietly so you can compare\./)).toBeVisible()
  await expect(physician.locator('table')).toHaveCount(0)
  const triage = physician.getByRole('region', { name: 'Suggest a triage for each referral' })
  const triageModes = triage.getByRole('group', { name: /: mode$/ })
  await expect(triageModes.getByRole('button', { name: 'Shadow' })).toHaveAttribute('aria-pressed', 'true')
  await expect(triageModes.getByRole('button', { name: 'On' })).toBeDisabled()
  await expect(triage).toContainText('On isn’t available in the pilot yet')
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

test('Overview: the dots, summary and "See where" share one row; "Referrals you take" sits right under the rest, first load and revisit; the hint focuses the ask bar', async ({ as }) => {
  const physician = await as('physician')
  await physician.setViewportSize({ width: 1440, height: 900 })
  await physician.goto('/me/agent')
  const heading = physician.getByRole('heading', { name: 'Referrals you take' })
  await expect(heading).toBeVisible()
  // The dots row appears once there are decisions to compare (it depends on what earlier specs did).
  const hasRow = async () => (await physician.locator('.agent-learning-row').count()) > 0
  const check = async () => {
    const row = physician.locator('.agent-learning-row')
    if (await hasRow()) await checkRow(row)
    await checkGap()
  }
  const checkRow = async (row: ReturnType<typeof physician.locator>) => {
    const parts = [row.locator('.agent-dots'), row.locator('.agent-learning-summary'), row.getByRole('button', { name: 'See where' })]
    const boxes = await Promise.all(parts.map(async (part) => { await expect(part).toBeVisible(); return (await part.boundingBox())! }))
    const middle = (box: { y: number; height: number }) => box.y + box.height / 2
    for (const box of boxes.slice(1)) expect(Math.abs(middle(box) - middle(boxes[0])), 'one row, centred').toBeLessThan(12)
    expect(boxes[1].x).toBeGreaterThan(boxes[0].x + boxes[0].width - 1)
    expect(boxes[2].x).toBeGreaterThan(boxes[1].x + boxes[1].width - 1)
  }
  const checkGap = async () => {
    // No gap: measured in one go (sections load at different moments), polled until the layout settles.
    const gaps = () => physician.evaluate(() => {
      const box = (selector: string) => { const all = document.querySelectorAll(selector); return all.length ? all[all.length - 1].getBoundingClientRect() : undefined }
      const head = box('.agent-types-head'), list = box('.agent-v2-rows'), above = box('.agent-waiting, .agent-hint')
      if (!head || !list || !above) return null
      return { head: Math.round(head.height), under: Math.round(list.top - head.bottom), before: Math.round(head.top - above.bottom) }
    })
    const settled = async () => {
      const g = await gaps()
      return g && g.head < 48 && g.under < 24 && g.before < 80 ? 'ok' : JSON.stringify(g)
    }
    await expect.poll(settled, { message: 'heading one line, list right under it, no empty band before it' }).toBe('ok')
    // With the heading in view, its first row is in view too (no band between them). How far down the page
    // the section starts depends on what earlier specs left waiting and on the v3 Reading size.
    await physician.locator('.agent-types-head').last().evaluate((node) => node.scrollIntoView({ block: 'start' }))
    await expect(physician.locator('.agent-v2-rows > li').first()).toBeInViewport({ ratio: 0.5 })
  }
  await check()
  // A revisit (another tab and back) lays out the same.
  await physician.getByRole('navigation', { name: 'Your agent' }).getByRole('link', { name: 'Rules' }).click()
  await expect(physician.getByRole('searchbox', { name: 'Search rules' })).toBeVisible()
  await physician.getByRole('navigation', { name: 'Your agent' }).getByRole('link', { name: 'Overview' }).click()
  await expect(heading).toBeVisible()
  await check()
  // The teaching hint: one quiet line above "Waiting for you"; it focuses the ask bar (nothing is sent).
  const hint = physician.getByRole('button', { name: 'You can teach your agent a rule any time: just write it in the box below.' })
  await expect(hint).toBeVisible()
  await hint.click()
  await expect(physician.getByRole('textbox', { name: 'Ask Lamina' })).toBeFocused()
  // Staff see the suggest line instead.
  const staff = await as('staff')
  await staff.goto('/me/agent')
  await expect(staff.getByRole('button', { name: /^Suggest a change to .+’s agent in the box below\.$/ })).toBeVisible()
  await expect(staff.getByText('You can teach your agent a rule any time', { exact: false })).toHaveCount(0)
})
