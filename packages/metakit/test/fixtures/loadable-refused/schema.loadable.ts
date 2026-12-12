// A definitions module that also exports a Schema, which a page would get in place of nothing.
import { Schema } from 'effect'
import * as Transition from '@doeixd/metakit/transition'

export const State = Schema.Struct({ count: Schema.Int })

export const Clear = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.count, 0)],
})
