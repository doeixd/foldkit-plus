/** The Effect-free key reader shared by compiled holds and observed writes. */
import { captureSelector, selectorId } from './loweredKey.js'
import {
  type KeyedTable,
  tableBy,
  tableReader,
  removeFromTable,
  movedParts,
  tableOf,
} from './keyedTable.js'
import { keyText, sameSelector, selectorReader } from './keyRow.js'
import { ill, isRefusal } from './loweredRefusal.js'
import { isPlain } from './loweredBase.js'
import type { SelectorShape as KeySelectorShape } from './keySelection.js'
import {
  indexedByField,
  readerOf,
  type RejectIndex,
  rejectIndex,
  type SelectorText,
  type TableReader,
} from './loweredTable.js'
import { freeze, every, isArray, isFiniteNumber, ownNames, dataOf } from './platform.js'
import { hasNul, holdsLoneSurrogate } from './portable.js'

/**
 * Whether `value` is data some admitted key Schema gives: text holding no NUL
 * and no lone surrogate, a finite number, a boolean, and a list or a plain
 * record of these. A lowered plan carries no key Schema to ask, so this is
 * what `Key.by`'s admission (`keyAdmission.ts`) promises of every key.
 */
export const isKeyData = (value: unknown): boolean => {
  if (typeof value === 'string') return !(hasNul(value) || holdsLoneSurrogate(value))
  if (typeof value === 'number') return isFiniteNumber(value)
  if (typeof value === 'boolean') return true
  if (isArray(value)) return every(value, isKeyData)
  if (typeof value === 'object' && value !== null && isPlain(value))
    return every(ownNames(value), name => isKeyData(dataOf(value, name)))
  return false
}

/** A structured key's text (`keyRow.keyText`, the reference's), or undefined for a value no admitted key Schema gives. */
export const canonicalKey = (value: unknown): string | undefined =>
  isKeyData(value) ? keyText(value) : undefined

/** Probe prior rows before holding their replacement. An invalid key has no predecessor. */
export const probeKey = (shape: KeySelectorShape) => {
  const read = selectorReader(shape)
  return (row: object): string | undefined => canonicalKey(read(row))
}

/**
 * Build a `KeyedTable` keyed by a structured `selector` (`Key.by` shape) with
 * no Effect import, indexing each row by its canonical JSON key string.
 */
export const keyedStructured = <Row>(
  given: KeySelectorShape,
  rows: ReadonlyArray<Row>,
): KeyedTable<Row, SelectorText> => {
  return bySelector(captureSelector(given), rows)
}

export const bySelector = <Row>(
  selector: KeySelectorShape,
  rows: ReadonlyArray<Row>,
  reject?: RejectIndex,
  admits?: (key: unknown) => boolean,
): KeyedTable<Row, SelectorText> => {
  const id = selectorId(selector)
  const read = selectorReader(selector)
  // Admission belongs to this destination. A later edit can use the same selector under another Schema.
  const keyOf = (row: unknown, reject = rejectIndex, accepts?: (key: unknown) => boolean) => {
    if (row === null || typeof row !== 'object') return reject(ill('keyed', 'a record', row))
    const raw = read(row)
    const key = canonicalKey(raw)
    if (key === undefined || (accepts !== undefined && !accepts(raw)))
      return reject(ill('keyed', 'a key admitted by Key.by', raw))
    return key
  }
  const reader: Extract<TableReader, { readonly kind: 'selector' }> = freeze({
    kind: 'selector',
    isRefusal,
    selector,
    indexes: (field: string) => field === id,
    encode: canonicalKey,
    remove: removeFromTable,
    move: (table: KeyedTable, key: unknown, at: number) => {
      const parts = movedParts(table, key, at)
      return parts === undefined ? table : tableOf(table, parts)
    },
    keyOf,
    append: tableReader.append,
    write: tableReader.write,
    rowAtIndex: tableReader.rowAtIndex,
    positionOf: tableReader.positionOf,
    rows: tableReader.rows,
    held: tableReader.held,
    since: tableReader.since,
    replace: tableReader.replace,
    rebuild: (table: KeyedTable, next: ReadonlyArray<unknown>, reject?: RejectIndex) =>
      tableBy(table.keyField, next, row => reader.keyOf(row, reject), reader, reject),
  })
  return tableBy(id, rows, row => keyOf(row, reject, admits), reader, reject)
}

export const indexedBy = (table: KeyedTable, by: string | KeySelectorShape): boolean => {
  if (typeof by === 'string') return indexedByField(table, by)
  const reader = readerOf(table)
  const shape = reader?.kind === 'selector' ? reader.selector : table.structured?.shape
  return shape !== undefined && sameSelector(shape, by)
}
