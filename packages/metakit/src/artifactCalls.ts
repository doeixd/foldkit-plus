/**
 * What a call means beyond its name: a derived operation's definition hash
 * and a primitive's signature hash, which a call's entry holds as `calls`.
 */
import { Effect, Option, type Schema } from 'effect'
import type { EncodeError } from './artifactSchema.js'
import { format as formatPath } from './path.js'
import {
  noHash,
  tableWith,
  type NodeTable,
  type Readers,
  type TableOptions,
} from './artifactTable.js'
import { digest, domains, Unhashable, type Digest } from './hash.js'
import * as Node from './node.js'
import { genericOf } from './operationDefine.js'
import type { AnyDerivedOperation } from './operationDerived.js'
import { relationDigest } from './relationHash.js'
import { interfaceOfAst, interfaceOfRead } from './schemaInterface.js'

/** Content hash of a derived operation's definition (`sha256:<hex>`, domain `metakit/operation@2`). */
export type OperationFingerprint = Digest<'operation'>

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

const orNull = <A, B, E>(
  option: Option.Option<A>,
  some: (value: A) => Effect.Effect<B, E>,
): Effect.Effect<B | null, E> =>
  Option.match(option, {
    onNone: (): Effect.Effect<B | null, E> => Effect.succeed(null),
    onSome: some,
  })

/**
 * `{ params, result, where, obligations, body }` of `terms`, each expression
 * as its node hash. `chain` is the derived operations whose definitions are
 * being hashed around it, so a definition that reaches itself is refused.
 */
export const callPayload = (terms: CallTerms, chain: ReadonlyArray<Node.ForeignOp>) =>
  Effect.gen(function* () {
    const expressions = [
      ...terms.where,
      ...terms.obligations.flatMap(({ when, expr }) => [...Option.toArray(when), expr]),
      terms.body,
    ]
    const hashes = yield* rootHashes(expressions, { chain })
    let next = 0
    const take = () => hashes[next++]!
    const where = terms.where.map(take)
    const obligations = yield* Effect.forEach(terms.obligations, ({ when, schema }) =>
      Effect.gen(function* () {
        const guard = Option.isSome(when) ? take() : null
        const expr = take()
        return {
          when: guard,
          expr,
          schema: yield* orNull(schema, checked =>
            interfaceOfAst(checked.ast, 'an intermediate value'),
          ),
        }
      }),
    )
    return {
      params: yield* Effect.forEach(terms.params, ([name, schema]) =>
        Effect.map(interfaceOfAst(schema.ast, name), projected => [name, projected] as const),
      ),
      result: yield* orNull(terms.result, result => interfaceOfAst(result.ast, 'the result')),
      where,
      obligations,
      body: take(),
    }
  })

// state: a derived operation's hash, kept once computed (a descriptor is frozen); it dies with the descriptor.
const definitionHashes = new WeakMap<Node.ForeignOp, OperationFingerprint>()

const definitionDigest = (
  op: Node.ForeignOp,
  definition: Node.ForeignDefinition,
  chain: ReadonlyArray<Node.ForeignOp>,
): Effect.Effect<OperationFingerprint, EncodeError> => {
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

/** The payload `metakit/operation@2` hashes for a derived operation's descriptor. */
export const operationPayload = (
  op: Node.ForeignOp & { readonly definition: Node.ForeignDefinition },
) => operationPayloadIn(op, op.definition, [])

/** The definition hash of a derived operation's descriptor: what a call of it holds in `calls`. */
export const descriptorFingerprint = (
  op: Node.ForeignOp & { readonly definition: Node.ForeignDefinition },
): Effect.Effect<OperationFingerprint, EncodeError> => definitionDigest(op, op.definition, [])

/**
 * The definition hash (`sha256:<hex>`, domain `metakit/operation@2`) of a
 * derived operation: what decides a call's outcome. That is its parameters'
 * names and interfaces in argument order, its result's interface, its null
 * rule, its `where` clauses, the intermediate checks a composed function
 * makes, and its body, each expression as its node hash. A call to it holds
 * this hash, so a changed body changes every caller's fingerprint. Its `id`,
 * `version`, claims and `ensures` are not covered: a renamed operation keeps
 * its hash.
 *
 * Fails with `Unhashable` where the definition holds what an expression's
 * fingerprint refuses, or (`'cycle'`) calls itself through its references.
 */
export const operationFingerprint = (
  op: AnyDerivedOperation,
): Effect.Effect<OperationFingerprint, EncodeError> => descriptorFingerprint(op.descriptor)

// state: a primitive's signature hash, kept per descriptor.
const signatureHashes = new WeakMap<Node.ForeignOp, Digest<'signature'>>()

/** The hash of a primitive's declared signature: its argument Schemas' interfaces in order and its result's. */
export const signatureDigest = (
  op: Node.ForeignOp,
  args: ReadonlyArray<Schema.Top>,
): Effect.Effect<Digest<'signature'>, EncodeError> => {
  const known = signatureHashes.get(op)
  if (known !== undefined) return Effect.succeed(known)
  const name = Node.foreignName(op)
  return Effect.all({
    args: Effect.forEach(args, (schema, i) => interfaceOfAst(schema.ast, `${name} argument ${i}`)),
    result: orNull(Option.fromUndefinedOr(op.result), result =>
      interfaceOfAst(result.ast, `${name} result`),
    ),
  }).pipe(
    Effect.flatMap(payload => digest(domains.signature, payload)),
    Effect.tap(hash => Effect.sync(() => signatureHashes.set(op, hash))),
  )
}

// state: a name for each instantiation with a Schema that has no interface, unique to its descriptor in this process.
const unnamedInstantiations = new WeakMap<Node.ForeignOp, string>()
// state: how many names `unnamedInstantiations` has given, so none is given twice.
let unnamedCount = 0

/**
 * The name evidence about `op` is kept under. An operation declared at fixed
 * Schemas is named by `id@version`. An instantiation of a generic operation
 * adds its signature hash, since a law can hold at one instantiation and fail
 * at another; where one of its Schemas has no interface, the name is unique to
 * the descriptor in this process, so only a check of that descriptor closes it.
 */
export const instantiationName = (op: Node.ForeignOp): string => {
  const name = Node.foreignName(op)
  if (genericOf(op) === undefined || op.args === undefined) return name
  return Option.match(Effect.runSync(Effect.option(signatureDigest(op, op.args))), {
    onSome: hash => `${name}#${hash}`,
    onNone: () => {
      const known = unnamedInstantiations.get(op)
      if (known !== undefined) return known
      const local = `${name}#local-${(unnamedCount += 1)}`
      unnamedInstantiations.set(op, local)
      return local
    },
  })
}

/**
 * What a call of `op` holds as `calls`: a derived operation's definition
 * hash, a primitive's signature hash where `Operation.define` declared its
 * Schemas, and `null` for an operation that declares neither.
 */
export const callsOf = (
  op: Node.ForeignOp,
  chain: ReadonlyArray<Node.ForeignOp>,
): Effect.Effect<string | null, EncodeError> => {
  if (op.definition !== undefined) return definitionDigest(op, op.definition, chain)
  if (op.args !== undefined) return signatureDigest(op, op.args)
  return Effect.succeed(null)
}

const isDerived = (
  op: Node.ForeignOp,
): op is Node.ForeignOp & { readonly definition: Node.ForeignDefinition } =>
  op.definition !== undefined

/** The derived operations `nodes` call (a call or a fold's `op`), each once, in the order a walk meets them. */
export const derivedCallsOf = (
  nodes: ReadonlyArray<Node.Node>,
): ReadonlyArray<Node.ForeignOp & { readonly definition: Node.ForeignDefinition }> => {
  const found = new Set<Node.ForeignOp & { readonly definition: Node.ForeignDefinition }>()
  const seen = new Set<Node.Node>()
  const note = (op: Node.ForeignOp) => {
    if (isDerived(op)) found.add(op)
  }
  const visit = (node: Node.Node): void => {
    if (seen.has(node)) return
    seen.add(node)
    Node.$match(node, {
      Lit: () => {},
      Opaque: () => {},
      Path: () => {},
      Call: ({ op, args }) => {
        args.forEach(visit)
        if (Node.isForeign(op)) note(op)
      },
      If: ({ cond, then: t, otherwise }) => [cond, t, otherwise].forEach(visit),
      Match: ({ on, cases, otherwise }) =>
        [on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)].forEach(visit),
      Rows: rows => {
        visit(Node.rowsSource(rows.over))
        Node.rowsBody(rows).forEach(visit)
        if (rows.op !== undefined) note(rows.op)
      },
    })
  }
  nodes.forEach(visit)
  return [...found]
}

/** What every hash's entries hold: each path's interface, what each foreign call means and which relation a fold reads. */
const readers: Readers = {
  read: path => interfaceOfRead(path.ast, formatPath(path.segments)),
  calls: callsOf,
  relation: relationDigest,
}

/** The table of `roots` as an artifact and every hash hold it (`tableWith` with each path's interface, each call's meaning and each relation's digest). */
export const nodeTable = (
  roots: ReadonlyArray<Node.Node>,
  options?: TableOptions,
): Effect.Effect<NodeTable, EncodeError> => tableWith(roots, readers, options)

/** `nodeTable` for a hash: an `Opaque` node or a literal JSON cannot write fails as `Unhashable`. */
export const hashTable = (
  roots: ReadonlyArray<Node.Node>,
  options?: TableOptions,
): Effect.Effect<NodeTable, EncodeError> =>
  nodeTable(roots, options).pipe(
    Effect.catchTag('UnsupportedNodeError', error => Effect.fail(noHash(error))),
  )

/** The hash of each of `roots`, in order. */
export const rootHashes = (
  roots: ReadonlyArray<Node.Node>,
  options?: TableOptions,
): Effect.Effect<ReadonlyArray<Digest<'expr'>>, EncodeError> =>
  Effect.map(hashTable(roots, options), table => table.roots.map(index => table.hashes[index]!))
