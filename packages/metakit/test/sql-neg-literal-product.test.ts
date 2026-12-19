/**
 * `Num.neg(<literal>)` beside a column (an outside review, row 79). A negated
 * literal reads no row, so it was no integer term and `n * neg(4000)` was
 * lowered as doubles: on Postgres the `bigint` product raised "bigint out of
 * range" at 2^53-1 where evaluation refuses (`unsafe-integer`) and SQL answers
 * NULL. Each case on SQLite (`node:sqlite`) and Postgres (PGlite), as a value,
 * a filter, and through Drizzle's `toWhere` and `toUpdate`.
 * `pnpm mutate packages/metakit/test/sql-neg-literal-product.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { bigint, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { integer, sqliteTable, text as sqliteText } from 'drizzle-orm/sqlite-core'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Sql from '@doeixd/metakit/sql'

const MAX = Number.MAX_SAFE_INTEGER
const dialects = ['postgres', 'sqlite'] as const

const Row = Schema.Struct({
  id: Schema.String,
  n: Schema.NullOr(Schema.Int),
  r: Schema.NullOr(Schema.Int),
})
type Row = typeof Row.Type
const UNTOUCHED = -7
const rows: ReadonlyArray<Row> = [
  { id: 'a', n: MAX, r: UNTOUCHED },
  { id: 'b', n: -MAX, r: UNTOUCHED },
  { id: 'c', n: 0, r: UNTOUCHED },
  { id: 'd', n: 7, r: UNTOUCHED },
  { id: 'e', n: -3, r: UNTOUCHED },
  { id: 'f', n: null, r: UNTOUCHED },
  { id: 'g', n: 2_251_799_813_685_248, r: UNTOUCHED },
]

const { row } = Path.forEnv({ row: Row })
type X = Expr.Expr<{ readonly row: Row }, number | null>

const build = <Env>(
  n: Expr.Expr<Env, number | null>,
): ReadonlyArray<readonly [name: string, expr: Expr.Expr<Env, number | null>]> => [
  ['mul(n, neg(4000))', Num.mul(n, Num.neg(4000))],
  ['mul(neg(4000), n)', Num.mul(Num.neg(4000), n)],
  ['mul(n, neg(3))', Num.mul(n, Num.neg(3))],
  ['mul(n, neg(1))', Num.mul(n, Num.neg(1))],
  ['mul(mul(n, neg(1)), n)', Num.mul(Num.mul(n, Num.neg(1)), n)],
  ['mul(n, neg(neg(2)))', Num.mul(n, Num.neg(Num.neg(2)))],
  ['mul(n, add(neg(2), neg(2)))', Num.mul(n, Num.add(Num.neg(2), Num.neg(2)))],
  ['add(n, neg(1))', Num.add(n, Num.neg(1))],
  ['add(n, neg(MAX))', Num.add(n, Num.neg(MAX))],
  ['sub(n, neg(5))', Num.sub(n, Num.neg(5))],
  ['sub(neg(MAX), n)', Num.sub(Num.neg(MAX), n)],
  ['add(neg(1), neg(2)), no column', Num.add(Num.neg(1), Num.neg(2))],
  ['add(mul(n, neg(2)), neg(3))', Num.add(Num.mul(n, Num.neg(2)), Num.neg(3))],
]
const cases = build(row.n)
const pick = <E>(list: ReadonlyArray<readonly [string, E]>, name: string): E =>
  list.find(([each]) => each === name)![1]

/** What evaluation gives; a refusal is NULL, which is how SQL writes one. */
const reference = (expr: X, each: Row): number | null =>
  Result.getOrElse(Expr.evalResult(expr, { row: each }), () => null)

const asNumber = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value)

let pg: PGlite
let lite: DatabaseSync
const pgTableRows = pgTable('t', {
  id: pgText('id').primaryKey(),
  n: bigint('n', { mode: 'number' }),
  r: bigint('r', { mode: 'number' }),
})
const liteTableRows = sqliteTable('t', {
  id: sqliteText('id').primaryKey(),
  n: integer('n', { mode: 'number' }),
  r: integer('r', { mode: 'number' }),
})

const selectAll = async (
  dialect: Sql.SqlDialect,
  text: string,
  params: ReadonlyArray<unknown>,
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  dialect === 'postgres'
    ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
    : lite.prepare(text).all(...(params as Array<never>))

beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
  await pg.exec(`CREATE TABLE "t" ("id" TEXT PRIMARY KEY, "n" BIGINT, "r" BIGINT)`)
  lite.exec(`CREATE TABLE "t" ("id" TEXT PRIMARY KEY, "n" INTEGER, "r" INTEGER)`)
  for (const dialect of dialects) {
    for (const each of rows) {
      await selectAll(
        dialect,
        `INSERT INTO "t" VALUES (${dialect === 'postgres' ? '$1, $2, $3' : '?, ?, ?'})`,
        [each.id, each.n, each.r],
      )
    }
  }
}, 60_000)

afterAll(async () => {
  await pg.close()
  lite.close()
})

describe('a negated literal beside a column agrees with evaluation', () => {
  it('the rows reach a refusal and a value', () => {
    const results = rows.map(each => Expr.evalResult(cases[0]![1], { row: each }))
    expect(results.some(Result.isFailure)).toBe(true)
    expect(results.some(Result.isSuccess)).toBe(true)
  })

  it.each(dialects.flatMap(dialect => cases.map(([name, expr]) => [dialect, name, expr] as const)))(
    '%s, %s, selected',
    async (dialect, _, expr) => {
      const fragment = Result.getOrThrow(Sql.toValue(expr, { dialect }))
      const found = await selectAll(
        dialect,
        `SELECT ${fragment.text} AS "v" FROM "t" ORDER BY "id"`,
        fragment.params,
      )
      expect(found.map(each => asNumber(each['v']))).toEqual(
        rows.map(each => reference(expr, each)),
      )
    },
  )

  it.each(dialects.flatMap(dialect => cases.map(([name, expr]) => [dialect, name, expr] as const)))(
    '%s, %s, as a filter',
    async (dialect, _, expr) => {
      const predicate = Ord.gt(expr, 0)
      const where = Result.getOrThrow(Sql.toWhere(predicate, { dialect }))
      const found = await selectAll(
        dialect,
        `SELECT "id" FROM "t" WHERE ${where.text} ORDER BY "id"`,
        where.params,
      )
      expect(found.map(each => each['id'])).toEqual(
        rows.filter(each => (reference(expr, each) ?? 0) > 0).map(each => each.id),
      )
    },
  )

  it.each(cases)('through Drizzle toWhere, %s', async (_, expr) => {
    const predicate = Ord.gt(expr, 0)
    const expected = rows.filter(each => (reference(expr, each) ?? 0) > 0).map(each => each.id)
    const onPg = Result.getOrThrow(Drizzle.toWhere(predicate, pgTableRows))
    const foundPg = await drizzlePg({ client: pg })
      .select({ id: pgTableRows.id })
      .from(pgTableRows)
      .where(onPg)
      .orderBy(pgTableRows.id)
    expect(foundPg.map(each => each.id)).toEqual(expected)
    const onLite = Result.getOrThrow(
      Drizzle.toWhere(predicate, liteTableRows, { dialect: 'sqlite' }),
    )
    const foundLite = await drizzleSqlite({ client: lite })
      .select({ id: liteTableRows.id })
      .from(liteTableRows)
      .where(onLite)
      .orderBy(liteTableRows.id)
    expect(foundLite.map(each => each.id)).toEqual(expected)
  })

  describe('an UPDATE storing the value', () => {
    const storing = (name: string) =>
      Transition.make({
        state: Row,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.r, pick(build(state.n), name))],
      })
    // A refused row keeps what it held.
    const stored = (expr: X) =>
      rows.map(each => {
        const result = Expr.evalResult(expr, { row: each })
        return Result.isFailure(result) ? UNTOUCHED : result.success
      })
    const reset = (dialect: Sql.SqlDialect) =>
      selectAll(dialect, `UPDATE "t" SET "r" = ${UNTOUCHED}`, [])

    it.each(
      dialects.flatMap(dialect => cases.map(([name, expr]) => [dialect, name, expr] as const)),
    )('%s, %s, as text', async (dialect, name, expr) => {
      await reset(dialect)
      const update = Result.getOrThrow(Sql.toUpdate('t', storing(name), {}, { dialect }))
      await selectAll(dialect, update.text, update.params)
      const found = await selectAll(dialect, `SELECT "r" FROM "t" ORDER BY "id"`, [])
      expect(found.map(each => asNumber(each['r']))).toEqual(stored(expr))
    })

    it.each(cases)('through Drizzle toUpdate, %s', async (name, expr) => {
      await reset('postgres')
      const onPg = Result.getOrThrow(Drizzle.toUpdate(storing(name), {}, pgTableRows))
      await drizzlePg({ client: pg }).update(pgTableRows).set(onPg.set).where(onPg.where)
      expect(
        (await selectAll('postgres', `SELECT "r" FROM "t" ORDER BY "id"`, [])).map(each =>
          asNumber(each['r']),
        ),
      ).toEqual(stored(expr))
      await reset('sqlite')
      const onLite = Result.getOrThrow(
        Drizzle.toUpdate(storing(name), {}, liteTableRows, { dialect: 'sqlite' }),
      )
      await drizzleSqlite({ client: lite })
        .update(liteTableRows)
        .set(onLite.set)
        .where(onLite.where)
      expect(
        (await selectAll('sqlite', `SELECT "r" FROM "t" ORDER BY "id"`, [])).map(each =>
          asNumber(each['r']),
        ),
      ).toEqual(stored(expr))
    })
  })
})
