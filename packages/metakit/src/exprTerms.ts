/**
 * The constructors of an expression (`Expr.lit`, `all`, `any`, `not`,
 * `implies`, `when`, `andThen`, `orElse`, `opaque`, `in`, `lift`) and its read footprint
 * (`Expr.reads`, a walk of its shape): what a term is made of, apart from
 * the readers `exprRead.ts` holds, so building a term reaches no reader.
 * `expr.ts` groups both as the `Expr` namespace.
 */
import { Data, Option, Schema } from 'effect'
import * as Node from './node.js'
import { pathNode } from './term.js'
import { joinAt } from './pathJoin.js'
import { prefixAt } from './nodePaths.js'
import { armsBeside } from './ops/writtenBeside.js'
import * as Bool from './ops/bool.js'
import * as Eq from './ops/eq.js'
import {
  literalTerm,
  nodeOf,
  toNode,
  wrap,
  wrapOver,
  type EnvOfEach,
  type ExprInput,
  type NullIn,
  type NullOf,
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
  literalTerm(value)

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
): ExprType<EnvOfEach<Terms[number]>, boolean | NullOf<Terms[number]>> =>
  wrap(joined(Bool.andOp, true, terms))

/** Disjunction in a balanced tree, preserving term order (empty = `false`). */
export const any = <const Terms extends ReadonlyArray<ExprInput<never, boolean | null>>>(
  ...terms: Terms
): ExprType<EnvOfEach<Terms[number]>, boolean | NullOf<Terms[number]>> =>
  wrap(joined(Bool.orOp, false, terms))

/** Logical negation. */
export const not = Bool.not

/** Logical implication (`condition => then`, equivalent to `!condition || then`). */
export const implies = <E1, E2, C extends boolean | null, T extends boolean | null>(
  condition: ExprInput<E1, C>,
  then: ExprInput<E2, T>,
): ExprType<E1 & E2, boolean | NullIn<C> | NullIn<T>> =>
  wrap(Node.Call({ op: Bool.orOp, args: [nodeOf(Bool.not(condition)), toNode(then)] }))

/** Two-way conditional expression; a null condition gives null. */
export const when = <
  EC,
  ET,
  EE,
  C extends boolean | null,
  const T,
  const E,
  ST = unknown,
  SE = unknown,
>(
  cond: ExprInput<EC, C>,
  branches: {
    readonly then: Path.Operand<ET, T, ST>
    readonly else: Path.Operand<EE, E, SE>
  },
): ExprType<EC & ET & EE, T | E | NullIn<C>> & Path.StoredEither<ST, T, SE, E | NullIn<C>> => {
  const [then, otherwise] = armsBeside([branches.then, branches.else], 'Expr.when')
  return wrapOver(Node.If({ cond: toNode(cond), then: then!, otherwise: otherwise! }), [
    cond,
    branches.then,
    branches.else,
  ])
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
    False: () => wrap<unknown, boolean | null>(nodeOf(Eq.is(left, true))),
    True: () => wrap<unknown, boolean | null>(nodeOf(Eq.isNot(left, false))),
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
  wrap(nodeOf(when(settled(left, nulls), { then: right, else: false })))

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
  wrap(nodeOf(when(settled(left, nulls), { then: true, else: right })))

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
): ExprType<Env, Path.Read<A>> =>
  wrap(
    Node.Opaque({
      name: options.name ?? (run.name || 'opaque'),
      gives: Node.termResult,
      reads:
        options.reads === undefined
          ? Option.none()
          : Option.some(options.reads.map(p => Path.segmentsOf(p))),
      run: env => run(env as Env),
    }),
  )

/** True where an expression sits inside the literal `T`, at any depth. */
type HoldsExpr<T> = T extends { readonly [Path.ExprTypeId]: unknown }
  ? true
  : T extends ReadonlyArray<infer E>
    ? HoldsExpr<E>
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
  path: PathType<Outer, Path.ReadOf<Inner>>,
  expr: ExprType<Inner, A>,
): ExprType<Outer, A> => {
  const child = nodeOf(expr)
  const node = pathNode(path)
  return wrap(prefixAt(child, { node, ast: Path.astOf(path), ...joinAt(path) }))
}

/**
 * Static read footprint of `expr`. Returns `Option.some(paths)` when every
 * read is known, or `Option.none()` when an `Opaque` term declares no `reads`.
 */
export const reads = <Env, A>(
  expr: ExprType<Env, A>,
): Option.Option<ReadonlyArray<ReadonlyArray<string>>> => readsOfNode(nodeOf(expr))
