/**
 * Persistent incremental `group` operator: HAMT of source-ordered `KeyedTable`
 * buckets + reverse HAMT (`rowKey -> groupKey`) + optional per-group kept fold
 * + canonical group order index.
 */
import { valueKey } from './logicalDomain.js'
import { Match, Result } from 'effect'
import { sameStored } from './storedSame.js'
import { entryAt, type KeyedTable, ordOf, rankOf, rowAt } from './keyedTable.js'
import { addedDelta, movedDelta, removedDelta, updatedDelta, type RowDelta } from './keptDelta.js'
import {
  evaluateFoldIn,
  foldOutcome,
  initFoldOver,
  stepFoldIn,
  type FoldState,
} from './keptFolds.js'
import type { GroupBucket, GroupEntry, GroupOp } from './keptMake.js'
import { keptIncomplete, keptRefused, keptValue, type KeptOutcome } from './keptMakeFolds.js'
import { normalizeMapKey, compareCanonicalKey, emptyMap, PersistentMap } from './keptMap.js'
import { emptyOrderIndex, OrderIndex, orderIndexFromEntries } from './keptOrderTree.js'
import {
  emptyAuxTable,
  entriesOfTable,
  evalRowTerm,
  moveAuxKey,
  rankBeforeRelabel,
  relabelAuxTable,
  removeAuxKey,
  setAuxAt,
  syncPositions,
  type RelabelEntry,
} from './keptPositions.js'
import type { Store } from './keptReceive.js'
import * as Node from './node.js'

/** Persistent state of a kept `GroupOp`. */
export interface GroupState<Row, Out> {
  readonly _tag: 'Group'
  readonly spec: GroupOp<Row, unknown, Out>
  readonly positions: KeyedTable<undefined, string>
  readonly buckets: PersistentMap<unknown, KeyedTable<Row, string>>
  readonly reverse: PersistentMap<unknown, unknown>
  readonly folds: PersistentMap<unknown, FoldState<Row, unknown>>
  readonly groupOrder: OrderIndex<unknown, unknown, Out>
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly foldRefusals: PersistentMap<unknown, Node.Refusal>
  /** How a group's entry is stored for the next stage; none where no stage takes it. */
  readonly store?: Store | undefined
  readonly outerEnv?: unknown
}

const stored = (entry: unknown, store: Store | undefined): unknown =>
  store === undefined ? entry : store(entry)

const evalGroupKey = <Row>(
  term: GroupOp<Row, unknown, unknown>['key'],
  row: Row,
  outerEnv?: unknown,
): Result.Result<unknown, Node.Refusal> => {
  const raw = evalRowTerm(term, row, outerEnv)
  if (Node.isRefusal(raw)) return Result.fail(raw)
  if (raw === null || raw === undefined) return Result.succeed(null)
  const refused = Node.refusedForEquality('kept.group', raw)
  if (refused !== undefined) return Result.fail(refused)
  const key = valueKey(raw, 'kept.group', 'group key')
  return Node.isRefusal(key) ? Result.fail(key) : Result.succeed(key)
}

/** Initialize a persistent `GroupState`. */
export const initGroup = <Row, Out>(
  spec: GroupOp<Row, unknown, Out>,
  keys: ReadonlyArray<unknown>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  positions: KeyedTable<undefined, string>,
  outerEnv?: unknown,
  store?: Store,
): GroupState<Row, Out> => {
  let buckets = emptyMap<unknown, KeyedTable<Row, string>>()
  let reverse = emptyMap<unknown, unknown>()
  let refusals = emptyAuxTable<Node.Refusal>()
  for (let i = 0; i < entries.length; i++) {
    const res = evalGroupKey(spec.key, entries[i]![1], outerEnv)
    if (Result.isFailure(res)) {
      refusals = setAuxAt(refusals, keys[i]!, i, res.failure)
      continue
    }
    const gKey = res.success
    const existing = buckets.get(gKey) ?? emptyAuxTable<Row>()
    buckets = buckets.set(gKey, setAuxAt(existing, keys[i]!, i, entries[i]![1]))
    reverse = reverse.set(keys[i]!, gKey)
  }
  let folds = emptyMap<unknown, FoldState<Row, unknown>>()
  let foldRefusals = emptyMap<unknown, Node.Refusal>()
  const groupEntries: Array<{
    readonly key: unknown
    readonly sortKey: unknown
    readonly value: Out
  }> = []
  const take = (gKey: unknown, entry: unknown): void => {
    const held = stored(entry, store)
    if (Node.isRefusal(held)) foldRefusals = foldRefusals.set(gKey, held)
    else groupEntries.push({ key: gKey, sortKey: gKey, value: held as Out })
  }
  for (const [gKey, bucket] of buckets.entries()) {
    if (spec.fold !== undefined) {
      const fState = initFoldOver(spec.fold, entriesOfTable(bucket), outerEnv)
      folds = folds.set(gKey, fState)
      Match.valueTags(foldOutcome(fState), {
        Value: ({ value }) => {
          const entry: GroupEntry<unknown, unknown> = { key: gKey, value }
          take(gKey, entry)
        },
        Refused: ({ refusal }) => {
          foldRefusals = foldRefusals.set(gKey, refusal)
        },
        Incomplete: () => {},
      })
    } else {
      const entry: GroupBucket<unknown, Row> = { key: gKey, rows: bucket.toArray() }
      take(gKey, entry)
    }
  }
  const groupOrder =
    groupEntries.length === 0
      ? emptyOrderIndex<unknown, unknown, Out>(compareCanonicalKey)
      : orderIndexFromEntries(groupEntries, compareCanonicalKey)
  return {
    _tag: 'Group',
    spec,
    positions,
    buckets,
    reverse,
    folds,
    groupOrder,
    refusals,
    foldRefusals,
    store,
    outerEnv,
  }
}

/** Step a persistent `GroupState` by one `RowDelta`, pushing emitted group deltas to `out`. */
export const stepGroupOne = <Row, Out>(
  state: GroupState<Row, Out>,
  delta: RowDelta<Row, unknown>,
  out: Array<RowDelta<Out, unknown>>,
): GroupState<Row, Out> => {
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let buckets = state.buckets
  let reverse = state.reverse
  let folds = state.folds
  let groupOrder = state.groupOrder
  let foldRefusals = state.foldRefusals
  const k = normalizeMapKey(delta.key)

  if (sync.relabelled.length > 0) {
    const byGroup = new Map<unknown, Array<RelabelEntry>>()
    for (const entry of sync.relabelled) {
      if (reverse.has(entry[0])) {
        const gKey = reverse.get(entry[0])
        const list = byGroup.get(gKey)
        if (list === undefined) byGroup.set(gKey, [entry])
        else list.push(entry)
      }
    }
    for (const [gKey, rel] of byGroup) {
      const b = buckets.get(gKey)
      if (b !== undefined) buckets = buckets.set(gKey, relabelAuxTable(b, rel))
    }
  }

  const refuse = (gKey: unknown, refusal: Node.Refusal): void => {
    foldRefusals = foldRefusals.set(gKey, refusal)
    const prevEntry = groupOrder.get(gKey)
    if (prevEntry === undefined) return
    const rem = groupOrder.remove(gKey)
    groupOrder = rem.index
    out.push(removedDelta(gKey, prevEntry.value, rem.oldRank))
  }
  const put = (gKey: unknown, entry: unknown): void => {
    const held = stored(entry, state.store)
    if (Node.isRefusal(held)) {
      refuse(gKey, held)
      return
    }
    foldRefusals = foldRefusals.remove(gKey)
    const nextOut = held as Out
    const prevEntry = groupOrder.get(gKey)
    if (prevEntry !== undefined && sameStored(prevEntry.value, nextOut)) return
    const up = groupOrder.upsert(gKey, gKey, nextOut)
    groupOrder = up.index
    if (up.oldRank === -1) out.push(addedDelta(gKey, nextOut, up.newRank))
    else out.push(updatedDelta(gKey, prevEntry!.value, nextOut))
  }
  const updateGroupOutput = (
    gKey: unknown,
    nextBucket: KeyedTable<Row, string> | undefined,
    bucketDelta?: RowDelta<Row, unknown>,
  ): void => {
    const prevEntry = groupOrder.get(gKey)
    if (nextBucket === undefined || nextBucket.size === 0) {
      buckets = buckets.remove(gKey)
      folds = folds.remove(gKey)
      foldRefusals = foldRefusals.remove(gKey)
      if (prevEntry !== undefined) {
        const rem = groupOrder.remove(gKey)
        groupOrder = rem.index
        out.push(removedDelta(gKey, prevEntry.value, rem.oldRank))
      }
      return
    }
    buckets = buckets.set(gKey, nextBucket)
    if (state.spec.fold !== undefined) {
      const prevFold = folds.get(gKey)
      const nextFold =
        prevFold === undefined || bucketDelta === undefined
          ? initFoldOver(state.spec.fold, entriesOfTable(nextBucket), state.outerEnv)
          : stepFoldIn(prevFold, [bucketDelta])
      folds = folds.set(gKey, nextFold)
      Match.valueTags(foldOutcome(nextFold), {
        Value: ({ value }) => put(gKey, { key: gKey, value }),
        Refused: ({ refusal }) => refuse(gKey, refusal),
        Incomplete: () => {},
      })
      return
    }
    put(gKey, { key: gKey, rows: nextBucket.toArray() })
  }

  // What a change says stood before is never read: the bucket holds what was taken in.
  const heldIn = (bucket: KeyedTable<Row, string>): Row => rowAt(bucket, ordOf(bucket, k)!) as Row

  Match.valueTags(delta, {
    Added: ({ row }) => {
      if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
      const res = evalGroupKey(state.spec.key, row, state.outerEnv)
      if (Result.isFailure(res)) {
        refusals = setAuxAt(refusals, k, sync.newOrd, res.failure)
        return
      }
      const gKey = res.success
      const prevBucket = buckets.get(gKey) ?? emptyAuxTable<Row>()
      const nextBucket = setAuxAt(prevBucket, k, sync.newOrd, row)
      reverse = reverse.set(k, gKey)
      updateGroupOutput(gKey, nextBucket, addedDelta(k, row, rankOf(nextBucket, sync.newOrd)))
    },
    Removed: () => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, k)
      if (!reverse.has(k)) return
      const gKey = reverse.get(k)
      reverse = reverse.remove(k)
      const prevBucket = buckets.get(gKey)
      if (prevBucket === undefined) return
      const curOrd = ordOf(prevBucket, k)
      const oldRank = curOrd === undefined ? undefined : rankOf(prevBucket, curOrd)
      updateGroupOutput(
        gKey,
        removeAuxKey(prevBucket, k),
        removedDelta(k, heldIn(prevBucket), oldRank),
      )
    },
    Updated: ({ after }) => {
      if (sync.oldOrd === undefined || sync.newOrd === undefined) return
      refusals = removeAuxKey(refusals, k)
      const hadOld = reverse.has(k)
      const oldGroup = hadOld ? reverse.get(k) : undefined
      const res = evalGroupKey(state.spec.key, after, state.outerEnv)
      if (Result.isFailure(res)) {
        if (hadOld) {
          reverse = reverse.remove(k)
          const oldB = buckets.get(oldGroup)
          if (oldB !== undefined) {
            const curOrd = ordOf(oldB, k)
            const oldRank = curOrd === undefined ? undefined : rankOf(oldB, curOrd)
            updateGroupOutput(
              oldGroup,
              removeAuxKey(oldB, k),
              removedDelta(k, heldIn(oldB), oldRank),
            )
          }
        }
        refusals = setAuxAt(refusals, k, sync.newOrd, res.failure)
        return
      }
      const nextGroup = res.success
      if (hadOld && Object.is(oldGroup, nextGroup)) {
        const prevB = buckets.get(nextGroup)!
        const nextB = setAuxAt(prevB, k, sync.newOrd, after)
        updateGroupOutput(nextGroup, nextB, updatedDelta(k, heldIn(prevB), after))
        return
      }
      if (hadOld) {
        const oldB = buckets.get(oldGroup)
        if (oldB !== undefined) {
          const curOrd = ordOf(oldB, k)
          const oldRank = curOrd === undefined ? undefined : rankOf(oldB, curOrd)
          updateGroupOutput(oldGroup, removeAuxKey(oldB, k), removedDelta(k, heldIn(oldB), oldRank))
        }
      }
      reverse = reverse.set(k, nextGroup)
      const nextB = setAuxAt(buckets.get(nextGroup) ?? emptyAuxTable<Row>(), k, sync.newOrd, after)
      updateGroupOutput(nextGroup, nextB, addedDelta(k, after, rankOf(nextB, sync.newOrd)))
    },
    Moved: () => {
      if (sync.newOrd === undefined) return
      refusals = moveAuxKey(refusals, k, sync.newOrd)
      if (!reverse.has(k)) return
      const gKey = reverse.get(k)
      const oldB = buckets.get(gKey)
      if (oldB === undefined) return
      const oldRank = rankBeforeRelabel(state.buckets.get(gKey)!, k)
      if (oldRank === undefined) return
      const nextB = moveAuxKey(oldB, k, sync.newOrd)
      const newRank = rankOf(nextB, sync.newOrd)
      if (oldRank === newRank) {
        buckets = buckets.set(gKey, nextB)
        return
      }
      updateGroupOutput(gKey, nextB, movedDelta(k, oldRank, newRank, heldIn(nextB)))
    },
  })

  return {
    ...state,
    positions: sync.positions,
    buckets,
    reverse,
    folds,
    groupOrder,
    refusals,
    foldRefusals,
  }
}

/** Read the current grouped output entries of a `GroupState` (enforcing refusals). */
export const groupEntries = <Row, Out>(
  state: GroupState<Row, Out>,
): KeptOutcome<ReadonlyArray<readonly [unknown, Out]>> => {
  if (state.refusals.size > 0) return keptRefused(entryAt(state.refusals, 0)[2] as Node.Refusal)
  if (state.foldRefusals.size > 0) {
    const sorted = state.foldRefusals
      .entries()
      .slice()
      .sort((a, b) => compareCanonicalKey(a[0], b[0]))
    return keptRefused(sorted[0]![1])
  }
  return keptValue(state.groupOrder.toArray().map(e => [e.key, e.value] as const))
}

/** Evaluate a `GroupOp` afresh over `entries` (the reference semantics). */
export const evaluateGroup = <Row, Out>(
  spec: GroupOp<Row, unknown, Out>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  outerEnv?: unknown,
  store?: Store,
): KeptOutcome<ReadonlyArray<readonly [unknown, Out]>> => {
  const groups = new Map<unknown, Array<Row>>()
  for (const [, row] of entries) {
    const res = evalGroupKey(spec.key, row, outerEnv)
    if (Result.isFailure(res)) return keptRefused(res.failure)
    const list = groups.get(res.success)
    if (list === undefined) groups.set(res.success, [row])
    else list.push(row)
  }
  const sortedKeys = [...groups.keys()].sort(compareCanonicalKey)
  const out: Array<readonly [unknown, Out]> = []
  const take = (gKey: unknown, entry: unknown) => {
    const held = stored(entry, store)
    if (Node.isRefusal(held)) return keptRefused<ReadonlyArray<readonly [unknown, Out]>>(held)
    out.push([gKey, held as Out] as const)
    return undefined
  }
  for (const gKey of sortedKeys) {
    const rows = groups.get(gKey)!
    if (spec.fold !== undefined) {
      const outcome = evaluateFoldIn(spec.fold, rows, outerEnv)
      const failed = Match.valueTags(outcome, {
        Value: ({ value }) => take(gKey, { key: gKey, value }),
        Refused: r => keptRefused<ReadonlyArray<readonly [unknown, Out]>>(r.refusal),
        Incomplete: inc => keptIncomplete<ReadonlyArray<readonly [unknown, Out]>>(inc.reason),
      })
      if (failed !== undefined) return failed
    } else {
      const failed = take(gKey, { key: gKey, rows })
      if (failed !== undefined) return failed
    }
  }
  return keptValue(out)
}
