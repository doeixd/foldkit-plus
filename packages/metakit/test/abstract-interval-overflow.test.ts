/**
 * An interval operation on non-empty operands is never empty. A product whose
 * corners overflow to one infinity once came out empty, which the checker
 * reads as a contradiction and so proved goals about a state evaluation
 * refuses.
 */
import { Result, Schema } from 'effect'
import { Expr, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract, Interval } from '@doeixd/metakit/abstract'
import { describe, expect, it } from 'vitest'

const pinned = (value: number) =>
  Schema.Finite.check(Schema.isBetween({ minimum: value, maximum: value }))

const HUGE = 1e308

describe('Interval.mul of corners that overflow', () => {
  it.each([
    ['both positive', 1e308, 1e308, 1e308, 1e308],
    ['one negative', 1e308, 1e308, -1e308, -1e308],
    ['both negative', -1e308, -1e308, -1e308, -1e308],
    ['a range', 1e200, 1e308, 1e200, 1e308],
    ['mixed signs', -1e308, 1e308, 1e308, 1e308],
  ])('is not empty: %s', (_, alo, ahi, blo, bhi) => {
    const product = Interval.mul({ lo: alo, hi: ahi }, { lo: blo, hi: bhi })
    expect(Interval.isBottom(product)).toBe(false)
    expect(Number.isNaN(product.lo) || Number.isNaN(product.hi)).toBe(false)
  })

  it('keeps the infinite end it overflowed to', () => {
    expect(Interval.mul({ lo: HUGE, hi: HUGE }, { lo: -HUGE, hi: -HUGE })).toEqual({
      lo: -Infinity,
      hi: -Infinity,
    })
  })
})

describe('a goal about an overflowing product', () => {
  const State = Schema.Struct({ a: pinned(HUGE), b: pinned(-HUGE) })
  const state = { a: HUGE, b: -HUGE }
  const $ = Path.from(State)
  const goal = Ord.gt(Num.mul($.a, $.b), 0)

  it('is refused by evaluation on a state the Schema admits', () => {
    expect(Schema.is(State)(state)).toBe(true)
    expect(Result.isFailure(Expr.evalResult(goal, state))).toBe(true)
  })

  it('is not proved for the state', () => {
    expect(Verdict.isTrue(Abstract.checkInvariant(State, goal))).toBe(false)
  })

  it('is not proved for a step', () => {
    const Idle = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: () => [],
    })
    const step = Path.forEnv({ state: State }).state
    const stepGoal = Ord.gt(Num.mul(step.a, step.b), 0)
    expect(Verdict.isTrue(Abstract.checkGoal(State, Idle, { goal: stepGoal }))).toBe(false)
  })
})

describe('an ordinary product', () => {
  it('still proves', () => {
    const State = Schema.Struct({
      a: Schema.Finite.check(Schema.isBetween({ minimum: 2, maximum: 3 })),
      b: Schema.Finite.check(Schema.isBetween({ minimum: 5, maximum: 7 })),
    })
    const $ = Path.from(State)
    expect(Abstract.checkInvariant(State, Ord.gt(Num.mul($.a, $.b), 0))._tag).toBe('True')
  })
})
