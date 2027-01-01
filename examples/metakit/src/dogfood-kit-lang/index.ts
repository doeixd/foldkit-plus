import { Function, PrimaryKey, Schema, pipe } from 'effect'
import { Expr, Node, Num, Ord, Path } from '@doeixd/metakit'
import { Id, Money, OrderedEnum } from '@doeixd/metakit/domain'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'

// ---------------------------------------------------------------------------
// 1. Domain Schemas
// ---------------------------------------------------------------------------

export const Points = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))
export const MultiplierPct = Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 500 }))
export const SpendCents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000_000 }))

export const Tier = OrderedEnum.make(['starter', 'silver', 'gold', 'platinum'])
export const RewardCredit = Money.make('USD')
export const MemberId = Id.make('Member', { prefix: 'mem_' })

export const Member = Schema.Struct({
  id: MemberId,
  points: Points,
  tier: Tier.schema,
  spendCents: SpendCents,
  bonusPct: MultiplierPct,
  active: Schema.Boolean,
}).annotate({ identifier: 'LoyaltyMember' })

export type Member = typeof Member.Type

// ---------------------------------------------------------------------------
// 2. Custom Primitive & Generic Operations with Laws
// ---------------------------------------------------------------------------

export const combinePoints = Operation.define({
  id: 'loyalty.combinePoints',
  args: [Points, Points],
  returns: Points,
  claims: {
    commutative: true,
    associative: true,
    identity: { value: 0, side: 'both' },
    absorbing: { value: 1_000_000, result: 1_000_000, side: 'both' },
    monotone: ['up', 'up'],
    total: true,
  },
})

export const scalePoints = Operation.define({
  id: 'loyalty.scalePoints',
  args: [Points, MultiplierPct],
  returns: Points,
  claims: {
    monotone: ['up', 'up'],
    total: true,
  },
})

export const higherOf = Operation.define({
  id: 'loyalty.higherOf',
  over: <S extends Schema.Codec<number>>(of: S) => ({
    args: [of, of],
    returns: of,
    claims: {
      commutative: true,
      associative: true,
      idempotent: true,
      monotone: ['up', 'up'],
      total: true,
    },
  }),
})

export const higherPoints = higherOf(Points)

// ---------------------------------------------------------------------------
// 3. Language Grouping, Complete JS Implementations & Pipeable Combinators
// ---------------------------------------------------------------------------

export const LoyaltyLanguage = Language.make({
  loyalty: {
    combinePoints,
    scalePoints,
    higherPoints,
  },
})

export const loyaltyImpls = Language.complete(
  LoyaltyLanguage,
  Operation.implementations(
    'loyalty-js',
    Operation.implement(combinePoints, (a, b) => Math.min(1_000_000, a + b)),
    Operation.implement(scalePoints, (pts, pct) =>
      Math.min(1_000_000, Math.trunc((pts * pct) / 100)),
    ),
    Operation.implement(higherOf, (a, b) => (a > b ? a : b)),
  ),
)

export const Loyalty = Kit.dualLanguage(LoyaltyLanguage)

// Data-last combinator with piped value at argument index 1 (rate -> scaled points).
export const scalePointsOf = Kit.dual(scalePoints, { self: 1 })

// Built-in pipeable combinator typed with Kit.TermInput and Kit.StrictExpr.
export const floorAt: {
  <const Floor extends Kit.TermInput<number | null>>(
    floor: Floor,
  ): <const Val extends Kit.TermInput<number | null>>(
    value: Val,
  ) => Kit.StrictExpr<readonly [Val, Floor], number>
  <
    const Val extends Kit.TermInput<number | null>,
    const Floor extends Kit.TermInput<number | null>,
  >(
    value: Val,
    floor: Floor,
  ): Kit.StrictExpr<readonly [Val, Floor], number>
} = Function.dual(2, (value: Kit.TermInput<number | null>, floor: Kit.TermInput<number | null>) =>
  Expr.when(Ord.lt(value, floor), { then: floor, else: value }),
)

// ---------------------------------------------------------------------------
// 4. Typed References & Exhaustive Lookup Tables
// ---------------------------------------------------------------------------

export const Perks = Kit.refs('loyalty.perk', {
  welcome: { bonus: 500, minTier: 'starter' as const },
  doubleWeekend: { bonus: 2_000, minTier: 'silver' as const },
  loungePass: { bonus: 5_000, minTier: 'gold' as const },
})

export const PerkLabels = Kit.table(Perks, [
  [Perks.welcome, 'Welcome Bonus'],
  [Perks.doubleWeekend, 'Double Points Weekend'],
  [Perks.loungePass, 'VIP Lounge Pass'],
])

export const perkBonus = (
  member: Kit.PathAccessor<Member, Member>,
  perk: Kit.RefOf<typeof Perks>,
) => {
  const { def } = Kit.resolve(Perks, perk, 'Loyalty.perkBonus')
  return Expr.when(Tier.gte(member.tier, def.minTier), { then: def.bonus, else: 0 })
}

export const perkAddress = (perk: Kit.RefOf<typeof Perks>): Kit.AddressText =>
  Kit.resolve(Perks, perk, 'Loyalty.perkAddress').address

export const perkPrimaryKey = (perk: Kit.RefOf<typeof Perks>): string =>
  PrimaryKey.value(Kit.resolve(Perks, perk, 'Loyalty.perkPrimaryKey'))

export const perkLabel = <R extends Kit.RefOf<typeof Perks>>(perk: R) =>
  Kit.lookup(PerkLabels, perk)

// ---------------------------------------------------------------------------
// 5. Staged Builder Carrying its Reader
// ---------------------------------------------------------------------------

export type RewardEvaluator = <Env, A>(expr: Kit.Expr<Env, A>, env: Env) => A

export const EvalSlot = Kit.readerSlot<RewardEvaluator>()('loyalty/eval')

export const program = <S extends Schema.Top, const Name extends string>(schema: S, name: Name) =>
  Kit.staged<Kit.Expr<S['Type'], unknown>>()(Path.from(schema), {
    owner: name,
    carry: [EvalSlot, (expr, env) => Expr.eval(expr, env, { foreign: loyaltyImpls })],
  })

export const evaluateReward = <
  Owner extends string,
  Env,
  Acc extends Readonly<Record<string, Kit.Expr<Env, unknown>>>,
  K extends keyof Acc & string,
  A,
>(
  builtPlan: Kit.Carried<
    Kit.StagedPlan<Owner, Kit.PathAccessor<Env, Env>, Acc, Kit.Expr<Env, unknown>>,
    'loyalty/eval',
    RewardEvaluator
  >,
  env: NoInfer<Env>,
  ref: Kit.Ref<NoInfer<Owner>, K, Kit.Expr<NoInfer<Env>, A>>,
): A => {
  const resolved = Kit.resolve(builtPlan.refs, ref, 'Loyalty.evaluateReward')
  return Kit.readerOf(builtPlan, EvalSlot)(resolved.def, env)
}

export const memberRewardsPlan = program(Member, 'loyalty.memberRewards')
  .step(({ base }) => ({
    tierBonus: Expr.when(Tier.gte(base.tier, 'platinum'), {
      then: 5_000,
      else: Expr.when(Tier.gte(base.tier, 'gold'), {
        then: 2_500,
        else: Expr.when(Tier.gte(base.tier, 'silver'), { then: 1_000, else: 0 }),
      }),
    }),
  }))
  .step(({ base, derived }) => ({
    scaledPoints: pipe(base.points, Loyalty.loyalty.scalePoints(base.bonusPct)),
    welcomeEligible: perkBonus(base, Perks.welcome),
    tierFloor: pipe(derived.tierBonus, floorAt(500)),
  }))
  .step(({ derived }) => ({
    totalPoints: pipe(
      derived.scaledPoints,
      Loyalty.loyalty.combinePoints(derived.tierBonus),
      floorAt(100),
    ),
  }))
  .step(({ base, derived }) => ({
    qualifiesForVip: Expr.all(base.active, Ord.gte(derived.totalPoints, 10_000)),
    voucherCents: Expr.when(Expr.all(base.active, Ord.gte(derived.totalPoints, 10_000)), {
      then: 2_500,
      else: 0,
    }),
  }))
  .step(({ derived }) => ({
    effectiveBonus: Num.add(derived.tierBonus, derived.voucherCents),
  }))
  .build()

// ---------------------------------------------------------------------------
// 6. Custom Rewrite Pass & Front Pipeline
// ---------------------------------------------------------------------------

const isPoints = Schema.is(Points)

// Folds combinePoints(a, b) only when both literal arguments satisfy Points,
// preserving refusals for out-of-range literals.
export const foldCombinedPoints = Kit.Pass.rewrite({
  id: 'loyalty.foldCombinedPoints',
  version: 1,
  rewrite: Kit.Front.bottomUp(node => {
    if (!Node.$is('Call')(node) || node.op !== combinePoints.descriptor) return node
    const [a, b] = node.args
    return a !== undefined &&
      b !== undefined &&
      Node.$is('Lit')(a) &&
      Node.$is('Lit')(b) &&
      isPoints(a.value) &&
      isPoints(b.value)
      ? Node.Lit({ value: Math.min(1_000_000, a.value + b.value) })
      : node
  }),
})

export const loyaltyFront = Kit.Front.standard.pipe(
  Kit.Pipeline.after(Kit.Normalize.pass, foldCombinedPoints),
)

// Helper using Kit.ExactKeys to demonstrate curated utility types.
export const configureThresholds = <
  const T extends { readonly vipPoints: number; readonly floor: number },
>(
  config: T & Kit.ExactKeys<'vipPoints' | 'floor', T>,
) => config

// Helper using Kit.SchemaOf for generic Schema construction + decoding.
export const decodeWrapped = <S extends Kit.SchemaOf>(schema: S, raw: unknown) => {
  const Box = Schema.Struct({ payload: schema })
  return Schema.decodeUnknownSync(Box)(raw)
}

export const formatCredit = (minorUnits: number): string =>
  Money.format(RewardCredit, Money.minor(RewardCredit, minorUnits))
