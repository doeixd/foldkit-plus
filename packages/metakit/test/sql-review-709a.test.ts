/**
 * Inputs where an outside review (#709, items 1, 2, 3, 5, 6, 8 and 10) found
 * SQL answering differently from `Expr.evalResult` and `Transition.run`, each
 * on SQLite (`node:sqlite`) and Postgres (PGlite): a boolean needle that is not
 * a column, a NUL in a list element or in a template-literal column (SQLite
 * alone stores one), a literal union whose literals differ only in case in a
 * `COLLATE NOCASE` column, an infinite needle, a lone surrogate in a list, and
 * a floor division by a literal near 2^53.
 * `pnpm mutate packages/metakit/test/sql-review-709a.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Null, Num, Ord, Path, Str, Transition } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

const MAX = Number.MAX_SAFE_INTEGER
const dialects = ['postgres', 'sqlite'] as const

const Row = Schema.Struct({
  id: Schema.String,
  flag: Schema.NullOr(Schema.Boolean),
  bs: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Boolean))),
  ss: Schema.NullOr(Schema.Array(Schema.String)),
  tag: Schema.Literals(['a', 'A']),
  tpl: Schema.NullOr(Schema.TemplateLiteral(['x', Schema.String])),
  f: Schema.NullOr(Schema.Number),
  fs: Schema.NullOr(Schema.Array(Schema.Number)),
  n: Schema.Int,
})
type Row = typeof Row.Type

const rows: ReadonlyArray<Row> = [
  {
    id: 'r1',
    flag: true,
    bs: [null, true],
    ss: ['ok'],
    tag: 'a',
    tpl: 'xy',
    f: Infinity,
    fs: [1],
    n: 2,
  },
  {
    id: 'r2',
    flag: null,
    bs: [false],
    ss: ['ok', 'x\u0000y'],
    tag: 'A',
    tpl: 'x\u0000y',
    f: -Infinity,
    fs: [1, 2],
    n: -2,
  },
  { id: 'r3', flag: false, bs: [true], ss: ['\ud800'], tag: 'a', tpl: 'x', f: 1, fs: [1], n: MAX },
  {
    id: 'r4',
    flag: null,
    bs: null,
    ss: ['a\udc00b', 'x'],
    tag: 'A',
    tpl: null,
    f: 2,
    fs: [],
    n: -MAX,
  },
  {
    id: 'r5',
    flag: true,
    bs: [false, null],
    ss: ['\u0000'],
    tag: 'a',
    tpl: 'x\u0000',
    f: null,
    fs: null,
    n: 0,
  },
  { id: 'r6', flag: false, bs: [], ss: null, tag: 'A', tpl: 'xx', f: 1, fs: [2], n: 7 },
  { id: 'r7', flag: null, bs: [true], ss: [], tag: 'a', tpl: 'x', f: 1, fs: [1, -Infinity], n: 1 },
]
const holdsNul = (row: Row) =>
  [row.tpl, ...(row.ss ?? [])].some(text => text !== null && text.includes('\u0000'))
/** Postgres stores no NUL, so only SQLite holds those rows. */
const rowsOf = (dialect: Sql.SqlDialect) =>
  dialect === 'postgres' ? rows.filter(row => !holdsNul(row)) : rows

const { row } = Path.forEnv({ row: Row })
type X<A> = Expr.Expr<{ readonly row: Row }, A>

/** Each case by the item of #709 it holds. */
const values: ReadonlyArray<readonly [item: string, expr: X<unknown>]> = [
  ['1: a boolean needle from coalesce', Arr.has(row.bs, Null.coalesce(row.flag, false))],
  ['1: a boolean needle from a column', Arr.has(row.bs, row.flag)],
  ['2: a NUL in a list element', Arr.has(row.ss, 'ok')],
  ['2: a NUL in a list element, negated', Bool.not(Arr.has(row.ss, 'ok'))],
  ['10: a NUL in a template-literal column', Str.startsWith(row.tpl, 'x')],
  ['10: a NUL in a template-literal column, negated', Bool.not(Str.startsWith(row.tpl, 'x'))],
  ['3: Eq.in over a case-only literal union', Eq.in(row.tag, ['A'])],
  ['3: Eq.among over a case-only literal union', Eq.among(row.tag, ['A'])],
  ['3: Eq.is over a case-only literal union', Eq.is(row.tag, 'A')],
  ['3: Match over a case-only literal union', Expr.match(row.tag, { A: 1, a: 2 })],
  ['3: matchOrElse over a case-only literal union', Expr.matchOrElse(row.tag, { a: 1 }, 2)],
  ['5: an infinite needle', Arr.has(row.fs, row.f)],
  ['5: an infinite needle, negated', Bool.not(Arr.has(row.fs, row.f))],
  ['6: a lone surrogate read as U+FFFD', Arr.has(row.ss, '�')],
  ['6: a lone surrogate inside text', Arr.has(row.ss, 'a�b')],
  ['6: U+FFFE is not U+FFFD', Arr.has(row.ss, '￾')],
  ['8: floor by a literal near 2^53', Num.div(row.n, MAX, { rounding: 'floor' })],
  ['8: ceiling by a literal near 2^53', Num.div(row.n, MAX, { rounding: 'ceiling' })],
  ['8: half-even by a literal near 2^53', Num.div(row.n, MAX - 1, { rounding: 'half-even' })],
  ['8: floor by a literal, compared', Ord.gt(Num.div(row.n, MAX, { rounding: 'floor' }), 0)],
]
/** The boolean cases, which a filter is asked too. */
const predicates: ReadonlyArray<readonly [item: string, expr: X<boolean | null>]> = [
  ['1: a boolean needle from coalesce', Arr.has(row.bs, Null.coalesce(row.flag, false))],
  ['2: a NUL in a list element, negated', Bool.not(Arr.has(row.ss, 'ok'))],
  ['10: a NUL in a template-literal column', Str.startsWith(row.tpl, 'x')],
  ['10: a NUL in a template-literal column, negated', Bool.not(Str.startsWith(row.tpl, 'x'))],
  ['3: Eq.in over a case-only literal union', Eq.in(row.tag, ['A'])],
  ['3: Eq.among over a case-only literal union', Eq.among(row.tag, ['A'])],
  ['3: Eq.is over a case-only literal union', Eq.is(row.tag, 'A')],
  ['5: an infinite needle, negated', Bool.not(Arr.has(row.fs, row.f))],
  ['6: a lone surrogate read as U+FFFD', Arr.has(row.ss, '�')],
  ['8: floor by a literal, compared', Ord.gt(Num.div(row.n, MAX, { rounding: 'floor' }), 0)],
]

let pg: PGlite
let lite: DatabaseSync

const sqliteValue = (value: unknown): SQLInputValue => {
  if (typeof value === 'boolean') return value ? 1 : 0
  // JSON has no infinity; SQLite reads 9e999 as one.
  if (Array.isArray(value)) {
    return `[${value.map(each => (each === Infinity ? '9e999' : each === -Infinity ? '-9e999' : JSON.stringify(each))).join(',')}]`
  }
  if (value === null || typeof value === 'number' || typeof value === 'string') return value
  throw new Error(`SQLite is bound ${typeof value}`)
}
const selectAll = async (
  dialect: Sql.SqlDialect,
  text: string,
  params: ReadonlyArray<unknown>,
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  dialect === 'postgres'
    ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
    : lite.prepare(text).all(...params.map(sqliteValue))

const columns = ['id', 'flag', 'bs', 'ss', 'tag', 'tpl', 'f', 'fs', 'n'] as const

beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
  await pg.exec(`CREATE TABLE "t" ("id" TEXT PRIMARY KEY, "flag" BOOLEAN, "bs" BOOLEAN[], "ss" TEXT[],
    "tag" TEXT, "tpl" TEXT, "f" DOUBLE PRECISION, "fs" DOUBLE PRECISION[], "n" BIGINT);
    CREATE TABLE "d" ("id" TEXT PRIMARY KEY, "n" BIGINT)`)
  // A column may declare a collation that folds what evaluation tells apart.
  lite.exec(`CREATE TABLE "t" ("id" TEXT PRIMARY KEY, "flag" INTEGER, "bs" TEXT, "ss" TEXT,
    "tag" TEXT COLLATE NOCASE, "tpl" TEXT, "f" REAL, "fs" TEXT, "n" INTEGER);
    CREATE TABLE "d" ("id" TEXT PRIMARY KEY, "n" INTEGER)`)
  for (const dialect of dialects) {
    for (const each of rowsOf(dialect)) {
      const marks = columns.map((_, i) => (dialect === 'postgres' ? `$${i + 1}` : '?'))
      await selectAll(
        dialect,
        `INSERT INTO "t" VALUES (${marks.join(', ')})`,
        columns.map(name => each[name]),
      )
    }
  }
}, 60_000)

afterAll(async () => {
  await pg.close()
  lite.close()
})

/** What evaluation gives, a refusal as null, which is how SQL writes one. */
const reference = (expr: X<unknown>, each: Row): unknown =>
  Result.getOrElse(Expr.evalResult(expr, { row: each }), () => null)

/** A database's answer as evaluation spells it: SQLite's booleans are 0/1. */
const spelled = (value: unknown, like: unknown): unknown =>
  value === null
    ? null
    : typeof like === 'boolean'
      ? value === true || value === 1
      : typeof value === 'bigint' || typeof value === 'string'
        ? Number(value)
        : value

describe('#709: SQL gives what evaluation gives', () => {
  it('the rows hold each input the items name', () => {
    const refused = (expr: X<unknown>, reason: string) =>
      rows.some(each => {
        const result = Expr.evalResult(expr, { row: each })
        return Result.isFailure(result) && result.failure.reason === reason
      })
    expect(refused(Arr.has(row.ss, 'ok'), 'unportable')).toBe(true)
    expect(refused(Str.startsWith(row.tpl, 'x'), 'unportable')).toBe(true)
    expect(refused(Arr.has(row.fs, row.f), 'non-finite')).toBe(true)
    expect(rows.every(each => Schema.is(Row)(each))).toBe(true)
  })

  it.each(
    dialects.flatMap(dialect => values.map(([item, expr]) => [dialect, item, expr] as const)),
  )('%s, %s, selected', async (dialect, _, expr) => {
    const fragment = Sql.toValue(expr, { dialect })
    expect(
      Result.isSuccess(fragment),
      Result.isFailure(fragment) ? fragment.failure.message : '',
    ).toBe(true)
    if (Result.isFailure(fragment)) return
    const found = await selectAll(
      dialect,
      `SELECT ${fragment.success.text} AS "v" FROM "t" ORDER BY "id"`,
      fragment.success.params,
    )
    const expected = rowsOf(dialect).map(each => reference(expr, each))
    expect(found.map((each, i) => spelled(each['v'], expected[i]))).toEqual(expected)
  })

  it.each(
    dialects.flatMap(dialect => predicates.map(([item, expr]) => [dialect, item, expr] as const)),
  )('%s, %s, as a filter', async (dialect, _, expr) => {
    const where = Result.getOrThrow(Sql.toWhere(expr, { dialect }))
    const found = await selectAll(
      dialect,
      `SELECT "id" FROM "t" WHERE ${where.text} ORDER BY "id"`,
      where.params,
    )
    expect(found.map(each => each['id'])).toEqual(
      rowsOf(dialect)
        .filter(each => reference(expr, each) === true)
        .map(each => each.id),
    )
  })

  const DivRow = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const divide = Transition.make({
    state: DivRow,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, Num.div(state.n, MAX, { rounding: 'floor' }))],
  })
  const divRows = [
    { id: 'd1', n: 2 },
    { id: 'd2', n: -2 },
    { id: 'd3', n: MAX },
    { id: 'd4', n: -MAX },
  ]
  it.each(dialects)(
    '%s, 8: an UPDATE dividing by a literal near 2^53 stores the floor',
    async dialect => {
      await selectAll(dialect, `DELETE FROM "d"`, [])
      for (const each of divRows) {
        await selectAll(
          dialect,
          `INSERT INTO "d" VALUES (${dialect === 'postgres' ? '$1, $2' : '?, ?'})`,
          [each.id, each.n],
        )
      }
      const update = Result.getOrThrow(Sql.toUpdate('d', divide, {}, { dialect }))
      await selectAll(dialect, update.text, update.params)
      const found = await selectAll(dialect, `SELECT "n" FROM "d" ORDER BY "id"`, [])
      expect(found.map(each => spelled(each['n'], 0))).toEqual(
        divRows.map(each => Result.getOrThrow(Transition.run(divide, each, {})).n),
      )
    },
  )
})
