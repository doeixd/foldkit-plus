/**
 * The SQL `UPDATE` doors lower a transition with supplied values (#871, item
 * 69 row D9): each statement writes the row `Transition.step` writes for the
 * same input and supplied values, and supplied values their Schema refuses
 * are `Refused`, as `Transition.step` refuses them. The migration doors take
 * a migration's supplied values the same way.
 */
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { eq } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Num, Ord, Rec, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Migration from '@doeixd/metakit/migration'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'

const Doc = Schema.Struct({ id: Schema.String, n: Schema.Int, at: Schema.Int })
const start = { id: 'd1', n: 1, at: 0 }

/** Writes `supplied.now` and guards on it, so the supplied value reaches both the write and the guard. */
const Stamp = Transition.make({
  state: Doc,
  input: Schema.Struct({ delta: Schema.Int }),
  supplied: { now: Schema.Int },
  when: ({ state, supplied }) => Ord.gt(supplied.now, state.at),
  apply: ({ state, input, supplied }) => [
    Transition.set(state.n, Num.add(state.n, input.delta)),
    Transition.set(state.at, supplied.now),
  ],
})

const docs = sqliteTable('docs', {
  id: text('id').primaryKey(),
  n: integer('n'),
  at: integer('at'),
})

const fresh = () => {
  const db = new DatabaseSync(':memory:')
  db.exec(
    'CREATE TABLE "docs" ("id" TEXT PRIMARY KEY, "n" INTEGER NOT NULL, "at" INTEGER NOT NULL)',
  )
  db.prepare('INSERT INTO "docs" VALUES (?, ?, ?)').run(start.id, start.n, start.at)
  return db
}
const rowOf = (db: DatabaseSync) => db.prepare('SELECT "id", "n", "at" FROM "docs"').get()
const runStored = <A, E>(effect: Effect.Effect<A, E, Artifact.EvidenceStore>) =>
  Effect.runPromise(effect.pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)))

const whyRefused = (result: Result.Result<unknown, unknown>) =>
  Result.isFailure(result) && result.failure instanceof Transition.Refused
    ? result.failure.why._tag
    : 'not refused'

const expected = (now: number) =>
  Result.getOrThrow(Transition.step(Stamp, start, { delta: 2 }, { now })).state

describe('the UPDATE doors take a transition with supplied values', () => {
  it.each([5, -1])('Sql.toUpdate writes what Transition.step writes (now = %d)', now => {
    const db = fresh()
    const sql = Result.getOrThrow(
      Sql.toUpdate('docs', Stamp, { delta: 2 }, { dialect: 'sqlite', supplied: { now } }),
    )
    db.prepare(sql.text).run(...sql.params)
    const stepped = Transition.step(Stamp, start, { delta: 2 }, { now })
    expect(rowOf(db)).toEqual(Result.isSuccess(stepped) ? expected(now) : start)
  })

  it.each([5, -1])('Drizzle.toUpdate writes what Transition.step writes (now = %d)', now => {
    const sqlite = new DatabaseSync(':memory:')
    sqlite.exec(
      'CREATE TABLE "docs" ("id" TEXT PRIMARY KEY, "n" INTEGER NOT NULL, "at" INTEGER NOT NULL)',
    )
    const db = drizzle({ client: sqlite })
    db.insert(docs).values(start).run()
    const update = Result.getOrThrow(
      Drizzle.toUpdate(Stamp, { delta: 2 }, docs, { dialect: 'sqlite', supplied: { now } }),
    )
    db.update(docs).set(update.set).where(update.where).run()
    const stepped = Transition.step(Stamp, start, { delta: 2 }, { now })
    expect(db.select().from(docs).where(eq(docs.id, start.id)).get()).toEqual(
      Result.isSuccess(stepped) ? expected(now) : start,
    )
  })

  it('SqlStored.toUpdate binds the supplied values per call into one kept statement', async () => {
    const [first, second] = await runStored(
      Effect.all([
        SqlStored.toUpdate(
          'docs',
          Stamp,
          { delta: 2 },
          { dialect: 'sqlite', supplied: { now: 5 } },
        ),
        SqlStored.toUpdate(
          'docs',
          Stamp,
          { delta: 2 },
          { dialect: 'sqlite', supplied: { now: 7 } },
        ),
      ]),
    )
    expect([first.reused, second.reused]).toEqual([false, true])
    expect(second.sql.text).toBe(first.sql.text)
    const db = fresh()
    db.prepare(second.sql.text).run(...second.sql.params)
    expect(rowOf(db)).toEqual(expected(7))
  })

  it('declines a supplied value that holds a symbol, which no column holds', () => {
    const Tag = Transition.make({
      state: Doc,
      input: Schema.Struct({}),
      supplied: { x: Schema.Any },
      when: ({ state, supplied }) => Eq.is(state.n, supplied.x),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    const sql = Sql.toUpdate('docs', Tag, {}, { supplied: { x: Symbol('boom') } })
    expect(Result.isFailure(sql) && sql.failure._tag).toBe('LowerUnsupportedError')
  })

  it('refuses supplied values their Schema refuses, as Transition.step does', async () => {
    const supplied = { now: 1.5 }
    const stepped = Transition.step(Stamp, start, { delta: 2 }, supplied)
    const sql = Sql.toUpdate('docs', Stamp, { delta: 2 }, { supplied })
    const drizzled = Drizzle.toUpdate(Stamp, { delta: 2 }, docs, { supplied })
    const stored = await runStored(
      Effect.result(SqlStored.toUpdate('docs', Stamp, { delta: 2 }, { supplied })),
    )
    expect([stepped, sql, drizzled, stored].map(whyRefused)).toEqual([
      'Supplied',
      'Supplied',
      'Supplied',
      'Supplied',
    ])
  })
})

describe('the migration doors take a migration with supplied values', () => {
  const Restamp = Migration.make({
    from: Doc,
    to: Doc,
    supplied: { now: Schema.Int },
    transform: ({ from, supplied }) => Rec.make(Doc, { id: from.id, n: from.n, at: supplied.now }),
  })

  it('Sql.migrationUpdate writes what Migration.run gives', () => {
    const db = fresh()
    const sql = Result.getOrThrow(
      Sql.migrationUpdate('docs', Restamp, { dialect: 'sqlite', supplied: { now: 9 } }),
    )
    db.prepare(sql.text).run(...sql.params)
    expect(rowOf(db)).toEqual(Result.getOrThrow(Migration.run(Restamp, start, { now: 9 })))
  })

  it('refuses supplied values their Schema refuses', () => {
    const sql = Sql.migrationUpdate('docs', Restamp, { supplied: { now: 1.5 } })
    expect(Result.isFailure(sql) && sql.failure._tag).toBe('LowerUnsupportedError')
  })
})
