// @vitest-environment node
/** A public read over Drizzle sources that tells of rows under a rule is not kept at the edge. */
import { DatabaseSync } from 'node:sqlite'
import { eq, sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema } from 'effect'
import { Derived, Entity, Relation } from 'foldkit-entity'
import { CacheStore, EdgeCache, REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { serveFetch } from 'foldkit-remote-server/fetch'
import { describe, expect, it } from 'vitest'
import { bind, databaseLayer, entity, many, source, type DrizzleDatabase } from '../src/index.js'

const Plain = Entity.define('Shop', Schema.Struct({ id: Schema.String }))
const PlainOffer = Entity.define(
  'Offer',
  Schema.Struct({ id: Schema.String, open: Schema.Boolean }),
)
const Of = Entity.relate(
  {
    Shop: Plain,
    Offer: PlainOffer,
  },
  { Shop: { all: Relation.many(PlainOffer) }, Offer: { shop: Relation.one(Plain) } },
)
const publicly = EdgeCache.of({ maxAge: '60 seconds' })
const Shop = Of.Shop.pipe(
  Entity.derived({ offers: Derived.count(Of.Offer.relations.shop) }),
  Entity.annotate(publicly),
)
const Offer = Of.Offer.pipe(Entity.annotate(publicly))

const shops = sqliteTable('shops', {
  id: text('id').primaryKey(),
  open: integer('open', { mode: 'boolean' }).notNull(),
})
const offers = sqliteTable('offers', {
  id: text('id').primaryKey(),
  open: integer('open', { mode: 'boolean' }).notNull(),
  shop: text('shop').notNull(),
})

type Name = 'Shop' | 'Offer'
type Who = string | undefined

/** Told apart by who asks: the rows of `ruled` that are not open are hidden from a visitor. */
const bound = (ruled?: Name) => {
  const hides = (name: Name, open: AnyColumn) =>
    ruled === name
      ? { visible: (who: unknown) => (who === undefined ? eq(open, true) : undefined) }
      : {}
  return bind(
    { Shop, Offer },
    {
      Shop: {
        table: shops,
        relations: {
          all: { foreignKey: offers.shop, orderBy: [{ key: offers.id, direction: 'asc' }] },
        },
        ...hides('Shop', shops.open),
      },
      Offer: {
        table: offers,
        relations: { shop: { field: offers.shop } },
        ...hides('Offer', offers.open),
      },
    },
  )
}

/** What each of `users` is told of one field, in turn, and how many answers were kept. */
const answers = async (
  users: ReadonlyArray<Who>,
  [entity, field]: readonly [Name, string],
  ruled: Name | undefined,
  cached: boolean,
) => {
  const client = new DatabaseSync(':memory:')
  client.exec(`create table shops (id text primary key, open integer not null);
    create table offers (id text primary key, open integer not null, shop text not null);
    insert into shops values ('a', 0); insert into offers values ('a', 0, 'a')`)
  const Db = bound(ruled)
  const store = CacheStore.memory()
  const serve = serveFetch({
    server: RemoteServer.make<Who, DrizzleDatabase>({
      entities: [
        { ...source<Who>(Db.Shop), cache: Option.getOrUndefined(EdgeCache.policyOf(Shop)) },
        { ...source<Who>(Db.Offer), cache: Option.getOrUndefined(EdgeCache.policyOf(Offer)) },
      ],
    }),
    resolvePrincipal: request => Effect.succeed(request.headers.get('x-user') ?? undefined),
    layer: () => databaseLayer(drizzle({ client })),
    ...(cached ? { cache: { store, visitor: undefined } } : {}),
  })
  const given: Array<string> = []
  for (const user of users) {
    const answer = await serve(
      new Request('https://shop.test/remote', {
        method: 'POST',
        headers: user === undefined ? {} : { 'x-user': user },
        body: JSON.stringify({
          operation: 'read',
          payload: {
            version: REMOTE_PROTOCOL_VERSION,
            requests: [{ entity, id: 'a', fields: [field] }],
          },
        }),
      }),
      undefined,
    )
    expect(answer.status).toBe(200)
    given.push(
      JSON.stringify(await answer.json(), (key, value) =>
        key === 'principal' ? undefined : value,
      ),
    )
  }
  client.close()
  return { given, kept: store.size() }
}

describe('a public read over Drizzle', () => {
  const cells = [
    ['a list', 'Shop', 'all', 'Offer'],
    ['a count', 'Shop', 'offers', 'Offer'],
    ['a ref', 'Offer', 'shop', 'Shop'],
  ] as const
  describe.each([
    ['signed out, then in', [undefined, 'u1']],
    ['signed in, then out', ['u1', undefined]],
  ] as const)('asked %s', (_, users) => {
    it.each(cells)('%s of hidden rows is each reader’s own', async (...cell) => {
      const [, entity, field, hidden] = cell
      const own = await answers(users, [entity, field], hidden, false)
      expect(own.given[0]).not.toBe(own.given[1])
      expect(await answers(users, [entity, field], hidden, true)).toEqual({
        given: own.given,
        kept: 0,
      })
      expect((await answers(users, [entity, field], undefined, true)).kept).toBe(1)
    })
  })
})

describe('what a Drizzle source says each member tells of', () => {
  const Offers = entity('Offer', offers, { fields: { id: Schema.String } })
  const listing = (orderBy?: AnyColumn, where?: SQL) =>
    entity('Shop', shops, {
      relations: {
        offers: many(Offers, {
          foreignKey: offers.shop,
          localKey: shops.id,
          ...(orderBy === undefined ? {} : { orderBy: [{ key: orderBy, direction: 'asc' }] }),
          ...(where === undefined ? {} : { where }),
        }),
      },
      computed: { offerCount: { relation: 'offers' } },
    })

  it.each(['offers', 'offerCount'])(
    '%s of rows found by a column no member names tells of them',
    member => {
      expect(source(listing()).tellsOf?.get(member)).toEqual(['Offer'])
    },
  )
  it('a column of the row tells of no other', () => {
    expect(source(listing()).tellsOf?.get('open')).toEqual([])
  })
  it.each(['offers', 'offerCount'])('%s under a policy is not known', member => {
    const policed = source(listing(), { policies: { offers: () => eq(offers.open, true) } })
    expect(policed.tellsOf?.has(member)).toBe(false)
  })
  const towns = sqliteTable('towns', { id: text('id').primaryKey(), name: text('name').notNull() })
  it('one that reads a table the binding knows no Entity of is not known', () => {
    const among = sql`${offers.shop} in (select ${towns.id} from ${towns})`
    expect(source(listing(undefined, among)).tellsOf?.has('offers')).toBe(false)
  })
})
