import { PGlite } from '@electric-sql/pglite'
import { pgTable, integer as pgInt } from 'drizzle-orm/pg-core'
import { sqliteTable, integer as sqInt } from 'drizzle-orm/sqlite-core'
import { Result, Schema } from 'effect'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as Drizzle from '../src/index.js'
import * as Expr from '../../metakit/src/expr.js'
import * as Node from '../../metakit/src/node.js'
import * as Operation from '../../metakit/src/operation.js'
import { lowering, lowerings, piece } from '../../metakit/src/operationSql.js'
import * as Arr from '../../metakit/src/ops/arr.js'
import * as Eq from '../../metakit/src/ops/eq.js'
import * as Ord from '../../metakit/src/ops/ord.js'
import * as Str from '../../metakit/src/ops/str.js'
import { LowerUnsupportedError } from '../../metakit/src/passes/error.js'
import * as Path from '../../metakit/src/path.js'
import * as Relation from '../../metakit/src/relation.js'
import * as Sets from '../../metakit/src/ops/set.js'
import * as Sql from '../../metakit/src/sql.js'

const sqliteParams = (params: ReadonlyArray<unknown>): Array<SQLInputValue> =>
  params as Array<SQLInputValue>

describe('SQL toWhere / toValue / toCheck soundness (H1-H4)', () => {
  let pg: PGlite
  let lite: DatabaseSync

  beforeAll(async () => {
    pg = await PGlite.create()
    lite = new DatabaseSync(':memory:')
  })

  afterAll(async () => {
    await pg.close()
    lite.close()
  })

  describe('H1: Arr.at screens Postgres NaN/Infinity and SQLite NUL in toWhere, toValue, and toCheck', () => {
    it('screens Postgres NaN and Infinity for Arr.at on Schema.Array(Schema.Number)', async () => {
      const Row = Schema.Struct({ id: Schema.Int, nums: Schema.Array(Schema.Number) })
      const p = Path.forSchema(Schema.Struct({ row: Row })).row

      await pg.exec(`
        DROP TABLE IF EXISTS "h1_nums";
        CREATE TABLE "h1_nums" ("id" INTEGER PRIMARY KEY, "nums" DOUBLE PRECISION[]);
        INSERT INTO "h1_nums" VALUES
          (1, ARRAY['NaN'::float8]),
          (2, ARRAY['Infinity'::float8]),
          (3, ARRAY[5.0::float8]);
      `)

      const rows = [
        { id: 1, nums: [Number.NaN] },
        { id: 2, nums: [Number.POSITIVE_INFINITY] },
        { id: 3, nums: [5] },
      ]

      const gtZero = Ord.gt(Arr.at(p.nums, 0), 0)
      const selfEq = Eq.equals(Arr.at(p.nums, 0), Arr.at(p.nums, 0))
      const inList = Eq.among(Arr.at(p.nums, 0), [1, 2])

      for (const [label, pred] of [
        ['gt', gtZero],
        ['equals', selfEq],
        ['among', inList],
      ] as const) {
        const expectedIds = rows
          .filter(row => {
            const r = Expr.evalResult(pred, { row })
            return Result.isSuccess(r) && r.success === true
          })
          .map(r => r.id)
        const expectedVals = rows.map(row => {
          const r = Expr.evalResult(pred, { row })
          return [row.id, Result.isSuccess(r) ? r.success : null] as const
        })

        const where = Result.getOrThrow(Sql.toWhere(pred, { dialect: 'postgres' }))
        const gotIds = (
          await pg.query<{ id: number }>(
            `SELECT "id" FROM "h1_nums" WHERE ${where.text} ORDER BY "id"`,
            [...where.params],
          )
        ).rows.map(r => r.id)
        expect(gotIds, `toWhere ${label}`).toEqual(expectedIds)

        const val = Result.getOrThrow(Sql.toValue(pred, { dialect: 'postgres' }))
        const gotVals = (
          await pg.query<{ id: number; v: boolean | null }>(
            `SELECT "id", (${val.text}) AS "v" FROM "h1_nums" ORDER BY "id"`,
            [...val.params],
          )
        ).rows.map(r => [r.id, r.v] as const)
        expect(gotVals, `toValue ${label}`).toEqual(expectedVals)
      }

      // toCheck must reject ARRAY['NaN'::float8] just like Schema.is
      const CheckedRow = Schema.Struct({ nums: Schema.Array(Schema.Number) }).pipe(
        Expr.refine(r => Ord.gt(Arr.at(r.nums, 0), 0)),
      )
      expect(Schema.is(CheckedRow)({ nums: [Number.NaN] })).toBe(false)
      expect(Schema.is(CheckedRow)({ nums: [5] })).toBe(true)

      const check = Result.getOrThrow(Sql.toCheck(CheckedRow, { dialect: 'postgres' }))
      await pg.exec(`
        DROP TABLE IF EXISTS "h1_nums_chk";
        CREATE TABLE "h1_nums_chk" ("nums" DOUBLE PRECISION[], ${check});
      `)
      await expect(
        pg.exec(`INSERT INTO "h1_nums_chk" VALUES (ARRAY['NaN'::float8])`),
      ).rejects.toThrow()
      await expect(
        pg.exec(`INSERT INTO "h1_nums_chk" VALUES (ARRAY[5.0::float8])`),
      ).resolves.toBeDefined()
    })

    it('screens SQLite NUL for Arr.at on Schema.Array(Schema.String)', () => {
      const Row = Schema.Struct({ id: Schema.Int, strs: Schema.Array(Schema.String) })
      const p = Path.forSchema(Schema.Struct({ row: Row })).row

      lite.exec(`
        DROP TABLE IF EXISTS "h1_strs";
        CREATE TABLE "h1_strs" ("id" INTEGER PRIMARY KEY, "strs" TEXT);
      `)
      lite.prepare('INSERT INTO "h1_strs" VALUES (?, ?)').run(1, JSON.stringify(['a\u0000b']))
      lite.prepare('INSERT INTO "h1_strs" VALUES (?, ?)').run(2, JSON.stringify(['a']))

      const rows = [
        { id: 1, strs: ['a\u0000b'] },
        { id: 2, strs: ['a'] },
      ]

      const startsA = Str.startsWith(Arr.at(p.strs, 0), 'a')
      const selfEq = Eq.equals(Arr.at(p.strs, 0), Arr.at(p.strs, 0))

      for (const [label, pred] of [
        ['startsWith', startsA],
        ['equals', selfEq],
      ] as const) {
        const expectedIds = rows
          .filter(row => {
            const r = Expr.evalResult(pred, { row })
            return Result.isSuccess(r) && r.success === true
          })
          .map(r => r.id)
        const expectedVals = rows.map(row => {
          const r = Expr.evalResult(pred, { row })
          return [row.id, Result.isSuccess(r) ? (r.success ? 1 : 0) : null] as const
        })

        const where = Result.getOrThrow(Sql.toWhere(pred, { dialect: 'sqlite' }))
        const gotIds = lite
          .prepare(`SELECT "id" FROM "h1_strs" WHERE ${where.text} ORDER BY "id"`)
          .all(...sqliteParams(where.params))
          .map(r => r['id'])
        expect(gotIds, `toWhere ${label}`).toEqual(expectedIds)

        const val = Result.getOrThrow(Sql.toValue(pred, { dialect: 'sqlite' }))
        const gotVals = lite
          .prepare(`SELECT "id", (${val.text}) AS "v" FROM "h1_strs" ORDER BY "id"`)
          .all(...sqliteParams(val.params))
          .map(r => [r['id'], r['v']] as const)
        expect(gotVals, `toValue ${label}`).toEqual(expectedVals)
      }

      // toCheck must reject '["a\u0000b"]' just like Schema.is
      const CheckedRow = Schema.Struct({ strs: Schema.Array(Schema.String) }).pipe(
        Expr.refine(r => Str.startsWith(Arr.at(r.strs, 0), 'a')),
      )
      expect(Schema.is(CheckedRow)({ strs: ['a\u0000b'] })).toBe(false)
      expect(Schema.is(CheckedRow)({ strs: ['a'] })).toBe(true)

      const check = Result.getOrThrow(Sql.toCheck(CheckedRow, { dialect: 'sqlite' }))
      lite.exec(`
        DROP TABLE IF EXISTS "h1_strs_chk";
        CREATE TABLE "h1_strs_chk" ("strs" TEXT, ${check});
      `)
      expect(() =>
        lite.prepare('INSERT INTO "h1_strs_chk" VALUES (?)').run(JSON.stringify(['a\u0000b'])),
      ).toThrow()
      expect(() =>
        lite.prepare('INSERT INTO "h1_strs_chk" VALUES (?)').run(JSON.stringify(['a'])),
      ).not.toThrow()
    })
  })

  describe('H2: rows.reduce gates lowering on rewritePolicy (Rule 24)', () => {
    const fakeOp = Operation.define({
      id: 'test.h2.fakeReduce',
      version: 1,
      args: [Schema.Number, Schema.Number],
      returns: Schema.Number,
      claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
    })
    const fakeSql = lowerings(
      lowering(fakeOp, {
        sqlite: (a, b) => piece`(${a} + ${b})`,
        postgres: (a, b) => piece`(${a} + ${b})`,
        aggregate: {
          sqlite: x => piece`SUM(${x})`,
          postgres: x => piece`SUM(${x})`,
        },
      }),
    )
    const Item = Schema.Struct({ id: Schema.Int, parentId: Schema.Int, v: Schema.Number })
    const Parent = Schema.Struct({ id: Schema.Int })
    const itemsRel = Relation.make('H2Item.parentId', Item)
    const p = Path.forSchema(Schema.Struct({ row: Parent })).row
    const reduceExpr = Relation.reduce(p, itemsRel, fakeOp, each => each.v)
    const predExpr = Ord.gt(reduceExpr, 0)

    const pgParents = pgTable('h2_parents', { id: pgInt('id').primaryKey() })
    const pgItems = pgTable('h2_items', {
      id: pgInt('id').primaryKey(),
      parentId: pgInt('parent_id'),
      v: pgInt('v'),
    })
    const sqParents = sqliteTable('h2_parents', { id: sqInt('id').primaryKey() })
    const sqItems = sqliteTable('h2_items', {
      id: sqInt('id').primaryKey(),
      parentId: sqInt('parent_id'),
      v: sqInt('v'),
    })

    it.each<Sql.SqlDialect>(['sqlite', 'postgres'])(
      'refuses rows.reduce without rewritePolicy on %s (toValue, toWhere, Drizzle.toWhere)',
      dialect => {
        const baseOpts = {
          dialect,
          table: 'h2_parents',
          relations: [
            [itemsRel, { table: 'h2_items', foreignKey: 'parent_id', key: 'id' }],
          ] as const,
          foreign: fakeSql,
        }

        const valNoPolicy = Sql.toValue(reduceExpr, baseOpts)
        expect(Result.isFailure(valNoPolicy)).toBe(true)
        if (Result.isFailure(valNoPolicy)) {
          expect(valNoPolicy.failure).toBeInstanceOf(LowerUnsupportedError)
          expect(valNoPolicy.failure.message).toContain('rewritePolicy')
        }

        const whereNoPolicy = Sql.toWhere(predExpr, baseOpts)
        expect(Result.isFailure(whereNoPolicy)).toBe(true)

        const drNoPolicy =
          dialect === 'postgres'
            ? Drizzle.toWhere(predExpr, pgParents, {
                dialect,
                relations: [[itemsRel, { table: pgItems, foreignKey: pgItems.parentId }]],
                foreign: fakeSql,
              })
            : Drizzle.toWhere(predExpr, sqParents, {
                dialect,
                relations: [[itemsRel, { table: sqItems, foreignKey: sqItems.parentId }]],
                foreign: fakeSql,
              })
        expect(Result.isFailure(drNoPolicy)).toBe(true)

        // Empty verified policy must also refuse
        const valUnverified = Sql.toValue(reduceExpr, {
          ...baseOpts,
          rewritePolicy: Expr.RewritePolicy.verified([]),
        })
        expect(Result.isFailure(valUnverified)).toBe(true)

        // Trusted policy allows lowering
        const valTrusted = Sql.toValue(reduceExpr, {
          ...baseOpts,
          rewritePolicy: Expr.RewritePolicy.trusted,
        })
        expect(Result.isSuccess(valTrusted)).toBe(true)
      },
    )
  })

  describe('H3: rows.reduce screens per-row NaN/Infinity (Postgres) and NUL (SQLite)', () => {
    it('screens per-row NaN in Postgres MIN reduce so [NaN, 5] refuses (NULL) instead of returning 5', async () => {
      const minNumOp = Operation.define({
        id: 'test.h3.minNum',
        version: 1,
        args: [Schema.Number, Schema.Number],
        returns: Schema.Number,
        claims: { commutative: true, associative: true, identity: { value: 999, side: 'both' } },
      })
      const impls = Operation.implementations(
        'test.h3',
        Operation.implement(minNumOp, (a, b) =>
          Number.isNaN(a) || Number.isNaN(b) ? Number.NaN : Math.min(a, b),
        ),
      )
      const sqlLowerings = lowerings(
        lowering(minNumOp, {
          postgres: (a, b) => piece`LEAST(${a}, ${b})`,
          aggregate: { postgres: x => piece`MIN(${x})` },
        }),
      )
      const Item = Schema.Struct({ id: Schema.Int, parentId: Schema.Int, v: Schema.Number })
      const Parent = Schema.Struct({ id: Schema.Int })
      const itemsRel = Relation.make('H3NumItem.parentId', Item)
      const p = Path.forSchema(Schema.Struct({ row: Parent })).row
      const reduceExpr = Relation.reduce(p, itemsRel, minNumOp, each => each.v)
      const predExpr = Ord.gt(reduceExpr, 0)

      await pg.exec(`
        DROP TABLE IF EXISTS "h3_num_items";
        DROP TABLE IF EXISTS "h3_num_parents";
        CREATE TABLE "h3_num_parents" ("id" INTEGER PRIMARY KEY);
        CREATE TABLE "h3_num_items" ("id" INTEGER PRIMARY KEY, "parent_id" INTEGER, "v" DOUBLE PRECISION);
        INSERT INTO "h3_num_parents" VALUES (1), (2);
        INSERT INTO "h3_num_items" VALUES
          (1, 1, 'NaN'::float8),
          (2, 1, 5.0::float8),
          (3, 2, 3.0::float8),
          (4, 2, 5.0::float8);
      `)

      const envs = [
        {
          id: 1,
          env: {
            row: {
              id: 1,
              [Node.relatedSegment(itemsRel.name)]: {
                rows: [
                  { id: 1, parentId: 1, v: Number.NaN },
                  { id: 2, parentId: 1, v: 5 },
                ],
                whole: true,
              },
            },
          },
        },
        {
          id: 2,
          env: {
            row: {
              id: 2,
              [Node.relatedSegment(itemsRel.name)]: {
                rows: [
                  { id: 3, parentId: 2, v: 3 },
                  { id: 4, parentId: 2, v: 5 },
                ],
                whole: true,
              },
            },
          },
        },
      ]

      const expectedVals = envs.map(({ id, env }) => {
        const r = Expr.evalResult(reduceExpr, env, { foreign: impls })
        return [id, Result.isSuccess(r) ? r.success : null] as const
      })
      expect(expectedVals).toEqual([
        [1, null],
        [2, 3],
      ])

      const opts: Sql.SqlOptions<'postgres'> = {
        dialect: 'postgres',
        table: 'h3_num_parents',
        relations: [[itemsRel, { table: 'h3_num_items', foreignKey: 'parent_id', key: 'id' }]],
        foreign: sqlLowerings,
        rewritePolicy: Expr.RewritePolicy.trusted,
      }
      const val = Result.getOrThrow(Sql.toValue(reduceExpr, opts))
      const gotVals = (
        await pg.query<{ id: number; v: number | null }>(
          `SELECT "id", (${val.text}) AS "v" FROM "h3_num_parents" ORDER BY "id"`,
          [...val.params],
        )
      ).rows.map(r => [r.id, r.v] as const)
      expect(gotVals).toEqual(expectedVals)

      const where = Result.getOrThrow(Sql.toWhere(predExpr, opts))
      const gotIds = (
        await pg.query<{ id: number }>(
          `SELECT "id" FROM "h3_num_parents" WHERE ${where.text} ORDER BY "id"`,
          [...where.params],
        )
      ).rows.map(r => r.id)
      expect(gotIds).toEqual([2])
    })

    it('screens per-row NUL in SQLite MIN reduce so ["a\\u0000b", "0"] refuses (NULL) instead of returning "0"', () => {
      const minStrOp = Operation.define({
        id: 'test.h3.minStr',
        version: 1,
        args: [Schema.String, Schema.String],
        returns: Schema.String,
        claims: { commutative: true, associative: true, identity: { value: 'zzz', side: 'both' } },
      })
      const impls = Operation.implementations(
        'test.h3',
        Operation.implement(minStrOp, (a, b) => (a < b ? a : b)),
      )
      const sqlLowerings = lowerings(
        lowering(minStrOp, {
          sqlite: (a, b) => piece`MIN(${a} COLLATE BINARY, ${b} COLLATE BINARY)`,
          aggregate: { sqlite: x => piece`MIN(${x} COLLATE BINARY)` },
        }),
      )
      const Item = Schema.Struct({ id: Schema.Int, parentId: Schema.Int, s: Schema.String })
      const Parent = Schema.Struct({ id: Schema.Int })
      const itemsRel = Relation.make('H3StrItem.parentId', Item)
      const p = Path.forSchema(Schema.Struct({ row: Parent })).row
      const reduceExpr = Relation.reduce(p, itemsRel, minStrOp, each => each.s)
      const predExpr = Eq.equals(reduceExpr, '0')

      lite.exec(`
        DROP TABLE IF EXISTS "h3_str_items";
        DROP TABLE IF EXISTS "h3_str_parents";
        CREATE TABLE "h3_str_parents" ("id" INTEGER PRIMARY KEY);
        CREATE TABLE "h3_str_items" ("id" INTEGER PRIMARY KEY, "parent_id" INTEGER, "s" TEXT);
        INSERT INTO "h3_str_parents" VALUES (1), (2);
      `)
      const ins = lite.prepare('INSERT INTO "h3_str_items" VALUES (?, ?, ?)')
      ins.run(1, 1, 'a\u0000b')
      ins.run(2, 1, '0')
      ins.run(3, 2, 'b')
      ins.run(4, 2, 'a')

      const envs = [
        {
          id: 1,
          env: {
            row: {
              id: 1,
              [Node.relatedSegment(itemsRel.name)]: {
                rows: [
                  { id: 1, parentId: 1, s: 'a\u0000b' },
                  { id: 2, parentId: 1, s: '0' },
                ],
                whole: true,
              },
            },
          },
        },
        {
          id: 2,
          env: {
            row: {
              id: 2,
              [Node.relatedSegment(itemsRel.name)]: {
                rows: [
                  { id: 3, parentId: 2, s: 'b' },
                  { id: 4, parentId: 2, s: 'a' },
                ],
                whole: true,
              },
            },
          },
        },
      ]

      const expectedVals = envs.map(({ id, env }) => {
        const r = Expr.evalResult(reduceExpr, env, { foreign: impls })
        return [id, Result.isSuccess(r) ? r.success : null] as const
      })
      expect(expectedVals).toEqual([
        [1, null],
        [2, 'a'],
      ])

      const opts: Sql.SqlOptions<'sqlite'> = {
        dialect: 'sqlite',
        table: 'h3_str_parents',
        relations: [[itemsRel, { table: 'h3_str_items', foreignKey: 'parent_id', key: 'id' }]],
        foreign: sqlLowerings,
        rewritePolicy: Expr.RewritePolicy.trusted,
      }
      const val = Result.getOrThrow(Sql.toValue(reduceExpr, opts))
      const gotVals = lite
        .prepare(`SELECT "id", (${val.text}) AS "v" FROM "h3_str_parents" ORDER BY "id"`)
        .all(...sqliteParams(val.params))
        .map(r => [r['id'], r['v']] as const)
      expect(gotVals).toEqual(expectedVals)

      const where = Result.getOrThrow(Sql.toWhere(predExpr, opts))
      const gotIds = lite
        .prepare(`SELECT "id" FROM "h3_str_parents" WHERE ${where.text} ORDER BY "id"`)
        .all(...sqliteParams(where.params))
        .map(r => r['id'])
      expect(gotIds).toEqual([])
    })
  })

  describe('H4: Sql.toCheck refuses checked elements inside Schema.Array, Schema.Tuple, and Sets.of', () => {
    const cases = [
      {
        label: 'Array(Number.isGreaterThan(0))',
        schema: Schema.Struct({ a: Schema.Array(Schema.Number.check(Schema.isGreaterThan(0))) }),
        invalid: { a: [-5] },
        at: ['a'],
      },
      {
        label: 'Tuple([Int, Number.isGreaterThan(0)])',
        schema: Schema.Struct({
          t: Schema.Tuple([Schema.Int, Schema.Number.check(Schema.isGreaterThan(0))]),
        }),
        invalid: { t: [1.5, -5] },
        at: ['t'],
      },
      {
        label: 'Sets.of(Int)',
        schema: Schema.Struct({ s: Sets.of(Schema.Int) }),
        invalid: { s: new Set([1.5]) },
        at: ['s'],
      },
      {
        label: 'Sets.of(Number.isGreaterThan(0))',
        schema: Schema.Struct({ s: Sets.of(Schema.Number.check(Schema.isGreaterThan(0))) }),
        invalid: { s: new Set([-5]) },
        at: ['s'],
      },
      {
        label: 'Array(String.isPattern)',
        schema: Schema.Struct({
          a: Schema.Array(Schema.String.check(Schema.isPattern(/^[a-z]+$/))),
        }),
        invalid: { a: ['123'] },
        at: ['a'],
      },
    ] as const

    it.each<Sql.SqlDialect>(['postgres', 'sqlite'])(
      'refuses exact toCheck and reports omitted in toCheckPartial on %s',
      dialect => {
        for (const { label, schema, invalid, at } of cases) {
          expect(Schema.is(schema)(invalid), `${label} Schema.is`).toBe(false)

          const exact = Sql.toCheck(schema, { dialect })
          expect(Result.isFailure(exact), `${label} toCheck (${dialect})`).toBe(true)
          if (Result.isFailure(exact)) {
            expect(exact.failure).toBeInstanceOf(LowerUnsupportedError)
          }

          const partial = Result.getOrThrow(Sql.toCheckPartial(schema, { dialect }))
          expect(partial.omitted.length, `${label} omitted (${dialect})`).toBeGreaterThan(0)
          expect(partial.omitted.some(o => o.at.join('.') === at.join('.'))).toBe(true)
        }

        // Unchecked array/set elements still succeed with CHECK (TRUE) and no omitted entries
        const Unchecked = Schema.Struct({
          a: Schema.Array(Schema.Number),
          s: Sets.of(Schema.String),
        })
        const ok = Result.getOrThrow(Sql.toCheck(Unchecked, { dialect }))
        expect(ok).toBe(dialect === 'sqlite' ? 'CHECK (1)' : 'CHECK (TRUE)')
        const okPartial = Result.getOrThrow(Sql.toCheckPartial(Unchecked, { dialect }))
        expect(okPartial.omitted).toEqual([])
      },
    )
  })
})
