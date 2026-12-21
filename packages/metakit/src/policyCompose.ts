/**
 * Non-weakening policy combinators (`Policy.compose`, `Policy.restrict`).
 * Pure value module (no reader imports).
 */
import { SchemaAST, type Schema } from 'effect'
import { DOMAIN_ANNOTATION_KEY } from './domain/annotation.js'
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

const EXPR_ANNOTATION_KEY = 'metakit/expr'
const SET_ANNOTATION_KEY = 'metakit/set'

const isPlain = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (value === null || typeof value !== 'object') return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => sameValue(v, b[i]))
  }
  if (isPlain(a) && isPlain(b)) {
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    if (ka.length !== kb.length) return false
    return ka.every(k => Object.hasOwn(b, k) && sameValue(a[k], b[k]))
  }
  return false
}

const ann = (annotations: Schema.Annotations.Annotations | undefined, key: string): unknown =>
  (annotations as Readonly<Record<string, unknown>> | undefined)?.[key]

const sameChecks = (
  a: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
  b: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
  seen: Map<SchemaAST.AST, Set<SchemaAST.AST>>,
): boolean => {
  const la = a?.length ?? 0
  const lb = b?.length ?? 0
  if (la !== lb) return false
  for (let i = 0; i < la; i++) {
    const ca = a![i]!
    const cb = b![i]!
    if (ca === cb) continue
    if (ca._tag !== cb._tag) return false
    if (
      !sameValue(
        ann(ca.annotations, DOMAIN_ANNOTATION_KEY),
        ann(cb.annotations, DOMAIN_ANNOTATION_KEY),
      )
    ) {
      return false
    }
    if (ca._tag === 'FilterGroup' && cb._tag === 'FilterGroup') {
      if (!sameChecks(ca.checks, cb.checks, seen)) return false
      continue
    }
    const exprA = ann(ca.annotations, EXPR_ANNOTATION_KEY) as Node.Node | undefined
    const exprB = ann(cb.annotations, EXPR_ANNOTATION_KEY) as Node.Node | undefined
    if (exprA !== undefined || exprB !== undefined) {
      if (exprA === undefined || exprB === undefined) return false
      if (Node.key(exprA) !== Node.key(exprB)) return false
      continue
    }
    const repA = ca.annotations?.representation
    const repB = cb.annotations?.representation
    if (repA === undefined || repB === undefined) return false
    if (repA.id !== repB.id || !sameValue(repA.payload, repB.payload)) return false
    const schemasA = repA.schemas ?? []
    const schemasB = repB.schemas ?? []
    if (schemasA.length !== schemasB.length) return false
    if (!schemasA.every((sa, j) => sameAst(sa, schemasB[j]!, seen))) return false
  }
  return true
}

const isSingletonAst = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) ||
  SchemaAST.isUndefined(ast) ||
  SchemaAST.isVoid(ast) ||
  SchemaAST.isNever(ast) ||
  SchemaAST.isUnknown(ast) ||
  SchemaAST.isAny(ast) ||
  SchemaAST.isString(ast) ||
  SchemaAST.isNumber(ast) ||
  SchemaAST.isBoolean(ast) ||
  SchemaAST.isBigInt(ast) ||
  SchemaAST.isSymbol(ast) ||
  SchemaAST.isObjectKeyword(ast)

const sameAst = (
  a: SchemaAST.AST,
  b: SchemaAST.AST,
  seen = new Map<SchemaAST.AST, Set<SchemaAST.AST>>(),
): boolean => {
  if (a === b) return true
  const visited = seen.get(a)
  if (visited?.has(b)) return true
  if (visited !== undefined) visited.add(b)
  else seen.set(a, new Set([b]))
  if (a._tag !== b._tag) return false
  if (SchemaAST.isOptional(a) !== SchemaAST.isOptional(b)) return false
  if (
    !sameValue(ann(a.annotations, DOMAIN_ANNOTATION_KEY), ann(b.annotations, DOMAIN_ANNOTATION_KEY))
  ) {
    return false
  }
  if (!sameChecks(a.checks, b.checks, seen)) return false
  const encA = a.encoding ?? []
  const encB = b.encoding ?? []
  if (encA.length !== encB.length) return false
  if (!encA.every((la, i) => sameAst(la.to, encB[i]!.to, seen))) return false
  if (isSingletonAst(a)) return true
  if (SchemaAST.isLiteral(a) && SchemaAST.isLiteral(b)) return Object.is(a.literal, b.literal)
  if (SchemaAST.isUniqueSymbol(a) && SchemaAST.isUniqueSymbol(b)) return a.symbol === b.symbol
  if (SchemaAST.isEnum(a) && SchemaAST.isEnum(b)) {
    return (
      a.enums.length === b.enums.length &&
      a.enums.every(([ka, va], i) => ka === b.enums[i]![0] && Object.is(va, b.enums[i]![1]))
    )
  }
  if (SchemaAST.isTemplateLiteral(a) && SchemaAST.isTemplateLiteral(b)) {
    return (
      a.parts.length === b.parts.length && a.parts.every((p, i) => sameAst(p, b.parts[i]!, seen))
    )
  }
  if (SchemaAST.isObjects(a) && SchemaAST.isObjects(b)) {
    if (
      a.propertySignatures.length !== b.propertySignatures.length ||
      a.indexSignatures.length !== b.indexSignatures.length
    ) {
      return false
    }
    for (let i = 0; i < a.propertySignatures.length; i++) {
      const pa = a.propertySignatures[i]!
      const pb = b.propertySignatures[i]!
      if (pa.name !== pb.name) return false
      if (!sameAst(pa.type, pb.type, seen)) return false
    }
    for (let i = 0; i < a.indexSignatures.length; i++) {
      const ia = a.indexSignatures[i]!
      const ib = b.indexSignatures[i]!
      if (!sameAst(ia.parameter, ib.parameter, seen) || !sameAst(ia.type, ib.type, seen)) {
        return false
      }
    }
    return true
  }
  if (SchemaAST.isUnion(a) && SchemaAST.isUnion(b)) {
    return (
      a.types.length === b.types.length && a.types.every((t, i) => sameAst(t, b.types[i]!, seen))
    )
  }
  if (SchemaAST.isArrays(a) && SchemaAST.isArrays(b)) {
    return (
      a.elements.length === b.elements.length &&
      a.rest.length === b.rest.length &&
      a.elements.every((e, i) => sameAst(e, b.elements[i]!, seen)) &&
      a.rest.every((r, i) => sameAst(r, b.rest[i]!, seen))
    )
  }
  if (SchemaAST.isSuspend(a) && SchemaAST.isSuspend(b)) {
    return sameAst(a.thunk(), b.thunk(), seen)
  }
  if (SchemaAST.isDeclaration(a) && SchemaAST.isDeclaration(b)) {
    if (a.typeParameters.length !== b.typeParameters.length) return false
    if (!a.typeParameters.every((t, i) => sameAst(t, b.typeParameters[i]!, seen))) return false
    if (
      (ann(a.annotations, SET_ANNOTATION_KEY) !== undefined) !==
      (ann(b.annotations, SET_ANNOTATION_KEY) !== undefined)
    ) {
      return false
    }
    const repA = ann(a.annotations, 'representation')
    const repB = ann(b.annotations, 'representation')
    const tcA = ann(a.annotations, 'typeConstructor')
    const tcB = ann(b.annotations, 'typeConstructor')
    if (repA !== undefined || repB !== undefined) {
      if (repA === undefined || repB === undefined) return false
      return sameValue(repA, repB) && sameValue(tcA, tcB)
    }
    if (tcA !== undefined || tcB !== undefined) {
      return tcA !== undefined && tcB !== undefined && sameValue(tcA, tcB)
    }
    return false
  }
  return false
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
  const rawAlways: Record<string, Node.Node> = Object.create(null)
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
  for (const [k, expr] of Object.entries(policy.always)) rawAlways[k] = expr.node
  if (always !== undefined) {
    for (const [k, expr] of Object.entries(always(alwaysEnv))) {
      rawAlways[k] = Object.hasOwn(rawAlways, k)
        ? Node.Call({ op: andOp, args: [rawAlways[k]!, expr.node] })
        : expr.node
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
    extraNodes.set(k, expr.node)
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
