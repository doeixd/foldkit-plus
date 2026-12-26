/**
 * Fixed rows where SQL answered what evaluation does not, each run on SQLite
 * (`node:sqlite`) and Postgres (PGlite) and held to `Expr.evalResult`: a list
 * or needle whose column is named after one of `json_each`'s own columns,
 * a list of lists, and days at the ends of the calendar.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Expr, Path, Time, Transition } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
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
  // An epoch day, a count of months, and a column a step writes.
  day: Schema.Int,
  months: Schema.NullOr(Schema.Int),
  r: Schema.NullOr(Schema.Int),
})
type Cell = typeof Cell.Type
const { row } = Path.forEnv({ row: Cell })

/** The calendar's ends as epoch days: 0001-01-01 and 9999-12-31. */
const FIRST = -719_162
const LAST = 2_932_896
const lists = { value: null, key: null, json: null, type: null, grid: null }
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
    // A month before the calendar's first.
    day: FIRST,
    months: -1,
    r: 7,
  },
  {
    id: 'b',
    value: 1,
    key: 'text',
    json: [1, null],
    type: ['a', null],
    grid: [[1, 2, 3]],
    day: FIRST - 1,
    months: 1,
    r: 7,
  },
  // A month past the calendar's last.
  { id: 'c', value: 0, key: 'a', json: [0], type: ['text'], grid: [], day: LAST, months: 1, r: 7 },
  { id: 'd', ...lists, day: 0, months: null, r: 7 },
  // Two empty lists: Postgres stores them as `{}`, which counts none.
  { id: 'e', ...lists, grid: [[], []], day: LAST + 1, months: 0, r: 7 },
  // A count past Postgres's `integer`.
  { id: 'f', ...lists, day: 15, months: 2 ** 31, r: 7 },
  // 0001-02-01 back to the first day, and 9999-11-30 on to 9999-12-30: both answer.
  { id: 'g', ...lists, day: FIRST + 31, months: -1, r: 7 },
  { id: 'h', ...lists, day: LAST - 31, months: 1, r: 7 },
  // Within the months the calendar spans, but before its first from 1970: Postgres's timestamp raised.
  { id: 'i', ...lists, day: 2, months: -119_987, r: 7 },
]

/** Each column's type on Postgres and on SQLite, which holds a list as JSON text. */
const columns: ReadonlyArray<readonly [keyof Cell, postgres: string, sqlite: string]> = [
  ['id', 'TEXT PRIMARY KEY', 'TEXT PRIMARY KEY'],
  ['value', 'BIGINT', 'INTEGER'],
  ['key', 'TEXT', 'TEXT'],
  ['json', 'BIGINT[]', 'TEXT'],
  ['type', 'TEXT[]', 'TEXT'],
  ['grid', 'BIGINT[][]', 'TEXT'],
  ['day', 'BIGINT', 'INTEGER'],
  ['months', 'BIGINT', 'INTEGER'],
  ['r', 'BIGINT', 'INTEGER'],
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
  typeof like === 'boolean' && (value === 1 || value === 0)
    ? value === 1
    : typeof value === 'bigint'
      ? Number(value)
      : value

/** The rows that hold lists. */
const listed = cells.slice(0, 4)

type Term = Expr.Expr<{ readonly row: Cell }, unknown>

/** Each row's value of `expr` as `Sql.toValue` selects it, beside `Expr.evalResult`'s (null where it refuses). */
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
    expect(listed.map(cell => Expr.eval(Arr.has(row.json, row.value), { row: cell }))).toEqual([
      false,
      true,
      true,
      null,
    ])
    expect(listed.map(cell => Expr.eval(Arr.has(row.type, row.key), { row: cell }))).toEqual([
      true,
      false,
      false,
      null,
    ])
  })
})

describe('a list of lists counts its lists, not their cells', () => {
  it('SQLite, which holds a list as JSON', async () => {
    const exprs: ReadonlyArray<Term> = [
      Arr.count(row.grid),
      Arr.isEmpty(row.grid),
      Arr.count(row.json),
    ]
    for (const expr of exprs) {
      const { found, expected } = await selected('sqlite', expr)
      expect(found, Expr.show(expr)).toEqual(expected)
    }
  })

  it('Postgres counts a list of cells, and refuses a list of lists, which it stores without its empty lists', async () => {
    const { found, expected } = await selected('postgres', Arr.count(row.json))
    expect(found).toEqual(expected)
    const refused: ReadonlyArray<Term> = [Arr.count(row.grid), Arr.isEmpty(row.grid)]
    for (const expr of refused) {
      const lowered = Sql.toValue(expr, { dialect: 'postgres' })
      expect(Result.isFailure(lowered), Expr.show(expr)).toBe(true)
      if (Result.isFailure(lowered)) {
        expect(lowered.failure.message).toContain('Postgres arrays drop empty inner lists')
      }
    }
  })

  it('holds lists whose cells outnumber them, and two empty lists', () => {
    expect(cells.map(cell => Expr.eval(Arr.count(row.grid), { row: cell }))).toEqual([
      2,
      1,
      0,
      null,
      2,
      null,
      null,
      null,
      null,
    ])
  })
})

/**
 * Evaluation holds a day to 0001-01-01..9999-12-31 and refuses one outside it,
 * as an argument or as `addMonths`'s result. A refused value is null when
 * selected, a refused step leaves its row as it was, and an aggregate over it
 * says `refused`.
 */
describe('the month operations refuse outside the calendar', () => {
  /** The terms over a row's `day` and `months`, read from the environment or by an aggregate. */
  const termsOf = <E>(c: {
    readonly day: Expr.Expr<E, number>
    readonly months: Expr.Expr<E, number | null>
  }): ReadonlyArray<Expr.Expr<E, number | null>> => [
    Time.startOfMonth(c.day),
    Time.addMonths(c.day, c.months),
    Time.addMonths(c.day, -1),
    Time.addMonths(c.day, 1),
    Time.startOfMonth(Time.addMonths(c.day, c.months)),
    Time.addMonths(Time.addDays(c.day, 1), -1),
  ]
  const terms = termsOf(row)

  it.each(dialects)('%s, selected', async dialect => {
    for (const expr of terms) {
      const { found, expected } = await selected(dialect, expr)
      expect(found, Expr.show(expr)).toEqual(expected)
    }
  })

  it.each(dialects)('%s, written by a step', async dialect => {
    for (const [index, expr] of terms.entries()) {
      const transition = Transition.make({
        state: Cell,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.r, termsOf(state)[index]!)],
      })
      await reset()
      const update = Result.getOrThrow(Sql.toUpdate('cells', transition, {}, { dialect }))
      await all(dialect, update.text, update.params)
      const found = await all(dialect, `SELECT "r" FROM "cells" ORDER BY "id"`, [])
      expect(
        found.map(each => read(each['r'], 0)),
        Expr.show(expr),
      ).toEqual(
        cells.map(cell =>
          Result.match(Transition.run(transition, cell, {}), {
            onSuccess: next => next.r,
            onFailure: () => cell.r,
          }),
        ),
      )
    }
  })

  // `Rows.sum` takes arithmetic alone; the largest is an aggregate that keeps a refusal apart too.
  it.each(dialects)('%s, the largest by row', async dialect => {
    await reset()
    for (const index of terms.keys()) {
      const largest = Rows.max(Cell, $ => termsOf($)[index]!)
      const { value, refused } = Result.getOrThrow(RowsSql.toSql(largest, { dialect }))
      const flag = Option.getOrElse(refused, () => ({ text: 'FALSE', params: [] }))
      const found = await all(
        dialect,
        `SELECT ${value.text} AS "v", ${flag.text} AS "r" FROM "cells" GROUP BY "id" ORDER BY "id"`,
        [...value.params, ...flag.params],
      )
      expect(
        found.map(each => ({ value: read(each['v'], 0), refused: read(each['r'], true) })),
        Expr.show(terms[index]!),
      ).toEqual(
        cells.map(cell => {
          try {
            return { value: Option.getOrNull(Rows.evaluate(largest, [cell])), refused: false }
          } catch {
            return { value: null, refused: true }
          }
        }),
      )
    }
  })

  it('holds days each operation refuses and days it answers', () => {
    const refused = (expr: Expr.Expr<{ readonly row: Cell }, number | null>) =>
      cells.map(cell => Result.isFailure(Expr.evalResult(expr, { row: cell })))
    expect(refused(Time.startOfMonth(row.day))).toEqual([
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
    ])
    expect(refused(Time.addMonths(row.day, row.months))).toEqual([
      true,
      true,
      true,
      false,
      true,
      true,
      false,
      false,
      true,
    ])
  })
})
