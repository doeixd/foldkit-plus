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
 * copying it. A step's writes and its copy run this module, so it calls
 * built-ins only as `platform.ts` captured them, and knows a list or a
 * refusal by its brand, never `instanceof`.
 */
import { Equal, Hash, Inspectable, Option, Pipeable, Predicate } from 'effect'
import type { Schema } from 'effect'
import type { SelectedKey, StructuredKey } from './keySelection.js'
import { distinctKeys, duplicateKey } from './keyRow.js'
import {
  appended,
  entryAt,
  insertedAt,
  KeyedTable,
  ordOf,
  partsOf,
  rankOf,
  removedAt,
  replacedAt,
  rowAt,
  rowsNotIn,
  type Parts,
  tableReader,
  vouchIfMade,
} from './keyedTable.js'
import {
  isTable,
  LIST_NOT_MADE_HERE,
  type KeyedByField,
  readerOf,
  setTableBuilder,
  type TableReader,
} from './loweredTable.js'
import { keyedCopyBy } from './keyedCopy.js'
import { kindCopiers } from './stateCopyNodes.js'
import { pinOf, type Pin } from './keyedPin.js'
import {
  illTyped,
  isRefusal,
  readable,
  Refusal,
  unordered,
  unportable,
  wellFormed,
} from './nodeOps.js'
import type { Rows } from './nodeTree.js'
import { KEYED_ANNOTATION_KEY } from './pathSchema.js'
import { HeldListId, type HeldList } from './pathStore.js'
import {
  add,
  append,
  every,
  freeze,
  hasOwn,
  isInteger,
  isScratch,
  map,
  marks,
  max,
  min,
  same,
  scratch,
  trunc,
} from './platform.js'
import { hasNul, type KeyRefusals, scalarKey } from './portable.js'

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
export type KeyedArray<E, K extends string = string, Q = unknown> = ReadonlyArray<E> & {
  readonly [KeyedBy]?: unknown extends Q ? K : Q
}

/**
 * A row's key as the index holds it, as `eq.is` compares it: text
 * well-formed, -0 as 0, an `Option` as its value or null. Refused where
 * `eq.is` refuses (NaN, text holding a NUL) and for a value that is no scalar.
 */
const keyFrom = (raw: unknown, structured?: StructuredKey): unknown =>
  structured !== undefined ? structured.encode(raw) : scalarKey(readable(raw), keyRefusals)

/** How evaluation refuses a scalar key no row may hold (`portable.scalarKey`). */
const keyRefusals: KeyRefusals<Refusal> = /* @__PURE__ */ freeze({
  text: (text: string) => (hasNul(text) ? unportable('keyed') : wellFormed(text)),
  nan: () => unordered('keyed'),
  notScalar: (value: unknown) => illTyped('keyed', 'a scalar key', value),
})

export const rowKey = (row: unknown, field: string, structured?: StructuredKey): unknown =>
  structured !== undefined
    ? structured.rowKey(row)
    : keyFrom(
        typeof row === 'object' && row !== null && hasOwn(row, field)
          ? (row as Readonly<Record<string, unknown>>)[field]
          : undefined,
      )

const duplicate = (field: string, key: unknown): Refusal => new Refusal(duplicateKey(field, key))

const notARow = (row: unknown): Refusal => illTyped('keyed', 'a record', row)

/**
 * The lists whose index holds each row by the key a parse of the row reads:
 * those made from rows here, and those a write made from one with a row
 * whose key fields read alike as own and as present (`keyReadAgrees`). A
 * page's table read by `fromTable` is not, since a page may have keyed it
 * otherwise. Each list is frozen when made, and so is every node of its index
 * and tree (`keyedTable.ts`), so nothing changes what it holds.
 */
const keyedByRows = /* @__PURE__ */ marks() // state: a fact of a list fixed when it is made; it dies with the list

/**
 * Whether `row`'s key fields read alike as this module reads them (an own
 * property) and as Effect's parse of the row does (`in`), so the key a list
 * holds a row by is the key the row decodes to.
 */
const keyReadAgrees = (row: unknown, field: string, structured?: StructuredKey): boolean => {
  if (typeof row !== 'object' || row === null) return false
  try {
    const names = structured?.fields ?? [field]
    // reads the chain: Effect's parse asks `in`, so this asks it too
    return every(names, name => name in row === hasOwn(row, name))
  } catch {
    // A row whose reads throw is held as before, and not vouched for.
    return false
  }
}

/** How a check reads a `Keyed`: as a table, a row replaced or the rows rebuilt giving a `Keyed` again. */
const keyedReplace = (table: KeyedTable, key: unknown, row: unknown): KeyedTable | undefined => {
  // cast: only a `Keyed` is vouched for with this reader
  const replaced = (table as Keyed<unknown>).replace(key, row) // frozen method
  return isRefusal(replaced) ? undefined : replaced
}

const keyedRebuild = (table: KeyedTable, rows: ReadonlyArray<unknown>): KeyedTable => {
  // cast: only a `Keyed` is vouched for with this reader
  const list = table as Keyed<unknown>
  const built = list.rebuild(rows)
  if (isRefusal(built)) throw built
  return built
}

const keyedReader: TableReader = /* @__PURE__ */ freeze({
  kind: 'held',
  rows: tableReader.rows,
  held: tableReader.held,
  since: tableReader.since,
  replace: keyedReplace,
  rebuild: keyedRebuild,
})

/** A list of `rows` by the plain field `keyField`, as the lowered check builds one in place of a table of another copy of the package; undefined where two rows hold one key. */
const keyedOfRows = (
  keyField: string,
  rows: ReadonlyArray<unknown>,
): Keyed<unknown> | undefined => {
  const built = keyedFromRows({ keyField, whole: true }, rows)
  return isRefusal(built) ? undefined : built
}

let keyedBrand!: (value: unknown) => value is Keyed<unknown> // state: the brand check, set once by the class's static block

type ListSource<K extends string> = Pick<HeldList, 'whole' | 'structured'> & {
  readonly keyField: K
}

/** A list whose rows are found by the field `K`: see the module's documentation. */
export class Keyed<out Row, out K extends string = string, out Q = unknown>
  extends KeyedTable<Row, K>
  implements HeldList, Equal.Equal, Pipeable.Pipeable, Inspectable.Inspectable
{
  readonly [HeldListId] = true as const
  declare readonly [KeyedBy]?: Q
  // Its brand, which no `Symbol.hasInstance`, prototype or proxy answers for.
  readonly #keyed = true

  readonly whole: boolean

  constructor(source: ListSource<K>, parts: Parts) {
    super(source.keyField, parts[0], parts[1], source.structured)
    this.whole = source.whole
    freeze(this)
    setTableBuilder(keyedOfRows)
    if (new.target === Keyed) vouchIfMade(this, keyedReader)
  }

  static {
    keyedBrand = (value: unknown): value is Keyed<unknown> =>
      typeof value === 'object' && value !== null && #keyed in value
  }

  /** The list of `parts`, vouched for where this one is and the row it adds, if any, reads its key alike both ways. */
  #with(parts: Parts, added?: unknown): Keyed<Row, K, Q> {
    const made = new Keyed<Row, K, Q>(this, parts)
    if (
      keyedByRows.has(this) &&
      (added === undefined || keyReadAgrees(added, this.keyField, this.structured))
    ) {
      keyedByRows.add(made)
    }
    return made
  }

  at(index: number): Option.Option<Row> {
    // cast: the tree holds this list's rows, which are `Row`s
    return isInteger(index) && index >= 0 && index < this.size
      ? Option.some(entryAt(this, index)[2] as Row)
      : Option.none()
  }

  keyOf(value: unknown): Option.Option<unknown> {
    const key = keyFrom(value, this.structured)
    return key == null || isRefusal(key) ? Option.none() : Option.some(key)
  }

  get(key: unknown): Option.Option<Row> {
    const ord = ordOf(this, key)
    // cast: the tree holds this list's rows, which are `Row`s
    return ord === undefined ? Option.none() : Option.some(rowAt(this, ord) as Row)
  }

  /** The index of the row whose key is `key`. */
  indexOf(key: unknown): Option.Option<number> {
    const ord = ordOf(this, key)
    return ord === undefined ? Option.none() : Option.some(rankOf(this, ord))
  }

  replace(key: unknown, row: unknown): Keyed<Row, K, Q> | Refusal {
    const ord = ordOf(this, key)
    return ord === undefined ? this : this.#rewrite(ord, key, row)
  }

  remove(key: unknown): Keyed<Row, K, Q> {
    const ord = ordOf(this, key)
    return ord === undefined ? this : this.#with(removedAt(this, ord, key))
  }

  append(row: unknown): Keyed<Row, K, Q> | Refusal {
    if (typeof row !== 'object' || row === null) return notARow(row)
    const key = rowKey(row, this.keyField, this.structured)
    if (isRefusal(key)) return key
    if (ordOf(this, key) !== undefined) return duplicate(this.keyField, key)
    return this.#with(appended(this, key, row), row)
  }

  setAt(index: number, row: unknown): Keyed<Row, K, Q> | Refusal {
    // An index the list holds no row at changes nothing, as `replace` of a key it does not hold.
    if (!isInteger(index) || index < 0 || index >= this.size) return this
    const entry = entryAt(this, index)
    return this.#rewrite(entry[0], entry[1], row)
  }

  move(key: unknown, index: number): Keyed<Row, K, Q> {
    const ord = ordOf(this, key)
    if (ord === undefined) return this
    // Written so NaN changes nothing: it is the one number not equal to itself.
    if (index !== index) return this
    const to = max(0, min(this.size - 1, trunc(index)))
    if (rankOf(this, ord) === to) return this
    const rest = this.remove(key)
    return rest.#with(insertedAt(rest, to, key, rowAt(this, ord)))
  }

  pinOf(rows: Rows): Option.Option<Pin> {
    return pinOf(rows, this.structured)
  }

  rebuild(rows: ReadonlyArray<unknown>): Keyed<Row, K, Q> | Refusal {
    // cast: a fold over this list's rows gives rows of its type
    return keyedFromRows(this, rows as ReadonlyArray<Row>)
  }

  /** The row at `ord`, whose key is `key`, replaced by `row`. */
  #rewrite(ord: number, key: unknown, row: unknown): Keyed<Row, K, Q> | Refusal {
    const before = rowAt(this, ord)
    if (same(before, row)) return this
    if (typeof row !== 'object' || row === null) return notARow(row)
    const next = this.structured?.unchanged(before, row)
      ? key
      : rowKey(row, this.keyField, this.structured)
    if (isRefusal(next)) return next
    if (next !== key && ordOf(this, next) !== undefined) return duplicate(this.keyField, next)
    return this.#with(replacedAt(this, ord, key, next, row), row)
  }

  [Equal.symbol](that: unknown): boolean {
    return (
      isKeyed(that) &&
      that.keyField === this.keyField &&
      that.whole === this.whole &&
      !that.structured === !this.structured &&
      Equal.equals(this.toArray(), that.toArray()) // frozen method
    )
  }

  [Hash.symbol](): number {
    return Hash.array(this.toArray()) // frozen method
  }

  pipe() {
    return Pipeable.pipeArguments(this, arguments)
  }

  override toString(): string {
    return Inspectable.toStringUnknown(this.toJSON()) // frozen method
  }

  [Inspectable.NodeInspectSymbol](): unknown {
    return this.toJSON() // frozen method
  }
}

/** Whether `value` is a `Keyed` list this module made from parts it made: by its private brand and the record of made tables, never `instanceof`. */
export const isKeyed = (value: unknown): value is Keyed<unknown> =>
  keyedBrand(value) && isTable(value)

/**
 * The rows `list` holds that `earlier` did not (the same object under the
 * same key), read off the tree they share, where this module vouches for
 * both (`keyedByRows`: a proxy of one, or a page's table, is neither) and
 * each new row is held by the key `rowKey` reads of it; none otherwise.
 * What the `Written` stage checks of a keyed list it checked before the step.
 */
export const rowsSince = (
  list: unknown,
  earlier: unknown,
): Option.Option<ReadonlyArray<unknown>> => {
  if (!isKeyed(list) || !isKeyed(earlier)) return Option.none()
  if (!keyedByRows.has(list) || !keyedByRows.has(earlier)) return Option.none()
  const fresh = rowsNotIn(list, earlier)
  return fresh !== undefined &&
    every(fresh, entry => rowKey(entry[1], list.keyField, list.structured) === entry[0])
    ? Option.some(map(fresh, entry => entry[1]))
    : Option.none()
}

/** The list of `rows` in order found by `keyField`, or the refusal of a key two rows hold or one no row may hold. */
export const keyedFromRows = <Row, K extends string, Q = unknown>(
  source: ListSource<K>,
  rows: ReadonlyArray<Row>,
): Keyed<Row, K, Q> | Refusal => {
  const { keyField, structured } = source
  // Read by index, each row once, into lists of this module's own: a caller's array may read otherwise.
  const held = scratch<Row>()
  for (let at = 0, length = rows.length; at < length; at++) add(held, rows[at]!)
  let agrees = true
  const keys = distinctKeys(
    keyField,
    held,
    row => {
      agrees &&= keyReadAgrees(row, keyField, structured)
      return typeof row !== 'object' || row === null
        ? notARow(row)
        : rowKey(row, keyField, structured)
    },
    isRefusal,
  )
  if (isRefusal(keys)) return keys
  if (!isScratch(keys)) return new Refusal(keys)
  const parts = partsOf(keys, held)
  const made = new Keyed<Row, K, Q>(source, parts)
  if (agrees) keyedByRows.add(made)
  return made
}

/**
 * The `Keyed` list of a page's table (`@doeixd/metakit/lowered`), sharing
 * its index and rows: O(1), and the table itself where it is one already.
 * Throws where this copy of the package did not make `table`, and where a page
 * keyed it by a selector (`Key.by`): such a table holds no declaration to read
 * a key by, so the list would find none of its rows.
 */
export const fromTable = <Row, K extends string>(
  table: KeyedTable<Row, K> & KeyedByField<NoInfer<K>>,
): Keyed<Row, K> => {
  if (!isTable(table)) throw new Error(`[metakit] refused ${LIST_NOT_MADE_HERE}`)
  if (readerOf(table)?.kind === 'selector') {
    throw new Error(
      '[metakit] Keyed.fromTable: a page keyed this table by a selector and holds no declaration of it; make the list from its rows with `Keyed.make(Rows, table.toArray())`',
    )
  }
  return isKeyed(table)
    ? // cast: a `Keyed` is the list of its own rows by its own field
      (table as Keyed<Row, K>)
    : new Keyed({ keyField: table.keyField, structured: table.structured, whole: true }, [
        table.index,
        table.tree,
      ])
}

/** The key field the Schema `Arr.keyed` declared names. */
const keyOfSchema = <K extends string>(
  schema: Schema.Schema<Keyed<unknown, K>>,
): {
  readonly field: K
  readonly structured?: StructuredKey
} => {
  const meta: unknown = schema.ast.annotations?.[KEYED_ANNOTATION_KEY]
  if (!Predicate.isObject(meta) || typeof meta['field'] !== 'string') {
    throw new Error('[metakit] Keyed: the Schema is not one Arr.keyed declared')
  }
  // cast: `Arr.keyed` records the key its type names
  return meta as { readonly field: K; readonly structured?: StructuredKey }
}

/** A keyed list of no rows, of the Schema `Arr.keyed` declared: `Keyed.empty(Lines)`. */
export const empty = <Row, K extends string, Q>(
  schema: Schema.Schema<Keyed<Row, K, Q>>,
): Keyed<Row, K, Q> => {
  const { field, structured } = keyOfSchema(schema)
  const parts = partsOf(scratch(), scratch())
  const made = new Keyed<Row, K, Q>({ keyField: field, structured, whole: true }, parts)
  keyedByRows.add(made)
  return made
}

/**
 * The keyed list of `rows` in order, of the Schema `Arr.keyed` declared:
 * `Keyed.make(Lines, rows)`. Throws the `Refusal` of a key two rows hold, or
 * of one no row may hold (NaN, text holding a NUL).
 */
export const make = <Row, K extends string, Q>(
  schema: Schema.Schema<Keyed<Row, K, Q>>,
  rows: ReadonlyArray<NoInfer<Row>>,
): Keyed<Row, K, Q> => {
  const { field, structured } = keyOfSchema(schema)
  const made = keyedFromRows<Row, K, Q>({ keyField: field, structured, whole: true }, rows)
  if (isRefusal(made)) throw made
  return made
}

/**
 * The rows known of a keyed list, by key: `Keyed.partial(Lines, rows)`, for a
 * partly known environment (`Expr.judge`, `Expr.residualize`). The list is not
 * whole, so a fold over every row stays open; a fold whose test pins the key
 * is answered from the row it pins where that row is known. Throws the
 * `Refusal` `make` throws.
 */
export const partial = <Row, K extends string, Q>(
  schema: Schema.Schema<Keyed<Row, K, Q>>,
  rows: ReadonlyArray<NoInfer<Row>>,
): Keyed<Row, K, Q> => {
  const { field, structured } = keyOfSchema(schema)
  const known = keyedFromRows<Row, K, Q>({ keyField: field, structured, whole: false }, rows)
  if (isRefusal(known)) throw known
  return known
}

const lookupOrd = (list: KeyedTable, key: unknown): number | undefined => {
  const held = keyFrom(key, list.structured)
  return held === undefined || isRefusal(held) ? undefined : ordOf(list, held)
}

type KeyOf<Row, K, Q> = unknown extends Q ? Row[K & keyof Row] : SelectedKey<Q>

/** The row of `list` whose key is `key`, or `Option.none()` where no row holds it. */
export const get = <Row, K extends string, Q>(
  list: Keyed<Row, K, Q>,
  key: NoInfer<KeyOf<Row, K, Q>>,
): Option.Option<Row> => {
  const ord = lookupOrd(list, key)
  // cast: the tree holds this list's rows, which are `Row`s
  return ord === undefined ? Option.none() : Option.some(rowAt(list, ord) as Row)
}

/** Whether a row of `list` holds `key`. */
export const has = <Row, K extends string, Q>(
  list: Keyed<Row, K, Q>,
  key: NoInfer<KeyOf<Row, K, Q>>,
): boolean => lookupOrd(list, key) !== undefined

/** The index of the row of `list` whose key is `key`, or `Option.none()` where no row holds it. */
export const indexOf = <Row, K extends string, Q>(
  list: Keyed<Row, K, Q>,
  key: NoInfer<KeyOf<Row, K, Q>>,
): Option.Option<number> => {
  const ord = lookupOrd(list, key)
  return ord === undefined ? Option.none() : Option.some(rankOf(list, ord))
}

/** The keys of `list` in row order. */
export const keys = <Row, K extends string, Q>(
  list: Keyed<Row, K, Q> & (unknown extends Q ? (K extends keyof Row ? unknown : never) : unknown),
): ReadonlyArray<KeyOf<Row, K, Q>> => {
  const { structured } = list
  const rows = list.toArray() // frozen method
  const out: Array<KeyOf<Row, K, Q>> = []
  for (let at = 0; at < rows.length; at++) {
    const row = rows[at]!
    // cast: the declaration reads the key type it carries, or the declared scalar field.
    append(
      out,
      (structured === undefined
        ? row[list.keyField as K & keyof Row]
        : structured.read(row)) as KeyOf<Row, K, Q>,
    )
  }
  return out
}

/** The rows of `list` in order. */
export const toArray = <Row>(list: Keyed<Row>): ReadonlyArray<Row> => list.toArray() // frozen method

// A check copies a keyed list by its module's own reading of it, and calls its methods, which no
// holder may replace; nor may a holder change the class it reaches as `constructor`.
freeze(Keyed) // at load
kindCopiers.set(
  freeze(Keyed.prototype),
  keyedCopyBy({ isBuilt: keyedBrand, isKeyed, keyedFromRows, rowKey }),
) // at load
