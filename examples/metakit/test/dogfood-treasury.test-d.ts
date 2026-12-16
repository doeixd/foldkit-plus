import { Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Arr, Expr, Num, Opt, Path, Rec, Transition } from '@doeixd/metakit'
import { Id, Money } from '@doeixd/metakit/domain'
import * as Fn from '@doeixd/metakit/fn'
import * as Kept from '@doeixd/metakit/kept'
import * as Machine from '@doeixd/metakit/machine'
import * as Sql from '@doeixd/metakit/sql'
import {
  ClearingHouseMachine,
  ClearingPosition,
  composedScoreFn,
  DeskId,
  DeskLotRelation,
  Eur,
  extractedFeeFromSummary,
  findActiveBigLot,
  haircutFn,
  instrumentFeeBps,
  lookupLotByCompositeKey,
  LotBookState,
  LotId,
  LotItemMachine,
  MarginLot,
  MarginLotBook,
  partialHaircutFn,
  PatchLotNotional,
  positionFeeAndNote,
  ReserveMarginContract,
  sampleOpenAccount,
  SummaryHeader,
  TreasuryAccount,
  Usd,
} from '../src/dogfood-treasury/index.js'

describe('W11 Build 13: Type Inference & Negative @ts-expect-error Tests', () => {
  it('infers deeply nested 3-level TaggedUnion narrowing and Rec algebra with zero annotations', () => {
    const posSummary = Expr.eval(positionFeeAndNote, {
      pos: {
        _tag: 'Settled',
        positionId: Id.value(Id.make('Position', { prefix: 'pos_' }), 'pos_1'),
        desk: Id.value(DeskId, 'desk_a'),
        settledAmount: Money.minor(Usd, 100),
        settledOn: sampleOpenAccount.openedOn,
      },
    })
    expectTypeOf(posSummary.desk).toEqualTypeOf<typeof DeskId.Type>()
    expectTypeOf(posSummary.feeBps).toEqualTypeOf<number>()
    expectTypeOf(posSummary.hasNote).toEqualTypeOf<boolean>()
    expectTypeOf(posSummary.isUrgent).toEqualTypeOf<boolean>()

    const fee = Expr.eval(extractedFeeFromSummary, {
      pos: {
        _tag: 'Settled',
        positionId: Id.value(Id.make('Position', { prefix: 'pos_' }), 'pos_1'),
        desk: Id.value(DeskId, 'desk_a'),
        settledAmount: Money.minor(Usd, 100),
        settledOn: sampleOpenAccount.openedOn,
      },
    })
    expectTypeOf(fee).toEqualTypeOf<number>()

    // Negative: Rec.get rejects string key (must use typed selector callback)
    const header = Rec.make(SummaryHeader, {
      desk: Id.value(DeskId, 'desk_a'),
      tierScore: 1,
      feeBps: 10,
    })
    // @ts-expect-error Rec.get takes a typed field selector, never a magic string
    Rec.get(header, 'feeBps')

    // Negative: missing branch in Expr.matchTagsExhaustive is a compile-time error
    Expr.in({ pos: ClearingPosition }, ({ pos }) =>
      // @ts-expect-error Settled branch is missing from exhaustive match
      Expr.matchTagsExhaustive(pos, {
        Pending: () => 1,
        Active: () => 2,
      }),
    )

    void instrumentFeeBps
  })

  it('enforces Money currency safety and rejects Num.sub assigned to Money field', () => {
    const acct = Path.from(TreasuryAccount)

    // @ts-expect-error cannot add USD and EUR
    Money.add(acct.balance, acct.eurBalance)

    Transition.make({
      state: TreasuryAccount,
      input: Schema.Struct({ amount: Usd }),
      apply: ({ state, input }) => [
        // @ts-expect-error Num.sub drops Money brand and cannot be assigned to Usd field
        Transition.set(state.balance, Num.sub(state.balance, input.amount)),
      ],
    })
  })

  it('infers Fn composition and rejects wrong parameter types', () => {
    const composedOut = Fn.run(composedScoreFn, { x: 10 })
    expectTypeOf(composedOut).toEqualTypeOf<number>()

    const partialOut = Fn.run(partialHaircutFn, { notional: 1_000 })
    expectTypeOf(partialOut).toEqualTypeOf<number>()

    // @ts-expect-error wrong parameter name on Fn.run
    Fn.run(composedScoreFn, { wrong: 10 })

    // @ts-expect-error already-bound parameter on Fn.partial is not required; wrong type fails
    Fn.run(partialHaircutFn, { notional: '1000' })

    // @ts-expect-error haircutFn requires both notional and haircutBps
    Fn.run(haircutFn, { notional: 1_000 })
  })

  it('infers composite Key.by lookup and rejects unimplemented Transition.contract in Transition.step', () => {
    expectTypeOf(lookupLotByCompositeKey).toExtend<Expr.Expr<any, typeof MarginLot.Type | null>>()
    expectTypeOf(findActiveBigLot).toExtend<Expr.Expr<any, typeof MarginLot.Type | null>>()

    // @ts-expect-error unimplemented TransitionContract cannot be stepped
    Transition.step(ReserveMarginContract, sampleOpenAccount, {
      amount: Money.minor(Usd, 10_00),
    })

    const optPath = Path.from(Schema.Struct({ x: Schema.Option(Schema.Int) }))
    expectTypeOf(Opt.getOrElse(optPath.x, 0)).toExtend<Expr.Expr<any, number>>()
    Transition.make({
      state: Schema.Struct({ x: Schema.Option(Schema.Int) }),
      input: Schema.Struct({}),
      // @ts-expect-error cannot assign a Schema/Option object to an Option field in Transition.set (use null)
      apply: ({ state }) => [Transition.set(state.x, Schema.Option(Schema.Int))],
    })
  })

  it('documents TypeScript cliffs found in Build 13 (Kept.join, Machine.each, Machine.states)', () => {
    // Finding 1: Kept.join expects Relation<Child> instead of Relation<To, From>,
    // rejecting modern two-ended Relation.define({ from: MarginLot, to: DeskRecord }) with a fold.
    Kept.join(
      DeskLotRelation,
      // @ts-expect-error Kept.join infers Child=DeskRecord from Relation<DeskRecord, MarginLot>, rejecting MarginLot fold
      Kept.sum(MarginLot, lot => lot.notional),
    )

    // Finding 2: Machine.each over a Path to a composite Key.by list fails at compile time.
    Machine.each(
      // @ts-expect-error Machine.each rejects composite Key.by paths with scalar-only check
      Path.from(LotBookState).lots,
      LotItemMachine,
    )

    // Finding 3: Kept.rescanReport types its entry spec as CollectionOp<never, unknown>,
    // but FilterOp<Row> has covariant `readonly _in?: Row`, making rescanReport uncallable without a cast.
    Kept.rescanReport([
      {
        name: 'activeLotsFilter',
        kind: 'operator',
        // @ts-expect-error FilterOp<MarginLot> is not assignable to FilterOp<never> due to covariant _in?: Row
        spec: Kept.filter(MarginLot, lot => lot.active),
      },
    ])

    // Positive: Sql.toKeyedUpdate infers input type from PatchLotNotional
    const tableResult = Sql.toKeyedTable('margin_lots', MarginLotBook, { dialect: 'postgres' })
    if (tableResult._tag === 'Success') {
      Sql.toKeyedUpdate(tableResult.success, PatchLotNotional, {
        desk: Id.value(DeskId, 'desk_a'),
        lotId: Id.value(LotId, 'lot_1'),
        notional: 100,
      })

      Sql.toKeyedUpdate(tableResult.success, PatchLotNotional, {
        desk: Id.value(DeskId, 'desk_a'),
        lotId: Id.value(LotId, 'lot_1'),
        // @ts-expect-error notional must be a number, not string
        notional: '100',
      })
    }

    // Positive: ClearingHouseMachine choose & nested child message tag inference
    type ClearingMsg = Machine.MessageOf<typeof ClearingHouseMachine.transitions>
    expectTypeOf<ClearingMsg['_tag']>().toEqualTypeOf<
      | 'OpenDesk'
      | 'TopUpDesk'
      | 'EvaluateLimit'
      | 'ResumeDesk'
      | 'IssueCall'
      | 'PayCall'
      | 'ResetCall'
      | 'Deactivate'
      | 'AdjustNotional'
    >()

    void Arr
  })
})
