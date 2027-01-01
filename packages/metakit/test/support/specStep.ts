import { Path, Transition, type TransitionDef } from '@doeixd/metakit'
import { specStep as interpret } from '../spec/step.js'

/** Pass only syntax to the independent step. It owns every decision about the given values. */
export const specStep = <State, Input, Emit, Supplied>(
  transition: TransitionDef<State, Input, Emit, Supplied>,
  state: unknown,
  input: unknown,
  supplied: unknown,
) => {
  if (!Transition.isTransition(transition)) throw new Error('expected a MetaKit transition')
  const { stateSchema, inputSchema, suppliedSchema, carried, emits, when, writes } = transition
  return interpret(
    {
      stateSchema,
      inputSchema,
      suppliedSchema,
      carried,
      emits,
      when: Path.nodeOf(when),
      writes: writes.map(({ target, value }) => ({ target, value: Path.nodeOf(value) })),
    },
    state,
    input,
    supplied,
  )
}
