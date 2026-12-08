import { setRequestHeaderProvider } from './api.ts'
import { getSession, signOut as authSignOut, signOutEverywhere as authSignOutEverywhere } from './authClient.ts'
import { endBrowserTrustRequest, trustBrowser } from './pilotApi.ts'
import { PROOF_HEADER, signProof, trustUsable } from './trustProof.ts'

export { PROOF_HEADER, TRUST_HOURS } from './trustProof.ts'

/* "Trust this computer for 12 hours" (pilot, two-step sign-in polish). Off by default, offered on the
 * sign-in code screen only.
 *
 * After a real code check, this browser makes a P-256 key pair with a NON-EXTRACTABLE private key
 * (WebCrypto) and keeps it in IndexedDB; Lamina stores only the public key. Each pilot request then
 * carries a short proof signed by that key (a compact ES256 JWS: this account, now). The server accepts
 * a session without a fresh code only with that proof, for the same account, within 12 hours of the
 * grant (backend/pilot/accounts.py). The private key can't be read out by script, so another browser,
 * an API client, or a copied access token never gets the trust.
 *
 * The idle sign-out still signs you out (you sign in again with your password); within the 12 hours
 * this browser then skips the code. Signing out ("Sign out") ends the trust on the server and forgets the
 * key here; "Sign out everywhere" ends every trust. Nothing here logs a key, a proof or a token. */

type Stored = { id: string; userId: string; expiresAt: string; keys: CryptoKeyPair }
const DB_NAME = 'lamina-trusted-browser'
const STORE = 'trust'
const SLOT = 'current'
// A marker (no key, no secret) so "Sign out" knows at once whether there is a trust to end.
const TRUST_FLAG = 'lamina.trustedBrowser'
const flag = {
  get: () => { try { return globalThis.localStorage?.getItem(TRUST_FLAG) === '1' } catch { return false } },
  set: (on: boolean) => { try { if (on) globalThis.localStorage?.setItem(TRUST_FLAG, '1'); else globalThis.localStorage?.removeItem(TRUST_FLAG) } catch { /* storage unavailable */ } },
}

/* ---------------------------------------------------------------- IndexedDB (one slot) */
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE) }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally { db.close() }
}
const readStored = () => withStore<Stored | undefined>('readonly', (store) => store.get(SLOT) as IDBRequest<Stored | undefined>)
const writeStored = (value: Stored) => withStore('readwrite', (store) => store.put(value, SLOT))

/** Forget this browser's trust locally (the server is told separately, while the session still works). */
export async function forgetBrowserTrust(): Promise<void> {
  flag.set(false)
  if (typeof indexedDB === 'undefined') return
  await withStore('readwrite', (store) => store.delete(SLOT)).catch(() => undefined)
}

/** The proof for this account's requests, or nothing (no trust here, another account, or expired). */
export async function browserProof(userId: string): Promise<string | null> {
  if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return null
  const stored = await readStored().catch(() => undefined)
  if (!stored) return null
  if (!trustUsable(stored, userId)) {
    // Expired here too: forget it (the server already refuses it and records the end).
    if (stored.userId === userId) await forgetBrowserTrust()
    return null
  }
  return signProof(stored.keys.privateKey, userId, stored.id)
}

/** Ticked "Trust this computer for 12 hours" and the code checked: trust this browser. */
export async function trustThisBrowser(userId: string): Promise<{ expires_at: string }> {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']) as CryptoKeyPair
  const publicKey = await crypto.subtle.exportKey('jwk', keys.publicKey)
  const granted = await trustBrowser({ kty: publicKey.kty, crv: publicKey.crv, x: publicKey.x, y: publicKey.y }, await signProof(keys.privateKey, userId, null))
  await writeStored({ id: granted.id, userId, expiresAt: granted.expires_at, keys })
  flag.set(true)
  return granted
}

/** Every pilot request carries the proof when this browser is trusted for the signed-in account. */
export function installBrowserProof(): void {
  setRequestHeaderProvider(async (): Promise<Record<string, string>> => {
    const userId = (await getSession())?.user.id
    const proof = userId ? await browserProof(userId) : null
    return proof ? { [PROOF_HEADER]: proof } : {}
  })
}

/** "Sign out" on this browser: end its trust on the server (audited), forget the key, then sign out. */
export async function signOutAndEndTrust(signOut: () => Promise<void> = authSignOut): Promise<void> {
  // Only a trusted browser has anything to end: everyone else signs out at once, as before.
  if (!flag.get()) return signOut()
  await endBrowserTrustRequest().catch(() => undefined)
  await forgetBrowserTrust()
  await signOut()
}

/** "Sign out everywhere" ends every trust on the server; forget this browser's key too. */
export async function signOutEverywhereAndForget(): Promise<void> {
  await forgetBrowserTrust()
  await authSignOutEverywhere()
}
