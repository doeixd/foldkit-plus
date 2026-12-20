/** The printed step uses the key and operations of the table it was given. */
import type { StructuredKey } from './keySelection.js'
import type { Keyed } from './keyed.js'
import { isTable } from './keyedTable.js'
import { ill, isPlain, Refusal, refusalOf, unportable } from './loweredBase.js'
import { elementOf, is } from './loweredOps.js'
import { screened } from './loweredScreen.js'
import { hasNul } from './portable.js'

type StructuredTable = Keyed<unknown> & { readonly structured: StructuredKey }

const tableOf = (value: unknown, id: string): StructuredTable => {
  if (!isTable(value) || value.structured?.id !== id || !('rebuild' in value)) {
    throw ill('keyed', 'a table made from the declared structured key', value)
  }
  // cast: the structured held list carries the key and the methods that read its table.
  return value as StructuredTable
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
  written(tableOf(source, id).replace(key, row))

export const remove = (source: unknown, id: string, key: unknown) => tableOf(source, id).remove(key)

export const append = (source: unknown, id: string, ...rest: ReadonlyArray<unknown>) =>
  source === null ? null : written(tableOf(source, id).append(elementOf(rest)))

export const rekeyed = (source: unknown, id: string, rows: unknown) =>
  Array.isArray(rows) ? written(tableOf(source, id).rebuild(rows)) : rows

const screenMoveKey = (at: string, value: unknown, seen: Set<object> = new Set()): void => {
  if (typeof value === 'string') {
    if (hasNul(value)) throw unportable(at)
    return
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Refusal('non-finite', at, `${value} in a set or list`)
    return
  }
  if (value === null || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  const held = screened(at, value)
  if (held !== value) {
    screenMoveKey(at, held, seen)
    return
  }
  if (value instanceof Set || Array.isArray(value) || isTable(value)) {
    for (const item of value) screenMoveKey(at, item, seen)
    return
  }
  if (isPlain(value)) {
    for (const key of Object.keys(value)) {
      screenMoveKey(at, (value as Record<string, unknown>)[key], seen)
    }
  }
}

export const move = (source: unknown, id: string, raw: unknown, index: unknown): unknown => {
  screenMoveKey('arr.move', raw)
  const at = screened('arr.move', index)
  if (typeof at === 'number' && !Number.isFinite(at))
    throw new Refusal('non-finite', 'arr.move', `index is ${at}`)
  if (typeof index === 'number') {
    if (Number.isInteger(index) && !Number.isSafeInteger(index)) {
      throw new Refusal('unsafe-integer', 'arr.move', `index ${index} is outside ±(2^53−1)`)
    }
    if (!Number.isInteger(index)) {
      throw ill('arr.move', 'an integer index', index)
    }
  }
  if (source === null) return null
  const list = tableOf(source, id)
  if (raw === null) return list
  if (typeof index !== 'number') {
    throw ill('arr.move', 'an integer index', index)
  }
  const { structured } = list
  let key = structured.encode(raw)
  if (key === undefined) {
    for (const row of list) {
      const candidate = structured.read(row)
      if (is(candidate, raw)) {
        key = structured.encode(candidate)
        break
      }
    }
  }
  return key === undefined ? list : list.move(key, index)
}

export const setAt = (
  source: unknown,
  id: string,
  index: unknown,
  row: unknown,
  holdRow?: (value: unknown, list: unknown, target: ReadonlyArray<string>) => unknown,
): unknown => {
  const finite = screened('arr.with', index)
  if (typeof finite === 'number' && !Number.isFinite(finite)) {
    throw new Refusal('non-finite', 'arr.with', `index is ${finite}`)
  }
  if (typeof index === 'number' && !Number.isInteger(index))
    throw ill('arr.with', 'an integer index', index)
  if (typeof index === 'number' && !Number.isSafeInteger(index)) {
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
  const nextRow = holdRow === undefined ? row : holdRow(row, list, [String(at)])
  return written(list.setAt(at, nextRow))
}
