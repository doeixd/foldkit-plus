/** Whether a read gives null because its place, or one above it, holds no value. */
import type { AnyPath } from './path.js'
import { isPath, pathNode } from './term.js'
import { Option, type SchemaAST } from 'effect'
import { mayHold } from './mayHold.js'
import type { PathNode } from './nodeTree.js'
import { startOf } from './pathRoot.js'
import { wayMayMiss } from './pathSchema.js'

/**
 * Whether `path`, whose place is declared `held`, may read null: a record or
 * a tuple built from its parts must be null there too, never built beneath
 * the absent place.
 */
export const mayReadNone = (path: AnyPath | PathNode, held: SchemaAST.AST): boolean =>
  mayHold(held).noValue ||
  Option.exists(startOf(path), ({ at, ast }) =>
    wayMayMiss(ast, (isPath(path) ? pathNode(path) : path).segments.slice(at.length)),
  )
