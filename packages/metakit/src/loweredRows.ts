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
  type KeyedTable,
  ordOf,
  removedAt,
  replacedAt,
  rowAt,
  tableOf,
  tableOfRows,
} from './keyedTable.js'
import { ABSENT, refusalOf } from './loweredBase.js'
import { ill, isRefusal, Refusal } from './loweredRefusal.js'
import type { EffectOptions } from './loweredCopy.js'
import {
  type HoldAt,
  holdWith,
  type KeyedHolding,
  type KeyedPlan,
  type Plan,
  positioned,
  unwrapOpt,
} from './loweredHold.js'
import { duplicate, keyFrom, tableRowKey } from './loweredKey.js'
import { append, elementOf } from './loweredOps.js'
import {
  indexedByField,
  isPart,
  listAt,
  listRows,
  PARTIAL_LIST,
  readerOf,
  setTableBuilder,
} from './loweredTable.js'
import { type Before, heldBefore, NothingStood, valueBefore } from './placeBefore.js'
import {
  append as pushItem,
  every as everyItem,
  hasOwn,
  isArray,
  listOf,
  matches,
  put,
  same as objectIs,
} from './platform.js'

/** The rows of a fold's source: null gives null, and anything but a list is refused. */
export const rows = (id: string, source: unknown): ReadonlyArray<unknown> | null => {
  if (source === null || source === undefined) return null
  if (isPart(source)) throw new Refusal('unsupported', `rows.${id}`, PARTIAL_LIST)
  const items = listRows(source)
  if (items === undefined) throw ill(`rows.${id}`, 'a list', source)
  return items
}

/** Existing compiled pages use this name for a source declared keyed. */
export const keyedRows = rows

const passes = (where: (row: unknown) => unknown, row: unknown): boolean => where(row) === true

const quantify = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
  decisive: boolean,
): boolean | null => {
  if (elements === null) return null
  let refused: Refusal | undefined
  for (let i = 0; i < elements.length; i++) {
    try {
      if (passes(where, elements[i]) === decisive) return decisive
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
  for (let i = 0; i < elements.length; i++) if (passes(where, elements[i])) total++
  return total
}

/** `find`: the first row that passes, or its value; null where none does. */
export const find = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
  value?: (row: unknown) => unknown,
): unknown => {
  if (elements === null) return null
  for (let i = 0; i < elements.length; i++) {
    const row = elements[i]
    if (passes(where, row)) {
      const found = value === undefined ? row : value(row)
      return found === undefined ? null : found
    }
  }
  return null
}

/** `keep`: the rows that pass, or the list given where every row does. */
export const keep = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
): ReadonlyArray<unknown> | null => {
  if (elements === null) return null
  const kept: Array<unknown> = []
  for (let i = 0; i < elements.length; i++) {
    const row = elements[i]
    if (passes(where, row)) pushItem(kept, row)
  }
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
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]!
    const value = values[index]
    const owned = hasOwn(row, field)
    if (!owned && (value === null || value === ABSENT)) continue
    if (value === ABSENT) {
      next ??= { ...row }
      delete next[field]
      continue
    }
    if (owned && objectIs(row[field], value)) continue
    next ??= { ...row }
    put(next, field, value)
  }
  return next ?? row
}

const patchRow = (
  id: string,
  row: unknown,
  fields: ReadonlyArray<string>,
  set: (row: unknown) => ReadonlyArray<unknown>,
): unknown => {
  if (row === null || typeof row !== 'object' || isArray(row)) throw ill(id, 'a record', row)
  return writeFields(row as Readonly<Record<string, unknown>>, fields, set(row))
}

/**
 * `patch`: each row that passes with `fields` set to what `set` gives for
 * it; the list given where none changes. `kept`, where given, is handed
 * each row the patch changed, and throws to refuse it (`keptRow`).
 */
export const patch = (
  elements: ReadonlyArray<unknown> | null,
  where: (row: unknown) => unknown,
  fields: ReadonlyArray<string>,
  set: (row: unknown) => ReadonlyArray<unknown>,
  kept?: (row: unknown) => void,
): ReadonlyArray<unknown> | null => {
  if (elements === null) return null
  let changed = false
  const out: Array<unknown> = []
  for (let i = 0; i < elements.length; i++) {
    const row = elements[i]
    if (!passes(where, row)) {
      pushItem(out, row)
      continue
    }
    const next = patchRow('rows.patch', row, fields, set)
    if (next === row) {
      pushItem(out, row)
      continue
    }
    if (kept !== undefined) kept(next)
    changed = true
    pushItem(out, next)
  }
  return changed ? out : elements
}

// Keyed lists -----------------------------------------------------------

/** `value` as a key a row may hold, or undefined for null, NaN, text holding a NUL or anything but a scalar. */
export const keyOf = (value: unknown): unknown => {
  const key = keyFrom(value)
  return key === null || isRefusal(key) ? undefined : key
}

/** How a table reads a row's key: by its field, or by the declaration a `Key.by` list was made with. */
type KeyedBy = Pick<KeyedTable, 'keyField' | 'structured'>

/** The rows of a keyed table a fold's pinned test can pass: the one whose key is `key`, or none. */
export const pinned = (list: KeyedTable, key: unknown): ReadonlyArray<unknown> => {
  const ord = ordOf(list, key)
  return ord === undefined ? [] : [rowAt(list, ord)]
}

/** The keyed `list` with its row at `key` replaced by `row`; refused where `row` takes another row's key. */
export const replace = (list: KeyedTable, key: unknown, row: unknown): KeyedTable => {
  const ord = ordOf(list, key)
  if (ord === undefined || objectIs(rowAt(list, ord), row)) return list
  const next = tableRowKey(row, list)
  if (next !== key && ordOf(list, next) !== undefined) throw duplicate(list.keyField, next)
  return tableOf(list, replacedAt(list, ord, key, next, row))
}

/** The keyed `list` without the row at `key`. */
export const remove = (list: KeyedTable, key: unknown): KeyedTable => {
  const ord = ordOf(list, key)
  return ord === undefined ? list : tableOf(list, removedAt(list, ord, key))
}

/** `arr.append` on a list that may be a keyed table: there refused where a row holds the new row's key. */
export const appendKeyed = (list: unknown, ...rest: ReadonlyArray<unknown>): unknown => {
  const row = elementOf(rest)
  if (!isTable(list)) return append(list, row)
  const key = tableRowKey(row, list)
  if (ordOf(list, key) !== undefined) throw duplicate(list.keyField, key)
  return tableOf(list, appended(list, key, row))
}

/**
 * What a fold that writes rows gives over `list`: where `list` is a keyed
 * table, the rows held by its key (refused where two hold one), as a held
 * list rebuilds them; the rows themselves otherwise.
 */
export const rekeyed = (list: unknown, rows: unknown): unknown =>
  isTable(list) && isArray(rows) ? buildKeyed(list, rows) : rows

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

const buildKeyed = (by: KeyedBy, rows: ReadonlyArray<unknown>): KeyedTable => {
  setTableBuilder(tableByField)
  return tableOfRows(by, rows)
}

/** A table of `rows` by the plain field `keyField`, as the lowered check builds one in place of a table of another copy of the package; undefined where a row holds no key a row may hold, or two hold one. */
const tableByField = (keyField: string, rows: ReadonlyArray<unknown>): KeyedTable | undefined => {
  try {
    return buildKeyed({ keyField }, rows)
  } catch (error) {
    if (isRefusal(error)) return undefined
    throw error
  }
}

/** Whether `plan` rebuilds no held form and stores no absence, so a row it kept was held when written (`writeHolds.rowLocal`). */
const rowLocal = (plan: Plan | null | undefined): boolean => {
  if (plan === undefined || plan === null) return true
  switch (plan._tag) {
    case 'Absence':
      return plan.write === 'refused' && rowLocal(plan.inner)
    case 'Fields':
      return everyItem(plan.fields, entry => rowLocal(entry[1])) && rowLocal(plan.rest)
    case 'Array':
      return (
        (plan.elements === undefined || everyItem(plan.elements, rowLocal)) && rowLocal(plan.rest)
      )
    case 'Option':
    case 'Keyed':
    case 'Variants':
    case 'ByVariant':
    case 'Union':
      return false
  }
}

/** The row at the list position `segment` of `table`, or `ABSENT` where none is. */
const rowAtSegment = (table: KeyedTable, segment: string): unknown => {
  if (!matches(ARRAY_INDEX, segment)) return ABSENT
  const at = +segment
  if (at >= table.size) return ABSENT
  return listAt(table, at)
}

const previousIndex = (value: unknown, field: string): KeyedTable | undefined => {
  if (isTable(value) && indexedByField(value, field)) return value
  const rows = listRows(value)
  return rows === undefined ? undefined : tableByField(field, rows)
}

/** The row `table` holds under the key of `row`: what stood where that row is written, wherever either stands. */
const rowBefore = (table: KeyedTable | undefined, row: unknown): Before => {
  if (
    table === undefined ||
    row === null ||
    typeof row !== 'object' ||
    !hasOwn(row, table.keyField)
  ) {
    return NothingStood
  }
  const key = keyOf((row as Readonly<Record<string, unknown>>)[table.keyField])
  const ord = key === undefined ? undefined : ordOf(table, key)
  return ord === undefined ? NothingStood : heldBefore(rowAt(table, ord))
}

/** `value` held as the keyed list `plan` says: its rows by `plan.row`, the list as a table by its key field. */
const holdKeyedList = (
  value: unknown,
  plan: KeyedPlan,
  before: Before,
  state: unknown,
  holdAt: HoldAt,
  effect: EffectOptions | undefined,
): unknown => {
  const alreadyKeyed = isTable(value) && indexedByField(value, plan.field)
  if (alreadyKeyed && plan.row === undefined) return value
  // A row-local plan runs only at the rows the write changed (`writeHolds.rowLocal`); the list
  // is given back unless one of them comes back other than it went in.
  if (alreadyKeyed && rowLocal(plan.row)) {
    const reader = readerOf(value)
    const earlier = unwrapOpt(valueBefore(before), effect)
    const changed =
      reader === undefined || !isTable(earlier) || readerOf(earlier) === undefined
        ? undefined
        : reader.since(value, earlier)
    if (changed !== undefined && plan.row !== undefined) {
      let rowsKept = true
      for (let at = 0; at < changed.length && rowsKept; at++) {
        const row = changed[at]![1]
        rowsKept = objectIs(positioned(holdAt(row, plan.row, NothingStood, state)), row)
      }
      if (rowsKept) return value
    }
  }
  const holdRows = (
    rows: ReadonlyArray<unknown>,
  ): { readonly rows: ReadonlyArray<unknown>; readonly changed: boolean } => {
    if (plan.row === undefined) return { rows, changed: false }
    const earlier = unwrapOpt(valueBefore(before), effect)
    const table = previousIndex(earlier, plan.field)
    let next: Array<unknown> | undefined
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const kept = positioned(holdAt(row, plan.row, rowBefore(table, row), state))
      if (objectIs(kept, row)) continue
      next ??= listOf(rows)
      put(next, i, kept)
    }
    return next === undefined ? { rows, changed: false } : { rows: next, changed: true }
  }
  // A plan names a plain key field: a `Key.by` list's plan is refused where it is printed.
  const by = { keyField: plan.field }
  if (alreadyKeyed) {
    const held = holdRows(value.toArray())
    return held.changed ? buildKeyed(by, held.rows) : value
  }
  const source = isTable(value) ? value.toArray() : isArray(value) ? value : undefined
  if (source === undefined) return value
  const held = holdRows(source)
  return buildKeyed(by, held.rows)
}

const keyedHolding: KeyedHolding = { rowAt: rowAtSegment, keyed: holdKeyedList }

/** `value` with each keyed list, `Option` and absence of `plan` held in its page shape, as `Transition.step` holds it (`hold` for a plan that holds no keyed list). */
export const holdKeyed = (
  value: unknown,
  plan: Plan,
  state?: unknown,
  target?: ReadonlyArray<string>,
  own?: boolean,
): unknown => holdWith(keyedHolding, value, plan, state, target, own)

/** Host-mode `holdKeyed` that recognizes and preserves Effect `Option` values alongside plain options. */
export const hostHoldKeyed =
  (effect: EffectOptions) =>
  (
    value: unknown,
    plan: Plan,
    state?: unknown,
    target?: ReadonlyArray<string>,
    own?: boolean,
  ): unknown =>
    holdWith(keyedHolding, value, plan, state, target, own, effect)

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
  if (isRefusal(held)) return null
  const ord = ordOf(table, held)
  // cast: the tree holds this table's rows, which are `Row`s
  return ord === undefined ? null : (rowAt(table, ord) as Row)
}
