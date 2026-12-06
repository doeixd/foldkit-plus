/**
 * Soundness regressions for H1–H15 of the first SQL and Drizzle soundness pass
 * (2026-12-06). Each High is tested against its reference (`Expr.evalResult`,
 * `Transition.step`, or `Schema.is`) on both SQLite (`node:sqlite`) and
 * Postgres (`@electric-sql/pglite`), through both `@doeixd/metakit/sql` and
 * `@doeixd/metakit/drizzle`.
 * `pnpm mutate packages/metakit/test/soundness-sql.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { integer as pgInt, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { integer as sqInt, sqliteTable, text as sqText } from 'drizzle-orm/sqlite-core'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Expr, Num, Path, Transition } from '@doeixd/metakit'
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
      // @ts-expect-error deliberately passing a transition with required supplied values
      const sqlUpd = Sql.toUpdate('h12_tbl', NeedsSupplied, { delta: 2 }, { dialect })
      expect(Result.isFailure(sqlUpd)).toBe(true)
      if (Result.isFailure(sqlUpd)) {
        expect(sqlUpd.failure._tag).toBe('Refused')
        if (sqlUpd.failure._tag === 'Refused') {
          expect(sqlUpd.failure.why._tag).toBe('Supplied')
        }
      }
      const drUpd = Drizzle.toUpdate(
        // @ts-expect-error deliberately passing a transition with required supplied values
        NeedsSupplied,
        { delta: 2 },
        dialect === 'postgres' ? pgTbl : sqTbl,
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
      expect(Result.isSuccess(Sql.toUpdate('h12_tbl', EmptySupplied, { delta: 2 }, { dialect }))).toBe(true)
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
    lite.exec('DROP TABLE IF EXISTS "h15_nc"; CREATE TABLE "h15_nc" ("id" TEXT COLLATE NOCASE PRIMARY KEY, "n" INTEGER);')
    lite.prepare('INSERT INTO "h15_nc" VALUES (?, ?), (?, ?)').run('Alpha', 1, 'beta', 2)

    const upd = Result.getOrThrow(
      Sql.toUpdate('h15_nc', setN99, {}, { dialect: 'sqlite', whereId: { field: s => s.id, value: 'alpha' } }),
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
      Result.isFailure(Transition.step(writeLower, { id: 'r1', u: { _tag: 'Open', count: 1 } }, {})),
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
        Transition.set(Path.compose(state.u, Path.make(['onlyUpper'], Option.some(Schema.Int.ast))), 99),
      ],
    })

    expect(
      Result.isFailure(Transition.step(writeUpper, { id: 'r1', u: { _tag: 'a', onlyLower: 5 } }, {})),
    ).toBe(true)

    lite.exec(
      'DROP TABLE IF EXISTS "h15_var"; CREATE TABLE "h15_var" ("id" TEXT PRIMARY KEY, "u__tag" TEXT COLLATE NOCASE, "u_onlyUpper" INTEGER, "u_onlyLower" INTEGER);',
    )
    lite.prepare('INSERT INTO "h15_var" VALUES (?, ?, ?, ?), (?, ?, ?, ?)').run(
      'r1',
      'a',
      null,
      5,
      'r2',
      'A',
      1,
      null,
    )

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
