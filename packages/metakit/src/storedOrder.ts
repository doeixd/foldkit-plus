import { hasOwn, sort } from './platform.js'

/**
 * Whether the key `a` comes before `b` in the fixed order of a node's parts:
 * positions by number, field and record keys by their text in code-unit
 * order, a symbol after every text.
 */
export const precedes = (a: PropertyKey, b: PropertyKey): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return a < b
  if (typeof a === 'symbol') return false
  return typeof b === 'symbol' || `${a}` < `${b}`
}

const compare = (a: PropertyKey, b: PropertyKey): number => {
  if (precedes(a, b)) return -1
  return precedes(b, a) ? 1 : 0
}

type Field<K extends string | symbol, P> = readonly [K, P]

/** Sort the plan once, after the Schema has selected its fields. */
export const orderFields = <K extends string | symbol, P>(
  fields: Array<Field<K, P>>,
): ReadonlyArray<Field<K, P>> => sort(fields, (a, b) => compare(a[0], b[0]))

/** Merge supplied index keys with the ordered plan. Select an index only at
 * its turn: a later selector can itself fail. Never sort the stored record. */
export const visitFields = <F extends string | symbol, P, K extends PropertyKey, R>(
  record: object,
  fields: ReadonlyArray<Field<F, P>>,
  place: (name: F, plan: P) => R,
  keys: Array<K> | undefined,
  indexed: (key: K) => R,
): R | undefined => {
  if (keys !== undefined) sort(keys, compare)
  let other = 0
  for (let at = 0; at < fields.length; at++) {
    const field = fields[at]!
    while (keys !== undefined && other < keys.length && precedes(keys[other]!, field[0])) {
      const result = indexed(keys[other++]!)
      if (result !== undefined) return result
    }
    if (!hasOwn(record, field[0])) continue
    const result = place(field[0], field[1])
    if (result !== undefined) return result
  }
  while (keys !== undefined && other < keys.length) {
    const result = indexed(keys[other++]!)
    if (result !== undefined) return result
  }
}
