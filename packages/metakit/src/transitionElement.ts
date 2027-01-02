/**
 * The element a list write is given, as terms: the whole of it, or each field
 * beside the place it is written to. `transitionLists.ts` builds its writes of these.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { membersDroppingChecks } from './absenceShape.js'
import type { HeldAs, HeldIn } from './keyedArray.js'
import { claimsTable } from './loweredTable.js'
import * as Node from './node.js'
import { storedBeside } from './ops/writtenBeside.js'
import { claimsTerm, isExpr, type ExprInput } from './ops/core.js'
import { memberOfRecord } from './ops/rec.js'
import { fieldPlace, placeOfFields } from './placeParts.js'

/** A field's value as a path reads it, or, for a keyed list, the held list itself (stored as the held table). */
export type FieldInput<Env, A> = ExprInput<Env, A> | HeldIn<A>

/**
 * An element given to a list write: an expression for the whole element, or one per field. An
 * element that is itself a keyed list is its held value, a path to one, or the array of its rows;
 * the list stores it as the held table.
 */
export type ElementInput<Env, E> =
  | ExprInput<Env, E>
  | HeldIn<E>
  | (typeof HeldAs extends keyof E
      ? never
      : E extends Readonly<Record<string, unknown>>
        ? { readonly [K in keyof E]: FieldInput<Env, E[K]> }
        : never)

/** The fields the Schema of an element of `fields` declares that they leave out and that may be left out. */
const leftOutOf = (
  place: Option.Option<SchemaAST.AST>,
  fields: ReadonlyArray<readonly [string, Node.Node]>,
): ReadonlyArray<string> => {
  const member = Option.flatMap(place, ast =>
    memberOfRecord(membersDroppingChecks(ast).filter(SchemaAST.isObjects), fields),
  )
  if (Option.isNone(member)) return []
  const given = new Set(fields.map(([name]) => name))
  return member.value.propertySignatures.flatMap(({ name, type }) =>
    typeof name === 'string' && !given.has(name) && absenceOf(type).forms.omitted ? [name] : [],
  )
}

/** The fields `element` gives a value: one it names as undefined is not, where a key there may be left out. */
const entriesOf = (
  place: Option.Option<SchemaAST.AST>,
  element: object,
): ReadonlyArray<readonly [string, unknown]> => {
  const entries = Object.entries(element)
  const whole = placeOfFields(place, entries)
  return entries.filter(
    ([name, value]) =>
      value !== undefined ||
      !Option.exists(fieldPlace(whole, name), ast => absenceOf(ast).forms.omitted),
  )
}

/** The node of each value given for a field of a record at `place`, beside the others given with it. */
export const fieldNodes = (
  place: Option.Option<SchemaAST.AST>,
  given: ReadonlyArray<readonly [string, unknown]>,
  name: string,
): ReadonlyArray<readonly [string, Node.Node]> => {
  const whole = placeOfFields(place, given)
  return given.map(
    ([field, value]) => [field, storedBeside(fieldPlace(whole, field), value, name)] as const,
  )
}

/** The node of an element: the expression, or a record of field names to values. */
export const elementNodes = (
  place: Option.Option<SchemaAST.AST>,
  element: unknown,
  name: string,
):
  | { readonly whole: Node.Node }
  | {
      readonly fields: ReadonlyArray<readonly [string, Node.Node]>
      readonly leftOut: ReadonlyArray<string>
    } => {
  if (
    isExpr(element) ||
    claimsTerm(element) || // `toNode` refuses it by name
    element === null ||
    typeof element !== 'object' ||
    Array.isArray(element) ||
    claimsTable(element) // a list this copy did not make is refused by name
  )
    return { whole: storedBeside(place, element, name) }
  const fields = fieldNodes(place, entriesOf(place, element), name)
  return { fields, leftOut: leftOutOf(place, fields) }
}
