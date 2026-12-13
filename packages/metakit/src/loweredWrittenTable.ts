/**
 * How the lowered whole check (`loweredWritten.ts`) reads a keyed list's
 * table (row 231). A table this copy of the package made, from parts it made,
 * and froze whole is read through the table module's own functions
 * (`loweredTable.ts`'s `readerOf`); any other value carrying a table's mark (a
 * table of another copy of the package, or one built by hand) is read as
 * plain data: own data properties of objects and arrays it freezes as it reads
 * them. Neither is read by a method or an accessor the value carries. Its keys
 * are read from its rows, as the oracle reads them, never from the keys it
 * stores. It imports nothing of Effect.
 */
import { isPlain, Refusal, rowKey } from './loweredBase.js'
import { isTable, readerOf, type TableReader } from './loweredTable.js'
import { frozen, isObject, isPlainArray } from './seal.js'
import type { KeyedTable } from './keyedTable.js'
import type { PortableCheck } from './valueCheck.js'

/**
 * A table as the check reads it: its key field, its rows in order (read when
 * asked, so a step that reads only the rows it changed reads no other), and
 * its reader where it is vouched for.
 */
export interface TableRead {
  readonly keyField: unknown
  readonly rows: () => ReadonlyArray<unknown>
  readonly vouched?: { readonly table: KeyedTable; readonly reader: TableReader }
}

/** `owner`'s own data property `key`, on an object frozen first so every read of it answers alike; undefined otherwise. */
const own = (owner: object, key: string): { readonly value: unknown } | undefined => {
  if (!frozen(owner)) return undefined
  const descriptor = Object.getOwnPropertyDescriptor(owner, key)
  return descriptor !== undefined && 'value' in descriptor ? { value: descriptor.value } : undefined
}

/** The rows of a tree read as plain data, appended to `out`; false where it is not plain data or holds a cycle. */
const plainRows = (node: unknown, out: Array<unknown>, open: Set<object>): boolean => {
  if (!isObject(node) || !isPlain(node) || open.has(node)) return false
  const leaf = own(node, 'leaf')
  const items = own(node, leaf?.value === true ? 'rows' : 'kids')
  if (leaf === undefined || typeof leaf.value !== 'boolean' || items === undefined) return false
  const list = items.value
  if (!isPlainArray(list) || !frozen(list)) return false
  open.add(node)
  for (let at = 0; at < list.length; at++) {
    const item = own(list, String(at))
    if (item === undefined) return false
    if (leaf.value) out.push(item.value)
    else if (!plainRows(item.value, out, open)) return false
  }
  open.delete(node)
  return true
}

/** `value` as a table the check reads; undefined where it carries no table's mark, or its parts are not plain data. */
export const tableRead = (value: unknown): TableRead | undefined => {
  if (!isTable(value)) return undefined
  const reader = readerOf(value)
  // A vouched table is frozen whole and of the exact class, so its fields are data.
  if (reader !== undefined) {
    return {
      keyField: value.keyField,
      rows: () => reader.rows(value),
      vouched: { table: value, reader },
    }
  }
  const keyField = own(value, 'keyField')
  const tree = own(value, 'tree')
  const rows: Array<unknown> = []
  if (keyField === undefined || tree === undefined || !plainRows(tree.value, rows, new Set())) {
    return undefined
  }
  return { keyField: keyField.value, rows: () => rows }
}

/**
 * Whether the rows of `read`, which its row check admits, hold distinct keys
 * a row may hold, as the oracle's rebuild of the list asks: each key read
 * from its row's own `field`. A `Key.by` selection (`selected`) is read only
 * by its declaration's codec, which a plain check does not carry: its keys are
 * distinct by the making of a vouched table, and no other table is admitted.
 */
export const keysDistinct = (field: string, selected: boolean, read: TableRead): boolean => {
  if (selected) return read.vouched !== undefined
  const seen = new Set<unknown>()
  for (const row of read.rows()) {
    const key = rowKey(row, field)
    if (key instanceof Refusal || seen.has(key)) return false
    seen.add(key)
  }
  return true
}

export type ListCheck = Extract<PortableCheck, { readonly _tag: 'List' }>

/** A list's rows, with the table a keyed list's were read from. */
interface ListRead {
  readonly rows: ReadonlyArray<unknown>
  readonly table?: TableRead
}

/** The rows of a list's value, where it is a list or, for a keyed list, the table its check keys by that field. */
export const listOf = (check: ListCheck, value: unknown): ListRead | undefined => {
  if (check.keyed === undefined) return Array.isArray(value) ? { rows: value } : undefined
  const table = tableRead(value)
  return table !== undefined && table.keyField === check.keyed
    ? { rows: table.rows(), table }
    : undefined
}

/** The row at `segment` of a table, read as the check reads tables; undefined where it holds none. */
export const tableRow = (table: unknown, segment: string): unknown =>
  tableRead(table)?.rows()[Number(segment)]

type Vouched = NonNullable<TableRead['vouched']>

/**
 * Whether the index of a vouched table finds every row by the key read from
 * it, so its keys are distinct: what lets a later step trust its keys as well
 * as its rows. It reads every row, as the whole check does. A `Key.by`
 * selection's keys are its making's.
 */
export const keysHeld = (field: string, selected: boolean, { table, reader }: Vouched): boolean =>
  selected || reader.rows(table).every(row => reader.holds(table, rowKey(row, field), row))

/**
 * The rows a vouched table holds that `earlier` (whose keys are held,
 * `keysHeld`) did not, read off the trees they share, so one write reads one
 * path: where the table's index agrees with what changed, and each new row is
 * stored under the key read from it, the table's keys are held too. None
 * otherwise: the table is then checked whole.
 */
export const freshRows = (
  field: string,
  selected: boolean,
  { table, reader }: Vouched,
  earlier: KeyedTable,
): ReadonlyArray<unknown> | undefined => {
  const fresh = reader.since(table, earlier)
  if (fresh === undefined) return undefined
  return selected || fresh.every(([stored, row]) => rowKey(row, field) === stored)
    ? fresh.map(([, row]) => row)
    : undefined
}
