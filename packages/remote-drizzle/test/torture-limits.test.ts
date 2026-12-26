/**
 * A read of as many ids as a server lets one request name (1,000 of an Entity)
 * is answered on every store. D1 binds 100 parameters in a statement, where
 * SQLite binds 32,766 and Postgres 65,535. A MetaKit term over a long list is
 * answered there too, or refused by name before the database is asked.
 */
import { DatabaseSync } from 'node:sqlite'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Eq, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import { Effect, Result, Schema, type Layer } from 'effect'
import { Entity, Relation } from 'foldkit-entity'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, source, type DrizzleDatabase } from '../src/index.js'

const Data = (() => {
  const Task = Entity.define('Task', Schema.Struct({ id: Schema.String }))
  const Owner = Entity.define('Owner', Schema.Struct({ id: Schema.String }))
  return Entity.relate(
    { Task, Owner },
    { Task: { owner: Relation.one(Owner) }, Owner: { tasks: Relation.many(Task) } },
  )
})()
const owners = sqliteTable('owners', { id: text('id').primaryKey() })
const tasks = sqliteTable('tasks', {
  id: text('id').primaryKey(),
  owner: text('owner').notNull(),
})
const Db = bind(Data, {
  Task: { table: tasks, relations: { owner: { field: tasks.owner } } },
  Owner: { table: owners, relations: { tasks: { foreignKey: tasks.owner } } },
})
const create = [
  'create table owners (id text primary key)',
  'create table tasks (id text primary key, owner text not null)',
]
const ids = Array.from({ length: 1000 }, (_, at) => `o${at}`)
const fill = [
  "with recursive n(i) as (select 0 union all select i + 1 from n where i < 999) insert into owners select 'o' || i from n",
  "insert into tasks select 't' || id, id from owners",
]

let miniflare: Miniflare
beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['DB'],
    host: '127.0.0.1',
    port: 0,
  })
  const d1 = await miniflare.getD1Database('DB')
  await d1.batch([...create, ...fill].map(statement => d1.prepare(statement)))
}, 60_000)
afterAll(() => miniflare.dispose())

const read = (
  layer: Layer.Layer<DrizzleDatabase>,
  size: number,
  fields: ReadonlyArray<'id' | 'tasks'>,
) =>
  Effect.runPromise(
    source<undefined>(Db.Owner)
      .read({ ids: ids.slice(0, size), fields, principal: undefined })
      .pipe(
        Effect.map(rows => rows.length),
        Effect.provide(layer),
      ),
  )
const overD1 = async () => databaseLayer(drizzleD1(await miniflare.getD1Database('DB')))

const sizes = [
  [1, ['id', 'tasks']],
  [99, ['id', 'tasks']],
  [100, ['id']],
] as const
const wide = [
  [100, ['id', 'tasks']],
  [101, ['id']],
  [1000, ['id', 'tasks']],
] as const

describe('SQLite', () => {
  it.each([...sizes, ...wide])('%i ids, %j', async (size, fields) => {
    const database = new DatabaseSync(':memory:')
    for (const statement of [...create, ...fill]) database.exec(statement)
    expect(await read(databaseLayer(drizzle({ client: database })), size, fields)).toBe(size)
  })
})

describe('D1', () => {
  it.each(sizes)('%i ids, %j', async (size, fields) => {
    expect(await read(await overD1(), size, fields)).toBe(size)
  })

  // Open fault W8, reported to the owner of packages/remote-drizzle: "too many SQL variables".
  it.fails.each(wide)('%i ids, %j', async (size, fields) => {
    expect(await read(await overD1(), size, fields)).toBe(size)
  })
})

describe('MetaKit on D1', () => {
  const { row } = Path.forEnv({ row: Schema.Struct({ id: Schema.String }) })
  /** How many owners the list names, or `refused` where the lowering says so. */
  const named = async (size: number) => {
    const lowered = Sql.toWhere(Eq.in(row.id, ids.slice(0, size)), { dialect: 'sqlite' })
    if (Result.isFailure(lowered)) return 'refused'
    const { text: where, params } = lowered.success
    const d1 = await miniflare.getD1Database('DB')
    const { results } = await d1
      .prepare(`select id from owners where ${where}`)
      .bind(...params)
      .all()
    return results.length
  }

  it('a list of 100 is answered', async () => {
    expect(await named(100)).toBe(100)
  })

  // Open fault ST-4, reported to the owner of packages/metakit/src/sql*.ts: "too many SQL variables".
  it.fails.each([101, 1000])('a list of %i is answered or refused by name', async size => {
    expect([size, 'refused']).toContain(await named(size))
  })
})
