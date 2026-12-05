// A counter's step lowered to plain code, beside a transition the page loads as it is.
import { Schema } from 'effect'
import * as Compile from '@doeixd/metakit/compile'
import * as Num from '@doeixd/metakit/num'
import * as Ord from '@doeixd/metakit/ord'
import * as Transition from '@doeixd/metakit/transition'

const Counter = Schema.Struct({ count: Schema.Int })

export const Increment = Compile.transition(
  Transition.make({
    state: Counter,
    input: Schema.Struct({ by: Schema.Int }),
    when: ({ state }) => Ord.lt(state.count, 10),
    apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
  }),
)
