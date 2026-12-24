/**
 * Whether two values are one stored value: the second equality question rule
 * 32 allows beside the language's (`nodeText.same`), and the one place it is
 * answered.
 *
 * The language's equality asks whether a reader can tell two values apart, so
 * it reads `-0` as `0`, a lone surrogate as `U+FFFD` and an Effect `Option` as
 * the plain record of the same tag. This asks whether a store keeps them apart:
 * two orders of steps leave one state only if what they store is identical
 * (`pairsOutcome.ts`, `transitionWrites.ts`), and a kept view may skip a
 * row's update only if the row it keeps is the row recomputing would keep
 * (`keptDelta.ts`, `keptGroup.ts`, `keptOperators.ts`, `keptSort.ts`), and a
 * set write may keep the held set only if it is the set the write stores
 * (`setHeld.ts`, `writeHolds.ts`). Calling
 * two stored values apart when a reader could not costs one redundant update;
 * calling them one when a store could tell them apart loses one, so every sign
 * of zero, form of an `Option` and code unit of text is kept distinct. A value
 * the language does not compare (a class instance, a `Data` value) is held to
 * its own Effect `Equal`.
 */
import { Equal, Option } from 'effect'
import { isEffectOption } from './effectValue.js'
import { isHeldList } from './pathStore.js'
import { isPlainObject } from './platform.js'

export const sameStored = (x: unknown, y: unknown): boolean => {
  if (Object.is(x, y)) return true
  if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return false
  const leftOption = isEffectOption(x)
  const rightOption = isEffectOption(y)
  if (leftOption || rightOption) return leftOption && rightOption && sameOption(x, y)
  if (isHeldList(x) || isHeldList(y)) {
    return (
      isHeldList(x) &&
      isHeldList(y) &&
      x.keyField === y.keyField &&
      x.whole === y.whole && // rows known of a longer list are not that list
      Equal.equals(x.structured?.shape, y.structured?.shape) &&
      sameStored(x.toArray(), y.toArray())
    )
  }
  if (Array.isArray(x) !== Array.isArray(y)) return false
  // Effect's equality of a set equates members by its own `Equal`, which reads `-0` inside a record as `0`.
  if (x instanceof Set || y instanceof Set) {
    return x instanceof Set && y instanceof Set && x.size === y.size && sameMembers(x, y)
  }
  // Effect's equality of a map equates the two signs of zero in its values; a stored map is read exactly.
  if (x instanceof Map || y instanceof Map) {
    return (
      x instanceof Map &&
      y instanceof Map &&
      x.size === y.size &&
      [...x].every(([key, value]) => y.has(key) && sameStored(value, y.get(key)))
    )
  }
  if (!Array.isArray(x) && (!isPlainObject(x) || !isPlainObject(y))) {
    // A record is never an instance: Effect would call the functions the record holds under its `Equal` and `Hash` keys.
    return isPlainObject(x) === isPlainObject(y) && Equal.equals(x, y)
  }
  const keys = Reflect.ownKeys(x)
  return (
    keys.length === Reflect.ownKeys(y).length &&
    keys.every(k => Object.hasOwn(y, k) && sameStored(Reflect.get(x, k), Reflect.get(y, k)))
  )
}

const sameOption = Option.makeEquivalence(sameStored)

/**
 * Whether two lists hold the same stored values with the same multiplicity, in
 * any order. `sameStored` is an equivalence, so pairing each value with the
 * first unpaired one it matches never strands a value a full matching would pair.
 */
export const sameBag = (x: ReadonlyArray<unknown>, y: ReadonlyArray<unknown>): boolean => {
  if (x.length !== y.length) return false
  const remaining = [...y]
  return x.every(value => {
    const at = remaining.findIndex(other => sameStored(value, other))
    if (at < 0) return false
    remaining.splice(at, 1)
    return true
  })
}

// A member both sets hold by identity pairs with itself, so only the rest are matched pairwise.
const sameMembers = (x: ReadonlySet<unknown>, y: ReadonlySet<unknown>): boolean =>
  sameBag(
    [...x].filter(member => !y.has(member)),
    [...y].filter(member => !x.has(member)),
  )
