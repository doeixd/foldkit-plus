/**
 * The SQL `UPDATE` doors take every transition `Transition.make` builds (#871,
 * item 69 rows D9 and D10): a literal-union input is checked against the
 * transition's input, never inferred from the literal, and a transition with
 * supplied values is taken with its `supplied`, typed by the transition. The
 * migration doors take a migration's supplied values the same way.
 */
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Schema } from 'effect'
import { Rec, Transition } from '@doeixd/metakit'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Migration from '@doeixd/metakit/migration'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'

const Status = Schema.Literals(['open', 'closed'])
const Doc = Schema.Struct({ id: Schema.String, s: Status, at: Schema.Int })

const SetStatus = Transition.make({
  state: Doc,
  input: Schema.Struct({ s: Status }),
  apply: ({ state, input }) => [Transition.set(state.s, input.s)],
})

const Stamp = Transition.make({
  state: Doc,
  input: Schema.Struct({ s: Status }),
  supplied: { now: Schema.Int },
  apply: ({ state, input, supplied }) => [
    Transition.set(state.s, input.s),
    Transition.set(state.at, supplied.now),
  ],
})

const docs = sqliteTable('docs', { id: text('id'), s: text('s'), at: integer('at') })

// D10: a literal-union input is checked against the transition's input.
export const drizzleLiteral = Drizzle.toUpdate(SetStatus, { s: 'open' }, docs)
// @ts-expect-error 'nope' is not an `s` of the transition's input
export const drizzleWrongLiteral = Drizzle.toUpdate(SetStatus, { s: 'nope' }, docs)
export const sqlLiteral = Sql.toUpdate('docs', SetStatus, { s: 'open' })
// @ts-expect-error 'nope' is not an `s` of the transition's input
export const sqlWrongLiteral = Sql.toUpdate('docs', SetStatus, { s: 'nope' })
export const storedLiteral = SqlStored.toUpdate('docs', SetStatus, { s: 'open' })
// @ts-expect-error 'nope' is not an `s` of the transition's input
export const storedWrongLiteral = SqlStored.toUpdate('docs', SetStatus, { s: 'nope' })

// D9: a transition with supplied values is taken with them.
export const sqlSupplied = Sql.toUpdate('docs', Stamp, { s: 'open' }, { supplied: { now: 1 } })
export const sqlSuppliedKeyed = Sql.toUpdate(
  'docs',
  Stamp,
  { s: 'closed' },
  { dialect: 'sqlite', whereId: { field: doc => doc.id, value: 'd1' }, supplied: { now: 2 } },
)
export const drizzleSupplied = Drizzle.toUpdate(Stamp, { s: 'open' }, docs, {
  supplied: { now: 1 },
})
export const storedSupplied = SqlStored.toUpdate(
  'docs',
  Stamp,
  { s: 'open' },
  { supplied: { now: 1 } },
)

// @ts-expect-error a transition with supplied values needs them
export const sqlMissingSupplied = Sql.toUpdate('docs', Stamp, { s: 'open' })
export const sqlWrongSupplied = Sql.toUpdate(
  'docs',
  Stamp,
  { s: 'open' },
  // @ts-expect-error `now` is an Int, not a string
  { supplied: { now: 'x' } },
)
// @ts-expect-error a transition with supplied values needs them
export const drizzleMissingSupplied = Drizzle.toUpdate(Stamp, { s: 'open' }, docs)
export const drizzleWrongSupplied = Drizzle.toUpdate(
  Stamp,
  { s: 'open' },
  docs,
  // @ts-expect-error `now` is an Int, not a string
  { supplied: { now: 'x' } },
)
// @ts-expect-error a transition with supplied values needs them
export const storedMissingSupplied = SqlStored.toUpdate('docs', Stamp, { s: 'open' })
export const storedWrongSupplied = SqlStored.toUpdate(
  'docs',
  Stamp,
  { s: 'open' },
  // @ts-expect-error `now` is an Int, not a string
  { supplied: { now: 'x' } },
)
export const sqlExtraSupplied = Sql.toUpdate(
  'docs',
  SetStatus,
  { s: 'open' },
  // @ts-expect-error a transition with no supplied values takes none
  { supplied: { now: 1 } },
)

// The migration doors: a literal-union supplied value is checked against the migration's.
const Currency = Schema.Literals(['USD', 'EUR'])
const Priced = Schema.Struct({ id: Schema.String, currency: Currency })
const Price = Migration.make({
  from: Schema.Struct({ id: Schema.String }),
  to: Priced,
  supplied: { currency: Currency },
  transform: ({ from, supplied }) => Rec.make(Priced, { id: from.id, currency: supplied.currency }),
})
export const migrationUpdate = Sql.migrationUpdate('t', Price, { supplied: { currency: 'USD' } })
export const migrationSelect = Sql.migrationSelect('t', Price, { supplied: { currency: 'EUR' } })
export const migrationPreflight = Sql.migrationPreflight('t', Price, {
  dialect: 'sqlite',
  supplied: { currency: 'USD' },
})
export const migrationPreflightPartial = Sql.migrationPreflightPartial('t', Price, {
  supplied: { currency: 'USD' },
})
export const migrationWrongSupplied = Sql.migrationUpdate(
  't',
  Price,
  // @ts-expect-error 'JPY' is not a currency of the migration's supplied values
  { supplied: { currency: 'JPY' } },
)
// @ts-expect-error a migration with supplied values needs them
export const migrationMissingSupplied = Sql.migrationSelect('t', Price)
