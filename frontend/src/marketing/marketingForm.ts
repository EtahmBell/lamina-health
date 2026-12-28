export type EarlyAccessFields = {
  fullName: string
  email: string
  role: string
  specialty: string
  organization: string
  referralVolume: string
  goals: string
}

export type EarlyAccessErrors = Partial<Record<keyof EarlyAccessFields, string>>

export function validateEarlyAccess(fields: EarlyAccessFields): EarlyAccessErrors {
  const errors: EarlyAccessErrors = {}
  if (!fields.fullName.trim()) errors.fullName = 'Enter your full name.'
  if (!fields.email.trim()) errors.email = 'Enter your work email.'
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.trim())) errors.email = 'Enter a valid work email.'
  if (!fields.role) errors.role = 'Select your role.'
  if (!fields.specialty.trim()) errors.specialty = 'Enter your specialty.'
  if (!fields.organization.trim()) errors.organization = 'Enter your practice or organization.'
  return errors
}

export type EarlyAccessSubmission = { ok: false; reason: 'not_configured' }

/** Integration boundary for a future first-party endpoint. Until one exists, no data leaves the page. */
export async function submitEarlyAccess(_fields: EarlyAccessFields): Promise<EarlyAccessSubmission> {
  return { ok: false, reason: 'not_configured' }
}
