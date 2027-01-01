import { DatabaseSync } from 'node:sqlite'
import { Option, Result, Schema, pipe } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Opt, Path, Rec, Str, Transition } from '@doeixd/metakit'
import { Id, OrderedEnum, Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Sql from '@doeixd/metakit/sql'
import { withRecordSchema } from '../src/ops/recSchema.js'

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
  supplied: { status: BookingStatus.schema },
  apply: ({ state, input, supplied }) => [
    Transition.patch(
      state.bookings,
      Arr.make(BookingKeySchema, [input.resourceId, input.slotId]),
      () => ({
        status: supplied.status,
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

describe('Sql.toKeyedUpdate with Transition.make and Machine arms', () => {
  const roomA = Id.value(ResourceId, 'res_a')
  const slot1 = Id.value(SlotId, 'slot_1')
  const slot2 = Id.value(SlotId, 'slot_2')
  const initialRows = [
    { resourceId: roomA, slotId: slot1, status: 'pending' as const },
    { resourceId: roomA, slotId: slot2, status: 'pending' as const },
  ]

  it('lowers Transition.make and Machine arms to matching SQL UPDATEs on SQLite', () => {
    const table = Result.getOrThrow(
      Sql.toKeyedTable('bookings', BookingList, {
        dialect: 'sqlite',
        references: [
          [ResourceId, { table: 'resources' }],
          [SlotId, { table: 'slots' }],
        ],
      }),
    )

    const input = { resourceId: roomA, slotId: slot2, status: 'confirmed' as const }
    const fromTransition = Result.getOrThrow(Sql.toKeyedUpdate(table, PatchBookingStatus, input))
    const fromArm = Result.getOrThrow(
      Sql.toKeyedUpdate(table, BookingMachine.transitions.PatchBookingStatus, input),
    )

    expect(fromArm).toEqual(fromTransition)

    const sqlite = new DatabaseSync(':memory:')
    try {
      sqlite.exec('CREATE TABLE resources (id TEXT PRIMARY KEY)')
      sqlite.exec('CREATE TABLE slots (id TEXT PRIMARY KEY)')
      sqlite.exec("INSERT INTO resources VALUES ('res_a')")
      sqlite.exec("INSERT INTO slots VALUES ('slot_1'), ('slot_2')")
      sqlite.exec(table.create)
      const ins = sqlite.prepare(
        'INSERT INTO bookings ("resourceId", "slotId", "status") VALUES (?, ?, ?)',
      )
      for (const row of initialRows) ins.run(row.resourceId, row.slotId, row.status)

      sqlite.prepare(fromArm.text).run(...fromArm.params)
      const stored = sqlite
        .prepare(`SELECT "resourceId", "slotId", "status" FROM bookings ${table.orderBy}`)
        .all()

      const expected = Result.getOrThrow(
        Transition.step(
          PatchBookingStatus,
          { bookings: Keyed.make(BookingList, initialRows) },
          input,
        ),
      ).state.bookings
      expect(stored).toEqual(Keyed.toArray(expected))
    } finally {
      sqlite.close()
    }
  })

  it('lowers a transition with supplied values, writing what Transition.step writes', () => {
    const table = Result.getOrThrow(
      Sql.toKeyedTable('bookings', BookingList, {
        dialect: 'sqlite',
        references: [
          [ResourceId, { table: 'resources' }],
          [SlotId, { table: 'slots' }],
        ],
      }),
    )
    const input = { resourceId: roomA, slotId: slot1, status: 'pending' as const }
    const supplied = { status: 'cancelled' as const }
    const update = Result.getOrThrow(
      Sql.toKeyedUpdate(table, PatchWithSupplied, input, { supplied }),
    )
    const fromArm = Result.getOrThrow(
      Sql.toKeyedUpdate(table, BookingMachine.transitions.PatchWithSupplied, input, { supplied }),
    )
    expect(fromArm).toEqual(update)
    const sqlite = new DatabaseSync(':memory:')
    try {
      sqlite.exec('CREATE TABLE resources (id TEXT PRIMARY KEY)')
      sqlite.exec('CREATE TABLE slots (id TEXT PRIMARY KEY)')
      sqlite.exec("INSERT INTO resources VALUES ('res_a')")
      sqlite.exec("INSERT INTO slots VALUES ('slot_1'), ('slot_2')")
      sqlite.exec(table.create)
      const ins = sqlite.prepare(
        'INSERT INTO bookings ("resourceId", "slotId", "status") VALUES (?, ?, ?)',
      )
      for (const row of initialRows) ins.run(row.resourceId, row.slotId, row.status)
      sqlite.prepare(update.text).run(...update.params)
      const stored = sqlite
        .prepare(`SELECT "resourceId", "slotId", "status" FROM bookings ${table.orderBy}`)
        .all()
      const expected = Result.getOrThrow(
        Transition.step(
          PatchWithSupplied,
          { bookings: Keyed.make(BookingList, initialRows) },
          input,
          supplied,
        ),
      ).state.bookings
      expect(stored).toEqual(Keyed.toArray(expected))
    } finally {
      sqlite.close()
    }
  })

  it('refuses a transition missing its supplied values, as Transition.step does', () => {
    const table = Result.getOrThrow(
      Sql.toKeyedTable('bookings', BookingList, {
        dialect: 'postgres',
        references: [
          [ResourceId, { table: 'resources' }],
          [SlotId, { table: 'slots' }],
        ],
      }),
    )
    const input = { resourceId: roomA, slotId: slot1, status: 'cancelled' as const }
    // @ts-expect-error a transition with supplied values needs them; the runtime refuses too
    const failed = Sql.toKeyedUpdate(table, PatchWithSupplied, input)
    expect(
      Result.isFailure(failed) &&
        failed.failure instanceof Transition.Refused &&
        failed.failure.why._tag,
    ).toBe('Supplied')
  })
})

const Address = Schema.Struct({
  city: Text.schema,
  postalCode: Text.schema,
  country: Text.schema,
})

const OtherRecord = Schema.Struct({
  label: Text.schema,
  code: Text.schema,
  region: Text.schema,
})

const CheckoutEnv = Schema.Struct({
  sameAsShipping: Schema.Boolean,
  nullableFlag: Schema.NullOr(Schema.Boolean),
  shipping: Address,
  billing: Schema.NullOr(Address),
  optionalBilling: Schema.Option(Address),
  other: OtherRecord,
})

describe('Rec.with preserves struct schema through Expr.when and Opt.getOrElse', () => {
  const p = Path.from(CheckoutEnv)
  const shipping = { city: 'Portland', postalCode: ' 97201 ', country: ' us ' }
  const billing = { city: 'Seattle', postalCode: ' 98101 ', country: ' ca ' }
  const baseEnv = {
    sameAsShipping: false,
    nullableFlag: true,
    shipping,
    billing,
    optionalBilling: Option.some(billing),
    other: { label: 'x', code: 'y', region: 'z' },
  }

  it('supports Expr.when + Opt.getOrElse piped into Rec.with and evaluates identically to reference', () => {
    const chosen = Expr.when(p.sameAsShipping, {
      then: p.shipping,
      else: Opt.getOrElse(p.billing, p.shipping),
    })
    expect(Option.isSome(Rec.schemaOf(chosen))).toBe(true)

    const updated = pipe(
      chosen,
      Rec.with({
        postalCode: Str.upperAscii(Str.trim(Rec.get(chosen, r => r.postalCode))),
        country: Str.upperAscii(Str.trim(Rec.get(chosen, r => r.country))),
      }),
    )

    // sameAsShipping = true -> uses shipping
    expect(Expr.eval(updated, { ...baseEnv, sameAsShipping: true })).toEqual({
      city: 'Portland',
      postalCode: '97201',
      country: 'US',
    })
    // sameAsShipping = false, billing present -> uses billing
    expect(Expr.eval(updated, { ...baseEnv, sameAsShipping: false, billing })).toEqual({
      city: 'Seattle',
      postalCode: '98101',
      country: 'CA',
    })
    // sameAsShipping = false, billing null -> falls back to shipping
    expect(Expr.eval(updated, { ...baseEnv, sameAsShipping: false, billing: null })).toEqual({
      city: 'Portland',
      postalCode: '97201',
      country: 'US',
    })
  })

  it('supports Opt.getOrElse over Schema.Option(Address) piped into Rec.with', () => {
    const expr = pipe(Opt.getOrElse(p.optionalBilling, p.shipping), Rec.with({ country: 'GB' }))
    expect(Expr.eval(expr, { ...baseEnv, optionalBilling: Option.some(billing) })).toEqual({
      ...billing,
      country: 'GB',
    })
    expect(Expr.eval(expr, { ...baseEnv, optionalBilling: Option.none() })).toEqual({
      ...shipping,
      country: 'GB',
    })
  })

  it('preserves null propagation when Expr.when condition is null', () => {
    const chosen = Expr.when(p.nullableFlag, {
      then: p.shipping,
      else: Opt.getOrElse(p.billing, p.shipping),
    })
    const updated = pipe(chosen, Rec.with({ country: 'DE' }))
    expect(Expr.eval(updated, { ...baseEnv, nullableFlag: null })).toBeNull()
    expect(Expr.eval(updated, { ...baseEnv, nullableFlag: true })).toEqual({
      ...shipping,
      country: 'DE',
    })
  })

  it('preserves struct schema across Rec.make / Rec.with mixed with paths in Expr.when, Opt.getOrElse, and Opt.map', () => {
    const fallback = Rec.make(Address, { city: 'Austin', postalCode: '73301', country: 'US' })
    const fromCoalesce = pipe(Opt.getOrElse(p.billing, fallback), Rec.with({ country: 'MX' }))
    expect(Expr.eval(fromCoalesce, { ...baseEnv, billing: null })).toEqual({
      city: 'Austin',
      postalCode: '73301',
      country: 'MX',
    })
    expect(Expr.eval(fromCoalesce, { ...baseEnv, billing })).toEqual({
      ...billing,
      country: 'MX',
    })

    const fromWhen = pipe(
      Expr.when(p.sameAsShipping, {
        then: fallback,
        else: p.shipping,
      }),
      Rec.with({ city: 'Denver' }),
    )
    expect(Expr.eval(fromWhen, { ...baseEnv, sameAsShipping: true })).toEqual({
      city: 'Denver',
      postalCode: '73301',
      country: 'US',
    })

    const fromMap = pipe(
      Opt.map(p.billing, b => Rec.with(b, { city: 'Boston' })),
      Rec.with({ country: 'FR' }),
    )
    expect(Expr.eval(fromMap, { ...baseEnv, billing })).toEqual({
      city: 'Boston',
      postalCode: ' 98101 ',
      country: 'FR',
    })
    expect(Expr.eval(fromMap, { ...baseEnv, billing: null })).toBeNull()

    const fromMapMake = pipe(
      Opt.map(p.billing, () => fallback),
      Rec.with({ country: 'JP' }),
    )
    expect(Expr.eval(fromMapMake, { ...baseEnv, billing })).toEqual({
      city: 'Austin',
      postalCode: '73301',
      country: 'JP',
    })
    expect(Expr.eval(fromMapMake, { ...baseEnv, billing: null })).toBeNull()
  })

  it('keeps each record Schema where two expressions share one node', () => {
    const made = Rec.make(Address, { city: 'Austin', postalCode: '73301', country: 'US' })
    const asAddress = withRecordSchema(
      Expr.fromNode<unknown, typeof Address.Type>(Path.nodeOf(made)),
      Address,
    )
    const asOther = withRecordSchema(
      Expr.fromNode<unknown, typeof OtherRecord.Type>(Path.nodeOf(made)),
      OtherRecord,
    )
    const fieldsOf = (record: Expr.Expr<never, unknown>) =>
      Option.map(Rec.schemaOf(record), struct => Object.keys(struct.fields))

    const addressChosen = Expr.when(p.sameAsShipping, { then: asAddress, else: p.shipping })
    const otherChosen = Expr.when(p.sameAsShipping, { then: asOther, else: p.other })
    expect(fieldsOf(Opt.getOrElse(asAddress, p.shipping))).toEqual(
      Option.some(['city', 'postalCode', 'country']),
    )
    expect(fieldsOf(Opt.getOrElse(asOther, p.other))).toEqual(
      Option.some(['label', 'code', 'region']),
    )
    expect(fieldsOf(addressChosen)).toEqual(Option.some(['city', 'postalCode', 'country']))
    expect(fieldsOf(otherChosen)).toEqual(Option.some(['label', 'code', 'region']))
    // One expression knowing one node by two Schemas knows it by neither.
    expect(fieldsOf(Expr.when(p.sameAsShipping, { then: asAddress, else: asOther }))).toEqual(
      Option.none(),
    )
    expect(
      Expr.eval(pipe(addressChosen, Rec.with({ city: 'Denver' })), {
        ...baseEnv,
        sameAsShipping: true,
      }),
    ).toEqual({ city: 'Denver', postalCode: '73301', country: 'US' })
  })

  it('passes a record Schema on through Arr.find and Opt.match', () => {
    const fallback = Rec.make(Address, { city: 'Austin', postalCode: '73301', country: 'US' })
    const q = Path.from(Schema.Struct({ cities: Schema.Array(Text.schema) }))
    const found = pipe(
      Arr.find(
        q.cities,
        () => true,
        () => fallback,
      ),
      Rec.with({ country: 'MX' }),
    )
    expect(Expr.eval(found, { cities: ['x'] })).toEqual({
      city: 'Austin',
      postalCode: '73301',
      country: 'MX',
    })
    const matched = pipe(
      Opt.match(p.billing, { onSome: () => fallback, onNone: () => fallback }),
      Rec.with({ city: 'Reno' }),
    )
    expect(Expr.eval(matched, { ...baseEnv, billing: null })).toEqual({
      city: 'Reno',
      postalCode: '73301',
      country: 'US',
    })
  })

  it('refuses Rec.with when Expr.when branches have incompatible struct schemas', () => {
    const mixed = Expr.when(p.sameAsShipping, {
      then: p.shipping,
      else: p.other,
    })
    expect(Option.isNone(Rec.schemaOf(mixed))).toBe(true)
    expect(() =>
      pipe(
        mixed as unknown as Expr.Expr<typeof CheckoutEnv.Type, typeof Address.Type>,
        Rec.with({ city: 'X' }),
      ),
    ).toThrow(/expected a struct path or record expression/)
  })
})
