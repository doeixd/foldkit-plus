/**
 * Reading and writing a value by its segments, with nothing of a Schema: the
 * storage half of `Path.get` and `Path.set`, which the step calls directly so
 * a page that only steps keeps no reader of a path's Schema. And what
 * evaluation reads of a value held other than as it reads it: an `Option` as
 * its value or null, a held list as its rows.
 */
import { Option } from 'effect'
import type { Pin } from './keyedPin.js'
import { isRefusal, type Refusal } from './nodeOps.js'
import type { Rows } from './nodeTree.js'

interface HashSetValue extends Iterable<unknown> {
  readonly '~effect/Equal': (other: unknown) => boolean
}

const isHashSet = (value: unknown): value is HashSetValue =>
  typeof value === 'object' && value !== null && '~effect/HashSet' in value

/** Whether `value` is a JavaScript `Set` (`ReadonlySet`) or an Effect `HashSet`. */
export const isHeldSet = (value: unknown): value is ReadonlySet<unknown> | Iterable<unknown> =>
  value instanceof Set || isHashSet(value)

let hashSetFrom: ((items: ReadonlyArray<unknown>) => unknown) | undefined // state: Effect's HashSet.fromIterable, recorded once a Schema.HashSet is read so pages without one never import effect/HashSet

/** Register `HashSet.fromIterable` when a `Schema.HashSet` is read, avoiding an eager `effect/HashSet` import. */
export const registerHashSetFrom = (fn: (items: ReadonlyArray<unknown>) => unknown): void => {
  hashSetFrom = fn
}

const compareCanonical = (a: unknown, b: unknown): number => {
  if (a === b) return 0
  if (a === null) return -1
  if (b === null) return 1
  const ta = typeof a
  const tb = typeof b
  if (ta !== tb) return ta < tb ? -1 : 1
  if (ta === 'number') {
    if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1
    if (Number.isNaN(b)) return -1
    return (a as number) < (b as number) ? -1 : 1
  }
  if (ta === 'string') {
    const left = a as string
    const right = b as string
    for (let i = 0, j = 0; ;) {
      const x = left.codePointAt(i)
      const y = right.codePointAt(j)
      if (x !== y) return x === undefined ? -1 : y === undefined ? 1 : x - y
      i += x! > 0xffff ? 2 : 1
      j += y! > 0xffff ? 2 : 1
    }
  }
  return ta === 'boolean' ? (a ? 1 : -1) : 0
}

/**
 * Read a `Set` (`ReadonlySet`) or Effect `HashSet` as an array in canonical
 * ascending order (numbers ascending with `-0` normalized to `0`, strings by
 * Unicode code point, booleans `false < true`, `null` first). Canonical order
 * matches across every reader and keeps set equality independent of insertion
 * or hash order.
 */
export const setToArray = (value: Iterable<unknown>): ReadonlyArray<unknown> => {
  const items = Array.from(value, item => (Object.is(item, -0) ? 0 : item))
  return items.length > 1 ? items.sort(compareCanonical) : items
}

/**
 * What evaluation reads of a held value: an `Option`'s value (or null for none),
 * and a `Set` or `HashSet` as a canonical ascending array of its elements.
 */
export const readable = (value: unknown): unknown => {
  const unwrapped = Option.isOption(value) ? Option.getOrNull(value) : value
  return isHeldSet(unwrapped) ? setToArray(unwrapped) : unwrapped
}

export const HeldListId: unique symbol = Symbol.for('@doeixd/metakit/HeldList') // global: a list held by one copy of the package is read by another only through this shared key

/**
 * A list held as something other than an array, which evaluation reads in
 * place. The value carries what a reader asks of it, so the evaluator imports
 * nothing of the value's own module and the value never imports a reader: a page that
 * holds no such list keeps none of it. `Keyed` (`@doeixd/metakit/keyed`) is
 * the one there is: a list whose rows are found by a declared key. Every
 * write returns the list it was given where it changes nothing.
 */
export interface HeldList {
  readonly [HeldListId]: true
  /** The number of rows. */
  readonly size: number
  /** The field each row is found by. */
  readonly keyField: string
  /** The rows in order, as an array: the same array each time it is asked of one value. */
  readonly toArray: () => ReadonlyArray<unknown>
  /** The row at `index`, counted from 0, where there is one. */
  readonly at: (index: number) => Option.Option<unknown>
  /** `value` as the list compares keys, where it is a key a row may hold and not null: none for null, NaN, text holding a NUL, or a value that is no scalar. */
  readonly keyOf: (value: unknown) => Option.Option<unknown>
  /** The row whose key is `key` (as `keyOf` gives it). */
  readonly get: (key: unknown) => Option.Option<unknown>
  /** The list with the row whose key is `key` replaced by `row`; refused where `row` takes a key another row holds. */
  readonly replace: (key: unknown, row: unknown) => HeldList | Refusal
  /** The list without the row whose key is `key`. */
  readonly remove: (key: unknown) => HeldList
  /** The list with `row` at the end; refused where a row holds its key. */
  readonly append: (row: unknown) => HeldList | Refusal
  /** The list with the row at `index` (one it holds) replaced by `row`; refused where `row` takes a key another row holds. */
  readonly setAt: (index: number, row: unknown) => HeldList | Refusal
  /** The list with the row whose key is `key` moved to `index` of the list without it (clamped to its ends). */
  readonly move: (key: unknown, index: number) => HeldList
  /** A list of the same key holding `rows` in order; refused where two hold one key. */
  readonly rebuild: (rows: ReadonlyArray<unknown>) => HeldList | Refusal
  /** The key a fold's test pins, which only the row holding it can pass: read by the list, so the evaluator keeps no reader of it. */
  readonly pinOf: (rows: Rows) => Option.Option<Pin>
}

export const isHeldList = (value: unknown): value is HeldList =>
  typeof value === 'object' && value !== null && HeldListId in value

/** The rows of a list value in order: an array as it is, a held list's rows, or a set's canonical array; none for any other value. */
export const rowsOf = (value: unknown): Option.Option<ReadonlyArray<unknown>> =>
  Array.isArray(value)
    ? Option.some(value)
    : isHeldList(value)
      ? Option.some(value.toArray())
      : isHeldSet(value)
        ? Option.some(setToArray(value))
        : Option.none()

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

/** The row of `list` a path segment names: an index counted from 0, as an array's element is named; none for any other segment. */
export const rowAtSegment = (list: HeldList, segment: string): Option.Option<unknown> =>
  ARRAY_INDEX.test(segment) ? list.at(Number(segment)) : Option.none()

/**
 * The value at `segments` under `from`, or none where a segment is missing.
 * `logical` reads through an `Option` to its value, or null for a none, as a
 * path built from a Schema does; otherwise storage is read, an `Option` included.
 */
export const readAt = (
  segments: ReadonlyArray<string>,
  from: unknown,
  logical: boolean,
): Option.Option<unknown> => {
  let current = from
  for (const segment of segments) {
    if (logical && Option.isOption(current)) {
      if (Option.isNone(current)) return Option.some(null)
      current = current.value
    }
    if (isHeldList(current)) {
      const row = rowAtSegment(current, segment)
      if (Option.isNone(row)) return row
      current = row.value
      continue
    }
    if (logical && isHeldSet(current)) {
      const items = setToArray(current)
      if (!ARRAY_INDEX.test(segment)) return Option.none()
      const index = Number(segment)
      if (index >= items.length) return Option.none()
      current = items[index]
      continue
    }
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment)) {
      return Option.none()
    }
    current = (current as Record<string, unknown>)[segment]
  }
  return Option.some(logical ? readable(current) : current)
}

/**
 * `env` with `stored` at `segments` (at least one), copied along the spine; an
 * array stays one, and a held list stays one, its row replaced at the index a
 * segment names. Throws the refusal of a row that would take a key another
 * row of a held list holds.
 */
export const storeAt = (
  segments: ReadonlyArray<string>,
  env: unknown,
  stored: unknown,
): unknown => {
  const updateAt = (current: unknown, index: number): unknown => {
    const key = segments[index]!
    if (isHeldList(current)) {
      const row = rowAtSegment(current, key)
      if (Option.isSome(row)) {
        const next = current.setAt(
          Number(key),
          index === segments.length - 1 ? stored : updateAt(row.value, index + 1),
        )
        if (isRefusal(next)) throw next
        return next
      }
    }
    const base =
      current !== null && typeof current === 'object' ? (current as Record<string, unknown>) : {}
    const existingChild = Object.hasOwn(base, key) ? base[key] : undefined
    const nextChild = index === segments.length - 1 ? stored : updateAt(existingChild, index + 1)
    // An array stays one: a spread would turn it into an object keyed by index.
    if (Array.isArray(current) && ARRAY_INDEX.test(key) && Number(key) <= current.length) {
      const next: Array<unknown> = [...current]
      next[Number(key)] = nextChild
      return next
    }
    return { ...base, [key]: nextChild }
  }
  return updateAt(env, 0)
}

const someOf = (value: unknown): Option.Option<unknown> =>
  Option.isOption(value) ? value : Option.none()

/** Whether two stored values are identical, or two sets (including inside `Option.some`) with the same members. */
export const sameHeldValue = (held: unknown, next: unknown): boolean => {
  if (Object.is(held, next)) return true
  if (held instanceof Set && next instanceof Set) {
    if (held.size !== next.size) return false
    for (const item of held) if (!next.has(item)) return false
    return true
  }
  if (isHashSet(held) && isHashSet(next)) return held['~effect/Equal'](next)
  const h = someOf(held)
  const n = someOf(next)
  return Option.isSome(h) && Option.isSome(n) && sameHeldValue(h.value, n.value)
}

/** Rebuild a `Set` or `HashSet` (including inside `Option.some`) when an array is written onto one. */
const rebuildSet = (held: unknown, value: unknown): unknown => {
  if (Array.isArray(value)) {
    if (held instanceof Set) return new Set(value)
    if (isHashSet(held) && hashSetFrom !== undefined) return hashSetFrom(value)
  }
  const h = someOf(held)
  const v = someOf(value)
  if (Option.isSome(h) && Option.isSome(v)) {
    const inner = rebuildSet(h.value, v.value)
    return inner === v.value ? value : Option.some(inner)
  }
  return value
}

/** `env` with `value` stored at `segments` (none: `value` is the whole of it), or `env` itself where it holds that value there already. */
export const setAt = <Env>(segments: ReadonlyArray<string>, env: Env, value: unknown): Env => {
  const existing = readAt(segments, env, false)
  const next = Option.isSome(existing) ? rebuildSet(existing.value, value) : value
  return Option.exists(existing, held => sameHeldValue(held, next))
    ? env
    : // cast: a write at a place copies `env`'s own shape with one value replaced; at no place it is the value written
      ((segments.length === 0 ? next : storeAt(segments, env, next)) as Env)
}
