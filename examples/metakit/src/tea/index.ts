import { Schema } from 'effect'
import { Transition } from '@doeixd/metakit'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'
import { Cents, Percent, Shared, discounted, percentOf } from '../shared/index.js'

/** The text a view shows for a price. */
export const label = Operation.define({ id: 'tea.label', args: [Cents], returns: Schema.String })

export const Tea = Language.compose(Shared, Language.make({ tea: { label } }))

export const Cart = Schema.Struct({ price: Cents, percent: Percent, shown: Schema.String })

/** A TEA update: the coupon is applied through the shared operation. */
export const ApplyCoupon = Transition.make({
  state: Cart,
  input: Schema.Struct({ percent: Percent }),
  apply: ({ state, input }) => [
    Transition.set(state.percent, input.percent),
    Transition.set(state.shown, label(discounted(state.price, input.percent))),
  ],
})

const cents = (amount: number): string =>
  `$${Math.trunc(amount / 100)}.${String(amount % 100).padStart(2, '0')}`

/** The UI interpreter: `percentOf` in whole units and a remainder, written apart from the pricing one. */
export const js = Language.complete(
  Tea,
  Operation.implementations(
    'tea',
    discounted.implementation,
    Operation.implement(percentOf, (amount, percent) => {
      const [whole, rest] = [Math.trunc(amount / 100), amount % 100]
      return whole * percent + Math.trunc((rest * percent) / 100)
    }),
    Operation.implement(label, cents),
  ),
)
