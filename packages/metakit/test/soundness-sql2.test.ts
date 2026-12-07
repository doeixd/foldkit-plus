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
import {
  integer as sqInt,
  real as sqReal,
  sqliteTable,
  text as sqText,
} from 'drizzle-orm/sqlite-core'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  Bool,
  Eq,
  Expr,
  Num,
  Opt,
  Ord,
  Path,
  Str,
  Transition,
} from '@doeixd/metakit'
import * as Domain from '@doeixd/metakit/domain'
import * as Drizzle from '@doeixd/metakit/drizzle'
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
        expect(sqlRes.failure._tag).toBe('SqlUnsupportedError')
      }
      const drRes = Drizzle.toUpdate(
        WriteNullOrOpt,
        { v: 99 },
        dialect === 'postgres' ? pgTbl : sqTbl,
        { dialect },
      )
      expect(Result.isFailure(drRes)).toBe(true)
      if (Result.isFailure(drRes)) {
        expect(drRes.failure._tag).toBe('SqlUnsupportedError')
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
        expect(sqlRes.failure._tag).toBe('SqlUnsupportedError')
      }
      const drRes = Drizzle.toUpdate(
        WriteUndefinedOrOpt,
        { v: 99 },
        dialect === 'postgres' ? pgTbl : sqTbl,
        { dialect },
      )
      expect(Result.isFailure(drRes)).toBe(true)
      if (Result.isFailure(drRes)) {
        expect(drRes.failure._tag).toBe('SqlUnsupportedError')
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
          expect(sqlRes.failure._tag).toBe('SqlUnsupportedError')
        }
        const drRes = Drizzle.toUpdate(
          transition,
          {},
          dialect === 'postgres' ? pgTbl : sqTbl,
          { dialect },
        )
        expect(Result.isFailure(drRes)).toBe(true)
        if (Result.isFailure(drRes)) {
          expect(drRes.failure._tag).toBe('SqlUnsupportedError')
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
      Expr.refine($ => Eq.is(Opt.getOrElse(Num.neg(Expr.when($.b, { then: $.i, else: null })), 0), 2147483648)),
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


