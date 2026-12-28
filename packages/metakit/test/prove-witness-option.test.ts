/**
 * A prover's `False` witness names each field it read by its path, holding a
 * value the field's Schema admits: an `Option` field holds `Option.none()` or
 * `Option.some(value)`, never the `null` or bare value evaluation reads. So a
 * witness rebuilt into an environment is admitted by the Schemas and replays.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Opt from '../src/ops/opt.js'
import * as Ord from '../src/ops/ord.js'
import * as Path from '../src/path.js'
import * as Policy from '../src/policy.js'
import * as Prove from '../src/prove.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'
import { show } from './support/holdLaw.js'
import { refusedInvalid } from './support/refusedInvalid.js'
import { shapes } from './support/shapes.js'
import { under } from './support/witness.js'

const options = { timeoutMs: 20_000 }

const Principal = Schema.Struct({ level: Schema.Int })

const witnessOf = (
  verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>,
): Readonly<Record<string, unknown>> => {
  if (!Verdict.isFalse(verdict) || Option.isNone(verdict.witness)) {
    throw new Error(`expected a False with a witness, got ${verdict._tag}`)
  }
  return verdict.witness.value
}

/** `value`, where `schema` admits it; a value it refuses fails the test. */
const admitted = <T>(schema: Schema.Codec<T, unknown, unknown, unknown>, value: unknown): T => {
  if (Schema.is(schema)(value)) return value
  throw new Error(`the Schema refuses the witness's ${JSON.stringify(value)}`)
}

/** The environment a policy witness names, where both Schemas admit it. */
const envOf = <Row>(
  pol: { readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown> },
  witness: Readonly<Record<string, unknown>>,
): Policy.PolicyEnv<Row, { readonly level: number }> => ({
  row: admitted(pol.rowSchema, under(witness, 'row')),
  principal: admitted(Principal, under(witness, 'principal')),
})

const rows = [
  {
    label: 'an Option field that is none',
    row: Schema.Struct({ o: Schema.Option(Schema.Int), n: Schema.Int }),
    from: 'none',
    held: (o: unknown) => Option.isOption(o) && Option.isNone(o),
  },
  {
    label: 'an Option field that is some',
    row: Schema.Struct({ o: Schema.Option(Schema.Int), n: Schema.Int }),
    from: 'five',
    held: (o: unknown) => Option.isOption(o) && Option.getOrUndefined(o) === 5,
  },
  {
    label: 'an OptionFromNullOr field that is none',
    row: Schema.Struct({ o: Schema.OptionFromNullOr(Schema.Int), n: Schema.Int }),
    from: 'none',
    held: (o: unknown) => Option.isOption(o) && Option.isNone(o),
  },
] as const

const policyOf = (row: (typeof rows)[number]['row'], from: 'none' | 'five') =>
  Policy.make({
    row,
    principal: Principal,
    rules: $ => ({
      From: from === 'none' ? Opt.isNone($.row.o) : Eq.is($.row.o, 5),
      To: Eq.is($.row.n, -1),
    }),
  })

describe('a policy witness over an Option field replays through the Schemas and allow', () => {
  it.each(rows)(
    'Prove.policyImplies: $label',
    async ({ row, from, held }) => {
      const pol = policyOf(row, from)
      const { From, To } = pol.rules
      const witness = witnessOf(
        await Effect.runPromise(Prove.policyImplies(pol, From, To, options)),
      )
      const env = envOf(pol, witness)
      expect(held(env.row.o)).toBe(true)
      expect(Policy.allow(pol, From, env)).toBe(true)
      expect(Policy.allow(pol, To, env)).toBe(false)
    },
    30_000,
  )

  it.each(rows)(
    'Prove.policy, a reachability witness: $label',
    async ({ row, from, held }) => {
      const pol = policyOf(row, from)
      const { From } = pol.rules
      // What `policyConsistent` asks: an environment where the rule holds refutes "nothing does".
      const witness = witnessOf(
        await Effect.runPromise(
          Prove.policy({ row, principal: Principal }, Expr.lit(false), {
            ...options,
            hypotheses: [From],
          }),
        ),
      )
      const env = envOf(pol, witness)
      expect(held(env.row.o)).toBe(true)
      expect(Policy.allow(pol, From, env)).toBe(true)
    },
    30_000,
  )
})

describe('the other provers give an Option field the same shape', () => {
  const State = Schema.Struct({
    o: Schema.Option(Schema.Int),
    r: Schema.Option(Schema.Struct({ x: Schema.Int })),
  })
  const s = Path.forSchema(State)

  /** The state an invariant's witness names (its paths start at the state), where the Schema admits it. */
  const stateOf = (witness: Readonly<Record<string, unknown>>): typeof State.Type =>
    admitted(
      State,
      under(
        Object.fromEntries(Object.entries(witness).map(([path, value]) => [`s.${path}`, value])),
        's',
      ),
    )

  it.each([
    {
      label: 'an Option field none',
      goal: Opt.isSome(s.o),
      held: (state: typeof State.Type) => Option.isNone(state.o),
    },
    {
      label: 'an Option record none',
      goal: Opt.isSome(s.r),
      held: (state: typeof State.Type) => Option.isNone(state.r),
    },
    {
      label: 'an Option record some',
      goal: Opt.isNone(s.r),
      held: (state: typeof State.Type) => Option.isSome(state.r),
    },
  ])(
    'Prove.invariant names $label',
    async ({ goal, held }) => {
      const state = stateOf(
        witnessOf(await Effect.runPromise(Prove.invariant(State, goal, options))),
      )
      expect(held(state)).toBe(true)
      expect(Result.getOrUndefined(Expr.evalResult(goal, state))).not.toBe(true)
    },
    30_000,
  )

  it.each([true, false])(
    'Prove.transition replays a guard requiring presence = %s',
    async present => {
      for (const o of shapes.optionField.schemas) {
        const State = Schema.Struct({ o, n: Schema.Int.check(Schema.isLessThan(10)) })
        const increment = Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: ({ state }) => (present ? Opt.isSome(state.o) : Opt.isNone(state.o)),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        })
        const verdict = await Effect.runPromise(Prove.transition(State, increment, options))
        const before = admitted(State, under(witnessOf(verdict), 'state'))
        expect(before.o).toSatisfy(present ? Option.isSome : Option.isNone)
        expect(refusedInvalid(Transition.step(increment, before, {}))).toBe(true)
      }
    },
    30_000,
  )

  it('Prove.transition names an Option field some, and its step replays out of the Schema', async () => {
    // Typed wider than it admits, as a Schema read from data would be, so the write may leave it.
    const State: Schema.Codec<{ readonly o: Option.Option<number>; readonly n: number }> =
      Schema.Struct({ o: Schema.Option(Schema.Int), n: Schema.Literals([0, 1]) })
    const copy = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, Opt.getOrElse(state.o, 0))],
    })
    const witness = witnessOf(await Effect.runPromise(Prove.transition(State, copy, options)))
    const before = admitted(State, under(witness, 'state'))
    expect(Option.isSome(before.o)).toBe(true)
    const stepped = Transition.step(copy, before, {})
    expect(refusedInvalid(stepped)).toBe(true)
  }, 30_000)
})

// A present value with nothing inside it is still present: left out of the witness it replays as
// absent (#914), or leaves a value the Schema refuses (#948).
describe('a witness keeps a present value that holds nothing', () => {
  /** A goal refuted where `p` holds a value, which the witness must keep. */
  const refuted = <S extends Schema.Top>(
    label: string,
    env: S,
    goalOf: (s: Path.PathAccessor<S['Type'], S['Type']>) => Expr.Expr<S['Type'], boolean>,
  ) => ({
    label,
    run: async () => {
      const goal = goalOf(Path.forSchema(env))
      const witness = witnessOf(await Effect.runPromise(Prove.invariant(env, goal, options)))
      const replayed = under(
        Object.fromEntries(Object.entries(witness).map(([k, v]) => [`s.${k}`, v])),
        's',
      )
      if (!Schema.is(env)(replayed))
        throw new Error(`the Schema refuses ${JSON.stringify(witness)}`)
      const names = Object.keys(witness)
      expect(
        names.filter(name => name === 'p' || name.startsWith('p.')),
        show(witness),
      ).not.toEqual([])
      expect(Result.getOrUndefined(Expr.evalResult(goal, replayed))).toBe(false)
      // Each value is named once: no name is another's record.
      expect(names.filter(name => names.some(other => other.startsWith(`${name}.`)))).toEqual([])
    },
  })
  const Empty = Schema.Struct({ a: Schema.optionalKey(Schema.Int) })

  it.each([
    refuted(
      'a record whose every field is left out, under optionalKey',
      Schema.Struct({ p: Schema.optionalKey(Empty) }),
      s => Opt.isNone(s.p),
    ),
    refuted(
      'a record whose every field may be undefined, under optional',
      Schema.Struct({ p: Schema.optional(Schema.Struct({ a: Schema.optional(Schema.Int) })) }),
      s => Opt.isNone(s.p),
    ),
    refuted(
      'a nullable record under optionalKey',
      Schema.Struct({ p: Schema.optionalKey(Schema.NullOr(Empty)) }),
      s => Opt.isNone(s.p),
    ),
    refuted(
      'a record inside a present record',
      Schema.Struct({ p: Schema.optionalKey(Schema.Struct({ q: Empty })) }),
      s => Opt.isNone(s.p),
    ),
    refuted(
      'a record that may be absent inside one that may be absent, both present',
      Schema.Struct({ p: Schema.optionalKey(Schema.Struct({ q: Schema.optionalKey(Empty) })) }),
      s => Opt.isNone(s.p.q),
    ),
    refuted(
      'an empty list under optionalKey',
      Schema.Struct({ p: Schema.optionalKey(Schema.Array(Schema.Int)) }),
      s => Opt.isNone(s.p),
    ),
    refuted(
      'an Option under optionalKey',
      Schema.Struct({ p: Schema.optionalKey(Schema.Option(Schema.Int)) }),
      s => Opt.isNone(s.p),
    ),
  ])('Prove.invariant of "it is absent", refuted: $label', ({ run }) => run(), 30_000)

  const Nothing = Schema.Struct({})
  it.each([
    refuted('a record of no fields', Schema.Struct({ n: Schema.Int, p: Nothing }), s =>
      Ord.gt(s.n, 0),
    ),
    refuted(
      'a record of no fields inside a record',
      Schema.Struct({ n: Schema.Int, p: Schema.Struct({ q: Nothing }) }),
      s => Ord.gt(s.n, 0),
    ),
    refuted(
      'a record whose every field is left out',
      Schema.Struct({ n: Schema.Int, p: Empty }),
      s => Bool.or(Ord.gt(s.n, 0), Opt.isSome(s.p.a)),
    ),
    refuted(
      "a record of no fields in a list's element",
      Schema.Struct({
        p: Schema.Array(Schema.Struct({ q: Nothing })).check(Schema.isMaxLength(2)),
      }),
      s => Ord.lt(Arr.count(s.p), 2),
    ),
    refuted(
      "a list's element that is a record of no fields",
      Schema.Struct({ p: Schema.Array(Nothing).check(Schema.isMaxLength(1)) }),
      s => Ord.lt(Arr.count(s.p), 1),
    ),
    refuted(
      'a record of no fields at a position of a tuple',
      Schema.Struct({ n: Schema.Int, p: Schema.Tuple([Nothing, Schema.Struct({ q: Nothing })]) }),
      s => Ord.gt(s.n, 0),
    ),
    refuted(
      'a record of no fields in a member of a tagged union',
      Schema.Struct({
        p: Schema.Union([
          Schema.TaggedStruct('A', { q: Nothing }),
          Schema.TaggedStruct('B', { m: Schema.Int }),
        ]),
      }),
      s => Eq.isNot(s.p._tag, 'A'),
    ),
  ])('Prove.invariant beside one its Schema requires: $label', ({ run }) => run(), 30_000)
})
