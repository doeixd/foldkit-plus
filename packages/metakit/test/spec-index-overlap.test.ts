import { Path, Transition } from '@doeixd/metakit'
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

it.each([Schema.Unknown, Schema.Any])(
  'an unconstrained index adds no storage alternative to a named Option %#',
  open => {
    const row = Schema.StructWithRest(Schema.Struct({ a: Schema.Option(Schema.Int) }), [
      Schema.Record(Schema.String, open),
    ])
    const start = { a: Option.some(2) }
    const change = Transition.make({
      state: row,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, 1)],
    })
    const expected = { a: Option.some(1) }
    expect(readWhole([row.ast], start)).toStrictEqual(Result.succeed({ a: 2 }))
    expect(holdWritten([row.ast], { a: 1 })).toStrictEqual(Result.succeed(Option.some(expected)))
    expect(Result.getOrThrow(specStep(change, start, {}, {})).state).toStrictEqual(expected)
    expect(Result.getOrThrow(Transition.step(change, start, {})).state).toStrictEqual(expected)
  },
)

it('keeps the alternatives of separate union members distinct', () => {
  const row = Schema.Union([Schema.Struct({ pin: Schema.Null }), Schema.Struct({ pin: either })])
  expect(holdWritten(placeUnder([row.ast], 'pin'), null)).toStrictEqual(
    Result.succeed(Option.some(Option.none())),
  )
})

const filterFault = new Error('filter cannot decide')
const checked = Schema.NullOr(Schema.Int).check(
  Schema.makeFilter(value => {
    if (value === null) throw filterFault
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

const defect = (
  spec: ReturnType<typeof specStep>,
  native: Result.Result<unknown, Transition.Refused>,
  stage: string,
  fault: Error,
  at: ReadonlyArray<{ _tag: 'Field'; name: string }> = [],
) => {
  const why = { _tag: 'Unreadable', stage, at }
  expect(native).toMatchObject({
    failure: { why: { ...why, kind: `a value whose check threw (${fault})` } },
  })
  const failure = Result.getOrThrow(Result.flip(spec))
  expect(failure).toMatchObject(why)
  if (failure._tag !== 'Unreadable') throw new Error('expected an unreadable value')
  expect(failure.thrown).toBe(fault)
}

it('keeps the first filter defect in Schema order without replaying the check', () => {
  const calls: Error[] = []
  const first = new Error('z')
  const throwing = (fault: Error) =>
    Schema.Int.check(
      Schema.makeFilter(() => {
        calls.push(fault)
        throw fault
      }),
    )
  const input = Schema.Struct({ z: throwing(first), a: throwing(new Error('a')) })
  const check = Transition.contract({ state: record, input }).implement({ apply: () => [] })
  const given = { a: 1, z: 1 }
  const spec = specStep(check, { n: 1 }, given, {})
  expect(calls).toEqual([first])
  defect(spec, Transition.step(check, { n: 1 }, given), 'Input', first)
})

const keyFault = new Error('cannot select key')
const valueFault = new Error('cannot check value')
const key = Schema.String.check(
  Schema.makeFilter(name => {
    if (name === 'bad') throw keyFault
    return name !== 'ignored'
  }),
)
const throwingValue = Schema.Int.check(
  Schema.makeFilter(() => {
    throw valueFault
  }),
)

it.each([
  {
    bag: Schema.Record(key, throwingValue),
    given: { ignored: 1, good: 2, bad: 3 },
    label: 'later key before earlier value',
    fault: keyFault,
  },
  {
    bag: Schema.Record(key, throwingValue),
    given: { ignored: 1, good: 2 },
    label: 'selected value after ignored key',
    fault: valueFault,
  },
  {
    bag: Schema.Record(Schema.Number, throwingValue),
    given: { 3: 1 },
    label: 'numeric index',
    fault: valueFault,
  },
  {
    bag: Schema.StructWithRest(Schema.Struct({}), [
      Schema.Record(Schema.String, throwingValue),
      Schema.Record(key, Schema.Int),
    ]),
    given: { good: 1, bad: 2 },
    label: 'earlier signature before later key',
    fault: valueFault,
  },
])(
  'selects all keys before checking values within each signature ($label)',
  ({ bag, given, fault }) => {
    const input = Schema.Struct({ bag })
    const check = Transition.contract({ state: record, input }).implement({ apply: () => [] })
    defect(
      specStep(check, { n: 1 }, { bag: given }, {}),
      Transition.step(check, { n: 1 }, { bag: given }),
      'Input',
      fault,
    )
  },
)

it('uses the same numeric index for placement and whole checks', () => {
  const bag = Schema.Record(Schema.Number, Schema.Option(Schema.Int))
  expect(holdWritten([bag.ast], { 3: 1, ignored: 2 })).toStrictEqual(
    Result.succeed(Option.some({ 3: Option.some(1) })),
  )
})

const write = Transition.contract({ state: record, input: record }).implement({
  apply: ({ state }) => [Transition.set(state.n, null)],
})
const outer = Schema.Struct({ child: Schema.Struct({ n: Schema.NullOr(Schema.Int) }) })
const lifted = Transition.lift(Path.from(outer).child, write)

it('reports a supplied defect at its root before checking the state', () => {
  const change = Transition.make({
    state: record,
    input: Schema.Struct({}),
    supplied: record.fields,
    apply: () => [],
  })
  const bad = { n: null }
  defect(
    specStep(change, bad, {}, bad),
    Transition.step(change, bad, {}, bad),
    'Supplied',
    filterFault,
  )
})

it.each([
  { stage: 'Input', state: { n: null }, input: { n: null } },
  { stage: 'State', state: { n: null }, input: { n: 1 } },
  { stage: 'Written', state: { n: 1 }, input: { n: 1 } },
])('a required value whose filter throws refuses at $stage', ({ stage, state, input }) => {
  defect(
    specStep(write, state, input, {}),
    Transition.step(write, state, input),
    stage,
    filterFault,
  )
  defect(
    specStep(lifted, { child: state }, input, {}),
    Transition.step(lifted, { child: state }, input),
    stage,
    filterFault,
    stage === 'Input' ? [] : [{ _tag: 'Field', name: 'child' }],
  )
})
