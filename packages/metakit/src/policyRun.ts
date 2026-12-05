/**
 * Asking a policy: `allow` evaluates one of its rules against a concrete
 * `{ row, principal }`, and `can` partially evaluates it against what is known.
 */
import { Result } from 'effect'
import type * as Expr from './expr.js'
import { evalResult, judge } from './exprRead.js'
import type * as Node from './node.js'
import { ruleOf, type Policy, type PolicyEnv, type RuleOf } from './policyMake.js'
import type * as Verdict from './verdict.js'

/**
 * Whether `rule`, one of `policy.rules`, allows the concrete `env`: only
 * where it is true, not where it is null or refused. A rule of another
 * policy throws.
 */
export const allow = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<PolicyEnv<Row, Principal>, boolean>>>,
>(
  policy: Policy<Row, Principal, Rules>,
  rule: NoInfer<RuleOf<Rules>>,
  env: NoInfer<PolicyEnv<Row, Principal>>,
): boolean =>
  Result.match(evalResult(ruleOf(policy, rule, 'Policy.allow'), env), {
    onSuccess: value => value === true,
    onFailure: () => false,
  })

/**
 * Partially evaluate `rule`, one of `policy.rules`, against `{ row }`,
 * `{ principal }`, or both. A rule of another policy throws.
 */
export const can = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<PolicyEnv<Row, Principal>, boolean>>>,
>(
  policy: Policy<Row, Principal, Rules>,
  rule: NoInfer<RuleOf<Rules>>,
  partial: NoInfer<Expr.PartialEnv<PolicyEnv<Row, Principal>>>,
): Verdict.Verdict<Node.Refusal> => judge(ruleOf(policy, rule, 'Policy.can'), partial)
