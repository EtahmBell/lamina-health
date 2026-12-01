import { useSyncExternalStore } from 'react'

/**
 * Places in the shell a page can render into (ux-agent): the conversation panel's "Next step" tray,
 * just above its input, and the lead of the ask bar row (a phone's "Next step" chip). The shell owns
 * the element; the referral page portals its card into it while it is mounted. One page at a time.
 */
export type SlotName = 'panel-tray' | 'askbar-lead'

const elements = new Map<SlotName, HTMLElement | null>()
const listeners = new Set<() => void>()
const refs = new Map<SlotName, (element: HTMLElement | null) => void>()

/** A stable callback ref for the shell's slot element. */
export function slotRef(name: SlotName): (element: HTMLElement | null) => void {
  let ref = refs.get(name)
  if (!ref) {
    ref = (element) => {
      if (elements.get(name) === element) return
      elements.set(name, element)
      listeners.forEach((listener) => listener())
    }
    refs.set(name, ref)
  }
  return ref
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function useSlot(name: SlotName): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => elements.get(name) ?? null, () => null)
}

/** Phones (the shell's 760 px breakpoint): matches the CSS that turns pop-ups into bottom sheets. */
const PHONE = '(max-width: 760px)'
const phoneSubscribe = (listener: () => void) => {
  if (typeof window === 'undefined' || !window.matchMedia) return () => undefined
  const query = window.matchMedia(PHONE)
  query.addEventListener?.('change', listener)
  return () => query.removeEventListener?.('change', listener)
}
export function usePhone(): boolean {
  return useSyncExternalStore(phoneSubscribe, () => typeof window !== 'undefined' && Boolean(window.matchMedia?.(PHONE).matches), () => false)
}
