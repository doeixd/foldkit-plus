// Area 1: Machine.make({ states: Machine.states(…) }), child placement and Machine.each.
import { Option, Result, Schema } from 'effect'
import { Eq } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { expectTypeOf } from 'vitest'
import { Cart, Checkout, Line, LineState, Lines } from './head/test/support/statesCart.js'

// --- Inference -------------------------------------------------------------

type CartState = Option.Option.Value<typeof Cart.start>
expectTypeOf<CartState['_tag']>().toEqualTypeOf<'Empty' | 'Open'>()
type CartMsg = Machine.MessageOf<typeof Cart.transitions>
;(expectTypeOf<CartMsg['_tag']>().toEqualTypeOf < 'AddLine') |
  'Rename' |
  'Clear' |
  'Add' |
  'Pay' |
  'Settled' |
  'Refused'
// The child's message is its own input, the each child's with the row key.

const s0 = Cart.states.Empty()
const r = Machine.dispatch(Cart, s0, { _tag: 'AddLine', input: { category: 'tea' } })
expectTypeOf(r).toEqualTypeOf <
  Result.Result<
    import('@doeixd/metakit/transition').StepResult<CartState, never>,
    import('@doeixd/metakit/transition').Refused
  >

// --- Errors for the likely mistakes ---------------------------------------

// (1) a misspelled state, in `from`, in `to`, in `start`
Machine.make({
  states: Machine.states({ Idle: {}, Paying: { orderId: Schema.String } }),
  start: ({ state }) => state.Idel(),
  transitions: ({ state, on }) => ({
    A: on(Schema.Struct({ orderId: Schema.String }))
      .from(state.Idel)
      .to(state.Paying, ({ input }) => input),
    B: on(Schema.Struct({ orderId: Schema.String }))
      .from(state.Idle)
      .to(state.Payng, ({ input }) => input),
  }),
})

// (2) writing a child's field from the parent
Machine.make({
  states: Machine.states({
    Open: { checkout: Checkout, lines: Machine.each(Lines, Line), note: Schema.String },
  }),
  transitions: ({ state, from }) => ({
    W1: from(state.Open).to(state.Open, () => ({ checkout: Checkout.states.Idle() })),
    W2: from(state.Open).to(state.Open, () => ({ lines: [] })),
  }),
})
Machine.make({
  states: Machine.states({ Empty: {}, Open: { checkout: Checkout, note: Schema.String } }),
  transitions: ({ state, from }) => ({
    // entering Open, giving the child as well as the field: excess member
    W3: from(state.Empty).to(state.Open, () => ({ note: 'n', checkout: Checkout.states.Idle() })),
  }),
})

// (3) a transition from a state that does not hold the child reads it
Machine.make({
  states: Machine.states({ Empty: {}, Open: { checkout: Checkout, category: Schema.String } }),
  transitions: ({ state, on }) => ({
    R1: on(Schema.Struct({ c: Schema.String }))
      .from(state.Empty)
      .when(({ state }) => Eq.is(state.category, 'x'))
      .to(state.Open, ({ input }) => ({ category: input.c })),
    R2: on(Schema.Struct({ c: Schema.String }))
      .from(state.Empty, state.Open)
      .when(({ state }) => Eq.is(state.category, 'x'))
      .to(state.Open, ({ input }) => ({ category: input.c })),
  }),
})

// (4) each over a list not declared with Arr.keyed
Machine.make({
  states: Machine.states({
    Open: { lines: Machine.each(Schema.Array(LineState), Line) },
  }),
})

// (4b) each whose child is not the row's machine
Machine.make({
  states: Machine.states({
    Open: { lines: Machine.each(Lines, Checkout) },
  }),
})

// (5) a wrong input type
Machine.dispatch(Cart, s0, { _tag: 'Pay', input: { orderId: 1 } })
Machine.dispatch(Cart, s0, { _tag: 'Add', input: {} })
Machine.dispatch(Cart, s0, { _tag: 'Pya', input: { orderId: 'o' } })
Machine.make({
  states: Machine.states({ Idle: {}, Paying: { orderId: Schema.String } }),
  transitions: ({ state, on }) => ({
    P: on(Schema.Struct({ n: Schema.Number }))
      .from(state.Idle)
      .to(state.Paying, ({ input }) => ({ orderId: input.n })),
  }),
})
