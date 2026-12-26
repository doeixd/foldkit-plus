/**
 * W12 item 67 phase 0's seed corpus, the SQL reader: `#678` (fixed), held to
 * the reference on the issue's three terms. A `WHERE` keeps exactly the rows
 * the reference answers `true` at: a row it refuses or answers null at is not
 * kept.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import { agrees, referenceOutcome, value } from './support/holdLaw.js'

const Row = Schema.Struct({
  id: Schema.String,
  x: Schema.Finite,
  s: Schema.String,
  n: Schema.Number,
})
type Row = typeof Row.Type

const rows: ReadonlyArray<Row> = [
  { id: 'a', x: 2 ** 53, s: 'a\u0000b', n: NaN },
  { id: 'b', x: 3, s: 'ab', n: 1 },
]

const terms = {
  'an operand past the safe range': Expr.in({ row: Row }, ({ row }) => Eq.is(Num.mul(row.x, 0), 0)),
  'NUL text': Expr.in({ row: Row }, ({ row }) => Eq.is(row.s, row.s)),
  NaN: Expr.in({ row: Row }, ({ row }) => Eq.is(row.n, row.n)),
}

/** The ids the reference answers `true` at. */
const holding = (term: Expr.Expr<{ readonly row: Row }, boolean | null>): ReadonlyArray<string> =>
  rows.filter(row => agrees(value(true), referenceOutcome(term, { row }))).map(row => row.id)

describe('W12 item 67: SQL keeps the rows the reference holds', () => {
  it('#678 (fixed): on SQLite and Postgres, past-safe operands, NUL text and NaN are not kept', async () => {
    for (const term of Object.values(terms)) expect(holding(term)).toEqual(['b'])
    const lite = new DatabaseSync(':memory:')
    lite.exec('CREATE TABLE "r" ("id" TEXT PRIMARY KEY, "x" REAL, "s" TEXT, "n" REAL)')
    const pg = await PGlite.create()
    await pg.exec(
      'CREATE TABLE "r" ("id" TEXT PRIMARY KEY, "x" DOUBLE PRECISION, "s" BYTEA, "n" DOUBLE PRECISION)',
    )
    try {
      // SQLite holds no NaN (it stores NULL, which reads as another value), so it is asked the first two terms.
      for (const row of rows) {
        lite.prepare('INSERT INTO "r" VALUES (?, ?, ?, NULL)').run(row.id, row.x, row.s)
      }
      // Postgres text holds no NUL; its column is read for the NaN term only.
      await pg.query('INSERT INTO "r" VALUES ($1, $2, NULL, $3), ($4, $5, NULL, $6)', [
        'a',
        2 ** 53,
        'NaN',
        'b',
        3,
        1,
      ])
      for (const [name, term] of Object.entries({
        operand: terms['an operand past the safe range'],
        nul: terms['NUL text'],
      })) {
        const where = Result.getOrThrow(Sql.toWhere(term, { dialect: 'sqlite' }))
        const kept = lite
          .prepare(`SELECT "id" FROM "r" WHERE ${where.text} ORDER BY "id"`)
          .all(...where.params.map(param => (typeof param === 'boolean' ? Number(param) : param)))
          .map(found => found['id'])
        expect(kept, `SQLite, ${name}`).toEqual(holding(term))
      }
      for (const [name, term] of Object.entries({
        operand: terms['an operand past the safe range'],
        NaN: terms.NaN,
      })) {
        const where = Result.getOrThrow(Sql.toWhere(term))
        const found = await pg.query<{ id: string }>(
          `SELECT "id" FROM "r" WHERE ${where.text} ORDER BY "id"`,
          [...where.params],
        )
        expect(
          found.rows.map(each => each.id),
          `Postgres, ${name}`,
        ).toEqual(holding(term))
      }
    } finally {
      lite.close()
      await pg.close()
    }
  }, 60_000)
})
