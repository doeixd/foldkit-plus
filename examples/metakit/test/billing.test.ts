import { Effect, Option, PrimaryKey, Result, pipe } from 'effect'
import { Expr, Path } from '@doeixd/metakit'
import * as Address from '@doeixd/metakit/address'
import * as Conformance from '@doeixd/metakit/conformance'
import { Domain, Money } from '@doeixd/metakit/domain'
import * as Kit from '@doeixd/metakit/kit'
import * as Syntax from '@doeixd/metakit/syntax'
import { describe, expect, it } from 'vitest'
import {
  applyBps,
  applyBpsTo,
  Billing,
  billingImpls,
  BillingLanguage,
  Bps,
  capAt,
  Cents,
  checkoutPlan,
  couponBps,
  CouponLabels,
  Coupons,
  evaluateField,
  Order,
  stackDiscounts,
  Usd,
} from '../src/billing/index.js'
import { billingSql, billingSqlFor, lowerPredicate, withSql } from '../src/billing/sql.js'

describe('examples/metakit billing DSL (W12 item 59)', () => {
  it('passes Conformance.checkOperation for every declared algebraic law', () => {
    const stackReport = Conformance.checkOperation(stackDiscounts, billingImpls)
    expect(stackReport.ok).toBe(true)
    expect(stackReport.failures).toEqual([])

    const applyReport = Conformance.checkOperation(applyBps, billingImpls)
    expect(applyReport.ok).toBe(true)
    expect(applyReport.failures).toEqual([])
  })

  it('passes Syntax.testLanguage for artifact round-trip, fingerprinting, JS eval, and SQL readiness', async () => {
    const report = await Effect.runPromise(
      Syntax.testLanguage({
        language: BillingLanguage,
        foreign: billingImpls,
        lowerings: billingSql,
        dialects: ['sqlite', 'postgres'],
        cases: [
          Syntax.testCase({
            name: 'checkout-total',
            env: { order: Order },
            result: Cents,
            expr: Expr.in({ order: Order }, ({ order }) =>
              pipe(
                order.subtotal,
                Billing.billing.applyBps(Billing.billing.stackDiscounts(order.promoBps, 500)),
                capAt(50_000),
              ),
            ),
            samples: [
              { order: { subtotal: 10_000, tier: 'silver', promoBps: 1000 } },
              { order: { subtotal: 100_000, tier: 'gold', promoBps: 500 } },
              { order: { subtotal: 0, tier: 'bronze', promoBps: 10_000 } },
            ],
          }),
          Syntax.testCase({
            name: 'stacked-rate-bound',
            env: { order: Order },
            result: Bps,
            expr: Expr.in({ order: Order }, ({ order }) =>
              pipe(order.promoBps, Billing.billing.stackDiscounts(5000)),
            ),
            samples: [
              { order: { subtotal: 1000, tier: 'bronze', promoBps: 2000 } },
              { order: { subtotal: 1000, tier: 'gold', promoBps: 8000 } },
            ],
          }),
        ],
      }),
    )

    expect(report.passed).toBe(true)
    expect(report.failures).toEqual([])
    expect(report.cases.every(c => c.jsReady && c.sqlReady.sqlite && c.sqlReady.postgres)).toBe(
      true,
    )
  })

  it('supports pipeable combinators (self: 0, self: 1, and derived Function.dual helper)', () => {
    const $ = Path.from(Order)
    const pipe0 = pipe($.subtotal, Billing.billing.applyBps(1500), capAt(5_000))
    const pipe1 = pipe($.promoBps, applyBpsTo($.subtotal))

    expect(
      Expr.eval(
        pipe0,
        { subtotal: 10_000, tier: 'bronze', promoBps: 0 },
        { foreign: billingImpls },
      ),
    ).toBe(5_000)
    expect(
      Expr.eval(pipe0, { subtotal: 4_000, tier: 'bronze', promoBps: 0 }, { foreign: billingImpls }),
    ).toBe(3_400)
    expect(
      Expr.eval(
        pipe1,
        { subtotal: 10_000, tier: 'bronze', promoBps: 2500 },
        { foreign: billingImpls },
      ),
    ).toBe(7_500)
  })

  it('uses typed references aligned with Address PrimaryKey and exhaustive RefTable', () => {
    const addr = Address.make(Address.define('billing.coupon', 'vip'))
    expect(PrimaryKey.value(Coupons.vip)).toBe(Address.text(addr))
    expect(Kit.lookup(CouponLabels, Coupons.vip)).toBe('VIP 20%')
    expect(Kit.lookup(CouponLabels, Coupons.welcome)).toBe('Welcome 10%')

    const $ = Path.from(Order)
    const vipRate = couponBps($.subtotal, Coupons.vip)
    expect(Expr.eval(vipRate, { subtotal: 6_000, tier: 'bronze', promoBps: 0 })).toBe(2000)
    expect(Expr.eval(vipRate, { subtotal: 3_000, tier: 'bronze', promoBps: 0 })).toBe(0)

    const meta = Domain.domainOf(Usd)
    expect(Option.isSome(meta) && meta.value.kind === 'money').toBe(true)
    expect(Money.format(Usd, Money.minor(Usd, 8_500))).toBe('85.00 USD')
  })

  it('evaluates the 5-stage checkoutPlan through its carried evaluator', () => {
    const goldOrder = { subtotal: 10_000, tier: 'gold' as const, promoBps: 1500 }
    // gold (1000) + promo (1500) = 2500 bps -> 7500 cents -> free shipping -> total 7500
    expect(evaluateField(checkoutPlan, goldOrder, checkoutPlan.refs.loyaltyBps)).toBe(1000)
    expect(evaluateField(checkoutPlan, goldOrder, checkoutPlan.refs.effectiveBps)).toBe(2500)
    expect(evaluateField(checkoutPlan, goldOrder, checkoutPlan.refs.discounted)).toBe(7_500)
    expect(evaluateField(checkoutPlan, goldOrder, checkoutPlan.refs.freeShipping)).toBe(true)
    expect(evaluateField(checkoutPlan, goldOrder, checkoutPlan.refs.total)).toBe(7_500)

    const smallBronze = { subtotal: 4_000, tier: 'bronze' as const, promoBps: 1000 }
    // bronze (0) + promo (1000) = 1000 bps -> 3600 cents -> +499 shipping -> total 4099
    expect(evaluateField(checkoutPlan, smallBronze, checkoutPlan.refs.discounted)).toBe(3_600)
    expect(evaluateField(checkoutPlan, smallBronze, checkoutPlan.refs.freeShipping)).toBe(false)
    expect(evaluateField(checkoutPlan, smallBronze, checkoutPlan.refs.total)).toBe(4_099)
  })

  it('attaches SQL lowering on the server and lowers plan predicates to parameterized SQL', () => {
    expect(billingSqlFor('sqlite').entries.size).toBe(2)
    expect(billingSqlFor('postgres').entries.size).toBe(2)

    const stackReport = Conformance.checkOperation(stackDiscounts, billingImpls)
    const applyReport = Conformance.checkOperation(applyBps, billingImpls)
    const verified = Expr.RewritePolicy.verified([...stackReport.evidence, ...applyReport.evidence])
    const sqlPlan = withSql(checkoutPlan, { rewritePolicy: verified })
    const pg = lowerPredicate(sqlPlan, sqlPlan.refs.freeShipping, 'postgres')
    expect(Result.isSuccess(pg)).toBe(true)
    if (Result.isSuccess(pg)) {
      expect(pg.success.text).toContain('LEAST(10000')
      expect(pg.success.params.length).toBeGreaterThan(0)
    }

    const sqlite = lowerPredicate(sqlPlan, sqlPlan.refs.freeShipping, 'sqlite')
    expect(Result.isSuccess(sqlite)).toBe(true)
    if (Result.isSuccess(sqlite)) {
      expect(sqlite.success.text).toContain('MIN(10000')
    }
  })
})
