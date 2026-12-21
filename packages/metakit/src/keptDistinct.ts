/**
 * Persistent incremental `distinct`: how many rows project to each value, the
 * value each row projects to, and the values in an order-statistic index
 * ordered part by part.
 */
import { Match, Result } from 'effect'
import { entryAt, type KeyedTable } from './keyedTable.js'
import { addedDelta, removedDelta, type RowDelta } from './keptDelta.js'
import type { KeyOrder } from './keptKeyOrder.js'
import type { DistinctOp } from './keptMake.js'
import { keptRefused, keptValue, type KeptOutcome } from './keptMakeFolds.js'
import { compareCanonicalKey, compareCodePoint, emptyMap, type PersistentMap } from './keptMap.js'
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
import * as Node from './node.js'
import { isPlainObject } from './plain.js'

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
  readonly outerEnv?: unknown
}

type Projected = Result.Result<{ readonly value: unknown; readonly text: string }, Node.Refusal>

const scalarPart = (raw: unknown): unknown | Node.Refusal => {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string') return Node.wellFormed(raw)
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return new Node.Refusal({ reason: 'non-finite', at: AT, detail: `distinct value is ${raw}` })
    }
    return raw === 0 ? 0 : raw
  }
  if (typeof raw === 'boolean') return raw
  return Node.illTyped(AT, 'a scalar, or a record or tuple of scalars', raw)
}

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
  if (Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'rec.make') {
    const spec = node.args[0]
    if (spec !== undefined && Node.$is('Lit')(spec) && Array.isArray(spec.value)) {
      const fields: Array<string> = []
      for (const entry of spec.value) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string') return { kind: 'canonical' }
        fields.push(entry[0])
      }
      return { kind: 'declared', fields }
    }
  }
  return { kind: 'canonical' }
}

const orderedRecordKeys = (
  record: Readonly<Record<string, unknown>>,
  order: RecordOrder,
): ReadonlyArray<string> => {
  const own = Object.keys(record)
  if (order.kind === 'built') return own
  if (order.kind === 'canonical') return own.sort(compareCodePoint)
  const rank = new Map<string, number>()
  for (let i = 0; i < order.fields.length; i++) rank.set(order.fields[i]!, i)
  return own.sort((a, b) => {
    const ra = rank.get(a)
    const rb = rank.get(b)
    if (ra !== undefined && rb !== undefined) return ra - rb
    if (ra !== undefined) return -1
    if (rb !== undefined) return 1
    return compareCodePoint(a, b)
  })
}

/**
 * A row's value, screened as equality screens it, and its canonical identity
 * text: scalars and positional tuples tagged by shape, and records keyed by
 * `compareCodePoint`-sorted entries so identity never depends on runtime
 * property insertion order and special keys like `__proto__` are preserved.
 */
const project = <In, Out>(spec: DistinctOp<In, Out>, row: In, outerEnv: unknown): Projected => {
  const raw = evalRowTerm(spec.project, row, outerEnv)
  if (Node.isRefusal(raw)) return Result.fail(raw)
  const unequal = Node.refusedForEquality(AT, raw)
  if (unequal !== undefined) return Result.fail(unequal)
  if (Array.isArray(raw)) {
    const parts = new Array<unknown>(raw.length)
    for (let i = 0; i < raw.length; i++) {
      const part = scalarPart(raw[i])
      if (Node.isRefusal(part)) return Result.fail(part)
      parts[i] = part
    }
    return Result.succeed({ value: parts, text: `t:${JSON.stringify(parts)}` })
  }
  if (isPlainObject(raw)) {
    const canonicalNames = Object.keys(raw).sort(compareCodePoint)
    const partsByName = new Map<string, unknown>()
    const entries: Array<readonly [string, unknown]> = new Array(canonicalNames.length)
    for (let i = 0; i < canonicalNames.length; i++) {
      const name = canonicalNames[i]!
      const part = scalarPart(Reflect.get(raw, name))
      if (Node.isRefusal(part)) return Result.fail(part)
      partsByName.set(name, part)
      entries[i] = [name, part]
    }
    const record: Record<string, unknown> = {}
    const presentationNames = orderedRecordKeys(raw, recordOrderOf(spec.project.node))
    for (const name of presentationNames) defineOwn(record, name, partsByName.get(name))
    return Result.succeed({ value: record, text: `r:${JSON.stringify(entries)}` })
  }
  const part = scalarPart(raw)
  if (Node.isRefusal(part)) return Result.fail(part)
  return Result.succeed({ value: part, text: `s:${JSON.stringify(part)}` })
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
      const named = compareCodePoint(xs[i]!, ys[i]!)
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

/** Initialize a persistent `DistinctState`. */
export const initDistinct = <In, Out>(
  spec: DistinctOp<In, Out>,
  keys: ReadonlyArray<unknown>,
  entries: ReadonlyArray<readonly [unknown, In]>,
  positions: KeyedTable<undefined, string>,
  outerEnv?: unknown,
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
    reverse = reverse.set(keys[i]!, text)
    const count = counts.get(text) ?? 0
    counts = counts.set(text, count + 1)
    if (count === 0) {
      firsts.push({ key: text, sortKey: value as Out, value: value as Out })
    }
  }
  const cmp = compareDistinctFor(recordOrderOf(spec.project.node))
  const values = orderIndexFromEntries(firsts, cmp)
  return { _tag: 'Distinct', spec, positions, reverse, counts, values, refusals, outerEnv }
}

/** Step a persistent `DistinctState` by one `RowDelta`, pushing a change only where a value comes or goes. */
export const stepDistinctOne = <In, Out>(
  state: DistinctState<In, Out>,
  delta: RowDelta<In, unknown>,
  out: Array<RowDelta<Out, unknown>>,
): DistinctState<In, Out> => {
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let { reverse, counts, values } = state
  const k = Object.is(delta.key, -0) ? 0 : delta.key

  const hold = (text: string, value: Out): void => {
    reverse = reverse.set(k, text)
    const count = counts.get(text) ?? 0
    counts = counts.set(text, count + 1)
    if (count > 0) return
    const up = values.upsert(text, value, value)
    values = up.index
    out.push(addedDelta(text, value, up.newRank))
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
    else hold(res.success.text, res.success.value as Out)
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
      else hold(res.success.text, res.success.value as Out)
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
): KeptOutcome<ReadonlyArray<readonly [unknown, Out]>> => {
  const seen = new Map<string, unknown>()
  for (const [, row] of entries) {
    const res = project(spec, row, outerEnv)
    if (Result.isFailure(res)) return keptRefused(res.failure)
    if (!seen.has(res.success.text)) seen.set(res.success.text, res.success.value)
  }
  const cmp = compareDistinctFor(recordOrderOf(spec.project.node))
  return keptValue(
    [...seen].sort((a, b) => cmp(a[1], b[1])).map(([text, value]) => [text, value as Out] as const),
  )
}
