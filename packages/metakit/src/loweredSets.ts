/**
 * How a page reads a set: as its canonical list, in the one order evaluation
 * sorts by (`nodeOrder.ts`). A printed module names `sets` only where a value
 * may hold one (`compileSets.ts`), so no other page carries the order.
 */
import { isPlain, isSetObject, type SetsRead, tableRows } from './loweredBase.js'
import { canonicalizeSet, isOrdered, UNORDERED_MEMBER } from './nodeOrder.js'
import { append, isArray, map, marks, type Marks, ownNames, put, setItems } from './platform.js'
import { wellFormed } from './portable.js'

const normalizeCanonical = (value: unknown, seen: Marks): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (value === 0) return 0
  if (value === null || typeof value !== 'object' || seen.has(value)) return value
  if (isSetObject(value)) return canonicalSet(value, seen)
  const rows = tableRows(value)
  if (rows !== undefined) {
    seen.add(value)
    const out = map(rows, row => normalizeCanonical(row, seen))
    seen.delete(value)
    return out
  }
  if (isArray(value)) {
    seen.add(value)
    const out = map(value, item => normalizeCanonical(item, seen))
    seen.delete(value)
    return out
  }
  if (!isPlain(value)) return value
  seen.add(value)
  const out: Record<string, unknown> = {}
  const keys = ownNames(value)
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!
    put(out, k, normalizeCanonical((value as Record<string, unknown>)[k], seen))
  }
  seen.delete(value)
  return out
}

const canonicalSet = (set: object, seen: Marks = marks()): ReadonlyArray<unknown> => {
  seen.add(set)
  const raw = setItems(set)
  const items: Array<unknown> = []
  for (let i = 0; i < raw.length; i++) append(items, normalizeCanonical(raw[i], seen))
  seen.delete(set)
  return canonicalizeSet(items)
}

/** What the readers of a page are handed where a value may hold a set. */
export const sets: SetsRead = {
  list: set => canonicalSet(set),
  isOrdered,
  unordered: UNORDERED_MEMBER,
}
