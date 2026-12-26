/**
 * Persistent incremental `sum` fold keeper using exact `BigInt` arithmetic
 * (avoiding intermediate safe-integer overflow drift), source-ordered refusal
 * tracking, and exact source-order double summation when floats are present.
 */
import { Match } from 'effect'
import { entryAt, type KeyedTable } from './keyedTable.js'
import type { RowDelta } from './keptDelta.js'
import {
  keptRefused,
  keptValue,
  type KeptOutcome,
  type KeptSumSpec,
  type RowTerm,
} from './keptMakeFolds.js'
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

const SAFE_MAX = BigInt(Number.MAX_SAFE_INTEGER)

/** Persistent state of a kept `sum` fold. */
export interface SumState<Row> {
  readonly _tag: 'Sum'
  readonly spec: KeptSumSpec<Row>
  readonly positions: KeyedTable<undefined, string>
  readonly exactSum: bigint
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly unsafeRows: KeyedTable<Node.Refusal, string>
  readonly numbers: KeyedTable<number, string>
  readonly floatCount: number
  readonly floatMixed: boolean
  readonly outerEnv?: unknown
}

type NumberContrib =
  | { readonly _tag: 'Skip' }
  | { readonly _tag: 'Int'; readonly value: bigint }
  | { readonly _tag: 'Float'; readonly value: number }
  | { readonly _tag: 'Unsafe'; readonly refusal: Node.Refusal }
  | { readonly _tag: 'Refused'; readonly refusal: Node.Refusal }

const evalNumericContrib = <Row>(
  at: string,
  valueTerm: RowTerm<Row, number | null>,
  whereTerm: RowTerm<Row, boolean | null> | undefined,
  row: Row,
  outerEnv?: unknown,
): NumberContrib => {
  if (whereTerm !== undefined) {
    const w = evalRowTerm(whereTerm, row, outerEnv)
    if (Node.isRefusal(w)) return { _tag: 'Refused', refusal: w }
    if (w !== true) return { _tag: 'Skip' }
  }
  const v = evalRowTerm(valueTerm, row, outerEnv)
  if (Node.isRefusal(v)) return { _tag: 'Refused', refusal: v }
  if (v === null || v === undefined) return { _tag: 'Skip' }
  if (typeof v !== 'number') return { _tag: 'Refused', refusal: Node.illTyped(at, 'a number', v) }
  if (!Number.isFinite(v)) {
    return {
      _tag: 'Refused',
      refusal: new Node.Refusal({ reason: 'non-finite', at, detail: `a value is ${v}` }),
    }
  }
  if (Math.abs(v) > Number.MAX_SAFE_INTEGER) {
    return {
      _tag: 'Unsafe',
      refusal: new Node.Refusal({
        reason: 'unsafe-integer',
        at,
        detail: `the value ${v} is past ±(2^53−1)`,
      }),
    }
  }
  if (Number.isSafeInteger(v)) return { _tag: 'Int', value: BigInt(v) }
  return { _tag: 'Float', value: v }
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
  let exactSum = 0n
  let floatCount = 0
  let refusals = emptyAuxTable<Node.Refusal>()
  let unsafeRows = emptyAuxTable<Node.Refusal>()
  let numbers = emptyAuxTable<number>()
  const trackNumbers = !spec.integerOnly

  for (let i = 0; i < entries.length; i++) {
    const key = keys[i]!
    const contrib = evalNumericContrib('rows.sum', spec.value, spec.where, entries[i]![1], outerEnv)
    Match.valueTags(contrib, {
      Skip: () => {},
      Int: ({ value }) => {
        exactSum += value
        if (trackNumbers) numbers = setAuxAt(numbers, key, i, Number(value))
      },
      Float: ({ value }) => {
        floatCount++
        numbers = setAuxAt(numbers, key, i, value)
      },
      Unsafe: ({ refusal }) => {
        unsafeRows = setAuxAt(unsafeRows, key, i, refusal)
      },
      Refused: ({ refusal }) => {
        refusals = setAuxAt(refusals, key, i, refusal)
      },
    })
  }
  if (!trackNumbers && floatCount > 0) {
    for (let i = 0; i < entries.length; i++) {
      const c = evalNumericContrib('rows.sum', spec.value, spec.where, entries[i]![1], outerEnv)
      Match.valueTags(c, {
        Int: ({ value }) => {
          numbers = setAuxAt(numbers, keys[i]!, i, Number(value))
        },
        Float: () => {},
        Skip: () => {},
        Unsafe: () => {},
        Refused: () => {},
      })
    }
  }
  return {
    _tag: 'Sum',
    spec,
    positions,
    exactSum,
    refusals,
    unsafeRows,
    numbers,
    floatCount,
    floatMixed: false,
    outerEnv,
  }
}

/** Step a persistent `SumState` by one `RowDelta`. */
export const stepSumOne = <Row>(
  state: SumState<Row>,
  delta: RowDelta<Row, unknown>,
): SumState<Row> => {
  const { spec, outerEnv } = state
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let unsafeRows = relabelAuxTable(state.unsafeRows, sync.relabelled)
  let numbers = relabelAuxTable(state.numbers, sync.relabelled)
  let exactSum = state.exactSum
  let floatCount = state.floatCount
  let floatMixed = state.floatMixed
  const trackNumbers = !spec.integerOnly || (floatCount > 0 && !floatMixed)

  const removeOld = (key: unknown, row: Row): void => {
    const c = evalNumericContrib('rows.sum', spec.value, spec.where, row, outerEnv)
    refusals = removeAuxKey(refusals, key)
    unsafeRows = removeAuxKey(unsafeRows, key)
    numbers = removeAuxKey(numbers, key)
    Match.valueTags(c, {
      Skip: () => {},
      Int: ({ value }) => {
        exactSum -= value
      },
      Float: () => {
        floatCount--
        if (floatCount === 0) floatMixed = false
      },
      Unsafe: () => {},
      Refused: () => {},
    })
  }

  const addNew = (key: unknown, ord: number, row: Row): void => {
    const c = evalNumericContrib('rows.sum', spec.value, spec.where, row, outerEnv)
    Match.valueTags(c, {
      Skip: () => {},
      Int: ({ value }) => {
        exactSum += value
        if (trackNumbers) numbers = setAuxAt(numbers, key, ord, Number(value))
      },
      Float: ({ value }) => {
        if (spec.integerOnly && !trackNumbers && exactSum !== 0n) floatMixed = true
        floatCount++
        numbers = setAuxAt(numbers, key, ord, value)
      },
      Unsafe: ({ refusal }) => {
        unsafeRows = setAuxAt(unsafeRows, key, ord, refusal)
      },
      Refused: ({ refusal }) => {
        refusals = setAuxAt(refusals, key, ord, refusal)
      },
    })
  }

  Match.valueTags(delta, {
    Added: ({ key, row }) => {
      if (sync.oldOrd === undefined && sync.newOrd !== undefined) addNew(key, sync.newOrd, row)
    },
    Removed: ({ key, row }) => {
      if (sync.oldOrd !== undefined) removeOld(key, row)
    },
    Updated: ({ key, before, after }) => {
      if (sync.oldOrd !== undefined && sync.newOrd !== undefined) {
        removeOld(key, before)
        addNew(key, sync.newOrd, after)
      }
    },
    Moved: ({ key }) => {
      if (sync.newOrd === undefined) return
      refusals = moveAuxKey(refusals, key, sync.newOrd)
      unsafeRows = moveAuxKey(unsafeRows, key, sync.newOrd)
      numbers = moveAuxKey(numbers, key, sync.newOrd)
    },
  })

  return {
    ...state,
    positions: sync.positions,
    exactSum,
    refusals,
    unsafeRows,
    numbers,
    floatCount,
    floatMixed,
  }
}
