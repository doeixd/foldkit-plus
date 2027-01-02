import { Effect, Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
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
const positive = Ord.gte(Path.from(S).n, 0)
/** What an expression evaluates to. */
type ValueOf<E> = E extends Expr.Expr<never, infer A> ? A : never
type Total = ValueOf<typeof total>
type Positive = ValueOf<typeof positive>
declare const plan: Change.Plan<number>

interface Solver {
  readonly solver: true
}
declare const decide: Change.Decider<Solver>

describe('Change.plan', () => {
  it('infers the value type from the value, with no annotation', () => {
    expectTypeOf(Change.plan(Bump, total)).toEqualTypeOf<
      Effect.Effect<Change.Plan<Total>, never, never>
    >()
    expectTypeOf(
      Change.plan(Bump, total, { facts: Abstract.facts({ state: S, input: In }) }),
    ).toEqualTypeOf<Effect.Effect<Change.Plan<Total>, never, never>>()
  })

  it('carries what a decider needs', () => {
    expectTypeOf(Change.plan(Bump, total, { decide })).toEqualTypeOf<
      Effect.Effect<Change.Plan<Total>, never, Solver>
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

describe('Change.plans', () => {
  const planned = Change.plans({ transitions: [Bump], values: { total, positive } })

  it('gives each value its plan at its key, typed by the value', () => {
    type Row = Effect.Success<typeof planned>['rows'][number]
    expectTypeOf<Row['plans']['total']>().toEqualTypeOf<Change.Planned<Total>>()
    expectTypeOf<Row['plans']['positive']>().toEqualTypeOf<Change.Planned<Positive>>()
    expectTypeOf<Row['transition']>().toEqualTypeOf<typeof Bump>()
  })

  it('keeps a tuple a tuple', () => {
    const tuple = Change.plans({ transitions: [Bump], values: [total, positive] })
    type Plans = Effect.Success<typeof tuple>['rows'][number]['plans']
    expectTypeOf<Plans[0]>().toEqualTypeOf<Change.Planned<Total>>()
    expectTypeOf<Plans[1]>().toEqualTypeOf<Change.Planned<Positive>>()
  })

  it('refuses a transition over another state than the values', () => {
    const Elsewhere = Transition.make({
      state: Other,
      input: In,
      apply: ({ state, input }) => [Transition.set(state.x, input.by)],
    })
    const mixed = () => {
      // @ts-expect-error the transition is over another state than the values
      Change.plans({ transitions: [Elsewhere], values: { total } })
    }
    expectTypeOf(mixed).toBeFunction()
  })
})

describe('Change.next', () => {
  it('infers the value from the plan', () => {
    expectTypeOf(
      Change.next(plan, { held: 1, before: {}, evaluate: () => 2 }),
    ).toEqualTypeOf<number>()
  })

  it('refuses a held value of another type than the plan', () => {
    const wrong = () => {
      // @ts-expect-error a plan for a number does not take text as the value held
      Change.next(plan, { held: 'one', before: {}, evaluate: () => 2 })
    }
    expectTypeOf(wrong).toBeFunction()
  })
})
