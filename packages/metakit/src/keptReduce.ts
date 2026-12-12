/**
 * Persistent custom `reduce` fold keeper gated by `reduceProperties`.
 *
 * Uses O(1) incremental combination on inserts when `commutative` and
 * `associative` claims are applied by `rewritePolicy`, and O(1) inverse on
 * deletes/updates when `invertible` is also applied and implemented; otherwise
 * folds the held values in source order without re-reading rows.
 */
import { Match } from 'effect'
import { entryAt, type KeyedTable, ordOf, rowAt } from './keyedTable.js'
import type { RowDelta } from './keptDelta.js'
import { keptRefused, keptValue, type KeptOutcome, type KeptReduceSpec } from './keptMakeFolds.js'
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
import { applyForeign } from './ops/foreignCall.js'
import { reduceProperties } from './ops/reduceProperties.js'

/** Persistent state of a kept custom `reduce` fold. */
export interface ReduceState<Row, V> {
  readonly _tag: 'Reduce'
  readonly spec: KeptReduceSpec<Row, V>
  readonly positions: KeyedTable<undefined, string>
  readonly values: KeyedTable<V, string>
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly canIncrementalAdd: boolean
  readonly inverseOp: Node.ForeignOp | undefined
  readonly current: V
  readonly dirty: boolean
  readonly outerEnv?: unknown
}

const buildReduceMeta = <Row, V>(spec: KeptReduceSpec<Row, V>) => {
  const props = reduceProperties(spec.op, {
    foreign: spec.implementations,
    rewritePolicy: spec.rewritePolicy,
  })
  const canIncrementalAdd = props.commutative !== undefined && props.associative !== undefined
  const invRef = props.invertible === undefined ? undefined : spec.op.claims?.invertible?.inverse
  const inverseOp: Node.ForeignOp | undefined =
    invRef === undefined
      ? undefined
      : invRef === 'self'
        ? spec.op
        : Object.hasOwn(spec.implementations, Node.foreignName(invRef))
          ? invRef
          : undefined
  return { canIncrementalAdd, inverseOp }
}

/** Initialize a persistent `ReduceState`. */
export const initReduce = <Row, V>(
  spec: KeptReduceSpec<Row, V>,
  keys: ReadonlyArray<unknown>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  positions: KeyedTable<undefined, string>,
  outerEnv?: unknown,
): ReduceState<Row, V> => {
  const { canIncrementalAdd, inverseOp } = buildReduceMeta(spec)
  const identity = spec.op.claims!.identity!.value as V
  let values = emptyAuxTable<V>()
  let refusals = emptyAuxTable<Node.Refusal>()
  let current: V = identity
  let dirty = false
  const hasImpl = Object.hasOwn(spec.implementations, Node.foreignName(spec.op))

  for (let i = 0; i < entries.length; i++) {
    const row = entries[i]![1]
    if (spec.where !== undefined) {
      const w = evalRowTerm(spec.where, row, outerEnv)
      if (Node.isRefusal(w)) {
        refusals = setAuxAt(refusals, keys[i]!, i, w)
        continue
      }
      if (w !== true) continue
    }
    const v = evalRowTerm(spec.value, row, outerEnv)
    if (Node.isRefusal(v)) {
      refusals = setAuxAt(refusals, keys[i]!, i, v)
      continue
    }
    if (v === null || v === undefined) continue
    values = setAuxAt(values, keys[i]!, i, v as V)
    if (hasImpl && !dirty) {
      const next = applyForeign(spec.op, [current, v], spec.implementations)
      if (Node.isRefusal(next)) dirty = true
      else current = next as V
    }
  }
  return {
    _tag: 'Reduce',
    spec,
    positions,
    values,
    refusals,
    canIncrementalAdd,
    inverseOp,
    current,
    dirty,
    outerEnv,
  }
}

/** Read the current outcome of a persistent `ReduceState`. */
export const reduceOutcome = <Row, V>(state: ReduceState<Row, V>): KeptOutcome<V> => {
  const { spec } = state
  if (!Object.hasOwn(spec.implementations, Node.foreignName(spec.op))) {
    return keptRefused(Node.unsupported(spec.op))
  }
  if (state.refusals.size > 0) return keptRefused(entryAt(state.refusals, 0)[2] as Node.Refusal)
  if (!state.dirty) return keptValue(state.current)
  let acc: unknown = spec.op.claims!.identity!.value
  for (const val of state.values.toArray()) {
    acc = applyForeign(spec.op, [acc, val], spec.implementations)
    if (Node.isRefusal(acc)) return keptRefused(acc)
  }
  return keptValue(acc as V)
}

/** Step a persistent `ReduceState` by one `RowDelta`. */
export const stepReduceOne = <Row, V>(
  state: ReduceState<Row, V>,
  delta: RowDelta<Row, unknown>,
): ReduceState<Row, V> => {
  const { spec, outerEnv } = state
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let values = relabelAuxTable(state.values, sync.relabelled)
  let current = state.current
  let dirty = state.dirty
  const hasImpl = Object.hasOwn(spec.implementations, Node.foreignName(spec.op))

  const evalVal = (
    row: Row,
  ):
    | { readonly ok: true; readonly value: V | null }
    | { readonly ok: false; readonly refusal: Node.Refusal } => {
    if (spec.where !== undefined) {
      const w = evalRowTerm(spec.where, row, outerEnv)
      if (Node.isRefusal(w)) return { ok: false, refusal: w }
      if (w !== true) return { ok: true, value: null }
    }
    const v = evalRowTerm(spec.value, row, outerEnv)
    if (Node.isRefusal(v)) return { ok: false, refusal: v }
    if (v === null || v === undefined) return { ok: true, value: null }
    return { ok: true, value: v as V }
  }

  const combineIn = (val: V): void => {
    if (dirty || !hasImpl || !state.canIncrementalAdd) {
      dirty = true
      return
    }
    const next = applyForeign(spec.op, [current, val], spec.implementations)
    if (Node.isRefusal(next)) dirty = true
    else current = next as V
  }

  const invertOut = (val: V): void => {
    if (dirty || !hasImpl || !state.canIncrementalAdd || state.inverseOp === undefined) {
      dirty = true
      return
    }
    const next = applyForeign(state.inverseOp, [current, val], spec.implementations)
    if (Node.isRefusal(next)) dirty = true
    else current = next as V
  }

  Match.valueTags(delta, {
    Added: ({ key, row }) => {
      if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
      const res = evalVal(row)
      if (!res.ok) refusals = setAuxAt(refusals, key, sync.newOrd, res.refusal)
      else if (res.value !== null) {
        values = setAuxAt(values, key, sync.newOrd, res.value)
        combineIn(res.value)
      }
    },
    Removed: ({ key }) => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, key)
      const k = Object.is(key, -0) ? 0 : key
      const valOrd = ordOf(values, k)
      if (valOrd !== undefined) {
        const oldVal = rowAt(values, valOrd) as V
        values = removeAuxKey(values, k)
        invertOut(oldVal)
      }
    },
    Updated: ({ key, after }) => {
      if (sync.oldOrd === undefined || sync.newOrd === undefined) return
      refusals = removeAuxKey(refusals, key)
      const k = Object.is(key, -0) ? 0 : key
      const valOrd = ordOf(values, k)
      const hadOld = valOrd !== undefined
      const oldVal = hadOld ? (rowAt(values, valOrd) as V) : undefined
      const res = evalVal(after)
      if (!res.ok) {
        if (hadOld) {
          values = removeAuxKey(values, k)
          invertOut(oldVal!)
        }
        refusals = setAuxAt(refusals, key, sync.newOrd, res.refusal)
      } else if (res.value === null) {
        if (hadOld) {
          values = removeAuxKey(values, k)
          invertOut(oldVal!)
        }
      } else if (hadOld && Object.is(oldVal, res.value)) {
        return
      } else {
        if (hadOld) invertOut(oldVal!)
        values = setAuxAt(values, key, sync.newOrd, res.value)
        combineIn(res.value)
      }
    },
    Moved: ({ key }) => {
      if (sync.newOrd === undefined) return
      refusals = moveAuxKey(refusals, key, sync.newOrd)
      values = moveAuxKey(values, key, sync.newOrd)
      if (!state.canIncrementalAdd) dirty = true
    },
  })

  return { ...state, positions: sync.positions, values, refusals, current, dirty }
}
