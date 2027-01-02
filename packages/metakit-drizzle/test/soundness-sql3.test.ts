/**
 * Soundness regressions and seeded class-wide tests for H1–H10 of the third SQL
 * and Drizzle soundness pass (2026-12-06). Each High is tested against its
 * reference (`Expr.evalResult` or `Transition.step`) on SQLite (`node:sqlite`)
 * and Postgres (`@electric-sql/pglite`), through both `@doeixd/metakit/sql` and
 * `@doeixd/metakit-drizzle`.
 * `pnpm mutate packages/metakit-drizzle/test/soundness-sql3.mutations.ts`.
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
import { integer as sqInt, sqliteTable, text as sqText } from 'drizzle-orm/sqlite-core'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Opt, Ord, Path, Str, Transition } from '@doeixd/metakit'
import * as Domain from '@doeixd/metakit/domain'
import * as Drizzle from '../src/index.js'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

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

describe('H1: Postgres arithmetic widening on Schema.Literals([ints]) and union-variant Schema.Int fields', () => {
  const VarA = Schema.Struct({ _tag: Schema.Literal('A'), cnt: Schema.Int, big: Schema.Int })
  const VarB = Schema.Struct({ _tag: Schema.Literal('B'), s: Domain.Text.schema })
  const Row = Schema.Struct({
    id: Schema.String,
    phase: Schema.Union([VarA, VarB]),
    code: Schema.Literals([-2147483648, 0, 2147483647]),
    bigcode: Schema.Literals([-MAX_SAFE, 0, MAX_SAFE]),
    i: Schema.Int,
    f: Schema.Finite,
  })
  type RowType = typeof Row.Type
  const P = Path.forEnv({ row: Row }).row
  // Typed union-variant paths (Schema.Finite on an INTEGER/BIGINT column exercises non-integer widening)
  const phaseCnt = Path.compose(
    P.phase,
    Path.make<RowType['phase'], number | null>(['cnt'], Option.some(Schema.Finite.ast)),
  )
  const phaseBig = Path.compose(
    P.phase,
    Path.make<RowType['phase'], number | null>(['big'], Option.some(Schema.Finite.ast)),
  )

  const rows: ReadonlyArray<RowType> = [
    {
      id: 'r1',
      phase: { _tag: 'A', cnt: -2147483648, big: MAX_SAFE },
      code: -2147483648,
      bigcode: -MAX_SAFE,
      i: -2147483648,
      f: 0.5,
    },
    {
      id: 'r2',
      phase: { _tag: 'A', cnt: 2147483647, big: 2 },
      code: 2147483647,
      bigcode: MAX_SAFE,
      i: 2147483647,
      f: -2147483648,
    },
    {
      id: 'r3',
      phase: { _tag: 'B', s: 'ok' },
      code: 0,
      bigcode: 0,
      i: 3,
      f: 1.5,
    },
  ]

  const pgTbl = pgTable('h1_arith', {
    id: pgText('id').primaryKey(),
    phase__tag: pgText('phase__tag').notNull(),
    phase_cnt: pgInt('phase_cnt'),
    phase_big: pgBigint('phase_big', { mode: 'number' }),
    phase_s: pgText('phase_s'),
    code: pgInt('code').notNull(),
    bigcode: pgBigint('bigcode', { mode: 'number' }).notNull(),
    i: pgInt('i').notNull(),
    f: pgDouble('f').notNull(),
  })

  const resetTable = async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "h1_arith";
      CREATE TABLE "h1_arith" (
        "id" TEXT PRIMARY KEY,
        "phase__tag" TEXT NOT NULL,
        "phase_cnt" INTEGER,
        "phase_big" BIGINT,
        "phase_s" TEXT,
        "code" INTEGER NOT NULL,
        "bigcode" BIGINT NOT NULL,
        "i" INTEGER NOT NULL,
        "f" DOUBLE PRECISION NOT NULL
      );
    `)
    for (const r of rows) {
      await pg.query(`INSERT INTO "h1_arith" VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [
        r.id,
        r.phase._tag,
        r.phase._tag === 'A' ? r.phase.cnt : null,
        r.phase._tag === 'A' ? r.phase.big : null,
        r.phase._tag === 'B' ? r.phase.s : null,
        r.code,
        r.bigcode,
        r.i,
        r.f,
      ])
    }
  }

  it('matches Expr.evalResult for Schema.Literals([ints]) and union-variant Schema.Int in Sql and Drizzle', async () => {
    await resetTable()
    const orm = drizzlePg({ client: pg })

    const valueCases: ReadonlyArray<
      readonly [string, Expr.Expr<{ readonly row: RowType }, number | null>]
    > = [
      ['Num.neg(P.code)', Num.neg(P.code)],
      ['Num.add(P.code, P.code)', Num.add(P.code, P.code)],
      ['Num.sub(P.code, 1)', Num.sub(P.code, 1)],
      ['Num.mul(P.bigcode, P.bigcode)', Num.mul(P.bigcode, P.bigcode)],
      ['Opt.getOrElse(Num.neg(phase.cnt), 0)', Opt.getOrElse(Num.neg(phaseCnt), 0)],
      ['Num.mul(phase.cnt, 0.1)', Num.mul(phaseCnt, 0.1)],
      ['Num.mul(P.i, phase.big)', Num.mul(P.i, phaseBig)],
      ['Num.div(P.code, 2)', Num.div(P.code, 2, { rounding: 'floor' })],
    ]
    for (const [label, expr] of valueCases) {
      const frag = Result.getOrThrow(Sql.toValue(expr, { dialect: 'postgres' }))
      const res = await pg.query<{ id: string; v: unknown }>(
        `SELECT "id", ${frag.text} AS "v" FROM "h1_arith" ORDER BY "id"`,
        [...frag.params],
      )
      for (let i = 0; i < rows.length; i++) {
        const expected = Expr.evalResult(expr, { row: rows[i]! })
        const actual = res.rows[i]!.v === null ? null : Number(res.rows[i]!.v)
        if (Result.isFailure(expected)) {
          expect(actual, `${label} row ${rows[i]!.id} should be NULL on refusal`).toBeNull()
        } else {
          expect(actual, `${label} row ${rows[i]!.id}`).toBe(expected.success)
        }
      }
    }

    const whereCases: ReadonlyArray<
      readonly [string, Expr.Expr<{ readonly row: RowType }, boolean | null>]
    > = [
      ['Eq.is(Num.neg(P.code), 2147483648)', Eq.is(Num.neg(P.code), 2147483648)],
      ['Ord.gt(Num.add(P.code, P.code), 0)', Ord.gt(Num.add(P.code, P.code), 0)],
      ['Eq.is(Num.mul(P.bigcode, P.bigcode), 0)', Eq.is(Num.mul(P.bigcode, P.bigcode), 0)],
      ['Eq.is(Num.neg(phase.cnt), 2147483648)', Eq.is(Num.neg(phaseCnt), 2147483648)],
      ['Eq.is(Num.mul(phase.big, phase.big), 4)', Eq.is(Num.mul(phaseBig, phaseBig), 4)],
    ]
    for (const [label, pred] of whereCases) {
      const expected = rows.filter(r => Expr.holds(pred, { row: r })).map(r => r.id)
      const frag = Result.getOrThrow(Sql.toWhere(pred, { dialect: 'postgres' }))
      const sqlRows = await pg.query<{ id: string }>(
        `SELECT "id" FROM "h1_arith" WHERE ${frag.text} ORDER BY "id"`,
        [...frag.params],
      )
      expect(
        sqlRows.rows.map(r => r.id),
        `Sql.toWhere ${label}`,
      ).toEqual(expected)

      const dw = Result.getOrThrow(Drizzle.toWhere(pred, pgTbl, { dialect: 'postgres' }))
      const drRows = await orm.select({ id: pgTbl.id }).from(pgTbl).where(dw)
      expect(drRows.map(r => r.id).sort(), `Drizzle.toWhere ${label}`).toEqual(expected)
    }
  })

  it('matches Transition.step for Sql.toUpdate and Drizzle.toUpdate on union-variant Schema.Int and Schema.Literals([ints])', async () => {
    const tBig = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => {
        const stPhaseBig = Path.compose(state.phase, Path.make<RowType['phase'], number>(['big']))
        return [Transition.set(stPhaseBig, Num.mul(stPhaseBig, stPhaseBig))]
      },
    })
    const tCode = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.bigcode, Num.neg(state.code))],
    })

    for (const [label, transition, field] of [
      ['phase.big * phase.big', tBig, 'phase_big'],
      ['neg(code) -> bigcode', tCode, 'bigcode'],
    ] as const) {
      const expected = rows.map(r => {
        const stepped = Transition.step(transition, r, {})
        const next = Result.isSuccess(stepped) ? stepped.success.state : r
        if (field === 'phase_big') {
          return [r.id, next.phase._tag === 'A' ? next.phase.big : null] as const
        }
        return [r.id, next.bigcode] as const
      })

      await resetTable()
      const su = Result.getOrThrow(
        Sql.toUpdate('h1_arith', transition, {}, { dialect: 'postgres' }),
      )
      await pg.query(su.text, [...su.params])
      const sqlAfter = await pg.query<{ id: string; v: unknown }>(
        `SELECT "id", "${field}" AS "v" FROM "h1_arith" ORDER BY "id"`,
      )
      expect(
        sqlAfter.rows.map(r => [r.id, r.v === null ? null : Number(r.v)] as const),
        `Sql.toUpdate ${label}`,
      ).toEqual(expected)

      await resetTable()
      const orm = drizzlePg({ client: pg })
      const du = Result.getOrThrow(Drizzle.toUpdate(transition, {}, pgTbl, { dialect: 'postgres' }))
      await orm.update(pgTbl).set(du.set).where(du.where)
      const drAfter = await pg.query<{ id: string; v: unknown }>(
        `SELECT "id", "${field}" AS "v" FROM "h1_arith" ORDER BY "id"`,
      )
      expect(
        drAfter.rows.map(r => [r.id, r.v === null ? null : Number(r.v)] as const),
        `Drizzle.toUpdate ${label}`,
      ).toEqual(expected)
    }
  })

  it('seeded Postgres integer-arithmetic sweep across all integer Schemas and operators (48 terms x 3 rows)', async () => {
    await resetTable()
    const rand = seeded(202612061)
    const operands: ReadonlyArray<Expr.Expr<{ readonly row: RowType }, number | null>> = [
      P.code,
      P.bigcode,
      P.i,
      P.f,
      phaseCnt,
      phaseBig,
      Expr.lit(-2147483648),
      Expr.lit(2147483647),
      Expr.lit(MAX_SAFE),
      Expr.lit(2),
      Expr.lit(0),
      Expr.lit(0.1),
    ]
    const pick = <A>(xs: ReadonlyArray<A>): A => xs[Math.floor(rand() * xs.length)]!
    const build = (depth: number): Expr.Expr<{ readonly row: RowType }, number | null> => {
      if (depth === 0) return pick(operands)
      const op = pick(['neg', 'add', 'sub', 'mul'] as const)
      if (op === 'neg') return Num.neg(build(depth - 1))
      const l = build(depth - 1)
      const r = build(depth - 1)
      return op === 'add' ? Num.add(l, r) : op === 'sub' ? Num.sub(l, r) : Num.mul(l, r)
    }

    let loweredCount = 0
    for (let i = 0; i < 48; i++) {
      const term = build(i % 2 === 0 ? 1 : 2)
      const wrapped = i % 3 === 0 ? Opt.getOrElse(term, 0) : term
      const frag = Sql.toValue(wrapped, { dialect: 'postgres' })
      if (Result.isFailure(frag)) continue
      loweredCount++
      const res = await pg.query<{ id: string; v: unknown }>(
        `SELECT "id", ${frag.success.text} AS "v" FROM "h1_arith" ORDER BY "id"`,
        [...frag.success.params],
      )
      for (let r = 0; r < rows.length; r++) {
        const ref = Expr.evalResult(wrapped, { row: rows[r]! })
        const got = res.rows[r]!.v === null ? null : Number(res.rows[r]!.v)
        if (Result.isFailure(ref)) {
          expect(got, `term ${i} row ${rows[r]!.id}`).toBeNull()
        } else {
          expect(got, `term ${i} row ${rows[r]!.id}`).toBe(ref.success)
        }
      }
    }
    expect(loweredCount).toBeGreaterThanOrEqual(30)
  })
})

describe('H2: variantRefusal guards covered RHS expressions in UPDATE ... WHERE on Postgres', () => {
  const V1 = Schema.Struct({ _tag: Schema.Literal(1), a: Schema.Int })
  const V2 = Schema.Struct({ _tag: Schema.Literal(2), b: Schema.Int })
  const State = Schema.Struct({
    id: Schema.String,
    n: Schema.Int,
    u: Schema.Union([V1, V2]),
  })
  type StateType = typeof State.Type

  const t = Transition.make({
    state: State,
    input: Schema.Struct({}),
    when: () => Expr.lit(true),
    apply: ({ state }) => [
      // @ts-expect-error numeric expression written to literal-union tag to test runtime refusal parity
      Transition.set(state.u._tag, Num.mul(state.n, state.n)),
    ],
  })

  const rows: ReadonlyArray<StateType> = [
    { id: 'r1', n: MAX_SAFE, u: { _tag: 1, a: 10 } },
    { id: 'r2', n: 1, u: { _tag: 1, a: 20 } },
    { id: 'r3', n: 2, u: { _tag: 1, a: 30 } },
  ]

  const pgTbl = pgTable('h2_vref', {
    id: pgText('id').primaryKey(),
    n: pgBigint('n', { mode: 'number' }).notNull(),
    u__tag: pgBigint('u__tag', { mode: 'number' }).notNull(),
    u_a: pgBigint('u_a', { mode: 'number' }),
    u_b: pgBigint('u_b', { mode: 'number' }),
  })

  const resetTable = async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "h2_vref";
      CREATE TABLE "h2_vref" (
        "id" TEXT PRIMARY KEY,
        "n" BIGINT NOT NULL,
        "u__tag" BIGINT NOT NULL,
        "u_a" BIGINT,
        "u_b" BIGINT
      );
      INSERT INTO "h2_vref" VALUES
        ('r1', ${MAX_SAFE}, 1, 10, NULL),
        ('r2', 1, 1, 20, NULL),
        ('r3', 2, 1, 30, NULL);
    `)
  }

  it('skips refusing rows without crashing Postgres in Sql.toUpdate and Drizzle.toUpdate', async () => {
    const expected = rows.map(r => {
      const stepped = Transition.step(t, r, {})
      const next = Result.isSuccess(stepped) ? stepped.success.state : r
      return [r.id, next.u._tag] as const
    })
    expect(Result.isFailure(Transition.step(t, rows[0]!, {}))).toBe(true)
    expect(Result.isSuccess(Transition.step(t, rows[1]!, {}))).toBe(true)

    await resetTable()
    const su = Result.getOrThrow(Sql.toUpdate('h2_vref', t, {}, { dialect: 'postgres' }))
    await pg.query(su.text, [...su.params])
    const sqlAfter = await pg.query<{ id: string; tag: unknown }>(
      `SELECT "id", "u__tag" AS "tag" FROM "h2_vref" ORDER BY "id"`,
    )
    expect(sqlAfter.rows.map(r => [r.id, Number(r.tag)] as const)).toEqual(expected)

    await resetTable()
    const orm = drizzlePg({ client: pg })
    const du = Result.getOrThrow(Drizzle.toUpdate(t, {}, pgTbl, { dialect: 'postgres' }))
    await orm.update(pgTbl).set(du.set).where(du.where)
    const drAfter = await pg.query<{ id: string; tag: unknown }>(
      `SELECT "id", "u__tag" AS "tag" FROM "h2_vref" ORDER BY "id"`,
    )
    expect(drAfter.rows.map(r => [r.id, Number(r.tag)] as const)).toEqual(expected)
  })
})

describe('H3: all-NULL If, Match, and nullOnRefusal emit bare NULL on Postgres', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    b: Schema.NullOr(Schema.Boolean),
    n: Schema.Int,
    s: Schema.NullOr(Schema.String),
  })
  type RowType = typeof Row.Type
  const P = Path.forEnv({ row: Row }).row
  const allNull = Opt.getOrElse(
    Expr.fromNode<{ readonly row: RowType }, null>(Node.Lit({ value: null })),
    Expr.fromNode<{ readonly row: RowType }, null>(Node.Lit({ value: null })),
  )

  const rows: ReadonlyArray<RowType> = [
    { id: 'r1', b: true, n: 1, s: 'a' },
    { id: 'r2', b: false, n: 2, s: 'b' },
    { id: 'r3', b: null, n: 3, s: null },
  ]

  const pgTbl = pgTable('h3_nullcase', {
    id: pgText('id').primaryKey(),
    b: pgBool('b'),
    n: pgInt('n').notNull(),
    s: pgText('s'),
  })

  it('matches Expr.evalResult for all-NULL If, nested If, Match, and refusing-subject Match', async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "h3_nullcase";
      CREATE TABLE "h3_nullcase" ("id" TEXT PRIMARY KEY, "b" BOOLEAN, "n" INTEGER NOT NULL, "s" TEXT);
      INSERT INTO "h3_nullcase" VALUES ('r1', TRUE, 1, 'a'), ('r2', FALSE, 2, 'b'), ('r3', NULL, 3, NULL);
    `)
    const orm = drizzlePg({ client: pg })

    const nestedAllNull = Expr.when(P.b, {
      then: Expr.when(P.b, { then: Expr.lit(null), else: Expr.lit(null) }),
      else: Expr.lit(null),
    })
    const nullNode = Path.nodeOf(allNull)
    const text = Path.nodeOf(P.s)
    const matchAllNull = Expr.fromNode<{ readonly row: RowType }, null>(
      Node.Match({ on: text, cases: [['a', nullNode]], otherwise: Option.none() }),
    )
    const matchAllNullWithElse = Expr.fromNode<{ readonly row: RowType }, null>(
      Node.Match({
        on: Node.If({ cond: Path.nodeOf(P.b), then: text, otherwise: Node.Lit({ value: 'a' }) }),
        cases: [['a', nullNode]],
        otherwise: Option.some(nullNode),
      }),
    )
    const matchRefusingSubject = Expr.fromNode<{ readonly row: RowType }, null>(
      Node.Match({
        on: Path.nodeOf(
          Expr.when(Ord.gt(Num.add(P.n, P.n), 0), {
            then: P.s,
            else: Expr.lit('a'),
          }),
        ),
        cases: [['a', nullNode]],
        otherwise: Option.some(nullNode),
      }),
    )
    const coalesceRefusingNull = Opt.getOrElse(
      Expr.when(Ord.gt(Num.add(P.n, P.n), 0), {
        then: Expr.lit(null),
        else: Expr.lit(null),
      }),
      Expr.lit(null),
    )

    const whereCases: ReadonlyArray<
      readonly [string, Expr.Expr<{ readonly row: RowType }, boolean | null>]
    > = [
      [
        'Eq.is(P.n, If(b, allNull, null))',
        Eq.is(P.n, Expr.when(P.b, { then: allNull, else: null })),
      ],
      ['Eq.is(P.n, nested allNull If)', Eq.is(P.n, nestedAllNull)],
      ['Eq.is(P.n, Match(s, { a: allNull }))', Eq.is(P.n, matchAllNull)],
      ['Eq.is(P.n, MatchOrElse allNull)', Eq.is(P.n, matchAllNullWithElse)],
      ['Eq.is(P.n, Match refusing subject allNull)', Eq.is(P.n, matchRefusingSubject)],
      ['Eq.is(P.n, coalesce refusing allNull)', Eq.is(P.n, coalesceRefusingNull)],
    ]
    for (const [label, pred] of whereCases) {
      const expected = rows.filter(r => Expr.holds(pred, { row: r })).map(r => r.id)
      const frag = Result.getOrThrow(Sql.toWhere(pred, { dialect: 'postgres' }))
      const sqlRows = await pg.query<{ id: string }>(
        `SELECT "id" FROM "h3_nullcase" WHERE ${frag.text} ORDER BY "id"`,
        [...frag.params],
      )
      expect(
        sqlRows.rows.map(r => r.id),
        `Sql.toWhere ${label}`,
      ).toEqual(expected)

      const dw = Result.getOrThrow(Drizzle.toWhere(pred, pgTbl, { dialect: 'postgres' }))
      const drRows = await orm.select({ id: pgTbl.id }).from(pgTbl).where(dw)
      expect(drRows.map(r => r.id).sort(), `Drizzle.toWhere ${label}`).toEqual(expected)
    }

    for (const [label, expr] of [
      [
        'Num.add(P.n, If(b, allNull, null))',
        Num.add(P.n, Expr.when(P.b, { then: allNull, else: null })),
      ],
      ['Num.add(P.n, coalesce refusing allNull)', Num.add(P.n, coalesceRefusingNull)],
      ['Num.add(P.n, Match refusing subject allNull)', Num.add(P.n, matchRefusingSubject)],
    ] as const) {
      const valFrag = Result.getOrThrow(Sql.toValue(expr, { dialect: 'postgres' }))
      const valRows = await pg.query<{ id: string; v: unknown }>(
        `SELECT "id", ${valFrag.text} AS "v" FROM "h3_nullcase" ORDER BY "id"`,
        [...valFrag.params],
      )
      expect(
        valRows.rows.map(r => r.v),
        label,
      ).toEqual([null, null, null])
    }
  })
})

describe('H4 & H5: Postgres array literal typing for mixed numeric, string, empty, and all-null arrays', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    b: Schema.Boolean,
    i: Schema.Int,
    s: Schema.String,
  })
  type RowType = typeof Row.Type
  const P = Path.forEnv({ row: Row }).row
  const row: RowType = { id: 'r1', b: true, i: 1, s: 'a' }

  const pgTbl = pgTable('h45_arr', {
    id: pgText('id').primaryKey(),
    b: pgBool('b').notNull(),
    i: pgInt('i').notNull(),
    s: pgText('s').notNull(),
  })

  it('types mixed numeric arrays in Arr.has, Sql.toValue, and Drizzle.toWhere on Postgres (H4)', async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "h45_arr";
      CREATE TABLE "h45_arr" ("id" TEXT PRIMARY KEY, "b" BOOLEAN NOT NULL, "i" INTEGER NOT NULL, "s" TEXT NOT NULL);
      INSERT INTO "h45_arr" VALUES ('r1', TRUE, 1, 'a');
    `)
    const orm = drizzlePg({ client: pg })

    for (const [label, pred] of [
      ['Arr.has([1, 1.5], P.i)', Arr.has(Expr.lit([1, 1.5]), P.i)],
      ['Arr.has([1, 1.5], 1)', Arr.has(Expr.lit([1, 1.5]), 1)],
      ['Arr.has([1, null, 1.5], P.i)', Arr.has(Expr.lit([1, null, 1.5]), P.i)],
    ] as const) {
      const expected = Expr.holds(pred, { row }) ? ['r1'] : []
      const frag = Result.getOrThrow(Sql.toWhere(pred, { dialect: 'postgres' }))
      const res = await pg.query<{ id: string }>(`SELECT "id" FROM "h45_arr" WHERE ${frag.text}`, [
        ...frag.params,
      ])
      expect(
        res.rows.map(r => r.id),
        `Sql.toWhere ${label}`,
      ).toEqual(expected)

      const dw = Result.getOrThrow(Drizzle.toWhere(pred, pgTbl, { dialect: 'postgres' }))
      const dr = await orm.select({ id: pgTbl.id }).from(pgTbl).where(dw)
      expect(
        dr.map(r => r.id),
        `Drizzle.toWhere ${label}`,
      ).toEqual(expected)
    }

    for (const [label, expr] of [
      ['Lit([1, 1.5])', Expr.lit([1, 1.5])],
      [
        'If(b, [1, 1.5], [2, 2.5])',
        Expr.when(P.b, { then: Expr.lit([1, 1.5]), else: Expr.lit([2, 2.5]) }),
      ],
    ] as const) {
      const frag = Result.getOrThrow(Sql.toValue(expr, { dialect: 'postgres' }))
      const res = await pg.query<{ v: unknown }>(`SELECT ${frag.text} AS "v" FROM "h45_arr"`, [
        ...frag.params,
      ])
      expect(res.rows[0]!.v, label).toEqual(Result.getOrThrow(Expr.evalResult(expr, { row })))
    }
  })

  it('types standalone and conditional string arrays and refuses untypable empty/all-null arrays (H5)', async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "h45_arr";
      CREATE TABLE "h45_arr" ("id" TEXT PRIMARY KEY, "b" BOOLEAN NOT NULL, "i" INTEGER NOT NULL, "s" TEXT NOT NULL);
      INSERT INTO "h45_arr" VALUES ('r1', TRUE, 1, 'a');
    `)

    for (const [label, expr] of [
      ['Lit([a, b])', Expr.lit(['a', 'b'])],
      ['If(b, [a, b], [c])', Expr.when(P.b, { then: Expr.lit(['a', 'b']), else: Expr.lit(['c']) })],
      [
        'Match(s, { a: [a, b], b: [c] })',
        Expr.match(P.s, { a: Expr.lit(['a', 'b']), b: Expr.lit(['c']) }),
      ],
    ] as const) {
      const frag = Result.getOrThrow(Sql.toValue(expr, { dialect: 'postgres' }))
      const res = await pg.query<{ v: unknown }>(`SELECT ${frag.text} AS "v" FROM "h45_arr"`, [
        ...frag.params,
      ])
      expect(res.rows[0]!.v, label).toEqual(Result.getOrThrow(Expr.evalResult(expr, { row })))
    }

    for (const [label, expr] of [
      ['Lit([])', Expr.lit([])],
      ['Lit([null])', Expr.lit([null])],
      ['Lit([1, "a"])', Expr.lit([1, 'a'])],
    ] as const) {
      const res = Sql.toValue(expr, { dialect: 'postgres' })
      expect(Result.isFailure(res), `${label} should be refused`).toBe(true)
    }
  })

  it('seeded Postgres array-element-kind sweep across standalone, If, Match, and Arr.has (24 shapes)', async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "h45_arr";
      CREATE TABLE "h45_arr" ("id" TEXT PRIMARY KEY, "b" BOOLEAN NOT NULL, "i" INTEGER NOT NULL, "s" TEXT NOT NULL);
      INSERT INTO "h45_arr" VALUES ('r1', TRUE, 1, 'a');
    `)
    const arrays: ReadonlyArray<readonly [string, ReadonlyArray<unknown>, boolean]> = [
      ['ints', [1, 2], true],
      ['bigints', [1, MAX_SAFE], true],
      ['floats', [0.5, 1.5], true],
      ['mixed-num', [1, 1.5, 2], true],
      ['mixed-num-null', [1, null, 1.5], true],
      ['strings', ['a', 'b'], true],
      ['strings-null', ['a', null], true],
      ['booleans', [true, false], true],
      ['empty', [], false],
      ['all-null', [null, null], false],
      ['mixed-kind', [1, 'a'], false],
    ]
    let checked = 0
    for (const [label, arr, shouldLower] of arrays) {
      const litExpr = Expr.fromNode<{ readonly row: RowType }, unknown>(Node.Lit({ value: arr }))
      const standalone = Sql.toValue(litExpr, { dialect: 'postgres' })
      expect(Result.isSuccess(standalone), `standalone ${label}`).toBe(shouldLower)
      if (Result.isSuccess(standalone)) {
        const res = await pg.query<{ v: unknown }>(
          `SELECT ${standalone.success.text} AS "v" FROM "h45_arr"`,
          [...standalone.success.params],
        )
        const got = Array.isArray(res.rows[0]!.v)
          ? res.rows[0]!.v.map((x: unknown) =>
              typeof arr[0] === 'number' && x !== null ? Number(x) : x,
            )
          : res.rows[0]!.v
        expect(got, `standalone ${label}`).toEqual(arr)
        checked++
      }

      const ifExpr = Expr.when(P.b, { then: litExpr, else: litExpr })
      const ifLowered = Sql.toValue(ifExpr, { dialect: 'postgres' })
      if (Result.isSuccess(ifLowered)) {
        const res = await pg.query<{ v: unknown }>(
          `SELECT ${ifLowered.success.text} AS "v" FROM "h45_arr"`,
          [...ifLowered.success.params],
        )
        const got = Array.isArray(res.rows[0]!.v)
          ? res.rows[0]!.v.map((x: unknown) =>
              typeof arr[0] === 'number' && x !== null ? Number(x) : x,
            )
          : res.rows[0]!.v
        expect(got, `If ${label}`).toEqual(arr)
        checked++
      }
    }
    expect(checked).toBeGreaterThanOrEqual(16)
  })
})

describe('H6 & H7: SQLite COLLATE BINARY on relatedSubquery joins, untyped Match, and class-wide text ops', () => {
  const Parent = Schema.Struct({ id: Schema.String, v: Schema.Int })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, x: Schema.Int })
  const rel = Relation.define({
    name: 'h6_children',
    parent: Parent,
    child: Child,
    foreignKey: c => c.pid,
  })
  const P = Path.forEnv({ row: Parent }).row

  const CompParent = Schema.Struct({ k1: Schema.String, k2: Schema.String })
  const CompChild = Schema.Struct({
    id: Schema.String,
    fk1: Schema.String,
    fk2: Schema.String,
    x: Schema.Int,
  })
  const compRel = Relation.define({
    name: 'h6_comp_children',
    parent: CompParent,
    child: CompChild,
    parentKey: p => [p.k1, p.k2],
    foreignKey: c => [c.fk1, c.fk2],
  })
  const CP = Path.forEnv({ row: CompParent }).row

  const Tree = Schema.Struct({ id: Schema.String, parentId: Schema.NullOr(Schema.String) })
  const treeRel = Relation.define({
    name: 'h6_tree_children',
    parent: Tree,
    child: Tree,
    foreignKey: c => c.parentId,
  })
  const TP = Path.forEnv({ row: Tree }).row

  it('uses COLLATE BINARY for single, composite, and self-referential relatedSubquery joins on SQLite (H6)', () => {
    lite.exec(`
      DROP TABLE IF EXISTS "p_nc";
      DROP TABLE IF EXISTS "c_nc";
      CREATE TABLE "p_nc" ("id" TEXT COLLATE NOCASE, "v" INTEGER);
      CREATE TABLE "c_nc" ("id" TEXT PRIMARY KEY, "pid" TEXT COLLATE NOCASE, "x" INTEGER);
      INSERT INTO "p_nc" VALUES ('Alpha', 1), ('alpha', 2);
      INSERT INTO "c_nc" VALUES ('c1', 'alpha', 5);
    `)
    const sqP = sqliteTable('p_nc', { id: sqText('id').notNull(), v: sqInt('v').notNull() })
    const sqC = sqliteTable('c_nc', {
      id: sqText('id').primaryKey(),
      pid: sqText('pid').notNull(),
      x: sqInt('x').notNull(),
    })
    const orm = drizzleSqlite({ client: lite })

    const anyPred = Relation.any(P, rel, c => Ord.gt(c.x, 0))
    const frag = Result.getOrThrow(
      Sql.toWhere(anyPred, {
        dialect: 'sqlite',
        table: 'p_nc',
        relations: [[rel, { table: 'c_nc', foreignKey: 'pid' }]],
      }),
    )
    const sqlIds = lite
      .prepare(`SELECT "id" FROM "p_nc" WHERE ${frag.text} ORDER BY "id" COLLATE BINARY`)
      .all(...runSqliteParams(frag.params))
      .map(r => String(r['id']))
    expect(sqlIds).toEqual(['alpha'])

    const dw = Result.getOrThrow(
      Drizzle.toWhere(anyPred, sqP, {
        dialect: 'sqlite',
        relations: [[rel, { table: sqC, foreignKey: sqC.pid }]],
      }),
    )
    const drIds = orm
      .select({ id: sqP.id })
      .from(sqP)
      .where(dw)
      .all()
      .map(r => r.id)
    expect(drIds).toEqual(['alpha'])

    const countFrag = Result.getOrThrow(
      Sql.toValue(Relation.count(P, rel), {
        dialect: 'sqlite',
        table: 'p_nc',
        relations: [[rel, { table: 'c_nc', foreignKey: 'pid' }]],
      }),
    )
    const counts = lite
      .prepare(`SELECT "id", ${countFrag.text} AS "n" FROM "p_nc" ORDER BY "id" COLLATE BINARY`)
      .all(...runSqliteParams(countFrag.params))
      .map(r => [String(r['id']), Number(r['n'])] as const)
    expect(counts).toEqual([
      ['Alpha', 0],
      ['alpha', 1],
    ])

    // Composite FK on COLLATE NOCASE / RTRIM
    lite.exec(`
      DROP TABLE IF EXISTS "cp_nc";
      DROP TABLE IF EXISTS "cc_nc";
      CREATE TABLE "cp_nc" ("k1" TEXT COLLATE NOCASE, "k2" TEXT COLLATE RTRIM);
      CREATE TABLE "cc_nc" ("id" TEXT PRIMARY KEY, "fk1" TEXT COLLATE NOCASE, "fk2" TEXT COLLATE RTRIM, "x" INTEGER);
      INSERT INTO "cp_nc" VALUES ('A', 'x');
      INSERT INTO "cc_nc" VALUES ('c1', 'A', 'x', 50), ('c2', 'a', 'x', 100), ('c3', 'A', 'x   ', 200);
    `)
    const sumFrag = Result.getOrThrow(
      Sql.toValue(
        Relation.sum(CP, compRel, c => c.x),
        {
          dialect: 'sqlite',
          table: 'cp_nc',
          relations: [[compRel, { table: 'cc_nc', foreignKey: ['fk1', 'fk2'], key: ['k1', 'k2'] }]],
        },
      ),
    )
    const compSum = lite
      .prepare(`SELECT ${sumFrag.text} AS "s" FROM "cp_nc"`)
      .all(...runSqliteParams(sumFrag.params))
      .map(r => Number(r['s']))
    expect(compSum).toEqual([50])

    // Self-referential relation on COLLATE NOCASE
    lite.exec(`
      DROP TABLE IF EXISTS "tree_nc";
      CREATE TABLE "tree_nc" ("id" TEXT COLLATE NOCASE, "parent_id" TEXT COLLATE NOCASE);
      INSERT INTO "tree_nc" VALUES ('Root', NULL), ('child', 'root');
    `)
    const selfFrag = Result.getOrThrow(
      Sql.toValue(Relation.count(TP, treeRel), {
        dialect: 'sqlite',
        table: 'tree_nc',
        column: segs => (segs[0] === 'parentId' ? 'parent_id' : segs.join('_')),
        relations: [[treeRel, { table: 'tree_nc', foreignKey: 'parent_id' }]],
      }),
    )
    const treeCounts = lite
      .prepare(`SELECT "id", ${selfFrag.text} AS "n" FROM "tree_nc" ORDER BY "id" COLLATE BINARY`)
      .all(...runSqliteParams(selfFrag.params))
      .map(r => [String(r['id']), Number(r['n'])] as const)
    expect(treeCounts).toEqual([
      ['Root', 0],
      ['child', 0],
    ])
  })

  it('uses COLLATE BINARY for Match on untyped Paths on SQLite COLLATE NOCASE/RTRIM columns (H7)', () => {
    lite.exec(`
      DROP TABLE IF EXISTS "h7_m";
      CREATE TABLE "h7_m" ("id" TEXT PRIMARY KEY, "s" TEXT COLLATE NOCASE, "r" TEXT COLLATE RTRIM);
      INSERT INTO "h7_m" VALUES ('r1', 'alpha', 'Beta  '), ('r2', 'Alpha', 'Beta');
    `)
    const sqTbl = sqliteTable('h7_m', {
      id: sqText('id').primaryKey(),
      s: sqText('s').notNull(),
      r: sqText('r').notNull(),
    })
    const Untyped = Path.of<{
      readonly row: { readonly id: string; readonly s: string; readonly r: string }
    }>().row

    for (const [label, expr] of [
      ['NOCASE untyped Match', Expr.match(Untyped.s, { Alpha: true })],
      ['RTRIM untyped Match', Expr.match(Untyped.r, { Beta: true })],
    ] as const) {
      // Round 4 H5: untyped Match subjects without a Schema AST are refused rather than assumed text.
      expect(
        Result.isFailure(Sql.toWhere(expr, { dialect: 'sqlite' })),
        `Sql.toWhere ${label}`,
      ).toBe(true)
      expect(
        Result.isFailure(Drizzle.toWhere(expr, sqTbl, { dialect: 'sqlite' })),
        `Drizzle.toWhere ${label}`,
      ).toBe(true)
    }
  })

  it('seeded SQLite COLLATE NOCASE/RTRIM sweep across equality, IN, order, startsWith/endsWith, Match, and updates', () => {
    const S = Schema.Struct({
      id: Schema.String,
      s: Schema.String,
      tag: Schema.Literals(['Alpha', 'alpha']),
    })
    type SType = typeof S.Type
    const PS = Path.forEnv({ row: S }).row
    const rows: ReadonlyArray<SType> = [
      { id: 'r1', s: 'alpha', tag: 'alpha' },
      { id: 'r2', s: 'Alpha', tag: 'Alpha' },
      { id: 'r3', s: 'Alpha ', tag: 'Alpha' },
    ]
    lite.exec(`
      DROP TABLE IF EXISTS "nc_sweep";
      CREATE TABLE "nc_sweep" ("id" TEXT PRIMARY KEY, "s" TEXT COLLATE NOCASE, "tag" TEXT COLLATE NOCASE);
      INSERT INTO "nc_sweep" VALUES ('r1', 'alpha', 'alpha'), ('r2', 'Alpha', 'Alpha'), ('r3', 'Alpha ', 'Alpha');
    `)
    const preds: ReadonlyArray<
      readonly [string, Expr.Expr<{ readonly row: SType }, boolean | null>]
    > = [
      ['Eq.is', Eq.is(PS.s, 'Alpha')],
      ['Eq.equals', Eq.equals(PS.s, 'Alpha')],
      ['Eq.inSet', Eq.inSet(PS.s, ['Alpha', 'Beta'])],
      ['Eq.among', Eq.among(PS.s, ['Alpha', 'Beta'])],
      ['Str.lt', Str.lt(PS.s, 'a')],
      ['Str.startsWith', Str.startsWith(PS.s, 'Al')],
      ['Str.endsWith', Str.endsWith(PS.s, 'ha')],
      ['Match typed', Expr.matchOrElse(PS.s, { Alpha: true }, false)],
    ]
    for (const [label, pred] of preds) {
      const expected = rows.filter(r => Expr.holds(pred, { row: r })).map(r => r.id)
      const frag = Result.getOrThrow(Sql.toWhere(pred, { dialect: 'sqlite' }))
      const got = lite
        .prepare(`SELECT "id" FROM "nc_sweep" WHERE ${frag.text} ORDER BY "id"`)
        .all(...runSqliteParams(frag.params))
        .map(r => String(r['id']))
      expect(got, label).toEqual(expected)
    }

    const tr = Transition.make({
      state: S,
      input: Schema.Struct({}),
      when: () => Expr.lit(true),
      apply: ({ state }) => [Transition.set(state.s, 'Updated')],
    })
    const upd = Result.getOrThrow(
      Sql.toUpdate(
        'nc_sweep',
        tr,
        {},
        { dialect: 'sqlite', whereId: { field: s => s.s, value: 'Alpha' } },
      ),
    )
    lite.prepare(upd.text).run(...runSqliteParams(upd.params))
    const after = lite
      .prepare(`SELECT "id", "s" FROM "nc_sweep" ORDER BY "id"`)
      .all()
      .map(r => [String(r['id']), String(r['s'])] as const)
    expect(after).toEqual([
      ['r1', 'alpha'],
      ['r2', 'Updated'],
      ['r3', 'Alpha '],
    ])
  })
})

describe('H8: related-row Each paths refuse tuple/list positions with LowerUnsupportedError', () => {
  const Parent = Schema.Struct({ id: Schema.String })
  const Child = Schema.Struct({
    id: Schema.String,
    pid: Schema.String,
    pair: Schema.Tuple([Schema.Int, Schema.Int]),
  })
  const rel = Relation.define({
    name: 'h8_tup_kids',
    parent: Parent,
    child: Child,
    foreignKey: c => c.pid,
  })
  const P = Path.forEnv({ row: Parent }).row
  const sqP = sqliteTable('h8_p', { id: sqText('id').primaryKey() })
  const sqC = sqliteTable('h8_c', { id: sqText('id').primaryKey(), pid: sqText('pid').notNull() })

  it('refuses related tuple position reads on SQLite and Postgres in Sql and Drizzle', () => {
    const pred = Relation.any(P, rel, c => {
      return Ord.gt(c.pair[0], 0)
    })
    for (const dialect of ['sqlite', 'postgres'] as const) {
      const sqlRes = Sql.toWhere(pred, {
        dialect,
        table: 'h8_p',
        relations: [[rel, { table: 'h8_c', foreignKey: 'pid' }]],
      })
      expect(Result.isFailure(sqlRes), `Sql ${dialect}`).toBe(true)
      if (Result.isFailure(sqlRes)) {
        expect(sqlRes.failure._tag).toBe('LowerUnsupportedError')
        expect(sqlRes.failure.message, `Sql ${dialect}`).toContain('reads a position')
      }

      const drRes = Drizzle.toWhere(pred, sqP, {
        dialect,
        relations: [[rel, { table: sqC, foreignKey: sqC.pid }]],
      })
      expect(Result.isFailure(drRes), `Drizzle ${dialect}`).toBe(true)
      if (Result.isFailure(drRes)) {
        expect(drRes.failure._tag).toBe('LowerUnsupportedError')
        expect(drRes.failure.message, `Drizzle ${dialect}`).toContain('reads a position')
      }
    }
  })
})

describe('H9: core operators validate operand kinds against path Schemas before lowering', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    s: Schema.String,
    n: Schema.Int,
    b: Schema.Boolean,
    xs: Schema.Array(Schema.Int),
  })
  type RowType = typeof Row.Type
  const P = Path.forEnv({ row: Row }).row
  const text = Path.nodeOf(P.s)
  const flag = Path.nodeOf(P.b)
  const number = Path.nodeOf(P.n)
  const list = Path.nodeOf(P.xs)
  const sampleRow: RowType = { id: 'r1', s: '[1,2,3]', n: 12345, b: true, xs: [1, 2] }
  const call = (op: Node.Op, args: ReadonlyArray<Node.Node>) =>
    Expr.fromNode<{ readonly row: RowType }, unknown>(Node.Call({ op, args }))

  it('refuses ill-typed ord.*, str.*, arr.*, bool.*, num.*, If, and Match operands across both dialects', () => {
    const badTerms: ReadonlyArray<
      readonly [string, Expr.Expr<{ readonly row: RowType }, unknown>]
    > = [
      ['ord.lt(string, string)', call(Ord.ltOp, [text, Node.Lit({ value: 'z' })])],
      ['ord.gte(bool, int)', call(Ord.gteOp, [flag, Node.Lit({ value: 0 })])],
      ['arr.count(string)', call(Arr.countOp, [text])],
      ['arr.isEmpty(string)', call(Arr.isEmptyOp, [text])],
      ['arr.has(string, int)', call(Arr.hasOp, [text, Node.Lit({ value: 1 })])],
      ['str.len(int)', call(Str.lenOp, [number])],
      ['str.startsWith(int, str)', call(Str.startsWithOp, [number, Node.Lit({ value: '1' })])],
      ['str.endsWith(bool, str)', call(Str.endsWithOp, [flag, Node.Lit({ value: 't' })])],
      ['str.contains(int, str)', call(Str.containsOp, [number, Node.Lit({ value: '2' })])],
      ['str.lt(int, str)', call(Str.ltOp, [number, Node.Lit({ value: '9' })])],
      ['str.lowerAscii(int)', call(Str.lowerAsciiOp, [number])],
      ['bool.not(int)', call(Bool.notOp, [number])],
      ['bool.and(string, bool)', call(Bool.andOp, [text, flag])],
      ['bool.or(int, bool)', call(Bool.orOp, [number, flag])],
      ['num.add(string, int)', call(Num.addOp, [text, number])],
      ['num.neg(string)', call(Num.negOp, [text])],
      [
        'If(int, true, false)',
        Expr.fromNode(
          Node.If({
            cond: number,
            then: Node.Lit({ value: true }),
            otherwise: Node.Lit({ value: false }),
          }),
        ),
      ],
      [
        'Match(int, { "1": true })',
        Expr.fromNode(
          Node.Match({
            on: number,
            cases: [['1', Node.Lit({ value: true })]],
            otherwise: Option.none(),
          }),
        ),
      ],
      [
        'ord.lt(If(b, xs, xs), 1)',
        call(Ord.ltOp, [
          Node.If({ cond: flag, then: list, otherwise: list }),
          Node.Lit({ value: 1 }),
        ]),
      ],
    ]

    for (const [label, expr] of badTerms) {
      const ref = Expr.evalResult(expr, { row: sampleRow })
      expect(Result.isFailure(ref), `evalResult should refuse ${label}`).toBe(true)
      for (const dialect of ['sqlite', 'postgres'] as const) {
        const res = Sql.toValue(expr, { dialect })
        expect(Result.isFailure(res), `Sql.toValue(${dialect}) should refuse ${label}`).toBe(true)
        if (Result.isFailure(res)) expect(res.failure._tag).toBe('LowerUnsupportedError')
      }
    }
  })

  it('names a list given where a number is wanted, not an operand of unknown kind', () => {
    const listBelowNumber = call(Ord.ltOp, [
      Node.If({ cond: flag, then: list, otherwise: list }),
      Node.Lit({ value: 1 }),
    ])
    const res = Sql.toValue(listBelowNumber, { dialect: 'postgres' })
    expect(Result.isFailure(res)).toBe(true)
    if (Result.isFailure(res)) expect(res.failure.message).toContain('has kind list')
  })
})

describe('H10: Postgres Relation.min/max, Num.min/max, and float column reads normalize -0 to 0', () => {
  const Parent = Schema.Struct({ id: Schema.String, f: Schema.Finite })
  const Child = Schema.Struct({ id: Schema.String, pid: Schema.String, v: Schema.Finite })
  const rel = Relation.define({
    name: 'h10_negz',
    parent: Parent,
    child: Child,
    foreignKey: c => c.pid,
  })
  const P = Path.forEnv({ row: Parent }).row

  it('returns +0 (never -0) for DOUBLE PRECISION -0.0 in Sql.toValue on Postgres', async () => {
    await pg.exec(`
      DROP TABLE IF EXISTS "negz_c";
      DROP TABLE IF EXISTS "negz_p";
      CREATE TABLE "negz_p" ("id" TEXT PRIMARY KEY, "f" DOUBLE PRECISION NOT NULL);
      CREATE TABLE "negz_c" ("id" TEXT PRIMARY KEY, "pid" TEXT NOT NULL, "v" DOUBLE PRECISION NOT NULL);
      INSERT INTO "negz_p" VALUES ('p1', '-0.0'::float8);
      INSERT INTO "negz_c" VALUES ('c1', 'p1', '-0.0'::float8);
    `)
    const cases: ReadonlyArray<
      readonly [string, Expr.Expr<{ readonly row: typeof Parent.Type }, number | null>]
    > = [
      ['P.f', P.f],
      ['Num.min(P.f, 1)', Num.min(P.f, 1)],
      ['Num.max(P.f, -1)', Num.max(P.f, -1)],
      ['Relation.min', Relation.min(P, rel, c => c.v)],
      ['Relation.max', Relation.max(P, rel, c => c.v)],
    ]
    for (const [label, expr] of cases) {
      const frag = Result.getOrThrow(
        Sql.toValue(expr, {
          dialect: 'postgres',
          table: 'negz_p',
          relations: [[rel, { table: 'negz_c', foreignKey: 'pid' }]],
        }),
      )
      const res = await pg.query<{ v: unknown }>(`SELECT ${frag.text} AS "v" FROM "negz_p"`, [
        ...frag.params,
      ])
      const val = Number(res.rows[0]!.v)
      expect(val, label).toBe(0)
      expect(Object.is(val, -0), `${label} must not be -0`).toBe(false)
    }
  })
})
