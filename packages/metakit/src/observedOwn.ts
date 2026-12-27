/**
 * The writes a caller replays, taken once: what is compared with a state and
 * what is put in it are one reading. It imports nothing of Effect.
 */
import {
  create,
  descriptorOf,
  hasOwn,
  isArray,
  isPlainObject,
  ownKeys,
  protoOf,
  put,
} from './platform.js'

/**
 * `value` with each plain record and list of it copied, each part read once.
 * One `settled` says can never change, and one of a class (a table, a set, an `Option`),
 * is given as it is; so is one that holds itself, which the replay refuses.
 */
export const ownWrites = <A>(value: A, settled: (value: unknown) => boolean = () => false): A => {
  const above: Array<object> = []
  const own = (held: unknown): unknown => {
    if (!(isArray(held) || isPlainObject(held)) || settled(held) || above.includes(held))
      return held
    above.push(held)
    // cast: a prototype is an object or null
    const out: object = isArray(held) ? [] : (create(protoOf(held)) as object)
    if (isArray(held)) Reflect.set(out, 'length', held.length)
    for (const key of ownKeys(held)) {
      if (key === 'length' && isArray(held)) continue
      const found = descriptorOf(held, key)
      if (found === undefined || !found.enumerable) continue
      const part = own(hasOwn(found, 'value') ? found.value : Reflect.get(held, key))
      put(out, key, part)
    }
    above.pop()
    return out
  }
  // cast: a copy of `value`, part by part
  return own(value) as A
}
