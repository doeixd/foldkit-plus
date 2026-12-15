import { Equal, Formatter, Option } from 'effect'
import { isHeldList } from './path.js'
import { isPlainObject } from './plain.js'

export interface Outcome {
  readonly state: unknown
  readonly emitted: ReadonlyArray<unknown>
  readonly refused: ReadonlyArray<unknown>
}

// Effect compares sets by membership, but equates the two signs of zero.
// Keep the stored numbers distinct even in rows and present optional fields.
export const sameValue = (x: unknown, y: unknown): boolean => {
  if (Object.is(x, y)) return true
  if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return false
  const leftOption = Option.isOption(x)
  const rightOption = Option.isOption(y)
  if (leftOption || rightOption) return leftOption && rightOption && sameOption(x, y)
  if (isHeldList(x) || isHeldList(y)) {
    return (
      isHeldList(x) &&
      isHeldList(y) &&
      x.keyField === y.keyField &&
      Equal.equals(x.structured?.shape, y.structured?.shape) &&
      sameValue(x.toArray(), y.toArray())
    )
  }
  if (Array.isArray(x) !== Array.isArray(y)) return false
  // Effect's equality of a map equates the two signs of zero in its values; a stored map is read exactly.
  if (x instanceof Map || y instanceof Map) {
    return (
      x instanceof Map &&
      y instanceof Map &&
      x.size === y.size &&
      [...x].every(([key, value]) => y.has(key) && sameValue(value, y.get(key)))
    )
  }
  if (!Array.isArray(x) && (!isPlainObject(x) || !isPlainObject(y))) {
    return Equal.equals(x, y)
  }
  const keys = Reflect.ownKeys(x)
  return (
    keys.length === Reflect.ownKeys(y).length &&
    keys.every(k => Object.hasOwn(y, k) && sameValue(Reflect.get(x, k), Reflect.get(y, k)))
  )
}

const sameOption = Option.makeEquivalence(sameValue)

// Emissions and refused messages are unordered, with multiplicity. Two steps
// leave a handful of each, so matching pairwise by `sameValue` alone is cheap
// and needs no hash to agree with it.
const sameBag = (x: ReadonlyArray<unknown>, y: ReadonlyArray<unknown>): boolean => {
  if (x.length !== y.length) return false
  const remaining = [...y]
  return x.every(value => {
    const at = remaining.findIndex(other => sameValue(value, other))
    if (at < 0) return false
    remaining.splice(at, 1)
    return true
  })
}

export const show = (value: unknown): string => {
  const text = Object.is(value, -0) ? '-0' : Formatter.format(value)
  return text.length > 60 ? `${text.slice(0, 59)}…` : text
}

const field = (state: object, key: PropertyKey) =>
  Object.hasOwn(state, key) ? show(Reflect.get(state, key)) : '<missing>'

export const differences = (forward: Outcome, backward: Outcome): string => {
  const [x, y] = [forward.state, backward.state]
  const fields: Array<string> = []
  if (isPlainObject(x) && isPlainObject(y)) {
    for (const key of new Set([...Reflect.ownKeys(x), ...Reflect.ownKeys(y)])) {
      if (
        !Object.hasOwn(x, key) ||
        !Object.hasOwn(y, key) ||
        !sameValue(Reflect.get(x, key), Reflect.get(y, key))
      ) {
        fields.push(`${String(key)} (${field(x, key)} or ${field(y, key)})`)
      }
    }
  } else if (!sameValue(x, y)) fields.push('the state')
  if (!sameBag(forward.emitted, backward.emitted)) fields.push('the records emitted')
  if (!sameBag(forward.refused, backward.refused)) fields.push('which step was refused')
  return fields.join(', ')
}
