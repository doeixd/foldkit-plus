import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Node, Ord, Rec } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'
import { entriesOfTable } from '../src/keptPositions.js'
import { Fixture, generate, type Env } from './support/generate.js'
import { keptView } from './support/keptView.js'

// W12 item 1's law, its three clauses held after every change of generated
// traces: (1) initialising establishes the kept state; (2) the kept state,
// auxiliary indexes included, equals the state initialised afresh from the
// final rows; (3) the change an operator gives, applied to its last output, is
// its new output. And the law under composition: pipelines three operators
// deep, drawn from W1's generator, keep it.

const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

type Entries<Row> = ReadonlyArray<readonly [unknown, Row]>

/** A trace step over rows keyed by `id`: insert, remove, replace or move one row. */
const traceStep = <Row extends { readonly id: string }>(
  rows: ReadonlyArray<Row>,
  draw: (below: number) => number,
  fresh: (id: string) => Row,
  step: number,
): Array<Row> => {
  const next = rows.slice()
  const action = draw(4)
  if (action === 0 && next.length > 0) next.splice(draw(next.length), 1)
  else if (action === 1 && next.length > 1) {
    const [moved] = next.splice(draw(next.length), 1)
    next.splice(draw(next.length + 1), 0, moved!)
  } else if (action === 2 && next.length > 0) {
    const at = draw(next.length)
    next[at] = fresh(next[at]!.id)
  } else next.splice(draw(next.length + 1), 0, fresh(`n${step}`))
  return next
}

/**
 * One commit of one to four trace steps, so a commit may move one row and add,
 * remove or replace others: the change an operator gives must then be ordered
 * against the rows the same commit moved.
 */
const traceCommit = <Row extends { readonly id: string }>(
  rows: ReadonlyArray<Row>,
  draw: (below: number) => number,
  fresh: (id: string) => Row,
  commit: number,
): Array<Row> => {
  let next = rows.slice()
  const steps = 1 + draw(4)
  for (let j = 0; j < steps; j++) next = traceStep(next, draw, fresh, commit * 4 + j)
  return next
}

const deltasBetween = <Row>(before: Entries<Row>, after: Entries<Row>) =>
  Kept.diffTables(Kept.tableFromEntries('id', before), Kept.tableFromEntries('id', after))

/** Holds clauses 2 and 3 for one operator and the kept-equals-evaluated law after one step. */
const holdsOperator = <S extends Kept.SourceList, Out>(
  source: S,
  op: Kept.CollectionOp<Kept.RowOf<S>, Out>,
  state: Kept.OperatorState<Kept.RowOf<S>, Out>,
  deltas: ReadonlyArray<Kept.RowDelta<Kept.RowOf<S>, unknown>>,
  after: Entries<Kept.RowOf<S>>,
): {
  readonly state: Kept.OperatorState<Kept.RowOf<S>, Out>
  readonly checkedDeltas: boolean
} => {
  const before = Kept.operatorEntries(state)
  const stepped = Kept.stepOperator(state, deltas)
  const now = Kept.operatorEntries(stepped.state)
  expect(now).toEqual(Kept.evaluateOperator(source, op, after))
  expect(keptView(stepped.state)).toEqual(keptView(Kept.initOperator(source, op, after)))
  if (before._tag !== 'Value' || now._tag !== 'Value')
    return { state: stepped.state, checkedDeltas: false }
  const shadow = Kept.applyDeltas(Kept.tableFromEntries('id', before.value), stepped.deltas)
  expect(entriesOfTable(shadow)).toEqual(now.value)
  return { state: stepped.state, checkedDeltas: true }
}

const evaluates = (expr: Expr.Expr<Env, unknown>, env: Env): unknown => {
  try {
    return Expr.eval(expr, env)
  } catch (error) {
    if (Node.isRefusal(error)) return error
    throw error
  }
}

const numeric = (
  expr: Expr.Expr<Env, unknown>,
  envs: ReadonlyArray<Env>,
): expr is Expr.Expr<Env, number | null> =>
  envs.every(env => {
    const value = evaluates(expr, env)
    return value === null || typeof value === 'number' || Node.isRefusal(value)
  }) && envs.some(env => typeof evaluates(expr, env) === 'number')

/** The fingerprints of each law's drawn rows, and what each half of the operator law met. */
const PINS = {
  operator: 3524676530,
  fold: 4033945454,
  halves: [
    { refused: 546, checked: 1246 },
    { refused: 576, checked: 1219 },
  ],
}

describe("item 1's law over operators drawn from W1's generator", () => {
  const generated = generate(1201, 160)
  const envs = generated.map(g => g.env)
  const predicates = generated.flatMap(g => (g.judged._tag === 'Some' ? [g.judged.value] : []))
  const numerics = generated.map(g => g.expr).filter(e => numeric(e, envs.slice(0, 24)))
  const anything = generated.map(g => g.expr)
  type Row = Env & { readonly id: string }
  const Row = Schema.Struct({ ...Fixture.fields, id: Schema.String })
  const RowList = Schema.Array(Row)
  const rowOf =
    (draw: (below: number) => number) =>
    (id: string): Row => ({
      ...envs[draw(envs.length)]!,
      id,
    })

  it('draws enough of each kind', () => {
    expect(predicates.length).toBeGreaterThan(20)
    expect(numerics.length).toBeGreaterThan(20)
  })

  // The operator and fold laws each run as two tests, so that one test's time stays inside its limit.
  // Their cases are drawn first, from one stream a law, so a half holds the cases it did in one test.
  const HALVES: ReadonlyArray<readonly [number, number]> = [
    [0, 12],
    [12, 24],
  ]

  const operatorCases = () => {
    const draw = prng(101)
    const fresh = rowOf(draw)
    return Array.from({ length: 24 }, () => {
      const ops: ReadonlyArray<Kept.CollectionOp<Row, unknown>> = [
        Kept.filter(Row, () => predicates[draw(predicates.length)]!),
        Kept.map(Row, () => anything[draw(anything.length)]!),
        Kept.sort(Row, [{ by: () => numerics[draw(numerics.length)]!, direction: 'desc' }], {
          limit: 1 + draw(6),
        }),
        Kept.group(Row, () => numerics[draw(numerics.length)]!, Kept.count()),
        Kept.group(Row, () => predicates[draw(predicates.length)]!),
        Kept.distinct(Row, () => anything[draw(anything.length)]!),
      ]
      return { ops, ...traces(draw, fresh) }
    })
  }

  const foldCases = () => {
    const draw = prng(102)
    const fresh = rowOf(draw)
    return Array.from({ length: 24 }, () => {
      const value = () => numerics[draw(numerics.length)]!
      const test = () => predicates[draw(predicates.length)]!
      const folds: ReadonlyArray<Kept.FoldSpec<Row, unknown>> = [
        Kept.sum(Row, value, test),
        Kept.count(Row, test),
        Kept.min(Row, value),
        Kept.max(Row, value, test),
        Kept.every(Row, test),
        Kept.any(Row, test),
      ]
      return { folds, ...traces(draw, fresh) }
    })
  }

  /** 30 rows and the 25 commits made of them. */
  const traces = (draw: (below: number) => number, fresh: (id: string) => Row) => {
    const first: Array<Row> = Array.from({ length: 30 }, (_, i) => fresh(`r${i}`))
    let rows = first
    const commits = Array.from({ length: 25 }, (_, step) => {
      rows = traceCommit(rows, draw, fresh, step)
      return rows
    })
    return { first, commits }
  }

  /** A fingerprint of the rows of every commit of `cases`, in order. */
  const fingerprint = (
    cases: ReadonlyArray<{ readonly commits: ReadonlyArray<ReadonlyArray<Row>> }>,
  ) => {
    let print = 0x811c9dc5
    for (const { commits } of cases)
      for (const rows of commits) {
        const text = JSON.stringify(rows)
        for (let i = 0; i < text.length; i++)
          print = Math.imul(print ^ text.charCodeAt(i), 0x01000193) >>> 0
      }
    return print
  }

  it('runs each case of a law in one half, and draws the cases the pins were taken from', () => {
    const run = HALVES.flatMap(([from, to]) =>
      Array.from({ length: to - from }, (_, i) => from + i),
    )
    expect(run).toStrictEqual(Array.from({ length: 24 }, (_, n) => n))
    expect([operatorCases(), foldCases()].map(cases => cases.length)).toStrictEqual([24, 24])
    expect(fingerprint(operatorCases())).toBe(PINS.operator)
    expect(fingerprint(foldCases())).toBe(PINS.fold)
  })

  it.each([0, 1])(
    'keeps each operator: kept equals evaluated, kept state equals a fresh one, and its change gives its output (half %i)',
    half => {
      let refused = 0
      let checked = 0
      for (const { ops, first, commits } of operatorCases().slice(...HALVES[half]!)) {
        let rows = first
        let states = ops.map(op =>
          Kept.initOperator(
            RowList,
            op,
            rows.map(r => [r.id, r] as const),
          ),
        )
        for (const next of commits) {
          const before = rows.map(r => [r.id, r] as const)
          const after = next.map(r => [r.id, r] as const)
          const deltas = deltasBetween(before, after)
          rows = next
          states = states.map((state, i) => {
            const held = holdsOperator(RowList, ops[i]!, state, deltas, after)
            if (held.checkedDeltas) checked++
            if (Kept.operatorEntries(held.state)._tag === 'Refused') refused++
            return held.state
          })
        }
      }
      expect({ refused, checked }).toStrictEqual(PINS.halves[half])
    },
    60_000,
  )

  it.each([0, 1])(
    'keeps each fold: kept equals evaluated and kept state equals a fresh one (half %i)',
    half => {
      let checked = 0
      for (const { folds, first, commits } of foldCases().slice(...HALVES[half]!)) {
        let rows = first
        let states = folds.map(f =>
          Kept.initFold(
            f,
            rows.map(r => [r.id, r] as const),
          ),
        )
        for (const next of commits) {
          const deltas = deltasBetween(
            rows.map(r => [r.id, r] as const),
            next.map(r => [r.id, r] as const),
          )
          rows = next
          const after = rows.map(r => [r.id, r] as const)
          states = states.map((state, i) => {
            const stepped = Kept.stepFold(state, deltas)
            expect(Kept.foldOutcome(stepped)).toEqual(Kept.evaluateFold(folds[i]!, rows))
            expect(keptView(stepped)).toEqual(keptView(Kept.initFold(folds[i]!, after)))
            checked++
            return stepped
          })
        }
      }
      // 12 cases, 25 commits each, 6 folds.
      expect(checked).toBe(1800)
    },
    60_000,
  )

  it('keeps pipelines three operators deep (the law under composition)', () => {
    const draw = prng(103)
    const fresh = rowOf(draw)
    let pipelineChanges = 0
    for (let n = 0; n < 30; n++) {
      const first = Kept.filter(Row, () => predicates[draw(predicates.length)]!)
      const second = Kept.sort(Row, [{ by: () => numerics[draw(numerics.length)]! }], {
        limit: 3 + draw(12),
      })
      const third =
        draw(2) === 0
          ? Kept.distinct(Row, () => anything[draw(anything.length)]!)
          : Kept.group(Row, () => numerics[draw(numerics.length)]!)
      const pipeline: Kept.KeptPipeline<Row, unknown> =
        draw(2) === 0
          ? Kept.pipe(RowList, first, second, third)
          : Kept.pipeFold(
              Kept.pipe(
                RowList,
                first,
                Kept.filter(Row, () => predicates[draw(predicates.length)]!),
                second,
              ),
              Kept.sum(Row, () => numerics[draw(numerics.length)]!),
            )
      let rows: Array<Row> = Array.from({ length: 30 }, (_, i) => fresh(`r${i}`))
      let state = Kept.initPipeline(
        pipeline,
        rows.map(r => [r.id, r] as const),
      )
      for (let step = 0; step < 25; step++) {
        const next = traceCommit(rows, draw, fresh, step)
        const deltas = deltasBetween(
          rows.map(r => [r.id, r] as const),
          next.map(r => [r.id, r] as const),
        )
        rows = next
        const after = rows.map(r => [r.id, r] as const)
        const stepped = Kept.stepPipeline(state, deltas)
        const before = state
        state = stepped.state
        expect(Kept.pipelineOutcome(state)).toEqual(Kept.evaluatePipeline(pipeline, after))
        expect(keptView(state)).toEqual(keptView(Kept.initPipeline(pipeline, after)))
        // Clause 3 for a collection pipeline: its last stage's change gives its new output.
        const last = (s: typeof state) => Kept.operatorEntries(s.stages[s.stages.length - 1]!)
        const was = last(before)
        const now = last(state)
        if (
          pipeline._tag === 'CollectionPipeline' &&
          Kept.pipelineOutcome(before)._tag === 'Value' &&
          Kept.pipelineOutcome(state)._tag === 'Value' &&
          was._tag === 'Value' &&
          now._tag === 'Value'
        ) {
          const shadow = Kept.applyDeltas(Kept.tableFromEntries('id', was.value), stepped.deltas)
          expect(entriesOfTable(shadow)).toEqual(now.value)
          pipelineChanges++
        }
      }
    }
    expect(pipelineChanges).toBeGreaterThan(100)
  }, 60_000)
})

describe("item 1's law over a list keyed by Key.by (row 202 B)", () => {
  const Line = Schema.Struct({
    tenant: Text.wellFormed,
    bin: Schema.Int,
    qty: Schema.Int,
    sku: Text.wellFormed,
  })
  type Line = typeof Line.Type
  const lines = Arr.keyed(
    Line,
    Key.by(each => [each.tenant, each.bin]),
  )
  const order = Key.order(Schema.Tuple([Text.wellFormed, Schema.Int]))
  const byKey = (x: Line, y: Line) => order([x.tenant, x.bin], [y.tenant, y.bin])

  it('orders every output as Key.order and the values, never the encoded text', () => {
    const draw = prng(202)
    const tenants = ['a', 'ab', 'Z'] as const
    const ops = {
      kept: Kept.filter(Line, $ => Ord.gt($.qty, 0)),
      sorted: Kept.sort(Line, [{ by: $ => $.qty }]),
      bySku: Kept.group(Line, $ => $.sku),
      bins: Kept.distinct(Line, $ => $.bin),
    } as const
    let rows: Array<Line> = []
    let table = Keyed.make(lines, [])
    let states = {
      kept: Kept.initOperator(lines, ops.kept, []),
      sorted: Kept.initOperator(lines, ops.sorted, []),
      bySku: Kept.initOperator(lines, ops.bySku, []),
      bins: Kept.initOperator(lines, ops.bins, []),
    }
    for (let step = 0; step < 200; step++) {
      const next = rows.slice()
      const action = draw(4)
      if (action === 0 && next.length > 0) next.splice(draw(next.length), 1)
      else if (action === 1 && next.length > 0) {
        const at = draw(next.length)
        next[at] = { ...next[at]!, qty: draw(3), sku: `s${draw(12)}` }
      } else {
        const line = {
          tenant: tenants[draw(3)]!,
          bin: draw(30) - 12,
          qty: draw(3),
          sku: `s${draw(12)}`,
        }
        if (!next.some(each => each.tenant === line.tenant && each.bin === line.bin)) {
          next.splice(draw(next.length + 1), 0, line)
        }
      }
      const after = Keyed.make(lines, next)
      const deltas = Kept.diffTables(table, after)
      // The list's entries keyed by their encoded key, as a kept collection receives them.
      const afterEntries = Kept.diffTables(Keyed.make(lines, []), after).flatMap(d =>
        d._tag === 'Added' ? [[d.key, d.row] as const] : [],
      )
      table = after
      rows = next
      states = {
        kept: holdsOperator(lines, ops.kept, states.kept, deltas, afterEntries).state,
        sorted: holdsOperator(lines, ops.sorted, states.sorted, deltas, afterEntries).state,
        bySku: holdsOperator(lines, ops.bySku, states.bySku, deltas, afterEntries).state,
        bins: holdsOperator(lines, ops.bins, states.bins, deltas, afterEntries).state,
      }
      const value = <A>(outcome: Kept.KeptOutcome<A>): A => {
        if (outcome._tag !== 'Value') throw new Error(outcome._tag)
        return outcome.value
      }
      // A filter keeps source order; a sort ties by Key.order; groups and distinct values go by value.
      expect(value(Kept.operatorOutcome(states.kept))).toEqual(rows.filter(r => r.qty !== 0))
      expect(value(Kept.operatorOutcome(states.sorted))).toEqual(
        [...rows].sort((x, y) => x.qty - y.qty || byKey(x, y)),
      )
      expect(value(Kept.operatorOutcome(states.bySku)).map(g => g.key)).toEqual(
        [...new Set(rows.map(r => r.sku))].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)),
      )
      expect(value(Kept.operatorOutcome(states.bins))).toEqual(
        [...new Set(rows.map(r => r.bin))].sort((x, y) => x - y),
      )
    }
  })

  // Row 218: the pipeline carries its source list's Schema, and a sort reads the order
  // of the keys that reach it from there, after any operator that keeps or makes keys.
  it('keeps a sort after every operator a key passes through, equal to a recompute and to the declared order', () => {
    const Qty = Schema.Struct({ qty: Schema.Int, sku: Text.wellFormed })
    const Place = Schema.Struct({ tenant: Text.wellFormed, bin: Schema.Int })
    const Count = Schema.Struct({ key: Text.wellFormed, value: Schema.Int })
    const pipelines = {
      sorted: Kept.pipe(lines, Kept.sort(Line, [{ by: $ => $.qty }])),
      firstFive: Kept.pipe(
        lines,
        Kept.filter(Line, $ => Ord.gt($.qty, 0)),
        Kept.sort(Line, [{ by: $ => $.qty, direction: 'desc' }], { limit: 5 }),
      ),
      // The map drops the key's fields: the sort reads the key itself, not the row.
      mapped: Kept.pipe(
        lines,
        Kept.map(Line, $ => Rec.make(Qty, { qty: $.qty, sku: $.sku })),
        Kept.sort(Qty, [{ by: $ => $.qty }]),
      ),
      places: Kept.pipe(
        lines,
        Kept.distinct(Line, $ => Rec.make(Place, { tenant: $.tenant, bin: $.bin })),
        Kept.sort(Place, [{ by: $ => $.tenant }]),
      ),
      counts: Kept.pipe(
        lines,
        Kept.group(Line, $ => $.sku, Kept.count()),
        Kept.sort(Count, [{ by: $ => $.value, direction: 'desc' }]),
      ),
    } as const
    const byText = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0)
    const expected = (rows: ReadonlyArray<Line>) => ({
      sorted: [...rows].sort((x, y) => x.qty - y.qty || byKey(x, y)),
      firstFive: rows
        .filter(r => r.qty > 0)
        .sort((x, y) => y.qty - x.qty || byKey(x, y))
        .slice(0, 5),
      mapped: [...rows]
        .sort((x, y) => x.qty - y.qty || byKey(x, y))
        .map(r => ({ qty: r.qty, sku: r.sku })),
      places: [...rows]
        .sort((x, y) => byText(x.tenant, y.tenant) || x.bin - y.bin)
        .map(r => ({ tenant: r.tenant, bin: r.bin })),
      counts: [...new Set(rows.map(r => r.sku))]
        .map(sku => ({ key: sku, value: rows.filter(r => r.sku === sku).length }))
        .sort((x, y) => y.value - x.value || byText(x.key, y.key)),
    })
    const draw = prng(218)
    const tenants = ['a', 'ab', 'Z'] as const
    let rows: Array<Line> = []
    let table = Keyed.make(lines, [])
    let states = {
      sorted: Kept.initPipeline(pipelines.sorted, []),
      firstFive: Kept.initPipeline(pipelines.firstFive, []),
      mapped: Kept.initPipeline(pipelines.mapped, []),
      places: Kept.initPipeline(pipelines.places, []),
      counts: Kept.initPipeline(pipelines.counts, []),
    }
    let ties = 0
    for (let step = 0; step < 200; step++) {
      const next = rows.slice()
      const action = draw(4)
      if (action === 0 && next.length > 0) next.splice(draw(next.length), 1)
      else if (action === 1 && next.length > 0) {
        const at = draw(next.length)
        next[at] = { ...next[at]!, qty: draw(3), sku: `s${draw(4)}` }
      } else {
        // Negative and multi-digit bins, where the encoded text's order is not the key's.
        const line = {
          tenant: tenants[draw(3)]!,
          bin: draw(30) - 12,
          qty: draw(3),
          sku: `s${draw(4)}`,
        }
        if (!next.some(each => each.tenant === line.tenant && each.bin === line.bin)) {
          next.splice(draw(next.length + 1), 0, line)
        }
      }
      const after = Keyed.make(lines, next)
      const deltas = Kept.diffTables(table, after)
      const afterEntries = Kept.diffTables(Keyed.make(lines, []), after).flatMap(d =>
        d._tag === 'Added' ? [[d.key, d.row] as const] : [],
      )
      table = after
      rows = next
      states = {
        sorted: Kept.stepPipeline(states.sorted, deltas).state,
        firstFive: Kept.stepPipeline(states.firstFive, deltas).state,
        mapped: Kept.stepPipeline(states.mapped, deltas).state,
        places: Kept.stepPipeline(states.places, deltas).state,
        counts: Kept.stepPipeline(states.counts, deltas).state,
      }
      const wanted = expected(rows)
      const holds = <Out>(
        pipeline: Kept.KeptPipeline<Line, ReadonlyArray<Out>>,
        state: Kept.PipelineState<Line, ReadonlyArray<Out>>,
        want: ReadonlyArray<Out>,
      ) => {
        const outcome = Kept.pipelineOutcome(state)
        expect(outcome).toEqual(Kept.evaluatePipeline(pipeline, afterEntries))
        expect(keptView(state)).toEqual(keptView(Kept.initPipeline(pipeline, afterEntries)))
        expect(outcome).toEqual(Kept.keptValue(want))
      }
      holds(pipelines.sorted, states.sorted, wanted.sorted)
      holds(pipelines.firstFive, states.firstFive, wanted.firstFive)
      holds(pipelines.mapped, states.mapped, wanted.mapped)
      holds(pipelines.places, states.places, wanted.places)
      holds(pipelines.counts, states.counts, wanted.counts)
      ties += wanted.sorted.filter((r, i) => i > 0 && wanted.sorted[i - 1]!.qty === r.qty).length
    }
    expect(ties).toBeGreaterThan(500)
  }, 60_000)
})

describe('a move that renumbers its neighbours', () => {
  // A move inserts the row where the list has no room left, so the rows around it are
  // numbered again; the row's old place must be read before that, or its move is lost.
  it('gives each move from where the row was, over a long trace of moves', () => {
    const Item = Schema.Struct({ id: Schema.String, n: Schema.Int, tag: Schema.String })
    type Item = typeof Item.Type
    const draw = prng(128)
    const fresh = (id: string): Item => ({ id, n: draw(10), tag: `g${draw(3)}` })
    const ops: ReadonlyArray<Kept.CollectionOp<Item, unknown>> = [
      Kept.filter(Item, $ => Ord.gt($.n, 2)),
      Kept.map(Item, $ => $.n),
      Kept.group(Item, $ => $.tag, Kept.count()),
    ]
    let rows = Array.from({ length: 40 }, (_, i) => fresh(`r${i}`))
    const Items = Schema.Array(Item)
    let states = ops.map(op =>
      Kept.initOperator(
        Items,
        op,
        rows.map(r => [r.id, r] as const),
      ),
    )
    for (let step = 0; step < 1500; step++) {
      const next = traceStep(rows, draw, fresh, step)
      const before = rows.map(r => [r.id, r] as const)
      const after = next.map(r => [r.id, r] as const)
      const deltas = deltasBetween(before, after)
      rows = next
      states = states.map((state, i) => holdsOperator(Items, ops[i]!, state, deltas, after).state)
    }
  }, 60_000)
})

describe("item 1's law for a join over a generated trace", () => {
  it('keeps the join state equal to a fresh one after every commit, cross terms included', () => {
    const Parent = Schema.Struct({ id: Schema.String, region: Schema.Int, team: Schema.Int })
    type Parent = typeof Parent.Type
    const Child = Schema.Struct({
      id: Schema.String,
      region: Schema.Int,
      team: Schema.Int,
      score: Schema.Int,
    })
    type Child = typeof Child.Type
    const Members = Relation.define({
      name: 'Child.team',
      parent: Parent,
      child: Child,
      foreignKey: c => [c.region, c.team],
      parentKey: p => [p.region, p.team],
    })
    const draw = prng(707)
    const parentOf = (id: string): Parent => ({ id, region: draw(2), team: draw(3) })
    const childOf = (id: string): Child => ({ id, region: draw(2), team: draw(3), score: draw(50) })
    const entries = <R extends { readonly id: string }>(rows: ReadonlyArray<R>) =>
      rows.map(r => [r.id, r] as const)
    const holds = <Out>(op: Kept.JoinOp<Parent, Child, Out>): void => {
      let parents = Array.from({ length: 8 }, (_, i) => parentOf(`p${i}`))
      let children = Array.from({ length: 30 }, (_, i) => childOf(`c${i}`))
      let state = Kept.initJoin(op, entries(parents), entries(children))
      for (let step = 0; step < 150; step++) {
        const nextParents = draw(2) === 0 ? traceCommit(parents, draw, parentOf, step) : parents
        const nextChildren = traceCommit(children, draw, childOf, step)
        const parentDeltas = deltasBetween(entries(parents), entries(nextParents))
        const stepped = Kept.stepJoin(
          state,
          parentDeltas,
          deltasBetween(entries(children), entries(nextChildren)),
        )
        const before = Kept.joinEntries(state)
        parents = nextParents
        children = nextChildren
        state = stepped.state
        const now = Kept.joinEntries(state)
        expect(now).toEqual(Kept.evaluateJoin(op, entries(parents), entries(children)))
        expect(keptView(state)).toEqual(
          keptView(Kept.initJoin(op, entries(parents), entries(children))),
        )
        if (before._tag === 'Value' && now._tag === 'Value') {
          const shadow = Kept.applyDeltas(Kept.tableFromEntries('id', before.value), stepped.deltas)
          expect(entriesOfTable(shadow)).toEqual(now.value)
          if (parentDeltas.length > 1) severalParentChanges++
        }
      }
    }
    let severalParentChanges = 0
    holds(Kept.join<Parent, Child>(Members))
    holds(
      Kept.join<Parent, Child, Kept.KeptMinSpec<Child>>(
        Members,
        Kept.min(Child, $ => $.score),
      ),
    )
    expect(severalParentChanges).toBeGreaterThan(50)
  }, 60_000)

  it('orders its change when one commit moves a parent and adds another', () => {
    // Soundness pass 2026-12-12, H1: [A, B, C] becomes [C, D, A, B] in one commit.
    const Parent = Schema.Struct({ id: Schema.String })
    const Child = Schema.Struct({ id: Schema.String, parentId: Schema.String })
    const Rel = Relation.define({
      name: 'Child.parent',
      parent: Parent,
      child: Child,
      foreignKey: c => c.parentId,
    })
    const op = Kept.join<typeof Parent.Type, typeof Child.Type>(Rel)
    const entries = (ids: ReadonlyArray<string>) => ids.map(id => [id, { id }] as const)
    const cases = [
      // As `diffTables` gives it: C moves up, D is added after it.
      {
        before: ['A', 'B', 'C'],
        deltas: deltasBetween(entries(['A', 'B', 'C']), entries(['C', 'D', 'A', 'B'])),
        after: ['C', 'D', 'A', 'B'],
      },
      // A row moved down from before the place another row is added at.
      {
        before: ['X', 'A', 'B'],
        deltas: [Kept.movedDelta('X', 0, 2, { id: 'X' }), Kept.addedDelta('Y', { id: 'Y' }, 1)],
        after: ['A', 'Y', 'B', 'X'],
      },
    ]
    for (const { before, deltas, after } of cases) {
      const state = Kept.initJoin(op, entries(before), [])
      const stepped = Kept.stepJoin(state, deltas, [])
      const was = Kept.joinEntries(state)
      if (was._tag !== 'Value') throw new Error(was._tag)
      const shadow = Kept.applyDeltas(Kept.tableFromEntries('id', was.value), stepped.deltas)
      expect(entriesOfTable(shadow).map(([key, out]) => [key, out.parent.id])).toEqual(
        after.map(id => [id, id]),
      )
    }
  })
})
