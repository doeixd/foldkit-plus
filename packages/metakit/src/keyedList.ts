/**
 * A list whose rows are found by a key, held the way a database holds a
 * table with a primary key: the persistent table of `keyedTable.ts`, an index
 * from each row's key to its order key and the rows in a tree ordered by it.
 * Finding, replacing, adding or dropping one row costs O(log n) and copies no
 * other row, where an array copies them all.
 *
 * `Keyed` is that table as the interpreter reads it: a held list
 * (`HeldList`), with Effect's `Equal` and `Hash`. Every reader still reads it
 * as the list of its rows in order: its JSON and its `Hash` are the array's,
 * and two lists of the same rows in the same order are `Equal`, whatever
 * history built them. A page holds the table itself (`@doeixd/metakit/lowered`),
 * which a `Keyed` is, and `fromTable` makes a page's table a `Keyed` without
 * copying it.
 */
import { Equal, Hash, Inspectable, Option, Pipeable, Predicate } from 'effect'
import type { Schema } from 'effect'
import {
  entryAt,
  insertedAt,
  KeyedTable,
  ordOf,
  partsOf,
  rankOf,
  removedAt,
  replacedAt,
  rowAt,
  type Parts,
} from './keyedTable.js'
import { pinOf, type Pin } from './keyedPin.js'
import { illTyped, Refusal } from './nodeOps.js'
import type { Rows } from './nodeTree.js'
import { refusedForEquality, wellFormed } from './nodeText.js'
import { KEYED_ANNOTATION_KEY } from './pathSchema.js'
import { HeldListId, readable, type HeldList } from './pathStore.js'

/** Phantom symbol carrying the declared key field name on a keyed list's type. */
export declare const KeyedBy: unique symbol

/**
 * What a reader of an expression sees of a list declared with `Arr.keyed`:
 * its rows in order, with the declared key field `K` in the type. A path to
 * the list is typed so; the state holds a `Keyed<E, K>`.
 *
 * The brand property is optional so a plain array remains assignable where an
 * expression of the list is expected.
 */
export type KeyedArray<E, K extends string = string> = ReadonlyArray<E> & {
  readonly [KeyedBy]?: K
}

/**
 * A row's key as the index holds it, as `eq.is` compares it: text
 * well-formed, -0 as 0, an `Option` as its value or null. Refused where
 * `eq.is` refuses (NaN, text holding a NUL) and for a value that is no scalar.
 */
const keyFrom = (raw: unknown): unknown => {
  const value = readable(raw)
  if (value === undefined || value === null) return null
  const refused = refusedForEquality('keyed', value)
  if (refused !== undefined) return refused
  if (typeof value === 'string') return wellFormed(value)
  if (typeof value === 'number') return value + 0
  if (typeof value === 'boolean') return value
  return illTyped('keyed', 'a scalar key', value)
}

const rowKey = (row: unknown, field: string): unknown =>
  keyFrom(
    typeof row === 'object' && row !== null && Object.hasOwn(row, field)
      ? (row as Readonly<Record<string, unknown>>)[field]
      : undefined,
  )

const duplicate = (field: string, key: unknown): Refusal =>
  new Refusal({
    reason: 'duplicate-key',
    at: 'keyed',
    detail: `two rows would hold the key ${typeof key === 'string' ? JSON.stringify(key) : String(key)} on field "${field}"`,
  })

const notARow = (row: unknown): Refusal => illTyped('keyed', 'a record', row)

/** A list whose rows are found by the field `K`: see the module's documentation. */
export class Keyed<out Row, out K extends string = string>
  extends KeyedTable<Row, K>
  implements HeldList, Equal.Equal, Pipeable.Pipeable, Inspectable.Inspectable
{
  readonly [HeldListId] = true as const

  #with(parts: Parts): Keyed<Row, K> {
    return new Keyed(this.keyField, parts[0], parts[1])
  }

  at(index: number): Option.Option<Row> {
    // cast: the tree holds this list's rows, which are `Row`s
    return Number.isInteger(index) && index >= 0 && index < this.size
      ? Option.some(entryAt(this, index)[2] as Row)
      : Option.none()
  }

  keyOf(value: unknown): Option.Option<unknown> {
    const key = keyFrom(value)
    return key === null || key instanceof Refusal ? Option.none() : Option.some(key)
  }

  get(key: unknown): Option.Option<Row> {
    // cast: the tree holds this list's rows, which are `Row`s
    return Option.map(Option.fromUndefinedOr(ordOf(this, key)), ord => rowAt(this, ord) as Row)
  }

  /** The index of the row whose key is `key`. */
  indexOf(key: unknown): Option.Option<number> {
    return Option.map(Option.fromUndefinedOr(ordOf(this, key)), ord => rankOf(this, ord))
  }

  replace(key: unknown, row: unknown): Keyed<Row, K> | Refusal {
    const ord = ordOf(this, key)
    return ord === undefined ? this : this.#rewrite(ord, key, row)
  }

  remove(key: unknown): Keyed<Row, K> {
    const ord = ordOf(this, key)
    return ord === undefined ? this : this.#with(removedAt(this, ord, key))
  }

  append(row: unknown): Keyed<Row, K> | Refusal {
    return this.#insertAt(this.size, row)
  }

  setAt(index: number, row: unknown): Keyed<Row, K> | Refusal {
    const [ord, key] = entryAt(this, index)
    return this.#rewrite(ord, key, row)
  }

  move(key: unknown, index: number): Keyed<Row, K> {
    const ord = ordOf(this, key)
    if (ord === undefined) return this
    const to = Math.max(0, Math.min(this.size - 1, index))
    if (rankOf(this, ord) === to) return this
    const rest = this.remove(key)
    return rest.#with(insertedAt(rest, to, key, rowAt(this, ord)))
  }

  pinOf(rows: Rows): Option.Option<Pin> {
    return pinOf(rows)
  }

  rebuild(rows: ReadonlyArray<unknown>): Keyed<Row, K> | Refusal {
    // cast: a fold over this list's rows gives rows of its type
    return keyedFromRows(this.keyField, rows as ReadonlyArray<Row>)
  }

  /** The row at `ord`, whose key is `key`, replaced by `row`. */
  #rewrite(ord: number, key: unknown, row: unknown): Keyed<Row, K> | Refusal {
    if (Object.is(rowAt(this, ord), row)) return this
    if (typeof row !== 'object' || row === null) return notARow(row)
    const next = rowKey(row, this.keyField)
    if (next instanceof Refusal) return next
    if (next !== key && ordOf(this, next) !== undefined) return duplicate(this.keyField, next)
    return this.#with(replacedAt(this, ord, key, next, row))
  }

  /** The list with `row` at `index` (0 to its size), refused where a row holds its key. */
  #insertAt(index: number, row: unknown): Keyed<Row, K> | Refusal {
    if (typeof row !== 'object' || row === null) return notARow(row)
    const key = rowKey(row, this.keyField)
    if (key instanceof Refusal) return key
    if (ordOf(this, key) !== undefined) return duplicate(this.keyField, key)
    return this.#with(insertedAt(this, index, key, row))
  }

  [Equal.symbol](that: unknown): boolean {
    if (!(that instanceof Keyed) || that.size !== this.size || that.keyField !== this.keyField)
      return false
    const mine = this.toArray()
    const theirs = that.toArray()
    for (let i = 0; i < mine.length; i++) if (!Equal.equals(mine[i], theirs[i])) return false
    return true
  }

  [Hash.symbol](): number {
    return Hash.array(this.toArray())
  }

  pipe() {
    return Pipeable.pipeArguments(this, arguments)
  }

  override toString(): string {
    return Inspectable.toStringUnknown(this.toJSON())
  }

  [Inspectable.NodeInspectSymbol](): unknown {
    return this.toJSON()
  }
}

/** A list of no rows found by `keyField`. */
export const keyedEmpty = <Row, K extends string>(keyField: K): Keyed<Row, K> =>
  new Keyed(keyField, ...partsOf([], []))

/** The list of `rows` in order found by `keyField`, or the refusal of a key two rows hold or one no row may hold. */
export const keyedFromRows = <Row, K extends string>(
  keyField: K,
  rows: ReadonlyArray<Row>,
): Keyed<Row, K> | Refusal => {
  const keys: Array<unknown> = []
  const seen = new Set<unknown>()
  for (const row of rows) {
    const key = typeof row !== 'object' || row === null ? notARow(row) : rowKey(row, keyField)
    if (key instanceof Refusal) return key
    if (seen.has(key)) return duplicate(keyField, key)
    seen.add(key)
    keys.push(key)
  }
  return new Keyed(keyField, ...partsOf(keys, rows))
}

/**
 * The `Keyed` list of a page's table (`@doeixd/metakit/lowered`), sharing
 * its index and rows: O(1), and the table itself where it is one already.
 */
export const fromTable = <Row, K extends string>(table: KeyedTable<Row, K>): Keyed<Row, K> =>
  table instanceof Keyed ? table : new Keyed(table.keyField, table.index, table.tree)

/** The key field the Schema `Arr.keyed` declared names. */
const keyFieldOf = <K extends string>(schema: Schema.Schema<Keyed<unknown, K>>): K => {
  const meta: unknown = schema.ast.annotations?.[KEYED_ANNOTATION_KEY]
  if (!Predicate.isObject(meta) || typeof meta['field'] !== 'string') {
    throw new Error('[metakit] Keyed: the Schema is not one Arr.keyed declared')
  }
  // cast: `Arr.keyed` records the key its type names
  return meta['field'] as K
}

/** A keyed list of no rows, of the Schema `Arr.keyed` declared: `Keyed.empty(Lines)`. */
export const empty = <Row, K extends string>(schema: Schema.Schema<Keyed<Row, K>>): Keyed<Row, K> =>
  keyedEmpty(keyFieldOf(schema))

/**
 * The keyed list of `rows` in order, of the Schema `Arr.keyed` declared:
 * `Keyed.make(Lines, rows)`. Throws the `Refusal` of a key two rows hold, or
 * of one no row may hold (NaN, text holding a NUL).
 */
export const make = <Row, K extends string>(
  schema: Schema.Schema<Keyed<Row, K>>,
  rows: ReadonlyArray<NoInfer<Row>>,
): Keyed<Row, K> => {
  const made = keyedFromRows<Row, K>(keyFieldOf(schema), rows)
  if (made instanceof Refusal) throw made
  return made
}

/** Whether `value` is a `Keyed` list. */
export const isKeyed = (value: unknown): value is Keyed<unknown> => value instanceof Keyed

const lookupOrd = (list: KeyedTable, key: unknown): number | undefined => {
  const held = keyFrom(key)
  return held instanceof Refusal ? undefined : ordOf(list, held)
}

/** The row of `list` whose key is `key`, or `Option.none()` where no row holds it. */
export const get = <Row, K extends keyof Row & string>(
  list: Keyed<Row, K>,
  key: NoInfer<Row[K]>,
): Option.Option<Row> => {
  const ord = lookupOrd(list, key)
  // cast: the tree holds this list's rows, which are `Row`s
  return ord === undefined ? Option.none() : Option.some(rowAt(list, ord) as Row)
}

/** Whether a row of `list` holds `key`. */
export const has = <Row, K extends keyof Row & string>(
  list: Keyed<Row, K>,
  key: NoInfer<Row[K]>,
): boolean => lookupOrd(list, key) !== undefined

/** The index of the row of `list` whose key is `key`, or `Option.none()` where no row holds it. */
export const indexOf = <Row, K extends keyof Row & string>(
  list: Keyed<Row, K>,
  key: NoInfer<Row[K]>,
): Option.Option<number> => {
  const ord = lookupOrd(list, key)
  return ord === undefined ? Option.none() : Option.some(rankOf(list, ord))
}

/** The keys of `list` in row order. */
export const keys = <Row, K extends keyof Row & string>(
  list: Keyed<Row, K>,
): ReadonlyArray<Row[K]> => list.toArray().map(row => row[list.keyField])

/** The rows of `list` in order. */
export const toArray = <Row>(list: Keyed<Row>): ReadonlyArray<Row> => list.toArray()
