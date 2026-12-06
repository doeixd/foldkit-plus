// Shared definitions for the lowered fixture so the test can compute their executable hashes.
import { Schema } from 'effect'
import * as Machine from '@doeixd/metakit/machine'
import * as Num from '@doeixd/metakit/num'
import * as Ord from '@doeixd/metakit/ord'
import * as Transition from '@doeixd/metakit/transition'

export const Counter = Schema.Struct({ count: Schema.Int })

export const increment = Transition.make({
  state: Counter,
  input: Schema.Struct({ by: Schema.Int }),
  when: ({ state }) => Ord.lt(state.count, 10),
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
})

export const counterMachine = Machine.make({
  state: Counter,
  transitions: { Increment: increment },
})
