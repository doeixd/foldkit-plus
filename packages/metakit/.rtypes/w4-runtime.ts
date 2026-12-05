import { Result, Schema } from 'effect'
import * as Machine from './head/src/machine.js'
const M = Machine.make({
  states: Machine.states({ Empty: {}, Open: { note: Schema.String, tag: Schema.String } }),
  start: ({ state }) => state.Empty(),
  transitions: ({ state, from }) => ({
    Enter: from(state.Empty).to(state.Open, () => ({ note: 'n', tag: 't', nte: 'typo' })),
  }),
})
const r = Machine.dispatch(M, M.states.Empty(), { _tag: 'Enter', input: {} })
console.log('enter:', JSON.stringify(Result.getOrThrow(r).state))
try {
  const M2 = Machine.make({
    states: Machine.states({ Open: { note: Schema.String, tag: Schema.String } }),
    transitions: ({ state, from }) => ({
      Stay: from(state.Open).to(state.Open, () => ({ note: 'n', nte: 'typo' })),
    }),
  })
  console.log('stay built', Object.keys(M2.transitions))
  const r2 = Machine.dispatch(M2, M2.states.Open({ note: 'a', tag: 'b' }), {
    _tag: 'Stay',
    input: {},
  })
  console.log('stay:', JSON.stringify(r2))
} catch (e) {
  console.log('stay threw:', (e as Error).message)
}
