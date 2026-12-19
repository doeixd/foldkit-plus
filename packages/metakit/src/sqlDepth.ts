/**
 * How deep a term SQL takes: the depth MetaKit lowers without exhausting the
 * stack, and the nesting each dialect's parser takes. Past either, the
 * lowering refuses by name, before it recurses or the database raises.
 */
import { Option } from 'effect'
import type * as Node from './node.js'
import { LowerUnsupportedError } from './passes/error.js'
import { matchSqlPiece, sqlLowerPass, sqlTargetId, type Sql, type SqlDialect } from './sqlPieces.js'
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
 * How deep `sql`'s parentheses nest, counting the text outside quotes; a
 * related subquery and a custom call nest their parts a few levels further.
 */
const nesting = (sql: Sql): number => {
  let depth = 0
  let deepest = 0
  let quote: string | undefined
  const inner = (parts: ReadonlyArray<Sql>, around: number) => {
    for (const part of parts) deepest = Math.max(deepest, depth + around + nesting(part))
  }
  for (const piece of sql) {
    matchSqlPiece(piece, {
      Text: ({ text }) => {
        for (const char of text) {
          if (quote !== undefined) {
            if (char === quote) quote = undefined
          } else if (char === "'" || char === '"') quote = char
          else if (char === '(') deepest = Math.max(deepest, ++depth)
          else if (char === ')') depth--
        }
      },
      Value: () => undefined,
      Column: () => undefined,
      Each: () => undefined,
      Foreign: ({ args }) => inner(args, 2),
      Rows: ({ where, value }) => inner([...Option.toArray(where), ...Option.toArray(value)], 4),
    })
  }
  return deepest
}

/** The refusal of `sql` nested deeper than `dialect` parses, or none. */
export const nestingRefusal = (
  dialect: SqlDialect,
  sql: Sql,
): Option.Option<LowerUnsupportedError> => {
  const depth = nesting(sql)
  return depth > MAX_NESTING[dialect]
    ? Option.some(
        refusal(
          `the statement nests ${depth} deep, and ${dialect} parses an expression nested at most ${MAX_NESTING[dialect]} deep`,
          'build a long chain as a balanced tree, or split the term into several',
        ),
      )
    : Option.none()
}
