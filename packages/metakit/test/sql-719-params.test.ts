/**
 * What a statement binds is typed by its dialect (#719): `SqlFragment<D>`'s
 * `params` are `SqlParam<D>`, so `node:sqlite`'s `run` and PGlite's `query`
 * take them with no cast and no checking function. On SQLite a boolean is
 * bound as 1 or 0 and a list as JSON text; Postgres binds both as they are.
 * A `whereId` key passes the check every literal does, so a key no column
 * holds is refused, not bound.
 * `pnpm mutate packages/metakit/test/sql-719-params.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest'
import { Bool, Eq, Expr, Transition } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

const Row = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  open: Schema.Boolean,
  size: Schema.Int,
})
type Row = typeof Row.Type

/** A predicate binding a boolean and numbers. */
const pick = Expr.in({ row: Row }, ({ row }) =>
  Bool.and(Eq.is(row.open, true), Eq.in(row.size, [1, 3, 5])),
)
const Rename = Transition.make({
  state: Row,
  input: Schema.Struct({ name: Schema.String, open: Schema.Boolean }),
  apply: ({ state, input }) => [
    Transition.set(state.name, input.name),
    Transition.set(state.open, input.open),
  ],
})

const rows: ReadonlyArray<Row> = [
  { id: 1, name: 'a', open: true, size: 3 },
  { id: 2, name: 'b', open: true, size: 2 },
  { id: 3, name: 'c', open: false, size: 5 },
]
const columns = `"id" INTEGER PRIMARY KEY, "name" TEXT NOT NULL, "open" BOOLEAN NOT NULL, "size" INTEGER NOT NULL`

describe('params are typed by the dialect (#719)', () => {
  it('types SQLite’s as number or text, and Postgres’s by default', () => {
    const lite = Result.getOrThrow(Sql.toWhere(pick, { dialect: 'sqlite' }))
    expectTypeOf(lite.params).toEqualTypeOf<ReadonlyArray<string | number>>()
    const pg = Result.getOrThrow(Sql.toWhere(pick))
    expectTypeOf(pg.params).toEqualTypeOf<ReadonlyArray<Sql.SqlParam<'postgres'>>>()
    expectTypeOf(pg.params).toEqualTypeOf<
      ReadonlyArray<string | number | boolean | ReadonlyArray<string | number | boolean | null>>
    >()
  })

  it('binds a boolean as 1 or 0 on SQLite, and as it is on Postgres', () => {
    const lite = Result.getOrThrow(Sql.toWhere(pick, { dialect: 'sqlite' }))
    expect(lite.params).toEqual([1, '[1,3,5]'])
    const pg = Result.getOrThrow(Sql.toWhere(pick, { dialect: 'postgres' }))
    expect(pg.params).toEqual([true, '{"1","3","5"}'])
  })

  it('refuses a whereId key no column holds, and binds one that is', () => {
    const update = (value: number) =>
      Sql.toUpdate(
        't',
        Rename,
        { name: 'x', open: true },
        { dialect: 'sqlite', whereId: { field: state => state.id, value } },
      )
    expect(Result.isFailure(update(Number.NaN))).toBe(true)
    expect(Result.getOrThrow(update(2)).params).toContain(2)
  })
})

describe('the drivers take params with no cast', () => {
  let pg: PGlite
  const lite = new DatabaseSync(':memory:')

  beforeAll(async () => {
    pg = await PGlite.create()
    lite.exec(`CREATE TABLE "row" (${columns})`)
    await pg.exec(`CREATE TABLE "row" (${columns})`)
    for (const row of rows) {
      lite
        .prepare('INSERT INTO "row" VALUES (?, ?, ?, ?)')
        .run(row.id, row.name, row.open ? 1 : 0, row.size)
      await pg.query('INSERT INTO "row" VALUES ($1, $2, $3, $4)', [
        row.id,
        row.name,
        row.open,
        row.size,
      ])
    }
  }, 60_000)

  afterAll(async () => {
    lite.close()
    await pg.close()
  })

  it('selects with a predicate on SQLite', () => {
    const where = Result.getOrThrow(Sql.toWhere(pick, { dialect: 'sqlite' }))
    const found = lite.prepare(`SELECT "id" FROM "row" WHERE ${where.text}`).all(...where.params)
    expect(found.map(each => each['id'])).toEqual([1])
  })

  it('selects with a predicate on Postgres', async () => {
    const where = Result.getOrThrow(Sql.toWhere(pick, { dialect: 'postgres' }))
    const found = await pg.query<{ id: number }>(`SELECT "id" FROM "row" WHERE ${where.text}`, [
      ...where.params,
    ])
    expect(found.rows.map(each => each.id)).toEqual([1])
  })

  it('updates one row on SQLite and on Postgres', async () => {
    const input = { name: 'renamed', open: false }
    const lited = Result.getOrThrow(
      Sql.toUpdate('row', Rename, input, {
        dialect: 'sqlite',
        whereId: { field: state => state.id, value: 3 },
      }),
    )
    lite.prepare(lited.text).run(...lited.params)
    expect(lite.prepare('SELECT "name", "open" FROM "row" WHERE "id" = 3').get()).toEqual({
      name: 'renamed',
      open: 0,
    })
    const pged = Result.getOrThrow(
      Sql.toUpdate('row', Rename, input, {
        dialect: 'postgres',
        whereId: { field: state => state.id, value: 3 },
      }),
    )
    await pg.query(pged.text, [...pged.params])
    const after = await pg.query('SELECT "name", "open" FROM "row" WHERE "id" = 3')
    expect(after.rows).toEqual([{ name: 'renamed', open: false }])
  })
})
