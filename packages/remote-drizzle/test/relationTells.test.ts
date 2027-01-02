// @vitest-environment node
/**
 * What a binding's own order for a relation tells of its rows: its source says
 * it, so a server refuses what nothing serves and shows no such list to who may
 * not read what orders it.
 * `pnpm mutate packages/remote-drizzle/test/relationTells.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { sql, type AnyColumn } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Entity, Relation } from 'foldkit-entity'
import { REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { bind, databaseLayer, source, type OrderTerm } from '../src/index.js'

const Bare = {
  Part: Entity.define('Part', Schema.Struct({ id: Schema.String, cost: Schema.Int })),
  Maker: Entity.define('Maker', Schema.Struct({ id: Schema.String, name: Schema.String })),
  Client: Entity.define('Client', Schema.Struct({ id: Schema.String })),
}
const Domain = Entity.relate(Bare, {
  Part: {},
  Client: {},
  Maker: {
    made: Relation.many(Bare.Part),
    sold: Relation.many(Bare.Part),
    clients: Relation.many(Bare.Client),
    first: Relation.one(Bare.Part, { optional: true }),
  },
})
const { Part } = Domain

const makers = sqliteTable('makers', { id: text('id').primaryKey(), name: text('name').notNull() })
const parts = sqliteTable('parts', {
  id: text('id').primaryKey(),
  cost: integer('cost').notNull(),
  // No field is bound to it.
  margin: integer('margin').notNull(),
  maker: text('maker').notNull(),
})
const clients = sqliteTable('clients', {
  id: text('id').primaryKey(),
  since: integer('since').notNull(),
  maker: text('maker').notNull(),
})
const sales = sqliteTable(
  'sales',
  { maker: text('maker').notNull(), part: text('part').notNull(), at: integer('at').notNull() },
  table => [primaryKey({ columns: [table.maker, table.part] })],
)

const bound = (
  made: ReadonlyArray<OrderTerm>,
  sold: ReadonlyArray<OrderTerm> = [],
  known: ReadonlyArray<OrderTerm> = [],
) =>
  bind(Domain, {
    Part: { table: parts },
    Client: { table: clients },
    Maker: {
      table: makers,
      relations: {
        made: { foreignKey: parts.maker, orderBy: made },
        sold: {
          through: sales,
          localColumn: sales.maker,
          foreignColumn: sales.part,
          orderBy: sold,
        },
        clients: { foreignKey: clients.maker, orderBy: known },
        // At most one row, so its order places nothing.
        first: {
          foreignKey: parts.maker,
          assumeUnique: true,
        },
      },
    },
  })
const asc = (key: OrderTerm['key']): OrderTerm => ({ key, direction: 'asc' })

describe('the source of a binding', () => {
  it('says each member a relation is ordered by', () => {
    const { Maker } = bound(
      [asc(parts.maker), asc(parts.cost), asc(parts.id)],
      [asc(sales.maker), asc(sales.at), asc(sales.part)],
    )
    const told = [...(source(Maker).asks ?? [])].map(([relation, asked]) => [
      relation,
      asked.map(({ entity, key }) => `${entity}.${key}`),
    ])
    expect(told).toEqual([
      ['made', ['Part.cost']],
      ['sold', ['Part.column "sales.at"']],
    ])
  })

  it('says nothing of an order by the id, or by the parent a list is of', () => {
    const { Maker } = bound([asc(parts.maker), asc(parts.id)], [asc(sales.part)])
    expect(source(Maker).asks).toBeUndefined()
  })

  it('is refused by a server where nothing serves the member, unless it discloses it', () => {
    const make = (Db: ReturnType<typeof bound>, discloses: ReadonlyArray<AnyColumn> = []) =>
      RemoteServer.make({
        entities: [source(Db.Maker, { discloses }), source(Db.Part), source(Db.Client)],
      })
    const byMargin = bound([asc(sql`abs(${parts.margin})`)])
    expect(() => make(byMargin)).toThrow('Maker\'s "made" is ordered by Part.column "margin"')
    expect(() => make(byMargin, [parts.margin])).not.toThrow()
    const bySale = bound([], [asc(sales.at)])
    expect(() => make(bySale)).toThrow('Maker\'s "sold" is ordered by Part.column "sales.at"')
    expect(() => make(bySale, [sales.at])).not.toThrow()
    // Said of the Entity whose list it orders, not of the first the source lists.
    const bySince = bound([], [], [asc(clients.since)])
    expect(() => make(bySince)).toThrow('Maker\'s "clients" is ordered by Client.column "since"')
    expect(() => make(bySince, [clients.since])).not.toThrow()
    expect(() => make(bySale, [parts.margin])).toThrow('which no relation of it is ordered by')
  })
})

describe('a relation ordered by what its reader is not shown', () => {
  const client = new DatabaseSync(':memory:')
  client.exec(`
    create table makers (id text primary key, name text not null);
    create table parts (id text primary key, cost integer not null, margin integer not null, maker text not null);
    insert into makers values ('m1', 'Ada');
    insert into parts values ('a', 3, 1, 'm1'), ('b', 1, 2, 'm1'), ('c', 2, 3, 'm1');`)
  const Db = bound([asc(parts.cost)])
  const read = (who: string, discloses: typeof disclosing | undefined) =>
    RemoteServer.handlers(
      RemoteServer.make({
        entities: [
          source<string>(Db.Maker, { discloses }),
          source<string>(Db.Part, {
            authorize: (who, fields) => fields.filter(field => who === 'buyer' || field !== 'cost'),
          }),
        ],
      }),
      who,
    )
      .FoldkitRemoteRead({
        version: REMOTE_PROTOCOL_VERSION,
        requests: [
          { entity: 'Maker', id: 'm1', fields: ['name', 'made'], windows: { made: { first: 2 } } },
        ],
      })
      .pipe(Effect.provide(databaseLayer(drizzle({ client }))), Effect.runPromise)
  const disclosing = [Part.fields.cost]
  const first = { refs: ['Part:b', 'Part:c'], hasNext: true, hasPrevious: false }

  it('is settled unread for them, and in order for who may read it', async () => {
    const guest = await read('guest', undefined)
    expect(guest.entities[0]?.values).toEqual({ name: 'Ada' })
    expect(guest.settled).toEqual([{ entity: 'Maker', id: 'm1', fields: ['made'] }])
    expect((await read('buyer', undefined)).entities[0]?.values).toEqual({
      name: 'Ada',
      made: first,
    })
  })

  it('is answered where the source discloses it, on a cursor that names a row', async () => {
    const guest = await read('guest', disclosing)
    expect(guest.entities[0]?.values).toEqual({ name: 'Ada', made: first })
  })
})
