// @vitest-environment node
/**
 * A rule comparing an integer column with a principal's number means one thing
 * at every door a guard has into SQL: a write's own rule and a delete's, each
 * over a path the statement judges, and the rules of the rows a delete takes
 * with it or unlinks. A fraction, or a number past the safe range, has an
 * answer; one no database holds (NaN, an infinity) is refused as a rule that
 * fails, never as an error. The read filter is `step9Differential.test.ts`'s.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer as pgInteger, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema, type Layer } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { bind, databaseLayer, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'

postgres()

const id = Schema.String
const level = Schema.Int
const Bare = {
  Zone: Entity.define('Zone', Schema.Struct({ id, level })),
  Shelf: Entity.define('Shelf', Schema.Struct({ id, title: Schema.String })),
  Item: Entity.define('Item', Schema.Struct({ id, level })),
  Tag: Entity.define('Tag', Schema.Struct({ id, level })),
}
const Related = Entity.relate(Bare, {
  Zone: {},
  Shelf: { zone: Relation.one(Bare.Zone) },
  Item: { shelf: Relation.one(Bare.Shelf, { onDelete: 'cascade' }) },
  Tag: { shelf: Relation.one(Bare.Shelf, { optional: true, onDelete: 'setNull' }) },
})
const Asker = Schema.Struct({ id, clearance: Schema.Number })
type Asker = typeof Asker.Type
const G = Guards.declare(
  'Shelves',
  Asker,
  guard => ({
    inZone: guard.row(Related.Shelf, p =>
      Expr.lte(Expr.path(Related.Shelf.relations.zone, Related.Zone.fields.level), p.clearance),
    ),
    item: guard.row(Related.Item, p => Expr.lte(Related.Item.fields.level, p.clearance)),
    tag: guard.row(Related.Tag, p => Expr.lte(Related.Tag.fields.level, p.clearance)),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Shelf = Related.Shelf.pipe(
  Guards.attach(G, { row: { Update: [G.inZone], Delete: [G.inZone] } }),
)
const Item = Related.Item.pipe(Guards.attach(G, { row: { Delete: [G.item] } }))
const Tag = Related.Tag.pipe(Guards.attach(G, { row: { Update: [G.tag] } }))
const Policy = GuardPolicy.implement(G, {})

const Retitle = Mutation.write(
  'Retitle',
  Write.update(Entity.input(Shelf, Schema.Struct({ id, title: Schema.String })), { id: 'id' }),
)
const Drop = Mutation.write(
  'Drop',
  Write.delete(Entity.input(Shelf, Schema.Struct({ id })), { id: 'id' }),
)

const lite = (() => {
  const zones = sqliteTable('zones', {
    id: text('id').primaryKey(),
    level: integer('level').notNull(),
  })
  const shelves = sqliteTable('shelves', {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    zone: text('zone').notNull(),
  })
  const items = sqliteTable('items', {
    id: text('id').primaryKey(),
    level: integer('level').notNull(),
    shelf: text('shelf').notNull(),
  })
  const tags = sqliteTable('tags', {
    id: text('id').primaryKey(),
    level: integer('level').notNull(),
    shelf: text('shelf'),
  })
  return { zones, shelves, items, tags }
})()
const pg = (() => {
  const zones = pgTable('zones', {
    id: pgText('id').primaryKey(),
    level: pgInteger('level').notNull(),
  })
  const shelves = pgTable('shelves', {
    id: pgText('id').primaryKey(),
    title: pgText('title').notNull(),
    zone: pgText('zone').notNull(),
  })
  const items = pgTable('items', {
    id: pgText('id').primaryKey(),
    level: pgInteger('level').notNull(),
    shelf: pgText('shelf').notNull(),
  })
  const tags = pgTable('tags', {
    id: pgText('id').primaryKey(),
    level: pgInteger('level').notNull(),
    shelf: pgText('shelf'),
  })
  return { zones, shelves, items, tags }
})()
const serverOn = (tables: typeof lite | typeof pg) => {
  const { zones, shelves, items, tags } = tables
  const Db = bind(
    { Zone: Related.Zone, Shelf, Item, Tag },
    {
      Zone: { table: zones },
      Shelf: {
        table: shelves,
        visible: GuardDrizzle.visible(Policy, [Shelf]).Shelf,
        relations: { zone: { field: shelves.zone } },
      },
      Item: { table: items, relations: { shelf: { field: items.shelf } } },
      Tag: { table: tags, relations: { shelf: { field: tags.shelf } } },
    },
  )
  const guarded = GuardServer.writer(
    Shelf,
    Policy,
    writer(Db.Shelf, tables === pg ? { isolation: 'serializable' } : {}),
    { children: [Item, Tag] },
  )
  return RemoteServer.make<Option.Option<Asker>, DrizzleDatabase>({
    entities: [],
    mutations: [RemoteServer.write(Retitle, guarded), RemoteServer.write(Drop, guarded)],
  })
}

const SCHEMA = [
  'create table zones (id text primary key, level integer not null)',
  'create table shelves (id text primary key, title text not null, zone text not null)',
  'create table items (id text primary key, level integer not null, shelf text not null)',
  'create table tags (id text primary key, level integer not null, shelf text)',
  "insert into zones values ('two', 2), ('three', 3)",
  "insert into shelves values ('near', '', 'two'), ('far', '', 'three'), ('full', '', 'two'), ('item', '', 'two'), ('tag', '', 'two')",
  "insert into items values ('i1', 2, 'full'), ('i2', 3, 'item')",
  "insert into tags values ('t1', 2, 'full'), ('t2', 3, 'tag')",
]

let client: PGlite
beforeAll(async () => {
  client = await PGlite.create()
  await client.exec("set default_transaction_isolation to 'serializable'")
}, 60_000)
afterAll(() => client.close())

interface Backend {
  readonly tables: typeof lite | typeof pg
  readonly layer: Layer.Layer<DrizzleDatabase>
}
const backends: ReadonlyArray<readonly [string, () => Promise<Backend>]> = [
  [
    'SQLite',
    async () => {
      const sqlite = new DatabaseSync(':memory:')
      for (const statement of SCHEMA) sqlite.exec(statement)
      return { tables: lite, layer: databaseLayer(drizzle({ client: sqlite })) }
    },
  ],
  [
    'Postgres',
    async () => {
      await client.exec('drop table if exists zones, shelves, items, tags')
      for (const statement of SCHEMA) await client.exec(statement)
      return { tables: pg, layer: databaseLayer(drizzlePg({ client })) }
    },
  ],
]

/** What each write is answered, each asked over rows as they were seeded. */
const writes = {
  'its own rule, holding': ['Retitle', { id: 'near', title: 'New' }],
  'its own rule, failing': ['Retitle', { id: 'far', title: 'New' }],
  'a delete’s own rule, failing': ['Drop', { id: 'far' }],
  'every rule of a delete, holding': ['Drop', { id: 'full' }],
  'a taken row’s rule, failing': ['Drop', { id: 'item' }],
  'an unlinked row’s rule, failing': ['Drop', { id: 'tag' }],
} as const
const atHalf = {
  'its own rule, holding': 'Success',
  'its own rule, failing': 'Forbidden',
  'a delete’s own rule, failing': 'Forbidden',
  'every rule of a delete, holding': 'Success',
  'a taken row’s rule, failing': 'Forbidden',
  'an unlinked row’s rule, failing': 'Forbidden',
}
const each = (answer: string) => Object.fromEntries(Object.keys(writes).map(name => [name, answer]))

describe.each(backends)(
  'a rule over an integer column and the asker’s number, on %s',
  (_, open) => {
    it.each([
      { clearance: 2.5, answers: atHalf },
      { clearance: 2 ** 60, answers: each('Success') },
      { clearance: Number.NaN, answers: each('Forbidden') },
      { clearance: Infinity, answers: each('Forbidden') },
      { clearance: -Infinity, answers: each('Forbidden') },
    ])('at $clearance, is one answer for every write', async ({ clearance, answers }) => {
      const answered: Record<string, string> = {}
      for (const [name, [mutation, input]] of Object.entries(writes)) {
        const { tables, layer } = await open()
        answered[name] = await Effect.runPromise(
          RemoteServer.handlers(serverOn(tables), Option.some({ id: 'ada', clearance }))
            .FoldkitRemoteMutate({ requestId: name, mutation, input })
            .pipe(
              Effect.match({ onSuccess: () => 'Success', onFailure: ({ _tag }) => _tag }),
              Effect.provide(layer),
            ),
        )
      }
      expect(answered).toEqual(answers)
    })
  },
)
