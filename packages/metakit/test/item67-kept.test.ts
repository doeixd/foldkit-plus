/**
 * W12 item 67 phase 0, the incremental readers: the reproductions of the
 * issues where a kept pipeline answers otherwise than fresh evaluation of the
 * expression it was extracted from (phase 6). Only #800 still disagrees.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, type Expr, Opt, Num, Ord, Path } from '@doeixd/metakit'
import * as Aggregates from '@doeixd/metakit/aggregates'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import {
  keptOutcome,
  outcomeOf,
  referenceOutcome,
  stillDisagrees,
  value,
} from './support/holdLaw.js'

describe('W12 item 67: a kept pipeline is the reference fold maintained', () => {
  it('#798: a kept countDistinct refuses for the predicate first, as the fold does', () => {
    const Row = Schema.Struct({ n: Schema.Int, x: Schema.Number })
    const p = Path.from(Schema.Struct({ xs: Schema.Array(Row) }))
    const goal = Arr.countDistinct(
      p.xs,
      r => Num.add(r.n, 1),
      r => Ord.gt(r.x, 0),
    )
    const xs = [
      { n: Number.MAX_SAFE_INTEGER, x: 1 },
      { n: 3, x: NaN },
    ]
    const pipeline = Kept.fromExpr(goal).pipeline
    const entries = xs.map((row, at) => [at, row] as const)
    const want = referenceOutcome(goal, { xs })
    expect(want).toEqual({ kind: 'refused', reason: 'non-finite' })
    expect(keptOutcome(Kept.evaluatePipeline(pipeline, entries))).toEqual(want)
    expect(keptOutcome(Kept.pipelineOutcome(Kept.initPipeline(pipeline, entries)))).toEqual(want)
  })

  it('#799: a row expression reading the source list is refused at extraction', () => {
    const p = Path.from(Schema.Struct({ xs: Schema.Array(Schema.Struct({ n: Schema.Int })) }))
    const goal = Arr.sum(p.xs, r => Num.add(r.n, Arr.count(p.xs)))
    expect(referenceOutcome(goal, { xs: [{ n: 1 }, { n: 2 }] })).toEqual(value(7))
    expect(() => Kept.fromExpr(goal)).toThrow('outside the row')
  })

  it('checks each keep and the fold predicate for a source read, including ancestors', () => {
    const Row = Schema.Struct({ n: Schema.Int })
    const { xs } = Path.from(Schema.Struct({ xs: Schema.Array(Row) }))
    const least = Arr.min(xs, row => row.n)
    const first = Arr.keep(xs, row => Ord.gt(row.n, least))
    const last = Arr.keep(first, () => true)
    const { bucket } = Path.from(
      Schema.Struct({ bucket: Schema.Struct({ xs: Schema.Array(Row) }) }),
    )
    const goals: ReadonlyArray<Expr.Expr<never, unknown>> = [
      first,
      Arr.count(last),
      Arr.sum(last, row => row.n),
      Arr.count(xs, row => Ord.gt(row.n, least)),
      Arr.any(bucket.xs, () => Opt.isSome(bucket)),
    ]
    for (const goal of goals) {
      expect(() => Kept.fromExpr(goal)).toThrow('outside the row')
    }
  })

  it('keeps a nested fold on a row beside fixed outer values', () => {
    const Row = Schema.Struct({ items: Schema.Array(Schema.Int) })
    const p = Path.from(Schema.Struct({ xs: Schema.Array(Row), xsLimit: Schema.Int }))
    const goal = Arr.sum(p.xs, r =>
      Num.add(
        Arr.sum(r.items, n => n),
        p.xsLimit,
      ),
    )
    const a = { items: [2, 3] }
    const b = { items: [7] }
    const before = { xs: [a], xsLimit: 5 }
    const start = Kept.initPipeline(Kept.fromExpr(goal).pipeline, [['a', a]], before)
    const after = Kept.stepPipeline(start, [Kept.addedDelta('b', b)])
    const expected = referenceOutcome(goal, { ...before, xs: [a, b] })
    expect(expected).toEqual(value(22))
    expect(keptOutcome(Kept.pipelineOutcome(after.state))).toEqual(expected)
  })

  it('#800: a kept sum runs the supplied operation implementations in its rows', () => {
    const twice = Operation.define({
      id: 'app.twice',
      version: 1,
      args: [Schema.Number],
      returns: Schema.Number,
      nulls: 'strict',
    })
    const foreign = Operation.implementations(
      'memory',
      Operation.implement(twice, n => n * 2),
    )
    const p = Path.from(Schema.Struct({ xs: Schema.Array(Schema.Struct({ n: Schema.Int })) }))
    const goal = Arr.sum(p.xs, r => twice(r.n))
    const row = { n: 2 }
    const want = referenceOutcome(goal, { xs: [row] }, { foreign })
    expect(want).toEqual(value(4))
    const pipeline = Kept.fromExpr(goal, { implementations: foreign }).pipeline
    stillDisagrees(
      800,
      want,
      keptOutcome(Kept.pipelineOutcome(Kept.initPipeline(pipeline, [['a', row]]))),
    )
  })

  it('#806: deltas of an update before a removal keep the untouched rows in order', () => {
    const Row = Schema.Struct({ id: Schema.Int, n: Schema.Int })
    const L = Arr.keyed(Row, r => r.id)
    const before = Keyed.make(L, [
      { id: 1, n: 0 },
      { id: 2, n: 0 },
      { id: 3, n: 0 },
    ])
    const writes = [
      { kind: 'keyed-field', path: ['xs'], key: { field: 'id', value: 3 }, field: 'n', value: 7 },
      { kind: 'keyed-remove', path: ['xs'], key: { field: 'id', value: 1 } },
    ] as const
    const after = Machine.applyObserved({ xs: before }, writes).xs
    expect(Keyed.toArray(after).map(r => r.id)).toEqual([2, 3])
    const deltas = Kept.deltasFromObserved(['xs'], before, after, writes)
    const order = Kept.applyDeltas(before, deltas)
      .toArray()
      .map(r => r.id)
    expect(order.join()).toBe('2,3')
  })

  it('#706 (fixed): an aggregate evaluates as the kernel fold does on a refusing row and NaN', () => {
    const Row = Schema.Struct({ a: Schema.NullOr(Schema.Int), f: Schema.NullOr(Schema.Number) })
    const $ = Path.from(Schema.Struct({ rows: Schema.Array(Row) }))
    const rows = [
      { a: Number.MAX_SAFE_INTEGER, f: 3 },
      { a: 1, f: Number.NaN },
    ]
    /** `evaluate`'s outcome, an `Option` read as its value or null; a thrown `Refusal` is a refusal. */
    const evaluated = (aggregate: Aggregates.Aggregate<typeof Row.Type>) => {
      try {
        const answer: unknown = Aggregates.evaluate(aggregate, rows)
        return outcomeOf(Option.isOption(answer) ? Option.getOrNull(answer) : answer)
      } catch (refusal) {
        return outcomeOf(refusal)
      }
    }
    const any = referenceOutcome(
      Arr.any($.rows, r => Ord.gt(Num.add(r.a, r.a), 0)),
      { rows },
    )
    expect(any).toEqual(value(true))
    expect(evaluated(Aggregates.any(Row, r => Ord.gt(Num.add(r.a, r.a), 0)))).toEqual(any)
    const min = referenceOutcome(
      Arr.min($.rows, r => r.f),
      { rows },
    )
    expect(min).toEqual({ kind: 'refused', reason: 'non-finite' })
    expect(evaluated(Aggregates.min(Row, r => r.f))).toEqual(min)
  })
})
