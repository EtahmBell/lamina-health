import { useEffect, useState, type CSSProperties } from 'react'

/** How long the first-load sequence may run before motion switches off for the rest of the visit. */
export const SETTLE_MS = 1600

/**
 * Fade up on load (calm pass): the greeting, then the narrative, then rows ~100 ms apart, each
 * ~500 ms. Only on the FIRST render of a page visit: once the first answer has arrived and the
 * sequence has had time to play, the class is dropped, so rows that appear on a refresh (or a
 * newer answer replacing an older one) just appear. `prefers-reduced-motion` turns it off in CSS.
 */
export function useFirstLoadMotion(ready: boolean) {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    if (!ready || settled) return undefined
    const timer = window.setTimeout(() => setSettled(true), SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [ready, settled])
  return motionClasses(settled)
}

/** Pure: the class and delay helpers for a given settled state (tested without a browser). */
export function motionClasses(settled: boolean) {
  const motion = (className: string) => (settled ? className : `${className} calm-in`.trim())
  motion.delay = (ms: number): CSSProperties | undefined => (settled ? undefined : { animationDelay: `${ms}ms` })
  motion.settled = settled
  return motion
}
