/** How every reader sees text, held values (`Option`, `Set`, `HeldList`) and the values built from them: lone surrogates, NUL characters, canonical set form, and NaN. */
import { Option } from 'effect'
import { HeldListId, readable, Refusal, unordered, unportable, wellFormed } from './nodeOps.js'
import { canonicalizeSet } from './nodeOrder.js'
import { isPlainObject } from './plain.js'
import { hasNul } from './portable.js'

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
  if (typeof value === 'string') return hasNul(value)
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

/** The refusal of a value that holds itself, which no equality can walk to its end. */
const holdsItself = (at: string): Refusal =>
  new Refusal({ reason: 'unsupported', at, detail: 'a value that holds itself' })

/**
 * The refusal `value` is screened to: `seen` the parts already screened, `open`
 * the parts `value` lies inside, so a part reached again inside itself is
 * refused, never walked again.
 */
const refusedForEqualityInner = (
  at: string,
  value: unknown,
  seen: Set<object>,
  finite: boolean,
  open: Set<object> = new Set(),
): Refusal | undefined => {
  if (value !== null && typeof value === 'object') {
    if (open.has(value)) return holdsItself(at)
    if (seen.has(value)) return undefined
    open.add(value)
    try {
      return refusedParts(at, value, seen, finite, open)
    } finally {
      open.delete(value)
    }
  }
  if (typeof value === 'string') return hasNul(value) ? unportable(at) : undefined
  if (typeof value === 'number') {
    if (finite && !Number.isFinite(value)) {
      return new Refusal({ reason: 'non-finite', at, detail: `${value} in a set or list` })
    }
    return Number.isNaN(value) ? unordered(at) : undefined
  }
  return undefined
}

const refusedParts = (
  at: string,
  value: object,
  seen: Set<object>,
  finite: boolean,
  open: Set<object>,
): Refusal | undefined => {
  seen.add(value)
  const option = optionHeld(value)
  if (option !== undefined) {
    switch (option.read) {
      case 'none':
        return undefined
      case 'some':
        return refusedForEqualityInner(at, option.held, seen, finite, open)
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
      const refused = refusedForEqualityInner(at, item, seen, finite, open)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      const refused = refusedForEqualityInner(at, value[key], seen, finite, open)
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
  if (typeof value === 'string') return hasNul(value) ? unportable(at) : undefined
  if (typeof value === 'number') return Number.isNaN(value) ? unordered(at) : undefined
  if (value === null || typeof value !== 'object') return undefined
  return refusedForEqualityInner(at, value, new Set(), false)
}

/** Screen the contents of a set or list for NUL text or non-finite numbers before null decides. */
export const refusedForSet = (at: string, value: unknown): Refusal | undefined =>
  refusedForEqualityInner(at, value, new Set(), true)
