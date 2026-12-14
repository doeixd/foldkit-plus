/**
 * A call in flight is joined only by a request asked under the generation it
 * began under (#762): a read or a list asked again just after `Data.forget`,
 * within the frame the coalescer waits before cancelling a call nobody waits
 * on, is sent as whoever the client now is, never answered with the call
 * begun for the principal before.
 */
import { Deferred, Effect, Fiber, Layer, Option, Schema, Stream } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Entity, Order } from 'foldkit-entity'
import { Surface } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import {
  Query,
  REMOTE_PROTOCOL_VERSION,
  Remote,
  RemoteClient,
  coalesceQueries,
  coalesceReads,
  terminal,
  type BatchRead,
  type QueryRun,
} from '../src/index.js'
import { AskedUnder } from '../src/askedUnder.js'

/** A transport sending as whoever `state.cookie` names when each call is made, every call held until `gate`. */
const transport = () => {
  const state = { cookie: 'ada', sentAs: new Array<string>() }
  const gate = Effect.runSync(Deferred.make<void>())
  const read: BatchRead = batch =>
    Effect.gen(function* () {
      const as = state.cookie
      state.sentAs.push(as)
      yield* Deferred.await(gate)
      return {
        settled: [],
        principal: `User:${as}`,
        entities: batch.requests.map(request => ({
          entity: request.entity,
          id: request.id,
          values: { id: request.id, body: `${as}'s note` },
        })),
      }
    })
  const query: QueryRun = () =>
    Effect.gen(function* () {
      const as = state.cookie
      state.sentAs.push(as)
      yield* Deferred.await(gate)
      return {
        edges: [{ entity: 'Note', id: `${as}-1`, key: `Note:${as}-1` }],
        start: terminal,
        end: terminal,
        principal: `User:${as}`,
      }
    })
  return { state, gate, read, query }
}
type Transport = ReturnType<typeof transport>

/** Yields until `done` holds: a forked call starts after some scheduler turns. */
const until = (done: () => boolean) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < 100 && !done(); turn++) yield* Effect.yieldNow
    expect(done()).toBe(true)
  })

const batch: Parameters<BatchRead>[0] = {
  version: REMOTE_PROTOCOL_VERSION,
  requests: [{ entity: 'Note', id: 'n1', fields: ['body'] }],
}
const page: Parameters<QueryRun>[0] = { query: 'Notes', input: {}, window: { first: 10 } }

type Answer = { readonly principal?: string | null | undefined }
const calls: ReadonlyArray<
  readonly [string, (raw: Transport) => Effect.Effect<Effect.Effect<Answer, unknown>>]
> = [
  ['a read', raw => Effect.map(coalesceReads(raw.read), read => read(batch))],
  ['a list', raw => Effect.map(coalesceQueries(raw.query), query => query(page))],
]

/**
 * Ada's call under generation 0, abandoned (its read entry interrupted by
 * `forget`); the cookie then Grace's, and the same request asked at once
 * under `again`. Who each call was sent as, and whom the second request's
 * answer names.
 */
const askedAgain = (
  made: (raw: Transport) => Effect.Effect<Effect.Effect<Answer, unknown>>,
  again: number,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const raw = transport()
      const call = yield* made(raw)
      const adas = yield* Effect.forkChild(Effect.provideService(call, AskedUnder, Option.some(0)))
      yield* until(() => raw.state.sentAs.length === 1)
      yield* Fiber.interrupt(adas)
      raw.state.cookie = 'grace'
      const graces = yield* Effect.forkChild(
        Effect.provideService(call, AskedUnder, Option.some(again)),
      )
      // A second call starts, or the first is joined: either way some turns pass.
      for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow
      yield* Deferred.succeed(raw.gate, undefined)
      const answer = yield* Fiber.join(graces)
      return { sentAs: raw.state.sentAs, principal: answer.principal }
    }),
  )

describe('the coalescer, across a generation', () => {
  it.each(calls)('sends %s asked under a newer generation as itself', async (_, made) => {
    expect(await askedAgain(made, 1)).toEqual({
      sentAs: ['ada', 'grace'],
      principal: 'User:grace',
    })
  })

  it.each(calls)('joins %s asked again under the same generation', async (_, made) => {
    expect(await askedAgain(made, 0)).toEqual({ sentAs: ['ada'], principal: 'User:ada' })
  })
})

const Note = Entity.define('Note', Schema.Struct({ id: Schema.String, body: Schema.String }))
const Notes = Query.define('Notes', {}, () =>
  Query.from(Note).pipe(Query.orderBy(Order.asc(Note.fields.id))),
)
const Model = Schema.Struct({ remote: Remote.Model })
type Model = typeof Model.Type
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const Data = Remote.make({ model: App.model.remote, entities: [Note], queries: [Notes] })
const body = Entity.select(Note, { body: true })
const Page = App.surface('Page', {
  model: () => ({
    note: Data.get(body, 'n1'),
    notes: Data.query(Notes, {}, { select: body, first: 10 }),
  }),
})
const entry = Data.subscriptions({ page: Page })['page.read']
const initial: Model = { remote: Remote.initial }

describe('Data.forget with a read in flight', () => {
  it("never shows the new principal the previous one's answer", async () => {
    const raw = transport()
    const client = Remote.coalesced(
      Layer.succeed(RemoteClient, {
        read: raw.read,
        query: raw.query,
        mutate: () => Effect.die('no writes here'),
        live: () => Stream.empty,
      }),
    )
    const run = (model: Model) =>
      Stream.runCollect(entry.dependenciesToStream(entry.modelToDependencies(model)))
    const forgotten = Data.forget(initial)
    const messages = await Effect.runPromise(
      Effect.gen(function* () {
        // Ada's read and list are in flight when she signs out.
        const adas = yield* Effect.forkChild(run(initial))
        yield* until(() => raw.state.sentAs.length === 2)
        yield* Fiber.interrupt(adas)
        // Grace signs in; the restarted entry asks the same at once.
        raw.state.cookie = 'grace'
        const graces = yield* Effect.forkChild(run(forgotten))
        for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow
        yield* Deferred.succeed(raw.gate, undefined)
        return yield* Fiber.join(graces)
      }).pipe(Effect.provide(client)),
    )
    const model = [...messages].reduce(Data.reduce, forgotten)
    expect({
      sentAs: raw.state.sentAs,
      heard: Data.store.get(model).outbox.principal,
      note: Data.get(body, 'n1').read(model),
      listed: Object.values(Data.store.get(model).connections).flatMap(connection =>
        connection.segments.flatMap(segment => segment.edges.map(edge => edge.key)),
      ),
    }).toMatchObject({
      sentAs: ['ada', 'ada', 'grace', 'grace'],
      heard: Option.some({ _tag: 'Signed', key: 'User:grace' }),
      note: { _tag: 'Ready', value: { body: "grace's note" } },
      listed: ['Note:grace-1'],
    })
  })
})
