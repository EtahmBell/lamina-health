/**
 * Patient names as people read them. A fax or EHR often writes "WHITFIELD, DANA M"; Lamina shows
 * "Dana M. Whitfield". Display only: the stored text is never rewritten, and search still matches
 * either spelling. Only "SURNAME, GIVEN[ M]" in capitals of three letters or more is touched, so
 * abbreviations ("CT, MRI", "TSH") stay as written. One helper for every page (Activity, Patients,
 * Home, Needs you, the referral header, search results).
 */
const NOT_NAMES = new Set(['MRI', 'TSH', 'LDL', 'HDL', 'DXA', 'ECG', 'EKG', 'CBC', 'BMP', 'CMP', 'PTH', 'ACTH', 'FNA', 'PET', 'FAX', 'PDF', 'EHR', 'USA'])
const titleWord = (word: string) => word.toLowerCase().replace(/(^|[\s'’-])([a-z])/g, (_m, lead: string, letter: string) => lead + letter.toUpperCase())

/** Tidies every "SURNAME, GIVEN M" inside a longer line (Activity entries, titles). */
export function displayNames(text: string): string {
  return text.replace(/\b([A-Z][A-Z'’-]{2,}(?: [A-Z][A-Z'’-]{2,})?), ([A-Z][A-Z'’-]{2,})(?: ([A-Z])\b\.?)?/g, (whole, last: string, given: string, initial?: string) => {
    if ([...last.split(' '), given].some((word) => NOT_NAMES.has(word))) return whole
    return `${titleWord(given)}${initial ? ` ${initial}.` : ''} ${titleWord(last)}`
  })
}

/** One patient name for display; null and undefined pass through. */
export function patientName<T extends string | null | undefined>(name: T): T {
  return (typeof name === 'string' ? displayNames(name) : name) as T
}
