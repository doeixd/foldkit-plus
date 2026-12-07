/**
 * Cold-page keyed-table codecs, hold-plan rehydration, and plain-`Option`
 * helpers for `@doeixd/metakit/lowered/observed`.
 *
 * Imports nothing from Effect: only `keyedTable` and `loweredBase`.
 */
import {
  entryAt,
  isTable,
  KeyedTable,
  ordOf,
  partsOf,
  rankOf,
  rowAt,
  type Parts,
} from './keyedTable.js'
import { equalityRefusal, ill, isPlain, Refusal, wellFormed } from './loweredBase.js'
import type { ObservedWrite } from './transitionObserveSchema.js'

/** Which row fields form a structured key (`Key.by`), as plain JSON data. */
export type KeySelectorShape =
  | { readonly field: string }
  | { readonly tuple: ReadonlyArray<string> }
  | { readonly struct: ReadonlyArray<readonly [name: string, field: string]> }

/**
 * Where a state holds keyed lists, declared sets, or `Option`s (including
 * inside structs, arrays, tuples, and tagged union variants), extending
 * `@doeixd/metakit/lowered`'s `Plan` with `KeyedStructured`, `Set`, `Option`,
 * `Array`, and `Tuple`.
 */
export type ObservedPlan =
  | {
      readonly _tag: 'Keyed'
      readonly field: string
      readonly row?: ObservedPlan | undefined
      readonly fallbackOnIllTyped?: true | undefined
    }
  | {
      readonly _tag: 'KeyedStructured'
      readonly selector: KeySelectorShape
      readonly row?: ObservedPlan | undefined
      readonly fallbackOnIllTyped?: true | undefined
    }
  | { readonly _tag: 'Set'; readonly element?: ObservedPlan | undefined }
  | {
      readonly _tag: 'Option'
      readonly inner?: ObservedPlan | undefined
      readonly onlyIfOption?: true | undefined
    }
  | { readonly _tag: 'Array'; readonly element: ObservedPlan }
  | {
      readonly _tag: 'Tuple'
      readonly elements: ReadonlyArray<readonly [number, ObservedPlan]>
      readonly from?: number | undefined
      readonly rest?: ObservedPlan | undefined
    }
  | {
      readonly _tag: 'Fields'
      readonly fields: ReadonlyArray<readonly [string, ObservedPlan]>
      readonly rest?: ObservedPlan | undefined
      readonly known?: ReadonlyArray<string> | undefined
    }
  | {
      readonly _tag: 'Variants'
      readonly tag: string
      readonly members: ReadonlyArray<readonly [unknown, ObservedPlan]>
    }
  | {
      readonly _tag: 'Union'
      readonly members: ReadonlyArray<ObservedPlan>
    }

export interface TableCodec {
  readonly encodeKey: (raw: unknown) => unknown
  readonly rowKeyOf: (row: unknown) => unknown
  readonly make: (parts: Parts) => KeyedTable
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
const ARRAY_INDEX = /^(0|[1-9]\d*)$/
const EFFECT_OPTION_KEY = '~effect/Option'
const TAG_KEY = '_tag'

/** Sentinel returned by `unwrapSome` when a value is not a `Some` option. */
export const NOT_SOME: unique symbol = Symbol('not-some')

/** Sentinel returned by `decodeWireLeaf` when a plain record is not an encoded wire leaf. */
export const WIRE_NOT_SENTINEL: unique symbol = Symbol('not-wire-sentinel')

export const WIRE_UNDEFINED_ID = 'metakit/Undefined'
export const WIRE_NON_FINITE_ID = 'metakit/NonFinite'
export const WIRE_ESCAPE_ID = 'metakit/Escape'

export const WIRE_UNDEFINED: Readonly<{ readonly _id: 'metakit/Undefined' }> = Object.freeze({
  _id: WIRE_UNDEFINED_ID,
})

const WIRE_NAN = Object.freeze({ _id: WIRE_NON_FINITE_ID, value: 'NaN' as const })
const WIRE_POS_INF = Object.freeze({ _id: WIRE_NON_FINITE_ID, value: 'Infinity' as const })
const WIRE_NEG_INF = Object.freeze({ _id: WIRE_NON_FINITE_ID, value: '-Infinity' as const })
const WIRE_NEG_ZERO = Object.freeze({ _id: WIRE_NON_FINITE_ID, value: '-0' as const })

export const isWireSentinelId = (id: unknown): boolean =>
  id === WIRE_UNDEFINED_ID || id === WIRE_NON_FINITE_ID || id === WIRE_ESCAPE_ID

export const encodeNonFinite = (
  value: number,
):
  | Readonly<{
      readonly _id: 'metakit/NonFinite'
      readonly value: 'NaN' | 'Infinity' | '-Infinity' | '-0'
    }>
  | undefined => {
  if (Number.isNaN(value)) return WIRE_NAN
  if (value === Number.POSITIVE_INFINITY) return WIRE_POS_INF
  if (value === Number.NEGATIVE_INFINITY) return WIRE_NEG_INF
  if (Object.is(value, -0)) return WIRE_NEG_ZERO
  return undefined
}

/** Decode a lossless JSON wire leaf (`undefined`, `NaN`, `Infinity`, `-Infinity`, `-0`), or `WIRE_NOT_SENTINEL`. */
export const decodeWireLeaf = (record: Readonly<Record<string, unknown>>): unknown => {
  const id = readOwn(record, '_id')
  if (id === WIRE_UNDEFINED_ID && Object.keys(record).length === 1) return undefined
  if (
    id === WIRE_NON_FINITE_ID &&
    Object.keys(record).length === 2 &&
    Object.hasOwn(record, 'value')
  ) {
    const raw = record.value
    if (raw === 'NaN') return Number.NaN
    if (raw === 'Infinity') return Number.POSITIVE_INFINITY
    if (raw === '-Infinity') return Number.NEGATIVE_INFINITY
    if (raw === '-0') return -0
  }
  return WIRE_NOT_SENTINEL
}

export const isWireEscape = (
  record: Readonly<Record<string, unknown>>,
): record is Readonly<{ readonly _id: 'metakit/Escape'; readonly value: unknown }> =>
  readOwn(record, '_id') === WIRE_ESCAPE_ID &&
  Object.keys(record).length === 2 &&
  Object.hasOwn(record, 'value')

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

// state: structured key selectors carried for cold-page `KeyedTable`s built without Effect's `Key.by`; dies with each table.
const selectors = new WeakMap<KeyedTable, KeySelectorShape>()

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export const readOwn = (value: object, field: string): unknown =>
  Object.hasOwn(value, field) ? (value as Readonly<Record<string, unknown>>)[field] : undefined

export const isEffectOption = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && EFFECT_OPTION_KEY in value

export const isJsonEffectOption = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null || !isPlain(value)) return false
  if (readOwn(value, '_id') !== 'Option') return false
  const tag = readOwn(value, TAG_KEY)
  const keys = Object.keys(value)
  if (tag === 'None') return keys.length === 2
  return tag === 'Some' && Object.hasOwn(value, 'value') && keys.length === 3
}

/** Whether `value` is unambiguously an Effect `Option` (live or `Option.toJSON()`), never a plain user struct. */
export const isExplicitOption = (value: unknown): boolean =>
  isEffectOption(value) || isJsonEffectOption(value)

/** Whether `value` is a cold-page plain `Option` (`{ _tag: 'None' }` or `{ _tag: 'Some', value }`). */
export const isPlainOption = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null || !isPlain(value)) return false
  const tag = readOwn(value, TAG_KEY)
  const keys = Object.keys(value)
  if (tag === 'None') return keys.length === 1
  return tag === 'Some' && Object.hasOwn(value, 'value') && keys.length === 2
}

/** Whether `value` is an `Option` container (plain, JSON-serialized Effect, or live Effect `Option`). */
export const isOptionShape = (value: unknown): boolean =>
  isPlainOption(value) || isJsonEffectOption(value) || isEffectOption(value)

/** The wrapped value when `value` is a `Some` option (plain, JSON-Effect or live Effect), else `NOT_SOME`. */
export const unwrapSome = (value: unknown): unknown => {
  if (isEffectOption(value)) {
    return value[TAG_KEY] === 'Some' ? value.value : NOT_SOME
  }
  if (isPlainOption(value) || isJsonEffectOption(value)) {
    const record = value as Readonly<Record<string, unknown>>
    return readOwn(record, TAG_KEY) === 'Some' ? record.value : NOT_SOME
  }
  return NOT_SOME
}

/** The canonical key string for a structured key value, matching `Key.encode` (`hash.ts` canonical JSON with `-0` as `0`). */
export const canonicalKey = (value: unknown): string | undefined => {
  if (typeof value === 'string') {
    if (value.includes('\u0000') || LONE_SURROGATE.test(value)) return undefined
    return JSON.stringify(value)
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined
    return JSON.stringify(value + 0)
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (Array.isArray(value)) {
    const out: Array<string> = []
    for (let i = 0; i < value.length; i++) {
      const part = canonicalKey(value[i])
      if (part === undefined) return undefined
      out.push(part)
    }
    return `[${out.join(',')}]`
  }
  if (typeof value === 'object' && value !== null && isPlain(value)) {
    const record = value as Readonly<Record<string, unknown>>
    const keys = Object.keys(record).sort(byCodeUnits)
    const out: Array<string> = []
    for (const key of keys) {
      const part = canonicalKey(record[key])
      if (part === undefined) return undefined
      out.push(`${JSON.stringify(key)}:${part}`)
    }
    return `{${out.join(',')}}`
  }
  return undefined
}

export const selectorId = (selector: KeySelectorShape): string => {
  if ('field' in selector) return JSON.stringify({ field: selector.field })
  if ('tuple' in selector) return JSON.stringify({ tuple: selector.tuple })
  return JSON.stringify({ struct: selector.struct })
}

export const readSelector = (selector: KeySelectorShape, row: object): unknown => {
  if ('field' in selector) return readOwn(row, selector.field)
  if ('tuple' in selector) return selector.tuple.map(field => readOwn(row, field))
  return Object.fromEntries(selector.struct.map(([name, field]) => [name, readOwn(row, field)]))
}

export const duplicate = (field: string, key: unknown): Refusal =>
  new Refusal(
    'duplicate-key',
    'keyed',
    `two rows would hold the key ${typeof key === 'string' ? JSON.stringify(key) : String(key)} on field "${field}"`,
  )

const scalarKeyFrom = (raw: unknown): unknown => {
  if (raw === undefined || raw === null) return null
  const refused = equalityRefusal('keyed', raw)
  if (refused !== undefined) return refused
  if (typeof raw === 'string') return wellFormed(raw)
  if (typeof raw === 'number') return raw + 0
  if (typeof raw === 'boolean') return raw
  return ill('keyed', 'a scalar key', raw)
}

export const scalarLookupKey = (raw: unknown): unknown => {
  const key = scalarKeyFrom(raw)
  return key === null || key instanceof Refusal ? undefined : key
}

export const scalarFieldKey = (row: object, field: string, unwrapPlainOption: boolean): unknown => {
  const raw = readOwn(row, field)
  if (isEffectOption(raw)) {
    const inner = unwrapSome(raw)
    return scalarLookupKey(inner !== NOT_SOME ? inner : null)
  }
  if (unwrapPlainOption) {
    const inner = unwrapSome(raw)
    return scalarLookupKey(inner !== NOT_SOME ? inner : isOptionShape(raw) ? null : raw)
  }
  return scalarLookupKey(raw)
}

const writtenScalarKey = (row: unknown, field: string): unknown => {
  if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
  const raw = readOwn(row, field)
  const inner = unwrapSome(raw)
  const key = scalarKeyFrom(inner !== NOT_SOME ? inner : isOptionShape(raw) ? null : raw)
  if (key instanceof Refusal) throw key
  return key
}

const keyedScalar = (field: string, rows: ReadonlyArray<unknown>): KeyedTable => {
  const keys: Array<unknown> = []
  const seen = new Set<unknown>()
  for (const row of rows) {
    const key = writtenScalarKey(row, field)
    if (seen.has(key)) throw duplicate(field, key)
    seen.add(key)
    keys.push(key)
  }
  return new KeyedTable(field, ...partsOf(keys, rows))
}

/**
 * Build a `KeyedTable` keyed by a structured `selector` (`Key.by` shape) with
 * no Effect import, indexing each row by its canonical JSON key string.
 */
export const keyedStructured = <Row>(
  selector: KeySelectorShape,
  rows: ReadonlyArray<Row>,
): KeyedTable<Row> => {
  const field = selectorId(selector)
  const keys: Array<unknown> = []
  const seen = new Set<unknown>()
  for (const row of rows) {
    if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
    const raw = readSelector(selector, row)
    const key = canonicalKey(raw)
    if (key === undefined) throw ill('keyed', 'a key admitted by Key.by', raw)
    if (seen.has(key)) throw duplicate(field, key)
    seen.add(key)
    keys.push(key)
  }
  const table = new KeyedTable<Row>(field, ...partsOf(keys, rows))
  selectors.set(table, selector)
  return table
}

export const rebuildTable = (prior: KeyedTable, rows: ReadonlyArray<unknown>): KeyedTable => {
  if (prior.structured !== undefined) {
    const keys: Array<unknown> = []
    const seen = new Set<unknown>()
    for (const row of rows) {
      if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
      const key = prior.structured.rowKey(row)
      if (typeof key !== 'string') {
        const refusal = key as {
          readonly reason: string
          readonly at: string
          readonly detail: string
        }
        throw new Refusal(refusal.reason, refusal.at, refusal.detail)
      }
      if (seen.has(key)) throw duplicate(prior.keyField, key)
      seen.add(key)
      keys.push(key)
    }
    return new KeyedTable(prior.keyField, ...partsOf(keys, rows), prior.structured)
  }
  const selector = selectors.get(prior)
  if (selector !== undefined) return keyedStructured(selector, rows)
  return keyedScalar(prior.keyField, rows)
}

const decodeWireRecord = (
  record: Readonly<Record<string, unknown>>,
  convertJsonOptions: boolean,
): unknown => {
  const leaf = decodeWireLeaf(record)
  if (leaf !== WIRE_NOT_SENTINEL) return leaf
  if (isWireEscape(record)) {
    const inner = record.value
    if (inner !== null && typeof inner === 'object' && isPlain(inner)) {
      const innerRec = inner as Readonly<Record<string, unknown>>
      let nextInner: Record<string, unknown> | undefined
      for (const key of Object.keys(innerRec)) {
        const decoded = decodeWireValue(innerRec[key], convertJsonOptions)
        if (!Object.is(decoded, innerRec[key])) {
          nextInner ??= { ...innerRec }
          setOwn(nextInner, key, decoded)
        }
      }
      return nextInner ?? inner
    }
    return decodeWireValue(inner, convertJsonOptions)
  }
  if (convertJsonOptions && isJsonEffectOption(record)) {
    return readOwn(record, TAG_KEY) === 'Some'
      ? { _tag: 'Some', value: decodeWireValue(record.value, true) }
      : { _tag: 'None' }
  }
  let next: Record<string, unknown> | undefined
  for (const key of Object.keys(record)) {
    const decoded = decodeWireValue(record[key], convertJsonOptions)
    if (!Object.is(decoded, record[key])) {
      next ??= { ...record }
      setOwn(next, key, decoded)
    }
  }
  return next ?? record
}

const decodeWireValue = (value: unknown, convertJsonOptions: boolean): unknown => {
  if (value === null || typeof value !== 'object') return value
  if (isTable(value)) {
    const rows = value.toArray()
    let nextRows: Array<unknown> | undefined
    for (let i = 0; i < rows.length; i++) {
      const decoded = decodeWireValue(rows[i], convertJsonOptions)
      if (!Object.is(decoded, rows[i])) {
        nextRows ??= rows.slice()
        nextRows[i] = decoded
      }
    }
    return nextRows === undefined ? value : rebuildTable(value, nextRows)
  }
  if (isEffectOption(value)) {
    return value[TAG_KEY] === 'Some'
      ? { _tag: 'Some', value: decodeWireValue(value.value, convertJsonOptions) }
      : { _tag: 'None' }
  }
  if (Array.isArray(value)) {
    let next: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const decoded = decodeWireValue(value[i], convertJsonOptions)
      if (!Object.is(decoded, value[i])) {
        next ??= value.slice()
        next[i] = decoded
      }
    }
    return next ?? value
  }
  if (!isPlain(value)) return value
  return decodeWireRecord(value as Readonly<Record<string, unknown>>, convertJsonOptions)
}

/**
 * Decode lossless wire sentinels (`metakit/Undefined`, `metakit/NonFinite`, `metakit/Escape`)
 * and live Effect `Option`s without sniffing plain `{ _id: 'Option', _tag: ... }` user records.
 */
export const decodeWire = (value: unknown): unknown => decodeWireValue(value, false)

/**
 * Normalize live Effect `Option`s and `Option.toJSON()` objects (`{ _id: 'Option', ... }`)
 * into cold-page plain `Option`s (`{ _tag: 'None' } | { _tag: 'Some', value }`),
 * leaving already-plain objects and tables untouched by reference.
 */
export const normalizeOptions = (value: unknown): unknown => decodeWireValue(value, true)

const holdArray = (
  items: ReadonlyArray<unknown>,
  elementPlan: ObservedPlan,
): ReadonlyArray<unknown> => {
  let next: Array<unknown> | undefined
  for (let i = 0; i < items.length; i++) {
    const kept = hold(items[i], elementPlan)
    if (!Object.is(kept, items[i])) {
      next ??= items.slice()
      next[i] = kept
    }
  }
  return next ?? items
}

const holdKeyed = (
  value: unknown,
  rowPlan: ObservedPlan | undefined,
  fallbackOnIllTyped: boolean | undefined,
  build: (rows: ReadonlyArray<unknown>) => KeyedTable,
): unknown => {
  if (Array.isArray(value)) {
    const rows = rowPlan === undefined ? value : holdArray(value, rowPlan)
    if (fallbackOnIllTyped !== true) return build(rows)
    try {
      return build(rows)
    } catch (error) {
      if (error instanceof Refusal && error.reason === 'ill-typed') return value
      throw error
    }
  }
  if (isTable(value) && rowPlan !== undefined) {
    const rows = value.toArray()
    const kept = holdArray(rows, rowPlan)
    return kept === rows ? value : rebuildTable(value, kept)
  }
  return value
}

/**
 * `value` with every plain array at a keyed or set position of `plan` rebuilt
 * into a `KeyedTable` (scalar or structured) or `Set`, and every `Option`
 * normalized to plain `{ _tag }`. Leaves already-held values untouched,
 * returning `value` by reference where nothing changed.
 */
export const hold = (value: unknown, plan: ObservedPlan): unknown => {
  switch (plan._tag) {
    case 'Set': {
      if (Array.isArray(value)) {
        return new Set(plan.element === undefined ? value : holdArray(value, plan.element))
      }
      if (value instanceof Set && plan.element !== undefined) {
        const items: Array<unknown> = []
        let changed = false
        for (const item of value) {
          const kept = hold(item, plan.element)
          if (!Object.is(kept, item)) changed = true
          items.push(kept)
        }
        return changed ? new Set(items) : value
      }
      return value
    }
    case 'Keyed':
      return holdKeyed(value, plan.row, plan.fallbackOnIllTyped, rows =>
        keyedScalar(plan.field, rows),
      )
    case 'KeyedStructured':
      return holdKeyed(value, plan.row, plan.fallbackOnIllTyped, rows =>
        keyedStructured(plan.selector, rows),
      )
    case 'Option': {
      if (plan.onlyIfOption === true && !isExplicitOption(value)) return value
      const inner = unwrapSome(value)
      if (inner === NOT_SOME) {
        return isExplicitOption(value) ? { _tag: 'None' } : value
      }
      const kept = plan.inner === undefined ? inner : hold(inner, plan.inner)
      return isPlainOption(value) && Object.is(kept, inner) ? value : { _tag: 'Some', value: kept }
    }
    case 'Array':
      return Array.isArray(value) ? holdArray(value, plan.element) : value
    case 'Tuple': {
      if (!Array.isArray(value)) return value
      let next: Array<unknown> | undefined
      const put = (i: number, inner: ObservedPlan) => {
        const kept = hold(value[i], inner)
        if (!Object.is(kept, value[i])) {
          next ??= value.slice()
          next[i] = kept
        }
      }
      for (const [index, inner] of plan.elements) if (index < value.length) put(index, inner)
      if (plan.rest !== undefined) {
        for (let i = plan.from ?? 0; i < value.length; i++) put(i, plan.rest)
      }
      return next ?? value
    }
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
        setOwn(next, field, kept)
      }
      if (plan.rest !== undefined) {
        for (const key of Object.keys(record)) {
          if (plan.known !== undefined && plan.known.includes(key)) continue
          const kept = hold(record[key], plan.rest)
          if (Object.is(kept, record[key])) continue
          next ??= { ...record }
          setOwn(next, key, kept)
        }
      }
      return next ?? record
    }
    case 'Variants': {
      const resolved = resolveVariantPlan(plan, value)
      return resolved === undefined ? value : hold(value, resolved)
    }
    case 'Union': {
      for (const member of plan.members) {
        const next = hold(value, member)
        if (!Object.is(next, value)) return next
      }
      return value
    }
  }
}

export const planMayBeOption = (plan: ObservedPlan | undefined): boolean => {
  if (plan === undefined) return false
  switch (plan._tag) {
    case 'Option':
      return true
    case 'Union':
      return plan.members.some(planMayBeOption)
    case 'Keyed':
    case 'KeyedStructured':
    case 'Set':
    case 'Array':
    case 'Tuple':
    case 'Fields':
    case 'Variants':
      return false
  }
}

export const optionInnerPlan = (plan: ObservedPlan | undefined): ObservedPlan | undefined => {
  if (plan === undefined) return undefined
  switch (plan._tag) {
    case 'Option':
      return plan.inner
    case 'Union': {
      for (const member of plan.members) {
        if (member._tag === 'Option') return member.inner
      }
      return plan
    }
    case 'Keyed':
    case 'KeyedStructured':
    case 'Set':
    case 'Array':
    case 'Tuple':
    case 'Fields':
    case 'Variants':
      return plan
  }
}

export const rowPlanOf = (plan: ObservedPlan | undefined): ObservedPlan | undefined => {
  const target = optionInnerPlan(plan)
  if (target === undefined) return undefined
  switch (target._tag) {
    case 'Keyed':
    case 'KeyedStructured':
      return target.row
    case 'Array':
      return target.element
    case 'Union': {
      for (const member of target.members) {
        const row = rowPlanOf(member)
        if (row !== undefined) return row
      }
      return undefined
    }
    case 'Set':
    case 'Option':
    case 'Tuple':
    case 'Fields':
    case 'Variants':
      return undefined
  }
}

export const resolveVariantPlan = (
  plan: ObservedPlan | undefined,
  state: unknown,
): ObservedPlan | undefined => {
  let current = plan
  while (current !== undefined && current._tag === 'Variants') {
    if (state === null || typeof state !== 'object') return undefined
    const tag = readOwn(state, current.tag)
    const member = current.members.find(([each]) => Object.is(each, tag))
    current = member?.[1]
  }
  return current
}

const tuplePlanAt = (
  plan: Extract<ObservedPlan, { readonly _tag: 'Tuple' }>,
  at: number,
): ObservedPlan | undefined =>
  plan.elements.find(([idx]) => idx === at)?.[1] ??
  (plan.rest !== undefined && at >= (plan.from ?? 0) ? plan.rest : undefined)

export const stepPlan = (
  plan: ObservedPlan | undefined,
  state: unknown,
  segment: string,
): ObservedPlan | undefined => {
  const resolved = resolveVariantPlan(plan, state)
  if (resolved === undefined) return undefined
  switch (resolved._tag) {
    case 'Fields': {
      const direct = resolved.fields.find(([field]) => field === segment)?.[1]
      if (direct !== undefined) return direct
      return resolved.rest !== undefined && !(resolved.known?.includes(segment) ?? false)
        ? resolved.rest
        : undefined
    }
    case 'Keyed':
    case 'KeyedStructured':
      return ARRAY_INDEX.test(segment) ? resolved.row : undefined
    case 'Array':
      return ARRAY_INDEX.test(segment) ? resolved.element : undefined
    case 'Tuple':
      return ARRAY_INDEX.test(segment) ? tuplePlanAt(resolved, Number(segment)) : undefined
    case 'Union': {
      for (const member of resolved.members) {
        const next = stepPlan(member, state, segment)
        if (next !== undefined) return next
      }
      return undefined
    }
    case 'Option':
    case 'Set':
    case 'Variants':
      return undefined
  }
}

const childAt = (state: unknown, segment: string): unknown => {
  if (isTable(state)) {
    const at = Number(segment)
    return ARRAY_INDEX.test(segment) && at < state.size ? entryAt(state, at)[2] : undefined
  }
  if (Array.isArray(state)) return ARRAY_INDEX.test(segment) ? state[Number(segment)] : undefined
  return state !== null && typeof state === 'object' ? readOwn(state, segment) : undefined
}

export const planAt = (
  plan: ObservedPlan,
  state: unknown,
  path: ReadonlyArray<string>,
  index = 0,
): ObservedPlan | undefined => {
  if (index === path.length) return plan
  const resolved = resolveVariantPlan(plan, state)
  if (resolved === undefined) return undefined
  switch (resolved._tag) {
    case 'Option': {
      if (resolved.inner === undefined) return undefined
      const inner =
        resolved.onlyIfOption === true && !isExplicitOption(state) ? NOT_SOME : unwrapSome(state)
      return inner === NOT_SOME ? undefined : planAt(resolved.inner, inner, path, index)
    }
    case 'Union': {
      for (const member of resolved.members) {
        if (member._tag === 'Option' && member.inner !== undefined) {
          const inner =
            member.onlyIfOption === true && !isExplicitOption(state) ? NOT_SOME : unwrapSome(state)
          if (inner !== NOT_SOME) return planAt(member.inner, inner, path, index)
        }
      }
      break
    }
    case 'Keyed':
    case 'KeyedStructured':
    case 'Set':
    case 'Array':
    case 'Tuple':
    case 'Fields':
    case 'Variants':
      break
  }
  const segment = path[index]!
  const next = stepPlan(resolved, state, segment)
  return next === undefined ? undefined : planAt(next, childAt(state, segment), path, index + 1)
}

export const codecOf = (table: KeyedTable): TableCodec => {
  if (table.structured !== undefined) {
    const structured = table.structured
    return {
      encodeKey: raw => structured.encode(raw),
      rowKeyOf: row => {
        if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
        const key = structured.rowKey(row)
        if (typeof key !== 'string') {
          const refusal = key as {
            readonly reason: string
            readonly at: string
            readonly detail: string
          }
          throw new Refusal(refusal.reason, refusal.at, refusal.detail)
        }
        return key
      },
      make: parts => new KeyedTable(table.keyField, parts[0], parts[1], structured),
    }
  }
  const selector = selectors.get(table)
  if (selector !== undefined) {
    return {
      encodeKey: raw => canonicalKey(raw),
      rowKeyOf: row => {
        if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
        const raw = readSelector(selector, row)
        const key = canonicalKey(raw)
        if (key === undefined) throw ill('keyed', 'a key admitted by Key.by', raw)
        return key
      },
      make: parts => {
        const next = new KeyedTable(table.keyField, parts[0], parts[1])
        selectors.set(next, selector)
        return next
      },
    }
  }
  return {
    encodeKey: scalarLookupKey,
    rowKeyOf: row => writtenScalarKey(row, table.keyField),
    make: parts => new KeyedTable(table.keyField, parts[0], parts[1]),
  }
}

type Membership = Extract<ObservedWrite, { readonly kind: 'keyed-remove' | 'keyed-insert' }>

/** A structured rewrite removes the old keys first, then inserts the new rows at their original indices. */
export const removedRows = () => {
  let batch:
    | {
        readonly path: ReadonlyArray<string>
        readonly before: KeyedTable
        readonly rows: Map<number, unknown>
        inserting: boolean
      }
    | undefined
  return {
    clear: (): void => {
      batch = undefined
    },
    priorOf: (list: unknown, write: Membership): unknown => {
      if (
        batch !== undefined &&
        (batch.path.length !== write.path.length ||
          batch.path.some((segment, index) => segment !== write.path[index]))
      ) {
        batch = undefined
      }
      if (write.kind === 'keyed-insert') {
        if (batch === undefined) return undefined
        batch.inserting = true
        const prior = batch.rows.get(write.index)
        batch.rows.delete(write.index)
        return prior
      }
      if (!isTable(list) || list.keyField !== write.key.field) return undefined
      if (batch === undefined || batch.inserting) {
        batch = { path: write.path, before: list, rows: new Map(), inserting: false }
      }
      const { before, rows } = batch
      const key = codecOf(before).encodeKey(write.key.value)
      const ord = key === undefined ? undefined : ordOf(before, key)
      if (ord !== undefined) rows.set(rankOf(before, ord), rowAt(before, ord))
      return undefined
    },
  }
}
