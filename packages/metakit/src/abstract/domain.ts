import { Result, type Schema, type SchemaAST } from 'effect'
import { effectOption } from '../loweredOption.js'
import { isPlainObject } from '../platform.js'
import { rebuiltType } from '../schemaRebuild.js'
import { normalizeRead } from '../ops/eval.js'
import { termText } from '../termText.js'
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
 * as U+FFFD) is one no copy keeps. There are two such reads: a whole value
 * read with its Schema has its text made well formed and keeps a `-0` inside
 * it (`readDeclared`), and one read a field at a time has neither. A `True` is
 * claimed of no value outside the domain, and a witness is one inside it.
 */
export const domainCheck = (schema: Schema.Top): WholeCheck => {
  const declared = declaredCheck(schema)
  return value => {
    const checked = declared(value)
    if (Result.isFailure(checked)) return checked
    let rejected: WholeFailure | undefined
    const reject = (): never => {
      rejected = WholeFailure.Invalid({ at: [] })
      throw rejected
    }
    try {
      const held = checked.success
      const apart = termText(held, reject, undefined, normalizeRead)
      if (Object.is(apart, held)) return checked
      const refused = declared(apart)
      if (Result.isFailure(refused)) return refused
      const whole = termText(held, reject)
      if (Object.is(whole, held)) return checked
      const admitted = declared(whole)
      return Result.isFailure(admitted) ? admitted : checked
    } catch (error) {
      if (rejected === undefined || error !== rejected) throw error
      return Result.fail(rejected)
    }
  }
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
 * not declare, no colliding keys and nothing `schema` refuses once read (a lone
 * surrogate is read as U+FFFD, `-0` as `0`). A checker's `True` holds of
 * every such value, and the counterexample its `False` carries is one.
 */
export const covers = <S extends Schema.Top>(schema: S) => {
  const check = domainCheck(schema)
  return (value: unknown): value is S['Type'] => Result.isSuccess(check(value))
}
