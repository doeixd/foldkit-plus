import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'
import { Cents, Shared, discounted, percentOf } from '../shared/index.js'

/** Orders of 50.00 and over ship free; the rest pay 4.99. */
export const shipping = Operation.define({ id: 'pricing.shipping', args: [Cents], returns: Cents })

export const Pricing = Language.compose(Shared, Language.make({ pricing: { shipping } }))

/** The pricing interpreter: `percentOf` as one multiplication and a floor. */
export const js = Language.complete(
  Pricing,
  Operation.implementations(
    'pricing',
    discounted.implementation,
    Operation.implement(percentOf, (amount, percent) => Math.floor((amount * percent) / 100)),
    Operation.implement(shipping, amount => (amount >= 5000 ? 0 : 499)),
  ),
)
