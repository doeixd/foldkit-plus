/**
 * K31 (#704): a transition lifted along a nullable path is refused where the
 * state holds no child as a guard that is false, whatever the child's guard
 * is, and the child's guard is not evaluated there.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Ord, Path, Transition } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Prove from '../src/prove.js'
import * as Verdict from '../src/verdict.js'

const Child = Schema.Struct({ n: Schema.Int })
type Child = typeof Child.Type
const Outer = Schema.Struct({ child: Schema.NullOr(Child), other: Schema.Int })
type Outer = typeof Outer.Type
const Input = Schema.Struct({ by: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })) })
const Small = Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }))
/** A function with a contract: its parameter must be an integer, which a child that is not there is not. */
const positive = Fn.params({ x: Schema.Int }).body(({ x }) => Ord.gt(x, 0))
const child = Path.make<Outer, Child>(['child'], Option.some(Child.ast))

const plain = Transition.make({
  state: Child,
  input: Input,
  when: ({ state }) => Ord.gt(state.n, 0),
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
})
const contracted = Transition.make({
  state: Child,
  input: Input,
  when: ({ state }) => positive({ x: state.n }),
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
})

const guards = [
  { name: 'a plain guard', child: plain },
  { name: 'a guard that calls a contracted function', child: contracted },
]

describe('Transition.lift over a nullable path (#704)', () => {
  it.each(guards)('refuses an absent child as a false guard, with $name', ({ child: tr }) => {
    const refused = Transition.step(
      Transition.lift(child, tr),
      { child: null, other: 0 },
      { by: 1 },
    )
    expect(Result.isFailure(refused) && refused.failure.why).toEqual({
      _tag: 'Guard',
      answer: false,
    })
  })

  it.each(guards)('gives the child step over a present child, with $name', ({ child: tr }) => {
    const lifted = Transition.lift(child, tr)
    for (const n of [-1, 0, 1, 5]) {
      const outer = Transition.step(lifted, { child: { n }, other: 7 }, { by: 2 })
      const inner = Transition.step(tr, { n }, { by: 2 })
      expect(
        Result.map(outer, ({ state }) => state),
        `n = ${n}`,
      ).toEqual(Result.map(inner, ({ state }) => ({ child: state, other: 7 })))
    }
  })

  it('is proved well defined with either guard', async () => {
    const BoundedChild = Schema.Struct({ n: Small })
    const Bounded = Schema.Struct({ child: Schema.NullOr(BoundedChild), other: Small })
    const at = Path.make<typeof Bounded.Type, typeof BoundedChild.Type>(
      ['child'],
      Option.some(BoundedChild.ast),
    )
    const resets = [
      Transition.make({
        state: BoundedChild,
        input: Schema.Struct({}),
        when: ({ state }) => Ord.gt(state.n, 0),
        apply: ({ state }) => [Transition.set(state.n, 1)],
      }),
      Transition.make({
        state: BoundedChild,
        input: Schema.Struct({}),
        when: ({ state }) => positive({ x: state.n }),
        apply: ({ state }) => [Transition.set(state.n, 1)],
      }),
    ]
    const verdicts = await Promise.all(
      resets.map(tr => Effect.runPromise(Prove.transition(Bounded, Transition.lift(at, tr)))),
    )
    expect(verdicts.map(Verdict.isTrue)).toEqual([true, true])
  })
})
