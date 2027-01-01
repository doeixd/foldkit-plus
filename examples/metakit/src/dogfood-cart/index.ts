import { boolean, integer, pgTable, text } from 'drizzle-orm/pg-core'
import { Schema, pipe } from 'effect'
import { Expr as RootExpr } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as Arr from '@doeixd/metakit/arr'
import * as Bool from '@doeixd/metakit/bool'
import { Decimal, Money, OrderedEnum, Text } from '@doeixd/metakit/domain'
import * as Eq from '@doeixd/metakit/eq'
import * as Expr from '@doeixd/metakit/expr'
import * as History from '@doeixd/metakit/history'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Num from '@doeixd/metakit/num'
import * as Opt from '@doeixd/metakit/opt'
import * as Ord from '@doeixd/metakit/ord'
import * as Path from '@doeixd/metakit/path'
import * as Tooling from '@doeixd/metakit/tooling'
import * as Transition from '@doeixd/metakit/transition'

export const Usd = Money.make('USD')
export const DiscountRate = Decimal.make({ scale: 2 })
export const LoyaltyTier = OrderedEnum.make(['standard', 'silver', 'gold'] as const)
export const CartStatus = Schema.Literals(['open', 'checked_out'])

const BoundedPrice = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000 }))
const BoundedQty = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))
const BoundedStock = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))
const BoundedCount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000 }))
const BoundedTotal = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000_000 }))
const BoundedDeltaQty = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
const BoundedUnitPrice = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50_000 }))

// Line item row for aggregates, SQL/Drizzle tables, and Arr folds.
export const CartLine = Schema.Struct({
  sku: Text.wellFormed,
  unitPriceCents: BoundedPrice,
  quantity: BoundedQty,
  stockAvailable: BoundedStock,
  taxable: Schema.Boolean,
})
export type CartLine = typeof CartLine.Type

export const CartLines = Arr.keyed(CartLine, each => each.sku)

export const CartBasket = Schema.Struct({
  cartId: Text.wellFormed,
  tier: LoyaltyTier.schema,
  lines: CartLines,
})
export type CartBasket = typeof CartBasket.Type

// Pricing line using Money + Decimal for banker's rounding (num.mulScaled).
export const PricedLine = Schema.Struct({
  net: Usd,
  discountRate: DiscountRate,
  tier: LoyaltyTier.schema,
})
export type PricedLine = typeof PricedLine.Type

const $priced = Path.from(PricedLine)

export const tieredDiscountAmount = Expr.when(LoyaltyTier.gte($priced.tier, 'gold'), {
  then: Money.mul($priced.net, $priced.discountRate),
  else: Expr.when(LoyaltyTier.gte($priced.tier, 'silver'), {
    then: Money.mul($priced.net, Decimal.units(10, 2), { rateScale: 2 }),
    else: Money.minor(Usd, 0),
  }),
})

// Cart state: unrefined base (for compiled client lowering) and refined invariant schema.
export const CartBase = Schema.Struct({
  id: Text.schema,
  status: CartStatus,
  tier: LoyaltyTier.schema,
  itemCount: BoundedCount,
  stockRemaining: BoundedStock,
  subtotalCents: BoundedTotal,
  discountCents: BoundedTotal,
  couponCode: Schema.NullOr(Text.schema),
})
export type CartBase = typeof CartBase.Type

export const Cart = CartBase.pipe(
  RootExpr.refine($ =>
    RootExpr.all(
      Ord.gte($.subtotalCents, 0),
      Ord.gte($.discountCents, 0),
      Ord.lte($.discountCents, $.subtotalCents),
      Ord.gte($.stockRemaining, 0),
      Ord.gte($.itemCount, 0),
    ),
  ),
)
export type Cart = typeof Cart.Type

export const initialCart: Cart = {
  id: 'cart-1',
  status: 'open',
  tier: 'silver',
  itemCount: 0,
  stockRemaining: 20,
  subtotalCents: 0,
  discountCents: 0,
  couponCode: null,
}

// Derived cart expressions.
const $cart = Path.from(Cart)
const $cartBase = Path.from(CartBase)
const $basket = Path.from(CartBasket)

export const cartNetTotal = Num.sub($cart.subtotalCents, $cart.discountCents)
export const cartNetTotalBase = Num.sub($cartBase.subtotalCents, $cartBase.discountCents)

export const cartEffectiveTierRatePct = Expr.when(LoyaltyTier.gte($cart.tier, 'gold'), {
  then: 20,
  else: Expr.when(LoyaltyTier.gte($cart.tier, 'silver'), {
    then: 10,
    else: 0,
  }),
})

export const cartHasCoupon = Opt.isSome($cart.couponCode)
export const cartCouponOrDefault = Opt.getOrElse($cart.couponCode, 'NONE')
export const cartEligibleForCheckout = Bool.and(
  Eq.is($cart.status, 'open'),
  Bool.and(Ord.gt($cart.itemCount, 0), Ord.gt(cartNetTotal, 0)),
)
export const cartEligibleForCheckoutBase = Bool.and(
  Eq.is($cartBase.status, 'open'),
  Bool.and(Ord.gt($cartBase.itemCount, 0), Ord.gt(cartNetTotalBase, 0)),
)

// Basket expressions over Arr.keyed lines.
export const basketSubtotalExpr = pipe(
  $basket.lines,
  Arr.sum(line => Num.mul(line.unitPriceCents, line.quantity)),
)
export const basketAllInStockExpr = pipe(
  $basket.lines,
  Arr.every(line => Ord.lte(line.quantity, line.stockAvailable)),
)
export const basketHasTaxableExpr = pipe(
  $basket.lines,
  Arr.any(line => line.taxable),
)
export const basketTaxableCountExpr = pipe(
  $basket.lines,
  Arr.count(line => line.taxable),
)
export const basketMaxUnitPriceExpr = pipe(
  $basket.lines,
  Arr.max(line => line.unitPriceCents),
)
export const basketFindSku = (sku: string) => Arr.byKey($basket.lines, sku)

// Row aggregates for incremental deltas and SQL lowering.
export const lineSubtotalAgg = Rows.sum(CartLine, $ => Num.mul($.unitPriceCents, $.quantity))
export const taxableLineCountAgg = Rows.count(CartLine, $ => $.taxable)
export const allLinesInStockAgg = Rows.every(CartLine, $ => Ord.lte($.quantity, $.stockAvailable))
export const anyTaxableLineAgg = Rows.any(CartLine, $ => $.taxable)
export const maxUnitPriceAgg = Rows.max(CartLine, $ => $.unitPriceCents)

// Emitted record schemas.
export const ItemAdded = Schema.TaggedStruct('ItemAdded', {
  quantity: BoundedDeltaQty,
  lineTotalCents: BoundedTotal,
})

export const DiscountApplied = Schema.TaggedStruct('DiscountApplied', {
  discountCents: BoundedTotal,
})

export const OrderCheckedOut = Schema.TaggedStruct('OrderCheckedOut', {
  netTotalCents: BoundedTotal,
})

// Transition inputs.
export const AddItemInput = Schema.Struct({
  quantity: BoundedDeltaQty,
  unitPriceCents: BoundedUnitPrice,
})

export const ApplyDiscountInput = Schema.Struct({
  discountCents: BoundedTotal,
  couponCode: Schema.NullOr(Text.schema),
})

export const CheckoutInput = Schema.Struct({})

// 1. Contract-first authoring: contracts + histories BEFORE .implement(...).
const addItemRules = Transition.contract({
  state: Cart,
  input: AddItemInput,
})
  .requires(({ state, input }) =>
    Expr.all(
      Eq.is(state.status, 'open'),
      Ord.lte(input.quantity, state.stockRemaining),
      Ord.lte(Num.add(state.itemCount, input.quantity), 1_000),
      Ord.lte(
        Num.add(state.subtotalCents, Num.mul(input.unitPriceCents, input.quantity)),
        10_000_000,
      ),
    ),
  )
  .ensures(({ state, next }) =>
    Expr.all(
      Ord.lt(next.stockRemaining, state.stockRemaining),
      Ord.gte(next.stockRemaining, 0),
      Ord.gt(next.subtotalCents, state.subtotalCents),
      Ord.lte(next.discountCents, next.subtotalCents),
    ),
  )
export const AddItemContract = addItemRules.emits(ItemAdded)

const applyDiscountRules = Transition.contract({
  state: Cart,
  input: ApplyDiscountInput,
})
  .requires(({ state, input }) =>
    Expr.all(
      Eq.is(state.status, 'open'),
      Ord.gt(state.subtotalCents, 0),
      Ord.gte(input.discountCents, 0),
      Ord.lte(input.discountCents, state.subtotalCents),
    ),
  )
  .ensures(({ next }) =>
    Expr.all(Ord.gte(next.discountCents, 0), Ord.lte(next.discountCents, next.subtotalCents)),
  )
export const ApplyDiscountContract = applyDiscountRules.emits(DiscountApplied)

export const CheckoutContract = Transition.contract({
  state: Cart,
  input: CheckoutInput,
})
  .requires(({ state }) =>
    Expr.all(
      Eq.is(state.status, 'open'),
      Ord.gt(state.itemCount, 0),
      Ord.gt(Num.sub(state.subtotalCents, state.discountCents), 0),
    ),
  )
  .emits(OrderCheckedOut)
  .ensures(({ state, next }) =>
    Expr.all(
      Eq.is(next.status, 'checked_out'),
      Eq.is(next.subtotalCents, state.subtotalCents),
      Eq.is(next.discountCents, state.discountCents),
      Eq.is(next.stockRemaining, state.stockRemaining),
    ),
  )

// 2. Implement contracts into executable transitions.
type AddItemPaths = Transition.TransitionPaths<
  typeof Cart.Type,
  typeof AddItemInput.Type,
  Transition.NoSupplied
>
const addItemBody = {
  apply: ({ state, input }: AddItemPaths) => [
    Transition.set(state.itemCount, Num.add(state.itemCount, input.quantity)),
    Transition.set(state.stockRemaining, Num.sub(state.stockRemaining, input.quantity)),
    Transition.set(
      state.subtotalCents,
      Num.add(state.subtotalCents, Num.mul(input.unitPriceCents, input.quantity)),
    ),
  ],
  emits: ({ input }: AddItemPaths) => [
    Transition.emit('ItemAdded', {
      quantity: input.quantity,
      lineTotalCents: Num.mul(input.unitPriceCents, input.quantity),
    }),
  ],
}
export const AddItem = AddItemContract.implement(addItemBody)
export const SqlAddItem = addItemRules.implement(addItemBody)

type ApplyDiscountPaths = Transition.TransitionPaths<
  typeof Cart.Type,
  typeof ApplyDiscountInput.Type,
  Transition.NoSupplied
>
const applyDiscountBody = {
  apply: ({ state, input }: ApplyDiscountPaths) => [
    Transition.set(state.discountCents, input.discountCents),
    Transition.set(state.couponCode, input.couponCode),
  ],
  emits: ({ input }: ApplyDiscountPaths) => [
    Transition.emit('DiscountApplied', {
      discountCents: input.discountCents,
    }),
  ],
}
export const ApplyDiscount = ApplyDiscountContract.implement(applyDiscountBody)
export const SqlApplyDiscount = applyDiscountRules.implement(applyDiscountBody)

export const Checkout = CheckoutContract.implement({
  apply: ({ state }) => [Transition.set(state.status, 'checked_out')],
  emits: ({ state }) => [
    Transition.emit('OrderCheckedOut', {
      netTotalCents: Num.sub(state.subtotalCents, state.discountCents),
    }),
  ],
})

export const CartMachine = Machine.make({
  state: Cart,
  start: initialCart,
  transitions: {
    AddItem,
    ApplyDiscount,
    Checkout,
  },
})

// Client-lowerable unrefined machine (same rules & writes over CartBase for Compile.machine).
export const ClientAddItem = Transition.make({
  state: CartBase,
  input: AddItemInput,
  when: ({ state, input }) =>
    Expr.all(
      Eq.is(state.status, 'open'),
      Ord.lte(input.quantity, state.stockRemaining),
      Ord.lte(Num.add(state.itemCount, input.quantity), 1_000),
      Ord.lte(
        Num.add(state.subtotalCents, Num.mul(input.unitPriceCents, input.quantity)),
        10_000_000,
      ),
    ),
  apply: ({ state, input }) => [
    Transition.set(state.itemCount, Num.add(state.itemCount, input.quantity)),
    Transition.set(state.stockRemaining, Num.sub(state.stockRemaining, input.quantity)),
    Transition.set(
      state.subtotalCents,
      Num.add(state.subtotalCents, Num.mul(input.unitPriceCents, input.quantity)),
    ),
  ],
  emits: ({ input }) => [
    Transition.emit('ItemAdded', {
      quantity: input.quantity,
      lineTotalCents: Num.mul(input.unitPriceCents, input.quantity),
    }),
  ],
})

export const ClientApplyDiscount = Transition.make({
  state: CartBase,
  input: ApplyDiscountInput,
  when: ({ state, input }) =>
    Expr.all(
      Eq.is(state.status, 'open'),
      Ord.gt(state.subtotalCents, 0),
      Ord.gte(input.discountCents, 0),
      Ord.lte(input.discountCents, state.subtotalCents),
    ),
  apply: ({ state, input }) => [
    Transition.set(state.discountCents, input.discountCents),
    Transition.set(state.couponCode, input.couponCode),
  ],
  emits: ({ input }) => [
    Transition.emit('DiscountApplied', {
      discountCents: input.discountCents,
    }),
  ],
})

export const ClientCheckout = Transition.make({
  state: CartBase,
  input: CheckoutInput,
  when: ({ state }) =>
    Expr.all(
      Eq.is(state.status, 'open'),
      Ord.gt(state.itemCount, 0),
      Ord.gt(Num.sub(state.subtotalCents, state.discountCents), 0),
    ),
  apply: ({ state }) => [Transition.set(state.status, 'checked_out')],
  emits: ({ state }) => [
    Transition.emit('OrderCheckedOut', {
      netTotalCents: Num.sub(state.subtotalCents, state.discountCents),
    }),
  ],
})

export const ClientCartMachine = Machine.make({
  state: CartBase,
  start: initialCart,
  transitions: {
    AddItem: ClientAddItem,
    ApplyDiscount: ClientApplyDiscount,
    Checkout: ClientCheckout,
  },
})

// Authored contract-level history (before implementation).
export const addItemContractHistory = History.authorContract(AddItemContract, initialCart)
  .send(
    { quantity: 2, unitPriceCents: 1_500 },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.subtotalCents, 3_000)],
    }),
  )
  .send({ quantity: 25, unitPriceCents: 1_000 }, History.Expect.refused({ _tag: 'Guard' }))
  .done()

// Authored machine histories: happy checkout + refused out-of-stock / excessive discount.
export const cartHappyHistory = History.author(CartMachine, initialCart)
  .send(
    CartMachine.transitions.AddItem,
    { quantity: 2, unitPriceCents: 1_500 },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.subtotalCents, 3_000)],
    }),
  )
  .send(
    CartMachine.transitions.ApplyDiscount,
    { discountCents: 500, couponCode: 'SAVE5' },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.discountCents, 500)],
    }),
  )
  .send(
    CartMachine.transitions.Checkout,
    {},
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.status, 'checked_out')],
    }),
  )
  .done()

export const cartRefusalHistory = History.author(CartMachine, initialCart)
  .send(CartMachine.transitions.Checkout, {}, History.Expect.refused({ _tag: 'Guard' }))
  .send(
    CartMachine.transitions.AddItem,
    { quantity: 25, unitPriceCents: 1_000 },
    History.Expect.refused({ _tag: 'Guard' }),
  )
  .send(
    CartMachine.transitions.AddItem,
    { quantity: 1, unitPriceCents: 1_000 },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.stockRemaining, 19)],
    }),
  )
  .send(
    CartMachine.transitions.ApplyDiscount,
    { discountCents: 1_500, couponCode: 'TOO_MUCH' },
    History.Expect.refused({ _tag: 'Guard' }),
  )
  .done()

// Drizzle PostgreSQL tables for Cart and CartLine.
export const cartsPgTable = pgTable('carts', {
  id: text('id').primaryKey(),
  status: text('status').notNull(),
  tier: text('tier').notNull(),
  itemCount: integer('item_count').notNull(),
  stockRemaining: integer('stock_remaining').notNull(),
  subtotalCents: integer('subtotal_cents').notNull(),
  discountCents: integer('discount_cents').notNull(),
  couponCode: text('coupon_code'),
})

export const cartLinesPgTable = pgTable('cart_lines', {
  sku: text('sku').primaryKey(),
  unitPriceCents: integer('unit_price_cents').notNull(),
  quantity: integer('quantity').notNull(),
  stockAvailable: integer('stock_available').notNull(),
  taxable: boolean('taxable').notNull(),
})

// Tooling refs and definitions (pre-implementation and post-implementation).
export const CartRefs = Kit.refs('dogfood.cart', {
  addItemContract: AddItemContract,
  applyDiscountContract: ApplyDiscountContract,
  checkoutContract: CheckoutContract,
  addItem: AddItem,
  applyDiscount: ApplyDiscount,
  checkout: Checkout,
  machine: CartMachine,
  netTotal: cartNetTotal,
  eligibleForCheckout: cartEligibleForCheckout,
})

export const PreImplementationDefinitions = [
  Tooling.Definition.transitionContract(CartRefs.addItemContract),
  Tooling.Definition.transitionContract(CartRefs.applyDiscountContract),
  Tooling.Definition.transitionContract(CartRefs.checkoutContract),
  Tooling.Definition.expr(CartRefs.netTotal),
  Tooling.Definition.expr(CartRefs.eligibleForCheckout),
] as const

export const PostImplementationDefinitions = [
  Tooling.Definition.transitionContract(CartRefs.addItemContract),
  Tooling.Definition.transitionContract(CartRefs.applyDiscountContract),
  Tooling.Definition.transitionContract(CartRefs.checkoutContract),
  Tooling.Definition.transition(CartRefs.addItem, { implements: CartRefs.addItemContract }),
  Tooling.Definition.transition(CartRefs.applyDiscount, {
    implements: CartRefs.applyDiscountContract,
  }),
  Tooling.Definition.transition(CartRefs.checkout, { implements: CartRefs.checkoutContract }),
  Tooling.Definition.machine(CartRefs.machine),
  Tooling.Definition.expr(CartRefs.netTotal),
  Tooling.Definition.expr(CartRefs.eligibleForCheckout),
] as const
