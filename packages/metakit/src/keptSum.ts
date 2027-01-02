/**
 * Persistent incremental `sum` fold keeper using exact `BigInt` arithmetic
 * (avoiding intermediate safe-integer overflow drift), source-ordered refusal
 * tracking, and exact source-order double summation when floats are present.
 */
import { Match, Option } from 'effect'
import { entryAt, partsOf, type KeyedTable } from './keyedTable.js'
import type { RowChange } from './keptDelta.js'
import { keptRefused, keptValue, type KeptOutcome, type KeptSumSpec } from './keptMakeFolds.js'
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
import { entryTable, tableGet } from './keptTable.js'

const SAFE_MAX = BigInt(Number.MAX_SAFE_INTEGER)

/** Persistent state of a kept `sum` fold. */
export interface SumState<Row> {
  readonly _tag: 'Sum'
  readonly spec: KeptSumSpec<Row>
  readonly positions: KeyedTable<undefined, string>
  readonly exactSum: bigint
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly unsafeRows: KeyedTable<Node.Refusal, string>
  /** A contribution per key in source order. Skips and refusals contribute zero. */
  readonly numbers: KeyedTable<number, string>
  readonly floatCount: number
  readonly floatMixed: boolean
  readonly outerEnv?: unknown
}

/** The numeric contribution of one row to a sum or an extremum, before sum's range check. */
export const rowNumber = <Row>(
  at: string,
  spec: Pick<KeptSumSpec<Row>, 'where' | 'value'>,
  row: Row,
  outerEnv: unknown,
): number | null | Node.Refusal => {
  const { where } = spec
  if (where !== undefined) {
    const w = evalRowTerm(where, row, outerEnv)
    if (Node.isRefusal(w)) return w
    if (w !== true) return null
  }
  const v = evalRowTerm(spec.value, row, outerEnv)
  if (Node.isRefusal(v)) return v
  if (v === null || v === undefined) return null
  if (typeof v !== 'number') return Node.illTyped(at, 'a number', v)
  if (!Number.isFinite(v)) {
    return new Node.Refusal({ reason: 'non-finite', at, detail: `a value is ${v}` })
  }
  return v === 0 ? 0 : v
}

const emptyTotals = () => ({
  exactSum: 0n,
  floatCount: 0,
  refusals: emptyAuxTable<Node.Refusal>(),
  unsafeRows: emptyAuxTable<Node.Refusal>(),
})

/** Record one answer in the new totals, returning what this key can later retract. */
const contribute = (
  totals: ReturnType<typeof emptyTotals>,
  key: unknown,
  ord: number,
  v: number | null | Node.Refusal,
): number => {
  if (v === null) return 0
  if (Node.isRefusal(v)) {
    totals.refusals = setAuxAt(totals.refusals, key, ord, v)
    return 0
  }
  if (Math.abs(v) > Number.MAX_SAFE_INTEGER) {
    const refusal = new Node.Refusal({
      reason: 'unsafe-integer',
      at: 'rows.sum',
      detail: `the value ${v} is past ±(2^53−1)`,
    })
    totals.unsafeRows = setAuxAt(totals.unsafeRows, key, ord, refusal)
    return 0
  }
  if (Number.isSafeInteger(v)) totals.exactSum += BigInt(v)
  else totals.floatCount++
  return v
}

/** Read the current `KeptOutcome<number>` of a persistent `SumState`. */
export const sumOutcome = <Row>(state: SumState<Row>): KeptOutcome<number> => {
  if (state.refusals.size > 0) return keptRefused(entryAt(state.refusals, 0)[2] as Node.Refusal)
  if (state.unsafeRows.size > 0) return keptRefused(entryAt(state.unsafeRows, 0)[2] as Node.Refusal)
  if (state.floatCount > 0) {
    if (state.floatMixed) {
      return keptRefused(
        new Node.Refusal({
          reason: 'ill-typed',
          at: 'rows.sum',
          detail: 'non-integer value arrived in an integer-domain kept sum',
        }),
      )
    }
    let total = 0
    for (const v of state.numbers.toArray()) {
      total += v
      if (!Number.isFinite(total)) {
        return keptRefused(
          new Node.Refusal({
            reason: 'non-finite',
            at: 'rows.sum',
            detail: 'the total is not finite',
          }),
        )
      }
      if (Number.isInteger(total) && !Number.isSafeInteger(total)) {
        return keptRefused(
          new Node.Refusal({
            reason: 'unsafe-integer',
            at: 'rows.sum',
            detail: 'the total is past ±(2^53−1)',
          }),
        )
      }
    }
    return keptValue(total === 0 ? 0 : total)
  }
  if (state.exactSum > SAFE_MAX || state.exactSum < -SAFE_MAX) {
    return keptRefused(
      new Node.Refusal({
        reason: 'unsafe-integer',
        at: 'rows.sum',
        detail: 'the total is past ±(2^53−1)',
      }),
    )
  }
  return keptValue(Number(state.exactSum))
}

/** Initialize a persistent `SumState`. */
export const initSum = <Row>(
  spec: KeptSumSpec<Row>,
  keys: ReadonlyArray<unknown>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  positions: KeyedTable<undefined, string>,
  outerEnv: unknown,
): SumState<Row> => {
  const totals = emptyTotals()
  const numbers = entries.map(([, row], i) =>
    contribute(totals, keys[i], i, rowNumber('rows.sum', spec, row, outerEnv)),
  )
  return {
    _tag: 'Sum',
    spec,
    positions,
    ...totals,
    numbers: entryTable<number, string>('', ...partsOf(keys, numbers)),
    floatMixed: false,
    outerEnv,
  }
}

/** Step a persistent `SumState` by one `RowChange`. */
export const stepSumOne = <Row>(
  state: SumState<Row>,
  delta: RowChange<Row, unknown>,
): SumState<Row> => {
  const { spec, outerEnv } = state
  const sync = syncPositions(state.positions, delta)
  const next = {
    ...state,
    positions: sync.positions,
    refusals: relabelAuxTable(state.refusals, sync.relabelled),
    unsafeRows: relabelAuxTable(state.unsafeRows, sync.relabelled),
    numbers: relabelAuxTable(state.numbers, sync.relabelled),
  }

  const retract = (key: unknown): void => {
    const value = Option.getOrThrow(tableGet(state.numbers, key))
    next.refusals = removeAuxKey(next.refusals, key)
    next.unsafeRows = removeAuxKey(next.unsafeRows, key)
    if (Number.isSafeInteger(value)) next.exactSum -= BigInt(value)
    else if (--next.floatCount === 0) next.floatMixed = false
  }

  const addNew = (key: unknown, ord: number, row: Row): void => {
    const value = contribute(next, key, ord, rowNumber('rows.sum', spec, row, outerEnv))
    if (
      spec.integerOnly &&
      (state.floatCount === 0 || state.floatMixed) &&
      next.exactSum !== 0n &&
      !Number.isSafeInteger(value)
    )
      next.floatMixed = true
    next.numbers = setAuxAt(next.numbers, key, ord, value)
  }

  Match.valueTags(delta, {
    Added: ({ key, row }) => {
      if (sync.oldOrd === undefined && sync.newOrd !== undefined) addNew(key, sync.newOrd, row)
    },
    Removed: ({ key }) => {
      retract(key)
      next.numbers = removeAuxKey(next.numbers, key)
    },
    Updated: ({ key, after }) => {
      if (sync.oldOrd !== undefined && sync.newOrd !== undefined) {
        retract(key)
        addNew(key, sync.newOrd, after)
      }
    },
    Moved: ({ key }) => {
      if (sync.newOrd === undefined) return
      next.refusals = moveAuxKey(next.refusals, key, sync.newOrd)
      next.unsafeRows = moveAuxKey(next.unsafeRows, key, sync.newOrd)
      next.numbers = moveAuxKey(next.numbers, key, sync.newOrd)
    },
  })

  return next
}
