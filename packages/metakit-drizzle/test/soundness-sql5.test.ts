/**
 * Soundness regressions and seeded generated agreement tests for H1–H8 of the
 * fifth SQL and Drizzle soundness pass (2026-12-06). Each High is tested
 * against its reference (`Expr.evalResult`, `Expr.holds`, or `Transition.step`)
 * on SQLite (`node:sqlite`) and Postgres (`@electric-sql/pglite`), through both
 * `@doeixd/metakit/sql` and `@doeixd/metakit-drizzle`.
 * `pnpm mutate packages/metakit-drizzle/test/soundness-sql5.mutations.ts`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import {
  bigint as pgBigint,
  boolean as pgBool,
  doublePrecision as pgDouble,
  integer as pgInt,
  pgTable,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import {
  integer as sqInt,
  real as sqReal,
  sqliteTable,
  text as sqText,
} from 'drizzle-orm/sqlite-core'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Num,
  Opt,
  Ord,
  Path,
  Rec,
  Sets,
  Str,
  Time,
  Transition,
} from '@doeixd/metakit'
import * as Domain from '@doeixd/metakit/domain'
import * as Drizzle from '../src/index.js'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const MAX_SAFE = Number.MAX_SAFE_INTEGER

let pg: PGlite
let lite: DatabaseSync

beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
}, 60_000)

afterAll(async () => {
  await pg?.close()
  lite?.close()
})

const runSqliteParams = (params: ReadonlyArray<Sql.SqlParam<'sqlite'>>): Array<SQLInputValue> => [
  ...params,
]

describe('H1: Eq.among with null-only non-empty candidates enforces sameKind', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    tags: Schema.Array(Schema.String),
    nums: Schema.Array(Schema.Number),
    s: Schema.String,
    n: Schema.Int,
  })
  type RowType = typeof Row.Type
  const P = Path.forEnv({ row: Row }).row
  const U = Path.of<{ readonly row: { readonly id: string; readonly s: string } }>().row

  const sqTbl = sqliteTable('r5_h1', {
    id: sqText('id').primaryKey(),
    tags: sqText('tags'),
    nums: sqText('nums'),
    s: sqText('s'),
    n: sqInt('n'),
  })
  const pgTbl = pgTable('r5_h1', {
    id: pgText('id').primaryKey(),
    tags: pgText('tags').array(),
    nums: pgDouble('nums').array(),
    s: pgText('s'),
    n: pgInt('n'),
  })

  it('refuses array and untyped needles in Eq.among(x, [null]) on both dialects and agrees for typed scalars', async () => {
    lite.exec(`
      DROP TABLE IF EXISTS "r5_h1";
      CREATE TABLE "r5_h1" ("id" TEXT PRIMARY KEY, "tags" TEXT, "nums" TEXT, "s" TEXT, "n" INTEGER);
    `)
    lite
      .prepare(`INSERT INTO "r5_h1" VALUES (?, ?, ?, ?, ?)`)
      .run('r_nul', JSON.stringify(['a\u0000b']), '[1]', 'a\u0000b', 1)
    lite
      .prepare(`INSERT INTO "r5_h1" VALUES (?, ?, ?, ?, ?)`)
      .run('r_ok', JSON.stringify(['ok']), '[1]', 'ok', 2)

    await pg.exec(`
      DROP TABLE IF EXISTS "r5_h1";
      CREATE TABLE "r5_h1" ("id" TEXT PRIMARY KEY, "tags" TEXT[], "nums" DOUBLE PRECISION[], "s" TEXT, "n" INTEGER);
      INSERT INTO "r5_h1" VALUES
        ('r_nan', ARRAY['ok'], ARRAY['NaN'::float8], 'ok', 1),
        ('r_ok', ARRAY['ok'], ARRAY[1.0], 'ok', 2);
    `)

    const amongNull = (needle: Node.Node) =>
      Opt.isNone(
        Expr.fromNode<{ readonly row: RowType }, boolean | null>(
          Node.Call({ op: Eq.amongOp, args: [needle, Node.Lit({ value: [null] })] }),
        ),
      )

    const eTags = amongNull(Path.nodeOf(P.tags))
    const eNums = amongNull(Path.nodeOf(P.nums))
    const eUntyped = amongNull(Path.nodeOf(U.s))

    expect(
      Result.isFailure(
        Expr.evalResult(eTags, {
          row: { id: 'r_nul', tags: ['a\u0000b'], nums: [1], s: 'ok', n: 1 },
        }),
      ),
    ).toBe(true)
    expect(
      Result.isFailure(
        Expr.evalResult(eNums, {
          row: { id: 'r_nan', tags: ['ok'], nums: [Number.NaN], s: 'ok', n: 1 },
        }),
      ),
    ).toBe(true)

    for (const dialect of ['sqlite', 'postgres'] as const) {
      for (const [label, expr] of [
        ['P.tags', eTags],
        ['P.nums', eNums],
        ['U.s', eUntyped],
      ] as const) {
        expect(
          Result.isFailure(Sql.toWhere(expr, { dialect })),
          `Sql.toWhere ${label} ${dialect}`,
        ).toBe(true)
        expect(
          Result.isFailure(Sql.toValue(expr, { dialect })),
          `Sql.toValue ${label} ${dialect}`,
        ).toBe(true)
        expect(
          Result.isFailure(
            Drizzle.toWhere(expr, dialect === 'sqlite' ? sqTbl : pgTbl, { dialect }),
          ),
          `Drizzle.toWhere ${label} ${dialect}`,
        ).toBe(true)
      }
    }

    // Typed scalar paths still lower and match Expr.evalResult on both dialects
    const eTypedStr = amongNull(Path.nodeOf(P.s))
    const sqW = Result.getOrThrow(Sql.toWhere(eTypedStr, { dialect: 'sqlite' }))
    const sqIds = lite
      .prepare(`SELECT "id" FROM "r5_h1" WHERE ${sqW.text} ORDER BY "id"`)
      .all(...runSqliteParams(sqW.params))
      .map(r => String(r['id']))
    expect(sqIds).toEqual(['r_ok'])

    const pgW = Result.getOrThrow(Sql.toWhere(eTypedStr, { dialect: 'postgres' }))
    const pgIds = (
      await pg.query<{ id: string }>(`SELECT "id" FROM "r5_h1" WHERE ${pgW.text} ORDER BY "id"`, [
        ...pgW.params,
      ])
    ).rows.map(r => r.id)
    expect(pgIds).toEqual(['r_nan', 'r_ok'])
  })
})

describe('H2: Match with empty cases enforces text domain on its subject', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    tags: Schema.Array(Schema.String),
    tagSet: Sets.of(Schema.String),
    s: Schema.String,
  })
  type RowType = typeof Row.Type
  const P = Path.forEnv({ row: Row }).row
  const U = Path.of<{ readonly row: { readonly id: string; readonly s: string } }>().row

  const sqTbl = sqliteTable('r5_h2', {
    id: sqText('id').primaryKey(),
    tags: sqText('tags'),
    tagSet: sqText('tagSet'),
    s: sqText('s'),
  })
  const pgTbl = pgTable('r5_h2', {
    id: pgText('id').primaryKey(),
    tags: pgText('tags').array(),
    tagSet: pgText('tagSet').array(),
    s: pgText('s'),
  })

  it('refuses array, set, and untyped subjects in empty-case Match on both dialects while keeping typed string subjects', () => {
    const emptyMatch = (on: Node.Node) =>
      Expr.fromNode<{ readonly row: RowType }, boolean>(
        Node.Match({ on, cases: [], otherwise: Option.some(Node.Lit({ value: true })) }),
      )

    const eTags = emptyMatch(Path.nodeOf(P.tags))
    const eSet = emptyMatch(Path.nodeOf(P.tagSet))
    const eUntyped = emptyMatch(Path.nodeOf(U.s))

    expect(
      Result.isFailure(
        Expr.evalResult(eTags, {
          row: { id: 'r_nul', tags: ['a\u0000b'], tagSet: new Set(['a\u0000b']), s: 'ok' },
        }),
      ),
    ).toBe(true)

    for (const dialect of ['sqlite', 'postgres'] as const) {
      for (const [label, expr] of [
        ['Array(String)', eTags],
        ['Sets.of(String)', eSet],
        ['untyped path', eUntyped],
      ] as const) {
        expect(
          Result.isFailure(Sql.toWhere(expr, { dialect })),
          `Sql.toWhere ${label} ${dialect}`,
        ).toBe(true)
        expect(
          Result.isFailure(Sql.toValue(expr, { dialect })),
          `Sql.toValue ${label} ${dialect}`,
        ).toBe(true)
        expect(
          Result.isFailure(
            Drizzle.toWhere(expr, dialect === 'sqlite' ? sqTbl : pgTbl, { dialect }),
          ),
          `Drizzle.toWhere ${label} ${dialect}`,
        ).toBe(true)
      }
    }

    // Typed string subject with empty cases still lowers and screens NUL on SQLite
    lite.exec(`
      DROP TABLE IF EXISTS "r5_h2";
      CREATE TABLE "r5_h2" ("id" TEXT PRIMARY KEY, "tags" TEXT, "tagSet" TEXT, "s" TEXT);
    `)
    lite.prepare(`INSERT INTO "r5_h2" VALUES (?, ?, ?, ?)`).run('r_nul', '[]', '[]', 'a\u0000b')
    lite.prepare(`INSERT INTO "r5_h2" VALUES (?, ?, ?, ?)`).run('r_ok', '[]', '[]', 'ok')

    const eStr = emptyMatch(Path.nodeOf(P.s))
    const sqW = Result.getOrThrow(Sql.toWhere(eStr, { dialect: 'sqlite' }))
    const sqIds = lite
      .prepare(`SELECT "id" FROM "r5_h2" WHERE ${sqW.text} ORDER BY "id"`)
      .all(...runSqliteParams(sqW.params))
      .map(r => String(r['id']))
    expect(sqIds).toEqual(['r_ok'])
  })
})

describe('H3: Fn contract guards using allowNull type literal targets on Postgres', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    n: Schema.Int,
    s: Schema.NullOr(Domain.Text.schema),
  })
  const P = Path.forEnv({ row: Row }).row
  const pgTbl = pgTable('r5_h3', {
    id: pgText('id').primaryKey(),
    n: pgInt('n').notNull(),
    s: pgText('s'),
  })

  it('executes allowNull Fn guards with string, int, and null literal targets on Postgres', async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "r5_h3";
      CREATE TABLE "r5_h3" ("id" TEXT PRIMARY KEY, "n" INTEGER NOT NULL, "s" TEXT);
      INSERT INTO "r5_h3" VALUES ('r1', 10, 'hi'), ('r2', -5, NULL);
    `)
    const orm = drizzlePg({ client: pg })
    const rows = [
      { id: 'r1', n: 10, s: 'hi' as string | null },
      { id: 'r2', n: -5, s: null as string | null },
    ]

    const idStr = Fn.make({ s: Domain.Text.schema, n: Schema.Int }, ({ s }) => s).where(
      ({ s, n }) => Expr.when(Opt.isNone(s), { then: true, else: Ord.gt(n, 0) }),
    )
    const idNullStr = Fn.make(
      { s: Schema.NullOr(Schema.String), n: Schema.Int },
      ({ s }) => s,
    ).where(({ s, n }) => Expr.when(Opt.isNone(s), { then: true, else: Ord.gt(n, 0) }))

    for (const [label, vExpr] of [
      ['string literal target (Text)', idStr({ s: Expr.lit('hello'), n: P.n })],
      ['string literal target (NullOr String)', idNullStr({ s: Expr.lit('hello'), n: P.n })],
      ['null literal target', idNullStr({ s: Expr.lit(null), n: P.n })],
      ['column target', idNullStr({ s: P.s, n: P.n })],
    ] as const) {
      const wExpr = Eq.is(vExpr, vExpr)
      const sqlV = Result.getOrThrow(Sql.toValue(vExpr, { dialect: 'postgres' }))
      const valRows = (
        await pg.query<{ id: string; v: string | null }>(
          `SELECT "id", (${sqlV.text}) AS "v" FROM "r5_h3" ORDER BY "id"`,
          [...sqlV.params],
        )
      ).rows
      for (let i = 0; i < rows.length; i++) {
        const ref = Expr.evalResult(vExpr, { row: rows[i]! })
        if (Result.isFailure(ref)) expect(valRows[i]!.v, `toValue ${label}`).toBeNull()
        else expect(valRows[i]!.v, `toValue ${label}`).toBe(ref.success)
      }

      const expectedIds = rows.filter(r => Expr.holds(wExpr, { row: r })).map(r => r.id)
      const sqlW = Result.getOrThrow(Sql.toWhere(wExpr, { dialect: 'postgres' }))
      const pgIds = (
        await pg.query<{ id: string }>(
          `SELECT "id" FROM "r5_h3" WHERE ${sqlW.text} ORDER BY "id"`,
          [...sqlW.params],
        )
      ).rows.map(r => r.id)
      expect(pgIds, `Sql.toWhere ${label}`).toEqual(expectedIds)

      const drzW = Result.getOrThrow(Drizzle.toWhere(wExpr, pgTbl, { dialect: 'postgres' }))
      const drIds = (await orm.select({ id: pgTbl.id }).from(pgTbl).where(drzW))
        .map(r => r.id)
        .sort()
      expect(drIds, `Drizzle.toWhere ${label}`).toEqual(expectedIds)
    }
  })
})

describe('H4: markArgument keeps Postgres array literal casts in foreign calls beside columns', () => {
  const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const P = Path.forEnv({ row: Row }).row
  const pgTbl = pgTable('r5_h4', {
    id: pgText('id').primaryKey(),
    n: pgInt('n').notNull(),
  })

  const AddIntLen = Operation.define({
    id: 'r5h4.addIntLen',
    args: [Schema.Int, Schema.Array(Schema.Int)],
    returns: Schema.Int,
  })
  const AddStrLen = Operation.define({
    id: 'r5h4.addStrLen',
    args: [Schema.Int, Schema.Array(Domain.Text.schema)],
    returns: Schema.Int,
  })
  const impls = Operation.implementations(
    'r5h4',
    Operation.implement(AddIntLen, (n, a) => n + a.length),
    Operation.implement(AddStrLen, (n, a) => n + a.length),
  )
  const lower = OperationSql.lowerings(
    OperationSql.lowering(AddIntLen, {
      postgres: (n, a) => OperationSql.piece`(${n} + COALESCE(array_length(${a}, 1), 0))`,
      sqlite: (n, a) => OperationSql.piece`(${n} + json_array_length(${a}))`,
    }),
    OperationSql.lowering(AddStrLen, {
      postgres: (n, a) => OperationSql.piece`(${n} + COALESCE(array_length(${a}, 1), 0))`,
      sqlite: (n, a) => OperationSql.piece`(${n} + json_array_length(${a}))`,
    }),
  )

  it('types int[], text[], and empty array literal foreign arguments on Postgres', async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "r5_h4";
      CREATE TABLE "r5_h4" ("id" TEXT PRIMARY KEY, "n" INTEGER NOT NULL);
      INSERT INTO "r5_h4" VALUES ('r1', 10);
    `)
    const orm = drizzlePg({ client: pg })
    const row = { id: 'r1', n: 10 }

    for (const [label, expr, target] of [
      ['int[] literal', AddIntLen(P.n, Expr.lit([1, 2])), 12],
      ['text[] literal', AddStrLen(P.n, Expr.lit(['a', 'b', 'c'])), 13],
      ['empty int[] literal', AddIntLen(P.n, Expr.lit([])), 10],
    ] as const) {
      const wExpr = Eq.equals(expr, target)
      expect(Result.getOrThrow(Expr.evalResult(expr, { row }, { foreign: impls }))).toBe(target)

      const sqlV = Result.getOrThrow(Sql.toValue(expr, { dialect: 'postgres', foreign: lower }))
      const gotV = (
        await pg.query<{ v: number }>(`SELECT (${sqlV.text}) AS "v" FROM "r5_h4"`, [...sqlV.params])
      ).rows[0]!.v
      expect(gotV, `Sql.toValue ${label}`).toBe(target)

      const sqlW = Result.getOrThrow(Sql.toWhere(wExpr, { dialect: 'postgres', foreign: lower }))
      const pgIds = (
        await pg.query<{ id: string }>(`SELECT "id" FROM "r5_h4" WHERE ${sqlW.text}`, [
          ...sqlW.params,
        ])
      ).rows.map(r => r.id)
      expect(pgIds, `Sql.toWhere ${label}`).toEqual(['r1'])

      const drzW = Result.getOrThrow(
        Drizzle.toWhere(wExpr, pgTbl, { dialect: 'postgres', foreign: lower }),
      )
      const drIds = (await orm.select({ id: pgTbl.id }).from(pgTbl).where(drzW)).map(r => r.id)
      expect(drIds, `Drizzle.toWhere ${label}`).toEqual(['r1'])
    }
  })
})

describe('H5: Foreign operations and Relation.reduce screen non-finite numbers and SQLite NUL results', () => {
  const Parent = Schema.Struct({ id: Schema.String, x: Schema.Number, s: Schema.String })
  const Child = Schema.Struct({
    id: Schema.String,
    pid: Schema.String,
    x: Schema.Number,
    s: Schema.String,
  })
  const rel = Relation.define({
    name: 'r5_h5',
    parent: Parent,
    child: Child,
    foreignKey: c => c.pid,
  })
  const P = Path.forEnv({ row: Parent }).row

  const EchoNum = Operation.define({
    id: 'r5h5.echoNum',
    args: [Schema.Number],
    returns: Schema.Number,
  })
  const EchoStr = Operation.define({
    id: 'r5h5.echoStr',
    args: [Schema.String],
    returns: Schema.String,
  })
  const SumNum = Operation.define({
    id: 'r5h5.sumNum',
    args: [Schema.Number, Schema.Number],
    returns: Schema.Number,
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  const JoinStr = Operation.define({
    id: 'r5h5.joinStr',
    args: [Schema.String, Schema.String],
    returns: Schema.String,
    claims: { commutative: true, associative: true, identity: { value: '', side: 'both' } },
  })

  const impls = Operation.implementations(
    'r5h5',
    Operation.implement(EchoNum, x => x),
    Operation.implement(EchoStr, s => s),
    Operation.implement(SumNum, (a, b) => a + b),
    Operation.implement(JoinStr, (a, b) => a + b),
  )
  const lower = OperationSql.lowerings(
    OperationSql.lowering(EchoNum, {
      postgres: x => OperationSql.piece`${x}`,
      sqlite: x => OperationSql.piece`${x}`,
    }),
    OperationSql.lowering(EchoStr, {
      postgres: s => OperationSql.piece`${s}`,
      sqlite: s => OperationSql.piece`${s}`,
    }),
    OperationSql.lowering(SumNum, {
      postgres: (a, b) => OperationSql.piece`(${a} + ${b})`,
      sqlite: (a, b) => OperationSql.piece`(${a} + ${b})`,
      aggregate: {
        postgres: x => OperationSql.piece`SUM(${x})`,
        sqlite: x => OperationSql.piece`SUM(${x})`,
      },
    }),
    OperationSql.lowering(JoinStr, {
      postgres: (a, b) => OperationSql.piece`(${a} || ${b})`,
      sqlite: (a, b) => OperationSql.piece`(${a} || ${b})`,
      aggregate: {
        postgres: x => OperationSql.piece`string_agg(${x}, '')`,
        sqlite: x => OperationSql.piece`group_concat(${x}, '')`,
      },
    }),
  )

  const pgP = pgTable('r5_h5_p', {
    id: pgText('id').primaryKey(),
    x: pgDouble('x'),
    s: pgText('s'),
  })
  const pgC = pgTable('r5_h5_c', {
    id: pgText('id').primaryKey(),
    pid: pgText('pid'),
    x: pgDouble('x'),
    s: pgText('s'),
  })
  const sqP = sqliteTable('r5_h5_p', {
    id: sqText('id').primaryKey(),
    x: sqReal('x'),
    s: sqText('s'),
  })
  const sqC = sqliteTable('r5_h5_c', {
    id: sqText('id').primaryKey(),
    pid: sqText('pid'),
    x: sqReal('x'),
    s: sqText('s'),
  })

  it('screens ±Infinity/NaN on Postgres & SQLite and top-level NUL on SQLite for foreign calls and Relation.reduce', async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "r5_h5_c";
      DROP TABLE IF EXISTS "r5_h5_p";
      CREATE TABLE "r5_h5_p" ("id" TEXT PRIMARY KEY, "x" DOUBLE PRECISION, "s" TEXT);
      CREATE TABLE "r5_h5_c" ("id" TEXT PRIMARY KEY, "pid" TEXT, "x" DOUBLE PRECISION, "s" TEXT);
      INSERT INTO "r5_h5_p" VALUES ('p_inf', 'Infinity'::float8, 'ok'), ('p_ninf', '-Infinity'::float8, 'ok'), ('p_ok', 5.0, 'ok');
      INSERT INTO "r5_h5_c" VALUES ('c1', 'p_inf', 'Infinity'::float8, 'ok'), ('c2', 'p_ninf', '-Infinity'::float8, 'ok'), ('c3', 'p_ok', 5.0, 'ok');
    `)
    lite.exec(`
      DROP TABLE IF EXISTS "r5_h5_c";
      DROP TABLE IF EXISTS "r5_h5_p";
      CREATE TABLE "r5_h5_p" ("id" TEXT PRIMARY KEY, "x" REAL, "s" TEXT);
      CREATE TABLE "r5_h5_c" ("id" TEXT PRIMARY KEY, "pid" TEXT, "x" REAL, "s" TEXT);
      INSERT INTO "r5_h5_p" VALUES
        ('p_inf', 9e999, 'a' || char(0) || 'b'),
        ('p_ninf', -9e999, 'ok'),
        ('p_ok', 5.0, 'ok');
      INSERT INTO "r5_h5_c" VALUES
        ('c1', 'p_inf', 9e999, 'a' || char(0) || 'b'),
        ('c2', 'p_ninf', -9e999, 'ok'),
        ('c3', 'p_ok', 5.0, 'ok');
    `)
    const pgDb = drizzlePg({ client: pg })
    const sqDb = drizzleSqlite({ client: lite })

    const eNum = Ord.gt(EchoNum(P.x), 0)
    const eNumLt = Ord.lt(EchoNum(P.x), 0)
    const eRedNum = Ord.gt(
      Relation.reduce(P, rel, SumNum, c => c.x),
      0,
    )
    const eRedNumLt = Ord.lt(
      Relation.reduce(P, rel, SumNum, c => c.x),
      0,
    )

    const envOf = (id: string, x: number, s: string) => ({
      row: Relation.withRows({ id, x, s }, rel, [{ id: 'c', pid: id, x, s }]),
    })
    const pgRows = [
      envOf('p_inf', Infinity, 'ok'),
      envOf('p_ninf', -Infinity, 'ok'),
      envOf('p_ok', 5, 'ok'),
    ]

    for (const [label, pred] of [
      ['Ord.gt(EchoNum, 0)', eNum],
      ['Ord.lt(EchoNum, 0)', eNumLt],
      ['Ord.gt(reduce SumNum, 0)', eRedNum],
      ['Ord.lt(reduce SumNum, 0)', eRedNumLt],
    ] as const) {
      const expected = pgRows
        .filter(e => Expr.holds(pred, e, { foreign: impls }))
        .map(e => e.row.id)

      const pgW = Result.getOrThrow(
        Sql.toWhere(pred, {
          dialect: 'postgres',
          table: 'r5_h5_p',
          relations: [[rel, { table: 'r5_h5_c', foreignKey: 'pid' }]],
          foreign: lower,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      const pgIds = (
        await pg.query<{ id: string }>(
          `SELECT "id" FROM "r5_h5_p" WHERE ${pgW.text} ORDER BY "id"`,
          [...pgW.params],
        )
      ).rows.map(r => r.id)
      expect(pgIds, `PG Sql.toWhere ${label}`).toEqual(expected)

      const pgDW = Result.getOrThrow(
        Drizzle.toWhere(pred, pgP, {
          dialect: 'postgres',
          relations: [[rel, { table: pgC, foreignKey: pgC.pid }]],
          foreign: lower,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      const pgDrIds = (await pgDb.select({ id: pgP.id }).from(pgP).where(pgDW))
        .map(r => r.id)
        .sort()
      expect(pgDrIds, `PG Drizzle.toWhere ${label}`).toEqual(expected)

      const sqW = Result.getOrThrow(
        Sql.toWhere(pred, {
          dialect: 'sqlite',
          table: 'r5_h5_p',
          relations: [[rel, { table: 'r5_h5_c', foreignKey: 'pid' }]],
          foreign: lower,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      const sqIds = lite
        .prepare(`SELECT "id" FROM "r5_h5_p" WHERE ${sqW.text} ORDER BY "id"`)
        .all(...runSqliteParams(sqW.params))
        .map(r => String(r['id']))
      expect(sqIds, `SQLite Sql.toWhere ${label}`).toEqual(expected)

      const sqDW = Result.getOrThrow(
        Drizzle.toWhere(pred, sqP, {
          dialect: 'sqlite',
          relations: [[rel, { table: sqC, foreignKey: sqC.pid }]],
          foreign: lower,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      const sqDrIds = sqDb
        .select({ id: sqP.id })
        .from(sqP)
        .where(sqDW)
        .all()
        .map(r => r.id)
        .sort()
      expect(sqDrIds, `SQLite Drizzle.toWhere ${label}`).toEqual(expected)
    }

    // Top-level SQLite Sql.toValue NUL screening for foreign op and Relation.reduce
    const sqEchoStr = Result.getOrThrow(
      Sql.toValue(EchoStr(P.s), { dialect: 'sqlite', foreign: lower }),
    )
    const echoVals = lite
      .prepare(`SELECT "id", (${sqEchoStr.text}) AS "v" FROM "r5_h5_p" ORDER BY "id"`)
      .all(...runSqliteParams(sqEchoStr.params))
      .map(r => [String(r['id']), r['v']] as const)
    expect(echoVals).toEqual([
      ['p_inf', null],
      ['p_ninf', 'ok'],
      ['p_ok', 'ok'],
    ])

    const sqRedStr = Result.getOrThrow(
      Sql.toValue(
        Relation.reduce(P, rel, JoinStr, c => c.s),
        {
          dialect: 'sqlite',
          table: 'r5_h5_p',
          relations: [[rel, { table: 'r5_h5_c', foreignKey: 'pid' }]],
          foreign: lower,
          rewritePolicy: Expr.RewritePolicy.trusted,
        },
      ),
    )
    const redVals = lite
      .prepare(`SELECT "id", (${sqRedStr.text}) AS "v" FROM "r5_h5_p" ORDER BY "id"`)
      .all(...runSqliteParams(sqRedStr.params))
      .map(r => [String(r['id']), r['v']] as const)
    expect(redVals).toEqual([
      ['p_inf', null],
      ['p_ninf', 'ok'],
      ['p_ok', 'ok'],
    ])
  })
})

describe('H6: Postgres -0.0 normalization covers foreign operation arguments and Relation.reduce inputs', () => {
  const Row = Schema.Struct({ id: Schema.String, f: Schema.Finite })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, f: Schema.Finite })
  const rel = Relation.define({
    name: 'r5_h6',
    parent: Row,
    child: Child,
    foreignKey: c => c.pid,
  })
  const P = Path.forEnv({ row: Row }).row
  const pgTbl = pgTable('r5_h6', {
    id: pgText('id').primaryKey(),
    f: pgDouble('f').notNull(),
  })

  const ShowNum = Operation.define({
    id: 'r5h6.showNum',
    args: [Schema.Finite],
    returns: Domain.Text.schema,
  })
  const NegFloat = Operation.define({
    id: 'r5h6.negFloat',
    args: [Schema.Finite],
    returns: Schema.Finite,
  })
  const SumFloat = Operation.define({
    id: 'r5h6.sumFloat',
    args: [Schema.Finite, Schema.Finite],
    returns: Schema.Finite,
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  const impls = Operation.implementations(
    'r5h6',
    Operation.implement(ShowNum, x => String(x)),
    Operation.implement(NegFloat, x => -x),
    Operation.implement(SumFloat, (a, b) => a + b),
  )
  const lower = OperationSql.lowerings(
    OperationSql.lowering(ShowNum, {
      postgres: x => OperationSql.piece`CAST(${x} AS text)`,
      sqlite: x =>
        OperationSql.piece`(CASE WHEN ${x} = CAST(${x} AS INTEGER) THEN CAST(CAST(${x} AS INTEGER) AS TEXT) ELSE CAST(${x} AS TEXT) END)`,
    }),
    OperationSql.lowering(NegFloat, {
      postgres: x => OperationSql.piece`(-${x})`,
      sqlite: x => OperationSql.piece`(-${x})`,
    }),
    OperationSql.lowering(SumFloat, {
      postgres: (a, b) => OperationSql.piece`(${a} + ${b})`,
      sqlite: (a, b) => OperationSql.piece`(${a} + ${b})`,
      aggregate: {
        postgres: x => OperationSql.piece`SUM(${x})`,
        sqlite: x => OperationSql.piece`SUM(${x})`,
      },
    }),
  )

  it('normalizes -0.0 before passing arguments to foreign ops and clears -0.0 in foreign/reduce results on Postgres', async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "r5_h6_c";
      DROP TABLE IF EXISTS "r5_h6";
      CREATE TABLE "r5_h6" ("id" TEXT PRIMARY KEY, "f" DOUBLE PRECISION NOT NULL);
      CREATE TABLE "r5_h6_c" ("id" TEXT PRIMARY KEY, "pid" TEXT NOT NULL, "f" DOUBLE PRECISION NOT NULL);
      INSERT INTO "r5_h6" VALUES ('r1', '-0.0'::float8), ('r2', 0.0);
      INSERT INTO "r5_h6_c" VALUES ('c1', 'r1', '-0.0'::float8), ('c2', 'r2', 0.0);
    `)
    const orm = drizzlePg({ client: pg })
    const env = { row: { id: 'r1', f: -0 } }

    expect(Result.getOrThrow(Expr.evalResult(ShowNum(P.f), env, { foreign: impls }))).toBe('0')

    const sqlV = Result.getOrThrow(
      Sql.toValue(ShowNum(P.f), { dialect: 'postgres', foreign: lower }),
    )
    const gotV = (
      await pg.query<{ id: string; v: string }>(
        `SELECT "id", (${sqlV.text}) AS "v" FROM "r5_h6" ORDER BY "id"`,
        [...sqlV.params],
      )
    ).rows
    expect(gotV).toEqual([
      { id: 'r1', v: '0' },
      { id: 'r2', v: '0' },
    ])

    const eqZero = Eq.equals(ShowNum(P.f), '0')
    const sqlW = Result.getOrThrow(Sql.toWhere(eqZero, { dialect: 'postgres', foreign: lower }))
    const pgIds = (
      await pg.query<{ id: string }>(`SELECT "id" FROM "r5_h6" WHERE ${sqlW.text} ORDER BY "id"`, [
        ...sqlW.params,
      ])
    ).rows.map(r => r.id)
    expect(pgIds).toEqual(['r1', 'r2'])

    const drzW = Result.getOrThrow(
      Drizzle.toWhere(eqZero, pgTbl, { dialect: 'postgres', foreign: lower }),
    )
    const drIds = (await orm.select({ id: pgTbl.id }).from(pgTbl).where(drzW)).map(r => r.id).sort()
    expect(drIds).toEqual(['r1', 'r2'])

    // Foreign op returning -0.0 (NegFloat(0.0)) and Relation.reduce summing -0.0 both normalize to +0
    const negV = Result.getOrThrow(
      Sql.toValue(NegFloat(P.f), { dialect: 'postgres', foreign: lower }),
    )
    const negRows = (
      await pg.query<{ id: string; v: number }>(
        `SELECT "id", (${negV.text}) AS "v" FROM "r5_h6" ORDER BY "id"`,
        [...negV.params],
      )
    ).rows
    for (const r of negRows) expect(Object.is(r.v, 0), `NegFloat ${r.id}`).toBe(true)

    const redV = Result.getOrThrow(
      Sql.toValue(
        Relation.reduce(P, rel, SumFloat, c => c.f),
        {
          dialect: 'postgres',
          table: 'r5_h6',
          relations: [[rel, { table: 'r5_h6_c', foreignKey: 'pid' }]],
          foreign: lower,
          rewritePolicy: Expr.RewritePolicy.trusted,
        },
      ),
    )
    const redRows = (
      await pg.query<{ id: string; v: number }>(
        `SELECT "id", (${redV.text}) AS "v" FROM "r5_h6" ORDER BY "id"`,
        [...redV.params],
      )
    ).rows
    for (const r of redRows) expect(Object.is(r.v, 0), `reduce SumFloat ${r.id}`).toBe(true)
  })
})

describe('H7: variantRefusal lowers allowed tags through literal() and enforces sameKind on tagWrite', () => {
  it('refuses union tags holding NUL instead of leaking raw NUL parameters to Postgres', () => {
    const BadA = Schema.Struct({ _tag: Schema.Literal('a\u0000b'), x: Schema.Int })
    const GoodB = Schema.Struct({ _tag: Schema.Literal('ok'), y: Schema.Int })
    const StateA = Schema.Struct({ id: Schema.String, u: Schema.Union([BadA, GoodB]) })
    type StateAType = typeof StateA.Type
    const pgTblA = pgTable('r5_h7a', {
      id: pgText('id').primaryKey(),
      u__tag: pgText('u__tag'),
      u_x: pgInt('u_x'),
      u_y: pgInt('u_y'),
    })
    const sqTblA = sqliteTable('r5_h7a', {
      id: sqText('id').primaryKey(),
      u__tag: sqText('u__tag'),
      u_x: sqInt('u_x'),
      u_y: sqInt('u_y'),
    })

    const tA = Transition.make({
      state: StateA,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => {
        const ux = Path.compose(
          state.u,
          Path.make<StateAType['u'], number>(['x'], Option.some(Schema.Int.ast)),
        )
        return [Transition.set(ux, 42)]
      },
    })

    for (const dialect of ['sqlite', 'postgres'] as const) {
      expect(
        Result.isFailure(Sql.toUpdate('r5_h7a', tA, {}, { dialect })),
        `Sql.toUpdate NUL tag ${dialect}`,
      ).toBe(true)
      expect(
        Result.isFailure(
          Drizzle.toUpdate(tA, {}, dialect === 'sqlite' ? sqTblA : pgTblA, { dialect }),
        ),
        `Drizzle.toUpdate NUL tag ${dialect}`,
      ).toBe(true)
    }
  })

  it('refuses mismatched-kind tagWrite instead of mutating SQLite rows or crashing Postgres', () => {
    const NumA = Schema.Struct({ _tag: Schema.Literal(1), a: Schema.Int })
    const NumB = Schema.Struct({ _tag: Schema.Literal(2), b: Schema.Int })
    const StateB = Schema.Struct({
      id: Schema.String,
      s: Schema.String,
      u: Schema.Union([NumA, NumB]),
    })
    type StateBType = typeof StateB.Type
    const pgTblB = pgTable('r5_h7b', {
      id: pgText('id').primaryKey(),
      s: pgText('s'),
      u__tag: pgInt('u__tag'),
      u_a: pgInt('u_a'),
      u_b: pgInt('u_b'),
    })
    const sqTblB = sqliteTable('r5_h7b', {
      id: sqText('id').primaryKey(),
      s: sqText('s'),
      u__tag: sqInt('u__tag'),
      u_a: sqInt('u_a'),
      u_b: sqInt('u_b'),
    })

    const tB = Transition.make({
      state: StateB,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => {
        const utag = Path.compose(state.u, Path.make<StateBType['u'], number>(['_tag']))
        return [
          Transition.set(
            utag,
            Expr.fromNode<{ readonly state: StateBType }, number>(Path.nodeOf(state.s)),
          ),
        ]
      },
    })

    const stepB = Transition.step(tB, { id: 'r1', s: '1', u: { _tag: 1, a: 10 } }, {})
    expect(Result.isFailure(stepB)).toBe(true)

    for (const dialect of ['sqlite', 'postgres'] as const) {
      const tagWrite = Sql.toUpdate('r5_h7b', tB, {}, { dialect })
      expect(Result.isFailure(tagWrite) && tagWrite.failure.message).toContain(
        'the write of u._tag: operands of different kinds',
      )
      expect(
        Result.isFailure(
          Drizzle.toUpdate(tB, {}, dialect === 'sqlite' ? sqTblB : pgTblB, { dialect }),
        ),
        `Drizzle.toUpdate mismatched tagWrite ${dialect}`,
      ).toBe(true)
    }
  })
})

describe('H8: Whole-struct writes reject unmapped Rec.make fields and empty structs', () => {
  it('refuses Rec.make writes with unmapped extra fields (direct and inside If arms)', () => {
    const Box = Schema.Struct({ a: Schema.Int, b: Schema.Int })
    const BoxExtra = Schema.Struct({ a: Schema.Int, b: Schema.Int, extra: Schema.Int })
    const State = Schema.Struct({
      id: Schema.String,
      flag: Schema.Boolean,
      big: Schema.Int,
      box: Schema.NullOr(Box),
    })
    type StateType = typeof State.Type
    const pgTbl = pgTable('r5_h8a', {
      id: pgText('id').primaryKey(),
      flag: pgBool('flag'),
      big: pgBigint('big', { mode: 'number' }),
      box_a: pgInt('box_a'),
      box_b: pgInt('box_b'),
    })
    const sqTbl = sqliteTable('r5_h8a', {
      id: sqText('id').primaryKey(),
      flag: sqInt('flag', { mode: 'boolean' }),
      big: sqInt('big'),
      box_a: sqInt('box_a'),
      box_b: sqInt('box_b'),
    })

    const tDirect = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [
        Transition.set(
          state.box,
          Expr.fromNode<{ readonly state: StateType }, typeof Box.Type | null>(
            Path.nodeOf(Rec.make(BoxExtra, { a: 1, b: 2, extra: Num.mul(state.big, state.big) })),
          ),
        ),
      ],
    })
    const tInIf = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [
        Transition.set(
          state.box,
          Expr.fromNode<{ readonly state: StateType }, typeof Box.Type | null>(
            Node.If({
              cond: Path.nodeOf(state.flag),
              then: Path.nodeOf(
                Rec.make(BoxExtra, { a: 1, b: 2, extra: Num.mul(state.big, state.big) }),
              ),
              otherwise: Path.nodeOf(Rec.make(Box, { a: 3, b: 4 })),
            }),
          ),
        ),
      ],
    })

    expect(
      Result.isFailure(
        Transition.step(tDirect, { id: 'r1', flag: true, big: MAX_SAFE, box: { a: 0, b: 0 } }, {}),
      ),
    ).toBe(true)

    for (const [label, tr] of [
      ['direct Rec.make extra field', tDirect],
      ['If-arm Rec.make extra field', tInIf],
    ] as const) {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        expect(
          Result.isFailure(Sql.toUpdate('r5_h8a', tr, {}, { dialect })),
          `Sql.toUpdate ${label} ${dialect}`,
        ).toBe(true)
        expect(
          Result.isFailure(
            Drizzle.toUpdate(tr, {}, dialect === 'sqlite' ? sqTbl : pgTbl, { dialect }),
          ),
          `Drizzle.toUpdate ${label} ${dialect}`,
        ).toBe(true)
      }
    }
  })

  it('refuses whole writes to empty structs and structs containing empty structs', () => {
    const StateEmpty = Schema.Struct({ id: Schema.String, empty: Schema.NullOr(Schema.Struct({})) })
    const tEmpty = Transition.make({
      state: StateEmpty,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.empty, null)],
    })

    const BoxWithEmpty = Schema.Struct({ a: Schema.Int, empty: Schema.Struct({}) })
    const StateNested = Schema.Struct({ id: Schema.String, box: BoxWithEmpty })
    const tNested = Transition.make({
      state: StateNested,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.replace(state.box, BoxWithEmpty, { a: 1, empty: {} })],
    })

    for (const dialect of ['sqlite', 'postgres'] as const) {
      const empty = Sql.toUpdate('r5_h8b', tEmpty, {}, { dialect })
      const nested = Sql.toUpdate('r5_h8b', tNested, {}, { dialect })
      expect(Result.isFailure(empty) && empty.failure.message).toContain(
        'the write of empty: an empty struct has no SQL column',
      )
      expect(Result.isFailure(nested) && nested.failure.message).toContain(
        'the write of box: an empty struct has no SQL column',
      )
    }
  })
})

describe('Seeded generated agreement sweep across every operator, foreign ops, aggregates, Match, Fn guards, and union tags', () => {
  const seeded = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const VarA = Schema.Struct({ _tag: Schema.Literal('A'), f: Schema.Finite, a: Schema.Int })
  const VarB = Schema.Struct({ _tag: Schema.Literal('B'), t: Domain.Text.schema, b: Schema.Int })
  const Parent = Schema.Struct({
    id: Schema.String,
    i: Schema.NullOr(Schema.Int),
    j: Schema.NullOr(Schema.Int),
    f: Schema.NullOr(Schema.Finite),
    x: Schema.NullOr(Schema.Number),
    s: Schema.NullOr(Schema.String),
    t: Schema.NullOr(Domain.Text.schema),
    flag: Schema.NullOr(Schema.Boolean),
    day: Schema.NullOr(Schema.Int),
    nums: Schema.NullOr(Schema.Array(Schema.Int)),
    tags: Schema.NullOr(Schema.Array(Schema.String)),
    tagSet: Sets.of(Schema.String),
    phase: Schema.Union([VarA, VarB]),
  })
  const Child = Schema.Struct({
    id: Schema.String,
    pid: Schema.String,
    n: Schema.NullOr(Schema.Int),
    f: Schema.NullOr(Schema.Finite),
    x: Schema.NullOr(Schema.Number),
    s: Schema.NullOr(Schema.String),
    flag: Schema.NullOr(Schema.Boolean),
  })
  type ParentRow = typeof Parent.Type
  type ChildRow = typeof Child.Type

  const rel = Relation.define({
    name: 'r5_seed',
    parent: Parent,
    child: Child,
    foreignKey: c => c.pid,
  })
  const P = Path.forEnv({ row: Parent }).row
  const U = Path.of<{
    readonly row: {
      readonly i: number | null
      readonly f: number | null
      readonly s: string | null
      readonly flag: boolean | null
    }
  }>().row

  // Union-variant paths: both typed (with AST) and untyped (without AST)
  const phaseTag = Path.compose(
    P.phase,
    Path.make<ParentRow['phase'], 'A' | 'B'>(
      ['_tag'],
      Option.some(Schema.Literals(['A', 'B']).ast),
    ),
  )
  const phaseFTyped = Path.compose(
    P.phase,
    Path.make<ParentRow['phase'], number | null>(
      ['f'],
      Option.some(Schema.NullOr(Schema.Finite).ast),
    ),
  )
  const phaseFUntyped = Path.compose(P.phase, Path.make<ParentRow['phase'], number | null>(['f']))
  const phaseSUntyped = Path.compose(P.phase, Path.make<ParentRow['phase'], string | null>(['t']))

  const EchoNum = Operation.define({
    id: 'r5seed.echoNum',
    args: [Schema.Number],
    returns: Schema.Number,
  })
  const ShowNum = Operation.define({
    id: 'r5seed.showNum',
    args: [Schema.Finite],
    returns: Domain.Text.schema,
  })
  const EchoStr = Operation.define({
    id: 'r5seed.echoStr',
    args: [Schema.String],
    returns: Schema.String,
  })
  const AddArrLen = Operation.define({
    id: 'r5seed.addArrLen',
    args: [Schema.Int, Schema.Array(Schema.Int)],
    returns: Schema.Finite,
  })
  const SumNum = Operation.define({
    id: 'r5seed.sumNum',
    args: [Schema.Number, Schema.Number],
    returns: Schema.Number,
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  const JoinStr = Operation.define({
    id: 'r5seed.joinStr',
    args: [Schema.String, Schema.String],
    returns: Schema.String,
    claims: { commutative: true, associative: true, identity: { value: '', side: 'both' } },
  })

  const impls = Operation.implementations(
    'r5seed',
    Operation.implement(EchoNum, x => x),
    Operation.implement(ShowNum, x => String(x)),
    Operation.implement(EchoStr, s => s),
    Operation.implement(AddArrLen, (n, arr) => n + arr.length),
    Operation.implement(SumNum, (a, b) => a + b),
    Operation.implement(JoinStr, (a, b) => a + b),
  )
  const lower = OperationSql.lowerings(
    OperationSql.lowering(EchoNum, {
      postgres: x => OperationSql.piece`${x}`,
      sqlite: x => OperationSql.piece`${x}`,
    }),
    OperationSql.lowering(ShowNum, {
      postgres: x => OperationSql.piece`CAST(${x} AS text)`,
      sqlite: x =>
        OperationSql.piece`(CASE WHEN ${x} = CAST(${x} AS INTEGER) THEN CAST(CAST(${x} AS INTEGER) AS TEXT) ELSE CAST(${x} AS TEXT) END)`,
    }),
    OperationSql.lowering(EchoStr, {
      postgres: s => OperationSql.piece`${s}`,
      sqlite: s => OperationSql.piece`${s}`,
    }),
    OperationSql.lowering(AddArrLen, {
      postgres: (n, a) => OperationSql.piece`(${n} + COALESCE(array_length(${a}, 1), 0))`,
      sqlite: (n, a) => OperationSql.piece`(${n} + json_array_length(${a}))`,
    }),
    OperationSql.lowering(SumNum, {
      postgres: (a, b) => OperationSql.piece`(${a} + ${b})`,
      sqlite: (a, b) => OperationSql.piece`(${a} + ${b})`,
      aggregate: {
        postgres: x => OperationSql.piece`SUM(${x})`,
        sqlite: x => OperationSql.piece`SUM(${x})`,
      },
    }),
    OperationSql.lowering(JoinStr, {
      postgres: (a, b) => OperationSql.piece`(${a} || ${b})`,
      sqlite: (a, b) => OperationSql.piece`(${a} || ${b})`,
      aggregate: {
        postgres: x => OperationSql.piece`string_agg(${x}, '')`,
        sqlite: x => OperationSql.piece`group_concat(${x}, '')`,
      },
    }),
  )

  const idGuardText = Fn.make({ s: Domain.Text.schema, n: Schema.Int }, ({ s }) => s).where(
    ({ s, n }) => Expr.when(Opt.isNone(s), { then: true, else: Ord.gt(n, 0) }),
  )
  const idGuardNull = Fn.make(
    { s: Schema.NullOr(Schema.String), n: Schema.NullOr(Schema.Int) },
    ({ s }) => s,
  ).where(({ s, n }) => Expr.when(Opt.isNone(s), { then: true, else: Ord.gt(n, 0) }))

  const pgP = pgTable('r5_seed_p', {
    id: pgText('id').primaryKey(),
    i: pgBigint('i', { mode: 'number' }),
    j: pgBigint('j', { mode: 'number' }),
    f: pgDouble('f'),
    x: pgDouble('x'),
    s: pgText('s'),
    t: pgText('t'),
    flag: pgBool('flag'),
    day: pgInt('day'),
    nums: pgInt('nums').array(),
    tags: pgText('tags').array(),
    tagSet: pgText('tagSet').array(),
    phase__tag: pgText('phase__tag').notNull(),
    phase_f: pgDouble('phase_f'),
    phase_a: pgInt('phase_a'),
    phase_t: pgText('phase_t'),
    phase_b: pgInt('phase_b'),
  })
  const pgC = pgTable('r5_seed_c', {
    id: pgText('id').primaryKey(),
    pid: pgText('pid').notNull(),
    n: pgBigint('n', { mode: 'number' }),
    f: pgDouble('f'),
    x: pgDouble('x'),
    s: pgText('s'),
    flag: pgBool('flag'),
  })
  const sqP = sqliteTable('r5_seed_p', {
    id: sqText('id').primaryKey(),
    i: sqInt('i'),
    j: sqInt('j'),
    f: sqReal('f'),
    x: sqReal('x'),
    s: sqText('s'),
    t: sqText('t'),
    flag: sqInt('flag', { mode: 'boolean' }),
    day: sqInt('day'),
    nums: sqText('nums'),
    tags: sqText('tags'),
    tagSet: sqText('tagSet'),
    phase__tag: sqText('phase__tag').notNull(),
    phase_f: sqReal('phase_f'),
    phase_a: sqInt('phase_a'),
    phase_t: sqText('phase_t'),
    phase_b: sqInt('phase_b'),
  })
  const sqC = sqliteTable('r5_seed_c', {
    id: sqText('id').primaryKey(),
    pid: sqText('pid').notNull(),
    n: sqInt('n'),
    f: sqReal('f'),
    x: sqReal('x'),
    s: sqText('s'),
    flag: sqInt('flag', { mode: 'boolean' }),
  })

  it('agrees with Expr.evalResult across 320+ seeded terms on both SQLite and Postgres', async () => {
    const pgRows: ReadonlyArray<{
      readonly row: ParentRow
      readonly kids: ReadonlyArray<ChildRow>
    }> = [
      {
        row: {
          id: 'r1',
          i: 5,
          j: 2,
          f: -0,
          x: 1.5,
          s: 'Alpha',
          t: 'Alpha',
          flag: true,
          day: 19000,
          nums: [1, 2],
          tags: ['a', 'b'],
          tagSet: new Set(['a']),
          phase: { _tag: 'A', f: -0, a: 10 },
        },
        kids: [
          { id: 'c1', pid: 'r1', n: 3, f: -0, x: 2.5, s: 'hi', flag: true },
          { id: 'c2', pid: 'r1', n: 4, f: 1, x: 3.5, s: 'lo', flag: false },
        ],
      },
      {
        row: {
          id: 'r2',
          i: -3,
          j: 0,
          f: 2.5,
          x: Infinity,
          s: ' alpha ',
          t: 'beta',
          flag: false,
          day: 0,
          nums: [],
          tags: ['Alpha'],
          tagSet: new Set(['ok']),
          phase: { _tag: 'B', t: 'Beta', b: 20 },
        },
        kids: [{ id: 'c3', pid: 'r2', n: 2, f: 2.5, x: Infinity, s: 'inf', flag: true }],
      },
      {
        row: {
          id: 'r3',
          i: MAX_SAFE,
          j: 3,
          f: 0,
          x: Number.NaN,
          s: '',
          t: '',
          flag: null,
          day: 3652058,
          nums: [5],
          tags: [],
          tagSet: new Set(),
          phase: { _tag: 'A', f: 3.5, a: -1 },
        },
        kids: [
          { id: 'c4', pid: 'r3', n: MAX_SAFE, f: 0, x: 1, s: 'big', flag: true },
          { id: 'c5', pid: 'r3', n: 1, f: 0, x: 1, s: 'one', flag: true },
        ],
      },
      {
        row: {
          id: 'r4',
          i: null,
          j: null,
          f: null,
          x: null,
          s: null,
          t: null,
          flag: false,
          day: null,
          nums: null,
          tags: null,
          tagSet: new Set(['z']),
          phase: { _tag: 'B', t: 'ok', b: 0 },
        },
        kids: [],
      },
      {
        row: {
          id: 'r5',
          i: 12,
          j: -4,
          f: -2.25,
          x: -Infinity,
          s: 'Zeta',
          t: 'Zeta',
          flag: true,
          day: -719162,
          nums: [-4, 12],
          tags: ['x', 'y'],
          tagSet: new Set(['x']),
          phase: { _tag: 'A', f: -0, a: 0 },
        },
        kids: [{ id: 'c6', pid: 'r5', n: null, f: null, x: -Infinity, s: null, flag: null }],
      },
    ]

    // SQLite rows replace NaN with a NUL-bearing text + NUL-in-array row (SQLite stores NUL, not NaN)
    const sqRows: ReadonlyArray<{
      readonly row: ParentRow
      readonly kids: ReadonlyArray<ChildRow>
    }> = pgRows.map(entry =>
      entry.row.id === 'r3'
        ? {
            row: {
              ...entry.row,
              x: 4.5,
              s: 'a\u0000b',
              tags: ['a\u0000b'],
              tagSet: new Set(['a\u0000b']),
            },
            kids: [
              { id: 'c4', pid: 'r3', n: MAX_SAFE, f: 0, x: 1, s: 'a\u0000b', flag: true },
              { id: 'c5', pid: 'r3', n: 1, f: 0, x: 1, s: 'one', flag: true },
            ],
          }
        : {
            ...entry,
            row: {
              ...entry.row,
              f: Object.is(entry.row.f, -0) ? 0 : entry.row.f,
              phase:
                entry.row.phase._tag === 'A'
                  ? {
                      ...entry.row.phase,
                      f: Object.is(entry.row.phase.f, -0) ? 0 : entry.row.phase.f,
                    }
                  : entry.row.phase,
            },
            kids: entry.kids.map(k => ({ ...k, f: Object.is(k.f, -0) ? 0 : k.f })),
          },
    )

    await pg.exec(`
      DROP TABLE IF EXISTS "r5_seed_c";
      DROP TABLE IF EXISTS "r5_seed_p";
      CREATE TABLE "r5_seed_p" (
        "id" TEXT PRIMARY KEY,
        "i" BIGINT, "j" BIGINT, "f" DOUBLE PRECISION, "x" DOUBLE PRECISION,
        "s" TEXT, "t" TEXT, "flag" BOOLEAN, "day" INTEGER,
        "nums" INTEGER[], "tags" TEXT[], "tagSet" TEXT[],
        "phase__tag" TEXT NOT NULL, "phase_f" DOUBLE PRECISION, "phase_a" INTEGER,
        "phase_t" TEXT, "phase_b" INTEGER
      );
      CREATE TABLE "r5_seed_c" (
        "id" TEXT PRIMARY KEY, "pid" TEXT NOT NULL,
        "n" BIGINT, "f" DOUBLE PRECISION, "x" DOUBLE PRECISION, "s" TEXT, "flag" BOOLEAN
      );
    `)
    for (const { row, kids } of pgRows) {
      const fLit = (v: number | null) =>
        v === null
          ? 'NULL'
          : Number.isNaN(v)
            ? "'NaN'::float8"
            : v === Infinity
              ? "'Infinity'::float8"
              : v === -Infinity
                ? "'-Infinity'::float8"
                : Object.is(v, -0)
                  ? "'-0.0'::float8"
                  : `${v}::float8`
      await pg.query(
        `INSERT INTO "r5_seed_p" VALUES ($1, $2, $3, ${fLit(row.f)}, ${fLit(row.x)}, $4, $5, $6, $7, $8, $9, $10, $11, ${fLit(row.phase._tag === 'A' ? row.phase.f : null)}, $12, $13, $14)`,
        [
          row.id,
          row.i,
          row.j,
          row.s,
          row.t,
          row.flag,
          row.day,
          row.nums,
          row.tags,
          [...row.tagSet],
          row.phase._tag,
          row.phase._tag === 'A' ? row.phase.a : null,
          row.phase._tag === 'B' ? row.phase.t : null,
          row.phase._tag === 'B' ? row.phase.b : null,
        ],
      )
      for (const k of kids) {
        await pg.query(
          `INSERT INTO "r5_seed_c" VALUES ($1, $2, $3, ${fLit(k.f)}, ${fLit(k.x)}, $4, $5)`,
          [k.id, k.pid, k.n, k.s, k.flag],
        )
      }
    }

    lite.exec(`
      DROP TABLE IF EXISTS "r5_seed_c";
      DROP TABLE IF EXISTS "r5_seed_p";
      CREATE TABLE "r5_seed_p" (
        "id" TEXT PRIMARY KEY,
        "i" INTEGER, "j" INTEGER, "f" REAL, "x" REAL,
        "s" TEXT COLLATE NOCASE, "t" TEXT COLLATE NOCASE, "flag" INTEGER, "day" INTEGER,
        "nums" TEXT, "tags" TEXT, "tagSet" TEXT,
        "phase__tag" TEXT COLLATE NOCASE NOT NULL, "phase_f" REAL, "phase_a" INTEGER,
        "phase_t" TEXT COLLATE NOCASE, "phase_b" INTEGER
      );
      CREATE TABLE "r5_seed_c" (
        "id" TEXT PRIMARY KEY, "pid" TEXT COLLATE NOCASE NOT NULL,
        "n" INTEGER, "f" REAL, "x" REAL, "s" TEXT COLLATE NOCASE, "flag" INTEGER
      );
    `)
    const insSqP = lite.prepare(
      `INSERT INTO "r5_seed_p" VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    const insSqC = lite.prepare(`INSERT INTO "r5_seed_c" VALUES (?, ?, ?, ?, ?, ?, ?)`)
    for (const { row, kids } of sqRows) {
      insSqP.run(
        row.id,
        row.i,
        row.j,
        row.f,
        row.x,
        row.s,
        row.t,
        row.flag === null ? null : row.flag ? 1 : 0,
        row.day,
        row.nums === null ? null : JSON.stringify(row.nums),
        row.tags === null ? null : JSON.stringify(row.tags),
        JSON.stringify([...row.tagSet]),
        row.phase._tag,
        row.phase._tag === 'A' ? row.phase.f : null,
        row.phase._tag === 'A' ? row.phase.a : null,
        row.phase._tag === 'B' ? row.phase.t : null,
        row.phase._tag === 'B' ? row.phase.b : null,
      )
      for (const k of kids) {
        insSqC.run(k.id, k.pid, k.n, k.f, k.x, k.s, k.flag === null ? null : k.flag ? 1 : 0)
      }
    }

    const pgOrm = drizzlePg({ client: pg })
    const sqOrm = drizzleSqlite({ client: lite })

    const rand = seeded(2026120755)
    const pick = <A>(xs: ReadonlyArray<A>): A => xs[Math.floor(rand() * xs.length)]!

    type AnyExpr = Expr.Expr<{ readonly row: ParentRow }, unknown>
    type BoolExpr = Expr.Expr<{ readonly row: ParentRow }, boolean | null>
    const wrap = (node: Node.Node): AnyExpr => Expr.fromNode(node)
    const wrapBool = (node: Node.Node): BoolExpr => Expr.fromNode(node)

    const intTerms: ReadonlyArray<Node.Node> = [
      Path.nodeOf(P.i),
      Path.nodeOf(P.j),
      Node.Lit({ value: 0 }),
      Node.Lit({ value: 2 }),
      Node.Lit({ value: -3 }),
      Node.Lit({ value: null }),
    ]
    const numTerms: ReadonlyArray<Node.Node> = [
      ...intTerms,
      Path.nodeOf(P.f),
      Path.nodeOf(P.x),
      Path.nodeOf(phaseFTyped),
      Path.nodeOf(phaseFUntyped),
      Path.nodeOf(U.f),
      Node.Lit({ value: 1.5 }),
      Path.nodeOf(EchoNum(P.x)),
      Path.nodeOf(AddArrLen(P.i, Expr.lit([1, 2]))),
      Path.nodeOf(AddArrLen(P.i, Expr.lit([]))),
      Path.nodeOf(Relation.count(P, rel)),
      Path.nodeOf(Relation.count(P, rel, c => Ord.gt(c.n, 0))),
      Path.nodeOf(Relation.sum(P, rel, c => c.n)),
      Path.nodeOf(Relation.min(P, rel, c => c.f)),
      Path.nodeOf(Relation.max(P, rel, c => c.x)),
      Path.nodeOf(Relation.reduce(P, rel, SumNum, c => c.x)),
    ]
    const strTerms: ReadonlyArray<Node.Node> = [
      Path.nodeOf(P.s),
      Path.nodeOf(P.t),
      Path.nodeOf(phaseTag),
      Path.nodeOf(phaseSUntyped),
      Path.nodeOf(U.s),
      Node.Lit({ value: 'Alpha' }),
      Node.Lit({ value: 'a' }),
      Node.Lit({ value: null }),
      Path.nodeOf(ShowNum(P.f)),
      Path.nodeOf(EchoStr(P.s)),
      Path.nodeOf(Relation.reduce(P, rel, JoinStr, c => c.s)),
      Path.nodeOf(
        idGuardText({
          s: Expr.lit('hello'),
          n: Expr.fromNode<{ readonly row: ParentRow }, number>(Path.nodeOf(P.i)),
        }),
      ),
      Path.nodeOf(idGuardNull({ s: Expr.lit('hello'), n: P.i })),
      Path.nodeOf(idGuardNull({ s: Expr.lit(null), n: P.i })),
      Path.nodeOf(idGuardNull({ s: P.s, n: P.i })),
    ]
    const boolTerms: ReadonlyArray<Node.Node> = [
      Path.nodeOf(P.flag),
      Path.nodeOf(U.flag),
      Node.Lit({ value: true }),
      Node.Lit({ value: false }),
      Node.Lit({ value: null }),
      Path.nodeOf(Relation.any(P, rel, c => Ord.gt(c.n, 2))),
      Path.nodeOf(Relation.every(P, rel, c => Ord.gt(c.n, 0))),
    ]
    const listTerms: ReadonlyArray<Node.Node> = [
      Path.nodeOf(P.nums),
      Path.nodeOf(P.tags),
      Path.nodeOf(P.tagSet),
    ]
    const anyTerms: ReadonlyArray<Node.Node> = [
      ...numTerms,
      ...strTerms,
      ...boolTerms,
      ...listTerms,
    ]

    // Deterministic coverage of every operator family + seeded random combinations
    const generated: Array<{
      readonly label: string
      readonly node: Node.Node
      readonly isPred: boolean
    }> = [
      // Explicit coverage of every operator family
      { label: 'bool.and', node: Path.nodeOf(Bool.and(P.flag, Ord.gt(P.i, 0))), isPred: true },
      { label: 'bool.or', node: Path.nodeOf(Bool.or(P.flag, Ord.lt(P.i, 0))), isPred: true },
      { label: 'bool.not', node: Path.nodeOf(Bool.not(P.flag)), isPred: true },
      { label: 'eq.is', node: Path.nodeOf(Eq.is(P.s, 'Alpha')), isPred: true },
      { label: 'eq.equals', node: Path.nodeOf(Eq.equals(P.s, 'Alpha')), isPred: true },
      { label: 'eq.in', node: Path.nodeOf(Eq.inSet(P.t, ['Alpha', null])), isPred: true },
      {
        label: 'eq.among-null',
        node: Node.Call({
          op: Eq.amongOp,
          args: [Path.nodeOf(P.tags), Node.Lit({ value: [null] })],
        }),
        isPred: true,
      },
      { label: 'eq.among-str', node: Path.nodeOf(Eq.among(P.s, ['Alpha', null])), isPred: true },
      { label: 'null.isNull', node: Path.nodeOf(Opt.isNone(P.f)), isPred: true },
      { label: 'null.coalesce', node: Path.nodeOf(Opt.getOrElse(P.f, 0)), isPred: false },
      { label: 'str.lowerAscii', node: Path.nodeOf(Str.lowerAscii(P.t)), isPred: false },
      { label: 'str.upperAscii', node: Path.nodeOf(Str.upperAscii(P.t)), isPred: false },
      { label: 'str.trim', node: Path.nodeOf(Str.trim(P.s)), isPred: false },
      { label: 'str.concat', node: Path.nodeOf(Str.concat(P.t, '!')), isPred: false },
      { label: 'str.len', node: Path.nodeOf(Str.len(P.s)), isPred: false },
      { label: 'str.startsWith', node: Path.nodeOf(Str.startsWith(P.s, 'Al')), isPred: true },
      { label: 'str.endsWith', node: Path.nodeOf(Str.endsWith(P.s, 'ha')), isPred: true },
      { label: 'str.contains', node: Path.nodeOf(Str.contains(P.s, 'ph')), isPred: true },
      { label: 'str.lt', node: Path.nodeOf(Str.lt(P.s, 'Beta')), isPred: true },
      { label: 'str.lte', node: Path.nodeOf(Str.lte(P.s, 'Alpha')), isPred: true },
      { label: 'str.gt', node: Path.nodeOf(Str.gt(P.s, 'Alpha')), isPred: true },
      { label: 'str.gte', node: Path.nodeOf(Str.gte(P.s, 'Alpha')), isPred: true },
      { label: 'ord.lt', node: Path.nodeOf(Ord.lt(P.f, 1)), isPred: true },
      { label: 'ord.lte', node: Path.nodeOf(Ord.lte(P.f, 0)), isPred: true },
      { label: 'ord.gt', node: Path.nodeOf(Ord.gt(P.x, 0)), isPred: true },
      { label: 'ord.gte', node: Path.nodeOf(Ord.gte(P.x, 0)), isPred: true },
      { label: 'num.add', node: Path.nodeOf(Num.add(P.i, P.j)), isPred: false },
      { label: 'num.sub', node: Path.nodeOf(Num.sub(P.i, P.j)), isPred: false },
      { label: 'num.mul', node: Path.nodeOf(Num.mul(P.i, P.j)), isPred: false },
      { label: 'num.neg', node: Path.nodeOf(Num.neg(P.f)), isPred: false },
      {
        label: 'num.div',
        node: Path.nodeOf(Num.div(P.i, P.j, { rounding: 'floor', onZero: 'null' })),
        isPred: false,
      },
      { label: 'num.rem', node: Path.nodeOf(Num.rem(P.i, P.j, { onZero: 'null' })), isPred: false },
      {
        label: 'num.mulScaled',
        node: Node.Call({
          op: Num.mulScaledOp,
          args: [Path.nodeOf(P.i), Path.nodeOf(P.j), Node.Lit({ value: 2 })],
        }),
        isPred: false,
      },
      { label: 'time.addDays', node: Path.nodeOf(Time.addDays(P.day, 10)), isPred: false },
      {
        label: 'time.daysBetween',
        node: Path.nodeOf(Time.daysBetween(P.day, 19000)),
        isPred: false,
      },
      { label: 'time.startOfMonth', node: Path.nodeOf(Time.startOfMonth(P.day)), isPred: false },
      { label: 'time.addMonths', node: Path.nodeOf(Time.addMonths(P.day, 1)), isPred: false },
      {
        label: 'time.overlaps',
        node: Path.nodeOf(Time.overlaps(P.day, 20000, 18000, 21000)),
        isPred: true,
      },
      { label: 'arr.count', node: Path.nodeOf(Arr.count(P.nums)), isPred: false },
      { label: 'arr.isEmpty', node: Path.nodeOf(Arr.isEmpty(P.nums)), isPred: true },
      { label: 'arr.has', node: Path.nodeOf(Arr.has(P.tags, 'a')), isPred: true },
      {
        label: 'match-empty-arr',
        node: Node.Match({
          on: Path.nodeOf(P.tags),
          cases: [],
          otherwise: Option.some(Node.Lit({ value: true })),
        }),
        isPred: true,
      },
      {
        label: 'match-empty-set',
        node: Node.Match({
          on: Path.nodeOf(P.tagSet),
          cases: [],
          otherwise: Option.some(Node.Lit({ value: true })),
        }),
        isPred: true,
      },
      {
        label: 'match-empty-str',
        node: Node.Match({
          on: Path.nodeOf(P.s),
          cases: [],
          otherwise: Option.some(Node.Lit({ value: true })),
        }),
        isPred: true,
      },
      {
        label: 'match-tag',
        node: Node.Match({
          on: Path.nodeOf(phaseTag),
          cases: [
            ['A', Path.nodeOf(phaseFTyped)],
            ['B', Node.Lit({ value: 9 })],
          ],
          otherwise: Option.none(),
        }),
        isPred: false,
      },
      {
        label: 'fn-guard-lit',
        node: Path.nodeOf(
          Eq.equals(
            idGuardText({
              s: Expr.lit('hello'),
              n: Expr.fromNode<{ readonly row: ParentRow }, number>(Path.nodeOf(P.i)),
            }),
            'hello',
          ),
        ),
        isPred: true,
      },
      {
        label: 'foreign-show-negzero',
        node: Path.nodeOf(Eq.equals(ShowNum(P.f), '0')),
        isPred: true,
      },
      { label: 'foreign-inf', node: Path.nodeOf(Ord.gt(EchoNum(P.x), 0)), isPred: true },
      {
        label: 'reduce-inf',
        node: Path.nodeOf(
          Ord.gt(
            Relation.reduce(P, rel, SumNum, c => c.x),
            0,
          ),
        ),
        isPred: true,
      },
      {
        label: 'reduce-str',
        node: Path.nodeOf(Relation.reduce(P, rel, JoinStr, c => c.s)),
        isPred: false,
      },
    ]

    for (let k = 0; k < 280; k++) {
      const kind = k % 14
      if (kind === 0) {
        const op = pick([Ord.ltOp, Ord.lteOp, Ord.gtOp, Ord.gteOp])
        generated.push({
          label: `gen-${k}-${op.id}`,
          node: Node.Call({ op, args: [pick(numTerms), pick(numTerms)] }),
          isPred: true,
        })
      } else if (kind === 1) {
        const op = pick([Num.addOp, Num.subOp, Num.mulOp])
        generated.push({
          label: `gen-${k}-${op.id}`,
          node: Node.Call({ op, args: [pick(numTerms), pick(numTerms)] }),
          isPred: false,
        })
      } else if (kind === 2) {
        const op = pick([Eq.isOp, Eq.equalsOp])
        generated.push({
          label: `gen-${k}-${op.id}`,
          node: Node.Call({ op, args: [pick(anyTerms), pick(anyTerms)] }),
          isPred: true,
        })
      } else if (kind === 3) {
        const op = pick([Eq.inOp, Eq.amongOp])
        const cands = pick([[null], [], ['Alpha', null], [1, 2, null], [true, null]])
        generated.push({
          label: `gen-${k}-${op.id}`,
          node: Path.nodeOf(
            Opt.isNone(wrap(Node.Call({ op, args: [pick(anyTerms), Node.Lit({ value: cands })] }))),
          ),
          isPred: true,
        })
      } else if (kind === 4) {
        const op = pick([
          Str.startsWithOp,
          Str.endsWithOp,
          Str.containsOp,
          Str.ltOp,
          Str.lteOp,
          Str.gtOp,
          Str.gteOp,
        ])
        generated.push({
          label: `gen-${k}-${op.id}`,
          node: Node.Call({ op, args: [pick(strTerms), pick(strTerms)] }),
          isPred: true,
        })
      } else if (kind === 5) {
        const op = pick([Str.lowerAsciiOp, Str.upperAsciiOp, Str.trimOp, Str.lenOp])
        generated.push({
          label: `gen-${k}-${op.id}`,
          node: Node.Call({ op, args: [pick(strTerms)] }),
          isPred: false,
        })
      } else if (kind === 6) {
        const op = pick([Bool.andOp, Bool.orOp])
        generated.push({
          label: `gen-${k}-${op.id}`,
          node: Node.Call({ op, args: [pick(boolTerms), pick(boolTerms)] }),
          isPred: true,
        })
      } else if (kind === 7) {
        generated.push({
          label: `gen-${k}-coalesce`,
          node: Node.Call({ op: Opt.coalesceOp, args: [pick(anyTerms), pick(anyTerms)] }),
          isPred: false,
        })
      } else if (kind === 8) {
        const empty = rand() < 0.5
        generated.push({
          label: `gen-${k}-match`,
          node: Node.Match({
            on: pick([...strTerms, ...listTerms, Path.nodeOf(P.i)]),
            cases: empty ? [] : [['Alpha', Node.Lit({ value: true })]],
            otherwise: Option.some(Node.Lit({ value: false })),
          }),
          isPred: true,
        })
      } else if (kind === 9) {
        generated.push({
          label: `gen-${k}-if`,
          node: Node.If({
            cond: pick([...boolTerms, Path.nodeOf(P.i)]),
            then: pick(strTerms),
            otherwise: pick(strTerms),
          }),
          isPred: false,
        })
      } else if (kind === 10) {
        generated.push({
          label: `gen-${k}-arrHas`,
          node: Node.Call({
            op: Arr.hasOp,
            args: [pick(listTerms), pick([...strTerms, ...intTerms])],
          }),
          isPred: true,
        })
      } else if (kind === 11) {
        const op = pick([Num.divOp, Num.remOp])
        const args =
          op.id === 'num.div'
            ? [
                pick(intTerms),
                pick(intTerms),
                Node.Lit({ value: 'floor' }),
                Node.Lit({ value: 'null' }),
              ]
            : [pick(intTerms), pick(intTerms), Node.Lit({ value: 'null' })]
        generated.push({ label: `gen-${k}-${op.id}`, node: Node.Call({ op, args }), isPred: false })
      } else if (kind === 12) {
        const sub = pick(strTerms)
        generated.push({
          label: `gen-${k}-fn`,
          node: Path.nodeOf(
            Eq.is(
              idGuardNull({
                s: Expr.fromNode<{ readonly row: ParentRow }, string | null>(sub),
                n: P.i,
              }),
              Expr.fromNode<{ readonly row: ParentRow }, string | null>(pick(strTerms)),
            ),
          ),
          isPred: true,
        })
      } else {
        const agg = pick([
          Path.nodeOf(
            Ord.gt(
              Relation.reduce(P, rel, SumNum, c => c.x),
              0,
            ),
          ),
          Path.nodeOf(
            Ord.gt(
              Relation.min(P, rel, c => c.f),
              -1,
            ),
          ),
          Path.nodeOf(
            Ord.lt(
              Relation.max(P, rel, c => c.x),
              10,
            ),
          ),
          Path.nodeOf(
            Eq.equals(
              Relation.reduce(P, rel, JoinStr, c => c.s),
              'hi',
            ),
          ),
          Path.nodeOf(Relation.any(P, rel, c => Ord.gt(Num.add(c.n, 1), 3))),
          Path.nodeOf(Relation.every(P, rel, c => Ord.lt(Num.add(c.n, 1), 100))),
        ])
        generated.push({ label: `gen-${k}-agg`, node: agg, isPred: true })
      }
    }

    const envOf = (entry: { readonly row: ParentRow; readonly kids: ReadonlyArray<ChildRow> }) => ({
      row: Relation.withRows(entry.row, rel, entry.kids),
    })

    const pgOpts = {
      dialect: 'postgres' as const,
      table: 'r5_seed_p',
      relations: [[rel, { table: 'r5_seed_c', foreignKey: 'pid' }]] as const,
      foreign: lower,
      rewritePolicy: Expr.RewritePolicy.trusted,
    }
    const sqOpts = {
      dialect: 'sqlite' as const,
      table: 'r5_seed_p',
      relations: [[rel, { table: 'r5_seed_c', foreignKey: 'pid' }]] as const,
      foreign: lower,
      rewritePolicy: Expr.RewritePolicy.trusted,
    }

    let pgValLowered = 0
    let pgValRefused = 0
    let sqValLowered = 0
    let sqValRefused = 0
    let whereLowered = 0
    let comparisons = 0

    const sameScalar = (
      got: unknown,
      expected: unknown,
      dialect: 'postgres' | 'sqlite',
    ): boolean => {
      if (expected === null) return got === null
      if (typeof expected === 'boolean' && dialect === 'sqlite') {
        return got === (expected ? 1 : 0)
      }
      if (typeof expected === 'number') {
        if (typeof got !== 'number') return false
        return Object.is(got, expected)
      }
      if (Array.isArray(expected)) {
        const parsed: unknown =
          dialect === 'sqlite' && typeof got === 'string' ? JSON.parse(got) : got
        return JSON.stringify(parsed) === JSON.stringify(expected)
      }
      // Node 22's `node:sqlite` reads a text column up to its first NUL; Node 24 and later read all of it.
      if (dialect === 'sqlite' && typeof expected === 'string' && expected.includes('\0')) {
        return got === expected || got === expected.slice(0, expected.indexOf('\0'))
      }
      return Object.is(got, expected)
    }

    for (const { label, node, isPred } of generated) {
      const expr = wrap(node)
      const pgRefs = pgRows.map(e => Expr.evalResult(expr, envOf(e), { foreign: impls }))
      const sqRefs = sqRows.map(e => Expr.evalResult(expr, envOf(e), { foreign: impls }))

      // Postgres Sql.toValue
      const pgV = Sql.toValue(expr, pgOpts)
      if (Result.isFailure(pgV)) {
        pgValRefused++
      } else {
        pgValLowered++
        const rowsOut = (
          await pg.query<{ id: string; v: unknown }>(
            `SELECT "id", (${pgV.success.text}) AS "v" FROM "r5_seed_p" ORDER BY "id"`,
            [...pgV.success.params],
          )
        ).rows
        for (let idx = 0; idx < pgRows.length; idx++) {
          const ref = pgRefs[idx]!
          const got = rowsOut[idx]!.v
          comparisons++
          if (Result.isFailure(ref)) {
            expect(
              got,
              `PG toValue ${label} ${pgRows[idx]!.row.id} (${Expr.show(expr)}; ref=${ref.failure.reason}; sql=${pgV.success.text}) should be NULL on refusal`,
            ).toBeNull()
          } else {
            expect(
              sameScalar(got, ref.success, 'postgres'),
              `PG toValue ${label} ${pgRows[idx]!.row.id}: got ${String(got)} vs ref ${String(ref.success)} (sql: ${pgV.success.text})`,
            ).toBe(true)
          }
        }
      }

      // SQLite Sql.toValue
      const sqV = Sql.toValue(expr, sqOpts)
      if (Result.isFailure(sqV)) {
        sqValRefused++
      } else {
        sqValLowered++
        const rowsOut = lite
          .prepare(`SELECT "id", (${sqV.success.text}) AS "v" FROM "r5_seed_p" ORDER BY "id"`)
          .all(...runSqliteParams(sqV.success.params))
        for (let idx = 0; idx < sqRows.length; idx++) {
          const ref = sqRefs[idx]!
          const got = rowsOut[idx]!['v']
          comparisons++
          if (Result.isFailure(ref)) {
            expect(
              got,
              `SQLite toValue ${label} ${sqRows[idx]!.row.id} should be NULL on refusal`,
            ).toBeNull()
          } else {
            expect(
              sameScalar(got, ref.success, 'sqlite'),
              `SQLite toValue ${label} ${sqRows[idx]!.row.id}: got ${String(got)} vs ref ${String(ref.success)} (sql: ${sqV.success.text})`,
            ).toBe(true)
          }
        }
      }

      if (isPred) {
        const pred = wrapBool(node)
        const pgExpected = pgRows
          .filter(e => Expr.holds(pred, envOf(e), { foreign: impls }))
          .map(e => e.row.id)
        const sqExpected = sqRows
          .filter(e => Expr.holds(pred, envOf(e), { foreign: impls }))
          .map(e => e.row.id)

        const pgW = Sql.toWhere(pred, pgOpts)
        if (Result.isSuccess(pgW)) {
          whereLowered++
          const pgIds = (
            await pg.query<{ id: string }>(
              `SELECT "id" FROM "r5_seed_p" WHERE ${pgW.success.text} ORDER BY "id"`,
              [...pgW.success.params],
            )
          ).rows.map(r => r.id)
          comparisons += pgRows.length
          expect(pgIds, `PG Sql.toWhere ${label}`).toEqual(pgExpected)

          const pgDW = Result.getOrThrow(
            Drizzle.toWhere(pred, pgP, {
              dialect: 'postgres',
              relations: [[rel, { table: pgC, foreignKey: pgC.pid }]],
              foreign: lower,
              rewritePolicy: Expr.RewritePolicy.trusted,
            }),
          )
          const pgDrIds = (await pgOrm.select({ id: pgP.id }).from(pgP).where(pgDW))
            .map(r => r.id)
            .sort()
          comparisons += pgRows.length
          expect(pgDrIds, `PG Drizzle.toWhere ${label}`).toEqual(pgExpected)
        }

        const sqW = Sql.toWhere(pred, sqOpts)
        if (Result.isSuccess(sqW)) {
          whereLowered++
          const sqIds = lite
            .prepare(`SELECT "id" FROM "r5_seed_p" WHERE ${sqW.success.text} ORDER BY "id"`)
            .all(...runSqliteParams(sqW.success.params))
            .map(r => String(r['id']))
          comparisons += sqRows.length
          expect(sqIds, `SQLite Sql.toWhere ${label}`).toEqual(sqExpected)

          const sqDW = Result.getOrThrow(
            Drizzle.toWhere(pred, sqP, {
              dialect: 'sqlite',
              relations: [[rel, { table: sqC, foreignKey: sqC.pid }]],
              foreign: lower,
              rewritePolicy: Expr.RewritePolicy.trusted,
            }),
          )
          const sqDrIds = sqOrm
            .select({ id: sqP.id })
            .from(sqP)
            .where(sqDW)
            .all()
            .map(r => r.id)
            .sort()
          comparisons += sqRows.length
          expect(sqDrIds, `SQLite Drizzle.toWhere ${label}`).toEqual(sqExpected)
        }
      }
    }

    expect(generated.length).toBeGreaterThanOrEqual(330)
    expect(pgValLowered).toBeGreaterThan(80)
    expect(pgValRefused).toBeGreaterThan(40)
    expect(sqValLowered).toBeGreaterThan(80)
    expect(sqValRefused).toBeGreaterThan(40)
    expect(whereLowered).toBeGreaterThan(100)
    expect(comparisons).toBeGreaterThan(2500)
  }, 60_000)
})

describe('Seeded union-tag and whole-struct update agreement sweep', () => {
  const Box = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const BoxExtra = Schema.Struct({ a: Schema.Int, b: Schema.Int, extra: Schema.Int })
  const Var1 = Schema.Struct({ _tag: Schema.Literal(1), v: Schema.Finite })
  const Var2 = Schema.Struct({ _tag: Schema.Literal(2), s: Domain.Text.schema })
  const State = Schema.Struct({
    id: Schema.String,
    big: Schema.Int,
    s: Schema.String,
    box: Schema.NullOr(Box),
    u: Schema.Union([Var1, Var2]),
  })
  type StateType = typeof State.Type

  const pgTbl = pgTable('r5_upd', {
    id: pgText('id').primaryKey(),
    big: pgBigint('big', { mode: 'number' }).notNull(),
    s: pgText('s').notNull(),
    box_a: pgInt('box_a'),
    box_b: pgInt('box_b'),
    u__tag: pgInt('u__tag').notNull(),
    u_v: pgDouble('u_v'),
    u_s: pgText('u_s'),
  })
  const sqTbl = sqliteTable('r5_upd', {
    id: sqText('id').primaryKey(),
    big: sqInt('big').notNull(),
    s: sqText('s').notNull(),
    box_a: sqInt('box_a'),
    box_b: sqInt('box_b'),
    u__tag: sqInt('u__tag').notNull(),
    u_v: sqReal('u_v'),
    u_s: sqText('u_s'),
  })

  it('agrees with Transition.step across union-tag writes, variant field writes, and whole-struct writes on both dialects', async () => {
    const startRows: ReadonlyArray<StateType> = [
      { id: 'r1', big: 5, s: '1', box: { a: 1, b: 2 }, u: { _tag: 1, v: 0 } },
      { id: 'r2', big: MAX_SAFE, s: '2', box: null, u: { _tag: 2, s: 'ok' } },
    ]
    const reset = async () => {
      await pg.exec(`
        DROP TABLE IF EXISTS "r5_upd";
        CREATE TABLE "r5_upd" (
          "id" TEXT PRIMARY KEY, "big" BIGINT NOT NULL, "s" TEXT NOT NULL,
          "box_a" INTEGER, "box_b" INTEGER,
          "u__tag" INTEGER NOT NULL, "u_v" DOUBLE PRECISION, "u_s" TEXT
        );
        INSERT INTO "r5_upd" VALUES
          ('r1', 5, '1', 1, 2, 1, 0.0, NULL),
          ('r2', 9007199254740991, '2', NULL, NULL, 2, NULL, 'ok');
      `)
      lite.exec(`
        DROP TABLE IF EXISTS "r5_upd";
        CREATE TABLE "r5_upd" (
          "id" TEXT PRIMARY KEY, "big" INTEGER NOT NULL, "s" TEXT NOT NULL,
          "box_a" INTEGER, "box_b" INTEGER,
          "u__tag" INTEGER NOT NULL, "u_v" REAL, "u_s" TEXT
        );
        INSERT INTO "r5_upd" VALUES
          ('r1', 5, '1', 1, 2, 1, 0.0, NULL),
          ('r2', 9007199254740991, '2', NULL, NULL, 2, NULL, 'ok');
      `)
    }

    const validTransitions = [
      [
        'same-tag numeric write',
        Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: () => Expr.lit(true),
          apply: ({ state }) => {
            const utag = Path.compose(state.u, Path.make<StateType['u'], number>(['_tag']))
            return [Transition.set(utag, 1)]
          },
        }),
      ],
      [
        'variant-field write on numeric tag',
        Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: () => Expr.lit(true),
          apply: ({ state }) => {
            const uv = Path.compose(
              state.u,
              Path.make<StateType['u'], number>(['v'], Option.some(Schema.Finite.ast)),
            )
            return [Transition.set(uv, Num.add(uv, 1))]
          },
        }),
      ],
      [
        'whole-struct Rec.make write with safe fields',
        Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: () => Expr.lit(true),
          apply: ({ state }) => [
            Transition.set(state.box, Rec.make(Box, { a: Num.add(state.big, 1), b: 9 })),
          ],
        }),
      ],
    ] as const

    const refusedTransitions = [
      [
        'mismatched-kind tagWrite',
        Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: () => Expr.lit(true),
          apply: ({ state }) => {
            const utag = Path.compose(state.u, Path.make<StateType['u'], number>(['_tag']))
            return [
              Transition.set(
                utag,
                Expr.fromNode<{ readonly state: StateType }, number>(Path.nodeOf(state.s)),
              ),
            ]
          },
        }),
      ],
      [
        'whole-struct Rec.make with extra refusing field',
        Transition.make({
          state: State,
          input: Schema.Struct({}),
          when: () => Expr.lit(true),
          apply: ({ state }) => [
            Transition.set(
              state.box,
              Expr.fromNode<{ readonly state: StateType }, typeof Box.Type | null>(
                Path.nodeOf(
                  Rec.make(BoxExtra, { a: 1, b: 2, extra: Num.mul(state.big, state.big) }),
                ),
              ),
            ),
          ],
        }),
      ],
    ] as const

    const pgOrm = drizzlePg({ client: pg })
    const sqOrm = drizzleSqlite({ client: lite })

    for (const [label, tr] of validTransitions) {
      const expected = startRows.map(r => {
        const res = Transition.step(tr, r, {})
        return Result.isSuccess(res) ? res.success.state : r
      })

      await reset()
      const pgU = Result.getOrThrow(Sql.toUpdate('r5_upd', tr, {}, { dialect: 'postgres' }))
      await pg.query(pgU.text, [...pgU.params])
      const pgGot = (
        await pg.query<{
          id: string
          box_a: number | null
          box_b: number | null
          u_v: number | null
        }>(`SELECT "id", "box_a", "box_b", "u_v" FROM "r5_upd" ORDER BY "id"`)
      ).rows
      for (let i = 0; i < expected.length; i++) {
        expect(pgGot[i]!.box_a, `PG Sql ${label} box_a`).toBe(expected[i]!.box?.a ?? null)
        expect(pgGot[i]!.box_b, `PG Sql ${label} box_b`).toBe(expected[i]!.box?.b ?? null)
        expect(pgGot[i]!.u_v, `PG Sql ${label} u_v`).toBe(
          ((u: (typeof expected)[number]['u']) => (u._tag === 1 ? u.v : null))(expected[i]!.u),
        )
      }

      const sqU = Result.getOrThrow(Sql.toUpdate('r5_upd', tr, {}, { dialect: 'sqlite' }))
      lite.prepare(sqU.text).run(...runSqliteParams(sqU.params))
      const sqGot = lite
        .prepare(`SELECT "id", "box_a", "box_b", "u_v" FROM "r5_upd" ORDER BY "id"`)
        .all()
      for (let i = 0; i < expected.length; i++) {
        expect(sqGot[i]!['box_a'], `SQLite Sql ${label} box_a`).toBe(expected[i]!.box?.a ?? null)
        expect(sqGot[i]!['box_b'], `SQLite Sql ${label} box_b`).toBe(expected[i]!.box?.b ?? null)
        expect(sqGot[i]!['u_v'], `SQLite Sql ${label} u_v`).toBe(
          ((u: (typeof expected)[number]['u']) => (u._tag === 1 ? u.v : null))(expected[i]!.u),
        )
      }

      await reset()
      const pgDU = Result.getOrThrow(Drizzle.toUpdate(tr, {}, pgTbl, { dialect: 'postgres' }))
      await pgOrm.update(pgTbl).set(pgDU.set).where(pgDU.where)
      const pgDrGot = (
        await pg.query<{ id: string; box_a: number | null; u_v: number | null }>(
          `SELECT "id", "box_a", "u_v" FROM "r5_upd" ORDER BY "id"`,
        )
      ).rows
      for (let i = 0; i < expected.length; i++) {
        expect(pgDrGot[i]!.box_a, `PG Drizzle ${label} box_a`).toBe(expected[i]!.box?.a ?? null)
        expect(pgDrGot[i]!.u_v, `PG Drizzle ${label} u_v`).toBe(
          ((u: (typeof expected)[number]['u']) => (u._tag === 1 ? u.v : null))(expected[i]!.u),
        )
      }

      const sqDU = Result.getOrThrow(Drizzle.toUpdate(tr, {}, sqTbl, { dialect: 'sqlite' }))
      sqOrm.update(sqTbl).set(sqDU.set).where(sqDU.where).run()
      const sqDrGot = lite.prepare(`SELECT "id", "box_a", "u_v" FROM "r5_upd" ORDER BY "id"`).all()
      for (let i = 0; i < expected.length; i++) {
        expect(sqDrGot[i]!['box_a'], `SQLite Drizzle ${label} box_a`).toBe(
          expected[i]!.box?.a ?? null,
        )
        expect(sqDrGot[i]!['u_v'], `SQLite Drizzle ${label} u_v`).toBe(
          ((u: (typeof expected)[number]['u']) => (u._tag === 1 ? u.v : null))(expected[i]!.u),
        )
      }
    }

    for (const [label, tr] of refusedTransitions) {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        expect(
          Result.isFailure(Sql.toUpdate('r5_upd', tr, {}, { dialect })),
          `Sql.toUpdate refused ${label} ${dialect}`,
        ).toBe(true)
        expect(
          Result.isFailure(
            Drizzle.toUpdate(tr, {}, dialect === 'sqlite' ? sqTbl : pgTbl, { dialect }),
          ),
          `Drizzle.toUpdate refused ${label} ${dialect}`,
        ).toBe(true)
      }
    }
  })
})
