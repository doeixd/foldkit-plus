import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Ord } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'

const MAX = Number.MAX_SAFE_INTEGER

const FloatRow = Schema.Struct({
  id: Schema.String,
  f: Schema.NullOr(Schema.Number),
  flag: Schema.Boolean,
})

const IntRow = Schema.Struct({
  id: Schema.String,
  a: Schema.NullOr(Schema.Int),
})

const AnyRow = Schema.Struct({
  id: Schema.String,
  v: Schema.Any,
  s: Schema.String,
  flag: Schema.Boolean,
})

let pg: PGlite
let lite: DatabaseSync

beforeAll(async () => {
  pg = new PGlite()
  lite = new DatabaseSync(':memory:')
  await pg.exec(
    `CREATE TABLE "floats" ("id" TEXT PRIMARY KEY, "f" DOUBLE PRECISION, "flag" BOOLEAN)`,
  )
  lite.exec(`CREATE TABLE "real_rows" ("id" TEXT PRIMARY KEY, "a" REAL)`)
}, 60_000)

afterAll(async () => {
  await pg.close()
  lite.close()
})

const sqliteParam = (value: unknown): SQLInputValue => {
  if (typeof value === 'string' || typeof value === 'number' || value === null) return value
  if (typeof value === 'boolean') return Number(value)
  throw new Error(`Unexpected SQLite parameter: ${String(value)}`)
}

describe('RowsSql.toSql reader review fixes', () => {
  describe('H1: Postgres MIN/MAX normalize -0 to 0', () => {
    it('normalizes -0.0 to +0 for min and max on Postgres while preserving NULL', async () => {
      await pg.exec(`DELETE FROM "floats"`)
      await pg.exec(
        `INSERT INTO "floats" ("id", "f", "flag") VALUES ('1', '-0.0'::double precision, true)`,
      )

      for (const agg of [
        Rows.min(FloatRow, r => r.f),
        Rows.max(FloatRow, r => r.f),
        Rows.min(FloatRow, r => Expr.when(r.flag, { then: r.f, else: 1 })),
      ]) {
        const compiled = Result.getOrThrow(RowsSql.toSql(agg, { dialect: 'postgres' }))
        const flag = Option.match(compiled.refused, {
          onNone: () => ({ text: 'FALSE', params: [] }),
          onSome: fragment => fragment,
        })
        const { rows } = await pg.query<{ v: number | null; r: boolean }>(
          `SELECT ${compiled.value.text} AS "v", ${flag.text} AS "r" FROM "floats"`,
          [...compiled.value.params, ...flag.params],
        )
        expect(rows[0]!.r).toBe(false)
        expect(Object.is(rows[0]!.v, 0)).toBe(true)
      }

      // NULL stays NULL on empty table
      await pg.exec(`DELETE FROM "floats"`)
      const minEmpty = Result.getOrThrow(
        RowsSql.toSql(
          Rows.min(FloatRow, r => r.f),
          { dialect: 'postgres' },
        ),
      )
      const { rows: emptyRows } = await pg.query<{ v: number | null }>(
        `SELECT ${minEmpty.value.text} AS "v" FROM "floats"`,
        [...minEmpty.value.params],
      )
      expect(emptyRows[0]!.v).toBeNull()
    })
  })

  describe('H2: operand domain checks for Count, Every, Any, Min, and Max', () => {
    it.each(['postgres', 'sqlite'] as const)(
      'refuses Schema.Any operands on %s for Count, Every, Any, Min, and Max',
      dialect => {
        const opts = {
          dialect,
          sqliteSum: { maxRows: 16, maxAbsContribution: MAX },
        }
        const badAggregates = [
          Rows.count(AnyRow, r => r.v),
          Rows.every(AnyRow, r => r.v),
          Rows.any(AnyRow, r => r.v),
          Rows.min(AnyRow, r => r.v),
          Rows.max(AnyRow, r => r.v),
        ]
        for (const agg of badAggregates) {
          expect(Result.isFailure(RowsSql.toSql(agg, opts))).toBe(true)
        }
      },
    )
  })

  describe('M1: SQLite Rows.sum refuses 2+ +/-Infinity rows cleanly without integer overflow', () => {
    it('returns value=null, refused=1 on 2+ +Infinity and -Infinity rows', () => {
      for (const literal of ['9e999', '-9e999']) {
        lite.exec(`DELETE FROM "real_rows"`)
        lite.exec(`INSERT INTO "real_rows" ("id", "a") VALUES ('1', ${literal}), ('2', ${literal})`)

        const compiled = Result.getOrThrow(
          RowsSql.toSql(
            Rows.sum(IntRow, r => r.a),
            {
              dialect: 'sqlite',
              sqliteSum: { maxRows: 16, maxAbsContribution: MAX },
            },
          ),
        )
        const flag = Option.getOrThrow(compiled.refused)
        const row = lite
          .prepare(`SELECT ${compiled.value.text} AS "v", ${flag.text} AS "r" FROM "real_rows"`)
          .get(...[...compiled.value.params, ...flag.params].map(sqliteParam))
        expect(row?.['v']).toBeNull()
        expect(row?.['r']).toBe(1)
      }
    })

    it('binds SQLite parameters accurately in parameterized Rows.sum', () => {
      lite.exec(`DELETE FROM "real_rows"`)
      lite.exec(`INSERT INTO "real_rows" ("id", "a") VALUES ('1', 10), ('2', 5), ('3', 1)`)

      const compiled = Result.getOrThrow(
        RowsSql.toSql(
          Rows.sum(IntRow, r => Expr.when(Ord.gt(r.a, 2), { then: r.a, else: 0 })),
          {
            dialect: 'sqlite',
            sqliteSum: { maxRows: 16, maxAbsContribution: MAX },
          },
        ),
      )
      const flag = Option.getOrThrow(compiled.refused)
      const row = lite
        .prepare(`SELECT ${compiled.value.text} AS "v", ${flag.text} AS "r" FROM "real_rows"`)
        .get(...[...compiled.value.params, ...flag.params].map(sqliteParam))
      expect(row?.['v']).toBe(15)
      expect(row?.['r']).toBe(0)
    })
  })
})
