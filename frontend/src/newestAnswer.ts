/* One rule for every page that loads data: the NEWEST answer wins.
 *
 * - The first answer is shown as soon as it arrives (a slower duplicate never holds the page in
 *   "Loading…" -- the bug React's development double-mount exposed on Home, readiness and Network).
 * - A later answer replaces it; an older answer (or older error) never replaces a newer one.
 * - An answer to a question the page is no longer asking (e.g. the Intake tab it just left) is
 *   dropped.
 * - Identical reads started in the same tick (React's double-mount runs both effects back to back)
 *   share ONE request. Only a request already on the wire is shared, never a finished result: a
 *   read started after a change always goes to the server, so nothing stale is ever served.
 */
import { useRef } from 'react'

type OnValue<T> = (value: T) => void
type OnError = (error: unknown) => void

const inFlight = new Map<string, Promise<unknown>>()

/** The same in-flight request for the same key within this tick; a new one afterwards. */
export function sharedRead<T>(key: string, fetch: () => Promise<T>): Promise<T> {
  const found = inFlight.get(key) as Promise<T> | undefined
  if (found) return found
  const request = fetch()
  inFlight.set(key, request)
  // Only callers in the same tick share it (the double-mount); later loads always fetch again.
  setTimeout(() => { if (inFlight.get(key) === request) inFlight.delete(key) }, 0)
  return request
}

export type NewestAnswer = {
  /** Start a read. `onValue`/`onError` run only if nothing newer has been shown and the page is
   *  still asking this question (`key`; null = a read whose question never changes). */
  read<T>(key: string | null, fetch: () => Promise<T>, onValue: OnValue<T>, onError?: OnError): void
  /** Show a value known to be current (e.g. the result a write returned): it becomes the newest,
   *  so a read that started before it can't overwrite it. */
  show(update: () => void): void
}

/** The guard itself (pure; one per independent piece of data on a page). */
export function newestAnswer(): NewestAnswer {
  let issued = 0
  let shown = 0
  let asking: string | null = null
  const current = (mine: number, key: string | null) => mine > shown && key === asking
  return {
    read(key, fetch, onValue, onError) {
      const mine = ++issued
      asking = key
      const request = key ? sharedRead(key, fetch) : fetch()
      request.then(
        (value) => { if (current(mine, key)) { shown = mine; onValue(value) } },
        (error) => { if (current(mine, key)) { shown = mine; onError?.(error) } },
      )
    },
    show(update) {
      shown = ++issued
      update()
    },
  }
}

/** The guard for a component: one per piece of data, kept across renders. */
export function useNewestAnswer(): NewestAnswer {
  const guard = useRef<NewestAnswer | null>(null)
  if (!guard.current) guard.current = newestAnswer()
  return guard.current
}
