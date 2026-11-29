import { Effect } from 'effect'

/** Lowercase hex SHA-256 of a string's UTF-8 bytes (Web Crypto). */
export const sha256Hex = (text: string): Effect.Effect<string> =>
  Effect.promise(async () => {
    const bytes = new TextEncoder().encode(text)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  })
