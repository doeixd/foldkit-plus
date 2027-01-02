/**
 * What an independent review found SQL answering differently from
 * `Expr.evalResult`, each on Postgres (PGlite) and SQLite (`node:sqlite`):
 * a related-row sum past the safe range or past the largest double, literal
 * arithmetic past the safe range, a `MIN` that skips NaN, a refused input or
 * environment value bound as a parameter, list literals, and a custom
 * operation's SQL pasted without parentheses.
 * `pnpm mutate packages/metakit/test/sql-review.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Ord, Path, Str, Transition } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const MAX = Number.MAX_SAFE_INTEGER
const dialects = ['postgres', 'sqlite'] as const

let pg: PGlite
let lite: DatabaseSync

const Line = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  n: Schema.NullOr(Schema.Int),
  f: Schema.NullOr(Schema.Finite),
})
type Line = typeof Line.Type
const Lines = Relation.make('Line.owner', Line)
const { row: owner } = Path.forEnv({ row: Schema.Struct({ id: Schema.String }) })

const lines: ReadonlyArray<Line> = [
  // An integer sum one past the range, and one that comes back into it.
  { id: 'l1', owner: 'int-past', n: MAX, f: null },
  { id: 'l2', owner: 'int-past', n: 1, f: null },
  { id: 'l3', owner: 'int-back', n: MAX, f: null },
  { id: 'l4', owner: 'int-back', n: -MAX, f: null },
  { id: 'l5', owner: 'int-back', n: 5, f: null },
  // A finite sum past the largest double, and one that cancels.
  { id: 'l6', owner: 'float-past', n: null, f: 1e308 },
  { id: 'l7', owner: 'float-past', n: null, f: 1e308 },
  { id: 'l8', owner: 'float-back', n: null, f: 1e308 },
  { id: 'l9', owner: 'float-back', n: null, f: -1e308 },
  // Whole numbers in a finite column are summed as integers, and refused past the range.
  { id: 'la', owner: 'whole-past', n: null, f: MAX },
  { id: 'lb', owner: 'whole-past', n: null, f: 1 },
  { id: 'lc', owner: 'fraction', n: null, f: 0.5 },
  { id: 'ld', owner: 'fraction', n: null, f: 0.25 },
]
const owners = [
  'float-back',
  'float-past',
  'fraction',
  'int-back',
  'int-past',
  'none',
  'whole-past',
]

/** What `Expr.evalResult` gives, a refusal as null, which is how SQL writes one. */
const reference = <Env>(expr: Expr.Expr<Env, unknown>, env: Env): unknown =>
  Result.getOrElse(Expr.evalResult(expr, env), () => null)

/** A database's answer as the reference spells it: SQLite's booleans are 0/1 and Postgres's numerics text. */
const spelled = (value: unknown, like: unknown): unknown =>
  value === null
    ? null
    : typeof like === 'boolean'
      ? value === true || value === 1
      : typeof value === 'string' && typeof like === 'number'
        ? Number(value)
        : value

const selectAll = async (
  dialect: Sql.SqlDialect,
  text: string,
  params: ReadonlyArray<unknown>,
): Promise<ReadonlyArray<Record<string, unknown>>> =>
  dialect === 'postgres'
    ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
    : lite.prepare(text).all(...(params as Array<SQLInputValue>))

beforeAll(async () => {
  pg = new PGlite()
  lite = new DatabaseSync(':memory:')
  await pg.exec(`CREATE TABLE "owners" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "lines" ("id" TEXT PRIMARY KEY, "owner" TEXT NOT NULL, "n" BIGINT, "f" DOUBLE PRECISION);
    CREATE TABLE "items" ("id" TEXT PRIMARY KEY, "label" TEXT, "n" BIGINT);
    CREATE TABLE "samples" ("x" DOUBLE PRECISION)`)
  lite.exec(`CREATE TABLE "owners" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "lines" ("id" TEXT PRIMARY KEY, "owner" TEXT NOT NULL, "n" INTEGER, "f" REAL);
    CREATE TABLE "items" ("id" TEXT PRIMARY KEY, "label" TEXT, "n" INTEGER);
    CREATE TABLE "samples" ("x" REAL)`)
  for (const id of owners) {
    await pg.query(`INSERT INTO "owners" VALUES ($1)`, [id])
    lite.prepare(`INSERT INTO "owners" VALUES (?)`).run(id)
  }
  for (const line of lines) {
    const values = [line.id, line.owner, line.n, line.f]
    await pg.query(`INSERT INTO "lines" VALUES ($1, $2, $3, $4)`, values)
    lite.prepare(`INSERT INTO "lines" VALUES (?, ?, ?, ?)`).run(...values)
  }
}, 60_000)

afterAll(async () => {
  await pg.close()
  lite.close()
})

describe('a related-row sum is held to the safe range', () => {
  const sum = Relation.sum(owner, Lines, each => each.n)
  const envOf = (id: string) => ({
    row: { id, [Lines.slot]: { rows: lines.filter(line => line.owner === id), whole: true } },
  })
  const relations = [[Lines, { table: 'lines', foreignKey: 'owner' }]] as const

  it.each(dialects)('%s, over an integer column', async dialect => {
    const fragment = Result.getOrThrow(Sql.toValue(sum, { dialect, table: 'owners', relations }))
    const found = await selectAll(
      dialect,
      `SELECT "id", ${fragment.text} AS "v" FROM "owners" ORDER BY "id"`,
      fragment.params,
    )
    const expected = owners.map(id => [id, reference(sum, envOf(id))])
    expect(found.map(each => [each['id'], spelled(each['v'], 0)])).toEqual(expected)
  })

  it('holds sums the reference refuses, so an agreement is not over values alone', () => {
    expect(owners.filter(id => reference(sum, envOf(id)) === null)).toEqual(['int-past'])
  })

  // Its total depends on the order of the rows, which SQL does not keep (#709).
  it.each(dialects)('%s refuses a sum over a finite column', dialect => {
    const lowered = Sql.toValue(
      Relation.sum(owner, Lines, each => each.f),
      { dialect, table: 'owners', relations },
    )
    expect(Result.isFailure(lowered)).toBe(true)
  })
})

describe('a related min and max are held to finite values', () => {
  // A finite Schema does not keep a `DOUBLE PRECISION` or `REAL` column from holding Infinity.
  const Reading = Schema.Struct({
    id: Schema.String,
    owner: Schema.String,
    f: Schema.NullOr(Schema.Finite),
  })
  const Readings = Relation.make('Reading.owner', Reading)
  const given = [
    { id: 'r1', owner: 'above', f: Number.POSITIVE_INFINITY },
    { id: 'r2', owner: 'above', f: 1 },
    { id: 'r3', owner: 'below', f: Number.NEGATIVE_INFINITY },
    { id: 'r4', owner: 'below', f: 2 },
    { id: 'r5', owner: 'finite', f: 1e308 },
    { id: 'r6', owner: 'finite', f: -3 },
    { id: 'r7', owner: 'finite', f: null },
    { id: 'r8', owner: 'nan', f: Number.NaN },
    { id: 'r9', owner: 'nan', f: 4 },
  ]
  const holders = ['above', 'below', 'finite', 'nan', 'none']
  const extremes = {
    min: Relation.min(owner, Readings, each => each.f),
    max: Relation.max(owner, Readings, each => each.f),
  }

  beforeAll(async () => {
    const create = (real: string) =>
      `CREATE TABLE "holders" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "readings" ("id" TEXT PRIMARY KEY, "owner" TEXT NOT NULL, "f" ${real})`
    await pg.exec(create('DOUBLE PRECISION'))
    lite.exec(create('REAL'))
    for (const id of holders) {
      await pg.query(`INSERT INTO "holders" VALUES ($1)`, [id])
      lite.prepare(`INSERT INTO "holders" VALUES (?)`).run(id)
    }
    for (const each of given) {
      await pg.query(`INSERT INTO "readings" VALUES ($1, $2, $3)`, [each.id, each.owner, each.f])
      lite.prepare(`INSERT INTO "readings" VALUES (?, ?, ?)`).run(each.id, each.owner, each.f)
    }
  })

  it.each(
    dialects.flatMap(dialect => Object.entries(extremes).map(each => [dialect, ...each] as const)),
  )('%s, %s', async (dialect, _, extreme) => {
    // The reference reads what the database holds: SQLite stores NaN as null.
    const held = (
      await selectAll(dialect, `SELECT "id", "owner", "f" FROM "readings" ORDER BY "id"`, [])
    ).map(each => ({
      id: String(each['id']),
      owner: String(each['owner']),
      f: each['f'] === null ? null : Number(each['f']),
    }))
    const fragment = Result.getOrThrow(
      Sql.toValue(extreme, {
        dialect,
        table: 'holders',
        relations: [[Readings, { table: 'readings', foreignKey: 'owner' }]],
      }),
    )
    const found = await selectAll(
      dialect,
      `SELECT "id", ${fragment.text} AS "v" FROM "holders" ORDER BY "id"`,
      fragment.params,
    )
    const expected = holders.map(id => [
      id,
      reference(extreme, {
        row: {
          id,
          [Readings.slot]: { rows: held.filter(each => each.owner === id), whole: true },
        },
      }),
    ])
    expect(found.map(each => [each['id'], spelled(each['v'], 0)])).toEqual(expected)
    expect(expected.filter(([, value]) => value === null).length).toBeGreaterThan(2)
  })
})

describe('arithmetic over two literals is folded, and refused past the safe range', () => {
  const { row } = Path.forEnv({ row: Schema.Struct({ a: Schema.Int }) })
  it.each(dialects)('%s refuses to write a sum past the range', dialect => {
    for (const expr of [
      Num.add(Expr.lit(MAX), Expr.lit(1)),
      Ord.lt(row.a, Num.add(Expr.lit(MAX), Expr.lit(1))),
      Num.mul(Expr.lit(MAX), Expr.lit(MAX)),
      Num.sub(Expr.lit(-MAX), Expr.lit(1)),
    ]) {
      const lowered = Sql.toValue(expr, { dialect })
      expect(Result.isFailure(lowered) && lowered.failure.message).toContain('unsafe-integer')
    }
  })

  it.each(dialects)('%s answers a sum within the range', async dialect => {
    for (const [expr, expected] of [
      [Num.add(Expr.lit(MAX - 1), Expr.lit(1)), MAX],
      [Num.mul(Expr.lit(0.5), Expr.lit(3)), 1.5],
      [Num.sub(Expr.lit(2), Expr.lit(5)), -3],
    ] as const) {
      const fragment = Result.getOrThrow(Sql.toValue(expr, { dialect }))
      const [found] = await selectAll(dialect, `SELECT ${fragment.text} AS "v"`, fragment.params)
      expect(spelled(found!['v'], 0)).toBe(expected)
    }
  })
})

describe('an aggregate extremum is refused over NaN, as evaluate is', () => {
  const Sample = Schema.Struct({ x: Schema.NullOr(Schema.Number) })
  const extremes = { min: Rows.min(Sample, $ => $.x), max: Rows.max(Sample, $ => $.x) }
  /** `evaluate`'s answer as the database spells it, `refused` where it throws. */
  const reference = (rows: ReadonlyArray<typeof Sample.Type>) =>
    Object.fromEntries(
      Object.entries(extremes).map(([name, each]) => {
        try {
          return [name, { value: Option.getOrNull(Rows.evaluate(each, rows)), refused: false }]
        } catch {
          return [name, { value: null, refused: true }]
        }
      }),
    )
  const answers = async (dialect: Sql.SqlDialect) => {
    const answered: Record<string, { value: unknown; refused: boolean }> = {}
    for (const [name, each] of Object.entries(extremes)) {
      const { value, refused } = Result.getOrThrow(RowsSql.toSql(each, { dialect }))
      const flag = Option.getOrThrow(refused)
      const [found] = await selectAll(
        dialect,
        `SELECT ${value.text} AS "v", ${flag.text} AS "r" FROM "samples"`,
        [...value.params, ...flag.params],
      )
      answered[name] = { value: found!['v'], refused: found!['r'] === true || found!['r'] === 1 }
    }
    return answered
  }

  it.each([[[1, Number.NaN]], [[Number.NaN, 1]], [[null, 2, -3]], [[1, Infinity]]] as const)(
    'Postgres over %j',
    async values => {
      await pg.exec(`DELETE FROM "samples"`)
      for (const x of values) await pg.query(`INSERT INTO "samples" VALUES ($1)`, [x])
      expect(await answers('postgres')).toEqual(reference(values.map(x => ({ x }))))
    },
  )

  it('SQLite, which stores NaN as null, over the rows it holds', async () => {
    lite.exec(`DELETE FROM "samples"`)
    for (const x of [1, Number.NaN, -3]) lite.prepare(`INSERT INTO "samples" VALUES (?)`).run(x)
    const held = lite
      .prepare(`SELECT "x" FROM "samples"`)
      .all()
      .map(each => ({ x: typeof each['x'] === 'number' ? each['x'] : null }))
    expect(held.map(each => each.x)).toEqual([1, null, -3])
    expect(await answers('sqlite')).toEqual(reference(held))
  })
})

describe('a refused input or environment value is not bound', () => {
  const Item = Schema.Struct({
    id: Schema.String,
    label: Schema.NullOr(Schema.String),
    n: Schema.NullOr(Schema.Int),
  })
  const Relabel = Transition.make({
    state: Item,
    input: Schema.Struct({ s: Schema.String }),
    apply: ({ state, input }) => [Transition.set(state.label, Str.trim(input.s))],
  })
  const { row, ctx } = Path.forEnv({ row: Item, ctx: Schema.Struct({ s: Schema.String }) })

  it.each(dialects)('%s refuses the update, naming the refusal', dialect => {
    const lowered = Sql.toUpdate('items', Relabel, { s: ' a\u0000 ' }, { dialect })
    const failure = Result.isFailure(lowered) ? lowered.failure : undefined
    expect(failure?._tag === 'LowerUnsupportedError' && failure.message).toContain(
      'a refused value (unportable, str.trim:',
    )
  })

  it.each(dialects)('%s refuses the WHERE, naming the refusal', dialect => {
    // `Str.lt` asks no kind of its operands, so only the refusal can stop it.
    const lowered = Sql.toWhere(Str.lt(row.label, Str.trim(ctx.s)), {
      dialect,
      env: { ctx: { s: ' a\u0000 ' } },
    })
    expect(Result.isFailure(lowered) && lowered.failure.message).toContain(
      'a refused value (unportable, str.trim:',
    )
  })

  it.each(dialects)('%s still writes an input that is not refused', async dialect => {
    const fragment = Result.getOrThrow(Sql.toUpdate('items', Relabel, { s: ' a ' }, { dialect }))
    expect(fragment.params[0]).toBe('a')
  })
})

describe('list literals bind as each dialect reads a list', () => {
  const Item = Schema.Struct({
    id: Schema.String,
    label: Schema.NullOr(Schema.String),
    n: Schema.NullOr(Schema.Int),
  })
  const { row } = Path.forEnv({ row: Item })
  const items: ReadonlyArray<typeof Item.Type> = [
    { id: 'a', label: 'a', n: 1 },
    { id: 'b', label: 'b', n: 5 },
    { id: 'c', label: null, n: null },
  ]
  const exprs = {
    'count of none': Arr.count(Expr.lit([])),
    'count of two': Arr.count(Expr.lit([1, 2])),
    'none is empty': Arr.isEmpty(Expr.lit([])),
    'one is not empty': Arr.isEmpty(Expr.lit(['x'])),
    'has among numbers': Arr.has(Expr.lit([1, 2]), row.n),
    'has among none': Arr.has(Expr.lit([]), row.n),
    'has among text': Arr.has(Expr.lit(['a', 'z']), row.label),
    'has among no text': Arr.has(Expr.lit([]), row.label),
  } as const

  beforeAll(async () => {
    for (const item of items) {
      const values = [item.id, item.label, item.n]
      await pg.query(`INSERT INTO "items" VALUES ($1, $2, $3)`, values)
      lite.prepare(`INSERT INTO "items" VALUES (?, ?, ?)`).run(...values)
    }
  })

  it.each(
    dialects.flatMap(dialect => Object.entries(exprs).map(each => [dialect, ...each] as const)),
  )('%s, %s', async (dialect, _, expr) => {
    const fragment = Result.getOrThrow(Sql.toValue(expr, { dialect }))
    const found = await selectAll(
      dialect,
      `SELECT ${fragment.text} AS "v" FROM "items" ORDER BY "id"`,
      fragment.params,
    )
    const expected = items.map(item => reference(expr, { row: item }))
    expect(found.map((each, index) => spelled(each['v'], expected[index]))).toEqual(expected)
  })
})

describe("a custom operation's SQL keeps its own precedence", () => {
  const Guarded = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const outside = Operation.define({
    id: 'review.outside',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Boolean,
    nulls: 'strict',
  })
  const foreign = OperationSql.lowerings(
    OperationSql.lowering(outside, {
      postgres: n => OperationSql.piece`${n} > 1 OR ${n} < -1`,
      sqlite: n => OperationSql.piece`${n} > 1 OR ${n} < -1`,
    }),
  )
  const Reset = Transition.make({
    state: Guarded,
    input: Schema.Struct({}),
    when: ({ state }) => outside(state.n),
    apply: ({ state }) => [Transition.set(state.n, 0)],
  })

  it.each(dialects)('%s keeps both disjuncts inside a composed SQL value', async dialect => {
    const { row } = Path.forEnv({ row: Guarded })
    const fragment = Result.getOrThrow(Sql.toValue(outside(row.n), { dialect, foreign }))
    // Exercise the value on its own. A surrounding UPDATE can group its guard independently.
    const found = await selectAll(
      dialect,
      `SELECT "n" FROM (SELECT 7 AS "n" UNION ALL SELECT -5 UNION ALL SELECT 1) AS "numbers"
       WHERE "n" > 0 AND ${fragment.text}`,
      fragment.params,
    )
    expect(found.map(each => Number(each['n']))).toEqual([7])
  })

  it.each(dialects)('%s updates only the row whereId names', async dialect => {
    const table = `guarded_${dialect}`
    const create = `CREATE TABLE "${table}" ("id" TEXT PRIMARY KEY, "n" BIGINT)`
    const fragment = Result.getOrThrow(
      Sql.toUpdate(
        table,
        Reset,
        {},
        { dialect, foreign, whereId: { field: s => s.id, value: 'a' } },
      ),
    )
    // `b` passes the guard's second disjunct alone, which is all a leaked `OR` asks.
    if (dialect === 'postgres') {
      await pg.exec(`${create}; INSERT INTO "${table}" VALUES ('a', 7), ('b', -5)`)
      await pg.query(fragment.text, [...fragment.params])
    } else {
      lite.exec(`${create}; INSERT INTO "${table}" VALUES ('a', 7), ('b', -5)`)
      lite.prepare(fragment.text).run(...(fragment.params as Array<SQLInputValue>))
    }
    const found = await selectAll(dialect, `SELECT "id", "n" FROM "${table}" ORDER BY "id"`, [])
    expect(found.map(each => [each['id'], Number(each['n'])])).toEqual([
      ['a', 0],
      ['b', -5],
    ])
  })
})
