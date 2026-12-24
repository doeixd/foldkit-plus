/**
 * The key a row holds, as a lowered step's runtime reads it: evaluation's key
 * kernel (`portable.ts` and `keyRow.ts`) with the runtime's refusals. The keyed table reads its
 * rows' keys by it when it is made from rows, and so do the step's writes and
 * checks. Like `keyRow.ts` it is a leaf that loads no reader.
 */
import type { KeyedTable } from './keyedTable.js'
import type { SelectorShape as KeySelectorShape } from './keySelection.js'
import {
  distinctKeys,
  duplicateKey,
  keyText,
  fieldShape,
  tupleShape,
  readSelectorShape,
} from './keyRow.js'
import { effectOption } from './loweredOption.js'
import { rejectIndex, type SelectorText } from './loweredTable.js'
import {
  accessorRefusal,
  ill,
  isRefusal,
  Refusal,
  unordered,
  unportable,
} from './loweredRefusal.js'
import { hasOwn, isScratch } from './platform.js'
import { hasNul, wellFormed, type KeyRefusals, scalarKey } from './portable.js'
import type { RefusalReason } from './refusalReasons.js'

/** How the lowered runtime refuses a scalar key no row may hold (`portable.scalarKey`). */
const keyRefusals: KeyRefusals<Refusal> = {
  text: text => (hasNul(text) ? unportable('keyed') : wellFormed(text)),
  nan: () => unordered('keyed'),
  notScalar: value => ill('keyed', 'a scalar key', value),
}

/** What a key field holds as evaluation reads it (`nodeOps.readable`): an Effect `Option`'s value, null for a `None`. */
const keyRead = (raw: unknown): unknown => {
  const option = typeof raw === 'object' && raw !== null ? effectOption(raw) : undefined
  if (option === undefined) return raw
  switch (option.read) {
    case 'none':
      return null
    case 'some':
      return option.held
    case 'accessor':
      return accessorRefusal('keyed')
  }
}

/** A key as a keyed list compares it (`portable.scalarKey`), or the refusal of one no row may hold; null for null. */
export const keyFrom = (raw: unknown): unknown => {
  const value = keyRead(raw)
  return isRefusal(value) ? value : scalarKey(value, keyRefusals)
}

/** The lowered refusal whose parts evaluation's kernel gives (`keyRow`). */
export const refusalFrom = (parts: {
  readonly reason: RefusalReason
  readonly at: string
  readonly detail: string
}): Refusal => new Refusal(parts.reason, parts.at, parts.detail)

/** The refusal of two rows that would hold `key` on `field` (`keyRow.duplicateKey`). */
export const duplicate = (field: string, key: unknown): Refusal =>
  refusalFrom(duplicateKey(field, key))

/** The key of each of `rows` by `keyOf`, as a keyed table holds them (`keyRow.distinctKeys`); throws the refusal of a key two rows read. */
export const keysOf = (
  field: string,
  rows: ReadonlyArray<unknown>,
  keyOf: (row: unknown) => unknown,
  reject = rejectIndex,
): ArrayLike<unknown> => {
  const keys = distinctKeys(field, rows, keyOf, isRefusal)
  if (isRefusal(keys)) return reject(keys)
  if (!isScratch(keys)) return reject(refusalFrom(keys))
  return keys
}

/** The key `row` holds at its own `field`, as a keyed table keys it, or the refusal of one no row may hold. */
export const rowKey = (row: unknown, field: string): unknown =>
  keyFrom(
    row !== null && typeof row === 'object' && hasOwn(row, field)
      ? (row as Record<string, unknown>)[field]
      : undefined,
  )

/**
 * The key of a row about to be written, as the table `by` holds it: a `Key.by`
 * list's read by its declaration, as `Keyed` reads it, never by the field its key
 * text names. Refused for a row that is no record or holds no key a row may hold.
 */
export const tableRowKey = (
  row: unknown,
  by: Pick<KeyedTable, 'keyField' | 'structured'>,
  reject = rejectIndex,
): unknown => {
  if (row === null || typeof row !== 'object') return reject(ill('keyed', 'a record', row))
  if (by.structured !== undefined) {
    const key = by.structured.rowKey(row)
    if (typeof key !== 'string') return reject(ill('keyed', 'a key admitted by Key.by', row))
    return key
  }
  const key = rowKey(row, by.keyField)
  if (isRefusal(key)) return reject(key)
  return key
}

export const captureSelector = (given: KeySelectorShape): KeySelectorShape => {
  const selector = readSelectorShape(given)
  if (selector === undefined) throw ill('keyed', 'a key selector', given)
  return selector
}

export const selectorId = (selector: KeySelectorShape): SelectorText => {
  if (fieldShape(selector)) return `{"field":${keyText(selector.field)}}`
  if (tupleShape(selector)) return `{"tuple":${keyText(selector.tuple)}}`
  return `{"struct":${keyText(selector.struct)}}`
}
