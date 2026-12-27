/**
 * Internal helpers for wrapping `Node`s into typed `Expr<Env, A>` values and
 * accepting either an `Expr<Env, A>` or a plain literal `A` at call sites.
 */
import { Equal, Hash, Inspectable, Pipeable, type Schema } from 'effect'
import { noteMade } from '../madeBy.js'
import * as Node from '../node.js'
import { literalKey, termKey } from '../nodeKey.js'
import { type Authentic, isPathMember, made, pathMemberName } from '../made.js'
import { dataLiteral, ownNode, scalar, type Scalar } from '../nodeTree.js'
import type { Expr, Path } from '../path.js'
import { nodeOf, claimsTerm, ExprTypeId, isExpr, NOT_MADE_HERE, refuseClaim } from '../term.js'

export { claimsTerm, isExpr, nodeOf, refuseClaim } from '../term.js'

const prototypeFor = (key: typeof Node.key, identity: typeof Node.key) => {
  function shown(this: { readonly node: Node.Node }): string {
    return `Expr(${key(nodeOf(this))})`
  }

  return {
    pipe(this: unknown) {
      return Pipeable.pipeArguments(this, arguments)
    },
    [Equal.symbol](this: { readonly node: Node.Node }, that: unknown): boolean {
      if (!isExpr(that)) return false
      const left = nodeOf(this)
      const id = identity(left)
      const right = that.node
      return left._tag === right._tag && id === identity(right)
    },
    [Hash.symbol](this: { readonly node: Node.Node }): number {
      return Hash.string(termKey(nodeOf(this)))
    },
    toJSON(this: { readonly node: Node.Node }) {
      return { _id: 'metakit/Expr', expr: key(nodeOf(this)) }
    },
    toString: shown,
    [Inspectable.NodeInspectSymbol]: shown,
  }
}

const wrapped = <Env, A, Own extends object = {}>(
  exprProto: object,
  node: Authentic<Node.Node> | Node.Lit,
  own?: Own,
): Expr<Env, A> & Own =>
  made(
    'term',
    Object.assign(Object.create(exprProto) as Expr<Env, A> & Own, own, {
      // cast: phantom brand: the type says what the expression reads and gives, which no value holds.
      [ExprTypeId]: undefined as never,
      node,
    }),
  )

const general = /* @__PURE__ */ prototypeFor(Node.key, termKey)
const asLiteral = /* @__PURE__ */ prototypeFor(literalKey, literalKey)

/**
 * Either an `Expr<Env, A>` or a plain literal value `A`. `Path` is named beside `Expr`, though
 * every path is an expression, so that inference from a union of expressions and paths
 * (`pick([Expr.lit(0), row.n])`) matches each member and reads the union of their values: a
 * member no named form matches would be read as a literal, at a lower priority, and dropped.
 */
export type ExprInput<Env, A> = Expr<Env, A> | Path<Env, A> | A

/**
 * An operand of any value: an expression, whose environment `E` is inferred (a union of
 * expressions too), or a literal. Not `ExprInput<E, unknown>`, which is `unknown` and infers nothing.
 */
export type AnyInput<E> = Expr<E, unknown> | {} | null

/**
 * `NoInfer<A>`, applied to each member of a union: a value then does not widen `A`, and a
 * literal of any member is still picked by its tag (`NoInfer` on the whole union hides the
 * members from discrimination, so only the first accepted a literal).
 */
export type NoInferEach<A> = A extends unknown ? NoInfer<A> : never

/** Extract the `Env` required by an `ExprInput` (`unknown` for plain literals). */
export type EnvOfInput<T> = T extends Expr<infer E, unknown> ? E : unknown

/** Extract the output value type of an `ExprInput`. */
export type ValueOfInput<T> = T extends Expr<never, infer A> ? A : T

/**
 * `null` where a value `V` inferred through `ExprInput<_, V>` may be null. An intersection, not
 * a conditional, so over a type parameter it is read at the constraint: `A & null` is `never`
 * for `A extends number`.
 */
export type NullIn<V> = V & null

/** `null` where the input may be null: what a null-strict operator's result then may be. */
export type NullOf<T> = null extends ValueOfInput<T> ? null : never

/** Convert a union of environments into their intersection. */
export type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never

/**
 * What every input among `V` (a union of inputs) needs: the intersection of their environments,
 * `unknown` where none needs anything. It distributes over the inputs, never over an environment:
 * a conditional over an environment that is a type parameter `E` is deferred, and an
 * `Expr<E & UnionToIntersection<E>, A>` is no `Expr<E, A>`, so a builder generic in its
 * environment could not return what it built. No inputs (`V` is `never`) need nothing: checkers
 * disagree on what inferring from the empty union gives, so that case is answered first. An
 * input typed `Expr<never, A>` is an input, not an empty union: it may need anything (`never`).
 */
export type EnvOfEach<V> = [V] extends [never]
  ? unknown
  : (V extends unknown ? (env: EnvOfInput<V>) => void : never) extends (env: infer I) => void
    ? I
    : never

/**
 * Wrap a `Node` as a typed `Expr<Env, A>`, frozen; throws where this copy of MetaKit did not make it. `own` holds the fields a
 * layer's own terms carry beside the node (a rule's name): given here, since a
 * copy of a term with a field added is no term.
 */
export const wrap = <Env, A, Own extends object = {}>(
  node: Node.Node,
  own?: Own,
): Expr<Env, A> & Own => wrapped(general, ownNode(node), own)
export const literalTerm = <A>(value: A): Expr<unknown, A> => wrapped(asLiteral, literal(value))

/**
 * The record Schemas an expression knows for nodes inside it, by node identity, until a node
 * carries its type. They ride on the expression, never on the node: one node can sit in two
 * expressions that know it by different Schemas, and a Schema written onto the node would let
 * the later overwrite the earlier.
 */
const RecordSchemasKey: unique symbol = Symbol.for('metakit/Rec.schemas')

/** A node inside an expression and the record Schema the expression knows it by. */
type CarriedRecord = readonly [node: Node.Node, schema: Schema.Struct<Schema.Struct.Fields>]

type Carrying = Expr<never, unknown> & {
  readonly [RecordSchemasKey]?: ReadonlyArray<CarriedRecord>
}

const noRecords: ReadonlyArray<CarriedRecord> = []

/** The record Schemas `input` carries: none for a literal. */
export const carriedRecords = (input: unknown): ReadonlyArray<CarriedRecord> => {
  if (!isExpr(input)) return noRecords
  const term: Carrying = input
  return term[RecordSchemasKey] ?? noRecords
}

/**
 * `node` as an expression carrying what `inputs` carry, and `own` for `node` itself. `Says` is what
 * its type tells of the place its arms were read from (`Path.StoredAt`); nothing is there to hold.
 */
export const wrapOver = <Env, A, Says = unknown>(
  node: Node.Node,
  inputs: ReadonlyArray<unknown>,
  own?: Schema.Struct<Schema.Struct.Fields>,
): Expr<Env, A> & Says => {
  // Most terms carry none: no allocation until one does.
  let carried: Set<CarriedRecord> | undefined
  for (const input of inputs) {
    for (const record of carriedRecords(input)) (carried ??= new Set()).add(record)
  }
  if (own !== undefined) {
    ;(carried ??= new Set()).add([node, own])
    noteMade(node, own.ast)
  }
  const over = wrap<Env, A>(
    node,
    carried === undefined ? undefined : { [RecordSchemasKey]: [...carried] },
  )
  // cast: `Says` is a type with no value behind it, as an accessor's `StoredAt` is.
  return over as Expr<Env, A> & Says
}

/** Why what a path has under a name of its own is no value, and the call that reads the field meant. */
const ownNotField = (value: unknown): string => {
  const name = pathMemberName(value)
  return `must not hold a path's own ${name}; read a field of that name with Path.at(path, '${name}')`
}

/**
 * Why a value outside MetaKit's value domain is refused, which no reader can
 * hold: `undefined` (it has no wire form, and readers disagree on it:
 * evaluation takes it as present, residualize as null), a bigint, a symbol, a
 * function, or an object that is neither a plain list nor plain (a `Date`, a
 * `Map`, a class instance, an `Array` subclass). An expression is named, so
 * the refusal can name `Rec.make`.
 */
const outsideDomain = (value: unknown): string =>
  isExpr(value)
    ? 'must not hold an expression; build a record of expressions with Rec.make(Schema, { ... })'
    : claimsTerm(value)
      ? `must not hold ${NOT_MADE_HERE}`
      : isPathMember(value)
        ? ownNotField(value)
        : `must be a number, boolean, string, null, array or plain object; got ${typeof value === 'object' ? 'another object (encode a Date by getTime(), a Map or Set as an array)' : typeof value}`

/** A literal node of `value`; throws where the value is one no reader can hold. */
export const literal = (value: unknown): Node.Lit => dataLiteral(value, outsideDomain)

/** Convert an `ExprInput` (either an `Expr` or a literal) to a `Node`. */
export const toNode = <Env, A>(input: ExprInput<Env, A>): Node.Node =>
  isExpr(input) ? input.node : literal(input)

/**
 * `input` as an expression. A builder that writes an argument at two places of
 * a term takes it through this first: each conversion reads a caller's list or
 * record, and one that answers otherwise the second time would be two literals.
 */
export const termOf = <Env, A>(input: ExprInput<Env, A>): Expr<Env, A> =>
  isExpr(input) ? input : wrap(toNode(input))

/** Build a `Call` expression from an operator, core or foreign, and argument `ExprInput`s. */
export const call = <Env, A>(
  op: Node.AnyOp,
  args: ReadonlyArray<ExprInput<Env, unknown>>,
): Expr<Env, A> => wrapOver<Env, A>(Node.Call({ op, args: args.map(toNode) }), args)

/** An operand of an operator over scalars: an expression, or a scalar itself. */
type ScalarInput = Expr<never, unknown> | Scalar

/** The node of an operand of an operator over scalars. */
export const scalarNode = (input: ScalarInput): Node.Node => {
  refuseClaim(input)
  if (isExpr(input)) return input.node
  if (isPathMember(input)) throw new Error(`[metakit] a literal ${ownNotField(input)}`)
  return scalar(input)
}

/** `call` of an operator each of whose arguments is an expression or a scalar. */
export const scalarCall = <Env, A>(
  op: Node.AnyOp,
  args: ReadonlyArray<ScalarInput>,
): Expr<Env, A> => wrapOver<Env, A>(Node.Call({ op, args: args.map(scalarNode) }), args)
