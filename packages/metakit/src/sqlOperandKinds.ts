/** How the SQL lowering names an operand in a refusal, and refuses operands of different kinds. */
import { Option, Result } from 'effect'
import { guardOf } from './fnGuard.js'
import * as Node from './node.js'
import * as Path from './path.js'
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
