import { Schema } from 'effect'
import { Expr, Node, Num, Transition, Verdict } from '@doeixd/metakit'
import type { NoSupplied, TransitionDef } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { expectTypeOf } from 'vitest'

const State = Schema.Struct({ total: Schema.Int, limit: Schema.Int })
const Add = Transition.make({
  state: State,
  input: Schema.Struct({ amount: Schema.Int }),
  when: ({ state, input }) => Num.lte(Num.add(state.total, input.amount), state.limit),
  apply: ({ state, input }) => [Transition.add(state.total, input.amount)],
})
const machine = Machine.make({ state: State, transitions: { Add } })
// Typed by its Type, as a transition handed around by its type is: the state is not read off the Schema.
const typed: TransitionDef<
  { readonly total: number; readonly limit: number },
  { readonly amount: number },
  never,
  NoSupplied
> = Add

// The state type comes from the transition, so a state missing a required field needs no type arguments.
const whole = { total: 1, limit: 5 }
const { limit: _, ...known } = whole
const verdict = Transition.can(typed, { state: known })
expectTypeOf(verdict).toEqualTypeOf<Verdict.Verdict<Node.Refusal>>()
Transition.can(typed, { state: { total: 1 }, input: { amount: 2 } })
// An environment with nothing known is still a partial environment.
Transition.can(typed, {})

// @ts-expect-error a known field of the wrong type is an error, not a reinterpretation of the state
Transition.can(typed, { state: { total: 'many' } })
// @ts-expect-error an input field of the wrong type is an error
Transition.can(typed, { input: { amount: 'two' } })

// Machine.affordances takes its state the same way.
Machine.affordances(machine, known)
// @ts-expect-error a known field of the wrong type is an error
Machine.affordances(machine, { total: 'many' })

// Expr.judge and Expr.residualize read the environment type off the expression alone.
Expr.judge(typed.when, { state: known })
Expr.residualize(typed.when, { state: known })
// @ts-expect-error a known field of the wrong type is an error
Expr.judge(typed.when, { state: { total: 'many' } })
