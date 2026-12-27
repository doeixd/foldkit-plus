// @vitest-environment node
import { Effect, Redacted, Result, Schema, Stream } from 'effect'
import { Entity } from 'foldkit-entity'
import {
  EdgeCache,
  Mutation,
  Query,
  REMOTE_PROTOCOL_VERSION,
  Remote,
  RemoteClient,
} from 'foldkit-remote'
import { Surface } from 'foldkit-surface'
import { defineMessageUnion } from 'foldkit/message'
import { describe, expect, it } from 'vitest'
import { RemoteServer } from '../src/index.js'
import { liveTransports, transports } from './transports.js'

/** A row whose fields' stored forms JSON cannot hold, beside a text one and data that looks tagged. */
const Held = Entity.define(
  'Held',
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    at: Schema.Date,
    much: Schema.NullOr(Schema.BigInt),
    file: Schema.Uint8Array,
    data: Schema.Json,
  }),
).pipe(Entity.annotate(EdgeCache.of({ maxAge: '60 seconds' })))
const fields = ['id', 'name', 'at', 'much', 'file', 'data']
const row = {
  id: 'a',
  name: 'Anchor',
  at: new Date('2026-01-02T03:04:05.678Z'),
  much: 2n ** 63n - 1n,
  file: new Uint8Array([7, 0, 255, 7]).subarray(1, 3),
  data: { '~remote': 'date', v: 0 },
}
const patch = { entity: 'Held', id: 'a', values: row }

const All = Query.make('All', { Input: {}, Result: Held })
const Touch = Mutation.make('Touch', { Input: {}, Output: {} })
const terminal = { _tag: 'Terminal' as const }

const serverOf = (values: Readonly<Record<string, unknown>> = row) =>
  RemoteServer.make<null>({
    entities: [
      RemoteServer.entity<null>(Held, {
        read: ({ fields }) =>
          Effect.succeed([
            { id: 'a', values: Object.fromEntries(fields.map(field => [field, values[field]])) },
          ]),
      }),
    ],
    queries: [
      RemoteServer.query(All, () =>
        Effect.succeed({
          edges: [{ entity: 'Held', id: 'a', key: 'a' }],
          start: terminal,
          end: terminal,
        }),
      ),
    ],
    mutations: [
      RemoteServer.mutation(Touch, () =>
        Effect.succeed({
          output: {},
          entities: [{ entity: 'Held', id: 'a', values: { at: values['at'] } }],
        }),
      ),
    ],
    live: [
      RemoteServer.live<null>(Held, {
        subscribe: () =>
          Stream.succeed({
            _tag: 'EntityPatched' as const,
            cursor: 1,
            entity: 'Held',
            id: 'a',
            values,
            changed: fields,
          }),
      }),
    ],
  })

const requests = [{ entity: 'Held', id: 'a', fields }]
const list = { query: 'All', input: {}, window: { first: 5 }, select: { entity: 'Held', fields } }
const read = Effect.flatMap(RemoteClient, client =>
  client.read({ version: REMOTE_PROTOCOL_VERSION, requests }),
)
const touch = Effect.flatMap(RemoteClient, client =>
  client.mutate({
    requestId: 'r1',
    operation: 'o1',
    mutation: 'Touch',
    input: {},
    shown: requests,
    lists: [list],
  }),
)

const App = Surface.application({
  Model: Schema.Struct({ remote: Remote.Model }),
  Message: defineMessageUnion({ ...Remote.messages }),
})
const Data = Remote.make({ model: App.model.remote, entities: [Held], queries: [All] })

describe.each(transports)('a row over %s', (_name, over) => {
  it('is a read’s answer, and what the application reads of it', async () => {
    // Twice: the second from the cache, where there is one.
    const { answer, reported } = await over(
      serverOf(),
      Effect.flatMap(read, first => Effect.map(read, second => [first, second])),
    )
    const answers = Result.getOrThrow(answer)
    expect(answers.map(each => each.entities)).toStrictEqual([[patch], [patch]])
    expect(reported).toEqual([])

    const model = Data.reduce(
      { remote: Remote.initial },
      { _tag: 'ReadReceived', requests, result: answers[1]!, now: 1 },
    )
    const select = Entity.select(Held, { at: true, much: true, file: true, data: true })
    expect(Data.get(select, 'a').read(model)).toMatchObject({
      _tag: 'Ready',
      value: { at: row.at, much: row.much, data: row.data },
    })
  })

  it('is a query’s answer', async () => {
    const { answer } = await over(
      serverOf(),
      Effect.flatMap(RemoteClient, client => client.query(list)),
    )
    expect(Result.getOrThrow(answer).entities).toStrictEqual([patch])
  })

  it('is a mutation’s answer: its rows, its read back and its lists', async () => {
    const { answer, reported } = await over(serverOf(), touch)
    const { entities, read, lists } = Result.getOrThrow(answer)
    expect(entities).toStrictEqual([{ ...patch, values: { at: row.at } }])
    expect(read?.result.entities.map(each => each.values)).toMatchObject([{ much: row.much }])
    expect(lists?.map(each => each.result.entities)).toStrictEqual([[patch]])
    expect(reported).toEqual([])
  })

  it('a write that was made is told, without the value no wire holds', async () => {
    const { answer, reported } = await over(
      serverOf({ ...row, at: new Date(Number.NaN), much: 10n ** 5000n }),
      touch,
    )
    const { entities, read, lists } = Result.getOrThrow(answer)
    expect(entities).toStrictEqual([{ entity: 'Held', id: 'a', values: {} }])
    expect([read, lists]).toEqual([undefined, undefined])
    expect(new Set(reported.map(each => each._tag))).toEqual(new Set(['AnswerUnsent']))
  })
})

describe.each(transports)('a row no wire holds, over %s', (_name, over) => {
  const secret = serverOf({ ...row, much: Redacted.make('hunter2') })
  const query = Effect.flatMap(RemoteClient, client => client.query(list))

  const failing = async <A, E>(ask: Effect.Effect<A, E, RemoteClient>) => {
    const { answer, reported, sent } = await over(secret, ask)
    expect(answer).toMatchObject({ _tag: 'Failure', failure: { message: 'Internal error' } })
    expect(reported.map(each => each.message)).toEqual([
      expect.stringMatching(/a secret \(Schema\.Redacted\) at (.*\.)?much/),
    ])
    expect(String(reported.map(each => each.message))).not.toContain('hunter2')
    expect(sent).toContain('Internal error')
    expect(sent).not.toMatch(/hunter2|much|Redacted|encode/)
  }

  it('fails its read: the report names the field, and what was sent names nothing of it', () =>
    failing(read))
  it('fails its query the same', () => failing(query))
})

/** `row`, and how often its `data` has been read: once for each encoding of it. */
const counted = () => {
  const reads = { count: 0 }
  const data = {
    get read() {
      reads.count += 1
      return true
    },
  }
  return { values: { ...row, data }, reads }
}

describe.each(transports)('what is sent over %s', (_name, over) => {
  it.each([
    ['a read', read],
    ['a query', Effect.flatMap(RemoteClient, client => client.query(list))],
  ])('is encoded once, for %s', async (_ask, ask) => {
    const { values, reads } = counted()
    const { answer } = await over(
      serverOf(values),
      Effect.asVoid<unknown, unknown, RemoteClient>(ask),
    )
    expect(answer).toEqual(Result.void)
    expect(reads.count).toBe(1)
  })
})

describe.each(liveTransports)('a live change over %s', (_name, over) => {
  it('is encoded once', async () => {
    const { values, reads } = counted()
    await over(
      serverOf(values),
      Effect.flatMap(RemoteClient, client =>
        client
          .live({ requirements: requests, queries: [], after: 0 })
          .pipe(Stream.take(1), Stream.runCollect),
      ),
    )
    expect(reads.count).toBe(1)
  })

  it('carries the row', async () => {
    const { answer } = await over(
      serverOf(),
      Effect.flatMap(RemoteClient, client =>
        client
          .live({ requirements: requests, queries: [], after: 0 })
          .pipe(Stream.take(1), Stream.runCollect),
      ),
    )
    expect(
      Result.map(answer, changes => changes.map(change => 'values' in change && change.values)),
    ).toStrictEqual(Result.succeed([row]))
  })

  it('fails on a row no wire holds, and says so on its own side only', async () => {
    const { answer, reported, sent } = await over(
      serverOf({ ...row, much: Redacted.make('hunter2') }),
      Effect.flatMap(RemoteClient, client =>
        client
          .live({ requirements: requests, queries: [], after: 0 })
          .pipe(Stream.take(1), Stream.runCollect),
      ),
    )
    expect(answer).toMatchObject({ _tag: 'Failure', failure: { message: 'Internal error' } })
    expect(reported.map(each => each._tag)).toEqual(['ServerDefect'])
    expect(sent).toContain('Internal error')
    expect(sent).not.toMatch(/hunter2|much|Redacted|encode/)
  })
})

it('a date sent for a field that stores text is not read as that field', async () => {
  const [[, over]] = transports
  const { answer } = await over(serverOf({ ...row, name: row.at }), read)
  const model = Data.reduce(
    { remote: Remote.initial },
    { _tag: 'ReadReceived', requests, result: Result.getOrThrow(answer), now: 1 },
  )
  const shown = Data.get(Entity.select(Held, { name: true }), 'a').read(model)
  expect(shown._tag).toBe('Failed')
})
