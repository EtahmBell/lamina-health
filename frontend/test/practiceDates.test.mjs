/* Dates on Home, Patients and Activity are in the PRACTICE's time zone (src/quiet/dates.ts):
 * around midnight UTC, "today" and "Yesterday" are the practice's, not UTC's or the browser's. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { birthDateLabel, dateLabel, dayIn, timeLabel, whenLabel } from '../src/quiet/dates.ts'

const LA = 'America/Los_Angeles'
// 06:30 UTC on Nov 29 is 10:30 pm on Nov 28 in Los Angeles.
const now = new Date('2026-11-29T06:30:00Z')

test('a time late in the practice evening is "today" there, although UTC is already on the next day', () => {
  assert.equal(dayIn(new Date('2026-11-29T05:00:00Z'), LA), '2026-11-28')
  assert.equal(timeLabel('2026-11-29T05:00:00Z', now, LA), '9:00 PM', 'today: the time, in the practice zone')
  assert.equal(timeLabel('2026-11-28T08:01:00Z', now, LA), '12:01 AM', 'just after midnight in Los Angeles is still today')
})

test('just before the practice midnight is "Yesterday", even when UTC says it is the same day', () => {
  assert.equal(timeLabel('2026-11-28T07:59:00Z', now, LA), 'Yesterday')
  // Seen at 1 am Nov 28 in Los Angeles (09:00 UTC): 11:30 pm Nov 27 there was yesterday, only 1.5 hours ago.
  assert.equal(timeLabel('2026-11-28T07:30:00Z', new Date('2026-11-28T09:00:00Z'), LA), 'Yesterday')
})

test('older dates: weekday this week, then month and day -- in the practice zone', () => {
  assert.equal(timeLabel('2026-11-25T20:00:00Z', now, LA), 'Wed')
  assert.equal(timeLabel('2026-11-10T20:00:00Z', now, LA), 'Nov 10')
  assert.equal(dateLabel('2026-11-29T05:00:00Z', LA), 'Nov 28', 'the practice’s calendar day, not UTC’s')
  assert.equal(dateLabel('2026-11-29T05:00:00Z', 'UTC'), 'Nov 29')
})

test('another practice zone gives its own day', () => {
  const NY = 'America/New_York'
  // 06:30 UTC on Nov 29 is 1:30 am Nov 29 in New York: 05:00 UTC (midnight there) is today.
  assert.equal(timeLabel('2026-11-29T05:00:00Z', now, NY), '12:00 AM')
  assert.equal(timeLabel('2026-11-29T04:59:00Z', now, NY), 'Yesterday')
})

test('the shell sets the practice zone, and Home, Patients, Activity and the conversation use it', () => {
  assert.match(readFileSync('src/quiet/QuietShell.tsx', 'utf8'), /setPracticeTimeZone\(status\.practice\?\.time_zone\)/)
  // Calm pass: Home's sentences count "today" in the practice's day; Activity shows times and days.
  // Home (boards 44-45): "waiting since yesterday" / "waiting 3 days" count the practice's days.
  assert.match(readFileSync('src/quiet/homeList.ts', 'utf8'), /Date\.parse\(dayIn\(now, zone\)\) - Date\.parse\(dayIn\(new Date\(at\), zone\)\)/)
  assert.match(readFileSync('src/quiet/ActivityPage.tsx', 'utf8'), /timeStamp\(entry\.at\) : clockLabel\(entry\.at\)/)
  for (const page of ['HomePage.tsx', 'PatientsPage.tsx', 'ActivityPage.tsx', 'homeList.ts', 'homeParts.tsx', 'activity.ts', 'patients.ts']) {
    const source = readFileSync(`src/quiet/${page}`, 'utf8')
    assert.doesNotMatch(source, /toLocale(Date|Time)?String\(/, `${page} formats dates only through the practice-zone helpers`)
  }
  assert.match(readFileSync('src/quiet/ConversationPage.tsx', 'utf8'), /dateLabel\(detail\.referral\.received_at\)/)
})

test('a date the reader can place: "today, 9:00 PM", "yesterday, …", "Nov 20" -- in the practice zone', () => {
  assert.equal(whenLabel('2026-11-29T05:00:00Z', now, LA), 'today, 9:00 PM')
  assert.equal(whenLabel('2026-11-28T07:59:00Z', now, LA), 'yesterday, 11:59 PM')
  assert.equal(whenLabel('2026-11-20T20:00:00Z', now, LA), 'Nov 20')
})

test('a date of birth is a calendar date: never shifted by a time zone', () => {
  assert.equal(birthDateLabel('1980-04-12'), 'Apr 12, 1980')
  assert.equal(birthDateLabel('1970-01-01'), 'Jan 1, 1970')
  assert.equal(birthDateLabel(null), '')
})
