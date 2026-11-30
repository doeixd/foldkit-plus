import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Null, Num, Transition } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'

const options = { timeoutMs: 20_000 }

/** Whether a step from `before` leaves a state `schema` refuses: what a refutation must replay. */
const breaks = <S>(
  schema: Schema.Codec<S>,
  tr: Transition.Transition<S, {}, never>,
  before: S,
): boolean => {
  const stepped = Transition.run(tr, before, {})
  return Result.isSuccess(stepped) && !Schema.is(schema)(stepped.success)
}

// The solver holds a union as a token, so a computed write into one is checked against its
// members. Each state Schema is typed wider than it admits, as a Schema read from data would
// be, so a write may leave the set; no reader before the solver decides a coalesce.
describe('Prove.transition of a computed write into a union field', () => {
  it('proves a value that stays in a set of texts, and refutes one that leaves it', async () => {
    const Stage: Schema.Codec<{ readonly stage: string }> = Schema.Struct({
      stage: Schema.Literals(['draft', 'review', 'done']),
    })
    const fromDraft = (then: string) =>
      Transition.make({
        state: Stage,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.set(
            state.stage,
            Null.coalesce(
              Expr.when(Eq.is(state.stage, 'draft'), {
                then: Expr.lit(then),
                else: Expr.lit(null),
              }),
              'done',
            ),
          ),
        ],
      })
    const leave = fromDraft('gone')
    expect(breaks(Stage, leave, { stage: 'draft' })).toBe(true)
    const verdicts = await Effect.runPromise(
      Effect.all([
        Prove.transition(Stage, fromDraft('review'), options),
        Prove.transition(Stage, leave, options),
      ]),
    )
    expect(verdicts.map(verdict => verdict._tag)).toEqual(['True', 'False'])
  }, 30_000)

  it('proves a number that a set of texts and numbers takes, and refutes one it does not', async () => {
    const Slot: Schema.Codec<{ readonly k: number; readonly slot: number | string }> =
      Schema.Struct({
        k: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
        slot: Schema.Literals(['none', 1, 2]),
      })
    const shift = (by: number) =>
      Transition.make({
        state: Slot,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.slot, Num.add(state.k, by))],
      })
    expect(breaks(Slot, shift(2), { k: 1, slot: 'none' })).toBe(true)
    const verdicts = await Effect.runPromise(
      Effect.all([
        Prove.transition(Slot, shift(1), options),
        Prove.transition(Slot, shift(2), options),
      ]),
    )
    expect(verdicts.map(verdict => verdict._tag)).toEqual(['True', 'False'])
  }, 30_000)

  it('does not prove a number that may be a fraction fits Union(Int, String)', async () => {
    // Machine #94 of seed 20261207: an input that may be NaN reaches the solver past Tier 3.
    const Mixed = Schema.Struct({ mix: Schema.Union([Schema.Int, Schema.String]) })
    const negate = Transition.make({
      state: Mixed,
      input: Schema.Struct({ i: Schema.Number }),
      apply: ({ state, input }) => [Transition.set(state.mix, Num.neg(input.i))],
    })
    const stepped = Transition.run(negate, { mix: 0 }, { i: 0.5 })
    expect(Result.isSuccess(stepped) && !Schema.is(Mixed)(stepped.success)).toBe(true)
    const verdict = await Effect.runPromise(Prove.transition(Mixed, negate, options))
    expect(verdict._tag).not.toBe('True')
  }, 30_000)

  it('does not prove a write into a set whose own check refuses a member', async () => {
    const NotTwo = Schema.makeFilter((u: number | string) => u !== 2, { expected: 'not 2' })
    const Slot: Schema.Codec<{ readonly k: number; readonly slot: number | string }> =
      Schema.Struct({
        k: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
        slot: Schema.Literals(['none', 1, 2]).check(NotTwo),
      })
    const step = Transition.make({
      state: Slot,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.slot, Num.add(state.k, 1))],
    })
    expect(breaks(Slot, step, { k: 1, slot: 'none' })).toBe(true)
    const verdict = await Effect.runPromise(Prove.transition(Slot, step, options))
    expect(verdict._tag).not.toBe('True')
  }, 30_000)
})
