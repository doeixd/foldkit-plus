import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Opt, Transition, Verdict } from '@doeixd/metakit'
import * as Pairs from '@doeixd/metakit/pairs'
import { optionFields } from './support/optionFields.js'

it.each(optionFields)(
  'checks commuting orders and second runs against Option guards (shape %#)',
  ({ o, some }) => {
    const state = Schema.Struct({ o, marked: Schema.Boolean, saved: Schema.Boolean })
    const input = Schema.Struct({})
    const save = Transition.make({
      state,
      input,
      apply: ({ state }) => [Transition.set(state.saved, true)],
    })
    const clear = Transition.make({
      state,
      input,
      when: ({ state }) => Opt.isSome(state.o),
      apply: ({ state }) => [Transition.set(state.o, null)],
    })
    const run = (arm: typeof save, before: typeof state.Type) =>
      Result.getOrThrow(Transition.step(arm, before, {})).state

    const full = state.make({ o: some, marked: false, saved: false })
    const cleared = run(clear, full)
    expect(cleared).toEqual({ ...full, o: Option.none() })
    expect(Verdict.isUnknown(Pairs.idempotent(clear))).toBe(true)
    const again = Transition.step(clear, cleared, {})
    expect(Result.isFailure(again) && again.failure.why).toEqual({ _tag: 'Guard', answer: false })

    for (const present of [true, false]) {
      const before = present ? full : cleared
      const mark = Transition.make({
        state,
        input,
        when: ({ state }) => (present ? Opt.isSome(state.o) : Opt.isNone(state.o)),
        apply: ({ state }) => [Transition.set(state.marked, true)],
      })
      expect(Verdict.isTrue(Pairs.commutes(mark, save))).toBe(true)
      const marked = run(mark, before)
      const both = run(save, marked)
      expect(both).toEqual({ ...before, marked: true, saved: true })
      expect(run(mark, run(save, before))).toEqual(both)
      expect(Verdict.isTrue(Pairs.idempotent(mark))).toBe(true)
      expect(run(mark, marked)).toEqual(marked)

      // The same clear disables one guard and enables its complement.
      expect(Verdict.isUnknown(Pairs.commutes(mark, clear))).toBe(true)
      expect(Verdict.isUnknown(Pairs.commutes(clear, mark))).toBe(true)
      const successfulOrder = present ? run(clear, marked) : marked
      expect(successfulOrder).toEqual({ ...cleared, marked: true })
      const refused = Transition.step(mark, present ? cleared : full, {})
      expect(Result.isFailure(refused) && refused.failure.why).toEqual({
        _tag: 'Guard',
        answer: false,
      })
    }
  },
)
