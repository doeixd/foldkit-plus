/**
 * Public reads kept at the edge (#428): a read is kept only where every
 * source it passes through has no rule about who asks and declares how long
 * it stays fresh; it is answered as the visitor, so one answer is right for
 * everyone; a write purges what it names; and the checker answers each
 * public read as two principals and refuses a difference.
 */
import { Effect, Layer, Option, Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Derived, Entity, Expr, Order, Relation, type EntityMember } from 'foldkit-entity'
import {
  CachedRead,
  CacheStore,
  EdgeCache,
  Mutation,
  PageReads,
  Query,
  REMOTE_PROTOCOL_VERSION,
  Remote,
  RemoteClient,
  terminal,
} from 'foldkit-remote'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import { checkCache, pageReader, serveFetch } from '../src/fetch.js'
import {
  RemoteServer,
  RemoteServerError,
  type EntitySource,
  type ServerDefinition,
} from '../src/index.js'

const Price = Entity.define(
  'Price',
  Schema.Struct({ id: Schema.String, amount: Schema.Number }),
).pipe(Entity.annotate(EdgeCache.of({ maxAge: '60 seconds' })))
const Seller = Entity.define('Seller', Schema.Struct({ id: Schema.String, name: Schema.String }))

const SetPrice = Mutation.make('SetPrice', {
  Input: { id: Schema.String, amount: Schema.Number },
  Output: {},
})
const Cheap = Query.make('Cheap', {
  Input: {},
  Result: Price,
  cache: { maxAge: '30 seconds' },
})

/** Who asks: a user's id, none for a visitor. */
type Who = Option.Option<string>

/** A store of prices, counting the reads that reach it. */
const world = () => {
  const rows = new Map([
    ['a', 1],
    ['b', 2],
  ])
  const counts = { price: 0, query: 0 }
  const price: EntitySource<Who> = RemoteServer.entity<Who>(Price, {
    read: ({ ids }) =>
      Effect.sync(() => {
        counts.price += 1
        return ids.flatMap(id =>
          Option.toArray(
            Option.map(Option.fromUndefinedOr(rows.get(id)), amount => ({
              id,
              values: { id, amount },
            })),
          ),
        )
      }),
  })
  const query = RemoteServer.query(
    Cheap,
    () =>
      Effect.sync(() => {
        counts.query += 1
        return {
          edges: [...rows.keys()].map(id => ({ entity: 'Price', id, key: id })),
          start: terminal,
          end: terminal,
        }
      }),
    { tellsOf: [] },
  )
  const setPrice = RemoteServer.mutation(SetPrice, ({ input }) =>
    Effect.sync(() => {
      rows.set(input.id, input.amount)
      return {
        output: {},
        entities: [Remote.patch(Price, input.id, { amount: input.amount })],
      }
    }),
  )
  return { rows, counts, price, query, setPrice }
}

const visitor: Who = Option.none()

const App = Surface.application({
  Model: Schema.Struct({ remote: Remote.Model }),
  Message: defineMessageUnion({ ...Remote.messages }),
})

const served = (server: ServerDefinition<Who>, cache = true) => {
  const store = CacheStore.memory()
  const serve = serveFetch({
    server,
    resolvePrincipal: request =>
      Effect.succeed(Option.fromNullishOr(request.headers.get('x-user'))),
    layer: () => Layer.empty,
    ...(cache ? { cache: { store, visitor } } : {}),
  })
  const post = (body: unknown, user?: string) =>
    serve(
      new Request('https://shop.test/remote', {
        method: 'POST',
        headers: user === undefined ? {} : { 'x-user': user },
        body: JSON.stringify(body),
      }),
      undefined,
    )
  return { store, post }
}

const read = (ids: ReadonlyArray<string>, extra: object = {}) => ({
  operation: 'read',
  payload: {
    version: REMOTE_PROTOCOL_VERSION,
    requests: ids.map(id => ({ entity: 'Price', id, fields: ['amount'], ...extra })),
  },
})
const cheap = {
  operation: 'query',
  payload: { query: 'Cheap', input: {}, window: { first: 10 } },
}
const setPrice = (id: string, amount: number) => ({
  operation: 'mutate',
  payload: { requestId: 'r1', mutation: 'SetPrice', input: { id, amount } },
})

describe('a public read', () => {
  it('is served from the store on the second request, for someone else too', async () => {
    const { counts, price } = world()
    const { post } = served(RemoteServer.make({ entities: [price] }))
    const first = await post(read(['a']))
    const second = await post(read(['a']), 'u1')
    expect(counts.price).toBe(1)
    expect(await second.json()).toEqual(await first.json())
    expect(second.headers.get('cache-control')).toBe('public, max-age=60')
  })

  it('is answered as the visitor, whoever asks first', async () => {
    const personal = RemoteServer.entity<Who>(Price, {
      read: ({ ids, principal }) =>
        Effect.succeed(
          ids.map(id => ({ id, values: { id, amount: Option.isSome(principal) ? 2 : 1 } })),
        ),
    })
    const { post } = served(RemoteServer.make({ entities: [personal] }))
    const amounts = async (user?: string) => {
      const answer: { readonly result: { readonly entities: ReadonlyArray<unknown> } } = await (
        await post(read(['a']), user)
      ).json()
      return answer.result.entities
    }
    const asVisitor = [{ entity: 'Price', id: 'a', values: { amount: 1 } }]
    expect(await amounts('u1')).toEqual(asVisitor)
    expect(await amounts()).toEqual(asVisitor)
  })

  it('keeps nothing without a store', async () => {
    const { counts, price } = world()
    const { post } = served(RemoteServer.make({ entities: [price] }), false)
    const answer = await post(read(['a']))
    await post(read(['a']))
    expect(counts.price).toBe(2)
    expect(answer.headers.get('cache-control')).toBe('private, no-store')
  })

  it('names nobody it was for, from a server that names everyone', async () => {
    const { price } = world()
    const server = RemoteServer.make({
      entities: [price],
      viewer: who => Option.map(who, id => ({ entity: 'Price', id })),
    })
    const { post } = served(server)
    const answer: { readonly result: object } = await (await post(read(['a']), 'u1')).json()
    expect(Object.hasOwn(answer.result, 'principal')).toBe(false)
  })

  it('is kept for the shortest freshness it reaches', async () => {
    const { counts, price, query } = world()
    const { post } = served(RemoteServer.make({ entities: [price], queries: [query] }))
    const answer = await post(cheap)
    await post(cheap)
    expect(counts.query).toBe(1)
    expect(answer.headers.get('cache-control')).toBe('public, max-age=30')
  })

  it('keeps no failure', async () => {
    let calls = 0
    const flaky = RemoteServer.entity<Who>(Price, {
      read: ({ ids }) => {
        calls += 1
        return calls === 1
          ? Effect.fail(new RemoteServerError({ message: 'The store went away' }))
          : Effect.succeed(ids.map(id => ({ id, values: { id, amount: 1 } })))
      },
    })
    const { post } = served(RemoteServer.make({ entities: [flaky] }))
    expect((await post(read(['a']))).status).toBe(500)
    expect((await post(read(['a']))).status).toBe(200)
    expect(calls).toBe(2)
  })
})

/** A shop in a town, with an offer: each may be hidden from a visitor by a rule. */
describe('an answer decided by a rule of another Entity', () => {
  const publicly = Entity.annotate(EdgeCache.of({ maxAge: '60 seconds' }))
  const Plain = {
    Town: Entity.define('Town', Schema.Struct({ id: Schema.String })),
    Shop: Entity.define('Shop', Schema.Struct({ id: Schema.String })),
    Offer: Entity.define('Offer', Schema.Struct({ id: Schema.String })),
  }
  const Related = Entity.relate(Plain, {
    Shop: { town: Relation.one(Plain.Town), offers: Relation.many(Plain.Offer) },
    Offer: { shop: Relation.one(Plain.Shop) },
  })
  const Town = Related.Town.pipe(publicly)
  const Offer = Related.Offer.pipe(publicly)
  const Shop = Related.Shop.pipe(
    Entity.derived({
      offerCount: Derived.count(Related.Offer.relations.shop),
      note: Derived.make(Schema.String),
    }),
    publicly,
  )
  const cache = { maxAge: '30 seconds' } as const
  const Offering = Query.define(
    'Offering',
    {},
    () =>
      Query.from(Shop).pipe(
        Query.where(Expr.exists(Offer.relations.shop)),
        Query.orderBy(Order.asc(Shop.fields.id)),
      ),
    { cache },
  )
  const Shops = Query.make('Shops', { Input: {}, Result: Shop, cache })
  type Name = keyof typeof Plain

  /** The server where the rows of `ruled` are hidden from a visitor. */
  const serving = (
    ruled: ReadonlyArray<Name>,
    { said = true, unserved }: { readonly said?: boolean; readonly unserved?: Name } = {},
  ) => {
    const sees = (who: Who, name: Name) => !ruled.includes(name) || Option.isSome(who)
    const source = (
      entity: typeof Town | typeof Shop | typeof Offer,
      id: string,
      values: (who: Who) => Readonly<Record<string, unknown>>,
      through: ReadonlyArray<{ readonly member: EntityMember; readonly from: [] }> = [],
    ): EntitySource<Who> => ({
      ...RemoteServer.entity<Who>(entity, {
        through,
        read: ({ principal }) =>
          Effect.succeed(
            sees(principal, entity.name) ? [{ id, values: { id, ...values(principal) } }] : [],
          ),
      }),
      ...(ruled.includes(entity.name) ? { visible: 'signed in' } : {}),
    })
    const page = (shown: boolean) => ({
      edges: shown ? [{ entity: 'Shop', id: 's', key: 's' }] : [],
      start: terminal,
      end: terminal,
    })
    return RemoteServer.make<Who>({
      entities: [
        source(Town, 't', () => ({})),
        source(
          Shop,
          's',
          who => ({
            town: sees(who, 'Town') ? 'Town:t' : null,
            offers: sees(who, 'Offer') ? ['Offer:o'] : [],
            offerCount: sees(who, 'Offer') ? 1 : 0,
            note: 'open',
          }),
          said ? [{ member: Shop.derived.note, from: [] }] : [],
        ),
        source(Offer, 'o', who => ({ shop: sees(who, 'Shop') ? 'Shop:s' : null })),
      ].filter(({ entity }) => entity !== unserved),
      queries: [
        // Disclosed, so its `asks` names no offer: only `tellsOf` says one decides the list.
        RemoteServer.query<Who, never, {}>(
          Offering,
          ({ principal }) => Effect.succeed(page(sees(principal, 'Offer'))),
          { discloses: [Offer.relations.shop] },
        ),
        RemoteServer.query<Who, never, {}>(
          Shops,
          () => Effect.succeed(page(true)),
          said ? { tellsOf: [] } : {},
        ),
      ],
    })
  }

  const rows = (entity: Name, id: string, asked: object) => ({
    operation: 'read',
    payload: { version: REMOTE_PROTOCOL_VERSION, requests: [{ entity, id, ...asked }] },
  })
  const listing = (query: string, select?: object) => ({
    operation: 'query',
    payload: {
      query,
      input: {},
      window: { first: 10 },
      ...(select === undefined ? {} : { select }),
    },
  })
  const town = { entity: 'Town', fields: ['id'] }
  const cells: ReadonlyArray<readonly [string, object, Name]> = [
    ['a list', rows('Shop', 's', { fields: ['offers'] }), 'Offer'],
    ['a count', rows('Shop', 's', { fields: ['offerCount'] }), 'Offer'],
    ['a ref', rows('Shop', 's', { fields: ['town'] }), 'Town'],
    ['a ref of a hidden row to an open one', rows('Shop', 's', { fields: ['town'] }), 'Shop'],
    ['a ref the other way', rows('Offer', 'o', { fields: ['shop'] }), 'Shop'],
    [
      'a ref two steps away',
      rows('Offer', 'o', {
        fields: ['shop'],
        relations: { shop: { entity: 'Shop', fields: ['town'] } },
      }),
      'Town',
    ],
    [
      'a row two steps away',
      rows('Offer', 'o', {
        fields: ['shop'],
        relations: { shop: { entity: 'Shop', fields: ['town'], relations: { town } } },
      }),
      'Town',
    ],
    ['a query that asks whether one exists', listing('Offering'), 'Offer'],
    ['a ref a query selects', listing('Shops', { entity: 'Shop', fields: ['town'] }), 'Town'],
  ]
  /** What each of `users` is answered, in turn, but for whom it says it was for. */
  const answers = async (
    server: ServerDefinition<Who>,
    asked: object,
    users: ReadonlyArray<string | undefined>,
    cache: boolean,
  ) => {
    const { post, store } = served(server, cache)
    const given: Array<string> = []
    for (const user of users) {
      const answer = await post(asked, user)
      expect(answer.status).toBe(200)
      given.push(
        JSON.stringify(await answer.json(), (key, value) =>
          key === 'principal' ? undefined : value,
        ),
      )
    }
    return { given, kept: store.size() }
  }

  const orders = [
    ['signed out, then in', [undefined, 'u1']],
    ['signed in, then out', ['u1', undefined]],
  ] as const
  describe.each(orders)('asked %s', (_, users) => {
    it.each(cells)('%s is each reader’s own', async (_name, asked, hidden) => {
      const own = await answers(serving([hidden]), asked, users, false)
      expect(own.given[0]).not.toBe(own.given[1])
      expect(await answers(serving([hidden]), asked, users, true)).toEqual({
        given: own.given,
        kept: 0,
      })
    })

    it.each(cells)('%s is kept with no rule', async (_name, asked) => {
      const { given, kept } = await answers(serving([]), asked, users, true)
      expect(given[0]).toBe(given[1])
      expect(kept).toBe(1)
    })
  })

  it('is kept where the rule is of rows it does not tell of', async () => {
    const asked = rows('Shop', 's', { fields: ['id', 'town'] })
    expect((await answers(serving(['Offer']), asked, ['u1'], true)).kept).toBe(1)
  })

  it.each([
    ['a member supplied by its source', rows('Shop', 's', { fields: ['note'] })],
    ['a query with no body', listing('Shops')],
  ])('%s is kept only where the source says what it reads', async (_, asked) => {
    expect((await answers(serving([]), asked, ['u1'], true)).kept).toBe(1)
    expect((await answers(serving([], { said: false }), asked, ['u1'], true)).kept).toBe(0)
  })

  it('is not kept where the other Entity is not served, so its rule is not known', async () => {
    const asked = rows('Shop', 's', { fields: ['town'] })
    const { kept } = await answers(serving([], { unserved: 'Town' }), asked, ['u1'], true)
    expect(kept).toBe(0)
  })

  it('is not kept of a query whose body reads the viewer', async () => {
    const Mine = Query.define(
      'Mine',
      {},
      () =>
        Query.from(Shop).pipe(
          Query.where(Expr.eq(Shop.relations.town, Expr.viewer(Town))),
          Query.orderBy(Order.asc(Shop.fields.id)),
        ),
      { cache },
    )
    const mine = RemoteServer.query<Who, never, {}>(Mine, () =>
      Effect.succeed({ edges: [], start: terminal, end: terminal }),
    )
    const server = RemoteServer.make({
      entities: [...serving([]).entities.values()],
      queries: [mine],
      viewer: (who: Who) => Option.map(who, id => ({ entity: 'Town', id })),
    })
    expect((await answers(server, listing('Mine'), ['u1'], true)).kept).toBe(0)
  })
})

describe('a read that may depend on who asks is never kept', () => {
  const rules: ReadonlyArray<readonly [string, Partial<EntitySource<Who>>]> = [
    ['an authorize', { authorize: (_who, fields) => fields }],
    [
      'a filter',
      { filter: (_who, fields) => Effect.succeed({ fields, apply: record => record, hides: [] }) },
    ],
    ['a visible rule', { visible: 'owner = viewer' }],
    ['a member answered per viewer', { perViewer: ['amount'] }],
  ]
  it.each(rules)('under %s', async (_, rule) => {
    const { counts, price } = world()
    const server = RemoteServer.make({
      entities: [{ ...price, ...rule }],
      viewer: who => Option.map(who, id => ({ entity: 'Price', id })),
    })
    const { post, store } = served(server)
    const answer = await post(read(['a']), 'u1')
    await post(read(['a']), 'u1')
    expect(counts.price).toBe(2)
    expect(store.size()).toBe(0)
    expect(answer.headers.get('cache-control')).toBe('private, no-store')
  })

  it('without a freshness of its own', async () => {
    const { counts, price } = world()
    const { post } = served(RemoteServer.make({ entities: [{ ...price, cache: undefined }] }))
    await post(read(['a']))
    await post(read(['a']))
    expect(counts.price).toBe(2)
  })

  it('through a relation to a source that is not public', async () => {
    const { counts, price } = world()
    const seller = RemoteServer.entity<Who>(Seller, { read: () => Effect.succeed([]) })
    const { post } = served(RemoteServer.make({ entities: [price, seller] }))
    const reaching = read(['a'], { relations: { seller: { entity: 'Seller', fields: ['name'] } } })
    await post(reaching)
    await post(reaching)
    expect(counts.price).toBe(2)
  })

  it('a query whose selection reaches a source that is not public', async () => {
    const { counts, price, query } = world()
    const seller = RemoteServer.entity<Who>(Seller, { read: () => Effect.succeed([]) })
    const { post } = served(RemoteServer.make({ entities: [price, seller], queries: [query] }))
    const selecting = {
      ...cheap,
      payload: {
        ...cheap.payload,
        select: {
          entity: 'Price',
          fields: ['amount'],
          relations: { seller: { entity: 'Seller', fields: ['name'] } },
        },
      },
    }
    await post(selecting)
    await post(selecting)
    expect(counts.query).toBe(2)
  })

  it('a query under a visible rule', async () => {
    const { counts, price, query } = world()
    const { post } = served(
      RemoteServer.make({ entities: [price], queries: [{ ...query, visible: 'owner = viewer' }] }),
    )
    await post(cheap)
    await post(cheap)
    expect(counts.query).toBe(2)
  })

  it('a query over rows that are not public', async () => {
    const { counts, price, query } = world()
    const { post } = served(
      RemoteServer.make({ entities: [{ ...price, cache: undefined }], queries: [query] }),
    )
    await post(cheap)
    await post(cheap)
    expect(counts.query).toBe(2)
  })

  it('a memory backend whose rows a principal may read or not', async () => {
    const domain = Remote.make({ model: App.model.remote, entities: [Price] })
    const backend = RemoteServer.memory<Who>({
      domain,
      rows: { Price: [{ id: 'a', amount: 1 }] },
      readable: who => Effect.succeed(() => Option.isSome(who)),
    })
    const { post, store } = served(backend.server)
    await post(read(['a']), 'u1')
    expect(store.size()).toBe(0)
  })

  it('but a memory backend with no rule keeps its declared Entities', async () => {
    const domain = Remote.make({ model: App.model.remote, entities: [Price] })
    const backend = RemoteServer.memory<Who>({ domain, rows: { Price: [{ id: 'a', amount: 1 }] } })
    const { post, store } = served(backend.server)
    await post(read(['a']))
    expect(store.size()).toBe(1)
  })
})

describe('a write', () => {
  it('purges the kept reads holding a row it names, and no other', async () => {
    const { counts, price, setPrice: mutation } = world()
    const { post } = served(RemoteServer.make({ entities: [price], mutations: [mutation] }))
    await post(read(['a']))
    await post(read(['b']))
    expect((await post(setPrice('a', 9), 'u1')).status).toBe(200)
    const after: { readonly result: { readonly entities: ReadonlyArray<unknown> } } = await (
      await post(read(['a']))
    ).json()
    await post(read(['b']))
    expect(counts.price).toBe(3)
    expect(after.result.entities).toEqual([{ entity: 'Price', id: 'a', values: { amount: 9 } }])
  })

  it('purges a kept read of a row that was not there yet', async () => {
    const { counts, price, setPrice: mutation } = world()
    const { post } = served(RemoteServer.make({ entities: [price], mutations: [mutation] }))
    await post(read(['z']))
    await post(setPrice('z', 5))
    await post(read(['z']))
    expect(counts.price).toBe(2)
  })

  it("purges every kept list of its rows' entity", async () => {
    const { counts, price, query, setPrice: mutation } = world()
    const { post } = served(
      RemoteServer.make({ entities: [price], queries: [query], mutations: [mutation] }),
    )
    await post(cheap)
    await post(setPrice('c', 1))
    await post(cheap)
    expect(counts.query).toBe(2)
  })

  it('says private, no-store', async () => {
    const { price, setPrice: mutation } = world()
    const { post } = served(RemoteServer.make({ entities: [price], mutations: [mutation] }))
    expect((await post(setPrice('a', 3))).headers.get('cache-control')).toBe('private, no-store')
  })
})

describe('the visitor', () => {
  it('is refused when the server names a row for it', () => {
    const { price } = world()
    const server = RemoteServer.make({
      entities: [price],
      viewer: (_who: Who) => Option.some({ entity: 'Price', id: 'a' }),
    })
    const config = {
      server,
      resolvePrincipal: () => Effect.succeed(visitor),
      layer: () => Layer.empty,
      cache: { store: CacheStore.memory(), visitor },
    }
    expect(() => serveFetch(config)).toThrow(/cache.visitor must be no one/)
    expect(() => pageReader(config)).toThrow(/cache.visitor must be no one/)
  })
})

it('keeps no answer under the name one was kept under before rows crossed as tagged JSON', async () => {
  const { price } = world()
  const kept: Array<string> = []
  const memory = CacheStore.memory()
  const store: CacheStore = {
    ...memory,
    put: (key, value, options) => {
      kept.push(key)
      return memory.put(key, value, options)
    },
  }
  const serve = serveFetch({
    server: RemoteServer.make({ entities: [price] }),
    resolvePrincipal: () => Effect.succeed(visitor),
    layer: () => Layer.empty,
    cache: { store, visitor },
  })
  await serve(
    new Request('https://shop.test/remote', { method: 'POST', body: JSON.stringify(read(['a'])) }),
    undefined,
  )
  expect(kept).toEqual([expect.stringMatching(/\/__foldkit\/cache\/remote\/2\/[0-9a-f]{64}$/)])
})

describe('checkCache', () => {
  const asks = (user?: string) => () =>
    new Request('https://shop.test/remote', {
      method: 'POST',
      headers: user === undefined ? {} : { 'x-user': user },
      body: JSON.stringify(read(['a'])),
    })
  const config = (server: ServerDefinition<Who>) => ({
    server,
    resolvePrincipal: (request: Request) =>
      Effect.succeed(Option.fromNullishOr(request.headers.get('x-user'))),
    layer: () => Layer.empty,
    cache: { visitor },
  })

  it('passes a read that is the same for everyone', async () => {
    const { price } = world()
    await checkCache(config(RemoteServer.make({ entities: [price] })), [asks(), asks('u1')], {})
  })

  it('refuses a public read whose source answers by who asks', async () => {
    const personal = RemoteServer.entity<Who>(Price, {
      read: ({ ids, principal }) =>
        Effect.succeed(
          ids.map(id => ({ id, values: { id, amount: Option.isSome(principal) ? 2 : 1 } })),
        ),
    })
    await expect(
      checkCache(config(RemoteServer.make({ entities: [personal] })), [asks(), asks('u1')], {}),
    ).rejects.toThrow(/answered otherwise for who asked/)
  })

  it('refuses to check nothing', async () => {
    const { price } = world()
    await expect(
      checkCache(
        config(RemoteServer.make({ entities: [{ ...price, cache: undefined }] })),
        [asks(), asks('u1')],
        {},
      ),
    ).rejects.toThrow(/nothing was checked/)
  })
})

describe('pageReader', () => {
  const noted = (
    server: ServerDefinition<Who>,
    cache: boolean,
    user?: string,
    asked: ReadonlyArray<string> | 'Cheap' = ['a'],
  ) => {
    const reads: Array<CachedRead> = []
    const reader = pageReader({
      server,
      resolvePrincipal: () => Effect.succeed(Option.fromNullishOr(user)),
      layer: () => Layer.empty,
      ...(cache ? { cache: { store: CacheStore.memory(), visitor } } : {}),
    })(new Request('https://shop.test/'), undefined)
    return Effect.runPromise(
      Effect.gen(function* () {
        const client = yield* RemoteClient
        return asked === 'Cheap'
          ? yield* client.query(cheap.payload)
          : yield* client.read(read(asked).payload)
      }).pipe(
        Effect.provide(reader),
        Effect.provideService(
          PageReads,
          Option.some(read => reads.push(read)),
        ),
        Effect.exit,
        Effect.map(exit => ({ exit, reads })),
      ),
    )
  }

  it('notes a public read, answered for nobody', async () => {
    const { price } = world()
    const server = RemoteServer.make({
      entities: [price],
      viewer: who => Option.map(who, id => ({ entity: 'Price', id })),
    })
    const { exit, reads } = await noted(server, true, 'u1')
    expect(reads).toEqual([
      CachedRead.Public({
        policy: Option.getOrThrow(EdgeCache.policyOf(Price)),
        tags: ['row:Price:a'],
      }),
    ])
    expect(exit._tag === 'Success' && Object.hasOwn(exit.value, 'principal')).toBe(false)
  })

  it('notes a read private without a cache', async () => {
    const { price } = world()
    const { reads } = await noted(RemoteServer.make({ entities: [price] }), false)
    expect(reads).toEqual([CachedRead.Private({ read: 'Price a' })])
  })

  it('notes a read private under a rule', async () => {
    const { price } = world()
    const { reads } = await noted(
      RemoteServer.make({ entities: [{ ...price, authorize: (_, fields) => fields }] }),
      true,
    )
    expect(reads).toEqual([CachedRead.Private({ read: 'Price a' })])
  })

  it('names a private read by its first rows', async () => {
    const { price } = world()
    const { reads } = await noted(RemoteServer.make({ entities: [price] }), false, undefined, [
      'a',
      'b',
      'c',
      'd',
      'e',
    ])
    expect(reads).toEqual([CachedRead.Private({ read: 'Price a, Price b, Price c and 2 more' })])
  })

  it('names a private query by its name', async () => {
    const { price, query } = world()
    const { reads } = await noted(
      RemoteServer.make({ entities: [price], queries: [query] }),
      false,
      undefined,
      'Cheap',
    )
    expect(reads).toEqual([CachedRead.Private({ read: 'query Cheap' })])
  })

  it('notes a read that failed private', async () => {
    const failing = RemoteServer.entity<Who>(Price, {
      read: () => Effect.fail(new RemoteServerError({ message: 'gone' })),
    })
    const { reads } = await noted(RemoteServer.make({ entities: [failing] }), true)
    expect(reads).toEqual([CachedRead.Private({ read: 'Price a' })])
  })
})
