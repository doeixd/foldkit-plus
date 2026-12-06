/**
 * The readers of an expression (`Expr.eval`, `evalResult`, `holds`,
 * `residualize`, `judge`), apart from its constructors in `exprTerms.ts`
 * so building a term reaches none of them. `expr.ts` groups both as the
 * `Expr` namespace.
 */
import { Result } from 'effect'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import { evalNode, type ForeignImplementations } from './ops/eval.js'
import { judgeNode } from './ops/judge.js'
import { residualizeNode } from './ops/residualize.js'
import type { ForeignRewritePolicy } from './ops/rewritePolicy.js'
import type { Expr as ExprType } from './path.js'
import type { Verdict } from './verdict.js'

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
 *
 * Precondition: as with `Expr.evaluate`, completions must decode against the
 * Schemas `expr` was built from. Algebraic rewrites and `cannotRefuse` trust
 * declared field Schemas (`Schema.Finite`, `Schema.Int`, `Text.schema`,
 * `CalendarDay`, literal unions); validate untrusted inputs before calling.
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
 *
 * Precondition: as with `Expr.evaluate`, completions must decode against the
 * Schemas `expr` was built from. Rewrites and exhaustiveness checks trust
 * declared field Schemas (including finite numbers, `Text.schema`, and literal
 * unions); validate untrusted inputs before judging. A settled non-boolean,
 * non-null value is reported as `False` with an `ill-typed` witness at
 * `'transition guard'`, matching `Transition.can` and `Transition.step`.
 */
export const judge = <Env>(
  expr: ExprType<Env, boolean | null>,
  partialEnv: NoInfer<PartialEnv<Env>>,
  options?: ReaderOptions,
): Verdict<Node.Refusal> =>
  judgeNode(expr.node, partialEnv, options?.foreign, options?.rewritePolicy)
