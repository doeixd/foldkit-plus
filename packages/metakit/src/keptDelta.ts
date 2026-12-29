/** Apply, compare and compose changes to ordered keyed collections. */
import { Match } from 'effect'
import { filled } from './platform.js'
import { normalizeMapKey as normalizeKey } from './keptMap.js'
import { requireWhole, checkRowKey } from './keptTable.js'
import { isLiteralPrefix as pathIsPrefix } from './pathSegments.js'
import { sameStored } from './storedSame.js'
import {
  appended,
  entryAt,
  insertedAt,
  type KeyedTable,
  movedParts,
  tableOf,
  ordOf,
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

/** Remove the row held for this key. */
export interface RemovedChange<K = unknown> {
  readonly _tag: 'Removed'
  readonly key: K
  readonly at?: number
}

/** Replace the value held for this key in place. */
export interface UpdatedChange<Row, K = unknown> {
  readonly _tag: 'Updated'
  readonly key: K
  readonly after: Row
}

/** The row that left the collection. */
export interface RemovedDelta<Row, K = unknown> extends RemovedChange<K> {
  readonly row: Row
}

/** Both values of the changed row. */
export interface UpdatedDelta<Row, K = unknown> extends UpdatedChange<Row, K> {
  readonly before: Row
}

/** Move a key from 0-based index `from` to `to`. A value change needs a separate update. */
export interface MovedDelta<K = unknown> {
  readonly _tag: 'Moved'
  readonly key: K
  readonly from: number
  readonly to: number
  // Reject old moves even when an intermediate variable hides excess properties.
  readonly row?: never
}

/** Input to a view. The view already holds what each key contributed. */
export type RowChange<Row, K = unknown> =
  | AddedDelta<Row, K>
  | RemovedChange<K>
  | UpdatedChange<Row, K>
  | MovedDelta<K>

/** Output of a view, including the previous value wherever one was retracted. */
export type RowDelta<Row, K = unknown> =
  | AddedDelta<Row, K>
  | RemovedDelta<Row, K>
  | UpdatedDelta<Row, K>
  | MovedDelta<K>

/** Construct an `Added` delta. */
export const addedDelta = <Row, K = unknown>(key: K, row: Row, at?: number): AddedDelta<Row, K> =>
  at === undefined ? { _tag: 'Added', key, row } : { _tag: 'Added', key, row, at }

/** Remove a key without supplying its previous row. */
export const removedChange = <K>(key: K, at?: number): RemovedChange<K> =>
  at === undefined ? { _tag: 'Removed', key } : { _tag: 'Removed', key, at }

/** Replace a key's row without supplying its previous value. */
export const updatedChange = <Row, K = unknown>(key: K, after: Row): UpdatedChange<Row, K> => ({
  _tag: 'Updated',
  key,
  after,
})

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

const moveError = '[metakit] Moved cannot carry a row. Use Updated to change its value.'

/** Construct a position-only move. */
export function movedDelta<K>(key: K, from: number, to: number): MovedDelta<K> {
  if (arguments.length > 3) throw new TypeError(moveError)
  return { _tag: 'Moved', key, from, to }
}

/** Old JavaScript callers may still supply moves that would silently lose an update. */
export const readMove = <K>(move: MovedDelta<K>): MovedDelta<K> => {
  if ('row' in move) throw new TypeError(moveError)
  return movedDelta(move.key, move.from, move.to)
}

/** Apply one change to a persistent `KeyedTable`, returning a new `KeyedTable`. */
export const applyDelta = <Row, K extends string>(
  table: KeyedTable<Row, K>,
  delta: RowChange<NoInfer<Row>, unknown>,
): KeyedTable<Row, K> => {
  requireWhole(table)
  return applyOne(table, delta)
}

const applyOne = <Row, K extends string>(
  table: KeyedTable<Row, K>,
  delta: RowChange<NoInfer<Row>, unknown>,
): KeyedTable<Row, K> =>
  Match.valueTags(delta, {
    Added: ({ key, row, at }) => {
      const k = normalizeKey(key)
      const existingOrd = ordOf(table, k)
      if (existingOrd !== undefined) {
        throw new Error(`[metakit] applyDelta: Added requires key ${String(k)} to be absent`)
      }
      checkRowKey(table, k, row)
      if (at === undefined || at >= table.size) {
        return tableOf(table, appended(table, k, row))
      }
      const clamped = Math.max(0, at)
      return tableOf(table, insertedAt(table, clamped, k, row))
    },
    Removed: ({ key }) => {
      const k = normalizeKey(key)
      const existingOrd = ordOf(table, k)
      if (existingOrd === undefined) {
        throw new Error(`[metakit] applyDelta: Removed requires key ${String(k)} to be present`)
      }
      return tableOf(table, removedAt(table, existingOrd, k))
    },
    Updated: ({ key, after }) => {
      const k = normalizeKey(key)
      const existingOrd = ordOf(table, k)
      if (existingOrd === undefined) {
        throw new Error(`[metakit] applyDelta: Updated requires key ${String(k)} to be present`)
      }
      checkRowKey(table, k, after)
      return tableOf(table, replacedAt(table, existingOrd, k, k, after))
    },
    Moved: move => {
      const { key, to } = readMove(move)
      const k = normalizeKey(key)
      const parts = movedParts(table, k, to)
      if (parts !== undefined) return tableOf(table, parts)
      if (ordOf(table, k) === undefined) {
        throw new Error(`[metakit] applyDelta: Moved requires key ${String(k)} to be present`)
      }
      return table
    },
  })

/** Apply a batch of changes to a persistent `KeyedTable` in order. */
export const applyDeltas = <Row, K extends string>(
  table: KeyedTable<Row, K>,
  deltas: ReadonlyArray<RowChange<NoInfer<Row>, unknown>>,
): KeyedTable<Row, K> => {
  requireWhole(table)
  let current = table
  const count = deltas.length
  for (let i = 0; i < count; i++) current = applyOne(current, deltas[i]!)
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
  requireWhole(before)
  requireWhole(after)
  if (before === after) return []
  const deltas: Array<RowDelta<Row, unknown>> = []
  let working: KeyedTable<Row, K> = before

  const beforeKeys: Array<unknown> = []
  for (let i = 0; i < before.size; i++) beforeKeys.push(entryAt(before, i)[1])
  for (const k of beforeKeys) {
    if (ordOf(after, k) === undefined) working = removeGiving(working, k, deltas)
  }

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
  return tableOf(working, removedAt(working, ord, key))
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
      current = tableOf(current, insertedAt(current, Math.min(i, current.size), k, row))
      continue
    }
    const prevRow = rowAt(current, ord) as Row
    if (!sameStored(prevRow, row)) {
      deltas.push(updatedDelta(k, prevRow, row))
      current = tableOf(current, replacedAt(current, ord, k, k, row))
    }
    const curRank = rankOf(current, ord)
    if (curRank !== i) {
      deltas.push(movedDelta(k, curRank, i))
      current = tableOf(current, movedParts(current, k, i)!)
    }
  }
}

// Composition revisits earlier deltas. Take their fields once before looking for matching keys.
const takeDelta = <Row, K>(delta: RowDelta<Row, K>): RowDelta<Row, K> =>
  Match.valueTags(delta, {
    Added: ({ key, row, at }) => addedDelta(key, row, at),
    Removed: ({ key, row, at }) => removedDelta(key, row, at),
    Updated: ({ key, before, after }) => updatedDelta(key, before, after),
    Moved: move => readMove(move),
  })

const withMove = <Row, K>(
  update: UpdatedDelta<Row, K>,
  move: MovedDelta<K>,
): ReadonlyArray<RowDelta<Row, K>> =>
  sameStored(update.before, update.after) ? [move] : [update, move]

/**
 * Compose two consecutive deltas targeting the same key into 0, 1, or 2
 * normalized deltas whose effect equals applying `first` then `second`.
 * Throws if the two deltas name different keys.
 */
export const composeKeyDeltas = <Row, K = unknown>(
  first: RowDelta<Row, K>,
  second: RowDelta<Row, K>,
): ReadonlyArray<RowDelta<Row, K>> => {
  return composeTaken(takeDelta(first), takeDelta(second))
}

const composeTaken = <Row, K>(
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
        Moved: m => [addedDelta(a.key, a.row, m.to)],
      }),
    Removed: r =>
      Match.valueTags(second, {
        Added: a => {
          if (r.at === undefined || a.at === undefined) return [r, a]
          const contentChanged = !sameStored(r.row, a.row)
          if (r.at === a.at) return contentChanged ? [updatedDelta(r.key, r.row, a.row)] : []
          const out: Array<RowDelta<Row, K>> = []
          if (contentChanged) out.push(updatedDelta(r.key, r.row, a.row))
          out.push(movedDelta(r.key, r.at, a.at))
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
        Moved: m => withMove(u, m),
      }),
    Moved: m =>
      Match.valueTags(second, {
        Added: () => {
          throw new Error(
            `[metakit] composeKeyDeltas: cannot compose Added after Moved for key ${String(k1)}`,
          )
        },
        Removed: r => [removedDelta(m.key, r.row, m.from)],
        Updated: u => withMove(u, m),
        Moved: m2 => (m.from === m2.to ? [] : [movedDelta(m.key, m.from, m2.to)]),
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
  const merged = composeTaken(prev, next)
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

/** Collapse changes to the same key only where their order relative to moves is preserved. */
export const composeDeltas = <Row, K = unknown>(
  first: ReadonlyArray<RowDelta<Row, K>>,
  second: ReadonlyArray<RowDelta<Row, K>>,
): ReadonlyArray<RowDelta<Row, K>> => {
  const out = filled(first.length, i => takeDelta(first[i]!))
  const count = second.length
  if (out.length === 0) return filled(count, i => takeDelta(second[i]!))
  for (let i = 0; i < count; i++) pushComposed(out, takeDelta(second[i]!))
  return out
}

const pathEquals = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((seg, i) => seg === b[i])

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

/** Diff the keys touched at `path` in O(log n) per key. Whole-list writes require a full diff. */
export const deltasFromObserved = <Row, K extends string>(
  path: ReadonlyArray<string>,
  before: KeyedTable<Row, K>,
  after: KeyedTable<Row, K>,
  writes: ReadonlyArray<ObservedWrite>,
): ReadonlyArray<RowDelta<Row, unknown>> => {
  requireWhole(before)
  requireWhole(after)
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
      working = tableOf(working, insertedAt(working, pos, key, afterRow))
      continue
    }
    const beforeRow = rowAt(working, curOrd) as Row
    if (!sameStored(beforeRow, afterRow)) {
      deltas.push(updatedDelta(key, beforeRow, afterRow))
      working = tableOf(working, replacedAt(working, curOrd, key, key, afterRow))
    }
    unplaced.delete(key)
    const curRank = rankOf(working, curOrd)
    const uRanks = Array.from(unplaced, u => rankOf(working, ordOf(working, u)!))
    let beforeCur = 0
    for (const u of uRanks) if (u < curRank) beforeCur++
    if (curRank - beforeCur !== afterRank) {
      const withoutRanks = uRanks.map(u => (u < curRank ? u : u - 1)).sort((a, b) => a - b)
      const pos = targetRank(afterRank, withoutRanks)
      deltas.push(movedDelta(key, curRank, pos))
      working = tableOf(working, movedParts(working, key, pos)!)
    }
  }
  return deltas
}
