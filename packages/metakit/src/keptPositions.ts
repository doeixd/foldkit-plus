/**
 * Shared persistent source-order position tracking (`syncPositions`),
 * relabel propagation (`relabelAuxTable`), auxiliary `KeyedTable` helpers,
 * and `RowTerm` evaluation used by kept folds and operators.
 */
import { Match } from 'effect'
import {
  appended,
  entryAt,
  insertedAt,
  insertedAtOrd,
  type KeyedTable,
  tableOf,
  ordOf,
  partsOf,
  rankOf,
  removedAt,
  replacedAt,
  rowAt,
} from './keyedTable.js'
import type { RowChange } from './keptDelta.js'
import { entryTable } from './keptTable.js'
import { normalizeMapKey } from './keptMap.js'
import { rowBinding, type RowTerm } from './keptMakeFolds.js'
import type { Authentic } from './made.js'
import * as Node from './node.js'
import { type Copying, reading } from './copyWalk.js'
import type { Store } from './keptReceive.js'
import { evalNode, evaluateWith } from './ops/eval.js'

/** Relabelled order-key entry produced when a `KeyedTable` window renumbers. */
export type RelabelEntry = readonly [key: unknown, oldOrd: number, newOrd: number]

/** Build an empty `KeyedTable` for internal position/refusal tracking. */
export const emptyAuxTable = <V>(): KeyedTable<V, string> =>
  entryTable<V, string>('', ...partsOf([], []))

/** Build a `positions` table from an ordered array of normalized keys. */
export const makePositions = (keys: ReadonlyArray<unknown>): KeyedTable<undefined, string> =>
  entryTable<undefined, string>(
    '',
    ...partsOf(
      keys,
      keys.map(() => undefined),
    ),
  )

/** Apply `relabelled` order-key updates to an auxiliary table sharing order keys with `positions`. */
export const relabelAuxTable = <V>(
  table: KeyedTable<V, string>,
  relabelled: ReadonlyArray<RelabelEntry>,
): KeyedTable<V, string> => {
  if (relabelled.length === 0 || table.size === 0) return table
  const present: Array<readonly [unknown, number, V]> = []
  let next = table
  for (const [key, , newOrd] of relabelled) {
    const curOrd = ordOf(next, key)
    if (curOrd !== undefined) {
      present.push([key, newOrd, rowAt(next, curOrd) as V] as const)
      next = tableOf(next, removedAt(next, curOrd, key))
    }
  }
  for (const [key, newOrd, val] of present) {
    next = tableOf(next, insertedAtOrd(next, newOrd, key, val))
  }
  return next
}

/**
 * The rank `key` held in `table` before a step relabelled it. Read a moved row's
 * old place here, never from the relabelled table: a relabel renumbers the rows
 * around the move's target and leaves the moved row's old order key among them,
 * so its rank there can be anything, and the move is lost or misplaced.
 */
export const rankBeforeRelabel = <V>(
  table: KeyedTable<V, string>,
  key: unknown,
): number | undefined => {
  const ord = ordOf(table, normalizeMapKey(key))
  return ord === undefined ? undefined : rankOf(table, ord)
}

/** Update a source-order `positions` table for one `RowChange`, reporting any relabelled keys. */
export const syncPositions = (
  positions: KeyedTable<undefined, string>,
  delta: RowChange<unknown, unknown>,
): {
  readonly positions: KeyedTable<undefined, string>
  readonly oldOrd: number | undefined
  readonly newOrd: number | undefined
  readonly relabelled: ReadonlyArray<RelabelEntry>
} => {
  const relabelled: Array<RelabelEntry> = []
  const onRelabel = (k: unknown, oldOrd: number, newOrd: number): void => {
    relabelled.push([k, oldOrd, newOrd] as const)
  }
  return Match.valueTags(delta, {
    Added: ({ key, at }) => {
      const k = normalizeMapKey(key)
      const existing = ordOf(positions, k)
      if (existing !== undefined) {
        throw new Error(`[metakit] Kept: Added delta requires key ${String(k)} to be absent`)
      }
      const next =
        at === undefined || at >= positions.size
          ? tableOf(positions, appended(positions, k, undefined))
          : tableOf(positions, insertedAt(positions, Math.max(0, at), k, undefined, onRelabel))
      return { positions: next, oldOrd: undefined, newOrd: ordOf(next, k), relabelled }
    },
    Removed: ({ key }) => {
      const k = normalizeMapKey(key)
      const existing = ordOf(positions, k)
      if (existing === undefined) {
        throw new Error(`[metakit] Kept: Removed delta requires key ${String(k)} to be present`)
      }
      const next = tableOf(positions, removedAt(positions, existing, k))
      return { positions: next, oldOrd: existing, newOrd: undefined, relabelled }
    },
    Updated: ({ key }) => {
      const k = normalizeMapKey(key)
      const existing = ordOf(positions, k)
      if (existing === undefined) {
        throw new Error(`[metakit] Kept: Updated delta requires key ${String(k)} to be present`)
      }
      return { positions, oldOrd: existing, newOrd: existing, relabelled }
    },
    Moved: ({ key, to }) => {
      const k = normalizeMapKey(key)
      const existing = ordOf(positions, k)
      if (existing === undefined) {
        throw new Error(`[metakit] Kept: Moved delta requires key ${String(k)} to be present`)
      }
      const without = tableOf(positions, removedAt(positions, existing, k))
      const clamped = Math.max(0, Math.min(without.size, to))
      const next = tableOf(without, insertedAt(without, clamped, k, undefined, onRelabel))
      return { positions: next, oldOrd: existing, newOrd: ordOf(next, k), relabelled }
    },
  })
}

/** Put or replace `value` at `ord` for `key` in an auxiliary table. */
export const setAuxAt = <V>(
  table: KeyedTable<V, string>,
  key: unknown,
  ord: number,
  value: V,
): KeyedTable<V, string> => {
  const k = normalizeMapKey(key)
  const cur = ordOf(table, k)
  if (cur !== undefined) {
    if (cur === ord) return tableOf(table, replacedAt(table, cur, k, k, value))
    const removed = tableOf(table, removedAt(table, cur, k))
    return tableOf(removed, insertedAtOrd(removed, ord, k, value))
  }
  return tableOf(table, insertedAtOrd(table, ord, k, value))
}

/** Remove `key` from an auxiliary table if present. */
export const removeAuxKey = <V>(
  table: KeyedTable<V, string>,
  key: unknown,
): KeyedTable<V, string> => {
  const k = normalizeMapKey(key)
  const cur = ordOf(table, k)
  return cur === undefined ? table : tableOf(table, removedAt(table, cur, k))
}

/** Move `key` to `newOrd` in an auxiliary table if present. */
export const moveAuxKey = <V>(
  table: KeyedTable<V, string>,
  key: unknown,
  newOrd: number,
): KeyedTable<V, string> => {
  const k = normalizeMapKey(key)
  const cur = ordOf(table, k)
  if (cur === undefined || cur === newOrd) return table
  const val = rowAt(table, cur) as V
  const removed = tableOf(table, removedAt(table, cur, k))
  return tableOf(removed, insertedAtOrd(removed, newOrd, k, val))
}

/** Extract `[key, row]` entries in order from a `KeyedTable`. */
export const entriesOfTable = <Row>(
  table: KeyedTable<Row, string>,
): ReadonlyArray<readonly [unknown, Row]> => {
  const out = new Array<readonly [unknown, Row]>(table.size)
  for (let i = 0; i < table.size; i++) {
    const [, k, r] = entryAt(table, i)
    out[i] = [k, r as Row] as const
  }
  return out
}

/** A row in a fold uses the same scope as the original expression. */
const rowEnv = (term: ReturnType<typeof rowBinding>, row: unknown, outer: unknown): unknown =>
  term === undefined ? row : Node.withEach(outer, row, term.binder)

/** A declared reduce supplies its own table. An extracted row already has one. */
export const evalRowTerm = <Row, Out>(
  term: RowTerm<Row, Out>,
  row: Row,
  outerEnv?: unknown,
  foreign?: Authentic<Node.ForeignImplementations>,
  reads?: Copying,
): unknown => {
  if (Node.isRefusal(row)) return row
  const bound = rowBinding(term)
  return evalNode(term.node, rowEnv(bound, row, outerEnv), bound?.implementations ?? foreign, reads)
}

/** What a map's `term` gives of `row`, stored by the place it goes to. */
export const storedRowOf = <Row, Out>(
  term: RowTerm<Row, Out>,
  row: Row,
  outer: unknown,
  store: Store,
): unknown => {
  if (Node.isRefusal(row)) return row
  const bound = rowBinding(term)
  const run = evaluateWith(bound?.implementations, reading())
  return store(run(term.node, rowEnv(bound, row, outer), 'state'))
}

/** A nonlocal keep is one bound selection over the current list. */
export const selectedRows = (
  term: RowTerm<never, unknown>,
  rows: ReadonlyArray<unknown>,
  outer: unknown,
): unknown => {
  const bound = rowBinding(term)
  if (bound === undefined) throw Node.unmadePart('Kept', 'the bound list selection')
  return evaluateWith(bound.implementations)(bound.node, rowEnv(bound, rows, outer), 'term')
}
