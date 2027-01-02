// @vitest-environment node
/**
 * A Drizzle source answers a read of several ids in the order asked, not the
 * order its rows are held in: an update moves a row on Postgres.
 * `pnpm mutate packages/remote-drizzle/test/readOrder.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Entity } from 'foldkit-entity'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { bind, databaseLayer, source } from '../src/index.js'
import { postgres } from '../src/pg.js'

postgres()

const Note = Entity.define('Note', Schema.Struct({ id: Schema.String, title: Schema.String }))
const setup = [
  'create table notes (id text primary key, title text not null)',
  "insert into notes values ('a', 'A'), ('b', 'B'), ('c', 'C')",
  "update notes set title = 'moved' where id = 'a'",
]
const lite = new DatabaseSync(':memory:')
let pg: PGlite
beforeAll(async () => {
  pg = new PGlite()
  for (const statement of setup) {
    lite.exec(statement)
    await pg.exec(statement)
  }
}, 60_000)
afterAll(() => pg.close())

const stores = {
  SQLite: () => ({
    table: sqliteTable('notes', { id: text('id').primaryKey(), title: text('title').notNull() }),
    layer: databaseLayer(drizzle({ client: lite })),
  }),
  Postgres: () => ({
    table: pgTable('notes', { id: pgText('id').primaryKey(), title: pgText('title').notNull() }),
    layer: databaseLayer(drizzlePg({ client: pg })),
  }),
}

it.each(['SQLite', 'Postgres'] as const)(
  'a read of several ids answers in the order asked, on %s',
  async store => {
    const { table, layer } = stores[store]()
    const records = await Effect.runPromise(
      source<undefined>(bind({ Note }, { Note: { table } }).Note)
        .read({ ids: ['c', 'a', 'gone', 'b'], fields: ['title'], principal: undefined })
        .pipe(Effect.provide(layer)),
    )
    expect(records.map(({ id }) => id)).toEqual(['c', 'a', 'b'])
  },
)
