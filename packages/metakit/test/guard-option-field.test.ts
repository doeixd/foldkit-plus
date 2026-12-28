import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Machine from '../src/machine.js'
import * as Opt from '../src/ops/opt.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'
import { shapes } from './support/shapes.js'

it.each(shapes.optionField.schemas)(
  'can, intent and affordances agree with a step on both stored Options (shape %#)',
  o => {
    const State = Schema.Struct({ o })
    const guarded = (present: boolean) =>
      Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: ({ state }) => (present ? Opt.isSome(state.o) : Opt.isNone(state.o)),
        apply: () => [],
      })
    const machine = Machine.make({
      state: State,
      transitions: { Present: guarded(true), Absent: guarded(false) },
    })
    const { Present, Absent } = machine.transitions
    const some = [Option.some(0), Option.some({ x: 0 })].find(Schema.is(o))
    if (some === undefined) throw new Error('Add a present example for this Option Schema')
    for (const { state, enabled, disabled } of [
      { state: { o: Option.none() }, enabled: Absent, disabled: Present },
      { state: { o: some }, enabled: Present, disabled: Absent },
    ]) {
      expect(Schema.is(State)(state)).toBe(true)
      expect(Machine.affordances(machine, state)).toEqual({
        available: [enabled.name],
        disabled: [disabled.name],
        pending: [],
      })
      for (const arm of [enabled, disabled]) {
        const intent = Machine.intent(arm)
        const step = Transition.step(arm, state, {})
        expect(Machine.dispatch(machine, state, intent.message({}))).toEqual(step)
        expect(Result.isSuccess(step)).toBe(arm === enabled)
        if (Result.isFailure(step)) {
          expect(step.failure.why).toEqual({ _tag: 'Guard', answer: false })
        }
        const can = Transition.can(arm, { state, input: {} })
        if (Result.isSuccess(step)) expect(Verdict.isTrue(can)).toBe(true)
        else expect(can).toEqual(Verdict.False())
        expect(intent.can({ state })).toEqual(can)
      }
    }
  },
)
