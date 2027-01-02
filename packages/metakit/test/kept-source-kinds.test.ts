/**
 * Every kind of list a kept value may declare as its source, crossed with fields a copy rebuilds
 * only from their declaration (a class, a `Date`, a set, an `Option`, a map), through every
 * entrance that reads the source. Only a final extracted selection observes the logical rows of the expression.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { Arr, Expr, Num, Ord, Path } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'

class P extends Schema.Class<P>('P')({ x: Schema.Int }) {}

const Full = Schema.Struct({
  id: Text.wellFormed,
  tenant: Text.wellFormed,
  n: Schema.Int,
  p: P,
  d: Schema.Date,
  s: Schema.ReadonlySet(Schema.Int),
  o: Schema.Option(Schema.Int),
  m: Schema.ReadonlyMap(Schema.String, Schema.Int),
})
type Full = typeof Full.Type
const Other = Schema.Struct({ id: Schema.String, n: Schema.Int, other: Schema.String })

const row = (n: number): Full => ({
  id: `k${n}`,
  tenant: 't',
  n,
  p: new P({ x: n }),
  d: new Date(n),
  s: new Set([n]),
  o: n > 9 ? Option.some(n) : Option.none(),
  m: new Map([['a', n]]),
})

const ById = Arr.keyed(Full, each => each.id)
const ByBoth = Arr.keyed(
  Full,
  Key.by(each => [each.tenant, each.n]),
)

/** Ties are broken by the source's key: ids as text, a `Key.by` key part by part. */
const byText = [10, 9]
const byParts = [9, 10]
const keyOf = {
  id: (each: Full): unknown => each.id,
  parts: (each: Full): unknown =>
    (Keyed.make(ByBoth, [each]) as any).structured.rowKey(each) as unknown,
}

const sources: ReadonlyArray<readonly [string, any, 'id' | 'parts']> = [
  ['a plain array', Schema.Array(Full), 'id'],
  ['a list keyed by one field', ById, 'id'],
  ['a list keyed by a composite key', ByBoth, 'parts'],
  ['an array under a check', Schema.Array(Full).check(Schema.isMaxLength(8)), 'id'],
  ['a composite-keyed list under a check', ByBoth.check(Schema.isMaxLength(8) as never), 'parts'],
  ['a tuple and rest', Schema.TupleWithRest(Schema.Tuple([Full]), [Other]), 'id'],
  ['a union of two arrays', Schema.Union([Schema.Array(Full), Schema.Array(Other)]), 'id'],
  ['a union of an array and a keyed list', Schema.Union([Schema.Array(Full), ById]), 'id'],
]

const valueOf = (outcome: any) => {
  if (outcome._tag !== 'Value') {
    throw new Error(`${outcome._tag}: ${outcome.refusal?.detail ?? outcome.reason}`)
  }
  return outcome.value
}

const pipelines = (source: any) => ({
  filter: Kept.pipe(source, Kept.filter(Full, () => true as never) as never) as any,
  sort: Kept.pipe(source, Kept.sort(Full, [{ by: r => r.tenant }]) as never) as any,
  sum: Kept.pipeFold(
    Kept.pipe(source, Kept.filter(Full, () => true as never) as never) as any,
    Kept.sum(Full, r => r.n) as never,
  ) as any,
})

/** A pipeline over rows 9 and 10, evaluated, started, and stepped by one more row. */
const asksPipelines = (
  of: ReturnType<typeof pipelines>,
  key: 'id' | 'parts',
  observed: (n: number) => unknown = row,
) => {
  const entry = (n: number) => [keyOf[key](row(n)), row(n)] as const
  const given = [entry(9), entry(10)]
  const rowsOf = (ns: ReadonlyArray<number>) => ns.map(row)

  expect(valueOf(Kept.evaluatePipeline(of.filter, given))).toStrictEqual([9, 10].map(observed))
  expect(valueOf(Kept.evaluatePipeline(of.sort, given))).toEqual(
    rowsOf(key === 'id' ? byText : byParts),
  )
  expect(valueOf(Kept.evaluatePipeline(of.sum, given))).toBe(19)

  const added = [Kept.addedDelta(keyOf[key](row(11)), row(11))]
  const stepped = (pipeline: any) =>
    valueOf(
      Kept.pipelineOutcome(
        Kept.stepPipeline(Kept.initPipeline(pipeline, given) as any, added as never).state,
      ),
    )
  expect(stepped(of.filter)).toStrictEqual([9, 10, 11].map(observed))
  expect(stepped(of.sort)).toEqual(rowsOf(key === 'id' ? [10, 11, 9] : [9, 10, 11]))
  expect(stepped(of.sum)).toBe(30)
}

describe('a kept value over each kind of source', () => {
  it('a terminal keep has the logical row type of its expression', () => {
    const Rows = Schema.Array(Full)
    const { xs } = Path.from(Schema.Struct({ xs: Rows }))
    const goal = Arr.keep(xs, r => Ord.gt(r.n, 0))
    const result = Expr.evalResult(goal, { xs: [row(9), row(10)] })
    if (Result.isFailure(result)) throw result.failure
    if (result.success === null) throw new Error('expected a concrete list')
    const pipeline = Kept.fromExpr(goal).pipeline
    const out = Kept.evaluatePipeline(pipeline, [
      ['a', row(9)],
      ['b', row(10)],
    ])
    if (out._tag !== 'Value') throw new Error('expected the kept rows')
    expectTypeOf(out.value).toEqualTypeOf(result.success)
    expectTypeOf(out.value[0]!.o).toEqualTypeOf<number | null>()
    expectTypeOf(out.value[0]!.s).toEqualTypeOf<ReadonlyArray<number>>()
    expect(out.value).toStrictEqual(result.success)
    expect(out.value[0]!.p).not.toBeInstanceOf(P)
    expect(out.value[0]!.o).toBeNull()
    expect(out.value[1]!.o).toBe(10)
    expect(out.value[0]!.s).toStrictEqual([9])
  })

  it.each(sources)('%s: pipelines answer its rows', (_, source, key) => {
    asksPipelines(pipelines(source), key)
  })

  it.each(sources)('%s: the operators answer its rows', (_, source, key) => {
    const given = [9, 10].map(n => [keyOf[key](row(n)), row(n)] as const)
    const sort = Kept.sort(Full, [{ by: r => r.tenant }])
    const rowsOf = (entries: any) => entries.map(([, each]: any) => each)
    const expected = (key === 'id' ? byText : byParts).map(row)
    expect(rowsOf(valueOf(Kept.evaluateOperator(source, sort as never, given as never)))).toEqual(
      expected,
    )
    const state = Kept.initOperator(source, sort as never, given as never) as any
    expect(rowsOf(valueOf(Kept.operatorEntries(state)))).toEqual(expected)
  })

  for (const [name, list, key] of [
    ['a list keyed by one field', ById, 'id'],
    ['a list keyed by a composite key', ByBoth, 'parts'],
    ['a nullable composite-keyed list', Schema.NullOr(ByBoth), 'parts'],
    ['an optional composite-keyed list', Schema.optional(ByBoth), 'parts'],
    ['a nullable array', Schema.NullOr(Schema.Array(Full)), 'id'],
  ] as const)
    it(`${name}, read from a path: pipelines answer its rows`, () => {
      const State = Schema.Struct({ rows: list as any })
      const read = () =>
        Kept.fromExpr(Arr.keep((Path.from(State) as any).rows, (r: any) => Ord.gt(r.n, 0)) as any)
          .pipeline as any
      const { operators, source } = read()
      const rebuilt = { source }
      const over = (op: unknown) => ({ ...read(), operators: [...operators, op] })
      asksPipelines(
        {
          filter: read(),
          sort: over(Kept.sort(Full, [{ by: r => r.tenant }])),
          sum: {
            ...read(),
            ...rebuilt,
            _tag: 'FoldPipeline',
            fold: Kept.sum(Full, r => Num.add(r.n, 0)),
          },
        },
        key,
        n => ({ ...row(n), o: n > 9 ? n : null, p: { x: n }, s: [n] }),
      )
    })

  it('takes a union of an array and a keyed list through the public types', () => {
    const source = Schema.Union([Schema.Array(Full), ById])
    const all = Kept.filter(Full, () => true)
    const sorted = Kept.pipe(source, all, Kept.sort(Full, [{ by: r => r.tenant }]))
    const total = Kept.pipeFold(
      Kept.pipe(source, all),
      Kept.sum(Full, r => r.n),
    )
    const given: ReadonlyArray<readonly [string, Full]> = [
      ['k9', row(9)],
      ['k10', row(10)],
    ]
    expect(Kept.evaluatePipeline(sorted, given)).toEqual(Kept.keptValue([row(10), row(9)]))
    expect(Kept.evaluatePipeline(total, given)).toEqual(Kept.keptValue(19))
    expect(Kept.evaluateOperator(source, all, given)).toEqual(Kept.keptValue(given))
    const state = Kept.initOperator(source, all, given)
    expect(Kept.operatorEntries(state)).toEqual(Kept.keptValue(given))
  })

  it('takes a list with no position, which holds no row', () => {
    const none = Schema.Tuple([])
    const all = Kept.filter(Schema.Never, () => true)
    const pipeline = Kept.pipe(none, all)
    expect(Kept.evaluatePipeline(pipeline, [])).toEqual(Kept.keptValue([]))
    expect(Kept.evaluateOperator(none, all, [])).toEqual(Kept.keptValue([]))
    expect(Kept.operatorEntries(Kept.initOperator(none, all, []))).toEqual(Kept.keptValue([]))
  })

  const mixed = () => Schema.Union([ByBoth as any, Schema.Array(Full)])
  const apart = /one of several lists/
  it('refuses a union whose lists order their keys apart, where the source is declared', () => {
    const filter = Kept.filter(Full, () => true as never)
    expect(() => Kept.pipe(mixed() as any, filter as never)).toThrow(apart)
    expect(() => Kept.evaluateOperator(mixed() as any, filter as never, [])).toThrow(apart)
    expect(() => Kept.initOperator(mixed() as any, filter as never, [])).toThrow(apart)
    const State = Schema.Struct({ rows: mixed() })
    expect(() =>
      Kept.fromExpr(Arr.keep((Path.from(State) as any).rows, (r: any) => Ord.gt(r.n, 0)) as any),
    ).toThrow()
  })

  it('refuses a source that declares no list of rows', () => {
    expect(() =>
      Kept.pipe(Schema.Unknown as any, Kept.filter(Full, () => true as never) as never),
    ).toThrow(/no list of rows/)
  })
})
