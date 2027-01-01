/**
 * Soundness regressions for H1–H15 of the first SQL and Drizzle soundness pass
 * (2026-12-06). Each High is tested against its reference (`Expr.evalResult`,
 * `Transition.step`, or `Schema.is`) on both SQLite (`node:sqlite`) and
 * Postgres (`@electric-sql/pglite`), through both `@doeixd/metakit/sql` and
 * `@doeixd/metakit-drizzle`.
 * `pnpm mutate packages/metakit-drizzle/test/soundness-sql.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import {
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
  maxFold,
  minFold,
  Node,
  Num,
  Opt,
  Ord,
  Path,
  Rec,
  reduceFold,
  Sets,
  Transition,
} from '@doeixd/metakit'
import { describedPath, wrap } from '@doeixd/metakit/build'
import * as Drizzle from '../src/index.js'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const dialects = ['sqlite', 'postgres'] as const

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

const runLite = (text: string, params: ReadonlyArray<Sql.SqlParam<'sqlite'>> = []) =>
  lite.prepare(text).all(...params)

describe('H12: Sql.toUpdate and Drizzle.toUpdate enforce transition.suppliedSchema', () => {
  const State = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const Input = Schema.Struct({ delta: Schema.Int })
  const NeedsSupplied = Transition.make({
    state: State,
    input: Input,
    supplied: { secret: Schema.String },
    when: () => Expr.lit(true),
    apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.delta))],
  })
  const pgTbl = pgTable('h12_tbl', { id: pgText('id').primaryKey(), n: pgInt('n') })
  const sqTbl = sqliteTable('h12_tbl', { id: sqText('id').primaryKey(), n: sqInt('n') })

  it('refuses as Transition.step refuses when required supplied values are missing', () => {
    // @ts-expect-error deliberately omitting required supplied values to verify runtime refusal
    const stepped = Transition.step(NeedsSupplied, { id: 'a', n: 1 }, { delta: 2 })
    expect(Result.isFailure(stepped)).toBe(true)
    if (Result.isFailure(stepped)) {
      expect(stepped.failure.why._tag).toBe('Supplied')
    }

    for (const dialect of dialects) {
      // @ts-expect-error deliberately omitting required supplied values to verify runtime refusal
      const sqlUpd = Sql.toUpdate('h12_tbl', NeedsSupplied, { delta: 2 }, { dialect })
      expect(Result.isFailure(sqlUpd)).toBe(true)
      if (Result.isFailure(sqlUpd)) {
        expect(sqlUpd.failure._tag).toBe('Refused')
        if (sqlUpd.failure._tag === 'Refused') {
          expect(sqlUpd.failure.why._tag).toBe('Supplied')
        }
      }
      const drUpd = Drizzle.toUpdate(
        NeedsSupplied,
        { delta: 2 },
        dialect === 'postgres' ? pgTbl : sqTbl,
        // @ts-expect-error deliberately omitting required supplied values to verify runtime refusal
        { dialect },
      )
      expect(Result.isFailure(drUpd)).toBe(true)
      if (Result.isFailure(drUpd)) {
        expect(drUpd.failure._tag).toBe('Refused')
        if (drUpd.failure._tag === 'Refused') {
          expect(drUpd.failure.why._tag).toBe('Supplied')
        }
      }
    }
  })

  it('allows suppliedSchema admitted by {} (empty supplied)', () => {
    const EmptySupplied = Transition.make({
      state: State,
      input: Input,
      supplied: {},
      when: () => Expr.lit(true),
      apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.delta))],
    })
    const stepped = Transition.step(EmptySupplied, { id: 'a', n: 1 }, { delta: 2 })
    expect(Result.isSuccess(stepped)).toBe(true)
    for (const dialect of dialects) {
      expect(
        Result.isSuccess(Sql.toUpdate('h12_tbl', EmptySupplied, { delta: 2 }, { dialect })),
      ).toBe(true)
    }
  })
})

describe('H15: Sql.toUpdate and Drizzle.toUpdate enforce COLLATE BINARY on SQLite text keys and tags', () => {
  it('whereId does not match different-case rows under SQLite COLLATE NOCASE', () => {
    const State = Schema.Struct({ id: Schema.String, n: Schema.Int })
    const setN99 = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.n, 99)],
    })
    lite.exec(
      'DROP TABLE IF EXISTS "h15_nc"; CREATE TABLE "h15_nc" ("id" TEXT COLLATE NOCASE PRIMARY KEY, "n" INTEGER);',
    )
    lite.prepare('INSERT INTO "h15_nc" VALUES (?, ?), (?, ?)').run('Alpha', 1, 'beta', 2)

    const upd = Result.getOrThrow(
      Sql.toUpdate(
        'h15_nc',
        setN99,
        {},
        { dialect: 'sqlite', whereId: { field: s => s.id, value: 'alpha' } },
      ),
    )
    lite.prepare(upd.text).run(...upd.params)
    const rows = runLite('SELECT "id", "n" FROM "h15_nc" ORDER BY "id"')
    expect(rows).toEqual([
      { id: 'Alpha', n: 1 },
      { id: 'beta', n: 2 },
    ])
  })

  it('variantRefusal tagWrite refuses case-only variant changes under SQLite COLLATE NOCASE', () => {
    const Open = Schema.Struct({ _tag: Schema.Literal('Open'), count: Schema.Int })
    const LowerOpen = Schema.Struct({ _tag: Schema.Literal('open'), reason: Schema.String })
    const State = Schema.Struct({ id: Schema.String, u: Schema.Union([Open, LowerOpen]) })
    const writeLower = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.u._tag, 'open')],
    })

    expect(
      Result.isFailure(
        Transition.step(writeLower, { id: 'r1', u: { _tag: 'Open', count: 1 } }, {}),
      ),
    ).toBe(true)

    lite.exec(
      'DROP TABLE IF EXISTS "h15_tag"; CREATE TABLE "h15_tag" ("id" TEXT PRIMARY KEY, "u__tag" TEXT COLLATE NOCASE, "u_count" INTEGER, "u_reason" TEXT);',
    )
    lite.prepare('INSERT INTO "h15_tag" VALUES (?, ?, ?, ?)').run('r1', 'Open', 1, null)

    const sqlUpd = Result.getOrThrow(Sql.toUpdate('h15_tag', writeLower, {}, { dialect: 'sqlite' }))
    lite.prepare(sqlUpd.text).run(...sqlUpd.params)
    expect(runLite('SELECT "u__tag" FROM "h15_tag" WHERE "id" = ?', ['r1'])).toEqual([
      { u__tag: 'Open' },
    ])

    const sqTbl = sqliteTable('h15_tag', {
      id: sqText('id').primaryKey(),
      u__tag: sqText('u__tag'),
      u_count: sqInt('u_count'),
      u_reason: sqText('u_reason'),
    })
    const drUpd = Result.getOrThrow(Drizzle.toUpdate(writeLower, {}, sqTbl, { dialect: 'sqlite' }))
    const dbSq = drizzleSqlite({ client: lite })
    dbSq.update(sqTbl).set(drUpd.set).where(drUpd.where).run()
    expect(runLite('SELECT "u__tag" FROM "h15_tag" WHERE "id" = ?', ['r1'])).toEqual([
      { u__tag: 'Open' },
    ])
  })

  it('variantRefusal checks (NOT IN) refuse variant-specific field writes under SQLite COLLATE NOCASE', () => {
    const VarA = Schema.Struct({ _tag: Schema.Literal('A'), onlyUpper: Schema.Int })
    const Vara = Schema.Struct({ _tag: Schema.Literal('a'), onlyLower: Schema.Int })
    const State = Schema.Struct({ id: Schema.String, u: Schema.Union([VarA, Vara]) })
    const writeUpper = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [
        Transition.set(
          Path.compose(state.u, Path.make(['onlyUpper'], Option.some(Schema.Int.ast))),
          99,
        ),
      ],
    })

    expect(
      Result.isFailure(
        Transition.step(writeUpper, { id: 'r1', u: { _tag: 'a', onlyLower: 5 } }, {}),
      ),
    ).toBe(true)

    lite.exec(
      'DROP TABLE IF EXISTS "h15_var"; CREATE TABLE "h15_var" ("id" TEXT PRIMARY KEY, "u__tag" TEXT COLLATE NOCASE, "u_onlyUpper" INTEGER, "u_onlyLower" INTEGER);',
    )
    lite
      .prepare('INSERT INTO "h15_var" VALUES (?, ?, ?, ?), (?, ?, ?, ?)')
      .run('r1', 'a', null, 5, 'r2', 'A', 1, null)

    const sqlUpd = Result.getOrThrow(Sql.toUpdate('h15_var', writeUpper, {}, { dialect: 'sqlite' }))
    lite.prepare(sqlUpd.text).run(...sqlUpd.params)
    expect(runLite('SELECT "id", "u_onlyUpper" FROM "h15_var" ORDER BY "id"')).toEqual([
      { id: 'r1', u_onlyUpper: null },
      { id: 'r2', u_onlyUpper: 99 },
    ])

    lite.prepare('UPDATE "h15_var" SET "u_onlyUpper" = ? WHERE "id" = ?').run(null, 'r1')
    lite.prepare('UPDATE "h15_var" SET "u_onlyUpper" = ? WHERE "id" = ?').run(1, 'r2')
    const sqTbl = sqliteTable('h15_var', {
      id: sqText('id').primaryKey(),
      u__tag: sqText('u__tag'),
      u_onlyUpper: sqInt('u_onlyUpper'),
      u_onlyLower: sqInt('u_onlyLower'),
    })
    const drUpd = Result.getOrThrow(Drizzle.toUpdate(writeUpper, {}, sqTbl, { dialect: 'sqlite' }))
    const dbSq = drizzleSqlite({ client: lite })
    dbSq.update(sqTbl).set(drUpd.set).where(drUpd.where).run()
    expect(runLite('SELECT "id", "u_onlyUpper" FROM "h15_var" ORDER BY "id"')).toEqual([
      { id: 'r1', u_onlyUpper: null },
      { id: 'r2', u_onlyUpper: 99 },
    ])
  })
})

describe('H1: relatedSubquery parenthesizes EXISTS and NOT EXISTS', () => {
  const Parent = Schema.Struct({ id: Schema.String, b: Schema.NullOr(Schema.Boolean) })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, v: Schema.Int })
  const rel = Relation.define({
    name: 'h1_c',
    parent: Parent,
    child: Child,
    foreignKey: c => c.pid,
  })
  const P = Path.forEnv({ row: Parent }).row
  const every = Relation.every(P, rel, c => Ord.gt(c.v, 0))
  const any = Relation.any(P, rel, c => Ord.gt(c.v, 0))

  const pgParent = pgTable('h1_parent', { id: pgText('id').primaryKey(), b: pgBool('b') })
  const pgChild = pgTable('h1_child', {
    id: pgText('id').primaryKey(),
    pid: pgText('pid'),
    v: pgInt('v'),
  })
  const sqParent = sqliteTable('h1_parent', {
    id: sqText('id').primaryKey(),
    b: sqInt('b', { mode: 'boolean' }),
  })
  const sqChild = sqliteTable('h1_child', {
    id: sqText('id').primaryKey(),
    pid: sqText('pid'),
    v: sqInt('v'),
  })

  const parentRows = [
    { id: 'p1', b: null, children: [{ id: 'c1', pid: 'p1', v: 5 }] },
    { id: 'p2', b: true, children: [{ id: 'c2', pid: 'p2', v: -1 }] },
  ] as const

  const cases = [
    ['Eq.in(every, [true, false])', Eq.in(every, [true, false])],
    ['Opt.isNone(every)', Opt.isNone(every)],
    ['Opt.isSome(every)', Opt.isSome(every)],
    ['Eq.is(every, P.b)', Eq.is(every, P.b)],
    ['Eq.is(any, P.b)', Eq.is(any, P.b)],
  ] as const

  it('Sql.toWhere, Sql.toValue, and Drizzle.toWhere agree with Expr.evalResult on SQLite and Postgres', async () => {
    lite.exec(`
      DROP TABLE IF EXISTS "h1_child"; DROP TABLE IF EXISTS "h1_parent";
      CREATE TABLE "h1_parent" ("id" TEXT PRIMARY KEY, "b" INTEGER);
      CREATE TABLE "h1_child" ("id" TEXT PRIMARY KEY, "pid" TEXT, "v" INTEGER);
    `)
    lite.prepare('INSERT INTO "h1_parent" VALUES (?, ?), (?, ?)').run('p1', null, 'p2', 1)
    lite
      .prepare('INSERT INTO "h1_child" VALUES (?, ?, ?), (?, ?, ?)')
      .run('c1', 'p1', 5, 'c2', 'p2', -1)

    await pg.exec(`
      DROP TABLE IF EXISTS "h1_child"; DROP TABLE IF EXISTS "h1_parent";
      CREATE TABLE "h1_parent" ("id" TEXT PRIMARY KEY, "b" BOOLEAN);
      CREATE TABLE "h1_child" ("id" TEXT PRIMARY KEY, "pid" TEXT, "v" INTEGER);
      INSERT INTO "h1_parent" VALUES ('p1', NULL), ('p2', TRUE);
      INSERT INTO "h1_child" VALUES ('c1', 'p1', 5), ('c2', 'p2', -1);
    `)

    const dbSq = drizzleSqlite({ client: lite })
    const dbPg = drizzlePg({ client: pg })

    for (const [label, pred] of cases) {
      const expectedIds = parentRows
        .filter(row => {
          const res = Expr.evalResult(pred, {
            row: Relation.withRows({ id: row.id, b: row.b }, rel, row.children),
          })
          return Result.isSuccess(res) && res.success === true
        })
        .map(row => row.id)

      const sqWhere = Result.getOrThrow(
        Sql.toWhere(pred, {
          dialect: 'sqlite',
          table: 'h1_parent',
          relations: [[rel, { table: 'h1_child', foreignKey: 'pid' }]],
        }),
      )
      const sqGot = runLite(
        `SELECT "id" FROM "h1_parent" WHERE ${sqWhere.text} ORDER BY "id"`,
        sqWhere.params,
      ).map(r => r.id)
      expect(sqGot, `sqlite Sql.toWhere ${label}`).toEqual(expectedIds)

      const pgWhere = Result.getOrThrow(
        Sql.toWhere(pred, {
          dialect: 'postgres',
          table: 'h1_parent',
          relations: [[rel, { table: 'h1_child', foreignKey: 'pid' }]],
        }),
      )
      const pgGot = (
        await pg.query<{ readonly id: string }>(
          `SELECT "id" FROM "h1_parent" WHERE ${pgWhere.text} ORDER BY "id"`,
          [...pgWhere.params],
        )
      ).rows.map(r => r.id)
      expect(pgGot, `postgres Sql.toWhere ${label}`).toEqual(expectedIds)

      const drSqWhere = Result.getOrThrow(
        Drizzle.toWhere(pred, sqParent, {
          dialect: 'sqlite',
          relations: [[rel, { table: sqChild, foreignKey: sqChild.pid }]],
        }),
      )
      const drSqGot = dbSq
        .select({ id: sqParent.id })
        .from(sqParent)
        .where(drSqWhere)
        .all()
        .map(r => r.id)
        .sort()
      expect(drSqGot, `sqlite Drizzle.toWhere ${label}`).toEqual(expectedIds)

      const drPgWhere = Result.getOrThrow(
        Drizzle.toWhere(pred, pgParent, {
          dialect: 'postgres',
          relations: [[rel, { table: pgChild, foreignKey: pgChild.pid }]],
        }),
      )
      const drPgGot = (await dbPg.select({ id: pgParent.id }).from(pgParent).where(drPgWhere))
        .map(r => r.id)
        .sort()
      expect(drPgGot, `postgres Drizzle.toWhere ${label}`).toEqual(expectedIds)

      const pgVal = Result.getOrThrow(
        Sql.toValue(pred, {
          dialect: 'postgres',
          table: 'h1_parent',
          relations: [[rel, { table: 'h1_child', foreignKey: 'pid' }]],
        }),
      )
      const pgVals = (
        await pg.query<{ readonly id: string; readonly out: boolean | null }>(
          `SELECT "id", (${pgVal.text}) AS "out" FROM "h1_parent" ORDER BY "id"`,
          [...pgVal.params],
        )
      ).rows
      for (const [idx, row] of parentRows.entries()) {
        const expected = Result.getOrThrow(
          Expr.evalResult(pred, {
            row: Relation.withRows({ id: row.id, b: row.b }, rel, row.children),
          }),
        )
        expect(pgVals[idx]?.out, `postgres Sql.toValue ${label} ${row.id}`).toBe(expected)
      }
    }
  })
})

describe('H2: Postgres float underflow does not crash arithmeticRefusal', () => {
  const Row = Schema.Struct({ id: Schema.String, x: Schema.Finite, y: Schema.Finite })
  const P = Path.forEnv({ row: Row }).row
  const Input = Schema.Struct({ flt: Schema.Finite })
  const mulUpdate = Transition.make({
    state: Row,
    input: Input,
    when: () => Expr.lit(true),
    apply: ({ state, input }) => [Transition.set(state.x, Num.mul(state.x, input.flt))],
  })
  const pgTbl = pgTable('h2_flt', {
    id: pgText('id').primaryKey(),
    x: pgDouble('x'),
    y: pgDouble('y'),
  })
  const sqTbl = sqliteTable('h2_flt', {
    id: sqText('id').primaryKey(),
    x: sqReal('x'),
    y: sqReal('y'),
  })

  it('handles tiny float products in Sql.toValue, Sql.toWhere, Drizzle.toWhere, Sql.toUpdate, and Drizzle.toUpdate', async () => {
    const sample = { id: 'a', x: 1e-200, y: 1e-200 }
    const overflowSample = { id: 'b', x: 1e10, y: 1e10 }

    const eCoalesce = Opt.getOrElse(Num.mul(P.x, P.y), 0)
    const eEq = Eq.is(Num.mul(P.x, 1e-200), 0)

    expect(Result.getOrThrow(Expr.evalResult(eCoalesce, { row: sample }))).toBe(0)
    expect(Result.getOrThrow(Expr.evalResult(eEq, { row: sample }))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(eCoalesce, { row: overflowSample }))).toBe(true)

    const stepped = Result.getOrThrow(Transition.step(mulUpdate, sample, { flt: 1e-200 }))
    expect(stepped.state.x).toBe(0)

    await pg.exec(`
      DROP TABLE IF EXISTS "h2_flt";
      CREATE TABLE "h2_flt" ("id" TEXT PRIMARY KEY, "x" DOUBLE PRECISION, "y" DOUBLE PRECISION);
      INSERT INTO "h2_flt" VALUES ('a', 1e-200, 1e-200), ('b', 1e10, 1e10);
    `)
    lite.exec(`
      DROP TABLE IF EXISTS "h2_flt";
      CREATE TABLE "h2_flt" ("id" TEXT PRIMARY KEY, "x" REAL, "y" REAL);
    `)
    lite
      .prepare('INSERT INTO "h2_flt" VALUES (?, ?, ?), (?, ?, ?)')
      .run('a', 1e-200, 1e-200, 'b', 1e10, 1e10)

    const dbPg = drizzlePg({ client: pg })
    const dbSq = drizzleSqlite({ client: lite })

    const pgVal = Result.getOrThrow(Sql.toValue(eCoalesce, { dialect: 'postgres' }))
    const pgValRows = (
      await pg.query<{ readonly id: string; readonly out: number | null }>(
        `SELECT "id", (${pgVal.text}) AS "out" FROM "h2_flt" ORDER BY "id"`,
        [...pgVal.params],
      )
    ).rows
    expect(pgValRows).toEqual([
      { id: 'a', out: 0 },
      { id: 'b', out: null },
    ])

    const pgWhere = Result.getOrThrow(Sql.toWhere(eEq, { dialect: 'postgres' }))
    const pgWhereIds = (
      await pg.query<{ readonly id: string }>(
        `SELECT "id" FROM "h2_flt" WHERE ${pgWhere.text} ORDER BY "id"`,
        [...pgWhere.params],
      )
    ).rows.map(r => r.id)
    expect(pgWhereIds).toEqual(['a'])

    const drPgWhere = Result.getOrThrow(Drizzle.toWhere(eEq, pgTbl, { dialect: 'postgres' }))
    expect(
      (await dbPg.select({ id: pgTbl.id }).from(pgTbl).where(drPgWhere)).map(r => r.id),
    ).toEqual(['a'])

    const drSqWhere = Result.getOrThrow(Drizzle.toWhere(eEq, sqTbl, { dialect: 'sqlite' }))
    expect(
      dbSq
        .select({ id: sqTbl.id })
        .from(sqTbl)
        .where(drSqWhere)
        .all()
        .map(r => r.id),
    ).toEqual(['a'])

    const pgUpd = Result.getOrThrow(
      Sql.toUpdate('h2_flt', mulUpdate, { flt: 1e-200 }, { dialect: 'postgres' }),
    )
    await pg.query(pgUpd.text, [...pgUpd.params])
    expect(
      (
        await pg.query<{ readonly id: string; readonly x: number }>(
          'SELECT "id", "x" FROM "h2_flt" ORDER BY "id"',
        )
      ).rows,
    ).toEqual([
      { id: 'a', x: 0 },
      { id: 'b', x: 1e-190 },
    ])

    await pg.exec(`UPDATE "h2_flt" SET "x" = 1e-200 WHERE "id" = 'a'`)
    const drPgUpd = Result.getOrThrow(
      Drizzle.toUpdate(mulUpdate, { flt: 1e-200 }, pgTbl, { dialect: 'postgres' }),
    )
    await dbPg.update(pgTbl).set(drPgUpd.set).where(drPgUpd.where)
    expect(
      (await pg.query<{ readonly x: number }>(`SELECT "x" FROM "h2_flt" WHERE "id" = 'a'`)).rows[0]
        ?.x,
    ).toBe(0)
  })
})

describe('H3: Num.neg normalizes -0 to 0 on float columns', () => {
  const Row = Schema.Struct({ id: Schema.String, x: Schema.Finite })
  const P = Path.forEnv({ row: Row }).row
  const negUpdate = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [Transition.set(state.x, Num.neg(state.x))],
  })
  const pgTbl = pgTable('h3_neg', { id: pgText('id').primaryKey(), x: pgDouble('x') })
  const sqTbl = sqliteTable('h3_neg', { id: sqText('id').primaryKey(), x: sqReal('x') })

  it('produces +0 rather than -0 in Sql.toValue, Sql.toUpdate, and Drizzle.toUpdate on Postgres and SQLite', async () => {
    const evalNeg = Result.getOrThrow(Expr.evalResult(Num.neg(P.x), { row: { id: 'r1', x: 0 } }))
    expect(Object.is(evalNeg, 0)).toBe(true)

    await pg.exec(`
      DROP TABLE IF EXISTS "h3_neg";
      CREATE TABLE "h3_neg" ("id" TEXT PRIMARY KEY, "x" DOUBLE PRECISION);
      INSERT INTO "h3_neg" VALUES ('r1', 0);
    `)
    lite.exec(`
      DROP TABLE IF EXISTS "h3_neg";
      CREATE TABLE "h3_neg" ("id" TEXT PRIMARY KEY, "x" REAL);
    `)
    lite.prepare('INSERT INTO "h3_neg" VALUES (?, ?)').run('r1', 0)

    for (const expr of [Num.neg(P.x), Opt.getOrElse(Num.neg(P.x), 0)]) {
      const pgVal = Result.getOrThrow(Sql.toValue(expr, { dialect: 'postgres' }))
      const outPg = (
        await pg.query<{ readonly out: number }>(`SELECT (${pgVal.text}) AS "out" FROM "h3_neg"`, [
          ...pgVal.params,
        ])
      ).rows[0]?.out
      expect(Object.is(outPg, 0)).toBe(true)

      const sqVal = Result.getOrThrow(Sql.toValue(expr, { dialect: 'sqlite' }))
      const outSq = runLite(`SELECT (${sqVal.text}) AS "out" FROM "h3_neg"`, sqVal.params)[0]?.out
      expect(Object.is(outSq, 0)).toBe(true)
    }

    const pgUpd = Result.getOrThrow(Sql.toUpdate('h3_neg', negUpdate, {}, { dialect: 'postgres' }))
    await pg.query(pgUpd.text, [...pgUpd.params])
    const pgRow = (await pg.query<{ readonly x: number }>('SELECT "x" FROM "h3_neg"')).rows[0]
    expect(Object.is(pgRow?.x, 0)).toBe(true)

    await pg.exec(`UPDATE "h3_neg" SET "x" = 0`)
    const dbPg = drizzlePg({ client: pg })
    const drPgUpd = Result.getOrThrow(
      Drizzle.toUpdate(negUpdate, {}, pgTbl, { dialect: 'postgres' }),
    )
    await dbPg.update(pgTbl).set(drPgUpd.set).where(drPgUpd.where)
    const drPgRow = (await pg.query<{ readonly x: number }>('SELECT "x" FROM "h3_neg"')).rows[0]
    expect(Object.is(drPgRow?.x, 0)).toBe(true)

    const dbSq = drizzleSqlite({ client: lite })
    const drSqUpd = Result.getOrThrow(Drizzle.toUpdate(negUpdate, {}, sqTbl, { dialect: 'sqlite' }))
    dbSq.update(sqTbl).set(drSqUpd.set).where(drSqUpd.where).run()
    expect(Object.is(runLite('SELECT "x" FROM "h3_neg"')[0]?.x, 0)).toBe(true)
  })
})

describe('H4: Opt.getOrElse(null, null) lowers to bare NULL rather than text-typed COALESCE(NULL, NULL)', () => {
  const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const P = Path.forEnv({ row: Row }).row
  const pgTbl = pgTable('h4_null', { id: pgText('id').primaryKey(), n: pgInt('n') })
  const sqTbl = sqliteTable('h4_null', { id: sqText('id').primaryKey(), n: sqInt('n') })

  it('works inside arithmetic and equality on Postgres and SQLite', async () => {
    const nullCoalesce = Opt.getOrElse(Expr.lit(null), Expr.lit(null))
    const nestedNull = Opt.getOrElse(nullCoalesce, Expr.lit(null))
    const addExpr = Num.add(P.n, nullCoalesce)
    const eqExpr = Eq.is(P.n, nullCoalesce)
    const nestedEq = Eq.is(P.n, nestedNull)

    expect(Result.getOrThrow(Expr.evalResult(addExpr, { row: { id: 'a', n: 10 } }))).toBe(null)
    expect(Result.getOrThrow(Expr.evalResult(eqExpr, { row: { id: 'a', n: 10 } }))).toBe(false)

    await pg.exec(`
      DROP TABLE IF EXISTS "h4_null";
      CREATE TABLE "h4_null" ("id" TEXT PRIMARY KEY, "n" INTEGER);
      INSERT INTO "h4_null" VALUES ('a', 10);
    `)
    lite.exec(`
      DROP TABLE IF EXISTS "h4_null";
      CREATE TABLE "h4_null" ("id" TEXT PRIMARY KEY, "n" INTEGER);
    `)
    lite.prepare('INSERT INTO "h4_null" VALUES (?, ?)').run('a', 10)

    const pgAdd = Result.getOrThrow(Sql.toValue(addExpr, { dialect: 'postgres' }))
    expect(
      (
        await pg.query<{ readonly out: number | null }>(
          `SELECT (${pgAdd.text}) AS "out" FROM "h4_null"`,
          [...pgAdd.params],
        )
      ).rows[0]?.out,
    ).toBe(null)

    const dbPg = drizzlePg({ client: pg })
    const dbSq = drizzleSqlite({ client: lite })
    for (const expr of [eqExpr, nestedEq]) {
      const pgVal = Result.getOrThrow(Sql.toValue(expr, { dialect: 'postgres' }))
      expect(
        (
          await pg.query<{ readonly out: boolean }>(
            `SELECT (${pgVal.text}) AS "out" FROM "h4_null"`,
            [...pgVal.params],
          )
        ).rows[0]?.out,
      ).toBe(false)

      const pgWhere = Result.getOrThrow(Sql.toWhere(expr, { dialect: 'postgres' }))
      expect(
        (await pg.query(`SELECT "id" FROM "h4_null" WHERE ${pgWhere.text}`, [...pgWhere.params]))
          .rows,
      ).toEqual([])

      const drPg = Result.getOrThrow(Drizzle.toWhere(expr, pgTbl, { dialect: 'postgres' }))
      expect(await dbPg.select({ id: pgTbl.id }).from(pgTbl).where(drPg)).toEqual([])

      const drSq = Result.getOrThrow(Drizzle.toWhere(expr, sqTbl, { dialect: 'sqlite' }))
      expect(dbSq.select({ id: sqTbl.id }).from(sqTbl).where(drSq).all()).toEqual([])
    }
  })
})

describe('H5: Sql.toCheck and Drizzle.toCheck resolve flattened struct presence columns for NullOr/Option/optionalKey(Struct)', () => {
  const Inner = Schema.Struct({ zip: Schema.Int.check(Schema.isGreaterThan(0)) })
  const schemas = [
    ['NullOr', Schema.Struct({ addr: Schema.NullOr(Inner) })],
    ['Option', Schema.Struct({ addr: Schema.Option(Inner) })],
    ['optionalKey', Schema.Struct({ addr: Schema.optionalKey(Inner) })],
  ] as const

  const pgTbl = pgTable('h5_chk', { addr_zip: pgInt('addr_zip') })
  const sqTbl = sqliteTable('h5_chk', { addr_zip: sqInt('addr_zip') })

  it('emits valid CHECK DDL referencing flattened columns on SQLite and Postgres, and succeeds in Drizzle.toCheck', async () => {
    for (const [label, schema] of schemas) {
      const sqCheck = Result.getOrThrow(Sql.toCheck(schema, { dialect: 'sqlite' }))
      expect(sqCheck, `sqlite ${label}`).not.toContain('"addr"')
      expect(sqCheck, `sqlite ${label}`).toContain('"addr_zip"')

      const db = new DatabaseSync(':memory:')
      db.exec(`CREATE TABLE "t" ("addr_zip" INTEGER, ${sqCheck})`)
      const ins = db.prepare('INSERT INTO "t" VALUES (?)')
      expect(() => ins.run(null), `sqlite ${label} null`).not.toThrow()
      expect(() => ins.run(5), `sqlite ${label} 5`).not.toThrow()
      expect(() => ins.run(0), `sqlite ${label} 0`).toThrow()
      expect(() => ins.run(-1), `sqlite ${label} -1`).toThrow()
      db.close()

      const pgCheck = Result.getOrThrow(Sql.toCheck(schema, { dialect: 'postgres' }))
      expect(pgCheck, `postgres ${label}`).not.toContain('"addr"')
      expect(pgCheck, `postgres ${label}`).toContain('"addr_zip"')

      await pg.exec(
        `DROP TABLE IF EXISTS "h5_t"; CREATE TABLE "h5_t" ("addr_zip" INTEGER, ${pgCheck});`,
      )
      await pg.query('INSERT INTO "h5_t" VALUES ($1)', [null])
      await pg.query('INSERT INTO "h5_t" VALUES ($1)', [5])
      await expect(pg.query('INSERT INTO "h5_t" VALUES ($1)', [0])).rejects.toThrow()
      await expect(pg.query('INSERT INTO "h5_t" VALUES ($1)', [-1])).rejects.toThrow()

      expect(
        Result.isSuccess(Drizzle.toCheck(schema, sqTbl, { dialect: 'sqlite' })),
        `drizzle sqlite ${label}`,
      ).toBe(true)
      expect(
        Result.isSuccess(Drizzle.toCheck(schema, pgTbl, { dialect: 'postgres' })),
        `drizzle postgres ${label}`,
      ).toBe(true)
    }
  })

  it('refuses with LowerUnsupportedError when a nullable struct has no presence column', () => {
    const AllNullable = Schema.Struct({
      addr: Schema.NullOr(
        Schema.Struct({ zip: Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))) }),
      ),
    })
    for (const dialect of dialects) {
      const res = Sql.toCheck(AllNullable, { dialect })
      expect(Result.isFailure(res), dialect).toBe(true)
      const dr = Drizzle.toCheck(AllNullable, dialect === 'postgres' ? pgTbl : sqTbl, { dialect })
      expect(Result.isFailure(dr), `drizzle ${dialect}`).toBe(true)
    }
  })
})

describe('H6: Sql.toCheck and Drizzle.toCheck refuse Arr.has subqueries inside CHECK', () => {
  const S1 = Schema.Struct({ tags: Schema.Array(Schema.String) }).pipe(
    Expr.refine(p => Arr.has(p.tags, 'admin')),
  )
  const S2 = Schema.Struct({ nums: Schema.Array(Schema.Number) }).pipe(
    Expr.refine(p => Arr.has(p.nums, 1)),
  )
  const sqS1 = sqliteTable('h6_s1', { tags: sqText('tags') })
  const sqS2 = sqliteTable('h6_s2', { nums: sqText('nums') })
  const pgS2 = pgTable('h6_s2', { nums: pgDouble('nums').array() })

  it('refuses SQLite Arr.has and Postgres Schema.Array(Schema.Number) Arr.has in CHECK, while Postgres string array works', async () => {
    expect(Result.isFailure(Sql.toCheck(S1, { dialect: 'sqlite' }))).toBe(true)
    expect(Result.isFailure(Drizzle.toCheck(S1, sqS1, { dialect: 'sqlite' }))).toBe(true)

    expect(Result.isFailure(Sql.toCheck(S2, { dialect: 'sqlite' }))).toBe(true)
    expect(Result.isFailure(Drizzle.toCheck(S2, sqS2, { dialect: 'sqlite' }))).toBe(true)
    expect(Result.isFailure(Sql.toCheck(S2, { dialect: 'postgres' }))).toBe(true)
    expect(Result.isFailure(Drizzle.toCheck(S2, pgS2, { dialect: 'postgres' }))).toBe(true)

    const pgS1Check = Result.getOrThrow(Sql.toCheck(S1, { dialect: 'postgres' }))
    await pg.exec(
      `DROP TABLE IF EXISTS "h6_s1"; CREATE TABLE "h6_s1" ("tags" TEXT[], ${pgS1Check});`,
    )
    await pg.query('INSERT INTO "h6_s1" VALUES ($1)', [['admin', 'user']])
    await expect(pg.query('INSERT INTO "h6_s1" VALUES ($1)', [['user']])).rejects.toThrow()
  })
})

describe('H7: presence does not select a union-of-structs field as a leaf scalar column', () => {
  const VarA = Schema.Struct({ _tag: Schema.Literal('A'), a: Schema.Int })
  const VarB = Schema.Struct({ _tag: Schema.Literal('B'), b: Schema.String })
  const Box = Schema.Struct({
    u: Schema.Union([VarA, VarB]),
    x: Schema.NullOr(Schema.Int),
    k: Schema.Int,
  })
  const Row = Schema.Struct({ id: Schema.String, box: Schema.NullOr(Box) })
  const P = Path.forEnv({ row: Row }).row
  const writeBoxX = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [Transition.set(state.box.x, 42)],
  })
  const pgTbl = pgTable('h7_box', {
    id: pgText('id').primaryKey(),
    box_u__tag: pgText('box_u__tag'),
    box_u_a: pgInt('box_u_a'),
    box_u_b: pgText('box_u_b'),
    box_x: pgInt('box_x'),
    box_k: pgInt('box_k'),
  })
  const sqTbl = sqliteTable('h7_box', {
    id: sqText('id').primaryKey(),
    box_u__tag: sqText('box_u__tag'),
    box_u_a: sqInt('box_u_a'),
    box_u_b: sqText('box_u_b'),
    box_x: sqInt('box_x'),
    box_k: sqInt('box_k'),
  })

  it('resolves presence to box_u__tag for Opt.isNone and updates under nullable structs on SQLite and Postgres', async () => {
    lite.exec(`
      DROP TABLE IF EXISTS "h7_box";
      CREATE TABLE "h7_box" ("id" TEXT PRIMARY KEY, "box_u__tag" TEXT, "box_u_a" INTEGER, "box_u_b" TEXT, "box_x" INTEGER, "box_k" INTEGER);
    `)
    lite
      .prepare('INSERT INTO "h7_box" VALUES (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?)')
      .run('r1', null, null, null, null, null, 'r2', 'A', 10, null, 1, 2)

    await pg.exec(`
      DROP TABLE IF EXISTS "h7_box";
      CREATE TABLE "h7_box" ("id" TEXT PRIMARY KEY, "box_u__tag" TEXT, "box_u_a" INTEGER, "box_u_b" TEXT, "box_x" INTEGER, "box_k" INTEGER);
      INSERT INTO "h7_box" VALUES ('r1', NULL, NULL, NULL, NULL, NULL), ('r2', 'A', 10, NULL, 1, 2);
    `)

    const sqWhere = Result.getOrThrow(Sql.toWhere(Opt.isNone(P.box), { dialect: 'sqlite' }))
    expect(sqWhere.text).not.toContain('"box_u"')
    expect(runLite(`SELECT "id" FROM "h7_box" WHERE ${sqWhere.text}`, sqWhere.params)).toEqual([
      { id: 'r1' },
    ])

    const pgWhere = Result.getOrThrow(Sql.toWhere(Opt.isNone(P.box), { dialect: 'postgres' }))
    expect(pgWhere.text).not.toContain('"box_u"')
    expect(
      (
        await pg.query<{ readonly id: string }>(`SELECT "id" FROM "h7_box" WHERE ${pgWhere.text}`, [
          ...pgWhere.params,
        ])
      ).rows,
    ).toEqual([{ id: 'r1' }])

    const dbSq = drizzleSqlite({ client: lite })
    const dbPg = drizzlePg({ client: pg })
    const drSqWhere = Result.getOrThrow(
      Drizzle.toWhere(Opt.isNone(P.box), sqTbl, { dialect: 'sqlite' }),
    )
    expect(dbSq.select({ id: sqTbl.id }).from(sqTbl).where(drSqWhere).all()).toEqual([{ id: 'r1' }])
    const drPgWhere = Result.getOrThrow(
      Drizzle.toWhere(Opt.isNone(P.box), pgTbl, { dialect: 'postgres' }),
    )
    expect(await dbPg.select({ id: pgTbl.id }).from(pgTbl).where(drPgWhere)).toEqual([{ id: 'r1' }])

    const sqUpd = Result.getOrThrow(Sql.toUpdate('h7_box', writeBoxX, {}, { dialect: 'sqlite' }))
    lite.prepare(sqUpd.text).run(...sqUpd.params)
    expect(runLite('SELECT "id", "box_x" FROM "h7_box" ORDER BY "id"')).toEqual([
      { id: 'r1', box_x: null },
      { id: 'r2', box_x: 42 },
    ])

    const pgUpd = Result.getOrThrow(Sql.toUpdate('h7_box', writeBoxX, {}, { dialect: 'postgres' }))
    await pg.query(pgUpd.text, [...pgUpd.params])
    expect((await pg.query('SELECT "id", "box_x" FROM "h7_box" ORDER BY "id"')).rows).toEqual([
      { id: 'r1', box_x: null },
      { id: 'r2', box_x: 42 },
    ])
  })

  it('skips an untagged union of structs to find a scalar presence column, and refuses when none exists', () => {
    const Untagged = Schema.Union([
      Schema.Struct({ a: Schema.Int }),
      Schema.Struct({ b: Schema.String }),
    ])
    const WithScalar = Schema.Struct({
      box: Schema.NullOr(Schema.Struct({ u: Untagged, k: Schema.Int })),
    })
    const WithoutScalar = Schema.Struct({
      box: Schema.NullOr(Schema.Struct({ u: Untagged, x: Schema.NullOr(Schema.Int) })),
    })
    const p1 = Path.forEnv({ row: WithScalar }).row
    const p2 = Path.forEnv({ row: WithoutScalar }).row

    const ok = Result.getOrThrow(Sql.toWhere(Opt.isNone(p1.box), { dialect: 'sqlite' }))
    expect(ok.text).toContain('"box_k"')
    expect(ok.text).not.toContain('"box_u"')

    expect(Result.isFailure(Sql.toWhere(Opt.isNone(p2.box), { dialect: 'sqlite' }))).toBe(true)
  })
})

describe('H8: Sql and Drizzle refuse colliding column names inside related-row bodies', () => {
  const Parent = Schema.Struct({ id: Schema.String })
  const Child = Schema.Struct({
    parentId: Schema.String,
    a_b: Schema.Int,
    a: Schema.Struct({ b: Schema.Int }),
  })
  const rel = Relation.define({
    name: 'h8_colrel',
    parent: Parent,
    child: Child,
    foreignKey: c => c.parentId,
  })
  const P = Path.forEnv({ row: Parent }).row
  const pred = Relation.any(P, rel, c => Eq.is(c.a_b, c.a.b))
  const splitPred = Bool.and(
    Relation.any(P, rel, c => Eq.is(c.a_b, 1)),
    Relation.any(P, rel, c => Eq.is(c.a.b, 2)),
  )

  const pgParent = pgTable('h8_nodes', { id: pgText('id').primaryKey() })
  const pgChild = pgTable('h8_colchild', { parentId: pgText('parentId'), a_b: pgInt('a_b') })
  const sqParent = sqliteTable('h8_nodes', { id: sqText('id').primaryKey() })
  const sqChild = sqliteTable('h8_colchild', { parentId: sqText('parentId'), a_b: sqInt('a_b') })

  it('refuses a_b vs a.b collisions in Sql.toWhere and Drizzle.toWhere on both dialects', () => {
    for (const expr of [pred, splitPred]) {
      for (const dialect of dialects) {
        const sqlRes = Sql.toWhere(expr, {
          dialect,
          table: 'h8_nodes',
          relations: [[rel, { table: 'h8_colchild', foreignKey: 'parentId' }]],
        })
        expect(Result.isFailure(sqlRes), `sql ${dialect}`).toBe(true)

        const drRes =
          dialect === 'postgres'
            ? Drizzle.toWhere(expr, pgParent, {
                dialect,
                relations: [[rel, { table: pgChild, foreignKey: pgChild.parentId }]],
              })
            : Drizzle.toWhere(expr, sqParent, {
                dialect,
                relations: [[rel, { table: sqChild, foreignKey: sqChild.parentId }]],
              })
        expect(Result.isFailure(drRes), `drizzle ${dialect}`).toBe(true)
      }
    }
  })
})

describe('H9: lowerRows refuses min and max over non-numeric related columns', () => {
  const Parent = Schema.Struct({ id: Schema.String })
  const Child = Schema.Struct({
    id: Schema.String,
    pid: Schema.String,
    s: Schema.String,
    b: Schema.Boolean,
  })
  const rel = Relation.define({
    name: 'h9_ch',
    parent: Parent,
    child: Child,
    foreignKey: c => c.pid,
  })
  const P = Path.forEnv({ row: Parent }).row

  const pgParent = pgTable('h9_p', { id: pgText('id').primaryKey() })
  const pgChild = pgTable('h9_c', {
    id: pgText('id').primaryKey(),
    pid: pgText('pid'),
    s: pgText('s'),
    b: pgBool('b'),
  })
  const sqParent = sqliteTable('h9_p', { id: sqText('id').primaryKey() })
  const sqChild = sqliteTable('h9_c', {
    id: sqText('id').primaryKey(),
    pid: sqText('pid'),
    s: sqText('s'),
    b: sqInt('b', { mode: 'boolean' }),
  })

  it('refuses related min/max on text and boolean columns on SQLite and Postgres', () => {
    const binder = Node.binder()
    const minStr = wrap<{ readonly row: typeof Parent.Type }, unknown>(
      Node.Rows({
        fold: minFold,
        over: Node.RowsOver.Related({ of: Path.nodeOf(P), relation: rel }),
        where: Option.none(),
        value: Option.some(
          describedPath({ segments: ['s'], ast: Option.some(Schema.String.ast), bound: binder }),
        ),
        set: [],
        binder,
      }),
    )
    const maxBool = wrap<{ readonly row: typeof Parent.Type }, unknown>(
      Node.Rows({
        fold: maxFold,
        over: Node.RowsOver.Related({ of: Path.nodeOf(P), relation: rel }),
        where: Option.none(),
        value: Option.some(
          describedPath({ segments: ['b'], ast: Option.some(Schema.Boolean.ast), bound: binder }),
        ),
        set: [],
        binder,
      }),
    )

    const env = {
      row: Relation.withRows({ id: 'p1' }, rel, [{ id: 'c1', pid: 'p1', s: '123', b: true }]),
    }
    expect(Result.isFailure(Expr.evalResult(minStr, env))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(maxBool, env))).toBe(true)

    for (const term of [minStr, maxBool]) {
      for (const dialect of dialects) {
        const valRes = Sql.toValue(term, {
          dialect,
          table: 'h9_p',
          relations: [[rel, { table: 'h9_c', foreignKey: 'pid' }]],
        })
        expect(Result.isFailure(valRes), `Sql.toValue ${dialect}`).toBe(true)

        const pred = Opt.isNone(term)
        const drRes =
          dialect === 'postgres'
            ? Drizzle.toWhere(pred, pgParent, {
                dialect,
                relations: [[rel, { table: pgChild, foreignKey: pgChild.pid }]],
              })
            : Drizzle.toWhere(pred, sqParent, {
                dialect,
                relations: [[rel, { table: sqChild, foreignKey: sqChild.pid }]],
              })
        expect(Result.isFailure(drRes), `Drizzle.toWhere ${dialect}`).toBe(true)
      }
    }
  })
})

describe('H10: Sql and Drizzle refuse rows.reduce without full commutative-monoid identity claims', () => {
  const Parent = Schema.Struct({ id: Schema.String })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, v: Schema.Int })
  const rel = Relation.define({
    name: 'h10_items',
    parent: Parent,
    child: Child,
    foreignKey: c => c.pid,
  })
  const P = Path.forEnv({ row: Parent }).row

  const noIdOp = Operation.define({
    id: 'h10.sumNoId',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
  })
  const leftOnlyOp = Operation.define({
    id: 'h10.leftOnly',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'left' } },
  })
  const nonCommOp = Operation.define({
    id: 'h10.nonComm',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    claims: { associative: true, identity: { value: 0, side: 'both' } },
  })
  const { piece } = OperationSql
  const foreign = OperationSql.lowerings(
    ...[noIdOp, leftOnlyOp, nonCommOp].map(op =>
      OperationSql.lowering(op, {
        sqlite: (a, b) => piece`(${a} + ${b})`,
        postgres: (a, b) => piece`(${a} + ${b})`,
        aggregate: { sqlite: x => piece`SUM(${x})`, postgres: x => piece`SUM(${x})` },
      }),
    ),
  )

  const pgParent = pgTable('h10_p', { id: pgText('id').primaryKey() })
  const pgChild = pgTable('h10_c', {
    id: pgText('id').primaryKey(),
    pid: pgText('pid'),
    v: pgInt('v'),
  })
  const sqParent = sqliteTable('h10_p', { id: sqText('id').primaryKey() })
  const sqChild = sqliteTable('h10_c', {
    id: sqText('id').primaryKey(),
    pid: sqText('pid'),
    v: sqInt('v'),
  })

  it('refuses rows.reduce when identity, two-sidedness, or commutativity is missing', () => {
    for (const op of [noIdOp, leftOnlyOp, nonCommOp]) {
      const binder = Node.binder()
      const reduced = wrap<{ readonly row: typeof Parent.Type }, number | null>(
        Node.Rows({
          fold: reduceFold,
          over: Node.RowsOver.Related({ of: Path.nodeOf(P), relation: rel }),
          where: Option.none(),
          value: Option.some(
            describedPath({ segments: ['v'], ast: Option.some(Schema.Int.ast), bound: binder }),
          ),
          set: [],
          op: op.descriptor,
          binder,
        }),
      )
      for (const dialect of dialects) {
        const valRes = Sql.toValue(reduced, {
          dialect,
          table: 'h10_p',
          relations: [[rel, { table: 'h10_c', foreignKey: 'pid' }]],
          foreign,
        })
        expect(Result.isFailure(valRes), `${op.descriptor.id} Sql.toValue ${dialect}`).toBe(true)

        const pred = Eq.equals(reduced, 7)
        const drRes =
          dialect === 'postgres'
            ? Drizzle.toWhere(pred, pgParent, {
                dialect,
                relations: [[rel, { table: pgChild, foreignKey: pgChild.pid }]],
                foreign,
              })
            : Drizzle.toWhere(pred, sqParent, {
                dialect,
                relations: [[rel, { table: sqChild, foreignKey: sqChild.pid }]],
                foreign,
              })
        expect(Result.isFailure(drRes), `${op.descriptor.id} Drizzle.toWhere ${dialect}`).toBe(true)
      }
    }
  })
})

describe('H11: oneKind refuses heterogeneous If and Match arms involving array or unknown kinds', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    b: Schema.Boolean,
    tags: Schema.Array(Schema.String),
    nums: Schema.Array(Schema.Int),
    n: Schema.Int,
    tag: Schema.Literals(['a', 'b']),
  })
  const P = Path.forEnv({ row: Row }).row

  it('refuses array-vs-scalar, different-element arrays, and unknown-vs-scalar in If and Match', () => {
    const cond = Path.nodeOf(P.b)
    const tags = Path.nodeOf(P.tags)
    const n = Path.nodeOf(P.n)
    const mixedCases = [
      [
        'If(b, tags, n)',
        wrap<{ readonly row: typeof Row.Type }, unknown>(
          Node.If({ cond, then: tags, otherwise: n }),
        ),
      ],
      [
        'If(b, tags, nums)',
        wrap<{ readonly row: typeof Row.Type }, unknown>(
          Node.If({ cond, then: tags, otherwise: Path.nodeOf(P.nums) }),
        ),
      ],
      [
        'Match(tag, tags | n)',
        wrap<{ readonly row: typeof Row.Type }, unknown>(
          Node.Match({
            on: Path.nodeOf(P.tag),
            cases: [
              ['a', tags],
              ['b', n],
            ],
            otherwise: Option.none(),
          }),
        ),
      ],
      [
        'If(b, untyped, n)',
        wrap<{ readonly row: typeof Row.Type }, unknown>(
          Node.If({
            cond,
            then: Node.Path({ segments: ['row', 'tags'], ast: Option.none() }),
            otherwise: n,
          }),
        ),
      ],
    ] as const

    for (const [label, expr] of mixedCases) {
      for (const dialect of dialects) {
        expect(Result.isFailure(Sql.toValue(expr, { dialect })), `${label} ${dialect}`).toBe(true)
      }
    }

    const sameArrayKind = wrap<{ readonly row: typeof Row.Type }, unknown>(
      Node.If({ cond, then: tags, otherwise: Node.Lit({ value: ['x'] }) }),
    )
    for (const dialect of dialects) {
      expect(
        Result.isSuccess(Sql.toValue(sameArrayKind, { dialect })),
        `same array ${dialect}`,
      ).toBe(true)
    }
  })
})

describe('H13: Sql.toUpdate and Drizzle.toUpdate refuse writes to declared Sets.of columns', () => {
  const State = Schema.Struct({ id: Schema.String, tags: Sets.of(Schema.String) })
  const Input = Schema.Struct({ tags: Schema.Array(Schema.String) })
  const writeSet = Transition.make({
    state: State,
    input: Input,
    when: () => Expr.lit(true),
    apply: ({ state, input }) => [Transition.set(state.tags, input.tags)],
  })
  const pgTbl = pgTable('h13_sets', { id: pgText('id').primaryKey(), tags: pgText('tags').array() })
  const sqTbl = sqliteTable('h13_sets', { id: sqText('id').primaryKey(), tags: sqText('tags') })

  it('refuses with LowerUnsupportedError on SQLite and Postgres rather than writing uncanonicalized arrays', () => {
    const stepped = Result.getOrThrow(
      Transition.step(writeSet, { id: 'a', tags: new Set(['z']) }, { tags: ['b', 'a', 'a'] }),
    )
    expect(stepped.state.tags.size).toBe(2)

    // An array literal can also fail later, after losing the set's storage rule.
    const refusal = {
      failure: {
        _tag: 'LowerUnsupportedError',
        parts: [
          { detail: expect.stringContaining('the write of tags: a declared set or keyed list') },
        ],
      },
    }
    for (const dialect of dialects) {
      const sqlUpd = Sql.toUpdate('h13_sets', writeSet, { tags: ['b', 'a', 'a'] }, { dialect })
      expect(sqlUpd, `Sql.toUpdate ${dialect}`).toMatchObject(refusal)

      const drUpd = Drizzle.toUpdate(
        writeSet,
        { tags: ['b', 'a', 'a'] },
        dialect === 'postgres' ? pgTbl : sqTbl,
        { dialect },
      )
      expect(drUpd, `Drizzle.toUpdate ${dialect}`).toMatchObject(refusal)
    }
  })
})

describe('H14: Sql.toUpdate and Drizzle.toUpdate expand whole writes to Schema.Option(Struct) into flattened columns', () => {
  const Box = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const State = Schema.Struct({ id: Schema.String, opt: Schema.Option(Box) })
  const clearOpt = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [Transition.set(state.opt, null)],
  })
  const setOptLit = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [Transition.set(state.opt, { a: 7, b: 8 })],
  })
  const setOptRec = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [Transition.set(state.opt, Rec.make(Box, { a: 3, b: 4 }))],
  })
  const pgTbl = pgTable('h14_opt', {
    id: pgText('id').primaryKey(),
    opt_a: pgInt('opt_a'),
    opt_b: pgInt('opt_b'),
  })
  const sqTbl = sqliteTable('h14_opt', {
    id: sqText('id').primaryKey(),
    opt_a: sqInt('opt_a'),
    opt_b: sqInt('opt_b'),
  })

  it('writes flattened opt_a/opt_b columns for null, Option.some, and Rec.make on SQLite and Postgres', async () => {
    const cleared = Result.getOrThrow(
      Transition.step(clearOpt, { id: '1', opt: Option.some({ a: 1, b: 2 }) }, {}),
    )
    expect(Option.isNone(cleared.state.opt)).toBe(true)

    lite.exec(`
      DROP TABLE IF EXISTS "h14_opt";
      CREATE TABLE "h14_opt" ("id" TEXT PRIMARY KEY, "opt_a" INTEGER, "opt_b" INTEGER);
    `)
    lite.prepare('INSERT INTO "h14_opt" VALUES (?, ?, ?)').run('1', 1, 2)

    await pg.exec(`
      DROP TABLE IF EXISTS "h14_opt";
      CREATE TABLE "h14_opt" ("id" TEXT PRIMARY KEY, "opt_a" INTEGER, "opt_b" INTEGER);
      INSERT INTO "h14_opt" VALUES ('1', 1, 2);
    `)

    const dbSq = drizzleSqlite({ client: lite })
    const dbPg = drizzlePg({ client: pg })

    for (const [label, tr, expA, expB] of [
      ['null', clearOpt, null, null],
      ['literal struct', setOptLit, 7, 8],
      ['Rec.make', setOptRec, 3, 4],
    ] as const) {
      const sqUpd = Result.getOrThrow(Sql.toUpdate('h14_opt', tr, {}, { dialect: 'sqlite' }))
      lite.prepare(sqUpd.text).run(...sqUpd.params)
      expect(runLite('SELECT "opt_a", "opt_b" FROM "h14_opt"'), `sqlite sql ${label}`).toEqual([
        { opt_a: expA, opt_b: expB },
      ])

      const pgUpd = Result.getOrThrow(Sql.toUpdate('h14_opt', tr, {}, { dialect: 'postgres' }))
      await pg.query(pgUpd.text, [...pgUpd.params])
      expect(
        (await pg.query('SELECT "opt_a", "opt_b" FROM "h14_opt"')).rows,
        `pg sql ${label}`,
      ).toEqual([{ opt_a: expA, opt_b: expB }])

      const drSqUpd = Result.getOrThrow(Drizzle.toUpdate(tr, {}, sqTbl, { dialect: 'sqlite' }))
      dbSq.update(sqTbl).set(drSqUpd.set).where(drSqUpd.where).run()
      expect(runLite('SELECT "opt_a", "opt_b" FROM "h14_opt"'), `sqlite drizzle ${label}`).toEqual([
        { opt_a: expA, opt_b: expB },
      ])

      const drPgUpd = Result.getOrThrow(Drizzle.toUpdate(tr, {}, pgTbl, { dialect: 'postgres' }))
      await dbPg.update(pgTbl).set(drPgUpd.set).where(drPgUpd.where)
      expect(
        (await pg.query('SELECT "opt_a", "opt_b" FROM "h14_opt"')).rows,
        `pg drizzle ${label}`,
      ).toEqual([{ opt_a: expA, opt_b: expB }])
    }
  })
})
