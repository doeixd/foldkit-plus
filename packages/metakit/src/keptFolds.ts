/**
 * Persistent incremental fold keepers (`sum`, `count`, `min`, `max`, `every`,
 * `any`, and custom `reduce`) held to the kernel's `ops/folds.ts` reference.
 */
import { takeEntries, normalizeMapKey } from './keptMap.js'
import { Match, Option, Result } from 'effect'
import { entryAt, type KeyedTable, ordOf } from './keyedTable.js'
import type { RowDelta } from './keptDelta.js'
import { enteringBefore, enteringDeltas, enteringEntries, enteringStage } from './keptIngress.js'
import {
  askReduce,
  keptRefused,
  keptValue,
  type FoldSpec,
  type KeptAnySpec,
  type KeptCountSpec,
  type KeptEverySpec,
  type KeptMaxSpec,
  type KeptMinSpec,
  type KeptOutcome,
  type RowTerm,
} from './keptMakeFolds.js'
import { emptyOrderIndex, OrderIndex, orderIndexFromEntries } from './keptOrderTree.js'
import {
  emptyAuxTable,
  evalRowTerm,
  makePositions,
  moveAuxKey,
  relabelAuxTable,
  removeAuxKey,
  setAuxAt,
  syncPositions,
} from './keptPositions.js'
import { initReduce, reduceOutcome, stepReduceOne, type ReduceState } from './keptReduce.js'
import { initSum, stepSumOne, sumOutcome, type SumState } from './keptSum.js'
import {
  countDistinctOutcome,
  initCountDistinct,
  initThe,
  stepCountDistinctOne,
  stepTheOne,
  theOutcome,
  type CountDistinctState,
  type TheState,
} from './keptTheDistinct.js'
import type { Authentic } from './made.js'
import * as Node from './node.js'
import {
  anyFold,
  countDistinctFold,
  countFold,
  everyFold,
  maxFold,
  minFold,
  reduceFold,
  sumFold,
  theFold,
} from './ops/folds.js'

/** A least or greatest value (null where no row gives one) in the form its spec asks for. */
const extremeOf = <Row>(
  spec: KeptMinSpec<Row> | KeptMaxSpec<Row>,
  value: number | null,
): Option.Option<number> | number | null =>
  spec.nullable === true ? value : Option.fromNullOr(value)

/** Evaluate a `FoldSpec` afresh through the kernel's reference fold (`ops/folds.ts`). */
export const evaluateFold = <Row, Out>(
  spec: FoldSpec<Row, Out>,
  rows: ReadonlyArray<Row>,
  outerEnv?: unknown,
): KeptOutcome<Out> => {
  const enter = enteringStage(spec)
  return evaluateFoldIn(
    spec,
    rows.map(row => enter(row)),
    outerEnv,
  )
}

export const evaluateFoldIn = <Row, Out>(
  spec: FoldSpec<Row, Out>,
  rows: ReadonlyArray<Row>,
  outerEnv?: unknown,
): KeptOutcome<Out> => {
  const runFold = (
    fold: Node.Fold,
    parts: {
      readonly where?: RowTerm<Row, boolean | null> | undefined
      readonly value?: RowTerm<Row, unknown> | undefined
      readonly op?: Node.ForeignOp | undefined
    },
    foreign?: Authentic<Node.ForeignImplementations>,
  ): unknown => {
    const binder = Node.binder()
    const asked = Node.Rows({
      fold,
      over: Node.RowsOver.List({ list: Node.Path({ segments: [], ast: Option.none() }) }),
      where: parts.where === undefined ? Option.none() : Option.some(parts.where.node),
      value: parts.value === undefined ? Option.none() : Option.some(parts.value.node),
      set: [],
      ...(parts.op === undefined ? {} : { op: parts.op }),
      binder,
    })
    const each = (body: Node.Node, env: unknown): unknown => {
      const element = Node.element(env, binder)
      const termBinder =
        parts.where !== undefined && body === parts.where.node
          ? parts.where.binder
          : parts.value !== undefined && body === parts.value.node
            ? parts.value.binder
            : undefined
      return evalRowTerm({ node: body, binder: termBinder }, element as Row, outerEnv, foreign)
    }
    return fold.evaluate(asked, rows, outerEnv, each, foreign)
  }

  const raw = Match.valueTags(spec as FoldSpec<Row, unknown>, {
    Sum: s => runFold(sumFold, { where: s.where, value: s.value }),
    Count: c => runFold(countFold, { where: c.where }),
    CountDistinct: d => runFold(countDistinctFold, { where: d.where, value: d.value }),
    The: t => runFold(theFold, { where: t.where, value: t.value }),
    Min: m => {
      const res = runFold(minFold, { where: m.where, value: m.value })
      return Node.isRefusal(res) ? res : extremeOf(m, res as number | null)
    },
    Max: m => {
      const res = runFold(maxFold, { where: m.where, value: m.value })
      return Node.isRefusal(res) ? res : extremeOf(m, res as number | null)
    },
    Every: e => runFold(everyFold, { where: e.where }),
    Any: a => runFold(anyFold, { where: a.where }),
    Reduce: given => {
      const r = askReduce(given, 'Kept.evaluateFold')
      return runFold(reduceFold, { where: r.where, value: r.value, op: r.op }, r.implementations)
    },
  })
  return Node.isRefusal(raw) ? keptRefused(raw) : keptValue(raw as Out)
}

interface CountState<Row> {
  readonly _tag: 'Count'
  readonly spec: KeptCountSpec<Row>
  readonly positions: KeyedTable<undefined, string>
  readonly count: number
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly outerEnv?: unknown
}

interface ExtremeState<Row, Tag extends 'Min' | 'Max' = 'Min' | 'Max'> {
  readonly _tag: Tag
  readonly spec: KeptMinSpec<Row> | KeptMaxSpec<Row>
  readonly positions: KeyedTable<undefined, string>
  readonly order: OrderIndex<unknown, number, number>
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly outerEnv?: unknown
}

interface QuantifierState<Row, Tag extends 'Every' | 'Any' = 'Every' | 'Any'> {
  readonly _tag: Tag
  readonly spec: KeptEverySpec<Row> | KeptAnySpec<Row>
  readonly positions: KeyedTable<undefined, string>
  readonly decisiveCount: number
  readonly refusals: KeyedTable<Node.Refusal, string>
  readonly outerEnv?: unknown
}

/** Persistent state of a kept fold. */
export type FoldState<Row, Out = unknown> =
  | (SumState<Row> & { readonly _out?: Out })
  | (CountState<Row> & { readonly _out?: Out })
  | (CountDistinctState<Row> & { readonly _out?: Out })
  | (ExtremeState<Row, 'Min'> & { readonly _out?: Out })
  | (ExtremeState<Row, 'Max'> & { readonly _out?: Out })
  | (QuantifierState<Row, 'Every'> & { readonly _out?: Out })
  | (QuantifierState<Row, 'Any'> & { readonly _out?: Out })
  | (TheState<Row, Out> & { readonly _out?: Out })
  | (ReduceState<Row, Out> & { readonly _out?: Out })

const compareNum = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0)

/** Read the current `KeptOutcome` of a persistent `FoldState` in O(1) (or O(log n) for min/max). */
export const foldOutcome = <Row, Out>(state: FoldState<Row, Out>): KeptOutcome<Out> =>
  Match.valueTags(state as FoldState<Row, unknown>, {
    Sum: s => sumOutcome(s) as KeptOutcome<Out>,
    Count: c =>
      (c.refusals.size > 0
        ? keptRefused(entryAt(c.refusals, 0)[2] as Node.Refusal)
        : keptValue(c.count)) as KeptOutcome<Out>,
    CountDistinct: d => countDistinctOutcome(d) as KeptOutcome<Out>,
    The: t => theOutcome(t) as KeptOutcome<Out>,
    Min: m => {
      if (m.refusals.size > 0) return keptRefused(entryAt(m.refusals, 0)[2] as Node.Refusal)
      return keptValue(extremeOf(m.spec, m.order.min()?.value ?? null)) as KeptOutcome<Out>
    },
    Max: m => {
      if (m.refusals.size > 0) return keptRefused(entryAt(m.refusals, 0)[2] as Node.Refusal)
      return keptValue(extremeOf(m.spec, m.order.max()?.value ?? null)) as KeptOutcome<Out>
    },
    Every: e => {
      if (e.decisiveCount > 0) return keptValue(false) as KeptOutcome<Out>
      if (e.refusals.size > 0) return keptRefused(entryAt(e.refusals, 0)[2] as Node.Refusal)
      return keptValue(true) as KeptOutcome<Out>
    },
    Any: a => {
      if (a.decisiveCount > 0) return keptValue(true) as KeptOutcome<Out>
      if (a.refusals.size > 0) return keptRefused(entryAt(a.refusals, 0)[2] as Node.Refusal)
      return keptValue(false) as KeptOutcome<Out>
    },
    Reduce: r => reduceOutcome(r) as KeptOutcome<Out>,
  })

const initExtreme = <Row, Tag extends 'Min' | 'Max'>(
  tag: Tag,
  spec: KeptMinSpec<Row> | KeptMaxSpec<Row>,
  keys: ReadonlyArray<unknown>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  positions: KeyedTable<undefined, string>,
  outerEnv: unknown,
): ExtremeState<Row, Tag> => {
  const at = tag === 'Min' ? 'rows.min' : 'rows.max'
  const orderEntries: Array<{
    readonly key: unknown
    readonly sortKey: number
    readonly value: number
  }> = []
  let refusals = emptyAuxTable<Node.Refusal>()
  for (let i = 0; i < entries.length; i++) {
    const key = keys[i]!
    const row = entries[i]![1]
    if (spec.where !== undefined) {
      const w = evalRowTerm(spec.where, row, outerEnv)
      if (Node.isRefusal(w)) {
        refusals = setAuxAt(refusals, key, i, w)
        continue
      }
      if (w !== true) continue
    }
    const v = evalRowTerm(spec.value, row, outerEnv)
    if (Node.isRefusal(v)) {
      refusals = setAuxAt(refusals, key, i, v)
      continue
    }
    if (v === null || v === undefined) continue
    if (typeof v !== 'number') {
      refusals = setAuxAt(refusals, key, i, Node.illTyped(at, 'a number', v))
      continue
    }
    if (!Number.isFinite(v)) {
      refusals = setAuxAt(
        refusals,
        key,
        i,
        new Node.Refusal({ reason: 'non-finite', at, detail: `a value is ${v}` }),
      )
      continue
    }
    const normalized = v === 0 ? 0 : v
    orderEntries.push({ key, sortKey: normalized, value: normalized })
  }
  const order =
    orderEntries.length === 0
      ? emptyOrderIndex<unknown, number, number>(compareNum)
      : orderIndexFromEntries(orderEntries, compareNum)
  return { _tag: tag, spec, positions, order, refusals, outerEnv }
}

const initQuantifier = <Row, Tag extends 'Every' | 'Any'>(
  tag: Tag,
  spec: KeptEverySpec<Row> | KeptAnySpec<Row>,
  keys: ReadonlyArray<unknown>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  positions: KeyedTable<undefined, string>,
  outerEnv: unknown,
): QuantifierState<Row, Tag> => {
  const decisive = tag === 'Any'
  let decisiveCount = 0
  let refusals = emptyAuxTable<Node.Refusal>()
  for (let i = 0; i < entries.length; i++) {
    const res = evalRowTerm(spec.where, entries[i]![1], outerEnv)
    if (Node.isRefusal(res)) refusals = setAuxAt(refusals, keys[i]!, i, res)
    else if ((res === true) === decisive) decisiveCount++
  }
  return { _tag: tag, spec, positions, decisiveCount, refusals, outerEnv }
}

/** Initialize a persistent `FoldState` from an initial array of `[key, row]` entries. */
export const initFold = <Row, Out>(
  spec: FoldSpec<Row, Out>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  outerEnv?: unknown,
): FoldState<Row, Out> =>
  initFoldOver(spec, enteringEntries(enteringStage(spec), takeEntries(entries)), outerEnv)

/** Internal stages pass pairs produced by their preceding table. */
export const initFoldOver = <Row, Out>(
  spec: FoldSpec<Row, Out>,
  entries: ReadonlyArray<readonly [unknown, Row]>,
  outerEnv?: unknown,
): FoldState<Row, Out> => {
  const keys = entries.map(([k]) => normalizeMapKey(k))
  const positions = makePositions(keys)
  return Match.valueTags(spec as FoldSpec<Row, unknown>, {
    Sum: s => initSum(s, keys, entries, positions, outerEnv) as FoldState<Row, Out>,
    Count: c => {
      if (c.where === undefined) {
        return {
          _tag: 'Count',
          spec: c,
          positions,
          count: entries.length,
          refusals: emptyAuxTable<Node.Refusal>(),
          outerEnv,
        } as FoldState<Row, Out>
      }
      let count = 0
      let refusals = emptyAuxTable<Node.Refusal>()
      for (let i = 0; i < entries.length; i++) {
        const res = evalRowTerm(c.where, entries[i]![1], outerEnv)
        if (Node.isRefusal(res)) refusals = setAuxAt(refusals, keys[i]!, i, res)
        else if (res === true) count++
      }
      return { _tag: 'Count', spec: c, positions, count, refusals, outerEnv } as FoldState<Row, Out>
    },
    Min: m => initExtreme('Min', m, keys, entries, positions, outerEnv) as FoldState<Row, Out>,
    Max: m => initExtreme('Max', m, keys, entries, positions, outerEnv) as FoldState<Row, Out>,
    Every: e =>
      initQuantifier('Every', e, keys, entries, positions, outerEnv) as FoldState<Row, Out>,
    Any: a => initQuantifier('Any', a, keys, entries, positions, outerEnv) as FoldState<Row, Out>,
    The: t => initThe(t, keys, entries, positions, outerEnv) as FoldState<Row, Out>,
    CountDistinct: d =>
      initCountDistinct(d, keys, entries, positions, outerEnv) as FoldState<Row, Out>,
    Reduce: r => initReduce(r, keys, entries, positions, outerEnv) as FoldState<Row, Out>,
  })
}

const stepCountOne = <Row>(
  state: CountState<Row>,
  delta: RowDelta<Row, unknown>,
): CountState<Row> => {
  const { spec, outerEnv } = state
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let count = state.count
  const evalWhere = (row: Row): boolean | Node.Refusal => {
    if (spec.where === undefined) return true
    const res = evalRowTerm(spec.where, row, outerEnv)
    return Node.isRefusal(res) ? res : res === true
  }
  Match.valueTags(delta, {
    Added: ({ key, row }) => {
      if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
      const res = evalWhere(row)
      if (Node.isRefusal(res)) refusals = setAuxAt(refusals, key, sync.newOrd, res)
      else if (res) count++
    },
    Removed: ({ key, row }) => {
      if (sync.oldOrd === undefined) return
      const k = normalizeMapKey(key)
      if (ordOf(refusals, k) !== undefined) refusals = removeAuxKey(refusals, k)
      else if (spec.where === undefined) count--
      else {
        const res = evalWhere(row)
        if (!Node.isRefusal(res) && res) count--
      }
    },
    Updated: ({ key, before, after }) => {
      if (sync.oldOrd === undefined || sync.newOrd === undefined || spec.where === undefined) return
      const prev = evalWhere(before)
      refusals = removeAuxKey(refusals, key)
      if (!Node.isRefusal(prev) && prev) count--
      const next = evalWhere(after)
      if (Node.isRefusal(next)) refusals = setAuxAt(refusals, key, sync.newOrd, next)
      else if (next) count++
    },
    Moved: ({ key }) => {
      if (sync.newOrd !== undefined) refusals = moveAuxKey(refusals, key, sync.newOrd)
    },
  })
  return { ...state, positions: sync.positions, count, refusals }
}

const stepExtremeOne = <Row, Tag extends 'Min' | 'Max'>(
  state: ExtremeState<Row, Tag>,
  delta: RowDelta<Row, unknown>,
  at: 'rows.min' | 'rows.max',
): ExtremeState<Row, Tag> => {
  const { spec, outerEnv } = state
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let order = state.order

  const evalOne = (row: Row): Result.Result<number | null, Node.Refusal> => {
    if (spec.where !== undefined) {
      const w = evalRowTerm(spec.where, row, outerEnv)
      if (Node.isRefusal(w)) return Result.fail(w)
      if (w !== true) return Result.succeed(null)
    }
    const v = evalRowTerm(spec.value, row, outerEnv)
    if (Node.isRefusal(v)) return Result.fail(v)
    if (v === null || v === undefined) return Result.succeed(null)
    if (typeof v !== 'number') return Result.fail(Node.illTyped(at, 'a number', v))
    if (!Number.isFinite(v)) {
      return Result.fail(new Node.Refusal({ reason: 'non-finite', at, detail: `a value is ${v}` }))
    }
    return Result.succeed(v === 0 ? 0 : v)
  }

  Match.valueTags(delta, {
    Added: ({ key, row }) => {
      if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
      const res = evalOne(row)
      if (Result.isFailure(res)) refusals = setAuxAt(refusals, key, sync.newOrd, res.failure)
      else if (res.success !== null) order = order.upsert(key, res.success, res.success).index
    },
    Removed: ({ key }) => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, key)
      order = order.remove(key).index
    },
    Updated: ({ key, after }) => {
      if (sync.oldOrd === undefined || sync.newOrd === undefined) return
      refusals = removeAuxKey(refusals, key)
      const res = evalOne(after)
      if (Result.isFailure(res)) {
        order = order.remove(key).index
        refusals = setAuxAt(refusals, key, sync.newOrd, res.failure)
      } else if (res.success === null) {
        order = order.remove(key).index
      } else {
        order = order.upsert(key, res.success, res.success).index
      }
    },
    Moved: ({ key }) => {
      if (sync.newOrd !== undefined) refusals = moveAuxKey(refusals, key, sync.newOrd)
    },
  })
  return { ...state, positions: sync.positions, order, refusals }
}

const stepQuantifierOne = <Row, Tag extends 'Every' | 'Any'>(
  state: QuantifierState<Row, Tag>,
  delta: RowDelta<Row, unknown>,
  decisive: boolean,
): QuantifierState<Row, Tag> => {
  const { spec, outerEnv } = state
  const sync = syncPositions(state.positions, delta)
  let refusals = relabelAuxTable(state.refusals, sync.relabelled)
  let decisiveCount = state.decisiveCount

  const evalPred = (row: Row): boolean | Node.Refusal => {
    const res = evalRowTerm(spec.where, row, outerEnv)
    return Node.isRefusal(res) ? res : (res === true) === decisive
  }

  Match.valueTags(delta, {
    Added: ({ key, row }) => {
      if (sync.oldOrd !== undefined || sync.newOrd === undefined) return
      const res = evalPred(row)
      if (Node.isRefusal(res)) refusals = setAuxAt(refusals, key, sync.newOrd, res)
      else if (res) decisiveCount++
    },
    Removed: ({ key, row }) => {
      if (sync.oldOrd === undefined) return
      const k = normalizeMapKey(key)
      if (ordOf(refusals, k) !== undefined) refusals = removeAuxKey(refusals, k)
      else {
        const res = evalPred(row)
        if (!Node.isRefusal(res) && res) decisiveCount--
      }
    },
    Updated: ({ key, before, after }) => {
      if (sync.oldOrd === undefined || sync.newOrd === undefined) return
      const prev = evalPred(before)
      refusals = removeAuxKey(refusals, key)
      if (!Node.isRefusal(prev) && prev) decisiveCount--
      const next = evalPred(after)
      if (Node.isRefusal(next)) refusals = setAuxAt(refusals, key, sync.newOrd, next)
      else if (next) decisiveCount++
    },
    Moved: ({ key }) => {
      if (sync.newOrd !== undefined) refusals = moveAuxKey(refusals, key, sync.newOrd)
    },
  })
  return { ...state, positions: sync.positions, decisiveCount, refusals }
}

/** Step a persistent `FoldState` by a batch of `RowDelta`s; empty batches stop in O(1). */
export const stepFold = <Row, Out>(
  state: FoldState<Row, Out>,
  deltas: ReadonlyArray<RowDelta<Row, unknown>>,
): FoldState<Row, Out> => {
  const enter = enteringStage(state.spec)
  return stepFoldIn(state, enteringDeltas(enter, deltas, enteringBefore(state.spec, enter)))
}

export const stepFoldIn = <Row, Out>(
  state: FoldState<Row, Out>,
  deltas: ReadonlyArray<RowDelta<Row, unknown>>,
): FoldState<Row, Out> => {
  if (deltas.length === 0) return state
  let current: FoldState<Row, unknown> = state as FoldState<Row, unknown>
  for (const delta of deltas) {
    current = Match.valueTags(current, {
      Sum: s => stepSumOne(s, delta),
      Count: c => stepCountOne(c, delta),
      Min: m => stepExtremeOne(m, delta, 'rows.min'),
      Max: m => stepExtremeOne(m, delta, 'rows.max'),
      Every: e => stepQuantifierOne(e, delta, false),
      Any: a => stepQuantifierOne(a, delta, true),
      The: t => stepTheOne(t, delta),
      CountDistinct: d => stepCountDistinctOne(d, delta),
      Reduce: r => stepReduceOne(r, delta),
    })
  }
  return current as FoldState<Row, Out>
}
