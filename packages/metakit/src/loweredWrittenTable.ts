/**
 * How the lowered whole check (`loweredWritten.ts`) reads a keyed list's
 * table. A table this copy of the package made, from parts it made,
 * and froze whole is read through the table module's own functions
 * (`loweredTable.ts`'s `readerOf`); any other value carrying a table's mark (a
 * table of another copy of the package, or one built by hand) is read as
 * plain data, each own data property read once (the copy a check makes
 * then rebuilds it), and a node the table module made (which never changes) where that
 * module keeps its arrays. A node another copy made shows its arrays only
 * through accessors, so a table of another copy is refused. Neither is read
 * by a method or an accessor the value carries. Its keys
 * are read from its rows, as the oracle reads them, never from the keys it
 * stores. It imports nothing of Effect.
 */
import { isRefusal } from './loweredRefusal.js'
import { rowKey } from './loweredKey.js'
import {
  claimsTable,
  isTable,
  madeByKeyBy,
  readerOf,
  readMadeNode,
  type TableReader,
  withIndex,
} from './loweredTable.js'
import {
  append,
  descriptorOf,
  every,
  hasOwn,
  isArray,
  map,
  type Marks,
  marks,
  seen,
} from './platform.js'
import { isObject, isPlainArray, isPlainRecord } from './stateCopy.js'
import type { KeyedTable } from './keyedTable.js'
import type { PortableCheck } from './valueCheck.js'

/**
 * A table as the check reads it: its key field, its rows in order (read when
 * asked, so a step that reads only the rows it changed reads no other), and
 * its reader where it is vouched for.
 */
interface TableRead {
  readonly keyField: unknown
  readonly rows: () => ReadonlyArray<unknown>
  readonly vouched?: { readonly table: KeyedTable; readonly reader: TableReader }
}

/** `owner`'s own data property `key`, read once without running a getter; undefined otherwise. */
const own = (owner: object, key: string): { readonly value: unknown } | undefined => {
  const descriptor = descriptorOf(owner, key)
  return descriptor !== undefined && hasOwn(descriptor, 'value')
    ? { value: descriptor.value }
    : undefined
}

/** The rows of a tree read as plain data, appended to `out`; false where it is not plain data or holds a cycle. */
const plainRows = (node: unknown, out: Array<unknown>, open: Marks): boolean => {
  const made = readMadeNode(node)
  if (made !== undefined) {
    // A node the table module made never changes; a kid of it may be built by hand.
    if (made.leaf) {
      for (let at = 0; at < made.rows.length; at++) append(out, made.rows[at])
      return true
    }
    for (let at = 0; at < made.kids.length; at++)
      if (!plainRows(made.kids[at], out, open)) return false
    return true
  }
  if (!isObject(node) || !isPlainRecord(node) || open.has(node)) return false
  const leaf = own(node, 'leaf')
  const items = own(node, leaf?.value === true ? 'rows' : 'kids')
  if (leaf === undefined || typeof leaf.value !== 'boolean' || items === undefined) return false
  const list = items.value
  if (!isPlainArray(list)) return false
  open.add(node)
  for (let at = 0; at < list.length; at++) {
    const item = own(list, `${at}`)
    if (item === undefined) return false
    if (leaf.value) append(out, item.value)
    else if (!plainRows(item.value, out, open)) return false
  }
  open.delete(node)
  return true
}

/** `value` as a table the check reads; undefined where it carries no table's mark, or its parts are not plain data. */
export const tableRead = (value: unknown): TableRead | undefined => {
  if (!claimsTable(value)) return undefined
  const reader = readerOf(value)
  // A vouched table is frozen whole and of the exact class, so its fields are data.
  if (reader !== undefined && isTable(value)) {
    return {
      keyField: value.keyField,
      rows: () => reader.rows(value),
      vouched: { table: value, reader },
    }
  }
  const keyField = own(value, 'keyField')
  const tree = own(value, 'tree')
  const rows: Array<unknown> = []
  if (keyField === undefined || tree === undefined || !plainRows(tree.value, rows, marks())) {
    return undefined
  }
  return { keyField: keyField.value, rows: () => rows }
}

/** What `KeyOf` gives for a row that holds no key a row may hold. */
const NO_KEY: unique symbol = Symbol('no key')

/** A row's key as a check reads it, or `NO_KEY`. */
export type KeyOf = (row: unknown) => unknown

/**
 * How the check reads a row's key, as the oracle's rebuild of the list reads
 * it: from the row's own `field`; for a `Key.by` selection (`selected`), by
 * a vouched reader of that exact selection. The row check supplies the Schema
 * constraints for a page that holds the selector alone.
 * Undefined where the check cannot read the keys: the list is then refused.
 */
export const keyReader = (
  field: string,
  selected: boolean,
  vouched: Vouched | undefined,
): KeyOf | undefined => {
  const reader = vouched?.reader
  if (reader?.kind === 'selector') {
    if (!selected || !reader.indexes(field)) return undefined
    return row =>
      withIndex(
        reject => reader.keyOf(row, reject),
        () => NO_KEY,
      )
  }
  if (!selected) {
    return row => {
      const key = rowKey(row, field)
      return isRefusal(key) ? NO_KEY : key
    }
  }
  const structured = vouched?.table.structured
  if (
    structured === undefined ||
    structured.id !== field ||
    madeByKeyBy.get(structured) === undefined
  ) {
    return undefined
  }
  return row => {
    const key = structured.rowKey(row)
    return typeof key === 'string' ? key : NO_KEY
  }
}

/** Whether the rows of `read`, which its row check admits, hold distinct keys a row may hold, as the oracle asks. */
export const keysDistinct = (field: string, selected: boolean, read: TableRead): boolean => {
  const keyOf = keyReader(field, selected, read.vouched)
  if (keyOf === undefined) return false
  const keys = seen()
  const rows = read.rows()
  for (let at = 0; at < rows.length; at++) {
    const key = keyOf(rows[at])
    if (key === NO_KEY || keys.has(key)) return false
    keys.add(key)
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
  if (check.keyed === undefined) return isArray(value) ? { rows: value } : undefined
  const table = tableRead(value)
  return table !== undefined && table.keyField === check.keyed
    ? { rows: table.rows(), table }
    : undefined
}

/** The row at `segment` of a table, read as the check reads tables; undefined where it holds none. */
export const tableRow = (table: unknown, segment: string): unknown =>
  tableRead(table)?.rows()[+segment]

type Vouched = NonNullable<TableRead['vouched']>

/**
 * Whether a vouched table stores every row under the key read from it
 * (`keyOf`), in strictly increasing order keys, where its index finds it: so
 * its keys and places are distinct, which lets a later step trust its keys as
 * well as its rows and read a write's rows by place. It reads every row, as
 * the whole check does.
 */
export const keysHeld = (keyOf: KeyOf, { table, reader }: Vouched): boolean =>
  reader.held(table, keyOf)

/**
 * The rows a vouched table holds that `earlier` (whose keys are held,
 * `keysHeld`) did not, read off the trees they share, so one write reads one
 * path: where the table's index agrees with what changed, and each new row is
 * stored under the key `keyOf` reads from it, the table's keys are held too.
 * None otherwise: the table is then checked whole.
 */
export const freshRows = (
  keyOf: KeyOf,
  { table, reader }: Vouched,
  earlier: KeyedTable,
): ReadonlyArray<unknown> | undefined => {
  const fresh = reader.since(table, earlier)
  if (fresh === undefined) return undefined
  return every(fresh, entry => keyOf(entry[1]) === entry[0])
    ? map(fresh, entry => entry[1])
    : undefined
}
