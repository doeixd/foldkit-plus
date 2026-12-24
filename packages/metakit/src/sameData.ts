/** Whether two values of plain data (records, lists and leaves) are the same; a value of any other kind is the same as itself alone. */
import { isPlainObject } from './platform.js'

/** The deepest nesting compared; a cycle passes it. */
const MAX_DEPTH = 512

const sameWithin =
  (depth: number) =>
  (a: unknown, b: unknown): boolean => {
    if (Object.is(a, b)) return true
    const lists = Array.isArray(a) && Array.isArray(b)
    if (depth > MAX_DEPTH || !(lists || (isPlainObject(a) && isPlainObject(b)))) return false
    // A list's length is a key of its own, and a hole in it is none.
    const keys = Reflect.ownKeys(a)
    const same = sameWithin(depth + 1)
    return (
      keys.length === Reflect.ownKeys(b).length &&
      keys.every(key => Object.hasOwn(b, key) && same(Reflect.get(a, key), Reflect.get(b, key)))
    )
  }

/**
 * Whether two values are the same plain data: lists and records by every key
 * of their own, in any order, and any other value as `Object.is` compares it.
 * A value of another kind (a Set, a date) is the same as itself alone.
 * JSON text is no such answer: it writes `-0` as `0`, and `Infinity` and `NaN`
 * as `null`.
 */
export const sameData: (a: unknown, b: unknown) => boolean = sameWithin(0)
