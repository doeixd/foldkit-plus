/**
 * Persistent incremental `sort` (and bounded top-k window) operator backed by
 * a 32-way order-statistic B-tree (`OrderIndex`), with Unicode code-point text
 * ordering, `-0` normalization, NaN/NUL refusal, and completeness enforcement.
 */
import { Match, Result } from 'effect'
import { sameStored } from './storedSame.js'
import { entryAt, type KeyedTable } from './keyedTable.js'
import {
  addedDelta,
  movedDelta,
  removedDelta,
  updatedDelta,
  type RowChange,
  type RowDelta,
} from './keptDelta.js'
import type { SortOp } from './keptMake.js'
import { keptIncomplete, keptRefused, keptValue, type KeptOutcome } from './keptMakeFolds.js'
import type { KeyOrder } from './keptKeyOrder.js'
import { normalizeMapKey, compareCanonicalKey } from './keptMap.js'
import { byCodePoint } from './textOrder.js'
import { emptyOrderIndex, OrderIndex, orderIndexFromEntries } from './keptOrderTree.js'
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
import { hasNul } from './portable.js'

/** The clauses' values, then the row's key as its stage's `KeyOrder` reads it. */
type SortTuple = ReadonlyArray<unknown>

/** Persistent state of a kept `SortOp`. */
export interface SortState<Row> {
  readonly _tag: 'Sort'
  readonly spec: SortOp<Row>
  /** How the rows the clauses tie are ordered: the input's keys, as the pipeline's source declares them. */
  readonly keyOrder: KeyOrder
  readonly positions: KeyedTable<undefined, string>
  readonly index: OrderIndex<unknown, SortTuple, Row>
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly outerEnv?: unknown
}

const evalSortKey = <Row>(
  { orderBy }: SortOp<Row>,
  keyOrder: KeyOrder,
  key: unknown,
  row: Row,
  outerEnv?: unknown,
): Result.Result<SortTuple, Node.Refusal> => {
  const parts = new Array<unknown>(orderBy.length + 1)
  for (let i = 0; i < orderBy.length; i++) {
    const raw = evalRowTerm(orderBy[i]!.term, row, outerEnv)
    if (Node.isRefusal(raw)) return Result.fail(raw)
    if (raw === null || raw === undefined) {
      parts[i] = null
      continue
    }
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) {
        return Result.fail(
          new Node.Refusal({
            reason: 'non-finite',
            at: 'kept.sort',
            detail: `sort key is ${raw}`,
          }),
        )
      }
      parts[i] = raw === 0 ? 0 : raw
      continue
    }
    if (typeof raw === 'string') {
      if (hasNul(raw)) return Result.fail(Node.unportable('kept.sort'))
      parts[i] = Node.wellFormed(raw)
      continue
    }
    if (typeof raw === 'boolean') {
      parts[i] = raw
      continue
    }
    return Result.fail(
      Node.illTyped('kept.sort', 'a comparable scalar (number, text, boolean, or null)', raw),
    )
  }
  parts[orderBy.length] = keyOrder.of(key)
  return Result.succeed(parts)
}

const makeTupleComparator =
  <Row>({ orderBy }: SortOp<Row>, keyOrder: KeyOrder) =>
  (a: SortTuple, b: SortTuple): number => {
    for (let i = 0; i < orderBy.length; i++) {
      const clause = orderBy[i]!
      const av = a[i]
      const bv = b[i]
      if (av === bv) continue
      if (av === null) return clause.nulls === 'first' ? -1 : 1
      if (bv === null) return clause.nulls === 'first' ? 1 : -1
      let cmp: number
      if (typeof av === 'number' && typeof bv === 'number') {
        cmp = av < bv ? -1 : av > bv ? 1 : 0
      } else if (typeof av === 'string' && typeof bv === 'string') {
        cmp = byCodePoint(av, bv)
      } else if (typeof av === 'boolean' && typeof bv === 'boolean') {
        cmp = av ? 1 : -1
      } else {
        cmp = compareCanonicalKey(av, bv)
      }
      if (cmp !== 0) return clause.direction === 'desc' ? -cmp : cmp
    }
    return keyOrder.compare(a[orderBy.length], b[orderBy.length])
  }

/** Initialize a persistent `SortState`. */
export const initSort = <Row>(
  spec: SortOp<Row>,
  keyOrder: KeyOrder,
  keys: ReadonlyArray<unknown>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  positions: KeyedTable<undefined, string>,
  outerEnv?: unknown,
): SortState<Row> => {
  const cmp = makeTupleComparator(spec, keyOrder)
  const orderEntries: Array<{
    readonly key: unknown
    readonly sortKey: SortTuple
    readonly value: Row
  }> = []
  let refusals = emptyAuxTable<Node.Refusal>()
  for (let i = 0; i < entries.length; i++) {
    const res = evalSortKey(spec, keyOrder, keys[i]!, entries[i]![1], outerEnv)
    if (Result.isFailure(res)) refusals = setAuxAt(refusals, keys[i]!, i, res.failure)
    else orderEntries.push({ key: keys[i]!, sortKey: res.success, value: entries[i]![1] })
  }
  const index =
    orderEntries.length === 0
      ? emptyOrderIndex<unknown, SortTuple, Row>(cmp)
      : orderIndexFromEntries(orderEntries, cmp)
  return { _tag: 'Sort', spec, keyOrder, positions, index, refusals, outerEnv }
}

const emitWindowUpsert = <Row>(
  prevSize: number,
  nextIndex: OrderIndex<unknown, SortTuple, Row>,
  key: unknown,
  row: Row,
  oldRank: number,
  newRank: number,
  previousValue: Row | undefined,
  limit: number | undefined,
  out: Array<RowDelta<Row, unknown>>,
): void => {
  if (limit === undefined) {
    if (oldRank === -1) {
      out.push(addedDelta(key, row, newRank))
    } else {
      if (!sameStored(previousValue, row)) out.push(updatedDelta(key, previousValue!, row))
      if (oldRank !== newRank) out.push(movedDelta(key, oldRank, newRank))
    }
    return
  }
  if (limit === 0) return
  if (oldRank === -1) {
    if (newRank >= limit) return
    if (prevSize >= limit) {
      const pushed = nextIndex.entryAt(limit)!
      out.push(removedDelta(pushed.key, pushed.value, limit - 1))
    }
    out.push(addedDelta(key, row, newRank))
    return
  }
  if (oldRank >= limit && newRank >= limit) return
  if (oldRank < limit && newRank < limit) {
    if (!sameStored(previousValue, row)) out.push(updatedDelta(key, previousValue!, row))
    if (oldRank !== newRank) out.push(movedDelta(key, oldRank, newRank))
    return
  }
  if (oldRank < limit && newRank >= limit) {
    out.push(removedDelta(key, previousValue!, oldRank))
    const slid = nextIndex.entryAt(limit - 1)
    if (slid !== undefined) out.push(addedDelta(slid.key, slid.value, limit - 1))
    return
  }
  const pushed = nextIndex.entryAt(limit)!
  out.push(removedDelta(pushed.key, pushed.value, limit - 1))
  out.push(addedDelta(key, row, newRank))
}

const emitWindowRemove = <Row>(
  nextIndex: OrderIndex<unknown, SortTuple, Row>,
  key: unknown,
  oldRow: Row,
  oldRank: number,
  limit: number | undefined,
  out: Array<RowDelta<Row, unknown>>,
): void => {
  if (oldRank === -1) return
  if (limit === undefined) {
    out.push(removedDelta(key, oldRow, oldRank))
    return
  }
  if (limit === 0 || oldRank >= limit) return
  out.push(removedDelta(key, oldRow, oldRank))
  if (nextIndex.size >= limit) {
    const slid = nextIndex.entryAt(limit - 1)!
    out.push(addedDelta(slid.key, slid.value, limit - 1))
  }
}

/** Step a persistent `SortState` by one `RowChange`, pushing emitted window deltas to `out`. */
export const stepSortOne = <Row>(
  state: SortState<Row>,
  delta: RowChange<Row, unknown>,
  out: Array<RowDelta<Row, unknown>>,
): SortState<Row> => {
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let index = state.index
  const { limit } = state.spec
  const k = normalizeMapKey(delta.key)

  Match.valueTags(delta, {
    Added: ({ row }) => {
      if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
      const res = evalSortKey(state.spec, state.keyOrder, k, row, state.outerEnv)
      if (Result.isFailure(res)) {
        refusals = setAuxAt(refusals, k, sync.newOrd, res.failure)
        return
      }
      const prevSize = index.size
      const up = index.upsert(k, res.success, row)
      index = up.index
      emitWindowUpsert(
        prevSize,
        index,
        k,
        row,
        up.oldRank,
        up.newRank,
        up.previous?.value,
        limit,
        out,
      )
    },
    Removed: () => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, k)
      const rem = index.remove(k)
      index = rem.index
      if (rem.removed !== undefined) {
        emitWindowRemove(index, k, rem.removed.value, rem.oldRank, limit, out)
      }
    },
    Updated: ({ after }) => {
      if (sync.oldOrd === undefined || sync.newOrd === undefined) return
      refusals = removeAuxKey(refusals, k)
      const res = evalSortKey(state.spec, state.keyOrder, k, after, state.outerEnv)
      if (Result.isFailure(res)) {
        const rem = index.remove(k)
        index = rem.index
        if (rem.removed !== undefined) {
          emitWindowRemove(index, k, rem.removed.value, rem.oldRank, limit, out)
        }
        refusals = setAuxAt(refusals, k, sync.newOrd, res.failure)
        return
      }
      const prevSize = index.size
      // A row that did not change is the object the view already holds.
      const held = index.get(k)
      const row = held !== undefined && sameStored(held.value, after) ? held.value : after
      const up = index.upsert(k, res.success, row)
      index = up.index
      emitWindowUpsert(
        prevSize,
        index,
        k,
        row,
        up.oldRank,
        up.newRank,
        up.previous?.value,
        limit,
        out,
      )
    },
    Moved: () => {
      if (sync.newOrd !== undefined) refusals = moveAuxKey(refusals, k, sync.newOrd)
    },
  })

  return { ...state, positions: sync.positions, index, refusals }
}

/** Read the visible entries of a `SortState` (enforcing refusals and `complete`). */
export const sortEntries = <Row>(
  state: SortState<Row>,
): KeptOutcome<ReadonlyArray<readonly [unknown, Row]>> => {
  if (state.refusals.size > 0) return keptRefused(entryAt(state.refusals, 0)[2] as Node.Refusal)
  if (state.spec.limit !== undefined && !state.spec.complete) {
    return keptIncomplete('cannot answer a bounded sort over an incomplete collection')
  }
  const list =
    state.spec.limit === undefined ? state.index.toArray() : state.index.slice(0, state.spec.limit)
  return keptValue(list.map(e => [e.key, e.value] as const))
}

/** Evaluate a `SortOp` afresh over `entries` (the reference semantics). */
export const evaluateSort = <Row>(
  spec: SortOp<Row>,
  keyOrder: KeyOrder,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  outerEnv?: unknown,
): KeptOutcome<ReadonlyArray<readonly [unknown, Row]>> => {
  const decorated: Array<{
    readonly key: unknown
    readonly sortKey: SortTuple
    readonly row: Row
  }> = []
  for (const [k, row] of entries) {
    const key = normalizeMapKey(k)
    const res = evalSortKey(spec, keyOrder, key, row, outerEnv)
    if (Result.isFailure(res)) return keptRefused(res.failure)
    decorated.push({ key, sortKey: res.success, row })
  }
  if (spec.limit !== undefined && !spec.complete) {
    return keptIncomplete('cannot answer a bounded sort over an incomplete collection')
  }
  // The tuple ends with the row's key, so it ties only a row with itself.
  const cmp = makeTupleComparator(spec, keyOrder)
  decorated.sort((a, b) => cmp(a.sortKey, b.sortKey))
  const sliced = spec.limit === undefined ? decorated : decorated.slice(0, spec.limit)
  return keptValue(sliced.map(e => [e.key, e.row] as const))
}
