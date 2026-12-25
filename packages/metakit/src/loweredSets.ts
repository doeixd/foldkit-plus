/**
 * How a page reads a set: as its canonical list, in the one order evaluation
 * sorts by (`nodeOrder.ts`). A printed module names `sets` only where a value
 * may hold one (`compileSets.ts`), so no other page carries the order.
 */
import { isPlain, isSetObject, type SetsRead, tableRows } from './loweredBase.js'
import { Refusal } from './loweredRefusal.js'
import { canonicalizeSet, isOrdered, MEMBERS_APART, UNORDERED_MEMBER } from './nodeOrder.js'
import {
  append,
  hasOwn,
  isArray,
  map,
  marks,
  type Marks,
  ownNames,
  ownSymbols,
  put,
  setItems,
} from './platform.js'
import { wellFormed } from './portable.js'
import { SAME_TEXT } from './termText.js'

const normalizeCanonical = (value: unknown, seen: Marks, apart: () => void): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (value === 0) return 0
  if (value === null || typeof value !== 'object' || seen.has(value)) return value
  if (isSetObject(value)) return canonicalSet(value, seen, apart)
  const rows = tableRows(value)
  if (rows !== undefined) {
    seen.add(value)
    const out = map(rows, row => normalizeCanonical(row, seen, apart))
    seen.delete(value)
    return out
  }
  if (isArray(value)) {
    seen.add(value)
    const out = map(value, item => normalizeCanonical(item, seen, apart))
    seen.delete(value)
    return out
  }
  if (!isPlain(value)) return value
  seen.add(value)
  const out: Record<string, unknown> = {}
  const keys = ownNames(value)
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!
    // Formed before members are told apart, as the text they hold is.
    const name = wellFormed(k)
    if (hasOwn(out, name)) throw new Refusal('unsupported', 'path', SAME_TEXT)
    put(out, name, normalizeCanonical((value as Record<string, unknown>)[k], seen, apart))
  }
  // What the record holds beside its value goes with it: its related rows.
  const symbols = ownSymbols(value)
  for (let i = 0; i < symbols.length; i++) {
    const s = symbols[i]!
    put(out, s, (value as Record<symbol, unknown>)[s])
  }
  seen.delete(value)
  return out
}

/** The canonical list of `set`, `apart` called where it holds one value twice with different related rows. */
const canonicalSet = (set: object, seen: Marks, apart: () => void): ReadonlyArray<unknown> => {
  seen.add(set)
  const raw = setItems(set)
  const items: Array<unknown> = []
  for (let i = 0; i < raw.length; i++) append(items, normalizeCanonical(raw[i], seen, apart))
  seen.delete(set)
  return canonicalizeSet(items, apart)
}

/** What the readers of a page are handed where a value may hold a set. */
export const sets: SetsRead = {
  list: set =>
    canonicalSet(set, marks(), () => {
      throw new Refusal('unsupported', 'path', MEMBERS_APART)
    }),
  apart: set => {
    let apart = false
    canonicalSet(set, marks(), () => {
      apart = true
    })
    return apart
  },
  membersApart: MEMBERS_APART,
  isOrdered,
  unordered: UNORDERED_MEMBER,
}
