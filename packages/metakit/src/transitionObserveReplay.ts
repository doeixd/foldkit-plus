/** Replay shared by Machine.applyObserved and journal readers, without importing the evaluator. */
import { Option } from 'effect'
import { heldOption } from './heldOption.js'
import { isEffectOption } from './effectValue.js'
import { removedRows } from './loweredObservedTable.js'
import * as Path from './path.js'
import { isRefusal } from './nodeOps.js'
import { isHeldList } from './pathStore.js'
import {
  type LivePlan,
  bySignature,
  holdInterp,
  planAt,
  rowPlanOf,
  resolveVariantPlan,
  stepPlan,
} from './transitionObservePlan.js'
import { readMember, scalarKey } from './transitionObservePrepare.js'
import {
  decodeWire,
  type ObservedKey,
  rebuildHeld,
  isPlainRecord,
  rebuildHeldRowFromList,
  reviveAgainst,
  type ObservedWrite,
} from './transitionObserveSchema.js'

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

const requireDefined = (value: unknown): void => {
  if (value === undefined) {
    throw new Error(
      '[metakit] applyObserved: undefined write value; use kind "delete" or "keyed-field-delete"',
    )
  }
}

const deleteAt = (
  segments: ReadonlyArray<string>,
  state: unknown,
  rootPlan?: LivePlan,
): unknown => {
  if (segments.length === 0) {
    throw new Error('[metakit] applyObserved: cannot delete the root state')
  }
  const remove = (current: unknown, index: number, nodePlan: LivePlan | undefined): unknown => {
    const isOpt = isEffectOption(current)
    const curPlan = resolveVariantPlan(nodePlan, current)
    if (
      curPlan !== undefined &&
      curPlan._tag === 'Option' &&
      (curPlan.onlyIfOption !== true || isOpt)
    ) {
      throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
    }
    const key = segments[index]!
    if (index === segments.length - 1) {
      if (!isPlainRecord(current) || isOpt) {
        throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
      }
      const record = current as Readonly<Record<string, unknown>>
      if (!Object.hasOwn(record, key)) return current
      const { [key]: _removed, ...rest } = record
      return rest
    }
    const nextPlan = stepPlan(curPlan, current, key, bySignature)
    if (isHeldList(current)) {
      if (!ARRAY_INDEX.test(key)) {
        throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
      }
      const at = Number(key)
      const row = current.at(at)
      if (Option.isNone(row)) {
        throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
      }
      const nextRow = remove(row.value, index + 1, nextPlan)
      if (Object.is(row.value, nextRow)) return current
      const next = current.setAt(at, nextRow)
      if (isRefusal(next)) throw next
      return next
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
    if (current === null || typeof current !== 'object' || isOpt || !Object.hasOwn(current, key)) {
      throw new Error(`[metakit] applyObserved: cannot delete ${segments.join('.')}`)
    }
    const record = current as Readonly<Record<string, unknown>>
    const nextChild = remove(record[key], index + 1, nextPlan)
    if (Object.is(record[key], nextChild)) return current
    return { ...record, [key]: nextChild }
  }
  return remove(state, 0, rootPlan)
}

const replayMembership = (
  list: unknown,
  write: Extract<ObservedWrite, { readonly kind: 'keyed-remove' | 'keyed-insert' }>,
  rowPlan: LivePlan | undefined,
  priorRow: unknown,
  hasPlan = false,
): unknown => {
  const where = `${write.path.join('.')} at ${write.key.field} = ${String(write.key.value)}`
  if (write.kind === 'keyed-insert') requireDefined(write.value)
  const revivedInsert =
    write.kind === 'keyed-insert'
      ? hasPlan
        ? decodeWire(write.value)
        : reviveAgainst(priorRow, write.value)
      : undefined
  const inserted =
    write.kind === 'keyed-insert'
      ? {
          ...write,
          value:
            rowPlan !== undefined
              ? holdInterp(revivedInsert, rowPlan)
              : hasPlan
                ? revivedInsert
                : rebuildHeldRowFromList(list, priorRow, revivedInsert),
        }
      : write
  if (isHeldList(list)) {
    if (list.structured !== undefined) {
      if (
        inserted.kind === 'keyed-insert' &&
        (typeof inserted.index !== 'number' || !Number.isInteger(inserted.index))
      )
        throw new Error('[metakit] applyObserved: invalid insert index')
      return list.structured.replay(list, inserted)
    }
    if (list.keyField !== inserted.key.field)
      throw new Error(`[metakit] applyObserved: no declared key of ${where}`)
    const heldKey = list.keyOf(inserted.key.value)
    if (Option.isNone(heldKey)) throw new Error(`[metakit] applyObserved: invalid key of ${where}`)
    if (inserted.kind === 'keyed-remove') {
      const next = list.remove(heldKey.value)
      if (next === list) throw new Error('[metakit] applyObserved: the removed row is absent')
      return next
    }
    if (typeof inserted.index !== 'number' || !Number.isInteger(inserted.index))
      throw new Error('[metakit] applyObserved: invalid insert index')
    const rowKey =
      typeof inserted.value === 'object' && inserted.value !== null
        ? list.keyOf(readMember(inserted.value, inserted.key.field))
        : Option.none()
    if (Option.isNone(rowKey) || !Object.is(rowKey.value, heldKey.value))
      throw new Error('[metakit] applyObserved: the inserted row has a different key')
    const next = list.append(inserted.value)
    if (isRefusal(next)) throw next
    return next.move(heldKey.value, inserted.index)
  }
  if (!Array.isArray(list)) {
    throw new Error('[metakit] applyObserved: no list of the key named by the write')
  }
  const key = scalarKey(inserted.key.value)
  if (key === undefined) {
    throw new Error('[metakit] applyObserved: no list of the structured key named by the write')
  }
  const at = list.findIndex(
    row =>
      typeof row === 'object' &&
      row !== null &&
      Object.is(scalarKey(readMember(row, inserted.key.field)), key),
  )
  if (inserted.kind === 'keyed-remove') {
    if (at < 0) throw new Error('[metakit] applyObserved: the removed row is absent')
    return list.filter((_, i) => i !== at)
  }
  if (typeof inserted.index !== 'number' || !Number.isInteger(inserted.index))
    throw new Error('[metakit] applyObserved: invalid insert index')
  if (
    typeof inserted.value !== 'object' ||
    inserted.value === null ||
    !Object.is(scalarKey(readMember(inserted.value, inserted.key.field)), key)
  ) {
    throw new Error('[metakit] applyObserved: the inserted row has a different key')
  }
  if (at >= 0) throw new Error(`[metakit] applyObserved: ${where} refused`)
  const to = Math.max(0, Math.min(list.length, inserted.index))
  return [...list.slice(0, to), inserted.value, ...list.slice(to)]
}

/** What `state` holds at `path`, as stored (an `Option` stays one). */
export const stored = (path: ReadonlyArray<string>, state: unknown): unknown =>
  Option.getOrUndefined(Path.get(Path.make<unknown, unknown>(path), state))

const withField = (
  row: unknown,
  field: string,
  value: unknown,
  rowPlan: LivePlan | undefined,
  hasPlan: boolean,
): unknown => {
  const record = row as Readonly<Record<string, unknown>>
  const prior = Object.hasOwn(record, field) ? record[field] : undefined
  const base = hasPlan ? decodeWire(value) : reviveAgainst(prior, value)
  const fieldPlan = rowPlan === undefined ? undefined : planAt(rowPlan, row, [field], bySignature)
  const held = fieldPlan === undefined ? base : holdInterp(base, fieldPlan)
  const revived = hasPlan ? held : rebuildHeld(prior, held)
  if (Object.hasOwn(record, field) && Object.is(record[field], revived)) return row
  return { ...record, [field]: revived }
}

const withoutField = (row: unknown, field: string): unknown => {
  const record = row as Readonly<Record<string, unknown>>
  if (!Object.hasOwn(record, field)) return row
  const { [field]: _, ...rest } = record
  return rest
}

const applyAtOption = (prior: unknown, update: (inner: unknown) => unknown): unknown => {
  const inner = Option.flatten(heldOption(prior))
  if (Option.isNone(inner)) return update(prior)
  const next = update(inner.value)
  return Object.is(next, inner.value) ? prior : Option.some(next)
}

const replayKeyedRowUpdate = (
  list: unknown,
  path: ReadonlyArray<string>,
  targetKey: ObservedKey,
  updateRow: (row: unknown) => unknown,
): unknown => {
  const where = `${path.join('.')} at ${targetKey.field} = ${String(targetKey.value)}`
  if (isHeldList(list)) {
    if (list.keyField !== targetKey.field)
      throw new Error(`[metakit] applyObserved: no declared key of ${where}`)
    const key = list.keyOf(targetKey.value)
    const row = Option.flatMap(key, each => list.get(each))
    if (Option.isNone(key) || Option.isNone(row))
      throw new Error(`[metakit] applyObserved: no row of ${where}`)
    const next = list.replace(key.value, updateRow(row.value))
    if (isRefusal(next)) throw new Error(`[metakit] applyObserved: ${where} refused`)
    return next
  }
  if (!Array.isArray(list)) throw new Error(`[metakit] applyObserved: ${where} is not a list`)
  const key = scalarKey(targetKey.value)
  if (key === undefined) throw new Error(`[metakit] applyObserved: no row of ${where}`)
  const at = list.findIndex(
    row =>
      typeof row === 'object' &&
      row !== null &&
      Object.is(scalarKey(readMember(row, targetKey.field)), key),
  )
  if (at < 0) throw new Error(`[metakit] applyObserved: no row of ${where}`)
  return list.map((row, index) => (index === at ? updateRow(row) : row))
}

/** With a plan, even an empty one, the prior value cannot choose how a write is held. */
export const applyWrites = <State>(
  state: State,
  writes: ReadonlyArray<ObservedWrite>,
  plan: LivePlan | undefined,
  hasPlan = true,
): State => {
  const start = (plan === undefined ? state : holdInterp(state, plan)) as State
  const removed = removedRows()
  return writes.reduce<State>((current, write) => {
    const path = Path.make<unknown, unknown>(write.path)
    const subPlan = plan === undefined ? undefined : planAt(plan, current, write.path, bySignature)
    switch (write.kind) {
      case 'delete':
        removed.clear()
        // cast: deleteAt removes one optional key from `State`, keeping `State`'s shape.
        return deleteAt(write.path, current, plan) as State
      case 'keyed-field': {
        requireDefined(write.value)
        const rowPlan = rowPlanOf(subPlan)
        return Path.set(
          path,
          current,
          applyAtOption(stored(write.path, current), list =>
            replayKeyedRowUpdate(list, write.path, write.key, row =>
              withField(row, write.field, write.value, rowPlan, hasPlan),
            ),
          ),
        )
      }
      case 'keyed-field-delete':
        return Path.set(
          path,
          current,
          applyAtOption(stored(write.path, current), list =>
            replayKeyedRowUpdate(list, write.path, write.key, row =>
              withoutField(row, write.field),
            ),
          ),
        )
      case 'keyed-remove':
      case 'keyed-insert': {
        const rowPlan = rowPlanOf(subPlan)
        return Path.set(
          path,
          current,
          applyAtOption(stored(write.path, current), list =>
            replayMembership(list, write, rowPlan, removed.priorOf(list, write), hasPlan),
          ),
        )
      }
      case 'path':
      case 'membership': {
        removed.clear()
        requireDefined(write.value)
        const prior = stored(write.path, current)
        const base = hasPlan ? decodeWire(write.value) : reviveAgainst(prior, write.value)
        const held = subPlan === undefined ? base : holdInterp(base, subPlan)
        const nextValue = hasPlan ? held : rebuildHeld(prior, held)
        return Path.set(path, current, nextValue)
      }
    }
  }, start)
}
