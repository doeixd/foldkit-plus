/**
 * Regression tests for all 5 High, 2 Medium, and 2 Low soundness findings from
 * the `Sql.toUpdate` answering-reader review
 * (`docs/design/metakit/probes/reader-review-sql-toupdate-2026-12-14.md`).
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Option, Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr, Eq, Num, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Operation from '@doeixd/metakit/operation'
import * as Sql from '@doeixd/metakit/sql'
import * as RewritePolicy from '../src/ops/rewritePolicy.js'
import { updateGuard } from '../src/sqlStatements.js'
import { textPiece } from '../src/sqlPieces.js'

const dialects = ['postgres', 'sqlite'] as const
const EmptyInput = Schema.Struct({})

let pg: PGlite

beforeAll(async () => {
  pg = new PGlite()
})

afterAll(async () => {
  await pg.close()
})

describe('Sql.toUpdate soundness (reader review 2026-12-14)', () => {
  describe('H1: writtenScreen rejects unknown/mismatched kinds and checks neverNull via witnesses', () => {
    it.each(dialects)('%s declines Schema.Any written to Schema.Number', dialect => {
      const State = Schema.Struct({ id: Schema.String, a: Schema.Any, b: Schema.Number })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.b, state.a as never)],
      })
      const rNull = Transition.step(tr, { id: 'r1', a: null, b: 5 }, {})
      const rStr = Transition.step(tr, { id: 'r2', a: 'hello', b: 5 }, {})
      expect(Result.isFailure(rNull)).toBe(true)
      expect(Result.isFailure(rStr)).toBe(true)

      const lowered = Sql.toUpdate('t', tr, {}, { dialect })
      expect(Result.isFailure(lowered)).toBe(true)
      if (Result.isFailure(lowered)) {
        expect(lowered.failure._tag).toBe('LowerUnsupportedError')
      }
    })

    it.each(dialects)('%s declines Schema.Unknown written to Schema.String', dialect => {
      const State = Schema.Struct({ id: Schema.String, a: Schema.Unknown, b: Schema.String })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.b, state.a as never)],
      })
      const lowered = Sql.toUpdate('t', tr, {}, { dialect })
      expect(Result.isFailure(lowered)).toBe(true)
      if (Result.isFailure(lowered)) {
        expect(lowered.failure._tag).toBe('LowerUnsupportedError')
      }
    })

    it.each(dialects)('%s declines Schema.Any written to Schema.Boolean (Literals)', dialect => {
      const State = Schema.Struct({ id: Schema.String, a: Schema.Any, b: Schema.Boolean })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.b, state.a as never)],
      })
      const lowered = Sql.toUpdate('t', tr, {}, { dialect })
      expect(Result.isFailure(lowered)).toBe(true)
      if (Result.isFailure(lowered)) {
        expect(lowered.failure._tag).toBe('LowerUnsupportedError')
      }
    })

    it.each(dialects)('%s declines Schema.Any written to Schema.NullOr(Schema.Number)', dialect => {
      const State = Schema.Struct({
        id: Schema.String,
        a: Schema.Any,
        b: Schema.NullOr(Schema.Number),
      })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.b, state.a as never)],
      })
      const lowered = Sql.toUpdate('t', tr, {}, { dialect })
      expect(Result.isFailure(lowered)).toBe(true)
      if (Result.isFailure(lowered)) {
        expect(lowered.failure._tag).toBe('LowerUnsupportedError')
      }
    })

    it('neverNull treats Schema.Any as nullable when writing to Schema.Null', () => {
      const State = Schema.Struct({
        id: Schema.String,
        a: Schema.Any,
        b: Schema.Null,
        n: Schema.Int,
      })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.b, state.a), Transition.set(state.n, 1)],
      })
      const stepNull = Transition.step(tr, { id: 'r1', a: null, b: null, n: 0 }, {})
      const stepVal = Transition.step(tr, { id: 'r2', a: 5, b: null, n: 0 }, {})
      expect(Result.isSuccess(stepNull)).toBe(true)
      expect(Result.isFailure(stepVal)).toBe(true)

      const lowered = Result.getOrThrow(Sql.toUpdate('t_h1_null', tr, {}, { dialect: 'sqlite' }))
      const db = new DatabaseSync(':memory:')
      db.exec('CREATE TABLE t_h1_null (id TEXT, a ANY, b ANY, n INTEGER)')
      db.exec("INSERT INTO t_h1_null VALUES ('r1', NULL, NULL, 0), ('r2', 5, NULL, 0)")
      db.prepare(lowered.text).run(...(lowered.params as Array<SQLInputValue>))
      expect(db.prepare('SELECT id, n FROM t_h1_null ORDER BY id').all()).toEqual([
        { id: 'r1', n: 1 },
        { id: 'r2', n: 0 },
      ])
    })

    it.each(dialects)(
      '%s allows matching Schema.Number -> Schema.Number and Schema.Any -> Schema.Any',
      dialect => {
        const State = Schema.Struct({
          id: Schema.String,
          x: Schema.Number,
          y: Schema.Number,
          a: Schema.Any,
          b: Schema.Any,
        })
        const trNum = Transition.make({
          state: State,
          input: EmptyInput,
          apply: ({ state }) => [Transition.set(state.y, state.x)],
        })
        const trAny = Transition.make({
          state: State,
          input: EmptyInput,
          apply: ({ state }) => [Transition.set(state.b, state.a)],
        })
        expect(Result.isSuccess(Sql.toUpdate('t', trNum, {}, { dialect }))).toBe(true)
        if (dialect === 'sqlite') {
          expect(Result.isSuccess(Sql.toUpdate('t', trAny, {}, { dialect }))).toBe(true)
        }
      },
    )
  })

  describe('H2: writtenScreen accepts NaN for Postgres upper-bound-only checks', () => {
    it('matches Transition.step for isLessThanOrEqualTo and isLessThan on PGlite', async () => {
      const UpperLte = Schema.Number.check(Schema.isLessThanOrEqualTo(10))
      const UpperLt = Schema.Number.check(Schema.isLessThan(10))
      const State = Schema.Struct({
        id: Schema.String,
        x: Schema.Number,
        y: UpperLte,
        z: Schema.NullOr(UpperLt),
      })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.y, state.x), Transition.set(state.z, state.x)],
      })
      const rows = [
        { id: 'nan', x: Number.NaN, y: 0, z: 0 },
        { id: 'ok', x: 5, y: 0, z: 0 },
        { id: 'edge', x: 10, y: 0, z: 0 },
        { id: 'hi', x: 15, y: 0, z: 0 },
      ]
      const expected = rows.map(row => {
        const stepped = Transition.step(tr, row, {})
        return Result.isSuccess(stepped) ? stepped.success.state : row
      })

      await pg.exec('DROP TABLE IF EXISTS t_h2')
      await pg.exec(
        'CREATE TABLE t_h2 (id TEXT PRIMARY KEY, x DOUBLE PRECISION, y DOUBLE PRECISION, z DOUBLE PRECISION)',
      )
      for (const r of rows) {
        await pg.query('INSERT INTO t_h2 VALUES ($1, $2, $3, $4)', [r.id, r.x, r.y, r.z])
      }
      const update = Result.getOrThrow(Sql.toUpdate('t_h2', tr, {}, { dialect: 'postgres' }))
      await pg.query(update.text, [...update.params])
      const actual = await pg.query<{ id: string; x: number; y: number; z: number | null }>(
        'SELECT id, x, y, z FROM t_h2 ORDER BY id',
      )
      const byId = new Map(actual.rows.map(r => [r.id, r]))
      for (const exp of expected) {
        const got = byId.get(exp.id)!
        expect(Object.is(got.y, exp.y)).toBe(true)
        expect(Object.is(got.z, exp.z)).toBe(true)
      }
    })

    it('matches Transition.step for NullOr(UpperOnly) with NULL and NaN on PGlite', async () => {
      const UpperOnly = Schema.Number.check(Schema.isLessThanOrEqualTo(10))
      const State = Schema.Struct({
        id: Schema.String,
        x: Schema.NullOr(Schema.Number),
        y: Schema.NullOr(UpperOnly),
      })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.y, state.x)],
      })
      const rows = [
        { id: 'null', x: null, y: 0 },
        { id: 'nan', x: Number.NaN, y: 0 },
        { id: 'ok', x: 7, y: 0 },
        { id: 'hi', x: 20, y: 0 },
      ]
      await pg.exec('DROP TABLE IF EXISTS t_h2_null')
      await pg.exec(
        'CREATE TABLE t_h2_null (id TEXT PRIMARY KEY, x DOUBLE PRECISION, y DOUBLE PRECISION)',
      )
      for (const r of rows) {
        await pg.query('INSERT INTO t_h2_null VALUES ($1, $2, $3)', [r.id, r.x, r.y])
      }
      const update = Result.getOrThrow(Sql.toUpdate('t_h2_null', tr, {}, { dialect: 'postgres' }))
      await pg.query(update.text, [...update.params])
      const actual = await pg.query<{ id: string; x: number | null; y: number | null }>(
        'SELECT id, x, y FROM t_h2_null ORDER BY id',
      )
      const byId = new Map(actual.rows.map(r => [r.id, r]))
      for (const row of rows) {
        const stepped = Transition.step(tr, row, {})
        const exp = Result.isSuccess(stepped) ? stepped.success.state : row
        expect(Object.is(byId.get(row.id)!.y, exp.y)).toBe(true)
      }
    })
  })

  describe('H3: writtenScreen integer check uses BETWEEN instead of ABS', () => {
    it('accepts INT32_MIN (-2147483648) on Postgres INTEGER column without overflow', async () => {
      const State = Schema.Struct({ id: Schema.String, x: Schema.Number, n: Schema.Int })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.n, state.x)],
      })
      const min32 = -2147483648
      const stepped = Transition.step(tr, { id: 'r1', x: min32, n: 0 }, {})
      expect(Result.isSuccess(stepped)).toBe(true)

      const update = Result.getOrThrow(Sql.toUpdate('t_h3', tr, {}, { dialect: 'postgres' }))
      expect(update.text).not.toContain('ABS(')
      expect(update.text).toContain('BETWEEN')

      await pg.exec('DROP TABLE IF EXISTS t_h3')
      await pg.exec('CREATE TABLE t_h3 (id TEXT PRIMARY KEY, x INTEGER, n BIGINT)')
      await pg.query('INSERT INTO t_h3 VALUES ($1, $2, $3)', ['r1', min32, 0])
      await pg.query(update.text, [...update.params])
      const got = await pg.query<{ n: string }>('SELECT n FROM t_h3 WHERE id = $1', ['r1'])
      expect(Number(got.rows[0]!.n)).toBe(min32)
    })
  })

  describe('H4: stepAdmits and toKeyedUpdate use admission (read-once snapshot)', () => {
    const State = Schema.Struct({ id: Schema.String, n: Schema.Int })
    const PositiveInput = Schema.Struct({ x: Schema.Int.check(Schema.isGreaterThan(0)) })
    const trPositive = Transition.make({
      state: State,
      input: PositiveInput,
      apply: ({ state, input }) => [Transition.set(state.n, input.x)],
    })

    it('rejects TOCTOU getter input without invoking getter, matching Transition.step', () => {
      let stepCalls = 0
      const stepInput = {
        get x() {
          return ++stepCalls === 1 ? 5 : -999
        },
      }
      const stepRes = Transition.step(trPositive, { id: 'r1', n: 0 }, stepInput)
      expect(Result.isFailure(stepRes)).toBe(true)
      expect(stepCalls).toBe(0)

      let sqlCalls = 0
      const sqlInput = {
        get x() {
          return ++sqlCalls === 1 ? 5 : -999
        },
      }
      const sqlRes = Sql.toUpdate('t', trPositive, sqlInput)
      expect(Result.isFailure(sqlRes)).toBe(true)
      if (Result.isFailure(sqlRes)) {
        expect(sqlRes.failure._tag).toBe('Refused')
      }
      expect(sqlCalls).toBe(0)
    })

    it('rejects unreadable function in Schema.Any input as Refused(Unreadable)', () => {
      const trAny = Transition.make({
        state: State,
        input: Schema.Struct({ x: Schema.Any }),
        apply: ({ state }) => [Transition.set(state.n, 1)],
      })
      const badInput = { x: () => 42 }
      const stepRes = Transition.step(trAny, { id: 'r1', n: 0 }, badInput)
      const sqlRes = Sql.toUpdate('t', trAny, badInput)
      expect(Result.isFailure(stepRes)).toBe(true)
      expect(Result.isFailure(sqlRes)).toBe(true)
      if (Result.isFailure(sqlRes)) {
        expect(sqlRes.failure._tag).toBe('Refused')
        if (sqlRes.failure._tag === 'Refused') {
          expect(sqlRes.failure.why._tag).toBe('Unreadable')
        }
      }
    })

    it('refuses throwing getter without throwing uncaught error', () => {
      const throwingInput = {
        get x(): number {
          throw new Error('getter boom')
        },
      }
      const stepRes = Transition.step(trPositive, { id: 'r1', n: 0 }, throwingInput)
      const sqlRes = Sql.toUpdate('t', trPositive, throwingInput)
      expect(Result.isFailure(stepRes)).toBe(true)
      expect(Result.isFailure(sqlRes)).toBe(true)
      if (Result.isFailure(sqlRes)) {
        expect(sqlRes.failure._tag).toBe('Refused')
      }
    })

    it('toKeyedUpdate also uses admission and rejects getter / function inputs', () => {
      const Row = Schema.Struct({ id: Text.wellFormed, n: Schema.Int })
      const List = Arr.keyed(
        Row,
        Key.by(r => [r.id]),
      )
      const KeyedState = Schema.Struct({ items: List })
      const KeySchema = Schema.Tuple([Text.wellFormed])
      const trKeyed = Transition.make({
        state: KeyedState,
        input: Schema.Struct({
          key: KeySchema,
          n: Schema.Int.check(Schema.isGreaterThan(0)),
        }),
        apply: ({ state, input }) => [
          Transition.patch(state.items, input.key, () => ({ n: input.n })),
        ],
      })
      const table = Result.getOrThrow(Sql.toKeyedTable('items', List, { dialect: 'postgres' }))
      let calls = 0
      const getterInput = {
        key: ['a'] as const,
        get n() {
          return ++calls === 1 ? 5 : -999
        },
      }
      const res = Sql.toKeyedUpdate(table, trKeyed, getterInput)
      expect(Result.isFailure(res)).toBe(true)
      if (Result.isFailure(res)) {
        expect(res.failure._tag).toBe('Refused')
      }
      expect(calls).toBe(0)
    })
  })

  describe('H5: whereId enforces sameKind and refuses struct/list columns', () => {
    it('refuses union-typed whereId column (prevents SQLite TEXT affinity coercion)', () => {
      const State = Schema.Struct({
        id: Schema.Union([Schema.String, Schema.Number]),
        n: Schema.Int,
      })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.n, 99)],
      })
      const res = Sql.toUpdate(
        't',
        tr,
        {},
        { dialect: 'sqlite', whereId: { field: s => s.id, value: 1 } },
      )
      expect(Result.isFailure(res)).toBe(true)
      if (Result.isFailure(res)) {
        expect(res.failure._tag).toBe('LowerUnsupportedError')
      }
    })

    it('refuses struct-typed whereId column instead of emitting nonexistent column', () => {
      const State = Schema.Struct({
        box: Schema.NullOr(Schema.Struct({ a: Schema.Int })),
        n: Schema.Int,
      })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.n, 1)],
      })
      const res = Sql.toUpdate(
        't',
        tr,
        {},
        { dialect: 'postgres', whereId: { field: s => s.box, value: null } },
      )
      expect(Result.isFailure(res)).toBe(true)
      if (Result.isFailure(res)) {
        expect(res.failure._tag).toBe('LowerUnsupportedError')
      }
    })

    it('refuses list-typed whereId column', () => {
      const State = Schema.Struct({
        tags: Schema.NullOr(Schema.Array(Schema.String)),
        n: Schema.Int,
      })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.n, 1)],
      })
      const res = Sql.toUpdate(
        't',
        tr,
        {},
        { dialect: 'postgres', whereId: { field: s => s.tags, value: null } },
      )
      expect(Result.isFailure(res)).toBe(true)
      if (Result.isFailure(res)) {
        expect(res.failure._tag).toBe('LowerUnsupportedError')
      }
    })
  })

  describe('M1: Symbol in input does not throw in Node.key', () => {
    it('declines Symbol in Schema.Any input without throwing in Node.key', () => {
      const State = Schema.Struct({ id: Schema.String, n: Schema.Int })
      const tr = Transition.make({
        state: State,
        input: Schema.Struct({ x: Schema.Any }),
        when: ({ state, input }) => Eq.is(state.n, input.x),
        apply: ({ state }) => [Transition.set(state.n, 1)],
      })
      const res = Sql.toUpdate('t', tr, { x: Symbol('boom') })
      expect(Result.isFailure(res)).toBe(true)
      if (Result.isFailure(res)) {
        expect(res.failure._tag).toBe('LowerUnsupportedError')
      }
    })

    it('declines Symbol in input when the transition checks no input without throwing', () => {
      const State = Schema.Struct({ id: Schema.String, n: Schema.Int })
      const base = Transition.make({
        state: State,
        input: Schema.Struct({ x: Schema.Any }),
        when: ({ state, input }) => Eq.is(state.n, input.x),
        apply: ({ state }) => [Transition.set(state.n, 1)],
      })
      const noKeeps = Transition.assemble({ ...base, inputSchema: Option.none() })
      expect(Option.isNone(noKeeps.keeps.input)).toBe(true)
      const res = Sql.toUpdate('t', noKeeps, { x: Symbol('boom') })
      expect(Result.isFailure(res)).toBe(true)
      if (Result.isFailure(res)) {
        expect(res.failure._tag).toBe('LowerUnsupportedError')
      }
    })
  })

  describe('M2: writtenScreen is gated inside CASE when kept.success.refused is non-empty', () => {
    it('gates writtenScreen inside CASE and leaves overflowing rows unchanged on PGlite', async () => {
      const State = Schema.Struct({
        id: Schema.String,
        x: Schema.Number,
        y: Schema.Number,
        n: Schema.Int,
      })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.n, Num.add(state.x, state.y))],
      })
      const update = Result.getOrThrow(Sql.toUpdate('t_m2', tr, {}, { dialect: 'postgres' }))
      // `Num.add` produces a non-empty `kept.success.refused` and `Schema.Int` adds a `writtenScreen`
      // (`isAlwaysInteger` is false for `Num.add` of two `Schema.Number`s).
      expect(update.text).toMatch(/CASE WHEN \(.*\) THEN TRUE ELSE NOT \(\(/)

      await pg.exec('DROP TABLE IF EXISTS t_m2')
      await pg.exec(
        'CREATE TABLE t_m2 (id TEXT PRIMARY KEY, x DOUBLE PRECISION, y DOUBLE PRECISION, n BIGINT)',
      )
      await pg.query('INSERT INTO t_m2 VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)', [
        'overflow',
        1e308,
        1e308,
        0,
        'ok',
        2,
        3,
        0,
      ])
      await pg.query(update.text, [...update.params])
      const rows = await pg.query<{ id: string; n: string }>('SELECT id, n FROM t_m2 ORDER BY id')
      expect(rows.rows.map(r => ({ id: r.id, n: Number(r.n) }))).toEqual([
        { id: 'ok', n: 5 },
        { id: 'overflow', n: 0 },
      ])
    })
  })

  describe('L1: lowerUpdate forwards implementations and rewritePolicy to specializingFront', () => {
    it('folds input-only foreign call when implementations and rewritePolicy are supplied', () => {
      const dbl = Operation.define({
        id: 'test.toupdate.dbl',
        version: 1,
        args: [Schema.Int],
        returns: Schema.Int,
        claims: { pure: true, total: true },
      })
      const implementations = Operation.implementations(
        'js',
        Operation.implement(dbl, x => x * 2),
      )
      const State = Schema.Struct({ id: Schema.String, n: Schema.Int })
      const tr = Transition.make({
        state: State,
        input: Schema.Struct({ k: Schema.Int }),
        apply: ({ state, input }) => [Transition.set(state.n, dbl(input.k))],
      })

      const withoutPolicy = Sql.toUpdate('t', tr, { k: 21 }, { dialect: 'postgres' })
      expect(Result.isFailure(withoutPolicy)).toBe(true)

      const withPolicy = Sql.toUpdate(
        't',
        tr,
        { k: 21 },
        { dialect: 'postgres', implementations, rewritePolicy: RewritePolicy.trusted },
      )
      expect(Result.isSuccess(withPolicy)).toBe(true)
      if (Result.isSuccess(withPolicy)) {
        expect(withPolicy.success.params[0]).toBe(42)
      }
    })
  })

  describe('L2: updateGuard and whereId parenthesize when', () => {
    it('wraps when in parentheses in updateGuard and whereId', () => {
      const guarded = updateGuard({
        sets: [],
        when: textPiece('a OR b'),
        refused: textPiece('c'),
      })
      expect(
        Sql.pieces(guarded)
          .map(p => (p._tag === 'Text' ? p.text : ''))
          .join(''),
      ).toBe('(a OR b) AND NOT COALESCE((c), FALSE)')

      const State = Schema.Struct({ id: Schema.String, n: Schema.Int })
      const tr = Transition.make({
        state: State,
        input: EmptyInput,
        apply: ({ state }) => [Transition.set(state.n, 1)],
      })
      const sql = Result.getOrThrow(
        Sql.toUpdate(
          't',
          tr,
          {},
          { dialect: 'postgres', whereId: { field: s => s.id, value: 'a' } },
        ),
      )
      expect(sql.text).toContain('WHERE ("id" = $2 AND "id" = $3 COLLATE "C") AND ($4::boolean)')
    })
  })
})
