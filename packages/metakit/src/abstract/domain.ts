import { Option, Result, type Schema, type SchemaAST } from 'effect'
import { effectOption } from '../loweredOption.js'
import { readHeld } from '../nodeText.js'
import * as Path from '../path.js'
import { isPlainObject } from '../plain.js'
import { put } from '../platform.js'
import { rebuiltType } from '../schemaRebuild.js'
import {
  checkOfType,
  holdsOnlyDeclared,
  type Leaf,
  walk,
  WholeFailure,
  type WholeCheck,
} from '../wholeCheck.js'

/**
 * The values of `schema` in their declared form, as its whole check:
 * a value `Schema.is` admits that is plain data in its declared
 * form, with no accessor, no cycle, no hole in a list, no Effect `Option`
 * where the Schema declares none, and no key the Schema does not declare.
 * Evaluation refuses the first four by name; an undeclared key is not part
 * of the declared form, though evaluation reads it (equality compares it).
 */
export const declaredCheck = (schema: Schema.Top): WholeCheck => {
  const type = rebuiltType(schema.ast)
  return value => checkDeclaredForm(type, value)
}

/** `declaredCheck` of `value` at `type`, the rebuilt type of a Schema or of one of its fields. */
export const checkDeclaredForm = (type: SchemaAST.AST, value: unknown): ReturnType<WholeCheck> => {
  const checked = checkOfType(type, value)
  return Result.isSuccess(checked) && !declaredForm(type, checked.success)
    ? Result.fail(WholeFailure.Invalid({ at: [] }))
    : checked
}

/**
 * The domain of every answer the checker and the provers give: a value in its
 * declared form (`declaredCheck`) that `schema` admits as it is held and as it
 * is read. A step that copies a place writes what it read there, so a value
 * the Schema refuses once read (`'\uD800'` at `Schema.Literal('\uD800')`, read
 * as U+FFFD) is one no copy keeps. A `True` is claimed of no value outside
 * the domain, and a witness is one inside it.
 */
export const domainCheck = (schema: Schema.Top): WholeCheck => {
  const declared = declaredCheck(schema)
  return value => {
    const checked = declared(value)
    if (Result.isFailure(checked)) return checked
    const read = asRead(checked.success)
    if (Object.is(read, checked.success)) return checked
    const admitted = declared(read)
    return Result.isFailure(admitted) ? admitted : checked
  }
}

/**
 * `value`, a copy the whole check made, with each text and number it holds as
 * a step's read gives it (`readHeld`): itself where a read changes none. What
 * holds them keeps its form: a read gives a `Set` as a list, an `Option` as
 * what it holds and `undefined` as null, and the write stores each again in
 * the form its place declares. A record's keys stay, as a read of a record
 * gives them as they are.
 */
const asRead = (value: unknown): unknown => {
  if (typeof value === 'string' || typeof value === 'number') return readHeld(value)
  if (typeof value !== 'object' || value === null) return value
  const option = effectOption(value)
  if (option !== undefined) {
    if (option.read !== 'some') return value
    const held = asRead(option.held)
    return Object.is(held, option.held) ? value : Option.some(held)
  }
  if (Array.isArray(value)) return eachRead(value) ?? value
  if (value instanceof Set) {
    const read = eachRead([...value])
    return read === undefined ? value : new Set(read)
  }
  if (Path.isHeldList(value)) {
    const read = eachRead(value.toArray())
    return read === undefined ? value : value.rebuild(read)
  }
  if (!isPlainObject(value)) return value
  const keys = Object.keys(value)
  const read = eachRead(Object.values(value))
  if (read === undefined) return value
  // A field under a symbol is one no path names, so no step reads it: it stays.
  const out = { ...value }
  keys.forEach((key, at) => put(out, key, read[at]))
  return out
}

/** `items` as they are read; undefined where a read changes none. */
const eachRead = (items: ReadonlyArray<unknown>): ReadonlyArray<unknown> | undefined => {
  const read = items.map(asRead)
  return read.some((each, at) => !Object.is(each, items[at])) ? read : undefined
}

/** Whether `copy`, which the whole check of `type` passed, holds no undeclared key and no undeclared Effect `Option`. */
const declaredForm = (type: SchemaAST.AST, copy: unknown): boolean =>
  holdsOnlyDeclared(type, copy) && Result.isSuccess(walk(type, copy, noUndeclaredOption))

/**
 * Whether `value`, a copy the whole check made (plain data), is or holds an
 * Effect `Option` at any depth, known by the recogniser the `'value'` read
 * refuses one by (`heldAt`).
 */
const holdsAnOption = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) return false
  if (effectOption(value) !== undefined) return true
  if (Array.isArray(value)) return value.some(holdsAnOption)
  return isPlainObject(value) && Object.values(value).some(holdsAnOption)
}

/** A place the walk does not go into (`Unknown`, `Any`, `object`) declares no Option, so holds none. */
const noUndeclaredOption: Leaf = value =>
  holdsAnOption(value) ? Result.fail(WholeFailure.Invalid({ at: [] })) : Result.void

/**
 * Whether `value` is one a reader's answer covers: admitted by `Schema.is`
 * and plain data in its declared form, with no accessor, no cycle, no hole
 * in a list, no Effect `Option` where `schema` declares none, no key it does
 * not declare, and nothing `schema` refuses once a step has read it (a lone
 * surrogate is read as U+FFFD, `-0` as `0`). A checker's `True` holds of
 * every such value, and the counterexample its `False` carries is one.
 */
export const covers = <S extends Schema.Top>(schema: S) => {
  const check = domainCheck(schema)
  return (value: unknown): value is S['Type'] => Result.isSuccess(check(value))
}
