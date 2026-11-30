/**
 * A question asked of the rows related to a row, four readers, the same
 * rows: `Expr.eval` over the related rows held under each row, the SQL text
 * on Postgres (PGlite) and on SQLite (`node:sqlite`), and the Drizzle
 * rendering on both. Lines are seeded with null in every column, negatives,
 * and owners that have none; every predicate also runs negated.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { bigint, boolean, doublePrecision, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, real, sqliteTable, text as sqliteText } from 'drizzle-orm/sqlite-core'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Null,
  Num,
  Ord,
  Path,
  Str,
  Time,
  Transition,
} from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import { call } from '@doeixd/metakit/build'
import { Decimal, Money } from '@doeixd/metakit/domain'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { fieldsRead, shapeCounts, shapes } from './support/shapes.js'

const Owner = Schema.Struct({ id: Schema.String })
const Line = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  amount: Schema.NullOr(Schema.Int),
  open: Schema.NullOr(Schema.Boolean),
})
type Line = typeof Line.Type

const Lines = Relation.make('Line.owner', Line)
type Env = { readonly row: typeof Owner.Type }
const { row } = Path.forEnv({ row: Owner })

/** mulberry32: the rows are the same on every run. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const owners = Array.from({ length: 40 }, (_, index) => `o${String(index).padStart(2, '0')}`)
const lines: ReadonlyArray<Line> = (() => {
  const random = seeded(603)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  // The last ten owners have no line.
  return Array.from({ length: 120 }, (_, index) => ({
    id: `l${String(index).padStart(3, '0')}`,
    owner: pick(owners.slice(0, 30)),
    amount: pick([null, 0, 3, -2, 7, 1, -9]),
    open: pick([null, true, false]),
  }))
})()

const envOf = (id: string) => ({
  row: { id, '<Line.owner': { rows: lines.filter(line => line.owner === id), whole: true } },
})

const predicates: Readonly<Record<string, Expr.Expr<Env, boolean | null>>> = {
  'any open': Relation.any(row, Lines, each => each.open),
  'any of a comparison': Relation.any(row, Lines, each => Ord.gt(each.amount, 2)),
  'every open': Relation.every(row, Lines, each => each.open),
  'every with an amount': Relation.every(row, Lines, each => Null.isNotNull(each.amount)),
  'count is 2': Eq.is(Relation.count(row, Lines), 2),
  'count is 0': Eq.is(Relation.count(row, Lines), 0),
  'count of the open is 1': Eq.is(
    Relation.count(row, Lines, each => each.open),
    1,
  ),
  'sum is positive': Ord.gt(
    Relation.sum(row, Lines, each => each.amount),
    0,
  ),
  'sum is 0': Eq.equals(
    Relation.sum(row, Lines, each => each.amount),
    0,
  ),
  'sum of the open is at least 3': Ord.gte(
    Relation.sum(
      row,
      Lines,
      each => each.amount,
      each => each.open,
    ),
    3,
  ),
  'min is negative': Ord.lt(
    Relation.min(row, Lines, each => each.amount),
    0,
  ),
  'min is null': Null.isNull(Relation.min(row, Lines, each => each.amount)),
  'max of the open is 7': Eq.is(
    Relation.max(
      row,
      Lines,
      each => each.amount,
      each => each.open,
    ),
    7,
  ),
  'sum of a literal over the open is 2': Eq.equals(
    Relation.sum(
      row,
      Lines,
      () => 1,
      each => each.open,
    ),
    2,
  ),
  'sum of a fraction literal over the open is above 1': Ord.gt(
    Relation.sum(
      row,
      Lines,
      () => 0.5,
      each => each.open,
    ),
    1,
  ),
  'min of a literal is 4': Eq.is(
    Relation.min(row, Lines, () => 4),
    4,
  ),
  'max of a fraction literal is above 1': Ord.gt(
    Relation.max(row, Lines, () => 1.5),
    1,
  ),
  'any and count': Bool.and(
    Relation.any(row, Lines, each => each.open),
    Ord.lte(Relation.count(row, Lines), 4),
  ),
}

const cases = Object.entries(predicates).flatMap(([name, predicate]) => [
  [name, predicate] as const,
  [`not (${name})`, Bool.not(predicate)] as const,
])

const held = (predicate: Expr.Expr<Env, boolean | null>): ReadonlyArray<string> =>
  owners.filter(id => Expr.eval(predicate, envOf(id)) === true)

const textOptions = (dialect: Sql.SqlDialect): Sql.SqlOptions => ({
  dialect,
  table: 'owners',
  relations: [[Lines, { table: 'lines', foreignKey: 'owner' }]],
})

const pgOwners = pgTable('owners', { id: pgText('id').primaryKey() })
const pgLines = pgTable('lines', {
  id: pgText('id').primaryKey(),
  owner: pgText('owner').notNull(),
  amount: bigint('amount', { mode: 'number' }),
  open: boolean('open'),
})
const sqliteOwners = sqliteTable('owners', { id: sqliteText('id').primaryKey() })
const sqliteLines = sqliteTable('lines', {
  id: sqliteText('id').primaryKey(),
  owner: sqliteText('owner').notNull(),
  amount: integer('amount'),
  open: integer('open'),
})

describe('Postgres answers as Expr.eval does over related rows', () => {
  let pg: PGlite
  beforeAll(async () => {
    pg = new PGlite()
    await pg.exec(`CREATE TABLE "owners" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "lines" ("id" TEXT PRIMARY KEY, "owner" TEXT NOT NULL, "amount" BIGINT, "open" BOOLEAN)`)
    for (const id of owners) await pg.query(`INSERT INTO "owners" VALUES ($1)`, [id])
    for (const line of lines) {
      await pg.query(`INSERT INTO "lines" VALUES ($1,$2,$3,$4)`, [
        line.id,
        line.owner,
        line.amount,
        line.open,
      ])
    }
  }, 60_000)
  afterAll(() => pg.close())

  it.each(cases)('%s, as text', async (_, predicate) => {
    const where = Result.getOrThrow(Sql.toWhere(predicate, textOptions('postgres')))
    const found = await pg.query<{ id: string }>(
      `SELECT "id" FROM "owners" WHERE ${where.text} ORDER BY "id"`,
      [...where.params],
    )
    expect(found.rows.map(each => each.id)).toEqual(held(predicate))
  })

  it.each(cases)('%s, through Drizzle', async (_, predicate) => {
    const where = Result.getOrThrow(
      Drizzle.toWhere(predicate, pgOwners, {
        relations: [[Lines, { table: pgLines, foreignKey: pgLines.owner }]],
      }),
    )
    const found = await drizzlePg({ client: pg })
      .select({ id: pgOwners.id })
      .from(pgOwners)
      .where(where)
      .orderBy(pgOwners.id)
    expect(found.map(each => each.id)).toEqual(held(predicate))
  })
})

describe('SQLite answers as Expr.eval does over related rows', () => {
  let db: DatabaseSync
  beforeAll(() => {
    db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE "owners" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "lines" ("id" TEXT PRIMARY KEY, "owner" TEXT NOT NULL, "amount" INTEGER, "open" INTEGER)`)
    const owner = db.prepare(`INSERT INTO "owners" VALUES (?)`)
    for (const id of owners) owner.run(id)
    const line = db.prepare(`INSERT INTO "lines" VALUES (?,?,?,?)`)
    for (const each of lines) {
      line.run(each.id, each.owner, each.amount, each.open === null ? null : each.open ? 1 : 0)
    }
  })
  afterAll(() => db.close())

  it.each(cases)('%s, as text', (_, predicate) => {
    const where = Result.getOrThrow(Sql.toWhere(predicate, textOptions('sqlite')))
    const found = db
      .prepare(`SELECT "id" FROM "owners" WHERE ${where.text} ORDER BY "id"`)
      .all(...(where.params as Array<SQLInputValue>))
    expect(found.map(each => each['id'])).toEqual(held(predicate))
  })

  it.each(cases)('%s, through Drizzle', async (_, predicate) => {
    const where = Result.getOrThrow(
      Drizzle.toWhere(predicate, sqliteOwners, {
        dialect: 'sqlite',
        relations: [[Lines, { table: sqliteLines, foreignKey: sqliteLines.owner }]],
      }),
    )
    const found = await drizzleSqlite({ client: db })
      .select({ id: sqliteOwners.id })
      .from(sqliteOwners)
      .where(where)
      .orderBy(sqliteOwners.id)
    expect(found.map(each => each.id)).toEqual(held(predicate))
  })
})

describe('what SQL refuses of rows, by name', () => {
  it('a relation no table is given for', () => {
    const refused = Sql.toWhere(Eq.is(Relation.count(row, Lines), 1), { table: 'owners' })
    expect(Result.isFailure(refused) && refused.failure.reason).toContain('Line.owner')
  })

  it.each([
    ['foreignKey', { foreignKey: sqliteOwners.id }],
    ['key', { foreignKey: sqliteLines.owner, key: sqliteLines.id }],
  ] as const)('a Drizzle relation %s that is a column of the wrong table', (name, columns) => {
    const refused = Drizzle.toWhere(Eq.is(Relation.count(row, Lines), 1), sqliteOwners, {
      dialect: 'sqlite',
      relations: [[Lines, { table: sqliteLines, ...columns }]],
    })
    expect(Result.isFailure(refused) && refused.failure.reason).toContain(
      `${name} "id" is not a column of its table`,
    )
  })

  const Tagged = Schema.Struct({ tags: Schema.Array(Schema.String) })
  const { row: tagged } = Path.forEnv({ row: Tagged })
  it.each([
    ['rows.any over a list', Arr.any(tagged.tags, each => Eq.is(each, 'x'))],
    ['rows.keep over a list', Arr.isEmpty(Arr.keep(tagged.tags, each => Eq.is(each, 'x')))],
    [
      'arr.append',
      Arr.isEmpty(call<unknown, ReadonlyArray<string>>(Arr.appendOp, [tagged.tags, 'x'])),
    ],
    [
      'arr.include',
      Arr.isEmpty(call<unknown, ReadonlyArray<string>>(Arr.includeOp, [tagged.tags, 'x'])),
    ],
    [
      'arr.exclude',
      Arr.isEmpty(call<unknown, ReadonlyArray<string>>(Arr.excludeOp, [tagged.tags, 'x'])),
    ],
  ] as const)('%s, on both dialects', (name, predicate) => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const refused = Sql.toWhere(predicate, { dialect })
      expect(Result.isFailure(refused) && refused.failure.reason).toContain(name)
    }
  })

  it('rows asked of a row without its table named', () => {
    const refused = Sql.toWhere(
      Relation.any(row, Lines, each => each.open),
      {
        relations: [[Lines, { table: 'lines', foreignKey: 'owner' }]],
      },
    )
    expect(Result.isFailure(refused) && refused.failure.reason).toContain('need the table')
  })
})

/**
 * Sums at the edges, on a generator of their own: integers at ±(2^53−1),
 * which an exact total refuses past the safe range, and finite values at
 * ±1e308, two of one sign past the largest double. An owner holding two of
 * one sign and one of the other has a total that depends on the order the
 * rows are summed in, which SQL does not keep; the generator writes 0 instead
 * of the value that would make one.
 */
const MAX = Number.MAX_SAFE_INTEGER
const Edge = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  n: Schema.NullOr(Schema.Int),
  f: Schema.NullOr(Schema.Finite),
  open: Schema.NullOr(Schema.Boolean),
})
type Edge = typeof Edge.Type
const Edges = Relation.make('Edge.owner', Edge)

const edges: ReadonlyArray<Edge> = (() => {
  const random = seeded(1207)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const signs = new Map<string, { above: number; below: number }>()
  return Array.from({ length: 120 }, (_, index) => {
    const owner = pick(owners.slice(0, 30))
    const seen = signs.get(owner) ?? { above: 0, below: 0 }
    const wanted = pick([null, 0, 1e308, -1e308])
    const next =
      wanted === 1e308
        ? { above: seen.above + 1, below: seen.below }
        : wanted === -1e308
          ? { above: seen.above, below: seen.below + 1 }
          : seen
    const ordered = next.above === 0 || next.below === 0 || Math.max(next.above, next.below) < 2
    if (ordered) signs.set(owner, next)
    return {
      id: `e${String(index).padStart(3, '0')}`,
      owner,
      n: pick([null, 0, 3, -2, 1, MAX, -MAX]),
      f: ordered ? wanted : 0,
      open: pick([null, true, false]),
    }
  })
})()

const edgeEnvOf = (id: string) => ({
  row: { id, '<Edge.owner': { rows: edges.filter(edge => edge.owner === id), whole: true } },
})

const edgePredicates: Readonly<Record<string, Expr.Expr<Env, boolean | null>>> = {
  'integer sum is positive': Ord.gt(
    Relation.sum(row, Edges, each => each.n),
    0,
  ),
  'integer sum is 0': Eq.equals(
    Relation.sum(row, Edges, each => each.n),
    0,
  ),
  'integer sum of the open is negative': Ord.lt(
    Relation.sum(
      row,
      Edges,
      each => each.n,
      each => each.open,
    ),
    0,
  ),
  'finite sum is positive': Ord.gt(
    Relation.sum(row, Edges, each => each.f),
    0,
  ),
  'finite sum is 0': Eq.equals(
    Relation.sum(row, Edges, each => each.f),
    0,
  ),
  'finite sum of the open is negative': Ord.lt(
    Relation.sum(
      row,
      Edges,
      each => each.f,
      each => each.open,
    ),
    0,
  ),
}

const edgeCases = Object.entries(edgePredicates).flatMap(([name, predicate]) => [
  [name, predicate] as const,
  [`not (${name})`, Bool.not(predicate)] as const,
])

const edgeHeld = (predicate: Expr.Expr<Env, boolean | null>): ReadonlyArray<string> =>
  owners.filter(id => {
    const answer = Expr.evalResult(predicate, edgeEnvOf(id))
    return Result.isSuccess(answer) && answer.success === true
  })

const edgeRelation = (dialect: Sql.SqlDialect): Sql.SqlOptions => ({
  dialect,
  table: 'owners',
  relations: [[Edges, { table: 'edges', foreignKey: 'owner' }]],
})

const pgEdges = pgTable('edges', {
  id: pgText('id').primaryKey(),
  owner: pgText('owner').notNull(),
  n: bigint('n', { mode: 'number' }),
  f: doublePrecision('f'),
  open: boolean('open'),
})
const sqliteEdges = sqliteTable('edges', {
  id: sqliteText('id').primaryKey(),
  owner: sqliteText('owner').notNull(),
  n: integer('n'),
  f: real('f'),
  open: integer('open'),
})

describe('both dialects answer as Expr.eval does over sums at the edges', () => {
  let pg: PGlite
  let db: DatabaseSync
  beforeAll(async () => {
    pg = new PGlite()
    db = new DatabaseSync(':memory:')
    const create = (n: string, f: string, open: string) =>
      `CREATE TABLE "owners" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "edges" ("id" TEXT PRIMARY KEY, "owner" TEXT NOT NULL, "n" ${n}, "f" ${f}, "open" ${open})`
    await pg.exec(create('BIGINT', 'DOUBLE PRECISION', 'BOOLEAN'))
    db.exec(create('INTEGER', 'REAL', 'INTEGER'))
    for (const id of owners) {
      await pg.query(`INSERT INTO "owners" VALUES ($1)`, [id])
      db.prepare(`INSERT INTO "owners" VALUES (?)`).run(id)
    }
    for (const edge of edges) {
      await pg.query(`INSERT INTO "edges" VALUES ($1,$2,$3,$4,$5)`, [
        edge.id,
        edge.owner,
        edge.n,
        edge.f,
        edge.open,
      ])
      db.prepare(`INSERT INTO "edges" VALUES (?,?,?,?,?)`).run(
        edge.id,
        edge.owner,
        edge.n,
        edge.f,
        edge.open === null ? null : edge.open ? 1 : 0,
      )
    }
  }, 60_000)
  afterAll(async () => {
    await pg.close()
    db.close()
  })

  it.each(edgeCases)('%s, as text', async (_, predicate) => {
    const pgWhere = Result.getOrThrow(Sql.toWhere(predicate, edgeRelation('postgres')))
    const pgFound = await pg.query<{ id: string }>(
      `SELECT "id" FROM "owners" WHERE ${pgWhere.text} ORDER BY "id"`,
      [...pgWhere.params],
    )
    expect(pgFound.rows.map(each => each.id)).toEqual(edgeHeld(predicate))
    const liteWhere = Result.getOrThrow(Sql.toWhere(predicate, edgeRelation('sqlite')))
    const liteFound = db
      .prepare(`SELECT "id" FROM "owners" WHERE ${liteWhere.text} ORDER BY "id"`)
      .all(...(liteWhere.params as Array<SQLInputValue>))
    expect(liteFound.map(each => each['id'])).toEqual(edgeHeld(predicate))
  })

  it.each(edgeCases)('%s, through Drizzle', async (_, predicate) => {
    const pgWhere = Result.getOrThrow(
      Drizzle.toWhere(predicate, pgOwners, {
        relations: [[Edges, { table: pgEdges, foreignKey: pgEdges.owner }]],
      }),
    )
    const pgFound = await drizzlePg({ client: pg })
      .select({ id: pgOwners.id })
      .from(pgOwners)
      .where(pgWhere)
      .orderBy(pgOwners.id)
    expect(pgFound.map(each => each.id)).toEqual(edgeHeld(predicate))
    const liteWhere = Result.getOrThrow(
      Drizzle.toWhere(predicate, sqliteOwners, {
        dialect: 'sqlite',
        relations: [[Edges, { table: sqliteEdges, foreignKey: sqliteEdges.owner }]],
      }),
    )
    const liteFound = await drizzleSqlite({ client: db })
      .select({ id: sqliteOwners.id })
      .from(sqliteOwners)
      .where(liteWhere)
      .orderBy(sqliteOwners.id)
    expect(liteFound.map(each => each.id)).toEqual(edgeHeld(predicate))
  })

  it('holds sums the reference refuses and sums it answers, of both columns', () => {
    const refused = (fold: Expr.Expr<Env, number>) =>
      owners.filter(id => Result.isFailure(Expr.evalResult(fold, edgeEnvOf(id)))).length
    for (const column of ['n', 'f'] as const) {
      const sum = Relation.sum(row, Edges, each => each[column])
      expect(refused(sum)).toBeGreaterThan(0)
      expect(refused(sum)).toBeLessThan(owners.length)
    }
    const flat = Object.entries(edgePredicates)
      .filter(([, predicate]) => [0, owners.length].includes(edgeHeld(predicate).length))
      .map(([name]) => name)
    expect(flat).toEqual([])
  })
})

/**
 * Generated terms over integer columns at ±(2^53−1), each written by an
 * `UPDATE` (with an emit), folded by every aggregate of
 * `@doeixd/metakit/aggregates/sql`, and passed to an operation that handles
 * null itself: the places SQL would use a refusal's NULL as a value. Each
 * answer is held to the reference: `Transition.run` (a refused step leaves its
 * row), the aggregate's `evaluate` (value and refused), `Expr.evalResult`.
 */
describe('generated updates, aggregates and own-null calls whose operands may overflow', () => {
  type Leaf = 'a' | 'b' | number
  type Term =
    | {
        readonly op: 'add' | 'sub' | 'mul'
        readonly left: Term | Leaf
        readonly right: Term | Leaf
      }
    | { readonly op: 'neg'; readonly of: Term | 'a' | 'b' }
  const random = seeded(72)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const column = (): 'a' | 'b' => pick(['a', 'b'])
  const generate = (depth: number): Term => {
    const inner = (): Term | Leaf =>
      depth > 0 && random() < 0.4 ? generate(depth - 1) : pick<Leaf>(['a', 'b', 1, -1, 2])
    const op = pick(['add', 'sub', 'mul', 'neg'] as const)
    if (op === 'neg')
      return { op, of: depth > 0 && random() < 0.5 ? generate(depth - 1) : column() }
    // One side reads a column, so no call folds two literals.
    const [left, right] = random() < 0.5 ? [column(), inner()] : [inner(), column()]
    return { op, left, right }
  }
  const terms = Array.from({ length: 12 }, () => generate(2))

  interface Columns<E> {
    readonly a: Expr.Expr<E, number | null>
    readonly b: Expr.Expr<E, number | null>
  }
  const leaf = <E>(x: Term | Leaf, cols: Columns<E>): Expr.Expr<E, number | null> | number =>
    typeof x === 'number' ? x : typeof x === 'string' ? cols[x] : build(x, cols)
  const build = <E>(term: Term, cols: Columns<E>): Expr.Expr<E, number | null> => {
    switch (term.op) {
      case 'neg':
        return Num.neg(leaf(term.of, cols))
      case 'add':
        return Num.add(leaf(term.left, cols), leaf(term.right, cols))
      case 'sub':
        return Num.sub(leaf(term.left, cols), leaf(term.right, cols))
      case 'mul':
        return Num.mul(leaf(term.left, cols), leaf(term.right, cols))
    }
  }

  const Gen = Schema.Struct({
    id: Schema.String,
    grp: Schema.String,
    a: Schema.NullOr(Schema.Int),
    b: Schema.NullOr(Schema.Int),
    r: Schema.NullOr(Schema.Int),
  })
  type Gen = typeof Gen.Type
  const genRows: ReadonlyArray<Gen> = Array.from({ length: 24 }, (_, index) => ({
    id: `g${String(index).padStart(2, '0')}`,
    grp: `p${index % 8}`,
    a: pick([null, 0, 1, -1, 3, 2 ** 27, MAX, -MAX, MAX - 1, 1 - MAX]),
    b: pick([null, 0, 1, -1, 3, 2 ** 27, MAX, -MAX, MAX - 1, 1 - MAX]),
    r: 5,
  }))
  const groups = [...new Set(genRows.map(each => each.grp))].sort()
  const at = Path.forSchema(Gen)
  const { row: genRow } = Path.forEnv({ row: Gen })
  const isNone = Operation.define({
    id: 'sweep.isNone',
    version: 1,
    args: [Schema.NullOr(Schema.Int)],
    returns: Schema.Boolean,
    nulls: 'own',
  })
  const isNoneSql = OperationSql.lowerings(
    OperationSql.lowering(isNone, {
      postgres: n => OperationSql.piece`(${n} IS NULL)`,
      sqlite: n => OperationSql.piece`(${n} IS NULL)`,
    }),
  )
  const implementations = Operation.implementations(
    'memory',
    Operation.implement(isNone, n => n === null),
  )

  const transitionOf = (index: number) =>
    Transition.make({
      state: Gen,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.r, build(terms[index]!, state)),
        Transition.set(state.b, 7),
      ],
      emits: ({ state }) => [
        Transition.emit(
          'Seen',
          { v: build(terms[(index + 2) % terms.length]!, state) },
          { when: Ord.gt(build(terms[(index + 1) % terms.length]!, state), 0) },
        ),
      ],
    })
  const aggregatesOf = (term: Term) => {
    const value = ($: Columns<Gen>) => build(term, $)
    return {
      sum: Rows.sum(Gen, value),
      min: Rows.min(Gen, value),
      max: Rows.max(Gen, value),
      count: Rows.count(Gen, $ => Ord.gt(value($), 0)),
      every: Rows.every(Gen, $ => Ord.gt(value($), 0)),
      any: Rows.any(Gen, $ => Ord.gt(value($), 0)),
    }
  }
  type Folds = ReturnType<typeof aggregatesOf>
  const folds = ['sum', 'min', 'max', 'count', 'every', 'any'] as const
  /** `evaluate` over a group: its value, or `refused` where it throws. */
  const evaluated = (aggregate: Folds[keyof Folds], rows: ReadonlyArray<Gen>) => {
    try {
      const value = aggregate.evaluate(rows)
      return { value: Option.isOption(value) ? Option.getOrNull(value) : value, refused: false }
    } catch {
      return { value: null, refused: true }
    }
  }

  let pg: PGlite
  let db: DatabaseSync
  const all = async (
    dialect: Sql.SqlDialect,
    text: string,
    params: ReadonlyArray<unknown>,
  ): Promise<ReadonlyArray<Record<string, unknown>>> =>
    dialect === 'postgres'
      ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
      : db.prepare(text).all(...(params as Array<SQLInputValue>))
  // `node:sqlite` binds a number as REAL, so `0 * ?` over -1 reads as -0, which
  // `sameAnswer` (the conformance sweep's test) counts as 0: `+ 0` reads it so.
  const numberOrNull = (value: unknown) => (value === null ? null : Number(value) + 0)
  const truth = (value: unknown) => (value === null ? null : value === true || value === 1)

  beforeAll(async () => {
    pg = new PGlite()
    db = new DatabaseSync(':memory:')
    const create = (integer: string) =>
      `CREATE TABLE "gen" ("id" TEXT PRIMARY KEY, "grp" TEXT, "a" ${integer}, "b" ${integer}, "r" ${integer})`
    await pg.exec(create('BIGINT'))
    db.exec(create('INTEGER'))
  }, 60_000)
  afterAll(async () => {
    await pg.close()
    db.close()
  })
  const reset = async (dialect: Sql.SqlDialect) => {
    await all(dialect, `DELETE FROM "gen"`, [])
    for (const each of genRows) {
      await all(
        dialect,
        `INSERT INTO "gen" VALUES (${dialect === 'postgres' ? '$1, $2, $3, $4, $5' : '?, ?, ?, ?, ?'})`,
        [each.id, each.grp, each.a, each.b, each.r],
      )
    }
  }

  const sqlDialects = ['postgres', 'sqlite'] as const
  const cases = sqlDialects.flatMap(dialect => terms.map((_, index) => [dialect, index] as const))

  it.each(cases)('%s, an UPDATE writing term %i', async (dialect, index) => {
    const transition = transitionOf(index)
    await reset(dialect)
    const update = Result.getOrThrow(Sql.toUpdate('gen', transition, {}, { dialect }))
    await all(dialect, update.text, update.params)
    const found = await all(
      dialect,
      `SELECT "id", "grp", "a", "b", "r" FROM "gen" ORDER BY "id"`,
      [],
    )
    expect(
      found.map(each => ({
        id: each['id'],
        grp: each['grp'],
        a: numberOrNull(each['a']),
        b: numberOrNull(each['b']),
        r: numberOrNull(each['r']),
      })),
    ).toEqual(
      genRows.map(each => Result.getOrElse(Transition.run(transition, each, {}), () => each)),
    )
  })

  it.each(cases)('%s, every aggregate of term %i, by group', async (dialect, index) => {
    const aggregates = aggregatesOf(terms[index]!)
    await reset(dialect)
    for (const fold of folds) {
      const { value, refused } = Result.getOrThrow(
        RowsSql.toSql(aggregates[fold], {
          dialect,
          sqliteSum: { maxRows: 3, maxAbsContribution: MAX },
        }),
      )
      const flag = Option.getOrElse(refused, () => ({ text: 'FALSE', params: [] }))
      const found = await all(
        dialect,
        `SELECT "grp", ${value.text} AS "v", ${flag.text} AS "r" FROM "gen" GROUP BY "grp" ORDER BY "grp"`,
        [...value.params, ...flag.params],
      )
      const boolean = fold === 'every' || fold === 'any'
      expect(
        found.map(each => ({
          group: each['grp'],
          value: boolean ? truth(each['v']) : numberOrNull(each['v']),
          refused: truth(each['r']),
        })),
        fold,
      ).toEqual(
        groups.map(group => ({
          group,
          ...evaluated(
            aggregates[fold],
            genRows.filter(each => each.grp === group),
          ),
        })),
      )
    }
  })

  it.each(cases)('%s, an own-null call of term %i', async (dialect, index) => {
    const asked = isNone(build(terms[index]!, genRow))
    await reset(dialect)
    const value = Result.getOrThrow(Sql.toValue(asked, { dialect, foreign: isNoneSql }))
    const found = await all(
      dialect,
      `SELECT "id", ${value.text} AS "v" FROM "gen" ORDER BY "id"`,
      value.params,
    )
    expect(found.map(each => truth(each['v']))).toEqual(
      genRows.map(each =>
        Result.getOrNull(Expr.evalResult(asked, { row: each }, { foreign: implementations })),
      ),
    )
  })

  it('generates steps, folds and calls the reference refuses and ones it answers', () => {
    const steps = terms.flatMap((_, index) =>
      genRows.map(each => Result.isFailure(Transition.run(transitionOf(index), each, {}))),
    )
    expect(steps.filter(Boolean).length).toBeGreaterThan(20)
    expect(steps.filter(refused => !refused).length).toBeGreaterThan(20)
    const answers = terms.flatMap(term =>
      folds.flatMap(fold =>
        groups.map(
          group =>
            evaluated(
              aggregatesOf(term)[fold],
              genRows.filter(each => each.grp === group),
            ).refused,
        ),
      ),
    )
    expect(answers.filter(Boolean).length).toBeGreaterThan(20)
    expect(answers.filter(refused => !refused).length).toBeGreaterThan(20)
  })
})

/**
 * Generated steps over every other kind of column: text, a boolean, a
 * literal union, nullable columns, an `Option` stored as a nullable column,
 * and money with a decimal rate. The writes, the guard and an emit's `when`
 * are drawn from text operations, comparisons, `and`/`or`/`not`, `coalesce`,
 * conditionals and matches with a constant branch, and null written onto a
 * nullable column; the guard also calls custom operations with SQL lowerings,
 * three of which handle null themselves. A step writes two to four columns, each
 * computed from the row before it, as SQL's `SET` reads the old row. Each
 * step runs as `Sql.toUpdate`'s text and through `Drizzle.toUpdate` on SQLite
 * and PGlite: the table after is what `Transition.run` leaves, a refused step
 * its row unchanged. Each custom call is also selected by `Sql.toValue` and
 * held to `Expr.evalResult`.
 */
describe('generated updates over text, booleans, literals, nulls and money', () => {
  const kinds = ['draft', 'live', 'gone'] as const
  const Kind = Schema.Literals(kinds)
  const Usd = Money.make('USD')
  const Mix = Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    note: Schema.NullOr(Schema.String),
    tag: Schema.Option(Schema.String),
    flag: Schema.Boolean,
    maybe: Schema.NullOr(Schema.Boolean),
    kind: Kind,
    n: Schema.NullOr(Schema.Int),
    price: Usd,
    rate: Decimal.make({ scale: 4 }),
  })
  type Mix = typeof Mix.Type
  type Kind = typeof Kind.Type
  type Usd = typeof Usd.Type
  const { state: s } = Path.forEnv({ state: Mix })
  type X<A> = Expr.Expr<{ readonly state: Mix }, A>

  const initial = Operation.define({
    id: 'mix.initial',
    version: 1,
    args: [Schema.String],
    returns: Schema.String,
  })
  const clampTen = Operation.define({
    id: 'mix.clampTen',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
  })
  const orEmpty = Operation.define({
    id: 'mix.orEmpty',
    version: 1,
    args: [Schema.NullOr(Schema.String)],
    returns: Schema.String,
    nulls: 'own',
  })
  const isBlank = Operation.define({
    id: 'mix.isBlank',
    version: 1,
    args: [Schema.NullOr(Schema.String)],
    returns: Schema.Boolean,
    nulls: 'own',
  })
  const bothSet = Operation.define({
    id: 'mix.bothSet',
    version: 1,
    args: [Schema.NullOr(Schema.Int), Schema.NullOr(Schema.Boolean)],
    returns: Schema.Boolean,
    nulls: 'own',
  })
  // Postgres's `left` takes an `integer` and has no `bigint` form.
  const leftOf = Operation.define({
    id: 'mix.leftOf',
    version: 1,
    args: [Schema.String, Schema.Int],
    returns: Schema.String,
  })
  const { piece } = OperationSql
  // One text for both dialects; `isBlank` and `bothSet` are written without
  // parentheses, so the call's own keep an `OR` from binding to what is beside it.
  const foreign = OperationSql.lowerings(
    OperationSql.lowering(initial, {
      postgres: x => piece`substr(${x}, 1, 1)`,
      sqlite: x => piece`substr(${x}, 1, 1)`,
    }),
    OperationSql.lowering(clampTen, {
      postgres: x => piece`CASE WHEN ${x} IS NULL THEN NULL WHEN ${x} < 10 THEN ${x} ELSE 10 END`,
      sqlite: x => piece`CASE WHEN ${x} IS NULL THEN NULL WHEN ${x} < 10 THEN ${x} ELSE 10 END`,
    }),
    OperationSql.lowering(orEmpty, {
      postgres: x => piece`COALESCE(${x}, '')`,
      sqlite: x => piece`COALESCE(${x}, '')`,
    }),
    OperationSql.lowering(isBlank, {
      postgres: x => piece`${x} IS NULL OR ${x} = ''`,
      sqlite: x => piece`${x} IS NULL OR ${x} = ''`,
    }),
    OperationSql.lowering(bothSet, {
      postgres: (a, b) => piece`${a} IS NOT NULL AND ${b} IS NOT NULL`,
      sqlite: (a, b) => piece`${a} IS NOT NULL AND ${b} IS NOT NULL`,
    }),
    OperationSql.lowering(leftOf, {
      postgres: (x, n) => piece`left(${x}, ${n})`,
      sqlite: (x, n) => piece`substr(${x}, 1, ${n})`,
    }),
  )
  const implementations = Operation.implementations(
    'memory',
    Operation.implement(initial, text => Array.from(text)[0] ?? ''),
    Operation.implement(clampTen, n => Math.min(n, 10)),
    Operation.implement(orEmpty, text => text ?? ''),
    Operation.implement(isBlank, text => text === null || text === ''),
    Operation.implement(bothSet, (n, b) => n !== null && b !== null),
    Operation.implement(leftOf, (text, n) => Array.from(text).slice(0, n).join('')),
  )

  const random = seeded(20261240)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const mixRows: ReadonlyArray<Mix> = Array.from({ length: 24 }, (_, index) => ({
    id: `m${String(index).padStart(2, '0')}`,
    name: pick(['a', 'B', 'b', 'Ab', 'ab', ' ab ', '', 'é', 'Zz', 'x\ty']),
    note: pick([null, null, 'a', 'B', '', ' b', 'ab', 'live']),
    tag: pick([
      Option.none(),
      Option.some('a'),
      Option.some('live'),
      Option.some('B'),
      Option.some(''),
    ]),
    flag: pick([true, false]),
    maybe: pick([null, true, false]),
    kind: pick(kinds),
    n: pick([null, 0, 1, -1, 3, 10, 11, MAX, -MAX]),
    price: Money.minor(Usd, pick([0, 199, -250, 5, MAX, 1 - MAX])),
    rate: Decimal.units(pick([0, 5000, 12500, -3333, 10000]), 4),
  }))

  const textLit = () => pick(['a', 'B', '', ' x ', 'ab'])
  const caseLit = () => pick(['b', 'A', 'AB', 'aB', 'LIVE'])
  const boolLit = () => pick([true, false])
  /**
   * A custom operation may throw where its SQL cannot, so SQL refuses one
   * wherever it must write the test of refusal (a write, an emit, `coalesce`,
   * an operation that handles null): `calls` draws them only where the
   * caller lowers its term as a guard's truth or a selected value.
   */
  const withCalls = <A extends string>(calls: boolean, pool: ReadonlyArray<A>, call: A) =>
    calls && random() < 0.3 ? call : pick(pool)
  const text = (depth: number, calls: boolean): X<string | null> => {
    if (depth === 0 || random() < 0.25) return pick<X<string | null>>([s.name, s.note, s.tag])
    const inner = () => text(depth - 1, false)
    switch (
      withCalls(calls, ['concat', 'case', 'trim', 'coalesce', 'when', 'match'] as const, 'call')
    ) {
      case 'concat':
        return random() < 0.5 ? Str.concat(inner(), textLit()) : Str.concat(inner(), inner())
      case 'case':
        return random() < 0.5 ? Str.lowerAscii(inner()) : Str.upperAscii(inner())
      case 'trim':
        return Str.trim(inner())
      case 'coalesce':
        return Null.coalesce(inner(), random() < 0.5 ? textLit() : inner())
      case 'when':
        return Expr.when(bool(depth - 1, false), { then: inner(), else: textLit() })
      case 'match':
        return random() < 0.5
          ? Expr.matchOrElse(s.kind, { live: inner(), gone: textLit() }, inner())
          : Expr.matchOrElse(s.tag, { live: textLit(), a: inner() }, s.name)
      case 'call':
        return random() < 0.5 ? initial(inner()) : orEmpty(inner())
    }
  }
  const int = (depth: number, calls: boolean): X<number | null> => {
    if (depth === 0 || random() < 0.3) return random() < 0.7 ? s.n : Expr.lit(pick([0, 1, -1, 3]))
    const inner = () => int(depth - 1, false)
    switch (withCalls(calls, ['add', 'sub', 'len', 'coalesce', 'when'] as const, 'call')) {
      case 'add':
        return Num.add(inner(), inner())
      case 'sub':
        return Num.sub(inner(), inner())
      case 'len':
        return Str.len(text(depth - 1, false))
      case 'coalesce':
        return Null.coalesce(inner(), pick([0, 7]))
      case 'when':
        return Expr.when(bool(depth - 1, false), { then: inner(), else: pick([0, 2]) })
      case 'call':
        return clampTen(inner())
    }
  }
  // `Money.mul` lowers over an integer term, which `Money.max` (a conditional) is not.
  const money = (depth: number): X<Usd> => {
    if (depth === 0 || random() < 0.3) {
      return random() < 0.7 ? s.price : Expr.lit(Money.minor(Usd, pick([0, 100, -7])))
    }
    const inner = () => money(depth - 1)
    switch (pick(['add', 'sub', 'mul', 'max'] as const)) {
      case 'add':
        return Money.add(inner(), inner())
      case 'sub':
        return Money.sub(inner(), inner())
      case 'mul':
        return Money.mul(random() < 0.5 ? s.price : Money.sub(s.price, Money.minor(Usd, 1)), s.rate)
      case 'max':
        return Money.max(inner(), Money.minor(Usd, 100))
    }
  }
  const kind = (depth: number): X<Kind | null> => {
    if (depth === 0 || random() < 0.3) return random() < 0.7 ? s.kind : Expr.lit(pick(kinds))
    switch (pick(['when', 'match', 'matchTag'] as const)) {
      case 'when':
        return Expr.when(bool(depth - 1, false), { then: kind(depth - 1), else: pick(kinds) })
      case 'match':
        return Expr.match(s.kind, { draft: 'live', live: 'gone', gone: kind(depth - 1) })
      case 'matchTag':
        return Expr.matchOrElse(s.tag, { live: 'live', a: 'gone' }, kind(depth - 1))
    }
  }
  const bool = (depth: number, calls: boolean): X<boolean | null> => {
    if (depth === 0 || random() < 0.2) return pick<X<boolean | null>>([s.flag, s.maybe])
    const inner = () => bool(depth - 1, false)
    const operand = () => text(depth - 1, false)
    switch (
      withCalls(
        calls,
        [
          'and',
          'or',
          'not',
          'order',
          'textOrder',
          'is',
          'equals',
          'kind',
          'among',
          'affix',
          'isNull',
          'money',
          'when',
        ] as const,
        'call',
      )
    ) {
      // In a guard, `and` and `or` keep their operands where calls lower.
      case 'and':
        return Bool.and(bool(depth - 1, calls), bool(depth - 1, calls))
      case 'or':
        return Bool.or(bool(depth - 1, calls), bool(depth - 1, calls))
      case 'not':
        return Bool.not(inner())
      case 'order':
        return random() < 0.5
          ? Ord.gt(int(depth - 1, calls), int(depth - 1, false))
          : Ord.lte(int(depth - 1, calls), 3)
      case 'textOrder':
        return random() < 0.5
          ? Str.lt(text(depth - 1, calls), operand())
          : Str.gte(text(depth - 1, calls), textLit())
      // Literals that differ from the rows' text only by case, so a case-blind equality shows.
      case 'is':
        return Eq.is(operand(), random() < 0.6 ? caseLit() : operand())
      case 'equals':
        return Eq.equals(operand(), random() < 0.6 ? caseLit() : operand())
      case 'kind':
        return Eq.is(kind(depth - 1), pick(kinds))
      case 'among':
        return Eq.among(s.kind, ['draft', 'gone'])
      case 'affix':
        return pick([Str.startsWith, Str.endsWith, Str.contains])(text(depth - 1, calls), textLit())
      case 'isNull':
        return Null.isNull(random() < 0.5 ? operand() : int(depth - 1, false))
      case 'money':
        return random() < 0.5
          ? Money.gt(money(depth - 1), Money.minor(Usd, 0))
          : Money.lte(money(depth - 1), s.price)
      case 'when':
        return Expr.when(inner(), { then: inner(), else: boolLit() })
      // Beside `and`, `isBlank`'s `OR` binds wrongly unless the call is parenthesized.
      case 'call':
        return pick([
          () => isBlank(operand()),
          () => Bool.and(isBlank(operand()), inner()),
          () => Bool.and(inner(), isBlank(operand())),
          () => bothSet(int(depth - 1, false), inner()),
        ])()
    }
  }

  type Write =
    | { readonly target: 'name'; readonly value: X<string> }
    | { readonly target: 'note' | 'tag'; readonly value: X<string | null> }
    | { readonly target: 'flag'; readonly value: X<boolean> }
    | { readonly target: 'maybe'; readonly value: X<boolean | null> }
    | { readonly target: 'kind'; readonly value: X<Kind> }
    | { readonly target: 'n'; readonly value: X<number | null> }
    | { readonly target: 'price'; readonly value: X<Usd> }
  const targets = ['name', 'note', 'tag', 'flag', 'maybe', 'kind', 'n', 'price'] as const
  const writeTo = (target: (typeof targets)[number]): Write => {
    switch (target) {
      case 'name':
        return { target, value: Null.coalesce(text(2, false), textLit()) }
      case 'note':
      case 'tag':
        return { target, value: random() < 0.2 ? Expr.lit(null) : text(2, false) }
      case 'flag':
        return { target, value: Null.coalesce(bool(2, false), boolLit()) }
      case 'maybe':
        return { target, value: random() < 0.2 ? Expr.lit(null) : bool(2, false) }
      case 'kind':
        return { target, value: Null.coalesce(kind(2), 'draft') }
      case 'n':
        return { target, value: random() < 0.15 ? Expr.lit(null) : int(2, false) }
      case 'price':
        return {
          target,
          value: Null.coalesce(
            Expr.when(bool(1, false), { then: money(2), else: s.price }),
            s.price,
          ),
        }
    }
  }
  interface Step {
    readonly guard: X<boolean | null>
    readonly writes: ReadonlyArray<Write>
    readonly seen: { readonly when: X<boolean | null>; readonly v: X<unknown> }
  }
  const steps: ReadonlyArray<Step> = Array.from({ length: 40 }, () => {
    const shuffled = targets
      .map(target => [random(), target] as const)
      .sort(([a], [b]) => a - b)
      .map(([, target]) => target)
    return {
      guard: random() < 0.3 ? Expr.lit(true) : bool(2, true),
      writes: shuffled.slice(0, 2 + Math.floor(random() * 3)).map(writeTo),
      seen: { when: bool(1, false), v: random() < 0.5 ? text(1, false) : int(1, false) },
    }
  })
  const transitions = steps.map(step =>
    Transition.make({
      state: Mix,
      input: Schema.Struct({}),
      when: () => step.guard,
      apply: ({ state }) =>
        step.writes.map(write => {
          switch (write.target) {
            case 'name':
              return Transition.set(state.name, write.value)
            case 'note':
              return Transition.set(state.note, write.value)
            case 'tag':
              return Transition.set(state.tag, write.value)
            case 'flag':
              return Transition.set(state.flag, write.value)
            case 'maybe':
              return Transition.set(state.maybe, write.value)
            case 'kind':
              return Transition.set(state.kind, write.value)
            case 'n':
              return Transition.set(state.n, write.value)
            case 'price':
              return Transition.set(state.price, write.value)
          }
        }),
      emits: () => [Transition.emit('Seen', { v: step.seen.v }, { when: step.seen.when })],
    }),
  )

  /** A custom call over generated arguments, and how to read its SQL value. */
  const calls: ReadonlyArray<{
    readonly value: X<unknown>
    readonly read: (raw: unknown) => unknown
  }> = Array.from({ length: 30 }, (_, index) => {
    const ops = ['initial', 'clampTen', 'orEmpty', 'isBlank', 'bothSet'] as const
    switch (ops[index % ops.length]!) {
      case 'initial':
        return { value: initial(text(2, false)), read: raw => raw }
      case 'clampTen':
        return { value: clampTen(Num.add(int(1, false), s.n)), read: raw => numberOrNull(raw) }
      case 'orEmpty':
        return { value: orEmpty(text(2, false)), read: raw => raw }
      case 'isBlank':
        return { value: isBlank(text(2, false)), read: raw => truth(raw) }
      case 'bothSet':
        // A sum with the column refuses at its ends, which an own-null call must not read as null.
        return {
          value: bothSet(Num.add(int(1, false), s.n), bool(2, false)),
          read: raw => truth(raw),
        }
    }
  })

  const numberOrNull = (value: unknown) => (value === null ? null : Number(value) + 0)
  /** SQLite's 1 and 0 as booleans; anything else is kept, so a wrong value shows. */
  const truth = (value: unknown) => (value === 1 ? true : value === 0 ? false : value)
  const plain = (row: Mix) => ({ ...row, tag: Option.getOrNull(row.tag) })
  const readRow = (raw: Record<string, unknown>) => ({
    id: raw['id'],
    name: raw['name'],
    note: raw['note'],
    tag: raw['tag'],
    flag: truth(raw['flag']),
    maybe: truth(raw['maybe']),
    kind: raw['kind'],
    n: numberOrNull(raw['n']),
    price: numberOrNull(raw['price']),
    rate: numberOrNull(raw['rate']),
  })
  const expected = (index: number) =>
    mixRows.map(row =>
      plain(
        Result.getOrElse(
          Transition.run(transitions[index]!, row, {}, {}, { foreign: implementations }),
          () => row,
        ),
      ),
    )

  const pgMix = pgTable('mix', {
    id: pgText('id').primaryKey(),
    name: pgText('name'),
    note: pgText('note'),
    tag: pgText('tag'),
    flag: boolean('flag'),
    maybe: boolean('maybe'),
    kind: pgText('kind'),
    n: bigint('n', { mode: 'number' }),
    price: bigint('price', { mode: 'number' }),
    rate: bigint('rate', { mode: 'number' }),
  })
  const sqliteMix = sqliteTable('mix', {
    id: sqliteText('id').primaryKey(),
    name: sqliteText('name'),
    note: sqliteText('note'),
    tag: sqliteText('tag'),
    flag: integer('flag'),
    maybe: integer('maybe'),
    kind: sqliteText('kind'),
    n: integer('n'),
    price: integer('price'),
    rate: integer('rate'),
  })

  let pg: PGlite
  let db: DatabaseSync
  const all = async (
    dialect: Sql.SqlDialect,
    text: string,
    params: ReadonlyArray<unknown>,
  ): Promise<ReadonlyArray<Record<string, unknown>>> =>
    dialect === 'postgres'
      ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
      : db.prepare(text).all(...(params as Array<SQLInputValue>))
  beforeAll(async () => {
    pg = await PGlite.create()
    db = new DatabaseSync(':memory:')
    const create = (boolean: string, integer: string) =>
      `CREATE TABLE "mix" ("id" TEXT PRIMARY KEY, "name" TEXT, "note" TEXT, "tag" TEXT, "flag" ${boolean}, "maybe" ${boolean}, "kind" TEXT, "n" ${integer}, "price" ${integer}, "rate" ${integer})`
    await pg.exec(create('BOOLEAN', 'BIGINT'))
    db.exec(create('INTEGER', 'INTEGER'))
  }, 60_000)
  afterAll(async () => {
    await pg.close()
    db.close()
  })
  const reset = async (dialect: Sql.SqlDialect) => {
    await all(dialect, `DELETE FROM "mix"`, [])
    const width = 10
    const holes = mixRows.map(
      (_, row) =>
        `(${Array.from({ length: width }, (_, column) => (dialect === 'postgres' ? `$${row * width + column + 1}` : '?')).join(', ')})`,
    )
    const bit = (value: boolean | null) =>
      dialect === 'postgres' || value === null ? value : value ? 1 : 0
    await all(
      dialect,
      `INSERT INTO "mix" VALUES ${holes.join(', ')}`,
      mixRows.flatMap(row => [
        row.id,
        row.name,
        row.note,
        Option.getOrNull(row.tag),
        bit(row.flag),
        bit(row.maybe),
        row.kind,
        row.n,
        row.price,
        row.rate,
      ]),
    )
  }
  const select = `SELECT "id", "name", "note", "tag", "flag", "maybe", "kind", "n", "price", "rate" FROM "mix" ORDER BY "id"`

  /** Run step `index` through one renderer; `false` where its lowering is refused. */
  const update = async (
    dialect: Sql.SqlDialect,
    how: 'text' | 'drizzle',
    index: number,
  ): Promise<boolean> => {
    const transition = transitions[index]!
    if (how === 'text') {
      const built = Sql.toUpdate('mix', transition, {}, { dialect, foreign })
      if (Result.isFailure(built)) return false
      await all(dialect, built.success.text, built.success.params)
      return true
    }
    if (dialect === 'postgres') {
      const built = Drizzle.toUpdate(transition, {}, pgMix, { foreign })
      if (Result.isFailure(built)) return false
      await drizzlePg({ client: pg })
        .update(pgMix)
        .set(built.success.set)
        .where(built.success.where)
      return true
    }
    const built = Drizzle.toUpdate(transition, {}, sqliteMix, { dialect, foreign })
    if (Result.isFailure(built)) return false
    await drizzleSqlite({ client: db })
      .update(sqliteMix)
      .set(built.success.set)
      .where(built.success.where)
    return true
  }

  const updateCases = (['postgres', 'sqlite'] as const).flatMap(dialect =>
    (['text', 'drizzle'] as const).flatMap(how =>
      steps.map((_, index) => [dialect, how, index] as const),
    ),
  )
  it.each(updateCases)('%s, %s, step %i', async (dialect, how, index) => {
    await reset(dialect)
    if (!(await update(dialect, how, index))) return
    const found = await all(dialect, select, [])
    expect(found.map(readRow)).toEqual(expected(index))
  })

  const callCases = (['postgres', 'sqlite'] as const).flatMap(dialect =>
    calls.map((_, index) => [dialect, index] as const),
  )
  it.each(callCases)('%s, custom call %i', async (dialect, index) => {
    const { value, read } = calls[index]!
    await reset(dialect)
    const lowered = Result.getOrThrow(Sql.toValue(value, { dialect, foreign, rowPrefix: s }))
    const found = await all(
      dialect,
      `SELECT ${lowered.text} AS "v" FROM "mix" ORDER BY "id"`,
      lowered.params,
    )
    expect(found.map(each => read(each['v']))).toEqual(
      mixRows.map(row =>
        Result.getOrNull(Expr.evalResult(value, { state: row }, { foreign: implementations })),
      ),
    )
  })

  // Found by the sweep: a literal argument went to Postgres as an untyped `$1`,
  // which a lowering that only tests it (`$1 IS NOT NULL`) left it unable to type.
  it.each([
    ['bothSet(3, maybe)', bothSet(3, s.maybe)],
    ["isBlank('')", isBlank('')],
    ["Str.lt(initial('b'), name)", Str.lt(initial('b'), s.name)],
    // A literal integer is cast `integer` beside a column, which `left` resolves.
    ["Str.lt(leftOf(name, 2), 'b')", Str.lt(leftOf(s.name, 2), 'b')],
  ] as const)('postgres types a literal argument of a custom call: %s', async (_, value) => {
    await reset('postgres')
    const lowered = Result.getOrThrow(
      Sql.toValue(value, { dialect: 'postgres', foreign, rowPrefix: s }),
    )
    const found = await all(
      'postgres',
      `SELECT ${lowered.text} AS "v" FROM "mix" ORDER BY "id"`,
      lowered.params,
    )
    expect(found.map(each => each['v'])).toEqual(
      mixRows.map(row =>
        Result.getOrNull(Expr.evalResult(value, { state: row }, { foreign: implementations })),
      ),
    )
  })

  it('lowers most steps, and generates refused, guarded and order-dependent ones', () => {
    const lowered = transitions.map(transition =>
      Result.isSuccess(Sql.toUpdate('mix', transition, {}, { foreign })),
    )
    for (const dialect of ['postgres', 'sqlite'] as const) {
      expect(
        transitions.map(transition =>
          Result.isSuccess(Sql.toUpdate('mix', transition, {}, { dialect, foreign })),
        ),
      ).toEqual(lowered)
      expect(
        transitions.map(transition =>
          Result.isSuccess(
            dialect === 'postgres'
              ? Drizzle.toUpdate(transition, {}, pgMix, { foreign })
              : Drizzle.toUpdate(transition, {}, sqliteMix, { dialect, foreign }),
          ),
        ),
      ).toEqual(lowered)
    }
    // A refused lowering is a step SQL cannot take: most generated steps must lower.
    expect(lowered.filter(Boolean).length).toBeGreaterThanOrEqual(34)
    // Guards that call a custom operation, where `isBlank`'s unparenthesized `OR` meets the rest.
    const calling = steps.filter(
      (step, index) => lowered[index] && /mix\./.test(Expr.show(step.guard)),
    )
    expect(calling.length).toBeGreaterThan(5)
    const outcomes = transitions.flatMap((transition, index) =>
      lowered[index]
        ? mixRows.map(row =>
            Result.match(Transition.run(transition, row, {}, {}, { foreign: implementations }), {
              onSuccess: () => 'ran',
              onFailure: refused =>
                Transition.Why.$match(refused.why, {
                  Guard: () => 'guard',
                  GuardRefused: () => 'refused',
                  Evaluation: () => 'refused',
                  Input: () => 'other',
                  Supplied: () => 'other',
                  UnknownMessage: () => 'other',
                  Unwritable: () => 'other',
                }),
            }),
          )
        : [],
    )
    expect(outcomes.filter(each => each === 'ran').length).toBeGreaterThan(100)
    expect(outcomes.filter(each => each === 'guard').length).toBeGreaterThan(40)
    expect(outcomes.filter(each => each === 'refused').length).toBeGreaterThan(20)
    // A write reading a column another write of its step sets: SQL's SET reads the old row.
    const valueOf = (write: Write): X<unknown> => write.value
    const crossing = steps.filter(step =>
      step.writes.some(write =>
        Option.exists(Expr.reads(valueOf(write)), paths =>
          paths.some(path =>
            step.writes.some(other => other !== write && path[1] === other.target),
          ),
        ),
      ),
    )
    expect(crossing.length).toBeGreaterThan(15)
    const nullWrites = steps.flatMap(step =>
      step.writes.filter(
        write => Node.$is('Lit')(write.value.node) && write.value.node.value === null,
      ),
    )
    expect(nullWrites.length).toBeGreaterThan(3)
    const callAnswers = calls.flatMap(({ value }) =>
      mixRows.map(row =>
        Result.match(Expr.evalResult(value, { state: row }, { foreign: implementations }), {
          onSuccess: answer => (answer === null ? 'null' : 'value'),
          onFailure: () => 'refused',
        }),
      ),
    )
    for (const answer of ['null', 'value', 'refused']) {
      expect(callAnswers.filter(each => each === answer).length, answer).toBeGreaterThan(10)
    }
  })
})

/**
 * Generated terms over lists and calendar days. Columns are named after
 * `json_each`'s own (`value`, `key`, `atom`, `fullkey`, `json`, `path`,
 * `type`, `parent`), which SQLite's list membership opens; one holds lists of
 * lists, which Postgres stores as a two-dimensional array; days and counts of
 * months sit at both ends of the calendar evaluation holds days to, and past
 * them. Each term is selected by `Sql.toValue`, written by a step through
 * `Sql.toUpdate` and `Drizzle.toUpdate` (a refused step leaves its row), and
 * folded by `RowsSql.toSql` by group (a refused fold says so), on SQLite and
 * PGlite, and held to evaluation.
 */
describe('generated terms over lists named like json_each, lists of lists and calendar days', () => {
  const [, FIRST, LAST] = shapes.calendarEnds.days
  const Sweep = Schema.Struct({
    id: Schema.String,
    grp: Schema.String,
    value: Schema.NullOr(Schema.Int),
    key: Schema.NullOr(Schema.String),
    atom: Schema.NullOr(Schema.Boolean),
    fullkey: Schema.NullOr(Schema.String),
    json: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Int))),
    parent: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Int))),
    path: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.String))),
    type: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Boolean))),
    grid: Schema.NullOr(Schema.Array(Schema.Array(Schema.NullOr(Schema.Int)))),
    day: Schema.NullOr(Schema.Int),
    months: Schema.NullOr(Schema.Int),
    r: Schema.NullOr(Schema.Int),
  })
  type Sweep = typeof Sweep.Type

  const random = seeded(20261130)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const sweepRows: ReadonlyArray<Sweep> = Array.from({ length: 24 }, (_, index) => ({
    id: `s${String(index).padStart(2, '0')}`,
    grp: `q${index % 6}`,
    value: pick([null, 0, 1, 2, 3]),
    key: pick([null, 'a', 'b', 'text', 'integer', '0']),
    atom: pick([null, true, false]),
    fullkey: pick([null, 'a', '$[0]', 'null']),
    json: pick([null, [], [1, null], [0, 2], [3]]),
    parent: pick([null, [], [2, 2], [null], [1, 3]]),
    path: pick([null, [], ['a', null], ['text'], ['b', '$[0]']]),
    type: pick([null, [], [true], [false, null], [true, false]]),
    // Two empty lists, which Postgres keeps as `{}`: it refuses to count them, SQLite counts 2.
    grid: pick([
      null,
      [],
      [[], []],
      [[1, null]],
      [
        [1, null],
        [2, 3],
      ],
      [[1], [2], [3]],
    ]),
    day: pick([
      null,
      FIRST - 1,
      FIRST,
      FIRST + 1,
      FIRST + 31,
      -1,
      0,
      31,
      LAST - 31,
      LAST - 1,
      LAST,
      LAST + 1,
      MAX,
    ]),
    months: pick([
      null,
      0,
      1,
      -1,
      12,
      -12,
      ...shapes.calendarEnds.months.slice(0, 3),
      2 ** 31,
      -MAX,
    ]),
    r: 7,
  }))
  const groups = [...new Set(sweepRows.map(each => each.grp))].sort()

  type NumberList = 'json' | 'parent'
  type Int =
    | { readonly op: 'day' | 'months' }
    | { readonly op: 'lit'; readonly value: number }
    | { readonly op: 'count'; readonly list: NumberList | 'path' | 'type' | 'grid' }
    | { readonly op: 'startOfMonth'; readonly of: Int }
    | {
        readonly op: 'addMonths' | 'addDays' | 'daysBetween'
        readonly left: Int
        readonly right: Int
      }
  type Bool =
    | { readonly op: 'hasNumber'; readonly list: NumberList; readonly needle: 'value' | number }
    | { readonly op: 'hasText'; readonly needle: 'key' | 'fullkey' | string }
    | { readonly op: 'hasBoolean'; readonly needle: 'atom' | boolean }
    | { readonly op: 'isEmpty'; readonly list: NumberList | 'path' | 'type' | 'grid' }
    | { readonly op: 'gt'; readonly left: Int; readonly right: Int }
    | { readonly op: 'and' | 'or'; readonly left: Bool; readonly right: Bool }
    | { readonly op: 'not'; readonly of: Bool }
  const lists = ['json', 'parent', 'path', 'type', 'grid'] as const
  const int = (depth: number): Int => {
    if (depth === 0 || random() < 0.25) {
      return pick<Int>([
        { op: 'day' },
        { op: 'day' },
        { op: 'months' },
        { op: 'count', list: pick(lists) },
        { op: 'lit', value: pick([0, 1, -1, 12]) },
      ])
    }
    const op = pick(['startOfMonth', 'addMonths', 'addMonths', 'addDays', 'daysBetween'] as const)
    if (op === 'startOfMonth') return { op, of: int(depth - 1) }
    return { op, left: int(depth - 1), right: int(depth - 1) }
  }
  const bool = (depth: number): Bool => {
    const op = pick(
      depth === 0
        ? (['hasNumber', 'hasText', 'hasBoolean', 'isEmpty'] as const)
        : (['hasNumber', 'hasText', 'hasBoolean', 'isEmpty', 'gt', 'and', 'or', 'not'] as const),
    )
    switch (op) {
      case 'hasNumber':
        return { op, list: pick(['json', 'parent'] as const), needle: pick(['value', 'value', 2]) }
      case 'hasText':
        return { op, needle: pick(['key', 'fullkey', 'text']) }
      case 'hasBoolean':
        return { op, needle: pick(['atom', 'atom', true]) }
      case 'isEmpty':
        return { op, list: pick(lists) }
      case 'gt':
        return { op, left: int(2), right: pick<Int>([{ op: 'lit', value: 0 }, int(1)]) }
      case 'and':
      case 'or':
        return { op, left: bool(depth - 1), right: bool(depth - 1) }
      case 'not':
        return { op, of: bool(depth - 1) }
    }
  }

  interface Columns<E> {
    readonly value: Expr.Expr<E, number | null>
    readonly key: Expr.Expr<E, string | null>
    readonly atom: Expr.Expr<E, boolean | null>
    readonly fullkey: Expr.Expr<E, string | null>
    readonly json: Expr.Expr<E, ReadonlyArray<number | null> | null>
    readonly parent: Expr.Expr<E, ReadonlyArray<number | null> | null>
    readonly path: Expr.Expr<E, ReadonlyArray<string | null> | null>
    readonly type: Expr.Expr<E, ReadonlyArray<boolean | null> | null>
    readonly grid: Expr.Expr<E, ReadonlyArray<ReadonlyArray<number | null>> | null>
    readonly day: Expr.Expr<E, number | null>
    readonly months: Expr.Expr<E, number | null>
  }
  const buildInt = <E>(term: Int, $: Columns<E>): Expr.Expr<E, number | null> => {
    switch (term.op) {
      case 'day':
        return $.day
      case 'months':
        return $.months
      case 'lit':
        return Expr.lit(term.value)
      case 'count':
        return Arr.count($[term.list])
      case 'startOfMonth':
        return Time.startOfMonth(buildInt(term.of, $))
      case 'addMonths':
        return Time.addMonths(buildInt(term.left, $), buildInt(term.right, $))
      case 'addDays':
        return Time.addDays(buildInt(term.left, $), buildInt(term.right, $))
      case 'daysBetween':
        return Time.daysBetween(buildInt(term.left, $), buildInt(term.right, $))
    }
  }
  const buildBool = <E>(term: Bool, $: Columns<E>): Expr.Expr<E, boolean | null> => {
    switch (term.op) {
      case 'hasNumber':
        return Arr.has($[term.list], term.needle === 'value' ? $.value : term.needle)
      case 'hasText':
        return Arr.has(
          $.path,
          term.needle === 'key' ? $.key : term.needle === 'fullkey' ? $.fullkey : term.needle,
        )
      case 'hasBoolean':
        return Arr.has($.type, term.needle === 'atom' ? $.atom : term.needle)
      case 'isEmpty':
        return Arr.isEmpty($[term.list])
      case 'gt':
        return Ord.gt(buildInt(term.left, $), buildInt(term.right, $))
      case 'and':
        return Bool.and(buildBool(term.left, $), buildBool(term.right, $))
      case 'or':
        return Bool.or(buildBool(term.left, $), buildBool(term.right, $))
      case 'not':
        return Bool.not(buildBool(term.of, $))
    }
  }
  const ints = Array.from({ length: 30 }, () => int(3))
  const bools = Array.from({ length: 30 }, () => bool(2))
  const { state: s } = Path.forEnv({ state: Sweep })
  type X<A> = Expr.Expr<{ readonly state: Sweep }, A>
  const selectedTerms: ReadonlyArray<X<unknown>> = [
    ...ints.map(term => buildInt(term, s)),
    ...bools.map(term => buildBool(term, s)),
  ]
  // A step writes an int term where a bool term holds; half have no guard.
  const transitions = ints.map((term, index) =>
    Transition.make({
      state: Sweep,
      input: Schema.Struct({}),
      when: ({ state }) => (index % 2 === 0 ? Expr.lit(true) : buildBool(bools[index]!, state)),
      apply: ({ state }) => [Transition.set(state.r, buildInt(term, state))],
    }),
  )
  const aggregatesOf = (term: Int) => ({
    min: Rows.min(Sweep, $ => buildInt(term, $)),
    max: Rows.max(Sweep, $ => buildInt(term, $)),
    count: Rows.count(Sweep, $ => Ord.gt(buildInt(term, $), 0)),
  })
  const folds = ['min', 'max', 'count'] as const

  const pgSweep = pgTable('sweep', {
    id: pgText('id').primaryKey(),
    grp: pgText('grp'),
    value: bigint('value', { mode: 'number' }),
    key: pgText('key'),
    atom: boolean('atom'),
    fullkey: pgText('fullkey'),
    json: bigint('json', { mode: 'number' }).array(),
    parent: bigint('parent', { mode: 'number' }).array(),
    path: pgText('path').array(),
    type: boolean('type').array(),
    grid: bigint('grid', { mode: 'number' }).array(),
    day: bigint('day', { mode: 'number' }),
    months: bigint('months', { mode: 'number' }),
    r: bigint('r', { mode: 'number' }),
  })
  const sqliteSweep = sqliteTable('sweep', {
    id: sqliteText('id').primaryKey(),
    grp: sqliteText('grp'),
    value: integer('value'),
    key: sqliteText('key'),
    atom: integer('atom'),
    fullkey: sqliteText('fullkey'),
    json: sqliteText('json'),
    parent: sqliteText('parent'),
    path: sqliteText('path'),
    type: sqliteText('type'),
    grid: sqliteText('grid'),
    day: integer('day'),
    months: integer('months'),
    r: integer('r'),
  })
  const sweepColumns: ReadonlyArray<readonly [keyof Sweep, postgres: string, sqlite: string]> = [
    ['id', 'TEXT PRIMARY KEY', 'TEXT PRIMARY KEY'],
    ['grp', 'TEXT', 'TEXT'],
    ['value', 'BIGINT', 'INTEGER'],
    ['key', 'TEXT', 'TEXT'],
    ['atom', 'BOOLEAN', 'INTEGER'],
    ['fullkey', 'TEXT', 'TEXT'],
    ['json', 'BIGINT[]', 'TEXT'],
    ['parent', 'BIGINT[]', 'TEXT'],
    ['path', 'TEXT[]', 'TEXT'],
    ['type', 'BOOLEAN[]', 'TEXT'],
    ['grid', 'BIGINT[][]', 'TEXT'],
    ['day', 'BIGINT', 'INTEGER'],
    ['months', 'BIGINT', 'INTEGER'],
    ['r', 'BIGINT', 'INTEGER'],
  ]

  let pg: PGlite
  let db: DatabaseSync
  const sqliteParameter = (value: unknown): SQLInputValue => {
    if (typeof value === 'boolean') return value ? 1 : 0
    if (typeof value === 'object' && value !== null) return JSON.stringify(value)
    if (value === null || typeof value === 'number' || typeof value === 'string') return value
    throw new Error(`SQLite is bound ${typeof value}`)
  }
  const all = async (
    dialect: Sql.SqlDialect,
    text: string,
    params: ReadonlyArray<unknown>,
  ): Promise<ReadonlyArray<Record<string, unknown>>> =>
    dialect === 'postgres'
      ? (await pg.query<Record<string, unknown>>(text, [...params])).rows
      : db.prepare(text).all(...params.map(sqliteParameter))
  beforeAll(async () => {
    pg = await PGlite.create()
    db = new DatabaseSync(':memory:')
    const create = (type: (column: (typeof sweepColumns)[number]) => string) =>
      `CREATE TABLE "sweep" (${sweepColumns.map(column => `"${column[0]}" ${type(column)}`).join(', ')})`
    await pg.exec(create(([, postgres]) => postgres))
    db.exec(create(([, , sqlite]) => sqlite))
  }, 60_000)
  afterAll(async () => {
    await pg.close()
    db.close()
  })
  const reset = async (dialect: Sql.SqlDialect) => {
    await all(dialect, `DELETE FROM "sweep"`, [])
    for (const each of sweepRows) {
      const values = sweepColumns.map(([name]) => each[name])
      await all(
        dialect,
        `INSERT INTO "sweep" VALUES (${values.map((_, index) => (dialect === 'postgres' ? `$${index + 1}` : '?')).join(', ')})`,
        values,
      )
    }
  }
  /** A selected value as evaluation's `like` reads: SQLite's 1 and 0 as booleans where it is one. */
  const read = (value: unknown, like: unknown) =>
    typeof like === 'boolean' && (value === 1 || value === 0)
      ? value === 1
      : typeof value === 'bigint' || typeof value === 'number'
        ? Number(value) + 0
        : value

  const sqlDialects = ['postgres', 'sqlite'] as const
  const selectCases = sqlDialects.flatMap(dialect =>
    selectedTerms.map((_, index) => [dialect, index] as const),
  )
  it.each(selectCases)('%s, selected term %i', async (dialect, index) => {
    const expr = selectedTerms[index]!
    const lowered = Sql.toValue(expr, { dialect, rowPrefix: s })
    if (Result.isFailure(lowered)) return
    await reset(dialect)
    const found = await all(
      dialect,
      `SELECT ${lowered.success.text} AS "v" FROM "sweep" ORDER BY "id"`,
      lowered.success.params,
    )
    const expected = sweepRows.map(row => Result.getOrNull(Expr.evalResult(expr, { state: row })))
    expect(
      found.map((each, at) => read(each['v'], expected[at])),
      Expr.show(expr),
    ).toEqual(expected)
  })

  // Each predicate as a Drizzle filter: the rows it keeps are those evaluation holds it of, or
  // the database raises an error where evaluation refuses a row.
  const boolTerms = bools.map(term => buildBool(term, s))
  const whereCases = sqlDialects.flatMap(dialect =>
    boolTerms.map((_, index) => [dialect, index] as const),
  )
  it.each(whereCases)('%s, Drizzle.toWhere of predicate %i', async (dialect, index) => {
    const expr = boolTerms[index]!
    await reset(dialect)
    const query = (): Option.Option<() => Promise<ReadonlyArray<{ readonly id: string }>>> => {
      if (dialect === 'postgres') {
        return Option.map(
          Result.getSuccess(Drizzle.toWhere(expr, pgSweep, { rowPrefix: s })),
          where => async () =>
            drizzlePg({ client: pg })
              .select({ id: pgSweep.id })
              .from(pgSweep)
              .where(where)
              .orderBy(pgSweep.id),
        )
      }
      return Option.map(
        Result.getSuccess(Drizzle.toWhere(expr, sqliteSweep, { dialect, rowPrefix: s })),
        where => async () =>
          drizzleSqlite({ client: db })
            .select({ id: sqliteSweep.id })
            .from(sqliteSweep)
            .where(where)
            .orderBy(sqliteSweep.id),
      )
    }
    const run = query()
    if (Option.isNone(run)) return
    const outcomes = sweepRows.map(row => Expr.evalResult(expr, { state: row }))
    let found: ReadonlyArray<{ readonly id: string }>
    try {
      found = await run.value()
    } catch {
      expect(outcomes.some(Result.isFailure), Expr.show(expr)).toBe(true)
      return
    }
    expect(
      found.map(each => each.id),
      Expr.show(expr),
    ).toEqual(
      sweepRows.filter((_, at) => Result.getOrNull(outcomes[at]!) === true).map(row => row.id),
    )
  })

  const updateCases = sqlDialects.flatMap(dialect =>
    (['text', 'drizzle'] as const).flatMap(how =>
      transitions.map((_, index) => [dialect, how, index] as const),
    ),
  )
  it.each(updateCases)('%s, %s, step %i', async (dialect, how, index) => {
    const transition = transitions[index]!
    await reset(dialect)
    if (how === 'text') {
      const built = Sql.toUpdate('sweep', transition, {}, { dialect })
      if (Result.isFailure(built)) return
      await all(dialect, built.success.text, built.success.params)
    } else if (dialect === 'postgres') {
      const built = Drizzle.toUpdate(transition, {}, pgSweep)
      if (Result.isFailure(built)) return
      await drizzlePg({ client: pg })
        .update(pgSweep)
        .set(built.success.set)
        .where(built.success.where)
    } else {
      const built = Drizzle.toUpdate(transition, {}, sqliteSweep, { dialect })
      if (Result.isFailure(built)) return
      await drizzleSqlite({ client: db })
        .update(sqliteSweep)
        .set(built.success.set)
        .where(built.success.where)
    }
    const found = await all(dialect, `SELECT "r" FROM "sweep" ORDER BY "id"`, [])
    expect(found.map(each => read(each['r'], 0))).toEqual(
      sweepRows.map(row =>
        Result.match(Transition.run(transition, row, {}), {
          onSuccess: next => next.r,
          onFailure: () => row.r,
        }),
      ),
    )
  })

  const aggregateCases = sqlDialects.flatMap(dialect =>
    ints.map((_, index) => [dialect, index] as const),
  )
  it.each(aggregateCases)('%s, every aggregate of term %i, by group', async (dialect, index) => {
    const aggregates = aggregatesOf(ints[index]!)
    await reset(dialect)
    for (const fold of folds) {
      const lowered = RowsSql.toSql(aggregates[fold], { dialect })
      if (Result.isFailure(lowered)) continue
      const { value, refused } = lowered.success
      const flag = Option.getOrElse(refused, () => ({ text: 'FALSE', params: [] }))
      const found = await all(
        dialect,
        `SELECT "grp", ${value.text} AS "v", ${flag.text} AS "r" FROM "sweep" GROUP BY "grp" ORDER BY "grp"`,
        [...value.params, ...flag.params],
      )
      expect(
        found.map(each => ({
          group: each['grp'],
          value: read(each['v'], 0),
          refused: read(each['r'], true),
        })),
        fold,
      ).toEqual(
        groups.map(group => {
          try {
            const answer = aggregates[fold].evaluate(sweepRows.filter(each => each.grp === group))
            return {
              group,
              value: Option.isOption(answer) ? Option.getOrNull(answer) : answer,
              refused: false,
            }
          } catch {
            return { group, value: null, refused: true }
          }
        }),
      )
    }
  })

  /**
   * Row 78's shapes this sweep draws: columns named as json_each names its
   * own, a list of lists (rectangular, as Postgres stores one; the ragged and
   * empty inner lists of the table it cannot hold), and days and months at the
   * calendar's ends: over the selected terms, and over the predicates
   * `Drizzle.toWhere` lowers. The other shapes are `sql-shapes.test.ts`'s.
   */
  it("draws row 78's shapes into the terms and the rows they read", () => {
    const names: ReadonlyArray<string> = shapes.targetColumn.names
    const days: ReadonlyArray<number> = shapes.calendarEnds.days
    const months: ReadonlyArray<number> = shapes.calendarEnds.months
    const counted = (terms: ReadonlyArray<X<unknown>>) => {
      const drawn = shapeCounts([shapes.targetColumn, shapes.listOfLists, shapes.calendarEnds])
      for (const expr of terms) {
        const read = fieldsRead(expr.node)
        for (const row of sweepRows) {
          if (read.some(field => names.includes(field))) drawn.drew(shapes.targetColumn)
          if (read.includes('grid') && row.grid !== null && row.grid.length > 0) {
            drawn.drew(shapes.listOfLists)
          }
          if (
            (read.includes('day') && row.day !== null && days.includes(row.day)) ||
            (read.includes('months') && row.months !== null && months.includes(row.months))
          ) {
            drawn.drew(shapes.calendarEnds)
          }
        }
      }
      return drawn
    }
    const selectedDrawn = counted(selectedTerms)
    expect(selectedDrawn.missing(), JSON.stringify(selectedDrawn.report())).toEqual([])
    const filtered = counted(
      boolTerms.filter(expr =>
        Result.isSuccess(Drizzle.toWhere(expr, sqliteSweep, { dialect: 'sqlite', rowPrefix: s })),
      ),
    )
    expect(filtered.missing(), JSON.stringify(filtered.report())).toEqual([])
  })

  it('lowers most terms, and generates refused, null and answered ones of each kind', () => {
    for (const dialect of sqlDialects) {
      // List membership has no refusal test, so `and` and `or` over it are not lowered.
      const lowered = selectedTerms.filter(expr =>
        Result.isSuccess(Sql.toValue(expr, { dialect, rowPrefix: s })),
      )
      // Postgres refuses the terms that count a list of lists.
      expect(lowered.length, dialect).toBeGreaterThanOrEqual(dialect === 'postgres' ? 40 : 45)
      const steps = transitions.filter(transition =>
        Result.isSuccess(Sql.toUpdate('sweep', transition, {}, { dialect })),
      )
      expect(steps.length, dialect).toBeGreaterThanOrEqual(20)
    }
    const outcomes = (terms: ReadonlyArray<X<unknown>>) =>
      terms.flatMap(expr =>
        sweepRows.map(row =>
          Result.match(Expr.evalResult(expr, { state: row }), {
            onSuccess: answer => (answer === null ? 'null' : typeof answer),
            onFailure: () => 'refused',
          }),
        ),
      )
    const intOutcomes = outcomes(selectedTerms.slice(0, ints.length))
    const boolOutcomes = outcomes(selectedTerms.slice(ints.length))
    for (const outcome of ['null', 'number', 'refused']) {
      expect(intOutcomes.filter(each => each === outcome).length, outcome).toBeGreaterThan(30)
    }
    for (const outcome of ['null', 'boolean']) {
      expect(boolOutcomes.filter(each => each === outcome).length, outcome).toBeGreaterThan(30)
    }
    // Each month operation is refused at both ends of the calendar.
    const refusedAt = (expr: X<number | null>, days: ReadonlyArray<number>) =>
      sweepRows.some(
        row =>
          row.day !== null &&
          days.includes(row.day) &&
          Result.isFailure(Expr.evalResult(expr, { state: row })),
      )
    expect(refusedAt(Time.startOfMonth(s.day), [FIRST - 1])).toBe(true)
    expect(refusedAt(Time.startOfMonth(s.day), [LAST + 1, MAX])).toBe(true)
    expect(refusedAt(Time.addMonths(s.day, s.months), [FIRST, FIRST + 1])).toBe(true)
    expect(refusedAt(Time.addMonths(s.day, s.months), [LAST, LAST - 1, LAST - 31])).toBe(true)
    // A list of lists is counted on SQLite and refused on Postgres, which drops its empty lists.
    for (const expr of [Arr.count(s.grid), Arr.isEmpty(s.grid)]) {
      expect(
        Result.isSuccess(Sql.toValue(expr, { dialect: 'sqlite', rowPrefix: s })),
        'sqlite',
      ).toBe(true)
      expect(
        Result.isFailure(Sql.toValue(expr, { dialect: 'postgres', rowPrefix: s })),
        'postgres',
      ).toBe(true)
    }
    expect(
      sweepRows.some(
        row => row.grid !== null && row.grid.length === 2 && row.grid[0]!.length === 0,
      ),
    ).toBe(true)
    // Lists whose cells outnumber them, and needles json_each's columns answer otherwise.
    expect(sweepRows.some(row => row.grid !== null && row.grid.length === 2)).toBe(true)
    expect(
      sweepRows.some(
        row =>
          row.value !== null &&
          row.json !== null &&
          row.json.length > 0 &&
          !row.json.includes(row.value),
      ),
    ).toBe(true)
  })
})

it('holds owners of every kind, so an agreement is not an agreement over nothing', () => {
  const counts = owners.map(id => lines.filter(line => line.owner === id).length)
  expect(counts.some(count => count === 0)).toBe(true)
  expect(counts.some(count => count >= 3)).toBe(true)
  const flat = Object.entries(predicates)
    .filter(([, predicate]) => {
      const count = held(predicate).length
      return count === 0 || count === owners.length
    })
    .map(([name]) => name)
  expect(flat).toEqual([])
})
