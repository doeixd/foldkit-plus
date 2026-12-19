/** SQL keeps computable refusals distinct from null at absorbing positions. */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Opt, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'

const MAX = Number.MAX_SAFE_INTEGER
const PAST_SAFE = MAX + 1
const BIG = 100_000_000

const toSqliteParams = (params: ReadonlyArray<unknown>): ReadonlyArray<SQLInputValue> =>
  params.map(value => {
    if (value === null || typeof value === 'number' || typeof value === 'string') return value
    if (typeof value === 'boolean') return value ? 1 : 0
    throw new Error(`unexpected SQLite param: ${String(value)}`)
  })

const BoundedInt = Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }))
const AtMostFive = Schema.Int.check(Schema.isLessThanOrEqualTo(5))

const Row = Schema.Struct({
  id: Schema.String,
  n: Schema.NullOr(Schema.Int),
  x: Schema.NullOr(Schema.Finite),
  b: Schema.NullOr(BoundedInt),
  flag: Schema.NullOr(Schema.Boolean),
})
type Row = typeof Row.Type

const Item = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  n: Schema.NullOr(Schema.Int),
})
type Item = typeof Item.Type

const Items = Relation.make('Item.owner', Item)

const boundedDefinition = Fn.make({ x: Schema.Int }, ({ x }) => x).returns(AtMostFive)
const boundedOp = Operation.derived({
  id: 'test.d24.bounded',
  version: 1,
  definition: boundedDefinition,
  args: p => [p.x],
})

const guardedStr = Fn.make({ n: Schema.NullOr(Schema.Int) }, () => 'ok').where(({ n }) =>
  Ord.gt(Num.mul(n, n), 0),
)

const guardedWhereMayRefuse = Fn.make({ n: Schema.NullOr(Schema.Int) }, ({ n }) => n).where(
  ({ n }) => Ord.gt(Num.mul(n, n), 0),
)

const addForeign = Operation.define({
  id: 'test.d24.add',
  version: 1,
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  nulls: 'strict',
  claims: { identity: { value: 0, side: 'both' }, commutative: true, associative: true },
})
const foreign = Operation.implementations(
  'test.d24',
  Operation.implement(addForeign, (a, b) => a + b),
)
const foreignSql = OperationSql.lowerings(
  OperationSql.lowering(addForeign, {
    sqlite: (a, b) => OperationSql.piece`(${a} + ${b})`,
    postgres: (a, b) => OperationSql.piece`(${a} + ${b})`,
    aggregate: {
      sqlite: a => OperationSql.piece`SUM(${a})`,
      postgres: a => OperationSql.piece`SUM(${a})`,
    },
  }),
)

const rows: ReadonlyArray<Row> = [
  { id: 'big_pos', n: BIG, x: PAST_SAFE, b: 10, flag: true },
  { id: 'big_neg', n: -BIG, x: -PAST_SAFE, b: -10, flag: false },
  { id: 'over_five', n: 8, x: 8, b: 8, flag: true },
  { id: 'small_pos', n: 3, x: 3, b: 3, flag: true },
  { id: 'small_neg', n: -3, x: -3, b: -3, flag: false },
  { id: 'zero', n: 0, x: 0, b: 0, flag: null },
  { id: 'null', n: null, x: null, b: null, flag: null },
]

const items: ReadonlyArray<Item> = [
  { id: 'i1', owner: 'big_pos', n: BIG },
  { id: 'i2', owner: 'big_pos', n: 0 },
  { id: 'i3', owner: 'small_pos', n: 3 },
  { id: 'i4', owner: 'small_neg', n: -3 },
  { id: 'i5', owner: 'zero', n: 0 },
  { id: 'i6', owner: 'small_pos', n: BIG },
]

type RowEnv = { readonly row: Row }
const { row: r } = Path.forEnv({ row: Row })
const big = Ord.gt(Num.mul(r.n, r.n), 0)

const envWithItems = (row: Row) => ({
  row: {
    ...row,
    '<Item.owner': {
      rows: items.filter(item => item.owner === row.id),
      whole: true,
    },
  },
})

const relationOpts = (dialect: Sql.SqlDialect): Sql.SqlOptions => ({
  dialect,
  table: 'rows',
  relations: [[Items, { table: 'items', foreignKey: 'owner' }]],
  foreign: foreignSql,
  rewritePolicy: Expr.RewritePolicy.trusted,
})

const expectedHolding = (predicate: Expr.Expr<RowEnv, boolean | null>): ReadonlyArray<string> =>
  rows
    .filter(row => Expr.holds(predicate, envWithItems(row), { foreign }))
    .map(row => row.id)
    .sort()

const absorbingCases: ReadonlyArray<
  readonly [name: string, expr: Expr.Expr<RowEnv, boolean | null>]
> = [
  ['or(big, n > 0)', Bool.or(big, Ord.gt(r.n, 0))],
  [
    'or(n * n divided by 2 > 0, n > 0)',
    Bool.or(Ord.gt(Num.div(Num.mul(r.n, r.n), 2, { rounding: 'floor' }), 0), Ord.gt(r.n, 0)),
  ],
  ['not(and(big, n < 0))', Bool.not(Bool.and(big, Ord.lt(r.n, 0)))],
  ['coalesce(big, true)', Opt.getOrElse(big, true)],
  ['isNull(coalesce(flag, big))', Opt.isNone(Opt.getOrElse(r.flag, big))],
  [
    'coalesce keeps a present flag despite its refused fallback',
    Eq.is(Opt.getOrElse(r.flag, big), true),
  ],
  [
    'fallback Match over refused subject',
    Expr.matchOrElse(guardedStr({ n: r.n }), { ok: false }, true),
  ],
  [
    'Eq.is(Opt.getOrElse(bounded(x), 0), 0)',
    Operation.expandDerived(Eq.is(Opt.getOrElse(boundedOp(r.n), 0), 0), [boundedOp]),
  ],
  [
    'Eq.is(Opt.getOrElse(bounded(x), 0), 8) rejects the failed guard’s body',
    Operation.expandDerived(Eq.is(Opt.getOrElse(boundedOp(r.n), 0), 8), [boundedOp]),
  ],
  ['Eq.is(bounded(x), null)', Operation.expandDerived(Eq.is(boundedOp(r.n), null), [boundedOp])],
  ['Eq.isNot(n * n, 0)', Eq.isNot(Num.mul(r.n, r.n), 0)],
  ['Eq.in(n * n, [null, 0, 1])', Eq.in(Num.mul(r.n, r.n), [null, 0, 1])],
  ['Opt.isNone(Num.mul(x, 0))', Opt.isNone(Num.mul(r.x, 0))],
  ['Opt.isNone(Num.mul(x, null))', Opt.isNone(Num.mul(r.x, null))],
  [
    'not(any(items, item.n * item.n > 0))',
    Bool.not(Relation.any(r, Items, item => Ord.gt(Num.mul(item.n, item.n), 0))),
  ],
  [
    'not(every(items, item.n * item.n > 0))',
    Bool.not(Relation.every(r, Items, item => Ord.gt(Num.mul(item.n, item.n), 0))),
  ],
  [
    'count(items, item.n * item.n > 0) > 0',
    Ord.gt(
      Relation.count(r, Items, item => Ord.gt(Num.mul(item.n, item.n), 0)),
      0,
    ),
  ],
  [
    'sum(items, item.n * item.n) > 0',
    Ord.gt(
      Relation.sum(r, Items, item => Num.mul(item.n, item.n)),
      0,
    ),
  ],
  [
    'min(items, item.n * item.n) > 0',
    Ord.gt(
      Relation.min(r, Items, item => Num.mul(item.n, item.n)),
      0,
    ),
  ],
  [
    'max(items, item.n * item.n) > 0',
    Ord.gt(
      Relation.max(r, Items, item => Num.mul(item.n, item.n)),
      0,
    ),
  ],
  [
    'reduce(items, item.n * item.n) > 0',
    Ord.gt(
      Relation.reduce(r, Items, addForeign, item => Num.mul(item.n, item.n)),
      0,
    ),
  ],
]

const allowedCases: ReadonlyArray<
  readonly [name: string, expr: Expr.Expr<RowEnv, boolean | null>]
> = [
  ['and(big, n < 0)', Bool.and(big, Ord.lt(r.n, 0))],
  ['not(or(big, n < 0))', Bool.not(Bool.or(big, Ord.lt(r.n, 0)))],
  ['and in truth with a foreign operand', Bool.and(Ord.gt(addForeign(r.n, 1), 0), Ord.gt(r.n, 0))],
  [
    'or in falsity with a foreign operand',
    Bool.not(Bool.or(Ord.gt(addForeign(r.n, 1), 0), Ord.gt(r.n, 0))),
  ],
  [
    'Expr.when(big, { then: n > 0, else: false })',
    Expr.when(big, { then: Ord.gt(r.n, 0), else: false }),
  ],
  ['coalesce over a bounded column', Ord.gt(Opt.getOrElse(r.b, 0), 0)],
  ['coalesce with refusable fallback', Opt.getOrElse(r.flag, big)],
  ['guarded call whose where may refuse', Ord.gt(guardedWhereMayRefuse({ n: r.n }), 0)],
  [
    'positive any with refusable test',
    Relation.any(r, Items, item => Ord.gt(Num.mul(item.n, item.n), 0)),
  ],
  [
    'positive every with refusable test',
    Relation.every(r, Items, item => Ord.gt(Num.mul(item.n, item.n), 0)),
  ],
]

describe('SQL refusal at absorbing positions', () => {
  it.each<Sql.SqlDialect>(['postgres', 'sqlite'])(
    'names a foreign call under coalesce on %s',
    dialect => {
      const expr = Eq.is(Opt.getOrElse(addForeign(r.n, 1), 0), 0)
      const error = Result.getOrThrow(Result.flip(Sql.toWhere(expr, relationOpts(dialect))))
      expect(error).toBeInstanceOf(LowerUnsupportedError)
      expect(error.message).toContain('null.coalesce')
      expect(error.message).toContain('test.d24.add@1')
    },
  )
  it('keeps UPDATE SET in value context (does not refuse SET itself) while guarding UPDATE when', () => {
    const State = Schema.Struct({ n: Schema.Int })
    const allowedSet = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Bool.and(Ord.gt(Num.mul(state.n, state.n), 0), Ord.lt(state.n, 0)),
      apply: ({ state }) => [Transition.set(state.n, Num.mul(state.n, state.n))],
    })
    expect(Result.isSuccess(Sql.toUpdate('rows', allowedSet, {}, { dialect: 'postgres' }))).toBe(
      true,
    )
    expect(Result.isSuccess(Sql.toUpdate('rows', allowedSet, {}, { dialect: 'sqlite' }))).toBe(true)

    const absorbingWhen = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Bool.or(Ord.gt(Num.mul(state.n, state.n), 0), Ord.gt(state.n, 0)),
      apply: ({ state }) => [Transition.set(state.n, state.n)],
    })
    const update = Result.getOrThrow(
      Sql.toUpdate('rows', absorbingWhen, {}, { dialect: 'postgres' }),
    )
    expect(update.text).toContain('CASE WHEN')
  })
})

describe('SQL predicates agree with Expr.holds on Postgres and SQLite', () => {
  let pg: PGlite
  let db: DatabaseSync

  beforeAll(async () => {
    pg = await PGlite.create()
    await pg.exec(
      `CREATE TABLE "rows" ("id" TEXT PRIMARY KEY, "n" BIGINT, "x" DOUBLE PRECISION, "b" INTEGER, "flag" BOOLEAN);
       CREATE TABLE "items" ("id" TEXT PRIMARY KEY, "owner" TEXT NOT NULL, "n" BIGINT)`,
    )
    for (const row of rows) {
      await pg.query(`INSERT INTO "rows" VALUES ($1, $2, $3, $4, $5)`, [
        row.id,
        row.n,
        row.x,
        row.b,
        row.flag,
      ])
    }
    for (const item of items) {
      await pg.query(`INSERT INTO "items" VALUES ($1, $2, $3)`, [item.id, item.owner, item.n])
    }

    db = new DatabaseSync(':memory:')
    db.exec(
      `CREATE TABLE "rows" ("id" TEXT PRIMARY KEY, "n" INTEGER, "x" REAL, "b" INTEGER, "flag" INTEGER);
       CREATE TABLE "items" ("id" TEXT PRIMARY KEY, "owner" TEXT NOT NULL, "n" INTEGER)`,
    )
    const insRow = db.prepare(`INSERT INTO "rows" VALUES (?, ?, ?, ?, ?)`)
    for (const row of rows) {
      insRow.run(row.id, row.n, row.x, row.b, row.flag === null ? null : row.flag ? 1 : 0)
    }
    const insItem = db.prepare(`INSERT INTO "items" VALUES (?, ?, ?)`)
    for (const item of items) insItem.run(item.id, item.owner, item.n)
  }, 60_000)

  afterAll(async () => {
    db.close()
    await pg.close()
  })

  it.each([...absorbingCases, ...allowedCases])(
    'Postgres WHERE %s matches Expr.holds',
    async (_, predicate) => {
      const where = Result.getOrThrow(Sql.toWhere(predicate, relationOpts('postgres')))
      const found = await pg.query<{ id: string }>(
        `SELECT "id" FROM "rows" WHERE ${where.text} ORDER BY "id"`,
        [...where.params],
      )
      expect(found.rows.map(row => row.id)).toEqual(expectedHolding(predicate))
    },
  )

  it.each([...absorbingCases, ...allowedCases])(
    'SQLite WHERE %s matches Expr.holds',
    (_, predicate) => {
      const where = Result.getOrThrow(Sql.toWhere(predicate, relationOpts('sqlite')))
      const found = db
        .prepare(`SELECT "id" FROM "rows" WHERE ${where.text} ORDER BY "id"`)
        .all(...toSqliteParams(where.params))
      expect(found.map(row => String(row['id']))).toEqual(expectedHolding(predicate))
    },
  )

  const FilterRow = Schema.Struct({ id: Schema.String, tag: Schema.String, rank: Schema.Number })
  const { row: filter } = Path.forEnv({ row: FilterRow })
  const either = Bool.or(Eq.equals(filter.tag, 'x'), Eq.equals(filter.rank, 2))
  const matching = [
    { id: 'rank', tag: 'z', rank: 2 },
    { id: 'tag', tag: 'x', rank: 4 },
    { id: 'neither', tag: 'z', rank: 4 },
  ]

  it('Postgres OR over plain String and Number rejects a NaN rank even when the tag matches', async () => {
    const inputs = [...matching, { id: 'refused', tag: 'x', rank: NaN }]
    await pg.exec('CREATE TABLE filters (id TEXT, tag TEXT, rank DOUBLE PRECISION)')
    for (const { id, tag, rank } of inputs) {
      await pg.query('INSERT INTO filters VALUES ($1, $2, $3)', [id, tag, String(rank)])
    }
    const where = Result.getOrThrow(Sql.toWhere(either, { dialect: 'postgres' }))
    const found = await pg.query<{ id: string }>(
      `SELECT id FROM filters WHERE ${where.text} ORDER BY id`,
      [...where.params],
    )
    const expected = inputs
      .filter(row => Expr.holds(either, { row }))
      .map(row => row.id)
      .sort()
    expect(expected).toEqual(['rank', 'tag'])
    expect(found.rows.map(row => row.id)).toEqual(expected)
    expect(where.text.match(/'NaN'::float8/g)).toHaveLength(1)
  })

  it('SQLite OR over plain String and Number rejects a NUL tag even when the rank matches', () => {
    const inputs = [...matching, { id: 'refused', tag: 'x\u0000', rank: 2 }]
    db.exec('CREATE TABLE filters (id TEXT, tag TEXT, rank REAL)')
    const insert = db.prepare('INSERT INTO filters VALUES (?, ?, ?)')
    for (const { id, tag, rank } of inputs) insert.run(id, tag, rank)
    const where = Result.getOrThrow(Sql.toWhere(either, { dialect: 'sqlite' }))
    const found = db
      .prepare(`SELECT id FROM filters WHERE ${where.text} ORDER BY id`)
      .all(...toSqliteParams(where.params))
    const expected = inputs
      .filter(row => Expr.holds(either, { row }))
      .map(row => row.id)
      .sort()
    expect(expected).toEqual(['rank', 'tag'])
    expect(found.map(row => row['id'])).toEqual(expected)
    expect(where.text.match(/instr\(/g)).toHaveLength(1)
  })

  // The contribution is the rank itself, a sum over it (whose own refusal says nothing of a non-finite rank),
  // or its square, which a finite rank can overflow to infinity (SQLite gives infinity where Postgres raises).
  it.each<[Sql.SqlDialect, number, 'the rank' | 'the rank plus one' | 'the rank squared']>([
    ['postgres', NaN, 'the rank'],
    ['sqlite', Infinity, 'the rank'],
    ['postgres', NaN, 'the rank plus one'],
    ['sqlite', Infinity, 'the rank plus one'],
    ['sqlite', 1e200, 'the rank squared'],
  ])(
    '%s min does not hide a refused numeric contribution behind a valid minimum (%s of %s)',
    async (dialect, invalid, contribution) => {
      const Scores = Relation.make(
        'Score.owner',
        Schema.Struct({ owner: Schema.String, rank: Schema.Number }),
      )
      const plusOne = contribution === 'the rank plus one'
      const predicate = Eq.is(
        Relation.min(r, Scores, score =>
          contribution === 'the rank squared'
            ? Num.mul(score.rank, score.rank)
            : plusOne
              ? Num.add(score.rank, 1)
              : score.rank,
        ),
        plusOne ? 1 : 0,
      )
      const scores = [
        { owner: 'big_pos', rank: invalid },
        { owner: 'big_pos', rank: 0 },
        { owner: 'small_pos', rank: 0 },
      ]
      if (dialect === 'sqlite') scores.push({ owner: 'small_neg', rank: -(2 ** 63) })
      const where = Result.getOrThrow(
        Sql.toWhere(predicate, {
          dialect,
          table: 'rows',
          relations: [[Scores, { table: 'scores', foreignKey: 'owner' }]],
        }),
      )
      const query = `SELECT id FROM "rows" WHERE ${where.text} ORDER BY id`
      const expected = rows
        .filter(row =>
          Expr.holds(predicate, {
            row: {
              ...row,
              '<Score.owner': { rows: scores.filter(score => score.owner === row.id), whole: true },
            },
          }),
        )
        .map(row => row.id)
        .sort()
      expect(expected).toEqual(['small_pos'])
      if (dialect === 'postgres') {
        await pg.exec(
          'DROP TABLE IF EXISTS scores; CREATE TABLE scores (owner TEXT, rank DOUBLE PRECISION)',
        )
        for (const { owner, rank } of scores) {
          await pg.query('INSERT INTO scores VALUES ($1, $2)', [owner, String(rank)])
        }
        const found = await pg.query<{ id: string }>(query, [...where.params])
        expect(found.rows.map(row => row.id)).toEqual(expected)
      } else {
        db.exec('DROP TABLE IF EXISTS scores; CREATE TABLE scores (owner TEXT, rank)')
        const insert = db.prepare('INSERT INTO scores VALUES (?, ?)')
        for (const { owner, rank } of scores) {
          insert.run(owner, owner === 'small_neg' ? -(2n ** 63n) : rank)
        }
        expect(
          db
            .prepare(query)
            .all(...toSqliteParams(where.params))
            .map(row => row['id']),
        ).toEqual(expected)
      }
    },
  )

  it('lowers bounded(x) > 5 and bounded(x) > 0 in toCheck and matches Schema.is on both dialects', async () => {
    const GtFive = Schema.Struct({ x: Schema.Int }).pipe(
      Expr.refine($ => Operation.expandDerived(Ord.gt(boundedOp($.x), 5), [boundedOp])),
    )
    const GtZero = Schema.Struct({ x: Schema.Int }).pipe(
      Expr.refine($ => Operation.expandDerived(Ord.gt(boundedOp($.x), 0), [boundedOp])),
    )

    const pgCheck5 = Result.getOrThrow(Sql.toCheck(GtFive, { dialect: 'postgres' }))
    const pgCheck0 = Result.getOrThrow(Sql.toCheck(GtZero, { dialect: 'postgres' }))
    await pg.exec(`CREATE TABLE "chk_gt5" ("x" BIGINT, ${pgCheck5})`)
    await pg.exec(`CREATE TABLE "chk_gt0" ("x" BIGINT, ${pgCheck0})`)
    for (const value of [0, 3, 5, 8]) {
      const ok5 = await pg.query(`INSERT INTO "chk_gt5" VALUES ($1)`, [value]).then(
        () => true,
        () => false,
      )
      expect([value, ok5]).toEqual([value, Schema.is(GtFive)({ x: value })])
      const ok0 = await pg.query(`INSERT INTO "chk_gt0" VALUES ($1)`, [value]).then(
        () => true,
        () => false,
      )
      expect([value, ok0]).toEqual([value, Schema.is(GtZero)({ x: value })])
    }

    const sqCheck5 = Result.getOrThrow(Sql.toCheck(GtFive, { dialect: 'sqlite' }))
    const sqCheck0 = Result.getOrThrow(Sql.toCheck(GtZero, { dialect: 'sqlite' }))
    db.exec(`CREATE TABLE "chk_gt5" ("x" INTEGER, ${sqCheck5})`)
    db.exec(`CREATE TABLE "chk_gt0" ("x" INTEGER, ${sqCheck0})`)
    const ins5 = db.prepare(`INSERT INTO "chk_gt5" VALUES (?)`)
    const ins0 = db.prepare(`INSERT INTO "chk_gt0" VALUES (?)`)
    for (const value of [0, 3, 5, 8]) {
      let ok5 = true
      try {
        ins5.run(value)
      } catch {
        ok5 = false
      }
      expect([value, ok5]).toEqual([value, Schema.is(GtFive)({ x: value })])

      let ok0 = true
      try {
        ins0.run(value)
      } catch {
        ok0 = false
      }
      expect([value, ok0]).toEqual([value, Schema.is(GtZero)({ x: value })])
    }
  })
})
