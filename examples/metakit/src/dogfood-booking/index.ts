import { Schema } from 'effect'
import { Arr, Bool, Eq, Expr, Num, Ord, Path, Rec } from '@doeixd/metakit'
import { CalendarDay, Id, Money, OrderedEnum, Text } from '@doeixd/metakit/domain'
import * as History from '@doeixd/metakit/history'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Relation from '@doeixd/metakit/relation'
import type * as Store from '@doeixd/metakit/store'
import * as Time from '@doeixd/metakit/time'
import * as Tooling from '@doeixd/metakit/tooling'
import * as Transition from '@doeixd/metakit/transition'

// ---------------------------------------------------------------------------
// 1. Domain Schemas (Id, CalendarDay, Money, OrderedEnum, Text)
// ---------------------------------------------------------------------------

export const ResourceId = Id.make('Resource', { prefix: 'res_' })
export type ResourceId = typeof ResourceId.Type

export const SlotId = Id.make('Slot', { prefix: 'slot_' })
export type SlotId = typeof SlotId.Type

export const Usd = Money.make('USD')

export const BookingStatus = OrderedEnum.make(['pending', 'confirmed', 'cancelled'] as const)

// Bounded epoch days (~2019-04-14 to ~2038-06-13) keep integer arithmetic safe for Z3 & Abstract.
export const BoundedDay = CalendarDay.schema.check(
  Schema.isBetween({ minimum: 18_000, maximum: 25_000 }),
)

export const GuestCount = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))

export const BoundedRate = Usd.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))

export const Resource = Schema.Struct({
  id: ResourceId,
  name: Text.wellFormed,
  capacity: GuestCount,
  dailyRate: BoundedRate,
}).annotate({ identifier: 'Resource' })
export type Resource = typeof Resource.Type

// Unrefined row schema for composite-keyed tables, Compile.machine, and Sql.toKeyedTable.
export const BookingRow = Schema.Struct({
  resourceId: ResourceId,
  slotId: SlotId,
  startDay: BoundedDay,
  endDay: BoundedDay,
  guests: GuestCount,
  status: BookingStatus.schema,
}).annotate({ identifier: 'BookingRow' })
export type BookingRow = typeof BookingRow.Type

// Refined booking schema enforcing valid interval (start < end) and max 30-day stay.
export const Booking = BookingRow.pipe(
  Expr.refine($ =>
    Expr.all(
      CalendarDay.before($.startDay, $.endDay),
      Ord.lte(Time.daysBetween($.endDay, $.startDay), 30),
    ),
  ),
)
export type Booking = typeof Booking.Type

// ---------------------------------------------------------------------------
// 2. Composite Structured Keys & Keyed List
// ---------------------------------------------------------------------------

export const BookingKeySchema = Schema.Tuple([ResourceId, SlotId])
export type BookingKey = typeof BookingKeySchema.Type

export const BookingList = Arr.keyed(
  BookingRow,
  Key.by(row => [row.resourceId, row.slotId]),
)

// Compiled structured-keyed row using Text.wellFormed (Id.make's prefix check has no plain JS form).
export const CompiledBookingRow = Schema.Struct({
  resourceId: Text.wellFormed,
  slotId: Text.wellFormed,
  startDay: BoundedDay,
  endDay: BoundedDay,
  guests: GuestCount,
  status: BookingStatus.schema,
}).annotate({ identifier: 'CompiledBookingRow' })
export type CompiledBookingRow = typeof CompiledBookingRow.Type

export const CompiledBookingKeySchema = Schema.Tuple([Text.wellFormed, Text.wellFormed])

export const CompiledBookingList = Arr.keyed(
  CompiledBookingRow,
  Key.by(row => [row.resourceId, row.slotId]),
)

export const CalendarBookState = Schema.Struct({
  bookings: CompiledBookingList,
}).annotate({ identifier: 'CalendarBookState' })
export type CalendarBookState = typeof CalendarBookState.Type

export const ReserveKeyedInput = Schema.Struct({
  resourceId: Text.wellFormed,
  slotId: Text.wellFormed,
  startDay: BoundedDay,
  endDay: BoundedDay,
  guests: GuestCount,
})

export const RescheduleKeyedInput = Schema.Struct({
  resourceId: Text.wellFormed,
  slotId: Text.wellFormed,
  startDay: BoundedDay,
  endDay: BoundedDay,
})

export const CancelKeyedInput = Schema.Struct({
  resourceId: Text.wellFormed,
  slotId: Text.wellFormed,
})

// Compiled / structured-keyed calendar machine over composite (resourceId, slotId) keys.
export const ReserveKeyedSlot = Transition.make({
  state: CalendarBookState,
  input: ReserveKeyedInput,
  when: ({ state, input }) =>
    Expr.all(
      CalendarDay.before(input.startDay, input.endDay),
      Ord.lte(Num.sub(input.endDay, input.startDay), 30),
      Bool.not(
        Arr.any(state.bookings, b =>
          Expr.all(
            Eq.is(b.resourceId, input.resourceId),
            Eq.isNot(b.status, 'cancelled'),
            Ord.lt(b.startDay, input.endDay),
            Ord.lt(input.startDay, b.endDay),
          ),
        ),
      ),
    ),
  apply: ({ state, input }) => [
    Transition.insert(
      state.bookings,
      Rec.make(CompiledBookingRow, {
        resourceId: input.resourceId,
        slotId: input.slotId,
        startDay: input.startDay,
        endDay: input.endDay,
        guests: input.guests,
        status: 'confirmed',
      }),
    ),
  ],
})

export const RescheduleKeyedSlot = Transition.make({
  state: CalendarBookState,
  input: RescheduleKeyedInput,
  when: ({ state, input }) =>
    Expr.all(
      CalendarDay.before(input.startDay, input.endDay),
      Ord.lte(Num.sub(input.endDay, input.startDay), 30),
      Bool.not(
        Arr.any(state.bookings, b =>
          Expr.all(
            Eq.is(b.resourceId, input.resourceId),
            Eq.isNot(b.slotId, input.slotId),
            Eq.isNot(b.status, 'cancelled'),
            Ord.lt(b.startDay, input.endDay),
            Ord.lt(input.startDay, b.endDay),
          ),
        ),
      ),
    ),
  apply: ({ state, input }) => [
    Transition.patch(
      state.bookings,
      Arr.make(CompiledBookingKeySchema, [input.resourceId, input.slotId]),
      () => ({
        startDay: input.startDay,
        endDay: input.endDay,
      }),
    ),
  ],
})

export const CancelKeyedSlot = Transition.make({
  state: CalendarBookState,
  input: CancelKeyedInput,
  apply: ({ state, input }) => [
    Transition.remove(
      state.bookings,
      Arr.make(CompiledBookingKeySchema, [input.resourceId, input.slotId]),
    ),
  ],
})

// Single full-key patch transition for Sql.toKeyedUpdate (over Id-branded BookingList).
export const IdBookingBookState = Schema.Struct({
  bookings: BookingList,
}).annotate({ identifier: 'IdBookingBookState' })

export const PatchBookingStatus = Transition.make({
  state: IdBookingBookState,
  input: Schema.Struct({
    resourceId: ResourceId,
    slotId: SlotId,
    status: BookingStatus.schema,
  }),
  apply: ({ state, input }) => [
    Transition.patch(
      state.bookings,
      Arr.make(BookingKeySchema, [input.resourceId, input.slotId]),
      () => ({
        status: input.status,
      }),
    ),
  ],
})

export const CalendarBookMachine = Machine.make({
  state: CalendarBookState,
  start: { bookings: Keyed.empty(CompiledBookingList) },
  transitions: {
    ReserveKeyedSlot,
    RescheduleKeyedSlot,
    CancelKeyedSlot,
  },
})

// ---------------------------------------------------------------------------
// 3. Relations (Resource -> Bookings) & Time Expressions
// ---------------------------------------------------------------------------

export const ResourceBookings = Relation.define({
  name: 'resourceBookings',
  from: BookingRow,
  to: Resource,
  by: b => b.resourceId,
  key: r => r.id,
})

const resourcePath = Path.from(Resource)

export const resourceActiveBookingCount = Relation.count(resourcePath, ResourceBookings, b =>
  Eq.isNot(b.status, 'cancelled'),
)

export const resourceHasAnyConfirmed = Relation.any(resourcePath, ResourceBookings, b =>
  Eq.is(b.status, 'confirmed'),
)

export const resourceAllIntervalsValid = Relation.every(resourcePath, ResourceBookings, b =>
  CalendarDay.before(b.startDay, b.endDay),
)

export const resourceHasOverlapFor = (
  startDay: typeof BoundedDay.Type,
  endDay: typeof BoundedDay.Type,
) =>
  Relation.any(resourcePath, ResourceBookings, b =>
    Expr.all(
      Eq.isNot(b.status, 'cancelled'),
      Time.overlaps(b.startDay, b.endDay, startDay, endDay),
    ),
  )

export const bookingNights = Expr.in({ booking: BookingRow }, ({ booking }) =>
  Time.daysBetween(booking.endDay, booking.startDay),
)

export const bookingMonthStart = Expr.in({ booking: BookingRow }, ({ booking }) =>
  Time.startOfMonth(booking.startDay),
)

export const bookingExtendedEnd = Expr.in({ booking: BookingRow }, ({ booking }) =>
  Time.addDays(booking.endDay, 1),
)

export const resourceHighCapacity = Ord.gte(resourcePath.capacity, 10)

// ---------------------------------------------------------------------------
// 4. Contract-First Two-Slot Resource Window (Prover-Verifiable Non-Overlap)
// ---------------------------------------------------------------------------

export const ResourceWindowBase = Schema.Struct({
  resourceId: Text.schema,
  primaryStart: BoundedDay,
  primaryEnd: BoundedDay,
  secondaryStart: BoundedDay,
  secondaryEnd: BoundedDay,
  revision: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000 })),
}).annotate({ identifier: 'ResourceWindowBase' })
export type ResourceWindowBase = typeof ResourceWindowBase.Type

// Non-overlapping two-slot invariant: both slots are valid intervals and never overlap.
export const ResourceWindow = ResourceWindowBase.pipe(
  Expr.refine($ =>
    Expr.all(
      CalendarDay.before($.primaryStart, $.primaryEnd),
      CalendarDay.before($.secondaryStart, $.secondaryEnd),
      Bool.not(Time.overlaps($.primaryStart, $.primaryEnd, $.secondaryStart, $.secondaryEnd)),
    ),
  ),
)
export type ResourceWindow = typeof ResourceWindow.Type

export const ReserveWindowInput = Schema.Struct({
  startDay: BoundedDay,
  endDay: BoundedDay,
})

export const RescheduleWindowInput = Schema.Struct({
  startDay: BoundedDay,
  endDay: BoundedDay,
})

const SlotReserved = Schema.TaggedStruct('SlotReserved', {
  resourceId: Text.schema,
  startDay: BoundedDay,
  endDay: BoundedDay,
})

const SlotRescheduled = Schema.TaggedStruct('SlotRescheduled', {
  resourceId: Text.schema,
  startDay: BoundedDay,
  endDay: BoundedDay,
})

const day = (iso: string) => Schema.decodeUnknownSync(BoundedDay)(CalendarDay.parseIsoUnsafe(iso))

export const initialWindow: ResourceWindow = {
  resourceId: Id.value(ResourceId, 'res_room_a'),
  primaryStart: day('2026-06-01'),
  primaryEnd: day('2026-06-05'),
  secondaryStart: day('2026-06-10'),
  secondaryEnd: day('2026-06-12'),
  revision: 0,
}

// Contract-first: ReserveSlot (updates secondary slot, refusing overlaps with primary)
const reserveSlotRules = Transition.contract({
  state: ResourceWindow,
  input: ReserveWindowInput,
})
  .requires(({ state, input }) =>
    Expr.all(
      CalendarDay.before(input.startDay, input.endDay),
      Ord.lte(Time.daysBetween(input.endDay, input.startDay), 30),
      Ord.lt(state.revision, 100_000),
      Bool.not(Time.overlaps(state.primaryStart, state.primaryEnd, input.startDay, input.endDay)),
    ),
  )
  .ensures(({ next }) =>
    Expr.all(
      CalendarDay.before(next.primaryStart, next.primaryEnd),
      CalendarDay.before(next.secondaryStart, next.secondaryEnd),
      Bool.not(
        Time.overlaps(next.primaryStart, next.primaryEnd, next.secondaryStart, next.secondaryEnd),
      ),
    ),
  )
export const ReserveSlotContract = reserveSlotRules.emits(SlotReserved)

// Contract-first: RescheduleSlot (moves primary slot, refusing overlaps with secondary)
export const RescheduleSlotContract = Transition.contract({
  state: ResourceWindow,
  input: RescheduleWindowInput,
})
  .requires(({ state, input }) =>
    Expr.all(
      CalendarDay.before(input.startDay, input.endDay),
      Ord.lte(Time.daysBetween(input.endDay, input.startDay), 30),
      Ord.lt(state.revision, 100_000),
      Bool.not(
        Time.overlaps(input.startDay, input.endDay, state.secondaryStart, state.secondaryEnd),
      ),
    ),
  )
  .emits(SlotRescheduled)
  .ensures(({ next }) =>
    Expr.all(
      CalendarDay.before(next.primaryStart, next.primaryEnd),
      CalendarDay.before(next.secondaryStart, next.secondaryEnd),
      Bool.not(
        Time.overlaps(next.primaryStart, next.primaryEnd, next.secondaryStart, next.secondaryEnd),
      ),
    ),
  )

// Authored contract histories (including conflicting-booking refusal histories) BEFORE .implement(...)
export const reserveSlotContractHistory = History.authorContract(ReserveSlotContract, initialWindow)
  .invariant($ =>
    Bool.not(Time.overlaps($.primaryStart, $.primaryEnd, $.secondaryStart, $.secondaryEnd)),
  )
  .send({ startDay: day('2026-06-03'), endDay: day('2026-06-07') }, History.Expect.refused('Guard'))
  .send(
    { startDay: day('2026-06-05'), endDay: day('2026-06-08') },
    History.Expect.admitted(({ next }) => Eq.is(next.revision, 1)),
  )
  .done()

export const rescheduleSlotContractHistory = History.authorContract(
  RescheduleSlotContract,
  initialWindow,
)
  .invariant($ =>
    Bool.not(Time.overlaps($.primaryStart, $.primaryEnd, $.secondaryStart, $.secondaryEnd)),
  )
  .send({ startDay: day('2026-06-09'), endDay: day('2026-06-11') }, History.Expect.refused('Guard'))
  .send(
    { startDay: day('2026-06-02'), endDay: day('2026-06-06') },
    History.Expect.admitted(({ next }) => Eq.is(next.revision, 1)),
  )
  .done()

type ReserveSlotPaths = Transition.TransitionPaths<
  typeof ResourceWindow.Type,
  typeof ReserveWindowInput.Type,
  Transition.NoSupplied
>
const reserveSlotBody = {
  apply: ({ state, input }: ReserveSlotPaths) => [
    Transition.set(state.secondaryStart, input.startDay),
    Transition.set(state.secondaryEnd, input.endDay),
    Transition.set(state.revision, Num.add(state.revision, 1)),
  ],
  emits: ({ state, input }: ReserveSlotPaths) => [
    Transition.emit('SlotReserved', {
      resourceId: state.resourceId,
      startDay: input.startDay,
      endDay: input.endDay,
    }),
  ],
}
export const ReserveSlot = ReserveSlotContract.withHistory(reserveSlotContractHistory).implement(
  reserveSlotBody,
)
export const SqlReserveSlot = reserveSlotRules.implement(reserveSlotBody)

export const RescheduleSlot = RescheduleSlotContract.withHistory(
  rescheduleSlotContractHistory,
).implement({
  apply: ({ state, input }) => [
    Transition.set(state.primaryStart, input.startDay),
    Transition.set(state.primaryEnd, input.endDay),
    Transition.set(state.revision, Num.add(state.revision, 1)),
  ],
  emits: ({ state, input }) => [
    Transition.emit('SlotRescheduled', {
      resourceId: state.resourceId,
      startDay: input.startDay,
      endDay: input.endDay,
    }),
  ],
})

export const BookingMachine = Machine.make({
  state: ResourceWindow,
  start: initialWindow,
  transitions: {
    ReserveSlot,
    RescheduleSlot,
  },
})

// Unrefined twin for Compile.machine (root Expr.refine and time.* ops are refused by Compile).
export const ClientReserveSlot = Transition.make({
  state: ResourceWindowBase,
  input: ReserveWindowInput,
  when: ({ state, input }) =>
    Expr.all(
      CalendarDay.before(input.startDay, input.endDay),
      Ord.lte(Num.sub(input.endDay, input.startDay), 30),
      Ord.lt(state.revision, 100_000),
      Bool.not(
        Expr.all(
          Ord.lt(state.primaryStart, input.endDay),
          Ord.lt(input.startDay, state.primaryEnd),
        ),
      ),
    ),
  apply: ({ state, input }) => [
    Transition.set(state.secondaryStart, input.startDay),
    Transition.set(state.secondaryEnd, input.endDay),
    Transition.set(state.revision, Num.add(state.revision, 1)),
  ],
})

export const ClientBookingMachine = Machine.make({
  state: ResourceWindowBase,
  start: initialWindow,
  transitions: { ReserveSlot: ClientReserveSlot },
})

// Machine-level authored histories (happy + conflicting-booking refusal)
export const bookingHappyHistory = History.author(BookingMachine, initialWindow)
  .invariant($ =>
    Bool.not(Time.overlaps($.primaryStart, $.primaryEnd, $.secondaryStart, $.secondaryEnd)),
  )
  .send(
    BookingMachine.transitions.ReserveSlot,
    { startDay: day('2026-06-05'), endDay: day('2026-06-09') },
    History.Expect.admitted(({ next }) => Eq.is(next.revision, 1)),
  )
  .send(
    BookingMachine.transitions.RescheduleSlot,
    { startDay: day('2026-06-01'), endDay: day('2026-06-04') },
    History.Expect.admitted(({ next }) => Eq.is(next.revision, 2)),
  )
  .done()

export const bookingConflictHistory = History.author(BookingMachine, initialWindow)
  .invariant($ =>
    Bool.not(Time.overlaps($.primaryStart, $.primaryEnd, $.secondaryStart, $.secondaryEnd)),
  )
  // Overlaps primary [2026-06-01, 2026-06-05)
  .send(
    BookingMachine.transitions.ReserveSlot,
    { startDay: day('2026-06-04'), endDay: day('2026-06-08') },
    History.Expect.refused('Guard'),
  )
  // Invalid reversed interval (start >= end)
  .send(
    BookingMachine.transitions.RescheduleSlot,
    { startDay: day('2026-06-08'), endDay: day('2026-06-06') },
    History.Expect.refused('Guard'),
  )
  .done()

// Expressions over ResourceWindow for SQL / Compile / Abstract probing
const windowPath = Path.from(ResourceWindow)

export const windowHasGapBetweenSlots = Bool.or(
  Ord.lt(windowPath.primaryEnd, windowPath.secondaryStart),
  Ord.lt(windowPath.secondaryEnd, windowPath.primaryStart),
)

export const windowTotalBookedDays = Num.add(
  Time.daysBetween(windowPath.primaryEnd, windowPath.primaryStart),
  Time.daysBetween(windowPath.secondaryEnd, windowPath.secondaryStart),
)

export const windowTotalBookedDaysCompiled = Num.add(
  Num.sub(windowPath.primaryEnd, windowPath.primaryStart),
  Num.sub(windowPath.secondaryEnd, windowPath.secondaryStart),
)

export const windowNonOverlapping = Bool.not(
  Time.overlaps(
    windowPath.primaryStart,
    windowPath.primaryEnd,
    windowPath.secondaryStart,
    windowPath.secondaryEnd,
  ),
)

// ---------------------------------------------------------------------------
// 5. Store Capabilities Profiles
// ---------------------------------------------------------------------------

export const eventualStore: Store.StoreCapabilities = {
  name: 'EventualCache',
  isolation: 'eventual',
  parentRowLock: false,
}

export const readCommittedStore: Store.StoreCapabilities = {
  name: 'PostgresReadCommitted',
  isolation: 'read-committed',
  isolates: 'transaction',
  parentRowLock: false,
}

export const serializableStore: Store.StoreCapabilities = {
  name: 'SerializableBookingDb',
  isolation: 'serializable',
  isolates: 'transaction',
  parentRowLock: true,
}

// ---------------------------------------------------------------------------
// 6. Tooling Refs & Pre-/Post-Implementation SemanticIndex Definitions
// ---------------------------------------------------------------------------

export const BookingRefs = Kit.refs('booking', {
  ReserveSlotContract,
  RescheduleSlotContract,
  ReserveSlot,
  RescheduleSlot,
  BookingMachine,
  ResourceBookings,
  windowHasGapBetweenSlots,
  windowTotalBookedDays,
})

export const PreImplementationDefinitions: ReadonlyArray<Tooling.DefinitionEntry> = [
  Tooling.Definition.transitionContract(BookingRefs.ReserveSlotContract),
  Tooling.Definition.transitionContract(BookingRefs.RescheduleSlotContract),
  Tooling.Definition.relation(BookingRefs.ResourceBookings),
  Tooling.Definition.expr(BookingRefs.windowHasGapBetweenSlots),
]

export const PostImplementationDefinitions: ReadonlyArray<Tooling.DefinitionEntry> = [
  Tooling.Definition.transitionContract(BookingRefs.ReserveSlotContract),
  Tooling.Definition.transitionContract(BookingRefs.RescheduleSlotContract),
  Tooling.Definition.transition(BookingRefs.ReserveSlot, {
    implements: BookingRefs.ReserveSlotContract,
  }),
  Tooling.Definition.transition(BookingRefs.RescheduleSlot, {
    implements: BookingRefs.RescheduleSlotContract,
  }),
  Tooling.Definition.machine(BookingRefs.BookingMachine),
  Tooling.Definition.relation(BookingRefs.ResourceBookings),
  Tooling.Definition.expr(BookingRefs.windowHasGapBetweenSlots),
  Tooling.Definition.expr(BookingRefs.windowTotalBookedDays),
]
