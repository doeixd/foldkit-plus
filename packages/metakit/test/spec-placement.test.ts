import { Path, Rec, Transition } from '@doeixd/metakit'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { holdWritten, readWhole } from './spec/held.js'
import { evaluate } from './spec/evaluate.js'
import { specStep } from './support/specStep.js'

const state = Schema.Struct({ n: Schema.NullOr(Schema.Int) })
const input = Schema.Struct({})
const base = Transition.contract({ state, input })

it('a declared emit places absent fields at a fresh destination, an ordinary one reads them', () => {
  const optional = Schema.optionalKey(Schema.NullOr(Schema.Int))
  const Detail = Schema.Struct({ omitted: optional, explicit: optional })
  const Sent = Schema.TaggedStruct('Sent', {
    detail: Detail,
    note: Schema.optionalKey(Schema.Int),
    at: Schema.UndefinedOr(Schema.Int),
    slot: Schema.Option(Schema.Int),
  })
  const detail = Rec.make(Detail, { explicit: null })
  const body = {
    apply: () => [],
    emits: () => [Transition.emit('Sent', { detail, at: null, note: null, slot: null })],
  }
  const ordinary = base.implement(body)
  const declared = base.emits(Sent).implement(body)
  const start = { n: null }
  const raw = {
    _tag: 'Sent',
    detail: { explicit: null, omitted: null },
    at: null,
    note: null,
    slot: null,
  }
  const placed = { _tag: 'Sent', detail: { explicit: null }, at: undefined, slot: Option.none() }
  expect(Result.getOrThrow(specStep(ordinary, start, {}, {})).emitted).toStrictEqual([raw])
  expect(Result.getOrThrow(specStep(declared, start, {}, {})).emitted).toStrictEqual([placed])
  expect(Result.getOrThrow(Transition.step(declared, start, {})).emitted).toStrictEqual([placed])
})

it('a declared record that fails its check refuses before an unwritable child', () => {
  const parent = Schema.Struct({ child: Schema.NullOr(Schema.Struct({ n: Schema.Int })) })
  const checked = Transition.contract({ state: parent, input })
    .emits(Schema.TaggedStruct('Sent', { at: Schema.Int.check(Schema.isGreaterThan(0)) }))
    .implement({
      apply: ({ state }) => [Transition.set(state.child.n, 1)],
      emits: () => [Transition.emit('Sent', { at: 0 })],
    })
  const start = { child: null }
  const expected = { _tag: 'Evaluation', refusal: { reason: 'ill-typed', at: 'emit' } }
  expect(specStep(checked, start, {}, {})).toMatchObject({ failure: expected })
  expect(Transition.step(checked, start, {})).toMatchObject({
    failure: { why: expected },
  })
})

it('an array places a new row, a tuple updates the previous position', () => {
  const field = Schema.optionalKey(Schema.NullOr(Schema.Int))
  const row = Schema.Struct({ n: field, option: Schema.Option(Schema.Int) })
  const before = Option.some([{ option: Option.some(1) }])
  const written = [{ n: null, option: null }]
  expect(holdWritten([Schema.Array(row).ast], written, before)).toStrictEqual(
    Result.succeed(Option.some([{ n: null, option: Option.none() }])),
  )
  expect(holdWritten([Schema.Tuple([row]).ast], written, before)).toStrictEqual(
    Result.succeed(Option.some([{ option: Option.none() }])),
  )
  expect(
    holdWritten([Schema.Array(Schema.Struct({ n: Schema.Int })).ast], written, before),
  ).toEqual(Result.fail('no absence'))
})

it('a member that declares a matching indexed key keeps it and drops a foreign key', () => {
  const narrow = Schema.Struct({ id: Schema.Int })
  const wide = Schema.StructWithRest(narrow, [
    Schema.Record(Schema.TemplateLiteral(['label_', Schema.String]), Schema.String),
  ])
  expect(
    holdWritten([Schema.Union([narrow, wide]).ast], { id: 1, label_a: 'A', other: 'B' }),
  ).toStrictEqual(Result.succeed(Option.some({ id: 1, label_a: 'A' })))
})

it('a filtered null is placed as spelled before checking the record', () => {
  const nullable = Schema.NullOr(Schema.Int).check(Schema.makeFilter(n => n !== null))
  const row = Schema.Struct({ n: Schema.optionalKey(nullable), other: Schema.Option(Schema.Int) })
  for (const schema of [row, Schema.NullOr(row), Schema.UndefinedOr(row)]) {
    const written = holdWritten([schema.ast], { n: null, other: null })
    const stored = Option.getOrThrow(Result.getOrThrow(written))
    expect(stored).toStrictEqual({ n: null, other: Option.none() })
    expect(Schema.is(schema)(stored)).toBe(false)
  }
})

it('only the fixed prefix keeps a predecessor in a tuple with rest and suffix', () => {
  const field = Schema.NullOr(Schema.UndefinedOr(Schema.Int))
  const tuple = Schema.TupleWithRest(Schema.Tuple([field]), [field, field])
  const start = { values: [undefined, undefined, undefined] } as const
  const given = [null, null, null]
  const stored = [undefined, null, null]
  expect(holdWritten([tuple.ast], given, Option.some(start.values))).toStrictEqual(
    Result.succeed(Option.some(stored)),
  )
  const step = Transition.make({
    state: Schema.Struct({ values: tuple }),
    input,
    apply: ({ state }) => [Transition.set(state.values, [null, null, null])],
  })
  expect(Result.getOrThrow(Transition.step(step, start, {})).state).toStrictEqual({
    values: stored,
  })
})

it('a held undefined survives repair while a given undefined omits an optional key', () => {
  const row = Schema.Struct({ k: Schema.optional(Schema.Int), n: Schema.Int })
  const place = [Schema.Array(row).ast]
  const source = [{ k: undefined, n: -0 }]
  const read = Result.getOrThrow(readWhole(place, source))
  expect(holdWritten(place, read, Option.some(source))).toStrictEqual(
    Result.succeed(Option.some([{ k: undefined, n: 0 }])),
  )
  expect(holdWritten(place, source)).toStrictEqual(Result.succeed(Option.some([{ n: 0 }])))
})

it('a whole read passes on a stored Some(null) rather than choosing a new absence', () => {
  const place = [Schema.Struct({ n: Schema.Option(Schema.NullOr(Schema.Int)) }).ast]
  const source = { n: Option.some(null) }
  const read = Result.getOrThrow(readWhole(place, source))
  expect(holdWritten(place, read, Option.some(source))).toStrictEqual(
    Result.succeed(Option.some(source)),
  )
})

it('a constructor omission cannot give a later union member more supplied keys', () => {
  const n = Schema.NullOr(Schema.Int)
  const optional = Schema.Struct({ id: Schema.Int, n: Schema.optionalKey(n) })
  const required = Schema.Struct({ id: Schema.Int, n })
  const built = Rec.make(optional, { id: 1 })
  const value = Result.getOrThrow(evaluate(Path.nodeOf(built), input, {}))
  expect(value).toEqual({ id: 1, n: null })
  expect(holdWritten([Schema.Union([optional, required]).ast], value)).toStrictEqual(
    Result.succeed(Option.some({ id: 1 })),
  )
})
