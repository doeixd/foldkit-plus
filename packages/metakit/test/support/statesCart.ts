// The MetaKit UI design's checkout and cart, written with `Machine.make({ states: Machine.states(…) })`:
// the checkout of its section 4 without `runs` (work in flight, a later item),
// and the cart of its example without `derive` (derived members, a later item).
import { Schema } from 'effect'
import { Arr, Eq, Num, Ord, Transition } from '../../src/index.js'
import * as Machine from '../../src/machine.js'

const OrderId = Schema.String
const Receipt = Schema.String

export const Checkout = Machine.make({
  states: Machine.states({
    Idle: {},
    Paying: { orderId: OrderId },
    Paid: { receipt: Receipt },
    Declined: { reason: Schema.String },
  }),
  start: ({ state }) => state.Idle(),
  transitions: ({ state, on }) => ({
    Pay: on(Schema.Struct({ orderId: OrderId }))
      .from(state.Idle)
      .to(state.Paying, ({ input }) => input),
    Settled: on(Schema.Struct({ orderId: OrderId, receipt: Receipt }))
      .from(state.Paying)
      .when(({ state, input }) => Eq.is(state.orderId, input.orderId))
      .to(state.Paid, ({ input }) => ({ receipt: input.receipt })),
    Refused: on(Schema.Struct({ orderId: OrderId, reason: Schema.String }))
      .from(state.Paying)
      .when(({ state, input }) => Eq.is(state.orderId, input.orderId))
      .to(state.Declined, ({ input }) => ({ reason: input.reason })),
  }),
})

export const LineState = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  price: Schema.Int,
  qty: Schema.Int,
  stock: Schema.Int,
})
export const Line = Machine.make({
  state: LineState,
  transitions: {
    Add: Transition.make({
      state: LineState,
      input: Schema.Struct({}),
      when: ({ state }) => Ord.lt(state.qty, state.stock),
      apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
    }),
  },
})
export const Lines = Arr.keyed(LineState, each => each.id)
const NewLine = Schema.Struct({ category: Schema.String })

export const Cart = Machine.make({
  states: Machine.states({
    Empty: {},
    Open: {
      lines: Machine.each(Lines, Line),
      checkout: Checkout, // exists only while the cart is open
      category: Schema.String,
    },
  }),
  start: ({ state }) => state.Empty(),
  transitions: ({ state, on }) => ({
    AddLine: on(NewLine)
      .from(state.Empty, state.Open)
      .to(state.Open, ({ input }) => ({ category: input.category })),
    Rename: on(Schema.Struct({ category: Schema.String }))
      .from(state.Open)
      .to(state.Open, ({ input }) => ({ category: input.category })),
    Clear: on(Schema.Struct({})).from(state.Open).to(state.Empty),
  }),
})
