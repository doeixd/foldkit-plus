import { equalMethod } from './effectValue.js'
import { optionOf } from './loweredOption.js'
import { wellFormed } from './portable.js'
import { apply, hasOwn, isArray, isPlainObject, ownNames, same as objectIs } from './platform.js'

/**
 * One comparison for evaluation and printed pages. Each supplies its list
 * representation and how it reads built-ins (a page uses captured methods).
 * Text as a database holds it, zero by value, a set as its canonical list
 * and a table as its rows, an Option in either form by what it holds, lists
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
    const optionA = optionOf(a)
    const optionB = optionOf(b)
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
    if (!isPlainObject(a) || !isPlainObject(b)) return compareOther(a, b)
    const keys = ownNames(a)
    if (keys.length !== ownNames(b).length) return false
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
