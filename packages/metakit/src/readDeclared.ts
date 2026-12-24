import { Option } from 'effect'
import type { Copying } from './copyWalk.js'
import { heldAt } from './heldRead.js'
import type { Rows } from './node.js'
import { isRefusal, Refusal } from './nodeOps.js'
import { readValue } from './nodeText.js'
import { termText } from './termText.js'

/** A declared value's keys must be normalized before a Set orders and deduplicates its members. */
export const readDeclared = (value: unknown, reads?: Copying): unknown => {
  if (typeof value !== 'object' || value === null) return readValue(value)
  try {
    const normalized = termText(
      value,
      detail => {
        throw new Refusal({ reason: 'unsupported', at: 'path', detail })
      },
      reads?.reads?.shape,
    )
    return readValue(normalized)
  } catch (error) {
    return isRefusal(error)
      ? error
      : new Refusal({ reason: 'unsupported', at: 'path', detail: 'a value whose reading throws' })
  }
}

/** A fold source is lazy. Only rows that become the answer enter the term. */
export const readFoldResult = (
  rows: Rows,
  result: unknown,
  reads?: Copying,
  whole?: (part: unknown) => unknown,
): unknown => {
  const single = (rows.fold.id === 'find' || rows.fold.id === 'the') && Option.isNone(rows.value)
  if ((!single && rows.fold.id !== 'keep') || isRefusal(result)) return result
  const value = whole === undefined ? result : whole(result)
  if (isRefusal(value)) return value
  const leaf = single ? heldAt(value, 'storage', reads?.reads?.shape) : value
  return isRefusal(leaf) ? leaf : readDeclared(leaf, reads)
}
