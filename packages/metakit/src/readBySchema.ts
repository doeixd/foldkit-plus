/** A value read by the Schema of its place, for a reader that holds one and no path to it. */
import type { SchemaAST } from 'effect'
import { isStop, reading, shapeOnce } from './copyWalk.js'
import { toLogicalValue } from './logicalDomain.js'
import { isRefusal, type Refusal } from './nodeOps.js'
import { sameLogicalValues } from './nodeText.js'
import { readGuideOf } from './placeGuide.js'
import { withPlaceReaders } from './placeReaders.js'
import { enter } from './placeReading.js'
import { unreadable } from './pathRead.js'
import { comparingFields, type OwnShape } from './plainOption.js'
import { comparisonOf } from './readOnce.js'

/** What a place of `ast` holds, as a value of a term to every depth, or the refusal of what no term holds. */
export const readWhole = (ast: SchemaAST.AST, stored: unknown, shape?: OwnShape): unknown =>
  toLogicalValue(stored, 'path', { guide: readGuideOf(ast), shape, allowNonFinite: true })

/**
 * Compare two states as a term reads them at one place. A refusal means
 * either the read failed or the values are outside the equality domain.
 */
export const sameRead = (ast: SchemaAST.AST, left: unknown, right: unknown): boolean | Refusal => {
  const traversal = reading()
  const { shape } = traversal.reads
  const operand = (stored: unknown) => {
    const value = comparingFields(shape, () => readWhole(ast, stored, shape))
    if (isRefusal(value)) return value
    const copy = comparisonOf(value, traversal)
    return isStop<unknown>(copy) ? unreadable(copy) : copy
  }
  const a = operand(left)
  if (isRefusal(a)) return a
  const b = operand(right)
  return isRefusal(b) ? b : sameLogicalValues(a, b)
}

/** What a place of `ast` holds, as a term holds it: converted where it is a scalar or a set, else a reading of it. */
export const readBy = (ast: SchemaAST.AST, stored: unknown, shape?: OwnShape): unknown => {
  withPlaceReaders()
  return enter(stored, readGuideOf(ast), shape ?? shapeOnce())
}
