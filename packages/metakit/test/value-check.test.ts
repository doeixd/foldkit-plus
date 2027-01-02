/**
 * A transition's input and supplied checks (`checkOf`, `admits`) agree with
 * `Schema.is` (W12 item 41 part (i)): over the Schemas of the corpus, the
 * golden fixtures and #601's domains, and Schemas covering every case of the
 * vocabulary and of its fallback, for values Effect generates and values
 * made from them that the Schema refuses.
 */
import { Arbitrary, Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { checkOf } from '../src/checkOf.js'
import * as Id from '../src/domain/id.js'
import * as Money from '../src/domain/money.js'
import * as Text from '../src/domain/text.js'
import { admits, portableCheck } from '../src/valueCheck.js'
import { envs } from './corpus/rules.js'
import { BankAccount, Booking, Order } from './fixtures/domains601.js'

const Message = Schema.Union([
  Schema.TaggedStruct('Increment', {}),
  Schema.TaggedStruct('Add', { delta: Schema.Int }),
])

/** Schemas the vocabulary states as plain data: `checkOf` keeps no `Tested` for them. */
const portable: ReadonlyArray<readonly [string, Schema.Top]> = [
  ['Int', Schema.Int],
  ['Finite', Schema.Finite],
  ['Number', Schema.Number],
  [
    'between, exclusive',
    Schema.Number.check(
      Schema.isBetween({ minimum: 0, maximum: 1, exclusiveMinimum: true, exclusiveMaximum: true }),
    ),
  ],
  ['between', Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))],
  ['greater than', Schema.Number.check(Schema.isGreaterThan(2))],
  ['at least', Schema.Number.check(Schema.isGreaterThanOrEqualTo(2))],
  ['less than', Schema.Number.check(Schema.isLessThan(2))],
  // Effect orders NaN below every number, so a number of no other check takes NaN here.
  ['at most', Schema.Number.check(Schema.isLessThanOrEqualTo(2))],
  ['String', Schema.String],
  ['NonEmptyString', Schema.NonEmptyString],
  ['max length', Schema.String.check(Schema.isMaxLength(2))],
  ['length between', Schema.String.check(Schema.isBetweenLength(1, 3))],
  ['pattern', Schema.String.check(Schema.isPattern(/^a+$/))],
  ['global pattern', Schema.String.check(Schema.isPattern(/a/g))],
  ['Text', Text.schema],
  ['Literals', Schema.Literals(['open', 'frozen'])],
  ['number literal', Schema.Literal(1)],
  ['Null', Schema.Null],
  ['Undefined', Schema.Undefined],
  ['Boolean', Schema.Boolean],
  ['NullOr', Schema.NullOr(Schema.String)],
  ['empty struct', Schema.Struct({})],
  [
    'struct',
    Schema.Struct({
      n: Schema.Int,
      key: Schema.optionalKey(Schema.String),
      maybe: Schema.optional(Schema.Int),
      toString: Schema.optionalKey(Schema.Boolean),
    }),
  ],
  ['all optional', Schema.Struct({ key: Schema.optionalKey(Schema.String) })],
  [
    'nested struct',
    Schema.Struct({ inner: Schema.Struct({ n: Schema.Int }), list: Schema.Array(Schema.String) }),
  ],
  ['array with a length', Schema.Array(Schema.Int).check(Schema.isMinLength(1))],
  ['tuple', Schema.Tuple([Schema.String, Schema.optionalKey(Schema.Int)])],
  [
    'tuple with rest',
    Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Int, Schema.Boolean]),
  ],
  ['tagged union', Message],
  ['message input', Schema.Struct({ msg: Message })],
  ['Option', Schema.Option(Schema.Int)],
  ['OptionFromNullOr', Schema.OptionFromNullOr(Schema.String)],
  ['Unknown', Schema.Unknown],
  ['Never', Schema.Never],
  ['BankAccount', BankAccount],
  ['Money', Money.make('USD')],
]

/** Schemas the vocabulary cannot state: `checkOf` keeps the test `Schema.is` makes of a part. */
const tested: ReadonlyArray<readonly [string, Schema.Top]> = [
  ['Date', Schema.Struct({ at: Schema.Date })],
  ['Record', Schema.Record(Schema.String, Schema.Int)],
  ['filter with no identity', Schema.Int.check(Schema.makeFilter(n => n % 2 === 0))],
  [
    'struct with a check',
    Schema.Struct({ a: Schema.Int, b: Schema.Int }).check(Schema.makeFilter(({ a, b }) => a < b)),
  ],
  ['oneOf union', Schema.Union([Schema.Number, Schema.Int], { mode: 'oneOf' })],
  ['Id', Id.make('Account')],
  ['multiple of', Schema.Number.check(Schema.isMultipleOf(0.5))],
]

const fromCorpus: ReadonlyArray<readonly [string, Schema.Top]> = [
  ...Object.entries(envs).flatMap(([name, env]) =>
    Object.entries(env).flatMap(([slot, schema]) =>
      Schema.isSchema(schema) ? [[`corpus ${name}.${slot}`, schema] as const] : [],
    ),
  ),
  ['Booking', Booking],
  ['Order', Order],
]

/** Values every Schema meets: each kind of value, and the edges of the vocabulary's rules. */
const pool: ReadonlyArray<unknown> = [
  null,
  undefined,
  0,
  -0,
  1,
  -1,
  1.5,
  2,
  100,
  101,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  2 ** 53,
  1n,
  '',
  'a',
  'ab',
  'aaa',
  'a\u0000',
  'open',
  true,
  false,
  [],
  [1],
  ['a', 1],
  {},
  { _tag: 'Add' },
  { _tag: 'Increment' },
  Option.none(),
  Option.some(1),
  Option.some('x'),
  new Date(0),
]

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !Option.isOption(value)

/** `value` with each part replaced by each value of the pool, a key left out, a key added, an element dropped or added. */
const variants = (value: unknown, depth = 0): ReadonlyArray<unknown> => {
  if (depth > 2) return pool
  if (Array.isArray(value)) {
    return [
      ...pool,
      value.slice(1),
      [...value, value[0]],
      ...value.flatMap((item, index) =>
        variants(item, depth + 1).map(each => value.map((old, at) => (at === index ? each : old))),
      ),
    ]
  }
  if (isRecord(value)) {
    return [
      ...pool,
      { ...value, extra: 1 },
      ...Object.keys(value).flatMap(key => {
        const { [key]: _left, ...rest } = value
        return [rest, ...variants(value[key], depth + 1).map(each => ({ ...value, [key]: each }))]
      }),
    ]
  }
  if (Option.isOption(value) && Option.isSome(value)) {
    return [...pool, ...variants(value.value, depth + 1).map(each => Option.some(each))]
  }
  return pool
}

/** Values Effect generates for `schema`; none where it cannot (`Schema.Never`), which leaves the pool. */
const samples = (schema: Schema.Top): ReadonlyArray<unknown> =>
  Effect.runSync(
    Effect.suspend(() =>
      Arbitrary.sampleEffect(Arbitrary.schema(Schema.toType(schema)), { count: 12, seed: 41 }),
    ).pipe(Effect.catchCause(() => Effect.succeed([undefined]))),
  )

/** Each value `admits` and `Schema.is` disagree on, and how many each admitted and refused. */
const agreement = (schema: Schema.Top) => {
  const check = checkOf(schema)
  const is = Schema.is(schema)
  const disagreements: Array<{ readonly value: unknown; readonly is: boolean }> = []
  let admitted = 0
  let refused = 0
  for (const value of samples(schema).flatMap(sample => [sample, ...variants(sample)])) {
    const expected = is(value)
    if (admits(check, value) !== expected) disagreements.push({ value, is: expected })
    if (expected) admitted++
    else refused++
  }
  return { disagreements, admitted, refused }
}

describe('admits(checkOf(S), v) is Schema.is(S)(v)', () => {
  it.each([...portable, ...tested, ...fromCorpus])('%s', (_name, schema) => {
    const { disagreements, admitted, refused } = agreement(schema)
    expect(disagreements.slice(0, 5)).toEqual([])
    // Never admits nothing; every other Schema here meets values on both sides.
    if (schema !== Schema.Never) expect(admitted).toBeGreaterThan(0)
    if (schema !== Schema.Unknown) expect(refused).toBeGreaterThan(0)
  })
})

describe('what the vocabulary states', () => {
  it.each(portable)('%s is plain data, with no test kept', (_name, schema) => {
    expect(Option.isSome(portableCheck(checkOf(schema)))).toBe(true)
  })

  it.each(tested)(
    '%s keeps the test Schema.is made, so it has no portable form',
    (_name, schema) => {
      expect(Option.isNone(portableCheck(checkOf(schema)))).toBe(true)
    },
  )

  it('reads a Schema once: the same Schema gives the same check', () => {
    const schema = Schema.Struct({ n: Schema.Int })
    expect(checkOf(schema)).toBe(checkOf(schema))
  })
})
