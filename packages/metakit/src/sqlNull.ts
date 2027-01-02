/** Whether a lowered term is null: the one way a statement asks it. */
import * as Node from './node.js'
import { isNullLit } from './passes/shape.js'
import { markUntyped, q, type Sql } from './sqlPieces.js'

/**
 * Whether `value` is null. Postgres types a parameter by what it meets, and a
 * null test is nothing, so `$1 IS NULL` is refused: a parameter here is written
 * with its own type.
 */
export const isNull = (value: Sql): Sql => q`${markUntyped(value)} IS NULL`

/** Whether `value` is not null, asked as `isNull` asks. */
export const isNotNull = (value: Sql): Sql => q`${markUntyped(value)} IS NOT NULL`

/** `rule` over `value`, or `value` is null. */
export const nullOr = (value: Sql, rule: Sql): Sql => q`(${isNull(value)} OR ${rule})`

/** The null test of each operand that may be null: a literal's answer is known, and is asked only of a null. */
export const nullTests = (operands: ReadonlyArray<readonly [Node.Node, Sql]>): ReadonlyArray<Sql> =>
  operands
    .filter(([node]) => !Node.$is('Lit')(node) || isNullLit(node))
    .map(([, sql]) => isNull(q`(${sql})`))
