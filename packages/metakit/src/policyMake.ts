/**
 * Building a policy (`Policy.make`) and the types of one, apart from its
 * synchronous checks (`policyChecks.ts`), so building one reaches none of
 * the abstract checker. `policy.ts` groups both.
 */
import { Pipeable, Result, type Schema } from 'effect'
import type * as Expr from './expr.js'
import { evalResult, judge } from './exprRead.js'
import { memberName } from './member.js'
import type * as Node from './node.js'
import { wrap } from './ops/core.js'
import * as Path from './path.js'
import type * as Verdict from './verdict.js'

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
  readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown>
  readonly principalSchema: Schema.Codec<Principal, unknown, unknown, unknown>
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
  ) => Verdict.Verdict<Node.Refusal>
}

/** The rule `rule` of `policy`, checked by identity: a rule of another policy throws. */
export const ruleOf = <R extends Expr.Expr<never, boolean>>(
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
      rowSchema: config.row,
      principalSchema: config.principal,
      rules,
      // A rule allows only where it is true: not where it is null, and not where it is refused.
      allow: (rule: RuleOf<Named>, env: PolicyEnv<Row, Principal>) =>
        Result.match(evalResult(ruleOf(policy, rule, 'Policy.allow'), env), {
          onSuccess: value => value === true,
          onFailure: () => false,
        }),
      can: (rule: RuleOf<Named>, partial: Expr.PartialEnv<PolicyEnv<Row, Principal>>) =>
        judge(ruleOf(policy, rule, 'Policy.can'), partial),
    },
  )
  return policy
}
