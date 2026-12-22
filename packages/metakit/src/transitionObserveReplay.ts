/**
 * Path deletion (`deleteAt`), keyed membership replay (`replayMembership`),
 * and post-step optional-`undefined` state cleanup (`cleanObservedState`) for
 * `Machine.stepObserved` and `Machine.applyObserved`.
 */
import { Option } from 'effect'
import { isEffectOption } from './effectValue.js'
import type { ObservedPlan } from './loweredObservedTable.js'
import { isRefusal } from './nodeOps.js'
import { isHeldList } from './pathStore.js'
import { holdInterp, resolveVariantPlan, stepPlan } from './transitionObservePlan.js'
import { readMember, scalarKey } from './transitionObservePrepare.js'
import {
  decodeWire,
  isPlainRecord,
  rebuildHeldRowFromList,
  reviveAgainst,
  type ObservedWrite,
} from './transitionObserveSchema.js'

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

export const requireDefined = (value: unknown): void => {
  if (value === undefined) {
    throw new Error(
      '[metakit] applyObserved: undefined write value; use kind "delete" or "keyed-field-delete"',
    )
  }
}

export const deleteAt = (
  segments: ReadonlyArray<string>,
  state: unknown,
  rootPlan?: ObservedPlan,
): unknown => {
  if (segments.length === 0) {
    throw new Error('[metakit] applyObserved: cannot delete the root state')
  }
  const remove = (current: unknown, index: number, nodePlan: ObservedPlan | undefined): unknown => {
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
    const nextPlan = stepPlan(curPlan, current, key)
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

export const replayMembership = (
  list: unknown,
  write: Extract<ObservedWrite, { readonly kind: 'keyed-remove' | 'keyed-insert' }>,
  rowPlan: ObservedPlan | undefined,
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
