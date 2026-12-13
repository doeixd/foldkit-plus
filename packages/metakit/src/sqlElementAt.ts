/**
 * The SQL lowering of `arr.at` at a literal index: the dialect's element read
 * at a constant position of a list held in a column, with no subquery, so a
 * `CHECK` can hold it. A tuple is held as a list is (one column, since Effect
 * encodes a tuple as an array): JSON text on SQLite, an array on Postgres.
 */
import { Option, Result } from 'effect'
import * as Node from './node.js'
import { astOperandKind, elementAstsAt } from './passes/shapeKind.js'
import { optionInner } from './path.js'
import { q, unsupported, type Lowered, type LoweringContext } from './sqlPieces.js'

/** The greatest Postgres array subscript; no list held is longer. */
const MAX_SUBSCRIPT = 2_147_483_647

export const lowerElementAt = (
  list: Node.Node,
  index: Node.Node,
  ctx: LoweringContext,
): Lowered => {
  if (!Node.$is('Lit')(index) || !Number.isSafeInteger(index.value)) {
    return unsupported(
      'arr.at: an element of a list held in a column is read by SQL only at a literal index; read the list in memory, or keep the elements in columns of their own',
    )
  }
  const at = Number(index.value)
  const positions = elementAstsAt(list, index)
  if (Option.isNone(positions)) {
    return unsupported('arr.at: SQL reads an element only of a list held in a column')
  }
  const scalar = positions.value.every(
    ast => Option.isNone(optionInner(ast)) && astOperandKind(ast) !== 'unknown',
  )
  if (!scalar) {
    return unsupported(
      'arr.at: SQL reads an element of a list only where the position holds a number, text or a boolean',
    )
  }
  if (positions.value.length === 0 || at < 0 || at + 1 > MAX_SUBSCRIPT) {
    return Result.succeed(q`NULL`)
  }
  return Result.map(ctx.lower(list), column =>
    ctx.dialect === 'postgres'
      ? q`(${column})[${String(at + 1)}]`
      : q`json_extract(${column}, '$[${String(at)}]')`,
  )
}
