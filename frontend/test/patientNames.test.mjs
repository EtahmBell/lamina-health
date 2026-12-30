/* One display-only name tidy-up for every page that shows a patient name (src/quiet/names.ts). */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { displayNames, patientName } from '../src/quiet/names.ts'
import { displayNames as activityDisplayNames } from '../src/quiet/activity.ts'
import { rowText } from '../src/quiet/needs.ts'
import { firstName } from '../src/quiet/referralView.ts'
import { patientRows } from '../src/quiet/patients.ts'

const src = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('patientName tidies "SURNAME, GIVEN M" and leaves everything else as written', () => {
  assert.equal(patientName('WHITFIELD, DANA M'), 'Dana M. Whitfield')
  assert.equal(patientName('WHITFIELD, DANA M.'), 'Dana M. Whitfield')
  assert.equal(patientName('O’BRIEN, MARY-ANNE'), 'Mary-Anne O’Brien')
  assert.equal(patientName('VAN DYKE, ROSA'), 'Rosa Van Dyke')
  assert.equal(patientName('Dana Whitfield'), 'Dana Whitfield')
  assert.equal(patientName('Whitfield, Dana'), 'Whitfield, Dana')
  assert.equal(patientName(null), null)
  assert.equal(patientName(undefined), undefined)
  assert.equal(displayNames('Asked for CT, MRI and TSH'), 'Asked for CT, MRI and TSH')
  // Activity uses the same helper, not a copy.
  assert.equal(activityDisplayNames, displayNames)
})

test('Home and Needs you rows, first names and Patients search use the tidy name', () => {
  const voice = { physician: true, doctor: 'you' }
  const row = rowText({ kind: 'triage_uncertain', title: 'x', patient_name: 'WHITFIELD, DANA M' }, voice)
  assert.equal(row.name, 'Dana M. Whitfield')
  assert.equal(firstName('WHITFIELD, DANA M'), 'Dana')
  const [patient] = patientRows([{ id: 'r1', patient_id: 'p1', patient_name: 'WHITFIELD, DANA M', referral_type: 'Thyroid nodule', sender_name: 'Cha Family Medicine', status: 'needs_review', received_at: '2026-12-01T10:00:00Z', priority: 'routine' }])
  assert.ok(patient.search.includes('dana m. whitfield'), 'search matches the displayed name')
  assert.ok(patient.search.includes('whitfield, dana m'), 'and the stored one')
})

test('every page that shows a patient name goes through the one helper', () => {
  for (const [file, pattern] of [
    ['quiet/PatientsPage.tsx', /patientName\(lead\.patient_name\)/],
    ['quiet/PatientsPage.tsx', /patientName\(row\.lead\.patient_name\)/],
    ['quiet/HomePage.tsx', /patientName\(item\.patient_name\)/],
    ['quiet/needs.ts', /const patient = patientName\(/],
    ['quiet/ReferralPage.tsx', /<h1 className="page-frame-title" ref=\{titleRef\}>\{patientName\(referral\.patient\.name\)\}<\/h1>/],
    ['PilotIntake.tsx', /return frame\(patientName\(patient\.name\), </],
    ['quiet/ActivityPage.tsx', /import \{ displayNames \} from '\.\/names\.ts'/],
  ]) assert.match(src(file), pattern, file)
  // No second copy of the rule anywhere.
  assert.doesNotMatch(src('quiet/activity.ts'), /NOT_NAMES/)
})
