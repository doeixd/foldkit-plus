/**
 * The constructors of an expression (`Expr.lit`, `all`, `any`, `not`,
 * `implies`, `when`, `andThen`, `orElse`, `opaque`, `in`, `lift`) and its read footprint
 * (`Expr.reads`, a walk of its shape): what a term is made of, apart from
 * the readers `exprRead.ts` holds, so building a term reaches no reader.
 * `expr.ts` groups both as the `Expr` namespace.
 */
import { Data, Option, Schema } from 'effect'
import * as Node from './node.js'
import * as Bool from './ops/bool.js'
import * as Eq from './ops/eq.js'
import {
  isExpr,
  literal,
  toNode,
  wrap,
  type EnvOfInput,
  type ExprInput,
  type NullIn,
  type NullOf,
  type UnionToIntersection,
} from './ops/core.js'
import { readsOfNode } from './ops/reads.js'
import * as Path from './path.js'
import type { Expr as ExprType, Path as PathType, PathAccessor } from './path.js'

/**
 * What `lit` takes: a string, number, boolean, null, or an array or object type of these.
 * An interface or class (`Date`, `Map`, `Set`, `Option`) has no index signature, so it is refused at the call.
 */
export type PlainLiteral =
  | string
  | number
  | boolean
  | null
  | readonly PlainLiteral[]
  | { readonly [key: string]: PlainLiteral }

/** Construct a constant expression. */
export const lit = <const A extends PlainLiteral>(value: A): ExprType<unknown, A> =>
  wrap(literal(value))

type TupleEnv<Terms extends ReadonlyArray<ExprInput<never, unknown>>> = Terms extends readonly []
  ? unknown
  : UnionToIntersection<EnvOfInput<Terms[number]>>

/** Balance the tree without changing leaf order, so the first refusal still wins. */
const joined = (
  op: Node.Op,
  empty: boolean,
  terms: ReadonlyArray<ExprInput<never, boolean | null>>,
): Node.Node => {
  const join = (from: number, until: number): Node.Node => {
    if (until - from === 1) return toNode(terms[from]!)
    const middle = from + Math.floor((until - from) / 2)
    return Node.Call({ op, args: [join(from, middle), join(middle, until)] })
  }
  return terms.length === 0 ? Node.Lit({ value: empty }) : join(0, terms.length)
}

/** Conjunction in a balanced tree, preserving term order (empty = `true`). */
export const all = <const Terms extends ReadonlyArray<ExprInput<never, boolean | null>>>(
  ...terms: Terms
): ExprType<TupleEnv<Terms>, boolean | NullOf<Terms[number]>> =>
  wrap(joined(Bool.andOp, true, terms))

/** Disjunction in a balanced tree, preserving term order (empty = `false`). */
export const any = <const Terms extends ReadonlyArray<ExprInput<never, boolean | null>>>(
  ...terms: Terms
): ExprType<TupleEnv<Terms>, boolean | NullOf<Terms[number]>> =>
  wrap(joined(Bool.orOp, false, terms))

/** Logical negation. */
export const not = Bool.not

/** Logical implication (`condition => then`, equivalent to `!condition || then`). */
export const implies = <E1, E2, C extends boolean | null, T extends boolean | null>(
  condition: ExprInput<E1, C>,
  then: ExprInput<E2, T>,
): ExprType<E1 & E2, boolean | NullIn<C> | NullIn<T>> =>
  wrap(Node.Call({ op: Bool.orOp, args: [Bool.not(condition).node, toNode(then)] }))

const RecordSchemaKey: unique symbol = Symbol.for('metakit/Rec.schema')

/** Two-way conditional expression; a null condition gives null. */
export const when = <EC, ET, EE, C extends boolean | null, const T, const E>(
  cond: ExprInput<EC, C>,
  branches: { readonly then: ExprInput<ET, T>; readonly else: ExprInput<EE, E> },
): ExprType<EC & ET & EE, T | E | NullIn<C>> => {
  const expr = wrap<EC & ET & EE, T | E | NullIn<C>>(
    Node.If({
      cond: toNode(cond),
      then: toNode(branches.then),
      otherwise: toNode(branches.else),
    }),
  )
  const thenSchema = isExpr(branches.then)
    ? (branches.then as { readonly [RecordSchemaKey]?: unknown })[RecordSchemaKey]
    : undefined
  const elseSchema = isExpr(branches.else)
    ? (branches.else as { readonly [RecordSchemaKey]?: unknown })[RecordSchemaKey]
    : undefined
  const carried =
    thenSchema !== undefined && (elseSchema === thenSchema || branches.else === null)
      ? thenSchema
      : elseSchema !== undefined && branches.then === null
        ? elseSchema
        : undefined
  return carried === undefined ? expr : Object.assign(expr, { [RecordSchemaKey]: carried })
}

/**
 * What `andThen` and `orElse` count a null left operand as: `Null` keeps it null (the result is
 * null, as `when` gives for a null condition), `False` treats it as false, `True` as true.
 */
export type NullAs = Data.TaggedEnum<{
  Null: {}
  False: {}
  True: {}
}>

export const NullAs = /* @__PURE__ */ Data.taggedEnum<NullAs>()

/** `null` where `nulls` lets a null left operand through to the result. */
type NullKept<L, P extends NullAs> = P extends { readonly _tag: 'Null' } ? NullIn<L> : never

/** The condition of the `when` a short circuit is: `left`, with a null made the boolean `nulls` names. */
const settled = (
  left: ExprInput<never, boolean | null>,
  nulls: NullAs,
): ExprType<unknown, boolean | null> =>
  NullAs.$match(nulls, {
    Null: () => wrap<unknown, boolean | null>(toNode(left)),
    False: () => wrap<unknown, boolean | null>(Eq.is(left, true).node),
    True: () => wrap<unknown, boolean | null>(Eq.isNot(left, false).node),
  })

/**
 * JavaScript's `&&` for booleans (Ada's `and then`): `right` is evaluated only where `left` is
 * true, and the result is `false` where `left` is false. `Bool.and` is the database's: it
 * evaluates both operands, so a refused `right` refuses the term even where `left` is false, and
 * `false AND null` is false. Here `right`'s refusal is the term's only where `left` is true.
 * A refused `left` refuses; a null `left` is what `nulls` says (`NullAs.Null()` null,
 * `NullAs.False()` false, `NullAs.True()` evaluates `right`). A null `right` is the result where
 * it is read. This builds `when`, not a function: a function's call checks every argument.
 */
export const andThen = <
  E1,
  E2,
  L extends boolean | null,
  R extends boolean | null,
  const P extends NullAs,
>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
  nulls: P,
): ExprType<E1 & E2, R | false | NullKept<L, P>> =>
  wrap(when(settled(left, nulls), { then: right, else: false }).node)

/**
 * JavaScript's `||` for booleans (Ada's `or else`): `right` is evaluated only where `left` is
 * false, and the result is `true` where `left` is true. `Bool.or` is the database's: it evaluates
 * both operands, so a refused `right` refuses the term even where `left` is true, and `true OR
 * null` is true. A refused `left` refuses; a null `left` is what `nulls` says (`NullAs.Null()`
 * null, `NullAs.False()` evaluates `right`, `NullAs.True()` true). A null `right` is the result
 * where it is read. This builds `when`, not a function: a function's call checks every argument.
 */
export const orElse = <
  E1,
  E2,
  L extends boolean | null,
  R extends boolean | null,
  const P extends NullAs,
>(
  left: ExprInput<E1, L>,
  right: ExprInput<E2, R>,
  nulls: P,
): ExprType<E1 & E2, R | true | NullKept<L, P>> =>
  wrap(when(settled(left, nulls), { then: true, else: right }).node)

/**
 * First-class escape hatch for arbitrary JavaScript logic.
 *
 * Declaring `reads` lets partial evaluation run the function once those paths
 * are known, and lets footprint analyses stay precise. Omitting `reads`
 * declares `Footprint.All` (unbounded reads). Every static checker treats an
 * `Opaque` node soundly as `Unknown`.
 */
export const opaque = <Env, A>(
  options: {
    readonly name?: string
    readonly reads?: ReadonlyArray<PathType<Env, unknown>>
  },
  run: (env: Env) => A,
): ExprType<Env, A> =>
  wrap(
    Node.Opaque({
      name: options.name ?? (run.name || 'opaque'),
      reads:
        options.reads === undefined
          ? Option.none()
          : Option.some(options.reads.map(p => p.segments)),
      run: env => run(env as Env),
    }),
  )

/** True where an expression sits inside the literal `T`, at any depth. */
type HoldsExpr<T> = T extends { readonly [Path.ExprTypeId]: unknown }
  ? true
  : T extends object
    ? true extends { [K in keyof T]-?: HoldsExpr<T[K]> }[keyof T]
      ? true
      : false
    : false

/**
 * Refuses a literal that holds an expression: a literal is a value, so `{ a: row.n }` has none.
 * The property names the fix, and lands the error on the returned object.
 */
type NoExprInLiteral<A> =
  true extends HoldsExpr<A>
    ? {
        readonly 'Expr.in: a literal cannot hold an expression; return Rec.make(Schema, { ... }) to build a record': never
      }
    : unknown

/**
 * Build an `Expr` over a multi-slice environment declared as `{ slice: Schema }`,
 * such as `{ row: Account, principal: Principal }` or `{ model: Account }`.
 */
export const inEnv = <Shape extends Readonly<Record<string, Schema.Top>>, A>(
  shape: Shape,
  build: (env: {
    readonly [K in keyof Shape & string]: PathAccessor<Path.EnvOf<Shape>, Shape[K]['Type']>
  }) => ExprInput<Path.EnvOf<Shape>, A> & NoInfer<NoExprInLiteral<A>>,
): ExprType<Path.EnvOf<Shape>, A> => wrap(toNode(build(Path.forEnv(shape))))

/** Lift an `Expr<Inner, A>` along `Path<Outer, Inner>` into `Expr<Outer, A>`. */
export const lift = <Outer, Inner, A>(
  path: PathType<Outer, Inner>,
  expr: ExprType<Inner, A>,
): ExprType<Outer, A> => wrap(Node.prefix(expr.node, path.segments))

/**
 * Static read footprint of `expr`. Returns `Option.some(paths)` when every
 * read is known, or `Option.none()` when an `Opaque` term declares no `reads`.
 */
export const reads = <Env, A>(
  expr: ExprType<Env, A>,
): Option.Option<ReadonlyArray<ReadonlyArray<string>>> => readsOfNode(expr.node)
