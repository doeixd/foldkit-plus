/**
 * Fixed rows where SQL answered what evaluation does not, each run on SQLite
 * (`node:sqlite`) and Postgres (PGlite) and held to `Expr.evalResult`: a list
 * or needle whose column is named after one of `json_each`'s own columns.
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
})
type Cell = typeof Cell.Type
const { row } = Path.forEnv({ row: Cell })

const cells: ReadonlyArray<Cell> = [
  { id: 'a', value: 2, key: 'b', json: [1, null], type: ['b'] },
  { id: 'b', value: 1, key: 'text', json: [1, null], type: ['a', null] },
  { id: 'c', value: 0, key: 'a', json: [0], type: ['text'] },
  { id: 'd', value: null, key: null, json: null, type: null },
]

let pg: PGlite
let db: DatabaseSync
beforeAll(async () => {
  pg = await PGlite.create()
  db = new DatabaseSync(':memory:')
  await pg.exec(
    `CREATE TABLE "cells" ("id" TEXT PRIMARY KEY, "value" BIGINT, "key" TEXT, "json" BIGINT[], "type" TEXT[])`,
  )
  db.exec(
    `CREATE TABLE "cells" ("id" TEXT PRIMARY KEY, "value" INTEGER, "key" TEXT, "json" TEXT, "type" TEXT)`,
  )
  for (const cell of cells) {
    await pg.query(`INSERT INTO "cells" VALUES ($1, $2, $3, $4, $5)`, [
      cell.id,
      cell.value,
      cell.key,
      cell.json,
      cell.type,
    ])
    const list = (value: unknown) => (value === null ? null : JSON.stringify(value))
    db.prepare(`INSERT INTO "cells" VALUES (?, ?, ?, ?, ?)`).run(
      cell.id,
      cell.value,
      cell.key,
      list(cell.json),
      list(cell.type),
    )
  }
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
    : db.prepare(text).all(...(params as Array<SQLInputValue>))

/** SQLite's 1 and 0 as booleans, a number as one; anything else is kept, so a wrong value shows. */
const read = (value: unknown) =>
  value === 1 ? true : value === 0 ? false : typeof value === 'bigint' ? Number(value) : value

/** Each row's value of `expr` as `Sql.toValue` selects it, beside `Expr.evalResult`'s (null where it refuses). */
const selected = async (
  dialect: Sql.SqlDialect,
  expr: Expr.Expr<{ readonly row: Cell }, unknown>,
) => {
  const lowered = Result.getOrThrow(Sql.toValue(expr, { dialect }))
  const found = await all(
    dialect,
    `SELECT ${lowered.text} AS "v" FROM "cells" ORDER BY "id"`,
    lowered.params,
  )
  return {
    found: found.map(each => read(each['v'])),
    expected: cells.map(cell => Result.getOrNull(Expr.evalResult(expr, { row: cell }))),
  }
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
