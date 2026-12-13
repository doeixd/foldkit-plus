/**
 * The folds a lowering writes as loops, each with its body as a function of
 * one row, and the keyed list a page holds as the table `Keyed` is held in
 * (`keyedTable.ts`): a row found, replaced, added or dropped by its key in
 * O(log n), and a write refused where two rows would hold one key, as `Keyed`
 * refuses it.
 */
import {
  appended,
  entryAt,
  isTable,
  KeyedTable,
  ordOf,
  partsOf,
  removedAt,
  replacedAt,
  rowAt,
} from './keyedTable.js'
import { ABSENT, ill, keyFrom, Refusal, refusalOf, rowKey } from './loweredBase.js'
import { append, elementOf } from './loweredOps.js'
import { setTableBuilder } from './loweredTable.js'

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

/** How a table reads a row's key: by its field, or by the declaration a `Key.by` list was made with. */
type KeyedBy = Pick<KeyedTable, 'keyField' | 'structured'>

/**
 * The key of a row about to be written, as `list` holds it: a `Key.by` list's
 * read by its declaration, as `Keyed` reads it, never by the field its key
 * text names. Refused for a row that is no record or holds no key a row may hold.
 */
const writtenKey = (row: unknown, list: KeyedBy): unknown => {
  if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
  if (list.structured !== undefined) {
    const key = list.structured.rowKey(row)
    if (typeof key !== 'string') throw ill('keyed', 'a key admitted by Key.by', row)
    return key
  }
  const key = rowKey(row, list.keyField)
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
  const next = writtenKey(row, list)
  if (next !== key && ordOf(list, next) !== undefined) throw duplicate(list.keyField, next)
  return new KeyedTable(list.keyField, ...replacedAt(list, ord, key, next, row), list.structured)
}

/** The keyed `list` without the row at `key`. */
export const remove = (list: KeyedTable, key: unknown): KeyedTable => {
  const ord = ordOf(list, key)
  return ord === undefined
    ? list
    : new KeyedTable(list.keyField, ...removedAt(list, ord, key), list.structured)
}

/** `arr.append` on a list that may be a keyed table: there refused where a row holds the new row's key. */
export const appendKeyed = (list: unknown, ...rest: ReadonlyArray<unknown>): unknown => {
  if (!isTable(list)) return append(list, ...rest)
  const row = elementOf(rest)
  const key = writtenKey(row, list)
  if (ordOf(list, key) !== undefined) throw duplicate(list.keyField, key)
  return new KeyedTable(list.keyField, ...appended(list, key, row), list.structured)
}

/**
 * What a fold that writes rows gives over `list`: where `list` is a keyed
 * table, the rows held by its key (refused where two hold one), as a held
 * list rebuilds them; the rows themselves otherwise.
 */
export const rekeyed = (list: unknown, rows: unknown): unknown =>
  isTable(list) && Array.isArray(rows) ? buildKeyed(list, rows) : rows

/**
 * Where a written value holds keyed lists or plain `Option`s, as `writeHolds.ts`
 * plans it and a lowering prints it: an `Option`, a `Keyed` list (with optional
 * row plan), an `Array`/tuple, a record's `Fields` (including index signatures),
 * a tagged union's `Variants`, a `ByVariant` dispatch against state, or a `Union`.
 */
export type Plan =
  | { readonly _tag: 'Option'; readonly inner?: Plan | undefined }
  | { readonly _tag: 'Keyed'; readonly field: string; readonly row?: Plan | undefined }
  | {
      readonly _tag: 'Array'
      readonly elements?: ReadonlyArray<Plan | null> | undefined
      readonly rest?: Plan | undefined
    }
  | {
      readonly _tag: 'Fields'
      readonly fields: ReadonlyArray<readonly [string, Plan]>
      readonly rest?: Plan | undefined
      readonly known?: ReadonlyArray<string> | undefined
    }
  | {
      readonly _tag: 'Variants'
      readonly tag: string
      readonly members: ReadonlyArray<readonly [unknown, Plan]>
    }
  | {
      readonly _tag: 'ByVariant'
      readonly at: ReadonlyArray<string>
      readonly tag: string
      readonly members: ReadonlyArray<readonly [unknown, Plan]>
    }
  | { readonly _tag: 'Union'; readonly members: ReadonlyArray<Plan> }

const ARRAY_INDEX = /^(0|[1-9]\d*)$/
const OPT_TAG = '_tag'

type PlainOption = { readonly _tag: 'None' } | { readonly _tag: 'Some'; readonly value: unknown }

const isPlainOpt = (value: unknown): value is PlainOption => {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || isTable(value)) {
    return false
  }
  const record = value as Readonly<Record<string, unknown>>
  const tag = Object.hasOwn(record, OPT_TAG) ? record[OPT_TAG] : undefined
  const keys = Object.keys(record)
  switch (tag) {
    case 'None':
      return keys.length === 1
    case 'Some':
      return Object.hasOwn(record, 'value') && keys.length === 2
    default:
      return false
  }
}

const optInnerOrNull = (opt: PlainOption): unknown => {
  switch (opt._tag) {
    case 'None':
      return null
    case 'Some':
      return opt.value
  }
}

const unwrapOpt = (value: unknown): unknown => (isPlainOpt(value) ? optInnerOrNull(value) : value)

const readSlot = (state: unknown, path: ReadonlyArray<string>): unknown => {
  let current = state
  for (const segment of path) {
    if (isTable(current)) {
      if (!ARRAY_INDEX.test(segment)) return ABSENT
      const at = Number(segment)
      if (at >= current.size) return ABSENT
      current = entryAt(current, at)[2]
      continue
    }
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment)) {
      return ABSENT
    }
    current = (current as Readonly<Record<string, unknown>>)[segment]
  }
  return current
}

const setOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    })
  } else {
    target[key] = value
  }
}

const buildKeyed = (by: KeyedBy, rows: ReadonlyArray<unknown>): KeyedTable => {
  setTableBuilder(tableByField)
  const keys: Array<unknown> = []
  const seen = new Set<unknown>()
  for (const row of rows) {
    const key = writtenKey(row, by)
    if (seen.has(key)) throw duplicate(by.keyField, key)
    seen.add(key)
    keys.push(key)
  }
  return new KeyedTable(by.keyField, ...partsOf(keys, rows), by.structured)
}

/** A table of `rows` by the plain field `keyField`, as the lowered check builds one in place of a table of another copy of the package; undefined where a row holds no key a row may hold, or two hold one. */
const tableByField = (keyField: string, rows: ReadonlyArray<unknown>): KeyedTable | undefined => {
  try {
    return buildKeyed({ keyField }, rows)
  } catch (error) {
    if (error instanceof Refusal) return undefined
    throw error
  }
}

const holdAt = (
  value: unknown,
  plan: Plan,
  previous: unknown,
  state: unknown,
  atTargetRoot: boolean,
  absent: boolean,
): unknown => {
  switch (plan._tag) {
    case 'Option': {
      if (atTargetRoot && absent && value === null) return null
      if (value === undefined) return undefined
      const prevIsOpt = isPlainOpt(previous)
      const prevInner = prevIsOpt ? optInnerOrNull(previous) : undefined
      if (value === null) {
        return prevIsOpt && prevInner === null ? previous : { _tag: 'None' }
      }
      const valueIsOpt = isPlainOpt(value)
      const raw = valueIsOpt ? optInnerOrNull(value) : value
      if (raw === null) {
        return prevIsOpt && prevInner === null ? previous : valueIsOpt ? value : { _tag: 'None' }
      }
      const kept =
        plan.inner === undefined
          ? raw
          : holdAt(raw, plan.inner, prevInner === null ? undefined : prevInner, state, false, false)
      if (prevIsOpt && prevInner !== null && Object.is(prevInner, kept)) return previous
      if (valueIsOpt && Object.is(raw, kept)) return value
      return { _tag: 'Some', value: kept }
    }
    case 'Keyed': {
      const alreadyKeyed =
        isTable(value) && value.keyField === plan.field && value.structured === undefined
      if (alreadyKeyed && plan.row === undefined) return value
      const holdRows = (
        rows: ReadonlyArray<unknown>,
      ): { readonly rows: ReadonlyArray<unknown>; readonly changed: boolean } => {
        if (plan.row === undefined) return { rows, changed: false }
        const prevRaw = unwrapOpt(previous)
        const prevTable = isTable(prevRaw) ? prevRaw : undefined
        const prevRows =
          prevTable !== undefined
            ? prevTable.toArray()
            : Array.isArray(prevRaw)
              ? prevRaw
              : undefined
        let next: Array<unknown> | undefined
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i]
          let prevRow: unknown = prevRows?.[i]
          if (
            prevTable !== undefined &&
            prevTable.structured === undefined &&
            row !== null &&
            typeof row === 'object' &&
            Object.hasOwn(row, plan.field)
          ) {
            const k = keyOf((row as Readonly<Record<string, unknown>>)[plan.field])
            const ord = k === undefined ? undefined : ordOf(prevTable, k)
            if (ord !== undefined) prevRow = rowAt(prevTable, ord)
          }
          const kept = holdAt(row, plan.row, prevRow, state, false, false)
          if (Object.is(kept, row)) continue
          next ??= rows.slice()
          next[i] = kept
        }
        return next === undefined ? { rows, changed: false } : { rows: next, changed: true }
      }
      // A plan names a plain key field: a `Key.by` list's plan is refused where it is printed.
      const by = { keyField: plan.field }
      if (alreadyKeyed) {
        const held = holdRows(value.toArray())
        return held.changed ? buildKeyed(by, held.rows) : value
      }
      const source = isTable(value) ? value.toArray() : Array.isArray(value) ? value : undefined
      if (source === undefined) return value
      const held = holdRows(source)
      return buildKeyed(by, held.rows)
    }
    case 'Array': {
      if (!Array.isArray(value)) return value
      const prevRaw = unwrapOpt(previous)
      const prevArr = Array.isArray(prevRaw) ? prevRaw : undefined
      let next: Array<unknown> | undefined
      for (let i = 0; i < value.length; i++) {
        const slot =
          plan.elements !== undefined && i < plan.elements.length ? plan.elements[i] : plan.rest
        if (slot === undefined || slot === null) continue
        const kept = holdAt(value[i], slot, prevArr?.[i], state, false, false)
        if (Object.is(kept, value[i])) continue
        next ??= value.slice()
        next[i] = kept
      }
      return next ?? value
    }
    case 'Fields': {
      if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        isTable(value) ||
        isPlainOpt(value)
      ) {
        return value
      }
      const record = value as Readonly<Record<string, unknown>>
      const prevRaw = unwrapOpt(previous)
      const prevRec =
        prevRaw !== null && typeof prevRaw === 'object'
          ? (prevRaw as Readonly<Record<string, unknown>>)
          : undefined
      let next: Record<string, unknown> | undefined
      for (const [field, inner] of plan.fields) {
        if (!Object.hasOwn(record, field)) continue
        const prevField =
          prevRec !== undefined && Object.hasOwn(prevRec, field) ? prevRec[field] : undefined
        const kept = holdAt(record[field], inner, prevField, state, false, false)
        if (Object.is(kept, record[field])) continue
        next ??= { ...record }
        setOwn(next, field, kept)
      }
      if (plan.rest !== undefined) {
        for (const key of Object.keys(record)) {
          if (plan.known !== undefined && plan.known.includes(key)) continue
          const prevField =
            prevRec !== undefined && Object.hasOwn(prevRec, key) ? prevRec[key] : undefined
          const kept = holdAt(record[key], plan.rest, prevField, state, false, false)
          if (Object.is(kept, record[key])) continue
          next ??= { ...record }
          setOwn(next, key, kept)
        }
      }
      return next ?? record
    }
    case 'Variants': {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
      const tag = (value as Readonly<Record<string, unknown>>)[plan.tag]
      const member = plan.members.find(([each]) => Object.is(each, tag))
      if (member === undefined) return value
      const prevRaw = unwrapOpt(previous)
      const samePrev =
        prevRaw !== null &&
        typeof prevRaw === 'object' &&
        Object.is((prevRaw as Readonly<Record<string, unknown>>)[plan.tag], tag)
          ? prevRaw
          : undefined
      return holdAt(value, member[1], samePrev, state, false, false)
    }
    case 'ByVariant': {
      const union = readSlot(state, plan.at)
      if (
        union === ABSENT ||
        union === null ||
        typeof union !== 'object' ||
        !Object.hasOwn(union, plan.tag)
      ) {
        return value
      }
      const currentTag = (union as Readonly<Record<string, unknown>>)[plan.tag]
      const member = plan.members.find(([each]) => Object.is(each, currentTag))
      return member === undefined
        ? value
        : holdAt(value, member[1], previous, state, atTargetRoot, absent)
    }
    case 'Union': {
      for (const member of plan.members) {
        const next = holdAt(value, member, previous, state, atTargetRoot, absent)
        if (!Object.is(next, value)) return next
      }
      return value
    }
  }
}

/** `value` with each keyed list and `Option` of `plan` held in its page shape, as `Transition.step` holds it. */
export const hold = (
  value: unknown,
  plan: Plan,
  state?: unknown,
  target?: ReadonlyArray<string>,
): unknown => {
  if (value === ABSENT) return ABSENT
  const slot = target === undefined ? ABSENT : readSlot(state, target)
  return holdAt(
    value,
    plan,
    slot === ABSENT ? undefined : slot,
    state,
    target !== undefined,
    slot === ABSENT,
  )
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
  buildKeyed({ keyField: field }, rows) as KeyedTable<Row, K>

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
