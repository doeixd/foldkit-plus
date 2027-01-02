import { Result, Schema, pipe } from 'effect'
import { expectTypeOf, test } from 'vitest'
import { Arr, Expr, Opt, Path, Rec, Str, Transition } from '@doeixd/metakit'
import { Id, OrderedEnum, Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Sql from '@doeixd/metakit/sql'

const ResourceId = Id.make('Resource', { prefix: 'res_' })
const SlotId = Id.make('Slot', { prefix: 'slot_' })
const BookingStatus = OrderedEnum.make(['pending', 'confirmed', 'cancelled'] as const)

const BookingRow = Schema.Struct({
  resourceId: ResourceId,
  slotId: SlotId,
  status: BookingStatus.schema,
})

const BookingList = Arr.keyed(
  BookingRow,
  Key.by(row => [row.resourceId, row.slotId]),
)

const BookingKeySchema = Schema.Tuple([ResourceId, SlotId])

const State = Schema.Struct({
  bookings: BookingList,
})

const PatchBookingStatus = Transition.make({
  state: State,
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

const PatchWithSupplied = Transition.make({
  state: State,
  input: Schema.Struct({
    resourceId: ResourceId,
    slotId: SlotId,
    status: BookingStatus.schema,
  }),
  supplied: { now: Schema.Int },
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

const BookingMachine = Machine.make({
  state: State,
  start: { bookings: Keyed.empty(BookingList) },
  transitions: {
    PatchBookingStatus,
    PatchWithSupplied,
  },
})

test('Sql.toKeyedUpdate accepts Transition.make and Machine arms under exactOptionalPropertyTypes', () => {
  const pgTable = Result.getOrThrow(
    Sql.toKeyedTable('bookings', BookingList, {
      dialect: 'postgres',
      references: [
        [ResourceId, { table: 'resources' }],
        [SlotId, { table: 'slots' }],
      ],
    }),
  )
  const sqTable = Result.getOrThrow(
    Sql.toKeyedTable('bookings', BookingList, {
      dialect: 'sqlite',
      references: [
        [ResourceId, { table: 'resources' }],
        [SlotId, { table: 'slots' }],
      ],
    }),
  )

  const roomA = Id.value(ResourceId, 'res_1')
  const slot1 = Id.value(SlotId, 'slot_1')

  const pgRes = Sql.toKeyedUpdate(pgTable, PatchBookingStatus, {
    resourceId: roomA,
    slotId: slot1,
    status: 'confirmed',
  })
  const sqRes = Sql.toKeyedUpdate(sqTable, PatchBookingStatus, {
    resourceId: roomA,
    slotId: slot1,
    status: 'confirmed',
  })
  const armRes = Sql.toKeyedUpdate(pgTable, BookingMachine.transitions.PatchBookingStatus, {
    resourceId: roomA,
    slotId: slot1,
    status: 'confirmed',
  })
  const suppliedRes = Sql.toKeyedUpdate(
    pgTable,
    PatchWithSupplied,
    { resourceId: roomA, slotId: slot1, status: 'confirmed' },
    { supplied: { now: 1 } },
  )
  const suppliedArmRes = Sql.toKeyedUpdate(
    pgTable,
    BookingMachine.transitions.PatchWithSupplied,
    { resourceId: roomA, slotId: slot1, status: 'confirmed' },
    { supplied: { now: 1 } },
  )
  // @ts-expect-error a transition with supplied values needs them
  Sql.toKeyedUpdate(pgTable, PatchWithSupplied, {
    resourceId: roomA,
    slotId: slot1,
    status: 'confirmed',
  })
  Sql.toKeyedUpdate(
    pgTable,
    PatchWithSupplied,
    { resourceId: roomA, slotId: slot1, status: 'confirmed' },
    // @ts-expect-error `now` is an Int, not a string
    { supplied: { now: 'x' } },
  )
  Sql.toKeyedUpdate(
    pgTable,
    PatchWithSupplied,
    // @ts-expect-error 'nope' is not a booking status
    { resourceId: roomA, slotId: slot1, status: 'nope' },
    { supplied: { now: 1 } },
  )

  expectTypeOf(pgRes).toMatchTypeOf<Result.Result<Sql.SqlFragment<'postgres'>, unknown>>()
  expectTypeOf(sqRes).toMatchTypeOf<Result.Result<Sql.SqlFragment<'sqlite'>, unknown>>()
  expectTypeOf(armRes).toMatchTypeOf<Result.Result<Sql.SqlFragment<'postgres'>, unknown>>()
  expectTypeOf(suppliedRes).toMatchTypeOf<Result.Result<Sql.SqlFragment<'postgres'>, unknown>>()
  expectTypeOf(suppliedArmRes).toMatchTypeOf<Result.Result<Sql.SqlFragment<'postgres'>, unknown>>()
})

const Address = Schema.Struct({
  city: Text.schema,
  postalCode: Text.schema,
  country: Text.schema,
})
type Address = typeof Address.Type

const CheckoutEnv = Schema.Struct({
  sameAsShipping: Schema.Boolean,
  shipping: Address,
  billing: Schema.NullOr(Address),
})
type CheckoutEnv = typeof CheckoutEnv.Type

test('Rec.with through Expr.when and Opt.getOrElse preserves inferred Expr type', () => {
  const p = Path.from(CheckoutEnv)
  const resolved = pipe(
    Expr.when(p.sameAsShipping, {
      then: p.shipping,
      else: Opt.getOrElse(p.billing, p.shipping),
    }),
    Rec.with({
      postalCode: Str.upperAscii(Str.trim(p.shipping.postalCode)),
      country: 'US',
    }),
  )
  expectTypeOf(resolved).toEqualTypeOf<Expr.Expr<CheckoutEnv, Address>>()
})
