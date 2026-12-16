/**
 * Internal helpers for wrapping `Node`s into typed `Expr<Env, A>` values and
 * accepting either an `Expr<Env, A>` or a plain literal `A` at call sites.
 */
import { Equal, Hash, Inspectable, Pipeable } from 'effect'
import * as Node from '../node.js'
import { ExprTypeId, type Expr, type Path } from '../path.js'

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
  toString(this: { readonly node: Node.Node }) {
    return `Expr(${Node.key(this.node)})`
  },
  [Inspectable.NodeInspectSymbol](this: { readonly node: Node.Node }) {
    return `Expr(${Node.key(this.node)})`
  },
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

type NonUnknown<T> = unknown extends T ? never : T
type ExprEnv<T> = T extends Expr<infer E, unknown> ? NonUnknown<E> : never

/** What every expression among the inputs `V` (a union) needs: `unknown` where none needs anything. */
export type EnvOfEach<V> = [ExprEnv<V>] extends [never] ? unknown : UnionToIntersection<ExprEnv<V>>

/** Wrap a raw `Node` as a typed `Expr<Env, A>`. */
export const wrap = <Env, A>(node: Node.Node): Expr<Env, A> =>
  Object.assign(Object.create(exprProto) as Expr<Env, A>, {
    // cast: phantom brand: the symbol property exists only in the type, never at runtime.
    [ExprTypeId]: undefined as never,
    node,
  })

/** True when `value` is an `Expr` (including a `Path`). */
export const isExpr = (value: unknown): value is Expr<never, unknown> =>
  typeof value === 'object' && value !== null && ExprTypeId in value

/** A value outside MetaKit's value domain, which no reader can hold: `undefined`, a bigint, a symbol, a function, or an object that is neither a plain array nor plain (a `Date`, a `Map`, a class instance, an `Array` subclass), at any depth. */
const outsideDomain = (value: unknown, ancestors: ReadonlySet<object> = new Set()): boolean => {
  // `undefined` has no wire form (JSON drops it from an object and writes null in an array),
  // and readers disagree on it: evaluation takes it as present, residualize as null.
  if (
    value === undefined ||
    typeof value === 'bigint' ||
    typeof value === 'symbol' ||
    typeof value === 'function'
  ) {
    return true
  }
  if (typeof value !== 'object' || value === null) return false
  if (ancestors.has(value)) {
    throw new Error(
      '[metakit] a literal must not contain itself: a cyclic object has no finite value',
    )
  }
  const isArray = Array.isArray(value)
  if (!isArray) {
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return true
  } else if (Object.getPrototypeOf(value) !== Array.prototype) {
    return true
  } else {
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) return true
    }
  }
  const inside = new Set(ancestors).add(value)
  // Descriptors, not reads: an accessor is outside the domain and is never run; a symbol key holds no value a reader reaches.
  return Reflect.ownKeys(value).some(key => {
    if (isArray && key === 'length') return false
    if (typeof key === 'symbol') return true
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    return !('value' in descriptor) || outsideDomain(descriptor.value, inside)
  })
}

/** True where an expression sits inside `value`, at any depth: the record of expressions `Rec.make` builds. */
const holdsExpr = (value: unknown, seen: Set<object> = new Set()): boolean => {
  if (typeof value !== 'object' || value === null || seen.has(value)) return false
  if (isExpr(value)) return true
  seen.add(value)
  return Object.values(value).some(inner => holdsExpr(inner, seen))
}

/** A literal node of `value`; throws where the value is one no reader can hold. */
export const literal = (value: unknown): Node.Node => {
  if (outsideDomain(value)) {
    if (holdsExpr(value)) {
      throw new Error(
        '[metakit] a literal must not hold an expression; build a record of expressions with Rec.make(Schema, { ... })',
      )
    }
    throw new Error(
      `[metakit] a literal must be a number, boolean, string, null, array or plain object; got ${typeof value === 'object' ? 'a value holding one that is not (encode a Date as date.getTime(), a Map or Set as an array or object)' : typeof value}`,
    )
  }
  return Node.Lit({ value })
}

/** Convert an `ExprInput` (either an `Expr` or a literal) to a `Node`. */
export const toNode = <Env, A>(input: ExprInput<Env, A>): Node.Node =>
  isExpr(input) ? input.node : literal(input)

/** Build a `Call` expression from an operator, core or foreign, and argument `ExprInput`s. */
export const call = <Env, A>(
  op: Node.AnyOp,
  args: ReadonlyArray<ExprInput<Env, unknown>>,
): Expr<Env, A> => wrap<Env, A>(Node.Call({ op, args: args.map(toNode) }))
