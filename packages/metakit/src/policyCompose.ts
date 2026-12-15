/**
 * Non-weakening policy combinators (`Policy.compose`, `Policy.restrict`).
 * Pure value module (no reader imports).
 */
import { SchemaAST, type Schema } from 'effect'
import { absenceOf } from './absence.js'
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

const sameAst = (a: SchemaAST.AST, b: SchemaAST.AST): boolean => {
  if (a === b) return true
  if (a._tag !== b._tag) return false
  if ((a.checks?.length ?? 0) !== (b.checks?.length ?? 0)) return false
  if (SchemaAST.isLiteral(a) && SchemaAST.isLiteral(b)) return Object.is(a.literal, b.literal)
  if (SchemaAST.isObjects(a) && SchemaAST.isObjects(b)) {
    if (a.propertySignatures.length !== b.propertySignatures.length) return false
    for (let i = 0; i < a.propertySignatures.length; i++) {
      const pa = a.propertySignatures[i]!
      const pb = b.propertySignatures[i]!
      if (pa.name !== pb.name) return false
      if (absenceOf(pa.type).forms.omitted !== absenceOf(pb.type).forms.omitted) return false
      if (!sameAst(pa.type, pb.type)) return false
    }
    return true
  }
  if (SchemaAST.isUnion(a) && SchemaAST.isUnion(b)) {
    return a.types.length === b.types.length && a.types.every((t, i) => sameAst(t, b.types[i]!))
  }
  if (SchemaAST.isArrays(a) && SchemaAST.isArrays(b)) {
    return (
      a.elements.length === b.elements.length &&
      a.rest.length === b.rest.length &&
      a.elements.every((e, i) => sameAst(e, b.elements[i]!)) &&
      a.rest.every((r, i) => sameAst(r, b.rest[i]!))
    )
  }
  return true
}

const sameSchema = (a: Schema.Top, b: Schema.Top): boolean => a === b || sameAst(a.ast, b.ast)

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
  if (!sameSchema(a.rowSchema, b.rowSchema)) {
    throw new Error('[metakit/policy] Policy.compose: incompatible row schemas')
  }
  if (!sameSchema(a.principalSchema, b.principalSchema)) {
    throw new Error('[metakit/policy] Policy.compose: incompatible principal schemas')
  }
  if (
    a.inputSchema !== undefined &&
    b.inputSchema !== undefined &&
    !sameSchema(a.inputSchema, b.inputSchema)
  ) {
    throw new Error('[metakit/policy] Policy.compose: incompatible input schemas')
  }
  const rawAlways: Record<string, Node.Node> = {}
  for (const [k, expr] of Object.entries(a.always)) rawAlways[k] = expr.node
  for (const [k, expr] of Object.entries(b.always)) {
    if (Object.hasOwn(rawAlways, k)) {
      if (Node.key(rawAlways[k]!) !== Node.key(expr.node)) {
        throw new Error(
          `[metakit/policy] Policy.compose: colliding always rule "${k}" with different expressions`,
        )
      }
    } else {
      rawAlways[k] = expr.node
    }
  }
  const rawA = rawRuleNodes(a)
  const rawB = rawRuleNodes(b)
  for (const k of Object.keys(rawB)) {
    if (Object.hasOwn(rawA, k)) {
      throw new Error(`[metakit/policy] Policy.compose: colliding rule "${k}"`)
    }
  }
  type OutInput = [InputA] extends [never] ? InputB : InputA
  return buildPolicy({
    rowSchema: a.rowSchema,
    principalSchema: a.principalSchema,
    inputSchema: (a.inputSchema ?? b.inputSchema) as
      | Schema.Codec<OutInput, unknown, unknown, unknown>
      | undefined,
    rawAlways,
    rawRules: { ...rawA, ...rawB },
  })
}

type KeptRules<Rules, Keep> = [Keep] extends [ReadonlyArray<infer K>]
  ? K extends { readonly name: infer N extends keyof Rules & string }
    ? Pick<Rules, N>
    : Rules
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

  const rawAlways: Record<string, Node.Node> = {}
  for (const [k, expr] of Object.entries(policy.always)) rawAlways[k] = expr.node
  if (config.always !== undefined) {
    for (const [k, expr] of Object.entries(config.always(alwaysEnv))) {
      rawAlways[k] = Object.hasOwn(rawAlways, k)
        ? Node.Call({ op: andOp, args: [rawAlways[k]!, expr.node] })
        : expr.node
    }
  }

  const alwaysLookup: Readonly<Record<string, unknown>> = policy.always
  const keptNames = new Set<string>()
  if (config.keep !== undefined) {
    for (const ref of config.keep) {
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
    config.rules === undefined ? {} : config.rules(ruleEnv, policy.rules)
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
  }

  const baseRaw = rawRuleNodes(policy)
  const rawRules: Record<string, Node.Node> = {}
  for (const k of keptNames) {
    const base = baseRaw[k]!
    const extra = extraRules[k]
    rawRules[k] = extra === undefined ? base : Node.Call({ op: andOp, args: [base, extra.node] })
  }

  return buildPolicy({
    rowSchema: policy.rowSchema,
    principalSchema: policy.principalSchema,
    inputSchema: policy.inputSchema,
    rawAlways,
    rawRules,
  })
}
