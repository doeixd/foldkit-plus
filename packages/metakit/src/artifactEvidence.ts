/** `EvidenceKey`: a definition's hash with who checked it and under what. */
import { Effect, Option } from 'effect'
import { digest, domains, type Digest, type Unhashable } from './hash.js'
import { identityTable, type Identified } from './operationImplementations.js'
import type { SchemaFingerprint } from './schemaInterface.js'

/**
 * Cache key for reader/verification evidence (`ev:sha256:<hex>`).
 * Distinct from a definition's hash: includes reader identity/version,
 * backend profile, schema constraints, foreign implementation identities, and
 * proof assumptions. Never produced when a required foreign implementation has
 * no stable identity (`Option.none()`).
 */
export type EvidenceKey = string & { readonly __brand: 'metakit/EvidenceKey' }

/** Inputs that decide whether cached execution/verification evidence may be reused. */
export interface EvidenceKeyInput {
  /**
   * The definition's hash: an expression's `ArtifactFingerprint`, or a
   * definition's executable hash (compiled output) or contract hash (a proof).
   */
  readonly fingerprint: Digest
  readonly reader: { readonly id: string; readonly version: string }
  /** Optional backend profile (e.g. `'postgres'`, `'sqlite'`, `'z3-4.15'`). */
  readonly profile?: string
  /**
   * The target's Schema (`schemaFingerprint(schema)`), where evidence depends
   * on more of it than the paths the expression reads, which `fingerprint`
   * already covers: a table's whole row Schema for compiled SQL.
   */
  readonly schemaFingerprint?: SchemaFingerprint
  /**
   * Foreign operations (`id@version`) required by the expression. When given,
   * every listed operation must have an `Option.some(...)` identity in
   * `foreignIdentities`; otherwise `evidenceKey` returns `Option.none()`.
   */
  readonly requiredForeignOps?: ReadonlyArray<string>
  /**
   * Stable identity of each foreign implementation, as `[operation, identity]`
   * pairs, a generic operation named by itself (its implementation serves
   * every instantiation); an operation listed twice, or an instantiation, throws.
   * Pass `Option.none()` for any implementation without a reliable identity;
   * `evidenceKey` then returns `Option.none()` so evidence is never reused
   * across anonymous closures.
   */
  readonly foreignIdentities?: ReadonlyArray<readonly [Identified, Option.Option<string>]>
  /** Proof or execution assumptions (e.g. `{ timeoutMs: 10000 }`). */
  readonly assumptions?: Readonly<Record<string, string | number | boolean>>
}

/**
 * Compute an `EvidenceKey` (`ev:sha256:<hex>`, domain `metakit/evidence@2`) for
 * caching reader/verifier results. Returns `Option.none()` if any required
 * foreign op lacks a stable identity or any entry in `foreignIdentities` is
 * `Option.none()`; fails with `Unhashable` for an assumption JSON cannot write (`NaN`).
 */
export const evidenceKey = (
  input: EvidenceKeyInput,
): Effect.Effect<Option.Option<EvidenceKey>, Unhashable> => {
  const identities =
    input.foreignIdentities === undefined
      ? undefined
      : identityTable(input.foreignIdentities, 'foreignIdentities')
  return Effect.suspend(() => {
    const resolvedForeign: Record<string, string> = {}
    if (input.requiredForeignOps !== undefined && input.requiredForeignOps.length > 0) {
      if (identities === undefined) return Effect.succeed(Option.none())
      for (const req of input.requiredForeignOps) {
        const identity = identities.get(req)
        if (identity === undefined || Option.isNone(identity)) return Effect.succeed(Option.none())
      }
    }
    if (identities !== undefined) {
      for (const key of [...identities.keys()].sort()) {
        const identity = identities.get(key)!
        if (Option.isNone(identity)) return Effect.succeed(Option.none())
        resolvedForeign[key] = identity.value
      }
    }
    return digest(domains.evidence, {
      fingerprint: input.fingerprint,
      reader: { id: input.reader.id, version: input.reader.version },
      profile: input.profile,
      schemaFingerprint: input.schemaFingerprint,
      foreignIdentities: resolvedForeign,
      assumptions: input.assumptions,
    }).pipe(Effect.map(hash => Option.some(`ev:${hash}` as EvidenceKey)))
  })
}
