import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AI_LIMITED_EVENT, apiRequest } from './api.ts'
import { SYNTHETIC_BANNER_TEXT, aiLimitedText, isSyntheticDeployment } from './syntheticDeployment.ts'

/* One /health read per page load, shared by the strip and the pilot top bar. */
let healthRead: Promise<boolean> | null = null
const readSynthetic = () => (healthRead ??= apiRequest<unknown>('/health').then(isSyntheticDeployment).catch(() => false))

/* UX rehaul: the pilot's top bar carries the notice itself (quiet, in the bar, never over content).
 * While a top bar hosts it, the full-width strip steps aside so the notice is shown exactly once. */
let topBarHosts = 0
const hostListeners = new Set<() => void>()
const notifyHosts = () => hostListeners.forEach((listener) => listener())

/** Whether this is the hosted synthetic deployment, and the current "AI limited" note (if any). */
export function useSyntheticDeployment(): { synthetic: boolean; limited: string } {
  const [synthetic, setSynthetic] = useState(false)
  const [limited, setLimited] = useState('')
  useEffect(() => {
    const onLimited = (event: Event) => setLimited(String((event as CustomEvent).detail ?? ''))
    globalThis.addEventListener(AI_LIMITED_EVENT, onLimited)
    return () => globalThis.removeEventListener(AI_LIMITED_EVENT, onLimited)
  }, [])
  useEffect(() => {
    let live = true
    void readSynthetic().then((value) => { if (live) setSynthetic(value) })
    return () => { live = false }
  }, [])
  return { synthetic, limited }
}

/** For a top bar that shows the notice itself: registers while mounted (the strip then hides). */
export function useHostedSyntheticNotice(): { synthetic: boolean; limited: string } {
  const state = useSyntheticDeployment()
  useEffect(() => {
    topBarHosts += 1; notifyHosts()
    return () => { topBarHosts -= 1; notifyHosts() }
  }, [])
  return state
}

/** The notice as a quiet line for a top bar ("Synthetic demo · no PHI"). */
export function SyntheticNotice({ synthetic, limited }: { synthetic: boolean; limited: string }) {
  if (!synthetic) return null
  return <span className="quiet-synthetic" role="note">Synthetic demo · no PHI{limited && <span className="synthetic-ai-limited" role="status"> · {aiLimitedText(limited)}</span>}</span>
}

/**
 * A persistent strip on every page of the hosted synthetic deployment (the demo, and pilot pages
 * outside the top-bar shell: sign-in, onboarding, public pages). Local dev and e2e never show it:
 * their API does not report `deployment`.
 *
 * Run 5: the strip takes layout space and never overlays content. It is sticky at the top, and it
 * publishes its height as `--synthetic-banner-h` so fixed elements start below it.
 */
export function SyntheticDeploymentBanner() {
  const { synthetic, limited } = useSyntheticDeployment()
  const [hosted, setHosted] = useState(topBarHosts > 0)
  useEffect(() => {
    const listener = () => setHosted(topBarHosts > 0)
    hostListeners.add(listener)
    listener()
    return () => { hostListeners.delete(listener) }
  }, [])
  const strip = useRef<HTMLDivElement>(null)
  const visible = synthetic && !hosted
  useLayoutEffect(() => {
    const root = document.documentElement
    const node = strip.current
    if (!visible || !node) { root.style.setProperty('--synthetic-banner-h', '0px'); return undefined }
    const publish = () => root.style.setProperty('--synthetic-banner-h', `${Math.ceil(node.getBoundingClientRect().height)}px`)
    publish()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish)
    observer?.observe(node)
    return () => { observer?.disconnect(); root.style.setProperty('--synthetic-banner-h', '0px') }
  }, [visible, limited])
  if (!visible) return null
  return <div ref={strip} className="synthetic-deployment-banner" role="note">{SYNTHETIC_BANNER_TEXT}
    {limited && <span className="synthetic-ai-limited" role="status"> · {aiLimitedText(limited)}</span>}</div>
}
