// @vitest-environment node
/**
 * A column with two names is one value to who reads it: a Read rule of either
 * name holds both back, whichever is asked for, however it would leave.
 */
import { DatabaseSync } from 'node:sqlite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Fiber, Option, Schema, Stream } from 'effect'
import { Entity, Expr, Order, Relation, Write } from 'foldkit-entity'
import { defineMessageUnion } from 'foldkit/message'
import { Mutation, Query, REMOTE_PROTOCOL_VERSION, Remote } from 'foldkit-remote'
import { Maintained } from 'foldkit-remote/maintained'
import {
  bind,
  databaseLayer,
  query,
  source,
  writer,
  type DrizzleDatabase,
} from 'foldkit-remote-drizzle'
import { RemoteServer, StoredRow, type EntitySource } from 'foldkit-remote-server'
import { Surface } from 'foldkit-surface'
import { Eq } from '@doeixd/metakit'
import * as Aggregates from '@doeixd/metakit/aggregates'
import { describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'

const User = Schema.Struct({ id: Schema.String })
type Who = Option.Option<typeof User.Type>
const boss: Who = Option.some({ id: 'boss' })
const ann: Who = Option.some({ id: 'ann' })

const Folder = Entity.define('Folder', Schema.Struct({ id: Schema.String }))
const Docs = Entity.define(
  'Doc',
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    revision: Schema.Int,
    code: Schema.String,
    label: Schema.String,
    ownerId: Schema.String,
    placeId: Schema.String,
  }),
)
const E = Entity.relate(
  { Folder, Doc: Docs },
  { Doc: { owner: Relation.one(Folder), place: Relation.one(Folder) } },
)
const G = Guards.declare(
  'SharedRead',
  User,
  guard => ({
    boss: guard.principal(),
    labelled: guard.row(E.Doc, () => Expr.eq(E.Doc.fields.label, 'hidden')),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {
  boss: user => Option.exists(user, ({ id }) => id === 'boss'),
})
const Doc = E.Doc.pipe(
  Guards.attach(G, {
    row: { Read: [Guards.anyone], Update: [Guards.anyone], Delete: [G.labelled] },
    members: {
      code: {
        Read: [G.boss],
        Update: Guards.on([G.boss], Guards.explain('A code is the boss’s to set.')),
      },
      placeId: { Read: Guards.on([G.boss], Guards.redact('somewhere')) },
    },
    relations: { owner: { Read: [G.boss] } },
  }),
  Guards.may,
)

const folders = sqliteTable('folders', { id: text('id').primaryKey() })
const docs = sqliteTable('docs', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  revision: integer('revision').notNull(),
  code: text('code').notNull(),
  ownerId: text('owner_id').notNull(),
  placeId: text('place_id').notNull(),
})
const Db = bind(
  { Folder: E.Folder, Doc },
  {
    Folder: { table: folders },
    Doc: {
      table: docs,
      visible: GuardDrizzle.visible(Policy, [Doc]).Doc,
      fields: { label: docs.code },
      relations: { owner: { field: docs.ownerId }, place: { field: docs.placeId } },
      derived: { may: { supplied: true } },
    },
  },
)

const ByLabel = Query.define('ByLabel', {}, () =>
  Query.from(Doc).pipe(Query.orderBy(Order.asc(Doc.fields.label))),
)
const ByTitle = Query.define('ByTitle', {}, () =>
  Query.from(Doc).pipe(Query.orderBy(Order.asc(Doc.fields.title))),
)
const Labelled = Query.define('Labelled', { label: Schema.String }, ({ input }) =>
  Query.from(Doc).pipe(
    Query.where(Expr.eq(Doc.fields.label, input.label)),
    Query.orderBy(Order.asc(Doc.fields.id)),
  ),
)
const Titles = Entity.input(Doc, Schema.Struct({ id: Schema.String, title: Schema.String }))
const Title = Mutation.write('Title', Write.update(Titles, { id: 'id' }))
const TitleOfLabel = Mutation.write(
  'TitleOfLabel',
  Write.update(Titles, { id: 'id', when: ({ row }) => Expr.eq(row.label, 'hidden') }),
)
const Label = Mutation.write(
  'Label',
  Write.update(Entity.input(Doc, Schema.Struct({ id: Schema.String, label: Schema.String })), {
    id: 'id',
  }),
)
const CopyLabel = Mutation.write(
  'CopyLabel',
  Write.update(Entity.input(Doc, Schema.Struct({ id: Schema.String, revision: Schema.Int })), {
    id: 'id',
    expect: 'revision',
    compute: { title: ({ row }) => row.label },
  }),
)

const filter = GuardServer.filter(Doc, Policy)
const guardedSource = source<Who>(Db.Doc, { filter })
const guarded = GuardServer.writer(Doc, Policy, writer<Who>(Db.Doc))
const served = RemoteServer.make<Who, DrizzleDatabase>({
  entities: [source<Who>(Db.Folder), guardedSource],
  queries: [
    query(ByTitle, { entity: Db.Doc }),
    query(ByLabel, { entity: Db.Doc }),
    query(Labelled, { entity: Db.Doc }),
  ],
  mutations: [Title, TitleOfLabel, Label, CopyLabel].map(each => RemoteServer.write(each, guarded)),
})

const database = () => {
  const client = new DatabaseSync(':memory:')
  client.exec(`create table folders (id text primary key);
    create table docs (id text primary key, title text not null, revision integer not null, code text not null,
      owner_id text not null, place_id text not null);
    insert into folders values ('f1');
    insert into docs values ('d1', 'A', 1, 'hidden', 'f1', 'f1');`)
  return databaseLayer(drizzle({ client }))
}
const run = <A, E>(effect: Effect.Effect<A, E, DrizzleDatabase>) =>
  Effect.runPromise(effect.pipe(Effect.result, Effect.provide(database())))
const read = (who: Who, fields: ReadonlyArray<string>, server = served) =>
  Effect.map(
    RemoteServer.handlers(server, who).FoldkitRemoteRead({
      version: REMOTE_PROTOCOL_VERSION,
      requests: [{ entity: 'Doc', id: 'd1', fields }],
    }),
    ({ entities }) => entities.map(({ values }) => values),
  )
const all = ['title', 'code', 'label', 'ownerId', 'owner', 'placeId', 'place']

describe('a column with two names, of which one has a Read rule', () => {
  it('is read under both by who may, and under neither by who may not', async () => {
    expect(await run(read(boss, all))).toMatchObject({
      success: [
        {
          title: 'A',
          code: 'hidden',
          label: 'hidden',
          ownerId: 'f1',
          owner: 'Folder:f1',
          placeId: 'f1',
          place: 'Folder:f1',
        },
      ],
    })
    // What stands in for `placeId` is no place, so `place` has nothing to show.
    expect(await run(read(ann, all))).toMatchObject({
      success: [{ title: 'A', placeId: 'somewhere' }],
    })
    expect(await run(read(ann, all))).not.toMatchObject({ success: [{ place: expect.anything() }] })
  })

  it.each(['label', 'code', 'ownerId', 'owner', 'place'])(
    'is not sent to who asks for `%s` alone',
    async field => {
      expect(await run(read(ann, ['title', field]))).toMatchObject({ success: [{ title: 'A' }] })
      expect(JSON.stringify(await run(read(ann, [field])))).not.toMatch(/hidden|f1/)
    },
  )

  const list = (who: Who, name: string, input: unknown) =>
    run(
      RemoteServer.handlers(served, who).FoldkitRemoteQuery({
        query: name,
        input,
        window: { first: 5 },
      }),
    )
  it.each([
    ['ordered', 'ByLabel', {}],
    ['filtered', 'Labelled', { label: 'hidden' }],
  ])('is not told by a list %s by the other name', async (_, name, input) => {
    expect(await list(ann, 'ByTitle', {})).toMatchObject({ success: { edges: [{ id: 'd1' }] } })
    expect(await list(ann, name, input)).toMatchObject({ _tag: 'Failure' })
    expect(JSON.stringify(await list(ann, name, input))).not.toContain('hidden')
  })

  const send = (who: Who, mutation: string, input: unknown) =>
    run(
      RemoteServer.handlers(served, who).FoldkitRemoteMutate({ requestId: 'r1', mutation, input }),
    )
  it('is not told by a write: by its precondition, by what it computes, by its answer', async () => {
    const input = { id: 'd1', title: 'B' }
    expect(await send(ann, 'Title', input)).toMatchObject({ _tag: 'Success' })
    expect(JSON.stringify(await send(ann, 'Title', input))).not.toContain('hidden')
    for (const [mutation, given] of [
      ['TitleOfLabel', input],
      ['CopyLabel', { id: 'd1', revision: 1 }],
    ] as const) {
      const told = await send(ann, mutation, given)
      expect(told).toMatchObject({ _tag: 'Failure' })
      expect(JSON.stringify(told)).not.toContain('hidden')
    }
  })

  it('is refused without the words of the name a write did not use', async () => {
    const told = await send(ann, 'Label', { id: 'd1', label: 'c2' })
    expect(told).toMatchObject({ failure: { _tag: 'Forbidden', message: 'Forbidden' } })
  })

  it('is not told by `may`, whose rule reads it by the other name', async () => {
    expect(await run(read(boss, ['may']))).toMatchObject({
      success: [{ may: { row: { Delete: true } } }],
    })
    const told = await run(read(ann, ['may']))
    expect(told).toMatchObject({ success: [{ may: { row: { Update: true } } }] })
    expect(JSON.stringify(told)).not.toContain('Delete')
  })

  it('is not sent as it changes', async () => {
    const live = (who: Who) =>
      Effect.gen(function* () {
        const hub = yield* RemoteServer.liveHub([...served.entities.values()])
        const fiber = yield* RemoteServer.handlers(served, who, { live: hub })
          .FoldkitRemoteLive({
            version: REMOTE_PROTOCOL_VERSION,
            requirements: [{ entity: 'Doc', id: 'd1', fields: ['title', 'label'] }],
            after: 0,
          })
          .pipe(Stream.take(1), Stream.runCollect, Effect.forkChild)
        for (let i = 0; i < 5; i++) yield* Effect.yieldNow
        yield* hub.changed({ entity: 'Doc', id: 'd1' }, ['title', 'label'])
        return JSON.stringify([...(yield* Fiber.join(fiber))])
      })
    expect(await run(live(boss))).toMatchObject({ success: expect.stringContaining('hidden') })
    const told = await run(live(ann))
    expect(told).toMatchObject({ success: expect.stringContaining('"title":"A"') })
    expect(JSON.stringify(told)).not.toContain('hidden')
  })

  it('is in no aggregate over the other name', async () => {
    const Model = Schema.Struct({ remote: Remote.Model })
    const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
    const Data = Remote.make({ model: App.model.remote, entities: [Doc], queries: [ByTitle] })
    const Selected = Entity.select(Doc, { title: true, label: true })
    const list = Data.query(ByTitle, {}, { select: Selected, first: 5 })
    const Row = Schema.Struct({ title: Schema.String, label: Schema.String })
    const ofLabels = Aggregates.count(Row, $ => Eq.equals($.label, 'hidden'))
    const counted = (who: Who) =>
      Effect.gen(function* () {
        const handlers = RemoteServer.handlers(served, who)
        const page = yield* handlers.FoldkitRemoteQuery({
          query: 'ByTitle',
          input: {},
          window: { first: 5 },
        })
        const requests = [{ entity: 'Doc', id: 'd1', fields: ['title', 'label'] }]
        const result = yield* handlers.FoldkitRemoteRead({
          version: REMOTE_PROTOCOL_VERSION,
          requests,
        })
        const listed = Data.reduce(
          { remote: Remote.initial },
          {
            _tag: 'ConnectionMerged',
            connection: list.ref.identity,
            page: {
              ...page,
              edges: page.edges.map(({ id }) => ({
                key: `Doc:${id}`,
                ref: { entity: 'Doc', id },
              })),
            },
            now: 0,
          },
        )
        const model = Data.reduce(listed, { _tag: 'ReadReceived', requests, result, now: 1 })
        return Maintained.value(Data, model, list, ofLabels)
      })
    expect(await run(counted(boss))).toMatchObject({ success: { value: 1, complete: true } })
    // Nothing is counted, and it is not said that nothing is there to count.
    expect(await run(counted(ann))).toMatchObject({ success: { value: 0, complete: false } })
  })

  it('is held back by an `authorize` that lets out one name', async () => {
    const open = RemoteServer.make<Who, DrizzleDatabase>({
      entities: [
        source<Who>(Db.Doc, { authorize: (_, fields) => fields.filter(name => name !== 'code') }),
      ],
    })
    expect(await run(read(ann, ['title', 'label'], open))).toEqual(
      await run(read(ann, ['title'], open)),
    )
  })
})

describe('GuardServer.validate, of a column with two names', () => {
  const validating =
    (
      config: Pick<
        Parameters<typeof RemoteServer.make<Who, DrizzleDatabase>>[0],
        'queries' | 'mutations'
      >,
    ) =>
    () =>
      GuardServer.validate(Policy, {
        entities: [Doc],
        domain: Remote.define({
          entities: [E.Folder, Doc],
          queries: config.queries === undefined ? [] : [ByLabel],
        }),
        server: RemoteServer.make<Who, DrizzleDatabase>({
          entities: [source<Who>(Db.Folder), guardedSource],
          ...config,
        }),
      })

  it('names a list, a precondition and a computed value that read the other name', () => {
    expect(validating({ queries: [query(ByLabel, { entity: Db.Doc })] })).toThrow(
      'query ByLabel orders Doc by label, which has a Read rule',
    )
    expect(validating({ mutations: [RemoteServer.write(TitleOfLabel, guarded)] })).toThrow(
      "write TitleOfLabel's precondition reads Doc's label, which has a Read rule",
    )
    expect(validating({ mutations: [RemoteServer.write(CopyLabel, guarded)] })).toThrow(
      "write CopyLabel computes Doc's title from its label, which has a Read rule",
    )
  })

  it('names a writer that says less than the Source of which members are one value', () => {
    const silent = GuardServer.writer(Doc, Policy, {
      ...writer<Who>(Db.Doc),
      sharedMembers: undefined,
    })
    expect(validating({ mutations: [RemoteServer.write(Title, silent)] })).toThrow(
      "write Title's writer keeps no two members as one value, and Doc's Source code and label, owner and ownerId, place and placeId",
    )
    expect(validating({ mutations: [RemoteServer.write(Title, guarded)] })).not.toThrow()
    const inOtherWords = GuardServer.writer(Doc, Policy, {
      ...writer<Who>(Db.Doc),
      sharedMembers: () => [
        ['title'],
        ['label', 'code'],
        ['code', 'label'],
        ['place', 'placeId'],
        ['owner', 'ownerId'],
      ],
    })
    expect(validating({ mutations: [RemoteServer.write(Title, inOtherWords)] })).not.toThrow()
    expect(() =>
      GuardServer.writer(Doc, Policy, {
        ...writer<Who>(Db.Doc),
        sharedMembers: () => [['code', 'lable']],
      }),
    ).toThrow('Doc has no member "lable" to share a value')
  })
})

describe('a Source written by hand', () => {
  const row = { id: 'd1', title: 'A', code: 'hidden', label: 'hidden' }
  type Shared = Pick<Parameters<typeof RemoteServer.entity<Who>>[1], 'sharedMembers'>
  const { title, code, label: labelled } = Doc.fields
  const byHand = (options: Shared) =>
    RemoteServer.make<Who>({
      entities: [
        RemoteServer.entity<Who>(Doc, {
          judges: true,
          read: ({ judged }) =>
            Effect.succeed([{ id: 'd1', values: row, stored: StoredRow.whole(row, judged ?? []) }]),
          filter,
          ...options,
        }),
      ],
    })
  const label = (options: Shared) =>
    Effect.runPromise(
      Effect.map(
        RemoteServer.handlers(byHand(options), ann).FoldkitRemoteRead({
          version: REMOTE_PROTOCOL_VERSION,
          requests: [{ entity: 'Doc', id: 'd1', fields: ['title', 'label'] }],
        }),
        ({ entities }) => entities.map(({ values }) => values),
      ),
    )

  it('says so in lists that have a name in common, and each name is held to every rule', async () => {
    const chained = [
      [title, labelled],
      [labelled, code],
    ]
    expect(await label({ sharedMembers: chained })).toEqual([{}])
    const chainedWriter = GuardServer.writer(Doc, Policy, {
      ...writer<Who>(Db.Doc),
      sharedMembers: RemoteServer.sharedMembers(chained),
    })
    const titled = (who: Who) =>
      run(
        RemoteServer.handlers(
          RemoteServer.make<Who, DrizzleDatabase>({
            entities: [guardedSource],
            mutations: [RemoteServer.write(Title, chainedWriter)],
          }),
          who,
        ).FoldkitRemoteMutate({
          requestId: 'r1',
          mutation: 'Title',
          input: { id: 'd1', title: 'B' },
        }),
      )
    expect(await titled(ann)).toMatchObject({ failure: { _tag: 'Forbidden' } })
    expect(await titled(boss)).toMatchObject({ _tag: 'Success' })
  })

  it('says which of its members are one value, and is taken to keep each apart where it does not', async () => {
    expect(await label({ sharedMembers: [[code, labelled]] })).toEqual([{ title: 'A' }])
    expect(await label({})).toEqual([{ title: 'A', label: 'hidden' }])
  })
})
