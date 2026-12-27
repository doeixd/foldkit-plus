/**
 * #764: the server names a row `Entity:id` to dedupe it within one call. An
 * entity name holding a colon must not collide with a shorter entity whose id
 * holds one: entity `A:b` + id `c` and entity `A` + id `b:c` are two rows.
 */
import { Effect, Fiber, Option, Schema, Stream } from 'effect'
import { Entity } from 'foldkit-entity'
import { Mutation, entityKey, type RelationRequirement } from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { RemoteServer } from '../src/index.js'
import { arrives } from '../../../test-support/arrives.mjs'

const Colon = Entity.define(
  'A:b',
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    subtitle: Schema.String,
    link: Schema.String,
  }),
)
const Plain = Entity.define(
  'A',
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    subtitle: Schema.String,
    link: Schema.String,
  }),
)
const Holder = Entity.define(
  'Holder',
  Schema.Struct({ id: Schema.String, pointer: Schema.String, other: Schema.String }),
)

/** Row `id` holds `title` and a `link` to row `A:z`, except `omit` ids, which are answered with neither. */
const source = (entity: typeof Colon | typeof Plain, omit: ReadonlyArray<string> = []) =>
  RemoteServer.entity<string>(entity, {
    read: ({ ids, fields }) =>
      Effect.succeed(
        ids.map(id => ({
          id,
          values: omit.includes(id)
            ? {}
            : Object.fromEntries(
                fields.map(field => [
                  field,
                  field === 'link' ? entityKey('A', 'z') : `${entity.name}/${id}`,
                ]),
              ),
        })),
      ),
  })

const colonRow = { entity: 'A:b', id: 'c' }
const plainRow = { entity: 'A', id: 'b:c' }

describe('rows whose raw keys would collide', () => {
  it('reads both rows of one batch, and settles each for its own entity', async () => {
    const server = RemoteServer.make({ entities: [source(Colon, ['c']), source(Plain, ['b:c'])] })
    const read = await Effect.runPromise(
      RemoteServer.readHelper(server, 'p', {}, [
        { ...colonRow, fields: ['title'] },
        { ...plainRow, fields: ['title'] },
      ]),
    )
    expect(read.settled).toEqual([
      { ...colonRow, fields: ['title'] },
      { ...plainRow, fields: ['title'] },
    ])
  })

  it('follows a relation to a row another entity’s colon-bearing key would hide', async () => {
    const server = RemoteServer.make({
      entities: [
        source(Colon),
        source(Plain),
        RemoteServer.entity<string>(Holder, {
          read: ({ ids }) =>
            Effect.succeed(
              ids.map(id => ({
                id,
                values: { pointer: entityKey('A', 'b:c'), other: entityKey('A:b', 'c') },
              })),
            ),
        }),
      ],
    })
    const read = await Effect.runPromise(
      RemoteServer.readHelper(server, 'p', {}, [
        { ...colonRow, fields: ['title'] },
        {
          entity: 'Holder',
          id: 'h',
          fields: ['pointer'],
          relations: { pointer: { entity: 'A', fields: ['title'] } },
        },
      ]),
    )
    expect(read.entities).toContainEqual({ ...plainRow, values: { title: 'A/b:c' } })
  })

  it(
    'tells a subscriber of a deleted row only if it selected that row',
    { timeout: 30_000 },
    async () => {
      const first = await Effect.runPromise(
        Effect.gen(function* () {
          const hub = yield* RemoteServer.liveHub<string, never>([])
          const fiber = yield* Effect.forkChild(
            hub
              .subscribe({
                requirements: [{ ...colonRow, fields: ['title'] }],
                after: 0,
                principal: 'p',
                viewer: Option.none(),
              })
              .pipe(Stream.take(1), Stream.runCollect),
          )
          for (let turn = 0; turn < 100 && (yield* hub.size) < 1; turn++) yield* Effect.yieldNow
          yield* hub.deleted(plainRow)
          yield* hub.deleted(colonRow)
          return yield* Effect.promise(() =>
            arrives('the subscriber’s notice', Effect.runPromise(Fiber.join(fiber))),
          )
        }),
      )
      expect(first).toMatchObject([{ _tag: 'EntityDeleted', ...colonRow }])
    },
  )

  it(
    'keeps the fields a subscriber selected of each row to that row',
    { timeout: 30_000 },
    async () => {
      const echo = (entity: typeof Colon | typeof Plain) =>
        RemoteServer.entity<string>(entity, {
          read: ({ ids, fields }) =>
            Effect.succeed(
              ids.map(id => ({
                id,
                values: Object.fromEntries(fields.map(f => [f, entity.name])),
              })),
            ),
        })
      const first = await Effect.runPromise(
        Effect.gen(function* () {
          const hub = yield* RemoteServer.liveHub<string, never>([echo(Colon), echo(Plain)])
          const fiber = yield* Effect.forkChild(
            hub
              .subscribe({
                requirements: [
                  { ...colonRow, fields: ['title'] },
                  { ...plainRow, fields: ['subtitle'] },
                ],
                after: 0,
                principal: 'p',
                viewer: Option.none(),
              })
              .pipe(Stream.take(1), Stream.runCollect),
          )
          for (let turn = 0; turn < 100 && (yield* hub.size) < 1; turn++) yield* Effect.yieldNow
          // `subtitle` is selected of the other row only: it reaches this subscriber for no write here.
          yield* hub.changed(colonRow, ['subtitle'])
          yield* hub.changed(colonRow, ['title'])
          return yield* Effect.promise(() =>
            arrives('the subscriber’s notice', Effect.runPromise(Fiber.join(fiber))),
          )
        }),
      )
      expect(first).toMatchObject([
        { _tag: 'EntityPatched', ...colonRow, values: { title: 'A:b' } },
      ])
    },
  )

  const holder = RemoteServer.entity<string>(Holder, {
    read: ({ ids }) =>
      Effect.succeed(
        ids.map(id => ({
          id,
          values: { pointer: entityKey('A:b', 'c'), other: entityKey('A:b', 'c') },
        })),
      ),
  })
  const toColon: RelationRequirement = {
    entity: 'A:b',
    fields: ['link'],
    relations: { link: { entity: 'A', fields: ['title'] } },
  }

  it('follows the relations of a row the batch already read under a colon-bearing entity', async () => {
    const server = RemoteServer.make({ entities: [source(Colon), source(Plain), holder] })
    const read = await Effect.runPromise(
      RemoteServer.readHelper(server, 'p', {}, [
        { ...colonRow, fields: ['link'] },
        { entity: 'Holder', id: 'h', fields: ['pointer'], relations: { pointer: toColon } },
      ]),
    )
    expect(read.entities).toContainEqual({ entity: 'A', id: 'z', values: { title: 'A/z' } })
  })

  it('reads a row one request names once, though a relation names it too', async () => {
    const server = RemoteServer.make({ entities: [source(Colon), source(Plain), holder] })
    const read = await Effect.runPromise(
      RemoteServer.readHelper(server, 'p', {}, [
        {
          entity: 'Holder',
          id: 'h',
          fields: ['pointer'],
          relations: { pointer: { entity: 'A:b', fields: ['title'] } },
        },
        { ...colonRow, fields: ['title'] },
      ]),
    )
    expect(read.entities.filter(row => row.entity === 'A:b')).toHaveLength(1)
  })

  it('leaves a field settled of a row the read hid, though another entity’s row was reached', async () => {
    const stripped = RemoteServer.entity<string>(Colon, {
      authorize: (_, fields) => fields.filter(field => field !== 'subtitle'),
      read: () => Effect.succeed([]),
    })
    const answer = await Effect.runPromise(
      RemoteServer.handlers(
        RemoteServer.make({
          entities: [stripped, source(Plain)],
          mutations: [
            RemoteServer.mutation(Mutation.make('Touch', { Input: {}, Output: {} }), () =>
              Effect.succeed({
                output: {},
                entities: [colonRow, plainRow].map(ref => ({ ...ref, values: {} })),
              }),
            ),
          ],
        }),
        'p',
      ).FoldkitRemoteMutate({
        requestId: 'r1',
        mutation: 'Touch',
        input: {},
        shown: [
          { entity: 'A:b', fields: ['title', 'subtitle'] },
          { entity: 'A', fields: ['title'] },
        ],
      }),
    )
    expect(answer.read?.result.settled.map(row => row.entity)).not.toContain('A:b')
  })

  const shown: ReadonlyArray<RelationRequirement> = [
    { entity: 'A:b', fields: ['title'] },
    { entity: 'A', fields: ['title'] },
  ]

  const mutate = (outcome: {
    readonly entities?: ReadonlyArray<{
      readonly entity: string
      readonly id: string
      readonly values: Record<string, unknown>
    }>
    readonly deleted?: ReadonlyArray<{ readonly entity: string; readonly id: string }>
  }) => {
    const Touch = Mutation.make('Touch', { Input: {}, Output: {} })
    return Effect.runPromise(
      RemoteServer.handlers(
        RemoteServer.make({
          entities: [source(Colon), source(Plain)],
          mutations: [
            RemoteServer.mutation(Touch, () => Effect.succeed({ output: {}, ...outcome })),
          ],
        }),
        'p',
      ).FoldkitRemoteMutate({ requestId: 'r1', mutation: 'Touch', input: {}, shown }),
    )
  }

  it('does not take a row the read hid for the colon-bearing entity’s row it did reach', async () => {
    const hidden = RemoteServer.entity<string>(Colon, { read: () => Effect.succeed([]) })
    const answer = await Effect.runPromise(
      RemoteServer.handlers(
        RemoteServer.make({
          entities: [hidden, source(Plain)],
          mutations: [
            RemoteServer.mutation(Mutation.make('Touch', { Input: {}, Output: {} }), () =>
              Effect.succeed({
                output: {},
                entities: [colonRow, plainRow].map(ref => ({ ...ref, values: {} })),
              }),
            ),
          ],
        }),
        'p',
      ).FoldkitRemoteMutate({ requestId: 'r1', mutation: 'Touch', input: {}, shown }),
    )
    expect(answer.read?.requests.map(request => [request.entity, request.id])).toEqual([
      ['A', 'b:c'],
    ])
  })

  it('answers both rows a mutation named, and drops only the one it deleted', async () => {
    const both = await mutate({
      entities: [colonRow, plainRow].map(ref => ({ ...ref, values: {} })),
    })
    expect(both.read?.requests.map(request => [request.entity, request.id])).toEqual([
      ['A:b', 'c'],
      ['A', 'b:c'],
    ])
    const one = await mutate({
      entities: [colonRow, plainRow].map(ref => ({ ...ref, values: {} })),
      deleted: [colonRow],
    })
    expect(one.read?.requests.map(request => [request.entity, request.id])).toEqual([['A', 'b:c']])
  })
})
