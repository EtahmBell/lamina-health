/* UX follow-up: possible-duplicate flags on the Patients list (quiet), and the practice time zone setting. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => readFileSync(path, 'utf8').replaceAll(String.fromCharCode(13), '')

test('a patient row carries a quiet "Possible duplicate" marker from the same suggestion as the record', () => {
  const patients = read('src/quiet/PatientsPage.tsx')
  assert.match(patients, /const duplicate = lead\.possible_duplicate/)
  assert.match(patients, /\{duplicate && <DuplicateTag reasons=\{duplicate\.reasons\} \/>\}/)
  assert.match(patients, /<span className=\{`calm-tag \$\{phone \? 'calm-only-phone' : 'calm-only-wide'\}`\}[^>]*>Possible duplicate<\/span>/, 'text in the row (part of its accessible name), not colour alone')
  assert.match(patients, /nothing is merged automatically/)
  assert.match(read('src/pilotApi.ts'), /possible_duplicate\?: \{ strength: 'strong' \| 'possible'; count: number; reasons: string\[\]; with: string\[\] \} \| null/)
})

test('the marker uses the neutral quiet tokens: no red, no copper, no banner', () => {
  const css = read('src/styles.css')
  const rule = css.slice(css.indexOf('.quiet-flag {'), css.indexOf('}', css.indexOf('.quiet-flag {')))
  assert.match(rule, /var\(--q-border-strong\)/)
  assert.match(rule, /color: var\(--q-muted\)/)
  assert.doesNotMatch(rule, /copper|#a5553a|red|#[cdef][0-9a-f]{2}[0-4][0-9a-f]{2}\b|danger|error|warning/i)
})

test('admins set the practice time zone (audited on the server); everyone sees which one dates use', () => {
  const access = read('src/PilotAccess.tsx')
  assert.match(access, /<dt>Time zone<\/dt><dd>\{zoneLabel\(timeZone\)\} — dates and “today” are shown in it/)
  assert.match(access, /\{status\.is_admin && <form className="pilot-idle-setting" onSubmit=\{\(event\) => void saveZone\(event\)\} aria-label="The practice’s time zone">/)
  assert.match(access, /await updateTimeZone\(draftZone\)/)
  assert.match(read('src/pilotApi.ts'), /apiRequest<Practice>\('\/api\/me\/practice\/time-zone', \{ \.\.\.json\(\{ time_zone: timeZone \}\), method: 'PUT' \}\)/)
  assert.match(read('src/pilotState.ts'), /export const DEFAULT_TIME_ZONE = 'America\/Los_Angeles'/)
})

test('the patient record shows each referral in the Patients words, with its next step and a placeable date', () => {
  const intake = read('src/PilotIntake.tsx')
  // Quiet patient detail: "REFERRALS · n" then Home-style rows (Row title, Small "Next: …", the Patients chips), each opening its referral.
  assert.match(intake, /<h2 id="patient-referrals-h" className="qs-label">Referrals · \{referrals\.length\}<\/h2>/)
  assert.match(intake, /<span className="qs-row-title">\{referral\.referral_type\}<\/span>/)
  assert.match(intake, /\{referral\.next_step_now \? `Next: \$\{referral\.next_step_now\}` : `Received \$\{timeStamp\(referral\.received_at\)\}`\}/)
  assert.match(intake, /referralChips\(referral\.phase \?\? null, referral\.urgent, referral\.urgent_source\)/, 'the same chips as Patients')
  assert.match(intake, /<span className="qs-row-meta ref-stage-word quiet-status-word">/)
  assert.match(intake, /`Born \$\{birthDateLabel\(patient\.date_of_birth\)\}`/)
})

test('selects inside the shell are calm 44 px fields', () => {
  const css = read('src/styles.css')
  assert.match(css, /\.quiet select \{ min-height: 44px;/)
})
