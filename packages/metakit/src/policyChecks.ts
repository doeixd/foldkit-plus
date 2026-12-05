/**
 * The synchronous checks of a policy (`Policy.checkImplication`,
 * `Policy.checkConsistent`), run by the abstract checker over the rules and
 * the invariants of `row` and `principal`. They read a policy; building one
 * (`policyMake.ts`) reaches none of the checker.
 */
import { Option, type Schema } from 'effect'
import { fieldsOf, type Slice } from './abstract/check.js'
import { AbstractState, ordered } from './abstract/readers.js'
import type * as Expr from './expr.js'
import { refinementsOf } from './exprRules.js'
import * as Node from './node.js'
import * as Bool from './ops/bool.js'
import { ruleOf, type Definition, type PolicyEnv, type RuleOf } from './policyMake.js'
import * as Verdict from './verdict.js'

/**
 * Tier 3 synchronous check: does rule `from` of `policy` (together with `row`
 * and `principal` schema invariants) entail its rule `to`?
 *
 * Typical use: non-disclosure (`policy.rules.Update` entails
 * `policy.rules.Read`). Returns `Verdict.True` when proved synchronously in
 * Zone/Interval, or `Verdict.Unknown` when Z3 is needed
 * (`Prove.policyImplies`). A rule of another policy throws.
 */
export const checkImplication = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<PolicyEnv<Row, Principal>, boolean>>>,
>(
  policy: Definition<Row, Principal, Rules>,
  from: NoInfer<RuleOf<Rules>>,
  to: NoInfer<RuleOf<Rules>>,
): Verdict.Verdict<never> => {
  const fromRule = ruleOf(policy, from, 'Policy.checkImplication')
  const toRule = ruleOf(policy, to, 'Policy.checkImplication')
  const fields = fieldsOf(slicesOf(policy))
  const hypotheses: Array<Node.Node> = [
    ...refinementsOf(policy.rowSchema).map(r => Node.prefix(r.node, ['row'])),
    ...refinementsOf(policy.principalSchema).map(r => Node.prefix(r.node, ['principal'])),
    fromRule.node,
  ]
  const state = new AbstractState([...hypotheses, toRule.node], fields)
  for (const h of hypotheses) state.assume(h)
  const verdict = state.entails(toRule.node)
  // Refuting a consequent under assumed facts does not establish a reachable antecedent.
  if (Verdict.isFalse(verdict))
    return Verdict.Unknown(
      'a counterexample requires a reachable allow rule',
      Option.some({ kind: 'imprecise', detail: 'a reachable allow rule' }),
    )
  return ordered(verdict, slicesOf(policy), [fromRule.node, toRule.node])
}

const slicesOf = (policy: {
  readonly rowSchema: Schema.Top
  readonly principalSchema: Schema.Top
}): ReadonlyArray<Slice> => [
  [['row'], policy.rowSchema],
  [['principal'], policy.principalSchema],
]

/**
 * Tier 3 synchronous check: is `rule`, one of `policy.rules`, provably dead
 * (unsatisfiable under the `row` and `principal` schema invariants)?
 *
 * Returns `Verdict.False` when the rule is provably unsatisfiable (dead allow
 * rule), or `Verdict.Unknown` otherwise (use `Prove.policyConsistent` for a
 * concrete satisfying witness or Z3 unsatisfiability proof). A rule of
 * another policy throws.
 */
export const checkConsistent = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<PolicyEnv<Row, Principal>, boolean>>>,
>(
  policy: Definition<Row, Principal, Rules>,
  rule: NoInfer<RuleOf<Rules>>,
): Verdict.Verdict<never> => {
  const target = ruleOf(policy, rule, 'Policy.checkConsistent')
  const fields = fieldsOf(slicesOf(policy))
  const hypotheses: Array<Node.Node> = [
    ...refinementsOf(policy.rowSchema).map(r => Node.prefix(r.node, ['row'])),
    ...refinementsOf(policy.principalSchema).map(r => Node.prefix(r.node, ['principal'])),
    target.node,
  ]
  const state = new AbstractState(hypotheses, fields)
  for (const h of hypotheses) state.assume(h)
  const dead = () => ordered(Verdict.False<never>(), slicesOf(policy), [target.node])
  if (!state.propagate()) {
    return dead()
  }
  const notTarget = Bool.not(target)
  const baseHypotheses: Array<Node.Node> = [
    ...refinementsOf(policy.rowSchema).map(r => Node.prefix(r.node, ['row'])),
    ...refinementsOf(policy.principalSchema).map(r => Node.prefix(r.node, ['principal'])),
  ]
  const base = new AbstractState([...baseHypotheses, notTarget.node], fields)
  for (const h of baseHypotheses) base.assume(h)
  if (Verdict.isTrue(base.entails(notTarget.node))) {
    return dead()
  }
  return Verdict.Unknown(
    `Tier 3 could not prove "${rule.name}" unsatisfiable; escalate to Prove.policyConsistent for a witness`,
    Option.some({ kind: 'imprecise', detail: 'a reachable allow rule' }),
  )
}
