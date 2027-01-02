import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as Node from '../src/node.js'
import * as Operation from '../src/operation.js'
import { lowering, lowerings, piece } from '../src/operationSql.js'
import * as Arr from '../src/ops/arr.js'
import * as Eq from '../src/ops/eq.js'
import * as Ord from '../src/ops/ord.js'
import { LowerUnsupportedError } from '../src/passes/error.js'
import { nodeFitsForeignArg } from '../src/passes/shapeKind.js'
import * as Path from '../src/path.js'
import * as Relation from '../src/relation.js'
import * as Sql from '../src/sql.js'
import * as Text from '../src/domain/text.js'

const sqliteParams = (params: ReadonlyArray<unknown>): Array<SQLInputValue> =>
  params as Array<SQLInputValue>

describe('operation/sql & foreign lowering soundness (H1, M1, L1)', () => {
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

  describe('H1: nodeFitsForeignArg checks Arr.at element schemas and literal elements', () => {
    const isPos = Operation.define({
      id: 'probe.isPos',
      version: 1,
      args: [Schema.Finite],
      returns: Schema.Boolean,
      nulls: 'strict',
    })
    const isPosImpl = Operation.implementations(
      'probe.isPos',
      Operation.implement(isPos, x => x > 0),
    )
    const isPosSql = lowerings(
      lowering(isPos, {
        postgres: x => piece`${x} > 0`,
        sqlite: x => piece`${x} > 0`,
      }),
    )

    const startsA = Operation.define({
      id: 'probe.startsA',
      version: 1,
      args: [Text.schema],
      returns: Schema.Boolean,
      nulls: 'strict',
    })
    const startsAImpl = Operation.implementations(
      'probe.startsA',
      Operation.implement(startsA, s => s.startsWith('a')),
    )
    const startsASql = lowerings(
      lowering(startsA, {
        postgres: s => piece`substr(${s}, 1, 1) = 'a'`,
        sqlite: s => piece`substr(${s}, 1, 1) = 'a'`,
      }),
    )

    it('refuses Arr.at over Schema.Array(Schema.Number) for a Schema.Finite foreign arg, while lowering Schema.Array(Schema.Finite)', async () => {
      const LooseRow = Schema.Struct({ id: Schema.Int, nums: Schema.Array(Schema.Number) })
      const loose = Path.forSchema(Schema.Struct({ row: LooseRow })).row
      const looseExpr = isPos(Arr.at(loose.nums, 0))

      const nanEval = Expr.evalResult(
        looseExpr,
        { row: { id: 1, nums: [Number.NaN] } },
        { foreign: isPosImpl },
      )
      expect(Result.isFailure(nanEval)).toBe(true)
      if (Result.isFailure(nanEval)) {
        expect(nanEval.failure.reason).toBe('ill-typed')
      }
      expect(
        Result.getOrThrow(
          Expr.evalResult(looseExpr, { row: { id: 2, nums: [5] } }, { foreign: isPosImpl }),
        ),
      ).toBe(true)

      for (const dialect of ['postgres', 'sqlite'] as const) {
        const val = Sql.toValue(looseExpr, { dialect, foreign: isPosSql })
        expect(Result.isFailure(val), `toValue ${dialect}`).toBe(true)
        if (Result.isFailure(val)) expect(val.failure).toBeInstanceOf(LowerUnsupportedError)

        const where = Sql.toWhere(looseExpr, { dialect, foreign: isPosSql })
        expect(Result.isFailure(where), `toWhere ${dialect}`).toBe(true)
        if (Result.isFailure(where)) expect(where.failure).toBeInstanceOf(LowerUnsupportedError)
      }

      // Positive control: Schema.Array(Schema.Finite) fits Schema.Finite and lowers on both engines
      const FiniteRow = Schema.Struct({ id: Schema.Int, nums: Schema.Array(Schema.Finite) })
      const finite = Path.forSchema(Schema.Struct({ row: FiniteRow })).row
      const finiteExpr = isPos(Arr.at(finite.nums, 0))
      const rows = [
        { id: 1, nums: [-2] },
        { id: 2, nums: [5] },
      ]
      const expectedIds = rows
        .filter(row => {
          const r = Expr.evalResult(finiteExpr, { row }, { foreign: isPosImpl })
          return Result.isSuccess(r) && r.success === true
        })
        .map(r => r.id)

      await pg.exec(`
        DROP TABLE IF EXISTS "h1_finite_nums";
        CREATE TABLE "h1_finite_nums" ("id" INTEGER PRIMARY KEY, "nums" DOUBLE PRECISION[]);
        INSERT INTO "h1_finite_nums" VALUES (1, ARRAY[-2.0::float8]), (2, ARRAY[5.0::float8]);
      `)
      const pgWhere = Result.getOrThrow(
        Sql.toWhere(finiteExpr, { dialect: 'postgres', foreign: isPosSql }),
      )
      const pgIds = (
        await pg.query<{ id: number }>(
          `SELECT "id" FROM "h1_finite_nums" WHERE ${pgWhere.text} ORDER BY "id"`,
          [...pgWhere.params],
        )
      ).rows.map(r => r.id)
      expect(pgIds).toEqual(expectedIds)

      lite.exec(`
        DROP TABLE IF EXISTS "h1_finite_nums";
        CREATE TABLE "h1_finite_nums" ("id" INTEGER PRIMARY KEY, "nums" TEXT);
        INSERT INTO "h1_finite_nums" VALUES (1, '[-2]'), (2, '[5]');
      `)
      const sqWhere = Result.getOrThrow(
        Sql.toWhere(finiteExpr, { dialect: 'sqlite', foreign: isPosSql }),
      )
      const sqIds = (
        lite
          .prepare(`SELECT "id" FROM "h1_finite_nums" WHERE ${sqWhere.text} ORDER BY "id"`)
          .all(...sqliteParams(sqWhere.params)) as Array<{ id: number }>
      ).map(r => r.id)
      expect(sqIds).toEqual(expectedIds)
    })

    it('refuses Arr.at over Schema.Array(Schema.String) for a Text.schema foreign arg, while lowering Schema.Array(Text.schema)', async () => {
      const LooseRow = Schema.Struct({ id: Schema.Int, strs: Schema.Array(Schema.String) })
      const loose = Path.forSchema(Schema.Struct({ row: LooseRow })).row
      const looseExpr = startsA(Arr.at(loose.strs, 0))

      const nulEval = Expr.evalResult(
        looseExpr,
        { row: { id: 1, strs: ['a\u0000b'] } },
        { foreign: startsAImpl },
      )
      expect(Result.isFailure(nulEval)).toBe(true)
      if (Result.isFailure(nulEval)) {
        expect(nulEval.failure.reason).toBe('ill-typed')
      }

      for (const dialect of ['postgres', 'sqlite'] as const) {
        const val = Sql.toValue(looseExpr, { dialect, foreign: startsASql })
        expect(Result.isFailure(val), `toValue ${dialect}`).toBe(true)
        const where = Sql.toWhere(looseExpr, { dialect, foreign: startsASql })
        expect(Result.isFailure(where), `toWhere ${dialect}`).toBe(true)
      }

      // Positive control: Schema.Array(Text.schema) fits Text.schema and matches Expr.evalResult
      const TextRow = Schema.Struct({ id: Schema.Int, strs: Schema.Array(Text.schema) })
      const text = Path.forSchema(Schema.Struct({ row: TextRow })).row
      const textExpr = startsA(Arr.at(text.strs, 0))
      const rows = [
        { id: 1, strs: ['beta'] },
        { id: 2, strs: ['alpha'] },
      ]
      const expectedIds = rows
        .filter(row => {
          const r = Expr.evalResult(textExpr, { row }, { foreign: startsAImpl })
          return Result.isSuccess(r) && r.success === true
        })
        .map(r => r.id)

      await pg.exec(`
        DROP TABLE IF EXISTS "h1_text_strs";
        CREATE TABLE "h1_text_strs" ("id" INTEGER PRIMARY KEY, "strs" TEXT[]);
        INSERT INTO "h1_text_strs" VALUES (1, ARRAY['beta']), (2, ARRAY['alpha']);
      `)
      const pgWhere = Result.getOrThrow(
        Sql.toWhere(textExpr, { dialect: 'postgres', foreign: startsASql }),
      )
      const pgIds = (
        await pg.query<{ id: number }>(
          `SELECT "id" FROM "h1_text_strs" WHERE ${pgWhere.text} ORDER BY "id"`,
          [...pgWhere.params],
        )
      ).rows.map(r => r.id)
      expect(pgIds).toEqual(expectedIds)

      lite.exec(`
        DROP TABLE IF EXISTS "h1_text_strs";
        CREATE TABLE "h1_text_strs" ("id" INTEGER PRIMARY KEY, "strs" TEXT);
        INSERT INTO "h1_text_strs" VALUES (1, '["beta"]'), (2, '["alpha"]');
      `)
      const sqWhere = Result.getOrThrow(
        Sql.toWhere(textExpr, { dialect: 'sqlite', foreign: startsASql }),
      )
      const sqIds = (
        lite
          .prepare(`SELECT "id" FROM "h1_text_strs" WHERE ${sqWhere.text} ORDER BY "id"`)
          .all(...sqliteParams(sqWhere.params)) as Array<{ id: number }>
      ).map(r => r.id)
      expect(sqIds).toEqual(expectedIds)
    })

    it('handles tuple positions and literal arrays for Arr.at', () => {
      const Row = Schema.Struct({
        idx: Schema.Int,
        tup: Schema.Tuple([Schema.Finite, Schema.Number]),
      })
      const p = Path.forSchema(Schema.Struct({ row: Row })).row

      // Tuple position 0 (Finite) lowers; position 1 (Number) and dynamic index refuse
      expect(
        Result.isSuccess(
          Sql.toValue(isPos(Arr.at(p.tup, 0)), { dialect: 'postgres', foreign: isPosSql }),
        ),
      ).toBe(true)
      expect(
        Result.isFailure(
          Sql.toValue(isPos(Arr.at(p.tup, 1)), { dialect: 'postgres', foreign: isPosSql }),
        ),
      ).toBe(true)
      expect(
        Result.isFailure(
          Sql.toValue(isPos(Arr.at(p.tup, p.idx)), { dialect: 'postgres', foreign: isPosSql }),
        ),
      ).toBe(true)

      // Literal array in nodeFitsForeignArg: position 0 (clean) fits; position 1 (NaN/NUL) and dynamic index do not; out-of-bounds is null
      const finiteCheck = isPos.descriptor.checkArgs![0]!
      const textCheck = startsA.descriptor.checkArgs![0]!
      expect(
        nodeFitsForeignArg(
          Path.nodeOf(Arr.at(Expr.lit([1, Number.NaN]), 0)),
          Schema.Finite,
          finiteCheck,
        ),
      ).toBe(true)
      expect(
        nodeFitsForeignArg(
          Path.nodeOf(Arr.at(Expr.lit([1, Number.NaN]), 1)),
          Schema.Finite,
          finiteCheck,
        ),
      ).toBe(false)
      expect(
        nodeFitsForeignArg(
          Path.nodeOf(Arr.at(Expr.lit([1, Number.NaN]), p.idx)),
          Schema.Finite,
          finiteCheck,
        ),
      ).toBe(false)
      expect(
        nodeFitsForeignArg(
          Path.nodeOf(Arr.at(Expr.lit<ReadonlyArray<number>>([Number.NaN]), 5)),
          Schema.Finite,
          finiteCheck,
        ),
      ).toBe(true)
      expect(
        nodeFitsForeignArg(
          Path.nodeOf(Arr.at(Expr.lit(['alpha', 'a\u0000b']), 0)),
          Text.schema,
          textCheck,
        ),
      ).toBe(true)
      expect(
        nodeFitsForeignArg(
          Path.nodeOf(Arr.at(Expr.lit(['alpha', 'a\u0000b']), 1)),
          Text.schema,
          textCheck,
        ),
      ).toBe(false)
    })
  })

  describe('M1: reduceInputWithin requires op.result to fit op.args[0]', () => {
    it('refuses rows.reduce when op.returns is wider than op.args[0] (Int x Int -> Finite)', () => {
      const halfSum = Operation.define({
        id: 'probe.halfSum',
        version: 1,
        args: [Schema.Int, Schema.Int],
        returns: Schema.Finite,
        nulls: 'strict',
        claims: {
          commutative: true,
          associative: true,
          identity: { value: 0, side: 'both' },
        },
      })
      const impls = Operation.implementations(
        'probe.halfSum',
        Operation.implement(halfSum, (a, b) => (a + b) / 2),
      )
      const sqlLowerings = lowerings(
        lowering(halfSum, {
          postgres: (a, b) => piece`(${a} + ${b}) / 2.0`,
          sqlite: (a, b) => piece`(${a} + ${b}) / 2.0`,
          aggregate: {
            postgres: x => piece`AVG(${x})`,
            sqlite: x => piece`AVG(${x})`,
          },
        }),
      )

      const Item = Schema.Struct({ id: Schema.Int, parentId: Schema.Int, v: Schema.Int })
      const Parent = Schema.Struct({ id: Schema.Int })
      const itemsRel = Relation.make('M1HalfItem.parentId', Item)
      const p = Path.forSchema(Schema.Struct({ row: Parent })).row
      const reduceExpr = Relation.reduce(p, itemsRel, halfSum, each => each.v)
      const predExpr = Ord.gt(reduceExpr, 0)

      // In-memory evaluation refuses on row 2 because step 1 returns 0.5 (not Int)
      const evalRes = Expr.evalResult(
        reduceExpr,
        {
          row: {
            id: 1,
            [itemsRel.slot]: {
              rows: [
                { id: 10, parentId: 1, v: 1 },
                { id: 11, parentId: 1, v: 3 },
              ],
              whole: true,
            },
          },
        },
        { foreign: impls },
      )
      expect(Result.isFailure(evalRes)).toBe(true)
      if (Result.isFailure(evalRes)) {
        expect(evalRes.failure.reason).toBe('ill-typed')
      }

      for (const dialect of ['postgres', 'sqlite'] as const) {
        const opts = {
          dialect,
          table: 'm1_parents',
          relations: [
            [itemsRel, { table: 'm1_items', foreignKey: 'parent_id', key: 'id' }],
          ] as const,
          foreign: sqlLowerings,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }
        const val = Sql.toValue(reduceExpr, opts)
        expect(Result.isFailure(val), `toValue ${dialect}`).toBe(true)
        if (Result.isFailure(val)) expect(val.failure).toBeInstanceOf(LowerUnsupportedError)

        const where = Sql.toWhere(predExpr, opts)
        expect(Result.isFailure(where), `toWhere ${dialect}`).toBe(true)
        if (Result.isFailure(where)) expect(where.failure).toBeInstanceOf(LowerUnsupportedError)
      }
    })

    it('still lowers rows.reduce when op.returns fits op.args[0] (Finite x Int -> Int)', async () => {
      const wideSum = Operation.define({
        id: 'probe.wideSum',
        version: 1,
        args: [Schema.Finite, Schema.Int],
        returns: Schema.Int,
        nulls: 'strict',
        claims: {
          commutative: true,
          associative: true,
          identity: { value: 0, side: 'both' },
        },
      })
      const impls = Operation.implementations(
        'probe.wideSum',
        Operation.implement(wideSum, (a, b) => a + b),
      )
      const sqlLowerings = lowerings(
        lowering(wideSum, {
          postgres: (a, b) => piece`${a} + ${b}`,
          sqlite: (a, b) => piece`${a} + ${b}`,
          aggregate: {
            postgres: x => piece`SUM(${x})::int`,
            sqlite: x => piece`SUM(${x})`,
          },
        }),
      )

      const Item = Schema.Struct({ id: Schema.Int, parentId: Schema.Int, v: Schema.Int })
      const Parent = Schema.Struct({ id: Schema.Int })
      const itemsRel = Relation.make('M1WideItem.parentId', Item)
      const p = Path.forSchema(Schema.Struct({ row: Parent })).row
      const reduceExpr = Relation.reduce(p, itemsRel, wideSum, each => each.v)

      const expected = Result.getOrThrow(
        Expr.evalResult(
          reduceExpr,
          {
            row: {
              id: 1,
              [itemsRel.slot]: {
                rows: [
                  { id: 10, parentId: 1, v: 2 },
                  { id: 11, parentId: 1, v: 5 },
                ],
                whole: true,
              },
            },
          },
          { foreign: impls },
        ),
      )
      expect(expected).toBe(7)

      await pg.exec(`
        DROP TABLE IF EXISTS "m1_wide_items";
        DROP TABLE IF EXISTS "m1_wide_parents";
        CREATE TABLE "m1_wide_parents" ("id" INTEGER PRIMARY KEY);
        CREATE TABLE "m1_wide_items" ("id" INTEGER PRIMARY KEY, "parent_id" INTEGER, "v" INTEGER);
        INSERT INTO "m1_wide_parents" VALUES (1);
        INSERT INTO "m1_wide_items" VALUES (10, 1, 2), (11, 1, 5);
      `)
      const pgVal = Result.getOrThrow(
        Sql.toValue(reduceExpr, {
          dialect: 'postgres',
          table: 'm1_wide_parents',
          relations: [[itemsRel, { table: 'm1_wide_items', foreignKey: 'parent_id', key: 'id' }]],
          foreign: sqlLowerings,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      const pgGot = (
        await pg.query<{ v: number }>(`SELECT (${pgVal.text}) AS "v" FROM "m1_wide_parents"`, [
          ...pgVal.params,
        ])
      ).rows[0]!.v
      expect(pgGot).toBe(expected)

      lite.exec(`
        DROP TABLE IF EXISTS "m1_wide_items";
        DROP TABLE IF EXISTS "m1_wide_parents";
        CREATE TABLE "m1_wide_parents" ("id" INTEGER PRIMARY KEY);
        CREATE TABLE "m1_wide_items" ("id" INTEGER PRIMARY KEY, "parent_id" INTEGER, "v" INTEGER);
        INSERT INTO "m1_wide_parents" VALUES (1);
        INSERT INTO "m1_wide_items" VALUES (10, 1, 2), (11, 1, 5);
      `)
      const sqVal = Result.getOrThrow(
        Sql.toValue(reduceExpr, {
          dialect: 'sqlite',
          table: 'm1_wide_parents',
          relations: [[itemsRel, { table: 'm1_wide_items', foreignKey: 'parent_id', key: 'id' }]],
          foreign: sqlLowerings,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      const sqGot = (
        lite
          .prepare(`SELECT (${sqVal.text}) AS "v" FROM "m1_wide_parents"`)
          .get(...sqliteParams(sqVal.params)) as { v: number }
      ).v
      expect(sqGot).toBe(expected)
    })
  })

  describe('L1: parenthesized guards against trailing -- SQL line comments in piece', () => {
    it('executes scalar and nested piece lowerings with trailing -- comments on PGlite and SQLite', async () => {
      const addOne = Operation.define({
        id: 'probe.addOne',
        version: 1,
        args: [Schema.Int],
        returns: Schema.Int,
        nulls: 'strict',
      })
      const addTwo = Operation.define({
        id: 'probe.addTwo',
        version: 1,
        args: [Schema.Int],
        returns: Schema.Int,
        nulls: 'strict',
      })
      const impls = Operation.implementations(
        'probe.comments',
        Operation.implement(addOne, x => x + 1),
        Operation.implement(addTwo, x => x + 2),
      )
      const sqlLowerings = lowerings(
        lowering(addOne, {
          postgres: x => piece`${x} + 1 -- add one`,
          sqlite: x => piece`${x} + 1 -- add one`,
        }),
        lowering(addTwo, {
          postgres: x => {
            const inner = piece`${x} + 2 -- nested comment`
            return piece`${inner}`
          },
          sqlite: x => {
            const inner = piece`${x} + 2 -- nested comment`
            return piece`${inner}`
          },
        }),
      )

      const Row = Schema.Struct({ id: Schema.Int, x: Schema.Int })
      const p = Path.forSchema(Schema.Struct({ row: Row })).row
      const expr1 = addOne(p.x)
      const expr2 = addTwo(p.x)
      const pred = Eq.equals(expr1, 11)

      expect(
        Result.getOrThrow(Expr.evalResult(expr1, { row: { id: 1, x: 10 } }, { foreign: impls })),
      ).toBe(11)
      expect(
        Result.getOrThrow(Expr.evalResult(expr2, { row: { id: 1, x: 10 } }, { foreign: impls })),
      ).toBe(12)

      await pg.exec(`
        DROP TABLE IF EXISTS "l1_nums";
        CREATE TABLE "l1_nums" ("id" INTEGER PRIMARY KEY, "x" INTEGER);
        INSERT INTO "l1_nums" VALUES (1, 10), (2, 20);
      `)
      lite.exec(`
        DROP TABLE IF EXISTS "l1_nums";
        CREATE TABLE "l1_nums" ("id" INTEGER PRIMARY KEY, "x" INTEGER);
        INSERT INTO "l1_nums" VALUES (1, 10), (2, 20);
      `)

      for (const [label, expr, expected] of [
        ['direct --', expr1, [11, 21]],
        ['nested --', expr2, [12, 22]],
      ] as const) {
        const pgVal = Result.getOrThrow(
          Sql.toValue(expr, { dialect: 'postgres', foreign: sqlLowerings }),
        )
        const pgGot = (
          await pg.query<{ v: number }>(
            `SELECT (${pgVal.text}) AS "v" FROM "l1_nums" ORDER BY "id"`,
            [...pgVal.params],
          )
        ).rows.map(r => r.v)
        expect(pgGot, `pg ${label}`).toEqual(expected)

        const sqVal = Result.getOrThrow(
          Sql.toValue(expr, { dialect: 'sqlite', foreign: sqlLowerings }),
        )
        const sqGot = (
          lite
            .prepare(`SELECT (${sqVal.text}) AS "v" FROM "l1_nums" ORDER BY "id"`)
            .all(...sqliteParams(sqVal.params)) as Array<{ v: number }>
        ).map(r => r.v)
        expect(sqGot, `sqlite ${label}`).toEqual(expected)
      }

      const sqWhere = Result.getOrThrow(
        Sql.toWhere(pred, { dialect: 'sqlite', foreign: sqlLowerings }),
      )
      const sqIds = (
        lite
          .prepare(`SELECT "id" FROM "l1_nums" WHERE ${sqWhere.text} ORDER BY "id"`)
          .all(...sqliteParams(sqWhere.params)) as Array<{ id: number }>
      ).map(r => r.id)
      expect(sqIds).toEqual([1])

      // Without `--`, no newline is injected before `)`
      const cleanOp = Operation.define({
        id: 'probe.cleanAdd',
        version: 1,
        args: [Schema.Int],
        returns: Schema.Int,
        nulls: 'strict',
      })
      const cleanLowerings = lowerings(
        lowering(cleanOp, {
          sqlite: x => piece`${x} + 1`,
        }),
      )
      const cleanVal = Result.getOrThrow(
        Sql.toValue(cleanOp(p.x), { dialect: 'sqlite', foreign: cleanLowerings }),
      )
      expect(cleanVal.text).not.toContain('\n')
    })
  })
})
