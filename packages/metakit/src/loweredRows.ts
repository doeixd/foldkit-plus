/**
 * The folds a lowering writes as loops, each with its body as a function of
 * one row, and the keyed list a page holds as the table `Keyed` is held in
 * (`keyedTable.ts`): a row found, replaced, added or dropped by its key in
 * O(log n), and a write refused where two rows would hold one key, as `Keyed`
 * refuses it.
 */
import {
  isTable,
  type KeyedTable,
  ordOf,
  rowAt,
  tableOfRows,
  removeFromTable,
  tableReader,
} from './keyedTable.js'
import { replaceAt } from './loweredEdit.js'
import { ABSENT, refusalOf } from './loweredBase.js'
import { rowsToHold, requireWhole, pageEdit, ill, isRefusal, Refusal } from './loweredRefusal.js'
import type { EffectOptions } from './loweredCopy.js'
import {
  type HoldAt,
  type FieldPlan,
  holdWith,
  hostToOption,
  type KeyedHolding,
  type KeyedPlan,
  type Plan,
  positioned,
  unwrapOpt,
} from './loweredHold.js'
import { dataAt } from './loweredWrittenCheck.js'
import { selectorFields, selectorReader } from './keyRow.js'
import { indexedBy, probeKey, bySelector } from './loweredSelector.js'
import { keyFrom, captureSelector } from './loweredKey.js'
import { effectOption } from './loweredOption.js'
import { heldOf } from './loweredScreen.js'
import {
  indexedByField,
  termRebuild,
  withIndex,
  type RejectIndex,
  isPart,
  listAt,
  listRows,
  wholeRows,
  readerOf,
  setTableBuilder,
} from './loweredTable.js'
import {
  type Before,
  type HoldPhase,
  heldBefore,
  NothingStood,
  projectKeyFields,
  valueBefore,
} from './placeBefore.js'
import {
  append as pushItem,
  dataOf,
  every as everyItem,
  isOf,
  setProto,
  setFromRows,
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
  const items = wholeRows(source)
  if (typeof items === 'string') throw new Refusal('unsupported', `rows.${id}`, items)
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

/** A patch without a field plan reuses the previous index only if it fits. */
export const patchList = (prior: unknown, value: unknown): unknown => {
  if (isOf(prior, setProto)) {
    const rows = rowsToHold(value)
    return rows === undefined ? value : setFromRows(rows)
  }
  if (isArray(value) && isTable(prior)) {
    const reader = readerOf(prior)!
    if (reader.kind === 'held') return pageEdit(reader, () => termRebuild(prior, value))
  }
  return value
}

/** Without a declaration only an Effect Option proves the field is wrapped. A plain tagged record is data. */
export const hostPatchList = (effect: EffectOptions) => {
  const toOption = hostToOption(effect)
  return (prior: unknown, value: unknown): unknown => {
    if (value === ABSENT) return value
    const option = effectOption(prior)
    if (option === undefined) return patchList(prior, value)
    const inner = heldOf('path', option)
    return objectIs(inner, value) ? prior : toOption(patchList(inner, value))
  }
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
  requireWhole(list, 'pinned')
  const ord = ordOf(list, key)
  return ord === undefined ? [] : [rowAt(list, ord)]
}

/** Raw parts can be edited too. Only their maker may vouch for the result. */
export const replace = (
  list: KeyedTable,
  key: unknown,
  row: unknown,
): KeyedTable | ReadonlyArray<unknown> => {
  requireWhole(list, 'replace')
  const reader = readerOf(list)
  if (reader === undefined) return tableReader.write(list, { key }, row)
  return replaceAt(reader, list, key, row)
}

/** The keyed list without the row at key. */
export const remove = (list: KeyedTable, key: unknown): KeyedTable => {
  requireWhole(list, 'remove')
  const reader = readerOf(list)
  if (reader?.kind === 'held' || reader?.kind === 'selector') return reader.remove(list, key)
  return removeFromTable(list, key)
}

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

const buildKeyed = (
  by: KeyedBy,
  rows: ReadonlyArray<unknown>,
  reject?: RejectIndex,
): KeyedTable => {
  setTableBuilder(tableByField)
  return tableOfRows(by, rows, reject)
}

/** A table of `rows` by the plain field `keyField`, as the lowered check builds one in place of a table of another copy of the package; undefined where a row holds no key a row may hold, or two hold one. */
const tableByField = (keyField: string, rows: ReadonlyArray<unknown>): KeyedTable | undefined => {
  return withIndex(
    reject => buildKeyed({ keyField }, rows, reject),
    () => undefined,
  )
}

interface Index {
  readonly project?: ReturnType<typeof projectKeyFields>
  readonly admits?: (row: unknown) => boolean
  readonly matches: (table: KeyedTable) => boolean
  readonly build: (rows: ReadonlyArray<unknown>, reject?: RejectIndex) => KeyedTable
  readonly probe: (row: object) => unknown
}

type IndexOf = (field: KeyedPlan['field']) => Index

const fieldIndex: IndexOf = field => {
  if (typeof field !== 'string') throw ill('keyed', 'a scalar key field', field)
  return {
    matches: table => indexedByField(table, field),
    build: (rows, reject) => buildKeyed({ keyField: field }, rows, reject),
    probe: row => keyOf(dataOf(row, field)),
  }
}

const indexOfPlan: IndexOf = field => {
  if (typeof field === 'string') return fieldIndex(field)
  const selector = captureSelector(field.selector)
  const read = selectorReader(selector)
  const accepted = (key: unknown) => dataAt(field.admission, key) === undefined
  return {
    matches: table => {
      // Selector equality cannot establish the declaration of a partial list.
      if (isPart(table)) {
        throw new Refusal(
          'unsupported',
          'keyed',
          'a partial list without its exact Key.by declaration',
        )
      }
      return indexedBy(table, selector)
    },
    admits: row => typeof row === 'object' && row !== null && accepted(read(row)),
    build: (rows, reject) => bySelector(selector, rows, reject, accepted),
    project: projectKeyFields(selectorFields(selector)),
    probe: probeKey(selector),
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

const previousIndex = (value: unknown, index: Index): KeyedTable | undefined => {
  if (isTable(value) && index.matches(value)) return value
  if (isPart(value)) return undefined
  const rows = listRows(value)
  return rows === undefined
    ? undefined
    : withIndex(
        reject => index.build(rows, reject),
        () => undefined,
      )
}

const rowBefore = (
  table: KeyedTable | undefined,
  index: Index,
  hold: (fields: object) => unknown,
): ((row: unknown) => Before) => {
  if (table === undefined) return () => NothingStood
  return row => {
    if (row === null || typeof row !== 'object') return NothingStood
    const candidate = index.project === undefined ? row : index.project(row, hold)
    if (candidate === undefined) return NothingStood
    const key = index.probe(candidate)
    const ord = key === undefined ? undefined : ordOf(table, key)
    return ord === undefined ? NothingStood : heldBefore(rowAt(table, ord))
  }
}

/** `value` held as the keyed list `plan` says: its rows by `plan.row`, the list as a table by its key field. */
const holdKeyedList = (
  index: Index,
  value: unknown,
  plan: KeyedPlan,
  before: Before,
  state: unknown,
  holdAt: HoldAt,
  effect: EffectOptions | undefined,
  phase: HoldPhase,
): unknown => {
  const alreadyKeyed = isTable(value) && index.matches(value)
  if (alreadyKeyed && index.admits === undefined && plan.row === undefined) return value
  // A row-local plan runs only at the rows the write changed (`writeHolds.rowLocal`); the list
  // is given back unless one of them comes back other than it went in.
  if (alreadyKeyed && rowLocal(plan.row)) {
    const reader = readerOf(value)
    const earlier = unwrapOpt(valueBefore(before), effect)
    const changed =
      reader === undefined || !isTable(earlier) || readerOf(earlier) === undefined
        ? undefined
        : reader.since(value, earlier)
    if (
      changed !== undefined &&
      (index.admits === undefined ||
        (phase === 'place' && earlier !== value && isTable(earlier) && index.matches(earlier)))
    ) {
      let rowsKept = true
      for (let at = 0; plan.row !== undefined && at < changed.length && rowsKept; at++) {
        const row = changed[at]![1]
        rowsKept = objectIs(positioned(holdAt(row, plan.row, NothingStood, state)), row)
      }
      if (rowsKept) {
        // Only an edit of the checked destination may reuse its unchanged rows.
        if (index.admits !== undefined)
          for (let at = 0; at < changed.length; at++)
            if (!index.admits(changed[at]![1]))
              throw ill('keyed', 'a key admitted by Key.by', changed[at]![1])
        return value
      }
    }
  }
  const holdRows = (
    rows: ReadonlyArray<unknown>,
  ): { readonly rows: ReadonlyArray<unknown>; readonly changed: boolean } => {
    if (plan.row === undefined) return { rows, changed: false }
    const earlier = unwrapOpt(valueBefore(before), effect)
    const rowPlan = plan.row
    const prior = rowBefore(previousIndex(earlier, index), index, fields => {
      try {
        return holdAt(fields, rowPlan, NothingStood, state)
      } catch (error) {
        refusalOf(error)
        return undefined
      }
    })
    let next: Array<unknown> | undefined
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const kept = positioned(holdAt(row, plan.row, prior(row), state))
      if (objectIs(kept, row)) continue
      next ??= listOf(rows)
      put(next, i, kept)
    }
    return next === undefined ? { rows, changed: false } : { rows: next, changed: true }
  }
  const build = (rows: ReadonlyArray<unknown>) =>
    phase === 'term'
      ? withIndex(
          reject => index.build(rows, reject),
          () => rows,
        )
      : index.build(rows)
  if (alreadyKeyed) {
    const held = holdRows(value.toArray())
    if (index.admits !== undefined) {
      if (!held.changed && everyItem(held.rows, index.admits)) return value
      return build(held.rows)
    }
    if (!held.changed) return value
    const reader = readerOf(value)!
    return pageEdit(reader, () =>
      phase === 'term' ? termRebuild(value, held.rows) : reader.rebuild(value, held.rows),
    )
  }
  const source = rowsToHold(value)
  if (source === undefined) return value
  const held = holdRows(source)
  return build(held.rows)
}

const holding = (index: IndexOf): KeyedHolding => ({
  rowAt: rowAtSegment,
  keyed: (value, plan, before, state, holdAt, effect, phase) =>
    holdKeyedList(index(plan.field), value, plan, before, state, holdAt, effect, phase),
})

const keyedHolding = /* @__PURE__ */ holding(indexOfPlan)
const fieldHolding = /* @__PURE__ */ holding(fieldIndex)

const pageHold =
  <P extends Plan>(holding: KeyedHolding) =>
  (
    value: unknown,
    plan: P,
    state?: unknown,
    target?: ReadonlyArray<string>,
    own?: boolean,
    phase?: HoldPhase,
  ): unknown =>
    holdWith(holding, value, plan, state, target, own, undefined, phase)

/** Hold a page value by its declaration, including structured selectors. */
export const holdKeyed = /* @__PURE__ */ pageHold<Plan>(keyedHolding)

/** Hold a page value whose keyed lists all use scalar fields. */
export const holdFieldKeyed = /* @__PURE__ */ pageHold<FieldPlan>(fieldHolding)

/** Host-mode `holdKeyed` that recognizes and preserves Effect `Option` values alongside plain options. */
export const hostHoldKeyed =
  (effect: EffectOptions) =>
  (
    value: unknown,
    plan: Plan,
    state?: unknown,
    target?: ReadonlyArray<string>,
    own?: boolean,
    phase?: HoldPhase,
  ): unknown =>
    holdWith(keyedHolding, value, plan, state, target, own, effect, phase)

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
