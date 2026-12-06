/**
 * Zero-Effect observed-write fold for a cold page (`@doeixd/metakit/lowered/observed`):
 * applies the writes `Machine.stepObserved` or a server stream reports onto a
 * state held as plain objects, arrays and `KeyedTable`s, rebuilding JSON-parsed
 * keyed lists (scalar or structured) into `KeyedTable`s when given a hold plan
 * or updating an existing `KeyedTable`.
 *
 * Imports nothing from Effect and nothing of the interpreter, evaluator or
 * Schema readers, so a cold page folding streamed chunks pays only for this
 * module, `loweredBase` and `keyedTable`.
 */
import {
  entryAt,
  insertedAt,
  isTable,
  KeyedTable,
  ordOf,
  partsOf,
  removedAt,
  replacedAt,
  rowAt,
  type Parts,
} from './keyedTable.js'
import { equalityRefusal, ill, isPlain, Refusal, wellFormed } from './loweredBase.js'
import type { ObservedWrite } from './transitionObserve.js'

export type { ObservedWrite }

/** Which row fields form a structured key (`Key.by`), as plain JSON data. */
export type KeySelectorShape =
  | { readonly field: string }
  | { readonly tuple: ReadonlyArray<string> }
  | { readonly struct: ReadonlyArray<readonly [name: string, field: string]> }

/**
 * Where a state holds keyed lists, extending `@doeixd/metakit/lowered`'s `Plan`
 * with `KeyedStructured` so JSON-parsed states and streamed `path`/`membership`
 * writes rebuild both scalar and structured keyed lists into `KeyedTable`s.
 */
export type ObservedPlan =
  | { readonly _tag: 'Keyed'; readonly field: string }
  | { readonly _tag: 'KeyedStructured'; readonly selector: KeySelectorShape }
  | { readonly _tag: 'Fields'; readonly fields: ReadonlyArray<readonly [string, ObservedPlan]> }
  | {
      readonly _tag: 'Variants'
      readonly tag: string
      readonly members: ReadonlyArray<readonly [unknown, ObservedPlan]>
    }

/** Options for `applyObserved` on a cold page. */
export interface ObservedOptions {
  /** Hold plan for rehydrating JSON-parsed keyed lists in the initial state and in `path`/`membership` writes. */
  readonly plan?: ObservedPlan | undefined
}

const ARRAY_INDEX = /^(0|[1-9]\d*)$/
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
const MISSING: unique symbol = Symbol('missing')

// state: structured key selectors carried for cold-page `KeyedTable`s built without Effect's `Key.by`; dies with each table.
const selectors = new WeakMap<KeyedTable, KeySelectorShape>()

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const readOwn = (value: object, field: string): unknown =>
  Object.hasOwn(value, field) ? (value as Readonly<Record<string, unknown>>)[field] : undefined

/** The canonical key string for a structured key value, matching `Key.encode` (`hash.ts` canonical JSON with `-0` as `0`). */
const canonicalKey = (value: unknown): string | undefined => {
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

const selectorId = (selector: KeySelectorShape): string => {
  if ('field' in selector) return JSON.stringify({ field: selector.field })
  if ('tuple' in selector) return JSON.stringify({ tuple: selector.tuple })
  return JSON.stringify({ struct: selector.struct })
}

const readSelector = (selector: KeySelectorShape, row: object): unknown => {
  if ('field' in selector) return readOwn(row, selector.field)
  if ('tuple' in selector) return selector.tuple.map(field => readOwn(row, field))
  return Object.fromEntries(selector.struct.map(([name, field]) => [name, readOwn(row, field)]))
}

const duplicate = (field: string, key: unknown): Refusal =>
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

const scalarLookupKey = (raw: unknown): unknown => {
  const key = scalarKeyFrom(raw)
  return key === null || key instanceof Refusal ? undefined : key
}

const writtenScalarKey = (row: unknown, field: string): unknown => {
  if (row === null || typeof row !== 'object') throw ill('keyed', 'a record', row)
  const key = scalarKeyFrom(readOwn(row, field))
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

const rebuildTable = (prior: KeyedTable, rows: ReadonlyArray<unknown>): KeyedTable => {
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

/**
 * `value` with every plain array at a keyed position of `plan` rebuilt into a
 * `KeyedTable` (scalar or structured). Leaves values that are already tables
 * untouched, returning `value` by reference where nothing changed.
 */
export const hold = (value: unknown, plan: ObservedPlan): unknown => {
  switch (plan._tag) {
    case 'Keyed':
      return Array.isArray(value) ? keyedScalar(plan.field, value) : value
    case 'KeyedStructured':
      return Array.isArray(value) ? keyedStructured(plan.selector, value) : value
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
      const tag = readOwn(value, plan.tag)
      const member = plan.members.find(([each]) => Object.is(each, tag))
      return member === undefined ? value : hold(value, member[1])
    }
  }
}

const planAt = (
  plan: ObservedPlan,
  state: unknown,
  path: ReadonlyArray<string>,
  index = 0,
): ObservedPlan | undefined => {
  if (index === path.length) return plan
  switch (plan._tag) {
    case 'Variants': {
      if (state === null || typeof state !== 'object') return undefined
      const tag = readOwn(state, plan.tag)
      const member = plan.members.find(([each]) => Object.is(each, tag))
      return member === undefined ? undefined : planAt(member[1], state, path, index)
    }
    case 'Keyed':
    case 'KeyedStructured':
      return undefined
    case 'Fields': {
      const segment = path[index]!
      const found = plan.fields.find(([field]) => field === segment)
      if (found === undefined) return undefined
      const nextState =
        state !== null && typeof state === 'object' ? readOwn(state, segment) : undefined
      return planAt(found[1], nextState, path, index + 1)
    }
  }
}

interface TableCodec {
  readonly encodeKey: (raw: unknown) => unknown
  readonly rowKeyOf: (row: unknown) => unknown
  readonly make: (parts: Parts) => KeyedTable
}

const codecOf = (table: KeyedTable): TableCodec => {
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

const withField = (row: unknown, field: string, value: unknown): unknown => {
  const record = row as Record<string, unknown>
  const owned = Object.hasOwn(record, field)
  if (value === undefined ? !owned : owned && Object.is(record[field], value)) return row
  const { [field]: _, ...rest } = record
  return value === undefined ? rest : { ...rest, [field]: value }
}

const replayKeyedField = (
  list: unknown,
  write: Extract<ObservedWrite, { readonly kind: 'keyed-field' }>,
): unknown => {
  const where = `${write.path.join('.')} at ${write.key.field} = ${String(write.key.value)}`
  if (isTable(list)) {
    if (list.keyField !== write.key.field)
      throw new Error(`[metakit] applyObserved: no declared key of ${where}`)
    const codec = codecOf(list)
    const key = codec.encodeKey(write.key.value)
    const ord = key === undefined ? undefined : ordOf(list, key)
    if (ord === undefined) throw new Error(`[metakit] applyObserved: no row of ${where}`)
    const prior = rowAt(list, ord)
    const nextRow = withField(prior, write.field, write.value)
    if (Object.is(prior, nextRow)) return list
    const nextKey = codec.rowKeyOf(nextRow)
    if (nextKey !== key && ordOf(list, nextKey) !== undefined)
      throw new Error(`[metakit] applyObserved: ${where} refused`)
    return codec.make(replacedAt(list, ord, key, nextKey, nextRow))
  }
  if (!Array.isArray(list)) throw new Error(`[metakit] applyObserved: ${where} is not a list`)
  const key = scalarLookupKey(write.key.value)
  if (key === undefined) throw new Error(`[metakit] applyObserved: no row of ${where}`)
  const at = list.findIndex(
    row =>
      typeof row === 'object' &&
      row !== null &&
      Object.is(scalarLookupKey(readOwn(row, write.key.field)), key),
  )
  if (at < 0) throw new Error(`[metakit] applyObserved: no row of ${where}`)
  return list.map((row, index) => (index === at ? withField(row, write.field, write.value) : row))
}

const replayKeyedMembership = (
  list: unknown,
  write: Extract<ObservedWrite, { readonly kind: 'keyed-remove' | 'keyed-insert' }>,
): unknown => {
  const where = `${write.path.join('.')} at ${write.key.field} = ${String(write.key.value)}`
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
      rowKey = codec.rowKeyOf(write.value)
    } catch {
      throw new Error('[metakit] applyObserved: the inserted row has a different key')
    }
    if (!Object.is(rowKey, key))
      throw new Error('[metakit] applyObserved: the inserted row has a different key')
    if (ordOf(list, key) !== undefined) throw duplicate(list.keyField, key)
    const to = Math.max(0, Math.min(list.size, write.index))
    return codec.make(insertedAt(list, to, key, write.value))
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
      Object.is(scalarLookupKey(readOwn(row, write.key.field)), key),
  )
  if (write.kind === 'keyed-remove') {
    if (indexOf < 0) throw new Error('[metakit] applyObserved: the removed row is absent')
    return list.filter((_, i) => i !== indexOf)
  }
  if (typeof write.index !== 'number' || !Number.isInteger(write.index))
    throw new Error('[metakit] applyObserved: invalid insert index')
  if (
    typeof write.value !== 'object' ||
    write.value === null ||
    !Object.is(scalarLookupKey(readOwn(write.value, write.key.field)), key)
  )
    throw new Error('[metakit] applyObserved: the inserted row has a different key')
  if (indexOf >= 0) throw duplicate(write.key.field, key)
  const to = Math.max(0, Math.min(list.length, write.index))
  return [...list.slice(0, to), write.value, ...list.slice(to)]
}

/**
 * `state` with each of `writes` applied in order, using no module of Effect:
 * agrees with `Machine.applyObserved` over `path`, `membership`, `keyed-field`,
 * `keyed-remove` and `keyed-insert` (scalar and structured keys). When `options.plan`
 * is given, JSON-parsed arrays at keyed positions in `state` and in `path` /
 * `membership` writes are rebuilt into `KeyedTable`s; when a write replaces an
 * existing `KeyedTable` with a plain array, it is rebuilt into a `KeyedTable`
 * by the existing table's key even without a plan.
 */
export const applyObserved = <State>(
  state: State,
  writes: ReadonlyArray<ObservedWrite>,
  options?: ObservedOptions,
): State => {
  const plan = options?.plan
  let current: unknown = plan === undefined ? state : hold(state, plan)
  for (const write of writes) {
    const subPlan = plan === undefined ? undefined : planAt(plan, current, write.path)
    switch (write.kind) {
      case 'keyed-field': {
        let prior = readAt(write.path, current)
        if (prior === MISSING) prior = undefined
        if (subPlan !== undefined && Array.isArray(prior)) prior = hold(prior, subPlan)
        current = setAt(write.path, current, replayKeyedField(prior, write))
        break
      }
      case 'keyed-remove':
      case 'keyed-insert': {
        let prior = readAt(write.path, current)
        if (prior === MISSING) prior = undefined
        if (subPlan !== undefined && Array.isArray(prior)) prior = hold(prior, subPlan)
        current = setAt(write.path, current, replayKeyedMembership(prior, write))
        break
      }
      case 'path':
      case 'membership': {
        const prior = readAt(write.path, current)
        let nextValue = subPlan === undefined ? write.value : hold(write.value, subPlan)
        if (isTable(prior) && Array.isArray(nextValue)) nextValue = rebuildTable(prior, nextValue)
        current = setAt(write.path, current, nextValue)
        break
      }
    }
  }
  // cast: replaying writes produced on `State` yields a `State` (with keyed lists held as `KeyedTable`s).
  return current as State
}
