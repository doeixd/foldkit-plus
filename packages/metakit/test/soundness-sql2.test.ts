/**
 * Soundness regressions for H1–H11 of the second SQL and Drizzle soundness pass
 * (2026-12-06). Each High is tested against its reference (`Expr.evalResult`,
 * `Transition.step`, or `Schema.is`) on both SQLite (`node:sqlite`) and
 * Postgres (`@electric-sql/pglite`), through both `@doeixd/metakit/sql` and
 * `@doeixd/metakit/drizzle`.
 * `pnpm mutate packages/metakit/test/soundness-sql2.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import {
  boolean as pgBool,
  doublePrecision as pgDouble,
  integer as pgInt,
  pgTable,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer as sqInt, sqliteTable, text as sqText } from 'drizzle-orm/sqlite-core'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Num, Opt, Ord, Path, Str, Transition } from '@doeixd/metakit'
import * as Domain from '@doeixd/metakit/domain'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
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

describe('H6: Sql.toUpdate and Drizzle.toUpdate refuse writes inside NullOr/UndefinedOr Option(Struct)', () => {
  const Inner = Schema.Struct({ a: Schema.Int })
  const NullOrOptState = Schema.Struct({
    id: Schema.String,
    box: Schema.NullOr(Schema.Option(Inner)),
  })
  const UndefinedOrOptState = Schema.Struct({
    id: Schema.String,
    box: Schema.UndefinedOr(Schema.Option(Inner)),
  })
  const Input = Schema.Struct({ v: Schema.Int })

  const WriteNullOrOpt = Transition.make({
    state: NullOrOptState,
    input: Input,
    apply: ({ state, input }) => [Transition.set(state.box.a, input.v)],
  })
  const WriteUndefinedOrOpt = Transition.make({
    state: UndefinedOrOptState,
    input: Input,
    apply: ({ state, input }) => [Transition.set(state.box.a, input.v)],
  })

  const pgTbl = pgTable('h6_tbl', { id: pgText('id').primaryKey(), box_a: pgInt('box_a') })
  const sqTbl = sqliteTable('h6_tbl', { id: sqText('id').primaryKey(), box_a: sqInt('box_a') })

  it('refuses writes inside NullOr(Option(Struct)) where Transition.step refuses', () => {
    const stepped = Transition.step(
      WriteNullOrOpt,
      { id: '1', box: Option.some({ a: 10 }) },
      { v: 99 },
    )
    expect(Result.isFailure(stepped)).toBe(true)
    if (Result.isFailure(stepped)) {
      expect(stepped.failure.why._tag).toBe('Unwritable')
    }

    for (const dialect of dialects) {
      const sqlRes = Sql.toUpdate('h6_tbl', WriteNullOrOpt, { v: 99 }, { dialect })
      expect(Result.isFailure(sqlRes)).toBe(true)
      if (Result.isFailure(sqlRes)) {
        expect(sqlRes.failure._tag).toBe('LowerUnsupportedError')
      }
      const drRes = Drizzle.toUpdate(
        WriteNullOrOpt,
        { v: 99 },
        dialect === 'postgres' ? pgTbl : sqTbl,
        { dialect },
      )
      expect(Result.isFailure(drRes)).toBe(true)
      if (Result.isFailure(drRes)) {
        expect(drRes.failure._tag).toBe('LowerUnsupportedError')
      }
    }
  })

  it('refuses writes inside UndefinedOr(Option(Struct)) where Transition.step refuses', () => {
    const stepped = Transition.step(
      WriteUndefinedOrOpt,
      { id: '1', box: Option.some({ a: 10 }) },
      { v: 99 },
    )
    expect(Result.isFailure(stepped)).toBe(true)
    if (Result.isFailure(stepped)) {
      expect(stepped.failure.why._tag).toBe('Unwritable')
    }

    for (const dialect of dialects) {
      const sqlRes = Sql.toUpdate('h6_tbl', WriteUndefinedOrOpt, { v: 99 }, { dialect })
      expect(Result.isFailure(sqlRes)).toBe(true)
      if (Result.isFailure(sqlRes)) {
        expect(sqlRes.failure._tag).toBe('LowerUnsupportedError')
      }
      const drRes = Drizzle.toUpdate(
        WriteUndefinedOrOpt,
        { v: 99 },
        dialect === 'postgres' ? pgTbl : sqTbl,
        { dialect },
      )
      expect(Result.isFailure(drRes)).toBe(true)
      if (Result.isFailure(drRes)) {
        expect(drRes.failure._tag).toBe('LowerUnsupportedError')
      }
    }
  })
})

describe('H7: Sql.toUpdate and Drizzle.toUpdate refuse whole-struct/variant writes whose RHS residualizes to Refusal', () => {
  const PhaseA = Schema.Struct({ _tag: Schema.Literal('A'), x: Schema.Int })
  const PhaseB = Schema.Struct({ _tag: Schema.Literal('B'), y: Schema.Int })
  const Phase = Schema.Union([PhaseA, PhaseB])
  const UnionState = Schema.Struct({ id: Schema.String, phase: Phase })
  const UnionInput = Schema.Struct({ n: Schema.Int })

  const ReplacePhase = Transition.make({
    state: UnionState,
    input: UnionInput,
    apply: ({ state, input }) => [
      Transition.replace(state.phase, PhaseA, { x: Num.add(input.n, 1) }),
    ],
  })

  const Box = Schema.Struct({ a: Schema.Int, b: Domain.Text.schema })
  const StructState = Schema.Struct({ id: Schema.String, box: Box })
  const StructInput = Schema.Struct({ n: Schema.Int, t: Domain.Text.schema })

  const ReplaceBox = Transition.make({
    state: StructState,
    input: StructInput,
    apply: ({ state, input }) => [
      Transition.replace(state.box, Box, { a: Num.add(input.n, 1), b: input.t }),
    ],
  })

  const pgPhaseTbl = pgTable('h7_phase', {
    id: pgText('id').primaryKey(),
    phase__tag: pgText('phase__tag'),
    phase_x: pgInt('phase_x'),
    phase_y: pgInt('phase_y'),
  })
  const sqPhaseTbl = sqliteTable('h7_phase', {
    id: sqText('id').primaryKey(),
    phase__tag: sqText('phase__tag'),
    phase_x: sqInt('phase_x'),
    phase_y: sqInt('phase_y'),
  })
  const pgBoxTbl = pgTable('h7_box', {
    id: pgText('id').primaryKey(),
    box_a: pgInt('box_a'),
    box_b: pgText('box_b'),
  })
  const sqBoxTbl = sqliteTable('h7_box', {
    id: sqText('id').primaryKey(),
    box_a: sqInt('box_a'),
    box_b: sqText('box_b'),
  })

  it('refuses a tagged-union Transition.replace whose RHS folds to Lit(Refusal) instead of writing "Refusal" as _tag', () => {
    const stepped = Transition.step(
      ReplacePhase,
      { id: '1', phase: { _tag: 'B', y: 5 } },
      { n: Number.MAX_SAFE_INTEGER },
    )
    expect(Result.isFailure(stepped)).toBe(true)

    for (const dialect of dialects) {
      const sqlRes = Sql.toUpdate(
        'h7_phase',
        ReplacePhase,
        { n: Number.MAX_SAFE_INTEGER },
        { dialect },
      )
      expect(Result.isFailure(sqlRes)).toBe(true)
      const drRes = Drizzle.toUpdate(
        ReplacePhase,
        { n: Number.MAX_SAFE_INTEGER },
        dialect === 'postgres' ? pgPhaseTbl : sqPhaseTbl,
        { dialect },
      )
      expect(Result.isFailure(drRes)).toBe(true)
    }
  })

  it('refuses a plain-struct Transition.replace whose RHS folds to Lit(Refusal) instead of nulling all columns', () => {
    const stepped = Transition.step(
      ReplaceBox,
      { id: '1', box: { a: 7, b: 'ok' } },
      { n: Number.MAX_SAFE_INTEGER, t: 'next' },
    )
    expect(Result.isFailure(stepped)).toBe(true)

    for (const dialect of dialects) {
      const sqlRes = Sql.toUpdate(
        'h7_box',
        ReplaceBox,
        { n: Number.MAX_SAFE_INTEGER, t: 'next' },
        { dialect },
      )
      expect(Result.isFailure(sqlRes)).toBe(true)
      const drRes = Drizzle.toUpdate(
        ReplaceBox,
        { n: Number.MAX_SAFE_INTEGER, t: 'next' },
        dialect === 'postgres' ? pgBoxTbl : sqBoxTbl,
        { dialect },
      )
      expect(Result.isFailure(drRes)).toBe(true)
    }
  })
})

describe('H8: wholeColumns refuses union shared struct fields with variant-specific Schemas', () => {
  const State = Schema.Union([
    Schema.Struct({
      _tag: Schema.Literal('A'),
      payload: Schema.NullOr(Schema.Struct({ x: Schema.Int })),
    }),
    Schema.Struct({
      _tag: Schema.Literal('B'),
      payload: Schema.NullOr(Schema.Struct({ y: Schema.String })),
    }),
  ])
  const MixedState = Schema.Union([
    Schema.Struct({
      _tag: Schema.Literal('A'),
      payload: Schema.NullOr(Schema.Struct({ x: Schema.Int })),
    }),
    Schema.Struct({
      _tag: Schema.Literal('B'),
      payload: Schema.NullOr(Schema.String),
    }),
  ])
  const ClearPayload = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.payload, null)],
  })
  const ClearMixed = Transition.make({
    state: MixedState,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.payload, null)],
  })
  const pgTbl = pgTable('h8_tbl', {
    _tag: pgText('_tag'),
    payload: pgText('payload'),
    payload_x: pgInt('payload_x'),
    payload_y: pgText('payload_y'),
  })
  const sqTbl = sqliteTable('h8_tbl', {
    _tag: sqText('_tag'),
    payload: sqText('payload'),
    payload_x: sqInt('payload_x'),
    payload_y: sqText('payload_y'),
  })

  it('refuses whole-struct writes when union variants give the target distinct struct Schemas', () => {
    const expectRefused = <S>(transition: Transition.Transition<S, {}, never>) => {
      for (const dialect of dialects) {
        const sqlRes = Sql.toUpdate('h8_tbl', transition, {}, { dialect })
        expect(Result.isFailure(sqlRes)).toBe(true)
        if (Result.isFailure(sqlRes)) {
          expect(sqlRes.failure._tag).toBe('LowerUnsupportedError')
        }
        const drRes = Drizzle.toUpdate(transition, {}, dialect === 'postgres' ? pgTbl : sqTbl, {
          dialect,
        })
        expect(Result.isFailure(drRes)).toBe(true)
        if (Result.isFailure(drRes)) {
          expect(drRes.failure._tag).toBe('LowerUnsupportedError')
        }
      }
    }
    expectRefused(ClearPayload)
    expectRefused(ClearMixed)
  })
})

describe('H1: num.neg widens Postgres int4 inside conditionals under covered positions', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    b: Schema.NullOr(Schema.Boolean),
    st: Schema.Literals(['a', 'b']),
    i: Schema.NullOr(Schema.Int),
  })
  const { row } = Path.forEnv({ row: Row })
  const rows = [
    { id: 'r1', b: true, st: 'a' as const, i: -2147483648 },
    { id: 'r2', b: false, st: 'b' as const, i: -2147483648 },
    { id: 'r3', b: true, st: 'a' as const, i: 7 },
    { id: 'r4', b: null, st: 'b' as const, i: -2147483648 },
  ]
  const pgTbl = pgTable('h1_tbl', {
    id: pgText('id').primaryKey(),
    b: pgBool('b'),
    st: pgText('st'),
    i: pgInt('i'),
  })

  it('matches Expr.evalResult on Postgres int4 -2147483648 in toValue, toWhere, Drizzle.toWhere, and toCheck', async () => {
    await pg.exec(
      `DROP TABLE IF EXISTS "h1_tbl"; CREATE TABLE "h1_tbl" ("id" TEXT PRIMARY KEY, "b" BOOLEAN, "st" TEXT, "i" INTEGER)`,
    )
    for (const r of rows) {
      await pg.query(`INSERT INTO "h1_tbl" VALUES ($1, $2, $3, $4)`, [r.id, r.b, r.st, r.i])
    }

    const condIf = Expr.when(row.b, { then: row.i, else: null })
    const condMatch = Expr.match(row.st, { a: row.i, b: null })
    const valExpr = Opt.getOrElse(Num.neg(condIf), 0)
    const valFrag = Result.getOrThrow(Sql.toValue(valExpr, { dialect: 'postgres' }))
    const valRes = await pg.query<{ id: string; v: unknown }>(
      `SELECT "id", ${valFrag.text} AS "v" FROM "h1_tbl" ORDER BY "id"`,
      [...valFrag.params],
    )
    expect(valRes.rows.map(r => [r.id, r.v === null ? null : Number(r.v)])).toEqual(
      rows.map(r => [r.id, Result.getOrThrow(Expr.evalResult(valExpr, { row: r }))]),
    )

    for (const pred of [
      Opt.isNone(Num.neg(condIf)),
      Eq.is(Num.neg(condIf), 2147483648),
      Eq.is(Num.neg(condMatch), 2147483648),
    ]) {
      const expected = rows.filter(r => Expr.holds(pred, { row: r })).map(r => r.id)
      const whereFrag = Result.getOrThrow(Sql.toWhere(pred, { dialect: 'postgres' }))
      const sqlRows = await pg.query<{ id: string }>(
        `SELECT "id" FROM "h1_tbl" WHERE ${whereFrag.text} ORDER BY "id"`,
        [...whereFrag.params],
      )
      expect(sqlRows.rows.map(r => r.id)).toEqual(expected)

      const drWhere = Result.getOrThrow(Drizzle.toWhere(pred, pgTbl, { dialect: 'postgres' }))
      const orm = drizzlePg({ client: pg })
      const drRows = await orm.select({ id: pgTbl.id }).from(pgTbl).where(drWhere)
      expect(drRows.map(r => r.id).sort()).toEqual(expected)
    }

    const Checked = Row.pipe(
      Expr.refine($ =>
        Eq.is(Opt.getOrElse(Num.neg(Expr.when($.b, { then: $.i, else: null })), 0), 2147483648),
      ),
    )
    const checkSql = Result.getOrThrow(Sql.toCheck(Checked, { dialect: 'postgres' }))
    await pg.exec(
      `DROP TABLE IF EXISTS "h1_chk"; CREATE TABLE "h1_chk" ("id" TEXT, "b" BOOLEAN, "st" TEXT, "i" INTEGER, ${checkSql})`,
    )
    for (const r of rows) {
      const ok = await pg
        .query(`INSERT INTO "h1_chk" VALUES ($1, $2, $3, $4)`, [r.id, r.b, r.st, r.i])
        .then(
          () => true,
          () => false,
        )
      expect(ok).toBe(Schema.is(Checked)(r))
    }
  })
})

describe('H2: mayHoldNul screens SQLite NUL on untyped paths, foreign text ops, and Rows.reduce returning text', () => {
  const MakeChar = Operation.define({
    id: 'test.makeChar',
    version: 1,
    args: [Schema.Int],
    returns: Schema.String,
    nulls: 'strict',
  })
  const JoinText = Operation.define({
    id: 'test.joinText',
    version: 1,
    args: [Schema.String, Schema.String],
    returns: Schema.String,
    nulls: 'strict',
    claims: { commutative: true, associative: true, identity: { value: '', side: 'both' } },
  })
  const foreign = lowerings(
    lowering(MakeChar, { sqlite: n => piece`char(${n})` }),
    lowering(JoinText, {
      sqlite: (a, b) => piece`(${a} || ${b})`,
      aggregate: { sqlite: x => piece`group_concat(${x}, '')` },
    }),
  )
  const impls: Expr.ForeignImplementations = {
    'test.makeChar@1': { run: ([n]) => String.fromCharCode(Number(n)) },
    'test.joinText@1': { run: ([a, b]) => `${String(a)}${String(b)}` },
  }

  it('screens NUL on untyped paths, foreign text calls, and related reduce returning text on SQLite', async () => {
    lite.exec(`DROP TABLE IF EXISTS "h2_owners"; DROP TABLE IF EXISTS "h2_parts";`)
    lite.exec(`CREATE TABLE "h2_owners" ("id" TEXT PRIMARY KEY, "s" TEXT)`)
    lite.exec(`CREATE TABLE "h2_parts" ("id" TEXT PRIMARY KEY, "owner_id" TEXT, "s" TEXT)`)
    lite.prepare(`INSERT INTO "h2_owners" VALUES (?, ?)`).run('o_nul', 'a\u0000b')
    lite.prepare(`INSERT INTO "h2_owners" VALUES (?, ?)`).run('o_ok', 'ab')
    lite.prepare(`INSERT INTO "h2_parts" VALUES (?, ?, ?)`).run('p1', 'o_nul', 'a\u0000b')
    lite.prepare(`INSERT INTO "h2_parts" VALUES (?, ?, ?)`).run('p2', 'o_ok', 'ab')

    // 1. Untyped path: domain-checked text ops and empty-case Match refuse unknown-kind paths
    //    (round 4 H5, round 5 H2), while typed Schema.String empty-case Match screens NUL via mayHoldNul.
    const untyped = Path.of<{ readonly row: { readonly id: string; readonly s: string } }>().row
    const swUntyped = Str.startsWith(untyped.s, 'a')
    expect(
      Result.isFailure(Expr.evalResult(swUntyped, { row: { id: 'o_nul', s: 'a\u0000b' } })),
    ).toBe(true)
    expect(Result.isFailure(Sql.toWhere(swUntyped, { dialect: 'sqlite' }))).toBe(true)
    expect(Result.isFailure(Sql.toValue(Str.len(untyped.s), { dialect: 'sqlite' }))).toBe(true)

    const matchUntyped = Expr.matchOrElse(untyped.s, {}, true)
    expect(
      Result.isFailure(Expr.evalResult(matchUntyped, { row: { id: 'o_nul', s: 'a\u0000b' } })),
    ).toBe(true)
    expect(Result.isFailure(Sql.toWhere(matchUntyped, { dialect: 'sqlite' }))).toBe(true)

    const TypedStr = Schema.Struct({ id: Schema.String, s: Schema.String })
    const typedStr = Path.forEnv({ row: TypedStr }).row
    const matchTyped = Expr.matchOrElse(typedStr.s, {}, true)
    const w1 = Result.getOrThrow(Sql.toWhere(matchTyped, { dialect: 'sqlite' }))
    const got1 = lite
      .prepare(`SELECT "id" FROM "h2_owners" WHERE ${w1.text} ORDER BY "id"`)
      .all(...w1.params)
      .map(r => r['id'])
    expect(got1).toEqual(['o_ok'])

    // 2. Foreign op returning Schema.String
    const callChar = MakeChar(0)
    const swChar = Str.startsWith(callChar, '')
    expect(Result.isFailure(Expr.evalResult(swChar, {}, { foreign: impls }))).toBe(true)
    const w2 = Result.getOrThrow(Sql.toWhere(swChar, { dialect: 'sqlite', foreign }))
    const got2 = lite
      .prepare(`SELECT "id" FROM "h2_owners" WHERE ${w2.text} ORDER BY "id"`)
      .all(...w2.params)
    expect(got2).toEqual([])

    const v2 = Result.getOrThrow(Sql.toValue(Str.len(callChar), { dialect: 'sqlite', foreign }))
    const val2 = lite.prepare(`SELECT ${v2.text} AS "v"`).get(...v2.params)
    expect(val2?.['v']).toBeNull()

    // 3. Relation.reduce returning Schema.String (Sql.toWhere + Drizzle.toWhere)
    const Owner = Schema.Struct({ id: Schema.String, s: Schema.String })
    const Part = Schema.Struct({ id: Schema.String, ownerId: Schema.String, s: Schema.String })
    const Parts = Relation.make('H2Part.ownerId', Part)
    const { row } = Path.forEnv({ row: Owner })
    const redPred = Str.startsWith(
      Relation.reduce(row, Parts, JoinText, p => p.s),
      'a',
    )
    expect(
      Result.isFailure(
        Expr.evalResult(
          redPred,
          {
            row: {
              id: 'o_nul',
              s: 'a\u0000b',
              '<H2Part.ownerId': {
                rows: [{ id: 'p1', ownerId: 'o_nul', s: 'a\u0000b' }],
                whole: true,
              },
            },
          },
          { foreign: impls },
        ),
      ),
    ).toBe(true)

    const w3 = Result.getOrThrow(
      Sql.toWhere(redPred, {
        dialect: 'sqlite',
        foreign,
        table: 'h2_owners',
        relations: [[Parts, { table: 'h2_parts', foreignKey: 'owner_id' }]],
        rewritePolicy: Expr.RewritePolicy.trusted,
      }),
    )
    const got3 = lite
      .prepare(`SELECT "id" FROM "h2_owners" WHERE ${w3.text} ORDER BY "id"`)
      .all(...w3.params)
      .map(r => r['id'])
    expect(got3).toEqual(['o_ok'])

    const sqOwners = sqliteTable('h2_owners', { id: sqText('id').primaryKey(), s: sqText('s') })
    const sqParts = sqliteTable('h2_parts', {
      id: sqText('id').primaryKey(),
      ownerId: sqText('owner_id'),
      s: sqText('s'),
    })
    const dr3 = Result.getOrThrow(
      Drizzle.toWhere(redPred, sqOwners, {
        dialect: 'sqlite',
        foreign,
        relations: [[Parts, { table: sqParts, foreignKey: sqParts.ownerId }]],
        rewritePolicy: Expr.RewritePolicy.trusted,
      }),
    )
    const orm = drizzleSqlite({ client: lite })
    const drGot3 = await orm.select({ id: sqOwners.id }).from(sqOwners).where(dr3)
    expect(drGot3.map(r => r.id)).toEqual(['o_ok'])
  })
})

describe('H3: mayBeNaN screens Postgres NaN on untyped paths, foreign number ops, and Rows.reduce returning number', () => {
  const MakeNum = Operation.define({
    id: 'test.makeNum',
    version: 1,
    args: [Schema.String],
    returns: Schema.Number,
    nulls: 'strict',
  })
  const SumNum = Operation.define({
    id: 'test.sumNum',
    version: 1,
    args: [Schema.Number, Schema.Number],
    returns: Schema.Number,
    nulls: 'strict',
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  const foreign = lowerings(
    lowering(MakeNum, { postgres: s => piece`CAST(${s} AS DOUBLE PRECISION)` }),
    lowering(SumNum, {
      postgres: (a, b) => piece`(${a} + ${b})`,
      aggregate: { postgres: x => piece`SUM(${x})` },
    }),
  )
  const impls: Expr.ForeignImplementations = {
    'test.makeNum@1': { run: ([s]) => Number(s) },
    'test.sumNum@1': { run: ([a, b]) => Number(a) + Number(b) },
  }

  it('screens NaN on untyped paths, foreign numeric calls, and related reduce returning number on Postgres', async () => {
    await pg.exec(`DROP TABLE IF EXISTS "h3_owners"; DROP TABLE IF EXISTS "h3_parts";`)
    await pg.exec(`CREATE TABLE "h3_owners" ("id" TEXT PRIMARY KEY, "n" DOUBLE PRECISION)`)
    await pg.exec(
      `CREATE TABLE "h3_parts" ("id" TEXT PRIMARY KEY, "owner_id" TEXT, "n" DOUBLE PRECISION)`,
    )
    await pg.query(`INSERT INTO "h3_owners" VALUES ('o_nan', 'NaN'::float8), ('o_ok', 5)`)
    await pg.query(
      `INSERT INTO "h3_parts" VALUES ('p1', 'o_nan', 'NaN'::float8), ('p2', 'o_ok', 5)`,
    )

    // 1. Untyped path: domain-checked Ord and Eq.among(x, [null]) refuse unknown-kind paths
    //    (round 4 H5, round 5 H1), while typed Schema.Number screens NaN via mayBeNaN.
    const untyped = Path.of<{ readonly row: { readonly id: string; readonly n: number } }>().row
    const pred1 = Bool.not(Ord.lt(untyped.n, 1))
    expect(Result.isFailure(Expr.evalResult(pred1, { row: { id: 'o_nan', n: Number.NaN } }))).toBe(
      true,
    )
    expect(Result.isFailure(Sql.toWhere(pred1, { dialect: 'postgres' }))).toBe(true)

    const amongNullUntyped = Eq.is(Eq.among(untyped.n, [null]), null)
    expect(
      Result.isFailure(Expr.evalResult(amongNullUntyped, { row: { id: 'o_nan', n: Number.NaN } })),
    ).toBe(true)
    expect(Result.isFailure(Sql.toWhere(amongNullUntyped, { dialect: 'postgres' }))).toBe(true)

    const TypedNum = Schema.Struct({ id: Schema.String, n: Schema.Number })
    const typedNum = Path.forEnv({ row: TypedNum }).row
    const amongNull = Eq.is(Eq.among(typedNum.n, [null]), null)
    const w1 = Result.getOrThrow(Sql.toWhere(amongNull, { dialect: 'postgres' }))
    const got1 = await pg.query<{ id: string }>(
      `SELECT "id" FROM "h3_owners" WHERE ${w1.text} ORDER BY "id"`,
      [...w1.params],
    )
    expect(got1.rows.map(r => r.id)).toEqual(['o_ok'])

    // 2. Foreign op returning Schema.Number
    const eqNan = Eq.equals(MakeNum('NaN'), MakeNum('NaN'))
    expect(Result.isFailure(Expr.evalResult(eqNan, {}, { foreign: impls }))).toBe(true)
    const w2 = Result.getOrThrow(Sql.toWhere(eqNan, { dialect: 'postgres', foreign }))
    const got2 = await pg.query<{ id: string }>(
      `SELECT "id" FROM "h3_owners" WHERE ${w2.text} ORDER BY "id"`,
      [...w2.params],
    )
    expect(got2.rows).toEqual([])

    const v2 = Result.getOrThrow(Sql.toValue(eqNan, { dialect: 'postgres', foreign }))
    const val2 = await pg.query<{ v: unknown }>(`SELECT ${v2.text} AS "v"`, [...v2.params])
    expect(val2.rows[0]?.v).toBeNull()

    // 3. Relation.reduce returning Schema.Number (Sql.toWhere + Drizzle.toWhere)
    const Owner = Schema.Struct({ id: Schema.String, n: Schema.Number })
    const Part = Schema.Struct({ id: Schema.String, ownerId: Schema.String, n: Schema.Number })
    const Parts = Relation.make('H3Part.ownerId', Part)
    const { row } = Path.forEnv({ row: Owner })
    const redPred = Bool.not(
      Ord.lt(
        Relation.reduce(row, Parts, SumNum, p => p.n),
        1,
      ),
    )
    expect(
      Result.isFailure(
        Expr.evalResult(
          redPred,
          {
            row: {
              id: 'o_nan',
              n: Number.NaN,
              '<H3Part.ownerId': {
                rows: [{ id: 'p1', ownerId: 'o_nan', n: Number.NaN }],
                whole: true,
              },
            },
          },
          { foreign: impls },
        ),
      ),
    ).toBe(true)

    const w3 = Result.getOrThrow(
      Sql.toWhere(redPred, {
        dialect: 'postgres',
        foreign,
        table: 'h3_owners',
        relations: [[Parts, { table: 'h3_parts', foreignKey: 'owner_id' }]],
        rewritePolicy: Expr.RewritePolicy.trusted,
      }),
    )
    const got3 = await pg.query<{ id: string }>(
      `SELECT "id" FROM "h3_owners" WHERE ${w3.text} ORDER BY "id"`,
      [...w3.params],
    )
    expect(got3.rows.map(r => r.id)).toEqual(['o_ok'])

    const pgOwners = pgTable('h3_owners', { id: pgText('id').primaryKey(), n: pgDouble('n') })
    const pgParts = pgTable('h3_parts', {
      id: pgText('id').primaryKey(),
      ownerId: pgText('owner_id'),
      n: pgDouble('n'),
    })
    const dr3 = Result.getOrThrow(
      Drizzle.toWhere(redPred, pgOwners, {
        dialect: 'postgres',
        foreign,
        relations: [[Parts, { table: pgParts, foreignKey: pgParts.ownerId }]],
        rewritePolicy: Expr.RewritePolicy.trusted,
      }),
    )
    const orm = drizzlePg({ client: pg })
    const drGot3 = await orm.select({ id: pgOwners.id }).from(pgOwners).where(dr3)
    expect(drGot3.map(r => r.id)).toEqual(['o_ok'])
  })
})

describe('H4: Relation.sum on SQLite handles large cancelling and overflowing safe-integer sums without int64 overflow', () => {
  const MAX = Number.MAX_SAFE_INTEGER
  const Owner = Schema.Struct({ id: Schema.String })
  const Part = Schema.Struct({ id: Schema.String, ownerId: Schema.String, n: Schema.Int })
  const Parts = Relation.make('H4Part.ownerId', Part)
  const { row } = Path.forEnv({ row: Owner })
  const sumExpr = Relation.sum(row, Parts, p => p.n)
  const zeroPred = Eq.equals(sumExpr, 0)

  it('matches Expr.evalResult on 2,050+ MAX_SAFE_INTEGER rows in Sql.toValue, Sql.toWhere, and Drizzle.toWhere on SQLite', async () => {
    lite.exec(`DROP TABLE IF EXISTS "h4_owners"; DROP TABLE IF EXISTS "h4_parts";`)
    lite.exec(`CREATE TABLE "h4_owners" ("id" TEXT PRIMARY KEY)`)
    lite.exec(`CREATE TABLE "h4_parts" ("id" TEXT PRIMARY KEY, "owner_id" TEXT, "n" INTEGER)`)

    const ownerParts = new Map<string, Array<{ id: string; ownerId: string; n: number }>>([
      ['o_cancel', []],
      ['o_edge', []],
      ['o_empty', []],
      ['o_huge', []],
      ['o_over_one', []],
    ])
    for (let i = 0; i < 1025; i++)
      ownerParts.get('o_cancel')!.push({ id: `cp${i}`, ownerId: 'o_cancel', n: MAX })
    for (let i = 0; i < 1025; i++)
      ownerParts.get('o_cancel')!.push({ id: `cm${i}`, ownerId: 'o_cancel', n: -MAX })
    for (let i = 0; i < 1025; i++)
      ownerParts.get('o_edge')!.push({ id: `ep${i}`, ownerId: 'o_edge', n: MAX })
    for (let i = 0; i < 1024; i++)
      ownerParts.get('o_edge')!.push({ id: `em${i}`, ownerId: 'o_edge', n: -MAX })
    for (let i = 0; i < 1025; i++)
      ownerParts.get('o_over_one')!.push({ id: `op${i}`, ownerId: 'o_over_one', n: MAX })
    for (let i = 0; i < 1024; i++)
      ownerParts.get('o_over_one')!.push({ id: `om${i}`, ownerId: 'o_over_one', n: -MAX })
    ownerParts.get('o_over_one')!.push({ id: 'o1', ownerId: 'o_over_one', n: 1 })
    for (let i = 0; i < 2050; i++)
      ownerParts.get('o_huge')!.push({ id: `hp${i}`, ownerId: 'o_huge', n: MAX })

    const insOwner = lite.prepare(`INSERT INTO "h4_owners" VALUES (?)`)
    const insPart = lite.prepare(`INSERT INTO "h4_parts" VALUES (?, ?, ?)`)
    lite.exec('BEGIN')
    for (const [id, parts] of ownerParts) {
      insOwner.run(id)
      for (const p of parts) insPart.run(p.id, p.ownerId, p.n)
    }
    lite.exec('COMMIT')

    const expectedVal = [...ownerParts.entries()].map(([id, parts]) => {
      const res = Expr.evalResult(sumExpr, {
        row: { id, '<H4Part.ownerId': { rows: parts, whole: true } },
      })
      return [id, Result.isSuccess(res) ? res.success : null] as const
    })
    expect(expectedVal).toEqual([
      ['o_cancel', 0],
      ['o_edge', MAX],
      ['o_empty', 0],
      ['o_huge', null],
      ['o_over_one', null],
    ])

    const valFrag = Result.getOrThrow(
      Sql.toValue(sumExpr, {
        dialect: 'sqlite',
        table: 'h4_owners',
        relations: [[Parts, { table: 'h4_parts', foreignKey: 'owner_id' }]],
      }),
    )
    const gotVal = lite
      .prepare(`SELECT "id", ${valFrag.text} AS "v" FROM "h4_owners" ORDER BY "id"`)
      .all(...valFrag.params)
      .map(r => [r['id'], r['v']])
    expect(gotVal).toEqual(expectedVal)

    const whereFrag = Result.getOrThrow(
      Sql.toWhere(zeroPred, {
        dialect: 'sqlite',
        table: 'h4_owners',
        relations: [[Parts, { table: 'h4_parts', foreignKey: 'owner_id' }]],
      }),
    )
    const gotWhere = lite
      .prepare(`SELECT "id" FROM "h4_owners" WHERE ${whereFrag.text} ORDER BY "id"`)
      .all(...whereFrag.params)
      .map(r => r['id'])
    expect(gotWhere).toEqual(['o_cancel', 'o_empty'])

    const sqOwners = sqliteTable('h4_owners', { id: sqText('id').primaryKey() })
    const sqParts = sqliteTable('h4_parts', {
      id: sqText('id').primaryKey(),
      ownerId: sqText('owner_id'),
      n: sqInt('n'),
    })
    const drWhere = Result.getOrThrow(
      Drizzle.toWhere(zeroPred, sqOwners, {
        dialect: 'sqlite',
        relations: [[Parts, { table: sqParts, foreignKey: sqParts.ownerId }]],
      }),
    )
    const orm = drizzleSqlite({ client: lite })
    const drRows = await orm.select({ id: sqOwners.id }).from(sqOwners).where(drWhere)
    expect(drRows.map(r => r.id).sort()).toEqual(['o_cancel', 'o_empty'])
  })
})

describe('H5: Rows.reduce preserves aggregate NULL refusals instead of coalescing them to identity', () => {
  const SafeTotal = Operation.define({
    id: 'test.safeTotal',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    nulls: 'strict',
    claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
  })
  const foreign = lowerings(
    lowering(SafeTotal, {
      sqlite: (a, b) => piece`CASE WHEN (${a} + ${b}) > 100 THEN NULL ELSE (${a} + ${b}) END`,
      postgres: (a, b) => piece`CASE WHEN (${a} + ${b}) > 100 THEN NULL ELSE (${a} + ${b}) END`,
      aggregate: {
        sqlite: x => piece`CASE WHEN SUM(${x}) > 100 THEN NULL ELSE SUM(${x}) END`,
        postgres: x => piece`CASE WHEN SUM(${x}) > 100 THEN NULL ELSE SUM(${x}) END`,
      },
    }),
  )
  const impls: Expr.ForeignImplementations = {
    'test.safeTotal@1': {
      run: ([a, b]) => {
        const s = Number(a) + Number(b)
        return s > 100
          ? new Node.Refusal({ reason: 'failed', at: 'test.safeTotal@1', detail: 'exceeds 100' })
          : s
      },
    },
  }

  const Owner = Schema.Struct({ id: Schema.String })
  const Part = Schema.Struct({
    id: Schema.String,
    ownerId: Schema.String,
    n: Schema.NullOr(Schema.Int),
    k: Schema.Int,
  })
  const Parts = Relation.make('H5Part.ownerId', Part)
  const { row } = Path.forEnv({ row: Owner })

  const ownerData = [
    {
      id: 'o_allnull',
      parts: [
        { id: 'p1', ownerId: 'o_allnull', n: null, k: 2 },
        { id: 'p2', ownerId: 'o_allnull', n: null, k: 2 },
      ],
    },
    {
      id: 'o_big',
      parts: [
        { id: 'p3', ownerId: 'o_big', n: 60, k: 2 },
        { id: 'p4', ownerId: 'o_big', n: 50, k: 2 },
      ],
    },
    { id: 'o_empty', parts: [] },
    {
      id: 'o_ok',
      parts: [
        { id: 'p5', ownerId: 'o_ok', n: 30, k: 2 },
        { id: 'p6', ownerId: 'o_ok', n: 40, k: 2 },
      ],
    },
  ]

  const pgOwners = pgTable('h5_owners', { id: pgText('id').primaryKey() })
  const pgParts = pgTable('h5_parts', {
    id: pgText('id').primaryKey(),
    ownerId: pgText('owner_id'),
    n: pgInt('n'),
    k: pgInt('k'),
  })
  const sqOwners = sqliteTable('h5_owners', { id: sqText('id').primaryKey() })
  const sqParts = sqliteTable('h5_parts', {
    id: sqText('id').primaryKey(),
    ownerId: sqText('owner_id'),
    n: sqInt('n'),
    k: sqInt('k'),
  })

  it('matches Expr.evalResult across Sql and Drizzle on both SQLite and Postgres, including parameterized value and filter', async () => {
    lite.exec(`DROP TABLE IF EXISTS "h5_owners"; DROP TABLE IF EXISTS "h5_parts";`)
    lite.exec(`CREATE TABLE "h5_owners" ("id" TEXT PRIMARY KEY)`)
    lite.exec(
      `CREATE TABLE "h5_parts" ("id" TEXT PRIMARY KEY, "owner_id" TEXT, "n" INTEGER, "k" INTEGER)`,
    )
    await pg.exec(`DROP TABLE IF EXISTS "h5_owners"; DROP TABLE IF EXISTS "h5_parts";`)
    await pg.exec(`CREATE TABLE "h5_owners" ("id" TEXT PRIMARY KEY)`)
    await pg.exec(
      `CREATE TABLE "h5_parts" ("id" TEXT PRIMARY KEY, "owner_id" TEXT, "n" INTEGER, "k" INTEGER)`,
    )

    for (const o of ownerData) {
      lite.prepare(`INSERT INTO "h5_owners" VALUES (?)`).run(o.id)
      await pg.query(`INSERT INTO "h5_owners" VALUES ($1)`, [o.id])
      for (const p of o.parts) {
        lite.prepare(`INSERT INTO "h5_parts" VALUES (?, ?, ?, ?)`).run(p.id, p.ownerId, p.n, p.k)
        await pg.query(`INSERT INTO "h5_parts" VALUES ($1, $2, $3, $4)`, [
          p.id,
          p.ownerId,
          p.n,
          p.k,
        ])
      }
    }

    const redPlain = Relation.reduce(row, Parts, SafeTotal, p => p.n)
    const redParam = Relation.reduce(
      row,
      Parts,
      SafeTotal,
      p => Num.add(p.n, 1),
      p => Ord.gte(p.k, 2),
    )

    for (const red of [redPlain, redParam]) {
      const pred = Eq.equals(red, 0)
      const expectedIds = ownerData
        .filter(o =>
          Expr.holds(
            pred,
            { row: { id: o.id, '<H5Part.ownerId': { rows: o.parts, whole: true } } },
            { foreign: impls },
          ),
        )
        .map(o => o.id)
      expect(expectedIds).toEqual(['o_allnull', 'o_empty'])

      const expectedVals = ownerData.map(o => {
        const r = Expr.evalResult(
          red,
          { row: { id: o.id, '<H5Part.ownerId': { rows: o.parts, whole: true } } },
          { foreign: impls },
        )
        return [o.id, Result.isSuccess(r) ? r.success : null] as const
      })

      // SQLite Sql.toWhere & Sql.toValue & Drizzle.toWhere
      const sqWhere = Result.getOrThrow(
        Sql.toWhere(pred, {
          dialect: 'sqlite',
          foreign,
          table: 'h5_owners',
          relations: [[Parts, { table: 'h5_parts', foreignKey: 'owner_id' }]],
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      expect(
        lite
          .prepare(`SELECT "id" FROM "h5_owners" WHERE ${sqWhere.text} ORDER BY "id"`)
          .all(...sqWhere.params)
          .map(r => r['id']),
      ).toEqual(expectedIds)

      const sqVal = Result.getOrThrow(
        Sql.toValue(red, {
          dialect: 'sqlite',
          foreign,
          table: 'h5_owners',
          relations: [[Parts, { table: 'h5_parts', foreignKey: 'owner_id' }]],
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      expect(
        lite
          .prepare(`SELECT "id", ${sqVal.text} AS "v" FROM "h5_owners" ORDER BY "id"`)
          .all(...sqVal.params)
          .map(r => [r['id'], r['v']]),
      ).toEqual(expectedVals)

      const drSqWhere = Result.getOrThrow(
        Drizzle.toWhere(pred, sqOwners, {
          dialect: 'sqlite',
          foreign,
          relations: [[Parts, { table: sqParts, foreignKey: sqParts.ownerId }]],
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      const sqOrm = drizzleSqlite({ client: lite })
      expect(
        (await sqOrm.select({ id: sqOwners.id }).from(sqOwners).where(drSqWhere))
          .map(r => r.id)
          .sort(),
      ).toEqual(expectedIds)

      // Postgres Sql.toWhere & Sql.toValue & Drizzle.toWhere
      const pgWhere = Result.getOrThrow(
        Sql.toWhere(pred, {
          dialect: 'postgres',
          foreign,
          table: 'h5_owners',
          relations: [[Parts, { table: 'h5_parts', foreignKey: 'owner_id' }]],
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      expect(
        (
          await pg.query<{ id: string }>(
            `SELECT "id" FROM "h5_owners" WHERE ${pgWhere.text} ORDER BY "id"`,
            [...pgWhere.params],
          )
        ).rows.map(r => r.id),
      ).toEqual(expectedIds)

      const pgVal = Result.getOrThrow(
        Sql.toValue(red, {
          dialect: 'postgres',
          foreign,
          table: 'h5_owners',
          relations: [[Parts, { table: 'h5_parts', foreignKey: 'owner_id' }]],
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      expect(
        (
          await pg.query<{ id: string; v: unknown }>(
            `SELECT "id", ${pgVal.text} AS "v" FROM "h5_owners" ORDER BY "id"`,
            [...pgVal.params],
          )
        ).rows.map(r => [r.id, r.v === null ? null : Number(r.v)]),
      ).toEqual(expectedVals)

      const drPgWhere = Result.getOrThrow(
        Drizzle.toWhere(pred, pgOwners, {
          dialect: 'postgres',
          foreign,
          relations: [[Parts, { table: pgParts, foreignKey: pgParts.ownerId }]],
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      )
      const pgOrm = drizzlePg({ client: pg })
      expect(
        (await pgOrm.select({ id: pgOwners.id }).from(pgOwners).where(drPgWhere))
          .map(r => r.id)
          .sort(),
      ).toEqual(expectedIds)
    }
  })
})

describe('H9: Sql.toCheck, Sql.toCheckPartial, and Drizzle.toCheck agree with Schema.is on NaN (Postgres) and NUL strings (SQLite)', () => {
  const renderDrizzleCheck = (
    built: {
      toQuery: (config: {
        escapeName: (name: string) => string
        escapeParam: () => never
        escapeString: (value: string) => string
      }) => { sql: string }
    },
    tableName: string,
  ) =>
    `CHECK (${built
      .toQuery({
        escapeName: name => `"${name}"`,
        escapeParam: () => {
          throw new Error('a CHECK takes no parameter')
        },
        escapeString: value => `'${value.replaceAll("'", "''")}'`,
      })
      .sql.replaceAll(`"${tableName}".`, '')})`

  it('accepts NaN on Postgres for built-in Schema.isLessThan / isLessThanOrEqualTo while Expr.refine stays strict', async () => {
    const Lt10 = Schema.Struct({ x: Schema.Number.check(Schema.isLessThan(10)) })
    const Lte10 = Schema.Struct({ x: Schema.Number.check(Schema.isLessThanOrEqualTo(10)) })
    const NullOrLt10 = Schema.Struct({
      x: Schema.NullOr(Schema.Number.check(Schema.isLessThan(10))),
    })
    const RefineLt10 = Schema.Struct({ x: Schema.Number }).pipe(Expr.refine($ => Ord.lt($.x, 10)))

    expect(Schema.is(Lt10)({ x: Number.NaN })).toBe(true)
    expect(Schema.is(Lte10)({ x: Number.NaN })).toBe(true)
    expect(Schema.is(NullOrLt10)({ x: Number.NaN })).toBe(true)
    expect(Schema.is(RefineLt10)({ x: Number.NaN })).toBe(false)

    const pgTbl = pgTable('h9_num', { x: pgDouble('x') })
    const checkPg = async (
      name: string,
      schema: Schema.Codec<{ readonly x: number | null }> | Schema.Codec<{ readonly x: number }>,
      samples: ReadonlyArray<number | null>,
    ) => {
      const exact = Result.getOrThrow(Sql.toCheckPartial(schema, { dialect: 'postgres' }))
      expect(exact.omitted).toEqual([])
      const drClause = renderDrizzleCheck(
        Result.getOrThrow(Drizzle.toCheck(schema, pgTbl, { dialect: 'postgres' })),
        'h9_num',
      )

      for (const [tag, clause] of [
        ['sql', exact.sql],
        ['drizzle', drClause],
      ] as const) {
        const tbl = `h9_${name}_${tag}`
        await pg.exec(
          `DROP TABLE IF EXISTS "${tbl}"; CREATE TABLE "${tbl}" ("x" DOUBLE PRECISION, ${clause})`,
        )
        for (const v of samples) {
          const accepted = await pg.query(`INSERT INTO "${tbl}" VALUES ($1)`, [v]).then(
            () => true,
            () => false,
          )
          expect([name, tag, v, accepted]).toEqual([name, tag, v, Schema.is(schema)({ x: v })])
        }
      }
    }

    const numSamples = [Number.NaN, -Infinity, Infinity, 5, 10, 11, null]
    await checkPg('lt10', Lt10, numSamples)
    await checkPg('lte10', Lte10, numSamples)
    await checkPg('null_lt10', NullOrLt10, numSamples)
    await checkPg('refine_lt10', RefineLt10, numSamples)
  })

  it('omits SQLite built-in string checks on NUL-admitting Schema.String while enforcing Text.schema and Expr.refine', () => {
    const Sw = Schema.Struct({ s: Schema.String.check(Schema.isStartingWith('a')) })
    const Ew = Schema.Struct({ s: Schema.String.check(Schema.isEndingWith('z')) })
    const Inc = Schema.Struct({ s: Schema.String.check(Schema.isIncluding('m')) })
    const Cp = Schema.Struct({ s: Schema.String.check(Schema.isBetweenCodePoints(1, 3)) })
    const SwText = Schema.Struct({ s: Domain.Text.schema.check(Schema.isStartingWith('a')) })
    const SwRefine = Schema.Struct({ s: Schema.String }).pipe(
      Expr.refine($ => Str.startsWith($.s, 'a')),
    )

    expect(Schema.is(Sw)({ s: 'a\u0000' })).toBe(true)
    expect(Schema.is(SwRefine)({ s: 'a\u0000' })).toBe(false)

    const sqTbl = sqliteTable('h9_str', { s: sqText('s') })
    for (const [id, schema, sample] of [
      ['effect/schema/isStartingWith', Sw, 'a\u0000'],
      ['effect/schema/isEndingWith', Ew, '\u0000z'],
      ['effect/schema/isIncluding', Inc, 'a\u0000m'],
      ['effect/schema/isBetweenCodePoints', Cp, 'a\u0000'],
    ] as const) {
      const exact = Result.getOrThrow(Sql.toCheckPartial(schema, { dialect: 'sqlite' }))
      expect(exact.omitted.map(o => Option.getOrUndefined(o.id))).toEqual([id])
      expect(Result.isFailure(Drizzle.toCheck(schema, sqTbl, { dialect: 'sqlite' }))).toBe(true)
      const drClause = renderDrizzleCheck(
        Result.getOrThrow(Drizzle.toCheckPartial(schema, sqTbl, { dialect: 'sqlite' })).sql,
        'h9_str',
      )

      for (const clause of [exact.sql, drClause]) {
        const db = new DatabaseSync(':memory:')
        try {
          db.exec(`CREATE TABLE "t" ("s" TEXT, ${clause})`)
          expect(() => db.prepare(`INSERT INTO "t" VALUES (?)`).run(sample)).not.toThrow()
        } finally {
          db.close()
        }
      }
    }

    // Text.schema enforces isStartingWith on SQLite, and its own NUL check.
    const textExact = Result.getOrThrow(Sql.toCheckPartial(SwText, { dialect: 'sqlite' }))
    expect(textExact.omitted).toEqual([])
    const dbText = new DatabaseSync(':memory:')
    try {
      dbText.exec(`CREATE TABLE "t" ("s" TEXT, ${textExact.sql})`)
      expect(() => dbText.prepare(`INSERT INTO "t" VALUES (?)`).run('a_ok')).not.toThrow()
      expect(() => dbText.prepare(`INSERT INTO "t" VALUES (?)`).run('bad')).toThrow()
    } finally {
      dbText.close()
    }

    // Expr.refine(Str.startsWith) still rejects NUL on SQLite, matching Schema.is === false.
    const refineExact = Result.getOrThrow(Sql.toCheckPartial(SwRefine, { dialect: 'sqlite' }))
    expect(refineExact.omitted).toEqual([])
    const dbRef = new DatabaseSync(':memory:')
    try {
      dbRef.exec(`CREATE TABLE "t" ("s" TEXT, ${refineExact.sql})`)
      expect(() => dbRef.prepare(`INSERT INTO "t" VALUES (?)`).run('a_ok')).not.toThrow()
      expect(() => dbRef.prepare(`INSERT INTO "t" VALUES (?)`).run('a\u0000')).toThrow()
    } finally {
      dbRef.close()
    }
  })
})

describe('H10: nested num.mul of Schema.Finite terms on Postgres uses OFFSET 0 optimization fences', () => {
  const Row = Schema.Struct({ id: Schema.String, f: Schema.NullOr(Schema.Finite) })
  const { row } = Path.forEnv({ row: Row })

  it('evaluates a 4-factor finite product on Postgres without subquery pull-up OOM', async () => {
    await pg.exec(
      `DROP TABLE IF EXISTS "h10_tbl"; CREATE TABLE "h10_tbl" ("id" TEXT PRIMARY KEY, "f" DOUBLE PRECISION)`,
    )
    const rows = [
      { id: 'r1', f: 2.0 },
      { id: 'r2', f: 1e-300 },
      { id: 'r3', f: -0.5 },
      { id: 'r4', f: null },
    ]
    for (const r of rows) {
      await pg.query(`INSERT INTO "h10_tbl" VALUES ($1, $2)`, [r.id, r.f])
    }
    const prod4 = Num.mul(Num.mul(Num.mul(row.f, row.f), row.f), row.f)
    const frag = Result.getOrThrow(Sql.toValue(prod4, { dialect: 'postgres' }))
    expect(frag.text).toContain('OFFSET 0')
    const res = await pg.query<{ id: string; v: number | null }>(
      `SELECT "id", ${frag.text} AS "v" FROM "h10_tbl" ORDER BY "id"`,
      [...frag.params],
    )
    expect(res.rows.map(r => [r.id, r.v])).toEqual(
      rows.map(r => [r.id, Result.getOrThrow(Expr.evalResult(prod4, { row: r }))]),
    )
  })
})

describe('H11: oneKind refuses all-empty-list conditionals whose element type SQL cannot infer', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    b: Schema.NullOr(Schema.Boolean),
    st: Schema.Literals(['a', 'b']),
    tags: Schema.Array(Schema.String),
  })
  const { row } = Path.forEnv({ row: Row })

  it('refuses Expr.when and Expr.match whose list arms have no typed elements while still lowering mixed empty/typed lists', () => {
    const empty: ReadonlyArray<string> = []
    const allEmptyIf = Expr.when(row.b, { then: empty, else: empty })
    const emptyAndNullIf = Expr.when(row.b, { then: empty, else: null })
    const allEmptyMatch = Expr.match(row.st, { a: empty, b: empty })
    const typedIf = Expr.when(row.b, { then: empty, else: row.tags })

    for (const dialect of dialects) {
      for (const expr of [allEmptyIf, emptyAndNullIf, allEmptyMatch]) {
        const res = Sql.toValue(expr, { dialect })
        expect(Result.isFailure(res)).toBe(true)
        if (Result.isFailure(res)) {
          expect(res.failure._tag).toBe('LowerUnsupportedError')
        }
      }
      expect(Result.isSuccess(Sql.toValue(typedIf, { dialect }))).toBe(true)
    }
  })
})
