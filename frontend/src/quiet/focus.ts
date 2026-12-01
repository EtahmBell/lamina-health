/* Focus handling for the calm dialogs, kept pure so it can be tested without a browser. */

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

type Focusable = { focus: () => void }
type Container = { querySelectorAll: (selector: string) => ArrayLike<Focusable & { getAttribute?: (name: string) => string | null }> }

/** The dialog's tabbable controls, in document order (hidden ones excluded). */
export function focusableIn(container: Container): Array<HTMLElement> {
  return Array.from(container.querySelectorAll(FOCUSABLE) as ArrayLike<HTMLElement>)
    .filter((element) => element.getAttribute?.('aria-hidden') !== 'true' && !(element as HTMLElement).hidden)
}

/**
 * Where Tab (or Shift+Tab) should go so focus never leaves the dialog: wrap from the last control
 * to the first (and back), and pull focus back in if it is somehow outside. `null` lets the
 * browser move focus normally (it stays inside).
 */
export function nextFocus<T>(items: T[], active: unknown, backwards: boolean): T | null {
  if (items.length === 0) return null
  const index = items.indexOf(active as T)
  if (index === -1) return backwards ? items[items.length - 1] : items[0]
  if (!backwards && index === items.length - 1) return items[0]
  if (backwards && index === 0) return items[items.length - 1]
  return null
}
