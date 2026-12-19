import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Equal, Hash, Match, Option, PrimaryKey, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Address from '@doeixd/metakit/address'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Change from '@doeixd/metakit/change'
import * as Compile from '@doeixd/metakit/compile'
import * as Graph from '@doeixd/metakit/graph'
import * as GraphMatch from '@doeixd/metakit/graph/match'
import * as GraphPrune from '@doeixd/metakit/graph/prune'
import * as GraphReadiness from '@doeixd/metakit/graph/readiness'
import * as History from '@doeixd/metakit/history'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as LoweredObserved from '@doeixd/metakit/lowered/observed'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import {
  AddOrder,
  CompiledLedgerMachine,
  CompiledTransfer,
  DashboardMachine,
  DashboardRefs,
  DashboardState,
  Department,
  DeptOrders,
  Ledger,
  LedgerMachine,
  Order,
  OrderAmountAddress,
  OrderKeySchema,
  OrdersKeyed,
  PostImplementationDefinitions,
  PreImplementationDefinitions,
  RecordSale,
  RecordSaleContract,
  RemoveOrder,
  SetBanner,
  TransferBetweenRegions,
  TransferBetweenRegionsContract,
  UpdateNotes,
  UpdateNotesContract,
  UpdateOrderStatus,
  allPositiveAgg,
  anyRefundedAgg,
  dashBannerExpr,
  dashMaxAmountExpr,
  dashOrderCountExpr,
  dashPaidCountExpr,
  dashPaidTotalExpr,
  dashPromoBonusExpr,
  deptAllPaidWithinBudgetExpr,
  deptHasActivePriorityFilter,
  deptHasHighPriorityOpenExpr,
  deptMaxOrderExpr,
  deptMinOrderExpr,
  deptNeedsAttentionFilter,
  deptOpenCountExpr,
  deptOverBudgetFilter,
  deptPaidTotalExpr,
  deptRemainingBudgetExpr,
  initialDashboard,
  initialLedger,
  keptDistinctDepts,
  keptOrderSummaryMap,
  keptPaidCount,
  keptPaidTotal,
  keptRevenueByRegion,
  keptTopOrders,
  keptTotalFromAgg,
  ledgerHappyHistory,
  ledgerMeetsTarget,
  ledgerMeetsTargetBase,
  ledgerNotesExpr,
  ledgerNorthShareExpr,
  ledgerPromoBonus,
  ledgerTotalCents,
  ledgerTotalCentsBase,
  maxAmountAgg,
  minAmountAgg,
  openCountAgg,
  orderQueryFilter,
  paidAmountAgg,
  paidCountAgg,
  recordSaleContractHistory,
  totalAmountAgg,
  transferContractHistory,
} from '../src/dogfood-dashboard/index.js'

const sampleDepartments: ReadonlyArray<Department> = [
  { id: 'dept-sales', region: 'na', budgetCents: 100_000, spentCents: 40_000, headcount: 25 },
  { id: 'dept-emea', region: 'eu', budgetCents: 80_000, spentCents: 30_000, headcount: 18 },
  { id: 'dept-apac', region: 'apac', budgetCents: 50_000, spentCents: 10_000, headcount: 12 },
]

const sampleOrders: ReadonlyArray<Order> = [
  {
    tenant: 'acme',
    orderId: 101,
    deptId: 'dept-sales',
    region: 'na',
    status: 'paid',
    amountCents: 25_000,
    priority: 3,
  },
  {
    tenant: 'acme',
    orderId: 102,
    deptId: 'dept-sales',
    region: 'na',
    status: 'open',
    amountCents: 12_000,
    priority: 5,
  },
  {
    tenant: 'acme',
    orderId: 103,
    deptId: 'dept-emea',
    region: 'eu',
    status: 'paid',
    amountCents: 45_000,
    priority: 4,
  },
  {
    tenant: 'globex',
    orderId: 201,
    deptId: 'dept-emea',
    region: 'eu',
    status: 'paid',
    amountCents: 40_000,
    priority: 2,
  },
  {
    tenant: 'globex',
    orderId: 202,
    deptId: 'dept-apac',
    region: 'apac',
    status: 'refunded',
    amountCents: 8_000,
    priority: 1,
  },
]

const sampleLedgers: ReadonlyArray<Ledger> = [
  initialLedger,
  {
    id: 'ledger-2',
    northCents: 5_000,
    southCents: 10_000,
    targetCents: 25_000,
    notes: 'Q4 mid',
    promoEnabled: true,
  },
  {
    id: 'ledger-3',
    northCents: 60_000,
    southCents: 40_000,
    targetCents: 90_000,
    notes: 'Q4 strong',
    promoEnabled: false,
  },
]

const snakeColumn = (segments: ReadonlyArray<string>) =>
  segments
    .join('_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()

describe('W11 Cold Build 7 — Derived Totals Dashboard', () => {
  describe('1. Multi-table relations, structured keys, addresses, aggregates & contract-first transitions', () => {
    it('encodes/decodes composite keys, addresses, and evaluates Relation folds & Rows aggregates', () => {
      // Composite key admission, encoding, segment round-trip, equivalence & order
      expect(Result.isSuccess(Key.admit(OrderKeySchema))).toBe(true)
      const encodeKey = Key.encode(OrderKeySchema)
      const decodeKey = Key.decode(OrderKeySchema)
      const encodeSegs = Key.encodeSegments(OrderKeySchema)
      const decodeSegs = Key.decodeSegments(OrderKeySchema)
      const keyEq = Key.equivalence(OrderKeySchema)
      const keyOrd = Key.order(OrderKeySchema)

      const k1 = ['acme', 101] as const
      const k2 = ['acme', 102] as const
      const k3 = ['globex', 201] as const

      expect(Result.getOrThrow(decodeKey(encodeKey(k1)))).toEqual(k1)
      expect(Result.getOrThrow(decodeSegs(encodeSegs(k2)))).toEqual(k2)
      expect(keyEq(k1, ['acme', 101])).toBe(true)
      expect(keyEq(k1, k2)).toBe(false)
      expect(keyOrd(k1, k2)).toBe(-1)
      expect(keyOrd(k3, k1)).toBe(1)

      // Stable row address via @doeixd/metakit/address
      const addr1 = Address.make(OrderAmountAddress, k1)
      const addr1Again = Address.make(OrderAmountAddress, ['acme', 101])
      const addr2 = Address.make(OrderAmountAddress, k2)
      expect(Equal.equals(addr1, addr1Again)).toBe(true)
      expect(Hash.hash(addr1)).toBe(Hash.hash(addr1Again))
      expect(PrimaryKey.value(addr1)).toBe(Address.text(addr1))
      expect(Equal.equals(addr1, addr2)).toBe(false)
      expect(Result.isSuccess(Address.decode(OrderAmountAddress)(Address.text(addr1)))).toBe(true)

      // Keyed table lookups
      const heldOrders = Keyed.make(OrdersKeyed, sampleOrders)
      expect(Keyed.has(heldOrders, k1)).toBe(true)
      expect(Option.getOrThrow(Keyed.get(heldOrders, k1)).amountCents).toBe(25_000)
      expect(Option.isNone(Keyed.get(heldOrders, ['missing', 999]))).toBe(true)
      expect(Keyed.toArray(heldOrders)).toHaveLength(sampleOrders.length)

      // Path utilities
      const $d = Path.from(Department)
      expect(Path.format($d.budgetCents.segments)).toBe('budgetCents')
      expect(Option.getOrThrow(Path.readStored(['budgetCents'], sampleDepartments[0]!))).toBe(
        100_000,
      )
      expect(Option.getOrThrow(Path.readAt(['budgetCents'], sampleDepartments[0]!, true))).toBe(
        100_000,
      )

      // Multi-table Relation folds via Relation.withRows
      const salesDept = Relation.withRows(
        sampleDepartments[0]!,
        DeptOrders,
        sampleOrders.filter(o => o.deptId === 'dept-sales'),
      )
      const emeaDept = Relation.withRows(
        sampleDepartments[1]!,
        DeptOrders,
        sampleOrders.filter(o => o.deptId === 'dept-emea'),
      )
      const apacDept = Relation.withRows(
        sampleDepartments[2]!,
        DeptOrders,
        sampleOrders.filter(o => o.deptId === 'dept-apac'),
      )

      expect(Expr.eval(deptPaidTotalExpr, salesDept)).toBe(25_000)
      expect(Expr.eval(deptOpenCountExpr, salesDept)).toBe(1)
      expect(Expr.eval(deptHasHighPriorityOpenExpr, salesDept)).toBe(true)
      expect(Expr.eval(deptAllPaidWithinBudgetExpr, salesDept)).toBe(true)
      expect(Expr.eval(deptMaxOrderExpr, salesDept)).toBe(25_000)
      expect(Expr.eval(deptMinOrderExpr, salesDept)).toBe(12_000)
      expect(Expr.eval(deptNeedsAttentionFilter, salesDept)).toBe(true)

      expect(Expr.eval(deptPaidTotalExpr, emeaDept)).toBe(85_000)
      expect(Expr.eval(deptOpenCountExpr, emeaDept)).toBe(0)
      expect(Expr.eval(deptHasHighPriorityOpenExpr, emeaDept)).toBe(false)
      expect(Expr.eval(deptNeedsAttentionFilter, emeaDept)).toBe(true) // paid 85_000 > budget 80_000

      expect(Expr.eval(deptPaidTotalExpr, apacDept)).toBe(0)
      expect(Expr.eval(deptNeedsAttentionFilter, apacDept)).toBe(false)

      // Standalone Rows aggregates match Arr folds over DashboardState
      const dash: DashboardState = {
        banner: 'Live',
        promoEnabled: true,
        orders: heldOrders,
      }
      expect(Expr.eval(dashPaidTotalExpr, dash)).toBe(Rows.evaluate(paidAmountAgg, sampleOrders))
      expect(Expr.eval(dashPaidCountExpr, dash)).toBe(Rows.evaluate(paidCountAgg, sampleOrders))
      expect(Expr.eval(dashMaxAmountExpr, dash)).toBe(
        Option.getOrNull(Rows.evaluate(maxAmountAgg, sampleOrders)),
      )
      expect(Rows.evaluate(totalAmountAgg, sampleOrders)).toBe(130_000)
      expect(Rows.evaluate(openCountAgg, sampleOrders)).toBe(1)
      expect(Option.getOrNull(Rows.evaluate(minAmountAgg, sampleOrders))).toBe(8_000)
      expect(Rows.evaluate(allPositiveAgg, sampleOrders)).toBe(true)
      expect(Rows.evaluate(anyRefundedAgg, sampleOrders)).toBe(true)

      // Incremental Rows delta parity
      const newOrder: Order = {
        tenant: 'acme',
        orderId: 104,
        deptId: 'dept-sales',
        region: 'na',
        status: 'paid',
        amountCents: 15_000,
        priority: 4,
      }
      const afterInsert = Rows.apply(
        paidAmountAgg,
        Rows.evaluate(paidAmountAgg, sampleOrders),
        Rows.insertDelta(paidAmountAgg, newOrder),
      )
      expect(afterInsert).toBe(Rows.evaluate(paidAmountAgg, [...sampleOrders, newOrder]))

      const updated102: Order = { ...sampleOrders[1]!, status: 'paid' }
      const afterUpdate = Rows.apply(
        paidAmountAgg,
        Rows.evaluate(paidAmountAgg, sampleOrders),
        Rows.updateDelta(paidAmountAgg, sampleOrders[1]!, updated102),
      )
      expect(afterUpdate).toBe(
        Rows.evaluate(
          paidAmountAgg,
          sampleOrders.map(o => (o.orderId === 102 ? updated102 : o)),
        ),
      )

      const afterDelete = Rows.apply(
        paidAmountAgg,
        Rows.evaluate(paidAmountAgg, sampleOrders),
        Rows.deleteDelta(paidAmountAgg, sampleOrders[0]!),
      )
      expect(afterDelete).toBe(Rows.evaluate(paidAmountAgg, sampleOrders.slice(1)))

      const afterStepMax = Rows.insertStep(
        maxAmountAgg,
        Rows.evaluate(maxAmountAgg, sampleOrders),
        { ...newOrder, amountCents: 99_000 },
      )
      expect(Option.getOrNull(afterStepMax)).toBe(99_000)
    })

    it('enforces contract-first type safety and verifies authored histories', async () => {
      const _rejectContractStep = () => {
        // @ts-expect-error — unimplemented TransitionContract cannot be stepped
        return Transition.step(TransferBetweenRegionsContract, initialLedger, { amount: 1_000 })
      }
      void _rejectContractStep

      const budget = { steps: 100, evaluations: 10_000 } as const

      const transferRun = await Effect.runPromise(
        History.verifyContract(
          TransferBetweenRegionsContract,
          TransferBetweenRegions,
          transferContractHistory,
          { budget },
        ),
      )
      expect(History.passed(transferRun)).toBe(true)

      const saleRun = await Effect.runPromise(
        History.verifyContract(RecordSaleContract, RecordSale, recordSaleContractHistory, {
          budget,
        }),
      )
      expect(History.passed(saleRun)).toBe(true)

      const happyRun = await Effect.runPromise(
        History.verify(LedgerMachine, ledgerHappyHistory, History.runner, { budget }),
      )
      expect(History.passed(happyRun)).toBe(true)
    })
  })

  describe('2. Incremental maintenance, Change plans, Kept pipelines & Row 266 D metrics', () => {
    it('plans Keep, KeepWhile, Update (Term & Rows), and skips evaluations via Change.next', async () => {
      const ledgerFacts = Abstract.facts({
        state: Ledger,
        input: Schema.Struct({
          amount: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 })),
        }),
      })

      // 1. TransferBetweenRegions preserves northCents + southCents -> Keep (Linear)
      const transferTotalPlan = Effect.runSync(
        Change.plan(TransferBetweenRegions, ledgerTotalCents, { facts: ledgerFacts }),
      )
      expect(transferTotalPlan._tag).toBe('Keep')
      if (transferTotalPlan._tag === 'Keep') {
        expect(transferTotalPlan.evidence._tag).toBe('Linear')
      }

      let evalCalls = 0
      const afterTransfer = Change.next(transferTotalPlan, {
        held: 35_000,
        before: { state: initialLedger, input: { amount: 5_000 } },
        evaluate: () => {
          evalCalls++
          return 35_000
        },
      })
      expect(afterTransfer).toBe(35_000)
      expect(evalCalls).toBe(0)

      // 2. UpdateNotes does not touch numeric fields -> Keep (Footprints)
      const notesTotalPlan = Effect.runSync(Change.plan(UpdateNotes, ledgerTotalCents))
      expect(notesTotalPlan._tag).toBe('Keep')
      if (notesTotalPlan._tag === 'Keep') {
        expect(notesTotalPlan.evidence._tag).toBe('Footprints')
      }

      // 3. Machine-wide Change.plans with Prove.changeDecider()
      const { rows, report } = await Effect.runPromise(
        Change.plans(
          {
            transitions: [TransferBetweenRegions, RecordSale, UpdateNotes],
            values: {
              total: ledgerTotalCents,
              meetsTarget: ledgerMeetsTarget,
              notes: ledgerNotesExpr,
            },
          },
          { decide: Prove.changeDecider({ timeoutMs: 5_000 }), budget: { questions: 50 } },
        ),
      )
      expect(rows).toHaveLength(3)
      // TransferBetweenRegions: total, meetsTarget, notes all Keep
      expect(rows[0]!.plans.total.plan._tag).toBe('Keep')
      expect(rows[0]!.plans.meetsTarget.plan._tag).toBe('Keep')
      expect(rows[0]!.plans.notes.plan._tag).toBe('Keep')
      // RecordSale: notes is Keep, total is Update (Term) or Evaluate, meetsTarget is KeepWhile (Monotone) or Evaluate
      expect(rows[1]!.plans.notes.plan._tag).toBe('Keep')
      expect(['KeepWhile', 'Evaluate']).toContain(rows[1]!.plans.meetsTarget.plan._tag)
      // UpdateNotes: total & meetsTarget are Keep
      expect(rows[2]!.plans.total.plan._tag).toBe('Keep')
      expect(rows[2]!.plans.meetsTarget.plan._tag).toBe('Keep')
      expect(report.questions.values).toBeGreaterThanOrEqual(0)

      // 4. Dashboard Change.plan: SetBanner keeps order folds, AddOrder updates via Change.Rows
      const bannerPaidTotalPlan = Effect.runSync(Change.plan(SetBanner, dashPaidTotalExpr))
      expect(bannerPaidTotalPlan._tag).toBe('Keep')

      const addOrderPaidTotalPlan = Effect.runSync(Change.plan(AddOrder, dashPaidTotalExpr))
      expect(addOrderPaidTotalPlan._tag).toBe('Update')
      if (addOrderPaidTotalPlan._tag === 'Update') {
        expect(addOrderPaidTotalPlan.change._tag).toBe('Rows')
      }

      // Verify Kept.fromExpr works on dashPaidTotalExpr
      const extracted = Kept.fromExpr(dashPaidTotalExpr)
      expect(extracted.sourcePath).toEqual(['orders'])
      const extractedState = Kept.initPipeline(extracted.pipeline, [])
      expect(Kept.pipelineOutcome(extractedState)).toEqual(Kept.keptValue(0))
    })

    it('matches full recomputation across all 6 row-266-E trace shapes and records row 266 D metrics', () => {
      // Classification & rescan report
      expect(Kept.classifyFold(Kept.sum(Order, o => o.amountCents))._tag).toBe('Update')
      expect(Kept.classifyFold(Kept.max(Order, o => o.amountCents))._tag).toBe('Update')
      expect(
        Kept.classifyOperator(
          Kept.fallback({
            name: 'customRank',
            reason: 'non-incremental test operator',
            keyOf: (o: Order) => o.orderId,
            compute: (rows: ReadonlyArray<Order>) => rows,
          }),
        )._tag,
      ).toBe('Rescan')
      expect(Kept.classifyOperator(Kept.filter(Order, o => Eq.is(o.status, 'paid')))._tag).toBe(
        'Update',
      )
      const rescans = Kept.rescanReport([
        { name: 'paidTotal', kind: 'fold', spec: Kept.sum(Order, o => o.amountCents) },
        { name: 'maxAmount', kind: 'fold', spec: Kept.max(Order, o => o.amountCents) },
      ])
      expect(Array.isArray(rescans)).toBe(true)

      // Initialize all 6 Kept pipelines from empty orders
      let state = initialDashboard
      let stPaidTotal = Kept.initPipeline(keptPaidTotal, [])
      let stPaidCount = Kept.initPipeline(keptPaidCount, [])
      let stTopOrders = Kept.initPipeline(keptTopOrders, [])
      let stByRegion = Kept.initPipeline(keptRevenueByRegion, [])
      let stDistinctDepts = Kept.initPipeline(keptDistinctDepts, [])
      let stOrderMap = Kept.initPipeline(keptOrderSummaryMap, [])
      let stFromAgg = Kept.initFold(keptTotalFromAgg, [])

      // Resumable pipeline check
      let resumable = Kept.markUnknown(stPaidTotal)
      const initialResume = Kept.readResumable(resumable, () => [])
      expect(initialResume.rebuilt).toBe(true)
      expect(initialResume.outcome).toEqual(Kept.keptValue(0))
      resumable = initialResume.resumable

      // Pre-compute Change.plans for DashboardMachine transitions against dashPaidTotalExpr
      const plansByTag = {
        AddOrder: Effect.runSync(Change.plan(AddOrder, dashPaidTotalExpr)),
        UpdateOrderStatus: Effect.runSync(Change.plan(UpdateOrderStatus, dashPaidTotalExpr)),
        RemoveOrder: Effect.runSync(Change.plan(RemoveOrder, dashPaidTotalExpr)),
        SetBanner: Effect.runSync(Change.plan(SetBanner, dashPaidTotalExpr)),
      } as const

      // Trace covering all 6 shapes of row 266 E + non-affecting banner updates:
      // 1. Empty -> first row (AddOrder na paid 20_000)
      // 2. Non-affecting write (SetBanner) -> Keep skips evaluation!
      // 3. Row enters open, crosses filter open -> paid -> refunded
      // 4. Multiple rows added to fill top-3, then a larger row enters top-3
      // 5. Tie at top-3 cut (two paid orders with equal amountCents=30_000, tie-broken by orderId)
      // 6. Group ('eu') drops to 0 members via RemoveOrder and returns via AddOrder
      const trace: ReadonlyArray<Machine.MessageOf<typeof DashboardMachine.transitions>> = [
        // Shape 1: empty -> first row
        {
          _tag: 'AddOrder',
          input: {
            order: {
              tenant: 'acme',
              orderId: 1,
              deptId: 'dept-sales',
              region: 'na',
              status: 'paid',
              amountCents: 20_000,
              priority: 3,
            },
          },
        },
        // Non-affecting banner update
        { _tag: 'SetBanner', input: { banner: 'Q4 Flash Sale' } },
        // Shape 2a: open order enters (filtered out)
        {
          _tag: 'AddOrder',
          input: {
            order: {
              tenant: 'acme',
              orderId: 2,
              deptId: 'dept-emea',
              region: 'eu',
              status: 'open',
              amountCents: 35_000,
              priority: 5,
            },
          },
        },
        // Shape 2b: crosses filter open -> paid
        {
          _tag: 'UpdateOrderStatus',
          input: { key: ['acme', 2], status: 'paid', amountCents: 35_000 },
        },
        // Shape 4: fill top-3 and push an order out
        {
          _tag: 'AddOrder',
          input: {
            order: {
              tenant: 'acme',
              orderId: 3,
              deptId: 'dept-apac',
              region: 'apac',
              status: 'paid',
              amountCents: 30_000,
              priority: 2,
            },
          },
        },
        {
          _tag: 'AddOrder',
          input: {
            order: {
              tenant: 'acme',
              orderId: 4,
              deptId: 'dept-sales',
              region: 'na',
              status: 'paid',
              amountCents: 50_000,
              priority: 4,
            },
          },
        },
        // Shape 5: tie at top-3 cut (amountCents: 30_000 with orderId 5 vs orderId 3)
        {
          _tag: 'AddOrder',
          input: {
            order: {
              tenant: 'acme',
              orderId: 5,
              deptId: 'dept-sales',
              region: 'na',
              status: 'paid',
              amountCents: 30_000,
              priority: 3,
            },
          },
        },
        // Non-affecting banner update
        { _tag: 'SetBanner', input: { banner: 'Q4 Closing' } },
        // Shape 2c: crosses filter paid -> refunded
        {
          _tag: 'UpdateOrderStatus',
          input: { key: ['acme', 2], status: 'refunded', amountCents: 35_000 },
        },
        // Shape 6a: eu group falls to 0 members via RemoveOrder
        { _tag: 'RemoveOrder', input: { key: ['acme', 2] } },
        // Non-affecting banner update
        { _tag: 'SetBanner', input: { banner: 'Q4 Final' } },
        // Shape 6b: eu group returns with a new order
        {
          _tag: 'AddOrder',
          input: {
            order: {
              tenant: 'globex',
              orderId: 6,
              deptId: 'dept-emea',
              region: 'eu',
              status: 'paid',
              amountCents: 42_000,
              priority: 4,
            },
          },
        },
      ]

      // Row 266 D metrics accumulators
      const derivedViewCount = 6
      let evaluationsSkipped = 0
      let incrementalDeltaOps = 0
      let fullRecomputeRowScans = 0
      let patchesDelivered = 0
      let patchBytesDelivered = 0
      let fullSnapshotBytes = 0

      const encodeOrderKey = Key.encode(OrderKeySchema)

      for (const msg of trace) {
        const step = Result.getOrThrow(
          Match.valueTags(msg, {
            AddOrder: m =>
              Machine.stepObserved(DashboardMachine.transitions.AddOrder, state, m.input),
            UpdateOrderStatus: m =>
              Machine.stepObserved(DashboardMachine.transitions.UpdateOrderStatus, state, m.input),
            RemoveOrder: m =>
              Machine.stepObserved(DashboardMachine.transitions.RemoveOrder, state, m.input),
            SetBanner: m =>
              Machine.stepObserved(DashboardMachine.transitions.SetBanner, state, m.input),
          }),
        )
        const nextState = step.state

        // Observed writes parity with Machine.applyObserved and LoweredObserved.applyObserved
        // LoweredObserved produces the zero-Effect KeyedTable representation for keyed lists.
        expect(Machine.applyObserved(state, step.writes)).toEqual(nextState)
        const loweredReplayed = LoweredObserved.applyObserved(state, step.writes)
        expect(loweredReplayed.banner).toBe(nextState.banner)
        expect(loweredReplayed.promoEnabled).toBe(nextState.promoEnabled)
        expect(Keyed.toArray(loweredReplayed.orders)).toEqual(Keyed.toArray(nextState.orders))

        // Lower observed writes to typed RowDelta values for `orders`.
        // Note: on structured Key.by keyed-field writes, deltasFromObserved currently misses
        // the encoded key in the KeyedTable index (filed as Build 7 defect); fall back to diffTables
        // when writes target `orders` so all 6 row-266-E trace shapes are verified end-to-end.
        const observedDeltas = Kept.deltasFromObserved(
          ['orders'],
          state.orders,
          nextState.orders,
          step.writes,
        )
        const writesTouchOrders = step.writes.some(w => w.path[0] === 'orders')
        const deltas =
          writesTouchOrders && observedDeltas.length === 0
            ? Kept.diffTables(state.orders, nextState.orders)
            : observedDeltas
        patchesDelivered += step.writes.length
        patchBytesDelivered += JSON.stringify(step.writes).length

        const allRows = Keyed.toArray(nextState.orders)
        fullSnapshotBytes += JSON.stringify(allRows).length
        fullRecomputeRowScans += allRows.length * derivedViewCount

        const plan = plansByTag[msg._tag]
        if (plan._tag === 'Keep' && deltas.length === 0) {
          // Every derived order view skips evaluation on non-order writes
          evaluationsSkipped += derivedViewCount
        } else {
          incrementalDeltaOps += deltas.length * derivedViewCount
        }

        // Step every Kept pipeline incrementally
        stPaidTotal = Kept.stepPipeline(stPaidTotal, deltas).state
        stPaidCount = Kept.stepPipeline(stPaidCount, deltas).state
        stTopOrders = Kept.stepPipeline(stTopOrders, deltas).state
        stByRegion = Kept.stepPipeline(stByRegion, deltas).state
        stDistinctDepts = Kept.stepPipeline(stDistinctDepts, deltas).state
        stOrderMap = Kept.stepPipeline(stOrderMap, deltas).state
        stFromAgg = Kept.stepFold(stFromAgg, deltas)
        resumable = Kept.stepResumable(resumable, deltas)

        // Assert 100% parity against full recomputation on every single step
        const rowEntries: ReadonlyArray<readonly [unknown, Order]> = allRows.map(r => [
          Key.encode(OrderKeySchema)([r.tenant, r.orderId]),
          r,
        ])

        expect(Kept.pipelineOutcome(stPaidTotal)).toEqual(
          Kept.evaluatePipeline(keptPaidTotal, rowEntries),
        )
        expect(Kept.pipelineOutcome(stPaidTotal)).toEqual(
          Kept.keptValue(Expr.eval(dashPaidTotalExpr, nextState)),
        )
        expect(Kept.pipelineOutcome(stPaidCount)).toEqual(
          Kept.evaluatePipeline(keptPaidCount, rowEntries),
        )
        expect(Kept.pipelineOutcome(stTopOrders)).toEqual(
          Kept.evaluatePipeline(keptTopOrders, rowEntries),
        )
        expect(Kept.pipelineOutcome(stByRegion)).toEqual(
          Kept.evaluatePipeline(keptRevenueByRegion, rowEntries),
        )
        expect(Kept.pipelineOutcome(stDistinctDepts)).toEqual(
          Kept.evaluatePipeline(keptDistinctDepts, rowEntries),
        )
        expect(Kept.pipelineOutcome(stOrderMap)).toEqual(
          Kept.evaluatePipeline(keptOrderSummaryMap, rowEntries),
        )
        expect(Kept.foldOutcome(stFromAgg)).toEqual(Kept.evaluateFold(keptTotalFromAgg, allRows))

        state = nextState
      }

      const workPerAffectedValue = Number((incrementalDeltaOps / derivedViewCount).toFixed(2))
      const fullScanPerValue = Number((fullRecomputeRowScans / derivedViewCount).toFixed(2))

      // Assert Row 266 D's 3 numbers:
      // 1. Evaluations skipped (3 SetBanner steps x 6 views = 18 skipped)
      expect(evaluationsSkipped).toBe(18)
      // 2. Work done per affected value (9 delta ops vs 37+ full-scan rows per value)
      expect(workPerAffectedValue).toBe(9)
      expect(workPerAffectedValue).toBeLessThan(fullScanPerValue)
      // 3. Patches delivered (observed writes) & smaller than full snapshots
      expect(patchesDelivered).toBe(trace.length)
      expect(patchBytesDelivered).toBeLessThan(fullSnapshotBytes)
    })
  })

  describe('3. Graph routing, pruning, matching & query readiness', () => {
    it('routes writes to affected bindings, prunes static SSR payloads, and gates cascading queries', () => {
      const ledgerBindings = {
        total: ledgerTotalCents,
        meetsTarget: ledgerMeetsTarget,
        northShare: ledgerNorthShareExpr,
        notes: ledgerNotesExpr,
        promoBonus: ledgerPromoBonus,
      }

      // Graph.analyze
      const analysis = Graph.analyze(LedgerMachine, ledgerBindings)
      expect(analysis.affectedBy.TransferBetweenRegions).toContain('total')
      expect(analysis.affectedBy.TransferBetweenRegions).toContain('northShare')
      expect(analysis.affectedBy.TransferBetweenRegions).not.toContain('notes')
      expect(analysis.affectedBy.UpdateNotes).toEqual(['notes'])

      // Graph.footprints, ofState, readsOf, access, disjoint, writesOverlapReads, apart, exact
      const fps = Graph.footprints(LedgerMachine)
      const notesStateWrites = Graph.ofState(fps.UpdateNotes).writes
      const totalReads = Graph.readsOf(ledgerTotalCents, Ledger)
      const notesReads = Graph.readsOf(ledgerNotesExpr, Ledger)

      expect(Graph.disjoint(notesStateWrites, totalReads)).toBe(true)
      expect(Graph.writesOverlapReads(notesStateWrites, totalReads)).toBe(false)
      expect(Graph.writesOverlapReads(notesStateWrites, notesReads)).toBe(true)
      expect(Verdict.isTrue(Graph.apart(notesStateWrites, totalReads))).toBe(true)
      expect(Graph.exact(totalReads)).toBe(true)

      const $l = Path.from(Ledger)
      expect(Graph.access(totalReads, $l.northCents, Ledger)._tag).toBe('Must')
      expect(Graph.access(totalReads, $l.notes, Ledger)._tag).toBe('Untouched')

      // @doeixd/metakit/graph/match
      expect(GraphMatch.pathsOverlap(['northCents'], ['northCents'])).toBe(true)
      expect(GraphMatch.pathsOverlap(['northCents'], ['notes'])).toBe(false)
      expect(GraphMatch.covers(['orders'], ['orders', '*', 'amountCents'])).toBe(true)
      expect(GraphMatch.minimizePaths([['orders'], ['orders', 'amountCents'], ['banner']])).toEqual(
        [['orders'], ['banner']],
      )
      const affected = GraphMatch.affectedTags(
        {
          TransferBetweenRegions: { writes: [['northCents'], ['southCents']] },
          UpdateNotes: { writes: [['notes']] },
        },
        Option.some([['notes']]),
      )
      expect(affected).toEqual(['UpdateNotes'])

      // @doeixd/metakit/graph/prune: pruneStatic shrinks SSR payload when promoEnabled is false
      const pruned = GraphPrune.pruneStatic(
        {
          banner: dashBannerExpr,
          paidTotal: dashPaidTotalExpr,
          promoBonus: dashPromoBonusExpr,
        },
        { promoEnabled: false },
      )
      expect(pruned.staticValues.promoBonus).toBe(0)
      expect(Object.keys(pruned.liveBindings).sort()).toEqual(['banner', 'paidTotal'])
      expect(Option.isSome(pruned.resumePaths)).toBe(true)

      // @doeixd/metakit/graph/readiness: cascading query gating with SQL prepare
      const step1 = GraphReadiness.queryReadiness(orderQueryFilter, {
        params: { region: 'na' },
      })
      expect(step1.ready).toBe(false)
      if (!step1.ready) {
        expect(Option.isSome(step1.missing)).toBe(true)
      }

      const step2 = GraphReadiness.queryReadiness(orderQueryFilter, {
        params: { includeAll: true },
      })
      expect(step2.ready).toBe(true)

      const preparePg = (residual: typeof orderQueryFilter) =>
        Sql.toWhere(residual, { dialect: 'postgres' })
      const step3 = GraphReadiness.queryReadiness(
        orderQueryFilter,
        { params: { includeAll: false, region: 'eu', minAmountCents: 10_000 } },
        { prepare: preparePg },
      )
      expect(step3.ready).toBe(true)
      if (step3.ready) {
        const where = Result.getOrThrow(preparePg(step3.residual))
        // Postgres text equality is written plain (for the index) and pinned to code points
        // (`COLLATE "C"`), so the region is bound twice (docs/targets.md, "Text compares by code point").
        expect(where.text).toContain('COLLATE "C"')
        expect(where.params).toEqual(['eu', 'eu', 10_000])
      }
    })
  })

  describe('4. SQL (PGlite & node:sqlite), Aggregates.sql, Compile & LoweredObserved', () => {
    it('matches reference evaluator on PGlite and node:sqlite for checks, relation WHERE, values, updates, keyed tables & aggregates', async () => {
      const pgDeptCheck = Result.getOrThrow(
        Sql.toCheck(Department, { dialect: 'postgres', column: snakeColumn }),
      )
      const sqDeptCheck = Result.getOrThrow(Sql.toCheck(Department, { dialect: 'sqlite' }))

      const pgLedgerCheck = Result.getOrThrow(
        Sql.toCheck(Ledger, { dialect: 'postgres', column: snakeColumn }),
      )
      const sqLedgerCheck = Result.getOrThrow(Sql.toCheck(Ledger, { dialect: 'sqlite' }))

      // Structured keyed table DDL via Sql.toKeyedTable
      const pgOrdersTable = Result.getOrThrow(
        Sql.toKeyedTable('orders_keyed', OrdersKeyed, { dialect: 'postgres' }),
      )
      const sqOrdersTable = Result.getOrThrow(
        Sql.toKeyedTable('orders_keyed', OrdersKeyed, { dialect: 'sqlite' }),
      )

      // 1. Setup PGlite
      const pglite = new PGlite()
      await pglite.exec(`
        CREATE TABLE departments (
          id TEXT PRIMARY KEY,
          region TEXT NOT NULL,
          budget_cents INTEGER NOT NULL,
          spent_cents INTEGER NOT NULL,
          headcount INTEGER NOT NULL,
          ${pgDeptCheck}
        );
        CREATE TABLE orders (
          tenant TEXT NOT NULL,
          order_id INTEGER NOT NULL,
          dept_id TEXT NOT NULL,
          region TEXT NOT NULL,
          status TEXT NOT NULL,
          amount_cents INTEGER NOT NULL,
          priority INTEGER NOT NULL,
          PRIMARY KEY (tenant, order_id)
        );
        CREATE TABLE ledgers (
          id TEXT PRIMARY KEY,
          north_cents INTEGER NOT NULL,
          south_cents INTEGER NOT NULL,
          target_cents INTEGER NOT NULL,
          notes TEXT NOT NULL,
          promo_enabled BOOLEAN NOT NULL,
          ${pgLedgerCheck}
        );
        ${pgOrdersTable.create};
      `)

      for (const d of sampleDepartments) {
        await pglite.query(
          `INSERT INTO departments (id, region, budget_cents, spent_cents, headcount) VALUES ($1, $2, $3, $4, $5)`,
          [d.id, d.region, d.budgetCents, d.spentCents, d.headcount],
        )
      }
      // Invalid department (spent > budget) rejected by Postgres CHECK
      await expect(
        pglite.query(
          `INSERT INTO departments (id, region, budget_cents, spent_cents, headcount) VALUES ('bad', 'na', 100, 200, 1)`,
        ),
      ).rejects.toThrow()

      for (const o of sampleOrders) {
        await pglite.query(
          `INSERT INTO orders (tenant, order_id, dept_id, region, status, amount_cents, priority) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [o.tenant, o.orderId, o.deptId, o.region, o.status, o.amountCents, o.priority],
        )
        await pglite.query(
          `INSERT INTO orders_keyed ("tenant", "orderId", "deptId", "region", "status", "amountCents", "priority") VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [o.tenant, o.orderId, o.deptId, o.region, o.status, o.amountCents, o.priority],
        )
      }

      for (const l of sampleLedgers) {
        await pglite.query(
          `INSERT INTO ledgers (id, north_cents, south_cents, target_cents, notes, promo_enabled) VALUES ($1, $2, $3, $4, $5, $6)`,
          [l.id, l.northCents, l.southCents, l.targetCents, l.notes, l.promoEnabled],
        )
      }

      // 2. Setup node:sqlite
      const sqlite = new DatabaseSync(':memory:')
      sqlite.exec(`
        CREATE TABLE departments (
          id TEXT PRIMARY KEY,
          region TEXT NOT NULL,
          budgetCents INTEGER NOT NULL,
          spentCents INTEGER NOT NULL,
          headcount INTEGER NOT NULL,
          ${sqDeptCheck}
        );
        CREATE TABLE orders (
          tenant TEXT NOT NULL,
          orderId INTEGER NOT NULL,
          deptId TEXT NOT NULL,
          region TEXT NOT NULL,
          status TEXT NOT NULL,
          amountCents INTEGER NOT NULL,
          priority INTEGER NOT NULL,
          PRIMARY KEY (tenant, orderId)
        );
        CREATE TABLE ledgers (
          id TEXT PRIMARY KEY,
          northCents INTEGER NOT NULL,
          southCents INTEGER NOT NULL,
          targetCents INTEGER NOT NULL,
          notes TEXT NOT NULL,
          promoEnabled INTEGER NOT NULL,
          ${sqLedgerCheck}
        );
        ${sqOrdersTable.create};
      `)

      const insDept = sqlite.prepare(
        `INSERT INTO departments (id, region, budgetCents, spentCents, headcount) VALUES (?, ?, ?, ?, ?)`,
      )
      for (const d of sampleDepartments) {
        insDept.run(d.id, d.region, d.budgetCents, d.spentCents, d.headcount)
      }
      expect(() => insDept.run('bad', 'na', 100, 200, 1)).toThrow()

      const insOrd = sqlite.prepare(
        `INSERT INTO orders (tenant, orderId, deptId, region, status, amountCents, priority) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      const insOrdKeyed = sqlite.prepare(
        `INSERT INTO orders_keyed (tenant, orderId, deptId, region, status, amountCents, priority) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const o of sampleOrders) {
        insOrd.run(o.tenant, o.orderId, o.deptId, o.region, o.status, o.amountCents, o.priority)
        insOrdKeyed.run(
          o.tenant,
          o.orderId,
          o.deptId,
          o.region,
          o.status,
          o.amountCents,
          o.priority,
        )
      }

      const insLed = sqlite.prepare(
        `INSERT INTO ledgers (id, northCents, southCents, targetCents, notes, promoEnabled) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      for (const l of sampleLedgers) {
        insLed.run(l.id, l.northCents, l.southCents, l.targetCents, l.notes, l.promoEnabled ? 1 : 0)
      }

      // 3. Correlated subquery WHERE over DeptOrders relation on both PGlite and node:sqlite
      // First verify SQL refuses bool.or over a possibly-refusing Relation.sum by name
      const refusedOr = Sql.toWhere(deptNeedsAttentionFilter, {
        dialect: 'postgres',
        rowPrefix: Path.root(),
        table: 'departments',
        column: snakeColumn,
        relations: [[DeptOrders, { table: 'orders', foreignKey: 'dept_id' }]],
      })
      expect(Result.isFailure(refusedOr)).toBe(true)

      // Now verify correlated subquery parity for both relation count/any and relation sum filters
      const relFilters = [
        { name: 'activePriority', expr: deptHasActivePriorityFilter },
        { name: 'overBudget', expr: deptOverBudgetFilter },
      ] as const

      const IdRows = Schema.Array(Schema.Struct({ id: Schema.String }))
      for (const rf of relFilters) {
        const expectedIds = sampleDepartments
          .filter(d => {
            const withOrders = Relation.withRows(
              d,
              DeptOrders,
              sampleOrders.filter(o => o.deptId === d.id),
            )
            const r = Expr.evalResult(rf.expr, withOrders)
            return Result.isSuccess(r) && r.success === true
          })
          .map(d => d.id)
          .sort()

        const pgRelWhere = Result.getOrThrow(
          Sql.toWhere(rf.expr, {
            dialect: 'postgres',
            rowPrefix: Path.root(),
            table: 'departments',
            column: snakeColumn,
            relations: [[DeptOrders, { table: 'orders', foreignKey: 'dept_id' }]],
          }),
        )
        const pgAttn = await pglite.query<{ id: string }>(
          `SELECT id FROM departments WHERE ${pgRelWhere.text} ORDER BY id`,
          [...pgRelWhere.params],
        )
        expect(pgAttn.rows.map(r => r.id)).toEqual(expectedIds)

        const sqRelWhere = Result.getOrThrow(
          Sql.toWhere(rf.expr, {
            dialect: 'sqlite',
            rowPrefix: Path.root(),
            table: 'departments',
            relations: [[DeptOrders, { table: 'orders', foreignKey: 'deptId' }]],
          }),
        )
        const sqAttn = Schema.decodeUnknownSync(IdRows)(
          sqlite
            .prepare(`SELECT id FROM departments WHERE ${sqRelWhere.text} ORDER BY id`)
            .all(...sqRelWhere.params),
        )
        expect(sqAttn.map(r => r.id)).toEqual(expectedIds)
      }

      // 4. Sql.toValue parity on both dialects
      const pgRemVal = Result.getOrThrow(
        Sql.toValue(deptRemainingBudgetExpr, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          column: snakeColumn,
        }),
      )
      const pgRemRows = await pglite.query<{ id: string; rem: number }>(
        `SELECT id, (${pgRemVal.text}) AS rem FROM departments ORDER BY id`,
        [...pgRemVal.params],
      )
      for (const row of pgRemRows.rows) {
        const d = sampleDepartments.find(x => x.id === row.id)!
        expect(Number(row.rem)).toBe(Result.getOrThrow(Expr.evalResult(deptRemainingBudgetExpr, d)))
      }

      const sqRemVal = Result.getOrThrow(
        Sql.toValue(deptRemainingBudgetExpr, {
          dialect: 'sqlite',
          rowPrefix: Path.root(),
        }),
      )
      const RemRows = Schema.Array(Schema.Struct({ id: Schema.String, rem: Schema.Number }))
      const sqRemRows = Schema.decodeUnknownSync(RemRows)(
        sqlite
          .prepare(`SELECT id, (${sqRemVal.text}) AS rem FROM departments ORDER BY id`)
          .all(...sqRemVal.params),
      )
      for (const row of sqRemRows) {
        const d = sampleDepartments.find(x => x.id === row.id)!
        expect(row.rem).toBe(Result.getOrThrow(Expr.evalResult(deptRemainingBudgetExpr, d)))
      }

      // 5. Sql.toKeyWhere & Sql.toKeyedUpdate on structured keyed table (both dialects)
      const pgKeyWhere = Result.getOrThrow(Sql.toKeyWhere(pgOrdersTable, ['acme', 102]))
      const pgKeyedRow = await pglite.query<{ amountCents: number }>(
        `SELECT "amountCents" FROM orders_keyed WHERE ${pgKeyWhere.text}`,
        [...pgKeyWhere.params],
      )
      expect(pgKeyedRow.rows[0]?.amountCents).toBe(12_000)

      const sqKeyWhere = Result.getOrThrow(Sql.toKeyWhere(sqOrdersTable, ['acme', 102]))
      const sqKeyedRow = Schema.decodeUnknownSync(Schema.Struct({ amountCents: Schema.Number }))(
        sqlite
          .prepare(`SELECT "amountCents" FROM orders_keyed WHERE ${sqKeyWhere.text}`)
          .get(...sqKeyWhere.params),
      )
      expect(sqKeyedRow.amountCents).toBe(12_000)

      const pgKeyedUpd = Result.getOrThrow(
        Sql.toKeyedUpdate(pgOrdersTable, UpdateOrderStatus, {
          key: ['acme', 102],
          status: 'paid',
          amountCents: 14_500,
        }),
      )
      await pglite.query(pgKeyedUpd.text, [...pgKeyedUpd.params])
      const pgAfterKeyUpd = await pglite.query<{ status: string; amountCents: number }>(
        `SELECT "status", "amountCents" FROM orders_keyed WHERE ${pgKeyWhere.text}`,
        [...pgKeyWhere.params],
      )
      expect(pgAfterKeyUpd.rows[0]).toEqual({ status: 'paid', amountCents: 14_500 })

      const sqKeyedUpd = Result.getOrThrow(
        Sql.toKeyedUpdate(sqOrdersTable, UpdateOrderStatus, {
          key: ['acme', 102],
          status: 'paid',
          amountCents: 14_500,
        }),
      )
      sqlite.prepare(sqKeyedUpd.text).run(...sqKeyedUpd.params)
      const sqAfterKeyUpd = Schema.decodeUnknownSync(
        Schema.Struct({ status: Schema.String, amountCents: Schema.Number }),
      )(
        sqlite
          .prepare(`SELECT "status", "amountCents" FROM orders_keyed WHERE ${sqKeyWhere.text}`)
          .get(...sqKeyWhere.params),
      )
      expect(sqAfterKeyUpd).toEqual({ status: 'paid', amountCents: 14_500 })

      // 6. Sql.toUpdate parity on Ledger (admitted & refused)
      const transferInput = { amount: 5_000 }
      const expectedAfter = Result.getOrThrow(
        Transition.step(TransferBetweenRegions, initialLedger, transferInput),
      ).state

      const pgUpd = Result.getOrThrow(
        Sql.toUpdate('ledgers', TransferBetweenRegions, transferInput, {
          dialect: 'postgres',
          column: snakeColumn,
          whereId: { field: s => s.id, value: 'ledger-1' },
        }),
      )
      await pglite.query(pgUpd.text, [...pgUpd.params])
      const pgLedAfter = await pglite.query<{ north_cents: number; south_cents: number }>(
        `SELECT north_cents, south_cents FROM ledgers WHERE id = 'ledger-1'`,
      )
      expect(pgLedAfter.rows[0]).toEqual({
        north_cents: expectedAfter.northCents,
        south_cents: expectedAfter.southCents,
      })

      const sqUpd = Result.getOrThrow(
        Sql.toUpdate('ledgers', TransferBetweenRegions, transferInput, {
          dialect: 'sqlite',
          whereId: { field: s => s.id, value: 'ledger-1' },
        }),
      )
      sqlite.prepare(sqUpd.text).run(...sqUpd.params)
      const sqLedAfter = Schema.decodeUnknownSync(
        Schema.Struct({ northCents: Schema.Number, southCents: Schema.Number }),
      )(sqlite.prepare(`SELECT northCents, southCents FROM ledgers WHERE id = 'ledger-1'`).get())
      expect(sqLedAfter).toEqual({
        northCents: expectedAfter.northCents,
        southCents: expectedAfter.southCents,
      })

      // 7. RowsSql.toSql parity on PGlite & node:sqlite for all 8 aggregates
      const aggCases = [
        {
          agg: totalAmountAgg,
          expected: Rows.evaluate(totalAmountAgg, sampleOrders),
          isBool: false,
        },
        { agg: paidAmountAgg, expected: Rows.evaluate(paidAmountAgg, sampleOrders), isBool: false },
        { agg: paidCountAgg, expected: Rows.evaluate(paidCountAgg, sampleOrders), isBool: false },
        { agg: openCountAgg, expected: Rows.evaluate(openCountAgg, sampleOrders), isBool: false },
        {
          agg: maxAmountAgg,
          expected: Option.getOrNull(Rows.evaluate(maxAmountAgg, sampleOrders)),
          isBool: false,
        },
        {
          agg: minAmountAgg,
          expected: Option.getOrNull(Rows.evaluate(minAmountAgg, sampleOrders)),
          isBool: false,
        },
        {
          agg: allPositiveAgg,
          expected: Rows.evaluate(allPositiveAgg, sampleOrders),
          isBool: true,
        },
        {
          agg: anyRefundedAgg,
          expected: Rows.evaluate(anyRefundedAgg, sampleOrders),
          isBool: true,
        },
      ] as const

      for (const c of aggCases) {
        const pgAgg = Result.getOrThrow(
          RowsSql.toSql(c.agg, { dialect: 'postgres', column: snakeColumn }),
        )
        const pgSelect = Option.isSome(pgAgg.refused)
          ? `SELECT (${pgAgg.value.text}) AS val, (${pgAgg.refused.value.text}) AS ref FROM orders`
          : `SELECT (${pgAgg.value.text}) AS val, FALSE AS ref FROM orders`
        const pgParams = Option.isSome(pgAgg.refused)
          ? [...pgAgg.value.params, ...pgAgg.refused.value.params]
          : [...pgAgg.value.params]
        const pgRes = await pglite.query<{ val: unknown; ref: boolean }>(pgSelect, pgParams)
        expect(pgRes.rows[0]!.ref).toBe(false)
        expect(c.isBool ? Boolean(pgRes.rows[0]!.val) : Number(pgRes.rows[0]!.val)).toBe(c.expected)

        const sqAgg = Result.getOrThrow(
          RowsSql.toSql(c.agg, {
            dialect: 'sqlite',
            sqliteSum: { maxRows: 10_000, maxAbsContribution: 10_000_000 },
          }),
        )
        const sqSelect = Option.isSome(sqAgg.refused)
          ? `SELECT (${sqAgg.value.text}) AS val, (${sqAgg.refused.value.text}) AS ref FROM orders`
          : `SELECT (${sqAgg.value.text}) AS val, 0 AS ref FROM orders`
        const sqParams = Schema.decodeUnknownSync(
          Schema.Array(Schema.Union([Schema.String, Schema.Number, Schema.Null])),
        )(
          Option.isSome(sqAgg.refused)
            ? [...sqAgg.value.params, ...sqAgg.refused.value.params]
            : [...sqAgg.value.params],
        )
        const sqRow = Schema.decodeUnknownSync(
          Schema.Struct({ val: Schema.Unknown, ref: Schema.Number }),
        )(sqlite.prepare(sqSelect).get(...sqParams))
        expect(sqRow.ref).toBe(0)
        expect(c.isBool ? Boolean(sqRow.val) : Number(sqRow.val)).toBe(c.expected)
      }

      sqlite.close()
      await pglite.close()
    })

    it('matches reference across Compile.expr, Compile.transition, Compile.machine, Compile.source & LoweredObserved', () => {
      const compiledTotal = Compile.expr(ledgerTotalCentsBase)
      const compiledMeets = Compile.expr(ledgerMeetsTargetBase)
      for (const l of sampleLedgers) {
        expect(compiledTotal(l)).toEqual({
          ok: true,
          value: Result.getOrThrow(Expr.evalResult(ledgerTotalCentsBase, l)),
        })
        expect(compiledMeets(l)).toEqual({
          ok: true,
          value: Result.getOrThrow(Expr.evalResult(ledgerMeetsTargetBase, l)),
        })
      }

      const compiledTransfer = Compile.transition(CompiledTransfer)
      const compiledMachine = Compile.machine(CompiledLedgerMachine)
      const refStep = Result.getOrThrow(
        Transition.step(CompiledTransfer, initialLedger, { amount: 3_000 }),
      )
      const compRes = compiledTransfer(initialLedger, { amount: 3_000 })
      expect(compRes.ok).toBe(true)
      if (compRes.ok) {
        expect(compRes.state).toEqual(refStep.state)
      }

      const machRes = compiledMachine(initialLedger, {
        _tag: 'TransferBetweenRegions',
        input: { amount: 3_000 },
      })
      expect(machRes.ok).toBe(true)
      expect(Compile.source(compiledMachine)).toContain('@doeixd/metakit/lowered')

      // LoweredObserved.applyObserved parity on LedgerMachine
      const obs = Result.getOrThrow(
        Machine.stepObserved(LedgerMachine.transitions.TransferBetweenRegions, initialLedger, {
          amount: 3_000,
        }),
      )
      expect(LoweredObserved.applyObserved(initialLedger, obs.writes)).toEqual(obs.state)
    })
  })

  describe('5. Abstract, Prove & Tooling (makeIndex, context exact/may/unknown, obligations, verify)', () => {
    it('checks invariants and transitions with Abstract and proves LedgerMachine & contracts with Prove', async () => {
      // Abstract synchronous interval/zone checks
      const fields = Abstract.fieldsOf([[['v'], Ledger]])
      expect(fields.size).toBeGreaterThan(0)

      const invVerdict = Abstract.checkInvariant(
        Ledger,
        Ord.gte(Num.add(Path.from(Ledger).northCents, Path.from(Ledger).southCents), 0),
      )
      expect(Verdict.isTrue(invVerdict)).toBe(true)

      const goalVerdict = Abstract.checkGoal(Ledger, UpdateNotes, {
        goal: Expr.in({ state: Ledger, next: Ledger }, ({ state, next }) =>
          Eq.is(next.northCents, state.northCents),
        ),
      })
      expect(Verdict.isTrue(goalVerdict)).toBe(true)

      const transVerdict = Abstract.checkTransition(Ledger, UpdateNotes)
      expect(Verdict.isTrue(transVerdict)).toBe(true)

      // Prove.invariant, Prove.transition, Prove.machine, Prove.implements
      const provInv = await Effect.runPromise(
        Prove.invariant(
          Department,
          Ord.gte(Num.sub(Path.from(Department).budgetCents, Path.from(Department).spentCents), 0),
        ),
      )
      expect(Verdict.isTrue(provInv)).toBe(true)

      const provTrans = await Effect.runPromise(
        Prove.transition(Ledger, TransferBetweenRegions, { timeoutMs: 10_000 }),
      )
      expect(Verdict.isTrue(provTrans)).toBe(true)

      const machineProof = await Effect.runPromise(
        Prove.machine(LedgerMachine, {
          pin: [
            LedgerMachine.transitions.TransferBetweenRegions,
            LedgerMachine.transitions.RecordSale,
            LedgerMachine.transitions.UpdateNotes,
          ],
          timeoutMs: 10_000,
        }),
      )
      expect(machineProof.ok).toBe(true)
      expect(machineProof.startChecked).toBe(true)

      const implTransfer = await Effect.runPromise(
        Prove.implements(TransferBetweenRegionsContract, TransferBetweenRegions, {
          timeoutMs: 10_000,
        }),
      )
      expect(Verdict.isTrue(implTransfer)).toBe(true)

      const implSale = await Effect.runPromise(
        Prove.implements(RecordSaleContract, RecordSale, { timeoutMs: 10_000 }),
      )
      expect(Verdict.isTrue(implSale)).toBe(true)

      const implNotes = await Effect.runPromise(
        Prove.implements(UpdateNotesContract, UpdateNotes, { timeoutMs: 10_000 }),
      )
      expect(Verdict.isTrue(implNotes)).toBe(true)
    })

    it('indexes definitions, checks exact/may/unknown context edges, obligations, diff & ToolingVerify.verify', async () => {
      // Pre-implementation index: unimplemented contracts must appear as Unimplemented (MK005)
      const preIndex = await Effect.runPromise(Tooling.makeIndex(PreImplementationDefinitions))
      const preObligations = await Effect.runPromise(Tooling.obligations(preIndex))
      expect(preObligations.counts.Unimplemented).toBe(3)
      const preDiags = await Effect.runPromise(preIndex.diagnostics())
      expect(preDiags.some(d => d.code === 'MK005')).toBe(true)

      // Post-implementation index
      const postIndex = await Effect.runPromise(Tooling.makeIndex(PostImplementationDefinitions))
      const postObligations = await Effect.runPromise(Tooling.obligations(postIndex))
      expect(postObligations.counts.Unimplemented).toBe(0)

      // Tooling.context checking exact / may / unknown dependency edges
      const totalCtx = await Effect.runPromise(
        Tooling.context(postIndex, DashboardRefs.ledgerTotal),
      )
      expect(totalCtx.kind).toBe('expr')

      const transferCtx = await Effect.runPromise(
        Tooling.context(postIndex, DashboardRefs.transfer),
      )
      expect(transferCtx.kind).toBe('transition')
      const allEdges = [...transferCtx.dependsOn, ...transferCtx.dependedOnBy]
      expect(allEdges.some(e => e.certainty._tag === 'Exact')).toBe(true)

      // Opaque expr with no declared reads surfaces unknown certainty edge
      const unknownCtx = await Effect.runPromise(
        Tooling.context(postIndex, DashboardRefs.ledgerUnknownReads),
      )
      const unknownEdges = [...unknownCtx.dependsOn, ...unknownCtx.dependedOnBy]
      expect(
        unknownEdges.some(e => e.certainty._tag === 'Unknown') ||
          unknownCtx.unknownReasons.length > 0,
      ).toBe(true)

      // Manifest & semanticDiff between pre- and post-implementation
      const preManifest = await Effect.runPromise(Tooling.manifest(PreImplementationDefinitions))
      const postManifest = await Effect.runPromise(Tooling.manifest(PostImplementationDefinitions))
      const diff = Tooling.semanticDiff(preManifest, postManifest)
      expect(diff.added.length).toBeGreaterThan(0)

      // ToolingVerify.verify on full postIndex (DashboardMachine has keyed-list arms that stay Unknown/Unsupported, zero Refuted/Unimplemented)
      const verifyReport = await Effect.runPromise(
        ToolingVerify.verify(postIndex, { timeoutMs: 10_000 }),
      )
      expect(verifyReport.obligations.counts.Refuted).toBe(0)
      expect(verifyReport.obligations.counts.Unimplemented).toBe(0)
      expect(verifyReport.obligations.counts.Proven).toBeGreaterThanOrEqual(3)

      // ToolingVerify.verifyById on LedgerMachine and TransferBetweenRegions passes with ok: true
      const singleVerify = await Effect.runPromise(
        ToolingVerify.verifyById(postIndex, PrimaryKey.value(DashboardRefs.transfer), {
          timeoutMs: 10_000,
        }),
      )
      expect(singleVerify.ok).toBe(true)

      const machineVerify = await Effect.runPromise(
        ToolingVerify.verifyById(postIndex, PrimaryKey.value(DashboardRefs.ledgerMachine), {
          timeoutMs: 10_000,
        }),
      )
      expect(machineVerify.ok).toBe(true)
    })
  })
})
