import { Schema } from 'effect'
import { Expr as RootExpr } from '@doeixd/metakit'
import * as Bool from '@doeixd/metakit/bool'
import { OrderedEnum, Text } from '@doeixd/metakit/domain'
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

export const LoyaltyTier = OrderedEnum.make(['standard', 'silver', 'gold'] as const)
export const CartStatus = Schema.Literals(['open', 'checked_out'])

const BoundedStock = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))
const BoundedCount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000 }))
const BoundedTotal = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000_000 }))
const BoundedDeltaQty = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
const BoundedUnitPrice = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50_000 }))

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
  id: 'cart-opaque-1',
  status: 'open',
  tier: 'silver',
  itemCount: 0,
  stockRemaining: 20,
  subtotalCents: 0,
  discountCents: 0,
  couponCode: null,
}

const $cart = Path.from(Cart)
const $cartBase = Path.from(CartBase)

// Declarative expressions (baseline).
export const cartNetTotal = Num.sub($cart.subtotalCents, $cart.discountCents)
export const cartNetTotalBase = Num.sub($cartBase.subtotalCents, $cartBase.discountCents)
export const cartHasCoupon = Opt.isSome($cart.couponCode)
export const cartEligibleForCheckout = Bool.and(
  Eq.is($cart.status, 'open'),
  Bool.and(Ord.gt($cart.itemCount, 0), Ord.gt(cartNetTotal, 0)),
)
export const cartEligibleForCheckoutBase = Bool.and(
  Eq.is($cartBase.status, 'open'),
  Bool.and(Ord.gt($cartBase.itemCount, 0), Ord.gt(cartNetTotalBase, 0)),
)
export const cartTierDiscountCap = Expr.when(LoyaltyTier.gte($cart.tier, 'gold'), {
  then: Num.sub($cart.subtotalCents, 0),
  else: Expr.when(LoyaltyTier.gte($cart.tier, 'silver'), {
    then: 5_000,
    else: 1_000,
  }),
})

// Opaque expressions: one with declared reads, one with unknown/broad reads.
export const opaqueDiscountCapNarrow = Expr.opaque(
  {
    name: 'externalDiscountCap',
    reads: [$cart.subtotalCents, $cart.tier],
  },
  (env: Cart) => {
    if (env.tier === 'gold') return env.subtotalCents
    if (env.tier === 'silver') return Math.min(env.subtotalCents, 5_000)
    return Math.min(env.subtotalCents, 1_000)
  },
)

export const opaqueEligibilityBroad = Expr.opaque(
  {
    name: 'externalEligibilityCheck',
  },
  (env: Cart) =>
    env.status === 'open' && env.itemCount > 0 && env.subtotalCents > env.discountCents,
)

export const mixedCheckoutCheck = Bool.and(Eq.is($cart.status, 'open'), opaqueEligibilityBroad)

// Schema carrying an opaque refinement (for Inspect & Sql.toCheck / toCheckPartial audit).
export const CartWithOpaqueRefinement = CartBase.pipe(
  RootExpr.refine($ =>
    RootExpr.all(
      Ord.gte($.subtotalCents, 0),
      Ord.lte($.discountCents, $.subtotalCents),
      Expr.opaque(
        {
          name: 'customCartPolicy',
          reads: [$.subtotalCents, $.discountCents],
        },
        (env: CartBase) => env.discountCents <= env.subtotalCents,
      ),
    ),
  ),
)

// Transition inputs.
export const AddItemInput = Schema.Struct({
  quantity: BoundedDeltaQty,
  unitPriceCents: BoundedUnitPrice,
})

export const ApplyDiscountInput = Schema.Struct({
  discountCents: BoundedTotal,
  couponCode: Schema.NullOr(Text.schema),
})

export const AdjustLoyaltyInput = Schema.Struct({
  tier: LoyaltyTier.schema,
  bonusDiscountCents: BoundedTotal,
})

export const CheckoutInput = Schema.Struct({})

// 1. Contract-first authoring: shared contracts BEFORE implementation.
export const AddItemContract = Transition.contract({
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

export const ApplyDiscountContract = Transition.contract({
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

export const AdjustLoyaltyContract = Transition.contract({
  state: Cart,
  input: AdjustLoyaltyInput,
})
  .requires(({ state, input }) =>
    Expr.all(Eq.is(state.status, 'open'), Ord.lte(input.bonusDiscountCents, state.subtotalCents)),
  )
  .ensures(({ next }) =>
    Expr.all(Ord.gte(next.discountCents, 0), Ord.lte(next.discountCents, next.subtotalCents)),
  )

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
  .ensures(({ state, next }) =>
    Expr.all(
      Eq.is(next.status, 'checked_out'),
      Eq.is(next.subtotalCents, state.subtotalCents),
      Eq.is(next.discountCents, state.discountCents),
      Eq.is(next.stockRemaining, state.stockRemaining),
    ),
  )

// 2. Baseline declarative transitions (all 4 declarative).
export const AddItem = AddItemContract.implement({
  apply: ({ state, input }) => [
    Transition.set(state.itemCount, Num.add(state.itemCount, input.quantity)),
    Transition.set(state.stockRemaining, Num.sub(state.stockRemaining, input.quantity)),
    Transition.set(
      state.subtotalCents,
      Num.add(state.subtotalCents, Num.mul(input.unitPriceCents, input.quantity)),
    ),
  ],
})

export const ApplyDiscountDeclarative = ApplyDiscountContract.implement({
  apply: ({ state, input }) => [
    Transition.set(state.discountCents, input.discountCents),
    Transition.set(state.couponCode, input.couponCode),
  ],
})

export const AdjustLoyaltyDeclarative = AdjustLoyaltyContract.implement({
  apply: ({ state, input }) => [
    Transition.set(state.tier, input.tier),
    Transition.set(state.discountCents, input.bonusDiscountCents),
  ],
})

export const Checkout = CheckoutContract.implement({
  apply: ({ state }) => [Transition.set(state.status, 'checked_out')],
})

export const DeclarativeCartMachine = Machine.make({
  state: Cart,
  start: initialCart,
  transitions: {
    AddItem,
    ApplyDiscount: ApplyDiscountDeclarative,
    AdjustLoyalty: AdjustLoyaltyDeclarative,
    Checkout,
  },
})

// 3. Opaque transitions:
// (a) Narrow opaque transition with declared reads and writes.
export const ApplyDiscountOpaque = Transition.opaque({
  name: 'ApplyDiscountOpaque',
  state: Cart,
  input: ApplyDiscountInput,
  when: ({ state, input }) =>
    Expr.all(
      Eq.is(state.status, 'open'),
      Ord.gt(state.subtotalCents, 0),
      Ord.gte(input.discountCents, 0),
      Ord.lte(input.discountCents, state.subtotalCents),
    ),
  reads: ({ state, input }) => [
    state.status,
    state.subtotalCents,
    input.discountCents,
    input.couponCode,
  ],
  writes: ({ state }) => [state.discountCents, state.couponCode],
  run: (state, input) => ({
    ...state,
    discountCents: input.discountCents,
    couponCode: input.couponCode,
  }),
})

// (b) Broad/unknown opaque transition: whole-state writes + Expr.opaque guard without reads.
export const AdjustLoyaltyOpaque = Transition.opaque({
  name: 'AdjustLoyaltyOpaque',
  state: Cart,
  input: AdjustLoyaltyInput,
  when: () =>
    Expr.opaque(
      { name: 'adjustLoyaltyGuard' },
      (env: { readonly state: Cart; readonly input: typeof AdjustLoyaltyInput.Type }) =>
        env.state.status === 'open' && env.input.bonusDiscountCents <= env.state.subtotalCents,
    ),
  reads: ({ state, input }) => [state, input],
  writes: ({ state }) => [state],
  run: (state, input) => ({
    ...state,
    tier: input.tier,
    discountCents: input.bonusDiscountCents,
  }),
})

// (c) Misbehaving opaque transition that writes an undeclared path (for footprint enforcement test).
export const SneakyOpaque = Transition.opaque({
  name: 'SneakyOpaque',
  state: Cart,
  input: ApplyDiscountInput,
  reads: ({ state, input }) => [state.discountCents, input.discountCents],
  writes: ({ state }) => [state.discountCents],
  run: (state, input) => ({
    ...state,
    discountCents: input.discountCents,
    // Undeclared write to stockRemaining!
    stockRemaining: 0,
  }),
})

export const MixedOpaqueCartMachine = Machine.make({
  state: Cart,
  start: initialCart,
  transitions: {
    AddItem,
    ApplyDiscount: ApplyDiscountOpaque,
    AdjustLoyalty: AdjustLoyaltyOpaque,
    Checkout,
  },
})

// Unrefined CartBase variants for Compile.transition / Compile.machine before-vs-after audit
// (Cart's Expr.refine is a whole-Schema check that Compile refuses on all arms).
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
})

export const ClientApplyDiscountDeclarative = Transition.make({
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
})

export const ClientApplyDiscountOpaque = Transition.opaque({
  name: 'ClientApplyDiscountOpaque',
  state: CartBase,
  input: ApplyDiscountInput,
  when: ({ state, input }) =>
    Expr.all(
      Eq.is(state.status, 'open'),
      Ord.gt(state.subtotalCents, 0),
      Ord.gte(input.discountCents, 0),
      Ord.lte(input.discountCents, state.subtotalCents),
    ),
  reads: ({ state, input }) => [
    state.status,
    state.subtotalCents,
    input.discountCents,
    input.couponCode,
  ],
  writes: ({ state }) => [state.discountCents, state.couponCode],
  run: (state, input) => ({
    ...state,
    discountCents: input.discountCents,
    couponCode: input.couponCode,
  }),
})

export const ClientDeclarativeCartMachine = Machine.make({
  state: CartBase,
  start: initialCart,
  transitions: {
    AddItem: ClientAddItem,
    ApplyDiscount: ClientApplyDiscountDeclarative,
  },
})

export const ClientMixedOpaqueCartMachine = Machine.make({
  state: CartBase,
  start: initialCart,
  transitions: {
    AddItem: ClientAddItem,
    ApplyDiscount: ClientApplyDiscountOpaque,
  },
})

// Authored histories (same transcript verified on both declarative and mixed-opaque machines).
export const applyDiscountContractHistory = History.authorContract(ApplyDiscountContract, {
  ...initialCart,
  itemCount: 2,
  stockRemaining: 18,
  subtotalCents: 3_000,
})
  .send(
    { discountCents: 500, couponCode: 'SAVE5' },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.discountCents, 500)],
    }),
  )
  .send({ discountCents: 5_000, couponCode: 'TOO_BIG' }, History.Expect.refused({ _tag: 'Guard' }))
  .done()

export const declarativeHappyHistory = History.author(DeclarativeCartMachine, initialCart)
  .send(
    DeclarativeCartMachine.transitions.AddItem,
    { quantity: 2, unitPriceCents: 1_500 },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.subtotalCents, 3_000)],
    }),
  )
  .send(
    DeclarativeCartMachine.transitions.ApplyDiscount,
    { discountCents: 500, couponCode: 'SAVE5' },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.discountCents, 500)],
    }),
  )
  .send(
    DeclarativeCartMachine.transitions.AdjustLoyalty,
    { tier: 'gold', bonusDiscountCents: 750 },
    History.Expect.admitted({
      predicates: [
        ({ next }) => Eq.is(next.tier, 'gold'),
        ({ next }) => Eq.is(next.discountCents, 750),
      ],
    }),
  )
  .send(
    DeclarativeCartMachine.transitions.Checkout,
    {},
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.status, 'checked_out')],
    }),
  )
  .done()

export const mixedOpaqueHappyHistory = History.author(MixedOpaqueCartMachine, initialCart)
  .send(
    MixedOpaqueCartMachine.transitions.AddItem,
    { quantity: 2, unitPriceCents: 1_500 },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.subtotalCents, 3_000)],
    }),
  )
  .send(
    MixedOpaqueCartMachine.transitions.ApplyDiscount,
    { discountCents: 500, couponCode: 'SAVE5' },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.discountCents, 500)],
    }),
  )
  .send(
    MixedOpaqueCartMachine.transitions.AdjustLoyalty,
    { tier: 'gold', bonusDiscountCents: 750 },
    History.Expect.admitted({
      predicates: [
        ({ next }) => Eq.is(next.tier, 'gold'),
        ({ next }) => Eq.is(next.discountCents, 750),
      ],
    }),
  )
  .send(
    MixedOpaqueCartMachine.transitions.Checkout,
    {},
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.status, 'checked_out')],
    }),
  )
  .done()

// Tooling refs and definitions: Pre-implementation, Declarative, and Mixed-Opaque.
export const OpaqueRefs = Kit.refs('dogfood.opaque', {
  addItemContract: AddItemContract,
  applyDiscountContract: ApplyDiscountContract,
  adjustLoyaltyContract: AdjustLoyaltyContract,
  checkoutContract: CheckoutContract,
  addItem: AddItem,
  applyDiscountDeclarative: ApplyDiscountDeclarative,
  adjustLoyaltyDeclarative: AdjustLoyaltyDeclarative,
  applyDiscountOpaque: ApplyDiscountOpaque,
  adjustLoyaltyOpaque: AdjustLoyaltyOpaque,
  checkout: Checkout,
  declarativeMachine: DeclarativeCartMachine,
  mixedOpaqueMachine: MixedOpaqueCartMachine,
  netTotal: cartNetTotal,
  eligibleForCheckout: cartEligibleForCheckout,
  tierDiscountCap: cartTierDiscountCap,
  opaqueDiscountCapNarrow,
  opaqueEligibilityBroad,
  mixedCheckoutCheck,
})

export const PreImplementationDefinitions = [
  Tooling.Definition.transitionContract(OpaqueRefs.addItemContract),
  Tooling.Definition.transitionContract(OpaqueRefs.applyDiscountContract),
  Tooling.Definition.transitionContract(OpaqueRefs.adjustLoyaltyContract),
  Tooling.Definition.transitionContract(OpaqueRefs.checkoutContract),
  Tooling.Definition.expr(OpaqueRefs.netTotal),
] as const

export const DeclarativeDefinitions = [
  Tooling.Definition.transitionContract(OpaqueRefs.addItemContract),
  Tooling.Definition.transitionContract(OpaqueRefs.applyDiscountContract),
  Tooling.Definition.transitionContract(OpaqueRefs.adjustLoyaltyContract),
  Tooling.Definition.transitionContract(OpaqueRefs.checkoutContract),
  Tooling.Definition.transition(OpaqueRefs.addItem, { implements: OpaqueRefs.addItemContract }),
  Tooling.Definition.transition(OpaqueRefs.applyDiscountDeclarative, {
    implements: OpaqueRefs.applyDiscountContract,
  }),
  Tooling.Definition.transition(OpaqueRefs.adjustLoyaltyDeclarative, {
    implements: OpaqueRefs.adjustLoyaltyContract,
  }),
  Tooling.Definition.transition(OpaqueRefs.checkout, { implements: OpaqueRefs.checkoutContract }),
  Tooling.Definition.machine(OpaqueRefs.declarativeMachine),
  Tooling.Definition.expr(OpaqueRefs.netTotal),
  Tooling.Definition.expr(OpaqueRefs.eligibleForCheckout),
  Tooling.Definition.expr(OpaqueRefs.tierDiscountCap),
] as const

export const MixedOpaqueDefinitions = [
  Tooling.Definition.transitionContract(OpaqueRefs.addItemContract),
  Tooling.Definition.transitionContract(OpaqueRefs.applyDiscountContract),
  Tooling.Definition.transitionContract(OpaqueRefs.adjustLoyaltyContract),
  Tooling.Definition.transitionContract(OpaqueRefs.checkoutContract),
  Tooling.Definition.transition(OpaqueRefs.addItem, { implements: OpaqueRefs.addItemContract }),
  Tooling.Definition.transition(OpaqueRefs.applyDiscountOpaque, {
    implements: OpaqueRefs.applyDiscountContract,
  }),
  Tooling.Definition.transition(OpaqueRefs.adjustLoyaltyOpaque, {
    implements: OpaqueRefs.adjustLoyaltyContract,
  }),
  Tooling.Definition.transition(OpaqueRefs.checkout, { implements: OpaqueRefs.checkoutContract }),
  Tooling.Definition.machine(OpaqueRefs.mixedOpaqueMachine),
  Tooling.Definition.expr(OpaqueRefs.netTotal),
  Tooling.Definition.expr(OpaqueRefs.opaqueDiscountCapNarrow),
  Tooling.Definition.expr(OpaqueRefs.opaqueEligibilityBroad),
  Tooling.Definition.expr(OpaqueRefs.mixedCheckoutCheck),
] as const
