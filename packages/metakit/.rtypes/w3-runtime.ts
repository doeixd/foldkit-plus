import { Result, Schema } from 'effect'
import * as Machine from './head/src/machine.js'
import { Checkout } from './head/test/support/statesCart.js'
const M = Machine.make({
  states: Machine.states({ Empty: {}, Open: { checkout: Checkout, note: Schema.String } }),
  start: ({ state }) => state.Empty(),
  transitions: ({ state, from }) => ({
    // @ts-expect-error excess child member (if the type refuses it)
    W3: from(state.Empty).to(state.Open, () => ({
      note: 'n',
      checkout: Checkout.states.Paying({ orderId: 'given' }),
    })),
  }),
})
const r = Machine.dispatch(M, M.states.Empty(), { _tag: 'W3', input: {} })
console.log(JSON.stringify(Result.getOrThrow(r).state))
