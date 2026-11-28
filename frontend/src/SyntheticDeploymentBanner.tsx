import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AI_LIMITED_EVENT, apiRequest } from './api.ts'
import { SYNTHETIC_BANNER_TEXT, aiLimitedText, isSyntheticDeployment } from './syntheticDeployment.ts'

/**
 * A persistent strip on every page (demo and pilot, every width) of the hosted synthetic
 * deployment. Local dev and e2e never show it: their API does not report `deployment`.
 *
 * Run 5: the strip takes layout space and never overlays content. It is sticky at the top, and it
 * publishes its height as `--synthetic-banner-h` so the fixed agent panel and the sticky sidebar
 * start below it (they used to sit underneath it and lose their headers).
 */
export function SyntheticDeploymentBanner() {
  const [synthetic, setSynthetic] = useState(false)
  const [limited, setLimited] = useState('')
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onLimited = (event: Event) => setLimited(String((event as CustomEvent).detail ?? ''))
    globalThis.addEventListener(AI_LIMITED_EVENT, onLimited)
    return () => globalThis.removeEventListener(AI_LIMITED_EVENT, onLimited)
  }, [])
  useEffect(() => {
    let live = true
    apiRequest<unknown>('/health').then((health) => { if (live) setSynthetic(isSyntheticDeployment(health)) }).catch(() => undefined)
    return () => { live = false }
  }, [])
  useLayoutEffect(() => {
    const root = document.documentElement
    const node = strip.current
    if (!synthetic || !node) { root.style.setProperty('--synthetic-banner-h', '0px'); return undefined }
    const publish = () => root.style.setProperty('--synthetic-banner-h', `${Math.ceil(node.getBoundingClientRect().height)}px`)
    publish()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish)
    observer?.observe(node)
    return () => { observer?.disconnect(); root.style.setProperty('--synthetic-banner-h', '0px') }
  }, [synthetic, limited])
  if (!synthetic) return null
  return <div ref={strip} className="synthetic-deployment-banner" role="note">{SYNTHETIC_BANNER_TEXT}
    {limited && <span className="synthetic-ai-limited" role="status"> · {aiLimitedText(limited)}</span>}</div>
}
