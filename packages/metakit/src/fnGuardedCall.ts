/**
 * The guarded symbolic call of `@doeixd/metakit/fn`: substitutes arguments into a body and
 * states each parameter, `where`, obligation, `returns` and `ensures` check as a guard condition.
 */
import { Option, SchemaAST, Schema } from 'effect'
import * as Expr from './expr.js'
import { guard, type GuardCondition } from './fnGuard.js'
import {
  allowNull,
  guardPlan,
  integerConditions,
  isIntCheck,
  isNotNullNode,
  UnstatedCheck,
} from './fnGuardPlan.js'
import { substituteArgNodes, substituteEnsuresCall, projectArg } from './fnSubstitute.js'
import { guardError, UnstatedGuard, type FnParts, type ParamSchemas } from './fnTypes.js'
import * as Node from './node.js'
import { toNode } from './ops/core.js'
import { isAlwaysInteger, isIntegerLiteral, isIntegerTerm } from './ops/integerTerm.js'
import { cannotRefuse } from './ops/kind.js'
import { coalesceOp, isNullOp } from './ops/null.js'

type GuardPlan = ReturnType<typeof guardPlan>

/** The per-parameter, per-obligation and return plans a `Fn` builds once. */
export interface CallPlans {
  readonly paramPlans: ReadonlyArray<ParamPlan>
  readonly obligationPlans: ReadonlyArray<Option.Option<GuardPlan>>
  readonly returnPlan: Option.Option<GuardPlan>
}

export interface ParamPlan {
  readonly name: string
  readonly decode: (input: unknown) => unknown
  readonly needsDecoding: boolean
  readonly optional: boolean
  readonly plan: GuardPlan
}

export const callPlansOf = <P extends ParamSchemas, R>(parts: FnParts<P, R>): CallPlans => ({
  paramPlans: Object.entries(parts.params).map(([name, schema]) => ({
    name,
    decode: Schema.decodeUnknownSync(schema),
    needsDecoding: SchemaAST.toType(schema.ast) !== schema.ast,
    optional: SchemaAST.isOptional(schema.ast),
    plan: guardPlan(schema),
  })),
  obligationPlans: parts.obligations.map(ob => Option.map(ob.schema, guardPlan)),
  returnPlan: Option.map(parts.returnSchema, guardPlan),
})

/**
 * Whether `node` yields a safe integer, null or a refusal under the declared
 * path Schemas. Readers enforce or trust the result Schema of a foreign call.
 */
const integerValued = (node: Node.Node): boolean =>
  isIntegerTerm(node) ||
  isIntegerLiteral(node) ||
  (Node.$is('Call')(node) &&
    Node.isForeign(node.op) &&
    node.op.result !== undefined &&
    Expr.rulesOfExact(node.op.result).unread.some(
      check => check.at.length === 0 && isIntCheck(check),
    ))

export const guardedInteger = (value: Node.Node): ReadonlyArray<Node.Node> =>
  integerValued(value) ? [] : integerConditions(value)

export const deferredInteger = (value: Node.Node): ReadonlyArray<Node.Node> => {
  if (isAlwaysInteger(value)) return []
  throw new UnstatedCheck('effect/schema/isInt')
}

const planConditions = (
  plan: GuardPlan,
  target: Node.Node,
  contract: string,
  integer: (value: Node.Node) => ReadonlyArray<Node.Node>,
): ReadonlyArray<Node.Node> => {
  try {
    return plan.conditions(
      target,
      {
        project: (rule, value, name) =>
          Node.substitutePaths(rule, segments =>
            Option.some(
              segments.length === 0 ? value : projectArg(value, segments, name, contract),
            ),
          ),
        integer,
      },
      [],
    )
  } catch (error) {
    if (!(error instanceof UnstatedCheck)) throw error
    throw new UnstatedGuard({ contract, check: error.message })
  }
}

const evaluateStrict = (node: Node.Node): Node.Node =>
  Node.If({
    cond: Node.Call({ op: isNullOp, args: [node] }),
    then: Node.Lit({ value: true }),
    otherwise: Node.Lit({ value: true }),
  })

export const buildCall = <P extends ParamSchemas, R>(
  parts: FnParts<P, R>,
  { paramPlans, obligationPlans, returnPlan }: CallPlans,
  args: Readonly<Record<string, unknown>>,
  prepare: (
    node: Node.Node,
    parameter: ParamPlan,
  ) => Option.Option<{ readonly node: Node.Node; readonly needsGuard: boolean }>,
  integer: (value: Node.Node) => ReadonlyArray<Node.Node>,
): Node.Node => {
  const argValues = new Map<string, unknown>(Object.entries(args))
  const argNodes = new Map<string, Node.Node>()
  const omittedParams = new Set<string>()
  const conditions: Array<GuardCondition> = []
  for (const parameter of paramPlans) {
    const { name, needsDecoding, optional, plan } = parameter
    const arg = argValues.has(name)
      ? prepare(toNode<never, unknown>(argValues.get(name)), parameter)
      : Option.none()
    if (Option.isNone(arg)) {
      if (optional) {
        omittedParams.add(name)
        argNodes.set(name, Node.Lit({ value: null }))
        continue
      }
      throw new Error(`[metakit/fn] missing argument "${name}"`)
    }
    const { node: argNode, needsGuard } = arg.value
    argNodes.set(name, argNode)
    if (!needsGuard) continue
    const contract = `fn: param ${name}`
    if (needsDecoding) {
      throw guardError(
        contract,
        'decoding a symbolic argument',
        `[metakit/fn] ${contract}: the guarded call cannot decode a symbolic argument; call f.bare(args) for the unguarded body, or f.runChecked to check a value.`,
      )
    }
    if (optional && !plan.admitsExplicitNull) {
      throw guardError(
        contract,
        'distinguishing explicit null from absence',
        `[metakit/fn] ${contract}: the guarded call cannot distinguish an explicit null from absence for an optional parameter; call f.bare(args) for the unguarded body, or f.runChecked to check a value.`,
      )
    }
    const before = conditions.length
    for (const cond of planConditions(plan, argNode, contract, integer)) {
      conditions.push({ cond: optional ? allowNull(argNode, cond) : cond, contract })
    }
    if (!optional && !plan.nullable) {
      conditions.push({ cond: isNotNullNode(argNode), contract })
    }
    if (conditions.length === before && !Node.$is('Path')(argNode) && !cannotRefuse(argNode)) {
      conditions.push({ cond: evaluateStrict(argNode), contract })
    }
  }
  const subBody = substituteArgNodes(parts.body.node, argNodes)

  for (const w of parts.whereClauses) {
    conditions.push({
      cond: substituteArgNodes(w.node, argNodes),
      contract: 'fn: where',
    })
  }

  for (const [index, ob] of parts.obligations.entries()) {
    const obExpr = substituteArgNodes(ob.expr.node, argNodes)
    const wrapWhen = (cond: Node.Node): Node.Node =>
      Option.match(ob.when, {
        onNone: () => cond,
        onSome: whenExpr =>
          Node.If({
            cond: Node.Call({
              op: coalesceOp,
              args: [substituteArgNodes(whenExpr.node, argNodes), Node.Lit({ value: false })],
            }),
            then: cond,
            otherwise: Node.Lit({ value: true }),
          }),
      })
    const contract = `fn: ${ob.kind === 'param' ? 'param' : 'returns'} (${ob.label})`
    const obPlan = obligationPlans[index]!
    if (Option.isSome(obPlan)) {
      for (const cond of planConditions(obPlan.value, obExpr, contract, integer)) {
        conditions.push({ cond: wrapWhen(cond), contract })
      }
      if (!obPlan.value.nullable) {
        conditions.push({ cond: wrapWhen(isNotNullNode(obExpr)), contract })
      }
    }
    for (const e of ob.ensures) {
      conditions.push({
        cond: wrapWhen(substituteEnsuresCall(e.node, argNodes, obExpr, omittedParams)),
        contract: `fn: ensures (${ob.label})`,
      })
    }
  }

  if (Option.isSome(returnPlan)) {
    for (const cond of planConditions(returnPlan.value, subBody, 'fn: returns', integer)) {
      conditions.push({ cond, contract: 'fn: returns' })
    }
    if (!returnPlan.value.nullable) {
      conditions.push({ cond: isNotNullNode(subBody), contract: 'fn: returns' })
    }
  }

  for (const e of parts.ensuresClauses) {
    conditions.push({
      cond: substituteEnsuresCall(e.node, argNodes, subBody, omittedParams),
      contract: 'fn: ensures',
    })
  }

  return guard(conditions, subBody)
}
