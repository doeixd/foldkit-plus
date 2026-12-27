/**
 * Persistent incremental `filter`, keyed `map`, `fallback`, and unified
 * dispatch over all single-input collection operators (`initOperator`,
 * `stepOperator`, `operatorEntries`, `operatorOutcome`, `evaluateOperator`).
 */
import { entryTable } from './keptTable.js'
import { normalizeMapKey, takeEntries } from './keptMap.js'
import { Match } from 'effect'
import { sameStored } from './storedSame.js'
import { entryAt, type KeyedTable, ordOf, partsOf, rankOf, rowAt } from './keyedTable.js'
import {
  addedDelta,
  diffTables,
  movedDelta,
  removedDelta,
  updatedDelta,
  type RowDelta,
} from './keptDelta.js'
import {
  evaluateGroup,
  groupEntries,
  initGroup,
  stepGroupOne,
  type GroupState,
} from './keptGroup.js'
import {
  distinctEntries,
  evaluateDistinct,
  initDistinct,
  stepDistinctOne,
  type DistinctState,
} from './keptDistinct.js'
import { sourceKeyOrder, type KeyOrder } from './keptKeyOrder.js'
import type { Store } from './keptReceive.js'
import type { Input, RowTerm } from './keptMakeFolds.js'
import type { CollectionOp, FallbackOp, FilterOp, MapOp } from './keptMake.js'
import { enteringDeltas, enteringEntries, enteringStage, unread } from './keptIngress.js'
import type { RowOf, SourceList } from './keptMakePipeline.js'
import { keptIncomplete, keptRefused, keptValue, type KeptOutcome } from './keptMakeFolds.js'
import {
  emptyAuxTable,
  entriesOfTable,
  evalRowTerm,
  storedRowOf,
  makePositions,
  moveAuxKey,
  rankBeforeRelabel,
  relabelAuxTable,
  removeAuxKey,
  setAuxAt,
  syncPositions,
} from './keptPositions.js'
import { evaluateSort, initSort, sortEntries, stepSortOne, type SortState } from './keptSort.js'
import * as Node from './node.js'

/** Record of an operator that fell back to recomputing during a step. */
export interface RecomputeEvent {
  readonly name: string
  readonly reason: string
}

interface FilterState<Row> {
  readonly _tag: 'Filter'
  readonly spec: FilterOp<Row>
  readonly positions: KeyedTable<undefined, string>
  readonly table: KeyedTable<Row, string>
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly outerEnv?: unknown
}

interface MapState<In, Out> {
  readonly receive: Store
  readonly _tag: 'Map'
  readonly spec: MapOp<In, Out>
  readonly positions: KeyedTable<undefined, string>
  readonly table: KeyedTable<Out, string>
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly outerEnv?: unknown
}

interface FallbackState<In, Out> {
  readonly _tag: 'Fallback'
  readonly spec: FallbackOp<In, Out>
  readonly source: KeyedTable<In, string>
  readonly output: KeyedTable<Out, string>
}

/** Persistent state of one kept collection operator. */
export type OperatorState<In = never, Out = unknown> =
  | (FilterState<In> & { readonly _out?: Out })
  | MapState<In, Out>
  | (SortState<In> & { readonly _out?: Out })
  | GroupState<In, Out>
  | DistinctState<In, Out>
  | FallbackState<In, Out>

/** Result of stepping one persistent collection operator. */
export interface OperatorStepResult<In, Out> {
  readonly state: OperatorState<In, Out>
  readonly deltas: ReadonlyArray<RowDelta<Out, unknown>>
  readonly recomputed: ReadonlyArray<RecomputeEvent>
}

/** Read the held output entries of an operator regardless of current refusal/completeness flags, for downstream initialization. */
export const operatorHeldEntries = <In, Out>(
  state: OperatorState<In, Out>,
): ReadonlyArray<readonly [unknown, Out]> =>
  // cast: each operator variant's held table stores entries matching its declared `Out` type.
  Match.valueTags(state as OperatorState<In, unknown>, {
    Filter: s => entriesOfTable(s.table),
    Map: s => entriesOfTable(s.table),
    Sort: s => {
      const list = s.spec.limit === undefined ? s.index.toArray() : s.index.slice(0, s.spec.limit)
      return list.map(e => [e.key, e.value] as readonly [unknown, unknown])
    },
    Group: s => s.groupOrder.toArray().map(e => [e.key, e.value] as readonly [unknown, unknown]),
    Distinct: s => s.values.toArray().map(e => [e.key, e.value] as readonly [unknown, unknown]),
    Fallback: s => entriesOfTable(s.output),
  }) as ReadonlyArray<readonly [unknown, Out]>

/** Read the current keyed entries (`[key, row]` in output order) of an operator, or its refusal/incomplete status. */
export const operatorEntries = <In, Out>(
  state: OperatorState<In, Out>,
): KeptOutcome<ReadonlyArray<readonly [unknown, Out]>> =>
  // cast: each operator variant produces entries matching its declared `Out` type.
  Match.valueTags(state as OperatorState<In, unknown>, {
    Filter: s =>
      s.refusals.size > 0
        ? keptRefused(entryAt(s.refusals, 0)[2] as Node.Refusal)
        : keptValue(entriesOfTable(s.table) as ReadonlyArray<readonly [unknown, unknown]>),
    Map: s =>
      s.refusals.size > 0
        ? keptRefused(entryAt(s.refusals, 0)[2] as Node.Refusal)
        : keptValue(entriesOfTable(s.table)),
    Sort: s => sortEntries(s) as KeptOutcome<ReadonlyArray<readonly [unknown, unknown]>>,
    Group: s => groupEntries(s),
    Distinct: s => distinctEntries(s),
    Fallback: s => keptValue(entriesOfTable(s.output)),
  }) as KeptOutcome<ReadonlyArray<readonly [unknown, Out]>>

/** Read the current output rows (values in order) of a kept operator. */
export const operatorOutcome = <In, Out>(
  state: OperatorState<In, Out>,
): KeptOutcome<ReadonlyArray<Out>> =>
  Match.valueTags(operatorEntries(state), {
    Value: ({ value }) => keptValue(value.map(([, row]) => row)),
    Refused: ({ refusal }) => keptRefused(refusal),
    Incomplete: ({ reason }) => keptIncomplete(reason),
  })

/**
 * Initialize a persistent `OperatorState` from the `[key, row]` entries of the
 * list `source` declares (`Arr.keyed(Row, key)`, or `Schema.Array(Row)` for
 * rows keyed as the host hands them in).
 */
export const initOperator = <S extends SourceList, Out>(
  source: S,
  spec: CollectionOp<RowOf<S>, Out>,
  entries: ReadonlyArray<readonly [unknown, RowOf<S>]>,
  outerEnv?: unknown,
): OperatorState<RowOf<S>, Out> =>
  initOperatorOver(
    sourceKeyOrder(source),
    spec,
    enteringEntries(enteringStage(spec), takeEntries(entries)),
    outerEnv,
  )

/** Initialize an operator whose input keys are ordered by `keyOrder`. */
export const initOperatorOver = <In, Out>(
  keyOrder: KeyOrder,
  spec: CollectionOp<In, Out>,
  entries: ReadonlyArray<readonly [unknown, In]>,
  outerEnv?: unknown,
  into?: Input,
): OperatorState<In, Out> => {
  const keys = entries.map(([k]) => normalizeMapKey(k))
  const positions = makePositions(keys)
  return Match.valueTags(spec as CollectionOp<In, unknown>, {
    Filter: s => {
      let table = emptyAuxTable<In>()
      let refusals = emptyAuxTable<Node.Refusal>()
      for (let i = 0; i < entries.length; i++) {
        const res = evalRowTerm(s.predicate, entries[i]![1], outerEnv)
        if (Node.isRefusal(res)) refusals = setAuxAt(refusals, keys[i]!, i, res)
        else if (res === true) table = setAuxAt(table, keys[i]!, i, entries[i]![1])
      }
      return { _tag: 'Filter', spec: s, positions, table, refusals, outerEnv } as OperatorState<
        In,
        Out
      >
    },
    Map: s => {
      const receive = s.receiver(into)
      let table = emptyAuxTable<unknown>()
      let refusals = emptyAuxTable<Node.Refusal>()
      for (let i = 0; i < entries.length; i++) {
        const res = storedRowOf(s.transform, entries[i]![1], outerEnv, receive)
        if (Node.isRefusal(res)) refusals = setAuxAt(refusals, keys[i]!, i, res)
        else table = setAuxAt(table, keys[i]!, i, res)
      }
      return {
        _tag: 'Map',
        spec: s,
        receive,
        positions,
        table,
        refusals,
        outerEnv,
      } as OperatorState<In, Out>
    },
    Sort: s => initSort(s, keyOrder, keys, entries, positions, outerEnv) as OperatorState<In, Out>,
    Group: s =>
      initGroup(s, keys, entries, positions, outerEnv, into && s.receiver(into)) as OperatorState<
        In,
        Out
      >,
    Distinct: s =>
      initDistinct(
        s,
        keys,
        entries,
        positions,
        outerEnv,
        into && s.receiver(into),
      ) as OperatorState<In, Out>,
    Fallback: s => {
      const source = entryTable<In, string>(
        '',
        ...partsOf(
          keys,
          entries.map(([, r]) => r),
        ),
      )
      const computed = s.compute(source.toArray())
      const output = entryTable<unknown, string>(
        '',
        ...partsOf(
          computed.map(r => normalizeMapKey(s.keyOf(r))),
          computed,
        ),
      )
      return { _tag: 'Fallback', spec: s, source, output } as OperatorState<In, Out>
    },
  })
}

const stepFilterOne = <Row>(
  state: FilterState<Row>,
  delta: RowDelta<Row, unknown>,
  out: Array<RowDelta<Row, unknown>>,
): FilterState<Row> => {
  const sync = syncPositions(state.positions, delta)
  let table = relabelAuxTable(state.table, sync.relabelled)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  const k = normalizeMapKey(delta.key)

  Match.valueTags(delta, {
    Added: ({ row }) => {
      if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
      const res = evalRowTerm(state.spec.predicate, row, state.outerEnv)
      if (Node.isRefusal(res)) refusals = setAuxAt(refusals, k, sync.newOrd, res)
      else if (res === true) {
        table = setAuxAt(table, k, sync.newOrd, row)
        out.push(addedDelta(k, row, rankOf(table, sync.newOrd)))
      }
    },
    Removed: () => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, k)
      const curOrd = ordOf(table, k)
      if (curOrd !== undefined) {
        const oldRank = rankOf(table, curOrd)
        const oldRow = rowAt(table, curOrd) as Row
        table = removeAuxKey(table, k)
        out.push(removedDelta(k, oldRow, oldRank))
      }
    },
    Updated: ({ after }) => {
      if (sync.oldOrd === undefined || sync.newOrd === undefined) return
      refusals = removeAuxKey(refusals, k)
      const curOrd = ordOf(table, k)
      const res = evalRowTerm(state.spec.predicate, after, state.outerEnv)
      if (Node.isRefusal(res)) {
        if (curOrd !== undefined) {
          out.push(removedDelta(k, rowAt(table, curOrd) as Row, rankOf(table, curOrd)))
          table = removeAuxKey(table, k)
        }
        refusals = setAuxAt(refusals, k, sync.newOrd, res)
        return
      }
      if (res === true) {
        if (curOrd !== undefined) {
          const prevRow = rowAt(table, curOrd) as Row
          // A row that did not change is the object the view already holds.
          const same = sameStored(prevRow, after)
          table = setAuxAt(table, k, sync.newOrd, same ? prevRow : after)
          if (!same) out.push(updatedDelta(k, prevRow, after))
        } else {
          table = setAuxAt(table, k, sync.newOrd, after)
          out.push(addedDelta(k, after, rankOf(table, sync.newOrd)))
        }
      } else if (curOrd !== undefined) {
        out.push(removedDelta(k, rowAt(table, curOrd) as Row, rankOf(table, curOrd)))
        table = removeAuxKey(table, k)
      }
    },
    Moved: () => {
      if (sync.newOrd === undefined) return
      refusals = moveAuxKey(refusals, k, sync.newOrd)
      const oldRank = rankBeforeRelabel(state.table, k)
      if (oldRank !== undefined) {
        table = moveAuxKey(table, k, sync.newOrd)
        const newRank = rankOf(table, sync.newOrd)
        if (oldRank !== newRank)
          out.push(movedDelta(k, oldRank, newRank, rowAt(table, sync.newOrd) as Row))
      }
    },
  })
  return { ...state, positions: sync.positions, table, refusals }
}

const stepMapOne = <In, Out>(
  state: MapState<In, Out>,
  delta: RowDelta<In, unknown>,
  out: Array<RowDelta<Out, unknown>>,
): MapState<In, Out> => {
  const sync = syncPositions(state.positions, delta)
  let table = relabelAuxTable(state.table, sync.relabelled)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  const k = normalizeMapKey(delta.key)

  Match.valueTags(delta, {
    Added: ({ row }) => {
      if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
      const res = storedRowOf(state.spec.transform, row, state.outerEnv, state.receive)
      if (Node.isRefusal(res)) refusals = setAuxAt(refusals, k, sync.newOrd, res)
      else {
        const val = res as Out
        table = setAuxAt(table, k, sync.newOrd, val)
        out.push(addedDelta(k, val, rankOf(table, sync.newOrd)))
      }
    },
    Removed: () => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, k)
      const curOrd = ordOf(table, k)
      if (curOrd !== undefined) {
        out.push(removedDelta(k, rowAt(table, curOrd) as Out, rankOf(table, curOrd)))
        table = removeAuxKey(table, k)
      }
    },
    Updated: ({ after }) => {
      if (sync.oldOrd === undefined || sync.newOrd === undefined) return
      refusals = removeAuxKey(refusals, k)
      const curOrd = ordOf(table, k)
      const res = storedRowOf(state.spec.transform, after, state.outerEnv, state.receive)
      if (Node.isRefusal(res)) {
        if (curOrd !== undefined) {
          out.push(removedDelta(k, rowAt(table, curOrd) as Out, rankOf(table, curOrd)))
          table = removeAuxKey(table, k)
        }
        refusals = setAuxAt(refusals, k, sync.newOrd, res)
        return
      }
      const val = res as Out
      if (curOrd !== undefined) {
        const prevRow = rowAt(table, curOrd) as Out
        const same = sameStored(prevRow, val)
        table = setAuxAt(table, k, sync.newOrd, same ? prevRow : val)
        if (!same) out.push(updatedDelta(k, prevRow, val))
      } else {
        table = setAuxAt(table, k, sync.newOrd, val)
        out.push(addedDelta(k, val, rankOf(table, sync.newOrd)))
      }
    },
    Moved: () => {
      if (sync.newOrd === undefined) return
      refusals = moveAuxKey(refusals, k, sync.newOrd)
      const curOrd = ordOf(table, k)
      const oldRank = rankBeforeRelabel(state.table, k)
      if (curOrd !== undefined && oldRank !== undefined) {
        const val = rowAt(table, curOrd) as Out
        table = moveAuxKey(table, k, sync.newOrd)
        const newRank = rankOf(table, sync.newOrd)
        if (oldRank !== newRank) out.push(movedDelta(k, oldRank, newRank, val))
      }
    },
  })
  return { ...state, positions: sync.positions, table, refusals }
}

const stepFallback = <In, Out>(
  state: FallbackState<In, Out>,
  deltas: ReadonlyArray<RowDelta<In, unknown>>,
): OperatorStepResult<In, Out> => {
  let source = state.source
  for (const delta of deltas) {
    const sync = syncPositions(entryTable<undefined, string>('', source.index, source.tree), delta)
    const k = normalizeMapKey(delta.key)
    source = relabelAuxTable(source, sync.relabelled)
    Match.valueTags(delta, {
      Added: ({ row }) => {
        if (sync.oldOrd === undefined && sync.newOrd !== undefined) {
          source = setAuxAt(source, k, sync.newOrd, row)
        }
      },
      Removed: () => {
        if (sync.oldOrd !== undefined) source = removeAuxKey(source, k)
      },
      Updated: ({ after }) => {
        if (sync.newOrd !== undefined) source = setAuxAt(source, k, sync.newOrd, after)
      },
      Moved: () => {
        if (sync.newOrd !== undefined) source = moveAuxKey(source, k, sync.newOrd)
      },
    })
  }
  const computed = state.spec.compute(source.toArray())
  const nextOutput = entryTable<Out, string>(
    '',
    ...partsOf(
      computed.map(r => normalizeMapKey(state.spec.keyOf(r))),
      computed,
    ),
  )
  return {
    state: { ...state, source, output: nextOutput },
    deltas: diffTables(state.output, nextOutput),
    recomputed: [{ name: state.spec.name, reason: state.spec.reason }],
  }
}

/** Step a persistent collection `OperatorState` by a batch of `RowDelta`s; empty batches stop in O(1). */
export const stepOperator = <In, Out>(
  state: OperatorState<In, Out>,
  deltas: ReadonlyArray<RowDelta<In, unknown>>,
): OperatorStepResult<In, Out> =>
  stepOperatorIn(state, enteringDeltas(enteringStage(state.spec), deltas, unread))

/** A stage of a pipeline steps by rows the pipeline already copied. */
export const stepOperatorIn = <In, Out>(
  state: OperatorState<In, Out>,
  deltas: ReadonlyArray<RowDelta<In, unknown>>,
): OperatorStepResult<In, Out> => {
  if (deltas.length === 0) return { state, deltas: [], recomputed: [] }
  // cast: each operator variant steps its own state and emits deltas matching its `Out` type.
  return Match.valueTags(state as OperatorState<In, unknown>, {
    Filter: s => {
      let cur = s
      const out: Array<RowDelta<In, unknown>> = []
      for (const delta of deltas) cur = stepFilterOne(cur, delta, out)
      return { state: cur, deltas: out, recomputed: [] }
    },
    Map: s => {
      let cur = s
      const out: Array<RowDelta<unknown, unknown>> = []
      for (const delta of deltas) cur = stepMapOne(cur, delta, out)
      return { state: cur, deltas: out, recomputed: [] }
    },
    Sort: s => {
      let cur = s
      const out: Array<RowDelta<In, unknown>> = []
      for (const delta of deltas) cur = stepSortOne(cur, delta, out)
      return { state: cur, deltas: out, recomputed: [] }
    },
    Group: s => {
      let cur = s
      const out: Array<RowDelta<unknown, unknown>> = []
      for (const delta of deltas) cur = stepGroupOne(cur, delta, out)
      return { state: cur, deltas: out, recomputed: [] }
    },
    Distinct: s => {
      let cur = s
      const out: Array<RowDelta<unknown, unknown>> = []
      for (const delta of deltas) cur = stepDistinctOne(cur, delta, out)
      return { state: cur, deltas: out, recomputed: [] }
    },
    Fallback: s => stepFallback(s, deltas),
  }) as OperatorStepResult<In, Out>
}

/** Evaluate a single collection operator afresh over the entries of the list `source` declares (the reference semantics). */
export const evaluateOperator = <S extends SourceList, Out>(
  source: S,
  spec: CollectionOp<RowOf<S>, Out>,
  entries: ReadonlyArray<readonly [unknown, RowOf<S>]>,
  outerEnv?: unknown,
): KeptOutcome<ReadonlyArray<readonly [unknown, Out]>> =>
  evaluateOperatorOver(
    sourceKeyOrder(source),
    spec,
    enteringEntries(enteringStage(spec), takeEntries(entries)),
    outerEnv,
  )

/** Evaluate an operator whose input keys are ordered by `keyOrder`. */
export const evaluateOperatorOver = <In, Out>(
  keyOrder: KeyOrder,
  spec: CollectionOp<In, Out>,
  entries: ReadonlyArray<readonly [unknown, In]>,
  outerEnv?: unknown,
  into?: Input,
): KeptOutcome<ReadonlyArray<readonly [unknown, Out]>> =>
  // cast: each operator variant evaluates to entries matching its declared `Out` type.
  Match.valueTags(spec as CollectionOp<In, unknown>, {
    Filter: s => {
      const out: Array<readonly [unknown, In]> = []
      for (const [k, row] of entries) {
        const res = evalRowTerm(s.predicate, row, outerEnv)
        if (Node.isRefusal(res)) return keptRefused(res)
        if (res === true) out.push([normalizeMapKey(k), row] as const)
      }
      return keptValue(out)
    },
    Map: s => {
      const receive = s.receiver(into)
      const out: Array<readonly [unknown, unknown]> = []
      for (const [k, row] of entries) {
        const res = storedRowOf(s.transform, row, outerEnv, receive)
        if (Node.isRefusal(res)) return keptRefused(res)
        out.push([normalizeMapKey(k), res] as const)
      }
      return keptValue(out)
    },
    Sort: s => evaluateSort(s, keyOrder, entries, outerEnv),
    Group: s => evaluateGroup(s, entries, outerEnv, into && s.receiver(into)),
    Distinct: s => evaluateDistinct(s, entries, outerEnv, into && s.receiver(into)),
    Fallback: s => {
      const computed = s.compute(entries.map(([, r]) => r))
      return keptValue(computed.map(r => [normalizeMapKey(s.keyOf(r)), r] as const))
    },
  }) as KeptOutcome<ReadonlyArray<readonly [unknown, Out]>>
