import { createContext, useContext, useEffect } from 'react'

/**
 * Run 5: what the persistent agent panel is "looking at". The shell owns the panel; a page says
 * what is on screen (a referral episode, a patient record), and the panel shows it ("Looking at:
 * Jordan Lee") and scopes questions to it by default. List pages leave it unset: the panel then
 * names the page. The backend still re-validates any referral id against the user's own practice.
 */
export type AgentScope =
  | { kind: 'referral'; referralId: string; patientName: string; referralType: string; closed?: boolean; missing?: number }
  | { kind: 'patient'; patientName: string }

export const AgentScopeContext = createContext<(scope: AgentScope | null) => void>(() => undefined)

/** Declare what this page shows; cleared when the page unmounts. */
export function useAgentScope(scope: AgentScope | null): void {
  const set = useContext(AgentScopeContext)
  const key = scope ? JSON.stringify(scope) : ''
  useEffect(() => {
    set(scope)
    return () => set(null)
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** Ask the panel to open with a prompt ready to send (e.g. "Test your agent" on Your Agent). */
export const AGENT_PANEL_EVENT = 'lamina:agent-panel'
export function openAgentPanel(prompt?: string): void {
  globalThis.dispatchEvent?.(new CustomEvent(AGENT_PANEL_EVENT, { detail: { prompt: prompt ?? '' } }))
}

/** The ONE thing the panel remembers in the browser: whether it was open or closed ('open' |
 * 'closed'). Never conversation text, patient names or any other data. Private windows and blocked
 * storage simply fall back to the default (open on wide screens). */
export function readPanelOpen(key: string): boolean | null {
  try {
    const saved = globalThis.localStorage?.getItem(key)
    return saved === 'open' ? true : saved === 'closed' ? false : null
  } catch { return null }
}
export function writePanelOpen(key: string, open: boolean): void {
  try { globalThis.localStorage?.setItem(key, open ? 'open' : 'closed') } catch { /* not remembered */ }
}
