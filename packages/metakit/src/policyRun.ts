/**
 * Asking a policy: `decide` separates `Allowed`, `Denied` (`false` vs `null`),
 * and `Refused`; `allow` is the strict boolean gate; `can` partially evaluates
 * a rule against what is known.
 */
import { Result } from 'effect'
import type * as Expr from './expr.js'
import { evalResult, judge } from './exprRead.js'
import type * as Node from './node.js'
import { ruleOf, type Policy, type RuleOf } from './policyMake.js'
import type * as Verdict from './verdict.js'

/**
 * Three-way runtime decision of a policy rule.
 *
 * `Refused.refusal` is server-internal diagnostic data only and must never be
 * serialized to clients (map it to an opaque denial at enforcement boundaries).
 */
export type PolicyDecision =
  | { readonly _tag: 'Allowed' }
  | { readonly _tag: 'Denied'; readonly because: 'false' | 'null' }
  | { readonly _tag: 'Refused'; readonly refusal: Node.Refusal }

/** The environment slices required by rule `R`. */
export type EnvOfRule<R> = [R] extends [Expr.Expr<infer E, boolean>] ? E : never

const decideRule = <E>(
  rule: Expr.Expr<E, boolean>,
  env: E,
  options?: Expr.ReaderOptions,
): PolicyDecision =>
  Result.match(evalResult(rule, env, options), {
    onSuccess: value =>
      value === true
        ? { _tag: 'Allowed' }
        : { _tag: 'Denied', because: value === null ? 'null' : 'false' },
    onFailure: refusal => ({ _tag: 'Refused', refusal }),
  })

/**
 * Evaluate `rule`, one of `policy.rules`, against concrete `env`, keeping
 * `Allowed`, `Denied` (`false` vs `null`), and `Refused` apart. A rule of
 * another policy throws.
 */
export const decide = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input,
  Always extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Env,
>(
  policy: Policy<Row, Principal, Rules, Input, Always>,
  rule: NoInfer<RuleOf<Rules>> & Expr.Expr<Env, boolean>,
  env: NoInfer<Env>,
  options?: Expr.ReaderOptions,
): PolicyDecision => decideRule(ruleOf(policy, rule, 'Policy.decide'), env, options)

/**
 * Whether `rule`, one of `policy.rules`, allows the concrete `env`: only
 * where it is true, not where it is null or refused. A rule of another
 * policy throws.
 */
export const allow = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input,
  Always extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Env,
>(
  policy: Policy<Row, Principal, Rules, Input, Always>,
  rule: NoInfer<RuleOf<Rules>> & Expr.Expr<Env, boolean>,
  env: NoInfer<Env>,
  options?: Expr.ReaderOptions,
): boolean => decideRule(ruleOf(policy, rule, 'Policy.allow'), env, options)._tag === 'Allowed'

/**
 * Partially evaluate `rule`, one of `policy.rules`, against any subset of its
 * environment slices. Only `Verdict.isTrue` is an affirmative hint; `Unknown`
 * grants nothing. A rule of another policy throws.
 */
export const can = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input,
  Always extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Env,
>(
  policy: Policy<Row, Principal, Rules, Input, Always>,
  rule: NoInfer<RuleOf<Rules>> & Expr.Expr<Env, boolean>,
  partial: NoInfer<Expr.PartialEnv<Env>>,
  options?: Expr.PartialOptions<NoInfer<Env>>,
): Verdict.Verdict<Node.Refusal> => judge(ruleOf(policy, rule, 'Policy.can'), partial, options)
