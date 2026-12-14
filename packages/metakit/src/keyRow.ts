/**
 * The functions a structured key (`Key.by`) carries into a step: reading a
 * row's key, its text, and whether a write left it. A keyed list's copy and
 * its checks call them while a caller's value is being read, so they read
 * lists by index and call only the built-ins `platform.ts` captured at load
 * (`test/check-builtins.test.ts`). A key's text is its canonical JSON, written
 * here: Effect's encoder only says whether the Schema admits the key, so a
 * built-in replaced under it can refuse a key but never give two keys one text.
 */
import {
  asJson,
  hasOwn,
  isFiniteNumber,
  isArray,
  map,
  ownNames,
  put,
  same,
  every,
} from './platform.js'
import type { SelectorShape } from './keySelection.js'

/** What a structured key reads and writes in a step. */
export interface KeyRow {
  readonly read: (row: unknown) => unknown
  readonly rowKey: (row: unknown) => unknown
  readonly unchanged: (before: unknown, after: unknown) => boolean
  readonly encode: (value: unknown) => string | undefined
}

/** The row's own property `field`, read as a property (a getter on the row runs); undefined where it holds none. */
const readField = (row: unknown, field: string): unknown =>
  typeof row === 'object' && row !== null && hasOwn(row, field)
    ? (row as Readonly<Record<string, unknown>>)[field]
    : undefined

/** `keys` in code-unit order, as canonical JSON orders an object's keys. */
const sorted = (keys: ReadonlyArray<string>): ReadonlyArray<string> => {
  const out = map(keys, key => key) as Array<string>
  for (let at = 1; at < out.length; at++) {
    const key = out[at]!
    let to = at
    for (; to > 0 && out[to - 1]! > key; to--) out[to] = out[to - 1]!
    out[to] = key
  }
  return out
}

/**
 * The canonical JSON of a key Effect admitted: text and booleans as JSON
 * writes them, a number with `-0` as `0`, a tuple in order and a struct's
 * fields by code unit; undefined for a value that is none of these.
 */
export const keyText = (value: unknown): string | undefined => {
  if (typeof value === 'string' || typeof value === 'boolean') return asJson(value)
  if (typeof value === 'number') return isFiniteNumber(value) ? asJson(value + 0) : undefined
  if (typeof value !== 'object' || value === null) return undefined
  if (isArray(value)) {
    let out = '['
    for (let at = 0; at < value.length; at++) {
      const part = keyText(value[at])
      if (part === undefined) return undefined
      out += at === 0 ? part : `,${part}`
    }
    return `${out}]`
  }
  const record = value as Readonly<Record<string, unknown>>
  const keys = sorted(ownNames(record))
  let out = '{'
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    const part = keyText(record[key])
    if (part === undefined) return undefined
    out += `${at === 0 ? '' : ','}${asJson(key)}:${part}`
  }
  return `${out}}`
}

/**
 * A structured key's step functions for `shape` over the row fields `names`:
 * `admits` asks the key's Schema whether it admits a key (Effect's encoder),
 * and `refuse` gives the refusal of a key it does not.
 */
export const keyRowOf = (
  shape: SelectorShape,
  names: ReadonlyArray<string>,
  admits: (value: unknown) => boolean,
  refuse: (key: unknown) => unknown,
): KeyRow => {
  const read = readerOf(shape)
  const encode = (value: unknown): string | undefined =>
    admits(value) ? keyText(value) : undefined
  return {
    read,
    rowKey: row => {
      const key = read(row)
      const encoded = encode(key)
      return encoded === undefined ? refuse(key) : encoded
    },
    unchanged: (before, after) =>
      every(names, field => same(readField(before, field), readField(after, field))),
    encode,
  }
}

/** How a row's key is read, chosen where the key is defined. */
const readerOf = (shape: SelectorShape): ((row: unknown) => unknown) => {
  // at definition: the shape `Key.by` made
  if ('field' in shape) {
    const { field } = shape
    return row => readField(row, field)
  }
  // at definition: the shape `Key.by` made
  if ('tuple' in shape) {
    const { tuple } = shape
    return row => map(tuple, field => readField(row, field))
  }
  const { struct } = shape
  return row => {
    const out: Record<string, unknown> = {}
    for (let at = 0; at < struct.length; at++)
      put(out, struct[at]![0], readField(row, struct[at]![1]))
    return out
  }
}
