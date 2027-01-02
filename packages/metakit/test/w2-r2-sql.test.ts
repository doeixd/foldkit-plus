/**
 * W2 review findings 6 and 10:
 * - Finding 6: Postgres `CASE` arms built from scalar literals must be typed
 *   so parameter-only `CASE` expressions (such as a guarded `Fn` returning `1`)
 *   do not resolve to `text` and fail against `BIGINT` / `DOUBLE PRECISION`.
 * - Finding 10: SQLite text ordering (`str.lt`/`lte`/`gt`/`gte`) and the other
 *   text operations that refuse NUL in evaluation must screen NUL characters on
 *   SQLite over `Schema.String` columns (and skip the guard on `Text.schema`).
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Ord, Str } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Fn from '@doeixd/metakit/fn'
import * as Sql from '@doeixd/metakit/sql'

const toSqliteParams = (params: ReadonlyArray<unknown>): ReadonlyArray<SQLInputValue> =>
  params.map(value => {
    if (value === null || typeof value === 'number' || typeof value === 'string') return value
    if (typeof value === 'boolean') return value ? 1 : 0
    throw new Error(`unexpected SQLite param: ${String(value)}`)
  })

describe('W2 finding 6: Postgres CASE scalar arms are typed by kind', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    x: Schema.NullOr(Schema.Int),
    d: Schema.NullOr(Schema.Finite),
    s: Schema.NullOr(Schema.String),
  })
  type Row = typeof Row.Type

  const rows: ReadonlyArray<Row> = [
    { id: 'big', x: 8, d: 8.5, s: 'z' },
    { id: 'one', x: 1, d: 1.5, s: 'a' },
    { id: 'zero', x: 0, d: 0, s: 'm' },
    { id: 'neg', x: -5, d: -5, s: 'z' },
    { id: 'null', x: null, d: null, s: null },
  ]

  const expected = (predicate: Expr.Expr<{ readonly row: Row }, boolean | null>) =>
    rows
      .filter(row => Expr.holds(predicate, { row }))
      .map(row => row.id)
      .sort()

  let pg: PGlite

  beforeAll(async () => {
    pg = await PGlite.create()
    await pg.exec(
      `CREATE TABLE "rows" ("id" TEXT PRIMARY KEY, "x" BIGINT, "d" DOUBLE PRECISION, "s" TEXT)`,
    )
    for (const row of rows) {
      await pg.query(`INSERT INTO "rows" VALUES ($1, $2, $3, $4)`, [row.id, row.x, row.d, row.s])
    }
  }, 60_000)

  afterAll(() => pg.close())

  it('lowers a guarded function returning integer literal 1 compared with BIGINT on PGlite', async () => {
    const f = Fn.make({ x: Schema.NullOr(Schema.Int) }, () => 1).where(({ x }) => Ord.gt(x, 0))
    const predicate = Expr.in({ row: Row }, ({ row }) => Ord.lt(f({ x: row.x }), row.x))

    expect(Expr.holds(predicate, { row: rows[0]! })).toBe(true)
    const where = Result.getOrThrow(Sql.toWhere(predicate, { dialect: 'postgres' }))
    const found = await pg.query<{ id: string }>(
      `SELECT "id" FROM "rows" WHERE ${where.text} ORDER BY "id"`,
      [...where.params],
    )
    expect(found.rows.map(row => row.id)).toEqual(expected(predicate))
    expect(found.rows.map(row => row.id)).toEqual(['big'])
  })

  it('types fractional, text, and boolean literal CASE arms on PGlite', async () => {
    const fFrac = Fn.make({ x: Schema.NullOr(Schema.Int) }, () => 1.5).where(({ x }) =>
      Ord.gt(x, 0),
    )
    const fText = Fn.make({ x: Schema.NullOr(Schema.Int) }, () => 'm').where(({ x }) =>
      Ord.gt(x, 0),
    )
    const fBool = Fn.make({ x: Schema.NullOr(Schema.Int) }, () => true).where(({ x }) =>
      Ord.gt(x, 0),
    )

    const cases: ReadonlyArray<
      readonly [string, Expr.Expr<{ readonly row: Row }, boolean | null>]
    > = [
      [
        'fractional arm < DOUBLE PRECISION',
        Expr.in({ row: Row }, ({ row }) => Ord.lt(fFrac({ x: row.x }), row.d)),
      ],
      ['text arm < TEXT', Expr.in({ row: Row }, ({ row }) => Str.lt(fText({ x: row.x }), row.s))],
      ['boolean arm in WHERE', Expr.in({ row: Row }, ({ row }) => fBool({ x: row.x }))],
      [
        'If with integer literal arms < BIGINT',
        Expr.in({ row: Row }, ({ row }) =>
          Ord.lt(Expr.when(Ord.gt(row.x, 0), { then: 1, else: 2 }), row.x),
        ),
      ],
    ]

    for (const [name, predicate] of cases) {
      const where = Result.getOrThrow(Sql.toWhere(predicate, { dialect: 'postgres' }))
      const found = await pg.query<{ id: string }>(
        `SELECT "id" FROM "rows" WHERE ${where.text} ORDER BY "id"`,
        [...where.params],
      )
      expect(
        found.rows.map(row => row.id),
        name,
      ).toEqual(expected(predicate))
    }
  })
})

describe('W2 finding 10: SQLite text operations screen NUL characters', () => {
  const TextRow = Schema.Struct({
    id: Schema.String,
    s: Schema.NullOr(Schema.String),
    t: Schema.NullOr(Text.schema),
  })
  type TextRow = typeof TextRow.Type

  const rows: ReadonlyArray<TextRow> = [
    { id: 'nul_x', s: 'x\u0000', t: 'x' },
    { id: 'nul_cap', s: ' X\u0000 ', t: ' X ' },
    { id: 'nul_end', s: '\u0000x', t: 'x' },
    { id: 'a', s: 'a', t: 'a' },
    { id: 'x', s: 'x', t: 'x' },
    { id: 'z', s: 'z', t: 'z' },
    { id: 'empty', s: '', t: '' },
    { id: 'null', s: null, t: null },
  ]

  const expected = (predicate: Expr.Expr<{ readonly row: TextRow }, boolean | null>) =>
    rows
      .filter(row => Expr.holds(predicate, { row }))
      .map(row => row.id)
      .sort()

  const predicates: ReadonlyArray<
    readonly [string, Expr.Expr<{ readonly row: TextRow }, boolean | null>]
  > = [
    ['Str.lt(s, "z")', Expr.in({ row: TextRow }, ({ row }) => Str.lt(row.s, 'z'))],
    ['Str.lte(s, "z")', Expr.in({ row: TextRow }, ({ row }) => Str.lte(row.s, 'z'))],
    ['Str.gt(s, "a")', Expr.in({ row: TextRow }, ({ row }) => Str.gt(row.s, 'a'))],
    ['Str.gte(s, "a")', Expr.in({ row: TextRow }, ({ row }) => Str.gte(row.s, 'a'))],
    ['Ord.gt(Str.len(s), 0)', Expr.in({ row: TextRow }, ({ row }) => Ord.gt(Str.len(row.s), 0))],
    ['Str.startsWith(s, "x")', Expr.in({ row: TextRow }, ({ row }) => Str.startsWith(row.s, 'x'))],
    ['Str.endsWith(s, "x")', Expr.in({ row: TextRow }, ({ row }) => Str.endsWith(row.s, 'x'))],
    ['Str.contains(s, "x")', Expr.in({ row: TextRow }, ({ row }) => Str.contains(row.s, 'x'))],
    [
      'Str.lt(Str.lowerAscii(s), "z")',
      Expr.in({ row: TextRow }, ({ row }) => Str.lt(Str.lowerAscii(row.s), 'z')),
    ],
    [
      'Str.lt(Str.upperAscii(s), "z")',
      Expr.in({ row: TextRow }, ({ row }) => Str.lt(Str.upperAscii(row.s), 'z')),
    ],
    [
      'Str.lt(Str.trim(s), "z")',
      Expr.in({ row: TextRow }, ({ row }) => Str.lt(Str.trim(row.s), 'z')),
    ],
    [
      'Str.lt(Str.concat(s, "a"), "z")',
      Expr.in({ row: TextRow }, ({ row }) => Str.lt(Str.concat(row.s, 'a'), 'z')),
    ],
  ]

  let db: DatabaseSync

  beforeAll(() => {
    db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE "texts" ("id" TEXT PRIMARY KEY, "s" TEXT, "t" TEXT)`)
    const ins = db.prepare(`INSERT INTO "texts" VALUES (?, ?, ?)`)
    for (const row of rows) ins.run(row.id, row.s, row.t)
  })

  afterAll(() => db.close())

  it.each(predicates)('SQLite WHERE %s matches Expr.holds (excludes NUL rows)', (_, predicate) => {
    const where = Result.getOrThrow(Sql.toWhere(predicate, { dialect: 'sqlite' }))
    const found = db
      .prepare(`SELECT "id" FROM "texts" WHERE ${where.text} ORDER BY "id"`)
      .all(...toSqliteParams(where.params))
    expect(found.map(row => String(row['id']))).toEqual(expected(predicate))
  })

  it('skips the NUL guard on SQLite for Text.schema columns', () => {
    const safeCases = [
      Expr.in({ row: TextRow }, ({ row }) => Str.lt(row.t, 'z')),
      Expr.in({ row: TextRow }, ({ row }) => Ord.gt(Str.len(row.t), 0)),
      Expr.in({ row: TextRow }, ({ row }) => Str.startsWith(row.t, 'x')),
      Expr.in({ row: TextRow }, ({ row }) => Str.endsWith(row.t, 'x')),
      Expr.in({ row: TextRow }, ({ row }) => Str.contains(row.t, 'x')),
    ]
    for (const expr of safeCases) {
      const sqlite = Result.getOrThrow(Sql.toWhere(expr, { dialect: 'sqlite' }))
      expect(sqlite.text).not.toContain('char(0)')
    }
  })
})
