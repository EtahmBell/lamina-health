/* Type system + referral page v3 + Activity (design_references/referral_v3_mockups). Synthetic data only.
 *
 * - Every framed page (Home, Needs you, Patients, Activity, the referral page, the patient detail, the four
 *   Your agent tabs) and every quiet-scoped surface (`.qs-scope`: Settings, the public practice page and its
 *   in-app preview) uses only the quiet style's sizes (docs/QUIET_STYLE.md); every other pilot screen the five styles (Title 38/32, Heading 22,
 *   Reading 17, Interface 15, Small 13). Two families (Newsreader, Inter), weights 400/500, no italics; the
 *   only uppercase, letter-spaced text is a section Label (and the LAMINA wordmark). Measured from computed styles.
 * - The referral page: "On this page" on the left marks the section being read; a clinical-summary fact
 *   opens the packet pop-up at its page with its line highlighted; documents open the same pop-up.
 * - Activity: earlier rows ten at a time. Home: a patient's name opens their referral page. */
import type { Page } from '@playwright/test'
import { expect, openReferral, seedStep, test } from '../support/fixtures.ts'
import { seedState } from '../support/env.ts'

type Offence = { where: string; text: string; what: string }

/** Every visible element that renders its own text, checked against the five styles. */
async function typeOffences(page: Page, label: string): Promise<Offence[]> {
  const found = await page.evaluate(() => {
    const sizes = new Set(['38px', '32px', '22px', '17px', '15px', '13px'])
    // Home, quieter (boards 44-45, at the canvas's ~87%): Home's own scale, scoped to .home-quiet (narrative 19,
    // rows 15 and 12.5, Show next 13.5, the away line 13, the label and Urgent tag 11, footnote 11.5). Its "NEEDS YOU" label is the one deliberate uppercase.
    // The quiet style (docs/QUIET_STYLE.md) on every framed page -- Home, Needs you, Patients, Activity and the four
    // Your agent tabs -- and nothing else there: Title 36/30, Lead 19, Row title 15, Body 13.5, Tab and search 13,
    // Small 12.5, footnote 11.5, Label 11, Number 28. The top bar adds nav 13 and the avatar 12; the ask bar's input 14.
    const quietSizes = new Set(['36px', '30px', '28px', '19px', '15px', '13.5px', '13px', '12.5px', '11.5px', '11px'])
    const barSizes = new Set(['13px', '12px'])
    const askSizes = new Set(['14px'])
    const out: Array<{ where: string; text: string; what: string }> = []
    let checked = 0
    const describe = (node: Element) => `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ''}${Array.from(node.classList).slice(0, 3).map((c) => `.${c}`).join('')}`
    for (const node of Array.from(document.querySelectorAll("body *"))) {
      if (!(node instanceof HTMLElement) || node.closest('svg, .calm-wordmark, .brand .wordmark, .sr-only, [aria-hidden="true"]')) continue
      const own = Array.from(node.childNodes).filter((child) => child.nodeType === Node.TEXT_NODE).map((child) => child.textContent ?? '').join('').trim()
      const field = node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement
      if (!own && !field) continue
      const box = node.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) continue
      const style = getComputedStyle(node)
      if (style.visibility === 'hidden' || style.display === 'none') continue
      checked += 1
      // Framed pages, and the quiet-scoped surfaces outside a frame (Settings, the public practice page and its preview).
      // (The public page's own header and footer belong to it.)
      const framed = node.closest('.page-frame, .qs-scope, .public-shell') !== null
      const bar = node.closest('.calm-bar') !== null
      const ask = node.closest('.calm-askbar') !== null
      const label = node.closest('.home-quiet .home-label, .qs-label') !== null
      const problems = [
        (framed ? !quietSizes.has(style.fontSize) : !sizes.has(style.fontSize) && !(bar && barSizes.has(style.fontSize)) && !(ask && askSizes.has(style.fontSize))) && `size ${style.fontSize}`,
        !/^"?(Newsreader|Inter)/.test(style.fontFamily) && `family ${style.fontFamily.split(',')[0]}`,
        !['400', '500'].includes(style.fontWeight) && `weight ${style.fontWeight}`,
        style.textTransform !== 'none' && !label && `transform ${style.textTransform}`,
        !['normal', '0px'].includes(style.letterSpacing) && !label && `letter-spacing ${style.letterSpacing}`,
        style.fontStyle !== 'normal' && `style ${style.fontStyle}`,
      ].filter(Boolean)
      if (problems.length) out.push({ where: describe(node), text: (own || (node as HTMLInputElement).value || (node as HTMLInputElement).placeholder || '').slice(0, 40), what: problems.join(', ') })
    }
    return { out, checked }
  })
  // The audit must have looked at the screen: a blank or still-loading page proves nothing.
  expect(found.checked, `${label}: text elements checked`).toBeGreaterThan(8)
  return found.out.map((item) => ({ ...item, where: `${label}: ${item.where}` }))
}

const settle = async (page: Page) => { await expect(page.locator('main').first()).toBeVisible(); await page.waitForTimeout(900) }

test('every pilot screen uses only the five type styles', async ({ as, seed }) => {
  test.setTimeout(240_000)
  seedStep('referral-page-scenarios')
  const physician = await as('physician')
  await physician.setViewportSize({ width: 1440, height: 900 })
  const offences: Offence[] = []
  const visit = async (page: Page, path: string, label: string, ready: () => Promise<unknown> = () => settle(page)) => {
    await page.goto(path); await ready(); offences.push(...await typeOffences(page, label))
  }
  await visit(physician, '/me/home', 'Home')
  await visit(physician, '/me/needs', 'Needs you (all)', () => expect(physician.locator('.home-rows .home-row').first()).toBeVisible())
  await visit(physician, '/me/patients', 'Patients')
  await visit(physician, '/me/activity', 'Activity', () => expect(physician.getByRole('heading', { name: 'Today' })).toBeVisible())
  await openReferral(physician, seedState().referrals.packet!)
  await physician.waitForTimeout(900)
  offences.push(...await typeOffences(physician, 'Referral'))
  await physician.locator('#ref-clinical').getByRole('button', { name: 'View packet' }).click()
  await expect(physician.locator('.packet-page')).toBeVisible()
  offences.push(...await typeOffences(physician, 'Referral · packet'))
  await physician.keyboard.press('Escape')
  // The "Correct it" pop-up, while a conflict is still open (spec 06 resolves the seeded ones in a full run).
  for (const id of [seed.referrals.conflict_keep, seed.referrals.conflict_apply]) {
    await openReferral(physician, id)
    const correct = physician.locator('.ns-conflict').getByRole('button', { name: 'Correct it', exact: true })
    if (await correct.count() === 0) continue
    await correct.click()
    await expect(physician.getByRole('dialog', { name: /^Correct the visit type for / })).toBeVisible()
    offences.push(...await typeOffences(physician, 'Referral · Correct it'))
    await physician.keyboard.press('Escape')
    break
  }
  await visit(physician, '/me/agent', 'Your agent · Overview', () => expect(physician.getByText('Referrals you take').first()).toBeVisible())
  await visit(physician, '/me/rules?type=Thyroid%20nodule', 'Your agent · Rules', () => expect(physician.getByRole('region', { name: 'Thyroid nodule' }).getByRole('heading', { name: 'Sees', exact: true })).toBeVisible())
  await visit(physician, '/me/rules', 'Your agent · Rules (collapsed)', () => expect(physician.getByRole('searchbox', { name: 'Search rules' })).toBeVisible())
  await visit(physician, '/me/agent?tab=capabilities', 'Your agent · Capabilities', () => expect(physician.getByText(/^Off does nothing/).first()).toBeVisible())
  await visit(physician, '/me/agent?tab=public', 'Your agent · Public', () => expect(physician.getByText('Talk to it as a referring office').first()).toBeVisible())
  await visit(physician, '/me/network', 'Colleagues', () => expect(physician.locator('.colleagues-colleague').first()).toBeVisible())
  // The patient detail, opened from the referral's Contacts.
  await openReferral(physician, seedState().referrals.packet!)
  await physician.locator('#ref-contacts').getByRole('link', { name: 'Patient record' }).click()
  await expect(physician.locator('.patient-referrals')).toBeVisible()
  offences.push(...await typeOffences(physician, 'Patient detail'))
  await visit(physician, '/me/practice', 'Settings', () => expect(physician.getByRole('dialog', { name: 'Settings' })).toBeVisible())
  for (const section of ['Practice', 'Team', 'Sign-in and security']) {
    await physician.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: section }).click()
    await physician.waitForTimeout(300)
    offences.push(...await typeOffences(physician, `Settings · ${section}`))
  }
  const staff = await as('staff')
  await staff.setViewportSize({ width: 1440, height: 900 })
  await visit(staff, '/me/home', 'Staff · Home')
  await openReferral(staff, seedState().referrals.partial!)
  await staff.waitForTimeout(900)
  offences.push(...await typeOffences(staff, 'Staff · Referral'))
  const office = await as('office')
  await visit(office, `/p/${seed.public_slug}`, 'Public practice page', () => expect(office.locator('.public-quiet h1')).toBeVisible())
  await visit(office, '/claim/sign-in?return=%2Fme%2Fhome', 'Sign-in', () => expect(office.getByLabel('Email')).toBeVisible())
  await visit(office, '/claim/sign-up?return=%2Fme%2Fhome', 'Request access', () => expect(office.getByRole('heading', { level: 1 })).toBeVisible())
  expect(offences, offences.map((item) => `${item.where} “${item.text}”: ${item.what}`).join('\n')).toEqual([])
})

test('phones: the title is 30 px, the quiet sizes hold, and "On this page" is hidden', async ({ as }) => {
  seedStep('referral-page-scenarios')
  const physician = await as('physician')
  await physician.setViewportSize({ width: 390, height: 844 })
  await openReferral(physician, seedState().referrals.packet!)
  await physician.waitForTimeout(900)
  await expect(physician.locator('h1.page-frame-title')).toHaveCSS('font-size', '30px')
  expect(await typeOffences(physician, 'Referral (phone)')).toEqual([])
  // Under 1180 px "On this page" hides; the page never scrolls sideways.
  const overflow = await physician.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])
  expect(overflow[0], 'no horizontal page overflow').toBeLessThanOrEqual(overflow[1])
  await expect(physician.getByRole('navigation', { name: 'On this page' })).toBeHidden()
  await physician.setViewportSize({ width: 1440, height: 900 })
})

test('On this page: a sticky list on the left marks the section being read as the page scrolls', async ({ as }) => {
  seedStep('referral-page-scenarios')
  const physician = await as('physician')
  await physician.setViewportSize({ width: 1440, height: 900 })
  await openReferral(physician, seedState().referrals.packet!)
  const nav = physician.getByRole('navigation', { name: 'On this page' })
  await expect(nav.getByRole('link')).toHaveText(['Reason', 'Clinical summary', 'Checklist', 'Requests', 'Documents', 'Contacts', 'History'])
  await expect(nav.getByRole('link', { name: 'Reason' })).toHaveAttribute('aria-current', 'true')
  // Board 46: the list in the left margin ending 40 px before the 600 px body; the decision 240 px, 40 px right of it.
  const [list, sections, card] = await Promise.all([nav.boundingBox(), physician.locator('.ref-sections').boundingBox(), physician.locator('aside.ref-next').boundingBox()])
  expect(Math.round(sections!.width)).toBe(600)
  expect(Math.round(card!.width)).toBe(240)
  expect(Math.round(sections!.x - (list!.x + list!.width))).toBe(40)
  expect(Math.round(card!.x - (sections!.x + sections!.width))).toBe(40)
  // The decision starts level with the reason; the left column (referral follow-ups) is one sticky block from the
  // title's height: "← Patients", the name's place, then "On this page", at one x.
  const reason = await physician.locator('.ref-reason').boundingBox()
  expect(Math.abs(card!.y - reason!.y)).toBeLessThanOrEqual(8)
  const [back, title] = await Promise.all([physician.locator('.ref-rail-back').boundingBox(), physician.locator('h1.page-frame-title').boundingBox()])
  expect(Math.abs(back!.y - title!.y)).toBeLessThanOrEqual(12)
  expect(list!.y).toBeGreaterThan(back!.y)
  expect(Math.abs(back!.x - list!.x)).toBeLessThanOrEqual(1)
  // Scrolling moves the dot; the list stays in view.
  // (A section near the end can't reach the top: at the bottom of the page the last section is marked.)
  await physician.locator('#ref-clinical').evaluate((node) => node.scrollIntoView({ block: 'start' }))
  await expect(nav.getByRole('link', { name: 'Clinical summary' })).toHaveAttribute('aria-current', 'true')
  await expect(nav.getByRole('link', { name: 'Reason' })).not.toHaveAttribute('aria-current', 'true')
  await expect(nav).toBeInViewport()
  // A click jumps there, marks it, tints it and focuses it.
  await nav.getByRole('link', { name: 'Checklist' }).click()
  await expect(nav.getByRole('link', { name: 'Checklist' })).toHaveAttribute('aria-current', 'true')
  await expect(physician.locator('#ref-checklist')).toHaveClass(/ref-flash/)
  await expect(physician.locator('#ref-checklist')).toBeFocused()
  await expect(physician.locator('#ref-checklist h2')).toBeInViewport()
  // No old tab row above the sections.
  await expect(physician.locator('.ref-sections > nav')).toHaveCount(0)
  // Under 1180 px: "On this page" hides and the decision moves into the body, under the header; the body stays 600 px.
  await physician.setViewportSize({ width: 1100, height: 800 })
  await physician.locator('.calm-scroll').evaluate((node) => node.scrollTo({ top: 0 }))
  await expect(nav).toBeHidden()
  const [column, aside, head] = await Promise.all([physician.locator('.ref-sections').boundingBox(), physician.locator('aside.ref-next').boundingBox(), physician.locator('.ref-head').boundingBox()])
  expect(Math.round(column!.width)).toBe(600)
  expect(Math.round(aside!.x)).toBe(Math.round(column!.x))
  expect(aside!.y).toBeGreaterThanOrEqual(head!.y + head!.height - 1)
  expect(aside!.y + aside!.height).toBeLessThanOrEqual(column!.y + 1)
  // Nothing on the referral page is wider than the window.
  const wide = await physician.evaluate(() => Array.from(document.querySelectorAll('main.ref-main *'))
    .filter((node) => node.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
    .slice(0, 6).map((node) => `${node.tagName.toLowerCase()}.${Array.from(node.classList).join('.')} → ${Math.round(node.getBoundingClientRect().right)}`))
  expect(wide, 'nothing on the page wider than the window').toEqual([])
  await physician.setViewportSize({ width: 1440, height: 900 })
})

test('the packet pop-up opens at a fact’s page with its line highlighted; documents open it too', async ({ as }) => {
  seedStep('referral-page-scenarios')
  const physician = await as('physician')
  await physician.setViewportSize({ width: 1440, height: 900 })
  await openReferral(physician, seedState().referrals.packet!)
  const clinical = physician.locator('#ref-clinical')
  await expect(clinical.locator('.ref-page-chip')).toHaveCount(0)
  await expect(clinical.getByRole('button', { name: 'View packet' })).toBeVisible()
  // A fact on page 2 (the Treatment row) opens page 2 with its own line highlighted.
  await clinical.getByRole('button', { name: /^Treatment: .*Lisinopril 10 mg, daily\. Show page 2 of / }).click()
  const dialog = physician.getByRole('dialog')
  await expect(dialog.getByRole('tab', { name: 'Page 2' })).toHaveAttribute('aria-selected', 'true')
  await expect(dialog.locator('.packet-line.on')).toHaveCount(1)
  await expect(dialog.locator('.packet-line.on')).toContainText('Lisinopril 10 mg')
  await expect(dialog.locator('.packet-line.on')).toBeInViewport()
  await expect(dialog).toContainText(/Highlighted: the line behind “Calcium 600 mg with vitamin D, daily” in the clinical summary\./)
  // Page tabs switch pages; the highlight belongs to its page.
  await dialog.getByRole('tab', { name: 'Page 1' }).click()
  await expect(dialog.getByRole('tab', { name: 'Page 1' })).toHaveAttribute('aria-selected', 'true')
  await expect(dialog.locator('.packet-line.on')).toHaveCount(0)
  await expect(dialog).toContainText('is on page 2')
  await physician.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  // Documents: one row each (name, "4 pages · uploaded Dec 28", View), opening the same pop-up at page 1.
  const row = physician.locator('#ref-documents .ref-doc-row').first()
  await expect(row.locator('.ref-doc-meta')).toHaveText(/^\d+ pages? · (faxed|emailed|uploaded) [A-Z][a-z]{2} \d+/)
  await expect(row.locator('.ref-doc-view')).toHaveText('View')
  await row.click()
  await expect(physician.getByRole('dialog').locator('.packet-page')).toBeVisible()
  await expect(physician.getByRole('dialog').getByRole('tab', { name: 'Page 1' })).toHaveAttribute('aria-selected', 'true')
  await physician.keyboard.press('Escape')
  // Help text sits behind a "?" with an accessible label; no subtitles under headings.
  await expect(physician.locator('.ref-section-head + .ref-sub')).toHaveCount(0)
  await physician.locator('#ref-checklist').getByRole('button', { name: /^About checklist: What your rule for/ }).click()
  await expect(physician.locator('#ref-checklist').getByRole('tooltip')).toContainText('Each item shows who sent and verified it.')
  await physician.keyboard.press('Escape')
  await expect(physician.locator('#ref-checklist').getByRole('tooltip')).toHaveCount(0)
})

test('Activity: ten rows at a time, then “Show next 10”; the four numbers share one top line; the footnote is behind the “?”', async ({ as }) => {
  const physician = await as('physician')
  await physician.goto('/me/activity')
  await expect(physician.getByRole('heading', { name: 'Today' })).toBeVisible()
  await expect(physician.locator('.calm-footer, .calm-footer-links')).toHaveCount(0)
  await physician.locator('main .calm-title-row').getByRole('button', { name: /true stage/ }).click()
  await expect(physician.getByRole('tooltip')).toContainText('Bookings and orders live in your own systems.')
  await physician.keyboard.press('Escape')
  // The four numbers: labels under them, the numbers top-aligned on one line (a two-line label never moves its number).
  // (Measured once the page's fade-in has settled: mid-animation the first number can sit a pixel off.)
  const numberTops = () => physician.locator('.activity-numbers dd').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)))
  await expect.poll(async () => new Set(await numberTops()).size, { timeout: 5_000 }).toBe(1)
  expect(await numberTops()).toHaveLength(4)
  for (const label of await physician.locator('.activity-numbers dt').allInnerTexts()) expect(label).toMatch(/^(triaged|requests? sent|repl(y|ies)|to scheduling)$/)
  const earlier = physician.locator('section[aria-labelledby="activity-earlier"]')
  if (await earlier.count() === 0) return // a fresh run can have nothing before today
  const total = Number(await earlier.locator('.activity-count').innerText())
  await expect(earlier.locator('.activity-log li')).toHaveCount(Math.min(10, total))
  if (total > 10) {
    await earlier.getByRole('button', { name: /^Show next \d+$/ }).click()
    await expect(earlier.locator('.activity-log li')).toHaveCount(Math.min(20, total))
  }
})

test('Home: a patient’s name opens their referral page', async ({ as }) => {
  const physician = await as('physician')
  await physician.goto('/me/home')
  await expect(physician.locator('.home-rows .home-row').first()).toBeVisible({ timeout: 30_000 })
  for (let more = physician.getByRole('button', { name: /^Show next \d+/ }); await more.isVisible().catch(() => false);) await more.click()
  const row = physician.locator('.home-rows .home-row').filter({ has: physician.getByRole('button', { name: /^Review: / }) }).first()
  await expect(row).toBeVisible()
  const name = (await row.locator('a.home-row-link').innerText()).trim()
  await row.getByRole('link', { name }).click()
  await expect(physician).toHaveURL(/\/me\/referrals\//)
  await expect(physician.locator('h1.page-frame-title')).toHaveText(name)
})
