/**
 * A structured key's text and reads (`keyText`, `keyRowOf`) and the
 * refusal of two rows holding one key (`distinctKeys`,
 * `duplicateKey`). It imports no Effect, so evaluation and the compiled
 * step's runtime (`@doeixd/metakit/lowered`) both call it, each making the
 * refusals in its own refusal class. A keyed list's copy and its checks call
 * it while a caller's value is being read, so it reads lists by index and
 * calls only the built-ins `platform.ts` captured at load
 * (`test/check-builtins.test.ts`). A key's text is its canonical JSON, written
 * here: Effect's encoder only says whether the Schema admits the key, so a
 * built-in replaced under it can refuse a key but never give two keys one text.
 */
import {
  add,
  append,
  asJson,
  asText,
  dataOf,
  freeze,
  listOf,
  ownKeys,
  objectProto,
  protoOf,
  isSafeInteger,
  hasOwn,
  isFiniteNumber,
  isArray,
  map,
  ownNames,
  put,
  same,
  type Scratch,
  scratch,
  seen,
  every,
} from './platform.js'
import type { SelectorShape } from './keySelection.js'

/** Capture a selector once, including the field pairs used again on a page rebuild. */
export const readSelectorShape = (v: unknown): SelectorShape | undefined => {
  if (typeof v !== 'object' || v === null) return undefined
  const proto: unknown = protoOf(v)
  if (proto !== null && proto !== objectProto) return undefined
  const keys = ownKeys(v)
  if (keys.length !== 1) return undefined
  const key = keys[0]!
  const value = dataOf(v, key)
  if (key === 'field') return typeof value === 'string' ? freeze({ field: value }) : undefined
  if (!isArray(value)) return undefined
  const length = dataOf(value, 'length')
  if (typeof length !== 'number' || !isSafeInteger(length) || length < 0) return undefined
  if (key === 'tuple') {
    const fields = scratch<string>()
    for (let at = 0; at < length; at++) {
      const field = dataOf(value, at)
      if (typeof field !== 'string') return undefined
      add(fields, field)
    }
    return freeze({ tuple: freeze(listOf(fields)) })
  }
  if (key !== 'struct') return undefined
  const pairs = scratch<readonly [string, string]>()
  for (let at = 0; at < length; at++) {
    const pair = dataOf(value, at)
    if (!isArray(pair) || dataOf(pair, 'length') !== 2) return undefined
    const name = dataOf(pair, 0)
    const field = dataOf(pair, 1)
    if (typeof name !== 'string' || typeof field !== 'string') return undefined
    add(pairs, freeze([name, field] as const))
  }
  return freeze({ struct: freeze(listOf(pairs)) })
}

export const fieldShape = (
  shape: SelectorShape,
): shape is Extract<SelectorShape, { readonly field: string }> => hasOwn(shape, 'field')

export const tupleShape = (
  shape: SelectorShape,
): shape is Extract<SelectorShape, { readonly tuple: ReadonlyArray<string> }> =>
  hasOwn(shape, 'tuple')

/** Source fields in selector order, independent of aliases in the key. */
export const selectorFields = (shape: SelectorShape): ReadonlyArray<string> => {
  if (fieldShape(shape)) return [shape.field]
  if (tupleShape(shape)) return shape.tuple
  return map(shape.struct, pair => pair[1])
}

/** A scalar field name can be byte-for-byte identical to a printed structured selector. */
export const sameSelector = (a: string | SelectorShape, b: string | SelectorShape): boolean => {
  if (typeof a === 'string' || typeof b === 'string') return a === b
  if (fieldShape(a) || fieldShape(b)) return fieldShape(a) && fieldShape(b) && a.field === b.field
  if (tupleShape(a) || tupleShape(b)) {
    return (
      tupleShape(a) &&
      tupleShape(b) &&
      a.tuple.length === b.tuple.length &&
      every(a.tuple, (name, at) => name === b.tuple[at])
    )
  }
  return (
    a.struct.length === b.struct.length &&
    every(a.struct, (pair, at) => pair[0] === b.struct[at]![0] && pair[1] === b.struct[at]![1])
  )
}

/** The refusal of two rows that would hold `key` on `field`, as its parts: each reader makes it in its own refusal class. */
export const duplicateKey = (
  field: string,
  key: unknown,
): { readonly reason: 'duplicate-key'; readonly at: 'keyed'; readonly detail: string } => ({
  reason: 'duplicate-key',
  at: 'keyed',
  detail: `two rows would hold the key ${typeof key === 'string' ? asJson(key) : asText(key)} on field "${field}"`,
})

/**
 * The key of each of `rows` in order, read by `keyOf`, compared as a keyed
 * list compares them (a key is a scalar `scalarKey` gave or a structured
 * key's text, so same-value is `eq.is`); the first key `refused` names, as
 * it is; or, where two rows read one key, the refusal of it on `field`.
 */
export const distinctKeys = <R>(
  field: string,
  rows: ArrayLike<unknown>,
  keyOf: (row: unknown) => unknown,
  refused: (key: unknown) => key is R,
): Scratch<unknown> | R | ReturnType<typeof duplicateKey> => {
  const keys = scratch<unknown>()
  const found = seen()
  for (let at = 0; at < rows.length; at++) {
    const key = keyOf(rows[at])
    if (refused(key)) return key
    if (found.has(key)) return duplicateKey(field, key)
    found.add(key)
    add(keys, key)
  }
  return keys
}

/** What a structured key reads and writes in a step. */
interface KeyRow {
  readonly read: (row: unknown) => unknown
  readonly rowKey: (row: unknown) => unknown
  readonly unchanged: (before: unknown, after: unknown) => boolean
  readonly encode: (value: unknown) => string | undefined
}

/** The row's own property `field`, read as a property (a getter on the row runs); undefined where it holds none. */
const ownField = (row: unknown, field: string): unknown =>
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

/** How deep a key may go: one that holds itself is no key, and its copy must end. */
const DEEPEST = 64

/**
 * `value`, a key a caller gives, read once: its lists and its plain records
 * made anew, so what is asked whether it is a key is what its text is
 * written of. Any other object is no key, and is given back for its refusal.
 */
export const ownKey = (value: unknown, depth = 0): unknown => {
  if (typeof value !== 'object' || value === null) return value
  if (depth > DEEPEST) return undefined
  if (isArray(value)) {
    const out: Array<unknown> = []
    const { length } = value
    for (let at = 0; at < length; at++) append(out, ownKey(value[at], depth + 1))
    return out
  }
  const proto: unknown = protoOf(value)
  if (proto !== objectProto && proto !== null) return value
  const names = ownNames(value)
  const out: Record<string, unknown> = {}
  for (let at = 0; at < names.length; at++)
    put(
      out,
      names[at]!,
      ownKey((value as Readonly<Record<string, unknown>>)[names[at]!], depth + 1),
    )
  return out
}

/** The text of a key `admits` takes, written of the reading it was asked of; undefined for any other. */
export const admittedText = (
  value: unknown,
  admits: (key: unknown) => boolean,
): string | undefined => {
  const key = ownKey(value)
  return admits(key) ? keyText(key) : undefined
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
  const read = selectorReader(shape)
  const encode = (value: unknown): string | undefined => admittedText(value, admits)
  return {
    read,
    rowKey: row => {
      const key = read(row)
      const encoded = encode(key)
      return encoded === undefined ? refuse(key) : encoded
    },
    unchanged: (before, after) =>
      every(names, field => same(ownField(before, field), ownField(after, field))),
    encode,
  }
}

/** How a row's key is read, chosen where the key is defined. */
export const selectorReader = (
  shape: SelectorShape,
  project?: (value: unknown) => unknown,
): ((row: unknown) => unknown) => {
  const readField =
    project === undefined
      ? ownField
      : (row: unknown, field: string) => project(ownField(row, field))
  if (fieldShape(shape)) {
    const { field } = shape
    return row => readField(row, field)
  }
  if (tupleShape(shape)) {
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
