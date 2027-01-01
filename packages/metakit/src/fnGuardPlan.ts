import { Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { CheckMeaning, readCheck } from './schemaChecks.js'
import { rulesOfExact, type UnreadCheck } from './exprRules.js'
import * as Node from './node.js'
import { bodyOf, rowsOver } from './ops/arr.js'
import { everyFold } from './ops/folds.js'
import { andOp, notOp } from './ops/bool.js'
import { nodeOf, toNode, wrap } from './ops/core.js'
import { remOp } from './ops/divRem.js'
import { inOp, isOp } from './ops/eq.js'
import { membersDroppingChecks } from './absenceShape.js'
import { isNullOp } from './ops/optOps.js'
import { lteOp } from './ops/ord.js'
import { getOp } from './ops/recGet.js'
import { startsWithOp } from './ops/str.js'
import { isKeyedCheckId, optionInner, readerAst } from './path.js'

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

const emptySubject = Node.Path({ segments: [], ast: Option.none() })

export const isIntId: string = CheckMeaning.$match(
  readCheck(Schema.isInt(), emptySubject, Schema.Number.ast),
  {
    Kind: ({ id }) => id,
    Term: ({ id }) => id,
    Refused: ({ id }) => id,
  },
)

const isIntRepresentation = (id: string): boolean => {
  const filter = Schema.makeFilter(() => true, {
    representation: { id },
  } as Schema.Annotations.Filter)
  return CheckMeaning.$match(readCheck(filter, emptySubject, Schema.Unknown.ast), {
    Kind: ({ kind }) => kind === 'int',
    Term: () => false,
    Refused: () => false,
  })
}

export const isIntCheck = (check: UnreadCheck): boolean =>
  Option.exists(check.id, isIntRepresentation)

interface GuardTerms {
  readonly project: (rule: Node.Node, target: Node.Node) => Node.Node
  readonly integer: IntegerTerm
}

/** The conditions that `target`, at `at` inside the checked value, is an integer. */
export type IntegerTerm = (target: Node.Node, at: ReadonlyArray<string>) => ReadonlyArray<Node.Node>

type Conditions = (
  target: Node.Node,
  terms: GuardTerms,
  at: ReadonlyArray<string>,
) => ReadonlyArray<Node.Node>

interface GuardPlan {
  /** True only when the Schema itself admits `null` (not merely `undefined`, `void`, `Option`, or an omitted optional key). */
  readonly admitsExplicitNull: boolean
  readonly conditions: Conditions
}

/**
 * A Schema check with no guard condition; the guarded call rethrows it as `UnstatedGuard`.
 * A plain `Error`, not a `Schema.TaggedError`: planning throws it synchronously and
 * `fnGuardedCall.ts` catches it nearby, so it never travels the Effect channel.
 */
export class UnstatedCheck extends Error {
  constructor(
    readonly describe: string,
    readonly at: ReadonlyArray<string> = [],
    readonly id: Option.Option<string> = Option.none(),
  ) {
    super(describe)
  }
}

const unsupported =
  (check: string): Conditions =>
  (_, __, at) => {
    throw new UnstatedCheck(check, at)
  }

const compare = (op: typeof isOp | typeof inOp, target: Node.Node, value: unknown): Node.Node =>
  Node.Call({ op, args: [target, Node.Lit({ value })] })

const nullishMember = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast)

const isAnyValue = (member: SchemaAST.AST): boolean =>
  SchemaAST.isAny(member) || SchemaAST.isUnknown(member)

/** The value `null` itself is admitted: a null member (the kernel's `null` form), or `Any` or `Unknown`. */
const admitsExplicitNull = (ast: SchemaAST.AST): boolean => {
  const { declaresNull, isOption, present } = absenceOf(ast)
  return declaresNull || (!isOption && present.some(isAnyValue))
}

type ValueType = 'string' | 'number' | 'boolean' | 'object'

const astFitsType = (ast: SchemaAST.AST, kind: ValueType): boolean => {
  const members = membersDroppingChecks(ast)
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
      return members.every(
        m =>
          SchemaAST.isObjects(m) &&
          (m.propertySignatures.length > 0 || m.indexSignatures.length > 0),
      )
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
    Rows: ({ fold: { id: fold }, op }) => {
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
  const members = membersDroppingChecks(node.ast.value)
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

const flatUnionMembers = (ast: SchemaAST.Union): ReadonlyArray<SchemaAST.AST> =>
  ast.types.flatMap(member =>
    SchemaAST.isUnion(member) && member.checks === undefined ? flatUnionMembers(member) : [member],
  )

const unionConditions = (ast: SchemaAST.Union): Conditions => {
  const explicitNull = admitsExplicitNull(ast)
  const membersAll = flatUnionMembers(ast)
  if (!explicitNull && absenceOf(ast).declaresUndefined) {
    return unsupported('null for an undefined-only union')
  }
  const absent = explicitNull ? membersAll.filter(nullishMember) : []
  if (absent.some(member => member.checks !== undefined)) return unsupported('nullish union checks')
  const present = explicitNull ? membersAll.filter(member => !nullishMember(member)) : membersAll
  if (present.length === 0) return target => [Node.Call({ op: isNullOp, args: [target] })]

  const nullable = absent.length > 0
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
    const tag = nodeFitsType(target, 'object')
      ? terms.project(selfAt(['_tag']), target)
      : Node.Call({ op: getOp, args: [target, Node.Lit({ value: '_tag' })] })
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
        throw new UnstatedCheck('object type', at)
      }
      return fields.flatMap(({ name, plan, optional }) => {
        if (typeof name !== 'string') throw new UnstatedCheck('symbol key', at)
        if (!optional && plan.admitsExplicitNull) {
          throw new UnstatedCheck('presence of a required nullable field', [...at, name])
        }
        if (optional && !plan.admitsExplicitNull) {
          throw new UnstatedCheck('null for an optional field', [...at, name])
        }
        const field = terms.project(selfAt([name]), target)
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
      const binder = Node.binder()
      const where = bodyOf(
        elementAstOf(target),
        element => {
          const value = toNode(element)
          const rules = member.conditions(value, terms, [...at, '*'])
          return wrap(conjoin(member.admitsExplicitNull ? rules : [isNotNullNode(value), ...rules]))
        },
        'Schema array guard',
        binder,
      )
      return [rowsOver(everyFold, target, { binder, where })]
    }
  }
  if (Option.isSome(optionInner(ast))) return unsupported('Option shape')
  if (SchemaAST.isNull(ast)) return target => [Node.Call({ op: isNullOp, args: [target] })]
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

const planAst = (declared: SchemaAST.AST, taggedMember = false): GuardPlan => {
  // A keyed list is planned as the list of its rows, as a path to it reads it.
  const ast = readerAst(declared)
  // Read only this node's refinements here. Each child has its own target
  // and null policy, including an array element bound by its fold.
  const own = new SchemaAST.Unknown(undefined, ast.checks)
  const exact = rulesOfExact(Schema.make<Schema.Top>(own))
  // A keyed list's key check holds of any `Keyed`, which only a keyed list's value is, so it asks nothing of a call.
  const unread = exact.unread.find(
    check => !isIntCheck(check) && !Option.exists(check.id, isKeyedCheckId),
  )
  const integer = exact.unread.some(isIntCheck)
  const shape = shapeConditions(ast, integer, taggedMember)
  return {
    admitsExplicitNull: admitsExplicitNull(ast),
    conditions: (target, terms, at) => {
      if (unread !== undefined) throw new UnstatedCheck(unread.describe, at, unread.id)
      return [
        ...exact.rules.map(rule => terms.project(nodeOf(rule.expr), target)),
        ...shape(target, terms, at),
        ...(integer ? terms.integer(target, at) : []),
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
