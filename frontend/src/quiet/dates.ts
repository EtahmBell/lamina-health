/* Dates are shown in the PRACTICE's time zone (not the browser's, not UTC), so "today" and
 * "yesterday" mean the practice's day. The shell sets the zone from the practice settings. */
let practiceZone: string | undefined
export function setPracticeTimeZone(zone: string | null | undefined) { practiceZone = zone || undefined }
/** The practice's zone (undefined: the browser's), for formatters outside this file. */
export function practiceTimeZone(): string | undefined { return practiceZone }

/** YYYY-MM-DD of a moment in the zone (a calendar day, comparable as a string). */
export function dayIn(date: Date, zone: string | undefined = practiceZone): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

/** The hour (0–23) of a moment in the practice's zone (the greeting matches the page's times). */
export function hourIn(date: Date, zone: string | undefined = practiceZone): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(date)) % 24
}

/** "3:05 PM" today, "Yesterday", "Tue" this week, else "Nov 20" -- in the practice's day. */
export function timeLabel(iso: string | null | undefined, now: Date = new Date(), zone: string | undefined = practiceZone): string {
  if (!iso) return ''
  const date = new Date(iso)
  const day = dayIn(date, zone)
  const today = dayIn(now, zone)
  if (day === today) return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone })
  const days = Math.round((Date.parse(today) - Date.parse(day)) / 86_400_000)
  if (days === 1) return 'Yesterday'
  return days > 1 && days < 7 ? date.toLocaleDateString('en-US', { weekday: 'short', timeZone: zone })
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: zone })
}

/** "4:12 PM" in the practice's zone. */
export function clockLabel(iso: string | null | undefined, zone: string | undefined = practiceZone): string {
  return iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone }) : ''
}

/** "Nov 20, 2026, 3:05 PM" -- a full date and time in the practice's zone (referral page, Intake, Your agent). */
export function dateTimeLabel(iso: string | null | undefined, zone: string | undefined = practiceZone): string {
  return iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone }) : ''
}

/** "Nov 20, 3:05 PM" in the practice's zone. */
export function shortDateTimeLabel(iso: string | null | undefined, zone: string | undefined = practiceZone): string {
  return iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone }) : ''
}

/** "Nov 20, 2026" -- a full date in the practice's zone. */
export function fullDateLabel(iso: string | null | undefined, zone: string | undefined = practiceZone): string {
  return iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: zone }) : ''
}

/** "Nov 20" in the practice's zone. */
export function dateLabel(iso: string | null | undefined, zone: string | undefined = practiceZone): string {
  return iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: zone }) : ''
}

/** "today, 12:46 PM", "yesterday, 9:10 AM", "Nov 26" -- a day the reader can place, in the practice's zone. */
export function whenLabel(iso: string | null | undefined, now: Date = new Date(), zone: string | undefined = practiceZone): string {
  if (!iso) return ''
  const date = new Date(iso)
  const days = Math.round((Date.parse(dayIn(now, zone)) - Date.parse(dayIn(date, zone))) / 86_400_000)
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone })
  if (days === 0) return `today, ${time}`
  if (days === 1) return `yesterday, ${time}`
  return dateLabel(iso, zone)
}

/** A date of birth ("1980-04-12") as "Apr 12, 1980" -- a calendar date, never shifted by a time zone. */
export function birthDateLabel(value: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '')
  if (!match) return value ?? ''
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${months[Number(match[2]) - 1]} ${Number(match[3])}, ${match[1]}`
}

/**
 * THE timestamp format, one helper for every page (the referral page, Activity, Home, Needs you, Patients):
 * 12-hour with AM/PM, in the practice's time zone.
 *   "Today, 5:56 AM" · "Yesterday, 4:01 AM" · "Dec 18, 4:01 PM" (earlier this year) · "Dec 18, 2025" (another year)
 */
export function timeStamp(iso: string | null | undefined, now: Date = new Date(), zone: string | undefined = practiceZone): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const day = dayIn(date, zone)
  const today = dayIn(now, zone)
  const days = Math.round((Date.parse(today) - Date.parse(day)) / 86_400_000)
  // Some ICU versions put a narrow no-break space before AM/PM; one plain space everywhere.
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone }).replace(/\u202f/g, ' ')
  if (days === 0) return `Today, ${time}`
  if (days === 1) return `Yesterday, ${time}`
  if (day.slice(0, 4) !== today.slice(0, 4)) return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: zone })
  return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: zone })}, ${time}`
}
