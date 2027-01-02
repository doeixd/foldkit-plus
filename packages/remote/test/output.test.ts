/**
 * What a made mutation answered (`Data.output`), the counterpart of
 * `Data.refusal`: the first answer's, read by the mutation's own `Output`,
 * kept as long as Remote knows the request applied, and in memory only.
 */
import { Effect, Layer, Option, Redacted, Schema, SchemaGetter, Stream } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { defineMessageUnion } from 'foldkit/message'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import {
  Entity,
  Mutation,
  Remote,
  RemoteClient,
  RemoteMutationError,
  RemoteUnreachable,
  type RemoteMessage,
} from '../src/index.js'
import { remoteMessageSchema } from '../src/model.js'
import { outbox } from '../src/outbox.js'

const Page = Entity.make('Page', Schema.Struct({ id: Schema.String }))
const TooLong = Schema.TaggedStruct('TooLong', { limit: Schema.Number })
const Save = Mutation.make('Save', {
  Input: { page: Schema.String },
  Output: { version: Schema.String, at: Schema.DateFromString },
  Refusal: TooLong,
})
const Rename = Mutation.make('Rename', {
  Input: { page: Schema.String },
  Output: { version: Schema.String, at: Schema.DateFromString },
})
const Touch = Mutation.make('Touch', { Input: { page: Schema.String }, Output: Schema.Void })
const Mint = Mutation.make('Mint', {
  Input: { page: Schema.String },
  Output: {
    // A check in the application's own words, which quote the value.
    key: Schema.RedactedFromValue(
      Schema.String.check(Schema.makeFilter(key => key !== 'bad s3cret' || `${key} is not a key`)),
    ),
  },
})

/** An Output whose reading waits, as one that asks another service would. */
const Slow = Mutation.make('Slow', {
  Input: { page: Schema.String },
  Output: {
    word: Schema.String.pipe(
      Schema.decode({
        decode: SchemaGetter.transformEffect((word: string) =>
          Effect.promise(async () => word.toUpperCase()),
        ),
        encode: SchemaGetter.passthrough(),
      }),
    ),
  },
  Refusal: Schema.String.pipe(
    Schema.decode({
      decode: SchemaGetter.transformEffect((word: string) => Effect.promise(async () => word)),
      encode: SchemaGetter.passthrough(),
    }),
  ),
})
const Elsewhere = Mutation.make('Elsewhere', { Input: {}, Output: {} })

const Model = Schema.Struct({ remote: Remote.Model })
type Model = typeof Model.Type
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const Data = Remote.make({
  model: App.model.remote,
  entities: [Page],
  mutations: [Save, Rename, Touch, Mint, Slow],
})
const initial: Model = { remote: Remote.initial }

type Send = 'ok' | 'lost' | 'refused'

/**
 * A server that keeps a receipt of each operation it makes: sent again, the
 * operation is answered from it. A `lost` answer is of a write that was made.
 */
const server = (
  answer: (made: number) => Schema.Json | undefined,
  ...script: ReadonlyArray<Send>
) => {
  const receipts = new Map<string | undefined, Schema.Json | undefined>()
  let sends = 0
  const client: RemoteClient['Service'] = {
    read: () => Effect.die('no reads'),
    query: () => Effect.die('no queries'),
    live: () => Stream.empty,
    mutate: request =>
      Effect.gen(function* () {
        const outcome = script[sends++] ?? 'ok'
        if (outcome === 'refused')
          return yield* new RemoteMutationError({
            message: 'no',
            refusal: { _tag: 'TooLong', limit: 5 },
          })
        if (!receipts.has(request.operation))
          receipts.set(request.operation, answer(receipts.size + 1))
        if (outcome === 'lost') return yield* new RemoteUnreachable({ message: 'offline' })
        const output = receipts.get(request.operation)
        return { ...(output === undefined ? {} : { output }), entities: [] }
      }),
  }
  return { client, receipts, layer: Layer.succeed(RemoteClient, client) }
}
const at = '2026-12-26T00:00:00.000Z'
const versioned = (made: number) => ({ version: `v${made}`, at })

type Started = ReturnType<typeof Data.mutate>
const answered = (started: Started, layer: Layer.Layer<RemoteClient>): Promise<RemoteMessage> =>
  Effect.runPromise(started.command.effect.pipe(Effect.provide(layer)))
const settle = async (started: Started, layer: Layer.Layer<RemoteClient>): Promise<Model> =>
  Data.reduce(started.model, await answered(started, layer))

const v = (n: number) => Option.some({ version: `v${n}`, at: new Date(at) })

describe('Data.output', () => {
  it('is what the mutation answered, read by its Output, and the same value each time', async () => {
    const started = Data.mutate(initial, Save, { page: 'a' })
    const model = await settle(started, server(versioned).layer)
    expect(Data.output(model, started.requestId, Save)).toEqual(v(1))
    expect(Option.getOrThrow(Data.output(model, started.requestId, Save))).toBe(
      Option.getOrThrow(Data.output(model, started.requestId, Save)),
    )
    expect(Data.refusal(model, started.requestId, Save)).toEqual(Option.none())
  })

  it('is none while pending, for a request nobody made, and for another mutation', async () => {
    const started = Data.mutate(initial, Save, { page: 'a' })
    expect(Data.output(started.model, started.requestId, Save)).toEqual(Option.none())
    const model = await settle(started, server(versioned).layer)
    expect(Data.output(model, 'nobody', Save)).toEqual(Option.none())
    expect(Data.output(model, started.requestId, Rename)).toEqual(Option.none())
  })

  it('is refused, as a refusal is, for a mutation the domain does not register', () => {
    const words = /Mutation "Elsewhere" is not registered/
    expect(() => Data.output(initial, 'r1', Elsewhere)).toThrow(words)
    expect(() => Data.refusal(initial, 'r1', Elsewhere)).toThrow(words)
  })

  it('is none for a refused write, whose refusal is there', async () => {
    const started = Data.mutate(initial, Save, { page: 'a' })
    const model = await settle(started, server(versioned, 'refused').layer)
    expect(Data.output(model, started.requestId, Save)).toEqual(Option.none())
    expect(Data.refusal(model, started.requestId, Save)).toEqual(
      Option.some({ _tag: 'TooLong', limit: 5 }),
    )
  })

  it("is the first answer's after a retry of a write whose answer was lost", async () => {
    const { layer, receipts } = server(versioned, 'lost', 'ok')
    const started = Data.mutate(initial, Save, { page: 'a' })
    const lost = await settle(started, layer)
    expect(Data.output(lost, started.requestId, Save)).toEqual(Option.none())
    const model = await settle(Option.getOrThrow(Data.retry(lost, started.requestId)), layer)
    expect(receipts.size).toBe(1)
    expect(Data.output(model, started.requestId, Save)).toEqual(v(1))
  })

  it('stands when the same request is answered again, otherwise', async () => {
    const { layer } = server(versioned)
    const started = Data.mutate(initial, Save, { page: 'a' })
    const first = await answered(started, layer)
    const second: RemoteMessage = { ...first, ...{ output: { version: 'v2', at } } }
    const model = [first, second].reduce(Data.reduce, started.model)
    expect(Data.output(model, started.requestId, Save)).toEqual(v(1))
    const again = Data.mutate(model, Save, { page: 'a' }, { requestId: started.requestId })
    expect(Data.output(again.model, started.requestId, Save)).toEqual(Option.none())
    const resent = Data.reduce(again.model, second)
    expect(Data.output(resent, started.requestId, Save)).toEqual(v(1))
  })

  it('is there in each tab that shows a durable write, from one receipt', async () => {
    const { client, receipts } = server(versioned, 'lost', 'ok')
    const kv = Effect.runSync(
      KeyValueStore.KeyValueStore.pipe(Effect.provide(KeyValueStore.layerMemory)),
    )
    const durable = outbox(Data, {
      key: () => 'outbox',
      scope: () => 'ada',
      retry: { base: '1 millis', max: '2 millis' },
    })
    const run = async (name: 'outbox.save' | 'outbox.send', model: Model) => {
      const entry = durable.subscriptions![name]!
      const dependencies = entry.modelToDependencies(model) as never
      return Effect.runPromise(
        Stream.runCollect(entry.dependenciesToStream(dependencies, () => dependencies)).pipe(
          Effect.provideService(KeyValueStore.KeyValueStore, kv),
          Effect.provideService(RemoteClient, client),
        ),
      )
    }
    const restore = (model: Model) =>
      Effect.runPromise(
        durable.restore(model).pipe(Effect.provideService(KeyValueStore.KeyValueStore, kv)),
      )
    const started = Data.mutate(await restore(initial), Save, { page: 'a' }, { durable: true })
    const saved = (await run('outbox.save', started.model)).reduce(Data.reduce, started.model)
    // A second tab opened while the write waits reads it from the store.
    const other = await restore(initial)
    const sent = await run('outbox.send', saved)
    expect(receipts.size).toBe(1)
    expect(Data.output(sent.reduce(Data.reduce, saved), started.requestId, Save)).toEqual(v(1))
    // It hears the outcome as the channel between tabs carries it.
    const heard = sent
      .filter(message => message._tag === 'MutationSucceeded')
      .map(message => Schema.decodeUnknownSync(remoteMessageSchema)(structuredClone(message)))
    expect(heard).toHaveLength(1)
    expect(Data.output(heard.reduce(Data.reduce, other), started.requestId, Save)).toEqual(v(1))
  })
})

describe('an answer its Output does not read', () => {
  const applied = async (mutation: typeof Save | typeof Mint, output: Schema.Json | undefined) => {
    const started = Data.mutate(initial, mutation, { page: 'a' })
    return {
      requestId: started.requestId,
      model: await settle(started, server(() => output).layer),
    }
  }

  it('leaves the write applied, and is reported by its mutation', async () => {
    const { model, requestId } = await applied(Save, { version: 7, at })
    expect(Data.mutation(model, requestId)).toEqual({ _tag: 'Applied' })
    expect(Data.output(model, requestId, Save)).toEqual(Option.none())
    expect(Data.failedWrites(model)).toEqual([])
    expect(model.remote.diagnostics).toMatchObject([
      { _tag: 'OutputUnreadable', level: 'error', requestId, mutation: Option.some('Save') },
    ])
    expect(model.remote.diagnostics[0]!.message).toMatch(/Save .* applied.*version/s)
  })

  it('quotes nothing of an Output that holds a secret', async () => {
    const { model } = await applied(Mint, { key: 'bad s3cret' })
    expect(model.remote.diagnostics).toHaveLength(1)
    expect(JSON.stringify(model.remote.diagnostics)).not.toContain('s3cret')
  })

  it('is one whose Output has to wait: the update reads it and does not throw', async () => {
    const { layer } = server(() => ({ word: 'made' }))
    const started = Data.mutate(initial, Slow, { page: 'a' })
    const model = await settle(started, layer)
    expect(Data.mutation(model, started.requestId)).toEqual({ _tag: 'Applied' })
    expect(Data.output(model, started.requestId, Slow)).toEqual(Option.none())
    expect(model.remote.diagnostics).toMatchObject([
      { _tag: 'OutputUnreadable', mutation: Option.some('Slow') },
    ])
    // An Effect can wait for it.
    const { output } = await Effect.runPromise(
      Remote.mutateInto(Data, initial, Slow, { page: 'a' }, 'r1').pipe(Effect.provide(layer)),
    )
    expect(output).toEqual({ word: 'MADE' })
  })

  it('has the same for a refusal: none, and no throw', async () => {
    const started = Data.mutate(initial, Slow, { page: 'a' })
    const model = Data.reduce(started.model, {
      _tag: 'MutationFailed',
      requestId: started.requestId,
      error: { _tag: 'RemoteMutationError', message: 'no', refusal: 'full' },
      operation: 'o1',
    })
    expect(Data.refusal(model, started.requestId, Slow)).toEqual(Option.none())
  })

  it('fails Remote.mutateInto saying the write was applied', async () => {
    const sent = Remote.mutateInto(Data, initial, Save, { page: 'a' }, 'r1')
    const failure = await Effect.runPromise(
      Effect.flip(sent).pipe(Effect.provide(server(() => ({})).layer)),
    )
    expect(failure.message).toMatch(/^Save was applied, and what it answered is not its Output/)
  })
})

describe('what the ledger keeps of an answer', () => {
  it('goes with the id of the request', async () => {
    const { layer } = server(versioned)
    const first = Data.mutate(initial, Save, { page: 'a' })
    let model = await settle(first, layer)
    for (let more = 0; more < 1023; more++)
      model = await settle(Data.mutate(model, Touch, { page: 'a' }), server(() => undefined).layer)
    expect(Data.output(model, first.requestId, Save)).toEqual(v(1))
    model = await settle(Data.mutate(model, Touch, { page: 'a' }), server(() => undefined).layer)
    expect(Data.mutation(model, first.requestId)).toEqual({ _tag: 'Unknown' })
    expect(model.remote.mutations.outputs.size).toBe(0)
  })

  it('is nothing for a mutation that answers nothing', async () => {
    const started = Data.mutate(initial, Touch, { page: 'a' })
    const model = await settle(started, server(() => undefined).layer)
    expect(Data.mutation(model, started.requestId)).toEqual({ _tag: 'Applied' })
    expect(model.remote.diagnostics).toEqual([])
    expect(model.remote.mutations.outputs.size).toBe(0)
  })

  it('is nothing of an answer that leaves its output out: the write applied, and none is read', async () => {
    const started = Data.mutate(initial, Save, { page: 'a' })
    const model = await settle(started, server(() => undefined).layer)
    expect(Data.mutation(model, started.requestId)).toEqual({ _tag: 'Applied' })
    expect(Data.output(model, started.requestId, Save)).toEqual(Option.none())
    expect(model.remote.diagnostics).toEqual([])
  })

  it('is forgotten with the principal it was answered', async () => {
    const started = Data.mutate(initial, Save, { page: 'a' })
    const model = Data.forget(await settle(started, server(versioned).layer))
    expect(Data.output(model, started.requestId, Save)).toEqual(Option.none())
  })

  it('is not taken from an answer that comes after a forget', async () => {
    const started = Data.mutate(initial, Save, { page: 'a' })
    const answer = await answered(started, server(versioned).layer)
    const model = Data.reduce(Data.forget(started.model), answer)
    expect(Data.output(model, started.requestId, Save)).toEqual(Option.none())
  })

  it('is, of an answer that names somebody else, theirs, and the one before is forgotten', async () => {
    const named = (answer: RemoteMessage, key: string): RemoteMessage => ({
      ...answer,
      ...{ principal: { _tag: 'Signed', key }, generation: 0 },
    })
    const { layer } = server(versioned)
    const first = Data.mutate(initial, Save, { page: 'a' })
    const ada = Data.reduce(first.model, named(await answered(first, layer), 'ada'))
    const second = Data.mutate(ada, Save, { page: 'a' })
    const bo = Data.reduce(second.model, named(await answered(second, layer), 'bo'))
    expect(bo.remote.outbox.principal).toEqual(Option.some({ _tag: 'Signed', key: 'bo' }))
    expect(Data.output(bo, first.requestId, Save)).toEqual(Option.none())
    expect(Data.output(bo, second.requestId, Save)).toEqual(v(2))
  })

  it('is written into no stored Model, which reads back without it', async () => {
    const started = Data.mutate(initial, Mint, { page: 'a' })
    const model = await settle(started, server(() => ({ key: 's3cret' })).layer)
    expect(
      Option.map(Data.output(model, started.requestId, Mint), ({ key }) => Redacted.value(key)),
    ).toEqual(Option.some('s3cret'))
    const codec = Schema.toCodecJson(Model)
    const stored = JSON.stringify(Schema.encodeUnknownSync(codec)(model))
    expect(stored).not.toContain('s3cret')
    expect(stored).not.toContain('outputs')
    const back = Schema.decodeUnknownSync(codec)(JSON.parse(stored))
    expect(Data.mutation(back, started.requestId)).toEqual({ _tag: 'Applied' })
    expect(Data.output(back, started.requestId, Mint)).toEqual(Option.none())
  })

  it('is what Remote.mutateInto answered too', async () => {
    const { model, output } = await Effect.runPromise(
      Remote.mutateInto(Data, initial, Save, { page: 'a' }, 'r1').pipe(
        Effect.provide(server(versioned).layer),
      ),
    )
    expect(Data.output(model, 'r1', Save)).toEqual(Option.some(output))
  })
})
