/**
 * The mark every keyed table (`keyedTable.ts`) carries, so a reader that
 * keeps none of the table's code still knows one, and the tables this copy of
 * the package vouches for, with the functions that read them: the lowered
 * whole check (`loweredWritten.ts`) asks both of a page that holds no keyed
 * list. It imports nothing.
 */
import type { KeyedTable } from './keyedTable.js'

export const TableId: unique symbol = /* @__PURE__ */ Symbol.for('@doeixd/metakit/KeyedTable') // global: a table made by one copy of the package is read by another only through this shared key

/** Whether `value` is a keyed table, of this copy of the package or another. */
export const isTable = (value: unknown): value is KeyedTable =>
  typeof value === 'object' && value !== null && TableId in value

/**
 * How a check reads a table this copy of the package made: by the table
 * module's own functions, never by a method or a field the table carries.
 */
export interface TableReader {
  /** Its rows in order. */
  readonly rows: (table: KeyedTable) => ReadonlyArray<unknown>
  /** Whether the table's index finds `row` itself by `key`. */
  readonly holds: (table: KeyedTable, key: unknown, row: unknown) => boolean
  /**
   * The rows `table` holds that `earlier` (one this copy vouches for too) did
   * not, each with its stored key; undefined where `table`'s index disagrees
   * with what changed (`keyedTable.ts`'s `rowsNotIn`).
   */
  readonly since: (
    table: KeyedTable,
    earlier: KeyedTable,
  ) => ReadonlyArray<readonly [unknown, unknown]> | undefined
}

const vouched = new WeakMap<object, TableReader>() // state: the tables this copy made from parts it made, each frozen whole when made, with their reader; each dies with its table

/** Records that the table module made `table` whole and frozen; only `keyedTable.ts` calls it. */
export const vouch = (table: KeyedTable, reader: TableReader): void => {
  vouched.set(table, reader)
}

/**
 * The reader of `value` where this copy of the package made it, from parts
 * it made, and froze it whole: a module-private record, which neither a
 * table of another copy nor a value carrying the shared mark can claim.
 */
export const readerOf = (value: unknown): TableReader | undefined =>
  typeof value === 'object' && value !== null ? vouched.get(value) : undefined
