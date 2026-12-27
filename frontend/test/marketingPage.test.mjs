import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { submitEarlyAccess, validateEarlyAccess } from '../src/marketing/marketingForm.ts'
import { resolvePilotRoute } from '../src/pilotState.ts'

const page = readFileSync(new URL('../src/marketing/MarketingPage.tsx', import.meta.url), 'utf8')

test('pilot root is marketing while authenticated and public product routes stay intact', () => {
  assert.deepEqual(resolvePilotRoute('/'), { kind: 'marketing' })
  assert.deepEqual(resolvePilotRoute('/me/home'), { kind: 'home' })
  assert.deepEqual(resolvePilotRoute('/p/dr-chen'), { kind: 'public_profile', slug: 'dr-chen' })
  assert.deepEqual(resolvePilotRoute('/p/dr-chen/refer'), { kind: 'public_refer', slug: 'dr-chen' })
  assert.match(page, /if \(!loading && user\) navigate\(pilotPaths\.home\)/)
})

test('navigation and calls to action use requested sections and existing sign-in', () => {
  for (const anchor of ['#overview', '#how-it-works', '#referrals', '#vision', '#early-access']) assert.ok(page.includes(anchor), anchor)
  assert.match(page, /signInPath\(pilotPaths\.home\)/)
  assert.equal((page.match(/href="#early-access"/g) ?? []).length, 2)
})

test('early-access validation requires core fields and accepts optional fields', () => {
  const empty = validateEarlyAccess({ fullName: '', email: '', role: '', specialty: '', organization: '', referralVolume: '', goals: '' })
  assert.deepEqual(Object.keys(empty), ['fullName', 'email', 'role', 'specialty', 'organization'])
  assert.equal(validateEarlyAccess({ fullName: 'Elizabeth Chen', email: 'bad', role: 'Physician', specialty: 'Vascular Surgery', organization: 'Chen Vascular', referralVolume: '', goals: '' }).email, 'Enter a valid work email.')
  assert.deepEqual(validateEarlyAccess({ fullName: 'Elizabeth Chen', email: 'echen@example.com', role: 'Physician', specialty: 'Vascular Surgery', organization: 'Chen Vascular', referralVolume: '', goals: '' }), {})
})

test('capability status and unavailable submission are stated honestly', async () => {
  assert.match(page, /Pilot capability/)
  assert.match(page, /In development/)
  assert.match(page, /submissions are not connected yet/)
  assert.match(page, /has not been sent or stored/)
  assert.match(page, /Please do not include patient information/)
  assert.doesNotMatch(page, /localStorage|HIPAA|SOC 2|automated scheduling/)
  assert.deepEqual(await submitEarlyAccess({ fullName: 'Elizabeth Chen', email: 'echen@example.com', role: 'Physician', specialty: 'Vascular Surgery', organization: 'Chen Vascular', referralVolume: '', goals: '' }), { ok: false, reason: 'not_configured' })
})
