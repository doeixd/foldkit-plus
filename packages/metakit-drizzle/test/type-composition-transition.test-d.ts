/**
 * The type composition table for `Transition`: a constructor's output into
 * each consumer, written as a user writes it (the constructor inline, a
 * literal input, no annotation, no cast) under the package's own
 * `exactOptionalPropertyTypes: true`. W12 item 69 phase 1, design §3.
 *
 * Step 1 holds the starting rows, the type defects of the dogfood triage table
 * (D1, D2, D6, D9 and D10 here; the others are in their family's table). The
 * constructor rows, the `Top` line, the union rows and the rest of the consumer
 * rows arrive with the step that gives `Transition` its alias. The census
 * reads this file's `row(…)` and `made(…)` references and its `OPEN(…)` markers.
 */
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Result, Schema } from 'effect'
import { Arr, Ord, Path, Transition } from '@doeixd/metakit'
import * as AggregatesSql from '@doeixd/metakit/aggregates/sql'
import * as Aggregates from '@doeixd/metakit/aggregates'
import * as Drizzle from '../src/index.js'
import * as Key from '@doeixd/metakit/key'
import * as Machine from '@doeixd/metakit/machine'
import * as Sql from '@doeixd/metakit/sql'
import { expectTypeOf } from 'vitest'
import { made, row } from '../../metakit/test/support/typeRows.js'

const Status = Schema.Literals(['open', 'decided', 'closed'])
const Doc = Schema.Struct({ id: Schema.String, status: Status, at: Schema.Int })

made(Transition.make, () => {
  const SetStatus = Transition.make({
    state: Doc,
    input: Schema.Struct({ status: Status }),
    apply: ({ state, input }) => [Transition.set(state.status, input.status)],
  })
  expectTypeOf<Machine.InputOf<typeof SetStatus>>().toEqualTypeOf<{
    readonly status: 'open' | 'decided' | 'closed'
  }>()
})

// D1: a transition with supplied values, inline, into the keyed update door.
const Booking = Schema.Struct({ tenant: Schema.String, sku: Schema.String, status: Status })
const BookingList = Arr.keyed(
  Booking,
  Key.by(each => [each.tenant, each.sku]),
)
const BookingKey = Schema.Tuple([Schema.String, Schema.String])
const Bookings = Schema.Struct({ bookings: BookingList })

row(Sql.toKeyedUpdate, () => {
  const table = Result.getOrThrow(Sql.toKeyedTable('bookings', BookingList, { dialect: 'sqlite' }))
  const Patch = Transition.make({
    state: Bookings,
    input: Schema.Struct({ tenant: Schema.String, sku: Schema.String, status: Status }),
    supplied: { now: Schema.Int },
    apply: ({ state, input }) => [
      Transition.patch(state.bookings, Arr.make(BookingKey, [input.tenant, input.sku]), () => ({
        status: input.status,
      })),
    ],
  })
  Sql.toKeyedUpdate(
    table,
    Patch,
    { tenant: 'acme', sku: 'a', status: 'open' },
    { supplied: { now: 1 } },
  )
  Sql.toKeyedUpdate(
    table,
    Patch,
    // @ts-expect-error 'nope' is not a status
    { tenant: 'acme', sku: 'a', status: 'nope' },
    { supplied: { now: 1 } },
  )
})

// D2 and D9: a literal-union input stays a literal union; supplied values are typed by the transition.
const SetStatus = Transition.make({
  state: Doc,
  input: Schema.Struct({ status: Status }),
  apply: ({ state, input }) => [Transition.set(state.status, input.status)],
})
const Stamp = Transition.make({
  state: Doc,
  input: Schema.Struct({ status: Status }),
  supplied: { now: Schema.Int },
  apply: ({ state, input, supplied }) => [
    Transition.set(state.status, input.status),
    Transition.set(state.at, supplied.now),
  ],
})

row(Sql.toUpdate, () => {
  Sql.toUpdate('docs', SetStatus, { status: 'decided' })
  Sql.toUpdate(
    'docs',
    SetStatus,
    // @ts-expect-error 'unknown' is not a status
    { status: 'unknown' },
  )
  Sql.toUpdate('docs', Stamp, { status: 'open' }, { supplied: { now: 1 } })
  Sql.toUpdate(
    'docs',
    Stamp,
    { status: 'open' },
    // @ts-expect-error `now` is an Int, not a string
    { supplied: { now: 'x' } },
  )
})

// D10: the Drizzle door checks the literal-union input against the transition's input.
const docs = sqliteTable('docs', { id: text('id'), status: text('status'), at: integer('at') })

row(Drizzle.toUpdate, () => {
  Drizzle.toUpdate(SetStatus, { status: 'open' }, docs)
  Drizzle.toUpdate(
    SetStatus,
    // @ts-expect-error 'nope' is not a status
    { status: 'nope' },
    docs,
  )
})

// D6: the dialect types what a statement binds, in every overload that takes it.
const Row = Schema.Struct({ id: Schema.String, count: Schema.Int })
const Env = Schema.Struct({ row: Row })
const $ = Path.forSchema(Env)

row(Sql.toWhere, () => {
  const sqlite = Sql.toWhere(Ord.gt($.row.count, 0), { dialect: 'sqlite' })
  if (Result.isSuccess(sqlite))
    expectTypeOf(sqlite.success.params).toEqualTypeOf<ReadonlyArray<string | number>>()
  const postgres = Sql.toWhere(Ord.gt($.row.count, 0), { dialect: 'postgres' })
  if (Result.isSuccess(postgres))
    expectTypeOf(postgres.success.params).toEqualTypeOf<ReadonlyArray<Sql.SqlParam<'postgres'>>>()
})

row(AggregatesSql.toSql, () => {
  const total = Aggregates.sum(Row, each => each.count)
  const sqlite = AggregatesSql.toSql(total, {
    dialect: 'sqlite',
    sqliteSum: { maxRows: 1000, maxAbsContribution: 1000 },
  })
  if (Result.isSuccess(sqlite))
    expectTypeOf(sqlite.success.value.params).toEqualTypeOf<ReadonlyArray<string | number>>()
})
