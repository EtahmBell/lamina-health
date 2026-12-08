/* The pure half of "Trust this computer for 12 hours" (see trustedBrowser.ts): the proof a trusted
 * browser signs for each pilot request, and whether a stored trust is usable. No imports, no storage. */

export const TRUST_HOURS = 12
export const PROOF_HEADER = 'X-Lamina-Browser-Proof'

const enc = new TextEncoder()
const b64url = (bytes: Uint8Array): string => {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const part = (value: unknown) => b64url(enc.encode(JSON.stringify(value)))

/** A compact ES256 JWS. WebCrypto's ECDSA signature is already the raw r||s form a JWS uses. */
export async function signProof(privateKey: CryptoKey, userId: string, kid: string | null, now = Date.now()): Promise<string> {
  const header = { alg: 'ES256', typ: 'lamina-browser-proof', ...(kid ? { kid } : {}) }
  const input = `${part(header)}.${part({ sub: userId, iat: Math.floor(now / 1000) })}`
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, enc.encode(input))
  return `${input}.${b64url(new Uint8Array(signature))}`
}

export const trustUsable = (stored: { userId: string; expiresAt: string } | null | undefined, userId: string, now = Date.now()): boolean =>
  Boolean(stored && stored.userId === userId && Date.parse(stored.expiresAt) > now)
