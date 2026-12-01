/** Canonical encoding, `ArtifactFingerprint` and `EvidenceKey` of portable artifacts. */
import { Effect, Match, Option, type Result } from 'effect'
import { canonical, digest, domains, type Digest, Unhashable } from './hash.js'
import * as Node from './node.js'
import type { Expr } from './path.js'
import type {
  EncodeError,
  PortableArtifactV1,
  PortableLiteral,
  PortableNode,
  PortableOpRef,
  PortableRowsOver,
  UnsupportedNodeError,
} from './artifactSchema.js'
import { encodeExpr, type EncodeOptions } from './artifactEncode.js'
import { opRefKey, setOwn } from './artifactWire.js'

/** Content fingerprint of a canonical portable expression artifact (`sha256:<hex>`). */
export type ArtifactFingerprint = Digest<'expr'>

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

/** `artifact` with its node canonical and its operator list deduplicated and sorted. */
const canonicalArtifact = (artifact: PortableArtifactV1): PortableArtifactV1 => {
  const uniqueOps = new Map<string, PortableOpRef>()
  for (const ref of artifact.requiredOps) uniqueOps.set(opRefKey(ref), ref)
  return {
    codecVersion: artifact.codecVersion,
    node: canonicalizeNode(artifact.node),
    requiredOps: [...uniqueOps.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, ref]) => ref),
  }
}

/**
 * The canonical JSON of a `PortableArtifactV1` (`Hash.canonical` of its
 * canonical form). Fails with `Unhashable` for a hand-built artifact holding a
 * leaf JSON cannot write, such as `NaN`.
 */
export const canonicalJson = (artifact: PortableArtifactV1): Result.Result<string, Unhashable> =>
  canonical(canonicalArtifact(artifact))

const isPortableArtifact = (
  input: Expr<never, unknown> | PortableArtifactV1,
): input is PortableArtifactV1 =>
  typeof input === 'object' && input !== null && 'codecVersion' in input && 'requiredOps' in input

/** The encoder's refusals that mean "no hash", as `Unhashable`; a bound read outside its fold stays an error. */
const noHash = (error: UnsupportedNodeError): Unhashable | UnsupportedNodeError =>
  Match.value(error).pipe(
    Match.discriminatorsExhaustive('nodeTag')({
      Opaque: ({ detail }) => new Unhashable({ reason: 'opaque', detail }),
      Lit: ({ detail }) => new Unhashable({ reason: 'leaf', detail }),
      Path: () => error,
    }),
  )

/**
 * Compute the deterministic `ArtifactFingerprint` (`sha256:<hex>`, domain
 * `metakit/expr@1`) of an `Expr` or an already-encoded `PortableArtifactV1`.
 *
 * Fails with `Unhashable` where the expression holds an `Opaque` node or a
 * literal that is not portable, and with the encoder's other errors (a limit,
 * an arity) as themselves.
 *
 * A fingerprint identifies one canonical portable definition — it is neither
 * an authorization token nor a proof of correctness.
 */
export const fingerprint = (
  input: Expr<never, unknown> | PortableArtifactV1,
  options?: EncodeOptions,
): Effect.Effect<ArtifactFingerprint, Unhashable | EncodeError> =>
  (isPortableArtifact(input)
    ? Effect.succeed(canonicalArtifact(input))
    : hashPayload(input, options)
  ).pipe(Effect.flatMap(artifact => digest(domains.expr, artifact)))

/**
 * The canonical artifact of `expr`, as an expression's hash holds it and a
 * transition's hash holds each of its parts.
 */
export const hashPayload = (
  expr: Expr<never, unknown>,
  options?: EncodeOptions,
): Effect.Effect<PortableArtifactV1, Unhashable | EncodeError> =>
  encodeExpr(expr, options).pipe(
    Effect.catchTag('UnsupportedNodeError', error => Effect.fail(noHash(error))),
    Effect.map(canonicalArtifact),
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
 * Compute an `EvidenceKey` (`ev:sha256:<hex>`, domain `metakit/evidence@1`) for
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
