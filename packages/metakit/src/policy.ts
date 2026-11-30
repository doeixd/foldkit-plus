/**
 * Declarative authorization policies (`@doeixd/metakit/policy`, browser & server safe).
 *
 * Keeps authority (`{ row, principal }`) strictly scoped apart from data
 * validity (`row` invariants): `Policy` rules can read both `row` and
 * `principal`, while `Schema` invariants can never reference `principal`.
 *
 * Supports runtime `allow`, partial-evaluation `can` (for UI/agent hints),
 * and synchronous Tier 3 Zone checks (`checkImplication`, `checkConsistent`).
 * For Tier 4 Z3 escalation and counterexample witnesses, pass a `Policy` to
 * `Prove.policyImplies` or `Prove.policyConsistent` in `@doeixd/metakit/prove`.
 */
import { Option, Pipeable, Result, type Schema } from 'effect'
import * as AbstractCheck from './abstract/check.js'
import * as Expr from './expr.js'
import { memberName } from './member.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import * as Bool from './ops/bool.js'
import * as Path from './path.js'
import * as Verdict from './verdict.js'

export interface PolicyEnv<Row, Principal> {
  readonly row: Row
  readonly principal: Principal
}

/** The facts a checker consumes. Only the policy evaluator needs concrete principal decisions. */
export interface Definition<
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<PolicyEnv<Row, Principal>, boolean>>>,
> {
  readonly rowSchema: Schema.Codec<Row>
  readonly principalSchema: Schema.Codec<Principal>
  readonly rules: Rules
}

const policyProto = /*#__PURE__*/ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  toString(this: { readonly rules: Readonly<Record<string, unknown>> }) {
    return `Policy(${Object.keys(this.rules).join(', ')})`
  },
  [Symbol.for('nodejs.util.inspect.custom')](this: {
    readonly rules: Readonly<Record<string, unknown>>
  }) {
    return `Policy(${Object.keys(this.rules).join(', ')})`
  },
}))()

/**
 * The rules of a policy as it holds them: each a new expression over the
 * node of the rule it was given, carrying its key as `name`.
 */
export type Rules<Row, Principal, Given> = {
  readonly [K in keyof Given & string]: Expr.Expr<PolicyEnv<Row, Principal>, boolean> & {
    readonly name: K
  }
}

/** Any one rule of a policy whose rules are `R`. */
export type RuleOf<R> = {
  [K in keyof R & string]: R[K] & { readonly name: K }
}[keyof R & string]

export interface Policy<
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<PolicyEnv<Row, Principal>, boolean>>>,
>
  extends Definition<Row, Principal, Rules>, Pipeable.Pipeable {
  /** Evaluate `rule`, one of `policy.rules`, against a concrete `{ row, principal }`. */
  readonly allow: (rule: RuleOf<Rules>, env: PolicyEnv<Row, Principal>) => boolean
  /** Partially evaluate `rule`, one of `policy.rules`, against `{ row }`, `{ principal }`, or both. */
  readonly can: (
    rule: RuleOf<Rules>,
    partial: Expr.PartialEnv<PolicyEnv<Row, Principal>>,
  ) => Verdict.Verdict<never>
}

/** The rule `rule` of `policy`, checked by identity: a rule of another policy throws. */
const ruleOf = <R extends Expr.Expr<never, boolean>>(
  policy: { readonly rules: Readonly<Record<string, unknown>> },
  rule: R & { readonly name: string },
  who: string,
): R => {
  memberName(policy.rules, rule, who, 'rule')
  return rule
}

/**
 * Construct a typed authorization `Policy` over `{ row, principal }`.
 *
 * Rules are built with typed `PathAccessor`s for `row` and `principal`, and
 * may include `Expr.opaque` predicates for server-only principal checks.
 * The policy's `rules` carry their keys as `name`: hand one to `allow`,
 * `can`, the checks and `Prove`.
 */
export const make = <
  SRow extends Schema.Top,
  SPrincipal extends Schema.Top,
  Given extends Readonly<
    Record<string, Expr.Expr<PolicyEnv<SRow['Type'], SPrincipal['Type']>, boolean>>
  >,
>(config: {
  readonly row: SRow
  readonly principal: SPrincipal
  readonly rules: (env: {
    readonly row: Path.PathAccessor<PolicyEnv<SRow['Type'], SPrincipal['Type']>, SRow['Type']>
    readonly principal: Path.PathAccessor<
      PolicyEnv<SRow['Type'], SPrincipal['Type']>,
      SPrincipal['Type']
    >
  }) => Given
}): Policy<SRow['Type'], SPrincipal['Type'], Rules<SRow['Type'], SPrincipal['Type'], Given>> => {
  type Row = SRow['Type']
  type Principal = SPrincipal['Type']
  type Named = Rules<Row, Principal, Given>
  const envAccessors = Path.forEnv({ row: config.row, principal: config.principal }) as {
    readonly row: Path.PathAccessor<PolicyEnv<Row, Principal>, Row>
    readonly principal: Path.PathAccessor<PolicyEnv<Row, Principal>, Principal>
  }
  // A new expression per key: one rule given under two keys gives two rules, and the one given is not written to.
  const rules = Object.fromEntries(
    Object.entries(config.rules(envAccessors)).map(([name, rule]) => [
      name,
      Object.assign(wrap<PolicyEnv<Row, Principal>, boolean>(rule.node), { name }),
    ]),
  ) as Named

  const policy: Policy<Row, Principal, Named> = Object.assign(
    Object.create(policyProto) as Policy<Row, Principal, Named>,
    {
      // cast: Schema.Top does not carry Encoded or services; the Codec view is the one the config's Row and Principal promise.
      rowSchema: config.row as unknown as Schema.Codec<Row>,
      principalSchema: config.principal as unknown as Schema.Codec<Principal>,
      rules,
      // A rule allows only where it is true: not where it is null, and not where it is refused.
      allow: (rule: RuleOf<Named>, env: PolicyEnv<Row, Principal>) =>
        Result.match(Expr.evalResult(ruleOf(policy, rule, 'Policy.allow'), env), {
          onSuccess: value => value === true,
          onFailure: () => false,
        }),
      can: (rule: RuleOf<Named>, partial: Expr.PartialEnv<PolicyEnv<Row, Principal>>) =>
        Expr.judge(ruleOf(policy, rule, 'Policy.can'), partial),
    },
  )
  return policy
}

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
  const fields = new Map<string, AbstractCheck.FieldInfo>()
  AbstractCheck.collectFields(policy.rowSchema.ast, ['row'], fields)
  AbstractCheck.collectFields(policy.principalSchema.ast, ['principal'], fields)
  const hypotheses: Array<Node.Node> = [
    ...Expr.refinementsOf(policy.rowSchema).map(r => Node.prefix(r.node, ['row'])),
    ...Expr.refinementsOf(policy.principalSchema).map(r => Node.prefix(r.node, ['principal'])),
    fromRule.node,
  ]
  const state = new AbstractCheck.AbstractState([...hypotheses, toRule.node], fields)
  for (const h of hypotheses) state.assume(h)
  const verdict = state.entails(toRule.node)
  // Refuting a consequent under assumed facts does not establish a reachable antecedent.
  if (Verdict.isFalse(verdict))
    return Verdict.Unknown('a counterexample requires a reachable allow rule')
  return AbstractCheck.ordered(verdict, slicesOf(policy), [fromRule.node, toRule.node])
}

const slicesOf = (policy: {
  readonly rowSchema: Schema.Top
  readonly principalSchema: Schema.Top
}): ReadonlyArray<AbstractCheck.Slice> => [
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
  const fields = new Map<string, AbstractCheck.FieldInfo>()
  AbstractCheck.collectFields(policy.rowSchema.ast, ['row'], fields)
  AbstractCheck.collectFields(policy.principalSchema.ast, ['principal'], fields)
  const hypotheses: Array<Node.Node> = [
    ...Expr.refinementsOf(policy.rowSchema).map(r => Node.prefix(r.node, ['row'])),
    ...Expr.refinementsOf(policy.principalSchema).map(r => Node.prefix(r.node, ['principal'])),
    target.node,
  ]
  const state = new AbstractCheck.AbstractState(hypotheses, fields)
  for (const h of hypotheses) state.assume(h)
  const dead = () => AbstractCheck.ordered(Verdict.False<never>(), slicesOf(policy), [target.node])
  if (!state.propagate()) {
    return dead()
  }
  const notTarget = Bool.not(target)
  const baseHypotheses: Array<Node.Node> = [
    ...Expr.refinementsOf(policy.rowSchema).map(r => Node.prefix(r.node, ['row'])),
    ...Expr.refinementsOf(policy.principalSchema).map(r => Node.prefix(r.node, ['principal'])),
  ]
  const base = new AbstractCheck.AbstractState([...baseHypotheses, notTarget.node], fields)
  for (const h of baseHypotheses) base.assume(h)
  if (Verdict.isTrue(base.entails(notTarget.node))) {
    return dead()
  }
  return Verdict.Unknown(
    `Tier 3 could not prove "${rule.name}" unsatisfiable; escalate to Prove.policyConsistent for a witness`,
    Option.none(),
  )
}
