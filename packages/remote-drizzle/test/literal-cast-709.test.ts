/**
 * An integer literal reaches the database as an integer, on SQLite and
 * Postgres (metakit #709, items 8 and 12): SQLite's drivers bind every number as
 * REAL, so a literal divisor near 2^53 made `Num.div` fractional and a literal
 * factor made `Decimal.mul` answer 1e-16. This package renders metakit's Value
 * pieces itself, so it writes the cast the piece asks for. metakit's own division casts its
 * operands besides; the SQL of an application's operator has the literal as it is given.
 * `pnpm mutate packages/remote-drizzle/test/literal-cast-709.mutations.ts`.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { sql, type SQL } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer as pgInteger, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Schema } from 'effect'
import { Entity, Expr, Operators } from 'foldkit-entity'
import { Num, Ord } from '@doeixd/metakit'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compilePredicates, DrizzleOperators, entity } from '../src/index.js'

postgres()

const MAX = Number.MAX_SAFE_INTEGER

const Cell = Entity.define('Cell', Schema.Struct({ id: Schema.String, n: Schema.Int }))

const liteTable = sqliteTable('cells', { id: text('id').primaryKey(), n: integer('n').notNull() })
const pgCells = pgTable('cells', { id: pgText('id').primaryKey(), n: pgInteger('n').notNull() })

// `n` is an INTEGER on Postgres (int4), so the rows at 2^53 live on SQLite alone.
const rows = [
  { id: 'two', n: 2 },
  { id: 'minus-two', n: -2 },
  { id: 'seven', n: 7 },
]
const sqliteRows = [...rows, { id: 'max', n: MAX }, { id: 'minus-max', n: -MAX }]

/** The ids the reference (JavaScript, exact below 2^53) keeps. */
const kept = (all: ReadonlyArray<{ id: string; n: number }>, keep: (n: number) => boolean) =>
  all.filter(row => keep(row.n)).map(row => row.id)

const n = Expr.field(Cell.fields.n)

/** Whole parts, by the database's own division: whole for two integers, and not for a REAL. */
const quotient = Expr.operator('test.quotient', {
  input: [Schema.Int, Schema.Int],
  output: Schema.Int,
})
/** Half of a number that may hold a fraction, which an integer's cast would drop. */
const half = Expr.operator('test.half', { input: [Schema.Finite], output: Schema.Finite })
const sqlOperators = DrizzleOperators.make(
  DrizzleOperators.implement(half, ({ args: [value] }) => sql`(${value} / 2)`),
  DrizzleOperators.implement(quotient, ({ args: [left, right] }) => sql`(${left} / ${right})`),
)
const operators = {
  sql: sqlOperators,
  memory: Operators.memory(
    Operators.implement(quotient, (left, right) => Math.trunc(left / right)),
    Operators.implement(half, value => value / 2),
  ),
}

const cases = [
  [
    'an application’s operator given a literal',
    Ord.gt(quotient(n, 2), 3),
    (value: number) => Math.trunc(value / 2) > 3,
  ],
  [
    'an application’s operator given a whole number where it takes a fraction',
    Ord.lt(n, half(15)),
    (value: number) => value < 7.5,
  ],
  [
    'a floor division by a literal near 2^53 (#709 item 8)',
    Ord.gt(Num.div(n, MAX, { rounding: 'floor' }), 0),
    (value: number) => Math.floor(value / MAX) > 0,
  ],
  [
    'a ceiling division by a literal near 2^53 (#709 item 8)',
    Ord.gt(Num.div(n, MAX, { rounding: 'ceiling' }), 0),
    (value: number) => Math.ceil(value / MAX) > 0,
  ],
  [
    'an order against a literal past int4 (#709 item 4)',
    Ord.lt(n, MAX),
    (value: number) => value < MAX,
  ],
] as const

let lite: DatabaseSync
let pg: PGlite

beforeAll(async () => {
  lite = new DatabaseSync(':memory:')
  lite.exec('create table cells (id text primary key, n integer not null)')
  for (const row of sqliteRows) lite.prepare('insert into cells values (?, ?)').run(row.id, row.n)
  pg = await PGlite.create()
  await pg.exec('create table cells (id text primary key, n integer not null)')
  for (const row of rows) await pg.query('insert into cells values ($1, $2)', [row.id, row.n])
}, 60_000)

afterAll(async () => {
  lite.close()
  await pg.close()
})

describe.each(cases)('%s', (_, predicate, keep) => {
  it('keeps the rows the reference keeps, on SQLite', async () => {
    const where: SQL = compilePredicates(
      [predicate],
      { ...entity('Cell', liteTable), operators },
      {},
      'Probe',
      Cell,
    )[0]!
    const found = await drizzle({ client: lite })
      .select({ id: liteTable.id })
      .from(liteTable)
      .where(where)
    expect(found.map(row => row.id).sort()).toEqual(kept(sqliteRows, keep).sort())
  })

  it('keeps the rows the reference keeps, on Postgres', async () => {
    const where: SQL = compilePredicates(
      [predicate],
      { ...entity('Cell', pgCells), operators },
      {},
      'Probe',
      Cell,
    )[0]!
    const found = await drizzlePg({ client: pg })
      .select({ id: pgCells.id })
      .from(pgCells)
      .where(where)
    expect(found.map(row => row.id).sort()).toEqual(kept(rows, keep).sort())
  })
})
