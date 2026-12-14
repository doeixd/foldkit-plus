/**
 * The mark every keyed table (`keyedTable.ts`) carries, so a reader that
 * keeps none of the table's code still knows one, and the tables this copy of
 * the package vouches for, with the functions that read them: the lowered
 * whole check (`loweredWritten.ts`) asks both of a page that holds no keyed
 * list. It imports only the platform's functions captured at load.
 */
import type { KeyedTable } from './keyedTable.js'
import { facts, hasOwn, marks } from './platform.js'

export const TableId: unique symbol = /* @__PURE__ */ Symbol.for('@doeixd/metakit/KeyedTable') // global, at load: a table made by one copy of the package is read by another only through this shared key

/** Whether `value` is a keyed table, of this copy of the package or another. */
export const isTable = (value: unknown): value is KeyedTable =>
  typeof value === 'object' && value !== null && hasOwn(value, TableId)

/**
 * How a check reads a table this copy of the package made: by the table
 * module's own functions, never by a method or a field the table carries.
 */
export interface TableReader {
  /** Its rows in order. */
  readonly rows: (table: KeyedTable) => ReadonlyArray<unknown>
  /**
   * Whether every row is stored, in order keys that strictly increase, under
   * the key `keyOf` reads from it, where the table's index finds it
   * (`keyedTable.ts`'s `heldInOrder`).
   */
  readonly held: (table: KeyedTable, keyOf: (row: unknown) => unknown) => boolean
  /**
   * The rows `table` holds that `earlier` (one this copy vouches for too) did
   * not, each with its stored key; undefined where `table`'s index disagrees
   * with what changed (`keyedTable.ts`'s `rowsNotIn`).
   */
  readonly since: (
    table: KeyedTable,
    earlier: KeyedTable,
  ) => ReadonlyArray<readonly [unknown, unknown]> | undefined
  /** The table of `table`'s kind with the row stored under `key` replaced by `row`, of the same key; undefined where no row is. */
  readonly replace: (table: KeyedTable, key: unknown, row: unknown) => KeyedTable | undefined
  /** The table of `table`'s kind and keys holding `rows`, one in place of each of its rows, of the same keys. */
  readonly rebuild: (table: KeyedTable, rows: ReadonlyArray<unknown>) => KeyedTable
}

const vouched = /* @__PURE__ */ facts<object, TableReader>() // state: the tables this copy made from parts it made, each frozen whole when made, with their reader; each dies with its table

/** Records that the table module made `table` whole and frozen; only `keyedTable.ts` calls it. */
export const vouch = (table: KeyedTable, reader: TableReader): void => {
  vouched.set(table, reader)
}

/** A table of rows by a plain key field, or none where a row holds no key a row may hold, or two hold one. */
type TableBuilder = (keyField: string, rows: ReadonlyArray<unknown>) => KeyedTable | undefined

let tableBuilder: TableBuilder | undefined // state: set by the table module the first time it makes a table; before that this copy made no table

/** Hands over how the table module builds a table of rows by their key field; only `keyedTable.ts` calls it. */
export const setTableBuilder = (build: TableBuilder): void => {
  tableBuilder = build
}

/**
 * A table of `rows` by `keyField`, built by the table module, so a page that
 * holds no keyed list carries none of it: `'none'` where this copy never
 * made a table, undefined where the rows hold no keys a table holds.
 */
export const buildTable = (
  keyField: string,
  rows: ReadonlyArray<unknown>,
): KeyedTable | undefined | 'none' =>
  tableBuilder === undefined ? 'none' : tableBuilder(keyField, rows)

/** A node of a table's tree the table module made, read where it keeps its arrays. */
export type MadeNode =
  | { readonly leaf: true; readonly rows: ReadonlyArray<unknown> }
  | { readonly leaf: false; readonly kids: ReadonlyArray<unknown> }

let madeNodeReader: (node: unknown) => MadeNode | undefined = () => undefined // state: set once by the table module when it makes its first node; before that no made node exists

/** Hands over the table module's reading of a node it made; only `keyedTable.ts` calls it, once. */
export const setMadeNodeReader = (read: (node: unknown) => MadeNode | undefined): void => {
  madeNodeReader = read
}

/**
 * `node`'s rows or kids where this copy's table module made it, which never
 * changes; undefined for any other value, a node built by hand among them.
 */
export const readMadeNode = (node: unknown): MadeNode | undefined => madeNodeReader(node)

/**
 * The structured keys `Key.by` made, whose `rowKey` reads exactly their
 * `fields`: a key a caller built by hand may read others, so the `Written`
 * stage checks a keyed list by its new rows only under one of these, and the
 * lowered check reads a `Key.by` list's keys only by one of these. Here, not
 * in `keySelection.ts`, so a page's lowered check keeps it without Effect.
 */
export const madeByKeyBy = /* @__PURE__ */ marks() // state: a fact of a key fixed when `Key.by` makes it; it dies with the key

/**
 * The reader of `value` where this copy of the package made it, from parts
 * it made, and froze it whole: a module-private record, which neither a
 * table of another copy nor a value carrying the shared mark can claim.
 */
export const readerOf = (value: unknown): TableReader | undefined =>
  typeof value === 'object' && value !== null ? vouched.get(value) : undefined
