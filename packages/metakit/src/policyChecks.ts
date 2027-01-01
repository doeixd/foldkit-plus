/**
 * The synchronous checks of a policy (`Policy.checkImplication`,
 * `Policy.checkConsistent`), run by the abstract checker over the rules and
 * the invariants of `row`, `principal`, `next` (when read), and `input` (when
 * declared). They read a policy; building one (`policyMake.ts`) reaches none
 * of the checker.
 */
import { nodeOf } from './term.js'
import { Option, type Schema } from 'effect'
import { fieldsOf, type Slice } from './abstract/check.js'
import { AbstractState, ordered, rulesUnder } from './abstract/readers.js'
import type * as Expr from './expr.js'
import type * as Node from './node.js'
import * as Bool from './ops/bool.js'
import { readerOptions } from './optionReads.js'
import { readsNext, readsSlice, ruleOf, type Definition, type RuleOf } from './policyMake.js'
import * as Verdict from './verdict.js'

const slicesOf = (
  policy: {
    readonly rowSchema: Schema.Top
    readonly principalSchema: Schema.Top
    readonly inputSchema?: Schema.Top | undefined
  },
  nodes: ReadonlyArray<Node.Node>,
): ReadonlyArray<Slice> => {
  const slices: Array<Slice> = [
    [['row'], policy.rowSchema],
    [['principal'], policy.principalSchema],
  ]
  if (nodes.some(readsNext)) slices.push([['next'], policy.rowSchema])
  if (policy.inputSchema !== undefined && nodes.some(node => readsSlice(node, 'input'))) {
    slices.push([['input'], policy.inputSchema])
  }
  return slices
}

const schemaHypotheses = (slices: ReadonlyArray<Slice>): Array<Node.Node> =>
  slices.flatMap(([prefix, schema]) => rulesUnder(schema, prefix))

/**
 * Tier 3 synchronous check: does rule `from` of `policy` (together with its
 * schema invariants) entail its rule `to`?
 *
 * Typical use: non-disclosure (`policy.rules.Update` entails
 * `policy.rules.Read`). Returns `Verdict.True` when proved synchronously in
 * Zone/Interval, or `Verdict.Unknown` when Z3 is needed
 * (`Prove.policyImplies`). A rule of another policy throws.
 */
export const checkImplication = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input,
  Always extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
>(
  policy: Definition<Row, Principal, Rules, Input, Always>,
  from: NoInfer<RuleOf<Rules>>,
  to: NoInfer<RuleOf<Rules>>,
  options?: Expr.ReaderOptions,
): Verdict.Verdict<never> => {
  const asked = readerOptions(options)
  const fromRule = nodeOf(ruleOf(policy, from, 'Policy.checkImplication'))
  const toRule = nodeOf(ruleOf(policy, to, 'Policy.checkImplication'))
  const slices = slicesOf(policy, [fromRule, toRule])
  const fields = fieldsOf(slices)
  const hypotheses: Array<Node.Node> = [...schemaHypotheses(slices), fromRule]
  const state = new AbstractState([...hypotheses, toRule], fields, undefined, asked)
  for (const h of hypotheses) state.assume(h)
  const verdict = state.entails(toRule)
  // Refuting a consequent under assumed facts does not establish a reachable antecedent.
  if (Verdict.isFalse(verdict))
    return Verdict.Unknown(
      'a counterexample requires a reachable allow rule',
      Option.some({ kind: 'imprecise', detail: 'a reachable allow rule' }),
    )
  return ordered(verdict, slices, [fromRule, toRule])
}

/**
 * Tier 3 synchronous check: is `rule`, one of `policy.rules`, provably dead
 * (unsatisfiable under the policy's schema invariants)?
 *
 * Returns `Verdict.False` when the rule is provably unsatisfiable (dead allow
 * rule), or `Verdict.Unknown` otherwise (use `Prove.policyConsistent` for a
 * concrete satisfying witness or Z3 unsatisfiability proof). A rule of
 * another policy throws.
 */
export const checkConsistent = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input,
  Always extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
>(
  policy: Definition<Row, Principal, Rules, Input, Always>,
  rule: NoInfer<RuleOf<Rules>>,
  options?: Expr.ReaderOptions,
): Verdict.Verdict<never> => {
  const asked = readerOptions(options)
  const target = ruleOf(policy, rule, 'Policy.checkConsistent')
  const targetNode = nodeOf(target)
  const slices = slicesOf(policy, [targetNode])
  const fields = fieldsOf(slices)
  const baseHypotheses = schemaHypotheses(slices)
  const hypotheses: Array<Node.Node> = [...baseHypotheses, targetNode]
  const state = new AbstractState(hypotheses, fields, undefined, asked)
  for (const h of hypotheses) state.assume(h)
  const dead = () => ordered(Verdict.False<never>(), slices, [targetNode])
  if (!state.propagate()) {
    return dead()
  }
  const notTarget = nodeOf(Bool.not(target))
  const base = new AbstractState([...baseHypotheses, notTarget], fields, undefined, asked)
  for (const h of baseHypotheses) base.assume(h)
  if (Verdict.isTrue(base.entails(notTarget))) {
    return dead()
  }
  return Verdict.Unknown(
    `Tier 3 could not prove "${rule.name}" unsatisfiable; escalate to Prove.policyConsistent for a witness`,
    Option.some({ kind: 'imprecise', detail: 'a reachable allow rule' }),
  )
}
