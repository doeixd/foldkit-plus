/** How every reader sees text and the values built from it: lone surrogates, NUL characters and NaN. */
import { Option } from 'effect'
import { Refusal } from './nodeOps.js'
import { isPlainObject } from './plain.js'

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g
const REPLACEMENT = String.fromCharCode(0xfffd)

/** `text` as SQLite's and Postgres's drivers hold it: each lone surrogate as U+FFFD. */
export const wellFormed = (text: string): string => text.replace(LONE_SURROGATE, REPLACEMENT)

const textIdentityInner = (
  value: unknown,
  seen: Set<object>,
  memo: Map<object, unknown>,
): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (value === null || typeof value !== 'object') return value
  if (memo.has(value)) return memo.get(value)
  if (seen.has(value)) return value
  if (Option.isOption(value)) {
    if (Option.isNone(value)) return value
    seen.add(value)
    const next = textIdentityInner(value.value, seen, memo)
    seen.delete(value)
    const result = next === value.value ? value : Option.some(next)
    memo.set(value, result)
    return result
  }
  if (Array.isArray(value)) {
    seen.add(value)
    let out: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const item = value[i]
      const next = textIdentityInner(item, seen, memo)
      if (next !== item && out === undefined) out = value.slice()
      if (out !== undefined) out[i] = next
    }
    seen.delete(value)
    const result = out ?? value
    memo.set(value, result)
    return result
  }
  if (isPlainObject(value)) {
    seen.add(value)
    let out: Record<string, unknown> | undefined
    for (const key of Object.keys(value)) {
      const item = value[key]
      const next = textIdentityInner(item, seen, memo)
      if (next !== item) {
        if (out === undefined) {
          out = (Object.getPrototypeOf(value) === null ? Object.create(null) : {}) as Record<
            string,
            unknown
          >
          for (const k of Object.keys(value)) {
            Object.defineProperty(out, k, {
              value: value[k],
              enumerable: true,
              writable: true,
              configurable: true,
            })
          }
        }
        Object.defineProperty(out, key, {
          value: next,
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
    }
    seen.delete(value)
    const result = out ?? value
    memo.set(value, result)
    return result
  }
  return value
}

/**
 * A value as every reader compares it: text as a database holds it
 * (`wellFormed`), so `'\uD800'` and `'�'` are one text to equality, a
 * `Match`, the checker and the solver alike; arrays, `Option.some` values and
 * plain objects are normalized recursively, returning the input unchanged when
 * nothing differs.
 */
export const textIdentity = (value: unknown): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (value === null || typeof value !== 'object') return value
  return textIdentityInner(value, new Set(), new Map())
}

const valueHoldsNul = (value: unknown, seen: Set<object>): boolean => {
  if (typeof value === 'string') return value.includes('\u0000')
  if (value === null || typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Option.isOption(value)) return Option.isSome(value) && valueHoldsNul(value.value, seen)
  if (Array.isArray(value)) return value.some(item => valueHoldsNul(item, seen))
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (valueHoldsNul(value[key], seen)) return true
    }
  }
  return false
}

/** Whether one of `values` (or a nested array/plain-object candidate) is text holding a NUL character. */
export const holdsNul = (values: ReadonlyArray<unknown>): boolean =>
  values.some(value => valueHoldsNul(value, new Set()))

/** The refusal of text holding a NUL character, which every text, equality and `Match` operation gives. */
export const unportable = (at: string): Refusal =>
  new Refusal({
    reason: 'unportable',
    at,
    detail: 'text holding a NUL character, which Postgres cannot store',
  })

/** The refusal of NaN by an operation that orders or compares numbers, as the databases part over it. */
export const unordered = (at: string): Refusal =>
  new Refusal({ reason: 'non-finite', at, detail: 'NaN has no order and no equal' })

const refusedForEqualityInner = (
  at: string,
  value: unknown,
  seen: Set<object>,
): Refusal | undefined => {
  if (typeof value === 'string') return value.includes('\u0000') ? unportable(at) : undefined
  if (typeof value === 'number') return Number.isNaN(value) ? unordered(at) : undefined
  if (value === null || typeof value !== 'object') return undefined
  if (Option.isOption(value)) {
    if (Option.isNone(value) || seen.has(value)) return undefined
    seen.add(value)
    return refusedForEqualityInner(at, value.value, seen)
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return undefined
    seen.add(value)
    for (const item of value) {
      const refused = refusedForEqualityInner(at, item, seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) return undefined
    seen.add(value)
    for (const key of Object.keys(value)) {
      const refused = refusedForEqualityInner(at, value[key], seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  return undefined
}

/**
 * The refusal of an operand an equality refuses whatever the others hold:
 * text holding a NUL, or NaN; candidates, arrays and plain objects are looked into.
 */
export const refusedForEquality = (at: string, value: unknown): Refusal | undefined => {
  if (typeof value === 'string') return value.includes('\u0000') ? unportable(at) : undefined
  if (typeof value === 'number') return Number.isNaN(value) ? unordered(at) : undefined
  if (value === null || typeof value !== 'object') return undefined
  return refusedForEqualityInner(at, value, new Set())
}
