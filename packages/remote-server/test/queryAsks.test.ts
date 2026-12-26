/**
 * The order of a list tells what it is ordered by, and a filter of the asker's
 * own, asked often enough, tells the value it is compared with. So a query is
 * held to both as a read of them is: `make` refuses a member no source serves,
 * and who may not read one is refused before any row is read.
 */
import { Effect, Schema, Stream } from 'effect'
import { Entity, Expr, Order, Query as Body, Relation } from 'foldkit-entity'
import {
  type ConnectionSpec,
  Query,
  type QueryDescriptor,
  REMOTE_PROTOCOL_VERSION,
} from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { RemoteServer, type Discloses, type EntitySource, type QuerySource } from '../src/index.js'

const Bare = {
  Part: Entity.define(
    'Part',
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      cost: Schema.Int,
    }),
  ),
  Maker: Entity.define('Maker', Schema.Struct({ id: Schema.String, rating: Schema.Int })),
}
const { Part, Maker } = Entity.relate(Bare, {
  Part: { maker: Relation.one(Bare.Maker) },
  Maker: {},
})
const byId = Order.asc(Part.fields.id)
const rating = Expr.path(Part.relations.maker, Maker.fields.rating)

const ByCost = Query.define('ByCost', {}, () =>
  Body.from(Part).pipe(Body.orderBy(Order.asc(Part.fields.cost), byId)),
)
const Cheaper = Query.define('Cheaper', { than: Schema.Int }, ({ input }) =>
  Body.from(Part).pipe(
    Body.where(Expr.and(Expr.eq(Part.fields.name, 'a'), Expr.lt(Part.fields.cost, input.than))),
    Body.orderBy(byId),
  ),
)
const Rated = Query.define('Rated', { least: Schema.Int }, ({ input }) =>
  Body.from(Part).pipe(Body.where(Expr.gte(rating, input.least)), Body.orderBy(byId)),
)
/** Nothing the asker sends is compared: the author's own cut of the rows. */
const Priced = Query.define('Priced', {}, () =>
  Body.from(Part).pipe(Body.where(Expr.gt(Part.fields.cost, 0)), Body.orderBy(byId)),
)
const Sorted = Query.define(
  'Sorted',
  {
    sort: Schema.Struct({
      by: Schema.Literals(['name', 'cost']),
      direction: Schema.Literals(['asc', 'desc']),
    }),
  },
  ({ input }) =>
    Body.from(Part).pipe(
      Body.orderBy(Order.chosen(input.sort, { name: Part.fields.name, cost: Part.fields.cost })),
    ),
)

const all = ['id', 'name', 'cost', 'maker']
const source = (
  name: string,
  fields: ReadonlyArray<string>,
  rules: Partial<EntitySource<string>> = {},
): EntitySource<string> => ({
  entity: name,
  fields: new Set(fields),
  read: () => Effect.succeed([]),
  ...rules,
})
const listing = (
  query: QueryDescriptor<string, any, ConnectionSpec>,
  options: { readonly discloses?: ReadonlyArray<Discloses> } = {},
) => {
  const ran: Array<string> = []
  const listed = RemoteServer.query<string>(
    query,
    ({ principal }) => {
      ran.push(principal)
      return Effect.succeed({ edges: [], start: { _tag: 'Terminal' }, end: { _tag: 'Terminal' } })
    },
    options,
  )
  return { ran, listed }
}
const makers = source('Maker', ['id', 'rating'])
const serve = (
  listed: QuerySource<string>,
  parts: EntitySource<string>,
  reached: EntitySource<string> = makers,
) => RemoteServer.make<string>({ entities: [parts, reached], queries: [listed] })

describe('a member no source serves', () => {
  it.each([
    ['an order', ByCost, 'orders by Part.cost'],
    ['a comparison with the input', Cheaper, 'compares its input with Part.cost'],
    ['one of the orders the input chooses among', Sorted, 'orders by Part.cost'],
  ])('is refused in %s', (_, query, says) => {
    const { listed } = listing(query)
    expect(() => serve(listed, source('Part', ['id', 'name', 'maker']))).toThrow(says)
    expect(() => serve(listed, source('Part', all))).not.toThrow()
  })

  it('is refused on a row the query reaches, and where nothing serves the Entity', () => {
    const { listed } = listing(Rated)
    expect(() => serve(listed, source('Part', all), source('Maker', ['id']))).toThrow(
      'compares its input with Maker.rating',
    )
    expect(() =>
      RemoteServer.make<string>({ entities: [source('Part', all)], queries: [listed] }),
    ).toThrow('compares its input with Maker.rating')
  })

  it('may decide which rows are listed, where nothing the asker sends is compared', () => {
    expect(() => serve(listing(Cheaper).listed, source('Part', ['id', 'cost']))).not.toThrow()
    expect(() => serve(listing(Priced).listed, source('Part', ['id', 'name']))).not.toThrow()
  })

  it('is told where the query says it discloses it', () => {
    const { listed } = listing(ByCost, { discloses: [Part.fields.cost] })
    expect(() => serve(listed, source('Part', ['id']))).not.toThrow()
  })

  it('is not disclosed by a query that neither orders nor filters by it', () => {
    expect(() => listing(ByCost, { discloses: [Part.fields.name] })).toThrow(
      'discloses Part.name, which it neither orders nor filters by',
    )
  })
})

describe('a member this caller is not shown', () => {
  const rules: ReadonlyArray<readonly [string, Partial<EntitySource<string>>]> = [
    [
      'authorize',
      {
        authorize: (who, fields) => fields.filter(field => who === 'buyer' || field !== 'cost'),
      },
    ],
    [
      'filter',
      {
        filter: (who, fields) =>
          Effect.succeed({
            fields,
            apply: record => record,
            hides: who === 'buyer' ? [] : fields.filter(field => field === 'cost'),
          }),
      },
    ],
  ]
  const asking = (
    listed: QuerySource<string>,
    parts: EntitySource<string>,
    who: string,
    query: string,
    input: unknown,
  ) => {
    const handlers = RemoteServer.handlers(serve(listed, parts), who)
    return handlers.FoldkitRemoteQuery({ query, input, window: { first: 2 } })
  }

  it.each(rules)('is Forbidden by %s before the query runs', async (_, rule) => {
    const cases = [
      [ByCost, {}],
      [Cheaper, { than: 5 }],
      [Sorted, { sort: { by: 'cost', direction: 'asc' } }],
    ] as const
    for (const [query, input] of cases) {
      const { listed, ran } = listing(query)
      const parts = source('Part', all, rule)
      const refused = await Effect.runPromise(
        Effect.flip(asking(listed, parts, 'guest', query.name, input)),
      )
      expect(refused.message).toBe('Forbidden')
      expect(ran).toEqual([])
      await Effect.runPromise(asking(listed, parts, 'buyer', query.name, input))
      expect(ran).toEqual(['buyer'])
    }
  })

  it.each(rules)('is asked by %s only of the order chosen', async (_, rule) => {
    const { listed, ran } = listing(Sorted)
    const parts = source('Part', all, rule)
    await Effect.runPromise(
      asking(listed, parts, 'guest', 'Sorted', { sort: { by: 'name', direction: 'asc' } }),
    )
    expect(ran).toEqual(['guest'])
  })

  it.each(rules)('is answered under %s where the query discloses it', async (_, rule) => {
    const { listed, ran } = listing(ByCost, { discloses: [Part.fields.cost] })
    await Effect.runPromise(asking(listed, source('Part', all, rule), 'guest', 'ByCost', {}))
    expect(ran).toEqual(['guest'])
  })

  it.each(rules)('refuses a live list under %s, which is not asked again', async (_, rule) => {
    const { listed, ran } = listing(ByCost)
    const server = serve(listed, source('Part', all, rule))
    const refused = await Effect.runPromise(
      Effect.flip(
        Stream.runCollect(
          RemoteServer.handlers(server, 'guest').FoldkitRemoteLive({
            version: REMOTE_PROTOCOL_VERSION,
            requirements: [],
            queries: [
              {
                query: 'ByCost',
                input: {},
                window: { first: 2 },
                select: { entity: 'Part', fields: ['name'] },
              },
            ],
            after: 0,
          }),
        ),
      ),
    )
    expect(refused).toMatchObject({ _tag: 'RemoteLiveRefused', message: 'Forbidden' })
    expect(ran).toEqual([])
  })
})
