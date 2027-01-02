import { Effect, Schema, Stream } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { defineMessageUnion } from 'foldkit/message'
import { Entity } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { expect, it } from 'vitest'
import { Mutation, Remote, RemoteClient, type RemoteMessage } from '../src/index.js'
import { outbox } from '../src/outbox.js'

const Item = Entity.define(
  'Item',
  Schema.Struct({ id: Schema.String, at: Schema.Date, much: Schema.BigInt }),
)
const Stamp = Mutation.make('Stamp', {
  Input: {
    at: Schema.Date,
    much: Schema.BigInt,
    note: Schema.optional(Schema.NullOr(Schema.String)),
  },
  Output: Schema.Void,
})
const Model = Schema.Struct({ remote: Remote.Model })
type Model = typeof Model.Type
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const Data = Remote.make({ model: App.model.remote, entities: [Item], mutations: [Stamp] })
const durable = outbox(Data, { key: () => 'outbox', scope: () => 'ada' })
const entries = durable.subscriptions!

it('a durable write is stored and sent as JSON, a key left as undefined left out', async () => {
  const sent: Array<unknown> = []
  const kv = Effect.runSync(
    Effect.gen(function* () {
      return yield* KeyValueStore.KeyValueStore
    }).pipe(Effect.provide(KeyValueStore.layerMemory)),
  )
  const client: RemoteClient['Service'] = {
    read: () => Effect.succeed({ settled: [], entities: [] }),
    query: () => Effect.die('no queries'),
    live: () => Stream.empty,
    mutate: request =>
      Effect.sync(() => {
        sent.push(request.input)
        return { output: null, entities: [] }
      }),
  }
  const step = async (name: 'outbox.save' | 'outbox.send', model: Model): Promise<Model> => {
    const dependencies = entries[name]!.modelToDependencies(model)
    const messages: ReadonlyArray<RemoteMessage> = await Effect.runPromise(
      Stream.runCollect(entries[name]!.dependenciesToStream(dependencies, () => dependencies)).pipe(
        Effect.provideService(KeyValueStore.KeyValueStore, kv),
        Effect.provideService(RemoteClient, client),
      ),
    )
    return messages.reduce(Data.reduce, model)
  }
  const restored = () =>
    Effect.runPromise(
      durable
        .restore({ remote: Remote.initial })
        .pipe(Effect.provideService(KeyValueStore.KeyValueStore, kv)),
    )

  const written = { at: '2026-01-02T00:00:00.000Z', much: '3' }
  const started = Data.mutate(
    await restored(),
    Stamp,
    { at: new Date(written.at), much: 3n, note: undefined },
    {
      durable: true,
      now: 1,
      optimistic: [Remote.patch(Item, 'i1', { at: new Date(written.at), much: 3n })],
    },
  )
  await step('outbox.save', started.model)
  const stored: { readonly entries: ReadonlyArray<{ readonly input: unknown }> } = JSON.parse(
    Effect.runSync(kv.get('outbox'))!,
  )
  expect(stored.entries.map(entry => entry.input)).toStrictEqual([written])

  // The page is gone: a new one shows what this one did, and sends what the store kept.
  expect(Data.storeOf(await restored())['Item:i1']?.values).toStrictEqual({
    at: new Date(written.at),
    much: 3n,
  })
  const after = await step('outbox.send', await restored())
  expect(sent).toStrictEqual([written])
  expect(Data.mutation(after, started.requestId)).toEqual({ _tag: 'Applied' })
})
