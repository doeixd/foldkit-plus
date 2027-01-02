/**
 * Example typed language built solely on MetaKit's public kit (`@doeixd/metakit/kit`,
 * `/operation`, `/language`, `/domain`, `/path`, `/expr`, `/num`, `/ord`, `/eq`).
 *
 * Browser-safe: imports no SQL or solver modules. Server-only SQL lowerings live
 * in `./sql.js` and attach via `Kit.carry`.
 */
import { Function, Schema, pipe } from 'effect'
import { Expr, Node, Num, Ord, Path } from '@doeixd/metakit'
import { Money, OrderedEnum } from '@doeixd/metakit/domain'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'

// ---------------------------------------------------------------------------
// 1. Domain types & Schemas
// ---------------------------------------------------------------------------

/** USD minor units (cents), branded by currency and scale via `@doeixd/metakit/domain`. */
export const Usd = Money.make('USD')

/** Totally ordered loyalty tier: `bronze < silver < gold`. */
export const Tier = OrderedEnum.make(['bronze', 'silver', 'gold'])

/** Discount rate in basis points (0 = 0%, 10_000 = 100%). */
export const Bps = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

/** Non-negative order amount in cents, bounded so `amount * bps` stays within safe integers. */
export const Cents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000_000 }))

/** An order priced by the billing DSL. */
export const Order = Schema.Struct({
  subtotal: Cents,
  tier: Tier.schema,
  promoBps: Bps,
})
export type Order = typeof Order.Type

// ---------------------------------------------------------------------------
// 2. Primitive operations with algebraic laws
// ---------------------------------------------------------------------------

/** Stack two basis-point discounts, capped at 10,000 bps (100%). */
export const stackDiscounts = Operation.define({
  id: 'billing.stackDiscounts',
  args: [Bps, Bps],
  returns: Bps,
  claims: {
    commutative: true,
    associative: true,
    identity: { value: 0, side: 'both' },
    absorbing: { value: 10_000, result: 10_000, side: 'both' },
    monotone: ['up', 'up'],
    total: true,
  },
})

/** Apply a basis-point discount to an amount in cents, truncating fractional cents. */
export const applyBps = Operation.define({
  id: 'billing.applyBps',
  args: [Cents, Bps],
  returns: Cents,
  claims: {
    monotone: ['up', 'down'],
    total: true,
  },
})

export const BillingLanguage = Language.make({
  billing: {
    stackDiscounts,
    applyBps,
  },
})

const stack = (a: number, b: number): number => Math.min(10_000, a + b)
const discount = (amount: number, bps: number): number =>
  amount - Math.trunc((amount * bps) / 10_000)

export const billingImpls = Language.complete(
  BillingLanguage,
  Operation.implementations(
    'billing-js',
    Operation.implement(stackDiscounts, stack),
    Operation.implement(applyBps, discount),
  ),
)

// ---------------------------------------------------------------------------
// 3. Pipeable combinators (`Kit.dualLanguage`, `Kit.dual`, `Function.dual`)
// ---------------------------------------------------------------------------

/** Pipeable namespace (`self: 0`): `pipe(subtotal, Billing.billing.applyBps(1500))`. */
export const Billing = Kit.dualLanguage(BillingLanguage)

/** Receiver at position 1: `pipe(rate, applyBpsTo(subtotal))`. */
export const applyBpsTo = Kit.dual(applyBps, { self: 1 })

/**
 * Pure derived combinator over core MetaKit terms (`Ord.gt` + `Expr.when`):
 * caps an amount at `ceiling`. Expands inline so every reader sees it directly.
 */
export const capAt: {
  <const Cap extends Kit.TermInput<number | null>>(
    cap: Cap,
  ): <const Val extends Kit.TermInput<number | null>>(
    value: Val,
  ) => Kit.StrictExpr<readonly [Val, Cap], number>
  <const Val extends Kit.TermInput<number | null>, const Cap extends Kit.TermInput<number | null>>(
    value: Val,
    cap: Cap,
  ): Kit.StrictExpr<readonly [Val, Cap], number>
} = Function.dual(2, (value: Kit.TermInput<number | null>, cap: Kit.TermInput<number | null>) =>
  Expr.when(Ord.gt(value, cap), { then: cap, else: value }),
)

// ---------------------------------------------------------------------------
// 4. A rewrite every target runs (`Pass.rewrite`, `Pipeline.after`, `Front`)
// ---------------------------------------------------------------------------

const isBps = Schema.is(Bps)
const isCents = Schema.is(Cents)

/**
 * Folds a billing call whose arguments are literals its Schemas accept into
 * the literal it computes: `stackDiscounts(1000, 500)` becomes `1500`. A
 * literal outside the Schemas is left for evaluation to refuse.
 */
export const foldDiscounts = Kit.Pass.rewrite({
  id: 'billing.foldDiscounts',
  version: 1,
  rewrite: Kit.Front.bottomUp(node => {
    if (!Node.$is('Call')(node)) return node
    const [a, b] = node.args
    if (a === undefined || b === undefined || !Node.$is('Lit')(a) || !Node.$is('Lit')(b)) {
      return node
    }
    if (node.op === stackDiscounts.descriptor && isBps(a.value) && isBps(b.value)) {
      return Node.Lit({ value: stack(a.value, b.value) })
    }
    if (node.op === applyBps.descriptor && isCents(a.value) && isBps(b.value)) {
      return Node.Lit({ value: discount(a.value, b.value) })
    }
    return node
  }),
})

/** The front to hand `Compile`, SQL and the prover: the standard one, then `foldDiscounts`. */
export const billingFront = Kit.Front.standard.pipe(
  Kit.Pipeline.after(Kit.Normalize.pass, foldDiscounts),
)

// ---------------------------------------------------------------------------
// 5. Typed references & exhaustive RefTable (Address PrimaryKey)
// ---------------------------------------------------------------------------

/** Named promotional coupons referenced by value, never by raw string. */
export const Coupons = Kit.refs('billing.coupon', {
  welcome: { bps: 1000, minSubtotal: 2_000 },
  vip: { bps: 2000, minSubtotal: 5_000 },
  bulk: { bps: 1500, minSubtotal: 10_000 },
})
export type CouponRef = Kit.RefOf<typeof Coupons>

/** Exhaustive display labels keyed by `CouponRef`. */
export const CouponLabels = Kit.table(Coupons, [
  [Coupons.welcome, 'Welcome 10%'],
  [Coupons.vip, 'VIP 20%'],
  [Coupons.bulk, 'Bulk 15%'],
])

/** Build the effective discount expression for a typed `CouponRef`. */
export const couponBps = (
  subtotal: Kit.Expr<Order, number>,
  coupon: CouponRef,
): Kit.Expr<Order, number> => {
  const { def } = Kit.resolve(Coupons, coupon, 'Billing.couponBps')
  return Expr.when(Ord.gte(subtotal, def.minSubtotal), { then: def.bps, else: 0 })
}

// ---------------------------------------------------------------------------
// 6. Staged builder whose sealed plan carries its own evaluator
// ---------------------------------------------------------------------------

export type PlanEvaluator = <Env, A>(expr: Kit.Expr<Env, A>, env: Env) => A

/** Slot under which a billing plan carries its evaluator without generic readers importing it. */
export const EvalSlot = Kit.readerSlot<PlanEvaluator>()('billing/eval')

const evaluateBillingExpr: PlanEvaluator = (expr, env) =>
  Expr.eval(expr, env, { foreign: billingImpls })

/** Start a dependency-ordered pricing plan over `schema`, named `name`. */
export const plan = <S extends Schema.Top, const Name extends string>(schema: S, name: Name) =>
  Kit.staged<Kit.Expr<S['Type'], unknown>>()(Path.from(schema), {
    owner: name,
    carry: [EvalSlot, evaluateBillingExpr],
    validate: (value, key) => {
      if (!Expr.isExpr(value)) {
        throw new Error(`[billing] plan("${name}"): member "${key}" must be a MetaKit Expr`)
      }
    },
  })

/** Evaluate one derived field of `builtPlan` via its carried evaluator. */
export const evaluateField = <
  Owner extends string,
  Env,
  Acc extends Readonly<Record<string, Kit.Expr<Env, unknown>>>,
  K extends keyof Acc & string,
  A,
>(
  builtPlan: Kit.Carried<
    Kit.StagedPlan<Owner, Kit.PathAccessor<Env, Env>, Acc, Kit.Expr<Env, unknown>>,
    'billing/eval',
    PlanEvaluator
  >,
  env: NoInfer<Env>,
  ref: Kit.Ref<NoInfer<Owner>, K, Kit.Expr<NoInfer<Env>, A>>,
): A => {
  const resolved = Kit.resolve(builtPlan.refs, ref, 'Billing.evaluateField')
  return Kit.readerOf(builtPlan, EvalSlot)(resolved.def, env)
}

/** Concrete 3-stage checkout pricing plan built with zero annotations and zero casts. */
export const checkoutPlan = plan(Order, 'billing.checkout')
  .step(({ base }) => ({
    loyaltyBps: Expr.when(Tier.gte(base.tier, 'gold'), {
      then: 1000,
      else: Expr.when(Tier.gte(base.tier, 'silver'), { then: 500, else: 0 }),
    }),
  }))
  .step(({ base, derived }) => ({
    effectiveBps: pipe(derived.loyaltyBps, Billing.billing.stackDiscounts(base.promoBps)),
  }))
  .step(({ base, derived }) => ({
    discounted: pipe(base.subtotal, Billing.billing.applyBps(derived.effectiveBps), capAt(50_000)),
  }))
  .step(({ derived }) => ({
    freeShipping: Ord.gte(derived.discounted, 5_000),
    shipping: Expr.when(Ord.gte(derived.discounted, 5_000), { then: 0, else: 499 }),
  }))
  .step(({ derived }) => ({
    total: Num.add(derived.discounted, derived.shipping),
  }))
  .build()
