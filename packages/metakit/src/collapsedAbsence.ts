/**
 * An `Option` of a nullable value, or of another `Option`, holds nothing in two
 * ways, and a read gives null for both. So a term that reads such a place by
 * itself, or compares a value that holds one, could lose which of the two was
 * held. It is refused when it is built. A term that only passes the place on
 * stores what the place held, and is not.
 */
import type { SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { mayHold, type MayHold } from './mayHold.js'

interface Shape {
  readonly isNullableOption: boolean
  readonly isNestedOption: boolean
}

/** What a place of `shape` is, where a read of it cannot tell two ways of holding nothing apart. */
export const collapsed = ({ isNullableOption, isNestedOption }: Shape): string | undefined => {
  if (isNullableOption)
    return 'an Option of a value that may be null, which a path cannot tell from none'
  if (isNestedOption)
    return 'a nested Option (Option of an Option), whose two absences collapse into one null in expressions'
  return undefined
}

/**
 * What a place of `ast` is where it may hold nothing in two ways and its Schema does not say so: an
 * Option of `Schema.Json` or of `Schema.Unknown` may hold `Some(null)`. A plain null is stored there as
 * none, so no write can refuse one; a term that makes again what it read there is refused when it is built.
 */
export const undeclaredTwoWays = (ast: SchemaAST.AST): string | undefined => {
  const absence = absenceOf(ast)
  return absence.isOption && collapsed(absence) === undefined && mayHold(absence.inner).noValue
    ? 'an Option of a value that may be null, which its Schema does not say'
    : undefined
}

/** As `collapsed`, for a place of `ast` whether its Schema says so or not. */
export const heldTwoWays = (ast: SchemaAST.AST): string | undefined =>
  collapsed(absenceOf(ast)) ?? undeclaredTwoWays(ast)

/**
 * How a place of a result may hold no value. Its Schema is all that says what a function answers, so
 * a null is refused where two are held and the Schema says so, and where it does not.
 */
export const resultMayHold = (ast: SchemaAST.AST): MayHold => {
  const held = mayHold(ast)
  return undeclaredTwoWays(ast) === undefined ? held : { ...held, absentWrite: 'unsaid' }
}

/** Throws where a term of `caller` reads by itself the field `name`, a place of `ast` whose two ways of holding nothing read alike. */
export const refuseCollapsed = (ast: SchemaAST.AST, name: string, caller: string): void => {
  const why = collapsed(absenceOf(ast))
  if (why !== undefined) throw new Error(`[metakit] ${caller}: "${name}" is ${why}`)
}
