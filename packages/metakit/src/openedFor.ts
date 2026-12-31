/** What a value a term holds is to a reader outside of terms, by the place it goes to. */
import { Option, type SchemaAST } from 'effect'
import { askPlaceReaders } from './keptSchemas.js'
import { isReading } from './placeReading.js'
import { givenTo, openedWhole } from './termValue.js'

/**
 * What a reader outside of terms is given of `value`: the value as it is held, where a place of
 * `ast` reads it the same way (`storedOf`), else what a write there would be given; with no place,
 * the value with nothing left to convert.
 */
export const openedFor = (value: unknown, ast?: SchemaAST.AST): unknown =>
  ast === undefined
    ? openedWhole(value)
    : Option.getOrElse(storedOf(value, ast), () =>
        givenTo(value, Option.some(ast), undefined, 'reader'),
      )

/**
 * What a write at a place of `ast` stores of a reading: the value it was made from, where the two
 * places are read alike and it holds nothing the Schema does not declare. A term sees no more than
 * is declared, so what else a record holds must not go with it to another place.
 */
export const storedOf = (value: unknown, ast: SchemaAST.AST): Option.Option<object> =>
  isReading(value) ? value.storedAt(askPlaceReaders().readGuideOf(ast)) : Option.none()
