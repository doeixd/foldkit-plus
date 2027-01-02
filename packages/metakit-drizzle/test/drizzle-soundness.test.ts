/**
 * Soundness regressions for the Drizzle answering readers (`Drizzle.toWhere`,
 * `Drizzle.toUpdate`) and shared relation validation in `Sql.toWhere`:
 * - H1: `toUpdate` writes `'__proto__'` columns as own properties on a null-prototype `set`.
 * - M1: `toWhere` refuses a `Symbol` in `options.env` with `LowerUnsupportedError` rather than throwing.
 * - M2: empty `foreignKey: []` / `key: []` in relation definitions are refused instead of emitting invalid SQL.
 * - M3: Drizzle-aliased `related.table` values are refused with `LowerUnsupportedError`.
 * - L1: `toWhere` enforces dialect parameter limits (`32,766` SQLite / `65,535` Postgres).
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import { alias as pgAlias, integer as pgInt, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import {
  alias as sqAlias,
  integer as sqInt,
  sqliteTable,
  text as sqText,
} from 'drizzle-orm/sqlite-core'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Ord, Path, Transition } from '@doeixd/metakit'
import * as Drizzle from '../src/index.js'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const ProtoRow = Schema.Struct({
  id: Schema.String,
  a: Schema.Int,
  ['__proto__']: Schema.String,
})

const pgProto = pgTable('proto_str', {
  id: pgText('id').primaryKey(),
  a: pgInt('a'),
  ['__proto__']: pgText('proto_col'),
})

const sqProto = sqliteTable('proto_str', {
  id: sqText('id').primaryKey(),
  a: sqInt('a'),
  ['__proto__']: sqText('proto_col'),
})

const writeProto = Transition.make({
  state: ProtoRow,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.a, 99), Transition.set(state['__proto__'], 'hello')],
})

const Owner = Schema.Struct({ id: Schema.String })
const Child = Schema.Struct({ id: Schema.String, ownerId: Schema.String, n: Schema.Int })
const Children = Relation.make('Child.ownerId', Child)
const ownerRow = Path.forSchema(Schema.Struct({ row: Owner })).row

const pgOwners = pgTable('owners', { id: pgText('id').primaryKey() })
const pgChildren = pgTable('children', {
  id: pgText('id').primaryKey(),
  ownerId: pgText('owner_id'),
  n: pgInt('n'),
})

const sqOwners = sqliteTable('owners', { id: sqText('id').primaryKey() })
const sqChildren = sqliteTable('children', {
  id: sqText('id').primaryKey(),
  ownerId: sqText('owner_id'),
  n: sqInt('n'),
})

const NumberRow = Schema.Struct({ id: Schema.String, n: Schema.Int })
const pgNumbers = pgTable('numbers', { id: pgText('id').primaryKey(), n: pgInt('n') })
const sqNumbers = sqliteTable('numbers', { id: sqText('id').primaryKey(), n: sqInt('n') })
const numberRow = Path.forSchema(Schema.Struct({ row: NumberRow })).row

/** Binds a label and an answer for each arm, and one answer more. */
const matching = (arms: number) =>
  Expr.matchOrElse(
    numberRow.id,
    Object.fromEntries(Array.from({ length: arms }, (_, i) => [`s${i}`, true])),
    false,
  )

describe('Drizzle soundness regressions', () => {
  it('H1: toUpdate writes __proto__ column cleanly on Postgres (PGlite)', async () => {
    const initial = { id: 'r1', a: 1, ['__proto__']: 'old' }
    const stepped = Transition.step(writeProto, initial, {})
    expect(Result.isSuccess(stepped)).toBe(true)
    if (Result.isFailure(stepped)) return

    const lowered = Drizzle.toUpdate(writeProto, {}, pgProto, { dialect: 'postgres' })
    expect(Result.isSuccess(lowered)).toBe(true)
    if (Result.isFailure(lowered)) return

    expect(Object.getPrototypeOf(lowered.success.set)).toBeNull()
    expect(Object.hasOwn(lowered.success.set, '__proto__')).toBe(true)

    const pglite = new PGlite()
    await pglite.exec(
      'CREATE TABLE "proto_str" ("id" TEXT PRIMARY KEY, "a" INTEGER, "proto_col" TEXT)',
    )
    await pglite.exec(`INSERT INTO "proto_str" VALUES ('r1', 1, 'old')`)
    const db = drizzlePg({ client: pglite })
    await db.update(pgProto).set(lowered.success.set).where(lowered.success.where)

    const { rows } = await pglite.query<{ id: string; a: number; proto_col: string }>(
      'SELECT "id", "a", "proto_col" FROM "proto_str"',
    )
    expect(rows).toEqual([
      { id: 'r1', a: stepped.success.state.a, proto_col: stepped.success.state['__proto__'] },
    ])
    await pglite.close()
    // Starting Postgres in WebAssembly is part of the test, and took over five seconds on CI.
  }, 60_000)

  it('H1: toUpdate binds __proto__ column value cleanly on SQLite', () => {
    const initial = { id: 'r1', a: 1, ['__proto__']: 'old' }
    const stepped = Transition.step(writeProto, initial, {})
    expect(Result.isSuccess(stepped)).toBe(true)
    if (Result.isFailure(stepped)) return

    const lowered = Drizzle.toUpdate(writeProto, {}, sqProto, { dialect: 'sqlite' })
    expect(Result.isSuccess(lowered)).toBe(true)
    if (Result.isFailure(lowered)) return

    expect(Object.getPrototypeOf(lowered.success.set)).toBeNull()
    expect(Object.hasOwn(lowered.success.set, '__proto__')).toBe(true)

    const sqlite = new DatabaseSync(':memory:')
    const db = drizzleSqlite({ client: sqlite })
    const query = db.update(sqProto).set(lowered.success.set).where(lowered.success.where).toSQL()
    expect(query.sql).toContain('"proto_col" = ?')
    expect(query.params).toEqual([stepped.success.state.a, stepped.success.state['__proto__'], 1])
    sqlite.close()
  })

  it.each([
    ['postgres', pgNumbers, Symbol('boom')],
    ['sqlite', sqNumbers, Symbol('boom')],
    ['postgres', pgNumbers, { nested: Symbol('boom') }],
  ] as const)(
    'M1: toWhere refuses Symbol in options.env on %s without throwing',
    (dialect, table, bad) => {
      const Env = Schema.Struct({ row: NumberRow, p: Schema.Any })
      const ep = Path.forSchema(Env)
      const result = Drizzle.toWhere(Eq.is(ep.row.n, ep.p), table, {
        dialect,
        env: { p: bad },
      })
      expect(Result.isFailure(result)).toBe(true)
      if (Result.isFailure(result)) {
        expect(result.failure.message).toContain('"p"')
        expect(result.failure.message).toContain('symbol')
      }
    },
  )

  it('M2: refuses empty foreignKey and key arrays in Drizzle.toWhere and Sql.toWhere', () => {
    const predicate = Relation.any(ownerRow, Children, each => Ord.gt(each.n, 0))

    const pgResult = Drizzle.toWhere(predicate, pgOwners, {
      dialect: 'postgres',
      relations: [[Children, { table: pgChildren, foreignKey: [], key: [] }]],
    })
    expect(Result.isFailure(pgResult)).toBe(true)
    if (Result.isFailure(pgResult)) {
      expect(pgResult.failure.message).toContain('at least one column')
    }

    const sqResult = Drizzle.toWhere(predicate, sqOwners, {
      dialect: 'sqlite',
      relations: [[Children, { table: sqChildren, foreignKey: [], key: [] }]],
    })
    expect(Result.isFailure(sqResult)).toBe(true)

    const sqlTextResult = Sql.toWhere(predicate, {
      dialect: 'postgres',
      table: 'owners',
      relations: [[Children, { table: 'children', foreignKey: [], key: [] }]],
    })
    expect(Result.isFailure(sqlTextResult)).toBe(true)
    if (Result.isFailure(sqlTextResult)) {
      expect(sqlTextResult.failure.message).toContain('at least one column')
    }
  })

  it('M3: refuses Drizzle-aliased related.table while still allowing aliased outer tables', () => {
    const predicate = Relation.any(ownerRow, Children, each => Ord.gt(each.n, 5))

    const aliasedPgChildren = pgAlias(pgChildren, 'c_alias')
    const pgRefused = Drizzle.toWhere(predicate, pgOwners, {
      dialect: 'postgres',
      relations: [[Children, { table: aliasedPgChildren, foreignKey: aliasedPgChildren.ownerId }]],
    })
    expect(Result.isFailure(pgRefused)).toBe(true)
    if (Result.isFailure(pgRefused)) {
      expect(pgRefused.failure.message).toContain('alias')
    }

    const aliasedSqChildren = sqAlias(sqChildren, 'c_alias')
    const sqRefused = Drizzle.toWhere(predicate, sqOwners, {
      dialect: 'sqlite',
      relations: [[Children, { table: aliasedSqChildren, foreignKey: aliasedSqChildren.ownerId }]],
    })
    expect(Result.isFailure(sqRefused)).toBe(true)

    const aliasedPgOwners = pgAlias(pgOwners, 'o_alias')
    const outerAllowed = Drizzle.toWhere(predicate, aliasedPgOwners, {
      dialect: 'postgres',
      relations: [[Children, { table: pgChildren, foreignKey: pgChildren.ownerId }]],
    })
    expect(Result.isSuccess(outerAllowed)).toBe(true)
  })

  it.each([
    ['sqlite', 32_766, 16_382, sqNumbers],
    ['postgres', 65_535, 32_767, pgNumbers],
  ] as const)(
    'L1: on %s, %d bound parameters lower and more are refused',
    (dialect, limit, arms, table) => {
      const within = Drizzle.toWhere(matching(arms), table, { dialect })
      expect(Result.isSuccess(within)).toBe(true)

      const over = Drizzle.toWhere(matching(arms + 1), table, { dialect })
      expect(Result.isFailure(over)).toBe(true)
      if (Result.isFailure(over)) {
        expect(over.failure.message).toContain(String(limit))
      }
    },
  )
})
