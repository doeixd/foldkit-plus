import { enteringDeltas, unread } from './keptIngress.js'
/**
 * Atomic incremental stepping for a persistent `JoinState` over a declared
 * `Relation`, handling cross-term commits (parent and pointing child changing
 * in the same commit) without double-counting.
 */
import { Match, Result } from 'effect'
import { entryAt, type KeyedTable, ordOf, rankOf, rowAt } from './keyedTable.js'
import {
  addedDelta,
  movedDelta,
  placeGiving,
  removedDelta,
  removeGiving,
  updatedDelta,
  type RowDelta,
} from './keptDelta.js'
import { initFoldOver, stepFoldIn } from './keptFolds.js'
import {
  buildJoinedOutput,
  joinPathsOf,
  readJoinKey,
  type JoinState,
  joinDoors,
} from './keptJoinState.js'
import { normalizeMapKey, type PersistentMap } from './keptMap.js'
import {
  emptyAuxTable,
  entriesOfTable,
  moveAuxKey,
  rankBeforeRelabel,
  relabelAuxTable,
  removeAuxKey,
  setAuxAt,
  syncPositions,
  type RelabelEntry,
} from './keptPositions.js'

/** Result of atomically stepping a kept `JoinState` with parent and child deltas from one commit. */
export interface JoinStepResult<Parent, Child, Out> {
  readonly state: JoinState<Parent, Child, Out>
  readonly deltas: ReadonlyArray<RowDelta<Out, unknown>>
}

const relabelBucketMap = <V>(
  map: PersistentMap<unknown, KeyedTable<V, string>>,
  reverse: PersistentMap<unknown, unknown>,
  relabelled: ReadonlyArray<RelabelEntry>,
): PersistentMap<unknown, KeyedTable<V, string>> => {
  if (relabelled.length === 0) return map
  const byKey = new Map<unknown, Array<RelabelEntry>>()
  for (const rel of relabelled) {
    const gk = reverse.get(rel[0])
    if (gk !== undefined && gk !== null) {
      const list = byKey.get(gk)
      if (list === undefined) byKey.set(gk, [rel])
      else list.push(rel)
    }
  }
  let next = map
  for (const [gk, rel] of byKey) {
    const b = next.get(gk)
    if (b !== undefined) next = next.set(gk, relabelAuxTable(b, rel))
  }
  return next
}

/**
 * Step a persistent `JoinState` atomically over one commit's parent deltas and
 * child deltas, handling the cross term (a parent and its pointing child
 * changing in the same commit) without double-counting.
 */
export const stepJoin = <Parent, Child, Out>(
  state: JoinState<Parent, Child, Out>,
  parentDeltas: ReadonlyArray<RowDelta<Parent, unknown>>,
  childDeltas: ReadonlyArray<RowDelta<Child, unknown>>,
): JoinStepResult<Parent, Child, Out> => {
  if (parentDeltas.length === 0 && childDeltas.length === 0) return { state, deltas: [] }
  const { spec, outerEnv } = state
  const doors = joinDoors(spec)
  const parentChanges = enteringDeltas(doors.parent, parentDeltas, unread)
  const childChanges = enteringDeltas(doors.child, childDeltas, unread)
  let {
    parentPositions,
    parents,
    parentJoinKey,
    parentsByJoinKey,
    parentRefusals,
    childPositions,
    childrenByParent,
    childReverse,
    childFolds,
    childRefusals,
    output,
    foldRefusals,
  } = state

  const touchedParents = new Set<unknown>()
  const touchedJoinKeys = new Set<unknown>()
  // Every parent whose output row may have come, gone or changed place this commit.
  const placedParents = new Set<unknown>()

  for (const delta of parentChanges) {
    const sync = syncPositions(parentPositions, delta)
    parentPositions = sync.positions
    parents = relabelAuxTable(parents, sync.relabelled)
    parentRefusals = relabelAuxTable(parentRefusals, sync.relabelled)
    output = relabelAuxTable(output, sync.relabelled)
    foldRefusals = relabelAuxTable(foldRefusals, sync.relabelled)
    parentsByJoinKey = relabelBucketMap(parentsByJoinKey, parentJoinKey, sync.relabelled)

    const k = normalizeMapKey(delta.key)
    placedParents.add(k)
    const detachParentKey = (): void => {
      if (!parentJoinKey.has(k)) return
      const oldJk = parentJoinKey.get(k)
      parentJoinKey = parentJoinKey.remove(k)
      if (oldJk !== null && oldJk !== undefined) {
        const b = parentsByJoinKey.get(oldJk)
        if (b !== undefined) {
          const next = removeAuxKey(b, k)
          parentsByJoinKey =
            next.size === 0 ? parentsByJoinKey.remove(oldJk) : parentsByJoinKey.set(oldJk, next)
        }
      }
    }

    Match.valueTags(delta, {
      Added: ({ row }) => {
        if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
        parents = setAuxAt(parents, k, sync.newOrd, row)
        const res = readJoinKey(row, joinPathsOf(spec).parent, 'kept.join')
        if (Result.isFailure(res))
          parentRefusals = setAuxAt(parentRefusals, k, sync.newOrd, res.failure)
        else {
          parentJoinKey = parentJoinKey.set(k, res.success)
          if (res.success !== null) {
            const b = parentsByJoinKey.get(res.success) ?? emptyAuxTable<Parent>()
            parentsByJoinKey = parentsByJoinKey.set(res.success, setAuxAt(b, k, sync.newOrd, row))
          }
        }
        touchedParents.add(k)
      },
      Removed: () => {
        if (sync.oldOrd === undefined) return
        parents = removeAuxKey(parents, k)
        parentRefusals = removeAuxKey(parentRefusals, k)
        foldRefusals = removeAuxKey(foldRefusals, k)
        detachParentKey()
        output = removeAuxKey(output, k)
        touchedParents.delete(k)
      },
      Updated: ({ after }) => {
        if (sync.oldOrd === undefined || sync.newOrd === undefined) return
        parents = setAuxAt(parents, k, sync.newOrd, after)
        parentRefusals = removeAuxKey(parentRefusals, k)
        detachParentKey()
        const res = readJoinKey(after, joinPathsOf(spec).parent, 'kept.join')
        if (Result.isFailure(res))
          parentRefusals = setAuxAt(parentRefusals, k, sync.newOrd, res.failure)
        else {
          parentJoinKey = parentJoinKey.set(k, res.success)
          if (res.success !== null) {
            const b = parentsByJoinKey.get(res.success) ?? emptyAuxTable<Parent>()
            parentsByJoinKey = parentsByJoinKey.set(res.success, setAuxAt(b, k, sync.newOrd, after))
          }
        }
        touchedParents.add(k)
      },
      Moved: () => {
        if (sync.newOrd === undefined) return
        parents = moveAuxKey(parents, k, sync.newOrd)
        parentRefusals = moveAuxKey(parentRefusals, k, sync.newOrd)
        foldRefusals = moveAuxKey(foldRefusals, k, sync.newOrd)
        const jk = parentJoinKey.get(k)
        if (jk !== undefined && jk !== null) {
          const b = parentsByJoinKey.get(jk)
          if (b !== undefined)
            parentsByJoinKey = parentsByJoinKey.set(jk, moveAuxKey(b, k, sync.newOrd))
        }
        output = moveAuxKey(output, k, sync.newOrd)
      },
    })
  }

  const stepChildFold = (
    fk: unknown,
    bucket: KeyedTable<Child, string>,
    d: RowDelta<Child, unknown>,
  ): void => {
    if (spec.fold === undefined) return
    if (bucket.size === 0) {
      childFolds = childFolds.remove(fk)
      return
    }
    const prev = childFolds.get(fk)
    childFolds = childFolds.set(
      fk,
      prev === undefined
        ? initFoldOver(spec.fold, entriesOfTable(bucket), outerEnv)
        : stepFoldIn(prev, [d]),
    )
  }

  const detachChild = (ck: unknown, oldFk: unknown): void => {
    childReverse = childReverse.remove(ck)
    const oldB = childrenByParent.get(oldFk)
    if (oldB === undefined) return
    const curOrd = ordOf(oldB, ck)
    const oldRank = curOrd === undefined ? undefined : rankOf(oldB, curOrd)
    const row = rowAt(oldB, curOrd!) as Child
    const nextB = removeAuxKey(oldB, ck)
    childrenByParent =
      nextB.size === 0 ? childrenByParent.remove(oldFk) : childrenByParent.set(oldFk, nextB)
    stepChildFold(oldFk, nextB, removedDelta(ck, row, oldRank))
    touchedJoinKeys.add(oldFk)
  }

  for (const delta of childChanges) {
    const sync = syncPositions(childPositions, delta)
    const bucketsBefore = childrenByParent
    childPositions = sync.positions
    childRefusals = relabelAuxTable(childRefusals, sync.relabelled)
    childrenByParent = relabelBucketMap(childrenByParent, childReverse, sync.relabelled)

    const ck = normalizeMapKey(delta.key)
    Match.valueTags(delta, {
      Added: ({ row }) => {
        if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
        const res = readJoinKey(row, joinPathsOf(spec).child, 'kept.join')
        if (Result.isFailure(res)) {
          childRefusals = setAuxAt(childRefusals, ck, sync.newOrd, res.failure)
          return
        }
        if (res.success !== null) {
          childReverse = childReverse.set(ck, res.success)
          const nextB = setAuxAt(
            childrenByParent.get(res.success) ?? emptyAuxTable<Child>(),
            ck,
            sync.newOrd,
            row,
          )
          childrenByParent = childrenByParent.set(res.success, nextB)
          stepChildFold(res.success, nextB, addedDelta(ck, row, rankOf(nextB, sync.newOrd)))
          touchedJoinKeys.add(res.success)
        }
      },
      Removed: () => {
        if (sync.oldOrd === undefined) return
        childRefusals = removeAuxKey(childRefusals, ck)
        const oldFk = childReverse.get(ck)
        if (oldFk !== undefined) detachChild(ck, oldFk)
      },
      Updated: ({ after }) => {
        if (sync.oldOrd === undefined || sync.newOrd === undefined) return
        childRefusals = removeAuxKey(childRefusals, ck)
        const oldFk = childReverse.get(ck)
        const res = readJoinKey(after, joinPathsOf(spec).child, 'kept.join')
        if (Result.isFailure(res)) {
          if (oldFk !== undefined) detachChild(ck, oldFk)
          childRefusals = setAuxAt(childRefusals, ck, sync.newOrd, res.failure)
          return
        }
        if (oldFk !== undefined && Object.is(oldFk, res.success)) {
          const prevB = childrenByParent.get(res.success)!
          const before = rowAt(prevB, ordOf(prevB, ck)!) as Child
          const nextB = setAuxAt(prevB, ck, sync.newOrd, after)
          childrenByParent = childrenByParent.set(res.success, nextB)
          stepChildFold(res.success, nextB, updatedDelta(ck, before, after))
          touchedJoinKeys.add(res.success)
          return
        }
        if (oldFk !== undefined) detachChild(ck, oldFk)
        if (res.success !== null) {
          childReverse = childReverse.set(ck, res.success)
          const nextB = setAuxAt(
            childrenByParent.get(res.success) ?? emptyAuxTable<Child>(),
            ck,
            sync.newOrd,
            after,
          )
          childrenByParent = childrenByParent.set(res.success, nextB)
          stepChildFold(res.success, nextB, addedDelta(ck, after, rankOf(nextB, sync.newOrd)))
          touchedJoinKeys.add(res.success)
        }
      },
      Moved: () => {
        if (sync.newOrd === undefined) return
        childRefusals = moveAuxKey(childRefusals, ck, sync.newOrd)
        const fk = childReverse.get(ck)
        if (fk === undefined) return
        const oldB = childrenByParent.get(fk)
        if (oldB === undefined) return
        const oldRank = rankBeforeRelabel(bucketsBefore.get(fk)!, ck)
        if (oldRank === undefined) return
        const nextB = moveAuxKey(oldB, ck, sync.newOrd)
        const newRank = rankOf(nextB, sync.newOrd)
        childrenByParent = childrenByParent.set(fk, nextB)
        if (oldRank !== newRank) {
          const row = rowAt(nextB, sync.newOrd) as Child
          stepChildFold(fk, nextB, movedDelta(ck, oldRank, newRank, row))
          touchedJoinKeys.add(fk)
        }
      },
    })
  }

  for (const jk of touchedJoinKeys) {
    const pBucket = parentsByJoinKey.get(jk)
    if (pBucket !== undefined) {
      for (let i = 0; i < pBucket.size; i++) touchedParents.add(entryAt(pBucket, i)[1])
    }
  }

  for (const k of touchedParents) {
    const pOrd = ordOf(parents, k)
    if (pOrd === undefined) continue
    placedParents.add(k)
    if (ordOf(parentRefusals, k) !== undefined) {
      output = removeAuxKey(output, k)
      foldRefusals = removeAuxKey(foldRefusals, k)
      continue
    }
    const built = buildJoinedOutput(
      spec,
      rowAt(parents, pOrd) as Parent,
      parentJoinKey.get(k) ?? null,
      childrenByParent,
      childFolds,
    )
    Match.valueTags(built, {
      Value: ({ value }) => {
        foldRefusals = removeAuxKey(foldRefusals, k)
        output = setAuxAt(output, k, pOrd, value)
      },
      Refused: ({ refusal }) => {
        foldRefusals = setAuxAt(foldRefusals, k, pOrd, refusal)
        output = removeAuxKey(output, k)
      },
      Incomplete: () => {},
    })
  }

  // The change is read off the final output in one pass, against a working copy of the last
  // output, so each add or move is placed among rows the deltas before it already moved.
  // Rows no parent delta or child touched keep their order relative to each other, so the
  // two outputs agree outside the ranks of `placedParents` and only those ranks are walked.
  const outDeltas: Array<RowDelta<Out, unknown>> = []
  let working = state.output
  for (const k of placedParents) {
    if (ordOf(output, k) === undefined) working = removeGiving(working, k, outDeltas)
  }
  let from = output.size
  let to = -1
  for (const k of placedParents) {
    const was = ordOf(working, k)
    if (was !== undefined) from = Math.min(from, rankOf(working, was))
    const now = ordOf(output, k)
    if (now !== undefined) {
      const rank = rankOf(output, now)
      from = Math.min(from, rank)
      to = Math.max(to, rank)
    }
  }
  placeGiving(working, output, from, to, outDeltas)

  return {
    state: {
      ...state,
      parentPositions,
      parents,
      parentJoinKey,
      parentsByJoinKey,
      childPositions,
      childrenByParent,
      childReverse,
      childFolds,
      output,
      parentRefusals,
      childRefusals,
      foldRefusals,
    },
    deltas: outDeltas,
  }
}
