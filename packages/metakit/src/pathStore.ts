/**
 * Reading and writing a value by its segments, with nothing of a Schema: the
 * storage half of `Path.get` and `Path.set`, which the step calls directly so
 * a page that only steps keeps no reader of a path's Schema. And what
 * evaluation reads of a value held other than as it reads it: an `Option` as
 * its value or null, a held list as its rows. A step's writes and its
 * `Written` stage run it, so it calls built-ins only as `platform.ts`
 * captured them (row 244).
 */
import { Option } from 'effect'
import type { Pin } from './keyedPin.js'
import type { StructuredKey } from './keySelection.js'
import { HeldListId, isRefusal, readable, type Refusal } from './nodeOps.js'
import type { Rows } from './nodeTree.js'
import { append, hasOwn, isArray, matches, put, same } from './platform.js'

export { HeldListId, readable }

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
  /** False where the list holds only the rows known of a longer one (a partly known environment's), so its size, order and indices are not the list's. */
  readonly whole: boolean
  /** The field each row is found by. */
  readonly keyField: string
  /** The declaration's reading of a structured key, carried with the list. */
  readonly structured?: StructuredKey | undefined
  /** The rows in order, as an array: the same array each time it is asked of one value. */
  readonly toArray: () => ReadonlyArray<unknown>
  /** The row at `index`, counted from 0, where there is one. */
  readonly at: (index: number) => Option.Option<unknown>
  /** `value` as the list compares keys, where it is a key a row may hold and not null: none for null, NaN, text holding a NUL, or a value that is no scalar. */
  readonly keyOf: (value: unknown) => Option.Option<unknown>
  /** The row whose key is `key` (as `keyOf` gives it). */
  readonly get: (key: unknown) => Option.Option<unknown>
  /** The index of the row whose key is `key` (as `keyOf` gives it). */
  readonly indexOf: (key: unknown) => Option.Option<number>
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

/** Whether `value` holds the held-list mark as its own: one inherited from a prototype a caller changed is not. */
export const isHeldList = (value: unknown): value is HeldList =>
  typeof value === 'object' && value !== null && hasOwn(value, HeldListId)

/** The rows of a list value in order: an array as it is, a held list's rows; none for any other value. */
export const rowsOf = (value: unknown): Option.Option<ReadonlyArray<unknown>> =>
  isArray(value)
    ? Option.some(value)
    : isHeldList(value)
      ? Option.some(value.toArray()) // frozen method: a held list's own reading of its rows
      : Option.none()

/** A path segment naming a list's element: an index counted from 0, with no leading zero. */
export const ARRAY_INDEX = /^(0|[1-9]\d*)$/

/** The row of `list` a path segment names: an index counted from 0, as an array's element is named; none for any other segment. */
export const rowAtSegment = (list: HeldList, segment: string): Option.Option<unknown> =>
  // frozen method: a held list's own reading of a row (a `Keyed`'s prototype is frozen)
  matches(ARRAY_INDEX, segment) ? list.at(+segment) : Option.none()

/** The value stored at `segments` under `from`, an `Option` included, or none where a segment is missing. */
export const readAt = (segments: ReadonlyArray<string>, from: unknown): Option.Option<unknown> => {
  let current = from
  for (let each = 0; each < segments.length; each++) {
    const segment = segments[each]!
    if (isHeldList(current)) {
      const row = rowAtSegment(current, segment)
      if (Option.isNone(row)) return row
      current = row.value
      continue
    }
    if (current === null || typeof current !== 'object' || !hasOwn(current, segment)) {
      return Option.none()
    }
    current = (current as Record<string, unknown>)[segment]
  }
  return Option.some(current)
}

/** A copy of the array `list` with `value` at `index` (at most its length). */
const withAt = (list: ReadonlyArray<unknown>, index: number, value: unknown): Array<unknown> => {
  const next: Array<unknown> = []
  for (let at = 0, length = list.length; at < length; at++) append(next, list[at])
  put(next, index, value)
  return next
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
        // frozen method: a held list's own write of a row
        const next = current.setAt(
          +key,
          index === segments.length - 1 ? stored : updateAt(row.value, index + 1),
        )
        if (isRefusal(next)) throw next
        return next
      }
    }
    const base =
      current !== null && typeof current === 'object' ? (current as Record<string, unknown>) : {}
    const existingChild = hasOwn(base, key) ? base[key] : undefined
    const nextChild = index === segments.length - 1 ? stored : updateAt(existingChild, index + 1)
    // An array stays one: a spread would turn it into an object keyed by index.
    if (isArray(current) && matches(ARRAY_INDEX, key) && +key <= current.length) {
      return withAt(current, +key, nextChild)
    }
    return { ...base, [key]: nextChild }
  }
  return updateAt(env, 0)
}

/** `env` with `value` stored at `segments` (none: `value` is the whole of it), or `env` itself where it holds that value there already. */
export const setAt = <Env>(segments: ReadonlyArray<string>, env: Env, value: unknown): Env => {
  const held = readAt(segments, env)
  return Option.isSome(held) && same(held.value, value)
    ? env
    : // cast: a write at a place copies `env`'s own shape with one value replaced; at no place it is the value written
      ((segments.length === 0 ? value : storeAt(segments, env, value)) as Env)
}
