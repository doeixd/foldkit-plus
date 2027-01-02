/**
 * Non-weakening policy combinators (`Policy.compose`, `Policy.restrict`).
 * Pure value module (no reader imports).
 */
import { Option, type Schema } from 'effect'
import type * as Expr from './expr.js'
import * as Node from './node.js'
import { andOp } from './ops/bool.js'
import * as Path from './path.js'
import {
  buildPolicy,
  rawRuleNodes,
  ruleOf,
  type AlwaysEnv,
  type CombinedEnv,
  type EnvOfExpr,
  type NamedRules,
  type Policy,
  type PolicyEnv,
  type PolicyFullEnv,
  type RuleEnv,
  type RuleOf,
} from './policyMake.js'
import { whyNotSame } from './schemaSame.js'

const refuseOther = (role: string, a: Schema.Top, b: Schema.Top): void => {
  const problem = whyNotSame(a.ast, b.ast)
  if (Option.isSome(problem)) {
    throw new Error(
      `[metakit/policy] Policy.compose: incompatible ${role} schemas: ${problem.value}`,
    )
  }
}

/** Combine two policies with compatible schemas; throws on colliding rules or conflicting `always`. */
export const compose = <
  Row,
  Principal,
  RulesA extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  RulesB extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  InputA,
  InputB,
  AlwaysA extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  AlwaysB extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
>(
  a: Policy<Row, Principal, RulesA, InputA, AlwaysA>,
  b: Policy<Row, Principal, RulesB, InputB, AlwaysB>,
): Policy<
  Row,
  Principal,
  NamedRules<RulesA & RulesB, CombinedEnv<AlwaysA & AlwaysB>>,
  [InputA] extends [never] ? InputB : InputA,
  AlwaysA & AlwaysB
> => {
  refuseOther('row', a.rowSchema, b.rowSchema)
  refuseOther('principal', a.principalSchema, b.principalSchema)
  if (a.inputSchema !== undefined && b.inputSchema !== undefined) {
    refuseOther('input', a.inputSchema, b.inputSchema)
  }
  const rawAlways: Record<string, Node.Node> = Object.create(null)
  for (const [k, expr] of Object.entries(a.always)) rawAlways[k] = Path.nodeOf(expr)
  for (const [k, expr] of Object.entries(b.always)) {
    if (Object.hasOwn(rawAlways, k)) {
      if (!Node.sameTerm(rawAlways[k]!, Path.nodeOf(expr))) {
        throw new Error(
          `[metakit/policy] Policy.compose: colliding always rule "${k}" with different expressions`,
        )
      }
    } else {
      rawAlways[k] = Path.nodeOf(expr)
    }
  }
  const rawA = rawRuleNodes(a)
  const rawB = rawRuleNodes(b)
  for (const k of Object.keys(rawB)) {
    if (Object.hasOwn(rawA, k)) {
      throw new Error(`[metakit/policy] Policy.compose: colliding rule "${k}"`)
    }
  }
  const rawRules: Record<string, Node.Node> = Object.create(null)
  for (const [k, node] of Object.entries(rawA)) rawRules[k] = node
  for (const [k, node] of Object.entries(rawB)) rawRules[k] = node
  type OutInput = [InputA] extends [never] ? InputB : InputA
  return buildPolicy({
    rowSchema: a.rowSchema,
    principalSchema: a.principalSchema,
    inputSchema: (a.inputSchema ?? b.inputSchema) as
      | Schema.Codec<OutInput, unknown, unknown, unknown>
      | undefined,
    rawAlways,
    rawRules,
  })
}

type KeptRules<Rules, Keep> = [Keep] extends [
  ReadonlyArray<{ readonly name: infer N extends keyof Rules & string }>,
]
  ? Pick<Rules, N>
  : Rules

type RestrictedRules<
  Base extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Extra extends Readonly<Record<string, Expr.Expr<never, boolean> | undefined>>,
  ExtraAlwaysEnv,
> = {
  readonly [K in keyof Base & string]: Expr.Expr<
    EnvOfExpr<Base[K]> &
      (K extends keyof Extra ? (Extra[K] extends Expr.Expr<infer E, any> ? E : unknown) : unknown) &
      ExtraAlwaysEnv,
    boolean
  > & { readonly name: K }
}

/** Strengthen `policy` by conjoining extra `always`/rule constraints or keeping a subset of rules. Never weakens `always`. */
export const restrict = <
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input,
  Always extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  ExtraAlways extends Readonly<Record<string, Expr.Expr<PolicyEnv<Row, Principal>, boolean>>> = {},
  ExtraRules extends Readonly<
    Record<string, Expr.Expr<PolicyFullEnv<Row, Principal, Input>, boolean> | undefined>
  > = {},
  Keep extends ReadonlyArray<RuleOf<Rules>> | undefined = undefined,
>(
  policy: Policy<Row, Principal, Rules, Input, Always>,
  config: {
    readonly always?: (env: AlwaysEnv<Row, Principal>) => ExtraAlways
    readonly rules?: (
      env: RuleEnv<Row, Principal, Input>,
      existing: Rules,
    ) => ExtraRules &
      Readonly<
        Partial<
          Record<keyof Rules & string, Expr.Expr<PolicyFullEnv<Row, Principal, Input>, boolean>>
        >
      >
    readonly keep?: Keep
  },
): Policy<
  Row,
  Principal,
  RestrictedRules<KeptRules<Rules, Keep>, ExtraRules, CombinedEnv<ExtraAlways>>,
  Input,
  Always & NamedRules<ExtraAlways>
> => {
  const alwaysEnv = Path.forEnv({
    row: policy.rowSchema,
    principal: policy.principalSchema,
  }) as AlwaysEnv<Row, Principal>
  // cast: conditional `input` slice depends on whether `policy.inputSchema` is present
  const ruleEnv = Path.forEnv(
    policy.inputSchema === undefined
      ? { row: policy.rowSchema, principal: policy.principalSchema, next: policy.rowSchema }
      : {
          row: policy.rowSchema,
          principal: policy.principalSchema,
          next: policy.rowSchema,
          input: policy.inputSchema,
        },
  ) as unknown as RuleEnv<Row, Principal, Input>

  // Read once: a getter in `config` must not show a restriction to one read and hide it from the next.
  const { always, keep, rules } = config

  const rawAlways: Record<string, Node.Node> = Object.create(null)
  for (const [k, expr] of Object.entries(policy.always)) rawAlways[k] = Path.nodeOf(expr)
  if (always !== undefined) {
    for (const [k, expr] of Object.entries(always(alwaysEnv))) {
      rawAlways[k] = Object.hasOwn(rawAlways, k)
        ? Node.Call({ op: andOp, args: [rawAlways[k]!, Path.nodeOf(expr)] })
        : Path.nodeOf(expr)
    }
  }

  const alwaysLookup: Readonly<Record<string, unknown>> = policy.always
  const keptNames = new Set<string>()
  if (keep !== undefined) {
    for (const ref of keep) {
      if (Object.hasOwn(alwaysLookup, ref.name) && alwaysLookup[ref.name] === ref) {
        throw new Error(
          `[metakit/policy] Policy.restrict: cannot drop always-applying rule "${ref.name}"`,
        )
      }
      ruleOf(policy, ref, 'Policy.restrict')
      keptNames.add(ref.name)
    }
  } else {
    for (const k of Object.keys(policy.rules)) keptNames.add(k)
  }

  const extraRules: Readonly<Record<string, Expr.Expr<never, boolean> | undefined>> =
    rules === undefined ? {} : rules(ruleEnv, policy.rules)
  const extraNodes = new Map<string, Node.Node>()
  for (const [k, expr] of Object.entries(extraRules)) {
    if (expr === undefined) continue
    if (!Object.hasOwn(policy.rules, k)) {
      if (Object.hasOwn(policy.always, k)) {
        throw new Error(`[metakit/policy] Policy.restrict: cannot drop always-applying rule "${k}"`)
      }
      throw new Error(`[metakit/policy] Policy.restrict: unknown rule "${k}"`)
    }
    if (!keptNames.has(k)) {
      throw new Error(`[metakit/policy] Policy.restrict: rule "${k}" is not in keep`)
    }
    extraNodes.set(k, Path.nodeOf(expr))
  }

  const baseRaw = rawRuleNodes(policy)
  const rawRules: Record<string, Node.Node> = Object.create(null)
  for (const k of keptNames) {
    const base = baseRaw[k]!
    const extra = extraNodes.get(k)
    rawRules[k] = extra === undefined ? base : Node.Call({ op: andOp, args: [base, extra] })
  }

  return buildPolicy({
    rowSchema: policy.rowSchema,
    principalSchema: policy.principalSchema,
    inputSchema: policy.inputSchema,
    rawAlways,
    rawRules,
  })
}
