import { equalMethod } from './effectValue.js'
import { effectOption } from './loweredOption.js'
import { wellFormed } from './portable.js'
import {
  apply,
  concat,
  hasOwn,
  isArray,
  isPlainObject,
  ownNames,
  same as objectIs,
} from './platform.js'

let symbolsOf!: (record: object) => ReadonlyArray<symbol> | undefined // state: set once by the private brand check

/**
 * Only the detached snapshot carries the symbol fields a place declares.
 * A caller's record can stand at another place that declares none.
 */
export class ComparedRecord {
  readonly [key: PropertyKey]: unknown
  readonly #fields: ReadonlyArray<symbol>
  constructor(fields: ReadonlyArray<symbol>) {
    this.#fields = fields
  }

  static {
    symbolsOf = record => (#fields in record ? record.#fields : undefined)
  }
}

export const comparisonKeys = (record: object): ReadonlyArray<string | symbol> => {
  const names = ownNames(record)
  const symbols = symbolsOf(record)
  return symbols === undefined ? names : concat<string | symbol>(names, symbols)
}

export const isComparedRecord = (value: object): value is Readonly<Record<PropertyKey, unknown>> =>
  isPlainObject(value) || symbolsOf(value) !== undefined

/** A dictionary's keys are text too. Visit only the symbols declared by the place. */
export const screenRecord = <R extends boolean | object>(
  record: Readonly<Record<PropertyKey, unknown>>,
  screen: (part: unknown) => R | undefined,
): R | undefined => {
  const keys = comparisonKeys(record)
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    const issue = (typeof key === 'string' && screen(key)) || screen(record[key])
    if (issue) return issue
  }
  return undefined
}

/**
 * One comparison for evaluation and printed pages. Each supplies its list
 * representation and how it reads built-ins (a page uses captured methods).
 * Text as a database holds it, zero by value, a set as its canonical list
 * and a table as its rows, an Effect Option by what it holds, lists
 * by element, plain records by their own enumerable keys, a `Date` by its
 * time, a pattern by its text and an Effect data type by its own `Equal`;
 * any other object only to itself.
 */
export const equalityBy = <S>(
  compared: (value: unknown, sets?: S) => unknown,
  compareOther: (a: object, b: object) => boolean,
) => {
  const same = (left: unknown, right: unknown, sets?: S): boolean => {
    const a = compared(left, sets)
    const b = compared(right, sets)
    if (typeof a === 'string' && typeof b === 'string')
      return a === b || wellFormed(a) === wellFormed(b)
    if (objectIs(a, b) || (a ?? null) === (b ?? null)) return true
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
    const optionA = effectOption(a)
    const optionB = effectOption(b)
    if (optionA || optionB) {
      if (optionA?.read === 'some' && optionB?.read === 'some')
        return same(optionA.held, optionB.held, sets)
      return optionA?.read === 'none' && optionB?.read === 'none'
    }
    if (isArray(a)) {
      if (!isArray(b) || a.length !== b.length) return false
      for (let index = 0; index < a.length; index++)
        if (!same(a[index], b[index], sets)) return false
      return true
    }
    if (isArray(b)) return false
    if (!isComparedRecord(a) || !isComparedRecord(b)) return compareOther(a, b)
    const keys = comparisonKeys(a)
    if (symbolsOf(a)?.length !== symbolsOf(b)?.length || keys.length !== comparisonKeys(b).length)
      return false
    for (let at = 0; at < keys.length; at++) {
      const key = keys[at]!
      if (!hasOwn(b, key) || !same(a[key], b[key], sets)) return false
    }
    return true
  }
  return same
}

/** Only two values with an inherited equality can compare by Effect's protocol. */
export const sameByEffect = (a: object, b: object): boolean => {
  const equal = equalMethod(a)
  return equal !== undefined && equalMethod(b) !== undefined && apply(equal, a, [b]) === true
}
