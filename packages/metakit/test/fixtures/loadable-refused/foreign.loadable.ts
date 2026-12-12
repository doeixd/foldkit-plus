// A transition that calls a custom operation, which the bundle profile a page loads holds no form of.
import { Schema } from 'effect'
import * as Operation from '@doeixd/metakit/operation'
import * as Transition from '@doeixd/metakit/transition'

const bump = Operation.define({
  id: 'test.bump',
  version: 1,
  args: [Schema.Int] as const,
  returns: Schema.Int,
})

export const Bump = Transition.make({
  state: Schema.Struct({ count: Schema.Int }),
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.count, bump(state.count))],
})
