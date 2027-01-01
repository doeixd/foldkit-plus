/**
 * Internal helpers for wrapping `Node`s into typed `Expr<Env, A>` values and
 * accepting either an `Expr<Env, A>` or a plain literal `A` at call sites.
 */
import type { Schema } from 'effect'
import { noteMade } from '../madeBy.js'
import * as Node from '../node.js'
import { asLiteral, wrapped, wrap } from '../termPrototype.js'
export { wrap } from '../termPrototype.js'
import { dataLiteral, scalar, type Scalar } from '../nodeTree.js'
import type { Expr, Path } from '../path.js'
import { nodeOf, claimsTerm, isExpr, NOT_MADE_HERE, refuseClaim } from '../term.js'

export { claimsTerm, isExpr, nodeOf, refuseClaim } from '../term.js'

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
      : `must be a number, boolean, string, null, array or plain object; got ${typeof value === 'object' ? 'another object (encode a Date by getTime(), a Map or Set as an array)' : typeof value}`

/** A literal node of `value`; throws where the value is one no reader can hold. */
export const literal = (value: unknown): Node.Lit => dataLiteral(value, outsideDomain)

/** Convert an `ExprInput` (either an `Expr` or a literal) to a `Node`. */
export const toNode = <Env, A>(input: ExprInput<Env, A>): Node.Node =>
  isExpr(input) ? nodeOf(input) : literal(input)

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
  if (isExpr(input)) return nodeOf(input)
  return scalar(input)
}

/** `call` of an operator each of whose arguments is an expression or a scalar. */
export const scalarCall = <Env, A>(
  op: Node.AnyOp,
  args: ReadonlyArray<ScalarInput>,
): Expr<Env, A> => wrapOver<Env, A>(Node.Call({ op, args: args.map(scalarNode) }), args)
