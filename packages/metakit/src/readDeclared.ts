import type { Copying } from './copyWalk.js'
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
