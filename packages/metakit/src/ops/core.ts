/**
 * Internal helpers for wrapping `Node`s into typed `Expr<Env, A>` values and
 * accepting either an `Expr<Env, A>` or a plain literal `A` at call sites.
 */
import { Equal, Hash, Inspectable, Pipeable, type Schema } from 'effect'
import * as Node from '../node.js'
import { made } from '../made.js'
import type { Expr, Path } from '../path.js'
import { isPlainObject } from '../plain.js'
import { wellFormed } from '../portable.js'
import { claimsTerm, ExprTypeId, isExpr, NOT_MADE_HERE } from '../term.js'

export { claimsTerm, isExpr, nodeOf, refuseClaim } from '../term.js'

function shown(this: { readonly node: Node.Node }): string {
  return `Expr(${Node.key(this.node)})`
}

const exprProto = /*#__PURE__*/ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  [Equal.symbol](this: { readonly node: Node.Node }, that: unknown): boolean {
    return isExpr(that) && Node.key(this.node) === Node.key(that.node)
  },
  [Hash.symbol](this: { readonly node: Node.Node }): number {
    return Hash.string(Node.key(this.node))
  },
  toJSON(this: { readonly node: Node.Node }) {
    return { _id: 'metakit/Expr', expr: Node.key(this.node) }
  },
  toString: shown,
  [Inspectable.NodeInspectSymbol]: shown,
}))()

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
 * Wrap a raw `Node` as a typed `Expr<Env, A>`, frozen. `own` holds the fields a
 * layer's own terms carry beside the node (a rule's name): given here, since a
 * copy of a term with a field added is no term.
 */
export const wrap = <Env, A, Own extends object = {}>(
  node: Node.Node,
  own?: Own,
): Expr<Env, A> & Own =>
  made(
    'term',
    Object.freeze(
      Object.assign(Object.create(exprProto) as Expr<Env, A> & Own, own, {
        // cast: phantom brand: the type says what the expression reads and gives, which no value holds.
        [ExprTypeId]: undefined as never,
        node,
      }),
    ),
  )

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

const isCarrying: (value: unknown) => value is Carrying = isExpr

const noRecords: ReadonlyArray<CarriedRecord> = []

/** The record Schemas `input` carries: none for a literal. */
export const carriedRecords = (input: unknown): ReadonlyArray<CarriedRecord> =>
  (isCarrying(input) && input[RecordSchemasKey]) || noRecords

/** `node` as an expression carrying what `inputs` carry, and `own` for `node` itself. */
export const wrapOver = <Env, A>(
  node: Node.Node,
  inputs: ReadonlyArray<unknown>,
  own?: Schema.Struct<Schema.Struct.Fields>,
): Expr<Env, A> => {
  // Most terms carry none: no allocation until one does.
  let carried: Set<CarriedRecord> | undefined
  for (const input of inputs) {
    for (const record of carriedRecords(input)) (carried ??= new Set()).add(record)
  }
  if (own !== undefined) (carried ??= new Set()).add([node, own])
  return wrap(node, carried === undefined ? undefined : { [RecordSchemasKey]: [...carried] })
}

/** Throws that a literal `why`. */
function refuseLiteral(why: string): never {
  throw new Error(`[metakit] a literal ${why}`)
}

/**
 * Whether a value is outside MetaKit's value domain, which no reader can hold: `undefined`, a
 * bigint, a symbol, a function, or an object that is neither a plain array nor plain (a `Date`,
 * a `Map`, a class instance, an `Array` subclass), at any depth. 0 inside, 1 outside, 2 where an
 * expression sits anywhere inside, so the refusal can name `Rec.make`; ranked so one walk keeps
 * the worst it meets, by descriptors, running no accessor.
 */
const outsideDomain = (value: unknown, ancestors: ReadonlySet<object> = new Set()): 0 | 1 | 2 => {
  // `undefined` has no wire form (JSON drops it from an object and writes null in an array),
  // and readers disagree on it: evaluation takes it as present, residualize as null.
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return 0
  if (typeof value !== 'object') return 1
  if (isExpr(value)) return 2
  if (claimsTerm(value)) refuseLiteral(`must not hold ${NOT_MADE_HERE}`)
  if (ancestors.has(value))
    refuseLiteral('must not contain itself: a cyclic object has no finite value')
  const isArray = Array.isArray(value)
  if (isArray ? Object.getPrototypeOf(value) !== Array.prototype : !isPlainObject(value)) return 1
  let worst: 0 | 1 | 2 = 0
  const inside = new Set(ancestors).add(value)
  const names = new Set<string>()
  // Descriptors, not reads: an accessor is outside the domain and is never run; a symbol key or non-enumerable property holds no value a reader reaches.
  for (const [at, key] of Reflect.ownKeys(value).entries()) {
    if (isArray) {
      // A list's own keys are its positions in order, then `length`: a hole or a property of another name breaks the run.
      if (key !== (at === value.length ? 'length' : `${at}`)) worst = 1
      if (key === 'length') continue
    }
    const descriptor =
      typeof key === 'symbol' ? undefined : Object.getOwnPropertyDescriptor(value, key)
    if (!isArray && descriptor?.enumerable) {
      const name = wellFormed(String(key))
      if (names.has(name))
        refuseLiteral(
          'record must not hold distinct keys that normalize to the same well-formed text',
        )
      names.add(name)
    }
    const here =
      descriptor?.enumerable && 'value' in descriptor ? outsideDomain(descriptor.value, inside) : 1
    if (here === 2) return 2
    if (here > worst) worst = here
  }
  return worst
}

/** A literal node of `value`; throws where the value is one no reader can hold. */
export const literal = (value: unknown): Node.Node => {
  const outside = outsideDomain(value)
  if (outside === 2)
    refuseLiteral(
      'must not hold an expression; build a record of expressions with Rec.make(Schema, { ... })',
    )
  if (outside === 1)
    refuseLiteral(
      `must be a number, boolean, string, null, array or plain object; got ${typeof value === 'object' ? 'a value holding one that is not (encode a Date as date.getTime(), a Map or Set as an array or object)' : typeof value}`,
    )
  return Node.Lit({ value })
}

/** Convert an `ExprInput` (either an `Expr` or a literal) to a `Node`. */
export const toNode = <Env, A>(input: ExprInput<Env, A>): Node.Node =>
  isExpr(input) ? input.node : literal(input)

/** Build a `Call` expression from an operator, core or foreign, and argument `ExprInput`s. */
export const call = <Env, A>(
  op: Node.AnyOp,
  args: ReadonlyArray<ExprInput<Env, unknown>>,
): Expr<Env, A> => wrapOver<Env, A>(Node.Call({ op, args: args.map(toNode) }), args)
