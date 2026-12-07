/**
 * The folds a lowering writes as loops, each with its body as a function of
 * one row, and the keyed list a page holds as the table `Keyed` is held in
 * (`keyedTable.ts`): a row found, replaced, added or dropped by its key in
 * O(log n), and a write refused where two rows would hold one key, as `Keyed`
 * refuses it.
 */
import {
  appended,
  isTable,
  KeyedTable,
  ordOf,
  partsOf,
  removedAt,
  replacedAt,
  rowAt,
} from './keyedTable.js'
import { ABSENT, equalityRefusal, ill, Refusal, refusalOf, wellFormed } from './loweredBase.js'
import { append, elementOf } from './loweredOps.js'

/** The rows of a fold's source: null gives null, and anything but a list is refused. */
export const rows = (id: string, source: unknown): ReadonlyArray<unknown> | null => {
  if (source === null || source === undefined) return null
  if (!Array.isArray(source)) throw ill(`rows.${id}`, 'a list', source)
  return source
}

/** The rows of a fold's source the state declares a keyed list: a keyed table's in order, as `rows` reads any other. */
export const keyedRows = (id: string, source: unknown): ReadonlyArray<unknown> | null =>
  isTable(source) ? source.toArray() : rows(id, source)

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

/** The key of a row about to be written, or the refusal of a row that is no record or holds no key a row may hold. */
const writtenKey = (row: unknown, field: string): unknown => {
  if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
  const key = rowKey(row, field)
  if (key instanceof Refusal) throw key
  return key
}

/** The rows of a keyed table a fold's pinned test can pass: the one whose key is `key`, or none. */
export const pinned = (list: KeyedTable, key: unknown): ReadonlyArray<unknown> => {
  const ord = ordOf(list, key)
  return ord === undefined ? [] : [rowAt(list, ord)]
}

/** The keyed `list` with its row at `key` replaced by `row`; refused where `row` takes another row's key. */
export const replace = (list: KeyedTable, key: unknown, row: unknown): KeyedTable => {
  const ord = ordOf(list, key)
  if (ord === undefined || Object.is(rowAt(list, ord), row)) return list
  const next = writtenKey(row, list.keyField)
  if (next !== key && ordOf(list, next) !== undefined) throw duplicate(list.keyField, next)
  return new KeyedTable(list.keyField, ...replacedAt(list, ord, key, next, row))
}

/** The keyed `list` without the row at `key`. */
export const remove = (list: KeyedTable, key: unknown): KeyedTable => {
  const ord = ordOf(list, key)
  return ord === undefined ? list : new KeyedTable(list.keyField, ...removedAt(list, ord, key))
}

/** `arr.append` on a list that may be a keyed table: there refused where a row holds the new row's key. */
export const appendKeyed = (list: unknown, ...rest: ReadonlyArray<unknown>): unknown => {
  if (!isTable(list)) return append(list, ...rest)
  const row = elementOf(rest)
  const key = writtenKey(row, list.keyField)
  if (ordOf(list, key) !== undefined) throw duplicate(list.keyField, key)
  return new KeyedTable(list.keyField, ...appended(list, key, row))
}

/**
 * What a fold that writes rows gives over `list`: where `list` is a keyed
 * table, the rows held by its key (refused where two hold one), as a held
 * list rebuilds them; the rows themselves otherwise.
 */
export const rekeyed = (list: unknown, rows: unknown): unknown =>
  isTable(list) && Array.isArray(rows) ? keyed(list.keyField, rows) : rows

/**
 * Where a written value holds keyed lists, as `writeHolds.ts` plans it and
 * a lowering prints it: one itself by its key field, some of its fields, or
 * the fields of each variant.
 */
export type Plan =
  | { readonly _tag: 'Keyed'; readonly field: string }
  | { readonly _tag: 'Fields'; readonly fields: ReadonlyArray<readonly [string, Plan]> }
  | {
      readonly _tag: 'Variants'
      readonly tag: string
      readonly members: ReadonlyArray<readonly [unknown, Plan]>
    }

const buildKeyed = (field: string, rows: ReadonlyArray<unknown>): KeyedTable => {
  const keys: Array<unknown> = []
  const seen = new Set<unknown>()
  for (const row of rows) {
    const key = writtenKey(row, field)
    if (seen.has(key)) throw duplicate(field, key)
    seen.add(key)
    keys.push(key)
  }
  return new KeyedTable(field, ...partsOf(keys, rows))
}

/** `value` with each array where `plan` says a keyed list is held as a keyed table, as `Transition.step` holds it. */
export const hold = (value: unknown, plan: Plan): unknown => {
  switch (plan._tag) {
    case 'Keyed':
      return Array.isArray(value)
        ? buildKeyed(plan.field, value)
        : isTable(value) && value.keyField !== plan.field
          ? buildKeyed(plan.field, value.toArray())
          : value
    case 'Fields': {
      if (value === null || typeof value !== 'object' || Array.isArray(value) || isTable(value))
        return value
      const record = value as Readonly<Record<string, unknown>>
      let next: Record<string, unknown> | undefined
      for (const [field, inner] of plan.fields) {
        if (!Object.hasOwn(record, field)) continue
        const kept = hold(record[field], inner)
        if (kept === record[field]) continue
        next ??= { ...record }
        next[field] = kept
      }
      return next ?? record
    }
    case 'Variants': {
      if (value === null || typeof value !== 'object') return value
      const tag = (value as Readonly<Record<string, unknown>>)[plan.tag]
      const member = plan.members.find(([each]) => Object.is(each, tag))
      return member === undefined ? value : hold(value, member[1])
    }
  }
}

/** The fields of `Row` a keyed table may be keyed by: text, a number, a boolean, or null (including optional fields). */
type ScalarKeyField<Row> = {
  readonly [F in keyof Row & string]: [Row[F]] extends [
    string | number | boolean | null | undefined,
  ]
    ? F
    : never
}[keyof Row & string]

/** What a non-scalar key field is told at `keyed`: the brand states the rule in words. */
type CheckScalarKey<Row, K extends keyof Row & string> = [K] extends [ScalarKeyField<Row>]
  ? unknown
  : { readonly 'keyed: a key must be text, a number, a boolean or null': never }

/**
 * The keyed table of `rows` in order, found by the field `field`, as a page
 * builds the state a lowered step takes: `keyed('id', lines)`. Throws the
 * `Refusal` of a row that is no record, of a key no row may hold (NaN, text
 * holding a NUL), or of a key two rows hold.
 */
export const keyed = <Row, K extends keyof Row & string>(
  field: K & CheckScalarKey<NoInfer<Row>, NoInfer<K>>,
  rows: ReadonlyArray<Row>,
): KeyedTable<Row, K> =>
  // cast: `buildKeyed` stores the given `Row`s under `field`
  buildKeyed(field, rows) as KeyedTable<Row, K>

/** The row of `table` whose key is `key`, or `null` where no row holds it. */
export const rowOf = <Row, K extends keyof Row & string>(
  table: KeyedTable<Row, K>,
  key: NoInfer<Row[K]>,
): Row | null => {
  const held = keyFrom(key)
  if (held instanceof Refusal) return null
  const ord = ordOf(table, held)
  // cast: the tree holds this table's rows, which are `Row`s
  return ord === undefined ? null : (rowAt(table, ord) as Row)
}
