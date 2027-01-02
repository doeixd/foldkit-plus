/** What a value a term holds is to a reader outside of terms, by the place it goes to. */
import { Option, type SchemaAST } from 'effect'
import { askPlaceReaders } from './keptSchemas.js'
import { isReading, storedRows } from './placeReading.js'
import { denseLayout } from './arrayLayout.js'
import { shapeOnce } from './copyWalk.js'
import { projectRows } from './ownFields.js'
import { arrayProto, hasOwn, isArray, put } from './platform.js'
import { givenTo, openedWhole } from './termValue.js'

/**
 * With no place, open `value` completely. At a place of `ast`, reuse a complete value held
 * there in the same form. Otherwise pass the original term value to `receive`, so the
 * destination can apply its own storage plan, or give what a write there would take.
 */
export const openedFor = (
  value: unknown,
  ast?: SchemaAST.AST,
  receive?: (value: unknown) => unknown,
): unknown => {
  if (ast === undefined) return openedWhole(value)
  return Option.getOrElse(storedOf(value, ast), () =>
    receive === undefined ? givenTo(value, Option.some(ast), undefined, 'reader') : receive(value),
  )
}

/**
 * What a write at a place of `ast` stores of a reading: the value it was made from, where the two
 * places are read alike and it holds nothing the Schema does not declare. A term sees no more than
 * is declared, so what else a record holds must not go with it to another place.
 */
export const storedOf = (value: unknown, ast: SchemaAST.AST): Option.Option<object> =>
  isReading(value) ? value.storedAt(askPlaceReaders().readGuideOf(ast)) : Option.none()

/** Source positions and lazy term reads of a stable selection. Repeated values
 * match in order, taking the first remaining identical source position. */
export const selectionOf = (
  source: ReadonlyArray<unknown>,
  selected: unknown,
): Option.Option<ReadonlyArray<{ readonly index: number; readonly read: () => unknown }>> => {
  const shape = shapeOnce()
  const snapshot = (list: unknown) => {
    if (!isArray(list) || shape.prototypeOf(list) !== arrayProto) return
    const layout = denseLayout(list, shape)
    if (!layout) return
    const rows: unknown[] = []
    for (let i = 0; i < layout.length; i++) {
      const field = shape.descriptor(list, `${i}`)
      if (!field || !hasOwn(field, 'value')) return
      put(rows, i, field.value)
    }
    return rows
  }
  try {
    const before = snapshot(source)
    const kept = snapshot(Option.getOrUndefined(storedRows(selected)))
    if (!before || !kept) return Option.none()
    const reading = isReading(selected) ? selected : undefined
    return Option.fromUndefinedOr(
      projectRows(before, kept, (index, at) => ({
        index,
        read: () =>
          reading === undefined
            ? kept[at]
            : reading.element(kept[at], { index: at, length: kept.length }),
      })),
    )
  } catch {
    return Option.none()
  }
}
