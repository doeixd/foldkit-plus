/** Independent sort keys for ordered set members, from semantics.md §1. */
import { isOption, isDecimal, isDuration, isTime, isZone } from './values.js'
import { BigDecimal, DateTime, Duration, Option, Result } from 'effect'

class Opaque {
  constructor(readonly value: unknown) {}
}

type Key =
  | number
  | bigint
  | BigDecimal.BigDecimal
  | Duration.Duration
  | Key[]
  | Map<symbol, Key>
  | Opaque

const compare = (a: Key, b: Key): number => {
  if (a instanceof Opaque && b instanceof Opaque) {
    if (a.value === b.value) return 0
    throw new Incomparable()
  }
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return a.size - b.size
    let direction = 0
    for (const [name, left] of a) {
      const right = b.get(name)
      if (right === undefined) throw new Incomparable()
      const next = Math.sign(compare(left, right))
      if (next === 0) continue
      if (direction !== 0 && direction !== next) throw new Incomparable()
      direction = next
    }
    return direction
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    for (const [at, left] of a.entries()) {
      const right = b[at]
      if (right === undefined) return 1
      const difference = compare(left, right)
      if (difference !== 0) return difference
    }
    return a.length - b.length
  }
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1
    if (Number.isNaN(b)) return -1
    return a === b ? 0 : a - b
  }
  if (typeof a === 'bigint' && typeof b === 'bigint') return Number(a - b)
  if (BigDecimal.isBigDecimal(a) && BigDecimal.isBigDecimal(b)) return BigDecimal.Order(a, b)
  if (Duration.isDuration(a) && Duration.isDuration(b)) return Duration.Order(a, b)
  throw new Error('inconsistent set order keys')
}

const points = (text: string) => Array.from(text, char => char.codePointAt(0) ?? 0)

// Under Unknown, symbol data travels with a member but has no part in its
// order. Only a record freshly built by the independent read is marked.
const attached = new WeakSet<object>()
export const withAttachments = (record: object): object => {
  attached.add(record)
  return record
}

const keysFor = (all: boolean) => {
  const keyOf = (value: unknown): Key[] => {
    if (value === null || value === undefined) return [0]
    if (typeof value === 'boolean') return [1, Number(value)]
    if (typeof value === 'number') return [2, value]
    if (typeof value === 'string') return [3, points(value)]
    if (Array.isArray(value)) return [4, value.map(keyOf)]
    if (value instanceof Date) return [6, value.getTime()]
    if (isOption(value)) return Option.isNone(value) ? [7] : [7, keyOf(value.value)]
    if (typeof value === 'bigint') return [8, value]
    if (isTime(value))
      return DateTime.isUtc(value)
        ? [9, value.epochMilliseconds]
        : [12, value.epochMilliseconds, keyOf(value.zone)]
    if (isDuration(value)) return [10, value]
    if (isDecimal(value)) return [11, value]
    if (isZone(value))
      return DateTime.isTimeZoneOffset(value) ? [13, 0, value.offset] : [13, 1, points(value.id)]
    if (
      typeof value === 'object' &&
      (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    ) {
      const keys = Object.keys(value).sort((a, b) => compare(points(a), points(b)))
      const symbols = !all && attached.has(value) ? [] : Object.getOwnPropertySymbols(value)
      return [
        5,
        keys.map(name => [points(name), keyOf(Reflect.get(value, name))]),
        new Map(symbols.map(name => [name, keyOf(Reflect.get(value, name))])),
      ]
    }
    // A tie can safely discard an unordered attachment only by identity.
    if (all) return [14, new Opaque(value)]
    throw new Unordered()
  }
  return keyOf
}

const logicalKey = keysFor(false)
const storedKey = keysFor(true)

class Incomparable extends Error {}
class Unordered extends Error {}
const unordered = new WeakSet<ReadonlyArray<unknown>>()
export const lacksOrder = (value: unknown) => Array.isArray(value) && unordered.has(value)

/** Equality observes every projected part. Position reads need only the outer list's order. */
export const containsUnordered = (value: unknown): boolean => {
  if (Array.isArray(value)) return lacksOrder(value) || value.some(containsUnordered)
  if (value === null || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  return Reflect.ownKeys(value).some(key => {
    const field = Object.getOwnPropertyDescriptor(value, key)
    return field?.enumerable && containsUnordered(field.value)
  })
}

export const orderedMembers = (
  members: ReadonlyArray<unknown>,
): Result.Result<ReadonlyArray<unknown>, 'unsupported'> => {
  // Sorting the keys alongside their members keeps undefined in the sort and ties stable.
  try {
    const sorted = members
      .map(value => ({ value, key: logicalKey(value) }))
      .sort((a, b) => compare(a.key, b.key))
    return Result.succeed(
      sorted.flatMap(({ value, key }, at) => {
        const prior = sorted[at - 1]
        if (prior && compare(prior.key, key) === 0) {
          if (compare(storedKey(prior.value), storedKey(value)) !== 0) throw new Incomparable()
          return []
        }
        return [value]
      }),
    )
  } catch (error) {
    if (error instanceof Incomparable) return Result.fail('unsupported')
    if (!(error instanceof Unordered)) throw error
    unordered.add(members)
    return Result.succeed(members)
  }
}
