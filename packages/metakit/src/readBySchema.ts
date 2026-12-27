/** A value read by the Schema of its place, for a reader that holds one and no path to it. */
import type { SchemaAST } from 'effect'
import { shapeOnce } from './copyWalk.js'
import { toLogicalValue } from './logicalDomain.js'
import { readGuideOf } from './placeGuide.js'
import { withPlaceReaders } from './placeReaders.js'
import { enter } from './placeReading.js'
import type { OwnShape } from './plainOption.js'

/** What a place of `ast` holds, as a value of a term to every depth, or the refusal of what no term holds. */
export const readWhole = (ast: SchemaAST.AST, stored: unknown, shape?: OwnShape): unknown =>
  toLogicalValue(stored, 'path', { guide: readGuideOf(ast), shape, allowNonFinite: true })

/** What a place of `ast` holds, as a term holds it: converted where it is a scalar or a set, else a reading of it. */
export const readBy = (ast: SchemaAST.AST, stored: unknown, shape?: OwnShape): unknown => {
  withPlaceReaders()
  return enter(stored, readGuideOf(ast), shape ?? shapeOnce())
}
