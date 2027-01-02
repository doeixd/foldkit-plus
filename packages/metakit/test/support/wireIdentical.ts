/**
 * Whether the wire codec gave back exactly the value it was sent: the sign of
 * zero, a `BigDecimal`'s scale, an `Option` and a `Set` as their own kinds, a
 * set's members in any order. A codec's fidelity, not the language's equality:
 * whether a host's answer agrees with the reference is `answersAgree`
 * (`hostBatch.ts`), which asks the kernel's referee.
 */
import { BigDecimal, DateTime, Duration, Option } from 'effect'
import { isPlainRecord } from '../../src/transitionObserveSchema.js'

const bucketKey = (v: unknown, d: number): string => {
  if (v === null) return 'n'
  if (typeof v === 'number') return Object.is(v, -0) ? 'd:-0' : `d:${v}`
  if (typeof v !== 'object') return `${typeof v}:${String(v)}`
  if (d >= 2) return '_'
  if (Option.isOption(v)) return Option.isNone(v) ? 'O:N' : `O:S:${bucketKey(v.value, d + 1)}`
  if (BigDecimal.isBigDecimal(v)) return `BD:${v.value}:${v.scale}`
  if (DateTime.isDateTime(v)) return `DT:${DateTime.isUtc(v) ? DateTime.toEpochMillis(v) : 'z'}`
  if (v instanceof Date) return `D:${v.getTime()}`
  if (Duration.isDuration(v)) return 'Du'
  if (v instanceof Set) return `S:${v.size}`
  if (Array.isArray(v)) return `A:${v.length}:${v.length > 0 ? bucketKey(v[0], d + 1) : ''}`
  if (isPlainRecord(v)) {
    const ks = Object.keys(v).sort()
    return `R:${ks.length}:${ks.map(k => `${k}=${bucketKey(v[k], d + 1)}`).join(',')}`
  }
  return '?'
}

export const wireIdentical = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false

  const aIsOption = Option.isOption(a)
  const bIsOption = Option.isOption(b)
  if (aIsOption || bIsOption) {
    if (!aIsOption || !bIsOption) return false
    if (Option.isNone(a) && Option.isNone(b)) return true
    return Option.isSome(a) && Option.isSome(b) && wireIdentical(a.value, b.value)
  }

  if (BigDecimal.isBigDecimal(a) || BigDecimal.isBigDecimal(b)) {
    return (
      BigDecimal.isBigDecimal(a) &&
      BigDecimal.isBigDecimal(b) &&
      a.value === b.value &&
      a.scale === b.scale
    )
  }

  if (DateTime.isDateTime(a) || DateTime.isDateTime(b)) {
    return (
      DateTime.isDateTime(a) &&
      DateTime.isDateTime(b) &&
      DateTime.isUtc(a) &&
      DateTime.isUtc(b) &&
      DateTime.toEpochMillis(a) === DateTime.toEpochMillis(b)
    )
  }

  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime())
  }

  if (Duration.isDuration(a) || Duration.isDuration(b)) {
    return Duration.isDuration(a) && Duration.isDuration(b) && Duration.equals(a, b)
  }

  if (a instanceof Set || b instanceof Set) {
    if (!(a instanceof Set) || !(b instanceof Set) || a.size !== b.size) return false
    const buckets = new Map<string, Array<unknown>>()
    for (const item of b) {
      const k = bucketKey(item, 0)
      const list = buckets.get(k)
      if (list !== undefined) list.push(item)
      else buckets.set(k, [item])
    }
    for (const item of a) {
      const list = buckets.get(bucketKey(item, 0))
      if (list === undefined) return false
      const idx = list.findIndex(cand => wireIdentical(item, cand))
      if (idx === -1) return false
      list.splice(idx, 1)
    }
    return true
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, index) => wireIdentical(item, b[index]))
  }

  if (!isPlainRecord(a) || !isPlainRecord(b)) return false
  const keysA = Object.keys(a)
  if (keysA.length !== Object.keys(b).length) return false
  return keysA.every(key => Object.hasOwn(b, key) && wireIdentical(a[key], b[key]))
}
