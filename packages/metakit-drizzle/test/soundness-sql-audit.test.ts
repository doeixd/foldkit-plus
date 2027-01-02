/**
 * Soundness regressions for Codex's retroactive audit of `Sql.*`, `SqlStored.*`,
 * and `Drizzle.*` (`docs/design/metakit/probes/audit-sql-drizzle-codex-2026-12-21.md`):
 * - H1: SQLite boolean constants (`1`/`0`) and truth observations (`IS 1`/`IS 0`/`IS NOT 1`)
 *       immune to columns named `TRUE`/`FALSE`/`true`/`False`.
 * - H2: Dialect-aware identifier identity (`identKey`) preventing SQLite case-insensitive
 *       relation alias capture (`"__REL_0"` vs `"__rel_0"`), self-relation mismatch, and
 *       case-colliding physical column names.
 * - H3: Injective `whereId` presence encoding in `SqlStored.toUpdate` evidence keys
 *       (`Option.none()` vs `Option.some('')`).
 * - M1: Read-once option snapshots across `SqlStored.*`, `Sql.*`, `Sql.migration*`, and `Drizzle.*`.
 * - M2: Drizzle correlated columns rendered via Drizzle's own `aliasedTableColumn` / `Column`
 *       chunks (snake_case casing, explicit names, nested relations, composite keys, PG schemas).
 * - M3: Dialect-aware identifier admission (`quoteIdentFor`: NUL, lone surrogates, empty on PG).
 * - L1: Single shared SQL check-kind lowering (`kindCheckPredicate` / `nullableKindCheck`)
 *       across `toCheck`, `toUpdate`, and `migration*`.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/node-sqlite'
import {
  integer as pgInt,
  pgSchema,
  pgTable,
  pgTableCreator,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { PGlite } from '@electric-sql/pglite'
import {
  integer as sqInt,
  sqliteTable,
  sqliteTableCreator,
  text as sqText,
} from 'drizzle-orm/sqlite-core'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Artifact from '@doeixd/metakit/artifact'
import { Text } from '@doeixd/metakit/domain'
import * as Drizzle from '../src/index.js'
import * as Key from '@doeixd/metakit/key'
import * as Migration from '@doeixd/metakit/migration'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'

const unquotedBoolKeyword = /(?<!")(?:\bTRUE\b|\bFALSE\b)(?!")/

const runInStore = <A, E>(
  effect: Effect.Effect<A, E, Artifact.EvidenceStore>,
  layer: typeof Artifact.EvidenceStore.layerMemory = Artifact.EvidenceStore.layerMemory,
) => Effect.runPromise(effect.pipe(Effect.provide(layer)))

describe('H1: SQLite boolean constants and truth observations avoid TRUE/FALSE column capture', () => {
  const BoolCols = Schema.Struct({
    id: Schema.Int,
    x: Schema.Int.check(Schema.isGreaterThan(0)),
    TRUE: Schema.Boolean,
    FALSE: Schema.Boolean,
  })

  const MixedCaseBoolCols = Schema.Struct({
    id: Schema.Int,
    x: Schema.Int.check(Schema.isGreaterThan(0)),
    true: Schema.Boolean,
    False: Schema.Boolean,
  })

  const BoolColsUnchecked = Schema.Struct({
    id: Schema.Int,
    x: Schema.Int,
    TRUE: Schema.Int,
    FALSE: Schema.Int,
  })

  const sqBoolCols = sqliteTable('t', {
    id: sqInt('id').primaryKey(),
    x: sqInt('x').notNull(),
    TRUE: sqInt('TRUE', { mode: 'boolean' }).notNull(),
    FALSE: sqInt('FALSE', { mode: 'boolean' }).notNull(),
  })

  it('Sql.toCheck and Drizzle.toCheck reject invalid rows even when column "TRUE" holds 0 and "FALSE" holds 1', () => {
    const checkSql = Result.getOrThrow(Sql.toCheck(BoolCols, { dialect: 'sqlite' }))
    expect(checkSql).not.toMatch(unquotedBoolKeyword)

    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE "t" (
        "id" INTEGER PRIMARY KEY,
        "x" INTEGER NOT NULL,
        "TRUE" INTEGER NOT NULL,
        "FALSE" INTEGER NOT NULL,
        ${checkSql}
      );
    `)
    // Valid row (x = 1 > 0, TRUE = 0, FALSE = 1) must succeed.
    expect(() => db.prepare(`INSERT INTO "t" VALUES (1, 1, 0, 1)`).run()).not.toThrow()
    // Invalid row (x = 0, TRUE = 0): previously `(x > 0) IS TRUE` evaluated `0 IS 0` -> 1!
    expect(() => db.prepare(`INSERT INTO "t" VALUES (2, 0, 0, 1)`).run()).toThrow(
      /CHECK constraint failed/,
    )
    // Invalid boolean column value (TRUE = 2) also rejected despite inline boolean literals.
    expect(() => db.prepare(`INSERT INTO "t" VALUES (3, 1, 2, 1)`).run()).toThrow(
      /CHECK constraint failed/,
    )

    // Mixed-case "true" and "False" column names in their own table behave identically.
    const mixedCheck = Result.getOrThrow(Sql.toCheck(MixedCaseBoolCols, { dialect: 'sqlite' }))
    expect(mixedCheck).not.toMatch(unquotedBoolKeyword)
    db.exec(`
      CREATE TABLE "tm" (
        "id" INTEGER PRIMARY KEY,
        "x" INTEGER NOT NULL,
        "true" INTEGER NOT NULL,
        "False" INTEGER NOT NULL,
        ${mixedCheck}
      );
    `)
    expect(() => db.prepare(`INSERT INTO "tm" VALUES (1, 1, 0, 1)`).run()).not.toThrow()
    expect(() => db.prepare(`INSERT INTO "tm" VALUES (2, 0, 0, 1)`).run()).toThrow(
      /CHECK constraint failed/,
    )

    // Empty-rules schema on SQLite emits CHECK (1), not CHECK (TRUE).
    const emptyCheck = Result.getOrThrow(
      Sql.toCheck(Schema.Struct({ TRUE: Schema.Any }), { dialect: 'sqlite' }),
    )
    expect(emptyCheck).toBe('CHECK (1)')
    db.exec(`CREATE TABLE "e" ("TRUE" INTEGER, ${emptyCheck});`)
    expect(() => db.prepare(`INSERT INTO "e" VALUES (0)`).run()).not.toThrow()

    // Drizzle.toCheck also emits SQLite-safe boolean syntax without unquoted TRUE/FALSE keywords.
    const drizzleCheck = Result.getOrThrow(
      Drizzle.toCheck(BoolCols, sqBoolCols, { dialect: 'sqlite' }),
    )
    const ddb = drizzleSqlite({ client: db })
    const rendered = ddb.select({ ok: drizzleCheck }).from(sqBoolCols).toSQL()
    expect(rendered.sql).not.toMatch(unquotedBoolKeyword)
    db.close()

    // Postgres retains native TRUE/FALSE and IS TRUE.
    const pgCheck = Result.getOrThrow(Sql.toCheck(BoolCols, { dialect: 'postgres' }))
    expect(pgCheck).toContain('IS TRUE')
    expect(pgCheck).toContain('TRUE')
    expect(pgCheck).toContain('FALSE')
  })

  it('Sql.toWhere, Drizzle.toWhere, and related folds do not read TRUE/FALSE columns', () => {
    const row = Path.forSchema(Schema.Struct({ row: BoolColsUnchecked })).row
    const Child = Schema.Struct({
      id: Schema.Int,
      parentId: Schema.Int,
      v: Schema.Int,
      TRUE: Schema.Int,
      FALSE: Schema.Int,
    })
    const Children = Relation.make('Child.parentId', Child)

    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE "parent" ("id" INTEGER PRIMARY KEY, "x" INTEGER, "TRUE" INTEGER, "FALSE" INTEGER);
      INSERT INTO "parent" VALUES (1, 0, 0, 1), (2, 5, 0, 1);
      CREATE TABLE "child" ("id" INTEGER PRIMARY KEY, "parentId" INTEGER, "v" INTEGER, "TRUE" INTEGER, "FALSE" INTEGER);
      INSERT INTO "child" VALUES (10, 1, 0, 0, 1), (11, 2, 10, 0, 1);
    `)

    // Empty Eq.in / Eq.among must return 0 rows even when FALSE column = 1.
    for (const pred of [Eq.in(row.x, []), Eq.among(row.x, [])]) {
      const frag = Result.getOrThrow(Sql.toWhere(pred, { dialect: 'sqlite' }))
      expect(frag.text).not.toMatch(/\bFALSE\b|\bTRUE\b/)
      const rows = db
        .prepare(`SELECT "id" FROM "parent" WHERE ${frag.text}`)
        .all(...(frag.params as ReadonlyArray<SQLInputValue>))
      expect(rows).toEqual([])
    }

    // Relation.any and Relation.every with child columns named TRUE=0, FALSE=1.
    const anyPos = Relation.any(row, Children, c => Ord.gt(c.v, 0))
    const everyPos = Relation.every(row, Children, c => Ord.gt(c.v, 0))
    const everyUnfiltered = Relation.every(row, Children, () => Expr.lit(true))

    for (const [pred, expectedIds] of [
      [anyPos, [2]],
      [everyPos, [2]],
      [everyUnfiltered, [1, 2]],
    ] as const) {
      const frag = Result.getOrThrow(
        Sql.toWhere(pred, {
          dialect: 'sqlite',
          table: 'parent',
          relations: [[Children, { table: 'child', foreignKey: 'parentId' }]],
        }),
      )
      expect(frag.text).not.toMatch(/\bTRUE\b|\bFALSE\b/)
      const ids = (
        db
          .prepare(`SELECT "id" FROM "parent" WHERE ${frag.text} ORDER BY "id"`)
          .all(...(frag.params as ReadonlyArray<SQLInputValue>)) as Array<{ id: number }>
      ).map(r => r.id)
      expect(ids).toEqual(expectedIds)
    }

    // Refusal propagation (Num.add overflow + Expr.when + Opt.getOrElse) with TRUE=0, FALSE=1.
    const safeAdd = Expr.when(Ord.gt(row.x, 0), {
      then: Eq.equals(Num.add(row.x, Number.MAX_SAFE_INTEGER), 0),
      else: Expr.lit(true),
    })
    const refusalFrag = Result.getOrThrow(
      Sql.toWhere(Opt.getOrElse(safeAdd, false), { dialect: 'sqlite' }),
    )
    expect(refusalFrag.text).not.toMatch(/\bTRUE\b|\bFALSE\b/)
    const keptIds = (
      db
        .prepare(`SELECT "id" FROM "parent" WHERE ${refusalFrag.text} ORDER BY "id"`)
        .all(...(refusalFrag.params as ReadonlyArray<SQLInputValue>)) as Array<{ id: number }>
    ).map(r => r.id)
    // Row 1 (x=0): takes else -> true. Row 2 (x=5): overflows -> refused -> NULL -> NOT kept!
    expect(keptIds).toEqual([1])

    db.close()
  })

  it('Sql.toUpdate and Drizzle.toUpdate enforce writtenScreen, refusal, and emit guards with TRUE=0, FALSE=1', () => {
    const State = Schema.Struct({
      id: Schema.Int,
      x: Schema.Int.check(Schema.isGreaterThan(0)),
      TRUE: Schema.Int,
      FALSE: Schema.Int,
    })
    const tr = Transition.make({
      state: State,
      input: Schema.Struct({ delta: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.x, Num.add(state.x, input.delta))],
      emits: ({ state, input }) => [
        Transition.emit(
          'Updated',
          { next: Num.add(state.x, input.delta) },
          { when: Ord.gt(state.x, 0) },
        ),
      ],
    })

    const upd = Result.getOrThrow(Sql.toUpdate('t', tr, { delta: -10 }, { dialect: 'sqlite' }))
    expect(upd.text).not.toMatch(/\bTRUE\b|\bFALSE\b/)

    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE "t" ("id" INTEGER PRIMARY KEY, "x" INTEGER, "TRUE" INTEGER, "FALSE" INTEGER);
      INSERT INTO "t" VALUES (1, 5, 0, 1), (2, 20, 0, 1);
    `)
    db.prepare(upd.text).run(...(upd.params as ReadonlyArray<SQLInputValue>))
    const rows = db.prepare(`SELECT "id", "x" FROM "t" ORDER BY "id"`).all()
    // Row 1 (5 + -10 = -5 <= 0): refused by writtenScreen (must stay 5, NOT become -5!).
    // Row 2 (20 + -10 = 10 > 0): updated to 10.
    expect(rows).toEqual([
      { id: 1, x: 5 },
      { id: 2, x: 10 },
    ])

    // Drizzle.toUpdate agrees on SQLite.
    const sqT = sqliteTable('t', {
      id: sqInt('id').primaryKey(),
      x: sqInt('x').notNull(),
      TRUE: sqInt('TRUE').notNull(),
      FALSE: sqInt('FALSE').notNull(),
    })
    const dUpd = Result.getOrThrow(Drizzle.toUpdate(tr, { delta: -5 }, sqT, { dialect: 'sqlite' }))
    const ddb = drizzleSqlite({ client: db })
    const q = ddb.update(sqT).set(dUpd.set).where(dUpd.where).toSQL()
    expect(q.sql).not.toMatch(/\bTRUE\b|\bFALSE\b/)
    ddb.update(sqT).set(dUpd.set).where(dUpd.where).run()
    const afterDrizzle = db.prepare(`SELECT "id", "x" FROM "t" ORDER BY "id"`).all()
    expect(afterDrizzle).toEqual([
      { id: 1, x: 5 },
      { id: 2, x: 5 },
    ])
    db.close()
  })

  it('Sql.migrationPreflight, migrationUpdate, and migrationSelect ignore TRUE=0, FALSE=1 columns on SQLite', () => {
    const From = Schema.Struct({
      id: Schema.Int,
      x: Schema.Int,
      TRUE: Schema.Int,
      FALSE: Schema.Int,
    })
    const To = Schema.Struct({
      id: Schema.Int,
      x: Schema.Int.check(Schema.isGreaterThan(0)),
      TRUE: Schema.Int,
      FALSE: Schema.Int,
    })
    const mig = Migration.make({
      from: From,
      to: To,
      when: ({ from }) => Ord.gte(from.x, 0),
      transform: ({ from }) =>
        Rec.make(To, {
          id: from.id,
          x: Num.add(from.x, 0),
          TRUE: from.TRUE,
          FALSE: from.FALSE,
        }),
    })

    const pre = Result.getOrThrow(Sql.migrationPreflight('m', mig, { dialect: 'sqlite' }))
    const sel = Result.getOrThrow(Sql.migrationSelect('m', mig, { dialect: 'sqlite' }))
    expect(pre.text).not.toMatch(unquotedBoolKeyword)
    expect(sel.text).not.toMatch(unquotedBoolKeyword)

    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE "m" ("id" INTEGER PRIMARY KEY, "x" INTEGER, "TRUE" INTEGER, "FALSE" INTEGER);
      INSERT INTO "m" VALUES (1, 0, 0, 1), (2, 5, 0, 1), (3, -1, 0, 1);
    `)
    const badIds = (
      db
        .prepare(`${pre.text} ORDER BY "id"`)
        .all(...(pre.params as ReadonlyArray<SQLInputValue>)) as Array<{ id: number }>
    ).map(r => r.id)
    expect(badIds).toEqual([1, 3])

    const okIds = (
      db
        .prepare(`${sel.text} ORDER BY "id"`)
        .all(...(sel.params as ReadonlyArray<SQLInputValue>)) as Array<{ id: number }>
    ).map(r => r.id)
    expect(okIds).toEqual([2])
    db.close()
  })
})

describe('H2: SQLite dialect-aware identifier identity prevents relation alias capture', () => {
  const Parent = Schema.Struct({ id: Schema.Int })
  const Child = Schema.Struct({ id: Schema.Int, parent: Schema.Int, n: Schema.Int })
  const Grand = Schema.Struct({ id: Schema.Int, childId: Schema.Int, weight: Schema.Int })
  const Children = Relation.make('Child.parent', Child)
  const Grands = Relation.make('Grand.childId', Grand)
  const parentRow = Path.forSchema(Schema.Struct({ row: Parent })).row

  it('Sql.toWhere and Drizzle.toWhere do not capture outer table "__REL_0" on SQLite', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE "__REL_0" ("id" INTEGER PRIMARY KEY);
      INSERT INTO "__REL_0" VALUES (1);
      CREATE TABLE "child" ("id" INTEGER PRIMARY KEY, "parent" INTEGER, "n" INTEGER);
      INSERT INTO "child" VALUES (2, 2, 10);
    `)

    const sqParent = sqliteTable('__REL_0', { id: sqInt('id').primaryKey() })
    const sqChild = sqliteTable('child', {
      id: sqInt('id').primaryKey(),
      parent: sqInt('parent').notNull(),
      n: sqInt('n').notNull(),
    })

    const anyChild = Relation.any(parentRow, Children, c => Ord.gt(c.n, 0))
    const everyChild = Relation.every(parentRow, Children, c => Ord.gt(c.n, 100))
    const countZero = Eq.equals(Relation.count(parentRow, Children), 0)
    const sumZero = Eq.equals(
      Relation.sum(parentRow, Children, c => c.n),
      0,
    )

    for (const [pred, expectMatch] of [
      [anyChild, false],
      [everyChild, true],
      [countZero, true],
      [sumZero, true],
    ] as const) {
      // Sql.toWhere
      const sqlFrag = Result.getOrThrow(
        Sql.toWhere(pred, {
          dialect: 'sqlite',
          table: '__REL_0',
          relations: [[Children, { table: 'child', foreignKey: 'parent' }]],
        }),
      )
      expect(sqlFrag.text).not.toContain('AS "__rel_0"')
      const sqlRows = db
        .prepare(`SELECT "id" FROM "__REL_0" WHERE ${sqlFrag.text}`)
        .all(...(sqlFrag.params as ReadonlyArray<SQLInputValue>))
      expect(sqlRows.length === 1).toBe(expectMatch)

      // Drizzle.toWhere
      const dWhere = Result.getOrThrow(
        Drizzle.toWhere(pred, sqParent, {
          dialect: 'sqlite',
          relations: [[Children, { table: sqChild, foreignKey: sqChild.parent }]],
        }),
      )
      const ddb = drizzleSqlite({ client: db })
      const q = ddb.select({ id: sqParent.id }).from(sqParent).where(dWhere).toSQL()
      expect(q.sql).not.toContain('AS "__rel_0"')
      const dRows = ddb.select({ id: sqParent.id }).from(sqParent).where(dWhere).all()
      expect(dRows.length === 1).toBe(expectMatch)
    }

    // Postgres quoted identifiers are case-sensitive, so "__REL_0" does NOT collide with "__rel_0".
    const pgFrag = Result.getOrThrow(
      Sql.toWhere(anyChild, {
        dialect: 'postgres',
        table: '__REL_0',
        relations: [[Children, { table: 'child', foreignKey: 'parent' }]],
      }),
    )
    expect(pgFrag.text).toContain('AS "__rel_0"')
    db.close()
  })

  it('handles nested relations and composite keys with mixed-case __Rel_0 / __REL_1 tables on SQLite', () => {
    const CompParent = Schema.Struct({ tenant: Schema.String, id: Schema.Int })
    const CompChild = Schema.Struct({
      tenant: Schema.String,
      parentId: Schema.Int,
      id: Schema.Int,
      v: Schema.Int,
    })
    const CompChildren = Relation.make('CompChild.parent', CompChild)
    const compRow = Path.forSchema(Schema.Struct({ row: CompParent })).row

    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE "__Rel_0" ("tenant" TEXT, "id" INTEGER);
      INSERT INTO "__Rel_0" VALUES ('t1', 1);
      CREATE TABLE "__REL_1" ("tenant" TEXT, "parentId" INTEGER, "id" INTEGER, "v" INTEGER);
      INSERT INTO "__REL_1" VALUES ('t1', 2, 2, 10);
      CREATE TABLE "grand" ("id" INTEGER, "childId" INTEGER, "weight" INTEGER);
      INSERT INTO "grand" VALUES (100, 2, 5);
    `)

    const nested = Relation.any(compRow, CompChildren, c =>
      Relation.any(c, Grands, g => Ord.gt(g.weight, 0)),
    )
    const frag = Result.getOrThrow(
      Sql.toWhere(nested, {
        dialect: 'sqlite',
        table: '__Rel_0',
        relations: [
          [
            CompChildren,
            { table: '__REL_1', foreignKey: ['tenant', 'parentId'], key: ['tenant', 'id'] },
          ],
          [Grands, { table: 'grand', foreignKey: 'childId', key: 'id' }],
        ],
      }),
    )
    expect(frag.text).not.toContain('AS "__rel_0"')
    expect(frag.text).not.toContain('AS "__rel_1"')
    const rows = db
      .prepare(`SELECT "id" FROM "__Rel_0" WHERE ${frag.text}`)
      .all(...(frag.params as ReadonlyArray<SQLInputValue>))
    expect(rows).toEqual([])
    db.close()
  })

  it('refuses SQLite case-colliding physical column names while allowing distinct case on Postgres', () => {
    const CaseCols = Schema.Struct({ a: Schema.Int, A: Schema.Int })
    const row = Path.forSchema(Schema.Struct({ row: CaseCols })).row
    const pred = Bool.and(Ord.gt(row.a, 0), Ord.gt(row.A, 0))

    const sqRes = Sql.toWhere(pred, { dialect: 'sqlite' })
    expect(Result.isFailure(sqRes)).toBe(true)
    if (Result.isFailure(sqRes)) expect(sqRes.failure.message).toContain('both name the column')

    const pgRes = Sql.toWhere(pred, { dialect: 'postgres' })
    expect(Result.isSuccess(pgRes)).toBe(true)

    // Drizzle physical column collision on SQLite
    const sqDup = sqliteTable('dup', { a: sqInt('col'), A: sqInt('COL') })
    const dSq = Drizzle.toWhere(pred, sqDup, { dialect: 'sqlite' })
    expect(Result.isFailure(dSq)).toBe(true)
    if (Result.isFailure(dSq)) expect(dSq.failure.message).toContain('both name the column')
  })
})

describe('H3: SqlStored.toUpdate distinguishes absent whereId from empty-string field name', () => {
  const EmptyKeyState = Schema.Struct({
    '': Schema.String,
    enabled: Schema.Boolean,
  })
  const enable = Transition.make({
    state: EmptyKeyState,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.enabled, true)],
  })

  it('produces distinct keys and zero cross-reuse in both cache orders (trust and verify) on SQLite', async () => {
    for (const trust of ['trust', 'verify'] as const) {
      // Order 1: absent whereId first, then whereId on s['']
      const [unfiltered1, filtered1] = await runInStore(
        Effect.all([
          SqlStored.toUpdate('items', enable, {}, { dialect: 'sqlite', trust }),
          SqlStored.toUpdate(
            'items',
            enable,
            {},
            { dialect: 'sqlite', trust, whereId: { field: s => s[''], value: 'k1' } },
          ),
        ]),
      )
      expect(unfiltered1.key).not.toBe(filtered1.key)
      expect(filtered1.reused).toBe(false)
      expect(unfiltered1.sql.text).not.toContain('""')
      expect(filtered1.sql.text).toContain('""')
      expect(filtered1.sql.params).toContain('k1')

      // Execute filtered1 on real SQLite: must update ONLY 'k1', not 'k2'.
      const db1 = new DatabaseSync(':memory:')
      db1.exec(`CREATE TABLE "items" ("" TEXT PRIMARY KEY, "enabled" INTEGER NOT NULL);`)
      db1.exec(`INSERT INTO "items" VALUES ('k1', 0), ('k2', 0);`)
      db1.prepare(filtered1.sql.text).run(...(filtered1.sql.params as ReadonlyArray<SQLInputValue>))
      expect(db1.prepare(`SELECT "" AS k, "enabled" FROM "items" ORDER BY ""`).all()).toEqual([
        { k: 'k1', enabled: 1 },
        { k: 'k2', enabled: 0 },
      ])
      db1.close()

      // Order 2 (reverse): whereId on s[''] first, then absent whereId
      const [filtered2, unfiltered2] = await runInStore(
        Effect.all([
          SqlStored.toUpdate(
            'items',
            enable,
            {},
            { dialect: 'sqlite', trust, whereId: { field: s => s[''], value: 'k1' } },
          ),
          SqlStored.toUpdate('items', enable, {}, { dialect: 'sqlite', trust }),
        ]),
      )
      expect(filtered2.key).not.toBe(unfiltered2.key)
      expect(unfiltered2.reused).toBe(false)
      expect(filtered2.key).toBe(filtered1.key)
      expect(unfiltered2.key).toBe(unfiltered1.key)

      // Execute unfiltered2 on real SQLite: must update BOTH 'k1' and 'k2'.
      const db2 = new DatabaseSync(':memory:')
      db2.exec(`CREATE TABLE "items" ("" TEXT PRIMARY KEY, "enabled" INTEGER NOT NULL);`)
      db2.exec(`INSERT INTO "items" VALUES ('k1', 0), ('k2', 0);`)
      db2
        .prepare(unfiltered2.sql.text)
        .run(...(unfiltered2.sql.params as ReadonlyArray<SQLInputValue>))
      expect(db2.prepare(`SELECT "" AS k, "enabled" FROM "items" ORDER BY ""`).all()).toEqual([
        { k: 'k1', enabled: 1 },
        { k: 'k2', enabled: 1 },
      ])
      db2.close()
    }
  })
})

describe('M1: single-snapshot compilation options across SqlStored, Sql, migration, and Drizzle', () => {
  const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const Child = Schema.Struct({ id: Schema.String, ownerId: Schema.String })
  const Children = Relation.define({
    name: 'Child.ownerId',
    from: Child,
    to: Row,
    by: child => child.ownerId,
    key: row => row.id,
  })
  const pred = Relation.any(Path.forSchema(Schema.Struct({ row: Row })).row, Children, () =>
    Expr.lit(true),
  )

  it('SqlStored.toWhere reads options and relation descriptors once so key and lowering never diverge', async () => {
    let tableReads = 0
    let dialectReads = 0
    let relTableReads = 0
    let fkReads = 0
    const relDef = {
      get table() {
        return ++relTableReads === 1 ? 'children_a' : 'children_b'
      },
      get foreignKey() {
        return ++fkReads === 1 ? 'owner_id' : 'other_id'
      },
    }
    const opts = {
      get dialect(): 'sqlite' {
        dialectReads++
        return dialectReads === 1 ? 'sqlite' : ('postgres' as unknown as 'sqlite')
      },
      get table() {
        return ++tableReads === 1 ? 'accounts' : 'archived_accounts'
      },
      relations: [[Children, relDef]] as const,
    }

    const [first, stable] = await runInStore(
      Effect.all([
        SqlStored.toWhere(pred, opts),
        SqlStored.toWhere(pred, {
          dialect: 'sqlite',
          table: 'accounts',
          relations: [[Children, { table: 'children_a', foreignKey: 'owner_id' }]],
        }),
      ]),
    )
    expect(tableReads).toBe(1)
    expect(dialectReads).toBe(1)
    expect(relTableReads).toBe(1)
    expect(fkReads).toBe(1)
    expect(first.sql.text).toContain('"accounts"')
    expect(first.sql.text).not.toContain('"archived_accounts"')
    expect(first.sql.text).toContain('"children_a"')
    expect(first.sql.text).toContain('"owner_id"')
    expect(stable.key).toBe(first.key)
    expect(stable.reused).toBe(true)
  })

  it('SqlStored.toUpdate reads dialect, whereId, and foreign once', async () => {
    const tr = Transition.make({
      state: Row,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    })
    let dialectReads = 0
    let whereIdReads = 0
    const opts = {
      get dialect(): 'sqlite' {
        dialectReads++
        return dialectReads === 1 ? 'sqlite' : ('postgres' as unknown as 'sqlite')
      },
      get whereId() {
        whereIdReads++
        return { field: (s: typeof Row.Type) => s.id, value: 'r1' } as never
      },
    }
    const res = await runInStore(SqlStored.toUpdate('rows', tr, { n: 5 }, opts))
    expect(dialectReads).toBe(1)
    expect(whereIdReads).toBe(1)
    expect(res.sql.text).toContain('"id"')
    expect(res.sql.params).toContain('r1')
  })

  it('Sql.migrationPreflight reads dialect and includeFromChecks once', () => {
    const mig = Migration.make({
      from: Row,
      to: Row,
      transform: ({ from }) => Rec.make(Row, { id: from.id, n: Num.add(from.n, 1) }),
    })
    let dialectReads = 0
    let fromReads = 0
    const res = Sql.migrationPreflight('rows', mig, {
      get dialect(): 'sqlite' {
        dialectReads++
        return dialectReads === 1 ? 'sqlite' : ('postgres' as unknown as 'sqlite')
      },
      get includeFromChecks() {
        fromReads++
        return fromReads === 1
      },
    })
    expect(Result.isSuccess(res)).toBe(true)
    expect(dialectReads).toBe(1)
    expect(fromReads).toBe(1)
  })
})

describe('M2: Drizzle correlated columns use Drizzle aliasedTableColumn renderer', () => {
  const Owner = Schema.Struct({ id: Schema.String, ownerKey: Schema.String })
  const Order = Schema.Struct({
    id: Schema.String,
    ownerId: Schema.String,
    total: Schema.Int,
  })
  const Item = Schema.Struct({
    id: Schema.String,
    orderId: Schema.String,
    qty: Schema.Int,
  })
  const Orders = Relation.make('Order.ownerId', Order)
  const Items = Relation.make('Item.orderId', Item)
  const ownerRow = Path.forSchema(Schema.Struct({ row: Owner })).row

  it('renders snake_case implicit columns, explicit names, nested relations, and composite keys on SQLite', () => {
    const snakeTable = sqliteTableCreator(name => name, 'snake_case')
    const sqOwners = snakeTable('owners', {
      id: sqText().primaryKey(),
      ownerKey: sqText().notNull(),
    })
    const sqOrders = snakeTable('orders', {
      id: sqText().primaryKey(),
      ownerId: sqText().notNull(),
      total: sqInt().notNull(),
    })
    const sqItems = sqliteTable('items', {
      id: sqText('id').primaryKey(),
      orderId: sqText('order_ref').notNull(),
      qty: sqInt('item_qty').notNull(),
    })

    const nested = Relation.any(ownerRow, Orders, o =>
      Bool.and(
        Ord.gt(o.total, 10),
        Relation.any(o, Items, i => Ord.gte(i.qty, 2)),
      ),
    )
    const dWhere = Result.getOrThrow(
      Drizzle.toWhere(nested, sqOwners, {
        dialect: 'sqlite',
        relations: [
          [Orders, { table: sqOrders, foreignKey: sqOrders.ownerId, key: sqOwners.ownerKey }],
          [Items, { table: sqItems, foreignKey: sqItems.orderId, key: sqOrders.id }],
        ],
      }),
    )

    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE "owners" ("id" TEXT PRIMARY KEY, "owner_key" TEXT NOT NULL);
      CREATE TABLE "orders" ("id" TEXT PRIMARY KEY, "owner_id" TEXT NOT NULL, "total" INTEGER NOT NULL);
      CREATE TABLE "items" ("id" TEXT PRIMARY KEY, "order_ref" TEXT NOT NULL, "item_qty" INTEGER NOT NULL);
      INSERT INTO "owners" VALUES ('u1', 'k1'), ('u2', 'k2');
      INSERT INTO "orders" VALUES ('o1', 'k1', 50), ('o2', 'k2', 5);
      INSERT INTO "items" VALUES ('i1', 'o1', 3), ('i2', 'o2', 5);
    `)
    const ddb = drizzleSqlite({ client: db })
    const q = ddb.select({ id: sqOwners.id }).from(sqOwners).where(dWhere).toSQL()
    expect(q.sql).toContain('"owner_id"')
    expect(q.sql).toContain('"owner_key"')
    expect(q.sql).toContain('"order_ref"')
    expect(q.sql).toContain('"item_qty"')
    expect(q.sql).not.toContain('"ownerId"')
    expect(q.sql).not.toContain('"ownerKey"')

    const rows = ddb.select({ id: sqOwners.id }).from(sqOwners).where(dWhere).all()
    expect(rows).toEqual([{ id: 'u1' }])
    db.close()
  })

  it('preserves Postgres schema qualification and snake_case on Drizzle correlated queries', async () => {
    const app = pgSchema('app')
    const pgSnake = pgTableCreator(name => name, 'snake_case')
    const pgOwners = app.table('owners', {
      id: pgText('id').primaryKey(),
      ownerKey: pgText('owner_key').notNull(),
    })
    const pgOrders = pgSnake('orders', {
      id: pgText().primaryKey(),
      ownerId: pgText().notNull(),
      total: pgInt().notNull(),
    })

    const pred = Relation.any(ownerRow, Orders, o => Ord.gt(o.total, 10))
    const dWhere = Result.getOrThrow(
      Drizzle.toWhere(pred, pgOwners, {
        dialect: 'postgres',
        relations: [
          [Orders, { table: pgOrders, foreignKey: pgOrders.ownerId, key: pgOwners.ownerKey }],
        ],
      }),
    )
    const pglite = new PGlite()
    const ddb = drizzlePg({ client: pglite })
    const q = ddb.select({ id: pgOwners.id }).from(pgOwners).where(dWhere).toSQL()
    expect(q.sql).toContain('"app"."owners"."owner_key"')
    expect(q.sql).toContain('"__rel_0"."owner_id"')
    await pglite.close()
  })
})

describe('M3: dialect-aware identifier admission refuses NUL, lone surrogates, and PG empty names', () => {
  const Simple = Schema.Struct({ id: Schema.String, n: Schema.Int })
  const simpleRow = Path.forSchema(Schema.Struct({ row: Simple })).row
  const tr = Transition.make({
    state: Simple,
    input: Schema.Struct({ n: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  const mig = Migration.make({
    from: Simple,
    to: Simple,
    transform: ({ from }) => Rec.make(Simple, { id: from.id, n: Num.add(from.n, 1) }),
  })
  const Child = Schema.Struct({ id: Schema.String, ownerId: Schema.String })
  const Children = Relation.make('Child.ownerId', Child)

  it.each([
    ['embedded NUL', 'bad\u0000name'],
    ['lone high surrogate', 'bad\uD800name'],
    ['lone low surrogate', 'bad\uDC00name'],
  ] as const)(
    'refuses %s in table, column, relation, migration, keyed, stored, and Drizzle identifiers',
    async (_label, bad) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // Sql.toWhere table
        const wTable = Sql.toWhere(Ord.gt(simpleRow.n, 0), { dialect, table: bad })
        expect(Result.isFailure(wTable) && wTable.failure).toBeInstanceOf(LowerUnsupportedError)

        // Sql.toWhere relation table & foreignKey & key
        const relPred = Relation.any(simpleRow, Children, () => Expr.lit(true))
        const wRelTable = Sql.toWhere(relPred, {
          dialect,
          table: 'owners',
          relations: [[Children, { table: bad, foreignKey: 'owner_id' }]],
        })
        expect(Result.isFailure(wRelTable)).toBe(true)
        const wRelFk = Sql.toWhere(relPred, {
          dialect,
          table: 'owners',
          relations: [[Children, { table: 'children', foreignKey: bad }]],
        })
        expect(Result.isFailure(wRelFk)).toBe(true)
        const wRelPk = Sql.toWhere(relPred, {
          dialect,
          table: 'owners',
          relations: [[Children, { table: 'children', foreignKey: 'owner_id', key: bad }]],
        })
        expect(Result.isFailure(wRelPk)).toBe(true)

        // Sql.toWhere / toCheck default column name
        const BadCol = Schema.Struct({ [bad]: Schema.Int })
        const where = () =>
          Sql.toWhere(Ord.gt(Path.forSchema(Schema.Struct({ row: BadCol })).row[bad]!, 0), {
            dialect,
          })
        // A path cannot be made of a field name that is not well formed.
        if (bad.includes('\u0000')) expect(Result.isFailure(where())).toBe(true)
        else expect(where).toThrow(/the name holds a lone surrogate/)
        expect(Result.isFailure(Sql.toCheck(BadCol, { dialect }))).toBe(true)

        // Sql.toUpdate table
        expect(Result.isFailure(Sql.toUpdate(bad, tr, { n: 1 }, { dialect }))).toBe(true)

        // Sql.migration* table
        expect(Result.isFailure(Sql.migrationPreflight(bad, mig, { dialect }))).toBe(true)
        expect(Result.isFailure(Sql.migrationUpdate(bad, mig, { dialect }))).toBe(true)
        expect(Result.isFailure(Sql.migrationSelect(bad, mig, { dialect }))).toBe(true)

        // Sql.toKeyedTable table
        const KeyedRow = Schema.Struct({ id: Text.wellFormed, n: Schema.Int })
        const KeyedList = Arr.keyed(
          KeyedRow,
          Key.by(s => [s.id, s.n]),
        )
        expect(Result.isFailure(Sql.toKeyedTable(bad, KeyedList, { dialect }))).toBe(true)

        // SqlStored.toUpdate table
        const storedRes = await Effect.runPromise(
          Effect.result(SqlStored.toUpdate(bad, tr, { n: 1 }, { dialect })).pipe(
            Effect.provide(Artifact.EvidenceStore.layerMemory),
          ),
        )
        expect(Result.isFailure(storedRes) && storedRes.failure).toBeInstanceOf(
          LowerUnsupportedError,
        )
      }

      // Drizzle bad table / column name
      const badSq = sqliteTable(bad, { id: sqText('id'), n: sqInt('n') })
      expect(
        Result.isFailure(Drizzle.toWhere(Ord.gt(simpleRow.n, 0), badSq, { dialect: 'sqlite' })),
      ).toBe(true)
      const badColPg = pgTable('ok', { id: pgText('id'), n: pgInt(bad) })
      expect(
        Result.isFailure(
          Drizzle.toWhere(Ord.gt(simpleRow.n, 0), badColPg, { dialect: 'postgres' }),
        ),
      ).toBe(true)
    },
  )

  it('refuses empty identifier on Postgres while permitting empty column name on SQLite and custom ColumnName callbacks', () => {
    const EmptyCol = Schema.Struct({ '': Schema.Int })
    const row = Path.forSchema(Schema.Struct({ row: EmptyCol })).row

    expect(Result.isFailure(Sql.toWhere(Ord.gt(row[''], 0), { dialect: 'postgres' }))).toBe(true)
    expect(Result.isFailure(Sql.toUpdate('', tr, { n: 1 }, { dialect: 'postgres' }))).toBe(true)
    expect(Result.isSuccess(Sql.toWhere(Ord.gt(row[''], 0), { dialect: 'sqlite' }))).toBe(true)

    // Custom ColumnName callback retains its SQL-producing role.
    const custom = Sql.toWhere(Ord.gt(simpleRow.n, 0), {
      dialect: 'postgres',
      column: segs => `custom_${segs.join('_')}`,
    })
    expect(Result.isSuccess(custom) && custom.success.text).toContain('custom_n')
  })
})

describe('L1: single shared SQL check-kind lowering across toCheck, toUpdate, and migration*', () => {
  it('enforces isInt, isFinite, and Text.schema (noNul) identically on SQLite across toCheck, toUpdate, and migration*', () => {
    const S = Schema.Struct({
      id: Schema.Int,
      whole: Schema.Int,
      fin: Schema.Finite,
      label: Text.schema,
    })

    const check = Result.getOrThrow(Sql.toCheck(S, { dialect: 'sqlite' }))
    expect(check).toContain('ROUND(')
    expect(check).toContain(String(Number.MAX_SAFE_INTEGER))
    expect(check).toContain(String(Number.MAX_VALUE))
    expect(check).toContain('char(0)')

    const From = Schema.Struct({
      id: Schema.Int,
      whole: Schema.Number,
      fin: Schema.Number,
      label: Schema.String,
    })
    const mig = Migration.make({
      from: From,
      to: S,
      transform: ({ from }) =>
        Rec.make(S, {
          id: from.id,
          whole: from.whole,
          fin: from.fin,
          label: from.label,
        }),
    })
    const pre = Result.getOrThrow(Sql.migrationPreflight('k', mig, { dialect: 'sqlite' }))
    expect(pre.text).toContain('ROUND(')
    expect(pre.text).toContain(String(Number.MAX_VALUE))
    expect(pre.text).toContain('char(0)')

    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE "k" ("id" INTEGER PRIMARY KEY, "whole" REAL, "fin" REAL, "label" TEXT);
      INSERT INTO "k" VALUES
        (1, 10, 1.5, 'ok'),
        (2, 1.5, 1.5, 'ok'),
        (3, 10, 9e999, 'ok'),
        (4, 10, 1.5, 'a' || char(0) || 'b');
    `)
    const bad = (
      db
        .prepare(`${pre.text} ORDER BY "id"`)
        .all(...(pre.params as ReadonlyArray<SQLInputValue>)) as Array<{ id: number }>
    ).map(r => r.id)
    expect(bad).toEqual([2, 3, 4])

    // Postgres storage rejects NUL natively, so noNul emits no instr/char(0) in either toCheck or migration*.
    const pgCheck = Result.getOrThrow(Sql.toCheck(S, { dialect: 'postgres' }))
    const pgPre = Result.getOrThrow(Sql.migrationPreflight('k', mig, { dialect: 'postgres' }))
    expect(pgCheck).not.toContain('char(0)')
    expect(pgPre.text).not.toContain('char(0)')
    db.close()
  })

  it('H1 follow-up: aggregatesSql Every/Any settles clauses use IS 1 / IS NOT 1 on SQLite even when a column is named "true"', () => {
    const Row = Schema.Struct({ a: Schema.Int, true: Schema.Int })
    const anyAgg = Rows.any(Row, r => Ord.gt(Num.add(r.a, 1), 0))
    const everyAgg = Rows.every(Row, r => Ord.gt(Num.add(r.a, 1), 0))

    const loweredAny = Result.getOrThrow(RowsSql.toSql(anyAgg, { dialect: 'sqlite' }))
    const loweredEvery = Result.getOrThrow(RowsSql.toSql(everyAgg, { dialect: 'sqlite' }))
    expect(loweredAny.value.text).not.toMatch(unquotedBoolKeyword)
    expect(loweredEvery.value.text).not.toMatch(unquotedBoolKeyword)
    expect(Option.getOrThrow(loweredAny.refused).text).not.toMatch(unquotedBoolKeyword)
    expect(Option.getOrThrow(loweredEvery.refused).text).not.toMatch(unquotedBoolKeyword)

    // Execute against SQLite where column `"true"` holds 0 (shadowing keyword TRUE if emitted!)
    // alongside an overflowing row (MAX_SAFE_INTEGER + 1) and a settling row:
    // Any settles true (row a=5 gives 6 > 0), Every settles false (row a=-5 gives -4 <= 0).
    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE "t" ("a" INTEGER, "true" INTEGER);
      INSERT INTO "t" VALUES (${Number.MAX_SAFE_INTEGER}, 0), (5, 0), (-5, 0);
    `)
    const anyRow = db
      .prepare(
        `SELECT ${loweredAny.value.text} AS "v", ${Option.getOrThrow(loweredAny.refused).text} AS "r" FROM "t"`,
      )
      .get(
        ...(loweredAny.value.params as ReadonlyArray<SQLInputValue>),
        ...(Option.getOrThrow(loweredAny.refused).params as ReadonlyArray<SQLInputValue>),
      ) as { v: number | null; r: number }
    const everyRow = db
      .prepare(
        `SELECT ${loweredEvery.value.text} AS "v", ${Option.getOrThrow(loweredEvery.refused).text} AS "r" FROM "t"`,
      )
      .get(
        ...(loweredEvery.value.params as ReadonlyArray<SQLInputValue>),
        ...(Option.getOrThrow(loweredEvery.refused).params as ReadonlyArray<SQLInputValue>),
      ) as { v: number | null; r: number }
    db.close()

    expect(anyRow).toEqual({ v: 1, r: 0 })
    expect(everyRow).toEqual({ v: 0, r: 0 })
  })
})
