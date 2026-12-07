/** How the SQL lowering names an operand in a refusal, and refuses operands of different kinds. */
import { Option, Result, SchemaAST } from 'effect'
import { guardOf } from './fnGuard.js'
import * as Node from './node.js'
import * as Path from './path.js'
import { present } from './schemaAdmits.js'
import { unsupported, type SqlUnsupportedError } from './sqlPieces.js'
import { elementKind, operandKind, type OperandKind } from './sqlShapes.js'

export const describeOperand = (node: Node.Node): string => {
  const guard = guardOf(node)
  if (Option.isSome(guard)) return `guarded call (${guard.value.contract})`
  return Node.$match(node, {
    Lit: ({ value }) => String(value),
    Path: ({ segments }) => Path.format(segments),
    Call: ({ op }) => (Node.isForeign(op) ? Node.foreignName(op) : op.id),
    If: () => 'if',
    Match: () => 'match',
    Opaque: ({ name }) => `opaque(${name})`,
    Rows: ({ fold: { id: fold } }) => `rows.${fold}`,
  })
}

export const refuseAbsorbed = (
  operator: string,
  operand: Node.Node,
): Result.Result<never, SqlUnsupportedError> =>
  unsupported(
    `${operator}: operand "${describeOperand(operand)}" may refuse, which SQL would read as NULL; bound its operands or use f.bare`,
  )

/**
 * Refuse a call whose operands are of different kinds, or of one its Schema
 * does not give: evaluation tells `1` from `true`, where SQLite stores true as
 * 1 and Postgres raises. Each operand is named with what it holds.
 */
export const sameKind = (
  operator: string,
  operands: ReadonlyArray<readonly [operand: string, kind: OperandKind]>,
): Result.Result<void, SqlUnsupportedError> => {
  const kinds = new Set(operands.map(([, kind]) => kind).filter(kind => kind !== 'null'))
  if (!kinds.has('unknown') && kinds.size <= 1) return Result.succeed(undefined)
  const listed = operands.map(([operand, kind]) => `"${operand}" (${kind})`).join(', ')
  return unsupported(
    kinds.has('unknown')
      ? `${operator}: the kind of an operand is not known from its Schema, which SQL needs to compare as evaluation does: ${listed}`
      : `${operator}: operands of different kinds, which evaluation tells apart and SQL does not: ${listed}`,
  )
}

/** Each operand of a call of `id` as `sameKind` names it, with its kind; a list's by its elements. */
export const kindsOf = (
  id: Node.CoreOpId,
  args: ReadonlyArray<Node.Node>,
): ReadonlyArray<readonly [operand: string, kind: OperandKind]> => {
  if (id === 'arr.has') {
    return [
      [`elements of ${describeOperand(args[0]!)}`, elementKind(args[0]!)],
      [describeOperand(args[1]!), operandKind(args[1]!)],
    ]
  }
  const named = (arg: Node.Node) => [describeOperand(arg), operandKind(arg)] as const
  if (id !== 'eq.in' && id !== 'eq.among') return args.map(named)
  // A list that is not a literal is refused by the lowering itself, and a needle beside no
  // candidate but null is compared with nothing.
  const list = args[1]!
  const candidates: ReadonlyArray<unknown> =
    Node.$is('Lit')(list) && Array.isArray(list.value) ? list.value : []
  if (candidates.every(value => value === null || value === undefined)) {
    return id === 'eq.in' ? [named(args[0]!)] : []
  }
  return [named(args[0]!), ...candidates.map(value => named(Node.Lit({ value })))]
}

type ExpectedDomain = 'number' | 'text' | 'boolean' | 'list'

export const astMatchesDomain = (ast: SchemaAST.AST, domain: ExpectedDomain): boolean => {
  const members = present(ast).map(Path.readerAst)
  if (members.length === 0) return true
  if (domain === 'list') return members.every(SchemaAST.isArrays)
  return members.every(member => {
    if (domain === 'number') {
      return (
        SchemaAST.isNumber(member) ||
        (SchemaAST.isLiteral(member) && typeof member.literal === 'number') ||
        (SchemaAST.isEnum(member) &&
          member.enums.length > 0 &&
          member.enums.every(([, v]) => typeof v === 'number'))
      )
    }
    if (domain === 'text') {
      return (
        SchemaAST.isString(member) ||
        SchemaAST.isTemplateLiteral(member) ||
        (SchemaAST.isLiteral(member) && typeof member.literal === 'string') ||
        (SchemaAST.isEnum(member) &&
          member.enums.length > 0 &&
          member.enums.every(([, v]) => typeof v === 'string'))
      )
    }
    return (
      SchemaAST.isBoolean(member) ||
      (SchemaAST.isLiteral(member) && typeof member.literal === 'boolean')
    )
  })
}

export const isListNode = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => Array.isArray(value),
    Path: ({ ast }) => Option.exists(ast, value => astMatchesDomain(value, 'list')),
    Call: ({ op, args }) =>
      !Node.isForeign(op) &&
      op.id === 'null.coalesce' &&
      args.length === 2 &&
      args.some(isListNode),
    If: ({ then, otherwise }) => isListNode(then) || isListNode(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.some(([, arm]) => isListNode(arm)) || Option.exists(otherwise, isListNode),
    Opaque: () => false,
    Rows: ({ fold: { id } }) => id === 'keep' || id === 'patch',
  })

const isListOrNullNode = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) =>
      value === null || value === undefined || Node.isRefusal(value) || Array.isArray(value),
    Path: ({ ast }) => Option.exists(ast, value => astMatchesDomain(value, 'list')),
    Call: ({ op, args }) =>
      !Node.isForeign(op) &&
      op.id === 'null.coalesce' &&
      args.length === 2 &&
      args.every(isListOrNullNode),
    If: ({ then, otherwise }) => isListOrNullNode(then) && isListOrNullNode(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isListOrNullNode(arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: isListOrNullNode }),
    Opaque: () => false,
    Rows: ({ fold: { id } }) => id === 'keep' || id === 'patch',
  })

/**
 * Validate that a single operand's known literal/Schema/expression kind agrees
 * with the domain the operator requires, so an `ill-typed` term evaluation
 * refuses never lowers to SQL that returns a value or selects a row.
 * Operands whose kind is `'unknown'` (untyped or union-variant paths without
 * an AST) are refused rather than assumed valid.
 */
export const checkArgDomain = (
  operator: string,
  arg: Node.Node,
  domain: ExpectedDomain,
): Result.Result<void, SqlUnsupportedError> => {
  const fail = (got: string) =>
    unsupported(
      `${operator}: operand "${describeOperand(arg)}" has kind ${got}, which evaluation refuses as ill-typed (expected ${domain})`,
    )
  if (Node.$is('Opaque')(arg)) {
    return unsupported(`cannot lower opaque term "${arg.name}" to SQL`)
  }
  if (Node.$is('Lit')(arg)) {
    const v = arg.value
    if (v === null || v === undefined || Node.isRefusal(v)) return Result.succeed(undefined)
    if (domain === 'number' && typeof v !== 'number') return fail(typeof v)
    if (domain === 'text' && typeof v !== 'string') return fail(typeof v)
    if (domain === 'boolean' && typeof v !== 'boolean') return fail(typeof v)
    if (domain === 'list' && !Array.isArray(v)) return fail(typeof v)
    return Result.succeed(undefined)
  }
  if (Node.$is('Path')(arg) && Option.isSome(arg.ast)) {
    return astMatchesDomain(arg.ast.value, domain)
      ? Result.succeed(undefined)
      : fail('incompatible Schema')
  }
  if (domain === 'list') {
    return isListOrNullNode(arg) ? Result.succeed(undefined) : fail(operandKind(arg))
  }
  if (isListNode(arg)) return fail('list')
  const kind = operandKind(arg)
  if (kind === 'null') return Result.succeed(undefined)
  if (kind === 'unknown') {
    return unsupported(
      `${operator}: the kind of operand "${describeOperand(arg)}" is not known from its Schema, which SQL needs to check as evaluation does (expected ${domain})`,
    )
  }
  if (kind !== domain) return fail(kind)
  return Result.succeed(undefined)
}

type DomainSpec =
  | { readonly all: ExpectedDomain }
  | { readonly at: ReadonlyArray<readonly [index: number, domain: ExpectedDomain]> }

const OPERATOR_DOMAINS: Partial<Record<Node.CoreOpId, DomainSpec>> = {
  'bool.and': { all: 'boolean' },
  'bool.or': { all: 'boolean' },
  'bool.not': { all: 'boolean' },
  'ord.lt': { all: 'number' },
  'ord.lte': { all: 'number' },
  'ord.gt': { all: 'number' },
  'ord.gte': { all: 'number' },
  'num.add': { all: 'number' },
  'num.sub': { all: 'number' },
  'num.mul': { all: 'number' },
  'num.neg': { all: 'number' },
  'num.div': {
    at: [
      [0, 'number'],
      [1, 'number'],
    ],
  },
  'num.rem': {
    at: [
      [0, 'number'],
      [1, 'number'],
    ],
  },
  'num.mulScaled': {
    at: [
      [0, 'number'],
      [1, 'number'],
    ],
  },
  'time.addDays': { all: 'number' },
  'time.addMonths': { all: 'number' },
  'time.daysBetween': { all: 'number' },
  'time.startOfMonth': { all: 'number' },
  'time.overlaps': { all: 'number' },
  'str.len': { all: 'text' },
  'str.startsWith': { all: 'text' },
  'str.endsWith': { all: 'text' },
  'str.contains': { all: 'text' },
  'str.lowerAscii': { all: 'text' },
  'str.upperAscii': { all: 'text' },
  'str.trim': { all: 'text' },
  'str.concat': { all: 'text' },
  'str.lt': { all: 'text' },
  'str.lte': { all: 'text' },
  'str.gt': { all: 'text' },
  'str.gte': { all: 'text' },
  'arr.count': { at: [[0, 'list']] },
  'arr.isEmpty': { at: [[0, 'list']] },
  'arr.has': { at: [[0, 'list']] },
  'arr.include': { at: [[0, 'list']] },
  'arr.exclude': { at: [[0, 'list']] },
  'set.union': { all: 'list' },
  'set.intersect': { all: 'list' },
  'set.difference': { all: 'list' },
}

/** Validate every operand's kind for `id` against its path Schemas once before lowering. */
export const checkOperandKinds = (
  id: Node.CoreOpId,
  args: ReadonlyArray<Node.Node>,
): Result.Result<void, SqlUnsupportedError> => {
  const spec = OPERATOR_DOMAINS[id]
  if (spec === undefined) return Result.succeed(undefined)
  if ('all' in spec) {
    for (const arg of args) {
      const checked = checkArgDomain(id, arg, spec.all)
      if (Result.isFailure(checked)) return checked
    }
    return Result.succeed(undefined)
  }
  for (const [index, domain] of spec.at) {
    const arg = args[index]
    if (arg === undefined) continue
    const checked = checkArgDomain(id, arg, domain)
    if (Result.isFailure(checked)) return checked
  }
  return Result.succeed(undefined)
}
