/**
 * A loadable definition through JSON text: the step loaded from it answers as
 * the step it was written from, for every value JSON itself drops or changes
 * (`undefined`, a bigint, `-0`, `NaN`, the infinities) wherever a check may
 * hold one, in the state and in the input. A Schema of Effect refuses `NaN`
 * and the infinities as a literal and as a bound, and a definition with a `-0`
 * is refused when it is written, so those are held by the checks below alone.
 * `pnpm mutate packages/metakit/test/loadable-text.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import { Check, Rule } from '../src/valueCheck.js'
import { listedChecks } from '../src/listedChecks.js'
import { writeCheck, writeLiteral, type Literal } from '../src/writtenCheck.js'

const profile = Language.safeIntK3
const text = <A>(value: A): A => JSON.parse(JSON.stringify(value))

/** What a field may be declared, each with a check that names a value JSON has no form for. */
const fields = {
  'UndefinedOr(Int)': Schema.UndefinedOr(Schema.Int),
  'NullishOr(Int)': Schema.NullishOr(Schema.Int),
  'NullOr(Int)': Schema.NullOr(Schema.Int),
  'optional(Int)': Schema.optional(Schema.Int),
  'optionalKey(Int)': Schema.optionalKey(Schema.Int),
  'UndefinedOr(String)': Schema.UndefinedOr(Schema.String),
  'UndefinedOr(Literals)': Schema.UndefinedOr(Schema.Literals(['a', 'b'])),
  'Literal(1n)': Schema.Literal(1n),
} satisfies Record<string, Schema.Top>

const absent = Symbol('no key')
const values = [absent, undefined, null, 1, 0, -0, NaN, Infinity, -Infinity, 1n, 2n, 'a', 'c']
const recordOf = (value: unknown) => (value === absent ? {} : { x: value })

const outcome = (run: () => Result.Result<{ readonly state: unknown }, Transition.Refused>) =>
  Result.match(run(), {
    onSuccess: ({ state }) => ({ state }),
    onFailure: ({ why }) => ({ refused: why }),
  })

describe('a loadable definition read from JSON text', () => {
  it.each(
    Object.entries(fields).flatMap(([name, field]) => [
      ['written here', name, field] as const,
      ['received', name, field] as const,
    ]),
  )('%s, steps as the live one over %s', async (from, _, field) => {
    const State = Schema.Struct({ x: field, n: Schema.Int })
    const Input = Schema.Struct({ x: field })
    const live = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [Transition.set(state.n, 2)],
    })
    const env = { state: State, input: Input, supplied: Schema.Struct({}) }
    const written = await Effect.runPromise(
      from === 'received'
        ? Artifact.encodeTransitionBundle(live, { profile }).pipe(
            Effect.flatMap(bundle => Artifact.decodeLoadable(text(bundle), { env, profile })),
          )
        : Artifact.encodeLoadable(live, { profile }),
    )
    expect(text(written)).toStrictEqual(written)
    const loaded = Result.getOrThrow(Interpreter.load(text(written), []))
    // cast: a step is given what a caller may hand it, not only what its type says
    const step = (of: typeof live | typeof loaded, state: unknown, input: unknown) =>
      outcome(() => Transition.step(of, state as never, input as never))
    let taken = 0
    for (const state of values) {
      for (const input of values) {
        const start = { ...recordOf(state), n: 1 }
        const answer = step(live, start, recordOf(input))
        expect(step(loaded, start, recordOf(input))).toStrictEqual(answer)
        if ('state' in answer) taken++
      }
    }
    expect(taken).toBeGreaterThan(0)
    expect(taken).toBeLessThan(values.length ** 2)
  })
})

describe('a definition with a -0', () => {
  it.each([
    ['a literal', Schema.Literal(-0)],
    ['a bound', Schema.Number.check(Schema.isGreaterThan(-0))],
  ])('is refused by name when it is written: %s', async (_, field) => {
    const live = Transition.make({
      state: Schema.Struct({ x: field, n: Schema.Int }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 2)],
    })
    const refused = await Effect.runPromise(Effect.flip(Artifact.encodeLoadable(live, { profile })))
    expect(refused).toMatchObject({ _tag: 'Unhashable', reason: 'leaf' })
    expect(refused).toHaveProperty('detail', expect.stringContaining('the number -0 at'))
  })
})

// A definition holds scalars alone: a record literal is refused, so a record of the caller's is only ever a value.
describe('a record of the caller that looks like a written scalar', () => {
  const like = Schema.Struct({ _t: Schema.Literal('undefined') })
  const record = { _t: 'undefined' } as const
  const places = {
    itself: {
      field: Schema.UndefinedOr(like),
      values: [record, undefined, null, { _t: 'bigint' }, 'undefined'],
    },
    'held in another': {
      field: Schema.Struct({ _t: Schema.UndefinedOr(like) }),
      values: [{ _t: record }, { _t: undefined }, record, { _t: null }, undefined],
    },
  }
  it.each(Object.entries(places))('is no undefined: %s', async (_, { field, values }) => {
    const live = Transition.make({
      state: Schema.Struct({ x: field, n: Schema.Int }),
      input: Schema.Struct({ x: field }),
      apply: ({ state }) => [Transition.set(state.n, 2)],
    })
    const written = await Effect.runPromise(Artifact.encodeLoadable(live, { profile }))
    const loaded = Result.getOrThrow(Interpreter.load(text(written), []))
    // cast: a step is given what a caller may hand it, not only what its type says
    const step = (of: typeof live | typeof loaded, state: unknown, input: unknown) =>
      outcome(() => Transition.step(of, { x: state, n: 1 } as never, { x: input } as never))
    for (const state of values)
      for (const input of values)
        expect(step(loaded, state, input)).toStrictEqual(step(live, state, input))
    // The first two are of the field's Schema, the others not.
    expect(values.map(x => 'state' in step(loaded, x, values[0]))).toEqual([
      true,
      true,
      false,
      false,
      false,
    ])
    expect(step(loaded, values[0], values[1])).toStrictEqual({ state: { x: values[0], n: 2 } })
  })

  it.each([
    ['itself', like, record],
    ['held in another', Schema.Struct({ _t: like }), { _t: record }],
  ])('is refused by name as a literal of a term: %s', async (_, field, literal) => {
    const live = Transition.make({
      state: Schema.Struct({ x: field }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, literal)],
    })
    const refused = await Effect.runPromise(Effect.flip(Artifact.encodeLoadable(live, { profile })))
    expect(refused).toMatchObject({
      _tag: 'BundleRefusedError',
      refusals: [
        { at: 'write:x:$', detail: 'a record literal is not a scalar' },
        { at: 'write:x', detail: 'state.x is a struct read whole' },
      ],
    })
  })
})

/** A check of each kind, holding each scalar and each rule that has a number in it. */
const scalars: ReadonlyArray<Literal> = [
  undefined,
  null,
  true,
  'a',
  7,
  -0,
  NaN,
  Infinity,
  -Infinity,
  12345678901234567890n,
  -1n,
]
const literals = Check.Literals({ values: scalars })
const bounds = [1, -0, NaN, Infinity, -Infinity].flatMap(bound => [
  Rule.Min({ bound, exclusive: true }),
  Rule.Max({ bound, exclusive: false }),
])
const rules = [
  ...bounds,
  Rule.MinLength({ length: 1 }),
  Rule.MaxLength({ length: Infinity }),
  Rule.Pattern({ source: '^a', flags: 'u' }),
  Rule.Finite(),
  Rule.Int(),
  Rule.NoNul(),
]
const checks: { readonly [Tag in Exclude<Check['_tag'], 'Tested'>]: Check } = {
  Anything: Check.Anything(),
  Literals: literals,
  Number: Check.Number({ rules }),
  Text: Check.Text({ rules }),
  Struct: Check.Struct({ fields: [{ name: '__proto__', check: literals, optional: true }] }),
  List: Check.List({
    keyed: 'id',
    selected: true,
    elements: [{ check: literals, optional: false }],
    rest: [literals, Check.Number({ rules })],
    rules,
  }),
  Union: Check.Union({ members: [literals, Check.Anything()] }),
  Option: Check.Option({ value: literals }),
  Set: Check.Set({ element: literals }),
}

describe('a check, written', () => {
  it.each(Object.entries(checks))('is itself again through JSON text: %s', (_, check) => {
    const again = Option.getOrThrow(listedChecks(text([writeCheck(check)]), ['accepts', 'input']))
    // By structure, so without the constructors' prototype; `toStrictEqual` tells -0 from 0 and a held undefined from a missing key.
    expect(again.map(each => ({ ...each }))).toStrictEqual([{ ...check }])
  })

  it.each(scalars.map(value => [String(value), Object.is(value, -0) ? '-0' : value] as const))(
    'holds no scalar JSON gives back otherwise: %s',
    (_, value) => {
      expect(text(writeLiteral(value))).toStrictEqual(writeLiteral(value))
    },
  )

  it.each([
    ['a held undefined', undefined],
    ['a bigint', 1n],
    ['-0', -0],
    ['NaN', NaN],
    ['an infinity', Infinity],
    ['an unknown tag', { _t: 'date', v: '1' }],
    ['a bigint that is none', { _t: 'bigint', v: '1.5' }],
    ['a number of another name', { _t: 'num', v: '1' }],
    ['a list', [1]],
  ])('is refused, naming the place, where it holds %s', (_, value) => {
    const read = () =>
      listedChecks([{ _tag: 'Literals', values: ['a', value] }], ['accepts', 'input'])
    expect(read).toThrow(/at accepts\.input\.0\.values\.1, a value JSON text does not carry/)
  })

  it('is refused where a rule holds no number', () => {
    const read = () =>
      listedChecks(
        [{ _tag: 'Number', rules: [{ _tag: 'Min', bound: null, exclusive: false }] }],
        ['accepts', 'input'],
      )
    expect(read).toThrow(/at accepts\.input\.0\.rules\.0\.bound, a rule needs a number here/)
  })
})
