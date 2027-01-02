/**
 * A write into a tuple with a rest is decided by the solver whatever its
 * fixed positions hold: a value of a kind a position holds none of fits there
 * only as null, so the goal is that the index never names it, and an element
 * appended to a fitting tuple lands in its rest. Each verdict is checked
 * against the whole-check oracle: a proof against every sample step, a
 * refutation by replaying its witness.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Opt, Path, Transition, Verdict } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import { wholeCheck } from '../src/wholeCheck.js'
import { refusedInvalid } from './support/refusedInvalid.js'
import { under } from './support/witness.js'

const Digit = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }))
const Letter = Schema.Literals(['a', 'b'])

type Held = ReadonlyArray<string | number | undefined>
type State = {
  readonly t: Held
  readonly n: number
  readonly m: number
  readonly s: string
  readonly k: string
}
type Input = { readonly i: number }

// Each state Schema is typed wider than it admits, as a Schema read from data would be, so a
// write may put a value of any kind at any position.
const stateOf = (t: Schema.Codec<Held, unknown>): Schema.Codec<State, unknown> =>
  Schema.Struct({ t, n: Digit, m: Schema.Int, s: Schema.String, k: Letter })
const Input: Schema.Codec<Input> = Schema.Struct({ i: Schema.Int })

const tuples = [
  {
    first: 'text',
    t: Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Int]),
    held: [['a'], ['a', 3], ['', 0, 5]],
  },
  {
    first: 'a number',
    t: Schema.TupleWithRest(Schema.Tuple([Digit]), [Schema.String]),
    held: [[0], [9, 'x'], [5, '', 'y']],
  },
  {
    first: 'a literal',
    t: Schema.TupleWithRest(Schema.Tuple([Letter]), [Schema.Int]),
    held: [['a'], ['b', 1, 2]],
  },
] as const

/** The fields a step writes into the tuple: a digit, any integer, any text, a letter. */
const written = ['n', 'm', 's', 'k'] as const
type Written = (typeof written)[number]

/** `Arr.with(t, at, field)`, at a literal index or the input's. */
const withAt = (schema: Schema.Codec<State, unknown>, at: number | 'input', field: Written) =>
  Transition.make({
    state: schema,
    input: Input,
    apply: ({ state, input }) => [
      Transition.set(state.t, Arr.with(state.t, at === 'input' ? input.i : at, state[field])),
    ],
  })

const samples = (held: ReadonlyArray<ReadonlyArray<string | number>>): ReadonlyArray<State> =>
  held.flatMap(t => [
    { t, n: 0, m: -5, s: '', k: 'a' },
    { t, n: 9, m: 100, s: 'z', k: 'b' },
  ])
const inputs: ReadonlyArray<Input> = [{ i: -1 }, { i: 0 }, { i: 1 }, { i: 2 }]

/** Whether `verdict` agrees with the oracle: a proof on every sample, a refutation on its witness. */
const agrees = (
  schema: Schema.Codec<State, unknown>,
  step: Transition.Transition<State, Input>,
  verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>,
  states: ReadonlyArray<State>,
) => {
  if (Verdict.isTrue(verdict)) {
    for (const state of states) {
      for (const input of inputs) {
        const stepped = Transition.run(step, state, input)
        expect(refusedInvalid(stepped)).toBe(false)
        if (Result.isSuccess(stepped)) {
          expect(Result.isSuccess(wholeCheck(schema.ast, stepped.success))).toBe(true)
        }
      }
    }
  }
  if (Verdict.isFalse(verdict)) {
    const witness = Option.getOrThrow(verdict.witness)
    const before = under(witness, 'state')
    const input = under(witness, 'input')
    expect(Result.isSuccess(wholeCheck(schema.ast, before))).toBe(true)
    if (Schema.is(schema)(before) && Schema.is(Input)(input)) {
      expect(refusedInvalid(Transition.run(step, before, input))).toBe(true)
    } else {
      expect.unreachable('the witness is not a state and an input')
    }
  }
}

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

it.each([
  {
    name: 'one trailing field with no repetitions',
    xs: Schema.TupleWithRest(Schema.Tuple([Schema.Int]), [Schema.String, Schema.Boolean]),
    length: 2,
  },
  {
    name: 'two trailing fields after repetitions',
    xs: Schema.TupleWithRest(Schema.Tuple([Schema.String]), [
      Schema.Int,
      Schema.Boolean,
      Schema.Literal('end'),
    ]),
    length: 5,
  },
  {
    name: 'optional prefix before the rest',
    xs: Schema.TupleWithRest(Schema.Tuple([Schema.Int, Schema.optionalKey(Schema.String)]), [
      Schema.Boolean,
    ]),
    length: 3,
  },
  {
    name: 'optional position beyond the unrolled list limit',
    xs: Schema.Tuple(Array.from({ length: 65 }, () => Schema.optionalKey(Schema.Int))),
    length: 65,
  },
  {
    name: 'a measured empty union member',
    xs: Schema.Union([Schema.Tuple([Schema.String]), Schema.Array(Schema.Int)]),
    length: 0,
  },
  {
    name: 'a union whose second member takes the count',
    xs: Schema.Union([Schema.Tuple([Schema.String]), Schema.Array(Schema.Int)]),
    length: 3,
  },
  {
    name: 'an optional nonzero literal',
    xs: Schema.Tuple([Schema.Int, Schema.optionalKey(Schema.Literal(3))]),
    length: 2,
  },
  {
    name: 'an optional integer after another integer',
    xs: Schema.Tuple([Schema.Int, Schema.optionalKey(Schema.Int)]),
    length: 2,
  },
  {
    name: 'an optional row with a required integer',
    xs: Schema.Tuple([Schema.Int, Schema.optionalKey(Schema.Struct({ id: Schema.Int }))]),
    length: 2,
  },
  {
    name: 'optional fixed position',
    xs: Schema.Tuple([Schema.Int, Schema.optionalKey(Schema.String)]),
    length: 2,
  },
])('replays an exact count with $name', async ({ xs, length }) => {
  const state = Schema.Struct({ xs })
  const goal = Eq.isNot(Arr.count(Path.forSchema(state).xs), length)
  const result = await run(Prove.invariant(state, goal))
  if (!Verdict.isFalse(result)) throw Error(`expected a counterexample, got ${result._tag}`)
  const witness = Option.getOrThrow(result.witness)
  if (!Schema.is(state)(witness)) throw Error('the tuple witness does not fit its state')
  expect(witness.xs).toHaveLength(length)
  expect(Expr.eval(goal, witness)).toBe(false)
})

it('only the count can leave an optional literal position out', async () => {
  const xs = Schema.Tuple([Schema.Int, Schema.optionalKey(Schema.Literal(3))])
  const state = Schema.Struct({ xs })
  const list = Path.forSchema(state).xs
  const goal = Bool.or(Eq.isNot(Arr.count(list), 2), Opt.isSome(list[1]))
  const result = await run(Prove.invariant(state, goal))
  if (!Verdict.isTrue(result)) throw Error('expected a present literal at length two')
  expect(Option.getOrThrow(result.evidence).vacuous).toBeUndefined()
})

it('a counted position can still hold an explicit undefined', async () => {
  const xs = Schema.Tuple([Schema.Int, Schema.optional(Schema.Literal(3))])
  const state = Schema.Struct({ xs })
  const list = Path.forSchema(state).xs
  const goal = Bool.or(Eq.isNot(Arr.count(list), 2), Opt.isSome(list[1]))
  const result = await run(Prove.invariant(state, goal))
  if (!Verdict.isFalse(result)) throw Error('expected a counted undefined')
  const witness = Option.getOrThrow(result.witness)
  if (!Schema.is(state)(witness)) throw Error('the tuple witness does not fit its state')
  expect(witness.xs[1]).toBeUndefined()
  expect(Expr.eval(goal, witness)).toBe(false)
})

it('keeps the row but omits its optional key when replaying a missing field', async () => {
  const row = Schema.Struct({ id: Schema.optionalKey(Schema.Int) })
  const state = Schema.Struct({ xs: Schema.Tuple([row]) })
  const goal = Arr.every(Path.forSchema(state).xs, item => Opt.isSome(item.id))
  const result = await run(Prove.invariant(state, goal))
  if (!Verdict.isFalse(result)) throw Error(`expected a missing field, got ${result._tag}`)
  const witness = Option.getOrThrow(result.witness)
  if (!Schema.is(state)(witness)) throw Error('the tuple witness does not fit its state')
  expect(witness.xs).toStrictEqual([{}])
  expect(Expr.eval(goal, witness)).toBe(false)
})

it('builds a tuple witness at the list limit and declines one element beyond it', async () => {
  const state = Schema.Struct({
    xs: Schema.TupleWithRest(Schema.Tuple([Schema.Int]), [Schema.Int]),
  })
  const count = Arr.count(Path.forSchema(state).xs)
  // Refuting inequality forces the solver to supply exactly this length.
  const witnessAt = (length: number) => run(Prove.invariant(state, Eq.isNot(count, length)))
  const edge = await witnessAt(1_024)
  if (!Verdict.isFalse(edge)) throw Error('expected a tuple witness')
  const witness = Option.getOrThrow(edge.witness)
  expect(Schema.is(state)(witness)).toBe(true)
  expect(witness.xs).toHaveLength(1_024)
  expect(Verdict.isUnknown(await witnessAt(1_025))).toBe(true)
})

describe.each(tuples)('a write into a tuple with a rest whose first position is $first', tuple => {
  const schema = stateOf(tuple.t)
  const states = samples(tuple.held)

  it.each(written)(
    'is decided, and agrees with the oracle, for %s at the first position, past it, and at an input',
    async field => {
      const steps = [
        withAt(schema, 0, field),
        withAt(schema, 1, field),
        withAt(schema, 'input', field),
        Transition.make({
          state: schema,
          input: Input,
          apply: ({ state }) => [Transition.append(state.t, state[field])],
        }),
      ]
      for (const step of steps) {
        const verdict = await run(Prove.transition(schema, step))
        expect(Verdict.isUnknown(verdict) && verdict.reason).toBe(false)
        agrees(schema, step, verdict, states)
      }
    },
    60_000,
  )
})

describe('what each write is answered', () => {
  const Text = stateOf(tuples[0].t)

  // Past the fixed part an index names the rest, or no position of a tuple holding none.
  it.each([
    ['text at the text position', 0, 's', 'True'],
    ['a number at the text position', 0, 'm', 'False'],
    ['a number past the fixed part', 1, 'm', 'True'],
    ['text past the fixed part', 1, 's', 'False'],
    ['a number at an index the input picks', 'input', 'm', 'False'],
  ] as const)(
    '%s',
    async (_name, at, field, tag) => {
      expect((await run(Prove.transition(Text, withAt(Text, at, field))))._tag).toBe(tag)
    },
    60_000,
  )

  it('proves a literal the literal position takes, and refutes one it does not', async () => {
    const schema = stateOf(tuples[2].t)
    const put = (letter: string) =>
      Transition.make({
        state: schema,
        input: Input,
        apply: ({ state }) => [Transition.set(state.t, Arr.with(state.t, 0, letter))],
      })
    const verdicts = await run(
      Effect.all([Prove.transition(schema, put('b')), Prove.transition(schema, put('c'))]),
    )
    expect(verdicts.map(verdict => verdict._tag)).toEqual(['True', 'False'])
  }, 60_000)

  it('appends text past a tuple whose fixed part ends in an optional position only where it fits', async () => {
    // A list of one fits, and an element appended to it lands at the optional number, not the rest.
    const schema = stateOf(
      Schema.TupleWithRest(Schema.Tuple([Schema.String, Schema.optionalKey(Schema.Int)]), [
        Schema.String,
      ]),
    )
    const step = Transition.make({
      state: schema,
      input: Input,
      apply: ({ state }) => [Transition.append(state.t, state.s)],
    })
    const verdict = await run(Prove.transition(schema, step))
    expect(Verdict.isTrue(verdict)).toBe(false)
    expect(refusedInvalid(Transition.run(step, samples([['a']])[0]!, { i: 0 }))).toBe(true)
  }, 60_000)
})
