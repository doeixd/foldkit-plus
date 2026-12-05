/**
 * The folds a lowering writes as loops, each with its body as a function of
 * one row, and the keyed list a page holds as an array: its rows found by
 * key through an index kept beside the array, and its writes refused where
 * two rows would hold one key, as `Keyed` refuses them.
 */
import { ABSENT, equalityRefusal, ill, Refusal, refusalOf, wellFormed } from './loweredBase.js'
import { elementOf } from './loweredOps.js'

/** The rows of a fold's source: null gives null, and anything but a list is refused. */
export const rows = (id: string, source: unknown): ReadonlyArray<unknown> | null => {
  if (source === null || source === undefined) return null
  if (!Array.isArray(source)) throw ill(`rows.${id}`, 'a list', source)
  return source
}

const passes = (where: (row: unknown) => unknown, row: unknown): boolean => where(row) === true

const quantify = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
  decisive: boolean,
): boolean | null => {
  if (elements === null) return null
  let refused: Refusal | undefined
  for (const row of elements) {
    try {
      if (passes(where, row) === decisive) return decisive
    } catch (error) {
      refused ??= refusalOf(error)
    }
  }
  if (refused !== undefined) throw refused
  return !decisive
}

/** `any`: true once a row passes, whatever another refused. */
export const any = (elements: ReadonlyArray<unknown> | null, where: (row: unknown) => unknown) =>
  quantify(elements, where, true)
/** `every`: false once a row fails, whatever another refused. */
export const every = (elements: ReadonlyArray<unknown> | null, where: (row: unknown) => unknown) =>
  quantify(elements, where, false)

/** `count`: how many rows pass; refused at the first refused test. */
export const count = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
): number | null => {
  if (elements === null) return null
  let total = 0
  for (const row of elements) if (passes(where, row)) total++
  return total
}

/** `find`: the first row that passes, or its value; null where none does. */
export const find = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
  value?: (row: unknown) => unknown,
): unknown => {
  if (elements === null) return null
  for (const row of elements)
    if (passes(where, row)) {
      const found = value === undefined ? row : value(row)
      return found === undefined ? null : found
    }
  return null
}

/** `keep`: the rows that pass, or the list given where every row does. */
export const keep = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
): ReadonlyArray<unknown> | null => {
  if (elements === null) return null
  const kept = elements.filter(row => passes(where, row))
  return kept.length === elements.length ? elements : kept
}

/**
 * `row` with each of `fields` set to `values`, as a patch writes it: null onto
 * an absent field leaves it absent, `ABSENT` deletes the field, and a row no
 * value changes is returned as it was.
 */
const writeFields = (
  row: Readonly<Record<string, unknown>>,
  fields: ReadonlyArray<string>,
  values: ReadonlyArray<unknown>,
): Readonly<Record<string, unknown>> => {
  let next: Record<string, unknown> | undefined
  fields.forEach((field, index) => {
    const value = values[index] === undefined ? null : values[index]
    const owned = Object.hasOwn(row, field)
    if (!owned && (value === null || value === ABSENT)) return
    if (value === ABSENT) {
      next ??= { ...row }
      delete next[field]
      return
    }
    if (Object.is(owned ? row[field] : undefined, value)) return
    next ??= { ...row }
    next[field] = value
  })
  return next ?? row
}

const patchRow = (
  id: string,
  row: unknown,
  fields: ReadonlyArray<string>,
  set: (row: unknown) => ReadonlyArray<unknown>,
): unknown => {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) throw ill(id, 'a record', row)
  return writeFields(row as Readonly<Record<string, unknown>>, fields, set(row))
}

/** `patch`: each row that passes with `fields` set to what `set` gives for it; the list given where none changes. */
export const patch = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
  fields: ReadonlyArray<string>,
  set: (row: unknown) => ReadonlyArray<unknown>,
): ReadonlyArray<unknown> | null => {
  if (elements === null) return null
  let changed = false
  const out = elements.map(row => {
    if (!passes(where, row)) return row
    const next = patchRow('rows.patch', row, fields, set)
    changed ||= next !== row
    return next
  })
  return changed ? out : elements
}

// Keyed lists -----------------------------------------------------------

/** A key as a keyed list compares it, or the refusal of one no row may hold; null for null. */
const keyFrom = (raw: unknown): unknown => {
  if (raw === undefined || raw === null) return null
  const refused = equalityRefusal('keyed', raw)
  if (refused !== undefined) return refused
  if (typeof raw === 'string') return wellFormed(raw)
  if (typeof raw === 'number') return raw + 0
  if (typeof raw === 'boolean') return raw
  return ill('keyed', 'a scalar key', raw)
}

const rowKey = (row: unknown, field: string): unknown =>
  keyFrom(
    row !== null && typeof row === 'object' && Object.hasOwn(row, field)
      ? (row as Record<string, unknown>)[field]
      : undefined,
  )

/** `value` as a key a row may hold, or undefined for null, NaN, text holding a NUL or anything but a scalar. */
export const keyOf = (value: unknown): unknown => {
  const key = keyFrom(value)
  return key === null || key instanceof Refusal ? undefined : key
}

const duplicate = (field: string, key: unknown): Refusal =>
  new Refusal(
    'duplicate-key',
    'keyed',
    `two rows would hold the key ${typeof key === 'string' ? JSON.stringify(key) : String(key)} on field "${field}"`,
  )

/**
 * Where each key sits in a list, kept beside the list for as long as it
 * lives. A list that appends to or patches another shares its map: a key's
 * place is read back from the row there, so a map shared by two lists that
 * went different ways is noticed, and the list's own map is made again.
 */
const indexes = new WeakMap<ReadonlyArray<unknown>, Map<unknown, number>>() // state: each list's index, made once; a list never changes

const indexOf = (
  list: ReadonlyArray<unknown>,
  field: string,
  fresh = false,
): Map<unknown, number> => {
  let index = fresh ? undefined : indexes.get(list)
  if (index === undefined) {
    index = new Map()
    list.forEach((row, place) => index!.set(rowKey(row, field), place))
    indexes.set(list, index)
  }
  return index
}

/** The place of the row whose key is `key`, or -1. */
const placeOf = (list: ReadonlyArray<unknown>, field: string, key: unknown): number => {
  const place = indexOf(list, field).get(key)
  if (place === undefined) return -1
  if (place < list.length && Object.is(rowKey(list[place], field), key)) return place
  const own = indexOf(list, field, true).get(key)
  return own === undefined ? -1 : own
}

/** The rows of a keyed list a fold's pinned test can pass: the one whose key is `key`, or none. */
export const pinned = (
  list: ReadonlyArray<unknown>,
  field: string,
  key: unknown,
): ReadonlyArray<unknown> => {
  const place = placeOf(list, field, key)
  return place === -1 ? [] : [list[place]]
}

/** The keyed `list` with its row at `key` replaced by `row`; refused where `row` takes another row's key. */
export const replace = (
  list: ReadonlyArray<unknown>,
  field: string,
  key: unknown,
  row: unknown,
): ReadonlyArray<unknown> => {
  const place = placeOf(list, field, key)
  if (place === -1 || Object.is(list[place], row)) return list
  if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
  const next = rowKey(row, field)
  if (next instanceof Refusal) throw next
  const out = list.slice()
  out[place] = row
  if (Object.is(next, key)) {
    indexes.set(out, indexOf(list, field))
    return out
  }
  if (placeOf(list, field, next) !== -1) throw duplicate(field, next)
  return out
}

/** The keyed `list` without the row at `key`. */
export const remove = (
  list: ReadonlyArray<unknown>,
  field: string,
  key: unknown,
): ReadonlyArray<unknown> => {
  const place = placeOf(list, field, key)
  return place === -1 ? list : [...list.slice(0, place), ...list.slice(place + 1)]
}

/** `arr.append` on a keyed list: refused where a row holds the new row's key. */
export const appendKeyed = (
  list: unknown,
  field: string,
  ...rest: ReadonlyArray<unknown>
): unknown => {
  if (list === null) return null
  if (!Array.isArray(list)) throw ill('arr.append', 'an array', list)
  const row = elementOf(rest)
  if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
  const key = rowKey(row, field)
  if (key instanceof Refusal) throw key
  const index = indexOf(list, field)
  if (placeOf(list, field, key) !== -1) throw duplicate(field, key)
  const out = [...list, row]
  index.set(key, list.length)
  indexes.set(out, index)
  return out
}

/** `rows` held as a keyed list: refused where one is no record, holds no key a row may hold, or takes another's. */
export const rebuild = (rows: unknown, field: string): unknown => {
  if (!Array.isArray(rows)) return rows
  const index = new Map<unknown, number>()
  rows.forEach((row, place) => {
    const key =
      row === null || typeof row !== 'object' ? ill('keyed', 'a record', row) : rowKey(row, field)
    if (key instanceof Refusal) throw key
    if (index.has(key)) throw duplicate(field, key)
    index.set(key, place)
  })
  indexes.set(rows, index)
  return rows
}
