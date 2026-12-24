/** The printed step uses the key and operations of the table it was given. */
import type { StructuredKey } from './keySelection.js'
import type { Keyed } from './keyed.js'
import { entryAt, isTable } from './keyedTable.js'
import { ABSENT, refusalOf } from './loweredBase.js'
import { requireWhole, ill, Refusal } from './loweredRefusal.js'
import { isHeldList } from './loweredTable.js'
import { elementOf, is } from './loweredOps.js'
import { screened, setRefusal } from './loweredScreen.js'
import { isArray, isFiniteNumber, isInteger, isSafeInteger } from './platform.js'

type StructuredTable = Keyed<unknown> & { readonly structured: StructuredKey }

const declaredBy = (value: unknown, id: string): value is StructuredTable =>
  isHeldList(value) && value.structured !== undefined && value.structured.id === id

const tableOf = (value: unknown, id: string): StructuredTable => {
  if (!declaredBy(value, id)) {
    throw ill('keyed', 'a table made from the declared structured key', value)
  }
  requireWhole(value, 'keyed')
  return value
}

const written = (answer: ReturnType<StructuredTable['append']>): unknown => {
  if (isTable(answer)) return answer
  throw new Refusal(answer.reason, answer.at, answer.detail)
}

export const rows = (source: unknown, id: string) =>
  source == null ? null : tableOf(source, id).toArray()

export const pin = (source: unknown, id: string, value: () => unknown): unknown => {
  const { structured } = tableOf(source, id)
  try {
    return structured.encode(value())
  } catch (error) {
    refusalOf(error)
    return undefined
  }
}

export const replace = (source: unknown, id: string, key: unknown, row: unknown) =>
  written(tableOf(source, id).replace(key, row)) // frozen method

export const remove = (source: unknown, id: string, key: unknown) => tableOf(source, id).remove(key)

export const append = (source: unknown, id: string, ...rest: ReadonlyArray<unknown>) =>
  source === null ? null : written(tableOf(source, id).append(elementOf(rest)))

export const rekeyed = (source: unknown, id: string, rows: unknown) =>
  isArray(rows) ? written(tableOf(source, id).rebuild(rows)) : rows

export const move = (source: unknown, id: string, raw: unknown, index: unknown): unknown => {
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
  const list = tableOf(source, id)
  if (raw === null) return list
  if (typeof at !== 'number') {
    throw ill('arr.move', 'an integer index', at)
  }
  const { structured } = list
  let key = structured.encode(raw)
  if (key === undefined) {
    const items = list.toArray()
    for (let i = 0; i < items.length; i++) {
      const candidate = structured.read(items[i])
      if (is(candidate, raw)) {
        key = structured.encode(candidate)
        break
      }
    }
  }
  return key === undefined ? list : list.move(key, at)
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
  const list = tableOf(source, id)
  if (typeof index !== 'number') throw ill('arr.with', 'an integer index', index)
  const at = index + 0
  if (at < 0 || at >= list.size) {
    throw new Refusal(
      'ill-typed',
      'arr.with',
      `index ${at} names no element of a list of length ${list.size}`,
    )
  }
  const nextRow = holdRow === undefined ? row : holdRow(row, entryAt(list, at)[2])
  if (nextRow === ABSENT) {
    throw new Refusal(
      'ill-typed',
      'arr.with',
      'null written at a list position, which has no key to leave out',
    )
  }
  return written(list.setAt(at, nextRow))
}
