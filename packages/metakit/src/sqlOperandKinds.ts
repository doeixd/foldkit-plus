/** How the SQL lowering names an operand in a refusal, and refuses operands of different kinds. */
import { Option, Result, SchemaAST } from 'effect'
import { guardOf } from './fnGuard.js'
import * as Node from './node.js'
import type { LowerUnsupportedError } from './passes/error.js'
import * as Path from './path.js'
import { membersDroppingChecks } from './absenceShape.js'
import { unsupported, type Lowered, type LoweringContext } from './sqlPieces.js'
import { operandKind, type OperandKind } from './passes/shapeKind.js'
import { elementKind } from './sqlShapes.js'

declare const CheckedDomainBrand: unique symbol
declare const CheckedOpArgsBrand: unique symbol
declare const SameKindBrand: unique symbol

type ExpectedDomain = 'number' | 'text' | 'boolean' | 'list'

/**
 * A node whose operand domain has been verified by `checkArgDomain`.
 * Constructors for domain-sensitive SQL forms require this type so an
 * unchecked operand fails to type-check.
 */
export interface CheckedNode<D extends ExpectedDomain = ExpectedDomain> {
  readonly [CheckedDomainBrand]: D
  readonly node: Node.Node
}

/**
 * Core operator arguments verified by `checkOperandKinds` for operator `Id`.
 * Every internal operator lowerer takes this type so unchecked arguments
 * cannot reach operator SQL construction.
 */
interface CheckedOpArgs<Id extends Node.CoreOpId = Node.CoreOpId> {
  readonly [CheckedOpArgsBrand]: Id
  readonly args: ReadonlyArray<Node.Node>
}

/**
 * Proof returned by `sameKind` that compared operands share one known SQL kind
 * (or are null). Comparison, membership, coalesce, and tag-write SQL emitters
 * require this proof as a precondition.
 */
export interface SameKindProof {
  readonly [SameKindBrand]: true
}

export type CheckedLowerer<Id extends Node.CoreOpId = Node.CoreOpId> = (
  checked: CheckedOpArgs<Id>,
  ctx: LoweringContext,
) => Lowered

export type SameKindLowerer<Id extends Node.CoreOpId = Node.CoreOpId> = (
  checked: CheckedOpArgs<Id>,
  proof: SameKindProof,
  ctx: LoweringContext,
) => Lowered

const checkedNode = <D extends ExpectedDomain>(node: Node.Node): CheckedNode<D> =>
  // cast: phantom brand minted only by checkArgDomain.
  ({ node }) as CheckedNode<D>

const checkedOpArgs = <Id extends Node.CoreOpId>(
  args: ReadonlyArray<Node.Node>,
): CheckedOpArgs<Id> =>
  // cast: phantom brand minted only by checkOperandKinds.
  ({ args }) as CheckedOpArgs<Id>

// cast: phantom brand minted only by sameKind.
const SAME_KIND_PROOF: SameKindProof = {} as SameKindProof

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
): Result.Result<never, LowerUnsupportedError> =>
  unsupported(
    `${operator}: operand "${describeOperand(operand)}" may refuse, which SQL would read as NULL; bound its operands or use f.bare`,
    operand,
  )

/**
 * Refuse a call whose operands are of different kinds, or of one its Schema
 * does not give: evaluation tells `1` from `true`, where SQLite stores true as
 * 1 and Postgres raises. Each operand is named with what it holds.
 */
export const sameKind = (
  operator: string,
  operands: ReadonlyArray<readonly [operand: string, kind: OperandKind]>,
): Result.Result<SameKindProof, LowerUnsupportedError> => {
  const kinds = new Set(operands.map(([, kind]) => kind).filter(kind => kind !== 'null'))
  if (!kinds.has('unknown') && kinds.size <= 1) return Result.succeed(SAME_KIND_PROOF)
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
  // A list that is not a literal is refused by the lowering itself. Only empty `eq.among`
  // skips equality screening; non-empty null-only `eq.among` still screens its needle.
  const list = args[1]!
  const candidates: ReadonlyArray<unknown> =
    Node.$is('Lit')(list) && Array.isArray(list.value) ? list.value : []
  if (candidates.every(value => value === null || value === undefined)) {
    return id === 'eq.in' || candidates.length > 0 ? [named(args[0]!)] : []
  }
  return [named(args[0]!), ...candidates.map(value => named(Node.Lit({ value })))]
}

export const astMatchesDomain = (ast: SchemaAST.AST, domain: ExpectedDomain): boolean => {
  const members = membersDroppingChecks(ast).map(Path.readerAst)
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
export const checkArgDomain = <D extends ExpectedDomain>(
  operator: string,
  arg: Node.Node,
  domain: D,
): Result.Result<CheckedNode<D>, LowerUnsupportedError> => {
  const fail = (got: string) =>
    unsupported(
      `${operator}: operand "${describeOperand(arg)}" has kind ${got}, which evaluation refuses as ill-typed (expected ${domain})`,
      arg,
    )
  if (Node.$is('Opaque')(arg)) {
    return unsupported(`cannot lower opaque term "${arg.name}" to SQL`, arg)
  }
  if (Node.$is('Lit')(arg)) {
    const v = arg.value
    if (v === null || v === undefined || Node.isRefusal(v)) return Result.succeed(checkedNode(arg))
    if (domain === 'number' && typeof v !== 'number') return fail(typeof v)
    if (domain === 'text' && typeof v !== 'string') return fail(typeof v)
    if (domain === 'boolean' && typeof v !== 'boolean') return fail(typeof v)
    if (domain === 'list' && !Array.isArray(v)) return fail(typeof v)
    return Result.succeed(checkedNode(arg))
  }
  if (Node.$is('Path')(arg) && Option.isSome(arg.ast)) {
    return astMatchesDomain(arg.ast.value, domain)
      ? Result.succeed(checkedNode(arg))
      : fail('incompatible Schema')
  }
  if (domain === 'list') {
    return isListOrNullNode(arg) ? Result.succeed(checkedNode(arg)) : fail(operandKind(arg))
  }
  if (isListNode(arg)) return fail('list')
  const kind = operandKind(arg)
  if (kind === 'null') return Result.succeed(checkedNode(arg))
  if (kind === 'unknown') {
    return unsupported(
      `${operator}: the kind of operand "${describeOperand(arg)}" is not known from its Schema, which SQL needs to check as evaluation does (expected ${domain})`,
      arg,
    )
  }
  if (kind !== domain) return fail(kind)
  return Result.succeed(checkedNode(arg))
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
export const checkOperandKinds = <Id extends Node.CoreOpId>(
  id: Id,
  args: ReadonlyArray<Node.Node>,
): Result.Result<CheckedOpArgs<Id>, LowerUnsupportedError> => {
  const spec = OPERATOR_DOMAINS[id]
  if (spec === undefined) return Result.succeed(checkedOpArgs(args))
  if ('all' in spec) {
    for (const arg of args) {
      const checked = checkArgDomain(id, arg, spec.all)
      if (Result.isFailure(checked)) return Result.fail(checked.failure)
    }
    return Result.succeed(checkedOpArgs(args))
  }
  for (const [index, domain] of spec.at) {
    const arg = args[index]
    if (arg === undefined) continue
    const checked = checkArgDomain(id, arg, domain)
    if (Result.isFailure(checked)) return Result.fail(checked.failure)
  }
  return Result.succeed(checkedOpArgs(args))
}
