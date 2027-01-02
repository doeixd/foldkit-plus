/**
 * A fraction beside an integer term is the number it is: Postgres casts the
 * parameter `double precision`, so it takes no type from the column it meets.
 * Every operator over numbers, on each type an integer column may have, is held
 * to evaluation on PGlite and node:sqlite.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { drizzle as drizzleLite } from 'drizzle-orm/node-sqlite'
import * as lite from 'drizzle-orm/sqlite-core'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { Eq, Expr, Num, Opt, Ord, Path, Str } from '@doeixd/metakit'
import * as Drizzle from '../src/index.js'

const Row = Schema.Struct({ id: Schema.Int, n: Schema.NullOr(Schema.Int), s: Schema.String })
const { row } = Path.forSchema(Schema.Struct({ row: Row }))
const terms = Object.entries({
  'n + 0.5': Num.add(row.n, 0.5),
  '0.5 - n': Num.sub(0.5, row.n),
  'n * 1.5': Num.mul(row.n, 1.5),
  'n * 3 + 0.25': Num.add(Num.mul(row.n, 3), 0.25),
  'n > 0.5': Ord.gt(row.n, 0.5),
  '0.5 >= n': Ord.gte(0.5, row.n),
  'n < 9007199254740990.5': Ord.lt(row.n, 9007199254740990.5),
  'n is 0.5': Eq.is(row.n, 0.5),
  'n is not 0.5': Eq.isNot(row.n, 0.5),
  'n equals 0.5': Eq.equals(row.n, 0.5),
  'n is one of 1, 0.5': Eq.oneOf(row.n, [1, 0.5]),
  'n is among 1, 0.5, null': Eq.among(row.n, [1, 0.5, null]),
  'n or 0.5': Opt.getOrElse(row.n, 0.5),
  '(n or 0.5) + 1': Num.add(Opt.getOrElse(row.n, 0.5), 1),
  'the length of s > 1.5': Ord.gt(Str.len(row.s), 1.5),
})

const rows: ReadonlyArray<typeof Row.Type> = [0, 1, 2, -3, null, Number.MAX_SAFE_INTEGER, -1].map(
  (n, id) => ({ id, n, s: 'a'.repeat(id) }),
)

/** The answers evaluation gives of each row, a refusal as SQL answers one. */
const wanted = (term: Expr.Expr<{ readonly row: typeof Row.Type }, unknown>) =>
  rows.map(held => Result.getOrNull(Expr.evalResult(term, { row: held })))

let client: PGlite
beforeAll(async () => {
  client = await PGlite.create()
}, 60_000)
afterAll(() => client.close())

const columns = {
  integer: () => pg.bigint('n', { mode: 'number' }),
  numeric: () => pg.numeric('n', { mode: 'number' }),
}

it.each(['integer', 'numeric'] as const)('postgres, over a column of %s', async type => {
  const table = pg.pgTable('held', { id: pg.integer('id'), n: columns[type](), s: pg.text('s') })
  const db = drizzlePg({ client })
  await client.exec(
    `DROP TABLE IF EXISTS "held"; CREATE TABLE "held" ("id" integer, "n" ${table.n.getSQLType()}, "s" text)`,
  )
  for (const { id, n, s } of rows)
    await client.query('INSERT INTO "held" VALUES ($1, $2, $3)', [id, n, s])
  for (const [name, term] of terms) {
    const value = Result.getOrThrow(Drizzle.toValue(term, table, { dialect: 'postgres' }))
    const given = await db.select({ value }).from(table).orderBy(table.id)
    expect({ [name]: given.map(each => each.value) }).toEqual({ [name]: wanted(term) })
  }
})

it('sqlite', () => {
  const table = lite.sqliteTable('held', {
    id: lite.integer('id'),
    n: lite.integer('n'),
    s: lite.text('s'),
  })
  const base = new DatabaseSync(':memory:')
  const db = drizzleLite({ client: base })
  base.exec('CREATE TABLE "held" ("id" integer, "n" integer, "s" text)')
  for (const { id, n, s } of rows) db.run(sql`INSERT INTO "held" VALUES (${id}, ${n}, ${s})`)
  for (const [name, term] of terms) {
    const value = Result.getOrThrow(Drizzle.toValue(term, table, { dialect: 'sqlite' }))
    const given = db.select({ value }).from(table).orderBy(table.id).all()
    const answers = wanted(term).map(each => (typeof each === 'boolean' ? Number(each) : each))
    expect({ [name]: given.map(each => each.value) }).toEqual({ [name]: answers })
  }
  base.close()
})
