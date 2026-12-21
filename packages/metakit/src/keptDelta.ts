/**
 * Keyed collection changes (`RowDelta`) and their laws: applying a batch to a
 * `KeyedTable`, computing the minimal diff between two tables, composing
 * deltas on one key or a batch, and lowering a transition's `ObservedWrite`s
 * to `RowDelta`s without scanning untouched rows.
 */
import { Match, Option } from 'effect'
import { sameStored } from './storedSame.js'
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
import type { StructuredKey } from './keySelection.js'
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
        throw new Error(`[metakit] applyDelta: Added requires key ${String(k)} to be absent`)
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
      if (existingOrd === undefined) {
        throw new Error(`[metakit] applyDelta: Removed requires key ${String(k)} to be present`)
      }
      return withParts(table, removedAt(table, existingOrd, k))
    },
    Updated: ({ key, after }) => {
      const k = normalizeKey(key)
      const existingOrd = ordOf(table, k)
      if (existingOrd === undefined) {
        throw new Error(`[metakit] applyDelta: Updated requires key ${String(k)} to be present`)
      }
      return withParts(table, replacedAt(table, existingOrd, k, k, after))
    },
    Moved: ({ key, to, row }) => {
      const k = normalizeKey(key)
      const existingOrd = ordOf(table, k)
      if (existingOrd === undefined) {
        throw new Error(`[metakit] applyDelta: Moved requires key ${String(k)} to be present`)
      }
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
  const beforeKeys: Array<unknown> = []
  for (let i = 0; i < before.size; i++) beforeKeys.push(entryAt(before, i)[1])
  for (const k of beforeKeys) {
    if (ordOf(after, k) === undefined) working = removeGiving(working, k, deltas)
  }

  // 2. Updates, additions, and moves in `after`'s order.
  placeGiving(working, after, 0, after.size - 1, deltas)
  return deltas
}

/**
 * `working` without `key`, giving its `Removed` delta at the rank it holds
 * there; `working` itself where it lacks `key`.
 */
export const removeGiving = <Row, K extends string>(
  working: KeyedTable<Row, K>,
  key: unknown,
  deltas: Array<RowDelta<Row, unknown>>,
): KeyedTable<Row, K> => {
  const ord = ordOf(working, key)
  if (ord === undefined) return working
  deltas.push(removedDelta(key, rowAt(working, ord) as Row, rankOf(working, ord)))
  return withParts(working, removedAt(working, ord, key))
}

/**
 * Give the adds, updates and moves that make `working` agree with `after` at
 * every rank from `from` to `to`, in rank order, so each delta's place is read
 * from the table the deltas before it made. `working` must hold no key `after`
 * lacks, and the two must already agree below `from`. `diffTables` and
 * `stepJoin` both give their order here, so the two cannot drift apart.
 */
export const placeGiving = <Row, K extends string>(
  working: KeyedTable<Row, K>,
  after: KeyedTable<Row, K>,
  from: number,
  to: number,
  deltas: Array<RowDelta<Row, unknown>>,
): void => {
  let current = working
  for (let i = from; i <= to; i++) {
    const [, k, afterRow] = entryAt(after, i)
    const row = afterRow as Row
    const ord = ordOf(current, k)
    if (ord === undefined) {
      deltas.push(addedDelta(k, row, i))
      current = withParts(current, insertedAt(current, Math.min(i, current.size), k, row))
      continue
    }
    const prevRow = rowAt(current, ord) as Row
    if (!sameStored(prevRow, row)) {
      deltas.push(updatedDelta(k, prevRow, row))
      current = withParts(current, replacedAt(current, ord, k, k, row))
    }
    const curOrd = ordOf(current, k)!
    const curRank = rankOf(current, curOrd)
    if (curRank !== i) {
      deltas.push(movedDelta(k, curRank, i, row))
      const without = withParts(current, removedAt(current, curOrd, k))
      current = withParts(without, insertedAt(without, i, k, row))
    }
  }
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
        Added: () => {
          throw new Error(
            `[metakit] composeKeyDeltas: cannot compose Added after Added for key ${String(k1)}`,
          )
        },
        Removed: () => [],
        Updated: u => [addedDelta(a.key, u.after, a.at)],
        Moved: m => [addedDelta(a.key, m.row, m.to)],
      }),
    Removed: r =>
      Match.valueTags(second, {
        Added: a => {
          if (r.at === undefined || a.at === undefined) return [r, a]
          const contentChanged = !sameStored(r.row, a.row)
          if (r.at === a.at) return contentChanged ? [updatedDelta(r.key, r.row, a.row)] : []
          const out: Array<RowDelta<Row, K>> = []
          if (contentChanged) out.push(updatedDelta(r.key, r.row, a.row))
          out.push(movedDelta(r.key, r.at, a.at, a.row))
          return out
        },
        Removed: () => {
          throw new Error(
            `[metakit] composeKeyDeltas: cannot compose Removed after Removed for key ${String(k1)}`,
          )
        },
        Updated: () => {
          throw new Error(
            `[metakit] composeKeyDeltas: cannot compose Updated after Removed for key ${String(k1)}`,
          )
        },
        Moved: () => {
          throw new Error(
            `[metakit] composeKeyDeltas: cannot compose Moved after Removed for key ${String(k1)}`,
          )
        },
      }),
    Updated: u =>
      Match.valueTags(second, {
        Added: () => {
          throw new Error(
            `[metakit] composeKeyDeltas: cannot compose Added after Updated for key ${String(k1)}`,
          )
        },
        Removed: r => [removedDelta(u.key, u.before, r.at)],
        Updated: u2 =>
          sameStored(u.before, u2.after) ? [] : [updatedDelta(u.key, u.before, u2.after)],
        Moved: m => (sameStored(u.before, m.row) ? [m] : [updatedDelta(u.key, u.before, m.row), m]),
      }),
    Moved: m =>
      Match.valueTags(second, {
        Added: () => {
          throw new Error(
            `[metakit] composeKeyDeltas: cannot compose Added after Moved for key ${String(k1)}`,
          )
        },
        Removed: () => [removedDelta(m.key, m.row, m.from)],
        Updated: u =>
          sameStored(u.before, u.after)
            ? [m]
            : [updatedDelta(m.key, u.before, u.after), movedDelta(m.key, m.from, m.to, u.after)],
        Moved: m2 =>
          m.from === m2.to
            ? sameStored(m.row, m2.row)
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

const resolveObservedKey = (raw: unknown, structured: StructuredKey | undefined): unknown => {
  if (structured === undefined) return normalizeKey(raw)
  const encoded = structured.encode(raw)
  return encoded === undefined ? normalizeKey(raw) : encoded
}

const isKeyField = (
  field: string,
  keyField: string,
  structured: StructuredKey | undefined,
): boolean => (structured === undefined ? field === keyField : structured.fields.includes(field))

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
  let hasMembershipWrite = false
  const touchedKeys = new Set<unknown>()
  const structured = before.structured ?? after.structured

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
        const key = resolveObservedKey(write.key.value, structured)
        touchedKeys.add(key)
        // If a key field itself was written, the row may sit under a new key in `after`.
        if (isKeyField(write.field, before.keyField, structured)) {
          needsFullDiff = true
        }
        break
      }
      case 'keyed-remove':
      case 'keyed-insert': {
        hasMembershipWrite = true
        touchedKeys.add(resolveObservedKey(write.key.value, structured))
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
  if (needsFullDiff || touchedKeys.size > 64) return diffTables(before, after)

  if (!hasMembershipWrite && before.size === after.size) {
    const updates: Array<RowDelta<Row, unknown>> = []
    let fieldOnly = true
    for (const key of touchedKeys) {
      const beforeOrd = ordOf(before, key)
      const afterOrd = ordOf(after, key)
      if (
        beforeOrd === undefined ||
        afterOrd === undefined ||
        rankOf(before, beforeOrd) !== rankOf(after, afterOrd)
      ) {
        fieldOnly = false
        break
      }
      const beforeRow = rowAt(before, beforeOrd) as Row
      const afterRow = rowAt(after, afterOrd) as Row
      if (!sameStored(beforeRow, afterRow)) updates.push(updatedDelta(key, beforeRow, afterRow))
    }
    if (fieldOnly) return updates
  }

  // Track evolving ranks against `working` so consecutive removals, insertions,
  // and permutations (including structured-key rewrites) replay cleanly to `after`.
  const deltas: Array<RowDelta<Row, unknown>> = []
  let working: KeyedTable<Row, K> = before
  const remaining: Array<{
    readonly key: unknown
    readonly afterOrd: number
    readonly afterRank: number
  }> = []

  for (const key of touchedKeys) {
    const afterOrd = ordOf(after, key)
    if (afterOrd === undefined) {
      working = removeGiving(working, key, deltas)
    } else {
      remaining.push({ key, afterOrd, afterRank: rankOf(after, afterOrd) })
    }
  }
  remaining.sort((a, b) => a.afterRank - b.afterRank)

  const unplaced = new Set<unknown>()
  let additions = 0
  for (const { key } of remaining) {
    if (ordOf(working, key) !== undefined) unplaced.add(key)
    else additions++
  }
  if (working.size + additions !== after.size) return diffTables(before, after)

  const targetRank = (desired: number, uRanks: ReadonlyArray<number>): number => {
    let pos = desired
    for (const u of uRanks) {
      if (u < pos) pos++
      else break
    }
    return pos
  }

  for (const { key, afterOrd, afterRank } of remaining) {
    const afterRow = rowAt(after, afterOrd) as Row
    const curOrd = ordOf(working, key)
    if (curOrd === undefined) {
      const uRanks = Array.from(unplaced, u => rankOf(working, ordOf(working, u)!)).sort(
        (a, b) => a - b,
      )
      const pos = targetRank(afterRank, uRanks)
      deltas.push(addedDelta(key, afterRow, pos))
      working = withParts(working, insertedAt(working, pos, key, afterRow))
      continue
    }
    const beforeRow = rowAt(working, curOrd) as Row
    if (!sameStored(beforeRow, afterRow)) {
      deltas.push(updatedDelta(key, beforeRow, afterRow))
      working = withParts(working, replacedAt(working, curOrd, key, key, afterRow))
    }
    unplaced.delete(key)
    const nowOrd = ordOf(working, key)!
    const curRank = rankOf(working, nowOrd)
    const uRanks = Array.from(unplaced, u => rankOf(working, ordOf(working, u)!))
    let beforeCur = 0
    for (const u of uRanks) if (u < curRank) beforeCur++
    if (curRank - beforeCur !== afterRank) {
      const withoutRanks = uRanks.map(u => (u < curRank ? u : u - 1)).sort((a, b) => a - b)
      const pos = targetRank(afterRank, withoutRanks)
      deltas.push(movedDelta(key, curRank, pos, afterRow))
      const without = withParts(working, removedAt(working, nowOrd, key))
      working = withParts(without, insertedAt(without, pos, key, afterRow))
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
