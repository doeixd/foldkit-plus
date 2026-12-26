/**
 * An aggregate of `@doeixd/metakit/aggregates` and the kernel's fold of the
 * same body (`Arr.sum`, `Arr.any` and the rest, read by `Expr.evalResult`)
 * give one outcome over the same rows (#706; plan §9.3 row 92): the same
 * value, the same null, the same refusal reason. `evaluate` is held to it over
 * seeded row sets holding a row whose body refuses, null, NaN, an infinity,
 * a fraction and an integer past ±(2^53−1) in a `Schema.Int` field, and no
 * row. `AggregatesSql.toSql` is held to it on SQLite (`node:sqlite`) and
 * Postgres (PGlite) over the rows each database gives back, drawn from what
 * the Schema admits, as every SQL reader assumes of the columns it reads: a
 * `BIGINT` column holds no fraction, and SQLite stores NaN as NULL.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Num, Ord, Path } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import { boundary, evaluationBoundary, shapeCounts, shapes } from './support/shapes.js'

const MAX = Number.MAX_SAFE_INTEGER
const dotted = shapes.delimiterKey.keys[0]
const pastSafe: ReadonlyArray<number> = shapes.pastSafeRange.values

const Row = Schema.Struct({
  id: Schema.String,
  a: Schema.NullOr(Schema.Int),
  [dotted]: Schema.NullOr(Schema.Int),
  f: Schema.NullOr(Schema.Number),
})
type Row = typeof Row.Type
const list = Path.forSchema(Schema.Struct({ rows: Schema.Array(Row) })).rows

// Each body is written once and read by both: the aggregate's builder hands it
// the row, the kernel's fold the element it binds.
type At<E> = Path.PathAccessor<E, Row>
const plus = <E>(r: At<E>) => Num.add(r.a, r[dotted])
const plusHolds = <E>(r: At<E>) => Ord.gt(plus(r), 0)
const untaken = <E>(r: At<E>) => Expr.when(Ord.gt(r.a, 0), { then: r.a, else: plus(r) })

const cases = [
  ['sum a', Rows.sum(Row, r => r.a), Arr.sum(list, r => r.a)],
  ['sum a + p.q', Rows.sum(Row, plus), Arr.sum(list, plus)],
  ['count', Rows.count(Row), Arr.count(list, () => true)],
  ['count a + p.q > 0', Rows.count(Row, plusHolds), Arr.count(list, plusHolds)],
  ['min f', Rows.min(Row, r => r.f), Arr.min(list, r => r.f)],
  ['max f', Rows.max(Row, r => r.f), Arr.max(list, r => r.f)],
  ['min a + p.q', Rows.min(Row, plus), Arr.min(list, plus)],
  ['max of a branch not taken', Rows.max(Row, untaken), Arr.max(list, untaken)],
  ['every a + p.q > 0', Rows.every(Row, plusHolds), Arr.every(list, plusHolds)],
  ['any a + p.q > 0', Rows.any(Row, plusHolds), Arr.any(list, plusHolds)],
  ['every f > 0', Rows.every(Row, r => Ord.gt(r.f, 0)), Arr.every(list, r => Ord.gt(r.f, 0))],
  ['any f < 0', Rows.any(Row, r => Ord.lt(r.f, 0)), Arr.any(list, r => Ord.lt(r.f, 0))],
  ['any a is 1', Rows.any(Row, r => Eq.is(r.a, 1)), Arr.any(list, r => Eq.is(r.a, 1))],
] as const

interface Outcome {
  readonly value: unknown
  readonly refused: Option.Option<string>
}

const answered = (value: unknown): Outcome => ({ value, refused: Option.none() })
const refusedBy = (refusal: Node.Refusal): Outcome => ({
  value: null,
  refused: Option.some(refusal.reason),
})

const kernel = (
  fold: Expr.Expr<{ readonly rows: ReadonlyArray<Row> }, unknown>,
  rows: ReadonlyArray<Row>,
) => Result.match(Expr.evalResult(fold, { rows }), { onSuccess: answered, onFailure: refusedBy })

/** `evaluate`'s outcome; anything it throws but a `Refusal` fails the test. */
const evaluated = (aggregate: Rows.Aggregate<Row>, rows: ReadonlyArray<Row>): Outcome => {
  try {
    const value: unknown = Rows.evaluate(aggregate, rows)
    return answered(Option.isOption(value) ? Option.getOrNull(value) : value)
  } catch (error) {
    if (Node.isRefusal(error)) return refusedBy(error)
    throw error
  }
}

// Mulberry32, as in generate.ts.
const seeded = (from: number) => () => {
  from = (from + 0x6d2b79f5) | 0
  let t = Math.imul(from ^ (from >>> 15), 1 | from)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const admittedInts: ReadonlyArray<number | null> = [null, 0, 1, -1, 7, -7, MAX, -MAX]
const rejectedInts: ReadonlyArray<number> = [0.5, -2.5, ...pastSafe]
const floats: ReadonlyArray<number | null> = [
  null,
  0,
  3,
  -3,
  0.5,
  1e200,
  2 ** 60,
  Number.NaN,
  Infinity,
  -Infinity,
]

/** Row sets of zero to five rows; `rejected` is how often an `Int` field holds what its Schema rejects. */
const rowSets = (seed: number, count: number, rejected: number) => {
  const random = seeded(seed)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const int = () => (random() < rejected ? pick(rejectedInts) : pick(admittedInts))
  return Array.from({ length: count }, (_, set) =>
    Array.from({ length: Math.floor(random() * 6) }, (_, index): Row => ({
      id: `${set}-${index}`,
      a: int(),
      [dotted]: int(),
      f: pick(floats),
    })),
  )
}

/** What a row set holds of row 78's shapes and of the inputs #706 found apart. */
const drawShapes = () => {
  const drawn = shapeCounts([
    ...boundary(evaluationBoundary),
    shapes.pastSafeRange,
    shapes.delimiterKey,
    shapes.untakenBranch,
  ])
  const seen = new Map<string, number>()
  const saw = (label: string) => seen.set(label, (seen.get(label) ?? 0) + 1)
  return {
    draw: (rows: ReadonlyArray<Row>) => {
      const ints = rows.flatMap(row => [row.a, row[dotted]])
      // A `Schema.Number` field admits one, so the SQL draws hold it there.
      if ([...ints, ...rows.map(row => row.f)].some(n => n !== null && pastSafe.includes(n)))
        drawn.drew(shapes.pastSafeRange)
      if (rows.some(row => row[dotted] !== null)) drawn.drew(shapes.delimiterKey)
      if (rows.some(row => row.a === null && row[dotted] !== null)) drawn.drew(shapes.untakenBranch)
      if (rows.length === 0) saw('no row')
      if (rows.some(row => row.a === null || row.f === null)) saw('a null')
      if (rows.some(row => Number.isNaN(row.f))) saw('NaN')
      if (rows.some(row => row.f === Infinity || row.f === -Infinity)) saw('an infinity')
      if (ints.some(n => n !== null && !Number.isInteger(n))) saw('a fraction in an Int field')
      if (rows.some(row => Result.isFailure(Expr.evalResult(plus(Path.forSchema(Row)), row))))
        saw('a row whose body refuses')
    },
    missing: (wanted: ReadonlyArray<string>) => [
      ...drawn.missing(),
      ...wanted.filter(label => !seen.has(label)),
    ],
  }
}

const memorySeed = 706
const memoryCount = 600

it(`evaluate gives the kernel fold's outcome (seed ${memorySeed}, ${memoryCount} row sets)`, () => {
  const drawn = drawShapes()
  const differ: Array<string> = []
  for (const rows of rowSets(memorySeed, memoryCount, 0.2)) {
    drawn.draw(rows)
    for (const [name, aggregate, fold] of cases) {
      const mine = evaluated(aggregate, rows)
      const reference = kernel(fold, rows)
      try {
        expect(mine).toEqual(reference)
      } catch {
        differ.push(`${name} over ${JSON.stringify(rows)}`)
      }
    }
  }
  expect(differ.slice(0, 5)).toEqual([])
  expect(
    drawn.missing([
      'no row',
      'a null',
      'NaN',
      'an infinity',
      'a fraction in an Int field',
      'a row whose body refuses',
    ]),
  ).toEqual([])
})

let pg: PGlite
let lite: DatabaseSync

beforeAll(async () => {
  pg = new PGlite()
  lite = new DatabaseSync(':memory:')
  await pg.exec(
    `CREATE TABLE "rows" ("id" TEXT PRIMARY KEY, "a" BIGINT, "${dotted}" BIGINT, "f" DOUBLE PRECISION)`,
  )
  lite.exec(
    `CREATE TABLE "rows" ("id" TEXT PRIMARY KEY, "a" INTEGER, "${dotted}" INTEGER, "f" REAL)`,
  )
}, 60_000)

afterAll(async () => {
  await pg.close()
  lite.close()
})

type Dialect = 'postgres' | 'sqlite'

const run = async (
  dialect: Dialect,
  text: string,
  params: ReadonlyArray<unknown>,
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  dialect === 'postgres'
    ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
    : lite
        .prepare(text)
        .all(...params.map(p => (typeof p === 'boolean' ? Number(p) : (p as SQLInputValue))))

const numberOrNull = (value: unknown): number | null => (value === null ? null : Number(value))

/** The rows as the database holds them, which both readers are then asked about. */
const store = async (dialect: Dialect, rows: ReadonlyArray<Row>): Promise<ReadonlyArray<Row>> => {
  await run(dialect, `DELETE FROM "rows"`, [])
  for (const row of rows) {
    await run(
      dialect,
      `INSERT INTO "rows" VALUES (${dialect === 'postgres' ? '$1, $2, $3, $4' : '?, ?, ?, ?'})`,
      [row.id, row.a, row[dotted], row.f],
    )
  }
  return (await run(dialect, `SELECT * FROM "rows" ORDER BY "id"`, [])).map(held => ({
    id: String(held['id']),
    a: numberOrNull(held['a']),
    [dotted]: numberOrNull(held[dotted]),
    f: numberOrNull(held['f']),
  }))
}

const sqlOutcome = async (
  dialect: Dialect,
  aggregate: Rows.Aggregate<Row>,
): Promise<{ readonly value: unknown; readonly refused: boolean }> => {
  const { value, refused } = Result.getOrThrow(
    RowsSql.toSql(aggregate, { dialect, sqliteSum: { maxRows: 8, maxAbsContribution: MAX } }),
  )
  const flag = Option.match(refused, {
    onNone: () => ({ text: 'FALSE', params: [] }),
    onSome: fragment => fragment,
  })
  const [found] = await run(
    dialect,
    `SELECT ${value.text} AS "v", ${flag.text} AS "r" FROM "rows"`,
    [...value.params, ...flag.params],
  )
  const v = found!['v']
  return {
    value:
      v === null || typeof v === 'boolean'
        ? v
        : aggregate._tag === 'Every' || aggregate._tag === 'Any'
          ? v === 1
          : Number(v),
    refused: found!['r'] === true || found!['r'] === 1,
  }
}

const sqlSeed = 20261130
const sqlCount = 80

it.each(['sqlite', 'postgres'] as const)(
  `toSql on %s gives the kernel fold's value and refusal (seed ${sqlSeed}, ${sqlCount} row sets)`,
  async dialect => {
    const drawn = drawShapes()
    const differ: Array<string> = []
    for (const drawnRows of rowSets(sqlSeed, sqlCount, 0)) {
      const rows = await store(dialect, drawnRows)
      drawn.draw(rows)
      for (const [name, aggregate, fold] of cases) {
        const reference = kernel(fold, rows)
        const found = await sqlOutcome(dialect, aggregate)
        const expected = { value: reference.value, refused: Option.isSome(reference.refused) }
        try {
          expect(found).toEqual(expected)
        } catch {
          differ.push(`${name} over ${JSON.stringify(rows)}: ${JSON.stringify(found)}`)
        }
      }
    }
    expect(differ.slice(0, 5)).toEqual([])
    expect(
      drawn.missing([
        'no row',
        'a null',
        'an infinity',
        'a row whose body refuses',
        ...(dialect === 'postgres' ? ['NaN'] : []),
      ]),
    ).toEqual([])
  },
  60_000,
)
