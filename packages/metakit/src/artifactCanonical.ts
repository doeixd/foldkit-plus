/** Canonical encoding and `ArtifactFingerprint` of portable artifacts, and the definition hash of a derived operation. */
import { Effect, Match, Option, type Result, type Schema } from 'effect'
import { canonical, digest, domains, Unhashable, type Digest } from './hash.js'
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
import { wrap } from './ops/core.js'
import type { AnyDerivedOperation } from './operationDerived.js'
import { interfaceOfAst, interfaceOfRead, type SchemaInterface } from './schemaInterface.js'

/** Content fingerprint of a canonical portable expression artifact (`sha256:<hex>`). */
export type ArtifactFingerprint = Digest<'expr'>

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

/** Content hash of a derived operation's definition (`sha256:<hex>`, domain `metakit/operation@1`). */
export type OperationFingerprint = Digest<'operation'>

/** The paths a payload reads and the foreign operations it calls. */
interface Leaves {
  readonly paths: Array<Node.PathNode>
  readonly calls: Array<Node.ForeignOp>
}

/**
 * Push each Path node and each foreign operation under `node` in the order its
 * Path object or operation reference appears in the canonical JSON text (keys
 * sorted: a call's `args` before its `op`, a fold's `op` before its `over`).
 */
const leavesInTextOrder = (node: Node.Node, out: Leaves): void =>
  Node.$match(node, {
    Lit: () => {},
    Opaque: () => {},
    Path: path => {
      out.paths.push(path)
    },
    Call: ({ op, args }) => {
      for (const arg of args) leavesInTextOrder(arg, out)
      if (Node.isForeign(op)) out.calls.push(op)
    },
    If: ({ cond, then: t, otherwise }) => {
      leavesInTextOrder(cond, out)
      leavesInTextOrder(otherwise, out)
      leavesInTextOrder(t, out)
    },
    Match: ({ on, cases, otherwise }) => {
      for (const [, branch] of cases) leavesInTextOrder(branch, out)
      leavesInTextOrder(on, out)
      if (Option.isSome(otherwise)) leavesInTextOrder(otherwise.value, out)
    },
    Rows: rows => {
      if (rows.op !== undefined) out.calls.push(rows.op)
      Node.RowsOver.$match(rows.over, {
        List: ({ list }) => leavesInTextOrder(list, out),
        Related: ({ of }) => leavesInTextOrder(of, out),
      })
      for (const [, value] of rows.set) leavesInTextOrder(value, out)
      if (Option.isSome(rows.value)) leavesInTextOrder(rows.value.value, out)
      if (Option.isSome(rows.where)) leavesInTextOrder(rows.where.value, out)
    },
  })

/** The derived operations `nodes` call (a call or a fold's `op`), each once, in the order a hash's `calls` meets them. */
export const derivedCallsOf = (
  nodes: ReadonlyArray<Node.Node>,
): ReadonlyArray<Node.ForeignOp & { readonly definition: Node.ForeignDefinition }> => {
  const leaves: Leaves = { paths: [], calls: [] }
  for (const node of nodes) leavesInTextOrder(node, leaves)
  return [
    ...new Set(
      leaves.calls.filter(
        (op): op is Node.ForeignOp & { readonly definition: Node.ForeignDefinition } =>
          op.definition !== undefined,
      ),
    ),
  ]
}

/** What a hash holds beside a canonical artifact: what it reads and what its calls mean. */
export interface References {
  /** The interface of each path's Schema; `null` for a path with none. */
  readonly reads: ReadonlyArray<SchemaInterface>
  /** Each foreign call's `operationFingerprint`; `null` for a named leaf (no definition). */
  readonly calls: ReadonlyArray<OperationFingerprint | null>
}

/**
 * The `References` of `nodes`, each list in the order its entries appear in
 * the canonical JSON text of the payload that holds `nodes` in this order.
 */
export const referencesOf = (
  nodes: ReadonlyArray<Node.Node>,
): Effect.Effect<References, Unhashable | EncodeError> => referencesFrom(nodes, [])

// `chain` is the derived operations whose definitions are being hashed, outermost first.
const referencesFrom = (
  nodes: ReadonlyArray<Node.Node>,
  chain: ReadonlyArray<Node.ForeignOp>,
): Effect.Effect<References, Unhashable | EncodeError> => {
  const leaves: Leaves = { paths: [], calls: [] }
  for (const node of nodes) leavesInTextOrder(node, leaves)
  return Effect.all({
    reads: Effect.forEach(leaves.paths, path =>
      interfaceOfRead(path.ast, formatPath(path.segments)),
    ),
    calls: Effect.forEach(
      leaves.calls,
      (op): Effect.Effect<OperationFingerprint | null, Unhashable | EncodeError> =>
        op.definition === undefined
          ? Effect.succeed(null)
          : definitionDigest(op, op.definition, chain),
    ),
  })
}

/**
 * An expression's hash payload, `{ artifact, reads, calls }`: its canonical
 * artifact and its `References`. `chain` is the derived operations whose
 * definitions are being hashed around it (none for a definition's own claims).
 */
export const exprPayload = (
  node: Node.Node,
  chain: ReadonlyArray<Node.ForeignOp> = [],
  options?: EncodeOptions,
) =>
  Effect.all({
    artifact: hashPayload(wrap<never, unknown>(node), options),
    references: referencesFrom([node], chain),
  }).pipe(Effect.map(({ artifact, references }) => ({ artifact, ...references })))

/** What decides a call of a function or a derived operation: the part both definition hashes share. */
export interface CallTerms {
  /** Each parameter's name and Schema: a call's argument order for an operation, by name for a function. */
  readonly params: ReadonlyArray<readonly [name: string, schema: Schema.Top]>
  readonly result: Option.Option<Schema.Top>
  readonly where: ReadonlyArray<Node.Node>
  readonly obligations: ReadonlyArray<{
    readonly when: Option.Option<Node.Node>
    readonly expr: Node.Node
    readonly schema: Option.Option<Schema.Top>
  }>
  readonly body: Node.Node
}

/** `{ params, result, where, obligations, body }` of `terms`, each expression as `exprPayload` writes it. */
export const callPayload = (terms: CallTerms, chain: ReadonlyArray<Node.ForeignOp>) =>
  Effect.all({
    params: Effect.forEach(terms.params, ([name, schema]) =>
      Effect.map(interfaceOfAst(schema.ast, name), projected => [name, projected] as const),
    ),
    result: Option.match(terms.result, {
      onNone: () => Effect.succeed(null),
      onSome: result => interfaceOfAst(result.ast, 'the result'),
    }),
    where: Effect.forEach(terms.where, clause => exprPayload(clause, chain)),
    obligations: Effect.forEach(terms.obligations, ({ when, expr, schema }) =>
      Effect.all({
        when: Option.match(when, {
          onNone: () => Effect.succeed(null),
          onSome: guard => exprPayload(guard, chain),
        }),
        expr: exprPayload(expr, chain),
        schema: Option.match(schema, {
          onNone: () => Effect.succeed(null),
          onSome: checked => interfaceOfAst(checked.ast, 'an intermediate value'),
        }),
      }),
    ),
    body: exprPayload(terms.body, chain),
  })

// state: a derived operation's hash, kept once computed (a descriptor is frozen); it dies with the descriptor.
const definitionHashes = new WeakMap<Node.ForeignOp, OperationFingerprint>()

const definitionDigest = (
  op: Node.ForeignOp,
  definition: Node.ForeignDefinition,
  chain: ReadonlyArray<Node.ForeignOp>,
): Effect.Effect<OperationFingerprint, Unhashable | EncodeError> => {
  const start = chain.indexOf(op)
  if (start !== -1) {
    const cycle = [...chain.slice(start), op].map(Node.foreignName).join(' -> ')
    return Effect.fail(
      new Unhashable({ reason: 'cycle', detail: `a definition calls itself: ${cycle}` }),
    )
  }
  const known = definitionHashes.get(op)
  if (known !== undefined) return Effect.succeed(known)
  return operationPayloadIn(op, definition, chain).pipe(
    Effect.flatMap(payload => digest(domains.operation, payload)),
    Effect.tap(hash => Effect.sync(() => definitionHashes.set(op, hash))),
  )
}

const operationPayloadIn = (
  op: Node.ForeignOp,
  definition: Node.ForeignDefinition,
  chain: ReadonlyArray<Node.ForeignOp>,
) =>
  callPayload({ ...definition, result: Option.some(definition.result) }, [...chain, op]).pipe(
    Effect.map(parts => ({ ...parts, nulls: op.nulls })),
  )

/** The payload `metakit/operation@1` hashes for a derived operation's descriptor. */
export const operationPayload = (
  op: Node.ForeignOp & { readonly definition: Node.ForeignDefinition },
) => operationPayloadIn(op, op.definition, [])

/** The definition hash of a derived operation's descriptor: what a call of it holds in `calls`. */
export const descriptorFingerprint = (
  op: Node.ForeignOp & { readonly definition: Node.ForeignDefinition },
): Effect.Effect<OperationFingerprint, Unhashable | EncodeError> =>
  definitionDigest(op, op.definition, [])

/**
 * The definition hash (`sha256:<hex>`, domain `metakit/operation@1`) of a
 * derived operation: what decides a call's outcome. That is its parameters'
 * names and interfaces in argument order, its result's interface, its null
 * rule, its `where` clauses, the intermediate checks a composed function
 * makes, and its body, each expression as `Artifact.fingerprint` holds one.
 * A call to it holds this hash, so a changed body changes every caller's
 * fingerprint. Its `id`, `version`, claims and `ensures` are not covered: a
 * renamed operation keeps its hash.
 *
 * Fails with `Unhashable` where the definition holds what an expression's
 * fingerprint refuses, or (`'cycle'`) calls itself through its references.
 */
export const operationFingerprint = (
  op: AnyDerivedOperation,
): Effect.Effect<OperationFingerprint, Unhashable | EncodeError> =>
  descriptorFingerprint(op.descriptor)

/** How many paths and foreign calls an encoded node holds. */
const countLeaves = (node: PortableNode): { readonly paths: number; readonly calls: number } => {
  const sum = (parts: ReadonlyArray<PortableNode>, paths = 0, calls = 0) =>
    parts.reduce(
      (total, part) => {
        const inner = countLeaves(part)
        return { paths: total.paths + inner.paths, calls: total.calls + inner.calls }
      },
      { paths, calls },
    )
  return Match.value(node).pipe(
    Match.tags({
      Lit: () => ({ paths: 0, calls: 0 }),
      Path: () => ({ paths: 1, calls: 0 }),
      Call: ({ op, args }) =>
        sum(
          args,
          0,
          Match.value(op).pipe(Match.tags({ Foreign: () => 1, Core: () => 0 }), Match.exhaustive),
        ),
      If: ({ cond, then: t, otherwise }) => sum([cond, t, otherwise]),
      Match: ({ on, cases, otherwise }) =>
        sum([
          on,
          ...cases.map(([, branch]) => branch),
          ...(otherwise === undefined ? [] : [otherwise]),
        ]),
      Rows: rows =>
        sum(
          [
            Match.value(rows.over).pipe(
              Match.tags({ List: ({ list }) => list, Related: ({ of }) => of }),
              Match.exhaustive,
            ),
            ...(rows.where === undefined ? [] : [rows.where]),
            ...(rows.value === undefined ? [] : [rows.value]),
            ...rows.set.map(([, value]) => value),
          ],
          0,
          rows.op === undefined ? 0 : 1,
        ),
    }),
    Match.exhaustive,
  )
}

/**
 * Compute the deterministic `ArtifactFingerprint` (`sha256:<hex>`, domain
 * `metakit/expr@3`) of an `Expr` or an already-encoded `PortableArtifactV1`:
 * its canonical artifact, the interface of the Schema each path reads
 * (`schemaInterface`), so one tree over `Schema.Int` and over `Schema.String`
 * has two fingerprints, and the `operationFingerprint` of each derived
 * operation it calls, so a changed body changes the fingerprint of every
 * caller. An encoded artifact carries no Schemas or definitions, so each of
 * its paths reads as one with none and each foreign call as a named leaf.
 *
 * Fails with `Unhashable` where the expression holds an `Opaque` node, a
 * literal that is not portable, reads a Schema holding a check with no
 * representation identity, or calls a definition that reaches itself, and
 * with the encoder's other errors (a limit, an arity) as themselves.
 *
 * A fingerprint identifies one canonical portable definition — it is neither
 * an authorization token nor a proof of correctness.
 */
export const fingerprint = (
  input: Expr<never, unknown> | PortableArtifactV1,
  options?: EncodeOptions,
): Effect.Effect<ArtifactFingerprint, Unhashable | EncodeError> =>
  (isPortableArtifact(input)
    ? Effect.sync(() => {
        const count = countLeaves(input.node)
        return {
          artifact: canonicalArtifact(input),
          reads: Array.from({ length: count.paths }, (): SchemaInterface => null),
          calls: Array.from({ length: count.calls }, (): OperationFingerprint | null => null),
        }
      })
    : exprPayload(input.node, [], options)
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
