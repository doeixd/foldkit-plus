import type { Result } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import * as Kit from '@doeixd/metakit/kit'
import type { LowerUnsupportedError } from '@doeixd/metakit/pass'
import type * as Sql from '@doeixd/metakit/sql'
import {
  checkoutPlan,
  couponBps,
  CouponLabels,
  Coupons,
  evaluateField,
  Order,
  plan,
} from '../src/billing/index.js'
import { lowerPredicate, withSql } from '../src/billing/sql.js'
import { Path } from '@doeixd/metakit'

describe('examples/metakit billing DSL types (zero annotations, zero casts)', () => {
  it('infers exact return types from checkoutPlan refs and rejects wrong refs', () => {
    const order: Order = { subtotal: 10_000, tier: 'gold', promoBps: 1000 }

    expectTypeOf(
      evaluateField(checkoutPlan, order, checkoutPlan.refs.total),
    ).toEqualTypeOf<number>()
    expectTypeOf(
      evaluateField(checkoutPlan, order, checkoutPlan.refs.freeShipping),
    ).toEqualTypeOf<boolean>()
    expectTypeOf(Kit.lookup(CouponLabels, Coupons.vip)).toEqualTypeOf<'VIP 20%'>()

    const otherPlan = plan(Order, 'billing.other')
      .step(({ base }) => ({ total: base.subtotal }))
      .build()

    // Ref from a different plan fails to compile
    // @ts-expect-error wrong plan owner
    evaluateField(checkoutPlan, order, otherPlan.refs.total)

    // Raw string fails to compile (rule 22)
    // @ts-expect-error string is not a Ref
    evaluateField(checkoutPlan, order, 'total')

    const $ = Path.from(Order)
    // @ts-expect-error raw string is not a CouponRef
    couponBps($.subtotal, 'vip')

    const sqlPlan = withSql(checkoutPlan)
    expectTypeOf(lowerPredicate(sqlPlan, sqlPlan.refs.freeShipping, 'postgres')).toEqualTypeOf<
      Result.Result<Sql.SqlFragment, LowerUnsupportedError>
    >()

    // Non-boolean field cannot be lowered as a WHERE predicate
    // @ts-expect-error total is number, not boolean | null
    lowerPredicate(sqlPlan, sqlPlan.refs.total, 'postgres')

    // Unwrapped checkoutPlan does not carry SqlSlot
    // @ts-expect-error checkoutPlan does not carry SqlSlot
    lowerPredicate(checkoutPlan, checkoutPlan.refs.freeShipping, 'postgres')
  })
})
