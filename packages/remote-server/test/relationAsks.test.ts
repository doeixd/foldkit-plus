/**
 * A list a relation reads is in an order too, and tells what it is ordered by.
 * So it is held to that as a query is: `make` refuses a member no source
 * serves, and who may not read one is not shown the relation, by any way a row
 * reaches them. `pnpm mutate packages/remote-server/test/relationAsks.mutations.ts`.
 */
import { Duration, Effect, Fiber, Schema, Stream } from 'effect'
import { Entity, Relation } from 'foldkit-entity'
import {
  Mutation,
  REMOTE_PROTOCOL_VERSION,
  type Requirement,
  type RelationRequirement,
} from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import {
  RemoteServer,
  type Discloses,
  type EntitySource,
  type EntitySourceContext,
} from '../src/index.js'
import { readPolicy } from '../src/edgeCache.js'

const Bare = {
  Part: Entity.define('Part', Schema.Struct({ id: Schema.String, cost: Schema.Int })),
  Maker: Entity.define('Maker', Schema.Struct({ id: Schema.String, name: Schema.String })),
}
const { Part, Maker } = Entity.relate(Bare, {
  Part: {},
  Maker: { parts: Relation.many(Bare.Part) },
})

const byCost = {
  entity: 'Part',
  key: 'cost',
  by: 'Order',
  reached: false,
  chosen: false,
} as const
const asks = (discloses: ReadonlyArray<Discloses> = []) =>
  RemoteServer.relationAsks(Maker, { parts: [byCost] }, discloses)

const parts = (rules: Partial<EntitySource<string>> = {}): EntitySource<string> => ({
  entity: 'Part',
  fields: new Set(['id', 'cost']),
  read: () => Effect.succeed([]),
  ...rules,
})
/** Makers whose `parts` are listed by cost, and what each read of them was asked. */
const makers = (rules: Partial<EntitySource<string>> = {}) => {
  const read: Array<Pick<EntitySourceContext<string>, 'fields' | 'windows'>> = []
  const source: EntitySource<string> = {
    entity: 'Maker',
    fields: new Set(['id', 'name', 'parts']),
    asks: asks(),
    read: ({ ids, fields, windows }) => {
      read.push({ fields, windows })
      const row = { name: 'Ada', parts: ['Part:p2', 'Part:p1'] }
      return Effect.succeed(ids.map(id => ({ id, values: row })))
    },
    ...rules,
  }
  return { read, source }
}

describe('a member no source serves', () => {
  it('is refused in the order of a relation, and allowed where the source discloses it', () => {
    const served = parts({ fields: new Set(['id']) })
    const make = (...entities: ReadonlyArray<EntitySource<string>>) =>
      RemoteServer.make({ entities })
    const says = 'Maker\'s "parts" is ordered by Part.cost, which no source of this server serves'
    expect(() => make(makers().source, served)).toThrow(says)
    expect(() => make(makers().source)).toThrow(says)
    expect(() => make(makers().source, parts())).not.toThrow()
    expect(() => make(makers({ asks: asks([Part.fields.cost]) }).source, served)).not.toThrow()
  })

  it('is not disclosed by a source no relation of which is ordered by it', () => {
    expect(() => asks([Part.fields.id])).toThrow(
      'the source of Maker discloses Part.id, which no relation of it is ordered by',
    )
  })

  it('is kept by `RemoteServer.entity`', () => {
    const source = RemoteServer.entity(Maker, { read: () => Effect.succeed([]), asks: asks() })
    expect(source.asks?.get('parts')).toEqual([byCost])
  })
})

const rules: ReadonlyArray<readonly [string, Partial<EntitySource<string>>]> = [
  [
    'authorize',
    { authorize: (who, fields) => fields.filter(field => who === 'buyer' || field !== 'cost') },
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

describe.each(rules)('a relation ordered by a member %s hides from who reads it', (_, rule) => {
  const page = 'parts@first=1'
  const asked: Requirement = {
    entity: 'Maker',
    id: 'm1',
    fields: ['name', 'parts', page],
    windows: { [page]: { first: 1 } },
  }

  it('is settled unread, whole or a page, and the rest of the row is answered', async () => {
    const { read, source } = makers()
    const server = RemoteServer.make({ entities: [source, parts(rule)] })
    const reading = (who: string) =>
      Effect.runPromise(
        RemoteServer.handlers(server, who).FoldkitRemoteRead({
          version: REMOTE_PROTOCOL_VERSION,
          requests: [asked],
        }),
      )
    const guest = await reading('guest')
    expect(guest.entities).toEqual([{ entity: 'Maker', id: 'm1', values: { name: 'Ada' } }])
    expect(guest.settled).toEqual([{ entity: 'Maker', id: 'm1', fields: ['parts', page] }])
    expect(read.map(({ fields }) => fields)).toEqual([['name']])
    const buyer = await reading('buyer')
    expect(buyer.settled).toEqual([])
    expect(Object.assign({}, ...buyer.entities.map(({ values }) => values))).toHaveProperty(page)
  })

  it('is unread of every row alike, there or gone, listing some or none', async () => {
    const read: Array<ReadonlyArray<string>> = []
    const { source } = makers({
      read: ({ ids, fields }) => {
        read.push(fields)
        const listed: Readonly<Record<string, ReadonlyArray<string>>> = { m1: ['Part:p1'], m2: [] }
        return Effect.succeed(
          ids.flatMap(id => {
            const parts = listed[id]
            return parts === undefined ? [] : [{ id, values: { name: 'Ada', parts } }]
          }),
        )
      },
    })
    const server = RemoteServer.make({ entities: [source, parts(rule)] })
    const guest = await Effect.runPromise(
      RemoteServer.handlers(server, 'guest').FoldkitRemoteRead({
        version: REMOTE_PROTOCOL_VERSION,
        requests: ['m1', 'm2', 'gone'].map(id => ({ entity: 'Maker', id, fields: ['parts'] })),
      }),
    )
    // No row is read to decide it, so nothing of the answer can turn on one.
    expect(read).toEqual([])
    expect(guest).toMatchObject({
      entities: [],
      settled: ['m1', 'm2', 'gone'].map(id => ({ entity: 'Maker', id, fields: ['parts'] })),
    })
  })

  it('is asked of no live source, at any depth, and patched by no hub', async () => {
    const { read, source: still } = makers()
    // The name is another at every read, so the hub has news after the row it opens with.
    const source: EntitySource<string> = {
      ...still,
      read: context =>
        Effect.map(still.read(context), records =>
          records.map(record => ({
            ...record,
            values: { ...record.values, name: `Ada ${read.length}` },
          })),
        ),
    }
    const subscribed: Array<RelationRequirement> = []
    const server = RemoteServer.make<string>({
      entities: [source, parts(rule)],
      live: [
        RemoteServer.live<string>(Maker, {
          subscribe: ({ requirements }) => {
            subscribed.push(...requirements)
            return Stream.never
          },
        }),
      ],
    })
    const told = (who: string) =>
      Effect.gen(function* () {
        const hub = yield* RemoteServer.liveHub([source, parts(rule)])
        const stream = yield* RemoteServer.handlers(server, who, { live: hub })
          .FoldkitRemoteLive({
            version: REMOTE_PROTOCOL_VERSION,
            requirements: [
              {
                ...asked,
                relations: {
                  parts: { entity: 'Part', fields: ['id'] },
                  name: { entity: 'Maker', fields: ['id', 'parts'] },
                },
              },
            ],
            after: 0,
          })
          .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild)
        const before = read.length
        while (read.length === before) yield* Effect.yieldNow
        yield* hub.changed({ entity: 'Maker', id: 'm1' }, ['name', 'parts'])
        return [...(yield* Fiber.join(stream))]
      })
    expect(await Effect.runPromise(told('guest'))).toMatchObject([
      { values: { name: 'Ada 1' }, changed: ['name'] },
      { values: { name: 'Ada 2' }, changed: ['name'] },
    ])
    expect(read.map(({ fields }) => fields)).toEqual([['name'], ['name']])
    expect(subscribed).toEqual([
      {
        entity: 'Maker',
        id: 'm1',
        fields: ['name'],
        windows: {},
        relations: { name: { entity: 'Maker', fields: ['id'] } },
      },
    ])
    await Effect.runPromise(told('buyer'))
    expect(subscribed[1]?.fields).toEqual(asked.fields)
    expect(subscribed[1]?.relations).toHaveProperty('parts')
  })

  it('is not answered from the values a write handed back', async () => {
    const Rename = Mutation.make('Rename', { Input: Schema.Struct({}), Output: Schema.Struct({}) })
    const { source } = makers()
    const server = RemoteServer.make<string>({
      entities: [source, parts(rule)],
      mutations: [
        RemoteServer.mutation(Rename, () =>
          Effect.succeed({
            output: {},
            entities: [
              { entity: 'Maker', id: 'm1', values: { name: 'Bo', parts: ['Part:p2', 'Part:p1'] } },
            ],
          }),
        ),
      ],
    })
    const values = async (who: string) => {
      const answer = await Effect.runPromise(
        RemoteServer.handlers(server, who).FoldkitRemoteMutate({
          requestId: 'r1',
          mutation: 'Rename',
          input: {},
        }),
      )
      return answer.entities.map(patch => Object.keys(patch.values))
    }
    expect(await values('guest')).toEqual([['name']])
    expect(await values('buyer')).toEqual([['name', 'parts']])
  })

  it('is not kept for everyone', () => {
    const cache = { maxAge: Duration.minutes(1) }
    // It says its list tells of no other row, so what orders it is all that makes it private.
    const tellsOf = new Map([
      ['name', []],
      ['parts', []],
    ])
    const { source } = makers({ cache, tellsOf })
    const kept = (fields: ReadonlyArray<string>, of: Partial<EntitySource<string>>) =>
      readPolicy(RemoteServer.make({ entities: [source, parts({ cache, ...of })] }), {
        version: REMOTE_PROTOCOL_VERSION,
        requests: [{ entity: 'Maker', id: 'm1', fields }],
      })._tag
    expect(kept(['parts'], rule)).toBe('None')
    expect(kept([page], rule)).toBe('None')
    expect(kept(['name'], rule)).toBe('Some')
    expect(kept(['parts'], {})).toBe('Some')
  })
})
