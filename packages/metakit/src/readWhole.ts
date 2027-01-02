/** A stored value read whole by the guide of its place, with nothing kept of how it was held. */
import type { SchemaAST } from 'effect'
import { askPlaceReaders } from './keptSchemas.js'
import { toLogicalValue } from './logicalDomain.js'
import { childOf, eachOf, type Guided } from './logicalGuide.js'
import { Refusal } from './nodeOps.js'
import type { OwnShape } from './plainOption.js'

/** What `guide` reads of the whole of `value`. */
export const read = (value: unknown, guide: Guided, shape?: OwnShape): unknown =>
  toLogicalValue(value, 'path', { guide, shape, allowNonFinite: true })

export const unsupported = (detail: string): Refusal =>
  new Refusal({ reason: 'unsupported', at: 'path', detail })

/** What a path that ends at a place of `ast` gives of `stored`, whose Option the path has opened. */
export const readAtEnd = (ast: SchemaAST.AST, stored: unknown, shape?: OwnShape): unknown =>
  read(stored, askPlaceReaders().openedGuideOf(ast), shape)

/** Where a row stands in a list of `length`. */
export interface Position {
  readonly index: number
  readonly length: number
}

/**
 * The guide of an element of the list such a path reads, of the one at `position` where that is known: a
 * tuple has no other. It opens the Option an element declares, so no one opens it before.
 */
export const elementGuide = (list: Guided, position?: Position): Guided =>
  position === undefined ? eachOf(list) : childOf(list, `${position.index}`, () => position.length)

/** The same read from a list's declared place. */
export const elementOf = (ast: SchemaAST.AST, position?: Position): Guided =>
  elementGuide(askPlaceReaders().openedGuideOf(ast), position)

/** What an element of the list such a path reads holds, as `readAtEnd` gives the element. */
export const readElement = (ast: SchemaAST.AST, stored: unknown, shape?: OwnShape): unknown =>
  read(stored, elementOf(ast), shape)
