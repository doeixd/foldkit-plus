/**
 * Zero-Effect observed-write fold for a cold page (`@doeixd/metakit/lowered/observed`):
 * applies the writes `Machine.stepObserved` or a server stream reports onto a
 * state held as plain objects, arrays and `KeyedTable`s, rebuilding JSON-parsed
 * keyed lists (scalar or structured) into `KeyedTable`s when given a hold plan
 * or updating an existing `KeyedTable`.
 *
 * Imports nothing from Effect and nothing of the interpreter, evaluator or
 * Schema readers, so a cold page folding streamed chunks pays only for this
 * module, `loweredObservedTable`, `loweredBase` and `keyedTable`.
 */
import { entryAt, insertedAt, isTable, ordOf, removedAt, replacedAt, rowAt } from './keyedTable.js'
import { isEffectOption } from './effectValue.js'
import { isPlain } from './loweredBase.js'
import { duplicate } from './loweredKey.js'
import {
  codecOf,
  decodeWire,
  hold,
  isExplicitOption,
  isJsonEffectOption,
  isOptionShape,
  isPlainOption,
  keyedStructured,
  normalizeOptions,
  NOT_SOME,
  optionInnerPlan,
  planAt,
  planMayBeOption,
  readOwn,
  rebuildTable,
  removedRows,
  resolveVariantPlan,
  rowPlanOf,
  scalarFieldKey,
  scalarLookupKey,
  stepPlan,
  unwrapSome,
  type KeySelectorShape,
  type ObservedPlan,
} from './loweredObservedTable.js'
import type { ObservedKey, ObservedWrite } from './transitionObserve.js'

export type { KeySelectorShape, ObservedKey, ObservedPlan, ObservedWrite }
export { hold, keyedStructured }

/** Options for `applyObserved` on a cold page. */
export interface ObservedOptions {
  /** Hold plan for rehydrating JSON-parsed keyed lists in the initial state and in `path`/`membership` writes. */
  readonly plan?: ObservedPlan | undefined
}

const ARRAY_INDEX = /^(0|[1-9]\d*)$/
const MISSING: unique symbol = Symbol('missing')

const isPlainRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && isPlain(value)

const requireDefined = (value: unknown): void => {
  if (value === undefined) {
    throw new Error(
      '[metakit] applyObserved: undefined write value; use kind "delete" or "keyed-field-delete"',
    )
  }
}

const readAt = (segments: ReadonlyArray<string>, from: unknown): unknown => {
  let current = from
  for (const segment of segments) {
    if (isTable(current)) {
      if (!ARRAY_INDEX.test(segment)) return MISSING
      const index = Number(segment)
      if (index >= current.size) return MISSING
      current = entryAt(current, index)[2]
      continue
    }
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment))
      return MISSING
    current = (current as Readonly<Record<string, unknown>>)[segment]
  }
  return current
}

const storeAt = (segments: ReadonlyArray<string>, env: unknown, value: unknown): unknown => {
  const updateAt = (current: unknown, index: number): unknown => {
    const key = segments[index]!
    if (isTable(current) && ARRAY_INDEX.test(key)) {
      const at = Number(key)
      if (at < current.size) {
        const [ord, oldKey, oldRow] = entryAt(current, at)
        const nextRow = index === segments.length - 1 ? value : updateAt(oldRow, index + 1)
        if (Object.is(oldRow, nextRow)) return current
        const codec = codecOf(current)
        const nextKey = codec.rowKeyOf(nextRow)
        if (nextKey !== oldKey && ordOf(current, nextKey) !== undefined)
          throw duplicate(current.keyField, nextKey)
        return codec.make(replacedAt(current, ord, oldKey, nextKey, nextRow))
      }
    }
    const base =
      current !== null && typeof current === 'object' ? (current as Record<string, unknown>) : {}
    const existing = Object.hasOwn(base, key) ? base[key] : undefined
    const nextChild = index === segments.length - 1 ? value : updateAt(existing, index + 1)
    if (Array.isArray(current) && ARRAY_INDEX.test(key) && Number(key) <= current.length) {
      const next: Array<unknown> = [...current]
      next[Number(key)] = nextChild
      return next
    }
    return { ...base, [key]: nextChild }
  }
  return updateAt(env, 0)
}

const setAt = (segments: ReadonlyArray<string>, env: unknown, value: unknown): unknown => {
  if (segments.length === 0) return Object.is(env, value) ? env : value
  const held = readAt(segments, env)
  if (held !== MISSING && Object.is(held, value)) return env
  return storeAt(segments, env, value)
}

const deleteAt = (
  segments: ReadonlyArray<string>,
  env: unknown,
  rootPlan?: ObservedPlan,
  hasPlan = false,
): unknown => {
  if (segments.length === 0) {
    throw new Error('[metakit] applyObserved: cannot delete the root state')
  }
  const isOptionContainer = (value: unknown): boolean =>
    isEffectOption(value) || (!hasPlan && isJsonEffectOption(value))
  const remove = (current: unknown, index: number, nodePlan: ObservedPlan | undefined): unknown => {
    const curPlan = resolveVariantPlan(nodePlan, current)
    if (
      curPlan !== undefined &&
      curPlan._tag === 'Option' &&
      (curPlan.onlyIfOption !== true || isExplicitOption(current))
    ) {
      throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
    }
    const key = segments[index]!
    if (index === segments.length - 1) {
      if (!isPlainRecord(current) || isOptionContainer(current)) {
        throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
      }
      if (!Object.hasOwn(current, key)) return current
      const { [key]: _removed, ...rest } = current
      return rest
    }
    const nextPlan = stepPlan(curPlan, current, key)
    if (isTable(current)) {
      if (!ARRAY_INDEX.test(key)) {
        throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
      }
      const at = Number(key)
      if (at >= current.size) {
        throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
      }
      const [ord, oldKey, oldRow] = entryAt(current, at)
      const nextRow = remove(oldRow, index + 1, nextPlan)
      if (Object.is(oldRow, nextRow)) return current
      const codec = codecOf(current)
      const nextKey = codec.rowKeyOf(nextRow)
      if (nextKey !== oldKey && ordOf(current, nextKey) !== undefined)
        throw duplicate(current.keyField, nextKey)
      return codec.make(replacedAt(current, ord, oldKey, nextKey, nextRow))
    }
    if (Array.isArray(current)) {
      if (!ARRAY_INDEX.test(key) || Number(key) >= current.length) {
        throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
      }
      const at = Number(key)
      const nextChild = remove(current[at], index + 1, nextPlan)
      if (Object.is(current[at], nextChild)) return current
      const next: Array<unknown> = [...current]
      next[at] = nextChild
      return next
    }
    if (
      current === null ||
      typeof current !== 'object' ||
      isOptionContainer(current) ||
      !Object.hasOwn(current, key)
    ) {
      throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
    }
    const record = current as Readonly<Record<string, unknown>>
    const nextChild = remove(record[key], index + 1, nextPlan)
    if (Object.is(record[key], nextChild)) return current
    return { ...record, [key]: nextChild }
  }
  return remove(env, 0, rootPlan)
}

const withField = (
  row: unknown,
  field: string,
  value: unknown,
  rowPlan: ObservedPlan | undefined,
  hasPlan: boolean,
): unknown => {
  const record = row as Readonly<Record<string, unknown>>
  const prior = Object.hasOwn(record, field) ? record[field] : undefined
  const normalized = hasPlan ? decodeWire(value) : normalizeOptions(value)
  const fieldPlan = rowPlan === undefined ? undefined : planAt(rowPlan, row, [field])
  const held = fieldPlan === undefined ? normalized : hold(normalized, fieldPlan)
  const finalValue = hasPlan ? held : rebuildExisting(prior, held)
  if (Object.hasOwn(record, field) && Object.is(record[field], finalValue)) return row
  return { ...record, [field]: finalValue }
}

const withoutField = (row: unknown, field: string): unknown => {
  const record = row as Readonly<Record<string, unknown>>
  if (!Object.hasOwn(record, field)) return row
  const { [field]: _, ...rest } = record
  return rest
}

const applyAtOption = (
  prior: unknown,
  subPlan: ObservedPlan | undefined,
  hasPlan: boolean,
  update: (inner: unknown) => unknown,
): unknown => {
  const unwrapped =
    !hasPlan || planMayBeOption(subPlan) || isEffectOption(prior) ? unwrapSome(prior) : NOT_SOME
  if (unwrapped === NOT_SOME) {
    const held = subPlan !== undefined && Array.isArray(prior) ? hold(prior, subPlan) : prior
    return update(held)
  }
  const innerPlan = optionInnerPlan(subPlan)
  const held =
    innerPlan !== undefined && Array.isArray(unwrapped) ? hold(unwrapped, innerPlan) : unwrapped
  const next = update(held)
  return isPlainOption(prior) && Object.is(next, unwrapped) ? prior : { _tag: 'Some', value: next }
}

const rowScalarKey = (
  row: object,
  field: string,
  rowPlan: ObservedPlan | undefined,
  hasPlan: boolean,
): unknown => {
  const unwrapOpt =
    !hasPlan || (rowPlan !== undefined && planMayBeOption(planAt(rowPlan, row, [field])))
  return scalarFieldKey(row, field, unwrapOpt)
}

const replayKeyedRowUpdate = (
  list: unknown,
  path: ReadonlyArray<string>,
  targetKey: ObservedKey,
  rowPlan: ObservedPlan | undefined,
  hasPlan: boolean,
  updateRow: (row: unknown) => unknown,
): unknown => {
  const where = `${path.join('.')} at ${targetKey.field} = ${String(targetKey.value)}`
  if (isTable(list)) {
    if (list.keyField !== targetKey.field)
      throw new Error(`[metakit] applyObserved: no declared key of ${where}`)
    const codec = codecOf(list)
    const key = codec.encodeKey(targetKey.value)
    const ord = key === undefined ? undefined : ordOf(list, key)
    if (ord === undefined) throw new Error(`[metakit] applyObserved: no row of ${where}`)
    const prior = rowAt(list, ord)
    const nextRow = updateRow(prior)
    if (Object.is(prior, nextRow)) return list
    const nextKey = codec.rowKeyOf(nextRow)
    if (nextKey !== key && ordOf(list, nextKey) !== undefined)
      throw new Error(`[metakit] applyObserved: ${where} refused`)
    return codec.make(replacedAt(list, ord, key, nextKey, nextRow))
  }
  if (!Array.isArray(list)) throw new Error(`[metakit] applyObserved: ${where} is not a list`)
  const key = scalarLookupKey(targetKey.value)
  if (key === undefined) throw new Error(`[metakit] applyObserved: no row of ${where}`)
  const at = list.findIndex(
    row =>
      typeof row === 'object' &&
      row !== null &&
      Object.is(rowScalarKey(row, targetKey.field, rowPlan, hasPlan), key),
  )
  if (at < 0) throw new Error(`[metakit] applyObserved: no row of ${where}`)
  return list.map((row, index) => (index === at ? updateRow(row) : row))
}

const replayKeyedMembership = (
  list: unknown,
  write: Extract<ObservedWrite, { readonly kind: 'keyed-remove' | 'keyed-insert' }>,
  rowPlan: ObservedPlan | undefined,
  priorRow: unknown,
  hasPlan = false,
): unknown => {
  const where = `${write.path.join('.')} at ${write.key.field} = ${String(write.key.value)}`
  if (write.kind === 'keyed-insert') requireDefined(write.value)
  const insertedRaw =
    write.kind === 'keyed-insert'
      ? hasPlan
        ? decodeWire(write.value)
        : normalizeOptions(write.value)
      : undefined
  const insertedValue =
    write.kind === 'keyed-insert'
      ? rowPlan !== undefined
        ? hold(insertedRaw, rowPlan)
        : hasPlan
          ? insertedRaw
          : rebuildRowFromTable(list, priorRow, insertedRaw)
      : undefined
  if (isTable(list)) {
    if (list.keyField !== write.key.field)
      throw new Error(`[metakit] applyObserved: no declared key of ${where}`)
    const codec = codecOf(list)
    const key = codec.encodeKey(write.key.value)
    if (key === undefined) throw new Error(`[metakit] applyObserved: invalid key of ${where}`)
    if (write.kind === 'keyed-remove') {
      const ord = ordOf(list, key)
      if (ord === undefined) throw new Error('[metakit] applyObserved: the removed row is absent')
      return codec.make(removedAt(list, ord, key))
    }
    if (typeof write.index !== 'number' || !Number.isInteger(write.index))
      throw new Error('[metakit] applyObserved: invalid insert index')
    let rowKey: unknown
    try {
      rowKey = codec.rowKeyOf(insertedValue)
    } catch {
      throw new Error('[metakit] applyObserved: the inserted row has a different key')
    }
    if (!Object.is(rowKey, key))
      throw new Error('[metakit] applyObserved: the inserted row has a different key')
    if (ordOf(list, key) !== undefined) throw duplicate(list.keyField, key)
    const to = Math.max(0, Math.min(list.size, write.index))
    return codec.make(insertedAt(list, to, key, insertedValue))
  }
  if (!Array.isArray(list))
    throw new Error('[metakit] applyObserved: no list of the key named by the write')
  const key = scalarLookupKey(write.key.value)
  if (key === undefined)
    throw new Error('[metakit] applyObserved: no list of the structured key named by the write')
  const indexOf = list.findIndex(
    row =>
      typeof row === 'object' &&
      row !== null &&
      Object.is(rowScalarKey(row, write.key.field, rowPlan, hasPlan), key),
  )
  if (write.kind === 'keyed-remove') {
    if (indexOf < 0) throw new Error('[metakit] applyObserved: the removed row is absent')
    return list.filter((_, i) => i !== indexOf)
  }
  if (typeof write.index !== 'number' || !Number.isInteger(write.index))
    throw new Error('[metakit] applyObserved: invalid insert index')
  if (
    typeof insertedValue !== 'object' ||
    insertedValue === null ||
    !Object.is(rowScalarKey(insertedValue, write.key.field, rowPlan, hasPlan), key)
  )
    throw new Error('[metakit] applyObserved: the inserted row has a different key')
  if (indexOf >= 0) throw duplicate(write.key.field, key)
  const to = Math.max(0, Math.min(list.length, write.index))
  return [...list.slice(0, to), insertedValue, ...list.slice(to)]
}

const sameVariant = (
  prior: Readonly<Record<string, unknown>>,
  next: Readonly<Record<string, unknown>>,
): boolean =>
  !(
    Object.hasOwn(prior, '_tag') &&
    Object.hasOwn(next, '_tag') &&
    !Object.is(prior._tag, next._tag)
  )

const heldShapeKey = (value: unknown, depth = 0): string | undefined => {
  if (depth > 8 || value === null || typeof value !== 'object') return undefined
  if (value instanceof Set) return 'S'
  if (isTable(value)) {
    const inner = value.size > 0 ? heldShapeKey(entryAt(value, 0)[2], depth + 1) : undefined
    return inner === undefined ? `K:${value.keyField}` : `K:${value.keyField}(${inner})`
  }
  const innerOpt = unwrapSome(value)
  if (innerOpt !== NOT_SOME) {
    const inner = heldShapeKey(innerOpt, depth + 1)
    return inner === undefined ? undefined : `O(${inner})`
  }
  if (Array.isArray(value)) {
    const parts: Array<string> = []
    for (let i = 0; i < value.length; i++) {
      const inner = heldShapeKey(value[i], depth + 1)
      if (inner !== undefined) parts.push(`${i}:${inner}`)
    }
    return parts.length === 0 ? undefined : `[${value.length}:${parts.join(',')}]`
  }
  if (!isPlainRecord(value) || isOptionShape(value)) return undefined
  const parts: Array<string> = []
  for (const key of Object.keys(value)) {
    const inner = heldShapeKey(value[key], depth + 1)
    if (inner !== undefined) parts.push(`${key}:${inner}`)
  }
  if (parts.length === 0) return undefined
  const tag = Object.hasOwn(value, '_tag') ? `@${String(value._tag)}:` : ''
  return `{${tag}${parts.join(',')}}`
}

const tableTemplatesOfRows = (rows: ReadonlyArray<unknown>): ReadonlyArray<unknown> => {
  const seen = new Set<string>()
  const templates: Array<unknown> = []
  for (const row of rows) {
    const key = heldShapeKey(row)
    if (key === undefined || seen.has(key)) continue
    seen.add(key)
    templates.push(row)
  }
  return templates
}

const tableTemplatesOf = (table: import('./keyedTable.js').KeyedTable): ReadonlyArray<unknown> =>
  tableTemplatesOfRows(table.toArray())

const sameTagTemplate = (template: unknown, item: unknown): boolean =>
  isPlainRecord(template) &&
  isPlainRecord(item) &&
  !isOptionShape(template) &&
  !isOptionShape(item) &&
  Object.hasOwn(template, '_tag') &&
  Object.hasOwn(item, '_tag') &&
  Object.is(template._tag, item._tag)

const rebuildRowFromTable = (list: unknown, priorRow: unknown, row: unknown): unknown => {
  let current = priorRow === undefined ? row : rebuildExisting(priorRow, row)
  if (priorRow === undefined && isTable(list) && list.size > 0) {
    for (const template of tableTemplatesOf(list)) {
      current = rebuildExisting(template, current)
    }
  }
  return current
}

const rebuildTableRows = (
  prior: import('./keyedTable.js').KeyedTable,
  rows: ReadonlyArray<unknown>,
): ReadonlyArray<unknown> => {
  const codec = codecOf(prior)
  let out: Array<unknown> | undefined
  let templates: ReadonlyArray<unknown> | undefined
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    let key: unknown
    try {
      key = codec.rowKeyOf(row)
    } catch {
      continue
    }
    const ord = ordOf(prior, key)
    let rebuilt: unknown
    if (ord !== undefined) {
      rebuilt = rebuildExisting(rowAt(prior, ord), row)
    } else if (prior.size > 0) {
      let current: unknown = row
      if (rows.length === prior.size) {
        current = rebuildExisting(entryAt(prior, i)[2], current)
      }
      templates ??= tableTemplatesOf(prior)
      for (const template of templates) {
        current = rebuildExisting(template, current)
      }
      rebuilt = current
    } else {
      continue
    }
    if (!Object.is(rebuilt, row)) {
      out ??= rows.slice()
      out[i] = rebuilt
    }
  }
  return out ?? rows
}

const rebuildExisting = (prior: unknown, nextValue: unknown): unknown => {
  if (isTable(prior) && Array.isArray(nextValue)) {
    return rebuildTable(prior, rebuildTableRows(prior, nextValue))
  }
  if (isTable(prior) && isTable(nextValue)) {
    const rows = nextValue.toArray()
    const rebuilt = rebuildTableRows(prior, rows)
    return rebuilt === rows ? nextValue : rebuildTable(nextValue, rebuilt)
  }
  if (prior instanceof Set && Array.isArray(nextValue)) return new Set(nextValue)
  const priorInner = unwrapSome(prior)
  const nextInner = unwrapSome(nextValue)
  if (priorInner !== NOT_SOME && nextInner !== NOT_SOME) {
    const rebuilt = rebuildExisting(priorInner, nextInner)
    return Object.is(rebuilt, nextInner) ? nextValue : { _tag: 'Some', value: rebuilt }
  }
  if (Array.isArray(prior) && Array.isArray(nextValue)) {
    if (prior.length === nextValue.length) {
      let out: Array<unknown> | undefined
      let templates: ReadonlyArray<unknown> | undefined
      for (let i = 0; i < nextValue.length; i++) {
        const priorItem = prior[i]
        const nextItem = nextValue[i]
        let rebuilt = rebuildExisting(priorItem, nextItem)
        if (
          isPlainRecord(priorItem) &&
          isPlainRecord(nextItem) &&
          !isOptionShape(priorItem) &&
          !isOptionShape(nextItem) &&
          !sameVariant(priorItem, nextItem)
        ) {
          templates ??= tableTemplatesOfRows(prior)
          for (const template of templates) {
            if (sameTagTemplate(template, rebuilt)) rebuilt = rebuildExisting(template, rebuilt)
          }
        }
        if (!Object.is(rebuilt, nextItem)) {
          out ??= nextValue.slice()
          out[i] = rebuilt
        }
      }
      return out ?? nextValue
    }
    if (prior.length > 0) {
      const templates = tableTemplatesOfRows(prior).filter(template => {
        if (template instanceof Set) return prior.every(item => item instanceof Set)
        if (isTable(template)) return prior.every(isTable)
        return true
      })
      if (templates.length === 0) return nextValue
      let out: Array<unknown> | undefined
      for (let i = 0; i < nextValue.length; i++) {
        let current = nextValue[i]
        for (const template of templates) {
          current = rebuildExisting(template, current)
        }
        if (!Object.is(current, nextValue[i])) {
          out ??= nextValue.slice()
          out[i] = current
        }
      }
      return out ?? nextValue
    }
  }
  if (
    isPlainRecord(prior) &&
    isPlainRecord(nextValue) &&
    !isOptionShape(prior) &&
    !isOptionShape(nextValue) &&
    sameVariant(prior, nextValue)
  ) {
    let out: Record<string, unknown> | undefined
    for (const key of Object.keys(nextValue)) {
      if (!Object.hasOwn(prior, key)) continue
      const rebuilt = rebuildExisting(prior[key], nextValue[key])
      if (!Object.is(rebuilt, nextValue[key])) {
        out ??= { ...nextValue }
        out[key] = rebuilt
      }
    }
    return out ?? nextValue
  }
  return nextValue
}

/**
 * `state` with each of `writes` applied in order, using no module of Effect:
 * agrees with `Machine.applyObserved` over `path`, `delete`, `membership`,
 * `keyed-field`, `keyed-field-delete`, `keyed-remove` and `keyed-insert`
 * (scalar and structured keys). When `options.plan` is given, JSON-parsed
 * arrays at keyed positions in `state` and in `path` / `membership` writes
 * are rebuilt into `KeyedTable`s; when a write replaces an existing
 * `KeyedTable` with a plain array, it is rebuilt into a `KeyedTable` by the
 * existing table's key even without a plan.
 */
export const applyObserved = <State>(
  state: State,
  writes: ReadonlyArray<ObservedWrite>,
  options?: ObservedOptions,
): State => {
  const plan = options?.plan
  const hasPlan = options !== undefined && Object.hasOwn(options, 'plan')
  const removed = removedRows()
  let current: unknown = plan === undefined ? state : hold(state, plan)
  for (const write of writes) {
    const subPlan = plan === undefined ? undefined : planAt(plan, current, write.path)
    switch (write.kind) {
      case 'delete':
        removed.clear()
        current = deleteAt(write.path, current, plan, hasPlan)
        break
      case 'keyed-field': {
        requireDefined(write.value)
        const prior = readAt(write.path, current)
        const resolved = prior === MISSING ? undefined : prior
        const rowPlan = rowPlanOf(subPlan)
        current = setAt(
          write.path,
          current,
          applyAtOption(resolved, subPlan, hasPlan, list =>
            replayKeyedRowUpdate(list, write.path, write.key, rowPlan, hasPlan, row =>
              withField(row, write.field, write.value, rowPlan, hasPlan),
            ),
          ),
        )
        break
      }
      case 'keyed-field-delete': {
        const prior = readAt(write.path, current)
        const resolved = prior === MISSING ? undefined : prior
        const rowPlan = rowPlanOf(subPlan)
        current = setAt(
          write.path,
          current,
          applyAtOption(resolved, subPlan, hasPlan, list =>
            replayKeyedRowUpdate(list, write.path, write.key, rowPlan, hasPlan, row =>
              withoutField(row, write.field),
            ),
          ),
        )
        break
      }
      case 'keyed-remove':
      case 'keyed-insert': {
        const prior = readAt(write.path, current)
        const resolved = prior === MISSING ? undefined : prior
        const rowPlan = rowPlanOf(subPlan)
        current = setAt(
          write.path,
          current,
          applyAtOption(resolved, subPlan, hasPlan, list =>
            replayKeyedMembership(list, write, rowPlan, removed.priorOf(list, write), hasPlan),
          ),
        )
        break
      }
      case 'path':
      case 'membership': {
        removed.clear()
        requireDefined(write.value)
        const prior = readAt(write.path, current)
        const normalized = hasPlan ? decodeWire(write.value) : normalizeOptions(write.value)
        const held = subPlan === undefined ? normalized : hold(normalized, subPlan)
        const nextValue = hasPlan ? held : rebuildExisting(prior, held)
        current = setAt(write.path, current, nextValue)
        break
      }
    }
  }
  // cast: replaying writes produced on `State` yields a `State` (with keyed lists held as `KeyedTable`s).
  return current as State
}
