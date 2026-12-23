/** Whether a read gives null because its place, or one above it, holds no value. */
import { Option, type SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import type { PathNode } from './nodeTree.js'
import { startOf } from './pathRoot.js'
import { wayMayMiss } from './pathSchema.js'

/**
 * Whether `path`, whose place is declared `held`, may read null: a record or
 * a tuple built from its parts must be null there too, never built beneath
 * the absent place.
 */
export const mayReadNone = (path: { readonly node: PathNode }, held: SchemaAST.AST): boolean =>
  absenceOf(held).mayBeAbsent ||
  Option.exists(startOf(path), ({ at, ast }) =>
    wayMayMiss(ast, path.node.segments.slice(at.length)),
  )
