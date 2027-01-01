import { BigDecimal, DateTime, Effect, Option, Redacted, Result, Schema, pipe } from 'effect'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  For,
  Num,
  Opt,
  Ord,
  Path,
  Rec,
  Sets,
  Str,
  Transition,
} from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Rows from '@doeixd/metakit/aggregates'
import * as Conformance from '@doeixd/metakit/conformance'
import { CalendarDay, Decimal, Id, Money, OrderedEnum, Text } from '@doeixd/metakit/domain'
import * as Fn from '@doeixd/metakit/fn'
import * as History from '@doeixd/metakit/history'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import * as Policy from '@doeixd/metakit/policy'
import * as Relation from '@doeixd/metakit/relation'
import * as Tooling from '@doeixd/metakit/tooling'

// ============================================================================
// 1. Domain Schemas, Complex Nested Tagged Unions & Schema Transformations
// ============================================================================

export const DeskId = Id.make('Desk', { prefix: 'desk_' })
export const TraderId = Id.make('Trader', { prefix: 'trd_' })
export const PositionId = Id.make('Position', { prefix: 'pos_' })
export const LotId = Id.make('Lot', { prefix: 'lot_' })

export const Usd = Money.make('USD')
export const Eur = Money.make('EUR')
export const FxRate = Decimal.make({ scale: 4 })
export const MarginRate = Decimal.make({ scale: 3 })

export const RiskTier = OrderedEnum.make(['low', 'medium', 'high', 'critical'] as const)
export const CurrencyCode = Schema.Literals(['USD', 'EUR', 'GBP', 'JPY'])
export const Venue = Schema.Literals(['CME', 'ICE', 'EUREX', 'OTC'])
export const Chain = Schema.Literals(['eth', 'sol', 'base'])

export const CurrencySet = Sets.of(CurrencyCode)
export const VenueSet = Sets.of(Venue)

export const SafeSmallInt = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000 }))
export const BpsInt = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))
export const LimitsTuple = Schema.Tuple([SafeSmallInt, SafeSmallInt, SafeSmallInt])

// Level 3: SettlementChannel (tagged union with Redacted, Option, Sets)
export const WireChannel = Schema.TaggedStruct('Wire', {
  iban: Schema.Redacted(Text.wellFormed),
  feeBps: BpsInt,
  correspondent: Schema.NullOr(Text.wellFormed),
})

export const CryptoChannel = Schema.TaggedStruct('Crypto', {
  chain: Chain,
  gasCap: SafeSmallInt,
  memo: Schema.Option(Text.wellFormed),
})

export const NettedChannel = Schema.TaggedStruct('Netted', {
  batchId: Text.wellFormed,
  offsetBps: BpsInt,
  eligibleCurrencies: CurrencySet,
})

export const SettlementChannel = Schema.Union([WireChannel, CryptoChannel, NettedChannel])

// Level 2: Instrument (tagged union holding Level 3 SettlementChannel + Sets + Redacted in Option)
export const SpotFx = Schema.TaggedStruct('SpotFx', {
  baseNotional: Usd,
  rate: FxRate,
  valueDate: CalendarDay.schema,
  channel: SettlementChannel,
})

export const ForwardContract = Schema.TaggedStruct('ForwardContract', {
  baseNotional: Usd,
  forwardRate: FxRate,
  maturity: CalendarDay.schema,
  collateralRequired: Usd,
  channel: SettlementChannel,
  hedgedWith: Schema.OptionFromNullOr(Text.wellFormed),
})

export const OptionLeg = Schema.TaggedStruct('OptionLeg', {
  strike: Usd,
  premium: Usd,
  expiry: CalendarDay.schema,
  optionKind: Schema.Literals(['call', 'put']),
  channel: SettlementChannel,
  secretQuoteId: Schema.Option(Schema.Redacted(Text.wellFormed)),
  allowedVenues: VenueSet,
})

export const Instrument = Schema.Union([SpotFx, ForwardContract, OptionLeg])

// Level 1: ClearingPosition (3-level nested TaggedUnion + optionalKey + NullOr + Tuple)
export const PendingPosition = Schema.TaggedStruct('Pending', {
  positionId: PositionId,
  desk: DeskId,
  riskTier: RiskTier.schema,
  instrument: Instrument,
  externalRef: Schema.optionalKey(Text.wellFormed),
  auditNote: Schema.NullOr(Text.wellFormed),
})

export const ActivePosition = Schema.TaggedStruct('Active', {
  positionId: PositionId,
  desk: DeskId,
  riskTier: RiskTier.schema,
  instrument: Instrument,
  marginPosted: Usd,
  limits: LimitsTuple,
  externalRef: Schema.optionalKey(Text.wellFormed),
})

export const SettledPosition = Schema.TaggedStruct('Settled', {
  positionId: PositionId,
  desk: DeskId,
  settledAmount: Usd,
  settledOn: CalendarDay.schema,
})

export const ClearingPosition = Schema.Union([PendingPosition, ActivePosition, SettledPosition])

// Transformation-heavy ticket schema probing NumberFromString, DateFromString, BigDecimal, DateTime.Utc,
// Option, OptionFromNullOr, NullOr, optionalKey, Redacted inside Option
export const TransformedTicket = Schema.Struct({
  id: PositionId,
  notionalFromWire: Schema.NumberFromString,
  tradeDate: Schema.DateFromString,
  preciseDelta: Schema.BigDecimal,
  receivedAt: Schema.DateTimeUtc,
  optComment: Schema.Option(Text.wellFormed),
  nullOrRef: Schema.OptionFromNullOr(Text.wellFormed),
  nullableTag: Schema.NullOr(Text.wellFormed),
  extraCode: Schema.optionalKey(Text.wellFormed),
  secretToken: Schema.Option(Schema.Redacted(Text.wellFormed)),
})

// Flat SQL-lowerable clearing account for SQL / Prover / Drizzle / Change / Aggregates parity
export const TreasuryAccount = Schema.Struct({
  id: DeskId,
  owner: TraderId,
  balance: Usd,
  reserved: Usd,
  eurBalance: Eur,
  fxRate: FxRate,
  marginRate: MarginRate,
  riskTier: RiskTier.schema,
  openedOn: CalendarDay.schema,
  status: Schema.Literals(['open', 'frozen', 'closed']),
  note: Schema.NullOr(Text.wellFormed),
  limits: LimitsTuple,
}).pipe(
  Expr.refine($ =>
    Expr.all(
      Num.gte($.balance, 0),
      Num.gte($.reserved, 0),
      Num.lte($.reserved, $.balance),
      Num.gte($.eurBalance, 0),
    ),
  ),
)

// Composite keyed MarginLot for Arr.keyed + Key.by + Sql.toKeyedTable + Kept
export const MarginLot = Schema.Struct({
  desk: DeskId,
  lotId: LotId,
  notional: SafeSmallInt,
  haircutBps: BpsInt,
  active: Schema.Boolean,
  tier: RiskTier.schema,
})

export const LotKeyTuple = Schema.Tuple([DeskId, LotId])

export const MarginLotBook = Arr.keyed(
  MarginLot,
  Key.by(each => [each.desk, each.lotId]),
)

export const DeskRecord = Schema.Struct({
  desk: DeskId,
  owner: TraderId,
  limit: SafeSmallInt,
  active: Schema.Boolean,
})

export const DeskLotRelation = Relation.define({
  name: 'deskLots',
  from: MarginLot,
  to: DeskRecord,
  by: lot => lot.desk,
  key: desk => desk.desk,
})

// ============================================================================
// 2. Record Algebra, Control Flow, Iteration & 3-Level Union Narrowing
// ============================================================================

export const SummaryHeader = Schema.Struct({
  desk: DeskId,
  tierScore: Schema.Int,
  feeBps: Schema.Int,
})

export const SummaryMeta = Schema.Struct({
  hasNote: Schema.Boolean,
  isUrgent: Schema.Boolean,
})

// 3-level nested matchTagsExhaustive extracting fee / cost signal
export const channelCostBps = Expr.in({ channel: SettlementChannel }, ({ channel }) =>
  Expr.matchTagsExhaustive(channel, {
    Wire: wire => wire.feeBps,
    Crypto: crypto => crypto.gasCap,
    Netted: netted => netted.offsetBps,
  }),
)

export const instrumentFeeBps = Expr.in({ inst: Instrument }, ({ inst }) =>
  Expr.matchTagsExhaustive(inst, {
    SpotFx: spot =>
      Expr.matchTagsExhaustive(spot.channel, {
        Wire: w => w.feeBps,
        Crypto: c => c.gasCap,
        Netted: n => n.offsetBps,
      }),
    ForwardContract: fwd =>
      Expr.matchTagsExhaustive(fwd.channel, {
        Wire: w => w.feeBps,
        Crypto: c => c.gasCap,
        Netted: n => n.offsetBps,
      }),
    OptionLeg: opt =>
      Expr.matchTagsExhaustive(opt.channel, {
        Wire: w => w.feeBps,
        Crypto: c => c.gasCap,
        Netted: n => n.offsetBps,
      }),
  }),
)

export const positionFeeAndNote = Expr.in({ pos: ClearingPosition }, ({ pos }) =>
  Expr.matchTagsExhaustive(pos, {
    Pending: pending => {
      const fee = Expr.matchTagsExhaustive(pending.instrument, {
        SpotFx: s =>
          Expr.matchTagsExhaustive(s.channel, {
            Wire: w => w.feeBps,
            Crypto: c => c.gasCap,
            Netted: n => n.offsetBps,
          }),
        ForwardContract: f =>
          Expr.matchTagsExhaustive(f.channel, {
            Wire: w => w.feeBps,
            Crypto: c => c.gasCap,
            Netted: n => n.offsetBps,
          }),
        OptionLeg: o =>
          Expr.matchTagsExhaustive(o.channel, {
            Wire: w => w.feeBps,
            Crypto: c => c.gasCap,
            Netted: n => n.offsetBps,
          }),
      })
      const base = Rec.make(SummaryHeader, {
        desk: pending.desk,
        tierScore: RiskTier.rank(pending.riskTier),
        feeBps: fee,
      })
      const bumped = pipe(base, Rec.with({ feeBps: Num.add(fee, 5) }))
      const meta = Rec.make(SummaryMeta, {
        hasNote: Opt.isSome(pending.auditNote),
        isUrgent: RiskTier.gte(pending.riskTier, 'high'),
      })
      const merged = Rec.merge(bumped, meta)
      const trimmed = pipe(
        merged,
        Rec.omit(r => [r.tierScore]),
      )
      return pipe(
        trimmed,
        Rec.pick(r => [r.desk, r.feeBps, r.hasNote, r.isUrgent]),
      )
    },
    Active: active => {
      const fee = Expr.matchTagsExhaustive(active.instrument, {
        SpotFx: s =>
          Expr.matchTagsExhaustive(s.channel, {
            Wire: w => w.feeBps,
            Crypto: c => c.gasCap,
            Netted: n => n.offsetBps,
          }),
        ForwardContract: f =>
          Expr.matchTagsExhaustive(f.channel, {
            Wire: w => w.feeBps,
            Crypto: c => c.gasCap,
            Netted: n => n.offsetBps,
          }),
        OptionLeg: o =>
          Expr.matchTagsExhaustive(o.channel, {
            Wire: w => w.feeBps,
            Crypto: c => c.gasCap,
            Netted: n => n.offsetBps,
          }),
      })
      const base = Rec.make(SummaryHeader, {
        desk: active.desk,
        tierScore: RiskTier.rank(active.riskTier),
        feeBps: fee,
      })
      const meta = Rec.make(SummaryMeta, {
        hasNote: Opt.isSome(active.externalRef),
        isUrgent: RiskTier.gte(active.riskTier, 'high'),
      })
      return pipe(
        Rec.merge(base, meta),
        Rec.pick(r => [r.desk, r.feeBps, r.hasNote, r.isUrgent]),
      )
    },
    Settled: settled => {
      const base = Rec.make(SummaryHeader, {
        desk: settled.desk,
        tierScore: 0,
        feeBps: 0,
      })
      const meta = Rec.make(SummaryMeta, {
        hasNote: false,
        isUrgent: false,
      })
      return pipe(
        Rec.merge(base, meta),
        Rec.pick(r => [r.desk, r.feeBps, r.hasNote, r.isUrgent]),
      )
    },
  }),
)

// Rec.get over a constructed record expression (takes typed selector callback, not string key)
export const extractedFeeFromSummary = Expr.in({ pos: ClearingPosition }, ({ pos }) =>
  Rec.get(
    Expr.when(Eq.is(pos._tag, 'Settled'), {
      then: Rec.make(SummaryHeader, { desk: pos.desk, tierScore: 0, feeBps: 0 }),
      else: Rec.make(SummaryHeader, { desk: pos.desk, tierScore: 1, feeBps: 25 }),
    }),
    r => r.feeBps,
  ),
)

export const OptionVenueCheckResult = Schema.Struct({
  hasVenueOverlap: Schema.Boolean,
  venueCount: Schema.Int,
  hasSecretQuote: Schema.Boolean,
})

// Opt chaining (Opt.filter, Opt.map, Opt.getOrElse, Opt.match) + Sets inside union variants
export const optionQuoteAndVenueCheck = Expr.in(
  { leg: OptionLeg, requiredVenues: VenueSet },
  ({ leg, requiredVenues }) =>
    Rec.make(OptionVenueCheckResult, {
      hasVenueOverlap: Sets.overlaps(leg.allowedVenues, requiredVenues),
      venueCount: Sets.count(leg.allowedVenues),
      hasSecretQuote: Opt.isSome(leg.secretQuoteId),
    }),
)

export const pendingNoteLengthOrDefault = Expr.in({ pos: PendingPosition }, ({ pos }) =>
  pipe(
    pos.auditNote,
    Opt.filter(note => Ord.gt(Str.len(note), 0)),
    Opt.map(note => Str.len(note)),
    Opt.getOrElse(0),
  ),
)

// Arr.find, Arr.byKey, Arr.keep over keyed book
export const BookQueryEnv = Schema.Struct({
  lots: MarginLotBook,
  targetDesk: DeskId,
  targetLot: LotId,
  minNotional: SafeSmallInt,
})

const bookPath = Path.from(BookQueryEnv)

export const findActiveBigLot = pipe(
  bookPath.lots,
  Arr.find(lot => Bool.and(lot.active, Ord.gte(lot.notional, bookPath.minNotional))),
)

export const keepActiveLots = pipe(
  bookPath.lots,
  Arr.keep(lot => lot.active),
)

export const lookupLotByCompositeKey = Arr.byKey(
  bookPath.lots,
  Arr.make(LotKeyTuple, [bookPath.targetDesk, bookPath.targetLot]),
)

// For.fields, For.tuple, For.table, For.range, For.fold
export const LimitBuckets = Schema.Struct({
  intraday: SafeSmallInt,
  overnight: SafeSmallInt,
  stress: SafeSmallInt,
})

const bucketsPath = Path.from(LimitBuckets)

export const allBucketsPositive = For.every(For.fields(bucketsPath), ({ each }) => Ord.gt(each, 0))

export const totalLimitsViaTuple = Expr.in({ account: TreasuryAccount }, ({ account }) =>
  For.sum(account.limits, ({ each }) => each),
)

export const doubledLimitsTuple = Expr.in({ account: TreasuryAccount }, ({ account }) =>
  For.tuple(For.range(0, 2), ({ each: i }) => Num.mul(Arr.at(account.limits, i), 2)),
)

export const TIER_WEIGHTS = For.table('tierWeights', [
  { tier: 'low' as const, weight: 10 },
  { tier: 'medium' as const, weight: 25 },
  { tier: 'high' as const, weight: 50 },
  { tier: 'critical' as const, weight: 100 },
] as const)

export const tierWeightSum = Expr.in({ tier: RiskTier.schema }, ({ tier }) =>
  For.sum(TIER_WEIGHTS, ({ each }) =>
    Expr.when(Eq.is(tier, each.tier), { then: each.weight, else: 0 }),
  ),
)

// Custom primitive op with laws + Conformance + RewritePolicy.verified + For.fold + Operation.derived
export const BoundedScore = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

export const riskCombine = Operation.define({
  id: 'treasury.riskCombine',
  version: 1,
  args: [BoundedScore, BoundedScore],
  returns: BoundedScore,
  claims: {
    commutative: true,
    associative: true,
    identity: { value: 0, side: 'both' },
    total: true,
  },
})

export const riskCombineImpl = Operation.implement(riskCombine, (a, b) => Math.max(a, b))
export const treasuryForeignBase = Operation.implementations('treasuryBase', riskCombineImpl)
export const riskCombineCheck = Conformance.checkOperation(riskCombine, treasuryForeignBase)
export const verifiedRewritePolicy = Expr.RewritePolicy.verified(riskCombineCheck.evidence)

export const maxLimitViaFold = Expr.in({ account: TreasuryAccount }, ({ account }) =>
  For.fold(For.range(0, 2), riskCombine, ({ each: i }) => Arr.at(account.limits, i)),
)

// Symbolic Fn composition (Fn.make, Fn.params, Fn.compose, Fn.partial, Fn.map) + Operation.derived
export const NotionalArg = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))

export const haircutFn = Fn.params({
  notional: NotionalArg,
  haircutBps: BpsInt,
})
  .where(({ notional, haircutBps }) =>
    Expr.all(Ord.gte(notional, 0), Ord.gte(haircutBps, 0), Ord.lte(haircutBps, 10_000)),
  )
  .returns(Schema.Int)
  .ensures(({ params, result }) => Ord.lte(result, params.notional))
  .body(({ notional, haircutBps }) =>
    Num.sub(notional, Num.mulScaled(notional, haircutBps, { shift: 4 })),
  )

export const singleNotionalFn = Fn.make({ x: NotionalArg }, ({ x }) => Num.add(x, 100)).returns(
  Schema.Int,
)

export const doubleScoreFn = Fn.make({ y: Schema.Int }, ({ y }) => Num.mul(y, 2)).returns(
  Schema.Int,
)

export const composedScoreFn = Fn.compose(singleNotionalFn, doubleScoreFn)
export const mappedScoreFn = Fn.map(singleNotionalFn, result => Num.add(result, 1))
export const partialHaircutFn = Fn.partial(haircutFn, { haircutBps: 500 })

export const effectiveMarginOp = Operation.derived({
  id: 'treasury.effectiveMargin',
  version: 1,
  definition: haircutFn,
  args: p => [p.notional, p.haircutBps],
})

export const TreasuryLanguage = Language.make({
  risk: {
    riskCombine,
    effectiveMargin: effectiveMarginOp,
  },
})

export const treasuryForeign = Language.complete(
  TreasuryLanguage,
  Operation.implementations('treasury', riskCombineImpl, effectiveMarginOp.implementation),
)

// ============================================================================
// 3. Machine.states + Nested Child Machine + Machine.each + choose + Contracts
// ============================================================================

// Child machine: MarginCall lifecycle
export const MarginCallChild = Machine.make({
  states: Machine.states({
    Clear: {},
    Issued: { requiredUsd: Usd },
    Resolved: { paidUsd: Usd },
  }),
  start: ({ state }) => state.Clear(),
  transitions: ({ state, on, from }) => ({
    IssueCall: on(Schema.Struct({ requiredUsd: Usd }))
      .from(state.Clear)
      .when(({ input }) => Ord.gt(input.requiredUsd, 0))
      .to(state.Issued, ({ input }) => ({ requiredUsd: input.requiredUsd })),
    PayCall: on(Schema.Struct({ paidUsd: Usd }))
      .from(state.Issued)
      .when(({ state: s, input }) => Ord.gte(input.paidUsd, s.requiredUsd))
      .to(state.Resolved, ({ input }) => ({ paidUsd: input.paidUsd })),
    ResetCall: from(state.Resolved).to(state.Clear),
  }),
})

// Child machine for Machine.each over MarginLotBook
export const LotItemMachine = Machine.make({
  state: MarginLot,
  transitions: {
    Deactivate: Transition.make({
      state: MarginLot,
      input: Schema.Struct({}),
      when: ({ state }) => state.active,
      apply: ({ state }) => [Transition.set(state.active, false)],
    }),
    AdjustNotional: Transition.make({
      state: MarginLot,
      input: Schema.Struct({ notional: SafeSmallInt }),
      when: ({ state, input }) => Bool.and(state.active, Ord.gt(input.notional, 0)),
      apply: ({ state, input }) => [Transition.set(state.notional, input.notional)],
    }),
  },
})

// Scalar-keyed lot for Machine.each (Machine.each requires a scalar key, not Key.by)
export const ScalarLot = Schema.Struct({
  lotId: LotId,
  notional: SafeSmallInt,
  active: Schema.Boolean,
})

export const ScalarLotBook = Arr.keyed(ScalarLot, each => each.lotId)

export const ScalarLotItemMachine = Machine.make({
  state: ScalarLot,
  transitions: {
    Deactivate: Transition.make({
      state: ScalarLot,
      input: Schema.Struct({}),
      when: ({ state }) => state.active,
      apply: ({ state }) => [Transition.set(state.active, false)],
    }),
    AdjustNotional: Transition.make({
      state: ScalarLot,
      input: Schema.Struct({ notional: SafeSmallInt }),
      when: ({ state, input }) => Bool.and(state.active, Ord.gt(input.notional, 0)),
      apply: ({ state, input }) => [Transition.set(state.notional, input.notional)],
    }),
  },
})

// Parent clearinghouse machine using Machine.states + nested child + Machine.each + choose
export const ClearingHouseMachine = Machine.make({
  states: Machine.states({
    Standby: {
      desk: DeskId,
      availableUsd: Usd,
    },
    Trading: {
      desk: DeskId,
      availableUsd: Usd,
      marginCall: MarginCallChild,
      lots: Machine.each(ScalarLotBook, ScalarLotItemMachine),
    },
    Halted: {
      desk: DeskId,
      reason: Text.wellFormed,
    },
  }),
  start: ({ state }) =>
    state.Standby({
      desk: Id.value(DeskId, 'desk_alpha'),
      availableUsd: Money.minor(Usd, 500_00),
    }),
  transitions: ({ state, on, from }) => ({
    OpenDesk: from(state.Standby).to(state.Trading, ({ state: s }) => ({
      desk: s.desk,
      availableUsd: s.availableUsd,
    })),
    TopUpDesk: on(Schema.Struct({ amountUsd: Usd }))
      .from(state.Trading)
      .when(({ input }) => Ord.gt(input.amountUsd, 0))
      .to(state.Trading, ({ state: s, input }) => ({
        availableUsd: Money.add(s.availableUsd, input.amountUsd),
      })),
    EvaluateLimit: on(Schema.Struct({ lossUsd: Usd }))
      .from(state.Trading)
      .choose(({ state: s, input }) => [
        {
          when: Ord.gt(input.lossUsd, s.availableUsd),
          to: state.Halted,
          with: { desk: s.desk, reason: 'Margin breach' },
        },
        {
          otherwise: true,
          to: state.Standby,
          with: { desk: s.desk, availableUsd: Money.sub(s.availableUsd, input.lossUsd) },
        },
      ]),
    ResumeDesk: from(state.Halted).to(state.Standby, ({ state: s }) => ({
      desk: s.desk,
      availableUsd: Money.minor(Usd, 0),
    })),
  }),
})

// Contract-first TreasuryAccount transitions (ReserveMargin, ReleaseMargin, UpdateNote, Freeze)
const ReserveMarginInput = Schema.Struct({ amount: Usd })
const reserveMarginRules = Transition.contract({
  state: TreasuryAccount,
  input: ReserveMarginInput,
})
  .requires(({ state, input }) =>
    Expr.all(
      Eq.is(state.status, 'open'),
      Ord.gt(input.amount, 0),
      Ord.lte(input.amount, Money.sub(state.balance, state.reserved)),
    ),
  )
  .ensures(({ state, input, next }) =>
    Expr.all(
      Eq.is(next.balance, state.balance),
      Eq.is(next.reserved, Money.add(state.reserved, input.amount)),
    ),
  )
export const ReserveMarginContract = reserveMarginRules.emits(
  Schema.TaggedStruct('MarginReserved', {
    desk: DeskId,
    amount: Usd,
  }),
)

type ReserveMarginPaths = Transition.TransitionPaths<
  typeof TreasuryAccount.Type,
  typeof ReserveMarginInput.Type,
  Transition.NoSupplied
>
const reserveMarginBody = {
  apply: ({ state, input }: ReserveMarginPaths) => [
    Transition.set(state.reserved, Money.add(state.reserved, input.amount)),
  ],
  emits: ({ state, input }: ReserveMarginPaths) => [
    Transition.emit('MarginReserved', { desk: state.id, amount: input.amount }),
  ],
}
export const ReserveMargin = ReserveMarginContract.implement(reserveMarginBody)
export const SqlReserveMargin = reserveMarginRules.implement(reserveMarginBody)

export const ReleaseMarginContract = Transition.contract({
  state: TreasuryAccount,
  input: Schema.Struct({ amount: Usd }),
})
  .requires(({ state, input }) =>
    Expr.all(
      Eq.is(state.status, 'open'),
      Ord.gt(input.amount, 0),
      Ord.lte(input.amount, state.reserved),
    ),
  )
  .ensures(({ state, input, next }) =>
    Expr.all(
      Eq.is(next.balance, state.balance),
      Eq.is(next.reserved, Money.sub(state.reserved, input.amount)),
    ),
  )

export const ReleaseMargin = ReleaseMarginContract.implement({
  apply: ({ state, input }) => [
    Transition.set(state.reserved, Money.sub(state.reserved, input.amount)),
  ],
})

export const DepositUsd = Transition.make({
  state: TreasuryAccount,
  input: Schema.Struct({ amount: Usd }),
  when: ({ state, input }) =>
    Expr.all(
      Eq.is(state.status, 'open'),
      Ord.gt(input.amount, 0),
      Ord.lte(input.amount, Money.minor(Usd, 1_000_000_00)),
      Ord.lte(state.balance, Money.minor(Usd, 1_000_000_00)),
    ),
  apply: ({ state, input }) => [
    Transition.set(state.balance, Money.add(state.balance, input.amount)),
  ],
})

export const SetNote = Transition.make({
  state: TreasuryAccount,
  input: Schema.Struct({ note: Schema.NullOr(Text.wellFormed) }),
  apply: ({ state, input }) => [Transition.set(state.note, input.note)],
})

export const FreezeAccount = Transition.make({
  state: TreasuryAccount,
  input: Schema.Struct({}),
  when: ({ state }) => Eq.is(state.status, 'open'),
  apply: ({ state }) => [Transition.set(state.status, 'frozen')],
})

// Transition.replace on a union field (ChannelHolder)
export const ChannelHolder = Schema.Struct({
  desk: DeskId,
  channel: SettlementChannel,
})

export const SwitchToCrypto = Transition.make({
  state: ChannelHolder,
  input: Schema.Struct({ chain: Chain, gasCap: SafeSmallInt }),
  apply: ({ state, input }) => [
    Transition.replace(state.channel, CryptoChannel, {
      chain: input.chain,
      gasCap: input.gasCap,
      memo: null,
    }),
  ],
})

// Keyed-table transitions + Machine.each for insert/patch/remove and Sql.toKeyedUpdate
export const LotBookState = Schema.Struct({
  lots: MarginLotBook,
})

export const InsertLot = Transition.make({
  state: LotBookState,
  input: Schema.Struct({ lot: MarginLot }),
  apply: ({ state, input }) => [Transition.insert(state.lots, input.lot)],
})

export const RemoveLot = Transition.make({
  state: LotBookState,
  input: Schema.Struct({ desk: DeskId, lotId: LotId }),
  apply: ({ state, input }) => [
    Transition.remove(state.lots, Arr.make(LotKeyTuple, [input.desk, input.lotId])),
  ],
})

export const PatchLotNotional = Transition.make({
  state: LotBookState,
  input: Schema.Struct({ desk: DeskId, lotId: LotId, notional: SafeSmallInt }),
  apply: ({ state, input }) => [
    Transition.patch(state.lots, Arr.make(LotKeyTuple, [input.desk, input.lotId]), () => ({
      notional: input.notional,
    })),
  ],
})

export const ScalarLotBookState = Schema.Struct({
  lots: ScalarLotBook,
})

export const InsertScalarLot = Transition.make({
  state: ScalarLotBookState,
  input: Schema.Struct({ lot: ScalarLot }),
  apply: ({ state, input }) => [Transition.insert(state.lots, input.lot)],
})

export const RemoveScalarLot = Transition.make({
  state: ScalarLotBookState,
  input: Schema.Struct({ lotId: LotId }),
  apply: ({ state, input }) => [Transition.remove(state.lots, input.lotId)],
})

export const LotBookMachine = Machine.make({
  state: ScalarLotBookState,
  start: { lots: Keyed.make(ScalarLotBook, []) },
  transitions: {
    InsertScalarLot,
    RemoveScalarLot,
    ...Machine.each(Path.from(ScalarLotBookState).lots, ScalarLotItemMachine).transitions,
  },
})

export const sampleOpenAccount = {
  id: Id.value(DeskId, 'desk_alpha'),
  owner: Id.value(TraderId, 'trd_alice'),
  balance: Money.minor(Usd, 100_00),
  reserved: Money.minor(Usd, 20_00),
  eurBalance: Money.minor(Eur, 50_00),
  fxRate: Decimal.units(10_850, 4),
  marginRate: Decimal.units(125, 3),
  riskTier: 'low' as const,
  openedOn: CalendarDay.parseIsoUnsafe('2026-06-01'),
  status: 'open' as const,
  note: null,
  limits: [1_000, 5_000, 10_000] as readonly [number, number, number],
}

export const TreasuryAccountMachine = Machine.make({
  state: TreasuryAccount,
  start: sampleOpenAccount,
  transitions: {
    ReserveMargin,
    ReleaseMargin,
    DepositUsd,
    SetNote,
    FreezeAccount,
  },
})

// Authored contract history
export const reserveHistory = History.authorContract(ReserveMarginContract, sampleOpenAccount)
  .send({ amount: Money.minor(Usd, 30_00) }, History.Expect.admitted())
  .send({ amount: Money.minor(Usd, 90_00) }, History.Expect.refused('Guard'))
  .done()

// ============================================================================
// 4. Multi-Rule Policy + Relation + ScopedRelation
// ============================================================================

export const TreasuryPrincipal = Schema.Struct({
  id: TraderId,
  role: Schema.Literals(['trader', 'risk_officer', 'auditor']),
  clearance: RiskTier.schema,
})

export const BaseTreasuryPolicy = Policy.make({
  row: TreasuryAccount,
  principal: TreasuryPrincipal,
  always: ({ row }) => ({
    notClosed: Bool.not(Eq.is(row.status, 'closed')),
  }),
  rules: ({ row, principal }) => ({
    View: Expr.any(
      Eq.is(principal.role, 'auditor'),
      Eq.is(principal.role, 'risk_officer'),
      Eq.is(row.owner, principal.id),
    ),
    Reserve: Expr.all(
      Eq.is(row.status, 'open'),
      Expr.any(
        Eq.is(row.owner, principal.id),
        Expr.all(
          Eq.is(principal.role, 'risk_officer'),
          RiskTier.gte(principal.clearance, row.riskTier),
        ),
      ),
    ),
    Freeze: Eq.is(principal.role, 'risk_officer'),
  }),
})

export const ExtraAuditPolicy = Policy.make({
  row: TreasuryAccount,
  principal: TreasuryPrincipal,
  rules: ({ row, next, principal }) => ({
    UpdateReserve: Expr.all(
      Eq.is(principal.role, 'risk_officer'),
      Ord.gte(next.reserved, row.reserved),
      Policy.onNext(BaseTreasuryPolicy.rules.View),
    ),
    InspectNote: Expr.all(Eq.is(principal.role, 'auditor'), Opt.isSome(row.note)),
  }),
})

export const ComposedTreasuryPolicy = Policy.compose(BaseTreasuryPolicy, ExtraAuditPolicy)
export const RestrictedTreasuryPolicy = Policy.restrict(ComposedTreasuryPolicy, {
  keep: [ComposedTreasuryPolicy.rules.View, ComposedTreasuryPolicy.rules.Reserve],
})

// ScopedRelation policy over Desk -> MarginLot
export const LotPolicy = Policy.make({
  row: MarginLot,
  principal: TreasuryPrincipal,
  rules: ({ row, principal }) => ({
    ReadLot: Expr.any(
      Eq.is(principal.role, 'risk_officer'),
      Expr.all(row.active, RiskTier.lte(row.tier, principal.clearance)),
    ),
  }),
})

export const DeskPolicy = Policy.make({
  row: DeskRecord,
  principal: TreasuryPrincipal,
  rules: ({ row }) => ({
    HasReadableActiveLot: Relation.any(
      row,
      Policy.readable(DeskLotRelation, LotPolicy, LotPolicy.rules.ReadLot),
      lot => lot.active,
    ),
    TotalAllLots: Ord.lte(
      Relation.sum(
        row,
        Policy.allRows(DeskLotRelation, {
          disclosure: 'Desk risk limit aggregates all lots regardless of trader clearance',
        }),
        lot => lot.notional,
      ),
      row.limit,
    ),
  }),
})

// ============================================================================
// 5. Kept Incremental Pipelines (pipe, filter, map, join, group, sort, distinct)
// ============================================================================

export const activeLotsSorted = Kept.pipe(
  MarginLotBook,
  Kept.filter(MarginLot, lot => lot.active),
  Kept.sort(MarginLot, [{ by: lot => lot.notional, direction: 'desc' }]),
)

export const lotTiersDistinct = Kept.pipe(
  MarginLotBook,
  Kept.filter(MarginLot, lot => lot.active),
  Kept.distinct(MarginLot, lot => lot.tier),
)

export const lotsGroupedByDesk = Kept.pipe(
  MarginLotBook,
  Kept.group(
    MarginLot,
    lot => lot.desk,
    Kept.sum(MarginLot, lot => lot.notional),
  ),
)

export const DeskBook = Arr.keyed(DeskRecord, each => each.desk)

// Workaround for Kept.join type bug (Kept.join expects Relation<Child> instead of Relation<To, From>):
// using the legacy parent/child overload which returns Relation<any, MarginLot>.
export const DeskLotJoinRelation = Relation.define({
  name: 'deskLotsJoin',
  parent: DeskRecord,
  child: MarginLot,
  foreignKey: lot => lot.desk,
  parentKey: desk => desk.desk,
})

export const deskWithLotsJoin = Kept.join<typeof DeskRecord.Type, typeof MarginLot.Type>(
  DeskLotJoinRelation,
)

export const deskWithLotsSumJoin = Kept.join<
  typeof DeskRecord.Type,
  typeof MarginLot.Type,
  ReturnType<typeof Kept.sum<typeof MarginLot>>
>(
  DeskLotJoinRelation,
  Kept.sum(MarginLot, lot => lot.notional),
)

export const activeNotionalAggregate = Rows.sum(MarginLot, $ =>
  Expr.when($.active, { then: $.notional, else: 0 }),
)

// ============================================================================
// 6. Reversible & Machine Migrations (v1 -> v2)
// ============================================================================

export const AccountV1 = Schema.Struct({
  id: DeskId,
  balance: Usd,
  reserved: Usd,
  status: Schema.Literals(['open', 'frozen']),
}).pipe(Expr.refine($ => Expr.all(Num.gte($.balance, 0), Num.lte($.reserved, $.balance))))

export const AccountV2 = Schema.Struct({
  id: DeskId,
  balance: Usd,
  reserved: Usd,
  status: Schema.Literals(['open', 'frozen']),
  tier: RiskTier.schema,
}).pipe(Expr.refine($ => Expr.all(Num.gte($.balance, 0), Num.lte($.reserved, $.balance))))

export const AccountV1ToV2Up = Migration.make({
  from: AccountV1,
  to: AccountV2,
  transform: ({ from }) => Migration.carry(from, AccountV2, { tier: 'low' }),
})

export const AccountV2ToV1Down = Migration.make({
  from: AccountV2,
  to: AccountV1,
  transform: ({ from }) => Migration.carry(from, AccountV1, {}),
})

export const AccountV1ToV2 = Migration.reversible({
  up: AccountV1ToV2Up,
  down: AccountV2ToV1Down,
})

export const MachineV1 = Machine.make({
  state: AccountV1,
  transitions: {
    Deposit: Transition.make({
      state: AccountV1,
      input: Schema.Struct({ amount: Usd }),
      when: ({ state, input }) => Expr.all(Eq.is(state.status, 'open'), Ord.gt(input.amount, 0)),
      apply: ({ state, input }) => [
        Transition.set(state.balance, Money.add(state.balance, input.amount)),
      ],
    }),
  },
})

export const MachineV2 = Machine.make({
  state: AccountV2,
  transitions: {
    Deposit: Transition.make({
      state: AccountV2,
      input: Schema.Struct({ amount: Usd }),
      when: ({ state, input }) => Expr.all(Eq.is(state.status, 'open'), Ord.gt(input.amount, 0)),
      apply: ({ state, input }) => [
        Transition.set(state.balance, Money.add(state.balance, input.amount)),
      ],
    }),
  },
})

export const AccountMachineMigration = Migration.machine({
  from: MachineV1,
  to: MachineV2,
  state: AccountV1ToV2.up,
  commands: ({ from, to }) => [Migration.keep(from.Deposit, to.Deposit)],
})

// ============================================================================
// 7. Tooling SemanticIndex over Kit.refs
// ============================================================================

export const TreasuryRefs = Kit.refs('dogfood.treasury', {
  reserveContract: ReserveMarginContract,
  reserve: ReserveMargin,
  releaseContract: ReleaseMarginContract,
  release: ReleaseMargin,
  accountMachine: TreasuryAccountMachine,
  clearingMachine: ClearingHouseMachine,
  haircutFn,
  riskCombine,
  effectiveMargin: effectiveMarginOp,
  language: TreasuryLanguage,
  policy: ComposedTreasuryPolicy,
  deskPolicy: DeskPolicy,
  relation: DeskLotRelation,
  migration: AccountV1ToV2Up,
  activeLotsSorted,
})

export const treasuryIndexEntries = [
  Tooling.Definition.transitionContract(TreasuryRefs.reserveContract),
  Tooling.Definition.transition(TreasuryRefs.reserve, {
    implements: TreasuryRefs.reserveContract,
  }),
  Tooling.Definition.transitionContract(TreasuryRefs.releaseContract),
  Tooling.Definition.transition(TreasuryRefs.release, {
    implements: TreasuryRefs.releaseContract,
  }),
  Tooling.Definition.machine(TreasuryRefs.accountMachine),
  Tooling.Definition.fn(TreasuryRefs.haircutFn),
  Tooling.Definition.operation(TreasuryRefs.riskCombine),
  Tooling.Definition.operation(TreasuryRefs.effectiveMargin),
  Tooling.Definition.language(TreasuryRefs.language),
  Tooling.Definition.policy(TreasuryRefs.policy),
  Tooling.Definition.policy(TreasuryRefs.deskPolicy),
  Tooling.Definition.relation(TreasuryRefs.relation),
  Tooling.Definition.migration(TreasuryRefs.migration),
  Tooling.Definition.kept(TreasuryRefs.activeLotsSorted),
]

export const treasuryIndex = Tooling.makeIndex(treasuryIndexEntries)

// Helper exports for tests
export { Abstract, BigDecimal, DateTime, Effect, Keyed, Option, Redacted, Result }
