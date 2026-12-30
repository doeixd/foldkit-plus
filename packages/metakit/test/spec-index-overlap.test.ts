import { Transition } from '@doeixd/metakit'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { holdWritten, placeUnder, readWhole } from './spec/held.js'
import { specStep } from './spec/step.js'

const either = Schema.NullOr(Schema.Option(Schema.Int))
const wide = Schema.Record(Schema.String, either)
const narrow = Schema.Record(Schema.TemplateLiteral(['p', Schema.String]), Schema.Null)

it.each([null, 7])(
  'preserves an unmatched entry written directly but drops it on replacement (%s)',
  value => {
    const row = Schema.Record(
      Schema.TemplateLiteral(['p', Schema.String]),
      Schema.Option(Schema.Int),
    )
    expect(holdWritten(placeUnder([row.ast], 'other'), value)).toStrictEqual(
      Result.succeed(Option.some(value)),
    )
    expect(holdWritten([row.ast], { pin: value, other: value })).toStrictEqual(
      Result.succeed(Option.some({ pin: Option.fromNullishOr(value) })),
    )
  },
)

it.each([
  { name: 'wide first', indices: [wide, narrow] as const },
  { name: 'narrow first', indices: [narrow, wide] as const },
])('uses the forms common to one key ($name)', ({ indices }) => {
  const row = Schema.StructWithRest(Schema.Struct({ pin: either, fixed: Schema.Null }), indices)
  const given = { pin: null, fixed: null, plain: null, other: null }
  const stored = { ...given, other: Option.none() }
  expect(holdWritten([row.ast], given)).toStrictEqual(Result.succeed(Option.some(stored)))
  expect(Schema.is(row)(stored)).toBe(true)
  expect(readWhole([row.ast], stored)).toStrictEqual(Result.succeed(given))
  expect(holdWritten(placeUnder([row.ast], 'pin'), null)).toStrictEqual(
    Result.succeed(Option.some(null)),
  )
})

it('keeps the alternatives of separate union members distinct', () => {
  const row = Schema.Union([Schema.Struct({ pin: Schema.Null }), Schema.Struct({ pin: either })])
  expect(holdWritten(placeUnder([row.ast], 'pin'), null)).toStrictEqual(
    Result.succeed(Option.some(Option.none())),
  )
})

const checked = Schema.NullOr(Schema.Int).check(
  Schema.makeFilter(value => {
    if (value === null) throw new Error('filter cannot decide')
    return true
  }),
)

it('ranks a throwing check behind omission and held undefined', () => {
  const row = Schema.Struct({
    omit: Schema.optionalKey(checked),
    keep: Schema.UndefinedOr(checked),
  })
  expect(holdWritten([row.ast], { omit: null, keep: null })).toStrictEqual(
    Result.succeed(Option.some({ keep: undefined })),
  )
})

const record = Schema.Struct({ n: checked })

it('reports the field whose check threw first even when the input reverses its keys', () => {
  const throwing = (name: string) =>
    Schema.Int.check(
      Schema.makeFilter(() => {
        throw new Error(name)
      }),
    )
  const input = Schema.Struct({ z: throwing('z'), a: throwing('a') })
  const check = Transition.contract({ state: record, input }).implement({ apply: () => [] })
  expect(specStep(check, { n: 1 }, { a: 1, z: 1 }, {})).toMatchObject({
    failure: {
      _tag: 'Unreadable',
      stage: 'Input',
      at: [{ _tag: 'Field', name: 'z' }],
      thrown: new Error('z'),
    },
  })
})

it('locates a throwing index parameter without running it through a boolean guard', () => {
  const fault = new Error('cannot select key')
  const key = Schema.String.check(
    Schema.makeFilter(name => {
      if (name === 'bad') throw fault
      return name !== 'ignored'
    }),
  )
  const input = Schema.Struct({ bag: Schema.Record(key, Schema.Int) })
  const check = Transition.contract({ state: record, input }).implement({ apply: () => [] })
  const given = { bag: { ignored: 1, good: 2, bad: 3 } }
  expect(specStep(check, { n: 1 }, given, {})).toMatchObject({
    failure: {
      _tag: 'Unreadable',
      stage: 'Input',
      at: [
        { _tag: 'Field', name: 'bag' },
        { _tag: 'Key', key: 'bad' },
      ],
      thrown: fault,
    },
  })
})

const write = Transition.contract({ state: record, input: record }).implement({
  apply: ({ state }) => [Transition.set(state.n, null)],
})

it.each([
  { stage: 'Input', state: { n: null }, input: { n: null } },
  { stage: 'State', state: { n: null }, input: { n: 1 } },
  { stage: 'Written', state: { n: 1 }, input: { n: 1 } },
])('a required value whose filter throws refuses at $stage', ({ stage, state, input }) => {
  expect(specStep(write, state, input, {})).toMatchObject({
    failure: {
      _tag: 'Unreadable',
      stage,
      at: [{ _tag: 'Field', name: 'n' }],
      thrown: new Error('filter cannot decide'),
    },
  })
})
