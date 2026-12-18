/**
 * A page whose ask cannot be keyed (a cycle, or nesting past the encoder's
 * depth, in the input a list was asked with) fails the reads it covers, with
 * the reason, rather than throwing inside the subscription: a throw there is
 * logged and swallowed, so nothing is sent and the page reads `Loading` for good.
 */
import { Effect, Layer, Option, Schema, Stream } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Entity } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import { Query, Remote, RemoteClient, type RemoteMessage } from '../src/index.js'

const Note = Entity.define('Note', Schema.Struct({ id: Schema.String, body: Schema.String }))
const Notes = Query.make('Notes', { Input: { ownerId: Schema.String }, Result: Note })
const Model = Schema.Struct({ trap: Schema.Unknown, remote: Remote.Model })
type Model = typeof Model.Type
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const Data = Remote.make({ model: App.model.remote, entities: [Note], queries: [Notes] })
const body = Entity.select(Note, { body: true })
const Page = App.surface('Page', {
  params: { trap: Schema.Unknown },
  model: ({ params }) => ({
    note: Data.get(body, 'n1'),
    // The codec drops the extra key, so the identity encodes; the ref keeps it.
    notes: Data.query(
      Notes,
      { ownerId: 'u1', ...{ trap: params.trap } },
      { select: body, first: 5 },
    ),
  }),
})
const At = Surface.at(Page, (model: Model) => Option.some({ trap: model.trap }))
const entry = Data.subscriptions({ page: At })['page.read']

const cycle = (): Record<string, unknown> => {
  const loop: Record<string, unknown> = {}
  loop.self = loop
  return loop
}
const deep = (): unknown => {
  let value: unknown = 'leaf'
  for (let level = 0; level < 300; level++) value = [value]
  return value
}

/** A client that answers nothing: the failure must come without one being asked. */
const unreachable = Layer.succeed(RemoteClient, {
  read: () => Effect.die(new Error('no read should be sent')),
  query: () => Effect.die(new Error('no query should be sent')),
  mutate: () => Effect.die(new Error('no write here')),
  live: () => Stream.empty,
})

const emitted = async (model: Model): Promise<ReadonlyArray<RemoteMessage>> => [
  ...(await Effect.runPromise(
    Stream.runCollect(entry.dependenciesToStream(entry.modelToDependencies(model))).pipe(
      Effect.provide(unreachable),
    ),
  )),
]

describe.each([
  ['a cycle', cycle],
  ['nesting past the depth limit', deep],
])('an ask holding %s', (_name, make) => {
  const model: Model = { trap: make(), remote: Remote.initial }

  it('fails the reads it covers with the reason, without throwing', async () => {
    const messages = await emitted(model)
    const settled = messages.reduce(Data.reduce, model)
    const note = Data.get(body, 'n1').read(settled)
    expect(note).toMatchObject({
      _tag: 'Failed',
      error: { message: expect.stringContaining('cannot hold') },
    })
    expect(Object.values(Data.store.get(settled).failures.connections)).toHaveLength(1)
  })

  it('keeps serving the asks after it', () => {
    // The entry is the same one: a later ask that can be keyed is planned as usual.
    const dependencies = entry.modelToDependencies({ trap: 'ok', remote: Remote.initial })
    expect(Option.isNone(dependencies.failed)).toBe(true)
    expect(dependencies.queries).toHaveLength(1)
    expect(dependencies.requirements).toHaveLength(1)
  })

  it('asks nothing, and plans the same after its failure lands, so the entry is not restarted', () => {
    const first = entry.modelToDependencies(model)
    expect(first.queries).toEqual([])
    expect(first.requirements).toEqual([])
    const failure = Option.getOrThrow(first.failed)
    expect(failure.error._tag).toBe('QueryInputNotEncodable')
    const landed = entry.modelToDependencies({
      ...model,
      remote: Data.reduce(model, {
        _tag: 'ReadFailed',
        requests: failure.requests,
        error: failure.error,
        generation: first.refresh,
      }).remote,
    })
    // Foldkit restarts an entry only when its dependencies differ under their schema's equivalence.
    expect(Schema.toEquivalence(entry.dependenciesSchema)(landed, first)).toBe(true)
  })
})
