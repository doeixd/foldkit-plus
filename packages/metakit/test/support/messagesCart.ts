/**
 * The cart of the MetaKit UI design's smallest complete example: a row
 * machine over a keyed list (`Machine.each`), a checkout placed under a
 * field (`Machine.lift`) whose states hold the request in flight, and an
 * own transition. `machine-messages` decodes posted bodies into its Messages.
 */
import { Schema } from 'effect'
import { Arr, Eq, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'

const Line = Schema.Struct({
  id: Schema.String,
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })),
  stock: Schema.Int,
})

const Add = Transition.make({
  state: Line,
  input: Schema.Struct({}),
  when: ({ state }) => Ord.lt(state.qty, state.stock),
  apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
})
const LineMachine = Machine.make({ state: Line, transitions: { Add } })

const Checkout = Schema.Struct({
  step: Schema.Union([
    Schema.TaggedStruct('Idle', {}),
    Schema.TaggedStruct('Paying', { orderId: Schema.String }),
    Schema.TaggedStruct('Paid', { receipt: Schema.String }),
  ]),
})
const { phase, from } = Machine.phases(Checkout, state => state.step)

const Pay = from(phase.Idle)
  .input(Schema.Struct({ orderId: Schema.String }))
  .to(phase.Paying, ({ input }) => ({ with: { orderId: input.orderId } }))

const Settled = from(phase.Paying)
  .input(Schema.Struct({ orderId: Schema.String, receipt: Schema.String }))
  .choose(({ input, variant }) => [
    {
      when: Eq.is(variant.orderId, input.orderId),
      to: phase.Paid,
      with: { receipt: input.receipt },
    },
  ])

const CheckoutMachine = Machine.make({ state: Checkout, transitions: { Pay, Settled } })

const Lines = Arr.keyed(Line, each => each.id)
const Cart = Schema.Struct({ lines: Lines, checkout: Checkout })
const cart = Path.from(Cart)

const Remove = Transition.make({
  state: Cart,
  input: Schema.Struct({ id: Schema.String }),
  apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
})

const rows = Machine.each(cart.lines, LineMachine)
const checkout = Machine.lift(cart.checkout, CheckoutMachine)

export const CartMachine = Machine.make({
  state: Cart,
  transitions: { ...rows.transitions, ...checkout.transitions, Remove },
})

export const idle = {
  lines: Keyed.make(Lines, [
    { id: 'a', qty: 1, stock: 3 },
    { id: 'b', qty: 2, stock: 2 },
  ]),
  checkout: { step: { _tag: 'Idle' as const } },
}
