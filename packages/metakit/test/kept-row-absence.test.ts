/**
 * What a kept pipeline stores of a row a term gives, for a field in each form that nothing takes
 * (left out, `undefined`, null) and present. A row a stage makes is stored, so it goes by the plan a
 * step's write goes by: what a term only passes on, whole or in part, keeps the form it was held in,
 * and what it builds takes the form its Schema holds. A view takes in one copy of a row and passes
 * that object on, so what a caller does to its own row later is not seen. A read outside a pipeline
 * is no write: it gives every declared field, null where there is nothing.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Path, Rec } from '../src/index.js'
import * as Kept from '../src/kept.js'
import * as Relation from '@doeixd/metakit/relation'

interface Held {
  readonly v?: number | null | undefined
}
const kinds: Readonly<Record<string, Schema.Codec<Held>>> = {
  optional: Schema.Struct({ v: Schema.optional(Schema.Int) }),
  optionalKey: Schema.Struct({ v: Schema.optionalKey(Schema.Int) }),
  'undefined or a number': Schema.Struct({ v: Schema.UndefinedOr(Schema.Int) }),
  'null or a number': Schema.Struct({ v: Schema.NullOr(Schema.Int) }),
  'optional, null or a number': Schema.Struct({ v: Schema.optional(Schema.NullOr(Schema.Int)) }),
}
const forms: Readonly<Record<string, Held>> = {
  'left out': {},
  undefined: { v: undefined },
  null: { v: null },
  present: { v: 1 },
}
const cases = Object.entries(kinds).flatMap(([kind, Part]) =>
  Object.entries(forms).flatMap(([form, part]) =>
    Schema.is(Part)(part) ? [{ kind, form, Part, part }] : [],
  ),
)

describe.each(cases)('$kind, $form', ({ Part, part }) => {
  const Row = Schema.Struct({ id: Schema.Int, on: Schema.Boolean, part: Part })
  const row = { id: 1, on: true, part }
  const rows = Schema.Array(Row)
  const entries = [['a', row] as const]
  const all = Kept.filter(Row, () => true)
  const first = (outcome: Kept.KeptOutcome<ReadonlyArray<unknown>>): unknown => {
    if (outcome._tag !== 'Value') throw new Error(`expected rows, got ${outcome._tag}`)
    expect(outcome.value).toHaveLength(1)
    return outcome.value[0]
  }

  /** What `pipeline` answers, evaluated and kept. */
  const answers = <Out>(pipeline: Kept.KeptPipeline<typeof row, ReadonlyArray<Out>>) => [
    Kept.evaluatePipeline(pipeline, entries),
    Kept.pipelineOutcome(Kept.initPipeline(pipeline, entries)),
  ]

  it('a read of the row outside a pipeline gives the field, null where there is nothing', () => {
    const env = { row }
    const at = Path.forSchema(Schema.Struct({ row: Row })).row
    expect(Expr.evaluate(at, env)).toStrictEqual({ id: 1, on: true, part: { v: part.v ?? null } })
    expect(Expr.evaluate(at.part, env)).toStrictEqual({ v: part.v ?? null })
    expect(Expr.evaluate(at.part.v, env)).toBe(part.v ?? null)
  })

  it('a filter gives the row as it was held', () => {
    for (const outcome of answers(Kept.pipe(rows, all))) expect(first(outcome)).toStrictEqual(row)
  })

  const passes = {
    'the row': Kept.map(Row, each => each),
    'the row by a choice': Kept.map(Row, each => Expr.when(each.on, { then: each, else: each })),
    'the row by the other arm': Kept.map(Row, each =>
      Expr.when(Expr.lit(false), { then: each, else: each }),
    ),
  }
  describe.each(Object.entries(passes))('a map that passes on %s', (_, pass) => {
    it.each([
      ['last', answers(Kept.pipe(rows, pass))],
      ['before a filter', answers(Kept.pipe(rows, pass, all))],
      ['before a sort', answers(Kept.pipe(rows, pass, Kept.sort(Row, [{ by: each => each.id }])))],
    ])('gives the row as it was held, %s', (_place, outcomes) => {
      for (const outcome of outcomes) expect(first(outcome)).toStrictEqual(row)
    })
  })

  it('a map to a part of the row gives the part as it was held', () => {
    const sub = Kept.map(Row, each => each.part)
    const filtered = Kept.pipe(
      rows,
      sub,
      Kept.filter(Part, () => true),
    )
    for (const outcome of [...answers(Kept.pipe(rows, sub)), ...answers(filtered)])
      expect(first(outcome)).toStrictEqual(part)
  })

  it('a record a map builds holds the part as it was held', () => {
    const Built = Schema.Struct({ n: Schema.Option(Schema.Int), part: Part })
    const build = Kept.map(Row, each => Rec.make(Built, { n: each.id, part: each.part }))
    const filtered = Kept.pipe(
      rows,
      build,
      Kept.filter(Built, () => true),
    )
    for (const outcome of [...answers(Kept.pipe(rows, build)), ...answers(filtered)])
      expect(first(outcome)).toStrictEqual({ n: Option.some(1), part })
  })

  it('a distinct value and a group key are stored as the next stage declares them', () => {
    const Field = Schema.Struct({ v: Schema.Option(Schema.Int) })
    const Rows = Schema.Struct({ v: Schema.Option(Schema.Int) })
    const held = { v: Option.fromNullishOr(part.v) }
    const from = Schema.Array(Rows)
    const one = [['a', held] as const]
    expect(
      first(
        Kept.evaluatePipeline(
          Kept.pipe(
            from,
            Kept.distinct(Rows, each => Rec.make(Field, { v: each.v })),
            Kept.filter(Field, () => true),
          ),
          one,
        ),
      ),
    ).toStrictEqual(held)
    const Group = Schema.Struct({ key: Schema.Option(Schema.Int), value: Schema.Int })
    expect(
      first(
        Kept.evaluatePipeline(
          Kept.pipe(
            from,
            Kept.group(Rows, each => each.v, Kept.count()),
            Kept.filter(Group, () => true),
          ),
          one,
        ),
      ),
    ).toStrictEqual({ key: held.v, value: 1 })
  })
})

it('a field that may not be null is left out where a map gives it null', () => {
  const Row = Schema.Struct({ v: Schema.Option(Schema.Int) })
  const Out = Schema.Struct({ v: Schema.optionalKey(Schema.Int) })
  const build = Kept.map(Row, each => Rec.make(Out, { v: each.v }))
  const entries = [['a', { v: Option.none<number>() }] as const]
  const filtered = Kept.pipe(
    Schema.Array(Row),
    build,
    Kept.filter(Out, () => true),
  )
  for (const outcome of [
    Kept.evaluatePipeline(Kept.pipe(Schema.Array(Row), build), entries),
    Kept.evaluatePipeline(filtered, entries),
  ])
    expect(outcome).toStrictEqual(Kept.keptValue([{}]))
})

class Note extends Schema.Class<Note>('Note')({ text: Schema.String }) {}
const Noted = Schema.Struct({ id: Schema.Int, note: Note })
const passing = {
  'a filter': Kept.pipe(
    Schema.Array(Noted),
    Kept.filter(Noted, () => true),
  ),
  'a map': Kept.pipe(
    Schema.Array(Noted),
    Kept.map(Noted, each => each),
  ),
  'a map before a filter': Kept.pipe(
    Schema.Array(Noted),
    Kept.map(Noted, each => each),
    Kept.filter(Noted, () => true),
  ),
}
describe.each(Object.entries(passing))('%s that passes a row on', (_, pipeline) => {
  const noted = (id: number) => ({ id, note: new Note({ text: String(id) }) })
  const valueOf = (outcome: Kept.KeptOutcome<ReadonlyArray<typeof Noted.Type>>) => {
    if (outcome._tag !== 'Value') throw new Error(`expected rows, got ${outcome._tag}`)
    return outcome.value
  }

  it('gives an instance as an instance', () => {
    const entries = [['a', noted(1)] as const]
    for (const outcome of [
      Kept.evaluatePipeline(pipeline, entries),
      Kept.pipelineOutcome(Kept.initPipeline(pipeline, entries)),
    ])
      expect(valueOf(outcome)[0]?.note).toStrictEqual(new Note({ text: '1' }))
  })

  it('gives one object from update to update, whatever the caller does to its own', () => {
    const mine = noted(1)
    const start = Kept.initPipeline(pipeline, [['a', mine]])
    const [taken] = valueOf(Kept.pipelineOutcome(start))
    mine.id = 7
    expect(taken).toStrictEqual(noted(1))
    const next = Kept.stepPipeline(start, [Kept.addedDelta('b', noted(2), 1)]).state
    const after = valueOf(Kept.pipelineOutcome(next))
    expect(after).toHaveLength(2)
    expect(after[0]).toBe(taken)
  })
})

it('a map closes a row by its Schema, also one it passes on', () => {
  const Row = Schema.Struct({ id: Schema.Int })
  const open = { id: 1, more: 2 }
  const map = Kept.map(Row, each => each)
  for (const pipeline of [
    Kept.pipe(Schema.Array(Row), map),
    Kept.pipe(
      Schema.Array(Row),
      map,
      Kept.filter(Row, () => true),
    ),
  ])
    expect(Kept.evaluatePipeline(pipeline, [['a', open]])).toStrictEqual({
      _tag: 'Value',
      value: [{ id: 1 }],
    })
})

it('takes a row another view holds as that object, without copying it again', () => {
  const Row = Schema.Struct({ id: Schema.Int, tags: Schema.Array(Schema.String) })
  const all = Kept.pipe(
    Schema.Array(Row),
    Kept.filter(Row, () => true),
  )
  const held = (row: typeof Row.Type) => {
    const out = Kept.evaluatePipeline(all, [['a', row]])
    if (out._tag !== 'Value') throw new Error('expected a row')
    return out.value[0]!
  }
  const mine = { id: 1, tags: ['a'] }
  const taken = held(mine)
  expect(taken).not.toBe(mine)
  expect(held(taken)).toBe(taken)
})

it('keeps the object it holds for a row updated to an equal one', () => {
  const Row = Schema.Struct({ id: Schema.Int })
  for (const stage of [
    Kept.filter(Row, () => true),
    Kept.map(Row, each => each),
    Kept.sort(Row, [{ by: each => each.id }]),
  ]) {
    const start = Kept.initPipeline(Kept.pipe(Schema.Array(Row), stage), [['a', { id: 1 }]])
    const held = Kept.pipelineOutcome(start)
    if (held._tag !== 'Value') throw new Error('expected a row')
    const next = Kept.stepPipeline(start, [Kept.updatedDelta('a', { id: 1 }, { id: 1 })])
    const after = Kept.pipelineOutcome(next.state)
    if (after._tag !== 'Value') throw new Error('expected a row')
    expect(after.value[0]).toBe(held.value[0])
  }
})

it('copies a row at every door an application has, and reads no getter there', () => {
  const Row = Schema.Struct({ id: Schema.Int, up: Schema.Int, n: Schema.Int })
  const ChildrenOf = Relation.define({
    name: 'Row.up',
    parent: Row,
    child: Row,
    foreignKey: row => row.up,
    parentKey: row => row.id,
  })
  const source = Schema.Array(Row)
  const keep = Kept.filter(Row, () => true)
  const sum = Kept.sum(Row, row => row.n)
  const join = Kept.join<typeof Row.Type, typeof Row.Type, Kept.KeptSumSpec<typeof Row.Type>>(
    ChildrenOf,
    sum,
  )
  let reads = 0
  const row = {
    id: 1,
    up: 1,
    get n() {
      reads++
      return 1
    },
  }
  const entries = [['a', row]] as const
  const added = [Kept.addedDelta('a', row)]
  const outcomes = [
    Kept.evaluateOperator(source, keep, entries),
    Kept.operatorOutcome(Kept.initOperator(source, keep, entries)),
    Kept.operatorOutcome(Kept.stepOperator(Kept.initOperator(source, keep, []), added).state),
    Kept.evaluateFold(sum, [row]),
    Kept.foldOutcome(Kept.initFold(sum, entries)),
    Kept.foldOutcome(Kept.stepFold(Kept.initFold(sum, []), added)),
    Kept.evaluateJoin(join, entries, entries),
    Kept.joinEntries(Kept.initJoin(join, entries, entries)),
    Kept.joinEntries(Kept.stepJoin(Kept.initJoin(join, [], []), added, added).state),
  ]
  expect(outcomes.map(outcome => outcome._tag)).toEqual(outcomes.map(() => 'Refused'))
  expect(reads).toBe(0)
})
