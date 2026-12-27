// @vitest-environment node
/**
 * A page ordered by a JSON column holds every row once, read a row at a time
 * either way: the rows of a JSON null stand among the rows of SQL's null, where
 * the order puts them. A driver gives null for both, so a cursor at one asked
 * for SQL's null alone, and passed over rows or gave the same ones for ever.
 * `pnpm mutate packages/remote-drizzle/test/jsonPages.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import * as lite from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Entity } from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseLayer, entity, query } from '../src/index.js'
import { postgres } from '../src/pg.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const Listed = Query.make('Listed', {
  Input: Schema.Struct({}),
  Result: Query.connection(Entity.define('Item', Schema.Struct({ id: Schema.String }))),
})

/** What is stored, by id; the ids of nothing are mixed among the others and the two nothings with each other. */
const stored = {
  a: null,
  b: 'null',
  c: '1',
  d: null,
  e: '"zz"',
  f: 'null',
  g: '{"a":null}',
  h: '"null"',
  i: '[null]',
  j: '1',
}
const nothing = ['a', 'b', 'd', 'f']
const quoted = (value: string | null) => (value === null ? 'null' : `'${value}'`)

const client = startPglite(PGlite)
const lone = new DatabaseSync(':memory:')
afterAll(async () => {
  await client.close()
  lone.close()
})

const onPostgres = (v: pg.PgColumnBuilder) => ({
  table: pg.pgTable('items', { id: pg.text('id').primaryKey(), v }),
  exec: async (statement: string) => void (await client.exec(statement)),
  layer: () => databaseLayer(drizzlePg({ client })),
})
const onSqlite = (v: lite.SQLiteColumnBuilder) => ({
  table: lite.sqliteTable('items', { id: lite.text('id').primaryKey(), v }),
  exec: async (statement: string) => lone.exec(statement),
  layer: () => databaseLayer(drizzle({ client: lone })),
})
const columns = [
  { name: 'jsonb', type: 'jsonb', kept: false, ...onPostgres(pg.jsonb('v')) },
  { name: 'jsonb not null', type: 'jsonb', kept: true, ...onPostgres(pg.jsonb('v').notNull()) },
  { name: 'SQLite text', type: 'text', kept: false, ...onSqlite(lite.text('v', { mode: 'json' })) },
  {
    name: 'SQLite text not null',
    type: 'text',
    kept: true,
    ...onSqlite(lite.text('v', { mode: 'json' }).notNull()),
  },
  { name: 'SQLite blob', type: 'blob', kept: false, ...onSqlite(lite.blob('v', { mode: 'json' })) },
]
const orders = (['asc', 'desc'] as const).flatMap(direction =>
  ([undefined, 'first', 'last'] as const).map(nulls => ({ direction, nulls })),
)

describe.each(columns)('$name', ({ type, kept, table, exec, layer }) => {
  // A column declared not null holds nothing as JSON's null alone.
  const rows = Object.entries(stored).filter(([, value]) => !kept || value !== null)
  const empty = nothing.filter(id => rows.some(([held]) => held === id))
  beforeAll(async () => {
    await exec('drop table if exists items')
    await exec(`create table items (id text primary key, v ${type}${kept ? ' not null' : ''})`)
    for (const [id, value] of rows)
      await exec(`insert into items values ('${id}', cast(${quoted(value)} as ${type}))`)
  })

  it.each(orders)('is paged whole, $direction, nulls $nulls', async ({ direction, nulls }) => {
    const source = query(Listed, {
      entity: entity('Item', table),
      orderBy: [
        { key: table.v, direction, nulls },
        { key: table.id, direction: 'asc' },
      ],
    })
    const page = (window: object) =>
      Effect.runPromise(
        source.run({ input: {}, principal: null, window }).pipe(Effect.provide(layer())),
      )
    const whole = (await page({ first: 50 })).edges.map(edge => edge.id)
    expect([...whole].sort()).toEqual(rows.map(([id]) => id))
    const last = (nulls ?? (direction === 'asc' ? 'last' : 'first')) === 'last'
    expect(last ? whole.slice(-empty.length) : whole.slice(0, empty.length)).toEqual(empty)

    /** Every id a row at a time, and one page more than there are rows. */
    const walked = async (size: 'first' | 'last', from: 'after' | 'before') => {
      const seen: Array<string> = []
      let window: object = { [size]: 1 }
      for (let turn = 0; turn <= rows.length; turn++) {
        const { edges, start, end } = await page(window)
        seen.push(...edges.map(edge => edge.id))
        const edge = size === 'first' ? end : start
        if (edge._tag !== 'Cursor') break
        window = { [size]: 1, [from]: edge.cursor }
      }
      return seen
    }
    expect(await walked('first', 'after')).toEqual(whole)
    expect(await walked('last', 'before')).toEqual([...whole].reverse())
  })
})
