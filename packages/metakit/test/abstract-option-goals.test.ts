import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Bool, Expr, Opt, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { shapes } from './support/shapes.js'

it.each(shapes.optionField.schemas)(
  'checks both forms of optionField %# against evaluation and the step',
  o => {
    const State = Schema.Struct({ o, present: Schema.Boolean })
    const input = Schema.Struct({})
    const s = Path.from(State)
    const env = Path.forEnv({ state: State, input, next: State })
    const some = Schema.is(o)(Option.some(3)) ? Option.some(3) : Option.some({ x: 3 })
    // Start with the opposite flag so that reading the old state fails either goal.
    const states = [
      State.make({ o: Option.none<never>(), present: true }),
      State.make({ o: some, present: false }),
    ]

    const none = Opt.isNone(s.o)
    const held = Opt.isSome(s.o)
    const either = Bool.or(none, held)
    for (const [goal, expected] of [
      [either, true],
      [Bool.not(either), false],
    ] as const) {
      for (const state of states) expect(Expr.evaluate(goal, state)).toBe(expected)
      const verdict = Abstract.checkInvariant(State, goal)
      expect(expected ? Verdict.isTrue(verdict) : Verdict.isFalse(verdict)).toBe(true)
    }

    for (const state of states) {
      const present = !state.present
      expect(Expr.evaluate(held, state)).toBe(present)
      const Check = Transition.make({
        state: State,
        input,
        when: ({ state }) => (present ? Opt.isSome(state.o) : Opt.isNone(state.o)),
        apply: ({ state }) => [Transition.set(state.present, Opt.isSome(state.o))],
      })
      const next = Result.getOrThrow(Transition.step(Check, state, {})).state
      expect(next.present).toBe(present)
      const goal = present ? env.next.present : Bool.not(env.next.present)
      expect(Expr.evaluate(goal, { state, input: {}, next })).toBe(true)
      const verdict = Abstract.checkGoal(State, Check, { goal })
      if (!Verdict.isTrue(verdict)) throw new Error(`expected True, got ${verdict._tag}`)
      expect(Option.getOrThrow(verdict.evidence).vacuous).toBeUndefined()
    }
  },
)
