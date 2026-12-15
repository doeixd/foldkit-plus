import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Opt, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'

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

const expectUnreplayed = (verdict: Verdict.Verdict<never>) => {
  expect(verdict).toMatchObject({
    _tag: 'Unknown',
    obligation: {
      value: { kind: 'unreplayed', detail: expect.stringContaining('counterexample') },
    },
  })
}

describe('public checker refutations require reference replay', () => {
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
