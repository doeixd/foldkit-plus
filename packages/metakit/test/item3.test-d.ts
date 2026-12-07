import { Effect, Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Expr, Num, Path, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Change from '@doeixd/metakit/change'

const S = Schema.Struct({ n: Schema.Int, m: Schema.Int })
const Other = Schema.Struct({ x: Schema.Int })
const In = Schema.Struct({ by: Schema.Int })
const Bump = Transition.make({
  state: S,
  input: In,
  apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
})
const total = Num.add(Path.from(S).n, Path.from(S).m)

interface Solver {
  readonly solver: true
}
declare const decide: Change.Decider<Solver>

describe('Change.plan', () => {
  it('infers from the transition and the value, with no annotation', () => {
    expectTypeOf(Change.plan(Bump, total)).toEqualTypeOf<Effect.Effect<Change.Plan, never, never>>()
    expectTypeOf(
      Change.plan(Bump, total, { facts: Abstract.facts({ state: S, input: In }) }),
    ).toEqualTypeOf<Effect.Effect<Change.Plan, never, never>>()
  })

  it('carries what a decider needs', () => {
    expectTypeOf(Change.plan(Bump, total, { decide })).toEqualTypeOf<
      Effect.Effect<Change.Plan, never, Solver>
    >()
  })

  it('refuses a value over another state, or over the environment', () => {
    const other = () => {
      // @ts-expect-error a derived value over another state
      Change.plan(Bump, Path.from(Other).x)
    }
    const overEnv = Expr.in({ state: S }, ({ state }) => state.n)
    const env = () => {
      // @ts-expect-error a derived value is over the state, not the environment
      Change.plan(Bump, overEnv)
    }
    const facts = () => {
      // @ts-expect-error facts about another environment
      Change.plan(Bump, total, { facts: Abstract.facts({ state: Other }) })
    }
    expectTypeOf(other).toBeFunction()
    expectTypeOf(env).toBeFunction()
    expectTypeOf(facts).toBeFunction()
  })
})
