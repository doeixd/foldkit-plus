/**
 * Where SQL would use the NULL a refusal lowers to as a value, the lowering
 * writes the test of refusal beside it (plan row 72): an `UPDATE` leaves a
 * refused step's row as it was, an aggregate says `refused`, and an operation
 * that handles null itself is NULL over a refused argument. Each on Postgres
 * (PGlite) and SQLite (`node:sqlite`), against `Transition.run`, the
 * aggregate's `evaluate` and `Expr.evalResult`.
 * `pnpm mutate packages/metakit-drizzle/test/sql-refusal-kept.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { bigint, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text as sqliteText } from 'drizzle-orm/sqlite-core'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Drizzle from '../src/index.js'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Sql from '@doeixd/metakit/sql'
import { expectRefusedNode } from '../../metakit/test/support/refusal.js'
import { refusedInvalid } from '../../metakit/test/support/refusedInvalid.js'

const MAX = Number.MAX_SAFE_INTEGER
const dialects = ['postgres', 'sqlite'] as const

const Row = Schema.Struct({
  id: Schema.String,
  a: Schema.NullOr(Schema.Int),
  b: Schema.NullOr(Schema.Int),
  r: Schema.NullOr(Schema.Int),
})
type Row = typeof Row.Type

const seeds: ReadonlyArray<Row> = [
  { id: 'max', a: MAX, b: 0, r: 5 },
  { id: 'three', a: 3, b: 0, r: 5 },
  { id: 'none', a: null, b: 0, r: 5 },
]

let pg: PGlite
let lite: DatabaseSync

const run = async (
  dialect: Sql.SqlDialect,
  text: string,
  params: ReadonlyArray<unknown>,
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  dialect === 'postgres'
    ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
    : lite.prepare(text).all(...(params as Array<SQLInputValue>))

const reset = async (dialect: Sql.SqlDialect) => {
  await run(dialect, `DELETE FROM "rows"`, [])
  for (const seed of seeds) {
    await run(
      dialect,
      `INSERT INTO "rows" VALUES (${dialect === 'postgres' ? '$1, $2, $3, $4' : '?, ?, ?, ?'})`,
      [seed.id, seed.a, seed.b, seed.r],
    )
  }
}

const table = async (dialect: Sql.SqlDialect): Promise<ReadonlyArray<Row>> =>
  (await run(dialect, `SELECT "id", "a", "b", "r" FROM "rows" ORDER BY "id"`, [])).map(each => ({
    id: String(each['id']),
    a: each['a'] === null ? null : Number(each['a']),
    b: each['b'] === null ? null : Number(each['b']),
    r: each['r'] === null ? null : Number(each['r']),
  }))

beforeAll(async () => {
  pg = new PGlite()
  lite = new DatabaseSync(':memory:')
  await pg.exec(`CREATE TABLE "rows" ("id" TEXT PRIMARY KEY, "a" BIGINT, "b" BIGINT, "r" BIGINT)`)
  lite.exec(`CREATE TABLE "rows" ("id" TEXT PRIMARY KEY, "a" INTEGER, "b" INTEGER, "r" INTEGER)`)
}, 60_000)

afterAll(async () => {
  await pg.close()
  lite.close()
})

describe('an UPDATE leaves the row of a refused step as it was', () => {
  const Bump = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(state.r, Num.add(state.a, 1)),
      Transition.set(state.b, 7),
    ],
  })
  const Announce = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.b, 7)],
    emits: ({ state }) => [
      Transition.emit('Next', { next: Num.add(state.a, 1) }, { when: Ord.gte(state.b, 0) }),
    ],
  })
  type Step = Transition.Transition<Row, {}, unknown>
  const transitions: ReadonlyArray<readonly [string, Step]> = [
    ['a write', Bump],
    ['an emit', Announce],
  ]
  /** What `Transition.run` leaves of each row: a refused step leaves it as it was. */
  const after = (transition: Step): ReadonlyArray<Row> =>
    seeds
      .map(seed => Result.getOrElse(Transition.run(transition, seed, {}), () => seed))
      .sort((x, y) => x.id.localeCompare(y.id))

  it('refuses the step of the row at the edge, and only that one', () => {
    for (const [, transition] of transitions) {
      expect(seeds.map(seed => Result.isFailure(Transition.run(transition, seed, {})))).toEqual([
        true,
        false,
        false,
      ])
    }
  })

  const pgRows = pgTable('rows', {
    id: pgText('id').primaryKey(),
    a: bigint('a', { mode: 'number' }),
    b: bigint('b', { mode: 'number' }),
    r: bigint('r', { mode: 'number' }),
  })
  const sqliteRows = sqliteTable('rows', {
    id: sqliteText('id').primaryKey(),
    a: integer('a'),
    b: integer('b'),
    r: integer('r'),
  })

  it.each(
    dialects.flatMap(dialect =>
      transitions.map(([name, transition]) => [dialect, name, transition] as const),
    ),
  )('%s, %s, as text', async (dialect, _, transition) => {
    await reset(dialect)
    const update = Result.getOrThrow(Sql.toUpdate('rows', transition, {}, { dialect }))
    await run(dialect, update.text, update.params)
    expect(await table(dialect)).toEqual(after(transition))
  })

  it.each(dialects)('%s, a write, through Drizzle', async dialect => {
    await reset(dialect)
    const built = Result.getOrThrow(
      dialect === 'postgres'
        ? Drizzle.toUpdate(Bump, {}, pgRows, { dialect })
        : Drizzle.toUpdate(Bump, {}, sqliteRows, { dialect }),
    )
    if (dialect === 'postgres') {
      await drizzlePg({ client: pg }).update(pgRows).set(built.set).where(built.where)
    } else {
      await drizzleSqlite({ client: lite }).update(sqliteRows).set(built.set).where(built.where)
    }
    expect(await table(dialect)).toEqual(after(Bump))
  })

  it.each(dialects)('%s writes an update that cannot refuse as it always did', dialect => {
    const Copy = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.r, state.a), Transition.set(state.b, 7)],
    })
    expect(Result.getOrThrow(Sql.toUpdate('rows', Copy, {}, { dialect }))).toEqual(
      dialect === 'postgres'
        ? {
            text: 'UPDATE "rows" SET "r" = "a", "b" = $1::bigint WHERE $2::boolean',
            params: [7, true],
          }
        : {
            text: 'UPDATE "rows" SET "r" = ("a" + 0), "b" = CAST(? AS INTEGER) WHERE ?',
            params: [7, 1],
          },
    )
  })
})

describe('an UPDATE leaves unwritten a row the step would leave invalid (W12 item 66)', () => {
  // `b` and `r` take only 0 to 9, which every seed's (0 and 5) holds; `a` holds more.
  const digit = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }))
  const Small = Schema.Struct({
    id: Schema.String,
    a: Schema.NullOr(Schema.Int),
    b: Schema.NullOr(digit),
    r: digit,
  })
  type Step = Transition.Transition<typeof Small.Type, {}, unknown>
  /** The seeds as `Small` reads them: each `r` is 5, as `reset` writes it. */
  const small: ReadonlyArray<typeof Small.Type> = seeds.map(seed => ({ ...seed, r: 5 }))
  const cases: ReadonlyArray<readonly [string, Step, ReadonlyArray<boolean>]> = [
    [
      // max is past 9, so refused; three fits, and none's null `b` takes.
      'a read whose own check does not bound it',
      Transition.make({
        state: Small,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.b, state.a)],
      }),
      [true, false, false],
    ],
    [
      'a literal past the bound',
      Transition.make({
        state: Small,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.r, 12)],
      }),
      [true, true, true],
    ],
    [
      'arithmetic past the bound',
      Transition.make({
        state: Small,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.r, Num.add(state.r, 5))],
      }),
      [true, true, true],
    ],
    [
      'arithmetic within it',
      Transition.make({
        state: Small,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.r, Num.add(state.r, 4))],
      }),
      [false, false, false],
    ],
  ]

  it('the step refuses as Invalid where the case says, and nowhere else', () => {
    for (const [, transition, refused] of cases) {
      expect(small.map(seed => refusedInvalid(Transition.run(transition, seed, {})))).toEqual(
        refused,
      )
      expect(small.map(seed => Result.isFailure(Transition.run(transition, seed, {})))).toEqual(
        refused,
      )
    }
  })

  it.each(
    dialects.flatMap(dialect =>
      cases.map(([name, transition]) => [dialect, name, transition] as const),
    ),
  )('%s, %s', async (dialect, _, transition) => {
    await reset(dialect)
    const update = Result.getOrThrow(Sql.toUpdate('rows', transition, {}, { dialect }))
    await run(dialect, update.text, update.params)
    expect(await table(dialect)).toEqual(
      small
        .map(seed => Result.getOrElse(Transition.run(transition, seed, {}), () => seed))
        .sort((x, y) => x.id.localeCompare(y.id)),
    )
  })
})

describe('an aggregate says refused where evaluate refuses', () => {
  const Entry = Schema.Struct({ a: Schema.NullOr(Schema.Int) })
  const plusOne = ($: Path.PathAccessor<typeof Entry.Type, typeof Entry.Type>) => Num.add($.a, 1)
  const aggregates = {
    sum: Rows.sum(Entry, plusOne),
    min: Rows.min(Entry, plusOne),
    max: Rows.max(Entry, plusOne),
    every: Rows.every(Entry, $ => Ord.gt(plusOne($), 0)),
    any: Rows.any(Entry, $ => Ord.gt(plusOne($), 0)),
    count: Rows.count(Entry, $ => Ord.gt(plusOne($), 0)),
  }
  const names = ['sum', 'min', 'max', 'every', 'any', 'count'] as const
  const options = (dialect: Sql.SqlDialect) => ({
    dialect,
    sqliteSum: { maxRows: 8, maxAbsContribution: MAX },
  })
  /** `evaluate`'s answer, `refused` where it throws, as the database spells it. */
  const reference = (name: keyof typeof aggregates, rows: ReadonlyArray<typeof Entry.Type>) => {
    try {
      const value = Rows.evaluate(aggregates[name], rows)
      return { value: Option.isOption(value) ? Option.getOrNull(value) : value, refused: false }
    } catch {
      return { value: null, refused: true }
    }
  }
  const answer = async (dialect: Sql.SqlDialect, name: keyof typeof aggregates) => {
    const { value, refused } = Result.getOrThrow(RowsSql.toSql(aggregates[name], options(dialect)))
    const flag = Option.getOrThrow(refused)
    const [found] = await run(
      dialect,
      `SELECT ${value.text} AS "v", ${flag.text} AS "r" FROM "entries"`,
      [...value.params, ...flag.params],
    )
    return { value: spelled(name, found!['v']), refused: found!['r'] === true || found!['r'] === 1 }
  }
  /** A database's answer as `evaluate` spells it: SQLite's booleans are 0 or 1, Postgres's numerics text. */
  const spelled = (name: keyof typeof aggregates, v: unknown) => {
    if (v === null) return null
    if (name === 'every' || name === 'any') return v === true || v === 1
    return Number(v)
  }
  const fill = async (dialect: Sql.SqlDialect, values: ReadonlyArray<number | null>) => {
    await run(dialect, `DELETE FROM "entries"`, [])
    for (const a of values) {
      await run(dialect, `INSERT INTO "entries" VALUES (${dialect === 'postgres' ? '$1' : '?'})`, [
        a,
      ])
    }
  }

  beforeAll(async () => {
    await pg.exec(`CREATE TABLE "entries" ("a" BIGINT)`)
    lite.exec(`CREATE TABLE "entries" ("a" INTEGER)`)
  })

  it.each(dialects.flatMap(dialect => names.map(name => [dialect, name] as const)))(
    '%s, %s of a + 1 over MAX and 3',
    async (dialect, name) => {
      const values = [MAX, 3]
      await fill(dialect, values)
      const expected = reference(
        name,
        values.map(a => ({ a })),
      )
      // `any` settles past the refused row, as the kernel's fold does: 3 + 1 holds (#706).
      expect(expected.refused).toBe(name !== 'any')
      expect(await answer(dialect, name)).toEqual(expected)
    },
  )

  it.each(dialects.flatMap(dialect => names.map(name => [dialect, name] as const)))(
    '%s, %s of a + 1 over 3, null and -5, which it answers',
    async (dialect, name) => {
      const values = [3, null, -5]
      await fill(dialect, values)
      const expected = reference(
        name,
        values.map(a => ({ a })),
      )
      expect(expected.refused).toBe(false)
      expect(await answer(dialect, name)).toEqual(expected)
    },
  )

  it.each(dialects)(
    '%s writes an aggregate that cannot refuse with no test of refusal',
    dialect => {
      expect(
        Result.getOrThrow(
          RowsSql.toSql(
            Rows.max(Entry, $ => $.a),
            { dialect },
          ),
        ),
      ).toEqual({
        value: {
          text: dialect === 'postgres' ? '(MAX("a")::DOUBLE PRECISION + 0)' : 'MAX("a")',
          params: [],
        },
        refused: Option.none(),
      })
    },
  )
})

describe('an operation that handles null itself is NULL over a refused argument', () => {
  const isNone = Operation.define({
    id: 'app.isNone',
    version: 1,
    args: [Schema.NullOr(Schema.Int)],
    returns: Schema.Boolean,
    nulls: 'own',
  })
  const isNoneSql = OperationSql.lowering(isNone, {
    postgres: n => OperationSql.piece`(${n} IS NULL)`,
    sqlite: n => OperationSql.piece`(${n} IS NULL)`,
  })
  const foreign = OperationSql.lowerings(isNoneSql)
  const implementations = Operation.implementations(
    'memory',
    Operation.implement(isNone, n => n === null),
  )
  const { row } = Path.forEnv({ row: Row })
  const asked = isNone(Num.add(row.a, 1))

  it('refuses where a + 1 does, before the operation runs', () => {
    expect(
      seeds.map(seed =>
        Result.getOrElse(
          Expr.evalResult(asked, { row: seed }, { foreign: implementations }),
          () => 'refused',
        ),
      ),
    ).toEqual(['refused', false, true])
  })

  it.each(dialects)('%s, as a value and as a filter', async dialect => {
    await reset(dialect)
    const value = Result.getOrThrow(Sql.toValue(asked, { dialect, foreign }))
    const found = await run(
      dialect,
      `SELECT "id", ${value.text} AS "v" FROM "rows" ORDER BY "id"`,
      value.params,
    )
    const expected = seeds
      .map(seed => [
        seed.id,
        Result.getOrNull(Expr.evalResult(asked, { row: seed }, { foreign: implementations })),
      ])
      .sort(([x], [y]) => String(x).localeCompare(String(y)))
    expect(
      found.map(each => [
        each['id'],
        each['v'] === null ? null : each['v'] === true || each['v'] === 1,
      ]),
    ).toEqual(expected)
    const where = Result.getOrThrow(Sql.toWhere(asked, { dialect, foreign }))
    const held = await run(
      dialect,
      `SELECT "id" FROM "rows" WHERE ${where.text} ORDER BY "id"`,
      where.params,
    )
    expect(held.map(each => each['id'])).toEqual(['none'])
  })

  it("refuses a custom operation's own result where its NULL would be used", () => {
    const twice = Operation.define({
      id: 'app.twice',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Int,
      nulls: 'strict',
    })
    const both = OperationSql.lowerings(
      isNoneSql,
      OperationSql.lowering(twice, {
        postgres: n => OperationSql.piece`(2 * ${n})`,
        sqlite: n => OperationSql.piece`(2 * ${n})`,
      }),
    )
    const Twice = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.r, twice(state.a))],
    })
    const call = twice(row.a)
    expect(
      expectRefusedNode(Sql.toValue(isNone(call), { foreign: both }), Path.nodeOf(call)),
    ).toContain('app.twice')
    expect(
      expectRefusedNode(
        Sql.toUpdate('rows', Twice, {}, { foreign: both }),
        Path.nodeOf(Twice.writes[0]!.value),
      ),
    ).toContain('app.twice')
    const maximum = Rows.max(Schema.Struct({ a: Schema.Int }), $ => twice($.a))
    expect(
      expectRefusedNode(RowsSql.toSql(maximum, { dialect: 'postgres' }), Path.nodeOf(maximum.expr)),
    ).toContain('app.twice')
    // Where the NULL is the answer, the call is lowered as declared.
    expect(Result.isSuccess(Sql.toValue(call, { foreign: both }))).toBe(true)
  })
})
