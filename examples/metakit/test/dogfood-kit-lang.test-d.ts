import { Schema, pipe } from 'effect'
import { expectTypeOf } from 'vitest'
import { Path } from '@doeixd/metakit'
import { Money } from '@doeixd/metakit/domain'
import * as Kit from '@doeixd/metakit/kit'
import {
  Loyalty,
  Member,
  Perks,
  Points,
  RewardCredit,
  configureThresholds,
  evaluateReward,
  floorAt,
  higherOf,
  memberRewardsPlan,
  perkBonus,
  perkLabel,
  program,
  scalePointsOf,
} from '../src/dogfood-kit-lang/index.js'

const $member = Path.from(Member)
declare const sampleMember: Member

// ---------------------------------------------------------------------------
// 1. Positive zero-annotation inference
// ---------------------------------------------------------------------------

const totalPts = evaluateReward(memberRewardsPlan, sampleMember, memberRewardsPlan.refs.totalPoints)
expectTypeOf(totalPts).toEqualTypeOf<number>()

const isVip = evaluateReward(
  memberRewardsPlan,
  sampleMember,
  memberRewardsPlan.refs.qualifiesForVip,
)
expectTypeOf(isVip).toEqualTypeOf<boolean>()

const welcomeLabel = perkLabel(Perks.welcome)
expectTypeOf(welcomeLabel).toEqualTypeOf<'Welcome Bonus'>()

const pipedDual = pipe($member.points, Loyalty.loyalty.scalePoints($member.bonusPct))
expectTypeOf(pipedDual).toMatchTypeOf<Kit.Expr<Member, number>>()

const pipedSelf1 = pipe($member.bonusPct, scalePointsOf($member.points))
expectTypeOf(pipedSelf1).toMatchTypeOf<Kit.Expr<Member, number>>()

const floored = pipe($member.points, floorAt(100))
expectTypeOf(floored).toMatchTypeOf<Kit.Expr<Member, number>>()

// Null propagation via Kit.StrictExpr: nullable input yields number | null.
const NullableMember = Schema.Struct({ points: Schema.NullOr(Points) })
const $nullable = Path.from(NullableMember)
const nullableFloored = pipe($nullable.points, floorAt(100))
expectTypeOf(nullableFloored).toMatchTypeOf<Kit.Expr<typeof NullableMember.Type, number | null>>()

// Generic `over` operation infers without annotation.
const raisedPoints = higherOf(Points)($member.points, 500)
expectTypeOf(raisedPoints).toMatchTypeOf<Kit.Expr<Member, number>>()

// ---------------------------------------------------------------------------
// 2. Negative @ts-expect-error tests landing on the offending line
// ---------------------------------------------------------------------------

// Raw string rejected where a typed Kit.Ref is expected.
// @ts-expect-error raw string is not a Perks Ref
perkBonus($member, 'welcome')

// Ref from another Kit.refs collection rejected.
const OtherPerks = Kit.refs('loyalty.other', {
  welcome: { bonus: 100, minTier: 'starter' as const },
})
// @ts-expect-error foreign Ref owner is rejected
perkBonus($member, OtherPerks.welcome)

// Missing key in Kit.table fails to compile.
// @ts-expect-error loungePass is missing from exhaustive table
Kit.table(Perks, [
  [Perks.welcome, 'Welcome'],
  [Perks.doubleWeekend, 'Weekend'],
])

// Duplicate key in Kit.staged fails on the colliding line.
program(Member, 'loyalty.dup')
  .step(({ base }) => ({ score: base.points }))
  .step(({ base }) => ({
    // @ts-expect-error duplicate staged key lands on colliding line
    score: base.spendCents,
  }))

// Ref from another staged plan cannot be passed to evaluateReward(memberRewardsPlan, ...).
const otherPlan = program(Member, 'loyalty.otherPlan')
  .step(({ base }) => ({ pts: base.points }))
  .build()

// @ts-expect-error ref from another plan owner is rejected via NoInfer<Owner>
evaluateReward(memberRewardsPlan, sampleMember, otherPlan.refs.pts)

// Currency mismatch in Money.format.
const Eur = Money.make('EUR')
// @ts-expect-error EUR value cannot be formatted with USD RewardCredit
Money.format(RewardCredit, Money.minor(Eur, 100))

// Generic `over` operation rejects non-number Schema.
// @ts-expect-error string Schema does not satisfy Schema.Codec<number>
higherOf(Schema.String)

// Kit.ExactKeys rejects excess properties on the offending line.
configureThresholds({
  vipPoints: 10_000,
  floor: 100,
  // @ts-expect-error excess property rejected by Kit.ExactKeys
  extra: true,
})
