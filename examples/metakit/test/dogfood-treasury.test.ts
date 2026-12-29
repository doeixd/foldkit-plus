import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { BigDecimal, DateTime, Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Change from '@doeixd/metakit/change'
import * as Compile from '@doeixd/metakit/compile'
import { CalendarDay, Decimal, Id, Money, Text } from '@doeixd/metakit/domain'
import * as Fn from '@doeixd/metakit/fn'
import * as Graph from '@doeixd/metakit/graph'
import * as History from '@doeixd/metakit/history'
import * as Inspect from '@doeixd/metakit/inspect'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Journal from '@doeixd/metakit/journal'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Pairs from '@doeixd/metakit/pairs'
import * as Policy from '@doeixd/metakit/policy'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import {
  AccountMachineMigration,
  AccountV1,
  AccountV1ToV2,
  AccountV1ToV2Up,
  AccountV2,
  allBucketsPositive,
  activeLotsSorted,
  activeNotionalAggregate,
  BaseTreasuryPolicy,
  channelCostBps,
  ChannelHolder,
  ClearingHouseMachine,
  ClearingPosition,
  ComposedTreasuryPolicy,
  composedScoreFn,
  DeskId,
  DeskLotRelation,
  DeskPolicy,
  deskWithLotsJoin,
  deskWithLotsSumJoin,
  doubledLimitsTuple,
  effectiveMarginOp,
  Eur,
  extractedFeeFromSummary,
  findActiveBigLot,
  FxRate,
  haircutFn,
  InsertLot,
  instrumentFeeBps,
  keepActiveLots,
  lookupLotByCompositeKey,
  LotBookMachine,
  LotBookState,
  LotId,
  LotKeyTuple,
  LotPolicy,
  lotsGroupedByDesk,
  lotTiersDistinct,
  MachineV1,
  MachineV2,
  mappedScoreFn,
  MarginLot,
  MarginLotBook,
  maxLimitViaFold,
  OptionLeg,
  optionQuoteAndVenueCheck,
  partialHaircutFn,
  PatchLotNotional,
  pendingNoteLengthOrDefault,
  PendingPosition,
  PositionId,
  positionFeeAndNote,
  ReleaseMargin,
  RemoveLot,
  reserveHistory,
  ReserveMargin,
  SqlReserveMargin,
  ReserveMarginContract,
  RestrictedTreasuryPolicy,
  riskCombineCheck,
  sampleOpenAccount,
  ScalarLot,
  SwitchToCrypto,
  tierWeightSum,
  totalLimitsViaTuple,
  TraderId,
  TransformedTicket,
  TreasuryAccount,
  TreasuryAccountMachine,
  treasuryForeign,
  treasuryIndex,
  treasuryIndexEntries,
  TreasuryRefs,
  Usd,
  verifiedRewritePolicy,
} from '../src/dogfood-treasury/index.js'

const deskAlpha = Id.value(DeskId, 'desk_alpha')
const deskBeta = Id.value(DeskId, 'desk_beta')
const traderAlice = Id.value(TraderId, 'trd_alice')
const traderBob = Id.value(TraderId, 'trd_bob')
const pos1 = Id.value(PositionId, 'pos_001')
const lot1 = Id.value(LotId, 'lot_001')
const lot2 = Id.value(LotId, 'lot_002')
const lot3 = Id.value(LotId, 'lot_003')

const sampleLots = [
  {
    desk: deskAlpha,
    lotId: lot1,
    notional: 5_000,
    haircutBps: 250,
    active: true,
    tier: 'low' as const,
  },
  {
    desk: deskAlpha,
    lotId: lot2,
    notional: 12_000,
    haircutBps: 500,
    active: true,
    tier: 'high' as const,
  },
  {
    desk: deskBeta,
    lotId: lot3,
    notional: 8_000,
    haircutBps: 100,
    active: false,
    tier: 'medium' as const,
  },
]

describe('W11 Build 13: Multi-Currency Treasury & Derivatives Clearinghouse', () => {
  describe('1. Complex Schemas, 3-Level Tagged Unions & Schema Transformations', () => {
    it('evaluates 3-level nested TaggedUnion narrowing and Rec algebra', () => {
      const wireChannel = {
        _tag: 'Wire' as const,
        iban: Redacted.make('DE89370400440532013000'),
        feeBps: 15,
        correspondent: 'DEUTDEFF',
      }
      const cryptoChannel = {
        _tag: 'Crypto' as const,
        chain: 'base' as const,
        gasCap: 42,
        memo: Option.some('fast-settle'),
      }
      const nettedChannel = {
        _tag: 'Netted' as const,
        batchId: 'batch-2026-06',
        offsetBps: 7,
        eligibleCurrencies: new Set(['EUR', 'USD'] as const),
      }

      expect(Expr.eval(channelCostBps, { channel: wireChannel })).toBe(15)
      expect(Expr.eval(channelCostBps, { channel: cryptoChannel })).toBe(42)
      expect(Expr.eval(channelCostBps, { channel: nettedChannel })).toBe(7)

      const optionInst = {
        _tag: 'OptionLeg' as const,
        strike: Money.minor(Usd, 105_00),
        premium: Money.minor(Usd, 4_50),
        expiry: CalendarDay.parseIsoUnsafe('2026-09-18'),
        optionKind: 'call' as const,
        channel: wireChannel,
        secretQuoteId: Option.some(Redacted.make('quote-secret-99')),
        allowedVenues: new Set(['CME', 'OTC'] as const),
      }
      expect(Expr.eval(instrumentFeeBps, { inst: optionInst })).toBe(15)

      const pendingPos = {
        _tag: 'Pending' as const,
        positionId: pos1,
        desk: deskAlpha,
        riskTier: 'high' as const,
        instrument: optionInst,
        auditNote: 'Needs risk signoff',
      }
      expect(Schema.is(ClearingPosition)(pendingPos)).toBe(true)

      const summary = Expr.eval(positionFeeAndNote, { pos: pendingPos })
      expect(summary).toEqual({
        desk: deskAlpha,
        feeBps: 20,
        hasNote: true,
        isUrgent: true,
      })

      expect(Expr.eval(extractedFeeFromSummary, { pos: pendingPos })).toBe(25)
      expect(Expr.eval(pendingNoteLengthOrDefault, { pos: pendingPos })).toBe(18)
      expect(
        Expr.eval(pendingNoteLengthOrDefault, {
          pos: { ...pendingPos, auditNote: null },
        }),
      ).toBe(0)

      expect(
        Expr.eval(optionQuoteAndVenueCheck, {
          leg: optionInst,
          requiredVenues: new Set(['ICE', 'OTC'] as const),
        }),
      ).toEqual({
        hasVenueOverlap: true,
        venueCount: 2,
        hasSecretQuote: true,
      })
    })

    it('probes Schema transformations (NumberFromString, DateFromString, BigDecimal, DateTimeUtc, OptionFromNullOr, Redacted)', () => {
      const decoded = Schema.decodeUnknownSync(TransformedTicket)({
        id: 'pos_001',
        notionalFromWire: '12345.5',
        tradeDate: '2026-06-01T00:00:00.000Z',
        preciseDelta: BigDecimal.fromStringUnsafe('0.123456'),
        receivedAt: DateTime.makeUnsafe('2026-06-01T12:00:00.000Z'),
        optComment: Option.some('desk-note'),
        nullOrRef: 'ref-42',
        nullableTag: null,
        extraCode: 'EX-1',
        secretToken: Option.some(Redacted.make('top-secret-token')),
      })

      expect(decoded.notionalFromWire).toBe(12345.5)
      expect(decoded.tradeDate).toBeInstanceOf(Date)
      expect(BigDecimal.isBigDecimal(decoded.preciseDelta)).toBe(true)
      expect(DateTime.isDateTime(decoded.receivedAt)).toBe(true)
      expect(Option.getOrNull(decoded.optComment)).toBe('desk-note')
      expect(Option.getOrNull(decoded.nullOrRef)).toBe('ref-42')

      // Path reads through Option, OptionFromNullOr, NullOr, optionalKey, and NumberFromString
      const t = Path.from(TransformedTicket)
      const checkExpr = Expr.all(
        Ord.gt(t.notionalFromWire, 10_000),
        Eq.is(t.optComment, 'desk-note'),
        Eq.is(t.nullOrRef, 'ref-42'),
        Opt.isNone(t.nullableTag),
        Eq.is(t.extraCode, 'EX-1'),
        Opt.isSome(t.secretToken),
      )
      expect(Expr.eval(checkExpr, decoded)).toBe(true)

      // Transition reading a Redacted-in-Option field scrubs it in Transition.explain
      const secretGuard = Transition.make({
        state: TransformedTicket,
        input: Schema.Struct({}),
        when: ({ state }) => Opt.isSome(state.secretToken),
        apply: ({ state }) => [Transition.set(state.nullableTag, 'verified')],
      })
      const explained = Transition.explain(secretGuard, { state: decoded, input: {} })
      expect(Verdict.isTrue(explained.verdict)).toBe(true)
      const serialized = JSON.stringify(explained)
      expect(serialized).not.toContain('top-secret-token')

      // Transition.step over TransformedTicket (contains Date, BigDecimal, DateTimeUtc, Redacted):
      // a step copies a DateTime.Utc like the other Effect values it reads (bdbcf0663), so it commits.
      const stepped = Transition.step(secretGuard, decoded, {})
      expect(Result.isSuccess(stepped)).toBe(true)
      if (Result.isSuccess(stepped)) {
        expect(stepped.success.state.nullableTag).toBe('verified')
        expect(DateTime.toEpochMillis(stepped.success.state.receivedAt)).toBe(
          DateTime.toEpochMillis(decoded.receivedAt),
        )
      }

      // Without DateTimeUtc (keeping NumberFromString, DateFromString, BigDecimal, Option, OptionFromNullOr, Redacted),
      // Transition.step succeeds!
      const TicketNoDateTime = Schema.Struct({
        id: PositionId,
        notionalFromWire: Schema.NumberFromString,
        tradeDate: Schema.DateFromString,
        preciseDelta: Schema.BigDecimal,
        optComment: Schema.Option(Text.wellFormed),
        nullOrRef: Schema.OptionFromNullOr(Text.wellFormed),
        nullableTag: Schema.NullOr(Text.wellFormed),
        extraCode: Schema.optionalKey(Text.wellFormed),
        secretToken: Schema.Option(Schema.Redacted(Text.wellFormed)),
      })
      const decodedNoDt = Schema.decodeUnknownSync(TicketNoDateTime)({
        id: 'pos_001',
        notionalFromWire: '12345.5',
        tradeDate: '2026-06-01T00:00:00.000Z',
        preciseDelta: BigDecimal.fromStringUnsafe('0.123456'),
        optComment: Option.some('desk-note'),
        nullOrRef: 'ref-42',
        nullableTag: null,
        extraCode: 'EX-1',
        secretToken: Option.some(Redacted.make('top-secret-token')),
      })
      const guardNoDt = Transition.make({
        state: TicketNoDateTime,
        input: Schema.Struct({}),
        when: ({ state }) => Opt.isSome(state.secretToken),
        apply: ({ state }) => [Transition.set(state.nullableTag, 'verified')],
      })
      const steppedNoDt = Transition.step(guardNoDt, decodedNoDt, {})
      expect(Result.isSuccess(steppedNoDt)).toBe(true)
      if (Result.isSuccess(steppedNoDt)) {
        expect(steppedNoDt.success.state.nullableTag).toBe('verified')
      }

      // Probe Abstract.fieldsOf on TransformedTicket
      const fields = Abstract.fieldsOf([[['ticket'], TransformedTicket]])
      expect(fields.size).toBeGreaterThan(0)
    })

    it('runs Arr.byKey, Arr.find, Arr.keep, Transition.insert/patch/remove on composite Key.by list', () => {
      const heldBook = Keyed.make(MarginLotBook, sampleLots)
      expect(Option.getOrThrow(Keyed.get(heldBook, [deskAlpha, lot2])).notional).toBe(12_000)

      const env = {
        lots: heldBook,
        targetDesk: deskAlpha,
        targetLot: lot2,
        minNotional: 10_000,
      }
      expect(Expr.eval(lookupLotByCompositeKey, env)?.notional).toBe(12_000)
      expect(Expr.eval(findActiveBigLot, env)?.lotId).toBe(lot2)
      expect(Expr.eval(keepActiveLots, env).length).toBe(2)

      // Transition.insert, patch, remove on composite keyed book
      const initState = { lots: Keyed.make(MarginLotBook, [sampleLots[0]!]) }
      const inserted = Transition.step(InsertLot, initState, { lot: sampleLots[1]! })
      expect(Result.isSuccess(inserted)).toBe(true)
      if (!Result.isSuccess(inserted)) return

      const patched = Transition.step(PatchLotNotional, inserted.success.state, {
        desk: deskAlpha,
        lotId: lot2,
        notional: 25_000,
      })
      expect(Result.isSuccess(patched)).toBe(true)
      if (!Result.isSuccess(patched)) return
      expect(
        Option.getOrThrow(Keyed.get(patched.success.state.lots, [deskAlpha, lot2])).notional,
      ).toBe(25_000)

      const removed = Transition.step(RemoveLot, patched.success.state, {
        desk: deskAlpha,
        lotId: lot2,
      })
      expect(Result.isSuccess(removed)).toBe(true)
      if (Result.isSuccess(removed)) {
        expect(removed.success.state.lots.size).toBe(1)
      }
    })
  })

  describe('2. For Iteration, Custom Ops, RewritePolicy.verified & Symbolic Fn Composition', () => {
    it('evaluates For.fields, For.tuple, For.table, For.range, For.fold', () => {
      expect(Expr.eval(allBucketsPositive, { intraday: 10, overnight: 20, stress: 30 })).toBe(true)
      expect(Expr.eval(allBucketsPositive, { intraday: 10, overnight: 0, stress: 30 })).toBe(false)
      expect(Expr.eval(totalLimitsViaTuple, { account: sampleOpenAccount })).toBe(16_000)
      expect(Expr.eval(doubledLimitsTuple, { account: sampleOpenAccount })).toEqual([
        2_000, 10_000, 20_000,
      ])
      expect(Expr.eval(tierWeightSum, { tier: 'high' })).toBe(50)
      expect(
        Expr.eval(maxLimitViaFold, { account: sampleOpenAccount }, { foreign: treasuryForeign }),
      ).toBe(10_000)
    })

    it('runs Fn composition, Operation.derived, Conformance.checkOperation & RewritePolicy.verified', () => {
      expect(riskCombineCheck.ok).toBe(true)
      expect(Fn.run(haircutFn, { notional: 10_000, haircutBps: 500 })).toBe(9_500)
      expect(Fn.run(composedScoreFn, { x: 400 })).toBe(1_000)
      expect(Fn.run(mappedScoreFn, { x: 400 })).toBe(501)
      expect(Fn.run(partialHaircutFn, { notional: 10_000 })).toBe(9_500)

      const derivedExpr = Expr.in({ lot: MarginLot }, ({ lot }) =>
        effectiveMarginOp(lot.notional, lot.haircutBps),
      )
      expect(Expr.eval(derivedExpr, { lot: sampleLots[0]! }, { foreign: treasuryForeign })).toBe(
        4_875,
      )

      // Verified rewrite policy allows identity rewrite: riskCombine(0, x) -> x
      const withId = Expr.in(
        { a: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 })) },
        ({ a }) => Ord.gte(effectiveMarginOp(10_000, 500), 0),
      )
      expect(Expr.eval(withId, { a: 5 }, { foreign: treasuryForeign })).toBe(true)

      const identityExpr = Expr.in(
        { score: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 })) },
        ({ score }) => Ord.gte(score, 0),
      )
      const judged = Expr.judge(
        identityExpr,
        {},
        {
          facts: Abstract.facts({
            score: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 })),
          }),
          foreign: treasuryForeign,
          rewritePolicy: verifiedRewritePolicy,
        },
      )
      expect(Verdict.isTrue(judged)).toBe(true)
    })
  })

  describe('3. Machine.states + Nested Child + Machine.each + choose + Contracts + Policies', () => {
    it('steps ClearingHouseMachine across Standby -> Trading (nested child + choose) -> Halted', () => {
      const start = Option.getOrThrow(ClearingHouseMachine.start)
      expect(start._tag).toBe('Standby')

      const opened = Machine.dispatch(ClearingHouseMachine, start, {
        _tag: 'OpenDesk',
        input: {},
      })
      expect(Result.isSuccess(opened)).toBe(true)
      if (!Result.isSuccess(opened)) return
      expect(opened.success.state._tag).toBe('Trading')

      // Nested child machine transition inside Trading state
      const issued = Machine.dispatch(ClearingHouseMachine, opened.success.state, {
        _tag: 'IssueCall',
        input: { requiredUsd: Money.minor(Usd, 50_00) },
      })
      expect(Result.isSuccess(issued)).toBe(true)
      if (!Result.isSuccess(issued)) return
      if (issued.success.state._tag === 'Trading') {
        expect(issued.success.state.marginCall._tag).toBe('Issued')
      }

      // choose: non-breaching loss returns cleanly to Standby with reduced availableUsd
      const smallLoss = Machine.dispatch(ClearingHouseMachine, issued.success.state, {
        _tag: 'EvaluateLimit',
        input: { lossUsd: Money.minor(Usd, 100_00) },
      })
      expect(Result.isSuccess(smallLoss)).toBe(true)
      if (!Result.isSuccess(smallLoss)) return
      expect(smallLoss.success.state._tag).toBe('Standby')

      // Re-open desk and trigger breaching loss -> Halted
      const reopened = Machine.dispatch(ClearingHouseMachine, smallLoss.success.state, {
        _tag: 'OpenDesk',
        input: {},
      })
      expect(Result.isSuccess(reopened)).toBe(true)
      if (!Result.isSuccess(reopened)) return

      const bigLoss = Machine.dispatch(ClearingHouseMachine, reopened.success.state, {
        _tag: 'EvaluateLimit',
        input: { lossUsd: Money.minor(Usd, 900_00) },
      })
      expect(Result.isSuccess(bigLoss)).toBe(true)
      if (!Result.isSuccess(bigLoss)) return
      expect(bigLoss.success.state._tag).toBe('Halted')

      // Child transition refused when not in Trading
      const refusedInHalted = Machine.dispatch(ClearingHouseMachine, bigLoss.success.state, {
        _tag: 'IssueCall',
        input: { requiredUsd: Money.minor(Usd, 10_00) },
      })
      expect(Result.isFailure(refusedInHalted)).toBe(true)

      // Machine.diagram & reachability
      expect(Machine.diagram(ClearingHouseMachine)).toContain('stateDiagram-v2')
      const reach = Machine.reachability(ClearingHouseMachine)
      expect(reach.unreachable).toEqual([])
    })

    it('steps LotBookMachine (Machine.each) and SwitchToCrypto (Transition.replace)', () => {
      const start = Option.getOrThrow(LotBookMachine.start)
      const s1 = Machine.dispatch(LotBookMachine, start, {
        _tag: 'InsertScalarLot',
        input: { lot: { lotId: lot1, notional: 5_000, active: true } },
      })
      expect(Result.isSuccess(s1)).toBe(true)
      if (!Result.isSuccess(s1)) return

      const s2 = Machine.dispatch(LotBookMachine, s1.success.state, {
        _tag: 'AdjustNotional',
        input: { lotId: lot1, notional: 9_000 },
      })
      expect(Result.isSuccess(s2)).toBe(true)
      if (!Result.isSuccess(s2)) return
      expect(Option.getOrThrow(Keyed.get(s2.success.state.lots, lot1)).notional).toBe(9_000)

      // Transition.replace
      const holder = {
        desk: deskAlpha,
        channel: {
          _tag: 'Wire' as const,
          iban: Redacted.make('GB82WEST12345698765432'),
          feeBps: 10,
          correspondent: null,
        },
      }
      const switched = Transition.step(SwitchToCrypto, holder, { chain: 'sol', gasCap: 12 })
      expect(Result.isSuccess(switched)).toBe(true)
      if (Result.isSuccess(switched)) {
        expect(switched.success.state.channel._tag).toBe('Crypto')
      }
    })

    it('verifies authored contract history, Policy compose/restrict/onNext/readable/allRows', async () => {
      const verified = await Effect.runPromise(
        History.verifyContract(ReserveMarginContract, ReserveMargin, reserveHistory),
      )
      expect(History.passed(verified)).toBe(true)

      const riskOfficer = {
        id: traderBob,
        role: 'risk_officer' as const,
        clearance: 'high' as const,
      }
      const trader = { id: traderAlice, role: 'trader' as const, clearance: 'low' as const }

      expect(
        Policy.allow(ComposedTreasuryPolicy, ComposedTreasuryPolicy.rules.Reserve, {
          row: sampleOpenAccount,
          principal: riskOfficer,
        }),
      ).toBe(true)
      expect(
        Policy.allow(ComposedTreasuryPolicy, ComposedTreasuryPolicy.rules.UpdateReserve, {
          row: sampleOpenAccount,
          next: { ...sampleOpenAccount, reserved: Money.minor(Usd, 40_00) },
          principal: riskOfficer,
        }),
      ).toBe(true)
      expect(
        Policy.allow(ComposedTreasuryPolicy, ComposedTreasuryPolicy.rules.UpdateReserve, {
          row: sampleOpenAccount,
          next: { ...sampleOpenAccount, reserved: Money.minor(Usd, 10_00) },
          principal: riskOfficer,
        }),
      ).toBe(false)

      const decision = Policy.decide(
        RestrictedTreasuryPolicy,
        RestrictedTreasuryPolicy.rules.View,
        {
          row: sampleOpenAccount,
          principal: trader,
        },
      )
      expect(decision._tag).toBe('Allowed')

      // ScopedRelation (Policy.readable + Policy.allRows) with Relation.withRows
      const deskWithRows = Relation.withRows(
        { desk: deskAlpha, owner: traderAlice, limit: 20_000, active: true },
        DeskLotRelation,
        sampleLots.slice(0, 2),
      )
      expect(
        Policy.allow(DeskPolicy, DeskPolicy.rules.HasReadableActiveLot, {
          row: deskWithRows,
          principal: trader,
        }),
      ).toBe(true)
      expect(
        Policy.allow(DeskPolicy, DeskPolicy.rules.TotalAllLots, {
          row: deskWithRows,
          principal: trader,
        }),
      ).toBe(true)
      expect(DeskPolicy.disclosures.length).toBe(1)
    })
  })

  describe('4. Kept Pipelines, Change.plan, Migration, Journal & VisibleModel', () => {
    it('maintains Kept filter/sort/distinct/group/join incrementally and matches reference', () => {
      const encodeLotKey = Key.encode(LotKeyTuple)
      const initialEntries: ReadonlyArray<readonly [string, typeof MarginLot.Type]> =
        sampleLots.map(lot => [encodeLotKey([lot.desk, lot.lotId]), lot])

      const sortedInit = Kept.initPipeline(activeLotsSorted, initialEntries)
      const sortedRef = Kept.evaluatePipeline(activeLotsSorted, initialEntries)
      expect(Kept.pipelineOutcome(sortedInit)).toEqual(sortedRef)

      const distinctInit = Kept.initPipeline(lotTiersDistinct, initialEntries)
      const distinctRef = Kept.evaluatePipeline(lotTiersDistinct, initialEntries)
      expect(Kept.pipelineOutcome(distinctInit)).toEqual(distinctRef)

      const groupInit = Kept.initPipeline(lotsGroupedByDesk, initialEntries)
      const groupRef = Kept.evaluatePipeline(lotsGroupedByDesk, initialEntries)
      expect(Kept.pipelineOutcome(groupInit)).toEqual(groupRef)

      // Step with a delta (updated notional)
      const updatedLot = { ...sampleLots[0]!, notional: 15_000 }
      const lot1Key = encodeLotKey([deskAlpha, lot1])
      const delta = Kept.updatedDelta(lot1Key, sampleLots[0]!, updatedLot)
      const steppedSorted = Kept.stepPipeline(sortedInit, [delta])
      const updatedEntries: ReadonlyArray<readonly [string, typeof MarginLot.Type]> = [
        [lot1Key, updatedLot],
        initialEntries[1]!,
        initialEntries[2]!,
      ]
      expect(Kept.pipelineOutcome(steppedSorted.state)).toEqual(
        Kept.evaluatePipeline(activeLotsSorted, updatedEntries),
      )

      // Classify kept operators (note: Kept.rescanReport has a variance bug rejecting CollectionOp<Row> for CollectionOp<never>)
      const filterClass = Kept.classifyOperator(Kept.filter(MarginLot, lot => lot.active))
      const sortClass = Kept.classifyOperator(
        Kept.sort(MarginLot, [{ by: lot => lot.notional, direction: 'desc' }]),
      )
      expect(filterClass._tag).toBeTruthy()
      expect(sortClass._tag).toBeTruthy()

      // Join incremental vs reference
      const deskEntries = [
        [deskAlpha, { desk: deskAlpha, owner: traderAlice, limit: 50_000, active: true }] as const,
        [deskBeta, { desk: deskBeta, owner: traderBob, limit: 30_000, active: true }] as const,
      ]
      const joinState = Kept.initJoin(deskWithLotsJoin, deskEntries, initialEntries)
      const joinRef = Kept.evaluateJoin(deskWithLotsJoin, deskEntries, initialEntries)
      expect(Kept.joinEntries(joinState)).toEqual(joinRef)

      const sumJoinState = Kept.initJoin(deskWithLotsSumJoin, deskEntries, initialEntries)
      const sumJoinRef = Kept.evaluateJoin(deskWithLotsSumJoin, deskEntries, initialEntries)
      expect(Kept.joinEntries(sumJoinState)).toEqual(sumJoinRef)

      // deltasFromObserved from Machine.stepObserved
      const start = Option.getOrThrow(LotBookMachine.start)
      const obs = Machine.stepObserved(LotBookMachine.transitions.InsertScalarLot, start, {
        lot: { lotId: lot1, notional: 5_000, active: true },
      })
      expect(Result.isSuccess(obs)).toBe(true)
      if (Result.isSuccess(obs)) {
        const beforeTable = Kept.tableFromEntries('lotId', [])
        const afterTable = Kept.tableFromEntries(
          'lotId',
          Keyed.toArray(obs.success.state.lots).map(r => [r.lotId, r] as const),
        )
        const deltas = Kept.deltasFromObserved(
          ['lots'],
          beforeTable,
          afterTable,
          obs.success.writes,
        )
        expect(deltas.length).toBe(1)
      }
    })

    it('plans Change.plan with Prove.changeDecider', async () => {
      const acct = Path.from(TreasuryAccount)
      const totalUsd = Num.add(acct.balance, 0)
      const facts = Abstract.facts({
        state: TreasuryAccount,
        input: Schema.Struct({ amount: Usd }),
      })
      const plan = await Effect.runPromise(
        Change.plan(ReserveMargin, totalUsd, {
          facts,
          decide: Prove.changeDecider({ timeoutMs: 5_000 }),
        }),
      )
      expect(plan._tag).toBe('Keep')
    })

    it('runs Migration.reversible, rollback, Migration.machine, Journal & VisibleModel', async () => {
      const v1State = {
        id: deskAlpha,
        balance: Money.minor(Usd, 200_00),
        reserved: Money.minor(Usd, 50_00),
        status: 'open' as const,
      }
      const fwd = Migration.runReversible(AccountV1ToV2, v1State)
      expect(Result.isSuccess(fwd)).toBe(true)
      if (!Result.isSuccess(fwd)) return
      expect(fwd.success.tier).toBe('low')

      const back = Migration.rollback(AccountV1ToV2, fwd.success)
      expect(Result.isSuccess(back)).toBe(true)
      if (Result.isSuccess(back)) {
        expect(back.success).toEqual(v1State)
      }

      // Journal open, append, replay, verify, migrate
      const stream = Journal.stream('desk-alpha-stream')
      const migrated = await Effect.runPromise(
        Effect.gen(function* () {
          yield* Journal.open(stream, MachineV1, v1State)
          yield* Journal.append(stream, MachineV1, {
            _tag: 'Deposit',
            input: { amount: Money.minor(Usd, 25_00) },
          })
          const replayed = yield* Journal.replay(stream, { schema: AccountV1 })
          expect(replayed.state.balance).toBe(Money.minor(Usd, 225_00))

          const verified = yield* Journal.verify(stream, MachineV1, {
            budget: { steps: 20, evaluations: 200 },
          })
          expect(Journal.passed(verified)).toBe(true)

          return yield* Journal.migrate(stream, AccountMachineMigration)
        }).pipe(Effect.provide(Journal.memoryStore)),
      )
      expect(migrated.startV2.tier).toBe('low')
      expect(migrated.startV2.balance).toBe(Money.minor(Usd, 225_00))

      // VisibleModel optimistic enqueue + rebase
      const visible = Visible.make(MachineV2, migrated.startV2)
      const optimistic = Result.getOrThrow(
        Visible.enqueue(visible, {
          id: 'intent-1',
          command: {
            _tag: 'Sent',
            arm: 'Deposit',
            input: { amount: Money.minor(Usd, 10_00) },
            supplied: {},
          },
        }),
      )
      expect(optimistic.state.balance).toBe(Money.minor(Usd, 235_00))
      const rebased = Visible.rebase(
        optimistic,
        {
          ...migrated.startV2,
          balance: Money.minor(Usd, 250_00),
        },
        2,
      )
      expect(rebased.state.balance).toBe(Money.minor(Usd, 260_00))
      const dropped = Visible.drop(rebased, 'intent-1')
      expect(dropped.state.balance).toBe(Money.minor(Usd, 250_00))
    })
  })

  describe('5. Cross-Reader Parity: Reference vs Compile vs Artifact vs Interpreter vs SQL (PGlite & node:sqlite) vs Abstract vs Prove vs Pairs vs Tooling', () => {
    it('matches Reference vs Compile.expr vs Artifact vs Interpreter.prepare', async () => {
      const acct = Path.from(TreasuryAccount)
      const availRule = Ord.gte(Num.sub(acct.balance, acct.reserved), 50_00)

      const refVal = Expr.eval(availRule, sampleOpenAccount)
      expect(refVal).toBe(true)

      const compiled = Compile.expr(availRule)
      expect(compiled(sampleOpenAccount)).toEqual({ ok: true, value: true })

      const encoded = Effect.runSync(Artifact.encodeExpr(availRule))
      const decoded = Effect.runSync(
        Artifact.decodeForSchema(encoded, { schema: TreasuryAccount, result: Schema.Boolean }),
      )
      expect(Expr.eval(decoded, sampleOpenAccount)).toBe(refVal)

      const prepared = await Effect.runPromise(Interpreter.prepare(availRule))
      expect(prepared.evaluateSync(sampleOpenAccount)).toBe(refVal)

      // Compile.machine on an Expr.refine-backed Schema refuses with "a state Schema whose whole check has no plain form".
      expect(() => Compile.machine(TreasuryAccountMachine)).toThrow(/no plain form/)

      // Without Expr.refine on the state Schema, Compile.machine compiles and matches Machine.dispatch.
      const PlainAcct = Schema.Struct({
        balance: Schema.Int,
        reserved: Schema.Int,
        status: Schema.Literals(['open', 'frozen']),
      })
      const PlainMachine = Machine.make({
        state: PlainAcct,
        transitions: {
          Reserve: Transition.make({
            state: PlainAcct,
            input: Schema.Struct({ amount: Schema.Int }),
            when: ({ state, input }) =>
              Expr.all(
                Eq.is(state.status, 'open'),
                Ord.gt(input.amount, 0),
                Ord.lte(input.amount, Num.sub(state.balance, state.reserved)),
              ),
            apply: ({ state, input }) => [
              Transition.set(state.reserved, Num.add(state.reserved, input.amount)),
            ],
          }),
        },
      })
      const compiledMachine = Compile.machine(PlainMachine)
      const plainStart = { balance: 100_00, reserved: 20_00, status: 'open' as const }
      const refStep = Machine.dispatch(PlainMachine, plainStart, {
        _tag: 'Reserve',
        input: { amount: 25_00 },
      })
      const compStep = compiledMachine(plainStart, {
        _tag: 'Reserve',
        input: { amount: 25_00 },
      })
      expect(Result.isSuccess(refStep)).toBe(true)
      expect(compStep.ok).toBe(true)
      if (Result.isSuccess(refStep) && compStep.ok) {
        expect(compStep.state.reserved).toBe(refStep.success.state.reserved)
      }
    })

    it('executes SQL (toCheck, toCheckPartial, toWhere, toUpdate, toKeyedTable, toKeyedUpdate, Aggregates.sql) on PGlite & node:sqlite', async () => {
      const checkPg = Sql.toCheck(TreasuryAccount, { dialect: 'postgres' })
      const checkPartialPg = Result.getOrThrow(
        Sql.toCheckPartial(TreasuryAccount, { dialect: 'postgres' }),
      )
      expect(checkPartialPg.sql).toContain('CHECK')

      // SQL WHERE from Policy
      const riskOfficer = {
        id: traderBob,
        role: 'risk_officer' as const,
        clearance: 'high' as const,
      }
      const wherePg = Result.getOrThrow(
        Sql.toWhere(BaseTreasuryPolicy.rules.Reserve, {
          dialect: 'postgres',
          env: { principal: riskOfficer },
        }),
      )
      const whereSqlite = Result.getOrThrow(
        Sql.toWhere(BaseTreasuryPolicy.rules.Reserve, {
          dialect: 'sqlite',
          env: { principal: riskOfficer },
        }),
      )

      // SQL UPDATE from Transition
      const declaredReserveMargin = Sql.toUpdate(
        'accounts',
        ReserveMargin,
        { amount: Money.minor(Usd, 25_00) },
        { dialect: 'postgres' },
      )
      expect(Result.isFailure(declaredReserveMargin)).toBe(true)
      if (Result.isFailure(declaredReserveMargin))
        expect(declaredReserveMargin.failure.message).toContain(
          'the emit of "MarginReserved": SQL cannot check placement',
        )
      const updatePg = Result.getOrThrow(
        Sql.toUpdate(
          'accounts',
          SqlReserveMargin,
          { amount: Money.minor(Usd, 25_00) },
          {
            dialect: 'postgres',
            whereId: { field: s => s.id, value: deskAlpha },
          },
        ),
      )
      const updateSqlite = Result.getOrThrow(
        Sql.toUpdate(
          'accounts',
          SqlReserveMargin,
          { amount: Money.minor(Usd, 25_00) },
          {
            dialect: 'sqlite',
            whereId: { field: s => s.id, value: deskAlpha },
          },
        ),
      )

      // SQL Keyed Table + Keyed Update (composite Key.by with Id references!)
      const keyedTablePg = Result.getOrThrow(
        Sql.toKeyedTable('margin_lots', MarginLotBook, {
          dialect: 'postgres',
          references: [
            [DeskId, { table: 'desks' }],
            [LotId, { table: 'lot_defs' }],
          ],
        }),
      )
      const keyedTableSqlite = Result.getOrThrow(
        Sql.toKeyedTable('margin_lots', MarginLotBook, {
          dialect: 'sqlite',
          references: [
            [DeskId, { table: 'desks' }],
            [LotId, { table: 'lot_defs' }],
          ],
        }),
      )
      const keyedUpdatePg = Result.getOrThrow(
        Sql.toKeyedUpdate(keyedTablePg, PatchLotNotional, {
          desk: deskAlpha,
          lotId: lot2,
          notional: 25_000,
        }),
      )
      const keyedUpdateSqlite = Result.getOrThrow(
        Sql.toKeyedUpdate(keyedTableSqlite, PatchLotNotional, {
          desk: deskAlpha,
          lotId: lot2,
          notional: 25_000,
        }),
      )

      // Aggregates SQL
      const aggPg = Result.getOrThrow(
        RowsSql.toSql(activeNotionalAggregate, { dialect: 'postgres' }),
      )
      const aggSqlite = Result.getOrThrow(
        RowsSql.toSql(activeNotionalAggregate, {
          dialect: 'sqlite',
          sqliteSum: { maxRows: 1000, maxAbsContribution: 100_000 },
        }),
      )

      // Execute on PGlite
      const pg = new PGlite()
      await pg.exec(`
        CREATE TABLE accounts (
          id TEXT PRIMARY KEY,
          owner TEXT NOT NULL,
          balance INTEGER NOT NULL,
          reserved INTEGER NOT NULL,
          "eurBalance" INTEGER NOT NULL,
          "fxRate" INTEGER NOT NULL,
          "marginRate" INTEGER NOT NULL,
          "riskTier" TEXT NOT NULL,
          "openedOn" INTEGER NOT NULL,
          status TEXT NOT NULL,
          note TEXT
        )
      `)
      await pg.query(`INSERT INTO accounts VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [
        sampleOpenAccount.id,
        sampleOpenAccount.owner,
        sampleOpenAccount.balance,
        sampleOpenAccount.reserved,
        sampleOpenAccount.eurBalance,
        sampleOpenAccount.fxRate,
        sampleOpenAccount.marginRate,
        sampleOpenAccount.riskTier,
        sampleOpenAccount.openedOn,
        sampleOpenAccount.status,
        sampleOpenAccount.note,
      ])
      const pgMatch = await pg.query<{ id: string }>(
        `SELECT id FROM accounts WHERE ${wherePg.text}`,
        [...wherePg.params],
      )
      expect(pgMatch.rows.map(r => r.id)).toEqual([deskAlpha])

      await pg.query(updatePg.text, [...updatePg.params])
      const pgAfter = await pg.query<{ reserved: number }>(
        `SELECT reserved FROM accounts WHERE id = $1`,
        [deskAlpha],
      )
      expect(pgAfter.rows[0]?.reserved).toBe(45_00)

      await pg.exec(`
        CREATE TABLE desks (id TEXT PRIMARY KEY);
        CREATE TABLE lot_defs (id TEXT PRIMARY KEY);
        INSERT INTO desks VALUES ('desk_alpha'), ('desk_beta');
        INSERT INTO lot_defs VALUES ('lot_001'), ('lot_002'), ('lot_003');
      `)
      await pg.exec(keyedTablePg.create)
      for (const lot of sampleLots) {
        await pg.query(
          `INSERT INTO margin_lots (desk, "lotId", notional, "haircutBps", active, tier) VALUES ($1,$2,$3,$4,$5,$6)`,
          [lot.desk, lot.lotId, lot.notional, lot.haircutBps, lot.active, lot.tier],
        )
      }
      await pg.query(keyedUpdatePg.text, [...keyedUpdatePg.params])
      const pgLot = await pg.query<{ notional: number }>(
        `SELECT notional FROM margin_lots WHERE desk = $1 AND "lotId" = $2`,
        [deskAlpha, lot2],
      )
      expect(pgLot.rows[0]?.notional).toBe(25_000)

      const pgAgg = await pg.query<{ total: number }>(
        `SELECT ${aggPg.value.text} AS total FROM margin_lots`,
        [...aggPg.value.params],
      )
      expect(Number(pgAgg.rows[0]?.total)).toBe(30_000)
      await pg.close()

      // Execute on node:sqlite
      const db = new DatabaseSync(':memory:')
      db.exec(`
        CREATE TABLE accounts (
          id TEXT PRIMARY KEY,
          owner TEXT NOT NULL,
          balance INTEGER NOT NULL,
          reserved INTEGER NOT NULL,
          eurBalance INTEGER NOT NULL,
          fxRate INTEGER NOT NULL,
          marginRate INTEGER NOT NULL,
          riskTier TEXT NOT NULL,
          openedOn INTEGER NOT NULL,
          status TEXT NOT NULL,
          note TEXT
        )
      `)
      db.prepare(`INSERT INTO accounts VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
        sampleOpenAccount.id,
        sampleOpenAccount.owner,
        sampleOpenAccount.balance,
        sampleOpenAccount.reserved,
        sampleOpenAccount.eurBalance,
        sampleOpenAccount.fxRate,
        sampleOpenAccount.marginRate,
        sampleOpenAccount.riskTier,
        sampleOpenAccount.openedOn,
        sampleOpenAccount.status,
        sampleOpenAccount.note,
      )
      const IdRow = Schema.Struct({ id: Schema.String })
      const ReservedRow = Schema.Struct({ reserved: Schema.Number })
      const NotionalRow = Schema.Struct({ notional: Schema.Number })
      const TotalRow = Schema.Struct({ total: Schema.Number })

      const toSqliteBind = (p: unknown): string | number | null => {
        if (typeof p === 'string' || typeof p === 'number' || p === null) return p
        if (typeof p === 'boolean') return p ? 1 : 0
        throw new Error(`Unexpected sqlite bind param: ${String(p)}`)
      }

      const sqliteMatch = Schema.decodeUnknownSync(Schema.Array(IdRow))(
        db
          .prepare(`SELECT id FROM accounts WHERE ${whereSqlite.text}`)
          .all(...whereSqlite.params.map(toSqliteBind)),
      )
      expect(sqliteMatch.map(r => r.id)).toEqual([deskAlpha])

      db.prepare(updateSqlite.text).run(...updateSqlite.params)
      const sqliteAfter = Schema.decodeUnknownSync(ReservedRow)(
        db.prepare(`SELECT reserved FROM accounts WHERE id = ?`).get(deskAlpha),
      )
      expect(sqliteAfter.reserved).toBe(45_00)

      db.exec(`
        CREATE TABLE desks (id TEXT PRIMARY KEY);
        CREATE TABLE lot_defs (id TEXT PRIMARY KEY);
        INSERT INTO desks VALUES ('desk_alpha'), ('desk_beta');
        INSERT INTO lot_defs VALUES ('lot_001'), ('lot_002'), ('lot_003');
      `)
      db.exec(keyedTableSqlite.create)
      const insertLotStmt = db.prepare(
        `INSERT INTO margin_lots (desk, "lotId", notional, "haircutBps", active, tier) VALUES (?,?,?,?,?,?)`,
      )
      for (const lot of sampleLots) {
        insertLotStmt.run(
          lot.desk,
          lot.lotId,
          lot.notional,
          lot.haircutBps,
          lot.active ? 1 : 0,
          lot.tier,
        )
      }
      db.prepare(keyedUpdateSqlite.text).run(...keyedUpdateSqlite.params)
      const sqliteLot = Schema.decodeUnknownSync(NotionalRow)(
        db
          .prepare(`SELECT notional FROM margin_lots WHERE desk = ? AND "lotId" = ?`)
          .get(deskAlpha, lot2),
      )
      expect(sqliteLot.notional).toBe(25_000)

      const sqliteAgg = Schema.decodeUnknownSync(TotalRow)(
        db
          .prepare(`SELECT ${aggSqlite.value.text} AS total FROM margin_lots`)
          .get(...aggSqlite.value.params.map(toSqliteBind)),
      )
      expect(sqliteAgg.total).toBe(30_000)
      db.close()

      // Reference aggregate matches both SQL engines
      const updatedLots = [sampleLots[0]!, { ...sampleLots[1]!, notional: 25_000 }, sampleLots[2]!]
      expect(Rows.evaluate(activeNotionalAggregate, updatedLots)).toBe(30_000)
      void checkPg
    }, 60_000)

    it('runs Abstract, Prove, Pairs, Graph, Inspect, Tooling & ToolingVerify', async () => {
      // Abstract: bounded account proves synchronously; unbounded TreasuryAccount returns honest Unknown
      const absUnbounded = Abstract.checkTransition(TreasuryAccount, ReserveMargin)
      expect(Verdict.isUnknown(absUnbounded)).toBe(true)

      const BoundedMoney = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))
      const SmallDeposit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }))
      const BoundedAcct = Schema.Struct({
        balance: BoundedMoney,
        reserved: BoundedMoney,
        status: Schema.Literals(['open', 'frozen']),
      }).pipe(Expr.refine($ => Num.lte($.reserved, $.balance)))
      const BoundedDeposit = Transition.make({
        state: BoundedAcct,
        input: Schema.Struct({ amount: SmallDeposit }),
        when: ({ state }) => Expr.all(Eq.is(state.status, 'open'), Ord.lte(state.balance, 500_000)),
        apply: ({ state, input }) => [
          Transition.set(state.balance, Num.add(state.balance, input.amount)),
        ],
      })
      expect(Verdict.isTrue(Abstract.checkTransition(BoundedAcct, BoundedDeposit))).toBe(true)

      // Prove
      const machineProof = await Effect.runPromise(
        Prove.machine(TreasuryAccountMachine, {
          pin: [TreasuryAccountMachine.transitions.ReserveMargin],
          timeoutMs: 10_000,
        }),
      )
      expect(machineProof.startChecked).toBe(true)
      const reserveEntry = machineProof.entries.find(e => e.tag === 'ReserveMargin')
      expect(reserveEntry).toBeDefined()
      if (reserveEntry) {
        expect(Verdict.isTrue(reserveEntry.verdict)).toBe(true)
      }

      const fnProof = await Effect.runPromise(Prove.fn(haircutFn, { timeoutMs: 10_000 }))
      expect(Verdict.isTrue(fnProof)).toBe(true)

      // Pairs: SetNote writes only `note`, ReserveMargin writes only `reserved`, yet Pairs.commutes
      // returns Unknown when the state Schema has whole-state checks (emits/refinements).
      const pairList = Pairs.pairs(TreasuryAccountMachine)
      expect(pairList.length).toBeGreaterThan(0)
      const noteVsReserve = Pairs.commutes(
        TreasuryAccountMachine.transitions.SetNote,
        TreasuryAccountMachine.transitions.ReserveMargin,
      )
      expect(Verdict.isUnknown(noteVsReserve)).toBe(true)

      // Pairs.walkPair over a fast-check-samplable machine settles commutation cleanly
      const PairState = Schema.Struct({
        a: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
        b: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
      })
      const PairMachine = Machine.make({
        state: PairState,
        transitions: {
          SetA: Transition.make({
            state: PairState,
            input: Schema.Struct({
              v: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
            }),
            apply: ({ state, input }) => [Transition.set(state.a, input.v)],
          }),
          SetB: Transition.make({
            state: PairState,
            input: Schema.Struct({
              v: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
            }),
            apply: ({ state, input }) => [Transition.set(state.b, input.v)],
          }),
        },
      })
      expect(
        Verdict.isTrue(Pairs.commutes(PairMachine.transitions.SetA, PairMachine.transitions.SetB)),
      ).toBe(true)
      const walked = Pairs.walkPair(
        PairMachine,
        [PairMachine.transitions.SetA, PairMachine.transitions.SetB],
        { seed: 1, runs: 10 },
      )
      expect(walked._tag).toBe('Held')

      // Graph
      const acct = Path.from(TreasuryAccount)
      const graphReport = Graph.analyze(TreasuryAccountMachine, {
        available: Num.sub(acct.balance, acct.reserved),
        owner: acct.owner,
      })
      expect(graphReport.affectedBy.SetNote).toEqual([])

      // Inspect
      const specs = Inspect.fieldSpecs(TreasuryAccount)
      expect(specs.length).toBeGreaterThan(0)
      const jsonSchema = Inspect.toJsonSchema(TreasuryAccount)
      expect(jsonSchema.type).toBe('object')
      const fnInfo = Inspect.fn(haircutFn)
      expect(fnInfo.params.length).toBe(2)

      // Tooling & ToolingVerify
      const idx = await Effect.runPromise(treasuryIndex)
      const ctx = await Effect.runPromise(Tooling.context(idx, TreasuryRefs.reserve))
      expect(ctx.id).toBeTruthy()
      const obligations = await Effect.runPromise(Tooling.obligations(idx))
      expect(obligations.claims.length).toBeGreaterThan(0)
      const manifest = await Effect.runPromise(Tooling.manifest(treasuryIndexEntries))
      const diff = Tooling.semanticDiff(manifest, manifest)
      expect(diff.changed.length).toBe(0)

      const verifyReport = await Effect.runPromise(ToolingVerify.verify(idx, { timeoutMs: 5_000 }))
      expect(verifyReport.claims.length).toBeGreaterThan(0)
    })
  })
})
