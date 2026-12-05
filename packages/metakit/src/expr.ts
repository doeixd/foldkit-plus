/**
 * Inspectable, pure, terminating expressions indexed by a typed environment
 * `Env` (`Expr<Env, A>`).
 *
 * - `Expr.refine` attaches a symbolic `Expr` to an Effect `Schema` as both a
 *   real `Schema.makeFilter` runtime check and a `SchemaAST` annotation.
 * - `Expr.in` builds an expression over a multi-slice environment such as
 *   `{ row: Account, principal: Principal }` or `{ model: State }`.
 * - `Expr.eval`, `Expr.residualize`, `Expr.judge`, `Expr.reads`, and
 *   `Expr.lift` operate on any `Expr`.
 */
import { Option, Result, Schema } from 'effect'
import * as Node from './node.js'
import * as Bool from './ops/bool.js'
import {
  isExpr,
  literal,
  toNode,
  wrap,
  type EnvOfInput,
  type ExprInput,
  type NullOf,
  type UnionToIntersection,
  type ValueOfInput,
} from './ops/core.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import { readsOfNode } from './ops/reads.js'
import { judgeNode } from './ops/judge.js'
import type { ForeignRewriteEvidence } from './ops/lawsForeign.js'
import type {
  EvidenceAssurance,
  ForeignClaimKind,
  ForeignRewritePolicy,
} from './ops/rewritePolicy.js'
import { residualizeNode } from './ops/residualize.js'
import * as Path from './path.js'
import type { Expr as ExprType, Path as PathType, PathAccessor } from './path.js'
import type { Verdict } from './verdict.js'

export type {
  ExprType as Expr,
  ExprInput,
  EnvOfInput,
  ForeignImplementations,
  EvidenceAssurance,
  ForeignClaimKind,
  ForeignRewriteEvidence,
  ForeignRewritePolicy,
}
export type { ForeignImplementation } from './ops/eval.js'
export { isExpr, wrap as fromNode }
export * as RewritePolicy from './ops/rewritePolicy.js'

/**
 * What evaluation, `residualize`, `judge` and every reader that answers from
 * a custom operation's claims (`Pairs.commutes`, `Pairs.idempotent`,
 * the `Abstract` checks, `reduceProperties`) take besides what they read: the
 * implementations of the foreign operations it calls, by id, and an optional
 * `rewritePolicy` (`Expr.RewritePolicy.trusted` or
 * `Expr.RewritePolicy.verified(evidence)`; `trusted` applies claims unchecked, so a
 * false claim gives wrong answers from every reader here). When `rewritePolicy` is omitted,
 * no claim is applied. A call with no implementation is refused by evaluation
 * and `Unknown` to `judge`.
 */
export interface ReaderOptions {
  readonly foreign?: ForeignImplementations | undefined
  readonly rewritePolicy?: ForeignRewritePolicy | undefined
}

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
export const implies = <
  C extends ExprInput<never, boolean | null>,
  T extends ExprInput<never, boolean | null>,
>(
  condition: C,
  then: T,
): ExprType<EnvOfInput<C> & EnvOfInput<T>, boolean | NullOf<C> | NullOf<T>> =>
  wrap(Node.Call({ op: Bool.orOp, args: [Bool.not(condition).node, toNode(then)] }))

/** Two-way conditional expression; a null condition gives null. */
export const when = <
  C extends ExprInput<never, boolean | null>,
  const T extends ExprInput<never, unknown>,
  const E extends ExprInput<never, unknown>,
>(
  cond: C,
  branches: { readonly then: T; readonly else: E },
): ExprType<
  EnvOfInput<C> & EnvOfInput<T> & EnvOfInput<E>,
  ValueOfInput<T> | ValueOfInput<E> | NullOf<C>
> =>
  wrap(
    Node.If({
      cond: toNode(cond),
      then: toNode(branches.then),
      otherwise: toNode(branches.else),
    }),
  )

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

/**
 * Build an `Expr` over a multi-slice environment declared as `{ slice: Schema }`,
 * such as `{ row: Account, principal: Principal }` or `{ model: Account }`.
 */
export const inEnv = <Shape extends Readonly<Record<string, Schema.Top>>, A>(
  shape: Shape,
  build: (env: {
    readonly [K in keyof Shape & string]: PathAccessor<Path.EnvOf<Shape>, Shape[K]['Type']>
  }) => ExprInput<Path.EnvOf<Shape>, A>,
): ExprType<Path.EnvOf<Shape>, A> => wrap(toNode(build(Path.forEnv(shape))))

/** Alias for `inEnv` matching `Expr.in({ row: Account, principal: Principal }, ...)`. */
export { inEnv as in }

/** Lift an `Expr<Inner, A>` along `Path<Outer, Inner>` into `Expr<Outer, A>`. */
export const lift = <Outer, Inner, A>(
  path: PathType<Outer, Inner>,
  expr: ExprType<Inner, A>,
): ExprType<Outer, A> => wrap(Node.prefix(expr.node, path.segments))

/**
 * Evaluate `expr` against a complete environment `env`: its value, null where
 * an operand was null or absent, or the `Node.Refusal` of an integer past
 * ±(2^53−1), a non-finite number, an ill-typed operand or an unmatched case.
 * A path that reads a number turns `-0` into `0`.
 */
export const evalResult = <Env, A>(
  expr: ExprType<Env, A>,
  env: Env,
  options?: ReaderOptions,
): Result.Result<A | null, Node.Refusal> => {
  const value = evalNode(expr.node, env, options?.foreign)
  return Node.isRefusal(value) ? Result.fail(value) : Result.succeed(value as A | null)
}

/**
 * `evalResult` for an environment that decodes against the Schemas `expr` was
 * built from, where no operand is null: it returns the value and throws the
 * `Node.Refusal`. Evaluation is null-strict, so over a null or absent operand
 * the result is null whatever `A` says.
 */
export const evaluate = <Env, A>(expr: ExprType<Env, A>, env: Env, options?: ReaderOptions): A => {
  const value = evalNode(expr.node, env, options?.foreign)
  if (Node.isRefusal(value)) throw value
  return value as A
}

/** Alias for `evaluate` matching `Expr.eval(expr, env)`. */
export { evaluate as eval }

/** Whether the rule `expr` holds of `env`: only where it evaluates to true, never on null or a refusal. */
export const holds = <Env>(
  expr: ExprType<Env, boolean | null>,
  env: Env,
  options?: ReaderOptions,
): boolean => evalNode(expr.node, env, options?.foreign) === true

/** Partially known environment where any top-level slice or nested field may be omitted. */
export type PartialEnv<Env> =
  Env extends ReadonlyArray<unknown>
    ? Env
    : Env extends object
      ? { readonly [K in keyof Env]?: PartialEnv<Env[K]> }
      : Env

/**
 * Partially evaluate `expr` against a partially known environment, returning
 * the simplified residual `Expr`. A whole struct read stays open until the
 * environment supplies all declared keys, including optional keys.
 */
export const residualize = <Env, A>(
  expr: ExprType<Env, A>,
  partialEnv: NoInfer<PartialEnv<Env>>,
  options?: ReaderOptions,
): ExprType<Env, A> =>
  wrap(residualizeNode(expr.node, partialEnv, options?.foreign, options?.rewritePolicy))

/**
 * Partially evaluate a boolean `expr` and say whether it holds: `True` where
 * it is known to be true, `False` where it is known to be false, null or
 * refused (the refusal is the `witness`), `Unknown` where it cannot tell.
 * A foreign call with no implementation given is `Unknown`.
 * An omitted optional struct key is unknown in the partial environment.
 */
export const judge = <Env>(
  expr: ExprType<Env, boolean | null>,
  partialEnv: NoInfer<PartialEnv<Env>>,
  options?: ReaderOptions,
): Verdict<Node.Refusal> =>
  judgeNode(expr.node, partialEnv, options?.foreign, options?.rewritePolicy)

/**
 * Static read footprint of `expr`. Returns `Option.some(paths)` when every
 * read is known, or `Option.none()` when an `Opaque` term declares no `reads`.
 */
export const reads = <Env, A>(
  expr: ExprType<Env, A>,
): Option.Option<ReadonlyArray<ReadonlyArray<string>>> => readsOfNode(expr.node)

export { match, matchOrElse, matchTags, matchTagsExhaustive } from './exprMatch.js'
export {
  REFINEMENT_ANNOTATION_KEY,
  refine,
  refinementsOf,
  rulesOf,
  rulesOfExact,
  type ExactRules,
  type Refinement,
  type UnreadCheck,
} from './exprRules.js'
export { show } from './exprShow.js'
