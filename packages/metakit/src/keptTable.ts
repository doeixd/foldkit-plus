/** Kept tables may have explicit entry keys independent of the rows they hold. */
import { Option } from 'effect'
import { takeEntries, normalizeMapKey } from './keptMap.js'
import { concat, filled, freeze, scratch } from './platform.js'
import { columnInto, keysOf } from './keyedTree.js'
import {
  type TableReader,
  readerOf,
  isPart,
  isTable,
  LIST_NOT_MADE_HERE,
  PARTIAL_LIST,
} from './loweredTable.js'
import {
  type KeyedTable,
  type Index,
  type Tree,
  indexedRowKey,
  tableReader,
  tableFromParts,
  tableOf,
  ordOf,
  partsOf,
  rowAt,
} from './keyedTable.js'

export const requireWhole = (table: KeyedTable): void => {
  if (!isTable(table)) throw new TypeError(LIST_NOT_MADE_HERE)
  if (isPart(table)) throw new TypeError(PARTIAL_LIST)
}

/** A field or selector promises the key that an explicit entry may supply independently. */
export const checkRowKey = (table: KeyedTable, key: unknown, row: unknown): void => {
  const reader = readerOf(table)!
  if (reader.kind === 'entries') return
  if (indexedRowKey(table, row) !== key)
    throw new TypeError('[metakit] applyDelta: the supplied key differs from the row key')
}

const entryKeys = (table: KeyedTable) => {
  const keys = scratch<unknown>()
  columnInto(table.tree, keys, keysOf)
  return keys
}

const entryReader: Extract<TableReader, { readonly kind: 'entries' }> = /* @__PURE__ */ freeze({
  ...tableReader,
  kind: 'entries',
  append: (table: KeyedTable, row: unknown) => concat(table.toArray(), [row]),
  rebuild: (table: KeyedTable, rows: ReadonlyArray<unknown>) => {
    if (rows.length !== table.size)
      throw new TypeError('[metakit] copying explicit keys requires one row per key')
    return tableOf(table, partsOf(entryKeys(table), rows))
  },
  reorder: (table: KeyedTable, order: ReadonlyArray<number>) => {
    const keys = entryKeys(table)
    const rows = table.toArray()
    return tableOf(
      table,
      partsOf(
        filled(order.length, i => keys[order[i]!]),
        filled(order.length, i => rows[order[i]!]),
      ),
    )
  },
})

export const entryTable = <Row, K extends string>(
  field: K,
  index: Index,
  tree: Tree,
): KeyedTable<Row, K> => tableFromParts(field, index, tree, entryReader)

/** Store each row under its explicit key. The field name does not declare how to derive it. */
export function tableFromEntries<Row, K extends string>(
  keyField: K,
  entries: ReadonlyArray<readonly [unknown, Row]>,
): KeyedTable<Row, K>
export function tableFromEntries<K extends string, Entry extends readonly [unknown, unknown]>(
  keyField: K,
  entries: ReadonlyArray<Entry>,
): KeyedTable<Entry[1], K>
export function tableFromEntries<Row, K extends string>(
  keyField: K,
  entries: ReadonlyArray<readonly [unknown, Row]>,
): KeyedTable<Row, K> {
  const pairs = takeEntries(entries)
  const keys = pairs.map(([k]) => normalizeMapKey(k))
  const rows = pairs.map(([, r]) => r)
  return entryTable(keyField, ...partsOf(keys, rows))
}

/** Look up a row by key in a `KeyedTable`, returning `Option`. */
export const tableGet = <Row, K extends string>(
  table: KeyedTable<Row, K>,
  key: unknown,
): Option.Option<Row> => {
  requireWhole(table)
  const ord = ordOf(table, normalizeMapKey(key))
  return ord === undefined ? Option.none() : Option.some(rowAt(table, ord) as Row)
}
