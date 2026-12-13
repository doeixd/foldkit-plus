/**
 * The mark every keyed table (`keyedTable.ts`) carries, so a reader that
 * keeps none of the table's code still knows one: the lowered whole check
 * (`loweredWritten.ts`) asks it of a page that holds no keyed list. It imports
 * nothing.
 */
import type { KeyedTable } from './keyedTable.js'

export const TableId: unique symbol = /* @__PURE__ */ Symbol.for('@doeixd/metakit/KeyedTable') // global: a table made by one copy of the package is read by another only through this shared key

/** Whether `value` is a keyed table, of this copy of the package or another. */
export const isTable = (value: unknown): value is KeyedTable =>
  typeof value === 'object' && value !== null && TableId in value
