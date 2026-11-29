/**
 * Shared contract guard built from existing kernel nodes (`Match`, `If`,
 * `null.coalesce`): refuses `unmatched` naming the violated contract whenever
 * a guard condition evaluates to `false` or `null`, and lowers to a SQL `CASE`
 * with no `ELSE` so failed guards yield `NULL`.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { rulesOfExact, type UnreadCheck } from '../expr.js'
import * as Node from '../node.js'
import { optionInner } from '../path.js'
import { bodyOf, currentEach, rowsOver } from './arr.js'
import { andOp, notOp } from './bool.js'
import { toNode, wrap } from './core.js'
import { remOp } from './divRem.js'
import { inOp, isOp } from './eq.js'
import { present as presentAst } from './kind.js'
import { coalesceOp, isNullOp } from './null.js'
import { lteOp } from './ord.js'
import { startsWithOp } from './str.js'

// Operation arguments are stored values, so expansion guards literals at evaluation time.
export const storedGuardInputs = Symbol('metakit/storedGuardInputs')

/** One condition guarding an expression, paired with the contract label named in its refusal. */
export interface GuardCondition {
  readonly cond: Node.Node
  readonly contract: string
}

/** A single contract guard built by `guardedBy`, recognised for SQL lowering. */
export interface GuardedNode {
  readonly cond: Node.Node
  readonly contract: string
  readonly body: Node.Node
}

/**
 * Wrap `body` in nested fallback-free `Match` guards for each condition in
 * order. A condition evaluating to `false` or `null` refuses `unmatched` with
 * `contract` in its detail; a refused condition propagates its refusal.
 */
export const guardedBy = (conditions: ReadonlyArray<GuardCondition>, body: Node.Node): Node.Node =>
  conditions.reduceRight<Node.Node>(
    (acc, { cond, contract }) =>
      Node.Match({
        on: Node.If({
          cond: Node.Call({ op: coalesceOp, args: [cond, Node.Lit({ value: false })] }),
          then: Node.Lit({ value: 'ok' }),
          otherwise: Node.Lit({ value: contract }),
        }),
        cases: [['ok', acc]],
        otherwise: Option.none(),
      }),
    body,
  )

/** Recognise a contract guard node built by `guardedBy`. */
export const matchGuard = (node: Node.Node): Option.Option<GuardedNode> => {
  if (!Node.$is('Match')(node) || Option.isSome(node.otherwise) || node.cases.length !== 1) {
    return Option.none()
  }
  const [label, body] = node.cases[0]!
  if (label !== 'ok' || !Node.$is('If')(node.on)) return Option.none()
  const { cond: ifCond, then, otherwise } = node.on
  if (
    !Node.$is('Lit')(then) ||
    then.value !== 'ok' ||
    !Node.$is('Lit')(otherwise) ||
    typeof otherwise.value !== 'string' ||
    otherwise.value === 'ok'
  ) {
    return Option.none()
  }
  if (
    !Node.$is('Call')(ifCond) ||
    Node.isForeign(ifCond.op) ||
    ifCond.op.id !== 'null.coalesce' ||
    ifCond.args.length !== 2
  ) {
    return Option.none()
  }
  const fallback = ifCond.args[1]!
  if (!Node.$is('Lit')(fallback) || fallback.value !== false) return Option.none()
  return Option.some({ cond: ifCond.args[0]!, contract: otherwise.value, body })
}

const selfAt = (segments: ReadonlyArray<string>): Node.Node =>
  Node.Path({ segments, ast: Option.none() })

export const conjoin = (nodes: ReadonlyArray<Node.Node>): Node.Node =>
  nodes.length === 0
    ? Node.Lit({ value: true })
    : nodes.reduce((left, right) => Node.Call({ op: andOp, args: [left, right] }))

export const isNotNullNode = (node: Node.Node): Node.Node =>
  Node.Call({ op: notOp, args: [Node.Call({ op: isNullOp, args: [node] })] })

export const allowNull = (value: Node.Node, condition: Node.Node): Node.Node =>
  Node.If({
    cond: Node.Call({ op: isNullOp, args: [value] }),
    then: Node.Lit({ value: true }),
    otherwise: condition,
  })

export const isIntCheck = (check: UnreadCheck): boolean =>
  Option.exists(check.id, id => id === 'effect/schema/isInt')

interface GuardTerms {
  readonly project: (rule: Node.Node, target: Node.Node, name: string) => Node.Node
  readonly integer: (target: Node.Node) => ReadonlyArray<Node.Node>
}

type Conditions = (
  target: Node.Node,
  terms: GuardTerms,
  at: ReadonlyArray<string>,
) => ReadonlyArray<Node.Node>

interface GuardPlan {
  readonly nullable: boolean
  /** True only when the Schema itself admits `null` (not merely `undefined` or an omitted optional key). */
  readonly admitsExplicitNull: boolean
  readonly conditions: Conditions
}

export class UnstatedGuard extends Error {
  constructor(check: string, at: ReadonlyArray<string> = []) {
    super(at.length === 0 ? check : `${check} at .${at.join('.')}`)
  }
}

const unsupported =
  (check: string): Conditions =>
  (_, __, at) => {
    throw new UnstatedGuard(check, at)
  }

const compare = (op: typeof isOp | typeof inOp, target: Node.Node, value: unknown): Node.Node =>
  Node.Call({ op, args: [target, Node.Lit({ value })] })

const nullOnly = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast) || SchemaAST.isVoid(ast)

const admitsNull = (ast: SchemaAST.AST): boolean =>
  nullOnly(ast) ||
  SchemaAST.isAny(ast) ||
  SchemaAST.isUnknown(ast) ||
  Option.isSome(optionInner(ast)) ||
  (SchemaAST.isUnion(ast) && ast.types.some(admitsNull))

const admitsExplicitNull = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) ||
  SchemaAST.isAny(ast) ||
  SchemaAST.isUnknown(ast) ||
  (SchemaAST.isUnion(ast) && ast.types.some(admitsExplicitNull))

type ValueType = 'string' | 'number' | 'boolean' | 'object'

const astFitsType = (ast: SchemaAST.AST, kind: ValueType): boolean => {
  const members = presentAst(ast)
  if (members.length === 0) return true
  switch (kind) {
    case 'string':
      return members.every(
        m => SchemaAST.isString(m) || (SchemaAST.isLiteral(m) && typeof m.literal === 'string'),
      )
    case 'number':
      return members.every(
        m => SchemaAST.isNumber(m) || (SchemaAST.isLiteral(m) && typeof m.literal === 'number'),
      )
    case 'boolean':
      return members.every(
        m => SchemaAST.isBoolean(m) || (SchemaAST.isLiteral(m) && typeof m.literal === 'boolean'),
      )
    case 'object':
      return members.every(SchemaAST.isObjects)
  }
}

const nodeFitsType = (node: Node.Node, kind: ValueType): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => {
      if (value === null || value === undefined) return true
      switch (kind) {
        case 'string':
          return typeof value === 'string'
        case 'number':
          return typeof value === 'number'
        case 'boolean':
          return typeof value === 'boolean'
        case 'object':
          return typeof value === 'object' && !Array.isArray(value)
      }
    },
    Path: ({ ast }) => Option.exists(ast, a => astFitsType(a, kind)),
    Call: ({ op, args }) => {
      if (!Node.isForeign(op) && op.id === 'null.coalesce') {
        return args.every(arg => nodeFitsType(arg, kind))
      }
      switch (kind) {
        case 'string':
          return op.returns === 'text'
        case 'number':
          return op.returns === 'number'
        case 'boolean':
          return op.returns === 'boolean'
        case 'object':
          return false
      }
    },
    If: ({ then, otherwise }) => nodeFitsType(then, kind) && nodeFitsType(otherwise, kind),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => nodeFitsType(arm, kind)) &&
      Option.match(otherwise, { onNone: () => true, onSome: arm => nodeFitsType(arm, kind) }),
    Opaque: () => false,
    Rows: ({ fold, op }) => {
      switch (kind) {
        case 'string':
          return fold === 'reduce' && op?.returns === 'text'
        case 'number':
          return (
            fold === 'count' ||
            fold === 'sum' ||
            fold === 'min' ||
            fold === 'max' ||
            (fold === 'reduce' && op?.returns === 'number')
          )
        case 'boolean':
          return (
            fold === 'any' || fold === 'every' || (fold === 'reduce' && op?.returns === 'boolean')
          )
        case 'object':
          return false
      }
    },
  })

const elementAstOf = (node: Node.Node): Option.Option<SchemaAST.AST> => {
  if (!Node.$is('Path')(node) || Option.isNone(node.ast)) return Option.none()
  const members = presentAst(node.ast.value)
  if (members.length !== 1) return Option.none()
  const only = members[0]!
  if (!SchemaAST.isArrays(only) || only.elements.length !== 0 || only.rest.length !== 1) {
    return Option.none()
  }
  return Option.some(only.rest[0]!)
}

const portableLiteral = (value: SchemaAST.LiteralValue): boolean =>
  typeof value !== 'bigint' &&
  Node.refusedForEquality('eq.is', [value]) === undefined &&
  Node.textIdentity(value) === value

const tagOf = (member: SchemaAST.AST): Option.Option<SchemaAST.LiteralValue> => {
  if (!SchemaAST.isObjects(member)) return Option.none()
  const prop = member.propertySignatures.find(p => p.name === '_tag')
  return prop !== undefined && !SchemaAST.isOptional(prop.type) && SchemaAST.isLiteral(prop.type)
    ? Option.some(prop.type.literal)
    : Option.none()
}

const unionConditions = (ast: SchemaAST.Union): Conditions => {
  const absent = ast.types.filter(nullOnly)
  if (absent.some(member => member.checks !== undefined)) return unsupported('nullish union checks')
  const present = ast.types.filter(member => !nullOnly(member))
  if (present.length === 0) return target => [Node.Call({ op: isNullOp, args: [target] })]

  const nullable = present.length < ast.types.length
  if (present.every(SchemaAST.isLiteral)) {
    if (!present.every(member => portableLiteral(member.literal))) {
      return unsupported('unrepresentable literal union')
    }
    const candidates = [...present.map(member => member.literal), ...(nullable ? [null] : [])]
    const members = present.map(member => planAst(member))
    return (target, terms, at) => [
      compare(inOp, target, candidates),
      ...members.flatMap((member, index) => {
        if (present[index]!.checks === undefined) return []
        return [
          Node.If({
            cond: compare(isOp, target, candidates[index]),
            then: conjoin(member.conditions(target, terms, at)),
            otherwise: Node.Lit({ value: true }),
          }),
        ]
      }),
    ]
  }
  if (nullable && present.length === 1) {
    const member = planAst(present[0]!)
    return (target, terms, at) =>
      member.conditions(target, terms, at).map(cond => allowNull(target, cond))
  }

  const tags = present.map(tagOf)
  if (!tags.every(Option.isSome)) return unsupported('multi-branch union checks')
  const values = tags.map(tag => tag.value)
  if (new Set(values).size !== values.length) return unsupported('multi-branch union checks')
  if (!values.every(portableLiteral)) return unsupported('unrepresentable union tag')
  const members = present.map(member => planAst(member, true))
  return (target, terms, at) => {
    const tag = terms.project(selfAt(['_tag']), target, '_tag')
    const conditions = [
      compare(inOp, tag, values),
      ...members.flatMap((member, index) => {
        const rules = member.conditions(target, terms, at)
        if (rules.length === 0) return []
        return [
          Node.If({
            cond: compare(isOp, tag, values[index]!),
            then: conjoin(rules),
            otherwise: Node.Lit({ value: true }),
          }),
        ]
      }),
    ]
    return nullable ? conditions.map(cond => allowNull(target, cond)) : conditions
  }
}

const shapeConditions = (
  ast: SchemaAST.AST,
  integer: boolean,
  taggedMember: boolean,
): Conditions => {
  if (SchemaAST.isLiteral(ast)) {
    return portableLiteral(ast.literal)
      ? target => [compare(isOp, target, ast.literal)]
      : unsupported('unrepresentable literal')
  }
  if (SchemaAST.isUnion(ast)) return unionConditions(ast)
  if (SchemaAST.isObjects(ast)) {
    if (ast.indexSignatures.length > 0) return unsupported('record keys')
    const fields = ast.propertySignatures.map(({ name, type }) => ({
      name,
      plan: planAst(type),
      optional: SchemaAST.isOptional(type),
    }))
    return (target, terms, at) => {
      if (!taggedMember && fields.length > 0 && !nodeFitsType(target, 'object')) {
        throw new UnstatedGuard('object type', at)
      }
      return fields.flatMap(({ name, plan, optional }) => {
        if (typeof name !== 'string') throw new UnstatedGuard('symbol key', at)
        if (!optional && plan.nullable) {
          throw new UnstatedGuard('presence of a required nullable field', [...at, name])
        }
        if (optional && !plan.admitsExplicitNull) {
          throw new UnstatedGuard('null for an optional field', [...at, name])
        }
        const field = terms.project(selfAt([name]), target, name)
        const rules = plan.conditions(field, terms, [...at, name])
        if (optional) return rules.map(cond => allowNull(field, cond))
        return [isNotNullNode(field), ...rules]
      })
    }
  }
  if (SchemaAST.isArrays(ast)) {
    if (ast.elements.length !== 0 || ast.rest.length !== 1) return unsupported('tuple shape')
    const member = planAst(ast.rest[0]!)
    return (target, terms, at) => {
      const each = currentEach()
      const where = bodyOf(
        elementAstOf(target),
        element => {
          const value = toNode(element)
          const rules = member.conditions(value, terms, [...at, '*'])
          return wrap(conjoin(member.nullable ? rules : [isNotNullNode(value), ...rules]))
        },
        'Schema array guard',
        each,
      )
      return [rowsOver('every', target, { each, where })]
    }
  }
  const inner = optionInner(ast)
  if (Option.isSome(inner)) {
    const member = planAst(inner.value)
    return (target, terms, at) =>
      member.conditions(target, terms, at).map(cond => allowNull(target, cond))
  }
  if (nullOnly(ast)) return target => [Node.Call({ op: isNullOp, args: [target] })]
  if (SchemaAST.isString(ast)) {
    return target =>
      nodeFitsType(target, 'string')
        ? []
        : [Node.Call({ op: startsWithOp, args: [target, Node.Lit({ value: '' })] })]
  }
  if (SchemaAST.isNumber(ast)) {
    return target =>
      integer || nodeFitsType(target, 'number')
        ? []
        : [Node.Call({ op: lteOp, args: [target, target] })]
  }
  if (SchemaAST.isBoolean(ast)) {
    return target =>
      nodeFitsType(target, 'boolean')
        ? []
        : [
            Node.If({
              cond: target,
              then: Node.Lit({ value: true }),
              otherwise: Node.Lit({ value: true }),
            }),
          ]
  }
  if (SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast)) {
    return () => []
  }
  return unsupported(`${ast._tag} shape`)
}

const planAst = (ast: SchemaAST.AST, taggedMember = false): GuardPlan => {
  // Read only this node's refinements here. Each child has its own target
  // and null policy, including an array element bound by its fold.
  const own = new SchemaAST.Unknown(undefined, ast.checks)
  const exact = rulesOfExact(Schema.make<Schema.Top>(own))
  const unread = exact.unread.find(check => !isIntCheck(check))
  const integer = exact.unread.some(isIntCheck)
  const shape = shapeConditions(ast, integer, taggedMember)
  return {
    nullable: admitsNull(ast),
    admitsExplicitNull: admitsExplicitNull(ast),
    conditions: (target, terms, at) => {
      if (unread !== undefined) throw new UnstatedGuard(unread.describe, at)
      return [
        ...exact.rules.map(rule => terms.project(rule.expr.node, target, at.at(-1) ?? 'value')),
        ...shape(target, terms, at),
        ...(integer ? terms.integer(target) : []),
      ]
    },
  }
}

export const guardPlan = (schema: Schema.Top): GuardPlan => planAst(schema.ast)

export const integerConditions = (value: Node.Node): ReadonlyArray<Node.Node> => [
  allowNull(
    value,
    compare(
      isOp,
      Node.Call({
        op: remOp,
        args: [value, Node.Lit({ value: 1 }), Node.Lit({ value: 'refuse' })],
      }),
      0,
    ),
  ),
]
