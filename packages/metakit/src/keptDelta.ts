/**
 * Keyed collection changes (`RowDelta`) and their laws: applying a batch to a
 * `KeyedTable`, computing the minimal diff between two tables, composing
 * deltas on one key or a batch, and lowering a transition's `ObservedWrite`s
 * to `RowDelta`s without scanning untouched rows.
 */
import { Equal, Match, Option } from 'effect'
import {
  appended,
  entryAt,
  insertedAt,
  KeyedTable,
  ordOf,
  partsOf,
  rankOf,
  removedAt,
  replacedAt,
  rowAt,
} from './keyedTable.js'
import type { ObservedWrite } from './transitionObserveSchema.js'

/** A row entered the collection (optionally at 0-based index `at`; otherwise appended). */
export interface AddedDelta<Row, K = unknown> {
  readonly _tag: 'Added'
  readonly key: K
  readonly row: Row
  readonly at?: number
}

/** A row left the collection (optionally from 0-based index `at`). */
export interface RemovedDelta<Row, K = unknown> {
  readonly _tag: 'Removed'
  readonly key: K
  readonly row: Row
  readonly at?: number
}

/** A row's value changed in place, carrying the row before and after. */
export interface UpdatedDelta<Row, K = unknown> {
  readonly _tag: 'Updated'
  readonly key: K
  readonly before: Row
  readonly after: Row
}

/** A row moved from 0-based index `from` to `to` in an ordered collection. */
export interface MovedDelta<Row, K = unknown> {
  readonly _tag: 'Moved'
  readonly key: K
  readonly from: number
  readonly to: number
  readonly row: Row
}

/** One row-level change to a keyed collection (no signed weights). */
export type RowDelta<Row, K = unknown> =
  | AddedDelta<Row, K>
  | RemovedDelta<Row, K>
  | UpdatedDelta<Row, K>
  | MovedDelta<Row, K>

/** Construct an `Added` delta. */
export const addedDelta = <Row, K = unknown>(key: K, row: Row, at?: number): AddedDelta<Row, K> =>
  at === undefined ? { _tag: 'Added', key, row } : { _tag: 'Added', key, row, at }

/** Construct a `Removed` delta. */
export const removedDelta = <Row, K = unknown>(
  key: K,
  row: Row,
  at?: number,
): RemovedDelta<Row, K> =>
  at === undefined ? { _tag: 'Removed', key, row } : { _tag: 'Removed', key, row, at }

/** Construct an `Updated` delta. */
export const updatedDelta = <Row, K = unknown>(
  key: K,
  before: Row,
  after: Row,
): UpdatedDelta<Row, K> => ({ _tag: 'Updated', key, before, after })

/** Construct a `Moved` delta. */
export const movedDelta = <Row, K = unknown>(
  key: K,
  from: number,
  to: number,
  row: Row,
): MovedDelta<Row, K> => ({ _tag: 'Moved', key, from, to, row })

const normalizeKey = <K>(key: K): K => (Object.is(key, -0) ? (0 as K) : key)

const withParts = <Row, K extends string>(
  table: KeyedTable<Row, K>,
  parts: readonly [import('./keyedTable.js').Index, import('./keyedTable.js').Tree],
): KeyedTable<Row, K> => new KeyedTable(table.keyField, parts[0], parts[1], table.structured)

/** Apply one `RowDelta` to a persistent `KeyedTable`, returning a new `KeyedTable`. */
export const applyDelta = <Row, K extends string>(
  table: KeyedTable<Row, K>,
  delta: RowDelta<Row, unknown>,
): KeyedTable<Row, K> =>
  Match.valueTags(delta, {
    Added: ({ key, row, at }) => {
      const k = normalizeKey(key)
      const existingOrd = ordOf(table, k)
      if (existingOrd !== undefined) {
        return withParts(table, replacedAt(table, existingOrd, k, k, row))
      }
      if (at === undefined || at >= table.size) {
        return withParts(table, appended(table, k, row))
      }
      const clamped = Math.max(0, at)
      return withParts(table, insertedAt(table, clamped, k, row))
    },
    Removed: ({ key }) => {
      const k = normalizeKey(key)
      const existingOrd = ordOf(table, k)
      if (existingOrd === undefined) return table
      return withParts(table, removedAt(table, existingOrd, k))
    },
    Updated: ({ key, after }) => {
      const k = normalizeKey(key)
      const existingOrd = ordOf(table, k)
      if (existingOrd === undefined) return table
      return withParts(table, replacedAt(table, existingOrd, k, k, after))
    },
    Moved: ({ key, to, row }) => {
      const k = normalizeKey(key)
      const existingOrd = ordOf(table, k)
      if (existingOrd === undefined) return table
      const curRank = rankOf(table, existingOrd)
      const clamped = Math.max(0, Math.min(table.size - 1, to))
      if (curRank === clamped) {
        const curRow = rowAt(table, existingOrd)
        return Object.is(curRow, row)
          ? table
          : withParts(table, replacedAt(table, existingOrd, k, k, row))
      }
      const without = withParts(table, removedAt(table, existingOrd, k))
      return withParts(without, insertedAt(without, clamped, k, row))
    },
  })

/** Apply a batch of `RowDelta`s to a persistent `KeyedTable` in order. */
export const applyDeltas = <Row, K extends string>(
  table: KeyedTable<Row, K>,
  deltas: ReadonlyArray<RowDelta<Row, unknown>>,
): KeyedTable<Row, K> => {
  let current = table
  for (const delta of deltas) current = applyDelta(current, delta)
  return current
}

const sameRow = (a: unknown, b: unknown): boolean => Object.is(a, b) || Equal.equals(a, b)

/**
 * Compute a sequence of `RowDelta`s transforming `before` into `after`
 * (preserving both values and exact row order: `applyDeltas(before, diffTables(before, after))`
 * equals `after`).
 */
export const diffTables = <Row, K extends string>(
  before: KeyedTable<Row, K>,
  after: KeyedTable<Row, K>,
): ReadonlyArray<RowDelta<Row, unknown>> => {
  if (before === after) return []
  const deltas: Array<RowDelta<Row, unknown>> = []
  let working: KeyedTable<Row, K> = before

  // 1. Removals: keys in `before` absent from `after`.
  const beforeEntries: Array<readonly [unknown, Row]> = []
  for (let i = 0; i < before.size; i++) {
    const [, k, r] = entryAt(before, i)
    beforeEntries.push([k, r as Row] as const)
  }
  for (const [k, row] of beforeEntries) {
    if (ordOf(after, k) === undefined) {
      const ord = ordOf(working, k)
      if (ord !== undefined) {
        const at = rankOf(working, ord)
        deltas.push(removedDelta(k, row, at))
        working = withParts(working, removedAt(working, ord, k))
      }
    }
  }

  // 2. Updates, additions, and moves in `after`'s order.
  for (let i = 0; i < after.size; i++) {
    const [, k, afterRow] = entryAt(after, i)
    const row = afterRow as Row
    const ord = ordOf(working, k)
    if (ord === undefined) {
      deltas.push(addedDelta(k, row, i))
      working = withParts(working, insertedAt(working, Math.min(i, working.size), k, row))
      continue
    }
    const prevRow = rowAt(working, ord) as Row
    if (!sameRow(prevRow, row)) {
      deltas.push(updatedDelta(k, prevRow, row))
      working = withParts(working, replacedAt(working, ord, k, k, row))
    }
    const curOrd = ordOf(working, k)!
    const curRank = rankOf(working, curOrd)
    if (curRank !== i) {
      deltas.push(movedDelta(k, curRank, i, row))
      const without = withParts(working, removedAt(working, curOrd, k))
      working = withParts(without, insertedAt(without, i, k, row))
    }
  }
  return deltas
}

/**
 * Compose two consecutive deltas targeting the same key into 0, 1, or 2
 * normalized deltas whose effect equals applying `first` then `second`.
 * Throws if the two deltas name different keys.
 */
export const composeKeyDeltas = <Row, K = unknown>(
  first: RowDelta<Row, K>,
  second: RowDelta<Row, K>,
): ReadonlyArray<RowDelta<Row, K>> => {
  const k1 = normalizeKey(first.key)
  const k2 = normalizeKey(second.key)
  if (!Object.is(k1, k2)) {
    throw new Error('[metakit] composeKeyDeltas: both deltas must target the same key')
  }
  return Match.valueTags(first, {
    Added: a =>
      Match.valueTags(second, {
        Added: b => [b],
        Removed: () => [],
        Updated: u => [addedDelta(a.key, u.after, a.at)],
        Moved: m => [addedDelta(a.key, m.row, m.to)],
      }),
    Removed: r =>
      Match.valueTags(second, {
        Added: a => {
          if (r.at === undefined || a.at === undefined) return [r, a]
          const contentChanged = !sameRow(r.row, a.row)
          if (r.at === a.at) return contentChanged ? [updatedDelta(r.key, r.row, a.row)] : []
          const out: Array<RowDelta<Row, K>> = []
          if (contentChanged) out.push(updatedDelta(r.key, r.row, a.row))
          out.push(movedDelta(r.key, r.at, a.at, a.row))
          return out
        },
        Removed: () => [r],
        Updated: () => [r],
        Moved: () => [r],
      }),
    Updated: u =>
      Match.valueTags(second, {
        Added: a => [updatedDelta(u.key, u.before, a.row)],
        Removed: r => [removedDelta(u.key, u.before, r.at)],
        Updated: u2 =>
          sameRow(u.before, u2.after) ? [] : [updatedDelta(u.key, u.before, u2.after)],
        Moved: m => (sameRow(u.before, m.row) ? [m] : [updatedDelta(u.key, u.before, m.row), m]),
      }),
    Moved: m =>
      Match.valueTags(second, {
        Added: a => [updatedDelta(m.key, m.row, a.row)],
        Removed: () => [removedDelta(m.key, m.row, m.from)],
        Updated: u =>
          sameRow(u.before, u.after)
            ? [m]
            : [updatedDelta(m.key, u.before, u.after), movedDelta(m.key, m.from, m.to, u.after)],
        Moved: m2 =>
          m.from === m2.to
            ? sameRow(m.row, m2.row)
              ? []
              : [updatedDelta(m.key, m.row, m2.row)]
            : [movedDelta(m.key, m.from, m2.to, m2.row)],
      }),
  })
}

const isPositionAffecting = <Row, K>(delta: RowDelta<Row, K>): boolean =>
  Match.valueTags(delta, {
    Added: () => true,
    Removed: () => true,
    Updated: () => false,
    Moved: () => true,
  })

const pushComposed = <Row, K>(out: Array<RowDelta<Row, K>>, next: RowDelta<Row, K>): void => {
  const key = normalizeKey(next.key)
  let matchAt = -1
  for (let i = out.length - 1; i >= 0; i--) {
    const prev = out[i]!
    if (Object.is(normalizeKey(prev.key), key)) {
      matchAt = i
      break
    }
    if (isPositionAffecting(prev)) break
  }
  if (matchAt === -1) {
    out.push(next)
    return
  }
  const prev = out[matchAt]!
  const merged = composeKeyDeltas(prev, next)
  const tail = out.slice(matchAt + 1)
  out.length = matchAt
  if (merged.length === 2) {
    // `merged[0]` merges only into the strictly shorter prefix `out[0..matchAt-1]`,
    // and `merged[1]` is appended directly so `[Updated, Moved]` / `[Removed, Added]` never loops.
    pushComposed(out, merged[0]!)
    out.push(merged[1]!)
  } else {
    for (const item of merged) pushComposed(out, item)
  }
  for (const item of tail) out.push(item)
}

/**
 * Compose two batches of `RowDelta`s so applying the composed batch equals
 * applying `first` then `second`. Consecutive or non-index-shifting changes to
 * the same key collapse via `composeKeyDeltas`; index-shifting changes keep
 * exact ordering so ordered collections never drift.
 */
export const composeDeltas = <Row, K = unknown>(
  first: ReadonlyArray<RowDelta<Row, K>>,
  second: ReadonlyArray<RowDelta<Row, K>>,
): ReadonlyArray<RowDelta<Row, K>> => {
  if (first.length === 0) return second
  if (second.length === 0) return first
  const out: Array<RowDelta<Row, K>> = [...first]
  for (const next of second) pushComposed(out, next)
  return out
}

const pathEquals = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((seg, i) => seg === b[i])

const pathIsPrefix = (prefix: ReadonlyArray<string>, full: ReadonlyArray<string>): boolean =>
  prefix.length <= full.length && prefix.every((seg, i) => seg === full[i])

/**
 * Lower a step's `ObservedWrite`s targeting a keyed list at `path` into
 * `RowDelta`s. Keyed writes (`keyed-field`, `keyed-field-delete`,
 * `keyed-insert`, `keyed-remove`) read only the affected key(s) in `before`
 * and `after` (O(log n)); whole-list writes (`path`, `membership`, `delete`)
 * fall back to `diffTables(before, after)`. Disjoint writes return `[]` in O(1).
 */
export const deltasFromObserved = <Row, K extends string>(
  path: ReadonlyArray<string>,
  before: KeyedTable<Row, K>,
  after: KeyedTable<Row, K>,
  writes: ReadonlyArray<ObservedWrite>,
): ReadonlyArray<RowDelta<Row, unknown>> => {
  if (writes.length === 0) return []
  let relevant = false
  let needsFullDiff = false
  const touchedKeys = new Set<unknown>()

  for (const write of writes) {
    if (!pathIsPrefix(write.path, path) && !pathIsPrefix(path, write.path)) continue
    relevant = true
    if (!pathEquals(write.path, path)) {
      needsFullDiff = true
      break
    }
    switch (write.kind) {
      case 'keyed-field':
      case 'keyed-field-delete': {
        const key = normalizeKey(write.key.value)
        touchedKeys.add(key)
        // If the key field itself was written, the row may sit under a new key in `after`.
        if (write.field === before.keyField) {
          needsFullDiff = true
        }
        break
      }
      case 'keyed-remove':
      case 'keyed-insert': {
        touchedKeys.add(normalizeKey(write.key.value))
        break
      }
      case 'path':
      case 'membership':
      case 'delete':
        needsFullDiff = true
        break
    }
    if (needsFullDiff) break
  }

  if (!relevant) return []
  if (needsFullDiff) return diffTables(before, after)

  const deltas: Array<RowDelta<Row, unknown>> = []
  for (const key of touchedKeys) {
    const beforeOrd = ordOf(before, key)
    const afterOrd = ordOf(after, key)
    if (beforeOrd === undefined && afterOrd !== undefined) {
      const row = rowAt(after, afterOrd) as Row
      deltas.push(addedDelta(key, row, rankOf(after, afterOrd)))
    } else if (beforeOrd !== undefined && afterOrd === undefined) {
      const row = rowAt(before, beforeOrd) as Row
      deltas.push(removedDelta(key, row, rankOf(before, beforeOrd)))
    } else if (beforeOrd !== undefined && afterOrd !== undefined) {
      const beforeRow = rowAt(before, beforeOrd) as Row
      const afterRow = rowAt(after, afterOrd) as Row
      if (!sameRow(beforeRow, afterRow)) {
        deltas.push(updatedDelta(key, beforeRow, afterRow))
      }
      const fromRank = rankOf(before, beforeOrd)
      const toRank = rankOf(after, afterOrd)
      if (fromRank !== toRank) {
        deltas.push(movedDelta(key, fromRank, toRank, afterRow))
      }
    }
  }
  return deltas
}

/** Build a `KeyedTable` from a key field and an array of `[key, row]` pairs. */
export const tableFromEntries = <Row, K extends string>(
  keyField: K,
  entries: ReadonlyArray<readonly [unknown, Row]>,
): KeyedTable<Row, K> => {
  const keys = entries.map(([k]) => normalizeKey(k))
  const rows = entries.map(([, r]) => r)
  return new KeyedTable(keyField, ...partsOf(keys, rows))
}

/** Look up a row by key in a `KeyedTable`, returning `Option`. */
export const tableGet = <Row, K extends string>(
  table: KeyedTable<Row, K>,
  key: unknown,
): Option.Option<Row> => {
  const ord = ordOf(table, normalizeKey(key))
  return ord === undefined ? Option.none() : Option.some(rowAt(table, ord) as Row)
}
