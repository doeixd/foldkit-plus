/** A field's value as a store holds it, whichever kind of column that is. */
import { Option } from 'effect'
import { Node } from '@doeixd/metakit'
import { put } from './record.js'

/** Whether `value` is a record made of its keys alone: a `Date` or a typed array is a value of its own. */
const isPlain = (value: object): value is Readonly<Record<string, unknown>> => {
  const made: object | null = Object.getPrototypeOf(value)
  return made === null || Object.getPrototypeOf(made) === null
}

/**
 * `value`, encoded, as every store holds its text: half of a surrogate pair is
 * U+FFFD (`Node.wellFormed`), at any depth and in a key too. A text column's
 * driver makes it so; a JSON column would keep the half on SQLite and on a
 * Postgres `json`, and refuse the row on `jsonb`. None where two keys of one
 * record become the same text: a store would hold one of the two values. A
 * value holding no half is given back as it is.
 */
export const heldValue = (value: unknown): Option.Option<unknown> => {
  if (typeof value === 'string') return Option.some(Node.wellFormed(value))
  if (Array.isArray(value)) {
    const items = Option.all(value.map(heldValue))
    return Option.map(items, items =>
      items.every((item, at) => item === value[at]) ? value : items,
    )
  }
  if (typeof value !== 'object' || value === null || !isPlain(value)) return Option.some(value)
  const held: Record<string, unknown> = {}
  let same = true
  for (const [key, given] of Object.entries(value)) {
    const name = Node.wellFormed(key)
    const item = heldValue(given)
    if (Option.isNone(item) || Object.hasOwn(held, name)) return Option.none()
    same &&= name === key && item.value === given
    put(held, name, item.value)
  }
  return Option.some(same ? value : held)
}
