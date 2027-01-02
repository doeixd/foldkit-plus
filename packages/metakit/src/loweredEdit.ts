/** A vouched reader supplies the table operations, so structured steps need no table builder. */
import type { KeyedTable } from './keyedTable.js'
import { pageEdit, requireWhole } from './loweredRefusal.js'
import { foldedRows, readerOf, termWrite, isTable, type TableReader } from './loweredTable.js'
import { isArray } from './platform.js'

export const replaceAt = (
  reader: TableReader,
  list: KeyedTable,
  key: unknown,
  row: unknown,
): KeyedTable | ReadonlyArray<unknown> => pageEdit(reader, () => termWrite(list, { key }, row))

/**
 * What a fold that writes rows gives over `list`: rebuild a derived index, or
 * return the rows where no key can be derived.
 */
export const rekeyed = (list: unknown, rows: unknown): unknown => {
  if (!isTable(list) || !isArray(rows)) return rows
  requireWhole(list, 'rekeyed')
  const reader = readerOf(list)!
  return pageEdit(reader, () => foldedRows(reader, list, rows))
}
