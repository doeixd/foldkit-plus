/**
 * The SQL lowering of an element read at a literal index: the dialect's
 * element read at a constant position of a list held in a column, with no
 * subquery, so a `CHECK` can hold it. A tuple is held as a list is (one
 * column, since Effect encodes a tuple as an array): JSON text on SQLite, an
 * array on Postgres. Two terms reach it: `arr.at` of a list at a literal
 * index, and the path of a tuple's position (`board.4`), which is how
 * `Arr.at` of a tuple path at a fixed position is built, so the two
 * spellings of one read lower alike.
 */
import { Option, Result, type SchemaAST } from 'effect'
import * as Node from './node.js'
import { astOperandKind, elementAstsAt } from './passes/shapeKind.js'
import { optionInner } from './path.js'
import { q, unsupported, type Lowered, type LoweringContext, type Sql } from './sqlPieces.js'

/** The greatest Postgres array subscript; no list held is longer. */
const MAX_SUBSCRIPT = 2_147_483_647

/**
 * Element `at` of the list `list` lowers, which holds there a value of one
 * of `positions` (none: no element is there, and the read is null).
 */
const elementRead = (
  list: () => Lowered,
  at: number,
  positions: ReadonlyArray<SchemaAST.AST>,
  ctx: LoweringContext,
): Lowered => {
  const scalar = positions.every(
    ast => Option.isNone(optionInner(ast)) && astOperandKind(ast) !== 'unknown',
  )
  if (!scalar) {
    return unsupported(
      'arr.at: SQL reads an element of a list only where the position holds a number, text or a boolean',
    )
  }
  if (positions.length === 0 || at < 0 || at + 1 > MAX_SUBSCRIPT) {
    return Result.succeed(q`NULL`)
  }
  // A Postgres array may start at any index (`'[0:1]={7,8}'`), and the driver reads it from
  // its first element, so a position counts from the array's own lower bound.
  return Result.map(list(), (column: Sql) =>
    ctx.dialect === 'postgres'
      ? q`(${column})[array_lower(${column}, 1) + ${String(at)}]`
      : q`json_extract(${column}, '$[${String(at)}]')`,
  )
}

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
  const positions = elementAstsAt(list, index)
  if (Option.isNone(positions)) {
    return unsupported('arr.at: SQL reads an element only of a list held in a column')
  }
  return elementRead(() => ctx.lower(list), Number(index.value), positions.value, ctx)
}

/**
 * The position `at` of the tuple held in the column `column` lowers, read by
 * the path whose Schema is `ast`: the same element read as `arr.at`'s.
 */
export const lowerPosition = (
  column: () => Lowered,
  at: number,
  ast: Option.Option<SchemaAST.AST>,
  ctx: LoweringContext,
): Lowered =>
  Option.match(ast, {
    onNone: () =>
      unsupported('arr.at: SQL reads a position only of a tuple whose Schema the path carries'),
    onSome: position => elementRead(column, at, [position], ctx),
  })
