/**
 * W12 item 67 phase 0, the incremental readers: the reproductions of the
 * issues where a kept pipeline answers otherwise than fresh evaluation of the
 * expression it was extracted from (phase 6).
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, type Expr, Opt, Num, Ord, Path } from '@doeixd/metakit'
import * as Aggregates from '@doeixd/metakit/aggregates'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import { keptOutcome, outcomeOf, referenceOutcome, value } from './support/holdLaw.js'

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

  it('an observed keep emits logical rows and deltas while an ordinary filter retains storage', () => {
    const Row = Schema.Struct({
      x: Schema.Option(Schema.Number),
      note: Schema.optionalKey(Schema.String),
    })
    const List = Schema.Array(Row)
    const { xs } = Path.from(Schema.Struct({ xs: List }))
    const goal = Arr.keep(xs, () => true)
    const stage = Kept.fromExpr(goal).pipeline
    const first = { x: Option.none<number>() }
    const after = { x: Option.some(3), note: '\ud800' }
    const entries = [['a', first]] as const
    const before = Kept.initPipeline(stage, entries)
    expect(keptOutcome(Kept.pipelineOutcome(before))).toEqual(
      referenceOutcome(goal, { xs: [first] }),
    )
    const step = Kept.stepPipeline(before, [Kept.updatedChange('a', after)])
    expect(keptOutcome(Kept.pipelineOutcome(step.state))).toEqual(
      referenceOutcome(goal, { xs: [after] }),
    )
    expect(step.deltas).toEqual([
      {
        _tag: 'Updated',
        key: 'a',
        before: { x: null, note: null },
        after: { x: 3, note: '\ufffd' },
      },
    ])
    expect(step.recomputed).toEqual([])
    expect(Kept.classifyOperator(stage.operators.at(-1)!)).toEqual({
      _tag: 'Update',
      by: 'row-local-map',
    })
    expect(
      Kept.evaluatePipeline(
        Kept.pipe(
          List,
          Kept.filter(Row, () => true),
        ),
        entries,
      ),
    ).toEqual(Kept.keptValue([first]))
  })

  it('a plain count observes the survivors; a body reads just the positions it takes', () => {
    const Row = Schema.Struct({ id: Schema.Number, payload: Schema.Unknown })
    const Env = Schema.Struct({ xs: Schema.Array(Row) })
    const { xs } = Path.from(Env)
    const goal = Arr.keep(xs, () => true)
    const env = { xs: [{ id: 1, payload: { '\ud800': 0, '\ufffd': 1 } }] }
    const entries = [['a', env.xs[0]!]] as const
    const probes: ReadonlyArray<Expr.Expr<typeof Env.Type, unknown>> = [
      goal,
      Arr.count(goal),
      Arr.count(goal, () => true),
      Arr.count(Arr.keep(goal, () => false)),
      Arr.count(xs),
    ]
    for (const test of probes) {
      const pipeline = Kept.fromExpr(test).pipeline
      const want = referenceOutcome(test, env)
      expect(keptOutcome(Kept.evaluatePipeline(pipeline, entries))).toEqual(want)
      expect(keptOutcome(Kept.pipelineOutcome(Kept.initPipeline(pipeline, entries)))).toEqual(want)
    }
  })

  it('a list union reads by the branch the first keep selected and can change a surviving row', () => {
    const A = Schema.Struct({ id: Schema.Number, x: Schema.Unknown })
    const B = Schema.Struct({ id: Schema.Number, x: Schema.Option(Schema.Number) })
    const Env = Schema.Struct({ xs: Schema.Union([Schema.Array(A), Schema.Array(B)]) })
    const { xs } = Path.from(Env)
    const first = Arr.keep(xs, () => true)
    const goal = Arr.keep(first, r => Ord.gt(r.id, 1))
    const a = { id: 1, x: 's' }
    const b = { id: 2, x: Option.some(3) }
    const entries = [
      ['a', a],
      ['b', b],
    ] as const
    const pipeline = Kept.fromExpr(goal).pipeline
    const before = Kept.initPipeline(pipeline, entries)
    const want = referenceOutcome(goal, { xs: [a, b] })
    expect(keptOutcome(Kept.pipelineOutcome(before))).toEqual(want)
    expect(keptOutcome(Kept.evaluatePipeline(pipeline, entries))).toEqual(want)
    expect(Kept.classifyOperator(pipeline.operators.at(-1)!)).toEqual({
      _tag: 'Rescan',
      reason: 'no-incremental-rule',
    })
    const step = Kept.stepPipeline(before, [Kept.removedChange('a')])
    expect(keptOutcome(Kept.pipelineOutcome(step.state))).toEqual(
      referenceOutcome(goal, { xs: [b] }),
    )
    expect(step.deltas).toEqual([{ _tag: 'Updated', key: 'b', before: b, after: { id: 2, x: 3 } }])
    expect(step.recomputed.map(x => x.name)).toEqual(['Arr.keep'])
  })

  it('a copied observation cannot change how an extracted list is read', () => {
    const Row = Schema.Struct({ id: Schema.Number, x: Schema.Option(Schema.Int) })
    const { xs } = Path.from(Schema.Struct({ xs: Schema.Tuple([Row, Row]) }))
    const pipeline = Kept.fromExpr(Arr.keep(xs, () => true)).pipeline
    const stage = pipeline.operators.at(-1)!
    if (stage._tag !== 'Read' || stage.plan.kind !== 'list')
      throw new Error('expected a list declaration')
    expect(Object.isFrozen(stage)).toBe(true)
    expect(Object.isFrozen(stage.plan)).toBe(true)
    expect(Object.isFrozen(stage.source)).toBe(true)
    let calls = 0
    const forged = {
      ...pipeline,
      operators: [
        {
          ...stage,
          get plan() {
            calls++
            return stage.plan
          },
        },
      ],
    }
    // @ts-expect-error A copy has no authenticated list declaration.
    expect(() => Kept.initPipeline(forged, [])).toThrow('kept list read')
    expect(calls).toBe(0)
  })

  it('a positional selection keeps separate host keys for repeated row references', () => {
    const Row = Schema.Struct({ id: Schema.Number, x: Schema.Option(Schema.Number) })
    const { xs } = Path.from(Schema.Struct({ xs: Schema.Tuple([Row, Row, Row]) }))
    const goal = Arr.keep(xs, r => Ord.gt(r.id, 1))
    const pipeline = Kept.fromExpr(goal).pipeline
    const a = { id: 1, x: Option.none<number>() }
    const b = { id: 2, x: Option.some(4) }
    const entries = [
      ['skip', a],
      [NaN, b],
      [-0, b],
    ] as const
    const before = Kept.initPipeline(pipeline, entries)
    const step = Kept.stepPipeline(before, [Kept.updatedChange(NaN, a)])
    expect(step.deltas).toEqual([{ _tag: 'Removed', key: NaN, row: { id: 2, x: 4 }, at: 0 }])
    expect(keptOutcome(Kept.pipelineOutcome(step.state))).toEqual(
      referenceOutcome(goal, { xs: [a, a, b] }),
    )
  })
  it('an extracted selection moves only declared fields to a differently held fold input', () => {
    const Row = Schema.Struct({ n: Schema.Option(Schema.Number), extra: Schema.String })
    const Into = Schema.Struct({ n: Schema.UndefinedOr(Schema.Number) })
    const { xs } = Path.from(Schema.Struct({ xs: Schema.Array(Row) }))
    const { pipeline } = Kept.fromExpr(Arr.keep(xs, () => true))
    if (pipeline._tag !== 'CollectionPipeline') throw new Error('expected a selection')
    const p = Kept.pipeFold(
      pipeline,
      Kept.sum(Into, r => r.n),
    )
    const entries = [
      ['a', { n: Option.some(2), extra: 'hidden' }],
      ['b', { n: Option.none<number>(), extra: 'hidden' }],
    ] as const
    const state = Kept.initPipeline(p, entries)
    expect(Kept.operatorEntries(state.stages.at(-1)!)).toStrictEqual(
      Kept.keptValue([
        ['a', { n: 2 }],
        ['b', { n: undefined }],
      ]),
    )
    expect(Kept.pipelineOutcome(state)).toEqual(Kept.keptValue(2))
    expect(Kept.evaluatePipeline(p, entries)).toEqual(Kept.keptValue(2))
  })

  it('a consumed selection still refuses an ambiguous list before the next predicate', () => {
    const make = () => Schema.Array(Schema.Struct({ id: Schema.Number, payload: Schema.Unknown }))
    const { xs } = Path.from(Schema.Struct({ xs: Schema.Union([make(), make()]) }))
    const first = Arr.keep(xs, () => true)
    const later = Arr.keep(first, r => Ord.gt(r.id, 1))
    const goal = Arr.count(later, () => true)
    const env = {
      xs: [
        { id: 1, payload: { '\ud800': 0, '\ufffd': 1 } },
        { id: 2, payload: 3 },
      ],
    }
    const entries = env.xs.map(r => [r.id, r] as const)
    const want = referenceOutcome(goal, env)
    expect(want).toEqual({ kind: 'refused', reason: 'unsupported' })
    const pipeline = Kept.fromExpr(goal).pipeline
    expect(keptOutcome(Kept.evaluatePipeline(pipeline, entries))).toEqual(want)
    const state = Kept.initPipeline(pipeline, entries)
    expect(keptOutcome(Kept.pipelineOutcome(state))).toEqual(want)
    expect(Kept.pipelineOutcome(Kept.stepPipeline(state, [Kept.removedChange(1)]).state)).toEqual(
      Kept.keptValue(1),
    )
  })

  it('#800: extracted predicates and projections share their operation table at every step', () => {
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
    const Row = Schema.Struct({ n: Schema.Int })
    const Env = Schema.Struct({ xs: Schema.Array(Row) })
    const { xs } = Path.from(Env)
    const goal = Arr.sum(xs, r => twice(r.n))
    const selected = Arr.keep(xs, r => Ord.gt(twice(r.n), 3))
    const goals: ReadonlyArray<Expr.Expr<typeof Env.Type, unknown>> = [
      goal,
      Arr.count(xs, r => Ord.gt(twice(r.n), 3)),
      Arr.count(selected),
      Arr.sum(selected, r => twice(r.n)),
      Arr.min(xs, r => twice(r.n)),
      Arr.max(xs, r => twice(r.n)),
      Arr.countDistinct(xs, r => twice(r.n)),
      Arr.the(
        xs,
        r => twice(r.n),
        r => Ord.gt(twice(r.n), 3),
      ),
      Arr.any(xs, r => Ord.gt(twice(r.n), 3)),
      Arr.every(xs, r => Ord.gt(twice(r.n), 3)),
    ]
    const a = { n: 2 }
    const b = { n: 1 }
    expect(referenceOutcome(goal, { xs: [a] }, { foreign })).toEqual(value(4))
    expect(keptOutcome(Kept.evaluatePipeline(Kept.fromExpr(goal).pipeline, [['a', a]]))).toEqual({
      kind: 'refused',
      reason: 'unsupported',
    })
    for (const term of goals) {
      const { pipeline } = Kept.fromExpr(term, { implementations: foreign })
      let state = Kept.initPipeline(pipeline, [['a', a]])
      const check = (entries: ReadonlyArray<readonly [string, typeof Row.Type]>) => {
        const want = referenceOutcome(term, { xs: entries.map(([, row]) => row) }, { foreign })
        expect(keptOutcome(Kept.evaluatePipeline(pipeline, entries))).toEqual(want)
        expect(keptOutcome(Kept.pipelineOutcome(state))).toEqual(want)
        expect(
          keptOutcome(Kept.readResumable(Kept.markUnknown(state), () => entries).outcome),
        ).toEqual(want)
      }
      check([['a', a]])
      state = Kept.stepPipeline(state, [Kept.updatedChange('a', b)]).state
      check([['a', b]])
      state = Kept.stepPipeline(state, [Kept.addedDelta('b', a)]).state
      check([
        ['a', b],
        ['b', a],
      ])
    }

    const { pipeline } = Kept.fromExpr(Arr.count(selected), { implementations: foreign })
    const stage = pipeline.operators[0]!
    if (stage._tag !== 'Filter') throw new Error('expected an extracted filter')
    let reads = 0
    const declared = Kept.filter(Row, () => true)
    for (const source of [stage, declared]) {
      const predicate = source.predicate
      const copies: ReadonlyArray<object> = [
        { ...predicate },
        Object.create(predicate),
        new Proxy(predicate, {
          get() {
            reads++
            throw new Error('read proxy')
          },
        }),
        {
          ...predicate,
          get binder() {
            reads++
            return predicate.binder
          },
          get implementations() {
            reads++
            return foreign
          },
        },
      ]
      for (const copy of copies) {
        const forged = { ...pipeline, operators: [{ ...stage, predicate: copy }] }
        // @ts-expect-error Only JavaScript callers can supply copied terms.
        expect(() => Kept.evaluatePipeline(forged, [['a', a]])).toThrow('kept row term')
        // @ts-expect-error Initialization has the same obligation as replay.
        expect(() => Kept.initPipeline(forged, [['a', a]])).toThrow('kept row term')
      }
    }
    expect(reads).toBe(0)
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
