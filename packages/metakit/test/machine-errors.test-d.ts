/**
 * Single-error placement for `Machine.make({ states })` and `Machine.each`:
 * each mistake lands as one error on the mistake's own line, with no
 * cascading error on the surrounding member, call or callback.
 */
import { Schema } from 'effect'
import * as Machine from '@doeixd/metakit/machine'
import * as Path from '@doeixd/metakit/path'
import { expectTypeOf } from 'vitest'
import { Cart, Checkout, Line, LineState, Lines } from './support/statesCart.js'

// L1: a misspelled state in `to` (with a callback) gives one error on the misspelled reference.
Machine.make({
  states: Machine.states({ Idle: {}, Paying: { orderId: Schema.String } }),
  transitions: ({ state, on }) => ({
    MisspelledTarget: on(Schema.Struct({ orderId: Schema.String }))
      .from(state.Idle)
      .to(
        // @ts-expect-error misspelled state name
        state.Payng,
        ({ input }) => input,
      ),
  }),
})

// L1: a misspelled state in `to` (no callback, even when no state is bare) gives one error.
Machine.make({
  states: Machine.states({ A: { x: Schema.Int }, B: { y: Schema.Int } }),
  transitions: ({ state, from }) => ({
    MisspelledBare: from(state.A, state.B).to(
      // @ts-expect-error misspelled state name
      state.C,
    ),
  }),
})

// L1: a misspelled state in `from` gives one error on the misspelled reference.
Machine.make({
  states: Machine.states({ Idle: {}, Paying: { orderId: Schema.String } }),
  transitions: ({ state, on }) => ({
    MisspelledSource: on(Schema.Struct({ orderId: Schema.String }))
      .from(
        // @ts-expect-error misspelled state name
        state.Idel,
      )
      .to(state.Paying, ({ input }) => input),
  }),
})

// L1: a state from another machine in `to` gives one error on the target, none on the callback.
Machine.make({
  states: Machine.states({ Idle: {}, Paying: { orderId: Schema.String } }),
  transitions: ({ state, on }) => ({
    ForeignTarget: on(Schema.Struct({ orderId: Schema.String }))
      .from(state.Idle)
      .to(
        // @ts-expect-error state from another machine
        Checkout.states.Paying,
        ({ input }) => input,
      ),
  }),
})

// Entering a fieldless state with a callback gives one error on the return, none on `input`.
Machine.make({
  states: Machine.states({ Idle: {}, Paying: { orderId: Schema.String } }),
  transitions: ({ state, on }) => ({
    FieldlessCallback: on(Schema.Struct({ orderId: Schema.String }))
      .from(state.Paying)
      .to(state.Idle, ({ input }) =>
        // @ts-expect-error a state with no fields is entered by its name alone
        ({ orderId: input.orderId }),
      ),
  }),
})

// M3: `Machine.each` over a plain `Schema.Array` as a state member gives one error on the list.
Machine.make({
  states: Machine.states({
    Open: {
      lines: Machine.each(
        // @ts-expect-error a list placed by each declares its key with Arr.keyed
        Schema.Array(LineState),
        Line,
      ),
    },
  }),
})

// M3: `Machine.each` with a wrong child machine as a state member gives one error on the child.
Machine.make({
  states: Machine.states({
    Open: {
      lines: Machine.each(
        Lines,
        // @ts-expect-error child machine's state is not the list's row
        Checkout,
      ),
    },
  }),
})

// M3: `Machine.each` over a plain array path in `Machine.compose` gives one error on the path.
const PlainModel = Schema.Struct({ lines: Schema.Array(LineState) })
Machine.compose({
  state: PlainModel,
  transitions: {},
  children: {
    '': Machine.each(
      // @ts-expect-error a list placed by each declares its key with Arr.keyed
      Path.from(PlainModel).lines,
      Line,
    ),
  },
})

// L2: an each child's Message input simplifies `{} & { readonly id: string }` to `{ readonly id: string }`.
expectTypeOf<Machine.InputOf<typeof Cart.transitions.Add>>().toEqualTypeOf<{
  readonly id: string
}>()
