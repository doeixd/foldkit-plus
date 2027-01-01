/**
 * Reading and writing a value by its segments, with nothing of a Schema: the
 * storage half of `Path.get` and `Path.set`, which the step calls directly so
 * a page that only steps keeps no reader of a path's Schema. And what
 * evaluation reads of a value held other than as it reads it: an `Option` as
 * its value or null, a held list as its rows. A step's writes and its
 * `Written` stage run it, so it calls built-ins only as `platform.ts`
 * captured them.
 */
import { Option } from 'effect'
import type { Pin } from './keyedPin.js'
import type { StructuredKey } from './keySelection.js'
import type { KeyedTable } from './keyedTable.js'
import {
  foldedRows,
  isPart,
  readerOf,
  isHeldList,
  isTable,
  listAt,
  listRows,
  type TableReader,
} from './loweredTable.js'
import { HeldListId, isRefusal, readable, Refusal } from './nodeOps.js'
import type { Node, PathNode, Rows } from './nodeTree.js'

// Captured here when MetaKit loads, not from `platform.ts`, which a page that reads paths keeps
// off: a step's writes and `Written` stage call them too, after a trap may have swapped a global.
const hasOwn = Object.hasOwn // at load
const isArray = /* @__PURE__ */ (() => Array.isArray)() // at load
const same = Object.is // at load
const apply = Reflect.apply // at load
const ArrayOf = Array // at load
const arrayFrom = /* @__PURE__ */ (() => Array.from)() // at load

/** Whether `segment` names a list's element: digits, with no leading zero (`ARRAY_INDEX`), read by unit. */
const isIndex = (segment: string): boolean => {
  if (segment.length === 0 || (segment[0] === '0' && segment.length > 1)) return false
  for (let at = 0; at < segment.length; at++)
    if (!(segment[at]! >= '0' && segment[at]! <= '9')) return false
  return true
}

export { HeldListId, readable }
/**
 * `readable` as an operator or a reader of a term asks it: of a value the read before it should
 * have given as its Schema says, and does not yet below the top. What a write, a check or a
 * comparison of stored values asks is `readable`. Each use is counted
 * (`test/opened-in-terms.test.ts`), and the last goes with step 3 F.
 */
export { readable as openedInTerm }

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
  /** A list of the same key, known whole or in part as this one is, holding `rows` in order; refused where two hold one key. */
  readonly rebuild: (rows: ReadonlyArray<unknown>) => HeldList | Refusal
  /** The key a fold's test pins, which only the row holding it can pass: read by the list, so the evaluator keeps no reader of it. */
  readonly pinOf: (rows: Rows) => Option.Option<Pin>
}

/** Translate only the refusal brand vouched for by this reader. */
export const editTable = (reader: TableReader, edit: () => unknown): unknown => {
  try {
    return edit()
  } catch (error) {
    if (!reader.isRefusal(error)) throw error
    if (isRefusal(error)) return error
    const { reason, at, detail } = error
    return new Refusal({ reason, at, detail })
  }
}

export { isHeldList }

/** A possible record row. Class instances qualify, arrays and functions do not. */
export const isRecord = (value: unknown): value is Readonly<Record<PropertyKey, unknown>> =>
  value !== null && typeof value === 'object' && !isArray(value)

/** A list-producing fold keeps the source index and its selector, even at an array path. */
export const foldList = (
  source: unknown,
  elements: ReadonlyArray<unknown>,
  result: unknown,
): unknown => {
  if (!isTable(source) || !isArray(result)) return result
  if (result === elements) return source
  const reader = readerOf(source)!
  return editTable(reader, () => foldedRows(reader, source, result))
}

/**
 * The key `rows`'s test pins on `list` and the pin: its value is read by
 * `valueOf` (evaluated, or judged and known), and none where the test pins no
 * key, pins another field, or the value is no key a row may hold. Both
 * evaluation and the judge of a partly known list find the row through it.
 */
export const pinnedAt = (
  rows: Rows,
  list: HeldList,
  valueOf: (pin: Pin) => Option.Option<unknown>,
): Option.Option<{ readonly pin: Pin; readonly key: unknown }> =>
  Option.flatMap(list.pinOf(rows), pin =>
    pin.field !== list.keyField
      ? Option.none()
      : Option.flatMap(valueOf(pin), value => Option.map(list.keyOf(value), key => ({ pin, key }))),
  )

/** The rows the environment holds of the list `source` reads, where it is a path to a list it holds in part. */
export const partialListAt = (
  source: Node,
  lookup: (path: PathNode) => Option.Option<unknown>,
): Option.Option<HeldList> => {
  if (source._tag !== 'Path' || source.bound !== undefined) return Option.none()
  return Option.filter(lookup(source), isPart)
}

/** The rows of a list value in order: an array as it is, a held list's rows; none for any other value. */
export const rowsOf = (value: unknown): Option.Option<ReadonlyArray<unknown>> =>
  Option.fromUndefinedOr(listRows(value))

/**
 * Dot-joined form of a path (e.g. `"row.balance"`, or `"$"` for root), one
 * text per path: a `.` or `\` inside a segment is written `\.` or `\\`, and a
 * segment that is `$` alone is written `\$`, so the field `"a.b"` is `a\.b`
 * and never the nested `a.b`. Readers that name a field by it (the solver's
 * variables, a witness's keys) rely on that.
 */
export const format = (segments: ReadonlyArray<string>): string => {
  if (segments.length === 0) return '$'
  let out = ''
  for (let each = 0; each < segments.length; each++) {
    const segment = segments[each]!
    if (each > 0) out += '.'
    if (segment === '$') {
      out += '\\$'
      continue
    }
    for (let at = 0; at < segment.length; at++) {
      const unit = segment[at]!
      if (unit === '\\' || unit === '.') out += '\\'
      out += unit
    }
  }
  return out
}

/** A path segment naming a list's element: an index counted from 0, with no leading zero. */
export const ARRAY_INDEX = /^(0|[1-9]\d*)$/

/** The row of `list` a path segment names: an index counted from 0, as an array's element is named; none for any other segment. */
export const rowAtSegment = (
  list: HeldList | KeyedTable,
  segment: string,
): Option.Option<unknown> =>
  isTable(list) && isIndex(segment) && +segment < list.length
    ? Option.some(listAt(list, +segment))
    : Option.none()

/** The value stored at `segments` under `from`, an `Option` included, or none where a segment is missing. */
export const readAt = (segments: ReadonlyArray<string>, from: unknown): Option.Option<unknown> => {
  let current = from
  for (let each = 0; each < segments.length; each++) {
    const segment = segments[each]!
    if (isTable(current)) {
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
const withAt = (list: ReadonlyArray<unknown>, index: number, value: unknown): Array<unknown> =>
  // `Array.from` over a length with no prototype defines each element: no setter a caller puts on `Array.prototype` runs.
  apply(arrayFrom, ArrayOf, [
    { __proto__: null, length: index < list.length ? list.length : index + 1 },
    (_: unknown, at: number) => (at === index ? value : list[at]),
  ])

type Edit = (base: object, key: string, child: unknown) => object
const plain: Edit = (base, key, child) => ({ ...base, [key]: child })

/**
 * `env` with `stored` at `segments` (at least one), copied along the spine; an
 * array stays one, and a held list stays one, its row replaced at the index a
 * segment names. Throws the refusal of a row that would take a key another
 * row of a held list holds.
 */
export const storeAt = (segments: ReadonlyArray<string>, env: unknown, stored: unknown): unknown =>
  storeWith(segments, env, stored, plain)

/** A step also knows how to rebuild the declared instances on its path. */
export const storeWith = (
  segments: ReadonlyArray<string>,
  env: unknown,
  stored: unknown,
  editRecord: Edit,
): unknown => {
  const updateAt = (current: unknown, index: number): unknown => {
    const key = segments[index]!
    if (isHeldList(current)) {
      const row = rowAtSegment(current, key)
      if (Option.isSome(row)) {
        // held list's method: a `Keyed`'s, frozen, or a caller's, whose answer a step's copy refuses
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
    if (isArray(current) && isIndex(key) && +key <= current.length) {
      return withAt(current, +key, nextChild)
    }
    return editRecord(base, key, nextChild)
  }
  return updateAt(env, 0)
}

/** `env` with `value` stored at `segments` (none: `value` is the whole of it), or `env` itself where it holds that value there already. */
export const setAt = <Env>(segments: ReadonlyArray<string>, env: Env, value: unknown): Env =>
  setWith(segments, env, value, plain)

export const setWith = <Env>(
  segments: ReadonlyArray<string>,
  env: Env,
  value: unknown,
  editRecord: Edit,
): Env => {
  const held = readAt(segments, env)
  return Option.isSome(held) && same(held.value, value)
    ? env
    : // cast: a write at a place copies `env`'s own shape with one value replaced; at no place it is the value written
      ((segments.length === 0 ? value : storeWith(segments, env, value, editRecord)) as Env)
}
