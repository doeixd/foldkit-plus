import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num } from '@doeixd/metakit'
import * as Operation from '@doeixd/metakit/operation'
import * as Sql from '@doeixd/metakit/sql'

const toSqliteParams = (params: ReadonlyArray<unknown>): ReadonlyArray<SQLInputValue> =>
  params.map(value => {
    if (value === null || typeof value === 'number' || typeof value === 'string') return value
    if (typeof value === 'boolean') return value ? 1 : 0
    throw new Error(`unexpected SQLite param: ${String(value)}`)
  })

describe('W2 r4 finding A: SQL empty-list eq.among with a refusing needle', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    x: Schema.NullOr(Schema.Number),
    s: Schema.NullOr(Schema.String),
  })
  type Row = typeof Row.Type

  const rows: ReadonlyArray<Row> = [
    { id: 'big', x: 1e8, s: 'plain' },
    { id: 'small', x: 5, s: 'plain' },
    { id: 'null', x: null, s: null },
  ]

  let pg: PGlite
  let sq: DatabaseSync

  beforeAll(async () => {
    pg = await PGlite.create()
    sq = new DatabaseSync(':memory:')
    const ddl = `CREATE TABLE "t" ("id" TEXT PRIMARY KEY, "x" DOUBLE PRECISION, "s" TEXT)`
    sq.exec(ddl)
    await pg.exec(ddl)
    const ins = sq.prepare(`INSERT INTO "t" VALUES (?, ?, ?)`)
    for (const row of rows) {
      ins.run(row.id, row.x, row.s)
      await pg.query(`INSERT INTO "t" VALUES ($1, $2, $3)`, [row.id, row.x, row.s])
    }
    sq.prepare(`INSERT INTO "t" VALUES (?, ?, ?)`).run('nul', 1, 'a\u0000b')
  }, 60_000)

  afterAll(async () => {
    sq.close()
    await pg.close()
  })

  it('yields NULL in SQLite and PGlite where a refusing needle enters empty-list eq.among under NOT', async () => {
    const expr = Expr.in({ row: Row }, ({ row }) => Bool.not(Eq.among(Num.mul(row.x, row.x), [])))

    expect(Expr.evalResult(expr, { row: rows[0]! })).toMatchObject({
      failure: { reason: 'unsafe-integer' },
    })
    expect(Expr.evalResult(expr, { row: rows[1]! })).toEqual(Result.succeed(true))
    expect(Expr.evalResult(expr, { row: rows[2]! })).toEqual(Result.succeed(true))

    const sqWhere = Result.getOrThrow(Sql.toWhere(expr, { dialect: 'sqlite' }))
    const sqRows = sq
      .prepare(
        `SELECT "id", (${sqWhere.text}) AS answer FROM "t" WHERE "id" != 'nul' ORDER BY "id"`,
      )
      .all(...toSqliteParams(sqWhere.params))
      .map(r => [String(r['id']), r['answer']])
    expect(sqRows).toEqual([
      ['big', null],
      ['null', 1],
      ['small', 1],
    ])

    const pgWhere = Result.getOrThrow(Sql.toWhere(expr, { dialect: 'postgres' }))
    const pgRows = (
      await pg.query<{ id: string; answer: boolean | null }>(
        `SELECT "id", (${pgWhere.text}) AS answer FROM "t" ORDER BY "id"`,
        [...pgWhere.params],
      )
    ).rows.map(r => [r.id, r.answer])
    expect(pgRows).toEqual([
      ['big', null],
      ['null', true],
      ['small', true],
    ])
  })

  it('keeps the decision-19 exception: no NUL or NaN screen on a plain column needle', () => {
    const textExpr = Expr.in({ row: Row }, ({ row }) => Bool.not(Eq.among(row.s, [])))
    const numExpr = Expr.in({ row: Row }, ({ row }) => Bool.not(Eq.among(row.x, [])))

    expect(Expr.evalResult(textExpr, { row: { id: 'nul', x: 1, s: 'a\u0000b' } })).toEqual(
      Result.succeed(true),
    )
    expect(Expr.evalResult(numExpr, { row: { id: 'nan', x: Number.NaN, s: 'plain' } })).toEqual(
      Result.succeed(true),
    )

    const sqText = Result.getOrThrow(Sql.toWhere(textExpr, { dialect: 'sqlite' }))
    expect(sqText.text).not.toContain('char(0)')
    const found = sq
      .prepare(`SELECT (${sqText.text}) AS answer FROM "t" WHERE "id" = 'nul'`)
      .all(...toSqliteParams(sqText.params))
    expect(found.map(r => r['answer'])).toEqual([1])

    const pgNum = Result.getOrThrow(Sql.toWhere(numExpr, { dialect: 'postgres' }))
    expect(pgNum.text).not.toContain('NaN')
  })

  it('refuses by name when the empty-list needle may refuse with no SQL refusal condition', () => {
    const custom = Operation.define({
      id: 'w2r4.custom',
      version: 1,
      args: [Schema.Number],
      returns: Schema.Number,
      nulls: 'strict',
    })
    const expr = Expr.in({ row: Row }, ({ row }) => Bool.not(Eq.among(custom(row.x), [])))
    for (const dialect of ['sqlite', 'postgres'] as const) {
      const lowered = Sql.toWhere(expr, { dialect })
      expect(Result.isFailure(lowered)).toBe(true)
      if (Result.isFailure(lowered)) {
        expect(lowered.failure.message).toContain('eq.among')
        expect(lowered.failure.message).toContain('w2r4.custom')
      }
    }
  })
})
