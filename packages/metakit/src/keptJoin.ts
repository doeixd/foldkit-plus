/**
 * Atomic incremental stepping for a persistent `JoinState` over a declared
 * `Relation`, handling cross-term commits (parent and pointing child changing
 * in the same commit) without double-counting.
 */
import { Equal, Match } from 'effect'
import { entryAt, type KeyedTable, ordOf, rankOf, rowAt } from './keyedTable.js'
import { addedDelta, movedDelta, removedDelta, updatedDelta, type RowDelta } from './keptDelta.js'
import { initFold, stepFold } from './keptFolds.js'
import { buildJoinedOutput, readJoinKey, type JoinState } from './keptJoinState.js'
import type { PersistentMap } from './keptMap.js'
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

const normKey = <K>(k: K): K => (Object.is(k, -0) ? (0 as K) : k)
const sameValue = (a: unknown, b: unknown): boolean => Object.is(a, b) || Equal.equals(a, b)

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
  const movedParents = new Map<unknown, number>()
  const removedParents = new Map<unknown, readonly [Out, number]>()

  for (const delta of parentDeltas) {
    const sync = syncPositions(parentPositions, delta)
    const outputBefore = output
    parentPositions = sync.positions
    parents = relabelAuxTable(parents, sync.relabelled)
    parentRefusals = relabelAuxTable(parentRefusals, sync.relabelled)
    output = relabelAuxTable(output, sync.relabelled)
    foldRefusals = relabelAuxTable(foldRefusals, sync.relabelled)
    parentsByJoinKey = relabelBucketMap(parentsByJoinKey, parentJoinKey, sync.relabelled)

    const k = normKey(delta.key)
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
        const res = readJoinKey(row, spec.parentKeyFields, 'kept.join')
        if (!res.ok) parentRefusals = setAuxAt(parentRefusals, k, sync.newOrd, res.refusal)
        else {
          parentJoinKey = parentJoinKey.set(k, res.key)
          if (res.key !== null) {
            const b = parentsByJoinKey.get(res.key) ?? emptyAuxTable<Parent>()
            parentsByJoinKey = parentsByJoinKey.set(res.key, setAuxAt(b, k, sync.newOrd, row))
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
        const outOrd = ordOf(output, k)
        if (outOrd !== undefined) {
          removedParents.set(k, [rowAt(output, outOrd) as Out, rankOf(output, outOrd)] as const)
          output = removeAuxKey(output, k)
        }
        touchedParents.delete(k)
      },
      Updated: ({ after }) => {
        if (sync.oldOrd === undefined || sync.newOrd === undefined) return
        parents = setAuxAt(parents, k, sync.newOrd, after)
        parentRefusals = removeAuxKey(parentRefusals, k)
        detachParentKey()
        const res = readJoinKey(after, spec.parentKeyFields, 'kept.join')
        if (!res.ok) parentRefusals = setAuxAt(parentRefusals, k, sync.newOrd, res.refusal)
        else {
          parentJoinKey = parentJoinKey.set(k, res.key)
          if (res.key !== null) {
            const b = parentsByJoinKey.get(res.key) ?? emptyAuxTable<Parent>()
            parentsByJoinKey = parentsByJoinKey.set(res.key, setAuxAt(b, k, sync.newOrd, after))
          }
        }
        touchedParents.add(k)
      },
      Moved: () => {
        if (sync.newOrd === undefined) return
        const fromRank = rankBeforeRelabel(outputBefore, k)
        if (fromRank !== undefined && !movedParents.has(k)) movedParents.set(k, fromRank)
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
        ? initFold(spec.fold, entriesOfTable(bucket), outerEnv)
        : stepFold(prev, [d]),
    )
  }

  const detachChild = (ck: unknown, oldFk: unknown, row: Child): void => {
    childReverse = childReverse.remove(ck)
    const oldB = childrenByParent.get(oldFk)
    if (oldB === undefined) return
    const curOrd = ordOf(oldB, ck)
    const oldRank = curOrd === undefined ? undefined : rankOf(oldB, curOrd)
    const nextB = removeAuxKey(oldB, ck)
    childrenByParent =
      nextB.size === 0 ? childrenByParent.remove(oldFk) : childrenByParent.set(oldFk, nextB)
    stepChildFold(oldFk, nextB, removedDelta(ck, row, oldRank))
    touchedJoinKeys.add(oldFk)
  }

  for (const delta of childDeltas) {
    const sync = syncPositions(childPositions, delta)
    const bucketsBefore = childrenByParent
    childPositions = sync.positions
    childRefusals = relabelAuxTable(childRefusals, sync.relabelled)
    childrenByParent = relabelBucketMap(childrenByParent, childReverse, sync.relabelled)

    const ck = normKey(delta.key)
    Match.valueTags(delta, {
      Added: ({ row }) => {
        if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
        const res = readJoinKey(row, spec.foreignKeyFields, 'kept.join')
        if (!res.ok) {
          childRefusals = setAuxAt(childRefusals, ck, sync.newOrd, res.refusal)
          return
        }
        if (res.key !== null) {
          childReverse = childReverse.set(ck, res.key)
          const nextB = setAuxAt(
            childrenByParent.get(res.key) ?? emptyAuxTable<Child>(),
            ck,
            sync.newOrd,
            row,
          )
          childrenByParent = childrenByParent.set(res.key, nextB)
          stepChildFold(res.key, nextB, addedDelta(ck, row, rankOf(nextB, sync.newOrd)))
          touchedJoinKeys.add(res.key)
        }
      },
      Removed: ({ row }) => {
        if (sync.oldOrd === undefined) return
        childRefusals = removeAuxKey(childRefusals, ck)
        const oldFk = childReverse.get(ck)
        if (oldFk !== undefined) detachChild(ck, oldFk, row)
      },
      Updated: ({ before, after }) => {
        if (sync.oldOrd === undefined || sync.newOrd === undefined) return
        childRefusals = removeAuxKey(childRefusals, ck)
        const oldFk = childReverse.get(ck)
        const res = readJoinKey(after, spec.foreignKeyFields, 'kept.join')
        if (!res.ok) {
          if (oldFk !== undefined) detachChild(ck, oldFk, before)
          childRefusals = setAuxAt(childRefusals, ck, sync.newOrd, res.refusal)
          return
        }
        if (oldFk !== undefined && Object.is(oldFk, res.key)) {
          const nextB = setAuxAt(childrenByParent.get(res.key)!, ck, sync.newOrd, after)
          childrenByParent = childrenByParent.set(res.key, nextB)
          stepChildFold(res.key, nextB, updatedDelta(ck, before, after))
          touchedJoinKeys.add(res.key)
          return
        }
        if (oldFk !== undefined) detachChild(ck, oldFk, before)
        if (res.key !== null) {
          childReverse = childReverse.set(ck, res.key)
          const nextB = setAuxAt(
            childrenByParent.get(res.key) ?? emptyAuxTable<Child>(),
            ck,
            sync.newOrd,
            after,
          )
          childrenByParent = childrenByParent.set(res.key, nextB)
          stepChildFold(res.key, nextB, addedDelta(ck, after, rankOf(nextB, sync.newOrd)))
          touchedJoinKeys.add(res.key)
        }
      },
      Moved: ({ row }) => {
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

  const outDeltas: Array<RowDelta<Out, unknown>> = []
  for (const [k, [oldOut, oldRank]] of removedParents)
    outDeltas.push(removedDelta(k, oldOut, oldRank))
  for (const k of touchedParents) {
    const pOrd = ordOf(parents, k)
    if (pOrd === undefined) continue
    const prevOrd = ordOf(output, k)
    const prevOut = prevOrd === undefined ? undefined : (rowAt(output, prevOrd) as Out)
    if (ordOf(parentRefusals, k) !== undefined) {
      if (prevOrd !== undefined) {
        outDeltas.push(removedDelta(k, prevOut!, rankOf(output, prevOrd)))
        output = removeAuxKey(output, k)
      }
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
        if (prevOut === undefined) outDeltas.push(addedDelta(k, value, rankOf(output, pOrd)))
        else if (!sameValue(prevOut, value)) outDeltas.push(updatedDelta(k, prevOut, value))
      },
      Refused: ({ refusal }) => {
        foldRefusals = setAuxAt(foldRefusals, k, pOrd, refusal)
        if (prevOrd !== undefined) {
          outDeltas.push(removedDelta(k, prevOut!, rankOf(output, prevOrd)))
          output = removeAuxKey(output, k)
        }
      },
      Incomplete: () => {},
    })
  }
  for (const [k, fromRank] of movedParents) {
    const curOrd = ordOf(output, k)
    if (curOrd === undefined) continue
    const toRank = rankOf(output, curOrd)
    if (fromRank !== toRank) {
      outDeltas.push(movedDelta(k, fromRank, toRank, rowAt(output, curOrd) as Out))
    }
  }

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
