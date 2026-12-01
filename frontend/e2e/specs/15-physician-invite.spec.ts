/* Accounts and access: a second physician joins practice A by invitation. They set up two-step
 * sign-in, confirm their OWN identity (a fictional NPI), wait for the Lamina operator's approval,
 * then sign in to their own agent -- not as an admin. Runs last: it adds a physician to practice A. */
import { createAccountFromInvitation, invite, setUpTwoStep } from '../support/access.ts'
import { accountEvents, expect, seedStep, test } from '../support/fixtures.ts'

const PRACTICE = 'Northfield Endocrinology (E2E)'
const INVITED_NPI = '1234567810' // Dr. Riley Newcomb (fictional directory in scripts/dev_pilot_server.py)

test('second physician: invited, accepts, sets up MFA, confirms their own NPI, then opens their own agent', async ({ as, invitee }) => {
  const admin = await as('physician')
  const newcomer = await invitee('physician')
  const path = await invite(admin, newcomer.email, 'Physician', 'Dr. Newcomb (E2E)')
  // ux-agent: pending invitations are listed in Settings → Team.
  await admin.goto('/me/practice#team')
  await expect(admin.locator('.settings-list > li', { hasText: newcomer.email })).toContainText('Invited as a physician')
  await admin.keyboard.press('Escape')

  await createAccountFromInvitation(newcomer, path)
  const page = newcomer.page
  await expect(page.getByRole('heading', { name: `Join ${PRACTICE}` })).toBeVisible()
  await expect(page.getByText('confirm your own professional profile (NPI) — only you can')).toBeVisible()
  await page.getByRole('button', { name: 'Accept invitation' }).click()
  await setUpTwoStep(page)

  // Their own identity: the invitation names the practice; the NPI is theirs to confirm.
  await expect(page.getByRole('note')).toContainText(`You’re joining ${PRACTICE} as a physician`)
  await page.getByLabel('Your individual NPI').fill(INVITED_NPI)
  await page.getByRole('button', { name: 'Find my record' }).click()
  await expect(page.getByRole('heading', { name: 'Is this you?' })).toBeVisible()
  await page.getByRole('button', { name: 'Yes, this is me' }).click()

  // Joined (non-admin), waiting for the Lamina pilot approval of a new physician identity.
  await expect(page.getByRole('heading', { name: `${PRACTICE} is awaiting approval` })).toBeVisible()
  await expect(page.getByText('You’ve joined this practice and confirmed your professional profile.')).toBeVisible()
  seedStep('approve-invited-physician') // the operator approves, through the real internal API
  await page.getByRole('button', { name: 'Check status again' }).click()

  // First sign-in: their own agent (still to be set up), as a physician who is not an admin.
  // UX rehaul: their own agent is in the avatar menu ("Your agent"), not a sidebar item.
  await expect(page.getByRole('navigation', { name: 'Primary' }).first().getByRole('link', { name: 'Home' })).toBeVisible()
  await page.getByRole('button', { name: /your agent, network and settings$/ }).click()
  await expect(page.getByRole('menuitem', { name: 'Your agent' })).toBeVisible()
  // ux-agent: the menu holds the name · practice; the role is in Settings → You.
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('button', { name: 'You' }).click()
  await expect(settings).toContainText('Physician')
  await expect(settings).not.toContainText('practice admin')
  // Not an admin: Practice is read-only and Team has no invitations.
  await settings.getByRole('button', { name: 'Practice' }).click()
  await expect(settings).toContainText('A practice admin changes these.')
  await settings.getByRole('button', { name: 'Team' }).click()
  await expect(settings.getByRole('form', { name: 'Invite someone' })).toHaveCount(0)
  await expect(settings.locator('.settings-list > li', { hasText: '· you' })).toContainText('Physician')
  await expect(settings.locator('.settings-list > li', { hasText: '· you' })).not.toContainText('admin')
  await page.keyboard.press('Escape')
  // Their own agent and lifecycle: not the admin's agent (which is already in shadow mode).
  await page.goto('/me/agent')
  await expect(page.locator('main')).toContainText('Finish telling your agent how you practise.')
  await expect(page.getByRole('link', { name: 'Continue setup →' })).toBeVisible()

  // The admin sees the new physician on the team; the audit trail has every step.
  await admin.goto('/me/practice#team')
  await expect(admin.locator('.settings-list > li', { hasText: 'Dr. Newcomb (E2E)' })).toContainText('Physician')
  const types = accountEvents().map((event) => event.type)
  for (const type of ['physician_invited', 'physician_invitation_accepted', 'physician_joined']) expect(types).toContain(type)
})
