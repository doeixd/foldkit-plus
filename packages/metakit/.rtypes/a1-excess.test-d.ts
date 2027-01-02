import { Schema } from 'effect'
import * as Machine from '@doeixd/metakit/machine'
import { Checkout } from './head/test/support/statesCart.js'

Machine.make({
  states: Machine.states({ Empty: {}, Open: { checkout: Checkout, note: Schema.String } }),
  transitions: ({ state, from }) => ({
    // @ts-expect-error staying in Open, writing the child beside a field (runtime throws at make)
    W1b: from(state.Open).to(state.Open, () => ({ note: 'x', checkout: Checkout.states.Idle() })),
    // @ts-expect-error a field Open does not hold, beside one it does
    W4: from(state.Empty).to(state.Open, () => ({ note: 'x', nte: 'y' })),
  }),
})
