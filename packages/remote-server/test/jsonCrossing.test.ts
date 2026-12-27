// @vitest-environment node
import { Effect, Option, Result, Schema } from 'effect'
import { Entity } from 'foldkit-entity'
import { Mutation, Query, Remote, RemoteClient } from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { RemoteServer } from '../src/index.js'
import { transports } from './transports.js'

const Item = Entity.define('Item', Schema.Struct({ id: Schema.String }))
const terminal = { _tag: 'Terminal' as const }

class Money extends Schema.Class<Money>('Money')({ cents: Schema.BigInt }) {}
const at = new Date('2026-01-02T03:04:05.000Z')
const Patch = { id: Schema.String, note: Schema.optional(Schema.NullOr(Schema.String)) }

/** A Schema, a value of it, and what arrives when that is not the value. */
const crossings: ReadonlyArray<
  readonly [name: string, schema: Schema.Codec<any, any>, value: unknown, arrives?: unknown]
> = [
  ['nothing', Schema.Void, undefined],
  ['a date', Schema.Date, at],
  ['a bigint', Schema.BigInt, 3n],
  ['a key left as undefined', Schema.Struct(Patch), { id: 'a', note: undefined }, { id: 'a' }],
  ['a key set to null', Schema.Struct(Patch), { id: 'a', note: null }],
  [
    'an optional text left as undefined',
    Schema.Struct({ a: Schema.optional(Schema.String) }),
    { a: undefined },
    {},
  ],
  ['an optional key left out', Schema.Struct({ a: Schema.optionalKey(Schema.String) }), {}],
  [
    'undefined where a key must be',
    Schema.Struct({ a: Schema.UndefinedOr(Schema.String) }),
    { a: undefined },
  ],
  ['an Option', Schema.Option(Schema.Date), Option.some(at)],
  ['a class', Money, new Money({ cents: 3n })],
  ['a map', Schema.ReadonlyMap(Schema.String, Schema.Date), new Map([['a', at]])],
  ['a set', Schema.ReadonlySet(Schema.BigInt), new Set([1n, 2n])],
]

describe.each(transports)('over %s', (_name, over) => {
  for (const [name, schema, value, arrives = value] of crossings) {
    it(`${name} is a mutation's input and its output`, async () => {
      const received: Array<unknown> = []
      const Echo = Mutation.make('Echo', { Input: { held: schema }, Output: { held: schema } })
      const server = RemoteServer.make({
        entities: [],
        mutations: [
          RemoteServer.mutation(Echo, ({ input }) => {
            received.push(input.held)
            return Effect.succeed({ output: { held: value } })
          }),
        ],
      })
      const { answer, reported } = await over(server, Remote.mutate(Echo, { held: value }, 'r1'))
      expect(received).toStrictEqual([arrives])
      expect(Result.map(answer, each => each.output)).toStrictEqual(
        Result.succeed({ held: arrives }),
      )
      expect(reported).toEqual([])
    })

    it(`${name} is what a mutation is refused with`, async () => {
      const Refuse = Mutation.make('Refuse', {
        Input: {},
        Output: {},
        Refusal: Schema.TaggedStruct('No', { why: schema }),
      })
      const server = RemoteServer.make({
        entities: [],
        mutations: [
          RemoteServer.mutation(Refuse, () =>
            Effect.fail(RemoteServer.refuse(Refuse, { _tag: 'No', why: value }, 'no')),
          ),
        ],
      })
      const { answer, reported } = await over(
        server,
        Remote.mutate(Refuse, {}, 'r1').pipe(
          Effect.catchTag('RemoteMutationError', error =>
            Schema.decodeUnknownEffect(Refuse.Refusal)(error.refusal),
          ),
        ),
      )
      expect(answer).toStrictEqual(Result.succeed({ _tag: 'No', why: arrives }))
      expect(reported).toEqual([])
    })

    it(`${name} is a query's input`, async () => {
      const received: Array<unknown> = []
      const Ask = Query.make('Ask', { Input: { held: schema }, Result: Item })
      const server = RemoteServer.make({
        entities: [],
        queries: [
          RemoteServer.query(Ask, ({ input }) => {
            received.push(input.held)
            return Effect.succeed({ edges: [], start: terminal, end: terminal })
          }),
        ],
      })
      const { answer } = await over(server, Remote.query(Ask.ref({ held: value })))
      expect(Result.isSuccess(answer)).toBe(true)
      expect(received).toStrictEqual([arrives])
    })
  }

  it('a write that was made is not told as failed when its answer is not its Output', async () => {
    let made = 0
    const Bad = Mutation.make('Bad', {
      Input: {},
      Output: { text: Schema.String.check(Schema.isMaxLength(3)) },
    })
    const server = RemoteServer.make({
      entities: [],
      mutations: [
        RemoteServer.mutation(Bad, () => {
          made++
          return Effect.succeed({
            output: { text: 'too long' },
            entities: [{ entity: 'Item', id: 'a', values: { id: 'a' } }],
          })
        }),
      ],
    })
    const { answer, reported } = await over(
      server,
      Effect.flatMap(RemoteClient, client =>
        client.mutate({ requestId: 'r1', operation: 'o1', mutation: 'Bad', input: {} }),
      ),
    )
    expect(made).toBe(1)
    expect(Result.map(answer, each => 'output' in each)).toEqual(Result.succeed(false))
    expect(reported.map(each => each._tag)).toEqual(['AnswerUnsent'])
  })
})
