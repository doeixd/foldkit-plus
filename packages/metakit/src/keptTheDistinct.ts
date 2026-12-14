/**
 * Persistent incremental `the` and `countDistinct` fold keepers held to the
 * kernel's `ops/folds.ts` reference.
 */
import { Match } from 'effect'
import { entryAt, type KeyedTable } from './keyedTable.js'
import type { RowDelta } from './keptDelta.js'
import {
  keptRefused,
  keptValue,
  type KeptCountDistinctSpec,
  type KeptOutcome,
  type KeptTheSpec,
} from './keptMakeFolds.js'
import { emptyMap, type PersistentMap } from './keptMap.js'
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

/** Persistent state of a kept `the` fold. */
export interface TheState<Row, V = unknown> {
  readonly _tag: 'The'
  readonly spec: KeptTheSpec<Row, V>
  readonly positions: KeyedTable<undefined, string>
  readonly matches: PersistentMap<unknown, Row>
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly outerEnv?: unknown
}

/** Persistent state of a kept `countDistinct` fold. */
export interface CountDistinctState<Row> {
  readonly _tag: 'CountDistinct'
  readonly spec: KeptCountDistinctSpec<Row>
  readonly positions: KeyedTable<undefined, string>
  readonly rowKeys: PersistentMap<unknown, string>
  readonly counts: PersistentMap<string, number>
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly outerEnv?: unknown
}

const evalTheWhere = <Row, V>(
  spec: KeptTheSpec<Row, V>,
  row: Row,
  outerEnv: unknown,
): boolean | Node.Refusal => {
  if (spec.where === undefined) return true
  const res = evalRowTerm(spec.where, row, outerEnv)
  return Node.isRefusal(res) ? res : res === true
}

/** Read the current `KeptOutcome<V | null>` of a persistent `TheState`. */
export const theOutcome = <Row, V>(state: TheState<Row, V>): KeptOutcome<V | null> => {
  if (state.refusals.size > 0) return keptRefused(entryAt(state.refusals, 0)[2] as Node.Refusal)
  if (state.matches.size === 0) return keptValue(null)
  if (state.matches.size > 1) {
    return keptRefused(
      new Node.Refusal({
        reason: 'ambiguous',
        at: 'rows.the',
        detail: 'expected at most one matching row, found more than one',
      }),
    )
  }
  const [only] = state.matches.values()
  const raw = evalRowTerm(state.spec.value, only!, state.outerEnv)
  if (Node.isRefusal(raw)) return keptRefused(raw)
  return keptValue((raw === undefined ? null : raw) as V | null)
}

/** Initialize a persistent `TheState`. */
export const initThe = <Row, V>(
  spec: KeptTheSpec<Row, V>,
  keys: ReadonlyArray<unknown>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  positions: KeyedTable<undefined, string>,
  outerEnv: unknown,
): TheState<Row, V> => {
  let matches = emptyMap<unknown, Row>()
  let refusals = emptyAuxTable<Node.Refusal>()
  for (let i = 0; i < entries.length; i++) {
    const key = keys[i]!
    const row = entries[i]![1]
    const w = evalTheWhere(spec, row, outerEnv)
    if (Node.isRefusal(w)) refusals = setAuxAt(refusals, key, i, w)
    else if (w) matches = matches.set(key, row)
  }
  return { _tag: 'The', spec, positions, matches, refusals, outerEnv }
}

/** Step a persistent `TheState` by one `RowDelta`. */
export const stepTheOne = <Row, V>(
  state: TheState<Row, V>,
  delta: RowDelta<Row, unknown>,
): TheState<Row, V> => {
  const { spec, outerEnv } = state
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let matches = state.matches
  Match.valueTags(delta, {
    Added: ({ key, row }) => {
      if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
      const w = evalTheWhere(spec, row, outerEnv)
      if (Node.isRefusal(w)) refusals = setAuxAt(refusals, key, sync.newOrd, w)
      else if (w) matches = matches.set(key, row)
    },
    Removed: ({ key }) => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, key)
      matches = matches.remove(key)
    },
    Updated: ({ key, after }) => {
      if (sync.oldOrd === undefined || sync.newOrd === undefined) return
      refusals = removeAuxKey(refusals, key)
      const w = evalTheWhere(spec, after, outerEnv)
      if (Node.isRefusal(w)) {
        matches = matches.remove(key)
        refusals = setAuxAt(refusals, key, sync.newOrd, w)
      } else if (w) {
        matches = matches.set(key, after)
      } else {
        matches = matches.remove(key)
      }
    },
    Moved: ({ key }) => {
      if (sync.newOrd !== undefined) refusals = moveAuxKey(refusals, key, sync.newOrd)
    },
  })
  return { ...state, positions: sync.positions, matches, refusals }
}

const canonicalDistinctKey = (value: unknown, where: string): string | null | Node.Refusal => {
  if (value === null || value === undefined || Node.isRefusal(value)) return value ?? null
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? `n:${value === 0 ? 0 : value}`
      : new Node.Refusal({ reason: 'non-finite', at: where, detail: `a value is ${value}` })
  }
  if (typeof value === 'string') {
    return Node.holdsNul([value]) ? Node.unportable(where) : `s:${Node.wellFormed(value)}`
  }
  if (typeof value === 'boolean') return value ? 'b:1' : 'b:0'
  return Node.illTyped(where, 'a string, number, or boolean', value)
}

const evalDistinctContrib = <Row>(
  spec: KeptCountDistinctSpec<Row>,
  row: Row,
  outerEnv: unknown,
): string | null | Node.Refusal => {
  if (spec.where !== undefined) {
    const w = evalRowTerm(spec.where, row, outerEnv)
    if (Node.isRefusal(w)) return w
    if (w !== true) return null
  }
  return canonicalDistinctKey(evalRowTerm(spec.value, row, outerEnv), 'rows.countDistinct')
}

const incCount = (
  counts: PersistentMap<string, number>,
  key: string,
): PersistentMap<string, number> => counts.set(key, (counts.get(key) ?? 0) + 1)

const decCount = (
  counts: PersistentMap<string, number>,
  key: string,
): PersistentMap<string, number> => {
  const prev = counts.get(key)
  if (prev === undefined || prev <= 1) return counts.remove(key)
  return counts.set(key, prev - 1)
}

/** Read the current `KeptOutcome<number>` of a persistent `CountDistinctState`. */
export const countDistinctOutcome = <Row>(state: CountDistinctState<Row>): KeptOutcome<number> =>
  state.refusals.size > 0
    ? keptRefused(entryAt(state.refusals, 0)[2] as Node.Refusal)
    : keptValue(state.counts.size)

/** Initialize a persistent `CountDistinctState`. */
export const initCountDistinct = <Row>(
  spec: KeptCountDistinctSpec<Row>,
  keys: ReadonlyArray<unknown>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  positions: KeyedTable<undefined, string>,
  outerEnv: unknown,
): CountDistinctState<Row> => {
  let rowKeys = emptyMap<unknown, string>()
  let counts = emptyMap<string, number>()
  let refusals = emptyAuxTable<Node.Refusal>()
  for (let i = 0; i < entries.length; i++) {
    const key = keys[i]!
    const res = evalDistinctContrib(spec, entries[i]![1], outerEnv)
    if (Node.isRefusal(res)) refusals = setAuxAt(refusals, key, i, res)
    else if (res !== null) {
      rowKeys = rowKeys.set(key, res)
      counts = incCount(counts, res)
    }
  }
  return { _tag: 'CountDistinct', spec, positions, rowKeys, counts, refusals, outerEnv }
}

/** Step a persistent `CountDistinctState` by one `RowDelta`. */
export const stepCountDistinctOne = <Row>(
  state: CountDistinctState<Row>,
  delta: RowDelta<Row, unknown>,
): CountDistinctState<Row> => {
  const { spec, outerEnv } = state
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let rowKeys = state.rowKeys
  let counts = state.counts
  const retract = (key: unknown): void => {
    const prev = rowKeys.get(key)
    if (prev !== undefined) {
      rowKeys = rowKeys.remove(key)
      counts = decCount(counts, prev)
    }
  }
  Match.valueTags(delta, {
    Added: ({ key, row }) => {
      if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
      const res = evalDistinctContrib(spec, row, outerEnv)
      if (Node.isRefusal(res)) refusals = setAuxAt(refusals, key, sync.newOrd, res)
      else if (res !== null) {
        rowKeys = rowKeys.set(key, res)
        counts = incCount(counts, res)
      }
    },
    Removed: ({ key }) => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, key)
      retract(key)
    },
    Updated: ({ key, after }) => {
      if (sync.oldOrd === undefined || sync.newOrd === undefined) return
      refusals = removeAuxKey(refusals, key)
      retract(key)
      const res = evalDistinctContrib(spec, after, outerEnv)
      if (Node.isRefusal(res)) refusals = setAuxAt(refusals, key, sync.newOrd, res)
      else if (res !== null) {
        rowKeys = rowKeys.set(key, res)
        counts = incCount(counts, res)
      }
    },
    Moved: ({ key }) => {
      if (sync.newOrd !== undefined) refusals = moveAuxKey(refusals, key, sync.newOrd)
    },
  })
  return { ...state, positions: sync.positions, rowKeys, counts, refusals }
}
