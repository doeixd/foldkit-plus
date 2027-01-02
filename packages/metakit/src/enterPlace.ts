/** What a path gives of a stored value, as a term holds it, by the Schema of the place it ends at. */
import type { SchemaAST } from 'effect'
import { shapeOnce } from './copyWalk.js'
import { askPlaceReaders } from './keptSchemas.js'
import { enter } from './placeReading.js'
import type { OwnShape } from './plainOption.js'
import { elementOf, type Position } from './readWhole.js'

/** What a path that ends at a place of `ast` gives of `stored`, as a term holds it: its Option is opened. */
export const enterAtEnd = (ast: SchemaAST.AST, stored: unknown, shape?: OwnShape): unknown =>
  enter(stored, askPlaceReaders().openedGuideOf(ast), shape ?? shapeOnce())

/** An element of the list such a path reads, as a term holds it. */
export const elementBy = (
  ast: SchemaAST.AST,
  stored: unknown,
  shape?: OwnShape,
  position?: Position,
): unknown => enter(stored, elementOf(ast, position), shape ?? shapeOnce())
