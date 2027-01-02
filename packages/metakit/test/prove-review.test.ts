/**
 * What the solver may and may not conclude: a proof speaks for every value
 * the Schema accepts (null, an absent parent and an unnamed case included),
 * and a refutation is an environment that replays.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Opt,
  Num,
  Ord,
  Path,
  Rec,
  Sets,
  Str,
  Transition,
  Verdict,
} from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import { loadZ3 } from '../src/prove/z3Instance.js'
import { refusedInvalid } from './support/refusedInvalid.js'

const run = Effect.runPromise
const reasonOf = (verdict: Verdict.Verdict<unknown>): string =>
  Verdict.isUnknown(verdict) ? verdict.reason : verdict._tag
const witnessOf = (verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>) =>
  Verdict.isFalse(verdict) ? verdict.witness : Option.none()

describe('what may be null', () => {
  const Profile = Schema.Struct({ age: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
  const State = Schema.Struct({
    tags: Schema.NullOr(Schema.Array(Schema.String)),
    profile: Schema.NullOr(Profile),
    either: Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])),
    later: Schema.UndefinedOr(Schema.Int),
    skipped: Schema.optionalKey(Schema.Int),
    name: Schema.String,
  })
  const $ = Path.forSchema(State)

  it.each([
    ['a nullable array', Opt.isSome($.tags), 'tags'],
    ['a nullable struct', Opt.isSome($.profile), 'profile'],
    ['a nullable union', Opt.isSome($.either), 'either'],
    ['a value that may be undefined', Opt.isSome($.later), 'later'],
  ])(
    'is %s: a proof that it is not null is refuted by the null',
    async (_, goal, key) => {
      const verdict = await run(Prove.invariant(State, goal))
      expect(Verdict.isFalse(verdict)).toBe(true)
      expect(Expr.eval(goal, { ...sample, [key]: null })).toBe(false)
    },
    30_000,
  )

  const sample: typeof State.Type = {
    tags: [],
    profile: { age: 1 },
    either: 'a',
    later: 1,
    name: 'n',
  }

  it('is a field read through a parent that may be null', async () => {
    // The bound holds of every age there is; under a null profile there is none to compare.
    const age = Path.make<typeof State.Type, number>(['profile', 'age'])
    const verdict = await run(Prove.invariant(State, Ord.gte(age, 0)))
    expect(Verdict.isFalse(verdict)).toBe(true)
    expect(Option.getOrThrow(witnessOf(verdict))['profile.age']).toBeUndefined()
    const guarded = Expr.any(Opt.isNone($.profile), Ord.gte(age, 0))
    expect(Verdict.isTrue(await run(Prove.invariant(State, guarded)))).toBe(true)
  }, 30_000)

  it('is an optional key, which reads as null where it is left out', async () => {
    const skipped = Path.make<typeof State.Type, number>(['skipped'])
    const either = Expr.any(Ord.gt(skipped, 0), Ord.lte(skipped, 0))
    expect(Verdict.isFalse(await run(Prove.invariant(State, either)))).toBe(true)
    const present = Expr.any(Opt.isNone($.skipped), either)
    expect(Verdict.isTrue(await run(Prove.invariant(State, present)))).toBe(true)
  }, 30_000)

  it('is not a required field of a required struct', async () => {
    expect(Verdict.isTrue(await run(Prove.invariant(State, Opt.isSome($.name))))).toBe(true)
  }, 30_000)
})

describe('a refutation replays, or is not one', () => {
  it('does not refute a length the solver holds apart from the text', async () => {
    const Named = Schema.Struct({ name: Schema.String })
    const $ = Path.forSchema(Named)
    const goal = Expr.implies(Eq.is($.name, 'abc'), Eq.is(Str.len($.name), 3))
    expect(Expr.eval(goal, { name: 'abc' })).toBe(true)
    expect(reasonOf(await run(Prove.invariant(Named, goal)))).toBe(
      'the solver assignment could not be reproduced on a valid environment',
    )
  }, 30_000)

  it('does not refute with a value a check outside its reading refuses', async () => {
    const Named = Schema.Struct({ name: Schema.String.check(Schema.isMinLength(3)) })
    const goal = Ord.gte(Str.len(Path.forSchema(Named).name), 3)
    expect(Verdict.isFalse(await run(Prove.invariant(Named, goal)))).toBe(false)
  }, 30_000)

  it('gives a text witness the length the solver chose for it', async () => {
    const Named = Schema.Struct({ name: Schema.String })
    const verdict = await run(
      Prove.invariant(Named, Ord.lt(Str.len(Path.forSchema(Named).name), 4)),
    )
    const name = Option.getOrThrow(witnessOf(verdict))['name']
    expect(typeof name === 'string' && [...name].length).toBeGreaterThanOrEqual(4)
  }, 30_000)

  it('refutes a count with an array it cannot build only as undecided', async () => {
    const Tagged = Schema.Struct({ tags: Schema.Array(Schema.String) })
    const goal = Ord.lt(Arr.count(Path.forSchema(Tagged).tags), 2)
    expect(Verdict.isFalse(await run(Prove.invariant(Tagged, goal)))).toBe(false)
  }, 30_000)
})

describe('what the lowering leaves undecided', () => {
  it('refutes a match that may meet a value none of its cases names', async () => {
    const Named = Schema.Struct({ name: Schema.String, plan: Schema.Literals(['free', 'pro']) })
    const $ = Path.forSchema(Named)
    const open = Eq.is(Expr.match($.name, { a: 1 }), 1)
    expect(Result.isFailure(Expr.evalResult(open, { name: 'z', plan: 'free' }))).toBe(true)
    expect(Verdict.isFalse(await run(Prove.invariant(Named, open)))).toBe(true)
    const openAlwaysArm = Ord.gte(Expr.match($.name, { a: 1 }), 0)
    expect(Verdict.isFalse(await run(Prove.invariant(Named, openAlwaysArm)))).toBe(true)
    const closed = Ord.gte(Expr.match($.plan, { free: 0, pro: 9 }), 0)
    expect(
      Verdict.isTrue(
        await run(
          Prove.policy(
            { row: Named },
            Expr.lift(Path.make<{ row: typeof Named.Type }, typeof Named.Type>(['row']), closed),
          ),
        ),
      ),
    ).toBe(true)
  }, 30_000)

  it('an equality of text and a number, which share the solver’s integers', async () => {
    const Mixed = Schema.Struct({ n: Schema.Int, s: Schema.String })
    // The path claims text where the Schema holds a number: code 1 would meet the number 1.
    const asText = Path.make<typeof Mixed.Type, string>(['n'])
    const verdict = await run(Prove.invariant(Mixed, Eq.isNot(asText, 'a')))
    expect(reasonOf(verdict)).toContain('eq.is of a num and a text')
  }, 30_000)

  it('a bound or a literal that is a fraction, without failing', async () => {
    const Half = Schema.Struct({
      n: Schema.Int.check(Schema.isGreaterThan(0.5)),
      k: Schema.Literals([0.5, 1.5]),
    })
    const $ = Path.forSchema(Half)
    // An integer above 0.5 is at least 1.
    expect(
      Verdict.isTrue(
        await run(Prove.policy({ row: Half }, Ord.gte(Path.forEnv({ row: Half }).row.n, 1))),
      ),
    ).toBe(true)
    const verdict = await run(Prove.invariant(Half, Ord.gt($.k, 1)))
    expect(Option.getOrThrow(witnessOf(verdict))['k']).toBe(0.5)
  }, 30_000)

  it.each([
    ['timeout', 'budget', 'z3 gave up after 10000ms'],
    ['canceled', 'budget', 'z3 gave up after 10000ms'],
    ['incomplete', 'nonlinear', 'z3 could not decide: incomplete'],
  ])(
    'classifies a solver answer of %s before the wall clock expires',
    async (why, kind, reason) => {
      const { z3 } = await loadZ3()
      const solver: InstanceType<typeof z3.Solver> = z3.Solver.prototype
      // Supply the native answer directly so the wall-clock fallback cannot win the race.
      using check = vi.spyOn(solver, 'check').mockResolvedValueOnce('unknown')
      using detail = vi.spyOn(solver, 'reasonUnknown').mockReturnValueOnce(why)
      const State = Schema.Struct({ n: Schema.Int })
      const verdict = await run(
        Prove.invariant(State, Ord.gt(Path.forSchema(State).n, 0), { timeoutMs: 10_000 }),
      )
      expect(reasonOf(verdict)).toBe(reason)
      expect(Verdict.isUnknown(verdict) && verdict.obligation).toEqual(
        Option.some({ kind, detail: why }),
      )
    },
  )

  it('a goal the solver cannot settle in the time it is given', async () => {
    const Cube = Schema.Struct({ x: Schema.Int, y: Schema.Int, z: Schema.Int })
    const $ = Path.forSchema(Cube)
    const cube = (n: typeof $.x) => Num.mul(n, Num.mul(n, n))
    // x^3 + y^3 = z^3 + 42 over bounded integers: nothing the solver finds in two seconds.
    // Z3's own timeout ends a fifth before the proof's bound, so Z3 usually gives up first; under
    // a loaded runner its answer can arrive after the wall-clock bound, which then answers for it.
    // Both are an Unknown for time, so the test holds either reason.
    const bounded = (n: typeof $.x) => Expr.all(Ord.gte(n, -100_000), Ord.lte(n, 100_000))
    const goal = Expr.implies(
      Expr.all(bounded($.x), bounded($.y), bounded($.z)),
      Eq.isNot(Num.add(cube($.x), cube($.y)), Num.add(cube($.z), 42)),
    )
    const started = Date.now()
    const verdict = await run(Prove.invariant(Cube, goal, { timeoutMs: 2_000 }))
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(Verdict.isUnknown(verdict) && verdict.obligation).toEqual(
      Option.some({ kind: 'budget', detail: expect.any(String) }),
    )
    expect(reasonOf(verdict)).toMatch(
      /^(z3 gave up after 2000ms|no answer within the 2000ms timeout)$/,
    )
  }, 30_000)
})

describe('a transition and the paths it writes', () => {
  const Profile = Schema.Struct({ age: Schema.Int })
  const State = Schema.Struct({ profile: Profile, n: Schema.Int }).pipe(
    Expr.refine($ => Ord.gte($.profile.age, 0)),
  )

  it('follows a write to a parent into the field a rule reads', async () => {
    const Replace = Transition.make({
      state: State,
      input: Schema.Struct({ next: Profile }),
      apply: ({ state, input }) => [Transition.set(state.profile, input.next)],
    })
    const verdict = await run(Prove.transition(State, Replace))
    const witness = Option.getOrThrow(witnessOf(verdict))
    expect(witness['input.next.age']).toBeLessThan(0)
    const broken = Transition.run(Replace, { profile: { age: 1 }, n: 0 }, { next: { age: -5 } })
    expect(Result.isSuccess(broken) && Schema.is(State)(broken.success)).toBe(false)

    const Checked = Transition.make({
      state: State,
      input: Schema.Struct({ next: Profile }),
      when: ({ input }) => Ord.gte(input.next.age, 0),
      apply: ({ state, input }) => [Transition.set(state.profile, input.next)],
    })
    expect(Verdict.isTrue(await run(Prove.transition(State, Checked)))).toBe(true)
  }, 30_000)

  it('follows a literal written to a parent', async () => {
    const reset = (age: number) =>
      Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.profile, { age })],
      })
    expect(Verdict.isTrue(await run(Prove.transition(State, reset(0))))).toBe(true)
    expect(Verdict.isFalse(await run(Prove.transition(State, reset(-1))))).toBe(true)
  }, 30_000)

  it('holds a written value to a bound declared inside NullOr, which no rule reads', async () => {
    const Stock = Schema.Struct({
      left: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    })
    const left = Path.make<Transition.TransitionEnv<typeof Stock.Type, {}>, number>([
      'state',
      'left',
    ])
    const take = (guarded: boolean) =>
      Transition.make({
        state: Stock,
        input: Schema.Struct({}),
        when: () => (guarded ? Ord.gte(left, 1) : true),
        apply: ({ state }) => [Transition.set(state.left, Num.sub(left, 1))],
      })
    const refuted = await run(Prove.transition(Stock, take(false)))
    expect(Option.getOrThrow(witnessOf(refuted))).toEqual({ 'state.left': 0 })
    expect(Verdict.isTrue(await run(Prove.transition(Stock, take(true))))).toBe(true)
  }, 30_000)

  it('holds a written value to a length declared inside NullOr, which no rule reads', async () => {
    const Named = Schema.Struct({
      label: Schema.NullOr(Schema.String.check(Schema.isMinLength(2))),
    })
    const rename = Transition.make({
      state: Named,
      input: Schema.Struct({ next: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.label, input.next)],
    })
    const refuted = await run(Prove.transition(Named, rename))
    expect(Verdict.isFalse(refuted)).toBe(true)
    const next = Option.getOrThrow(witnessOf(refuted))['input.next']
    expect(typeof next === 'string' && next.length < 2).toBe(true)
  }, 30_000)

  it('reports a refuted transition with the rule its replay breaks', async () => {
    const Replace = Transition.make({
      state: State,
      input: Schema.Struct({ next: Profile }),
      apply: ({ state, input }) => [Transition.set(state.profile, input.next)],
    })
    const report = await run(
      Prove.machine(Machine.make({ state: State, transitions: { Replace } })),
    )
    const [entry] = report.entries
    expect(entry!.status).toBe('refuted')
    const witness = Option.getOrThrow(entry!.witness)
    expect(witness.violated).toEqual(['(profile.age >= 0)'])
    expect(Schema.is(State)(witness.before)).toBe(true)
    expect(Schema.is(State)(witness.after)).toBe(false)
    expect(report.format()).toContain(`repro:    ${witness.reproducer}`)
  }, 30_000)

  it.each([
    { schema: Schema.Undefined, expected: undefined },
    { schema: Schema.Null, expected: null },
  ])(
    'replays a solver witness with input $expected',
    async ({ schema, expected }) => {
      const state = Schema.Struct({ count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
      const subtract = Transition.make({
        state,
        input: schema,
        apply: ({ state }) => [Transition.add(state.count, -1)],
      })
      const report = await run(
        Prove.machine(Machine.make({ state, transitions: { Subtract: subtract } })),
      )
      const [entry] = report.entries
      expect(entry!.status).toBe('refuted')
      const witness = Option.getOrThrow(entry!.witness)
      expect(witness.input).toBe(expected)
      const before = Schema.decodeUnknownSync(state)(witness.before)
      expect(witness.after).toEqual({ count: -1 })
      // The step refuses the state its write would leave (W12 item 66).
      expect(Transition.run(subtract, before, expected)).toEqual(
        Result.fail(
          new Transition.Refused({
            why: Transition.Why.Invalid({
              origin: Transition.Origin.Write({ target: ['count'] }),
              at: [Path.Segment.Field({ name: 'count' })],
            }),
          }),
        ),
      )
    },
    30_000,
  )
})

/** A witness replayed: `goal` does not hold in `env`, being false, null or refused there (row 63). */
const replayed = <Env>(goal: Expr.Expr<Env, boolean | null>, env: Env) =>
  expect(Result.getOrElse(Expr.evalResult(goal, env), () => false)).not.toBe(true)

describe('a hypothesis the prover may not drop', () => {
  const Lists = { xs: Schema.NullOr(Schema.Array(Schema.Int)), d: Schema.Int }
  const lists = Path.forEnv(Lists)
  const Texts = { xs: Schema.NullOr(Schema.Array(Schema.String)) }
  const texts = Path.forEnv(Texts)

  it.each([
    ['include', Sets.include],
    ['exclude', Sets.exclude],
  ] as const)(
    'is that %s over a null list is null where its element refuses: evaluation refuses first',
    async (_, write) => {
      const goal = Opt.isNone(write(lists.xs, Num.div(1, lists.d, { rounding: 'floor' })))
      expect(Result.isFailure(Expr.evalResult(goal, { xs: null, d: 0 }))).toBe(true)
      const verdict = await run(
        Prove.policy(Lists, goal, { hypotheses: [Opt.isNone(lists.xs), Eq.is(lists.d, 0)] }),
      )
      expect(Option.getOrThrow(witnessOf(verdict))).toEqual({ xs: null, d: 0 })
    },
    30_000,
  )

  it.each([
    ['include', Sets.include],
    ['exclude', Sets.exclude],
  ] as const)(
    'is that %s of text holding a NUL over a null list refuses unportable before null decides',
    async (_, write) => {
      const isNull = Opt.isNone(write(texts.xs, '\u0000'))
      expect(Expr.evalResult(isNull, { xs: null })).toMatchObject({
        _tag: 'Failure',
        failure: { reason: 'unportable' },
      })
      const verdict = await run(
        Prove.policy(Texts, Expr.lit(false), { hypotheses: [isNull, Opt.isNone(texts.xs)] }),
      )
      expect(Verdict.isTrue(verdict)).toBe(true)
    },
    30_000,
  )

  it.each([
    ['a NUL', '\u0000x', '\u0000y'],
    ['a control character', '\u0001x', '\u007fy'],
  ])(
    'is that a conditional on a null boolean is null, whatever text holding %s its branches hold',
    async (_, then, otherwise) => {
      const Flags = { b: Schema.NullOr(Schema.Boolean) }
      const { b } = Path.forEnv(Flags)
      const isNull = Eq.is(Expr.when(b, { then, else: otherwise }), null)
      expect(Expr.evalResult(isNull, { b: null })).toEqual(Result.succeed(true))
      const verdict = await run(Prove.policy(Flags, Expr.lit(false), { hypotheses: [isNull] }))
      expect(Option.getOrThrow(witnessOf(verdict))).toEqual({ b: null })
    },
    30_000,
  )
})

describe('two paths whose segments join to one text', () => {
  const Dotted = Schema.Struct({ 'a.b': Schema.Int, a: Schema.Struct({ b: Schema.Int }) })
  const $ = Path.forSchema(Dotted)

  it('are two fields to the solver, and two keys of its witness', async () => {
    const goal = Eq.is($['a.b'], $.a.b)
    const verdict = await run(Prove.invariant(Dotted, goal))
    const witness = Option.getOrThrow(witnessOf(verdict))
    expect(Object.keys(witness).sort()).toEqual(['a.b', 'a\\.b'])
    replayed(goal, { 'a.b': Number(witness['a\\.b']), a: { b: Number(witness['a.b']) } })
  }, 30_000)

  it.each([
    [['a.b'], 'a\\.b'],
    [['a', 'b'], 'a.b'],
    [['a\\', 'b'], 'a\\\\.b'],
    [['a\\.b'], 'a\\\\\\.b'],
    [['$'], '\\$'],
    [[], '$'],
  ])('are formatted apart: %j is %s', (segments, text) => {
    expect(Path.format(segments)).toBe(text)
  })
})

describe('a literal or a bound past the safe range', () => {
  it.each([Number.MAX_SAFE_INTEGER + 1, -(2 ** 60), 2 ** 80, 1e300])(
    'is a value the Schema admits, and the solver answers for Literal(%d) without failing',
    async value => {
      const Big = { x: Schema.Literal(value) }
      const goal = Eq.isNot(Path.forEnv(Big).x, value)
      const verdict = await run(Prove.policy(Big, goal))
      expect(Option.getOrThrow(witnessOf(verdict))).toEqual({ x: value })
      replayed(goal, { x: value })
    },
    30_000,
  )

  it('bounds an integer, which admits nothing past the safe range', async () => {
    const Past = { x: Schema.Int.check(Schema.isGreaterThanOrEqualTo(2 ** 60)) }
    expect(Verdict.isTrue(await run(Prove.policy(Past, Expr.lit(false))))).toBe(true)
    const Below = { x: Schema.Int.check(Schema.isLessThanOrEqualTo(-(2 ** 60))) }
    expect(Verdict.isTrue(await run(Prove.policy(Below, Expr.lit(false))))).toBe(true)
  }, 30_000)
})

describe('a broken step that also refuses at the edge of the safe range', () => {
  it('chooses the only invalid product over an overflow or a valid write', async () => {
    const Box = Schema.Struct({
      n: Schema.Int.check(Schema.isBetween({ minimum: -10, maximum: 10 })),
    })
    const state = Schema.Struct({ box: Box })
    const input = Schema.Struct({
      i: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
    })
    const product = Transition.make({
      state,
      input,
      apply: ({ state, input }) => [
        Transition.set(
          state.box,
          Rec.make(Box, { n: Num.mul(Num.add(input.i, -2), Number.MAX_SAFE_INTEGER) }),
        ),
      ],
    })
    // At zero the product overflows. At two it fits. Only one breaks the field's bound.
    const verdict = await run(Prove.transition(state, product))
    expect(Option.getOrThrow(witnessOf(verdict))['input.i']).toBe(1)
    expect(refusedInvalid(Transition.run(product, { box: { n: 0 } }, { i: 1 }))).toBe(true)
  }, 30_000)

  // `remaining` counts `others` plus this row while it is not done. The broken step adds where it
  // should subtract, so at `others` = MAX_SAFE_INTEGER - 1 its sum also leaves the safe range.
  const State = Schema.Struct({
    done: Schema.Boolean,
    others: Schema.Int.check(
      Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 }),
    ),
    remaining: Schema.Int,
  }).pipe(
    Expr.refine(({ done, others, remaining }) =>
      Eq.equals(remaining, Num.add(others, Expr.when(done, { then: 0, else: 1 }))),
    ),
  )
  const toggle = (step: number) =>
    Transition.make({
      state: State,
      input: Schema.Undefined,
      apply: ({ state }) => [
        Transition.set(state.done, Bool.not(state.done)),
        Transition.set(
          state.remaining,
          Num.add(
            state.remaining,
            Num.mul(Expr.when(Bool.not(state.done), { then: -1, else: 1 }), step),
          ),
        ),
      ],
    })

  it('is refuted by a counterexample that replays, not left undecided by one that refuses', async () => {
    expect(Verdict.isTrue(await run(Prove.transition(State, toggle(1))))).toBe(true)
    const machine = Machine.make({ state: State, transitions: { Toggle: toggle(-1) } })
    const report = await run(Prove.machine(machine, { pin: [machine.transitions.Toggle] }))
    expect(report.entries[0]).toMatchObject({ status: 'refuted', pinBroken: true })
    const witness = Option.getOrThrow(witnessOf(report.entries[0]!.verdict))
    const before = Schema.decodeUnknownSync(State)({
      done: witness['state.done'],
      others: witness['state.others'],
      remaining: witness['state.remaining'],
    })
    expect(refusedInvalid(Transition.run(toggle(-1), before, undefined))).toBe(true)
  }, 30_000)
})
