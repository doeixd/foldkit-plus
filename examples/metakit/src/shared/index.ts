/**
 * What the pricing language and the TEA language share (W5 step 6, #597,
 * 2026-11-27): one primitive operation and one derived operation over it.
 * Neither language owns them; each binds the primitive in its own table.
 */
import { Schema } from 'effect'
import { Num } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'

export const Cents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000_000 }))
export const Percent = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))

/** `percent` of `amount`, in whole cents, rounded down: each interpreter says how. */
export const percentOf = Operation.define({
  id: 'shared.percentOf',
  args: [Cents, Percent],
  returns: Cents,
})

/** The price after a percentage off. Its body is the one definition both languages hash. */
export const discounted = Operation.derived({
  id: 'shared.discounted',
  definition: Fn.make({ price: Cents, percent: Percent }, ({ price, percent }) =>
    Num.sub(price, percentOf(price, percent)),
  ).returns(Cents),
  args: p => [p.price, p.percent],
})

export const Shared = Language.make({ shared: { percentOf, discounted } })
