/**
 * Wire preparation for `Machine.stepObserved`: serializes JS `Set`s as arrays
 * and losslessly encodes JSON-unrepresentable values (`undefined`, `NaN`,
 * `Infinity`, `-Infinity`, `-0`, and escaping any user record colliding with a
 * wire sentinel `_id`) so every emitted `ObservedWrite` satisfies its Schema
 * and replays identically before and after `JSON.stringify`/`JSON.parse`, while
 * leaving `stepObserved`'s stepped state and refusals identical to
 * `Transition.step`.
 */
import { Option } from 'effect'
import { isEffectOption } from './effectValue.js'
import {
  encodeNonFinite,
  isJsonEffectOption,
  isWireSentinelId,
  optionInnerPlan,
  WIRE_ESCAPE_ID,
  WIRE_UNDEFINED,
} from './loweredObservedTable.js'
import { isRefusal } from './nodeOps.js'
import { refusedForEquality, wellFormed } from './nodeText.js'
import * as Path from './path.js'
import { isHeldList } from './pathStore.js'
import { holding } from './transitionObserveDomain.js'
import {
  bySignature,
  type LivePlan,
  resolveVariantPlan,
  rowPlanOf,
  stepPlan,
} from './transitionObservePlan.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'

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

/** Where a value is written, by the plan that revives it there; `carried` where that plan is known to revive all of it. */
type Reviving = { readonly plan: LivePlan | undefined } | 'carried'

/**
 * Prepare a written value for `ObservedWrite`: encode `undefined`, non-finite
 * numbers, `-0`, JS `Set`s, and colliding wire-sentinel records into lossless
 * JSON-safe data. A set no plan revives, as in a union with a list, stays a set:
 * only a write of a history holds one, whose codec says which it was.
 */
export const prepareObserved = (value: unknown, reviving: Reviving): unknown => {
  if (value === undefined) return WIRE_UNDEFINED
  if (typeof value === 'number') return encodeNonFinite(value) ?? value
  if (value === null || typeof value !== 'object') return value

  const plan =
    reviving === 'carried' ? undefined : resolveVariantPlan(optionInnerPlan(reviving.plan), value)
  const under = (inner: LivePlan | undefined): Reviving =>
    reviving === 'carried' ? reviving : { plan: inner }

  if (value instanceof Set) {
    const set = holding(plan, ['Set'])
    const items = [...value].map(item => prepareObserved(item, under(set?.element)))
    return reviving === 'carried' || set !== undefined ? items : new Set(items)
  }

  if (isEffectOption(value)) {
    if (Option.isNone(value)) return value
    const inner = prepareObserved(value.value, under(plan))
    return Object.is(inner, value.value) ? value : Option.some(inner)
  }

  if (isHeldList(value)) {
    const rows = value.toArray()
    const row = rowPlanOf(holding(plan, ['Keyed', 'KeyedStructured']))
    let next: Array<unknown> | undefined
    for (let i = 0; i < rows.length; i++) {
      const prepared = prepareObserved(rows[i], under(row))
      if (!Object.is(prepared, rows[i])) {
        next ??= rows.slice()
        next[i] = prepared
      }
    }
    if (next === undefined) return value
    const rebuilt = value.rebuild(next)
    return isRefusal(rebuilt) ? next : rebuilt
  }

  if (Array.isArray(value)) {
    let next: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const prepared = prepareObserved(
        value[i],
        under(stepPlan(plan, value, String(i), bySignature)),
      )
      if (!Object.is(prepared, value[i])) {
        next ??= value.slice()
        next[i] = prepared
      }
    }
    return next ?? value
  }

  if (isPlainRecord(value)) {
    const keys = Object.keys(value)
    let next: Record<string, unknown> | undefined
    for (const key of keys) {
      const raw = value[key]
      const prepared = prepareObserved(raw, under(stepPlan(plan, value, key, bySignature)))
      if (!Object.is(prepared, raw)) {
        next ??= { ...value }
        setOwn(next, key, prepared)
      }
    }
    const encoded = next ?? value
    if (
      Object.hasOwn(encoded, '_id') &&
      (isWireSentinelId(encoded._id) || isJsonEffectOption(encoded))
    ) {
      return { _id: WIRE_ESCAPE_ID, value: encoded }
    }
    return encoded
  }

  return value
}

/** Encode JS `Set`s, `undefined`, non-finite numbers and `-0` inside one observed write. */
export const normalizeChange = (change: ObservedWrite): ObservedWrite => {
  switch (change.kind) {
    case 'delete':
    case 'keyed-field-delete':
    case 'keyed-remove':
      return change
    case 'path':
    case 'membership':
    case 'keyed-insert':
    case 'keyed-field': {
      const prepared = prepareObserved(change.value, 'carried')
      return Object.is(prepared, change.value) ? change : { ...change, value: prepared }
    }
  }
}

export const readMember = (row: object, key: string): unknown =>
  Object.hasOwn(row, key) ? Path.readable((row as Record<string, unknown>)[key]) : undefined

export const scalarKey = (raw: unknown): string | number | boolean | undefined => {
  if (raw === undefined || raw === null) return undefined
  if (refusedForEquality('keyed', raw) !== undefined) return undefined
  if (typeof raw === 'string') return wellFormed(raw)
  if (typeof raw === 'number') return raw + 0
  if (typeof raw === 'boolean') return raw
  return undefined
}
