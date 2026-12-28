import { facts } from './platform.js'

/** Cache a pure derivation for the lifetime of its immutable input. */
export const memoized = <K extends object, V>(derive: (key: K) => V) => {
  const cache = facts<K, V>()
  return (key: K): V => {
    const known = cache.get(key)
    if (known !== undefined) return known
    const answer = derive(key)
    cache.set(key, answer)
    return answer
  }
}
