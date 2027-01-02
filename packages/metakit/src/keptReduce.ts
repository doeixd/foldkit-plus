/**
 * Persistent custom `reduce` fold keeper gated by `reduceProperties`.
 *
 * Uses O(1) incremental combination on inserts when `commutative` and
 * `associative` claims are applied by `rewritePolicy`, and O(1) inverse on
 * deletes/updates when `invertible` is also applied and implemented; otherwise
 * folds the held values in source order without re-reading rows.
 */
import { Match, Result } from 'effect'
import { entryAt, type KeyedTable, ordOf, rowAt } from './keyedTable.js'
import { normalizeMapKey } from './keptMap.js'
import type { RowChange } from './keptDelta.js'
import {
  askReduce,
  keptRefused,
  keptValue,
  type KeptOutcome,
  type KeptReduceSpec,
} from './keptMakeFolds.js'
import {
  emptyAuxTable,
  evalRowTerm,
  moveAuxKey,
  relabelAuxTable,
  removeAuxKey,
  setAuxAt,
  syncPositions,
} from './keptPositions.js'
import type { Authentic } from './made.js'
import * as Node from './node.js'
import { applyForeign, foreignEntry, heldForeign } from './implementationTable.js'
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

const buildReduceMeta = <Row, V>(spec: Authentic<KeptReduceSpec<Row, V>>) => {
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
        : foreignEntry(spec.implementations, Node.foreignName(invRef)) !== undefined
          ? invRef
          : undefined
  return { canIncrementalAdd, inverseOp }
}

/** What the fold of no row gives, or why nothing answers it (`ops/folds.ts` asks the same). */
const overNone = <Row, V>({ op, implementations }: Authentic<KeptReduceSpec<Row, V>>): unknown => {
  const held = heldForeign(op, implementations)
  return Node.isRefusal(held) ? held : held.none(op)
}

/** Initialize a persistent `ReduceState`. */
export const initReduce = <Row, V>(
  given: KeptReduceSpec<Row, V>,
  keys: ReadonlyArray<unknown>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  positions: KeyedTable<undefined, string>,
  outerEnv?: unknown,
): ReduceState<Row, V> => {
  const spec = askReduce(given, 'Kept.initFold')
  const { canIncrementalAdd, inverseOp } = buildReduceMeta(spec)
  const hasImpl = foreignEntry(spec.implementations, Node.foreignName(spec.op)) !== undefined
  const none = hasImpl ? overNone(spec) : null
  let values = emptyAuxTable<V>()
  let refusals = emptyAuxTable<Node.Refusal>()
  // Where nothing answers for no row, every answer is `reduceOutcome`'s to refuse.
  let dirty = Node.isRefusal(none)
  let current = none as V

  for (let i = 0; i < entries.length; i++) {
    const row = entries[i]![1]
    if (spec.where !== undefined) {
      const w = evalRowTerm(spec.where, row, outerEnv, spec.implementations)
      if (Node.isRefusal(w)) {
        refusals = setAuxAt(refusals, keys[i]!, i, w)
        continue
      }
      if (w !== true) continue
    }
    const v = evalRowTerm(spec.value, row, outerEnv, spec.implementations)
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

/** Read the current outcome of a persistent `ReduceState`, preserving interleaved refusal precedence. */
export const reduceOutcome = <Row, V>(state: ReduceState<Row, V>): KeptOutcome<V> => {
  const spec = askReduce(state.spec, 'Kept.foldOutcome')
  if (foreignEntry(spec.implementations, Node.foreignName(spec.op)) === undefined) {
    return keptRefused(Node.unsupported(spec.op))
  }
  if (state.refusals.size === 0 && !state.dirty) return keptValue(state.current)
  const firstRefusal = state.refusals.size > 0 ? entryAt(state.refusals, 0) : undefined
  const stopOrd = firstRefusal === undefined ? Number.POSITIVE_INFINITY : firstRefusal[0]
  let acc = overNone(spec)
  if (Node.isRefusal(acc)) return keptRefused(acc)
  for (let i = 0; i < state.values.size; i++) {
    const [ord, , val] = entryAt(state.values, i)
    if (ord > stopOrd) break
    acc = applyForeign(spec.op, [acc, val], spec.implementations)
    if (Node.isRefusal(acc)) return keptRefused(acc)
  }
  if (firstRefusal !== undefined) return keptRefused(firstRefusal[2] as Node.Refusal)
  return keptValue(acc as V)
}

/** Step a persistent `ReduceState` by one `RowChange`. */
export const stepReduceOne = <Row, V>(
  state: ReduceState<Row, V>,
  delta: RowChange<Row, unknown>,
): ReduceState<Row, V> => {
  const { outerEnv } = state
  const spec = askReduce(state.spec, 'Kept.stepFold')
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let values = relabelAuxTable(state.values, sync.relabelled)
  let current = state.current
  let dirty = state.dirty
  const hasImpl = foreignEntry(spec.implementations, Node.foreignName(spec.op)) !== undefined

  const evalVal = (row: Row): Result.Result<V | null, Node.Refusal> => {
    if (spec.where !== undefined) {
      const w = evalRowTerm(spec.where, row, outerEnv, spec.implementations)
      if (Node.isRefusal(w)) return Result.fail(w)
      if (w !== true) return Result.succeed(null)
    }
    const v = evalRowTerm(spec.value, row, outerEnv, spec.implementations)
    if (Node.isRefusal(v)) return Result.fail(v)
    if (v === null || v === undefined) return Result.succeed(null)
    return Result.succeed(v as V)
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
      if (Result.isFailure(res)) refusals = setAuxAt(refusals, key, sync.newOrd, res.failure)
      else if (res.success !== null) {
        values = setAuxAt(values, key, sync.newOrd, res.success)
        combineIn(res.success)
      }
    },
    Removed: ({ key }) => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, key)
      const k = normalizeMapKey(key)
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
      const k = normalizeMapKey(key)
      const valOrd = ordOf(values, k)
      const hadOld = valOrd !== undefined
      const oldVal = hadOld ? (rowAt(values, valOrd) as V) : undefined
      const res = evalVal(after)
      if (Result.isFailure(res)) {
        if (hadOld) {
          values = removeAuxKey(values, k)
          invertOut(oldVal!)
        }
        refusals = setAuxAt(refusals, key, sync.newOrd, res.failure)
      } else if (res.success === null) {
        if (hadOld) {
          values = removeAuxKey(values, k)
          invertOut(oldVal!)
        }
      } else if (hadOld && Object.is(oldVal, res.success)) {
        return
      } else {
        if (hadOld) invertOut(oldVal!)
        values = setAuxAt(values, key, sync.newOrd, res.success)
        combineIn(res.success)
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
