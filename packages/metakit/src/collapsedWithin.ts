/** Whether a value that is compared holds, at any depth, a place whose two ways of holding nothing read alike. */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { optionInner } from './absenceShape.js'
import { collapsed } from './collapsedAbsence.js'
import { conversionOf } from './logicalSchema.js'
import { classFields } from './classFields.js'
import { setElementOf } from './setElement.js'

type Part = readonly [ast: SchemaAST.AST, at: ReadonlyArray<string>]

const partsOf = ([ast, at]: Part): ReadonlyArray<Part> => {
  const own = Option.getOrElse(classFields(ast), () => ast)
  if (SchemaAST.isObjects(own))
    return [
      ...own.propertySignatures.map(({ name, type }): Part => [type, [...at, String(name)]]),
      ...own.indexSignatures.map(({ type }): Part => [type, [...at, '*']]),
    ]
  if (SchemaAST.isArrays(own))
    return [
      ...own.elements.map((type, index): Part => [type, [...at, String(index)]]),
      ...own.rest.map((type): Part => [type, [...at, '*']]),
    ]
  const given = conversionOf(own)
  return given.value === 'unknown' ? [] : given.inside.map((type): Part => [type, at])
}

const declared = (ast: SchemaAST.AST): string | undefined => collapsed(absenceOf(ast))

/** Where a value of `ast` first holds such a place, as `says` finds one, and what the place is. */
export const collapsedIn = (
  ast: SchemaAST.AST,
  says: (ast: SchemaAST.AST) => string | undefined = declared,
): Option.Option<{ readonly at: ReadonlyArray<string>; readonly why: string }> => {
  const asked = new Set<SchemaAST.AST>()
  const parts: Array<Part> = [[ast, []]]
  for (const part of parts) {
    const [held, at] = part
    if (asked.has(held)) continue
    asked.add(held)
    const why = says(held)
    if (why !== undefined) return Option.some({ at, why })
    parts.push(...partsOf(part))
  }
  return Option.none()
}

/** Whether a value of `ast` holds, at any depth, an Option or a set: what a read converts, and a write by a Schema keeps. */
export const holdsConverted = (ast: SchemaAST.AST): boolean =>
  Option.isSome(
    collapsedIn(ast, part =>
      Option.isSome(optionInner(part)) || Option.isSome(setElementOf(part))
        ? 'converted'
        : undefined,
    ),
  )

/**
 * Throws where the comparison `caller` asks of a value of `ast` what a read of
 * it cannot say: `Some(null)` and `None` would be equal.
 */
export const refuseCollapsedWithin = (ast: SchemaAST.AST, caller: string): void => {
  const found = collapsedIn(ast)
  if (Option.isNone(found)) return
  const { at, why } = found.value
  const place = at.length === 0 ? 'a value compared' : `"${at.join('.')}" of a value compared`
  throw new Error(
    `[metakit] ${caller}: ${place} is ${why}; declare a tagged union there, or compare a Rec.pick of the other fields`,
  )
}
