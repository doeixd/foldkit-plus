/**
 * Persistent incremental `distinct`: how many rows project to each value, the
 * value each row projects to, and the values in an order-statistic index
 * ordered part by part.
 */
import { Option } from 'effect'
import { valueKey, type KeyPart } from './logicalDomain.js'
import { distinctText, recordKey } from './ops/valueKey.js'
import { Match, Result } from 'effect'
import { entryAt, type KeyedTable } from './keyedTable.js'
import { addedDelta, removedDelta, type RowChange, type RowDelta } from './keptDelta.js'
import type { KeyOrder } from './keptKeyOrder.js'
import type { DistinctOp } from './keptMake.js'
import { keptRefused, keptValue, type KeptOutcome } from './keptMakeFolds.js'
import { compareCanonicalKey, emptyMap, normalizeMapKey, type PersistentMap } from './keptMap.js'
import { byCodePoint } from './textOrder.js'
import { type OrderIndex, orderIndexFromEntries } from './keptOrderTree.js'
import {
  emptyAuxTable,
  evalRowTerm,
  moveAuxKey,
  relabelAuxTable,
  removeAuxKey,
  setAuxAt,
  syncPositions,
} from './keptPositions.js'
import { listRows } from './loweredTable.js'
import type { Store } from './keptReceive.js'
import * as Node from './node.js'
import { recordFields } from './recordFields.js'
import { isPlainObject } from './platform.js'

const AT = 'kept.distinct'

/** Persistent state of a kept `DistinctOp`. */
export interface DistinctState<In, Out> {
  readonly _tag: 'Distinct'
  readonly spec: DistinctOp<In, Out>
  readonly positions: KeyedTable<undefined, string>
  /** The text of the value each row projects to. */
  readonly reverse: PersistentMap<unknown, string>
  /** How many rows project to each value, by its text. */
  readonly counts: PersistentMap<string, number>
  readonly values: OrderIndex<string, Out, Out>
  readonly refusals: KeyedTable<Node.Refusal, string>
  /** How a value is stored for the next stage; none where no stage takes it. */
  readonly store?: Store | undefined
  readonly outerEnv?: unknown
}

type Projected = Result.Result<{ readonly value: unknown; readonly text: string }, Node.Refusal>

const defineOwn = (target: Record<string, unknown>, name: string, value: unknown): void => {
  Object.defineProperty(target, name, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

/**
 * How a distinct projection orders a record's fields for presentation:
 * `Rec.make` uses its declared field list; an `Opaque` builder preserves its
 * own construction order; path and expression reads from input data use
 * canonical code-point order so ordering never depends on input key order.
 */
type RecordOrder =
  | { readonly kind: 'canonical' }
  | { readonly kind: 'declared'; readonly fields: ReadonlyArray<string> }
  | { readonly kind: 'built' }

const recordOrderOf = (node: Node.Node): RecordOrder => {
  if (Node.$is('Opaque')(node)) return { kind: 'built' }
  return Option.match(recordFields(node), {
    onNone: (): RecordOrder => ({ kind: 'canonical' }),
    onSome: fields => ({ kind: 'declared', fields: fields.map(([name]) => name) }),
  })
}

const orderedRecordKeys = (
  record: Readonly<Record<string, unknown>>,
  order: RecordOrder,
): ReadonlyArray<string> => {
  const own = Object.keys(record)
  if (order.kind === 'built') return own
  if (order.kind === 'canonical') return own.sort(byCodePoint)
  const rank = new Map<string, number>()
  for (let i = 0; i < order.fields.length; i++) rank.set(order.fields[i]!, i)
  return own.sort((a, b) => {
    const ra = rank.get(a)
    const rb = rank.get(b)
    if (ra !== undefined && rb !== undefined) return ra - rb
    if (ra !== undefined) return -1
    if (rb !== undefined) return 1
    return byCodePoint(a, b)
  })
}

/**
 * A row's value, screened as equality screens it, and its canonical identity
 * text: scalars and positional tuples tagged by shape, and records keyed by
 * `byCodePoint`-sorted entries so identity never depends on runtime
 * property insertion order and special keys like `__proto__` are preserved.
 */
const project = <In, Out>(spec: DistinctOp<In, Out>, row: In, outerEnv: unknown): Projected => {
  const raw = evalRowTerm(spec.project, row, outerEnv)
  if (Node.isRefusal(raw)) return Result.fail(raw)
  const unequal = Node.refusedForEquality(AT, raw)
  if (unequal !== undefined) return Result.fail(unequal)
  // What an opaque term gives may be a keyed list, which is a list to every operator.
  const rows = listRows(raw)
  if (rows !== undefined) {
    const parts = new Array<KeyPart>(rows.length)
    for (let i = 0; i < rows.length; i++) {
      const part = valueKey(rows[i], AT, 'distinct value')
      if (Node.isRefusal(part)) return Result.fail(part)
      parts[i] = part
    }
    return Result.succeed({ value: parts, text: distinctText(parts) })
  }
  if (isPlainObject(raw)) {
    const key = recordKey(raw, AT)
    if (Node.isRefusal(key)) return Result.fail(key)
    const record: Record<string, unknown> = {}
    const presentationNames = orderedRecordKeys(raw, recordOrderOf(spec.project.node))
    for (const name of presentationNames) defineOwn(record, name, key.parts.get(name))
    return Result.succeed({ value: record, text: key.text })
  }
  const part = valueKey(raw, AT, 'distinct value')
  if (Node.isRefusal(part)) return Result.fail(part)
  return Result.succeed({ value: part, text: distinctText(part) })
}

const shapeRank = (value: unknown): number =>
  Array.isArray(value) ? 1 : isPlainObject(value) ? 2 : 0

/**
 * Values part by part: a scalar as `compareCanonicalKey` orders it (text by code
 * point, numbers by value), a tuple by position, and a record by its fields in
 * presentation order (`recordOrderOf`).
 */
const compareDistinctFor =
  (order: RecordOrder = { kind: 'canonical' }) =>
  (a: unknown, b: unknown): number => {
    const ra = shapeRank(a)
    const rb = shapeRank(b)
    if (ra !== rb) return ra - rb
    if (ra === 0) return compareCanonicalKey(a, b)
    if (ra === 1) {
      const x = a as ReadonlyArray<unknown>
      const y = b as ReadonlyArray<unknown>
      for (let i = 0; i < x.length && i < y.length; i++) {
        const c = compareCanonicalKey(x[i], y[i])
        if (c !== 0) return c
      }
      return x.length - y.length
    }
    const x = a as Readonly<Record<string, unknown>>
    const y = b as Readonly<Record<string, unknown>>
    const xs = orderedRecordKeys(x, order)
    const ys = orderedRecordKeys(y, order)
    for (let i = 0; i < xs.length && i < ys.length; i++) {
      const named = byCodePoint(xs[i]!, ys[i]!)
      if (named !== 0) return named
      const c = compareCanonicalKey(Reflect.get(x, xs[i]!), Reflect.get(y, ys[i]!))
      if (c !== 0) return c
    }
    return xs.length - ys.length
  }

const compareDistinct = compareDistinctFor()

const decodeDistinctKey = (raw: unknown): unknown => {
  const key = raw as string
  if (key.startsWith('s:') || key.startsWith('t:')) return JSON.parse(key.slice(2))
  if (key.startsWith('r:')) {
    const entries = JSON.parse(key.slice(2)) as ReadonlyArray<readonly [string, unknown]>
    const record: Record<string, unknown> = {}
    for (const [name, value] of entries) defineOwn(record, name, value)
    return record
  }
  return JSON.parse(key)
}

/** The order of a distinct's output keys: each decoded from its canonical identity and compared part by part. */
export const distinctKeyOrder: KeyOrder = {
  of: decodeDistinctKey,
  compare: compareDistinct,
}

/** `value` as the next stage stores it; its order and identity stay those of the value read. */
const stored = (value: unknown, store: Store | undefined): unknown =>
  store === undefined ? value : store(value)

/** Initialize a persistent `DistinctState`. */
export const initDistinct = <In, Out>(
  spec: DistinctOp<In, Out>,
  keys: ReadonlyArray<unknown>,
  entries: ReadonlyArray<readonly [unknown, In]>,
  positions: KeyedTable<undefined, string>,
  outerEnv?: unknown,
  store?: Store,
): DistinctState<In, Out> => {
  let reverse = emptyMap<unknown, string>()
  let counts = emptyMap<string, number>()
  let refusals = emptyAuxTable<Node.Refusal>()
  const firsts: Array<{ readonly key: string; readonly sortKey: Out; readonly value: Out }> = []
  for (let i = 0; i < entries.length; i++) {
    const res = project(spec, entries[i]![1], outerEnv)
    if (Result.isFailure(res)) {
      refusals = setAuxAt(refusals, keys[i]!, i, res.failure)
      continue
    }
    const { value, text } = res.success
    const held = stored(value, store)
    if (Node.isRefusal(held)) {
      refusals = setAuxAt(refusals, keys[i]!, i, held)
      continue
    }
    reverse = reverse.set(keys[i]!, text)
    const count = counts.get(text) ?? 0
    counts = counts.set(text, count + 1)
    if (count === 0) {
      firsts.push({ key: text, sortKey: value as Out, value: held as Out })
    }
  }
  const cmp = compareDistinctFor(recordOrderOf(spec.project.node))
  const values = orderIndexFromEntries(firsts, cmp)
  return { _tag: 'Distinct', spec, positions, reverse, counts, values, refusals, store, outerEnv }
}

/** Step a persistent `DistinctState` by one `RowChange`, pushing a change only where a value comes or goes. */
export const stepDistinctOne = <In, Out>(
  state: DistinctState<In, Out>,
  delta: RowChange<In, unknown>,
  out: Array<RowDelta<Out, unknown>>,
): DistinctState<In, Out> => {
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let { reverse, counts, values } = state
  const k = normalizeMapKey(delta.key)

  const hold = (text: string, value: Out, ord: number): void => {
    const held = stored(value, state.store)
    if (Node.isRefusal(held)) {
      refusals = setAuxAt(refusals, k, ord, held)
      return
    }
    reverse = reverse.set(k, text)
    const count = counts.get(text) ?? 0
    counts = counts.set(text, count + 1)
    if (count > 0) return
    const up = values.upsert(text, value, held as Out)
    values = up.index
    out.push(addedDelta(text, held as Out, up.newRank))
  }
  const release = (): void => {
    const text = reverse.get(k)
    if (text === undefined) return
    reverse = reverse.remove(k)
    const count = counts.get(text)!
    if (count > 1) {
      counts = counts.set(text, count - 1)
      return
    }
    counts = counts.remove(text)
    const rem = values.remove(text)
    values = rem.index
    out.push(removedDelta(text, rem.removed!.value, rem.oldRank))
  }
  const take = (row: In, ord: number): void => {
    const res = project(state.spec, row, state.outerEnv)
    if (Result.isFailure(res)) refusals = setAuxAt(refusals, k, ord, res.failure)
    else hold(res.success.text, res.success.value as Out, ord)
  }

  Match.valueTags(delta, {
    Added: ({ row }) => {
      if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
      take(row, sync.newOrd)
    },
    Removed: () => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, k)
      release()
    },
    Updated: ({ after }) => {
      if (sync.oldOrd === undefined || sync.newOrd === undefined) return
      refusals = removeAuxKey(refusals, k)
      const res = project(state.spec, after, state.outerEnv)
      if (Result.isSuccess(res) && reverse.get(k) === res.success.text) return
      release()
      if (Result.isFailure(res)) refusals = setAuxAt(refusals, k, sync.newOrd, res.failure)
      else hold(res.success.text, res.success.value as Out, sync.newOrd)
    },
    Moved: () => {
      if (sync.newOrd !== undefined) refusals = moveAuxKey(refusals, k, sync.newOrd)
    },
  })
  return { ...state, positions: sync.positions, reverse, counts, values, refusals }
}

/** Read the distinct values of a `DistinctState`, or the first refusal in source order. */
export const distinctEntries = <In, Out>(
  state: DistinctState<In, Out>,
): KeptOutcome<ReadonlyArray<readonly [unknown, Out]>> =>
  state.refusals.size > 0
    ? keptRefused(entryAt(state.refusals, 0)[2] as Node.Refusal)
    : keptValue(state.values.toArray().map(e => [e.key, e.value] as const))

/** Evaluate a `DistinctOp` afresh over `entries` (the reference semantics). */
export const evaluateDistinct = <In, Out>(
  spec: DistinctOp<In, Out>,
  entries: ReadonlyArray<readonly [unknown, In]>,
  outerEnv?: unknown,
  store?: Store,
): KeptOutcome<ReadonlyArray<readonly [unknown, Out]>> => {
  const seen = new Map<string, unknown>()
  for (const [, row] of entries) {
    const res = project(spec, row, outerEnv)
    if (Result.isFailure(res)) return keptRefused(res.failure)
    if (!seen.has(res.success.text)) seen.set(res.success.text, res.success.value)
  }
  const cmp = compareDistinctFor(recordOrderOf(spec.project.node))
  const out: Array<readonly [unknown, Out]> = []
  for (const [text, value] of [...seen].sort((a, b) => cmp(a[1], b[1]))) {
    const held = stored(value, store)
    if (Node.isRefusal(held)) return keptRefused(held)
    out.push([text, held as Out])
  }
  return keptValue(out)
}
