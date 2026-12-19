/** How every reader sees text, held values (`Option`, `Set`, `HeldList`) and the values built from them: lone surrogates, NUL characters, canonical set order, and NaN. */
import { Option } from 'effect'
import { HeldListId, readable, Refusal, unordered, unportable, wellFormed } from './nodeOps.js'
import { isPlainObject } from './plain.js'

// Each lives where a step reads it (`nodeOps.ts`), which the step's guard holds to the built-ins captured at load.
export { HeldListId, readable, unordered, unportable, wellFormed }

interface ReadableHeldList {
  readonly [HeldListId]: true
  readonly toArray: () => ReadonlyArray<unknown>
  readonly at: (index: number) => Option.Option<unknown>
}

const isReadableHeldList = (value: unknown): value is ReadableHeldList =>
  typeof value === 'object' && value !== null && HeldListId in value

/**
 * `value` with every held list (a `Keyed`) in it as the array of its rows, which is how a reader
 * reads one; the value itself where it holds none. A cyclic or unreadable value is left for
 * `outsideDomain` to refuse.
 */
export const unheld = (value: unknown, ancestors: ReadonlySet<object> = new Set()): unknown => {
  if (typeof value !== 'object' || value === null || ancestors.has(value)) return value
  const inside = new Set(ancestors).add(value)
  if (HeldListId in value) {
    // cast: a held list has the `toArray` that `HeldListId` promises (`ReadableHeldList`)
    const rows = (value as unknown as { readonly toArray: () => ReadonlyArray<unknown> }).toArray()
    return rows.map(row => unheld(row, inside))
  }
  const isArray = Array.isArray(value)
  const prototype: unknown = Object.getPrototypeOf(value)
  if (
    isArray ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null
  )
    return value
  const changes: Array<readonly [string, unknown]> = []
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!
    if (!('value' in descriptor)) continue
    const inner = unheld(descriptor.value, inside)
    if (inner !== descriptor.value) changes.push([key, inner])
  }
  if (changes.length === 0) return value
  const copy = isArray ? [...value] : { ...value }
  for (const [key, inner] of changes) Reflect.set(copy, key, inner)
  return copy
}

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

/** -1, 0 or 1 as `a` is before, at or after `b` by Unicode code point (not UTF-16 code unit). */
export const byCodePoint = (a: string, b: string): number => {
  if (a === b) return 0
  for (let i = 0, j = 0; ;) {
    const x = a.codePointAt(i)
    const y = b.codePointAt(j)
    if (x !== y) return x === undefined ? -1 : y === undefined ? 1 : x < y ? -1 : 1
    if (x === undefined) return 0
    i += x > 0xffff ? 2 : 1
    j += y! > 0xffff ? 2 : 1
  }
}

const canonicalRank = (value: unknown): number => {
  if (value === null) return 0
  const kind = typeof value
  if (kind === 'boolean') return 1
  if (kind === 'number') return 2
  if (kind === 'string') return 3
  if (Array.isArray(value)) return 4
  if (isPlainObject(value)) return 5
  if (value instanceof Date) return 6
  if (Option.isOption(value)) return 7
  return 8
}

/**
 * Total canonical ordering over expression values: `null`, booleans
 * (`false < true`), numbers (ascending, `-0 === 0`, `NaN` last), strings by
 * Unicode code point, arrays lexicographically, plain objects by sorted
 * own keys then values, `Date` by epoch millis, and `Option` (`None < Some(v)`
 * ordered recursively by `v`). Shared by every set canonicalizer so `Sets.of`,
 * `Sets.*`, `arr.include`/`exclude`, and `heldForms` agree identically.
 */
export const compareCanonical = (a: unknown, b: unknown): number => compareValues(a, b)

interface Comparison {
  readonly left: object
  readonly right: object
  readonly parent: Comparison | undefined
}

const compareValues = (a: unknown, b: unknown, parent?: Comparison): number => {
  if (a === b) return 0
  const rankDiff = canonicalRank(a) - canonicalRank(b)
  if (rankDiff !== 0) return rankDiff
  if (a === null) return 0
  if (typeof a === 'boolean') return a ? 1 : -1
  if (typeof a === 'number') {
    if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1
    if (Number.isNaN(b)) return -1
    return a < (b as number) ? -1 : 1
  }
  if (typeof a === 'string') return byCodePoint(a, b as string)
  if (a instanceof Date && b instanceof Date) return compareValues(a.getTime(), b.getTime())
  for (let each = parent; each !== undefined; each = each.parent) {
    if (each.left === a && each.right === b) return 0
  }
  if (Option.isOption(a) && Option.isOption(b)) {
    if (Option.isNone(a)) return Option.isNone(b) ? 0 : -1
    if (Option.isNone(b)) return 1
    return compareValues(a.value, b.value, { left: a, right: b, parent })
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const comparison = { left: a, right: b, parent }
    const len = Math.min(a.length, b.length)
    for (let i = 0; i < len; i++) {
      const diff = compareValues(a[i], b[i], comparison)
      if (diff !== 0) return diff
    }
    return Math.sign(a.length - b.length)
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const comparison = { left: a, right: b, parent }
    const ka = Object.keys(a).sort(byCodePoint)
    const kb = Object.keys(b).sort(byCodePoint)
    const len = Math.min(ka.length, kb.length)
    for (let i = 0; i < len; i++) {
      const keyDiff = byCodePoint(ka[i]!, kb[i]!)
      if (keyDiff !== 0) return keyDiff
      const valDiff = compareValues(a[ka[i]!], b[kb[i]!], comparison)
      if (valDiff !== 0) return valDiff
    }
    return Math.sign(ka.length - kb.length)
  }
  return 0
}

const sameCanonical = (a: unknown, b: unknown, parent?: Comparison): boolean => {
  if (a === b) return true
  const rank = canonicalRank(a)
  if (rank !== canonicalRank(b)) return false
  if (rank === 0) return true
  if (rank === 1 || rank === 3) return false
  if (rank === 2) return Number.isNaN(a) && Number.isNaN(b)
  if (rank === 6) {
    const ta = (a as Date).getTime()
    const tb = (b as Date).getTime()
    return ta === tb || (Number.isNaN(ta) && Number.isNaN(tb))
  }
  if (rank === 8) return Object.is(a, b)
  for (let each = parent; each !== undefined; each = each.parent) {
    if (each.left === a && each.right === b) return true
  }
  if (Option.isOption(a) && Option.isOption(b)) {
    if (Option.isNone(a)) return Option.isNone(b)
    if (Option.isNone(b)) return false
    return sameCanonical(a.value, b.value, { left: a, right: b, parent })
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    const comparison = { left: a, right: b, parent }
    for (let i = 0; i < a.length; i++) {
      if (!sameCanonical(a[i], b[i], comparison)) return false
    }
    return true
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    if (ka.length !== kb.length) return false
    const comparison = { left: a, right: b, parent }
    for (const key of ka) {
      if (!Object.hasOwn(b, key) || !sameCanonical(a[key], b[key], comparison)) return false
    }
    return true
  }
  return Object.is(a, b)
}

/** Sort and deduplicate `items` under `compareCanonical`: the single canonical set form across all readers. */
export const canonicalizeSet = <T>(items: ReadonlyArray<T>): ReadonlyArray<T> => {
  if (items.length <= 1) return [...items]
  const sorted = [...items].sort(compareCanonical)
  const out: Array<T> = [sorted[0]!]
  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i]!
    let duplicate = false
    for (let j = out.length - 1; j >= 0 && compareValues(item, out[j]) === 0; j--) {
      if (sameCanonical(item, out[j])) {
        duplicate = true
        break
      }
    }
    if (!duplicate) out.push(item)
  }
  return out
}

type SetReader = (
  value: ReadonlySet<unknown>,
  seen?: Set<object>,
  memo?: Map<object, unknown>,
) => ReadonlyArray<unknown>

/** No-op: `readHeld` and `textIdentity` canonicalize `Set` values directly without registration order dependence. */
export const registerSetReader = (_reader: SetReader): void => {}

/**
 * Canonicalize a `ReadonlySet` to its sorted unique array, normalizing each
 * element through `textIdentity`. Exported for `ops/set.ts` to register as
 * the single `Set` reader when a page uses sets.
 */
export const canonicalSetFrom = (
  value: ReadonlySet<unknown>,
  seen: Set<object> = new Set(),
  memo: Map<object, unknown> = new Map(),
): ReadonlyArray<unknown> => {
  seen.add(value)
  const items: Array<unknown> = []
  for (const item of value) {
    items.push(textIdentityInner(item, seen, memo))
  }
  seen.delete(value)
  const result = canonicalizeSet(items)
  memo.set(value, result)
  return result
}

/**
 * One storage-to-value boundary for held values: unwraps `Option` (`None` ->
 * `null`), maps `undefined` -> `null`, normalizes `-0` -> `0`, and reads any
 * `Set` through the registered canonical set reader. A `HeldList` (`Keyed`)
 * stays held so list-returning operations preserve its index.
 */
export const readHeld = (value: unknown): unknown => readValue(readable(value))

/** A value no `Option` holds as a read gives it: `undefined` as null, `-0` as `0`, a `Set` as its canonical list. */
export const readValue = (value: unknown): unknown => {
  if (value === undefined) return null
  if (Object.is(value, -0)) return 0
  if (value instanceof Set) return canonicalSetFrom(value)
  return value
}

/**
 * Walk `segments` on `env` through the single held-value boundary: unwraps
 * intermediate `Option`s, indexes `HeldList`s by integer segment, reads own
 * properties, and reads the leaf via `readHeld`.
 */
export const readHeldPath = (env: unknown, segments: ReadonlyArray<string>): unknown => {
  let current: unknown = env
  for (const segment of segments) {
    current = readable(current)
    if (current === null || current === undefined || typeof current !== 'object') {
      return null
    }
    if (isReadableHeldList(current)) {
      if (!ARRAY_INDEX.test(segment)) return null
      const row = current.at(Number(segment))
      if (Option.isNone(row)) return null
      current = row.value
      continue
    }
    if (!Object.hasOwn(current, segment)) return null
    current = (current as Record<string, unknown>)[segment]
  }
  return readHeld(current)
}

const defineOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

const textIdentityInner = (
  value: unknown,
  seen: Set<object>,
  memo: Map<object, unknown>,
): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (Object.is(value, -0)) return 0
  if (value === null || typeof value !== 'object') return value
  if (memo.has(value)) return memo.get(value)
  if (seen.has(value)) return value
  if (Option.isOption(value)) {
    if (Option.isNone(value)) return value
    seen.add(value)
    const next = textIdentityInner(value.value, seen, memo)
    seen.delete(value)
    const result = Object.is(next, value.value) ? value : Option.some(next)
    memo.set(value, result)
    return result
  }
  if (value instanceof Set) {
    return canonicalSetFrom(value, seen, memo)
  }
  const list = isReadableHeldList(value)
    ? value.toArray()
    : Array.isArray(value)
      ? value
      : undefined
  if (list !== undefined) {
    seen.add(value)
    let out: Array<unknown> | undefined = list !== value ? list.slice() : undefined
    for (let i = 0; i < list.length; i++) {
      const item = list[i]
      const next = textIdentityInner(item, seen, memo)
      if (!Object.is(next, item) && out === undefined) out = list.slice()
      if (out !== undefined) out[i] = next
    }
    seen.delete(value)
    const result = out ?? list
    memo.set(value, result)
    return result
  }
  if (isPlainObject(value)) {
    seen.add(value)
    let out: Record<string, unknown> | undefined
    for (const key of Object.keys(value)) {
      const item = value[key]
      const next = textIdentityInner(item, seen, memo)
      if (!Object.is(next, item)) {
        if (out === undefined) {
          out = (Object.getPrototypeOf(value) === null ? Object.create(null) : {}) as Record<
            string,
            unknown
          >
          for (const k of Object.keys(value)) defineOwn(out, k, value[k])
        }
        defineOwn(out, key, next)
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
  if (Object.is(value, -0)) return 0
  if (value === null || typeof value !== 'object') return value
  return textIdentityInner(value, new Set(), new Map())
}

/** An Effect data type's own equality (`BigDecimal`, `DateTime`), the kernel's meaning for such values (`loweredBase.equalMethod`). */
const equalMethod = (value: object): ((other: unknown) => boolean) | undefined => {
  const fn = (value as Readonly<Record<string, unknown>>)['~effect/Equal']
  // cast: Effect's `Equal` symbol holds `(that: unknown) => boolean`
  return typeof fn === 'function' ? (fn as (other: unknown) => boolean) : undefined
}

type OptionHeld =
  | { readonly read: 'none' }
  | { readonly read: 'some'; readonly held: unknown }
  | { readonly read: 'accessor' }

/**
 * An Option in either form a page holds one in, as the mirror reads it
 * (`loweredOption.optionOf`): an Effect `Option`, or a plain record whose own
 * keys are exactly `_tag` (`'None'`), or `_tag` (`'Some'`) and `value`;
 * undefined for any other value. Read by descriptors, so no getter runs.
 */
const optionHeld = (value: object): OptionHeld | undefined => {
  if (Option.isOption(value)) {
    if (Option.isNone(value)) return { read: 'none' }
    const held = Object.getOwnPropertyDescriptor(value, 'value')
    return held !== undefined && !('value' in held)
      ? { read: 'accessor' }
      : { read: 'some', held: value.value }
  }
  if (!isPlainObject(value)) return undefined
  const tag = Object.getOwnPropertyDescriptor(value, '_tag')
  if (tag === undefined || !('value' in tag)) return undefined
  const keys = Reflect.ownKeys(value).length
  if (tag.value === 'None') return keys === 1 ? { read: 'none' } : undefined
  const held =
    tag.value === 'Some' && keys === 2 ? Object.getOwnPropertyDescriptor(value, 'value') : undefined
  if (held === undefined) return undefined
  return 'value' in held ? { read: 'some', held: held.value } : { read: 'accessor' }
}

/** A side of an equality as it is compared: a set as its canonical list, a held list as its rows. */
const compared = (value: unknown): unknown =>
  value instanceof Set
    ? canonicalSetFrom(value)
    : isReadableHeldList(value)
      ? value.toArray()
      : value

/**
 * Two values as every equality compares them: the one kernel every reader
 * calls on read values (`loweredBase.same` is its Effect-free mirror, held to
 * it by `test/equality-kernel.test.ts`). Text as a database holds it, `-0` as `0`,
 * a set as its canonical list and a held list as its rows, an `Option` in
 * either form a page holds it by what it holds (a none only to a none),
 * lists by element, plain records by their own enumerable keys, a `Date` by
 * its time, a pattern by its text and an Effect data type (`BigDecimal`,
 * `DateTime`) by its own `Equal`; any other object only to itself. It is
 * asked only of values `refusedForEquality` passes, which refuses the rest.
 */
export const same = (left: unknown, right: unknown): boolean => {
  const a = compared(left)
  const b = compared(right)
  if (typeof a === 'string' && typeof b === 'string')
    return a === b || wellFormed(a) === wellFormed(b)
  if (Object.is(a, b) || (a === 0 && b === 0)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const optionA = optionHeld(a)
  const optionB = optionHeld(b)
  if (optionA !== undefined || optionB !== undefined) {
    if (optionA?.read === 'some' && optionB?.read === 'some')
      return same(optionA.held, optionB.held)
    return optionA?.read === 'none' && optionB?.read === 'none'
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let at = 0; at < a.length; at++) if (!same(a[at], b[at])) return false
    return true
  }
  if (Array.isArray(b)) return false
  if (a instanceof Date || b instanceof Date)
    return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime())
  if (a instanceof RegExp || b instanceof RegExp)
    return (
      a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags
    )
  const equalA = equalMethod(a)
  const equalB = equalMethod(b)
  if (equalA !== undefined || equalB !== undefined)
    return equalA !== undefined && equalB !== undefined && Reflect.apply(equalA, a, [b]) === true
  if (!isPlainObject(a) || !isPlainObject(b)) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys) if (!Object.hasOwn(b, key) || !same(a[key], b[key])) return false
  return true
}

const valueHoldsNul = (value: unknown, seen: Set<object>): boolean => {
  if (typeof value === 'string') return value.includes('\u0000')
  if (value === null || typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Option.isOption(value)) return Option.isSome(value) && valueHoldsNul(value.value, seen)
  const items = isReadableHeldList(value) ? value.toArray() : value
  if (items instanceof Set || Array.isArray(items)) {
    for (const item of items) if (valueHoldsNul(item, seen)) return true
    return false
  }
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

const refusedForEqualityInner = (
  at: string,
  value: unknown,
  seen: Set<object>,
  finite: boolean,
): Refusal | undefined => {
  if (typeof value === 'string') return value.includes('\u0000') ? unportable(at) : undefined
  if (typeof value === 'number') {
    if (finite && !Number.isFinite(value)) {
      return new Refusal({ reason: 'non-finite', at, detail: `${value} in a set or list` })
    }
    return Number.isNaN(value) ? unordered(at) : undefined
  }
  if (value === null || typeof value !== 'object' || seen.has(value)) return undefined
  seen.add(value)
  const option = optionHeld(value)
  if (option !== undefined) {
    switch (option.read) {
      case 'none':
        return undefined
      case 'some':
        return refusedForEqualityInner(at, option.held, seen, finite)
      case 'accessor':
        return new Refusal({
          reason: 'unsupported',
          at,
          detail: 'an Option whose tag or value is an accessor, which no reader runs',
        })
    }
  }
  const rows = isReadableHeldList(value) ? value.toArray() : value
  if (rows instanceof Set || Array.isArray(rows)) {
    for (const item of rows) {
      const refused = refusedForEqualityInner(at, item, seen, finite)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      const refused = refusedForEqualityInner(at, value[key], seen, finite)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  return value instanceof Date || value instanceof RegExp || equalMethod(value) !== undefined
    ? undefined
    : outsideEquality(at)
}

/**
 * The refusal of a value equality has no meaning for: none of the values
 * `semantics.md` names (null, a boolean, a number, text, a list, a set, a
 * plain record, an `Option`, a `Date`, a pattern), such as a `Map`, a typed
 * array or a class instance. Both kernels refuse it (`loweredScreen.equalityRefusal`).
 */
const outsideEquality = (at: string): Refusal =>
  new Refusal({ reason: 'unsupported', at, detail: OUTSIDE_EQUALITY })

/** What both kernels say of a value equality has no meaning for. */
export const OUTSIDE_EQUALITY =
  'a value of no kind equality compares (a Map, a typed array, a class instance)'

/**
 * The refusal of an operand an equality refuses whatever the others hold:
 * text holding a NUL, or NaN; candidates, arrays and plain objects are looked into.
 */
export const refusedForEquality = (at: string, value: unknown): Refusal | undefined => {
  if (typeof value === 'string') return value.includes('\u0000') ? unportable(at) : undefined
  if (typeof value === 'number') return Number.isNaN(value) ? unordered(at) : undefined
  if (value === null || typeof value !== 'object') return undefined
  return refusedForEqualityInner(at, value, new Set(), false)
}

/** Screen the contents of a set or list for NUL text or non-finite numbers before null decides. */
export const refusedForSet = (at: string, value: unknown): Refusal | undefined =>
  refusedForEqualityInner(at, value, new Set(), true)
