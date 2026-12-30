/* Demo v2 (docs/DEMO_V2.md): "Enter demo" on the hosted synthetic deployment opens the pilot UI as
 * Dr. Lucy Saruhashi (Fictional), in a demo practice of the visitor's own that resets after 24 hours.
 *
 * Only a build made with VITE_LAMINA_DEMO_SESSIONS=1 uses this module (`DEMO_SESSIONS_BUILD`); its
 * API route exists only on a backend with LAMINA_PROFILE=demo. The backend issues two tokens for the
 * practice (Lucy, and the "Front desk" staff member); "View as Front desk" switches between them. The
 * server derives everything from the token -- this module never sends a practice, user or role. */
import type { AuthBackend, AuthSession, MfaState } from './authClient.ts'
import { useEffect, useState } from 'react'

const API = (typeof import.meta.env !== 'undefined' && import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '')
const STORAGE_KEY = 'lamina.demoSession'

export type DemoView = 'physician' | 'staff'
type Stored = {
  expires_at: string
  practice_name: string
  physician: { token: string }
  staff: { token: string; label: string }
  view: DemoView
}
export type DemoState = { active: boolean; view: DemoView; staffLabel: string; expiresAt: string | null }

const listeners = new Set<() => void>()
let memory: Stored | null = null

function read(): Stored | null {
  let value = memory
  try { value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null') as Stored | null } catch { /* memory only */ }
  return value && Date.parse(value.expires_at) > Date.now() ? value : null
}

function write(value: Stored | null) {
  memory = value
  try {
    if (value) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
    else window.localStorage.removeItem(STORAGE_KEY)
  } catch { /* storage unavailable: the demo lives in this page only */ }
  for (const listener of listeners) listener()
}

/** The account a token names (its `sub`); used only as the session's user id in the UI. */
export function tokenSubject(token: string): string {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return String(JSON.parse(atob(part.padEnd(part.length + ((4 - part.length % 4) % 4), '='))).sub ?? '')
  } catch { return '' }
}

function session(stored: Stored | null): AuthSession | null {
  if (!stored) return null
  const token = stored.view === 'staff' ? stored.staff.token : stored.physician.token
  return { access_token: token, user: { id: tokenSubject(token), email: null } }
}

export function demoState(): DemoState {
  const stored = read()
  return { active: Boolean(stored), view: stored?.view ?? 'physician', staffLabel: stored?.staff.label ?? 'Front desk', expiresAt: stored?.expires_at ?? null }
}

export class DemoStartError extends Error {}

/** DEV ONLY: `/?home_day=busy` asks for Lucy's busy Home. A production build compiles this to `{}`
 * (import.meta.env.DEV is false), and only the dev launcher's API honours it anyway. */
function devHomeDay(): { home_day?: 'busy' } {
  if (!import.meta.env.DEV) return {}
  try { return new URLSearchParams(window.location.search).get('home_day') === 'busy' ? { home_day: 'busy' } : {} } catch { return {} }
}

/** Start a demo (a fresh practice). With a current demo, "Start over": the server ends the old one. */
export async function startDemo(): Promise<void> {
  const current = read()
  const response = await fetch(`${API}/api/demo/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(current ? { Authorization: `Bearer ${current.physician.token}` } : {}) },
    body: JSON.stringify(devHomeDay()),
  }).catch(() => null)
  const data = response ? await response.json().catch(() => ({})) : {}
  if (!response?.ok) {
    throw new DemoStartError((data?.detail?.message as string | undefined) ?? DEMO_START_FAILED)
  }
  write({ ...(data as Omit<Stored, 'view'>), view: 'physician' })
}

export const DEMO_START_FAILED = 'The demo couldn’t start. Please try again in a minute.'

let pending: Promise<'resumed' | 'started'> | null = null

/**
 * The ONE way into the demo, for every entry point ("Try the demo" on the landing page, "Explore the
 * demo" on sign-in, the /demo link): a live demo in this browser is resumed; otherwise a new one starts.
 * Calls made while one is starting share that request, so a double click never makes two practices.
 */
export function enterDemo(): Promise<'resumed' | 'started'> {
  if (read()) return Promise.resolve('resumed')
  pending ??= startDemo().then(() => 'started' as const).finally(() => { pending = null })
  return pending
}

export function setDemoView(view: DemoView) {
  const stored = read()
  if (stored && stored.view !== view) write({ ...stored, view })
}

export function leaveDemo() { write(null) }

export function useDemoSession(): DemoState {
  const [state, setState] = useState(demoState)
  useEffect(() => {
    const update = () => setState(demoState())
    listeners.add(update)
    const onStorage = (event: StorageEvent) => { if (event.key === STORAGE_KEY) update() }
    window.addEventListener('storage', onStorage)
    // The practice ends at its expiry: drop the session then (and show the landing page's Enter again).
    const expires = state.expiresAt ? Date.parse(state.expiresAt) - Date.now() : 0
    const timer = expires > 0 ? window.setTimeout(() => write(null), Math.min(expires, 2 ** 31 - 1)) : 0
    return () => { listeners.delete(update); window.removeEventListener('storage', onStorage); window.clearTimeout(timer) }
  }, [state.expiresAt])
  return state
}

const NOT_IN_DEMO = 'Physician sign-in is invite-only during the pilot. The demo needs no account.'
const DEMO_MFA: MfaState = { current: 'aal2', next: 'aal2', factors: [{ id: 'demo', friendly_name: 'Demo (no two-step)', status: 'verified' }] }

/** The demo's identity provider: the demo session if there is one, otherwise the real one (if any). */
export function demoAuthBackend(fallback: AuthBackend | null): AuthBackend {
  return {
    async getSession() {
      return session(read()) ?? (fallback ? fallback.getSession() : null)
    },
    onAuthStateChange(listener) {
      const update = () => listener(session(read()))
      listeners.add(update)
      const unsubscribe = fallback?.onAuthStateChange((next) => { if (!read()) listener(next) })
      return () => { listeners.delete(update); unsubscribe?.() }
    },
    async signUp(email, password, redirectTo) {
      if (!fallback) throw new Error(NOT_IN_DEMO)
      return fallback.signUp(email, password, redirectTo)
    },
    async signIn(email, password) {
      if (!fallback) throw new Error(NOT_IN_DEMO)
      return fallback.signIn(email, password)
    },
    async signOut(scope) {
      if (read()) { write(null); return }
      await fallback?.signOut(scope)
    },
    async mfaState() {
      if (read()) return DEMO_MFA
      if (!fallback) throw new Error(NOT_IN_DEMO)
      return fallback.mfaState()
    },
    async enrollTotp() {
      if (read() || !fallback) throw new Error('Two-step sign-in isn’t used in the demo.')
      return fallback.enrollTotp()
    },
    async verifyTotp(factorId, code) {
      if (read() || !fallback) throw new Error('Two-step sign-in isn’t used in the demo.')
      return fallback.verifyTotp(factorId, code)
    },
  }
}

/** Demo only: how long the synthetic Front desk takes to "book" a visit request (about a minute). */
export const DEMO_CONFIRM_MS = 60_000
const confirmTimers = new Map<string, number>()

/** Demo only: the synthetic Front desk confirms the referral's open visit request now. The server acts as
 * this demo practice's own staff account and marks the event demo_simulated; nothing is sent anywhere. */
export async function demoConfirmVisit(referralId: string): Promise<boolean> {
  const current = read()
  if (!current) return false
  const response = await fetch(`${API}/api/demo/visit-confirm/${encodeURIComponent(referralId)}`, {
    method: 'POST', headers: { Authorization: `Bearer ${current.physician.token}` },
  }).catch(() => null)
  return Boolean(response?.ok)
}

/** Demo only: after a visit request, the synthetic Front desk confirms it about a minute later (once). */
export function scheduleDemoConfirm(referralId: string, onDone: () => void, delay = DEMO_CONFIRM_MS) {
  if (!read() || confirmTimers.has(referralId)) return
  confirmTimers.set(referralId, window.setTimeout(() => {
    confirmTimers.delete(referralId)
    void demoConfirmVisit(referralId).then((ok) => { if (ok) onDone() })
  }, delay))
}
