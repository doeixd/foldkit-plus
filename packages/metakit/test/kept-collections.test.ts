import { Equal, Match, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Ord, Path, Str } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as Kept from '@doeixd/metakit/kept'
import * as Operation from '@doeixd/metakit/operation'
import * as Relation from '@doeixd/metakit/relation'
import { entriesOfTable } from '../src/keptPositions.js'
import { boundary, evaluationBoundary, shapeCounts, shapes } from './support/shapes.js'

const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

const RowSchema = Schema.Struct({
  id: Schema.String,
  group: Schema.String,
  price: Schema.Int,
  qty: Schema.Int,
  active: Schema.Boolean,
  tag: Schema.NullOr(Schema.String),
})
type Row = typeof RowSchema.Type
const RowList = Schema.Array(RowSchema)

const sameOutcome = <A>(a: Kept.KeptOutcome<A>, b: Kept.KeptOutcome<A>): boolean => {
  if (a._tag !== b._tag) return false
  return Match.valueTags(a, {
    Value: ({ value }) =>
      Equal.equals(value, (b as Extract<Kept.KeptOutcome<A>, { _tag: 'Value' }>).value),
    Refused: ({ refusal }) =>
      refusal.reason === (b as Extract<Kept.KeptOutcome<A>, { _tag: 'Refused' }>).refusal.reason,
    Incomplete: () => true,
  })
}

const expectOutcomeEqual = <A>(
  actual: Kept.KeptOutcome<A>,
  expected: Kept.KeptOutcome<A>,
): void => {
  if (!sameOutcome(actual, expected)) {
    expect(actual).toEqual(expected)
  }
}

const evalRef = <Env, A>(expr: Expr.Expr<Env, A>, env: Env): Kept.KeptOutcome<A> => {
  try {
    return Kept.keptValue(Expr.eval(expr, env))
  } catch (err) {
    if (Node.isRefusal(err)) return Kept.keptRefused(err)
    throw err
  }
}

const categories = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta'] as const

const makeRow = (id: string, draw: (below: number) => number): Row => ({
  id,
  group: categories[draw(categories.length)]!,
  price: draw(200) - 50,
  qty: draw(20),
  active: draw(2) === 0,
  tag: draw(4) === 0 ? null : `t${draw(10)}`,
})

/** Generate a trace of inserts, removals, replacements, moves, refusing rows, and NaN rows. */
const applyTraceStep = (
  rows: Array<Row>,
  draw: (below: number) => number,
  step: number,
  drawn: ReturnType<typeof shapeCounts>,
): ReadonlyArray<Kept.RowDelta<Row, string>> => {
  const action = draw(10)
  if (action === 0 && rows.length > 0) {
    // Remove a row.
    const at = draw(rows.length)
    const [removed] = rows.splice(at, 1)
    return [Kept.removedDelta(removed!.id, removed!, at)]
  }
  if (action === 1) {
    // Insert a brand-new row at a random position.
    const id = `ins-${step}`
    const row = makeRow(id, draw)
    const at = draw(rows.length + 1)
    rows.splice(at, 0, row)
    return [Kept.addedDelta(id, row, at)]
  }
  if (action === 2 && rows.length > 1) {
    // Move an existing row.
    const from = draw(rows.length)
    const [row] = rows.splice(from, 1)
    const to = draw(rows.length + 1)
    rows.splice(to, 0, row!)
    return [Kept.movedDelta(row!.id, from, to, row!)]
  }
  if (action === 3 && rows.length > 0) {
    // Inject a NaN row (refuses non-finite) and remove/fix on a later step.
    const at = draw(rows.length)
    const before = rows[at]!
    const after: Row = { ...before, price: Number.NaN }
    rows[at] = after
    return [Kept.updatedDelta(before.id, before, after)]
  }
  if (action === 4 && rows.length > 0) {
    // Inject a row with NUL text (refuses unportable in string/eq ops) or control character.
    const at = draw(rows.length)
    const before = rows[at]!
    const useNul = draw(2) === 0
    const badTag = useNul ? 'bad\u0000text' : 'ctrl\u0007text'
    if (!useNul) drawn.drew(shapes.controlText)
    const after: Row = { ...before, tag: badTag }
    rows[at] = after
    return [Kept.updatedDelta(before.id, before, after)]
  }
  if (action === 5 && rows.length > 0) {
    // Inject a safe-range boundary / past-safe-range value (row 78 shape).
    const at = draw(rows.length)
    const before = rows[at]!
    drawn.drew(shapes.pastSafeRange)
    const after: Row = { ...before, price: Number.MAX_SAFE_INTEGER, qty: 2 }
    rows[at] = after
    return [Kept.updatedDelta(before.id, before, after)]
  }
  if (action === 6 && rows.length > 0) {
    // Fix any NaN / NUL / huge row so recovery after refusal is exercised repeatedly.
    const badIdx = rows.findIndex(
      r =>
        !Number.isFinite(r.price) ||
        Math.abs(r.price) > 1_000_000 ||
        (r.tag !== null && r.tag.includes('\u0000')),
    )
    const at = badIdx >= 0 ? badIdx : draw(rows.length)
    const before = rows[at]!
    const after = makeRow(before.id, draw)
    rows[at] = after
    return [Kept.updatedDelta(before.id, before, after)]
  }
  // Ordinary replacement of one existing row (including -0 and null tags).
  if (rows.length === 0) return []
  const at = draw(rows.length)
  const before = rows[at]!
  const after: Row = {
    ...makeRow(before.id, draw),
    price: draw(12) === 0 ? -0 : draw(200) - 50,
  }
  rows[at] = after
  return [Kept.updatedDelta(before.id, before, after)]
}

describe('Kept collections over 1,000 generated rows (soundness against recomputation)', () => {
  it('agrees with recomputation after every change for filter, map, group, and sort (including NaN and refusing rows)', () => {
    const draw = prng(24_001)
    const drawn = shapeCounts([
      ...boundary(evaluationBoundary),
      shapes.controlText,
      shapes.pastSafeRange,
    ])
    const rows: Array<Row> = Array.from({ length: 1000 }, (_, i) => makeRow(`r${i}`, draw))
    const initialEntries = rows.map(r => [r.id, r] as const)

    const filterOp = Kept.filter(RowSchema, $ =>
      Bool.and($.active, Bool.and(Ord.gt($.price, 0), Str.contains($.tag ?? '', ''))),
    )
    const mapOp = Kept.map(RowSchema, $ => Num.mul($.price, $.qty))
    const groupRawOp = Kept.group(RowSchema, $ => $.group)
    const groupSumOp = Kept.group(
      RowSchema,
      $ => $.group,
      Kept.sum(RowSchema, $ => $.price),
    )
    const sortOp = Kept.sort(
      RowSchema,
      [
        { by: $ => $.price, direction: 'desc' },
        { by: $ => $.tag, direction: 'asc', nulls: 'last' },
      ],
      { limit: 15 },
    )

    let filterState = Kept.initOperator(RowList, filterOp, initialEntries)
    let mapState = Kept.initOperator(RowList, mapOp, initialEntries)
    let groupRawState = Kept.initOperator(RowList, groupRawOp, initialEntries)
    let groupSumState = Kept.initOperator(RowList, groupSumOp, initialEntries)
    let sortState = Kept.initOperator(RowList, sortOp, initialEntries)

    // Maintenance law clause 3: verify delta-output law on filter & sort.
    let filterShadow = Kept.tableFromEntries(
      'id',
      (
        Kept.operatorEntries(filterState) as Extract<
          Kept.KeptOutcome<ReadonlyArray<readonly [unknown, Row]>>,
          { _tag: 'Value' }
        >
      ).value,
    )
    let sortShadow = Kept.tableFromEntries(
      'id',
      (
        Kept.operatorEntries(sortState) as Extract<
          Kept.KeptOutcome<ReadonlyArray<readonly [unknown, Row]>>,
          { _tag: 'Value' }
        >
      ).value,
    )

    let sawRefusal = false
    let sawRecovery = false

    for (let step = 0; step < 120; step++) {
      const deltas = applyTraceStep(rows, draw, step, drawn)
      const currentEntries = rows.map(r => [r.id, r] as const)

      const fRes = Kept.stepOperator(filterState, deltas)
      const mRes = Kept.stepOperator(mapState, deltas)
      const grRes = Kept.stepOperator(groupRawState, deltas)
      const gsRes = Kept.stepOperator(groupSumState, deltas)
      const sRes = Kept.stepOperator(sortState, deltas)

      filterState = fRes.state
      mapState = mRes.state
      groupRawState = grRes.state
      groupSumState = gsRes.state
      sortState = sRes.state

      filterShadow = Kept.applyDeltas(filterShadow, fRes.deltas)
      sortShadow = Kept.applyDeltas(sortShadow, sRes.deltas)

      const fKept = Kept.operatorEntries(filterState)
      const fRef = Kept.evaluateOperator(RowList, filterOp, currentEntries)
      expectOutcomeEqual(fKept, fRef)
      if (fKept._tag === 'Refused') sawRefusal = true
      if (sawRefusal && fKept._tag === 'Value') sawRecovery = true
      if (fKept._tag === 'Value') {
        expect(entriesOfTable(filterShadow)).toEqual(fKept.value)
      }

      expectOutcomeEqual(
        Kept.operatorEntries(mapState),
        Kept.evaluateOperator(RowList, mapOp, currentEntries),
      )
      expectOutcomeEqual(
        Kept.operatorEntries(groupRawState),
        Kept.evaluateOperator(RowList, groupRawOp, currentEntries),
      )
      expectOutcomeEqual(
        Kept.operatorEntries(groupSumState),
        Kept.evaluateOperator(RowList, groupSumOp, currentEntries),
      )
      const sKept = Kept.operatorEntries(sortState)
      expectOutcomeEqual(sKept, Kept.evaluateOperator(RowList, sortOp, currentEntries))
      if (sKept._tag === 'Value') {
        expect(entriesOfTable(sortShadow)).toEqual(sKept.value)
      }
    }

    expect(sawRefusal).toBe(true)
    expect(sawRecovery).toBe(true)
    expect(drawn.missing()).toEqual([])
  }, 30_000)
})

describe('Kept folds and Arr.sum(Arr.keep(...)) chained by typed RowDeltas', () => {
  it('chains filter -> sum/count/min/max/every/any with O(1) empty-delta stop matching kernel Expr.eval', () => {
    const State = Schema.Struct({ lines: Schema.Array(RowSchema) })
    const $s = Path.forSchema(State)

    const activeLines = Arr.keep($s.lines, l => l.active)
    const sumExpr = Arr.sum(activeLines, l => Num.mul(l.price, l.qty))
    const countExpr = Arr.count(activeLines)
    const minExpr = Arr.min(activeLines, l => l.price)
    const maxExpr = Arr.max(activeLines, l => l.price)
    const everyExpr = Arr.every(activeLines, l => Ord.gt(l.qty, 0))
    const anyExpr = Arr.any(activeLines, l => Ord.gte(l.price, 100))

    const pSum = Kept.fromExpr(sumExpr)
    const pCount = Kept.fromExpr(countExpr)
    const pMin = Kept.fromExpr(minExpr)
    const pMax = Kept.fromExpr(maxExpr)
    const pEvery = Kept.fromExpr(everyExpr)
    const pAny = Kept.fromExpr(anyExpr)

    expect(pSum.sourcePath).toEqual(['lines'])
    expect(pCount.sourcePath).toEqual(['lines'])

    const draw = prng(555)
    const rows: Array<Row> = Array.from({ length: 200 }, (_, i) => makeRow(`l${i}`, draw))
    const initEntries = rows.map(r => [r.id, r] as const)

    let sSum = Kept.initPipeline(pSum.pipeline, initEntries)
    let sCount = Kept.initPipeline(pCount.pipeline, initEntries)
    let sMin = Kept.initPipeline(pMin.pipeline, initEntries)
    let sMax = Kept.initPipeline(pMax.pipeline, initEntries)
    let sEvery = Kept.initPipeline(pEvery.pipeline, initEntries)
    let sAny = Kept.initPipeline(pAny.pipeline, initEntries)

    // Test O(1) empty-delta stop: update an inactive row while keeping it inactive.
    const inactiveIdx = rows.findIndex(r => !r.active)
    const beforeInactive = rows[inactiveIdx]!
    const afterInactive: Row = { ...beforeInactive, price: beforeInactive.price + 10 }
    rows[inactiveIdx] = afterInactive
    const inactiveDelta = [Kept.updatedDelta(beforeInactive.id, beforeInactive, afterInactive)]

    const prevSumFold = sSum.fold
    const prevMinFold = sMin.fold
    sSum = Kept.stepPipeline(sSum, inactiveDelta).state
    sCount = Kept.stepPipeline(sCount, inactiveDelta).state
    sMin = Kept.stepPipeline(sMin, inactiveDelta).state
    sMax = Kept.stepPipeline(sMax, inactiveDelta).state
    sEvery = Kept.stepPipeline(sEvery, inactiveDelta).state
    sAny = Kept.stepPipeline(sAny, inactiveDelta).state
    // Because filter emitted [], downstream fold states were NOT touched (exact reference identity!).
    expect(sSum.fold).toBe(prevSumFold)
    expect(sMin.fold).toBe(prevMinFold)

    // A keeper built from an expression gives a least or greatest as evaluating does: a number or null.
    const checkAll = () => {
      expectOutcomeEqual(Kept.pipelineOutcome(sSum), evalRef(sumExpr, { lines: rows }))
      expectOutcomeEqual(Kept.pipelineOutcome(sCount), evalRef(countExpr, { lines: rows }))
      expectOutcomeEqual(Kept.pipelineOutcome(sMin), evalRef(minExpr, { lines: rows }))
      expectOutcomeEqual(Kept.pipelineOutcome(sMax), evalRef(maxExpr, { lines: rows }))
      expectOutcomeEqual(Kept.pipelineOutcome(sEvery), evalRef(everyExpr, { lines: rows }))
      expectOutcomeEqual(Kept.pipelineOutcome(sAny), evalRef(anyExpr, { lines: rows }))
    }
    checkAll()

    // Now run 100 steps including NaN, safe-int overflow, current-min removal, and recovery!
    const drawn = shapeCounts([
      ...boundary(evaluationBoundary),
      shapes.controlText,
      shapes.pastSafeRange,
    ])
    for (let step = 0; step < 100; step++) {
      const deltas = applyTraceStep(rows, draw, step, drawn)
      sSum = Kept.stepPipeline(sSum, deltas).state
      sCount = Kept.stepPipeline(sCount, deltas).state
      sMin = Kept.stepPipeline(sMin, deltas).state
      sMax = Kept.stepPipeline(sMax, deltas).state
      sEvery = Kept.stepPipeline(sEvery, deltas).state
      sAny = Kept.stepPipeline(sAny, deltas).state
      checkAll()
    }
  })

  it('settles any/every past refused rows and recovers from sum safe-integer overflow without rescan', () => {
    const aggAny = Kept.fromAggregate(Rows.any(RowSchema, $ => Ord.gt($.price, 10)))
    const aggEvery = Kept.fromAggregate(Rows.every(RowSchema, $ => Ord.gt($.price, 10)))
    const aggSum = Kept.fromAggregate(Rows.sum(RowSchema, $ => $.price))

    const rows: Array<Row> = [
      { id: 'a', group: 'g', price: Number.NaN, qty: 1, active: true, tag: null },
      { id: 'b', group: 'g', price: 20, qty: 1, active: true, tag: null },
    ]
    let fAny = Kept.initFold(
      aggAny,
      rows.map(r => [r.id, r] as const),
    )
    let fEvery = Kept.initFold(
      aggEvery,
      rows.map(r => [r.id, r] as const),
    )
    // `any` settles to true despite row 'a' refusing; `every` refuses because row 'b' passes and 'a' refuses.
    expect(Kept.foldOutcome(fAny)).toEqual(Kept.keptValue(true))
    expect(Kept.foldOutcome(fEvery)._tag).toBe('Refused')

    // Adding a failing row makes `every` settle to false despite row 'a' refusing.
    const cRow: Row = { id: 'c', group: 'g', price: 5, qty: 1, active: true, tag: null }
    fEvery = Kept.stepFold(fEvery, [Kept.addedDelta('c', cRow)])
    expect(Kept.foldOutcome(fEvery)).toEqual(Kept.keptValue(false))

    // Removing the passing row 'b' makes `any` now report row 'a'`s refusal.
    fAny = Kept.stepFold(fAny, [Kept.removedDelta('b', rows[1]!)])
    expect(Kept.foldOutcome(fAny)._tag).toBe('Refused')

    // Sum overflow past MAX_SAFE_INTEGER refuses, then recovers in O(1) via BigInt when removed.
    const big1: Row = {
      id: 'x',
      group: 'g',
      price: Number.MAX_SAFE_INTEGER,
      qty: 1,
      active: true,
      tag: null,
    }
    const big2: Row = { id: 'y', group: 'g', price: 100, qty: 1, active: true, tag: null }
    let fSum = Kept.initFold(aggSum, [['x', big1]])
    expect(Kept.foldOutcome(fSum)).toEqual(Kept.keptValue(Number.MAX_SAFE_INTEGER))
    fSum = Kept.stepFold(fSum, [Kept.addedDelta('y', big2)])
    const overflowed = Kept.foldOutcome(fSum)
    expect(overflowed._tag).toBe('Refused')
    if (overflowed._tag === 'Refused') expect(overflowed.refusal.reason).toBe('unsafe-integer')
    fSum = Kept.stepFold(fSum, [Kept.removedDelta('y', big2)])
    expect(Kept.foldOutcome(fSum)).toEqual(Kept.keptValue(Number.MAX_SAFE_INTEGER))
  })
})

describe('Named pipeline, joins with cross term, fallback report, atomicity, and resuming', () => {
  it('holds the named pipeline (group by id with count -> order desc count, asc id -> take 3 -> product) including ties, < 3 keys, overflow, and incomplete', () => {
    const Event = Schema.Struct({ eid: Schema.String, key: Schema.String })
    type Event = typeof Event.Type

    const CountEntry = Schema.Struct({ key: Schema.String, value: Schema.Int })

    const safeMul = Operation.define({
      id: 'test.safeMul',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      claims: {
        commutative: true,
        associative: true,
        identity: { value: 1, side: 'both' },
      },
    })
    const safeMulImpls = Operation.implementations(
      'test-mul',
      Operation.implement(safeMul, (a, b) => {
        const prod = BigInt(a) * BigInt(b)
        if (prod > BigInt(Number.MAX_SAFE_INTEGER) || prod < BigInt(-Number.MAX_SAFE_INTEGER)) {
          throw new Node.Refusal({
            reason: 'unsafe-integer',
            at: 'test.safeMul',
            detail: 'product past safe range',
          })
        }
        return Number(prod)
      }),
    )

    const buildPipeline = (complete: boolean) =>
      Kept.pipeFold(
        Kept.pipe(
          Schema.Array(Event),
          Kept.group(Event, $ => $.key, Kept.count()),
          Kept.sort(
            CountEntry,
            [
              { by: $ => $.value, direction: 'desc' },
              { by: $ => $.key, direction: 'asc' },
            ],
            { limit: 3, complete },
          ),
        ),
        Kept.reduce(CountEntry, safeMul, $ => $.value, safeMulImpls),
      )

    const completePipeline = buildPipeline(true)
    const incompletePipeline = buildPipeline(false)

    // 1. Fewer than 3 keys: 0 keys -> product 1; 2 keys with counts 2 and 3 -> product 6.
    const events: Array<Event> = []
    let kept = Kept.initPipeline(completePipeline, [])
    expect(Kept.pipelineOutcome(kept)).toEqual(Kept.keptValue(1))

    // 2. Partial collection (`complete: false`) must be marked Incomplete and never give top-3 as answer.
    const partial = Kept.initPipeline(incompletePipeline, [['e0', { eid: 'e0', key: 'a' }]])
    expect(Kept.pipelineOutcome(partial)._tag).toBe('Incomplete')

    // 3. Generated inserts and removals with ties broken by id asc.
    const draw = prng(136)
    const keyPool = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6']
    let nextId = 0
    for (let step = 0; step < 120; step++) {
      let delta: Kept.RowDelta<Event, string>
      if (events.length > 0 && draw(3) === 0) {
        const at = draw(events.length)
        const [rem] = events.splice(at, 1)
        delta = Kept.removedDelta(rem!.eid, rem!, at)
      } else {
        const ev: Event = { eid: `e${nextId++}`, key: keyPool[draw(keyPool.length)]! }
        events.push(ev)
        delta = Kept.addedDelta(ev.eid, ev)
      }
      kept = Kept.stepPipeline(kept, [delta]).state
      const entries = events.map(e => [e.eid, e] as const)
      expectOutcomeEqual(
        Kept.pipelineOutcome(kept),
        Kept.evaluatePipeline(completePipeline, entries),
      )
    }

    // 4. Product past safe range refuses 'unsafe-integer' (3 groups of 2,097,152 -> 2^63 > 2^53-1).
    const bigPipe = Kept.pipeFold(
      Kept.pipe(
        Schema.Array(CountEntry),
        Kept.sort(
          CountEntry,
          [
            { by: $ => $.value, direction: 'desc' },
            { by: $ => $.key, direction: 'asc' },
          ],
          { limit: 3 },
        ),
      ),
      Kept.reduce(CountEntry, safeMul, $ => $.value, safeMulImpls),
    )
    const bigEntries: ReadonlyArray<
      readonly [string, { readonly key: string; readonly value: number }]
    > = [
      ['a', { key: 'a', value: 3_000_000 }],
      ['b', { key: 'b', value: 3_000_000 }],
      ['c', { key: 'c', value: 3_000_000 }],
    ]
    const bigState = Kept.initPipeline(bigPipe, bigEntries)
    const bigOut = Kept.pipelineOutcome(bigState)
    const bigRef = Kept.evaluatePipeline(bigPipe, bigEntries)
    expect(bigOut._tag).toBe('Refused')
    expectOutcomeEqual(bigOut, bigRef)
  })

  it('maintains Relation join across cross-term commits and diamond fan-out/fan-in topologies', () => {
    const Parent = Schema.Struct({ id: Schema.String, name: Schema.String })
    type Parent = typeof Parent.Type
    const Child = Schema.Struct({ id: Schema.String, parentId: Schema.String, amount: Schema.Int })
    type Child = typeof Child.Type

    const ChildrenOf = Relation.define({
      name: 'Child.parentId',
      parent: Parent,
      child: Child,
      foreignKey: c => c.parentId,
      parentKey: p => p.id,
    })

    const joinOp = Kept.join<Parent, Child, Kept.KeptSumSpec<Child>>(
      ChildrenOf,
      Kept.sum(Child, $ => $.amount),
    )
    const rawJoinOp = Kept.join<Parent, Child>(ChildrenOf)

    const parents: Array<Parent> = [
      { id: 'p1', name: 'Alice' },
      { id: 'p2', name: 'Bob' },
    ]
    const children: Array<Child> = [
      { id: 'c1', parentId: 'p1', amount: 10 },
      { id: 'c2', parentId: 'p1', amount: 20 },
      { id: 'c3', parentId: 'p2', amount: 5 },
    ]

    let jSum = Kept.initJoin(
      joinOp,
      parents.map(p => [p.id, p] as const),
      children.map(c => [c.id, c] as const),
    )
    let jRaw = Kept.initJoin(
      rawJoinOp,
      parents.map(p => [p.id, p] as const),
      children.map(c => [c.id, c] as const),
    )

    // Cross-term commit: parent p1 renamed AND child c1 updated AND child c3 reparented to p1 in ONE commit!
    const p1After: Parent = { id: 'p1', name: 'Alicia' }
    const c1After: Child = { id: 'c1', parentId: 'p1', amount: 15 }
    const c3After: Child = { id: 'c3', parentId: 'p1', amount: 5 }
    const pDeltas = [Kept.updatedDelta('p1', parents[0]!, p1After)]
    const cDeltas = [
      Kept.updatedDelta('c1', children[0]!, c1After),
      Kept.updatedDelta('c3', children[2]!, c3After),
    ]
    parents[0] = p1After
    children[0] = c1After
    children[2] = c3After

    const stepSum = Kept.stepJoin(jSum, pDeltas, cDeltas)
    const stepRaw = Kept.stepJoin(jRaw, pDeltas, cDeltas)
    jSum = stepSum.state
    jRaw = stepRaw.state

    expectOutcomeEqual(
      Kept.joinEntries(jSum),
      Kept.evaluateJoin(
        joinOp,
        parents.map(p => [p.id, p] as const),
        children.map(c => [c.id, c] as const),
      ),
    )
    expectOutcomeEqual(
      Kept.joinEntries(jRaw),
      Kept.evaluateJoin(
        rawJoinOp,
        parents.map(p => [p.id, p] as const),
        children.map(c => [c.id, c] as const),
      ),
    )

    // Diamond topology: one source feeds two filters whose outputs meet at a downstream join.
    const Item = Schema.Struct({
      id: Schema.String,
      kind: Schema.Literals(['parent', 'child']),
      parentId: Schema.String,
      amount: Schema.Int,
    })
    type Item = typeof Item.Type
    const SelfRel = Relation.define({
      name: 'Item.parentId',
      parent: Item,
      child: Item,
      foreignKey: c => c.parentId,
      parentKey: p => p.id,
    })
    const leftFilter = Kept.filter(Item, $ => Eq.is($.kind, 'parent'))
    const rightFilter = Kept.filter(Item, $ => Eq.is($.kind, 'child'))
    const diamondJoin = Kept.join<Item, Item, Kept.KeptCountSpec<Item>>(SelfRel, Kept.count())

    const source: Array<Item> = [
      { id: 'x1', kind: 'parent', parentId: '', amount: 0 },
      { id: 'x2', kind: 'child', parentId: 'x1', amount: 10 },
    ]
    const Items = Schema.Array(Item)
    let leftState = Kept.initOperator(
      Items,
      leftFilter,
      source.map(r => [r.id, r] as const),
    )
    let rightState = Kept.initOperator(
      Items,
      rightFilter,
      source.map(r => [r.id, r] as const),
    )
    const leftInit = Kept.operatorEntries(leftState)
    const rightInit = Kept.operatorEntries(rightState)
    let dState = Kept.initJoin(
      diamondJoin,
      leftInit._tag === 'Value' ? leftInit.value : [],
      rightInit._tag === 'Value' ? rightInit.value : [],
    )

    // Single commit adds another child and updates parent x1 simultaneously.
    const x1Next: Item = { id: 'x1', kind: 'parent', parentId: '', amount: 99 }
    const x3New: Item = { id: 'x3', kind: 'child', parentId: 'x1', amount: 7 }
    const srcDeltas = [Kept.updatedDelta('x1', source[0]!, x1Next), Kept.addedDelta('x3', x3New)]
    source[0] = x1Next
    source.push(x3New)

    const lStep = Kept.stepOperator(leftState, srcDeltas)
    const rStep = Kept.stepOperator(rightState, srcDeltas)
    leftState = lStep.state
    rightState = rStep.state
    dState = Kept.stepJoin(dState, lStep.deltas, rStep.deltas).state

    const refParents = source.filter(r => r.kind === 'parent').map(r => [r.id, r] as const)
    const refChildren = source.filter(r => r.kind === 'child').map(r => [r.id, r] as const)
    expectOutcomeEqual(
      Kept.joinEntries(dState),
      Kept.evaluateJoin(diamondJoin, refParents, refChildren),
    )
  })

  it('runs a fallback operator, names it in the report, preserves atomicity on throw, and supports unknown/resume', () => {
    let shouldThrow = false
    const fbOp = Kept.fallback<Row, { readonly id: string; readonly doubled: number }>({
      name: 'customRank',
      reason: 'no-incremental-rule',
      keyOf: r => r.id,
      compute: rows => {
        if (shouldThrow) throw new Error('mid-step failure')
        return rows.map(r => ({ id: r.id, doubled: r.price * 2 }))
      },
    })
    const Doubled = Schema.Struct({ id: Schema.String, doubled: Schema.Int })
    const pipeline = Kept.pipeFold(
      Kept.pipe(
        RowList,
        Kept.filter(RowSchema, $ => $.active),
        fbOp,
      ),
      Kept.sum(Doubled, $ => $.doubled),
    )

    const rows: Array<Row> = [
      { id: 'a', group: 'g', price: 10, qty: 1, active: true, tag: null },
      { id: 'b', group: 'g', price: 20, qty: 1, active: false, tag: null },
    ]
    const state0 = Kept.initPipeline(
      pipeline,
      rows.map(r => [r.id, r] as const),
    )
    expect(Kept.pipelineOutcome(state0)).toEqual(Kept.keptValue(20))

    // Inactive row update stops at filter: fallback is NOT recomputed!
    const bNext: Row = { ...rows[1]!, price: 99 }
    const stepNoop = Kept.stepPipeline(state0, [Kept.updatedDelta('b', rows[1]!, bNext)])
    expect(stepNoop.recomputed).toEqual([])
    expect(Kept.pipelineOutcome(stepNoop.state)).toEqual(Kept.keptValue(20))

    // Active row update triggers fallback and names it in `recomputed`.
    const aNext: Row = { ...rows[0]!, price: 15 }
    const stepActive = Kept.stepPipeline(stepNoop.state, [Kept.updatedDelta('a', rows[0]!, aNext)])
    expect(stepActive.recomputed).toEqual([{ name: 'customRank', reason: 'no-incremental-rule' }])
    expect(Kept.pipelineOutcome(stepActive.state)).toEqual(Kept.keptValue(30))

    // Mid-step throw leaves prior persistent state untouched (never half-applied).
    shouldThrow = true
    expect(() =>
      Kept.stepPipeline(stepActive.state, [
        Kept.addedDelta('c', { id: 'c', group: 'g', price: 5, qty: 1, active: true, tag: null }),
      ]),
    ).toThrow('mid-step failure')
    shouldThrow = false
    expect(Kept.pipelineOutcome(stepActive.state)).toEqual(Kept.keptValue(30))

    // Continuation / resuming: markUnknown drops indexes and rebuilds on first read, matching live state.
    const latestRows: Array<Row> = [aNext, bNext]
    let resumable = Kept.markUnknown(stepActive.state)
    const cRow: Row = { id: 'c', group: 'g', price: 7, qty: 1, active: true, tag: null }
    latestRows.push(cRow)
    resumable = Kept.stepResumable(resumable, [Kept.addedDelta('c', cRow)])
    const read1 = Kept.readResumable(resumable, () => latestRows.map(r => [r.id, r] as const))
    expect(read1.rebuilt).toBe(true)
    expectOutcomeEqual(
      read1.outcome,
      Kept.evaluatePipeline(
        pipeline,
        latestRows.map(r => [r.id, r] as const),
      ),
    )
    const read2 = Kept.readResumable(read1.resumable, () => latestRows.map(r => [r.id, r] as const))
    expect(read2.rebuilt).toBe(false)
    expectOutcomeEqual(read2.outcome, read1.outcome)
  })

  it('instrumented test: changing one row among 1,000 reads ZERO other rows fields across filter, sort, group, sum, min, max', () => {
    const draw = prng(1000)
    const readKeys = new Set<string>()
    let tracking = false

    const wrapProxy = (row: Row): Row =>
      new Proxy(row, {
        get(target, prop, receiver) {
          if (tracking && typeof prop === 'string') readKeys.add(target.id)
          return Reflect.get(target, prop, receiver)
        },
        // A view copies a row through its descriptors where it comes in: that is a read too.
        getOwnPropertyDescriptor(target, prop) {
          if (tracking && typeof prop === 'string') readKeys.add(target.id)
          return Reflect.getOwnPropertyDescriptor(target, prop)
        },
      })

    const rows: Array<Row> = Array.from({ length: 1000 }, (_, i) =>
      wrapProxy(makeRow(`r${i}`, draw)),
    )
    const entries = rows.map(r => [r.id, r] as const)

    let fState = Kept.initOperator(
      RowList,
      Kept.filter(RowSchema, $ => $.active),
      entries,
    )
    let sState = Kept.initOperator(
      RowList,
      Kept.sort(RowSchema, [{ by: $ => $.price, direction: 'asc' }]),
      entries,
    )
    let gState = Kept.initOperator(
      RowList,
      Kept.group(
        RowSchema,
        $ => $.group,
        Kept.sum(RowSchema, $ => $.price),
      ),
      entries,
    )
    let sumState = Kept.initFold(
      Kept.sum(RowSchema, $ => Num.mul($.price, $.qty)),
      entries,
    )
    let minState = Kept.initFold(
      Kept.min(RowSchema, $ => $.price),
      entries,
    )
    let maxState = Kept.initFold(
      Kept.max(RowSchema, $ => $.price),
      entries,
    )

    // 1. Update one row (`r500`).
    const targetBefore = rows[500]!
    const targetAfter = wrapProxy({
      ...targetBefore,
      price: targetBefore.price + 7,
      qty: targetBefore.qty + 1,
    })
    const updateDelta = [Kept.updatedDelta('r500', targetBefore, targetAfter)]

    readKeys.clear()
    tracking = true
    fState = Kept.stepOperator(fState, updateDelta).state
    sState = Kept.stepOperator(sState, updateDelta).state
    gState = Kept.stepOperator(gState, updateDelta).state
    sumState = Kept.stepFold(sumState, updateDelta)
    minState = Kept.stepFold(minState, updateDelta)
    maxState = Kept.stepFold(maxState, updateDelta)
    // Reading all outcomes also reads zero other rows!
    Kept.foldOutcome(sumState)
    Kept.foldOutcome(minState)
    Kept.foldOutcome(maxState)
    tracking = false

    expect([...readKeys]).toEqual(['r500'])

    // 2. Remove the CURRENT minimum row: minState must NOT read any other row's fields!
    const currentMinKey =
      Kept.operatorEntries(sState)._tag === 'Value'
        ? String(
            (
              Kept.operatorEntries(sState) as Extract<
                Kept.KeptOutcome<ReadonlyArray<readonly [unknown, Row]>>,
                { _tag: 'Value' }
              >
            ).value[0]![0],
          )
        : 'r0'
    const minRow = rows.find(r => r.id === currentMinKey)!
    const removeMinDelta = [Kept.removedDelta(currentMinKey, minRow)]

    readKeys.clear()
    tracking = true
    minState = Kept.stepFold(minState, removeMinDelta)
    const nextMin = Kept.foldOutcome(minState)
    tracking = false

    expect(nextMin._tag).toBe('Value')
    expect([...readKeys].filter(k => k !== currentMinKey)).toEqual([])
  })

  it('classifies folds and operators and reports rescanning entries accurately', () => {
    const FloatRow = Schema.Struct({ id: Schema.String, x: Schema.Number })
    expect(Kept.classifyFold(Kept.sum(RowSchema, $ => $.price))).toEqual(
      Kept.Classification.Update({ by: 'fold-invertible' }),
    )
    expect(Kept.classifyFold(Kept.sum(FloatRow, $ => $.x))).toEqual(
      Kept.Classification.Rescan({ reason: 'float-sum-not-invertible' }),
    )
    expect(Kept.classifyFold(Kept.min(RowSchema, $ => $.price))).toEqual(
      Kept.Classification.Update({ by: 'order-index' }),
    )
    expect(Kept.classifyFold(Kept.max(RowSchema, $ => $.price))).toEqual(
      Kept.Classification.Update({ by: 'order-index' }),
    )
    expect(Kept.classifyOperator(Kept.sort(RowSchema, [{ by: $ => $.price }]))).toEqual(
      Kept.Classification.Update({ by: 'sorted-placement' }),
    )

    const report = Kept.rescanReport([
      {
        name: 'intTotal',
        kind: 'fold',
        spec: Kept.sum(RowSchema, $ => $.price),
      },
      {
        name: 'floatTotal',
        kind: 'fold',
        spec: Kept.sum(FloatRow, $ => $.x),
      },
      {
        name: 'customStep',
        kind: 'operator',
        spec: Kept.fallback({
          name: 'customStep',
          reason: 'no-incremental-rule',
          keyOf: r => r,
          compute: xs => xs,
        }),
      },
    ])
    expect(report.map(r => [r.name, r.reason])).toEqual([
      ['floatTotal', 'float-sum-not-invertible'],
      ['customStep', 'no-incremental-rule'],
    ])
  })
})
