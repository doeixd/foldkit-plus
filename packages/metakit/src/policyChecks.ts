/**
 * The synchronous checks of a policy (`Policy.checkImplication`,
 * `Policy.checkConsistent`), run by the abstract checker over the rules and
 * the invariants of `row`, `principal`, `next` (when read), and `input` (when
 * declared). They read a policy; building one (`policyMake.ts`) reaches none
 * of the checker.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { fieldsOf, type Slice } from './abstract/check.js'
import { AbstractState, ordered } from './abstract/readers.js'
import { absenceOf } from './absence.js'
import type * as Expr from './expr.js'
import { rulesOfExact } from './exprRules.js'
import * as Node from './node.js'
import * as Bool from './ops/bool.js'
import { readsNext, readsSlice, ruleOf, type Definition, type RuleOf } from './policyMake.js'
import { checkFields, NUMERIC_CHECKS, NumericCheck } from './schemaNumericChecks.js'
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

const collectUpperBounds = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
  out: Array<{ readonly comparison: '<' | '<='; readonly value: number }>,
): void => {
  if (checks === undefined) return
  for (const check of checks) {
    if (check._tag === 'FilterGroup') {
      collectUpperBounds(check.checks, out)
      continue
    }
    const rep = check.annotations?.representation
    if (rep === undefined || !Object.hasOwn(NUMERIC_CHECKS, rep.id)) continue
    NumericCheck.$match(NUMERIC_CHECKS[rep.id]!(checkFields(rep.payload)), {
      Kind: () => {},
      Bound: ({ comparison, value }) => {
        if (comparison === '<' || comparison === '<=') out.push({ comparison, value })
      },
      Between: () => {},
      Refused: () => {},
    })
  }
}

const nanUpperBoundsOf = (
  ast: SchemaAST.AST,
  under: ReadonlyArray<string>,
): Map<string, number> => {
  const counts = new Map<string, number>()
  const walk = (current: SchemaAST.AST, prefix: ReadonlyArray<string>): void => {
    const members = absenceOf(current).present
    if (members.length !== 1) return
    const only = members[0]!
    if (SchemaAST.isObjects(only)) {
      for (const prop of only.propertySignatures) {
        if (typeof prop.name === 'string') walk(prop.type, [...prefix, prop.name])
      }
      return
    }
    if (!SchemaAST.isNumber(only) || !Schema.is(Schema.make(only))(NaN)) return
    const bounds: Array<{ readonly comparison: '<' | '<='; readonly value: number }> = []
    collectUpperBounds(only.checks, bounds)
    const key = Node.key(Node.Path({ segments: prefix, ast: Option.none() }))
    for (const { comparison, value } of bounds) {
      const entry = `${key}:${comparison === '<' ? 'ord.lt' : 'ord.lte'}:${value}`
      counts.set(entry, (counts.get(entry) ?? 0) + 1)
    }
  }
  walk(ast, under)
  return counts
}

const takeNanUpperRule = (node: Node.Node, nanUppers: Map<string, number>): boolean => {
  if (nanUppers.size === 0) return false
  const core =
    Node.$is('Call')(node) &&
    !Node.isForeign(node.op) &&
    node.op.id === 'bool.or' &&
    node.args.length === 2 &&
    Node.$is('Call')(node.args[0]!) &&
    !Node.isForeign(node.args[0]!.op) &&
    node.args[0]!.op.id === 'null.isNull'
      ? node.args[1]!
      : node
  if (
    !Node.$is('Call')(core) ||
    Node.isForeign(core.op) ||
    (core.op.id !== 'ord.lt' && core.op.id !== 'ord.lte') ||
    core.args.length !== 2 ||
    !Node.$is('Path')(core.args[0]!) ||
    core.args[0]!.bound !== undefined ||
    !Node.$is('Lit')(core.args[1]!) ||
    typeof core.args[1]!.value !== 'number'
  ) {
    return false
  }
  const key = `${Node.key(core.args[0]!)}:${core.op.id}:${core.args[1]!.value}`
  const remaining = nanUppers.get(key)
  if (remaining === undefined || remaining <= 0) return false
  nanUppers.set(key, remaining - 1)
  return true
}

const schemaHypotheses = (slices: ReadonlyArray<Slice>): Array<Node.Node> =>
  slices.flatMap(([prefix, schema]) => {
    const nanUppers = nanUpperBoundsOf(schema.ast, prefix)
    return rulesOfExact(schema).rules.flatMap(rule => {
      const prefixed = Node.prefix(rule.expr.node, prefix)
      return takeNanUpperRule(prefixed, nanUppers) ? [] : [prefixed]
    })
  })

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
  const fromRule = ruleOf(policy, from, 'Policy.checkImplication')
  const toRule = ruleOf(policy, to, 'Policy.checkImplication')
  const slices = slicesOf(policy, [fromRule.node, toRule.node])
  const fields = fieldsOf(slices)
  const hypotheses: Array<Node.Node> = [...schemaHypotheses(slices), fromRule.node]
  const state = new AbstractState([...hypotheses, toRule.node], fields, undefined, options)
  for (const h of hypotheses) state.assume(h)
  const verdict = state.entails(toRule.node)
  // Refuting a consequent under assumed facts does not establish a reachable antecedent.
  if (Verdict.isFalse(verdict))
    return Verdict.Unknown(
      'a counterexample requires a reachable allow rule',
      Option.some({ kind: 'imprecise', detail: 'a reachable allow rule' }),
    )
  return ordered(verdict, slices, [fromRule.node, toRule.node])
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
  const target = ruleOf(policy, rule, 'Policy.checkConsistent')
  const slices = slicesOf(policy, [target.node])
  const fields = fieldsOf(slices)
  const baseHypotheses = schemaHypotheses(slices)
  const hypotheses: Array<Node.Node> = [...baseHypotheses, target.node]
  const state = new AbstractState(hypotheses, fields, undefined, options)
  for (const h of hypotheses) state.assume(h)
  const dead = () => ordered(Verdict.False<never>(), slices, [target.node])
  if (!state.propagate()) {
    return dead()
  }
  const notTarget = Bool.not(target)
  const base = new AbstractState([...baseHypotheses, notTarget.node], fields, undefined, options)
  for (const h of baseHypotheses) base.assume(h)
  if (Verdict.isTrue(base.entails(notTarget.node))) {
    return dead()
  }
  return Verdict.Unknown(
    `Tier 3 could not prove "${rule.name}" unsatisfiable; escalate to Prove.policyConsistent for a witness`,
    Option.some({ kind: 'imprecise', detail: 'a reachable allow rule' }),
  )
}
