/** Canonical encoding, `ArtifactFingerprint` and `EvidenceKey` of portable artifacts. */
import { Effect, Match, Option } from 'effect'
import * as Node from './node.js'
import type { Expr } from './path.js'
import { sha256Hex } from './sha256.js'
import type {
  EncodeError,
  PortableArtifactV1,
  PortableLiteral,
  PortableNode,
  PortableOpRef,
  PortableRowsOver,
} from './artifactSchema.js'
import { encodeExpr, type EncodeOptions } from './artifactEncode.js'
import { opRefKey, setOwn } from './artifactWire.js'

/** Content fingerprint of a canonical portable expression artifact (`sha256:<hex>`). */
export type ArtifactFingerprint = string & { readonly __brand: 'metakit/ArtifactFingerprint' }

/**
 * Cache key for reader/verification evidence (`ev:sha256:<hex>`).
 * Distinct from `ArtifactFingerprint`: includes reader identity/version,
 * backend profile, schema constraints, foreign implementation identities, and
 * proof assumptions. Never produced when a required foreign implementation has
 * no stable identity (`Option.none()`).
 */
export type EvidenceKey = string & { readonly __brand: 'metakit/EvidenceKey' }

const canonicalizeLiteral = (value: PortableLiteral): PortableLiteral => {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(canonicalizeLiteral)
  const record = value as Readonly<Record<string, PortableLiteral>>
  const out: Record<string, PortableLiteral> = {}
  for (const key of Object.keys(record).sort()) {
    setOwn(out, key, canonicalizeLiteral(record[key]!))
  }
  return out
}

/**
 * Deterministic canonical form of a `PortableNode`: literal object keys
 * sorted, while strictly preserving evaluation order, `If`/`Match` branch
 * order, and operator argument order (never reassociates numeric
 * operations). A bound read is already canonical: it names its fold by
 * distance, so a closed subterm has one form wherever it sits.
 */
export const canonicalizeNode = (root: PortableNode): PortableNode =>
  Match.value(root).pipe(
    Match.tags({
      Lit: ({ value }) => ({ _tag: 'Lit' as const, value: canonicalizeLiteral(value) }),
      Path: path => path,
      Call: ({ op, args }) => ({ _tag: 'Call' as const, op, args: args.map(canonicalizeNode) }),
      If: ({ cond, then: t, otherwise }) => ({
        _tag: 'If' as const,
        cond: canonicalizeNode(cond),
        then: canonicalizeNode(t),
        otherwise: canonicalizeNode(otherwise),
      }),
      Match: ({ on, cases, otherwise }) => ({
        _tag: 'Match' as const,
        on: canonicalizeNode(on),
        cases: cases.map(([label, branch]) => [label, canonicalizeNode(branch)] as const),
        ...(otherwise === undefined ? {} : { otherwise: canonicalizeNode(otherwise) }),
      }),
      Rows: rows => ({
        _tag: 'Rows' as const,
        fold: rows.fold,
        over: Match.value(rows.over).pipe(
          Match.tags({
            List: ({ list }): PortableRowsOver => ({
              _tag: 'List' as const,
              list: canonicalizeNode(list),
            }),
            Related: ({ of, relation, cardinality }): PortableRowsOver => ({
              _tag: 'Related' as const,
              of: canonicalizeNode(of),
              relation,
              ...(cardinality === undefined ? {} : { cardinality }),
            }),
          }),
          Match.exhaustive,
        ),
        ...(rows.where === undefined ? {} : { where: canonicalizeNode(rows.where) }),
        ...(rows.value === undefined ? {} : { value: canonicalizeNode(rows.value) }),
        set: rows.set.map(([field, v]) => [field, canonicalizeNode(v)] as const),
        ...(rows.op === undefined ? {} : { op: rows.op }),
      }),
    }),
    Match.exhaustive,
  )

const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const record = value as Readonly<Record<string, unknown>>
  const keys = Object.keys(record)
    .filter(k => record[k] !== undefined)
    .sort()
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(record[k])}`).join(',')}}`
}

/** Deterministic JSON encoding of a `PortableArtifactV1` after canonicalization. */
export const canonicalJson = (artifact: PortableArtifactV1): string => {
  const uniqueOps = new Map<string, PortableOpRef>()
  for (const ref of artifact.requiredOps) uniqueOps.set(opRefKey(ref), ref)
  const canonical: PortableArtifactV1 = {
    codecVersion: artifact.codecVersion,
    node: canonicalizeNode(artifact.node),
    requiredOps: [...uniqueOps.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, ref]) => ref),
  }
  return stableStringify(canonical)
}
const isPortableArtifact = (
  input: Expr<never, unknown> | PortableArtifactV1,
): input is PortableArtifactV1 =>
  typeof input === 'object' && input !== null && 'codecVersion' in input && 'requiredOps' in input

/**
 * Compute the deterministic `ArtifactFingerprint` (`sha256:<hex>`) of an `Expr`
 * or an already-encoded `PortableArtifactV1`.
 *
 * A fingerprint identifies one canonical portable definition — it is neither
 * an authorization token nor a proof of correctness.
 */
export const fingerprint = (
  input: Expr<never, unknown> | PortableArtifactV1,
  options?: EncodeOptions,
): Effect.Effect<ArtifactFingerprint, EncodeError> =>
  (isPortableArtifact(input) ? Effect.succeed(input) : encodeExpr(input, options)).pipe(
    Effect.flatMap(artifact => sha256Hex(canonicalJson(artifact))),
    Effect.map(hex => `sha256:${hex}` as ArtifactFingerprint),
  )

/** Inputs that decide whether cached execution/verification evidence may be reused. */
export interface EvidenceKeyInput {
  readonly fingerprint: ArtifactFingerprint
  readonly reader: { readonly id: string; readonly version: string }
  /** Optional backend profile (e.g. `'postgres'`, `'sqlite'`, `'z3-4.15'`). */
  readonly profile?: string
  /** Optional fingerprint of relevant environment/target Schema constraints. */
  readonly schemaFingerprint?: string
  /**
   * Foreign operations (`id@version`) required by the expression. When given,
   * every listed operation must have an `Option.some(...)` identity in
   * `foreignIdentities`; otherwise `evidenceKey` returns `Option.none()`.
   */
  readonly requiredForeignOps?: ReadonlyArray<string>
  /**
   * Stable identity of each foreign implementation, as `[operation, identity]`
   * pairs; an operation listed twice throws. Pass `Option.none()` for any
   * implementation without a reliable identity; `evidenceKey` then returns
   * `Option.none()` so evidence is never reused across anonymous closures.
   */
  readonly foreignIdentities?: ReadonlyArray<
    readonly [Node.ForeignOperation, Option.Option<string>]
  >
  /** Proof or execution assumptions (e.g. `{ timeoutMs: 10000 }`). */
  readonly assumptions?: Readonly<Record<string, string | number | boolean>>
}

/**
 * Compute an `EvidenceKey` (`ev:sha256:<hex>`) for caching reader/verifier results.
 * Returns `Option.none()` if any required foreign op lacks a stable identity or
 * any entry in `foreignIdentities` is `Option.none()`.
 */
export const evidenceKey = (input: EvidenceKeyInput): Effect.Effect<Option.Option<EvidenceKey>> => {
  const identities =
    input.foreignIdentities === undefined
      ? undefined
      : Node.foreignTable(input.foreignIdentities, 'foreignIdentities')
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
    const payload = stableStringify({
      v: 1,
      fingerprint: input.fingerprint,
      reader: { id: input.reader.id, version: input.reader.version },
      ...(input.profile === undefined ? {} : { profile: input.profile }),
      ...(input.schemaFingerprint === undefined
        ? {}
        : { schemaFingerprint: input.schemaFingerprint }),
      foreignIdentities: resolvedForeign,
      ...(input.assumptions === undefined ? {} : { assumptions: input.assumptions }),
    })
    return sha256Hex(payload).pipe(
      Effect.map(hex => Option.some(`ev:sha256:${hex}` as EvidenceKey)),
    )
  })
}
