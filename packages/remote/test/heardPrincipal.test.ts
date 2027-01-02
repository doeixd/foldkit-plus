/**
 * Whom an answer was for, heard through each way a request goes (#405): a
 * read, a list, a write and `Remote.mutateInto` each carry the generation
 * they were sent under, so an answer to a request sent before `forget` is
 * not heard by the page that forgot.
 */
import { Effect, Layer, Option, Schema, Stream } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Entity, Order, Write } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import { Mutation, Query, Remote, RemoteClient, terminal } from '../src/index.js'
import type { RemoteMessage } from '../src/index.js'

const Item = Entity.define('Item', Schema.Struct({ id: Schema.String, count: Schema.Number }))
const SetCount = Mutation.write(
  'SetCount',
  Write.update(Entity.input(Item, Schema.Struct({ id: Schema.String, count: Schema.Number })), {
    id: 'id',
  }),
)
const All = Query.define('All', {}, () =>
  Query.from(Item).pipe(Query.orderBy(Order.asc(Item.fields.id))),
)

const Model = Schema.Struct({ remote: Remote.Model })
type Model = typeof Model.Type
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const Data = Remote.make({
  model: App.model.remote,
  entities: [Item],
  queries: [All],
  mutations: [SetCount],
})
const initial: Model = { remote: Remote.initial }

/** A server answering every call as `principal`. */
const answeringAs = (principal: string) =>
  Layer.succeed(RemoteClient, {
    read: batch =>
      Effect.succeed({
        settled: [],
        entities: batch.requests.map(request => ({
          entity: request.entity,
          id: request.id,
          values: { id: request.id, count: 1 },
        })),
        principal,
      }),
    query: () => Effect.succeed({ edges: [], start: terminal, end: terminal, principal }),
    mutate: () =>
      Effect.succeed({
        output: {},
        entities: [{ entity: 'Item', id: 'i1', values: { count: 2 } }],
        principal,
      }),
    live: () => Stream.empty,
  })
const asAda = answeringAs('User:ada')

const heard = (model: Model) => Data.store.get(model).outbox.principal
const ada = Option.some({ _tag: 'Signed', key: 'User:ada' })

const counted = Entity.select(Item, { count: true })
const Page = App.surface('Page', {
  model: () => ({
    item: Data.get(counted, 'i1'),
    all: Data.query(All, {}, { select: counted, first: 2 }),
  }),
})
const entry = Data.subscriptions({ page: Page })['page.read']

/** What the read entry sends for `model`'s plan, reduced into `into`. */
const answered = async (
  model: Model,
  into: Model,
  keep: (message: RemoteMessage) => boolean,
  server = asAda,
) => {
  const dependencies = entry.modelToDependencies(model)
  const messages = await Effect.runPromise(
    Stream.runCollect(entry.dependenciesToStream(dependencies)).pipe(Effect.provide(server)),
  )
  return [...messages].filter(keep).reduce(Data.reduce, into)
}

describe('whom an answer was for', () => {
  it.each([
    ['a read', 'ReadReceived'],
    ['a list', 'ConnectionMerged'],
  ] as const)('is heard from %s', async (_, tag) => {
    expect(heard(await answered(initial, initial, message => message._tag === tag))).toEqual(ada)
  })

  it.each([
    ['a read', 'ReadReceived'],
    ['a list', 'ConnectionMerged'],
  ] as const)('is not heard from %s sent before forget', async (_, tag) => {
    const forgotten = Data.forget(initial)
    expect(heard(await answered(initial, forgotten, message => message._tag === tag))).toEqual(
      Option.none(),
    )
  })

  it('is heard from a write, and not from one sent before forget', async () => {
    const started = Data.mutate(initial, SetCount, { id: 'i1', count: 2 })
    const message = await Effect.runPromise(started.command.effect.pipe(Effect.provide(asAda)))
    expect(heard(Data.reduce(started.model, message))).toEqual(ada)
    expect(heard(Data.reduce(Data.forget(started.model), message))).toEqual(Option.none())
  })

  it('is heard from Remote.mutateInto', async () => {
    const { model } = await Effect.runPromise(
      Remote.mutateInto(Data, initial, SetCount, { id: 'i1', count: 2 }, 'r1').pipe(
        Effect.provide(asAda),
      ),
    )
    expect(heard(model)).toEqual(ada)
  })
})

/** A read of item `id` answered, naming `principal` (`undefined` names no one), asked under the current floor. */
const read = (into: Model, id: string, principal: string | null | undefined): Model =>
  Data.reduce(into, {
    _tag: 'ReadReceived',
    requests: [{ entity: 'Item', id, fields: ['count'] }],
    result: {
      settled: [],
      entities: [{ entity: 'Item', id, values: { count: 1 } }],
      ...(principal === undefined ? {} : { principal }),
    },
    generation: Data.store.get(into).refresh.floor,
    now: 1,
  })
const count = (model: Model, id: string) => Data.get(counted, id).read(model)
const forgottenRead = { _tag: 'Initial' }
const kept = { _tag: 'Ready', value: { count: 1 } }

describe('an answer naming someone other than whom the page heard (#763)', () => {
  const adas = read(initial, 'a1', 'User:ada')

  it('forgets what was read for the one before, then lands for whom it names', () => {
    const graces = read(adas, 'g1', 'User:grace')
    expect({
      heard: heard(graces),
      a1: count(graces, 'a1'),
      g1: count(graces, 'g1'),
    }).toMatchObject({
      heard: Option.some({ _tag: 'Signed', key: 'User:grace' }),
      a1: forgottenRead,
      g1: kept,
    })
  })

  it('moves the forget floor, so an answer the one before was still owed writes nothing', () => {
    const owed = Data.store.get(adas).refresh.floor
    const graces = read(adas, 'g1', 'User:grace')
    expect(Data.store.get(graces).refresh.floor).toBeGreaterThan(owed)
    const late = Data.reduce(graces, {
      _tag: 'ReadReceived',
      requests: [{ entity: 'Item', id: 'a2', fields: ['count'] }],
      result: {
        settled: [],
        entities: [{ entity: 'Item', id: 'a2', values: { count: 1 } }],
        principal: 'User:ada',
      },
      generation: owed,
      now: 2,
    })
    expect({ a2: count(late, 'a2'), heard: heard(late) }).toMatchObject({
      a2: forgottenRead,
      heard: Option.some({ _tag: 'Signed', key: 'User:grace' }),
    })
  })

  it.each([
    ['a visitor to someone signed in', null, 'User:ada'],
    ['someone signed in to a visitor', 'User:ada', null],
  ] as const)('counts a change from %s', (_, before, after) => {
    const changed = read(read(initial, 'a1', before), 'b1', after)
    expect({ a1: count(changed, 'a1'), b1: count(changed, 'b1') }).toMatchObject({
      a1: forgottenRead,
      b1: kept,
    })
  })

  it('adopts the first principal heard: what was read before any answer named someone stays', () => {
    const named = read(read(initial, 'u1', undefined), 'a1', 'User:ada')
    expect({ heard: heard(named), u1: count(named, 'u1') }).toMatchObject({ heard: ada, u1: kept })
  })

  it('keeps everything for an answer naming whom the page heard', () => {
    const again = read(adas, 'a2', 'User:ada')
    expect(Data.store.get(again).refresh.floor).toBe(Data.store.get(adas).refresh.floor)
    expect(count(again, 'a1')).toMatchObject(kept)
  })

  it('forgets on a list naming someone else', async () => {
    const graces = await answered(
      adas,
      adas,
      message => message._tag === 'ConnectionMerged',
      answeringAs('User:grace'),
    )
    expect({ heard: heard(graces), a1: count(graces, 'a1') }).toMatchObject({
      heard: Option.some({ _tag: 'Signed', key: 'User:grace' }),
      a1: forgottenRead,
    })
  })

  it("forgets on a write's answer naming someone else", async () => {
    const started = Data.mutate(adas, SetCount, { id: 'i1', count: 2 })
    const message = await Effect.runPromise(
      started.command.effect.pipe(Effect.provide(answeringAs('User:grace'))),
    )
    const graces = Data.reduce(started.model, message)
    expect({ heard: heard(graces), a1: count(graces, 'a1') }).toMatchObject({
      heard: Option.some({ _tag: 'Signed', key: 'User:grace' }),
      a1: forgottenRead,
    })
  })
})
