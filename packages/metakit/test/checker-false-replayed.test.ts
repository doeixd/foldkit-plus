import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Opt, Ord, Path, Sets, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'
import { fieldsOf } from '../src/abstract/fields.js'
import { goalCounterexample, invariantCounterexample } from '../src/abstract/replay.js'
import { AbstractState } from '../src/abstract/state.js'
import { stepState } from '../src/abstract/stepCheck.js'
import { ownTransition } from '../src/transitionMade.js'
import { wrapRefused } from '../src/machineEachFold.js'
import { refusedInvalid } from './support/refusedInvalid.js'
import { under } from './support/witness.js'

const State = Schema.Struct({ n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })) })
const Input = Schema.Struct({})
const neverHolds = Expr.lit(false)

const guardedWrite = (product: number, next: number) =>
  Transition.make({
    state: State,
    input: Input,
    when: ({ state }) => Eq.is(Num.mul(state.n, 2), product),
    apply: ({ state }) => [Transition.set(state.n, next)],
  })

const refusingEmit = (next: number) =>
  Transition.make({
    state: State,
    input: Input,
    when: () => true,
    apply: ({ state }) => [Transition.set(state.n, next)],
    emits: ({ state }) => [
      Transition.emit('Remainder', { n: Num.rem(state.n, Num.sub(state.n, state.n)) }),
    ],
  })

const expectUnreplayed = (verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>) => {
  expect(verdict).toMatchObject({
    _tag: 'Unknown',
    obligation: {
      value: { kind: 'unreplayed', detail: expect.stringContaining('counterexample') },
    },
  })
}

describe('public checker refutations require reference replay', () => {
  it('admits the pre-state through the rebuilt bound Schema', () => {
    const filter = Schema.isBetween({ minimum: 20, maximum: 30 })
    const Bound = Schema.Struct({
      n: Schema.Int.check(Schema.makeFilter(() => true, filter.annotations)),
    })
    const write = Transition.make({
      state: Bound,
      input: Input,
      apply: ({ state }) => [Transition.set(state.n, 20)],
    })
    expect(Schema.is(Bound)({ n: 0 })).toBe(true)
    expectUnreplayed(Abstract.checkTransition(State, write))
    expectUnreplayed(Abstract.checkGoal(State, write, { goal: neverHolds }))
  })

  it('names no state holding a field the bound Schema does not declare', () => {
    const Wide = Schema.Struct({ n: Schema.Int, extra: Schema.optionalKey(Schema.Literal('x')) })
    const keep = Transition.make({
      state: Schema.Struct({ n: Schema.Int }),
      input: Input,
      apply: () => [],
    })
    const env = Path.from(Schema.Struct({ state: Wide }))
    const goal = Opt.isNone(env.state.extra)
    const step = stepState(Wide, ownTransition(keep), [], () => []).state
    expect(goalCounterexample(step, Wide, keep, [], Path.nodeOf(goal))).toEqual(Option.none())
    expect(goalCounterexample(step, Wide, keep, [], Path.nodeOf(neverHolds))).not.toEqual(
      Option.none(),
    )
  })

  it('checks an invalid output against the rebuilt queried Schema', () => {
    const filter = Schema.isBetween({ minimum: 0, maximum: 10 })
    const Queried = Schema.Struct({
      n: Schema.Int.check(Schema.makeFilter(() => true, filter.annotations)),
    })
    const write = Transition.make({
      state: Queried,
      input: Input,
      apply: ({ state }) => [Transition.set(state.n, 99)],
    })
    expect(Schema.is(Queried)({ n: 99 })).toBe(true)
    expect(Transition.step(write, { n: 0 }, {})).toMatchObject({
      failure: { why: { _tag: 'Invalid' } },
    })
    expect(Verdict.isFalse(Abstract.checkTransition(Queried, write))).toBe(true)
  })

  // No constructor gives a transition with no check of what it wrote, so that is no case; one
  // loaded from a definition holds its records alone and no Schema.
  it.each(['wide bound Schema', 'no bound Schema', 'records alone'])(
    'refutes preservation after a commit with %s',
    kind => {
      const Wide = Schema.Struct({ n: Schema.Int })
      const write = Transition.make({
        state: Wide,
        input: Input,
        apply: ({ state }) => [Transition.set(state.n, 99)],
      })
      let transition: Transition.Transition<typeof Wide.Type, typeof Input.Type, never> = write
      if (kind === 'no bound Schema') {
        transition = Transition.lift(Path.make<typeof Wide.Type, typeof Wide.Type>([]), write)
      }
      if (kind === 'records alone') {
        const written = Effect.runSync(
          Artifact.encodeLoadable(write, { profile: Language.safeIntK3 }),
        )
        transition = Result.getOrThrow(Interpreter.load(written, []))
        expect(Option.isNone(transition.stateSchema)).toBe(true)
      }
      expect(Transition.step(transition, { n: 0 }, {})).toMatchObject({
        success: { state: { n: 99 } },
      })
      expect(Verdict.isFalse(Abstract.checkTransition(State, transition))).toBe(true)
    },
  )

  it('does not confuse a nested Invalid refusal with the enclosing output check', () => {
    const nested = Transition.step(guardedWrite(6, 99), { n: 3 }, {})
    if (Result.isSuccess(nested)) throw new Error('expected nested Invalid')
    const parent = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [Transition.set(state.n, 99)],
      emits: () => [
        Transition.emit('Nested', {
          n: Expr.opaque({}, () => wrapRefused(nested.failure)),
        }),
      ],
    })
    expect(Transition.step(parent, { n: 0 }, {})).toMatchObject({
      failure: { why: { _tag: 'Invalid' } },
    })
    expectUnreplayed(Abstract.checkTransition(State, parent))
  })

  it('propagates a programming error from an opaque emit', () => {
    const error = new Error('opaque emit failed')
    const write = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [Transition.set(state.n, 99)],
      emits: () => [
        Transition.emit('Broken', {
          n: Expr.opaque({}, () => {
            throw error
          }),
        }),
      ],
    })
    expect(() => Transition.step(write, { n: 0 }, {})).toThrow(error)
    expect(() => Abstract.checkTransition(State, write)).toThrow(error)
  })

  it('declines replay when the bound Schema check throws', () => {
    const Bound = State.check(
      Schema.makeFilter(() => {
        throw new Error('broken filter')
      }),
    )
    const write = Transition.make({
      state: Bound,
      input: Input,
      apply: ({ state }) => [Transition.set(state.n, 99)],
    })
    expectUnreplayed(Abstract.checkTransition(State, write))
  })

  it('replays absent fields even when their inner Schema supplies no samples', () => {
    const WithAbsence = Schema.Struct({
      maybeNull: Schema.NullOr(Schema.BigInt),
      maybeOmitted: Schema.optionalKey(Schema.BigInt),
      maybeNone: Schema.Option(Schema.BigInt),
    })
    expect(Schema.is(WithAbsence)({ maybeNull: null, maybeNone: Option.none() })).toBe(true)
    expect(Verdict.isFalse(Abstract.checkInvariant(WithAbsence, neverHolds))).toBe(true)
  })

  it('samples text, empty collections and a second union member for replay', () => {
    const Fixtures = Schema.Struct({
      list: Schema.Array(Schema.Int),
      set: Sets.of(Schema.Literal('tag')),
      choice: Schema.Union([
        Schema.Struct({
          tag: Schema.Literal('first'),
          n: Schema.Literals(Array.from({ length: 65 }, (_, i) => i)),
        }),
        Schema.Struct({ tag: Schema.Literal('second') }),
      ]),
      label: Schema.String.check(Schema.isMinLength(1)),
    })
    const tag = Path.make<typeof Fixtures.Type, 'first' | 'second'>(['choice', 'tag'])
    const state = new AbstractState([], fieldsOf([[[], Fixtures]]))
    expect(
      Option.isSome(invariantCounterexample(state, Fixtures, [], Path.nodeOf(Eq.is(tag, 'first')))),
    ).toBe(true)
  })

  it('samples a text that is not empty where the Schema asks for no length', () => {
    const Label = Schema.Struct({ label: Schema.String })
    const goal = Eq.is(Path.from(Label).label, '')
    const state = new AbstractState([], fieldsOf([[[], Label]]))
    expect(invariantCounterexample(state, Label, [], Path.nodeOf(goal))).toEqual(
      Option.some({ label: 'a' }),
    )
  })

  it.each([false, true])(
    'samples to the limit with a known non-null path (nullable: %s)',
    nullable => {
      const Literal = Schema.Literals(Array.from({ length: 65 }, (_, i) => i))
      const Many = Schema.Struct({ n: nullable ? Schema.NullOr(Literal) : Literal })
      const write = Transition.make({
        state: Many,
        input: Input,
        when: ({ state }) => (nullable ? Opt.isSome(state.n) : Eq.isNot(state.n, 0)),
        apply: () => [],
      })
      const last = nullable ? 63 : 64
      expect(Result.isSuccess(Transition.step(write, { n: last }, {}))).toBe(true)
      const env = Path.from(Schema.Struct({ state: Many }))
      const atLimit = Eq.is(Num.mul(env.state.n, 2), last * 2)
      const step = stepState(Many, ownTransition(write), [], () => []).state
      expect(
        Option.isSome(
          goalCounterexample(step, Many, write, [Path.nodeOf(atLimit)], Path.nodeOf(neverHolds)),
        ),
      ).toBe(true)
    },
  )

  it('replays a guard that pins booleans and text before sampling', () => {
    const Flags = Schema.Struct({
      a: Schema.Boolean,
      b: Schema.Boolean,
      c: Schema.Boolean,
      d: Schema.Boolean,
      e: Schema.Boolean,
      f: Schema.Boolean,
      g: Schema.Boolean,
      label: Schema.String,
    })
    const write = Transition.make({
      state: Flags,
      input: Input,
      when: ({ state }) =>
        Bool.and(
          Bool.and(
            Bool.and(Bool.not(state.a), Bool.not(state.b)),
            Bool.and(Bool.not(state.c), Bool.not(state.d)),
          ),
          Bool.and(
            Bool.and(Bool.not(state.e), Bool.not(state.f)),
            Bool.and(Bool.not(state.g), Eq.is(state.label, 'match')),
          ),
        ),
      apply: () => [],
    })
    const before = {
      a: false,
      b: false,
      c: false,
      d: false,
      e: false,
      f: false,
      g: false,
      label: 'match',
    }
    expect(Result.isSuccess(Transition.step(write, before, {}))).toBe(true)
    expect(Verdict.isFalse(Abstract.checkGoal(Flags, write, { goal: neverHolds }))).toBe(true)
  })

  it('counts a null invariant and a null goal as failures to hold', () => {
    const keep = Transition.make({ state: State, input: Input, apply: () => [] })
    const before = new AbstractState([], fieldsOf([[[], State]]))
    const step = stepState(State, ownTransition(keep), [], () => []).state
    const alwaysNull = Path.nodeOf(Expr.lit(null))
    expect(Option.isSome(invariantCounterexample(before, State, [], alwaysNull))).toBe(true)
    expect(Option.isSome(goalCounterexample(step, State, keep, [], alwaysNull))).toBe(true)
  })

  it('does not use a missing implementation as an invariant or goal counterexample', () => {
    const missing = Operation.define({
      id: 'test.missingPredicate',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Boolean,
      nulls: 'strict',
    })
    const keep = Transition.make({ state: State, input: Input, apply: () => [] })
    const before = new AbstractState([], fieldsOf([[[], State]]))
    const step = stepState(State, ownTransition(keep), [], () => []).state
    const paths = Path.from(Schema.Struct({ next: State }))
    expect(
      Option.isSome(
        invariantCounterexample(before, State, [], Path.nodeOf(missing(Path.from(State).n))),
      ),
    ).toBe(false)
    expect(
      Option.isSome(goalCounterexample(step, State, keep, [], Path.nodeOf(missing(paths.next.n)))),
    ).toBe(false)
  })

  it('cannot refute preservation with guard refusals for 2n = 7', () => {
    expectUnreplayed(Abstract.checkTransition(State, guardedWrite(7, 99)))
  })

  it('refutes preservation for an invalid write with 2n = 6', () => {
    const write = guardedWrite(6, 99)
    expect(Transition.step(write, { n: 3 }, {})).toMatchObject({
      failure: { why: { _tag: 'Invalid' } },
    })
    expect(Verdict.isFalse(Abstract.checkTransition(State, write))).toBe(true)
  })

  it.each([
    { product: 7, expected: 'Unknown' },
    { product: 6, expected: 'False' },
  ])('checks admission to a Schema refined by 2n = $product', ({ product, expected }) => {
    const refined = State.pipe(Expr.refine($ => Eq.is(Num.mul($.n, 2), product)))
    const verdict = Abstract.checkInvariant(refined, neverHolds)
    if (expected === 'Unknown') expectUnreplayed(verdict)
    else expect(Verdict.isFalse(verdict)).toBe(true)
  })

  it('requires a committed step when every emit evaluation is refused', () => {
    const write = refusingEmit(5)
    expect(Transition.step(write, { n: 2 }, {})).toMatchObject({
      failure: { why: { _tag: 'Evaluation' } },
    })
    expectUnreplayed(Abstract.checkGoal(State, write, { goal: neverHolds }))
  })

  it('cannot refute preservation with an emit refusal before output validation', () => {
    expectUnreplayed(Abstract.checkTransition(State, refusingEmit(99)))
  })

  it('replays a committed input after an emit refuses another input', () => {
    const divisor = Schema.Struct({ n: Schema.Literals([0, 1]) })
    const write = Transition.make({
      state: State,
      input: divisor,
      when: ({ state }) => Eq.is(state.n, 5),
      apply: ({ state }) => [Transition.set(state.n, 2)],
      emits: ({ state, input }) => [Transition.emit('Remainder', { n: Num.rem(state.n, input.n) })],
    })
    const env = Path.from(Schema.Struct({ state: State, input: divisor, next: State }))
    const goal = Eq.is(env.next.n, 5)
    expect(Transition.step(write, { n: 5 }, { n: 0 })).toMatchObject({
      failure: { why: { _tag: 'Evaluation' } },
    })
    expect(Result.isSuccess(Transition.step(write, { n: 5 }, { n: 1 }))).toBe(true)
    expect(Verdict.isFalse(Abstract.checkGoal(State, write, { goal }))).toBe(true)
  })

  it('requires every assumption to hold for the committed step', () => {
    const write = guardedWrite(6, 5)
    const env = Path.from(Schema.Struct({ state: State, input: Input }))
    const assume = Eq.is(Num.mul(env.state.n, 4), 16)
    expect(Verdict.isFalse(Abstract.checkGoal(State, write, { goal: neverHolds }))).toBe(true)
    expectUnreplayed(Abstract.checkGoal(State, write, { assume: [assume], goal: neverHolds }))
  })

  it('requires a committed step when the written state is invalid', () => {
    expectUnreplayed(Abstract.checkGoal(State, guardedWrite(6, 99), { goal: neverHolds }))
  })

  it.each(['None', 'Some'])('replays a supplied Option.%s', presence => {
    const write = Transition.make({
      state: State,
      input: Input,
      supplied: { amount: Schema.Option(Schema.Literal(1)) },
      when: ({ supplied }) =>
        presence === 'Some' ? Opt.isSome(supplied.amount) : Opt.isNone(supplied.amount),
      apply: ({ state }) => [Transition.set(state.n, 99)],
    })
    expect(Verdict.isFalse(Abstract.checkTransition(State, write))).toBe(true)
  })
})

describe("a checker's False carries the counterexample it replayed", () => {
  const witnessOf = (verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>) =>
    Verdict.isFalse(verdict) ? verdict.witness : Option.none()

  it('checkInvariant names the state by its fields, and the goal is false there', () => {
    const goal = Ord.gt(Path.from(State).n, 10)
    const state = Option.getOrElse(witnessOf(Abstract.checkInvariant(State, goal)), () => ({}))
    if (!Schema.is(State)(state)) throw new Error(`a witness the Schema refuses: ${String(state)}`)
    expect(Expr.evalResult(goal, state)).toEqual(Result.succeed(false))
  })

  it('checkTransition names the state the step breaks the Schema from', () => {
    const write = guardedWrite(6, 99)
    const witness = witnessOf(Abstract.checkTransition(State, write))
    expect(Option.map(witness, found => under(found, 'state'))).toEqual(Option.some({ n: 3 }))
    expect(refusedInvalid(Transition.run(write, { n: 3 }, {}))).toBe(true)
  })

  it('checkGoal names the state a step leaves the goal false from', () => {
    const keep = Transition.make({ state: State, input: Input, apply: () => [] })
    const state = Option.match(witnessOf(Abstract.checkGoal(State, keep, { goal: neverHolds })), {
      onNone: () => undefined,
      onSome: found => under(found, 'state'),
    })
    expect(Schema.is(State)(state)).toBe(true)
  })
})
