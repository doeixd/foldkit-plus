import { Schema } from 'effect'
import { Eq, Expr, Num, Ord, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as History from '@doeixd/metakit/history'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Policy from '@doeixd/metakit/policy'
import * as Tooling from '@doeixd/metakit/tooling'

export const Cents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))
export const SmallCount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
export const ItemPrice = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100_000 }))

export const OrderPhase = Schema.Literals(['Draft', 'Submitted', 'Paid', 'Fulfilled', 'Cancelled'])
export const OrderPriority = Schema.Literals(['normal', 'rush'])

export const OrderV1Base = Schema.Struct({
  id: Text.schema,
  phase: OrderPhase,
  totalCents: Cents,
  paidCents: Cents,
  itemCount: SmallCount,
  notesCount: SmallCount,
  flagged: Schema.Boolean,
})

export const OrderV1 = OrderV1Base.pipe(
  Expr.refine($ =>
    Expr.all(
      Num.lte($.paidCents, $.totalCents),
      Expr.implies(Eq.is($.phase, 'Paid'), Eq.is($.paidCents, $.totalCents)),
      Expr.implies(Eq.is($.phase, 'Fulfilled'), Eq.is($.paidCents, $.totalCents)),
    ),
  ),
)

export type OrderV1 = typeof OrderV1.Type

export const OrderV2 = Schema.Struct({
  id: Text.schema,
  phase: OrderPhase,
  totalCents: Cents,
  paidCents: Cents,
  itemCount: SmallCount,
  notesCount: SmallCount,
  flagged: Schema.Boolean,
  priority: OrderPriority,
}).pipe(
  Expr.refine($ =>
    Expr.all(
      Num.lte($.paidCents, $.totalCents),
      Expr.implies(Eq.is($.phase, 'Paid'), Eq.is($.paidCents, $.totalCents)),
      Expr.implies(Eq.is($.phase, 'Fulfilled'), Eq.is($.paidCents, $.totalCents)),
    ),
  ),
)

export type OrderV2 = typeof OrderV2.Type

export const Actor = Schema.Struct({
  role: Schema.Literals(['customer', 'agent', 'admin']),
  active: Schema.Boolean,
})

export type Actor = typeof Actor.Type

export const initialOrderV1: OrderV1 = {
  id: 'ord-1',
  phase: 'Draft',
  totalCents: 0,
  paidCents: 0,
  itemCount: 0,
  notesCount: 0,
  flagged: false,
}

export const initialOrderV2: OrderV2 = {
  ...initialOrderV1,
  priority: 'normal',
}

// ---------------------------------------------------------------------------
// 1. Contract-first transitions (W12 Item 64)
// ---------------------------------------------------------------------------

const AddItemInput = Schema.Struct({
  priceCents: ItemPrice,
})

const ItemAddedEvent = Schema.TaggedStruct('ItemAdded', {
  priceCents: ItemPrice,
})

const OrderSubmittedEvent = Schema.TaggedStruct('OrderSubmitted', {
  totalCents: Cents,
})

const OrderPaidEvent = Schema.TaggedStruct('OrderPaid', {
  amountCents: Cents,
})

export const AddItemContractBase = Transition.contract({
  state: OrderV1,
  input: AddItemInput,
})
  .requires(({ state, input }) =>
    Expr.all(
      Eq.is(state.phase, 'Draft'),
      Ord.lt(state.itemCount, 100),
      Ord.lte(Num.add(state.totalCents, input.priceCents), 1_000_000),
    ),
  )
  .emits(ItemAddedEvent)
  .ensures(({ state, input, next }) =>
    Expr.all(
      Eq.is(next.phase, 'Draft'),
      Eq.is(next.itemCount, Num.add(state.itemCount, 1)),
      Eq.is(next.totalCents, Num.add(state.totalCents, input.priceCents)),
      Eq.is(next.paidCents, state.paidCents),
    ),
  )

export const AddItemHistory = History.authorContract(AddItemContractBase, initialOrderV1)
  .send(
    { priceCents: 2_500 },
    History.Expect.admitted(({ next }) => Eq.is(next.totalCents, 2_500)),
  )
  .send(
    { priceCents: 1_500 },
    History.Expect.admitted(({ next }) => Eq.is(next.itemCount, 2)),
  )
  .done()

export const AddItemContract = AddItemContractBase.withHistory(AddItemHistory)

export const AddItem = AddItemContract.implement({
  apply: ({ state, input }) => [
    Transition.set(state.itemCount, Num.add(state.itemCount, 1)),
    Transition.set(state.totalCents, Num.add(state.totalCents, input.priceCents)),
  ],
  emits: ({ input }) => [Transition.emit('ItemAdded', { priceCents: input.priceCents })],
})

// Unimplemented contract to verify open obligations (MK005)
export const RefundContract = Transition.contract({
  state: OrderV1,
  input: Schema.Struct({ amountCents: ItemPrice }),
})
  .requires(({ state, input }) =>
    Expr.all(Eq.is(state.phase, 'Paid'), Ord.lte(input.amountCents, state.paidCents)),
  )
  .ensures(({ state, input, next }) =>
    Eq.is(next.paidCents, Num.sub(state.paidCents, input.amountCents)),
  )

// Additional transitions for OrderMachineV1
export const AddNote = Transition.make({
  state: OrderV1,
  input: Schema.Struct({}),
  when: ({ state }) =>
    Expr.all(
      Expr.any(Eq.is(state.phase, 'Draft'), Eq.is(state.phase, 'Submitted')),
      Ord.lt(state.notesCount, 100),
    ),
  apply: ({ state }) => [Transition.set(state.notesCount, Num.add(state.notesCount, 1))],
})

export const FlagOrder = Transition.make({
  state: OrderV1,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.flagged, true)],
})

export const SubmitContract = Transition.contract({
  state: OrderV1,
  input: Schema.Struct({}),
})
  .requires(({ state }) =>
    Expr.all(Eq.is(state.phase, 'Draft'), Ord.gt(state.itemCount, 0), Ord.gt(state.totalCents, 0)),
  )
  .emits(OrderSubmittedEvent)
  .ensures(({ state, next }) =>
    Expr.all(Eq.is(next.phase, 'Submitted'), Eq.is(next.totalCents, state.totalCents)),
  )

export const Submit = SubmitContract.implement({
  apply: ({ state }) => [Transition.set(state.phase, 'Submitted')],
  emits: ({ state }) => [Transition.emit('OrderSubmitted', { totalCents: state.totalCents })],
})

export const PayContract = Transition.contract({
  state: OrderV1,
  input: Schema.Struct({ amountCents: Cents }),
})
  .requires(({ state, input }) =>
    Expr.all(
      Eq.is(state.phase, 'Submitted'),
      Eq.is(state.paidCents, 0),
      Eq.is(input.amountCents, state.totalCents),
    ),
  )
  .emits(OrderPaidEvent)
  .ensures(({ state, next }) =>
    Expr.all(Eq.is(next.phase, 'Paid'), Eq.is(next.paidCents, state.totalCents)),
  )

export const Pay = PayContract.implement({
  apply: ({ state, input }) => [
    Transition.set(state.phase, 'Paid'),
    Transition.set(state.paidCents, input.amountCents),
  ],
  emits: ({ input }) => [Transition.emit('OrderPaid', { amountCents: input.amountCents })],
})

export const Fulfill = Transition.make({
  state: OrderV1,
  input: Schema.Struct({}),
  when: ({ state }) => Eq.is(state.phase, 'Paid'),
  apply: ({ state }) => [Transition.set(state.phase, 'Fulfilled')],
  emits: ({ state }) => [Transition.emit('OrderFulfilled', { totalCents: state.totalCents })],
})

export const Cancel = Transition.make({
  state: OrderV1,
  input: Schema.Struct({}),
  when: ({ state }) => Expr.any(Eq.is(state.phase, 'Draft'), Eq.is(state.phase, 'Submitted')),
  apply: ({ state }) => [
    Transition.set(state.phase, 'Cancelled'),
    Transition.set(state.paidCents, 0),
  ],
  emits: ({ state }) => [Transition.emit('OrderCancelled', { previousPhase: state.phase })],
})

export const OrderMachineV1 = Machine.make({
  state: OrderV1,
  start: initialOrderV1,
  transitions: {
    AddItem,
    AddNote,
    FlagOrder,
    Submit,
    Pay,
    Fulfill,
    Cancel,
  },
})

// Phase-graph & JS-compilable companion machine over OrderV1Base (no root Expr.refine,
// so Compile.machine lowers it and Pairs.commutes decides disjoint fields statically).
const orderPhases = Machine.phases(OrderV1Base, state => state.phase)

export const OrderPhaseMachine = Machine.make({
  state: OrderV1Base,
  start: initialOrderV1,
  transitions: {
    AddItem: Transition.make({
      state: OrderV1Base,
      input: AddItemInput,
      when: ({ state, input }) =>
        Expr.all(
          Eq.is(state.phase, 'Draft'),
          Ord.lt(state.itemCount, 100),
          Ord.lte(Num.add(state.totalCents, input.priceCents), 1_000_000),
        ),
      apply: ({ state, input }) => [
        Transition.set(state.itemCount, Num.add(state.itemCount, 1)),
        Transition.set(state.totalCents, Num.add(state.totalCents, input.priceCents)),
      ],
      emits: ({ input }) => [Transition.emit('ItemAdded', { priceCents: input.priceCents })],
    }),
    AddNote: Transition.make({
      state: OrderV1Base,
      input: Schema.Struct({}),
      when: ({ state }) =>
        Expr.all(
          Expr.any(Eq.is(state.phase, 'Draft'), Eq.is(state.phase, 'Submitted')),
          Ord.lt(state.notesCount, 100),
        ),
      apply: ({ state }) => [Transition.set(state.notesCount, Num.add(state.notesCount, 1))],
    }),
    FlagOrder: Transition.make({
      state: OrderV1Base,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.flagged, true)],
    }),
    Submit: orderPhases.from(orderPhases.phase.Draft).choose(({ state }) => [
      {
        when: Expr.all(Ord.gt(state.itemCount, 0), Ord.gt(state.totalCents, 0)),
        to: orderPhases.phase.Submitted,
      },
    ]),
    Pay: orderPhases
      .from(orderPhases.phase.Submitted)
      .input(Schema.Struct({ amountCents: Cents }))
      .choose(({ state, input }) => [
        {
          when: Expr.all(Eq.is(state.paidCents, 0), Eq.is(input.amountCents, state.totalCents)),
          to: orderPhases.phase.Paid,
          writes: [Transition.set(state.paidCents, input.amountCents)],
        },
      ]),
    Fulfill: orderPhases.from(orderPhases.phase.Paid).to(orderPhases.phase.Fulfilled),
    Cancel: orderPhases
      .from(orderPhases.phase.Draft, orderPhases.phase.Submitted)
      .to(orderPhases.phase.Cancelled, ({ state }) => [Transition.set(state.paidCents, 0)]),
  },
})

// ---------------------------------------------------------------------------
// 2. OrderMachineV2 + Migration v1 -> v2 (W12 Item 11)
// ---------------------------------------------------------------------------

export const AddItemV2 = Transition.make({
  state: OrderV2,
  input: AddItemInput,
  when: ({ state, input }) =>
    Expr.all(
      Eq.is(state.phase, 'Draft'),
      Ord.lt(state.itemCount, 100),
      Ord.lte(Num.add(state.totalCents, input.priceCents), 1_000_000),
    ),
  apply: ({ state, input }) => [
    Transition.set(state.itemCount, Num.add(state.itemCount, 1)),
    Transition.set(state.totalCents, Num.add(state.totalCents, input.priceCents)),
  ],
  emits: ({ input }) => [Transition.emit('ItemAdded', { priceCents: input.priceCents })],
})

export const AddNoteV2 = Transition.make({
  state: OrderV2,
  input: Schema.Struct({}),
  when: ({ state }) =>
    Expr.all(
      Expr.any(Eq.is(state.phase, 'Draft'), Eq.is(state.phase, 'Submitted')),
      Ord.lt(state.notesCount, 100),
    ),
  apply: ({ state }) => [Transition.set(state.notesCount, Num.add(state.notesCount, 1))],
})

export const FlagOrderV2 = Transition.make({
  state: OrderV2,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.flagged, true)],
})

export const SubmitV2 = Transition.make({
  state: OrderV2,
  input: Schema.Struct({}),
  when: ({ state }) =>
    Expr.all(Eq.is(state.phase, 'Draft'), Ord.gt(state.itemCount, 0), Ord.gt(state.totalCents, 0)),
  apply: ({ state }) => [Transition.set(state.phase, 'Submitted')],
  emits: ({ state }) => [Transition.emit('OrderSubmitted', { totalCents: state.totalCents })],
})

export const PayV2 = Transition.make({
  state: OrderV2,
  input: Schema.Struct({ amountCents: Cents }),
  when: ({ state, input }) =>
    Expr.all(
      Eq.is(state.phase, 'Submitted'),
      Eq.is(state.paidCents, 0),
      Eq.is(input.amountCents, state.totalCents),
    ),
  apply: ({ state, input }) => [
    Transition.set(state.phase, 'Paid'),
    Transition.set(state.paidCents, input.amountCents),
  ],
  emits: ({ input }) => [Transition.emit('OrderPaid', { amountCents: input.amountCents })],
})

export const FulfillV2 = Transition.make({
  state: OrderV2,
  input: Schema.Struct({}),
  when: ({ state }) => Eq.is(state.phase, 'Paid'),
  apply: ({ state }) => [Transition.set(state.phase, 'Fulfilled')],
  emits: ({ state }) => [Transition.emit('OrderFulfilled', { totalCents: state.totalCents })],
})

export const CancelV2 = Transition.make({
  state: OrderV2,
  input: Schema.Struct({}),
  when: ({ state }) => Expr.any(Eq.is(state.phase, 'Draft'), Eq.is(state.phase, 'Submitted')),
  apply: ({ state }) => [
    Transition.set(state.phase, 'Cancelled'),
    Transition.set(state.paidCents, 0),
  ],
  emits: ({ state }) => [Transition.emit('OrderCancelled', { previousPhase: state.phase })],
})

export const EscalateV2 = Transition.make({
  state: OrderV2,
  input: Schema.Struct({}),
  when: ({ state }) =>
    Expr.all(
      Expr.any(Eq.is(state.phase, 'Draft'), Eq.is(state.phase, 'Submitted')),
      Ord.gte(state.totalCents, 10_000),
    ),
  apply: ({ state }) => [Transition.set(state.priority, 'rush')],
})

export const OrderMachineV2 = Machine.make({
  state: OrderV2,
  start: initialOrderV2,
  transitions: {
    AddItem: AddItemV2,
    AddNote: AddNoteV2,
    FlagOrder: FlagOrderV2,
    Submit: SubmitV2,
    Pay: PayV2,
    Fulfill: FulfillV2,
    Cancel: CancelV2,
    Escalate: EscalateV2,
  },
})

export const OrderV1ToV2 = Migration.make({
  from: OrderV1,
  to: OrderV2,
  transform: ({ from }) =>
    Migration.carry(from, OrderV2, {
      priority: Expr.when(Ord.gte(from.totalCents, 50_000), { then: 'rush', else: 'normal' }),
    }),
  ensures: ({ from, to }) =>
    Expr.all(
      Eq.is(to.totalCents, from.totalCents),
      Eq.is(to.paidCents, from.paidCents),
      Eq.is(to.phase, from.phase),
    ),
})

export const OrderV2ToV1 = Migration.make({
  from: OrderV2,
  to: OrderV1,
  transform: ({ from }) => Migration.carry(from, OrderV1, {}),
  ensures: ({ from, to }) =>
    Expr.all(
      Eq.is(to.totalCents, from.totalCents),
      Eq.is(to.paidCents, from.paidCents),
      Eq.is(to.phase, from.phase),
    ),
})

export const OrderReversibleMigration = Migration.reversible({
  up: OrderV1ToV2,
  down: OrderV2ToV1,
})

export const OrderMachineMigration = Migration.machine({
  from: OrderMachineV1,
  to: OrderMachineV2,
  state: OrderV1ToV2,
  commands: ({ from, to }) => [
    Migration.keep(from.AddItem, to.AddItem),
    Migration.keep(from.AddNote, to.AddNote),
    Migration.keep(from.FlagOrder, to.FlagOrder),
    Migration.keep(from.Submit, to.Submit),
    Migration.keep(from.Pay, to.Pay),
    Migration.keep(from.Fulfill, to.Fulfill),
    Migration.keep(from.Cancel, to.Cancel),
  ],
})

// ---------------------------------------------------------------------------
// 3. Role-based Policy (separate from transition guards)
// ---------------------------------------------------------------------------

export const OrderPolicy = Policy.make({
  row: OrderV1,
  principal: Actor,
  rules: ({ row, principal }) => ({
    canCancel: Expr.all(
      principal.active,
      Expr.any(
        Expr.all(Eq.is(principal.role, 'customer'), Eq.is(row.phase, 'Draft')),
        Expr.all(
          Expr.any(Eq.is(principal.role, 'agent'), Eq.is(principal.role, 'admin')),
          Expr.any(Eq.is(row.phase, 'Draft'), Eq.is(row.phase, 'Submitted')),
        ),
      ),
    ),
    canFulfill: Expr.all(
      principal.active,
      Expr.any(Eq.is(principal.role, 'agent'), Eq.is(principal.role, 'admin')),
      Eq.is(row.phase, 'Paid'),
    ),
    canAdminCancel: Expr.all(
      principal.active,
      Eq.is(principal.role, 'admin'),
      Expr.any(Eq.is(row.phase, 'Draft'), Eq.is(row.phase, 'Submitted')),
    ),
  }),
})

// ---------------------------------------------------------------------------
// 4. Authored Machine Histories (W12 Item 63)
// ---------------------------------------------------------------------------

export const HappyOrderHistory = History.author(OrderMachineV1, initialOrderV1)
  .invariant(state => Ord.lte(state.paidCents, state.totalCents))
  .send(
    OrderMachineV1.transitions.AddItem,
    { priceCents: 3_000 },
    History.Expect.admitted(({ next }) =>
      Expr.all(Eq.is(next.totalCents, 3_000), Eq.is(next.itemCount, 1)),
    ),
  )
  .send(
    OrderMachineV1.transitions.Submit,
    {},
    History.Expect.admitted(({ next }) => Eq.is(next.phase, 'Submitted')),
  )
  .send(
    OrderMachineV1.transitions.Pay,
    { amountCents: 3_000 },
    History.Expect.admitted(({ next }) =>
      Expr.all(Eq.is(next.phase, 'Paid'), Eq.is(next.paidCents, 3_000)),
    ),
  )
  .send(
    OrderMachineV1.transitions.Fulfill,
    {},
    History.Expect.admitted(({ next }) => Eq.is(next.phase, 'Fulfilled')),
  )
  .done()

export const RefusedOrderHistory = History.author(OrderMachineV1, initialOrderV1)
  .send(OrderMachineV1.transitions.Submit, {}, History.Expect.refused('Guard'))
  .send(
    OrderMachineV1.transitions.AddItem,
    { priceCents: 1_000 },
    History.Expect.admitted(({ next }) => Eq.is(next.totalCents, 1_000)),
  )
  .send(
    OrderMachineV1.transitions.Submit,
    {},
    History.Expect.admitted(({ next }) => Eq.is(next.phase, 'Submitted')),
  )
  .send(
    OrderMachineV1.transitions.Pay,
    { amountCents: 1_000 },
    History.Expect.admitted(({ next }) => Eq.is(next.phase, 'Paid')),
  )
  .send(OrderMachineV1.transitions.Cancel, {}, History.Expect.refused('Guard'))
  .done()

// ---------------------------------------------------------------------------
// 5. Semantic Index / Tooling definitions
// ---------------------------------------------------------------------------

export const OrderRefs = Kit.refs('dogfood.orderWorkflow', {
  AddItemContract,
  RefundContract,
  AddItem,
  OrderMachineV1,
  OrderMachineV2,
  OrderV1ToV2,
  OrderMachineMigration,
})

export const OrderToolingEntries = [
  Tooling.Definition.transitionContract(OrderRefs.AddItemContract, AddItemContract),
  Tooling.Definition.transitionContract(OrderRefs.RefundContract, RefundContract),
  Tooling.Definition.transition(OrderRefs.AddItem, AddItem, {
    implements: OrderRefs.AddItemContract,
  }),
  Tooling.Definition.machine(OrderRefs.OrderMachineV1, OrderMachineV1),
  Tooling.Definition.machine(OrderRefs.OrderMachineV2, OrderMachineV2),
  Tooling.Definition.migration(OrderRefs.OrderV1ToV2, OrderV1ToV2),
] as const
