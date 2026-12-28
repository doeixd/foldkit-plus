import { Opt, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { optionFields } from './support/optionFields.js'
import { printed } from './support/stepReaders.js'

it.each(optionFields)('compiled steps copy both stored Options (shape %#)', async ({ o, some }) => {
  const State = Schema.Struct({ o, copy: o, present: Schema.Boolean })
  const copy = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(state.present, Opt.isSome(state.o)),
      Transition.set(state.copy, state.o),
    ],
  })
  const machine = Machine.make({ state: State, transitions: { Copy: copy } })
  const message = Machine.intent(machine.transitions.Copy).message({})
  const step = Compile.transition(copy)
  const dispatch = Compile.machine(machine)
  const pageStep = await printed(step)
  const pageDispatch = await printed(dispatch)
  // A page stores the decoded Option even when OptionFromNullOr accepts a nullable input.
  const wire = Schema.encodeSync(Schema.toCodecJson(Schema.toType(State)))
  for (const state of [
    State.make({ o: Option.none<never>(), copy: some, present: true }),
    State.make({ o: some, copy: Option.none<never>(), present: false }),
  ]) {
    const reference = Result.getOrThrow(Transition.step(copy, state, {}))
    expect(Result.getOrThrow(Machine.dispatch(machine, state, message))).toEqual(reference)
    expect(reference.state).toEqual({ o: state.o, copy: state.o, present: !state.present })
    const expected = {
      ok: true,
      state: reference.state,
      emitted: reference.emitted,
      writes: [['present'], ['copy']],
    }
    expect(step(state, {})).toEqual(expected)
    expect(dispatch(state, message)).toEqual(expected)
    const page = { ...expected, state: wire(reference.state) }
    expect(pageStep(wire(state), {})).toEqual(page)
    expect(pageDispatch(wire(state), message)).toEqual(page)
  }
  const refused = await Effect.runPromise(
    Effect.flip(Artifact.encodeLoadable(copy, { profile: Language.safeIntK3 })),
  )
  expect(refused).toMatchObject({
    _tag: 'BundleRefusedError',
    refusals: [
      { at: 'state.o', reason: 'slot', detail: 'state.o is an Option' },
      { at: 'write:copy', reason: 'write', detail: 'state.copy is an Option' },
    ],
  })
})
