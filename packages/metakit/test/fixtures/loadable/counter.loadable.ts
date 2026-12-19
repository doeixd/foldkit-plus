// Two transitions for a page, built over their Schemas as anywhere else.
import * as Bool from '@doeixd/metakit/bool'
import * as Eq from '@doeixd/metakit/eq'
import * as Num from '@doeixd/metakit/num'
import * as Ord from '@doeixd/metakit/ord'
import * as Transition from '@doeixd/metakit/transition'
import { By, Counter, moving } from './state.js'

export const Add = Transition.make({
  state: Counter,
  input: By,
  when: ({ state }) => Bool.and(Eq.is(state.status, moving), Ord.lt(state.count, 100)),
  apply: ({ state, input }) => [
    Transition.set(state.count, Num.add(state.count, input.by)),
    Transition.set(state.last, input.by),
  ],
})

export const Reset = Transition.make({
  state: Counter,
  input: By,
  when: ({ input }) => Eq.is(input.by, 0),
  apply: ({ state }) => [Transition.set(state.count, 0)],
})
