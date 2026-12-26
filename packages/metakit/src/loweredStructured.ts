/** The printed step uses the key and operations of the table it was given. */
import type { KeyedTable } from './keyedTable.js'
import { ownKey, selectorReader } from './keyRow.js'
import { ABSENT, read, refusalOf } from './loweredBase.js'
import { requireWhole, ill, pageEdit, Refusal } from './loweredRefusal.js'
import { isTable, listAt, listRows, moveOrder, readerOf, termWrite } from './loweredTable.js'
import { append as appendList, is } from './loweredOps.js'
import { replaceAt, rekeyed as rebuildRows } from './loweredEdit.js'
import type { SelectorShape } from './keySelection.js'
import { captureSelector, selectorId } from './loweredKey.js'
import { screened, setRefusal, unwrapOption } from './loweredScreen.js'
import {
  apply,
  splicedOf,
  isArray,
  isFiniteNumber,
  isInteger,
  isSafeInteger,
  listOf,
  map,
} from './platform.js'

const tableFor = (value: unknown, id: string) => {
  requireWhole(value, 'keyed')
  if (isTable(value)) {
    const reader = readerOf(value)
    if (reader?.kind === 'selector' && reader.indexes(id))
      return { table: value, reader, encode: reader.encode }
    if (reader?.kind === 'held' && value.structured !== undefined && value.structured.id === id)
      return { table: value, reader, encode: value.structured.encode }
  }
  throw ill('keyed', 'a table made from the declared structured key', value)
}

const listFor = (source: unknown, id: string): ReadonlyArray<unknown> | KeyedTable =>
  isArray(source) ? source : tableFor(source, id).table

export const rows = (source: unknown, id: string) =>
  source == null ? null : listRows(listFor(source, id))

export const pin = (source: unknown, id: string, value: () => unknown): unknown => {
  const { encode } = tableFor(source, id)
  try {
    return encode(value())
  } catch (error) {
    refusalOf(error)
    return undefined
  }
}

export const replace = (source: unknown, id: string, key: unknown, row: unknown) => {
  const { reader, table } = tableFor(source, id)
  return replaceAt(reader, table, key, row)
}

export const remove = (source: unknown, id: string, key: unknown) => {
  const { reader, table } = tableFor(source, id)
  return reader.remove(table, key)
}

export const append = (source: unknown, id: string, ...rest: ReadonlyArray<unknown>) =>
  source === null
    ? null
    : apply(appendList, undefined, splicedOf<unknown>(rest, 0, 0, [listFor(source, id)]))

export const rekeyed = (source: unknown, id: string, rows: unknown) =>
  isArray(rows) ? rebuildRows(listFor(source, id), rows) : rows

export const move = (
  source: unknown,
  given: SelectorShape,
  key: unknown,
  index: unknown,
): unknown => {
  const raw = ownKey(key)
  if (raw !== null) {
    const badKey = setRefusal('arr.move', raw)
    if (badKey !== undefined) throw badKey
  }
  const at = screened('arr.move', index)
  if (at !== null && at !== undefined) {
    if (typeof at !== 'number') {
      throw ill('arr.move', 'an integer index', at)
    }
    if (!isFiniteNumber(at)) {
      throw new Refusal('non-finite', 'arr.move', `index is ${at}`)
    }
    if (isInteger(at) && !isSafeInteger(at)) {
      throw new Refusal('unsafe-integer', 'arr.move', `index ${at} is outside ±(2^53−1)`)
    }
    if (!isInteger(at)) {
      throw ill('arr.move', 'an integer index', at)
    }
  }
  if (source === null) return null
  const shape = captureSelector(given)
  const input = isArray(source)
    ? { table: source, reader: undefined }
    : tableFor(source, selectorId(shape))
  const list = input.table
  if (raw === null) return list
  if (typeof at !== 'number') {
    throw ill('arr.move', 'an integer index', at)
  }
  if (input.reader !== undefined) {
    const text = input.encode(raw)
    if (text !== undefined) return input.reader.move(input.table, text, at)
  }
  const items = isTable(list) ? listRows(list)! : listOf(list)
  const select = selectorReader(shape, value => read(unwrapOption(value)))
  const order = moveOrder<never>(items, at, row => {
    const candidate = select(row)
    const refusal = setRefusal('arr.move', candidate)
    if (refusal !== undefined) throw refusal
    return is(candidate, raw)
  })
  return order === undefined
    ? list
    : rebuildRows(
        list,
        map(order, i => items[i]),
      )
}

export const setAt = (
  source: unknown,
  id: string,
  index: unknown,
  row: unknown,
  holdRow?: (value: unknown, previous: unknown) => unknown,
): unknown => {
  const finite = screened('arr.with', index)
  if (typeof finite === 'number' && !isFiniteNumber(finite)) {
    throw new Refusal('non-finite', 'arr.with', `index is ${finite}`)
  }
  if (typeof index === 'number' && !isInteger(index))
    throw ill('arr.with', 'an integer index', index)
  if (typeof index === 'number' && !isSafeInteger(index)) {
    throw new Refusal('unsafe-integer', 'arr.with', `index ${index} is outside ±(2^53−1)`)
  }
  if (source === null || index === null) return null
  const list = listFor(source, id)
  if (typeof index !== 'number') throw ill('arr.with', 'an integer index', index)
  const at = index + 0
  if (at < 0 || at >= list.length) {
    throw new Refusal(
      'ill-typed',
      'arr.with',
      `index ${at} names no element of a list of length ${list.length}`,
    )
  }
  const nextRow = holdRow === undefined ? row : holdRow(row, listAt(list, at))
  if (nextRow === ABSENT) {
    throw new Refusal(
      'ill-typed',
      'arr.with',
      'null written at a list position, which has no key to leave out',
    )
  }
  if (!isTable(list)) return termWrite(list, at, nextRow)
  return pageEdit(readerOf(list)!, () => termWrite(list, at, nextRow))
}
