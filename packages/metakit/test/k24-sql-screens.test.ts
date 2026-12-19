/**
 * K24 (#678): SQL gives `NULL` where evaluation refuses an arithmetic operand
 * past ±(2^53−1), text holding a NUL in a SQLite column, or NaN in a Postgres
 * number column; columns whose Schema already rules those out (`Text.schema`,
 * `Schema.Finite`/`Schema.Int` for NaN, `Schema.Int` for operands) get no guard.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Ord, Path } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Sql from '@doeixd/metakit/sql'

const MAX = Number.MAX_SAFE_INTEGER
const PAST_SAFE = MAX + 1

const toSqliteParams = (params: ReadonlyArray<unknown>): ReadonlyArray<SQLInputValue> =>
  params.map(value => {
    if (value === null || typeof value === 'number' || typeof value === 'string') return value
    if (typeof value === 'boolean') return value ? 1 : 0
    throw new Error(`unexpected SQLite param: ${String(value)}`)
  })

const ArithRow = Schema.Struct({
  id: Schema.String,
  x: Schema.NullOr(Schema.Finite),
  i: Schema.NullOr(Schema.Int),
})
type ArithRow = typeof ArithRow.Type

const arithRows: ReadonlyArray<ArithRow> = [
  { id: 'unsafe_pos', x: PAST_SAFE, i: 1 },
  { id: 'unsafe_neg', x: -PAST_SAFE, i: -1 },
  { id: 'max', x: MAX, i: MAX },
  { id: 'neg_max', x: -MAX, i: -MAX },
  { id: 'ok', x: 3, i: 3 },
  { id: 'zero', x: 0, i: 0 },
  { id: 'null', x: null, i: null },
]

const arithPredicates: ReadonlyArray<
  readonly [name: string, expr: Expr.Expr<{ readonly row: ArithRow }, boolean | null>]
> = [
  ['Eq.equals(x * 0, 0)', Expr.in({ row: ArithRow }, ({ row }) => Eq.equals(Num.mul(row.x, 0), 0))],
  ['(x - 1) = MAX', Expr.in({ row: ArithRow }, ({ row }) => Eq.equals(Num.sub(row.x, 1), MAX))],
  ['(x + -1) = MAX', Expr.in({ row: ArithRow }, ({ row }) => Eq.equals(Num.add(row.x, -1), MAX))],
  ['(x + 1) = -MAX', Expr.in({ row: ArithRow }, ({ row }) => Eq.equals(Num.add(row.x, 1), -MAX))],
  ['-x < 0', Expr.in({ row: ArithRow }, ({ row }) => Ord.lt(Num.neg(row.x), 0))],
  ['-x > 0', Expr.in({ row: ArithRow }, ({ row }) => Ord.gt(Num.neg(row.x), 0))],
  ['Eq.equals(i * 0, 0)', Expr.in({ row: ArithRow }, ({ row }) => Eq.equals(Num.mul(row.i, 0), 0))],
]

const TextRow = Schema.Struct({
  id: Schema.String,
  s: Schema.NullOr(Schema.String),
  t: Schema.NullOr(Text.schema),
})
type TextRow = typeof TextRow.Type

const textRows: ReadonlyArray<TextRow> = [
  { id: 'nul', s: 'x\u0000', t: 'yes' },
  { id: 'nul_only', s: '\u0000', t: 'no' },
  { id: 'yes', s: 'yes', t: 'yes' },
  { id: 'no', s: 'no', t: 'no' },
  { id: 'empty', s: '', t: '' },
  { id: 'null', s: null, t: null },
]

const pgTextRows = textRows.filter(row => row.s === null || !row.s.includes('\u0000'))

const textPredicates: ReadonlyArray<
  readonly [name: string, expr: Expr.Expr<{ readonly row: TextRow }, boolean | null>]
> = [
  ['Eq.is(s, s)', Expr.in({ row: TextRow }, ({ row }) => Eq.is(row.s, row.s))],
  ['Eq.isNot(s, "yes")', Expr.in({ row: TextRow }, ({ row }) => Eq.isNot(row.s, 'yes'))],
  ['Eq.equals(s, s)', Expr.in({ row: TextRow }, ({ row }) => Eq.equals(row.s, row.s))],
  ['Eq.in(s, ["yes", null])', Expr.in({ row: TextRow }, ({ row }) => Eq.in(row.s, ['yes', null]))],
  ['not Eq.in(s, [])', Expr.in({ row: TextRow }, ({ row }) => Bool.not(Eq.in(row.s, [])))],
  ['Eq.among(s, ["yes"])', Expr.in({ row: TextRow }, ({ row }) => Eq.among(row.s, ['yes']))],
  [
    'not Eq.among(s, ["yes"])',
    Expr.in({ row: TextRow }, ({ row }) => Bool.not(Eq.among(row.s, ['yes']))),
  ],
  ['Eq.among(s, [])', Expr.in({ row: TextRow }, ({ row }) => Eq.among(row.s, []))],
  ['not Eq.among(s, [])', Expr.in({ row: TextRow }, ({ row }) => Bool.not(Eq.among(row.s, [])))],
  [
    'matchOrElse(s, { yes: false }, true)',
    Expr.in({ row: TextRow }, ({ row }) => Expr.matchOrElse(row.s, { yes: false }, true)),
  ],
  ['Eq.is(t, t)', Expr.in({ row: TextRow }, ({ row }) => Eq.is(row.t, row.t))],
  [
    'matchOrElse(t, { yes: false }, true)',
    Expr.in({ row: TextRow }, ({ row }) => Expr.matchOrElse(row.t, { yes: false }, true)),
  ],
]

const NumRow = Schema.Struct({
  id: Schema.String,
  n: Schema.NullOr(Schema.Number),
  num: Schema.NullOr(Schema.Number),
  f: Schema.NullOr(Schema.Finite),
  i: Schema.NullOr(Schema.Int),
})
type NumRow = typeof NumRow.Type

const numRows: ReadonlyArray<NumRow> = [
  { id: 'nan', n: Number.NaN, num: Number.NaN, f: 1, i: 1 },
  { id: 'pos', n: 3, num: 3, f: 3, i: 3 },
  { id: 'zero', n: 0, num: 0, f: 0, i: 0 },
  { id: 'neg', n: -5, num: -5, f: -5, i: -5 },
  { id: 'null', n: null, num: null, f: null, i: null },
]

const sqliteNumRows = numRows.filter(row => row.n === null || !Number.isNaN(row.n))

const numPredicates: ReadonlyArray<
  readonly [name: string, expr: Expr.Expr<{ readonly row: NumRow }, boolean | null>]
> = [
  ['Eq.is(n, n)', Expr.in({ row: NumRow }, ({ row }) => Eq.is(row.n, row.n))],
  ['Eq.isNot(n, 0)', Expr.in({ row: NumRow }, ({ row }) => Eq.isNot(row.n, 0))],
  ['Eq.equals(n, n)', Expr.in({ row: NumRow }, ({ row }) => Eq.equals(row.n, row.n))],
  ['Eq.in(n, [3, null])', Expr.in({ row: NumRow }, ({ row }) => Eq.in(row.n, [3, null]))],
  ['not Eq.in(n, [])', Expr.in({ row: NumRow }, ({ row }) => Bool.not(Eq.in(row.n, [])))],
  ['Eq.among(n, [3])', Expr.in({ row: NumRow }, ({ row }) => Eq.among(row.n, [3]))],
  ['not Eq.among(n, [3])', Expr.in({ row: NumRow }, ({ row }) => Bool.not(Eq.among(row.n, [3])))],
  ['Eq.among(n, [])', Expr.in({ row: NumRow }, ({ row }) => Eq.among(row.n, []))],
  ['not Eq.among(n, [])', Expr.in({ row: NumRow }, ({ row }) => Bool.not(Eq.among(row.n, [])))],
  ['n > 0', Expr.in({ row: NumRow }, ({ row }) => Ord.gt(row.n, 0))],
  ['n >= 0', Expr.in({ row: NumRow }, ({ row }) => Ord.gte(row.n, 0))],
  ['n < 0', Expr.in({ row: NumRow }, ({ row }) => Ord.lt(row.n, 0))],
  ['not (n < 0)', Expr.in({ row: NumRow }, ({ row }) => Bool.not(Ord.lt(row.n, 0)))],
  ['n <= n', Expr.in({ row: NumRow }, ({ row }) => Ord.lte(row.n, row.n))],
  ['Eq.is(num, num) (numeric)', Expr.in({ row: NumRow }, ({ row }) => Eq.is(row.num, row.num))],
  ['num > 0 (numeric)', Expr.in({ row: NumRow }, ({ row }) => Ord.gt(row.num, 0))],
  ['Eq.is(f, f)', Expr.in({ row: NumRow }, ({ row }) => Eq.is(row.f, row.f))],
  ['f > 0', Expr.in({ row: NumRow }, ({ row }) => Ord.gt(row.f, 0))],
  ['Eq.is(i, i)', Expr.in({ row: NumRow }, ({ row }) => Eq.is(row.i, row.i))],
  ['i > 0', Expr.in({ row: NumRow }, ({ row }) => Ord.gt(row.i, 0))],
]

const expectedHolding = <R extends { readonly id: string }>(
  rows: ReadonlyArray<R>,
  predicate: Expr.Expr<{ readonly row: R }, boolean | null>,
): ReadonlyArray<string> =>
  rows
    .filter(row => Expr.holds(predicate, { row }))
    .map(row => row.id)
    .sort()

describe('evaluation baseline for K24 rows', () => {
  it('refuses unsafe arithmetic operands, NUL text, and NaN, while keeping valid rows and empty among', () => {
    const arithAt = Path.forSchema(ArithRow)
    const textAt = Path.forSchema(TextRow)
    const numAt = Path.forSchema(NumRow)

    expect(
      Expr.evalResult(Eq.is(Num.mul(arithAt.x, 0), 0), { id: 'a', x: PAST_SAFE, i: 1 }),
    ).toMatchObject({
      failure: { reason: 'unsafe-integer', at: 'num.mul' },
    })
    expect(Expr.evalResult(Eq.is(Num.mul(arithAt.x, 0), 0), { id: 'b', x: MAX, i: 1 })).toEqual(
      Result.succeed(true),
    )

    expect(
      Expr.evalResult(Eq.is(textAt.s, textAt.s), { id: 'c', s: 'x\u0000', t: 'yes' }),
    ).toMatchObject({
      failure: { reason: 'unportable', at: 'eq.is' },
    })
    expect(
      Expr.evalResult(Expr.matchOrElse(textAt.s, { yes: false }, true), {
        id: 'c',
        s: 'x\u0000',
        t: 'yes',
      }),
    ).toMatchObject({
      failure: { reason: 'unportable', at: 'match' },
    })
    expect(Expr.evalResult(Eq.among(textAt.s, []), { id: 'c', s: 'x\u0000', t: 'yes' })).toEqual(
      Result.succeed(false),
    )

    expect(
      Expr.evalResult(Eq.is(numAt.n, numAt.n), {
        id: 'd',
        n: Number.NaN,
        num: Number.NaN,
        f: 1,
        i: 1,
      }),
    ).toMatchObject({
      failure: { reason: 'non-finite', at: 'eq.is' },
    })
    expect(
      Expr.evalResult(Ord.gt(numAt.n, 0), {
        id: 'd',
        n: Number.NaN,
        num: Number.NaN,
        f: 1,
        i: 1,
      }),
    ).toMatchObject({
      failure: { reason: 'non-finite', at: 'ord.gt' },
    })
    expect(
      Expr.evalResult(Eq.among(numAt.n, []), {
        id: 'd',
        n: Number.NaN,
        num: Number.NaN,
        f: 1,
        i: 1,
      }),
    ).toEqual(Result.succeed(false))
  })
})

describe('Postgres (PGlite) K24 parity', () => {
  let pg: PGlite

  beforeAll(async () => {
    pg = await PGlite.create()
    await pg.exec(`CREATE TABLE "arith" ("id" TEXT PRIMARY KEY, "x" DOUBLE PRECISION, "i" BIGINT)`)
    for (const row of arithRows) {
      await pg.query(`INSERT INTO "arith" VALUES ($1, $2, $3)`, [row.id, row.x, row.i])
    }

    await pg.exec(`CREATE TABLE "texts" ("id" TEXT PRIMARY KEY, "s" TEXT, "t" TEXT)`)
    for (const row of pgTextRows) {
      await pg.query(`INSERT INTO "texts" VALUES ($1, $2, $3)`, [row.id, row.s, row.t])
    }

    await pg.exec(
      `CREATE TABLE "nums" ("id" TEXT PRIMARY KEY, "n" DOUBLE PRECISION, "num" NUMERIC, "f" DOUBLE PRECISION, "i" BIGINT)`,
    )
    for (const row of numRows) {
      await pg.query(`INSERT INTO "nums" VALUES ($1, $2, $3, $4, $5)`, [
        row.id,
        row.n,
        row.num === null ? null : String(row.num),
        row.f,
        row.i,
      ])
    }
  }, 60_000)

  afterAll(() => pg.close())

  it.each(arithPredicates)('WHERE %s matches Expr.holds', async (_, predicate) => {
    const where = Result.getOrThrow(Sql.toWhere(predicate))
    const found = await pg.query<{ id: string }>(
      `SELECT "id" FROM "arith" WHERE ${where.text} ORDER BY "id"`,
      [...where.params],
    )
    expect(found.rows.map(row => row.id)).toEqual(expectedHolding(arithRows, predicate))
  })

  it.each(textPredicates)('WHERE %s matches Expr.holds on non-NUL rows', async (_, predicate) => {
    const where = Result.getOrThrow(Sql.toWhere(predicate))
    const found = await pg.query<{ id: string }>(
      `SELECT "id" FROM "texts" WHERE ${where.text} ORDER BY "id"`,
      [...where.params],
    )
    expect(found.rows.map(row => row.id)).toEqual(expectedHolding(pgTextRows, predicate))
  })

  it.each(numPredicates)('WHERE %s matches Expr.holds (including NaN)', async (_, predicate) => {
    const where = Result.getOrThrow(Sql.toWhere(predicate))
    const found = await pg.query<{ id: string }>(
      `SELECT "id" FROM "nums" WHERE ${where.text} ORDER BY "id"`,
      [...where.params],
    )
    expect(found.rows.map(row => row.id)).toEqual(expectedHolding(numRows, predicate))
  })

  it('CHECK rejects unsafe operand and NaN as Schema.is does', async () => {
    const SafeArith = Schema.Struct({ x: Schema.Finite }).pipe(
      Expr.refine($ => Eq.equals(Num.mul($.x, 0), 0)),
    )
    const arithCheck = Result.getOrThrow(Sql.toCheck(SafeArith))
    await pg.exec(`CREATE TABLE "checked_arith" ("x" DOUBLE PRECISION, ${arithCheck})`)
    for (const value of [0, 3, MAX, PAST_SAFE, -PAST_SAFE]) {
      const stored = await pg.query(`INSERT INTO "checked_arith" VALUES ($1)`, [value]).then(
        () => true,
        () => false,
      )
      expect([value, stored]).toEqual([value, Schema.is(SafeArith)({ x: value })])
    }

    const NoNaNEq = Schema.Struct({ n: Schema.Number }).pipe(Expr.refine($ => Eq.is($.n, $.n)))
    const eqCheck = Result.getOrThrow(Sql.toCheck(NoNaNEq))
    await pg.exec(`CREATE TABLE "checked_nan_eq" ("n" DOUBLE PRECISION, ${eqCheck})`)
    for (const value of [0, 3, Number.NaN]) {
      const stored = await pg.query(`INSERT INTO "checked_nan_eq" VALUES ($1)`, [value]).then(
        () => true,
        () => false,
      )
      expect([value, stored]).toEqual([value, Schema.is(NoNaNEq)({ n: value })])
    }

    const NoNaNOrd = Schema.Struct({ n: Schema.Number }).pipe(Expr.refine($ => Ord.gt($.n, 0)))
    const ordCheck = Result.getOrThrow(Sql.toCheck(NoNaNOrd))
    await pg.exec(`CREATE TABLE "checked_nan_ord" ("n" DOUBLE PRECISION, ${ordCheck})`)
    for (const value of [-1, 3, Number.NaN]) {
      const stored = await pg.query(`INSERT INTO "checked_nan_ord" VALUES ($1)`, [value]).then(
        () => true,
        () => false,
      )
      expect([value, stored]).toEqual([value, Schema.is(NoNaNOrd)({ n: value })])
    }
  })
})

describe('SQLite (node:sqlite) K24 parity', () => {
  let db: DatabaseSync

  beforeAll(() => {
    db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE "arith" ("id" TEXT PRIMARY KEY, "x" REAL, "i" INTEGER)`)
    const insArith = db.prepare(`INSERT INTO "arith" VALUES (?, ?, ?)`)
    for (const row of arithRows) insArith.run(row.id, row.x, row.i)

    db.exec(`CREATE TABLE "texts" ("id" TEXT PRIMARY KEY, "s" TEXT, "t" TEXT)`)
    const insText = db.prepare(`INSERT INTO "texts" VALUES (?, ?, ?)`)
    for (const row of textRows) insText.run(row.id, row.s, row.t)

    db.exec(
      `CREATE TABLE "nums" ("id" TEXT PRIMARY KEY, "n" REAL, "num" REAL, "f" REAL, "i" INTEGER)`,
    )
    const insNum = db.prepare(`INSERT INTO "nums" VALUES (?, ?, ?, ?, ?)`)
    for (const row of sqliteNumRows) insNum.run(row.id, row.n, row.num, row.f, row.i)
  })

  afterAll(() => db.close())

  it.each(arithPredicates)('WHERE %s matches Expr.holds', (_, predicate) => {
    const where = Result.getOrThrow(Sql.toWhere(predicate, { dialect: 'sqlite' }))
    const found = db
      .prepare(`SELECT "id" FROM "arith" WHERE ${where.text} ORDER BY "id"`)
      .all(...toSqliteParams(where.params))
    expect(found.map(row => String(row['id']))).toEqual(expectedHolding(arithRows, predicate))
  })

  it.each(textPredicates)('WHERE %s matches Expr.holds (including NUL)', (_, predicate) => {
    const where = Result.getOrThrow(Sql.toWhere(predicate, { dialect: 'sqlite' }))
    const found = db
      .prepare(`SELECT "id" FROM "texts" WHERE ${where.text} ORDER BY "id"`)
      .all(...toSqliteParams(where.params))
    expect(found.map(row => String(row['id']))).toEqual(expectedHolding(textRows, predicate))
  })

  it.each(numPredicates)('WHERE %s matches Expr.holds on non-NaN rows', (_, predicate) => {
    const where = Result.getOrThrow(Sql.toWhere(predicate, { dialect: 'sqlite' }))
    const found = db
      .prepare(`SELECT "id" FROM "nums" WHERE ${where.text} ORDER BY "id"`)
      .all(...toSqliteParams(where.params))
    expect(found.map(row => String(row['id']))).toEqual(expectedHolding(sqliteNumRows, predicate))
  })

  it('CHECK rejects unsafe operand and NUL text as Schema.is does', () => {
    const SafeArith = Schema.Struct({ x: Schema.Finite }).pipe(
      Expr.refine($ => Eq.equals(Num.mul($.x, 0), 0)),
    )
    const arithCheck = Result.getOrThrow(Sql.toCheck(SafeArith, { dialect: 'sqlite' }))
    db.exec(`CREATE TABLE "checked_arith" ("x" REAL, ${arithCheck})`)
    const insArith = db.prepare(`INSERT INTO "checked_arith" VALUES (?)`)
    for (const value of [0, 3, MAX, PAST_SAFE, -PAST_SAFE]) {
      let stored = true
      try {
        insArith.run(value)
      } catch {
        stored = false
      }
      expect([value, stored]).toEqual([value, Schema.is(SafeArith)({ x: value })])
    }

    const NoNulEq = Schema.Struct({ s: Schema.String }).pipe(Expr.refine($ => Eq.is($.s, $.s)))
    const eqCheck = Result.getOrThrow(Sql.toCheck(NoNulEq, { dialect: 'sqlite' }))
    db.exec(`CREATE TABLE "checked_nul_eq" ("s" TEXT, ${eqCheck})`)
    const insEq = db.prepare(`INSERT INTO "checked_nul_eq" VALUES (?)`)
    for (const value of ['yes', '', 'x\u0000']) {
      let stored = true
      try {
        insEq.run(value)
      } catch {
        stored = false
      }
      expect([value, stored]).toEqual([value, Schema.is(NoNulEq)({ s: value })])
    }

    const NoNulMatch = Schema.Struct({ s: Schema.String }).pipe(
      Expr.refine($ => Expr.matchOrElse($.s, { yes: false }, true)),
    )
    const matchCheck = Result.getOrThrow(Sql.toCheck(NoNulMatch, { dialect: 'sqlite' }))
    db.exec(`CREATE TABLE "checked_nul_match" ("s" TEXT, ${matchCheck})`)
    const insMatch = db.prepare(`INSERT INTO "checked_nul_match" VALUES (?)`)
    for (const value of ['no', 'yes', 'x\u0000']) {
      let stored = true
      try {
        insMatch.run(value)
      } catch {
        stored = false
      }
      expect([value, stored]).toEqual([value, Schema.is(NoNulMatch)({ s: value })])
    }
  })
})

describe('columns whose Schema already rules out the refusal get no guard', () => {
  it('Text.schema gets no NUL guard on SQLite, and Schema.String gets none on Postgres', () => {
    const textCases = [
      Expr.in({ row: TextRow }, ({ row }) => Eq.is(row.t, row.t)),
      Expr.in({ row: TextRow }, ({ row }) => Eq.isNot(row.t, 'yes')),
      Expr.in({ row: TextRow }, ({ row }) => Eq.equals(row.t, row.t)),
      Expr.in({ row: TextRow }, ({ row }) => Eq.in(row.t, ['yes'])),
      Expr.in({ row: TextRow }, ({ row }) => Eq.among(row.t, ['yes'])),
      Expr.in({ row: TextRow }, ({ row }) => Expr.matchOrElse(row.t, { yes: false }, true)),
    ]
    for (const expr of textCases) {
      const sqlite = Result.getOrThrow(Sql.toWhere(expr, { dialect: 'sqlite' }))
      expect(sqlite.text).not.toContain('char(0)')
      expect(sqlite.text).not.toContain('instr(')
    }

    const pgString = Result.getOrThrow(
      Sql.toWhere(
        Expr.in({ row: TextRow }, ({ row }) => Eq.is(row.s, row.s)),
        {
          dialect: 'postgres',
        },
      ),
    )
    expect(pgString.text).not.toContain('char(0)')
    expect(pgString.text).not.toContain('instr(')
  })

  it('Schema.Finite and Schema.Int get no NaN guard on Postgres, and Schema.Number gets none on SQLite', () => {
    const safeNumCases = [
      Expr.in({ row: NumRow }, ({ row }) => Eq.is(row.f, row.f)),
      Expr.in({ row: NumRow }, ({ row }) => Eq.isNot(row.f, 0)),
      Expr.in({ row: NumRow }, ({ row }) => Eq.equals(row.f, row.f)),
      Expr.in({ row: NumRow }, ({ row }) => Eq.in(row.f, [1])),
      Expr.in({ row: NumRow }, ({ row }) => Eq.among(row.f, [1])),
      Expr.in({ row: NumRow }, ({ row }) => Ord.gt(row.f, 0)),
      Expr.in({ row: NumRow }, ({ row }) => Eq.is(row.i, row.i)),
      Expr.in({ row: NumRow }, ({ row }) => Ord.lte(row.i, 0)),
    ]
    for (const expr of safeNumCases) {
      const pg = Result.getOrThrow(Sql.toWhere(expr, { dialect: 'postgres' }))
      expect(pg.text).not.toContain('NaN')
    }

    const sqliteNum = Result.getOrThrow(
      Sql.toWhere(
        Expr.in({ row: NumRow }, ({ row }) => Eq.is(row.n, row.n)),
        {
          dialect: 'sqlite',
        },
      ),
    )
    expect(sqliteNum.text).not.toContain('NaN')
  })

  it('Schema.Int gets no operand guard in arithmetic, and Eq.among against [] gets no guard', () => {
    const intMul = Expr.in({ row: ArithRow }, ({ row }) => Eq.equals(Num.mul(row.i, 0), 0))
    const finiteMul = Expr.in({ row: ArithRow }, ({ row }) => Eq.equals(Num.mul(row.x, 0), 0))
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const intSql = Result.getOrThrow(Sql.toWhere(intMul, { dialect })).text
      const finiteSql = Result.getOrThrow(Sql.toWhere(finiteMul, { dialect })).text
      expect(intSql.split('NULLIF(NULLIF(').length - 1).toBe(1)
      expect(finiteSql.split('NULLIF(NULLIF(').length - 1).toBe(2)
    }

    expect(
      Result.getOrThrow(
        Sql.toWhere(
          Expr.in({ row: TextRow }, ({ row }) => Eq.among(row.s, [])),
          {
            dialect: 'sqlite',
          },
        ),
      ).text,
    ).toBe('FALSE')
    expect(
      Result.getOrThrow(
        Sql.toWhere(
          Expr.in({ row: NumRow }, ({ row }) => Eq.among(row.n, [])),
          {
            dialect: 'postgres',
          },
        ),
      ).text,
    ).toBe('FALSE')
  })
})
