import { isRefusal } from './nodeOps.js'
import { readValue } from './nodeText.js'
import { withTextRead } from './heldText.js'
import type { OwnShape } from './plainOption.js'

/** A declared value's keys must be normalized before a Set orders and deduplicates its members. */
export const readDeclared = (value: unknown, shape?: OwnShape): unknown => {
  if (typeof value !== 'object' || value === null) return readValue(value)
  const held = withTextRead(value, shape)
  return isRefusal(held) ? held : readValue(held)
}
