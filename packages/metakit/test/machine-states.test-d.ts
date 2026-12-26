import { Schema } from 'effect'
import { Eq } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { expectTypeOf } from 'vitest'
import { Cart, Checkout } from './support/statesCart.js'

// The state is the union of the states, and each reference is typed by its state.
expectTypeOf(Checkout.start).toEqualTypeOf<
  import('effect').Option.Option<
    | { readonly _tag: 'Idle' }
    | { readonly _tag: 'Paying'; readonly orderId: string }
    | { readonly _tag: 'Paid'; readonly receipt: string }
    | { readonly _tag: 'Declined'; readonly reason: string }
  >
>()
expectTypeOf(Checkout.states.Paying({ orderId: 'o' })).toEqualTypeOf<{
  readonly _tag: 'Paying'
  readonly orderId: string
}>()
// @ts-expect-error a state with fields is built from them
Checkout.states.Paying()

// A child's transitions are the parent's, an each child's taking the row's key.
expectTypeOf<Machine.InputOf<typeof Cart.transitions.Pay>>().toEqualTypeOf<{
  readonly orderId: string
}>()
expectTypeOf<Machine.InputOf<typeof Cart.transitions.Add>['id']>().toEqualTypeOf<string>()
expectTypeOf(Cart.states.Open({ category: 'tea' }).lines).toEqualTypeOf<
  Keyed.Keyed<
    {
      readonly id: string
      readonly name: string
      readonly price: number
      readonly qty: number
      readonly stock: number
    },
    'id'
  >
>()

const Light = Machine.make({
  states: Machine.states({ Off: {}, On: { level: Schema.Int } }),
  transitions: ({ state, on, from }) => ({
    // @ts-expect-error entering a state with fields gives them
    Bare: from(state.Off).to(state.On),
    // @ts-expect-error a field the entered state does not hold, beside the one it does
    Wrong: from(state.Off).to(state.On, () => ({ level: 1, brightness: 1 })),
    // @ts-expect-error the entered state's field is missing
    Missing: from(state.Off).to(state.On, () => ({})),
    Dim: on(Schema.Struct({ level: Schema.Int }))
      .from(state.On)
      // @ts-expect-error the state left holds no field `brightness`
      .when(({ state }) => Eq.is(state.brightness, 1))
      .to(state.On, ({ input }) => ({ level: input.level })),
    Same: from(state.On).to(state.On),
    // @ts-expect-error from names at least one state
    None: from().to(state.On, () => ({ level: 1 })),
  }),
})

const Row = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const RowMachine = Machine.make({ state: Row, transitions: {} })
Machine.states({
  Open: {
    // @ts-expect-error a list placed by each declares its key with Arr.keyed
    lines: Machine.each(Schema.Array(Row), RowMachine),
  },
})

Machine.make({
  // @ts-expect-error states are declared through `Machine.states`, which carries their lowering
  states: { Away: {} },
})

Machine.make({
  states: Machine.states({ Away: {} }),
  transitions: ({ from }) => ({
    // @ts-expect-error a state of another machine
    Stray: from(Light.states.Off).to(Light.states.Off),
  }),
})

Machine.make({
  states: Machine.states({ Open: { checkout: Checkout, note: Schema.String } }),
  transitions: ({ state, from }) => ({
    // @ts-expect-error a child is changed by its own transitions, never written by its parent
    Skip: from(state.Open).to(state.Open, () => ({ checkout: { _tag: 'Idle' } })),
    Note: from(state.Open).to(state.Open, () => ({ note: 'x' })),
  }),
})

Machine.make({
  states: Machine.states({ Empty: {}, Open: { checkout: Checkout, note: Schema.String } }),
  transitions: ({ state, from }) => ({
    // A transition that stays may give some of its fields, and none it does not hold.
    Some: from(state.Open).to(state.Open, () => ({})),
    StayTypo: from(state.Open).to(state.Open, () => ({
      note: 'x',
      // @ts-expect-error a field Open does not hold, beside one it does
      nte: 'y',
    })),
    StayChild: from(state.Open).to(state.Open, () => ({
      note: 'x',
      // @ts-expect-error a child beside a field: only the child's own transitions write it
      checkout: Checkout.states.Idle(),
    })),
    EnterTypo: from(state.Empty).to(state.Open, () => ({
      note: 'x',
      // @ts-expect-error entering Open, a field it does not hold beside one it does
      nte: 'y',
    })),
    EnterChild: from(state.Empty).to(state.Open, () => ({
      note: 'x',
      // @ts-expect-error entering Open, a child is not given: it starts at its own start
      checkout: Checkout.states.Paying({ orderId: 'given' }),
    })),
  }),
})
