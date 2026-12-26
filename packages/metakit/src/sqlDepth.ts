/**
 * How deep and how large a term SQL takes: the depth MetaKit lowers without
 * exhausting the stack, the nesting each dialect's parser takes, and the
 * pieces a statement may write. Past any, the lowering refuses by name, before
 * it recurses, writes the text or the database raises.
 */
import { Option } from 'effect'
import type * as Node from './node.js'
import { LowerUnsupportedError } from './passes/error.js'
import { sqlLowerPass, sqlTargetId, type Sql, type SqlDialect } from './sqlPieces.js'
import { children } from './sqlSource.js'

/**
 * The deepest term the SQL doors take. The front, the specialization and the
 * lowering recurse once per level, and a term about 800 deep exhausted a
 * test's stack; half that leaves the caller's own stack room.
 */
const MAX_TERM_DEPTH = 400

/**
 * The deepest nesting of parentheses each dialect's parser is given: SQLite
 * parses no expression deeper than 1,000 (`SQLITE_MAX_EXPR_DEPTH`) and its
 * parser stack ran out at 831 nested parentheses; Postgres's parser ran out of
 * memory at 3,501 (its stack holds 10,000 states) and took 1,751.
 */
const MAX_NESTING: Readonly<Record<SqlDialect, number>> = { sqlite: 750, postgres: 1_500 }

const refusal = (detail: string, fix: string): LowerUnsupportedError =>
  new LowerUnsupportedError({
    target: sqlTargetId,
    pass: sqlLowerPass,
    parts: [{ at: [], node: Option.none(), detail, fix }],
  })

/** The depth of `root`, walked without recursion, each shared node once. */
const termDepth = (root: Node.Node): number => {
  const depths = new Map<Node.Node, number>()
  const pending: Array<readonly [Node.Node, boolean]> = [[root, false]]
  while (pending.length > 0) {
    const [node, entered] = pending.pop()!
    if (depths.has(node)) continue
    const below = children(node)
    if (entered) {
      let deepest = 0
      for (const child of below) deepest = Math.max(deepest, depths.get(child) ?? 0)
      depths.set(node, deepest + 1)
      continue
    }
    pending.push([node, true])
    for (const child of below) if (!depths.has(child)) pending.push([child, false])
  }
  return depths.get(root) ?? 1
}

/** The refusal of a term deeper than `MAX_TERM_DEPTH`, or none. */
export const termDepthRefusal = (root: Node.Node): Option.Option<LowerUnsupportedError> => {
  const depth = termDepth(root)
  return depth > MAX_TERM_DEPTH
    ? Option.some(
        refusal(
          `the term is nested ${depth} deep, and SQL lowers a term at most ${MAX_TERM_DEPTH} deep`,
          'build a long chain as a balanced tree (Bool.and of halves), or split it into several terms',
        ),
      )
    : Option.none()
}

/**
 * The most pieces lowered SQL may write (`Sql.weight`). A subterm read in
 * several places is written at each, so `Num.mul(x, x)` writes `x` twice and a
 * chain of them doubles at every level, past a gigabyte of text 24 deep. A
 * statement binds at most 65,535 parameters, each written with a few pieces
 * around it: a text membership list at Postgres's binding limit writes about
 * 164,000, a third of this bound.
 */
const MAX_WEIGHT = 500_000

/**
 * The refusal of lowered SQL that writes more than `MAX_WEIGHT` pieces, or
 * none: asked of each term as it is lowered, so a term whose SQL grows
 * exponentially with its depth is refused after at most that much work.
 */
export const weightRefusal = (sql: Sql): Option.Option<LowerUnsupportedError> =>
  sql.weight > MAX_WEIGHT
    ? Option.some(
        refusal(
          `the term's SQL writes ${sql.weight} pieces, and SQL writes at most ${MAX_WEIGHT}: a subterm read in several places is written out at each`,
          'read a repeated subterm from a column computed once, or reshape the term so a growing subterm is not read twice at each level',
        ),
      )
    : Option.none()

/**
 * The refusal of `sql` nested deeper than `dialect` parses (`Sql.nesting`: a
 * related subquery and a custom call nest their parts a few levels further),
 * or none.
 */
export const nestingRefusal = (
  dialect: SqlDialect,
  sql: Sql,
): Option.Option<LowerUnsupportedError> => {
  const depth = sql.nesting
  return depth > MAX_NESTING[dialect]
    ? Option.some(
        refusal(
          `the statement nests ${depth} deep, and ${dialect} parses an expression nested at most ${MAX_NESTING[dialect]} deep`,
          'build a long chain as a balanced tree, or split the term into several',
        ),
      )
    : Option.none()
}
