/**
 * Fixed rows where SQL answered what evaluation does not, each run on SQLite
 * (`node:sqlite`) and Postgres (PGlite) and held to `Expr.evalResult`: a list
 * or needle whose column is named after one of `json_each`'s own columns,
 * and a list of lists.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Expr, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

const Cell = Schema.Struct({
  id: Schema.String,
  // Named after `json_each`'s columns, which SQLite's list membership opens.
  value: Schema.NullOr(Schema.Int),
  key: Schema.NullOr(Schema.String),
  json: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Int))),
  type: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.String))),
  // A list of lists, which Postgres holds as a two-dimensional array.
  grid: Schema.NullOr(Schema.Array(Schema.Array(Schema.NullOr(Schema.Int)))),
})
type Cell = typeof Cell.Type
const { row } = Path.forEnv({ row: Cell })

const cells: ReadonlyArray<Cell> = [
  {
    id: 'a',
    value: 2,
    key: 'b',
    json: [1, null],
    type: ['b'],
    grid: [
      [1, null],
      [2, 3],
    ],
  },
  { id: 'b', value: 1, key: 'text', json: [1, null], type: ['a', null], grid: [[1, 2, 3]] },
  { id: 'c', value: 0, key: 'a', json: [0], type: ['text'], grid: [] },
  { id: 'd', value: null, key: null, json: null, type: null, grid: null },
]

/** Each column's type on Postgres and on SQLite, which holds a list as JSON text. */
const columns: ReadonlyArray<readonly [keyof Cell, postgres: string, sqlite: string]> = [
  ['id', 'TEXT PRIMARY KEY', 'TEXT PRIMARY KEY'],
  ['value', 'BIGINT', 'INTEGER'],
  ['key', 'TEXT', 'TEXT'],
  ['json', 'BIGINT[]', 'TEXT'],
  ['type', 'TEXT[]', 'TEXT'],
  ['grid', 'BIGINT[][]', 'TEXT'],
]

let pg: PGlite
let db: DatabaseSync
const reset = async () => {
  await pg.exec(`DELETE FROM "cells"`)
  db.exec(`DELETE FROM "cells"`)
  for (const cell of cells) {
    const values = columns.map(([name]) => cell[name])
    await pg.query(
      `INSERT INTO "cells" VALUES (${values.map((_, index) => `$${index + 1}`).join(', ')})`,
      values,
    )
    db.prepare(`INSERT INTO "cells" VALUES (${values.map(() => '?').join(', ')})`).run(
      ...values.map(value =>
        typeof value === 'object' && value !== null ? JSON.stringify(value) : value,
      ),
    )
  }
}
beforeAll(async () => {
  pg = await PGlite.create()
  db = new DatabaseSync(':memory:')
  const create = (type: (column: (typeof columns)[number]) => string) =>
    `CREATE TABLE "cells" (${columns.map(column => `"${column[0]}" ${type(column)}`).join(', ')})`
  await pg.exec(create(([, postgres]) => postgres))
  db.exec(create(([, , sqlite]) => sqlite))
  await reset()
}, 60_000)
afterAll(async () => {
  await pg.close()
  db.close()
})

const all = async (
  dialect: Sql.SqlDialect,
  text: string,
  params: ReadonlyArray<unknown>,
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  dialect === 'postgres'
    ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
    : db.prepare(text).all(...params.map(sqliteParameter))

const sqliteParameter = (value: unknown): SQLInputValue => {
  if (value === null || typeof value === 'number' || typeof value === 'string') return value
  throw new Error(`SQLite is bound ${typeof value}`)
}

/**
 * A selected value as `like`, evaluation's answer, reads: SQLite's 1 and 0 as
 * booleans where it is one. Anything else is kept, so a wrong value shows.
 */
const read = (value: unknown, like: unknown) =>
  typeof like === 'boolean' && (value === 1 || value === 0) ? value === 1 : value

/** Each row's value of `expr` as `Sql.toValue` selects it, beside `Expr.evalResult`'s (null where it refuses). */
type Term = Expr.Expr<{ readonly row: Cell }, unknown>

const selected = async (dialect: Sql.SqlDialect, expr: Term) => {
  const lowered = Result.getOrThrow(Sql.toValue(expr, { dialect }))
  const found = await all(
    dialect,
    `SELECT ${lowered.text} AS "v" FROM "cells" ORDER BY "id"`,
    lowered.params,
  )
  const expected = cells.map(cell => Result.getOrNull(Expr.evalResult(expr, { row: cell })))
  return { found: found.map((each, index) => read(each['v'], expected[index])), expected }
}

const dialects = ['postgres', 'sqlite'] as const

describe('list membership reads the row, not the columns of json_each', () => {
  it.each(dialects)('%s', async dialect => {
    for (const expr of [
      Arr.has(row.json, row.value),
      Arr.has(row.type, row.key),
      Arr.has(row.json, 1),
      Arr.has(row.type, 'text'),
    ]) {
      const { found, expected } = await selected(dialect, expr)
      expect(found, Expr.show(expr)).toEqual(expected)
    }
  })

  it('holds rows the captured columns answer wrongly', () => {
    // `value` 2 against [1, null] and `key` 'b' against ['b']: json_each's own columns disagree.
    expect(cells.map(cell => Expr.eval(Arr.has(row.json, row.value), { row: cell }))).toEqual([
      false,
      true,
      true,
      null,
    ])
    expect(cells.map(cell => Expr.eval(Arr.has(row.type, row.key), { row: cell }))).toEqual([
      true,
      false,
      false,
      null,
    ])
  })
})

describe('a list of lists counts its lists, not their cells', () => {
  it.each(dialects)('%s', async dialect => {
    const exprs: ReadonlyArray<Term> = [
      Arr.count(row.grid),
      Arr.isEmpty(row.grid),
      Arr.count(row.json),
    ]
    for (const expr of exprs) {
      const { found, expected } = await selected(dialect, expr)
      expect(found, Expr.show(expr)).toEqual(expected)
    }
  })

  it('holds lists whose cells outnumber them', () => {
    expect(cells.map(cell => Expr.eval(Arr.count(row.grid), { row: cell }))).toEqual([
      2,
      1,
      0,
      null,
    ])
  })
})
