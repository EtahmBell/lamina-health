/* Demo v2: the build flag and what the pilot shell may know about a demo session (the "View as" switch
 * and "Leave demo"). Kept apart from demoSession.ts so a build without VITE_LAMINA_DEMO_SESSIONS=1
 * contains none of the demo sign-in: only DemoPilotApp (demo builds) provides this context. */
import { createContext } from 'react'

export const DEMO_SESSIONS_BUILD = typeof import.meta.env !== 'undefined' && import.meta.env.VITE_LAMINA_DEMO_SESSIONS === '1'

export type DemoShell = {
  view: 'physician' | 'staff'
  staffLabel: string
  setView: (view: 'physician' | 'staff') => void
  leave: () => void
  /** After a visit request: the synthetic Front desk confirms it about a minute later (demo only). */
  afterVisitRequest?: (referralId: string, onDone: () => void) => void
  /** DEV ONLY (undefined in a production build): confirm the open visit request now, as the synthetic Front desk. */
  confirmVisitNow?: (referralId: string) => Promise<boolean>
}

export const DemoShellContext = createContext<DemoShell | null>(null)

/**
 * The demo's way in, for pages every pilot build has (the landing page, sign-in): "Try the demo",
 * "Explore the demo". Only DemoPilotApp provides it, so a build without demo sessions has no value here
 * and those pages show no demo entry. `enter` resumes a live demo or starts one (demoSession.enterDemo).
 */
export type DemoDoor = { enter: () => void; starting: boolean }
export const DemoDoorContext = createContext<DemoDoor | null>(null)
