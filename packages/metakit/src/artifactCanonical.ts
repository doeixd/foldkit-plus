/** Canonical encoding, `ArtifactFingerprint` and `EvidenceKey` of portable artifacts. */
import { Effect, Match, Option, type Result } from 'effect'
import { canonical, digest, domains, type Digest, type Unhashable } from './hash.js'
import * as Node from './node.js'
import { format as formatPath, type Expr } from './path.js'
import type {
  EncodeError,
  PortableArtifactV1,
  PortableLiteral,
  PortableNode,
  PortableOpRef,
  PortableRowsOver,
} from './artifactSchema.js'
import { encodeForHash, type EncodeOptions } from './artifactEncode.js'
import { opRefKey, setOwn } from './artifactWire.js'
import { interfaceOfRead, type SchemaFingerprint, type SchemaInterface } from './schemaInterface.js'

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

/** Push each Path node under `node` in the order its Path objects appear in the canonical JSON text (keys sorted). */
const pathsInTextOrder = (node: Node.Node, out: Array<Node.PathNode>): void =>
  Node.$match(node, {
    Lit: () => {},
    Opaque: () => {},
    Path: path => {
      out.push(path)
    },
    Call: ({ args }) => {
      for (const arg of args) pathsInTextOrder(arg, out)
    },
    If: ({ cond, then: t, otherwise }) => {
      pathsInTextOrder(cond, out)
      pathsInTextOrder(otherwise, out)
      pathsInTextOrder(t, out)
    },
    Match: ({ on, cases, otherwise }) => {
      for (const [, branch] of cases) pathsInTextOrder(branch, out)
      pathsInTextOrder(on, out)
      if (Option.isSome(otherwise)) pathsInTextOrder(otherwise.value, out)
    },
    Rows: rows => {
      Node.RowsOver.$match(rows.over, {
        List: ({ list }) => pathsInTextOrder(list, out),
        Related: ({ of }) => pathsInTextOrder(of, out),
      })
      for (const [, value] of rows.set) pathsInTextOrder(value, out)
      if (Option.isSome(rows.value)) pathsInTextOrder(rows.value.value, out)
      if (Option.isSome(rows.where)) pathsInTextOrder(rows.where.value, out)
    },
  })

/**
 * The interface of the Schema each Path object of `nodes` reads, in the order
 * those objects appear in the canonical JSON text of the payload that holds
 * `nodes` in this order; `null` for a path that carries no Schema.
 */
export const readsOf = (
  nodes: ReadonlyArray<Node.Node>,
): Effect.Effect<ReadonlyArray<SchemaInterface>, Unhashable | EncodeError> => {
  const paths: Array<Node.PathNode> = []
  for (const node of nodes) pathsInTextOrder(node, paths)
  return Effect.forEach(paths, path => interfaceOfRead(path.ast, formatPath(path.segments)))
}

const countPaths = (node: PortableNode): number =>
  Match.value(node).pipe(
    Match.tags({
      Lit: () => 0,
      Path: () => 1,
      Call: ({ args }) => args.reduce((n, arg) => n + countPaths(arg), 0),
      If: ({ cond, then: t, otherwise }) =>
        countPaths(cond) + countPaths(t) + countPaths(otherwise),
      Match: ({ on, cases, otherwise }) =>
        countPaths(on) +
        cases.reduce((n, [, branch]) => n + countPaths(branch), 0) +
        (otherwise === undefined ? 0 : countPaths(otherwise)),
      Rows: rows =>
        Match.value(rows.over).pipe(
          Match.tags({
            List: ({ list }) => countPaths(list),
            Related: ({ of }) => countPaths(of),
          }),
          Match.exhaustive,
        ) +
        (rows.where === undefined ? 0 : countPaths(rows.where)) +
        (rows.value === undefined ? 0 : countPaths(rows.value)) +
        rows.set.reduce((n, [, value]) => n + countPaths(value), 0),
    }),
    Match.exhaustive,
  )

/**
 * Compute the deterministic `ArtifactFingerprint` (`sha256:<hex>`, domain
 * `metakit/expr@2`) of an `Expr` or an already-encoded `PortableArtifactV1`:
 * its canonical artifact and the interface of the Schema each path reads
 * (`schemaInterface`), so one tree over `Schema.Int` and over `Schema.String`
 * has two fingerprints. An encoded artifact carries no Schemas, so each of its
 * paths reads as one with none.
 *
 * Fails with `Unhashable` where the expression holds an `Opaque` node, a
 * literal that is not portable, or reads a Schema holding a check with no
 * representation identity, and with the encoder's other errors (a limit, an
 * arity) as themselves.
 *
 * A fingerprint identifies one canonical portable definition — it is neither
 * an authorization token nor a proof of correctness.
 */
export const fingerprint = (
  input: Expr<never, unknown> | PortableArtifactV1,
  options?: EncodeOptions,
): Effect.Effect<ArtifactFingerprint, Unhashable | EncodeError> =>
  (isPortableArtifact(input)
    ? Effect.succeed({
        artifact: canonicalArtifact(input),
        reads: Array.from({ length: countPaths(input.node) }, (): SchemaInterface => null),
      })
    : Effect.all({ artifact: hashPayload(input, options), reads: readsOf([input.node]) })
  ).pipe(Effect.flatMap(payload => digest(domains.expr, payload)))

/**
 * The canonical artifact of `expr`, as an expression's hash holds it and a
 * transition's hash holds each of its parts.
 */
export const hashPayload = (
  expr: Expr<never, unknown>,
  options?: EncodeOptions,
): Effect.Effect<PortableArtifactV1, Unhashable | EncodeError> =>
  encodeForHash(expr, options).pipe(Effect.map(canonicalArtifact))

/** Inputs that decide whether cached execution/verification evidence may be reused. */
export interface EvidenceKeyInput {
  readonly fingerprint: ArtifactFingerprint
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
