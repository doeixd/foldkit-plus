/**
 * Integers worked out in SQL at the ends of the safe range, over every column
 * type that holds them. Where operands and result are safe, a step on the way
 * may not be (a remainder added to a divisor, a sum that comes back), and a
 * float rounds it. Each operator that gives a number is in `terms`, so one
 * added to the kernel is an error here until it is held to evaluation too.
 */
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Expr, type Node, Num, Path, Time } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Sql from '@doeixd/metakit/sql'

const most = Number.MAX_SAFE_INTEGER
const least = Number.MIN_SAFE_INTEGER

const Row = Schema.Struct({ a: Schema.Int, b: Schema.Int })
const { row } = Path.forEnv({ row: Row })
type Term = Expr.Expr<{ readonly row: typeof Row.Type }, unknown>

const modes = ['half-even', 'half-away-from-zero', 'floor', 'ceiling', 'toward-zero'] as const

const terms: Readonly<
  Record<Extract<Node.CoreOpId, `num.${string}` | `time.${string}`>, ReadonlyArray<Term>>
> = {
  'num.add': [Num.add(row.a, row.b), Num.sub(Num.add(row.a, row.b), row.b)],
  'num.sub': [Num.sub(row.a, row.b)],
  'num.mul': [Num.mul(row.a, row.b)],
  'num.neg': [Num.neg(row.a)],
  'num.div': modes.flatMap(rounding => [
    Num.div(row.a, row.b, { rounding, onZero: 'null' }),
    Num.div(row.a, 2, { rounding }),
    Num.div(row.a, most, { rounding }),
  ]),
  'num.rem': [Num.rem(row.a, row.b, { onZero: 'null' }), Num.rem(row.a, 3)],
  'num.mulScaled': [-1, 0, 1, 2, 15, 16, 17].map(shift => Num.mulScaled(row.a, row.b, { shift })),
  'time.addDays': [Time.addDays(row.a, row.b)],
  'time.addMonths': [Time.addMonths(row.a, row.b)],
  'time.daysBetween': [Time.daysBetween(row.a, row.b)],
  'time.startOfMonth': [Time.startOfMonth(row.a)],
  'time.overlaps': [Time.overlaps(row.a, row.b, 0, 10)],
}

// The square of 94906267 is past the safe integers, and that of 94906265 within them.
const values = [0, 1, -1, 3, -7, 10, 100, 94906265, 94906267, most, least, most - 1, least + 2]
const pairs = values.flatMap(a => values.map(b => ({ a, b })))

let postgres: PGlite
let sqlite: DatabaseSync
beforeAll(async () => {
  postgres = await PGlite.create()
  sqlite = new DatabaseSync(':memory:')
}, 60_000)
afterAll(async () => {
  await postgres.close()
  sqlite.close()
})

/** The statements that leave the table `held` with `rows` in columns `names` of `type`. */
const holding = (
  type: string,
  names: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<number>>,
): string => `
  DROP TABLE IF EXISTS "held";
  CREATE TABLE "held" ("id" integer, ${names.map(name => `"${name}" ${type}`).join(', ')});
  INSERT INTO "held" VALUES ${rows.map((row, id) => `(${[id, ...row].join(', ')})`).join(', ')};`

/** An answer as evaluation gives it: a driver may give a number as text, and SQLite holds no boolean. */
const plain = (value: unknown): unknown =>
  typeof value === 'boolean' ? Number(value) : typeof value === 'string' ? Number(value) : value

/** Every pair whose answer in SQL is not evaluation's, a refusal being null in SQL. */
const faults = (term: Term, given: ReadonlyArray<Record<string, unknown>>) =>
  pairs.flatMap((pair, id) => {
    const wanted = plain(Result.getOrNull(Expr.evalResult(term, { row: pair })) ?? null)
    const got = plain(given[id]!['given'])
    return got === wanted ? [] : [{ ...pair, wanted, got }]
  })

const cells = Object.entries(terms).flatMap(([id, held]) =>
  held.map((term, at) => [id, at, term] as const),
)

describe.each(['bigint', 'numeric'])('a Postgres %s column', type => {
  beforeAll(() =>
    postgres.exec(
      holding(
        type,
        ['a', 'b'],
        pairs.map(({ a, b }) => [a, b]),
      ),
    ),
  )

  it.each(cells)('%s (%i) gives what evaluation gives', async (_id, _at, term) => {
    const { text, params } = Result.getOrThrow(Sql.toValue(term, { dialect: 'postgres' }))
    const given = await postgres.query<Record<string, unknown>>(
      `SELECT ${text} AS "given" FROM "held" ORDER BY "id"`,
      [...params],
    )
    expect(faults(term, given.rows)).toEqual([])
  })
})

describe.each(['integer', 'real', 'numeric'])('a SQLite %s column', type => {
  beforeAll(() =>
    sqlite.exec(
      holding(
        type,
        ['a', 'b'],
        pairs.map(({ a, b }) => [a, b]),
      ),
    ),
  )

  it.each(cells)('%s (%i) gives what evaluation gives', (_id, _at, term) => {
    const { text, params } = Result.getOrThrow(Sql.toValue(term, { dialect: 'sqlite' }))
    const given = sqlite
      .prepare(`SELECT ${text} AS "given" FROM "held" ORDER BY "id"`)
      .all(...params)
    expect(faults(term, given)).toEqual([])
  })
})

describe('a sum over rows', () => {
  const sums = [
    ['within the range', [7, -3, 10]],
    ['past it on the way and back', [most, most, least, least, 5]],
    ['at its end', [most, 1, -1]],
    ['past its end', [most, 1]],
  ] as const
  const Held = Schema.Struct({ v: Schema.Int })
  const total = Rows.sum(Held, held => held.v)
  const listed = Path.forEnv({ row: Schema.Struct({ rows: Schema.Array(Held) }) }).row.rows
  /** What a total is, and whether the rows refuse it. */
  const evaluated = (held: ReadonlyArray<number>) => {
    const answer = Expr.evalResult(
      Arr.sum(listed, each => each.v),
      {
        row: { rows: held.map(v => ({ v })) },
      },
    )
    return { given: Result.getOrNull(answer), refused: Number(Result.isFailure(answer)) }
  }
  const read = (found: Record<string, unknown> | undefined) => ({
    given: plain(found?.['given']),
    refused: plain(found?.['refused']),
  })

  it.each(
    ['bigint', 'numeric'].flatMap(type => sums.map(([name, held]) => [type, name, held] as const)),
  )('of a Postgres %s column, %s', async (type, _name, held) => {
    const { value, refused } = Result.getOrThrow(RowsSql.toSql(total, { dialect: 'postgres' }))
    const flag = Option.getOrThrow(refused)
    await postgres.exec(
      holding(
        type,
        ['v'],
        held.map(v => [v]),
      ),
    )
    const { rows } = await postgres.query<Record<string, unknown>>(
      `SELECT ${value.text} AS "given", ${flag.text} AS "refused" FROM "held"`,
      [...value.params, ...flag.params],
    )
    expect(read(rows[0])).toEqual(evaluated(held))
  })

  it.each(
    ['integer', 'real', 'numeric'].flatMap(type =>
      sums.map(([name, held]) => [type, name, held] as const),
    ),
  )('of a SQLite %s column, %s', (type, _name, held) => {
    const { value, refused } = Result.getOrThrow(
      RowsSql.toSql(total, {
        dialect: 'sqlite',
        sqliteSum: { maxRows: 8, maxAbsContribution: most },
      }),
    )
    const flag = Option.getOrThrow(refused)
    sqlite.exec(
      holding(
        type,
        ['v'],
        held.map(v => [v]),
      ),
    )
    const found = sqlite
      .prepare(`SELECT ${value.text} AS "given", ${flag.text} AS "refused" FROM "held"`)
      .get(...value.params, ...flag.params)
    expect(read(found)).toEqual(evaluated(held))
  })
})
