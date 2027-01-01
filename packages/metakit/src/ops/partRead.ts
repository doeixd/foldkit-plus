/**
 * What a term that reads a part of another term's value asks before it is built: whether the part holds
 * nothing in two ways a read gives alike. A path asks it of the place it ends at; a term that reads a part
 * of a value no path names (a field of a record that may be one of several, an element at an index) asks it here.
 */
import { nodeOf } from '../term.js'
import { Option, SchemaAST } from 'effect'
import { membersDroppingChecks } from '../absenceShape.js'
import { refuseCollapsed } from '../collapsedAbsence.js'
import { positionOf } from '../listElement.js'
import { nodeListAst } from '../nodeListAst.js'
import type { Expr } from '../path.js'
import { inOption } from '../placeParts.js'
import { readTextOf } from '../readText.js'
import { astOf } from './termAst.js'

/** The Schema of each record or list `whole` may be, where one says. */
const mayBeOf = (whole: Expr<never, unknown>): ReadonlyArray<SchemaAST.AST> =>
  Option.match(Option.firstSomeOf([nodeListAst(nodeOf(whole)), astOf(whole)]), {
    onNone: () => [],
    onSome: membersDroppingChecks,
  })

/** Throws where a term of `caller` reads by itself the field `name` of `record`, and a record it may be holds nothing there in two ways. */
export const refuseField = (record: Expr<never, unknown>, name: string, caller: string): void => {
  for (const one of mayBeOf(record).filter(SchemaAST.isObjects))
    for (const field of one.propertySignatures)
      if (field.name === name) refuseCollapsed(field.type, name, caller)
}

/** As `refuseField`, for an element of `list`: the one at `index` where that is known, else any. */
export const refuseElement = (list: Expr<never, unknown>, caller: string, index?: number): void => {
  for (const one of mayBeOf(list).filter(SchemaAST.isArrays))
    for (const element of index === undefined
      ? [...one.elements, ...one.rest]
      : Option.toArray(positionOf(one, Infinity, index)))
      refuseCollapsed(element, '$', caller)
}

/** How a row at a place is read, its own `Option` told apart from none. */
const rowText = (row: SchemaAST.AST): string => {
  const held = inOption(row)
  return `${held === row ? '' : '?'}${readTextOf(held)}`
}

/**
 * Throws where a term of `caller` takes rows out of a tuple whose positions are read apart. A row taken out
 * stands at another position than it had, or at none, and read by that one an `Option` or a field is lost.
 */
export const refuseRowsApart = (list: Expr<never, unknown>, caller: string): void => {
  for (const one of mayBeOf(list).filter(SchemaAST.isArrays)) {
    const [first, ...others] = [...one.elements, ...one.rest].map(rowText)
    if (others.some(row => row !== first))
      throw new Error(
        `[metakit] ${caller}: the positions of the tuple are not all read alike, and a row taken out of it no longer says which it had; read each position by its own path`,
      )
  }
}
