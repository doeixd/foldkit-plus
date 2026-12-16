import { Schema } from 'effect'
import { Arr, Eq, Expr, Num, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import * as Address from '@doeixd/metakit/address'
import * as Rows from '@doeixd/metakit/aggregates'
import { Text } from '@doeixd/metakit/domain'
import * as History from '@doeixd/metakit/history'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Relation from '@doeixd/metakit/relation'
import * as Tooling from '@doeixd/metakit/tooling'

// ---------------------------------------------------------------------------
// 1. Schemas, composite structured keys, addresses, and multi-table relation
// ---------------------------------------------------------------------------

export const Region = Schema.Literals(['na', 'eu', 'apac'])
export type Region = typeof Region.Type

export const OrderStatus = Schema.Literals(['open', 'paid', 'refunded'])
export type OrderStatus = typeof OrderStatus.Type

export const NonNegCents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))
export const SmallCount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))
export const PositiveCents = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 }))
export const Priority = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))

export const DepartmentBase = Schema.Struct({
  id: Text.schema,
  region: Region,
  budgetCents: NonNegCents,
  spentCents: NonNegCents,
  headcount: SmallCount,
})
export type DepartmentBase = typeof DepartmentBase.Type

export const Department = DepartmentBase.pipe(
  Expr.refine($ => Ord.lte($.spentCents, $.budgetCents)),
)
export type Department = typeof Department.Type

export const Order = Schema.Struct({
  tenant: Text.wellFormed,
  orderId: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
  deptId: Text.schema,
  region: Region,
  status: OrderStatus,
  amountCents: NonNegCents,
  priority: Priority,
})
export type Order = typeof Order.Type

export const OrderKeySchema = Schema.Tuple([
  Text.wellFormed,
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
])
export type OrderKey = typeof OrderKeySchema.Type

export const OrdersKeyed = Arr.keyed(
  Order,
  Key.by(each => [each.tenant, each.orderId]),
)
export type OrdersKeyed = typeof OrdersKeyed.Type

export const OrderAmountAddress = Address.define('orders', OrderKeySchema, 'amountCents')

export const DeptOrders = Relation.define({
  name: 'deptOrders',
  from: Order,
  to: Department,
  by: o => o.deptId,
  key: d => d.id,
})

// ---------------------------------------------------------------------------
// 2. Derived expressions over related rows and standalone aggregates
// ---------------------------------------------------------------------------

const $dept = Path.from(Department)

export const deptPaidTotalExpr = Relation.sum($dept, DeptOrders, o =>
  Expr.when(Eq.is(o.status, 'paid'), { then: o.amountCents, else: 0 }),
)

export const deptOpenCountExpr = Relation.count($dept, DeptOrders, o => Eq.is(o.status, 'open'))

export const deptHasHighPriorityOpenExpr = Relation.any($dept, DeptOrders, o =>
  Expr.all(Eq.is(o.status, 'open'), Ord.gte(o.priority, 4)),
)

export const deptAllPaidWithinBudgetExpr = Relation.every($dept, DeptOrders, o =>
  Ord.lte(o.amountCents, $dept.budgetCents),
)

export const deptMaxOrderExpr = Relation.max($dept, DeptOrders, o => o.amountCents)

export const deptMinOrderExpr = Relation.min($dept, DeptOrders, o => o.amountCents)

export const deptNeedsAttentionFilter = Expr.any(
  Ord.gt(deptOpenCountExpr, 0),
  Ord.gt(deptPaidTotalExpr, $dept.budgetCents),
)

export const deptHasActivePriorityFilter = Expr.all(
  Ord.gt(deptOpenCountExpr, 0),
  deptHasHighPriorityOpenExpr,
)

export const deptOverBudgetFilter = Ord.gt(deptPaidTotalExpr, $dept.budgetCents)

export const deptRemainingBudgetExpr = Num.sub($dept.budgetCents, $dept.spentCents)

// Cascading query filter for GraphReadiness.queryReadiness
export const OrderQueryParams = Schema.Struct({
  includeAll: Schema.Boolean,
  region: Region,
  minAmountCents: NonNegCents,
})
export type OrderQueryParams = typeof OrderQueryParams.Type

export const orderQueryFilter = Expr.in(
  { row: Order, params: OrderQueryParams },
  ({ row, params }) =>
    Expr.any(
      Eq.is(params.includeAll, true),
      Expr.all(Eq.is(row.region, params.region), Ord.gte(row.amountCents, params.minAmountCents)),
    ),
)

// Row aggregates for Rows.evaluate / Rows.apply / RowsSql.toSql
export const totalAmountAgg = Rows.sum(Order, o => o.amountCents)
export const paidAmountAgg = Rows.sum(Order, o =>
  Expr.when(Eq.is(o.status, 'paid'), { then: o.amountCents, else: 0 }),
)
export const paidCountAgg = Rows.count(Order, o => Eq.is(o.status, 'paid'))
export const openCountAgg = Rows.count(Order, o => Eq.is(o.status, 'open'))
export const maxAmountAgg = Rows.max(Order, o => o.amountCents)
export const minAmountAgg = Rows.min(Order, o => o.amountCents)
export const allPositiveAgg = Rows.every(Order, o => Ord.gt(o.amountCents, 0))
export const anyRefundedAgg = Rows.any(Order, o => Eq.is(o.status, 'refunded'))

// ---------------------------------------------------------------------------
// 3. Summary ledger state (flat, SQL-updatable, Z3-provable, Change.plan-ready)
// ---------------------------------------------------------------------------

export const LedgerBase = Schema.Struct({
  id: Text.schema,
  northCents: NonNegCents,
  southCents: NonNegCents,
  targetCents: NonNegCents,
  notes: Text.schema,
  promoEnabled: Schema.Boolean,
})
export type LedgerBase = typeof LedgerBase.Type

export const Ledger = LedgerBase.pipe(
  Expr.refine($ => Ord.lte(Num.add($.northCents, $.southCents), 1_000_000)),
)
export type Ledger = typeof Ledger.Type

const $ledger = Path.from(Ledger)
const $ledgerBase = Path.from(LedgerBase)

export const ledgerTotalCents = Num.add($ledger.northCents, $ledger.southCents)
export const ledgerMeetsTarget = Ord.gte(ledgerTotalCents, $ledger.targetCents)
export const ledgerNorthShareExpr = $ledger.northCents
export const ledgerNotesExpr = $ledger.notes
export const ledgerPromoBonus = Expr.when($ledger.promoEnabled, {
  then: Num.add($ledger.northCents, $ledger.southCents),
  else: 0,
})

// Base-schema copies for Compile (Compile.machine / Compile.transition work on unrefined schemas)
export const ledgerTotalCentsBase = Num.add($ledgerBase.northCents, $ledgerBase.southCents)
export const ledgerMeetsTargetBase = Ord.gte(ledgerTotalCentsBase, $ledgerBase.targetCents)

// Opaque expression (for Tooling.context unknown dependency edge check)
export const ledgerOpaqueAuditExpr = Expr.opaque(
  { name: 'ledger.externalAuditScore', reads: [$ledger.northCents] },
  (env: Ledger) => env.northCents * 2,
)

export const ledgerUnknownReadsExpr = Expr.opaque(
  { name: 'ledger.untrackedExternalMetric' },
  (env: Ledger) => env.southCents + 1,
)

// Contract-first transitions on Ledger
export const TransferInput = Schema.Struct({ amount: PositiveCents })
export const SaleInput = Schema.Struct({ amount: PositiveCents })
export const NotesInput = Schema.Struct({ notes: Text.schema })

export const initialLedger: Ledger = {
  id: 'ledger-1',
  northCents: 20_000,
  southCents: 15_000,
  targetCents: 30_000,
  notes: 'Q4 opening',
  promoEnabled: false,
}

export const TransferBetweenRegionsContract = Transition.contract({
  state: Ledger,
  input: TransferInput,
})
  .requires(({ state, input }) => Ord.lte(input.amount, state.northCents))
  .ensures(({ state, next }) =>
    Eq.is(Num.add(next.northCents, next.southCents), Num.add(state.northCents, state.southCents)),
  )

export const transferContractHistory = History.authorContract(
  TransferBetweenRegionsContract,
  initialLedger,
)
  .send({ amount: 5_000 }, History.Expect.admitted())
  .send({ amount: 50_000 }, History.Expect.refused('Guard'))
  .done()

export const TransferBetweenRegions = TransferBetweenRegionsContract.withHistory(
  transferContractHistory,
).implement({
  when: ({ state, input }) =>
    Expr.all(
      Ord.lte(input.amount, state.northCents),
      Ord.lte(Num.add(state.southCents, input.amount), 1_000_000),
    ),
  apply: ({ state, input }) => [
    Transition.set(state.northCents, Num.sub(state.northCents, input.amount)),
    Transition.set(state.southCents, Num.add(state.southCents, input.amount)),
  ],
})

export const RecordSaleContract = Transition.contract({
  state: Ledger,
  input: SaleInput,
})
  .requires(({ state, input }) =>
    Ord.lte(Num.add(Num.add(state.northCents, state.southCents), input.amount), 1_000_000),
  )
  .ensures(({ state, next }) => Ord.gt(next.northCents, state.northCents))

export const recordSaleContractHistory = History.authorContract(RecordSaleContract, initialLedger)
  .send({ amount: 2_500 }, History.Expect.admitted())
  .done()

export const RecordSale = RecordSaleContract.withHistory(recordSaleContractHistory).implement({
  when: ({ state, input }) =>
    Ord.lte(Num.add(Num.add(state.northCents, state.southCents), input.amount), 1_000_000),
  apply: ({ state, input }) => [
    Transition.set(state.northCents, Num.add(state.northCents, input.amount)),
  ],
})

export const UpdateNotesContract = Transition.contract({
  state: Ledger,
  input: NotesInput,
}).ensures(({ state, next }) =>
  Expr.all(Eq.is(next.northCents, state.northCents), Eq.is(next.southCents, state.southCents)),
)

export const UpdateNotes = UpdateNotesContract.implement({
  apply: ({ state, input }) => [Transition.set(state.notes, input.notes)],
})

export const LedgerMachine = Machine.make({
  state: Ledger,
  start: initialLedger,
  transitions: {
    TransferBetweenRegions,
    RecordSale,
    UpdateNotes,
  },
})

export const ledgerHappyHistory = History.author(LedgerMachine, initialLedger)
  .send(
    LedgerMachine.transitions.TransferBetweenRegions,
    { amount: 4_000 },
    History.Expect.admitted(),
  )
  .send(LedgerMachine.transitions.RecordSale, { amount: 6_000 }, History.Expect.admitted())
  .send(LedgerMachine.transitions.UpdateNotes, { notes: 'Q4 closed' }, History.Expect.admitted())
  .done()

// Unrefined Ledger machine for Compile.machine / Compile.transition parity
export const CompiledTransfer = Transition.make({
  state: LedgerBase,
  input: TransferInput,
  when: ({ state, input }) =>
    Expr.all(
      Ord.lte(input.amount, state.northCents),
      Ord.lte(Num.add(state.southCents, input.amount), 1_000_000),
    ),
  apply: ({ state, input }) => [
    Transition.set(state.northCents, Num.sub(state.northCents, input.amount)),
    Transition.set(state.southCents, Num.add(state.southCents, input.amount)),
  ],
})

export const CompiledRecordSale = Transition.make({
  state: LedgerBase,
  input: SaleInput,
  when: ({ state, input }) =>
    Ord.lte(Num.add(Num.add(state.northCents, state.southCents), input.amount), 1_000_000),
  apply: ({ state, input }) => [
    Transition.set(state.northCents, Num.add(state.northCents, input.amount)),
  ],
})

export const CompiledUpdateNotes = Transition.make({
  state: LedgerBase,
  input: NotesInput,
  apply: ({ state, input }) => [Transition.set(state.notes, input.notes)],
})

export const CompiledLedgerMachine = Machine.make({
  state: LedgerBase,
  start: initialLedger,
  transitions: {
    TransferBetweenRegions: CompiledTransfer,
    RecordSale: CompiledRecordSale,
    UpdateNotes: CompiledUpdateNotes,
  },
})

// ---------------------------------------------------------------------------
// 4. Multi-row Dashboard State & Machine (Keyed orders + Kept pipelines)
// ---------------------------------------------------------------------------

export const DashboardState = Schema.Struct({
  banner: Text.schema,
  promoEnabled: Schema.Boolean,
  orders: OrdersKeyed,
})
export type DashboardState = typeof DashboardState.Type

export const AddOrder = Transition.make({
  state: DashboardState,
  input: Schema.Struct({ order: Order }),
  apply: ({ state, input }) => [Transition.insert(state.orders, input.order)],
})

export const UpdateOrderStatus = Transition.make({
  state: DashboardState,
  input: Schema.Struct({
    key: OrderKeySchema,
    status: OrderStatus,
    amountCents: NonNegCents,
  }),
  apply: ({ state, input }) => [
    Transition.patch(state.orders, input.key, () => ({
      status: input.status,
      amountCents: input.amountCents,
    })),
  ],
})

export const RemoveOrder = Transition.make({
  state: DashboardState,
  input: Schema.Struct({ key: OrderKeySchema }),
  apply: ({ state, input }) => [Transition.remove(state.orders, input.key)],
})

export const SetBanner = Transition.make({
  state: DashboardState,
  input: Schema.Struct({ banner: Text.schema }),
  apply: ({ state, input }) => [Transition.set(state.banner, input.banner)],
})

export const initialDashboard: DashboardState = {
  banner: 'Live Revenue',
  promoEnabled: false,
  orders: Keyed.make(OrdersKeyed, []),
}

export const DashboardMachine = Machine.make({
  state: DashboardState,
  start: initialDashboard,
  transitions: {
    AddOrder,
    UpdateOrderStatus,
    RemoveOrder,
    SetBanner,
  },
})

// Derived expressions over DashboardState
const $dash = Path.from(DashboardState)

export const dashOrderCountExpr = Arr.count($dash.orders)
export const dashPaidCountExpr = Arr.count($dash.orders, o => Eq.is(o.status, 'paid'))
export const dashPaidTotalExpr = Arr.sum($dash.orders, o =>
  Expr.when(Eq.is(o.status, 'paid'), { then: o.amountCents, else: 0 }),
)
export const dashMaxAmountExpr = Arr.max($dash.orders, o => o.amountCents)
export const dashBannerExpr = $dash.banner
export const dashPromoBonusExpr = Expr.when($dash.promoEnabled, {
  then: dashPaidTotalExpr,
  else: 0,
})

// ---------------------------------------------------------------------------
// 5. Kept incremental pipelines (totals, filtered counts, top-k, grouped, distinct, join)
// ---------------------------------------------------------------------------

export const keptPaidOrders = Kept.pipe(
  OrdersKeyed,
  Kept.filter(Order, o => Eq.is(o.status, 'paid')),
)

export const keptPaidTotal = Kept.pipeFold(
  keptPaidOrders,
  Kept.sum(Order, o => o.amountCents),
)

export const keptPaidCount = Kept.pipeFold(keptPaidOrders, Kept.count(Order))

export const keptTopOrders = Kept.pipe(
  OrdersKeyed,
  Kept.filter(Order, o => Eq.is(o.status, 'paid')),
  Kept.sort(
    Order,
    [
      { by: o => o.amountCents, direction: 'desc' },
      { by: o => o.orderId, direction: 'asc' },
    ],
    { limit: 3 },
  ),
)

export const keptRevenueByRegion = Kept.pipe(
  OrdersKeyed,
  Kept.filter(Order, o => Eq.is(o.status, 'paid')),
  Kept.group(
    Order,
    o => o.region,
    Kept.sum(Order, o => o.amountCents),
  ),
)

export const keptDistinctDepts = Kept.pipe(
  OrdersKeyed,
  Kept.distinct(Order, o => o.deptId),
)

export const keptTotalFromAgg = Kept.fromAggregate(totalAmountAgg)

export const keptOrderSummaryMap = Kept.pipe(
  OrdersKeyed,
  Kept.map(Order, o =>
    Rec.make(
      Schema.Struct({
        orderId: Schema.Int,
        region: Region,
        amountCents: NonNegCents,
      }),
      {
        orderId: o.orderId,
        region: o.region,
        amountCents: o.amountCents,
      },
    ),
  ),
)

export const keptDeptOrdersJoin = Kept.join(DeptOrders)

// ---------------------------------------------------------------------------
// 6. Tooling semantic index definitions (pre- and post-implementation)
// ---------------------------------------------------------------------------

export const DashboardRefs = Kit.refs('dashboard', {
  deptOrders: DeptOrders,
  ledgerTotal: ledgerTotalCents,
  ledgerMeetsTarget,
  ledgerNotes: ledgerNotesExpr,
  ledgerOpaqueAudit: ledgerOpaqueAuditExpr,
  ledgerUnknownReads: ledgerUnknownReadsExpr,
  transferContract: TransferBetweenRegionsContract,
  recordSaleContract: RecordSaleContract,
  updateNotesContract: UpdateNotesContract,
  transfer: TransferBetweenRegions,
  recordSale: RecordSale,
  updateNotes: UpdateNotes,
  ledgerMachine: LedgerMachine,
  dashboardMachine: DashboardMachine,
  keptPaidTotal,
  keptRevenueByRegion,
})

export const PreImplementationDefinitions: ReadonlyArray<Tooling.DefinitionEntry> = [
  Tooling.Definition.relation(DashboardRefs.deptOrders),
  Tooling.Definition.expr(DashboardRefs.ledgerTotal),
  Tooling.Definition.expr(DashboardRefs.ledgerMeetsTarget),
  Tooling.Definition.expr(DashboardRefs.ledgerNotes),
  Tooling.Definition.expr(DashboardRefs.ledgerOpaqueAudit),
  Tooling.Definition.expr(DashboardRefs.ledgerUnknownReads),
  Tooling.Definition.transitionContract(DashboardRefs.transferContract),
  Tooling.Definition.transitionContract(DashboardRefs.recordSaleContract),
  Tooling.Definition.transitionContract(DashboardRefs.updateNotesContract),
  Tooling.Definition.kept(DashboardRefs.keptPaidTotal),
]

export const PostImplementationDefinitions: ReadonlyArray<Tooling.DefinitionEntry> = [
  Tooling.Definition.relation(DashboardRefs.deptOrders),
  Tooling.Definition.expr(DashboardRefs.ledgerTotal),
  Tooling.Definition.expr(DashboardRefs.ledgerMeetsTarget),
  Tooling.Definition.expr(DashboardRefs.ledgerNotes),
  Tooling.Definition.expr(DashboardRefs.ledgerOpaqueAudit),
  Tooling.Definition.expr(DashboardRefs.ledgerUnknownReads),
  Tooling.Definition.transitionContract(DashboardRefs.transferContract),
  Tooling.Definition.transitionContract(DashboardRefs.recordSaleContract),
  Tooling.Definition.transitionContract(DashboardRefs.updateNotesContract),
  Tooling.Definition.transition(DashboardRefs.transfer, {
    implements: DashboardRefs.transferContract,
  }),
  Tooling.Definition.transition(DashboardRefs.recordSale, {
    implements: DashboardRefs.recordSaleContract,
  }),
  Tooling.Definition.transition(DashboardRefs.updateNotes, {
    implements: DashboardRefs.updateNotesContract,
  }),
  Tooling.Definition.machine(DashboardRefs.ledgerMachine),
  Tooling.Definition.machine(DashboardRefs.dashboardMachine),
  Tooling.Definition.kept(DashboardRefs.keptPaidTotal),
  Tooling.Definition.kept(DashboardRefs.keptRevenueByRegion),
]
