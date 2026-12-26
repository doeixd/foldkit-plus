import { Schema } from 'effect'
import { Expr, Path, Transition } from '@doeixd/metakit'
import * as Bool from '@doeixd/metakit/bool'
import { Decimal, Id, Money, OrderedEnum, Text } from '@doeixd/metakit/domain'
import * as Eq from '@doeixd/metakit/eq'
import * as History from '@doeixd/metakit/history'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Num from '@doeixd/metakit/num'
import * as Ord from '@doeixd/metakit/ord'
import * as Sets from '@doeixd/metakit/sets'
import * as Str from '@doeixd/metakit/str'
import * as Tooling from '@doeixd/metakit/tooling'

// ---------------------------------------------------------------------------
// 1. Domain types & Schemas
// ---------------------------------------------------------------------------

export const Usd = Money.make('USD')
export const DiscountRate = Decimal.make({ scale: 2 })
export const FlagId = Id.make('Flag', { prefix: 'flg_', minLength: 5, maxLength: 32 })
export const PlanTier = OrderedEnum.make(['free', 'starter', 'pro', 'enterprise'] as const)

/**
 * Portable evaluation context compatible with Language.safeIntK3 bundles
 * (every field maps to a scalar slot: int, bool, or text without extra range/length checks).
 */
export const PortableEvalContext = Schema.Struct({
  userId: Text.schema,
  email: Text.schema,
  country: Schema.Literals(['US', 'CA', 'GB', 'DE', 'JP']),
  plan: Schema.Literals(['free', 'starter', 'pro', 'enterprise']),
  seatCount: Schema.Int,
  basePriceCents: Usd,
  accountAgeDays: Schema.Int,
  isBetaOptIn: Schema.Boolean,
})
export type PortableEvalContext = typeof PortableEvalContext.Type

/**
 * Alternate schema with incompatible field types, used to verify
 * ArtifactClaimError rejection when decoding untrusted artifacts.
 */
export const MismatchedEvalContext = Schema.Struct({
  userId: Text.schema,
  email: Text.schema,
  country: Schema.Literals(['US', 'CA']),
  plan: Schema.Literals(['free', 'pro']),
  seatCount: Text.schema,
  basePriceCents: Schema.Int,
  accountAgeDays: Schema.Int,
  isBetaOptIn: Schema.Boolean,
})

/**
 * Segment/role targeting context for Set-algebraic feature flag rules.
 */
export const SegmentContext = Schema.Struct({
  userRoles: Schema.Array(Text.schema),
  requiredRoles: Schema.Array(Text.schema),
  blockedRoles: Schema.Array(Text.schema),
})
export type SegmentContext = typeof SegmentContext.Type

/**
 * Domain pricing context exercising Money, Decimal, and OrderedEnum.
 */
export const DomainPricingContext = Schema.Struct({
  plan: PlanTier.schema,
  listPrice: Usd,
  rate: DiscountRate,
})
export type DomainPricingContext = typeof DomainPricingContext.Type

// ---------------------------------------------------------------------------
// 2. Operator-authored portable rules (feature flags & pricing)
// ---------------------------------------------------------------------------

const $ctx = Path.from(PortableEvalContext)

const normalizedEmail = Str.lowerAscii(Str.trim($ctx.email))

/**
 * Feature-flag rule v1: enables beta feature for opted-in users outside JP
 * with >= 30 days tenure who are on pro/enterprise OR have >= 5 seats on an @acme.io domain.
 */
export const betaFlagRuleV1 = Expr.all(
  $ctx.isBetaOptIn,
  Eq.isNot($ctx.country, 'JP'),
  Ord.gte($ctx.accountAgeDays, 30),
  Bool.or(
    Bool.or(Eq.is($ctx.plan, 'pro'), Eq.is($ctx.plan, 'enterprise')),
    Bool.and(Ord.gte($ctx.seatCount, 5), Str.endsWith(normalizedEmail, '@acme.io')),
  ),
)

/**
 * Feature-flag rule v2: relaxes tenure to 14 days and seat threshold to 3.
 */
export const betaFlagRuleV2 = Expr.all(
  $ctx.isBetaOptIn,
  Eq.isNot($ctx.country, 'JP'),
  Ord.gte($ctx.accountAgeDays, 14),
  Bool.or(
    Bool.or(Eq.is($ctx.plan, 'pro'), Eq.is($ctx.plan, 'enterprise')),
    Bool.and(Ord.gte($ctx.seatCount, 3), Str.endsWith(normalizedEmail, '@acme.io')),
  ),
)

/**
 * Pricing rule v1: computes effective price in cents.
 * - enterprise with >= 10 seats: basePriceCents - seatCount * 200 (floored at 0)
 * - pro with basePriceCents >= 500: basePriceCents - 500
 * - otherwise: basePriceCents
 */
const enterpriseDiscount = Num.mul($ctx.seatCount, 200)
const enterpriseNet = Expr.when(Ord.gte($ctx.basePriceCents, enterpriseDiscount), {
  then: Num.sub($ctx.basePriceCents, enterpriseDiscount),
  else: 0,
})
const proNet = Expr.when(Ord.gte($ctx.basePriceCents, 500), {
  then: Num.sub($ctx.basePriceCents, 500),
  else: $ctx.basePriceCents,
})

export const effectivePriceRule = Expr.when(
  Bool.and(Eq.is($ctx.plan, 'enterprise'), Ord.gte($ctx.seatCount, 10)),
  {
    then: enterpriseNet,
    else: Expr.when(Eq.is($ctx.plan, 'pro'), {
      then: proNet,
      else: $ctx.basePriceCents,
    }),
  },
)

/**
 * Sliced-environment variants for portable bundles (`Artifact.encodeExprBundle` / `decodeBundle`)
 * and `Artifact.decodeExpr` over `{ ctx: PortableEvalContext }`.
 */
export const betaFlagBundleRule = Expr.in({ ctx: PortableEvalContext }, ({ ctx }) =>
  Expr.all(
    ctx.isBetaOptIn,
    Eq.isNot(ctx.country, 'JP'),
    Ord.gte(ctx.accountAgeDays, 30),
    Bool.or(
      Bool.or(Eq.is(ctx.plan, 'pro'), Eq.is(ctx.plan, 'enterprise')),
      Bool.and(
        Ord.gte(ctx.seatCount, 5),
        Str.endsWith(Str.lowerAscii(Str.trim(ctx.email)), '@acme.io'),
      ),
    ),
  ),
)

export const effectivePriceBundleRule = Expr.in({ ctx: PortableEvalContext }, ({ ctx }) => {
  const entDisc = Num.mul(ctx.seatCount, 200)
  const entNet = Expr.when(Ord.gte(ctx.basePriceCents, entDisc), {
    then: Num.sub(ctx.basePriceCents, entDisc),
    else: 0,
  })
  const pNet = Expr.when(Ord.gte(ctx.basePriceCents, 500), {
    then: Num.sub(ctx.basePriceCents, 500),
    else: ctx.basePriceCents,
  })
  return Expr.when(Bool.and(Eq.is(ctx.plan, 'enterprise'), Ord.gte(ctx.seatCount, 10)), {
    then: entNet,
    else: Expr.when(Eq.is(ctx.plan, 'pro'), {
      then: pNet,
      else: ctx.basePriceCents,
    }),
  })
})

/**
 * Segment targeting rule using @doeixd/metakit/sets.
 */
const $seg = Path.from(SegmentContext)
export const segmentAccessRule = Bool.and(
  Sets.subset($seg.requiredRoles, $seg.userRoles),
  Sets.disjoint($seg.userRoles, $seg.blockedRoles),
)
export const segmentCombinedRoleCount = Sets.count(Sets.union($seg.userRoles, $seg.requiredRoles))

/**
 * Domain pricing rule using Money.mul, Decimal, and OrderedEnum.
 */
const $dom = Path.from(DomainPricingContext)
export const domainDiscountCents = Expr.when(PlanTier.gte($dom.plan, 'pro'), {
  then: Money.mul($dom.listPrice, $dom.rate),
  else: Money.minor(Usd, 0),
})

// ---------------------------------------------------------------------------
// 3. Operator rule-publication configuration & contract-first transitions
// ---------------------------------------------------------------------------

export const BoundedPrice = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))
export const BoundedDiscount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500_000 }))
export const RolloutPct = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
export const RevisionNum = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 }))

export const PricingConfigBase = Schema.Struct({
  flagKey: Text.schema,
  enabled: Schema.Boolean,
  rolloutPct: RolloutPct,
  basePriceCents: BoundedPrice,
  maxDiscountCents: BoundedDiscount,
  activeDiscountCents: BoundedDiscount,
  revision: RevisionNum,
}).annotate({
  title: 'PricingConfig',
  description: 'Operator-managed feature flag and pricing bounds configuration',
})
export type PricingConfigBase = typeof PricingConfigBase.Type

export const PricingConfig = PricingConfigBase.pipe(
  Expr.refine($ =>
    Expr.all(
      Ord.lte($.activeDiscountCents, $.maxDiscountCents),
      Ord.lte($.maxDiscountCents, $.basePriceCents),
      Ord.gte($.rolloutPct, 0),
      Ord.lte($.rolloutPct, 100),
    ),
  ),
)
export type PricingConfig = typeof PricingConfig.Type

export const initialPricingConfig: PricingConfig = {
  flagKey: 'flg_beta_checkout',
  enabled: true,
  rolloutPct: 25,
  basePriceCents: 10_000,
  maxDiscountCents: 3_000,
  activeDiscountCents: 1_000,
  revision: 1,
}

export const PublishRuleInput = Schema.Struct({
  rolloutPct: RolloutPct,
  activeDiscountCents: BoundedDiscount,
})

export const ToggleFlagInput = Schema.Struct({
  enabled: Schema.Boolean,
})

/**
 * Contract-first transition: publish updated rollout & discount bounds.
 * Requires new discount <= maxDiscountCents and revision < 100_000.
 * Ensures activeDiscountCents <= maxDiscountCents and revision increases by 1.
 */
export const PublishPricingRuleContract = Transition.contract({
  state: PricingConfig,
  input: PublishRuleInput,
})
  .requires(({ state, input }) =>
    Expr.all(
      Ord.lte(input.activeDiscountCents, state.maxDiscountCents),
      Ord.lt(state.revision, 100_000),
    ),
  )
  .ensures(({ state, next }) =>
    Expr.all(
      Ord.lte(next.activeDiscountCents, next.maxDiscountCents),
      Ord.lte(next.maxDiscountCents, next.basePriceCents),
      Eq.is(next.revision, Num.add(state.revision, 1)),
    ),
  )

export const publishRuleHistory = History.authorContract(
  PublishPricingRuleContract,
  initialPricingConfig,
)
  .send(
    { rolloutPct: 50, activeDiscountCents: 2_000 },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.revision, 2)],
    }),
  )
  .send({ rolloutPct: 75, activeDiscountCents: 4_000 }, History.Expect.refused({ _tag: 'Guard' }))
  .done()

export const PublishPricingRule = PublishPricingRuleContract.implement({
  when: ({ state, input }) =>
    Expr.all(
      Ord.lte(input.activeDiscountCents, state.maxDiscountCents),
      Ord.lt(state.revision, 100_000),
    ),
  apply: ({ state, input }) => [
    Transition.set(state.rolloutPct, input.rolloutPct),
    Transition.set(state.activeDiscountCents, input.activeDiscountCents),
    Transition.set(state.revision, Num.add(state.revision, 1)),
  ],
})

/**
 * Unrefined-state transition for Compile.transition (since Compile.machine/transition
 * cannot compile root Expr.refine invariants on the state Schema).
 */
export const ClientPublishPricingRule = Transition.make({
  state: PricingConfigBase,
  input: PublishRuleInput,
  when: ({ state, input }) =>
    Expr.all(
      Ord.lte(input.activeDiscountCents, state.maxDiscountCents),
      Ord.lt(state.revision, 100_000),
    ),
  apply: ({ state, input }) => [
    Transition.set(state.rolloutPct, input.rolloutPct),
    Transition.set(state.activeDiscountCents, input.activeDiscountCents),
    Transition.set(state.revision, Num.add(state.revision, 1)),
  ],
})

export const ToggleFlagContract = Transition.contract({
  state: PricingConfig,
  input: ToggleFlagInput,
}).ensures(({ state, next }) =>
  Expr.all(
    Eq.is(next.basePriceCents, state.basePriceCents),
    Eq.is(next.activeDiscountCents, state.activeDiscountCents),
  ),
)

export const ToggleFlag = ToggleFlagContract.implement({
  apply: ({ state, input }) => [Transition.set(state.enabled, input.enabled)],
})

export const PricingMachine = Machine.make({
  state: PricingConfig,
  start: initialPricingConfig,
  transitions: {
    PublishPricingRule,
    ToggleFlag,
  },
})

export const pricingHappyHistory = History.author(PricingMachine, initialPricingConfig)
  .send(
    PricingMachine.transitions.PublishPricingRule,
    { rolloutPct: 60, activeDiscountCents: 2_500 },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.activeDiscountCents, 2_500)],
    }),
  )
  .send(
    PricingMachine.transitions.ToggleFlag,
    { enabled: false },
    History.Expect.admitted({
      predicates: [({ next }) => Eq.is(next.enabled, false)],
    }),
  )
  .done()

// ---------------------------------------------------------------------------
// 4. Tooling definitions (pre-implementation, post-implementation, revised v2)
// ---------------------------------------------------------------------------

export const FlagRefs = Kit.refs('dogfood.flags', {
  betaFlag: betaFlagRuleV1,
  effectivePrice: effectivePriceRule,
  publishContract: PublishPricingRuleContract,
  publish: PublishPricingRule,
  toggleContract: ToggleFlagContract,
  toggle: ToggleFlag,
  machine: PricingMachine,
})

export const RevisedFlagRefs = Kit.refs('dogfood.flags', {
  betaFlag: betaFlagRuleV2,
  effectivePrice: effectivePriceRule,
  publishContract: PublishPricingRuleContract,
  publish: PublishPricingRule,
  toggleContract: ToggleFlagContract,
  toggle: ToggleFlag,
  machine: PricingMachine,
})

export const PreImplementationDefinitions = [
  Tooling.Definition.expr(FlagRefs.betaFlag),
  Tooling.Definition.expr(FlagRefs.effectivePrice),
  Tooling.Definition.transitionContract(FlagRefs.publishContract),
  Tooling.Definition.transitionContract(FlagRefs.toggleContract),
] as const

export const PostImplementationDefinitions = [
  Tooling.Definition.expr(FlagRefs.betaFlag),
  Tooling.Definition.expr(FlagRefs.effectivePrice),
  Tooling.Definition.transitionContract(FlagRefs.publishContract),
  Tooling.Definition.transition(FlagRefs.publish, { implements: FlagRefs.publishContract }),
  Tooling.Definition.transitionContract(FlagRefs.toggleContract),
  Tooling.Definition.transition(FlagRefs.toggle, { implements: FlagRefs.toggleContract }),
  Tooling.Definition.machine(FlagRefs.machine),
] as const

export const RevisedDefinitions = [
  Tooling.Definition.expr(RevisedFlagRefs.betaFlag),
  Tooling.Definition.expr(RevisedFlagRefs.effectivePrice),
  Tooling.Definition.transitionContract(RevisedFlagRefs.publishContract),
  Tooling.Definition.transition(RevisedFlagRefs.publish, {
    implements: RevisedFlagRefs.publishContract,
  }),
  Tooling.Definition.transitionContract(RevisedFlagRefs.toggleContract),
  Tooling.Definition.transition(RevisedFlagRefs.toggle, {
    implements: RevisedFlagRefs.toggleContract,
  }),
  Tooling.Definition.machine(RevisedFlagRefs.machine),
] as const
